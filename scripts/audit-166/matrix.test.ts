import { expect, it } from 'vitest';
import { assignTeamLineup, getChampionRoleTier, LOL_CATALOG } from '../../packages/hero-catalog/src/index.js';
import { roleAffinity } from '../../packages/hero-catalog/src/lineup.js';
import { roleOf, SEAT_IDS, seatsForSide, sideOf, SIDES } from '../../packages/protocol/src/index.js';
import { lockAuditDraft } from './match.js';
import { createAuditMatrix } from './matrix.js';

it('reserves every primary once and fills 54 distinct match seats with eligible off-role picks', () => {
  const games = createAuditMatrix();
  expect(games).toEqual(createAuditMatrix());
  expect(games).toHaveLength(22);
  expect(new Set(games.map(game => game.seed)).size).toBe(22);
  const primaries: string[] = [];
  let offRoleCount = 0;
  for (const game of games) {
    expect(game.seats).toHaveLength(10);
    expect(new Set(game.seats.map(seat => seat.heroId)).size).toBe(10);
    for (const [index, id] of SEAT_IDS.entries()) {
      const seat = game.seats[index]!;
      const hero = LOL_CATALOG.find(h => h.slug === seat.heroId)!;
      expect(seat.role).toBe(roleOf(id));
      expect(seat.team).toBe(sideOf(id));
      expect(seat.affinity).toBe(roleAffinity(id, hero));
      expect(seat.primary).toBe(getChampionRoleTier(hero.slug, seat.role) === 'primary');
      if (seat.primary) primaries.push(hero.slug);
      else {
        offRoleCount++;
        expect(seat.affinity).toBeGreaterThanOrEqual(85);
      }
    }
  }
  expect(primaries).toHaveLength(166);
  expect(primaries.sort()).toEqual(LOL_CATALOG.map(h => h.slug).sort());
  expect(offRoleCount).toBe(54);
});

it('locks each scheduled pick with production opponent-aware spells, keystone and jungle pet', () => {
  for (const game of createAuditMatrix()) {
    const draft = lockAuditDraft(game);
    expect(draft).toEqual(lockAuditDraft(game));
    for (const side of SIDES) {
      const team = game.seats.filter(seat => seat.team === side);
      const opponents = game.seats.filter(seat => seat.team !== side).map(seat => seat.heroId);
      const seatMap = Object.fromEntries(seatsForSide(side).map(id =>
        [id, team.find(seat => seat.role === roleOf(id))!.heroId]));
      const recommended = assignTeamLineup(side, team.map(seat => seat.heroId), LOL_CATALOG, seatMap, opponents);
      for (const id of seatsForSide(side)) {
        expect(draft.assignments[id].championId).toBe(seatMap[id]);
        expect(draft.assignments[id]).toEqual(recommended[id]);
      }
    }
  }
});
