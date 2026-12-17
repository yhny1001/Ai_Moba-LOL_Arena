import { shield } from '../combat.js';
import { refresh } from '../entities.js';
import type { ChampionHooks } from './types.js';
export const leeSin: ChampionHooks = {
  recastCost(slot) { return slot === 'Q' ? 25 : 0; },
  recastHitMultiplier(u) { return 2 - u.hp / u.maxHp; },
  canCast(_w, h, slot, u) {
    if (slot === 'W') return !!u?.hp && u.side === h.side && (u.type === 'hero' || u.type === 'ward' || u.type === 'minion');
    return slot !== 'R' || u?.type === 'hero' && u.side !== h.side;
  },
  cast(w, h) { h.counter = 2; h.hookReady = w.tick + 60; refresh(h, w.tick); },
  stats(h, t) { if (h.counter && h.hookReady > t) h.stats.attacksPerThousandTicks = Math.round(h.stats.attacksPerThousandTicks * 1.4); },
  tick(w, h) { if (h.counter && h.hookReady === w.tick) { h.counter = 0; refresh(h, w.tick); } },
  attackImpact(w, h) {
    if (!h.counter || h.hookReady <= w.tick) return;
    h.mana = Math.min(h.maxMana, h.mana + h.counter * 10);
    if (!--h.counter) refresh(h, w.tick);
  },
  primitive({ w, h, p, target, rank, token }) {
    if (p.id === 'P07' && target) {
      if (target !== h) h.dash = { end: target.position, track: target, remaining: p.dashTicks, through: true, hit: new Set(), rank, token };
      return true;
    }
    if (p.id === 'P17') {
      const amount = p.base + p.perRank * (rank - 1) + h.stats.abilityPower * p.abilityPowerBps / 10000;
      if (target?.type === 'hero') { shield(w, h, h, amount, p.durationTicks, 'W'); shield(w, h, target, amount, p.durationTicks, 'W'); }
      return true;
    }
  },
};
