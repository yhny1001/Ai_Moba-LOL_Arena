import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { shield } from '../combat.js';
import { hardControl } from '../s16-mechanics.js';
import { canTargetCamp, commandCompanion, companions } from '../companions.js';
import type { CastToken } from '../entities.js';
import { distance2, toward } from '../navigation.js';
import type { ChampionHooks } from './types.js';

const pyromania = new WeakSet<CastToken>();
export const annie: ChampionHooks = {
  homingP01: true,
  init(_w, h) {
    h.stacks.pyromania = 4;
  },
  tick(_w, h) {
    if (h.counter !== h.deaths) {
      h.counter = h.deaths;
      h.stacks.pyromania = 4;
    }
  },
  cast(_w, h, slot, _target, token) {
    if (h.stacks.pyromania === 4 && slot !== 'E') {
      pyromania.add(token);
      h.stacks.pyromania = 0;
    } else h.stacks.pyromania = Math.min(4, (h.stacks.pyromania ?? 0) + 1);
  },
  hit(w, h, u, token) {
    if (pyromania.has(token) && u.hp)
      hardControl(w, h, u, 'stun', 25 + (h.level >= 6 ? 5 : 0) + (h.level >= 11 ? 5 : 0));
  },
  primitive(c) {
    const { w, h, p, aim, origin, rank } = c;
    if (p.id === 'P17' && c.token.slot === 'E') {
      const ally = c.target ?? h;
      if (ally.type !== 'hero' || ally.side !== h.side) return true;
      shield(w,h,ally,frozenCalculation(h,'E','ShieldBlockTotal',ally,rank),p.durationTicks,'E');
      const layer = ally.temporaryShields.find(s => s.source === h.seatId && s.effect === 'E');
      if (layer) {
        const reflected = new Set<number>();
        layer.onDamage = (attacker,hit) => {
          if (!attacker.hp || attacker.side === h.side || attacker.type === 'structure' ||
              (hit !== 'attack' && hit !== 'spell') || reflected.has(attacker.index)) return;
          reflected.add(attacker.index);
          w.damage(h,attacker,frozenCalculation(h,'E','DamageReturn',attacker,rank),'magic','effect');
        };
      }
      ally.fast = w.tick + Math.round(20 * frozenValue(h,'E','MovementSpeedDuration',rank));
      ally.fastBps = Math.round(10000 * frozenCalculation(h,'E','MoveSpeedCalc',ally,rank));
      return true;
    }
    if (p.id === 'P27' && p.companionKind === 'pet') {
      commandCompanion(c, p, distance2(origin, aim) > p.range ** 2 ? toward(origin, aim, p.range) : aim);
      const pet = companions(w, h, 'pet')[0]!;
      pet.damage = Math.round(frozenCalculation(h,'R','TibbersAADamage',undefined,rank));
      pet.damageType = 'magic';
      pet.hp = pet.maxHp = Math.round(frozenCalculation(h,'R','TibbersTotalHP',undefined,rank));
      return true;
    }
  },
  companion(w, pet) {
    if ((w.tick - pet.born!) % 20) return;
    const h = pet.owner,
      aura = Math.round(frozenCalculation(h,'R','TibbersAuraDamage'));
    for (const u of w.enemiesIn(h, pet.position, 200)) {
      if (canTargetCamp(w, pet, u)) w.damage(pet, u, aura, 'magic', 'effect');
    }
  },
};
