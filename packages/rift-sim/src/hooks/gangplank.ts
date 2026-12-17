import { numberAt, powerAt, ticksAt } from './m4-b-roster-common.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { heal, slow, useQuicksilver } from '../combat.js';
import type { Deployable, Hero } from '../entities.js';
import { distance2 } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

function explode(w: RiftWorld, h: Hero, first: Deployable, bonus: number) {
  const queue = [first],
    struck = new Set<number>();
  const blast = () => {
    const batch = queue.splice(0);
    for (const keg of batch) {
      if (!keg.hp) continue;
      keg.hp = 0;
      for (const u of w.enemiesIn(h, keg.position, 345)) {
        if (struck.has(u.index) || u.type === 'structure') continue;
        struck.add(u.index);
        const armor = u.type === 'hero' ? u.stats.armor : 'armor' in u ? u.armor : 0;
        const pierce = armor > 0 ? (100 + armor) / (100 + armor * (1 - numberAt(h, 'E', 'BarrelArmorPenetration') / 100)) : 1;
        w.damage(
          h,
          u,
          (h.stats.attackDamage + bonus + (u.type === 'hero' ? numberAt(h, 'E', 'BonusDamageToChampions') : 0)) * pierce,
          'physical'
        );
        slow(w, u, 100 * numberAt(h, 'E', 'BarrelSlow'), ticksAt(h, 'E', 'DebuffDuration'), h);
      }
      for (const other of w.deployables)
        if (
          other.hp &&
          other.owner === h &&
          other.variant === 'powder_keg' &&
          distance2(keg.position, other.position) <= 660 ** 2 &&
          !queue.includes(other)
        )
          queue.push(other);
    }
    if (queue.length) w.later(3, blast);
  };
  blast();
  h.hookReady = 0;
  h.fast = w.tick + ticksAt(h, 'P', 'MoveSpeedDuration');
  h.fastBps = Math.round(10000 * frozenCalculation(h, 'P', 'MoveSpeed'));
}
export const gangplank: ChampionHooks = {
  breaksControl(_h, slot) {
    return slot === 'W';
  },
  attackImpact(w, h, u) {
    if (w.tick < h.hookReady || !u.hp || u.side === h.side) return;
    h.hookReady = w.tick + ticksAt(h, 'P', 'Cooldown');
    const ticks = ticksAt(h, 'P', 'DoTDuration');
    const damage =
      frozenCalculation(h, 'P', 'TotalDamage', u) * (u.type === 'structure' ? numberAt(h, 'P', 'TurretDamageMult') : 1);
    for (let i = 1; i <= 5; i++)
      w.later(Math.round((i * ticks) / 5), () => {
        if (u.hp) w.damage(h, u, damage / 5, 'true');
      });
  },
  friendlyAttack(_w, h, u) {
    return u.type === 'summon' && u.owner === h && u.variant === 'powder_keg';
  },
  replaceAttack(w, h, u) {
    if (u.type !== 'summon' || u.owner !== h || u.variant !== 'powder_keg') return false;
    if (u.hp === 1) explode(w, h, u, 0);
    else u.hp--;
    return true;
  },
  cast(w, h, slot, u, _t, aim) {
    if (slot === 'W') {
      useQuicksilver(w, h);
      heal(w, h, h, frozenCalculation(h, 'W', 'BaseHealth') + ((h.maxHp - h.hp) * numberAt(h, 'W', 'PercentHeal')) / 100);
    }
    if (slot === 'Q' && u?.type === 'summon' && u.owner === h && u.variant === 'powder_keg') {
      if (u.hp === 1) explode(w, h, u, numberAt(h, 'Q', 'SpellDamage'));
      else u.hp--;
    }
    if (slot === 'E') {
      const keg = w.deploy(h, 'orb', aim, 3, ticksAt(h, 'E', 'BarrelDuration'), 'powder_keg', 345);
      keg.receiveHit = (_w, source, _amount, hit) => {
        if (hit !== 'attack' || source?.type !== 'hero') return 0;
        keg.hp = Math.max(0, keg.hp - 1);
        return 1;
      };
      const decay = () => {
        if (keg.hp > 1) {
          keg.hp--;
          w.later(Math.round(20 * frozenCalculation(h, 'E', 'BarrelDecayTime')), decay);
        }
      };
      w.later(Math.round(20 * frozenCalculation(h, 'E', 'BarrelDecayTime')), decay);
    }
    if (slot === 'R')
      for (let i = 0; i < numberAt(h, 'R', 'TotalWavesTooltip'); i++)
        w.later(1 + Math.floor(i / 3) * ticksAt(h, 'R', 'CannonInterval') + (i % 3) * ticksAt(h, 'R', 'CannonDelay'), () => {
          for (const target of w.enemiesIn(h, aim, 580)) {
            w.damage(h, target, powerAt(h, 'R', 'OneWaveDamage', target), 'magic', 'spell', false, _t);
            w.skills.landed(h, target, _t);
            slow(w, target, 100 * numberAt(h, 'R', 'SlowPercent'), ticksAt(h, 'R', 'SlowDuration'), h);
          }
        });
  },
  primitive({ h, token, target }) {
    return token.slot !== 'Q' || (target?.type === 'summon' && target.owner === h && target.variant === 'powder_keg');
  },
};
