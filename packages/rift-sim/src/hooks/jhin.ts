import { armLotus, bloomOnKill, lotus } from './hunter-traps.js';
import { slow } from '../combat.js';
import { setMark } from '../advanced.js';
import { lolGrowthFactorBps } from '@arena/protocol';
import type { ChampionHooks } from './types.js';

// Four-shot magazines, forced fourth crits and missing-health damage are resolved at AA release/impact by the ammo primitive.
export const jhin: ChampionHooks = {
  primitive: armLotus, companion: lotus, kill: bloomOnKill,
  trapHit(w, h, u) {
    if (h.lolRules) setMark(w, h, u, 'deadly_flourish', 1, 1, 80);
  },
  stats(h) {
    const l = h.level;
    const levelBps = 400 + 100 * Math.min(8, l - 1) + 200 * Math.min(2, Math.max(0, l - 9)) + 400 * Math.max(0, l - 11);
    const levelAs = h.lolRules ? Math.round((h.spec.attackSpeedGrowthBps || 300) * lolGrowthFactorBps(l) / 10000) : 0;
    const bonus = levelBps + Math.round((h.items.critChanceBps ?? 0) * 0.35 + ((h.items.attackSpeedBps ?? 0) + levelAs) * 0.3);
    h.stats.attackDamage += Math.round((h.stats.attackDamage * bonus) / 10000);
  },
  attackImpact(_w, h) {
    if (h.reloadUntil && h.reloadUntil !== h.hookReady) {
      h.reloadUntil += 10;
      h.hookReady = h.reloadUntil;
    }
  },
  tick(w, h) {
    if (h.reloadUntil && h.reloadUntil !== h.hookReady) {
      h.reloadUntil += 10;
      h.hookReady = h.reloadUntil;
    } else if (!h.reloadUntil && h.mana < h.maxMana && w.tick - Math.max(h.lastAttack, h.lastCast?.tick ?? 0) >= 160) {
      h.reloadUntil = h.hookReady = w.tick + 50;
    }
  },
  hit(w, _h, u, token) {
    if (token.slot === 'R') slow(w, u, 8000, 10);
  },
};
