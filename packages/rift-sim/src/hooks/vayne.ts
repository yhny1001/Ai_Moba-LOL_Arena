import { advanced, stackMark } from '../advanced.js';
import { canReceiveOnHit } from '../combat.js';
import type { Hero, Unit } from '../entities.js';
import { skillPower } from '../entities.js';
import { distance2 } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';
function clearSilver(h: Hero) {
  if (h.lastMarked) delete h.lastMarked.marks.silver_bolts;
  h.lastMarked = null;
}
function silver(w: RiftWorld, h: Hero, u: Unit) {
  const rank = h.skills.W.rank, p = h.spec.kit.W.primitives[0]!;
  if (!rank || !u.hp || p.id !== 'P22' || p.effect.kind !== 'damage') return;
  if (h.lastMarked !== u) clearSilver(h);
  h.lastMarked = u;
  const floor = 40 + 15 * (rank - 1), raw = Math.max(floor, skillPower(h, p.effect.damage, rank, u));
  const value = u.type === 'monster' ? Math.min(raw, 140 + 15 * (rank - 1)) : raw;
  stackMark(w, h, u, { ...p, effect: { kind: 'damage', damage: { type: 'true', base: value, perRank: 0, attackDamageBps: 0, abilityPowerBps: 0 } } }, rank, null);
}
export const vayne: ChampionHooks = {
  attack: silver,
  attackImpact(w, h, u) { if (!canReceiveOnHit(u, w.tick)) clearSilver(h); },
  canCast(_w, h, slot, u) { return slot !== 'W' && (slot !== 'E' || !!u && u.side !== h.side); },
  hit(w, h, u, token) { if (token.slot === 'E') silver(w, h, u); },
  cast(w, h, slot) { if (slot === 'Q' && h.form) { h.stealth = w.tick + 20; h.skills.Q.cooldownTicks = Math.round(h.skills.Q.cooldownTicks * (0.8 - 0.1 * h.skills.R.rank)); } },
  stats(h) { if (h.form) h.stats.attackDamage += 20 + 15 * h.skills.R.rank; },
  moveSpeed(w, h, dx, dy) {
    const enemies = w.teams[h.side === 'red' ? 'blue' : 'red'];
    return enemies.some(u => u.hp && w.fog.seesHero(h.side, u) && distance2(u.position, h.position) <= 2000 ** 2 &&
      (u.position.x - h.position.x) * dx + (u.position.y - h.position.y) * dy > 0) ? (h.form ? 90 : 30) : 0;
  },
  primitive(c) {
    const { p, rank, aim } = c;
    if (p.id === 'P28') { advanced({ ...c, p: { ...p, durationTicks: 120 + 40 * rank } }, aim); return true; }
  },
};
