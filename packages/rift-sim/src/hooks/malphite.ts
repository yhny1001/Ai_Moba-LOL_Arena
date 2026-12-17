import { setMark } from '../advanced.js';
import { graniteShield, shield, slow } from '../combat.js';
import { refresh } from '../entities.js';
import type { ChampionHooks } from './types.js';
export const malphite: ChampionHooks = {
  homingP01: true,
  stats(h) {
    const rank = h.skills.W.rank;
    if (h.lolRules && rank) h.stats.armor += Math.round(h.stats.armor * (5 + 5 * rank) * (h.graniteShield > 0 ? 3 : 1) / 100);
  },
  init(w, h) { if (h.lolRules) graniteShield(w, h); else shield(w, h, h, h.maxHp / 10, 1000000); },
  tick(w, h) {
    if (w.tick >= Math.max(h.hookReady, h.lastDamage + 160)) {
      if (h.lolRules) graniteShield(w, h);
      else if (!h.shield) shield(w, h, h, h.maxHp / 10, 1000000);
      else return;
      h.hookReady = w.tick + 160;
    }
  },
  canCast(_w, h, slot, u) { return slot !== 'Q' || !!u && u.side !== h.side; },
  hit(w, h, u, token) {
    if (token.slot === 'Q') {
      const bps = 1500 + 500 * h.skills.Q.rank;
      slow(w, u, bps, 60); h.fast = w.tick + 60; h.fastBps = bps;
    } else if (token.slot === 'E' && u.type === 'hero' && u.hp) {
      const m = setMark(w, h, u, 'ground_slam', 1, 1, 60, 2500 + 500 * h.skills.E.rank);
      refresh(u, w.tick);
      w.later(60, () => { if (!u.marks.ground_slam || u.marks.ground_slam === m) refresh(u, w.tick); });
    }
  },
  attackImpact(w, h, u) {
    if (h.skills.W.activeUntil && h.skills.W.activeUntil > w.tick || h.counter > w.tick) {
      for (const near of w.enemiesIn(h, u.position, 190)) if (near !== u)
        w.damage(h, near, 5 + 10 * h.skills.W.rank + h.stats.abilityPower * 0.3 + h.stats.armor * 0.15, 'magic', 'effect');
    }
  },
  cast(w, h, slot) { if (slot === 'W') h.counter = w.tick + 100; },
};
