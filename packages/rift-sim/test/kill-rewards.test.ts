import { expect, it } from 'vitest';
import { updateBattlefield } from '../src/battlefield.js';
import { opposite, refresh } from '../src/entities.js';
import { buy } from '../src/shop.js';
import { arena, controller } from './fixtures.js';

it.each(['blue', 'red'] as const)('awards First Blood and living takedown resets to %s without any permanent 3-kill Blood Feat aura', side => {
  const w = arena(), team = w.teams[side], foes = w.teams[opposite(side)];
  const killer = team[0]!, assist = team[1]!, deadAssist = team[2]!;
  w.tick = 80;
  for (const h of team) { h.level = 18; refresh(h, w.tick); }
  expect(buy(killer, 'boots', w.tick)).toBe(true);
  assist.gold = 1100;
  expect(buy(assist, 'sorcerer_shoes', w.tick)).toBe(true);
  w.damage(null, foes[4]!, foes[4]!.hp, 'true');
  expect(w.firstBloodClaimed).toBe(false);
  for (const h of [killer, assist]) { h.hp = h.maxHp - 500; h.mana = 10; }
  assist.fast = w.tick + 50; assist.fastBps = 1200;
  const gold = team.map(h => h.gold), before = team.map(h => ({ ...h.stats }));
  const victim = foes[0]!;
  w.damage(assist, victim, 1, 'true'); w.damage(deadAssist, victim, 1, 'true');
  deadAssist.hp = 0; deadAssist.mana = 0;
  w.damage(killer, victim, victim.hp, 'true');
  expect(w.firstBloodClaimed).toBe(true);
  expect(team.map((h, i) => h.gold - gold[i]!)).toEqual([450, 150, 150, 0, 0]);
  for (const h of [killer, assist]) {
    expect(h.hp).toBe(h.maxHp - 430);
    expect(h.mana).toBe(10 + Math.round(h.maxMana * 0.15));
    expect(h.experience).toBe(302);
  }
  expect([killer.fast, killer.fastBps, assist.fast, assist.fastBps]).toEqual([115, 1000, 130, 1200]);
  expect(deadAssist).toMatchObject({ hp: 0, mana: 0, fast: 0, assists: 1 });

  w.damage(killer, foes[1]!, 1, 'true');
  w.damage(assist, foes[1]!, foes[1]!.hp, 'true');
  expect([killer.gold - gold[0]!, assist.gold - gold[1]!]).toEqual([550, 450]);
  w.damage(team[3]!, foes[2]!, foes[2]!.hp, 'true');
  for (const [i, h] of team.entries()) {
    refresh(h, w.tick + 1);
    expect(h.stats.attackDamage).toBe(before[i]!.attackDamage);
    expect(h.stats.abilityPower).toBe(before[i]!.abilityPower);
    expect(h.stats.moveSpeed).toBe(before[i]!.moveSpeed);
  }
});

it('splits plates and first turret gold by seat at their respective radii, with a remote last-hit fallback', () => {
  const w = arena(), team = w.teams.blue, turret = w.units.get('red-mid-outer')!;
  const distances = [0, 1200, 1201, 1350, 1351];
  for (const [i, h] of team.entries()) w.place(h, { x: turret.position.x - distances[i]!, y: turret.position.y });
  w.tick = 16799;
  w.damage(team[0]!, turret, turret.maxHp / 5, 'true');
  expect(team.map(h => h.gold - 500)).toEqual([83, 82, 0, 0, 0]);
  const gold = team.map(h => h.gold);
  w.tick = 16800;
  w.damage(team[4]!, turret, turret.hp, 'true');
  expect(team.map((h, i) => h.gold - gold[i]!)).toEqual([193, 193, 192, 192, 80]);
  expect(w.firstTowerClaimed).toBe(true);
  const second = w.units.get('blue-top-outer')!, attacker = w.heroes.R4;
  w.place(w.heroes.R1, second.position); w.heroes.R1.hp = 0;
  w.damage(attacker, second, second.hp, 'true');
  expect(w.teams.red.map(h => h.gold - 500)).toEqual([80, 80, 80, 380, 80]);
  const third = w.units.get('blue-bot-outer')!, beforeThird = w.teams.red.map(h => h.gold);
  for (const h of w.teams.red) w.place(h, third.position);
  w.damage(attacker, third, third.hp, 'true');
  expect(w.teams.red.map((h, i) => h.gold - beforeThird[i]!)).toEqual([80, 155, 155, 155, 155]);
});

it.each(['baron', 'elder_dragon'] as const)('%s damages both teams in the pit every 28 ticks and refreshes corruption', kind => {
  const w = arena(), boss = w.monsters.find(m => m.kind === kind)!;
  const { B1: tank, B2: ally, R1: opponent, R2: outside } = w.heroes;
  w.tick = 24001; boss.respawnAt = w.tick; updateBattlefield(w);
  for (const [hero, distance] of [[tank, 0], [ally, 440], [opponent, 560], [outside, 561]] as const) {
    w.place(hero, { x: boss.position.x + distance, y: boss.position.y });
    hero.hp = hero.maxHp = 10000; hero.stats.armor = hero.stats.magicResist = 100;
  }
  w.damage(tank, boss, 1, 'true'); updateBattlefield(w);
  expect([tank.hp, ally.hp, opponent.hp, outside.hp]).toEqual([10000 - 270 - 132, 9868, 9868, 10000]);
  for (const h of [tank, ally, opponent]) expect(h).toMatchObject({ armorStacks: 3, shredUntil: w.tick + 120, grievous: w.tick + 80 });
  expect(outside.armorStacks).toBe(0);
  w.tick += 27; updateBattlefield(w); expect(opponent.hp).toBe(9868);
  for (const [i, stacks] of [4, 5, 6, 6].entries()) {
    w.tick += i === 0 ? 1 : 28; updateBattlefield(w);
    expect(opponent).toMatchObject({ armorStacks: stacks, shredUntil: w.tick + 120, grievous: w.tick + 80 });
  }
  w.tick += 120; updateBattlefield(w); expect(opponent.armorStacks).toBe(3);
});

it.each(['baron', 'elder_dragon', 'elemental_dragon', 'herald'] as const)('%s pays all allies including dead seats and preserves camp credit', kind => {
  const w = arena(), boss = w.monsters.find(m => m.kind === kind)!, slayer = w.heroes.R2;
  const major = kind === 'baron' || kind === 'elder_dragon';
  w.tick = 100; boss.respawnAt = 100; w.nextMonsterSpawn = 100; updateBattlefield(w);
  w.heroes.R5.hp = 0;
  w.damage(slayer, boss, boss.hp, 'true');
  for (const h of w.teams.red) {
    expect(h.gold - 500).toBe((major ? 220 : 65) + (h === slayer ? 160 : 0));
    expect(h.experience).toBe((major ? 280 : 0) + (h === slayer ? 340 : 0));
  }
  expect(w.heroes.R5.hp).toBe(0);
  expect(w.teams.blue.map(h => h.gold)).toEqual([500, 500, 500, 500, 500]);
});

it.each(['blue', 'red'] as const)('grants Blood-Hunt only while walking toward a visible wounded enemy on %s', side => {
  function walk(hp: number, direction: number, distance: number, stealth = false, path = false) {
    const w = arena(), h = w.teams[side][0]!, e = w.teams[opposite(side)][0]!;
    const sign = side === 'blue' ? 1 : -1;
    w.place(h, { x: 8000, y: 8000 });
    w.place(e, { x: 8000 + distance * sign, y: 8000 });
    h.stats.moveSpeed = 250; e.hp = hp; e.maxHp = 500; e.stealth = stealth ? 20 : 0;
    // An allied eye beyond the chase radius keeps the range boundary independent of sight range.
    w.place(w.teams[side][1]!, { x: e.position.x, y: e.position.y + 400 });
    w.fog.refresh();
    expect(w.fog.seesHero(side, e)).toBe(!stealth);
    const target = { x: 8000 + direction * sign * 100, y: 8000 };
    w.step(controller(id => id !== h.seatId ? {} : { move: path ? { mode: 'path_to', target } : { mode: 'step_dir', dir: { x: direction * sign, y: 0 } } }));
    return (h.position.x - 8000) * sign;
  }
  expect(walk(150, 1, 1100)).toBe(27);
  expect(walk(149, 1, 500, false, true)).toBe(27);
  expect(walk(150, -1, 500)).toBe(-25);
  expect(walk(150, 1, 500, true)).toBe(25);
  expect(walk(151, 1, 500)).toBe(25);
  expect(walk(150, 1, 1101)).toBe(25);
});
