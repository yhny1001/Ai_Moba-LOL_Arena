import { expect, it } from 'vitest';
import { buy } from '../src/shop.js';
import { advance, lolArena } from './fixtures.js';

it('rejects attacks and unit spells on a target in stasis without spending their cooldowns', () => {
  const {w,h,e}=lolArena('veigar','syndra');
  e.gold=10000;
  expect(buy(e,'zhonya_hourglass',w.tick)).toBe(true);
  expect(w.skills.cast(e,{slot:'ITEM_ACTIVE',targetUnitId:'zhonya_hourglass'})).toBe(true);
  const mana=h.mana, next=h.nextAttack;
  const aa={slot:'AA' as const,targetUnitId:e.id};
  expect(w.skills.cast(h,aa)).toBe(false);
  expect(h.nextAttack).toBe(next);
  expect(w.skills.cast(h,{slot:'R',targetUnitId:e.id})).toBe(false);
  expect(h.skills.R.cooldownTicks).toBe(0);
  expect(h.mana).toBe(mana);
  // Directional shots may still be aimed through the target.
  expect(w.skills.cast(h,{slot:'Q',targetUnitId:e.id,targetPos:e.position})).toBe(true);
  advance(w,e.stasis-w.tick-1);
  expect(e.healthDamageTaken).toBe(0);
  expect(w.skills.cast(h,aa)).toBe(false);
  advance(w,1);
  expect(w.skills.cast(h,aa)).toBe(true);
});

it('exposes stunned, silenced, rooted and stasis ticks on self and ally observations under lolRules', () => {
  const { w, h } = lolArena('orianna', 'darius');
  const ally = w.teams.blue.find(u => u !== h)!;
  w.tick = 100;
  h.stunned = 120;
  h.silenced = 115;
  h.rooted = 110;
  h.stasis = 125;
  w.fog.refresh();
  const selfObs = w.tickContext(h.seatId).self;
  const allyView = w.tickContext(ally.seatId).allies.find(a => a.seatId === h.seatId)!;
  for (const view of [selfObs, allyView]) {
    expect(view.stunnedTicks).toBe(20);
    expect(view.silencedTicks).toBe(15);
    expect(view.rootedTicks).toBe(10);
    expect(view.stasisTicks).toBe(25);
  }
});

it('blocks non-QSS/non-potion active items while silenced, while still allowing QSS and potions', () => {
  const { w, h, e } = lolArena('orianna', 'darius');
  h.gold = 20_000;
  expect(buy(h, 'zhonya_hourglass', w.tick)).toBe(true);
  expect(buy(h, 'locket', w.tick)).toBe(true);
  expect(buy(h, 'hextech_rocketbelt', w.tick)).toBe(true);
  expect(buy(h, 'health_potion', w.tick)).toBe(true);
  expect(buy(h, 'quicksilver_sash', w.tick)).toBe(true);
  w.place(h, { x: 8000, y: 8000 });
  w.place(e, { x: 8300, y: 8000 });
  h.silenced = w.tick + 30;
  expect(w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: 'zhonya_hourglass' })).toBe(false);
  expect(w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: 'locket', targetPos: h.position })).toBe(false);
  expect(w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: 'hextech_rocketbelt', targetPos: e.position })).toBe(false);
  expect(w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: 'health_potion' })).toBe(true);
  expect(w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: 'quicksilver_sash' })).toBe(true);
  expect(h.silenced).toBe(0);
  expect(w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: 'zhonya_hourglass' })).toBe(true);
  expect(h.stasis).toBe(w.tick + 50);
});

it('supports same-tick QSS cast followed by Zhonya instantCast while suppressed and emits itemId + zhonya_stasis transforms', () => {
  const { w, h } = lolArena('orianna', 'malzahar');
  h.gold = 15_000;
  expect(buy(h, 'quicksilver_sash', w.tick)).toBe(true);
  expect(buy(h, 'zhonya_hourglass', w.tick)).toBe(true);
  h.suppressed = w.tick + 40;
  // Engine runs action.cast before action.instantCast in the same tick.
  expect(w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: 'quicksilver_sash' })).toBe(true);
  expect(h.suppressed).toBe(0);
  expect(w.skills.cast(h, { slot: 'ITEM_ACTIVE', targetUnitId: 'zhonya_hourglass' })).toBe(true);
  const startTick = w.tick;
  expect(h.stasis).toBe(startTick + 50);
  const casts = w.events.filter(ev => ev.kind === 'cast').filter(ev => ev.slot === 'ITEM_ACTIVE');
  expect(casts.map(ev => ev.itemId)).toEqual(['quicksilver_sash', 'zhonya_hourglass']);
  const starts = w.events.filter(ev => ev.kind === 'transform' && ev.formId === 'zhonya_stasis' && ev.active);
  expect(starts).toHaveLength(1);
  advance(w, 50);
  const ends = w.events.filter(ev => ev.kind === 'transform' && ev.formId === 'zhonya_stasis' && !ev.active);
  expect(ends).toHaveLength(1);
  expect(ends[0]!.tick).toBe(startTick + 50);
});

it('excludes health and refillable potions (including empty refillable charges) from unusedActiveItems on death under lolRules while still reporting combat actives', () => {
  const { w, h, e } = lolArena('orianna', 'darius');
  h.gold = 20_000;
  expect(buy(h, 'refillable_potion', w.tick)).toBe(true);
  h.refillableCharges = 0;
  w.damage(e, h, 99_999, 'true');
  expect(w.output().telemetry.seats[h.seatId].deathTraces[0]!.unusedActiveItems).toEqual([]);

  const { w: w2, h: h2, e: e2 } = lolArena('orianna', 'darius');
  h2.gold = 20_000;
  expect(buy(h2, 'health_potion', w2.tick)).toBe(true);
  expect(buy(h2, 'zhonya_hourglass', w2.tick)).toBe(true);
  w2.damage(e2, h2, 99_999, 'true');
  expect(w2.output().telemetry.seats[h2.seatId].deathTraces[0]!.unusedActiveItems).toEqual(['zhonya_hourglass']);
});
