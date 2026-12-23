import { hardControl } from '../src/s16-mechanics.js';
import { RIFT_MAP_SPEC } from '@arena/protocol';
import { expect, it, vi } from 'vitest';
import { spawnMinion, towerTarget, updateBattlefield } from '../src/battlefield.js';
import { basicAttack } from '../src/combat.js';
import { setStasis, activeKit, refresh } from '../src/entities.js';
import { advance, highHealthDuel, statParityArena } from './fixtures.js';
import { cast, place } from './lol-world-fixture.js';

it.each([false, true])('waits for Alistar W contact and can queue Pulverize (%s)', combo => {
  const { w, h, e } = statParityArena('alistar', 'darius');
  const hp = e.hp, x = e.position.x;
  expect(w.skills.cast(h, { slot: 'W', targetUnitId: e.id })).toBe(true);
  expect(e.hp).toBe(hp);
  const duration = h.dash!.remaining;
  if (combo) expect(w.skills.cast(h, { slot: 'Q' })).toBe(true);
  advance(w, duration + 1);
  expect(e.hp).toBeLessThan(hp);
  if (combo) {
    expect(e.airborneUntil).toBeGreaterThan(w.tick);
    expect(e.position.x).toBe(x);
  } else expect(e.forcedMove?.end.x).toBe(x + 700);
});

it('returns Gnar Q without hitting the same enemy twice and refunds on catch', () => {
  const { w, h, e } = statParityArena('gnar', 'lux');
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
  const full = h.skills.Q.cooldownTicks;
  advance(w, 12);
  expect(e.marks.hyper?.stacks).toBe(1);
  expect(h.skills.Q.cooldownTicks).toBe(full - 12 - Math.round(full * 0.4));
  expect(w.skills.missiles.filter(m => m.owner === h)).toHaveLength(0);
});

it.each([true, false])('bounces Mini Gnar off a unit, damaging enemies only (friendly %s)', friendly => {
  const { w, h, e, ally } = statParityArena('gnar', 'lux');
  const unit = friendly ? ally : e;
  if (friendly) { w.place(ally, e.position); w.place(e, { x: 8100, y: 8300 }); }
  const before = unit.hp;
  expect(w.skills.cast(h, { slot: 'E', targetPos: unit.position })).toBe(true);
  advance(w, 11);
  expect(h.position.x).toBe(8425);
  expect(unit.hp < before).toBe(!friendly);
  expect(unit.slow > w.tick).toBe(!friendly);
});

it('Kled E only reopens on contact, then goes through the original champion exactly once', () => {
  const { w, h, e } = statParityArena('kled', 'darius');
  const first = { slot: 'E' as const, targetPos: e.position };
  expect(w.skills.cast(h, first)).toBe(true);
  advance(w, 3);
  expect(h.skills.E.stage).toBe(1);
  expect(w.skills.cast(h, first)).toBe(false);
  advance(w, 4);
  expect(w.skills.cast(h, first)).toBe(false);
  advance(w, h.skills.E.recastReadyAt! - w.tick);
  const hp = e.hp, cooldown = h.skills.E.cooldownTicks;
  expect(h.fastBps).toBe(5000);
  expect(w.skills.cast(h, { slot: 'E', targetPos: { x: 9000, y: 8000 } })).toBe(true);
  expect(h.skills.E.cooldownTicks).toBe(cooldown);
  advance(w, 6);
  expect(h.position.x).toBeLessThan(e.position.x);
  expect(e.hp).toBeLessThan(hp);
  expect(w.skills.cast(h, first)).toBe(false);
  h.skills.E.cooldownTicks = 0;
  w.skills.cast(h, { slot: 'E', targetPos: { x: 6800, y: 8000 } });
  advance(w, 6);
  expect(h.skills.E.stage).toBeFalsy();
});

it('Kled locks each Q to its form, including a pistol volley that remounts him mid-flight', () => {
  const { w, h, e } = statParityArena('kled', 'darius');
  const q = { slot: 'Q' as const, targetPos: e.position };
  w.skills.cast(h, q);
  const cd = h.skills.Q.cooldownTicks;
  advance(w, 9);
  const hp = e.hp;
  expect(e.marks.bear_trap).toBeDefined();
  advance(w, 34);
  expect(e.hp).toBeLessThan(hp);
  expect(e.slow).toBeGreaterThan(w.tick);
  expect(e.forcedMove).toBeDefined();
  w.damage(e, h, 5000, 'true');
  advance(w, 11);
  expect(activeKit(h).Q.name).toBe('随身手枪');
  expect(h.skills.Q.charges).toBe(2);
  expect(w.skills.cast(h, { slot: 'E', targetPos: e.position })).toBe(false);
  w.place(e, { x: 8000, y: 8000 });
  h.mana = h.counter = 90;
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
  expect(h.skills.Q.charges).toBe(1);
  expect(h.skills.Q.rechargeTicks).toBe(360);
  advance(w, 5);
  expect(w.projectiles).toHaveLength(5);
  advance(w, 15);
  expect(activeKit(h)).toBe(h.spec.kit);
  expect(h.skills.Q.charges).toBeUndefined();
  expect(h.skills.Q.cooldownTicks).toBe(cd - w.tick);
  expect(e.marks.bear_trap).toBeUndefined();
});

it('Kled loses a broken tether even after re-entry and R stops at the first enemy with a shield', () => {
  const { w, h, e, other } = statParityArena('kled', 'darius');
  w.skills.cast(h, { slot: 'Q', targetPos: e.position });
  advance(w, 10);
  w.place(e, { x: 8900, y: 8000 });
  advance(w, 2);
  w.place(e, { x: 7900, y: 8000 });
  advance(w, 35);
  expect(e.slow).toBeLessThanOrEqual(w.tick);
  w.place(other, { x: 8400, y: 8000 });
  const hp = e.hp;
  w.skills.cast(h, { slot: 'R', targetPos: other.position });
  advance(w, 6);
  expect(h.shield).toBeGreaterThan(0);
  expect(e.hp).toBeLessThan(hp);
  expect(other.hp).toBe(other.maxHp);
  expect(h.position.x).toBeLessThan(e.position.x);
});

it('Maokai W becomes untargetable during the dash, lands on the target and spends one passive refund', () => {
  const { w, h, e } = statParityArena('maokai', 'darius');
  h.hookReady = 500;
  expect(w.skills.cast(h, { slot: 'W', targetUnitId: e.id })).toBe(true);
  expect(w.untargetableFrom(h, e)).toBe(true);
  expect(w.damage(e, h, 100, 'magic', 'spell')).toBe(0);
  expect(h.hookReady).toBe(420);
  advance(w, 7);
  expect(w.untargetableFrom(h, e)).toBe(false);
  expect(e.rooted).toBeGreaterThan(w.tick);
  w.damage(e, h, 40, 'magic', 'spell');
  expect(h.hookReady).toBe(340);
});

it('bounces Nami W exactly three times without reusing a recipient', () => {
  const { w, h, ally, e, other } = statParityArena('nami', 'lux', 'ashe');
  w.place(ally, { x: 8100, y: 7800 });
  h.hp -= 130; ally.hp -= 120;
  const initial = [h.hp, ally.hp, e.hp, other.hp];
  expect(w.skills.cast(h, { slot: 'W', targetUnitId: ally.id })).toBe(true);
  advance(w, 6);
  expect(ally.hp - initial[1]!).toBe(55);
  expect(e.hp).toBe(initial[2]);
  advance(w, 10);
  expect(e.hp).toBeLessThan(initial[2]!);
  expect(h.hp).toBe(initial[0]);
  advance(w, 12);
  expect(h.hp - initial[0]!).toBeGreaterThan(30);
  expect(other.hp).toBe(initial[3]);
  expect(ally.marks.surging_tides).toBeDefined();
});

it('Nunu cannot overlap E volleys and pays a single cooldown and mana cost for all nine shots', () => {
  const { w, h, e } = statParityArena('nunu', 'darius');
  const order = { slot: 'E' as const, targetPos: e.position };
  expect(w.skills.cast(h, order)).toBe(true);
  const cd = h.skills.E.cooldownTicks, mana = h.mana;
  for (let i = 1; i <= 3; i++) {
    advance(w, 1);
    expect(w.skills.cast(h, order)).toBe(false);
    advance(w, 8);
    expect(w.skills.cast(h, order)).toBe(i < 3);
  }
  expect(h.skills.E.cooldownTicks).toBe(cd - 27);
  expect(h.mana).toBeGreaterThanOrEqual(mana);
  expect(h.skills.E.stage).toBe(0);
  advance(w, 34);
  expect(e.rooted).toBeGreaterThan(w.tick);
});

it('Nunu can release Absolute Zero once, without stacking the shield or damaging twice at full duration', () => {
  const { w, h, e } = statParityArena('nunu', 'darius');
  expect(w.skills.cast(h, { slot: 'R' })).toBe(true);
  const start = h.shield, cd = h.skills.R.cooldownTicks;
  advance(w, 15);
  expect(e.healthDamageTaken).toBe(0);
  expect(w.skills.cast(h, { slot: 'R' })).toBe(true);
  advance(w, 1);
  const damage = e.healthDamageTaken;
  expect(damage).toBeGreaterThan(0);
  expect(h.skills.R.cooldownTicks).toBe(cd - 16);
  expect(h.skills.R.stage).toBe(0);
  expect(w.skills.cast(h, { slot: 'R' })).toBe(false);
  advance(w, 30);
  expect(h.shield).toBeGreaterThan(0);
  expect(h.shield).toBeLessThan(start);
  advance(w, 32);
  expect(h.shield).toBe(0);
  expect(e.healthDamageTaken).toBe(damage);
});

it('Renekton E opens even on a lethal hit, finishes the first dash and spends fury only on Dice', () => {
  const { w, h, e, other } = statParityArena('renekton', 'darius');
  e.hp = 1;
  h.mana = 50;
  const end = { ...h.position };
  expect(w.skills.cast(h, { slot: 'E', targetPos: e.position })).toBe(true);
  advance(w, 3);
  expect(e.hp).toBe(0);
  expect(h.skills.E.stage).toBe(1);
  expect(h.mana).toBe(60);
  expect(w.skills.cast(h, { slot: 'E', targetPos: end })).toBe(false);
  advance(w, 3);
  w.place(other, { x: 7850, y: 8000 });
  const cd = h.skills.E.cooldownTicks;
  expect(w.skills.cast(h, { slot: 'E', targetPos: end })).toBe(true);
  advance(w, 6);
  expect(h.skills.E.cooldownTicks).toBe(cd - 6);
  expect(h.mana).toBe(10);
  expect(other.marks.dice?.payload).toBe(2500);
  expect(other.armorStacks).toBe(0);
  expect(w.skills.cast(h, { slot: 'E', targetPos: end })).toBe(false);
  advance(w, 80);
  expect(other.marks.dice).toBeUndefined();
});

it('Syndra must lift an available object before W can throw, with one mana payment and one impact', () => {
  const { w, h, e } = statParityArena('syndra', 'darius');
  const order = { slot: 'W' as const, targetPos: e.position };
  const mana = h.mana;
  expect(w.skills.cast(h, order)).toBe(false);
  expect(h.mana).toBe(mana);
  expect(h.skills.W.cooldownTicks).toBe(0);
  w.skills.cast(h, { slot: 'Q', targetPos: e.position });
  expect(w.skills.cast(h, order)).toBe(false);
  advance(w, 13);
  const hp = e.healthDamageTaken;
  expect(w.skills.cast(h, order)).toBe(true);
  const after = h.mana;
  expect(h.skills.W.stage).toBe(1);
  expect(w.skills.cast(h, order)).toBe(false);
  advance(w, 4);
  expect(w.skills.cast(h, order)).toBe(false);
  advance(w, 1);
  expect(e.healthDamageTaken).toBe(hp);
  expect(w.skills.cast(h, order)).toBe(true);
  expect(h.mana).toBe(after);
  expect(h.skills.W.stage).toBe(0);
  advance(w, 5);
  expect(e.slow).toBeGreaterThan(w.tick);
  expect(e.healthDamageTaken).toBeGreaterThan(hp);
  expect(w.deployables.find(d => d.owner === h)?.attachedTo).toBeUndefined();
  expect(w.skills.cast(h, order)).toBe(false);
});

it('Syndra W drops a live minion on timeout or death without leaving it invulnerable', () => {
  for (const death of [true, false]) {
    const { w, h, e } = statParityArena('syndra', 'darius');
    const m = spawnMinion(w, 'red', 'mid', 'melee', { x: 7740, y: 8000 });
    w.fog.refresh();
    expect(w.skills.cast(h, { slot: 'W', targetUnitId: m.id })).toBe(true);
    advance(w, 2);
    expect(w.observation(h.seatId).sense.minions.some(x => x.id === m.id)).toBe(false);
    expect(w.fog.visibleTo(h, m)).toBe(false);
    expect(w.damage(h, m, 20, 'true')).toBe(0);
    if (death) w.damage(e, h, 10000, 'true');
    else advance(w, 99);
    expect(h.skills.W.stage).toBe(0);
    expect(m.marks.force_of_will).toBeUndefined();
    expect(w.enemiesIn(h, h.position, 300)).toContain(m);
    advance(w, 1);
    expect(w.observation(e.seatId).sense.minions.some(x => x.id === m.id)).toBe(true);
    expect(w.observation(h.seatId).sense.minions.some(x => x.id === m.id)).toBe(!death);
    expect(w.damage(h, m, 20, 'true')).toBe(20);
  }
});

it('Syndra can buffer a Q-E stun beyond the cone and the sphere stays where pushed', () => {
  const {w,h,e}=statParityArena('syndra','darius');
  h.stacks.splinters=80;
  w.place(e,{x:8700,y:8000});
  w.skills.cast(h,{slot:'Q',targetPos:{x:8000,y:8000}});
  advance(w,3);
  w.skills.cast(h,{slot:'E',targetPos:e.position});
  advance(w,7);
  expect(e.healthDamageTaken).toBe(0);
  advance(w,12);
  expect(e.stunned).toBeGreaterThan(w.tick);
  expect(e.revealedUntil).toBeGreaterThanOrEqual(e.stunned);
  expect(e.position.x).toBeGreaterThan(8700);
  const orb=w.deployables.find(d=>d.owner===h)!;
  w.place(h,{x:6800,y:8000});
  advance(w,5);
  expect(orb.position.x).toBe(8800);
  expect(orb.attachedTo).toBeUndefined();
  advance(w,e.stunned-w.tick-1);
  expect(w.skills.slowBps(e)).toBe(0);
  advance(w,1);
  expect(w.skills.slowBps(e)).toBe(7000);
  expect(e.slow-w.tick).toBe(25);
});

it('Syndra Q unlocks two charges with the correct recharge, and R uses three plus nearby unheld spheres', () => {
  const { w, h, e } = statParityArena('syndra', 'darius');
  h.stacks.splinters = 40;
  refresh(h, w.tick);
  expect(h.skills.Q.charges).toBe(2);
  w.skills.cast(h, { slot: 'Q', targetPos: e.position });
  expect(h.skills.Q.rechargeTicks).toBe(Math.round(140 * 100 / 110));
  expect(h.skills.Q.cooldownTicks).toBe(25);
  advance(w, 13);
  w.deploy(h, 'orb', { x: 11000, y: 8000 }, 100, 120);
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: e.id })).toBe(true);
  advance(w, 28);
  expect(w.deployables.filter(d => d.owner === h && d.hp)).toHaveLength(5);
  expect(h.stacks.splinters).toBe(41);
  expect(e.marks.splinter_lockout).toBeDefined();
});

it('Rocket Jump lands at the selected short distance, slows and adds the final stack, and takedowns reset it', () => {
  const { w, h, e, ally } = statParityArena('tristana', 'darius');
  const to = { ...e.position };
  w.skills.cast(h, { slot: 'E', targetUnitId: e.id });
  for (let i = 0; i < 3; i++) basicAttack(w, h, e);
  expect(w.skills.cast(h, { slot: 'W', targetPos: to })).toBe(true);
  advance(w, 6);
  expect(h.position).toEqual(to);
  expect(e.slow).toBeGreaterThan(w.tick);
  expect(h.skills.W.cooldownTicks).toBe(0);
  h.skills.W.cooldownTicks = 120;
  w.damage(ally, e, 3000, 'true');
  expect(h.skills.W.cooldownTicks).toBe(0);
});

it('lets Vex R cross a minion, stop on the first champion and reset for 12 seconds after a takedown', () => {
  const { w, h, e, other } = statParityArena('vex', 'lux');
  const minion = spawnMinion(w, 'red', 'mid', 'melee', { x: 7750, y: 8000 });
  w.place(e, { x: 8200, y: 8000 }); w.place(other, { x: 8650, y: 8000 });
  expect(w.skills.cast(h, { slot: 'R', targetPos: e.position })).toBe(true);
  const cd = h.skills.R.cooldownTicks;
  advance(w, 14);
  expect(minion.hp).toBeLessThan(minion.maxHp);
  expect(h.recasts.R?.target).toBe(e);
  expect(other.hp).toBe(other.maxHp);
  expect(w.skills.cast(h, { slot: 'R' })).toBe(true);
  advance(w, 6);
  expect(h.position).toEqual(e.position);
  w.damage(h, e, 5000, 'true');
  expect(h.skills.R.cooldownTicks).toBe(0);
  advance(w, 240);
  expect(h.skills.R.cooldownTicks).toBe(cd - w.tick);
});

it('uses terrain for Zeri E and empowers Q with pierce instead of empowering her ordinary attack', () => {
  const { w, h, e, other } = statParityArena('zeri', 'lux');
  w.place(h, { x: 3000, y: 8250 });
  expect(w.skills.cast(h, { slot: 'E', targetPos: { x: 4600, y: 8250 } })).toBe(true);
  expect(h.dash?.end.x).toBeGreaterThan(4100);
  advance(w, h.dash!.remaining);
  expect(w.nav.isWalkable(h.position)).toBe(true);
  expect(h.empower).toBeNull();
  w.place(e, { x: h.position.x + 200, y: 8250 }); w.place(other, { x: h.position.x + 480, y: 8250 });
  const hp = other.hp, cd = h.skills.E.cooldownTicks;
  expect(w.skills.cast(h, { slot: 'Q', targetPos: other.position })).toBe(true);
  advance(w, 8);
  expect(e.hp).toBeLessThan(e.maxHp);
  expect(other.hp).toBeLessThan(hp);
  expect(h.skills.E.cooldownTicks).toBe(cd - 18);
});

it('Ambessa Q requires contact and respects the Q2 delay and nearest target', () => {
  const { w, h, e, other } = highHealthDuel('ambessa');
  // The second target in this fixture is Pyke, who cannot gain bonus health.
  e.items = {}; refresh(e, w.tick); e.hp = e.maxHp;
  place(w, other, 7730);
  cast(w, h, 'Q', undefined, e.position);
  advance(w, 5);
  expect(h.skills.Q.stage).toBe(1);
  advance(w, 3);
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(false);
  advance(w, 7);
  const far = e.hp, near = other.hp;
  h.mana = 69;
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(false);
  expect(h.mana).toBe(69);
  h.mana = 70;
  cast(w, h, 'Q', undefined, e.position);
  expect(h.mana).toBe(0);
  advance(w, 5);
  expect(near - other.hp).toBeGreaterThan(far - e.hp);
  expect(h.skills.Q.stage).toBe(0);
});

it('Anivia W scales and her egg closes the storm, blocks spells, items and summoners', () => {
  const { w, h, e } = highHealthDuel('anivia');
  h.skills.W.rank = 5;
  cast(w, h, 'W', undefined, { x: 8050, y: 8000 });
  const wall = w.skills.barriers[0]!;
  expect(Math.abs(wall.a.y - wall.b.y)).toBe(800);
  cast(w, h, 'R', undefined, e.position);
  advance(w, 12);
  w.damage(e, h, 99999, 'true');
  expect(h.stacks.eggnivia_until).toBeGreaterThan(w.tick);
  expect(h.skills.R.stage).toBe(0);
  expect(h.skills.R.cooldownTicks).toBeGreaterThan(0);
  expect(w.skills.cast(h, { slot: 'SUMMONER_2' })).toBe(false);
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(false);
});

it('Anivia storm grows, chills only when mature, drains mana until cancelled and starts CD on stop', () => {
  const { w, h, e } = highHealthDuel('anivia');
  const hits: number[] = [];
  e.afterHit = (_w, _s, damage) => { hits.push(damage); };
  cast(w, h, 'R', undefined, e.position);
  const start = h.mana;
  advance(w, 13);
  expect(e.marks.anivia_chilled).toBeUndefined();
  expect(h.mana).toBeLessThan(start);
  advance(w, 21);
  expect(e.marks.anivia_chilled).toBeDefined();
  expect(hits.at(-1)).toBeGreaterThan(hits[0]! * 2);
  const pulses = hits.length;
  cast(w, h, 'R');
  expect(hits).toHaveLength(pulses + 1);
  expect(h.skills.R.cooldownTicks).toBeGreaterThan(0);
  expect(w.skills.fields.some(f => f.owner === h && f.slot === 'R')).toBe(false);
  expect(w.skills.cast(h, { slot: 'R', targetPos: e.position })).toBe(false);
});

it('Featherstorm blocks new attacks and pending impacts, then drops five recallable feathers', () => {
  const { w, h, e } = statParityArena('xayah', 'ashe');
  expect(w.skills.cast(h, { slot: 'E' })).toBe(false);
  cast(w, e, 'AA', h);
  advance(w, 1);
  cast(w, h, 'R', e);
  const hp = h.hp;
  expect(w.untargetableFrom(h, e)).toBe(true);
  advance(w, 10);
  expect(w.skills.cast(h, { slot: 'E' })).toBe(false);
  expect(w.deployables.filter(d => d.hp && d.owner === h)).toHaveLength(0);
  advance(w, 14);
  expect(h.hp).toBe(hp);
  expect(w.untargetableFrom(h, e)).toBe(true);
  expect(w.deployables.filter(d => d.hp && d.owner === h)).toHaveLength(5);
  advance(w, 1);
  expect(w.untargetableFrom(h, e)).toBe(false);
  cast(w, h, 'E');
  advance(w, 6);
  expect(e.rooted).toBe(0);
  expect(w.skills.missiles.some(m => m.owner === h && m.returnToCaster)).toBe(true);
  advance(w, 5);
  expect(e.rooted).toBeGreaterThan(w.tick);
});

it('Gwen keeps one mist recenter and 1, 3, 5 needles with a single cooldown', () => {
  const { w, h, e } = statParityArena('gwen', 'ashe'); place(w, e, 8250);
  cast(w, h, 'W'); expect(w.untargetableFrom(h, e)).toBe(true);
  advance(w, 11); cast(w, h, 'W'); expect(w.skills.cast(h, { slot: 'W' })).toBe(false);
  const shots = vi.spyOn(w.skills, 'launch');
  for (const count of [1, 4, 9]) {
    cast(w, h, 'R', e); advance(w, 11);
    expect(w.skills.cast(h, { slot: 'R', targetUnitId: e.id, targetPos: e.position })).toBe(false); advance(w, 10);
    expect(shots.mock.calls.filter(a => a[0] === h && a[4]?.slot === 'R')).toHaveLength(count);
  }
  advance(w, 10); expect(w.untargetableFrom(h, e)).toBe(false);
});

it('Jarvan Q still launches across the flag during R without replacing Cataclysm or losing its walls', () => {
  const { w, h, e } = highHealthDuel('jarvan_iv');
  cast(w, h, 'E', undefined, e.position);
  advance(w, 2);
  cast(w, h, 'R', e);
  advance(w, 4);
  const leap = h.dash;
  expect(leap?.unstoppable).toBe(true);
  cast(w, h, 'Q', undefined, e.position);
  expect(w.skills.missiles.some(m => m.token.slot === 'Q' && m.owner === h)).toBe(true);
  expect(h.dash).toBe(leap);
  advance(w, 6);
  expect(w.skills.barriers.filter(b => b.slot === 'R' && b.owner === h)).toHaveLength(16);
  expect(e.marks.dragon_strike).toBeDefined();
});

it('Jarvan W scales with nearby champions, R accepts only an enemy champion and can drop its own walls', () => {
  const { w, h, e, other } = highHealthDuel('jarvan_iv');
  place(w, other, 7860, 8210);
  cast(w, h, 'W');
  expect(h.shield).toBe(Math.round(60 + 0.026 * h.maxHp));
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: h.id })).toBe(false);
  cast(w, h, 'R', e);
  advance(w, 12);
  expect(w.skills.cast(h, { slot: 'R' })).toBe(false);
  advance(w, 18);
  expect(w.skills.barriers).toHaveLength(16);
  const mp = h.mana, cd = h.skills.R.cooldownTicks;
  cast(w, h, 'R');
  expect(h.skills.R.cooldownTicks).toBe(cd);
  expect(h.mana).toBe(mp);
  expect(w.skills.barriers).toHaveLength(0);
  expect(w.nav.forSide(e.side).clear(e.position, { x: e.position.x + 700, y: e.position.y })).toBe(true);
});

it('Mel only pays for R when a hero is marked, and refunds Q once per volley', () => {
  const { w, h, e } = statParityArena('mel', 'ashe'); const mp = h.mana;
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: e.id, targetPos: e.position })).toBe(false); expect(h.mana).toBe(mp);
  w.damage(h, e, 30, 'magic', 'proc');
  expect(e.marks.overwhelm_B1).toBeUndefined();
  cast(w, h, 'Q', e);
  const cd = h.skills.Q.cooldownTicks; advance(w, 22);
  expect(h.skills.Q.cooldownTicks).toBe(cd - 22 - 10);
  expect(e.marks.overwhelm_B1?.stacks).toBe(6);
  cast(w, h, 'R');
});

it('Milio E has a static half-second lock independent of recharge haste and caps both effects at two stacks', () => {
  const { w, h, ally } = highHealthDuel('milio');
  place(w, ally, 7400);
  h.items = { abilityHaste: 100 };
  cast(w, h, 'E', ally);
  expect(h.skills.E.cooldownTicks).toBe(10);
  expect(h.skills.E.rechargeTicks).toBe(170);
  advance(w, 8);
  expect(w.skills.cast(h, { slot: 'E', targetUnitId: ally.id })).toBe(false);
  advance(w, 7);
  cast(w, h, 'E', ally);
  expect(ally.fastBps).toBe(2400);
  expect(h.skills.E.charges).toBe(0);
  expect(ally.shield).toBe(90);
  advance(w, 51);
  expect(ally.fastBps).toBe(0);
  expect(ally.shield).toBe(0);
});

it('Pantheon cannot automatically fire a held spear or land a leap that was interrupted on the ground', () => {
  const { w, h, e } = highHealthDuel('pantheon');
  cast(w, h, 'Q', undefined, e.position);
  advance(w, 83);
  expect(h.charge).toBeNull();
  expect(e.hp).toBe(e.maxHp);
  expect(h.skills.Q.cooldownTicks).toBeGreaterThan(190);
  expect(h.stacks.mortal_will).toBe(5);
  cast(w, h, 'R', undefined, e.position);
  advance(w, 16);
  h.stunned = w.tick + 4;
  advance(w, 76);
  expect(h.position.x).toBe(7600);
  expect(h.skills.R.cooldownTicks).toBeLessThan(600);
  expect(e.hp).toBe(e.maxHp);
});

it('Pantheon tap refunds cooldown, hold pierces at reduced damage and low-health targets take execute damage', () => {
  const { w, h, e, other } = highHealthDuel('pantheon');
  h.stacks.mortal_will = 0;
  const fire = (delay: number) => {
    h.skills.Q.cooldownTicks = 0;
    cast(w, h, 'Q', undefined, e.position);
    advance(w, delay);
    cast(w, h, 'Q', undefined, e.position);
  };
  let hp = e.hp;
  fire(2);
  expect(h.skills.Q.cooldownTicks).toBeLessThan(90);
  expect(e.hp).toBeLessThan(hp);
  const normal = hp - e.hp;
  place(w, other, 8330);
  const hp2 = other.hp;
  fire(8);
  expect(h.skills.Q.cooldownTicks).toBeGreaterThan(120);
  advance(w, 14);
  expect(hp2 - other.hp).toBeGreaterThan(0);
  expect(hp2 - other.hp).toBeLessThan(normal);
  e.hp = 600; hp = e.hp;
  fire(2);
  expect(hp - e.hp).toBeGreaterThan(normal * 1.8);
});

it('Soul Shackles only pays the delayed hit and stun on unbroken chains', () => {
  const { w, h, e, other } = statParityArena('morgana', 'ashe');
  place(w, other, 7800); cast(w, h, 'R');
  expect(e.hp).toBeLessThan(e.maxHp); expect(other.hp).toBeLessThan(other.maxHp);
  const initial = e.hp;
  place(w, other, 8700); advance(w, 2); place(w, other, 7800); advance(w, 58);
  expect(e.hp).toBeLessThan(initial); expect(e.stunned).toBe(90); expect(other.stunned).toBe(0);
});

it('Whirling Death turns on a champion and a manual recast, without duplicating its cooldown', () => {
  for (const manual of [false, true]) {
    const { w, h, e } = statParityArena('draven', 'ashe');
    const hits = vi.spyOn(w, 'damage');
    if (manual) place(w, e, 8400);
    cast(w, h, 'R', e);
    const cd = h.skills.R.cooldownTicks, mp = h.mana;
    advance(w, 11);
    if (manual) {
      cast(w, h, 'R', e);
      expect(w.skills.cast(h, { slot: 'R', targetUnitId: e.id, targetPos: e.position })).toBe(false);
      expect(h.skills.R.cooldownTicks).toBe(cd - 11); expect(h.mana).toBe(mp);
    }
    advance(w, 32);
    expect(hits.mock.calls.filter(a => a[0] === h && a[1] === e && a[6]?.slot === 'R')).toHaveLength(manual ? 0 : 2);
    expect(w.skills.missiles.filter(m => m.owner === h)).toHaveLength(0);
  }
});

it('Wukong R gives eight pulses and one knockup per cast with a locked, free second spin', () => {
  const { w, h, e } = highHealthDuel('wukong');
  let hits = 0;
  e.afterHit = () => { hits++; };
  cast(w, h, 'R');
  advance(w, 7);
  expect(h.skills.R.stage).toBe(1);
  expect(w.skills.cast(h, { slot: 'R' })).toBe(false);
  advance(w, 35);
  expect(hits).toBe(8);
  expect(w.skills.cast(h, { slot: 'R' })).toBe(false);
  advance(w, 18);
  const before = h.mana;
  cast(w, h, 'R');
  expect(h.mana).toBe(before);
  advance(w, 42);
  expect(hits).toBe(16);
  expect(w.skills.cast(h, { slot: 'R' })).toBe(false);
});

it('Wukong leaves the shadow behind and mirrors a spin, with at most one knockup per target', () => {
  const { w, h, e } = highHealthDuel('wukong');
  const from = { ...h.position };
  place(w, e, 7650);
  cast(w, h, 'W', undefined, { x: 7300, y: 8000 });
  advance(w, 7);
  expect(w.summons.find(s => s.kind === 'shadow')?.position).toEqual(from);
  cast(w, h, 'R');
  advance(w, 19);
  expect(e.hp).toBeLessThan(e.maxHp);
  expect(w.events.filter(ev => ev.kind === 'airborne' && ev.targetId === e.id)).toHaveLength(1);
});

it('Wukong stops the current spin before another R can start the second', () => {
  const { w, h, e } = highHealthDuel('wukong');
  const hits: number[] = [];
  e.afterHit = () => hits.push(w.tick);
  cast(w, h, 'R');
  advance(w, 12);
  const cd = h.skills.R.cooldownTicks;
  cast(w, h, 'R');
  expect(h.skills.R.cooldownTicks).toBe(cd);
  expect(h.skills.R.stage).toBe(2);
  const count = hits.length;
  advance(w, 19);
  expect(hits).toHaveLength(count);
  expect(w.skills.cast(h, { slot: 'R' })).toBe(false);
  advance(w, 1);
  cast(w, h, 'R');
  advance(w, 12);
  expect(hits.length).toBeGreaterThan(count);
  cast(w, h, 'R');
  expect(h.skills.R.stage).toBe(0);
  expect(w.skills.cast(h, { slot: 'R' })).toBe(false);
});

it('one Wukong clone cannot keep pulsing the old Cyclone under the second one', () => {
  const { w, h } = highHealthDuel('wukong');
  const mirrors = () => w.skills.zones.filter(f => f.owner === h && f.slot === 'R' && !f.zone?.spec.followCaster);
  cast(w, h, 'R');
  advance(w, 1);
  cast(w, h, 'W', undefined, { x: 7350, y: 8000 });
  advance(w, 22);
  expect(mirrors()).toHaveLength(1);
  cast(w, h, 'R');
  advance(w, 1);
  expect(mirrors().length).toBe(1);
  const clone = w.summons.find(d => d.kind === 'shadow')!;
  clone.hp = 0;
  advance(w, 1);
  expect(mirrors().length).toBe(0);
  expect(w.skills.zones.some(f => f.owner === h && f.zone?.spec.followCaster)).toBe(true);
});

it.each([3, 20, 82])('Keeper’s Verdict distinguishes tap, charged release and timeout at tick %i', hold => {
  const { w, h, e } = statParityArena('poppy', 'ashe'); e.stats.armor = 0;
  cast(w, h, 'R', e); advance(w, hold);
  expect(e.hp).toBe(e.maxHp);
  if (hold > 80) { expect(h.charge).toBeNull(); expect(h.skills.R.cooldownTicks).toBeLessThanOrEqual(600); return; }
  cast(w, h, 'R', e);
  if (hold < 10) { expect(e.maxHp - e.hp).toBe(100); expect(e.airborneUntil - w.tick).toBe(20); return; }
  expect(e.maxHp - e.hp).toBe(200); expect(e.stasis).toBeGreaterThan(w.tick);
  advance(w, 42); expect(e.position.x).toBeGreaterThan(8000); expect(e.position.y).toBeGreaterThan(8000);
  expect(e.stasis).toBeLessThanOrEqual(w.tick);
});

it.each([true, false])('Hero’s Entrance uses one fixed center even when its ally dies (%s)', dies => {
  const { w, h, e, ally, other } = statParityArena('galio', 'ashe', 'xayah');
  place(w, ally, 7940); place(w, other, 9060);
  cast(w, h, 'R', ally); expect(ally.shield).toBeGreaterThan(1);
  if (dies) w.damage(e, ally, 9999, 'true', 'attack'); else place(w, ally, 9000);
  advance(w, 57);
  expect(Math.abs(h.position.x - 7940)).toBeLessThan(100);
  expect(e.airborneUntil).toBeGreaterThan(w.tick); expect(e.hp).toBeLessThan(e.maxHp);
  expect(other.hp).toBe(other.maxHp); expect(other.airborneUntil).toBe(0);
});

it('Renekton cannot Dice after missing Slice or after the recast window closes', () => {
  for (const connect of [false,true]) {
    const {w,h,e}=statParityArena('renekton','darius');
    h.mana=50;
    const aim = connect ? e.position : {x:7150,y:8000};
    expect(w.skills.cast(h,{slot:'E',targetPos:aim})).toBe(true);
    advance(w,7);
    expect(!!h.skills.E.stage).toBe(connect);
    expect(h.mana).toBe(connect ? 60 : 50);
    if (connect) advance(w,80);
    expect(w.skills.cast(h,{slot:'E',targetPos:e.position})).toBe(false);
    expect(h.mana).toBeGreaterThanOrEqual(50);
  }
});

it('Nunu E shatters on the first enemy and cannot pierce targets behind the splash', () => {
  const {w,h,e,other}=statParityArena('nunu','darius');
  w.place(e,{x:7800,y:8000});
  w.place(other,{x:8150,y:8000});
  const minion=spawnMinion(w,'red','mid','melee',{x:7850,y:8000});
  minion.stunned=100;
  expect(w.skills.cast(h,{slot:'E',targetPos:other.position})).toBe(true);
  advance(w,15);
  expect(e.healthDamageTaken).toBeGreaterThan(0);
  expect(w.skills.slowBps(e)).toBe(3000);
  expect(minion.hp).toBeLessThan(minion.maxHp);
  expect(other.healthDamageTaken).toBe(0);
});

it('one Nunu E hit marks a champion for the delayed root, three are needed for the slow', () => {
  const {w,h,e}=statParityArena('nunu','darius');
  expect(w.skills.cast(h,{slot:'E',targetPos:e.position})).toBe(true);
  advance(w,4);
  const damage=e.healthDamageTaken;
  expect(damage).toBeGreaterThan(0);
  w.place(e,{x:7600,y:8350});
  advance(w,26);
  expect(e.healthDamageTaken).toBe(damage);
  expect(e.slow).toBe(0);
  advance(w,30);
  expect(e.rooted).toBeGreaterThan(w.tick);
  expect(e.healthDamageTaken).toBeGreaterThan(damage);
});

it('Syndra W releases existing tower and minion locks so the next shot hits a valid target', () => {
  const {w,h}=statParityArena('syndra','darius');
  const tower=w.turrets.find(s=>s.id==='blue-mid-outer')!;
  const at=(n:number)=>({x:tower.position.x+n,y:tower.position.y});
  w.place(h,at(350));
  const first=spawnMinion(w,'red','mid','siege',at(300));
  const next=spawnMinion(w,'red','mid','melee',at(460));
  const ally=spawnMinion(w,'blue','mid','melee',at(270));
  updateBattlefield(w);
  expect(tower.target).toBe(first);
  ally.target=first;
  w.fog.refresh();
  const hp=first.hp, nextHp=next.hp;
  expect(w.skills.cast(h,{slot:'W',targetUnitId:first.id})).toBe(true);
  expect(towerTarget(w,tower)).toBe(next);
  advance(w,1);
  expect(ally.target).not.toBe(first);
  expect(first.target).toBeNull();
  expect(tower.target).not.toBe(first);
  advance(w,tower.nextAttack-w.tick);
  expect(tower.target).toBe(next);
  expect(first.hp).toBe(hp);
  expect(next.hp).toBeLessThan(nextHp);
});

it('Syndra E caps a direct push and never charges twice for the cone and a pushed sphere', () => {
  const {w,h,e,other}=statParityArena('syndra','darius');
  w.place(e,{x:8200,y:8000});
  w.place(other,{x:8200,y:8200});
  w.deploy(h,'orb',{x:8000,y:8000},100,120);
  expect(w.skills.cast(h,{slot:'E',targetPos:e.position})).toBe(true);
  const damage=e.healthDamageTaken;
  advance(w,12);
  expect(e.healthDamageTaken).toBe(damage);
  expect(e.stunned).toBeGreaterThan(w.tick);
  expect(Math.hypot(other.position.x-7600,other.position.y-8000)).toBeLessThanOrEqual(801);
});

it('Abyssal Dive channels then hits the selected landing site, carries an ally and refunds only once', () => {
  const { w, h, e, other, ally } = statParityArena('tahm_kench', 'annie');
  place(w, e, 8290);
  place(w, other, 8350, 8050);
  place(w, ally, 7690);
  cast(w, h, 'R', ally);
  cast(w, h, 'W', e);
  const paid = h.mana, cd = h.skills.W.cooldownTicks;
  advance(w, 22);
  expect(h.position.x).toBeLessThan(7700);
  expect(e.airborneUntil).toBe(0);
  advance(w, 10);
  expect(h.position.x).toBeCloseTo(8290, -2);
  expect(ally.carriedBy).toBe(h);
  expect(ally.position.x).toBeCloseTo(h.position.x, -2);
  expect(e.airborneUntil).toBeGreaterThan(w.tick);
  expect(other.airborneUntil).toBeGreaterThan(w.tick);
  expect(h.skills.W.cooldownTicks).toBe(cd - 32 - Math.round(cd * .4));
  expect(h.mana).toBeGreaterThan(paid + 10);
});

it('records control on the final channel tick so an interrupted dive has no replay impact', () => {
  const { w, h, e } = statParityArena('tahm_kench', 'pantheon');
  const start = w.tick;
  w.later(27, () => hardControl(w, e, h, 'stun', 10));
  cast(w, h, 'W', e);
  expect(h.skills.W.activeUntil).toBe(start + 27);
  advance(w, 42);
  expect(h.position.x).toBe(7600);
  expect(e.airborneUntil).toBe(0);
  expect(w.events.filter(v => v.kind === 'channel_interrupted')).toMatchObject([
    { tick: start + 27, startedTick: start, reason: 'control', seatId: h.seatId, slot: 'W' },
  ]);
});

it('Abyssal Dive is interrupted by enemy control and Thick Skin cannot spend an empty bar', () => {
  const { w, h, e } = statParityArena('tahm_kench', 'sett');
  expect(w.skills.cast(h, { slot: 'E' })).toBe(false);
  cast(w, h, 'W', e);
  advance(w, 5);
  hardControl(w, e, h, 'stun', 5);
  advance(w, 36);
  expect(h.position.x).toBe(7600);
  expect(e.airborneUntil).toBe(0);
  w.damage(e, h, 200, 'true', 'spell');
  cast(w, h, 'E');
  expect(h.shield).toBe(30);
  expect(h.stacks.grey).toBe(0);
});

it('Blighted Quiver has a one-second cancel cooldown unless a Q charge commits it', () => {
  for (const mode of ['cancel','expire','shot','timeout']) {
    const {w,h,e}=statParityArena('varus','sett');
    cast(w, h, 'W');
    expect(w.skills.cast(h, { slot: 'W' })).toBe(false);
    if (mode==='expire') advance(w,110);
    if (mode==='cancel') {
      advance(w,20);
      cast(w, h, 'W');
    }
    if (mode==='shot' || mode==='timeout') {
      advance(w,100);
      cast(w, h, 'Q', e);
      advance(w,mode==='shot'?26:80);
      if (mode==='shot') cast(w, h, 'Q', e);
      expect(h.skills.W.cooldownTicks).toBe(h.spec.kit.W.cooldownTicksByRank[0]);
    } else expect(h.skills.W.cooldownTicks).toBe(20);
    expect(h.skills.W.activeUntil).toBeUndefined();
    expect(h.skills.W.stage).toBe(0);
  }
});

it('a selected landing zone still resolves when the anchor enters stasis', () => {
  const { w, h, ally, e } = statParityArena('galio', 'vi');
  place(w, ally, 8210);
  cast(w, h, 'R', ally);
  setStasis(w, ally, 80);
  advance(w, 56);
  expect(h.position.x).toBe(8210);
  expect(e.airborneUntil).toBeGreaterThan(w.tick);
});

it('an allied passenger can leave after one second and a manual release respects the chosen fountain location', () => {
  for (const voluntary of [true, false]) {
    const { w, h, ally } = statParityArena('tahm_kench', 'annie');
    const home = RIFT_MAP_SPEC.bases.blue.fountain.center;
    w.place(h, home); w.place(ally, { x: home.x + 180, y: home.y }); w.fog.refresh();
    cast(w, h, 'R', ally);
    advance(w, 19);
    expect(w.skills.cast(h, { slot: 'R' })).toBe(false);
    if (voluntary) {
      w.step({ onTick: seat => ({ action: seat === ally.seatId
        ? { move: { mode: 'step_dir' as const, dir: { x: 1000, y: 0 } } } : {}, elapsedMs: 0 }) });
      expect(ally.position.x).toBeGreaterThan(home.x);
    } else {
      advance(w, 1);
      expect(w.skills.cast(h, { slot: 'R', targetPos: home })).toBe(true);
      expect(w.inFountain(ally)).toBe(true);
    }
    expect(ally.carriedBy).toBeUndefined();
    const first = ally.shield;
    advance(w, 10);
    expect(ally.shield).toBeLessThan(first);
  }
});

it('full Durand charge can be held, blocks attacks, taunts in all directions and does not hit minions', () => {
  const { w, h, e, other } = statParityArena('galio', 'annie');
  place(w, e, 7980); place(w, other, 7250);
  const m = spawnMinion(w, 'red', 'mid', 'melee', { x: 7810, y: 8000 });
  cast(w, h, 'W');
  advance(w, 28);
  expect(h.charge?.slot).toBe('W');
  expect(w.skills.cast(h, { slot: 'AA', targetUnitId: m.id })).toBe(false);
  const before = m.hp;
  cast(w, h, 'W');
  expect(e.taunted).toBe(w.tick + 30);
  expect(other.taunted).toBe(e.taunted);
  expect(m.hp).toBe(before);
});

it('Vi scales Q range with hold time, stops at the first champion and never dashes on timeout', () => {
  for (const [hold, reach] of [[1, 250], [13, 488], [25, 725], [35, 725], [80, 0]] as const) {
    const { w, h, e, other } = statParityArena('vi', 'annie');
    place(w, e, 8050); place(w, other, 8280);
    cast(w, h, 'Q', e);
    advance(w, hold);
    if (hold < 80) {
      cast(w, h, 'Q', e);
      expect(h.dash!.end.x).toBe(7600 + reach);
    } else expect(h.charge).toBeNull();
    advance(w, 10);
    if (!reach) expect(h.position.x).toBe(7600);
    expect(e.hp < e.maxHp).toBe(reach >= 488);
    expect(other.hp).toBe(other.maxHp);
  }
});

it('Grand Starfall fixes its landing point at cast time, restores five stacks and empowers exactly the next W', () => {
  const { w, h, e } = statParityArena('pantheon', 'sett');
  h.stacks.mortal_will = 0;
  const goal = {x: 8300, y: 8000};
  place(w, e, goal.x);
  expect(w.skills.cast(h, {slot: 'R', targetUnitId: e.id, targetPos: goal})).toBe(true);
  advance(w, 15); place(w, e, 8550);
  advance(w, 31);
  expect(w.untargetableFrom(h,e)).toBe(true);
  advance(w, 42);
  expect(h.position).toEqual(goal);
  expect(h.stacks.mortal_will).toBe(5);
  cast(w, h, 'W', e);
  expect(h.stacks.mortal_will).toBe(0);
  advance(w, 10);
  basicAttack(w,h,e);
  expect(h.stacks.mortal_will).toBe(3);
  basicAttack(w,h,e);
  expect(h.stacks.mortal_will).toBe(4);
});

it('Galio can be stopped on the ground, but enemy control cannot cancel an airborne entrance', () => {
  for (const late of [false, true]) {
    const {w,h,e,ally}=statParityArena('galio','sett');
    place(w,ally,8270);
    cast(w, h, 'R', ally);
    advance(w,late ? 30 : 10);
    hardControl(w,e,h,'stun',10);
    advance(w,50);
    expect(h.position.x>8100).toBe(late);
    expect(e.hp<e.maxHp).toBe(late);
  }
});
