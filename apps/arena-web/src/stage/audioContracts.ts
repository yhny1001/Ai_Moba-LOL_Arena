import { isDesignedCue, type DesignedCue } from './designedSound.js';
import type { CombatProcKind, DragonElement, SummonerSpell } from '@arena/protocol';

export const voiceCues = [
  'welcome', 'champion_slain', 'killing_spree', 'rampage', 'unstoppable', 'dominating', 'godlike', 'legendary',
  'first_blood', 'double_kill', 'triple_kill', 'quadra_kill', 'penta_kill', 'shutdown', 'ace',
  'first_tower', 'tower', 'inhibitor', 'dragon', 'herald', 'baron', 'elder', 'steal', 'soul', 'rift_shift', 'victory',
] as const;
export type VoiceCue = typeof voiceCues[number];
export const voicePriority: Record<VoiceCue, number> = {
  welcome: 1, champion_slain: 1, tower: 2, dragon: 3, herald: 3, inhibitor: 4, rift_shift: 4,
  killing_spree: 4, rampage: 4, unstoppable: 4, dominating: 4, godlike: 4, legendary: 5, shutdown: 5,
  double_kill: 6, triple_kill: 6.1, quadra_kill: 6.2, first_blood: 7, first_tower: 7, baron: 7,
  elder: 7.5, soul: 8, penta_kill: 8.9, ace: 9, steal: 10, victory: 11,
};
export const contractPingGain = .35;
export type GlobalCue = VoiceCue | 'contract_ping' | 'multi_kill';

export const combatCues = [
  'aa_melee', 'aa_ranged', 'skill_cast', 'skill_hit', 'crit_impact', 'ult_cast', 'ult_impact',
  'stun_proc', 'shield_proc', 'heal_proc', 'summoner_flash', 'summoner_smite', 'summoner_ignite',
  'summoner_teleport', 'summoner_barrier', 'summoner_cleanse', 'summoner_exhaust',
  'turret_lock', 'turret_shot', 'turret_fall', 'kill_drop', 'gold_coin', 'nexus_explode',
] as const;
export type SampledCombatCue = typeof combatCues[number];
export type CombatCue = SampledCombatCue | DesignedCue;
export const combatProcSounds: Partial<Record<CombatProcKind, DesignedCue>> = {
  ignite_tick: 'ignite_tick', teleport_arrive: 'teleport_land', electrocute: 'rune_electrocute',
  arcane_comet: 'rune_comet', aftershock_burst: 'rune_aftershock', grasp_of_the_undying: 'rune_grasp',
  press_the_attack: 'rune_pta', dark_harvest: 'rune_harvest', scorch: 'rune_scorch', demolish: 'rune_demolish',
};
export const summonerSound = (spell: SummonerSpell): CombatCue => spell === 'heal' ? 'heal_proc' : `summoner_${spell}`;
const combat = new Set<string>(combatCues);
export const isCombatCue = (cue: string): cue is CombatCue => combat.has(cue) || isDesignedCue(cue);
export const matchPhases = ['early', 'mid', 'late'] as const;
export type MatchPhase = typeof matchPhases[number];
export const bgmCues = ['bgm_calm', 'bgm_mid', 'bgm_late', 'bgm_fight'] as const;
export const ambienceCues = ['rift_wind', 'rift_river', 'rift_infernal', 'rift_ocean', 'rift_mountain', 'rift_cloud', 'rift_hextech', 'rift_chemtech'] as const;
export type AmbienceCue = typeof ambienceCues[number];
export const bedCues = [...bgmCues, ...ambienceCues] as const;
export type BedCue = typeof bedCues[number];
export type AudioAsset = CombatCue | VoiceCue | 'contract_ping' | BedCue;

export interface CombatSpatial {
  /** Normalized device coordinates from the same camera projection used to draw this frame. */
  ndcX: number;
  ndcY: number;
  inFront: boolean;
  cameraDist: number;
  cameraMode: 'auto' | 'aerial' | 'follow' | 'free';
}

export const audioChannels = ['sfx', 'bgm', 'voice', 'ambience'] as const;
export type AudioChannel = typeof audioChannels[number];
export interface ChannelMix { readonly gain: number; readonly muted: boolean }
export interface MixerSnapshot {
  readonly muted: boolean;
  readonly status: 'locked' | 'armed' | 'playing' | 'muted' | 'unavailable';
  readonly channels: Readonly<Record<AudioChannel, ChannelMix>>;
}

const voices = new Set<string>(voiceCues);
/** Relative to public/assets/audio, independent of the Vite base or server filesystem. */
export function audioAssetPath(cue: AudioAsset) {
  let folder = 'sfx';
  if (voices.has(cue)) folder = 'voice';
  else if (cue.startsWith('bgm_')) folder = 'bgm';
  else if (cue.startsWith('rift_')) folder = 'ambience';
  return `${folder}/${cue}.mp3`;
}
export function audioAssetUrl(cue: AudioAsset) {
  return `${import.meta.env.BASE_URL}assets/audio/${audioAssetPath(cue)}`;
}
export const phaseBeds = { early: 'bgm_calm', mid: 'bgm_mid', late: 'bgm_late' } as const;
export const riftBed = (element?: DragonElement) => element ? `rift_${element}` as const : 'rift_wind';
