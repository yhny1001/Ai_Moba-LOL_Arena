import type { LaneRole } from '@arena/protocol';

export type RoleFitTier = 'primary' | 'flex' | 'pocket' | 'off_role';
export type JungleStyle =
  | 'tank_control'
  | 'bruiser_engage'
  | 'ap_carry'
  | 'marksman_carry'
  | 'assassin_skirmish';

export interface ChampionRoleProfile {
  readonly primary: LaneRole;
  readonly flex: readonly LaneRole[];
  readonly pocket: readonly LaneRole[];
  readonly jungleStyle?: JungleStyle;
}

/**
 * Authoritative LoL Wiki / S15-S16 pro-play role tiers for the 166-champion roster.
 * - primary (120): canonical main position (overrides snapshot only for Pyke, whose true main role is Support).
 * - flex    (106): standard multi-role pro/ranked picks (including Riot-supported off-lane junglers).
 * - pocket  (92) : authentic high-elo / pro counterpicks & surprise "奇招" picks.
 * - off_role(20) : hard floor preventing non-functional role assignments (e.g. Akali/Fizz/LeBlanc/Katarina jungle,
 *                  Graves/Kindred bot lane, pure junglers stealing top lane).
 */
export const LOL_PRIMARY_ROLE_OVERRIDES: Readonly<Partial<Record<string, LaneRole>>> = Object.freeze({
  // M1 exhibition snapshot tagged Pyke as jungle to provide a 2nd jungler in the 12-hero pool;
  // in LoL Wiki and the full 112-hero roster his canonical main role is Support.
  pyke: 'support',
});

export const LOL_FLEX_ROLES: Readonly<Partial<Record<string, readonly LaneRole[]>>> = Object.freeze({
  // M4 additions.
  cho_gath: ['mid'],
  irelia: ['mid'],
  quinn: ['mid'],
  naafiri: ['mid'],
  ziggs: ['mid'],
  zilean: ['mid'],
  olaf: ['jungle'],
  zaahen: ['jungle'],
  qiyana: ['jungle'],
  taliyah: ['jungle'],
  brand: ['jungle'],
  maokai: ['jungle'],
  trundle: ['top'],
  udyr: ['top'],
  warwick: ['top'],
  aurora: ['top'],
  heimerdinger: ['top'],
  vladimir: ['top'],
  tahm_kench: ['top'],
  karthus: ['bot'],
  mel: ['support'],

  // Top <-> Jungle / Mid / Support flexes
  darius: ['jungle'],
  gwen: ['jungle'],
  jax: ['jungle'],
  jayce: ['mid'],
  kennen: ['mid'],
  mordekaiser: ['jungle'],
  pantheon: ['jungle', 'mid', 'support'],
  poppy: ['jungle', 'support'],
  renekton: ['mid'],
  rumble: ['jungle', 'mid'],
  shen: ['support'],

  // Jungle <-> Top / Mid / Support flexes
  amumu: ['support'],
  diana: ['mid'],
  ekko: ['mid'],
  gragas: ['top', 'mid', 'support'],
  sejuani: ['top'],
  skarner: ['top'],
  volibear: ['top'],
  wukong: ['top'],
  zac: ['top', 'support'],

  // Mid <-> Top / Jungle / Bot / Support flexes
  akali: ['top'],
  cassiopeia: ['top', 'bot'],
  galio: ['support'],
  ryze: ['top'],
  swain: ['support', 'bot', 'top'],
  talon: ['jungle'],
  vel_koz: ['support'],
  xerath: ['support'],
  yasuo: ['top', 'bot'],
  yone: ['top'],
  zed: ['jungle'],

  // Bot <-> Mid / Support flexes
  ashe: ['support'],
  corki: ['mid'],
  lucian: ['mid'],
  senna: ['support'],
  smolder: ['mid'],
  tristana: ['mid'],

  // Support <-> Mid / Jungle / Bot flexes
  karma: ['mid', 'top'],
  lux: ['mid'],
  morgana: ['mid', 'jungle'],
  seraphine: ['mid', 'bot'],
  zyra: ['jungle', 'mid'],
});

export const LOL_POCKET_ROLES: Readonly<Partial<Record<string, readonly LaneRole[]>>> = Object.freeze({
  // M4 additions.
  rengar: ['top'],
  akshan: ['top'],
  taric: ['top'],
  kalista: ['top'],
  fiddlesticks: ['support'],
  ivern: ['support'],
  teemo: ['support'],
  heimerdinger: ['support', 'bot'],
  ambessa: ['jungle'],
  yorick: ['jungle'],
  cho_gath: ['jungle'],
  gangplank: ['mid'],
  kled: ['mid'],
  kayle: ['mid'],
  singed: ['mid'],
  brand: ['mid', 'bot'],

  // Authentic pro / high-elo counterpicks & surprise "奇招"
  anivia: ['support'],
  annie: ['support'],
  camille: ['support', 'jungle'],
  dr_mundo: ['jungle'],
  ekko: ['top'],
  elise: ['support'],
  ezreal: ['mid'],
  galio: ['top'],
  garen: ['mid'],
  jarvan_iv: ['support'],
  kai_sa: ['mid'],
  leblanc: ['support'],
  lissandra: ['top', 'support'],
  malphite: ['jungle', 'mid', 'support'],
  miss_fortune: ['support'],
  nautilus: ['mid'],
  nidalee: ['top'],
  ornn: ['support'],
  pyke: ['jungle'], // preserves legal 2nd-jungler fit in 12-champion M1-only drafts & ultra-rare roam pocket
  riven: ['jungle'],
  sett: ['support', 'mid'],
  shen: ['jungle'],
  sion: ['jungle', 'mid'],
  syndra: ['bot', 'support'],
  tristana: ['top'],
  varus: ['mid'],
  vayne: ['top'],
  veigar: ['bot', 'support'],
  viktor: ['bot'],
});

export const LOL_JUNGLE_STYLES: Readonly<Partial<Record<string, JungleStyle>>> = Object.freeze({
  // M4 additions.
  rammus: 'tank_control',
  nunu: 'tank_control',
  ivern: 'tank_control',
  maokai: 'tank_control',
  cho_gath: 'tank_control',
  briar: 'bruiser_engage',
  shyvana: 'bruiser_engage',
  trundle: 'bruiser_engage',
  udyr: 'bruiser_engage',
  warwick: 'bruiser_engage',
  olaf: 'bruiser_engage',
  zaahen: 'bruiser_engage',
  ambessa: 'bruiser_engage',
  yorick: 'bruiser_engage',
  karthus: 'ap_carry',
  fiddlesticks: 'ap_carry',
  taliyah: 'ap_carry',
  brand: 'ap_carry',
  belveth: 'assassin_skirmish',
  evelynn: 'assassin_skirmish',
  master_yi: 'assassin_skirmish',
  naafiri: 'assassin_skirmish',
  nocturne: 'assassin_skirmish',
  rengar: 'assassin_skirmish',
  qiyana: 'assassin_skirmish',

  // Tank / map-control / peel junglers
  amumu: 'tank_control',
  dr_mundo: 'tank_control',
  gragas: 'tank_control',
  malphite: 'tank_control',
  poppy: 'tank_control',
  sejuani: 'tank_control',
  shen: 'tank_control',
  sion: 'tank_control',
  skarner: 'tank_control',
  zac: 'tank_control',

  // Bruiser / tempo / engage junglers
  camille: 'bruiser_engage',
  darius: 'bruiser_engage',
  hecarim: 'bruiser_engage',
  jarvan_iv: 'bruiser_engage',
  jax: 'bruiser_engage',
  kayn: 'bruiser_engage',
  lee_sin: 'bruiser_engage',
  mordekaiser: 'bruiser_engage',
  pantheon: 'bruiser_engage',
  rek_sai: 'bruiser_engage',
  riven: 'bruiser_engage',
  vi: 'bruiser_engage',
  volibear: 'bruiser_engage',
  wukong: 'bruiser_engage',
  xin_zhao: 'bruiser_engage',

  // AP carry / fast-clear control junglers
  diana: 'ap_carry',
  ekko: 'ap_carry',
  elise: 'ap_carry',
  gwen: 'ap_carry',
  lillia: 'ap_carry',
  morgana: 'ap_carry',
  nidalee: 'ap_carry',
  rumble: 'ap_carry',
  zyra: 'ap_carry',

  // Marksman carry junglers
  graves: 'marksman_carry',
  kindred: 'marksman_carry',

  // Assassin skirmish junglers
  kha_zix: 'assassin_skirmish',
  pyke: 'assassin_skirmish',
  talon: 'assassin_skirmish',
  zed: 'assassin_skirmish',
});

export const ROLE_FIT_SCORE: Readonly<Record<RoleFitTier, number>> = Object.freeze({
  primary: 120,
  flex: 106,
  pocket: 92,
  off_role: 20,
});

export function resolveChampionRoleTier(
  slug: string,
  lane: LaneRole,
  snapshotPrimary?: LaneRole,
  snapshotSecondary: readonly LaneRole[] = [],
): RoleFitTier | undefined {
  const primary = LOL_PRIMARY_ROLE_OVERRIDES[slug] ?? snapshotPrimary;
  if (!primary) return undefined;
  if (primary === lane) return 'primary';
  const flexList = LOL_FLEX_ROLES[slug];
  if (flexList?.includes(lane)) return 'flex';
  if (snapshotSecondary.includes(lane) && slug !== 'pyke') return 'flex';
  if (LOL_POCKET_ROLES[slug]?.includes(lane)) return 'pocket';
  return 'off_role';
}

export function getJungleStyle(slug: string): JungleStyle | undefined {
  return LOL_JUNGLE_STYLES[slug];
}
