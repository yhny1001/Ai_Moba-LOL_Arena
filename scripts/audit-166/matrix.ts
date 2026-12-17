import { LOL_CATALOG, getChampionRoleTier } from '../../packages/hero-catalog/src/index.js';
import { compareSlug, roleAffinity } from '../../packages/hero-catalog/src/lineup.js';
import { LANE_ROLES, SEAT_IDS, roleOf, sideOf } from '../../packages/protocol/src/index.js';
import type { LaneRole, SeatId, Side } from '../../packages/protocol/src/index.js';
import { SplitMix64 } from '../../packages/rift-sim/src/random.js';

export interface AuditSeat {
  heroId: string;
  role: LaneRole;
  team: Side;
  primary: boolean;
  affinity: number;
}

export interface AuditMatchSpec {
  seed: number;
  seats: AuditSeat[];
}

const firstSeed = 20261601;
const matchCount = 22;

function shuffled<T>(values: T[], rng: SplitMix64): T[] {
  for (let i = values.length - 1; i > 0; i--) {
    const j = rng.int('tiebreak', i + 1);
    [values[i], values[j]] = [values[j]!, values[i]!];
  }
  return values;
}

export function createAuditMatrix(): AuditMatchSpec[] {
  const rng = new SplitMix64(firstSeed);
  const catalog = [...LOL_CATALOG].sort(compareSlug);
  const games = Array.from({ length: matchCount }, () => new Map<SeatId, AuditSeat>());
  const places = games.flatMap(game => SEAT_IDS.map(id => ({ game, id })));

  // Reserve every main before selecting off-lane picks, including Pyke's role correction.
  for (const role of LANE_ROLES) {
    const mains = shuffled(catalog.filter(hero => getChampionRoleTier(hero.slug, role) === 'primary'), rng);
    const slots = shuffled(places.filter(({ id }) => roleOf(id) === role), rng);
    if (mains.length > slots.length) throw new Error('Too many primary picks for ' + role);
    mains.forEach((hero, i) => {
      const { game, id } = slots[i]!;
      game.set(id, { heroId: hero.slug, role, team: sideOf(id), primary: true, affinity: roleAffinity(id, hero) });
    });
  }

  const pairUses = new Map<string, number>();
  const heroUses = new Map<string, number>();
  for (const { game, id } of places) {
    if (game.has(id)) continue;
    const role = roleOf(id);
    const picked = new Set([...game.values()].map(seat => seat.heroId));
    const candidates = shuffled(catalog.filter(hero => !picked.has(hero.slug)
      && getChampionRoleTier(hero.slug, role) !== 'primary' && roleAffinity(id, hero) >= 85), rng);
    const pairCount = (slug: string) => pairUses.get(role + '/' + slug) ?? 0;
    candidates.sort((a, b) => pairCount(a.slug) - pairCount(b.slug)
      || (heroUses.get(a.slug) ?? 0) - (heroUses.get(b.slug) ?? 0)
      || roleAffinity(id, b) - roleAffinity(id, a));
    const hero = candidates[0];
    if (!hero) throw new Error('No eligible off-lane pick for ' + id);
    pairUses.set(role + '/' + hero.slug, pairCount(hero.slug) + 1);
    heroUses.set(hero.slug, (heroUses.get(hero.slug) ?? 0) + 1);
    game.set(id, { heroId: hero.slug, role, team: sideOf(id), primary: false, affinity: roleAffinity(id, hero) });
  }

  return games.map((game, i) => ({ seed: firstSeed + i, seats: SEAT_IDS.map(id => game.get(id)!) }));
}
