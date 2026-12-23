import type { ChampionProfile } from '../data/champion-profile.js';
import {
  decodeReplayChunk,
  RANGED_ATTACK_MIN_RANGE,
  TICK_RATE_HZ,
  SKILL_SLOTS,
  SEAT_IDS,
  sideOf,
  type SeatId,
  type SkillSlot,
  type Vec2,
} from '@arena/protocol';
import { championKey } from '../data/catalog.js';
import { upper } from '../data/demo-replay.js';
import { latest, type ReplayIndex } from '../services/replayIndex.js';

export type Cast = ReplayIndex['casts'][SeatId][number];
export type ActiveSkill = ChampionProfile['kit'][SkillSlot];
export type Lineup = Readonly<Record<SeatId, ChampionProfile>>;
export const skillSlot = (slot: Cast['slot']) => SKILL_SLOTS.find((s) => s === slot);
export const layeredChampion = (hero: ChampionProfile) =>
  !!hero.weaponStance || SKILL_SLOTS.some((s) => !!hero.kit[s].anim);
export const hasChampionPresentation = (hero: ChampionProfile) =>
  !!(hero.resourceType || hero.vfxTheme || hero.lolPatch) || layeredChampion(hero) ||
  SKILL_SLOTS.some(s => !!(hero.kit[s].vfxTheme || hero.kit[s].vfxOverride));

export function rangedAttack(index: ReplayIndex, seat: SeatId, hero: ChampionProfile, t: number) {
  return championKey(hero) === 'gnar' ? !index.activeForm(seat, 'mega_gnar', t)
    : hero.baseStats.attackRange >= RANGED_ATTACK_MIN_RANGE;
}

export function hasControlPrimitive(skill: ActiveSkill, stage = 0): boolean {
  return skill.primitives.some((p) => {
    switch (p.id) {
      case 'P03':
      case 'P12':
      case 'P13':
      case 'P20':
      case 'P21':
      case 'P25':
      case 'P26':
        return true;
      case 'P04':
        return p.knockupTicks > 0 || !!p.control;
      case 'P06':
        return p.control.kind !== 'slow';
      case 'P07':
        return !!p.control;
      case 'P16':
        return p.effect.kind === 'ally_arrival' && p.effect.knockupTicks > 0;
      case 'P19':
        return p.grounding;
      case 'P22':
        return p.effect.kind !== 'damage' && p.effect.kind !== 'heal' && p.effect.kind !== 'buff';
      case 'P24': {
        const st = p.stages[stage % p.stages.length];
        return (st?.knockupTicks ?? 0) > 0 || (st?.sweetSpot?.knockupTicks ?? 0) > 0;
      }
      case 'P29':
        return !!p.control && p.control.kind !== 'slow';
      default:
        return false;
    }
  });
}

const castAnchors = new WeakMap<ReplayIndex, { target: WeakMap<Cast, Vec2>; orb: WeakMap<Cast, Vec2> }>();
/** Targets and companion origins are fixed at cast time, including when seeking. */
export function castAnchor(index: ReplayIndex, cast: Cast, orbital = false): Vec2 {
  if (!orbital && (cast.targetPos || !cast.targetId)) return cast.targetPos ?? cast.position;
  let anchors = castAnchors.get(index);
  if (!anchors) {
    anchors = { target: new WeakMap(), orb: new WeakMap() };
    castAnchors.set(index, anchors);
  }
  const cache = orbital ? anchors.orb : anchors.target;
  const cached = cache.get(cast);
  if (cached) return cached;
  const states = index.frame(cast.tick);
  let point: Vec2 | undefined;
  if (orbital) {
    for (const [i, prop] of index.companions) {
      if (prop.owner !== cast.seatId || prop.companionKind !== 'orb') continue;
      point = states[i];
      if (point) break;
    }
    point ??= cast.targetPos ?? states[index.heroes[cast.seatId]];
  } else point = states[index.ids.get(cast.targetId!) ?? -1];
  point ??= cast.position;
  cache.set(cast, point);
  return point;
}

const origins = new WeakMap<Cast, Map<number, Vec2>>();
/** A mobile caster can move during wind-up. Sample the release once, independently
 * of the playback cursor, so a subsequent seek cannot drag the indicator. */
export function castOrigin(index: ReplayIndex, cast: Cast, delay: number) {
  if (!delay) return cast.position;
  let samples = origins.get(cast);
  if (!samples) origins.set(cast, samples = new Map());
  const found = samples.get(delay);
  if (found) return found;
  const point = index.frame(cast.tick + delay)[index.heroes[cast.seatId]] ?? cast.position;
  samples.set(delay, point);
  return point;
}

export function placement(origin: Vec2, aim: Vec2, range: number): Vec2 {
  if (!range) return origin;
  const dx = aim.x - origin.x, dy = aim.y - origin.y, dist = Math.hypot(dx, dy);
  return dist <= range ? aim : { x: origin.x + dx * range / dist, y: origin.y + dy * range / dist };
}

// The feed and the ground indicator must agree on placement and detonation, including multi-stage delays.
export function blastAreas(index: ReplayIndex, cast: Cast, skill: ActiveSkill, spell = '') {
  const aim = castAnchor(index, cast);
  let windup = 0;
  return skill.primitives.flatMap(p => {
    windup += p.castDelayTicks;
    if (p.id !== 'P04') return [];
    if (spell === 'tahmkenchW' && index.window(index.replay.events, cast.tick, cast.tick + p.detonationTicks)
        .some(e => e.kind === 'channel_interrupted' && e.seatId === cast.seatId && e.startedTick === cast.tick)) return [];
    if (spell === 'gravesQ' || spell === 'tahmkenchW') {
      // The fused powder is left at the actual wall or range endpoint, not the cursor.
      for (const field of index.replay.entities) {
        if (field.kind === 'skillshot' && field.owner === cast.seatId && field.primitiveId === 'P04' &&
            field.sourceCast?.tick === cast.tick && field.sourceCast.slot === cast.slot &&
            field.sourceCast.impactTick !== undefined && field.geometry.shape === 'circle') {
          return [{ position: field.geometry.center, tick: field.sourceCast.impactTick, radius: field.geometry.radius, knockup: p.knockupTicks }];
        }
      }
      if (index.replay.entities.some(f => f.kind === 'skillshot' && f.owner === cast.seatId &&
        f.sourceCast?.tick === cast.tick && f.sourceCast.slot === cast.slot)) return [];
    }
    const origin = castOrigin(index, cast, windup);
    const position = placement(origin, aim, p.range);
    const release = cast.tick + windup;
    const interrupted = windup && 'pose' in origin && (origin.pose === 'stunned' || origin.pose === 'dead');
    // These hooks vary flight time by distance. Only Syndra's throw creates a
    // landing field, never the pickup. Match the field before using its lifetime.
    if (interrupted || spell === 'syndraW' || spell === 'vexE') {
      const frame = index.frame(release);
      for (const i of index.entitiesInFrame(frame)) {
        const field = index.replay.entities[i]!;
        if (!frame[i] || field.kind !== 'skillshot' || field.owner !== cast.seatId || field.primitiveId !== 'P04') continue;
        const g = field.geometry;
        if (g.shape !== 'circle' || (spell === 'syndraW' && g.radius !== p.radius) ||
          Math.hypot(g.center.x - position.x, g.center.y - position.y) > 2) continue;
        // Both throws land in under a second. Do not scan an unbounded legacy field.
        const end = Math.min(release + TICK_RATE_HZ, index.replay.header.durationTicks);
        for (let tick = release + 1; tick <= end; tick++) {
          if (!index.frame(tick)[i]) return [{ position: g.center, tick, radius: g.radius, knockup: p.knockupTicks }];
        }
        break;
      }
      if (interrupted || spell === 'syndraW') return [];
    }
    return [{ position, tick: release + p.detonationTicks, radius: p.radius, knockup: p.knockupTicks }];
  });
}

export function castMaterial(champions: Lineup, cast?: Cast) {
  if (!cast) return;
  const slot = skillSlot(cast.slot);
  if (slot) return champions[cast.seatId].kit[slot].vfxTheme ?? champions[cast.seatId].vfxTheme;
}
const stages = new WeakMap<Cast, { skill: ActiveSkill; stage: number }>();

/** stage is the next zero-based stage in a stats snapshot. Apply subsequent casts up to,
 * but excluding, the action being drawn. The same sample works when seeking backwards. */
export function stageOfCast(index: ReplayIndex, cast: Cast, skill: ActiveSkill) {
  const cached = stages.get(cast);
  if (cached?.skill === skill) return cached.stage;
  const slot = skillSlot(cast.slot),
    cycle = skill.primitives.find((p) => p.id === 'P24'),
    recast = skill.primitives.find((p) => p.id === 'P23');
  if (!slot || (!cycle && !recast)) return 0;
  const phaseTicks = cycle?.resetTicks ?? recast!.windowTicks,
    count = cycle?.stages.length ?? 2;
  const rows = index.casts[cast.seatId];
  const snapshot = latest(index.stats[cast.seatId], cast.tick - 1);
  const state = snapshot?.skills[slot];
  const observed = cycle
    ? state?.stage
    : state?.recastUntil === undefined
      ? undefined
      : Number(state.recastUntil >= cast.tick);
  let next = cast.tick,
    advances = 0;
  for (let i = upper(rows, cast.tick - 1, (e) => e.tick) - 1; i >= 0; i--) {
    const prev = rows[i]!;
    if (next - prev.tick > phaseTicks || (observed !== undefined && prev.tick <= snapshot!.tick)) break;
    if (prev.slot !== slot) continue;
    advances++;
    next = prev.tick;
    const prior = stages.get(prev);
    if (prior?.skill === skill) {
      const stage = (prior.stage + advances) % count;
      stages.set(cast, { skill, stage });
      return stage;
    }
  }
  const stage = (advances + (observed !== undefined && next - snapshot!.tick <= phaseTicks ? observed : 0)) % count;
  stages.set(cast, { skill, stage });
  return stage;
}

type Contact = ReplayIndex['impacts'][number];
type Missile = Exclude<Contact, { kind: 'mark_proc' }>;
export type MissileBinding = { seat: SeatId; cast?: Cast; skill?: ActiveSkill; contacts: readonly Missile[]; basic: boolean };
const cache = new WeakMap<
  ReplayIndex,
  { champions: Lineup; missiles: Map<string, MissileBinding>; casts: Map<Cast, Missile[]>; launches: Set<Cast>;
    finished: Map<Cast, number> }
>();
export function missileBindings(index: ReplayIndex, champions: Lineup) {
  const old = cache.get(index);
  if (old?.champions === champions) return old;
  const missiles = new Map<string, MissileBinding>(), casts = new Map<Cast, Missile[]>(), launches = new Set<Cast>();
  const flying = new Map<number, Cast>(), finished = new Map<Cast, number>();
  const pending = new Set(
    [...index.missileContacts.keys()].map((id) => index.ids.get(id)).filter((i) => i !== undefined),
  );
  for (const [i, entity] of index.replay.entities.entries()) {
    if (entity.kind === 'skillshot' && entity.geometry.shape === 'line' && (entity.sourceCast || entity.geometry.width === 18 || hasChampionPresentation(champions[entity.owner])))
      pending.add(i);
  }
  function bind(i: number, tick: number) {
    const entity = index.replay.entities[i]!;
    if (entity.kind !== 'skillshot') return;
    const seat = entity.owner, hero = champions[seat], contacts = index.missileContacts.get(entity.id) ?? [];
    const key = championKey(hero);
    // RiftSkills.launch records a homing auto as a width-18 P01. Never let a
    // previous Q with the same primitive steal its impact or projectile trail.
    const source = entity.sourceCast;
    // Clean Cuts travels separately from the basic attack. It is not a Q or an E projectile.
    if (!source && key === 'xayah' && entity.primitiveId === 'P02') {
      missiles.set(entity.id, { seat, contacts, basic: false });
      return;
    }
    const basic = !source && entity.primitiveId === 'P01' && entity.geometry.shape === 'line' && entity.geometry.width === 18;
    const cast = index.window(index.casts[seat], tick - 120, tick).reverse().find(e => {
      if (source) return e.slot === source.slot && e.tick === source.tick;
      if (basic) return e.slot === 'AA' && tick - e.tick <= 30 && !launches.has(e);
      const slot = skillSlot(e.slot);
      if (!slot) return false;
      if (hero.kit[slot].primitives.some(p => p.id === entity.primitiveId)) return true;
      // The simulator launches these projectiles from a cycle or a vault primitive.
      return (key === 'yasuo' && slot === 'Q' && entity.primitiveId === 'P02') ||
        (key === 'caitlyn' && slot === 'E' && entity.primitiveId === 'P01');
    });
    const slot = cast && skillSlot(cast.slot);
    missiles.set(entity.id, { seat, cast, contacts, basic, skill: slot && hero.kit[slot] });
    if (cast && entity.geometry.shape === 'line') {
      launches.add(cast);
      if (slot) {
        // Legacy kits attach a tether to the same projectile. It cannot
        // connect on its own. A second projectile or independent AoE can.
        const releases = hero.kit[slot].primitives.filter(p => p.id !== 'P12');
        if (releases.length === 1 && releases[0]!.id === entity.primitiveId) flying.set(i, cast);
      }
    }
    if (cast && contacts.length) casts.set(cast, [...(casts.get(cast) ?? []), ...contacts].sort((a, b) => a.tick - b.tick));
  }
  // Prefer the launch frame so a later spell cannot steal an in-flight projectile.
  for (const chunk of index.replay.frames.chunks) {
    if (!pending.size && !flying.size) break;
    let tick = chunk.startTick;
    for (const changes of decodeReplayChunk(chunk)) {
      for (const change of changes) {
        if (change.kind === 'spawn' && pending.delete(change.entity)) bind(change.entity, tick);
        if (change.kind === 'remove') {
          const cast = flying.get(change.entity);
          if (cast) {
            finished.set(cast, tick);
            flying.delete(change.entity);
          }
        }
      }
      if (!pending.size && !flying.size) break;
      tick++;
    }
  }
  // Recorder.remember also registers missiles which hit during their launch tick, before capture().
  for (const i of pending) {
    const first = index.missileContacts.get(index.replay.entities[i]!.id)?.[0];
    if (first) bind(i, first.tick);
  }
  for (const cast of flying.values()) finished.delete(cast);
  const result = { champions, missiles, casts, launches, finished };
  cache.set(index, result);
  return result;
}

export function condemnAt(index: ReplayIndex, champions: Lineup, tick: number, position: { x: number; y: number }) {
  for (const seat of Object.keys(champions) as SeatId[]) {
    const hero = champions[seat];
    if (championKey(hero) !== 'vayne' && hero.kit.E.vfxOverride !== 'vayne_condemn') continue;
    const slam = hero.kit.E.primitives.find((p) => p.id === 'P25');
    if (!slam?.wallSlamStunTicks) continue;
    for (const cast of index.window(index.casts[seat], tick - slam.knockbackTicks - slam.castDelayTicks - 1, tick)) {
      if (cast.slot !== 'E' || !cast.targetId) continue;
      const target = index.frame(tick)[index.ids.get(cast.targetId) ?? -1];
      if (target && Math.hypot(target.x - position.x, target.y - position.y) < 2) return true;
    }
  }
  return false;
}

const controlTracks = new WeakMap<ReplayIndex, { champions?: Lineup; rows: { tick: number; position: Vec2 }[] }>();
export function massControlBeats(index: ReplayIndex, champions?: Lineup) {
  const cached = controlTracks.get(index);
  if (cached && (!champions || champions === cached.champions)) return cached.rows;
  const beats = new Map<number, Vec2>();
  if (!index.airborne.size && !SEAT_IDS.some((id) => champions?.[id].kit.R.primitives.some((p) => p.id === 'P21'))) {
    const rows: { tick: number; position: Vec2 }[] = [];
    controlTracks.set(index, { champions, rows });
    return rows;
  }
  const ultimates = index.actions.filter((e) => e.kind === 'cast' && e.slot === 'R');
  const groups = new Map<object, Set<string>>();
  for (const event of index.directorEvents) {
    if (event.kind !== 'airborne') continue;
    const target = index.replay.entities[index.ids.get(event.targetId) ?? -1];
    if (target?.kind !== 'hero') continue;
    const ult = index
      .window(ultimates, event.tick - 24, event.tick)
      .reverse()
      .find((e) => {
        if (e.kind !== 'cast' || sideOf(e.seatId) === sideOf(target.seatId)) return false;
        const orbital = champions?.[e.seatId].kit.R.primitives.some((p) => p.id === 'P21' && p.center === 'companion');
        const anchor = orbital ? castAnchor(index, e, true) : e.targetPos;
        return [e.position, anchor].some((p) => p && Math.hypot(p.x - event.position.x, p.y - event.position.y) < 1600);
      });
    if (!ult) continue;
    const targets = groups.get(ult) ?? new Set<string>();
    if (!targets.has(event.targetId) && targets.size === 2) beats.set(event.tick, event.position);
    targets.add(event.targetId);
    groups.set(ult, targets);
  }
  // P21 may pull without lifting. Count opposing heroes whose recorded movement converges
  // inside its authored radius over the pull, including a cast centred on the clockwork ball.
  if (champions)
    for (const e of ultimates) {
      if (e.kind !== 'cast') continue;
      const pull = champions[e.seatId].kit.R.primitives.find((p) => p.id === 'P21');
      if (!pull) continue;
      const start = e.tick + pull.castDelayTicks,
        before = index.frame(start),
        after = index.frame(start + pull.pullTicks);
      const orb =
        pull.center === 'companion'
          ? [...index.companions].find(([i, c]) => c.owner === e.seatId && c.companionKind === 'orb' && before[i])
          : undefined;
      const center = (orb && before[orb[0]]) ?? (pull.center === 'point' ? e.targetPos : undefined) ?? e.position;
      const pulled = SEAT_IDS.filter((id) => {
        const i = index.heroes[id],
          a = before[i],
          b = after[i];
        if (sideOf(id) === sideOf(e.seatId) || !a?.hp || !b) return false;
        const d = Math.hypot(a.x - center.x, a.y - center.y);
        return d <= pull.radius && Math.hypot(b.x - center.x, b.y - center.y) < d * 0.65;
      });
      if (pulled.length >= 3) beats.set(start, center);
    }
  const rows = [...beats].sort(([a], [b]) => a - b).map(([tick, position]) => ({ tick, position }));
  controlTracks.set(index, { champions, rows });
  return rows;
}
