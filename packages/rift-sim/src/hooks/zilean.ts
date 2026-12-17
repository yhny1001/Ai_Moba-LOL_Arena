import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { LOL_XP_CUMULATIVE_BY_LEVEL } from '@arena/protocol';
import { experience, setStasis } from '../entities.js';
import type { CastToken, Hero, Unit } from '../entities.js';
import { hardControl } from '../s16-mechanics.js';
import { ally, first, hit, placement, slow } from './m4-a-effects.js';
import { distance2 } from '../navigation.js';
import type { ChampionHooks } from './types.js';

const bombs = new WeakMap<Unit, Map<Hero, CastToken>>();
export const zilean: ChampionHooks = {
  tick(w, h) {
    if (!h.hp || w.tick % 100 || !w.tick) return;
    const reserve = (h.stacks.timeInBottle ?? 0) + Math.round(frozenCalculation(h, 'P', 'XPPer5'));
    h.stacks.timeInBottle = reserve;
    if (w.tick < h.hookReady) return;
    const recipient = w.teams[h.side].find(
      (a) =>
        a !== h &&
        a.hp &&
        a.level < 18 &&
        distance2(h.position, a.position) <= 600 ** 2 &&
        LOL_XP_CUMULATIVE_BY_LEVEL[a.level]! - a.experience <= reserve,
    );
    if (!recipient) return;
    const granted = LOL_XP_CUMULATIVE_BY_LEVEL[recipient.level]! - recipient.experience;
    experience(recipient, granted, w.tick);
    experience(h, granted, w.tick);
    h.stacks.timeInBottle -= granted;
    h.hookReady = w.tick + Math.round(20 * frozenValue(h, 'P', 'PassiveCooldown'));
  },
  canCast(_w, h, slot, target) {
    return slot !== 'R' || target?.side === h.side;
  },
  primitive(c) {
    if (!first(c)) return true;
    const { w, h, target, aim, token } = c;
    switch (token.slot) {
      case 'Q': {
        const pos = placement(h.position, aim, h.spec.kit.Q.castRangeByRank?.[c.rank - 1] ?? 900);
        const carrier =
          target?.hp && distance2(target.position, pos) <= 160 ** 2
            ? target
            : w.space.nearest(pos, 150, (u) => u.type !== 'structure' && u.type !== 'ward');
        const attached = carrier ? (bombs.get(carrier) ?? new Map<Hero, CastToken>()) : undefined;
        if (carrier && attached) bombs.set(carrier, attached);
        function explode(bomb: CastToken, stun: boolean) {
          for (const u of w.enemiesIn(h, carrier?.position ?? pos, 330)) {
            if (hit(w, h, u, bomb, 'TotalDamage') && stun)
              hardControl(w, h, u, 'stun', Math.round(20 * frozenValue(h, 'Q', 'StunDuration')));
          }
        }
        const old = attached?.get(h);
        if (old) explode(old, true);
        attached?.set(h, token);
        w.later(Math.round(20 * frozenValue(h, 'Q', 'FuseDuration')), () => {
          if (attached && attached.get(h) !== token) return;
          attached?.delete(h);
          explode(token, false);
        });
        break;
      }
      case 'W':
        for (const slot of ['Q', 'E'] as const)
          h.skills[slot].cooldownTicks = Math.max(
            0,
            h.skills[slot].cooldownTicks - Math.round(20 * frozenValue(h, 'W', 'CooldownReduction')),
          );
        break;
      case 'E': {
        const amount = Math.round(100 * frozenValue(h, 'E', 'SpeedAmount'));
        if (target && target.side !== h.side) slow(w, target, Math.round(20 * frozenValue(h, 'E', 'Duration')), amount);
        else {
          const a = ally(h, target);
          a.fast = w.tick + Math.round(20 * frozenValue(h, 'E', 'Duration'));
          a.fastBps = amount;
        }
        break;
      }
      case 'R': {
        const a = ally(h, target);
        const expires = w.tick + Math.round(20 * frozenValue(h, 'R', 'RDuration'));
        const health = Math.round(frozenCalculation(h, 'R', 'RTotalHeal'));
        const prevent: NonNullable<Hero['preventDeath']> = () => {
          if (w.tick >= expires) return false;
          delete a.preventDeath;
          a.hp = 1;
          setStasis(w, a, w.tick + Math.round(20 * frozenValue(h, 'R', 'ReviveStateDuration')));
          w.later(Math.round(20 * frozenValue(h, 'R', 'ReviveStateDuration')), () => {
            if (a.hp) a.hp = Math.min(a.maxHp, health);
          });
          return true;
        };
        a.preventDeath = prevent;
        w.later(expires - w.tick, () => {
          if (a.preventDeath === prevent) delete a.preventDeath;
        });
        break;
      }
    }
    return true;
  },
};
