import { stackMark, setMark } from '../advanced.js';
import { canReceiveOnHit } from '../combat.js';
import type { Hero, Unit } from '../entities.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

function mark(w: RiftWorld, h: Hero, u: Unit) {
  const effect = h.spec.kit.passive.effect;
  if (!canReceiveOnHit(u, w.tick) || u.side === h.side || u.type === 'structure' || effect.kind !== 'primitive' || effect.primitive.id !== 'P22') return;
  const p = effect.primitive,
    proc = (u.marks[p.markId]?.stacks ?? 0) === p.maxStacks - 1;
  const durationTicks = (u.marks.recent_storm?.expiresTick ?? 0) > w.tick ? 10 : 25;
  stackMark(w, h, u, { ...p, effect: { kind: 'stun', durationTicks } }, 1, null);
  if (proc) {
    h.mana = Math.min(h.maxMana, h.mana + 25);
    setMark(w, h, u, 'recent_storm', 1, 1, 120);
  }
}
export const kennen: ChampionHooks = {
  hit: (w, h, u) => mark(w, h, u),
  attackImpact(w, h, u) {
    if (!h.skills.W.rank) return;
    h.counter = (h.counter + 1) % 5;
    if (h.counter !== 0 || !canReceiveOnHit(u, w.tick)) return;
    const rank = h.skills.W.rank,
      bonusAD = h.items.attackDamage ?? 0;
    w.damage(h, u, 35 + 10 * (rank - 1) + h.stats.abilityPower * 0.35 + bonusAD * (0.8 + (rank - 1) * 0.1), 'magic', 'effect');
    mark(w, h, u);
  },
};
