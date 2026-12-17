import { readFileSync } from 'node:fs';
import { LOL_CATALOG, LOL_SNAPSHOT_PATCH } from '@arena/hero-catalog';
import { LolSnapshotSchema, SKILL_SLOTS } from '@arena/protocol';

// Only this Node-side adapter needs the raw CommunityDragon records. The same
// projection is embedded in the offline web build and served over HTTP.
export function readSpectatorCatalog() {
  const url = new URL('../data/lol-patch-' + LOL_SNAPSHOT_PATCH + '.snapshot.json', import.meta.resolve('@arena/hero-catalog'));
  const snapshot = LolSnapshotSchema.parse(JSON.parse(readFileSync(url, 'utf8')));
  const specs = new Map(LOL_CATALOG.map(h => [h.slug, h]));
  return {
    patch: snapshot.patch,
    champions: LOL_CATALOG,
    roster: snapshot.champions.map(row => {
      const identity = { slug: row.slug, lanes: [row.lane, ...row.secondaryLanes] };
      if (specs.has(row.slug)) return identity;
      const { stats: s, simDerived: d } = row;
      return { ...identity, profile: {
        slug: row.slug, name: row.name, title: row.title, class: row.tags[0]!, resourceType: row.resourceType,
        lolPatch: snapshot.patch, lolChampionKey: row.key,
        baseStats: { health: Math.round(s.hp), mana: Math.round(s.mp), attackDamage: Math.round(s.attackdamage),
          armor: Math.round(s.armor), magicResist: Math.round(s.spellblock), abilityPower: 0,
          moveSpeed: d.moveSpeed, attackRange: s.attackrange, attacksPerThousandTicks: d.attacksPerThousandTicks },
        growthPerLevelCenti: d.growthPerLevelCenti, attackSpeedGrowthBps: d.attackSpeedGrowthBps,
        kit: {
          passive: { name: row.passive.name, description: row.passive.description },
          ...Object.fromEntries(SKILL_SLOTS.map(slot => [slot, {
            name: row.spells[slot].name, description: row.spells[slot].description,
            cooldownTicksByRank: d.cooldownTicksByRank[slot], manaCostByRank: d.costByRank[slot],
          }])),
        },
      } };
    }),
  };
}
