import { expect, it } from 'vitest';
import { spawnMinion } from '../src/battlefield.js';
import { basicAttack, estimate, mitigated } from '../src/combat.js';
import { baseAttackDamage } from '../src/entities.js';
import type { Structure } from '../src/entities.js';
import { statParityArena } from './fixtures.js';

it('applies armor penetration to turrets but not to inhibitors, and magic penetration to turrets', () => {
  const { w, h } = statParityArena('lux', 'darius');
  const turret = w.units.get('red-mid-inner') as Structure;
  const crystal = w.units.get('red-mid-crystal') as Structure;
  const nexus = w.units.get('red-nexus') as Structure;
  Object.assign(h.items, { armorPenBps: 3000, armorPen: 18, magicPenBps: 4000, magicPen: 15 });

  expect(mitigated(h, turret, 1000, 'physical', w.tick)).toBe(Math.floor(1000 * 100 / (100 + 60 * 0.7 - 18)));
  expect(mitigated(h, crystal, 1000, 'physical', w.tick)).toBe(Math.floor(1000 * 100 / 120));
  expect(mitigated(h, nexus, 1000, 'physical', w.tick)).toBe(Math.floor(1000 * 100 / 120));
  expect(mitigated(h, turret, 1000, 'magic', w.tick)).toBe(Math.floor(1000 * 100 / (100 + 60 * 0.6 - 15)));
  expect(mitigated(h, crystal, 1000, 'magic', w.tick)).toBe(1000);

  Object.assign(h.items, { armorPenBps: 3000, armorPen: 60 });
  expect(mitigated(h, turret, 1000, 'physical', w.tick)).toBe(1000);
});

it.each([
  [30, 200, 'magic'], [75, 100, 'physical'], [60, 100, 'physical'], [60, 101, 'magic'],
] as const)('adds both stats to structure attacks with %i bonus AD and %i AP (%s)', (bonus, ap, type) => {
  const { w, h } = statParityArena('lux', 'darius');
  const turret = w.units.get('red-mid-inner') as Structure;
  turret.prerequisites[0]!.hp = 0;
  spawnMinion(w, 'blue', 'mid', 'melee', turret.position);
  h.stats.attackDamage = baseAttackDamage(h) + bonus;
  h.stats.abilityPower = ap;
  h.items = { magicPen: 40, armorPen: 10 };
  const raw = h.stats.attackDamage + Math.floor(ap * 0.6);
  const expected = Math.floor(raw * 100 / (type === 'magic' ? 120 : 150));
  expect(estimate(w, h, 'AA', turret)).toBe(expected);
  const before = turret.hp;
  basicAttack(w, h, turret);
  expect(before - turret.hp).toBe(expected);
});
