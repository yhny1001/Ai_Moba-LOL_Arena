import type { UnitMark, Vec2 } from '@arena/protocol';
import { nextStage, procMark, stagedStrike } from '../advanced.js';
import type { Hero, Mutable } from '../entities.js';
import { opposite } from '../entities.js';
import { toward } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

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
}
export const yone: ChampionHooks = {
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
    for (const rec of spirit.marks)
      if (rec.mark.payload && rec.target.hp && w.recordingMarks.has(rec)) rec.target.marks.soul_unbound = rec.mark;
  },
  primitive(c) {
    const { w, h, p, token, rank, aim, origin } = c;
    if (p.id === 'P24') {
      const stage = token.stage ?? 0;
      stagedStrike(c, p);
      if (stage === 2) {
        h.dash = { end: w.nav.landing(origin, toward(origin, aim, 450), true), remaining: 6, through: true, hit: new Set(), rank, token };
      }
      if (token.firstTarget || stage === 2) nextStage(w, h, 'Q', p, stage, false);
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
      ratio: p.recordedDamageBps + 250 * (rank - 1),
      marks,
    };
    spirits.set(h, spirit);
    state.recastUntil = state.activeUntil = until;
    state.stage = 1;
    h.hookReady = w.tick + 10;
    w.later(p.durationTicks, () => returnSpirit(w, h, spirit));
    return true;
  },
};
