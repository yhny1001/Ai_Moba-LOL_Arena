import { numberAt, powerAt, ticksAt } from './m4-b-roster-common.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { setMark } from '../advanced.js';
import type { Hero } from '../entities.js';
import { heal, slow } from '../combat.js';
import { refresh } from '../entities.js';
import { distance2, toward } from '../navigation.js';
import { dash, line, stacks } from './m4-b-combat.js';
import type { ChampionHooks } from './types.js';

export const locke: ChampionHooks = {
  attackReach(w, h) {
    if ((h.stacks.hunt ?? 0) > w.tick) return h.stats.attackRange + numberAt(h, 'E', 'BonusRange');
  },
  attackRelease(w, h, u) {
    if ((h.stacks.hunt ?? 0) <= w.tick) return;
    h.stacks.hunt = 0;
    for (const target of line(w, h, h.position, u.position, numberAt(h, 'E', 'Radius')))
      w.damage(h, target, powerAt(h, 'E', 'DashDamage', target), 'magic');
    dash(
      w,
      h,
      u.position,
      h.stats.attackRange + numberAt(h, 'E', 'BonusRange'),
      2,
      { slot: 'E', hit: false, opening: null },
      true
    );
  },
  attackImpact(w, h, u) {
    if (!u.hp || u.type === 'structure') return;
    const key = 'silver_nail_' + h.seatId,
      count = u.marks[key]?.stacks ?? 0;
    const min = frozenCalculation(h, 'P', 'MinOnHitDamage', u),
      max = frozenCalculation(h, 'P', 'MaxOnHitDamage', u);
    w.damage(h, u, min + (max - min) * (1 - u.hp / u.maxHp), 'magic');
    if (!count) return;
    delete u.marks[key];
    w.damage(
      h,
      u,
      count *
        powerAt(h, 'Q', 'NailDamage', u) *
        (1 + (count === 1 ? 0 : numberAt(h, 'Q', count === 2 ? 'TwoMarkBonusPercent' : 'ThreeMarkBonusPercent') / 100)),
      'magic'
    );
  },
  takeDamage(w, h, n) {
    if ((h.stacks.ritual ?? 0) > w.tick) h.stacks.wounds = (h.stacks.wounds ?? 0) + n;
  },
  stats(h, t) {
    if ((h.stacks.ritual ?? 0) > t)
      h.stats.attacksPerThousandTicks = Math.round(
        h.stats.attacksPerThousandTicks * (1 + frozenCalculation(h, 'W', 'AttackSpeed'))
      );
  },
  cast(w, h, slot, _u, _t, aim) {
    if (slot === 'Q') {
      const origin = { ...h.position },
        end = toward(origin, aim, 950);
      for (let n = 0; n < numberAt(h, 'Q', 'Ammo'); n++)
        w.later(1 + n * 3, () => {
          if (!h.hp) return;
          const u = line(w, h, origin, end, 45)[0];
          if (!u) return;
          w.damage(h, u, powerAt(h, 'Q', 'MissileDamage', u), 'magic');
          const count = stacks(w, h, u, 'silver_nail', numberAt(h, 'Q', 'MaxStacks'), ticksAt(h, 'Q', 'NailDuration'));
          slow(w, u, Math.round(10000 * numberAt(h, 'Q', 'SlowAmount' + count)), ticksAt(h, 'Q', 'SlowDuration' + count), h);
        });
    }
    if (slot === 'W') {
      h.stacks.ritual = w.tick + ticksAt(h, 'W', 'BaseDuration');
      h.stacks.wounds = 0;
      refresh(h, w.tick);
      h.fast = w.tick + ticksAt(h, 'W', 'BaseDuration');
      h.fastBps = Math.round(10000 * frozenCalculation(h, 'W', 'MoveSpeed'));
      for (let i = 1; i <= numberAt(h, 'W', 'BaseDuration'); i++)
        w.later(i * 20, () => {
          if (!h.hp) return;
          const cost = Math.min(h.hp - 1, Math.round(h.hp * numberAt(h, 'W', 'HealthCost')));
          h.hp -= cost;
          h.stacks.wounds = (h.stacks.wounds ?? 0) + cost;
          if (i === numberAt(h, 'W', 'BaseDuration')) {
            heal(
              w,
              h,
              h,
              Math.min(
                h.maxHp - h.hp,
                Math.min(h.stacks.wounds ?? 0, frozenCalculation(h, 'W', 'DamageRestoreAmount')) +
                  Math.max(
                    0,
                    Math.min(frozenCalculation(h, 'W', 'MaxHealingThreshold') - h.hp, frozenCalculation(h, 'W', 'AdditionalHeal'))
                  )
              )
            );
            refresh(h, w.tick);
          }
        });
    }
    if (slot === 'E') {
      w.place(h, w.nav.landing(h.position, toward(h.position, aim, Math.min(475, Math.sqrt(distance2(h.position, aim)))), true));
      for (const target of w.enemiesIn(h, h.position, numberAt(h, 'E', 'Radius')))
        w.damage(h, target, powerAt(h, 'E', 'OnHitDamage', target), 'magic');
      h.stacks.hunt = w.tick + 80;
    }
    if (slot === 'R') {
      w.later(ticksAt(h, 'R', 'Anim_BiteTime'), () => {
        const duration = ticksAt(h, 'R', 'Duration'),
          mark = 'purgatory_' + h.seatId,
          victims = new Set<Hero>();
        let until = w.tick + duration,
          sealed = 0;
        for (const u of w.enemiesIn(h, aim, numberAt(h, 'R', 'Radius'))) {
          if (u.type === 'structure' || u.type === 'ward' || w.skills.resisted(u, _t)) continue;
          if (u.type === 'hero') {
            victims.add(u);
            setMark(w, h, u, mark, 1, 1, duration);
          }
          w.damage(h, u, powerAt(h, 'R', 'Damage', u), 'magic', 'spell', false, _t);
          w.skills.landed(h, u, _t);
          slow(w, u, Math.round(10000 * numberAt(h, 'R', 'SlowAmount')), ticksAt(h, 'R', 'SlowDuration'), h);
        }
        const inspect = () => {
          let reset = false;
          const threshold =
            numberAt(h, 'R', 'ExecutionThreshold') + (h.stacks.seals ?? 0) * numberAt(h, 'R', 'ExecuteThresholdPerStack');
          for (const u of victims) {
            if (u.hp > 0 && u.hp <= u.maxHp * threshold) w.damage(h, u, u.hp + u.shield, 'true', 'execute');
            if (!u.hp) {
              victims.delete(u);
              delete u.marks[mark];
              sealed++;
              reset = true;
            }
          }
          if (reset) {
            until = w.tick + duration;
            for (const u of victims) setMark(w, h, u, mark, 1, 1, duration);
          }
          if (victims.size && w.tick < until) {
            w.later(1, inspect);
            return;
          }
          if (!sealed) return;
          const field = w.skills.field(h, 'P04', aim, { shape: 'circle', center: aim, radius: 120 }, w.maxTicks);
          field.slot = 'R';
          w.skills.fields.push(field);
          const collect = () => {
            if (h.hp && distance2(h.position, aim) <= (120 + h.radius) ** 2) {
              h.stacks.seals = (h.stacks.seals ?? 0) + sealed;
              h.skills.R.cooldownTicks = Math.round(
                h.skills.R.cooldownTicks * (1 - numberAt(h, 'R', 'CooldownReduction') / 100) ** sealed
              );
              field.expires = w.tick;
              return;
            }
            if (w.tick < field.expires) w.later(2, collect);
          };
          collect();
        };
        inspect();
      });
    }
  },
  primitive({ token, p }) {
    return token.slot !== 'W' || p.id !== 'P28';
  },
};
