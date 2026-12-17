import { seatsForSide, sideOf, SIDES, type DragonElement, type HighlightMarker, type Side } from '@arena/protocol';
import { clamp } from '../data/catalog.js';
import { latest, type ReplayIndex } from '../services/replayIndex.js';

export const highlightFilters = ['精选', '击杀', '目标', '合击', '全部'] as const;
export type HighlightFilter = typeof highlightFilters[number];
const categories: Record<HighlightMarker['kind'], '击杀' | '目标' | '合击'> = {
  first_blood: '击杀', solo_kill: '击杀', multi_kill: '击杀', teamfight: '击杀', ace: '击杀',
  dragon: '目标', baron: '目标', steal: '目标', tower: '目标', contract: '合击',
};

export function highlightDirectory(highlights: readonly HighlightMarker[]) {
  const groups: Record<HighlightFilter, readonly HighlightMarker[]> = {
    全部: highlights, 精选: highlights.filter(h => categories[h.kind] !== '合击'),
    击杀: highlights.filter(h => categories[h.kind] === '击杀'),
    目标: highlights.filter(h => categories[h.kind] === '目标'),
    合击: highlights.filter(h => categories[h.kind] === '合击'),
  };
  return groups;
}

export const goldPlot = { width: 320, left: 40, right: 300 };
export function goldSeekTick(fraction: number, end: number) {
  const x = fraction * goldPlot.width;
  return Math.round(clamp((x - goldPlot.left) / (goldPlot.right - goldPlot.left), 0, 1) * end);
}

export function tacticalStats(index: ReplayIndex, t: number) {
  const damage = index.damage(t);
  const dragons = { blue: 0, red: 0 }, soul: Partial<Record<Side, DragonElement>> = {};
  let terrain: DragonElement | undefined;
  for (const e of index.objectives) {
    if (e.tick > t) break;
    if (e.monster === 'elemental_dragon') dragons[e.creditedSide]++;
    if (e.soulElement) soul[e.creditedSide] = e.soulElement;
    if (e.riftElement) terrain = e.riftElement;
  }
  const buffs: Partial<Record<'baron' | 'elder_dragon', { side: Side; ticks: number }>> = {};
  for (const b of index.boons) {
    if (b.kind === 'soul' || t < b.start || t >= b.end) continue;
    buffs[b.kind] = { side: sideOf(b.seat), ticks: b.expires - t };
  }
  const teams = SIDES.map(side => {
    const rows = seatsForSide(side).map(id => {
      const stats = latest(index.stats[id], t);
      return { id, gold: stats?.gold, cs: stats?.cs, damage: damage.rows.find(d => d.id === id)!.total };
    });
    const total = rows.reduce((sum, row) => sum + row.damage, 0);
    return { side, rows: rows.map(row => ({ ...row, share: total ? row.damage / total * 100 : 0 })) };
  });
  return { teams, estimated: damage.estimated, terrain, dragons, soul, buffs };
}
