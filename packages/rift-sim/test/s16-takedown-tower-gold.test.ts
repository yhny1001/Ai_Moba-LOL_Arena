import { expect, it } from 'vitest';
import { statParityArena } from './fixtures.js';

it('pays 100 first blood bonus to the killer and splits the ordinary assist pool including dead seats', () => {
  const { w, h, e, ally } = statParityArena('orianna', 'ashe', 'lux');
  const team = w.teams.blue, second = team[2]!;
  w.tick = 200;
  for (const hero of [h, ally, second]) { hero.hp = 100; hero.mana = 5; }
  w.damage(ally, e, 1, 'true'); w.damage(second, e, 1, 'true');
  second.hp = 0;
  const before = team.map(hero => hero.gold);
  w.damage(h, e, e.hp, 'true');
  expect(team.map((hero, i) => hero.gold - before[i]!)).toEqual([400, 75, 75, 0, 0]);
  for (const hero of [h, ally]) expect([hero.hp, hero.mana, hero.fast]).toEqual([100, 5, 0]);
  expect([second.hp, second.assists]).toEqual([0, 1]);
});

it.each([
  ['outer', 'top', true, 50, 700], ['outer', 'mid', false, 50, 400], ['inner', 'top', false, 25, 600],
  ['inner', 'bot', false, 25, 600], ['inner', 'mid', false, 25, 600], ['inhibitor', 'mid', false, 25, 600],
  ['nexus', null, false, 50, 0], ['nexus', null, true, 50, 300], ['crystal', 'mid', false, 50, 0],
] as const)('pays global and local gold for %s %s (first %s)', (tier, lane, first, global, local) => {
  const { w, h, ally } = statParityArena('orianna', 'ashe');
  const target = w.structures.find(s => s.side === 'red' && s.lane === lane &&
    (tier === 'crystal' ? s.kind === 'inhibitor' : s.tier === tier))!;
  for (const prerequisite of target.prerequisites) prerequisite.hp = 0;
  w.tick = 18000; w.firstTowerClaimed = !first;
  w.place(h, target.position); w.place(ally, target.position); w.teams.blue[4]!.hp = 0;
  const before = w.teams.blue.map(hero => hero.gold);
  w.damage(h, target, target.hp * 100, 'true');
  expect(target.hp).toBe(0);
  expect(w.teams.blue.map((hero, i) => hero.gold - before[i]!)).toEqual([global + Math.ceil(local / 2), global + Math.floor(local / 2), global, global, global]);
});
