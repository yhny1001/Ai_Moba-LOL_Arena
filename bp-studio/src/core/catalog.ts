import manifest from '../data/champions-manifest.json';

export const lanes = ['TOP', 'JUG', 'MID', 'ADC', 'SUP'] as const;
export type Lane = (typeof lanes)[number];
export const laneLabels = { TOP: '上路', JUG: '打野', MID: '中路', ADC: '下路', SUP: '辅助' };
export const sides = ['blue', 'red'] as const;
export type Side = (typeof sides)[number];
export const opposite = (side: Side): Side => (side === 'blue' ? 'red' : 'blue');
export const spells = [
  'flash',
  'teleport',
  'smite',
  'ignite',
  'heal',
  'exhaust',
  'cleanse',
  'barrier',
  'ghost',
] as const;
export type Spell = (typeof spells)[number];
export const champions = manifest.champions;
export type Champion = (typeof champions)[number];
export const catalog = new Map(champions.map((c) => [c.slug, c]));
export const square = (slug: string) => '/cdragon/square/' + slug + '.png';
export const splash = (slug: string) => '/cdragon/centered/' + slug + '.jpg';
export function searchHeroes(query: string, lane: Lane | 'ALL') {
  const term = query.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, '');
  const rank = (c: Champion) =>
    !term ? 0 : c.search.includes(term) ? 0 : c.search.some((s) => s.startsWith(term)) ? 1 : 2;
  return champions
    .filter(
      (c) => (lane === 'ALL' || c.lanes.includes(lane)) && (!term || c.search.some((s) => s.includes(term))),
    )
    .sort((a, b) => rank(a) - rank(b));
}
