import {
  encodeReplayChunk,
  ITEM_CATALOG,
  mirrorPoint,
  ECONOMY_SAMPLE_INTERVAL_TICKS,
  LANES,
  REPLAY_FRAME_ENCODING,
  RIFT_MAP_SPEC as map,
  SEAT_IDS,
  sideOf,
  SIDES,
  SKILL_SLOTS,
} from '@arena/protocol';
import type {
  HighlightMarker,
  ItemId,
  LockedDraft,
  MatchReplayPackage,
  ReplayEvent,
  ReplayFrameChange,
  ReplayFrameState,
  SeatId,
  Side,
  SkillSlot,
  Vec2,
} from '@arena/protocol';
import { statAtLevel, type ChampionProfile } from './champion-profile.js';
import { bySeat, clamp, heroes, seatFamily, seatName } from './catalog.js';
import { battleSchedule, combatFormations, DURATION, FIRST_BLOOD, flipSeat, pitFor } from './demo-combat.js';
import type { Engagement, Fight, ScheduledObjective } from './demo-combat.js';
import { heading, minionAt, onLane, waveMinions, WAVE_PERIOD } from './demo-lanes.js';
import { finalDraft, playbooks } from './draft.js';

export { DURATION, FIRST_BLOOD, spawnSchedule } from './demo-combat.js';
export type Entity = MatchReplayPackage['entities'][number];
export type Stats = Extract<ReplayEvent, { kind: 'hero_stats' }>;
export const OPENING_TICK = 3100;
export const objectiveSchedules = new WeakMap<MatchReplayPackage, readonly ScheduledObjective[]>();
const CHUNK = 200,
  P = (x: number, y: number): Vec2 => ({ x: Math.round(x), y: Math.round(y) });
const mix = (a: Vec2, b: Vec2, t: number) => P(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
interface Key {
  t: number;
  p: Vec2;
}
const deathDelay = (tick: number) => Math.min(620, 130 + Math.max(0, Math.floor((tick - 6000) / 54)));
function makeTracks(fights: Fight[], engagements: Engagement[], duration: number, winner: Side) {
  return bySeat((id, i) => {
    const side = sideOf(id), blue = side === 'blue', sign = blue ? 1 : -1, role = i % 5;
    const lane = role === 0 ? 'top' : role >= 3 ? 'bot' : 'mid';
    const base = map.bases[side].fountain.center;
    const keys = new Map<number, Vec2>([[0, P(base.x + sign * (role % 3) * 185, base.y + sign * Math.floor(role / 3) * 240)]]);
    for (let t = 400; t <= duration; t += 500) {
      const push = (winner === 'blue' ? 1 : -1) * 0.25 * (t / duration) ** 3;
      const progress = 0.42 + Math.sin(t / 1110 + i) * 0.07;
      const p = role === 1 ? map.camps[(Math.floor(t / 500) * 3 + i) % map.camps.length]!.position
        : onLane(lane, (blue ? progress : 1 - progress) + push);
      keys.set(t, P(p.x + Math.sin(i + t) * 150, p.y + (role === 4 ? -340 : 70)));
    }
    if (side === winner && duration > 0) {
      const end = P(14300 + (role % 3) * 320, 13900 + (role % 2) * 510);
      keys.set(duration, blue ? end : mirrorPoint(end));
    }
    for (const fight of engagements) {
      const p = fight.formation[id];
      if (!p) continue;
      for (const tick of keys.keys()) if (tick >= fight.start && tick <= fight.end) keys.delete(tick);
      keys.set(fight.start, p);
      keys.set(fight.end, p);
    }
    for (const fight of fights) {
      if (fight.victim !== id) continue;
      const at = fight.tick + deathDelay(fight.tick);
      const scene = engagements.find(e => e.start <= fight.tick && fight.tick <= e.end && e.formation[id]);
      const p = scene?.formation[id] ?? fight.position;
      keys.set(fight.tick, p);
      keys.set(at - 1, p);
      keys.set(at, base);
    }
    return [...keys].map(([t, p]) => ({ t, p })).sort((a, b) => a.t - b.t);
  });
}
export function upper<T>(list: readonly T[], time: number, value: (row: T) => number) {
  let lo = 0,
    hi = list.length;
  while (lo < hi) {
    const m = (lo + hi) >>> 1;
    if (value(list[m]!) <= time) lo = m + 1;
    else hi = m;
  }
  return lo;
}
function track(keys: readonly Key[], t: number) {
  const i = upper(keys, t, (k) => k.t),
    a = keys[Math.max(0, i - 1)]!,
    b = keys[Math.min(keys.length - 1, i)]!;
  return mix(a.p, b.p, clamp((t - a.t) / (b.t - a.t || 1), 0, 1));
}
export interface DamageSample {
  tick: number;
  seat: SeatId;
  amount: number;
}
export const damageLedgers = new WeakMap<MatchReplayPackage, readonly DamageSample[]>();
export function createDemoReplay(draft: LockedDraft = finalDraft, generation = 12,
  options?: { durationTicks?: number; seriesId?: string; swapSides?: boolean }): MatchReplayPackage {
  const duration = options?.durationTicks ?? DURATION;
  if (!Number.isSafeInteger(duration) || duration < 0) throw new RangeError('Expected a nonnegative integer durationTicks');
  const winner = draft.gameNumber === 5 ? 'blue' : 'red';
  const defender = winner === 'blue' ? 'red' : 'blue';
  const swap = options?.swapSides ?? draft.gameNumber % 2 === 0;
  const champions = bySeat(id => heroes.get(draft.assignments[id].championId)!);
  const { fights, objectives } = battleSchedule(duration, winner);
  const engagements = combatFormations(fights, objectives, champions);
  const seatFights = bySeat(id => engagements.filter(e => e.formation[id]));
  const engagementAt = (id: SeatId, t: number) => {
    const row = seatFights[id], e = row[upper(row, t, e => e.start) - 1];
    return e && t <= e.end ? e : undefined;
  };
  const positions = makeTracks(fights, engagements, duration, winner);
  const heroPos = (id: SeatId, t: number) => {
    const fight = engagementAt(id, t), p = fight?.formation[id];
    if (!fight || !p) return track(positions[id], t);
    const phase = (t - fight.start) * 0.16 + SEAT_IDS.indexOf(id);
    const ease = clamp(Math.min(t - fight.start, fight.end - t) / 12, 0, 1);
    return P(p.x + 18 * Math.sin(phase) * ease, p.y + 15 * Math.cos(phase) * ease);
  };
  const sampleTicks = Array.from({ length: Math.floor(duration / ECONOMY_SAMPLE_INTERVAL_TICKS) + 1 },
    (_, i) => i * ECONOMY_SAMPLE_INTERVAL_TICKS);
  const events: ReplayEvent[] = [],
    highlights: HighlightMarker[] = [],
    entities: Entity[] = [];
  type StateAt = (tick: number) => ReplayFrameState | undefined;
  const tracks: StateAt[] = [];
  function entity(spec: Entity, at: StateAt) {
    entities.push(spec);
    tracks.push(at);
  }
  const enrich = (p: Vec2, hp = 100, pose: ReplayFrameState['pose'] = 'idle', headingDeg = 0): ReplayFrameState => ({
    ...p,
    hp,
    pose,
    headingDeg,
    mana: 0,
    shield: 0,
  });
  const marker = (kind: HighlightMarker['kind'], tick: number, position: Vec2, focusSeats: SeatId[]) =>
    highlights.push({
      kind,
      tick,
      position,
      focusSeats,
      startTick: Math.max(0, tick - 90),
      endTick: Math.min(duration, tick + 65),
    });
  const deaths = bySeat(id => fights.filter(f => f.victim === id).map(f => f.tick));
  const respawn = (id: SeatId, t: number) => {
    const at = deaths[id][upper(deaths[id], t, (n) => n) - 1];
    return at === undefined ? 0 : Math.max(0, at + deathDelay(at) - t);
  };
  function opponent(fight: Engagement, id: SeatId, t: number) {
    const p = heroPos(id, t);
    let target: SeatId | undefined, nearest = Infinity;
    for (const other of fight.seats) {
      if (sideOf(other) === sideOf(id) || respawn(other, t)) continue;
      const q = heroPos(other, t), distance = Math.hypot(p.x - q.x, p.y - q.y);
      if (distance < nearest) {
        nearest = distance;
        target = other;
      }
    }
    return target;
  }
  const thresholds = [
    0, 1100, 2300, 3500, 4950, 6200, 8000, 9850, 11900, 14100, 16400, 18700, 21000, 23600, 26300, 29000, 31800, 34600,
  ];
  const level = (t: number) => upper(thresholds, t, (n) => n);
  const skillOrder: SkillSlot[] = [
    'Q',
    'E',
    'W',
    'Q',
    'Q',
    'R',
    'Q',
    'W',
    'Q',
    'W',
    'R',
    'W',
    'W',
    'E',
    'E',
    'R',
    'E',
    'E',
  ];
  const rankAt = (slot: SkillSlot, t: number) => skillOrder.slice(0, level(t)).filter((s) => s === slot).length;
  const maxHp = (c: ChampionProfile, t: number) => statAtLevel(c, 'health', level(t));
  const maxMp = (c: ChampionProfile, t: number) => statAtLevel(c, 'mana', level(t));
  const cash = bySeat(() => [] as number[]),
    casts = bySeat(() => [] as { tick: number; slot: SkillSlot | 'AA'; target: SeatId }[]);
  const hits = bySeat(() => [] as { tick: number; attacker: SeatId; power: number }[]);
  const vitality = (id: SeatId, t: number, includeImpact = true) => {
    if (respawn(id, t)) return 0;
    const c = champions[id],
      i = SEAT_IDS.indexOf(id),
      soon = deaths[id][upper(deaths[id], t, (n) => n)] ?? Infinity;
    const base = maxHp(c, t) * (0.91 + 0.09 * Math.cos(t / 170 + i)) * clamp((soon - t) / 95, 0.04, 1);
    const row = hits[id],
      end = upper(row, includeImpact ? t : t - 0.01, (h) => h.tick);
    let damage = 0;
    for (let n = end - 1; n >= 0 && t - row[n]!.tick < 120; n--)
      damage += row[n]!.power * (1 - (t - row[n]!.tick) / 120);
    return Math.max(1, Math.round(base - damage));
  };
  const marks = new Set<number>([0, duration]);
  const castFrames = new Map<number, Set<number>>();
  for (const [i, id] of SEAT_IDS.entries()) {
    const c = champions[id];
    entity({ kind: 'hero', id, seatId: id }, (t) => {
      const p = heroPos(id, t), down = respawn(id, t), fight = engagementAt(id, t);
      const last = casts[id][upper(casts[id], t, (k) => k.tick) - 1];
      const recent = last && t - last.tick < 12 ? last : undefined;
      const target = fight && !down
        ? (last && last.tick >= fight.start && !respawn(last.target, t) ? last.target : opponent(fight, id, t))
        : recent?.target;
      const aim = heroPos(target ?? id, target ? t : t + 4);
      return {
        ...enrich(
          p,
          vitality(id, t),
          down ? 'dead' : recent && recent.slot !== 'AA' ? 'cast' : target ? 'attack' : 'move',
          heading(aim.x - p.x, aim.y - p.y),
        ),
        mana: Math.round(maxMp(c, t) * (0.76 + 0.2 * Math.cos(t / 240 + i))),
        shield: !down && t % 380 < 42 ? 70 : 0,
      };
    });
    for (const t of deaths[id]) {
      marks.add(t);
      marks.add(t + deathDelay(t));
    }
    for (let t = 0; t < duration; t += 600)
      events.push({
        kind: 'intent',
        tick: t,
        position: heroPos(id, t),
        seatId: id,
        intentTag: [
          '控线 · 等待尾刀',
          '压低血线 · 换血',
          '排查河口视野',
          '拉开身位 · 诱出控制',
          '抱团转线',
          '保留爆发 · 集火',
        ][(t / 600 + i) % 6]!,
      });
  }
  for (const { tick, killer, victim, assists, position, kind } of fights) {
    const streak = fights.filter(f => f.killer === killer && f.tick <= tick && tick - f.tick < 200).length;
    events.push({ kind: 'kill', tick, killer, victim, assists, position, streak });
    if (kind) marker(kind, tick, position, [killer, victim, ...assists]);
  }
  for (const { claim: tick, spawn: start, monster, element, slayer, stolen } of objectives) {
    const pit = pitFor(monster);
    events.push({ kind: 'epic_objective', tick, position: pit.center, monster, slayer,
      creditedSide: sideOf(slayer), stolen, ...(element && { element }) });
    marker(stolen ? 'steal' : pit === map.pits.dragon ? 'dragon' : 'baron', tick, pit.center, [slayer]);
    entity({ kind: 'monster', id: monster + '-' + (tick / 20), monsterKind: monster, campId: pit.id }, (t) =>
      t >= start && t < tick
        ? enrich(
            pit.center,
            Math.max(1, Math.round(8700 * Math.min(1, (tick - t) / 110))),
            tick - t < 125 ? 'attack' : 'idle',
          )
        : undefined,
    );
    marks.add(start);
    marks.add(tick);
  }
  const finalCrystal = duration - (1860 - 1821) * 20;
  const inhibitorDown = (tick: number) => (tick >= 30400 && tick < 35200) || (finalCrystal >= 0 && tick >= finalCrystal);
  for (const site of map.structures) {
    const health = [{ tick: 0, hp: 3500 }];
    entity({ id: site.id, kind: 'structure' }, (t) => {
      const hp = health[upper(health, t, (v) => v.tick) - 1]!.hp;
      return enrich(site.position, hp, hp === 0 ? 'dead' : 'idle');
    });
    const creditedSide = site.side === 'red' ? 'blue' : 'red',
      emit = (kind: 'structure_destroyed' | 'inhibitor_respawn', tick: number) => {
        if (tick < 0 || tick > duration) return;
        const event = { kind, tick, position: site.position, structureId: site.id, creditedSide } as const;
        marks.add(tick);
        health.push({ tick: event.tick, hp: kind === 'inhibitor_respawn' ? 3500 : 0 });
        if (kind === 'inhibitor_respawn')
          events.push({ kind, tick: event.tick, position: site.position, structureId: site.id });
        else {
          events.push({ ...event, kind });
          marker('tower', event.tick, site.position, [creditedSide === 'blue' ? 'B4' : 'R4']);
        }
      };
    if (site.kind === 'turret' && site.tier === 'outer') {
      const base = site.lane === 'mid' ? 170 : site.lane === 'bot' ? 242 : 303;
      for (let n = 0; n < 5; n++) {
        const tick = (base + n * 82 + (site.side === 'red' ? 0 : 63)) * 20;
        if (tick > duration) break;
        health.push({ tick, hp: 3500 - (n + 1) * 500 });
        events.push({
          kind: 'turret_plate',
          tick,
          position: site.position,
          structureId: site.id,
          creditedSide,
          platesRemaining: 4 - n,
        });
      }
      emit('structure_destroyed', (base + 448 + (site.side === 'blue' ? 136 : 0)) * 20);
    } else if (site.kind === 'turret' && site.side === defender)
      emit(
        'structure_destroyed',
        site.tier === 'nexus'
          ? duration - (site.id.endsWith('1') ? 35 : 20) * 20
          : (site.tier === 'inner' ? 1060 + LANES.indexOf(site.lane!) * 94 : 1435 + LANES.indexOf(site.lane!) * 98) * 20,
      );
    else if (site.id === defender + '-mid-crystal') {
      if (30400 < finalCrystal) emit('structure_destroyed', 30400);
      if (35200 < finalCrystal) emit('inhibitor_respawn', 35200);
      emit('structure_destroyed', finalCrystal);
    } else if (site.id === defender + '-nexus') emit('structure_destroyed', duration);
  }
  for (const camp of map.camps)
    entity({ id: camp.id, kind: 'monster', campId: camp.id, monsterKind: camp.kind }, (t) =>
      (t + camp.position.x) % 2600 < 2030 ? enrich(camp.position, 1450) : undefined,
    );
  for (const c of map.scuttles)
    entity({ id: c.id, kind: 'monster', campId: c.id, monsterKind: 'scuttle' }, (t) =>
      enrich(mix(c.waypoints[0]!, c.waypoints.at(-1)!, 0.5 + 0.48 * Math.sin(t / 210)), 420, 'move'),
    );
  const waveFronts = Array.from({ length: Math.floor(duration / WAVE_PERIOD) + 1 }, (_, wave) => {
    const start = wave * WAVE_PERIOD;
    const push = 0.22 * (start / (duration || 1)) ** 3 * (winner === 'blue' ? 1 : -1);
    return 0.49 + 0.045 * Math.sin(start / 1200) + push;
  });
  for (const side of SIDES) {
    for (const lane of LANES) {
      const owner = ((side === 'blue' ? 'R' : 'B') + (lane === 'mid' ? 3 : lane === 'top' ? 1 : 4)) as SeatId;
      for (const [slot, minion] of waveMinions.entries()) {
        const id = [side, lane, slot].join('-');
        const active = (wave: number) => minion.kind === 'super'
          ? side === winner && lane === 'mid' && inhibitorDown(wave * WAVE_PERIOD)
          : minion.kind !== 'siege' || (wave + 1) % 3 === 0;
        entity({ id, kind: 'minion', minionKind: minion.kind, side, lane }, t => {
          const wave = Math.floor(t / WAVE_PERIOD), age = t % WAVE_PERIOD;
          if (age < minion.dieAge && active(wave)) return minionAt(lane, side, minion, age, waveFronts[wave]!);
        });
        for (const [wave, front] of waveFronts.entries()) {
          const tick = wave * WAVE_PERIOD + minion.dieAge;
          if (tick > duration || !active(wave)) continue;
          marks.add(tick);
          if (respawn(owner, tick) || engagementAt(owner, tick)) continue;
          const position = heroPos(owner, tick), { x, y } = minionAt(lane, side, minion, minion.dieAge, front);
          if (Math.hypot(position.x - x, position.y - y) > 950) continue;
          events.push({ kind: 'cast', tick, position, seatId: owner, slot: 'AA', targetId: id, targetPos: { x, y } });
          cash[owner].push(tick);
        }
      }
    }
  }
  for (const [i, id] of SEAT_IDS.entries()) {
    const wp = map.brushes[(i * 3) % map.brushes.length]!.polygon[0]!;
    entity({ kind: 'ward', id: 'ward-' + id, owner: id }, (t) =>
      t > 1600 && (t + i * 137) % 3500 < 1700 ? enrich(wp, 3) : undefined,
    );
  }
  for (const [i, kind] of (['turret', 'beacon', 'herald'] as const).entries())
    entity({ kind: 'summon', id: 'summon-' + kind, owner: i === 2 ? 'R2' : 'R5', summonKind: kind }, (t) =>
      i === 2
        ? t >= 14600 && t <= 15700
          ? enrich(onLane('mid', 0.63 - (t - 14600) / 7000), 900, 'move')
          : undefined
        : (t + i * 700) % 1400 < 280
          ? enrich(heroPos('R5', t - ((t + i * 700) % 1400)), 220)
          : undefined,
    );
  function cast(tick: number, id: SeatId, slot: SkillSlot | 'AA', target: SeatId) {
    if (tick < 0 || tick > duration || respawn(id, tick) || respawn(target, tick)) return;
    const position = heroPos(id, tick), targetPos = heroPos(target, tick);
    events.push({ kind: 'cast', tick, seatId: id, slot, position, targetId: target, targetPos });
    casts[id].push({ tick, slot, target });
    // A strike changes just its participants between the regular world frames.
    const actors = castFrames.get(tick) ?? new Set<number>();
    actors.add(SEAT_IDS.indexOf(id));
    actors.add(SEAT_IDS.indexOf(target));
    castFrames.set(tick, actors);
    const power = slot === 'AA' ? champions[id].baseStats.attackDamage : champions[id].kit[slot].primitives.reduce(
      (sum, p) => sum + ('damage' in p && p.damage ? p.damage.base + Math.round(level(tick) / 4) * p.damage.perRank : 0), 0);
    if (power) hits[target].push({ tick, attacker: id, power });
  }
  for (const [i, id] of SEAT_IDS.entries())
    for (let t = 620 + i * 91, n = 0; t < duration - 60; t += 390 + i * 13, n++) {
      const p = heroPos(id, t),
        slot = SKILL_SLOTS[n % 4]!;
      if (engagementAt(id, t) || respawn(id, t) || !rankAt(slot, t)) continue;
      const target = SEAT_IDS.filter((s) => sideOf(s) !== sideOf(id) && !respawn(s, t) && !engagementAt(s, t))
        .map((s) => {
          const q = heroPos(s, t);
          return { s, range: Math.hypot(p.x - q.x, p.y - q.y) };
        })
        .sort((a, b) => a.range - b.range)[0];
      const reach = Math.max(
        900,
        ...champions[id].kit[slot].primitives.map((primitive) => primitive.range + primitive.radius + 450),
      );
      if (target && target.range <= reach) cast(t, id, slot, target.s);
    }
  for (const { tick, killer, victim } of fights) {
    cast(tick - 18, killer, 'Q', victim);
    cast(tick - 3, killer, rankAt('R', tick) ? 'R' : 'E', victim);
  }
  if (fights.some(f => f.kind === 'first_blood')) cast(FIRST_BLOOD - 34, 'B2', 'Q', 'R3');
  for (const fight of engagements) {
    for (const [i, id] of fight.seats.entries()) {
      const cadence = 14 + (i * 3) % 9;
      for (let tick = fight.start + 5 + i % 6, n = 0; tick <= fight.end - 10; tick += cadence, n++) {
        if (respawn(id, tick)) continue;
        // Give the opening hook and the mid laner's eight-tick windup their own camera beat.
        if (tick >= FIRST_BLOOD - 26 && tick <= FIRST_BLOOD - 16) continue;
        const target = opponent(fight, id, tick);
        if (!target || casts[id].some(c => c.tick === tick)) continue;
        const skills = SKILL_SLOTS.filter(slot => rankAt(slot, tick) > 0);
        const slot = n % 3 === 1 ? skills[(Math.floor(n / 3) + i) % skills.length]! : 'AA';
        cast(tick, id, slot, target);
      }
    }
  }
  for (const [i, pid] of Array.from(
    { length: 16 },
    (_, i) => ('P' + String(i + 1).padStart(2, '0')) as Extract<Entity, { kind: 'skillshot' }>['primitiveId'],
  ).entries()) {
    const id =
      SEAT_IDS.find((s) => SKILL_SLOTS.some((k) => champions[s].kit[k].primitives.some((p) => p.id === pid))) ?? 'B3';
    const slot = SKILL_SLOTS.find((k) => champions[id].kit[k].primitives.some((p) => p.id === pid)) ?? 'Q';
    const t = 10220 + i * 115,
      origin = heroPos(id, t),
      target = heroPos(SEAT_IDS[(SEAT_IDS.indexOf(id) + 5) % 10]!, t);
    const geometry: Extract<Entity, { kind: 'skillshot' }>['geometry'] =
      i === 4
        ? { shape: 'ring', center: origin, radius: 640, innerRadius: 450 }
        : i === 5
          ? { shape: 'cone', origin, direction: P(target.x - origin.x, target.y - origin.y), radius: 650, angleDeg: 75 }
          : i === 8 || i === 12
            ? { shape: 'wall', from: origin, to: target, width: 130 }
            : i === 3 || i === 13
              ? { shape: 'circle', center: target, radius: 520 }
              : {
                  shape: 'line',
                  origin,
                  direction: P(target.x - origin.x, target.y - origin.y),
                  width: 95,
                  range: 840,
                };
    cast(t, id, slot, SEAT_IDS[(SEAT_IDS.indexOf(id) + 5) % 10]!);
    entity({ id: 'operator-' + pid, kind: 'skillshot', owner: id, primitiveId: pid, geometry }, (time) =>
      time >= t && time < t + 26 ? enrich(mix(origin, target, (time - t) / 26)) : undefined,
    );
    marks.add(t + 26);
  }
  for (const [n, t] of [3120, 5400, 7850, 13930, 16180, 18670, 22380, 26760, 28900, 32890, 35610, 36210].entries()) {
    if (t + 48 > duration) continue;
    const blue = n % 3 !== 1,
      from: SeatId = blue ? 'B2' : 'R2',
      to: SeatId = blue ? 'B3' : 'R3',
      foe: SeatId = blue ? 'R3' : 'B3';
    const position = heroPos(from, t),
      proposalId = 'rally-' + n,
      request = {
        kind: 'PROPOSE' as const,
        intent: 'GANK' as const,
        targetId: foe,
        rallyPos: heroPos(foe, t),
        etaTicks: 32,
        invitedSeats: [to],
        needTag: 'BURST_FOLLOW' as const,
      };
    events.push({ kind: 'comms', tick: t, position, message: { from, tick: t, proposalId, operation: request } });
    const tick = t + 18,
      locked = n % 4 !== 1;
    const operation = locked
      ? { kind: 'ACK' as const, proposalId, readyInTicks: 6 }
      : { kind: 'REJECT' as const, proposalId, reason: 'WAVE_TRAPPED' as const };
    events.push({ kind: 'comms', tick, position, message: { from: to, proposalId, tick, operation } });
    if (locked) {
      events.push({
        kind: 'contract_locked',
        tick,
        position,
        contract: {
          proposalId,
          initiator: from,
          openedTick: t,
          request,
          responses: [{ kind: 'ACK', seatId: to, tick, readyInTicks: 6 }],
          status: 'LOCKED_CONTRACT',
          lockedTick: tick,
          executeTick: tick + 30,
        },
      });
      marker('contract', tick, position, [from, to]);
    } else
      events.push({ kind: 'contract_aborted', tick, position, proposalId, side: sideOf(from), reason: 'ALL_REJECTED' });
  }
  const inventories: Record<string, ItemId[]> = {
    Mage: ['sorcerer_shoes', 'luden_echo', 'zhonya_hourglass', 'deathcap', 'void_staff', 'liandry_mask'],
    Tank: ['plated_steelcaps', 'sunfire_aegis', 'thornmail', 'force_of_nature', 'randuin_omen', 'gargoyle_plate'],
    Support: ['lucidity_boots', 'redemption', 'locket', 'ardent_censer', 'thornmail', 'zhonya_hourglass'],
  };
  for (const [i, id] of SEAT_IDS.entries()) {
    cash[id].sort((a, b) => a - b);
    casts[id].sort((a, b) => a.tick - b.tick);
    const c = champions[id];
    const summonerCasts: [number[], number[]] = [[], []];
    const spellCd = { flash: 6000, smite: 1200, ignite: 3600, cleanse: 4200, teleport: 6000, exhaust: 4200, heal: 4800, barrier: 3600, ghost: 4200 };
    draft.assignments[id].summonerSpells.forEach((spell, n) => {
      const use = summonerCasts[n]!,
        combat = fights.filter(f => f.killer === id || f.victim === id || f.assists.includes(id)).map(f => f.tick - 7);
      const times = spell === 'smite' ? objectives.filter(o => o.slayer === id).map(o => o.claim) : combat;
      for (const t of times) {
        if (t < 0 || t > duration || t - (use.at(-1) ?? -10000) < spellCd[spell]) continue;
        use.push(t);
        events.push({
          kind: 'cast',
          tick: t,
          seatId: id,
          slot: n === 0 ? 'SUMMONER_1' : 'SUMMONER_2',
          position: heroPos(id, t),
        });
      }
    });
    const skillTicks: Record<SkillSlot, number[]> = { Q: [], W: [], E: [], R: [] };
    for (const c of casts[id]) if (c.slot !== 'AA') skillTicks[c.slot].push(c.tick);
    const times = new Set([
      ...thresholds,
      ...summonerCasts.flat(),
      ...sampleTicks, duration,
      ...cash[id],
      ...Object.values(skillTicks).flat(),
      ...deaths[id],
      ...deaths[id].map((t) => t + deathDelay(t)),
    ]);
    for (const t of [...times].filter(t => t <= duration).sort((a, b) => a - b)) {
      const lv = level(t),
        cs =
          upper(cash[id], t, (n) => n) + (i % 5 === 1 ? Math.floor(t / 154) : i % 5 === 4 ? Math.floor(t / 1390) : 0);
      const skill = (slot: SkillSlot) => {
        const rank = rankAt(slot, t);
        const uses = skillTicks[slot], last = uses[upper(uses, t, tick => tick) - 1];
        return {
          rank,
          cooldownTicks: last !== undefined
            ? Math.max(0, (c.kit[slot].cooldownTicksByRank[Math.max(0, rank - 1)] ?? 100) - (t - last))
            : 0,
        };
      };
      const items = inventories[c.class] ?? [
        'berserker_greaves',
        'infinity_edge',
        'rapid_firecannon',
        'bloodthirster',
        'guardian_angel',
        'lord_dominiks_regards',
      ];
      const purchases = [4200, 8000, 13200, 18400, 24200, 30600],
        complete = upper(purchases, t, (n) => n),
        owned: ItemId[] = items.slice(0, complete);
      if (!complete) {
        owned.push(ITEM_CATALOG[items[1]!].recipe[0] ?? 'long_sword');
        if (t >= 1150) owned.unshift('boots');
      } else if (complete < 6) {
        const fraction = (t - purchases[complete - 1]!) / (purchases[complete]! - purchases[complete - 1]!);
        const recipe = ITEM_CATALOG[items[complete]!].recipe;
        owned.push(...recipe.slice(0, Math.min(6 - complete, Math.ceil(fraction * recipe.length))));
      }
      const inventory = Array.from({ length: 6 }, (_, n) =>
        owned[n] ? { itemId: owned[n]!, cooldownTicks: 0 } : null,
      );
      const cooldown = (n: 0 | 1) => {
        const uses = summonerCasts[n],
          last = uses[upper(uses, t, (v) => v) - 1];
        return last === undefined ? 0 : Math.max(0, spellCd[draft.assignments[id].summonerSpells[n]] - (t - last));
      };
      const gold = 500 + Math.floor(t * 0.265) + cs * 19 + fights.filter(f => f.killer === id && f.tick <= t).length * 300;
      events.push({
        kind: 'hero_stats',
        tick: t,
        position: heroPos(id, t),
        seatId: id,
        level: lv,
        cs,
        gold, earned: gold,
        experience: Math.floor(t * (0.55 + i * 0.003)),
        maxHp: maxHp(c, t),
        maxMana: maxMp(c, t),
        inventory,
        skills: { Q: skill('Q'), W: skill('W'), E: skill('E'), R: skill('R') },
        summonerCooldownTicks: [cooldown(0), cooldown(1)],
        respawnTicksRemaining: respawn(id, t),
        cpuMs: Math.round((1.4 + (1 + Math.sin(t / 185 + i)) * 0.9) * 100) / 100,
      });
    }
  }
  events.sort((a, b) => a.tick - b.tick);
  highlights.sort((a, b) => a.tick - b.tick);
  const ledger: DamageSample[] = [];
  for (const id of SEAT_IDS) {
    hits[id].sort((a, b) => a.tick - b.tick);
    const row = hits[id];
    for (let i = 0; i < row.length;) {
      const tick = row[i]!.tick;
      let remaining = vitality(id, tick, false) - 1;
      while (i < row.length && row[i]!.tick === tick) {
        const hit = row[i++]!,
          amount = Math.min(Math.max(0, remaining), hit.power);
        remaining -= amount;
        ledger.push({ tick, seat: hit.attacker, amount });
      }
    }
    for (const f of fights.filter(f => f.victim === id))
      ledger.push({ tick: f.tick, seat: f.killer, amount: vitality(id, f.tick - 1) });
  }
  const totals = { blue: new Map<SeatId, Stats>(), red: new Map<SeatId, Stats>() };
  let cursor = 0;
  const economySamples = sampleTicks.map(tick => {
    while (cursor < events.length && events[cursor]!.tick <= tick) {
      const e = events[cursor++]!;
      if (e.kind === 'hero_stats') totals[sideOf(e.seatId)].set(e.seatId, e);
    }
    const diff = (key: 'gold' | 'experience') =>
      SIDES.reduce(
        (sum, s) => sum + (s === 'blue' ? 1 : -1) * [...totals[s].values()].reduce((v, e) => v + e[key], 0),
        0,
      );
    return { tick, goldDiff: diff('gold'), experienceDiff: diff('experience') };
  });
  function chunk(start: number, count: number) {
    const previous: (ReplayFrameState | undefined)[] = [];
    const frames = Array.from({ length: count }, (_, offset) => {
      const t = start + offset, changes: ReplayFrameChange[] = [];
      function sample(entity: number) {
        const state = tracks[entity]!(t), old = previous[entity];
        if (state && !old) changes.push({ kind: 'spawn', entity, state });
        else if (!state && old) changes.push({ kind: 'remove', entity });
        else if (state && old) {
          const delta = Object.fromEntries(Object.entries(state).filter(([k, v]) => old[k as keyof ReplayFrameState] !== v));
          if (Object.keys(delta).length) changes.push({ kind: 'update', entity, state: delta });
        }
        previous[entity] = state;
      }
      if (!offset || t % 10 === 0 || marks.has(t)) tracks.forEach((_, entity) => sample(entity));
      else {
        const actors = castFrames.get(t);
        if (actors) [...actors].sort((a, b) => a - b).forEach(sample);
      }
      return changes;
    });
    return encodeReplayChunk(start, frames).data;
  }
  const chunks = Array.from({ length: Math.ceil((duration + 1) / CHUNK) }, (_, i) => {
    const startTick = i * CHUNK,
      tickCount = Math.min(CHUNK, duration + 1 - startTick);
    let bytes: Uint8Array<ArrayBuffer> | undefined;
    return {
      startTick,
      tickCount,
      get data() {
        return (bytes ??= chunk(startTick, tickCount));
      },
    };
  });
  const result: MatchReplayPackage = {
    header: {
      version: 1,
      mapId: 'rift-v1',
      tickRateHz: 20,
      matchId: 'horizon-finals-g' + draft.gameNumber,
      seriesId: options?.seriesId ?? 'horizon-invitational',
      catalogVersion: SEAT_IDS.map(id => champions[id].lolPatch).find(Boolean) ?? 'rift-64',
      seed: '913625',
      durationTicks: duration,
      winner,
      roster: bySeat(id => {
        const homeSeat = swap ? flipSeat(id) : id;
        return { family: seatFamily[homeSeat], modelId: champions[id].prototype?.modelId ?? seatName(homeSeat),
          championId: champions[id].slug, workspaceVersion: homeSeat + '-g' + generation };
      }),
      draft,
      playbooks,
    },
    events,
    highlights,
    economySamples,
    entities,
    frames: { encoding: REPLAY_FRAME_ENCODING, chunks },
  };
  objectiveSchedules.set(result, objectives);
  damageLedgers.set(
    result,
    ledger.sort((a, b) => a.tick - b.tick),
  );
  return result;
}
