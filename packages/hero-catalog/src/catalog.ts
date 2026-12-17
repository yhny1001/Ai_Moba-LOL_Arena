import { ChampionCatalogSchema, freezeData } from '@arena/protocol';
import type { ChampionClass, ChampionSpec, LolChampionSpec } from '@arena/protocol';
import { buildChampion } from './hero-design.js';
import { assassins } from './heroes/assassins.js';
import { fighters } from './heroes/fighters.js';
import { mages } from './heroes/mages.js';
import { marksmen } from './heroes/marksmen.js';
import { supports } from './heroes/supports.js';
import { tanks } from './heroes/tanks.js';
import { OPENROUTER_MODEL_SNAPSHOT } from './openrouter-snapshot.js';

export const CATALOG_VERSION = 'openrouter-64-v2';

const models = new Map(OPENROUTER_MODEL_SNAPSHOT.map(model => [model.modelId, model]));
const rosters = [
  ['Fighter', fighters], ['Tank', tanks], ['Assassin', assassins],
  ['Mage', mages], ['Marksman', marksmen], ['Support', supports],
] as const;
export const CHAMPION_CATALOG = freezeData(ChampionCatalogSchema.parse(
  rosters.flatMap(([role, roster]) => roster.map(design => buildChampion(design, role, models.get(design.modelId)!))),
));

const bySlug: Record<string, ChampionSpec> = Object.create(null);
for (const hero of CHAMPION_CATALOG) bySlug[hero.slug] = hero;
export const CHAMPION_BY_SLUG = Object.freeze(bySlug);

export function getChampionBySlug(slug: string): ChampionSpec | undefined;
export function getChampionBySlug<T extends LolChampionSpec>(slug: string, catalog: readonly T[]): T | undefined;
export function getChampionBySlug(slug: string, catalog: readonly LolChampionSpec[] = CHAMPION_CATALOG) {
  return catalog === CHAMPION_CATALOG ? CHAMPION_BY_SLUG[slug] : catalog.find(hero => hero.slug === slug);
}
export function requireChampionBySlug(slug: string): ChampionSpec;
export function requireChampionBySlug<T extends LolChampionSpec>(slug: string, catalog: readonly T[]): T;
export function requireChampionBySlug(slug: string, catalog: readonly LolChampionSpec[] = CHAMPION_CATALOG) {
  const hero = getChampionBySlug(slug, catalog);
  if (!hero) throw new Error('Unknown champion: ' + slug);
  return hero;
}
export function listChampionsByClass(role: ChampionClass): readonly ChampionSpec[];
export function listChampionsByClass<T extends LolChampionSpec>(role: ChampionClass, catalog: readonly T[]): readonly T[];
export function listChampionsByClass(role: ChampionClass, catalog: readonly LolChampionSpec[] = CHAMPION_CATALOG): readonly LolChampionSpec[] {
  return catalog.filter(hero => hero.class === role);
}
export function formatChampionBannerName(hero: LolChampionSpec): string {
  return `${hero.name} · ${hero.title}`;
}
export { LOL_CATALOG, LOL_M1_CATALOG, LOL_SNAPSHOT_PATCH, findLolChampion, requireLolChampion } from './lol/index.js';
