import { coefficient, statProduct } from './lol-damage-terms.js';
import { z } from 'zod';
import { ChampionIdSchema, CompanionKindSchema, CountSchema, distinct, IdSchema, SkillSlotSchema, TickSchema } from './ids.js';
import type { DeepReadonly } from './ids.js';

export const ChampionClassSchema = z.enum(['Fighter', 'Tank', 'Assassin', 'Mage', 'Marksman', 'Support']);
export const PowerSpikeSchema = z.enum(['early', 'mid', 'late', 'balanced']);
export const DamageTypeSchema = z.enum(['physical', 'magic', 'true']);
export type ChampionClass = z.infer<typeof ChampionClassSchema>;
export type PowerSpike = z.infer<typeof PowerSpikeSchema>;
export const CHAMPION_CLASS_COUNTS = Object.freeze({ Fighter: 12, Tank: 10, Assassin: 10, Mage: 12, Marksman: 10, Support: 10 });
export const CHAMPION_POOL_SIZE = 64;
export const CHAMPION_POWER_BUDGET = 1000;

const positive = z.int().positive();
const bps = z.int().min(0).max(10_000);
const angle = z.number().min(0).max(360);
export const ResourceTypeSchema = z.enum(['mana', 'energy', 'fury', 'none', 'ammo', 'courage', 'ferocity', 'crimson_rush']);
export const WeaponStanceSchema = z.enum([
  'heavy_twohand', 'katana_side', 'long_rifle', 'dual_agile', 'staff_orb', 'tower_shield', 'martial_brawler', 'heavy_cannon',
]);
export const AnimStyleSchema = z.enum([
  'aa_slash_combo', 'aa_shoot_recoil', 'slash_heavy', 'combo_slash_1', 'combo_slash_2', 'combo_slash_3_flip', 'spin_360', 'cross_x_slash',
  'roundhouse_kick', 'flying_kick', 'punch_flurry', 'headbutt_ram', 'suplex_slam', 'unstoppable_ram',
  'leap_slam', 'dash_lean', 'tumble_roll', 'backflip_shot', 'high_arc_pounce', 'sky_ascend_drop', 'stealth_crouch',
  'dual_barrage', 'shoulder_cannon', 'hook_throw_pull', 'card_flick', 'boomerang_throw', 'axe_spin_catch',
  'beam_brace', 'rapid_cast', 'sweep_wide', 'shield_brace', 'place_ground', 'support_bless', 'summon_raise',
  'channel_aoe_burst', 'ground_burrow', 'airborne_tumble', 'recall_and_taunt',
  'grapple_swing', 'powerball_roll', 'phalanx_thrust', 'sky_requiem_chant',
]);
export const AnimBindingSchema = z.strictObject({
  style: AnimStyleSchema, upperBodyOnly: z.boolean().optional(), speedScale: z.number().positive().optional(),
  ampScale: z.number().positive().optional(), hand: z.enum(['R', 'L', 'BOTH']).optional(),
  airArc: z.number().nonnegative().optional(), trailPreset: IdSchema.optional(),
});
export const VfxThemeSchema = z.enum([
  'wind_steel', 'heavy_blood', 'stone_quake', 'shadow_blade', 'deep_hook', 'arcane_beam', 'clockwork_tech', 'frost_shard',
  'flame_burst', 'lightning_arc', 'void_venom', 'holy_bloom', 'gunpowder_shot', 'spirit_flame', 'martial_ki',
]);
export const ChampionArchetypeSchema = z.enum([
  'juggernaut', 'diver', 'assassin_shadow', 'artillery_mage', 'control_orb', 'skirmisher_wind',
  'hyper_adc', 'poke_adc', 'hook_engage', 'enchanter',
]);
export const GrowthPerLevelCentiSchema = z.strictObject({
  health: CountSchema, mana: CountSchema, attackDamage: CountSchema, armor: CountSchema, magicResist: CountSchema,
});
export const TransformGearSchema = z.strictObject({ id: IdSchema, scaleBps: positive });
export const LolPatchSchema = z.string().regex(/^\d+\.\d+\.\d+$/);
export type LolPatch = z.infer<typeof LolPatchSchema>;
export type ResourceType = z.infer<typeof ResourceTypeSchema>;
export type WeaponStance = z.infer<typeof WeaponStanceSchema>;
export type AnimStyle = z.infer<typeof AnimStyleSchema>;
export type AnimBinding = DeepReadonly<z.infer<typeof AnimBindingSchema>>;
export type VfxTheme = z.infer<typeof VfxThemeSchema>;
export type ChampionArchetype = z.infer<typeof ChampionArchetypeSchema>;
export type GrowthPerLevelCenti = DeepReadonly<z.infer<typeof GrowthPerLevelCentiSchema>>;
export type TransformGear = DeepReadonly<z.infer<typeof TransformGearSchema>>;

/** Geometry uses map units, speed uses units per tick, and Bps fields use 10,000 = 100%.
 * castDelayTicks is the windup before this primitive starts, independent of a later detonation.
 * A zero extent or speed marks an axis or projectile that this primitive does not use. */
export const SkillGeometrySchema = z.strictObject({
  range: CountSchema, radius: CountSchema, width: CountSchema, angleDeg: angle,
  projectileSpeed: CountSchema, castDelayTicks: TickSchema,
  blockedByMinions: z.boolean(), canPierceTerrain: z.boolean(),
});
const damageByRank = z.array(CountSchema).min(1).optional();
export const DamageSpecSchema = z.strictObject({
  type: DamageTypeSchema, base: CountSchema, perRank: CountSchema,
  attackDamageBps: CountSchema, abilityPowerBps: CountSchema,
  bonusAttackDamageBps: CountSchema.optional(), missingHealthDamageBps: CountSchema.optional(),
  maxHealthBps: CountSchema.optional(), bonusHealthBps: CountSchema.optional(), armorBps: CountSchema.optional(),
  bonusArmorBps: CountSchema.optional(), bonusMagicResistBps: CountSchema.optional(),
  bonusManaBps: CountSchema.optional(), targetCurrentHealthBps: CountSchema.optional(),
  minimumByRank: damageByRank, monsterCapByRank: damageByRank,
  baseByLevelByRank: z.array(z.array(CountSchema).min(1)).length(18).optional(),
  statProducts: z.array(statProduct).optional(), buffRatiosBpsByRank: z.record(IdSchema,z.array(z.int())).optional(),
  extraRatiosBpsByRank: z.partialRecord(coefficient,z.array(z.int())).optional(),
  formulaName: IdSchema.optional(), formulaDivisor: z.number().positive().optional(),
  baseByRank: damageByRank, attackDamageBpsByRank: damageByRank, bonusAttackDamageBpsByRank: damageByRank,
  abilityPowerBpsByRank: damageByRank, armorBpsByRank: damageByRank, maxHealthBpsByRank: damageByRank,
  bonusArmorBpsByRank: damageByRank, bonusMagicResistBpsByRank: damageByRank,
  bonusHealthBpsByRank: damageByRank, bonusManaBpsByRank: damageByRank,
  targetMaxHealthBpsByRank: damageByRank, targetMissingHealthBpsByRank: damageByRank, targetCurrentHealthBpsByRank: damageByRank,
  lethalityBpsByRank: damageByRank, bonusAttackSpeedScaleBpsByRank: damageByRank, critScaleBps: CountSchema.optional(), critScaleUsesCritDamage: z.boolean().optional(),
});
const shot = { width: positive, range: positive, projectileSpeed: positive, damage: DamageSpecSchema };
function primitive<const Id extends string, const Kind extends string, Shape extends z.ZodRawShape>(
  id: Id, kind: Kind, shape: Shape,
) {
  return SkillGeometrySchema.extend({ id: z.literal(id), kind: z.literal(kind) }).extend(shape);
}

function timedControl<Kind extends string>(kind: Kind) {
  return z.strictObject({ kind: z.literal(kind), durationTicks: positive });
}
export const HardControlSchema = z.discriminatedUnion('kind', [
  timedControl('stun'), timedControl('taunt'), timedControl('blind'), timedControl('suppress'), timedControl('polymorph'),
]);
export const HardControlKindSchema = z.enum(HardControlSchema.options.map(control => control.shape.kind.value));
export type HardControlKind = z.infer<typeof HardControlKindSchema>;
export type HardControl = DeepReadonly<z.infer<typeof HardControlSchema>>;

const originalPrimitives = [
  primitive('P01', 'LINEAR_BLOCKABLE_SHOT', { ...shot, blockedByMinions: z.literal(true) }),
  primitive('P02', 'LINEAR_PIERCING_SHOT', {
    ...shot, blockedByMinions: z.literal(false), damageFalloffBps: bps, heroesOnly: z.boolean(),
  }),
  primitive('P03', 'HOOK_DISPLACE', {
    ...shot, blockedByMinions: z.literal(true), pullDistance: positive, stunTicks: positive,
  }),
  primitive('P04', 'DELAYED_CIRCLE_BLAST', {
    radius: positive, detonationTicks: positive.max(60), knockupTicks: TickSchema, damage: DamageSpecSchema,
    control: HardControlSchema.optional(),
  }),
  primitive('P05', 'RING_SWEETSPOT_SLASH', {
    radius: positive, innerRadius: positive, innerDamageBps: bps, healPerChampion: CountSchema, damage: DamageSpecSchema,
  }),
  primitive('P06', 'CONE_SWEEP_CC', {
    angleDeg: angle.positive(), range: positive, damage: DamageSpecSchema, centerWidth: positive.optional(), centerTrueDamageBps: bps.optional(),
    control: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('slow'), durationTicks: positive, slowBps: bps }),
      z.strictObject({ kind: z.literal('silence'), durationTicks: positive }),
      z.strictObject({ kind: z.literal('knockback'), durationTicks: positive, distance: positive }),
      ...HardControlSchema.options,
    ]),
  }),
  primitive('P07', 'DASH_STRIKE', {
    dashDistance: positive, dashTicks: positive, hitMode: z.enum(['path', 'next_attack']), damage: DamageSpecSchema, secondaryDamage: DamageSpecSchema.optional(),
    control: HardControlSchema.optional(),
  }),
  primitive('P08', 'KITE_VAULT_BACK', {
    range: positive, vaultDistance: positive, vaultTicks: positive, damage: DamageSpecSchema,
  }),
  primitive('P09', 'PROJECTILE_SHIELD_WALL', { width: positive, durationTicks: positive }),
  primitive('P10', 'DEPLOY_TURRET_OR_WARD', {
    deployable: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('turret'), attackRange: positive, attackPeriodTicks: positive, damage: DamageSpecSchema }),
      z.strictObject({ kind: z.literal('ward'), visionRadius: positive, revealsStealth: z.boolean() }),
    ]), hitPoints: positive, durationTicks: positive,
  }),
  primitive('P11', 'CHANNEL_SNIPE', {
    ...shot, minRange: positive, minChargeTicks: positive, maxChargeTicks: positive,
    maxHoldTicks: positive.optional(),
    selfSlowBps: bps,
    // Damage scales linearly to this multiplier at full charge (default 10,000 Bps).
    maxDamageMultiplierBps: z.int().min(10_000).max(30_000).optional(),
  }),
  primitive('P12', 'TETHER_LOCK', {
    breakRadius: positive, tetherTicks: positive, rootTicks: positive,
    controlKind: z.enum(['root', ...HardControlKindSchema.options]).optional(),
  }),
  primitive('P13', 'TERRAIN_PILLAR_WALL', { width: positive, length: positive, durationTicks: positive, ringOnLanding: z.boolean().optional() }),
  primitive('P14', 'STEALTH_AMBUSH', { durationTicks: positive, moveSpeedBonusBps: bps, openingDamage: DamageSpecSchema }),
  primitive('P15', 'EXECUTE_RESET', {
    healthThresholdBps: bps, missingHealthDamageBps: bps, assistWindowTicks: positive,
    resetSlot: SkillSlotSchema, damage: DamageSpecSchema,
  }),
  primitive('P16', 'GLOBAL_OR_SEMI_GLOBAL_ULT', {
    range: positive,
    effect: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('ally_arrival'), shield: positive, knockupTicks: positive }),
      z.strictObject({ kind: z.literal('beam'), damage: DamageSpecSchema }),
    ]),
  }),
  primitive('P17', 'ALLY_HEAL_SHIELD', { radius: positive, mode: z.enum(['heal','shield']), numberKey: z.string().min(1).optional(), base: positive, perRank: CountSchema, abilityPowerBps: bps, durationTicks: TickSchema }),
  primitive('P18', 'SELF_EMPOWER_STEROID', {
    durationTicks: positive, attackSpeedBps: CountSchema, moveSpeedBps: bps, lifestealBps: bps, tenacityBps: bps,
    attackSpeedBpsByRank: z.array(CountSchema).min(1).optional(),
    onChampionHitHaste: z.strictObject({ bonusBps: bps, durationTicks: positive }).optional(),
    onHitDamage: DamageSpecSchema.optional(),
  }),
  primitive('P19', 'ZONE_CONTROL_FIELD', {
    range: positive, radius: positive, durationTicks: positive, pulseIntervalTicks: positive,
    slowBps: bps, grounding: z.boolean(), followCaster: z.boolean().optional(), damage: DamageSpecSchema, secondaryDamage: DamageSpecSchema.optional(),
  }),
] as const;

const stageShape = z.discriminatedUnion('shape', [
  z.strictObject({ shape: z.literal('line'), range: positive, width: positive }),
  z.strictObject({ shape: z.literal('circle'), radius: positive, forwardOffset: CountSchema.optional() }),
  z.strictObject({ shape: z.literal('cone'), range: positive, angleDeg: positive.max(360) }),
  z.strictObject({ shape: z.literal('ring'), radius: positive, innerRadius: CountSchema })
    .refine(s => s.innerRadius < s.radius, 'Invalid ring'),
]);
const markEffect = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('damage'), damage: DamageSpecSchema }), ...HardControlSchema.options,
  z.strictObject({ kind: z.literal('heal'), amount: positive }),
  z.strictObject({ kind: z.literal('buff'), buffId: IdSchema, durationTicks: positive }),
]);
// Only visual AnimBinding scales use floating point. New gameplay geometry, ratios and time are integers.
const advancedPrimitives = [
  primitive('P20', 'UNSTOPPABLE_CHARGE_KNOCKUP', {
    range: positive, radius: positive, dashTicks: positive, knockupTicks: positive, damage: DamageSpecSchema, secondaryDamage: DamageSpecSchema.optional(),
  }),
  primitive('P21', 'PULL_TO_CENTER', {
    center: z.enum(['self', 'point', 'companion']), radius: positive, pullTicks: positive,
    knockupTicks: TickSchema, damage: DamageSpecSchema, control: HardControlSchema.optional(),
  }),
  primitive('P22', 'STACK_MARK_PROC', {
    markId: IdSchema, maxStacks: positive, durationTicks: positive, trigger: z.union([z.literal('max_stacks'), SkillSlotSchema]),
    attackTrigger: z.enum(['always','marked','counter']).optional(), spellStacks: z.array(SkillSlotSchema).optional(),
    passiveAttackSpeedBpsByRank: z.array(CountSchema).min(1).optional(),
    effect: markEffect,
  }),
  primitive('P23', 'RECAST_FOLLOWUP', {
    trigger: z.enum(['hit', 'deploy', 'cast']), windowTicks: positive,
    minRecastTicks: TickSchema.optional(),
    cooldownMode: z.enum(['on_cast', 'on_finish']).optional(),
    autoDetonateOnExpire: z.boolean().optional(),
    trackMissile: z.boolean().optional(),
    followup: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('dash_to_mark'), dashTicks: positive, damage: DamageSpecSchema.optional(), maxRange: positive.optional() }),
      z.strictObject({ kind: z.literal('swap'), anchor: z.enum(['companion', 'cast_origin']) }),
      z.strictObject({ kind: z.literal('detonate'), radius: positive, damage: DamageSpecSchema, control: HardControlSchema.optional() }),
    ]),
  }),
  primitive('P24', 'MULTI_STAGE_CYCLE', {
    resetTicks: positive, stages: z.array(z.strictObject({
      geometry: stageShape, damage: DamageSpecSchema, anim: AnimStyleSchema.optional(), knockupTicks: TickSchema.optional(),
      sweetSpot: z.strictObject({ geometry: stageShape, damageMultiplierBps: positive, knockupTicks: TickSchema }).optional(),
    })).min(2),
  }),
  primitive('P25', 'KNOCKBACK_WALL_SLAM', {
    knockbackDistance: positive, knockbackTicks: positive, wallSlamStunTicks: TickSchema, damage: DamageSpecSchema,
    wallDamage: DamageSpecSchema.optional(), pathKnockupTicks: positive.optional(),
  }),
  primitive('P26', 'AIRBORNE_BLINK_SUSPEND', { range: positive, suspendTicks: positive, damage: DamageSpecSchema }),
  primitive('P27', 'COMPANION_SPAWN_CONTROL', {
    companionKind: CompanionKindSchema,
    command: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('spawn'), maxActive: positive, durationTicks: positive.optional() }),
      z.strictObject({ kind: z.literal('move'), speedPerTick: positive }),
      z.strictObject({ kind: z.literal('attach'), target: z.enum(['owner', 'ally']) }),
      z.strictObject({ kind: z.literal('swap') }), z.strictObject({ kind: z.literal('recall') }),
    ]),
  }),
  primitive('P28', 'TRANSFORM_BUFF_STATE', {
    formId: IdSchema, durationTicks: positive.optional(), extendOnTakedownTicks: positive.optional(),
    attackDamageBonusBps: CountSchema.optional(), moveSpeedBonusBps: CountSchema.optional(),
    attackRange: CountSchema.optional(), skillSetId: IdSchema.optional(), transformGear: TransformGearSchema.optional(),
  }),
  primitive('P29', 'AA_RESET_EMPOWER', {
    attacks: positive, durationTicks: positive, onHitDamage: DamageSpecSchema.optional(), guaranteedCrit: z.boolean().optional(),
    control: z.discriminatedUnion('kind', [
      ...HardControlSchema.options, z.strictObject({ kind: z.literal('slow'), durationTicks: positive, slowBps: bps }),
    ]).optional(),
  }),
  primitive('P30', 'DELAYED_MARK_POP', {
    markId: IdSchema, durationTicks: positive, recordedDamageBps: bps, damage: DamageSpecSchema,
  }),
] as const;
const allPrimitives = z.discriminatedUnion('kind', [...originalPrimitives, ...advancedPrimitives]);
function validateGeometry(p: z.infer<typeof allPrimitives>, ctx: z.RefinementCtx) {
  if (p.id >= 'P20' && !Number.isInteger(p.angleDeg))
    ctx.addIssue({ code: 'custom', path: ['angleDeg'], message: 'Expected an integer angle' });
  if (p.id === 'P17' && p.mode === 'shield' && p.durationTicks === 0)
    ctx.addIssue({ code: 'custom', path: ['durationTicks'], message: 'A shield requires a positive duration' });
  if (p.kind === 'RING_SWEETSPOT_SLASH' && p.innerRadius >= p.radius)
    ctx.addIssue({ code: 'custom', path: ['innerRadius'], message: 'Inner radius must be smaller than outer radius' });
  if (p.kind === 'GLOBAL_OR_SEMI_GLOBAL_ULT' &&
      (p.effect.kind === 'ally_arrival' ? p.radius === 0 : p.width === 0 || p.projectileSpeed === 0))
    ctx.addIssue({ code: 'custom', message: 'Specify landing radius or beam width and speed' });
  if (p.kind === 'CHANNEL_SNIPE' && (p.minRange > p.range || p.minChargeTicks > p.maxChargeTicks ||
      (p.maxHoldTicks !== undefined && p.maxHoldTicks < p.maxChargeTicks)))
    ctx.addIssue({ code: 'custom', message: 'Invalid charge or range interval' });
}
export const SkillPrimitiveSpecSchema = allPrimitives.superRefine(validateGeometry);
const originalPrimitiveSchema = z.discriminatedUnion('kind', originalPrimitives).superRefine(validateGeometry);
export type SkillPrimitiveSpecV2 = DeepReadonly<z.infer<typeof SkillPrimitiveSpecSchema>>;
// The original catalog and its exhaustive consumers enumerate these nineteen IDs.
export const PrimitiveIdSchema = z.enum(originalPrimitives.map(s => s.shape.id.value));
export type SkillPrimitiveSpec = DeepReadonly<z.infer<typeof originalPrimitiveSchema>>;
export type PrimitiveKind = SkillPrimitiveSpecV2['kind'];
export const PrimitiveKindSchema = z.enum(SkillPrimitiveSpecSchema.options.map(s => s.shape.kind.value));
export const PrimitiveIdV2Schema = z.enum(SkillPrimitiveSpecSchema.options.map(s => s.shape.id.value));
export type PrimitiveIdV2 = z.infer<typeof PrimitiveIdV2Schema>;

const description = { name: IdSchema, description: IdSchema };
const fiveRanks = z.tuple([CountSchema, CountSchema, CountSchema, CountSchema, CountSchema]);
const threeRanks = z.tuple([CountSchema, CountSchema, CountSchema]);
const sixRanks = z.tuple([CountSchema, CountSchema, CountSchema, CountSchema, CountSchema, CountSchema]);
const active = { ...description, targeting: z.enum(['self', 'unit', 'point', 'direction']),
  targetTeam: z.enum(['ally', 'enemy', 'either']).optional(),
  requiredCompanion: CompanionKindSchema.optional(), passiveOnly: z.literal(true).optional(),
  castRangeByRank: z.array(CountSchema).min(1).optional(),
  castWhileMoving: z.boolean().optional(), resetsAutoAttack: z.boolean().optional(),
  charges: positive.optional(), recastWindowTicks: positive.optional(),
  anim: AnimBindingSchema.optional(), vfxTheme: VfxThemeSchema.optional(), vfxOverride: IdSchema.optional(),
};
function kitSchema<P extends z.ZodType>(primitive: P) {
  const primitives = z.array(primitive).min(1);
  const basicRanks = z.union([fiveRanks, sixRanks]), ultimateRanks = z.union([threeRanks, sixRanks]);
  const consistentRanks = (s: { cooldownTicksByRank: number[]; manaCostByRank: number[]; rechargeTicksByRank?: number[] }) =>
    s.manaCostByRank.length === s.cooldownTicksByRank.length && (!s.rechargeTicksByRank || s.rechargeTicksByRank.length === s.cooldownTicksByRank.length);
  const basic = z.strictObject({ ...active, primitives, cooldownTicksByRank: basicRanks, manaCostByRank: basicRanks, rechargeTicksByRank: basicRanks.optional() }).refine(consistentRanks, 'Rank counts must agree');
  const ultimate = z.strictObject({ ...active, primitives, cooldownTicksByRank: ultimateRanks, manaCostByRank: ultimateRanks, rechargeTicksByRank: ultimateRanks.optional() }).refine(consistentRanks, 'Rank counts must agree');
  const passive = z.strictObject({
    ...description, trigger: z.enum(['always', 'on_attack', 'on_hit', 'on_cast', 'on_damage_taken', 'on_takedown', 'periodic']),
    cooldownTicks: TickSchema,
    effect: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('primitive'), primitive }),
      z.strictObject({ kind: z.literal('stat_bonus'), stat: z.enum(['attack_damage', 'armor', 'magic_resist', 'move_speed', 'attack_speed']),
        bonusBps: CountSchema, durationTicks: TickSchema }),
      z.strictObject({ kind: z.literal('damage'), damage: DamageSpecSchema }),
      z.strictObject({ kind: z.literal('heal_or_shield'), mode: z.enum(['heal', 'shield']), amount: positive, durationTicks: TickSchema }),
    ]),
  });
  return z.strictObject({ passive, Q: basic, W: basic, E: basic, R: ultimate });
}
export const HeroKitMetadataSchema = kitSchema(SkillPrimitiveSpecSchema);
export const { Q: BasicSkillSchema, R: UltimateSkillSchema, passive: PassiveSkillSchema } = HeroKitMetadataSchema.shape;
const originalKitSchema = kitSchema(originalPrimitiveSchema);
export type HeroKitMetadata = DeepReadonly<z.infer<typeof originalKitSchema>>;
export type HeroKitMetadataV2 = DeepReadonly<z.infer<typeof HeroKitMetadataSchema>>;

export const OpenRouterPrototypeSchema = z.strictObject({
  modelId: z.string().regex(/^[^/\s]+\/[^/\s]+$/), displayName: IdSchema, contextLength: positive,
  architecture: z.strictObject({ inputModalities: z.array(IdSchema).min(1), outputModalities: z.array(IdSchema).min(1) }),
  traits: z.array(z.enum(['compact', 'flagship', 'reasoning', 'coder', 'long_context', 'moe', 'multimodal'])).refine(distinct),
});
export type OpenRouterPrototype = DeepReadonly<z.infer<typeof OpenRouterPrototypeSchema>>;
/** Hero stats are integer points. Attack rate is encoded as attacks per 1,000 ticks. */
export const ChampionStatsSchema = z.strictObject({
  health: CountSchema, mana: CountSchema, attackDamage: CountSchema, abilityPower: CountSchema,
  armor: CountSchema, magicResist: CountSchema, moveSpeed: CountSchema,
  attackRange: CountSchema, attacksPerThousandTicks: CountSchema,
});
export const ChampionSpecSchema = z.strictObject({
  slug: ChampionIdSchema, name: IdSchema, title: IdSchema, weaponId: IdSchema,
  prototype: OpenRouterPrototypeSchema, class: ChampionClassSchema, powerSpike: PowerSpikeSchema,
  powerBudget: z.literal(CHAMPION_POWER_BUDGET), baseStats: ChampionStatsSchema, growthPerLevel: ChampionStatsSchema,
  skillOrder: z.array(z.enum(['Q','W','E'])).length(3).refine(v => new Set(v).size === 3).optional(),
  resourceType: ResourceTypeSchema.optional(), attackSpeedGrowthBps: CountSchema.optional(),
  baseAttackSpeedBps: CountSchema.optional(), attackSpeedRatioPerThousandTicks: CountSchema.optional(), attackSpeedRatioBps: CountSchema.optional(),
  hpRegenPer5Centi: CountSchema.optional(), hpRegenGrowthPer5Centi: CountSchema.optional(),
  mpRegenPer5Centi: CountSchema.optional(), mpRegenGrowthPer5Centi: CountSchema.optional(),
  critDamageBps: CountSchema.optional(), attackWindupBps: bps.optional(), useLolNonlinearGrowth: z.boolean().optional(),
  growthPerLevelCenti: GrowthPerLevelCentiSchema.optional(), weaponStance: WeaponStanceSchema.optional(),
  vfxTheme: VfxThemeSchema.optional(), archetype: ChampionArchetypeSchema.optional(),
  critChanceMultiplierBps: positive.optional(), critDamagePenaltyBps: bps.optional(),
  damageDealtBps: z.int().min(9200).max(10800).optional(), damageTakenBps: z.int().min(9200).max(10800).optional(),
  transformGear: TransformGearSchema.optional(), lolPatch: LolPatchSchema.optional(),
  lolChampionKey: IdSchema.optional(), hookId: IdSchema.optional(),
  kit: HeroKitMetadataSchema,
});
export const LolChampionSpecSchema = ChampionSpecSchema.extend({ prototype: OpenRouterPrototypeSchema.optional() });
export type LolChampionSpec = DeepReadonly<z.infer<typeof LolChampionSpecSchema>>;
export const LolChampionCatalogSchema = z.array(LolChampionSpecSchema).min(12).max(166)
  .refine(heroes => distinct(heroes.map(h => h.slug)) && distinct(heroes.flatMap(h => h.lolChampionKey ? [h.lolChampionKey] : [])),
    'Duplicate champion slug or Riot key');
export type LolChampionCatalog = DeepReadonly<z.infer<typeof LolChampionCatalogSchema>>;
const originalChampionSchema = ChampionSpecSchema.extend({ kit: originalKitSchema });
export type ChampionSpec = DeepReadonly<z.infer<typeof originalChampionSchema>>;
export type ChampionSpecV2 = DeepReadonly<z.infer<typeof ChampionSpecSchema>>;
export const ChampionCatalogSchema = z.array(originalChampionSchema).length(CHAMPION_POOL_SIZE).superRefine((heroes, ctx) => {
  for (const values of [heroes.map(h => h.slug), heroes.map(h => h.prototype.modelId), heroes.map(h => h.weaponId)]) {
    if (!distinct(values)) ctx.addIssue({ code: 'custom', message: 'Hero, prototype and weapon IDs must each be unique' });
  }
  for (const role of ChampionClassSchema.options) {
    if (heroes.filter(h => h.class === role).length !== CHAMPION_CLASS_COUNTS[role])
      ctx.addIssue({ code: 'custom', message: 'Incorrect catalog quota for ' + role });
  }
});
