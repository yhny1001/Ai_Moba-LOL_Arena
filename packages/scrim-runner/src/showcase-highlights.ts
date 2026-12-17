import { SEAT_IDS, TICK_RATE_HZ } from '@arena/protocol';
import type { CompanionKind, MatchReplayPackage, ReplayEvent, SeatId, Vec2 } from '@arena/protocol';
import { RiftWorld, type RiftRequest } from '@arena/rift-sim';

const priority = {
  darius_five_stack_execute: 100, pyke_x_execute: 99, yasuo_last_breath: 98, orianna_group_pull: 97,
  yasuo_wind_wall: 96, aatrox_world_ender: 95, zed_shadow: 94, zed_death_mark: 93,
  teamfight: 92, multi_kill: 91, lee_sin_collateral: 90, darius_five_stacks: 88, vayne_silver_bolts: 85,
  malphite_knockup: 89, vayne_wall_stun: 87, aatrox_third_q: 86, orianna_pull: 83, darius_execute: 82, caitlyn_snipe: 76, thresh_lantern: 75,
  lux_final_spark: 74, nexus_destroyed: 70,
};
export type ShowcaseHighlight = {
  matchId: string; kind: keyof typeof priority; tick: number; time: string; position: Vec2;
  seats: readonly SeatId[]; evidence: string;
};

export function gameClock(tick: number) {
  const seconds = Math.floor(tick / TICK_RATE_HZ);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') + '.' +
    String((tick % TICK_RATE_HZ) * 1000 / TICK_RATE_HZ).padStart(3, '0');
}

// Give each observed play a chance to appear before picking repeats. Ordering is independent of CPU timings.
export function topHighlights(rows: readonly ShowcaseHighlight[]) {
  const ranked = [...rows].sort((a, b) => priority[b.kind] - priority[a.kind] || b.seats.length - a.seats.length ||
    a.tick - b.tick || a.matchId.localeCompare(b.matchId));
  const picks: ShowcaseHighlight[] = [], kinds = new Set<string>();
  for (const row of ranked) {
    if (kinds.has(row.kind)) continue;
    picks.push(row); kinds.add(row.kind);
    if (picks.length === 12) return picks;
  }
  for (const row of ranked) {
    if (picks.every(p => p.matchId !== row.matchId || Math.abs(p.tick - row.tick) >= 80)) picks.push(row);
    if (picks.length === 12) break;
  }
  return picks;
}

const isSeat = (id?: string): id is SeatId => SEAT_IDS.includes(id as SeatId);
type Cast = Extract<ReplayEvent, { kind: 'cast' }>;
type Stats = Extract<ReplayEvent, { kind: 'hero_stats' }>;
type Status = Pick<ReturnType<RiftWorld['observation']>['self'], 'marks' | 'resourceType' | 'resource' | 'maxResource'>;

// Read only after settlement. The replay codec exposes companions as summons, and airborne events have no caster.
// Keep the actual deployment and forced-movement identities alongside the frame they came from.
class ShowcaseObserver {
  readonly candidates: ShowcaseHighlight[] = [];
  readonly companions = new Map<string, { kind: CompanionKind; owner: SeatId; tick: number }>();
  readonly status = new Map<Stats, Status>();
  readonly counts = { airborne: 0, missile_blocked: 0, mark_proc: 0, transform: 0, emote: 0, missile_hit: 0 };
  readonly peakFuel = Object.fromEntries(SEAT_IDS.map(id => [id, 0])) as Record<SeatId, number>;
  private readonly ults = new Map<SeatId, Cast>();
  private readonly bleed = new Map<string, number>();
  private readonly airborne = new Map<SeatId, { tick: number; until: number }>();
  private readonly condemns = new Map<SeatId, { caster: SeatId; end: Vec2; until: number; stunned: number }>();
  private nextEvent = 0;

  sample(world: RiftWorld) {
    const { tick } = world, matchId = world.request.matchId;
    const add = (kind: ShowcaseHighlight['kind'], position: Vec2, seats: SeatId[], evidence: string) =>
      this.candidates.push({ matchId, kind, tick, time: gameClock(tick), position: { ...position }, seats, evidence });
    for (const h of world.heroList) {
      this.peakFuel[h.seatId] = Math.max(this.peakFuel[h.seatId], h.fuelUsed ?? 0);
      const movement = h.forcedMove, previous = this.condemns.get(h.seatId);
      if (movement?.source.spec.slug === 'vayne' && movement.slam?.wallSlamStunTicks) {
        this.condemns.set(h.seatId, { caster: movement.source.seatId, end: movement.end, until: movement.start + movement.ticks, stunned: h.stunned });
      } else if (previous) {
        if (h.hp && !movement && tick <= previous.until && h.stunned > Math.max(tick, previous.stunned) &&
            (h.position.x !== previous.end.x || h.position.y !== previous.end.y))
          add('vayne_wall_stun', h.position, [previous.caster,h.seatId], 'Condemn displacement stopped at wall, stun until ' + h.stunned);
        this.condemns.delete(h.seatId);
      }
    }
    for (const d of world.deployables) {
      if (!d.companionKind || this.companions.has(d.id)) continue;
      this.companions.set(d.id, { kind: d.companionKind, owner: d.owner.seatId, tick: d.born! });
      if (d.companionKind === 'shadow' && d.owner.spec.slug === 'zed') add('zed_shadow', d.position, [d.owner.seatId], d.id);
      if (d.companionKind === 'lantern') add('thresh_lantern', d.position, [d.owner.seatId], d.id);
    }
    // Instant spells can emit their effect before their cast event at the same tick.
    const events = world.events.slice(this.nextEvent);
    this.nextEvent = world.events.length;
    for (const e of events) if (e.kind === 'cast' && e.slot === 'R') this.ults.set(e.seatId, e);
    const pulled: SeatId[] = [];
    for (const e of events) {
      if (Object.hasOwn(this.counts, e.kind)) this.counts[e.kind as keyof typeof this.counts]++;
      if (e.kind === 'hero_stats') {
        const h = world.fog.self(world.heroes[e.seatId]);
        this.status.set(e, { marks: h.marks, resourceType: h.resourceType, resource: h.resource, maxResource: h.maxResource });
      } else if (e.kind === 'transform' && e.active && e.formId === 'world_ender') {
        add('aatrox_world_ender', e.position, [e.seatId], e.gear?.id ?? e.formId);
      } else if (e.kind === 'mark_proc' && isSeat(e.targetId)) {
        const kind = { death_mark: 'zed_death_mark', hemorrhage: 'darius_five_stacks', silver_bolts: 'vayne_silver_bolts' } as const;
        if (Object.hasOwn(kind, e.markId))
          add(kind[e.markId as keyof typeof kind], e.position, [e.sourceSeat, e.targetId], e.markId + ' × ' + e.stacks);
      } else if (e.kind === 'airborne' && isSeat(e.targetId)) {
        const victim = world.heroes[e.targetId];
        const move = victim.forcedMove;
        if (move?.source.spec.slug === 'orianna' && move.start === tick) pulled.push(e.targetId);
        const prior = this.airborne.get(e.targetId);
        const yasuo = events.find(c => c.kind === 'cast' && c.slot === 'R' && c.targetId === e.targetId && world.heroes[c.seatId].spec.slug === 'yasuo');
        if (yasuo?.kind === 'cast' && prior && prior.until > tick) {
          const suspend = world.heroes[yasuo.seatId].spec.kit.R.primitives.find(p => p.id === 'P26')!;
          if (tick + e.durationTicks === prior.until + suspend.suspendTicks)
            add('yasuo_last_breath', e.position, [yasuo.seatId, e.targetId], 'airborne at ' + prior.tick + ', R extends by ' + suspend.suspendTicks);
        }
        this.airborne.set(e.targetId, { tick, until: Math.max(tick + e.durationTicks, prior?.until ?? 0) });
        // P20 emits a 30-tick lift on impact. In these lineups only Malphite has that charge.
        for (const u of this.ults.values()) {
          const source = world.heroes[u.seatId], p = source.spec.kit.R.primitives[0]!;
          if (source.side === victim.side) continue;
          if (p.id === 'P20' && tick > u.tick && tick <= u.tick + p.dashTicks && e.durationTicks === p.knockupTicks &&
              Math.hypot(source.position.x-e.position.x, source.position.y-e.position.y) <= p.radius+victim.radius)
            add('malphite_knockup', e.position, [u.seatId, e.targetId], 'R at ' + u.tick);
          if (p.id === 'P25' && e.durationTicks === p.pathKnockupTicks && u.targetId !== e.targetId && isSeat(u.targetId) &&
              world.heroes[u.targetId].forcedMove?.source === source && world.heroes[u.targetId].forcedMove?.hit.has(victim.index))
            add('lee_sin_collateral', e.position, [u.seatId, u.targetId, e.targetId], 'R at ' + u.tick);
        }
      } else if (e.kind === 'kill') {
        this.airborne.delete(e.victim);
        if (!e.killer) continue;
        const killer = world.heroes[e.killer], cast = this.ults.get(e.killer);
        const execute = killer.spec.kit.R.primitives.find(p => p.id === 'P15');
        if (execute && cast && tick === cast.tick + execute.castDelayTicks && killer.skills.R.cooldownTicks === 0 &&
            cast.targetId === e.victim) {
          const stacks = this.bleed.get(e.victim) ?? 0;
          add(killer.spec.slug === 'pyke' ? 'pyke_x_execute' : stacks === 5 ? 'darius_five_stack_execute' : 'darius_execute',
            e.position, [e.killer, e.victim], 'R at ' + cast.tick + ', kill + R reset' + (killer.spec.slug === 'darius' ? ', hemorrhage × ' + stacks : ''));
        }
      } else if (e.kind === 'cast' && e.slot === 'Q' && world.heroes[e.seatId].spec.slug === 'aatrox' &&
          world.heroes[e.seatId].skills.Q.stage === 2) {
        add('aatrox_third_q', e.position, [e.seatId], 'Q3 cast after the first two strikes');
      } else if (e.kind === 'cast' && e.slot === 'R') {
        const slug = world.heroes[e.seatId].spec.slug;
        if (slug === 'caitlyn' || slug === 'lux') add(slug === 'caitlyn' ? 'caitlyn_snipe' : 'lux_final_spark',
          e.position, [e.seatId, ...(isSeat(e.targetId) ? [e.targetId] : [])], 'R cast');
      } else if (e.kind === 'structure_destroyed' && e.structureId.endsWith('-nexus')) {
        add('nexus_destroyed', e.position, [], e.structureId);
      }
    }
    if (pulled.length) {
      const move = world.heroes[pulled[0]!].forcedMove!;
      add(pulled.length > 1 ? 'orianna_group_pull' : 'orianna_pull', move.end, [move.source.seatId, ...pulled], 'shockwave: ' + pulled.join(', '));
    }
    for (const h of world.heroList) this.bleed.set(h.id, h.marks.hemorrhage?.stacks ?? 0);
  }

  finish(replay: MatchReplayPackage) {
    const entities = new Map(replay.entities.map(entity => [entity.id, entity]));
    for (const e of replay.events) {
      if (e.kind !== 'missile_blocked') continue;
      const wall = entities.get(e.blockerId);
      if (wall?.kind === 'skillshot' && wall.primitiveId === 'P09' && replay.header.roster[wall.owner].championId === 'yasuo')
        this.candidates.push({ matchId: replay.header.matchId, kind: 'yasuo_wind_wall', tick: e.tick, time: gameClock(e.tick),
          position: e.position, seats: [wall.owner], evidence: e.blockerId + ' blocked ' + e.missileId });
    }
    for (const h of replay.highlights) if (h.kind === 'multi_kill' || h.kind === 'teamfight')
      this.candidates.push({ matchId: replay.header.matchId, kind: h.kind, tick: h.tick, time: gameClock(h.tick),
        position: h.position, seats: h.focusSeats, evidence: h.kind });
  }
}

export function simulateShowcase(request: RiftRequest) {
  const world = new RiftWorld(request), observer = new ShowcaseObserver();
  observer.sample(world);
  while (world.step()) observer.sample(world);
  return { world, observer };
}
