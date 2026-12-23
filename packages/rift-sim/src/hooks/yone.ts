import type { UnitMark, Vec2 } from '@arena/protocol';
import { insideStage, nextStage, procMark, stagedStrike } from '../advanced.js';
import { rollCrit, shield } from '../combat.js';
import { airborne, forceMove } from '../displacement.js';
import type { Hero, Mutable } from '../entities.js';
import { opposite, refresh, skillPower, totalCritChanceBps } from '../entities.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { distance2, toward } from '../navigation.js';
import { onRuneMobility } from '../rune-effects.js';
import { hardControl } from '../s16-mechanics.js';
import { line } from './m4-b-combat.js';
import { ticksAt } from './m4-b-roster-common.js';
import type { RiftWorld } from '../world.js';
import type { CastEffect, ChampionHooks, Part } from './types.js';

function spiritCleave({ w, h, origin, aim, rank, token }: CastEffect, p: Part<'P06'>) {
  const other = h.spec.kit.W.primitives.find(q => q.id === 'P06' && q.damage.type === 'magic');
  if (other?.id !== 'P06') return;
  let hits = 0, heroes = 0;
  for (const u of w.enemiesIn(h, origin, p.range)) {
    if (u.type === 'ward' || !insideStage({ shape: 'cone', range: p.range, angleDeg: p.angleDeg }, origin, aim, u)) continue;
    let factor = 1;
    if (u.type === 'minion' || u.type === 'monster') {
      const total = skillPower(h, p.damage, rank, u) + skillPower(h, other.damage, rank, u);
      factor = u.type === 'minion' ? Math.max(1, frozenCalculation(h, 'W', 'MinimumDamageMinions', u, rank) / total)
        : Math.min(1, frozenCalculation(h, 'W', 'MonsterDamageCap', u, rank) / total);
    }
    if (!w.skills.hit(h, u, p.damage, rank, token, factor, other.damage)) continue;
    hits++;
    if (u.type === 'hero') heroes++;
  }
  if (!hits) return;
  const bonus = heroes ? frozenValue(h, 'W', 'FirstChampShieldMultiplier', rank) +
    (heroes - 1) * frozenValue(h, 'W', 'SecondChampShieldMultiplier', rank) : 0;
  shield(w, h, h, Math.round(frozenCalculation(h, 'W', 'WShield', h, rank) * (1 + bonus)), ticksAt(h, 'W', 'ShieldDuration'), 'W');
}

function fateSealed({ w, h, origin, aim, rank, token }: CastEffect, p: Part<'P20'>) {
  const end = toward(origin, aim, p.range);
  const dx = end.x - origin.x, dy = end.y - origin.y;
  const projection = (v: Vec2) => (v.x - origin.x) * dx + (v.y - origin.y) * dy;
  const struck = line(w, h, origin, end, p.radius / 2).filter(u => u.type !== 'ward' && projection(u.position) >= 0)
    .sort((a, b) => projection(a.position) - projection(b.position) || a.index - b.index);
  const last = struck.filter(u => u.type === 'hero').at(-1);
  const behind = last ? toward(last.position, origin, -frozenValue(h, 'R', 'BlinkDistanceBehindTarget', rank)) : end;
  const landing = w.nav.landing(origin, behind, true);
  const marked = struck.filter(u => !w.skills.resisted(u, token));
  const delay = p.dashTicks - 1;
  for (const u of marked) hardControl(w, h, u, 'stun', delay);
  h.dash = null;
  w.place(h, landing);
  onRuneMobility(h, w.tick);
  w.later(delay, () => {
    for (const u of marked) {
      if (!u.hp || !w.skills.hit(h, u, p.damage, rank, token, 1, p.secondaryDamage) || !u.hp) continue;
      const dist = Math.sqrt(distance2(u.position, landing));
      const goal = w.nav.landing(u.position, toward(u.position, landing, dist * frozenValue(h, 'R', 'RKnockTowardsDampener', rank)), false);
      const duration = Math.ceil(20 * Math.sqrt(distance2(u.position, goal)) / frozenValue(h, 'R', 'RKnockTowardsSpeed', rank));
      if (!duration) airborne(w, u, p.knockupTicks, h);
      else if (forceMove(w, h, u, goal, duration)) w.later(duration, () => airborne(w, u, p.knockupTicks, h));
    }
  });
}

interface Spirit {
  origin: Vec2;
  cooldownEnd: number;
  until: number;
  ratio: number;
  marks: { source: Hero; target: Hero; mark: Mutable<UnitMark> }[];
}
const spirits = new WeakMap<Hero, Spirit>();
function returnSpirit(w: RiftWorld, h: Hero, spirit: Spirit) {
  if (spirits.get(h) !== spirit) return;
  spirits.delete(h);
  const state = h.skills.E,
    alive = !!h.hp && state.activeUntil === spirit.until;
  state.cooldownTicks = Math.max(0, spirit.cooldownEnd - w.tick);
  state.stage = 0;
  delete state.recastUntil;
  delete state.recastReadyAt;
  delete state.activeUntil;
  for (const rec of spirit.marks) {
    const recorded = w.recordingMarks.delete(rec);
    if (rec.target.marks.soul_unbound === rec.mark) delete rec.target.marks.soul_unbound;
    if (!alive || !recorded || !rec.mark.payload || !rec.target.hp) continue;
    procMark(w, h, rec.target, 'soul_unbound', 1);
    w.damage(h, rec.target, Math.floor((rec.mark.payload * spirit.ratio) / 10000), 'true', 'effect');
  }
  if (alive) {
    h.dash = null;
    w.place(h, w.nav.landing(h.position, spirit.origin, true));
  }
  refresh(h, w.tick);
}
export const yone: ChampionHooks = {
  stats(h, tick) {
    const excess = totalCritChanceBps(h) - 10000;
    if (excess > 0) h.stats.attackDamage += Math.round(excess * frozenValue(h, 'P', 'YoneCritToAD') / 10000);
    const spirit = spirits.get(h);
    if (spirit && tick < spirit.until) {
      const start = frozenValue(h, 'E', 'StartingMS'), end = frozenValue(h, 'E', 'MovementSpeed');
      const elapsed = 1 - (spirit.until - tick) / ticksAt(h, 'E', 'ReturnTimer');
      h.stats.moveSpeed += Math.round(h.stats.moveSpeed * (start + (end - start) * elapsed));
    }
  },
  canCast(w, h, slot) {
    return slot !== 'E' || !spirits.has(h) || w.tick >= h.hookReady;
  },
  hit(_w, _h, u, token) {
    if (token.slot === 'Q') token.firstTarget ??= u;
  },
  tick(w, h) {
    const spirit = spirits.get(h);
    if (!spirit) return;
    if (h.skills.E.activeUntil !== spirit.until) {
      returnSpirit(w, h, spirit);
      return;
    }
    refresh(h, w.tick);
    for (const rec of spirit.marks)
      if (rec.mark.payload && rec.target.hp && w.recordingMarks.has(rec)) rec.target.marks.soul_unbound = rec.mark;
  },
  primitive(c) {
    const { w, h, p, token, rank, aim, origin } = c;
    if (p.id === 'P24') {
      const stage = token.stage ?? 0;
      const base = p.stages[stage]!.damage;
      const crit = rollCrit(w, h);
      stagedStrike(c, p, crit ? frozenCalculation(h, 'Q', 'TotalDamageCrit', undefined, rank) / skillPower(h, base, rank) : 1);
      if (stage === 2) {
        h.dash = { end: w.nav.landing(origin, toward(origin, aim, frozenValue(h, 'Q', 'Q3MaxDistance', rank)), true), remaining: 6, through: true, hit: new Set(), rank, token };
        onRuneMobility(h, w.tick);
      }
      if (token.firstTarget || stage === 2) nextStage(w, h, 'Q', p, stage, false);
      return true;
    }
    if (token.slot === 'W') {
      if (p.id === 'P06' && p.damage.type === 'physical') spiritCleave(c, p);
      return true;
    }
    if (token.slot === 'R' && p.id === 'P20') {
      fateSealed(c, p);
      return true;
    }
    if (p.id === 'P07' && token.slot === 'E' && token.stage) return true;
    if (p.id !== 'P30') return;
    const current = spirits.get(h);
    if (current) {
      returnSpirit(w, h, current);
      return true;
    }
    const until = w.tick + p.durationTicks,
      state = h.skills.E;
    // Register each enemy once. Only enemies actually damaged acquire a visible mark.
    const marks = w.teams[opposite(h.side)]
      .filter((target) => target.hp)
      .map((target) => ({
        source: h,
        target,
        mark: { stacks: 1, maxStacks: 1, expiresTick: until, sourceSeat: h.seatId, payload: 0 },
      }));
    for (const rec of marks) w.recordingMarks.add(rec);
    const spirit = {
      origin: { ...(token.origin ?? origin) },
      until,
      cooldownEnd: w.tick + state.cooldownTicks,
      ratio: Math.round(10000 * frozenValue(h, 'E', 'DeathmarkPercent', rank)),
      marks,
    };
    spirits.set(h, spirit);
    state.recastUntil = state.activeUntil = until;
    state.stage = 1;
    state.recastReadyAt = h.hookReady = w.tick + ticksAt(h, 'E', 'RecastLockout');
    refresh(h, w.tick);
    w.later(p.durationTicks, () => returnSpirit(w, h, spirit));
    return true;
  },
  death(w, h) {
    const spirit = spirits.get(h);
    if (spirit) returnSpirit(w, h, spirit);
  },
};
