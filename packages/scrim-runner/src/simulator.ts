import { createHash } from 'node:crypto';
import {
  CS_SAMPLE_TICK,
  DEATH_TRACE_TICKS,
  ITEM_CATALOG,
  MAP_SIZE,
  MatchScrimTelemetrySchema,
  RIFT_MAP_SPEC,
  SEAT_IDS,
  SKILL_SLOTS,
  TICK_RATE_HZ,
  pointInCircle,
  projectPointToPolyline,
  seatsForSide,
  sideOf,
} from '@arena/protocol';
import type {
  Lane,
  LolChampionSpec,
  MatchRosterEntry,
  MatchScrimTelemetry,
  MatchSimulationOutput,
  MatchSimulationRequest,
  MinionState,
  PlayerObservation,
  ReplayPose,
  SeatId,
  SelfHeroState,
  Side,
  SkillshotEntity,
  TickAction,
  Vec2,
  VisibleEnemyState,
} from '@arena/protocol';
import { createHeroState, createSdkHelpers } from '@arena/sandbox';
import type { SeatStep } from '@arena/sandbox';
import { bySeat, integer, opponent, otherSide } from './common.js';
import { TeamBus } from './comms-bus.js';
import { ReplayRecorder } from './replay.js';
import type { FrameEntity } from './replay.js';
import { emptyMetrics } from './telemetry.js';

export type ScrimSimulationRequest = Omit<MatchSimulationRequest,'catalog'> & { catalog:readonly LolChampionSpec[] };
export interface ScrimSimulator { runMatch(request: ScrimSimulationRequest): MatchSimulationOutput }

const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (v: number) => Math.max(0, Math.min(MAP_SIZE, Math.round(v)));
const laneOf = (id: SeatId): Lane => ({ '1': 'top', '2': 'mid', '3': 'mid', '4': 'bot', '5': 'bot' })[id[1]!] as Lane;
function visible(s: SelfHeroState): VisibleEnemyState {
  const { id, seatId, championId, position, velocity, hp, maxHp, mana, maxMana, level, shield } = s;
  return { id, seatId, championId, position, velocity, hp, maxHp, mana, maxMana, level, shield, observedCasts: [] };
}
// A seat can keep a view in its module state. Copy the branches settlement mutates
// in place once per decision, then share that snapshot with all observing allies.
function snapshotHero(s: SelfHeroState): SelfHeroState {
  const { Q, W, E, R } = s.skills;
  return {
    ...s,
    skills: { Q: { ...Q }, W: { ...W }, E: { ...E }, R: { ...R } },
    inventory: s.inventory.map((item) => item && { ...item }),
  };
}
function move(pos: Vec2, command: TickAction['move'], speed: number): Vec2 {
  if (!command || command.mode === 'stop' || command.mode === 'recall') return pos;
  const dir = command.mode === 'step_dir' ? command.dir : { x: command.target.x - pos.x, y: command.target.y - pos.y };
  const length = Math.hypot(dir.x, dir.y);
  if (!length) return pos;
  const step = command.mode === 'path_to' ? Math.min(speed, length) : speed;
  return { x: clamp(pos.x + (dir.x * step) / length), y: clamp(pos.y + (dir.y * step) / length) };
}
type SeatBill = ReturnType<typeof MatchScrimTelemetrySchema.parse>['seats'][SeatId];
function charge(b: SeatBill, tick: number, step: Partial<SeatStep> & { elapsedMs: number }) {
  const cpu = b.cpu;
  cpu.steps++;
  cpu.averageMs += step.elapsedMs;
  cpu.peakMs = Math.max(cpu.peakMs, step.elapsedMs);
  const kind = step.faultKind ?? (step.timedOut ? 'timeout' : step.error ? 'runtime' : undefined);
  if (kind) {
    if (kind === 'timeout') cpu.timeoutCount++;
    const stack = b.faults.length < 16 ? (step.error ?? kind) : '';
    b.faults.push({ tick, kind, elapsedMs: step.elapsedMs, stack });
  }
}

// An encounter samples a shopping visit, a contested wave, a fog rotation and two
// skillshot windups. Between windows the world holds its state on the 20 Hz clock.
export class DeterministicMockRiftSimulator implements ScrimSimulator {
  runMatch(r: ScrimSimulationRequest): MatchSimulationOutput {
    const duration = integer(r.maxTicks ?? 36000, 'match duration');
    const catalog = new Map(r.catalog.map((h) => [h.slug, h]));
    const specs = bySeat((id) => {
      const spec = catalog.get(r.draft.assignments[id].championId);
      if (!spec) throw new Error('Draft references an unknown champion');
      return spec;
    });
    const heroes = bySeat((id) => {
      const hero = createHeroState(id, specs[id].slug, specs[id].baseStats);
      const [a, b] = r.draft.assignments[id].summonerSpells;
      hero.summoners = [
        { spell: a, cooldownTicks: 0 },
        { spell: b, cooldownTicks: 0 },
      ];
      return hero;
    });
    const fuel = bySeat<number|undefined>(()=>undefined);
    const bill = bySeat<SeatBill>((id) => ({
      ...emptyMetrics(),
      trainingSeat: r.seatMeta?.[id].trainingSeat ?? id,
      version: r.seatMeta?.[id].version ?? 'v0',
      championId: specs[id].slug,
      faults: [],
      deathTraces: [],
      csAt10Min: null,
    }));
    const recorder = r.recordReplay ? new ReplayRecorder(r, duration) : undefined;
    const position = (id: SeatId) => heroes[id].position;
    const bus = new TeamBus(
      (id) => bill[id].comms,
      (e) => recorder?.event(e),
    );
    const lastSeen = bySeat(() => new Map<SeatId, { position: Vec2; tick: number }>());
    const trajectory = bySeat((): { tick: number; position: Vec2; hp: number }[] => []);
    const earned = bySeat(() => 500),
      poses = bySeat<ReplayPose>(() => 'idle');
    const lastCast = bySeat<TickAction['cast']>(() => undefined);
    const sign = (id: SeatId) => (sideOf(id) === 'blue' ? 1 : -1);
    let minions: MinionState[] = [],
      threats: SkillshotEntity[] = [];
    const minionId = (id: SeatId, weak: boolean) => id + (weak ? '-ranged' : '-front');
    function wave(tick: number) {
      const variation = (Math.abs(r.seed) + Math.floor(tick / 200) * 17) % 29;
      for (const [i, id] of SEAT_IDS.entries()) {
        const path = RIFT_MAP_SPEC.lanes[laneOf(id)].waypoints,
          center = path[Math.floor(path.length / 2)]!;
        heroes[id].position = { x: center.x - sign(id) * 160, y: center.y + ((i % 5) - 2) * 115 + variation };
        heroes[id].velocity = { x: 0, y: 0 };
      }
      minions = SEAT_IDS.flatMap((id) =>
        [false, true].map((weak) => {
          const pos = position(id);
          return {
            id: minionId(id, weak),
            hp: weak ? 68 + (variation % 5) : 240,
            maxHp: 240,
            lane: laneOf(id),
            position: { x: pos.x + sign(id) * (weak ? 30 : 110), y: pos.y + (weak ? 80 : variation % 2 ? 0 : 85) },
            kind: weak ? ('ranged' as const) : ('melee' as const),
            velocity: { x: 0, y: 0 },
            side: sideOf(id),
            targetId: opponent(id),
            incomingMinionDamagePerTick: weak ? 5 : 1,
            incomingTowerDamagePerTick: weak ? 4 : 0,
          };
        }),
      );
    }
    function threatAt(id: SeatId, phase: number, tick: number): SkillshotEntity {
      const pos = position(id),
        s = sign(id),
        circle = phase === 4;
      const center = { x: pos.x + s * 65, y: pos.y };
      const origin = { x: pos.x + s * 300, y: pos.y },
        sourceId = opponent(id),
        direction = { x: -s, y: 0 };
      return {
        id: 'shot-' + id + '-' + tick,
        sourceId,
        side: otherSide(sideOf(id)),
        primitiveId: circle ? 'P04' : 'P03',
        position: circle ? center : origin,
        geometry: circle
          ? { shape: 'circle', center, radius: 145 }
          : { shape: 'line', origin, direction, width: 55, range: 650 },
        velocity: circle ? { x: 0, y: 0 } : { x: -s * 80, y: 0 },
        ticksToImpact: circle ? (Math.floor(tick / 200) % 3 ? 3 : 1) : 4,
        ticksToExpire: 5,
      };
    }
    function view(id: SeatId, tick: number, phase: number, snapshot: Record<SeatId, SelfHeroState>): PlayerObservation {
      const self = snapshot[id],
        side = sideOf(id),
        seen = lastSeen[id];
      const enemies = seatsForSide(otherSide(side)).filter(
        (s) => phase !== 6 && heroes[s].hp && distance(self.position, position(s)) < 890,
      );
      for (const s of enemies) seen.set(s, { position: position(s), tick });
      return {
        tick,
        gameTimeSec: tick / TICK_RATE_HZ,
        self,
        myHeroSpec: specs[id].kit,
        playbook: r.playbooks[side],
        allies: seatsForSide(side)
          .filter((s) => s !== id)
          .map((s) => snapshot[s]),
        comms: bus.view(id, tick),
        sense: {
          visibleEnemies: enemies.map((s) => visible(snapshot[s])),
          lastSeenEnemies: Object.fromEntries(
            [...seen]
              .filter(([s]) => !enemies.includes(s))
              .map(([s, seen]) => [
                s,
                { position: seen.position, lastSeenTick: seen.tick, elapsedTicks: tick - seen.tick },
              ]),
          ),
          minions: minions.filter((m) => m.hp && distance(m.position, self.position) < 780),
          activeSkillshots: threats.filter((t) => t.id.startsWith('shot-' + id + '-')),
          monsters: [],
          wards: [],
          structures: RIFT_MAP_SPEC.structures
            .filter((s) => s.kind === 'turret' && distance(s.position, self.position) < 1300)
            .flatMap((s) =>
              s.kind === 'turret'
                ? [
                    {
                      id: s.id,
                      kind: s.kind,
                      side: s.side,
                      position: s.position,
                      tier: s.tier,
                      lane: s.lane,
                      hp: 1800,
                      maxHp: 1800,
                      platesRemaining: s.tier === 'outer' ? 5 : 0,
                      aggroTargetId: null,
                    },
                  ]
                : [],
            ),
        },
      };
    }
    function frames(): FrameEntity[] {
      const fields = (pos: Vec2, hp: number, mana = 0, pose: ReplayPose = 'idle') => ({
        x: pos.x,
        y: pos.y,
        hp,
        mana,
        pose,
        shield: 0,
        headingDeg: 0,
      });
      return [
        ...SEAT_IDS.map((id) => ({
          spec: { kind: 'hero' as const, id, seatId: id },
          state: fields(position(id), heroes[id].hp, heroes[id].mana, poses[id]),
        })),
        ...minions
          .filter((m) => m.hp)
          .map((m) => ({
            spec: { kind: 'minion' as const, id: m.id, side: m.side, lane: m.lane, minionKind: m.kind },
            state: fields(m.position, m.hp),
          })),
        ...threats.map((t) => ({
          spec: {
            kind: 'skillshot' as const,
            id: t.id,
            owner: t.sourceId as SeatId,
            primitiveId: t.primitiveId,
            geometry: t.geometry,
          },
          state: fields(t.position, 1),
        })),
      ];
    }
    const roster = bySeat<MatchRosterEntry>((id) => {
      const spec = specs[id];
      const [s0, s1] = r.draft.assignments[id].summonerSpells;
      return {
        seatId: id,
        championId: spec.slug,
        class: spec.class,
        attackRange: spec.baseStats.attackRange,
        damageType: spec.class === 'Mage' ? 'magic' : 'physical',
        resourceType: spec.resourceType ?? 'mana',
        summoners: [s0, s1],
        ...(spec.powerSpike && { powerSpike: spec.powerSpike }),
        ...(spec.archetype && { archetype: spec.archetype }),
        kit: spec.kit,
      };
    });
    for (const id of SEAT_IDS) {
      const s = r.seats.onMatchStart?.(id, {
        matchId: r.matchId,
        seatId: id,
        championId: specs[id].slug,
        myHeroSpec: specs[id].kit,
        playbook: r.playbooks[sideOf(id)],
        roster,
      });
      if (s) charge(bill[id], 0, s);
    }
    for (let tick = 0; tick <= duration; tick++) {
      const phase = tick % 200,
        decision = phase < 8;
      bus.advance(tick, position);
      if (decision) {
        if (phase === 0) {
          minions = [];
          for (const id of SEAT_IDS) {
            const h = heroes[id];
            h.position = { ...RIFT_MAP_SPEC.bases[sideOf(id)].fountain.center };
            h.hp = h.maxHp;
            h.mana = h.maxMana;
            h.respawnTicksRemaining = 0;
            if (tick) {
              h.gold += 95;
              earned[id] += 95;
            }
          }
        }
        if (phase === 1) wave(tick);
        threats = phase === 3 || phase === 4 ? SEAT_IDS.map((id) => threatAt(id, phase, tick)) : [];
        const snapshot = bySeat((id) => snapshotHero(heroes[id]));
        const contexts = bySeat((id) => {
          const obs = view(id, tick, phase, snapshot);
          return { ...obs, ...createSdkHelpers(obs) };
        });
        const actions = bySeat((id) => {
          const step = r.seats.onTick(id, contexts[id]);
          fuel[id] = step.fuelUsed;
          charge(bill[id], tick, step);
          return heroes[id].hp ? step.action : {};
        });
        const damage = bySeat(() => 0);
        const killer = bySeat((id) => opponent(id));
        function hit(from: SeatId, to: SeatId, amount: number) {
          damage[to] += amount;
          killer[to] = from;
          bill[from].laneTradeNetHp += amount;
          bill[to].laneTradeNetHp -= amount;
        }
        for (const id of SEAT_IDS) {
          const h = heroes[id],
            a = actions[id],
            b = bill[id],
            ctx = contexts[id],
            side = sideOf(id);
          const pos = ctx.self.position,
            cast = a.cast,
            target = ctx.sense.visibleEnemies.find((e) => e.id === cast?.targetUnitId);
          const next = move(pos, a.move, h.stats.moveSpeed);
          poses[id] = !h.hp
            ? 'dead'
            : cast
              ? 'cast'
              : a.move?.mode === 'recall'
                ? 'recall'
                : distance(next, pos)
                  ? 'move'
                  : 'idle';
          if (a.commsOp) bus.submit(id, a.commsOp, tick, (seat) => contexts[seat].self.position);
          if (a.intentTag) recorder?.event({ kind: 'intent', tick, position: pos, seatId: id, intentTag: a.intentTag });
          if (cast) {
            lastCast[id] = cast;
            recorder?.event({
              kind: 'cast',
              tick,
              position: pos,
              seatId: id,
              slot: cast.slot,
              targetId: cast.targetUnitId,
              targetPos: cast.targetPos,
            });
          }
          const shop = a.shopOp;
          if (shop && pointInCircle(pos, RIFT_MAP_SPEC.bases[side].fountain)) {
            if (shop.op === 'sell') {
              const item = h.inventory[shop.slotIndex];
              if (item) {
                h.gold += Math.floor(ITEM_CATALOG[item.itemId].gold * 0.7);
                h.inventory[shop.slotIndex] = null;
              }
            } else if (shop.op === 'buy') {
              const item = ITEM_CATALOG[shop.itemId],
                inventory = [...h.inventory];
              let price = item.gold;
              const consume = (key: typeof item.id) => {
                const at = inventory.findIndex((slot) => slot?.itemId === key);
                if (at >= 0) {
                  inventory[at] = null;
                  price -= ITEM_CATALOG[key].gold;
                } else ITEM_CATALOG[key].recipe.forEach(consume);
              };
              item.recipe.forEach(consume);
              const at = inventory.indexOf(null);
              if (at >= 0 && h.gold >= price) {
                inventory[at] = { itemId: item.id, cooldownTicks: 0 };
                h.inventory = inventory;
                h.gold -= price;
              }
            }
          }
          if (cast?.slot === 'AA' && !h.attackCooldownTicks) {
            const m = minions.find((m) => m.id === cast.targetUnitId && m.side !== side && m.hp > 0);
            if (m && distance(pos, m.position) <= h.stats.attackRange) {
              const projected =
                m.hp - h.attackWindupTicks * (m.incomingTowerDamagePerTick + m.incomingMinionDamagePerTick);
              const dealt = ctx.math.estimateDamage('AA', m.id);
              if (projected > 0 && projected <= dealt) {
                h.cs++;
                h.gold += 21;
                earned[id] += 21;
                h.experience += 40;
                minions = minions.map((v) => (v.id === m.id ? { ...v, hp: 0 } : v));
              } else b.missedCs.mistimedAttack++;
            } else if (target && distance(pos, target.position) <= h.stats.attackRange)
              hit(id, target.seatId, ctx.math.estimateDamage('AA', target.id));
            h.attackCooldownTicks = 2;
          }
          if (cast && SKILL_SLOTS.some((s) => s === cast.slot)) {
            const slot = cast.slot as (typeof SKILL_SLOTS)[number],
              p = specs[id].kit[slot].primitives[0]!;
            if (!h.skills[slot].cooldownTicks && h.skills[slot].rank) {
              const rate = b.skillHitRateBySlot[slot];
              rate.attempts++;
              h.skills[slot].cooldownTicks = 4;
              const aim = cast.targetPos ?? target?.position;
              const e =
                aim &&
                ctx.sense.visibleEnemies.find((e) => distance(e.position, aim) < 100 && distance(pos, aim) <= p.range);
              if (e && !(p.blockedByMinions && ctx.math.isBlockedByMinion(pos, aim!, p.width))) {
                rate.hits++;
                hit(id, e.seatId, ctx.math.estimateDamage(slot, e.id));
              }
            }
          }
          for (const threat of ctx.sense.activeSkillshots) {
            const g = threat.geometry,
              projected = move(pos, a.move, h.stats.moveSpeed * threat.ticksToImpact);
            const hourglass = h.inventory.find((i) => i?.itemId === 'zhonya_hourglass' && !i.cooldownTicks);
            const stasis = cast?.slot === 'ITEM_ACTIVE' && hourglass;
            if (stasis) stasis.cooldownTicks = 100;
            const rate = g.shape === 'circle' ? b.redCircleExposure : b.hookExposure;
            const blocked =
              g.shape === 'line' &&
              ctx.sense.minions.some(
                (m) =>
                  m.side === side &&
                  m.hp &&
                  projectPointToPolyline(m.position, [g.origin, projected]).distanceSquared < (g.width / 2 + 20) ** 2,
              );
            const exposed =
              g.shape === 'circle'
                ? distance(projected, g.center) <= g.radius
                : g.shape === 'line' && Math.abs(projected.y - g.origin.y) < g.width;
            rate.attempts++;
            if (exposed && !blocked && !stasis) {
              rate.hits++;
              hit(opponent(id), id, g.shape === 'circle' ? 200 : 145);
            }
          }
          h.velocity = { x: next.x - pos.x, y: next.y - pos.y };
          h.position =
            a.move?.mode === 'recall' && !ctx.sense.visibleEnemies.length
              ? { ...RIFT_MAP_SPEC.bases[side].fountain.center }
              : { ...next };
          if (phase === 2) {
            const m = minions.find((m) => m.id === minionId(opponent(id), true));
            if (m?.hp) {
              if (!h.hp || a.move?.mode === 'recall') b.missedCs.deadOrRecalled++;
              else if (distance(pos, m.position) > h.stats.attackRange) b.missedCs.outOfRange++;
              else if (m.incomingTowerDamagePerTick) b.missedCs.tower++;
              else b.missedCs.alliedMinion++;
            }
          }
          const elapsed = phase === 0 && tick ? 193 : 1;
          for (const skill of Object.values(h.skills)) skill.cooldownTicks = Math.max(0, skill.cooldownTicks - elapsed);
          for (const slot of h.inventory) if (slot) slot.cooldownTicks = Math.max(0, slot.cooldownTicks - elapsed);
          h.attackCooldownTicks = Math.max(0, h.attackCooldownTicks - elapsed);
        }
        if (phase === 2) minions = minions.filter((m) => m.kind !== 'ranged');
        for (const id of SEAT_IDS) {
          const h = heroes[id],
            alive = h.hp > 0;
          h.hp = Math.max(0, h.hp - damage[id]);
          trajectory[id] = trajectory[id].filter((s) => s.tick >= tick - DEATH_TRACE_TICKS);
          trajectory[id].push({ tick, position: { ...h.position }, hp: h.hp });
          if (alive && !h.hp) {
            const k = killer[id];
            poses[id] = 'dead';
            h.deaths++;
            heroes[k].kills++;
            earned[k] += 300;
            heroes[k].gold += 300;
            h.respawnTicksRemaining = 200 - phase;
            bill[id].deathTraces.push({
              deathTick: tick,
              killer: k,
              trajectory: [...trajectory[id]],
              lastCast: lastCast[id]?.slot ?? null,
              unusedSummoners: h.summoners.filter((s) => !s.cooldownTicks).map((s) => s.spell),
              unusedActiveItems: h.inventory.flatMap((s) =>
                s && ITEM_CATALOG[s.itemId].active && !s.cooldownTicks ? [s.itemId] : [],
              ),
            });
            recorder?.event({
              kind: 'kill',
              tick,
              position: h.position,
              victim: id,
              killer: k,
              assists: [],
              streak: heroes[k].kills,
            });
          }
        }
      }
      if (tick === CS_SAMPLE_TICK) for (const id of SEAT_IDS) bill[id].csAt10Min = heroes[id].cs;
      if (recorder) {
        if (tick % 200 === 0) {
          recorder.economy(
            tick,
            SEAT_IDS.reduce((n, id) => n + sign(id) * earned[id], 0),
            SEAT_IDS.reduce((n, id) => n + sign(id) * heroes[id].experience, 0),
          );
          for (const id of SEAT_IDS) {
            const h = snapshotHero(heroes[id]);
            recorder.event({ kind: 'hero_stats', tick, seatId: id, position: h.position,
              level: h.level, cs: h.cs, gold: h.gold, experience: h.experience, maxHp: h.maxHp, maxMana: h.maxMana,
              skills: h.skills, inventory: h.inventory, respawnTicksRemaining: h.respawnTicksRemaining,
              summonerCooldownTicks: [h.summoners[0].cooldownTicks, h.summoners[1].cooldownTicks],
              ...(fuel[id] !== undefined && {fuelUsed:fuel[id]}) });
          }
        }
        recorder.capture(tick, decision ? frames() : undefined);
      }
    }
    for (const { cpu } of Object.values(bill))
      cpu.averageMs = Math.min(cpu.peakMs, cpu.averageMs / Math.max(1, cpu.steps));
    const score = SEAT_IDS.reduce(
      (n, id) => n + sign(id) * (earned[id] + bill[id].laneTradeNetHp + bill[id].comms.contractsLocked * 25),
      0,
    );
    const winner: Side = score ? (score > 0 ? 'blue' : 'red') : r.seed % 2 ? 'red' : 'blue';
    const telemetry: MatchScrimTelemetry = MatchScrimTelemetrySchema.parse({
      scope: 'match',
      campaignId: r.campaignId ?? r.seriesId ?? 'scrim',
      generation: r.generation ?? 0,
      matchId: r.matchId,
      durationTicks: duration,
      winner,
      seats: bill,
    });
    return {
      matchId: r.matchId,
      winner,
      durationTicks: duration,
      telemetry,
      finalStateHash: createHash('sha256')
        .update(JSON.stringify([r.seed, heroes, earned, winner]))
        .digest('hex'),
      ...(recorder && { replay: recorder.finish(winner) }),
    };
  }
}

export async function resolveMatchSimulator(injected?: ScrimSimulator): Promise<ScrimSimulator> {
  if (injected) return injected;
  const mod: Record<string, unknown> = { ...(await import('@arena/rift-sim')) };
  const simulator = (s: unknown): s is ScrimSimulator =>
    !!s && typeof (s as ScrimSimulator).runMatch === 'function';
  for (const value of [mod.default, ...Object.values(mod)]) if (simulator(value)) return value;
  for (const factory of [mod.createMatchSimulator, mod.createRiftMatchSimulator, mod.createRiftSimulator]) {
    if (typeof factory === 'function') {
      const result: unknown = await factory();
      if (simulator(result)) return result;
    }
  }
  for (const value of Object.values(mod)) {
    if (typeof value === 'function' && simulator(value.prototype)) return new (value as new () => ScrimSimulator)();
  }
  if (typeof mod.runMatch === 'function') return { runMatch: mod.runMatch as ScrimSimulator['runMatch'] };
  return new DeterministicMockRiftSimulator();
}
