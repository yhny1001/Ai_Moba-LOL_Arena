import { expect, it } from 'vitest';
import { spawnMinion, updateBattlefield } from '../src/battlefield.js';
import { updateHero } from '../src/combat.js';
import { lolArena } from './fixtures.js';

it('credits half-second ambient income from 1:05, including every payout during death', () => {
  const { w, h, e } = lolArena('ashe', 'orianna');
  e.hp = 0;
  e.respawnAt = 5000;
  const balances = [h, e].map(hero => [hero.gold, hero.earned]);
  for (let tick = 599; tick <= 2299; tick++) {
    w.tick = tick;
    for (const hero of [h, e]) updateHero(w, hero);
    const payouts = Math.max(0, Math.floor((tick - 1300) / 10) + 1);
    for (const [i, hero] of [h, e].entries()) {
      const amount = Math.floor(payouts * 102 / 100);
      expect([hero.gold, hero.earned]).toEqual(balances[i]!.map(value => value + amount));
    }
  }
  expect(e.hp).toBe(0);
});

it('spawns the scheduled full waves and removes a melee on midgame cannon waves and a caster after 30:00', () => {
  const { w } = lolArena('ashe', 'orianna');
  const schedule = [
    [29, 0, 0, 0], [30, 3, 3, 0], [90, 3, 3, 1], [810, 3, 3, 1], [840, 3, 3, 0],
    [865, 2, 3, 1], [870, 0, 0, 0], [890, 3, 3, 0], [900, 0, 0, 0], [915, 2, 3, 1],
    [1465, 2, 3, 1], [1490, 3, 3, 0], [1515, 2, 3, 1], [1540, 2, 3, 1],
    [1765, 2, 3, 1], [1790, 2, 3, 1], [1800, 0, 0, 0], [1810, 2, 2, 1], [1830, 2, 2, 1],
  ] as const;
  for (const [second, melee, ranged, siege] of schedule) {
    const before = w.minions.length;
    w.tick = second * 20;
    updateBattlefield(w);
    const spawned = w.minions.slice(before);
    for (const side of ['blue', 'red']) for (const lane of ['top', 'mid', 'bot']) {
      const group = spawned.filter(m => m.side === side && m.lane === lane);
      expect(group.map(m => m.kind), 'time ' + second).toEqual([
        ...Array(melee).fill('melee'), ...Array(ranged).fill('ranged'), ...Array(siege).fill('siege'),
      ]);
    }
  }
});

it('pays a siege minion’s spawn bounty when the last hit crosses a bounty upgrade', () => {
  const { w, h } = lolArena('ashe', 'orianna');
  w.tick = 1800;
  const first = spawnMinion(w, 'red', 'mid', 'siege', h.position);
  w.tick = 3600;
  const next = spawnMinion(w, 'red', 'mid', 'siege', h.position);
  const before = h.gold;
  w.damage(h, first, first.hp, 'true');
  expect(h.gold - before).toBe(51);
  const afterFirst = h.gold;
  w.damage(h, next, next.hp, 'true');
  expect(h.gold - afterFirst).toBe(52);
});
