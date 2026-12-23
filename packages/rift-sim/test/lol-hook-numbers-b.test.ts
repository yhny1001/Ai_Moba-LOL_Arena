import { expect, it } from 'vitest';
import { basicAttack, mitigated } from '../src/combat.js';
import { cast, duel, place, step } from './lol-world-fixture.js';

it.each([1, 3, 5])('Kalista Rend rank %i counts the first spear once and each subsequent spear once', (rank) => {
  const { w, h, e } = duel('kalista', 'ezreal', 'unsealed_spellbook');
  h.skills.E.rank = rank;
  h.stats.attackDamage = 200;
  h.stats.abilityPower = 100;
  for (let i = 0; i < 3; i++) basicAttack(w, h, e);
  expect(e.marks.rend_B1?.stacks).toBe(3);
  const before = e.hp;
  const first = [5, 15, 25, 35, 45][rank - 1]! + 0.7 * 200 + 0.65 * 100;
  const extra = [7, 14, 21, 28, 35][rank - 1]! + [0.2, 0.275, 0.35, 0.425, 0.5][rank - 1]! * 200 + 0.5 * 100;
  cast(w, h, 'E');
  expect(before - e.hp).toBe(mitigated(h, e, first + 2 * extra, 'physical', w.tick));
  expect(e.marks.rend_B1).toBeUndefined();
});

it('Rengar Savagery replaces the attack damage component once and preserves the ordinary attack', () => {
  const { w, h, e } = duel('rengar', 'ezreal', 'unsealed_spellbook');
  h.skills.Q.rank = 3;
  h.stats.attackDamage = 200;
  e.stats.armor = 0;
  const before = e.hp;
  cast(w, h, 'Q');
  basicAttack(w, h, e);
  expect(before - e.hp).toBe(90 + 1.05 * 200);
});

it('Tahm Devour uses the rank and AP at expulsion for the allied shield', () => {
  const { w, h } = duel('tahm_kench', 'ezreal', 'unsealed_spellbook');
  const ally = w.heroes.B2;
  place(w, ally, 7700);
  h.skills.R.rank = 2;
  h.stats.abilityPower = 100;
  cast(w, h, 'R', ally);
  step(w, 20);
  cast(w, h, 'R', undefined, h.position);
  expect(ally.shield).toBe(800 + 100);
});

it('Rammus Tremors slows again without repeating its initial damage', () => {
  const { w, h, e } = duel('rammus', 'ezreal', 'unsealed_spellbook');
  h.skills.R.rank = 2;
  h.stats.abilityPower = 100;
  const before = e.hp;
  cast(w, h, 'R', undefined, e.position);
  step(w, 15);
  const afterImpact = e.hp;
  expect(before - afterImpact).toBeGreaterThan(0);
  step(w, 52);
  expect(e.hp).toBeGreaterThanOrEqual(afterImpact);
  expect(e.slow).toBeGreaterThan(w.tick);
});

it('the Oathsworn completes Kalista’s percent-health mark once per target cooldown', () => {
  const { w, h, e } = duel('kalista', 'ezreal', 'unsealed_spellbook');
  const oath = w.heroes.B5;
  h.skills.W.rank = 3;
  e.stats.magicResist = e.stats.armor = 0;
  const hp = e.hp;
  basicAttack(w, h, e);
  const afterKalista = e.hp;
  basicAttack(w, oath, e);
  expect(hp - afterKalista).toBe(h.stats.attackDamage);
  expect(afterKalista - e.hp).toBe(oath.stats.attackDamage + Math.floor(e.maxHp * 0.14));
  const afterProc = e.hp;
  basicAttack(w, h, e);
  basicAttack(w, oath, e);
  expect(afterProc - e.hp).toBe(h.stats.attackDamage + oath.stats.attackDamage);
});

it('Olaf Tough It Out uses missing health until the shield reaches its 30% health cap', () => {
  const { w, h } = duel('olaf', 'ezreal', 'unsealed_spellbook');
  h.skills.W.rank = 3;
  const max = h.maxHp;
  for (const health of [max, Math.round(max * 0.6), Math.round(max * 0.1)]) {
    h.hp = health;
    h.skills.W.cooldownTicks = 0;
    cast(w, h, 'W');
    expect(h.shield).toBe(Math.round(70 + 0.175 * Math.min(max - health, 0.7 * max)));
  }
});

it('Trundle Chomp rank three inflicts its full empowered attack total exactly once', () => {
  const { w, h, e } = duel('trundle', 'ezreal', 'unsealed_spellbook');
  h.skills.Q.rank = 3;
  h.stats.attackDamage = 200;
  e.stats.armor = 0;
  const before = e.hp;
  cast(w, h, 'Q');
  basicAttack(w, h, e);
  expect(before - e.hp).toBe(50 + 1.35 * 200);
});

it('spends one empowered Bola while normal cooldowns continue independently', () => {
  const {w,h,e} = duel('rengar','ezreal','unsealed_spellbook');
  expect(h.spec.kit.Q.cooldownTicksByRank).toEqual([120,110,100,90,80]);
  expect(h.spec.kit.W.cooldownTicksByRank).toEqual([320,290,260,230,200]);
  expect(h.spec.kit.E.cooldownTicksByRank).toEqual([200,200,200,200,200]);
  h.mana = h.counter = 2;
  cast(w,h,'E',e);
  const normalReady = w.tick + h.skills.E.cooldownTicks;
  step(w,10);
  expect(w.skills.cast(h,{slot:'E',targetUnitId:e.id})).toBe(false);
  cast(w,h,'W');
  expect(h.counter).toBe(4);
  expect(h.skills.E.cooldownTicks).toBe(0);
  const roarReady = w.tick + 320;
  step(w,5);
  cast(w,h,'E',e);
  expect(h.counter).toBe(0);
  expect(h.skills.E.cooldownTicks).toBe(normalReady-w.tick);
  expect(h.skills.W.cooldownTicks).toBe(roarReady-w.tick);
  expect(e.rooted).toBeLessThanOrEqual(w.tick);
  step(w,8);
  expect(e.rooted).toBeGreaterThan(w.tick);
  expect(h.bill.skillHitRateBySlot.E).toEqual({attempts:2,hits:2});
});
