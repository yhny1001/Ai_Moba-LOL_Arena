import { LolSnapshotChampionSchema, freezeData } from '@arena/protocol';
import type { LaneRole, LolMilestone, LolSnapshotChampion, SkillSlot } from '@arena/protocol';
import type { LaneDesigns } from './spell-design.js';
// Source and emitted ESM resolve the same package asset through this source-local link.
import snapshot from '../../src/lol/frozen.mjs';
import { buildSnapshotChampion } from './snapshot-builder.js';
import { allStarDesign } from './m1.js';
import { ROLE_FIT_SCORE, resolveChampionRoleTier } from './role-pool.js';

import { m2Top } from './m2-top.js';
import { m2Jungle } from './m2-jungle.js';
import { m2Mid } from './m2-mid.js';
import { m2Bot } from './m2-bot.js';
import { m2Support } from './m2-support.js';
import { m3Top } from './m3-top.js';
import { m4Top } from './m4-top.js';
import { m3Jungle } from './m3-jungle.js';
import { m4Jungle } from './m4-jungle.js';
import { m3Mid } from './m3-mid.js';
import { m4Mid } from './m4-mid.js';
import { m3Bot } from './m3-bot.js';
import { m4Bot } from './m4-bot.js';
import { m3Support } from './m3-support.js';
import { m4Support } from './m4-support.js';

export const LOL_SNAPSHOT_PATCH = snapshot.patch;
const bySourceSlug = new Map<string, Pick<LolSnapshotChampion, 'lane' | 'secondaryLanes' | 'simDerived' | 'spells'>>();
const designs: Record<'M2'|'M3'|'M4', Record<string, LaneDesigns>> = {
  M2: { top:m2Top, jungle:m2Jungle, mid:m2Mid, bot:m2Bot, support:m2Support },
  M3: { top:m3Top, jungle:m3Jungle, mid:m3Mid, bot:m3Bot, support:m3Support },
  M4: { top:m4Top, jungle:m4Jungle, mid:m4Mid, bot:m4Bot, support:m4Support },
};
function buildBatch(milestone: LolMilestone) {
  return freezeData(snapshot.champions.filter(raw => raw.milestone === milestone).map(raw => {
    const row = LolSnapshotChampionSchema.parse(raw);
    const design = milestone === 'M1' ? allStarDesign : designs[milestone][row.lane]?.[row.slug];
    if (!design) throw new Error('Missing ' + milestone + ' ' + row.lane + ' design for ' + row.slug);
    const { lane, secondaryLanes, simDerived, spells } = row;
    bySourceSlug.set(row.slug, { lane, secondaryLanes, simDerived, spells });
    return buildSnapshotChampion(row, LOL_SNAPSHOT_PATCH, design(row));
  }));
}
export const LOL_M1_CATALOG = buildBatch('M1');
const m2 = buildBatch('M2'), m3 = buildBatch('M3');
export const LOL_CORE_50_CATALOG = freezeData([...LOL_M1_CATALOG, ...m2]);
export const LOL_M4_CATALOG = buildBatch('M4');
export const LOL_CATALOG = freezeData([...LOL_CORE_50_CATALOG, ...m3, ...LOL_M4_CATALOG]);
/** Champions introduced in this milestone, in frozen roster order. */
export function getLolChampionsByMilestone(milestone: LolMilestone) {
  return { M1: LOL_M1_CATALOG, M2: m2, M3: m3, M4: LOL_M4_CATALOG }[milestone];
}
/** Unprojected BIN expressions and rank data, including stat products and trigger thresholds. */
export function getLolSpellRanks(slug: string, slot: SkillSlot) {
  const row = bySourceSlug.get(slug);
  if (!row) throw new Error('Unknown LoL champion: ' + slug);
  const spell = row.spells[slot];
  return freezeData({
    cooldownTicksByRank: row.simDerived.cooldownTicksByRank[slot], manaCostByRank: row.simDerived.costByRank[slot],
    damageFormulas: spell.damage.formulas, dataValuesByRank: spell.communityDragon?.dataValuesByRank,
  });
}
const bySlug = new Map(LOL_CATALOG.map(hero => [hero.slug, hero]));
export const findLolChampion = (slug: string) => bySlug.get(slug);
export function requireLolChampion(slug: string) {
  const hero = findLolChampion(slug);
  if (!hero) throw new Error('Unknown LoL champion: ' + slug);
  return hero;
}
export const getChampionRoleTier = (slug: string, lane: LaneRole) => {
  const row = bySourceSlug.get(slug);
  if (!row) return undefined;
  return resolveChampionRoleTier(slug, lane, row.lane, row.secondaryLanes);
};
export const lolLaneAffinity = (slug: string, lane: LaneRole) => {
  const tier = getChampionRoleTier(slug, lane);
  return tier ? ROLE_FIT_SCORE[tier] : undefined;
};
export { getJungleStyle, LOL_FLEX_ROLES, LOL_JUNGLE_STYLES, LOL_POCKET_ROLES, LOL_PRIMARY_ROLE_OVERRIDES } from './role-pool.js';
export type { JungleStyle, RoleFitTier } from './role-pool.js';
