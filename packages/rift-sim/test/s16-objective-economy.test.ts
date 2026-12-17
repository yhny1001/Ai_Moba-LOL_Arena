import { expect, it } from 'vitest';
import { packMatchReplay, unpackMatchReplay } from '@arena/protocol';
import { spawnMinion, updateBattlefield } from '../src/battlefield.js';
import { refresh } from '../src/entities.js';
import { arena, statParityArena } from './fixtures.js';

it.each([
  [0, [[430, 11], [275, 20], [750, 39], [1500, 180]]],
  [36000, [[1110, 31], [485, 55], [2250, 109], [3500, 380]]],
  [45000, [[1280, 36], [485, 55], [2625, 129], [4000, 430]]],
  [72000, [[1280, 36], [485, 55], [2625, 129], [4000, 430]]],
] as const)('spawns all four minion types at tick %i with capped growth', (tick, expected) => {
  const { w } = statParityArena('lux', 'zed');
  w.tick = tick;
  expect((['melee', 'ranged', 'siege', 'super'] as const).map(kind => {
    const unit = spawnMinion(w, 'blue', 'mid', kind);
    return [unit.maxHp, unit.attackDamage];
  })).toEqual(expected);
});

it('locks cannon AD and both large minion bounties when each wave spawns', () => {
  const { w, h } = statParityArena('lux', 'zed');
  for (const [birth, ad, gold] of [[1799,39,50],[1800,40.5,51],[8999,45,54],[9000,49,55]] as const) {
    w.tick = birth;
    const cannon = spawnMinion(w, 'red', 'mid', 'siege', h.position);
    const superMinion = spawnMinion(w, 'red', 'mid', 'super', h.position);
    w.tick += 1800;
    expect(cannon.attackDamage).toBe(ad);
    for (const m of [cannon, superMinion]) {
      const before = h.gold;
      w.damage(h, m, m.hp, 'true');
      expect(h.gold - before).toBe(gold);
    }
  }
});

it.each([
  ['elemental_dragon', 75, 160, false], ['elemental_dragon', 75, 160, true],
] as const)('credits %s killer %i gold and %i XP, objective bounty %s', (kind, gold, xp, bounty) => {
  const { w, h, e } = statParityArena('lux', 'zed');
  w.tick = 18000;
  updateBattlefield(w);
  if (bounty) e.earned += 5000;
  const m = w.monsters.find(monster => monster.kind === kind)!;
  const before = w.teams.blue.map(hero => [hero.gold, hero.experience] as const);
  w.damage(h, m, m.hp, 'true');
  expect(m.hp).toBe(0);
  w.teams.blue.forEach((hero, index) => {
    const [priorGold, priorXp] = before[index]!;
    expect(hero.gold - priorGold).toBe((hero === h ? gold : 0) + (bounty ? 60 : 0));
    expect(hero.experience - priorXp).toBe(hero === h ? xp : 0);
  });
});

it.each([
  [false, false, [200, 0, 0, 0, 0]],
  [true, false, [134, 33, 33, 0, 0]],
  [true, true, [194, 93, 93, 60, 60]],
] as const)('shares Herald local gold with nearby allies (%s) independently of bounty (%s)', (nearby, bounty, gold) => {
  const { w, h, e } = statParityArena('lux', 'zed');
  w.tick = 18000;
  updateBattlefield(w);
  const herald = w.monsters.find(monster => monster.kind === 'herald')!;
  const { x, y } = herald.position;
  for (const [index, dx] of [1800, nearby ? 1200 : 1500, nearby ? 1 : 1600, 1201, 0].entries())
    w.place(w.teams.blue[index]!, { x: x + dx, y });
  w.heroes.B5.hp = 0;
  w.place(e, herald.position);
  if (bounty) e.earned += 5000;
  const before = w.heroList.map(hero => [hero.gold, hero.experience] as const);
  w.damage(h, herald, herald.hp, 'true');
  w.damage(h, herald, 1, 'true');
  expect(h.heraldEye).toBe(true);
  w.heroList.forEach((hero, index) => {
    expect(hero.gold - before[index]![0]).toBe(gold[index] ?? 0);
    expect(hero.experience - before[index]![1]).toBe(hero === h ? 240 : 0);
  });
});

it.each(['infernal', 'mountain', 'ocean', 'cloud', 'hextech', 'chemtech'] as const)(
  'locks the %s rift after two kills and awards its soul on the fourth team kill', element => {
    const { w, h, e } = statParityArena('lux', 'zed');
    const dragon = w.monsters.find(m => m.kind === 'elemental_dragon')!;
    const elder = w.monsters.find(m => m.kind === 'elder_dragon')!;
    const available = [dragon.element!, ...w.remainingElements];
    expect(new Set(available).size).toBe(6);
    const firstTwo = available.filter(candidate => candidate !== element).slice(0, 2);
    dragon.element = firstTwo[0]!;
    w.remainingElements.splice(0, w.remainingElements.length, firstTwo[1]!);
    for (const [index, killer] of [h, e, h, h, h].entries()) {
      w.tick = 6000 * (index + 1);
      updateBattlefield(w);
      if (index === 1) w.remainingElements.splice(0, w.remainingElements.length, element);
      if (index >= 2) expect(dragon.element).toBe(element);
      expect(w.soul.blue).toBeNull();
      w.damage(killer, dragon, dragon.hp * 4, 'true'); // Ancient Grudge shields drakes from teams holding Dragon Slayer stacks.
      if (index >= 1) expect(w.riftElement).toBe(element);
    }
    expect(w.soul.blue).toBe(element);
    expect(w.soul.red).toBeNull();
    expect(w.teams.blue.map(hero => hero.dragonBuffs[element])).toEqual([3, 3, 3, 3, 3]);
    expect(dragon.respawnAt).toBe(Infinity);
    expect(elder.respawnAt).toBe(w.tick + 7200);
  },
);

it('immediately grants Baron combat stats to every living ally', () => {
  const { w, h } = statParityArena('lux', 'zed');
  w.tick = 24000;
  updateBattlefield(w);
  for (const hero of w.heroList) {
    hero.level = 18;
    refresh(hero, w.tick);
  }
  w.heroes.B5.hp = 0;
  const prior = w.heroList.map(hero => [hero.stats.attackDamage, hero.stats.abilityPower] as const);
  const baron = w.monsters.find(m => m.kind === 'baron')!;
  w.damage(h, baron, baron.hp, 'true');
  w.heroList.forEach((hero, index) => {
    const buffed = hero.side === h.side && hero.hp > 0;
    const [ad, ap] = prior[index]!;
    expect(hero.baronBuff).toBe(buffed ? 27600 : 0);
    expect(hero.stats.attackDamage - ad).toBe(buffed ? 12 : 0);
    expect(hero.stats.abilityPower - ap).toBe(buffed ? 20 : 0);
  });
});

it('round-trips the opening dragon before any objective dies and reads an older manifest without its history', () => {
  const { w } = statParityArena('lux', 'zed');
  w.step();
  const dragon = w.monsters.find(m => m.kind === 'elemental_dragon')!;
  const { manifest, frameData } = packMatchReplay(w.recorder!.build('blue'));
  const saved = unpackMatchReplay(JSON.parse(JSON.stringify(manifest)), frameData);
  expect(saved.events.some(event => event.kind === 'epic_objective')).toBe(false);
  expect(saved.entities.find(entity => entity.id === dragon.id)).toMatchObject({
    elementHistory: [{ tick: 0, element: dragon.element }],
  });
  const legacy = { ...manifest, entities: manifest.entities.map(entity => {
    if (entity.kind !== 'monster' || entity.id !== dragon.id) return entity;
    return { id: entity.id, kind: entity.kind, monsterKind: entity.monsterKind, campId: entity.campId };
  }) };
  expect(unpackMatchReplay(legacy, frameData).entities.find(entity => entity.id === dragon.id)).not.toHaveProperty('elementHistory');
  const classic = arena({ recordReplay: true });
  expect(classic.recorder!.entities.some(entity => entity.id === dragon.id)).toBe(false);
});

it('records each newly selected dragon at the kill tick and keeps exactly three entries through soul', () => {
  const { w, h } = statParityArena('lux', 'zed');
  const dragon = w.monsters.find(m => m.kind === 'elemental_dragon')!;
  const expected = [{ tick: 0, element: dragon.element! }];
  for (let kill = 1; kill <= 4; kill++) {
    w.tick = kill * 6000;
    updateBattlefield(w);
    expect(dragon.hp).toBeGreaterThan(0);
    expect(dragon.element).toBe(expected.at(-1)!.element);
    w.damage(h, dragon, dragon.hp * 4, 'true');
    if (kill <= 2) expected.push({ tick: w.tick, element: dragon.element! });
    expect(w.recorder!.entities.find(entity => entity.id === dragon.id)).toMatchObject({ elementHistory: expected });
  }
  expect(new Set(expected.map(entry => entry.element)).size).toBe(3);
  expect(expected[2]?.element).toBe(w.soul.blue);
});
