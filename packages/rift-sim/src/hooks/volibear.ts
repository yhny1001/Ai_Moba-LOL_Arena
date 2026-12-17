import { TICK_RATE_HZ } from '@arena/protocol';
import { setMark } from '../advanced.js';
import { applySpellOnHit, heal } from '../combat.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import type { ChampionHooks } from './types.js';

export const volibear: ChampionHooks = {
  canCast(_w, h, slot, target) {
    return slot !== 'W' || !!(target?.hp && target.side !== h.side && target.type !== 'structure' && target.type !== 'ward');
  },
  primitive({ w, h, p, rank, target, token }) {
    if (token.slot !== 'W') return;
    // An older embedded kit used P06 followed by P17. The bite owns both effects.
    if (p.id === 'P17') return true;
    if (p.id !== 'P01' && p.id !== 'P06') return;
    if (!target?.hp || target.side === h.side) return true;
    const key = 'frenzy_maul_' + h.seatId;
    const wounded = (target.marks[key]?.expiresTick ?? 0) > w.tick;
    const damage = wounded ? {
      type: p.damage.type, base: Math.round(frozenCalculation(h, 'W', 'EmpoweredDamage', target, rank)),
      perRank: 0, attackDamageBps: 0, abilityPowerBps: 0,
    } : p.damage;
    const before = target.hp;
    if (!w.skills.hit(h, target, damage, rank, token)) return true;
    if (wounded) {
      const missingHealthRatio = frozenCalculation(h, 'W', 'PercentMissingHealthHealingRatio', h, rank);
      const healing = frozenValue(h, 'W', 'BaseHeal', rank) + (h.maxHp - h.hp) * missingHealthRatio;
      const modifier = target.type === 'monster' || target.type === 'minion' ? frozenValue(h, 'W', 'MinionAndMonsterMod', rank) : 1;
      heal(w, h, h, healing * modifier);
    }
    applySpellOnHit(w, h, target, before - target.hp, 10000);
    if (target.hp) setMark(w, h, target, key, 1, 1, Math.round(TICK_RATE_HZ * frozenValue(h, 'W', 'MarkDuration', rank)));
    return true;
  },
};
