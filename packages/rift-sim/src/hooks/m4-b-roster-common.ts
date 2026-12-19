import type { SkillSlot, Vec2 } from '@arena/protocol';
import { setMark } from '../advanced.js';
import type { Hero, Unit } from '../entities.js';
import { refresh, skillPower } from '../entities.js';
import { distance2 } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import { frozenDamage, frozenValue } from '../frozen-numbers.js';

export { frozenValue as numberAt };
export function ticksAt(h: Hero, slot: SkillSlot | 'P', key: string) {
  return Math.round(20 * frozenValue(h, slot, key));
}
export function powerAt(h: Hero, slot: SkillSlot, formula: string, target?: Unit) {
  return skillPower(h, frozenDamage(h, slot, formula), h.skills[slot].rank, target);
}
export function raw(h: Hero, slot: SkillSlot, u?: Unit) {
  for (const p of h.spec.kit[slot].primitives) {
    if ('damage' in p && p.damage) {
      const power = skillPower(h, p.damage, h.skills[slot].rank, u);
      if (power > 0) return power;
    }
    if ('onHitDamage' in p && p.onHitDamage) return skillPower(h, p.onHitDamage, h.skills[slot].rank, u);
  }
  return 0;
}
export function nearest(w: RiftWorld, h: Hero, point: Vec2, radius: number, heroesOnly = false) {
  return w
    .enemiesIn(h, point, radius)
    .filter((u) => u.hp && (!heroesOnly || u.type === 'hero'))
    .sort((a, b) => distance2(a.position, point) - distance2(b.position, point) || a.index - b.index)[0];
}
export function open(w: RiftWorld, h: Hero, slot: SkillSlot, ticks: number, stage = 1) {
  const state = h.skills[slot],
    until = w.tick + ticks;
  state.stage = stage;
  state.recastUntil = until;
  w.later(ticks, () => {
    if (state.recastUntil === until) {
      state.stage = 0;
      delete state.recastUntil;
      delete state.recastReadyAt;
    }
  });
}
export function close(h: Hero, slot: SkillSlot) {
  h.skills[slot].stage = 0;
  delete h.skills[slot].recastUntil;
  delete h.skills[slot].recastReadyAt;
}
export function statDrain(
  w: RiftWorld,
  h: Hero,
  u: Hero,
  stat: 'attackDamage' | 'armor' | 'magicResist',
  amount: number,
  ticks: number
) {
  setMark(w, h, u, 'stat_drain_' + stat + '_' + h.seatId, 1, 1, ticks, Math.round(amount), (current) => {
    if (current) refresh(u, w.tick);
  });
  refresh(u, w.tick);
}
