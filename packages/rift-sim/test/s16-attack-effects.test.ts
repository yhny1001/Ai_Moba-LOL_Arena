import { expect, it } from 'vitest';
import { spawnMinion } from '../src/battlefield.js';
import { basicAttack, estimate, shield } from '../src/combat.js';
import { advance, statParityArena } from './fixtures.js';

it('requires five distinct Trample pulses even in a crowd and spends the stun only on a champion', () => {
  const { w, h, e, other } = statParityArena('alistar', 'darius');
  w.tick = 599;
  advance(w, 1);
  w.place(other, { x: 7400, y: 8000 });
  expect(w.skills.cast(h, { slot: 'E' })).toBe(true);
  advance(w, 39);
  expect(h.stacks.trample).toBe(4);
  expect(h.empower).toBeNull();
  advance(w, 1);
  expect(h.empower?.token.slot).toBe('E');
  basicAttack(w, h, spawnMinion(w, 'red', 'mid', 'melee', e.position));
  expect(h.empower?.token.slot).toBe('E');
  basicAttack(w, h, e);
  expect(e.stunned - w.tick).toBe(20);
  expect(h.empower).toBeNull();
  advance(w, 12);
  expect(h.empower).toBeNull();
});

it('refreshes Amumu W on its original half-second cadence even with haste', () => {
  const { w, h, e } = statParityArena('amumu', 'darius');
  expect(w.skills.cast(h, { slot: 'W' })).toBe(true);
  advance(w, 16);
  h.skills.W.cooldownTicks = 0;
  const hp = e.hp;
  expect(w.skills.cast(h, { slot: 'W' })).toBe(true);
  expect(w.skills.zones).toHaveLength(1);
  expect(w.skills.zones[0]).toMatchObject({ impact: 20, expires: 76 });
  advance(w, 3);
  expect(e.hp).toBe(hp);
  advance(w, 1);
  expect(e.hp).toBeLessThan(hp);
  expect(e.marks.cursed_touch).toBeUndefined();
});

it('applies Tantrum flat physical mitigation up to half and refunds only on attacks', () => {
  const { w, h, e } = statParityArena('amumu', 'lux');
  h.skills.E.rank = 0;
  const physical = w.damage(e, h, 100, 'physical', 'spell');
  const magic = w.damage(e, h, 100, 'magic', 'spell');
  h.skills.E.rank = 1;
  h.skills.E.cooldownTicks = 100;
  expect(w.damage(e, h, 100, 'physical', 'attack')).toBe(physical - 5);
  expect(w.damage(e, h, 9, 'physical', 'spell')).toBe(3);
  expect(w.damage(e, h, 100, 'magic', 'spell')).toBe(magic);
  expect(h.skills.E.cooldownTicks).toBe(85);
});

it('requires four released attacks for Ashe Q, mirrors readiness and consumes mana once', () => {
  const { w, h, e } = statParityArena('ashe', 'darius');
  h.skills.Q.rank = 5;
  const release = () => {
    h.attackTarget = e;
    h.attackAt = w.tick + 1;
    advance(w, 1);
  };
  for (let i = 0; i < 4; i++) {
    expect(w.observation(h.seatId).self.skills.Q.charges).toBe(0);
    expect(w.skills.cast(h, { slot: 'Q' })).toBe(false);
    release();
  }
  expect(w.observation(h.seatId).self.skills.Q.charges).toBe(1);
  const mana = h.mana, as = h.stats.attacksPerThousandTicks;
  expect(w.skills.cast(h, { slot: 'Q' })).toBe(true);
  expect(h.stats.attacksPerThousandTicks).toBeGreaterThan(as * 1.4);
  for (let i = 0; i < 7; i++) {
    release();
    expect(w.skills.cast(h, { slot: 'Q' })).toBe(false);
  }
  expect(h.mana).toBe(mana - 30);
  expect(w.observation(h.seatId).self.skills.Q).toMatchObject({ charges: 0, activeUntil: 124 });
  expect(h.stacks.asheFocus).toBe(0);
  advance(w, 113);
  expect(h.stats.attacksPerThousandTicks).toBe(as);
  release(); release();
  advance(w, 79);
  expect(h.stacks.asheFocus).toBe(2);
  advance(w, 1);
  expect(h.stacks.asheFocus).toBe(1);
  advance(w, 20);
  expect(h.stacks.asheFocus).toBe(0);
});

it('applies Darius E penetration by rank and refunds W mana and half the cooldown on last hit', () => {
  const { w, h, e } = statParityArena('darius', 'lux');
  e.stats.armor = 100;
  for (const [rank, amount] of [[0, 50], [1, 55], [5, 62]] as const) {
    h.skills.E.rank = rank;
    expect(w.damage(h, e, 100, 'physical')).toBe(amount);
  }
  const mana = h.mana;
  expect(w.skills.cast(h, { slot: 'W' })).toBe(true);
  const cd = h.skills.W.cooldownTicks;
  expect(h.mana).toBeLessThan(mana);
  e.hp = 1;
  basicAttack(w, h, e);
  expect(h.mana).toBe(mana);
  expect(h.skills.W.cooldownTicks).toBe(cd / 2);
});

it('Ezreal autos consume Flux once without returning mana and Q refunds 1.5 s once on contact', () => {
  const { w, h, e } = statParityArena('ezreal', 'darius');
  h.mana = 180;
  w.skills.cast(h, { slot: 'W', targetPos: e.position });
  advance(w, 6);
  const mana = h.mana;
  basicAttack(w, h, e);
  expect(e.marks.essence_flux).toBeUndefined();
  const first = e.healthDamageTaken;
  basicAttack(w, h, e);
  expect(e.healthDamageTaken - first).toBeLessThan(first);
  expect(h.mana).toBe(mana);
  const cd = h.skills.W.cooldownTicks;
  w.skills.cast(h, { slot: 'Q', targetPos: e.position });
  advance(w, 10);
  expect(h.skills.W.cooldownTicks).toBe(cd - 40);
});

it('heals Gragas once per passive cooldown, grants W defense and splashes the empowered attack', () => {
  const { w, h, e, other } = statParityArena('gragas', 'lux');
  w.place(other, { x: 7900, y: 8200 });
  h.hp -= 200;
  const before = h.hp;
  expect(w.skills.cast(h, { slot: 'W' })).toBe(true);
  expect(h.hp - before).toBe(35);
  h.stats.armor = 0;
  expect(w.damage(e, h, 100, 'physical')).toBe(90);
  const hp = other.hp;
  basicAttack(w, h, e);
  expect(other.hp).toBeLessThan(hp);
  expect(w.skills.cast(h, { slot: 'E', targetPos: e.position })).toBe(true);
  const full = h.skills.E.cooldownTicks;
  advance(w, 8);
  expect(h.skills.E.cooldownTicks).toBeLessThan(full * 0.65);
  expect(h.skills.E.cooldownTicks).toBeGreaterThan(full * 0.5);
});

it('Kled cannot activate W manually, speeds up on hit one and only adds damage on hit four', () => {
  const { w, h, e } = statParityArena('kled', 'darius');
  expect(w.skills.cast(h, { slot: 'W' })).toBe(false);
  const speed = h.stats.attacksPerThousandTicks;
  const hits = Array.from({ length: 5 }, (_, i) => {
    const before = e.hp;
    basicAttack(w, h, e);
    if (!i) expect(h.stats.attacksPerThousandTicks).toBeGreaterThan(speed);
    return before - e.hp;
  });
  expect(hits[3]).toBeGreaterThan(hits[0]!);
  expect(new Set([hits[0], hits[1], hits[2], hits[4]]).size).toBe(1);
  expect(h.stats.attacksPerThousandTicks).toBe(speed);
});

it('keeps Tidecaller charges separate from allied empowered attacks, triggering on spells and attacks', () => {
  const { w, h, ally, e } = statParityArena('nami', 'lux', 'darius');
  ally.scorchclawReadyAt = 100; // Isolate the enchantment from the B2 jungle pet's slow.
  w.place(ally, h.position);
  expect(w.skills.cast(ally, { slot: 'W' })).toBe(true);
  expect(w.skills.cast(h, { slot: 'E', targetUnitId: ally.id })).toBe(true);
  advance(w, 5);
  expect(ally.empower?.token.slot).toBe('W');
  w.damage(ally, e, 10, 'magic', 'spell');
  expect(e.slowBps).toBe(1500);
  expect(ally.marks.tidecallers_blessing?.stacks).toBe(2);
  basicAttack(w, ally, e);
  expect(ally.marks.tidecallers_blessing?.stacks).toBe(1);
  w.damage(ally, e, 10, 'magic', 'spell');
  expect(ally.marks.tidecallers_blessing).toBeUndefined();
  expect(ally.tidecallerHit).toBeUndefined();
});

it('Renekton W attacks twice or breaks all shields before the three empowered strikes', () => {
  for (const red of [false, true]) {
    const { w, h, e } = statParityArena('renekton', 'darius');
    h.mana = red ? 50 : 0;
    h.hp = Math.floor(h.maxHp * 0.25);
    shield(w, e, e, 200, 60);
    shield(w, e, e, 200, 60, 'second');
    expect(w.skills.cast(h, { slot: 'W' })).toBe(true);
    basicAttack(w, h, e);
    expect(e.stunned).toBe(red ? 30 : 15);
    expect(h.mana).toBe(red ? 0 : 30);
    expect(e.hp < e.maxHp).toBe(red);
    expect(e.shield > 0).toBe(!red);
    if (red) expect(e.temporaryShields).toHaveLength(0);
  }
});

it('Sejuani E accepts nearby melee frost, consumes four stacks and blocks immediate re-freeze after shatter', () => {
  const { w, h, e, ally } = statParityArena('sejuani', 'darius', 'braum');
  w.place(h, { x: 7000, y: 8000 });
  w.place(ally, { x: 7800, y: 8000 });
  for (let i = 0; i < 3; i++) basicAttack(w, ally, e);
  expect(e.marks.sejuani_frost?.stacks).toBe(3);
  w.place(h, { x: 7760, y: 8000 });
  const order = { slot: 'E' as const, targetUnitId: e.id };
  expect(w.skills.cast(h, order)).toBe(false);
  basicAttack(w, h, e);
  expect(w.skills.cast(h, order)).toBe(true);
  expect(e.marks.icebreaker).toBeDefined();
  basicAttack(w, h, e);
  basicAttack(w, ally, e);
  expect(e.marks.icebreaker).toBeUndefined();
  expect(e.marks.sejuani_frost).toBeUndefined();
  expect(e.marks.permafrost_immunity?.expiresTick).toBe(160);
  h.skills.E.cooldownTicks = 0;
  expect(w.skills.cast(h, order)).toBe(false);
});

it('Tristana E detonates on four hits even on a tower, splashes once and resets W', () => {
  for (const tower of [false, true]) {
    const { w, h, e, other } = statParityArena('tristana', 'darius');
    const u = tower ? w.units.get('red-mid-outer')! : e;
    if (tower) w.place(h, { x: u.position.x - 300, y: u.position.y });
    w.place(other, { x: u.position.x + (tower ? 490 : 150), y: u.position.y });
    w.fog.refresh();
    expect(w.skills.cast(h, { slot: 'E', targetUnitId: u.id })).toBe(true);
    h.skills.W.cooldownTicks = 200;
    for (let i = 1; i <= 3; i++) {
      basicAttack(w, h, u);
      expect(u.marks.explosive_charge?.stacks).toBe(i);
      expect(h.skills.W.cooldownTicks).toBe(200);
    }
    expect(other.healthDamageTaken).toBe(0);
    basicAttack(w, h, u);
    expect(h.skills.W.cooldownTicks).toBe(0);
    expect(u.marks.explosive_charge).toBeUndefined();
    const damage = other.healthDamageTaken;
    expect(damage).toBeGreaterThan(0);
    if (!tower) {
      advance(w, 82);
      expect(other.healthDamageTaken).toBe(damage);
    }
  }
});

it('Veigar only gains a stack on the cage rim and W compounds a 10% cooldown cut per 50 stacks', () => {
  const { w, h, e, other } = statParityArena('veigar', 'darius');
  h.stacks.phenomenal_evil = 99;
  w.place(other, { x: 8290, y: 8000 });
  w.fog.refresh();
  expect(w.skills.cast(h, { slot: 'E', targetPos: e.position })).toBe(true);
  advance(w, 14);
  expect(other.stunned).toBeGreaterThan(w.tick);
  expect(e.stunned).toBe(0);
  expect(h.stacks.phenomenal_evil).toBe(100);
  w.skills.cast(h, { slot: 'W', targetPos: e.position });
  expect(h.skills.W.cooldownTicks).toBe(130);
});

it('slows and marks with Vex E, then consumes Gloom with Q', () => {
  const { w, h, e } = statParityArena('vex', 'lux');
  h.stacks.doomReady = 400;
  expect(w.skills.cast(h, { slot: 'E', targetPos: e.position })).toBe(true);
  advance(w, 12);
  expect(e.slowBps).toBe(3000);
  expect(e.marks.gloom?.stacks).toBe(1);
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
  advance(w, 15);
  expect(e.marks.gloom).toBeUndefined();
  expect(h.stacks.doomReady).toBeLessThan(400);
});

it.each([0, 100])('casts a magic Zeri zap at charge %i, with no extra physical auto, then a crit-capable Q', charge => {
  const { w, h, e } = statParityArena('zeri', 'lux');
  e.stats.armor = 500;
  e.stats.magicResist = 0;
  h.stacks.charge = charge;
  const hp = e.hp, forecast = estimate(w, h, 'AA', e);
  expect(w.skills.cast(h, { slot: 'AA', targetUnitId: e.id })).toBe(true);
  advance(w, h.attackAt - w.tick);
  expect(hp - e.hp).toBe(forecast);
  expect(forecast).toBe(charge ? 80 : 10);
  expect(h.stacks.charge).toBe(0);
  h.items.critChanceBps = 10000;
  const q = estimate(w, h, 'Q', e), before = e.hp;
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
  advance(w, 5);
  expect(before - e.hp).toBe(q);
  expect(h.stacks.charge).toBe(10);
});

it.each([true, false])('starts Overcharge only after the nova hits a champion (%s)', hit => {
  const { w, h, e } = statParityArena('zeri', 'lux');
  if (!hit) w.place(e, { x: 9200, y: 8000 });
  expect(w.skills.cast(h, { slot: 'R' })).toBe(true);
  advance(w, 6);
  expect(Boolean(h.steroid)).toBe(hit);
  if (hit) {
    const until = h.steroid!.expires;
    advance(w, 15);
    expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
    advance(w, 5);
    expect(h.steroid!.expires).toBeGreaterThan(until);
    expect(h.stacks.hypercharge).toBe(1);
  }
});
