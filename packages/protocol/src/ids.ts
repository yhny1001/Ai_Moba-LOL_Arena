import { z } from 'zod';

export const TICK_RATE_HZ = 20;
export const TICK_DURATION_MS = 1000 / TICK_RATE_HZ;
export const MAP_SIZE = 16_000;
export const UNITS_PER_METER = 1000;
export const RANGED_ATTACK_MIN_RANGE = 400;
export const HERO_COLLISION_RADIUS = 43;

export const SIDES = ['blue', 'red'] as const;
export const BLUE_SEATS = ['B1', 'B2', 'B3', 'B4', 'B5'] as const;
export const RED_SEATS = ['R1', 'R2', 'R3', 'R4', 'R5'] as const;
export const SEAT_IDS = [...BLUE_SEATS, ...RED_SEATS] as const;
export const LANE_ROLES = ['top', 'jungle', 'mid', 'bot', 'support'] as const;
export const LANES = ['top', 'mid', 'bot'] as const;
export const SKILL_SLOTS = ['Q', 'W', 'E', 'R'] as const;

export const SideSchema = z.enum(SIDES);
export const SeatIdSchema = z.enum(SEAT_IDS);
export const LaneRoleSchema = z.enum(LANE_ROLES);
export const LaneSchema = z.enum(LANES);
export const SkillSlotSchema = z.enum(SKILL_SLOTS);
export const CompanionKindSchema = z.enum(['turret', 'trap', 'orb', 'shadow', 'pet', 'lantern', 'pillar']);
export const CompanionVariantSchema = z.enum([
  'sand_soldier', 'sun_disc', 'hex_turret', 'toxic_mushroom', 'powder_keg', 'tentacle',
  'brush', 'spell_shard', 'daisy', 'spirit', 'voidling', 'void_coral', 'packmate', 'mist_walker', 'mist_maiden',
  'spiderling', 'wolf_spirit',
]);
export type CompanionVariant = z.infer<typeof CompanionVariantSchema>;
export type CompanionKind = z.infer<typeof CompanionKindSchema>;
export const SummonerSpellSchema = z.enum(['flash', 'smite', 'teleport', 'ignite', 'exhaust', 'cleanse', 'heal', 'barrier', 'ghost']);
export const IdSchema = z.string().trim().min(1);
export const EntityIdSchema = IdSchema;
export const ChampionIdSchema = z.string().regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/);
export const CountSchema = z.int().nonnegative();
export const TickSchema = CountSchema;
export const RatioSchema = z.number().min(0).max(1);
export const Vec2Schema = z.strictObject({ x: z.int(), y: z.int() });
const coordinate = z.int().min(0).max(MAP_SIZE);
export const MapPointSchema = z.strictObject({ x: coordinate, y: coordinate });

export type Side = z.infer<typeof SideSchema>;
export type SeatId = z.infer<typeof SeatIdSchema>;
export type LaneRole = z.infer<typeof LaneRoleSchema>;
export type Lane = z.infer<typeof LaneSchema>;
export type SkillSlot = z.infer<typeof SkillSlotSchema>;
export type SummonerSpell = z.infer<typeof SummonerSpellSchema>;
export type EntityId = z.infer<typeof EntityIdSchema>;
export type Vec2 = Readonly<z.infer<typeof Vec2Schema>>;
export type DeepReadonly<T> = T extends Uint8Array ? T : T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;

/** Freeze plain, acyclic protocol constants, including their nested coordinates and arrays. */
export function freezeData<T>(value: T): DeepReadonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeData(child);
    Object.freeze(value);
  }
  return value as DeepReadonly<T>;
}

export const KEYSTONE_TREES = freezeData(['precision', 'domination', 'sorcery', 'resolve', 'inspiration'] as const);
export const KeystoneTreeSchema = z.enum(KEYSTONE_TREES);
export type KeystoneTree = z.infer<typeof KeystoneTreeSchema>;
export const KEYSTONE_IDS = freezeData([
  'press_the_attack', 'lethal_tempo', 'fleet_footwork', 'conqueror',
  'electrocute', 'dark_harvest', 'hail_of_blades',
  'summon_aery', 'arcane_comet', 'stormraiders_surge', 'deathfire_touch',
  'grasp_of_the_undying', 'aftershock', 'guardian',
  'glacial_augment', 'first_strike', 'unsealed_spellbook',
] as const);
/**
 * Keystones removed from League of Legends that may still appear in archived drafts, replays and prompts.
 * Phase Rush was removed in V26.09 and replaced by Stormraider's Surge (wiki: Phase Rush, Patch History).
 */
export const LEGACY_KEYSTONE_ALIASES = freezeData({ phase_rush: 'stormraiders_surge' } as const);
/** Map a raw keystone string, including removed legacy ids, to its current id; other values pass through unchanged. */
export function normalizeLegacyKeystone(raw: unknown): unknown {
  return typeof raw === 'string' && Object.hasOwn(LEGACY_KEYSTONE_ALIASES, raw)
    ? LEGACY_KEYSTONE_ALIASES[raw as keyof typeof LEGACY_KEYSTONE_ALIASES] : raw;
}
export const KeystoneIdSchema = z.preprocess(normalizeLegacyKeystone, z.enum(KEYSTONE_IDS));
export type KeystoneId = (typeof KEYSTONE_IDS)[number];
export interface KeystoneSpec {
  readonly id: KeystoneId;
  readonly nameZh: string;
  readonly tree: KeystoneTree;
  readonly summary: string;
}
export const KEYSTONE_CATALOG: Readonly<Record<KeystoneId, KeystoneSpec>> = freezeData({
  press_the_attack: { id: 'press_the_attack', nameZh: '强攻', tree: 'precision', summary: '连续三次普攻命中同一敌方英雄，造成额外伤害，并提高自身伤害直至脱离英雄战斗。' },
  lethal_tempo: { id: 'lethal_tempo', nameZh: '致命节奏', tree: 'precision', summary: '普攻敌方英雄可叠加攻击速度，满层后普攻附加自适应伤害。' },
  fleet_footwork: { id: 'fleet_footwork', nameZh: '迅捷步法', tree: 'precision', summary: '移动和攻击积攒能量，充能后的普攻治疗自身并短暂提高移速。' },
  conqueror: { id: 'conqueror', nameZh: '征服者', tree: 'precision', summary: '普攻或技能命中敌方英雄可叠加适应之力，满层后对英雄造成伤害会治疗自身。' },
  electrocute: { id: 'electrocute', nameZh: '电刑', tree: 'domination', summary: '短时间内以三次独立的普攻或技能命中同一敌方英雄，造成额外自适应伤害。' },
  dark_harvest: { id: 'dark_harvest', nameZh: '黑暗收割', tree: 'domination', summary: '伤害低生命值的敌方英雄会造成额外伤害并收割灵魂，永久提高后续收割伤害。' },
  hail_of_blades: { id: 'hail_of_blades', nameZh: '丛刃', tree: 'domination', summary: '攻击敌方英雄时，最先的三次普攻获得大幅攻速加成并附带额外真实伤害。' },
  summon_aery: { id: 'summon_aery', nameZh: '召唤：艾黎', tree: 'sorcery', summary: '普攻或技能可派出艾黎，对敌方英雄造成额外伤害，或为受援的友方英雄提供护盾。' },
  arcane_comet: { id: 'arcane_comet', nameZh: '奥术彗星', tree: 'sorcery', summary: '技能伤害命中敌方英雄时，向其所在位置发射一颗造成范围伤害的彗星。' },
  stormraiders_surge: { id: 'stormraiders_surge', nameZh: '风暴掠夺者之涌', tree: 'sorcery', summary: '3 秒内对同一敌方英雄造成其最大生命值 25% 的伤害，获得大幅移速和 50% 减速抵抗，持续 4 秒（V26.09 取代相位猛冲）。' },
  deathfire_touch: { id: 'deathfire_touch', nameZh: '死火之触', tree: 'sorcery', summary: '技能或宠物伤害对英雄施加灼烧，每 0.5 秒造成魔法伤害，灼烧持续 3 秒后伤害提高 75%。' },
  grasp_of_the_undying: { id: 'grasp_of_the_undying', nameZh: '不灭之握', tree: 'resolve', summary: '战斗中定期强化下一次对英雄的普攻，造成额外魔法伤害、治疗自身并永久增加最大生命值。' },
  aftershock: { id: 'aftershock', nameZh: '余震', tree: 'resolve', summary: '定身敌方英雄后短暂提高护甲和魔抗，随后对周围敌人造成魔法伤害。' },
  guardian: { id: 'guardian', nameZh: '守护者', tree: 'resolve', summary: '守护身旁或受到自己技能支援的友军，任一方即将承受高额或致命伤害时为双方提供护盾。' },
  glacial_augment: { id: 'glacial_augment', nameZh: '冰川增幅', tree: 'inspiration', summary: '定身敌方英雄时生成冰冻区域，减速其中的敌人并降低他们对己方队友的伤害。' },
  first_strike: { id: 'first_strike', nameZh: '先攻', tree: 'inspiration', summary: '率先对敌方英雄造成伤害时获得金币，并在短时间内造成额外伤害，按额外伤害再获得金币。' },
  unsealed_spellbook: { id: 'unsealed_spellbook', nameZh: '启封的秘籍', tree: 'inspiration', summary: '脱战时可将一个召唤师技能换成另一个供单次使用，选择不同技能可缩短后续置换冷却。' },
} as const);

export const JUNGLE_PET_IDS = freezeData(['scorchclaw', 'gustwalker', 'mosstomper'] as const);
export const JunglePetSchema = z.enum(JUNGLE_PET_IDS);
export type JunglePet = z.infer<typeof JunglePetSchema>;
export interface JunglePetSpec {
  readonly id: JunglePet;
  readonly nameZh: string;
  readonly summary: string;
}
export const JUNGLE_PET_CATALOG: Readonly<Record<JunglePet, JunglePetSpec>> = freezeData({
  scorchclaw: { id: 'scorchclaw', nameZh: '焰爪幼崽', summary: '完全成长后，蓄能就绪的下一次攻击或技能会灼烧并减速敌方英雄。击杀大型野怪可立即充能。' },
  gustwalker: { id: 'gustwalker', nameZh: '踏风幼崽', summary: '完全成长后，进入草丛可短暂加速，击杀大型野怪时获得更高移速。' },
  mosstomper: { id: 'mosstomper', nameZh: '踏苔幼崽', summary: '完全成长后，脱离战斗或清理野怪营地可获得吸收伤害的护盾。' },
} as const);

export function seatsForSide(side: Side) { return side === 'blue' ? BLUE_SEATS : RED_SEATS; }
export function sideOf(seat: SeatId): Side { return seat.startsWith('B') ? 'blue' : 'red'; }
export function roleOf(seat: SeatId): LaneRole {
  return LANE_ROLES[seatsForSide(sideOf(seat)).findIndex(id => id === seat)]!;
}
export function distinct<T>(values: readonly T[]): boolean { return new Set(values).size === values.length; }
