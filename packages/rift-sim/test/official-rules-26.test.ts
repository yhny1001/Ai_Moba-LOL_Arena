import { expect, it } from 'vitest';
import { spawnMinion } from '../src/battlefield.js';
import type { Structure } from '../src/entities.js';
import { statParityArena } from './fixtures.js';

const exposed = (s: Structure) => { for (const p of s.prerequisites) p.hp = 0; return s; };

it('scales minion damage on every structure, keeps champion damage on inhibitors and limits Reinforced Armor to turrets', () => {
  const { w, h } = statParityArena('lux', 'zed');
  w.tick = 30000;
  const outer = w.units.get('red-mid-outer') as Structure;
  outer.hp = 0;
  const inner = exposed(w.units.get('red-mid-inner') as Structure);
  const crystal = exposed(w.units.get('red-mid-crystal') as Structure);
  w.place(h, { x: crystal.position.x - 400, y: crystal.position.y });
  // Champion damage reaches the inhibitor in full: no 85% multiplier and no backdoor reduction without minions.
  expect(w.damage(h, crystal, 100, 'physical')).toBe(Math.floor(100 * 100 / 120));
  const at = (s: Structure) => ({ x: s.position.x - 150, y: s.position.y });
  const melee = spawnMinion(w, 'blue', 'mid', 'melee', at(inner));
  const siege = spawnMinion(w, 'blue', 'mid', 'siege', at(inner));
  expect([w.damage(melee, inner, 100, 'physical'), w.damage(siege, inner, 100, 'physical')])
    .toEqual([Math.floor(60 * 100 / 160), Math.floor(84 * 100 / 160)]);
  const crystalMelee = spawnMinion(w, 'blue', 'mid', 'melee', at(crystal));
  const crystalSuper = spawnMinion(w, 'blue', 'mid', 'super', at(crystal));
  expect([w.damage(crystalMelee, crystal, 100, 'physical'), w.damage(crystalSuper, crystal, 100, 'physical')])
    .toEqual([Math.floor(60 * 100 / 120), Math.floor(12.5 * 100 / 120)]);
  expect(siege.siegeMultiplier).toBe(1);
});

it('gives super minions -30 magic resistance and other minions none', () => {
  const { w, h } = statParityArena('lux', 'zed');
  const melee = spawnMinion(w, 'red', 'mid', 'melee', { x: h.position.x + 100, y: h.position.y });
  const superMinion = spawnMinion(w, 'red', 'mid', 'super', { x: h.position.x + 120, y: h.position.y });
  expect(w.damage(h, melee, 100, 'magic')).toBe(100);
  expect(w.damage(h, superMinion, 100, 'magic')).toBe(Math.floor(100 * (2 - 100 / 130)));
});

it('applies Hand of Baron per minion type within 1450 units of the buffed champion', () => {
  const { w, h, e } = statParityArena('lux', 'zed');
  w.tick = 24000;
  h.baronBuff = w.tick + 3600;
  const near = { x: h.position.x + 300, y: h.position.y };
  const melee = spawnMinion(w, 'blue', 'mid', 'melee', near);
  const caster = spawnMinion(w, 'blue', 'mid', 'ranged', near);
  const siege = spawnMinion(w, 'blue', 'mid', 'siege', near);
  const far = spawnMinion(w, 'blue', 'mid', 'melee', { x: h.position.x + 1600, y: h.position.y });
  const enemy = spawnMinion(w, 'red', 'mid', 'melee', { x: near.x + 100, y: near.y });
  for (const m of [melee, caster, siege, far]) m.hp = m.maxHp = 5000;
  // 20:00 grants 50% reduction against champions; melee minions also shrug off 85% of minion damage.
  expect([melee, caster, siege, far].map(m => w.damage(e, m, 100, 'true'))).toEqual([50, 50, 100, 100]);
  expect([melee, caster, siege, far].map(m => w.damage(enemy, m, 100, 'true'))).toEqual([15, 100, 100, 100]);
  w.tick = 24000 + 10 * 1200;
  h.baronBuff = w.tick + 3600;
  expect(w.damage(e, melee, 100, 'true')).toBe(40);
  w.tick = 24000 + 30 * 1200;
  h.baronBuff = w.tick + 3600;
  expect(w.damage(e, melee, 100, 'true')).toBe(30);
});

it('lets elemental drakes resist teams holding Dragon Slayer stacks, capped at four stacks', () => {
  const { w, h } = statParityArena('lux', 'zed');
  const dragon = w.monsters.find(m => m.kind === 'elemental_dragon')!;
  dragon.hp = dragon.maxHp = 10000;
  expect(w.damage(h, dragon, 1000, 'true')).toBe(1000);
  w.dragons.blue = 1;
  expect(w.damage(h, dragon, 1000, 'true')).toBe(850);
  w.dragons.blue = 6;
  expect(w.damage(h, dragon, 1000, 'true')).toBe(400);
});
