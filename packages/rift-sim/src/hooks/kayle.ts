import { heal } from '../combat.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { refresh } from '../entities.js';
import { toward } from '../navigation.js';
import { ally, first, hit, line } from './m4-a-effects.js';
import type { ChampionHooks } from './types.js';

export const kayle: ChampionHooks = {
  stats(h, tick) {
    if (h.level >= frozenValue(h, 'P', 'LevelForPassiveRank1'))
      h.stats.attackRange =
        h.level >= frozenValue(h, 'P', 'LevelForPassiveRank3')
          ? frozenValue(h, 'P', 'FinalAttackRange')
          : frozenValue(h, 'P', 'UpgradedAttackRange');
    const stacks =
      h.level >= frozenValue(h, 'P', 'LevelForPassiveRank3')
        ? frozenValue(h, 'P', 'EnrageMaxStacks')
        : (h.stacks.zealUntil ?? 0) > tick
          ? (h.stacks.zeal ?? 0)
          : 0;
    h.stats.attacksPerThousandTicks += Math.round(
      (frozenCalculation(h, 'P', 'EnrageTotalASPerStack') / 100) *
        stacks *
        (h.spec.attackSpeedRatioPerThousandTicks ?? h.spec.baseStats.attacksPerThousandTicks),
    );
  },
  tick(w, h) {
    const tier =
      h.level >= frozenValue(h, 'P', 'LevelForPassiveRank3')
        ? 3
        : h.level >= frozenValue(h, 'P', 'LevelForPassiveRank2')
          ? 2
          : h.level >= frozenValue(h, 'P', 'LevelForPassiveRank1')
            ? 1
            : 0;
    if (tier > (h.stacks.ascension ?? 0)) {
      h.stacks.ascension = tier;
      w.emit({
        kind: 'transform',
        tick: w.tick,
        position: h.position,
        seatId: h.seatId,
        formId: 'ascension_' + tier,
        active: true,
        gear: { id: 'celestial_wings', scaleBps: 8000 + tier * 1000 },
      });
    }
    if (h.stacks.zealUntil === w.tick) refresh(h, w.tick);
  },
  canCast(_w, h, slot, target) {
    return slot !== 'R' || target?.side === h.side;
  },
  attack(w, h, u) {
    if ((h.stacks.zealUntil ?? 0) <= w.tick) h.stacks.zeal = 0;
    h.stacks.zeal = Math.min(frozenValue(h, 'P', 'EnrageMaxStacks'), (h.stacks.zeal ?? 0) + 1);
    h.stacks.zealUntil = w.tick + Math.round(20 * frozenValue(h, 'P', 'EnrageDuration'));
    refresh(h, w.tick);
    if (h.skills.E.rank && u.hp) w.damage(h, u, frozenCalculation(h, 'E', 'EPassiveTotalDamage'), 'magic', 'effect');
    if (
      h.level < frozenValue(h, 'P', 'LevelForPassiveRank2') ||
      (h.level < frozenValue(h, 'P', 'LevelForPassiveRank3') && h.stacks.zeal < frozenValue(h, 'P', 'EnrageMaxStacks'))
    )
      return;
    for (const other of line(w, h, h.position, toward(h.position, u.position, h.stats.attackRange + 100), 75))
      w.damage(h, other, Math.round(frozenCalculation(h, 'P', 'PassiveWaveDamage')), 'magic', 'effect');
  },
  primitive(c) {
    if (c.token.slot === 'W') {
      if (!first(c)) return true;
      const { w, h, target } = c;
      const duration = Math.round(20 * frozenValue(h, 'W', 'HasteDuration'));
      for (const unit of new Set([h, ally(h, target)])) {
        heal(w, h, unit, frozenCalculation(h, 'W', 'TotalHeal'));
        unit.fast = w.tick + duration;
        unit.fastBps = Math.round(10000 * frozenCalculation(h, 'W', 'TotalHaste'));
      }
      return true;
    }
    if (c.token.slot !== 'R' || c.p.id === 'P28') return;
    if (!first(c)) return true;
    const { w, h, token, target } = c,
      a = ally(h, target);
    a.invulnerableUntil = Math.max(a.invulnerableUntil ?? 0, w.tick + Math.round(20 * frozenValue(h, 'R', 'InvulnDuration')));
    w.later(30, () => {
      for (const u of w.enemiesIn(h, a.position, frozenValue(h, 'R', 'AoERadius'))) hit(w, h, u, token, 'TotalDamage');
    });
    return true;
  },
};
