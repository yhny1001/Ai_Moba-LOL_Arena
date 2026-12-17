import { controlDuration, heal } from '../combat.js';
import { procMark } from '../advanced.js';
import { nextImpact, skillPower } from '../entities.js';
import type { ChampionHooks } from './types.js';

export const garen: ChampionHooks = {
  tick(w, h) {
    if (w.tick % 20 || w.tick - h.lastDamage < 160 || h.hp >= h.maxHp) return;
    // Perseverance's frozen RegenCalc is % max health per five seconds.
    const level = h.level;
    const tenths = 15 + 2 * Math.min(level - 1, 5) + 8 * Math.min(Math.max(level - 6, 0), 7) + 4 * Math.max(0, level - 13);
    heal(w, h, h, (h.maxHp * tenths) / 5000);
  },
  canCast(_w, h, slot, u) {
    return slot !== 'R' || (u?.type === 'hero' && u.side !== h.side);
  },
  cast(w, h, slot) {
    if (slot === 'Q') {
      h.slow = w.tick;
      if (h.lolRules) w.overlappingSlows.delete(h);
      h.fast = w.tick + 28 + 11 * (h.skills.Q.rank - 1);
      h.fastBps = 3500;
    }
  },
  attack(w, _h, u, released) {
    if (released?.empower?.token.slot === 'Q') {
      u.silenced = Math.max(u.silenced, w.tick + controlDuration(u, 30));
    }
  },
  executePower(h, u, d, rank) {
    return skillPower(h, { ...d, missingHealthDamageBps: 2500 + (rank - 1) * 500 }, rank, u);
  },
  primitive({ w, h, p, rank, token, target }) {
    if (p.id === 'P15' && target) {
      // Demacian Justice has no kill reset. A spell shield can block the true damage.
      w.skills.hit(h, target, { ...p.damage, missingHealthDamageBps: 2500 + 500 * (rank - 1) }, rank, token);
      return true;
    }
    if (p.id !== 'P19') return;
    if (h.lolRules) { h.attackAt = 0; h.attackTarget = null; }
    const counts = new Map<number, number>(),
      end = w.tick + p.durationTicks;
    const bonusAS = (h.level - 1) * (h.spec.attackSpeedGrowthBps ?? 0) + (h.items.attackSpeedBps ?? 0);
    const spins = 7 + Math.floor(bonusAS / 2500);
    h.skills.E.activeUntil = end;
    for (let i = 0; i < spins; i++) {
      const strike = () => {
        if (!h.hp || h.skills.E.activeUntil !== end || (h.lolRules && h.stasis > w.tick)) return;
        const impact = h.lolRules && i > 0 ? nextImpact(token) : token;
        for (const u of w.enemiesIn(h, h.position, p.radius)) {
          if (!w.skills.hit(h, u, { ...p.damage, attackDamageBps: 4000 + 300 * (rank - 1) }, rank, impact) || u.type !== 'hero') continue;
          const hits = (counts.get(u.index) ?? 0) + 1;
          counts.set(u.index, hits);
          if (hits >= 6) {
            u.armorStacks = Math.max(u.shredUntil > w.tick ? u.armorStacks : 0, 5);
            u.shredUntil = Math.max(u.shredUntil, w.tick + 120);
            if (hits === 6) procMark(w, h, u, 'judgment_shred', hits);
          }
        }
      };
      if (i === 0) strike();
      else w.later(Math.floor((i * p.durationTicks) / spins), strike);
    }
    w.later(p.durationTicks, () => {
      if (h.skills.E.activeUntil === end) delete h.skills.E.activeUntil;
    });
    return true;
  },
};
