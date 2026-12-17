import { numberAt, powerAt, ticksAt } from './m4-b-roster-common.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { slow } from '../combat.js';
import { refresh } from '../entities.js';
import { toward } from '../navigation.js';
import { dash, line } from './m4-b-combat.js';
import type { ChampionHooks } from './types.js';

export const yunara: ChampionHooks = {
  canCast(w, h, slot) {
    return slot !== 'Q' || h.counter >= numberAt(h, 'Q', 'Resource_Max') || (h.stacks.transcend ?? 0) > w.tick;
  },
  cast(w, h, slot, _u, t, aim) {
    if (slot === 'R' || slot === 'Q') {
      const duration = ticksAt(h, slot, 'Buff_Duration');
      if (slot === 'R') h.stacks.transcend = w.tick + duration;
      h.stacks.cultivation = Math.max(h.stacks.cultivation ?? 0, w.tick + duration);
      h.counter = 0;
      refresh(h, w.tick);
      w.later(duration, () => refresh(h, w.tick));
    }
    if ((h.stacks.transcend ?? 0) <= w.tick) return;
    if (slot === 'E') dash(w, h, aim, 450, 5, t, true);
    if (slot === 'W') {
      const origin = { ...h.position },
        end = toward(origin, aim, 1600);
      w.later(ticksAt(h, 'W', 'Cast_Time_Min_Empowered'), () => {
        if (!h.hp) return;
        for (const target of line(w, h, origin, end, 75)) {
          w.damage(h, target, frozenCalculation(h, 'R', 'Calc_RW_Damage', target), 'magic');
          slow(w, target, Math.round(10000 * numberAt(h, 'R', 'RW_Slow_Amount')), ticksAt(h, 'R', 'RW_Slow_Duration'), h);
        }
      });
    }
  },
  attackImpact(w, h, u) {
    if (u.hp && h.skills.Q.rank) w.damage(h, u, powerAt(h, 'Q', 'Calc_Passive_Damage', u), 'magic');
    if ((h.stacks.cultivation ?? 0) <= w.tick) {
      h.counter = Math.min(
        numberAt(h, 'Q', 'Resource_Max'),
        h.counter + numberAt(h, 'Q', u.type === 'hero' ? 'Resource_Champion' : 'Resource_Nonchampion')
      );
      h.hookReady = w.tick + ticksAt(h, 'Q', 'Resource_Duration');
      return;
    }
    const bonus = powerAt(h, 'Q', 'Calc_Damage', u);
    if (u.hp) w.damage(h, u, bonus, 'magic');
    for (const target of w.enemiesIn(h, u.position, numberAt(h, 'Q', 'Spread_Radius')))
      if (target !== u && target.type !== 'structure') {
        w.damage(h, target, powerAt(h, 'Q', 'Calc_Damage_Spread', target), 'physical');
        w.damage(h, target, bonus * numberAt(h, 'Q', 'Spread_Onhit_Efficacy'), 'magic');
      }
  },
  stats(h, tick) {
    if ((h.stacks.cultivation ?? 0) > tick)
      h.stats.attacksPerThousandTicks = Math.round(h.stats.attacksPerThousandTicks * (1 + numberAt(h, 'Q', 'Attack_Speed')));
  },
  tick(w, h) {
    if (h.counter && w.tick >= h.hookReady) {
      h.counter--;
      h.hookReady = w.tick + ticksAt(h, 'Q', 'Resource_Loss_Interval');
    }
  },
  primitive({ w, h, token }) {
    return token.slot === 'Q' || ((h.stacks.transcend ?? 0) > w.tick && (token.slot === 'W' || token.slot === 'E'));
  },
};
