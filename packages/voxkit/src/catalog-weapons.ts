import type { ChampionClass } from '@arena/protocol';
import type { Metal, WeaponPatternId } from './weapon-patterns.js';
import { LOL_PATTERNS } from './weapon-patterns.js';
import type { WeaponSpec } from './weapons.js';

// The live atlas uses this row order. Both hands reference the same patterns used by the match rig.
type Row = readonly [id: string, name: string, model: WeaponPatternId, metal?: Metal, offHand?: WeaponPatternId];
const designs = {
  Fighter: [
    ['twin_lapis_rapiers', '青金双刺剑', 'twin_weaver_rapiers', 'cobalt'],
    ['basalt_rivet_maul', '玄岩铆钉锤', 'siege_maul', 'steel'],
    ['curved_tide_sabres', '回潮双弯刀', 'crimson_katana', 'sea', 'crimson_katana'],
    ['reed_tassel_spear', '苇缨长枪', 'dragonbone_spear', 'jade'],
    ['charcoal_banner_glaive', '炭火旗戟', 'solar_glaive', 'ember'],
    ['split_granite_axe', '裂岩战斧', 'ember_battleaxe', 'steel'],
    ['frost_post_halberd', '霜驿长戟', 'jade_guandao', 'frost'],
    ['copper_solenoid_gauntlets', '铜环电磁拳套', 'lion_gauntlet', 'sun'],
    ['bronze_ram_head_polearm', '青铜羊首长戈', 'solar_glaive', 'sun'],
    ['falcon_scissor_swords', '隼翼剪剑', 'scissor_blades', 'steel'],
    ['jade_branch_sword', '琼枝玉剑', 'crimson_katana', 'jade'],
    ['furnace_door_cleaver', '炉门重斩刀', 'sawtooth_cleaver', 'ember'],
  ],
  Tank: [
    ['amethyst_tower_shield_halberd', '紫晶塔盾战戟', 'solar_glaive', 'void', 'aegis_towershield'],
    ['twin_magma_sledgehammers', '熔岩双重锤', 'magma_warhammer', 'ember', 'magma_warhammer'],
    ['celestial_buttress_lance', '擎天柱枪', 'spiral_lance', 'cobalt'],
    ['gilt_floodgate_spade', '鎏金镇水铲', 'flood_spade', 'sun'],
    ['iron_survey_tripod', '玄铁测绘三脚仪', 'surveyor_tripod', 'steel'],
    ['bronze_temple_bell', '镇寺铜钟', 'bronze_bell', 'sun'],
    ['glacier_crenel_shield', '冰垛城盾', 'aegis_towershield', 'frost'],
    ['chain_ballast_anchor', '镇舱锁链锚', 'bastion_anchor', 'steel'],
    ['stacked_cairn_backplate', '叠石碑甲', 'cairn_slab', 'bone'],
    ['ochre_mortar_trowel', '赭石泥瓦刀', 'mason_trowel', 'ember'],
  ],
  Assassin: [
    ['triple_leaf_wind_shuriken', '三叶疾风手里剑', 'tri_shuriken', 'jade'],
    ['glacial_horse_cleaver', '冰川斩马刀', 'frost_greatsword', 'frost'],
    ['crescent_ink_stilettos', '墨月双刺', 'thorn_stiletto', 'void', 'thorn_stiletto'],
    ['folding_fox_fangs', '折锋狐牙', 'crescent_kukri', 'bone', 'crescent_kukri'],
    ['obsidian_comet_knife', '黑曜彗刃', 'thorn_stiletto', 'void'],
    ['cipher_needle_bracer', '密纹袖针', 'mantis_katars', 'steel'],
    ['wick_trimmer_shears', '绯烛灯芯剪', 'scissor_blades', 'rose'],
    ['glass_viper_fang', '琉璃蛇牙', 'crescent_kukri', 'jade'],
    ['salt_flint_khopesh', '盐燧镰刀', 'phantom_sickle', 'bone'],
    ['sunset_talon_blades', '落霞爪刃', 'mantis_katars', 'ember'],
  ],
  Mage: [
    ['gilded_codex_prism_staff', '鎏金圣典棱晶杖', 'storm_scepter', 'sun', 'gilded_codex'],
    ['matrix_wrench_shoulder_turret', '矩阵扳手与肩炮', 'mech_wrench', 'steel'],
    ['ecliptic_orrery_staff', '黄道星仪杖', 'meteor_orrery', 'cobalt'],
    ['halite_masonry_chisel', '盐晶石凿', 'mason_chisel', 'frost'],
    ['silver_verdict_mirror', '裁决银镜', 'eclipse_mirror', 'steel'],
    ['jade_orbit_abacus', '璇玑玉算盘', 'orbit_abacus', 'jade'],
    ['brass_ember_astrolabe', '黄铜烬火星盘', 'meteor_orrery', 'ember'],
    ['pearl_tide_divining_rod', '珠潮占卜杖', 'comet_wand', 'sea'],
    ['folding_rune_compass', '折叠符文罗盘', 'rune_compass', 'sun'],
    ['painted_lantern_brush', '彩灯绘笔', 'comet_wand', 'rose', 'holy_lantern'],
    ['spectral_hourglass_wand', '虹光沙漏杖', 'crystal_hourglass', 'frost'],
    ['chalk_hopper_cannon', '白垩料斗炮', 'ember_blunderbuss', 'bone'],
  ],
  Marksman: [
    ['starlight_twin_pulse_rifle', '星轨双脉冲步枪', 'pulse_rifle', 'cobalt'],
    ['folding_magnetic_railbow', '折叠磁轨弓', 'refract_railbow', 'frost'],
    ['twin_arc_pistols', '双持电弧铳', 'twin_arc_pistols', 'cobalt'],
    ['crane_wing_scout_bow', '鹤翼斥候弓', 'crane_longbow', 'bone'],
    ['rivet_driver_arbalest', '铆钉破甲重弩', 'repeater_ballista', 'steel'],
    ['cinder_pocket_slingshot', '余烬袖珍弹弓', 'star_sling', 'ember'],
    ['echo_reed_blowgun', '回声苇管吹箭', 'reed_blowgun', 'jade'],
    ['comet_wheel_ballista', '彗轮弩炮', 'repeater_ballista', 'cobalt'],
    ['silk_spool_crossbow', '丝轴连弩', 'comet_crossbow', 'rose'],
    ['sunrise_signal_carbine', '曦光信号短铳', 'prismatic_carbine', 'sun'],
  ],
  Support: [
    ['silver_crescent_bell_staff', '银月铃杖', 'crescent_kagura_staff', 'frost'],
    ['electromagnetic_claw_hook', '磁暴抓钩', 'hook', 'steel'],
    ['beacon_pitchfork_lyre', '烽音叉弦琴', 'lyre_of_echoes', 'sun'],
    ['heron_reed_censer', '鹭苇香炉', 'phoenix_censer', 'jade'],
    ['nautilus_scroll_case', '鹦鹉螺卷匣', 'scroll_case', 'sea'],
    ['cloudstep_lantern_pole', '云阶挑灯杖', 'beacon_crook', 'sun', 'holy_lantern'],
    ['opal_window_harp', '彩窗欧泊竖琴', 'lyre_of_echoes', 'rose'],
    ['forked_river_oar', '分汊渡河桨', 'river_oar', 'jade'],
    ['coral_sounding_fork', '珊瑚探海音叉', 'sounding_fork', 'rose'],
    ['pocket_lantern_buckler', '袖灯圆盾', 'gear_buckler', 'steel', 'holy_lantern'],
  ],
} satisfies Record<ChampionClass, Row[]>;

interface CatalogWeapon {
  name: string;
  model: WeaponPatternId;
  role: ChampionClass;
  metal?: Metal;
  offHand?: WeaponPatternId;
}
export const CATALOG_WEAPONS: ReadonlyMap<string, CatalogWeapon> = new Map(
  (Object.keys(designs) as ChampionClass[]).flatMap(role =>
    (designs[role] as Row[]).map(([id, name, model, metal, offHand]) => [id, { name, model, role, metal, offHand }] as const)),
);

/** The exhibition atlas has a fixed row order. Signature weapons have their own index. */
export const LOL_WEAPON_CATALOG = Object.freeze(LOL_PATTERNS.map(([weaponId, role, name, form, metal, pattern, mount, offHand]) =>
  Object.freeze({ weaponId, class: role, name, form, metal, pattern, mount: mount ?? 'single', offHand } satisfies
    WeaponSpec & { name: string; offHand?: WeaponPatternId })));
export const LOL_WEAPON_IDS = Object.freeze(LOL_WEAPON_CATALOG.map(spec => spec.weaponId));
