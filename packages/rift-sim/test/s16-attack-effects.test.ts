import { expect, it, vi } from 'vitest';
import { spawnMinion } from '../src/battlefield.js';
import { magicShield, basicAttack, estimate, heal, mitigated, shield, slow } from '../src/combat.js';
import { airborne, forceMove } from '../src/displacement.js';
import { refresh } from '../src/entities.js';
import { hardControl } from '../src/s16-mechanics.js';
import { advance, highHealthDuel, statParityArena } from './fixtures.js';
import { cast, place } from './lol-world-fixture.js';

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

it('Tristana E explodes on hit four on champions and towers but only a champion resets W', () => {
  for (const tower of [false,true]) {
    const {w,h,e,other}=statParityArena('tristana','darius');
    const u=tower?w.units.get('red-mid-outer')!:e;
    if (tower) w.place(h,{x:u.position.x-300,y:u.position.y});
    w.place(other,{x:u.position.x+(tower?490:150),y:u.position.y});
    w.fog.refresh();
    expect(w.skills.cast(h,{slot:'E',targetUnitId:u.id})).toBe(true);
    h.skills.W.cooldownTicks=200;
    for(let i=1;i<=3;i++) {
      basicAttack(w,h,u);
      expect(u.marks.explosive_charge?.stacks).toBe(i);
      expect(h.skills.W.cooldownTicks).toBe(200);
    }
    expect(other.healthDamageTaken).toBe(0);
    basicAttack(w,h,u);
    expect(h.skills.W.cooldownTicks).toBe(tower ? 200 : 0);
    expect(u.marks.explosive_charge).toBeUndefined();
    const damage = other.healthDamageTaken;
    expect(damage).toBeGreaterThan(0);
    if (!tower) {
      advance(w,82);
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
  h.items = { ...h.items, critChanceBps: 10000 };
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

it('Black Shield only absorbs magic and prevents control until spent, alongside a regular shield', () => {
  const { w, h, e } = statParityArena('morgana', 'galio');
  shield(w, h, h, 60, 200, 'other');
  cast(w, h, 'E', h); expect(h.shield).toBe(160);
  w.damage(e, h, 65, 'true', 'attack'); expect(h.hp).toBe(h.maxHp - 5); expect(h.shield).toBe(100);
  w.damage(e, h, 30, 'physical', 'attack'); expect(h.shield).toBe(100);
  hardControl(w, e, h, 'taunt', 20); airborne(w, h, 20, e); forceMove(w, e, h, e.position, 5);
  expect([h.taunted, h.airborneUntil, h.forcedMove]).toEqual([0, 0, null]);
  w.damage(e, h, 200, 'magic', 'spell'); expect(h.shield).toBe(0);
  hardControl(w, e, h, 'taunt', 20); expect(h.taunted).toBe(20);
});

it('Blitzcrank R zap requires a ready ultimate, low HP triggers a 35% mana barrier, W ends in a slow', () => {
  const { w, h, e } = highHealthDuel('blitzcrank');
  w.damage(e, h, Math.floor(h.hp * 0.8), 'true');
  expect(h.shield).toBe(Math.round(0.35 * h.maxMana));
  expect(h.temporaryShields[0]?.expires).toBe(w.tick + 200);
  const events: number[] = [];
  e.afterHit = (world) => { events.push(world.tick); };
  basicAttack(w, h, e);
  cast(w, h, 'W');
  const speed = h.stats.moveSpeed;
  advance(w, 22);
  expect(events).toEqual([0, 20]);
  expect(h.stats.moveSpeed).toBeLessThan(speed);
  advance(w, 79);
  expect(h.slowBps).toBe(3000);
  h.skills.R.cooldownTicks = 100;
  basicAttack(w, h, e);
  advance(w, 22);
  expect(events).toHaveLength(3);
});

it('Blitzcrank breaks shields before R and E knocks up instead of a tenacity-reduced stun', () => {
  const { w, h, e } = highHealthDuel('blitzcrank');
  shield(w, e, e, 3000, 120, 'test');
  cast(w, h, 'R');
  expect(e.shield).toBe(0);
  expect(e.hp).toBeLessThan(e.maxHp);
  expect(e.silenced).toBe(w.tick + 10);
  cast(w, h, 'E');
  basicAttack(w, h, e);
  expect(e.airborneUntil).toBe(w.tick + 20);
  expect(e.stunned).toBe(0);
});

it('Cho Gath E has three piercing attacks and consumes one charge even when the primary dies', () => {
  const { w, h, e, other } = highHealthDuel('cho_gath');
  place(w, e, 7720); place(w, other, 7890);
  e.hp = 1;
  cast(w, h, 'E');
  expect(h.hooks?.attackReach?.(w, h, e)).toBe(h.stats.attackRange + 50);
  basicAttack(w, h, e);
  advance(w, 8);
  expect(e.hp).toBe(0);
  expect(other.hp).toBeLessThan(other.maxHp);
  expect(other.slow).toBeGreaterThan(w.tick);
  expect(h.empower?.left).toBe(2);
});

it('Feast uses all bonus health and each stack scales once when R ranks up', () => {
  const { w, h, e, other } = highHealthDuel('cho_gath');
  place(w, e, 7740);
  h.hp -= 1500;
  const max = h.maxHp;
  e.hp = 50;
  cast(w, h, 'R', e);
  advance(w, 8);
  expect(h.maxHp - max).toBe(80);
  expect(h.hp).toBeLessThan(max - 1500 + 145);
  h.skills.R.rank = 2;
  refresh(h, w.tick);
  expect(h.maxHp - max).toBe(120);
  h.skills.R.cooldownTicks = 0;
  place(w, other, 7740);
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: h.id })).toBe(false);
});

it('Haymaker consumes grit once, shields and only deals true damage in its center', () => {
  const { w, h, e, other } = statParityArena('sett', 'ashe'); place(w, other, 8160, 8200);
  w.damage(e, h, 240, 'true', 'spell');
  const log = vi.spyOn(w, 'damage');
  cast(w, h, 'W', e); expect(h.shield).toBe(240); expect(h.stacks.grit).toBe(0);
  advance(w, 16);
  const burst = log.mock.calls.filter(a => a[0] === h && a[2] > 0 && a[6]?.slot === 'W');
  expect(burst.map(a => [a[1].id, a[2], a[3]])).toEqual(expect.arrayContaining([[e.id, 140, 'true'], [other.id, 140, 'physical']]));
  advance(w, 21); expect(h.shield).toBeLessThan(240); expect(h.shield).toBeGreaterThan(0);
  advance(w, 26); expect(h.shield).toBe(0);
});

it('Jarvan gains E passive plus aura, ignores unrelated beacons and shreds armor with Q', () => {
  const { w, h, e, ally } = highHealthDuel('jarvan_iv');
  place(w, ally, 7800, 8200);
  const bonus = () => h.hooks?.bonusAttackSpeedBps?.(h);
  expect(bonus()).toBe(2000);
  w.deploy(h, 'beacon', { x: 8000, y: 8000 }, 1, 200);
  cast(w, h, 'Q', undefined, e.position);
  expect(h.dash).toBeNull();
  advance(w, 6);
  expect(e.marks.dragon_strike?.payload).toBe(1000);
  cast(w, h, 'E', undefined, e.position);
  expect(bonus()).toBe(4000);
  expect(ally.marks.demacian_standard_aura?.payload).toBe(2000);
});

it('Lulu buffs the selected ally, polymorphs enemies, transfers Pix and grants temporary health', () => {
  const { w, h, e, ally } = statParityArena('lulu', 'ashe', 'xayah'); place(w, ally, 7740);
  const a = ally.stats.attacksPerThousandTicks, b = h.stats.attacksPerThousandTicks;
  cast(w, h, 'W', ally);
  expect(ally.stats.attacksPerThousandTicks).toBeGreaterThan(a); expect(ally.fast).toBeGreaterThan(0);
  expect(h.stats.attacksPerThousandTicks).toBe(b); expect(h.fast).toBe(0);
  h.skills.W.cooldownTicks = 0; advance(w, 1);
  cast(w, h, 'W', e); expect(e.polymorphed).toBeGreaterThan(w.tick); expect(h.fast).toBe(0);
  advance(w, 2); cast(w, h, 'E', ally); advance(w, 6);
  expect(ally.marks.pix?.sourceSeat).toBe(h.seatId);
  const hp = ally.maxHp, s = ally.shield;
  cast(w, h, 'R', ally); advance(w, 6);
  expect(ally.maxHp).toBe(hp + 275); expect(ally.shield).toBe(s); expect(e.airborneUntil).toBeGreaterThan(w.tick);
  advance(w, 145); expect(ally.maxHp).toBe(hp); expect(ally.stats.attacksPerThousandTicks).toBe(a);
});

it('Overwhelm tests lethality after magic resistance and ignores unrelated item damage', () => {
  const { w, h, e } = statParityArena('mel', 'ezreal');
  h.skills.R.rank = 0; e.stats.magicResist = 100; e.hp = 55;
  w.damage(h, e, 1, 'true', 'spell'); w.damage(h, e, 2, 'true', 'spell');
  expect(e.hp).toBe(52);
  w.damage(h, e, 1, 'true', 'effect'); expect(e.marks.overwhelm_B1?.stacks).toBe(2);
  e.hp = 28; w.damage(h, e, 1, 'true', 'attack'); expect(e.hp).toBe(0);
});

it('Pantheon E protects only the front, preserves tower damage and grants empowered resists after the bash', () => {
  const { w, h, e, other } = highHealthDuel('pantheon');
  place(w, other, 7400);
  const armor = h.stats.armor;
  cast(w, h, 'E', undefined, e.position);
  expect(h.stats.armor).toBe(armor);
  expect(w.damage(e, h, 200, 'true')).toBe(0);
  expect(w.damage(other, h, 200, 'true')).toBe(200);
  const tower = [...w.units.values()].find(u => u.type === 'structure' && u.side === 'red' && u.kind === 'turret')!;
  expect(w.damage(tower, h, 100, 'true')).toBe(100);
  expect(w.skills.cast(h, { slot: 'E' })).toBe(false);
  advance(w, 9);
  const before = e.hp, cd = h.skills.E.cooldownTicks;
  cast(w, h, 'E');
  expect(h.skills.E.cooldownTicks).toBe(cd);
  expect(e.hp).toBeLessThan(before);
  expect(h.stats.armor).toBeGreaterThan(armor);
  expect(w.damage(e, h, 200, 'true')).toBe(200);
  advance(w, 81);
  expect(h.stats.armor).toBe(armor);
});

it('Poppy only receives her returning buckler on pickup, and doubles W defenses at low health', () => {
  const { w, h, e } = statParityArena('poppy', 'ashe');
  advance(w, 1); const armor = h.stats.armor;
  cast(w, h, 'AA', e); advance(w, 18);
  const drop = w.deployables.find(d => d.owner === h && d.hp && d.variant === 'spell_shard');
  expect(drop).toBeDefined(); expect(h.shield).toBe(0);
  w.place(h, drop!.position); advance(w, 1); expect(h.shield).toBeGreaterThan(0);
  h.hp = 100; advance(w, 1); expect(h.stats.armor).toBeGreaterThan(armor);
});

it('Shield of Durand reduces both damage types during charge and a bounded linger', () => {
  const { w, h, e } = statParityArena('galio', 'ashe');
  const hit = () => w.damage(e, h, 80, 'physical', 'spell');
  const base = hit(); cast(w, h, 'W'); advance(w, 6);
  expect(hit()).toBeLessThan(base); cast(w, h, 'W');
  expect(hit()).toBeLessThan(base); advance(w, 41); expect(hit()).toBe(base);
});

it('Sivir E consumes one hostile spell, heals and hastes her, without blocking attacks', () => {
  const { w, h, e } = highHealthDuel('sivir', 'blitzcrank');
  h.hp -= 800;
  cast(w, h, 'E');
  const start = h.hp, speed = h.stats.moveSpeed;
  basicAttack(w, e, h);
  expect(h.hp).toBeLessThan(start);
  const token = { caster: e, slot: 'Q' as const, hit: false, opening: null };
  const before = h.hp;
  expect(w.skills.resisted(h, token, true)).toBe(true);
  expect(h.hp).toBe(before);
  expect(w.skills.resisted(h, token)).toBe(true);
  expect(h.hp).toBeGreaterThan(before);
  expect(h.stats.moveSpeed).toBeGreaterThan(speed);
  expect(w.skills.resisted(h, token)).toBe(true);
  expect(w.skills.resisted(h, { caster: e, slot: 'E', hit: false, opening: null })).toBe(false);
});

it('Sivir R hastes nearby teammates and only refunds basics on champion attacks', () => {
  const { w, h, e, ally } = highHealthDuel('sivir');
  place(w, ally, 7450);
  cast(w, h, 'R');
  advance(w, 7);
  expect(ally.fast).toBeGreaterThan(w.tick);
  h.skills.Q.cooldownTicks = 50;
  basicAttack(w, h, e);
  expect(h.skills.Q.cooldownTicks).toBe(40);
});

it('Twitch Q fades in, breaks into attack speed and refreshes only on a poisoned champion death', () => {
  const { w, h, e, other } = highHealthDuel('twitch');
  const speed = h.stats.attacksPerThousandTicks;
  cast(w, h, 'Q');
  expect(h.stealth).toBe(0);
  advance(w, 22);
  expect(h.stealth).toBeGreaterThan(w.tick);
  expect(w.fog.visible(e.side, h)).toBe(true);
  cast(w, h, 'E');
  advance(w, 1);
  expect(h.stealth).toBe(0);
  expect(h.stats.attacksPerThousandTicks).toBeGreaterThan(speed);
  w.damage(h, other, 90000, 'true');
  expect(h.skills.Q.cooldownTicks).toBeGreaterThan(0);
  basicAttack(w, h, e);
  w.damage(h, e, 90000, 'true');
  expect(h.skills.Q.cooldownTicks).toBe(0);
});

it('Vi retains E charges and pierces behind the target, then shreds on the third hit', () => {
  const { w, h, e, other } = statParityArena('vi', 'ashe'); place(w, e, 7740); place(w, other, 7950);
  expect(h.skills.E.charges).toBe(2);
  const speed = h.stats.attacksPerThousandTicks, armor = () => mitigated(h, e, 200, 'physical', w.tick), before = armor();
  basicAttack(w, h, e); expect(h.shield).toBe(0);
  cast(w, h, 'E'); basicAttack(w, h, e); expect(h.skills.E.charges).toBe(1);
  expect(other.hp).toBeLessThan(other.maxHp); expect(h.shield).toBeGreaterThan(0);
  const cd = h.passiveAt; basicAttack(w, h, e);
  expect(armor()).toBeGreaterThan(before); expect(h.stats.attacksPerThousandTicks).toBeGreaterThan(speed);
  expect(h.passiveAt).toBe(cd - 80);
  advance(w, 81); expect(armor()).toBe(before); expect(h.stats.attacksPerThousandTicks).toBe(speed);
});

it('Wukong Q extends the next strike, shreds armor and refunds cooldown', () => {
  const { w, h, e } = highHealthDuel('wukong');
  cast(w, h, 'Q');
  advance(w, 11);
  expect(h.hooks?.attackReach?.(w, h, e)).toBe(h.stats.attackRange + 135);
  const cd = h.skills.Q.cooldownTicks;
  basicAttack(w, h, e);
  expect(h.skills.Q.cooldownTicks).toBe(cd - 10);
  expect(e.marks.crushing_blow?.expiresTick).toBe(w.tick + 60);
});

it('Kled keeps rider damage on a second dismount and cannot heal Skaarl while on foot', () => {
  const {w,h,e}=statParityArena('kled','darius');
  const rider=h.spec.baseStats.health;
  expect(h.maxHp).toBe(rider+400);
  h.stunned=h.rooted=h.silenced=h.slow=100;
  const start={...h.position};
  expect(w.damage(e,h,5000,'true')).toBe(400);
  expect(h.hp).toBe(rider);
  expect(h.stunned+h.rooted+h.silenced+h.slow).toBe(0);
  advance(w,11);
  expect(h.position.x).toBeLessThan(start.x);
  expect(h.position.y).toBeLessThan(start.y);
  heal(w,h,h,500);
  expect(h.hp).toBe(rider);
  w.damage(e,h,200,'true');
  const injured=h.hp;
  h.mana=h.counter=90;
  basicAttack(w,h,e);
  expect(h.hp).toBe(injured+160);
  advance(w,11);
  expect(h.stacks.dismounted).toBe(0);
  expect(w.damage(e,h,5000,'true')).toBeGreaterThanOrEqual(160);
  expect(h.hp).toBe(injured);
  expect(h.stacks.dismounted).toBe(1);
  expect(h.deaths).toBe(0);
});

it('Nunu triggers Call from spell damage per target and shares it with the fastest nearby ally', () => {
  const {w,h,e,ally,other}=statParityArena('nunu','darius','tristana');
  w.place(ally,{x:7700,y:8100});
  w.place(other,{x:8100,y:8300});
  const speed=ally.stats.attacksPerThousandTicks;
  w.damage(h,e,10,'magic','spell');
  expect(ally.stats.attacksPerThousandTicks).toBeGreaterThan(speed);
  expect(h.fast).toBe(80);
  advance(w,10);
  basicAttack(w,h,e);
  expect(h.fast).toBe(80);
  w.damage(h,other,10,'magic','spell');
  expect(h.fast).toBe(160);
  expect(ally.marks.call_of_the_freljord?.expiresTick).toBe(160);
  advance(w,150);
  expect(ally.stats.attacksPerThousandTicks).toBe(speed);
});

it.each(['braum','sejuani'])('each Renekton W strike counts once for %s when eligible', partner => {
  for (const empowered of [false,true]) {
    const {w,h,e,ally}=statParityArena('renekton','darius',partner);
    w.place(ally,{x:7750,y:8000});
    basicAttack(w,ally,e);
    h.mana=empowered ? 50 : 0;
    expect(w.skills.cast(h,{slot:'W'})).toBe(true);
    basicAttack(w,h,e);
    if (partner === 'sejuani') expect(e.marks.sejuani_frost?.stacks).toBe(empowered ? 4 : 3);
    else if (empowered) expect(e.marks.concussive_immunity).toBeDefined();
    else expect(e.marks.concussive_blows?.stacks).toBe(3);
  }
});

it('Braum Q starts the passive, a stale first stack cannot be revived by an ally', () => {
  const {w,h,e,ally}=statParityArena('braum','darius','ezreal');
  expect(w.skills.cast(h,{slot:'Q',targetPos:e.position})).toBe(true);
  advance(w,14);
  expect(e.marks.concussive_blows?.stacks).toBe(1);
  advance(w,e.marks.concussive_blows!.expiresTick-w.tick);
  basicAttack(w,ally,e);
  expect(e.marks.concussive_blows).toBeUndefined();
});

it('Frost Armor ignores minions and slows, lingers after camp damage and recovers out of combat', () => {
  const {w,h,e}=statParityArena('sejuani','darius');
  const minion=spawnMinion(w,'red','mid','melee',{x:7600,y:8200});
  minion.stunned=500;
  const camp=w.monsters.find(u=>u.kind==='blue_buff')!;
  const {armor,magicResist}=h.stats;
  w.damage(minion,h,10,'physical','attack');
  expect(h.stacks.frost_armor_linger).toBe(0);
  w.damage(camp,h,10,'physical','attack');
  advance(w,59);
  slow(w,h,6000,20,e);
  expect(w.skills.slowBps(h)).toBe(0);
  expect(h.stats.armor).toBe(armor);
  advance(w,1);
  expect(h.stats.armor).toBeLessThan(armor);
  expect(h.stats.magicResist).toBeLessThan(magicResist);
  slow(w,h,6000,20,e);
  expect(w.skills.slowBps(h)).toBe(6000);
  advance(w,180);
  expect(h.stats.armor).toBe(armor);
  expect(h.stats.magicResist).toBe(magicResist);
});

it('only large minions get Frost stacks and ranged allies cannot contribute them', () => {
  const {w,h,e,ally}=statParityArena('sejuani','darius','ezreal');
  w.place(ally,{x:7650,y:8000});
  basicAttack(w,ally,e);
  expect(e.marks.sejuani_frost).toBeUndefined();
  for (const kind of ['siege','super','melee'] as const) {
    const u=spawnMinion(w,'red','mid',kind,{x:7700,y:8000});
    basicAttack(w,h,u);
    expect(u.marks.sejuani_frost?.stacks ?? 0).toBe(kind==='melee' ? 0 : 1);
  }
});

it('Maokai holds Sap Magic at full health and cannot consume it twice before the cooldown', () => {
  const {w,h,e}=statParityArena('maokai','darius');
  basicAttack(w,h,e);
  expect(h.hookReady).toBe(0);
  h.hp=Math.floor(h.maxHp/2);
  const hp=h.hp;
  basicAttack(w,h,e);
  const healed=h.hp;
  expect(healed).toBeGreaterThan(hp);
  basicAttack(w,h,e);
  expect(h.hp).toBe(healed);
  const cd=h.hookReady;
  w.damage(w.monsters[0]!,h,10,'physical','attack');
  expect(h.hookReady).toBe(cd-30);
});

it('Devour rejects self, distant allies and enemies with too few marks without charging mana or cooldown', () => {
  const { w, h, ally, e } = statParityArena('tahm_kench', 'annie');
  const mana = h.mana;
  place(w, ally, 9300);
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: h.id, targetPos: h.position })).toBe(false);
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: ally.id, targetPos: ally.position })).toBe(false);
  place(w, e, 7790);
  basicAttack(w, h, e);
  basicAttack(w, h, e);
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: e.id, targetPos: e.position })).toBe(false);
  expect(h.mana).toBe(mana);
  expect(h.skills.R.cooldownTicks).toBe(0);
  basicAttack(w, h, e);
  place(w, e, 8180);
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: e.id, targetPos: e.position })).toBe(false);
  place(w, e, 7850);
  cast(w, h, 'R', e);
  expect(e.carriedBy).toBe(h);
  expect(e.marks.taste_B1).toBeUndefined();
  expect(w.skills.grounded(h)).toBe(true);
  expect(w.skills.cast(h, { slot: 'W', targetUnitId: e.id, targetPos: e.position })).toBe(false);
  const hp = e.hp;
  advance(w, 61);
  expect(e.hp).toBeLessThan(hp);
  expect(e.stasis).toBeLessThanOrEqual(w.tick);
  expect(w.skills.grounded(h)).toBe(false);
});

it('Tongue Lash slows, heals, adds a mark and consumes a prior three for a stun', () => {
  const { w, h, e } = statParityArena('tahm_kench', 'sett');
  h.hp -= 250;
  const hp = h.hp;
  cast(w, h, 'Q', e);
  advance(w, 9);
  expect(e.slow).toBeGreaterThan(w.tick);
  expect(e.marks.taste_B1?.stacks).toBe(1);
  expect(h.hp).toBeGreaterThan(hp + 12);
  basicAttack(w, h, e);
  basicAttack(w, h, e);
  h.skills.Q.cooldownTicks = 0;
  cast(w, h, 'Q', e);
  advance(w, 9);
  expect(e.stunned).toBeGreaterThan(w.tick);
  expect(e.marks.taste_B1).toBeUndefined();
});

it('Varus attacks build Blight, W does not reset autos or get consumed by them, and Q pops each stack once', () => {
  const { w, h, e } = statParityArena('varus', 'sett');
  e.maxHp = e.hp = 3000;
  e.stats.magicResist = e.stats.armor = 0;
  h.nextAttack = 9;
  cast(w, h, 'W');
  expect(h.nextAttack).toBe(9);
  const hp = e.hp;
  for (let i = 0; i < 4; i++) basicAttack(w, h, e);
  expect(hp - e.hp).toBe((h.stats.attackDamage + 4) * 4);
  expect(e.marks.blight?.stacks).toBe(3);
  expect(h.skills.W.activeUntil).toBeGreaterThan(w.tick);
  cast(w, h, 'Q', e);
  advance(w, 1);
  cast(w, h, 'Q', e);
  const before = e.hp;
  advance(w, 5);
  expect(e.marks.blight).toBeUndefined();
  expect(h.skills.W.activeUntil ?? 0).toBeLessThanOrEqual(w.tick);
  expect(before - e.hp).toBeGreaterThan(50 + 3 * 75);
  expect(h.skills.Q.cooldownTicks).toBeLessThan(220);
});

it('Varus E detonates on impact, and later pulses apply wounds without eating fresh Blight', () => {
  const { w, h, e } = statParityArena('varus', 'galio');
  basicAttack(w, h, e);
  cast(w, h, 'E', e);
  advance(w, 7);
  expect(e.marks.blight).toBeUndefined();
  expect(e.grievous).toBeGreaterThan(w.tick);
  basicAttack(w, h, e);
  advance(w, 16);
  expect(e.marks.blight?.stacks).toBe(1);
  expect(e.grievous).toBeGreaterThan(w.tick);
  place(w, e, 8700);
  advance(w, 12);
  expect(e.grievous).toBeLessThanOrEqual(w.tick);
});

it('Living Vengeance scales attack speed and both offensive stats, and expires without stacking on refresh', () => {
  const { w, h, e } = statParityArena('varus', 'annie');
  const base = { ...h.stats };
  w.damage(h, e, 10000, 'true', 'attack');
  expect(h.stats.attacksPerThousandTicks).toBeGreaterThan(base.attacksPerThousandTicks);
  expect(h.stats.attackDamage).toBeGreaterThan(base.attackDamage);
  expect(h.stats.abilityPower).toBeGreaterThan(0);
  const before = { ...h.stats };
  refresh(h, w.tick);
  expect(h.stats.attackDamage).toBe(before.attackDamage);
  advance(w, 101);
  expect(h.stats.abilityPower).toBe(0);
});

it('a blocked hit does not feed grit, and a second charge starts while the first Haymaker winds up', () => {
  const { w, h, e } = statParityArena('sett', 'annie');
  shield(w, h, h, 150, 40);
  w.damage(e, h, 150, 'true', 'spell');
  expect(h.stacks.grit ?? 0).toBe(0);
  w.damage(e, h, 180, 'true', 'spell');
  cast(w, h, 'W', e);
  w.damage(e, h, 230, 'true', 'spell');
  expect(h.stacks.grit).toBe(50);
  const damage = vi.spyOn(w, 'damage');
  advance(w, 16);
  expect(damage.mock.calls.find(a => a[6]?.slot === 'W' && a[3] === 'true')?.[2]).toBe(125);
  expect(h.stacks.grit).toBe(50);
});

it('Annie refunds the Q cost and half the cooldown only on a lethal impact and gains innate R penetration', () => {
  const { w, h, e } = statParityArena('annie', 'sett');
  e.stats.magicResist = 100;
  expect(mitigated(h, e, 190, 'magic', 0)).toBe(100);
  e.hp = 10;
  h.mana -= 100;
  const mana = h.mana;
  cast(w, h, 'Q', e);
  const cd = h.skills.Q.cooldownTicks;
  advance(w, 10);
  expect(h.mana).toBeGreaterThanOrEqual(mana);
  expect(h.skills.Q.cooldownTicks).toBeLessThanOrEqual(cd / 2);
});

it('a Q in flight can use the last Pyromania stack from E, and a dead target refunds without consuming the stun', () => {
  for (const died of [false, true]) {
    const { w, h, e, ally } = statParityArena('annie', 'sett');
    h.stacks.pyromania = 3;
    place(w, e, 8180);
    cast(w, h, 'Q', e);
    expect(h.stacks.pyromania).toBe(3);
    cast(w, h, 'E', h);
    expect(h.stacks.pyromania).toBe(4);
    if (died) w.damage(ally, e, 9000, 'true', 'attack');
    advance(w, 12);
    expect(h.stacks.pyromania).toBe(died ? 4 : 0);
    expect(h.skills.Q.cooldownTicks < 40).toBe(died);
    if (!died) expect(e.stunned).toBeGreaterThan(w.tick);
  }
});

it('commanding Tibbers does not summon another bear, reset R, or spend Pyromania and mana', () => {
  const { w, h, e, other } = statParityArena('annie', 'sett');
  place(w, other, 8300);
  cast(w, h, 'R', e);
  advance(w, 8);
  const pet = w.summons.find(d => d.owner === h)!;
  expect(pet.period).toBeLessThan(20);
  const cd = h.skills.R.cooldownTicks, mana = h.mana;
  cast(w, h, 'R', other);
  expect(pet.target).toBe(other);
  expect([h.mana, h.skills.R.cooldownTicks, h.stacks.pyromania]).toEqual([mana, cd, 0]);
  expect(w.summons.filter(d => d.owner === h)).toEqual([pet]);
  cast(w, h, 'E', h);
  const hp = pet.hp;
  w.damage(other, pet, 20, 'true', 'spell');
  expect(pet.hp).toBe(hp);
  expect(other.hp).toBeLessThan(other.maxHp);
  advance(w, 61);
  expect(pet.period).toBe(20);
});

it('Galio deals the full magic splash and can only reduce its cooldown once per cast across both winds and tornado', () => {
  const { w, h, e, other } = statParityArena('galio', 'sett');
  place(w, other, 7990, 8040);
  e.stats.armor = other.stats.armor = 200;
  e.stats.magicResist = other.stats.magicResist = 0;
  basicAttack(w, h, e);
  expect(e.maxHp - e.hp).toBe(h.stats.attackDamage + 15);
  expect(e.maxHp - e.hp).toBe(other.maxHp - other.hp);
  const ready = h.passiveAt;
  cast(w, h, 'Q', e);
  advance(w, 54);
  expect(h.passiveAt).toBe(ready - 60);
});

it('Haymaker finishes through a stun, reaches half-health grit, then decays only outside the storage window', () => {
  const {w,h,e} = statParityArena('sett','annie');
  w.damage(e,h,Math.floor(h.maxHp*.75),'true','attack');
  expect(h.stacks.grit).toBe(Math.round(h.maxHp/2));
  const stored=h.stacks.grit!;
  advance(w,79); expect(h.stacks.grit).toBe(stored);
  advance(w,4); expect(h.stacks.grit).toBeLessThan(stored);
  cast(w, h, 'W', e);
  hardControl(w,e,h,'stun',30);
  advance(w,16);
  expect(e.hp).toBeLessThan(e.maxHp);
  expect(h.stacks.expendedGrit).toBe(0);
});

it('Clean Cuts consumes a single charge at AA release and its returned feathers can be sidestepped', () => {
  for (const dodge of [true,false]) {
    const {w,h,e} = statParityArena('xayah','sett');
    e.maxHp=e.hp=5000;
    cast(w, h, 'Q', e);
    advance(w,18);
    expect(w.skills.cast(h,{slot:'AA',targetUnitId:e.id})).toBe(true);
    advance(w,h.attackAt-w.tick);
    expect(h.stacks.clean_cuts).toBe(2);
    advance(w,14);
    expect(h.stacks.clean_cuts).toBe(2);
    expect(w.summons.filter(d=>d.owner===h && d.variant==='spell_shard' && d.hp)).toHaveLength(3);
    cast(w, h, 'E');
    advance(w,5);
    expect(e.rooted).toBe(0);
    if (dodge) place(w,e,7900,8400);
    advance(w,7);
    expect(e.rooted>w.tick).toBe(!dodge);
    expect(w.skills.cast(h, { slot: 'E' })).toBe(false);
  }
});

it('records only effective teammate HP, damage absorbed and one control denial per shield', () => {
  const { w, h, ally, e } = statParityArena('morgana', 'ashe', 'draven');
  const entries = w.recorder!.combat!.entries;
  ally.hp -= 35;
  heal(w, h, ally, 100);
  heal(w, h, ally, 100);
  h.hp -= 45;
  heal(w, h, h, 100);
  ally.stats.magicResist = 0;
  magicShield(w, h, ally, 100, 40, 'E', true);
  hardControl(w, e, ally, 'root', 15);
  airborne(w, ally, 10, e);
  forceMove(w, e, ally, ally.position, 4);
  w.damage(e, ally, 30, 'magic', 'spell');
  advance(w, 42);
  expect(entries.filter(x => x.source === h.seatId).map(x => [x.kind, x.amount, x.target])).toEqual([
    ['heal', 35, ally.seatId], ['block', 1, ally.seatId], ['shield', 30, ally.seatId],
  ]);
  expect(entries.some(x => x.kind === 'control')).toBe(false);
});

it('attributes overlapping CC once per frame and stops credit at a cleanse', () => {
  const { w, h, ally, e } = statParityArena('morgana', 'ashe', 'mel');
  hardControl(w, h, e, 'root', 6);
  advance(w, 2);
  hardControl(w, ally, e, 'stun', 15);
  advance(w, 6);
  e.stunned = 0;
  advance(w, 12);
  expect(w.recorder!.combat!.entries.filter(x => x.kind === 'control').map(x => [x.source, x.tick, x.amount]))
    .toEqual([[h.seatId, 1, 5], [ally.seatId, 6, 3]]);
});
