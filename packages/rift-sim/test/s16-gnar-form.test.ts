import { expect, it } from 'vitest';
import { basicAttack } from '../src/combat.js';
import { refresh } from '../src/entities.js';
import { advance, lolArena } from './fixtures.js';

it('gives Mini Gnar ranged 400-500 attack range, passive move speed, Q slow, Hyper haste, Hop AS, and switches to 175-range Mega Gnar with titan_aura gear', () => {
  const { w, h, e } = lolArena('gnar', 'darius');
  h.level = 1;
  refresh(h, w.tick);
  expect(h.stats.attackRange).toBe(400);
  const lv1Ms = h.stats.moveSpeed;

  h.level = 18;
  refresh(h, w.tick);
  expect(h.stats.attackRange).toBe(500);
  expect(h.stats.moveSpeed).toBeGreaterThan(lv1Ms);

  // Mini Q applies slow on hit.
  w.place(h, { x: 8000, y: 8000 });
  w.place(e, { x: 8420, y: 8000 });
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
  advance(w, 12);
  expect(e.slow).toBeGreaterThan(w.tick);

  // Mini W 3-stack Hyper grants movement speed haste.
  h.skills.W.rank = 1;
  h.skills.R.rank = 1;
  h.fast = 0;
  h.fastBps = 0;
  basicAttack(w, h, e);
  basicAttack(w, h, e);
  basicAttack(w, h, e);
  expect(h.fast).toBeGreaterThan(w.tick);
  expect(h.fastBps).toBeGreaterThan(0);

  // Mini E grants temporary attack speed steroid and expires cleanly.
  const baseAs = h.stats.attacksPerThousandTicks;
  h.skills.E.rank = 1;
  expect(w.skills.cast(h, { slot: 'E', targetPos: { x: 8100, y: 8000 } })).toBe(true);
  expect(h.stats.attacksPerThousandTicks).toBeGreaterThan(baseAs);
  advance(w, 125);
  expect(h.stats.attacksPerThousandTicks).toBe(baseAs);

  // Mega Gnar drops to 175 melee range, expands Crunch to 675 range, and emits titan_aura gear.
  h.mana = h.maxMana;
  advance(w, 1);
  expect(h.stats.attackRange).toBe(500);
  expect(w.observation(h.seatId).myHeroSpec.E.castRangeByRank?.[0]).toBe(675);
  expect(w.skills.cast(h, { slot: 'W', targetPos: e.position })).toBe(true);
  expect(h.form?.p.formId).toBe('mega_gnar');
  expect(h.form?.p.transformGear?.id).toBe('titan_aura');
  expect(h.stats.attackRange).toBe(175);
  expect(h.stats.moveSpeed).toBe(lv1Ms);

  // Reverting to Mini Gnar restores ranged attack range and passive move speed.
  advance(w, 300);
  expect(h.form).toBeNull();
  expect(h.stats.attackRange).toBe(500);
  expect(h.stats.moveSpeed).toBeGreaterThan(lv1Ms);
});

it('switches from Hyper to Wallop on full rage and restores the on-hit passive after Mega Gnar', () => {
  const { w, h, e } = lolArena('gnar','lux');
  expect(w.skills.cast(h,{slot:'W',targetPos:e.position})).toBe(false);
  expect(w.skills.cast(h,{slot:'R',targetUnitId:e.id})).toBe(false);
  h.mana = h.maxMana;
  advance(w,1);
  expect(w.observation(h.seatId).myHeroSpec.W.targeting).toBe('direction');
  expect(w.skills.cast(h,{slot:'W',targetPos:e.position})).toBe(true);
  expect(h.form?.p.formId).toBe('mega_gnar');
  expect(h.attackMarks).toBeUndefined();
  const before = e.hp;
  advance(w,12);
  expect(e.hp).toBeLessThan(before);
  expect(e.stunned).toBeGreaterThan(w.tick);
  advance(w,288);
  expect(h.form).toBeNull();
  expect(h.mana).toBe(0);
  expect(h.attackMarks?.[0]?.primitive.markId).toBe('hyper');
  expect(w.observation(h.seatId).myHeroSpec.W.targeting).toBe('unit');
});

it('automatically transforms four seconds after filling the rage bar', () => {
  const { w,h } = lolArena('gnar','lux');
  h.mana = h.maxMana;
  advance(w,80);
  expect(h.form).toBeNull();
  advance(w,1);
  expect(h.form?.p.formId).toBe('mega_gnar');
});

it('uses full rage for an aimed shockwave that throws every nearby enemy in the same direction', () => {
  const {w,h,e,other} = lolArena('gnar','lux');
  w.place(h,{x:8000,y:8000});
  w.place(e,{x:7750,y:8000});
  w.place(other,{x:8250,y:8000});
  const outside = w.heroes.R3;
  w.place(outside,{x:8520,y:8000});
  h.mana = h.maxMana;
  advance(w,1);
  const aim = {x:8000,y:8400};
  expect(h.form).toBeNull();
  expect(w.skills.cast(h,{slot:'R',targetPos:aim})).toBe(true);
  expect(h.form?.p.formId).toBe('mega_gnar');
  const before = [e.hp,other.hp,outside.hp];
  advance(w,5);
  expect(e.hp).toBeLessThan(before[0]!);
  expect(other.hp).toBeLessThan(before[1]!);
  expect(outside.hp).toBe(before[2]);
  expect(e.forcedMove?.end).toEqual({x:7750,y:8500});
  expect(other.forcedMove?.end).toEqual({x:8250,y:8500});
  const afterImpact = [e.hp,other.hp];
  w.nav.addWall({x:7650,y:8200},{x:7850,y:8200},60);
  advance(w,8);
  expect(e.hp).toBeLessThan(afterImpact[0]!);
  expect(e.stunned).toBeGreaterThan(w.tick);
  expect(e.slow).toBeLessThanOrEqual(w.tick);
  expect(other.hp).toBe(afterImpact[1]);
  expect(other.slow).toBeGreaterThan(w.tick);
  expect(h.bill.skillHitRateBySlot.R).toEqual({attempts:1,hits:1});
});
