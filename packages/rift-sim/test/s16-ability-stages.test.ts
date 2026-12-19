import { expect, it } from 'vitest';
import { spawnMinion } from '../src/battlefield.js';
import { basicAttack } from '../src/combat.js';
import { activeKit, refresh } from '../src/entities.js';
import { advance, statParityArena } from './fixtures.js';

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
  const { w, h, e } = statParityArena('syndra', 'darius');
  w.place(e, { x: 8700, y: 8000 });
  w.skills.cast(h, { slot: 'Q', targetPos: { x: 8000, y: 8000 } });
  advance(w, 3);
  w.skills.cast(h, { slot: 'E', targetPos: e.position });
  advance(w, 7);
  expect(e.healthDamageTaken).toBe(0);
  advance(w, 12);
  expect(e.stunned).toBeGreaterThan(w.tick);
  const orb = w.deployables.find(d => d.owner === h)!;
  w.place(h, { x: 6800, y: 8000 });
  advance(w, 5);
  expect(orb.position.x).toBeGreaterThan(8700);
  expect(orb.attachedTo).toBeUndefined();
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
