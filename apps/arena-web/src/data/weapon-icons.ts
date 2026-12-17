import { CATALOG_WEAPONS, LOL_WEAPON_CATALOG } from '@arena/voxkit';

// Tile order of the locally rendered 8 × 8 exhibition weapon sheet.
const sprites = [
  ['frost_greatsword', '冰蓝斩马剑'],
  ['crimson_katana', '绯红太刀'],
  ['dragonbone_spear', '龙骨长枪'],
  ['twin_weaver_rapiers', '双织细剑'],
  ['solar_glaive', '烈阳战戟'],
  ['tide_trident', '潮汐三叉戟'],
  ['ember_battleaxe', '余烬战斧'],
  ['jade_guandao', '翠玉关刀'],
  ['sawtooth_cleaver', '锯齿重刃'],
  ['meteor_flail', '陨星链锤'],
  ['lion_gauntlet', '狮心拳甲'],
  ['spiral_lance', '螺旋骑枪'],
  ['aegis_towershield', '紫晶塔盾'],
  ['magma_warhammer', '熔岩重锤'],
  ['bastion_anchor', '堡垒铁锚'],
  ['ram_bulwark', '公羊重盾'],
  ['siege_maul', '攻城重槌'],
  ['glacier_pillar', '冰川巨柱'],
  ['bronze_bell', '青铜梵钟'],
  ['gear_buckler', '齿轮臂盾'],
  ['tectonic_ram', '地脉冲槌'],
  ['iron_portcullis', '钢铁闸门'],
  ['tri_shuriken', '三叶手里剑'],
  ['void_twin_rapiers', '虚空双刺剑'],
  ['reaper_scythe', '死神镰刀'],
  ['crescent_kukri', '弯月反曲刃'],
  ['mantis_katars', '螳螂拳刃'],
  ['eclipse_chakram', '蚀日轮刃'],
  ['silken_chainblades', '丝线双链'],
  ['thorn_stiletto', '棘刺短匕'],
  ['fox_warfans', '狐影双扇'],
  ['phantom_sickle', '幻影钩镰'],
  ['gilded_codex', '鎏金圣典'],
  ['astral_orb', '星界法球'],
  ['comet_wand', '彗尾短杖'],
  ['storm_scepter', '风暴权杖'],
  ['obsidian_grimoire', '黑曜秘典'],
  ['crystal_hourglass', '水晶沙漏'],
  ['phoenix_censer', '凤凰香炉'],
  ['tidal_conch', '潮鸣海螺'],
  ['eclipse_mirror', '日蚀银镜'],
  ['runic_obelisk', '符文方尖碑'],
  ['snowflake_focus', '霜花法器'],
  ['meteor_orrery', '天体星仪'],
  ['refract_railbow', '折光磁轨弓'],
  ['twin_arc_pistols', '双持电弧铳'],
  ['rune_gatling', '加特林符文炮'],
  ['pulse_rifle', '脉冲步枪'],
  ['comet_crossbow', '彗星手弩'],
  ['crane_longbow', '白鹤长弓'],
  ['ember_blunderbuss', '熔烬火铳'],
  ['star_sling', '星石投索'],
  ['prismatic_carbine', '棱镜卡宾枪'],
  ['repeater_ballista', '连珠弩炮'],
  ['hook', '磁暴抓钩'],
  ['mech_wrench', '机械扳手与肩炮'],
  ['crescent_kagura_staff', '弯月神乐杖'],
  ['holy_lantern', '圣光提灯'],
  ['lyre_of_echoes', '音律竖琴'],
  ['jade_flute_fan', '翡翠竹笛扇'],
  ['star_parasol', '星罗伞'],
  ['lotus_chalice', '莲华圣杯'],
  ['tide_chimes', '潮汐风铃'],
  ['beacon_crook', '信标牧杖'],
] as const;
export interface AtlasTile {
  url: string;
  position: string;
}
const tile = (url: string, i: number): AtlasTile => ({
  url, position: ((i % 8) * 100) / 7 + '% ' + (Math.floor(i / 8) * 100) / 7 + '%',
});
export const weaponTiles = new Map<string, AtlasTile>(sprites.map(([id], i) => [id, tile('/assets/weapons/atlas.webp', i)]));
Array.from(CATALOG_WEAPONS.keys()).forEach((id, i) => {
  if (!weaponTiles.has(id)) weaponTiles.set(id, tile('/assets/weapons/catalog.webp', i));
});
const names = new Map<string, string>([...sprites, ...LOL_WEAPON_CATALOG.map(w=>[w.weaponId,w.name] as const)]);
export const weaponName = (id: string) => CATALOG_WEAPONS.get(id)?.name ?? names.get(id) ?? '自定义武器';
