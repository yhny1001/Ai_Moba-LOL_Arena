import { z } from 'zod';
import {
  CountSchema, freezeData, KEYSTONE_CATALOG, KEYSTONE_IDS, KEYSTONE_TREES, KeystoneIdSchema, KeystoneTreeSchema, TickSchema,
} from './ids.js';
import type { DeepReadonly, KeystoneId, KeystoneTree, LaneRole } from './ids.js';
import { RUNE_VALUES, RUNE_VALUES_PATCH, SHARD_VALUES } from './rune-values.generated.js';

export { RUNE_VALUES, RUNE_VALUES_PATCH, SHARD_VALUES };

/**
 * League of Legends rune data follows the LoL wiki (Template:Rune data <Name>, Rune page shard table and Substitutions)
 * as of patch V26.24. Numeric values live in rune-values.generated.ts (generated from docs/runes-v26.json).
 */
export const LOL_RUNES_PATCH = '26.24';
export const RUNE_SOURCE = (nameEn: string) => `Template:Rune data ${nameEn} @ V${LOL_RUNES_PATCH}`;

export const RUNE_TREES = KEYSTONE_TREES;
export const RuneTreeSchema = KeystoneTreeSchema;
export type RuneTree = KeystoneTree;

export const MINOR_RUNE_IDS = freezeData([
  'absorb_life', 'triumph', 'presence_of_mind', 'legend_alacrity', 'legend_haste', 'legend_bloodline', 'coup_de_grace', 'cut_down', 'last_stand',
  'cheap_shot', 'taste_of_blood', 'sudden_impact', 'sixth_sense', 'grisly_mementos', 'deep_ward', 'treasure_hunter', 'relentless_hunter', 'ultimate_hunter',
  'axiom_arcanist', 'manaflow_band', 'nimbus_cloak', 'transcendence', 'celerity', 'absolute_focus', 'scorch', 'waterwalking', 'gathering_storm',
  'demolish', 'font_of_life', 'shield_bash', 'conditioning', 'second_wind', 'bone_plating', 'overgrowth', 'revitalize', 'unflinching',
  'hextech_flashtraption', 'magical_footwear', 'cash_back', 'triple_tonic', 'time_warp_tonic', 'biscuit_delivery', 'cosmic_insight', 'approach_velocity', 'jack_of_all_trades',
] as const);
export const MinorRuneIdSchema = z.enum(MINOR_RUNE_IDS);
export type MinorRuneId = (typeof MINOR_RUNE_IDS)[number];
export type RuneId = KeystoneId | MinorRuneId;
export const RuneIdSchema = z.union([KeystoneIdSchema, MinorRuneIdSchema]);

type Row = readonly [MinorRuneId, MinorRuneId, MinorRuneId];
export interface RuneTreeLayout { readonly keystones: readonly KeystoneId[]; readonly rows: readonly [Row, Row, Row] }
/** Rune path infobox (wiki Template:Rune path infobox/<Path>) — keystones and the three slot rows of each path. */
export const RUNE_TREE_LAYOUT: Readonly<Record<RuneTree, RuneTreeLayout>> = freezeData({
  precision: { keystones: ['press_the_attack', 'lethal_tempo', 'fleet_footwork', 'conqueror'],
    rows: [['absorb_life', 'triumph', 'presence_of_mind'], ['legend_alacrity', 'legend_haste', 'legend_bloodline'], ['coup_de_grace', 'cut_down', 'last_stand']] },
  domination: { keystones: ['electrocute', 'dark_harvest', 'hail_of_blades'],
    rows: [['cheap_shot', 'taste_of_blood', 'sudden_impact'], ['sixth_sense', 'grisly_mementos', 'deep_ward'], ['treasure_hunter', 'relentless_hunter', 'ultimate_hunter']] },
  sorcery: { keystones: ['summon_aery', 'arcane_comet', 'stormraiders_surge', 'deathfire_touch'],
    rows: [['axiom_arcanist', 'manaflow_band', 'nimbus_cloak'], ['transcendence', 'celerity', 'absolute_focus'], ['scorch', 'waterwalking', 'gathering_storm']] },
  resolve: { keystones: ['grasp_of_the_undying', 'aftershock', 'guardian'],
    rows: [['demolish', 'font_of_life', 'shield_bash'], ['conditioning', 'second_wind', 'bone_plating'], ['overgrowth', 'revitalize', 'unflinching']] },
  inspiration: { keystones: ['glacial_augment', 'unsealed_spellbook', 'first_strike'],
    rows: [['hextech_flashtraption', 'magical_footwear', 'cash_back'], ['triple_tonic', 'time_warp_tonic', 'biscuit_delivery'], ['cosmic_insight', 'approach_velocity', 'jack_of_all_trades']] },
} as const);

export interface MinorRuneSpec { readonly id: MinorRuneId; readonly nameZh: string; readonly nameEn: string; readonly tree: RuneTree; readonly row: 1 | 2 | 3; readonly summary: string; readonly source: string }
const minor = (id: MinorRuneId, nameEn: string, nameZh: string, summary: string) => {
  for (const tree of RUNE_TREES) {
    const row = RUNE_TREE_LAYOUT[tree].rows.findIndex(r => r.includes(id));
    if (row >= 0) return [id, { id, nameEn, nameZh, tree, row: (row + 1) as 1 | 2 | 3, summary, source: RUNE_SOURCE(nameEn) }] as const;
  }
  throw new Error('Rune outside layout: ' + id);
};
/** Chinese names marked (待确认) in docs/runes-v26.md are best-known client translations, not verified from an official source. */
export const MINOR_RUNE_CATALOG: Readonly<Record<MinorRuneId, MinorRuneSpec>> = freezeData(Object.fromEntries([
  minor('absorb_life', 'Absorb Life', '吸取生命力', '击杀敌人时治疗自身（随等级提高）。'),
  minor('triumph', 'Triumph', '凯旋', '参与击杀英雄 1 秒后治疗 2.5% 最大生命值 + 5% 已损失生命值，并额外获得 20 金币。'),
  minor('presence_of_mind', 'Presence of Mind', '气定神闲', '参与击杀回复 15% 最大法力/能量；伤害英雄回复法力（8 秒冷却）。'),
  minor('legend_alacrity', 'Legend: Alacrity', '传说：欢欣', '3% 攻速，每层传说 +1.5%，最多 10 层。'),
  minor('legend_haste', 'Legend: Haste', '传说：急速', '每层传说 +1.5 基础技能急速，最多 10 层。'),
  minor('legend_bloodline', 'Legend: Bloodline', '传说：血统', '每层传说 +0.45% 生命偷取，最多 15 层；满层 +85 生命值。'),
  minor('coup_de_grace', 'Coup de Grace', '致命一击', '对生命值低于 40% 的英雄伤害 +8%。'),
  minor('cut_down', 'Cut Down', '砍倒', '对生命值高于 60% 的英雄伤害 +8%。'),
  minor('last_stand', 'Last Stand', '坚毅不倒', '自身生命值低于 60% 时对英雄增伤 5%，低于 30% 时 11%。'),
  minor('cheap_shot', 'Cheap Shot', '恶意中伤', '对已受控英雄造成额外真实伤害（4 秒冷却）。'),
  minor('taste_of_blood', 'Taste of Blood', '血之滋味', '伤害英雄时治疗自身（20 秒冷却）。'),
  minor('sudden_impact', 'Sudden Impact', '猛然冲击', '位移、闪烁或脱离潜行后 4 秒内伤害英雄造成额外真实伤害（10 秒冷却）。'),
  minor('sixth_sense', 'Sixth Sense', '第六感', '靠近未追踪的敌方守卫自动显示计时；11 级起显形 10 秒（250 秒冷却）。'),
  minor('grisly_mementos', 'Grisly Mementos', '骇人战利品', '参与击杀英雄获得纪念品层，每层 6 饰品急速，最多 18 层。'),
  minor('deep_ward', 'Deep Ward', '深入守卫', '敌方野区（9 级起含河道）守卫 +1 生命值并延长持续时间。'),
  minor('treasure_hunter', 'Treasure Hunter', '寻宝猎人', '每个独特英雄击杀获得 50 + 20×层数 金币。'),
  minor('relentless_hunter', 'Relentless Hunter', '无情猎手', '脱战时每层赏金猎人 +8 移速。'),
  minor('ultimate_hunter', 'Ultimate Hunter', '终极猎人', '6 + 5×层数 大招急速。'),
  minor('axiom_arcanist', 'Axiom Arcanist', '公理秘术师', '大招伤害/治疗/护盾 +12%（范围 8%）；参与击杀缩短大招当前冷却 7%。'),
  minor('manaflow_band', 'Manaflow Band', '法力流系带', '技能伤害英雄 +25 最大法力（15 秒冷却，最多 250）；满后每 5 秒回复 1% 已损失法力。'),
  minor('nimbus_cloak', 'Nimbus Cloak', '灵光披风', '使用召唤师技能后获得幽灵和 15–45% 衰减移速。'),
  minor('transcendence', 'Transcendence', '超然', '5/8 级各 +5 技能急速；11 级起参与击杀缩短基础技能当前冷却 20%。'),
  minor('celerity', 'Celerity', '迅捷', '所有额外移速效果 +7%，另 +1% 移速。'),
  minor('absolute_focus', 'Absolute Focus', '绝对专注', '生命值高于 70% 时获得 3–30 自适应（AP）。'),
  minor('scorch', 'Scorch', '焦灼', '技能伤害英雄 1 秒后额外 20–40 魔法伤害（10 秒冷却）。'),
  minor('waterwalking', 'Waterwalking', '水上行走', '河道中 +10 移速与 13–30 自适应（AP）。'),
  minor('gathering_storm', 'Gathering Storm', '风暴聚集', '每 10 分钟获得递增自适应：AP = 4m(m-1)。'),
  minor('demolish', 'Demolish', '爆破', '普攻防御塔叠 3 层，第 3 层造成额外物理伤害（30 秒冷却）。'),
  minor('font_of_life', 'Font of Life', '生命源泉', '减速或定身英雄时治疗自己与最受伤友军（20 秒冷却）。'),
  minor('shield_bash', 'Shield Bash', '护盾猛击', '获得护盾后下一次普攻英雄造成额外自适应伤害。'),
  minor('conditioning', 'Conditioning', '调节', '12 分钟后 +8 护甲/魔抗，总护甲/魔抗 +3%。'),
  minor('second_wind', 'Second Wind', '复苏之风', '受英雄伤害后 10 秒内回复 4% 已损失生命值。'),
  minor('bone_plating', 'Bone Plating', '骸骨镀层', '受英雄伤害后 1.5 秒内该英雄的后 3 次伤害减少 30–60（55 秒冷却）。'),
  minor('overgrowth', 'Overgrowth', '过度生长', '附近每阵亡 8 个小兵/野怪 +3 生命值；15 层后生命值 +3.5%。'),
  minor('revitalize', 'Revitalize', '复苏', '5% 治疗和护盾强度；低于 40% 生命值的目标额外 +10%。'),
  minor('unflinching', 'Unflinching', '坚定', '受英雄控制时 +10 护甲/魔抗，结束后保留 2 秒。'),
  minor('hextech_flashtraption', 'Hextech Flashtraption', '海克斯科技闪现罗网', '闪现冷却时可蓄力使用海克斯闪现。'),
  minor('magical_footwear', 'Magical Footwear', '神奇之鞋', '12 分钟（击杀提前 45 秒）获得免费鞋子，鞋子 +10 移速。'),
  minor('cash_back', 'Cash Back', '现金返还', '购买传说装备返还 7.5% 价格。'),
  minor('triple_tonic', 'Triple Tonic', '三重药剂', '3/6/9 级获得贪婪/力量/技巧药剂。'),
  minor('time_warp_tonic', 'Time Warp Tonic', '时间扭曲补药', '药水额外立即治疗总量的 40%。'),
  minor('biscuit_delivery', 'Biscuit Delivery', '饼干配送', '2/4/6 分钟获得饼干，食用永久 +30 最大生命值。'),
  minor('cosmic_insight', 'Cosmic Insight', '宇宙洞悉', '18 召唤师技能急速、10 道具急速。'),
  minor('approach_velocity', 'Approach Velocity', '行近速率', '朝受移动限制的敌方英雄移动时 +7.5% 移速（自己施加的 15%）。'),
  minor('jack_of_all_trades', 'Jack of All Trades', '万事通', '装备每种属性 +1 技能急速；5/10 层 +8/+20 自适应。'),
]) as Record<MinorRuneId, MinorRuneSpec>);

export function runeTreeOf(id: RuneId): RuneTree {
  return (KEYSTONE_CATALOG as Record<string, { tree: RuneTree } | undefined>)[id]?.tree ?? MINOR_RUNE_CATALOG[id as MinorRuneId].tree;
}
export function minorRuneRow(id: MinorRuneId): 1 | 2 | 3 { return MINOR_RUNE_CATALOG[id].row; }

export const SHARD_ROWS = freezeData({
  offense: ['adaptive_force', 'attack_speed', 'ability_haste'],
  flex: ['adaptive_force', 'move_speed', 'health_scaling'],
  defense: ['health', 'tenacity_slow_resist', 'health_scaling'],
} as const);
export const ShardIdSchema = z.enum(['adaptive_force', 'attack_speed', 'ability_haste', 'move_speed', 'health_scaling', 'health', 'tenacity_slow_resist']);
export type ShardId = z.infer<typeof ShardIdSchema>;

const RunePageShape = z.strictObject({
  primaryTree: RuneTreeSchema,
  keystone: KeystoneIdSchema,
  primary: z.tuple([MinorRuneIdSchema, MinorRuneIdSchema, MinorRuneIdSchema]),
  secondaryTree: RuneTreeSchema,
  secondary: z.tuple([MinorRuneIdSchema, MinorRuneIdSchema]),
  shards: z.tuple([ShardIdSchema, ShardIdSchema, ShardIdSchema]),
});
export type RunePage = DeepReadonly<z.infer<typeof RunePageShape>>;

/** Every way a rune page breaks the Runes Reforged rules (empty when legal). */
export function runePageIssues(page: RunePage): { path: (string | number)[]; message: string }[] {
  const issues: { path: (string | number)[]; message: string }[] = [];
  const primary = RUNE_TREE_LAYOUT[page.primaryTree], secondary = RUNE_TREE_LAYOUT[page.secondaryTree];
  if (!primary.keystones.includes(page.keystone)) issues.push({ path: ['keystone'], message: 'Keystone must belong to the primary path' });
  page.primary.forEach((id, i) => {
    if (!primary.rows[i]!.includes(id)) issues.push({ path: ['primary', i], message: `Primary slot ${i + 1} must come from ${page.primaryTree} row ${i + 1}` });
  });
  if (page.secondaryTree === page.primaryTree) issues.push({ path: ['secondaryTree'], message: 'Secondary path must differ from the primary path' });
  const rows = page.secondary.map(id => secondary.rows.findIndex(r => r.includes(id)));
  rows.forEach((row, i) => { if (row < 0) issues.push({ path: ['secondary', i], message: `Secondary rune must come from ${page.secondaryTree} slot rows` }); });
  if (rows[0]! >= 0 && rows[0] === rows[1]) issues.push({ path: ['secondary'], message: 'Secondary runes must come from different rows' });
  (['offense', 'flex', 'defense'] as const).forEach((row, i) => {
    if (!(SHARD_ROWS[row] as readonly string[]).includes(page.shards[i]!)) issues.push({ path: ['shards', i], message: `Shard ${i + 1} must be one of ${SHARD_ROWS[row].join('/')}` });
  });
  return issues;
}
export const RunePageSchema = RunePageShape.superRefine((page, ctx) => {
  for (const issue of runePageIssues(page)) ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
});
export function isLegalRunePage(page: unknown): page is RunePage { return RunePageSchema.safeParse(page).success; }

// ---------- Default rune pages (deterministic, role/keystone based) ----------
const PRIMARY_DEFAULTS: Readonly<Record<KeystoneId, readonly [MinorRuneId, MinorRuneId, MinorRuneId]>> = freezeData({
  press_the_attack: ['triumph', 'legend_alacrity', 'coup_de_grace'],
  lethal_tempo: ['presence_of_mind', 'legend_alacrity', 'cut_down'],
  fleet_footwork: ['absorb_life', 'legend_alacrity', 'cut_down'],
  conqueror: ['triumph', 'legend_alacrity', 'last_stand'],
  electrocute: ['taste_of_blood', 'grisly_mementos', 'treasure_hunter'],
  dark_harvest: ['cheap_shot', 'grisly_mementos', 'ultimate_hunter'],
  hail_of_blades: ['sudden_impact', 'sixth_sense', 'treasure_hunter'],
  summon_aery: ['manaflow_band', 'transcendence', 'scorch'],
  arcane_comet: ['manaflow_band', 'transcendence', 'scorch'],
  stormraiders_surge: ['nimbus_cloak', 'celerity', 'waterwalking'],
  deathfire_touch: ['manaflow_band', 'transcendence', 'gathering_storm'],
  grasp_of_the_undying: ['demolish', 'second_wind', 'overgrowth'],
  aftershock: ['font_of_life', 'bone_plating', 'unflinching'],
  guardian: ['font_of_life', 'bone_plating', 'revitalize'],
  glacial_augment: ['hextech_flashtraption', 'biscuit_delivery', 'cosmic_insight'],
  first_strike: ['magical_footwear', 'biscuit_delivery', 'cosmic_insight'],
  unsealed_spellbook: ['magical_footwear', 'biscuit_delivery', 'cosmic_insight'],
} as const);
const SECONDARY_TREE: Readonly<Record<RuneTree, Record<LaneRole, RuneTree>>> = freezeData({
  precision: { top: 'resolve', jungle: 'domination', mid: 'resolve', bot: 'inspiration', support: 'resolve' },
  domination: { top: 'precision', jungle: 'precision', mid: 'sorcery', bot: 'precision', support: 'resolve' },
  sorcery: { top: 'precision', jungle: 'domination', mid: 'inspiration', bot: 'precision', support: 'resolve' },
  resolve: { top: 'precision', jungle: 'precision', mid: 'sorcery', bot: 'precision', support: 'inspiration' },
  inspiration: { top: 'resolve', jungle: 'precision', mid: 'sorcery', bot: 'precision', support: 'resolve' },
} as const);
const SECONDARY_PICKS: Readonly<Record<RuneTree, readonly [MinorRuneId, MinorRuneId]>> = freezeData({
  precision: ['triumph', 'legend_alacrity'],
  domination: ['taste_of_blood', 'treasure_hunter'],
  sorcery: ['transcendence', 'gathering_storm'],
  resolve: ['bone_plating', 'overgrowth'],
  inspiration: ['biscuit_delivery', 'cosmic_insight'],
} as const);

export interface DefaultRunePageHints { readonly ranged?: boolean; readonly magicDamage?: boolean }
/** Deterministic default rune page for a keystone and lane role (used when a seat assignment carries no explicit page). */
export function defaultRunePage(keystone: KeystoneId, role: LaneRole, hints: DefaultRunePageHints = {}): RunePage {
  const primaryTree = KEYSTONE_CATALOG[keystone].tree;
  const secondaryTree = SECONDARY_TREE[primaryTree][role];
  const offense: ShardId = role === 'support' ? 'ability_haste' : role === 'bot' || (hints.ranged && !hints.magicDamage) ? 'attack_speed' : 'adaptive_force';
  const flex: ShardId = role === 'top' || role === 'support' ? 'health_scaling' : 'adaptive_force';
  const defense: ShardId = role === 'top' || role === 'jungle' ? 'tenacity_slow_resist' : 'health_scaling';
  return freezeData({ primaryTree, keystone, primary: [...PRIMARY_DEFAULTS[keystone]] as [MinorRuneId, MinorRuneId, MinorRuneId],
    secondaryTree, secondary: [...SECONDARY_PICKS[secondaryTree]] as [MinorRuneId, MinorRuneId], shards: [offense, flex, defense] as [ShardId, ShardId, ShardId] });
}
/** Keep an explicit page when it is legal and matches the keystone; otherwise fall back to the deterministic default page. */
export function resolveRunePage(page: unknown, keystone: KeystoneId, role: LaneRole, hints?: DefaultRunePageHints): RunePage {
  const parsed = RunePageSchema.safeParse(page);
  return parsed.success && parsed.data.keystone === keystone ? parsed.data : defaultRunePage(keystone, role, hints);
}

// ---------- Substitutions (wiki Rune#Substitutions, Last updated V26.06) ----------
export interface RuneSubstitutionContext {
  readonly championId: string;
  readonly hasMana: boolean;
  readonly hasEnergy: boolean;
  readonly hasImmobilize: boolean;
  readonly hasFlash: boolean;
  readonly modeHasRiver?: boolean;
  readonly modeHasStructures?: boolean;
  readonly modeHasWards?: boolean;
}
export interface RuneSubstitution { readonly from: RuneId; readonly to: RuneId; readonly reason: string }
type SubRule = { from: RuneId; to: RuneId; reason: string; when: (c: RuneSubstitutionContext) => boolean };
export const RUNE_SUBSTITUTION_RULES: readonly SubRule[] = Object.freeze([
  { from: 'waterwalking', to: 'scorch', reason: 'mode without river', when: c => c.modeHasRiver === false },
  { from: 'demolish', to: 'font_of_life', reason: 'mode without structures', when: c => c.modeHasStructures === false },
  { from: 'deep_ward', to: 'grisly_mementos', reason: 'mode without wards', when: c => c.modeHasWards === false },
  { from: 'sixth_sense', to: 'grisly_mementos', reason: 'mode without wards', when: c => c.modeHasWards === false },
  { from: 'manaflow_band', to: 'axiom_arcanist', reason: 'champion without mana', when: c => !c.hasMana },
  { from: 'presence_of_mind', to: 'triumph', reason: 'champion without mana nor energy', when: c => !c.hasMana && !c.hasEnergy },
  { from: 'aftershock', to: 'grasp_of_the_undying', reason: 'champion without immobilizing effects', when: c => !c.hasImmobilize || c.championId === 'yorick' },
  { from: 'glacial_augment', to: 'first_strike', reason: 'champion without immobilizing effects', when: c => !c.hasImmobilize || c.championId === 'yorick' },
  { from: 'hextech_flashtraption', to: 'cash_back', reason: 'Flash not equipped', when: c => !c.hasFlash },
  { from: 'ultimate_hunter', to: 'relentless_hunter', reason: "Bel'Veth", when: c => c.championId === 'belveth' },
  { from: 'ultimate_hunter', to: 'treasure_hunter', reason: 'Samira', when: c => c.championId === 'samira' },
  { from: 'axiom_arcanist', to: 'nimbus_cloak', reason: 'Elise/Jayce/Nidalee/Zoe', when: c => ['elise', 'jayce', 'nidalee', 'zoe'].includes(c.championId) },
] satisfies SubRule[]);
/** Apply the in-game automatic rune substitutions in wiki order (each rule keeps the rune in its own slot row). */
export function substituteRunePage(page: RunePage, ctx: RuneSubstitutionContext): { page: RunePage; substitutions: RuneSubstitution[] } {
  const substitutions: RuneSubstitution[] = [];
  let keystone: KeystoneId = page.keystone;
  const primary = [...page.primary] as MinorRuneId[], secondary = [...page.secondary] as MinorRuneId[];
  for (const rule of RUNE_SUBSTITUTION_RULES) {
    if (!rule.when(ctx)) continue;
    if (keystone === rule.from) { keystone = rule.to as KeystoneId; substitutions.push({ from: rule.from, to: rule.to, reason: rule.reason }); }
    for (const list of [primary, secondary]) list.forEach((id, i) => {
      if (id === rule.from) { list[i] = rule.to as MinorRuneId; substitutions.push({ from: rule.from, to: rule.to, reason: rule.reason }); }
    });
  }
  if (!substitutions.length) return { page, substitutions };
  return { page: freezeData({ ...page, keystone, primary: primary as [MinorRuneId, MinorRuneId, MinorRuneId], secondary: secondary as [MinorRuneId, MinorRuneId], shards: [...page.shards] as [ShardId, ShardId, ShardId] }), substitutions };
}
export function runePageRunes(page: RunePage): RuneId[] { return [page.keystone, ...page.primary, ...page.secondary]; }

/** Per-rune observable state for the owning seat (stacks, remaining cooldown, remaining active window). */
export const RuneStateSchema = z.strictObject({
  stacks: CountSchema.optional(), cooldownTicks: TickSchema.optional(), activeTicks: TickSchema.optional(), value: z.int().optional(),
});
export type RuneState = DeepReadonly<z.infer<typeof RuneStateSchema>>;
export const RuneStatesSchema = z.partialRecord(z.enum([...KEYSTONE_IDS, ...MINOR_RUNE_IDS]), RuneStateSchema);
export type RuneStates = DeepReadonly<z.infer<typeof RuneStatesSchema>>;

/** Level-indexed value from a generated *Milli table (levels clamp to 1..18), still in milli units. */
export function runeMilliAtLevel(table: readonly number[], level: number): number {
  return table[Math.max(1, Math.min(table.length, level)) - 1]!;
}
