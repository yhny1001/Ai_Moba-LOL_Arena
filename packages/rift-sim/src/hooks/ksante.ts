import { numberAt, powerAt, ticksAt } from './m4-b-roster-common.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { baseStat } from '../entities.js';
import { heal, shield, slow } from '../combat.js';
import { airborne, forceMove } from '../displacement.js';
import { refresh } from '../entities.js';
import { distance2, toward } from '../navigation.js';
import { dash, line } from './m4-b-combat.js';
import type { ChampionHooks } from './types.js';

export const ksante: ChampionHooks = {
  armorPenetrationBps(h, tick) {
    return (h.stacks.allOut ?? 0) > tick ? Math.round(10000 * numberAt(h, 'R', 'ArmorPenPercent')) : 0;
  },
  incomingMultiplier(w, h) {
    return (h.stacks.brace ?? 0) > w.tick
      ? Math.round(10000 * (1 - numberAt(h, 'W', (h.stacks.allOut ?? 0) > w.tick ? 'RDamageReduction' : 'DamageReduction')))
      : 10000;
  },
  controlImmune(w, h) {
    return (h.stacks.brace ?? 0) > w.tick || !!h.dash?.unstoppable;
  },
  stats(h, tick) {
    if ((h.stacks.allOut ?? 0) <= tick) return;
    const armor = Math.max(0, h.stats.armor - baseStat(h, 'armor')),
      mr = Math.max(0, h.stats.magicResist - baseStat(h, 'magicResist'));
    h.stats.health = Math.round(h.stats.health * (1 - numberAt(h, 'R', 'HealthLost')));
    h.stats.armor -= Math.round(armor * numberAt(h, 'R', 'DefensesLost'));
    h.stats.magicResist -= Math.round(mr * numberAt(h, 'R', 'DefensesLost'));
    h.stats.attacksPerThousandTicks = Math.round(h.stats.attacksPerThousandTicks * (1 + numberAt(h, 'R', 'AttackSpeed')));
  },
  outgoingDamage(w, h, target, amount) {
    if ((h.stacks.allOut ?? 0) > w.tick && target.type === 'hero') heal(w, h, h, amount * numberAt(h, 'R', 'Omnivamp'));
  },
  cast(w, h, slot, u, t, aim) {
    if (slot === 'Q') {
      const q3 = h.counter === 2 && h.hookReady > w.tick;
      const targets = line(
        w,
        h,
        h.position,
        toward(h.position, aim, numberAt(h, 'Q', q3 ? 'Range' : 'RectangleLength')),
        numberAt(h, 'Q', 'RectangleWidth') / 2
      );
      if (q3) h.counter = 0;
      else if (targets.length) {
        h.counter = (h.hookReady > w.tick ? h.counter : 0) + 1;
        h.hookReady = w.tick + ticksAt(h, 'Q', 'RecastWindow');
      }
      for (const target of targets) {
        w.damage(h, target, powerAt(h, 'Q', 'BaseDamage', target), 'physical');
        slow(w, target, Math.round(numberAt(h, 'Q', 'SlowPercent') * 10000), ticksAt(h, 'Q', 'SlowDuration'), h);
        if (q3) {
          airborne(w, target, ticksAt(h, 'Q', 'KnockupDuration'), h);
          forceMove(
            w,
            h,
            target,
            toward(
              target.position,
              h.position,
              Math.min(numberAt(h, 'Q', 'PullDistance'), Math.sqrt(distance2(target.position, h.position)))
            ),
            10
          );
        }
      }
    }
    if (slot === 'W') {
      if (!t.stage) {
        h.stacks.brace = w.tick + ticksAt(h, 'W', 'MaxDuration') + 1;
        h.stacks.braceStart = w.tick;
        h.skills.W.stage = 1;
        h.skills.W.activeUntil = h.skills.W.recastUntil = w.tick + ticksAt(h, 'W', 'MaxDuration') + 1;
      }
      const release = () => {
        if (!h.stacks.brace || !h.hp) return;
        const fraction = Math.min(1, (w.tick - (h.stacks.braceStart ?? w.tick)) / ticksAt(h, 'W', 'TimeToFullCharge'));
        h.stacks.brace = 0;
        h.skills.W.stage = 0;
        delete h.skills.W.recastUntil;
        delete h.skills.W.activeUntil;
        const min = numberAt(h, 'W', 'MinDashBase'),
          max = numberAt(h, 'W', 'MaxDashBase');
        const range = min + (max - min) * fraction,
          end = toward(h.position, aim, range);
        for (const target of line(w, h, h.position, end, 75)) {
          w.damage(
            h,
            target,
            (numberAt(h, 'W', 'BaseDamage') + frozenCalculation(h, 'W', 'TotalMaxHealthDamage') * target.maxHp) *
              ((h.stacks.allOut ?? 0) > w.tick
                ? 1 + numberAt(h, 'W', 'RDamageIncreaseMin') * (1 - fraction) + numberAt(h, 'W', 'RDamageIncreaseMax') * fraction
                : 1),
            'physical'
          );
          if ((h.stacks.allOut ?? 0) <= w.tick) {
            forceMove(w, h, target, end, 6);
            target.stunned = Math.max(
              target.stunned,
              w.tick +
                Math.round(
                  ticksAt(h, 'W', 'MinKnockbackDuration') * (1 - fraction) + ticksAt(h, 'W', 'MaxKnockbackDuration') * fraction
                )
            );
            w.recorder?.combat?.control(h, target, 'stunned');
          }
        }
        dash(w, h, end, range, 5, t);
        if (h.dash) h.dash.unstoppable = true;
      };
      if (t.stage) release();
      else w.later(ticksAt(h, 'W', 'MaxDuration'), release);
    }
    if (slot === 'R' && u?.type === 'hero' && u.side !== h.side) {
      const start = { ...u.position },
        distance = Math.sqrt(distance2(h.position, start));
      let end = toward(h.position, start, distance + numberAt(h, 'R', 'TackleRange')),
        crossed = false;
      for (let r = 25; r <= numberAt(h, 'R', 'MaxWallCarrySR'); r += 25) {
        const p = toward(h.position, start, distance + r);
        if (!w.nav.isWalkable(p)) crossed = true;
        else if (crossed) {
          end = p;
          break;
        }
        if (!crossed && r >= numberAt(h, 'R', 'TackleRange')) break;
      }
      end = w.nav.landing(start, end, true);
      w.place(u, end);
      w.place(h, w.nav.landing(end, toward(h.position, end, Math.sqrt(distance2(h.position, end)) + 150), true));
      u.stunned = Math.max(u.stunned, w.tick + ticksAt(h, 'R', crossed ? 'WallStunDuration' : 'NoWallStunDuration'));
      w.recorder?.combat?.control(h, u, 'stunned');
      w.damage(h, u, powerAt(h, 'R', 'BaseDamage', u) + (crossed ? powerAt(h, 'R', 'TotalDamageSlamDown', u) : 0), 'physical');
      h.stacks.allOut = w.tick + ticksAt(h, 'R', 'AllOutDuration');
      refresh(h, w.tick);
      w.later(ticksAt(h, 'R', 'AllOutDuration'), () => refresh(h, w.tick));
    }
  },
  primitive({ w, h, token, p, target }) {
    if (token.slot === 'E' && p.id === 'P17') {
      const amount = frozenCalculation(h, 'E', 'TotalShield');
      const duration = ticksAt(h, 'E', 'ShieldDuration');
      shield(w, h, h, amount, duration, 'footwork');
      if (target?.type === 'hero' && target !== h && target.side === h.side) shield(w, h, target, amount, duration, 'footwork');
      return true;
    }
    return token.slot === 'Q' || token.slot === 'W' || (token.slot === 'R' && p.id !== 'P28');
  },
};
