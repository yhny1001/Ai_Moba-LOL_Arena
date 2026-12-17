import { numberAt, powerAt, ticksAt } from './m4-b-roster-common.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { refresh, setStasis } from '../entities.js';
import { heal } from '../combat.js';
import { airborne } from '../displacement.js';
import type { Hero, Unit } from '../entities.js';
import { toward, distance2 } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

function resolve(w: RiftWorld, h: Hero, u: Unit) {
  if (u.type !== 'hero' || u.side === h.side) return;
  h.counter = Math.min(numberAt(h, 'P', 'MaxStacks'), h.counter + 1);
  h.hookReady = w.tick + ticksAt(h, 'P', 'FallOffDuration');
  refresh(h, w.tick);
}
export const zaahen: ChampionHooks = {
  armorPenetrationBps(h) {
    return h.skills.R.rank ? Math.round(10000 * numberAt(h, 'R', 'ArmorPen')) : 0;
  },
  init(_w, h) {
    h.preventDeath = (w, self) => {
      if (self.counter !== numberAt(self, 'P', 'MaxStacks') || (self.stacks.reviveReady ?? 0) > w.tick) return false;
      self.counter = 0;
      self.hp = 1;
      setStasis(w, self, w.tick + ticksAt(self, 'P', 'ReviveDuration'));
      self.stacks.reviveReady = w.tick + Math.round(20 * frozenCalculation(self, 'P', 'ReviveCooldownCalc'));
      refresh(self, w.tick);
      w.later(ticksAt(self, 'P', 'ReviveDuration'), () => {
        if (self.hp) self.hp = Math.round(self.maxHp * frozenCalculation(self, 'P', 'RevivePercentCalc'));
      });
      return true;
    };
  },
  stats(h) {
    h.stats.attackDamage += Math.round(
      h.stats.attackDamage *
        frozenCalculation(h, 'P', 'PercentBonusADCalc') *
        h.counter *
        (h.counter === numberAt(h, 'P', 'MaxStacks') ? numberAt(h, 'P', 'MaxStacksMultiplier') : 1)
    );
  },
  tick(w, h) {
    if (h.counter && w.tick >= h.hookReady) {
      h.counter = 0;
      refresh(h, w.tick);
    }
  },
  hit(w, h, u) {
    resolve(w, h, u);
  },
  attackImpact(w, h, u) {
    resolve(w, h, u);
    if (!h.stacks.glaive || !u.hp) return;
    const stage = h.stacks.glaive;
    h.stacks.glaive = 0;
    w.damage(h, u, powerAt(h, 'Q', stage === 1 ? 'InitialDamage' : 'SecondHitDamage', u), 'physical');
    if (stage === 1)
      heal(
        w,
        h,
        h,
        (h.maxHp - h.hp) * numberAt(h, 'Q', 'HealPercent') * (u.type === 'minion' ? numberAt(h, 'Q', 'MinionHealPercent') : 1)
      );
    else airborne(w, u, ticksAt(h, 'Q', 'KnockUpDuration'), h);
  },
  cast(w, h, slot, _u, t, aim) {
    if (slot === 'Q') {
      h.stacks.glaive = t.stage ? 2 : 1;
      h.nextAttack = 0;
      h.skills.Q.stage = t.stage ? 0 : 1;
      if (!t.stage) h.skills.Q.recastUntil = w.tick + ticksAt(h, 'Q', 'RecastWindow');
    }
    if (slot === 'R') {
      const landing = w.nav.landing(
        h.position,
        toward(h.position, aim, Math.min(numberAt(h, 'R', 'DashMaxDistance'), Math.sqrt(distance2(h.position, aim)))),
        true
      );
      h.stacks.ascend = w.tick + 12;
      h.rooted = Math.max(h.rooted, w.tick + 12);
      w.later(12, () => {
        if (!h.hp) return;
        w.place(h, landing);
        let damage = 0;
        for (const target of w.enemiesIn(h, landing, numberAt(h, 'R', 'AoESize'))) {
          damage += w.damage(h, target, powerAt(h, 'R', 'DamageEndCalc', target), 'physical');
          resolve(w, h, target);
        }
        heal(w, h, h, damage * numberAt(h, 'R', 'HealPercent'));
      });
    }
  },
  incomingMultiplier(w, h) {
    return (h.stacks.ascend ?? 0) > w.tick ? Math.round(10000 * (1 - numberAt(h, 'R', 'DamageReduction'))) : 10000;
  },
  primitive({ token }) {
    return token.slot === 'Q' || token.slot === 'R';
  },
};
