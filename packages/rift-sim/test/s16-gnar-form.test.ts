import { expect, it } from 'vitest';
import { advance, lolArena } from './fixtures.js';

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
