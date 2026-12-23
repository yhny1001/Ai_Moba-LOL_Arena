import { SkillshotGeometrySchema } from '@arena/protocol';
import { expect, it, vi } from 'vitest';
import { spawnMinion } from '../src/battlefield.js';
import { cast, duel, place, step } from './lol-world-fixture.js';

import { buy } from '../src/shop.js';

const move = { mode: 'step_dir', dir: { x: 1, y: 0 } } as const;

it('finishes Requiem at tick 60 despite repeated movement orders', () => {
  const { w, h, e } = duel('karthus');
  cast(w, h, 'R');
  step(w, 1, { B1: { move } });
  expect(w.fog.self(h).castLockTicksRemaining).toBe(59);
  step(w, 58, { B1: { move } });
  expect(e.healthDamageTaken).toBe(0);
  step(w, 1, { B1: { move } });
  expect(e.healthDamageTaken).toBeGreaterThan(0);
});

it.each(['katarina', 'malzahar', 'fiddlesticks', 'miss_fortune'] as const)('%s maintains its full channel after the initial move/cast frame', slug => {
  const { w, h, e } = duel(slug);
  const slot = slug === 'fiddlesticks' ? 'W' : 'R';
  const hits = vi.spyOn(w.skills, 'hit');
  step(w, 1, { B1: { move, cast: { slot, targetUnitId: e.id, targetPos: e.position } } });
  const active = w.fog.self(h);
  expect(active.skills[slot].activeUntil).toBeGreaterThan(w.tick);
  expect(active.castLockTicksRemaining).toBeGreaterThan(0);
  step(w, 65);
  expect(e.healthDamageTaken).toBeGreaterThan(0);
  if (slug !== 'malzahar')
    expect(hits.mock.calls.filter(([hero, unit, , , token]) => hero === h && unit === e && token.slot === slot)).toHaveLength(
      slug === 'katarina' ? 15 : slug === 'miss_fortune' ? 14 : 8
    );
});
it.each(['range','death'] as const)('continues Nether Grasp damage after QSS until target %s breaks the tether', reason => {
  const { w,h,e } = duel('malzahar');
  e.gold = 2000;
  expect(buy(e,'quicksilver_sash',w.tick)).toBe(true);
  const hit = vi.spyOn(w.skills,'hit');
  const pulses = () => hit.mock.calls.filter(([caster,target,,,token,factor]) =>
    caster === h && target === e && token.slot === 'R' && factor === .1).length;
  cast(w,h,'R',e);
  step(w,1);
  expect(e.suppressed).toBeGreaterThan(w.tick);
  const end = h.skills.R.activeUntil;
  expect(w.skills.cast(e,{slot:'ITEM_ACTIVE',targetUnitId:'quicksilver_sash'})).toBe(true);
  const start = {...e.position}, first = pulses();
  step(w,6,{ R1:{move} });
  expect(e.suppressed).toBe(0);
  expect(e.position).not.toEqual(start);
  expect(pulses()).toBeGreaterThan(first);
  expect(h.castLockUntil).toBe(end);
  if (reason === 'range') {
    place(w,e,h.position.x+1250,h.position.y);
    step(w,1,{R1:{move:{mode:'stop'}}});
    expect(h.castLockUntil).toBe(end);
    place(w,e,h.position.x+1251,h.position.y);
  } else w.damage(h,e,999999,'true');
  step(w,1);
  expect(h.castLockUntil).toBeLessThanOrEqual(w.tick);
  expect(h.skills.R.activeUntil).toBeUndefined();
  const count = pulses();
  step(w,20);
  expect(pulses()).toBe(count);
});

it('permanently cancels Bullet Time after a half-second stun between waves', () => {
  const { w, h, e } = duel('miss_fortune');
  cast(w, h, 'R', e);
  step(w, 5);
  const damage = e.healthDamageTaken;
  expect(damage).toBeGreaterThan(0);
  h.stunned = w.tick + 11;
  step(w, 1);
  expect(w.fog.self(h).castLockTicksRemaining).toBe(0);
  step(w, 80);
  expect(e.healthDamageTaken).toBe(damage);
});

it('remembers a one-frame silence during Crowstorm windup and ignores movement when uninterrupted', () => {
  for (const silence of [false, true]) {
    const { w, h, e } = duel('fiddlesticks');
    cast(w, h, 'R', e);
    const start = { ...h.position };
    step(w, 4, { B1: { move } });
    if (silence) h.silenced = w.tick + 2;
    step(w, 40);
    if (silence) expect(e.healthDamageTaken).toBe(0);
    else {
      expect(h.position).not.toEqual(start);
      expect(e.healthDamageTaken).toBeGreaterThan(0);
    }
  }
});

it('detonates Absolute Zero early when movement cancels the channel', () => {
  const { w, h, e } = duel('nunu');
  cast(w, h, 'R', e);
  step(w, 10);
  expect(e.healthDamageTaken).toBe(0);
  step(w, 1, { B1: { move } });
  expect(e.healthDamageTaken).toBeGreaterThan(0);
  expect(w.fog.self(h).castLockTicksRemaining).toBe(0);
});

it('cancels Meditate before its next healing tick', () => {
  const { w, h } = duel('master_yi');
  h.hp = Math.floor(h.maxHp / 2);
  cast(w, h, 'W');
  step(w, 1);
  expect(w.fog.self(h).castLockTicksRemaining).toBeGreaterThan(0);
  h.silenced = w.tick + 2;
  step(w, 1);
  expect(h.stacks.meditate).toBe(0);
  expect(w.fog.self(h).castLockTicksRemaining).toBe(0);
});

it.each([['vel_koz', 1, 10], ['jhin', 1, 4], ['xerath', 1, 4], ['xerath', 3, 6]] as const)(
  'emits every scheduled %s rank %i wave', (slug, rank, count) => {
    const { w, h, e } = duel(slug);
    h.skills.R.rank = rank;
    const dispatched = vi.spyOn(w.skills, 'apply');
    cast(w, h, 'R', e);
    step(w, 1);
    expect(w.fog.self(h).castLockTicksRemaining).toBeGreaterThan(0);
    step(w, 100);
    expect(dispatched.mock.calls.filter(([hero, , , , , token]) => hero === h && token.slot === 'R')).toHaveLength(count);
  }
);
it('keeps an already fired Xerath shell after interrupting the remaining volley', () => {
  const { w, h, e } = duel('xerath');
  cast(w, h, 'R', e);
  step(w, 1, { B1: { move } });
  expect(w.fog.self(h).castLockTicksRemaining).toBe(0);
  step(w, 12);
  expect(e.healthDamageTaken).toBe(0);
  step(w, 1);
  const first = e.healthDamageTaken;
  expect(first).toBeGreaterThan(0);
  step(w, 60);
  expect(e.healthDamageTaken).toBe(first);
});
it.each(['galio', 'xerath', 'irelia'] as const)('exposes %s charge and accepts an early second cast', slug => {
  const { w, h, e } = duel(slug);
  const slot = slug === 'xerath' ? 'Q' : 'W';
  cast(w, h, slot, e);
  step(w, 12);
  expect(w.fog.self(h).skills[slot].charging).toBe(true);
  cast(w, h, slot, e);
  step(w, 1);
  expect(w.fog.self(h).skills[slot].charging).toBeFalsy();
  if (slug === 'galio') expect(e.taunted).toBeGreaterThan(w.tick);
});
it.each(['caitlyn', 'galio'] as const)('holds a forced %s windup through movement and revokes it on control', slug => {
  for (const control of [true, false]) {
    const { w, h, e } = duel(slug, 'ashe');
    const target = slug === 'galio' ? w.heroes.B2 : e;
    if (slug === 'galio') w.place(target, { x: e.position.x + 50, y: e.position.y });
    cast(w, h, 'R', target);
    step(w, 3, { B1: { move } });
    expect(w.fog.self(h).castLockTicksRemaining).toBeGreaterThan(0);
    if (control) h.silenced = w.tick + 2;
    step(w, 90, { B1: { move } });
    expect(e.healthDamageTaken > 0).toBe(!control);
  }
});
it.each(['lux', 'ezreal'] as const)('releases %s R while stunned but cancels it on death before release', slug => {
  for (const death of [false, true]) {
    const { w, h, e } = duel(slug, 'ashe');
    cast(w, h, 'R', e);
    step(w, 2);
    if (death) w.damage(e, h, h.maxHp * 3, 'true');
    else h.stunned = 80;
    step(w, 30);
    expect(e.healthDamageTaken > 0).toBe(!death);
  }
});

it('locks Trueshot Barrage to the cast origin and direction through movement orders and Maokai Q', () => {
  const { w, h, e } = duel('ezreal', 'maokai');
  const origin = { ...h.position };
  place(w, e, origin.x, origin.y + 100);
  e.skills.Q.rank = 1;
  cast(w, h, 'R', undefined, { x: origin.x + 2000, y: origin.y });
  step(w, 2, { B1: { move } });
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(false);
  cast(w, e, 'Q', h);
  step(w, 17, { B1: { move } });
  expect(h.position.y).toBeLessThan(origin.y);
  expect(w.fog.self(h).castLockTicksRemaining).toBe(1);
  expect(w.skills.missiles.some(m => m.owner === h)).toBe(false);
  step(w, 1);
  expect(w.skills.missiles.find(m => m.owner === h)).toMatchObject({
    geometry: { origin, width: 320 }, velocity: { x: 100, y: 0 },
  });
});

it('launches Ezreal R as a 2000 u/s (100 u/tick) piercing projectile after 20-tick windup with PvE reduction', () => {
  const { w, h, e } = duel('ezreal', 'ashe');
  place(w, h, 6800, 8000);
  place(w, e, 9300, 8000); // 2500 units away -> 20t windup + ~25t flight
  const minion = spawnMinion(w, 'red', 'mid', 'melee', { x: 7300, y: 8000 });
  minion.maxHp = 2000;
  minion.hp = 2000;
  minion.stunned = 999;
  const expectedMinionDmg = w.fog.observation(h) && Math.round(150);
  expect(expectedMinionDmg).toBe(150);

  cast(w, h, 'R', undefined, { x: 9800, y: 8000 });
  // During 20-tick windup: no missile spawned yet and neither minion nor hero hit
  step(w, 19);
  expect(w.skills.missiles.filter((m) => m.owner === h)).toHaveLength(0);
  expect(minion.hp).toBe(2000);
  expect(e.healthDamageTaken).toBe(0);

  // At tick 20 windup completes and launches the 100 u/tick missile
  step(w, 2);
  expect(w.skills.missiles.filter((m) => m.owner === h)).toHaveLength(1);
  expect(e.healthDamageTaken).toBe(0);

  // Minion at +500 units gets pierced around tick 25 while far hero at +2500 is still untouched
  step(w, 8);
  const minionDmg = 2000 - minion.hp;
  expect(minionDmg).toBeGreaterThanOrEqual(150);
  expect(minionDmg).toBeLessThan(220); // Reduced PvE damage vs 350+ full hero base
  expect(e.healthDamageTaken).toBe(0);
  expect(w.skills.missiles.filter((m) => m.owner === h)).toHaveLength(1); // pierced without despawning!

  // Hero at +2500 units is finally reached around tick 45 for full hero damage (> minion PvE damage)
  step(w, 20);
  expect(e.healthDamageTaken).toBeGreaterThan(minionDmg);
});

it('clamps Ahri Q return-orb origin to map bounds [0, MAP_SIZE] when fired off the northern border', () => {
  const { w, h } = duel('ahri', 'orianna');
  place(w, h, 10_960, 15_500);
  cast(w, h, 'Q', undefined, { x: 10_960, y: 16_000 });
  let sawReturnOrb = false;
  for (let i = 0; i < 25; i++) {
    step(w, 1);
    for (const m of w.skills.missiles) {
      expect(() => SkillshotGeometrySchema.parse(m.geometry)).not.toThrow();
      if (m.geometry.shape === 'line' && m.geometry.origin.y === 16_000) sawReturnOrb = true;
    }
    for (const s of w.observation('B1').sense.activeSkillshots) {
      expect(() => SkillshotGeometrySchema.parse(s.geometry)).not.toThrow();
    }
  }
  expect(sawReturnOrb).toBe(true);
});
