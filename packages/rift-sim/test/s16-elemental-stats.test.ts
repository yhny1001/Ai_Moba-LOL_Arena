import { expect, it } from 'vitest';
import { DragonElementSchema, ELEMENTAL_ZONES, PlayerObservationSchema, lolAttackSpeedFromBps } from '@arena/protocol';
import { slow } from '../src/combat.js';
import { refresh } from '../src/entities.js';
import { runeAttackSpeed } from '../src/keystones.js';
import { advance, arena, lolArena } from './fixtures.js';

it('draws each S16 element once per pool and retains four legacy candidates', () => {
  const { w } = lolArena('lux','garen');
  for (const [world, elements] of [[w, DragonElementSchema.options], [arena(), DragonElementSchema.options.slice(0,4)]] as const) {
    const draws = [world.monsters.find(m => m.kind === 'elemental_dragon')!.element];
    while (world.remainingElements.length) draws.push(world.drawDragon());
    expect(draws.sort()).toEqual([...elements].sort());
  }
});

it('ignores S16-only transformations in legacy matches', () => {
  const w = arena();
  w.transformRift('ocean');
  const before = w.finalStateHash;
  for (const element of ['hextech','chemtech'] as const) {
    w.transformRift(element);
    expect(w.riftElement).toBe('ocean');
    expect(w.finalStateHash).toBe(before);
    expect(w.nav.hextechField(ELEMENTAL_ZONES.hextech[0]!.center)).toBeUndefined();
  }
});

it('applies the permanent offensive, defensive, movement and attack speed stacks', () => {
  const { w, h } = lolArena('lux','garen');
  h.items = { ...h.items, abilityPower: 100 };
  refresh(h, w.tick);
  const base = { ...h.stats };
  Object.assign(h.dragonBuffs, { infernal: 1, mountain: 1, cloud: 1, hextech: 1 });
  refresh(h, w.tick);
  for (const stat of ['attackDamage','abilityPower'] as const) expect(h.stats[stat]).toBe(Math.round(base[stat] * 1.03));
  for (const [stacks, factor] of [[1, 1.05], [4, 1.20]] as const) {
    h.dragonBuffs.mountain = stacks;
    refresh(h, w.tick);
    for (const stat of ['armor','magicResist'] as const) expect(h.stats[stat]).toBe(Math.round(base[stat] * factor));
  }
  expect(h.stats.moveSpeed).toBe(base.moveSpeed);
  expect(h.stats.attacksPerThousandTicks).toBe(lolAttackSpeedFromBps(h.spec.baseAttackSpeedBps!, h.spec.attackSpeedRatioBps!,
    h.spec.attackSpeedGrowthBps!, 500 + runeAttackSpeed(h, w.tick), h.level));
});

it('exposes exact elemental geometry through strict SDK observations and tests current position after a teleport', () => {
  for (const element of ['hextech','chemtech'] as const) {
    const { w, h } = lolArena('lux','garen');
    w.transformRift(element);
    const zone = ELEMENTAL_ZONES.chemtech[0]!.polygon;
    const middle = zone.reduce((p,v) => ({x:p.x+v.x/zone.length, y:p.y+v.y/zone.length}), {x:0,y:0});
    w.place(h, element === 'hextech' ? ELEMENTAL_ZONES.hextech[0]!.center : middle);
    const current = () => element === 'hextech' ? h.elementalNav!.hextechField(h.position) : h.elementalNav!.chemtechZone(h.position);
    expect(current()).toEqual(ELEMENTAL_ZONES[element][0]);
    if (element === 'chemtech') expect(w.nav.isBrush(h.position)).toBe(true);
    w.fog.refresh();
    const observed = PlayerObservationSchema.parse(w.observation(h.seatId));
    expect(observed.sense.riftZones).toEqual(ELEMENTAL_ZONES[element]);
    w.place(h,{x:0,y:0});
    expect(current()).toBeUndefined();
  }
});

it('grants cloud soul movement and starts its independent burst only on a successful ultimate', () => {
  const { w, h, e } = lolArena('lux','garen');
  const base = h.stats.moveSpeed;
  w.soul.blue = 'cloud';
  refresh(h,w.tick);
  expect(h.stats.moveSpeed).toBe(Math.round(base * 1.15));
  h.fast = 100; h.fastBps = 2000;
  h.skills.R.cooldownTicks = 1;
  expect(w.skills.cast(h,{slot:'R', targetPos:e.position})).toBe(false);
  expect([h.cloudSoulUntil,h.cloudSoulReady]).toEqual([0,0]);
  h.skills.R.cooldownTicks = 0;
  expect(w.skills.cast(h,{slot:'R',targetPos:e.position})).toBe(true);
  const first = w.tick;
  expect([h.cloudSoulUntil,h.cloudSoulReady]).toEqual([first+120,first+600]);
  for (const gap of [500,600]) {
    w.tick = first + gap;
    h.skills.R.cooldownTicks = 0; h.mana = h.maxMana;
    expect(w.skills.cast(h,{slot:'R',targetPos:e.position})).toBe(true);
    expect([h.cloudSoulUntil,h.cloudSoulReady]).toEqual(gap === 500 ? [first+120,first+600] : [first+720,first+1200]);
  }
  expect([h.fast,h.fastBps]).toEqual([100,2000]);
});

it('locks Baron stats at the kill tick and removes them on expiry', () => {
  const { w,h } = lolArena('lux','garen');
  const { attackDamage, abilityPower } = h.stats;
  const adaptShards = h.runeFx?.shards.filter(s => s === 'adaptive_force').length ?? 0;
  const adShift = Math.round(adaptShards * 9000 * 6 / 10000);
  const apShift = adaptShards * 9;
  for (const [tick, ad, ap] of [[24000,12,20],[24199,12,20],[24200,12,21],[24333,12,21],[24334,13,21],[36000,30,50],[48000,48,80],[60000,48,80]] as const) {
    w.tick = tick; h.baronBuff = tick + 3600; refresh(h, w.tick);
    w.tick += 3598; refresh(h, w.tick);
    advance(w,1);
    expect([h.stats.attackDamage,h.stats.abilityPower]).toEqual([attackDamage - adShift + ad, abilityPower + apShift + ap]);
    advance(w,1);
    expect([h.stats.attackDamage,h.stats.abilityPower]).toEqual([attackDamage,abilityPower]);
  }
});

it('hashes S16 soul timers, pools, shield, awarded elements and terrain deterministically', () => {
  const {w,h} = lolArena('lux','garen');
  const baseline = w.finalStateHash;
  expect(lolArena('lux','garen').w.finalStateHash).toBe(baseline);
  for (const field of ['mountainSoulShield','mountainSoulReady','infernalSoulReady','hextechSoulReady','oceanSoulReady',
    'oceanSoulStart','oceanSoulHp','oceanSoulMana','cloudSoulUntil','cloudSoulReady'] as const) {
    h[field]++; expect(w.finalStateHash).not.toBe(baseline); h[field]--; expect(w.finalStateHash).toBe(baseline);
  }
  for (const element of DragonElementSchema.options) {
    h.dragonBuffs[element]++; expect(w.finalStateHash).not.toBe(baseline); h.dragonBuffs[element]--;
  }
  w.transformRift('hextech'); expect(w.finalStateHash).not.toBe(baseline);
});

it('applies hextech and cloud burst speed on the actual walking step', () => {
  function walk(hextech: boolean, burst: boolean) {
    const {w,h} = lolArena('lux','garen');
    if (hextech) w.transformRift('hextech');
    const start = ELEMENTAL_ZONES.hextech[0]!.center;
    w.place(h,start); h.direction = {x:1,y:0};
    h.cloudSoulUntil = burst ? 60 : 0;
    advance(w,1);
    return h.position.x-start.x;
  }
  const normal = walk(false,false);
  expect(normal).toBeGreaterThan(0);
  expect(Math.abs(walk(true,false)-normal*1.12)).toBeLessThan(1);
  expect(Math.abs(walk(false,true)-normal*1.5)).toBeLessThan(1);
});

it('checks cloud walking speed against the newer of outgoing and incoming combat ticks', () => {
  const { w, h } = lolArena('lux','garen');
  const start = ELEMENTAL_ZONES.hextech[0]!.center;
  function walk(tick: number, stacks: number, lastCombat: number, lastDamage: number) {
    w.tick = tick - 1; h.dragonBuffs.cloud = stacks; h.lastCombat = lastCombat; h.lastDamage = lastDamage;
    w.place(h,start); h.remainderX = h.remainderY = 0; h.direction = {x:1,y:0};
    advance(w,1);
    return h.position.x - start.x + h.remainderX / 1024;
  }
  const base = walk(199,0,100,10);
  for (const [attack,hit] of [[100,10],[10,100]] as const) {
    expect(walk(199,1,attack,hit)).toBe(base);
    expect(walk(200,1,attack,hit)).toBeCloseTo(base * 1.05, 2);
    expect(walk(201,4,attack,hit)).toBeCloseTo(base * 1.20, 2);
  }
  expect(walk(202,4,202,100)).toBe(base);
});

it('applies cloud slow resistance in combat to timed slows, zones, Stormraider Surge and polymorph', () => {
  const { w,h,e } = lolArena('lux','garen',undefined,undefined,'stormraiders_surge');
  w.tick = 10; h.lastCombat = 10; h.dragonBuffs.cloud = 1;
  const hasTenacityShard = h.runeFx?.shards.includes('tenacity_slow_resist') ?? false;
  const shardSlowMult = hasTenacityShard ? 0.85 : 1;
  slow(w,h,4000,40,e);
  expect([w.skills.slowBps(h),h.slow]).toEqual([Math.round(Math.round(4000 * shardSlowMult) * 0.95), 10 + Math.round(40 * shardSlowMult)]);
  h.dragonBuffs.cloud = 4;
  expect(w.skills.slowBps(h)).toBe(Math.round(Math.round(4000 * shardSlowMult) * 0.80));
  w.tick = 10 + Math.round(40 * shardSlowMult) - 1;
  expect(w.skills.slowBps(h)).toBe(Math.round(Math.round(4000 * shardSlowMult) * 0.80));
  w.tick = 10 + Math.round(40 * shardSlowMult);
  expect(w.skills.slowBps(h)).toBe(0);
  w.glacialZones.push({owner:e,center:{...h.position},until:100,ends:[{...h.position}],slowBps:3000});
  expect(w.skills.slowBps(h)).toBe(Math.round(Math.round(3000 * shardSlowMult) * 0.80));
  h.rune!.activeUntil = 100;
  const surgeResist = hasTenacityShard ? 0.85 * 0.50 : 0.50;
  expect(w.skills.slowBps(h)).toBe(Math.round(Math.round(3000 * surgeResist) * 0.80));
  refresh(h,w.tick);
  const phaseSpeed = h.stats.moveSpeed;
  h.polymorphed = 80; refresh(h,w.tick);
  const polySlow = Math.round(Math.round(6000 * surgeResist) * 0.80);
  expect(h.stats.moveSpeed).toBe(Math.round(phaseSpeed * (10000 - polySlow) / 10000));
  expect(h.polymorphed).toBe(80);
});

it('replays the same successful cloud soul cast with identical state and recorded frames', () => {
  function replay() {
    const {w,h,e} = lolArena('lux','garen');
    w.soul.blue = 'cloud'; refresh(h,w.tick);
    expect(w.skills.cast(h,{slot:'R',targetPos:e.position})).toBe(true);
    advance(w,121);
    expect(h.cloudSoulReady).toBe(600);
    const {finalStateHash,replay} = w.output();
    expect(replay).toBeDefined();
    return {finalStateHash,replay};
  }
  expect(replay()).toEqual(replay());
});
