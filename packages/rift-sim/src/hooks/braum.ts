import { airborne } from '../displacement.js';
import { setMark, stackMark } from '../advanced.js';
import { canReceiveOnHit, passive, slow } from '../combat.js';
import type { Hero, Unit } from '../entities.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

function concuss(w: RiftWorld, braum: Hero, u: Unit, ally = false) {
  if (!canReceiveOnHit(u, w.tick) || (u.type !== 'hero' && u.type !== 'minion' && u.type !== 'monster')) return;
  if (ally && u.marks.concussive_blows?.sourceSeat !== braum.seatId) return;
  const damage = 16 + 10 * (braum.level - 1);
  if ((u.marks.concussive_immunity?.expiresTick ?? 0) > w.tick) {
    if (!ally) w.damage(braum, u, damage * 0.4, 'magic', 'effect');
    return;
  }
  const effect = braum.spec.kit.passive.effect;
  if (effect.kind !== 'primitive' || effect.primitive.id !== 'P22') return;
  const stun = 25 + (braum.level >= 7 ? 5 : 0) + (braum.level >= 13 ? 5 : 0);
  stackMark(w, braum, u, { ...effect.primitive, effect: { kind: 'stun', durationTicks: stun } }, 1, null);
  if (!u.marks.concussive_blows) {
    setMark(w, braum, u, 'concussive_immunity', 1, 1, braum.level >= 11 ? 80 : braum.level >= 6 ? 120 : 160);
    w.damage(braum, u, damage, 'magic', 'effect');
  }
}
export const braum: ChampionHooks = {
  init(w, h) {
    // Ally autos contribute only after Braum's first hit. Install observers on this world's four allies.
    for (const ally of w.teams[h.side]) {
      if (ally === h) continue;
      const original = ally.hooks;
      ally.hooks = {
        ...original,
        attack(world, attacker, target, released) {
          if (!original) passive(world, attacker, 'on_attack', target);
          original?.attack?.(world, attacker, target, released);
          concuss(world, h, target, true);
        },
      };
    }
  },
  attack(w, h, u) {
    concuss(w, h, u);
  },
  canCast(_w, h, slot, target) {
    return slot !== 'W' || (!!target && target.side === h.side);
  },
  hit(w, h, u, token) {
    if (token.slot === 'Q') {
      concuss(w, h, u);
      slow(w, u, 7000, 40);
    }
    if (token.slot === 'R' && !token.contacts?.has(u.index)) {
      (token.contacts ??= new Set()).add(u.index);
      // The fissure's first champion has the full knockup; the slow field never reapplies it.
      if (u.type === 'hero') {
        const first = !token.firstTarget;
        token.firstTarget ??= u;
        airborne(w, u, first ? 20 + 10 * (h.skills.R.rank - 1) : 12, h);
      }
    }
  },
};
