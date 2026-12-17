import { advanced } from '../advanced.js';
import { slow } from '../combat.js';
import type { ChampionHooks } from './types.js';

export const nasus: ChampionHooks = {
  primitive(c) {
    const { w, h, p, target, rank } = c;
    if (p.id === 'P29' && p.onHitDamage) {
      const stacks = h.stacks.siphoning_strike ?? 0;
      const onHitDamage = {
        ...p.onHitDamage,
        base: p.onHitDamage.base + stacks,
        ...(p.onHitDamage.baseByRank && { baseByRank: p.onHitDamage.baseByRank.map((v) => v + stacks) }),
      };
      advanced({ ...c, p: { ...p, onHitDamage } }, h.position);
      if (h.form) h.skills.Q.cooldownTicks = Math.round(h.skills.Q.cooldownTicks / 2);
      return true;
    }
    if (p.id === 'P06' && target && target.side !== h.side) {
      if (!w.skills.resisted(target, c.token)) slow(w, target, 3500 + 300 * (rank - 1), 100);
      return true;
    }
  },
  stats(h) {
    if (h.form) {
      h.stats.health += 300 + 150 * (h.skills.R.rank - 1);
      const resist = 40 + 15 * (h.skills.R.rank - 1);
      h.stats.armor += resist;
      h.stats.magicResist += resist;
    }
  },
  tick(w, h) {
    if (!h.form || (h.form.until - w.tick) % 10) return;
    const rank = h.skills.R.rank;
    const percentPerSecond = (2 + rank) / 100 + h.stats.abilityPower / 10000;
    for (const u of w.enemiesIn(h, h.position, 400)) {
      const d = (u.maxHp * percentPerSecond) / 2;
      w.damage(h, u, u.type === 'monster' ? Math.min(120, d) : d, 'magic', 'effect');
    }
  },
  attackImpact(_w, h, u, released) {
    if (u.hp || released?.empower?.token.slot !== 'Q') return;
    if (u.type === 'minion' || u.type === 'hero' || u.type === 'monster') {
      const large = u.type !== 'minion' || u.kind === 'siege' || u.kind === 'super';
      h.stacks.siphoning_strike = (h.stacks.siphoning_strike ?? 0) + (large ? 10 : 4);
    }
  },
};
