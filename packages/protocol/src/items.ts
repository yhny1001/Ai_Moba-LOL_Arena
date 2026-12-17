import { z } from 'zod';
import { CountSchema, distinct, freezeData, IdSchema } from './ids.js';
import type { DeepReadonly } from './ids.js';

export const INVENTORY_SLOTS = 6;
export const ItemTierSchema = z.enum(['basic', 'intermediate', 'boots', 'finished']);
export const UniquePassiveSchema = z.enum([
  // Legacy 26 unique passives
  'grievous_wounds', 'lifeline', 'spellblade', 'crit_amp', 'last_whisper', 'void_pen', 'mist_edge',
  'energized_range', 'spectral_waltz', 'revive', 'echo', 'spell_amp', 'burn', 'spell_shield',
  'ultimate_refund', 'slow_on_hit', 'armor_shred', 'damage_deferral', 'immolate', 'thorns',
  'magic_absorption', 'crit_guard', 'inspire', 'attack_guard', 'tenacity', 'overheal',
  // S16 laning, starter & component passives
  'focus_minion', 'drain_mana', 'enduring_focus', 'enlighten', 'slow_resist',
  'glory_stacks', 'glory_stacks_maj', 'mana_charge', 'reap', 'cleave', 'magic_lifeline', 'eternity',
  // S16 Mage / AP fighter & assassin passives
  'icathian_bite', 'void_corruption', 'cinderbloom', 'awe_ap', 'timeless', 'spelldance',
  'hypershot', 'baleful_blaze', 'scorn_hatefog', 'squall', 'life_from_death', 'vile_decay', 'omnivamp_item',
  // S16 Marksman passives
  'bring_it_down', 'death_and_taxes', 'essence_drain', 'seething_strike', 'winds_fury',
  'electrospark', 'transcendence_cd', 'practice_makes_lethal', 'juxtaposition', 'fray',
  'awe_ad', 'shock', 'bolt_energized', 'night_vigil', 'magnification',
  // S16 Fighter & Assassin passives
  'titanic_cleave', 'temper', 'lightshield_strike', 'focused_will', 'skipper', 'ever_rising_moon',
  'hexcharged_overdrive', 'tyranny_retribution', 'famine_feast',
  'eminence', 'preparation', 'firmament', 'shield_reaver', 'blackout', 'sabotage_shaped_charge',
  // S16 Tank passives
  'colossal_consumption', 'winters_caress', 'boundless_vitality', 'magebane', 'voidborn_resilience',
  'anguish', 'desolate', 'shipwrecker', 'warmogs_heart', 'unmake', 'awe_hp', 'everlasting',
  // S16 Support passives
  'starlit_grace', 'rapids', 'coordinated_fire', 'soul_siphon', 'first_light',
  'sacrifice_vow', 'frostfire_tempest', 'lead_the_way', 'fanfare', 'crescendo_heal', 'support_quest',
]);
export type UniquePassive = z.infer<typeof UniquePassiveSchema>;
export const ItemExclusiveGroupSchema = z.enum([
  'lifeline', 'spellblade', 'hydra', 'last_whisper', 'blight', 'immolate', 'tear', 'glory', 'starter', 'boots', 'potion',
]);
export type ItemExclusiveGroup = z.infer<typeof ItemExclusiveGroupSchema>;

export const ELIXIR_ITEM_IDS = Object.freeze(['elixir_of_iron', 'elixir_of_sorcery', 'elixir_of_wrath'] as const);
export const ElixirItemIdSchema = z.enum(ELIXIR_ITEM_IDS);
export type ElixirItemId = z.infer<typeof ElixirItemIdSchema>;
export const POTION_ITEM_IDS = Object.freeze(['health_potion', 'refillable_potion'] as const);
export type PotionItemId = (typeof POTION_ITEM_IDS)[number];

const bonus = CountSchema.optional();
/** Flat stats are integer points. Percentage bonuses use basis points; haste uses rating points. */
export const ItemStatsSchema = z.strictObject({
  health: bonus, mana: bonus, attackDamage: bonus, abilityPower: bonus, armor: bonus, magicResist: bonus,
  attackSpeedBps: bonus, critChanceBps: CountSchema.max(10_000).optional(), lifeStealBps: bonus,
  moveSpeed: bonus, moveSpeedBps: bonus, abilityHaste: bonus, armorPen: bonus, magicPen: bonus,
  armorPenBps: bonus, magicPenBps: bonus, healShieldPowerBps: bonus, healthRegen: bonus, healthRegenBps: bonus, manaRegen: bonus,
});
const positive = z.int().positive();
const activeBase = { cooldownTicks: positive };
export const ItemActiveSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...activeBase, kind: z.literal('zhonya_stasis'), durationTicks: z.literal(50) }),
  z.strictObject({ ...activeBase, kind: z.literal('redemption_heal'), range: positive, radius: positive, delayTicks: CountSchema, heal: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('locket_shield'), radius: positive, shield: positive, durationTicks: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('ghostblade_haste'), moveSpeedBps: positive, durationTicks: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('gargoyle_fortify'), shield: positive, bonusHealthShieldBps: positive, durationTicks: positive }),
  // S16 active items
  z.strictObject({ ...activeBase, kind: z.literal('rocketbelt_dash'), dashDistance: positive, damage: positive, abilityPowerBps: positive, radius: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('gunblade_bolt'), range: positive, damage: positive, abilityPowerBps: positive, slowBps: positive, durationTicks: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('actualizer_overdrive'), durationTicks: positive, damageAmpBps: positive, bonusAbilityHaste: positive, manaCostBps: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('ravenous_crescent'), radius: positive, attackDamageBps: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('titanic_crescent'), radius: positive, damage: positive, maxHealthBps: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('breaking_shockwave'), radius: positive, attackDamageBps: positive, slowBps: positive, durationTicks: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('heretical_cleave'), radius: positive, attackDamageBps: positive, executeAttackDamageBps: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('shurelya_rush'), radius: positive, moveSpeedBps: positive, durationTicks: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('mikael_purify'), range: positive, healBase: positive, healPerLevel: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('place_control_ward'), range: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('place_sightstone_ward'), range: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('consume_health_potion'), heal: positive, durationTicks: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('consume_refillable_potion'), heal: positive, durationTicks: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('consume_elixir'), elixir: ElixirItemIdSchema, durationTicks: positive }),
  z.strictObject({ ...activeBase, kind: z.literal('qss_cleanse') }),
]);
export type ItemActive = DeepReadonly<z.infer<typeof ItemActiveSchema>>;
export type ItemTier = z.infer<typeof ItemTierSchema>;
export type ItemStats = DeepReadonly<z.infer<typeof ItemStatsSchema>>;

function item(tier: ItemTier, name: string, gold: number, stats: ItemStats, recipe: string[] = [],
  uniquePassives: UniquePassive[] = [], active?: z.infer<typeof ItemActiveSchema>) {
  return { tier, name, gold, stats, recipe, uniquePassives, ...(active && { active }) };
}

// Recipe entries are immediate ingredients; repeated IDs consume multiple copies.
// gold is the full price. Combine fee = gold minus the sum of ingredient prices.
const legacyItems = {
  long_sword: item('basic', '长剑', 350, { attackDamage: 10 }),
  dagger: item('basic', '短剑', 300, { attackSpeedBps: 1000 }),
  amp_tome: item('basic', '增幅典籍', 400, { abilityPower: 20 }),
  ruby_crystal: item('basic', '红水晶', 400, { health: 150 }),
  sapphire_crystal: item('basic', '蓝水晶', 300, { mana: 200 }),
  cloth_armor: item('basic', '布甲', 300, { armor: 15 }),
  null_mantle: item('basic', '抗魔斗篷', 400, { magicResist: 20 }),
  cloak_of_agility: item('basic', '灵巧披风', 600, { critChanceBps: 1500 }),
  boots: item('basic', '草鞋', 300, { moveSpeed: 12 }),
  bf_sword: item('intermediate', '暴风大剑', 1300, { attackDamage: 40 }, ['long_sword', 'long_sword']),
  needlessly_large_rod: item('intermediate', '无用大棒', 1200, { abilityPower: 55 }, ['amp_tome', 'amp_tome']),
  giants_belt: item('intermediate', '巨人腰带', 900, { health: 300 }, ['ruby_crystal']),
  executioners_calling: item('intermediate', '死刑宣告', 800, { attackDamage: 15 }, ['long_sword'], ['grievous_wounds']),
  blighting_jewel: item('intermediate', '枯萎珠宝', 1100, { abilityPower: 30, magicPenBps: 1000 }, ['amp_tome']),
  mortal_reminder: item('finished', '凡性的提醒', 3000, { attackDamage: 45, critChanceBps: 2000, armorPenBps: 3000 },
    ['executioners_calling', 'cloak_of_agility', 'pickaxe'], ['grievous_wounds', 'last_whisper']),
  pickaxe: item('intermediate', '十字镐', 875, { attackDamage: 25 }, ['long_sword', 'long_sword']),
  zeal: item('intermediate', '狂热', 1200, { attackSpeedBps: 1500, critChanceBps: 1500 }, ['dagger', 'cloak_of_agility']),
  vampiric_scepter: item('intermediate', '吸血鬼节杖', 900, { attackDamage: 15, lifeStealBps: 700 }, ['long_sword']),
  blasting_wand: item('intermediate', '爆裂魔杖', 850, { abilityPower: 40 }, ['amp_tome', 'amp_tome']),
  lost_chapter: item('intermediate', '遗失的章节', 1200, { abilityPower: 25, mana: 250, abilityHaste: 10 }, ['amp_tome', 'sapphire_crystal']),
  kindlegem: item('intermediate', '燃烧宝石', 800, { health: 200, abilityHaste: 10 }, ['ruby_crystal']),
  chain_vest: item('intermediate', '锁子甲', 800, { armor: 40 }, ['cloth_armor']),
  negatron_cloak: item('intermediate', '负极斗篷', 850, { magicResist: 45 }, ['null_mantle']),
  serrated_dirk: item('intermediate', '锯齿短匕', 1000, { attackDamage: 20, armorPen: 10 }, ['long_sword', 'long_sword']),
  sheen: item('intermediate', '耀光', 900, { abilityHaste: 10, mana: 250 }, ['sapphire_crystal'], ['spellblade']),
  berserker_greaves: item('boots', '攻速鞋', 1100, { moveSpeed: 24, attackSpeedBps: 2400 }, ['boots', 'dagger']),
  sorcerer_shoes: item('boots', '法穿鞋', 1100, { moveSpeed: 24, magicPen: 12, abilityPower: 20 }, ['boots', 'amp_tome']),
  lucidity_boots: item('boots', '技能急速鞋', 950, { moveSpeed: 24, abilityHaste: 15 }, ['boots']),
  plated_steelcaps: item('boots', '铁板鞋', 1200, { moveSpeed: 24, armor: 25 }, ['boots', 'cloth_armor'], ['attack_guard']),
  mercury_treads: item('boots', '水银韧性鞋', 1200, { moveSpeed: 24, magicResist: 25 }, ['boots', 'null_mantle'], ['tenacity']),

  infinity_edge: item('finished', '无尽暴击刃', 3400, { attackDamage: 70, critChanceBps: 2500 }, ['bf_sword', 'pickaxe', 'cloak_of_agility'], ['crit_amp']),
  ruined_blade: item('finished', '破败百分比生命刃', 3200, { attackDamage: 40, attackSpeedBps: 2500, lifeStealBps: 1000 }, ['vampiric_scepter', 'pickaxe', 'dagger', 'dagger'], ['mist_edge']),
  rapid_firecannon: item('finished', '疾射火炮', 2700, { attackSpeedBps: 3500, critChanceBps: 3000 }, ['zeal', 'dagger', 'cloak_of_agility'], ['energized_range']),
  phantom_dancer: item('finished', '幻影绿叉', 2700, { attackSpeedBps: 5000, critChanceBps: 2500 }, ['zeal', 'dagger', 'dagger'], ['spectral_waltz']),
  guardian_angel: item('finished', '复活守护甲', 3200, { attackDamage: 45, armor: 55 }, ['bf_sword', 'chain_vest', 'cloth_armor'], ['revive']),
  luden_echo: item('finished', '卢登溅射杖', 2900, { abilityPower: 90, mana: 600, abilityHaste: 10 }, ['lost_chapter', 'blasting_wand'], ['echo']),
  deathcap: item('finished', '灭世法帽', 3600, { abilityPower: 130 }, ['needlessly_large_rod', 'needlessly_large_rod', 'amp_tome'], ['spell_amp']),
  zhonya_hourglass: item('finished', '中娅沙漏', 3200, { abilityPower: 85, armor: 50 }, ['needlessly_large_rod', 'chain_vest', 'amp_tome'], [],
    { kind: 'zhonya_stasis', cooldownTicks: 2400, durationTicks: 50 }),
  void_staff: item('finished', '虚空法穿杖', 3000, { abilityPower: 90, magicPenBps: 4000 }, ['blighting_jewel', 'blasting_wand', 'amp_tome'], ['void_pen']),
  liandry_mask: item('finished', '兰德里灼烧面具', 3000, { abilityPower: 70, health: 300 }, ['blasting_wand', 'giants_belt', 'amp_tome'], ['burn']),
  ghostblade: item('finished', '幽梦加速刀', 2900, { attackDamage: 55, armorPen: 18 }, ['serrated_dirk', 'pickaxe', 'long_sword'], [],
    { kind: 'ghostblade_haste', cooldownTicks: 900, durationTicks: 120, moveSpeedBps: 2000 }),
  edge_of_night: item('finished', '夜之锋刃', 2900, { attackDamage: 50, health: 300, armorPen: 15 }, ['serrated_dirk', 'giants_belt', 'long_sword'], ['spell_shield']),
  axiom_arc: item('finished', '公理圆弧', 3000, { attackDamage: 55, armorPen: 18, abilityHaste: 20 }, ['serrated_dirk', 'pickaxe', 'long_sword'], ['ultimate_refund']),
  serylda_grudge: item('finished', '赛瑞尔达穿甲减速弓', 3000, { attackDamage: 55, armorPenBps: 3000, armorPen: 10 }, ['serrated_dirk', 'pickaxe', 'long_sword'], ['last_whisper', 'slow_on_hit']),
  trinity_force: item('finished', '三相咒刃', 3333, { attackDamage: 36, attackSpeedBps: 3000, health: 300, abilityHaste: 20, mana: 250 }, ['sheen', 'kindlegem', 'dagger', 'long_sword', 'dagger'], ['spellblade']),
  black_cleaver: item('finished', '黑切破甲斧', 3000, { attackDamage: 45, health: 400, abilityHaste: 20 }, ['pickaxe', 'kindlegem', 'long_sword', 'ruby_crystal'], ['armor_shred']),
  sterak_gage: item('finished', '血手护盾爪', 3200, { health: 450, attackDamage: 45 }, ['bf_sword', 'giants_belt', 'ruby_crystal'], ['lifeline']),
  death_dance: item('finished', '死亡之舞缓伤刀', 3200, { attackDamage: 55, armor: 45 }, ['bf_sword', 'chain_vest', 'long_sword'], ['damage_deferral']),
  sunfire_aegis: item('finished', '日炎灼烧甲', 2800, { armor: 55, health: 400 }, ['chain_vest', 'giants_belt', 'cloth_armor'], ['immolate']),
  thornmail: item('finished', '荆棘反伤甲', 2700, { armor: 75, health: 300 }, ['chain_vest', 'giants_belt', 'cloth_armor'], ['thorns', 'grievous_wounds']),
  force_of_nature: item('finished', '自然魔抗甲', 2900, { magicResist: 65, health: 400 }, ['negatron_cloak', 'giants_belt', 'null_mantle'], ['magic_absorption']),
  randuin_omen: item('finished', '兰顿减暴击盾', 2900, { armor: 65, health: 350 }, ['chain_vest', 'giants_belt', 'cloth_armor'], ['crit_guard']),
  gargoyle_plate: item('finished', '石像鬼板甲', 3200, { armor: 55, magicResist: 55, health: 150 }, ['chain_vest', 'negatron_cloak', 'ruby_crystal', 'cloth_armor'], [],
    { kind: 'gargoyle_fortify', cooldownTicks: 1800, durationTicks: 50, shield: 100, bonusHealthShieldBps: 9000 }),
  redemption: item('finished', '救赎治疗阵', 2300, { health: 350, healShieldPowerBps: 1500, mana: 200, abilityHaste: 12 }, ['kindlegem', 'ruby_crystal', 'sapphire_crystal'], [],
    { kind: 'redemption_heal', cooldownTicks: 1800, range: 5500, radius: 750, delayTicks: 50, heal: 300 }),
  locket: item('finished', '钢铁烈阳群体盾', 2300, { health: 200, armor: 30, magicResist: 30, abilityHaste: 10 }, ['kindlegem', 'cloth_armor', 'null_mantle'], [],
    { kind: 'locket_shield', cooldownTicks: 1800, radius: 900, shield: 250, durationTicks: 50 }),
  ardent_censer: item('finished', '香炉攻速增益', 2300, { abilityPower: 60, healShieldPowerBps: 1200, attackSpeedBps: 1000 }, ['blasting_wand', 'dagger', 'amp_tome'], ['inspire']),
  chemtech_putrifier: item('finished', '重伤炼金枪', 2300, { abilityPower: 50, abilityHaste: 15, health: 200 }, ['blasting_wand', 'kindlegem'], ['grievous_wounds']),
  lord_dominiks_regards: item('finished', '多米尼克领主的致意', 3100, { attackDamage: 50, armorPenBps: 3500, critChanceBps: 2500 }, ['bf_sword', 'cloak_of_agility', 'long_sword'], ['last_whisper']),
  bloodthirster: item('finished', '饮血剑', 3300, { attackDamage: 70, lifeStealBps: 1500 }, ['vampiric_scepter', 'bf_sword', 'long_sword'], ['overheal']),
  rylai_scepter: item('finished', '瑞莱的冰晶节杖', 2700, { abilityPower: 65, health: 400 }, ['blasting_wand', 'giants_belt', 'amp_tome'], ['slow_on_hit']),
};

const s16Items = {
  // S16 Starters
  dorans_blade: item('basic', '多兰之刃', 450, { health: 80, attackDamage: 10, lifeStealBps: 250 }),
  dorans_ring: item('basic', '多兰之戒', 400, { health: 90, abilityPower: 18, manaRegen: 1 }, [], ['focus_minion', 'drain_mana']),
  dorans_shield: item('basic', '多兰之盾', 450, { health: 110, healthRegen: 1 }, [], ['focus_minion', 'enduring_focus']),
  dark_seal: item('basic', '黑暗封印', 350, { abilityPower: 15, health: 50 }, [], ['glory_stacks']),
  tear_of_the_goddess: item('basic', '女神之泪', 400, { mana: 240 }, [], ['focus_minion', 'mana_charge']),
  cull: item('basic', '萃取', 450, { attackDamage: 7 }, [], ['reap']),
  control_ward: item('basic', '控制守卫', 75, {}, [], [], { kind: 'place_control_ward', cooldownTicks: 1, range: 600 }),
  world_atlas: item('basic', '世界地图', 400, { health: 30, healthRegen: 1, manaRegen: 1 }, [], ['support_quest']),
  runic_compass: item('intermediate', '符文罗盘', 400, { health: 100, healthRegen: 2, manaRegen: 2 },
    ['world_atlas'], ['support_quest'], { kind: 'place_sightstone_ward', cooldownTicks: 20, range: 650 }),
  bounty_of_worlds: item('finished', '异界赏金', 400, { health: 200, healthRegen: 3, manaRegen: 3, abilityHaste: 10 },
    ['runic_compass'], ['support_quest'], { kind: 'place_sightstone_ward', cooldownTicks: 20, range: 650 }),
  forbidden_idol: item('basic', '禁忌雕像', 600, { healShieldPowerBps: 800, manaRegen: 2 }),

  // S16 Tier-2 Boot (completing all 6 S16 boots)
  boots_of_swiftness: item('boots', '轻灵之靴', 1000, { moveSpeed: 28 }, ['boots'], ['slow_resist']),

  // S16 Reusable Intermediate Components
  tiamat: item('intermediate', '提亚马特', 1200, { attackDamage: 20 }, ['long_sword', 'long_sword'], ['cleave']),
  hexdrinker: item('intermediate', '饮魔刀', 1300, { attackDamage: 25, magicResist: 25 }, ['long_sword', 'null_mantle'], ['magic_lifeline']),
  bami_cinder: item('intermediate', '班米的灰烬', 900, { health: 150, abilityHaste: 5 }, ['ruby_crystal'], ['immolate']),
  noonquiver: item('intermediate', '正午箭袋', 1300, { attackDamage: 20, critChanceBps: 2000 }, ['long_sword', 'cloak_of_agility']),
  caulfields_warhammer: item('intermediate', '考尔菲德的战锤', 1050, { attackDamage: 20, abilityHaste: 10 }, ['long_sword', 'long_sword']),
  fiendish_codex: item('intermediate', '恶魔法典', 850, { abilityPower: 25, abilityHaste: 10 }, ['amp_tome']),
  oblivion_orb: item('intermediate', '湮灭宝珠', 800, { abilityPower: 25 }, ['amp_tome'], ['grievous_wounds']),
  aegis_of_the_legion: item('intermediate', '军团圣盾', 1100, { armor: 25, magicResist: 25, abilityHaste: 10 }, ['cloth_armor', 'null_mantle']),
  recurve_bow: item('intermediate', '反曲之弓', 700, { attackSpeedBps: 1500 }, ['dagger']),
  brutalizer: item('intermediate', '残暴之力', 1337, { attackDamage: 25, abilityHaste: 10, armorPen: 5 }, ['long_sword', 'long_sword']),
  catalyst_of_aeons: item('intermediate', '万世催化石', 1300, { health: 350, mana: 375 }, ['ruby_crystal', 'sapphire_crystal'], ['eternity']),

  // S16 Mage / AP Fighter / AP Assassin Legendaries (20)
  nashors_tooth: item('finished', '纳什之牙', 2900, { abilityPower: 80, attackSpeedBps: 5000, abilityHaste: 15 },
    ['recurve_bow', 'blasting_wand', 'fiendish_codex'], ['icathian_bite']),
  lich_bane: item('finished', '巫妖之祸', 2900, { abilityPower: 100, abilityHaste: 10, moveSpeedBps: 400, mana: 250 },
    ['sheen', 'blasting_wand', 'amp_tome'], ['spellblade']),
  riftmaker: item('finished', '峡谷制造者', 3100, { abilityPower: 70, health: 350, abilityHaste: 15 },
    ['fiendish_codex', 'giants_belt', 'amp_tome'], ['void_corruption']),
  shadowflame: item('finished', '影焰', 3200, { abilityPower: 115, magicPen: 15 },
    ['needlessly_large_rod', 'blasting_wand', 'amp_tome'], ['cinderbloom']),
  seraphs_embrace: item('finished', '炽天使之拥', 2900, { abilityPower: 70, mana: 1000, abilityHaste: 25 },
    ['lost_chapter', 'tear_of_the_goddess', 'fiendish_codex'], ['awe_ap', 'lifeline']),
  rod_of_ages: item('finished', '时光之杖', 2600, { abilityPower: 50, health: 350, mana: 500 },
    ['catalyst_of_aeons', 'blasting_wand'], ['eternity', 'timeless']),
  cosmic_drive: item('finished', '星界驱驰', 3000, { abilityPower: 70, health: 350, abilityHaste: 25, moveSpeedBps: 400 },
    ['fiendish_codex', 'kindlegem', 'blasting_wand'], ['spelldance']),
  banshees_veil: item('finished', '女妖面纱', 3000, { abilityPower: 105, magicResist: 45 },
    ['needlessly_large_rod', 'negatron_cloak'], ['spell_shield']),
  hextech_rocketbelt: item('finished', '海克斯科技火箭腰带', 2650, { abilityPower: 70, health: 300, abilityHaste: 20 },
    ['fiendish_codex', 'kindlegem', 'amp_tome'], [],
    { kind: 'rocketbelt_dash', cooldownTicks: 800, dashDistance: 275, damage: 100, abilityPowerBps: 1000, radius: 320 }),
  horizon_focus: item('finished', '视界专注', 2750, { abilityPower: 110, abilityHaste: 25 },
    ['fiendish_codex', 'blasting_wand', 'fiendish_codex'], ['hypershot']),
  blackfire_torch: item('finished', '黑火炬', 2800, { abilityPower: 80, mana: 600, abilityHaste: 20 },
    ['lost_chapter', 'blasting_wand'], ['baleful_blaze']),
  malignance: item('finished', '恶意', 2700, { abilityPower: 85, mana: 600, abilityHaste: 20 },
    ['lost_chapter', 'fiendish_codex'], ['scorn_hatefog']),
  stormsurge: item('finished', '风暴狂涌', 2900, { abilityPower: 95, magicPen: 15, moveSpeedBps: 600 },
    ['needlessly_large_rod', 'amp_tome', 'amp_tome'], ['squall']),
  cryptbloom: item('finished', '秘法之花', 3000, { abilityPower: 75, magicPenBps: 3000, abilityHaste: 20 },
    ['blighting_jewel', 'fiendish_codex', 'amp_tome'], ['void_pen', 'life_from_death']),
  bloodletters_curse: item('finished', '血字诅咒', 2900, { abilityPower: 65, health: 400, abilityHaste: 15 },
    ['fiendish_codex', 'giants_belt', 'amp_tome'], ['vile_decay']),
  morellonomicon: item('finished', '莫雷洛秘典', 2850, { abilityPower: 75, health: 350, abilityHaste: 15 },
    ['oblivion_orb', 'blasting_wand', 'kindlegem'], ['grievous_wounds']),
  mejais_soulstealer: item('finished', '梅贾的窃魂卷', 1500, { abilityPower: 35, health: 100 },
    ['dark_seal', 'amp_tome'], ['glory_stacks_maj']),
  hextech_gunblade: item('finished', '海克斯科技枪刃', 3000, { attackDamage: 40, abilityPower: 80, lifeStealBps: 1000 },
    ['vampiric_scepter', 'blasting_wand', 'amp_tome'], ['omnivamp_item'],
    { kind: 'gunblade_bolt', cooldownTicks: 1200, range: 700, damage: 175, abilityPowerBps: 3000, slowBps: 4000, durationTicks: 40 }),
  dusk_and_dawn: item('finished', '暮光与破晓', 3100, { abilityPower: 70, health: 300, abilityHaste: 20, attackSpeedBps: 2500, mana: 250 },
    ['sheen', 'blasting_wand', 'kindlegem'], ['spellblade']),
  actualizer: item('finished', '实化仪', 2800, { abilityPower: 90, mana: 600, abilityHaste: 15 },
    ['lost_chapter', 'blasting_wand'], [],
    { kind: 'actualizer_overdrive', cooldownTicks: 1200, durationTicks: 160, damageAmpBps: 1500, bonusAbilityHaste: 25, manaCostBps: 15000 }),

  // S16 Marksman / Crit / On-Hit Legendaries (15)
  kraken_slayer: item('finished', '海妖杀手', 3000, { attackDamage: 45, attackSpeedBps: 4000, moveSpeedBps: 400 },
    ['recurve_bow', 'pickaxe', 'dagger'], ['bring_it_down']),
  the_collector: item('finished', '收集者', 3000, { attackDamage: 50, critChanceBps: 2500, armorPen: 10 },
    ['serrated_dirk', 'pickaxe', 'cloak_of_agility'], ['death_and_taxes']),
  essence_reaver: item('finished', '夺萃之镰', 2900, { attackDamage: 60, critChanceBps: 2500, abilityHaste: 15 },
    ['pickaxe', 'caulfields_warhammer', 'cloak_of_agility'], ['essence_drain']),
  guinsoos_rageblade: item('finished', '鬼索的狂暴之刃', 3000, { attackDamage: 30, abilityPower: 30, attackSpeedBps: 2500 },
    ['recurve_bow', 'pickaxe', 'amp_tome'], ['seething_strike']),
  immortal_shieldbow: item('finished', '不朽盾弓', 3000, { attackDamage: 55, critChanceBps: 2500 },
    ['noonquiver', 'pickaxe', 'long_sword'], ['lifeline']),
  runaans_hurricane: item('finished', '卢安娜的飓风', 2650, { attackSpeedBps: 4000, critChanceBps: 2500, moveSpeedBps: 400 },
    ['zeal', 'recurve_bow'], ['winds_fury']),
  statikk_shiv: item('finished', '斯塔缇克电刃', 2700, { attackDamage: 45, attackSpeedBps: 3000, moveSpeedBps: 400 },
    ['recurve_bow', 'pickaxe', 'dagger'], ['electrospark']),
  navori_flickerblade: item('finished', '纳沃利迅刃', 2650, { attackSpeedBps: 4000, critChanceBps: 2500, moveSpeedBps: 400 },
    ['zeal', 'recurve_bow'], ['transcendence_cd']),
  yun_tal_wildarrows: item('finished', '云陶荒野箭', 3000, { attackDamage: 55, attackSpeedBps: 3500 },
    ['bf_sword', 'recurve_bow', 'long_sword'], ['practice_makes_lethal']),
  terminus: item('finished', '终末', 3000, { attackDamage: 40, attackSpeedBps: 3500 },
    ['recurve_bow', 'bf_sword'], ['juxtaposition']),
  wits_end: item('finished', '智慧末刃', 2800, { attackSpeedBps: 5000, magicResist: 45 },
    ['recurve_bow', 'negatron_cloak', 'dagger'], ['fray', 'tenacity']),
  muramana: item('finished', '魔切', 2900, { attackDamage: 35, mana: 860, abilityHaste: 15 },
    ['caulfields_warhammer', 'tear_of_the_goddess', 'long_sword'], ['awe_ad', 'shock']),
  stormrazor: item('finished', '岚切', 3200, { attackDamage: 50, attackSpeedBps: 2000, critChanceBps: 2500 },
    ['bf_sword', 'cloak_of_agility', 'dagger'], ['bolt_energized']),
  fiendhunter_bolts: item('finished', '魔猎之矢', 2650, { attackSpeedBps: 4000, critChanceBps: 2500, moveSpeedBps: 400 },
    ['zeal', 'recurve_bow'], ['night_vigil']),
  hexoptics_c44: item('finished', '海克斯光学镜C44', 2800, { attackDamage: 50, critChanceBps: 2500 },
    ['pickaxe', 'noonquiver'], ['magnification']),

  // S16 Fighter / Bruiser / Splitpush Legendaries (12)
  ravenous_hydra: item('finished', '贪欲九头蛇', 3300, { attackDamage: 65, abilityHaste: 15, lifeStealBps: 1200 },
    ['tiamat', 'vampiric_scepter', 'caulfields_warhammer'], ['cleave'],
    { kind: 'ravenous_crescent', cooldownTicks: 200, radius: 450, attackDamageBps: 10000 }),
  titanic_hydra: item('finished', '巨型九头蛇', 3300, { attackDamage: 40, health: 600 },
    ['tiamat', 'giants_belt', 'ruby_crystal'], ['titanic_cleave'],
    { kind: 'titanic_crescent', cooldownTicks: 200, radius: 450, damage: 40, maxHealthBps: 400 }),
  stridebreaker: item('finished', '挺进破坏者', 3300, { attackDamage: 40, attackSpeedBps: 2500, health: 450 },
    ['tiamat', 'giants_belt', 'dagger'], ['cleave', 'temper'],
    { kind: 'breaking_shockwave', cooldownTicks: 300, radius: 450, attackDamageBps: 8000, slowBps: 3500, durationTicks: 60 }),
  sundered_sky: item('finished', '焚天', 3100, { attackDamage: 40, health: 400, abilityHaste: 10 },
    ['caulfields_warhammer', 'giants_belt', 'long_sword'], ['lightshield_strike']),
  spear_of_shojin: item('finished', '朔极之矛', 3100, { attackDamage: 45, health: 450, abilityHaste: 20 },
    ['pickaxe', 'kindlegem', 'caulfields_warhammer'], ['focused_will']),
  hullbreaker: item('finished', '破舰者', 3000, { attackDamage: 40, health: 500, moveSpeedBps: 400 },
    ['pickaxe', 'giants_belt', 'long_sword'], ['skipper']),
  eclipse: item('finished', '星蚀', 2900, { attackDamage: 60, abilityHaste: 15 },
    ['pickaxe', 'caulfields_warhammer', 'long_sword'], ['ever_rising_moon']),
  maw_of_malmortius: item('finished', '玛莫提乌斯之噬', 3100, { attackDamage: 60, magicResist: 40, abilityHaste: 15 },
    ['hexdrinker', 'caulfields_warhammer'], ['magic_lifeline']),
  experimental_hexplate: item('finished', '实验性海克斯板甲', 3000, { attackDamage: 40, attackSpeedBps: 2000, health: 450 },
    ['recurve_bow', 'giants_belt', 'long_sword'], ['hexcharged_overdrive']),
  overlords_bloodmail: item('finished', '霸王血铠', 3300, { attackDamage: 30, health: 550 },
    ['giants_belt', 'pickaxe', 'ruby_crystal'], ['tyranny_retribution']),
  chempunk_chainsword: item('finished', '炼金朋克链锯剑', 3100, { attackDamage: 45, health: 450, abilityHaste: 15 },
    ['executioners_calling', 'caulfields_warhammer', 'ruby_crystal'], ['grievous_wounds']),
  endless_hunger: item('finished', '无尽饥渴', 3000, { attackDamage: 60, abilityHaste: 15, lifeStealBps: 1000 },
    ['caulfields_warhammer', 'vampiric_scepter', 'long_sword'], ['famine_feast', 'tenacity']),

  // S16 Lethality Assassin Legendaries (7)
  profane_hydra: item('finished', '亵渎九头蛇', 3200, { attackDamage: 60, abilityHaste: 15, armorPen: 18 },
    ['tiamat', 'brutalizer'], ['cleave'],
    { kind: 'heretical_cleave', cooldownTicks: 200, radius: 450, attackDamageBps: 10000, executeAttackDamageBps: 13000 }),
  hubris: item('finished', '傲慢', 3000, { attackDamage: 60, armorPen: 18, abilityHaste: 15 },
    ['serrated_dirk', 'caulfields_warhammer'], ['eminence']),
  opportunity: item('finished', '机遇', 2700, { attackDamage: 55, armorPen: 15, moveSpeedBps: 400 },
    ['serrated_dirk', 'pickaxe'], ['preparation']),
  voltaic_cyclosword: item('finished', '电震回旋剑', 3000, { attackDamage: 55, armorPen: 18, abilityHaste: 15 },
    ['brutalizer', 'serrated_dirk'], ['firmament']),
  serpents_fang: item('finished', '巨蛇之牙', 2500, { attackDamage: 55, armorPen: 15 },
    ['serrated_dirk', 'pickaxe'], ['shield_reaver']),
  umbral_glaive: item('finished', '幽影阔剑', 2600, { attackDamage: 50, armorPen: 15, abilityHaste: 15 },
    ['serrated_dirk', 'caulfields_warhammer'], ['blackout']),
  bastionbreaker: item('finished', '破垒者', 3200, { attackDamage: 55, armorPen: 22, abilityHaste: 15 },
    ['brutalizer', 'serrated_dirk'], ['sabotage_shaped_charge']),

  // S16 Tank Legendaries (13)
  heartsteel: item('finished', '心之钢', 3000, { health: 900, healthRegen: 3 },
    ['giants_belt', 'giants_belt', 'ruby_crystal'], ['colossal_consumption']),
  frozen_heart: item('finished', '冰霜之心', 2500, { armor: 75, mana: 400, abilityHaste: 20 },
    ['chain_vest', 'sapphire_crystal', 'cloth_armor'], ['winters_caress']),
  spirit_visage: item('finished', '振奋铠甲', 2700, { health: 400, magicResist: 50, abilityHaste: 10, healthRegen: 3 },
    ['negatron_cloak', 'kindlegem', 'ruby_crystal'], ['boundless_vitality']),
  kaenic_rookern: item('finished', '凯尼克败魔', 2900, { health: 400, magicResist: 80, healthRegen: 3 },
    ['negatron_cloak', 'giants_belt'], ['magebane']),
  jaksho_the_protean: item('finished', '贾修', 3200, { health: 350, armor: 45, magicResist: 45, abilityHaste: 10 },
    ['aegis_of_the_legion', 'giants_belt'], ['voidborn_resilience']),
  unending_despair: item('finished', '无尽绝望', 2800, { health: 400, armor: 30, magicResist: 30, abilityHaste: 10 },
    ['aegis_of_the_legion', 'giants_belt'], ['anguish']),
  hollow_radiance: item('finished', '空洞光辉', 2800, { health: 400, magicResist: 45, abilityHaste: 10, healthRegen: 2 },
    ['bami_cinder', 'negatron_cloak', 'ruby_crystal'], ['immolate', 'desolate']),
  iceborn_gauntlet: item('finished', '冰脉护手', 2900, { health: 300, armor: 50, abilityHaste: 15, mana: 250 },
    ['sheen', 'chain_vest', 'ruby_crystal'], ['spellblade']),
  dead_mans_plate: item('finished', '亡者的板甲', 2900, { health: 350, armor: 55, moveSpeedBps: 400 },
    ['chain_vest', 'giants_belt'], ['shipwrecker', 'slow_resist']),
  warmogs_armor: item('finished', '狂徒铠甲', 3100, { health: 1000, healthRegen: 4, moveSpeedBps: 400 },
    ['giants_belt', 'giants_belt', 'ruby_crystal'], ['warmogs_heart']),
  abyssal_mask: item('finished', '深渊面具', 2650, { health: 350, magicResist: 45, abilityHaste: 15 },
    ['negatron_cloak', 'kindlegem', 'ruby_crystal'], ['unmake']),
  fimbulwinter: item('finished', '凛冬之临', 2400, { health: 550, mana: 860, abilityHaste: 15 },
    ['tear_of_the_goddess', 'giants_belt', 'kindlegem'], ['awe_hp', 'everlasting']),
  protoplasm_harness: item('finished', '原生质背带', 2500, { health: 600, abilityHaste: 15 },
    ['kindlegem', 'giants_belt'], ['lifeline']),

  // S16 Support Legendaries (12)
  moonstone_renewer: item('finished', '月石再生器', 2200, { abilityPower: 25, health: 200, abilityHaste: 20, healShieldPowerBps: 1000, manaRegen: 2 },
    ['kindlegem', 'forbidden_idol', 'amp_tome'], ['starlit_grace']),
  staff_of_flowing_water: item('finished', '流水法杖', 2250, { abilityPower: 45, abilityHaste: 15, healShieldPowerBps: 1000, manaRegen: 3 },
    ['fiendish_codex', 'forbidden_idol', 'amp_tome'], ['rapids']),
  imperial_mandate: item('finished', '帝国指令', 2250, { abilityPower: 60, abilityHaste: 20, healShieldPowerBps: 800, manaRegen: 3 },
    ['fiendish_codex', 'forbidden_idol', 'amp_tome'], ['coordinated_fire']),
  shurelyas_battlesong: item('finished', '舒瑞娅的战歌', 2200, { abilityPower: 50, abilityHaste: 15, moveSpeedBps: 400, mana: 200, manaRegen: 3 },
    ['fiendish_codex', 'amp_tome', 'sapphire_crystal'], [],
    { kind: 'shurelya_rush', cooldownTicks: 1500, radius: 1000, moveSpeedBps: 3000, durationTicks: 80 }),
  echoes_of_helia: item('finished', '海力亚的回响', 2200, { abilityPower: 35, health: 200, abilityHaste: 20, healShieldPowerBps: 800, manaRegen: 3 },
    ['kindlegem', 'forbidden_idol', 'amp_tome'], ['soul_siphon']),
  dawncore: item('finished', '黎明核心', 2500, { abilityPower: 45, healShieldPowerBps: 1600, manaRegen: 4 },
    ['blasting_wand', 'forbidden_idol', 'forbidden_idol'], ['first_light']),
  mikaels_blessing: item('finished', '米凯尔的祝福', 2300, { health: 350, abilityHaste: 15, healShieldPowerBps: 1200, manaRegen: 2 },
    ['kindlegem', 'forbidden_idol', 'ruby_crystal'], [],
    { kind: 'mikael_purify', cooldownTicks: 2400, range: 650, healBase: 100, healPerLevel: 10 }),
  knights_vow: item('finished', '骑士之誓', 2300, { health: 350, armor: 40, abilityHaste: 10, healthRegen: 2 },
    ['kindlegem', 'chain_vest', 'ruby_crystal'], ['sacrifice_vow']),
  zekes_convergence: item('finished', '基克的聚合', 2200, { health: 300, armor: 25, magicResist: 25, abilityHaste: 10 },
    ['kindlegem', 'cloth_armor', 'null_mantle'], ['frostfire_tempest']),
  trailblazer: item('finished', '开拓者', 2400, { health: 350, armor: 40, moveSpeedBps: 400 },
    ['chain_vest', 'giants_belt'], ['lead_the_way']),
  bandlepipes: item('finished', '班德尔风笛', 2000, { health: 200, armor: 20, magicResist: 20, abilityHaste: 15 },
    ['kindlegem', 'cloth_armor', 'null_mantle'], ['fanfare']),
  diadem_of_songs: item('finished', '颂歌王冠', 2250, { health: 200, mana: 860, abilityHaste: 15, healShieldPowerBps: 800, manaRegen: 2 },
    ['tear_of_the_goddess', 'kindlegem', 'forbidden_idol'], ['crescendo_heal']),
  health_potion: item('basic', '生命药水', 50, {}, [], [],
    { kind: 'consume_health_potion', cooldownTicks: 20, heal: 120, durationTicks: 300 }),
  refillable_potion: item('basic', '复用型药水', 150, {}, [], [],
    { kind: 'consume_refillable_potion', cooldownTicks: 20, heal: 100, durationTicks: 240 }),
  elixir_of_iron: item('basic', '钢铁合剂', 500, {}, [], [],
    { kind: 'consume_elixir', cooldownTicks: 20, elixir: 'elixir_of_iron', durationTicks: 3600 }),
  elixir_of_sorcery: item('basic', '巫术合剂', 500, {}, [], [],
    { kind: 'consume_elixir', cooldownTicks: 20, elixir: 'elixir_of_sorcery', durationTicks: 3600 }),
  elixir_of_wrath: item('basic', '愤怒合剂', 500, {}, [], [],
    { kind: 'consume_elixir', cooldownTicks: 20, elixir: 'elixir_of_wrath', durationTicks: 3600 }),
  quicksilver_sash: item('intermediate', '水银饰带', 1300, { magicResist: 30 }, ['null_mantle'], [],
    { kind: 'qss_cleanse', cooldownTicks: 1800 }),
  mercurial_scimitar: item('finished', '水银弯刀', 3200, { attackDamage: 40, magicResist: 40, lifeStealBps: 1000 },
    ['quicksilver_sash', 'pickaxe', 'vampiric_scepter'], [],
    { kind: 'qss_cleanse', cooldownTicks: 1800 }),
};

const definitions = {
  ...legacyItems,
  ...s16Items,
};

export type ItemId = keyof typeof definitions;
export function isElixirItem(id: ItemId): id is ElixirItemId {
  return ELIXIR_ITEM_IDS.some(elixir => elixir === id);
}
export function isPotionItem(id: ItemId): id is PotionItemId {
  return POTION_ITEM_IDS.some(potion => potion === id);
}
/** The original encyclopedia and replay catalogs enumerate these 60 IDs in order. */
export const ITEM_IDS = Object.freeze(Object.keys(legacyItems) as (keyof typeof legacyItems)[]);
export const LOL_S16_ITEM_IDS = Object.freeze(Object.keys(definitions) as ItemId[]);
export const ItemIdSchema = z.enum(LOL_S16_ITEM_IDS);
export const ItemSpecSchema = z.strictObject({
  id: ItemIdSchema, tier: ItemTierSchema, name: IdSchema, gold: positive, stats: ItemStatsSchema,
  recipe: z.array(ItemIdSchema), uniquePassives: z.array(UniquePassiveSchema).refine(distinct), active: ItemActiveSchema.optional(),
}).refine(i => i.tier === definitions[i.id].tier, 'Item ID and tier disagree')
  .refine(i => (i.tier === 'basic') === (i.recipe.length === 0), 'Only basic items have no ingredients');
export type ItemSpec = DeepReadonly<z.infer<typeof ItemSpecSchema>>;

export const ITEM_EXCLUSIVE_GROUPS: Readonly<Partial<Record<ItemId, readonly ItemExclusiveGroup[]>>> = freezeData({
  // Lifeline
  sterak_gage: ['lifeline'],
  hexdrinker: ['lifeline'],
  maw_of_malmortius: ['lifeline'],
  immortal_shieldbow: ['lifeline'],
  seraphs_embrace: ['lifeline', 'tear'],
  protoplasm_harness: ['lifeline'],
  // Spellblade
  sheen: ['spellblade'],
  trinity_force: ['spellblade'],
  lich_bane: ['spellblade'],
  iceborn_gauntlet: ['spellblade'],
  dusk_and_dawn: ['spellblade'],
  // Hydra
  tiamat: ['hydra'],
  ravenous_hydra: ['hydra'],
  titanic_hydra: ['hydra'],
  stridebreaker: ['hydra'],
  profane_hydra: ['hydra'],
  // Last Whisper / Armor Pen
  lord_dominiks_regards: ['last_whisper'],
  mortal_reminder: ['last_whisper'],
  serylda_grudge: ['last_whisper'],
  terminus: ['last_whisper'],
  // Blight / Magic Pen
  blighting_jewel: ['blight'],
  void_staff: ['blight'],
  cryptbloom: ['blight'],
  bloodletters_curse: ['blight'],
  // Immolate
  bami_cinder: ['immolate'],
  sunfire_aegis: ['immolate'],
  hollow_radiance: ['immolate'],
  // Tear / Manaflow
  tear_of_the_goddess: ['tear'],
  muramana: ['tear'],
  fimbulwinter: ['tear'],
  diadem_of_songs: ['tear'],
  // Glory
  dark_seal: ['glory'],
  mejais_soulstealer: ['glory'],
  // Starter Doran's & Support Quest line
  dorans_blade: ['starter'],
  dorans_ring: ['starter'],
  dorans_shield: ['starter'],
  world_atlas: ['starter'],
  runic_compass: ['starter'],
  bounty_of_worlds: ['starter'],
  health_potion: ['potion'],
  refillable_potion: ['potion'],
});

export const QUEST_UPGRADE_ITEM_IDS = Object.freeze(['runic_compass', 'bounty_of_worlds'] as const);
const QUEST_UPGRADE_SET: ReadonlySet<ItemId> = new Set<ItemId>(QUEST_UPGRADE_ITEM_IDS);
export function isQuestUpgradeItem(id: ItemId): boolean {
  return QUEST_UPGRADE_SET.has(id);
}

const BOOTS_GROUP = freezeData(['boots'] as const);
const EMPTY_GROUPS = freezeData([] as const);
export function exclusiveGroupsForItem(id: ItemId): readonly ItemExclusiveGroup[] {
  const base = ITEM_EXCLUSIVE_GROUPS[id];
  if (id === 'boots' || definitions[id].tier === 'boots') return base ? [...base, 'boots'] : BOOTS_GROUP;
  return base ?? EMPTY_GROUPS;
}

function validateCatalog(items: Partial<Record<ItemId, ItemSpec>>, ctx: z.RefinementCtx) {
  const ranks = { basic: 0, intermediate: 1, boots: 2, finished: 2 };
  for (const [id, entry] of Object.entries(items)) {
    if (entry.id !== id ||
        entry.recipe.some(part => !items[part] || ranks[items[part].tier] >= ranks[entry.tier]) ||
        entry.recipe.reduce((sum, part) => sum + items[part]!.gold, 0) > entry.gold) {
      ctx.addIssue({ code: 'custom', path: [id], message: 'Invalid catalog identity, recipe tier or combine price' });
    }
  }
}
const fullCatalog = z.record(ItemIdSchema, ItemSpecSchema).superRefine(validateCatalog);
const preConsumableCatalog = z.record(ItemIdSchema.exclude([...POTION_ITEM_IDS, ...ELIXIR_ITEM_IDS, 'quicksilver_sash', 'mercurial_scimitar']), ItemSpecSchema).superRefine(validateCatalog);
export const ItemCatalogSchema = z.union([fullCatalog, preConsumableCatalog, z.record(z.enum(ITEM_IDS), ItemSpecSchema).superRefine(validateCatalog)]);
export const ITEM_CATALOG: Readonly<Record<ItemId, ItemSpec>> = freezeData(fullCatalog.parse(
  Object.fromEntries(LOL_S16_ITEM_IDS.map(id => [id, { id, ...definitions[id] }])),
));

function s16Item(id: ItemId, gold: number, stats: ItemStats, uniquePassives?: UniquePassive[]): ItemSpec {
  return { ...ITEM_CATALOG[id], gold, stats, ...(uniquePassives && { uniquePassives }) };
}

export const LOL_S16_ITEM_OVERRIDES: Readonly<Partial<Record<ItemId, ItemSpec>>> = freezeData({
  world_atlas: s16Item('world_atlas', 400, { healthRegenBps: 5000, manaRegen: 1 }),
  runic_compass: s16Item('runic_compass', 400, { health: 60, healthRegenBps: 7500, manaRegen: 2 }),
  bounty_of_worlds: s16Item('bounty_of_worlds', 400, { health: 200, healthRegenBps: 7500, manaRegen: 3, abilityHaste: 10 }),
  lost_chapter: s16Item('lost_chapter', 1200, { abilityPower: 25, mana: 250, abilityHaste: 10 }, ['enlighten']),
  infinity_edge: s16Item('infinity_edge', 3500, { attackDamage: 75, critChanceBps: 2500 }),
  deathcap: s16Item('deathcap', 3500, { abilityPower: 130 }),
  zhonya_hourglass: s16Item('zhonya_hourglass', 3250, { abilityPower: 105, armor: 50 }),
  void_staff: s16Item('void_staff', 3000, { abilityPower: 95, magicPenBps: 4000 }),
  trinity_force: s16Item('trinity_force', 3333, { health: 333, attackDamage: 36, attackSpeedBps: 3000, abilityHaste: 15 }),
  berserker_greaves: s16Item('berserker_greaves', 1100, { moveSpeed: 23, attackSpeedBps: 3000 }),
  sorcerer_shoes: s16Item('sorcerer_shoes', 1100, { moveSpeed: 23, magicPen: 12 }),
  lucidity_boots: s16Item('lucidity_boots', 900, { moveSpeed: 23, abilityHaste: 15 }),
  plated_steelcaps: s16Item('plated_steelcaps', 1200, { moveSpeed: 23, armor: 25 }),
  mercury_treads: s16Item('mercury_treads', 1250, { moveSpeed: 23, magicResist: 20 }),
  lord_dominiks_regards: s16Item('lord_dominiks_regards', 3300, { attackDamage: 35, armorPenBps: 3500, critChanceBps: 2500 }),
  mortal_reminder: s16Item('mortal_reminder', 3000, { attackDamage: 35, armorPenBps: 3000, critChanceBps: 2500 }),
});

export function resolveItemSpec(itemId: ItemId, lolRules = false): ItemSpec {
  return lolRules ? LOL_S16_ITEM_OVERRIDES[itemId] ?? ITEM_CATALOG[itemId] : ITEM_CATALOG[itemId];
}
