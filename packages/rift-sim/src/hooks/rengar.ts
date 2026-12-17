import { numberAt, ticksAt } from './m4-b-roster-common.js';
import { frozenCalculation, frozenDamage } from '../frozen-numbers.js';
import { heal, slow, useQuicksilver } from '../combat.js';
import { distance2 } from '../navigation.js';
import { dash } from './m4-b-combat.js';
import type { Hero } from '../entities.js';
import type { RiftWorld } from '../world.js';
import { hardControl } from '../s16-mechanics.js';
import type { ChampionHooks } from './types.js';

const basic = ['Q', 'W', 'E'] as const;
const normalEnds = new WeakMap<Hero, number[]>();
function gainFerocity(w: RiftWorld, h: Hero) {
  if (normalEnds.has(h)) return;
  h.lastCombat = w.tick;
  h.counter = h.mana = Math.min(numberAt(h, 'P', 'MaxFerocity'), Math.max(h.mana,h.counter) + 1);
  if (h.counter === numberAt(h, 'P', 'MaxFerocity')) {
    normalEnds.set(h, basic.map(slot => w.tick + h.skills[slot].cooldownTicks));
    for (const slot of basic) h.skills[slot].cooldownTicks = 0;
  }
}
function clearFerocity(w: RiftWorld, h: Hero) {
  const ends = normalEnds.get(h);
  if (ends) {
    basic.forEach((slot, index) => { h.skills[slot].cooldownTicks = Math.max(0, ends[index]! - w.tick); });
    normalEnds.delete(h);
  }
  h.counter = h.mana = 0;
}
export const rengar: ChampionHooks = {
  death(w, h) {
    clearFerocity(w, h);
    h.stacks.wounds = 0;
  },
  tick(w, h) {
    if (h.counter && w.tick - h.lastCombat >= ticksAt(h, 'P', 'InCombatTimer')) clearFerocity(w, h);
  },
  breaksControl(h, slot) {
    return slot === 'W' && (h.mana >= numberAt(h, 'P', 'MaxFerocity') || h.counter === numberAt(h, 'P', 'MaxFerocity'));
  },
  attackReach(w, h) {
    if (h.rooted > w.tick || w.skills.grounded(h)) return;
    if (w.nav.isBrush(h.position) || (h.stacks.hunt ?? 0) > w.tick) return numberAt(h, 'R', 'LeapRange');
  },
  attackRelease(w, h, u) {
    if (
      h.rooted > w.tick ||
      w.skills.grounded(h) ||
      !(w.nav.isBrush(h.position) || (h.stacks.hunt ?? 0) > w.tick) ||
      distance2(h.position, u.position) <= h.spec.baseStats.attackRange ** 2
    )
      return;
    dash(w, h, u.position, numberAt(h, 'R', 'LeapRange'), 4, { slot: null, hit: false, opening: null }, true);
    if (h.dash) h.dash.track = u;
    if (!h.counter) gainFerocity(w, h);
    h.stacks.hunt = 0;
    h.stealth = 0;
    return 'on_landing';
  },
  cast(w, h, slot, _target, token) {
    if (slot === 'R') {
      h.stacks.hunt = w.tick + ticksAt(h, 'R', 'StealthDuration');
      h.stealth = h.stacks.hunt;
      return;
    }
    const empowered = h.mana >= numberAt(h, 'P', 'MaxFerocity') || h.counter === numberAt(h, 'P', 'MaxFerocity');
    if (empowered) clearFerocity(w, h);
    else if (slot !== 'Q') gainFerocity(w, h);
    if (slot === 'E') {
      const duration = ticksAt(h, 'E', 'CCDuration'), amount = numberAt(h, 'E', 'SlowAmount') * 100;
      token.onImpact = victim => {
        if (empowered) hardControl(w, h, victim, 'root', duration);
        else slow(w, victim, amount, duration, h);
      };
    }
    if (slot === 'Q') {
      const keepEmpowered = !empowered && (h.stacks.savagery ?? 0) > w.tick && !!h.stacks.savageryEmpowered;
      h.nextAttack = 0;
      h.stacks.savagery = w.tick + ticksAt(h, 'Q', 'BuffDuration');
      h.stacks.savageryEmpowered = Number(empowered || keepEmpowered);
    }
    if (slot === 'W') heal(w, h, h, ((h.stacks.wounds ?? 0) * numberAt(h, 'W', 'DamagePercentageHealed')) / 100);
    if (slot === 'E' || slot === 'W') h.stacks['empowered_' + slot] = Number(empowered);
    if (!empowered) return;
    h.fastBps = Math.round(10000 * frozenCalculation(h, 'P', 'EmpoweredMS'));
    h.fast = w.tick + ticksAt(h, 'P', 'EmpoweredMSDuration');
    if (slot === 'W') useQuicksilver(w, h);
  },
  primitive({ w, h, token, p, aim }) {
    if (token.slot === 'Q' && p.id === 'P29') return true;
    if (token.slot === 'W' && h.stacks.empowered_W && p.id === 'P04') {
      for (const u of w.enemiesIn(h, h.position, p.radius))
        w.damage(h, u, frozenCalculation(h, 'W', 'TotalDamageEmpowered', u), 'magic', 'spell', false, token);
      return true;
    }
    if (token.slot === 'E' && h.stacks.empowered_E && p.id === 'P01') {
      w.skills.launch(
        h,
        { ...p, damage: frozenDamage(h, 'E', 'TotalEmpoweredDamage', 1, 'physical') },
        aim,
        h.skills.E.rank,
        token
      );
      return true;
    }
  },
  takeDamage(w, h, amount) {
    h.stacks.wounds = (h.stacks.wounds ?? 0) + amount;
    w.later(ticksAt(h, 'W', 'HealingWindow'), () => {
      h.stacks.wounds = Math.max(0, (h.stacks.wounds ?? 0) - amount);
    });
  },
  attackImpact(w, h, u) {
    if ((h.stacks.savagery ?? 0) > w.tick) {
      h.stacks.savagery = 0;
      if (!h.stacks.savageryEmpowered) gainFerocity(w, h);
      w.damage(
        h,
        u,
        frozenCalculation(h, 'Q', h.stacks.savageryEmpowered ? 'EmpoweredQTotalDamage' : 'QTotalDamage', u) -
          h.stats.attackDamage,
        'physical'
      );
    }
  },
};
