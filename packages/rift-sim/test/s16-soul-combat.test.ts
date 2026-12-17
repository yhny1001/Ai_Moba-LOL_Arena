import { ELEMENTAL_ZONES } from '@arena/protocol';
import { expect, it } from 'vitest';
import { controlDuration, estimate, hastedCooldownTicks, heal, shield, updateHero } from '../src/combat.js';
import { baseAttackDamage, baseHealthAtLevel } from '../src/entities.js';
import { statParityArena } from './fixtures.js';

it('deals adaptive infernal damage to the primary target and enemies through 250 units, once every 60 ticks', () => {
  const { w, h, e, other } = statParityArena('orianna', 'ashe');
  const outside = w.heroes.R3;
  w.place(other, { x: e.position.x + 250, y: e.position.y });
  w.place(outside, { x: e.position.x + 251, y: e.position.y });
  for (const victim of [e, other, outside]) { victim.hp = victim.maxHp = 2000; victim.stats.magicResist = 100; }
  h.stats.attackDamage = baseAttackDamage(h) + 20; h.stats.abilityPower = 100; h.maxHp = baseHealthAtLevel(h) + 400;
  w.tick = 100;
  const ordinary = estimate(w, h, 'AA', e);
  w.soul.blue = 'infernal';
  expect(estimate(w, h, 'AA', e)).toBe(ordinary + 64);
  w.damage(h, e, 1, 'true', 'attack');
  expect([e.hp, other.hp, outside.hp]).toEqual([1935, 1936, 2000]);
  w.tick = 159; w.damage(h, e, 1, 'true', 'spell'); expect(other.hp).toBe(1936);
  w.tick = 160; w.damage(h, e, 1, 'true', 'proc'); expect(other.hp).toBe(1936);
  w.damage(h, e, 1, 'true', 'spell'); expect(other.hp).toBe(1872);
});

it.each([
  [1, 125, 0, 0, 0, 25, 4500],
  [6, 550, 12.5, 8.5, 16, 32, 3549],
  [18, 125, 0, 6000, 0, 50, 9900],
] as const)('chains level %i hextech damage and slow to three additional enemies', (level, range, ad, ap, hp, damage, slow) => {
  const { w, h, e } = statParityArena('orianna', 'ashe');
  for (const [i, target] of w.teams.red.entries()) {
    w.place(target, { x: 8000 + i * 100, y: 8000 }); target.hp = 500;
  }
  h.level = level; h.stats.attackRange = range; h.stats.attackDamage = baseAttackDamage(h) + ad;
  h.stats.abilityPower = ap; h.maxHp = baseHealthAtLevel(h) + hp;
  w.tick = 200;
  const ordinary = estimate(w, h, 'AA', e);
  w.soul.blue = 'hextech';
  expect(estimate(w, h, 'AA', e)).toBe(ordinary + damage);
  w.damage(h, e, 1, 'true', 'attack');
  expect(w.teams.red.map(u => u.hp)).toEqual([499 - damage, 500 - damage, 500 - damage, 500 - damage, 500]);
  expect(w.teams.red.slice(0, 4).map(u => [u.slowBps, u.slow])).toEqual(Array(4).fill([slow, 240]));
  w.tick = 250; expect(estimate(w, h, 'AA', e)).toBe(ordinary);
  w.tick = 359;
  w.damage(h, e, 1, 'true', 'spell'); expect(e.hp).toBe(498 - damage);
  w.tick = 360; w.damage(h, e, 1, 'true', 'spell'); expect(e.hp).toBe(497 - 2 * damage);
});

it('includes a hextech secondary at 400 units and excludes one at 401', () => {
  const { w, h, e, other } = statParityArena('orianna', 'ashe');
  w.place(other, { x: e.position.x + 400, y: e.position.y });
  const outside = w.heroes.R3;
  w.place(outside, { x: e.position.x + 401, y: e.position.y });
  other.hp = outside.hp = 500;
  w.soul.blue = 'hextech'; w.damage(h, e, 1, 'true', 'spell');
  expect([other.hp, outside.hp]).toEqual([475, 500]);
});

it('requires health strictly below half for chemtech and preserves incoming true damage', () => {
  const { w, h, e } = statParityArena('orianna', 'ashe');
  w.soul.red = w.soul.blue = 'chemtech'; h.maxHp = e.maxHp = 2000;
  h.hp = e.hp = 1000; e.stats.armor = 0;
  w.damage(h, e, 100, 'physical', 'spell'); expect(e.hp).toBe(900);
  h.hp = 999; w.damage(h, e, 100, 'physical', 'spell'); expect(e.hp).toBe(802);
  w.damage(h, e, 137, 'true', 'spell'); expect(e.hp).toBe(648);
  h.hp = 1000; e.hp = 999;
  w.damage(h, e, 137, 'physical', 'spell'); expect(e.hp).toBe(880);
  e.hp = 1000; h.hp = 999;
  w.damage(h, e, 137, 'physical', 'spell'); expect(e.hp).toBe(846);
});

it('refreshes the independent mountain shield after exactly 100 ticks out of combat', () => {
  const { w, h, e } = statParityArena('orianna', 'ashe');
  h.stats.attackDamage = baseAttackDamage(h) + 50; h.stats.abilityPower = 100; h.maxHp = baseHealthAtLevel(h) + 100;
  w.soul.blue = 'mountain'; w.tick = 1; w.damage(e, h, 1, 'true');
  w.tick = 100; updateHero(w, h); expect(h.shield).toBe(0);
  w.tick = 101; updateHero(w, h); expect(h.shield).toBe(254);
  shield(w, h, h, 50, 5); w.damage(e, h, 60, 'true'); expect(h.shield).toBe(244);
  w.tick = 106; updateHero(w, h); expect(h.shield).toBe(244);
  w.tick = 201; updateHero(w, h); expect(h.shield).toBe(254);
  w.damage(e, h, 100000, 'true'); expect(h.mountainSoulShield).toBe(0);
});

it.each(['champion', 'monster'] as const)('restores the exact ocean totals over 80 ticks against a %s', target => {
  const first = statParityArena('orianna', 'ashe'), baseline = statParityArena('orianna', 'ashe');
  for (const [i, { w, h, e }] of [first, baseline].entries()) {
    h.maxHp = baseHealthAtLevel(h) + 400; h.hp = 10; h.maxMana = 1200; h.mana = 1;
    h.stats.attackDamage = baseAttackDamage(h) + 100; h.stats.abilityPower = 100;
    w.tick = 1; if (!i) w.soul.blue = 'ocean';
    const u = target === 'champion' ? e : w.monsters.find(m => m.kind === 'scuttle')!;
    u.hp = u.maxHp; w.damage(h, u, 5, 'true', 'attack');
    for (w.tick = 2; w.tick <= 81; w.tick++) updateHero(w, h);
  }
  expect(first.h.hp - baseline.h.hp).toBe(target === 'champion' ? 218 : 65);
  expect(first.h.mana - baseline.h.mana).toBe(target === 'champion' ? 142 : 43);
});

it.each([
  [0, 0, 0, 100, 220, 150],
  [100, 0, 0, 122, 236, 175],
  [0, 100, 0, 113, 233, 165],
  [0, 0, 100, 102, 233, 157],
] as const)('applies individual soul ratios for bonus AD %i, AP %i and bonus HP %i', (ad, ap, hp, fire, mountain, ocean) => {
  const { w, h, e } = statParityArena('orianna', 'ashe');
  h.stats.attackDamage = baseAttackDamage(h) + ad; h.stats.abilityPower = ap; h.maxHp = baseHealthAtLevel(h) + hp;
  e.stats.armor = e.stats.magicResist = 0; e.hp = e.maxHp = 2000;
  w.tick = 100; w.soul.blue = 'infernal';
  w.damage(h, e, 1, 'true', 'attack'); expect(e.hp).toBe(1999 - fire);
  w.tick = 200; w.soul.blue = 'mountain'; updateHero(w, h); expect(h.mountainSoulShield).toBe(mountain);
  w.soul.blue = 'ocean'; w.damage(h, e, 1, 'true', 'attack'); expect(h.oceanSoulHp).toBe(ocean);
});

it('combines permanent hextech haste and chemtech tenacity and shield/heal power', () => {
  const { w, h } = statParityArena('orianna', 'ashe');
  h.dragonBuffs.chemtech = 2; h.dragonBuffs.hextech = 2;
  expect(hastedCooldownTicks(w, h, 'Q', 110, w.tick)).toBe(100);
  expect(controlDuration(h, 100)).toBe(88);
  h.hp = 1; heal(w, h, h, 100); shield(w, h, h, 100, 100);
  expect([h.hp, h.shield]).toEqual([113,112]);
});

it('applies regional haste and chemtech power only inside the active terrain', () => {
  const { w, h } = statParityArena('orianna', 'ashe');
  const hex = ELEMENTAL_ZONES.hextech[0]!;
  w.nav.transform('hextech'); h.dragonBuffs.hextech = 2;
  w.place(h, hex.center); expect(hastedCooldownTicks(w, h, 'R', 122, 0)).toBe(100);
  w.place(h, { x: hex.center.x + hex.radius + 1, y: hex.center.y });
  expect(hastedCooldownTicks(w, h, 'R', 122, 0)).toBe(111);
  w.nav.transform('chemtech'); h.dragonBuffs.chemtech = 1;
  const polygon = ELEMENTAL_ZONES.chemtech[0]!.polygon;
  const center = polygon.reduce((a,p) => ({ x: a.x + p.x, y: a.y + p.y }), { x: 0, y: 0 });
  w.place(h, { x: Math.round(center.x / polygon.length), y: Math.round(center.y / polygon.length) });
  expect(controlDuration(h, 100)).toBe(84);
  h.hp = 1; heal(w, h, h, 100); shield(w, h, h, 100, 40);
  expect([h.hp, h.shield]).toEqual([117,116]);
  w.place(h, { x: 8000, y: 8000 }); expect(controlDuration(h, 100)).toBe(94);
});

it('restores 0.4 percent of missing health per ocean stack each second', () => {
  const stacked = statParityArena('orianna', 'ashe'), control = statParityArena('orianna', 'ashe');
  stacked.h.dragonBuffs.ocean = 2;
  for (const {w,h} of [stacked,control]) { h.hp = 100; h.maxHp = 1100; w.tick = 20; updateHero(w, h); }
  expect(stacked.h.hp - control.h.hp).toBe(8);
});

it('triggers ocean on periodic and proc damage, pays the fourth installment before a new proc, and applies Grievous Wounds', () => {
  const {w, h, e} = statParityArena('orianna', 'ashe');
  w.soul.blue = 'ocean'; w.tick = 7;
  h.stats.abilityPower = 0; h.stats.attackDamage = baseAttackDamage(h);
  h.maxHp = baseHealthAtLevel(h); h.hp = 10; h.grievous = 200; h.mana = 0; h.maxMana = 1000;
  shield(w, e, e, 10, 100);
  w.damage(h, e, 10, 'true', 'effect'); expect(h.oceanSoulReady).toBe(0);
  w.damage(h, e, 1, 'true', 'deferred'); expect(h.oceanSoulReady).toBe(0);
  w.damage(h, e, 1, 'true', 'effect'); expect(h.oceanSoulReady).toBe(87);
  for (const tick of [27,47,67]) {
    w.tick = tick; updateHero(w, h);
    w.damage(h, e, 1, 'true', 'proc'); expect(h.oceanSoulStart).toBe(7);
  }
  expect([h.hp, h.mana]).toEqual([77,101]);
  w.tick = 87; w.damage(h, e, 1, 'true', 'proc'); updateHero(w, h);
  expect([h.hp, h.mana, h.oceanSoulReady]).toEqual([100,135,167]);
  w.tick = 107; updateHero(w, h);
  expect([h.hp, h.mana]).toEqual([122,168]);
});

it.each(['infernal', 'hextech', 'ocean'] as const)('reserves the newly acquired %s soul for a subsequent hit', element => {
  const { w, h, e } = statParityArena('orianna', 'ashe');
  const dragon = w.monsters.find(m => m.kind === 'elemental_dragon')!;
  w.tick = 24000; w.dragons.blue = 3; w.riftElement = dragon.element = element;
  dragon.hp = 1; w.place(h, dragon.position); w.place(e, dragon.position);
  const hp = e.hp;
  w.damage(h, dragon, 10, 'true', 'attack');
  expect(w.soul.blue).toBe(element);
  expect([h.infernalSoulReady, h.hextechSoulReady, h.oceanSoulReady, e.hp]).toEqual([0, 0, 0, hp]);
  w.damage(h, e, 1, 'true', 'attack');
  expect([h.infernalSoulReady, h.hextechSoulReady, h.oceanSoulReady]).toEqual([
    element === 'infernal' ? 24060 : 0, element === 'hextech' ? 24160 : 0, element === 'ocean' ? 24080 : 0,
  ]);
});

it.each(['jhin', 'graves'])('restores spell mana according to the separate %s mana pool without reloading ammunition', champion => {
  const {w,h,e} = statParityArena(champion, 'ashe');
  w.soul.blue = 'ocean'; w.tick = 7; h.stats.mana = 1200;
  const ammo = h.mana;
  w.spellManaSpent[h.index] = 500;
  w.damage(h, e, 1, 'true', 'effect');
  for (const tick of [27,47,67,87]) { w.tick = tick; updateHero(w,h); }
  expect([h.mana, w.spellManaSpent[h.index]]).toEqual([ammo, 358]);
});
