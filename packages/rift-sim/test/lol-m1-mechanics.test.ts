import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  CoachPlaybookSchema, PlayerObservationSchema,
  SEAT_IDS, packMatchReplay, readReplaySnapshot, unpackMatchReplay
} from '@arena/protocol';
import type { TickAction, Vec2 } from '@arena/protocol';
import { LOL_M1_CATALOG, requireLolChampion, runHeuristicDraft } from '../../hero-catalog/src/index.js';
import { basicAttack, rollCrit } from '../src/combat.js';
import { activeKit, baseAttackDamage, refresh, skillPower } from '../src/entities.js';
import type { Hero, RiftRequest, Unit } from '../src/entities.js';
import { RiftWorld, createBenchmarkSeatController } from '../src/index.js';
import { distance2 } from '../src/navigation.js';
import { advance, controller, statParityArena as game } from './fixtures.js';

type CastSlot = NonNullable<TickAction['cast']>['slot'];
function cast(w: RiftWorld, h: Hero, slot: CastSlot, u?: Unit, pos?: Vec2) {
  expect(w.skills.cast(h, { slot, targetUnitId: u?.id, targetPos: pos ?? u?.position }), h.spec.slug + ' ' + slot + ' at ' + w.tick).toBe(true);
}
const placed = (w: RiftWorld, u: Unit, x: number, y = 8000) => { w.place(u, { x, y }); w.fog.refresh(); };
const missileHits = (w: RiftWorld) => w.events.filter(e => e.kind === 'missile_hit');

it('Darius bleeds on hits and outer Q, walks during Q, resets A-W-A and doubles the five-stack execute', () => {
  const { w, h, e, other } = game('darius', 'aatrox');
  placed(w, other, 7650); h.hp -= 200;
  cast(w, h, 'Q'); advance(w, 6, controller(id => id === h.id ? { move: { mode: 'step_dir', dir: { x: 0, y: 1 } } } : {}));
  expect(h.position.y).toBeGreaterThan(8000); advance(w, 1, controller(id => id === h.id ? { move: { mode: 'stop' } } : {})); advance(w, 8);
  expect(e.marks.hemorrhage?.stacks).toBe(1); expect(other.marks.hemorrhage).toBeUndefined();
  expect(h.hp).toBeGreaterThan(h.maxHp - 200);
  placed(w, e, h.position.x + 100, h.position.y);
  cast(w, h, 'AA', e); advance(w, h.attackAt - w.tick); expect(e.marks.hemorrhage?.stacks).toBe(2);
  expect(h.nextAttack).toBeGreaterThan(w.tick); cast(w, h, 'W'); expect(h.nextAttack).toBe(0);
  cast(w, h, 'AA', e); advance(w, h.attackAt - w.tick); expect(e.slowBps).toBe(9000);
  basicAttack(w, h, e); basicAttack(w, h, e);
  expect(e.marks.hemorrhage?.stacks).toBe(5); expect(h.marks.noxian_might).toBeDefined();
  expect(h.stats.attackDamage).toBeGreaterThan(baseAttackDamage(h)); w.fog.refresh();
  expect(w.observation(h.seatId).sense.visibleEnemies.find(a => a.id === e.id)?.marks?.hemorrhage?.stacks).toBe(5);
  e.hp = 140; expect(w.tickContext(h.seatId).math.canExecute?.('R', e.id)).toBe(true);
  cast(w, h, 'R', e); advance(w, 7); expect(e.hp).toBe(0); expect(h.skills.R.cooldownTicks).toBe(0);
  expect(w.events.some(ev => ev.kind === 'mark_proc' && ev.stacks === 5)).toBe(true);
});

it('Malphite charges through control, knocks up a group independently of tenacity and Yasuo can suspend it from afar', () => {
  const { w, h, e, ally, other } = game('malphite', 'darius', 'yasuo');
  placed(w, e, 8180); placed(w, other, 8260, 8080); e.passives.add('tenacity'); placed(w, ally, 4200);
  cast(w, h, 'R', undefined, { x: 8250, y: 8000 }); expect(h.dash?.unstoppable).toBe(true);
  h.stunned = w.tick + 4; advance(w, 9);
  expect(e.airborneUntil).toBeGreaterThan(w.tick); expect(other.airborneUntil).toBe(e.airborneUntil);
  const knock = w.events.find(ev => ev.kind === 'airborne' && ev.targetId === e.id);
  expect(knock).toMatchObject({ durationTicks: 30 }); expect(w.observation(e.seatId).self.airborneTicks).toBe(e.airborneUntil - w.tick);
  const old = e.airborneUntil; w.skills.cast(e, { slot: 'SUMMONER_2' }); expect(e.airborneUntil).toBe(old);
  placed(w, ally, e.position.x - 1401, e.position.y);
  expect(w.skills.cast(ally, { slot: 'R', targetUnitId: e.id })).toBe(false);
  placed(w, ally, e.position.x - 1400, e.position.y);
  cast(w, ally, 'R'); expect(distance2(ally.position, e.position)).toBeLessThan(100 ** 2); expect(e.airborneUntil).toBe(old + 20);
});

it('Aatrox Q cycles three distinct sweet spots, expires a recast and ends or extends World Ender', () => {
  const { w, h, e } = game('aatrox', 'zed'); placed(w, e, 8150);
  const order = [550, 400, 200];
  for (let i = 0; i < 3; i++) {
    placed(w, e, 7600 + order[i]!); cast(w, h, 'Q', undefined, e.position); advance(w, 12);
    expect(h.skills.Q.stage).toBe((i + 1) % 3); expect(e.airborneUntil).toBe(w.tick + 5);
  }
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(false);
  const ad = h.stats.attackDamage; cast(w, h, 'R'); expect(h.stats.attackDamage).toBeGreaterThan(ad);
  const end = h.form!.until; w.damage(h, e, 3000, 'true'); expect(h.form!.until).toBe(end + 100);
  advance(w, h.form!.until - w.tick); expect(h.form).toBeNull();
  expect(w.events.filter(ev => ev.kind === 'transform').map(e => [e.active, e.gear?.id])).toEqual([[true, 'aatrox_wings'], [false, 'aatrox_wings']]);
  cast(w, h, 'Q', undefined, { x: 8100, y: 8000 }); advance(w, 92); expect(h.skills.Q.stage).toBe(0);
});

it('Lee Sin opens Q2 only on contact, dashes to a ward and kicks a champion through a second champion', () => {
  const { w, h, e, other } = game('lee_sin', 'lux');
  cast(w, h, 'Q', undefined, { x: 7600, y: 6900 }); advance(w, 16); expect(h.skills.Q.recastUntil).toBeUndefined();
  h.skills.Q.cooldownTicks = 0; cast(w, h, 'Q', e); expect(h.skills.Q.recastUntil).toBeUndefined(); advance(w, 4);
  expect(h.skills.Q.recastUntil).toBeGreaterThan(w.tick); expect(e.marks.lee_sin_q?.sourceSeat).toBe(h.seatId);
  expect(h.mana).toBeLessThan(200); const hp = e.hp, energy = h.mana; cast(w, h, 'Q'); expect(h.mana).toBe(energy - 25); advance(w, 6);
  expect(e.hp).toBeLessThan(hp); expect(distance2(h.position, e.position)).toBeLessThan(70 ** 2);
  const wardPos = { x: 7700, y: 8000 }; cast(w, h, 'WARD', undefined, wardPos); cast(w, h, 'W', w.wards[0]); advance(w, 6); expect(h.position).toEqual(wardPos);
  placed(w, e, 7900); placed(w, other, 8250); cast(w, h, 'R', e); advance(w, 5); expect(e.forcedMove).toBeTruthy();
  const first = e.position.x; advance(w, 1); expect(e.position.x).toBeGreaterThan(first); expect(e.position.x).toBeLessThan(8700);
  advance(w, 9); expect(other.airborneUntil).toBeGreaterThan(w.tick); expect(other.hp).toBeLessThan(other.maxHp);
});

it('Pyke charges one hook, enters camouflage, returns the phantom across his dash and executes only on the X', () => {
  const { w, h, e, other } = game('pyke', 'zed');
  cast(w, h, 'Q', e); expect(w.projectiles).toHaveLength(0); advance(w, 12); cast(w, h, 'Q', e);
  expect(w.projectiles).toHaveLength(1); advance(w, 4); expect(e.forcedMove).toBeTruthy(); advance(w, 8);
  cast(w, h, 'W'); w.fog.refresh(); expect(w.observation(e.seatId).sense.visibleEnemies.some(u => u.id === h.id)).toBe(false);
  placed(w, e, 7850); cast(w, h, 'E', undefined, { x: 8150, y: 8000 }); advance(w, 22);
  expect(e.stunned).toBeGreaterThan(w.tick); expect(w.events.some(ev => ev.kind === 'cast' && ev.slot === 'E')).toBe(true);
  const center = { x: 8050, y: 8000 }; placed(w, e, 8130, 8080); placed(w, other, 8050, 8210);
  e.hp = 170; other.hp = 170; e.shield = 400;
  expect(w.tickContext(h.seatId).math.canExecute?.('R', e.id)).toBe(true); cast(w, h, 'R', undefined, center); advance(w, 10);
  expect(e.hp).toBe(0); expect(other.hp).toBeGreaterThan(0); expect(h.skills.R.cooldownTicks).toBe(0);
  cast(w, h, 'R', other); advance(w, 10); expect(other.hp).toBe(0);
  expect(w.events.some(ev => ev.kind === 'emote' && ev.seatId === h.seatId && ev.emote === 'multi_kill')).toBe(true);
});

it('Yasuo stacks Q only on hit, launches a travelling third Q and wind wall records a precise missile interception', () => {
  const { w, h, e } = game('yasuo', 'lux');
  for (let i = 0; i < 2; i++) {
    cast(w, h, 'Q', e); expect(h.skills.Q.stage).toBe(i + 1); advance(w, h.skills.Q.cooldownTicks);
  }
  cast(w, h, 'Q', e); expect(w.projectiles).toHaveLength(1); expect(e.airborneUntil).toBeLessThanOrEqual(w.tick);
  advance(w, 6); expect(e.airborneUntil).toBeGreaterThan(w.tick); expect(h.skills.Q.stage).toBe(0);
  advance(w, 20); cast(w, h, 'W', undefined, e.position); const hp = h.hp; cast(w, e, 'Q', h); advance(w, 8);
  expect(h.hp).toBe(hp); const blocked = w.events.find(ev => ev.kind === 'missile_blocked');
  expect(blocked?.position.x).toBeGreaterThan(h.position.x); expect(blocked?.position.x).toBeLessThan(e.position.x);
  h.items = { critChanceBps: 5000 }; expect(rollCrit(w, h)).toBe(true); expect(h.critRate).toBe(10000);
});

it('Orianna moves one persistent ball, shields its carrier and pulls enemies into the ball over multiple ticks', () => {
  const { w, h, e, ally, other } = game('orianna', 'zed', 'lee_sin'); placed(w, ally, 8150, 8100); placed(w, other, 8270, 8000);
  const orb = w.summons.find(d => d.kind === 'orb')!; advance(w, 1); const start = orb.position.x;
  cast(w, h, 'Q', undefined, { x: 8100, y: 8000 }); advance(w, 2); expect(orb.position.x).toBeGreaterThan(start); expect(orb.position.x).toBeLessThan(8100);
  advance(w, 8); expect(orb.position).toEqual({ x: 8100, y: 8000 }); expect(e.hp).toBeLessThan(e.maxHp);
  cast(w, h, 'W'); expect(other.slow).toBeGreaterThan(w.tick); expect(ally.fast).toBeGreaterThan(w.tick);
  cast(w, h, 'E', ally); advance(w, 3); expect(orb.attachedTo).toBe(ally); expect(ally.shield).toBeGreaterThan(0);
  expect(w.observation(h.seatId).sense.companions).toContainEqual(expect.objectContaining({ id: orb.id, kind: 'orb', attachedTo: ally.id }));
  cast(w, h, 'R'); advance(w, 10); const before = distance2(e.position, orb.position); advance(w, 2);
  expect(distance2(e.position, orb.position)).toBeLessThan(before); expect(e.airborneUntil).toBeGreaterThan(w.tick);
  advance(w, 5); expect(e.position).toEqual(orb.position);
  expect(w.output().replay!.entities).toContainEqual(expect.objectContaining({ id: orb.id, kind: 'summon', owner: h.seatId }));
});

it('Zed casts Q and E at both origins, swaps with each separate shadow and records only his damage for the 60-tick mark', () => {
  const { w, h, e, other, ally } = game('zed', 'aatrox'); placed(w, e, 7850); placed(w, other, 8200);
  cast(w, h, 'W', undefined, { x: 8150, y: 8000 }); const shadow = w.summons.find(d => d.kind === 'shadow')!;
  cast(w, h, 'Q', e); expect(w.projectiles.map(m => m.position.x)).toEqual([7600, 8150]); advance(w, 12);
  const hp = other.hp; cast(w, h, 'E'); expect(other.hp).toBeLessThan(hp);
  cast(w, h, 'W'); expect(h.position.x).toBe(8150); expect(shadow.position.x).toBe(7600);
  e.hp = e.maxHp; cast(w, h, 'R', e); expect(h.position).toEqual(e.position); expect(w.summons.filter(d => d.kind === 'shadow')).toHaveLength(2);
  w.damage(h, e, 80, 'true'); w.damage(ally, e, 40, 'true'); expect(e.marks.death_mark?.payload).toBe(80);
  cast(w, h, 'R'); expect(h.position.x).toBe(8150);
  advance(w, 59); expect(e.marks.death_mark).toBeDefined(); const before = e.hp; advance(w, 1);
  expect(e.marks.death_mark).toBeUndefined(); expect(e.hp).toBeLessThan(before);
  expect(w.events.filter(ev => ev.kind === 'mark_proc' && ev.markId === 'death_mark')).toHaveLength(1);
});

it('Vayne resets with Tumble, procs the third silver bolt as true damage and pins only against terrain', () => {
  const { w, h, e } = game('vayne', 'zed'); placed(w, e, 7890);
  cast(w, h, 'AA', e); advance(w, 7); expect(e.marks.silver_bolts?.stacks).toBe(1);
  cast(w, h, 'Q', undefined, { x: 7600, y: 8300 }); expect(h.nextAttack).toBe(0); advance(w, 4);
  cast(w, h, 'AA', e); advance(w, 10); expect(e.marks.silver_bolts?.stacks).toBe(2);
  e.stats.armor = 99999; const before = e.hp; basicAttack(w, h, e); expect(before - e.hp).toBe(40);
  expect(e.marks.silver_bolts).toBeUndefined(); e.stats.armor = 30;
  // Knockback ending ~100 units from static terrain (inside/near pathing clearance ring, not touching solid rock) must NOT stun.
  const openScene = game('vayne', 'zed');
  placed(openScene.w, openScene.h, 2400, 8250);
  placed(openScene.w, openScene.e, 2580, 8250); // 475 knockback ends at x=3055 (~100 units west of blue-ridge solid edge at x=3155)
  cast(openScene.w, openScene.h, 'E', openScene.e);
  advance(openScene.w, 10);
  expect(openScene.e.stunned).toBe(0);
  expect(openScene.w.nav.isWalkable(openScene.e.position)).toBe(true);

  // Knockback into actual static rock terrain stuns and clamps onto walkable ground.
  const rockScene = game('vayne', 'zed');
  placed(rockScene.w, rockScene.h, 2650, 8250);
  placed(rockScene.w, rockScene.e, 2850, 8250); // 475 knockback reaches x=3325 inside solid blue-ridge
  cast(rockScene.w, rockScene.h, 'E', rockScene.e);
  advance(rockScene.w, 10);
  expect(rockScene.e.stunned).toBeGreaterThan(rockScene.w.tick);
  expect(rockScene.w.nav.isWalkable(rockScene.e.position)).toBe(true);

  placed(w, h, 7600); placed(w, e, 7820); w.nav.addWall({ x: 8050, y: 7700 }, { x: 8050, y: 8300 }, 65);
  cast(w, h, 'E', e); expect(e.position.x).toBe(7820); const impact = e.hp; advance(w, 1);
  expect(e.position.x).toBeGreaterThan(7820); advance(w, 6);
  expect(e.stunned).toBeGreaterThan(w.tick); expect(e.hp).toBeLessThan(impact); expect(w.nav.isWalkable(e.position)).toBe(true);
  h.skills.Q.cooldownTicks = 0; cast(w, h, 'R'); cast(w, h, 'Q', undefined, { x: 7450, y: 8000 }); expect(h.stealth).toBeGreaterThan(w.tick);
});

it('Caitlyn recharges traps sequentially, reveals a trapped enemy, backflips with a net and allows a champion to intercept her aimed shot', () => {
  const { w, h, e, other } = game('caitlyn', 'zed'); cast(w, h, 'W', undefined, e.position);
  expect(h.skills.W.charges).toBe(2); expect(h.skills.W.rechargeTicks).toBe(520);
  advance(w, 20); expect(e.rooted).toBeGreaterThan(w.tick); expect(e.revealedUntil).toBeGreaterThan(w.tick);
  cast(w, h, 'E', undefined, e.position); advance(w, 6); expect(h.position.x).toBeLessThan(7600); expect(e.slowBps).toBe(5000);
  placed(w, h, 7600); placed(w, e, 8650); placed(w, other, 8120); e.hp = e.maxHp; other.hp = other.maxHp;
  cast(w, h, 'R', e); expect(w.skills.fields.some(f => f.geometry.shape === 'line' && f.primitiveId === 'P11')).toBe(true);
  advance(w, 19); expect(w.projectiles).toHaveLength(0); advance(w, 10);
  expect(other.hp).toBeLessThan(other.maxHp); expect(e.hp).toBe(e.maxHp);
  expect(missileHits(w).at(-1)?.targetId).toBe(other.id);
  advance(w, 519 - w.tick); expect(h.skills.W.charges).toBe(2);
  advance(w, 1); expect(h.skills.W.charges).toBe(3); expect(h.skills.W.rechargeTicks).toBe(0);
});

it('Thresh follows a hooked target, retrieves an ally with a lantern, flays across his body and breaks individual cage walls', () => {
  const { w, h, e, ally } = game('thresh', 'zed'); cast(w, h, 'Q', e); advance(w, 14);
  expect(e.forcedMove).toBeTruthy(); expect(h.skills.Q.recastUntil).toBeGreaterThan(w.tick); cast(w, h, 'Q'); advance(w, 7);
  expect(distance2(h.position, e.position)).toBeLessThan(150 ** 2);
  placed(w, ally, 8350); cast(w, h, 'W', undefined, ally.position); advance(w, 1);
  expect(ally.shield).toBeGreaterThan(0); expect(ally.forcedMove).toBeTruthy(); advance(w, 7); expect(distance2(ally.position, h.position)).toBeLessThan(80 ** 2);
  placed(w, h, 7600); placed(w, e, 7800); cast(w, h, 'E', undefined, { x: 7300, y: 8000 }); advance(w, 5); expect(e.position.x).toBeLessThan(7600);
  h.mana = h.maxMana; cast(w, h, 'R'); expect(w.skills.fields.filter(f => f.primitiveId === 'P13')).toHaveLength(5);
  const edge = w.skills.fields.find(f => f.primitiveId === 'P13')!.geometry;
  if (edge.shape !== 'wall') throw new Error('Missing cage wall');
  placed(w, e, Math.round((edge.from.x + edge.to.x) / 2), Math.round((edge.from.y + edge.to.y) / 2));
  const before = e.hp; advance(w, 1); expect(e.hp).toBeLessThan(before); expect(e.slowBps).toBe(9900);
  w.damage(h, e, 3000, 'true'); expect(h.stacks.souls).toBe(1); expect(w.observation(h.seatId).self.stacks?.souls).toBe(1);
});

it('Lux binds exactly two, shields on both passes, detonates E once and warns before the penetrating laser', () => {
  const { w, h, e, ally, other } = game('lux', 'aatrox'); const third = w.heroes.R3;
  placed(w, e, 7850); placed(w, other, 8030); placed(w, third, 8280);
  cast(w, h, 'Q', undefined, third.position); advance(w, 16); expect(e.rooted).toBeGreaterThan(w.tick); expect(other.rooted).toBeGreaterThan(w.tick);
  expect(third.rooted).toBe(0); expect(third.hp).toBe(third.maxHp);
  placed(w, ally, 7900, 8040); cast(w, h, 'W', undefined, { x: 8800, y: 8000 }); advance(w, 6); expect(ally.shield).toBe(40);
  advance(w, 24); expect(ally.shield).toBe(80);
  cast(w, h, 'E', undefined, e.position); const before = e.hp; advance(w, 8); expect(w.skills.slowBps(e)).toBeGreaterThan(0);
  cast(w, h, 'E'); expect(e.hp).toBeLessThan(before); expect(w.skills.slowBps(e)).toBe(0);
  const damaged = e.hp; advance(w, 100); expect(e.hp).toBeLessThanOrEqual(damaged + 12);
  h.mana = h.maxMana; cast(w, h, 'R', undefined, third.position); const prev = third.hp; advance(w, 19); expect(third.hp).toBe(prev);
  advance(w, 1); expect(third.hp).toBeLessThan(prev);
});

it('accepts move, primary cast and instant cast in order, releases movement at the end of the attack windup', () => {
  const { w, h, e } = game('darius', 'zed'); placed(w, e, 7760);
  const x = h.position.x;
  advance(w, 1, controller(id => id === h.seatId ? {
    move: { mode: 'step_dir', dir: { x: 1, y: 0 } }, cast: { slot: 'Q' },
    instantCast: { slot: 'SUMMONER_1', targetPos: { x: x + 350, y: 8000 } }
  } : {}));
  expect(h.position.x).toBeGreaterThan(x + 350);
  expect(w.events.flatMap(ev => ev.kind === 'cast' && ev.tick === 1 ? [ev.slot] : [])).toEqual(['Q', 'SUMMONER_1']);
  placed(w, e, h.position.x + 100); const start = h.position.x;
  advance(w, 1, controller(id => id === h.seatId ? { cast: { slot: 'AA', targetUnitId: e.id } } : {}));
  const windup = h.attackAt - w.tick; expect(windup).toBe(6);
  advance(w, windup - 1); expect(h.position.x).toBe(start); advance(w, 1);
  expect(h.position.x).toBeGreaterThan(start); expect(h.nextAttack).toBeGreaterThan(w.tick);
  const slowWindup = windup; h.stats.attacksPerThousandTicks = 70; h.nextAttack = 0; cast(w, h, 'AA', e);
  expect(h.attackAt - w.tick).toBeLessThan(slowWindup);
});

it('resolves a smite and Flash at one timestamp, and executes Sweeping Blade plus Steel Tempest as one spinning dash', () => {
  const { w, h, e, ally } = game('yasuo', 'zed', 'lee_sin');
  const camp = w.monsters[0]!, origin = camp.home;
  const landing = w.nav.landing(origin, {x: origin.x + 200, y: origin.y}, true);
  camp.hp = camp.maxHp; w.place(camp, origin); placed(w, ally, origin.x, origin.y);
  advance(w, 1, controller(id => id === ally.seatId ? {
    cast: { slot: 'SUMMONER_2', targetUnitId: camp.id }, instantCast: { slot: 'SUMMONER_1', targetPos: landing },
  } : id === h.seatId ? { cast: { slot: 'E', targetUnitId: e.id }, instantCast: { slot: 'Q', targetPos: e.position } } : {}));
  expect(camp.hp).toBeLessThan(camp.maxHp); expect(ally.position).toEqual(landing);
  expect(w.events.flatMap(ev => ev.kind === 'cast' && ev.tick === 1 ? [ev.slot] : [])).toEqual(['E', 'Q', 'SUMMONER_2', 'SUMMONER_1']);
  advance(w, 8); expect(h.skills.Q.stage).toBe(1); expect(e.hp).toBeLessThan(e.maxHp);
});

it('uses the post-Flash origin for Apprehend and for the direction of Dragon’s Rage', () => {
  const pull = game('darius', 'zed');
  placed(pull.w, pull.e, 8370);
  advance(pull.w, 1, controller(id => id === pull.h.seatId ? {
    cast: { slot: 'E', targetPos: { x: 8500, y: 8000 } },
    instantCast: { slot: 'SUMMONER_1', targetPos: { x: 8000, y: 8000 } },
  } : {}));
  advance(pull.w, 10); expect(pull.e.position.x).toBeLessThan(8250);

  const kick = game('lee_sin', 'zed');
  placed(kick.w, kick.e, 7790);
  advance(kick.w, 1, controller(id => id === kick.h.seatId ? {
    cast: { slot: 'R', targetUnitId: kick.e.id },
    instantCast: { slot: 'SUMMONER_1', targetPos: { x: 8000, y: 8000 } },
  } : {}));
  advance(kick.w, 9); expect(kick.e.position.x).toBeLessThan(7790);
});

it('switches a P28 skill set in both observations and restores the original kit when the form ends', () => {
  const { w, h } = game('lux', 'zed');
  const base = activeKit(h).Q.primitives[0]!;
  w.skills.schedule(h, { ...base, id: 'P28', kind: 'TRANSFORM_BUFF_STATE', formId: 'borrowed', skillSetId: 'zed', durationTicks: 5 }, h.position, null, 1, 'R');
  expect(w.observation(h.seatId).myHeroSpec.Q.name).toBe(requireLolChampion('zed').kit.Q.name);
  expect(w.fog.borrowed(h).myHeroSpec.E.name).toBe(requireLolChampion('zed').kit.E.name);
  advance(w, 5); expect(activeKit(h)).toBe(h.spec.kit); expect(h.skills.R.activeUntil).toBeUndefined();
});

it('uses rounded centi growth, additive base attack speed percentages, bonus AD, missing HP and global damage modifiers', () => {
  const { w, h, e } = game('darius', 'vayne', undefined, { damageDealtBps: 10800 });
  h.level = 18; h.items = { attackSpeedBps: 3500, attackDamage: 60 }; refresh(h, w.tick);
  const g = h.spec.growthPerLevelCenti!, b = h.spec.baseStats;
  expect(h.stats.armor).toBe(b.armor + Math.round(g.armor * 17 / 100));
  expect(h.stats.magicResist).toBe(b.magicResist + Math.round(g.magicResist * 17 / 100));
  expect([h.spec.baseAttackSpeedBps, h.spec.attackSpeedRatioBps, h.spec.attackSpeedGrowthBps]).toEqual([6250, 6250, 100]);
  // 16.23.1 Darius: (0.625 + 0.625 × (17 × 0.01 + 0.35)) × 50 seconds = 47.5 attacks.
  expect(h.stats.attacksPerThousandTicks).toBe(48);
  e.hp = e.maxHp - 200;
  const raw = skillPower(h, { type: 'true', base: 50, perRank: 10, attackDamageBps: 0, abilityPowerBps: 0, bonusAttackDamageBps: 5000, missingHealthDamageBps: 1000 }, 2, e);
  expect(raw).toBe(110); expect(w.damage(h, e, raw, 'true')).toBe(118);
  const incoming = game('darius', 'vayne', undefined, { damageTakenBps: 9200 });
  expect(incoming.w.damage(incoming.e, incoming.h, 100, 'true')).toBe(92);
});

it('supports energy, fury, no-cost skills and ammo reload without fountain or takedown mana leaking into them', () => {
  const energy = game('lee_sin', 'zed'); energy.h.mana = 170; advance(energy.w, 6); expect(energy.h.mana).toBe(173);
  const fury = game('lux', 'zed', undefined, { resourceType: 'fury' }); expect(fury.h.mana).toBe(0); expect(fury.h.maxMana).toBe(100);
  basicAttack(fury.w, fury.h, fury.e); expect(fury.h.mana).toBe(5); advance(fury.w, 110); expect(fury.h.mana).toBe(4);
  const none = game('darius', 'zed', undefined, { resourceType: 'none' }); expect(none.h.maxMana).toBe(0); cast(none.w, none.h, 'Q');
  const spec = requireLolChampion('caitlyn');
  const ammo = game('caitlyn', 'zed', undefined, { resourceType: 'ammo', baseStats: { ...spec.baseStats, mana: 4 } });
  for (let i = 0; i < 4; i++) { cast(ammo.w, ammo.h, 'AA', ammo.e); advance(ammo.w, ammo.h.attackAt - ammo.w.tick); ammo.h.nextAttack = 0; }
  expect(ammo.h.mana).toBe(0); expect(ammo.w.skills.cast(ammo.h, { slot: 'AA', targetUnitId: ammo.e.id })).toBe(false);
  advance(ammo.w, 40); expect(ammo.h.mana).toBe(4);
  PlayerObservationSchema.parse(ammo.w.observation(ammo.h.seatId));
});

it('runs autonomous pets and terrain pillars, and filters hostile companions and execute estimates in fog', () => {
  const { w, h, e } = game('lux', 'darius');
  const base = h.spec.kit.Q.primitives[0]!;
  const spawn = (kind: 'pet' | 'pillar', pos: Vec2) => w.skills.schedule(h, {
    ...base, id: 'P27', kind: 'COMPANION_SPAWN_CONTROL',
    companionKind: kind, command: { kind: 'spawn', maxActive: 1, durationTicks: 30 }, range: 1000, width: 100
  }, pos, null, 1, 'Q');
  spawn('pet', h.position); spawn('pillar', { x: 7620, y: 8350 });
  const pet = w.summons.find(d => d.kind === 'pet')!; const start = pet.position.x; advance(w, 10);
  expect(pet.position.x).toBeGreaterThan(start); expect(e.hp).toBeLessThan(e.maxHp); expect(w.nav.isWalkable({ x: 7620, y: 8350 })).toBe(false);
  placed(w, e, 12500); expect(w.observation(e.seatId).sense.companions?.filter(c => c.owner === h.seatId)).toHaveLength(0);
  h.hp = 1; expect(w.tickContext(e.seatId).math.canExecute?.('R', h.id)).toBe(false);
  advance(w, 20); expect(w.nav.isWalkable({ x: 7620, y: 8350 })).toBe(true);
});

it('replays an uncapped M1 5v5 through nexus death with the same hash in a second process', () => {
  const { lockedDraft: draft, playbooks } = runHeuristicDraft({ catalog: LOL_M1_CATALOG, fearlessDraft: false });
  CoachPlaybookSchema.parse(playbooks.blue);
  const input: Omit<RiftRequest, 'seats'> = { matchId: 'm1-all-stars', seed: 16231, draft, playbooks, catalog: LOL_M1_CATALOG, catalogVersion: '16.23.1' };
  const program = `
    import { readFileSync } from 'node:fs';
    import { RiftWorld,createBenchmarkSeatController } from '@arena/rift-sim';
    const w=new RiftWorld({...JSON.parse(readFileSync(process.argv[1],'utf8')),recordReplay:false,seats:createBenchmarkSeatController()});
    while(w.step()) {}
    console.log(JSON.stringify([w.finalStateHash,w.tick,w.winner]));
  `;
  const dir = mkdtempSync(join(tmpdir(), 'arena-m1-'));
  const fixture = join(dir, 'request.json');
  let other: unknown;
  try {
    writeFileSync(fixture, JSON.stringify(input));
    other = JSON.parse(execFileSync(process.execPath, ['--conditions=development', '--import', 'tsx', '--input-type=module', '-e', program, fixture],
      { cwd: new URL('../', import.meta.url), encoding: 'utf8' }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const w = new RiftWorld({ ...input, seats: createBenchmarkSeatController() });
  while (w.step()) { /* Record every tick including the nexus kill. */ }
  const out = w.output(), replay = out.replay!;
  expect(w.structures.some(s => s.kind === 'nexus' && s.hp === 0)).toBe(true);
  expect(SEAT_IDS.every(id => out.telemetry.seats[id].faults.length === 0)).toBe(true);
  // Unpacking validates the complete MatchReplayPackageSchema, including every decoded frame.
  const { manifest, frameData } = packMatchReplay(replay);
  const restored = unpackMatchReplay(manifest, frameData);
  expect(readReplaySnapshot(restored.frames.chunks, restored.header.durationTicks).size).toBeGreaterThanOrEqual(10);
  expect(other).toEqual([out.finalStateHash, out.durationTicks, out.winner]);
  process.stdout.write(`M1 5v5: ${out.winner}, ${out.durationTicks} ticks, ${out.finalStateHash}, ${replay.entities.length} entities, ${replay.events.length} events\n`);
}, 300000);
