import { expect, it } from 'vitest';
import { basicAttack } from '../src/combat.js';
import { activeKit } from '../src/entities.js';
import { frozenCalculation } from '../src/frozen-numbers.js';
import { advance, statParityArena } from './fixtures.js';

it('exchanges the three skills with independent running cooldowns and keeps the public kit in sync', () => {
  const { w, h } = statParityArena('nidalee', 'lux');
  h.skills.Q.cooldownTicks = 110;
  expect(w.skills.cast(h, { slot: 'R' })).toBe(true);
  expect(w.tickContext(h.seatId).myHeroSpec.Q.primitives[0]!.id).toBe('P29');
  expect([h.skills.Q.cooldownTicks, h.stats.attackRange]).toEqual([0, 125]);
  const mana = h.mana;
  expect(w.skills.cast(h, { slot: 'Q' })).toBe(true);
  expect(h.mana).toBe(mana);
  advance(w, 61);
  expect(w.skills.cast(h, { slot: 'R' })).toBe(true);
  expect(activeKit(h).Q.primitives[0]!.id).toBe('P01');
  expect(h.skills.Q.cooldownTicks).toBe(49);
  expect(h.stats.attackRange).toBe(525);
});

it('marks an actual spear hit and empowers one pounce and one missing-health bite independently', () => {
  const { w, h, e } = statParityArena('nidalee', 'lux');
  w.place(h,{x:7600,y:8000}); w.place(e,{x:8200,y:8000}); w.fog.refresh();
  e.hp = e.maxHp = 5000; e.stats.magicResist = 0;
  expect(w.skills.cast(h,{slot:'Q',targetPos:e.position})).toBe(true);
  advance(w,18);
  expect(e.marks.hunted?.sourceSeat).toBe(h.seatId);
  expect(e.revealedUntil).toBeGreaterThan(w.tick);
  expect(w.skills.cast(h,{slot:'R'})).toBe(true);
  const hp = e.hp;
  expect(w.skills.cast(h,{slot:'W',targetUnitId:e.id,targetPos:e.position})).toBe(true);
  expect(h.skills.W.cooldownTicks).toBe(60);
  advance(w,6);
  expect(h.position.x).toBeGreaterThan(8150);
  expect(e.hp).toBeLessThan(hp);
  expect(w.skills.cast(h,{slot:'Q'})).toBe(true);
  e.hp = e.maxHp / 2;
  const expected = Math.floor(frozenCalculation(h,'R','TotalTakedownDamage',e,1) * 1.5 * 1.3);
  const before = e.hp; basicAttack(w,h,e);
  expect(before-e.hp).toBe(expected);
  h.skills.W.cooldownTicks=0;
  w.place(h,{x:7600,y:8000});
  expect(w.skills.cast(h,{slot:'W',targetUnitId:e.id,targetPos:e.position})).toBe(true);
  expect(h.skills.W.cooldownTicks).toBe(120);
  advance(w,6); expect(h.position.x).toBeLessThan(8000);
});

it('hits only enemies in front with Swipe and scales its damage by the four frozen R ranks', () => {
  const { w, h, e, other } = statParityArena('nidalee', 'lux');
  w.place(h,{x:7600,y:8000}); w.place(e,{x:7850,y:8000}); w.place(other,{x:7350,y:8000});
  h.level=16; h.skills.R.rank=3; e.stats.magicResist=0;
  expect(w.skills.cast(h,{slot:'R'})).toBe(true);
  const before=e.hp, behind=other.hp;
  expect(w.skills.cast(h,{slot:'E',targetPos:e.position})).toBe(true);
  advance(w,5);
  expect(before-e.hp).toBe(Math.round(frozenCalculation(h,'R','TotalSwipeDamage',e,4)));
  expect(other.hp).toBe(behind);
});

it('reveals the trapped camp and nearby enemies for the hunt duration after Nidalee leaves', () => {
  const { w, h, e } = statParityArena('nidalee', 'lux');
  w.tick = 599; advance(w,1);
  const camp = w.monsters.find(m => m.id === 'blue-blue_buff')!;
  w.place(h, { x: camp.home.x - 100, y: camp.home.y }); w.fog.refresh();
  expect(w.skills.cast(h, {slot:'W',targetPos:camp.home})).toBe(true);
  advance(w,22);
  const mark = camp.marks.hunted!;
  expect(mark.sourceSeat).toBe(h.seatId);
  w.place(h, {x:1000,y:15000}); w.place(e, {x:camp.position.x+20,y:camp.position.y}); w.fog.refresh();
  expect(w.tickContext(h.seatId).sense.monsters.find(m=>m.id===camp.id)?.marks?.hunted).toEqual(mark);
  expect(w.fog.seesHero(h.side,e)).toBe(true);
  advance(w,81);
  expect(w.tickContext(h.seatId).sense.monsters.find(m=>m.id===camp.id)?.marks).toBeUndefined();
});
