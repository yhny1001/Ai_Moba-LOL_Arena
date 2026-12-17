import { coefficient, statProduct } from './lol-damage-terms.js';
import { z } from 'zod';
import { ChampionIdSchema, CountSchema, distinct, IdSchema, LaneRoleSchema, SKILL_SLOTS, SkillSlotSchema } from './ids.js';
import type { DeepReadonly } from './ids.js';
import { ChampionClassSchema, GrowthPerLevelCentiSchema, LolPatchSchema, ResourceTypeSchema } from './skills-and-heroes.js';

export const DEFAULT_LOL_PATCH = '16.23.1';

const numeric = z.number().nonnegative();
export const LolBaseStatsSchema = z.strictObject({
  hp: numeric, hpperlevel: numeric, mp: numeric, mpperlevel: numeric, movespeed: numeric,
  armor: numeric, armorperlevel: numeric, spellblock: numeric, spellblockperlevel: numeric, attackrange: numeric,
  hpregen: numeric, hpregenperlevel: numeric, mpregen: numeric, mpregenperlevel: numeric,
  crit: numeric, critperlevel: numeric, attackdamage: numeric, attackdamageperlevel: numeric,
  attackspeedperlevel: numeric, attackspeed: numeric,
  attackSpeedRatio: numeric.optional(), critDamageMultiplier: numeric.optional(),
});
export type LolBaseStats = z.infer<typeof LolBaseStatsSchema>;
export const LolMilestoneSchema = z.enum(['M1', 'M2', 'M3', 'M4']);
export type LolMilestone = z.infer<typeof LolMilestoneSchema>;
const source = z.enum(['ddragon', 'ddragon+cdragon']);
const pointsByRank = z.array(CountSchema).min(1);
const signedByRank = z.array(z.int()).min(1);
export const LolDamageFormulaSchema = z.strictObject({
  name: IdSchema, baseByRank: pointsByRank, ratiosBpsByRank: z.partialRecord(coefficient, signedByRank),
  bonusAttackSpeedScaleBpsByRank: pointsByRank.optional(), critScaleBps: CountSchema.optional(), critScaleUsesCritDamage: z.literal(false).optional(),
  charLevelBreakpoints: z.strictObject({
    level1Value: z.number(), breakpoints: z.array(z.strictObject({
      level: z.int().min(1), bonusPerLevelAtAndAfter: z.number().optional(), bonusAtLevel: z.number().optional(),
    })),
  }).optional(),
  charLevelInterpolation: z.strictObject({
    start: z.number(), end: z.number(), scaleByStatProgression: z.literal(true).optional(),
  }).optional(),
  buffRatiosBpsByRank: z.record(IdSchema, signedByRank).optional(),
  // Additional damage = base quantity × stat (or stack count) × coefficient / 1,000,000.
  statProducts: z.array(statProduct).optional(),
  baseByLevelByRank: z.array(pointsByRank).length(18).optional(),
});
export type LolDamageFormula = z.infer<typeof LolDamageFormulaSchema>;
const spellText = { name: IdSchema, description: z.string().min(1) };
const communitySpell = z.strictObject({
  spellPath: IdSchema, castDelayTicks: CountSchema.optional(), projectileSpeed: CountSchema.optional(),
  // Named game.bin values retain their source units. Index zero here is spell rank one.
  rankZero: z.record(IdSchema,z.number()).optional(),
  dataValuesByRank: z.record(IdSchema, z.array(z.number()).min(1)),
  effectAmountsByRank: z.array(z.array(z.number()).nullable()), calculations: z.record(IdSchema, z.json()),
});
export const LolSnapshotSpellSchema = z.strictObject({
  ...spellText, id: IdSchema, tooltip: z.string(), maxrank: z.int().positive(),
  cooldown: z.array(numeric).min(1), cost: pointsByRank, range: pointsByRank,
  communityDragon: communitySpell.optional(),
  damage: z.strictObject({
    source: z.enum(['cdragon', 'role_placeholder', 'no_direct_damage']), formulas: z.array(LolDamageFormulaSchema).min(1),
  }),
}).superRefine((s, ctx) => {
  const arrays = [s.cooldown, s.cost, s.range, ...Object.values(s.communityDragon?.dataValuesByRank ?? {}),
    ...(s.communityDragon?.effectAmountsByRank ?? []).filter(a => a !== null),
    ...s.damage.formulas.flatMap(f => [f.baseByRank, ...Object.values(f.ratiosBpsByRank),
      ...(f.bonusAttackSpeedScaleBpsByRank ? [f.bonusAttackSpeedScaleBpsByRank] : []), ...Object.values(f.buffRatiosBpsByRank ?? {}), ...(f.statProducts ?? []).map(p => p.coefficientPpmByRank)])];
  if (arrays.some(a => a.length !== s.maxrank)) ctx.addIssue({ code: 'custom', message: 'Rank count differs from maxrank' });
  if (s.damage.source === 'cdragon' && !s.communityDragon) ctx.addIssue({ code: 'custom', message: 'Missing formula source' });
});
export type LolSnapshotSpell = z.infer<typeof LolSnapshotSpellSchema>;
export const LolSnapshotChampionSchema = z.strictObject({
  id: z.string().regex(/^[A-Z][A-Za-z0-9]+$/), key: z.string().regex(/^[1-9]\d*$/), slug: ChampionIdSchema,
  rosterName: IdSchema, name: IdSchema, title: IdSchema, milestone: LolMilestoneSchema,
  lane: LaneRoleSchema, secondaryLanes: z.array(LaneRoleSchema).refine(distinct),
  tags: z.array(ChampionClassSchema).min(1), partype: z.string(), resourceType: ResourceTypeSchema,
  source, stats: LolBaseStatsSchema,
  statSources: z.strictObject({
    attackdamageperlevel: z.literal('cdragon').optional(), attackSpeedRatio: z.literal('cdragon').optional(),
    critDamageMultiplier: z.literal('cdragon').optional(), attackWindup: z.literal('cdragon').optional(),
  }).optional(),
  passive: z.strictObject({
    ...spellText,
    // Passives can scale with champion level and breakpoints. Preserve the source expressions and indexing.
    communityDragon: z.strictObject({
      spellPath: IdSchema, dataValues: z.record(IdSchema, z.array(z.number())),
      effectAmounts: z.array(z.array(z.number()).nullable()), calculations: z.record(IdSchema, z.json()),
      cooldownTime: z.array(z.number()).optional(), mana: z.array(z.number()).optional(), castRange: z.array(z.number()).optional(),
    }).optional(),
  }),
  spells: z.record(SkillSlotSchema, LolSnapshotSpellSchema),
  simDerived: z.strictObject({
    moveSpeed: CountSchema, attacksPerThousandTicks: CountSchema, attackSpeedGrowthBps: CountSchema,
    growthPerLevelCenti: GrowthPerLevelCentiSchema,
    // Earlier frozen patches can still be read and enriched from their matching BIN.
    attackSpeedRatioPerThousandTicks: CountSchema.optional(), attackSpeedRatioBps: CountSchema.optional(),
    critDamageBps: CountSchema.optional(), attackWindupBps: CountSchema.min(1000).max(4500).optional(),
    attackWindupAsRatioBps: CountSchema.optional(),
    regenPer5Centi: z.strictObject({
      health: CountSchema, healthGrowth: CountSchema, mana: CountSchema, manaGrowth: CountSchema,
    }).optional(),
    cooldownTicksByRank: z.record(SkillSlotSchema, pointsByRank), costByRank: z.record(SkillSlotSchema, pointsByRank),
  }),
}).superRefine((h, ctx) => {
  const hasCommunity = h.statSources || h.passive.communityDragon || SKILL_SLOTS.some(s => h.spells[s].communityDragon);
  if (Boolean(hasCommunity) !== (h.source === 'ddragon+cdragon')) ctx.addIssue({ code: 'custom', message: 'Inconsistent source' });
  if (h.statSources?.attackdamageperlevel && h.stats.attackdamageperlevel === 0)
    ctx.addIssue({ code: 'custom', path: ['stats', 'attackdamageperlevel'], message: 'Backfilled attack damage growth must be positive' });
  if (h.secondaryLanes.includes(h.lane)) ctx.addIssue({ code: 'custom', message: 'Duplicate primary lane' });
  for (const slot of SKILL_SLOTS) {
    if ([h.simDerived.cooldownTicksByRank[slot], h.simDerived.costByRank[slot]].some(v => v.length !== h.spells[slot].maxrank))
      ctx.addIssue({ code: 'custom', path: ['simDerived', slot], message: 'Wrong number of derived ranks' });
  }
});
export type LolSnapshotChampion = z.infer<typeof LolSnapshotChampionSchema>;
export const LolSnapshotSchema = z.strictObject({
  patch: LolPatchSchema, locale: z.literal('zh_CN'), champions: z.array(LolSnapshotChampionSchema).min(112).max(166),
}).superRefine(({ champions }, ctx) => {
  for (const key of ['id', 'key', 'slug'] as const) {
    if (!distinct(champions.map(h => h[key]))) ctx.addIssue({ code: 'custom', message: 'Duplicate champion ' + key });
  }
  for (const [batch, size] of Object.entries({ M1: 12, M2: 38, M3: 62, M4: champions.length === 112 ? 0 : 54 })) {
    if (champions.filter(h => h.milestone === batch).length !== size) ctx.addIssue({ code: 'custom', message: 'Incorrect ' + batch + ' roster size' });
  }
});
export type LolSnapshot = DeepReadonly<z.infer<typeof LolSnapshotSchema>>;
