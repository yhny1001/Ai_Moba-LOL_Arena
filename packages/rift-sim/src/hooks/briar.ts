import { numberAt, powerAt, ticksAt } from './m4-b-roster-common.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { refresh } from '../entities.js';
import type { Hero, Unit } from '../entities.js';
import type { RiftWorld } from '../world.js';
import { setMark } from '../advanced.js';
import { heal } from '../combat.js';
import { forceMove } from '../displacement.js';
import { distance2, toward } from '../navigation.js';
import { dash, line } from './m4-b-combat.js';
import type { ChampionHooks } from './types.js';

function bleed(w: RiftWorld, h: Hero, u: Unit) {
  if (!u.hp || u.type === 'ward' || u.type === 'structure') return;
  const key = 'crimson_curse_' + h.seatId,
    duration = ticksAt(h, 'P', 'BleedDuration'),
    period = ticksAt(h, 'P', 'BleedTickRate');
  const max = numberAt(h, 'P', 'MaxBleedStacks'),
    count = Math.min(max, (u.marks[key]?.stacks ?? 0) + 1);
  const total =
    frozenCalculation(h, 'P', 'BleedDamageOverDurationTooltip') * (1 + (count - 1) * numberAt(h, 'P', 'BleedPercentAdd'));
  const mark = setMark(w, h, u, key, count, max, duration + 1, total);
  const parts = duration / period;
  const pulse = (index: number) => {
    if (!h.hp || !u.hp || u.marks[key] !== mark) return;
    const spent = Math.round((total * index) / parts),
      raw = spent - Math.round((total * (index - 1)) / parts);
    mark.payload = Math.max(0, total - spent);
    const dealt = w.damage(h, u, raw, 'physical', 'proc');
    heal(w, h, h, dealt * numberAt(h, 'P', 'HealPercent'));
    if (index < parts && u.hp) w.later(period, () => pulse(index + 1));
  };
  w.later(period, () => pulse(1));
}
export const briar: ChampionHooks = {
  kill(w, h, u) {
    const remaining = u.marks['crimson_curse_' + h.seatId]?.payload ?? 0;
    if (remaining) heal(w, h, h, remaining * numberAt(h, 'P', 'PercentOfBleedHealedOnKill') * numberAt(h, 'P', 'HealPercent'));
  },
  stats(h, tick) {
    if ((h.stacks.frenzy ?? 0) > tick)
      h.stats.attacksPerThousandTicks += Math.round(
        (h.spec.attackSpeedRatioPerThousandTicks ?? h.spec.baseStats.attacksPerThousandTicks) * numberAt(h, 'W', 'BerserkAS')
      );
  },
  forcedTarget(w, h) {
    if ((h.stacks.frenzy ?? 0) > w.tick) return h.target;
  },
  incomingMultiplier(w, h) {
    return (h.stacks.scream ?? 0) > w.tick ? 10000 - 100 * numberAt(h, 'E', 'DRPercent') : 10000;
  },
  cast(w, h, slot, u, t, aim) {
    if (slot === 'W') {
      if (t.stage) {
        h.stacks.bite = w.tick + 50;
        h.nextAttack = 0;
        h.skills.W.stage = 0;
      } else {
        dash(w, h, aim, numberAt(h, 'W', 'MaxDashDistance'), 4, t, true);
        h.stacks.frenzy = w.tick + ticksAt(h, 'W', 'BerserkDuration');
        refresh(h, w.tick);
        w.later(ticksAt(h, 'W', 'BerserkDuration'), () => refresh(h, w.tick));
        h.skills.W.stage = 1;
        h.skills.W.recastUntil = w.tick + ticksAt(h, 'W', 'BerserkDuration');
      }
    }
    if (slot === 'E') {
      if (!t.stage) {
        h.stacks.frenzy = 0;
        refresh(h, w.tick);
        h.stacks.scream = w.tick + 21;
        h.stacks.screamStart = w.tick;
        h.skills.E.stage = 1;
        h.skills.E.activeUntil = h.skills.E.recastUntil = w.tick + 21;
      }
      const start = h.stacks.screamStart ?? w.tick;
      const release = () => {
        if (!h.stacks.scream || !h.hp) return;
        h.stacks.scream = 0;
        h.skills.E.stage = 0;
        delete h.skills.E.recastUntil;
        delete h.skills.E.activeUntil;
        const fraction = Math.min(1, (w.tick - start) / 20);
        for (const target of line(
          w,
          h,
          h.position,
          toward(
            h.position,
            aim,
            numberAt(h, 'E', 'MinMissileRange') * (1 - fraction) + numberAt(h, 'E', 'MaxMissileRange') * fraction
          ),
          numberAt(h, 'E', 'Width') / 2
        )) {
          w.damage(h, target, powerAt(h, 'E', 'Damage', target) * (0.25 + fraction * 0.75), 'magic');
          if (fraction < 1) continue;
          const to = toward(
            h.position,
            target.position,
            Math.sqrt(distance2(h.position, target.position)) + numberAt(h, 'E', 'KnockbackDistance')
          );
          const wall = w.nav.wallSlamContact(target.position, to, target.radius);
          forceMove(w, h, target, w.nav.landing(target.position, to), 6);
          if (wall) {
            target.stunned = Math.max(target.stunned, w.tick + ticksAt(h, 'E', 'WallStunDuration'));
            w.recorder?.combat?.control(h, target, 'stunned');
            w.damage(h, target, powerAt(h, 'E', 'WallHitDamage', target), 'magic');
          }
        }
      };
      if (t.stage) release();
      else w.later(20, release);
    }
    if (slot === 'R' && u?.type === 'hero') h.lastMarked = u;
  },
  tick(w, h) {
    if ((h.stacks.scream ?? 0) > w.tick && (w.tick - (h.stacks.screamStart ?? w.tick)) % 4 === 0)
      heal(w, h, h, (h.maxHp * numberAt(h, 'E', 'HealHPPercent')) / 5);
    if ((h.stacks.frenzy ?? 0) <= w.tick) return;
    const u = w
      .enemiesIn(h, h.position, numberAt(h, 'W', 'TauntRange'))
      .filter((x) => x.type !== 'structure')
      .sort(
        (a, b) =>
          Number(b.type === 'hero') - Number(a.type === 'hero') ||
          distance2(h.position, a.position) - distance2(h.position, b.position)
      )[0];
    if (u) {
      h.target = u;
      h.destination = u.position;
      h.direction = null;
      h.path = [u.position];
      h.waypoint = 0;
      if (!h.dash && !h.attackAt) w.skills.cast(h, { slot: 'AA', targetUnitId: u.id });
    }
  },
  attackImpact(w, h, u) {
    bleed(w, h, u);
    if ((h.stacks.frenzy ?? 0) > w.tick) {
      for (const other of w.enemiesIn(h, u.position, numberAt(h, 'W', 'AoEAttackRadius'))) {
        if (other !== u && other.type !== 'structure') w.damage(h, other, powerAt(h, 'W', 'TotalAoEDamage', other), 'physical');
      }
    }
    if ((h.stacks.bite ?? 0) <= w.tick) return;
    h.stacks.bite = 0;
    const dealt = w.damage(
      h,
      u,
      Math.max(0, powerAt(h, 'W', 'TotalAttackBonusDamage+TotalAttackPercentMissingHealth', u) - h.stats.attackDamage),
      'physical'
    );
    heal(w, h, h, frozenCalculation(h, 'W', 'AttackMaxHPHeal') + dealt * numberAt(h, 'W', 'AttackHealPercent'));
  },
  primitive({ token }) {
    return token.slot === 'W' || token.slot === 'E';
  },
};
