import { numberAt, ticksAt } from './m4-b-roster-common.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { heal, shield } from '../combat.js';
import { carry, hasPassenger, stacks, throwPassenger } from './m4-b-combat.js';
import type { ChampionHooks } from './types.js';

export const tahmKench: ChampionHooks = {
  attackImpact(w, h, u) {
    if (!u.hp || u.type === 'structure' || u.type === 'ward') return;
    w.damage(h, u, frozenCalculation(h, 'P', 'TotalDamage', u), 'magic');
    if (u.type === 'hero' && u.hp) stacks(w, h, u, 'taste', numberAt(h, 'P', 'MaxStacks'), ticksAt(h, 'P', 'Duration'));
  },
  hit(w, h, u, t) {
    if (t.slot !== 'Q' || u.type !== 'hero') return;
    const key = 'taste_' + h.seatId;
    w.damage(h, u, frozenCalculation(h, 'P', 'TotalDamage', u), 'magic');
    if (u.marks[key]?.stacks === numberAt(h, 'P', 'MaxStacks')) {
      delete u.marks[key];
      u.stunned = Math.max(u.stunned, w.tick + ticksAt(h, 'Q', 'StunDuration'));
      w.recorder?.combat?.control(h, u, 'stunned');
    } else stacks(w, h, u, 'taste', numberAt(h, 'P', 'MaxStacks'), ticksAt(h, 'P', 'Duration'));
    heal(w, h, h, numberAt(h, 'Q', 'BaseHeal') + (h.maxHp - h.hp) * numberAt(h, 'Q', 'PercentHealthHealing'));
  },
  takeDamage(w, h, amount) {
    if (!h.skills.E.rank || amount <= 0) return;
    const enemies = w.enemiesIn(h, h.position, numberAt(h, 'E', 'ThresholdRadius')).filter((u) => u.type === 'hero').length;
    const ratio = numberAt(
      h,
      'E',
      enemies >= numberAt(h, 'E', 'EnhancedThreshold') ? 'GreyHealthRatioEnhanced' : 'GreyHealthRatio'
    );
    h.stacks.grey = Math.min(h.maxHp, (h.stacks.grey ?? 0) + Math.round(amount * ratio));
    h.stacks.greyAt = w.tick + ticksAt(h, 'E', 'OOCTimer');
  },
  tick(w, h) {
    if (!h.hp || !(h.stacks.grey ?? 0) || (h.stacks.greyAt ?? 0) > w.tick) return;
    const restore = Math.min(h.stacks.grey!, Math.max(1, Math.round(h.maxHp * numberAt(h, 'E', 'MaxHPHealRatio'))));
    heal(w, h, h, restore * frozenCalculation(h, 'E', 'GreyHealthHealingRatio'));
    h.stacks.grey! -= restore;
    h.stacks.greyAt = w.tick + 20;
  },
  canCast(_w, h, slot, u) {
    return (
      slot !== 'R' ||
      hasPassenger(h) ||
      (u?.type === 'hero' &&
        u !== h &&
        (u.side === h.side || u.marks['taste_' + h.seatId]?.stacks === numberAt(h, 'P', 'MaxStacks')))
    );
  },
  cast(w, h, slot, u, _t, aim) {
    if (slot === 'E' && (h.stacks.grey ?? 0) > 0) {
      shield(w, h, h, h.stacks.grey!, ticksAt(h, 'E', 'ShieldDuration'), 'thick_skin');
      h.stacks.grey = 0;
    }
    if (slot === 'R' && hasPassenger(h)) {
      throwPassenger(h, aim);
      return;
    }
    if (slot !== 'R' || u?.type !== 'hero') return;
    const friendly = u.side === h.side;
    if (!friendly) {
      delete u.marks['taste_' + h.seatId];
      u.suppressed = w.tick + ticksAt(h, 'R', 'EnemyDuration');
      w.recorder?.combat?.control(h, u, 'suppressed');
    }
    carry(
      w,
      h,
      u,
      'swallowed',
      ticksAt(h, 'R', friendly ? 'AllyDuration' : 'EnemyDuration'),
      aim,
      numberAt(h, 'R', friendly ? 'SpitOutRangeAlly' : 'SpitOutRangeEnemy'),
      () => {
        if (friendly) shield(w, h, u, frozenCalculation(h, 'R', 'TotalShield'), 50);
        else w.damage(h, u, numberAt(h, 'R', 'BaseDamage') + u.maxHp * frozenCalculation(h, 'R', 'PercentHPDamage'), 'magic');
      }
    );
  },
  primitive({ token, p }) {
    return token.slot === 'R' || token.slot === 'E' || (token.slot === 'Q' && p.id === 'P17');
  },
};
