import { frozenCalculation } from '../frozen-numbers.js';
import type { SkillSlot, Vec2 } from '@arena/protocol';
import type { CastToken, DamageSpec, Hero, Unit } from '../entities.js';
import { distance2, segmentDistance2, toward } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import type { CastEffect } from './types.js';

export function placement(from: Vec2, aim: Vec2, range: number) {
  return distance2(from, aim) > range * range ? toward(from, aim, range) : { ...aim };
}
export function line(w: RiftWorld, h: Hero, from: Vec2, to: Vec2, width: number) {
  return w
    .enemiesIn(h, from, Math.ceil(Math.sqrt(distance2(from, to))) + width)
    .filter((u) => segmentDistance2(u.position, from, to) <= (width + u.radius) ** 2)
    .sort((a, b) => distance2(a.position, from) - distance2(b.position, from) || a.index - b.index);
}
export function slow(w: RiftWorld, u: Unit, ticks: number, bps: number) {
  u.slow = Math.max(u.slow, w.tick + ticks);
  u.slowBps = Math.max(u.slowBps, bps);
}
export function packet(amount: number): DamageSpec {
  return { type: 'magic', base: Math.round(amount), perRank: 0, abilityPowerBps: 0, attackDamageBps: 0 };
}
export function damage(h: Hero, slot: SkillSlot, formula: string): DamageSpec {
  return packet(frozenCalculation(h, slot, formula));
}
export function hit(w: RiftWorld, h: Hero, u: Unit, token: CastToken, formula: string, factor = 1) {
  if (!u.hp || !token.slot) return false;
  return w.skills.hit(h, u, damage(h, token.slot, formula), h.skills[token.slot].rank, token, factor);
}
export function first(c: CastEffect) {
  return c.token.slot && c.h.spec.kit[c.token.slot].primitives[0] === c.p;
}
export function ally(h: Hero, target: Unit | null) {
  return target?.type === 'hero' && target.side === h.side ? target : h;
}
