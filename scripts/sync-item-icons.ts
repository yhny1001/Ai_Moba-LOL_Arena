import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { DEFAULT_LOL_PATCH, ITEM_CATALOG, LOL_S16_ITEM_IDS, type ItemId } from '../packages/protocol/src/index.js';

// Riot's English name verifies the identity behind each reviewed numeric ID on every sync.
// The game's own labels include nicknames and translations shared with other items.
const riotItems = {
  long_sword: [1036, 'Long Sword'],
  dagger: [1042, 'Dagger'],
  amp_tome: [1052, 'Amplifying Tome'],
  ruby_crystal: [1028, 'Ruby Crystal'],
  sapphire_crystal: [1027, 'Sapphire Crystal'],
  cloth_armor: [1029, 'Cloth Armor'],
  null_mantle: [1033, 'Null-Magic Mantle'],
  cloak_of_agility: [1018, 'Cloak of Agility'],
  boots: [1001, 'Boots'],
  bf_sword: [1038, 'B. F. Sword'],
  needlessly_large_rod: [1058, 'Needlessly Large Rod'],
  giants_belt: [1011, "Giant's Belt"],
  executioners_calling: [3123, "Executioner's Calling"],
  blighting_jewel: [4630, 'Blighting Jewel'],
  mortal_reminder: [3033, 'Mortal Reminder'],
  pickaxe: [1037, 'Pickaxe'],
  zeal: [3086, 'Zeal'],
  vampiric_scepter: [1053, 'Vampiric Scepter'],
  blasting_wand: [1026, 'Blasting Wand'],
  lost_chapter: [3802, 'Lost Chapter'],
  kindlegem: [3067, 'Kindlegem'],
  chain_vest: [1031, 'Chain Vest'],
  negatron_cloak: [1057, 'Negatron Cloak'],
  serrated_dirk: [3134, 'Serrated Dirk'],
  sheen: [3057, 'Sheen'],
  berserker_greaves: [3006, "Berserker's Greaves"],
  sorcerer_shoes: [3020, "Sorcerer's Shoes"],
  lucidity_boots: [3158, 'Ionian Boots of Lucidity'],
  plated_steelcaps: [3047, 'Plated Steelcaps'],
  mercury_treads: [3111, "Mercury's Treads"],
  infinity_edge: [3031, 'Infinity Edge'],
  ruined_blade: [3153, 'Blade of The Ruined King'],
  rapid_firecannon: [3094, 'Rapid Firecannon'],
  phantom_dancer: [3046, 'Phantom Dancer'],
  guardian_angel: [3026, 'Guardian Angel'],
  luden_echo: [6655, "Luden's Echo"],
  deathcap: [3089, "Rabadon's Deathcap"],
  zhonya_hourglass: [3157, "Zhonya's Hourglass"],
  void_staff: [3135, 'Void Staff'],
  liandry_mask: [6653, "Liandry's Torment"],
  ghostblade: [3142, "Youmuu's Ghostblade"],
  edge_of_night: [3814, 'Edge of Night'],
  axiom_arc: [6696, 'Axiom Arc'],
  serylda_grudge: [6694, "Serylda's Grudge"],
  trinity_force: [3078, 'Trinity Force'],
  black_cleaver: [3071, 'Black Cleaver'],
  sterak_gage: [3053, "Sterak's Gage"],
  death_dance: [6333, "Death's Dance"],
  sunfire_aegis: [3068, 'Sunfire Aegis'],
  thornmail: [3075, 'Thornmail'],
  force_of_nature: [4401, 'Force of Nature'],
  randuin_omen: [3143, "Randuin's Omen"],
  // Map 11 lists 663193. The disabled 3193 entry has the same PNG.
  gargoyle_plate: [663193, 'Gargoyle Stoneplate'],
  redemption: [3107, 'Redemption'],
  locket: [3190, 'Locket of the Iron Solari'],
  ardent_censer: [3504, 'Ardent Censer'],
  // The original entry still ships its icon with purchasable=false.
  chemtech_putrifier: [3011, 'Chemtech Putrifier'],
  lord_dominiks_regards: [3036, "Lord Dominik's Regards"],
  bloodthirster: [3072, 'Bloodthirster'],
  rylai_scepter: [3116, "Rylai's Crystal Scepter"],
  dorans_blade: [1055, "Doran's Blade"],
  dorans_ring: [1056, "Doran's Ring"],
  dorans_shield: [1054, "Doran's Shield"],
  dark_seal: [1082, 'Dark Seal'],
  tear_of_the_goddess: [3070, 'Tear of the Goddess'],
  cull: [1083, 'Cull'],
  control_ward: [2055, 'Control Ward'],
  world_atlas: [3865, 'World Atlas'],
  runic_compass: [3866, 'Runic Compass'],
  bounty_of_worlds: [3867, 'Bounty of Worlds'],
  forbidden_idol: [3114, 'Forbidden Idol'],
  boots_of_swiftness: [3009, 'Boots of Swiftness'],
  tiamat: [3077, 'Tiamat'],
  hexdrinker: [3155, 'Hexdrinker'],
  bami_cinder: [6660, "Bami's Cinder"],
  noonquiver: [6670, 'Noonquiver'],
  caulfields_warhammer: [3133, "Caulfield's Warhammer"],
  fiendish_codex: [3108, 'Fiendish Codex'],
  oblivion_orb: [3916, 'Oblivion Orb'],
  // The base entry still ships its icon with every map flag off.
  aegis_of_the_legion: [3105, 'Aegis of the Legion'],
  recurve_bow: [1043, 'Recurve Bow'],
  brutalizer: [2020, 'The Brutalizer'],
  catalyst_of_aeons: [3803, 'Catalyst of Aeons'],
  nashors_tooth: [3115, "Nashor's Tooth"],
  lich_bane: [3100, 'Lich Bane'],
  riftmaker: [4633, 'Riftmaker'],
  shadowflame: [4645, 'Shadowflame'],
  seraphs_embrace: [3040, "Seraph's Embrace"],
  rod_of_ages: [6657, 'Rod of Ages'],
  cosmic_drive: [4629, 'Cosmic Drive'],
  banshees_veil: [3102, "Banshee's Veil"],
  hextech_rocketbelt: [3152, 'Hextech Rocketbelt'],
  horizon_focus: [4628, 'Horizon Focus'],
  blackfire_torch: [2503, 'Blackfire Torch'],
  malignance: [3118, 'Malignance'],
  stormsurge: [4646, 'Stormsurge'],
  cryptbloom: [3137, 'Cryptbloom'],
  bloodletters_curse: [8010, "Bloodletter's Curse"],
  morellonomicon: [3165, 'Morellonomicon'],
  mejais_soulstealer: [3041, "Mejai's Soulstealer"],
  hextech_gunblade: [3146, 'Hextech Gunblade'],
  dusk_and_dawn: [2510, 'Dusk and Dawn'],
  actualizer: [2522, 'Actualizer'],
  kraken_slayer: [6672, 'Kraken Slayer'],
  the_collector: [6676, 'The Collector'],
  essence_reaver: [3508, 'Essence Reaver'],
  guinsoos_rageblade: [3124, "Guinsoo's Rageblade"],
  immortal_shieldbow: [6673, 'Immortal Shieldbow'],
  runaans_hurricane: [3085, "Runaan's Hurricane"],
  statikk_shiv: [3087, 'Statikk Shiv'],
  navori_flickerblade: [6675, 'Navori Flickerblade'],
  yun_tal_wildarrows: [3032, 'Yun Tal Wildarrows'],
  terminus: [3302, 'Terminus'],
  wits_end: [3091, "Wit's End"],
  muramana: [3042, 'Muramana'],
  stormrazor: [3095, 'Stormrazor'],
  fiendhunter_bolts: [2512, 'Fiendhunter Bolts'],
  hexoptics_c44: [2523, 'Hexoptics C44'],
  ravenous_hydra: [3074, 'Ravenous Hydra'],
  titanic_hydra: [3748, 'Titanic Hydra'],
  stridebreaker: [6631, 'Stridebreaker'],
  sundered_sky: [6610, 'Sundered Sky'],
  spear_of_shojin: [3161, 'Spear of Shojin'],
  hullbreaker: [3181, 'Hullbreaker'],
  eclipse: [6692, 'Eclipse'],
  maw_of_malmortius: [3156, 'Maw of Malmortius'],
  experimental_hexplate: [3073, 'Experimental Hexplate'],
  overlords_bloodmail: [2501, "Overlord's Bloodmail"],
  chempunk_chainsword: [6609, 'Chempunk Chainsword'],
  endless_hunger: [2517, 'Endless Hunger'],
  profane_hydra: [6698, 'Profane Hydra'],
  hubris: [6697, 'Hubris'],
  opportunity: [6701, 'Opportunity'],
  voltaic_cyclosword: [6699, 'Voltaic Cyclosword'],
  serpents_fang: [6695, "Serpent's Fang"],
  umbral_glaive: [3179, 'Umbral Glaive'],
  bastionbreaker: [2520, 'Bastionbreaker'],
  heartsteel: [3084, 'Heartsteel'],
  frozen_heart: [3110, 'Frozen Heart'],
  spirit_visage: [3065, 'Spirit Visage'],
  kaenic_rookern: [2504, 'Kaenic Rookern'],
  jaksho_the_protean: [6665, "Jak'Sho, The Protean"],
  unending_despair: [2502, 'Unending Despair'],
  hollow_radiance: [6664, 'Hollow Radiance'],
  iceborn_gauntlet: [6662, 'Iceborn Gauntlet'],
  dead_mans_plate: [3742, "Dead Man's Plate"],
  warmogs_armor: [3083, "Warmog's Armor"],
  abyssal_mask: [8020, 'Abyssal Mask'],
  // The local Chinese label matches 3119, but the Everlasting shield identifies the upgraded 3121.
  fimbulwinter: [3121, 'Fimbulwinter'],
  protoplasm_harness: [2525, 'Protoplasm Harness'],
  moonstone_renewer: [6617, 'Moonstone Renewer'],
  staff_of_flowing_water: [6616, 'Staff of Flowing Water'],
  imperial_mandate: [4005, 'Imperial Mandate'],
  shurelyas_battlesong: [2065, "Shurelya's Battlesong"],
  echoes_of_helia: [6620, 'Echoes of Helia'],
  dawncore: [6621, 'Dawncore'],
  mikaels_blessing: [3222, "Mikael's Blessing"],
  knights_vow: [3109, "Knight's Vow"],
  zekes_convergence: [3050, "Zeke's Convergence"],
  trailblazer: [3002, 'Trailblazer'],
  bandlepipes: [2524, 'Bandlepipes'],
  diadem_of_songs: [2530, 'Diadem of Songs'],
  health_potion: [2003, 'Health Potion'],
  refillable_potion: [2031, 'Refillable Potion'],
  elixir_of_iron: [2138, 'Elixir of Iron'],
  elixir_of_sorcery: [2139, 'Elixir of Sorcery'],
  elixir_of_wrath: [2140, 'Elixir of Wrath'],
  quicksilver_sash: [3140, 'Quicksilver Sash'],
  mercurial_scimitar: [3139, 'Mercurial Scimitar'],
} satisfies Record<ItemId, readonly [number, string]>;

const cdn = 'https://ddragon.leagueoflegends.com/cdn';
const output = new URL('../apps/arena-web/public/assets/items/', import.meta.url);
const patches = [...new Set([DEFAULT_LOL_PATCH, '14.1.1', '13.24.1'])];
const signature = Buffer.from('89504e470d0a1a0a', 'hex');
const endChunk = Buffer.from('0000000049454e44ae426082', 'hex');
type RiotItem = { name: string; image: { full: string }; maps: Record<string, boolean> };
type ItemData = { version: string; data: Record<string, RiotItem | undefined> };

async function get(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${url}`);
  return response;
}

async function catalog(patch: string, locale: string) {
  const url = `${cdn}/${patch}/data/${locale}/item.json`;
  const { version, data } = await (await get(url)).json() as ItemData;
  if (version !== patch || !data) throw new Error(`Unexpected item catalog at ${url}`);
  return data;
}

const catalogs = new Map<string, Promise<[ItemData['data'], ItemData['data']]>>();
function catalogsFor(patch: string) {
  let pair = catalogs.get(patch);
  if (!pair) {
    pair = Promise.all([catalog(patch, 'en_US'), catalog(patch, 'zh_CN')]);
    catalogs.set(patch, pair);
  }
  return pair;
}

async function download(id: ItemId) {
  const [primaryId, expectedName] = riotItems[id];
  const ids = id === 'gargoyle_plate' ? [primaryId, 3193] : [primaryId];
  for (const patch of patches) {
    const [en, zh] = await catalogsFor(patch);
    for (const riotId of ids) {
      const english = en[riotId], chinese = zh[riotId];
      if (!english && !chinese) continue;
      if (english?.name !== expectedName || !chinese?.name ||
          english.image.full !== `${riotId}.png` || chinese.image.full !== english.image.full) {
        throw new Error(`Review ${id} at ${patch}/${riotId}: expected ${expectedName}, found ${english?.name} / ${chinese?.name}`);
      }
      const url = `${cdn}/${patch}/img/item/${english.image.full}`;
      const png = Buffer.from(await (await get(url)).arrayBuffer());
      if (png.length < 45 || !png.subarray(0, 8).equals(signature) || png.toString('ascii', 12, 16) !== 'IHDR' ||
          png.readUInt32BE(16) !== 64 || png.readUInt32BE(20) !== 64 || !png.subarray(-12).equals(endChunk)) {
        throw new Error(`Invalid 64×64 PNG for ${id} at ${url}`);
      }
      return { id, riotId, patch, en: english.name, zh: chinese.name, map11: english.maps['11'],
        url, png, sha256: createHash('sha256').update(png).digest('hex') };
    }
  }
  throw new Error(`Missing official icon for ${id} (${expectedName}) in ${patches.join(', ')}`);
}

// Validate the entire set before replacing any local image.
const icons = [];
const concurrency = 8;
for (let i = 0; i < LOL_S16_ITEM_IDS.length; i += concurrency) {
  icons.push(...await Promise.all(LOL_S16_ITEM_IDS.slice(i, i + concurrency).map(download)));
}
for (const field of ['riotId', 'sha256'] as const) {
  const owners = new Map<number | string, ItemId>();
  for (const icon of icons) {
    const previous = owners.get(icon[field]);
    if (previous) throw new Error(`Duplicate ${field} for ${previous} and ${icon.id}`);
    owners.set(icon[field], icon.id);
  }
}

await mkdir(output, { recursive: true });
console.log('status\titemId\tcatalog name\tRiot ID\ten_US\tzh_CN\tmap 11\tsource\tlocal asset\tSHA-256');
let written = 0;
for (const icon of icons) {
  const file = new URL(icon.id + '.png', output);
  const changed = !existsSync(file) || !(await readFile(file)).equals(icon.png);
  if (changed) {
    await writeFile(file, icon.png);
    written++;
  }
  console.log([changed ? 'written' : 'unchanged', icon.id, ITEM_CATALOG[icon.id].name, icon.riotId,
    icon.en, icon.zh, icon.map11, icon.url, '/assets/items/' + icon.id + '.png', icon.sha256].join('\t'));
}
console.log(`${icons.length} verified, ${written} written, ${icons.length - written} unchanged, ` +
  `${icons.filter(icon => icon.patch !== DEFAULT_LOL_PATCH).length} historical fallbacks (target ${DEFAULT_LOL_PATCH}).`);
