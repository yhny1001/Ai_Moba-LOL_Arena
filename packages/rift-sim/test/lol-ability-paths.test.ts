import { expect, it, vi } from 'vitest';
import { basicAttack } from '../src/combat.js';
import { refresh } from '../src/entities.js';
import { frozenCalculation } from '../src/frozen-numbers.js';
import { advance, statParityArena } from './fixtures.js';
import { cast, place } from './lol-world-fixture.js';

it('Galio Q sweeps both flanks, then forms one four-pulse vortex after convergence', () => {
  const { w, h, e, other } = statParityArena('galio', 'lux');
  place(w, e, 8400);
  place(w, other, 7850, 8220);
  const flank = w.heroes.R3;
  place(w, flank, 7850, 7780);
  const hits: number[] = [];
  e.afterHit = () => hits.push(w.tick);
  cast(w, h, 'Q', undefined, e.position);
  advance(w, 7);
  expect(w.skills.missiles.filter(m => m.owner === h)).toHaveLength(2);
  expect(w.skills.zones).toHaveLength(0);
  expect(hits).toEqual([]);
  advance(w, 14);
  expect(other.hp).toBeLessThan(other.maxHp);
  expect(flank.hp).toBeLessThan(flank.maxHp);
  expect(w.skills.zones).toHaveLength(1);
  advance(w, 44);
  expect(hits).toHaveLength(5);
  expect(hits[0]).toBeGreaterThan(12);
  expect(hits.slice(2).map((t, i) => t - hits[i + 1]!)).toEqual([10, 10, 10]);
  expect(w.skills.zones).toHaveLength(0);
});

it('Graves Q stops at terrain and ignites early, hitting a unit in the blast and trail only once', () => {
  const { w, h, e, other } = statParityArena('graves', 'lux');
  place(w, e, 7750);
  place(w, other, 8350);
  w.nav.addWall({ x: 7900, y: 7600 }, { x: 7900, y: 8400 }, 60);
  const hits: number[] = [];
  e.afterHit = () => hits.push(w.tick);
  cast(w, h, 'Q', undefined, other.position);
  advance(w, 48);
  expect(other.hp).toBe(other.maxHp);
  expect(hits).toHaveLength(2);
  expect(hits[1]).toBeLessThan(12);
});

it('the powder wave can leave the collision cell and return along the full trail', () => {
  const { w, h, e } = statParityArena('graves', 'lux');
  place(w, e, 7700);
  w.nav.addWall({ x: 8300, y: 7600 }, { x: 8300, y: 8400 }, 60);
  const hits: number[] = [];
  e.afterHit = () => hits.push(w.tick);
  cast(w, h, 'Q', undefined, { x: 8500, y: 8000 });
  advance(w, 27);
  expect(hits).toHaveLength(2);
});

it('Smoke Screen slows on impact only, then obscures entrants without applying another slow', () => {
  const { w, h, e, other } = statParityArena('graves', 'lux');
  cast(w, h, 'W', undefined, e.position);
  advance(w, 3);
  expect(e.slow).toBeGreaterThan(w.tick);
  expect(e.slowBps).toBe(5000);
  advance(w, 12);
  place(w, other, 7960);
  advance(w, 2);
  for (const enemy of [e, other]) {
    expect(enemy.nearsightUntil).toBeGreaterThan(w.tick);
    expect(enemy.slow).toBeLessThanOrEqual(w.tick);
    expect(w.skills.slowBps(enemy)).toBe(0);
  }
  advance(w, 66);
  expect(e.nearsightUntil).toBeLessThanOrEqual(w.tick);
});

it('Spirit Cleave caps the sum of the physical and magic hits against monsters', () => {
  const { w, h, e } = statParityArena('yone', 'lux');
  const monster = w.monsters[0]!;
  monster.hp = monster.maxHp = 15000;
  w.place(monster, e.position);
  const damage = vi.spyOn(w, 'damage');
  cast(w, h, 'W', undefined, e.position);
  advance(w, 12);
  const packets = damage.mock.calls.filter(a => a[0] === h && a[1] === monster && a[6]?.slot === 'W');
  expect(packets.map(a => a[3])).toEqual(['physical', 'magic']);
  expect(packets[0]![2] + packets[1]![2]).toBeCloseTo(frozenCalculation(h, 'W', 'MonsterDamageCap', monster));
});

it('dying clears both resistances from Quickdraw', () => {
  const { w, h, e } = statParityArena('graves', 'lux');
  const before = [h.stats.armor, h.stats.magicResist];
  cast(w, h, 'E', undefined, e.position);
  expect(h.stats.armor).toBeGreaterThan(before[0]!);
  w.damage(e, h, 5000, 'true', 'effect');
  expect(h.hp).toBe(0);
  expect([h.stats.armor, h.stats.magicResist]).toEqual(before);
});

it('a stealth ward cannot intercept a charm or register a projectile contact', () => {
  const { w, h, e } = statParityArena('ahri', 'lux');
  const ward = w.deploy(e, 'stealth', { x: 7750, y: 8000 }, 3, 100);
  cast(w, h, 'E', undefined, e.position);
  advance(w, 12);
  expect(e.tauntMode).toBe('charm');
  expect(w.events.some(v => v.kind === 'missile_hit' && v.targetId === ward.id)).toBe(false);
  expect(ward.hp).toBe(3);
});

it.each(['xayah', 'sivir'])('%s Q does not count a ward as a falloff target', slug => {
  function hits(withWard: boolean) {
    const { w, h, e } = statParityArena(slug, 'lux');
    if (withWard) w.deploy(e, 'control', { x: 7750, y: 8000 }, 3, 100);
    const results: number[] = [];
    e.afterHit = (_w, _s, n) => results.push(n);
    cast(w, h, 'Q', undefined, e.position);
    advance(w, 45);
    return results;
  }
  const open = hits(false);
  expect(open.length).toBe(2);
  expect(hits(true)).toEqual(open);
});

it('an ordinary targeted ranged attack can still remove a visible control ward segment', () => {
  const { w, h, e } = statParityArena('ahri', 'lux');
  const ward = w.deploy(e, 'control', { x: 7750, y: 8000 }, 3, 100);
  w.fog.refresh();
  cast(w, h, 'AA', ward);
  advance(w, 20);
  expect(ward.hp).toBe(ward.maxHp - 1);
});

it('Zeri Q can still remove a visible control ward segment', () => {
  const { w, h, e } = statParityArena('zeri', 'lux');
  const ward = w.deploy(e, 'control', { x: 7750, y: 8000 }, 3, 100);
  w.fog.refresh();
  expect(w.skills.cast(h, { slot: 'AA', targetUnitId: ward.id })).toBe(true);
  advance(w, 9);
  expect(ward.hp).toBe(3);
  cast(w, h, 'Q', undefined, ward.position);
  advance(w, 10);
  expect(ward.hp).toBe(2);
});

it('Ahri earns a separate heal every nine minion or monster kills', () => {
  const { w, h } = statParityArena('ahri', 'lux');
  h.hp -= 200;
  const before = h.hp, monster = w.monsters[0]!;
  for (let i = 0; i < 8; i++) h.hooks!.kill!(w, h, monster);
  expect(h.hp).toBe(before);
  h.hooks!.kill!(w, h, monster);
  expect(h.hp - before).toBe(Math.round(frozenCalculation(h, 'P', 'MinionHeal')));
  expect(h.counter).toBe(0);
});

it('Fox-Fire has only three tracking flames, with reduced repeat damage', () => {
  const { w, h, e } = statParityArena('ahri', 'lux');
  e.stats.magicResist = 0;
  const packets: number[] = [];
  e.afterHit = (_w, _s, n) => packets.push(n);
  const normal = h.stats.moveSpeed;
  cast(w, h, 'W');
  advance(w, 6);
  const boosted = h.stats.moveSpeed;
  expect(boosted).toBeGreaterThan(normal);
  advance(w, 16);
  expect(packets).toEqual([40, 16, 16]);
  expect(h.stats.moveSpeed).toBeLessThan(boosted);
  advance(w, 30);
  expect(h.stats.moveSpeed).toBe(normal);
});

it('Fox-Fire cannot blast a whole wave, even with five visible champions', () => {
  const { w, h } = statParityArena('ahri', 'lux');
  let hits = 0;
  w.teams.red.forEach((u, i) => { place(w, u, 7900, 7800 + i * 100); u.afterHit = () => hits++; });
  cast(w, h, 'W');
  advance(w, 23);
  expect(hits).toBe(3);
});

it.each(['ahri', 'sivir'])('%s return missile follows a moving owner and stops there', slug => {
  const { w, h, e } = statParityArena(slug, 'lux');
  cast(w, h, 'Q', undefined, { x: 9000, y: 8000 });
  advance(w, slug === 'ahri' ? 20 : 23);
  const back = w.skills.missiles.find(m => m.owner === h && m.token.slot === 'Q')!;
  expect(back.dx).toBeLessThan(0);
  place(w, h, 7950, 8350);
  advance(w, 20);
  expect(Math.hypot(h.position.x - back.position.x, h.position.y - back.position.y)).toBeLessThan(3);
  expect(e.hp).toBeLessThan(e.maxHp);
});

it('Yone W grants no shield on a miss and scales with champions struck', () => {
  for (const n of [0, 1, 2]) {
    const { w, h, e, other } = statParityArena('yone', 'lux');
    place(w, e, n === 0 ? 7100 : 7900);
    place(w, other, n === 2 ? 8100 : 7000);
    cast(w, h, 'W', undefined, { x: 8500, y: 8000 });
    advance(w, 11);
    expect(h.shield).toBe(n === 0 ? 0 : n === 1 ? 80 : 100);
  }
});

it('Yone splits every other basic attack without giving extra attack procs', () => {
  const { w, h, e } = statParityArena('yone', 'lux');
  e.stats.armor = 100; e.stats.magicResist = 0;
  const first = e.hp;
  basicAttack(w, h, e);
  const second = e.hp;
  basicAttack(w, h, e);
  expect(first - second).toBe(Math.round(h.stats.attackDamage / 2));
  expect(second - e.hp).toBeGreaterThan(first - second);
  expect(second - e.hp).toBeLessThan(h.stats.attackDamage);
});

it('Yone R crosses the first target, catches the back line and blinks behind the last champion', () => {
  const { w, h, e, other } = statParityArena('yone', 'lux');
  place(w, e, 7820); place(w, other, 8300);
  cast(w, h, 'R', undefined, { x: 7850, y: 8000 });
  advance(w, 23);
  expect(h.position.x).toBe(8500);
  expect([e, other].every(x => x.hp < x.maxHp && (x.forcedMove || x.airborneUntil > w.tick))).toBe(true);
  advance(w, 6);
  expect(e.position.x).toBeGreaterThan(7820);
  expect(e.airborneUntil).toBeGreaterThan(w.tick);
});

it('Yone spirit accelerates, returns to the body and drops the speed bonus', () => {
  const { w, h } = statParityArena('yone', 'lux');
  const speed = h.stats.moveSpeed, start = { ...h.position };
  cast(w, h, 'E', undefined, { x: 8000, y: 8000 });
  advance(w, 8); const early = h.stats.moveSpeed;
  expect(early).toBeGreaterThan(speed);
  advance(w, 70); expect(h.stats.moveSpeed).toBeGreaterThan(early);
  advance(w, 23); expect(h.position).toEqual(start);
  expect(h.stats.moveSpeed).toBe(speed);
});

it('Yone Q and W use bonus attack speed for windup and cooldown', () => {
  for (const slot of ['Q', 'W'] as const) {
    const { w, h, e } = statParityArena('yone', 'lux');
    h.items = { attackSpeedBps: 10000 }; refresh(h, w.tick);
    cast(w, h, slot, undefined, e.position);
    expect(h.castLockUntil - w.tick).toBeLessThan(h.spec.kit[slot].primitives[0]!.castDelayTicks);
    expect(h.skills[slot].cooldownTicks).toBeLessThan(h.spec.kit[slot].cooldownTicksByRank[0]!);
  }
});

it('Graves R recoils away from the aim, and cannot damage the first champion twice', () => {
  const { w, h, e, other } = statParityArena('graves', 'lux');
  place(w, other, 8250);
  e.stats.armor = other.stats.armor = 0;
  const impacts: number[] = [];
  e.afterHit = (_w, _s, n) => impacts.push(n);
  other.afterHit = (_w, _s, n) => impacts.push(n);
  cast(w, h, 'R', e);
  expect(e.hp).toBe(e.maxHp);
  advance(w, 20);
  expect(impacts).toEqual([275, 200]);
  expect(h.position.x).toBeLessThan(7600);
});

it('Graves R has recoil even if no target was specified or hit', () => {
  const { w, h } = statParityArena('graves', 'lux');
  cast(w, h, 'R', undefined, { x: 7000, y: 8000 });
  advance(w, 10);
  expect(h.position.x).toBe(8000);
});

it('Graves Q detonates back along the powder trail even with a distant aim point', () => {
  const { w, h, e } = statParityArena('graves', 'lux');
  e.stats.armor = 0;
  const impacts: number[] = [];
  e.afterHit = (_w, _s, n) => impacts.push(n);
  cast(w, h, 'Q', undefined, { x: 8525, y: 8000 });
  advance(w, 46);
  expect(impacts).toEqual([50, 80]);
});

it('Graves E distinguishes a forward dash, restores a shell and grants both resistances', () => {
  const { w, h, e } = statParityArena('graves', 'lux');
  const armor = h.stats.armor, mr = h.stats.magicResist;
  h.mana = 0;
  cast(w, h, 'E', undefined, e.position);
  expect(h.mana).toBe(1);
  expect(h.stacks.true_grit).toBe(2);
  expect(h.stats.armor - armor).toBe(14);
  expect(h.stats.magicResist - mr).toBe(7);
  advance(w, 85);
  expect(h.stats.armor).toBe(armor);
  expect(h.stats.magicResist).toBe(mr);
});
