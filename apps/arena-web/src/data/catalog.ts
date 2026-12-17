import { ChampionCatalogSchema, LolChampionCatalogSchema, FAMILIES, FAMILY_IDS, SEAT_IDS, SKILL_SLOTS } from '@arena/protocol';
import type { ChampionClass, ChampionSpec, FamilyId, LaneRole, LolChampionSpec, SeatId } from '@arena/protocol';
import { LOL_WEAPON_CATALOG } from '@arena/voxkit';
import bundled from './s16-catalog.json' with { type: 'json' };
import type { ChampionProfile } from './champion-profile.js';
import { definitions, rows } from './catalog-snapshot.js';

export const CATALOG: readonly ChampionSpec[] = ChampionCatalogSchema.parse(
  rows.map((row) => {
    const kit: Record<string, unknown> = { passive: row.kit.passive };
    for (const slot of SKILL_SLOTS) {
      const { primitives, mana, cooldown, ...skill } = row.kit[slot];
      kit[slot] = {
        ...skill,
        primitives: primitives.map((i) => definitions[i]),
        manaCostByRank: definitions[mana],
        cooldownTicksByRank: definitions[cooldown],
      };
    }
    return {
      ...row,
      kit,
      prototype: definitions[row.prototype],
      baseStats: definitions[row.baseStats],
      growthPerLevel: definitions[row.growthPerLevel],
    };
  }),
);
export function bySeat<T>(make: (seat: SeatId, i: number) => T): Record<SeatId, T> {
  return Object.fromEntries(SEAT_IDS.map((seat, i) => [seat, make(seat, i)])) as Record<SeatId, T>;
}
export const seatFamily = bySeat((id) => FAMILY_IDS.find((family) => FAMILIES[family].defaultSeat === id)!);
export const seatName = (id: SeatId) => FAMILIES[seatFamily[id]].displayName;
export const familyName = (id: FamilyId) => FAMILIES[id].displayName;
export const roleNames: Record<ChampionClass, string> = {
  Fighter: '战士',
  Tank: '坦克',
  Assassin: '刺客',
  Mage: '法师',
  Marksman: '射手',
  Support: '辅助',
};
export const laneNames = { top: '上路', jungle: '打野', mid: '中路', bot: '下路', support: '辅助' };
export const catalogIndex = <H extends Pick<ChampionProfile, 'slug'>>(list: readonly H[]) => new Map(list.map((h) => [h.slug, h]));

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export function clock(ticks: number) {
  const seconds = Math.floor(Math.max(0, ticks) / 20);
  return [Math.floor(seconds / 60), seconds % 60].map((v) => String(v).padStart(2, '0')).join(':');
}

/** Slugs and hook IDs sometimes use Riot's mixed case or snake case (LeeSin / lee_sin). */
export function championKey(hero: Pick<LolChampionSpec, 'slug'>) {
  return hero.slug.toLowerCase().replace(/^lol[_-]/, '').replace(/[_-]/g, '');
}

export type ChampionLane = LaneRole;
export const championLanes = Object.keys(laneNames) as ChampionLane[];
type SnapshotProfile = Pick<ChampionProfile, 'slug' | 'name' | 'title' | 'class' | 'resourceType' | 'lolPatch' |
  'lolChampionKey' | 'baseStats' | 'growthPerLevelCenti' | 'attackSpeedGrowthBps'> & {
  kit: { passive: Pick<ChampionProfile['kit']['passive'], 'name' | 'description'> } &
    Record<typeof SKILL_SLOTS[number], Pick<ChampionProfile['kit']['Q'], 'name' | 'description' | 'cooldownTicksByRank' | 'manaCostByRank'>>;
};
const snapshotRows = bundled.roster as readonly { slug: string; lanes: ChampionLane[]; profile?: SnapshotProfile }[];
const laneIndex = new Map(snapshotRows.map(r => [championKey(r), r.lanes]));
export function lanesForChampion(hero: Pick<ChampionProfile, 'slug'>): readonly ChampionLane[] {
  return laneIndex.get(championKey(hero)) ?? [];
}

function fromSnapshot(row: SnapshotProfile): ChampionProfile {
  const spell = (slot: typeof SKILL_SLOTS[number]) => ({ ...row.kit[slot], primitives: [] });
  const g = row.growthPerLevelCenti!;
  return { ...row,
    weaponId: LOL_WEAPON_CATALOG.find(w => w.weaponId.startsWith(row.slug + '_'))?.weaponId ?? row.class.toLowerCase(),
    growthPerLevel: { health: Math.round(g.health / 100), mana: Math.round(g.mana / 100),
      armor: Math.round(g.armor / 100), magicResist: Math.round(g.magicResist / 100),
      attackDamage: Math.round(g.attackDamage / 100), abilityPower: 0, attackRange: 0, moveSpeed: 0, attacksPerThousandTicks: 0 },
    kit: { passive: row.kit.passive, Q: spell('Q'), W: spell('W'), E: spell('E'), R: spell('R') },
  };
}
const official = catalogIndex(LolChampionCatalogSchema.parse(bundled.champions));
export const S16_CATALOG: readonly ChampionProfile[] = snapshotRows.map(row => official.get(row.slug) ?? fromSnapshot(row.profile!));
const byKey = new Map(S16_CATALOG.map(h => [championKey(h), h]));
export const heroes = catalogIndex<ChampionProfile>([...CATALOG, ...S16_CATALOG]);

/** Old servers may identify an S16 champion but still send an exhibition kit. */
export function resolveChampion(slug: string, pool: readonly ChampionProfile[]) {
  const local = byKey.get(championKey({ slug }));
  const supplied = pool.find(h => h.slug === slug) ?? (local && pool.find(h => championKey(h) === championKey(local)));
  if (supplied?.lolPatch && supplied.kit.R.primitives.length) return supplied;
  return official.get(local?.slug ?? '') ?? local ?? supplied ?? heroes.get(slug);
}
export function spectatorPool(tournament: unknown, s16?: unknown): readonly ChampionProfile[] {
  const archived = parseChampionPool(tournament);
  if (s16 === undefined) return archived.map(h => {
    const local = byKey.get(championKey(h));
    return official.get(local?.slug ?? '') ?? (h.hookId && h.lolPatch ? h : local ?? h);
  });
  const published = catalogIndex(parseChampionPool(s16));
  const current = S16_CATALOG.map(h => published.get(h.slug) ?? h);
  const all = catalogIndex(current);
  for (const h of [...published.values(), ...archived]) if (!all.has(h.slug)) all.set(h.slug, h);
  return [...all.values()];
}
export function seasonPool(pool: readonly ChampionProfile[]) {
  const current = new Map(byKey);
  for (const h of pool) if (h.lolPatch) current.set(championKey(h), h);
  return [...current.values()];
}
export function parseChampionPool(input: unknown): readonly LolChampionSpec[] {
  const legacy = ChampionCatalogSchema.safeParse(input);
  return legacy.success ? legacy.data : LolChampionCatalogSchema.parse(input);
}
