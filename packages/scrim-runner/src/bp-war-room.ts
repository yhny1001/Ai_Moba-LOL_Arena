import {
  ClosingPostureSchema,
  CoachPlaybookSchema,
  DraftStateSchema,
  EarlyObjectiveTradeSchema,
  JUNGLE_PET_IDS,
  JungleOpeningPlanSchema,
  KEYSTONE_IDS,
  LANE_ROLES,
  SEAT_IDS,
  SeatComboRoleSchema,
  SeatUltDisciplineSchema,
  SummonerSpellSchema,
  draftStepsFor,
  getFearlessLockedPool,
  roleOf,
  seatsForSide,
  sideOf,
} from '@arena/protocol';
import type {
  CoachPlaybook,
  DraftSelection,
  DraftState,
  DraftStep,
  FearlessHistory,
  JunglePet,
  KeystoneId,
  LaneRole,
  LockedDraft,
  LolChampionSpec,
  RunePage,
  SeatAssignments,
  SeatId,
  Side,
  SummonerSpell,
} from '@arena/protocol';
import {
  LOL_FLEX_ROLES,
  LOL_POCKET_ROLES,
  analyzeLineupTacticalMatrix,
  assignTeamLineup,
  rankCounterPicksAgainstLineup,
  rankOpponentComboBreakTargets,
  rankSynergyPartnersForDraft,
  lockDraft,
  lolLaneAffinity,
  recommendJunglePet,
  recommendKeystone,
  recommendSummonerSpells,
} from '@arena/hero-catalog';
import { createDraftPlaybook, S16_TACTICS_SDK_GUIDE } from './providers.js';
import type { CoachInput, EvolutionProvider, ModelBinding, ReasoningEffort } from './providers.js';
import { CHAMPION_SDK_MECHANICS, championSdkMechanicsBlock } from './lol-priors.js';
import { otherSide } from './common.js';
import { assertLiveModelCallsAllowed } from './offline-guard.js';
import {
  applyPlayerRuneTweak, coachRunePromptLines, parseLooseKeystone, playerRunePromptLines, resolveSeatRunePage, runePageKeystone, seatRunePageOrDefault,
} from './rune-loadout.js';

export function extractMentionedMechanicsSlugs(text: string): string[] {
  if (!text) return [];
  const out: string[] = [];
  for (const slug of Object.keys(CHAMPION_SDK_MECHANICS)) {
    if (new RegExp(`\\b${slug}\\b`, 'i').test(text)) out.push(slug);
  }
  return out;
}

export type BpMode = 'rank_scrim' | 'coach_only' | 'team_scrim' | 'tournament_bo5';
export type WarRoomSpeaker = 'coach' | SeatId;
export type WarRoomOperation =
  | 'bp_first_selection'
  | 'bp_intermission'
  | 'bp_wish'
  | 'bp_blueprint'
  | 'bp_discuss'
  | 'bp_clash'
  | 'bp_decide'
  | 'bp_lock'
  | 'bp_loadout_confirm'
  | 'coach_debrief'
  | 'coach_code_review'
  | 'review_r1_player'
  | 'review_r2_coach'
  | 'review_r3_player'
  | 'review_r4_coach';

export interface WarRoomMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface WarRoomCallRecord {
  side: Side;
  speaker: WarRoomSpeaker;
  operation: WarRoomOperation;
  model: string;
  baseUrl: string;
  usedFallback: boolean;
  latencyMs: number;
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  costUsd?: number;
  error?: string;
}

export interface WarRoomChatResponse {
  content: string;
  model: string;
  baseUrl: string;
  usedFallback: boolean;
  latencyMs: number;
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  costUsd?: number;
}

export interface WarRoomChatClient {
  complete(params: {
    slot: string;
    side: Side;
    speaker: WarRoomSpeaker;
    operation: WarRoomOperation;
    messages: readonly WarRoomMessage[];
    reasoningEffort?: ReasoningEffort;
    firstEventTimeoutMs?: number;
    streamIdleTimeoutMs?: number;
    totalTimeoutMs?: number;
  }): Promise<WarRoomChatResponse>;
}

export interface ChampionDominanceEntry {
  championId: string;
  games: number;
  wins: number;
  kda?: number;
  avgCsDiff10?: number;
  avgTradeNetHp?: number;
  dpm?: number;
  blindGames?: number;
  blindWins?: number;
  counterGames?: number;
  counterWins?: number;
  note?: string;
}

export interface ArchetypeCombatProfile {
  archetype: string;
  games: number;
  wins: number;
  avgCsDiff10: number;
  avgTradeNetHp: number;
  dpm: number;
}

export interface SeatDraftDossier {
  seatId: SeatId;
  role: LaneRole;
  displayName: string;
  modelId: string;
  specialists: readonly string[];
  topChampions: readonly ChampionDominanceEntry[];
  struggledChampions?: readonly ChampionDominanceEntry[];
  /** High lane-dominance blades (+CS@10 / +TradeHP) that lost earlier due to blind-picking into counters and shine on counter-pick / strong-side. */
  counterBlades?: readonly ChampionDominanceEntry[];
  /** Passive/passenger picks with inflated raw win counts from long-game carries despite severe 10m lane deficits (e.g. CS_Diff@10 <= -15). */
  falseComfortTraps?: readonly ChampionDominanceEntry[];
  /** Per-archetype (Fighter / Tank / Mage / etc.) process dominance stripped of teammate win/loss noise. */
  archetypeProfiles?: readonly ArchetypeCombatProfile[];
  /** Strictly team-private static code personality & recent upgrade summary (NEVER shown to opponent). */
  privateCodeProfile?: string;
  recentNote?: string;
  /** Strictly team-private scrim training focus (rested comfort picks + practice targets); NEVER shown to opponent. */
  privateScrimNote?: string;
  /** Team-private rested comfort picks in scrim_lab mode (used to keep own bp_wish/bp_discuss candidates focused on fresh picks). */
  restedChampions?: readonly string[];
}

export interface CoachMemory {
  updatedAtBo5: number;
  mustBanOpponents: string[];
  trustedComps: string[];
  teamWeaknesses: string[];
  playerTrustNotes: Partial<Record<SeatId, string>>;
  seriesNotes: string[];
  coachSelfCritique?: string;
  coachStrategyMd?: string;
}

export function createEmptyCoachMemory(): CoachMemory {
  return {
    updatedAtBo5: 0,
    mustBanOpponents: [],
    trustedComps: [],
    teamWeaknesses: [],
    playerTrustNotes: {},
    seriesNotes: [],
  };
}

export interface PlayerWishlist {
  seatId: SeatId;
  role: LaneRole;
  wantPicks: string[];
  counterOnlyPicks?: string[];
  avoidPicks?: string[];
  wantBans: string[];
  flexOffers: string[];
  resourceDemand: 'strong_side' | 'weak_side_ok' | 'objective_control' | 'protect_carry';
  pitch: string;
  model: string;
  latencyMs: number;
}

export interface DraftBlueprint {
  side: Side;
  squadName: string;
  coachModel: string;
  coreAxis: 'TOP_CARRY_131' | 'MID_JG_DIVE' | 'BOT_HYPER_FRONT2BACK' | 'MULTI_FLEX_SKIRMISH';
  strongSide: 'top' | 'mid' | 'bot';
  counterPickSeat: SeatId;
  frontlineProviderSeats: SeatId[];
  earlyPicksPlan: string;
  banFocus: string[];
  rationale: string;
  latencyMs: number;
  fallbackUsed: boolean;
}

export interface VoiceRoomPitch {
  seatId: SeatId;
  role: LaneRole;
  stance: 'propose' | 'agree' | 'object' | 'flex_claim' | 'warn';
  championId?: string;
  flexRoles?: LaneRole[];
  reason: string;
  model: string;
  latencyMs: number;
}

export interface VoiceRoomClash {
  seatId: SeatId;
  role: LaneRole;
  replyToSeats: SeatId[];
  stance: 'insist' | 'compromise' | 'yield';
  championId?: string;
  message: string;
  model: string;
  latencyMs: number;
}

export interface BpVoiceRoomTurn {
  step: number;
  round: 1 | 2;
  side: Side;
  action: 'ban' | 'pick';
  huddleTrigger?: string;
  silentSeats?: SeatId[];
  pitches: VoiceRoomPitch[];
  clashes: VoiceRoomClash[];
  championId: string;
  intendedRoles: LaneRole[];
  lockedSeat: SeatId | null;
  isFlex: boolean;
  addressedDisagreement?: string;
  coachCall: string;
  coachModel: string;
  fallbackUsed: boolean;
  latencyMs: number;
}

export interface FlexDistributionRecord {
  side: Side;
  coachModel: string;
  seatAssignments: Record<string, string>;
  loadouts: Record<string, { summonerSpells: [SummonerSpell, SummonerSpell]; keystone: KeystoneId; junglePet?: JunglePet; runes: RunePage }>;
  playerTweaks: Array<{ seatId: SeatId; changed: boolean; note: string }>;
  distributionRationale: string;
  fallbackUsed: boolean;
}

export interface IntermissionPlan {
  side: Side;
  squadName: string;
  coachModel: string;
  gameNumber: number;
  lastGameRootCause: string;
  fearlessPoolAlert: string;
  banAdjustments: string[];
  exploitEnemyWeakness: string;
  protectOwnWeakness: string;
  playbookPivot: {
    strongSide?: 'top' | 'mid' | 'bot';
    weakSide?: 'top' | 'mid' | 'bot';
    objectiveFocus?: CoachPlaybook['objectiveFocus'];
    teamfightStyle?: CoachPlaybook['teamfightStyle'];
    closingPosture?: CoachPlaybook['closingPosture'];
    seatPostureHints?: Partial<Record<SeatId, string>>;
  };
  lockerRoomCall: string;
  latencyMs: number;
  fallbackUsed: boolean;
}

export interface PreDraftCoachChoice {
  squad: 'USA' | 'CHN';
  coachModel: string;
  choiceType: 'side' | 'draft_order';
  mapSide?: Side;
  draftOrder?: 'first_pick' | 'second_pick';
  rationale: string;
  latencyMs: number;
  costUsd: number;
  fallbackUsed: boolean;
}

export interface PreDraftCoinTossResult {
  coinWinner: 'USA' | 'CHN';
  coinLoser: 'USA' | 'CHN';
  winnerDecision: PreDraftCoachChoice;
  loserDecision: PreDraftCoachChoice;
  blueSquad: 'USA' | 'CHN';
  redSquad: 'USA' | 'CHN';
  firstPickSquad: 'USA' | 'CHN';
  firstPickSide: Side;
  totalCostUsd: number;
  totalTokens: number;
  calls: WarRoomCallRecord[];
}

export interface BpVoiceRoomLog {
  mode: BpMode;
  gameNumber: number;
  firstPickSide?: Side;
  preDraftSelection?: PreDraftCoinTossResult;
  fearlessLocked: string[];
  intermissionPlans?: Record<Side, IntermissionPlan>;
  wishlists: Record<Side, PlayerWishlist[]>;
  blueprints?: Record<Side, DraftBlueprint>;
  turns: BpVoiceRoomTurn[];
  distributions: Record<Side, FlexDistributionRecord>;
  calls: WarRoomCallRecord[];
  summary: {
    totalCalls: number;
    totalTokens: number;
    totalCostUsd: number;
    totalDisagreements: number;
    totalClashes: number;
    totalSpokenPitches?: number;
    totalSilentSeats?: number;
    flexPicks: Array<{ side: Side; championId: string; intendedRoles: LaneRole[]; finalSeat: SeatId }>;
    fallbackTurns: number;
  };
}

export interface PostBo5CoachDebrief {
  side: Side;
  squadName: string;
  coachModel: string;
  bo5: number;
  accountabilityAudit?: string;
  teamDiagnosis: string;
  voiceRoomAudit: string;
  seatDirectives: Partial<Record<SeatId, string>>;
  nextMemory: CoachMemory;
  latencyMs: number;
  costUsd: number;
  fallbackUsed: boolean;
}

export interface SeatCodeReviewBug {
  category?: 'strategy' | 'control' | 'program' | 'unclassified';
  file: string;
  lines: string;
  severity: 'P0' | 'P1';
  symptom: string;
  rootCause: string;
  exactFixSteps: string;
}

export interface SeatCodeReview {
  seatId: SeatId;
  side: Side;
  squadName: string;
  coachModel: string;
  bo5: number;
  reviewedFiles: string[];
  bugs: SeatCodeReviewBug[];
  keepWorking: string;
  codeReviewDirective: string;
  latencyMs: number;
  costUsd: number;
  fallbackUsed: boolean;
}

const VALID_PETS = new Set<string>(JUNGLE_PET_IDS);
const SUMMONER_SPELL_LIST = SummonerSpellSchema.options;
const VALID_SPELLS = new Set<string>(SUMMONER_SPELL_LIST);
const VALID_ROLES = new Set<string>(LANE_ROLES);

class InvalidWarRoomReply extends Error {}

export function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const escapeRawControlCharsInStrings = (input: string): string => {
    let out = '';
    let inStr = false;
    let esc = false;
    for (let i = 0; i < input.length; i++) {
      const ch = input[i]!;
      if (inStr) {
        if (esc) {
          out += ch;
          esc = false;
        } else if (ch === '\\') {
          out += ch;
          esc = true;
        } else if (ch === '"') {
          out += ch;
          inStr = false;
        } else if (ch === '\n') {
          out += '\\n';
        } else if (ch === '\r') {
          out += '\\r';
        } else if (ch === '\t') {
          out += '\\t';
        } else {
          out += ch;
        }
      } else {
        if (ch === '"') inStr = true;
        out += ch;
      }
    }
    return out;
  };
  const repairUnescapedInnerQuotes = (input: string): string => {
    let out = '';
    let inStr = false;
    let esc = false;
    for (let i = 0; i < input.length; i++) {
      const ch = input[i]!;
      if (inStr) {
        if (esc) {
          out += ch;
          esc = false;
        } else if (ch === '\\') {
          out += ch;
          esc = true;
        } else if (ch === '"') {
          let j = i + 1;
          while (j < input.length && (input[j] === ' ' || input[j] === '\t' || input[j] === '\r' || input[j] === '\n')) j++;
          const nextCh = j < input.length ? input[j] : '';
          if (nextCh === '' || nextCh === ',' || nextCh === '}' || nextCh === ']' || nextCh === ':') {
            out += '"';
            inStr = false;
          } else {
            out += '\\"';
          }
        } else {
          out += ch;
        }
      } else {
        if (ch === '"') inStr = true;
        out += ch;
      }
    }
    return out;
  };
  const tryParse = (s: string): Record<string, unknown> | undefined => {
    const c1 = escapeRawControlCharsInStrings(s);
    const c2 = escapeRawControlCharsInStrings(repairUnescapedInnerQuotes(s));
    for (const candidate of [s, c1, c2]) {
      try {
        const v = JSON.parse(candidate);
        if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
      } catch {
        /* continue */
      }
    }
    return undefined;
  };
  const direct = tryParse(trimmed);
  if (direct) return direct;
  const fencedGreedy = /```(?:json)?\s*([\s\S]*)```/i.exec(trimmed);
  if (fencedGreedy?.[1]) {
    const parsed = tryParse(fencedGreedy[1].trim());
    if (parsed) return parsed;
  }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) {
    const parsed = tryParse(fenced[1].trim());
    if (parsed) return parsed;
  }
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) {
    const parsed = tryParse(trimmed.slice(first, last + 1));
    if (parsed) return parsed;
  }
  // Scan all balanced { ... } slices from longest to shortest
  const candidates: string[] = [];
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] !== '{') continue;
    for (let j = trimmed.length - 1; j > i; j--) {
      if (trimmed[j] === '}') {
        candidates.push(trimmed.slice(i, j + 1));
        if (candidates.length >= 12) break;
      }
    }
    if (candidates.length >= 12) break;
  }
  candidates.sort((a, b) => b.length - a.length);
  for (const slice of candidates) {
    const parsed = tryParse(slice);
    if (parsed && Object.keys(parsed).length > 0) return parsed;
  }
  throw new InvalidWarRoomReply('Could not parse JSON object from war-room reply: ' + trimmed.slice(0, 140));
}

const HYPER_SCALE_SLUGS = new Set([
  'jinx', 'vayne', 'kog_maw', 'zeri', 'smolder', 'twitch', 'sivir', 'kai_sa', 'senna', 'yunara', 'tristana',
  'kayle', 'kassadin', 'aurelion_sol', 'veigar', 'viktor', 'azir', 'cassiopeia', 'vladimir', 'ryze',
  'gwen', 'jax', 'master_yi', 'yone', 'yasuo', 'gangplank', 'sona',
]);

const SPLIT_PUSH_SLUGS = new Set([
  'fiora', 'jax', 'camille', 'gwen', 'trundle', 'yorick', 'tryndamere', 'irelia', 'riven',
  'aatrox', 'darius', 'renekton', 'nasus', 'sion', 'yone', 'yasuo', 'shen', 'gnar',
]);

const SUSTAIN_HEAL_SLUGS = new Set([
  'aatrox', 'warwick', 'dr_mundo', 'soraka', 'vladimir', 'swain', 'briar',
  'zac', 'illaoi', 'darius', 'gwen', 'kayn', 'olaf', 'fiora', 'nami', 'milio',
]);

interface ChampionTacticalProfile {
  roles: LaneRole[];
  isFlex: boolean;
  dmg: 'AD' | 'AP' | 'MIX';
  rng: number;
  hp1: number;
  hp18: number;
  ar18: number;
  ultTag: string;
  ultCd1: number;
  isFrontline: boolean;
  hasTrueDmg: boolean;
  hasPctHp: boolean;
  hasEngage: boolean;
  hasPeel: boolean;
  hasAntiDash: boolean;
  hasWaveclear: boolean;
  isHyperScale: boolean;
  isSplit: boolean;
  hasHighSustain: boolean;
  hasHardCc: boolean;
  tags: string[];
}

function championRolesAndTags(spec: LolChampionSpec): ChampionTacticalProfile {
  const scored = LANE_ROLES.map((r) => ({ role: r, score: lolLaneAffinity(spec.slug, r) ?? 0 }))
    .filter((x) => x.score >= 55)
    .sort((a, b) => b.score - a.score);
  const flexExtra = LOL_FLEX_ROLES[spec.slug] ?? [];
  const pocketExtra = LOL_POCKET_ROLES[spec.slug] ?? [];
  const roleSet = new Set<LaneRole>(scored.slice(0, 3).map((x) => x.role));
  for (const r of flexExtra) roleSet.add(r);
  if (roleSet.size === 0) {
    const fallback: Record<LolChampionSpec['class'], LaneRole> = {
      Fighter: 'top',
      Tank: 'top',
      Assassin: 'mid',
      Mage: 'mid',
      Marksman: 'bot',
      Support: 'support',
    };
    roleSet.add(fallback[spec.class]);
  }
  const roles = [...roleSet];
  const isFlex = roles.length >= 2 && (flexExtra.length > 0 || scored.filter((x) => x.score >= 70).length >= 2 || pocketExtra.length > 0);

  let phys = 0;
  let mag = 0;
  let hasTrueDmg = false;
  let hasPctHp = false;
  let hasGrounding = false;
  let aoeWaveHits = 0;
  const tagSet = new Set<string>();

  const inspectDamage = (d: NonNullable<Extract<LolChampionSpec['kit']['Q']['primitives'][number], { damage?: unknown }>['damage']> | undefined) => {
    if (!d) return;
    if (d.type === 'physical') phys++;
    else if (d.type === 'magic') mag++;
    else if (d.type === 'true') hasTrueDmg = true;
    if (
      (d.maxHealthBps ?? 0) > 0 ||
      (d.missingHealthDamageBps ?? 0) > 0 ||
      (d.targetCurrentHealthBps ?? 0) > 0 ||
      Boolean(d.targetMaxHealthBpsByRank?.some((v) => v > 0)) ||
      Boolean(d.targetMissingHealthBpsByRank?.some((v) => v > 0)) ||
      Boolean(d.targetCurrentHealthBpsByRank?.some((v) => v > 0))
    ) {
      hasPctHp = true;
    }
  };

  const inspectPrimitive = (p: LolChampionSpec['kit']['Q']['primitives'][number]) => {
    const dmgSpecs = [
      'damage' in p ? p.damage : undefined,
      'secondaryDamage' in p ? p.secondaryDamage : undefined,
      p.id === 'P14' ? p.openingDamage : undefined,
      p.id === 'P16' && p.effect.kind === 'beam' ? p.effect.damage : undefined,
      p.id === 'P18' ? p.onHitDamage : undefined,
      p.id === 'P22' && p.effect.kind === 'damage' ? p.effect.damage : undefined,
      p.id === 'P23' && p.followup.kind !== 'swap' ? p.followup.damage : undefined,
      p.id === 'P25' ? p.wallDamage : undefined,
      p.id === 'P29' ? p.onHitDamage : undefined,
      ...(p.id === 'P24' ? p.stages.map((st) => st.damage) : []),
    ];
    for (const d of dmgSpecs) inspectDamage(d);
    if (p.kind === 'EXECUTE_RESET' && p.missingHealthDamageBps > 0) hasPctHp = true;
    if (p.kind === 'ZONE_CONTROL_FIELD' && p.grounding) hasGrounding = true;
    if (
      (p.kind === 'LINEAR_PIERCING_SHOT' && !p.heroesOnly && p.range >= 600) ||
      (p.kind === 'DELAYED_CIRCLE_BLAST' && p.radius >= 200) ||
      (p.kind === 'ZONE_CONTROL_FIELD' && p.radius >= 220) ||
      (p.kind === 'CONE_SWEEP_CC' && p.range >= 550)
    ) {
      aoeWaveHits++;
    }
    if ('control' in p && p.control) {
      if (p.control.kind === 'suppress') tagSet.add('suppress');
      else if (p.control.kind === 'polymorph') tagSet.add('poly');
      else if (p.control.kind === 'taunt') tagSet.add('taunt');
      else if (p.control.kind !== 'slow' && p.control.kind !== 'blind') tagSet.add('cc');
    }
    if (p.kind === 'DELAYED_CIRCLE_BLAST' && p.knockupTicks > 0) tagSet.add('cc');
    if (
      p.kind === 'DASH_STRIKE' ||
      p.kind === 'KITE_VAULT_BACK' ||
      p.kind === 'AIRBORNE_BLINK_SUSPEND' ||
      p.kind === 'STEALTH_AMBUSH'
    ) {
      tagSet.add('mob');
    }
    if (p.kind === 'HOOK_DISPLACE' || p.kind === 'UNSTOPPABLE_CHARGE_KNOCKUP' || p.kind === 'PULL_TO_CENTER') {
      tagSet.add('engage');
      tagSet.add('cc');
    }
    if (p.kind === 'ALLY_HEAL_SHIELD' || p.kind === 'PROJECTILE_SHIELD_WALL') tagSet.add('peel');
    if (p.kind === 'TETHER_LOCK') tagSet.add(p.controlKind === 'suppress' ? 'suppress' : 'cc');
    if (p.kind === 'GLOBAL_OR_SEMI_GLOBAL_ULT') tagSet.add('global');
  };

  if (spec.kit.passive.effect.kind === 'damage') inspectDamage(spec.kit.passive.effect.damage);
  else if (spec.kit.passive.effect.kind === 'primitive') inspectPrimitive(spec.kit.passive.effect.primitive);
  for (const slot of ['Q', 'W', 'E', 'R'] as const) {
    for (const p of spec.kit[slot].primitives) inspectPrimitive(p);
  }

  const mechNote = CHAMPION_SDK_MECHANICS[spec.slug] ?? '';
  if (/真伤|真实伤害/.test(mechNote)) hasTrueDmg = true;
  if (/最大生命|已损生命|百分比/.test(mechNote)) hasPctHp = true;
  const hasShieldBreak = /破盾|摧毁护盾/.test(mechNote) || spec.slug === 'renekton' || spec.slug === 'blitzcrank' || spec.slug === 'rell';
  const hasRevive = /复活|重生/.test(mechNote) || spec.slug === 'anivia' || spec.slug === 'zac' || spec.slug === 'zilean';

  const rng = spec.baseStats.attackRange;
  const hp1 = spec.baseStats.health;
  const hpPerLv = spec.growthPerLevelCenti ? spec.growthPerLevelCenti.health / 100 : spec.growthPerLevel.health;
  const arPerLv = spec.growthPerLevelCenti ? spec.growthPerLevelCenti.armor / 100 : spec.growthPerLevel.armor;
  const hp18 = Math.round(hp1 + 17 * hpPerLv);
  const ar18 = Math.round(spec.baseStats.armor + 17 * arPerLv);
  const rRanks = spec.kit.R.cooldownTicksByRank;
  const ultCd1 = Math.round((rRanks[0] ?? 2000) / 20);
  const ultCdMax = Math.round((rRanks[rRanks.length - 1] ?? rRanks[0] ?? 1600) / 20);
  const ultTag = spec.kit.R.passiveOnly || ultCd1 <= 12 ? '形态R' : `R${ultCd1}-${ultCdMax}s`;

  const isFrontline = spec.class === 'Tank' || (spec.class === 'Fighter' && rng <= 250 && hp18 >= 2380);
  const hasAntiDash = hasGrounding || tagSet.has('poly') || tagSet.has('suppress');
  const hasWaveclear = (rng >= 450 || spec.class === 'Mage') && (aoeWaveHits >= 1 || spec.class === 'Mage');
  const isHyperScale = spec.powerSpike === 'late' || HYPER_SCALE_SLUGS.has(spec.slug);
  const isSplit = SPLIT_PUSH_SLUGS.has(spec.slug);
  const hasHighSustain = SUSTAIN_HEAL_SLUGS.has(spec.slug);

  if (spec.class === 'Tank') tagSet.add('tank');
  else if (isFrontline) tagSet.add('bruiser');
  if (spec.class === 'Assassin') tagSet.add('assn');
  if (hasTrueDmg) tagSet.add('trueDmg');
  if (hasPctHp) tagSet.add('pctHp');
  if (hasAntiDash) tagSet.add('antiDash');
  if (hasWaveclear) tagSet.add('wave');
  if (isHyperScale) tagSet.add('hyper');
  if (isSplit) tagSet.add('split');
  if (hasShieldBreak) tagSet.add('breakShield');
  if (hasRevive) tagSet.add('revive');

  const hasEngage = tagSet.has('engage') || tagSet.has('taunt') || tagSet.has('suppress') || (spec.class === 'Tank' && tagSet.has('cc'));
  const hasPeel = tagSet.has('peel') || hasAntiDash;
  const hasHardCc = tagSet.has('cc') || tagSet.has('engage') || tagSet.has('suppress') || tagSet.has('taunt') || tagSet.has('poly');
  const dmg: 'AD' | 'AP' | 'MIX' =
    spec.class === 'Marksman'
      ? mag >= 2
        ? 'MIX'
        : 'AD'
      : spec.class === 'Mage'
        ? phys >= 2
          ? 'MIX'
          : 'AP'
        : mag > 0 && phys > 0
          ? 'MIX'
          : mag > 0
            ? 'AP'
            : 'AD';

  return {
    roles,
    isFlex,
    dmg,
    rng,
    hp1,
    hp18,
    ar18,
    ultTag,
    ultCd1,
    isFrontline,
    hasTrueDmg,
    hasPctHp,
    hasEngage,
    hasPeel,
    hasAntiDash,
    hasWaveclear,
    isHyperScale,
    isSplit,
    hasHighSustain,
    hasHardCc,
    tags: [...tagSet].slice(0, 6),
  };
}

export function buildCompactChampionIndex(catalog: readonly LolChampionSpec[]): string {
  const lines: string[] = [];
  for (const h of catalog) {
    const info = championRolesAndTags(h);
    const flexMark = info.isFlex ? '*' : '';
    lines.push(
      `${h.slug}:${info.roles.join('/')}${flexMark}|${info.dmg}|${h.powerSpike}|RNG${info.rng}|HP${info.hp1}-${info.hp18}/AR${info.ar18}|${info.ultTag}${info.tags.length ? '|' + info.tags.join(',') : ''}`,
    );
  }
  return lines.join('\n');
}

interface LineupDiagnosticSummary {
  count: number;
  ad: number;
  ap: number;
  mix: number;
  early: number;
  mid: number;
  late: number;
  frontline: number;
  tanks: number;
  engage: number;
  peel: number;
  antiDash: number;
  waveclear: number;
  shred: number;
  hyper: number;
  split: number;
  divers: number;
  highSustain: number;
  maxRng: number;
  avgHp18: number;
  avgAr18: number;
  brief: string;
}

function summarizeLineupProfile(slugs: readonly string[], catalog: readonly LolChampionSpec[]): LineupDiagnosticSummary {
  const bySlug = new Map(catalog.map((h) => [h.slug, h]));
  let ad = 0;
  let ap = 0;
  let mix = 0;
  let early = 0;
  let mid = 0;
  let late = 0;
  let frontline = 0;
  let tanks = 0;
  let engage = 0;
  let peel = 0;
  let antiDash = 0;
  let waveclear = 0;
  let shred = 0;
  let hyper = 0;
  let split = 0;
  let divers = 0;
  let highSustain = 0;
  let maxRng = 0;
  let sumHp18 = 0;
  let sumAr18 = 0;
  let count = 0;

  for (const slug of slugs) {
    const sp = bySlug.get(slug);
    if (!sp) continue;
    count++;
    const p = championRolesAndTags(sp);
    if (p.dmg === 'AD') ad++;
    else if (p.dmg === 'AP') ap++;
    else mix++;
    if (sp.powerSpike === 'early') early++;
    else if (sp.powerSpike === 'late') late++;
    else mid++;
    if (p.isFrontline) frontline++;
    if (sp.class === 'Tank' || p.hp18 >= 2500) tanks++;
    if (p.hasEngage) engage++;
    if (p.hasPeel) peel++;
    if (p.hasAntiDash) antiDash++;
    if (p.hasWaveclear) waveclear++;
    if (p.hasTrueDmg || p.hasPctHp) shred++;
    if (p.isHyperScale) hyper++;
    if (p.isSplit) split++;
    if (sp.class === 'Assassin' || (p.tags.includes('mob') && !p.hasPeel && p.rng <= 250)) divers++;
    if (p.hasHighSustain) highSustain++;
    if (p.rng > maxRng) maxRng = p.rng;
    sumHp18 += p.hp18;
    sumAr18 += p.ar18;
  }

  const avgHp18 = count > 0 ? Math.round(sumHp18 / count) : 0;
  const avgAr18 = count > 0 ? Math.round(sumAr18 / count) : 0;
  const brief =
    count === 0
      ? '尚未选人'
      : `伤害(AD${ad}/AP${ap}/混${mix}) | 曲线(前${early}/中${mid}/后${late},大核${hyper}) | 身板射程(前排${frontline},均HP18=${avgHp18}/AR18=${avgAr18},最长射程RNG=${maxRng}) | 功能(开团${engage}/反突保排${peel}|${antiDash}/清线${waveclear}/真伤百分比削坦${shred}/单带${split})`;

  return {
    count,
    ad,
    ap,
    mix,
    early,
    mid,
    late,
    frontline,
    tanks,
    engage,
    peel,
    antiDash,
    waveclear,
    shred,
    hyper,
    split,
    divers,
    highSustain,
    maxRng,
    avgHp18,
    avgAr18,
    brief,
  };
}

function isRoleCompatibleForDossier(slug: string, role: LaneRole): boolean {
  const aff = lolLaneAffinity(slug, role) ?? 0;
  return aff >= 55 || (LOL_FLEX_ROLES[slug] ?? []).includes(role) || (LOL_POCKET_ROLES[slug] ?? []).includes(role);
}

function cleanRoleSpecialists(d: SeatDraftDossier): string[] {
  const badSet = new Set((d.struggledChampions ?? []).map((c) => c.championId));
  return d.specialists.filter((s) => isRoleCompatibleForDossier(s, d.role) && !badSet.has(s));
}

function formatDraftRanking(label: string, rows: ReturnType<typeof rankSynergyPartnersForDraft>): string {
  if (!rows.length) return '';
  return `[${label}] ${rows.map(r =>
    `${r.championId}(${r.role}, ${r.score}) ${r.labelZh} [${r.mechanisms.join(',')}] ${r.executionLogicZh}`,
  ).join(' ｜ ')}`;
}

const COACH_DRAFT_DOCTRINE = [
  '【双边主教练六维执教总纲：专精红黑榜 × 五维阵容结构 × 真实引擎数值 × 前中后期曲线 × 技能原语协同与体系克制 × 战术板咬合】',
  '1. **维度一：专精红黑榜与反逆康特（该选什么 vs 绝不该选什么）**：优先选用队员档案 `✅高胜率红榜`、去杂后的本路专精与球探 `版本 T0 高胜率答案榜`；凡列在队员 `🚫连败黑榜` 或球探低胜率陷阱榜的英雄，**哪怕曾是旧专精或队员请愿想玩，主教练也必须引用真实败绩果断驳回**（全 166 英雄均配备完整 S16 新版职业模板与被动钩子，高胜率体系强点远优于退化旧专精！）。严禁逆康特硬撞（紧盯球探 `高频对位克制实证`，如对手亮 `renekton` 时绝不盲拿 `malphite` 坐牢）。',
  '2. **维度二：五维阵容结构闭环（缺一不可）**：最终 5 人阵容必须同时满足 ① **前排承伤度**（至少 `1–2` 名 `tank/bruiser` 前排用于探视野与扛住 `955` 码大龙普攻+双抗腐蚀，严禁 `0` 前排全脆皮）；② **先手开团 + 反手保排/反突进**（至少 `1` 稳定硬控 `engage/cc`，若对手 `>=2` 突进刺客则必配 `peel/antiDash` 缚地打断）；③ **远程清线与点塔射程**（至少 `1` 高效 `wave` 远程清线守高地，且双C最高射程 `maxRNG >= 550` 保障安全点塔，严禁全短手摸不到塔）；④ **AD/AP 混合伤害**（严禁 `0 AP` 纯菜刀送对手叠甲无敌，也严禁 `4 AP` 送对手叠魔抗）。',
  '3. **维度三：英雄真实数值与削坦/破盾乘区**：选人时核查英雄索引真实数值 `RNG射程 | HP1-18/AR18 | R冷却 | 乘区标签`：① 下路/中单注意射程压制差（如 `RNG650` 女警压短手、`RNG550+` 安全攻城）与大招冷却窗（短 CD 大招打连续抓单，长 CD 团控大招卡史诗资源刷新打一波）；② **削坦硬铁律**：一旦对手已选 **`>=2` 名坦克/重装高血量前排（`HP18 >= 2450`）**，我方双C或上野 **必须至少配置 `1` 个 `trueDmg`（真伤）或 `pctHp`（百分比生命伤害）削坦核心**，否则 20 分钟后打不动前排必败！对手多护盾则优先考虑 `breakShield` 或 `anti_shield`。',
  '4. **维度四：前/中/后期发力曲线与 S16 资源时间轴咬合**：S16 峡谷 `6:00` 刷首龙、`8:00` 仅刷唯一一波 3 只虚空巢虫（`14:45` 退场）、`20:00` 刷大龙——① **严禁三路全选 `late` 后期发育核（`late >= 3` 且 `early = 0`）**，否则 14 分钟前丢光线权、巢虫与双小龙直接崩盘；若选 `1–2` 名 `late/hyper` 大核，必须配 **`early/mid` 强势打野与线权中辅**护航前 14 分钟！② **严禁纯前期无后期兜底**（若前 3 手偏 `early` 进攻，后两手必须补足持续 DPS 大核或强推进点塔核心防 25m 后伤害断档）。③ 第二轮 `4/5 Ban` 必须根据对手前 3 手暴露的阵容缺口与未完成组合精准卡脖子。',
  '5. 维度五：结合已亮技能原语、可用分路与敌方机制，比较候选搭档、反制和拆组合的实际触发条件。',
  '6. **维度六：终盘 `CoachPlaybook` 战术板与体系/曲线强咬合**：10 英雄亮齐后，`objectiveFocus`、`teamfightStyle`、`strongSide/weakSide`、`laningPosture` 与 `recommendedCounterStat` 必须严格贴合我方成型的职业体系与双方 5v5 曲线数值对比。',
].join('\n');

function formatChampDominanceTag(c: ChampionDominanceEntry): string {
  const bits: string[] = [`${c.wins}W/${c.games}G`];
  if (c.avgCsDiff10 !== undefined) bits.push(`10m刀差${c.avgCsDiff10 >= 0 ? '+' : ''}${c.avgCsDiff10.toFixed(1)}`);
  if (c.avgTradeNetHp !== undefined) bits.push(`换血${c.avgTradeNetHp >= 0 ? '+' : ''}${Math.round(c.avgTradeNetHp)}`);
  if (c.counterGames && c.counterGames > 0) bits.push(`后手${c.counterWins ?? 0}/${c.counterGames}`);
  else if (c.kda !== undefined && c.avgCsDiff10 === undefined) bits.push(`KDA ${c.kda}`);
  return `${c.championId}:${bits.join('|')}`;
}

export function summarizeDossier(dossiers: readonly SeatDraftDossier[], options: { includePrivate?: boolean } = {}): string {
  const includePrivate = Boolean(options.includePrivate);
  return dossiers
    .map((d) => {
      const badSet = new Set((d.struggledChampions ?? []).map((c) => c.championId));
      const trapSet = new Set((d.falseComfortTraps ?? []).map((c) => c.championId));
      const specSet = new Set(d.specialists);
      const cleanSpecs = cleanRoleSpecialists(d);
      const specs = cleanSpecs.length ? `🔧本路专精=[${cleanSpecs.slice(0, 12).join(',')}]` : '🔧本路专精=[通用S16全池]';
      const cleanTops = d.topChampions.filter(
        (c) => !badSet.has(c.championId) && !trapSet.has(c.championId) && isRoleCompatibleForDossier(c.championId, d.role),
      );
      const tops = cleanTops.length
        ? `✅真实统治力红榜=[${cleanTops.slice(0, 6).map(formatChampDominanceTag).join(', ')}]`
        : '✅真实统治力红榜=[参考专精与T0榜]';
      const blades = d.counterBlades?.length
        ? ` | 🗡️强压制后手刀(对线猛,忌先手盲亮,宜留康特/强侧)=[${d.counterBlades.slice(0, 4).map(formatChampDominanceTag).join(', ')}]`
        : '';
      const traps = d.falseComfortTraps?.length
        ? ` | ⚠️伪高胜率坐牢陷阱(躺赢刷胜场但对线大劣,禁盲锁抗压)=[${d.falseComfortTraps.slice(0, 3).map(formatChampDominanceTag).join(', ')}]`
        : '';
      const arch = d.archetypeProfiles?.length
        ? ` | 📊流派对线底色=[${d.archetypeProfiles.map((a) => `${a.archetype}(${a.games}G):刀差${a.avgCsDiff10 >= 0 ? '+' : ''}${a.avgCsDiff10.toFixed(1)}/换血${a.avgTradeNetHp >= 0 ? '+' : ''}${Math.round(a.avgTradeNetHp)}/${Math.round((100 * a.wins) / Math.max(1, a.games))}%WR`).join(' ; ')}]`
        : '';
      const bad = d.struggledChampions?.length
        ? ` | 🚫连败黑榜(慎选/禁盲拿)=[${d.struggledChampions.slice(0, 5).map((c) => `${c.championId}:${c.wins}W/${c.games}G`).join(',')}]`
        : '';
      const unspecializedPool = includePrivate
        ? [
            ...cleanTops.map((c) => c.championId),
            ...(d.counterBlades ?? []).map((c) => c.championId),
            ...(d.struggledChampions ?? []).map((c) => c.championId),
          ].filter((slug, idx, arr) => arr.indexOf(slug) === idx && !specSet.has(slug))
        : [];
      const specGap =
        includePrivate && unspecializedPool.length
          ? ` | 🧩本队无专精热选(裸通用模版)=[${unspecializedPool.slice(0, 6).join(',')}]`
          : '';
      const recent = d.recentNote ? ` | ${d.recentNote}` : '';
      const codeProf = includePrivate && d.privateCodeProfile ? ` | 🧬代码性格(仅本队可见): ${d.privateCodeProfile}` : '';
      const priv = includePrivate && d.privateScrimNote ? ` | [队内试阵] ${d.privateScrimNote}` : '';
      return `${d.seatId}(${d.role},${d.displayName}): ${tops} | ${specs}${blades}${traps}${arch}${bad}${specGap}${recent}${codeProf}${priv}`;
    })
    .join('\n');
}

export function summarizeMemory(mem: CoachMemory | undefined, sideDossiers?: readonly SeatDraftDossier[]): string {
  if (
    !mem ||
    (!mem.mustBanOpponents.length &&
      !mem.trustedComps.length &&
      !mem.teamWeaknesses.length &&
      !Object.keys(mem.playerTrustNotes).length &&
      !mem.seriesNotes.length &&
      !mem.coachStrategyMd?.trim())
  ) {
    return '(暂无历史教练备忘录)';
  }
  const parts: string[] = [];
  if (mem.mustBanOpponents.length) parts.push(`必防对手绝活: ${mem.mustBanOpponents.slice(0, 8).join(', ')}`);
  if (mem.trustedComps.length) parts.push(`高胜率体系/摇摆: ${mem.trustedComps.slice(0, 6).join('; ')}`);
  if (mem.teamWeaknesses.length) parts.push(`队内待修短板: ${mem.teamWeaknesses.slice(0, 5).join('; ')}`);
  const notes = Object.entries(mem.playerTrustNotes)
    .filter(([, v]) => Boolean(v))
    .map(([s, v]) => {
      if (sideDossiers?.length && SEAT_IDS.includes(s as SeatId)) {
        const mapped = sideDossiers.find((d) => d.role === roleOf(s as SeatId));
        if (mapped) {
          const label = mapped.displayName.includes(mapped.seatId)
            ? mapped.displayName
            : `${mapped.seatId}(${mapped.displayName})`;
          return `${label}:${v}`;
        }
      }
      return `${s}:${v}`;
    });
  if (notes.length) parts.push(`队员信任笔记: ${notes.join(' | ')}`);
  if (mem.seriesNotes.length) parts.push(`本BO5连场笔记: ${mem.seriesNotes.slice(-4).join(' | ')}`);
  if (mem.coachSelfCritique?.trim()) parts.push(`主教练上轮自我复盘: ${mem.coachSelfCritique.trim().slice(0, 420)}`);
  if (mem.coachStrategyMd?.trim()) {
    parts.push(`[己方主教练自进化执教策略纲领 coach_strategy.md（仅本队可见）]\n${mem.coachStrategyMd.trim().slice(0, 3200)}`);
  }
  return parts.join('\n');
}

function formatSelectionsBoard(selections: readonly DraftSelection[]): string {
  const bBans = selections.filter((s) => s.side === 'blue' && s.action === 'ban').map((s) => s.championId);
  const rBans = selections.filter((s) => s.side === 'red' && s.action === 'ban').map((s) => s.championId);
  const bPicks = selections.filter((s) => s.side === 'blue' && s.action === 'pick').map((s) => s.championId);
  const rPicks = selections.filter((s) => s.side === 'red' && s.action === 'pick').map((s) => s.championId);
  return (
    `蓝方Ban:[${bBans.join(',')}] 红方Ban:[${rBans.join(',')}]\n` +
    `蓝方Pick:[${bPicks.join(',')}] 红方Pick:[${rPicks.join(',')}]`
  );
}

const S16_PIT_BRIEF = 'Patch 26.1 含炼狱/山脉/海洋/云霄/海克斯科技/炼金科技 6 种元素龙（第 2 条小龙转化峡谷地形：海克斯力场 +12% 移速/+12 技能急速、炼金区 +10% 韧性/+10% 治疗护盾强度；同队 4 条小龙获龙魂，其中海克斯龙魂普攻/技能附带链式真伤与高额减速、炼金龙魂半血以下 +13% 伤害并 -13% 非真伤承伤）。8:00 只刷一波虚空巢虫（voidgrub-1、voidgrub-2、voidgrub-3），各有独立生命值与仇恨，可分别抢夺。每只加 1 层，上限 3 层，每层让每名攻击者对同一座塔的普攻每 2 秒额外造成 8 点真伤。同伴阵亡时，存活巢虫回复 25% 已损生命值加 12% 最大生命值。14:45 退场，战斗中延至 14:55。先锋 15:00 出生，大龙 20:00 出生，随英雄平均等级在 Lv11–18 动态成长。大龙普攻范围 955 码，丢失目标 3 秒后每秒回复 8% 最大生命值。贪婪腐蚀逐秒削减双抗，男爵凝视使最近普攻目标对它的物理和魔法伤害减半。';

function rolePersonaHint(role: LaneRole): string {
  switch (role) {
    case 'top':
      return '你是上单选手：看重对位康特权、单带/前排团战价值、防越塔和自身专精池；如果想要后手康特或想要某个摇摆英雄走上路，可以明确主张。';
    case 'jungle':
      return `你是打野选手，结合线权与前期小龙刷新规划控野和抓人。${S16_PIT_BRIEF}`;
    case 'mid':
      return '你是中单选手：关注中路线权、游走支援、全队 AP/AD 伤害平衡（防止全菜刀队被叠甲）以及上中/中辅摇摆英雄的战术迷惑性。';
    case 'bot':
      return '你是下路射手（ADC）：高度重视 2v2 对线强度、团战输出环境与保排能力；如果对面强开/刺客凶猛，敢于向辅助和打野提出保排或帮下诉求。';
    case 'support':
      return '你是辅助选手：平衡开团先手、反手保排、与 AD 的 2v2 组合协同、以及河道/大小龙坑视野压制，也擅长使用法辅/软硬辅摇摆英雄。';
  }
}

function parseRoles(raw: unknown, fallback: LaneRole[]): LaneRole[] {
  if (!Array.isArray(raw)) return fallback;
  const out = raw.filter((r): r is LaneRole => typeof r === 'string' && VALID_ROLES.has(r));
  return out.length ? [...new Set(out)] : fallback;
}

function resolveCandidateSlug(raw: unknown, available: readonly LolChampionSpec[]): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const norm = raw.trim().toLowerCase().replace(/[\s'-]+/g, '_');
  const exact = available.find((h) => h.slug === norm);
  if (exact) return exact.slug;
  const loose = available.find(
    (h) => h.slug.replace(/_/g, '') === norm.replace(/_/g, '') || h.name.toLowerCase() === raw.trim().toLowerCase(),
  );
  return loose?.slug;
}

// ---------- OpenAI-Compatible Multi-Turn HTTP War-Room Client ----------

export interface HttpWarRoomClientOptions {
  /** Binding keyed by 'coach:blue' | 'coach:red' | SeatId (or defaultBinding). */
  bindings: Partial<Record<string, ModelBinding>>;
  defaultBinding?: ModelBinding;
  fetch?: typeof fetch;
  /** Large safety ceiling (default 64000) to prevent gateways like Anthropic proxies from injecting a tiny 4096 default while never truncating long reasoning. */
  maxTokens?: number;
  timeoutMs?: number;
  firstEventTimeoutMs?: number;
  idleTimeoutMs?: number;
  onCall?: (record: WarRoomCallRecord) => void;
}

export function createHttpWarRoomClient(options: HttpWarRoomClientOptions): WarRoomChatClient {
  const fetchFn = options.fetch ?? fetch;
  return {
    async complete({
      slot,
      side,
      speaker,
      operation,
      messages,
      reasoningEffort,
      firstEventTimeoutMs: reqFirstEventMs,
      streamIdleTimeoutMs: reqStreamIdleMs,
      totalTimeoutMs: reqTotalMs,
    }) {
      if (!options.fetch) assertLiveModelCallsAllowed('war-room model API');
      const primary = options.bindings[slot] ?? options.defaultBinding;
      if (!primary) throw new Error(`No war-room model binding configured for slot "${slot}"`);
      const candidates = [primary, ...(primary.fallbacks ?? [])];
      let lastErr: unknown;

      const isPlayerTurn =
        operation === 'bp_wish' || operation === 'bp_discuss' || operation === 'bp_clash' || operation === 'bp_loadout_confirm';

      for (let ci = 0; ci < candidates.length; ci++) {
        const cfg = candidates[ci]!;
        const key = process.env[cfg.apiKeyEnv];
        if (!key) {
          lastErr = new Error(`Missing API key env ${cfg.apiKeyEnv} for ${slot}`);
          continue;
        }
        const endpoint = new URL(cfg.baseUrl);
        const base = endpoint.pathname.replace(/\/$/, '');
        endpoint.pathname = base + '/chat/completions';

        const headers = new Headers(cfg.headers);
        headers.set('Content-Type', 'application/json');
        headers.set('Authorization', 'Bearer ' + key);

        let useJsonFormat = cfg.useJsonObjectFormat !== false;
        let includeStreamUsage = cfg.stream !== false;
        let maxTokens: number | undefined = options.maxTokens ?? 64_000;
        const useStream = cfg.stream !== false;
        const isAnthropic = /claude|anthropic/i.test(cfg.model);
        const pinnedHighReasoning = cfg.reasoningEffort === 'max' || cfg.reasoningEffort === 'xhigh';
        // Never force reasoning_effort onto Anthropic/Claude routes; preserve pinned max reasoning on DeepSeek R2 routes.
        let effort: ReasoningEffort | undefined = isAnthropic
          ? undefined
          : pinnedHighReasoning
            ? cfg.reasoningEffort
            : (reasoningEffort ?? cfg.reasoningEffort ?? 'low');
        const isHeaderBuffered =
          isAnthropic ||
          pinnedHighReasoning ||
          endpoint.hostname.toLowerCase().includes('generativelanguage.googleapis.com') ||
          cfg.model.startsWith('cursor/');
        const defaultFirstEventMs = isPlayerTurn
          ? isHeaderBuffered
            ? 30_000
            : 18_000
          : isHeaderBuffered
            ? 60_000
            : 35_000;
        const firstEventMs = reqFirstEventMs ?? options.firstEventTimeoutMs ?? defaultFirstEventMs;
        const streamIdleMs = reqStreamIdleMs ?? options.idleTimeoutMs ?? 15_000;
        const totalTimeoutMs =
          reqTotalMs ?? Math.min(cfg.timeoutMs ?? (isPlayerTurn ? 60_000 : 120_000), options.timeoutMs ?? 120_000);
        const maxAttempts = isPlayerTurn ? 2 : 3;
        if (useStream) headers.set('Accept', 'text/event-stream');

        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          const startedAt = Date.now();
          const abort = new AbortController();
          let abortReason: string | undefined;
          let gotFirstEvent = false;
          const totalTimer = setTimeout(() => {
            abortReason = `War-room total timeout ${totalTimeoutMs}ms`;
            abort.abort();
          }, totalTimeoutMs);
          let firstEventTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
            if (!gotFirstEvent) {
              abortReason = `War-room first-event timeout ${firstEventMs}ms`;
              abort.abort();
            }
          }, firstEventMs);
          const clearFirstEventTimer = () => {
            gotFirstEvent = true;
            if (firstEventTimer) {
              clearTimeout(firstEventTimer);
              firstEventTimer = undefined;
            }
            // Once SSE tokens are actively streaming, never cut off long reasoning chains via a fixed wall-clock timer;
            // per-chunk streamIdleMs handles stalled connections.
            if (useStream) {
              clearTimeout(totalTimer);
            }
          };
          try {
            const body: Record<string, unknown> = {
              model: cfg.model,
              messages: messages.map((m) => ({ role: m.role, content: m.content })),
              ...(maxTokens !== undefined && { max_tokens: maxTokens }),
              ...(useStream && { stream: true }),
              ...(useStream && includeStreamUsage && { stream_options: { include_usage: true } }),
              ...(useJsonFormat && { response_format: { type: 'json_object' } }),
              ...(effort && { reasoning_effort: effort }),
              ...(!isAnthropic && cfg.extraBody),
            };
            const response = await fetchFn(endpoint.toString(), {
              method: 'POST',
              signal: abort.signal,
              redirect: 'error',
              headers,
              body: JSON.stringify(body),
            });
            if (!response.ok) {
              clearFirstEventTimer();
              const errText = (await response.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 220);
              if (response.status === 400 && includeStreamUsage && /stream_options/i.test(errText)) {
                includeStreamUsage = false;
                attempt--;
                continue;
              }
              if (response.status === 400 && maxTokens !== undefined && /max_tokens|max_completion_tokens/i.test(errText)) {
                maxTokens = undefined;
                attempt--;
                continue;
              }
              if (response.status === 400 && useJsonFormat && /response_format|json_object|unsupported/i.test(errText)) {
                useJsonFormat = false;
                attempt--;
                continue;
              }
              if (response.status === 400 && effort && /reasoning_effort|reasoning/i.test(errText)) {
                effort = undefined;
                attempt--;
                continue;
              }
              if (response.status === 408 || response.status === 429 || response.status >= 500) {
                lastErr = new Error(`HTTP ${response.status}: ${errText}`);
                await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
                continue;
              }
              lastErr = new Error(`HTTP ${response.status}: ${errText}`);
              break; // try next fallback candidate
            }

            type Usage = {
              prompt_tokens?: number;
              completion_tokens?: number;
              total_tokens?: number;
              completion_tokens_details?: { reasoning_tokens?: number };
              cost?: number;
            };
            let usage: Usage | undefined;
            let content = '';

            if (useStream && response.headers.get('content-type')?.includes('text/event-stream')) {
              const reader = response.body?.getReader();
              if (reader) {
                const decoder = new TextDecoder();
                let lineBuf = '';
                let lastRealEventAt = Date.now();
                const processLine = (rawLine: string) => {
                  const line = rawLine.trim();
                  if (!line.startsWith('data:')) return;
                  const payload = line.slice(5).trim();
                  if (!payload || payload === '[DONE]') return;
                  try {
                    const chunk = JSON.parse(payload) as {
                      choices?: { delta?: Record<string, unknown>; message?: { content?: unknown } }[];
                      usage?: Usage;
                    };
                    // Only genuine JSON SSE frames (never `: keepalive` comments) reset liveness & clear pre-token timers.
                    lastRealEventAt = Date.now();
                    clearFirstEventTimer();
                    if (chunk.usage) usage = chunk.usage;
                    const piece = chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content;
                    if (typeof piece === 'string') content += piece;
                  } catch {
                    /* ignore non-JSON keepalive */
                  }
                };
                try {
                  while (true) {
                    let idleTimer: ReturnType<typeof setTimeout> | undefined;
                    const budgetMs = gotFirstEvent ? streamIdleMs : firstEventMs;
                    const remainMs = Math.max(500, budgetMs - (Date.now() - lastRealEventAt));
                    const res = await Promise.race([
                      reader.read(),
                      new Promise<never>((_, reject) => {
                        idleTimer = setTimeout(() => {
                          abortReason = gotFirstEvent
                            ? `War-room SSE idle timeout ${streamIdleMs}ms`
                            : `War-room first-event timeout ${firstEventMs}ms`;
                          abort.abort();
                          reject(new Error(abortReason));
                        }, remainMs);
                      }),
                    ]).finally(() => {
                      if (idleTimer) clearTimeout(idleTimer);
                    });
                    if (res.done) break;
                    lineBuf += decoder.decode(res.value, { stream: true });
                    let nl = lineBuf.indexOf('\n');
                    while (nl >= 0) {
                      processLine(lineBuf.slice(0, nl));
                      lineBuf = lineBuf.slice(nl + 1);
                      nl = lineBuf.indexOf('\n');
                    }
                  }
                  lineBuf += decoder.decode();
                  if (lineBuf.trim()) processLine(lineBuf);
                } finally {
                  void reader.cancel().catch(() => undefined);
                }
              } else {
                clearFirstEventTimer();
                const rawSse = await response.text();
                for (const line of rawSse.split('\n')) {
                  if (!line.trim().startsWith('data:')) continue;
                  const payload = line.trim().slice(5).trim();
                  if (!payload || payload === '[DONE]') continue;
                  try {
                    const chunk = JSON.parse(payload) as {
                      choices?: { delta?: { content?: unknown }; message?: { content?: unknown } }[];
                      usage?: Usage;
                    };
                    if (chunk.usage) usage = chunk.usage;
                    const piece = chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content;
                    if (typeof piece === 'string') content += piece;
                  } catch {
                    /* ignore */
                  }
                }
              }
            } else {
              clearFirstEventTimer();
              const data = (await response.json()) as {
                choices?: { message?: { content?: unknown } }[];
                usage?: Usage;
              };
              usage = data.usage;
              const rawContent = data.choices?.[0]?.message?.content;
              content = typeof rawContent === 'string' ? rawContent : '';
            }

            if (!content.trim()) {
              lastErr = new Error('Empty war-room response content');
              await new Promise((r) => setTimeout(r, 1000));
              continue;
            }

            const latencyMs = Date.now() - startedAt;
            const rec: WarRoomCallRecord = {
              side,
              speaker,
              operation,
              model: cfg.model,
              baseUrl: cfg.baseUrl,
              usedFallback: ci > 0,
              latencyMs,
              promptTokens: usage?.prompt_tokens,
              completionTokens: usage?.completion_tokens,
              reasoningTokens: usage?.completion_tokens_details?.reasoning_tokens,
              totalTokens: usage?.total_tokens ?? ((usage?.prompt_tokens ?? 0) + (usage?.completion_tokens ?? 0) || undefined),
              costUsd: usage?.cost,
            };
            options.onCall?.(rec);
            return {
              content,
              model: cfg.model,
              baseUrl: cfg.baseUrl,
              usedFallback: ci > 0,
              latencyMs,
              promptTokens: rec.promptTokens,
              completionTokens: rec.completionTokens,
              reasoningTokens: rec.reasoningTokens,
              totalTokens: rec.totalTokens,
              costUsd: rec.costUsd,
            };
          } catch (err) {
            lastErr = abortReason ? new Error(abortReason) : err;
            // On first-event timeout, immediately fail over to the next route instead of hanging on a congested endpoint.
            if (abortReason?.includes('first-event timeout')) break;
            await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
          } finally {
            clearTimeout(totalTimer);
            if (firstEventTimer) clearTimeout(firstEventTimer);
          }
        }
      }

      const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
      options.onCall?.({
        side,
        speaker,
        operation,
        model: primary.model,
        baseUrl: primary.baseUrl,
        usedFallback: candidates.length > 1,
        latencyMs: 0,
        error: msg.slice(0, 220),
      });
      throw new Error(`War-room chat failed for ${slot} (${operation}): ${msg}`);
    },
  };
}

export interface PreDraftCoinTossParams {
  client: WarRoomChatClient;
  coachSlots: Readonly<Record<'USA' | 'CHN', string>>;
  coinWinner: 'USA' | 'CHN';
  scoutingBrief: string;
  /** Strictly team-private scrim training briefs keyed by squad (NEVER leaked to the opposing coach). */
  teamScrimBriefsBySquad?: Partial<Record<'USA' | 'CHN', string>>;
  dossiersBySquad: Readonly<Record<'USA' | 'CHN', readonly SeatDraftDossier[]>>;
  coachMemoriesBySquad?: Partial<Record<'USA' | 'CHN', CoachMemory>>;
  matchPurpose?: 'stage' | 'scrim_lab';
}

/**
 * 2026 LoL Esports First Selection (选边权与 BP 先后手权分离):
 * Coin toss winner's Head Coach picks ONE right (either Map Side blue/red OR Draft Order first_pick/second_pick);
 * the coin toss loser's Head Coach automatically receives and decides the OTHER right after seeing the winner's choice.
 */
export async function runPreDraftCoinTossAndSelection(
  params: PreDraftCoinTossParams,
): Promise<PreDraftCoinTossResult> {
  const { client, coachSlots, coinWinner, scoutingBrief, teamScrimBriefsBySquad, dossiersBySquad, coachMemoriesBySquad, matchPurpose = 'stage' } = params;
  const isScrimLab = matchPurpose === 'scrim_lab';
  const coinLoser: 'USA' | 'CHN' = coinWinner === 'USA' ? 'CHN' : 'USA';
  const calls: WarRoomCallRecord[] = [];
  const sideForSquad = (sq: 'USA' | 'CHN'): Side => (sq === 'USA' ? 'blue' : 'red');

  const callCoach = async (
    squad: 'USA' | 'CHN',
    messages: WarRoomMessage[],
  ): Promise<{ obj: Record<string, unknown>; model: string; latencyMs: number; costUsd: number; fallbackUsed: boolean }> => {
    let lastModel = 'fallback';
    let totalLatency = 0;
    let totalCost = 0;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await client.complete({
          slot: coachSlots[squad],
          side: sideForSquad(squad),
          speaker: 'coach',
          operation: 'bp_first_selection',
          messages:
            attempt === 0
              ? messages
              : [
                  ...messages,
                  {
                    role: 'user',
                    content: '上一次返回未能解析出合法选项。请只输出单个严格 JSON 对象，不要附加代码块或额外文字。',
                  },
                ],
          reasoningEffort: 'low',
          firstEventTimeoutMs: 60_000,
          streamIdleTimeoutMs: 30_000,
          totalTimeoutMs: 120_000,
        });
        totalLatency += res.latencyMs;
        totalCost += res.costUsd ?? 0;
        lastModel = res.model;
        calls.push({
          side: sideForSquad(squad),
          speaker: 'coach',
          operation: 'bp_first_selection',
          model: res.model,
          baseUrl: res.baseUrl,
          usedFallback: res.usedFallback,
          latencyMs: res.latencyMs,
          promptTokens: res.promptTokens,
          completionTokens: res.completionTokens,
          reasoningTokens: res.reasoningTokens,
          totalTokens: res.totalTokens,
          costUsd: res.costUsd,
        });
        const obj = extractJsonObject(res.content);
        if (Object.keys(obj).length > 0) {
          return { obj, model: res.model, latencyMs: totalLatency, costUsd: totalCost, fallbackUsed: false };
        }
      } catch {
        // Retry once then fall back safely
      }
    }
    return { obj: {}, model: lastModel, latencyMs: totalLatency, costUsd: totalCost, fallbackUsed: true };
  };

  // Step 1: Coin toss winner decides WHETHER to take Map Side (blue/red) OR Draft Order (first_pick/second_pick)
  const winnerPrompt = [
    isScrimLab
      ? `你是《AI MOBA S16》**${coinWinner} 队**主教练，即将与 ${coinLoser} 队进行一场高强度 **训练赛试阵 BO1（Scrim Lab）**，核心目标是演练己方新体系、拓宽英雄池并实测低样本/166新池英雄上限（注意：对方今天怎么选完全由对方自己决定，仍可能拿出招牌强点与你真打）。`
      : `你是《AI MOBA S16》**${coinWinner} 队**主教练，即将进行一场一局定胜负的正赛级 **BO1**（对手：${coinLoser} 队）。`,
    `【2026 英雄联盟官方新规：抛硬币 + 选边权与 BP 先后手权分离（First Selection）】`,
    `- 赛前抛硬币结果：**${coinWinner} 队赢得硬币**！`,
    `- 你现在拥有**优先选择权**，必须从以下两项权利中**二选一**并立刻落子（另一项权利会自动交给对手 ${coinLoser} 队主教练决定）：`,
    `  1. **选择「选边权」(\`choiceType: "side"\`)**：立刻指定己方打 **蓝方（左下 SW）** 或 **红方（右上 NE）**；随后对手将在「先选先Ban（一抢）」与「后选后手（五楼康特）」之间任选其一。`,
    `  2. **选择「BP 先后手权」(\`choiceType: "draft_order"\`)**：立刻指定己方拿 **先选先Ban（一抢，\`first_pick\`）** 或 **后选后手（五楼康特，\`second_pick\`）**；随后对手将在蓝方与红方之间任选其一。`,
    `  （官方 20 步固定征召顺序：Step 1~6 第一轮交替 6 Ban [先手 1/3/5, 后手 2/4/6] → Step 7~12 第一轮选人 [先手 7 一抢, 后手 8/9 连选, 先手 10/11, 后手 12] → Step 13~16 第二轮 4 Ban [后手 13/15, 先手 14/16] → Step 17~20 第二轮选人 [后手 17, 先手 18/19, 后手 20 五楼终极康特]；注意第一轮全部 6 个 Ban 位均在 Step 7 一抢之前完成。）`,
    isScrimLab
      ? `- 请结合下方历史公开球探数据与**仅己方可见的今日试阵白板**，做出最有赛训价值的博弈抉择（例如：抢后手五楼康特演练上核/中核对位、或抢一抢锁定新体系核心、或主动拿红方练逆边打法）！`
      : `- 请认真结合下方多代真实训练赛胜率（蓝红边胜率、版本 T0 抢手点、双方绝活与五楼康特收益）做出你认为胜率最高的博弈抉择！`,
    `\n${scoutingBrief}`,
    teamScrimBriefsBySquad?.[coinWinner] ? `\n${teamScrimBriefsBySquad[coinWinner]}` : '',
    `\n[己方 ${coinWinner} 队员档案]\n${summarizeDossier(dossiersBySquad[coinWinner], { includePrivate: true })}`,
    `\n[对手 ${coinLoser} 队员公开历史情报]\n${summarizeDossier(dossiersBySquad[coinLoser])}`,
    coachMemoriesBySquad?.[coinWinner] ? `\n[己方正赛 BP 备忘录]\n${summarizeMemory(coachMemoriesBySquad[coinWinner], dossiersBySquad[coinWinner])}` : '',
    `\n请只输出严格 JSON（二选一格式，禁止代码块）：`,
    `选地图边 -> {"choiceType":"side","mapSide":"blue或red","rationale":"2-3句有数据支撑的中文决策理由"}`,
    `选先后手 -> {"choiceType":"draft_order","draftOrder":"first_pick或second_pick","rationale":"2-3句有数据支撑的中文决策理由"}`,
  ]
    .filter(Boolean)
    .join('\n');

  const wRes = await callCoach(coinWinner, [{ role: 'user', content: winnerPrompt }]);
  const rawType = String(wRes.obj.choiceType ?? '').trim().toLowerCase();
  const rawMap = String(wRes.obj.mapSide ?? '').trim().toLowerCase();
  const rawOrder = String(wRes.obj.draftOrder ?? '').trim().toLowerCase();
  let winnerDecision: PreDraftCoachChoice;
  if (rawType === 'side' || (!rawType && (rawMap === 'blue' || rawMap === 'red'))) {
    const mapSide: Side = rawMap === 'red' ? 'red' : 'blue';
    winnerDecision = {
      squad: coinWinner,
      coachModel: wRes.model,
      choiceType: 'side',
      mapSide,
      rationale:
        typeof wRes.obj.rationale === 'string' && wRes.obj.rationale.trim()
          ? wRes.obj.rationale.trim().slice(0, 320)
          : `依据历史训练赛蓝红边胜率，优先锁定${mapSide === 'blue' ? '蓝方' : '红方'}地形与视野优势。`,
      latencyMs: wRes.latencyMs,
      costUsd: wRes.costUsd,
      fallbackUsed: wRes.fallbackUsed || (rawMap !== 'blue' && rawMap !== 'red'),
    };
  } else {
    const draftOrder: 'first_pick' | 'second_pick' = rawOrder === 'second_pick' ? 'second_pick' : 'first_pick';
    winnerDecision = {
      squad: coinWinner,
      coachModel: wRes.model,
      choiceType: 'draft_order',
      draftOrder,
      rationale:
        typeof wRes.obj.rationale === 'string' && wRes.obj.rationale.trim()
          ? wRes.obj.rationale.trim().slice(0, 320)
          : draftOrder === 'first_pick'
            ? '依据版本 T0 英雄胜率，优先拿下 BP 先手一抢权压制对手。'
            : '依据英雄池康特空间，优先拿下 BP 后手五楼康特权。',
      latencyMs: wRes.latencyMs,
      costUsd: wRes.costUsd,
      fallbackUsed: wRes.fallbackUsed || (rawType !== 'draft_order' && rawOrder !== 'first_pick' && rawOrder !== 'second_pick'),
    };
  }

  // Step 2: Coin toss loser automatically gets the remaining right after seeing winner's exact choice
  const loserNeed: 'side' | 'draft_order' = winnerDecision.choiceType === 'side' ? 'draft_order' : 'side';
  const winnerSummary =
    winnerDecision.choiceType === 'side'
      ? `${coinWinner} 队行使了「选边权」，锁定自己打 **${winnerDecision.mapSide === 'blue' ? '蓝方（左下 SW）' : '红方（右上 NE）'}**（因此你方 ${coinLoser} 队本局地图边为 **${winnerDecision.mapSide === 'blue' ? '红方（右上 NE）' : '蓝方（左下 SW）'}**）。`
      : `${coinWinner} 队行使了「BP 先后手权」，锁定自己 **${winnerDecision.draftOrder === 'first_pick' ? '先选先Ban（一抢）' : '后选后手（五楼康特）'}**（因此你方 ${coinLoser} 队本局 BP 顺位为 **${winnerDecision.draftOrder === 'first_pick' ? '后选后手（五楼康特）' : '先选先Ban（一抢）'}**）。`;

  const loserPrompt = [
    isScrimLab
      ? `你是《AI MOBA S16》**${coinLoser} 队**主教练，即将与 ${coinWinner} 队进行一场高强度 **训练赛试阵 BO1（Scrim Lab）**，核心目标是演练己方新体系与低样本/166新池英雄上限（注意：对方仍可能拿出招牌强点真打，Ban/对位不可松懈）。`
      : `你是《AI MOBA S16》**${coinLoser} 队**主教练，即将进行一场一局定胜负的正赛级 **BO1**（对手：${coinWinner} 队）。`,
    `【2026 选边权与 BP 先后手权分离：对手已落子，轮到你行使另一项决定权】`,
    `- 抛硬币结果：对手 ${coinWinner} 队赢得硬币并率先拍板：${winnerSummary}`,
    `- 对手主教练公开理由：「${winnerDecision.rationale}」`,
    `- 官方 20 步固定征召顺序：Step 1~6 第一轮交替 6 Ban [先手 1/3/5, 后手 2/4/6] → Step 7~12 第一轮选人 [先手 7 一抢, 后手 8/9 连选, 先手 10/11, 后手 12] → Step 13~16 第二轮 4 Ban [后手 13/15, 先手 14/16] → Step 17~20 第二轮选人 [后手 17, 先手 18/19, 后手 20 五楼终极康特]。`,
    loserNeed === 'draft_order'
      ? `- 现在由你行使 **「BP 先后手决定权」**：请结合真实训练赛胜率、T0 英雄池与五楼康特收益，决定己方 ${coinLoser} 队要 **先选先Ban（一抢，\`first_pick\`）** 还是 **后选后手（五楼康特，\`second_pick\`）**！（注意：红方一样可以选先手一抢，蓝方一样可以选后手五楼康特！）`
      : `- 现在由你行使 **「选边权」**：请结合下方真实训练赛的蓝红边胜率、地图龙坑/地形站位与已确定的 BP 先后手，决定己方 ${coinLoser} 队打 **蓝方（左下 SW，\`blue\`）** 还是 **红方（右上 NE，\`red\`）**！`,
    `\n${scoutingBrief}`,
    teamScrimBriefsBySquad?.[coinLoser] ? `\n${teamScrimBriefsBySquad[coinLoser]}` : '',
    `\n[己方 ${coinLoser} 队员档案]\n${summarizeDossier(dossiersBySquad[coinLoser], { includePrivate: true })}`,
    `\n[对手 ${coinWinner} 队员公开历史情报]\n${summarizeDossier(dossiersBySquad[coinWinner])}`,
    coachMemoriesBySquad?.[coinLoser] ? `\n[己方正赛 BP 备忘录]\n${summarizeMemory(coachMemoriesBySquad[coinLoser], dossiersBySquad[coinLoser])}` : '',
    `\n请只输出严格 JSON（禁止代码块）：`,
    loserNeed === 'draft_order'
      ? `{"draftOrder":"first_pick或second_pick","rationale":"2-3句针对对手决策与历史胜率数据的中文理由"}`
      : `{"mapSide":"blue或red","rationale":"2-3句针对对手决策与蓝红边胜率数据的中文理由"}`,
  ]
    .filter(Boolean)
    .join('\n');

  const lRes = await callCoach(coinLoser, [{ role: 'user', content: loserPrompt }]);
  let loserDecision: PreDraftCoachChoice;
  if (loserNeed === 'draft_order') {
    const rawO = String(lRes.obj.draftOrder ?? '').trim().toLowerCase();
    const draftOrder: 'first_pick' | 'second_pick' = rawO === 'second_pick' ? 'second_pick' : 'first_pick';
    loserDecision = {
      squad: coinLoser,
      coachModel: lRes.model,
      choiceType: 'draft_order',
      draftOrder,
      rationale:
        typeof lRes.obj.rationale === 'string' && lRes.obj.rationale.trim()
          ? lRes.obj.rationale.trim().slice(0, 320)
          : draftOrder === 'first_pick'
            ? '反手拿下 BP 先手一抢权，率先锁死版本高胜率核心。'
            : '反手拿下 BP 后手五楼康特权，针对对手选边进行终极对位反制。',
      latencyMs: lRes.latencyMs,
      costUsd: lRes.costUsd,
      fallbackUsed: lRes.fallbackUsed || (rawO !== 'first_pick' && rawO !== 'second_pick'),
    };
  } else {
    const rawM = String(lRes.obj.mapSide ?? '').trim().toLowerCase();
    const mapSide: Side = rawM === 'red' ? 'red' : 'blue';
    loserDecision = {
      squad: coinLoser,
      coachModel: lRes.model,
      choiceType: 'side',
      mapSide,
      rationale:
        typeof lRes.obj.rationale === 'string' && lRes.obj.rationale.trim()
          ? lRes.obj.rationale.trim().slice(0, 320)
          : `针对对手的先后手选择，锁定历史胜率更契合的${mapSide === 'blue' ? '蓝方' : '红方'}。`,
      latencyMs: lRes.latencyMs,
      costUsd: lRes.costUsd,
      fallbackUsed: lRes.fallbackUsed || (rawM !== 'blue' && rawM !== 'red'),
    };
  }

  const sideChooser = winnerDecision.choiceType === 'side' ? winnerDecision : loserDecision;
  const orderChooser = winnerDecision.choiceType === 'draft_order' ? winnerDecision : loserDecision;
  const blueSquad: 'USA' | 'CHN' =
    sideChooser.mapSide === 'blue' ? sideChooser.squad : sideChooser.squad === 'USA' ? 'CHN' : 'USA';
  const redSquad: 'USA' | 'CHN' = blueSquad === 'USA' ? 'CHN' : 'USA';
  const firstPickSquad: 'USA' | 'CHN' =
    orderChooser.draftOrder === 'first_pick'
      ? orderChooser.squad
      : orderChooser.squad === 'USA'
        ? 'CHN'
        : 'USA';
  const firstPickSide: Side = firstPickSquad === blueSquad ? 'blue' : 'red';

  return {
    coinWinner,
    coinLoser,
    winnerDecision,
    loserDecision,
    blueSquad,
    redSquad,
    firstPickSquad,
    firstPickSide,
    totalCostUsd: Number(calls.reduce((s, c) => s + (c.costUsd ?? 0), 0).toFixed(4)),
    totalTokens: calls.reduce((s, c) => s + (c.totalTokens ?? 0), 0),
    calls,
  };
}

// ---------- 6-Person War Room BP Orchestrator ----------

export interface WarRoomDraftParams {
  mode: Exclude<BpMode, 'rank_scrim'>;
  catalog: readonly LolChampionSpec[];
  client: WarRoomChatClient;
  fallbackCoaches: Readonly<Record<Side, EvolutionProvider>>;
  input: Omit<CoachInput, 'side'>;
  history: FearlessHistory;
  fearlessDraft?: boolean;
  /** Which physical map side has 1st Ban & 1st Pick (default 'blue'; supports 2026 decoupled Red-side first pick). */
  firstPickSide?: Side;
  /** Optional multi-generation scrim scouting report injected into both coaches and player voice rooms. */
  scoutingBrief?: string;
  /** Strictly team-private scrim training briefs keyed by physical side (NEVER leaked to the opposing side). */
  teamScrimBriefs?: Partial<Record<Side, string>>;
  /** 'stage' (default): pure competitive win optimization; 'scrim_lab': high-intensity scrim for testing fresh comps & low-sample/166-pool heroes while resting graduated comfort picks. */
  matchPurpose?: 'stage' | 'scrim_lab';
  /** Optional Phase -1 coin-toss & first-selection record to embed in BpVoiceRoomLog. */
  preDraftSelection?: PreDraftCoinTossResult;
  /** Physical side -> squad dossiers (5 fixed-role players on that side). */
  dossiers: Readonly<Record<Side, readonly SeatDraftDossier[]>>;
  /** Physical side -> squad label ('USA' | 'CHN'). */
  squadNames: Readonly<Record<Side, string>>;
  /** Physical side -> coach slot key in client bindings (e.g. 'coach:usa' or 'coach:blue'). */
  coachSlots: Readonly<Record<Side, string>>;
  /** Physical seat -> player slot key in client bindings (e.g. training seat 'B1'..'R5'). */
  playerSlots: Readonly<Record<SeatId, string>>;
  /** Physical side -> persistent coach memory notebook. */
  coachMemories?: Partial<Record<Side, CoachMemory>>;
  /** Optional prior-game summary / intermission fast-diagnosis card inside the current BO5 so the coach adapts across games. */
  priorSeriesSummary?: string;
  /** Optional playbook each physical side's squad used in the immediately preceding game of this BO5 (for intermission pivot). */
  previousPlaybooks?: Partial<Record<Side, CoachPlaybook>>;
  /** Optional precomputed intermission plans (e.g. from inter-game review room) to reuse without duplicate calls. */
  precomputedIntermissionPlans?: Partial<Record<Side, IntermissionPlan>>;
  /** Whether players get a 1-round parallel confirmation of their keystone/summoners after coach locks flex assignments. */
  playerConfirmLoadout?: boolean;
  /** Enable lightweight 1-turn 10-seat parallel pre-draft wish/avoid pitch even when mode === 'coach_only'. */
  enablePreDraftPitch?: boolean;
  /** Enable Phase 0.5 Head Coach Draft Blueprint lock (core carry axis + frontline pre-allocation + counter-pick seat reservation) before Step 1. */
  enablePreDraftBlueprint?: boolean;
  /** Strictly team-private latest notes.md excerpt per seat, injected ONLY into that player's own bp_wish turn. */
  playerPrivateNotes?: Partial<Record<SeatId, string>>;
}

export interface WarRoomDraftResult {
  draft: LockedDraft;
  playbooks: Record<Side, CoachPlaybook>;
  voiceRoomLog: BpVoiceRoomLog;
}

interface PendingSidePick {
  championId: string;
  intendedRoles: LaneRole[];
  lockedSeat: SeatId | null;
  isFlex: boolean;
}

function describeVoiceRoomStep(
  step: DraftStep,
  lastOpponentSelection: DraftSelection | undefined,
  ownWishlists: readonly PlayerWishlist[],
  mode: Exclude<BpMode, 'rank_scrim'> = 'tournament_bo5',
): string | undefined {
  // Step 1 immediately follows Phase 0 pre-draft wishlists on an empty board; from Step 2 onward all 5 seats are live in the mic.
  if (step.step === 1) return undefined;
  const reasons: string[] = [];
  let snipedCount = 0;
  if (lastOpponentSelection && lastOpponentSelection.side !== step.side) {
    const sniped = ownWishlists.filter((w) => w.wantPicks.includes(lastOpponentSelection.championId));
    snipedCount = sniped.length;
    if (sniped.length > 0) {
      reasons.push(
        `对手刚${lastOpponentSelection.action === 'ban' ? '按掉' : '抢走'}了 ${sniped.map((s) => s.seatId).join('/')} 心仪英雄 ${lastOpponentSelection.championId}`,
      );
    }
  }
  // In fast team_scrim mode, skip redundant chatter on routine round-1 bans & 2nd half of back-to-back double picks (unless sniped), cutting BP latency in half while keeping full voice-room clashes on every pick block & round-2 ban pivot!
  if (mode === 'team_scrim') {
    if (step.action === 'ban' && step.round === 1 && snipedCount === 0) return undefined;
    if (step.action === 'ban' && step.round === 2 && step.step > 14 && snipedCount === 0) return undefined;
    if (step.action === 'pick' && [9, 11, 19].includes(step.step) && snipedCount === 0) return undefined;
  }
  if (step.action === 'pick' && [8, 10, 18].includes(step.step)) {
    reasons.push(`我方连选两手首手 (Step ${step.step}+${step.step + 1}，可顺带提两手组合思路)`);
  } else if (step.action === 'pick') {
    reasons.push(`选人环节 (Step ${step.step})`);
  } else {
    reasons.push(`第 ${step.round} 轮禁选 (Step ${step.step})`);
  }
  return reasons.join(' | ');
}

function detectDisagreement(pitches: readonly VoiceRoomPitch[]): { hasConflict: boolean; summary: string; seats: SeatId[] } {
  if (pitches.length < 2) return { hasConflict: false, summary: '', seats: [] };
  const objectors = pitches.filter((p) => p.stance === 'object');
  if (objectors.length > 0) {
    const seats = [...new Set([...objectors.map((o) => o.seatId), ...pitches.filter((p) => p.stance !== 'agree').map((p) => p.seatId)])].slice(0, 3);
    return {
      hasConflict: true,
      summary: `${objectors.map((o) => o.seatId).join('/')} 提出明确异议`,
      seats,
    };
  }
  const flexClaimers = pitches.filter((p) => p.stance === 'flex_claim');
  if (flexClaimers.length >= 2) {
    return {
      hasConflict: true,
      summary: `${flexClaimers.map((f) => f.seatId).join('/')} 争抢摇摆英雄归属`,
      seats: flexClaimers.map((f) => f.seatId).slice(0, 3),
    };
  }
  // Check competing proposals on different champions across different seats
  const proposed = pitches.filter(
    (p) => p.championId && (p.stance === 'propose' || p.stance === 'flex_claim' || p.stance === 'warn'),
  );
  const distinctChamps = new Set(proposed.map((p) => p.championId));
  if (distinctChamps.size >= 2 && proposed.length >= 2) {
    return {
      hasConflict: true,
      summary: `${proposed.slice(0, 3).map((p) => `${p.seatId}主张${p.championId}`).join(' vs ')}`,
      seats: proposed.slice(0, 3).map((p) => p.seatId),
    };
  }
  return { hasConflict: false, summary: '', seats: [] };
}

function validateAndRepairSideAssignments(
  side: Side,
  pickedSlugs: readonly string[],
  rawAssignments: Record<string, unknown> | undefined,
  rawLoadouts: Record<string, unknown> | undefined,
  opponentPicks: readonly string[],
  catalog: readonly LolChampionSpec[],
): {
  assignments: Record<string, { championId: string; summonerSpells: [SummonerSpell, SummonerSpell]; keystone: KeystoneId; junglePet?: JunglePet; runes: RunePage }>;
  usedFallback: boolean;
} {
  const sideSeats = seatsForSide(side);
  const bySlug = new Map(catalog.map((h) => [h.slug, h]));
  const baseline = assignTeamLineup(side, pickedSlugs, catalog, {}, opponentPicks);
  let usedFallback = false;

  // 1. Validate seat -> championId permutation (resolving flex heroes cleanly)
  const seatToSlug: Partial<Record<SeatId, string>> = {};
  const usedSlugs = new Set<string>();
  const pickedSet = new Set(pickedSlugs);
  if (rawAssignments && typeof rawAssignments === 'object') {
    for (const seat of sideSeats) {
      const rawVal = rawAssignments[seat];
      if (typeof rawVal === 'string') {
        const slug = rawVal.trim().toLowerCase();
        if (pickedSet.has(slug) && !usedSlugs.has(slug)) {
          seatToSlug[seat] = slug;
          usedSlugs.add(slug);
        }
      }
    }
  }
  if (usedSlugs.size !== 5) {
    // Fallback to optimal placement preserving any valid coach assignments
    usedFallback = true;
    const repaired = assignTeamLineup(side, pickedSlugs, catalog, seatToSlug, opponentPicks);
    for (const seat of sideSeats) seatToSlug[seat] = repaired[seat].championId;
  }

  // 2. Validate summoners, keystones, junglePet per seat
  const out: Record<
    string,
    { championId: string; summonerSpells: [SummonerSpell, SummonerSpell]; keystone: KeystoneId; junglePet?: JunglePet; runes: RunePage }
  > = {};
  for (const seat of sideSeats) {
    const slug = seatToSlug[seat] ?? baseline[seat].championId;
    const spec = bySlug.get(slug)!;
    const role = roleOf(seat);
    const fallbackSpells = recommendSummonerSpells(role, spec, false);
    const fallbackKeystone = recommendKeystone(role, spec);
    const fallbackPet = role === 'jungle' ? recommendJunglePet(spec) : undefined;

    const rawL = rawLoadouts && typeof rawLoadouts[seat] === 'object' && rawLoadouts[seat] !== null
      ? (rawLoadouts[seat] as Record<string, unknown>)
      : undefined;

    let spells: [SummonerSpell, SummonerSpell] = [fallbackSpells[0], fallbackSpells[1]];
    if (Array.isArray(rawL?.summonerSpells) && rawL.summonerSpells.length === 2) {
      const s0 = String(rawL.summonerSpells[0]).trim().toLowerCase();
      const s1 = String(rawL.summonerSpells[1]).trim().toLowerCase();
      if (VALID_SPELLS.has(s0) && VALID_SPELLS.has(s1) && s0 !== s1) {
        if (role !== 'jungle' || s0 === 'smite' || s1 === 'smite') {
          spells = [s0 as SummonerSpell, s1 as SummonerSpell];
        } else {
          spells = ['flash', 'smite'];
        }
      }
    }
    if (role === 'jungle' && !spells.includes('smite')) {
      spells = [spells[0] === 'smite' ? 'flash' : spells[0], 'smite'];
    }
    if (role !== 'jungle' && spells.includes('smite')) {
      spells = [fallbackSpells[0], fallbackSpells[1]];
    }

    const keystone: KeystoneId = parseLooseKeystone(rawL?.keystone) ?? runePageKeystone(rawL?.runes) ?? fallbackKeystone;
    const runes = resolveSeatRunePage(rawL?.runes, keystone, role, spec).page;

    let junglePet: JunglePet | undefined = undefined;
    if (role === 'jungle') {
      const rawPet = typeof rawL?.junglePet === 'string' ? rawL.junglePet.trim().toLowerCase() : '';
      junglePet = VALID_PETS.has(rawPet) ? (rawPet as JunglePet) : fallbackPet ?? 'scorchclaw';
    }

    out[seat] = {
      championId: slug,
      summonerSpells: spells,
      keystone,
      ...(junglePet ? { junglePet } : {}),
      runes,
    };
  }
  return { assignments: out, usedFallback };
}

function sanitizePlaybook(
  raw: unknown,
  side: Side,
  draft: LockedDraft,
  fallbackBase: CoachPlaybook,
): CoachPlaybook {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallbackBase;
  const obj = raw as Record<string, unknown>;
  const sideSeats = seatsForSide(side);
  const enemySeats: readonly SeatId[] = seatsForSide(otherSide(side));
  const rawDirs = (obj.seatDirectives && typeof obj.seatDirectives === 'object' ? obj.seatDirectives : {}) as Record<
    string,
    Record<string, unknown>
  >;
  const seatDirectives: Record<string, unknown> = {};
  for (const seat of sideSeats) {
    const baseDir = fallbackBase.seatDirectives[seat]!;
    const rd = rawDirs[seat] ?? {};
    const assigned = draft.assignments[seat];
    const comboRole = SeatComboRoleSchema.safeParse(rd.comboRole);
    const ultDiscipline = SeatUltDisciplineSchema.safeParse(rd.ultDiscipline);
    seatDirectives[seat] = {
      laningPosture: rd.laningPosture ?? baseDir.laningPosture,
      ...(rd.recommendedCounterStat !== undefined
        ? { recommendedCounterStat: rd.recommendedCounterStat }
        : baseDir.recommendedCounterStat !== undefined
          ? { recommendedCounterStat: baseDir.recommendedCounterStat }
          : {}),
      ...(comboRole.success
        ? { comboRole: comboRole.data }
        : baseDir.comboRole !== undefined
          ? { comboRole: baseDir.comboRole }
          : {}),
      ...(ultDiscipline.success
        ? { ultDiscipline: ultDiscipline.data }
        : baseDir.ultDiscipline !== undefined
          ? { ultDiscipline: baseDir.ultDiscipline }
          : {}),
      ...(assigned.keystone ? { keystone: assigned.keystone } : {}),
      ...(assigned.junglePet ? { junglePet: assigned.junglePet } : {}),
      ...(assigned.runes ? { runes: assigned.runes } : {}),
    };
  }
  const strongSide = obj.strongSide === 'top' || obj.strongSide === 'mid' || obj.strongSide === 'bot' ? obj.strongSide : fallbackBase.strongSide;
  let weakSide = obj.weakSide === 'top' || obj.weakSide === 'mid' || obj.weakSide === 'bot' ? obj.weakSide : fallbackBase.weakSide;
  if (weakSide === strongSide) weakSide = strongSide === 'top' ? 'bot' : 'top';
  const rawTargets = Array.isArray(obj.priorityTargets)
    ? obj.priorityTargets.filter((s): s is SeatId => typeof s === 'string' && enemySeats.includes(s as SeatId))
    : [];
  const priorityTargets = [...new Set([...rawTargets, ...enemySeats])].slice(0, 5);
  const jungleOpening = JungleOpeningPlanSchema.safeParse(obj.jungleOpeningPlan);
  const earlyTrade = EarlyObjectiveTradeSchema.safeParse(obj.earlyObjectiveTrade);
  const closingPosture = ClosingPostureSchema.safeParse(obj.closingPosture);
  const rawEngage = typeof obj.primaryEngageSeat === 'string' ? (obj.primaryEngageSeat.trim().toUpperCase() as SeatId) : undefined;
  const rawCarry = typeof obj.protectedCarrySeat === 'string' ? (obj.protectedCarrySeat.trim().toUpperCase() as SeatId) : undefined;
  const alliedSeatList: readonly SeatId[] = sideSeats;
  const primaryEngageSeat = rawEngage && alliedSeatList.includes(rawEngage) ? rawEngage : fallbackBase.primaryEngageSeat;
  const protectedCarrySeat = rawCarry && alliedSeatList.includes(rawCarry) ? rawCarry : fallbackBase.protectedCarrySeat;

  const candidate = {
    level1Plan: obj.level1Plan ?? fallbackBase.level1Plan,
    ...(jungleOpening.success
      ? { jungleOpeningPlan: jungleOpening.data }
      : fallbackBase.jungleOpeningPlan !== undefined
        ? { jungleOpeningPlan: fallbackBase.jungleOpeningPlan }
        : {}),
    ...(earlyTrade.success
      ? { earlyObjectiveTrade: earlyTrade.data }
      : fallbackBase.earlyObjectiveTrade !== undefined
        ? { earlyObjectiveTrade: fallbackBase.earlyObjectiveTrade }
        : {}),
    strongSide,
    weakSide,
    teamfightStyle: obj.teamfightStyle ?? fallbackBase.teamfightStyle,
    ...(closingPosture.success
      ? { closingPosture: closingPosture.data }
      : fallbackBase.closingPosture !== undefined
        ? { closingPosture: fallbackBase.closingPosture }
        : {}),
    ...(primaryEngageSeat ? { primaryEngageSeat } : {}),
    ...(protectedCarrySeat ? { protectedCarrySeat } : {}),
    objectiveFocus: obj.objectiveFocus ?? fallbackBase.objectiveFocus,
    priorityTargets,
    seatDirectives,
  };
  const parsed = CoachPlaybookSchema.safeParse(candidate);
  return parsed.success ? parsed.data : fallbackBase;
}

export async function runWarRoomDraft(params: WarRoomDraftParams): Promise<WarRoomDraftResult> {
  const {
    mode,
    catalog,
    client,
    fallbackCoaches,
    input,
    history,
    fearlessDraft = true,
    firstPickSide = 'blue',
    scoutingBrief,
    teamScrimBriefs,
    matchPurpose = 'stage',
    preDraftSelection,
    dossiers,
    squadNames,
    coachSlots,
    playerSlots,
    coachMemories,
    priorSeriesSummary,
    previousPlaybooks,
  } = params;
  const isScrimLab = matchPurpose === 'scrim_lab';
  const activeSteps = draftStepsFor(firstPickSide);
  const firstPickField = firstPickSide === 'red' ? ({ firstPickSide } as const) : {};
  const { gameNumber } = input;
  const coachOnly = mode === 'coach_only';
  const locked = getFearlessLockedPool(history, fearlessDraft);
  const compactIndex = buildCompactChampionIndex(catalog);
  const calls: WarRoomCallRecord[] = [];
  const trackingClient: WarRoomChatClient = {
    async complete(req) {
      const res = await client.complete(req);
      calls.push({
        side: req.side,
        speaker: req.speaker,
        operation: req.operation,
        model: res.model,
        baseUrl: res.baseUrl,
        usedFallback: res.usedFallback,
        latencyMs: res.latencyMs,
        promptTokens: res.promptTokens,
        completionTokens: res.completionTokens,
        reasoningTokens: res.reasoningTokens,
        totalTokens: res.totalTokens,
        costUsd: res.costUsd,
      });
      return res;
    },
  };

  // ---------- Phase -1 (Games 2-5): Parallel Head Coach Intermission Fast-Pivot (Fearless Pool + Exploit/Protect + Playbook Pivot) ----------
  const formatFearlessRemaining = (sideDossiers: readonly SeatDraftDossier[]): string =>
    sideDossiers
      .map((d) => {
        const cleanSpecs = cleanRoleSpecialists(d);
        const specOpen = cleanSpecs.filter((s) => !locked.has(s));
        const specUsed = cleanSpecs.filter((s) => locked.has(s));
        const topOpen = d.topChampions
          .filter((t) => !locked.has(t.championId) && !specOpen.includes(t.championId) && isRoleCompatibleForDossier(t.championId, d.role))
          .slice(0, 3)
          .map((t) => `${t.championId}(${t.wins}/${t.games})`);
        return `${d.seatId}(${d.role}): 剩余专精=[${specOpen.join(',') || '空!'}] 其余常用=[${topOpen.join(',') || '无'}] 已锁=[${specUsed.join(',') || '无'}]`;
      })
      .join('\n');

  let intermissionPlans: Record<Side, IntermissionPlan> | undefined;
  const precomputedPlans = params.precomputedIntermissionPlans;
  if (precomputedPlans?.blue && precomputedPlans?.red) {
    intermissionPlans = { blue: precomputedPlans.blue, red: precomputedPlans.red };
  } else if (gameNumber > 1 && priorSeriesSummary) {
    const intermissionJobs = (['blue', 'red'] as const).map(async (side): Promise<IntermissionPlan> => {
      if (precomputedPlans?.[side]) return precomputedPlans[side]!;
      const opp = otherSide(side);
      const sideSeats = seatsForSide(side);
      const prevBook = previousPlaybooks?.[side];
      const prevBookStr = prevBook
        ? `strongSide=${prevBook.strongSide}, weakSide=${prevBook.weakSide}, objectiveFocus=${prevBook.objectiveFocus}, teamfightStyle=${prevBook.teamfightStyle}, level1=${prevBook.level1Plan}, 席位姿态=[${Object.entries(prevBook.seatDirectives).map(([ps, d]) => `${roleOf(ps as SeatId)}:${d?.laningPosture ?? 'safe_farm'}/${d?.recommendedCounterStat ?? 'none'}`).join(', ')}]`
        : '无';
      const prompt = [
        `你是《AI MOBA S16》${squadNames[side]} 队（第 ${gameNumber} 局${side === 'blue' ? '蓝方先选' : '红方后手康特'}）主教练，正在 **BO5 局间休息室**做 15 秒快速纠偏定调。`,
        `你可以立刻动用以下 4 张牌配合赛间选手小规模热修共同调整：`,
        `1. **全局 BP 算池子（无畏征召）**：结合下方已锁英雄与敌我各席剩余未锁绝活池，找出对手还剩哪些高危绝活必须一轮按死、哪一路池子快见底可以针对压榨；`,
        `2. **抓对手上局暴露的实时弱点**：从上局快诊卡中抓出对手暴露的具体漏洞（如狂回城/泉水假眼/资源前30s脱节/对线劣势路），下一局直接把强侧与节奏压上去；`,
        `3. **按真实败因与流派底色纠偏（严禁一刀切罚去玩肉盾坐牢！）**：区分「对线压制力强（战士/进攻流派 10m刀差>0、换血净值>0）却因先手盲亮吃逆康特或孤立无援输掉」与「真对线短板」——凡档案显示擅长战士/单带压制的席位，**严禁因上局落败就塞无伤害肉盾或锁死 freeze_near_tower**！正确纠偏是：前3手让打野/辅助先把前排开团底座垫好，把后手 Counter 权与 strongSide 反蹲留给该进攻席位兑现压制力！`,
        `4. **临场热切下一局 CoachPlaybook 与技能/符文**：明确下一局强弱侧、资源目标、团战风格和关键席位对线姿态，随后在语音室直接向 5 名队员定调喊话！`,
        `\n[无畏征召已锁不可再选英雄 (${locked.size}个)]\n${[...locked].join(', ') || '无'}`,
        `\n[我方各席剩余未锁绝活池]\n${formatFearlessRemaining(dossiers[side])}`,
        `\n[对手各席剩余未锁绝活池]\n${formatFearlessRemaining(dossiers[opp])}`,
        `\n[我方上一局战术板]\n${prevBookStr}`,
        `\n[你的历史教练备忘录]\n${summarizeMemory(coachMemories?.[side])}`,
        `\n[本场 BO5 前序局况与刚打完一局快诊卡]\n${priorSeriesSummary}`,
        `\n请只输出严格 JSON（不加代码块）：`,
        `{"lastGameRootCause":"1-2句抓准刚打完那局的真正胜负手或爆点","fearlessPoolAlert":"1-2句全局BP算池结论（对手必按残留绝活+我方池子优势/短板）","banAdjustments":["2-4个本局重点针对Ban英雄或体系"],"exploitEnemyWeakness":"1-2句抓对手上局弱点的具体打法","protectOwnWeakness":"1-2句护自家短板的BP与分路兜底方案","playbookPivot":{"strongSide":"top|mid|bot","weakSide":"top|mid|bot","objectiveFocus":"dragon_soul_first|herald_plates_first|scale_for_late","teamfightStyle":"front_to_back|dive_backline|poke_and_disengage|split_1_3_1","seatPostureHints":{${sideSeats.map((s) => `"${s}":"aggressive_trade|freeze_near_tower|fast_push_roam|safe_farm"`).join(',')}}},"lockerRoomCall":"2句直接喊进下一局语音室给5名队员听的定调动员（明确这局谁打核心、谁抗压、绝不能再犯什么错）"}`,
      ].join('\n');

      const t0 = Date.now();
      try {
        const res = await trackingClient.complete({
          slot: coachSlots[side],
          side,
          speaker: 'coach',
          operation: 'bp_intermission',
          messages: [{ role: 'user', content: prompt }],
          reasoningEffort: 'low',
        });
        const obj = extractJsonObject(res.content);
        const rawPivot = (obj.playbookPivot && typeof obj.playbookPivot === 'object' ? obj.playbookPivot : {}) as Record<string, unknown>;
        const validLane = (v: unknown): 'top' | 'mid' | 'bot' | undefined =>
          v === 'top' || v === 'mid' || v === 'bot' ? v : undefined;
        const validObj = (v: unknown): CoachPlaybook['objectiveFocus'] | undefined =>
          v === 'dragon_soul_first' || v === 'herald_plates_first' || v === 'scale_for_late' ? v : undefined;
        const validStyle = (v: unknown): CoachPlaybook['teamfightStyle'] | undefined =>
          v === 'front_to_back' || v === 'dive_backline' || v === 'poke_and_disengage' || v === 'split_1_3_1' ? v : undefined;
        const seatPostureHints: Partial<Record<SeatId, string>> = {};
        if (rawPivot.seatPostureHints && typeof rawPivot.seatPostureHints === 'object') {
          for (const s of sideSeats) {
            const p = (rawPivot.seatPostureHints as Record<string, unknown>)[s];
            if (p === 'aggressive_trade' || p === 'freeze_near_tower' || p === 'fast_push_roam' || p === 'safe_farm') {
              seatPostureHints[s] = p;
            }
          }
        }
        return {
          side,
          squadName: squadNames[side],
          coachModel: res.model,
          gameNumber,
          lastGameRootCause:
            typeof obj.lastGameRootCause === 'string' && obj.lastGameRootCause.trim()
              ? obj.lastGameRootCause.trim().slice(0, 260)
              : '结合上一局得失微调本局节奏与对位。',
          fearlessPoolAlert:
            typeof obj.fearlessPoolAlert === 'string' && obj.fearlessPoolAlert.trim()
              ? obj.fearlessPoolAlert.trim().slice(0, 240)
              : '留意无畏池已锁英雄，优先争夺剩余高优先级摇摆点。',
          banAdjustments: clampStringList(obj.banAdjustments, 4, 60, []),
          exploitEnemyWeakness:
            typeof obj.exploitEnemyWeakness === 'string' && obj.exploitEnemyWeakness.trim()
              ? obj.exploitEnemyWeakness.trim().slice(0, 240)
              : '针对对手前期薄弱半区做强侧与资源压制。',
          protectOwnWeakness:
            typeof obj.protectOwnWeakness === 'string' && obj.protectOwnWeakness.trim()
              ? obj.protectOwnWeakness.trim().slice(0, 240)
              : '给易承压路配备高容错英雄并打弱侧稳发育。',
          playbookPivot: {
            ...(validLane(rawPivot.strongSide) ? { strongSide: validLane(rawPivot.strongSide) } : {}),
            ...(validLane(rawPivot.weakSide) ? { weakSide: validLane(rawPivot.weakSide) } : {}),
            ...(validObj(rawPivot.objectiveFocus) ? { objectiveFocus: validObj(rawPivot.objectiveFocus) } : {}),
            ...(validStyle(rawPivot.teamfightStyle) ? { teamfightStyle: validStyle(rawPivot.teamfightStyle) } : {}),
            ...(Object.keys(seatPostureHints).length ? { seatPostureHints } : {}),
          },
          lockerRoomCall:
            typeof obj.lockerRoomCall === 'string' && obj.lockerRoomCall.trim()
              ? obj.lockerRoomCall.trim().slice(0, 260)
              : '稳住心态，按本局强弱侧分工打好前 14 分钟线权与资源团！',
          latencyMs: res.latencyMs,
          fallbackUsed: false,
        };
      } catch {
        return {
          side,
          squadName: squadNames[side],
          coachModel: 'fallback',
          gameNumber,
          lastGameRootCause: '局间快诊回退：保持强弱侧纪律并盯紧无畏池剩余英雄。',
          fearlessPoolAlert: '优先封锁对手剩余高胜率绝活，保留我方功能与开团完整度。',
          banAdjustments: [],
          exploitEnemyWeakness: '围绕强侧提前 30 秒做视野控巢虫与小龙。',
          protectOwnWeakness: '弱侧路选高容错抗压英雄稳步发育。',
          playbookPivot: {},
          lockerRoomCall: '稳住前 14 分钟线权和视野，按既定强弱侧打好下一局！',
          latencyMs: Date.now() - t0,
          fallbackUsed: true,
        };
      }
    });
    const [bluePlan, redPlan] = await Promise.all(intermissionJobs);
    intermissionPlans = { blue: bluePlan!, red: redPlan! };
  }

  const formatIntermissionBlock = (plan: IntermissionPlan | undefined, forPlayer: boolean): string => {
    if (!plan) return '';
    const pv = plan.playbookPivot;
    const pivotBits = [
      pv.strongSide ? `强侧=${pv.strongSide}` : '',
      pv.weakSide ? `弱侧=${pv.weakSide}` : '',
      pv.objectiveFocus ? `资源=${pv.objectiveFocus}` : '',
      pv.teamfightStyle ? `团战=${pv.teamfightStyle}` : '',
      pv.seatPostureHints && Object.keys(pv.seatPostureHints).length
        ? `姿态建议=[${Object.entries(pv.seatPostureHints).map(([k, v]) => `${k}:${v}`).join(',')}]`
        : '',
    ]
      .filter(Boolean)
      .join(' | ');
    if (forPlayer) {
      return [
        `[主教练局间休息室定调喊话（第 ${plan.gameNumber} 局）]`,
        `教练喊话: "${plan.lockerRoomCall}"`,
        `护短方案: ${plan.protectOwnWeakness}`,
        `抓弱点方案: ${plan.exploitEnemyWeakness}`,
        pivotBits ? `拟切换战术轴: ${pivotBits}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    }
    return [
      `[本局盘中纠偏令（你在局间休息室刚定下的执教纲领，20 步 BP 与最终战术板必须严格围绕它执行！）]`,
      `- 上局根因: ${plan.lastGameRootCause}`,
      `- 全局BP算池: ${plan.fearlessPoolAlert}`,
      plan.banAdjustments.length ? `- 重点针对Ban: ${plan.banAdjustments.join(' / ')}` : '',
      `- 抓对手弱点: ${plan.exploitEnemyWeakness}`,
      `- 护自家短板: ${plan.protectOwnWeakness}`,
      pivotBits ? `- 战术板切换方向: ${pivotBits}` : '',
      `- 队内定调喊话: "${plan.lockerRoomCall}"`,
    ]
      .filter(Boolean)
      .join('\n');
  };

  // ---------- Phase 0: Pre-Draft 5-Player Parallel Wishlist (Blue 5 + Red 5 = 10 seats in parallel!) ----------
  const runPreDraftPitch = !coachOnly || params.enablePreDraftPitch === true;
  const allSeatsWishJobs = !runPreDraftPitch ? [] : (['blue', 'red'] as const).flatMap((side) => {
    const ownDossiers = dossiers[side];
    const oppDossiers = dossiers[otherSide(side)];
    const ownIntermission = formatIntermissionBlock(intermissionPlans?.[side], true);
    return ownDossiers.map(async (d): Promise<{ side: Side; wish: PlayerWishlist }> => {
      const rested = (isScrimLab || coachOnly) && d.restedChampions?.length ? new Set(d.restedChampions) : undefined;
      const cleanSpecs = cleanRoleSpecialists(d);
      const badSet = new Set((d.struggledChampions ?? []).map((c) => c.championId));
      const rolePool = catalog
        .filter((h) => !locked.has(h.slug) && !(rested?.has(h.slug)) && !badSet.has(h.slug) && ((lolLaneAffinity(h.slug, d.role) ?? 0) >= 60 || cleanSpecs.includes(h.slug)))
        .map((h) => {
          const { isFlex } = championRolesAndTags(h);
          return `${h.slug}${isFlex ? '(FLEX)' : ''}`;
        });
      const ownNotes = params.playerPrivateNotes?.[d.seatId];
      const prompt = [
        `你正在参加《AI MOBA S16》${isScrimLab ? '高强度训练赛试阵 BO1（Scrim Lab）' : gameNumber === 1 && preDraftSelection ? '正赛级 BO1' : `BO5 第 ${gameNumber} 局`}无畏征召赛前队内语音室（${squadNames[side]} 队 · 本局${side === 'blue' ? '蓝方(左下SW)' : '红方(右上NE)'} · ${side === firstPickSide ? 'BP先手一抢' : 'BP后手五楼康特'}）。`,
        rolePersonaHint(d.role),
        `你的档案与真实流派底色: ${summarizeDossier([d], { includePrivate: true })}`,
        ownNotes ? `[你自己的最新私有策略笔记 notes.md 摘要]\n${ownNotes.slice(0, 600)}` : '',
        `对手公开历史情报:\n${summarizeDossier(oppDossiers)}`,
        scoutingBrief ? `\n[多代训练赛公开球探摘要]\n${scoutingBrief}` : '',
        teamScrimBriefs?.[side] ? `\n${teamScrimBriefs[side]}` : '',
        locked.size ? `无畏征召已锁不可选英雄: ${[...locked].join(',')}` : `第 1 局，全 ${catalog.length} 英雄开放。`,
        priorSeriesSummary ? `本场 BO5 前序局况:\n${priorSeriesSummary}` : '',
        ownIntermission,
        ownIntermission ? `请结合主教练刚在局间定下的纠偏基调发出你的赛前请愿（若你擅长战士/进攻体系、拒绝被动肉盾坐牢，可直接明确主张后手康特与强侧资源！）。` : '',
        `你所在位置常见可选英雄: ${rolePool.join(', ')}`,
        `请结合你自己的代码专精（🔧本路专精 / 🧬代码性格 / 📊流派对线底色）向主教练递交赛前请愿单（只返回严格 JSON，不加代码块）：`,
        `{"wantPicks":["2-3个本局最自信想拿的合法slug"],"counterOnlyPicks":["1-2个对线极猛但需后手Counter位才拿的slug"],"avoidPicks":["1-2个与你代码性格不合、容易对线坐牢拒绝被迫选的slug"],"wantBans":["1-2个最怕对手选的天敌slug"],"flexOffers":["最多2个摇摆slug"],"resourceDemand":"strong_side|weak_side_ok|objective_control|protect_carry","pitch":"1-2句有锋芒的中文请愿，告诉教练你的代码强项与选人/顺位诉求"}`,
      ]
        .filter(Boolean)
        .join('\n');
      try {
        const res = await trackingClient.complete({
          slot: playerSlots[d.seatId],
          side,
          speaker: d.seatId,
          operation: 'bp_wish',
          messages: [{ role: 'user', content: prompt }],
          reasoningEffort: 'low',
        });
        const obj = extractJsonObject(res.content);
        const openCatalog = catalog.filter((h) => !locked.has(h.slug));
        const pickArr = Array.isArray(obj.wantPicks)
          ? obj.wantPicks.map((s) => resolveCandidateSlug(s, openCatalog)).filter((x): x is string => Boolean(x))
          : [];
        const counterArr = Array.isArray(obj.counterOnlyPicks)
          ? obj.counterOnlyPicks.map((s) => resolveCandidateSlug(s, openCatalog)).filter((x): x is string => Boolean(x))
          : [];
        const avoidArr = Array.isArray(obj.avoidPicks)
          ? obj.avoidPicks.map((s) => resolveCandidateSlug(s, openCatalog)).filter((x): x is string => Boolean(x))
          : [];
        const banCatalog = openCatalog.length >= 20 ? openCatalog : catalog;
        const banArr = Array.isArray(obj.wantBans)
          ? obj.wantBans.map((s) => resolveCandidateSlug(s, banCatalog)).filter((x): x is string => Boolean(x))
          : [];
        const flexArr = Array.isArray(obj.flexOffers)
          ? obj.flexOffers.map((s) => resolveCandidateSlug(s, openCatalog)).filter((x): x is string => Boolean(x))
          : [];
        const rd = String(obj.resourceDemand ?? 'weak_side_ok');
        const resourceDemand: PlayerWishlist['resourceDemand'] =
          rd === 'strong_side' || rd === 'objective_control' || rd === 'protect_carry' ? rd : 'weak_side_ok';
        return {
          side,
          wish: {
            seatId: d.seatId,
            role: d.role,
            wantPicks: [...new Set(pickArr)].slice(0, 4),
            ...(counterArr.length ? { counterOnlyPicks: [...new Set(counterArr)].slice(0, 3) } : {}),
            ...(avoidArr.length ? { avoidPicks: [...new Set(avoidArr)].slice(0, 3) } : {}),
            wantBans: [...new Set(banArr)].slice(0, 2),
            flexOffers: [...new Set(flexArr)].slice(0, 2),
            resourceDemand,
            pitch: typeof obj.pitch === 'string' && obj.pitch.trim() ? obj.pitch.trim().slice(0, 180) : '听教练指挥。',
            model: res.model,
            latencyMs: res.latencyMs,
          },
        };
      } catch {
        return {
          side,
          wish: {
            seatId: d.seatId,
            role: d.role,
            wantPicks: cleanSpecs.filter((s) => !locked.has(s)).slice(0, 2),
            wantBans: [],
            flexOffers: [],
            resourceDemand: 'weak_side_ok',
            pitch: '优先拿我熟悉且契合体系的英雄。',
            model: 'fallback',
            latencyMs: 0,
          },
        };
      }
    });
  });

  const wishResults = await Promise.all(allSeatsWishJobs);
  const wishlists: Record<Side, PlayerWishlist[]> = {
    blue: wishResults.filter((x) => x.side === 'blue').map((x) => x.wish),
    red: wishResults.filter((x) => x.side === 'red').map((x) => x.wish),
  };

  // ---------- Phase 0.5: Pre-Draft Head Coach Blueprint Lock (Core Axis + Frontline Pre-Allocation + Counter-Pick Seat) ----------
  let blueprints: Record<Side, DraftBlueprint> | undefined;
  if (params.enablePreDraftBlueprint) {
    const bpJobs = (['blue', 'red'] as const).map(async (side): Promise<DraftBlueprint> => {
      const opp = otherSide(side);
      const sideSeats = seatsForSide(side);
      const hasLastCounter = side !== firstPickSide;
      const wishLines = wishlists[side]
        .map(
          (w) =>
            `${w.seatId}(${w.role}): 想拿=[${w.wantPicks.join(',')}]${w.counterOnlyPicks?.length ? ` 后手康特刀=[${w.counterOnlyPicks.join(',')}]` : ''}${w.avoidPicks?.length ? ` 🚫拒拿坐牢=[${w.avoidPicks.join(',')}]` : ''} 怕Ban=[${w.wantBans.join(',')}] 诉求=${w.resourceDemand} | "${w.pitch}"`,
        )
        .join('\n');
      const bpPrompt = [
        `你是《AI MOBA S16》${squadNames[side]} 队主教练，在 **Step 1 开始前**先锁定本局 **建队主轴蓝图（Blueprint-First Draft）**。`,
        `本局顺位：我方为 **${side === 'blue' ? '蓝方' : '红方'} · ${hasLastCounter ? '拥有 Step 20 终极五楼 Counter 权（后选）' : '拥有 Step 7 一抢权与 Step 18/19 末轮双选（先选）'}**。`,
        `建队铁律（彻底终结“前三手爽拿脆皮软辅，最后一手抓战士绝活哥去玩肉盾坐牢”的倒挂恶习！）：`,
        `1. 先看己方 5 人档案中的 **📊流派对线底色、🧬代码性格、🗡️强压制后手刀、⚠️伪高胜率坐牢陷阱** 与 **赛前 5 名队员请愿单**！`,
        `2. 如果你的上单（${sideSeats[0]}）在战士流派对线压制力极强（如拥有 fiora/renekton/darius/aatrox/gwen 专精与正刀差/正换血，且请愿打战士/拒绝被动肉盾），你应当将其纳为核心进攻点或预留后手 Counter 位（counterPickSeat="${sideSeats[0]}"，尤其是拥有五楼康特权或二轮清掉天敌后），**并强制指定打野（${sideSeats[1]}）与辅助/中单（${sideSeats[4]}/${sideSeats[2]}）作为 frontlineProviderSeats 在前 1–3 手优先垫齐 tank/engage 前排开团底座**！绝不允许前四手选满脆皮软辅再抓战士位去选慎/赛恩坐牢！`,
        `3. 双向问责：若你无视队员明确标注的 🚫拒拿坐牢英雄（avoidPicks）或 ⚠️伪高胜率坐牢陷阱强行锁下被动工具人导致该路崩盘，赛后复盘将直接判定为主教练 BP 失职。`,
        `\n[己方 5 名队员完整档案]\n${summarizeDossier(dossiers[side], { includePrivate: true })}`,
        wishLines ? `\n[赛前 5 名队员请愿与拒选红线]\n${wishLines}` : '',
        `\n[对手 5 名队员公开情报]\n${summarizeDossier(dossiers[opp])}`,
        `\n[历史教练备忘录]\n${summarizeMemory(coachMemories?.[side], dossiers[side])}`,
        `\n请只输出严格 JSON（不加代码块）：`,
        `{"coreAxis":"TOP_CARRY_131|MID_JG_DIVE|BOT_HYPER_FRONT2BACK|MULTI_FLEX_SKIRMISH","strongSide":"top|mid|bot","counterPickSeat":"${sideSeats.join('|')}","frontlineProviderSeats":["1-2个负责在前3手垫好前排与开团的席位如${sideSeats[1]},${sideSeats[4]}"],"earlyPicksPlan":"1-2句明确前3手先抢什么位置垫好前排/节奏底座以解放后手康特位","banFocus":["2-4个保护我方建队主轴的必Ban目标"],"rationale":"1-2句建队主轴依据（引用队员流派刀差/代码专精/请愿）"}`,
      ]
        .filter(Boolean)
        .join('\n');
      const t0 = Date.now();
      try {
        const res = await trackingClient.complete({
          slot: coachSlots[side],
          side,
          speaker: 'coach',
          operation: 'bp_blueprint',
          messages: [{ role: 'user', content: bpPrompt }],
          reasoningEffort: 'low',
        });
        const obj = extractJsonObject(res.content);
        const rawAxis = String(obj.coreAxis ?? '');
        const coreAxis: DraftBlueprint['coreAxis'] =
          rawAxis === 'TOP_CARRY_131' || rawAxis === 'MID_JG_DIVE' || rawAxis === 'MULTI_FLEX_SKIRMISH'
            ? rawAxis
            : 'BOT_HYPER_FRONT2BACK';
        const strongSide: DraftBlueprint['strongSide'] =
          obj.strongSide === 'top' || obj.strongSide === 'mid' || obj.strongSide === 'bot'
            ? obj.strongSide
            : coreAxis === 'TOP_CARRY_131'
              ? 'top'
              : coreAxis === 'MID_JG_DIVE'
                ? 'mid'
                : 'bot';
        const rawCounter = String(obj.counterPickSeat ?? '').trim().toUpperCase() as SeatId;
        const counterPickSeat: SeatId = (sideSeats as readonly SeatId[]).includes(rawCounter) ? rawCounter : sideSeats[0]!;
        const rawFront = Array.isArray(obj.frontlineProviderSeats)
          ? obj.frontlineProviderSeats
              .map((x) => String(x).trim().toUpperCase() as SeatId)
              .filter((s) => (sideSeats as readonly SeatId[]).includes(s))
          : [];
        const frontlineProviderSeats = rawFront.length ? [...new Set(rawFront)].slice(0, 3) : [sideSeats[1]!, sideSeats[4]!];
        return {
          side,
          squadName: squadNames[side],
          coachModel: res.model,
          coreAxis,
          strongSide,
          counterPickSeat,
          frontlineProviderSeats,
          earlyPicksPlan:
            typeof obj.earlyPicksPlan === 'string' && obj.earlyPicksPlan.trim()
              ? obj.earlyPicksPlan.trim().slice(0, 240)
              : `前3手由 ${frontlineProviderSeats.join('/')} 优先垫齐前排开团底座，保留 ${counterPickSeat} 后手康特位。`,
          banFocus: clampStringList(obj.banFocus, 4, 48, []),
          rationale:
            typeof obj.rationale === 'string' && obj.rationale.trim()
              ? obj.rationale.trim().slice(0, 240)
              : '结合队员真实流派对线统治力与请愿锁定建队主轴。',
          latencyMs: res.latencyMs,
          fallbackUsed: false,
        };
      } catch {
        return {
          side,
          squadName: squadNames[side],
          coachModel: 'fallback',
          coreAxis: 'MULTI_FLEX_SKIRMISH',
          strongSide: 'top',
          counterPickSeat: sideSeats[0]!,
          frontlineProviderSeats: [sideSeats[1]!, sideSeats[4]!],
          earlyPicksPlan: `前3手由 ${sideSeats[1]}/${sideSeats[4]} 优先立住前排开团，保留 ${sideSeats[0]} 后手康特。`,
          banFocus: [],
          rationale: '默认双前排野辅底座解放边路后手康特。',
          latencyMs: Date.now() - t0,
          fallbackUsed: true,
        };
      }
    });
    const [bBp, rBp] = await Promise.all(bpJobs);
    blueprints = { blue: bBp!, red: rBp! };
  }

  // ---------- Phase 1: Strictly Serial 20-Step Alternating BP with Continuous Head Coach Threads ----------
  const coachThreads: Record<Side, WarRoomMessage[]> = { blue: [], red: [] };
  for (const side of ['blue', 'red'] as const) {
    const opp = otherSide(side);
    const sideRested = [...new Set(dossiers[side].flatMap((d) => d.restedChampions ?? []))];
    const wishText = wishlists[side]
      .map(
        (w) =>
          `${w.seatId}(${w.role}): 想玩=[${w.wantPicks.join(',')}]${w.counterOnlyPicks?.length ? ` 后手康特刀=[${w.counterOnlyPicks.join(',')}]` : ''}${w.avoidPicks?.length ? ` 🚫明确拒拿坐牢=[${w.avoidPicks.join(',')}]` : ''} 怕Ban=[${w.wantBans.join(',')}] 摇摆意愿=[${w.flexOffers.join(',')}] 诉求=${w.resourceDemand} | "${w.pitch}"`,
      )
      .join('\n');
    const ownBlueprint = blueprints?.[side];
    const blueprintBlock = ownBlueprint
      ? [
          `[本局你已锁定的建队主轴蓝图（20 步 BP 与最终 CoachPlaybook 必须严格贯彻！）]`,
          `- 核心主轴: ${ownBlueprint.coreAxis} | 预设强侧: ${ownBlueprint.strongSide} | 预留后手康特席位: ${ownBlueprint.counterPickSeat}(${roleOf(ownBlueprint.counterPickSeat)})`,
          `- 前排开团底座承担席位: [${ownBlueprint.frontlineProviderSeats.map((s) => `${s}(${roleOf(s)})`).join(', ')}]`,
          `- 前3手选人铁律: ${ownBlueprint.earlyPicksPlan}`,
          ownBlueprint.banFocus.length ? `- 重点护航Ban: ${ownBlueprint.banFocus.join(', ')}` : '',
          `- 建队依据: ${ownBlueprint.rationale}`,
        ]
          .filter(Boolean)
          .join('\n')
      : '';
    coachThreads[side].push({
      role: 'system',
      content: [
        `你是《AI MOBA S16》${squadNames[side]} 队（本局${side === 'blue' ? '蓝方(左下SW)' : '红方(右上NE)'} · **${side === firstPickSide ? 'BP先选先Ban（一抢权）' : 'BP后选后手（五楼康特权）'}**）的独立主教练，${coachOnly ? '直接根据队员档案、历史战绩和当前盘面完成 BP。' : '负责主持 6 人语音室 BP 博弈与最终拍板。'}`,
        `核心规则：`,
        `1. 5 名选手固定各自位置（${seatsForSide(side).map((s) => `${s}=${roleOf(s)}`).join(', ')}），选手不换路；“摇摆位”指摇摆英雄（带 * 标记）在选人阶段先抢在手不锁归属，等 10 英雄全亮后再把摇摆英雄分给最克制对手对位的固定席位！`,
        `2. 严格 20 步无畏征召（本局顺位由 **${firstPickSide === 'blue' ? '蓝方' : '红方'}先选先Ban**，**${firstPickSide === 'blue' ? '红方' : '蓝方'}拥有最终五楼康特**；前序局已选英雄本局不可再选，但可 Ban）；注意互相抢 Ban、以抢代 Ban、AP/AD 伤害结构均衡、开团/前排/保排完整性，以及前期小龙与上半区资源的取舍。${S16_PIT_BRIEF}`,
        coachOnly
          ? sideRested.length
            ? `3. 【本轮训练赛英雄池拓展轮休】我方上轮高频熟手 [${sideRested.join(',')}] 本轮轮休不可自选（仍可正常针对对手 Ban），请围绕队员未练熟的本分路高适配英雄与新阵容体系积极试阵，严禁吃老本！`
            : ''
          : isScrimLab
            ? `3. 【队内今日试阵共识】本局是我们自己的高强度**训练赛试阵（Scrim Lab）**，核心目标是**拓宽己方英雄池、演练清晰的新战术主题（如上核战士单带、野核提速、Poke 拉扯、多核摇摆）、实测低样本潜力股与 166 新池英雄的实战上限**！己方档案里标注为「今日优先让位」的老绝活已经够打正赛全局 BO5，今天尽量把出场机会让给新英雄；且前轮（1–3 手）避免过早裸亮笨重单防肉坦白送对手五楼康特位。注意：**你绝不知道对手今天怎么选，对手随时可能掏出任何招牌强势英雄与你真打**，所有 Ban 位与反制判断必须照常按真实职业比赛严肃博弈！面对队员分歧时，请以“训练赛试阵价值 + 阵容上限与化学反应”说服或裁决队员。`
            : `3. 当队员在语音室出现分歧（例如争抢摇摆英雄、保上/保下冲突、或要选历史低胜率地雷英雄）时，你必须结合多代训练赛真实胜率数据权衡全队大局后一锤定音，并在 addressedDisagreement 与 coachCall 里明确引用胜率数据说服或驳回队员！`,
        `4. 每次回复只输出严格 JSON（不加代码块）。`,
        `\n${COACH_DRAFT_DOCTRINE}`,
        scoutingBrief ? `\n${scoutingBrief}` : '',
        teamScrimBriefs?.[side] ? `\n${teamScrimBriefs[side]}` : '',
        preDraftSelection
          ? `\n[赛前抛硬币与选边/先后手博弈结果]\n硬币胜者=${preDraftSelection.coinWinner}；${preDraftSelection.winnerDecision.squad} 先行使「${preDraftSelection.winnerDecision.choiceType === 'side' ? '选边权' : 'BP先后手权'}」（${preDraftSelection.winnerDecision.mapSide ?? preDraftSelection.winnerDecision.draftOrder}：「${preDraftSelection.winnerDecision.rationale}」）；${preDraftSelection.loserDecision.squad} 反手行使另一项权利（${preDraftSelection.loserDecision.mapSide ?? preDraftSelection.loserDecision.draftOrder}：「${preDraftSelection.loserDecision.rationale}」）。最终：蓝方=${preDraftSelection.blueSquad}、红方=${preDraftSelection.redSquad}、先选一抢=${preDraftSelection.firstPickSquad}(${preDraftSelection.firstPickSide})。`
          : '',
        `\n[己方 5 名队员档案]\n${summarizeDossier(dossiers[side], { includePrivate: true })}`,
        `\n[对手 5 名队员公开历史情报]\n${summarizeDossier(dossiers[opp])}`,
        `\n[你的教练备忘录（历史复盘沉淀）]\n${summarizeMemory(coachMemories?.[side], dossiers[side])}`,
        priorSeriesSummary ? `\n[本 BO5 前序战况]\n${priorSeriesSummary}` : '',
        intermissionPlans?.[side] ? `\n${formatIntermissionBlock(intermissionPlans[side], false)}` : '',
        blueprintBlock ? `\n${blueprintBlock}` : '',
        wishText ? `\n[赛前 5 名队员语音请愿与拒选红线（双向问责：违背队员明确流派强项/拒选红线导致该路落败将记为主教练 BP 失职！）]\n${wishText}` : '',
        `\n[${catalog.length} 英雄全维数值与曲线索引 slug:roles(*=摇摆)|伤害|曲线(early/mid/late/balanced)|RNG射程|HP1-18/AR18|大招冷却|机制乘区标签]\n${compactIndex}`,
      ]
        .filter(Boolean)
        .join('\n'),
    });
  }

  const used = new Set<string>();
  const selections: DraftSelection[] = [];
  const pendingPicks: Record<Side, PendingSidePick[]> = { blue: [], red: [] };
  const specsBySlug = new Map(catalog.map(h => [h.slug, h]));
  const pickedSpecs = (team: Side) => pendingPicks[team].map(p => ({
    spec: specsBySlug.get(p.championId)!,
    roles: p.lockedSeat ? [roleOf(p.lockedSeat)] : p.intendedRoles,
  }));
  const turns: BpVoiceRoomTurn[] = [];
  let totalDisagreements = 0;
  let totalClashes = 0;
  let totalSpokenPitches = 0;
  let totalSilentSeats = 0;
  let fallbackTurns = 0;
  const clashCountBySide: Record<Side, number> = { blue: 0, red: 0 };
  const maxClashesPerSide = coachOnly ? 0 : mode === 'tournament_bo5' ? 5 : 3;
  const lastNotifiedSelectionIndex: Record<Side, number> = { blue: 0, red: 0 };
  const lastCoachCall: Record<Side, string> = { blue: '', red: '' };

  for (const step of activeSteps) {
    const state: DraftState = DraftStateSchema.parse({ gameNumber, fearlessDraft, ...firstPickField, history, selections });
    const side = step.side;
    const unlockedUnused = catalog.filter((h) => !used.has(h.slug) && !locked.has(h.slug));
    const rawAvailable =
      unlockedUnused.length >= activeSteps.length - selections.length
        ? unlockedUnused
        : catalog.filter((h) => !used.has(h.slug) && (step.action === 'ban' || !locked.has(h.slug)));
    const coachRestedSet =
      coachOnly && step.action === 'pick'
        ? new Set(dossiers[side].flatMap((d) => d.restedChampions ?? []))
        : undefined;
    const restedFiltered =
      coachRestedSet && coachRestedSet.size > 0
        ? rawAvailable.filter((h) => !coachRestedSet.has(h.slug))
        : rawAvailable;
    const available = restedFiltered.length >= 25 ? restedFiltered : rawAvailable;
    const sideSeats = seatsForSide(side);
    const ownPicked = pickedSpecs(side);
    const enemyPicked = selections.filter(s => s.side !== side && s.action === 'pick').map(s => {
      const spec = specsBySlug.get(s.championId)!;
      return { spec, roles: championRolesAndTags(spec).roles };
    });
    const pickRecommendationsFor = (openRoles: readonly LaneRole[], disallowedByRole: ReadonlyMap<LaneRole, ReadonlySet<string>>) => {
      const options = { available, openRoles, disallowedByRole, limit: 5 };
      const partners = rankSynergyPartnersForDraft({ ...options, picked: ownPicked });
      const counters = rankCounterPicksAgainstLineup({ ...options, enemyPicked: enemyPicked.map(p => p.spec) });
      return {
        partners,
        counters,
        text: [
          formatDraftRanking('队友原语搭配', partners),
          formatDraftRanking('敌阵原语反制', counters),
        ].filter(Boolean).join('\n'),
      };
    };
    const availSet = new Set(available.map((h) => h.slug));
    const oppSide = otherSide(side);
    const oppLockedRoles = new Set<LaneRole>(
      enemyPicked.filter((p) => p.roles.length === 1).map((p) => p.roles[0]!),
    );
    const oppOpenRoles = LANE_ROLES.filter((r) => !oppLockedRoles.has(r));
    const oppOpenThreatByRole = new Map<LaneRole, string[]>();
    const oppOpenThreats = dossiers[oppSide]
      .filter((d) => !oppLockedRoles.has(d.role))
      .map((d) => {
        const badSet = new Set((d.struggledChampions ?? []).map((c) => c.championId));
        const reds = d.topChampions
          .filter((c) => availSet.has(c.championId) && !badSet.has(c.championId) && isRoleCompatibleForDossier(c.championId, d.role))
          .slice(0, 3);
        if (reds.length) oppOpenThreatByRole.set(d.role, reds.map((c) => c.championId));
        return reds.length ? `${d.seatId}(${d.role}):${reds.map((c) => `${c.championId}(${c.wins}/${c.games})`).join(',')}` : '';
      })
      .filter(Boolean);
    const comboBreakRows = step.action === 'ban'
      ? rankOpponentComboBreakTargets({
          enemyPicked,
          enemyOpenRoles: oppOpenRoles,
          available: available.filter((h) => !locked.has(h.slug)),
          limit: 5,
        })
      : [];
    const comboBreakText = formatDraftRanking('敌方原语组合拆解', comboBreakRows);

    const lockedSeatToChamp = new Map<SeatId, string>();
    for (const p of pendingPicks[side]) {
      if (p.lockedSeat) lockedSeatToChamp.set(p.lockedSeat, p.championId);
    }
    const lockedSeatSet = new Set(lockedSeatToChamp.keys());
    const activeFlexes = pendingPicks[side].filter((p) => p.isFlex && !p.lockedSeat);
    const openSeats = sideSeats.filter((s) => !lockedSeatSet.has(s));

    // All 5 teammates stay live in the voice room (Silence-First: silent by default unless they genuinely want to speak!)
    const huddleTrigger = coachOnly ? undefined : describeVoiceRoomStep(step, selections.at(-1), wishlists[side], mode);
    const pitches: VoiceRoomPitch[] = [];
    const silentSeats: SeatId[] = [];
    const clashes: VoiceRoomClash[] = [];

    if (huddleTrigger) {
      const pitchSeats = sideSeats;
      const sideDossiers = new Map(dossiers[side].map((d) => [d.seatId, d]));
      const boardText = formatSelectionsBoard(selections);
      const flexText = activeFlexes.length
        ? activeFlexes.map((f) => `${f.championId}(摇摆:${f.intendedRoles.join('/')})`).join(', ')
        : '无';
      const ownSideLabel = side === 'blue' ? '蓝方' : '红方';
      const oppSideLabel = side === 'blue' ? '红方' : '蓝方';
      const ownPicksList = selections.filter((s) => s.side === side && s.action === 'pick').map((s) => s.championId);
      const oppPicksList = selections.filter((s) => s.side !== side && s.action === 'pick').map((s) => s.championId);
      const prevCoachNote = lastCoachCall[side] ? `主教练上一手语音预告: "${lastCoachCall[side]}"` : '';

      const pitchResults = await Promise.all(
        pitchSeats.map(async (seat): Promise<{ seat: SeatId; pitch: VoiceRoomPitch | null }> => {
          const d = sideDossiers.get(seat)!;
          const myLockedChamp = lockedSeatToChamp.get(seat);
          const seatStatus = myLockedChamp
            ? `已锁英雄=${myLockedChamp}（已选完，仅在发现关键配合/防克制/针对Ban隐患时才开麦，否则默认沉默）`
            : '尚未锁人';
          const ownWish = wishlists[side].find((w) => w.seatId === seat);
          const ownRested = isScrimLab && d.restedChampions?.length ? new Set(d.restedChampions) : undefined;
          const cleanSpecs = cleanRoleSpecialists(d);
          const badSet = new Set((d.struggledChampions ?? []).map((c) => c.championId));
          const ownTopAvailable = d.topChampions.filter(
            (c) => availSet.has(c.championId) && !badSet.has(c.championId) && !(ownRested?.has(c.championId)) && isRoleCompatibleForDossier(c.championId, d.role),
          );
          const ownTopText = ownTopAvailable.length
            ? ` | ✅高胜率红榜=[${ownTopAvailable.slice(0, 5).map((c) => `${c.championId}:${c.wins}W/${c.games}G${c.kda !== undefined ? `(KDA ${c.kda})` : ''}`).join(',')}]`
            : '';
          const ownBadText = d.struggledChampions?.length
            ? ` | 🚫连败慎选=[${d.struggledChampions.slice(0, 4).map((c) => `${c.championId}:${c.wins}W/${c.games}G`).join(',')}]`
            : '';
          const roleRecs = step.action === 'pick' && !myLockedChamp
            ? pickRecommendationsFor([d.role], new Map([[d.role, new Set([...badSet, ...(ownRested ?? [])])]]))
            : undefined;
          const roleSynergyHint = step.action === 'ban'
            ? [
                oppOpenThreats.length ? `[对手未锁路高危红榜] ${oppOpenThreats.join(' | ')}` : '',
                comboBreakText,
              ].filter(Boolean).join('\n')
            : roleRecs?.text ?? '';

          const shortCandidates = (() => {
            const ordered: string[] = [];
            const pushUnique = (slug: string | undefined) => {
              if (slug && availSet.has(slug) && !ordered.includes(slug)) ordered.push(slug);
            };
            if (step.action === 'ban') {
              for (const slug of oppOpenThreatByRole.get(d.role) ?? []) pushUnique(slug);
              for (const row of comboBreakRows) pushUnique(row.championId);
              for (const slugs of oppOpenThreatByRole.values()) for (const slug of slugs) pushUnique(slug);
              for (const slug of ownWish?.wantBans ?? []) pushUnique(slug);
              const laneThreats = [...available]
                .filter((h) => !locked.has(h.slug) && ((lolLaneAffinity(h.slug, d.role) ?? 0) >= 65 || oppOpenRoles.some((r) => (lolLaneAffinity(h.slug, r) ?? 0) >= 80)))
                .sort((a, b) => (lolLaneAffinity(b.slug, d.role) ?? 0) - (lolLaneAffinity(a.slug, d.role) ?? 0));
              for (const h of laneThreats) {
                pushUnique(h.slug);
                if (ordered.length >= 36) break;
              }
              return ordered;
            }
            const allowedPick = (slug: string) => availSet.has(slug) && !(ownRested?.has(slug)) && !badSet.has(slug);
            for (const c of ownTopAvailable) if (allowedPick(c.championId)) pushUnique(c.championId);
            for (const r of roleRecs?.partners ?? []) if (allowedPick(r.championId)) pushUnique(r.championId);
            for (const r of roleRecs?.counters ?? []) if (allowedPick(r.championId)) pushUnique(r.championId);
            for (const slug of [...(ownWish?.wantPicks ?? []), ...(ownWish?.flexOffers ?? []), ...cleanSpecs]) {
              if (allowedPick(slug)) pushUnique(slug);
            }
            const roleFits = [...available]
              .filter(
                (h) =>
                  allowedPick(h.slug) &&
                  ((lolLaneAffinity(h.slug, d.role) ?? 0) >= 60 || cleanSpecs.includes(h.slug) || Boolean(LOL_FLEX_ROLES[h.slug])),
              )
              .sort((a, b) => (lolLaneAffinity(b.slug, d.role) ?? 0) - (lolLaneAffinity(a.slug, d.role) ?? 0));
            for (const h of roleFits) {
              pushUnique(h.slug);
              if (ordered.length >= 45) break;
            }
            return ordered;
          })();
          const ownSpecsText = (ownRested ? cleanSpecs.filter((s) => !ownRested.has(s)) : cleanSpecs).slice(0, 8).join(',');
          const wishSummary = [
            ownWish?.wantPicks.length ? `你赛前请愿想练=[${ownWish.wantPicks.join(',')}]` : '',
            ownWish?.wantBans.length ? `你赛前怕对面拿=[${ownWish.wantBans.join(',')}]` : '',
          ].filter(Boolean).join(' | ');
          const prompt = [
            `[战队30秒BP语音室${isScrimLab ? ' · 训练赛试阵' : ''} | 你属于 ${squadNames[side]}（本局${ownSideLabel}） | 席位: ${seat}(${d.role}, ${seatStatus}) | Step ${step.step}/20 轮到我方${ownSideLabel} ${step.action.toUpperCase()} | ${huddleTrigger}]`,
            rolePersonaHint(d.role),
            `你的专精池: [${ownSpecsText}]${ownTopText}${ownBadText}${wishSummary ? ` | ${wishSummary}` : ''}`,
            isScrimLab && d.privateScrimNote ? `[队内今日试阵提示] ${d.privateScrimNote}（本局优先演练新体系与低样本/新池英雄，勿提议让队友或自己退回已让位老绝活；Ban 位则照常针对对手真威胁）` : '',
            isScrimLab && teamScrimBriefs?.[side] ? teamScrimBriefs[side] : '',
            `我方(${ownSideLabel})已选: [${ownPicksList.join(',')}] | 对手(${oppSideLabel})已选: [${oppPicksList.join(',')}]`,
            roleSynergyHint,
            prevCoachNote,
            `当前盘面:\n${boardText}`,
            `我方待定摇摆: ${flexText} | 未锁席位: [${openSeats.map((s) => `${s}(${roleOf(s)})`).join(',')}]`,
            `重点候选: ${shortCandidates.join(', ')}`,
            `发言原则（沉默优先）：你在全队语音室旁听。如果当前这手与你无关、或你认可教练/队友现有方向、没有新的实质异议或关键提醒，请直接保持沉默只返回 {"speak":false}（不要附议、不要复读赞同、不要客套）！只有当你真想抢英雄/抢摇摆、明确反对现有方向、或发现对手致命克制/必Ban破绽时才开麦。`,
            `只输出严格 JSON（二选一）：`,
            `沉默 -> {"speak":false}`,
            `开麦 -> {"speak":true,"stance":"propose|object|flex_claim|warn","championId":"可选合法slug","flexRoles":["摇摆时填多个lane"],"reason":"1-2句有锋芒的中文语音室发言"}`,
          ]
            .filter(Boolean)
            .join('\n');
          try {
            const res = await trackingClient.complete({
              slot: playerSlots[seat],
              side,
              speaker: seat,
              operation: 'bp_discuss',
              messages: [{ role: 'user', content: prompt }],
              reasoningEffort: 'low',
            });
            const obj = extractJsonObject(res.content);
            if (obj.speak === false) return { seat, pitch: null };
            const rawStance = String(obj.stance ?? '').trim().toLowerCase();
            const rawReason = typeof obj.reason === 'string' ? obj.reason.trim() : '';
            // Treat empty reasons or pure "agree" echoes without concrete objection as silence.
            if (obj.speak !== true && (!rawReason || rawStance === 'agree')) return { seat, pitch: null };
            if (rawStance === 'agree' && !obj.championId) return { seat, pitch: null };
            const stance: VoiceRoomPitch['stance'] =
              rawStance === 'object' || rawStance === 'flex_claim' || rawStance === 'warn' ? rawStance : 'propose';
            const champ = resolveCandidateSlug(obj.championId, available);
            const flexRoles = parseRoles(obj.flexRoles, []);
            return {
              seat,
              pitch: {
                seatId: seat,
                role: d.role,
                stance,
                ...(champ ? { championId: champ } : {}),
                ...(flexRoles.length ? { flexRoles } : {}),
                reason: rawReason ? rawReason.slice(0, 160) : '建议优先锁定团队关键点。',
                model: res.model,
                latencyMs: res.latencyMs,
              },
            };
          } catch {
            return { seat, pitch: null };
          }
        }),
      );
      for (const r of pitchResults) {
        if (r.pitch) {
          pitches.push(r.pitch);
          totalSpokenPitches++;
        } else {
          silentSeats.push(r.seat);
          totalSilentSeats++;
        }
      }

      // Check for genuine disagreement -> at most 1 clash round between disagreeing teammates!
      const conflict = detectDisagreement(pitches);
      if (conflict.hasConflict) {
        totalDisagreements++;
        if (clashCountBySide[side] < maxClashesPerSide) {
          clashCountBySide[side]++;
          totalClashes++;
          const pitchTranscript = pitches
            .map((p) => `${p.seatId}(${p.role})[${p.stance}${p.championId ? ':' + p.championId : ''}]: "${p.reason}"`)
            .join('\n');
          const clashResults = await Promise.all(
            conflict.seats.map(async (seat): Promise<VoiceRoomClash | null> => {
              const d = sideDossiers.get(seat)!;
              const others = conflict.seats.filter((s) => s !== seat);
              const prompt = [
                `[语音室分歧交锋${isScrimLab ? ' · 训练赛试阵' : ''} | ${squadNames[side]} | Step ${step.step} ${step.action.toUpperCase()}]`,
                rolePersonaHint(d.role),
                isScrimLab && d.privateScrimNote ? `[队内今日试阵提示] ${d.privateScrimNote}（请围绕本局试阵新体系与阵容上限争辩，勿退回已让位老绝活）` : '',
                `刚刚队友们在语音室里出现了分歧（${conflict.summary}）：\n${pitchTranscript}`,
                `请你用 1-2 句直球中文回应 ${others.join('/')}（坚持己见 insist / 折中提摇摆 compromise / 让步 yield），供主教练最终裁决。只输出严格 JSON：`,
                `{"stance":"insist|compromise|yield","championId":"可选slug","message":"1-2句回应队友的话"}`,
              ]
                .filter(Boolean)
                .join('\n');
              try {
                const res = await trackingClient.complete({
                  slot: playerSlots[seat],
                  side,
                  speaker: seat,
                  operation: 'bp_clash',
                  messages: [{ role: 'user', content: prompt }],
                  reasoningEffort: 'low',
                });
                const obj = extractJsonObject(res.content);
                const st = String(obj.stance ?? 'compromise');
                const stance: VoiceRoomClash['stance'] = st === 'insist' || st === 'yield' ? st : 'compromise';
                const champ = resolveCandidateSlug(obj.championId, available);
                return {
                  seatId: seat,
                  role: d.role,
                  replyToSeats: others,
                  stance,
                  ...(champ ? { championId: champ } : {}),
                  message: typeof obj.message === 'string' && obj.message.trim() ? obj.message.trim().slice(0, 160) : '我尊重主教练最终决定。',
                  model: res.model,
                  latencyMs: res.latencyMs,
                };
              } catch {
                return null;
              }
            }),
          );
          for (const c of clashResults) if (c) clashes.push(c);
        }
      }
    }

    // Head Coach incremental turn in continuous multi-turn session
    const newEvents = selections.slice(lastNotifiedSelectionIndex[side]);
    lastNotifiedSelectionIndex[side] = selections.length;
    const deltaText = newEvents.length
      ? newEvents.map((e) => `Step ${e.step} ${e.side === 'blue' ? '蓝方' : '红方'} ${e.action.toUpperCase()} -> ${e.championId}`).join('\n')
      : '(BP 开局首手)';
    const voiceSummary = [
      pitches.length
        ? `[本手开麦队员意见${silentSeats.length ? `（其余 ${silentSeats.join('/')} 选择沉默）` : ''}]\n` +
          pitches.map((p) => `- ${p.seatId}(${p.role})[${p.stance}${p.championId ? ':' + p.championId : ''}]: ${p.reason}`).join('\n')
        : huddleTrigger
          ? `[本手语音室] 队内五名队员均选择沉默（认可当前计划/无异议），请直接拍板落子。`
          : '',
      clashes.length
        ? `[队内分歧交锋]\n` +
          clashes.map((c) => `- ${c.seatId}(${c.role})[${c.stance}${c.championId ? ':' + c.championId : ''}]: ${c.message}`).join('\n')
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    const ownPicksText = pendingPicks[side].length
      ? pendingPicks[side]
          .map((p) => `${p.championId}(${p.isFlex ? '摇摆:' + p.intendedRoles.join('/') : p.lockedSeat ?? p.intendedRoles.join('/')})`)
          .join(', ')
      : '无';

    const openRoleList = openSeats.map((s) => `${s}=${roleOf(s)}`).join(', ');
    const availSlugsText = available.map((h) => h.slug).join(',');
    const liveGuidance = (() => {
      const ownPickedSlugs = pendingPicks[side].map((p) => p.championId);
      const oppPickedSlugs = selections.filter((s) => s.side === oppSide && s.action === 'pick').map((s) => s.championId);
      const ownProf = summarizeLineupProfile(ownPickedSlugs, catalog);
      const oppProf = summarizeLineupProfile(oppPickedSlugs, catalog);

      if (step.action === 'ban') {
        const banPinchAlerts: string[] = [];
        if (step.round === 2) {
          if (oppProf.frontline === 0) banPinchAlerts.push('对手前3手 0 前排！优先掐断其未锁分路的高胜率坦克/重装开团点');
          if (ownProf.tanks >= 2 && oppProf.shred === 0) banPinchAlerts.push('我方已筑双前排且对手 0 真伤/百分比削坦！优先Ban掉其未锁路的 pctHp/trueDmg 削坦核');
          if (oppProf.ap === 0 && oppProf.mix === 0) banPinchAlerts.push('对手目前纯AD缺法伤！优先掐断其未锁路的AP主力迫使其纯菜刀');
          if (oppProf.ad === 0 && oppProf.mix === 0) banPinchAlerts.push('对手目前纯AP缺持续物理DPS！优先掐断其未锁路的高胜率AD核');
          if (oppProf.hyper >= 1 && oppProf.peel === 0) banPinchAlerts.push('对手已亮后期大核但尚未补保排！可Ban掉其高保护能力候选');
        }
        return [
          oppOpenThreats.length
            ? `[实时Ban位精准导航] 优先针对对手**尚未锁人分路**的高胜率红榜威胁（严禁浪费Ban位在对手已锁死分路）：${oppOpenThreats.join(' | ')}`
            : '',
          comboBreakText,
          oppProf.count > 0 ? `[敌我已亮曲线与阵容快照] 我方(${ownProf.count}人): ${ownProf.brief} || 对手(${oppProf.count}人): ${oppProf.brief}` : '',
          banPinchAlerts.length ? `[二轮卡阵容/断曲线博弈提示] ${banPinchAlerts.join('；')}` : '',
        ]
          .filter(Boolean)
          .join('\n');
      }

      const openRoles = openSeats.map((s) => roleOf(s));
      const badByRole = new Map<LaneRole, Set<string>>();
      for (const d of dossiers[side]) {
        badByRole.set(d.role, new Set((d.struggledChampions ?? []).map((c) => c.championId)));
      }
      const recommendations = pickRecommendationsFor(openRoles, badByRole).text;
      const alerts: string[] = [];
      const picksLeft = 5 - ownProf.count;
      if (ownProf.count >= 2 && ownProf.late >= 2 && ownProf.early === 0) {
        alerts.push('⚠️曲线警报：我方已拿>=2个后期(late)核且前期(early)=0！本手必须补 early/mid 强势线权或节奏英雄护航6:00小龙与8:00巢虫，严禁再叠第3个后期坐牢位');
      }
      if (ownProf.count >= 3 && ownProf.early >= 2 && ownProf.late === 0 && ownProf.hyper === 0) {
        alerts.push('⚠️曲线警报：我方偏纯前期进攻尚无后期大核兜底，剩余选人需补足稳定团战持续DPS或中期强推进转大龙终结能力');
      }
      if (picksLeft <= 2 && ownProf.frontline === 0) {
        alerts.push('🚨阵容缺口：我方当前 0 前排(tank/bruiser)！剩余选人必须补足高身板前排承伤（否则20m无法扛955码大龙且无人探视野）');
      }
      if (picksLeft <= 2 && ownProf.engage === 0) {
        alerts.push('🚨阵容缺口：我方当前 0 硬控开团(engage)！剩余选人必须补稳定先手开团或强留人控制');
      }
      if (picksLeft <= 2 && ownProf.ap === 0 && ownProf.mix === 0) {
        alerts.push('🚨伤害乘区缺口：我方当前 0 AP 魔法威胁！必须补稳定AP/混伤英雄，严禁纯菜刀送对手叠护甲');
      }
      if (picksLeft <= 2 && ownProf.ad === 0 && ownProf.mix === 0) {
        alerts.push('🚨伤害乘区缺口：我方当前 0 持续AD物理输出！必须补稳定AD核心保障拆塔与打龙效率');
      }
      if (picksLeft <= 2 && ownProf.waveclear === 0) {
        alerts.push('⚠️兵线缺口：我方缺乏远程AOE清线(wave)，需补远程清线点防巢虫速推与守高地');
      }
      if (picksLeft <= 2 && ownProf.maxRng < 550 && openSeats.some((s) => roleOf(s) === 'bot' || roleOf(s) === 'mid')) {
        alerts.push(`⚠️手长警报：我方当前最长射程仅 RNG=${ownProf.maxRng}，双C需补 RNG>=550 远程输出保障安全点塔与拉扯`);
      }
      if (oppProf.tanks >= 2 && ownProf.shred === 0) {
        alerts.push(`🚨数值削坦警报：对手已亮 ${oppProf.tanks} 名高血量坦克/重装前排(均HP18=${oppProf.avgHp18})，而我方真伤/百分比削坦=0！本手或末手必须优先选带 trueDmg 或 pctHp 的削坦英雄`);
      }
      if (oppProf.divers >= 2 && ownProf.peel === 0 && ownProf.antiDash === 0) {
        alerts.push(`⚠️反突进警报：对手已亮 ${oppProf.divers} 名高机动突进/刺客，我方需补 antiDash/peel 反手控制或保排保护后排`);
      }

      const bp = blueprints?.[side];
      if (bp) {
        const unpickedFrontProviders = bp.frontlineProviderSeats.filter((s) => openSeats.includes(s));
        if (ownProf.count < 3 && ownProf.frontline < 2 && unpickedFrontProviders.length > 0 && openSeats.includes(bp.counterPickSeat)) {
          alerts.unshift(
            `🛡️建队主轴前置令(${bp.coreAxis})：已预留 ${bp.counterPickSeat}(${roleOf(bp.counterPickSeat)}) 后手康特亮剑位！当前前3手必须优先给 [${unpickedFrontProviders.map((s) => `${s}(${roleOf(s)})`).join('/')}] 锁下 tank/bruiser 前排与硬控开团底座，严禁前3手选满脆皮软辅导致末手抓 ${bp.counterPickSeat} 当肉盾坐牢`,
          );
        }
        if (picksLeft > 1 && openSeats.includes(bp.counterPickSeat) && side !== firstPickSide) {
          alerts.push(
            `🗡️五楼康特保护：我方握有 Step 20 终极五楼 Counter 权，除非以抢代Ban超级摇摆点，请把 ${bp.counterPickSeat}(${roleOf(bp.counterPickSeat)}) 留到 Step 20 针对对手已亮英雄一剑封喉`,
          );
        }
      }

      const openRedHints = dossiers[side]
        .filter((d) => openSeats.includes(d.seatId))
        .map((d) => {
          const badSet = new Set((d.struggledChampions ?? []).map((c) => c.championId));
          const trapSet = new Set((d.falseComfortTraps ?? []).map((c) => c.championId));
          const wish = wishlists[side].find((w) => w.seatId === d.seatId);
          const avoidSet = new Set(wish?.avoidPicks ?? []);
          const reds = d.topChampions
            .filter(
              (c) =>
                availSet.has(c.championId) &&
                !badSet.has(c.championId) &&
                !trapSet.has(c.championId) &&
                !avoidSet.has(c.championId) &&
                isRoleCompatibleForDossier(c.championId, d.role),
            )
            .slice(0, 4)
            .map((c) =>
              c.avgCsDiff10 !== undefined
                ? `${c.championId}(${c.wins}/${c.games},刀差${c.avgCsDiff10 >= 0 ? '+' : ''}${c.avgCsDiff10.toFixed(0)})`
                : `${c.championId}(${c.wins}/${c.games})`,
            );
          const blades = (d.counterBlades ?? [])
            .filter((c) => availSet.has(c.championId) && !avoidSet.has(c.championId))
            .slice(0, 3)
            .map((c) => `${c.championId}(康特刀,刀差+${(c.avgCsDiff10 ?? 0).toFixed(0)})`);
          const specs = cleanRoleSpecialists(d)
            .filter(
              (s) =>
                availSet.has(s) &&
                !avoidSet.has(s) &&
                !reds.some((r) => r.startsWith(s + '(')) &&
                !blades.some((b) => b.startsWith(s + '(')),
            )
            .slice(0, 4);
          const wishPicks = (wish?.wantPicks ?? [])
            .filter((s) => availSet.has(s) && !avoidSet.has(s))
            .slice(0, 3);
          const blacks = [
            ...(d.struggledChampions ?? []).filter((c) => availSet.has(c.championId)).slice(0, 3).map((c) => `${c.championId}(${c.wins}/${c.games})`),
            ...(d.falseComfortTraps ?? []).filter((c) => availSet.has(c.championId)).slice(0, 2).map((c) => `${c.championId}(伪胜率坐牢,刀差${(c.avgCsDiff10 ?? 0).toFixed(0)})`),
            ...[...avoidSet].filter((s) => availSet.has(s)).map((s) => `${s}(队员拒拿)`),
          ];
          const wishTag = wishPicks.length ? ` 🙋请愿[${wishPicks.join(',')}]` : '';
          return `${d.seatId}(${d.role}):✅[${[...reds, ...blades, ...specs].join(',') || '按专精与缺口选'}]${wishTag}${blacks.length ? ` 🚫禁盲拿[${blacks.join(',')}]` : ''}`;
        });

      return [
        `[实时六维阵容·数值·发力曲线·职业组合体检（剩余待选 ${picksLeft} 手）]`,
        `- 我方已选(${ownProf.count}人): ${ownProf.brief}`,
        `- 对手已亮(${oppProf.count}人 [${oppPickedSlugs.join(',') || '无'}]): ${oppProf.brief}`,
        recommendations,
        alerts.length ? `- 关键结构与数值告警: ${alerts.join(' ｜ ')}` : '- 结构状态：当前伤害乘区与曲线健康，请参考技能原语协同、对位射程/数值康特与红榜强点',
        `- 待补席位红黑榜: ${openRedHints.join(' ； ')}`,
      ]
        .filter(Boolean)
        .join('\n');
    })();

    const turnUserMsg = [
      `[新盘面动态]\n${deltaText}`,
      `[当前全盘]\n${formatSelectionsBoard(selections)}`,
      `我方已选: ${ownPicksText} | 待补席位: [${openRoleList}]`,
      liveGuidance,
      voiceSummary,
      `现在轮到你（${side === 'blue' ? '蓝方' : '红方'}主教练）拍板 **Step ${step.step}/20（第 ${step.round} 轮 ${step.action.toUpperCase()}）**。`,
      `合法可选 slug（必须严格从中选 1 个）: [${availSlugsText}]`,
      `只输出严格 JSON：`,
      `{"championId":"必须严格在合法列表中的1个slug","intendedRoles":["目标分路,摇摆英雄写多个"],"lockedSeat":${step.action === 'pick' ? '"明确归属席位如B1或摇摆留null"' : 'null'},"isFlex":${step.action === 'pick' ? 'true或false' : 'false'},"addressedDisagreement":"如有分歧简述裁决理由,否则空串","coachCall":"1句给全队的中文语音拍板指令"}`,
    ]
      .filter(Boolean)
      .join('\n');

    coachThreads[side].push({ role: 'user', content: turnUserMsg });

    let chosenSlug: string | undefined;
    let intendedRoles: LaneRole[] = [];
    let lockedSeat: SeatId | null = null;
    let isFlex = false;
    let addressedDisagreement: string | undefined;
    let coachCall = '';
    let coachModel = 'fallback';
    let fallbackUsed = false;
    let turnLatencyMs = 0;

    for (let tryIdx = 0; tryIdx < 2; tryIdx++) {
      try {
        const res = await trackingClient.complete({
          slot: coachSlots[side],
          side,
          speaker: 'coach',
          operation: 'bp_decide',
          messages: coachThreads[side],
          reasoningEffort: 'low',
        });
        turnLatencyMs += res.latencyMs;
        coachModel = res.model;
        const obj = extractJsonObject(res.content);
        const slug = resolveCandidateSlug(obj.championId, available);
        if (slug) {
          chosenSlug = slug;
          const spec = catalog.find((h) => h.slug === slug)!;
          const defaults = championRolesAndTags(spec);
          intendedRoles = parseRoles(obj.intendedRoles, defaults.roles);
          isFlex = step.action === 'pick' && (Boolean(obj.isFlex) || (defaults.isFlex && !obj.lockedSeat));
          const rawLocked = typeof obj.lockedSeat === 'string' ? obj.lockedSeat.trim().toUpperCase() : '';
          let resolvedSeat: SeatId | null =
            step.action === 'pick' &&
            !isFlex &&
            (sideSeats as readonly SeatId[]).includes(rawLocked as SeatId) &&
            !lockedSeatSet.has(rawLocked as SeatId)
              ? (rawLocked as SeatId)
              : null;
          if (step.action === 'pick' && !isFlex && !resolvedSeat && intendedRoles.length > 0) {
            const matched = sideSeats.find((s) => !lockedSeatSet.has(s) && roleOf(s) === intendedRoles[0]);
            if (matched) resolvedSeat = matched;
          }
          lockedSeat = resolvedSeat;
          addressedDisagreement =
            typeof obj.addressedDisagreement === 'string' && obj.addressedDisagreement.trim()
              ? obj.addressedDisagreement.trim().slice(0, 180)
              : undefined;
          coachCall =
            typeof obj.coachCall === 'string' && obj.coachCall.trim()
              ? obj.coachCall.trim().slice(0, 180)
              : `锁定 ${slug}。`;
          coachThreads[side].push({ role: 'assistant', content: res.content });
          break;
        }
        // Invalid slug -> single targeted repair inside the same thread
        coachThreads[side].push({ role: 'assistant', content: res.content });
        if (tryIdx === 0) {
          coachThreads[side].push({
            role: 'user',
            content: `刚才选择的 "${String(obj.championId)}" 不在合法可选池中（或已被无畏锁/已Ban/已选）。请严格从合法列表 [${availSlugsText}] 中重新返回 JSON。`,
          });
        }
      } catch {
        break;
      }
    }

    if (!chosenSlug) {
      fallbackUsed = true;
      fallbackTurns++;
      chosenSlug = await fallbackCoaches[side].selectChampion({ ...input, side, step, state, available, catalog });
      const spec = catalog.find((h) => h.slug === chosenSlug)!;
      intendedRoles = championRolesAndTags(spec).roles;
      coachCall = `[规则兜底] 锁定 ${chosenSlug}。`;
      coachThreads[side].push({
        role: 'assistant',
        content: JSON.stringify({ championId: chosenSlug, intendedRoles, isFlex: false, lockedSeat: null, coachCall }),
      });
    }

    selections.push({ ...step, championId: chosenSlug });
    used.add(chosenSlug);
    if (step.action === 'pick') {
      pendingPicks[side].push({
        championId: chosenSlug,
        intendedRoles,
        lockedSeat,
        isFlex,
      });
    }

    lastCoachCall[side] = coachCall;
    turns.push({
      step: step.step,
      round: step.round,
      side,
      action: step.action,
      ...(huddleTrigger ? { huddleTrigger } : {}),
      ...(silentSeats.length ? { silentSeats } : {}),
      pitches,
      clashes,
      championId: chosenSlug,
      intendedRoles,
      lockedSeat,
      isFlex,
      ...(addressedDisagreement ? { addressedDisagreement } : {}),
      coachCall,
      coachModel,
      fallbackUsed,
      latencyMs: turnLatencyMs,
    });
  }

  // ---------- Phase 2: Post-20-Step Final Distribution (Flex Hero -> Fixed Seats + 17 Keystones + Rune Pages + Summoners + Jungle Pet + Playbook) ----------
  const finalDraftState: DraftState = DraftStateSchema.parse({ gameNumber, fearlessDraft, ...firstPickField, history, selections });
  const bluePicks = selections.filter((s) => s.side === 'blue' && s.action === 'pick').map((s) => s.championId);
  const redPicks = selections.filter((s) => s.side === 'red' && s.action === 'pick').map((s) => s.championId);

  const provisionalMembers = (team: Side, picks: string[], opponents: string[], useTeamLocks: boolean) => {
    const locks = Object.fromEntries(pendingPicks[team].filter(p => p.lockedSeat).map(p => [p.lockedSeat!, p.championId]));
    const lineup = assignTeamLineup(team, picks, catalog, useTeamLocks ? locks : {}, opponents);
    return seatsForSide(team).map(seatId => ({
      seatId, role: roleOf(seatId), spec: specsBySlug.get(lineup[seatId].championId)!,
    }));
  };
  const distJobs = (['blue', 'red'] as const).map(async (side) => {
    const ownPicks = side === 'blue' ? bluePicks : redPicks;
    const oppPicks = side === 'blue' ? redPicks : bluePicks;
    const sideSeats = seatsForSide(side);
    const oppSeats = seatsForSide(otherSide(side));
    const jgSeat = sideSeats[1]!;

    const matrix = analyzeLineupTacticalMatrix(
      provisionalMembers(side, ownPicks, oppPicks, true),
      provisionalMembers(otherSide(side), oppPicks, ownPicks, false),
    );
    const ownFinalProf = summarizeLineupProfile(ownPicks, catalog);
    const oppFinalProf = summarizeLineupProfile(oppPicks, catalog);
    const counterStatHints: string[] = [];
    if (oppFinalProf.highSustain >= 2) counterStatHints.push('对手含>=2高回复回血点→主力输出建议配 anti_heal');
    if (oppFinalProf.tanks >= 2 || oppFinalProf.avgAr18 >= 112) counterStatHints.push('对手多高甲前排→物理C建议 armor_pen、法核建议 magic_pen');
    if (oppFinalProf.engage >= 3) counterStatHints.push('对手强开硬控密集→无位移双C建议 qss_tenacity 或 cleanse');
    if (oppFinalProf.divers >= 2) counterStatHints.push('对手多刺客/突进切后→法师可配 zhonya_rush、前排保排紧盯 priorityTargets');
    if (oppFinalProf.ap >= 3) counterStatHints.push('对手偏高魔伤→前排建议 mr_defense');
    if (oppFinalProf.ad >= 4) counterStatHints.push('对手偏纯物理菜刀→前排/战士建议 armor_defense');

    const finalPrompt = [
      `[10 英雄全部亮齐 — 最终摇摆分发、符文/召唤师技能与五维曲线咬合战术板拍板]`,
      `最终盘面:\n${formatSelectionsBoard(selections)}`,
      `我方 5 个已选英雄: [${ownPicks.join(', ')}] → ${ownFinalProf.brief}`,
      `对手 5 个已选英雄: [${oppPicks.join(', ')}] → ${oppFinalProf.brief}`,
      '[本局阵容原语级跨英雄协同执行矩阵]',
      `按已锁席位和摇摆预分路推演：${JSON.stringify(matrix)}`,
      '结合 emergentCombosZh 中的技能顺序、structuralWarningsZh 和对手阵容，决定 level1Plan、strongSide、weakSide、teamfightStyle、objectiveFocus、priorityTargets 与 seatDirectives；按席位评估 counterStats 和对线姿态。',
      counterStatHints.length ? `[基于对手真实数值的对策属性提示] ${counterStatHints.join('；')}` : '',
      `请你作为${side === 'blue' ? '蓝方' : '红方'}主教练，结合敌我 5v5 真实射程/身板数值与前中后期曲线对比，一次性敲定：`,
      `1. seatAssignments: 把我方 5 个英雄精准分配给 5 个固定席位（${sideSeats.map((s) => `${s}=${roleOf(s)}`).join(', ')}），彻底兑现摇摆英雄的对位射程与机制康特优势；`,
      `2. loadouts: 每席配 2 个不重复召唤师技能（合法池: ${SUMMONER_SPELL_LIST.join(',')}；${jgSeat} 必须带 smite，其余席位不能带 smite；边带抗压带 teleport，面对多硬控无位移C可带 cleanse，短手战士可带 ghost/ignite）、1 枚 S16 基石符文（合法池: ${KEYSTONE_IDS.join(',')}），以及 ${jgSeat} 的打野宠（${JUNGLE_PET_IDS.join('/')}）；`,
      ...coachRunePromptLines(sideSeats[0]!),
      `3. playbook（必须将语音室口头战术承诺 100% 转化为结构化字段传入局内 tick 0 沙箱，并与敌我发力曲线严丝合缝咬合！）: 完整 CoachPlaybook：`,
      `   - level1Plan: standard_guard|invade_top_jungle|invade_bot_jungle|late_ward_river；`,
      `   - jungleOpeningPlan（1:30–4:00 打野前期路线）: full_clear_to_strong_side[常规速四刷向强侧控河蟹] | level3_gank_strong_side[三级速抓强侧滚雪球] | early_counter_jungle[前期强势反野压制] | cover_weak_side_dive[反蹲保护弱侧防越塔] | rush_level6_power_spike[六级质变打野速刷升六]；`,
      `   - earlyObjectiveTrade（6:00 首龙与 8:00 唯一一波巢虫取舍）: contest_both[双线优势全争] | steal_one_grub_and_disengage[巢虫分抢1只即撤换视野，防硬接团灭] | trade_grubs_for_dragon[放巢虫稳控首龙叠龙魂] | trade_dragon_for_grubs[放首龙抢三巢虫推镀层] | concede_early_pits_for_plates[前期避战吃线吃塔皮保发育]；`,
      `   - strongSide / weakSide: strongSide 设为前期数值/手长占优或核心滚雪球路，weakSide 设为抗压或稳发育路（须为不同 top/mid/bot）；`,
      `   - teamfightStyle: front_to_back[双前排+长手大核+保排] | dive_backline[多突进强开冲后排] | poke_and_disengage[RNG>=600手长消耗拉扯] | split_1_3_1[强单带战士边路牵制]；`,
      `   - closingPosture（高地收官风险基调，吃满团灭零风险拆塔窗后的临界点决策）: disciplined_reset[稳健运营：吃完免费门牙窗后残血/敌复活<=6s全队同步撤退补给控龙] | calculated[均衡算计：免费窗必吃，仅双C长读秒且健康人数稳拆时一波] | aggressive_finish[嗜血终结：只要敌方清线双C未活且总DPS够，哪怕先活1-2坦克也全队强拆主堡赌一波]；`,
      `   - primaryEngageSeat / protectedCarrySeat: 同队席位（${sideSeats.join('/')}），分别指定本局一号先手/带球冲阵先锋席位与一号重点保排输出核心席位（选手可在 teamfight.js 中直接读取此字段置顶载荷投递与护盾保排目标！）；`,
      `   - objectiveFocus: herald_plates_first | dragon_soul_first | scale_for_late；`,
      `   - priorityTargets: 敌方席位 ${oppSeats.join(',')} 集火优先级排序；`,
      `   - seatDirectives（我方 5 席必填）: 含 laningPosture=aggressive_trade|freeze_near_tower|fast_push_roam|safe_farm、可选 recommendedCounterStat=anti_heal|armor_pen|magic_pen|zhonya_rush|qss_tenacity|anti_shield|armor_defense|mr_defense、可选 comboRole=primary_engage|secondary_followup|payload_enabler|peel_warden|cleanup_carry|side_split_flank、可选 ultDiscipline=on_cooldown_pick|follow_ally_cc_or_engage|counter_enemy_dive|cross_map_snipe_or_save|execute_low_hp。`,
      intermissionPlans?.[side]
        ? `4. 盘中纠偏落地核查：请务必将你局间制定的强弱侧切换、护短/抓弱点方案（${intermissionPlans[side].protectOwnWeakness} / ${intermissionPlans[side].exploitEnemyWeakness}）切实写进 playbook 各席 laningPosture、recommendedCounterStat 与召唤师技能/符文中！`
        : '',
      `只输出严格 JSON：`,
      `{"seatAssignments":{"${sideSeats[0]}":"slug",...},"loadouts":{"${sideSeats[0]}":{"summonerSpells":["flash","teleport"],"keystone":"conqueror"},"${jgSeat}":{"summonerSpells":["flash","smite"],"keystone":"conqueror","junglePet":"scorchclaw"},...},"playbook":{"level1Plan":"...","jungleOpeningPlan":"...","earlyObjectiveTrade":"...","strongSide":"...","weakSide":"...","objectiveFocus":"...","teamfightStyle":"...","closingPosture":"calculated","primaryEngageSeat":"${jgSeat}","protectedCarrySeat":"${sideSeats[3]}","priorityTargets":[...],"seatDirectives":{"${sideSeats[0]}":{"laningPosture":"...","recommendedCounterStat":"...","comboRole":"...","ultDiscipline":"..."},...}},"distributionRationale":"2-3句中文说明敌我曲线对比、摇摆归属与战术板对策思路"}`,
    ]
      .filter(Boolean)
      .join('\n');

    coachThreads[side].push({ role: 'user', content: finalPrompt });
    let rawObj: Record<string, unknown> | undefined;
    let coachModel = 'fallback';
    let distFallback = false;
    try {
      const res = await trackingClient.complete({
        slot: coachSlots[side],
        side,
        speaker: 'coach',
        operation: 'bp_lock',
        messages: coachThreads[side],
        reasoningEffort: 'low',
      });
      coachModel = res.model;
      rawObj = extractJsonObject(res.content);
    } catch {
      distFallback = true;
    }

    const { assignments, usedFallback } = validateAndRepairSideAssignments(
      side,
      ownPicks,
      rawObj?.seatAssignments as Record<string, unknown> | undefined,
      rawObj?.loadouts as Record<string, unknown> | undefined,
      oppPicks,
      catalog,
    );
    distFallback = distFallback || usedFallback;

    const rawBookObj =
      rawObj?.playbook && typeof rawObj.playbook === 'object' && !Array.isArray(rawObj.playbook)
        ? (rawObj.playbook as Record<string, unknown>)
        : undefined;
    const rawSeatDirs =
      rawBookObj?.seatDirectives && typeof rawBookObj.seatDirectives === 'object' && !Array.isArray(rawBookObj.seatDirectives)
        ? (rawBookObj.seatDirectives as Record<string, Record<string, unknown>>)
        : {};
    const playerTweaks: Array<{ seatId: SeatId; changed: boolean; note: string }> = [];
    const wantPlayerConfirm = !coachOnly && (params.playerConfirmLoadout ?? true);
    if (wantPlayerConfirm) {
      const planBrief = rawBookObj
        ? [
            typeof rawBookObj.strongSide === 'string' ? `强侧=${rawBookObj.strongSide}` : '',
            typeof rawBookObj.weakSide === 'string' ? `弱侧=${rawBookObj.weakSide}` : '',
            typeof rawBookObj.level1Plan === 'string' ? `一级团=${rawBookObj.level1Plan}` : '',
            typeof rawBookObj.jungleOpeningPlan === 'string' ? `打野开局=${rawBookObj.jungleOpeningPlan}` : '',
            typeof rawBookObj.earlyObjectiveTrade === 'string' ? `前期资源=${rawBookObj.earlyObjectiveTrade}` : '',
            typeof rawBookObj.teamfightStyle === 'string' ? `团战=${rawBookObj.teamfightStyle}` : '',
          ]
            .filter(Boolean)
            .join(', ')
        : '';
      const tweaks = await Promise.all(
        sideSeats.map(async (seat) => {
          const cur = assignments[seat]!;
          const role = roleOf(seat);
          const sDir = rawSeatDirs[seat];
          const seatPlanLine = sDir
            ? `教练给你的单席指令: 姿态=${String(sDir.laningPosture ?? 'safe_farm')}${sDir.comboRole ? ', 连招职责=' + String(sDir.comboRole) : ''}${sDir.ultDiscipline ? ', 大招纪律=' + String(sDir.ultDiscipline) : ''}${sDir.recommendedCounterStat ? ', 对策属性=' + String(sDir.recommendedCounterStat) : ''}。`
            : '';
          const prompt = [
            `[赛前 Loadout 最终确认 | ${seat}(${role}) 分配英雄: ${cur.championId}]`,
            `对手阵容: [${oppPicks.join(', ')}]`,
            planBrief ? `主教练本局战术板: ${planBrief}。` : '',
            seatPlanLine,
            `主教练为你配置了: 召唤师技能=${cur.summonerSpells.join('+')}, 基石=${cur.keystone}${cur.junglePet ? ', 打野宠=' + cur.junglePet : ''}。`,
            ...playerRunePromptLines(cur.runes),
            `如果你认为你的代码与本局对位更适配其他基石或召唤师技能（如疾跑 ghost / 净化 cleanse / 传送 teleport / 点燃 ignite / 致命节奏等），可设 keep:false 微调，否则保持 keep:true。只返回严格 JSON：`,
            `{"keep":true,"summonerSpells":["...","..."],"keystone":"...","junglePet":"仅打野可选","note":"1句简短中文确认"}`,
          ]
            .filter(Boolean)
            .join('\n');
          try {
            const res = await trackingClient.complete({
              slot: playerSlots[seat],
              side,
              speaker: seat,
              operation: 'bp_loadout_confirm',
              messages: [{ role: 'user', content: prompt }],
              reasoningEffort: 'low',
            });
            const obj = extractJsonObject(res.content);
            let changed = false;
            if (obj.keep === false) {
              if (Array.isArray(obj.summonerSpells) && obj.summonerSpells.length === 2) {
                const s0 = String(obj.summonerSpells[0]).trim().toLowerCase();
                const s1 = String(obj.summonerSpells[1]).trim().toLowerCase();
                if (
                  VALID_SPELLS.has(s0) &&
                  VALID_SPELLS.has(s1) &&
                  s0 !== s1 &&
                  (role === 'jungle' ? s0 === 'smite' || s1 === 'smite' : s0 !== 'smite' && s1 !== 'smite')
                ) {
                  cur.summonerSpells = [s0 as SummonerSpell, s1 as SummonerSpell];
                  changed = true;
                }
              }
              if (applyPlayerRuneTweak(cur, obj, role, specsBySlug.get(cur.championId))) changed = true;
              if (role === 'jungle') {
                const pet = typeof obj.junglePet === 'string' ? obj.junglePet.trim().toLowerCase() : '';
                if (VALID_PETS.has(pet) && pet !== cur.junglePet) {
                  cur.junglePet = pet as JunglePet;
                  changed = true;
                }
              }
            }
            return { seatId: seat, changed, note: typeof obj.note === 'string' ? obj.note.slice(0, 120) : '已确认。' };
          } catch {
            return { seatId: seat, changed: false, note: '沿用教练配置。' };
          }
        }),
      );
      playerTweaks.push(...tweaks);
    }

    return {
      side,
      coachModel,
      assignments,
      rawPlaybook: rawObj?.playbook,
      rationale:
        typeof rawObj?.distributionRationale === 'string' && rawObj.distributionRationale.trim()
          ? rawObj.distributionRationale.trim().slice(0, 320)
          : '按阵容对位完成最终分路与符文分配。',
      playerTweaks,
      fallbackUsed: distFallback,
    };
  });

  const [blueDist, redDist] = await Promise.all(distJobs);
  const combinedAssignments = { ...blueDist!.assignments, ...redDist!.assignments } as unknown as SeatAssignments;
  const draft = lockDraft(finalDraftState, { catalog, assignments: combinedAssignments });

  const blueFallbackBook = createDraftPlaybook({ ...input, side: 'blue', draft, catalog });
  const redFallbackBook = createDraftPlaybook({ ...input, side: 'red', draft, catalog });
  const playbooks: Record<Side, CoachPlaybook> = {
    blue: sanitizePlaybook(blueDist!.rawPlaybook, 'blue', draft, blueFallbackBook),
    red: sanitizePlaybook(redDist!.rawPlaybook, 'red', draft, redFallbackBook),
  };

  // Build flex summary for audit
  const flexPicks: BpVoiceRoomLog['summary']['flexPicks'] = [];
  for (const t of turns) {
    if (t.action === 'pick' && t.isFlex) {
      const sideSeats = seatsForSide(t.side);
      const finalSeat = sideSeats.find((s) => draft.assignments[s].championId === t.championId) ?? sideSeats[0]!;
      flexPicks.push({ side: t.side, championId: t.championId, intendedRoles: t.intendedRoles, finalSeat });
    }
  }

  const distRecord = (d: NonNullable<typeof blueDist>): FlexDistributionRecord => ({
    side: d.side,
    coachModel: d.coachModel,
    seatAssignments: Object.fromEntries(seatsForSide(d.side).map((s) => [s, draft.assignments[s].championId])),
    loadouts: Object.fromEntries(
      seatsForSide(d.side).map((s) => [
        s,
        {
          summonerSpells: [...draft.assignments[s].summonerSpells] as [SummonerSpell, SummonerSpell],
          keystone: draft.assignments[s].keystone ?? 'conqueror',
          ...(draft.assignments[s].junglePet ? { junglePet: draft.assignments[s].junglePet } : {}),
          runes: seatRunePageOrDefault(draft.assignments[s], s),
        },
      ]),
    ),
    playerTweaks: d.playerTweaks,
    distributionRationale: d.rationale,
    fallbackUsed: d.fallbackUsed,
  });

  const voiceRoomLog: BpVoiceRoomLog = {
    mode,
    gameNumber,
    ...(firstPickSide === 'red' ? { firstPickSide } : {}),
    ...(preDraftSelection ? { preDraftSelection } : {}),
    fearlessLocked: [...locked],
    ...(intermissionPlans ? { intermissionPlans } : {}),
    wishlists,
    ...(blueprints ? { blueprints } : {}),
    turns,
    distributions: { blue: distRecord(blueDist!), red: distRecord(redDist!) },
    calls,
    summary: {
      totalCalls: calls.length,
      totalTokens: calls.reduce((s, c) => s + (c.totalTokens ?? 0), 0),
      totalCostUsd: Number(calls.reduce((s, c) => s + (c.costUsd ?? 0), 0).toFixed(4)),
      totalDisagreements,
      totalClashes,
      totalSpokenPitches,
      totalSilentSeats,
      flexPicks,
      fallbackTurns,
    },
  };

  return { draft, playbooks, voiceRoomLog };
}

// ---------- Phase 3: Post-BO5 Head Coach Team Debrief & Persistent Memory ----------

export interface PostBo5DebriefParams {
  bo5: number;
  client: WarRoomChatClient;
  coachSlots: Readonly<Record<'blue' | 'red', string>>;
  squadNames: Readonly<Record<'blue' | 'red', string>>;
  seriesWinner: 'USA' | 'CHN';
  seriesScore: { usa: number; chn: number };
  /** Compact textual summary of all games (BP, voice room commitments, VOD clips, 5-lane Chinese VOD stats & prev-BO5 deltas). */
  seriesReportText: string;
  previousMemories: Readonly<Record<'blue' | 'red', CoachMemory>>;
  /** Previous BO5's exact per-seat directives given by each squad's own Head Coach (for closed-loop accountability audit). */
  previousDirectives?: Partial<Record<'blue' | 'red', Partial<Record<SeatId, string>>>>;
  /** Optional allied workspaces map so each Head Coach can audit own-squad 5-seat pre-epic rally protocol alignment & specialist inventory. */
  workspacesBySeat?: Readonly<Record<SeatId, Readonly<Record<string, string>>>>;
}

export function summarizeSquadPreEpicSync(
  sqSeats: readonly SeatId[],
  workspacesBySeat?: Readonly<Record<SeatId, Readonly<Record<string, string>>>>,
): string {
  if (!workspacesBySeat) return '';
  const rows: string[] = [];
  for (const s of sqSeats) {
    const ws = workspacesBySeat[s];
    if (!ws) continue;
    const coreLineCounts = Object.entries(ws)
      .filter(([p]) => p.endsWith('.js') && !p.includes('/') && p !== 'roles.js' && p !== 'grapple-clearance.js' && p !== 'specialists.js')
      .map(([p, src]) => [p, src.split('\n').length] as const)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 7)
      .map(([p, n]) => `${p}:${n}行`)
      .join(', ');
    const specs = Object.keys(ws)
      .filter((p) => p.startsWith('heroes/') && p.endsWith('.js'))
      .map((p) => p.slice(7, -3))
      .sort();
    rows.push(`  - ${s}(${roleOf(s)}): 核心模块行数=[${coreLineCounts}] | 英雄专精(${specs.length}个)=[${specs.join(',')}]`);
  }
  return rows.length
    ? `[己方五席当前模块行数与专精脚本清单（仅本队主教练可见）]\n${rows.join('\n')}`
    : '';
}

export function clampStringList(raw: unknown, maxItems: number, maxLen: number, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return fallback.slice(0, maxItems);
  const out = raw
    .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    .map((x) => x.trim().slice(0, maxLen));
  return out.length ? out.slice(0, maxItems) : fallback.slice(0, maxItems);
}

const s16MacroReview = '逐项对照录像与本席职责：囤兵越塔抗伤接棒看兵线到塔和塔锁转移；破塔双向换线看两路接线者；跨图止损看放弃资源后的交换；男爵双路同频护送看同时持有增益的队员与兵线；排眼静默蹲草看清眼后是否暴露；记闪抓无闪看目击记录与再抓时机；骗大拉扯反打看敌方大招交出与重新进场；龙坑封口停手看侧口掩护与停打时机；侧翼走廊与解封TP夹击看路径、合法锚点与实际到达；回城打断去抖看打断后重按的时间和位移。指出有录像证据的机会及代价，由席位自行选择策略、阈值与实现。';

export async function runPostBo5CoachDebrief(
  params: PostBo5DebriefParams,
): Promise<Record<'blue' | 'red', PostBo5CoachDebrief>> {
  const { bo5, client, coachSlots, squadNames, seriesWinner, seriesScore, seriesReportText, previousMemories, previousDirectives, workspacesBySeat } = params;

  const jobs = (['blue', 'red'] as const).map(async (squad): Promise<PostBo5CoachDebrief> => {
    const sqSeats = seatsForSide(squad);
    const squadSyncSummary = summarizeSquadPreEpicSync(sqSeats, workspacesBySeat);
    const prevMem = previousMemories[squad];
    const prevDirs = previousDirectives?.[squad];
    const prevDirLines = prevDirs
      ? sqSeats
          .map((s) => (prevDirs[s] ? `- ${s}(${roleOf(s)}): ${prevDirs[s]}` : ''))
          .filter(Boolean)
          .join('\n')
      : '';
    const sqName = squadNames[squad];
    const won = seriesWinner === sqName;
    const prompt = [
      `你是 ${sqName} 队（${sqSeats.join('/')}）的独立主教练，正在主持 BO5 #${bo5}（比分 USA ${seriesScore.usa}-${seriesScore.chn} CHN，我方${won ? '获胜' : '落败'}）的**赛后录像复盘会（VOD Review）**。`,
      s16MacroReview,
      `复盘原则（无预设套路、无硬编码战术教条）：`,
      `1. **自主定义核心问题**：不预设任何固定考核指标或固定站位时间表。请你作为主教练完全基于本轮真实战果、录像时间轴与五席客观对位数据，自己判断哪些因素真正决定了本轮胜负或限制了某名队员的竞技上限。`,
      `2. **核验上轮调整效果**：若有上一轮建议，请对照本轮客观数据变化实事求是地复盘哪些调整奏效、哪些无效甚至产生了副作用（若副作用明显应果断撤回或转向）。`,
      `3. **坚守教练职责边界**：向五名队员提出你认为有数据支撑的战术、运营或改进方向建议（队员会结合自身源码独立核验与取舍），禁止替队员直接编写具体 JS 代码。`,
      `4. 结合赛前语音室沟通与实战表现做复盘（voiceRoomAudit），并更新你的教练备忘录 nextMemory 供后续 BP 使用。`,
      `\n[你上一轮的教练备忘录]\n${summarizeMemory(prevMem)}`,
      prevDirLines ? `\n[上一轮你给己方 5 人的建议记录]\n${prevDirLines}` : '',
      squadSyncSummary ? `\n${squadSyncSummary}` : '',
      `\n[BO5 #${bo5} 完整赛果、录像关键时间轴切片、语音室记录与五路对位客观数据]\n${seriesReportText}`,
      championSdkMechanicsBlock(extractMentionedMechanicsSlugs(seriesReportText)),
      `\n请只输出严格 JSON（不加代码块）：`,
      `{"accountabilityAudit":"2-3句复盘上轮调整在本轮的实际数据变化（首轮无上轮记录可总结基线表现）","teamDiagnosis":"3-4句你自主认定的全队核心胜负根因","voiceRoomAudit":"2句复盘BP语音室战术构想与实战结果的关系","seatDirectives":{${sqSeats.map((s) => `"${s}":"给${s}的2-3句有客观数据支撑的改进建议"`).join(',')}},"nextMemory":{"mustBanOpponents":["最多6个对手高危英雄/组合"],"trustedComps":["最多5条我方有效体系或摇摆思路"],"teamWeaknesses":["最多4条队内当前短板"],"playerTrustNotes":{${sqSeats.map((s) => `"${s}":"1句该队员客观观察笔记"`).join(',')}},"seriesNotes":["最多3条本轮关键总结"]}}`,
    ]
      .filter(Boolean)
      .join('\n');

    for (let parseTry = 0; parseTry < 2; parseTry++) {
      try {
        const res = await client.complete({
          slot: coachSlots[squad],
          side: squad,
          speaker: 'coach',
          operation: 'coach_debrief',
          messages: [
            {
              role: 'user',
              content:
                parseTry === 0
                  ? prompt
                  : `${prompt}\n\n【格式纠正】上一次返回未能解析为合法 JSON。请严格输出单个完整 JSON 对象，所有字符串内双引号必须转义，禁止代码块与额外文字。`,
            },
          ],
          reasoningEffort: 'medium',
          firstEventTimeoutMs: 90_000,
          streamIdleTimeoutMs: 35_000,
          totalTimeoutMs: 240_000,
        });
        const obj = extractJsonObject(res.content);
        const rawDirs = (obj.seatDirectives && typeof obj.seatDirectives === 'object' ? obj.seatDirectives : {}) as Record<string, unknown>;
        const seatDirectives: Partial<Record<SeatId, string>> = {};
        for (const s of sqSeats) {
          if (typeof rawDirs[s] === 'string' && rawDirs[s].trim()) {
            seatDirectives[s] = rawDirs[s].trim().slice(0, 480);
          }
        }
        const rawMem = (obj.nextMemory && typeof obj.nextMemory === 'object' ? obj.nextMemory : {}) as Record<string, unknown>;
        const rawNotes = (rawMem.playerTrustNotes && typeof rawMem.playerTrustNotes === 'object'
          ? rawMem.playerTrustNotes
          : {}) as Record<string, unknown>;
        const playerTrustNotes: Partial<Record<SeatId, string>> = { ...prevMem.playerTrustNotes };
        for (const s of sqSeats) {
          if (typeof rawNotes[s] === 'string' && rawNotes[s].trim()) {
            playerTrustNotes[s] = rawNotes[s].trim().slice(0, 160);
          }
        }
        const nextMemory: CoachMemory = {
          updatedAtBo5: bo5,
          mustBanOpponents: clampStringList(rawMem.mustBanOpponents, 6, 80, prevMem.mustBanOpponents),
          trustedComps: clampStringList(rawMem.trustedComps, 5, 110, prevMem.trustedComps),
          teamWeaknesses: clampStringList(rawMem.teamWeaknesses, 4, 120, prevMem.teamWeaknesses),
          playerTrustNotes,
          seriesNotes: clampStringList(rawMem.seriesNotes, 3, 120, prevMem.seriesNotes),
        };
        return {
          side: squad,
          squadName: sqName,
          coachModel: res.model,
          bo5,
          ...(typeof obj.accountabilityAudit === 'string' && obj.accountabilityAudit.trim()
            ? { accountabilityAudit: obj.accountabilityAudit.trim().slice(0, 420) }
            : {}),
          teamDiagnosis:
            typeof obj.teamDiagnosis === 'string' && obj.teamDiagnosis.trim()
              ? obj.teamDiagnosis.trim().slice(0, 560)
              : '复盘完成，继续强化团队视野与资源协同。',
          voiceRoomAudit:
            typeof obj.voiceRoomAudit === 'string' && obj.voiceRoomAudit.trim()
              ? obj.voiceRoomAudit.trim().slice(0, 360)
              : '',
          seatDirectives,
          nextMemory,
          latencyMs: res.latencyMs,
          costUsd: res.costUsd ?? 0,
          fallbackUsed: false,
        };
      } catch (err) {
        // A missing receipt must not turn into another billable format correction.
        if (!(err instanceof InvalidWarRoomReply) || parseTry === 1) break;
      }
    }
    return {
      side: squad,
      squadName: sqName,
      coachModel: 'fallback',
      bo5,
      teamDiagnosis: `BO5 #${bo5}（USA ${seriesScore.usa}-${seriesScore.chn} CHN）复盘兜底：优先修复故障、巩固前 10 分钟补刀、视野与巢虫/小龙协同。`,
      voiceRoomAudit: '',
      seatDirectives: {},
      nextMemory: { ...prevMem, updatedAtBo5: bo5 },
      latencyMs: 0,
      costUsd: 0,
      fallbackUsed: true,
    };
  });

  const [blue, red] = await Promise.all(jobs);
  return { blue: blue!, red: red! };
}

export function formatCoachDebriefForSeat(debrief: PostBo5CoachDebrief, seatId: SeatId): string {
  const dir = debrief.seatDirectives[seatId];
  const lines = [
    `[HEAD COACH VOD REVIEW & DEBRIEF (${debrief.squadName} Coach: ${debrief.coachModel}, BO5 #${debrief.bo5})]`,
    `Team VOD Diagnosis: ${debrief.teamDiagnosis}`,
  ];
  if (debrief.accountabilityAudit) lines.push(`Previous-Round Accountability Audit: ${debrief.accountabilityAudit}`);
  if (debrief.voiceRoomAudit) lines.push(`BP & Voice-Room Audit: ${debrief.voiceRoomAudit}`);
  if (dir) lines.push(`P0 DIRECTIVE FOR YOUR SEAT (${seatId}, ${roleOf(seatId)}): ${dir}`);
  lines.push(
    'P0 is a coach priority, never proof of a fault. Verify it against the scored replay, current source and prior fixes. Review ctx.playbook, your keystone and summoners.',
  );
  return lines.join('\n');
}

// ---------- Symmetric Team-Internal Head Coach Per-Seat Code Review ----------

const SKIP_REVIEW_FILES = new Set(['roles.js', 'priorities.js', 'specialists.js', 'grapple-clearance.js']);

export function selectReviewCoreFiles(files: Readonly<Record<string, string>>): Array<[string, string]> {
  const priorityOrder = [
    'index.js',
    'base.js',
    'macro.js',
    'closing.js',
    'jungle.js',
    'shop.js',
    'teamfight.js',
    'lane-safety.js',
    'carry-lane.js',
    'tower-safety.js',
    'survival.js',
    'vision.js',
    'recall.js',
    'comms.js',
    'leveling.js',
  ];
  const entries = Object.entries(files).filter(([path]) => !path.includes('/') && path.endsWith('.js') && !SKIP_REVIEW_FILES.has(path));
  entries.sort(([a], [b]) => {
    const ia = priorityOrder.indexOf(a);
    const ib = priorityOrder.indexOf(b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return a.localeCompare(b);
  });
  return entries;
}

export function formatNumberedSourceFiles(files: readonly [string, string][]): string {
  return files
    .map(([path, src]) => {
      const numbered = src
        .split('\n')
        .map((line, i) => `L${i + 1}: ${line}`)
        .join('\n');
      return `=== FILE: ${path} (${src.split('\n').length} lines) ===\n${numbered}`;
    })
    .join('\n\n');
}

export const PUBLIC_ENGINE_INVARIANTS_FOR_REVIEW = [
  '【教练战术审码聚焦边界（底层帧级折返已由平台 Control-Flow X-Ray 客观归因，教练严禁越界写伪代码或八股长文，聚焦以下核心契约）】',
  '1. **团队战术板与通讯协同（主教练核心职责）**：核查 `macro.js`、`base.js`、`jungle.js`、`teamfight.js`、`comms.js`、`closing.js`、`index.js` 是否真正咬合 `ctx.playbook`（`strongSide / weakSide / objectiveFocus / teamfightStyle / closingPosture / primaryEngageSeat / protectedCarrySeat / priorityTargets / comboRole / ultDiscipline`）——重点排查：① 高地收官协同：调用 `require("@arena/sdk/closing-core").inspect(ctx)` 识别团灭零威胁免费拆塔窗（`zeroThreatTicks > 0 && onEnemyHighGround` 时严禁原地回城或被远期史诗预落位拽离门牙塔），并在敌人复活临界点五席同进同退；② 大龙/远古龙坑三态同进同退（核心重点！）：排查 `jungle.js`（旧版用个人 `gapTo(e)<=1180` 算威胁导致坑内 ADC 算 `burn` 打龙、坑口队友算 `peel` 打人分裂）、`teamfight.js`（旧版 `diver` 只认敌方打野/脆皮 C 位踩进 650，漏掉冲坑战士/坦克/硬辅；无多人开团熔断的死板 `zoneChokes` 分流）及 `index.js`（`clearing && order.pitMode` 直接跳过团战躲技能与自定义 `clearCamp` 在斩杀窗憋技能）——引导队员接入 `require("@arena/sdk/tower-safety").inspectPit(ctx, camp)` 同源账单统一切换 `COMMIT_FINISH`（爆发+惩戒咬死瞬秒）、`TURN_AND_FIGHT`（多敌压境或 `pitBreachers` 冲坑时全队 5 人同步切 `peel` 集火同一 `primaryFocusId`）与 `BURN_WITH_ZONER`（仅单敌外围试探时 `zonerSeatId` 单人卡口其余打龙）；③ 全图飞行弹道大招纪律：`P16 beam` 且 `projectileSpeed <= 200`（如伊泽瑞尔/德莱文 R）现为 `75~100 u/tick` 真实飞行弹道而非瞬发激光，排查 `index.js` 与 `teamfight.js` 中“只要全图 `25000` 码内队友普攻摸到满血敌人就原地停步盲甩 R”的浪费逻辑，远距离 (`>3500`) 仅限残血斩杀、定身连控、史诗坑抢夺或 `CROSS_MAP_SYNC`。',
  '2. **与选手代码性格对齐（拒绝乱改微操风格）**：尊重该席位已验证的对线换血与 `heroes/*.js` 专精微操优势（如战士连招、法师安全保命阈值），只指出战术协同脱节或明显机制冲突，**严禁下发一刀切保守后撤建议或替队员手写具体阈值代码段**（防止多席位照抄同一错误建议引发连锁故障）。',
  '3. **关键物理安全底线速查**：① `ctx.sense.activeSkillshots` 中 `geometry.shape === "line" && geometry.width <= 18`（`P01`）为必中普通攻击飞弹，躲技能与回城打断必须过滤以免自断普攻/回城；② 核查 `ready()` / `reach()` 及 `inRecast` 等闭包的声明初始化顺序（防 TDZ 报错），核查 `pokeReady` 清除 `hold` 后突进位移是否误覆盖残血撤退，核查站桩引导大招（`castLockTicksRemaining > 0`）防自断与同帧 `action.cast` 解控接 `action.instantCast` 金身/16方向可行走闪现（`rootedTicks / silencedTicks / grounded` 禁闪）及过滤 `stasisTicks > 0` 凝滞目标。' +
    S16_TACTICS_SDK_GUIDE,
].join('\n');

export interface HeadCoachCodeReviewParams {
  bo5: number;
  client: WarRoomChatClient;
  coachSlots: Readonly<Record<'blue' | 'red', string>>;
  squadNames: Readonly<Record<'blue' | 'red', string>>;
  workspacesBySeat: Readonly<Record<SeatId, Readonly<Record<string, string>>>>;
  seatVodSummaries: Readonly<Record<SeatId, string>>;
  debriefs?: Readonly<Record<'blue' | 'red', PostBo5CoachDebrief>>;
  seats?: readonly SeatId[];
  extraReviewPathsBySeat?: Partial<Record<SeatId, readonly string[]>>;
  playedChampionsBySeat?: Partial<Record<SeatId, readonly string[]>>;
}

export async function runHeadCoachCodeReview(
  params: HeadCoachCodeReviewParams,
): Promise<Record<SeatId, SeatCodeReview>> {
  const { bo5, client, coachSlots, squadNames, workspacesBySeat, seatVodSummaries, debriefs, extraReviewPathsBySeat, playedChampionsBySeat } = params;
  const targetSeats = params.seats ?? SEAT_IDS;

  const jobs = targetSeats.map(async (seatId): Promise<[SeatId, SeatCodeReview]> => {
    const side = sideOf(seatId);
    const sqName = squadNames[side];
    const role = roleOf(seatId);
    const ws = workspacesBySeat[seatId] ?? {};
    const baseCoreFiles = selectReviewCoreFiles(ws);
    const seenPaths = new Set(baseCoreFiles.map(([p]) => p));
    const extraFiles: Array<[string, string]> = [];
    const playedSlugs = [...new Set(playedChampionsBySeat?.[seatId] ?? [])];
    const candidateExtra = [
      ...(extraReviewPathsBySeat?.[seatId] ?? []),
      ...playedSlugs.map((slug) => `heroes/${slug}.js`),
    ];
    for (const rel of candidateExtra) {
      if (!seenPaths.has(rel) && typeof ws[rel] === 'string') {
        seenPaths.add(rel);
        extraFiles.push([rel, ws[rel]!]);
      }
    }
    const coreFiles = [...baseCoreFiles, ...extraFiles];
    const reviewedFiles = coreFiles.map(([p]) => p);
    const allSpecs = Object.keys(ws)
      .filter((p) => p.startsWith('heroes/') && p.endsWith('.js'))
      .map((p) => p.slice(7, -3))
      .sort();
    const missingPlayedSpecs = playedSlugs.filter((slug) => !Object.hasOwn(ws, `heroes/${slug}.js`));
    const squadSyncSummary = summarizeSquadPreEpicSync(seatsForSide(side), workspacesBySeat);
    const specAuditBlock = [
      `[${seatId} 专精脚本库存与本轮覆盖审计]`,
      `- 当前已有 heroes/*.js (${allSpecs.length} 个): [${allSpecs.join(', ') || '无'}]`,
      playedSlugs.length ? `- 本轮实际登场英雄: [${playedSlugs.join(', ')}]` : '',
      missingPlayedSpecs.length
        ? `- ⚠️ 本轮登场但缺失专属 heroes/<slug>.js（被迫裸跑通用模版）: [${missingPlayedSpecs.join(', ')}] —— 若该英雄本轮技能命中率低、连招脱节或高频阵亡，可在 codeReviewDirective 中明确要求队员在修完 1-2 处公共 P0 的同时，按 1+1 双轨预算新建对应的简洁 heroes/<slug>.js 专精！`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
    const vodSummary = seatVodSummaries[seatId] ?? '(无单席录像摘要)';
    const coachDirective = debriefs?.[side]?.seatDirectives[seatId] ?? '';
    const teamDiag = debriefs?.[side]?.teamDiagnosis ?? '';

    const prompt = [
      `你是 ${sqName} 队的主教练兼首席算法审查官，正在对己方队员 **${seatId}（${role} 路）** 在 BO5 #${bo5} 中实际运行的核心策略源码进行**逐行代码审查（Code Review）**。`,
      s16MacroReview,
      `审查铁律：`,
      `1. 只审查 ${seatId} 的真实代码与录像。按 category 区分 strategy（竞技表现和战术取舍）、control（疑似持续失去操作能力）、program（疑似程序错误）。低 CS、高阵亡、低视野等归入 strategy。P0/P1 仅表示教练建议优先级。对 control 或 program 提供局次、时间、代码位置、复现条件及可能的正常解释。检查历史问题是否复发。不要填满条数。`,
      `2. **只做精准诊断和分步修复方案，不要替队员重写整份文件**——下一步由 ${seatId} 模型自己阅读你的 Review 报告亲手提交补丁修复！`,
      `3. 严禁敷衍喊“优化走位、提高补刀”这类废话——每条 Bug 必须给出**真实存在的文件名、精确行号区间、出错原因（解释为什么会产生录像里的现象）以及清晰可执行的修改步骤**。如果某项功能已经表现优秀（如实插眼已达标或某模块很稳），在 keepWorking 里明确叮嘱队员不要改坏！`,
      `4. 最多报告 6 条可核实的问题。逐条核对本轮证据、代码路径、修复条件与副作用。旧报错和自动审计提示供复查。仅凭未检出 ctx.tactics 或战术提案，不能认定有故障。没有证据时允许 bugs 为空。`,
      `5. 检查 onTick 是否捕获异常后返回空动作。区分可恢复异常与被隐藏的初始化错误。核对最终 move、cast 和目标，特别检查 pokeReady 清除 hold 后，位移突进是否覆盖了残血撤退，以及传送读条会不会在危险区被打断。只提出有依据的建议，具体策略由该选手自己编写。`,
      `6. 选手运行在无 console.log 的纯函数沙箱中（进化时可用免费 draft 自行回放验证），不要建议加临时打印日志或推迟修改；请直接基于你自主认定的证据指出具体代码行与建议方向（包括拆解简化冗余或冲突的历史脚手架）。`,
      `\n${PUBLIC_ENGINE_INVARIANTS_FOR_REVIEW}`,
      championSdkMechanicsBlock(extractMentionedMechanicsSlugs(vodSummary)),
      `\n${specAuditBlock}`,
      squadSyncSummary ? `\n${squadSyncSummary}` : '',
      `\n[${seatId} 在 BO5 #${bo5} 中的赛后录像体检与团队背景]`,
      teamDiag ? `全队诊断: ${teamDiag}` : '',
      coachDirective ? `本轮录像复盘 P0 指令: ${coachDirective}` : '',
      vodSummary,
      `\n[${seatId} 当前核心源码（共 ${coreFiles.length} 份文件，已附精确行号）]\n${formatNumberedSourceFiles(coreFiles)}`,
      `\n请只输出严格 JSON（不加代码块，所有字符串内双引号必须转义）：`,
      `{"bugs":[{"category":"strategy或control或program","file":"文件名如teamfight.js","lines":"精确行号如L347-L366","severity":"P0或P1","symptom":"对应BO5#${bo5}录像中的具体问题症状与数字","rootCause":"代码分支和待验证假设","exactFixSteps":"给${seatId}说明需要检查的变量、触发条件和验证方法"}],"keepWorking":"1-2句明确指出哪些现有正常逻辑不要改坏","codeReviewDirective":"按优先级列出证据充分的改进建议，供 ${seatId} 复核并自行编写代码"}`,
    ]
      .filter(Boolean)
      .join('\n');

    for (let parseTry = 0; parseTry < 2; parseTry++) {
      try {
        const res = await client.complete({
          slot: coachSlots[side],
          side,
          speaker: 'coach',
          operation: 'coach_code_review',
          messages: [
            {
              role: 'user',
              content:
                parseTry === 0
                  ? prompt
                  : `${prompt}\n\n【格式纠正】上一次返回未能解析为合法 JSON。请严格输出单个完整 JSON 对象，禁止代码块和额外解释文字。`,
            },
          ],
          reasoningEffort: 'medium',
          firstEventTimeoutMs: 120_000,
          streamIdleTimeoutMs: 45_000,
          totalTimeoutMs: 260_000,
        });
        const obj = extractJsonObject(res.content);
        const rawBugs = Array.isArray(obj.bugs) ? obj.bugs : [];
        const bugs: SeatCodeReviewBug[] = rawBugs
          .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
          .slice(0, 6)
          .map((b): SeatCodeReviewBug => ({
            category: b.category === 'program' || b.category === 'control' || b.category === 'strategy' ? b.category : 'unclassified',
            file: typeof b.file === 'string' && b.file.trim() ? b.file.trim().slice(0, 64) : 'index.js',
            lines: typeof b.lines === 'string' && b.lines.trim() ? b.lines.trim().slice(0, 48) : 'n/a',
            severity: b.severity === 'P0' ? 'P0' : 'P1',
            symptom: typeof b.symptom === 'string' ? b.symptom.trim().slice(0, 260) : '',
            rootCause: typeof b.rootCause === 'string' ? b.rootCause.trim().slice(0, 420) : '',
            exactFixSteps: typeof b.exactFixSteps === 'string' ? b.exactFixSteps.trim().slice(0, 520) : '',
          }))
          .filter((b) => b.rootCause.length > 0 || b.exactFixSteps.length > 0);
        const keepWorking =
          typeof obj.keepWorking === 'string' && obj.keepWorking.trim() ? obj.keepWorking.trim().slice(0, 320) : '';
        const codeReviewDirective =
          typeof obj.codeReviewDirective === 'string' && obj.codeReviewDirective.trim()
            ? obj.codeReviewDirective.trim().slice(0, 900)
            : bugs.map((b, i) => `${i + 1}. [${b.severity} ${b.file} ${b.lines}] ${b.exactFixSteps}`).join(' ');
        return [
          seatId,
          {
            seatId,
            side,
            squadName: sqName,
            coachModel: res.model,
            bo5,
            reviewedFiles,
            bugs,
            keepWorking,
            codeReviewDirective,
            latencyMs: res.latencyMs,
            costUsd: res.costUsd ?? 0,
            fallbackUsed: false,
          },
        ];
      } catch (err) {
        if (!(err instanceof InvalidWarRoomReply) || parseTry === 1) break;
      }
    }

    return [
      seatId,
      {
        seatId,
        side,
        squadName: sqName,
        coachModel: 'fallback',
        bo5,
        reviewedFiles,
        bugs: [],
        keepWorking: '',
        codeReviewDirective: '',
        latencyMs: 0,
        costUsd: 0,
        fallbackUsed: true,
      },
    ];
  });

  const resolved = await Promise.all(jobs);
  return Object.fromEntries(resolved) as Record<SeatId, SeatCodeReview>;
}

export function formatCodeReviewForSeat(review: SeatCodeReview | undefined): string {
  if (!review) return '';
  const lines: string[] = [
    `[HEAD COACH LINE-BY-LINE CODE REVIEW (${review.squadName} Coach: ${review.coachModel}, Seat: ${review.seatId}, BO5 #${review.bo5})]`,
  ];
  if (review.fallbackUsed) return [...lines, 'No coach review was returned for this seat.'].join('\n');
  lines.push(`Reviewed Core Files: ${review.reviewedFiles.join(', ')}`);
  if (review.codeReviewDirective) {
    lines.push(`Coach suggestions for your independent review: ${review.codeReviewDirective}`);
  }
  for (let i = 0; i < review.bugs.length; i++) {
    const b = review.bugs[i]!;
    lines.push(
      `Suggestion #${i + 1} [${b.category ?? 'unclassified'}, ${b.severity}] ${b.file} (${b.lines}):`,
      `  - Symptom: ${b.symptom}`,
      `  - Hypothesis: ${b.rootCause}`,
      `  - Suggested checks: ${b.exactFixSteps}`,
    );
  }
  if (review.keepWorking) {
    lines.push(`Keep Working (DO NOT break): ${review.keepWorking}`);
  }
  if (review.bugs.length) {
    lines.push('Independently verify these suggestions against your current code and replay. Check initialization of indirect dependencies before moving calls, and verify final movement and cast targets. Write your own patches for confirmed problems.');
  } else lines.push('No specific suggestions reported.');
  return lines.join('\n');
}
