import { HERO_COLLISION_RADIUS, HERO_STATUS_BITS as B, REPLAY_FRAME_ENCODING_V2, SEAT_IDS, segmentIntersectsObstacles, sideOf,
  type SeatId, type Vec2 } from '@arena/protocol';
import { latest, type ReplayIndex } from '../services/replayIndex.js';
import { castAnchor, castOrigin, missileBindings, placement, skillSlot, stageOfCast,
  type ActiveSkill, type Cast, type Lineup } from './skillPresentation.js';
import { resolveCcBadge } from './stagePresentation.js';

type Evidence = { tick: number; label: string; seat?: SeatId };
const cache = new WeakMap<Cast, { index: ReplayIndex; lineup: Lineup; rows: Evidence[] }>();
const controls: Record<string, number> = {
  stun: B.STUNNED, root: B.ROOTED, silence: B.SILENCED, taunt: B.TAUNTED,
  polymorph: B.POLYMORPHED, suppress: B.SUPPRESSED, blind: B.BLINDED, knockback: B.STUNNED,
};
const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const inside = (a: Vec2, b: Vec2, radius: number) => distance(a, b) <= radius + HERO_COLLISION_RADIUS;

// Status changes frequently omit their source. Match a new status to a unique
// release, never to a nearby spell merely because the target is in its radius.
function matches(index: ReplayIndex, lineup: Lineup, cast: Cast, seat: SeatId,
  tick: number, pos: Vec2, bits: number, lift?: number) {
  const slot = skillSlot(cast.slot);
  if (!slot || sideOf(cast.seatId) === sideOf(seat)) return false;
  const skill = lineup[cast.seatId].kit[slot], target = index.replay.entities[index.heroes[seat]]?.id;
  const contacts = missileBindings(index, lineup).casts.get(cast);
  const hit = contacts?.find(h => h.kind === 'missile_hit' && h.targetId === target && h.tick <= tick);
  const cc = (kind: string) => !!(bits & (controls[kind] ?? 0));
  const airborne = (n: number) => n > 0 && !!(bits & B.AIRBORNE) && (!lift || n === lift);
  let delay = 0;
  for (const p of skill.primitives) {
    delay += p.castDelayTicks;
    const age = tick - cast.tick - delay;
    if (age < 0) continue;
    if (p.id === 'P12' && cc(p.controlKind ?? 'root') &&
      (hit ? tick - hit.tick === p.tetherTicks : cast.targetId === target && age === p.tetherTicks)) return true;
    if (hit?.tick === tick && (p.id === 'P03' && cc('stun') || p.id === 'P01' || p.id === 'P02')) return true;
    if (p.id === 'P04' && age === p.detonationTicks) {
      // Older catalogs encode the same stun as a single-stack follow-up.
      const marked = cc('stun') && skill.primitives.some(q => q.id === 'P22' &&
        q.maxStacks === 1 && !q.attackTrigger && q.effect.kind === 'stun');
      if (!marked && !airborne(p.knockupTicks) && !(p.control && cc(p.control.kind))) continue;
      const center = placement(castOrigin(index, cast, delay), castAnchor(index, cast), p.range);
      if (inside(center, pos, p.radius)) return true;
    }
    if (p.id === 'P20' && age <= p.dashTicks && airborne(p.knockupTicks)) {
      const source = index.frame(tick)[index.heroes[cast.seatId]];
      if (source && inside(source, pos, p.radius)) return true;
    }
    if (p.id === 'P07' && p.control && cc(p.control.kind) && age <= p.dashTicks && cast.targetId === target) return true;
    if (age !== 0) continue;
    if (p.id === 'P21' && (airborne(p.knockupTicks) || p.control && cc(p.control.kind))) {
      const origin = castOrigin(index, cast, delay);
      const center = p.center === 'companion' ? castAnchor(index, cast, true) :
        p.center === 'self' ? origin : placement(origin, castAnchor(index, cast), p.range);
      if (inside(center, pos, p.radius)) return true;
    }
    if (p.id === 'P16' && p.effect.kind === 'ally_arrival' && airborne(p.effect.knockupTicks)
      && inside(castAnchor(index, cast), pos, p.radius)) return true;
    if (p.id !== 'P06' && p.id !== 'P24') continue;
    const stage = p.id === 'P24' ? p.stages[stageOfCast(index, cast, skill)] : undefined;
    if (p.id === 'P06' ? !cc(p.control.kind) :
      !(airborne(stage?.knockupTicks ?? 0) || airborne(stage?.sweetSpot?.knockupTicks ?? 0))) continue;
    const g = p.id === 'P06' ? { shape: 'cone' as const, range: p.range, angleDeg: p.angleDeg } :
      airborne(stage?.sweetSpot?.knockupTicks ?? 0) ? stage?.sweetSpot?.geometry : stage?.geometry;
    if (!g) continue;
    const origin = castOrigin(index, cast, delay), aim = castAnchor(index, cast), len = distance(origin, aim);
    const dx = (aim.x - origin.x) / (len || 1), dy = (aim.y - origin.y) / (len || 1);
    const along = (pos.x - origin.x) * dx + (pos.y - origin.y) * dy;
    if (g.shape === 'cone' && inside(origin, pos, g.range) &&
      (g.angleDeg >= 360 || len && along >= distance(origin, pos) * Math.cos(g.angleDeg * Math.PI / 360))) return true;
    if (g.shape === 'ring' && inside(origin, pos, g.radius) && distance(origin, pos) >= g.innerRadius) return true;
    if (g.shape === 'line' || g.shape === 'circle') {
      const d = g.shape === 'line' ? Math.min(g.range, Math.max(0, along)) : g.forwardOffset ?? 0;
      if (inside({ x: origin.x + dx * d, y: origin.y + dy * d }, pos, g.shape === 'line' ? g.width / 2 : g.radius)) return true;
    }
  }
  return false;
}

// P25 does not emit an airborne event. Require damage and the recorded
// displacement curve, including the chosen direction for an area knockback.
function displacement(index: ReplayIndex, cast: Cast, skill: ActiveSkill, seat: SeatId, rows: Evidence[]) {
  const p = skill.primitives.find(p => p.id === 'P25' || p.id === 'P21');
  if (!p || index.replay.frames.encoding !== REPLAY_FRAME_ENCODING_V2) return;
  let delay = 0;
  for (const primitive of skill.primitives) {
    delay += primitive.castDelayTicks;
    if (primitive === p) break;
  }
  const i = index.heroes[seat], tick = cast.tick + delay;
  if (!p.radius && cast.targetId !== index.replay.entities[i]?.id) return;
  const start = index.frame(tick)[i], prev = index.frame(tick - 1)[i];
  if (!start?.hp || !prev || start.hp + start.shield >= prev.hp + prev.shield) return;
  const origin = castOrigin(index, cast, delay), pull = p.id === 'P21';
  const center = pull && p.center === 'companion' ? castAnchor(index, cast, true) :
    pull && p.center === 'point' ? placement(origin, castAnchor(index, cast), p.range) : origin;
  if (p.radius && !inside(center, start, p.radius)) return;
  const from = pull ? start : p.radius ? cast.position : origin;
  const to = pull ? center : p.radius ? castAnchor(index, cast) : start;
  const len = distance(from, to);
  if (!len || pull && len < HERO_COLLISION_RADIUS * 2) return;
  const dx = (to.x - from.x) / len, dy = (to.y - from.y) / len;
  const duration = pull ? p.pullTicks : p.knockbackTicks;
  for (let n = 1; n <= duration && tick + n <= index.replay.header.durationTicks; n++) {
    const pos = index.frame(tick + n)[i], d = (pull ? len : p.knockbackDistance) * (1 - (1 - n / duration) ** 2);
    if (!pos) return;
    if (!pull && p.wallSlamStunTicks) {
      const status = latest(index.statuses[seat], tick + n);
      if (status?.tick === tick + n && status.bits & B.STUNNED &&
          !((latest(index.statuses[seat], status.tick - 1)?.bits ?? 0) & B.STUNNED) &&
          segmentIntersectsObstacles(start, { x: start.x + dx * (d + HERO_COLLISION_RADIUS), y: start.y + dy * (d + HERO_COLLISION_RADIUS) })) {
        rows.push({ tick: status.tick, seat, label: '撞墙晕眩' });
        return;
      }
    }
    if (Math.hypot(pos.x - start.x - d * dx, pos.y - start.y - d * dy) > 5) return;
    if (n === 2) {
      rows.push({ tick: tick + n, seat, label: pull ? '拉回' : '击退' });
      if (pull || !p.wallSlamStunTicks) return;
    }
  }
}

function evidence(index: ReplayIndex, lineup: Lineup, cast: Cast, skill: ActiveSkill) {
  const cached = cache.get(cast);
  if (cached?.index === index && cached.lineup === lineup) return cached.rows;
  const bindings = missileBindings(index, lineup), hits = bindings.casts.get(cast) ?? [];
  const rows: Evidence[] = [];
  for (const hit of hits) {
    if (hit.kind === 'missile_blocked') {
      rows.push({ tick: hit.tick, label: '被格挡' });
      continue;
    }
    const e = index.replay.entities[index.ids.get(hit.targetId) ?? -1];
    if (e?.kind === 'hero' && sideOf(e.seatId) !== sideOf(cast.seatId))
      rows.push({ tick: hit.tick, seat: e.seatId, label: '命中' });
  }
  const end = bindings.finished.get(cast);
  if (end !== undefined && !hits.length && index.replay.frames.encoding === REPLAY_FRAME_ENCODING_V2)
    rows.push({ tick: end, label: '落空' });
  for (const seat of SEAT_IDS) {
    const entity = index.replay.entities[index.heroes[seat]];
    if (sideOf(seat) === sideOf(cast.seatId) || !entity) continue;
    displacement(index, cast, skill, seat, rows);
    const add = (tick: number, pos: Vec2, bits: number, lift?: number) => {
      const badge = resolveCcBadge(bits);
      if (!badge || !matches(index, lineup, cast, seat, tick, pos, bits, lift)) return;
      const status = latest(index.statuses[seat], tick);
      const source = status?.tick === tick && !(status.bits & B.IGNITED) ? status.sourceSeat : undefined;
      if (source && source !== cast.seatId) return;
      if (index.window(index.actions, tick - 130, tick).some(other => other.kind === 'cast' && other !== cast &&
          (!source || source === other.seatId) && matches(index, lineup, other, seat, tick, pos, bits, lift))) return;
      rows.push({ tick, seat, label: badge.label });
    };
    for (const e of index.window(index.airborne.get(entity.id) ?? [], cast.tick, cast.tick + 130))
      add(e.tick, e.position, B.AIRBORNE, e.durationTicks);
    for (const e of index.window(index.statuses[seat], cast.tick, cast.tick + 130)) {
      const before = latest(index.statuses[seat], e.tick - 1)?.bits ?? 0;
      let onset = e.bits & ~before & ~B.AIRBORNE;
      while (onset) {
        add(e.tick, e.position, onset & -onset);
        onset &= onset - 1;
      }
    }
  }
  cache.set(cast, { index, lineup, rows });
  return rows;
}

export function skillResult(index: ReplayIndex, lineup: Lineup, cast: Cast, skill: ActiveSkill, t: number, important = true) {
  const affected = new Map<SeatId, string>();
  let fallback: string | undefined;
  for (const e of evidence(index, lineup, cast, skill)) {
    if (e.tick > t) continue;
    if (e.seat) affected.set(e.seat, e.label);
    else fallback = e.label;
  }
  const controls = [...affected].filter(([, label]) => label !== '命中');
  const targets = controls.length ? controls : [...affected];
  if (!targets.length) return important || fallback === '被格挡' ? fallback : undefined;
  if (!important && !controls.length && targets.length === 1) return;
  const [first, label] = targets[0]!;
  const kind = targets.every(([, value]) => value === label) ? label : '控制';
  return kind + ' ' + (targets.length === 1 ? lineup[first].name : targets.length + ' 人');
}
