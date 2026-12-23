import { forceMove, airborne } from '../src/displacement.js';
import { hardControl } from '../src/s16-mechanics.js';
import { expect, it, vi } from 'vitest';
import { spawnMinion } from '../src/battlefield.js';
import { basicAttack } from '../src/combat.js';
import type { Hero } from '../src/entities.js';
import { advance, highHealthDuel, statParityArena } from './fixtures.js';
import { cast, place, step } from './lol-world-fixture.js';

it.each([55, 65, 75])('cleanses Alistar and reduces non-true damage by %i percent for 7 seconds', reduction => {
  const { w, h, e } = statParityArena('alistar', 'darius');
  h.stunned = h.suppressed = h.rooted = h.silenced = h.slow = 50;
  h.skills.R.rank = (reduction - 45) / 10;
  expect(w.skills.cast(h, { slot: 'R' })).toBe(true);
  expect(h.stunned + h.suppressed + h.rooted + h.silenced + h.slow).toBe(0);
  h.stats.armor = h.stats.magicResist = 0;
  expect(w.damage(e, h, 100, 'physical')).toBe(100 - reduction);
  expect(w.damage(e, h, 100, 'magic')).toBe(100 - reduction);
  expect(w.damage(e, h, 100, 'true')).toBe(100);
  advance(w, 140);
  h.stats.armor = 0;
  expect(w.damage(e, h, 100, 'physical')).toBe(100);
});

it('stuns and curses every Amumu R victim and only refreshes an existing curse with W', () => {
  const { w, h, e, other } = statParityArena('amumu', 'lux');
  w.place(other, { x: 7350, y: 8000 });
  expect(w.skills.cast(h, { slot: 'R' })).toBe(true);
  advance(w, 1);
  for (const foe of [e, other]) {
    expect(foe.stunned - w.tick).toBe(30);
    expect(foe.marks.cursed_touch?.expiresTick).toBe(61);
  }
  w.place(other, { x: 8100, y: 8000 });
  expect(w.skills.cast(h, { slot: 'W' })).toBe(true);
  advance(w, 11);
  expect(e.marks.cursed_touch?.expiresTick).toBe(71);
  expect(other.marks.cursed_touch?.expiresTick).toBe(61);
});

it('blocks each Volley arrow on first contact, never hitting one unit twice', () => {
  const { w, h, e, other } = statParityArena('ashe', 'lux');
  w.place(other, { x: 8400, y: 8000 });
  e.stats.armor = 0;
  const hp = e.hp, behind = other.hp;
  expect(w.skills.cast(h, { slot: 'W', targetPos: e.position })).toBe(true);
  expect(w.skills.missiles).toHaveLength(7);
  advance(w, 14);
  expect(hp - e.hp).toBe(60);
  expect(e.slow).toBeGreaterThan(w.tick);
  expect(other.hp).toBe(behind);
});

it('moves Hawkshot sight before the five-second destination reveal', () => {
  const { w, h } = statParityArena('ashe', 'darius');
  expect(w.skills.cast(h, { slot: 'E', targetPos: { x: 10400, y: 8000 } })).toBe(true);
  const hawk = w.deployables.find(d => d.owner === h && d.kind === 'beacon')!;
  expect(h.skills.E.charges).toBe(1);
  advance(w, 20);
  expect(hawk.position.x).toBe(9000);
  advance(w, 20);
  expect(hawk.position.x).toBe(10400);
  expect(hawk.expires - w.tick).toBe(100);
});

it.each([[300, 20], [3200, 70]])('stops Ashe R at the first champion at %i units and only slows nearby victims', (range, duration) => {
  const { w, h, e, other } = statParityArena('ashe', 'darius');
  const rear = w.heroes.R3;
  w.place(h, { x: 4500, y: 8000 });
  w.place(e, { x: 4500 + range!, y: 8000 });
  w.place(other, { x: e.position.x, y: 8300 });
  w.place(rear, { x: e.position.x + 700, y: 8000 });
  const nearby = other.hp, hp = rear.hp;
  expect(w.skills.cast(h, { slot: 'R', targetPos: e.position })).toBe(true);
  for (let i = 0; i < 65 && !e.stunned; i++) advance(w, 1);
  expect(e.stunned - w.tick).toBe(duration);
  expect(other.hp).toBeLessThan(nearby);
  expect(other.stunned).toBe(0);
  expect(other.slow).toBeGreaterThan(w.tick);
  advance(w, 12);
  expect(rear.hp).toBe(hp);
  expect(w.skills.missiles.some(m => m.owner === h)).toBe(false);
});

it('Braum W guards both champions for three seconds and cannot jump to himself', () => {
  const { w, h, ally } = statParityArena('braum', 'darius');
  w.place(ally, { x: 7300, y: 8000 });
  const before = [h.stats.armor, ally.stats.magicResist];
  expect(w.skills.cast(h, { slot: 'W', targetUnitId: h.id })).toBe(false);
  expect(w.skills.cast(h, { slot: 'W', targetUnitId: ally.id })).toBe(true);
  advance(w, 6);
  expect([h.stats.armor, ally.stats.magicResist]).toEqual(before.map(x => x + 20));
  advance(w, 60);
  expect([h.stats.armor, ally.stats.magicResist]).toEqual(before);
});

it('Braum E absorbs the first front missile, mitigates the second and leaves rear hits alone', () => {
  const { w, h, e, ally } = statParityArena('braum', 'ezreal');
  w.place(ally, { x: 7330, y: 8000 });
  w.fog.refresh();
  expect(w.skills.cast(h, { slot: 'E', targetPos: e.position })).toBe(true);
  const fire = () => {
    e.skills.Q.cooldownTicks = 0;
    expect(w.skills.cast(e, { slot: 'Q', targetPos: ally.position })).toBe(true);
    advance(w, 9);
  };
  fire();
  expect(h.healthDamageTaken).toBe(0);
  fire();
  expect(h.healthDamageTaken).toBeGreaterThan(0);
  expect(ally.healthDamageTaken).toBe(0);
  const reduced = h.healthDamageTaken;
  w.place(e, { x: 7060, y: 8000 });
  w.place(ally, { x: 8050, y: 8000 });
  fire();
  expect(h.healthDamageTaken - reduced).toBeGreaterThan(reduced);
});

it('Braum still receives crowd control from the fully blocked projectile', () => {
  const { w, h, e, ally } = statParityArena('braum', 'ashe');
  w.place(ally, { x: 7300, y: 8000 });
  w.fog.refresh();
  w.skills.cast(h, { slot: 'E', targetPos: e.position });
  w.skills.cast(e, { slot: 'R', targetPos: ally.position });
  advance(w, 12);
  expect(h.healthDamageTaken).toBe(0);
  expect(h.stunned).toBeGreaterThan(w.tick);
  expect(ally.stunned).toBe(0);
});

it('Essence Flux ignores minions, sticks to just one champion and guides Arcane Shift to that champion', () => {
  const { w, h, e, other } = statParityArena('ezreal', 'darius');
  w.place(other, { x: 8110, y: 8000 });
  const minion = spawnMinion(w, 'red', 'mid', 'melee', { x: 7760, y: 8000 });
  minion.stunned = 100;
  h.mana = 180;
  w.fog.refresh();
  w.skills.cast(h, { slot: 'W', targetPos: other.position });
  advance(w, 9);
  expect(e.marks.essence_flux).toBeDefined();
  expect(other.marks.essence_flux).toBeUndefined();
  expect(e.healthDamageTaken).toBe(0);
  const mana = h.mana;
  w.skills.cast(h, { slot: 'E', targetPos: { x: 7750, y: 8000 } });
  advance(w, 10);
  expect(h.position).toEqual({ x: 7750, y: 8000 });
  expect(h.mana).toBe(mana + 60);
  expect(e.marks.essence_flux).toBeUndefined();
  expect(e.healthDamageTaken).toBeGreaterThan(100);
  expect(minion.hp).toBe(minion.maxHp);
  expect(other.healthDamageTaken).toBe(0);
});

it.each([1, 2, 3])('ends Mega Gnar R with a rank %i wall stun or an immediate open-ground slow', rank => {
  for (const wall of [true, false]) {
    const { w, h, e } = statParityArena('gnar', 'darius');
    const x = wall ? 2850 : 2490;
    w.place(h, { x: x - 200, y: 8250 }); w.place(e, { x, y: 8250 });
    h.skills.R.rank = rank;
    expect(w.skills.cast(h, { slot: 'R', targetPos: e.position })).toBe(false);
    h.mana = 100;
    advance(w, 1);
    expect(w.skills.cast(h, { slot: 'R', targetPos: { x: x + 250, y: 8250 } })).toBe(true);
    w.place(h, { x: x - 200, y: 8310 });
    const hp = e.hp, duration = 20 + 5 * rank;
    advance(w, 5);
    const initial = hp - e.hp;
    expect(e.forcedMove?.end).toEqual({ x: x + 500, y: 8250 });
    for (let i = 0; i < 6 && e.forcedMove; i++) advance(w, 1);
    expect(w.nav.isWalkable(e.position)).toBe(true);
    if (wall) {
      expect(e.position.x).toBeLessThan(x + 500);
      expect(e.stunned - w.tick).toBe(duration);
      expect(e.slow).toBe(0);
      expect(Math.abs((hp - e.hp) - initial * 1.5)).toBeLessThanOrEqual(1);
    } else {
      expect(e.position.x).toBe(x + 500);
      expect(e.slow - w.tick).toBe(duration);
      expect(e.slowBps).toBe(4500);
      expect(e.stunned).toBe(0);
      expect(hp - e.hp).toBe(initial);
    }
  }
});

it('does not apply a delayed off-wall slow after a failed Gnar throw against immunity', () => {
  const { w, h, e } = statParityArena('gnar', 'olaf');
  h.mana = 100; advance(w, 1);
  e.stacks.ragnarok = 100;
  expect(w.skills.cast(h, { slot: 'R', targetPos: e.position })).toBe(true);
  const x = e.position.x;
  advance(w, 15);
  expect(e.position.x).toBe(x);
  expect(e.slow + e.stunned).toBe(0);
});

it('uses the actual splash center for Gragas R without requiring a unit target', () => {
  const { w, h, e, other } = statParityArena('gragas', 'lux');
  w.place(other, { x: 8300, y: 8000 });
  const hp = e.hp;
  expect(w.skills.cast(h, { slot: 'R', targetPos: { x: 8100, y: 8000 } })).toBe(true);
  advance(w, 6);
  expect(e.hp).toBeLessThan(hp);
  expect(e.forcedMove?.end.x).toBe(7000);
  expect(other.forcedMove?.end.x).toBe(9200);
});

it('extends Ice Shard through the first target and slows the target behind it too', () => {
  const { w, h, e, other } = statParityArena('lissandra', 'lux');
  w.place(other, { x: 8410, y: 8000 });
  expect(w.skills.cast(h, { slot: 'Q', targetPos: e.position })).toBe(true);
  advance(w, 18);
  expect(e.slow).toBeGreaterThan(w.tick);
  expect(other.slow).toBeGreaterThan(e.slow);
  expect(other.slowBps).toBe(2000);
});

it('Maokai R scales the root with distance, stops each vine on contact and grants decaying haste', () => {
  const durations = [300, 2350].map(distance => {
    const { w, h, e, other } = statParityArena('maokai', 'darius');
    w.place(e, { x: 7600 + distance, y: 8000 });
    w.place(other, { x: 7850 + distance, y: 8000 });
    w.skills.cast(h, { slot: 'R', targetPos: e.position });
    while (!e.rooted && w.tick < 45) advance(w, 1);
    const root = e.rooted - w.tick;
    expect(root).toBeGreaterThanOrEqual(15);
    expect(root).toBeLessThanOrEqual(45);
    expect(h.fastBps).toBe(4000);
    advance(w, 8);
    expect(h.fastBps).toBeLessThan(4000);
    expect(other.healthDamageTaken).toBe(0);
    return root;
  });
  expect(durations[1]).toBeGreaterThan(durations[0]!);
});

it('knocks up both early and distant Tidal Wave contacts and grants a longer slow at range', () => {
  const { w, h, e, other, ally } = statParityArena('nami', 'lux');
  w.place(ally, { x: 8150, y: 8000 }); w.place(other, { x: 9300, y: 8000 });
  expect(w.skills.cast(h, { slot: 'R', targetPos: { x: 10000, y: 8000 } })).toBe(true);
  advance(w, 10);
  expect(e.airborneUntil - w.tick).toBe(10);
  const slow = e.slow - w.tick;
  expect(other.airborneUntil).toBe(0);
  for (let i = 0; i < 40 && !other.airborneUntil; i++) advance(w, 1);
  expect(other.airborneUntil - w.tick).toBe(10);
  expect(other.slow - w.tick).toBeGreaterThan(slow);
  expect(ally.marks.surging_tides?.payload).toBe(200);
});

it('Glacial Prison empowers after 425 travelled units and leaves a storm even at max range', () => {
  const damage: number[]=[];
  for (const distance of [300,500,800,1550]) {
    const {w,h,e,other}=statParityArena('sejuani','darius');
    w.place(e,{x:7600+distance,y:8000});
    w.place(other,{x:7800+distance,y:8000});
    const m=spawnMinion(w,'red','mid','melee',{x:7750,y:8000});
    m.stunned=100;
    w.fog.refresh();
    w.skills.cast(h,{slot:'R',targetPos:e.position});
    let travel=0;
    while (!e.stunned && travel<20) { advance(w,1); travel++; }
    expect(m.hp).toBe(m.maxHp);
    expect(other.stunned).toBe(0);
    expect(other.healthDamageTaken).toBe(0);
    if (distance < 1300) {
      damage.push(e.healthDamageTaken);
      expect(e.stunned-w.tick).toBe(distance === 800 ? 30 : 20);
      expect(e.marks.icebreaker!.expiresTick).toBe(e.stunned);
      expect(e.revealedUntil).toBeGreaterThanOrEqual(e.stunned);
    } else expect(e.healthDamageTaken).toBe(0);
    advance(w,40);
    expect(other.healthDamageTaken>0).toBe(distance===800);
    expect(e.healthDamageTaken>0).toBe(true);
    if (distance===1550) expect(e.stunned).toBe(0);
  }
  expect(damage[1]).toBe(damage[0]);
  expect(damage[2]).toBeGreaterThan(damage[0]!);
});

it('Primordial Burst samples missing HP at impact, not at the start of its flight', () => {
  const { w, h, e } = statParityArena('veigar', 'darius');
  e.hp = e.maxHp = 2200;
  expect(w.skills.cast(h, { slot: 'R', targetUnitId: e.id })).toBe(true);
  advance(w, 1);
  e.hp = 600;
  advance(w, 10);
  expect(e.healthDamageTaken).toBeGreaterThan(240);
});

it.each([true, false])('turns Zeri W into a delayed multi-target beam only at a wall (%s)', wall => {
  const { w, h, e, other } = statParityArena('zeri', 'lux');
  const x = wall ? 3000 : 7600, y = wall ? 8250 : 8000;
  w.place(h, { x, y });
  w.place(e, { x: x + (wall ? 1250 : 280), y });
  w.place(other, { x: e.position.x + 230, y });
  expect(w.skills.cast(h, { slot: 'W', targetPos: other.position })).toBe(true);
  advance(w, 16);
  expect(e.hp === e.maxHp).toBe(wall);
  advance(w, 21);
  expect(e.slow).toBeGreaterThan(w.tick);
  expect(other.hp < other.maxHp).toBe(wall);
});

it('Ambessa E repeats only if her player actually directs a dash', () => {
  const { w, h, e } = highHealthDuel('ambessa');
  let hits = 0;
  e.afterHit = () => { hits++; };
  cast(w, h, 'E');
  expect(e.slowBps).toBe(9900);
  advance(w, 9);
  expect(hits).toBe(1);
  expect(e.slowBps).toBeLessThan(9900);
  h.skills.E.cooldownTicks = 0;
  step(w, 8, { B1: { move: { mode: 'step_dir', dir: { x: 1, y: 0 } }, cast: { slot: 'E' } } });
  expect(hits).toBe(3);
});

it('Ambessa R selects only the farthest champion, suppresses then slams', () => {
  const { w, h, e, other } = highHealthDuel('ambessa');
  place(w, other, 8500);
  cast(w, h, 'R', undefined, other.position);
  advance(w, 16);
  expect(other.suppressed).toBeGreaterThan(w.tick);
  expect(e.hp).toBe(e.maxHp);
  expect(h.position.x).toBeGreaterThan(other.position.x);
  advance(w, 15);
  expect(other.stunned).toBeGreaterThan(w.tick);
  expect(other.hp).toBeLessThan(other.maxHp);
});

it('Cease and Desist tracks a moving champion through a bystander and an anti-dash zone', () => {
  const { w, h, e, other } = statParityArena('vi', 'poppy'); place(w, e, 8300); place(w, other, 7870);
  cast(w, e, 'W'); cast(w, h, 'R', e); advance(w, 7);
  expect(w.skills.cast(h, { slot: 'Q', targetUnitId: e.id, targetPos: e.position })).toBe(false); place(w, e, 8300, 8400); advance(w, 7);
  expect(other.hp).toBeLessThan(other.maxHp); expect(e.airborneUntil).toBeGreaterThan(w.tick);
  expect(w.skills.grounded(h, true)).toBe(false); expect(h.hp).toBe(h.maxHp);
  expect(w.recorder!.combat!.entries.some(x => x.kind === 'intercept')).toBe(false);
});

it('Cho Gath Q slows on landing and W applies its ranked silence', () => {
  const { w, h, e } = highHealthDuel('cho_gath');
  cast(w, h, 'Q', undefined, e.position);
  advance(w, 34);
  expect(e.slowBps).toBe(6000);
  expect(e.slow).toBeGreaterThan(w.tick);
  h.skills.W.rank = 5;
  cast(w, h, 'W', undefined, e.position);
  expect(e.silenced).toBe(w.tick + 40);
});

it('Double Daggers applies two separate full hits and reduced damage to secondary targets', () => {
  const { w, h, e, other } = statParityArena('xayah', 'ashe');
  place(w, other, 8180);
  e.stats.armor = other.stats.armor = 0;
  const calls = vi.spyOn(w, 'damage');
  cast(w, h, 'Q', e); advance(w, 20);
  const hits = (v: Hero) => calls.mock.calls.filter(a => a[0] === h && a[1] === v && a[6]?.slot === 'Q').map(a => a[2]);
  expect(hits(e)).toEqual([45, 45]); expect(hits(other)).toEqual([22.5, 22.5]);
});

it('Facebreaker stuns only with enemies on both sides, and the Show Stopper suppresses and carries', () => {
  const { w, h, e, other } = statParityArena('sett', 'ashe'); place(w, other, 7390);
  cast(w, h, 'E', e); advance(w, 6);
  expect(e.stunned).toBeGreaterThan(w.tick); expect(other.stunned).toBeGreaterThan(w.tick);
  advance(w, 21); place(w, e, 7850);
  cast(w, h, 'R', e); advance(w, 7);
  expect(e.suppressed).toBeGreaterThan(w.tick); expect(w.skills.cast(e, { slot: 'AA', targetUnitId: h.id, targetPos: h.position })).toBe(false);
  expect(e.position.x).toBe(h.position.x);
  advance(w, 8); expect(e.suppressed).toBeGreaterThan(w.tick); expect(e.position.x).toBe(h.position.x);
  advance(w, 11); expect(e.suppressed).toBeLessThanOrEqual(w.tick); expect(e.position.x).toBeGreaterThan(8300);
});

it('Heroic Charge damages on contact and a second time only against terrain', () => {
  for (const wall of [false, true]) {
    const { w, h, e } = statParityArena('poppy', 'ashe');
    place(w, e, 7820); e.stats.armor = 0;
    if (wall) w.nav.addWall({ x: 8050, y: 7700 }, { x: 8050, y: 8300 }, 65);
    const trace = vi.spyOn(w, 'damage');
    cast(w, h, 'E', e);
    expect(e.hp).toBe(e.maxHp);
    advance(w, 14);
    const hits = trace.mock.calls.filter(a => a[0] === h && a[1] === e && a[3] === 'physical');
    expect(hits).toHaveLength(wall ? 2 : 1);
    expect(e.stunned > w.tick).toBe(wall);
  }
});

it('Justice Punch stops on the first enemy and cannot punch through a wall', () => {
  for (const blocked of [true, false]) {
    const { w, h, e, other } = statParityArena('galio', 'ashe');
    place(w, e, 8040); place(w, other, 8200);
    if (blocked) w.nav.addWall({ x: 7780, y: 7700 }, { x: 7780, y: 8300 }, 65);
    expect(w.skills.cast(h, { slot: 'E', targetPos: e.position })).toBe(true); advance(w, 12);
    expect(e.airborneUntil > w.tick).toBe(!blocked); expect(other.hp).toBe(other.maxHp);
    if (blocked) expect(h.position.x).toBeLessThan(7780);
  }
});

it('Lulu Q has a second bolt from Pix and discounts repeat contacts', () => {
  const { w, h, e } = statParityArena('lulu', 'ashe');
  const log = vi.spyOn(w, 'damage'); cast(w, h, 'Q', e); advance(w, 10);
  expect(log.mock.calls.filter(a => a[0] === h && a[1] === e && a[6]?.slot === 'Q').map(a => a[2])).toEqual([60, 30]);
  expect(e.slow).toBeGreaterThan(w.tick);
});

it('Morgana root follows rank and Tormented Shadow refunds only on Soul Siphon healing', () => {
  const { w, h, e } = statParityArena('morgana', 'ashe');
  h.skills.Q.rank = 5; h.hp -= 100; h.skills.W.cooldownTicks = 200;
  cast(w, h, 'Q', e); advance(w, 12);
  expect(e.rooted).toBeGreaterThanOrEqual(65); expect(h.skills.W.cooldownTicks).toBeLessThan(188);
});

it('Pantheon R lands at the selected destination beyond a bystander without knocking up either enemy', () => {
  const { w, h, e, other } = highHealthDuel('pantheon');
  place(w, other, 10400);
  const target = { ...other.position };
  expect(h.hooks?.armorPenetrationBps?.(h, w.tick)).toBe(1000);
  cast(w, h, 'R', undefined, target);
  advance(w, 38);
  expect(h.position.x).toBe(7600);
  expect(other.hp).toBe(other.maxHp);
  advance(w, 52);
  expect(Math.abs(h.position.x - target.x)).toBeLessThan(100);
  expect(e.hp).toBe(e.maxHp);
  expect(other.hp).toBeLessThan(other.maxHp);
  expect(w.events.some(x => x.kind === 'airborne')).toBe(false);
});

it('Pantheon W leaps over a bystander to stun just the target and primes an empowered triple strike', () => {
  const { w, h, e, other } = highHealthDuel('pantheon');
  place(w, e, 8100);
  place(w, other, 7780);
  const hits: string[] = [];
  e.afterHit = (_s, _u, _n, k) => { hits.push(k); };
  cast(w, h, 'W', e);
  advance(w, 8);
  expect(e.stunned).toBeGreaterThan(w.tick);
  expect(e.airborneUntil).toBe(0);
  expect(other.hp).toBe(other.maxHp);
  expect(other.airborneUntil).toBe(0);
  basicAttack(w, h, e);
  expect(hits.filter(k => k === 'attack')).toHaveLength(3);
  expect(h.stacks.mortal_will).toBe(3);
});

it('Rebuttal expands to protect a nearby ally and fires back after the nova', () => {
  const { w, h, e, ally } = statParityArena('mel', 'ezreal', 'ashe');
  place(w, e, 8230); place(w, ally, 7790);
  cast(w, h, 'W'); advance(w, 5);
  const saved = ally.shield;
  expect(saved).toBeGreaterThan(0);
  cast(w, e, 'Q', ally); advance(w, 23);
  expect(ally.shield).toBe(saved); expect(e.hp).toBeLessThan(e.maxHp);
});

it('Sivir Q strikes once on each leg, W bounces to a different target without boosting the first hit', () => {
  const { w, h, e, other } = highHealthDuel('sivir');
  const hits: string[] = [];
  e.afterHit = (_w, _s, _n, kind) => hits.push(kind);
  cast(w, h, 'Q', undefined, e.position);
  advance(w, 45);
  expect(hits).toEqual(['spell', 'spell']);
  place(w, other, 8100);
  cast(w, h, 'W');
  basicAttack(w, h, e);
  advance(w, 8);
  expect(hits.slice(2)).toEqual(['attack']);
  expect(other.hp).toBeLessThan(other.maxHp);
});

it('Stand Aside displaces perpendicular to the missile and slows the target', () => {
  const { w, h, e } = statParityArena('draven', 'ashe');
  cast(w, h, 'E', e); advance(w, 16);
  expect(e.position.y).not.toBe(8000); expect(e.slow).toBeGreaterThan(w.tick);
});

it('Steadfast Presence does not damage or ground idle targets and interrupts a crossing Vault Breaker', () => {
  const { w, h, e } = statParityArena('poppy', 'vi');
  cast(w, h, 'W'); advance(w, 1);
  expect(e.hp).toBe(e.maxHp); expect(w.skills.grounded(e, true)).toBe(false);
  place(w, e, 8300); cast(w, e, 'Q', h); advance(w, 23);
  cast(w, e, 'Q', h); advance(w, 10);
  expect(e.hp).toBeLessThan(e.maxHp); expect(h.hp).toBe(h.maxHp); expect(e.dash).toBeNull();
  expect(w.skills.grounded(e, true)).toBe(true); advance(w, 41); expect(w.skills.grounded(e, true)).toBe(false);
  expect(w.recorder!.combat!.entries.filter(x => x.kind === 'intercept')).toEqual([
    expect.objectContaining({ source: h.seatId, target: e.seatId, amount: 1 }),
  ]);
});

it('Twitch R grants AD, fires one piercing shot and applies venom once per target', () => {
  const { w, h, e, other } = highHealthDuel('twitch');
  place(w, other, 8110);
  const ad = h.stats.attackDamage;
  cast(w, h, 'R');
  expect(h.stats.attackDamage).toBe(ad + 30);
  cast(w, h, 'AA', e);
  advance(w, 19);
  expect(e.marks.deadly_venom_B1?.stacks).toBe(1);
  expect(other.marks.deadly_venom_B1?.stacks).toBe(1);
  expect(e.maxHp - e.hp).toBeGreaterThan(other.maxHp - other.hp);
  advance(w, 105);
  expect(h.stats.attackDamage).toBe(ad);
});

it('Twitch W uses the actual clamped field for poison as well as slow', () => {
  const { w, h, e, other } = highHealthDuel('twitch');
  place(w, e, 8520); place(w, other, 9350);
  cast(w, h, 'W', undefined, other.position);
  expect(e.marks.deadly_venom_B1?.stacks).toBe(1);
  expect(other.marks.deadly_venom_B1).toBeUndefined();
});

it.each(['blue-blue_buff', 'elemental-dragon', 'baron'])('Help, Pix! accepts a live %s as an enemy unit', id => {
  const { w, h } = statParityArena('lulu', 'ashe');
  const camp = w.monsters.find(m => m.id === id)!;
  w.tick = camp.respawnAt - 1; advance(w, 1);
  expect(camp.hp).toBeGreaterThan(0);
  place(w, h, camp.position.x - 130, camp.position.y);
  const hp = camp.hp;
  expect(w.skills.cast(h, { slot: 'E', targetUnitId: camp.id })).toBe(true);
  advance(w, 2);
  expect(camp.hp).toBeLessThan(hp);
  expect(camp.marks.pix?.sourceSeat).toBe(h.seatId);
  expect(h.shield).toBe(0);
});

it('Mystic Shot procs Spellblade, detonates Flux and contributes one hit to an existing Braum mark', () => {
  const {w,h,e,ally}=statParityArena('ezreal','darius','braum');
  h.mana=180;
  h.passives.add('spellblade');
  basicAttack(w,h,e);
  expect(e.marks.concussive_blows).toBeUndefined();
  basicAttack(w,ally,e);
  expect(w.skills.cast(h,{slot:'W',targetPos:e.position})).toBe(true);
  advance(w,5);
  expect(e.marks.essence_flux).toBeDefined();
  expect(e.marks.concussive_blows?.stacks).toBe(1);
  const mana=h.mana;
  expect(w.skills.cast(h,{slot:'Q',targetPos:e.position})).toBe(true);
  advance(w,5);
  expect(h.mana).toBe(mana+60);
  expect(h.spellblade).toBe(0);
  expect(e.marks.essence_flux).toBeUndefined();
  expect(e.marks.concussive_blows?.stacks).toBe(2);
  basicAttack(w,h,e);
  expect(e.stunned).toBe(0);
  basicAttack(w,h,e);
  expect(e.stunned).toBeGreaterThan(w.tick);
  expect(e.marks.concussive_immunity).toBeDefined();
  basicAttack(w,ally,e);
  expect(e.marks.concussive_blows).toBeUndefined();
});

it('records real Flux attachment and expiry without phantom damage or guessed stacks', () => {
  const {w,h,e}=statParityArena('ezreal','darius');
  expect(w.skills.cast(h,{slot:'W',targetPos:e.position})).toBe(true);
  advance(w,8);
  const end=e.marks.essence_flux!.expiresTick;
  advance(w,end-w.tick);
  const rows=w.events.flatMap(x=>x.kind==='hero_status' && x.seatId===e.seatId ? [[x.tick,x.markStacks?.essence_flux]] : []);
  expect(rows).toContainEqual([end-80,1]);
  expect(rows).toContainEqual([end,undefined]);
  expect(e.healthDamageTaken).toBe(0);
  basicAttack(w,h,e);
  expect(w.events.some(x=>x.kind==='mark_proc' && x.markId==='essence_flux')).toBe(false);
});

it('Veigar Q can last hit a cannon and a melee minion and cannot touch a third target', () => {
  const {w,h,e}=statParityArena('veigar','darius');
  w.place(e,{x:8400,y:8000});
  const cannon=spawnMinion(w,'red','mid','siege',{x:7800,y:8000});
  const melee=spawnMinion(w,'red','mid','melee',{x:8100,y:8000});
  cannon.hp=melee.hp=1;
  cannon.stunned=melee.stunned=100;
  expect(w.skills.cast(h,{slot:'Q',targetPos:e.position})).toBe(true);
  advance(w,20);
  expect([cannon.hp,melee.hp,e.healthDamageTaken]).toEqual([0,0,0]);
  expect(h.stacks.phenomenal_evil).toBe(4);
  expect(h.stats.abilityPower).toBe(4);
});

it('Varus R ignores intervening minions, roots immediately and spreads once per champion at a fixed origin', () => {
  const { w, h, e, other } = statParityArena('varus', 'sett');
  place(w, other, 8320);
  const minion = spawnMinion(w, 'red', 'mid', 'melee', { x: 7750, y: 8000 });
  cast(w, h, 'R', e);
  advance(w, 12);
  expect(e.rooted).toBeGreaterThan(w.tick);
  expect(minion.hp).toBe(minion.maxHp);
  expect(other.rooted).toBe(0);
  const hp = e.hp;
  advance(w, 31);
  expect(e.marks.blight?.stacks).toBe(3);
  advance(w, 8);
  expect(other.rooted).toBeGreaterThan(w.tick);
  advance(w, 43);
  expect(e.rooted).toBeLessThanOrEqual(w.tick);
  expect(e.hp).toBeGreaterThanOrEqual(hp);
  expect(other.marks.blight?.stacks).toBe(3);
});

it('Justice Punch first steps away without hitting enemies behind Galio, then stops at the first champion', () => {
  const { w, h, e, other } = statParityArena('galio', 'annie');
  place(w, e, 8060);
  place(w, other, 7460);
  cast(w, h, 'E', e);
  advance(w, 3);
  expect(h.position.x).toBeLessThan(7600);
  expect(other.hp).toBe(other.maxHp);
  advance(w, 12);
  expect(e.airborneUntil).toBeGreaterThan(w.tick);
  expect(other.airborneUntil).toBe(0);
  expect(h.position.x).toBeLessThanOrEqual(e.position.x);
});

it('Vi ignores hard control during lock and pursuit but loses an untargetable primary', () => {
  const { w, h, e } = statParityArena('vi', 'xayah');
  place(w, e, 8290);
  cast(w, h, 'R', e);
  hardControl(w, e, h, 'taunt', 25);
  expect(h.taunted).toBe(0);
  advance(w, 7);
  airborne(w, h, 25, e);
  forceMove(w, e, h, e.position, 4);
  expect(h.dash?.unstoppable).toBe(true);
  cast(w, e, 'R', h);
  advance(w, 10);
  expect(e.hp).toBe(e.maxHp);
  expect(e.airborneUntil).toBe(0);
  expect(h.dash).toBeNull();
});

it('only an actual three-stack tongue contact can deliver a queued long-range Devour', () => {
  for (const blocked of [false, true]) {
    const { w, h, e, other } = statParityArena('tahm_kench', 'sett');
    place(w, e, 7750);
    for (let i = 0; i < 3; i++) basicAttack(w, h, e);
    place(w, e, 8300);
    if (blocked) place(w, other, 7930);
    cast(w, h, 'Q', e);
    cast(w, h, 'R', e);
    expect(h.skills.R.cooldownTicks).toBe(0);
    advance(w, 13);
    expect(e.carriedBy === h).toBe(!blocked);
    expect(h.skills.R.cooldownTicks > 0).toBe(!blocked);
    expect(other.carriedBy).toBeUndefined();
  }
});

it('Milio kick interrupts a basic dash and stuns against terrain, but cannot divert Vi R', () => {
  for (const locked of [true, false]) {
    const { w, h, e } = statParityArena('milio', 'vi');
    place(w, e, 7950);
    if (locked) cast(w, e, 'R', h);
    else w.nav.addWall({x:8030,y:7740},{x:8030,y:8240},50);
    cast(w, h, 'Q', e);
    advance(w, 13);
    if (locked) {
      expect(e.stunned).toBe(0);
      expect(h.airborneUntil).toBeGreaterThan(w.tick);
    } else {
      expect(e.position.x).toBeLessThan(8030);
      expect(e.stunned).toBeGreaterThan(w.tick);
    }
  }
});

it('Jarvan EQ sweeps once, even across a wall, and rejects an unrelated or backward standard', () => {
  for (const forward of [true, false]) {
    const { w, h, e, other } = statParityArena('jarvan_iv', 'sett');
    place(w, e, 7900); place(w, other, 8270);
    expect(w.skills.cast(h, { slot: 'E', targetPos: { x: forward ? 8270 : 7490, y: 8000 } })).toBe(true);
    const flag = w.wards.find(d => d.owner === h && d.castSlot === 'E')!;
    expect(w.skills.cast(other, {slot:'AA',targetUnitId:flag.id})).toBe(false);
    cast(w, h, 'Q', other);
    if (forward) w.nav.addWall({x:8020,y:7830},{x:8020,y:8200},50);
    advance(w, 14);
    expect(h.position.x > 8200).toBe(forward);
    for (const u of [e, other]) {
      const hits = w.events.filter(v => v.kind === 'airborne' && v.targetId === u.id);
      expect(hits).toHaveLength(forward ? 1 : 0);
    }
  }
});

it('Cataclysm hits on landing only, locks terrain and removes just its own ring on recast or timeout', () => {
  for (const recast of [true, false]) {
    const { w, h, e, other } = statParityArena('jarvan_iv', 'sett');
    place(w,e,8210); place(w,other,7680);
    const far = { x: 8980, y: 8000 };
    const wall = w.nav.addWall({x:8650,y:7650},{x:8650,y:8300},40);
    cast(w, h, 'R', e);
    advance(w,4); expect(e.hp).toBe(e.maxHp);
    advance(w,5); expect(e.hp).toBeLessThan(e.maxHp);
    expect(other.hp).toBe(other.maxHp);
    expect(w.skills.barriers).toHaveLength(16);
    expect(w.skills.cast(h, { slot: 'R' })).toBe(false);
    const hp=e.hp;
    if (recast) { advance(w,15); cast(w, h, 'R'); }
    else advance(w,70);
    expect(e.hp).toBeGreaterThanOrEqual(hp);
    expect(w.skills.barriers).toHaveLength(0);
    expect(w.nav.clear(h.position,far)).toBe(false);
    w.nav.removeWall(wall);
    expect(w.nav.clear(h.position,far)).toBe(true);
  }
});

it('a single-sided Facebreaker displaces and slows without stunning, and Show Stopper cannot steal Vi from her R', () => {
  const {w,h,e} = statParityArena('sett','vi');
  cast(w, h, 'E', e);
  advance(w,6);
  expect(e.forcedMove?.source).toBe(h);
  expect(e.slow).toBeGreaterThan(w.tick);
  expect(e.stunned).toBe(0);
  advance(w,11);
  place(w,e,7900);
  cast(w, e, 'R', h);
  w.skills.cast(h, { slot: 'R', targetUnitId: e.id, targetPos: e.position });
  advance(w,13);
  expect(e.suppressed).toBe(0);
  expect(h.airborneUntil).toBeGreaterThan(w.tick);
});

it('a Varus root cannot chain onto an enemy who escaped or hit the same champion twice through overlapping branches', () => {
  const { w, h, e, other } = statParityArena('varus','sett');
  const third=w.heroes.R3, escaped=w.heroes.R4;
  place(w, other,8270,8130); place(w,third,8290,7830); place(w,escaped,8400,8250);
  cast(w, h, 'R', e);
  advance(w,14);
  place(w,escaped,9780,8210);
  advance(w,100);
  const hits=w.events.filter(v=>v.kind==='hero_status' && v.bits && v.seatId===escaped.seatId);
  expect(escaped.hp).toBe(escaped.maxHp);
  expect(hits).toHaveLength(0);
  expect(w.recorder!.combat!.entries.filter(x=>x.kind==='damage' && x.source===h.seatId && x.target===e.seatId)).toHaveLength(1);
  for (const u of [e, other, third]) {
    expect(u.marks.blight?.stacks).toBe(3);
    expect(u.rooted).toBeLessThanOrEqual(w.tick);
  }
});
