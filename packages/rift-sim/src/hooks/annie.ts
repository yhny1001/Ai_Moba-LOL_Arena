import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { hastedCooldownTicks, shield } from '../combat.js';
import { hardControl } from '../s16-mechanics.js';
import { canTargetCamp, commandCompanion, companions } from '../companions.js';
import type { CastToken, Deployable, Hero, Unit } from '../entities.js';
import type { RiftWorld } from '../world.js';
import type { Vec2 } from '@arena/protocol';
import { close, open, ticksAt } from './m4-b-roster-common.js';
import { placement } from './m4-a-effects.js';
import { distance2, toward } from '../navigation.js';
import type { ChampionHooks } from './types.js';

const pyromania = new WeakSet<CastToken>();

export function refundDisintegrate(w: RiftWorld, h: Hero, token: CastToken) {
  if (token.restored || !h.hp) return;
  token.restored = true;
  const base = h.spec.kit.Q.cooldownTicksByRank[(token.rank ?? h.skills.Q.rank) - 1]!;
  const refund = Math.round(hastedCooldownTicks(w, h, 'Q', base, token.castTick ?? w.tick) / 2);
  h.skills.Q.cooldownTicks = Math.max(0, h.skills.Q.cooldownTicks - refund);
  h.mana = Math.min(h.maxMana, h.mana + (token.manaCost ?? 0));
}

function stack(h: Hero, token: CastToken) {
  if (h.stacks.pyromania === 4 && token.slot !== 'E') {
    pyromania.add(token);
    h.stacks.pyromania = 0;
  } else h.stacks.pyromania = Math.min(4, (h.stacks.pyromania ?? 0) + 1);
}

function enrage(w: RiftWorld, pet: Deployable) {
  const duration = ticksAt(pet.owner, 'R', 'EnrageDuration');
  pet.rageUntil = w.tick + duration;
  pet.period = Math.round(20 / 3.75);
  pet.nextAttack = Math.min(pet.nextAttack, w.tick + pet.period);
}

export function commandTibbers(w: RiftWorld, h: Hero, target: Unit | null, aim: Vec2) {
  const pet = companions(w, h, 'pet')[0];
  if (!pet || h.silenced > w.tick || w.tick < (h.skills.R.recastReadyAt ?? 0)) return false;
  pet.target = target?.side !== h.side && target?.type !== 'structure' && target?.type !== 'ward' ? target : null;
  pet.destination = pet.target ? undefined : w.nav.landing(pet.position, placement(h.position, aim, 1150));
  h.skills.R.recastReadyAt = w.tick + 2;
  return true;
}

export const annie: ChampionHooks = {
  homingP01: true,
  magicPenetrationBps(h) {
    return h.skills.R.rank ? Math.round(10000 * frozenValue(h, 'R', 'RPercentPenBuff')) : 0;
  },
  init(_w, h) {
    h.stacks.pyromania = 4;
  },
  tick(w, h) {
    if (h.counter !== h.deaths) {
      h.counter = h.deaths;
      h.stacks.pyromania = 4;
    }
    if (h.skills.R.stage && !companions(w, h, 'pet').length) close(h, 'R');
  },
  death(w, h) {
    const pet = companions(w, h, 'pet')[0];
    if (pet) enrage(w, pet);
  },
  cast(_w, h, slot, _target, token) {
    if (slot !== 'Q') stack(h, token);
  },
  hit(w, h, u, token) {
    if (token.slot === 'Q') {
      stack(h, token);
      if (!u.hp) refundDisintegrate(w, h, token);
    }
    if (pyromania.has(token) && u.hp) {
      hardControl(w, h, u, 'stun', Math.round(20 * frozenCalculation(h, 'P', 'StunDuration')));
      if (u.type === 'hero' && u.stunned > w.tick) {
        const pet = companions(w, h, 'pet')[0];
        if (pet) enrage(w, pet);
      }
    }
  },
  primitive(c) {
    const { w, h, p, aim, origin, rank } = c;
    if (p.id === 'P17' && c.token.slot === 'E') {
      const ally = c.target ?? h;
      if (ally.type !== 'hero' || ally.side !== h.side) return true;
      const amount = frozenCalculation(h,'E','ShieldBlockTotal',ally,rank);
      shield(w,h,ally,amount,p.durationTicks,'E');
      const protect = (layer: NonNullable<Deployable['petShield']>) => {
        const reflected = new Set<number>();
        layer.onDamage = (attacker,hit) => {
          if (!attacker.hp || attacker.side === h.side || attacker.type === 'structure' ||
              (hit !== 'attack' && hit !== 'spell') || reflected.has(attacker.index)) return;
          reflected.add(attacker.index);
          w.damage(h,attacker,frozenCalculation(h,'E','DamageReturn',attacker,rank),'magic','effect');
        };
      };
      const layer = ally.temporaryShields.find(s => s.source === h.seatId && s.effect === 'E');
      if (layer) protect(layer);
      const pet = companions(w, h, 'pet')[0];
      if (pet) {
        pet.petShield = { source: h.seatId, effect: 'E', amount: Math.round(amount), expires: w.tick + p.durationTicks };
        protect(pet.petShield);
      }
      const duration = ticksAt(h, 'E', 'MovementSpeedDuration'), end = w.tick + duration;
      const speed = Math.round(10000 * frozenCalculation(h,'E','MoveSpeedCalc',ally,rank));
      if (ally.fast <= w.tick || ally.fastBps <= speed) {
        ally.fast = end;
        ally.fastBps = speed;
        const decay = () => {
          if (ally.fast !== end || w.tick >= end || ally.fastBps > speed) return;
          ally.fastBps = Math.round(speed * (end - w.tick) / duration);
          w.later(1, decay);
        };
        w.later(1, decay);
      }
      return true;
    }
    if (p.id === 'P27' && p.companionKind === 'pet') {
      commandCompanion(c, p, distance2(origin, aim) > p.range ** 2 ? toward(origin, aim, p.range) : aim);
      const pet = companions(w, h, 'pet')[0]!;
      pet.damage = Math.round(frozenCalculation(h,'R','TibbersAADamage',undefined,rank));
      pet.damageType = 'magic';
      pet.hp = pet.maxHp = Math.round(frozenCalculation(h,'R','TibbersTotalHP',undefined,rank));
      const resist = Math.round(frozenCalculation(h, 'R', 'TibbersTotalResists', undefined, rank));
      pet.resists = { armor: resist, magicResist: resist };
      enrage(w, pet);
      open(w, h, 'R', pet.expires - w.tick);
      h.skills.R.recastReadyAt = w.tick + 2;
      return true;
    }
  },
  companion(w, pet) {
    if ((w.tick - pet.born!) % 20) return;
    const h = pet.owner,
      aura = Math.round(frozenCalculation(h,'R','TibbersAuraDamage'));
    for (const u of w.enemiesIn(h, pet.position, 200)) {
      if (u.type !== 'structure' && u.type !== 'ward' && canTargetCamp(w, pet, u)) w.damage(pet, u, aura, 'magic', 'effect');
    }
  },
};
