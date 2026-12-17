import { createHash, randomInt } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { appendFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createGunzip, gunzipSync } from 'node:zlib';
import { cp, copyFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import ts from 'typescript';
import { LOL_CATALOG, LOL_FLEX_ROLES, LOL_POCKET_ROLES, appendCompletedGameToFearlessHistory, lolLaneAffinity, selectLocalRuleChampion } from '../packages/hero-catalog/src/index.js';
import {
  ExpressionSchema,
  FAMILIES,
  FAMILY_IDS,
  LOL_S16_ITEM_IDS,
  MatchScrimTelemetrySchema,
  RIFT_MAP_SPEC,
  SEAT_IDS,
  TICK_RATE_HZ,
  WORKSPACE_LIMIT_BYTES,
  decodeReplayChunk,
  pointInPolygon,
  roleOf,
  seatsForSide,
  sideOf,
  unpackMatchReplay,
} from '../packages/protocol/src/index.js';
import type {
  BatchScrimTelemetry,
  CoachPlaybook,
  Expression,
  FamilyId,
  FearlessHistory,
  Lane,
  LaneRole,
  LolChampionSpec,
  MatchScrimTelemetry,
  ReplayFrameState,
  ReplayManifest,
  ScrimGenerationRecord,
  SeatId,
  Side,
  TickAction,
} from '../packages/protocol/src/index.js';
import { CoachPlaybookSchema, ScrimGenerationRecordSchema } from '../packages/protocol/src/index.js';
import { createRiftSimulator } from '../packages/rift-sim/src/index.js';
import {
  SeatWorkspace,
  WorkspaceFormatError,
  WorkspaceQuotaError,
  createLolBaselineWorkspace,
  smokeTestWorkspace,
  smokeTestWorkspaceScenarios,
  specialistManifest,
  withClosingModule,
} from '../packages/sandbox/src/index.js';
import type { WorkspaceFiles } from '../packages/sandbox/src/index.js';
import { gen25RepairDebrief, post27SharedControls, post28SharedControls, postRematchMovement, postSeriesCastReadiness, repairGen25Seat, repairPost27Orders, repairPost28Orders } from './s16-gen25-repairs.js';
import { loadRecordedOrdersJsonlGz, replaySeatAnomalyClip, slimSeatWorkspaceToSdk } from './s16-sdk-slim.js';
import {
  CodexCliEvolutionProvider,
  CursorCliEvolutionProvider,
  DEFAULT_QUICK_HOTFIX_BUDGET,
  ExternalApiEvolutionProvider,
  PatchSearchError,
  SeatDraftError,
  ScrimCampaignEngine,
  S16_PIT_RULES,
  StubEvolutionProvider,
  aggregateBatchTelemetry,
  applyEvolutionReply,
  assertLiveModelCallsAllowed,
  buildEvolutionPrompt,
  buildGenerationRecord,
  buildSeatControlXRay,
  computeWorkspaceDiffs,
  createDraftPlaybook,
  createEmptyCoachMemory,
  createHttpWarRoomClient,
  createStubReviewClient,
  draftGame,
  enforceWorkspaceNotesPolicy,
  extractJsonObject,
  extractReviewEvidence,
  formatCoachDebriefForSeat,
  formatCodeReviewForSeat,
  formatReviewForSeat,
  gameSeedFor,
  matchDiagnostics,
  measureCodeHotfixScope,
  sumCombatMetrics,
  nexusFinish,
  parseCursorStreamJsonReply,
  resolveCursorAgentBin,
  runCursorAgent,
  runHeadCoachCodeReview,
  runPostBo5CoachDebrief,
  runPreDraftCoinTossAndSelection,
  runReviewRoom,
  runWarRoomDraft,
  renderCoachStrategyMdFromObj,
  topChampions,
  workspaceDiagnostics,
  workspaceVersion,
} from '../packages/scrim-runner/src/index.js';
import type {
  ArchetypeCombatProfile,
  BpMode,
  ActionWindow,
  BpVoiceRoomLog,
  ChampionDominanceEntry,
  CoachMemory,
  CursorCliCallRecord,
  DraftInput,
  EvolutionInput,
  EvolutionProvider,
  ExternalApiCallRecord,
  IntermissionPlan,
  MatchDiagnostics,
  MatchReviewEvidence,
  CombatMetrics,
  ModelBinding,
  PlaybookInput,
  PostBo5CoachDebrief,
  PreDraftCoinTossResult,
  Revision,
  ReviewRoomResult,
  ScrimMatchInput,
  SeatCodeReview,
  SeatQuery,
  SeatRevision,
  SeatDraftDossier,
  WarRoomCallRecord,
  WarRoomChatClient,
  WarRoomChatResponse,
  runScrimMatch,
} from '../packages/scrim-runner/src/index.js';
import { bySeat, opponent, otherSide } from '../packages/scrim-runner/src/common.js';
import { atomicFile, jsonFile, publishDirectory, readJson } from '../packages/scrim-runner/src/storage.js';
import {
  formatStaticIssues,
  preflightTenSeatRoster,
  probeSeatWorkspaceLiveSim,
  staticCheckWorkspace,
} from './seat-preflight-gates.js';

import { benchmarkPair, formatBenchmarkFeedback, formatCombatFeedback } from './s16-benchmark.js';
import type { BenchmarkRecord, SeatBenchmarkMetrics } from './s16-benchmark.js';
import { appendResultLedger, readResultLedger, squadOf } from './results-ledger.js';
import type { LedgerKind } from './results-ledger.js';

const ROOT_DIR = fileURLToPath(new URL('../', import.meta.url));
function parseArg(name: string): string | undefined {
  const idx = process.argv.indexOf('--' + name);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}
const TARGET_BO5S = Number(parseArg('target') ?? process.env.BO5_TARGET ?? 10);
if (!Number.isSafeInteger(TARGET_BO5S) || TARGET_BO5S < 1) throw new RangeError('BO5_TARGET / --target must be a positive integer');
const DATA_DIR = process.env.BO5_DATA_DIR ?? join(ROOT_DIR, 'data', 'showcase');
const CAMPAIGN_ID = parseArg('campaign') ?? process.env.BO5_CAMPAIGN_ID ?? 'worlds-s16-s1';
const VAULT_DIR = join(ROOT_DIR, 'data', 'base-strategies', process.env.BO5_VAULT_NAME ?? CAMPAIGN_ID);
const SEED_VAULT_NAME = parseArg('seed-vault') ?? process.env.BO5_SEED_VAULT ?? 'worlds-s16-v10-hybrid-1bo5';
const SEED_VAULT_DIR = join(ROOT_DIR, 'data', 'base-strategies', SEED_VAULT_NAME);
const CAMPAIGN_ROOT = join(DATA_DIR, 'campaigns', CAMPAIGN_ID);
const CHECKPOINT_ROOT = join(DATA_DIR, '.' + CAMPAIGN_ID + '-checkpoint');
const LEDGER_PATH = join(DATA_DIR, process.env.BO5_LEDGER_NAME ?? CAMPAIGN_ID + '-calls.jsonl');
const WAR_ROOM_LEDGER_PATH = join(DATA_DIR, CAMPAIGN_ID + '-war-room-calls.jsonl');
const COACH_MEMORY_PATH = join(CAMPAIGN_ROOT, 'coach-memory.json');
const BENCHMARKS_PATH = join(CAMPAIGN_ROOT, 'benchmarks.jsonl');
const BO5_HISTORY_PATH = join(CAMPAIGN_ROOT, 'bo5-history.json');
const RESULTS_LEDGER_PATH = join(CAMPAIGN_ROOT, 'results-ledger.jsonl');
function recordResult(kind: LedgerKind, seriesId: string, sourceGeneration: number, bpMode: string,
  game: { matchId: string; seed: number; sides: { blue: string; red: string }; winningSquad: string; durationMin: number },
  supersedesMatchId?: string): void {
  appendResultLedger(RESULTS_LEDGER_PATH, [{ matchId: game.matchId, seriesId, kind, sourceGeneration, seed: game.seed, bpMode,
    sides: { blue: squadOf(game.sides.blue), red: squadOf(game.sides.red) }, winnerSquad: squadOf(game.winningSquad),
    durationMin: game.durationMin, source: 'live', supersedesMatchId }]);
}
const BASE_SEED = Number(parseArg('base-seed') ?? process.env.BO5_BASE_SEED ?? 20261601);
function parseBpMode(value: string): BpMode {
  if (value === 'rank_scrim' || value === 'coach_only' || value === 'team_scrim' || value === 'tournament_bo5') return value;
  throw new RangeError(`Invalid BP mode "${value}" (expected rank_scrim, coach_only, team_scrim or tournament_bo5)`);
}
function resolveConfiguredBpMode(): BpMode {
  const cliBp = process.argv.includes('--bp-mode') ? parseBpMode(parseArg('bp-mode') ?? '') : undefined;
  if (process.argv.includes('--local-bp')) {
    if (cliBp && cliBp !== 'rank_scrim') throw new RangeError('--local-bp conflicts with --bp-mode ' + cliBp);
    return 'rank_scrim';
  }
  if (cliBp) return cliBp;
  if (process.env.BO5_BP_MODE) return parseBpMode(process.env.BO5_BP_MODE);
  return 'tournament_bo5';
}
const BP_MODE = resolveConfiguredBpMode();
function parseInterGameHotfixMode(raw: string | undefined): 'both' | 'loser' | false {
  if (raw === undefined || raw === '' || raw === 'both' || raw === 'true') return 'both';
  if (raw === 'loser') return 'loser';
  if (raw === 'false' || raw === 'off' || raw === '0') return false;
  throw new RangeError(`Invalid interGameHotfix mode "${raw}" (expected both, loser, or false)`);
}
const INTER_GAME_HOTFIX = parseInterGameHotfixMode(parseArg('inter-game-hotfix') ?? process.env.BO5_INTER_GAME_HOTFIX);
const RAW_SEED_MODE = parseArg('seed-mode') ?? process.env.BO5_SEED_MODE ?? 'latest';
const SEED_MODE: 'best' | 'latest' = RAW_SEED_MODE === 'best' ? 'best' : 'latest';
const SEED_CORE_RESET = process.argv.includes('--seed-core-reset') || process.env.BO5_SEED_CORE_RESET === '1';
const POOL_ROTATION_ENABLED =
  !process.argv.includes('--no-pool-rotation') &&
  process.env.BO5_POOL_ROTATION !== '0' &&
  (BP_MODE === 'coach_only' ||
    BP_MODE === 'team_scrim' ||
    process.argv.includes('--pool-rotation') ||
    process.env.BO5_POOL_ROTATION === '1');
const RAW_USA_COACH_MODEL = parseArg('usa-coach') ?? process.env.BO5_USA_COACH_MODEL ?? 'cursor/claude-opus-5-5-high';
const USA_COACH_MODEL =
  RAW_USA_COACH_MODEL === 'vercel/anthropic/claude-opus-5.5' && process.env.BO5_FORCE_VERCEL_OPUS !== '1'
    ? 'cursor/claude-opus-5-5-high'
    : RAW_USA_COACH_MODEL;
const CHN_COACH_MODEL = parseArg('chn-coach') ?? process.env.BO5_CHN_COACH_MODEL ?? 'deepseek/deepseek-v4.1-flash';
const PRE_DRAFT_PITCH_ENABLED =
  !process.argv.includes('--no-pre-draft-pitch') && process.env.BO5_PRE_DRAFT_PITCH !== '0';
const PRE_DRAFT_BLUEPRINT_ENABLED =
  !process.argv.includes('--no-pre-draft-blueprint') && process.env.BO5_PRE_DRAFT_BLUEPRINT !== '0';

const LOL_BASELINE_FILES: WorkspaceFiles = createLolBaselineWorkspace(LOL_CATALOG).files;
function createSparringBaselineFiles(base: WorkspaceFiles): WorkspaceFiles {
  const out: Record<string, string> = {};
  for (const [path, src] of Object.entries(base)) {
    if (path.startsWith('heroes/')) continue;
    out[path] = src;
  }
  out['specialists.js'] = 'module.exports = [];\n';
  out['comms.js'] = 'module.exports = () => undefined;\n';
  // Calibrated 150ms (6.7 Hz) human reaction cadence outside base: empirical 8-game lol_baseline vs lol_sparring = 5-3 (62.5%, +5229g).
  out['_base_index.js'] = base['index.js']!;
  out['index.js'] = [
    "const inner = require('./_base_index');",
    'exports.createAgent = () => {',
    '  const agent = inner.createAgent();',
    '  return {',
    '    onMatchStart(init) { agent.onMatchStart?.(init); },',
    '    onTick(ctx) {',
    '      const p = ctx.self.position;',
    '      const inBase = (p.x < 1200 && p.y < 1200) || (p.x > 14800 && p.y > 14800);',
    '      if (ctx.tick > 100 && !inBase && ctx.tick % 3 !== 0 && !ctx.self.recallTicksRemaining) return {};',
    '      return agent.onTick(ctx);',
    '    },',
    '  };',
    '};',
    '',
  ].join('\n');
  return out;
}
const BENCHMARK_TARGET = process.env.BO5_BENCHMARK_TARGET === 'lol_baseline' ? 'lol_baseline' : 'lol_sparring';
const LOL_SPARRING_FILES: WorkspaceFiles = createSparringBaselineFiles(LOL_BASELINE_FILES);
const BENCHMARK_OPPONENT_FILES: WorkspaceFiles = BENCHMARK_TARGET === 'lol_baseline' ? LOL_BASELINE_FILES : LOL_SPARRING_FILES;
const BASELINE_KIB = (workspaceBytes(LOL_BASELINE_FILES) / 1024).toFixed(1);
const CATALOG_BY_SLUG = new Map<string, LolChampionSpec>(LOL_CATALOG.map((c) => [c.slug, c]));

const GATEWAY_HEADERS = { 'User-Agent': 'curl/8.7.1' };
const ALLOWED_EXTERNAL_HOSTS = new Set([
  'openrouter.ai',
  'api.openai.com',
]);
const ALLOWED_EXTERNAL_KEY_ENVS = new Set(['OPENROUTER_API_KEY', 'OPENAI_API_KEY']);
const REMOTE_SEATS: readonly SeatId[] = SEAT_IDS.filter((s) => s !== 'B1');

type FourChannel = 'ai_studio' | 'agy_subagent' | 'codex_subagent' | 'cursor_cli' | 'openrouter' | 'openai_api';

interface GatewayEndpoints {
  r1BaseUrl: string;
  r2BaseUrl: string;
}

const B2_CURSOR_MODEL = process.env.BO5_B2_CURSOR_MODEL ?? 'grok-4.7-high-fast';
const B2_CURSOR_BACKUP_MODEL = 'grok-4.7-medium-fast';
const B2_CURSOR_WISH_MODEL = process.env.BO5_B2_CURSOR_WISH_MODEL ?? 'grok-4.7-low';
const B3_CURSOR_MODEL = process.env.BO5_B3_CURSOR_MODEL ?? 'claude-opus-5-5-high';
const B3_CURSOR_BACKUP_MODEL = 'claude-opus-5-5-medium';
const B3_CURSOR_WISH_MODEL = process.env.BO5_B3_CURSOR_WISH_MODEL ?? 'claude-opus-5-5-low';
const B4_CODEX_MODEL = 'gpt-6.3-astra';

const PARTICIPANTS: Record<SeatId, { family: FamilyId; modelId: string; primaryChannel: FourChannel }> = {
  B1: { family: 'gemini', modelId: 'google/gemini-4-neon', primaryChannel: 'openai_api' },
  B2: { family: 'grok', modelId: `cursor/${B2_CURSOR_MODEL}`, primaryChannel: 'cursor_cli' },
  B3: { family: 'claude', modelId: `cursor/${B3_CURSOR_MODEL}`, primaryChannel: 'cursor_cli' },
  B4: { family: 'gpt', modelId: `codex/${B4_CODEX_MODEL}`, primaryChannel: 'codex_subagent' },
  B5: { family: 'muse', modelId: 'meta/muse-spark-1.3', primaryChannel: 'openai_api' },
  R1: { family: 'glm', modelId: 'z-ai/glm-5.4', primaryChannel: 'openrouter' },
  R2: { family: 'qwen', modelId: 'qwen/qwen4-max', primaryChannel: 'openai_api' },
  R3: { family: 'dpsk', modelId: 'deepseek/deepseek-v4.1-flash', primaryChannel: 'openai_api' },
  R4: { family: 'kimi', modelId: 'moonshotai/kimi-k3.1-pro', primaryChannel: 'openai_api' },
  R5: { family: 'seed', modelId: 'bytedance-seed/seed-2.1-turbo', primaryChannel: 'openrouter' },
};

const ENGINE_PARTICIPANTS: Record<SeatId, { family: FamilyId; modelId: string }> = bySeat((seat) => ({
  family: PARTICIPANTS[seat].family,
  modelId: PARTICIPANTS[seat].modelId,
}));

function familyForSeat(seat: SeatId): FamilyId {
  return FAMILY_IDS.find((f) => FAMILIES[f].defaultSeat === seat)!;
}

function workspaceBytes(files: WorkspaceFiles): number {
  return Object.values(files).reduce((sum, src) => sum + Buffer.byteLength(src, 'utf8'), 0);
}

function loadSavedGatewayCredentialsIfUnset(): void {
  const cfgRoot = join(homedir(), '.config');
  if (!process.env.OPENROUTER_API_KEY) {
    const r1Path = join(cfgRoot, 'openrouter', 'credentials.json');
    if (existsSync(r1Path)) {
      const raw = JSON.parse(readFileSync(r1Path, 'utf8')) as { api_key?: string; apiKey?: string; base_url?: string; baseUrl?: string };
      const key = raw.api_key ?? raw.apiKey;
      if (key) process.env.OPENROUTER_API_KEY = key;
      if (!process.env.OPENROUTER_BASE_URL && (raw.base_url ?? raw.baseUrl)) process.env.OPENROUTER_BASE_URL = (raw.base_url ?? raw.baseUrl)!;
    }
  }
  if (!process.env.OPENAI_API_KEY) {
    const r2Path = join(cfgRoot, 'openai', 'credentials.json');
    if (existsSync(r2Path)) {
      const raw = JSON.parse(readFileSync(r2Path, 'utf8')) as { api_key?: string; apiKey?: string; base_url?: string; baseUrl?: string };
      const key = raw.api_key ?? raw.apiKey;
      if (key) process.env.OPENAI_API_KEY = key;
      if (!process.env.OPENAI_BASE_URL && (raw.base_url ?? raw.baseUrl)) process.env.OPENAI_BASE_URL = (raw.base_url ?? raw.baseUrl)!;
    }
  }
}

function gatewayEndpoints(): GatewayEndpoints {
  const r1BaseUrl = process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1';
  const r2BaseUrl = process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1';
  ALLOWED_EXTERNAL_HOSTS.add(new URL(r1BaseUrl).hostname.toLowerCase());
  ALLOWED_EXTERNAL_HOSTS.add(new URL(r2BaseUrl).hostname.toLowerCase());
  return { r1BaseUrl, r2BaseUrl };
}

function classifyGatewayChannel(baseUrl: string): 'openrouter' | 'openai_api' {
  const host = new URL(baseUrl).hostname.toLowerCase();
  const r1Host = new URL(process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1').hostname.toLowerCase();
  const r2Host = new URL(process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').hostname.toLowerCase();
  if (host === 'openrouter.ai' || host === r1Host) return 'openrouter';
  if (host === 'api.openai.com' || host === r2Host) return 'openai_api';
  throw new Error(`Channel Guard VIOLATION: unauthorized external host "${host}" (URL=${baseUrl})`);
}

function assertStrictFourChannelBindings(bindings: Partial<Record<string, ModelBinding>>): void {
  for (const [seat, bind] of Object.entries(bindings)) {
    for (const candidate of [bind, ...(bind?.fallbacks ?? [])]) {
      if (!candidate) continue;
      let host: string;
      try {
        host = new URL(candidate.baseUrl).hostname.toLowerCase();
      } catch {
        throw new Error(`Channel Guard VIOLATION: malformed baseUrl for ${seat}: ${candidate.baseUrl}`);
      }
      if (!ALLOWED_EXTERNAL_HOSTS.has(host)) {
        throw new Error(
          `Channel Guard VIOLATION: ${seat} (${candidate.model}) attempted forbidden host "${host}". ` +
            `Only OpenRouter and OpenAI API gateways are permitted for external HTTP API calls (AI Studio is disabled).`,
        );
      }
      if (!ALLOWED_EXTERNAL_KEY_ENVS.has(candidate.apiKeyEnv)) {
        throw new Error(
          `Channel Guard VIOLATION: ${seat} (${candidate.model}) attempted forbidden apiKeyEnv "${candidate.apiKeyEnv}". ` +
            `Only OPENROUTER_API_KEY and OPENAI_API_KEY are permitted.`,
        );
      }
      const expectedKey = { openrouter: 'OPENROUTER_API_KEY', openai_api: 'OPENAI_API_KEY' }[classifyGatewayChannel(candidate.baseUrl)];
      if (candidate.apiKeyEnv !== expectedKey) throw new Error(`Channel Guard VIOLATION: ${seat} requires ${expectedKey} for ${host}`);
      if (seat === 'B1' && /hydrogen/i.test(candidate.model)) {
        throw new Error(`Channel Guard VIOLATION: B1 must NEVER fallback to gemini-4-hydrogen (${candidate.model}); use AGY subagent fallback instead.`);
      }
      if (/^vercel\//i.test(candidate.model) && process.env.BO5_FORCE_VERCEL_OPUS !== '1') {
        throw new Error(`Channel Guard VIOLATION: ${seat} (${candidate.model}) attempted forbidden vercel/* route.`);
      }
    }
  }
}

function buildStrictGatewayBindings(creds: GatewayEndpoints, seats: readonly SeatId[] = SEAT_IDS): Partial<Record<SeatId, ModelBinding>> {
  const r1 = (model: string, extra?: Partial<ModelBinding>): ModelBinding => ({
    model,
    baseUrl: creds.r1BaseUrl,
    apiKeyEnv: 'OPENROUTER_API_KEY',
    headers: GATEWAY_HEADERS,
    stream: true,
    ...extra,
  });
  const r2 = (model: string, extra?: Partial<ModelBinding>): ModelBinding => ({
    model,
    baseUrl: creds.r2BaseUrl,
    apiKeyEnv: 'OPENAI_API_KEY',
    headers: GATEWAY_HEADERS,
    stream: true,
    ...extra,
  });

  const bindings: Partial<Record<SeatId, ModelBinding>> = {
    // B1 primary: OpenAI-compatible gateway google/gemini-4-neon ONLY (NEVER ai_studio, NEVER gemini-4-hydrogen).
    // On transport/provider failure, cmdEvolveRemote leaves B1 un-checkpointed for AGY subagent fallback -> validate-b1.
    B1: r2('google/gemini-4-neon', {
      reasoningEffort: 'medium',
      timeoutMs: 0,
      fallbacks: [r1('google/gemini-4-neon', { reasoningEffort: 'medium', timeoutMs: 0 })],
    }),
    B2: r2('x-ai/grok-4.7', {
      reasoningEffort: 'medium',
      timeoutMs: 0,
      fallbacks: [r1('x-ai/grok-4.5', { reasoningEffort: 'medium', timeoutMs: 0 })],
    }),
    B3: r1('anthropic/claude-opus-5.5', {
      useJsonObjectFormat: false,
      timeoutMs: 0,
      fallbacks: [
        r2('anthropic/claude-opus-5-5', { useJsonObjectFormat: false, timeoutMs: 0 }),
        r1('anthropic/claude-opus-5-5', { useJsonObjectFormat: false, timeoutMs: 0 }),
      ],
    }),
    // B4 fallback ONLY (primary is Codex CLI subagent)
    B4: r2(`openai/${B4_CODEX_MODEL}`, {
      reasoningEffort: 'medium',
      timeoutMs: 0,
      fallbacks: [r1(`openai/${B4_CODEX_MODEL}`, { reasoningEffort: 'medium', timeoutMs: 0 })],
    }),
    // B5 strictly OpenAI-compatible primary gateway
    B5: r2('meta/muse-spark-1.3', {
      reasoningEffort: 'medium',
      timeoutMs: 0,
    }),
    R1: r1('z-ai/glm-5.4', {
      reasoningEffort: 'medium',
      timeoutMs: 0,
      fallbacks: [
        r2('z-ai/glm-5.3', { reasoningEffort: 'medium', timeoutMs: 0 }),
        r1('z-ai/glm-5.3', { reasoningEffort: 'medium', timeoutMs: 0 }),
      ],
    }),
    R2: r2('qwen/qwen4-max', {
      reasoningEffort: 'medium',
      timeoutMs: 0,
      fallbacks: [
        r2('qwen/qwen3.8-max', { reasoningEffort: 'medium', timeoutMs: 0 }),
        r1('qwen/qwen3.8-max', { reasoningEffort: 'medium', timeoutMs: 0 }),
      ],
    }),
    R3: r2('deepseek/deepseek-v4.1-flash', {
      reasoningEffort: 'max',
      timeoutMs: 0,
      fallbacks: [r1('deepseek/deepseek-v4.1-flash', { reasoningEffort: 'high', timeoutMs: 0 })],
    }),
    R4: r2('moonshotai/kimi-k3.1-pro', {
      reasoningEffort: 'medium',
      timeoutMs: 0,
      fallbacks: [r1('moonshotai/kimi-k3.1-pro', { reasoningEffort: 'medium', timeoutMs: 0 })],
    }),
    R5: r1('bytedance-seed/seed-2.1-turbo', {
      reasoningEffort: 'low',
      timeoutMs: 360_000,
      fallbacks: [r2('bytedance-seed/seed-2.1-turbo', { reasoningEffort: 'low', timeoutMs: 360_000 })],
    }),
  };

  const selected = Object.fromEntries(seats.map(seat => [seat, bindings[seat]!]));
  assertStrictFourChannelBindings(selected);
  return selected;
}

// The external provider prepares every fallback up front. Only supply routes with configured keys.
function evolutionBindingsForSeats(creds: GatewayEndpoints, seats: readonly SeatId[], env = process.env) {
  const bindings = buildStrictGatewayBindings(creds, seats);
  for (const seat of seats) {
    const { fallbacks = [], ...primary } = bindings[seat]!;
    if (seat !== 'B4' && !env[primary.apiKeyEnv]) {
      throw new Error(`Missing configured API key environment variable: ${primary.apiKeyEnv} (${seat})`);
    }
    const [first, ...rest] = [primary, ...fallbacks].filter(b => env[b.apiKeyEnv]);
    if (first) bindings[seat] = { ...first, fallbacks: rest };
    else delete bindings[seat]; // B4 needs no HTTP credentials to use Codex CLI.
  }
  return bindings;
}

const longTimeoutFetch: typeof fetch = (input, init) =>
  new Promise<Response>((resolve, reject) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(urlStr);
    try {
      assertLiveModelCallsAllowed(url.hostname);
    } catch (offline) {
      reject(offline);
      return;
    }
    // Double-lock transport layer: never send an HTTP request to any unauthorized external host!
    if (!ALLOWED_EXTERNAL_HOSTS.has(url.hostname.toLowerCase())) {
      reject(new Error(`Channel Transport Guard BLOCKED request to forbidden host: ${url.hostname}`));
      return;
    }
    const transport = url.protocol === 'http:' ? httpRequest : httpsRequest;
    const reqHeaders: Record<string, string> = {};
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => {
        reqHeaders[key] = value;
      });
    }
    if (!reqHeaders['accept-encoding']) reqHeaders['accept-encoding'] = 'identity';
    const bodyText = typeof init?.body === 'string' ? init.body : undefined;
    if (bodyText !== undefined && !reqHeaders['content-length']) {
      reqHeaders['content-length'] = String(Buffer.byteLength(bodyText, 'utf8'));
    }
    const req = transport(
      url,
      {
        method: init?.method ?? 'GET',
        headers: reqHeaders,
        agent: false,
        signal: init?.signal ?? undefined,
      },
      (res) => {
        const status = res.statusCode ?? 500;
        if (init?.redirect === 'error' && status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          reject(new TypeError(`Unexpected redirect (${status})`));
          return;
        }
        const headers = new Headers();
        for (const [key, val] of Object.entries(res.headers)) {
          if (Array.isArray(val)) for (const v of val) headers.append(key, v);
          else if (val !== undefined) headers.set(key, val);
        }
        const emptyBody = status === 204 || status === 205 || status === 304;
        const webBody = emptyBody ? (res.resume(), null) : (Readable.toWeb(res) as ReadableStream);
        resolve(new Response(webBody, { status, statusText: res.statusMessage, headers }));
      },
    );
    req.setTimeout(0);
    req.on('error', (err) => reject(err));
    if (bodyText !== undefined) req.write(bodyText);
    req.end();
  });

function runWorkerScrim(input: ScrimMatchInput): ReturnType<typeof runScrimMatch> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./showcase-scrim-worker.mjs', import.meta.url), {
      workerData: input,
      execArgv: [],
    });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => {
      if (code !== 0) reject(new Error(`Scrim worker exited unexpectedly (${code})`));
    });
  });
}

function createEngine(dataDir = DATA_DIR) {
  const stub = new StubEvolutionProvider();
  return new ScrimCampaignEngine({
    dataDir,
    provider: {
      name: 'external_api',
      participants: ENGINE_PARTICIPANTS,
      evolveSeat: (i) => stub.evolveSeat(i),
      selectChampion: (i) => stub.selectChampion(i),
      createPlaybook: (i) => stub.createPlaybook(i),
    },
    scrimCoachProvider: stub,
    independentScrimRunner: runWorkerScrim,
    simulator: createRiftSimulator(),
    catalog: LOL_CATALOG,
    recordRepresentativeReplay: true,
    recordReplayEvery: 1,
  });
}

function loadJsWorkspaceFromDir(dir: string): WorkspaceFiles {
  const out: Record<string, string> = Object.create(null);
  const walk = (prefix: string) => {
    const cur = join(dir, prefix);
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(rel);
      } else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.md'))) {
        out[rel] = readFileSync(join(dir, rel), 'utf8');
      }
    }
  };
  walk('');
  return SeatWorkspace.fromFiles(out).files;
}

function buildHybridCoreResetWorkspace(seedFiles: WorkspaceFiles): WorkspaceFiles {
  const out: Record<string, string> = {};
  for (const [path, src] of Object.entries(LOL_BASELINE_FILES)) {
    if (!path.startsWith('heroes/')) out[path] = src;
  }
  const slugs: string[] = [];
  for (const [path, src] of Object.entries(seedFiles).sort(([a], [b]) => a.localeCompare(b))) {
    if (!path.startsWith('heroes/') || !path.endsWith('.js')) continue;
    out[path] = src;
    slugs.push(path.slice('heroes/'.length, -3));
  }
  out['specialists.js'] = specialistManifest(slugs);
  if (typeof seedFiles['notes.md'] === 'string') out['notes.md'] = seedFiles['notes.md'];
  return SeatWorkspace.fromFiles(out).files;
}

function loadSeedGen0Workspaces(): Record<SeatId, WorkspaceFiles> {
  return bySeat((seat) => {
    const family = familyForSeat(seat);
    const subDir = SEED_MODE === 'latest' ? 'latest' : 'best-checkpoint';
    const seedDir = join(SEED_VAULT_DIR, `${seat}-${family}`, subDir);
    const altDir = join(SEED_VAULT_DIR, `${seat}-${family}`, subDir === 'latest' ? 'best-checkpoint' : 'latest');
    const loaded = existsSync(seedDir)
      ? loadJsWorkspaceFromDir(seedDir)
      : existsSync(altDir)
        ? loadJsWorkspaceFromDir(altDir)
        : LOL_BASELINE_FILES;
    return SEED_CORE_RESET ? buildHybridCoreResetWorkspace(loaded) : loaded;
  });
}

function readCoachMemories(): Record<'blue' | 'red', CoachMemory> {
  if (!existsSync(COACH_MEMORY_PATH)) {
    return { blue: createEmptyCoachMemory(), red: createEmptyCoachMemory() };
  }
  try {
    const parsed = JSON.parse(readFileSync(COACH_MEMORY_PATH, 'utf8')) as Partial<Record<'blue' | 'red', CoachMemory>>;
    return {
      blue: parsed.blue ?? createEmptyCoachMemory(),
      red: parsed.red ?? createEmptyCoachMemory(),
    };
  } catch {
    return { blue: createEmptyCoachMemory(), red: createEmptyCoachMemory() };
  }
}

function appendWarRoomLedger(entry: WarRoomCallRecord & { ts: string; campaignId: string; bo5: number; gameNumber?: number }): void {
  mkdirSync(DATA_DIR, { recursive: true });
  appendFileSync(WAR_ROOM_LEDGER_PATH, JSON.stringify(entry) + '\n', 'utf8');
}

function wrapWarRoomClientForCursorCli(
  httpClient: WarRoomChatClient,
  options: {
    bpMode: BpMode;
    onCall?: (rec: WarRoomCallRecord) => void;
  },
): WarRoomChatClient {
  return {
    async complete(params) {
      if (options.bpMode === 'coach_only' && params.speaker !== 'coach' && params.operation !== 'bp_wish') {
        throw new Error(`coach_only mode skips non-wish player war-room call (${params.slot}/${params.operation})`);
      }
      const usaCoachOnCursor = params.slot === 'coach:usa' && /^cursor\//i.test(USA_COACH_MODEL);
      if (params.slot !== 'B2' && params.slot !== 'B3' && !usaCoachOnCursor) {
        return httpClient.complete(params);
      }
      const cursorModel = usaCoachOnCursor
        ? USA_COACH_MODEL.replace(/^cursor\//i, '') || 'claude-opus-5-5-high'
        : params.slot === 'B2'
          ? params.operation === 'bp_wish'
            ? B2_CURSOR_WISH_MODEL
            : B2_CURSOR_MODEL
          : params.operation === 'bp_wish'
            ? B3_CURSOR_WISH_MODEL
            : B3_CURSOR_MODEL;
      const cursorBackupModel = usaCoachOnCursor
        ? 'claude-opus-5-5-medium'
        : params.slot === 'B2'
          ? B2_CURSOR_BACKUP_MODEL
          : B3_CURSOR_BACKUP_MODEL;
      const prompt =
        params.messages
          .map((m) =>
            m.role === 'system'
              ? `[SYSTEM]\n${m.content}`
              : m.role === 'assistant'
                ? `[ASSISTANT]\n${m.content}`
                : m.content,
          )
          .join('\n\n') + '\n\nReturn ONLY the required JSON object without markdown fences.';
      const bin = await resolveCursorAgentBin();
      let lastCursorErr: unknown;
      for (const candidateModel of [cursorModel, cursorBackupModel]) {
        const startedAt = Date.now();
        try {
          const raw = await runCursorAgent(
            bin,
            ['-p', '--output-format', 'stream-json', '--stream-partial-output', '--mode', 'ask', '--trust', '--model', candidateModel],
            prompt,
            { idleTimeoutMs: 180_000 },
          );
          const parsed = parseCursorStreamJsonReply(raw);
          const latencyMs = parsed.durationMs ?? Date.now() - startedAt;
          const modelLabel = `cursor/${candidateModel}`;
          const rec: WarRoomCallRecord = {
            side: params.side,
            speaker: params.speaker,
            operation: params.operation,
            model: modelLabel,
            baseUrl: 'cursor-cli://local',
            usedFallback: candidateModel !== cursorModel,
            latencyMs,
            ...(parsed.promptTokens !== undefined ? { promptTokens: parsed.promptTokens } : {}),
            ...(parsed.completionTokens !== undefined ? { completionTokens: parsed.completionTokens } : {}),
            ...(parsed.totalTokens !== undefined ? { totalTokens: parsed.totalTokens } : {}),
            costUsd: 0,
          };
          options.onCall?.(rec);
          return {
            content: parsed.reply,
            model: modelLabel,
            baseUrl: 'cursor-cli://local',
            usedFallback: candidateModel !== cursorModel,
            latencyMs,
            ...(parsed.promptTokens !== undefined ? { promptTokens: parsed.promptTokens } : {}),
            ...(parsed.completionTokens !== undefined ? { completionTokens: parsed.completionTokens } : {}),
            ...(parsed.totalTokens !== undefined ? { totalTokens: parsed.totalTokens } : {}),
            costUsd: 0,
          };
        } catch (cursorErr) {
          lastCursorErr = cursorErr;
          console.warn(
            `[war-room] ${params.slot} (${params.operation}) Cursor CLI ${candidateModel} error (${cursorErr instanceof Error ? cursorErr.message.slice(0, 140) : String(cursorErr)})`,
          );
        }
      }
      console.warn(
        `[war-room] ${params.slot} (${params.operation}) Cursor CLI exhausted (${lastCursorErr instanceof Error ? lastCursorErr.message.slice(0, 120) : String(lastCursorErr)}); falling back to HTTP...`,
      );
      const fb = await httpClient.complete(params);
      return { ...fb, usedFallback: true };
    },
  };
}

function readWarRoomLedger(): Array<WarRoomCallRecord & { ts: string; campaignId: string; bo5: number; gameNumber?: number }> {
  return readJsonlSafely<WarRoomCallRecord & { ts: string; campaignId: string; bo5: number; gameNumber?: number }>(
    WAR_ROOM_LEDGER_PATH,
  );
}

function buildWarRoomBindings(
  creds: GatewayEndpoints,
  mode: Exclude<BpMode, 'rank_scrim'>,
  env = process.env,
  options?: { includePlayers?: boolean },
): Record<string, ModelBinding> {
  const out: Record<string, ModelBinding> = {};
  const r1 = (model: string, extra?: Partial<ModelBinding>): ModelBinding => ({
    model,
    baseUrl: creds.r1BaseUrl,
    apiKeyEnv: 'OPENROUTER_API_KEY',
    headers: GATEWAY_HEADERS,
    stream: true,
    reasoningEffort: 'low',
    timeoutMs: 120_000,
    ...extra,
  });
  const r2 = (model: string, extra?: Partial<ModelBinding>): ModelBinding => ({
    model,
    baseUrl: creds.r2BaseUrl,
    apiKeyEnv: 'OPENAI_API_KEY',
    headers: GATEWAY_HEADERS,
    stream: true,
    reasoningEffort: 'low',
    timeoutMs: 120_000,
    ...extra,
  });

  if (mode !== 'coach_only' || options?.includePlayers) {
    const seatBindings = buildStrictGatewayBindings(creds);
    for (const [seat, b] of Object.entries(seatBindings)) {
      if (!b) continue;
      const isClaude = /claude|anthropic/i.test(b.model);
      const preserveMaxReasoning = b.reasoningEffort === 'max' || b.reasoningEffort === 'xhigh';
      const seatTimeout = isClaude || preserveMaxReasoning ? 180_000 : 90_000;
      const fbTimeout = isClaude ? 90_000 : 60_000;
      const fixedFallbacks = b.fallbacks?.map((fb) => ({
        ...fb,
        reasoningEffort: isClaude ? undefined : fb.reasoningEffort === 'max' || fb.reasoningEffort === 'high' ? fb.reasoningEffort : ('low' as const),
        timeoutMs: fb.timeoutMs && fb.timeoutMs > 0 ? fb.timeoutMs : fbTimeout,
      }));
      out[seat] = isClaude
        ? { ...b, useJsonObjectFormat: false, reasoningEffort: undefined, timeoutMs: seatTimeout, ...(fixedFallbacks ? { fallbacks: fixedFallbacks } : {}) }
        : { ...b, reasoningEffort: preserveMaxReasoning ? b.reasoningEffort : 'low', timeoutMs: seatTimeout, ...(fixedFallbacks ? { fallbacks: fixedFallbacks } : {}) };
    }
    // B1 uses OpenAI-compatible google/gemini-4-neon with OpenRouter google/gemini-4-neon backup (NEVER ai_studio or gemini-4-hydrogen).
    out.B1 = r2('google/gemini-4-neon', {
      reasoningEffort: 'low',
      timeoutMs: 60_000,
      fallbacks: [r1('google/gemini-4-neon', { reasoningEffort: 'low', timeoutMs: 60_000 })],
    });

    // B3 voice-room pitches strictly use non-Vercel direct anthropic/claude-opus-5.5 + anthropic/claude-opus-5-5 fallback.
    out.B3 = r1('anthropic/claude-opus-5.5', {
      useJsonObjectFormat: false,
      reasoningEffort: undefined,
      timeoutMs: 75_000,
      fallbacks: [
        r2('anthropic/claude-opus-5-5', { useJsonObjectFormat: false, reasoningEffort: undefined, timeoutMs: 75_000 }),
        r1('anthropic/claude-opus-5-5', { useJsonObjectFormat: false, reasoningEffort: undefined, timeoutMs: 75_000 }),
      ],
    });

    // B4 code evolution stays Codex CLI gpt-6.3-astra; for lightweight HTTP War-Room pitches add live gpt-6.2-astra HTTP fallbacks.
    if (out.B4) {
      out.B4 = {
        ...out.B4,
        fallbacks: [
          ...(out.B4.fallbacks ?? []),
          r2('openai/gpt-6.2-astra', { reasoningEffort: 'low', timeoutMs: 60_000 }),
          r1('openai/gpt-6.2-astra', { reasoningEffort: 'low', timeoutMs: 60_000 }),
        ],
      };
    }
  }

  const routeForCoachSlug = (rawSlug: string, extra?: Partial<ModelBinding>) => {
    const cleaned = rawSlug.replace(/^r[12]\//i, '');
    const prefersR2 =
      /^r2\//i.test(rawSlug) ||
      /^(?:anthropic|deepseek|google|meta|moonshotai|openai|qwen|x-ai|z-ai)\//i.test(cleaned);
    return prefersR2 ? r2(cleaned, extra) : r1(cleaned, extra);
  };

  // USA Head Coach: primary Cursor CLI claude-opus-5-5-high (intercepted by wrapWarRoomClientForCursorCli); HTTP binding serves as last-resort fallback
  const usaHttpSlug = /^cursor\//i.test(USA_COACH_MODEL) ? 'anthropic/claude-opus-5.5' : USA_COACH_MODEL;
  out['coach:usa'] = /claude|anthropic/i.test(usaHttpSlug)
    ? routeForCoachSlug(usaHttpSlug, {
        useJsonObjectFormat: false,
        reasoningEffort: undefined,
        fallbacks: [
          r2('anthropic/claude-opus-5-5', { useJsonObjectFormat: false, reasoningEffort: undefined }),
          r1('anthropic/claude-opus-5.5', { useJsonObjectFormat: false, reasoningEffort: undefined }),
        ].filter((fb) => fb.model !== usaHttpSlug.replace(/^r[12]\//i, '')),
      })
    : routeForCoachSlug(usaHttpSlug, {
        fallbacks: [
          r2('deepseek/deepseek-v4.1-flash'),
          r1('z-ai/glm-5.4'),
          r2('z-ai/glm-5.3'),
          r2('qwen/qwen4-max'),
        ].filter((fb) => fb.model !== usaHttpSlug.replace(/^r[12]\//i, '')),
      });

  // CHN Head Coach: default OpenAI-compatible deepseek/deepseek-v4.1-flash with MAX native reasoning chain
  const chnNormModel = CHN_COACH_MODEL.replace(/^r[12]\//i, '');
  const chnIsDeepSeek41 = /deepseek-v4\.1-flash/i.test(chnNormModel);
  const chnCoachFallbacks = [
    r2('deepseek/deepseek-v4.1-flash', { reasoningEffort: 'max', timeoutMs: 240_000 }),
    r1('deepseek/deepseek-v4.1-flash', { reasoningEffort: 'high', timeoutMs: 180_000 }),
    r1('z-ai/glm-5.4'),
    r2('z-ai/glm-5.3'),
    r2('qwen/qwen4-max'),
  ].filter((fb) => fb.model !== chnNormModel);
  out['coach:chn'] = /claude|anthropic/i.test(chnNormModel)
    ? routeForCoachSlug(CHN_COACH_MODEL, {
        useJsonObjectFormat: false,
        reasoningEffort: undefined,
        fallbacks: chnCoachFallbacks,
      })
    : routeForCoachSlug(CHN_COACH_MODEL, {
        ...(chnIsDeepSeek41 ? { reasoningEffort: 'max', timeoutMs: 240_000 } : {}),
        fallbacks: chnCoachFallbacks,
      });

  assertStrictFourChannelBindings(out);
  if (mode === 'coach_only') {
    for (const [slot, primary] of Object.entries(out)) {
      if (![primary, ...(primary.fallbacks ?? [])].some(b => env[b.apiKeyEnv])) {
        throw new Error(`Missing configured API key environment variable: ${primary.apiKeyEnv} (${slot})`);
      }
    }
  }
  return out;
}

function loadPrevRoundSeatPicks(bo5: number): Record<SeatId, Map<string, { games: number; wins: number }>> | undefined {
  if (bo5 < 2) return undefined;
  const prevMatchesPath = join(CAMPAIGN_ROOT, 'generations', String(bo5 - 1), 'matches.json');
  if (!existsSync(prevMatchesPath)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(prevMatchesPath, 'utf8')) as unknown;
    if (!Array.isArray(parsed)) return undefined;
    const out = bySeat(() => new Map<string, { games: number; wins: number }>());
    for (const m of parsed as MatchScrimTelemetry[]) {
      for (const physSeat of SEAT_IDS) {
        const s = m.seats[physSeat];
        if (!s) continue;
        const trainSeat = s.trainingSeat ?? physSeat;
        const won = sideOf(physSeat) === m.winner;
        const cur = out[trainSeat].get(s.championId) ?? { games: 0, wins: 0 };
        cur.games += 1;
        if (won) cur.wins += 1;
        out[trainSeat].set(s.championId, cur);
      }
    }
    return out;
  } catch {
    return undefined;
  }
}

interface ChampProcessAcc {
  games: number;
  wins: number;
  csDiffSum: number;
  tradeHpSum: number;
  dpmSum: number;
  blindGames: number;
  blindWins: number;
  counterGames: number;
  counterWins: number;
}

interface SeatProcessDominanceData {
  byChamp: Map<string, ChampProcessAcc>;
  archetypes: ArchetypeCombatProfile[];
  lastPlayedVersion?: string;
}

function archetypeLabelForChampion(spec: LolChampionSpec | undefined, role: LaneRole): string {
  if (!spec) return '其他';
  if (spec.class === 'Fighter') return '战士';
  if (spec.class === 'Tank') return role === 'support' ? '硬辅' : '坦克';
  if (spec.class === 'Support') return spec.archetype === 'hook_engage' ? '硬辅' : '软辅';
  if (spec.class === 'Mage') return '法师';
  if (spec.class === 'Assassin') return '刺客';
  if (spec.class === 'Marksman') return '射手';
  return spec.class;
}

function loadCampaignProcessDominance(campaignIds: readonly string[]): Record<SeatId, SeatProcessDominanceData> {
  const byChampMap = bySeat(() => new Map<string, ChampProcessAcc>());
  const byArchMap = bySeat(() => new Map<string, { games: number; wins: number; csDiffSum: number; tradeHpSum: number; dpmSum: number }>());
  const lastVer = bySeat<string | undefined>(() => undefined);

  const ingestGame = (
    g: {
      draft?: { selections?: ReadonlyArray<{ action?: string; championId?: string; step?: number }> };
      telemetry?: MatchScrimTelemetry;
    },
    trackLastVersion: boolean,
  ) => {
    const tel = g.telemetry;
    if (!tel || (tel.winner !== 'blue' && tel.winner !== 'red') || !tel.seats) return;
    const durMin = Math.max(1, (tel.durationTicks ?? 24_000) / (60 * TICK_RATE_HZ));
    const pickStep = new Map<string, number>();
    for (const sel of g.draft?.selections ?? []) {
      if (sel.action === 'pick' && sel.championId && typeof sel.step === 'number') {
        pickStep.set(sel.championId, sel.step);
      }
    }
    const bSeats = seatsForSide('blue');
    const rSeats = seatsForSide('red');
    for (let li = 0; li < 5; li++) {
      const bp = bSeats[li]!;
      const rp = rSeats[li]!;
      for (const [myPhys, oppPhys] of [
        [bp, rp],
        [rp, bp],
      ] as const) {
        const me = tel.seats[myPhys];
        const opp = tel.seats[oppPhys];
        if (!me?.championId) continue;
        const trainSeat = me.trainingSeat ?? myPhys;
        const role = roleOf(trainSeat);
        const won = sideOf(myPhys) === tel.winner;
        const csDiff = (me.csAt10Min ?? 0) - (opp?.csAt10Min ?? 0);
        const tradeHp = me.laneTradeNetHp ?? 0;
        const dpm = (me.damageDealt ?? 0) / durMin;
        const ms = pickStep.get(me.championId) ?? 0;
        const os = opp?.championId ? (pickStep.get(opp.championId) ?? 0) : 0;

        const cAcc = byChampMap[trainSeat].get(me.championId) ?? {
          games: 0,
          wins: 0,
          csDiffSum: 0,
          tradeHpSum: 0,
          dpmSum: 0,
          blindGames: 0,
          blindWins: 0,
          counterGames: 0,
          counterWins: 0,
        };
        cAcc.games++;
        if (won) cAcc.wins++;
        cAcc.csDiffSum += csDiff;
        cAcc.tradeHpSum += tradeHp;
        cAcc.dpmSum += dpm;
        if (ms > 0 && os > 0) {
          if (ms < os) {
            cAcc.blindGames++;
            if (won) cAcc.blindWins++;
          } else if (ms > os) {
            cAcc.counterGames++;
            if (won) cAcc.counterWins++;
          }
        }
        byChampMap[trainSeat].set(me.championId, cAcc);

        const archLabel = archetypeLabelForChampion(CATALOG_BY_SLUG.get(me.championId), role);
        const aAcc = byArchMap[trainSeat].get(archLabel) ?? {
          games: 0,
          wins: 0,
          csDiffSum: 0,
          tradeHpSum: 0,
          dpmSum: 0,
        };
        aAcc.games++;
        if (won) aAcc.wins++;
        aAcc.csDiffSum += csDiff;
        aAcc.tradeHpSum += tradeHp;
        aAcc.dpmSum += dpm;
        byArchMap[trainSeat].set(archLabel, aAcc);

        if (trackLastVersion && me.version) lastVer[trainSeat] = me.version;
      }
    }
  };

  for (let idx = 0; idx < campaignIds.length; idx++) {
    const cid = campaignIds[idx]!;
    const seriesRoot = join(DATA_DIR, 'campaigns', cid, 'series');
    if (existsSync(seriesRoot)) {
      const dirs = readdirSync(seriesRoot)
        .filter((d) => /^bo5-\d+$/.test(d))
        .sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
      for (const d of dirs) {
        const sp = join(seriesRoot, d, 'series.json');
        if (!existsSync(sp)) continue;
        try {
          const parsed = JSON.parse(readFileSync(sp, 'utf8')) as {
            games?: Array<{
              draft?: { selections?: ReadonlyArray<{ action?: string; championId?: string; step?: number }> };
              telemetry?: MatchScrimTelemetry;
            }>;
          };
          for (const g of parsed.games ?? []) ingestGame(g, idx === 0);
        } catch {
          // Ignore malformed series file
        }
      }
    }
    if (idx === 0) {
      const showcaseRoot = join(DATA_DIR, 'series');
      if (existsSync(showcaseRoot)) {
        const sDirs = readdirSync(showcaseRoot)
          .filter((d) => d.startsWith(`${cid}-`))
          .sort();
        for (const d of sDirs) {
          const sp = join(showcaseRoot, d, 'series.json');
          if (!existsSync(sp)) continue;
          try {
            const parsed = JSON.parse(readFileSync(sp, 'utf8')) as {
              games?: Array<{
                draft?: { selections?: ReadonlyArray<{ action?: string; championId?: string; step?: number }> };
                telemetry?: MatchScrimTelemetry;
              }>;
            };
            for (const g of parsed.games ?? []) ingestGame(g, false);
          } catch {
            // Ignore malformed showcase series
          }
        }
      }
    }
  }

  return bySeat((seat) => {
    const archetypes: ArchetypeCombatProfile[] = [...byArchMap[seat].entries()]
      .filter(([, v]) => v.games >= 2)
      .sort((a, b) => b[1].games - a[1].games)
      .map(([archetype, v]) => ({
        archetype,
        games: v.games,
        wins: v.wins,
        avgCsDiff10: Number((v.csDiffSum / v.games).toFixed(1)),
        avgTradeNetHp: Math.round(v.tradeHpSum / v.games),
        dpm: Math.round(v.dpmSum / v.games),
      }));
    return {
      byChamp: byChampMap[seat],
      archetypes,
      ...(lastVer[seat] ? { lastPlayedVersion: lastVer[seat] } : {}),
    };
  });
}

function summarizeSeatPrivateCodeProfile(trainSeat: SeatId, seatFiles?: WorkspaceFiles): string | undefined {
  if (!seatFiles) return undefined;
  const role = roleOf(trainSeat);
  const heroModules = Object.entries(seatFiles)
    .filter(([p]) => p.startsWith('heroes/') && p.endsWith('.js'))
    .map(([p, src]) => {
      const slug = p.slice('heroes/'.length, -'.js'.length);
      const bytes = Buffer.byteLength(src, 'utf8');
      const arch = archetypeLabelForChampion(CATALOG_BY_SLUG.get(slug), role);
      return { slug, bytes, arch };
    })
    .sort((a, b) => b.bytes - a.bytes);

  const archCounts = new Map<string, number>();
  for (const hm of heroModules) archCounts.set(hm.arch, (archCounts.get(hm.arch) ?? 0) + 1);
  const archBreakdown = [...archCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${k}${n}`)
    .join('/');
  const topHeroMods = heroModules
    .slice(0, 6)
    .map((h) => `${h.slug}(${(h.bytes / 1024).toFixed(1)}KB/${h.arch})`)
    .join(', ');

  const traits: string[] = [];
  if (seatFiles['macro.js']?.includes('public.epics')) traits.push('全图史诗预判');
  if (seatFiles['index.js']?.includes('smiteApproach') || seatFiles['index.js']?.includes('order.secure')) {
    traits.push('进坑惩戒防拉扯锁');
  }
  if (seatFiles['base.js']?.includes('@arena/sdk/decision')) traits.push('对线迟滞防抖锁');
  if (seatFiles['recall.js']?.includes('instantCast')) traits.push('16向瞬发逃生闪现');
  const ver = workspaceVersion(seatFiles, 'v29').slice(0, 12);

  const parts = [`版本=${ver}`];
  if (heroModules.length > 0) {
    parts.push(`手写专精${heroModules.length}个(${archBreakdown}: ${topHeroMods})`);
  }
  if (traits.length > 0) parts.push(`内核特性=[${traits.join(', ')}]`);
  return parts.join(' | ');
}

function extractSeatPrivateNoteForPitch(trainSeat: SeatId, seatFiles?: WorkspaceFiles): string | undefined {
  if (!seatFiles) return undefined;
  const codeSummary = summarizeSeatPrivateCodeProfile(trainSeat, seatFiles);
  const rawNotes = (seatFiles['notes.md'] ?? '').replace(/\s+/g, ' ').trim();
  const tailNote = rawNotes.length > 260 ? `...${rawNotes.slice(-260)}` : rawNotes;
  return [codeSummary, tailNote ? `最新私有笔记: ${tailNote}` : ''].filter(Boolean).join('\n');
}

function buildDominanceListsForSeat(params: {
  rawRows: ReadonlyArray<{
    championId: string;
    games: number;
    wins: number;
    kda?: number;
    weightedWr?: number;
    weightedGames?: number;
    latestG?: number;
    latestW?: number;
  }>;
  role: LaneRole;
  specialists: readonly string[];
  dom: SeatProcessDominanceData;
  requireRoleFit?: (slug: string) => boolean;
}): {
  topChampions: ChampionDominanceEntry[];
  struggledChampions: ChampionDominanceEntry[];
  counterBlades: ChampionDominanceEntry[];
  falseComfortTraps: ChampionDominanceEntry[];
  archetypeProfiles: ArchetypeCombatProfile[];
} {
  const { rawRows, role, specialists, dom, requireRoleFit } = params;
  const specSet = new Set(specialists);
  const fit = requireRoleFit ?? (() => true);

  const enriched: Array<
    ChampionDominanceEntry & {
      weightedWr?: number;
      weightedGames?: number;
      latestG?: number;
      latestW?: number;
    }
  > = rawRows.map((r) => {
    const p = dom.byChamp.get(r.championId);
    return {
      championId: r.championId,
      games: r.games,
      wins: r.wins,
      ...(r.kda !== undefined ? { kda: r.kda } : {}),
      ...(p && p.games > 0
        ? {
            avgCsDiff10: Number((p.csDiffSum / p.games).toFixed(1)),
            avgTradeNetHp: Math.round(p.tradeHpSum / p.games),
            dpm: Math.round(p.dpmSum / p.games),
            ...(p.blindGames > 0 ? { blindGames: p.blindGames, blindWins: p.blindWins } : {}),
            ...(p.counterGames > 0 ? { counterGames: p.counterGames, counterWins: p.counterWins } : {}),
          }
        : {}),
      ...(r.weightedWr !== undefined ? { weightedWr: r.weightedWr } : {}),
      ...(r.weightedGames !== undefined ? { weightedGames: r.weightedGames } : {}),
      ...(r.latestG !== undefined ? { latestG: r.latestG } : {}),
      ...(r.latestW !== undefined ? { latestW: r.latestW } : {}),
    };
  });

  const stripMeta = (e: ChampionDominanceEntry): ChampionDominanceEntry => ({
    championId: e.championId,
    games: e.games,
    wins: e.wins,
    ...(e.kda !== undefined ? { kda: e.kda } : {}),
    ...(e.avgCsDiff10 !== undefined ? { avgCsDiff10: e.avgCsDiff10 } : {}),
    ...(e.avgTradeNetHp !== undefined ? { avgTradeNetHp: e.avgTradeNetHp } : {}),
    ...(e.dpm !== undefined ? { dpm: e.dpm } : {}),
    ...(e.blindGames !== undefined ? { blindGames: e.blindGames, blindWins: e.blindWins } : {}),
    ...(e.counterGames !== undefined ? { counterGames: e.counterGames, counterWins: e.counterWins } : {}),
  });

  const falseComfortTraps = enriched
    .filter(
      (e) =>
        role !== 'support' &&
        e.games >= 3 &&
        e.wins >= 2 &&
        e.avgCsDiff10 !== undefined &&
        e.avgCsDiff10 <= -15 &&
        (e.avgTradeNetHp ?? 0) <= -1200,
    )
    .sort((a, b) => (a.avgCsDiff10 ?? 0) - (b.avgCsDiff10 ?? 0))
    .slice(0, 4)
    .map(stripMeta);
  const trapSet = new Set(falseComfortTraps.map((t) => t.championId));

  const counterBlades = enriched
    .filter((e) => {
      if (role === 'support' || trapSet.has(e.championId) || !fit(e.championId)) return false;
      if ((e.avgCsDiff10 ?? 0) < 10 || (e.avgTradeNetHp ?? 0) < 400) return false;
      const counterWr = (e.counterGames ?? 0) > 0 ? (e.counterWins ?? 0) / (e.counterGames ?? 1) : 0;
      const blindWr = (e.blindGames ?? 0) > 0 ? (e.blindWins ?? 0) / (e.blindGames ?? 1) : 0;
      const lostBlindOnly = e.games >= 2 && e.wins / e.games < 0.5 && (e.blindGames ?? 0) > 0 && (e.blindWins ?? 0) === 0;
      const strongCounter = (e.counterGames ?? 0) >= 1 && counterWr >= 0.5 && ((e.blindGames ?? 0) === 0 || counterWr >= blindWr);
      return lostBlindOnly || strongCounter;
    })
    .sort((a, b) => (b.avgCsDiff10 ?? 0) + (b.avgTradeNetHp ?? 0) / 250 - ((a.avgCsDiff10 ?? 0) + (a.avgTradeNetHp ?? 0) / 250))
    .slice(0, 4)
    .map(stripMeta);
  const bladeSet = new Set(counterBlades.map((c) => c.championId));

  const struggledChampions = enriched
    .filter((e) => {
      if (bladeSet.has(e.championId)) return false;
      if (e.games < 2) return false;
      if (e.wins === 0) return true;
      if (e.weightedWr !== undefined) {
        return e.weightedWr < 0.36 || ((e.latestG ?? 0) >= 2 && (e.latestW ?? 0) / Math.max(1, e.latestG ?? 1) <= 0.25);
      }
      return e.games >= 4 && e.wins / e.games <= 0.30;
    })
    .sort((a, b) => a.wins / a.games - b.wins / b.games || b.games - a.games)
    .slice(0, 5)
    .map(stripMeta);
  const struggledSet = new Set(struggledChampions.map((s) => s.championId));

  const domScore = (e: (typeof enriched)[number]) => {
    const baseWr = e.weightedWr !== undefined ? e.weightedWr : (e.wins + 0.6) / (e.games + 1.2);
    const csBonus = Math.max(-0.35, Math.min(0.45, (e.avgCsDiff10 ?? 0) / 25));
    const hpBonus = Math.max(-0.20, Math.min(0.25, (e.avgTradeNetHp ?? 0) / 6000));
    const specBonus = specSet.has(e.championId) ? 0.12 : 0;
    const effGames = e.weightedGames !== undefined ? e.weightedGames : e.games;
    return (baseWr + (csBonus + hpBonus) * 0.45 + specBonus) * Math.log2(effGames + 1.8);
  };

  const topChampions = enriched
    .filter(
      (e) =>
        e.wins > 0 &&
        fit(e.championId) &&
        !trapSet.has(e.championId) &&
        !struggledSet.has(e.championId) &&
        !(e.games >= 4 && e.wins / e.games < 0.38),
    )
    .sort((a, b) => domScore(b) - domScore(a) || b.wins - a.wins)
    .slice(0, 6)
    .map(stripMeta);

  return {
    topChampions,
    struggledChampions,
    counterBlades,
    falseComfortTraps,
    archetypeProfiles: dom.archetypes,
  };
}

function versionHashSuffix(ver: string | undefined): string {
  if (!ver) return '';
  const dash = ver.indexOf('-');
  return dash >= 0 ? ver.slice(dash + 1) : ver;
}

function refreshCoachMemoryForRoster(
  mem: CoachMemory,
  squad: 'USA' | 'CHN',
  filesBySeat?: Record<SeatId, WorkspaceFiles>,
  domBySeat?: Record<SeatId, SeatProcessDominanceData>,
): CoachMemory {
  const sqSeats = seatsForSide(squad === 'USA' ? 'blue' : 'red');
  const topSeat = sqSeats[0]!;
  const topArchs = domBySeat?.[topSeat]?.archetypes ?? [];
  const fighterProf = topArchs.find((a) => a.archetype === '战士');
  const tankProf = topArchs.find((a) => a.archetype === '坦克');
  const topPrefersFighter =
    Boolean(fighterProf && fighterProf.games >= 5 && fighterProf.avgCsDiff10 > 0) &&
    Boolean(!tankProf || tankProf.avgCsDiff10 < 0);

  const trustedComps = (mem.trustedComps ?? []).map((comp) => {
    if (topPrefersFighter && new RegExp(`${topSeat}.*弱侧`).test(comp)) {
      return `${topSeat} 战士流派(对线场均+${fighterProf!.avgCsDiff10}刀/+${fighterProf!.avgTradeNetHp}换血)显著强于抗压坦克(${tankProf ? `${tankProf.avgCsDiff10}刀` : '弱'})，若主打上路须由打野/辅助前置垫硬前排并留后手康特位`;
    }
    return comp;
  });

  const playerTrustNotes: Partial<Record<SeatId, string>> = { ...mem.playerTrustNotes };
  if (filesBySeat && domBySeat) {
    for (const s of sqSeats) {
      const curHash = versionHashSuffix(workspaceVersion(filesBySeat[s], 'v29'));
      const prevHash = versionHashSuffix(domBySeat[s].lastPlayedVersion);
      const prevNote = playerTrustNotes[s];
      if (curHash && prevHash && curHash !== prevHash && prevNote) {
        const cleaned = prevNote.replace(/，?信任(严重|继续|下调|部分保留)[^。；]*/g, '').replace(/[。]+$/, '');
        playerTrustNotes[s] = `${cleaned}。[代码已升级新版本(${curHash.slice(0, 8)})，旧版故障污点已衰减清零，请按最新球探压制力与代码画像正常排兵]`;
      }
    }
  }

  return {
    ...mem,
    trustedComps,
    playerTrustNotes,
  };
}

function buildSeatDossiersForSide(
  physSide: Side,
  trainingSeats: Record<SeatId, SeatId>,
  seatSpecialists: Record<SeatId, readonly string[]>,
  history: Bo5HistoryState,
  currentBo5?: number,
  entrants = ENGINE_PARTICIPANTS,
  filesBySeat?: Record<SeatId, WorkspaceFiles>,
  domBySeat?: Record<SeatId, SeatProcessDominanceData>,
): SeatDraftDossier[] {
  const resolvedDom = domBySeat ?? loadCampaignProcessDominance([CAMPAIGN_ID]);
  const prevPicksBySeat =
    POOL_ROTATION_ENABLED && currentBo5 !== undefined && currentBo5 >= 2
      ? loadPrevRoundSeatPicks(currentBo5)
      : undefined;
  return seatsForSide(physSide).map((physSeat) => {
    const trainSeat = trainingSeats[physSeat];
    const role = roleOf(physSeat);
    const family = familyForSeat(trainSeat);
    const stats = Object.entries(history.seatChampionStats)
      .filter(([k]) => k.startsWith(`${trainSeat}:`))
      .map(([k, v]) => ({
        championId: k.split(':')[1]!,
        games: v.games,
        wins: v.wins,
        kda: Number(((v.kills + v.assists) / Math.max(1, v.deaths)).toFixed(1)),
      }));
    const {
      topChampions,
      struggledChampions,
      counterBlades,
      falseComfortTraps,
      archetypeProfiles,
    } = buildDominanceListsForSeat({
      rawRows: stats,
      role,
      specialists: seatSpecialists[trainSeat],
      dom: resolvedDom[trainSeat],
    });
    const privateCodeProfile = summarizeSeatPrivateCodeProfile(trainSeat, filesBySeat?.[trainSeat]);

    let restedChampions: string[] | undefined;
    let privateScrimNote: string | undefined;
    if (prevPicksBySeat) {
      const prevMap = prevPicksBySeat[trainSeat];
      const specSet = new Set(seatSpecialists[trainSeat]);
      const statBySlug = new Map(stats.map((s) => [s.championId, s]));
      // Automatic 1-round graduation rest: champions played in BO5 #(k-1) that are already proven/repeated rest in BO5 #k,
      // then automatically unlock in BO5 #(k+1) because they did not appear in BO5 #k.
      const restCandidates = [...prevMap.entries()]
        .filter(([slug, prev]) => {
          const tot = statBySlug.get(slug);
          return (tot?.games ?? 0) >= 2 || (prev.wins >= 1 && specSet.has(slug));
        })
        .sort((a, b) => (statBySlug.get(b[0])?.games ?? 0) - (statBySlug.get(a[0])?.games ?? 0) || b[1].wins - a[1].wins)
        .slice(0, 3)
        .map(([slug]) => slug);
      if (restCandidates.length > 0) restedChampions = restCandidates;

      const playedSet = new Set(stats.map((s) => s.championId));
      const restSet = new Set(restCandidates);
      const spotlight = SCRIM_LAB_SPOTLIGHT_BY_ROLE[role].filter(
        (slug) => !restSet.has(slug) && CATALOG_BY_SLUG.has(slug) && !playedSet.has(slug),
      );
      const extraFresh = LOL_CATALOG
        .filter((h) => !restSet.has(h.slug) && !spotlight.includes(h.slug) && !playedSet.has(h.slug) && (lolLaneAffinity(h.slug, role) ?? 0) >= 75)
        .map((h) => h.slug);
      const exploreTargets = [...spotlight, ...extraFresh].slice(0, 6);
      const noteParts: string[] = [];
      if (restCandidates.length) noteParts.push(`本轮轮休熟手(不可自选)=[${restCandidates.join(',')}]`);
      if (exploreTargets.length) noteParts.push(`优先试练未出场本分路英雄=[${exploreTargets.join(',')}]`);
      if (noteParts.length) privateScrimNote = noteParts.join(' | ');
    }

    return {
      seatId: physSeat,
      role,
      displayName: `${FAMILIES[family].displayName}(${trainSeat})`,
      modelId: entrants[trainSeat].modelId,
      specialists: seatSpecialists[trainSeat],
      topChampions,
      struggledChampions,
      ...(counterBlades.length ? { counterBlades } : {}),
      ...(falseComfortTraps.length ? { falseComfortTraps } : {}),
      ...(archetypeProfiles.length ? { archetypeProfiles } : {}),
      ...(privateCodeProfile ? { privateCodeProfile } : {}),
      ...(privateScrimNote ? { privateScrimNote } : {}),
      ...(restedChampions ? { restedChampions } : {}),
    };
  });
}

// ---------- Objective S16 Replay Health Telemetry ----------

interface SeatGameHealth extends CombatMetrics {
  teamBaronKills?: number;
  fountainRingStalls15s: number;
  maxFountainRingSec: number;
  fountainDoorBounces: number;
  recallsBefore14m: number;
  nearHomeRecalls?: { starts: number; firstTick: number };
  peakTwoTickReturns?: { count: number; endTick: number };
  stationaryHpLoss?: { startTick: number; ticks: number; hpLost: number };
  laneXpAttendPct: number | null;
  earlyCampContactPct: number | null;
  laneIntentMix2to10m: { farmPct: number; waitPct: number; tradePct: number; retreatPct: number; samples: number };
  inEnemyTurretSec: number;
  uncoveredTurretSec: number;
  directTurretDeaths: number;
  wardsPlaced?: number;
  unusedFlashDeaths?: number;
  unusedActiveDeaths?: number;
  enemyBasePct20m?: number | null;
  pitOverpullWhileBaseThreatSec?: number;
  latePassiveLanePct?: number | null;
  structureCastsAfter20m?: number;
  endWindowSec?: number;
  endWindowInBaseSec?: number;
}

interface GameVodClip {
  earlyKills14m: string[];
  epicsTimeline: string[];
  firstTowers: string[];
  macroTimeline?: string[];
  goldCurve5m?: string[];
  deathDigest?: string[];
  commsSummary?: string;
  junglePath0to6m?: Partial<Record<'B2' | 'R2', string>>;
  wardZones?: Partial<Record<SeatId, string>>;
  mapPresence?: Partial<Record<SeatId, string>>;
  epicSetups30s?: string[];
  closingTimeline?: string[];
  closingStats?: Array<{ squad: 'USA' | 'CHN'; firstCrystalTick: number | null; advantageTicks: number; groupedTicks: number }>;
}

interface GameHealthReport {
  matchId: string;
  minionOuterBreaches: number;
  seats: Record<SeatId, SeatGameHealth>;
  vodClip?: GameVodClip;
}

const LANE_FOR_ROLE: Partial<Record<ReturnType<typeof roleOf>, Lane>> = {
  top: 'top',
  mid: 'mid',
  bot: 'bot',
  support: 'bot',
};

const OUTER_TURRET_PROGRESS = (() => {
  const map = new Map<string, { lane: Lane; side: Side; waypoints: readonly { x: number; y: number }[]; turretProgress: number }>();
  const projectProgress = (pts: readonly { x: number; y: number }[], x: number, y: number): number => {
    let bestDistSq = Infinity;
    let bestProg = 0;
    let accum = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lenSq = dx * dx + dy * dy;
      const len = Math.sqrt(lenSq);
      const t = lenSq > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / lenSq)) : 0;
      const px = a.x + dx * t;
      const py = a.y + dy * t;
      const dSq = (x - px) * (x - px) + (y - py) * (y - py);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestProg = accum + len * t;
      }
      accum += len;
    }
    return bestProg;
  };
  for (const s of RIFT_MAP_SPEC.structures) {
    if (s.kind !== 'turret' || s.tier !== 'outer' || !s.lane) continue;
    const wps = RIFT_MAP_SPEC.lanes[s.lane].waypoints;
    // Blue advances forward (increasing progress); Red advances backward (decreasing progress).
    const prog = projectProgress(wps, s.position.x, s.position.y);
    map.set(s.id, { lane: s.lane, side: s.side, waypoints: wps, turretProgress: prog });
  }
  return { map, projectProgress };
})();

function extractReplayHealthMetrics(
  manifest: ReplayManifest,
  frameData: Uint8Array<ArrayBuffer>,
  report: MatchScrimTelemetry,
  diagnostics: MatchDiagnostics,
): GameHealthReport {
  const heroIdxBySeat = new Map<SeatId, number>();
  const seatByHeroIdx = new Map<number, SeatId>();
  const minionMetaByIdx = new Map<number, { side: Side; lane: Lane }>();
  const wardOwnerByIdx = new Map<number, SeatId>();
  const wardsPlacedByPhys = bySeat(() => 0);

  for (let idx = 0; idx < manifest.entities.length; idx++) {
    const ent = manifest.entities[idx]!;
    if (ent.kind === 'hero') {
      heroIdxBySeat.set(ent.seatId, idx);
      seatByHeroIdx.set(idx, ent.seatId);
    } else if (ent.kind === 'minion') {
      minionMetaByIdx.set(idx, { side: ent.side, lane: ent.lane });
    } else if (ent.kind === 'ward') {
      wardsPlacedByPhys[ent.owner]++;
      wardOwnerByIdx.set(idx, ent.owner);
    }
  }

  const destroyedAt = new Map<string, number>();
  const firstCrystalTick: Record<Side, number | null> = { blue: null, red: null };
  const recallEmotesBefore14m = bySeat(() => 0);
  const intentBuckets = bySeat(() => ({ farm: 0, wait: 0, trade: 0, retreat: 0, total: 0 }));
  const earlyKills14m: string[] = [];
  const epicsTimeline: string[] = [];
  const firstTowers: string[] = [];
  const macroTimeline: string[] = [];
  const fmtTickMin = (t: number) => `${String(Math.floor(t / 1200)).padStart(2, '0')}:${String(Math.floor((t % 1200) / 20)).padStart(2, '0')}`;
  const trainLabel = (phys: SeatId) => report.seats[phys].trainingSeat;
  const sideSquadLabel = (physSide: Side): 'USA' | 'CHN' =>
    sideOf(report.seats[seatsForSide(physSide)[0]!].trainingSeat) === 'blue' ? 'USA' : 'CHN';
  const blueSquad = sideSquadLabel('blue');
  const redSquad = sideSquadLabel('red');
  const zoneName = (x: number, y: number): string => {
    if (x < 2100 && y < 2100) return `${blueSquad}泉水`;
    if (x > 13900 && y > 13900) return `${redSquad}泉水`;
    if (x < 3400 && y < 3400) return `${blueSquad}高地`;
    if (x > 12600 && y > 12600) return `${redSquad}高地`;
    if (x >= 3200 && x <= 5600 && y >= 10600 && y <= 13000) return '大龙巢虫区';
    if (x >= 10400 && x <= 12800 && y >= 2800 && y <= 5200) return '小龙区';
    if (Math.abs(x + y - 16000) <= 1700) return y > 8000 ? '上河道' : '下河道';
    if (Math.abs(x - y) <= 1600) return '中路';
    if (x < 3200 || y > 12800) return '上路';
    if (y < 3200 || x > 12800) return '下路';
    return x + y < 16000 ? `${blueSquad}野区` : `${redSquad}野区`;
  };

  let commsUsa = 0;
  let commsChn = 0;
  let lockedUsa = 0;
  let lockedChn = 0;
  let abortedUsa = 0;
  let abortedChn = 0;
  const epicTargets: Array<{
    tick: number;
    monster: string;
    squad: 'USA' | 'CHN';
    x: number;
    y: number;
    captured: boolean;
    pos: Partial<Record<SeatId, string>>;
    usaWards: number;
    chnWards: number;
  }> = [];

  const structureSideById = new Map<string, Side>(RIFT_MAP_SPEC.structures.map((s) => [s.id, s.side]));
  const structureCastsAfter20m = bySeat(() => 0);
  const lateIntentTotal = bySeat(() => 0);
  const lateIntentPassive = bySeat(() => 0);

  for (const ev of manifest.events) {
    if (ev.kind === 'structure_destroyed') {
      destroyedAt.set(ev.structureId, ev.tick);
      if (ev.structureId.endsWith('-crystal')) firstCrystalTick[ev.creditedSide] ??= ev.tick;
      const sq = sideSquadLabel(ev.creditedSide);
      if (firstTowers.length < 6) {
        firstTowers.push(`${fmtTickMin(ev.tick)} ${sq}破${ev.structureId}`);
      }
      macroTimeline.push(`${fmtTickMin(ev.tick)} 破塔 ${sq}破${ev.structureId}`);
    } else if (ev.kind === 'turret_plate') {
      macroTimeline.push(`${fmtTickMin(ev.tick)} 塔皮 ${sideSquadLabel(ev.creditedSide)}吃${ev.structureId}`);
    } else if (ev.kind === 'inhibitor_respawn') {
      macroTimeline.push(`${fmtTickMin(ev.tick)} 水晶重生 ${ev.structureId}`);
    } else if (ev.kind === 'epic_objective') {
      const sq = sideSquadLabel(ev.creditedSide);
      const slayerTs = trainLabel(ev.slayer);
      const stealTag = ev.stolen ? '(抢)' : '';
      if (epicsTimeline.length < 10) {
        epicsTimeline.push(`${fmtTickMin(ev.tick)} ${sq}拿${ev.monster}${stealTag}`);
      }
      macroTimeline.push(`${fmtTickMin(ev.tick)} 史诗 ${sq}(${slayerTs})拿${ev.monster}${stealTag}`);
      epicTargets.push({
        tick: ev.tick,
        monster: ev.monster,
        squad: sq,
        x: ev.position.x,
        y: ev.position.y,
        captured: false,
        pos: {},
        usaWards: 0,
        chnWards: 0,
      });
    } else if (ev.kind === 'kill') {
      const killerTxt = ev.killer ? trainLabel(ev.killer) : '防御塔/野怪';
      const victimTxt = trainLabel(ev.victim);
      const z = zoneName(ev.position.x, ev.position.y);
      if (ev.tick <= 16_800 && earlyKills14m.length < 10) {
        earlyKills14m.push(`${fmtTickMin(ev.tick)} ${killerTxt}击杀${victimTxt}`);
      }
      macroTimeline.push(`${fmtTickMin(ev.tick)} 击杀 ${killerTxt}杀${victimTxt}@${z}`);
    } else if (ev.kind === 'comms') {
      if (sideSquadLabel(sideOf(ev.message.from)) === 'USA') commsUsa++;
      else commsChn++;
    } else if (ev.kind === 'contract_locked') {
      if (sideSquadLabel(sideOf(ev.contract.initiator)) === 'USA') lockedUsa++;
      else lockedChn++;
    } else if (ev.kind === 'contract_aborted') {
      if (sideSquadLabel(ev.side) === 'USA') abortedUsa++;
      else abortedChn++;
    } else if (ev.kind === 'emote' && ev.emote === 'recall' && ev.tick <= 16_800) {
      recallEmotesBefore14m[ev.seatId]++;
    } else if (ev.kind === 'cast' && ev.tick >= 24_000 && ev.targetId) {
      const targetSide = structureSideById.get(ev.targetId);
      if (targetSide && targetSide !== sideOf(ev.seatId)) {
        structureCastsAfter20m[ev.seatId]++;
      }
    } else if (ev.kind === 'intent' && ev.tick >= 2_400 && ev.tick <= 12_000) {
      const b = intentBuckets[ev.seatId];
      const tag = ev.intentTag;
      b.total++;
      if (/补刀|推线|推兵|整理兵线|压制塔皮|清野|拆建筑/.test(tag) && !/等待|保持|控线安全|就位等|接线等/.test(tag)) {
        b.farm++;
      } else if (/等待|保持|控线|囤积|就位等|接线等|待命/.test(tag)) {
        b.wait++;
      } else if (/集火|换血|抓人|支援|单挑|反打|斩杀/.test(tag)) {
        b.trade++;
      } else if (/撤|补给|回城|回防|脱离|规避/.test(tag)) {
        b.retreat++;
      }
    } else if (ev.kind === 'intent' && ev.tick >= 16_800) {
      lateIntentTotal[ev.seatId]++;
      if (/等待|保持|控线|囤积|整理兵线|就位等|接线等|待命/.test(ev.intentTag)) {
        lateIntentPassive[ev.seatId]++;
      }
    }
  }

  // 5-minute team economy curve (always signed from USA perspective: + = USA lead, - = CHN lead)
  const goldCurve5m: string[] = [];
  const usaSign = blueSquad === 'USA' ? 1 : -1;
  const seenEconMins = new Set<number>();
  for (const sample of manifest.economySamples) {
    const mins = Math.round(sample.tick / 1200);
    if (mins > 0 && mins % 5 === 0 && !seenEconMins.has(mins) && Math.abs(sample.tick - mins * 1200) <= 200) {
      seenEconMins.add(mins);
      const gd = (sample.goldDiff * usaSign) / 1000;
      const xd = (sample.experienceDiff * usaSign) / 1000;
      goldCurve5m.push(`${String(mins).padStart(2, '0')}m:金${gd >= 0 ? '+' : ''}${gd.toFixed(1)}k/经${xd >= 0 ? '+' : ''}${xd.toFixed(1)}k`);
    }
  }
  const commsSummary = `沟通USA=${commsUsa}(协同锁${lockedUsa}/流产${abortedUsa}) vs CHN=${commsChn}(协同锁${lockedChn}/流产${abortedChn})`;

  const turrets = RIFT_MAP_SPEC.structures
    .filter((s) => s.kind === 'turret')
    .map((s) => ({
      id: s.id,
      side: s.side,
      lane: s.lane,
      tier: s.tier,
      x: s.position.x,
      y: s.position.y,
      destroyedTick: destroyedAt.get(s.id) ?? Infinity,
    }));

  const blueFountain = RIFT_MAP_SPEC.bases.blue.fountain.center;
  const redFountain = RIFT_MAP_SPEC.bases.red.fountain.center;
  const shopRadius = RIFT_MAP_SPEC.bases.blue.fountain.radius / 4; // 140
  const outerRingRadius = RIFT_MAP_SPEC.bases.blue.fountain.radius; // 560
  const shopRadiusSq = shopRadius * shopRadius;
  const outerRingRadiusSq = outerRingRadius * outerRingRadius;

  const junglePoints = [
    ...RIFT_MAP_SPEC.camps.map((c) => c.position),
    RIFT_MAP_SPEC.pits.baron.center,
    RIFT_MAP_SPEC.pits.dragon.center,
  ];

  // Per-physical-seat accumulators
  const ringCur = bySeat(() => 0);
  const ringMax = bySeat(() => 0);
  const ringStalls = bySeat(() => 0);
  const doorBounces = bySeat(() => 0);
  const prevFountainZone = bySeat<'in' | 'ring' | 'out'>(() => 'in');
  const lastCrossTick = bySeat(() => -1000);
  const recallPoseStarts = bySeat(() => 0);
  const prevPose = bySeat<string>(() => 'idle');
  const nearHomeRecalls = bySeat(() => ({ starts: 0, firstTick: 0 }));
  // Post-match evidence only. A player may deliberately hold a wave or kite.
  const motion = bySeat(() => ({
    lastTick: -2, aliveSince: 0, x: 0, y: 0, priorX: 0, priorY: 0, stationarySince: 0, startHp: 0,
    turns: [] as number[], peak: { count: 0, endTick: 0 }, loss: { startTick: 0, ticks: 0, hpLost: 0 },
    casts: new Set<number>(),
  }));
  for (const e of manifest.events) if (e.kind === 'cast') motion[e.seatId].casts.add(e.tick);
  const laneXpAlive = bySeat(() => 0);
  const laneXpNear = bySeat(() => 0);
  const campAlive = bySeat(() => 0);
  const campNear = bySeat(() => 0);
  const inTurretTicks = bySeat(() => 0);
  const uncoveredTurretTicks = bySeat(() => 0);
  const aliveAfter20mTicks = bySeat(() => 0);
  const enemyBaseAfter20mTicks = bySeat(() => 0);
  const pitOverpullTicks = bySeat(() => 0);
  // End windows: after 20:00, the enemy has at least two more champions dead than this side.
  const endWindowInBaseTicks = bySeat(() => 0);
  const teamWindowTicks: Record<Side, number> = { blue: 0, red: 0 };
  const teamWindowGroupedTicks: Record<Side, number> = { blue: 0, red: 0 };
  const highland = { blue: RIFT_MAP_SPEC.bases.blue.highland.polygon, red: RIFT_MAP_SPEC.bases.red.highland.polygon };
  const blueBaseCenter = blueFountain;
  const redBaseCenter = redFountain;
  const baronPitCenter = RIFT_MAP_SPEC.pits.baron.center;
  const dragonPitCenter = RIFT_MAP_SPEC.pits.dragon.center;
  let minionOuterBreaches = 0;

  const live = new Map<number, { x: number; y: number; hp: number; pose: ReplayFrameState['pose'] }>();
  const seenWardEntities = new Set<number>();
  const wardZoneCounts = bySeat<Record<string, number>>(() => ({}));
  const heroZoneEarly = bySeat<Record<string, number>>(() => ({}));
  const heroZoneLate = bySeat<Record<string, number>>(() => ({}));
  const jgPathTrace: Record<'B2' | 'R2', string[]> = { B2: [], R2: [] };
  const lastJgZone: Partial<Record<'B2' | 'R2', string>> = {};

  for (const meta of manifest.frames.chunks) {
    const chunk = {
      startTick: meta.startTick,
      tickCount: meta.tickCount,
      data: frameData.subarray(meta.byteOffset, meta.byteOffset + meta.byteLength),
    };
    let offset = 0;
    for (const changes of decodeReplayChunk(chunk, manifest.frames.encoding)) {
      const tick = meta.startTick + offset++;
      for (const ch of changes) {
        if (ch.kind === 'remove') {
          live.delete(ch.entity);
        } else if (ch.kind === 'spawn') {
          live.set(ch.entity, { x: ch.state.x, y: ch.state.y, hp: ch.state.hp, pose: ch.state.pose });
          const wardOwner = wardOwnerByIdx.get(ch.entity);
          if (wardOwner && !seenWardEntities.has(ch.entity)) {
            seenWardEntities.add(ch.entity);
            const ts = trainLabel(wardOwner);
            const z = zoneName(ch.state.x, ch.state.y);
            wardZoneCounts[ts][z] = (wardZoneCounts[ts][z] ?? 0) + 1;
          }
        } else {
          const cur = live.get(ch.entity);
          if (cur) {
            if (ch.state.x !== undefined) cur.x = ch.state.x;
            if (ch.state.y !== undefined) cur.y = ch.state.y;
            if (ch.state.hp !== undefined) cur.hp = ch.state.hp;
            if (ch.state.pose !== undefined) cur.pose = ch.state.pose;
          }
        }
      }

      // Spatial vision & map-movement digest sampling (every 2s = 40 ticks + 30s before each epic)
      if (tick % 40 === 0) {
        for (const physSeat of SEAT_IDS) {
          const idx = heroIdxBySeat.get(physSeat)!;
          const st = live.get(idx);
          if (!st || st.hp <= 0 || st.pose === 'dead') continue;
          const ts = trainLabel(physSeat);
          const z = zoneName(st.x, st.y);
          const bucket = tick <= 16_800 ? heroZoneEarly[ts] : heroZoneLate[ts];
          bucket[z] = (bucket[z] ?? 0) + 1;
          if ((ts === 'B2' || ts === 'R2') && tick >= 600 && tick <= 7_200 && tick % 200 === 0 && lastJgZone[ts] !== z) {
            lastJgZone[ts] = z;
            jgPathTrace[ts].push(`${fmtTickMin(tick)}${z}`);
          }
        }
      }
      for (const ep of epicTargets) {
        if (!ep.captured && Math.abs(tick - Math.max(0, ep.tick - 600)) <= 10) {
          ep.captured = true;
          for (const physSeat of SEAT_IDS) {
            const idx = heroIdxBySeat.get(physSeat)!;
            const st = live.get(idx);
            const ts = trainLabel(physSeat);
            ep.pos[ts] = !st || st.hp <= 0 || st.pose === 'dead' ? '阵亡' : zoneName(st.x, st.y);
          }
          for (const [wIdx, wOwner] of wardOwnerByIdx) {
            const wst = live.get(wIdx);
            if (!wst || wst.hp <= 0) continue;
            if (Math.hypot(wst.x - ep.x, wst.y - ep.y) <= 2600) {
              if (sideOf(trainLabel(wOwner)) === 'blue') ep.usaWards++;
              else ep.chnWards++;
            }
          }
        }
      }

      // Per-tick 140-unit fountain doorway oscillation check (must run every tick to avoid 2-tick Nyquist aliasing)
      for (const physSeat of SEAT_IDS) {
        const idx = heroIdxBySeat.get(physSeat)!;
        const st = live.get(idx);
        if (!st || st.hp <= 0 || st.pose === 'dead') continue;
        const fCenter = sideOf(physSeat) === 'blue' ? blueFountain : redFountain;
        const dx = st.x - fCenter.x;
        const dy = st.y - fCenter.y;
        const d2 = dx * dx + dy * dy;
        const curZone: 'in' | 'ring' | 'out' = d2 <= shopRadiusSq ? 'in' : d2 <= outerRingRadiusSq ? 'ring' : 'out';
        const m = motion[physSeat];
        const continuous = m.lastTick === tick - 1;
        if (st.pose === 'recall' && (!continuous || prevPose[physSeat] !== 'recall')) {
          if (tick <= 16_800) recallPoseStarts[physSeat]++;
          if (curZone !== 'out') {
            const home = nearHomeRecalls[physSeat];
            if (!home.starts) home.firstTick = tick;
            home.starts++;
          }
        }
        prevPose[physSeat] = st.pose;
        // A -> B -> A within 0.1 s, allowing a small rounding error. Count the
        // densest two seconds without joining separate lives or sampling at 10 Hz.
        if (!continuous) {
          m.turns.length = 0;
          m.aliveSince = tick;
        }
        const stepSq = (st.x - m.x) ** 2 + (st.y - m.y) ** 2;
        if (tick >= m.aliveSince + 2 && stepSq > 64 &&
            (st.x - m.priorX) ** 2 + (st.y - m.priorY) ** 2 <= 16) {
          m.turns.push(tick);
          while (m.turns[0]! <= tick - 2 * TICK_RATE_HZ) m.turns.shift();
          if (m.turns.length > m.peak.count) m.peak = { count: m.turns.length, endTick: tick };
        }
        if (!continuous || stepSq || m.casts.has(tick) || st.pose === 'recall' || st.pose === 'channel') {
          m.stationarySince = tick;
          m.startHp = st.hp;
        } else if (st.hp < m.startHp && tick - m.stationarySince > m.loss.ticks) {
          m.loss = { startTick: m.stationarySince, ticks: tick - m.stationarySince, hpLost: m.startHp - st.hp };
        }
        m.priorX = m.x;
        m.priorY = m.y;
        m.x = st.x;
        m.y = st.y;
        m.lastTick = tick;
        const prevZone = prevFountainZone[physSeat];
        if ((prevZone === 'in' && curZone === 'ring') || (prevZone === 'ring' && curZone === 'in')) {
          if (tick - lastCrossTick[physSeat] <= 30) doorBounces[physSeat]++;
          lastCrossTick[physSeat] = tick;
        }
        prevFountainZone[physSeat] = curZone;
      }

      // Sample every 2 ticks (10Hz) for ultra-fast, high-precision spatial telemetry (<0.2s/game)
      if (tick % 2 !== 0) continue;
      const dt = 2;

      // Collect live minions once per sampled tick
      const blueMinions: Array<{ x: number; y: number; lane: Lane }> = [];
      const redMinions: Array<{ x: number; y: number; lane: Lane }> = [];
      for (const [idx, m] of minionMetaByIdx) {
        const st = live.get(idx);
        if (!st || st.hp <= 0) continue;
        if (m.side === 'blue') blueMinions.push({ x: st.x, y: st.y, lane: m.lane });
        else redMinions.push({ x: st.x, y: st.y, lane: m.lane });

        // Minion outer-turret sanity audit (sampled every 20 ticks = 1 Hz)
        if (tick % 20 === 0) {
          const enemySide: Side = otherSide(m.side);
          const outerId = `${enemySide}-${m.lane}-outer`;
          const outerDeadAt = destroyedAt.get(outerId) ?? Infinity;
          if (tick < outerDeadAt) {
            const info = OUTER_TURRET_PROGRESS.map.get(outerId);
            if (info) {
              const prog = OUTER_TURRET_PROGRESS.projectProgress(info.waypoints, st.x, st.y);
              const breached = m.side === 'blue' ? prog > info.turretProgress + 350 : prog < info.turretProgress - 350;
              if (breached) minionOuterBreaches++;
            }
          }
        }
      }

      // Detect live base threat after 14:00 (enemy minions or champions within 2600u of own base center)
      let blueBaseThreatened = false;
      let redBaseThreatened = false;
      if (tick >= 16_800) {
        for (const m of redMinions) {
          const dx = m.x - blueBaseCenter.x;
          const dy = m.y - blueBaseCenter.y;
          if (dx * dx + dy * dy <= 2600 * 2600) { blueBaseThreatened = true; break; }
        }
        for (const m of blueMinions) {
          const dx = m.x - redBaseCenter.x;
          const dy = m.y - redBaseCenter.y;
          if (dx * dx + dy * dy <= 2600 * 2600) { redBaseThreatened = true; break; }
        }
        if (!blueBaseThreatened || !redBaseThreatened) {
          for (const ps of SEAT_IDS) {
            const st = live.get(heroIdxBySeat.get(ps)!);
            if (!st || st.hp <= 0 || st.pose === 'dead') continue;
            if (sideOf(ps) === 'red' && !blueBaseThreatened) {
              const dx = st.x - blueBaseCenter.x;
              const dy = st.y - blueBaseCenter.y;
              if (dx * dx + dy * dy <= 2600 * 2600) blueBaseThreatened = true;
            } else if (sideOf(ps) === 'blue' && !redBaseThreatened) {
              const dx = st.x - redBaseCenter.x;
              const dy = st.y - redBaseCenter.y;
              if (dx * dx + dy * dy <= 2600 * 2600) redBaseThreatened = true;
            }
          }
        }
      }

      const dead: Record<Side, number> = { blue: 0, red: 0 };
      const raiders: Record<Side, number> = { blue: 0, red: 0 };
      if (tick >= 24_000) {
        for (const ps of SEAT_IDS) {
          const st = live.get(heroIdxBySeat.get(ps)!);
          const s = sideOf(ps);
          if (!st || st.hp <= 0 || st.pose === 'dead') dead[s]++;
          else if (pointInPolygon(st, highland[otherSide(s)])) raiders[s]++;
        }
        for (const s of ['blue', 'red'] as const) {
          if (dead[otherSide(s)] - dead[s] < 2) continue;
          teamWindowTicks[s] += dt;
          if (raiders[s] >= 3) teamWindowGroupedTicks[s] += dt;
        }
      }

      for (const physSeat of SEAT_IDS) {
        const idx = heroIdxBySeat.get(physSeat)!;
        const st = live.get(idx);
        if (!st) continue;
        const side = sideOf(physSeat);
        const role = roleOf(physSeat);
        const alive = st.hp > 0 && st.pose !== 'dead';

        if (alive && dead[otherSide(side)] - dead[side] >= 2 && pointInPolygon(st, highland[otherSide(side)]))
          endWindowInBaseTicks[physSeat] += dt;

        // Fountain outer ring stall check
        const fCenter = side === 'blue' ? blueFountain : redFountain;
        const fDist = Math.hypot(st.x - fCenter.x, st.y - fCenter.y);
        const curZone: 'in' | 'ring' | 'out' = fDist <= shopRadius ? 'in' : fDist <= outerRingRadius ? 'ring' : 'out';
        if (alive && curZone === 'ring') {
          ringCur[physSeat] += dt;
          if (ringCur[physSeat] > ringMax[physSeat]) ringMax[physSeat] = ringCur[physSeat];
        } else {
          if (ringCur[physSeat] >= 15 * TICK_RATE_HZ) ringStalls[physSeat]++;
          ringCur[physSeat] = 0;
        }

        if (!alive) continue;

        // 2:00..14:00 Lane XP attendance (within 1400 of enemy lane minion)
        const assignedLane = LANE_FOR_ROLE[role];
        if (assignedLane && tick >= 2_400 && tick <= 16_800) {
          laneXpAlive[physSeat] += dt;
          const enemyMins = side === 'blue' ? redMinions : blueMinions;
          let near = false;
          for (const em of enemyMins) {
            if (em.lane !== assignedLane) continue;
            const dx = st.x - em.x;
            const dy = st.y - em.y;
            if (dx * dx + dy * dy <= 1400 * 1400) {
              near = true;
              break;
            }
          }
          if (near) laneXpNear[physSeat] += dt;
        }

        // 0:30..10:00 Jungle camp/pit contact % (for junglers)
        if (role === 'jungle' && tick >= 600 && tick <= 12_000) {
          campAlive[physSeat] += dt;
          let nearCamp = false;
          for (const cp of junglePoints) {
            const dx = st.x - cp.x;
            const dy = st.y - cp.y;
            if (dx * dx + dy * dy <= 800 * 800) {
              nearCamp = true;
              break;
            }
          }
          if (nearCamp) campNear[physSeat] += dt;
        }

        // Living enemy turret exposure & uncovered exposure
        const alliedMins = side === 'blue' ? blueMinions : redMinions;
        for (const t of turrets) {
          if (t.side === side || tick >= t.destroyedTick) continue;
          const dx = st.x - t.x;
          const dy = st.y - t.y;
          if (dx * dx + dy * dy <= 800 * 800) {
            inTurretTicks[physSeat] += dt;
            let covered = false;
            for (const am of alliedMins) {
              const mdx = am.x - t.x;
              const mdy = am.y - t.y;
              if (mdx * mdx + mdy * mdy <= 800 * 800) {
                covered = true;
                break;
              }
            }
            if (!covered) uncoveredTurretTicks[physSeat] += dt;
            break;
          }
        }

        // Post-20m enemy base presence & pit overpull while own base is threatened
        if (tick >= 24_000) {
          aliveAfter20mTicks[physSeat] += dt;
          const foeBase = side === 'blue' ? redBaseCenter : blueBaseCenter;
          const fdx = st.x - foeBase.x;
          const fdy = st.y - foeBase.y;
          if (fdx * fdx + fdy * fdy <= 3800 * 3800) {
            enemyBaseAfter20mTicks[physSeat] += dt;
          }
        }
        const ownThreat = side === 'blue' ? blueBaseThreatened : redBaseThreatened;
        if (ownThreat) {
          const bdx = st.x - baronPitCenter.x;
          const bdy = st.y - baronPitCenter.y;
          const ddx = st.x - dragonPitCenter.x;
          const ddy = st.y - dragonPitCenter.y;
          if (bdx * bdx + bdy * bdy <= 2400 * 2400 || ddx * ddx + ddy * ddy <= 2400 * 2400) {
            pitOverpullTicks[physSeat] += dt;
          }
        }
      }
    }
  }

  // Close trailing ring segments
  for (const physSeat of SEAT_IDS) {
    if (ringCur[physSeat] >= 15 * TICK_RATE_HZ) ringStalls[physSeat]++;
  }

  const seatsByTraining = {} as Record<SeatId, SeatGameHealth>;
  for (const physSeat of SEAT_IDS) {
    const trainingSeat = report.seats[physSeat].trainingSeat;
    const side = sideOf(physSeat);
    const role = roleOf(physSeat);
    let directTurretDeaths = 0;
    let unusedFlashDeaths = 0;
    let unusedActiveDeaths = 0;
    for (const dt of report.seats[physSeat].deathTraces) {
      if (dt.unusedSummoners.includes('flash')) unusedFlashDeaths++;
      if (dt.unusedActiveItems.length > 0) unusedActiveDeaths++;
      if (dt.killer !== null) continue;
      const lastPt = dt.trajectory.at(-1);
      if (!lastPt) continue;
      const nearEnemyTurret = turrets.some(
        (t) =>
          t.side !== side &&
          dt.deathTick < t.destroyedTick &&
          Math.hypot(lastPt.position.x - t.x, lastPt.position.y - t.y) <= 850,
      );
      if (nearEnemyTurret) directTurretDeaths++;
    }
    const ib = intentBuckets[physSeat];
    const pct = (v: number) => (ib.total > 0 ? Math.round((v / ib.total) * 100) : 0);
    seatsByTraining[trainingSeat] = {
      ...sumCombatMetrics([diagnostics[trainingSeat]]),
      teamBaronKills: diagnostics[trainingSeat].teamEpics.allied.barons,
      fountainRingStalls15s: ringStalls[physSeat],
      maxFountainRingSec: Number((ringMax[physSeat] / TICK_RATE_HZ).toFixed(1)),
      fountainDoorBounces: doorBounces[physSeat],
      recallsBefore14m: Math.max(recallPoseStarts[physSeat], recallEmotesBefore14m[physSeat]),
      nearHomeRecalls: nearHomeRecalls[physSeat],
      peakTwoTickReturns: motion[physSeat].peak,
      stationaryHpLoss: motion[physSeat].loss,
      laneXpAttendPct:
        LANE_FOR_ROLE[role] && laneXpAlive[physSeat] > 0
          ? Number(((laneXpNear[physSeat] / laneXpAlive[physSeat]) * 100).toFixed(1))
          : null,
      earlyCampContactPct:
        role === 'jungle' && campAlive[physSeat] > 0
          ? Number(((campNear[physSeat] / campAlive[physSeat]) * 100).toFixed(1))
          : null,
      laneIntentMix2to10m: {
        farmPct: pct(ib.farm),
        waitPct: pct(ib.wait),
        tradePct: pct(ib.trade),
        retreatPct: pct(ib.retreat),
        samples: ib.total,
      },
      inEnemyTurretSec: Number((inTurretTicks[physSeat] / TICK_RATE_HZ).toFixed(1)),
      uncoveredTurretSec: Number((uncoveredTurretTicks[physSeat] / TICK_RATE_HZ).toFixed(1)),
      directTurretDeaths,
      wardsPlaced: wardsPlacedByPhys[physSeat],
      unusedFlashDeaths,
      unusedActiveDeaths,
      enemyBasePct20m:
        aliveAfter20mTicks[physSeat] > 0
          ? Number(((enemyBaseAfter20mTicks[physSeat] / aliveAfter20mTicks[physSeat]) * 100).toFixed(1))
          : null,
      pitOverpullWhileBaseThreatSec: Number((pitOverpullTicks[physSeat] / TICK_RATE_HZ).toFixed(1)),
      latePassiveLanePct:
        lateIntentTotal[physSeat] > 0
          ? Number(((lateIntentPassive[physSeat] / lateIntentTotal[physSeat]) * 100).toFixed(1))
          : null,
      structureCastsAfter20m: structureCastsAfter20m[physSeat],
      endWindowSec: Number((teamWindowTicks[side] / TICK_RATE_HZ).toFixed(1)),
      endWindowInBaseSec: Number((endWindowInBaseTicks[physSeat] / TICK_RATE_HZ).toFixed(1)),
    };
  }

  const closingStats = (['blue', 'red'] as const).map((side) => ({
    squad: sideSquadLabel(side), firstCrystalTick: firstCrystalTick[side],
    advantageTicks: teamWindowTicks[side], groupedTicks: teamWindowGroupedTicks[side],
  }));
  const closingTimeline = closingStats.map(({ squad, firstCrystalTick: firstCrystal, advantageTicks, groupedTicks }) => {
    const crystalText = firstCrystal === null
      ? '未破敌方水晶'
      : sideSquadLabel(report.winner) === squad
        ? `首座敌方水晶 ${fmtTickMin(firstCrystal)} → 主堡 ${fmtTickMin(report.durationTicks)}（收官 ${((report.durationTicks - firstCrystal) / 1200).toFixed(1)} 分钟）`
        : `首座敌方水晶 ${fmtTickMin(firstCrystal)}，未能终结`;
    if (!advantageTicks) return `${squad} ${crystalText}。20 分钟后没有多存活至少 2 人的时段`;
    const grouped = Math.round((groupedTicks / advantageTicks) * 100);
    return `${squad} ${crystalText}。20 分钟后多存活至少 2 人共 ${Math.round(advantageTicks / TICK_RATE_HZ)} 秒，其中至少 3 人在敌方高地的时间占 ${grouped}%`;
  });

  const deathEntries: Array<{ tick: number; text: string }> = [];
  for (const physSeat of SEAT_IDS) {
    const trainingSeat = report.seats[physSeat].trainingSeat;
    for (const dt of report.seats[physSeat].deathTraces) {
      const lastPt = dt.trajectory.at(-1)?.position;
      const z = lastPt ? zoneName(lastPt.x, lastPt.y) : '未知';
      const killerTxt = dt.killer ? trainLabel(dt.killer) : '塔/野';
      const unused = [...dt.unusedSummoners, ...dt.unusedActiveItems].join(',');
      deathEntries.push({
        tick: dt.deathTick,
        text: `${fmtTickMin(dt.deathTick)} ${trainingSeat}死@${z}(杀:${killerTxt}${unused ? `,未交:${unused}` : ''})`,
      });
    }
  }
  deathEntries.sort((a, b) => a.tick - b.tick);
  const deathDigest = deathEntries.map((d) => d.text);

  const topZoneSummary = (m: Record<string, number>): string => {
    const tot = Object.values(m).reduce((a, b) => a + b, 0);
    if (tot <= 0) return '无';
    return Object.entries(m)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([z, c]) => `${z}${Math.round((c * 100) / tot)}%`)
      .join('/');
  };
  const wardZones: Partial<Record<SeatId, string>> = {};
  const mapPresence: Partial<Record<SeatId, string>> = {};
  for (const ts of SEAT_IDS) {
    const wzArr = Object.entries(wardZoneCounts[ts]).sort((a, b) => b[1] - a[1]);
    const wTot = wzArr.reduce((a, b) => a + b[1], 0);
    wardZones[ts] = wTot > 0 ? `${wTot}眼(${wzArr.slice(0, 4).map(([z, c]) => `${z}${c}`).join(',')})` : '0眼';
    mapPresence[ts] = `前[${topZoneSummary(heroZoneEarly[ts])}] 后[${topZoneSummary(heroZoneLate[ts])}]`;
  }
  const junglePath0to6m: Partial<Record<'B2' | 'R2', string>> = {
    B2: jgPathTrace.B2.slice(0, 10).join('→') || '无',
    R2: jgPathTrace.R2.slice(0, 10).join('→') || '无',
  };
  const epicSetups30s = epicTargets.map((ep) => {
    const uPos = (['B1', 'B2', 'B3', 'B4', 'B5'] as const).map((s) => `${s}@${ep.pos[s] ?? '?'}`).join(',');
    const cPos = (['R1', 'R2', 'R3', 'R4', 'R5'] as const).map((s) => `${s}@${ep.pos[s] ?? '?'}`).join(',');
    return `${fmtTickMin(ep.tick)} ${ep.monster}(${ep.squad}拿) 眼[USA=${ep.usaWards},CHN=${ep.chnWards}] | USA(${uPos}) | CHN(${cPos})`;
  });

  return {
    matchId: report.matchId,
    minionOuterBreaches,
    seats: seatsByTraining,
    vodClip: {
      earlyKills14m,
      epicsTimeline,
      firstTowers,
      macroTimeline,
      goldCurve5m,
      deathDigest,
      commsSummary,
      junglePath0to6m,
      wardZones,
      mapPresence,
      epicSetups30s,
      closingTimeline,
      closingStats,
    },
  };
}

// ---------- Adaptive Fearless Draft BO5 Coach ----------

interface HistoricalChampionStat {
  games: number;
  wins: number;
  kills: number;
  deaths: number;
  assists: number;
  bans: number;
}

interface Bo5HistoryState {
  campaignId: string;
  usaBo5Wins: number;
  chnBo5Wins: number;
  totalGames: number;
  championStats: Record<string, HistoricalChampionStat>;
  seatChampionStats: Record<string, HistoricalChampionStat>;
  bo5s: Array<{
    bo5: number;
    seriesId: string;
    winner: 'USA' | 'CHN';
    usaScore: number;
    chnScore: number;
    games: number;
    avgDurationMin: number;
    totalFaults: number;
    minionOuterBreaches: number;
  }>;
}

function emptyHistoryState(): Bo5HistoryState {
  return {
    campaignId: CAMPAIGN_ID,
    usaBo5Wins: 0,
    chnBo5Wins: 0,
    totalGames: 0,
    championStats: {},
    seatChampionStats: {},
    bo5s: [],
  };
}

function readBo5History(): Bo5HistoryState {
  if (!existsSync(BO5_HISTORY_PATH)) return emptyHistoryState();
  return JSON.parse(readFileSync(BO5_HISTORY_PATH, 'utf8')) as Bo5HistoryState;
}

class Bo5AdaptiveCoach implements EvolutionProvider {
  readonly name = 'stub' as const;
  private readonly catalogBySlug: ReadonlyMap<string, LolChampionSpec>;

  constructor(
    private readonly opts: {
      catalog: readonly LolChampionSpec[];
      history: Bo5HistoryState;
      seatSpecialists: Record<SeatId, readonly string[]>;
    },
  ) {
    this.catalogBySlug = new Map(opts.catalog.map((h) => [h.slug, h]));
  }

  async evolveSeat(): Promise<Revision> {
    throw new Error('Bo5AdaptiveCoach is only for BP/Playbook orchestration');
  }

  async selectChampion(input: DraftInput): Promise<string> {
    const { available, step, seed, reports, diagnostics, side, state } = input;
    const targetSide = step.action === 'pick' ? side : otherSide(side);
    const targetSeats = seatsForSide(targetSide);
    const trainingSeats = targetSeats.map((s) => input.trainingSeats?.[s] ?? s);
    const trainingByRole = new Map<ReturnType<typeof roleOf>, SeatId>(
      targetSeats.map((s, idx) => [roleOf(s), trainingSeats[idx]!]),
    );

    // Track current-BO5 dominant picks (high KDA/wins) so bans immediately adapt to in-series momentum.
    const seriesDominance = new Map<string, number>();
    for (let gi = 0; gi < reports.length; gi++) {
      const diag = diagnostics?.[gi];
      if (!diag) continue;
      for (const ts of trainingSeats) {
        const d = diag[ts];
        if (!d) continue;
        const kda = (d.kills + d.assists) / Math.max(1, d.deaths);
        const val = (d.won ? 45 : 8) + Math.min(35, kda * 8);
        seriesDominance.set(d.championId, (seriesDominance.get(d.championId) ?? 0) + val);
      }
    }

    // Shrink sparse win records towards parity. Lifetime game counts must not
    // grow past the influence of team composition and the current matchup.
    const form = (st?: { wins: number; games: number }) => st ? (2 * st.wins - st.games) / (st.games + 4) : 0;
    const seatStats = (ts: SeatId, slug: string) => this.opts.history.seatChampionStats[`${ts}:${slug}`];
    return selectLocalRuleChampion({
      side,
      step,
      state,
      seed,
      available,
      catalogBySlug: this.catalogBySlug,
      jitterRange: 45,
      extraBanBonus: (cand) => {
        const global = this.opts.history.championStats[cand.slug];
        const threat = Math.max(0, ...trainingSeats.map(ts => {
          const st = seatStats(ts, cand.slug);
          return 16 * form(st) + Math.min(8, st?.games ?? 0) +
            (this.opts.seatSpecialists[ts].includes(cand.slug) ? 12 : 0);
        }));
        return (seriesDominance.get(cand.slug) ?? 0) + 12 * form(global) + threat;
      },
      extraPickBonus: (cand, _openRoles, assignedLane) => {
        const ts = trainingByRole.get(assignedLane)!;
        return 24 * form(seatStats(ts, cand.slug)) + (this.opts.seatSpecialists[ts].includes(cand.slug) ? 12 : 0);
      },
      pickPenalty: (cand, assignedLane) => {
        const globalGames = this.opts.history.championStats[cand.slug]?.games ?? 0;
        const laneGames = seatStats(trainingByRole.get(assignedLane)!, cand.slug)?.games ?? 0;
        return Math.min(18, 4 * Math.log2(1 + globalGames)) + Math.min(12, 3 * Math.log2(1 + laneGames));
      },
    });
  }

  async createPlaybook(input: PlaybookInput): Promise<CoachPlaybook> {
    const { side, reports, diagnostics } = input;
    const book = createDraftPlaybook(input);
    const lastReport = reports.at(-1);
    const lastDiag = diagnostics?.at(-1);
    if (!lastReport || !lastDiag) return book;

    const myTrainingSeats = seatsForSide(side).map((s) => input.trainingSeats?.[s] ?? s);
    const myLead = lastDiag[myTrainingSeats[0]!];
    // Pick strongSide based on best-performing solo/bot lane in previous game of this BO5
    const topPerf =
      (lastDiag[myTrainingSeats[0]!]?.kills ?? 0) * 2 -
      (lastDiag[myTrainingSeats[0]!]?.deaths ?? 0) +
      (lastDiag[myTrainingSeats[0]!]?.csAt10Min ?? 0) * 0.1;
    const midPerf =
      (lastDiag[myTrainingSeats[2]!]?.kills ?? 0) * 2 -
      (lastDiag[myTrainingSeats[2]!]?.deaths ?? 0) +
      (lastDiag[myTrainingSeats[2]!]?.csAt10Min ?? 0) * 0.1;
    const botPerf =
      (lastDiag[myTrainingSeats[3]!]?.kills ?? 0) * 2 -
      (lastDiag[myTrainingSeats[3]!]?.deaths ?? 0) +
      (lastDiag[myTrainingSeats[3]!]?.csAt10Min ?? 0) * 0.1;

    const strongSide: 'top' | 'mid' | 'bot' =
      botPerf >= topPerf && botPerf >= midPerf ? 'bot' : topPerf >= midPerf ? 'top' : 'mid';
    const weakSide: 'top' | 'mid' | 'bot' = strongSide === 'top' ? 'bot' : 'top';
    const objectiveFocus: CoachPlaybook['objectiveFocus'] = myLead?.won
      ? strongSide === 'bot'
        ? 'dragon_soul_first'
        : 'herald_plates_first'
      : 'scale_for_late';

    return CoachPlaybookSchema.parse({
      ...book,
      strongSide,
      weakSide,
      objectiveFocus,
    });
  }
}

// ---------- Data Structures & Checkpoints ----------

interface Bo5GameRecord {
  gameNumber: number;
  matchId: string;
  seed: number;
  sides: Record<Side, Side>; // mapSide -> squad ('blue'=USA, 'red'=CHN)
  winner?: Side;
  winnerMapSide: Side;
  winningSquad: Side;
  durationMin: number;
  draft: ReplayManifest['header']['draft'];
  playbooks: ReplayManifest['header']['playbooks'];
  finish: ReturnType<typeof nexusFinish>;
  health: GameHealthReport;
}

interface Bo5SimBundle {
  campaignId: string;
  bo5: number; // 1..TARGET_BO5S (sourceGen = bo5 - 1, targetGen = bo5)
  seriesId: string;
  seriesWinner: 'USA' | 'CHN';
  seriesScore: { usa: number; chn: number };
  games: Bo5GameRecord[];
  matches: MatchScrimTelemetry[];
  diagnostics: MatchDiagnostics[];
  evaluation: ReturnType<typeof aggregateBatchTelemetry>;
  seatInputs: Record<SeatId, EvolutionInput>;
}

interface SeatCheckpoint {
  seatId: SeatId;
  bo5: number;
  generation: number;
  channel: FourChannel;
  revision: Revision;
  smokeFault?: { tick: number; kind: string; error: string };
  repaired: boolean;
  rolledBack: boolean;
  usedFallback: boolean;
  model: string;
  workspaceBytes: number;
  changedFiles: string[];
  submittedPaths?: string[];
  probeReview?: ProbeReview;
}

type ProbeReview = Array<{ seed: number; champion: string; windows: ActionWindow[] }>;

interface LedgerEntry {
  submissionId?: string;
  ts: string;
  campaignId: string;
  bo5: number;
  generation: number;
  seatId: SeatId;
  channel: FourChannel;
  model: string;
  usedFallback: boolean;
  repairAttempt: number;
  phase?: 'draft' | 'submit' | 'behavior';
  failureKind?: string;
  smokeOk: boolean;
  rolledBack: boolean;
  latencyMs: number;
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  costUsd?: number;
  workspaceBytes: number;
  error?: string;
  /** Pre-series hotfix turns (repair-seat); they never roll a seat back. */
  hotfix?: 'gate3';
}

function bo5CkptDir(bo5: number): string {
  return join(CHECKPOINT_ROOT, `bo5-${String(bo5).padStart(2, '0')}`);
}

/** Refuses a second concurrent run of the same round command; a lock left by a dead process is taken over. */
async function withRoundLock(bo5: number, name: string, run: () => Promise<void>): Promise<void> {
  const lockPath = join(bo5CkptDir(bo5), `.${name}.lock`);
  mkdirSync(dirname(lockPath), { recursive: true });
  const claim = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() });
  try {
    writeFileSync(lockPath, claim, { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const holder = JSON.parse(readFileSync(lockPath, 'utf8')) as { pid: number; startedAt: string };
    let alive = true;
    try {
      process.kill(holder.pid, 0);
    } catch (probe) {
      alive = (probe as NodeJS.ErrnoException).code === 'EPERM';
    }
    if (alive) throw new Error(`${name} --bo5 ${bo5} is already running (pid ${holder.pid}, since ${holder.startedAt})`, { cause: error });
    writeFileSync(lockPath, claim);
  }
  try {
    await run();
  } finally {
    rmSync(lockPath, { force: true });
  }
}

function seatCkptPath(bo5: number, seatId: SeatId): string {
  return join(bo5CkptDir(bo5), `seat-${seatId}.json`);
}

function generationPublished(bo5: number): boolean {
  return existsSync(join(CAMPAIGN_ROOT, 'generations', String(bo5), 'record.json'));
}

function simBundlePath(bo5: number): string {
  return join(bo5CkptDir(bo5), 'sim-bundle.json');
}

function appendLedger(entry: LedgerEntry): void {
  if (entry.submissionId && readLedger().some(row => row.submissionId === entry.submissionId)) return;
  mkdirSync(DATA_DIR, { recursive: true });
  appendFileSync(LEDGER_PATH, JSON.stringify(entry) + '\n', 'utf8');
}

function readJsonlSafely<T>(filePath: string): T[] {
  if (!existsSync(filePath)) return [];
  const rows: T[] = [];
  for (const line of readFileSync(filePath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      rows.push(JSON.parse(trimmed) as T);
    } catch {
      console.warn(`[jsonl] Skipping truncated/corrupt line in ${filePath}: ${trimmed.slice(0, 80)}`);
    }
  }
  return rows;
}

function readLedger(): LedgerEntry[] {
  return readJsonlSafely<LedgerEntry>(LEDGER_PATH);
}

// Receipts, including a gate's first verdict, are immutable. Only a matching
// revalidation of the exact saved submission changes its effective outcome.
function platformRechecked(row: LedgerEntry): boolean {
  if (row.phase !== 'submit' || row.smokeOk || !row.rolledBack || row.hotfix ||
      row.campaignId !== CAMPAIGN_ID || row.bo5 !== row.generation ||
      row.submissionId !== [CAMPAIGN_ID,row.bo5,row.seatId,'submit',row.repairAttempt].join('/')) return false;
  const dir = bo5CkptDir(row.bo5);
  const annotation = join(dir, 'platform-recheck-' + row.seatId + '.json');
  const path = seatCkptPath(row.bo5, row.seatId);
  if (!existsSync(annotation) || !existsSync(path)) return false;
  const note = JSON.parse(readFileSync(annotation,'utf8')) as {
    round: number; seat: SeatId; version: string; revalidatedSHA: string;
    initial?: SeatCheckpoint['smokeFault']; savedInputDigests?: string[];
  };
  const fault = note.initial;
  if (note.round !== row.bo5 || note.seat !== row.seatId || !fault || fault.kind !== row.failureKind ||
      row.error !== `Candidate smoke/validation failed at tick ${fault.tick} (${fault.kind}): ${fault.error}` ||
      note.savedInputDigests?.length !== row.repairAttempt+1) return false;
  const bytes = readFileSync(path);
  if (createHash('sha256').update(bytes).digest('hex') !== note.revalidatedSHA) return false;
  const ck = JSON.parse(bytes.toString('utf8')) as SeatCheckpoint;
  return ck.bo5 === row.bo5 && ck.generation === row.generation && ck.seatId === row.seatId &&
    ck.model === row.model && ck.channel === row.channel && !ck.rolledBack && !ck.smokeFault &&
    workspaceVersion(ck.revision.files, 'v'+row.bo5) === note.version &&
    note.savedInputDigests.every((digest,i) => {
      const reply = join(dir, 'reply-'+row.seatId+'-'+i+'.json');
      return !!digest && existsSync(reply) && JSON.parse(readFileSync(reply,'utf8')).digest === digest;
    });
}

function validationHistory() {
  const rows = readLedger().filter(row => row.campaignId === CAMPAIGN_ID);
  const drafts = new Set(rows.filter(row => row.phase === 'draft' && !row.failureKind).map(row => row.submissionId));
  return rows.map(row => {
    const rechecked = platformRechecked(row);
    const accepted = row.smokeOk || rechecked;
    const draft = row.phase === 'draft' && !row.failureKind;
    const afterDraft = row.phase === 'submit' &&
      drafts.has([CAMPAIGN_ID,row.bo5,row.seatId,'submit',row.repairAttempt-1].join('/'));
    const repair = accepted && row.repairAttempt > 0 && !afterDraft;
    return { ...row, accepted, rechecked, draft, repair, finalRollback: row.rolledBack && !rechecked };
  });
}

// Only the seat's own earlier simulation diagnostics belong in its prompt.
// Transport messages, other seats, the current candidate and billing data stay out.
function pastValidationNotes(rows: ReturnType<typeof validationHistory>, seat: SeatId, bo5: number): string[] {
  const notes: string[] = [];
  if (CAMPAIGN_ID === 'worlds-s16-s1' && bo5 >= 26 && seat === 'R3') {
    notes.push('Gen 22–25: teamfight.js computed engageRange through ready() before const inRecast was initialized. index.js caught the ReferenceError and returned empty actions. This was repaired before the rematch. Check initialization order across indirect calls when editing either file.');
    notes.push('Separate tactical case: Gen 25 pokeReady cleared hold during a low-HP retreat. In one offline Katarina game this led to an E into Yasuo at 04:41.70. A ready gap closer can move you into danger. Verify the final move, target and cast after all overrides. A deliberate counterattack is your decision.');
  }
  const seen = new Set<string>();
  for (let i = rows.length - 1; i >= 0 && seen.size < 3; i--) {
    const row = rows[i]!;
    if (row.campaignId !== CAMPAIGN_ID || row.seatId !== seat || row.bo5 >= bo5 || row.draft) continue;
    if (row.rechecked) {
      notes.push(`BO5 #${row.bo5} platform correction. The first rejection was a false positive. Your unchanged submission passed offline revalidation and was accepted without a player repair.`);
    }
    if (row.accepted) continue;
    const match = row.error?.match(/^(?:Candidate smoke|Smoke)\/validation failed at tick (\d+) \((runtime|syntax|memory|timeout|livelock)\): ([\s\S]+)/);
    // Only include a failed patch's own target path. Other errors may contain
    // provider metadata or a response excerpt rather than a code diagnostic.
    const missing = row.error?.match(/^Patch search snippet (?:not found|matched multiple locations) in ([\w./-]+\.js):/);
    if (!match && !missing) {
      if (row.failureKind && ['patch','format','syntax','memory'].includes(row.failureKind) && !seen.has(row.failureKind)) {
        seen.add(row.failureKind);
        notes.push(`BO5 #${row.bo5} failed at ${row.failureKind}. Check file revision labels, JSON shape, scope and quota before submitting.`);
      }
      continue;
    }
    const detail = match ? match[3]!.replace(/\s+/g, ' ').slice(0, 200)
      : `Patch could not identify one valid location in ${missing![1]}. Re-read the exact source before editing it again.`;
    if (seen.has(detail)) continue;
    seen.add(detail);
    notes.push(match ? `BO5 #${row.bo5} candidate at tick ${match[1]} (${match[2]}) — ${detail}`
      : `BO5 #${row.bo5} submission — ${detail}`);
  }
  return notes.length ? ['[YOUR EARLIER VALIDATION HISTORY | already handled or discarded, check for recurrence]', ...notes] : [];
}

// These notes are written after inspection of the private orders and the public
// replay. Include only evidence from this seat and its own previous revisions.
function seatReviewNotes(seat: SeatId, bo5: number, version: string): string[] {
  const lines: string[] = [];
  for (let n = bo5; n >= Math.max(1, bo5 - 3); n--) {
    if (n < bo5 && existsSync(seatCkptPath(n,seat))) {
      const ck = JSON.parse(readFileSync(seatCkptPath(n,seat),'utf8')) as SeatCheckpoint;
      if (ck.bo5 !== n || ck.seatId !== seat || ck.generation !== n) throw new Error('Mismatched private seat checkpoint');
      const outcome = ck.rolledBack ? 'discarded' : ck.repaired ? 'revised and validated' : 'validated';
      const changed = ck.changedFiles.filter(p => !ck.submittedPaths || ck.submittedPaths.includes(p));
      lines.push(`BO5 #${n} ${outcome}. Your changed paths: ${changed.join(', ') || 'none'}. ${ck.rolledBack ? '' : ck.revision.summary.slice(0,320)}`);
      const repairDir = join(bo5CkptDir(n),'behavior-'+seat);
      const requestPath = join(repairDir,'request.json');
      if (existsSync(requestPath)) {
        const req = JSON.parse(readFileSync(requestPath,'utf8'));
        if (req.campaignId !== CAMPAIGN_ID || req.bo5 !== n || req.seatId !== seat) throw new Error('Mismatched behavior memory');
        const checked = join(repairDir,'verification.json');
        const v = existsSync(checked) ? JSON.parse(readFileSync(checked,'utf8')) : undefined;
        const accepted = v && v.campaignId === CAMPAIGN_ID && v.bo5 === n && v.seatId === seat &&
          v.from === req.version && v.to === workspaceVersion(ck.revision.files,'v'+n);
        lines.push('Reproduced case: ' + req.evidence.slice(0,700), accepted
          ? 'Verified: ' + v.replay.slice(0,400) + ' / ' + v.alternate.slice(0,250)
          : 'No matching accepted repair. Recheck if still present.');
      }
    }
    const path = join(bo5CkptDir(n), 'review-' + seat + '.json');
    if (!existsSync(path)) continue;
    const note = JSON.parse(readFileSync(path, 'utf8')) as {
      campaignId: string; bo5: number; seatId: SeatId; sourceVersion: string;
      evidence: string; verification?: string;
    };
    if (note.campaignId !== CAMPAIGN_ID || note.bo5 !== n || note.seatId !== seat ||
        (n === bo5 && note.sourceVersion !== version)) throw new Error('Mismatched seat review: ' + path);
    lines.push(`BO5 #${n}, ${note.sourceVersion}: ${note.evidence}`);
    if (n < bo5 && note.verification) lines.push('Follow-up: ' + note.verification);
  }
  return lines.length ? [
    '[YOUR PRIVATE REPLAY NOTES] Compare the older evidence with this series. Check for recurrence and verify your coach’s hypotheses against the code. Preserve intentional tactical choices.',
    ...lines,
  ] : [];
}

interface SavedOrders {
  matchId: string;
  seed: number;
  durationTicks: number;
  finalStateHash: string;
  seats: SeatId[];
  seatMeta: Record<SeatId,{trainingSeat:SeatId; version:string}>;
  byPhysicalSeat?: Record<SeatId,ActionWindow[]>;
}

function ownOrderIndex(meta: SavedOrders, report: MatchScrimTelemetry, seat: SeatId) {
  const phys = SEAT_IDS.find(s => report.seats[s].trainingSeat === seat);
  if (!phys || meta.matchId !== report.matchId || meta.durationTicks !== report.durationTicks ||
      meta.seatMeta[phys].trainingSeat !== seat || meta.seatMeta[phys].version !== report.seats[phys].version ||
      !isDeepStrictEqual(meta.seats,SEAT_IDS)) throw new Error('Private order history mismatch for '+seat);
  return { phys, index: SEAT_IDS.indexOf(phys) };
}

async function privateTrace(bundle: Bo5SimBundle, seat: SeatId, game: number, tick: number) {
  const report = bundle.matches[game-1];
  if (!report || tick > report.durationTicks) return 'No such game or tick';
  const path = join(bo5CkptDir(bundle.bo5),'game-'+game+'-orders');
  const meta = await readJson<SavedOrders>(path+'.json');
  const { index } = ownOrderIndex(meta,report,seat);
  const source = createReadStream(path+'.jsonl.gz');
  const stream = source.pipe(createGunzip());
  source.on('error', error => stream.destroy(error));
  const rows = createInterface({ input: stream });
  const result: Array<[number,TickAction]> = [];
  let n = 0;
  try {
    for await (const row of rows) {
      if (++n < tick-4) continue;
      const [frame,orders] = JSON.parse(row);
      if (frame !== n || !orders[index]) throw new Error('Invalid private action frame');
      result.push([frame,orders[index][0]]);
      if (frame >= tick+4) break;
    }
  } finally { rows.close(); stream.destroy(); source.destroy(); }
  return result;
}

function readBenchmarks(): BenchmarkRecord[] {
  return readJsonlSafely<BenchmarkRecord>(BENCHMARKS_PATH);
}

// ---------- Pre-Match 3-Gate Validation (Static AST + Multi-Hero Smoke + 20Hz Live Livelock Probe, Red Line 3 compliant) ----------

// A hoisted function may read an uninitialized const through an indirect call.
// no-use-before-define cannot see that path. A second scenario run on a temporary
// copy lets this particular ReferenceError surface even if the agent returns {}.
function exposeCaughtInitializationErrors(files: WorkspaceFiles): WorkspaceFiles | undefined {
  const edits: Record<string, string> = {};
  for (const [path, src] of Object.entries(files)) {
    if (!path.endsWith('.js') || !/\bcatch\b/.test(src)) continue;
    const file = ts.createSourceFile(path, src, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
    const inserts: Array<{ at: number; text: string }> = [];
    let fresh = '__caughtInit';
    while (src.includes(fresh)) fresh += '_';
    function visit(n: ts.Node): void {
      if (ts.isCatchClause(n)) {
        const name = n.variableDeclaration?.name;
        if (!name || ts.isIdentifier(name)) {
          const id = name?.text ?? fresh;
          const at = n.block.getStart(file);
          if (!name) inserts.push({ at, text: '(' + id + ')' });
          inserts.push({ at: at + 1, text: `if(${id} instanceof ReferenceError && /before initialization/.test(${id}.message)) throw ${id};` });
        }
      }
      ts.forEachChild(n, visit);
    }
    visit(file);
    if (!inserts.length) continue;
    let copy = src;
    for (const { at, text } of inserts.reverse()) copy = copy.slice(0, at) + text + copy.slice(at);
    edits[path] = copy;
  }
  return Object.keys(edits).length ? { ...files, ...edits } : undefined;
}

let activeProbeWorkers = 0;
const probeWorkerWaiters: Array<() => void> = [];
const MAX_CONCURRENT_PROBE_WORKERS = 2;

async function runWorkerLiveProbe(
  input: Omit<Parameters<typeof probeSeatWorkspaceLiveSim>[0], 'catalog'>,
): ReturnType<typeof probeSeatWorkspaceLiveSim> {
  if (activeProbeWorkers >= MAX_CONCURRENT_PROBE_WORKERS) {
    await new Promise<void>((resolve) => probeWorkerWaiters.push(resolve));
  }
  activeProbeWorkers++;
  try {
    return await new Promise((resolve, reject) => {
      const cleanExecArgv = process.execArgv.filter((a) => !a.startsWith('--input-type'));
      if (!cleanExecArgv.some((a) => a.includes('development'))) {
        cleanExecArgv.unshift('--conditions=development');
      }
      const worker = new Worker(new URL('./showcase-probe-worker.mjs', import.meta.url), {
        workerData: input,
        execArgv: cleanExecArgv,
      });
      let settled = false;
      worker.once('message', (msg) => {
        settled = true;
        resolve(msg);
      });
      worker.once('error', (err) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
      worker.once('exit', (code) => {
        if (!settled) {
          settled = true;
          reject(new Error(`Live probe worker exited unexpectedly (${code})`));
        }
      });
    });
  } finally {
    activeProbeWorkers--;
    const next = probeWorkerWaiters.shift();
    if (next) next();
  }
}

async function validateCandidateWorkspace(
  workspace: SeatWorkspace,
  baseInput: Pick<EvolutionInput, 'files' | 'matches' | 'topChampions'>,
  seatId: SeatId,
  probeOptions?: {
    peerFilesBySeat?: Readonly<Record<SeatId, WorkspaceFiles>>;
    seed?: number;
    extraSeeds?: readonly number[];
  },
): Promise<{ ok: true; testedChampions: number; probeReview?: ProbeReview } | { ok: false; tick: number; kind: string; error: string }> {
  // Gate 1: Static AST scope & sandbox-invariant scan (<20ms; catches dormant ReferenceError / forbidden globals)
  const staticRes = staticCheckWorkspace(workspace.files);
  if (!staticRes.ok) {
    return {
      ok: false,
      tick: 0,
      kind: 'syntax',
      error: `Static AST gate failed (${staticRes.issues.length} issue(s)): ${formatStaticIssues(staticRes.issues, 6)}`,
    };
  }

  const basic = smokeTestWorkspace(workspace, 100, { lolRules: true });
  if (!basic.ok) {
    return {
      ok: false,
      tick: basic.ticks,
      kind: basic.fault?.faultKind ?? 'runtime',
      error: basic.fault?.error ?? '100-tick smoke test failed',
    };
  }

  const orderedSlugs: string[] = [];
  const addSlug = (slug: string | undefined) => {
    if (!slug || !CATALOG_BY_SLUG.has(slug) || orderedSlugs.includes(slug)) return;
    orderedSlugs.push(slug);
  };

  for (const [path, src] of Object.entries(workspace.files)) {
    const match = /^heroes\/([a-z0-9][a-z0-9_-]*)\.js$/.exec(path);
    if (match && baseInput.files[path] !== src) addSlug(match[1]);
  }
  for (const m of baseInput.matches ?? []) addSlug(m.championId);
  for (const h of baseInput.topChampions ?? []) {
    if (orderedSlugs.length >= 16) break;
    addSlug(h.championId);
  }
  for (const slug of workspaceDiagnostics(workspace.files).specialistChampions) {
    if (orderedSlugs.length >= 18) break;
    addSlug(slug);
  }
  for (const slug of [
    'darius',
    'malphite',
    'aatrox',
    'lee_sin',
    'renekton',
    'jhin',
    'yasuo',
    'orianna',
    'zed',
    'vayne',
    'caitlyn',
    'thresh',
    'lux',
    'nami',
  ]) {
    if (orderedSlugs.length >= 24) break;
    addSlug(slug);
  }

  const specs = orderedSlugs.slice(0, 24).map((slug) => CATALOG_BY_SLUG.get(slug)!);
  const multi = smokeTestWorkspaceScenarios(workspace, specs, { seatId, includeSwappedSide: true });
  if (!multi.ok) {
    return {
      ok: false,
      tick: multi.ticks,
      kind: multi.fault?.faultKind ?? 'runtime',
      error:
        `Multi-hero smoke failed [champion=${multi.championId}, seat=${multi.seatId}, scenario=${multi.scenario}, tick=${multi.ticks}]: ` +
        (multi.fault?.error ?? 'runtime fault'),
    };
  }
  const probe = exposeCaughtInitializationErrors(workspace.files);
  if (probe) {
    const replay = smokeTestWorkspaceScenarios(probe, specs, { seatId, includeSwappedSide: true });
    const error = replay.fault?.error;
    // Instrumentation overhead must never fail a valid submission on size or fuel.
    if (!replay.ok && error && /ReferenceError: Cannot access .* before initialization/.test(error)) {
      return {
        ok: false, tick: replay.ticks, kind: 'runtime',
        error: `Caught initialization error in ${replay.championId}/${replay.scenario}: ${error}. Initialize dependencies before calling helpers. Do not hide this error with an empty action.`,
      };
    }
  }

  // Gate 2: Real 20Hz 14-minute physics probe in an isolated Worker V8 heap
  // (prevents main-thread SSE stream starvation & 50-realm 2GB V8 Major GC false watchdog timeouts)
  if (process.env.BO5_SKIP_LIVE_PROBE !== '1') {
    const liveProbe = await runWorkerLiveProbe({
      seatId,
      files: workspace.files,
      ...(probeOptions?.seed !== undefined ? { seed: probeOptions.seed } : {}),
      ...(probeOptions?.extraSeeds ? { extraSeeds: probeOptions.extraSeeds } : {}),
      ...(probeOptions?.peerFilesBySeat ? { peerFilesBySeat: probeOptions.peerFilesBySeat } : {}),
    });
    if (!liveProbe.ok) {
      const first = liveProbe.failures[0]!;
      return {
        ok: false,
        tick: first.tick,
        kind: first.kind,
        error: `Live 20Hz preflight probe failed (${liveProbe.failures.length} issue(s)): ${liveProbe.failures.map((f) => f.message).join(' | ')}`,
      };
    }
    return { ok: true, testedChampions: multi.testedChampions, probeReview: liveProbe.metrics[seatId]?.review };
  }

  return { ok: true, testedChampions: multi.testedChampions };
}

function coreBloatWarnings(files: WorkspaceFiles): string[] {
  const alerts: string[] = [];
  const check = (path: string, limit: number) => {
    const src = files[path];
    if (!src) return;
    const bytes = Buffer.byteLength(src, 'utf8');
    const reference = LOL_BASELINE_FILES[path] ? Buffer.byteLength(LOL_BASELINE_FILES[path]!, 'utf8') : limit;
    const cap = Math.min(54_000, Math.max(limit, reference * 1.35));
    if (bytes > cap) {
      alerts.push(`${path}=${(bytes / 1024).toFixed(1)} KiB (lol_baseline=${(reference / 1024).toFixed(1)} KiB)`);
    }
  };
  check('index.js', 32_000);
  check('base.js', 48_000);
  check('shop.js', 18_000);
  check('recall.js', 14_000);
  check('macro.js', 28_000);
  check('teamfight.js', 34_000);
  check('jungle.js', 16_000);
  check('comms.js', 10_000);
  check('lane-safety.js', 48_000);
  check('tower-safety.js', 18_000);
  check('survival.js', 16_000);
  check('vision.js', 12_000);
  return alerts;
}

const DATA_TABLE_FILES = new Set(['roles.js', 'priorities.js', 'specialists.js', 'grapple-clearance.js']);

function minifiedFileWarnings(files: WorkspaceFiles): string[] {
  const hits: string[] = [];
  for (const [path, src] of Object.entries(files)) {
    if (DATA_TABLE_FILES.has(path)) continue;
    const lines = src.split('\n');
    let maxLineLen = 0;
    for (const line of lines) {
      if (/^\s*(?:const\s+[A-Za-z_$][A-Za-z0-9_$]*\s*=|module\.exports\s*=)\s*[[{]/.test(line)) continue;
      if (line.length > maxLineLen) maxLineLen = line.length;
    }
    const bytes = Buffer.byteLength(src, 'utf8');
    if (
      (maxLineLen >= 1_500 && (lines.length <= 25 || maxLineLen >= 2_500)) ||
      (bytes >= 2_000 && lines.length <= 5 && maxLineLen >= 1_000)
    ) {
      hits.push(`${path} (${lines.length}L, maxLine=${maxLineLen}c)`);
    }
  }
  return hits;
}

// ---------- Rich BP + Match-Record + Objective S16 Health Debrief ----------

function draftBans(draft: ReplayManifest['header']['draft']) {
  return draft.selections.filter((s) => s.action === 'ban');
}

function formatBpGameLine(
  g: Bo5GameRecord,
  diag: MatchDiagnostics,
  report: MatchScrimTelemetry,
): string {
  const blueSquad = g.sides.blue === 'blue' ? 'USA' : 'CHN';
  const redSquad = g.sides.red === 'blue' ? 'USA' : 'CHN';
  const winSquadLabel = g.winningSquad === 'blue' ? 'USA' : 'CHN';
  const bans = draftBans(g.draft);
  const blueBans = bans.filter((b) => b.side === 'blue').map((b) => b.championId);
  const redBans = bans.filter((b) => b.side === 'red').map((b) => b.championId);
  const leadBlue = diag[report.seats.B1.trainingSeat];
  const { allied, enemy } = leadBlue.teamEpics;
  const totalEpics = (counts: typeof allied) => Object.values(counts).reduce((sum, n) => sum + n, 0);
  const pick = (seat: SeatId) => {
    const { championId, keystone, junglePet } = g.draft.assignments[seat];
    const directive = g.playbooks[sideOf(seat)].seatDirectives[seat];
    const loadout = [keystone ?? directive?.keystone, roleOf(seat) === 'jungle' && (junglePet ?? directive?.junglePet)].filter(Boolean);
    return loadout.length ? championId + '[' + loadout.join('/') + ']' : championId;
  };
  const lanes = (['top', 'jungle', 'mid', 'bot', 'support'] as const)
    .map((lane, i) => {
      const bSeat = seatsForSide('blue')[i]!;
      const rSeat = seatsForSide('red')[i]!;
      return `${lane.toUpperCase()}:${pick(bSeat)} vs ${pick(rSeat)}`;
    })
    .join(' | ');
  const riftTag = leadBlue.riftElement ? `, Rift=${leadBlue.riftElement}` : '';
  const soulTag = leadBlue.dragonSoul
    ? `, Soul=${leadBlue.dragonSoul.side === 'blue' ? blueSquad : redSquad}:${leadBlue.dragonSoul.element}`
    : '';
  return [
    `G${g.gameNumber} [${blueSquad}(Blue) vs ${redSquad}(Red)] -> ${winSquadLabel} WIN (${g.winnerMapSide}) in ${g.durationMin.toFixed(1)}m | ` +
      `Kills ${leadBlue.teamKills.allied}-${leadBlue.teamKills.enemy} | Towers ${leadBlue.teamStructuresDestroyed.allied}-${leadBlue.teamStructuresDestroyed.enemy} | ` +
      `Epics ${totalEpics(allied)}-${totalEpics(enemy)} (Dragons ${allied.dragons}-${enemy.dragons}, Grubs ${allied.voidgrubs ?? 0}-${enemy.voidgrubs ?? 0}, Barons ${allied.barons}-${enemy.barons}${riftTag}${soulTag}) | BlueGoldDiff ${leadBlue.finalGoldDiff >= 0 ? '+' : ''}${leadBlue.finalGoldDiff}g`,
    `  Bans: Blue[${blueBans.join(',')}] | Red[${redBans.join(',')}]`,
    `  Picks: ${lanes}`,
    `  Playbooks: Blue(strong=${g.playbooks.blue.strongSide},weak=${g.playbooks.blue.weakSide},obj=${g.playbooks.blue.objectiveFocus},style=${g.playbooks.blue.teamfightStyle}) | ` +
      `Red(strong=${g.playbooks.red.strongSide},weak=${g.playbooks.red.weakSide},obj=${g.playbooks.red.objectiveFocus},style=${g.playbooks.red.teamfightStyle})`,
  ].join('\n');
}

const tacticsMethods = ['heroSpec', 'alliedMarksOn', 'ccLockTicks', 'stasisTicks'] as const;
const coordinationIntents = ['CROSS_MAP_SYNC', 'WOMBO_ENGAGE', 'PEEL_CARRY', 'BAIT_TRAP'] as const;
const coordinationSwitches = ['teamfightStyle', 'priorityTargets', 'objectiveFocus', 'level1Plan'] as const;

// Inspect executable JS syntax. Comments, documentation strings and hero specialists are outside this check.
function inspectCoordination(files: WorkspaceFiles) {
  const tactics = new Set<string>();
  const intents = new Set<string>();
  const playbook = new Set<string>();
  let rosterKit = false;

  function recordIntent(expr: ts.Expression): void {
    if (ts.isStringLiteralLike(expr)) intents.add(expr.text);
    else if (ts.isConditionalExpression(expr)) {
      recordIntent(expr.whenTrue);
      recordIntent(expr.whenFalse);
    } else if (ts.isParenthesizedExpression(expr)) recordIntent(expr.expression);
  }

  function inspectModule(path: string, source: string): void {
    const filename = '/' + path;
    const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const options = { allowJs: true, noLib: true, noResolve: true, types: [] };
    const checker = ts.createProgram([filename], options, {
      getSourceFile: name => name === filename ? file : undefined,
      getDefaultLibFileName: () => '', writeFile: () => {}, getCurrentDirectory: () => '/',
      getDirectories: () => [], fileExists: name => name === filename,
      readFile: name => name === filename ? source : undefined,
      getCanonicalFileName: name => name, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n',
    }).getTypeChecker();
    type SdkPath = readonly string[];
    const aliases = new Map<ts.Symbol, SdkPath>();

    function sdkPath(expr: ts.Expression): SdkPath | undefined {
      if (ts.isParenthesizedExpression(expr)) return sdkPath(expr.expression);
      if (ts.isIdentifier(expr)) {
        const symbol = checker.getSymbolAtLocation(expr);
        if (symbol && aliases.has(symbol)) return aliases.get(symbol);
        if ((expr.text === 'ctx' || expr.text === 'init')
          && (!symbol || symbol.valueDeclaration && ts.isParameter(symbol.valueDeclaration))) return [expr.text];
      }
      if (ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr)) {
        const owner = sdkPath(expr.expression);
        if (!owner) return;
        const key = ts.isPropertyAccessExpression(expr) ? expr.name.text
          : ts.isStringLiteralLike(expr.argumentExpression) ? expr.argumentExpression.text : '*';
        return [...owner, key];
      }
      return;
    }

    function recordRead(path: SdkPath): void {
      if (path.length === 3 && path[0] === 'ctx' && path[1] === 'playbook') playbook.add(path[2]!);
      if (path.length === 4 && path[0] === 'init' && path[1] === 'roster' && path[3] === 'kit') rosterKit = true;
    }

    function bind(name: ts.BindingName, path: SdkPath): void {
      if (ts.isIdentifier(name)) {
        const symbol = checker.getSymbolAtLocation(name);
        if (symbol) aliases.set(symbol, path);
      } else if (ts.isObjectBindingPattern(name)) {
        for (const item of name.elements) {
          const key = item.propertyName ?? item.name;
          if (item.dotDotDotToken || !(ts.isIdentifier(key) || ts.isStringLiteralLike(key))) continue;
          const fieldPath = [...path, key.text];
          recordRead(fieldPath);
          bind(item.name, fieldPath);
        }
      }
    }

    function visit(node: ts.Node): void {
      if (ts.isVariableDeclaration(node) && node.initializer && ts.isVariableDeclarationList(node.parent)
        && (node.parent.flags & ts.NodeFlags.Const)) {
        const path = sdkPath(node.initializer);
        if (path) bind(node.name, path);
      }
      if (ts.isCallExpression(node)) {
        const path = sdkPath(node.expression);
        if (path?.length === 3 && path[0] === 'ctx' && path[1] === 'tactics') tactics.add(path[2]!);
      }
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        const path = sdkPath(node);
        if (path) recordRead(path);
      }
      if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))
        && (node.name.text === 'tactic' || node.name.text === 'intent')
        && ts.isObjectLiteralExpression(node.parent) && node.parent.properties.some(prop =>
          ts.isPropertyAssignment(prop) && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))
          && prop.name.text === 'kind' && ts.isStringLiteralLike(prop.initializer) && prop.initializer.text === 'PROPOSE')) {
        recordIntent(node.initializer);
      }
      if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(node.operatorToken.kind)) {
        const { left, right } = node;
        const isTacticOrIntent = (expr: ts.Expression) =>
          ts.isPropertyAccessExpression(expr) && (expr.name.text === 'tactic' || expr.name.text === 'intent');
        if (isTacticOrIntent(left) && ts.isStringLiteralLike(right)) intents.add(right.text);
        if (isTacticOrIntent(right) && ts.isStringLiteralLike(left)) intents.add(left.text);
      }
      if (ts.isCaseClause(node) && ts.isStringLiteralLike(node.expression)) {
        const subject = node.parent.parent.expression;
        if (ts.isPropertyAccessExpression(subject) && (subject.name.text === 'tactic' || subject.name.text === 'intent')) {
          intents.add(node.expression.text);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }

  for (const [path, source] of Object.entries(files)) {
    if (/^(?:(?:teamfight|jungle|macro|comms|survival|base|index)|archetypes\/[^/]+)\.js$/.test(path)) {
      inspectModule(path, source);
    }
  }
  return { tactics, intents, playbook, rosterKit };
}

function formatCoordinationAuditLines(files: WorkspaceFiles): string[] {
  const coordination = inspectCoordination(files);
  const usedMethods = tacticsMethods.filter((name) => coordination.tactics.has(name));
  const missingIntents = coordinationIntents.filter((name) => !coordination.intents.has(name));
  const missingSwitches = coordinationSwitches.filter((name) => !coordination.playbook.has(name));
  return [
    usedMethods.length || coordination.rosterKit
      ? `- 通用模块协同能力读取：${[...usedMethods.map((name) => `ctx.tactics.${name}()`), ...(coordination.rosterKit ? ['init.roster[seat].kit'] : [])].join('、')}`
      : `- 通用模块中未检出战术查询或阵容能力读取。可调用 ctx.tactics 的 ${tacticsMethods.join('、')}，或读取 init.roster[seat].kit 与 visibleEnemies 控制/金身帧，实现不写死英雄名的原语级跨英雄协同（防空砸金身、接控制链、叠队友印记、满血冲阵先锋载荷投递、满血换血赋能、跨图关灯开灯/全球落大、踩灯笼）。`,
    missingIntents.length
      ? `- 通用模块中未检出以下 TeamBus tactic（PROPOSE.tactic）的直接提案或判断：${missingIntents.join('、')}。请结合实际局势发起或响应协同提案（配合 needTag 与同队 anchorSeat）。`
      : '- 通用模块中已检出四种协同 tactic 的直接提案或判断。',
    missingSwitches.length
      ? `- 通用模块中未检出以下 ctx.playbook 字段的直接读取：${missingSwitches.join('、')}。请在团战选靶/站位（teamfightStyle & priorityTargets）、打野史诗资源取舍（objectiveFocus）及一级开局部署（level1Plan）中真正消费赛前战术板指令。`
      : '- 通用模块中已检出团战风格、优先目标、目标侧重与一级部署字段的直接读取。',
  ];
}

function buildBo5SeatDebrief(params: {
  seatId: SeatId;
  bo5: number;
  seriesWinner: 'USA' | 'CHN';
  seriesScore: { usa: number; chn: number };
  files: WorkspaceFiles;
  games: readonly Bo5GameRecord[];
  matches: readonly MatchScrimTelemetry[];
  diagnostics: readonly MatchDiagnostics[];
  evalSeat: BatchScrimTelemetry['seats'][SeatId];
  externalFeedback: string;
  validationNotes?: readonly string[];
  history: Bo5HistoryState;
}): string {
  const { seatId, bo5, seriesWinner, seriesScore, files, games, matches, diagnostics, evalSeat, externalFeedback, history } =
    params;
  const role = roleOf(seatId);
  const squad: Side = sideOf(seatId);
  const squadName = squad === 'blue' ? 'USA' : 'CHN';
  const mySeriesWon = seriesWinner === squadName;
  const revisionTarget = bo5 < TARGET_BO5S ? 'BO5 #' + (bo5 + 1) : 'the final benchmark and strategy vault';
  const blueBase = RIFT_MAP_SPEC.bases.blue.fountain.center;
  const redBase = RIFT_MAP_SPEC.bases.red.fountain.center;
  const shopRadius = RIFT_MAP_SPEC.bases.blue.fountain.radius / 4; // 140
  const baronPit = RIFT_MAP_SPEC.pits.baron.center;
  const dragonPit = RIFT_MAP_SPEC.pits.dragon.center;

  const lines = [externalFeedback, '', ...(params.validationNotes ?? [])];
  if (games[0]?.matchId === 'worlds-s16-s1-rematch-bo5-26-game-1') {
    lines.push(gen25RepairDebrief(seatId));
  }
  const replayTime = (tick: number) =>
    `${Math.floor(tick / 1200)}:${String(Math.floor(tick / TICK_RATE_HZ) % 60).padStart(2, '0')} (tick ${tick})`;
  const replayNotes: string[] = [];
  for (const [i, game] of games.entries()) {
    const { nearHomeRecalls: home, peakTwoTickReturns: turns, stationaryHpLoss: still } = game.health.seats[seatId];
    const observations: string[] = [];
    if (home?.starts) observations.push(`${home.starts} recall starts within ${RIFT_MAP_SPEC.bases.blue.fountain.radius} of home, first at ${replayTime(home.firstTick)}`);
    if (turns && turns.count >= TICK_RATE_HZ) observations.push(`${turns.count} two-tick position reversals in 2s ending at ${replayTime(turns.endTick)}`);
    if (still && still.ticks >= 10 * TICK_RATE_HZ) observations.push(`stationary with no new cast for ${(still.ticks / TICK_RATE_HZ).toFixed(1)}s from ${replayTime(still.startTick)}, net HP loss ${still.hpLost}`);
    if (observations.length) replayNotes.push(`G${game.gameNumber} ${diagnostics[i]![seatId].championId} — ${observations.join(' | ')}`);
  }
  if (replayNotes.length) lines.push(
    '[YOUR 20 HZ REPLAY] Check whether these actions were intentional. Review competing movement orders and state transitions before changing your code.',
    ...replayNotes,
  );

  // 1. S16 engine rules exposed to the competing seat
  lines.push(
    `[S16 OVERHAULED RIFT & ${LOL_CATALOG.length}-HERO RULES BRIEF] ` +
      `Map (16000x16000): Blue Fountain=(${blueBase.x},${blueBase.y}), Red Fountain=(${redBase.x},${redBase.y}), ` +
      `shop & healing radius=${shopRadius} (fountain.radius / 4; outer ring ${shopRadius}..${RIFT_MAP_SPEC.bases.blue.fountain.radius} does NOT heal or allow shopping). ` +
      `Baron Pit=(${baronPit.x},${baronPit.y}), Dragon Pit=(${dragonPit.x},${dragonPit.y}). ` +
      `Turrets: range 800, defender call-for-help within 850 on positive champion HP damage (0-damage shielded hits & deferred settlements do not switch aggro; leaving 800 clears lock), nexus turrets 608 apart. Lane turret plates persist until broken and outer plate gold decays from 11:00 to 14:00. ` +
      `Minions: positive HP damage from AAs or unit-targeted spells calls defending minions within 550 of either champion and within 700 of attacker for 40 ticks; wave pursuit stays within 850 of lane and before first living enemy turret/inhibitor. ` +
      `Jungle & XP: Smite 600/900/1200 + Smite companion bonus hit (1/s) on damaging attacks/spells vs monsters; lane XP range 1400 (62% duo share). ` +
      `Observation & Shop API: In onMatchStart(init), init.roster[seatId] exposes championId,class,attackRange,damageType,resourceType and optional kit/keystone/junglePet for all 10 champions; ctx.sense.visibleEnemies[].attackRange/armor/magicResist/attackDamage/abilityPower ARE exposed; ctx.sense.enemyScoreboard exposes fog-compliant Tab snapshots (level,kills,deaths,assists,cs,lastKnownInventory,lastSeenTick); minions expose nextHitTicks/nextHitDamage; ctx.shop provides getItem,goldNeeded,buildPath,listItems(tier?),exclusiveGroups(id),canBuy(id,gold?) across ${LOL_S16_ITEM_IDS.length} S16 items & 11 exclusive groups (lifeline,spellblade,hydra,last_whisper,blight,immolate,tear,glory,starter,boots,potion). ` +
      `S16 Vision & Support Quest: self exposes trinket ('stealth_ward'|'oracle_lens'|'farsight_alteration'), sweeperTicksRemaining, supportQuestGold, supportWardCharges; swap trinket for 0g in fountain via shopOp:{op:'swap_trinket',trinket} (stealth_ward cap 3; oracle_lens sweeps 6s/750r revealing & disabling stealth wards; farsight_alteration Lv9 range 4000 permanent 1-hit blue ward). control_ward (75g, ITEM_ACTIVE) places a permanent 4-hit pink ward (cap 1, reveals & disables enemy stealth wards, 30g clear). world_atlas (400g bot support starter) shares 100% minion gold/poke bounty near allies and auto-upgrades at 400g/800g to runic_compass (3 sightstone wards) & bounty_of_worlds (4 sightstone wards, ITEM_ACTIVE, refilled in fountain). ` +
      `Only AAs clear wards: stealth/control/beacon take 3/4/1 hits. umbral_glaive (blackout) deals 3 hits per AA. ` +
      `health_potion heals 120 HP over 15s; refillable_potion heals 100 over 12s per charge (2 in fountain). At Lv9+, elixir_of_iron, elixir_of_sorcery and elixir_of_wrath cost 500g each and are drunk on purchase, even at six slots, for 180s. ` +
      `All 16 keystones are public in init.roster[seat].keystone. unsealed_spellbook permits a single-use action.spellbookSwap from 6:00 after 5s out of combat when ready. Jungle pets: scorchclaw burns/slows, gustwalker grants speed, mosstomper shields. ` +
      S16_PIT_RULES.join(' ') + ' ' +
      `ghost gives +24–48% MS for 10s (210s CD, +4s on takedown). Before 10:00 teleport targets allied structures only. At 10:00 allied wards, minions and summons unlock. Baron recall takes 4s/80 ticks, base recall 8s/160 ticks. ` +
      `action.levelUpSkill selects manual Q/W/E/R ranks; through tick 20 before the first skill cast it can choose the opening Q/W/E. ` +
      `CC & Active-Item Priority: ctx.self & ctx.allies expose stunnedTicks, silencedTicks, rootedTicks, stasisTicks, tauntedTicks (forces AA on source), blindedTicks (AAs miss), suppressedTicks (only qss_cleanse removes it), polymorphedTicks (silences/disarms/60% slow), airborneTicks. Silence blocks non-QSS/non-potion active items; hard CC blocks Zhonya/Flash/ordinary actives except qss_cleanse (clears suppression too) and summoner cleanse (no suppression/airborne). Per tick, action.cast executes BEFORE action.instantCast—put QSS/Cleanse in action.cast and Zhonya/Flash in action.instantCast for same-tick cleanse→survival combos, and always set targetUnitId:"<itemId>" on ITEM_ACTIVE when holding multiple actives. ` +
      `Core v9 invariants to preserve when editing: keep applySurvivalAndActives(ctx,action,order) in index.js/survival.js (so towerEscape/hold/recall never skip Zhonya/QSS/Barrier/Heal/Mikael), keep base.reset(init) in onMatchStart(init) (so shop.js keeps init.roster[seat].class for 166-hero item builds), restrict shop.js exclusive-group conflict checks to tier==='finished' (never block sheen->trinity_force/lich_bane upgrades), and keep guardCasts under-turret AOE active-item protection in tower-safety.js/lane-safety.js. ` +
      `From 10:00 objectiveBounties activate at a 3500g deficit and end below 1500g: turret/epic bonuses split 250/300g across the team. Death streaks reduce base kill gold 300/274/220/176/140/100. Kills reset the killer’s streak and surviving killers take red/blue buffs for at least 30s. ` +
      `Homeguard grants +45%/+85% MS for 7s leaving fountain out of combat; respawns follow LoL BRW+TIF curve. ` +
      `Stationary channels & persistent comms contracts: channeled ultimates/skills (e.g. Katarina/Karthus/Malzahar/MF/Xerath/Jhin/Vel'Koz/Caitlyn/Galio/Nunu/Fiddlesticks R, Aurelion Sol Q, Master Yi W) expose self.castLockTicksRemaining and are IMMEDIATELY interrupted by any move or cast order — preserve holdStationaryChannel(ctx) in index.js/survival.js and keep module.exports.threatens in teamfight.js (used by recall.js active-recall skillshot dodge & survival.js). Under S16 lolRules, LOCKED_CONTRACT persists until objective death or squad disengage (not auto-expiring at executeTick+36), so use hysteresis bands around pit/gank/retreat boundaries and drop pit contracts when defending own base. ` +
      `Coach playbook gives macro direction only — itemization, dynamic counter-building, recalls, vision swaps and active items belong to your own algorithm. ` +
      `Workspace: 512 KiB total (64 KiB/file), lol_baseline reference=${BASELINE_KIB} KiB across macro.js/base.js/shop.js/recall.js/jungle.js/teamfight.js/comms.js/lane-safety.js/tower-safety.js/survival.js/vision.js + archetypes/*.js + heroes/<slug>.js. ` +
      (SEED_CORE_RESET && bo5 === 1
        ? `[HYBRID CORE RESET — v9 BASELINE UPGRADE] Core modules were refreshed to the latest S16 lol_baseline (80-100 CS farming, 6-dragon Hextech/Chemtech ecology, P0->P3 CC/active-item controller, 166-hero itemization) while preserving your 15 legacy heroes/*.js specialists—audit your existing heroes/*.js so they harmonize with applySurvivalAndActives and new S16 mechanics. `
        : '') +
      `Selection rule: Revisions that pass syntax/quota/multi-hero smoke advance directly to ${revisionTarget}.`,
  );

  // 2. BO5 Result & Complete Fearless Draft BP + Game-by-Game Table
  lines.push(
    `\n[FEARLESS DRAFT BO5 #${bo5} / ${TARGET_BO5S} RESULT] ` +
      `USA ${seriesScore.usa} - ${seriesScore.chn} CHN (${seriesWinner} WINS BO5) | ` +
      `Your Squad: ${squadName} (${mySeriesWon ? 'SERIES WIN' : 'SERIES LOSS'}) | ` +
      `Campaign Cumulative BO5s before this series: USA ${history.bo5s.filter(b => b.bo5 < bo5 && b.winner === 'USA').length} - ${history.bo5s.filter(b => b.bo5 < bo5 && b.winner === 'CHN').length} CHN.`,
  );
  lines.push('[BO5 FULL BP (BANS / PICKS / PLAYBOOKS) & GAME SCOREBOARDS]');
  for (let i = 0; i < games.length; i++) {
    lines.push(formatBpGameLine(games[i]!, diagnostics[i]!, matches[i]!));
  }

  // 3. Seat-Specific BO5 Matchups, Performance & Objective S16 Health Telemetry
  const seatResults = diagnostics.map((d) => d[seatId]);
  const n = Math.max(1, seatResults.length);
  let totK = 0,
    totD = 0,
    totA = 0,
    totDmg = 0,
    totCs = 0,
    totJglCs = 0,
    totVis = 0,
    totOppVis = 0,
    oppCs10Sum = 0,
    oppCs10Count = 0,
    totFaults = 0,
    totRingStalls = 0,
    maxRingSec = 0,
    totDoorBounces = 0,
    totRecalls14 = 0,
    totUncovTurretSec = 0,
    totInTurretSec = 0,
    totTurretDeaths = 0,
    totUnusedActives = 0,
    totShopRejects = 0,
    totPitOverpullSec = 0,
    totStructureCasts20m = 0,
    endWindowGames = 0,
    totEndWindowSec = 0,
    totEndWindowInBaseSec = 0;
  const xpSamples: number[] = [];
  const campSamples: number[] = [];
  const enemyBase20Samples: number[] = [];
  const latePassiveSamples: number[] = [];
  const mixSamples: Array<SeatGameHealth['laneIntentMix2to10m']> = [];
  const deadGoldPeaks: number[] = [];
  const unusedActiveBag = new Set<string>();
  const combatActivesAgg: Record<string, number> = {};
  const rejectSamples: string[] = [];

  lines.push(`\n[YOUR SEAT ${seatId} (${FAMILIES[familyForSeat(seatId)].displayName}, ${role}) — GAME-BY-GAME MATCHUPS & S16 TELEMETRY]`);
  for (let i = 0; i < games.length; i++) {
    const g = games[i]!;
    const r = seatResults[i]!;
    const rawSeat = matches[i]!.seats[r.physicalSeat];
    const h = g.health.seats[seatId];
    const dmg = rawSeat.damageDealt ?? 0;
    const jglCs = rawSeat.jungleCs ?? 0;
    const vis = rawSeat.visionScore ?? 0;
    const earned = rawSeat.earned ?? 0;
    totK += r.kills;
    totD += r.deaths;
    totA += r.assists;
    totDmg += dmg;
    totCs += r.finalCs;
    totJglCs += jglCs;
    totVis += vis;
    totOppVis += r.opponentVisionScore;
    if (r.opponentCsAt10Min !== null) {
      oppCs10Sum += r.opponentCsAt10Min;
      oppCs10Count++;
    }
    totFaults += rawSeat.faults.length;
    totRingStalls += h.fountainRingStalls15s;
    maxRingSec = Math.max(maxRingSec, h.maxFountainRingSec);
    totDoorBounces += h.fountainDoorBounces ?? 0;
    totRecalls14 += h.recallsBefore14m;
    totUncovTurretSec += h.uncoveredTurretSec;
    totInTurretSec += h.inEnemyTurretSec;
    totTurretDeaths += h.directTurretDeaths;
    totUnusedActives += r.unusedActiveItemCount;
    totShopRejects += r.rejectedShopOps.length;
    if (r.deaths > 0 && r.peakUnspentGoldOnDeath > 0) deadGoldPeaks.push(r.peakUnspentGoldOnDeath);
    for (const id of r.unusedActiveItems) unusedActiveBag.add(id);
    for (const [id, cnt] of Object.entries(r.combatActiveItemCasts ?? {})) {
      combatActivesAgg[id] = (combatActivesAgg[id] ?? 0) + (cnt ?? 0);
    }
    for (const rej of r.rejectedShopOps) {
      if (rejectSamples.length < 6) rejectSamples.push(`${rej.itemId}:${rej.reason}`);
    }
    if (h.laneXpAttendPct !== null) xpSamples.push(h.laneXpAttendPct);
    if (h.earlyCampContactPct !== null) campSamples.push(h.earlyCampContactPct);
    if (h.enemyBasePct20m != null) enemyBase20Samples.push(h.enemyBasePct20m);
    if (h.latePassiveLanePct != null) latePassiveSamples.push(h.latePassiveLanePct);
    totPitOverpullSec += h.pitOverpullWhileBaseThreatSec ?? 0;
    totStructureCasts20m += h.structureCastsAfter20m ?? 0;
    if (h.endWindowSec !== undefined && h.endWindowInBaseSec !== undefined) {
      endWindowGames++;
      totEndWindowSec += h.endWindowSec;
      totEndWindowInBaseSec += h.endWindowInBaseSec;
    }
    if (h.laneIntentMix2to10m && h.laneIntentMix2to10m.samples > 0) mixSamples.push(h.laneIntentMix2to10m);

    const extraHealth =
      role === 'jungle'
        ? `campContact0-10m=${h.earlyCampContactPct ?? 'n/a'}%`
        : `laneXpAttend2-14m=${h.laneXpAttendPct ?? 'n/a'}%`;
    const mixText = h.laneIntentMix2to10m && h.laneIntentMix2to10m.samples > 0
      ? `, 2-10mMix(farm=${h.laneIntentMix2to10m.farmPct}%/wait=${h.laneIntentMix2to10m.waitPct}%/trade=${h.laneIntentMix2to10m.tradePct}%/retreat=${h.laneIntentMix2to10m.retreatPct}%)`
      : '';
    const assignment = g.draft.assignments[r.physicalSeat];
    const keystone = r.keystone ?? assignment.keystone;
    const junglePet = r.junglePet ?? assignment.junglePet;
    const activeUsedEntries = Object.entries(r.combatActiveItemCasts ?? {}).filter(([, c]) => (c ?? 0) > 0);
    const econExtras = [
      keystone && `Keystone=${keystone}`,
      role === 'jungle' && junglePet && `Pet=${junglePet}`,
      r.itemsBuilt.length || r.opponentItemsBuilt.length
        ? `Items=[${r.itemsBuilt.join(',')}] vs Opp=[${r.opponentItemsBuilt.join(',')}]`
        : '',
      activeUsedEntries.length > 0 ? `ActivesUsed=[${activeUsedEntries.map(([id, c]) => `${id}:${c}`).join(',')}]` : '',
      r.deaths > 0 && r.peakUnspentGoldOnDeath > 0 ? `DeadGold=${r.avgUnspentGoldOnDeath}g(peak ${r.peakUnspentGoldOnDeath}g)` : '',
      r.unusedActiveItemCount > 0 ? `UnusedActives=${r.unusedActiveItemCount}(${r.unusedActiveItems.join(',')})` : '',
      r.rejectedShopOps.length > 0 ? `ShopRejects=${r.rejectedShopOps.length}(${r.rejectedShopOps.slice(0, 3).map((x) => `${x.itemId}:${x.reason}`).join(',')})` : '',
    ].filter(Boolean).join(' | ');
    lines.push(
      `  G${g.gameNumber} (${sideOf(r.physicalSeat)}) ${r.championId} vs ${r.opponentChampionId}: ${r.won ? 'W' : 'L'} ${r.durationMinutes.toFixed(1)}m | ` +
        `KDA ${r.kills}/${r.deaths}/${r.assists} | Dmg=${dmg} | CS@10=${r.csAt10Min ?? 'n/a'}(opp=${r.opponentCsAt10Min ?? 'n/a'}) FinalCS=${r.finalCs} JglCS=${jglCs} Vis=${vis}(opp=${r.opponentVisionScore}) | ` +
        `Lv${r.finalLevel} Gold=${earned}g | CastsAtHero=${r.castsTargetingEnemyHeroes} Contracts=${r.contractsLocked} Faults=${rawSeat.faults.length} | ` +
        (econExtras ? `${econExtras} | ` : '') +
        `Health: ringStalls15s=${h.fountainRingStalls15s}(max=${h.maxFountainRingSec}s, doorBounces=${h.fountainDoorBounces ?? 0}), recalls0-14m=${h.recallsBefore14m}, ${extraHealth}, ` +
        `uncovTurret=${h.uncoveredTurretSec}s (inTurret=${h.inEnemyTurretSec}s, turretDeaths=${h.directTurretDeaths})${mixText}`,
    );
  }

  const closingLines = games.flatMap((g) => {
    const timeline = g.health.vodClip?.closingTimeline;
    return timeline?.length ? [`  G${g.gameNumber}: ${timeline.join(' | ')}`] : [];
  });
  if (closingLines.length) lines.push(`[CLOSING TIMELINE BY GAME (FACTUAL)]`, ...closingLines);

  const avgCs10 =
    evalSeat.csAt10Min.samples > 0 ? Number((evalSeat.csAt10Min.total / evalSeat.csAt10Min.samples).toFixed(1)) : 0;
  const kda = Number(((totK + totA) / Math.max(1, totD)).toFixed(2));
  const avgXpAttend =
    xpSamples.length > 0 ? Number((xpSamples.reduce((a, b) => a + b, 0) / xpSamples.length).toFixed(1)) : null;
  const avgCampContact =
    campSamples.length > 0 ? Number((campSamples.reduce((a, b) => a + b, 0) / campSamples.length).toFixed(1)) : null;
  const missedTop = Object.entries(evalSeat.missedCs)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');

  const aggActivesList = Object.entries(combatActivesAgg)
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([id, c]) => `${id}:${c}`);
  const itemSummaryExtras = [
    aggActivesList.length ? `combatActivesUsed=[${aggActivesList.join(',')}]` : '',
    deadGoldPeaks.length ? `peakUnspentGoldOnDeath=${Math.max(...deadGoldPeaks)}g` : '',
    totUnusedActives > 0 ? `unusedActives=${totUnusedActives}(${[...unusedActiveBag].slice(0, 5).join(',')})` : '',
    totShopRejects > 0 ? `shopRejects=${totShopRejects}(${rejectSamples.join(', ')})` : '',
  ].filter(Boolean).join(' | ');
  const avgVis = Number((totVis / n).toFixed(1));
  const avgOppVis = Number((totOppVis / n).toFixed(1));
  const avgOppCs10 = oppCs10Count > 0 ? Number((oppCs10Sum / oppCs10Count).toFixed(1)) : 0;
  lines.push(
    `\n[BO5 #${bo5} AGGREGATED SUMMARY] ${evalSeat.wins}W-${evalSeat.losses}L | ` +
      `K/D/A=${totK}/${totD}/${totA} (KDA ${kda}, avgD ${(totD / n).toFixed(1)}) | ` +
      `avgDmg=${Math.round(totDmg / n)}, CS@10=${avgCs10} (opp=${avgOppCs10}), avgFinalCS=${(totCs / n).toFixed(1)}, avgJglCS=${(totJglCs / n).toFixed(1)}, avgVis=${avgVis} (opp=${avgOppVis}) | ` +
      `Faults=${totFaults} | MissedCS: ${missedTop || 'none'}` +
      (itemSummaryExtras ? ` | ItemTelemetry: ${itemSummaryExtras}` : ''),
  );
  lines.push(formatCombatFeedback(seatResults));
  // Role-aware Farming/CS & Vision/Support Coach Diagnostics (factual, non-prescriptive)
  if (role === 'top' || role === 'mid' || role === 'bot') {
    const csDelta = Number((avgCs10 - avgOppCs10).toFixed(1));
    const m = evalSeat.missedCs;
    const csHints: string[] = [];
    if (m.mistimedAttack >= n * 8) {
      csHints.push(`mistimedAttack=${m.mistimedAttack} (${(m.mistimedAttack / n).toFixed(1)}/g): S16 ranged/siege bolts fly at 33/60 u/tick — use minion.nextHitTicks + minion.nextHitDamage + ctx.math.estimateDamage('AA',m.id) and weave low-cost spells when AA is on cooldown`);
    }
    if (m.outOfRange >= n * 60 || m.deadOrRecalled >= n * 15) {
      csHints.push(`outOfRange=${m.outOfRange}, deadOrRecalled=${m.deadOrRecalled}: audit lane-safety spacing & recall timing so you crash the wave before recalling instead of leaking waves`);
    }
    if (m.tower >= n * 5) {
      csHints.push(`tower=${m.tower}: prep minions under turret so tower shots do not steal last hits`);
    }
    if (csHints.length === 0 && avgCs10 < 70) {
      csHints.push(`CS@10=${avgCs10} still has room toward 80-100 S16 lane pace (70+ in heavy-trade lanes) — tighten wave presence, nextHitTicks last-hit timing, and dynamic 1-3-1/4-1/5-man side-wave conversion`);
    }
    lines.push(
      `[COACH FARMING & CS DIAGNOSTIC] ${role.toUpperCase()} CS@10=${avgCs10} vs lane opp ${avgOppCs10} (${csDelta >= 0 ? '+' : ''}${csDelta}) | ` +
        (csHints.length ? csHints.join(' ; ') : 'Solid lane CS tempo; keep converting wave priority into plates and roams.') +
        ' Lane potions can extend a wave visit; a Lv9+ elixir trades 500g for a three-minute combat window.',
    );
  } else if (role === 'jungle') {
    lines.push(
      `[COACH FARMING & CS DIAGNOSTIC] JUNGLE CS@10=${avgCs10} (opp=${avgOppCs10}), avgJglCS=${(totJglCs / n).toFixed(1)} — balance full-camp sequence tempo, Scuttle river vision, and gank/objective windows. Plan around three individually contestable voidgrubs at 8:00, Herald at 15:00 and Baron at 20:00 alongside early dragon and lane visits.`,
    );
  } else {
    lines.push(
      `[COACH SUPPORT ECONOMY DIAGNOSTIC] SUPPORT yields lane CS to bot carry (CS@10=${avgCs10}); scale gold via world_atlas quest charges near allies (poke champions/turrets or execute low-HP cannon/melee minions for 100% shared gold) -> auto-upgrades at 400g (runic_compass, 3 sightstone wards) & 800g (bounty_of_worlds, 4 sightstone wards). Set river vision before the single 8:00 grub wave, then reassess for the 15:00 Herald and 20:00 Baron.`,
    );
  }
  const visDelta = Number((avgVis - avgOppVis).toFixed(1));
  const visAdvice =
    role === 'support'
      ? `Support vision priority: place river/dragon/baron/bot-brush wards via runic_compass/bounty_of_worlds ITEM_ACTIVE (refilled in fountain), swap trinket to oracle_lens (0g in fountain) once upgraded to sweep & disable enemy wards, and buy 75g control_ward for Dragon/Baron pit denial.`
      : role === 'jungle'
        ? `Jungle vision priority: ward river entrances/enemy camps, contest Scuttle for 90s river shrines, and consider oracle_lens sweeper (0g in fountain) + 75g control_ward before ganks and Dragon/Baron setups.`
        : `Laner vision priority: spend wardCharges in river/flank brush to prevent ganks (unwarded Dragon/Baron pits report hp=null); consider 75g control_ward for objective control or Lv9 farsight_alteration (4000-range blue ward) to scout safely without facechecking.`;
  lines.push(
    `[COACH VISION & MAP CONTROL DIAGNOSTIC] avgVisionScore=${avgVis} vs opp=${avgOppVis} (${visDelta >= 0 ? '+' : ''}${visDelta}) — ${visAdvice}`,
  );
  const avgMix =
    mixSamples.length > 0
      ? ` | avg2-10mIntentMix(farm=${Math.round(mixSamples.reduce((s, x) => s + x.farmPct, 0) / mixSamples.length)}%/wait=${Math.round(mixSamples.reduce((s, x) => s + x.waitPct, 0) / mixSamples.length)}%/trade=${Math.round(mixSamples.reduce((s, x) => s + x.tradePct, 0) / mixSamples.length)}%/retreat=${Math.round(mixSamples.reduce((s, x) => s + x.retreatPct, 0) / mixSamples.length)}%)`
      : '';
  lines.push(
    `[OBJECTIVE S16 HEALTH TELEMETRY (FACTUAL)] ` +
      `fountainRingStalls>=15s=${totRingStalls} (max=${maxRingSec}s, doorBounces=${totDoorBounces}) | avgRecalls0-14m=${(totRecalls14 / n).toFixed(1)} | ` +
      (role === 'jungle'
        ? `avgEarlyCampContact0-10m=${avgCampContact ?? 'n/a'}%`
        : `avgLaneXpAttend2-14m=${avgXpAttend ?? 'n/a'}%`) +
      ` | avgUncoveredTurretExposure=${(totUncovTurretSec / n).toFixed(1)}s/game (totalInTurret=${(totInTurretSec / n).toFixed(1)}s/game, directTurretDeaths=${totTurretDeaths})${avgMix}`,
  );
  const avgEnemyBase20 =
    enemyBase20Samples.length > 0
      ? Number((enemyBase20Samples.reduce((a, b) => a + b, 0) / enemyBase20Samples.length).toFixed(1))
      : null;
  const avgLatePassive =
    latePassiveSamples.length > 0
      ? Number((latePassiveSamples.reduce((a, b) => a + b, 0) / latePassiveSamples.length).toFixed(1))
      : null;
  lines.push(
    `[MACRO CONVERSION & BASE-DEFENSE TELEMETRY (FACTUAL)] ` +
      `avgEnemyBasePresenceAfter20m=${avgEnemyBase20 ?? 'n/a'}% | avgStructureCastsAfter20m=${(totStructureCasts20m / n).toFixed(1)}/g | ` +
      `avgPitOverpullWhileBaseThreat=${(totPitOverpullSec / n).toFixed(1)}s/g | avgLatePassiveWaitAfter14m=${avgLatePassive ?? 'n/a'}% | ` +
      `endWindowsAfter20m(enemy has 2+ more champions dead)=${endWindowGames ? (totEndWindowSec / endWindowGames).toFixed(0) + 's/g' : 'n/a'}, ` +
      `yourTimeInsideEnemyHighlandDuringThem=${totEndWindowSec > 0 ? Math.round((totEndWindowInBaseSec / totEndWindowSec) * 100) + '%' : 'n/a'}`,
  );
  if (files['closing.js'] !== undefined) {
    lines.push(
      `[ENDGAME MODULE closing.js] Installed once by the platform before BO5 #26 in all ten seats, identical on both teams. ` +
        `It uses numbers advantages to escort and clear waves, damage reachable lane towers or finish exposed base structures before respawns. ` +
        `outside those windows your own code decides everything, and it never overrides a cast you aim at an enemy champion. ` +
        `It is your code now: tune its thresholds, rewrite it, or remove the hook at the end of index.js. The platform will never re-sync it.`,
    );
  }

  // 4. Runtime faults and matchup losses
  lines.push('[RUNTIME DIAGNOSTICS] Let unexpected exceptions reach the sandbox. Catching them and returning {} hides the source of lost actions from your next review.');
  if (totFaults > 0) {
    const samples = seatResults
      .flatMap((r, i) => matches[i]!.seats[r.physicalSeat].faults)
      .slice(0, 3)
      .map((f) => `[tick ${f.tick} ${f.kind}] ${(f.stack || f.kind).replace(/\s+/g, ' ').slice(0, 140)}`);
    lines.push(`[P0 RUNTIME FAULTS] Fix these crashes first so you stop losing ticks: ${samples.join(' | ')}`);
  }

  // Cross-BO5 bans targeted at champions played by this seat + enemy champs that beat this seat
  const myLossesVs = seatResults
    .filter((r) => !r.won)
    .map((r) => `${r.championId} lost vs ${r.opponentChampionId} (${r.kills}/${r.deaths}/${r.assists})`);
  if (myLossesVs.length > 0) {
    lines.push(`[BO5 MATCHUP LOSSES TO ADAPT TO] ${myLossesVs.join('; ')}`);
  }

  // 5. Structural hygiene without prescribing gameplay micromanagement
  const minified = minifiedFileWarnings(files);
  if (minified.length > 0) {
    lines.push(
      `[CODE READABILITY ALERT] Single-line minified files detected: ${minified.slice(0, 4).join(', ')}. Keep edits multi-line readable (<=120 chars/line) so future patches apply cleanly.`,
    );
  }
  lines.push(
    `[STATIC AUDIT — COACH PLAYBOOK & PRIMITIVE SYNERGY ENGINE WIRING]`,
    ...formatCoordinationAuditLines(files),
  );
  lines.push(
    `[EVOLUTION DIRECTIVE] Analyze the Fearless Draft BP matchups, your BO5 record, and objective S16 telemetry above, then evolve YOUR OWN distinctive algorithm (macro.js, base.js, shop.js, recall.js, teamfight.js, jungle.js, comms.js, lane-safety.js, tower-safety.js, survival.js, vision.js, archetypes/*.js, or heroes/<slug>.js) for ${revisionTarget}. Prefer surgical {path,patches:[{search,replace}]} edits for lean files, and use a clean full-file {path,source} consolidation whenever any core module exceeds 48 KiB so old conflicting patches are deleted rather than stacked.`,
  );

  return lines.join('\n');
}

type RoundResults = Pick<Bo5SimBundle, 'bo5' | 'seriesWinner' | 'seriesScore' | 'games' | 'matches' | 'diagnostics' | 'evaluation'>;

async function buildSeatVodSummaries(
  engine: ScrimCampaignEngine, record: ScrimGenerationRecord, files: Readonly<Record<SeatId, WorkspaceFiles>>,
  round: RoundResults, history: Bo5HistoryState,
) {
  const gen = record.generation;
  const benchmarks = benchmarkPair(readBenchmarks(), CAMPAIGN_ID, gen);
  if (gen === 0 && !benchmarks.latest) benchmarks.latest = await cmdBenchmark(0);
  const parent = gen > 0 ? await engine.files(CAMPAIGN_ID, gen - 1) : undefined;
  const validationLog = validationHistory();
  const windows = bySeat<string[]>(() => []);
  for (const [i, report] of round.matches.entries()) {
    const path = join(bo5CkptDir(round.bo5),'game-'+(i+1)+'-orders.json');
    if (!existsSync(path)) continue;
    const meta = await readJson<SavedOrders>(path);
    if (!meta.byPhysicalSeat || meta.matchId !== report.matchId) continue;
    for (const seat of SEAT_IDS) {
      const { phys } = ownOrderIndex(meta,report,seat);
      const suspects = meta.byPhysicalSeat[phys];
      if (suspects.length) windows[seat].push('G'+(i+1)+' check possible control conflicts (review only; sample = frame/x/y/hp/intent/destination/cast): '+JSON.stringify(suspects));
    }
  }
  return bySeat(seatId => buildBo5SeatDebrief({
    ...round, seatId, history, files: files[seatId], evalSeat: round.evaluation.seats[seatId],
    validationNotes: [
      ...pastValidationNotes(validationLog, seatId, round.bo5),
      ...seatReviewNotes(seatId, round.bo5, record.seats[seatId].version),
      ...windows[seatId],
    ],
    externalFeedback: formatBenchmarkFeedback({
      seatId, sourceGen: gen, benchmarks, changedFiles: record.seats[seatId].changedFiles,
      workspaceBytes: workspaceBytes(files[seatId]), previousBytes: parent && workspaceBytes(parent[seatId]),
      bloatWarnings: coreBloatWarnings(files[seatId]),
      currentSeries: round.evaluation.seats[seatId], previousSeries: record.evaluation?.seats[seatId],
    }),
  }));
}

type CoachDebriefs = Record<Side, PostBo5CoachDebrief>;
type CoachReviews = Record<SeatId, SeatCodeReview>;

function composeSeatDebrief(seat: SeatId, vod: string, debriefs?: CoachDebriefs, reviews?: CoachReviews, room?: ReviewRoomResult[Side]) {
  return [
    formatReviewForSeat(room, seat),
    debriefs && formatCoachDebriefForSeat(debriefs[sideOf(seat)], seat),
    formatCodeReviewForSeat(reviews?.[seat]),
    vod,
  ].filter(Boolean).join('\n\n');
}

// Rebuild from the round's source snapshot and archived coach outputs. Resuming or refreshing
// evidence never repeats a paid call and never appends an old review to a new one.
async function loadRoundFeedback(bundle: Bo5SimBundle, engine: ScrimCampaignEngine, sourceRecord?: ScrimGenerationRecord) {
  const seriesDir = join(CAMPAIGN_ROOT, 'series', `bo5-${String(bundle.bo5).padStart(2, '0')}`);
  const debriefPath = join(seriesDir, 'coach-debrief.json');
  const reviewPath = join(seriesDir, 'coach-code-reviews.json');
  const postPath = join(seriesDir, 'review-room-post-bo5.json');
  const quickPath = join(seriesDir, `review-room-game-${bundle.games.length - 1}.json`);
  const record = sourceRecord ?? await engine.generation(CAMPAIGN_ID, bundle.bo5 - 1);
  const [vod, debriefs, reviews, post, quick] = await Promise.all([
    buildSeatVodSummaries(engine, record, bySeat(s => bundle.seatInputs[s].files), bundle, readBo5History()),
    existsSync(debriefPath) ? readJson<CoachDebriefs>(debriefPath) : undefined,
    existsSync(reviewPath) ? readJson<CoachReviews>(reviewPath) : undefined,
    existsSync(postPath) ? readJson<ReviewRoomResult>(postPath) : undefined,
    existsSync(quickPath) ? readJson<ReviewRoomResult>(quickPath) : undefined,
  ]);
  const rooms = { blue: post?.blue ?? quick?.blue, red: post?.red ?? quick?.red };
  return { vod, debriefs, reviews, rooms };
}

function refreshSeatInputs(bundle: Bo5SimBundle, { vod, debriefs, reviews, rooms }: Awaited<ReturnType<typeof loadRoundFeedback>>) {
  for (const s of SEAT_IDS) bundle.seatInputs[s].coachDebrief = composeSeatDebrief(s, vod[s], debriefs, reviews, rooms[sideOf(s)]);
}

// Keep the evaluation and persisted bundle bound to the exact files that played.
// This single handoff happens before the models edit their next workspaces.
function collectSeatAnomalyWindows(bundle: Bo5SimBundle, seat: SeatId): Array<{ gameNum: number; phys: SeatId; window: ActionWindow }> {
  const found: Array<{ gameNum: number; phys: SeatId; window: ActionWindow }> = [];
  for (let gameNum = 1; gameNum <= bundle.matches.length; gameNum++) {
    const report = bundle.matches[gameNum - 1];
    const metaPath = join(bo5CkptDir(bundle.bo5), 'game-' + gameNum + '-orders.json');
    if (!report || !existsSync(metaPath)) continue;
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as SavedOrders;
      const { phys } = ownOrderIndex(meta, report, seat);
      for (const window of meta.byPhysicalSeat?.[phys] ?? []) {
        found.push({ gameNum, phys, window });
      }
    } catch {
      // Ignore missing or unindexed legacy order files.
    }
  }
  found.sort((a, b) => (b.window.turns * 20 + b.window.hpLost) - (a.window.turns * 20 + a.window.hpLost));
  return found;
}

function editingInput(bundle: Bo5SimBundle, seat: SeatId): EvolutionInput {
  const input = bundle.seatInputs[seat];
  if (bundle.bo5 >= 29) {
    const detected = collectSeatAnomalyWindows(bundle, seat).map(w => w.window).slice(0, 3);
    const xray = detected.length ? buildSeatControlXRay({ files: input.files, windows: detected }) : '';
    const hunterPath = join(bo5CkptDir(bundle.bo5), `usa-bug-hunter-${seat}.md`);
    const hunterNote = existsSync(hunterPath) ? readFileSync(hunterPath, 'utf8').trim() : '';
    const merged = [input.coachDebrief, xray, hunterNote].filter(Boolean).join('\n\n');
    return merged !== (input.coachDebrief ?? '') ? { ...input, coachDebrief: merged } : input;
  }
  if (bundle.seriesId === 'worlds-s16-s1-bo5-28') return {
    ...input,
    files: repairPost28Orders(input.files, LOL_BASELINE_FILES),
    coachDebrief: [
      'Your editing copy includes shared fixes from this series. In base.js a selected ordinary camp can retain its existing approach while you are closing the distance. In recall.js and teamfight.js the shared wait can release a blocked wave step after damage when a safe retreat exists. The standard flank no longer restarts the same interrupted route each time an ally crosses its radius. Verify your own overrides against your final action and actual progress.',
      input.files['lane-safety.js']?.includes('const settled=holdWave') ? 'The shared spacing branch can settle beside an occupied support position if already safe. Check movement while exposed or cut off separately.' : '',
      'The SDK now exposes recastReadyAt for Ahri R, Gwen W/R, Milio W, the Ornn R ram and pending recast windups. Shared checks handle visible Gwen mist from outside and prevent use of escape spells while in stasis. Check your own hero mechanics, last hits, defense, team calls and objective conversions against the scored replay. Decide your own tactics.',
      input.coachDebrief,
    ].filter(Boolean).join('\n'),
  };
  if (bundle.seriesId === 'worlds-s16-s1-bo5-27') return {
    ...input,
    files: repairPost27Orders(input.files, LOL_BASELINE_FILES),
    coachDebrief: [
      'In your editing copy, teamfight.js now releases a stationary flank override when your HP falls there. This lets your normal decisions run during the route refresh period. Review your own movement, attack and retreat branches when the target or route changes.',
      'The shared base.js now remembers an objective or Baron synchronization step interrupted by a defender. It checks the crossing point and your recent sightings before reattempting that approach. For a distant wave, lane-safety.js also checks the first path segment before handing a low-health laner back to the push. Verify your own objective calls, spacing and re-entry conditions.',
      'The scored version used a nearby-enemy list to check threats at the wave. In your editing copy, the shared low-health check in base.js now measures defense of the selected minion against living enemies in your existing visible snapshot. Check your own farm, retreat and movement overrides against the final action.',
      'This match used shared helpers updated after your last submission. They check grounding or roots before new mobility casts, Flash, teleport and recall, skip potions during hard control while preserving potion use under silence, and prevent wave clear from overwriting a selected structure attack. If an ally occupies the attack spot just outside your range, closing.js continues toward the same structure so you can slide around the ally. Verify your own overrides and alternate spell stages against your replay. You retain control of tactics.',
      input.files['vision.js']?.includes('if (approachWard)') ? 'Your shared vision helper now checks control-ward reservation and the stealth ward limit before walking toward a ward site. Verify this ordering in your own changes.' : '',
      'After stepping out of range of a visible, temporarily transformed melee opponent, the shared movement helper checks whether a path would immediately undo that dodge. Confirm your casts, escape routes and re-entry after the transformation ends.',
      input.coachDebrief,
    ].join('\n'),
  };
  if (bundle.seriesId !== 'worlds-s16-s1-rematch-bo5-26') return input;
  return {
    ...input,
    files: postRematchMovement(input.files, LOL_BASELINE_FILES),
    coachDebrief: [
      'Replays describe your previous code. Your editing copy includes shared fixes. In lane-safety.js, retreat points account for a tower covering your position. In teamfight.js and index.js, escaping a persistent field avoids immediate re-entry and retries a guarded retreat if the radial dodge was blocked by a tower. In teamfight.js, moving toward a pit entrance no longer cancels its own approach when two allies remain near the start. In macro.js, a third minion entering detection range across the river no longer hands the wave back to a distant ally. In base.js, a carry approaching a selected ordinary camp can cross the siege boundary without turning back to a farther wave. Check these changes against your own logic. Your tactics remain your own.',
      'In lane-safety.js, melee wave approaches use the same safety boundary as disengagement when avoiding a trade. A fallback push cannot immediately undo that retreat. Check last hits and normal trades independently.',
      ...(seat[1] === '5' ? ['In lane-safety.js a safe support holding the wave no longer mirrors tiny steps at the spacing boundary. Verify retreat when exposed.'] : []),
      input.coachDebrief,
    ].join('\n\n'),
  };
}

function writeB1Debrief(dir: string, input: EvolutionInput, bo5: number, publishedWorkspace?: string): void {
  const { files, coachDebrief: debrief } = input;
  const wsDir = publishedWorkspace ?? join(dir, 'b1-workspace');
  if (!publishedWorkspace) {
    rmSync(wsDir, { recursive: true, force: true });
    mkdirSync(wsDir, { recursive: true });
  }
  const fileIndex: string[] = [];
  for (const [rel, src] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    if (!publishedWorkspace) {
      const abs = join(wsDir, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, src, 'utf8');
    }
    fileIndex.push(`- \`${rel}\` (${Buffer.byteLength(src, 'utf8')} bytes, ${src.split('\n').length} lines)`);
  }
  writeFileSync(join(dir, 'b1-prompt.txt'), buildEvolutionPrompt(input, { pruneHeroFiles: true }), 'utf8');
  const totalBytes = workspaceBytes(files);
  const briefDoc = [
    `# B1 Gemini (AGY Subagent) — BO5 #${bo5} Evolution Brief`,
    '',
    `- Workspace Directory (read-only snapshot for exact patch verification): \`${wsDir}\``,
    `- Total Workspace Size: \`${totalBytes} / ${WORKSPACE_LIMIT_BYTES} bytes\` (\`${(totalBytes / 1024).toFixed(1)} KiB\`)`,
    `- Canonical Full Prompt (JSON payload with lolChampions & sdkSummary): \`${join(dir, 'b1-prompt.txt')}\``,
    '',
    '## Output Contract (STRICT)',
    'Dual-notes rule: `team_notes.md` (if present) is READ-ONLY coach/team agreements (edits to it are ignored); `notes.md` is YOUR private cross-game/cross-BO5 notebook and you are encouraged to update it.',
    'Write ONLY raw valid JSON (no markdown fences) to the requested `b1-reply.json` path with schema:',
    '```json',
    '{',
    '  "edits": [',
    '    { "path": "base.js", "patches": [{ "search": "EXACT unique substring", "replace": "replacement" }] },',
    '    { "path": "heroes/example.js", "source": "module.exports = ...;" }',
    '  ],',
    '  "summary": "简短中文第一人称赛后复盘（含至少一个真实数据指标和本次代码改动）",',
    '  "expression": "normal | think | smug | shock | angry | cry"',
    '}',
    '```',
    '',
    '## Current B1 Workspace Files',
    ...fileIndex,
    '',
    '## BO5 Debrief & Telemetry',
    debrief,
  ].join('\n');
  writeFileSync(join(dir, 'b1-debrief.md'), briefDoc, 'utf8');
}

// ---------- Core Subcommands ----------

function readSeedSeatProvenance(seat: SeatId): { expression: Expression; summary: string } | undefined {
  const family = familyForSeat(seat);
  const logPath = join(SEED_VAULT_DIR, `${seat}-${family}`, 'evolution-log.json');
  if (!existsSync(logPath)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(logPath, 'utf8')) as {
      latestGeneration?: number;
      bestGeneration?: number;
      history?: Array<{ generation?: number; expression?: string; summary?: string }>;
    };
    const targetGen = SEED_MODE === 'latest' ? parsed.latestGeneration : parsed.bestGeneration;
    const entry = parsed.history?.find((h) => h.generation === targetGen) ?? parsed.history?.at(-1);
    if (!entry) return undefined;
    const expr = ExpressionSchema.safeParse(entry.expression);
    const summary = typeof entry.summary === 'string' && entry.summary.trim() ? entry.summary.trim() : undefined;
    if (!summary) return undefined;
    return { expression: expr.success ? expr.data : 'normal', summary };
  } catch {
    return undefined;
  }
}

async function cmdInit(): Promise<void> {
  const engine = createEngine();
  const existing = (await engine.listCampaigns()).find((c) => c.id === CAMPAIGN_ID);
  const freshlyCreated = !existing;
  if (!existing) {
    const gen0Files = loadSeedGen0Workspaces();
    // Validate all 10 Gen 0 workspaces pass smoke cleanly before creating campaign
    for (const seat of SEAT_IDS) {
      const ws = SeatWorkspace.fromFiles(gen0Files[seat]);
      const smoke = smokeTestWorkspace(ws, 100, { lolRules: true });
      if (!smoke.ok) {
        throw new Error(`Seed Gen 0 workspace for ${seat} failed 100-tick smoke: ${smoke.fault?.error ?? 'unknown'}`);
      }
    }
    const created = await engine.createCampaign(
      {
        id: CAMPAIGN_ID,
        provider: 'external_api',
        gamesPerGeneration: 5,
        maxTicks: 0,
        seed: BASE_SEED,
        recordRepresentativeReplay: true,
        templates: { blue: 'lol_baseline', red: 'lol_baseline' },
      },
      gen0Files,
    );
    mkdirSync(CAMPAIGN_ROOT, { recursive: true });
    console.log(
      JSON.stringify({
        status: 'created',
        campaignId: CAMPAIGN_ID,
        currentGeneration: created.currentGeneration,
        seedSource: SEED_VAULT_DIR,
        seedMode: SEED_MODE,
        seatBytes: bySeat((s) => workspaceBytes(gen0Files[s])),
      }),
    );
  } else {
    console.log(
      JSON.stringify({
        status: 'exists',
        campaignId: CAMPAIGN_ID,
        currentGeneration: existing.currentGeneration,
      }),
    );
  }
  if (!existsSync(BO5_HISTORY_PATH)) await jsonFile(BO5_HISTORY_PATH, emptyHistoryState());
  const bench0 = await cmdBenchmark(0);
  if (freshlyCreated) {
    const gen0Files = await engine.files(CAMPAIGN_ID, 0);
    const revisions = bySeat<Revision>((seat) => {
      const prov = readSeedSeatProvenance(seat);
      const m = bench0.seats[seat];
      const badge = `[S1 赛季基线 · 继承自 ${SEED_VAULT_NAME} (${SEED_MODE}) | 摸底考 ${m.wins}/${m.games}胜 CS@10 ${m.avgCs10} KDA ${m.kda}]`;
      return {
        files: gen0Files[seat],
        expression: prov?.expression ?? 'normal',
        summary: prov ? `${badge} ${prov.summary}` : `${badge} 初始工作区已入库，等待 S1 正赛检阅。`,
      };
    });
    const enrichedRecord = buildGenerationRecord({
      campaignId: CAMPAIGN_ID,
      generation: 0,
      provider: 'external_api',
      revisions,
    });
    await jsonFile(join(CAMPAIGN_ROOT, 'generations', '0', 'record.json'), enrichedRecord);
  }
  await cmdExportVault();
}

// A prepare can stop after a paid review but before the round bundle is ready.
// The per-round lock is held and the corresponding replay has already been verified.
async function savedReview<Input extends { bo5?: number; client: WarRoomChatClient }, Output>(
  path: string, review: (input: Input) => Promise<Output>, input: Input,
): Promise<Output> {
  if (existsSync(path)) return readJson<Output>(path);
  const dir = join(bo5CkptDir(input.bo5!), 'review-calls', basename(path, '.json'));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Cache a private reply as soon as it arrives. The provider owns billing,
  // so a cache hit never writes a second call to the ledger.
  const client: WarRoomChatClient = {
    async complete(req) {
      const key = createHash('sha256').update(JSON.stringify(req)).digest('hex');
      const reply = join(dir, key + '.json');
      if (existsSync(reply)) return readJson<WarRoomChatResponse>(reply);
      const pending = join(dir, key + '.pending');
      if (existsSync(pending)) {
        console.warn('[review] Unresolved provider receipt, suppressing duplicate: ' + pending);
        throw new Error('Review already requested, receipt unresolved');
      }
      writeFileSync(pending, JSON.stringify({ side: req.side, speaker: req.speaker, operation: req.operation }),
        { flag: 'wx', mode: 0o600 });
      const response = await input.client.complete(req);
      await jsonFile(reply, response);
      rmSync(pending);
      return response;
    },
  };
  const result = await review({ ...input, client });
  await jsonFile(path, result);
  return result;
}

// A completed series can outlive its prepare process. The installed engine
// may already have moved on, so recover the scored observations from disk.
async function restoreScoredSeries(bo5: number, seriesId: string, seed: number, seriesDir: string,
  record: ScrimGenerationRecord) {
  const series = await readJson<{
    id: string; bo5: number; sourceGeneration: number; seed: number; score: Record<Side, number>;
    winnerSquad: string; games: Array<Bo5GameRecord & { telemetry: MatchScrimTelemetry }>;
  }>(join(seriesDir, 'series.json'));
  if (series.id !== seriesId || series.bo5 !== bo5 || series.sourceGeneration !== bo5-1 ||
      series.seed !== seed || series.games.length < 3 || series.games.length > 5)
    throw new Error('Saved series metadata mismatch: ' + seriesId);
  const ledger = readResultLedger(RESULTS_LEDGER_PATH);
  const score = { blue: 0, red: 0 };
  const dir = bo5CkptDir(bo5);
  const recovered = [];
  for (const [i, { telemetry, ...game }] of series.games.entries()) {
    const n = i+1, matchId = seriesId + '-game-' + n;
    const report = MatchScrimTelemetrySchema.parse(telemetry);
    const base = join(seriesDir, 'replays', matchId);
    const replay = unpackMatchReplay(await readJson(join(base, 'manifest.json')), readFileSync(join(base, 'frames.bin')));
    const h = replay.header;
    const orders = await readJson<{ matchId: string; seed: number; durationTicks: number; finalStateHash: string;
      seats: SeatId[]; seatMeta: Record<SeatId, { trainingSeat: SeatId; version: string }> }>(join(dir, 'game-' + n + '-orders.json'));
    const row = ledger.filter(g => g.kind === 'bo5' && g.matchId === matchId);
    const sides = i % 2 ? { blue: 'red', red: 'blue' } : { blue: 'blue', red: 'red' };
    if (score.blue >= 3 || score.red >= 3 || game.gameNumber !== n || game.matchId !== matchId ||
        game.seed !== gameSeedFor(seed,i,true) || report.matchId !== matchId || report.generation !== bo5-1 ||
        report.campaignId !== CAMPAIGN_ID || h.seriesId !== seriesId || h.matchId !== matchId ||
        Number(h.seed) !== game.seed || h.winner !== report.winner || h.durationTicks !== report.durationTicks ||
        !isDeepStrictEqual(game.sides,sides) || game.winnerMapSide !== report.winner ||
        game.winningSquad !== sides[report.winner] || !isDeepStrictEqual(nexusFinish(replay),game.finish) ||
        !isDeepStrictEqual(h.draft,game.draft) || !isDeepStrictEqual(h.playbooks,game.playbooks) ||
        orders.matchId !== matchId || orders.durationTicks !== h.durationTicks || orders.seed !== game.seed ||
        !orders.finalStateHash || !isDeepStrictEqual(orders.seats,SEAT_IDS) || !existsSync(join(dir,'game-'+n+'-orders.jsonl.gz')) ||
        row.length !== 1 || row[0]!.seriesId !== seriesId || row[0]!.seed !== game.seed || row[0]!.bpMode !== BP_MODE ||
        row[0]!.sourceGeneration !== bo5-1 || row[0]!.winnerSquad !== squadOf(game.winningSquad) ||
        row[0]!.durationMin !== game.durationMin || game.durationMin !== Number((h.durationTicks/1200).toFixed(2)))
      throw new Error('Scored game, replay, orders or ledger mismatch: ' + matchId);
    for (const phys of SEAT_IDS) {
      const seat = i%2 ? opponent(phys) : phys;
      const version = record.seats[seat].version;
      if (report.seats[phys].trainingSeat !== seat || orders.seatMeta[phys].trainingSeat !== seat ||
          report.seats[phys].version !== version || orders.seatMeta[phys].version !== version ||
          h.roster[phys].workspaceVersion !== version || report.seats[phys].championId !== h.roster[phys].championId)
        throw new Error('Scored seat version mismatch: ' + matchId + ' ' + seat);
    }
    const check = join(CAMPAIGN_ROOT, 'reviews','bo5-26-35','bo5-'+bo5, bo5+'-g'+n+'-check.json');
    if (existsSync(check)) {
      const audit = await readJson<{hash:string; match:string; ticks:number}>(check);
      if (audit.match !== matchId || audit.hash !== orders.finalStateHash || audit.ticks !== h.durationTicks)
        throw new Error('Independent order verification mismatch: ' + matchId);
    }
    if (BP_MODE !== 'rank_scrim') {
      const bp = await readJson<Pick<Bo5GameRecord,'draft'|'playbooks'>>(join(dir,'game-'+n+'-draft.json'));
      if (!isDeepStrictEqual(bp.draft,game.draft) || !isDeepStrictEqual(bp.playbooks,game.playbooks))
        throw new Error('Draft mismatch: ' + matchId);
    }
    score[game.winningSquad]++;
    recovered.push({ game, report, diagnostics: matchDiagnostics(report,replay),
      evidence: n === series.games.length ? extractReviewEvidence(report,replay) : undefined });
  }
  if (Math.max(score.blue,score.red) !== 3 || !isDeepStrictEqual(series.score,score) ||
      series.winnerSquad !== (score.blue === 3 ? 'USA' : 'CHN')) throw new Error('Invalid saved series score');
  return recovered;
}

async function cmdPrepare(bo5: number): Promise<void> {
  const sourceGen = bo5 - 1;
  const engine = createEngine();
  if (sourceGen > 0 && generationPublished(sourceGen) && existsSync(simBundlePath(sourceGen))) await cmdCommit(sourceGen);
  if (generationPublished(bo5)) {
    if (existsSync(simBundlePath(bo5))) await cmdCommit(bo5);
    console.log(JSON.stringify({ bo5, alreadyCommitted: true }));
    return;
  }

  const dir = bo5CkptDir(bo5);
  mkdirSync(dir, { recursive: true });

  let bundle: Bo5SimBundle;
  if (existsSync(simBundlePath(bo5))) {
    bundle = await readJson<Bo5SimBundle>(simBundlePath(bo5));
    refreshSeatInputs(bundle, await loadRoundFeedback(bundle, engine));
    await jsonFile(simBundlePath(bo5), bundle);
  } else {
    const [sourceFiles, record, catalog] = await Promise.all([
      engine.files(CAMPAIGN_ID, sourceGen),
      engine.generation(CAMPAIGN_ID, sourceGen),
      engine.catalog,
    ]);
    const files = { ...sourceFiles };
    // A model change takes effect at evolution. Label the entering B4 code with its actual author, even on side swaps.
    const entrants = { ...ENGINE_PARTICIPANTS };
    const author = validationHistory().filter(row => row.generation === sourceGen && row.seatId === 'B4' && row.accepted && !row.finalRollback).at(-1);
    if (author) entrants.B4 = { ...entrants.B4, modelId: author.model };
    const history = readBo5History();
    const seatSpecialists = bySeat((s) => workspaceDiagnostics(files[s]).specialistChampions);
    const coach = new Bo5AdaptiveCoach({ catalog, history, seatSpecialists });
    const coaches = { blue: coach, red: coach };
    const useWarRoom = BP_MODE !== 'rank_scrim';
    let currentGameNumber = 0;
    const recordWarRoomCall = (rec: WarRoomCallRecord) => {
      appendWarRoomLedger({
        ...rec,
        ts: new Date().toISOString(),
        campaignId: CAMPAIGN_ID,
        bo5,
        ...(currentGameNumber > 0 ? { gameNumber: currentGameNumber } : {}),
      });
    };
    const warRoomClient = useWarRoom
      ? wrapWarRoomClientForCursorCli(
          createHttpWarRoomClient({
            bindings: buildWarRoomBindings(gatewayEndpoints(), BP_MODE, process.env, {
              includePlayers: PRE_DRAFT_PITCH_ENABLED,
            }),
            fetch: longTimeoutFetch,
            timeoutMs: 120_000,
            idleTimeoutMs: 15_000,
            onCall: recordWarRoomCall,
          }),
          { bpMode: BP_MODE, onCall: recordWarRoomCall },
        )
      : undefined;
    const squadMemories = useWarRoom ? readCoachMemories() : undefined;
    const gameVoiceLogs: BpVoiceRoomLog[] = [];
    const teamNotesBySquad: Partial<Record<'blue' | 'red', string>> = {
      ...(typeof files.B1['team_notes.md'] === 'string' ? { blue: files.B1['team_notes.md'] } : {}),
      ...(typeof files.R1['team_notes.md'] === 'string' ? { red: files.R1['team_notes.md'] } : {}),
    };
    const latestIntermissionBySquad: Partial<Record<'blue' | 'red', IntermissionPlan>> = {};
    const gameReviewLogs: ReviewRoomResult[] = [];
    let lastEvidence: MatchReviewEvidence | undefined;

    const round = `bo5-${String(bo5).padStart(2, '0')}`;
    const seriesDir = join(CAMPAIGN_ROOT, 'series', round);
    mkdirSync(seriesDir, { recursive: true });
    const seriesSeed = gameSeedFor(BASE_SEED, bo5 * 100, true);
    // Only an explicitly archived, void opener may be replayed with its original draft.
    const voidPath = join(dir, 'voided-game-1.json');
    const voided = existsSync(voidPath) ? await readJson<{ status: string; matchId: string; seed: number }>(voidPath) : undefined;
    const seriesId = `${CAMPAIGN_ID}${voided ? '-rematch' : ''}-${round}`;
    if (voided && (voided.status !== 'void' || voided.matchId !== `${CAMPAIGN_ID}-${round}-game-1` ||
        voided.seed !== gameSeedFor(seriesSeed, 0, true) || !useWarRoom || !existsSync(join(dir, 'game-1-draft.json')) ||
        !readResultLedger(RESULTS_LEDGER_PATH).some(g => g.matchId === voided.matchId && g.seed === voided.seed && g.kind === 'bo5'))) {
      throw new Error('Voided opener does not match the round, seed, draft checkpoint or ledger');
    }

    const restored = existsSync(join(seriesDir,'series.json'))
      ? await restoreScoredSeries(bo5,seriesId,seriesSeed,seriesDir,record) : undefined;
    // The preflight covers new matches only. Archived matches have already completed.
    if (!restored && useWarRoom && process.env.BO5_SKIP_PREFLIGHT !== '1') {
      const preflightGames = Math.max(1, Number(process.env.BO5_PREFLIGHT_GAMES ?? 2));
      console.error(`[bo5 #${bo5}] Running Gate 3 zero-cost 10-seat preflight (Static AST + ${preflightGames}x14m real 20Hz dry-run)...`);
      const preflight = await preflightTenSeatRoster({
        filesBySeat: files,
        catalog,
        baseSeed: seriesSeed + 77_000,
        games: preflightGames,
      });
      if (!preflight.ok) {
        throw new Error(
          `BO5 #${bo5} ABORTED by Gate 3 preflight BEFORE War-Room BP ($0 spent):\n  - ${preflight.summaryFailures.join('\n  - ')}`,
        );
      }
      console.error(`[bo5 #${bo5}] Gate 3 preflight PASSED (${preflight.elapsedMs}ms, 0 faults, 0 livelocks).`);
    }

    const score = { usa: 0, chn: 0 };
    const games: Bo5GameRecord[] = [];
    const matches: MatchScrimTelemetry[] = [];
    const diagnostics: MatchDiagnostics[] = [];
    let fearlessHistory: FearlessHistory = [];

    if (restored) {
      for (const { game, report, diagnostics: diag, evidence } of restored) {
        games.push(game);
        matches.push(report);
        diagnostics.push(diag);
        if (game.winningSquad === 'blue') score.usa++;
        else score.chn++;
        if (fearlessHistory.length < 4) fearlessHistory = appendCompletedGameToFearlessHistory(fearlessHistory,game.draft);
        if (evidence) {
          lastEvidence = evidence;
          lastEvidence.globalFacts.closingTimeline = game.health.vodClip?.closingTimeline;
        }
        if (!useWarRoom) continue;
        gameVoiceLogs.push(await readJson(join(seriesDir,'bp-voice-room-game-'+game.gameNumber+'.json')));
        if (INTER_GAME_HOTFIX && !evidence) {
          const quick = await readJson<ReviewRoomResult>(join(seriesDir,'review-room-game-'+game.gameNumber+'.json'));
          gameReviewLogs.push(quick);
          for (const sq of ['blue','red'] as const) {
            const notes = quick[sq]?.r4Resolution.teamNotesMd;
            if (notes === undefined) continue;
            teamNotesBySquad[sq] = notes;
            for (const seat of seatsForSide(sq)) files[seat] = { ...files[seat], 'team_notes.md': notes };
          }
        }
      }
      currentGameNumber = games.length;
      console.error(`[bo5 #${bo5}] Restored ${games.length} scored games, BP, replays and intermissions without rerunning them.`);
    }

    while (score.usa < 3 && score.chn < 3) {
      const gameNumber = games.length + 1;
      currentGameNumber = gameNumber;
      const matchId = `${seriesId}-game-${gameNumber}`;
      const gameSeed = gameSeedFor(seriesSeed, gameNumber - 1, true);
      // Alternate Blue/Red map sides every game (G1: USA=Blue, G2: USA=Red, G3: USA=Blue...)
      const swapped = gameNumber % 2 === 0;
      const sides: Record<Side, Side> = swapped ? { blue: 'red', red: 'blue' } : { blue: 'blue', red: 'red' };
      const seatMeta = bySeat((physSeat) => {
        const trainingSeat = swapped ? opponent(physSeat) : physSeat;
        return { trainingSeat, version: record.seats[trainingSeat].version };
      });
      const trainingSeats = bySeat((s) => seatMeta[s].trainingSeat);
      const participants = bySeat((s) => entrants[trainingSeats[s]]);

      let draft: Bo5GameRecord['draft'];
      let playbooks: Bo5GameRecord['playbooks'];
      if (useWarRoom && warRoomClient && squadMemories) {
        const draftCachePath = join(dir, `game-${gameNumber}-draft.json`);
        if (existsSync(draftCachePath)) {
          const cached = await readJson<{
            draft: Bo5GameRecord['draft'];
            playbooks: Bo5GameRecord['playbooks'];
            voiceRoomLog: BpVoiceRoomLog;
          }>(draftCachePath);
          draft = cached.draft;
          playbooks = cached.playbooks;
          gameVoiceLogs.push(cached.voiceRoomLog);
          const archivePath = join(seriesDir, `bp-voice-room-game-${gameNumber}.json`);
          if (!existsSync(archivePath)) await jsonFile(archivePath, cached.voiceRoomLog);
        } else {
          const physBlueSquad = sides.blue; // 'blue' = USA, 'red' = CHN
          const physRedSquad = sides.red;
          const previousPlaybooks: Partial<Record<Side, CoachPlaybook>> | undefined = (() => {
            const lastG = games.at(-1);
            if (!lastG) return undefined;
            const bookForSquad = (sq: 'blue' | 'red'): CoachPlaybook =>
              lastG.sides.blue === sq ? lastG.playbooks.blue : lastG.playbooks.red;
            return {
              blue: bookForSquad(physBlueSquad),
              red: bookForSquad(physRedSquad),
            };
          })();
          const priorSeriesSummary = games.length
            ? games
                .map((g, gi) => {
                  const m = matches[gi]!;
                  const d = diagnostics[gi]!;
                  const bPicks = seatsForSide('blue')
                    .map((s) => {
                      const ts = m.seats[s].trainingSeat;
                      return `${g.draft.assignments[s].championId}(${d[ts]?.kills ?? 0}/${d[ts]?.deaths ?? 0})`;
                    })
                    .join(',');
                  const rPicks = seatsForSide('red')
                    .map((s) => {
                      const ts = m.seats[s].trainingSeat;
                      return `${g.draft.assignments[s].championId}(${d[ts]?.kills ?? 0}/${d[ts]?.deaths ?? 0})`;
                    })
                    .join(',');
                  const headerLine = `G${g.gameNumber} [${g.sides.blue === 'blue' ? 'USA' : 'CHN'}(Blue) vs ${g.sides.red === 'blue' ? 'USA' : 'CHN'}(Red)]: ${g.winningSquad === 'blue' ? 'USA' : 'CHN'} WIN (${g.durationMin}m) | Blue=${bPicks} vs Red=${rPicks}`;
                  // For earlier games keep 1 line; for the immediately preceding game attach the 60-second Intermission Fast-Diagnosis Card!
                  if (gi < games.length - 1) return headerLine;
                  const card: string[] = [
                    `=== 刚打完的 G${g.gameNumber} 局间60秒快诊卡 ===`,
                    headerLine,
                  ];
                  const clip = g.health.vodClip;
                  if (clip?.goldCurve5m?.length || clip?.commsSummary) {
                    card.push(`经济与沟通(USA视角): [${clip.goldCurve5m?.join(' | ') || '无'}] | ${clip.commsSummary || ''}`);
                  }
                  const lanePairs: ReadonlyArray<{ label: string; seats: readonly [SeatId, SeatId] }> = [
                    { label: '上路', seats: ['B1', 'R1'] },
                    { label: '打野', seats: ['B2', 'R2'] },
                    { label: '中路', seats: ['B3', 'R3'] },
                    { label: '下路', seats: ['B4', 'R4'] },
                    { label: '辅助', seats: ['B5', 'R5'] },
                  ];
                  card.push('五路对位快表:');
                  for (const lp of lanePairs) {
                    const pairTxt = lp.seats
                      .map((ts) => {
                        const sd = d[ts];
                        const ms = m.seats[sd.physicalSeat];
                        const sh = g.health.seats[ts];
                        const ret = sh.laneIntentMix2to10m?.samples ? `退${sh.laneIntentMix2to10m.retreatPct}%` : '';
                        const fTxt = ms.faults.length ? ` 故障${ms.faults.length}` : '';
                        return `${ts}(${sd.championId}):${sd.kills}/${sd.deaths}/${sd.assists} CS10=${sd.csAt10Min ?? 'n/a'} 金${Math.round((ms.earned ?? 0) / 100) / 10}k 视${ms.visionScore}(实插${sh.wardsPlaced ?? '?'}) 回城14=${sh.recallsBefore14m} 折返=${sh.fountainDoorBounces} ${ret}${fTxt}`.trim();
                      })
                      .join('  VS  ');
                    card.push(`  [${lp.label}] ${pairTxt}`);
                  }
                  if (clip?.junglePath0to6m) {
                    card.push(`打野0-6m动线: B2[${clip.junglePath0to6m.B2 ?? '无'}] | R2[${clip.junglePath0to6m.R2 ?? '无'}]`);
                  }
                  if (clip?.wardZones) {
                    card.push(`视野落点热区: ${SEAT_IDS.map((s) => `${s}:${clip.wardZones![s] ?? '0眼'}`).join(' | ')}`);
                  }
                  if (clip?.mapPresence) {
                    card.push(`地图走位热区(0-14m/14m+): ${SEAT_IDS.map((s) => `${s}:${clip.mapPresence![s] ?? '无'}`).join(' | ')}`);
                  }
                  if (clip?.epicSetups30s?.length) {
                    card.push(`史诗前30s全队落位与实眼:\n  ${clip.epicSetups30s.join('\n  ')}`);
                  }
                  return card.join('\n');
                })
                .join('\n')
            : undefined;
          const processDom = loadCampaignProcessDominance([CAMPAIGN_ID]);
          const refreshedBlueMem = squadMemories
            ? refreshCoachMemoryForRoster(
                squadMemories[physBlueSquad],
                physBlueSquad === 'blue' ? 'USA' : 'CHN',
                files,
                processDom,
              )
            : undefined;
          const refreshedRedMem = squadMemories
            ? refreshCoachMemoryForRoster(
                squadMemories[physRedSquad],
                physRedSquad === 'blue' ? 'USA' : 'CHN',
                files,
                processDom,
              )
            : undefined;
          const wr = await runWarRoomDraft({
            mode: BP_MODE,
            enablePreDraftPitch: PRE_DRAFT_PITCH_ENABLED,
            enablePreDraftBlueprint: PRE_DRAFT_BLUEPRINT_ENABLED,
            catalog,
            client: warRoomClient,
            fallbackCoaches: coaches,
            input: {
              gameNumber,
              seed: gameSeed,
              reports: matches,
              diagnostics,
              trainingSeats,
              participants,
              proficiency: record.evaluation ? bySeat((s) => record.evaluation!.seats[trainingSeats[s]]) : undefined,
            },
            history: fearlessHistory,
            fearlessDraft: true,
            dossiers: {
              blue: buildSeatDossiersForSide('blue', trainingSeats, seatSpecialists, history, bo5, entrants, files, processDom),
              red: buildSeatDossiersForSide('red', trainingSeats, seatSpecialists, history, bo5, entrants, files, processDom),
            },
            playerPrivateNotes: bySeat((phys) => extractSeatPrivateNoteForPitch(trainingSeats[phys], files[trainingSeats[phys]])),
            squadNames: {
              blue: physBlueSquad === 'blue' ? 'USA' : 'CHN',
              red: physRedSquad === 'blue' ? 'USA' : 'CHN',
            },
            coachSlots: {
              blue: physBlueSquad === 'blue' ? 'coach:usa' : 'coach:chn',
              red: physRedSquad === 'blue' ? 'coach:usa' : 'coach:chn',
            },
            playerSlots: trainingSeats,
            coachMemories: {
              blue: refreshedBlueMem,
              red: refreshedRedMem,
            },
            priorSeriesSummary,
            previousPlaybooks,
            ...(latestIntermissionBySquad[physBlueSquad] || latestIntermissionBySquad[physRedSquad]
              ? {
                  precomputedIntermissionPlans: {
                    ...(latestIntermissionBySquad[physBlueSquad] ? { blue: latestIntermissionBySquad[physBlueSquad] } : {}),
                    ...(latestIntermissionBySquad[physRedSquad] ? { red: latestIntermissionBySquad[physRedSquad] } : {}),
                  },
                }
              : {}),
          });
          draft = wr.draft;
          playbooks = wr.playbooks;
          gameVoiceLogs.push(wr.voiceRoomLog);
          await jsonFile(draftCachePath, { draft, playbooks, voiceRoomLog: wr.voiceRoomLog });
          await jsonFile(join(seriesDir, `bp-voice-room-game-${gameNumber}.json`), wr.voiceRoomLog);
          console.error(
            `[bo5 #${bo5}] G${gameNumber} War-Room BP done: calls=${wr.voiceRoomLog.summary.totalCalls} ` +
              `disagreements=${wr.voiceRoomLog.summary.totalDisagreements} clashes=${wr.voiceRoomLog.summary.totalClashes} ` +
              `flex=${wr.voiceRoomLog.summary.flexPicks.length} fallbacks=${wr.voiceRoomLog.summary.fallbackTurns} ` +
              `cost=$${wr.voiceRoomLog.summary.totalCostUsd.toFixed(4)}`,
          );
        }
      } else {
        const drafted = await draftGame(
          catalog,
          coaches,
          {
            gameNumber,
            seed: gameSeed,
            reports: matches,
            diagnostics,
            trainingSeats,
            participants,
            proficiency: record.evaluation ? bySeat((s) => record.evaluation!.seats[trainingSeats[s]]) : undefined,
          },
          fearlessHistory,
          true,
        );
        draft = drafted.draft;
        playbooks = drafted.playbooks;
      }

      const res = await runWorkerScrim({
        matchId,
        seriesId,
        retainReplay: true,
        retainOrders: true,
        campaignId: CAMPAIGN_ID,
        generation: sourceGen,
        gameNumber,
        seed: gameSeed,
        catalog,
        draft,
        playbooks,
        seatMeta,
        participants,
        files: bySeat((s) => files[trainingSeats[s]]),
      });

      if (!res.replay || !res.orders) throw new Error(`Missing replay or order history for ${matchId}`);
      const replayDir = join(seriesDir, 'replays', matchId);
      const manifestPath = join(replayDir, 'manifest.json');
      if (existsSync(manifestPath)) {
        // A prior prepare may have published this deterministic game before the round bundle.
        if (readFileSync(manifestPath, 'utf8') !== JSON.stringify(res.replay.manifest)) {
          throw new Error('Resumed game differs from published replay: ' + matchId);
        }
      } else await publishDirectory(replayDir, async (stage) => {
        await atomicFile(join(stage, 'frames.bin'), res.replay!.frameData);
        await jsonFile(join(stage, 'manifest.json'), res.replay!.manifest);
      });

      // Keep orders in the local checkpoint, outside the spectator replay and model inputs.
      const orderPath = join(dir, 'game-' + gameNumber + '-orders');
      if (existsSync(orderPath + '.json')) {
        const saved = await readJson<{ matchId: string; finalStateHash: string }>(orderPath + '.json');
        if (saved.matchId !== matchId || saved.finalStateHash !== res.orders.finalStateHash ||
            !readFileSync(orderPath + '.jsonl.gz').equals(res.orders.data)) {
          throw new Error('Resumed game differs from saved order history: ' + matchId);
        }
      } else {
        await atomicFile(orderPath + '.jsonl.gz', res.orders.data);
        await jsonFile(orderPath + '.json', { matchId, seed: gameSeed, finalStateHash: res.orders.finalStateHash,
          durationTicks: res.report.durationTicks, seats: SEAT_IDS, seatMeta, byPhysicalSeat: res.orders.byPhysicalSeat });
      }
      const health = extractReplayHealthMetrics(res.replay.manifest, res.replay.frameData, res.report, res.diagnostics);
      const winningSquad = sides[res.report.winner];
      if (winningSquad === 'blue') score.usa++;
      else score.chn++;

      games.push({
        gameNumber,
        matchId,
        seed: gameSeed,
        sides,
        winner: res.report.winner,
        winnerMapSide: res.report.winner,
        winningSquad,
        durationMin: Number((res.report.durationTicks / (60 * TICK_RATE_HZ)).toFixed(2)),
        draft,
        playbooks,
        finish: res.finish,
        health,
      });
      recordResult('bo5', seriesId, sourceGen, BP_MODE, games.at(-1)!, gameNumber === 1 ? voided?.matchId : undefined);
      matches.push(res.report);
      diagnostics.push(res.diagnostics);

      if (fearlessHistory.length < 4 && draft.gameNumber === fearlessHistory.length + 1) {
        fearlessHistory = appendCompletedGameToFearlessHistory(fearlessHistory, draft);
      }

      const unpackedReplay = unpackMatchReplay(res.replay.manifest, res.replay.frameData);
      lastEvidence = extractReviewEvidence(res.report, unpackedReplay);
      lastEvidence.globalFacts.closingTimeline = health.vodClip?.closingTimeline;
      if (INTER_GAME_HOTFIX && score.usa < 3 && score.chn < 3 && useWarRoom && warRoomClient) {
        const reviewSides: Side[] =
          INTER_GAME_HOTFIX === 'both' ? ['blue', 'red'] : [winningSquad === 'blue' ? 'red' : 'blue'];
        const quickReview = await savedReview(join(seriesDir, `review-room-game-${gameNumber}.json`), runReviewRoom, {
          mode: 'quick',
          gameNumber,
          bo5,
          client: warRoomClient,
          coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
          playerSlots: bySeat((s) => s),
          squadNames: { blue: 'USA', red: 'CHN' },
          evidence: lastEvidence,
          workspacesBySeat: files,
          previousTeamNotes: teamNotesBySquad,
          previousMemories: squadMemories,
          previousPlaybooks: {
            blue: sides.blue === 'blue' ? playbooks.blue : playbooks.red,
            red: sides.red === 'blue' ? playbooks.blue : playbooks.red,
          },
          fearlessLocked: [...new Set(fearlessHistory.flatMap((h) => [...h.picks.blue, ...h.picks.red]))],
          sides: reviewSides,
        });
        gameReviewLogs.push(quickReview);
        for (const sq of reviewSides) {
          const teamRev = quickReview[sq];
          if (!teamRev) continue;
          teamNotesBySquad[sq] = teamRev.r4Resolution.teamNotesMd;
          latestIntermissionBySquad[sq] = teamRev.r4Resolution.intermissionPlan;
          for (const seat of seatsForSide(sq)) {
            files[seat] = { ...files[seat], 'team_notes.md': teamRev.r4Resolution.teamNotesMd };
          }
        }
      }

      console.error(
        `[bo5 #${bo5}] G${gameNumber} done: ${winningSquad === 'blue' ? 'USA' : 'CHN'} WIN (${res.report.winner}) ` +
          `${(res.report.durationTicks / 1200).toFixed(1)}m | series USA ${score.usa}-${score.chn} CHN | minionBreaches=${health.minionOuterBreaches}`,
      );
    }

    const seriesWinner: 'USA' | 'CHN' = score.usa >= 3 ? 'USA' : 'CHN';
    if (!restored) await jsonFile(join(seriesDir, 'series.json'), {
      id: seriesId,
      bo5,
      sourceGeneration: sourceGen,
      seed: seriesSeed,
      fearlessDraft: true,
      winner: seriesWinner === 'USA' ? 'blue' : 'red',
      winnerSquad: seriesWinner,
      score: { blue: score.usa, red: score.chn },
      games: games.map((g, idx) => ({
        ...g,
        telemetry: matches[idx]!,
      })),
    });

    const evaluation = aggregateBatchTelemetry(matches);
    const recent = [record.evaluation, evaluation].filter((b) => b != null);

    let headCoachDebriefs: Record<'blue' | 'red', PostBo5CoachDebrief> | undefined;
    let postBo5ReviewRoom: ReviewRoomResult | undefined;
    if (useWarRoom && warRoomClient && squadMemories) {
      // Legacy jobs could stop between charging for a meeting and saving both
      // teams' responses. Preserve the gap and use the last saved team notes.
      const interrupted = restored && !existsSync(join(seriesDir,'review-room-post-bo5.json')) &&
        !existsSync(join(dir,'review-calls','review-room-post-bo5')) &&
        readWarRoomLedger().some(r => r.campaignId === CAMPAIGN_ID && r.bo5 === bo5 &&
          r.gameNumber === games.length && r.operation.startsWith('review_'));
      if (interrupted) {
        console.warn(`[bo5 #${bo5}] Interrupted legacy meeting. Preserving receipts, omitting unsaved discussion. Continuing coach debrief and code review.`);
        await jsonFile(join(dir,'interrupted-meeting.json'), { campaignId: CAMPAIGN_ID, bo5, game: games.length,
          status: 'responses_unavailable', repeat: false, unresolvedReceipts: true });
      } else if (lastEvidence) {
        postBo5ReviewRoom = await savedReview(join(seriesDir, 'review-room-post-bo5.json'), runReviewRoom, {
          mode: 'full',
          gameNumber: games.length,
          bo5,
          client: warRoomClient,
          coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
          playerSlots: bySeat((s) => s),
          squadNames: { blue: 'USA', red: 'CHN' },
          evidence: lastEvidence,
          workspacesBySeat: files,
          previousTeamNotes: teamNotesBySquad,
          previousMemories: squadMemories,
          fearlessLocked: [...new Set(fearlessHistory.flatMap((h) => [...h.picks.blue, ...h.picks.red]))],
        });
        for (const sq of ['blue', 'red'] as const) {
          const teamRev = postBo5ReviewRoom[sq];
          if (!teamRev) continue;
          teamNotesBySquad[sq] = teamRev.r4Resolution.teamNotesMd;
          for (const seat of seatsForSide(sq)) {
            files[seat] = { ...files[seat], 'team_notes.md': teamRev.r4Resolution.teamNotesMd };
          }
        }
      }
      currentGameNumber = 0;
      const reportLines: string[] = [
        `BO5 #${bo5}: USA ${score.usa} - ${score.chn} CHN (${seriesWinner} WIN, ${games.length} games)`,
      ];
      for (let i = 0; i < games.length; i++) {
        reportLines.push(formatBpGameLine(games[i]!, diagnostics[i]!, matches[i]!));
        const clip = games[i]!.health.vodClip;
        if (clip) {
          if (clip.goldCurve5m?.length || clip.commsSummary) {
            reportLines.push(
              `  G${i + 1} 经济与沟通(USA视角): [${clip.goldCurve5m?.join(' | ') || '无'}] | ${clip.commsSummary || ''}`,
            );
          }
          if (clip.closingTimeline?.length) {
            reportLines.push(`  G${i + 1} 收官: ${clip.closingTimeline.join(' | ')}`);
          }
          if (clip.macroTimeline?.length) {
            reportLines.push(`  G${i + 1} 清洗事件轴: ${clip.macroTimeline.join(' ; ')}`);
          } else {
            reportLines.push(
              `  G${i + 1} 录像时间轴: 14分前击杀=[${clip.earlyKills14m.join(', ') || '无'}] | 史诗=[${clip.epicsTimeline.join(', ') || '无'}] | 前期破塔=[${clip.firstTowers.join(', ') || '无'}]`,
            );
          }
          if (clip.deathDigest?.length) {
            reportLines.push(`  G${i + 1} 全量阵亡切片: ${clip.deathDigest.join(' ; ')}`);
          }
          if (clip.junglePath0to6m) {
            reportLines.push(
              `  G${i + 1} 打野0-6m动线: B2[${clip.junglePath0to6m.B2 ?? '无'}] | R2[${clip.junglePath0to6m.R2 ?? '无'}]`,
            );
          }
          if (clip.wardZones) {
            const wzLine = SEAT_IDS.map((s) => `${s}:${clip.wardZones![s] ?? '0眼'}`).join(' | ');
            reportLines.push(`  G${i + 1} 视野落点热区: ${wzLine}`);
          }
          if (clip.mapPresence) {
            const mpLine = SEAT_IDS.map((s) => `${s}:${clip.mapPresence![s] ?? '无'}`).join(' | ');
            reportLines.push(`  G${i + 1} 地图走位热区(0-14m/14m+): ${mpLine}`);
          }
          if (clip.epicSetups30s?.length) {
            reportLines.push(`  G${i + 1} 史诗前30s落位与实眼:\n    ${clip.epicSetups30s.join('\n    ')}`);
          }
        }
        const vlog = gameVoiceLogs[i];
        if (vlog) {
          const flexes = vlog.summary.flexPicks.map((f) => `${f.side}:${f.championId}->${f.finalSeat}`).join(',');
          const wishes = [
            ...vlog.wishlists.blue.map((w) => `Blue-${w.seatId}:${w.wantPicks.join('/')}(${w.resourceDemand})`),
            ...vlog.wishlists.red.map((w) => `Red-${w.seatId}:${w.wantPicks.join('/')}(${w.resourceDemand})`),
          ].join(' | ');
          reportLines.push(
            `  G${i + 1} 语音室: flex=[${flexes}] 分歧=${vlog.summary.totalDisagreements} 开麦=${vlog.summary.totalSpokenPitches ?? 'n/a'} 沉默=${vlog.summary.totalSilentSeats ?? 'n/a'} wishes=[${wishes}]`,
          );
          if (vlog.intermissionPlans) {
            const ipBlue = vlog.intermissionPlans.blue;
            const ipRed = vlog.intermissionPlans.red;
            reportLines.push(
              `  G${i + 1} 盘中局间纠偏: ${ipBlue.squadName}[${ipBlue.lastGameRootCause} | 护短:${ipBlue.protectOwnWeakness}] ; ${ipRed.squadName}[${ipRed.lastGameRootCause} | 护短:${ipRed.protectOwnWeakness}]`,
            );
          }
        }
      }

      // Load previous BO5 VOD baseline & exact previous Head Coach directives for closed-loop accountability audit
      type PrevSeatVod = { cs10: number | null; vis: number; rec14: number; doors: number; retreatPct: number | null; xpOrCamp: number | null };
      const prevVodBySeat: Partial<Record<SeatId, PrevSeatVod>> = {};
      let previousDirectives: Partial<Record<'blue' | 'red', Partial<Record<SeatId, string>>>> | undefined;
      if (bo5 > 1) {
        const prevDir = join(CAMPAIGN_ROOT, 'series', `bo5-${String(bo5 - 1).padStart(2, '0')}`);
        const prevSeriesPath = join(prevDir, 'series.json');
        const prevDebriefPath = join(prevDir, 'coach-debrief.json');
        if (existsSync(prevSeriesPath)) {
          try {
            const ps = JSON.parse(readFileSync(prevSeriesPath, 'utf8')) as {
              games?: Array<{ health?: GameHealthReport; telemetry?: MatchScrimTelemetry }>;
            };
            const pGames = ps.games ?? [];
            if (pGames.length > 0) {
              for (const s of SEAT_IDS) {
                const csVals: number[] = [];
                const visVals: number[] = [];
                const recVals: number[] = [];
                const retVals: number[] = [];
                const xpVals: number[] = [];
                let doorSum = 0;
                for (const pg of pGames) {
                  const tel = pg.telemetry;
                  if (tel) {
                    const entry = Object.values(tel.seats).find((x) => x.trainingSeat === s);
                    if (entry) {
                      if (entry.csAt10Min !== null && entry.csAt10Min !== undefined) csVals.push(entry.csAt10Min);
                      visVals.push(entry.visionScore ?? 0);
                    }
                  }
                  const h = pg.health?.seats?.[s];
                  if (h) {
                    recVals.push(h.recallsBefore14m ?? 0);
                    doorSum += h.fountainDoorBounces ?? 0;
                    if (h.laneIntentMix2to10m?.samples) retVals.push(h.laneIntentMix2to10m.retreatPct);
                    const v = roleOf(s) === 'jungle' ? h.earlyCampContactPct : h.laneXpAttendPct;
                    if (v !== null && v !== undefined) xpVals.push(v);
                  }
                }
                const mean = (arr: number[]) => (arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : null);
                prevVodBySeat[s] = {
                  cs10: mean(csVals),
                  vis: mean(visVals) ?? 0,
                  rec14: mean(recVals) ?? 0,
                  doors: doorSum,
                  retreatPct: mean(retVals),
                  xpOrCamp: mean(xpVals),
                };
              }
            }
          } catch {
            /* ignore corrupt prev series */
          }
        }
        if (existsSync(prevDebriefPath)) {
          try {
            const pd = JSON.parse(readFileSync(prevDebriefPath, 'utf8')) as Partial<
              Record<'blue' | 'red', PostBo5CoachDebrief>
            >;
            previousDirectives = {
              ...(pd.blue?.seatDirectives ? { blue: pd.blue.seatDirectives } : {}),
              ...(pd.red?.seatDirectives ? { red: pd.red.seatDirectives } : {}),
            };
          } catch {
            /* ignore corrupt prev debrief */
          }
        }
      }

      const lanePairs: ReadonlyArray<{ label: string; seats: readonly [SeatId, SeatId] }> = [
        { label: '上路对位', seats: ['B1', 'R1'] },
        { label: '打野对位', seats: ['B2', 'R2'] },
        { label: '中路对位', seats: ['B3', 'R3'] },
        { label: '下路对位', seats: ['B4', 'R4'] },
        { label: '辅助对位', seats: ['B5', 'R5'] },
      ];
      reportLines.push('\n[五路对位赛后中文录像体检单（美中对称 · 含上轮对比，数字均为客观回放事实）]');
      for (const pair of lanePairs) {
        reportLines.push(`【${pair.label}】`);
        for (const s of pair.seats) {
          const sDiags = diagnostics.map((d) => d[s]);
          const sHealth = games.map((g) => g.health.seats[s]);
          const nGames = Math.max(1, sDiags.length);
          const sq = sideOf(s) === 'blue' ? 'USA' : 'CHN';
          const prev = prevVodBySeat[s];
          const k = sDiags.reduce((a, b) => a + b.kills, 0);
          const d = sDiags.reduce((a, b) => a + b.deaths, 0);
          const a = sDiags.reduce((x, y) => x + y.assists, 0);
          const cs10Arr = sDiags.map((x) => x.csAt10Min).filter((x): x is number => x !== null);
          const avgCs10Num = cs10Arr.length ? cs10Arr.reduce((x, y) => x + y, 0) / cs10Arr.length : null;
          const avgCs10Str =
            avgCs10Num !== null
              ? `${avgCs10Num.toFixed(1)}${prev?.cs10 != null ? `(上轮${prev.cs10.toFixed(1)})` : ''}`
              : 'n/a';
          const avgVisNum = sDiags.reduce((x, y) => x + y.visionScore, 0) / nGames;
          const avgWardsArr = sHealth.map((h) => h.wardsPlaced).filter((x): x is number => x !== undefined);
          const avgWardsStr = avgWardsArr.length
            ? `,场均实插眼${(avgWardsArr.reduce((x, y) => x + y, 0) / avgWardsArr.length).toFixed(1)}个`
            : '';
          const avgVisStr = `${avgVisNum.toFixed(1)}${prev ? `(上轮${prev.vis.toFixed(1)})` : ''}${avgWardsStr}`;
          const avgGold = Math.round(sDiags.reduce((x, y, idx) => x + (matches[idx]!.seats[y.physicalSeat].earned ?? 0), 0) / nGames);
          const avgDmg = Math.round(sDiags.reduce((x, y, idx) => x + (matches[idx]!.seats[y.physicalSeat].damageDealt ?? 0), 0) / nGames);
          const avgItems = (sDiags.reduce((x, y) => x + y.itemsBuilt.length, 0) / nGames).toFixed(1);
          const faults = sDiags.reduce((x, y, idx) => x + matches[idx]!.seats[y.physicalSeat].faults.length, 0);
          const xpArr = sHealth.map((h) => h.laneXpAttendPct).filter((x): x is number => x !== null);
          const campArr = sHealth.map((h) => h.earlyCampContactPct).filter((x): x is number => x !== null);
          const avgRec14Num = sHealth.reduce((x, h) => x + h.recallsBefore14m, 0) / nGames;
          const totDoors = sHealth.reduce((x, h) => x + (h.fountainDoorBounces ?? 0), 0);
          const totRing = sHealth.reduce((x, h) => x + h.fountainRingStalls15s, 0);
          const avgUncov = Number((sHealth.reduce((x, h) => x + h.uncoveredTurretSec, 0) / nGames).toFixed(1));
          const mixSamples = sHealth.map((h) => h.laneIntentMix2to10m).filter((m) => m && m.samples > 0);
          const mixText = mixSamples.length
            ? (() => {
                const f = Math.round(mixSamples.reduce((x, m) => x + m.farmPct, 0) / mixSamples.length);
                const w = Math.round(mixSamples.reduce((x, m) => x + m.waitPct, 0) / mixSamples.length);
                const t = Math.round(mixSamples.reduce((x, m) => x + m.tradePct, 0) / mixSamples.length);
                const r = Math.round(mixSamples.reduce((x, m) => x + m.retreatPct, 0) / mixSamples.length);
                return `2-10分占比(补${f}%/等${w}%/换${t}%/退${r}%${prev?.retreatPct != null ? `,上轮退${Math.round(prev.retreatPct)}%` : ''})`;
              })()
            : '';
          const missOut = evaluation.seats[s].missedCs.outOfRange;
          const missRec = evaluation.seats[s].missedCs.deadOrRecalled;
          const deadPeaks = sDiags.filter((x) => x.deaths > 0 && x.peakUnspentGoldOnDeath > 0).map((x) => x.peakUnspentGoldOnDeath);
          const unusedAct = sDiags.reduce((x, y) => x + y.unusedActiveItemCount, 0);
          const shopRejTot = sDiags.reduce((x, y) => x + y.rejectedShopOps.length, 0);
          const seatActivesMap: Record<string, number> = {};
          for (const dRow of sDiags) {
            for (const [id, cnt] of Object.entries(dRow.combatActiveItemCasts ?? {})) {
              seatActivesMap[id] = (seatActivesMap[id] ?? 0) + (cnt ?? 0);
            }
          }
          const seatActivesTxt = Object.entries(seatActivesMap)
            .filter(([, c]) => c > 0)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 4)
            .map(([id, c]) => `${id}:${c}`)
            .join(',');
          const flashDeaths = sHealth.reduce((x, h) => x + (h.unusedFlashDeaths ?? 0), 0);
          const activeDeaths = sHealth.reduce((x, h) => x + (h.unusedActiveDeaths ?? 0), 0);
          const enemyBaseArr = sHealth.map((h) => h.enemyBasePct20m).filter((x): x is number => x != null);
          const avgEnemyBase = enemyBaseArr.length
            ? Number((enemyBaseArr.reduce((x, y) => x + y, 0) / enemyBaseArr.length).toFixed(1))
            : null;
          const avgPitOverpull = Number(
            (sHealth.reduce((x, h) => x + (h.pitOverpullWhileBaseThreatSec ?? 0), 0) / nGames).toFixed(1),
          );
          const avgStructCasts20 = Number(
            (sHealth.reduce((x, h) => x + (h.structureCastsAfter20m ?? 0), 0) / nGames).toFixed(1),
          );
          const latePassiveArr = sHealth.map((h) => h.latePassiveLanePct).filter((x): x is number => x != null);
          const avgLatePassive = latePassiveArr.length
            ? Number((latePassiveArr.reduce((x, y) => x + y, 0) / latePassiveArr.length).toFixed(1))
            : null;
          const vodBits = [
            roleOf(s) === 'jungle'
              ? campArr.length
                ? `前10分刷野接触率=${Math.round(campArr.reduce((x, y) => x + y, 0) / campArr.length)}%${prev?.xpOrCamp != null ? `(上轮${Math.round(prev.xpOrCamp)}%)` : ''}`
                : ''
              : xpArr.length
                ? `对线经验出席率=${Math.round(xpArr.reduce((x, y) => x + y, 0) / xpArr.length)}%${prev?.xpOrCamp != null ? `(上轮${Math.round(prev.xpOrCamp)}%)` : ''}`
                : '',
            mixText,
            `前14分回城=${avgRec14Num.toFixed(1)}次${prev ? `(上轮${prev.rec14.toFixed(1)})` : ''}`,
            `泉水门口反复折返=${totDoors}次${prev ? `(上轮${prev.doors})` : ''}`,
            totRing > 0 ? `泉水外圈滞留>=15s=${totRing}次` : '',
            avgUncov >= 1 ? `无兵抗塔=${avgUncov}秒/局` : '',
            avgEnemyBase !== null ? `20m后敌方高地占比=${avgEnemyBase}%` : '',
            `20m后拆建筑出手=${avgStructCasts20}次/局`,
            avgPitOverpull >= 3 ? `高地受袭仍逛龙坑=${avgPitOverpull}秒/局` : '',
            roleOf(s) !== 'support' && roleOf(s) !== 'jungle' && avgLatePassive !== null ? `14m后被动等刀=${avgLatePassive}%` : '',
            roleOf(s) !== 'support' && roleOf(s) !== 'jungle' ? `射程外漏兵=${missOut}个,回城阵亡漏兵=${missRec}个` : '',
            flashDeaths > 0 ? `捏闪现暴毙=${flashDeaths}次` : '',
            activeDeaths > 0 ? `捏主动装暴毙=${activeDeaths}次` : '',
            seatActivesTxt ? `实战主动装=[${seatActivesTxt}]` : '',
            shopRejTot > 0 ? `商店拒单=${shopRejTot}次` : '',
            deadPeaks.length ? `阵亡未花金币峰=${Math.max(...deadPeaks)}g` : '',
            unusedAct > 0 ? `全程未用主动装=${unusedAct}件次` : '',
          ]
            .filter(Boolean)
            .join(' | ');
          const champs = sDiags.map((x) => `${x.championId}(${x.won ? 'W' : 'L'} ${x.kills}/${x.deaths}/${x.assists})`).join(',');
          reportLines.push(
            `  ${s}(${sq}/${FAMILIES[familyForSeat(s)].displayName}): KDA=${k}/${d}/${a} 10分补刀=${avgCs10Str} 视野=${avgVisStr} 场均经济=${avgGold} 伤害=${avgDmg} 成装=${avgItems}件 故障=${faults} | 录像体检[${vodBits}] | 对局[${champs}]`,
          );
        }
      }

      headCoachDebriefs = await savedReview(join(seriesDir, 'coach-debrief.json'), runPostBo5CoachDebrief, {
        bo5,
        client: warRoomClient,
        coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
        squadNames: { blue: 'USA', red: 'CHN' },
        seriesWinner,
        seriesScore: score,
        seriesReportText: reportLines.join('\n'),
        previousMemories: squadMemories,
        previousDirectives,
        workspacesBySeat: files,
      });
      await jsonFile(COACH_MEMORY_PATH, {
        blue: headCoachDebriefs.blue.nextMemory,
        red: headCoachDebriefs.red.nextMemory,
      });
      console.error(
        `[bo5 #${bo5}] Head Coach Debrief done: USA(${headCoachDebriefs.blue.coachModel} fb=${headCoachDebriefs.blue.fallbackUsed}) | ` +
          `CHN(${headCoachDebriefs.red.coachModel} fb=${headCoachDebriefs.red.fallbackUsed})`,
      );
    }

    const baseDebriefsBySeat = await buildSeatVodSummaries(engine, record, files,
      { bo5, seriesWinner, seriesScore: score, games, matches, diagnostics, evaluation }, history);

    let headCoachCodeReviews: Record<SeatId, SeatCodeReview> | undefined;
    if (useWarRoom && warRoomClient && headCoachDebriefs && process.env.BO5_SKIP_CODE_REVIEW !== '1') {
      currentGameNumber = 0;
      const playedChampionsBySeat = bySeat((s) => [...new Set(diagnostics.map((d) => d[s].championId))]);
      headCoachCodeReviews = await savedReview(join(seriesDir, 'coach-code-reviews.json'), runHeadCoachCodeReview, {
        bo5,
        client: warRoomClient,
        coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
        squadNames: { blue: 'USA', red: 'CHN' },
        workspacesBySeat: files,
        seatVodSummaries: baseDebriefsBySeat,
        debriefs: headCoachDebriefs,
        playedChampionsBySeat,
      });
      const blueOk = seatsForSide('blue').filter((s) => !headCoachCodeReviews![s].fallbackUsed).length;
      const redOk = seatsForSide('red').filter((s) => !headCoachCodeReviews![s].fallbackUsed).length;
      const suggestions = { strategy:0, control:0, program:0, unclassified:0 };
      for (const seat of SEAT_IDS) for (const item of headCoachCodeReviews[seat].bugs)
        suggestions[item.category ?? 'unclassified']++;
      console.error(
        `[bo5 #${bo5}] Head Coach Code Review done: USA(${blueOk}/5) | CHN(${redOk}/5) | unverifiedSuggestions=${JSON.stringify(suggestions)}`,
      );
    }

    const seatInputs = bySeat<EvolutionInput>((seatId) => {
      const results = diagnostics.map((d) => d[seatId]);
      const faults = results.flatMap((r, i) => matches[i]!.seats[r.physicalSeat].faults).slice(0, 8);
      const side = sideOf(seatId);
      const room = postBo5ReviewRoom?.[side] ?? gameReviewLogs.at(-1)?.[side];
      const coachDebrief = composeSeatDebrief(seatId, baseDebriefsBySeat[seatId], headCoachDebriefs, headCoachCodeReviews, room);
      return {
        seatId,
        generation: bo5,
        files: files[seatId],
        catalog,
        telemetry: evaluation.seats[seatId],
        faults,
        matches: results,
        unreachableFiles: workspaceDiagnostics(files[seatId]).unreachableFiles,
        topChampions: topChampions(recent.map((b) => b.seats[seatId].heroProficiency)).map((hero) => ({
          ...hero,
          kit: CATALOG_BY_SLUG.get(hero.championId)?.kit,
        })),
        coachDebrief,
        evolutionMode: 'full',
        ...(teamNotesBySquad[side] !== undefined ? { teamNotes: teamNotesBySquad[side] } : {}),
      };
    });

    bundle = {
      campaignId: CAMPAIGN_ID,
      bo5,
      seriesId,
      seriesWinner,
      seriesScore: score,
      games,
      matches,
      diagnostics,
      evaluation,
      seatInputs,
    };
    await jsonFile(simBundlePath(bo5), bundle);
  }

  const b1Done = existsSync(seatCkptPath(bo5, 'B1'));
  writeB1Debrief(dir, editingInput(bundle, 'B1'), bo5);

  const remotePending = REMOTE_SEATS.filter((s) => !existsSync(seatCkptPath(bo5, s)));
  const totalFaults = bundle.matches.reduce(
    (sum, m) => sum + SEAT_IDS.reduce((s2, id) => s2 + m.seats[id].faults.length, 0),
    0,
  );
  const minionBreaches = bundle.games.reduce((s, g) => s + g.health.minionOuterBreaches, 0);

  console.log(
    JSON.stringify({
      bo5,
      seriesId: bundle.seriesId,
      seriesWinner: bundle.seriesWinner,
      seriesScore: bundle.seriesScore,
      gamesPlayed: bundle.games.length,
      totalFaults,
      minionOuterBreaches: minionBreaches,
      b1Done,
      b1DebriefPath: join(dir, 'b1-debrief.md'),
      b1PromptPath: join(dir, 'b1-prompt.txt'),
      b1ReplyPath: join(dir, 'b1-reply.json'),
      remotePending,
    }),
  );
}

function createRemoteEvolutionProvider(
  bindings: ReturnType<typeof evolutionBindingsForSeats>,
  lastCallBySeat: Map<SeatId, ExternalApiCallRecord>,
): ExternalApiEvolutionProvider {
  return new ExternalApiEvolutionProvider({
    allowLiveApi: true,
    fetch: longTimeoutFetch,
    bindings,
    concurrency: 10,
    retries: 0,
    fastTransientRetries: 2,
    fastRetryBaseDelayMs: 3_500,
    timeoutMs: 0,
    idleTimeoutMs: 0,
    maxRequests: 5_000,
    maxTokens: 250_000_000,
    pruneHeroFiles: true,
    onCompletion: (call) => {
      if (SEAT_IDS.includes(call.slot as SeatId)) lastCallBySeat.set(call.slot as SeatId, call);
    },
  });
}

function diffChangedPaths(before: WorkspaceFiles, after: WorkspaceFiles): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed: string[] = [];
  for (const k of [...keys].sort()) {
    if (before[k] !== after[k]) changed.push(k);
  }
  return changed;
}

interface BehaviorRepair {
  original: SeatCheckpoint;
  evidence: string;
  dir: string;
}

// Only a human-reviewed, reproducible loss of control qualifies. Neither the
// match score nor a threshold on a telemetry counter starts this command.
async function cmdRepairBehavior(bo5: number, seatId: SeatId) {
  const dir = join(bo5CkptDir(bo5), 'behavior-' + seatId);
  if (generationPublished(bo5) || existsSync(join(dir, 'original.json'))) {
    throw new Error('This generation is already published or this repair has already started.');
  }
  const original = await readJson<SeatCheckpoint>(seatCkptPath(bo5, seatId));
  const request = await readJson<{
    campaignId: string; bo5: number; seatId: SeatId; version: string; evidence: string;
  }>(join(dir, 'request.json'));
  const calls = readLedger().filter(c => c.campaignId === CAMPAIGN_ID && c.bo5 === bo5 && c.seatId === seatId && !c.hotfix);
  if (original.seatId !== seatId || original.bo5 !== bo5 || original.generation !== bo5 ||
      original.repaired || original.rolledBack || calls.length !== 1 || calls[0]!.repairAttempt !== 0 ||
      !calls[0]!.smokeOk || calls[0]!.model !== original.model)
    throw new Error('Behavior repair needs a validated first submission with its one unused repair attempt.');
  if (request.campaignId !== CAMPAIGN_ID || request.bo5 !== bo5 || request.seatId !== seatId ||
      request.version !== workspaceVersion(original.revision.files, 'v' + bo5) || !request.evidence?.trim())
    throw new Error('Behavior evidence must match this exact private seat and candidate version.');
  await cmdEvolveRemote(bo5, [seatId], { original, evidence: request.evidence, dir });
}

async function acceptBehaviorRepair(bo5: number, seatId: SeatId) {
  if (generationPublished(bo5)) throw new Error('Cannot edit an already published generation.');
  const dir = join(bo5CkptDir(bo5), 'behavior-' + seatId);
  const path = seatCkptPath(bo5, seatId);
  const [original, candidate, current, review] = await Promise.all([
    readJson<SeatCheckpoint>(join(dir, 'original.json')), readJson<SeatCheckpoint>(join(dir, 'candidate.json')),
    readJson<SeatCheckpoint>(path), readJson<{
      campaignId: string; bo5: number; seatId: SeatId; from: string; to: string; replay: string; alternate: string;
    }>(join(dir, 'verification.json')),
  ]);
  if (review.campaignId !== CAMPAIGN_ID || review.bo5 !== bo5 || review.seatId !== seatId ||
      !review.replay?.trim() || !review.alternate?.trim() || !candidate.repaired || candidate.rolledBack ||
      [original, candidate, current].some(c => c.seatId !== seatId || c.generation !== bo5 || c.bo5 !== bo5) ||
      review.from !== workspaceVersion(original.revision.files, 'v' + bo5) ||
      review.to !== workspaceVersion(candidate.revision.files, 'v' + bo5) || review.to === review.from)
    throw new Error('Missing or mismatched replay verification for this seat and revision.');
  if (JSON.stringify(current) === JSON.stringify(candidate)) return;
  if (JSON.stringify(current) !== JSON.stringify(original)) throw new Error('The original submission changed during verification.');
  await jsonFile(path, candidate);
}

async function draftFeedback(bundle: Bo5SimBundle, input: EvolutionInput, files: WorkspaceFiles, requests: SeatQuery[]) {
  const result: string[] = [];
  const check = staticCheckWorkspace(files);
  result.push(check.ok ? 'Static check passed.' : formatStaticIssues(check.issues,8));
  result.push('Staged paths: '+(diffChangedPaths(input.files,files).join(', ') || 'none'));
  if (requests.some(q => q.op === 'diff_workspace')) {
    result.push(computeWorkspaceDiffs(input.files,files).map(d => d.unifiedDiff).join('\n').slice(0,5500));
  }
  for (const q of requests) {
    if (q.op === 'get_action_trace') {
      const trace = await privateTrace(bundle,input.seatId,q.game,q.tick);
      result.push('Scored G'+q.game+' own submitted orders [result frame,action] '+JSON.stringify(trace));
    }
    if (q.op === 'run_scenario' && check.ok) {
      const hero = CATALOG_BY_SLUG.get(q.champion);
      if (!hero) { result.push('No scenario for '+q.champion); continue; }
      const actions: unknown[] = [];
      const test = smokeTestWorkspaceScenarios(files,[hero],{seatId:input.seatId,
        observe: (name,step) => actions.push([name,step.action,step.faultKind])});
      result.push('Offline '+hero.slug+' '+JSON.stringify({actions,error:test.fault?.error}));
    }
    if (q.op === 'run_anomaly_clip' && check.ok) {
      const detected = collectSeatAnomalyWindows(bundle, input.seatId);
      const chosenGame = q.game ?? detected[0]?.gameNum ?? 1;
      const gameRec = bundle.games[chosenGame - 1];
      const report = bundle.matches[chosenGame - 1];
      const ordersBase = join(bo5CkptDir(bundle.bo5), 'game-' + chosenGame + '-orders');
      if (!gameRec || !report || !existsSync(ordersBase + '.json') || !existsSync(ordersBase + '.jsonl.gz')) {
        result.push('No recorded orders available for G' + chosenGame);
        continue;
      }
      const meta = await readJson<SavedOrders>(ordersBase + '.json');
      const { phys } = ownOrderIndex(meta, report, input.seatId);
      const defaultWin = detected.find(w => w.gameNum === chosenGame)?.window;
      const startTick = Math.max(
        0,
        Math.min(
          Math.max(0, report.durationTicks - 20),
          q.tick !== undefined ? q.tick - 1 : (defaultWin ? Math.max(0, defaultWin.from - 1) : Math.min(1200, Math.max(0, report.durationTicks - 160))),
        ),
      );
      const durationTicks = Math.min(
        600,
        Math.max(20, q.durationTicks ?? (defaultWin ? Math.max(60, defaultWin.to - defaultWin.from + 1) : 160)),
      );
      const recordedOrdersByTick = await loadRecordedOrdersJsonlGz(ordersBase + '.jsonl.gz', {
        upToTick: startTick + durationTicks + 2,
      });
      const clip = replaySeatAnomalyClip({
        seed: gameRec.seed,
        draft: gameRec.draft,
        playbooks: gameRec.playbooks,
        catalog: LOL_CATALOG,
        recordedOrdersByTick,
        candidateFiles: files,
        targetPhysicalSeat: phys,
        startTick,
        durationTicks,
        matchId: gameRec.matchId,
        campaignId: bundle.campaignId,
        generation: bundle.bo5,
        gameNumber: chosenGame,
      });
      result.push('Anomaly clip G' + chosenGame + ' [' + (startTick + 1) + '..' + (startTick + clip.ticks) + '] own fog-safe replay: ' + JSON.stringify(clip));
    }
  }
  if (check.ok && requests.some(q => q.op === 'run_scrim')) {
    const probe = await probeSeatWorkspaceLiveSim({ seatId:input.seatId, files, catalog:LOL_CATALOG,
      seed:bundle.games[0]!.seed, maxTicks: 3*60*TICK_RATE_HZ });
    result.push('Three-minute offline scrim, benchmark peers, review hints only: ' +
      JSON.stringify({ metrics:probe.metrics[input.seatId], failures:probe.failures }));
  }
  return result.join('\n').slice(0,16_000);
}

class SubmissionReceiptError extends Error {}

async function cmdEvolveRemote(bo5: number, seatsOverride?: readonly SeatId[], repair?: BehaviorRepair): Promise<void> {
  const targetSeats = repair ? [repair.original.seatId] : (seatsOverride ?? REMOTE_SEATS).filter(s => !existsSync(seatCkptPath(bo5, s)));
  if (generationPublished(bo5) || !targetSeats.length) {
    console.log(JSON.stringify({ bo5, status: 'already_checkpointed' }));
    return;
  }
  const bindings = evolutionBindingsForSeats(gatewayEndpoints(), targetSeats);

  const bundle = await readJson<Bo5SimBundle>(simBundlePath(bo5));
  const editing = bySeat(s => editingInput(bundle, s));
  // Fail before any paid seat calls if a common migration broke a workspace.
  for (const seat of SEAT_IDS) {
    const snapshot = SeatWorkspace.fromFiles(editing[seat].files);
    const issues = staticCheckWorkspace(snapshot.files);
    if (!issues.ok) throw new Error('Invalid editing baseline '+seat+': '+formatStaticIssues(issues.issues));
  }
  const lastCallBySeat = new Map<SeatId, ExternalApiCallRecord>();
  const extProvider = createRemoteEvolutionProvider(bindings, lastCallBySeat);

  const codexProvider = new CodexCliEvolutionProvider({
    model: B4_CODEX_MODEL,
    reasoningEffort: { evolve: 'medium', draft: 'medium', playbook: 'medium' },
    pruneHeroFiles: true,
  });

  const cursorCallBySeat = new Map<SeatId, CursorCliCallRecord>();
  const cursorProviders: Record<'B2' | 'B3', CursorCliEvolutionProvider> = {
    B2: new CursorCliEvolutionProvider({
      model: B2_CURSOR_MODEL,
      pruneHeroFiles: true,
      idleTimeoutMs: 180_000,
      retries: 2,
      onCompletion: (rec) => cursorCallBySeat.set('B2', rec),
    }),
    B3: new CursorCliEvolutionProvider({
      model: B3_CURSOR_MODEL,
      pruneHeroFiles: true,
      idleTimeoutMs: 180_000,
      retries: 2,
      onCompletion: (rec) => cursorCallBySeat.set('B3', rec),
    }),
  };
  const defaultSeatChannel = (s: SeatId): FourChannel =>
    s === 'B4' ? 'codex_subagent' : s === 'B2' || s === 'B3' ? 'cursor_cli' : classifyGatewayChannel(bindings[s]!.baseUrl);

  console.error(`[bo5 #${bo5}] Evolving ${targetSeats.length} seats via Cursor CLI (B2/B3) + Codex CLI (B4) + OpenRouter/OpenAI: [${targetSeats.join(',')}]`);

  const evolveOne = async (seatId: SeatId) => {
    // Leave the first submission untouched until the exact failing scene and
    // other matchups have been tested using the separate candidate.
    const ckptFile = repair ? join(repair.dir, 'candidate.json') : seatCkptPath(bo5, seatId);
    if (existsSync(ckptFile)) {
      console.error(`[bo5 #${bo5}] ${seatId} reused existing checkpoint`);
      return;
    }

    const baseInput: EvolutionInput = repair ? {
      ...editing[seatId], files: repair.original.revision.files, evolutionMode: 'quick',
      hotfixBudget: DEFAULT_QUICK_HOTFIX_BUDGET, coachDebrief: undefined,
    } : editing[seatId];
    let repairFeedback = repair?.evidence;
    if (repair && repairFeedback && !repairFeedback.includes('Control-Flow X-Ray')) {
      const detected = collectSeatAnomalyWindows(bundle, seatId).map(w => w.window).slice(0, 3);
      const xray = buildSeatControlXRay({ files: repair.original.revision.files, windows: detected });
      if (xray) repairFeedback = repairFeedback + '\n\n' + xray;
    }
    let failedSource: WorkspaceFiles | undefined;
    let queries: SeatQuery[] = [];
    let focus: string[] = [];
    const submitted = new Set(repair?.original.submittedPaths ?? repair?.original.changedFiles ?? []);
    let requestedDraft = false;
    let lastFault: { tick: number; kind: string; error: string } = { tick: 0, kind: 'runtime', error: 'unknown error' };
    let lastWasTransportErr = false;

    if (repair) writeFileSync(join(repair.dir, 'original.json'), JSON.stringify(repair.original), { flag: 'wx', mode: 0o600 });
    for (let attempt = repair ? 1 : 0; attempt <= (requestedDraft ? 2 : 1); attempt++) {
      const finalAttempt = requestedDraft ? 2 : 1;
      const startedAt = Date.now();
      let usedFallback = false;
      let channel: FourChannel = defaultSeatChannel(seatId);
      let modelUsed = PARTICIPANTS[seatId].modelId;
      lastCallBySeat.delete(seatId);
      cursorCallBySeat.delete(seatId);
      const submissionId = [CAMPAIGN_ID,bo5,seatId,repair ? 'behavior' : 'submit',attempt].join('/');
      const replyPath = join(dirname(ckptFile),'reply-'+seatId+'-'+attempt+'.json');
      const pending = replyPath+'.pending';
      // Keep the provider response before parsing or simulation. A restart
      // can replay a failed edit and its repair without repeating either bill.
      const exchange = async (prompt:string, send:()=>Promise<string>) => {
        const digest = createHash('sha256').update(submissionId).update(prompt).digest('hex');
        if (existsSync(replyPath)) {
          const saved = await readJson<{
            digest:string;
            reply:string;
            meta?:ExternalApiCallRecord;
            cursorMeta?:CursorCliCallRecord;
            usedFallback:boolean;
          }>(replyPath);
          if (saved.digest !== digest) throw new SubmissionReceiptError('Saved seat reply belongs to a different input: '+submissionId);
          if (saved.meta) lastCallBySeat.set(seatId,saved.meta);
          if (saved.cursorMeta) cursorCallBySeat.set(seatId,saved.cursorMeta);
          usedFallback = saved.usedFallback;
          return saved.reply;
        }
        if (existsSync(pending)) throw new SubmissionReceiptError('Check unresolved seat request before retrying '+submissionId);
        writeFileSync(pending,digest,{flag:'wx',mode:0o600});
        const reply = await send();
        try {
          await jsonFile(replyPath,{
            digest,
            reply,
            meta:lastCallBySeat.get(seatId),
            cursorMeta:cursorCallBySeat.get(seatId),
            usedFallback,
          });
          rmSync(pending);
        } catch (cause) { throw new SubmissionReceiptError('Failed to save seat response '+submissionId,{cause}); }
        return reply;
      };
      const input: EvolutionInput = {
        ...baseInput, files: failedSource ?? baseInput.files, editor: { allowDraft: attempt === 0 && !requestedDraft, queries, focus, exchange },
        repairFeedback: failedSource ? repairFeedback +
          '\nThis private draft includes the staged changes shown below. Review them before submitting. You may revise them. The entire workspace will be validated.' : repairFeedback,
      };

      try {
        lastWasTransportErr = false;
        let revision: SeatRevision;
        if (seatId === 'B2' || seatId === 'B3') {
          const cursorModel = seatId === 'B2' ? B2_CURSOR_MODEL : B3_CURSOR_MODEL;
          const cursorBackupModel = seatId === 'B2' ? B2_CURSOR_BACKUP_MODEL : B3_CURSOR_BACKUP_MODEL;
          try {
            revision = await cursorProviders[seatId].evolveSeat(input);
            channel = 'cursor_cli';
            modelUsed = `cursor/${cursorModel}`;
          } catch (cursorErr) {
            if (cursorErr instanceof SubmissionReceiptError || existsSync(replyPath) ||
                cursorErr instanceof SeatDraftError || cursorErr instanceof PatchSearchError ||
                cursorErr instanceof WorkspaceFormatError || cursorErr instanceof WorkspaceQuotaError) throw cursorErr;
            rmSync(pending, { force: true });
            console.warn(
              `[bo5 #${bo5}] ${seatId} Cursor CLI (${cursorModel}) timed out/failed (${cursorErr instanceof Error ? cursorErr.message.slice(0, 140) : String(cursorErr)}); retrying native Cursor CLI (${cursorBackupModel})...`,
            );
            const backupCursor = new CursorCliEvolutionProvider({
              model: cursorBackupModel,
              pruneHeroFiles: true,
              idleTimeoutMs: 180_000,
              retries: 1,
              onCompletion: (rec) => cursorCallBySeat.set(seatId, rec),
            });
            try {
              revision = await backupCursor.evolveSeat(input);
              channel = 'cursor_cli';
              modelUsed = `cursor/${cursorBackupModel}`;
            } catch (backupErr) {
              if (backupErr instanceof SubmissionReceiptError || existsSync(replyPath) ||
                  backupErr instanceof SeatDraftError || backupErr instanceof PatchSearchError ||
                  backupErr instanceof WorkspaceFormatError || backupErr instanceof WorkspaceQuotaError) throw backupErr;
              rmSync(pending, { force: true });
              const cursorThirdModel = seatId === 'B2' ? 'grok-4.7-medium-fast' : 'claude-opus-5-5-high';
              console.warn(
                `[bo5 #${bo5}] ${seatId} Cursor CLI backup (${cursorBackupModel}) failed; retrying native Cursor CLI fast lane (${cursorThirdModel}) [HTTP downgrade disabled]...`,
              );
              const thirdCursor = new CursorCliEvolutionProvider({
                model: cursorThirdModel,
                pruneHeroFiles: true,
                idleTimeoutMs: 240_000,
                retries: 1,
                onCompletion: (rec) => cursorCallBySeat.set(seatId, rec),
              });
              revision = await thirdCursor.evolveSeat(input);
              channel = 'cursor_cli';
              modelUsed = `cursor/${cursorThirdModel}`;
            }
          }
        } else if (seatId === 'B4') {
          try {
            revision = await codexProvider.evolveSeat(input);
            channel = 'codex_subagent';
          } catch (codexErr) {
            if (codexErr instanceof SubmissionReceiptError || existsSync(replyPath) ||
                codexErr instanceof SeatDraftError || codexErr instanceof PatchSearchError ||
                codexErr instanceof WorkspaceFormatError || codexErr instanceof WorkspaceQuotaError) throw codexErr;
            if (!bindings.B4) throw codexErr;
            rmSync(pending,{force:true});
            console.warn(
              `[bo5 #${bo5}] B4 Codex subagent failed (${codexErr instanceof Error ? codexErr.message.slice(0, 120) : String(codexErr)}); falling back to HTTP gateway ${B4_CODEX_MODEL}...`,
            );
            usedFallback = true;
            revision = await extProvider.evolveSeat(input);
          }
        } else {
          revision = await extProvider.evolveSeat(input);
        }

        const callMeta = lastCallBySeat.get(seatId);
        const cursorMeta = cursorCallBySeat.get(seatId);
        if (callMeta) {
          channel = classifyGatewayChannel(callMeta.baseUrl);
          modelUsed = callMeta.model;
          usedFallback = usedFallback || callMeta.usedFallback;
        } else if (cursorMeta) {
          channel = 'cursor_cli';
          modelUsed = `cursor/${cursorMeta.model}`;
        }
        const effMeta = callMeta ?? (cursorMeta ? {
          latencyMs: cursorMeta.latencyMs,
          promptTokens: cursorMeta.promptTokens,
          completionTokens: cursorMeta.completionTokens,
          reasoningTokens: undefined,
          totalTokens: cursorMeta.totalTokens,
          costUsd: 0,
        } : undefined);

        const enforcedFiles = enforceWorkspaceNotesPolicy(baseInput.files, revision.files, baseInput.teamNotes);
        for (const p of revision.submittedPaths ?? []) submitted.add(p);
        if (revision.draftQueries) {
          queries = revision.draftQueries;
          failedSource = enforcedFiles;
          focus = diffChangedPaths(baseInput.files,failedSource);
          repairFeedback = await draftFeedback(bundle,baseInput,failedSource,queries);
          requestedDraft = true;
          await jsonFile(join(bo5CkptDir(bo5),'draft-'+seatId+'.json'), {
            bo5,seatId,model:modelUsed,queries,feedback:repairFeedback,files:failedSource,
          });
          appendLedger({
            submissionId,ts:new Date().toISOString(), campaignId:CAMPAIGN_ID,bo5,generation:bo5,seatId,channel,
            model:modelUsed,usedFallback,repairAttempt:attempt,phase:'draft',smokeOk:false,rolledBack:false,
            latencyMs:effMeta?.latencyMs ?? Date.now()-startedAt,promptTokens:effMeta?.promptTokens,
            completionTokens:effMeta?.completionTokens,reasoningTokens:effMeta?.reasoningTokens,
            totalTokens:effMeta?.totalTokens,costUsd:effMeta?.costUsd,workspaceBytes:workspaceBytes(failedSource),
          });
          continue;
        }
        if (repair) {
          const scope = measureCodeHotfixScope(baseInput.files, enforcedFiles);
          if (!scope.changedCodeFiles || scope.changedCodeFiles > DEFAULT_QUICK_HOTFIX_BUDGET.maxCodeFiles ||
              scope.changedCodeLines > DEFAULT_QUICK_HOTFIX_BUDGET.maxChangedLines)
            throw new Error(`Behavior repair exceeded scope or made no change (${scope.changedCodeFiles} files, ${scope.changedCodeLines} lines).`);
        }
        const workspace = SeatWorkspace.fromFiles(enforcedFiles);
        const peerFilesBySeat = bySeat((s) => editing[s].files);
        const curSeriesSeed = gameSeedFor(BASE_SEED, bo5 * 100, true);
        const nextSeriesSeed = gameSeedFor(BASE_SEED, (bo5 + 1) * 100, true);
        const check = await validateCandidateWorkspace(workspace, baseInput, seatId, {
          peerFilesBySeat,
          seed: gameSeedFor(nextSeriesSeed + 77_000, 1, true),
          extraSeeds: [
            gameSeedFor(nextSeriesSeed + 77_000, 2, true),
            gameSeedFor(curSeriesSeed + 77_000, 1, true),
          ],
        });
        const bytes = workspaceBytes(workspace.files);

        if (check.ok) {
          const changedFiles = diffChangedPaths(editing[seatId].files, workspace.files);
          const ckpt: SeatCheckpoint = {
            seatId,
            bo5,
            generation: bo5,
            channel,
            revision: { summary: revision.summary, expression: revision.expression, files: workspace.files },
            submittedPaths: [...submitted],
            probeReview: check.probeReview,
            repaired: attempt > (requestedDraft ? 1 : 0),
            rolledBack: false,
            usedFallback,
            model: modelUsed,
            workspaceBytes: bytes,
            changedFiles,
          };
          appendLedger({
            submissionId,
            ts: new Date().toISOString(),
            campaignId: CAMPAIGN_ID,
            bo5,
            generation: bo5,
            seatId,
            channel,
            model: modelUsed,
            usedFallback,
            repairAttempt: attempt,
            phase: repair ? 'behavior' : 'submit',
            smokeOk: true,
            rolledBack: false,
            latencyMs: effMeta?.latencyMs ?? Date.now() - startedAt,
            promptTokens: effMeta?.promptTokens,
            completionTokens: effMeta?.completionTokens,
            reasoningTokens: effMeta?.reasoningTokens,
            totalTokens: effMeta?.totalTokens,
            costUsd: effMeta?.costUsd,
            workspaceBytes: bytes,
          });
          await jsonFile(ckptFile, ckpt);
          console.error(
            `[bo5 #${bo5}] ${seatId} [${channel}] (${modelUsed}${usedFallback ? ' FB' : ''}) OK attempt=${attempt} ` +
              `changed=${changedFiles.length} bytes=${bytes} smoke=${check.testedChampions}h cost=${effMeta?.costUsd?.toFixed(4) ?? '0.0000'}`,
          );
          return;
        }

        lastFault = { tick: check.tick, kind: check.kind, error: check.error };
        repairFeedback = `Candidate smoke/validation failed at tick ${lastFault.tick} (${lastFault.kind}): ${lastFault.error}`;
        if (attempt < finalAttempt) {
          failedSource = workspace.files;
          focus = diffChangedPaths(baseInput.files,workspace.files);
          repairFeedback += '\n' + await draftFeedback(bundle,baseInput,failedSource,[{op:'diff_workspace'}]);
        }
        appendLedger({
          submissionId,
          ts: new Date().toISOString(),
          campaignId: CAMPAIGN_ID,
          bo5,
          generation: bo5,
          seatId,
          channel,
          model: modelUsed,
          usedFallback,
          repairAttempt: attempt,
          phase: repair ? 'behavior' : 'submit',
          failureKind: lastFault.kind,
          smokeOk: false,
          rolledBack: !repair && attempt >= finalAttempt,
          latencyMs: effMeta?.latencyMs ?? Date.now() - startedAt,
          promptTokens: effMeta?.promptTokens,
          completionTokens: effMeta?.completionTokens,
          reasoningTokens: effMeta?.reasoningTokens,
          totalTokens: effMeta?.totalTokens,
          costUsd: effMeta?.costUsd,
          workspaceBytes: bytes,
          error: repairFeedback.slice(0, 300),
        });
        console.warn(
          `[bo5 #${bo5}] ${seatId} smoke failed attempt=${attempt}: ${lastFault.kind} ${lastFault.error.slice(0, 140)}`,
        );
      } catch (err) {
        if (err instanceof SubmissionReceiptError || (err as NodeJS.ErrnoException)?.code && !(err instanceof WorkspaceFormatError) &&
            ['ENOSPC','EACCES','EROFS','EIO','EEXIST','ENOENT'].includes((err as NodeJS.ErrnoException).code!)) throw err;
        const callMeta = lastCallBySeat.get(seatId);
        const cursorMeta = cursorCallBySeat.get(seatId);
        if (callMeta) {
          channel = classifyGatewayChannel(callMeta.baseUrl);
          modelUsed = callMeta.model;
          usedFallback = usedFallback || callMeta.usedFallback;
        } else if (cursorMeta) {
          channel = 'cursor_cli';
          modelUsed = `cursor/${cursorMeta.model}`;
        }
        const errMeta = callMeta ?? (cursorMeta ? {
          latencyMs: cursorMeta.latencyMs,
          promptTokens: cursorMeta.promptTokens,
          completionTokens: cursorMeta.completionTokens,
          reasoningTokens: undefined,
          totalTokens: cursorMeta.totalTokens,
          costUsd: 0,
        } : undefined);
        const msg = err instanceof Error ? err.message : String(err);
        const isTransportErr =
          /cursor-agent failed|cursor-agent stream ended prematurely|Transient model HTTP|Model HTTP|SSE stream idle timeout|Request total timeout|fetch failed|aborted|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|budget exhausted|empty response|no content|rate limit|HTTP (429|500|502|503|504)/i.test(
            msg,
          );
        lastWasTransportErr = isTransportErr;
        const deferB1ToAgy = seatId === 'B1' && isTransportErr;
        lastFault = {
          tick: 0,
          kind: isTransportErr ? 'transport' : err instanceof PatchSearchError || err instanceof SeatDraftError ||
            /edit range|line address|patch missing file/i.test(msg) ? 'patch' :
            err instanceof WorkspaceQuotaError ? 'memory' : 'format',
          error: msg,
        };
        repairFeedback = isTransportErr ? 'Model transport failed.' :
          `Submission rejected (${lastFault.kind}): ${msg}` +
          (err instanceof PatchSearchError
            ? '\n' + err.retryHint
            : '');
        if (err instanceof SeatDraftError && attempt < finalAttempt) {
          failedSource = err.files;
          const staged = diffChangedPaths(baseInput.files,failedSource);
          for (const p of staged) submitted.add(p);
          focus = [...err.rejected,...staged];
          repairFeedback = 'Files reset to their original revision: '+err.rejected.join(', ')+'\n'+err.feedback+
            '\n'+await draftFeedback(bundle,baseInput,failedSource,[{op:'diff_workspace'}]);
        }
        appendLedger({
          submissionId,
          ts: new Date().toISOString(),
          campaignId: CAMPAIGN_ID,
          bo5,
          generation: bo5,
          seatId,
          channel,
          model: modelUsed,
          usedFallback,
          repairAttempt: attempt,
          phase: repair ? 'behavior' : 'submit',
          failureKind: lastFault.kind,
          smokeOk: false,
          rolledBack: repair || deferB1ToAgy ? false : attempt >= finalAttempt || isTransportErr,
          latencyMs: errMeta?.latencyMs ?? Date.now() - startedAt,
          promptTokens: errMeta?.promptTokens,
          completionTokens: errMeta?.completionTokens,
          reasoningTokens: errMeta?.reasoningTokens,
          totalTokens: errMeta?.totalTokens,
          costUsd: errMeta?.costUsd,
          workspaceBytes: workspaceBytes(baseInput.files),
          error: msg.slice(0, 300),
        });
        console.warn(`[bo5 #${bo5}] ${seatId} error attempt=${attempt}: ${msg.slice(0, 180)}`);
        if (isTransportErr) break;
      }
      if (attempt < finalAttempt && failedSource) {
        await jsonFile(join(bo5CkptDir(bo5), 'failed-source-' + seatId + '.json'), {
          bo5, seatId, model: modelUsed, fault: lastFault, files: failedSource,
        });
      }
    }

    if (repair) {
      await jsonFile(join(repair.dir, 'failure.json'), lastFault);
      throw new Error(`Behavior repair failed for ${seatId}. The original checkpoint has been preserved.`);
    }
    if (seatId === 'B1' && lastWasTransportErr) {
      console.warn(
        `[bo5 #${bo5}] B1_NEEDS_AGY_FALLBACK: OpenAI-compatible gateway google/gemini-4-neon failed (${lastFault.error.slice(0, 160)}); ` +
          `leaving seat-B1.json unwritten for AGY subagent fallback -> validate-b1.`,
      );
      return;
    }

    const rollbackCkpt: SeatCheckpoint = {
      seatId,
      bo5,
      generation: bo5,
      channel: defaultSeatChannel(seatId),
      revision: {
        files: baseInput.files,
        expression: 'cry',
        summary: `BO5 #${bo5} 提交未通过（${lastFault.kind}），沿用本轮编辑前版本。\n${lastFault.error.slice(0, 120)}`,
      },
      smokeFault: lastFault,
      repaired: false,
      rolledBack: true,
      usedFallback: false,
      model: PARTICIPANTS[seatId].modelId,
      workspaceBytes: workspaceBytes(baseInput.files),
      changedFiles: [],
    };
    await jsonFile(ckptFile, rollbackCkpt);
    console.warn(`[bo5 #${bo5}] ${seatId} ROLLED BACK (${lastFault.kind})`);
  };

  const settled = await Promise.allSettled(targetSeats.map(seat =>
    withRoundLock(bo5,'submission-'+seat,()=>evolveOne(seat))));
  for (const result of settled) if (result.status === 'rejected') throw result.reason;
}

async function cmdSpecialistBootcamp(bo5: number, seatsOverride?: readonly SeatId[]): Promise<void> {
  if (generationPublished(bo5)) {
    console.log(JSON.stringify({ bo5, status: 'already_committed' }));
    return;
  }
  const allTargets = seatsOverride ?? SEAT_IDS;
  const targetSeats = allTargets.filter(
    (s) => existsSync(seatCkptPath(bo5, s)) && !existsSync(join(bo5CkptDir(bo5), `bootcamp-${s}.json`)),
  );
  if (!targetSeats.length) {
    console.log(JSON.stringify({ bo5, status: 'bootcamp_already_done' }));
    return;
  }
  const bindings = evolutionBindingsForSeats(gatewayEndpoints(), targetSeats);
  const bundle = await readJson<Bo5SimBundle>(simBundlePath(bo5));
  const editing = bySeat((s) => editingInput(bundle, s));
  const history = existsSync(BO5_HISTORY_PATH)
    ? await readJson<Bo5HistoryState>(BO5_HISTORY_PATH)
    : undefined;
  const lastCallBySeat = new Map<SeatId, ExternalApiCallRecord>();
  const extProvider = createRemoteEvolutionProvider(bindings, lastCallBySeat);
  const codexProvider = new CodexCliEvolutionProvider({
    model: B4_CODEX_MODEL,
    reasoningEffort: { evolve: 'medium', draft: 'medium', playbook: 'medium' },
    pruneHeroFiles: true,
  });
  const cursorCallBySeat = new Map<SeatId, CursorCliCallRecord>();
  const cursorProviders: Record<'B2' | 'B3', CursorCliEvolutionProvider> = {
    B2: new CursorCliEvolutionProvider({
      model: B2_CURSOR_MODEL,
      pruneHeroFiles: true,
      idleTimeoutMs: 180_000,
      retries: 2,
      onCompletion: (rec) => cursorCallBySeat.set('B2', rec),
    }),
    B3: new CursorCliEvolutionProvider({
      model: B3_CURSOR_MODEL,
      pruneHeroFiles: true,
      idleTimeoutMs: 180_000,
      retries: 2,
      onCompletion: (rec) => cursorCallBySeat.set('B3', rec),
    }),
  };

  console.error(`[bo5 #${bo5}] Running 1B Symmetric Offline Specialist Bootcamp for [${targetSeats.join(',')}]...`);

  const runSeatBootcamp = async (seatId: SeatId) => {
    const bootDonePath = join(bo5CkptDir(bo5), `bootcamp-${seatId}.json`);
    if (existsSync(bootDonePath)) return;
    const origCkpt = await readJson<SeatCheckpoint>(seatCkptPath(bo5, seatId));
    const startFiles = origCkpt.revision.files;
    const role = roleOf(seatId);
    const existingSpecs = new Set(
      Object.keys(startFiles)
        .filter((p) => p.startsWith('heroes/') && p.endsWith('.js'))
        .map((p) => p.slice(7, -3)),
    );
    const remBytes = WORKSPACE_LIMIT_BYTES - workspaceBytes(startFiles);
    if (existingSpecs.size >= 18 || remBytes < 14_000) {
      await jsonFile(bootDonePath, { bo5, seatId, skipped: true, existingCount: existingSpecs.size, remBytes });
      console.error(`[bo5 #${bo5}] Bootcamp ${seatId} skipped (already ${existingSpecs.size} specialists, rem=${remBytes}B)`);
      return;
    }

    const playedCounts = new Map<string, number>();
    for (const [k, v] of Object.entries(history?.seatChampionStats ?? {})) {
      if (k.startsWith(`${seatId}:`)) {
        const slug = k.slice(seatId.length + 1);
        playedCounts.set(slug, (playedCounts.get(slug) ?? 0) + v.games);
      }
    }
    for (const m of bundle.seatInputs[seatId].matches ?? []) {
      playedCounts.set(m.championId, (playedCounts.get(m.championId) ?? 0) + 3);
    }
    const candidates = [
      ...[...playedCounts.entries()].sort((a, b) => b[1] - a[1]).map(([slug]) => slug),
      ...SCRIM_LAB_SPOTLIGHT_BY_ROLE[role],
      ...LOL_CATALOG.filter((h) => (lolLaneAffinity(h.slug, role) ?? 0) >= 80).map((h) => h.slug),
    ];
    const targetSlugs: string[] = [];
    for (const slug of candidates) {
      if (targetSlugs.length >= 3 || existingSpecs.size + targetSlugs.length >= 18) break;
      if (existingSpecs.has(slug) || targetSlugs.includes(slug)) continue;
      if (!CATALOG_BY_SLUG.has(slug) || (lolLaneAffinity(slug, role) ?? 0) < 60) continue;
      targetSlugs.push(slug);
    }
    if (!targetSlugs.length) {
      await jsonFile(bootDonePath, { bo5, seatId, skipped: true, reason: 'no_missing_candidates' });
      return;
    }

    const sampleExisting = Object.entries(startFiles)
      .filter(([p, s]) => p.startsWith('heroes/') && p.endsWith('.js') && s.length >= 250 && s.length <= 2600)
      .sort((a, b) => a[1].length - b[1].length)[0];

    const specBriefs = targetSlugs.map((slug) => {
      const h = CATALOG_BY_SLUG.get(slug)!;
      const slots = (['Q', 'W', 'E', 'R'] as const)
        .map((k) => {
          const sk = h.kit[k];
          const prims = sk.primitives
            .map((p) => `${p.id}${ 'range' in p && p.range ? `@${p.range}` : '' }${ 'radius' in p && p.radius ? `(r=${p.radius})` : '' }`)
            .join('+');
          return `${k}[${sk.targeting}:${prims}${sk.resetsAutoAttack ? ',AA-reset' : ''}]`;
        })
        .join(' ');
      return `- heroes/${slug}.js (${h.class}, attackRange=${h.baseStats.attackRange}, resource=${h.resourceType ?? 'mana'}): ${slots}`;
    });

    const bootDebrief = [
      `=== [1B OFFLINE SPECIALIST BOOTCAMP — SEAT ${seatId} (${role})] ===`,
      `Your workspace currently has ${existingSpecs.size} specialist modules (${Math.round(remBytes / 1024)} KiB free quota).`,
      `MISSION THIS TURN: Author concise, battle-ready specialist micro modules (${targetSlugs.map((s) => `heroes/${s}.js`).join(', ')}, ~1.0–2.4 KiB each) using {path:"heroes/<slug>.js",source:"module.exports = (f, flow) => { ... };"} so your Fearless BO5 champion pool no longer falls back to generic casts!`,
      `Target champions to implement now:`,
      ...specBriefs,
      `STRICT ENGINEERING RULES:`,
      `1. Keep all existing working core files intact (do NOT bloat or destabilize core modules; specialists.js updates automatically when you add heroes/<slug>.js!).`,
      `2. Only call properties/methods that ACTUALLY exist on your own teamfight.js \`f\` object (check teamfight.js return object and your own existing specialist example below!). Never invent non-existent SDK methods or swallow exceptions.`,
      `3. Respect champion geometry & role safety: ranged carries/mages (attackRange >= 400) must NEVER P07-dash/blink 0-distance onto an enemy's position into melee crowds (use P07 to kite/reposition to safe attack spacing or isolated low-HP execute); ring/delayed AoEs must lead/offset properly.`,
      sampleExisting
        ? `\nReference example from YOUR OWN workspace (${sampleExisting[0]}):\n${sampleExisting[1]}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    const baseBootInput: EvolutionInput = {
      ...editing[seatId],
      files: startFiles,
      coachDebrief: bootDebrief,
      topChampions: [
        ...targetSlugs.map((slug) => ({
          championId: slug,
          picks: 3,
          wins: 1,
          winRate: 0.33,
          kit: CATALOG_BY_SLUG.get(slug)?.kit,
        })),
        ...(editing[seatId].topChampions ?? []),
      ],
    };

    let failedSource: WorkspaceFiles | undefined;
    let repairFeedback: string | undefined;
    for (let attempt = 0; attempt <= 1; attempt++) {
      const startedAt = Date.now();
      let usedFallback = false;
      let channel: FourChannel =
        seatId === 'B4' ? 'codex_subagent' : seatId === 'B2' || seatId === 'B3' ? 'cursor_cli' : classifyGatewayChannel(bindings[seatId]!.baseUrl);
      let modelUsed = PARTICIPANTS[seatId].modelId;
      lastCallBySeat.delete(seatId);
      cursorCallBySeat.delete(seatId);
      const input: EvolutionInput = {
        ...baseBootInput,
        files: failedSource ?? startFiles,
        editor: { allowDraft: false, queries: [], focus: targetSlugs.map((s) => `heroes/${s}.js`) },
        repairFeedback,
      };
      try {
        let revision: SeatRevision;
        if (seatId === 'B2' || seatId === 'B3') {
          revision = await cursorProviders[seatId].evolveSeat(input);
          channel = 'cursor_cli';
        } else if (seatId === 'B4') {
          revision = await codexProvider.evolveSeat(input);
          channel = 'codex_subagent';
        } else {
          revision = await extProvider.evolveSeat(input);
        }
        const callMeta = lastCallBySeat.get(seatId);
        const cursorMeta = cursorCallBySeat.get(seatId);
        if (callMeta) {
          channel = classifyGatewayChannel(callMeta.baseUrl);
          modelUsed = callMeta.model;
          usedFallback = callMeta.usedFallback;
        } else if (cursorMeta) {
          channel = 'cursor_cli';
          modelUsed = `cursor/${cursorMeta.model}`;
        }
        const enforcedFiles = enforceWorkspaceNotesPolicy(startFiles, revision.files, baseBootInput.teamNotes);
        const workspace = SeatWorkspace.fromFiles(enforcedFiles);
        const peerFilesBySeat = bySeat((s) => (s === seatId ? workspace.files : editing[s].files));
        const nextSeriesSeed = gameSeedFor(BASE_SEED, (bo5 + 1) * 100, true);
        const check = await validateCandidateWorkspace(workspace, baseBootInput, seatId, {
          peerFilesBySeat,
          seed: gameSeedFor(nextSeriesSeed + 88_000, 1, true),
          extraSeeds: [gameSeedFor(nextSeriesSeed + 88_000, 2, true)],
        });
        if (check.ok) {
          const addedSpecs = Object.keys(workspace.files)
            .filter((p) => p.startsWith('heroes/') && p.endsWith('.js') && !Object.hasOwn(startFiles, p))
            .map((p) => p.slice(7, -3));
          const totalChanged = diffChangedPaths(editing[seatId].files, workspace.files);
          const bytes = workspaceBytes(workspace.files);
          const mergedCkpt: SeatCheckpoint = {
            ...origCkpt,
            channel: origCkpt.rolledBack ? channel : origCkpt.channel,
            model: origCkpt.rolledBack ? modelUsed : origCkpt.model,
            rolledBack: false,
            usedFallback: origCkpt.usedFallback || usedFallback,
            workspaceBytes: bytes,
            changedFiles: totalChanged,
            probeReview: check.probeReview,
            revision: {
              ...origCkpt.revision,
              files: workspace.files,
              summary: `${origCkpt.revision.summary} [1B专精补课+${addedSpecs.length}: ${addedSpecs.join(',') || '精修'}]`.slice(0, 480),
            },
          };
          appendLedger({
            submissionId: `${CAMPAIGN_ID}/${bo5}/${seatId}/bootcamp/${attempt}`,
            ts: new Date().toISOString(),
            campaignId: CAMPAIGN_ID,
            bo5,
            generation: bo5,
            seatId,
            channel,
            model: modelUsed,
            usedFallback,
            repairAttempt: attempt,
            phase: 'submit',
            smokeOk: true,
            rolledBack: false,
            latencyMs: callMeta?.latencyMs ?? cursorMeta?.latencyMs ?? Date.now() - startedAt,
            promptTokens: callMeta?.promptTokens ?? cursorMeta?.promptTokens,
            completionTokens: callMeta?.completionTokens ?? cursorMeta?.completionTokens,
            reasoningTokens: callMeta?.reasoningTokens,
            totalTokens: callMeta?.totalTokens ?? cursorMeta?.totalTokens,
            costUsd: callMeta?.costUsd ?? 0,
            workspaceBytes: bytes,
          });
          await jsonFile(seatCkptPath(bo5, seatId), mergedCkpt);
          await jsonFile(bootDonePath, { bo5, seatId, ok: true, targetSlugs, addedSpecs, bytes });
          console.error(
            `[bo5 #${bo5}] Bootcamp ${seatId} [${channel}] OK attempt=${attempt} added=[${addedSpecs.join(',')}] bytes=${bytes} smoke=${check.testedChampions}h`,
          );
          return;
        }
        failedSource = workspace.files;
        repairFeedback = `Bootcamp smoke failed at tick ${check.tick} (${check.kind}): ${check.error}`;
        console.warn(`[bo5 #${bo5}] Bootcamp ${seatId} smoke failed attempt=${attempt}: ${repairFeedback.slice(0, 140)}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        repairFeedback = `Bootcamp submission rejected: ${msg}`;
        console.warn(`[bo5 #${bo5}] Bootcamp ${seatId} error attempt=${attempt}: ${msg.slice(0, 160)}`);
      }
    }
    await jsonFile(bootDonePath, { bo5, seatId, ok: false, targetSlugs, preservedOriginal: true });
    console.warn(`[bo5 #${bo5}] Bootcamp ${seatId} preserved validated evolve-all checkpoint.`);
  };

  const settled = await Promise.allSettled(
    targetSeats.map((seat) => withRoundLock(bo5, 'bootcamp-' + seat, () => runSeatBootcamp(seat))),
  );
  for (const r of settled) if (r.status === 'rejected') throw r.reason;
}

type PreflightObservation = Parameters<NonNullable<Parameters<typeof preflightTenSeatRoster>[0]['observe']>>[0];

/** Samples one seat every 5 s while it is alive inside its own fountain center, keeping the longest stretch. */
function createFountainStallTracer(seatId: SeatId) {
  const radius = RIFT_MAP_SPEC.bases.blue.fountain.radius / 4;
  const clock = (tick: number) => {
    const sec = Math.floor(tick / TICK_RATE_HZ);
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  };
  let lines: string[] = [];
  let startTick = -1;
  let game = 0;
  let lastTick = 0;
  let longest: { game: number; startTick: number; endTick: number; lines: string[] } | undefined;
  const close = () => {
    if (startTick >= 0 && (!longest || lastTick - startTick > longest.endTick - longest.startTick))
      longest = { game, startTick, endTick: lastTick, lines };
    lines = [];
    startTick = -1;
  };
  return {
    observe({ game: g, trainingSeat, ctx, action }: PreflightObservation) {
      if (trainingSeat !== seatId) return;
      if (g !== game) {
        close();
        game = g;
      }
      const { self } = ctx;
      const fountain = RIFT_MAP_SPEC.bases[sideOf(self.seatId)].fountain.center;
      const gap = Math.hypot(self.position.x - fountain.x, self.position.y - fountain.y);
      if (self.hp <= 0 || gap > radius || ctx.tick < 200) {
        close();
        return;
      }
      lastTick = ctx.tick;
      if (startTick < 0) startTick = ctx.tick;
      if ((ctx.tick - startTick) % 100 !== 0) return;
      const enemies = ctx.sense.visibleEnemies
        .filter((e) => e.hp > 0)
        .map((e) => ({ id: e.championId, gap: Math.hypot(e.position.x - self.position.x, e.position.y - self.position.y) }))
        .sort((a, b) => a.gap - b.gap);
      const nearest = enemies[0] ? `${enemies[0].id} at ${Math.round(enemies[0].gap)}u (${enemies.length} visible)` : 'none visible';
      lines.push(
        `${clock(ctx.tick)} hp ${Math.round((100 * self.hp) / self.maxHp)}%, ${Math.round(gap)}u from fountain center | ` +
          `nearest enemy: ${nearest} | onTick returned ${JSON.stringify(action).slice(0, 220)}`,
      );
    },
    format(maxLines = 12): string | undefined {
      close();
      if (!longest) return undefined;
      const { lines: all } = longest;
      const picked =
        all.length <= maxLines
          ? all
          : Array.from({ length: maxLines }, (_, i) => all[Math.round((i * (all.length - 1)) / (maxLines - 1))]!);
      return `game ${longest.game}, ${clock(longest.startTick)}-${clock(longest.endTick)}:\n` + picked.map((l) => '  ' + l).join('\n');
    },
  };
}

/**
 * Pre-series hotfix: when Gate 3 blocks BO5 #bo5 on one seat's published code, that seat's own model gets one
 * quick-hotfix turn (two attempts) with the preflight failure and its own stall trace. Passing code replaces the
 * seat in the published source generation; the original stays in the vault's snapshots/gen-<source> copy.
 */
async function cmdRepairSeat(bo5: number, seatId: SeatId): Promise<void> {
  if (seatId === 'B4') throw new Error('repair-seat only supports HTTP/Cursor-routed seats (B4 evolves through Codex CLI)');
  const sourceGen = bo5 - 1;
  if (!generationPublished(sourceGen)) throw new Error(`Generation ${sourceGen} is not published`);
  if (generationPublished(bo5) || existsSync(simBundlePath(bo5))) throw new Error(`BO5 #${bo5} has already been played`);
  const hotfixPath = join(bo5CkptDir(bo5), `gate3-hotfix-${seatId}.json`);
  if (existsSync(hotfixPath)) {
    console.log(JSON.stringify({ bo5, seatId, status: 'already_attempted', hotfixPath }));
    return;
  }

  const engine = createEngine();
  const genDir = join(CAMPAIGN_ROOT, 'generations', String(sourceGen));
  const [files, previousFiles, record, previousRecord, catalog] = await Promise.all([
    engine.files(CAMPAIGN_ID, sourceGen),
    engine.files(CAMPAIGN_ID, sourceGen - 1),
    engine.generation(CAMPAIGN_ID, sourceGen),
    engine.generation(CAMPAIGN_ID, sourceGen - 1),
    engine.catalog,
  ]);
  const seriesSeed = gameSeedFor(BASE_SEED, bo5 * 100, true);
  const nextSeriesSeed = gameSeedFor(BASE_SEED, (bo5 + 1) * 100, true);
  const games = Math.max(1, Number(process.env.BO5_PREFLIGHT_GAMES ?? 2));
  const gate3 = (seatFiles: WorkspaceFiles, observe?: (event: PreflightObservation) => void) =>
    preflightTenSeatRoster({
      filesBySeat: { ...files, [seatId]: seatFiles },
      catalog,
      baseSeed: seriesSeed + 77_000,
      games,
      ...(observe && { observe }),
    });

  const tracer = createFountainStallTracer(seatId);
  const before = await gate3(files[seatId], (event) => tracer.observe(event));
  if (before.ok) {
    console.log(JSON.stringify({ bo5, seatId, status: 'gate3_passes', elapsedMs: before.elapsedMs }));
    return;
  }
  const failsElsewhere =
    before.staticFailures.some((f) => f.seatId !== seatId) || before.liveGames.some((g) => g.failures.some((f) => f.seatId !== seatId));
  const failsHere =
    before.staticFailures.some((f) => f.seatId === seatId) || before.liveGames.some((g) => g.failures.some((f) => f.seatId === seatId));
  if (failsElsewhere || !failsHere) {
    throw new Error(`Gate 3 failures are not limited to ${seatId}:\n  - ${before.summaryFailures.join('\n  - ')}`);
  }
  const trace = tracer.format();
  const gate3Feedback =
    `Your published Gen ${sourceGen} workspace blocks BO5 #${bo5}: the zero-cost Gate 3 pre-match dry run ` +
    `(${games} x 14-minute real 20 Hz games, all ten seats on their published code) failed on your seat: ${before.summaryFailures.join(' | ')}` +
    (trace
      ? `\nYour own tick trace while stuck (every 5 s: HP, distance from your fountain center, nearest visible enemy, the action your onTick returned), ${trace}`
      : '') +
    `\nThis is a pre-series hotfix turn: fix this failure within the quick-hotfix limit.`;
  console.error(`[bo5 #${bo5}] ${seatId} Gate 3 failure handed to its own model:\n${gate3Feedback}`);

  const teamNotes = files[seatId]['team_notes.md'];
  const baseInput: EvolutionInput = {
    seatId,
    generation: sourceGen,
    files: files[seatId],
    catalog,
    telemetry: record.evaluation!.seats[seatId],
    faults: [],
    unreachableFiles: workspaceDiagnostics(files[seatId]).unreachableFiles,
    topChampions: topChampions(
      [previousRecord.evaluation, record.evaluation].filter((b) => b != null).map((b) => b.seats[seatId].heroProficiency),
    ).map((hero) => ({ ...hero, kit: CATALOG_BY_SLUG.get(hero.championId)?.kit })),
    evolutionMode: 'quick',
    hotfixBudget: DEFAULT_QUICK_HOTFIX_BUDGET,
    ...(typeof teamNotes === 'string' ? { teamNotes } : {}),
  };

  const bindings = evolutionBindingsForSeats(gatewayEndpoints(), [seatId]);
  const lastCallBySeat = new Map<SeatId, ExternalApiCallRecord>();
  let cursorMetaForRepair: CursorCliCallRecord | undefined;
  const provider: EvolutionProvider =
    seatId === 'B2' || seatId === 'B3'
      ? new CursorCliEvolutionProvider({
          model: seatId === 'B2' ? B2_CURSOR_MODEL : B3_CURSOR_MODEL,
          pruneHeroFiles: true,
          idleTimeoutMs: 180_000,
          retries: 1,
          onCompletion: (rec) => {
            cursorMetaForRepair = rec;
          },
        })
      : createRemoteEvolutionProvider(bindings, lastCallBySeat);
  const attempts: Array<{ attempt: number; ok: boolean; error?: string; costUsd?: number; changedFiles?: string[] }> = [];
  let repairFeedback = gate3Feedback;

  for (let attempt = 0; attempt <= 1; attempt++) {
    const startedAt = Date.now();
    lastCallBySeat.delete(seatId);
    let candidate: { files: WorkspaceFiles; revision: Revision } | undefined;
    let error: string | undefined;
    let transportError = false;
    try {
      const revision = await provider.evolveSeat({ ...baseInput, repairFeedback });
      const enforced = enforceWorkspaceNotesPolicy(files[seatId], revision.files, baseInput.teamNotes);
      const scope = measureCodeHotfixScope(files[seatId], enforced);
      const budget = DEFAULT_QUICK_HOTFIX_BUDGET;
      if (!scope.changedCodeFiles) error = 'Hotfix changed no code files.';
      else if (scope.changedCodeFiles > budget.maxCodeFiles || scope.changedCodeLines > budget.maxChangedLines) {
        error =
          `Hotfix exceeded the quick-hotfix limit (${scope.changedCodeFiles} code files / ${scope.changedCodeLines} changed lines; ` +
          `limit ${budget.maxCodeFiles} / ${budget.maxChangedLines}).`;
      } else {
        const workspace = SeatWorkspace.fromFiles(enforced);
        const check = await validateCandidateWorkspace(workspace, baseInput, seatId, {
          peerFilesBySeat: files,
          seed: gameSeedFor(seriesSeed + 77_000, 1, true),
          extraSeeds: [gameSeedFor(seriesSeed + 77_000, 2, true), gameSeedFor(nextSeriesSeed + 77_000, 1, true)],
        });
        if (!check.ok) error = `Candidate smoke/validation failed at tick ${check.tick} (${check.kind}): ${check.error}`;
        else {
          const after = await gate3(workspace.files);
          if (after.ok) candidate = { files: workspace.files, revision };
          else error = `Gate 3 pre-match dry run still fails: ${after.summaryFailures.join(' | ')}`;
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      transportError =
        /Transient model HTTP|Model HTTP|SSE stream idle timeout|Request total timeout|fetch failed|aborted|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|empty response|no content|rate limit|HTTP (429|500|502|503|504)/i.test(msg);
      error =
        `Submission rejected: ${msg}` +
        (/Patch search snippet not found/i.test(msg)
          ? ' — Copy the exact verbatim lines from the workspace source, or emit full {path, source} for that file instead of patches.'
          : '');
    }

    const callMeta = lastCallBySeat.get(seatId);
    const changedFiles = candidate ? diffChangedPaths(files[seatId], candidate.files) : undefined;
    attempts.push({ attempt, ok: Boolean(candidate), ...(error && { error }), costUsd: callMeta?.costUsd, ...(changedFiles && { changedFiles }) });
    appendLedger({
      ts: new Date().toISOString(),
      campaignId: CAMPAIGN_ID,
      bo5,
      generation: sourceGen,
      seatId,
      channel:
        seatId === 'B2' || seatId === 'B3'
          ? 'cursor_cli'
          : classifyGatewayChannel(callMeta?.baseUrl ?? bindings[seatId]!.baseUrl),
      model:
        seatId === 'B2' || seatId === 'B3'
          ? PARTICIPANTS[seatId].modelId
          : (callMeta?.model ?? PARTICIPANTS[seatId].modelId),
      usedFallback: callMeta?.usedFallback ?? false,
      repairAttempt: attempt,
      smokeOk: Boolean(candidate),
      rolledBack: false,
      latencyMs: callMeta?.latencyMs ?? cursorMetaForRepair?.latencyMs ?? Date.now() - startedAt,
      promptTokens: callMeta?.promptTokens ?? cursorMetaForRepair?.promptTokens,
      completionTokens: callMeta?.completionTokens ?? cursorMetaForRepair?.completionTokens,
      reasoningTokens: callMeta?.reasoningTokens,
      totalTokens: callMeta?.totalTokens ?? cursorMetaForRepair?.totalTokens,
      costUsd: callMeta?.costUsd ?? (cursorMetaForRepair ? 0 : undefined),
      workspaceBytes: workspaceBytes(candidate?.files ?? files[seatId]),
      ...(error && { error: error.slice(0, 300) }),
      hotfix: 'gate3',
    });

    if (candidate) {
      const { revision } = candidate;
      const { activeModuleCount, specialistChampions } = workspaceDiagnostics(candidate.files);
      const recordPath = join(genDir, 'record.json');
      const raw = ScrimGenerationRecordSchema.parse(await readJson(recordPath));
      const originalVersion = raw.seats[seatId].version;
      raw.seats[seatId] = {
        ...raw.seats[seatId],
        version: workspaceVersion(candidate.files, 'v' + sourceGen),
        activeModuleCount,
        specialistChampions,
        summary: `赛前热修（BO5 #${bo5} Gate 3 预检）：${revision.summary}`,
        expression: revision.expression,
        changedFiles: computeWorkspaceDiffs(previousFiles[seatId], candidate.files),
      };
      const nextRecord = ScrimGenerationRecordSchema.parse(raw);
      await SeatWorkspace.fromFiles(candidate.files).saveToDisk(join(genDir, 'seats', seatId));
      await jsonFile(recordPath, nextRecord);
      await jsonFile(hotfixPath, {
        bo5, seatId, sourceGeneration: sourceGen, ok: true, originalVersion, version: raw.seats[seatId].version,
        gate3Before: before.summaryFailures, feedback: gate3Feedback, attempts, summary: revision.summary,
      });
      console.log(JSON.stringify({ bo5, seatId, status: 'hotfixed', attempt, originalVersion, version: raw.seats[seatId].version, changedFiles }));
      return;
    }
    console.warn(`[bo5 #${bo5}] ${seatId} hotfix attempt=${attempt} rejected: ${error!.slice(0, 200)}`);
    if (transportError) break;
    repairFeedback = `${gate3Feedback}\nYour previous hotfix attempt was rejected: ${error}`;
  }

  await jsonFile(hotfixPath, { bo5, seatId, sourceGeneration: sourceGen, ok: false, gate3Before: before.summaryFailures, feedback: gate3Feedback, attempts });
  console.log(JSON.stringify({ bo5, seatId, status: 'hotfix_failed', attempts: attempts.length }));
  process.exitCode = 1;
}

/**
 * Zero-cost counterfactual: replays every game of BO5 #bo5 with its recorded seed, draft, playbooks and source code,
 * optionally with closing.js added to every seat. Results are printed only; they never enter the win/loss ledger.
 */
async function cmdCounterfactual(bo5: number, withClosing: boolean): Promise<void> {
  const engine = createEngine();
  const catalog = await engine.catalog;
  const seriesDir = join(CAMPAIGN_ROOT, 'series', `bo5-${String(bo5).padStart(2, '0')}`);
  const bundlePath = parseArg('bundle') ?? simBundlePath(bo5);
  const bundle = parseArg('bundle') || existsSync(bundlePath) ? await readJson<Bo5SimBundle>(bundlePath) : undefined;
  if (bundle && (bundle.campaignId !== CAMPAIGN_ID || bundle.bo5 !== bo5)) throw new Error('Wrong campaign or round in --bundle');
  // Commit removes the working bundle, but the recorded series and its source generation remain.
  const series = bundle
    ? { id: bundle.seriesId, games: bundle.games.map((g, i) => ({ ...g, telemetry: bundle.matches[i]! })) }
    : await readJson<{ id: string; games: Array<Bo5GameRecord & { telemetry: MatchScrimTelemetry }> }>(join(seriesDir, 'series.json'));
  const sourceFiles = bundle ? bySeat((s) => bundle.seatInputs[s].files) : await engine.files(CAMPAIGN_ID, bo5 - 1);
  const files = withClosing ? bySeat((s) => withClosingModule(sourceFiles[s])) : sourceFiles;
  const squad = (side: Side) => (side === 'blue' ? 'USA' : 'CHN');
  const results = await Promise.all(series.games.map(async (g) => {
    const original = g.telemetry;
    const replayDir = join(seriesDir, 'replays', g.matchId);
    const manifestPath = join(replayDir, 'manifest.json');
    const framesPath = join(replayDir, 'frames.bin');
    const archived = existsSync(manifestPath) && existsSync(framesPath);
    let originalStats = g.health.vodClip?.closingStats;
    if (!originalStats && archived) {
      const saved = await readJson<ReplayManifest>(manifestPath);
      originalStats = extractReplayHealthMetrics(saved, new Uint8Array(readFileSync(framesPath)),
        original, matchDiagnostics(original, saved)).vodClip?.closingStats;
    }
    const seatMeta = bySeat((physSeat) => {
      const { trainingSeat, version } = original.seats[physSeat];
      return { trainingSeat, version: withClosing ? workspaceVersion(files[trainingSeat], 'cf') : version };
    });
    const res = await runWorkerScrim({
      matchId: g.matchId, seriesId: series.id, retainReplay: true, campaignId: CAMPAIGN_ID, generation: bo5 - 1,
      gameNumber: g.gameNumber, seed: g.seed, catalog, draft: g.draft, playbooks: g.playbooks, seatMeta,
      participants: bySeat((s) => ENGINE_PARTICIPANTS[seatMeta[s].trainingSeat]),
      files: bySeat((s) => files[seatMeta[s].trainingSeat]),
    });
    if (!res.replay) throw new Error(`Missing replay for ${g.matchId}`);
    const { manifest, frameData } = res.replay;
    const health = extractReplayHealthMetrics(manifest, frameData, res.report, res.diagnostics);
    const result = {
      game: g.gameNumber, seed: g.seed,
      original: { winner: squad(g.winningSquad), durationTicks: original.durationTicks, closingStats: originalStats },
      rerun: { winner: squad(g.sides[res.report.winner]), durationTicks: res.report.durationTicks },
      identicalReplay: archived
        ? res.report.durationTicks === original.durationTicks && res.report.winner === original.winner &&
          readFileSync(framesPath).equals(frameData) && readFileSync(manifestPath, 'utf8') === JSON.stringify(manifest)
        : null,
      finish: res.finish,
      faults: SEAT_IDS.reduce((n, s) => n + res.report.seats[s].faults.length, 0),
      closing: health.vodClip?.closingTimeline,
      closingStats: health.vodClip?.closingStats,
      closingIntents: manifest.events.filter((ev) => ev.kind === 'intent' && ev.intentTag.startsWith('收官')).length,
    };
    console.error(JSON.stringify(result));
    return result;
  }));
  console.log(JSON.stringify({ bo5, withClosing, results }, null, 2));
}

/**
 * Explicit one-time edits of the starting roster. Evolution never calls this command.
 * The BO1 repairs apply only to the untouched installation preceding BO5 #26.
 */
async function cmdInstallRosterUpdate(bo5: number, mode: 'install-closing' | 'repair-gen25' | 'install-sdk-slim'): Promise<void> {
  const sourceGen = bo5 - 1;
  const repair = mode === 'repair-gen25';
  const sdkSlim = mode === 'install-sdk-slim';
  if (repair && (CAMPAIGN_ID !== 'worlds-s16-s1' || sourceGen !== 25))
    throw new Error('The BO1 repairs only apply to worlds-s16-s1 generation 25');
  if (!generationPublished(sourceGen)) throw new Error(`Generation ${sourceGen} is not published`);
  if (generationPublished(bo5) || existsSync(simBundlePath(bo5))) throw new Error(`BO5 #${bo5} has already been played`);
  const originalInstall = join(bo5CkptDir(bo5), 'closing-install.json');
  const markerPath = repair
    ? join(bo5CkptDir(bo5), 'bo1-repair.json')
    : sdkSlim
      ? join(bo5CkptDir(bo5), 'sdk-slim-install.json')
      : originalInstall;
  if (existsSync(markerPath)) {
    console.log(JSON.stringify({ bo5, status: 'already_installed', markerPath }));
    return;
  }

  const engine = createEngine();
  const genDir = join(CAMPAIGN_ROOT, 'generations', String(sourceGen));
  const [files, previousFiles, record, catalog] = await Promise.all([
    engine.files(CAMPAIGN_ID, sourceGen),
    engine.files(CAMPAIGN_ID, sourceGen - 1),
    engine.generation(CAMPAIGN_ID, sourceGen),
    engine.catalog,
  ]);
  const lastBundlePath = parseArg('bundle') ?? simBundlePath(sourceGen);
  const lastBundle = existsSync(lastBundlePath) ? await readJson<Bo5SimBundle>(lastBundlePath) : undefined;
  if (lastBundle && (lastBundle.campaignId !== CAMPAIGN_ID || lastBundle.bo5 !== sourceGen))
    throw new Error('Expected the preceding round in --bundle');
  if (repair) {
    const marker = await readJson<{ sourceGeneration: number; seats: Record<SeatId, { version: string }> }>(originalInstall);
    for (const id of SEAT_IDS) {
      const expected = marker.seats[id]?.version;
      if (marker.sourceGeneration !== sourceGen || expected !== record.seats[id].version || workspaceVersion(files[id], 'v25') !== expected)
        throw new Error(`${id} differs from the pre-BO5 #26 closing installation`);
    }
  }
  const slimDetails = sdkSlim
    ? bySeat((seatId) => slimSeatWorkspaceToSdk(files[seatId], { applyInFaceFoeHotfix: true }))
    : undefined;
  const installed = bySeat((seatId) =>
    repair
      ? repairGen25Seat(seatId, files[seatId], LOL_BASELINE_FILES)
      : sdkSlim
        ? slimDetails![seatId].files
        : withClosingModule(files[seatId]),
  );
  const migrated = SEAT_IDS.filter((seatId) => installed[seatId] !== files[seatId]);
  const seriesSeed = gameSeedFor(BASE_SEED, bo5 * 100, true);
  const nextSeriesSeed = gameSeedFor(BASE_SEED, (bo5 + 1) * 100, true);

  for (const seatId of migrated) {
    const baseInput = {
      files: files[seatId],
      matches: lastBundle?.seatInputs[seatId].matches,
      topChampions: lastBundle?.seatInputs[seatId].topChampions ?? record.evaluation?.seats[seatId].heroProficiency,
    };
    // All ten candidates share the same roster. Gate 3 below watches it once on the primary
    // seed, so only the two independent, single-seat drafts need to run here.
    const check = await validateCandidateWorkspace(SeatWorkspace.fromFiles(installed[seatId]), baseInput, seatId, {
      seed: gameSeedFor(seriesSeed + 77_000, 2, true),
      extraSeeds: [gameSeedFor(nextSeriesSeed + 77_000, 1, true)],
    });
    if (!check.ok) throw new Error(`${seatId} fails ${mode} validation at tick ${check.tick} (${check.kind}): ${check.error}`);
    console.error(`[bo5 #${bo5}] ${seatId} validated for ${mode}`);
  }
  const gate3 = await preflightTenSeatRoster({
    filesBySeat: installed,
    catalog,
    baseSeed: seriesSeed + 77_000,
    games: Math.max(1, Number(process.env.BO5_PREFLIGHT_GAMES ?? 2)),
  });
  if (!gate3.ok) throw new Error(`Gate 3 fails for ${mode}:\n  - ${gate3.summaryFailures.join('\n  - ')}`);

  const recordPath = join(genDir, 'record.json');
  const raw = ScrimGenerationRecordSchema.parse(record);
  const versions: Partial<Record<SeatId, { originalVersion: string; version: string }>> = {};
  for (const seatId of migrated) {
    const { activeModuleCount, specialistChampions } = workspaceDiagnostics(installed[seatId]);
    const originalVersion = raw.seats[seatId].version;
    raw.seats[seatId] = {
      ...raw.seats[seatId],
      version: workspaceVersion(installed[seatId], 'v' + sourceGen),
      activeModuleCount,
      specialistChampions,
      summary: (repair
        ? '第 25 轮 BO1 离线复验后修复选手策略。'
        : sdkSlim
          ? `BO5 #${bo5} 前十席统一抽离只读 @arena/sdk/* 底座瘦身（节省 ${slimDetails![seatId].savedBytes}B）并修复非对线期/受击 holdForFarm 短路。`
          : `BO5 #${bo5} 前十席统一安装收官模块 closing.js。`) + raw.seats[seatId].summary,
      changedFiles: computeWorkspaceDiffs(previousFiles[seatId], installed[seatId]),
    };
    versions[seatId] = { originalVersion, version: raw.seats[seatId].version };
  }
  const nextRecord = ScrimGenerationRecordSchema.parse(raw);
  if (repair || sdkSlim) {
    const current = await engine.files(CAMPAIGN_ID, sourceGen);
    if (generationPublished(bo5) || existsSync(simBundlePath(bo5)) ||
        SEAT_IDS.some(id => workspaceVersion(current[id], 'v' + sourceGen) !== record.seats[id].version))
      throw new Error('Starting roster changed during the offline checks');
    const backupName = repair ? 'before-bo1-repair' : 'before-sdk-slim';
    mkdirSync(bo5CkptDir(bo5), { recursive: true });
    await cp(genDir, join(bo5CkptDir(bo5), backupName), { recursive: true, force: false, errorOnExist: true });
  }
  for (const seatId of migrated) {
    await SeatWorkspace.fromFiles(installed[seatId]).saveToDisk(join(genDir, 'seats', seatId));
    if (sdkSlim && CAMPAIGN_ID === 'worlds-s16-s1') {
      const baseStratRoot = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'base-strategies', 'worlds-s16-s1');
      if (existsSync(baseStratRoot)) {
        const seatDirName = readdirSync(baseStratRoot).find(d => d.startsWith(seatId + '-'));
        if (seatDirName) {
          const latestDir = join(baseStratRoot, seatDirName, 'latest');
          if (existsSync(latestDir)) {
            const metaJsonPath = join(latestDir, 'meta.json');
            const preservedMeta = existsSync(metaJsonPath) ? readFileSync(metaJsonPath, 'utf8') : undefined;
            await SeatWorkspace.fromFiles(installed[seatId]).saveToDisk(latestDir);
            if (preservedMeta !== undefined) writeFileSync(join(latestDir, 'meta.json'), preservedMeta, 'utf8');
          }
        }
      }
    }
  }
  await jsonFile(recordPath, nextRecord);
  await jsonFile(markerPath, {
    bo5, sourceGeneration: sourceGen, installedAt: new Date().toISOString(), seats: versions,
    ...(slimDetails && {
      savedBytesTotal: SEAT_IDS.reduce((s, id) => s + slimDetails[id].savedBytes, 0),
      savedBytesBySeat: bySeat(id => ({ before: slimDetails[id].beforeBytes, after: slimDetails[id].afterBytes, saved: slimDetails[id].savedBytes, hotfixes: slimDetails[id].hotfixesApplied })),
    }),
    gate3: { games: gate3.liveGames.length, elapsedMs: gate3.elapsedMs },
  });
  console.log(JSON.stringify({ bo5, status: 'installed', seats: migrated, versions }));
}

async function cmdValidateB1(
  bo5: number,
  replyFile: string | undefined,
  attempt: number,
  forceRollback: boolean,
  latencyMs: number,
): Promise<void> {
  const ckptFile = seatCkptPath(bo5, 'B1');
  if (generationPublished(bo5) || existsSync(ckptFile)) {
    console.log(JSON.stringify({ bo5, status: 'already_checkpointed' }));
    return;
  }
  const bundle = await readJson<Bo5SimBundle>(simBundlePath(bo5));
  const baseInput = editingInput(bundle, 'B1');
  const dir = bo5CkptDir(bo5);

  replyFile ??= join(dir, 'b1-reply.json');
  if (forceRollback || !existsSync(replyFile)) {
    const errText = forceRollback ? 'forced rollback after AGY subagent error' : 'missing B1 reply file';
    const ckpt: SeatCheckpoint = {
      seatId: 'B1',
      bo5,
      generation: bo5,
      channel: 'agy_subagent',
      revision: {
        files: baseInput.files,
        expression: 'cry',
        summary: `B1 Gemini 本轮 BO5 #${bo5} 未拿到有效提交，沿用上一代完好版本（${errText}）。`,
      },
      smokeFault: { tick: 0, kind: 'runtime', error: errText },
      repaired: false,
      rolledBack: true,
      usedFallback: false,
      model: PARTICIPANTS.B1.modelId,
      workspaceBytes: workspaceBytes(baseInput.files),
      changedFiles: [],
    };
    await jsonFile(ckptFile, ckpt);
    appendLedger({
      ts: new Date().toISOString(),
      campaignId: CAMPAIGN_ID,
      bo5,
      generation: bo5,
      seatId: 'B1',
      channel: 'agy_subagent',
      model: PARTICIPANTS.B1.modelId,
      usedFallback: false,
      repairAttempt: attempt,
      smokeOk: false,
      rolledBack: true,
      latencyMs,
      workspaceBytes: ckpt.workspaceBytes,
      error: errText,
    });
    console.log(JSON.stringify({ status: 'rolled_back', error: errText }));
    return;
  }

  let fault: { tick: number; kind: string; error: string } | undefined;
  try {
    const raw = readFileSync(replyFile, 'utf8');
    const revision = applyEvolutionReply(baseInput, raw);
    const workspace = SeatWorkspace.fromFiles(enforceWorkspaceNotesPolicy(baseInput.files, revision.files, baseInput.teamNotes));
    const peerFilesBySeat = bySeat((s) => editingInput(bundle, s).files);
    const curSeriesSeed = gameSeedFor(BASE_SEED, bo5 * 100, true);
    const nextSeriesSeed = gameSeedFor(BASE_SEED, (bo5 + 1) * 100, true);
    const check = await validateCandidateWorkspace(workspace, baseInput, 'B1', {
      peerFilesBySeat,
      seed: gameSeedFor(nextSeriesSeed + 77_000, 1, true),
      extraSeeds: [
        gameSeedFor(nextSeriesSeed + 77_000, 2, true),
        gameSeedFor(curSeriesSeed + 77_000, 1, true),
      ],
    });
    const bytes = workspaceBytes(workspace.files);
    if (check.ok) {
      const changedFiles = diffChangedPaths(baseInput.files, workspace.files);
      const ckpt: SeatCheckpoint = {
        seatId: 'B1',
        bo5,
        generation: bo5,
        channel: 'agy_subagent',
        revision: { ...revision, files: workspace.files },
        repaired: attempt > 0,
        rolledBack: false,
        usedFallback: true,
        model: 'agy/gemini-4-neon-fallback',
        workspaceBytes: bytes,
        changedFiles,
      };
      await jsonFile(ckptFile, ckpt);
      appendLedger({
        ts: new Date().toISOString(),
        campaignId: CAMPAIGN_ID,
        bo5,
        generation: bo5,
        seatId: 'B1',
        channel: 'agy_subagent',
        model: 'agy/gemini-4-neon-fallback',
        usedFallback: true,
        repairAttempt: attempt,
        smokeOk: true,
        rolledBack: false,
        latencyMs,
        workspaceBytes: bytes,
      });
      console.log(
        JSON.stringify({
          status: 'ok',
          attempt,
          workspaceBytes: bytes,
          changedFiles,
          testedChampions: check.testedChampions,
        }),
      );
      return;
    }
    fault = { tick: check.tick, kind: check.kind, error: check.error };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    fault = {
      tick: 0,
      kind: err instanceof WorkspaceQuotaError ? 'memory' : err instanceof WorkspaceFormatError ? 'syntax' : 'runtime',
      error: msg,
    };
  }

  const repairFeedback = `Smoke/validation failed at tick ${fault.tick} (${fault.kind}): ${fault.error}`;
  appendLedger({
    ts: new Date().toISOString(),
    campaignId: CAMPAIGN_ID,
    bo5,
    generation: bo5,
    seatId: 'B1',
    channel: 'agy_subagent',
    model: PARTICIPANTS.B1.modelId,
    usedFallback: false,
    repairAttempt: attempt,
    smokeOk: false,
    rolledBack: attempt >= 1,
    latencyMs,
    workspaceBytes: workspaceBytes(baseInput.files),
    error: repairFeedback.slice(0, 300),
  });

  if (attempt === 0) {
    const repairPrompt = buildEvolutionPrompt({ ...baseInput, repairFeedback }, { pruneHeroFiles: true });
    const repairPromptPath = join(dir, 'b1-repair-prompt.txt');
    writeFileSync(repairPromptPath, repairPrompt, 'utf8');
    console.log(JSON.stringify({ status: 'needs_repair', repairPromptPath, error: repairFeedback }));
    process.exitCode = 2;
    return;
  }

  const rollbackCkpt: SeatCheckpoint = {
    seatId: 'B1',
    bo5,
    generation: bo5,
    channel: 'agy_subagent',
    revision: {
      files: baseInput.files,
      expression: 'cry',
      summary: `B1 Gemini 重修仍未通过冒烟校验（${fault.kind}），沿用上一代完好版本：${fault.error.slice(0, 120)}`,
    },
    smokeFault: fault,
    repaired: false,
    rolledBack: true,
    usedFallback: false,
    model: PARTICIPANTS.B1.modelId,
    workspaceBytes: workspaceBytes(baseInput.files),
    changedFiles: [],
  };
  await jsonFile(ckptFile, rollbackCkpt);
  console.log(JSON.stringify({ status: 'rolled_back', error: repairFeedback }));
}

async function cmdCommit(bo5: number): Promise<void> {
  const sourceGen = bo5 - 1;
  const engine = createEngine();
  const nextGenDir = join(engine.root, CAMPAIGN_ID, 'generations', String(bo5));
  const published = generationPublished(bo5);
  if (published && !existsSync(simBundlePath(bo5))) {
    console.log(JSON.stringify({ bo5, status: 'already_committed' }));
    return;
  }

  const [bundle, prevRecord, prevFiles] = await Promise.all([
    readJson<Bo5SimBundle>(simBundlePath(bo5)),
    engine.generation(CAMPAIGN_ID, sourceGen),
    engine.files(CAMPAIGN_ID, sourceGen),
  ]);

  const revisions = {} as Record<SeatId, Revision>;
  const contributions: Partial<Record<SeatId, unknown>> = {};
  const submissions = validationHistory().filter(r => r.bo5 === bo5 && !r.hotfix);
  const smoke: Partial<Record<SeatId, { tick: number; kind: string; error: string }>> = {};
  const channels = {} as Record<SeatId, FourChannel>;
  let rollbacks = 0,
    repairs = 0,
    fallbacks = 0;

  for (const seat of SEAT_IDS) {
    const p = seatCkptPath(bo5, seat);
    if (!existsSync(p)) throw new Error(`Missing checkpoint for ${seat} at BO5 #${bo5}`);
    const ckpt = await readJson<SeatCheckpoint>(p);
    if (ckpt.seatId !== seat || ckpt.bo5 !== bo5 || ckpt.generation !== bo5)
      throw new Error('Checkpoint identity mismatch '+seat);
    // Leave each original submission and scored roster intact. Apply the verified
    // common corrections only to the next generation, before its first game.
    revisions[seat] = bundle.seriesId === 'worlds-s16-s1-rematch-bo5-26'
      ? { ...ckpt.revision, files: postSeriesCastReadiness(ckpt.revision.files, LOL_BASELINE_FILES) }
      : bundle.seriesId === 'worlds-s16-s1-bo5-27'
        ? { ...ckpt.revision, files: post27SharedControls(ckpt.revision.files, LOL_BASELINE_FILES) }
        : bundle.seriesId === 'worlds-s16-s1-bo5-28'
          ? { ...ckpt.revision, files: post28SharedControls(ckpt.revision.files, LOL_BASELINE_FILES) }
          : ckpt.revision;
    const final = SeatWorkspace.fromFiles(revisions[seat].files);
    const check = staticCheckWorkspace(final.files);
    if (!check.ok) throw new Error(`Final workspace validation failed for ${seat}: ${formatStaticIssues(check.issues)}`);
    const before = editingInput(bundle,seat).files;
    const personal = diffChangedPaths(before,ckpt.revision.files);
    contributions[seat] = {
      rolledBack:ckpt.rolledBack, repaired:ckpt.repaired, model:ckpt.model,
      voluntaryDraft: submissions.some(r => r.seatId === seat && r.draft),
      platformRechecked: submissions.some(r => r.seatId === seat && r.rechecked),
      scoredVersion:prevRecord.seats[seat].version, editingVersion:workspaceVersion(before,'v'+bo5),
      candidateVersion:workspaceVersion(ckpt.revision.files,'v'+bo5), publishedVersion:workspaceVersion(final.files,'v'+bo5),
      teamNotesUpdated: prevFiles[seat]['team_notes.md'] !== before['team_notes.md'],
      platformBefore:diffChangedPaths(prevFiles[seat],before).filter(p => p !== 'team_notes.md'),
      player:personal.filter(p => !ckpt.submittedPaths || ckpt.submittedPaths.includes(p)),
      managed:personal.filter(p => ckpt.submittedPaths && !ckpt.submittedPaths.includes(p)),
      platformAfter:diffChangedPaths(ckpt.revision.files,final.files),
      submissionFailure:ckpt.smokeFault?.kind, probeReview:ckpt.probeReview,
    };
    channels[seat] = ckpt.channel;
    if (ckpt.smokeFault) smoke[seat] = ckpt.smokeFault;
    if (ckpt.rolledBack) rollbacks++;
    if (ckpt.repaired) repairs++;
    if (ckpt.usedFallback) fallbacks++;
  }

  // Strictly obey AGENTS.md Red Line 3: NO artificial human win-rate nanny gate!
  const nextRecord = buildGenerationRecord({
    campaignId: CAMPAIGN_ID,
    generation: bo5,
    provider: 'external_api',
    previous: { record: prevRecord, files: prevFiles },
    evaluation: bundle.evaluation,
    evaluationMatches: bundle.matches,
    revisions,
  });

  const draftsSummary = bundle.games.map((g) => ({
    matchId: g.matchId,
    seed: g.seed,
    draft: g.draft,
    playbooks: g.playbooks,
    finish: g.finish,
  }));

  if (!published) await publishDirectory(nextGenDir, async (stage) => {
    const workspaces = bySeat((id) => SeatWorkspace.fromFiles(revisions[id].files));
    const written = await Promise.allSettled(SEAT_IDS.map((id) => workspaces[id].saveToDisk(join(stage, 'seats', id))));
    for (const r of written) if (r.status === 'rejected') throw r.reason;
    await jsonFile(join(stage, 'record.json'), nextRecord);
    await jsonFile(join(stage, 'matches.json'), bundle.matches);
    await jsonFile(join(stage, 'drafts.json'), draftsSummary);
    await jsonFile(join(stage, 'smoke-faults.json'), smoke);
    await jsonFile(join(stage,'evolution-audit.json'), { bo5, seriesId:bundle.seriesId, seats:contributions });
    await jsonFile(join(stage, 'bo5-summary.json'), {
      bo5,
      seriesId: bundle.seriesId,
      seriesWinner: bundle.seriesWinner,
      seriesScore: bundle.seriesScore,
      games: bundle.games.map((g) => ({
        gameNumber: g.gameNumber,
        matchId: g.matchId,
        sides: g.sides,
        winnerMapSide: g.winnerMapSide,
        winningSquad: g.winningSquad,
        durationMin: g.durationMin,
        bans: draftBans(g.draft).map((b) => ({ side: b.side, championId: b.championId })),
        picks: bySeat((s) => g.draft.assignments[s].championId),
        playbooks: {
          blue: { strongSide: g.playbooks.blue.strongSide, weakSide: g.playbooks.blue.weakSide, objectiveFocus: g.playbooks.blue.objectiveFocus },
          red: { strongSide: g.playbooks.red.strongSide, weakSide: g.playbooks.red.weakSide, objectiveFocus: g.playbooks.red.objectiveFocus },
        },
        health: g.health,
      })),
      channels,
      repairs,
      rollbacks,
      fallbacks,
    });
  });

  const feedback = await loadRoundFeedback(bundle, engine, prevRecord);
  bundle.seatInputs.B1.coachDebrief = composeSeatDebrief('B1', feedback.vod.B1, feedback.debriefs, feedback.reviews, feedback.rooms.blue);
  writeB1Debrief(bo5CkptDir(bo5), bundle.seatInputs.B1, bo5, join(CAMPAIGN_ROOT, 'generations', String(sourceGen), 'seats', 'B1'));

  // Update persistent BO5 history for next BO5's adaptive BP & debriefs
  const history = readBo5History();
  if (!history.bo5s.some((b) => b.bo5 === bo5)) {
    if (bundle.seriesWinner === 'USA') history.usaBo5Wins++;
    else history.chnBo5Wins++;
    history.totalGames += bundle.games.length;

    let totalFaults = 0;
    let totalDuration = 0;
    let totalBreaches = 0;
    for (let gi = 0; gi < bundle.games.length; gi++) {
      const g = bundle.games[gi]!;
      const m = bundle.matches[gi]!;
      const d = bundle.diagnostics[gi]!;
      totalDuration += g.durationMin;
      totalBreaches += g.health.minionOuterBreaches;
      for (const ban of draftBans(g.draft)) {
        const entry = (history.championStats[ban.championId] ??= {
          games: 0,
          wins: 0,
          kills: 0,
          deaths: 0,
          assists: 0,
          bans: 0,
        });
        entry.bans++;
      }
      for (const seat of SEAT_IDS) {
        const sd = d[seat];
        const raw = m.seats[sd.physicalSeat];
        totalFaults += raw.faults.length;
        const gStat = (history.championStats[sd.championId] ??= {
          games: 0,
          wins: 0,
          kills: 0,
          deaths: 0,
          assists: 0,
          bans: 0,
        });
        gStat.games++;
        if (sd.won) gStat.wins++;
        gStat.kills += sd.kills;
        gStat.deaths += sd.deaths;
        gStat.assists += sd.assists;

        const key = `${seat}:${sd.championId}`;
        const sStat = (history.seatChampionStats[key] ??= {
          games: 0,
          wins: 0,
          kills: 0,
          deaths: 0,
          assists: 0,
          bans: 0,
        });
        sStat.games++;
        if (sd.won) sStat.wins++;
        sStat.kills += sd.kills;
        sStat.deaths += sd.deaths;
        sStat.assists += sd.assists;
      }
    }

    history.bo5s.push({
      bo5,
      seriesId: bundle.seriesId,
      winner: bundle.seriesWinner,
      usaScore: bundle.seriesScore.usa,
      chnScore: bundle.seriesScore.chn,
      games: bundle.games.length,
      avgDurationMin: Number((totalDuration / Math.max(1, bundle.games.length)).toFixed(2)),
      totalFaults,
      minionOuterBreaches: totalBreaches,
    });
    await jsonFile(BO5_HISTORY_PATH, history);
  }

  if (bo5 % 2 === 0 || bo5 % 5 === 0 || bo5 === TARGET_BO5S) {
    await cmdBenchmark(bo5);
    await cmdExportVault();
  }

  // Keep the round bundle available for retries until history and milestone exports are durable.
  rmSync(join(bo5CkptDir(bo5), 'b1-workspace'), { recursive: true, force: true });
  for (let gn = 1; gn <= 5; gn++) rmSync(join(bo5CkptDir(bo5), `game-${gn}-draft.json`), { force: true });
  rmSync(simBundlePath(bo5), { force: true });

  const changedSeats = SEAT_IDS.filter((s) => nextRecord.seats[s].changedFiles.length > 0);
  console.log(
    JSON.stringify({
      status: 'committed',
      bo5,
      generation: bo5,
      seriesWinner: bundle.seriesWinner,
      seriesScore: bundle.seriesScore,
      gamesPlayed: bundle.games.length,
      changedSeats,
      repairs,
      rollbacks,
      fallbacks,
      channels,
    }),
  );
}

async function cmdBenchmark(gen: number, force = false): Promise<BenchmarkRecord> {
  const existing = readBenchmarks();
  const sameGeneration = (b: BenchmarkRecord) => b.campaignId === CAMPAIGN_ID && b.generation === gen;
  const found = existing.find(sameGeneration);
  if (found && !force) {
    console.log(JSON.stringify({ status: 'benchmark_exists', generation: gen, usaVsBaseline: found.usaVsBaseline, chnVsBaseline: found.chnVsBaseline, seats: found.seats }));
    return found;
  }

  const engine = createEngine();
  const [files, catalog] = await Promise.all([engine.files(CAMPAIGN_ID, gen), engine.catalog]);
  const coach = new StubEvolutionProvider({ catalog });
  const coaches = { blue: coach, red: coach };

  const fixtures: Array<{ squad: Side; squadMapSide: Side; idx: number }> = [
    { squad: 'blue', squadMapSide: 'blue', idx: 0 },
    { squad: 'blue', squadMapSide: 'red', idx: 1 },
    { squad: 'blue', squadMapSide: 'blue', idx: 2 },
    { squad: 'blue', squadMapSide: 'red', idx: 3 },
    { squad: 'red', squadMapSide: 'blue', idx: 4 },
    { squad: 'red', squadMapSide: 'red', idx: 5 },
    { squad: 'red', squadMapSide: 'blue', idx: 6 },
    { squad: 'red', squadMapSide: 'red', idx: 7 },
  ];

  const runOne = async ({ squad, squadMapSide, idx }: (typeof fixtures)[number]) => {
    // Fixed cross-generation benchmark seeds eliminate draft-lottery noise between Gen 0, Gen 1, Gen 2...
    const seed = gameSeedFor(BASE_SEED + 900_000, idx, true);
    const matchId = `${CAMPAIGN_ID}-bench-g${gen}-${squad}-${idx + 1}`;
    const squadSeats = seatsForSide(squad);
    const matchFiles = bySeat<WorkspaceFiles>((seat) => {
      if (sideOf(seat) === squadMapSide) {
        const laneIdx = (seatsForSide(squadMapSide) as readonly SeatId[]).indexOf(seat);
        return files[squadSeats[laneIdx]!]!;
      }
      return BENCHMARK_OPPONENT_FILES;
    });
    const seatMeta = bySeat((seat) => ({ trainingSeat: seat, version: sideOf(seat) === squadMapSide ? `g${gen}` : BENCHMARK_TARGET }));
    const { draft, playbooks } = await draftGame(catalog, coaches, { gameNumber: 1, seed, reports: [] });
    const res = await runWorkerScrim({
      matchId,
      retainReplay: false,
      campaignId: CAMPAIGN_ID,
      generation: gen,
      seed,
      catalog,
      draft,
      playbooks,
      seatMeta,
      files: matchFiles,
    });
    return { squad, squadMapSide, res };
  };

  const results = await Promise.all(fixtures.map(runOne));

  const seatMetrics = {} as Record<SeatId, SeatBenchmarkMetrics>;
  const squadSummary = (squad: Side) => {
    const games = results.filter((r) => r.squad === squad);
    const wins = games.filter((g) => g.res.report.winner === g.squadMapSide).length;
    const avgDurationMin = Number(
      (games.reduce((s, g) => s + g.res.report.durationTicks / 1200, 0) / games.length).toFixed(2),
    );
    const avgGoldDiff = Math.round(
      games.reduce((s, g) => s + g.res.diagnostics[seatsForSide(g.squadMapSide)[0]].finalGoldDiff, 0) / games.length,
    );
    const epics = { voidgrubs: 0, voidgrubSteals: 0, heralds: 0, barons: 0, dragons: 0 };
    for (const { squadMapSide, res } of games) {
      const mapSeats = seatsForSide(squadMapSide);
      const allied = res.diagnostics[mapSeats[0]].teamEpics.allied;
      epics.voidgrubs += allied.voidgrubs;
      epics.heralds += allied.herald;
      epics.barons += allied.barons;
      epics.dragons += allied.dragons;
      epics.voidgrubSteals += mapSeats.reduce((sum, s) => sum + res.diagnostics[s].voidgrubSteals, 0);
    }
    const { teamBaronBouts } = sumCombatMetrics(games.map(g => g.res.diagnostics[seatsForSide(g.squadMapSide)[0]]));
    const squadSeats = seatsForSide(squad);
    squadSeats.forEach((seatId, laneIdx) => {
      let sWins = 0,
        kills = 0,
        deaths = 0,
        assists = 0,
        cs10 = 0,
        cs10n = 0,
        finalCs = 0,
        goldDiff = 0,
        missedCsOutOfRange = 0,
        missedCsDeadOrRecalled = 0,
        voidgrubKills = 0,
        baronKills = 0,
        combatActiveItemCasts = 0,
        shopRejections = 0,
        faults = 0;
      for (const g of games) {
        const mapSeat = seatsForSide(g.squadMapSide)[laneIdx]!;
        const d = g.res.diagnostics[mapSeat];
        if (d.won) sWins++;
        kills += d.kills;
        deaths += d.deaths;
        assists += d.assists;
        if (d.csAt10Min !== null) {
          cs10 += d.csAt10Min;
          cs10n++;
        }
        finalCs += d.finalCs;
        goldDiff += d.finalGoldDiff;
        const bill = g.res.report.seats[mapSeat];
        faults += bill.faults.length;
        missedCsOutOfRange += bill.missedCs.outOfRange;
        missedCsDeadOrRecalled += bill.missedCs.deadOrRecalled;
        voidgrubKills += d.voidgrubKills;
        baronKills += d.baronKills;
        combatActiveItemCasts += Object.values(d.combatActiveItemCasts ?? {}).reduce((a, b) => a + (b ?? 0), 0);
        shopRejections += d.rejectedShopOps.length;
      }
      const kda = Number(((kills + assists) / Math.max(1, deaths)).toFixed(2));
      const avgCs10 = cs10n ? Number((cs10 / cs10n).toFixed(1)) : 0;
      const avgFinalCs = Number((finalCs / games.length).toFixed(1));
      const avgG = Math.round(goldDiff / games.length);
      const diag = workspaceDiagnostics(files[seatId]);
      const bytes = workspaceBytes(files[seatId]);
      const compositeScore = Number(
        (
          (sWins / games.length) * 50 +
          Math.max(-20, Math.min(20, avgG / 500)) +
          Math.min(15, kda * 2.5) +
          Math.min(10, avgCs10 / 8) +
          Math.min(5, diag.specialistChampions.length * 0.5) -
          faults * 15
        ).toFixed(2),
      );
      seatMetrics[seatId] = {
        ...sumCombatMetrics(games.map(g => g.res.diagnostics[seatsForSide(g.squadMapSide)[laneIdx]!])),
        wins: sWins,
        games: games.length,
        kills,
        deaths,
        assists,
        kda,
        avgCs10,
        avgFinalCs,
        avgGoldDiff: avgG,
        faultCount: faults,
        missedCsOutOfRange,
        missedCsDeadOrRecalled,
        voidgrubKills,
        baronKills,
        combatActiveItemCasts,
        shopRejections,
        bloatWarnings: coreBloatWarnings(files[seatId]),
        workspaceBytes: bytes,
        activeModuleCount: diag.activeModuleCount,
        specialistCount: diag.specialistChampions.length,
        compositeScore,
      };
    });
    return { wins, games: games.length, avgDurationMin, avgGoldDiff, epics, teamBaronBouts };
  };

  const record: BenchmarkRecord = {
    ts: new Date().toISOString(),
    campaignId: CAMPAIGN_ID,
    generation: gen,
    baselineTemplate: BENCHMARK_TARGET,
    usaVsBaseline: squadSummary('blue'),
    chnVsBaseline: squadSummary('red'),
    seats: seatMetrics,
  };
  mkdirSync(CAMPAIGN_ROOT, { recursive: true });
  const updated = [...existing.filter(b => !sameGeneration(b)), record].sort((a, b) => a.generation - b.generation);
  await atomicFile(BENCHMARKS_PATH, updated.map(row => JSON.stringify(row)).join('\n') + '\n');
  console.log(
    JSON.stringify({
      status: 'benchmarked',
      generation: gen,
      usaVsBaseline: record.usaVsBaseline,
      chnVsBaseline: record.chnVsBaseline,
      seats: record.seats,
    }),
  );
  return record;
}

async function cmdExportVault(): Promise<void> {
  const engine = createEngine();
  const campaignState = await engine.getCampaign(CAMPAIGN_ID);
  const history = readBo5History();
  const latestGen = Math.max(history.bo5s.at(-1)?.bo5 ?? 0, campaignState.currentGeneration);
  const benchmarks = readBenchmarks();
  const ledger = validationHistory();

  mkdirSync(VAULT_DIR, { recursive: true });
  const latestFiles = await engine.files(CAMPAIGN_ID, latestGen);
  const genRecords = await Promise.all(
    Array.from({ length: latestGen + 1 }, (_, g) => engine.generation(CAMPAIGN_ID, g, true)),
  );

  const manifestSeats: Record<string, unknown> = {};
  const summaryLines: string[] = [
    `# Worlds S16 10-Model ${TARGET_BO5S}xBO5 Evolution Strategy Vault (${CAMPAIGN_ID})`,
    '',
    `- Updated At: \`${new Date().toISOString()}\``,
    `- Completed BO5s: **${latestGen} / ${TARGET_BO5S}** (USA ${history.usaBo5Wins} - ${history.chnBo5Wins} CHN, ${history.totalGames} games total)`,
    `- Current primary routing uses Codex CLI for B4, Cursor CLI for B2/B3, and OpenRouter / OpenAI API gateways for the other seats. The call counts include earlier routes.`,
    '',
    `| Seat | Family | Primary Channel | Model | Latest Gen | Best Bench Gen | Best Score | Latest KB / 512 | Specialists | Cost (USD) |`,
    '| :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |',
  ];

  for (const seat of SEAT_IDS) {
    const family = familyForSeat(seat);
    const slug = `${seat}-${family}`;
    const seatDir = join(VAULT_DIR, slug);
    mkdirSync(seatDir, { recursive: true });

    const latestDir = join(seatDir, 'latest');
    await SeatWorkspace.fromFiles(latestFiles[seat]).saveToDisk(latestDir);
    await jsonFile(join(latestDir, 'meta.json'), {
      seatId: seat,
      family,
      channel: PARTICIPANTS[seat].primaryChannel,
      modelId: PARTICIPANTS[seat].modelId,
      generation: latestGen,
      workspaceBytes: workspaceBytes(latestFiles[seat]),
    });

    const evolvedBench = benchmarks.filter((b) => b.generation > 0 && b.generation <= latestGen);
    const pool = evolvedBench.length > 0 ? evolvedBench : benchmarks.filter((b) => b.generation <= latestGen);
    const ranked = [...pool].sort(
      (a, b) => b.seats[seat].compositeScore - a.seats[seat].compositeScore || b.generation - a.generation,
    );
    const bestBench = ranked[0];
    const bestGen = bestBench ? bestBench.generation : latestGen;
    const bestFiles = bestGen === latestGen ? latestFiles[seat] : (await engine.files(CAMPAIGN_ID, bestGen))[seat];
    const bestDir = join(seatDir, 'best-checkpoint');
    await SeatWorkspace.fromFiles(bestFiles).saveToDisk(bestDir);
    await jsonFile(join(bestDir, 'meta.json'), {
      seatId: seat,
      family,
      channel: PARTICIPANTS[seat].primaryChannel,
      modelId: PARTICIPANTS[seat].modelId,
      selectedGeneration: bestGen,
      benchmark: bestBench?.seats[seat] ?? null,
    });

    const seatCalls = ledger.filter((l) => l.seatId === seat);
    const totalCostUsd = Number(seatCalls.reduce((s, c) => s + (c.costUsd ?? 0), 0).toFixed(4));
    const repairs = seatCalls.filter((c) => c.repair).length;
    const rollbacks = seatCalls.filter((c) => c.finalRollback).length;
    const drafts = seatCalls.filter((c) => c.draft).length;
    const platformRechecks = seatCalls.filter((c) => c.rechecked).length;
    const fallbacks = seatCalls.filter((c) => c.usedFallback).length;

    await jsonFile(join(seatDir, 'evolution-log.json'), {
      seatId: seat,
      family,
      displayName: FAMILIES[family].displayName,
      primaryChannel: PARTICIPANTS[seat].primaryChannel,
      modelId: PARTICIPANTS[seat].modelId,
      latestGeneration: latestGen,
      bestGeneration: bestGen,
      totals: {
        calls: seatCalls.length,
        totalTokens: seatCalls.reduce((s, c) => s + (c.totalTokens ?? 0), 0),
        totalCostUsd,
        drafts,
        platformRechecks,
        repairs,
        rollbacks,
        fallbacks,
        latestBytes: workspaceBytes(latestFiles[seat]),
        quotaBytes: WORKSPACE_LIMIT_BYTES,
      },
      history: genRecords.map((rec) => ({
        generation: rec.generation,
        version: rec.seats[seat].version,
        expression: rec.seats[seat].expression,
        summary: rec.seats[seat].summary,
        changedFileCount: rec.seats[seat].changedFiles.length,
        specialistChampions: rec.seats[seat].specialistChampions ?? [],
        wins: rec.evaluation?.seats[seat].wins ?? null,
        losses: rec.evaluation?.seats[seat].losses ?? null,
        deaths: rec.evaluation?.seats[seat].deaths ?? null,
      })),
    });

    const kb = (workspaceBytes(latestFiles[seat]) / 1024).toFixed(1);
    const specs = genRecords[latestGen]!.seats[seat].specialistChampions?.length ?? 0;
    manifestSeats[seat] = {
      slug,
      family,
      primaryChannel: PARTICIPANTS[seat].primaryChannel,
      modelId: PARTICIPANTS[seat].modelId,
      latestGeneration: latestGen,
      bestGeneration: bestGen,
      bestScore: bestBench?.seats[seat].compositeScore ?? null,
      latestBytes: workspaceBytes(latestFiles[seat]),
      specialists: specs,
      totalCostUsd,
      drafts,
      platformRechecks,
      repairs,
      rollbacks,
      fallbacks,
    };
    summaryLines.push(
      `| ${seat} | ${FAMILIES[family].displayName} | \`${PARTICIPANTS[seat].primaryChannel}\` | \`${PARTICIPANTS[seat].modelId}\` | Gen ${latestGen} | Gen ${bestGen} | ${bestBench?.seats[seat].compositeScore ?? '-'} | ${kb} KB | ${specs} | $${totalCostUsd.toFixed(4)} |`,
    );
  }

  const grandCostUsd = Number(ledger.reduce((s, c) => s + (c.costUsd ?? 0), 0).toFixed(4));
  const warRoomLedger = readWarRoomLedger().filter((l) => l.campaignId === CAMPAIGN_ID);
  const warRoomCostUsd = Number(warRoomLedger.reduce((s, c) => s + (c.costUsd ?? 0), 0).toFixed(4));
  const warRoomTokens = warRoomLedger.reduce((s, c) => s + (c.totalTokens ?? 0), 0);
  const combinedCostUsd = Number((grandCostUsd + warRoomCostUsd).toFixed(4));
  const channelCounts: Record<FourChannel, number> = {
    ai_studio: 0,
    agy_subagent: 0,
    codex_subagent: 0,
    cursor_cli: 0,
    openrouter: 0,
    openai_api: 0,
  };
  for (const c of ledger) channelCounts[c.channel] = (channelCounts[c.channel] ?? 0) + 1;

  await jsonFile(join(VAULT_DIR, 'MANIFEST.json'), {
    campaignId: CAMPAIGN_ID,
    bpMode: BP_MODE,
    ...(BP_MODE !== 'rank_scrim' ? { usaCoachModel: USA_COACH_MODEL, chnCoachModel: CHN_COACH_MODEL } : {}),
    updatedAt: new Date().toISOString(),
    completedBo5s: latestGen,
    targetBo5s: TARGET_BO5S,
    bo5Score: { usa: history.usaBo5Wins, chn: history.chnBo5Wins, totalGames: history.totalGames },
    channelCounts,
    evolutionCostUsd: grandCostUsd,
    warRoomCalls: warRoomLedger.length,
    warRoomTokens,
    warRoomCostUsd,
    totalCostUsd: combinedCostUsd,
    seats: manifestSeats,
  });

  summaryLines.push(
    '',
    `**BP Mode**: \`${BP_MODE}\`${BP_MODE !== 'rank_scrim' ? ` (USA Coach: \`${USA_COACH_MODEL}\`, CHN Coach: \`${CHN_COACH_MODEL}\`)` : ''}`,
    `**4-Channel Audit Counts**: \`${JSON.stringify(channelCounts)}\``,
    `**Evolution Tracked Cost**: \`$${grandCostUsd.toFixed(4)} USD\` | **War-Room BP & Debrief Cost**: \`$${warRoomCostUsd.toFixed(4)} USD\` (${warRoomLedger.length} calls, ${warRoomTokens.toLocaleString()} tokens) | **Grand Total**: \`$${combinedCostUsd.toFixed(4)} USD\``,
  );
  await atomicFile(join(VAULT_DIR, 'SUMMARY.md'), summaryLines.join('\n') + '\n');
  const snapshot = join(VAULT_DIR, 'snapshots', 'gen-' + latestGen);
  const benchmarkReady = latestGen === 0 || latestGen === campaignState.currentGeneration || benchmarks.some((b) => b.generation === latestGen);
  if (benchmarkReady && !existsSync(snapshot)) await publishDirectory(snapshot, async stage => {
    for (const seat of SEAT_IDS) {
      const slug = seat + '-' + familyForSeat(seat);
      await cp(join(VAULT_DIR, slug), join(stage, slug), { recursive: true });
    }
    for (const file of ['MANIFEST.json', 'SUMMARY.md']) await copyFile(join(VAULT_DIR, file), join(stage, file));
  });
  console.log(JSON.stringify({ status: 'vault_exported', vaultDir: VAULT_DIR, latestGen, evolutionCostUsd: grandCostUsd, warRoomCostUsd, totalCostUsd: combinedCostUsd, channelCounts }));
}

async function cmdSummary(): Promise<void> {
  const engine = createEngine();
  const state = await engine.getCampaign(CAMPAIGN_ID);
  const history = readBo5History();
  const benchmarks = readBenchmarks();
  const ledger = validationHistory();
  const warRoomLedger = readWarRoomLedger().filter((l) => l.campaignId === CAMPAIGN_ID);

  const emptyStats = () => ({ calls: 0, ok: 0, drafts: 0, platformRechecks: 0, repairs: 0, rollbacks: 0, costUsd: 0 });
  const channelStats: Record<FourChannel, ReturnType<typeof emptyStats>> = {
    ai_studio: emptyStats(),
    agy_subagent: emptyStats(),
    codex_subagent: emptyStats(),
    cursor_cli: emptyStats(),
    openrouter: emptyStats(),
    openai_api: emptyStats(),
  };
  for (const c of ledger) {
    const st = channelStats[c.channel] ?? (channelStats[c.channel] = emptyStats());
    st.calls++;
    if (c.accepted) st.ok++;
    if (c.draft) st.drafts++;
    if (c.rechecked) st.platformRechecks++;
    if (c.repair) st.repairs++;
    if (c.finalRollback) st.rollbacks++;
    st.costUsd += c.costUsd ?? 0;
  }
  for (const st of Object.values(channelStats)) st.costUsd = Number(st.costUsd.toFixed(4));

  const evolutionCostUsd = Number(ledger.reduce((s, c) => s + (c.costUsd ?? 0), 0).toFixed(4));
  const warRoomCostUsd = Number(warRoomLedger.reduce((s, c) => s + (c.costUsd ?? 0), 0).toFixed(4));
  const warRoomTokens = warRoomLedger.reduce((s, c) => s + (c.totalTokens ?? 0), 0);

  console.log(
    JSON.stringify(
      {
        campaignId: CAMPAIGN_ID,
        bpMode: BP_MODE,
        ...(BP_MODE !== 'rank_scrim' ? { usaCoachModel: USA_COACH_MODEL, chnCoachModel: CHN_COACH_MODEL } : {}),
        completedBo5s: history.bo5s.length,
        publishedGeneration: state.currentGeneration,
        targetBo5s: TARGET_BO5S,
        bo5Score: { usa: history.usaBo5Wins, chn: history.chnBo5Wins, totalGames: history.totalGames },
        bo5History: history.bo5s,
        benchmarks: benchmarks.map((b) => ({
          generation: b.generation,
          usaVsBaseline: b.usaVsBaseline,
          chnVsBaseline: b.chnVsBaseline,
        })),
        channelStats,
        evolutionCostUsd,
        warRoomCalls: warRoomLedger.length,
        warRoomTokens,
        warRoomCostUsd,
        totalCostUsd: Number((evolutionCostUsd + warRoomCostUsd).toFixed(4)),
        totalCalls: ledger.length,
        totalTokens: ledger.reduce((s, c) => s + (c.totalTokens ?? 0), 0),
      },
      null,
      2,
    ),
  );
}

// ---------- Zero-Cost Pre-Flight Dry-Run Verification ----------

async function cmdDryRun(): Promise<void> {
  console.error('[dry-run] 1/5 Verifying strict 4-channel guard (zero paid calls)...');
  const creds = gatewayEndpoints();
  const bindings = buildStrictGatewayBindings(creds);
  assertStrictFourChannelBindings(bindings);
  const offlineKeys = { OPENROUTER_API_KEY: 'dry-run', OPENAI_API_KEY: 'dry-run' };
  const allTen = evolutionBindingsForSeats(creds, SEAT_IDS, offlineKeys);
  if (
    allTen.B1?.model !== 'google/gemini-4-neon' ||
    allTen.B1?.apiKeyEnv !== 'OPENAI_API_KEY' ||
    (allTen.B1?.fallbacks?.length ?? 0) !== 1
  ) {
    throw new Error('B1 primary must strictly bind to OpenAI-compatible google/gemini-4-neon with OpenRouter backup (AGY subagent handles final fallback)');
  }
  const remote = evolutionBindingsForSeats(creds, REMOTE_SEATS, offlineKeys);
  if (remote.B1 || Object.keys(remote).length !== 9 || evolutionBindingsForSeats(creds, ['B4'], {}).B4) {
    throw new Error('Remote evolution must exclude B1 by default and permit Codex-only B4');
  }
  const coachBindings = buildWarRoomBindings(creds, 'coach_only', offlineKeys);
  const expectedUsaHttpModel = /^cursor\//i.test(USA_COACH_MODEL) ? 'anthropic/claude-opus-5.5' : USA_COACH_MODEL;
  if (
    Object.keys(coachBindings).length !== 2 ||
    coachBindings['coach:usa']?.model !== expectedUsaHttpModel ||
    coachBindings['coach:chn']?.model !== CHN_COACH_MODEL.replace(/^r[12]\//i, '') ||
    Object.values(coachBindings).some((b) => !ALLOWED_EXTERNAL_KEY_ENVS.has(b.apiKeyEnv))
  ) {
    throw new Error('coach_only must bind only the two configured coaches on approved OpenRouter/OpenAI gateways');
  }

  // Negative tests: AI Studio (even for B1), gemini-4-hydrogen on B1, and unauthorized external hosts MUST all be rejected!
  let rejectedAiStudioB1 = false;
  try {
    assertStrictFourChannelBindings({
      B1: {
        model: 'gemini-4-neon',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        apiKeyEnv: 'AI_STUDIO_API_KEY',
      },
    });
  } catch {
    rejectedAiStudioB1 = true;
  }
  let rejectedHydrogenB1 = false;
  try {
    assertStrictFourChannelBindings({
      B1: {
        model: 'google/gemini-4-hydrogen',
        baseUrl: creds.r2BaseUrl,
        apiKeyEnv: 'OPENAI_API_KEY',
      },
    });
  } catch {
    rejectedHydrogenB1 = true;
  }
  let rejectedUnauthorizedHost = false;
  try {
    assertStrictFourChannelBindings({
      B5: {
        model: 'meta/muse-spark-1.3-contributor',
        baseUrl: 'https://untrusted.example.invalid/v1',
        apiKeyEnv: 'UNTRUSTED_API_KEY',
      },
    });
  } catch {
    rejectedUnauthorizedHost = true;
  }
  if (!rejectedAiStudioB1 || !rejectedHydrogenB1 || !rejectedUnauthorizedHost) {
    throw new Error(
      `Channel Guard negative test failed: aiStudioB1=${rejectedAiStudioB1}, hydrogenB1=${rejectedHydrogenB1}, unauthorizedHost=${rejectedUnauthorizedHost}`,
    );
  }
  console.error('[dry-run] Channel guard PASS (B1 neon + AGY fallback, B2/B3 Cursor CLI, B4 Codex, OpenRouter/OpenAI seats & coaches; AI Studio & hydrogen banned)');

  console.error(`[dry-run] 2/5 Loading & smoke-testing all 10 Gen 0 seed seats from ${SEED_VAULT_NAME} (${SEED_MODE})${SEED_CORE_RESET ? ' (hybrid core reset)' : ''}...`);
  const gen0Files = loadSeedGen0Workspaces();
  for (const seat of SEAT_IDS) {
    const ws = SeatWorkspace.fromFiles(gen0Files[seat]);
    const smoke = smokeTestWorkspace(ws, 100, { lolRules: true });
    if (!smoke.ok) {
      throw new Error(`Gen 0 seat ${seat} failed smoke: ${smoke.fault?.error ?? 'unknown'}`);
    }
  }
  console.error('[dry-run] All 10 Gen 0 workspaces passed 100-tick smoke cleanly');

  console.error('[dry-run] 3/5 Simulating 1 offline Fearless Draft BO5 (first to 3 wins) + replay health scan...');
  const tmpDir = join(tmpdir(), `s16-bo5-dryrun-${Date.now()}`);
  mkdirSync(tmpDir, { recursive: true });
  try {
    const history = emptyHistoryState();
    const seatSpecialists = bySeat((s) => workspaceDiagnostics(gen0Files[s]).specialistChampions);
    const coach = new Bo5AdaptiveCoach({ catalog: LOL_CATALOG, history, seatSpecialists });
    const coaches = { blue: coach, red: coach };
    let fearlessHistory: FearlessHistory = [];
    const seenPicks = new Set<string>();
    const score = { usa: 0, chn: 0 };
    const games: Bo5GameRecord[] = [];
    const matches: MatchScrimTelemetry[] = [];
    const diagnostics: MatchDiagnostics[] = [];
    let firstDryRunReplay: { manifest: ReplayManifest; frameData: Uint8Array<ArrayBuffer> } | undefined;

    while (score.usa < 3 && score.chn < 3) {
      const gameNumber = games.length + 1;
      const matchId = `dryrun-bo5-game-${gameNumber}`;
      const gameSeed = gameSeedFor(BASE_SEED + 12345, gameNumber - 1, true);
      const swapped = gameNumber % 2 === 0;
      const sides: Record<Side, Side> = swapped ? { blue: 'red', red: 'blue' } : { blue: 'blue', red: 'red' };
      const seatMeta = bySeat((phys) => ({ trainingSeat: swapped ? opponent(phys) : phys, version: 'dryrun-g0' }));
      const trainingSeats = bySeat((s) => seatMeta[s].trainingSeat);

      const { draft, playbooks } = await draftGame(
        LOL_CATALOG,
        coaches,
        {
          gameNumber,
          seed: gameSeed,
          reports: matches,
          diagnostics,
          trainingSeats,
          participants: bySeat((s) => ENGINE_PARTICIPANTS[trainingSeats[s]]),
        },
        fearlessHistory,
        true,
      );

      // Verify Fearless Draft never duplicates a picked champion across games in the BO5
      for (const s of SEAT_IDS) {
        const { championId: champ, keystone, junglePet } = draft.assignments[s];
        const directive = playbooks[sideOf(s)].seatDirectives[s];
        if (!keystone || directive?.keystone !== keystone || directive.junglePet !== junglePet) {
          throw new Error(`Draft loadout mismatch for ${s} in G${gameNumber}`);
        }
        if (seenPicks.has(champ)) {
          throw new Error(`Fearless Draft violation: champion ${champ} picked twice in dry-run BO5 (G${gameNumber})`);
        }
        seenPicks.add(champ);
      }

      const res = await runWorkerScrim({
        matchId,
        retainReplay: true,
        campaignId: 'dryrun',
        generation: 0,
        gameNumber,
        seed: gameSeed,
        catalog: LOL_CATALOG,
        draft,
        playbooks,
        seatMeta,
        participants: bySeat((s) => ENGINE_PARTICIPANTS[trainingSeats[s]]),
        files: bySeat((s) => gen0Files[trainingSeats[s]]),
      });

      const health = extractReplayHealthMetrics(res.replay!.manifest, res.replay!.frameData, res.report, res.diagnostics);
      if (!firstDryRunReplay && res.replay) firstDryRunReplay = res.replay;
      const winningSquad = sides[res.report.winner];
      if (winningSquad === 'blue') score.usa++;
      else score.chn++;

      games.push({
        gameNumber,
        matchId,
        seed: gameSeed,
        sides,
        winner: res.report.winner,
        winnerMapSide: res.report.winner,
        winningSquad,
        durationMin: Number((res.report.durationTicks / 1200).toFixed(2)),
        draft,
        playbooks,
        finish: res.finish,
        health,
      });
      matches.push(res.report);
      diagnostics.push(res.diagnostics);
      if (fearlessHistory.length < 4 && draft.gameNumber === fearlessHistory.length + 1) {
        fearlessHistory = appendCompletedGameToFearlessHistory(fearlessHistory, draft);
      }
      console.error(
        `[dry-run] G${gameNumber} done: ${winningSquad === 'blue' ? 'USA' : 'CHN'} WIN (${res.report.winner}) ${(res.report.durationTicks / 1200).toFixed(1)}m | score USA ${score.usa}-${score.chn} CHN | breaches=${health.minionOuterBreaches}`,
      );
    }

    console.error('[dry-run] 4/5 Verifying BO5 BP debrief, S16 rules accuracy & B1 materialization...');
    const evaluation = aggregateBatchTelemetry(matches);
    const debrief = buildBo5SeatDebrief({
      seatId: 'B1',
      bo5: 1,
      seriesWinner: score.usa >= 3 ? 'USA' : 'CHN',
      seriesScore: score,
      files: gen0Files.B1,
      games,
      matches,
      diagnostics,
      evalSeat: evaluation.seats.B1,
      externalFeedback: formatBenchmarkFeedback({
        seatId: 'B1', sourceGen: 0, benchmarks: benchmarkPair([], 'dryrun', 0), changedFiles: [],
        workspaceBytes: workspaceBytes(gen0Files.B1), bloatWarnings: coreBloatWarnings(gen0Files.B1),
        currentSeries: evaluation.seats.B1,
      }),
      history,
    });
    const b1Input: EvolutionInput = {
      seatId: 'B1',
      generation: 1,
      files: gen0Files.B1,
      catalog: LOL_CATALOG,
      telemetry: evaluation.seats.B1,
      faults: [],
      matches: diagnostics.map((d) => d.B1),
      coachDebrief: debrief,
    };
    const prompt = buildEvolutionPrompt(b1Input, { pruneHeroFiles: true });
    if (!prompt.includes('radius=140') || prompt.includes('radius=560')) {
      throw new Error('Prompt S16 fountain radius check failed!');
    }
    if (!prompt.includes('lane-safety.js') || !prompt.includes('visibleEnemies[].attackRange')) {
      throw new Error('Prompt missing lane-safety.js or attackRange documentation!');
    }
    const rules = [`${LOL_S16_ITEM_IDS.length} S16 items & 11 exclusive groups`, 'refillableCharges', 'spellbookSwap', 'voidgrubStacks',
      'voidgrub-3', '14:55', '15:00', '20:00', '[EXTERNAL BENCHMARK & PRIOR-ROUND DELTA]', 'objectiveBounties', 'ghost', 'qss_cleanse', 'levelUpSkill', '4s/80 ticks',
      'stunnedTicks', 'silencedTicks', 'applySurvivalAndActives', 'base.reset(init)', 'Hextech', 'Chemtech'];
    const missingRules = rules.filter(rule => !prompt.includes(rule));
    if (missingRules.length) throw new Error('Missing S16 prompt rules: ' + missingRules.join(', '));
    if (!prompt.includes('BO5 FULL BP') || !prompt.includes('OBJECTIVE S16 HEALTH TELEMETRY')) {
      throw new Error('Prompt missing BP table or S16 health telemetry!');
    }
    const sampleXp = games[0]!.health.seats.B1.laneXpAttendPct;
    if (sampleXp === null || sampleXp <= 0) {
      throw new Error(`Replay health extractor sanity check failed: B1 G1 laneXpAttendPct=${String(sampleXp)}`);
    }
    writeB1Debrief(tmpDir, b1Input, 1);
    if (readFileSync(join(tmpDir, 'b1-prompt.txt'), 'utf8') !== prompt ||
        !readFileSync(join(tmpDir, 'b1-debrief.md'), 'utf8').includes(debrief)) {
      throw new Error('Incomplete B1 prompt or debrief');
    }

    console.error('[dry-run] 5/5 Verifying applyEvolutionReply, review room & multi-hero validation roundtrip...');
    const sampleReplay = unpackMatchReplay(firstDryRunReplay!.manifest, firstDryRunReplay!.frameData);
    const reviewEvidence = extractReviewEvidence(matches[0]!, sampleReplay);
    const stubReviewClient = createStubReviewClient();
    const quickReview = await runReviewRoom({
      mode: 'quick',
      gameNumber: 1,
      bo5: 1,
      client: stubReviewClient,
      coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
      playerSlots: bySeat((s) => s),
      evidence: reviewEvidence,
      workspacesBySeat: gen0Files,
    });
    const fullReview = await runReviewRoom({
      mode: 'full',
      gameNumber: games.length,
      bo5: 1,
      client: stubReviewClient,
      coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
      playerSlots: bySeat((s) => s),
      evidence: reviewEvidence,
      workspacesBySeat: gen0Files,
      previousTeamNotes: {
        blue: quickReview.blue!.r4Resolution.teamNotesMd,
        red: quickReview.red!.r4Resolution.teamNotesMd,
      },
    });
    if (!fullReview.blue?.accountabilityAudit.previousTeamNotesPresent || fullReview.blue.r3Responses.length !== 5) {
      throw new Error('Dry-run review room verification failed');
    }
    const teamNotes = fullReview.blue.r4Resolution.teamNotesMd;
    const b1WithNotes: EvolutionInput = {
      ...b1Input,
      files: { ...b1Input.files, 'team_notes.md': teamNotes, 'notes.md': '# B1 Private Notes\n- initial\n' },
      teamNotes,
    };
    const mockReply = JSON.stringify({
      edits: [
        {
          path: 'priorities.js',
          source: gen0Files.B1['priorities.js']! + '\n// dry-run verified\n',
        },
        { path: 'team_notes.md', source: 'TAMPERED_BY_PLAYER' },
        { path: 'notes.md', source: '# B1 Private Notes\n- updated\n' },
      ],
      summary: '干跑校验：验证补丁应用、双笔记保护与多英雄冒烟通过。',
      expression: 'think',
    });
    const rev = applyEvolutionReply(b1WithNotes, mockReply);
    if (rev.files['team_notes.md'] !== teamNotes || !rev.files['notes.md']?.includes('- updated')) {
      throw new Error('Dry-run dual-notes invariant failed');
    }
    const scope = measureCodeHotfixScope(b1WithNotes.files, rev.files);
    if (scope.changedCodeFiles > DEFAULT_QUICK_HOTFIX_BUDGET.maxCodeFiles) {
      throw new Error(`Dry-run quick hotfix scope unexpected: ${JSON.stringify(scope)}`);
    }
    const check = await validateCandidateWorkspace(SeatWorkspace.fromFiles(rev.files), b1Input, 'B1');
    if (!check.ok) {
      throw new Error(`Dry-run mock edit validation failed: ${check.error}`);
    }

    const totalFaults = matches.reduce(
      (s, m) => s + SEAT_IDS.reduce((s2, id) => s2 + m.seats[id].faults.length, 0),
      0,
    );
    const totalBreaches = games.reduce((s, g) => s + g.health.minionOuterBreaches, 0);
    console.log(
      JSON.stringify(
        {
          status: 'dry_run_passed',
          fourChannelGuard: 'PASS',
          bo5Score: score,
          gamesPlayed: games.length,
          distinctChampionsPicked: seenPicks.size,
          totalFaults,
          minionOuterBreaches: totalBreaches,
          promptBytes: Buffer.byteLength(prompt, 'utf8'),
          b1SmokeTestedChampions: check.testedChampions,
        },
        null,
        2,
      ),
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

function showcaseBpMode(): BpMode {
  return BP_MODE;
}

async function resolveTargetGen(defaultFallback?: number): Promise<number> {
  const raw = parseArg('gen');
  if (raw !== undefined) return Number(raw);
  if (defaultFallback !== undefined) return defaultFallback;
  return (await createEngine().getCampaign(CAMPAIGN_ID)).currentGeneration;
}

function roundArg(): number {
  const bo5 = Number(parseArg('bo5') ?? 1);
  if (!Number.isSafeInteger(bo5) || bo5 < 1 || bo5 > TARGET_BO5S)
    throw new RangeError(`Invalid --bo5 value: ${bo5} (expected 1..${TARGET_BO5S})`);
  return bo5;
}

async function cmdCodeReview(bo5: number): Promise<void> {
  const dir = bo5CkptDir(bo5);
  const bundlePath = simBundlePath(bo5);
  if (!existsSync(bundlePath)) {
    throw new Error(`Missing sim-bundle for BO5 #${bo5}: ${bundlePath}`);
  }
  const bundle = await readJson<Bo5SimBundle>(bundlePath);
  const seriesDir = join(CAMPAIGN_ROOT, 'series', `bo5-${String(bo5).padStart(2, '0')}`);
  const feedback = await loadRoundFeedback(bundle, createEngine());

  const warRoomClient = createHttpWarRoomClient({
    bindings: buildWarRoomBindings(gatewayEndpoints(), 'coach_only'),
    fetch: longTimeoutFetch,
    timeoutMs: 260_000,
    idleTimeoutMs: 45_000,
    onCall: (rec) => {
      appendWarRoomLedger({
        ...rec,
        ts: new Date().toISOString(),
        campaignId: CAMPAIGN_ID,
        bo5,
      });
    },
  });

  const workspacesBySeat = bySeat((s) => bundle.seatInputs[s].files);
  const reviews = await runHeadCoachCodeReview({
    bo5,
    client: warRoomClient,
    coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
    squadNames: { blue: 'USA', red: 'CHN' },
    workspacesBySeat,
    seatVodSummaries: feedback.vod,
    debriefs: feedback.debriefs,
  });

  await jsonFile(join(seriesDir, 'coach-code-reviews.json'), reviews);

  refreshSeatInputs(bundle, { ...feedback, reviews });
  await jsonFile(bundlePath, bundle);
  writeB1Debrief(dir, bundle.seatInputs.B1, bo5);

  console.log(
    JSON.stringify({
      status: 'code_review_done',
      bo5,
      blueOk: seatsForSide('blue').filter((s) => !reviews[s].fallbackUsed).length,
      redOk: seatsForSide('red').filter((s) => !reviews[s].fallbackUsed).length,
      suggestionsBySeat: bySeat((s) => reviews[s].bugs.length),
      fallbacks: SEAT_IDS.filter((s) => reviews[s].fallbackUsed),
      totalCostUsd: Number(SEAT_IDS.reduce((sum, s) => sum + reviews[s].costUsd, 0).toFixed(4)),
    }),
  );
}

const SCRIM_HISTORY_ALIASES: Record<string, string> = {
  s1: 'worlds-s16-s1',
  v10: 'worlds-s16-v10-hybrid-1bo5',
  v9: 'worlds-s16-v9-hybrid-5bo5',
  v8: 'worlds-s16-v8-hybrid-5bo5',
  v7: 'worlds-s16-v7-hybrid-6bo5',
  v6: 'worlds-s16-v6-patch26-10bo5',
  v5: 'worlds-s16-v5-coach-10bo5',
};

function resolveScrimHistoryCampaignIds(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const token = part.trim();
    if (!token) continue;
    const id = SCRIM_HISTORY_ALIASES[token.toLowerCase()] ?? token;
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

interface MultiGenScoutingPack {
  campaignIds: string[];
  weights: number[];
  totalBo5s: number;
  totalGames: number;
  scrimLab: boolean;
  graduatedBySeat: Record<SeatId, string[]>;
  scoutingBrief: string;
  teamScrimBriefsBySquad?: Record<'USA' | 'CHN', string>;
  buildDossiersForSide: (physSide: Side, trainingSeats: Record<SeatId, SeatId>) => SeatDraftDossier[];
  dossiersBySquad: Record<'USA' | 'CHN', SeatDraftDossier[]>;
  cleanMemoriesBySquad: Record<'USA' | 'CHN', CoachMemory>;
}

const SCRIM_LAB_SPOTLIGHT_BY_ROLE: Record<ReturnType<typeof roleOf>, readonly string[]> = {
  top: ['gwen', 'fiora', 'camille', 'ksante', 'ambessa', 'jayce', 'jax', 'renekton', 'yone', 'irelia', 'kennen', 'rumble'],
  jungle: ['viego', 'lee_sin', 'xin_zhao', 'briar', 'belveth', 'lillia', 'kindred', 'nocturne', 'nidalee', 'elise', 'ekko', 'graves'],
  mid: ['aurora', 'hwei', 'mel', 'sylas', 'ahri', 'viktor', 'zed', 'yasuo', 'yone', 'akali', 'leblanc', 'azir', 'vex', 'syndra'],
  bot: ['zeri', 'lucian', 'smolder', 'varus', 'jhin', 'jinx', 'nilah', 'aphelios', 'ezreal', 'corki', 'miss_fortune', 'samira'],
  support: ['thresh', 'leona', 'rell', 'braum', 'bard', 'pyke', 'rakan', 'nami', 'morgana', 'milio', 'lux', 'janna'],
};

function buildMultiGenScoutingPack(
  campaignIds: readonly string[],
  seatSpecialists: Record<SeatId, readonly string[]>,
  packOptions: {
    scrimLab?: boolean;
    catalog?: readonly LolChampionSpec[];
    sourceGen?: number;
    filesBySeat?: Record<SeatId, WorkspaceFiles>;
  } = {},
): MultiGenScoutingPack {
  const scrimLab = Boolean(packOptions.scrimLab);
  const catalogList = packOptions.catalog ?? LOL_CATALOG;
  const genLabel = packOptions.sourceGen !== undefined ? `Gen ${packOptions.sourceGen}` : 'latest';
  const multiProcessDom = loadCampaignProcessDominance(campaignIds);
  // Sharply decay pre-S1 legacy eras so ancient pre-passive comfort illusions never override current-engine results.
  const defaultWeights = [1.0, 0.25, 0.06, 0.03];
  const weights = campaignIds.map((_, i) => defaultWeights[i] ?? 0.03);

  let totalBo5s = 0;
  let totalGames = 0;
  let usaBo5Wins = 0;
  let chnBo5Wins = 0;
  let usaGames = 0;
  let chnGames = 0;
  let blueMapWins = 0;
  let redMapWins = 0;
  let blueMapGames = 0;
  let usaBlueW = 0, usaBlueG = 0, usaRedW = 0, usaRedG = 0;
  let durSumMin = 0;
  let durCount = 0;

  let latestUsaW = 0, latestChnW = 0, latestBlueW = 0, latestRedW = 0;

  const champAcc = new Map<string, { g: number; w: number; wg: number; ww: number; latestG: number; latestW: number }>();
  const seatChampAcc = new Map<
    string,
    { g: number; w: number; wg: number; ww: number; k: number; d: number; a: number; latestG: number; latestW: number }
  >();
  const comboAcc = new Map<string, { label: string; g: number; w: number; wg: number; ww: number }>();
  const matchupAcc = new Map<string, { lane: string; a: string; b: string; g: number; aWins: number; wg: number; waWins: number }>();
  const cleanMemoriesBySquad: Record<'USA' | 'CHN', CoachMemory> = {
    USA: createEmptyCoachMemory(),
    CHN: createEmptyCoachMemory(),
  };

  for (let idx = 0; idx < campaignIds.length; idx++) {
    const cid = campaignIds[idx]!;
    const weight = weights[idx]!;
    const campDir = join(DATA_DIR, 'campaigns', cid);
    const bhPath = join(campDir, 'bo5-history.json');
    if (existsSync(bhPath)) {
      const h = JSON.parse(readFileSync(bhPath, 'utf8')) as Bo5HistoryState;
      totalBo5s += h.bo5s.length;
      usaBo5Wins += h.usaBo5Wins;
      chnBo5Wins += h.chnBo5Wins;
      for (const b of h.bo5s) {
        usaGames += b.usaScore;
        chnGames += b.chnScore;
        if (idx === 0) {
          latestUsaW += b.usaScore;
          latestChnW += b.chnScore;
        }
      }
      for (const [slug, st] of Object.entries(h.championStats ?? {})) {
        const cur = champAcc.get(slug) ?? { g: 0, w: 0, wg: 0, ww: 0, latestG: 0, latestW: 0 };
        cur.g += st.games;
        cur.w += st.wins;
        cur.wg += st.games * weight;
        cur.ww += st.wins * weight;
        if (idx === 0) {
          cur.latestG += st.games;
          cur.latestW += st.wins;
        }
        champAcc.set(slug, cur);
      }
      for (const [sk, st] of Object.entries(h.seatChampionStats ?? {})) {
        const cur = seatChampAcc.get(sk) ?? { g: 0, w: 0, wg: 0, ww: 0, k: 0, d: 0, a: 0, latestG: 0, latestW: 0 };
        cur.g += st.games;
        cur.w += st.wins;
        cur.wg += st.games * weight;
        cur.ww += st.wins * weight;
        cur.k += st.kills;
        cur.d += st.deaths;
        cur.a += st.assists;
        if (idx === 0) {
          cur.latestG += st.games;
          cur.latestW += st.wins;
        }
        seatChampAcc.set(sk, cur);
      }
    }

    // Read real generations/*/matches.json for exact map-side win rates, synergy combos & lane matchups
    const gensDir = join(campDir, 'generations');
    if (existsSync(gensDir)) {
      const genEntries = readdirSync(gensDir)
        .filter((n) => /^\d+$/.test(n))
        .sort((a, b) => Number(a) - Number(b));
      for (const genName of genEntries) {
        const mp = join(gensDir, genName, 'matches.json');
        if (!existsSync(mp)) continue;
        let arr: MatchScrimTelemetry[] = [];
        try {
          const parsed = JSON.parse(readFileSync(mp, 'utf8')) as unknown;
          if (Array.isArray(parsed)) arr = parsed as MatchScrimTelemetry[];
        } catch {
          continue;
        }
        for (const m of arr) {
          if (!m || (m.winner !== 'blue' && m.winner !== 'red') || !m.seats) continue;
          totalGames++;
          blueMapGames++;
          if (m.winner === 'blue') blueMapWins++;
          else redMapWins++;
          if (idx === 0) {
            if (m.winner === 'blue') latestBlueW++;
            else latestRedW++;
          }
          if (typeof m.durationTicks === 'number' && m.durationTicks > 0) {
            durSumMin += m.durationTicks / (60 * TICK_RATE_HZ);
            durCount++;
          }
          const b1Train = m.seats.B1?.trainingSeat ?? 'B1';
          const usaIsBlue = sideOf(b1Train) === 'blue';
          if (usaIsBlue) {
            usaBlueG++;
            if (m.winner === 'blue') usaBlueW++;
          } else {
            usaRedG++;
            if (m.winner === 'red') usaRedW++;
          }
          // Synergy pairs: Top+JG (0,1), JG+Mid (1,2), Bot+Sup (3,4)
          for (const side of ['blue', 'red'] as const) {
            const sideSeats = seatsForSide(side);
            const won = m.winner === side;
            const pairs: Array<[string, number, number]> = [
              ['中野', 1, 2],
              ['下路', 3, 4],
              ['上野', 0, 1],
            ];
            for (const [tag, i1, i2] of pairs) {
              const c1 = m.seats[sideSeats[i1]!]?.championId;
              const c2 = m.seats[sideSeats[i2]!]?.championId;
              if (!c1 || !c2) continue;
              const key = `${tag}:${c1}+${c2}`;
              const cur = comboAcc.get(key) ?? { label: `${tag} ${c1}+${c2}`, g: 0, w: 0, wg: 0, ww: 0 };
              cur.g++;
              if (won) cur.w++;
              cur.wg += weight;
              if (won) cur.ww += weight;
              comboAcc.set(key, cur);
            }
          }
          // Direct lane matchups
          const laneNames = ['上路', '打野', '中路', '下路', '辅助'] as const;
          const bSeats = seatsForSide('blue');
          const rSeats = seatsForSide('red');
          for (let li = 0; li < 5; li++) {
            const bc = m.seats[bSeats[li]!]?.championId;
            const rc = m.seats[rSeats[li]!]?.championId;
            if (!bc || !rc || bc === rc) continue;
            const [first, second, firstWon] = bc < rc ? [bc, rc, m.winner === 'blue'] : [rc, bc, m.winner === 'red'];
            const key = `${laneNames[li]}:${first}__${second}`;
            const cur = matchupAcc.get(key) ?? { lane: laneNames[li]!, a: first, b: second, g: 0, aWins: 0, wg: 0, waWins: 0 };
            cur.g++;
            if (firstWon) cur.aWins++;
            cur.wg += weight;
            if (firstWon) cur.waWins += weight;
            matchupAcc.set(key, cur);
          }
        }
      }
    }

    // For the primary active campaign (idx === 0), also ingest all completed showcase BO1/BO5 series on disk
    // with high recency weight so recent post-overhaul wins/losses (e.g. Malphite vs Renekton, B3 Ahri) immediately steer BP!
    if (idx === 0) {
      const showcaseRoot = join(DATA_DIR, 'series');
      if (existsSync(showcaseRoot)) {
        const showcaseWeight = 1.6;
        const seriesDirs = readdirSync(showcaseRoot)
          .filter((d) => d.startsWith(`${cid}-`))
          .sort();
        for (const sName of seriesDirs) {
          const sp = join(showcaseRoot, sName, 'series.json');
          if (!existsSync(sp)) continue;
          try {
            const kdaByTrainSeat = new Map<string, { k: number; d: number; a: number }>();
            const packPath = join(showcaseRoot, sName, 'match-broadcast-pack.json');
            if (existsSync(packPath)) {
              const pack = JSON.parse(readFileSync(packPath, 'utf8')) as {
                scoreboard?: Array<{ seatId?: string; kills?: number; deaths?: number; assists?: number }>;
              };
              for (const row of pack.scoreboard ?? []) {
                if (row?.seatId) {
                  kdaByTrainSeat.set(row.seatId, {
                    k: row.kills ?? 0,
                    d: row.deaths ?? 0,
                    a: row.assists ?? 0,
                  });
                }
              }
            }
            const rawS = JSON.parse(readFileSync(sp, 'utf8')) as {
              games?: Array<{ telemetry?: MatchScrimTelemetry }>;
            };
            for (const gEntry of rawS.games ?? []) {
              const m = gEntry?.telemetry;
              if (!m || (m.winner !== 'blue' && m.winner !== 'red') || !m.seats) continue;
              totalGames++;
              blueMapGames++;
              if (m.winner === 'blue') {
                blueMapWins++;
                latestBlueW++;
              } else {
                redMapWins++;
                latestRedW++;
              }
              if (typeof m.durationTicks === 'number' && m.durationTicks > 0) {
                durSumMin += m.durationTicks / (60 * TICK_RATE_HZ);
                durCount++;
              }
              const b1Train = m.seats.B1?.trainingSeat ?? 'B1';
              const usaIsBlue = sideOf(b1Train) === 'blue';
              const usaWon = (usaIsBlue && m.winner === 'blue') || (!usaIsBlue && m.winner === 'red');
              if (usaWon) {
                usaGames++;
                latestUsaW++;
              } else {
                chnGames++;
                latestChnW++;
              }
              if (usaIsBlue) {
                usaBlueG++;
                if (m.winner === 'blue') usaBlueW++;
              } else {
                usaRedG++;
                if (m.winner === 'red') usaRedW++;
              }
              const killsFromTraces = new Map<SeatId, number>();
              for (const phys of SEAT_IDS) {
                for (const dt of m.seats[phys]?.deathTraces ?? []) {
                  if (dt.killer && SEAT_IDS.includes(dt.killer as SeatId)) {
                    killsFromTraces.set(dt.killer as SeatId, (killsFromTraces.get(dt.killer as SeatId) ?? 0) + 1);
                  }
                }
              }
              for (const phys of SEAT_IDS) {
                const st = m.seats[phys];
                if (!st?.championId) continue;
                const trainSeat = st.trainingSeat ?? phys;
                const won = sideOf(phys) === m.winner;
                const cCur = champAcc.get(st.championId) ?? { g: 0, w: 0, wg: 0, ww: 0, latestG: 0, latestW: 0 };
                cCur.g++;
                if (won) cCur.w++;
                cCur.wg += showcaseWeight;
                if (won) cCur.ww += showcaseWeight;
                cCur.latestG++;
                if (won) cCur.latestW++;
                champAcc.set(st.championId, cCur);

                const sk = `${trainSeat}:${st.championId}`;
                const sCur = seatChampAcc.get(sk) ?? { g: 0, w: 0, wg: 0, ww: 0, k: 0, d: 0, a: 0, latestG: 0, latestW: 0 };
                const kda = kdaByTrainSeat.get(trainSeat);
                sCur.g++;
                if (won) sCur.w++;
                sCur.wg += showcaseWeight;
                if (won) sCur.ww += showcaseWeight;
                sCur.k += kda ? kda.k : (killsFromTraces.get(phys) ?? 0);
                sCur.d += kda ? kda.d : (st.deathTraces?.length ?? 0);
                sCur.a += kda ? kda.a : 0;
                sCur.latestG++;
                if (won) sCur.latestW++;
                seatChampAcc.set(sk, sCur);
              }
              for (const side of ['blue', 'red'] as const) {
                const sideSeats = seatsForSide(side);
                const won = m.winner === side;
                const pairs: Array<[string, number, number]> = [
                  ['中野', 1, 2],
                  ['下路', 3, 4],
                  ['上野', 0, 1],
                ];
                for (const [tag, i1, i2] of pairs) {
                  const c1 = m.seats[sideSeats[i1]!]?.championId;
                  const c2 = m.seats[sideSeats[i2]!]?.championId;
                  if (!c1 || !c2) continue;
                  const key = `${tag}:${c1}+${c2}`;
                  const cur = comboAcc.get(key) ?? { label: `${tag} ${c1}+${c2}`, g: 0, w: 0, wg: 0, ww: 0 };
                  cur.g++;
                  if (won) cur.w++;
                  cur.wg += showcaseWeight;
                  if (won) cur.ww += showcaseWeight;
                  comboAcc.set(key, cur);
                }
              }
              const laneNames = ['上路', '打野', '中路', '下路', '辅助'] as const;
              const bSeats = seatsForSide('blue');
              const rSeats = seatsForSide('red');
              for (let li = 0; li < 5; li++) {
                const bc = m.seats[bSeats[li]!]?.championId;
                const rc = m.seats[rSeats[li]!]?.championId;
                if (!bc || !rc || bc === rc) continue;
                const [first, second, firstWon] = bc < rc ? [bc, rc, m.winner === 'blue'] : [rc, bc, m.winner === 'red'];
                const key = `${laneNames[li]}:${first}__${second}`;
                const cur = matchupAcc.get(key) ?? { lane: laneNames[li]!, a: first, b: second, g: 0, aWins: 0, wg: 0, waWins: 0 };
                cur.g++;
                if (firstWon) cur.aWins++;
                cur.wg += showcaseWeight;
                if (firstWon) cur.waWins += showcaseWeight;
                matchupAcc.set(key, cur);
              }
            }
          } catch {
            // Skip malformed showcase record
          }
        }
      }
    }

    // Merge denoised official-match BP memory (ONLY in stage mode; in scrimLab mode wipe stale comfort stereotypes so coaches evaluate Gen 5 with fresh eyes!)
    const cmPath = join(campDir, 'coach-memory.json');
    if (!scrimLab && idx < 2 && existsSync(cmPath)) {
      try {
        const mem = JSON.parse(readFileSync(cmPath, 'utf8')) as Partial<Record<'blue' | 'red', CoachMemory>>;
        for (const [sideKey, sq] of [
          ['blue', 'USA'],
          ['red', 'CHN'],
        ] as const) {
          const src = mem[sideKey];
          if (!src) continue;
          const dst = cleanMemoriesBySquad[sq];
          if (idx === 0) dst.updatedAtBo5 = src.updatedAtBo5;
          for (const item of src.mustBanOpponents ?? []) {
            if (dst.mustBanOpponents.length < 8 && !dst.mustBanOpponents.includes(item)) dst.mustBanOpponents.push(item);
          }
          for (const comp of src.trustedComps ?? []) {
            // Strip training-camp code-repair phrases from official BO1 BP memory
            const cleaned = comp.replace(/[，,]?(前10|资源前30秒|资源后10秒|14分后|20m)[^；;。]*/g, '').trim();
            if (cleaned && dst.trustedComps.length < 6 && !dst.trustedComps.includes(cleaned)) dst.trustedComps.push(cleaned);
          }
        }
      } catch {
        // Ignore malformed memory
      }
    }
  }

  const pct = (w: number, g: number) => (g > 0 ? `${Math.round((w / g) * 100)}%` : 'n/a');
  const chnBlueW = usaRedG - usaRedW;
  const chnBlueG = usaRedG;
  const chnRedW = usaBlueG - usaBlueW;
  const chnRedG = usaBlueG;
  const avgDurMin = durCount > 0 ? (durSumMin / durCount).toFixed(1) : '34.0';

  const topGlobal = [...champAcc.entries()]
    .filter(([, v]) => v.g >= 4 && v.ww / Math.max(0.01, v.wg) >= 0.58)
    .sort((a, b) => b[1].ww / b[1].wg - a[1].ww / a[1].wg || b[1].wg - a[1].wg)
    .slice(0, 12)
    .map(([slug, v]) => {
      const latestTag = v.latestG > 0 ? `,最新v8:${v.latestW}/${v.latestG}` : '';
      return `${slug}(加权${pct(v.ww, v.wg)},总${v.w}/${v.g}${latestTag})`;
    });

  const lowGlobal = [...champAcc.entries()]
    .filter(([, v]) => v.g >= 4 && v.ww / Math.max(0.01, v.wg) <= 0.32)
    .sort((a, b) => a[1].ww / a[1].wg - b[1].ww / b[1].wg || b[1].wg - a[1].wg)
    .slice(0, 8)
    .map(([slug, v]) => `${slug}(${v.w}/${v.g} ${pct(v.w, v.g)})`);

  const topCombos = [...comboAcc.values()]
    .filter((v) => v.g >= 3 && v.ww / Math.max(0.01, v.wg) >= 0.65)
    .sort((a, b) => b.ww / b.wg - a.ww / a.wg || b.g - a.g)
    .slice(0, 10)
    .map((v) => `${v.label}(${v.w}/${v.g} ${pct(v.w, v.g)})`);

  const topMatchups = [...matchupAcc.values()]
    .filter((v) => v.g >= 2 && Math.abs(v.aWins / v.g - 0.5) >= 0.25)
    .sort((a, b) => b.g - a.g || Math.abs(b.aWins / b.g - 0.5) - Math.abs(a.aWins / a.g - 0.5))
    .slice(0, 10)
    .map((v) => {
      const [winC, loseC, wins] = v.aWins >= v.g - v.aWins ? [v.a, v.b, v.aWins] : [v.b, v.a, v.g - v.aWins];
      return `${v.lane} ${winC}压${loseC}(${wins}/${v.g})`;
    });

  const graduatedBySeat = bySeat<string[]>((trainSeat) => {
    const out: string[] = [];
    for (const [k, v] of seatChampAcc.entries()) {
      if (!k.startsWith(`${trainSeat}:`)) continue;
      const slug = k.split(':')[1]!;
      const wr = v.w / Math.max(1, v.g);
      if ((v.latestG >= 3 && v.latestW * 2 >= v.latestG) || (v.g >= 6 && wr >= 0.55)) {
        out.push(slug);
      }
    }
    return out.sort();
  });

  const untestedCount = Math.max(0, catalogList.length - champAcc.size);
  const scoutingLines = scrimLab
    ? [
        `【多代训练赛公开历史战报（合并参考 ${totalBo5s} 轮 BO5 / ${totalGames} 场，本局为全 166 英雄开放的高强度训练赛试阵 BO1）】`,
        `- **交锋大盘**：三代合计 **USA ${usaGames}-${chnGames} CHN**（大场 ${usaBo5Wins}-${chnBo5Wins}），最新 \`v8\` 为 **USA ${latestUsaW}-${latestChnW} CHN**，场均局时 \`${avgDurMin}m\`；当前 166 英雄池尚有 ${untestedCount} 位英雄未获充分实战样本。`,
        `- **蓝红地图边真实胜率（选边/先后手参考）**：全样本 蓝方(SW) ${blueMapWins}/${blueMapGames}(${pct(blueMapWins, blueMapGames)}) vs 红方(NE) ${redMapWins}/${blueMapGames}(${pct(redMapWins, blueMapGames)})；最新 \`v8\` 蓝方 ${latestBlueW}/${latestBlueW + latestRedW}(${pct(latestBlueW, latestBlueW + latestRedW)}) vs 红方 ${latestRedW}/${latestBlueW + latestRedW}(${pct(latestRedW, latestBlueW + latestRedW)})；USA蓝${pct(usaBlueW, usaBlueG)}/红${pct(usaRedW, usaRedG)}，CHN蓝${pct(chnBlueW, chnBlueG)}/红${pct(chnRedW, chnRedG)}。`,
        `- **版本高胜率强点（公开历史实证，对手随时可能选用！）**：${topGlobal.slice(0, 8).join('、') || '暂无'}。`,
        `- **历史低胜率警示（若想练需配好体系与保护）**：${lowGlobal.join('、') || '暂无'}。`,
        topMatchups.length ? `- **已有对位克制参考**：${topMatchups.slice(0, 6).join('、')}。` : '',
        `- **说明**：双方当前均为零故障 \`${genLabel}\` 满血状态，本局全 166 英雄开放，双方各自在队内决定本局试阵课题，彼此不公开对方计划。`,
      ].filter(Boolean)
    : [
        `【赛前多代训练赛官方球探简报（加权合并 ${campaignIds.map((c, i) => `${c}×${weights[i]}`).join(' + ')} 及最新正赛交锋，共 ${totalBo5s} 轮 BO5 / ${totalGames} 场真实对战）】`,
        `- **交锋总盘**：累计 **USA ${usaGames}-${chnGames} CHN**（大场 ${usaBo5Wins}-${chnBo5Wins}），本季 \`${campaignIds[0]}\` 最新样本为 **USA ${latestUsaW}-${latestChnW} CHN**，场均局时 \`${avgDurMin}m\`。`,
        `- **蓝红地图边真实胜率（选边/先后手博弈核心参考）**：全样本 **蓝方(SW) ${blueMapWins}/${blueMapGames} (${pct(blueMapWins, blueMapGames)}) vs 红方(NE) ${redMapWins}/${blueMapGames} (${pct(redMapWins, blueMapGames)})**；最新季蓝方 **${latestBlueW}/${latestBlueW + latestRedW} (${pct(latestBlueW, latestBlueW + latestRedW)})** vs 红方 **${latestRedW}/${latestBlueW + latestRedW} (${pct(latestRedW, latestBlueW + latestRedW)})**；分队细化：USA 在蓝方 ${usaBlueW}/${usaBlueG}(${pct(usaBlueW, usaBlueG)})、在红方 ${usaRedW}/${usaRedG}(${pct(usaRedW, usaRedG)})；CHN 在蓝方 ${chnBlueW}/${chnBlueG}(${pct(chnBlueW, chnBlueG)})、在红方 ${chnRedW}/${chnRedG}(${pct(chnRedW, chnRedG)})。`,
        `- **版本 T0 高胜率答案榜（时间衰减加权）**：${topGlobal.join('、') || '暂无'}。`,
        lowGlobal.length ? `- **版本陷阱/低胜率警戒榜**：${lowGlobal.join('、')}。` : '',
        topCombos.length ? `- **高胜率实证联动组合（>=3 场）**：${topCombos.join('、')}。` : '',
        topMatchups.length ? `- **高频对位克制实证**：${topMatchups.join('、')}。` : '',
        `- **166 英雄池提示**：以上胜率覆盖历史出场过的 ${champAcc.size} 位英雄（已按时间衰减压低旧无被动时代权重并高权并入最近正赛结果）。本场为一局定胜负正赛 BO1（不再迭代代码），所有选手当前均为零故障 \`${genLabel}\` 满血状态，请直接用最新真实胜率与对位克制数据说服或驳回队友请愿，切勿迷信近期连败的旧舒适选！`,
      ].filter(Boolean);

  const buildPrivateTeamBrief = (squad: 'USA' | 'CHN'): string => {
    const sqSeats = seatsForSide(squad === 'USA' ? 'blue' : 'red');
    const restedLine = sqSeats
      .filter((s) => graduatedBySeat[s].length)
      .map((s) => `${s}(${roleOf(s)})=[${graduatedBySeat[s].join(',')}]`)
      .join(' | ');
    return [
      `【仅 ${squad} 队内可见 · 今日训练赛试阵白板（对手不知情）】`,
      `- **今日练兵方向**：我方正赛全局 BO5 里已经练透的常规老绝活（${restedLine || '无'}）今天优先让位留作正赛底牌，重点借这场高强度训练赛磨合清晰的新战术主题（如上核战士单带、野核提速、Poke 拉扯、多核摇摆），并实测低样本潜力股与 166 新池英雄上限！`,
      `- **对抗纪律**：前轮（1–3 手）避免过早裸亮笨重单防肉坦白送五楼康特；且**对手并不知道我方试阵计划，对方随时可能选出任何招牌强点真打**，我方 Ban 位、以抢代 Ban 与防康特照常按真比赛严肃博弈！`,
    ].join('\n');
  };
  const teamScrimBriefsBySquad: Record<'USA' | 'CHN', string> | undefined = scrimLab
    ? { USA: buildPrivateTeamBrief('USA'), CHN: buildPrivateTeamBrief('CHN') }
    : undefined;

  const buildForSeatList = (pairs: ReadonlyArray<{ physSeat: SeatId; trainSeat: SeatId }>): SeatDraftDossier[] =>
    pairs.map(({ physSeat, trainSeat }) => {
      const family = familyForSeat(trainSeat);
      const role = roleOf(physSeat);
      const gradSet = new Set(graduatedBySeat[trainSeat]);
      const rows = [...seatChampAcc.entries()]
        .filter(([k]) => k.startsWith(`${trainSeat}:`))
        .map(([k, v]) => ({
          championId: k.split(':')[1]!,
          games: v.g,
          wins: v.w,
          weightedWr: v.ww / Math.max(0.01, v.wg),
          weightedGames: v.wg,
          kda: Number(((v.k + v.a) / Math.max(1, v.d)).toFixed(1)),
          latestG: v.latestG,
          latestW: v.latestW,
        }));
      const isRoleFit = (slug: string) =>
        (lolLaneAffinity(slug, role) ?? 0) >= 55 ||
        (LOL_FLEX_ROLES[slug] ?? []).includes(role) ||
        (LOL_POCKET_ROLES[slug] ?? []).includes(role);
      const {
        topChampions,
        struggledChampions,
        counterBlades,
        falseComfortTraps,
        archetypeProfiles,
      } = buildDominanceListsForSeat({
        rawRows: rows,
        role,
        specialists: seatSpecialists[trainSeat],
        dom: multiProcessDom[trainSeat],
        requireRoleFit: isRoleFit,
      });
      const struggledSet = new Set(struggledChampions.map((c) => c.championId));
      const trapSet = new Set(falseComfortTraps.map((c) => c.championId));
      const cleanSpecialists = seatSpecialists[trainSeat].filter(
        (slug) => isRoleFit(slug) && !struggledSet.has(slug) && !trapSet.has(slug),
      );
      const privateCodeProfile = summarizeSeatPrivateCodeProfile(trainSeat, packOptions.filesBySeat?.[trainSeat]);
      const latestBest = rows
        .filter((r) => r.latestG > 0 && r.latestW > 0 && !struggledSet.has(r.championId) && !trapSet.has(r.championId) && isRoleFit(r.championId))
        .sort((a, b) => b.latestW - a.latestW || b.weightedWr - a.weightedWr)
        .slice(0, 3)
        .map((r) => `${r.championId}:${r.latestW}/${r.latestG}`);

      let privateScrimNote: string | undefined;
      if (scrimLab) {
        const playedSet = new Set(rows.map((r) => r.championId));
        const spotlight = SCRIM_LAB_SPOTLIGHT_BY_ROLE[role].filter(
          (slug) => !gradSet.has(slug) && CATALOG_BY_SLUG.has(slug) && (!playedSet.has(slug) || (rows.find((r) => r.championId === slug)?.games ?? 0) <= 3),
        );
        const extraUntested = catalogList
          .filter((h) => !gradSet.has(h.slug) && !spotlight.includes(h.slug) && !playedSet.has(h.slug) && (lolLaneAffinity(h.slug, role) ?? 0) >= 75)
          .map((h) => h.slug);
        const testTargets = [...spotlight, ...extraUntested].slice(0, 8);
        const parts: string[] = [];
        if (gradSet.size) parts.push(`今日让位老绝活=[${[...gradSet].join(',')}]`);
        if (testTargets.length) parts.push(`重点试练/166新池=[${testTargets.join(',')}]`);
        privateScrimNote = parts.join(' | ');
      }

      return {
        seatId: physSeat,
        role,
        displayName: `${FAMILIES[family].displayName}(${trainSeat})`,
        modelId: PARTICIPANTS[trainSeat].modelId,
        specialists: cleanSpecialists,
        topChampions,
        struggledChampions,
        ...(counterBlades.length ? { counterBlades } : {}),
        ...(falseComfortTraps.length ? { falseComfortTraps } : {}),
        ...(archetypeProfiles.length ? { archetypeProfiles } : {}),
        ...(privateCodeProfile ? { privateCodeProfile } : {}),
        ...(latestBest.length ? { recentNote: `最新训练热手=[${latestBest.join(',')}]` } : {}),
        ...(privateScrimNote ? { privateScrimNote } : {}),
        ...(scrimLab && gradSet.size ? { restedChampions: [...gradSet] } : {}),
      };
    });

  cleanMemoriesBySquad.USA = refreshCoachMemoryForRoster(
    cleanMemoriesBySquad.USA,
    'USA',
    packOptions.filesBySeat,
    multiProcessDom,
  );
  cleanMemoriesBySquad.CHN = refreshCoachMemoryForRoster(
    cleanMemoriesBySquad.CHN,
    'CHN',
    packOptions.filesBySeat,
    multiProcessDom,
  );

  const buildDossiersForSide = (physSide: Side, trainingSeats: Record<SeatId, SeatId>): SeatDraftDossier[] =>
    buildForSeatList(seatsForSide(physSide).map((physSeat) => ({ physSeat, trainSeat: trainingSeats[physSeat] })));

  const dossiersBySquad: Record<'USA' | 'CHN', SeatDraftDossier[]> = {
    USA: buildForSeatList(seatsForSide('blue').map((s) => ({ physSeat: s, trainSeat: s }))),
    CHN: buildForSeatList(seatsForSide('red').map((s) => ({ physSeat: s, trainSeat: s }))),
  };

  return {
    campaignIds: [...campaignIds],
    weights,
    totalBo5s,
    totalGames,
    scrimLab,
    graduatedBySeat,
    scoutingBrief: scoutingLines.join('\n'),
    ...(teamScrimBriefsBySquad ? { teamScrimBriefsBySquad } : {}),
    buildDossiersForSide,
    dossiersBySquad,
    cleanMemoriesBySquad,
  };
}

interface ShowcaseBo1Options {
  scrimHistory?: readonly string[];
  coinToss?: boolean;
  coinWinner?: 'USA' | 'CHN';
  scrimLab?: boolean;
  syncBaselineHotfixes?: boolean;
  reuseBp?: boolean;
  /** Replays another series' draft, playbooks and seed into this new tag, leaving the source series untouched. */
  reuseBpFrom?: string;
  ledgerKind?: LedgerKind;
  /** Fixed map side for a fresh series without a coin toss; reused series keep their recorded sides. */
  blueSquad?: 'USA' | 'CHN';
}

function syncSeatBaselineHotfixes(seatFiles: WorkspaceFiles): WorkspaceFiles {
  const out: Record<string, string> = { ...seatFiles };
  const baseClearCamp = LOL_BASELINE_FILES['index.js']?.match(/function clearCamp\(ctx,\s*action,\s*order,\s*mem\)\s*\{[\s\S]*?\n\}/)?.[0];
  if (baseClearCamp && out['index.js']) {
    out['index.js'] = out['index.js'].replace(/function clearCamp\(ctx,\s*action,\s*order,\s*mem\)\s*\{[\s\S]*?\n\}/, baseClearCamp);
  }
  if (out['index.js'] && !out['index.js'].includes('const inFaceFoe =')) {
    let idx = out['index.js'];
    const inFaceSnippet = `const trueLh = action.intentTag === '补刀' || action.intentTag === '技能补刀' || action.intentTag?.startsWith('共享');
      const tGap = order.target?.lane ? gapTo(order.target) : Infinity;
      const inFaceFoe = Boolean(order.target?.lane && sense.visibleEnemies.some(e => e.hp > 0 && !order.protectedFoe?.(e) &&
        gapTo(e)+45 < tGap && (trueLh
          ? (h.stats.attackRange < 350 ? gapTo(e) <= 145 && e.observedCasts?.some(c => tick-c.tick <= 30)
              : gapTo(e) <= 300 && (e.hp < e.maxHp*0.36 || e.observedCasts?.some(c => tick-c.tick <= 30)))
          : (gapTo(e) <= (h.stats.attackRange < 350 ? 220 : 380) ||
              gapTo(e) <= 480 && e.observedCasts?.some(c => tick-c.tick <= 30)))));`;
    idx = idx.replace(
      "const incomingShot = () => sense.activeSkillshots.some(s => fight.threatens(s,order.side,h.position,16));",
      `const incomingShot = () => sense.activeSkillshots.some(s => fight.threatens(s,order.side,h.position,16));\n      ${inFaceSnippet}`,
    );
    idx = idx.replace(
      'order.laneDisengage || order.holdForFarm || order.avoidTrade || order.smiteApproach',
      'order.laneDisengage || (order.holdForFarm || order.avoidTrade) && !inFaceFoe || order.smiteApproach',
    );
    idx = idx.replace('farmOrder && !answerPressure', 'farmOrder && !answerPressure && !inFaceFoe');
    idx = idx.replace(
      "!(action.intentTag === '补刀' && h.hp >= h.maxHp*0.35 && !(f.enemy && f.gapTo(f.enemy) <= 420))",
      "!(action.intentTag === '补刀' && h.hp >= h.maxHp*0.35 && !(f.enemy && (inFaceFoe || f.gapTo(f.enemy) <= 420)))",
    );
    idx = idx.replace(
      "!(order.target?.lane && action.cast?.slot === 'AA')",
      "!(order.target?.lane && action.cast?.slot === 'AA' && !(inFaceFoe && f.enemy))",
    );
    idx = idx.replace('(!order.hold || order.threatened', '(!order.hold || order.threatened || inFaceFoe');
    idx = idx.replace(
      /(\n\s+if \(!order\.hold(?: && !answerPressure)?\) fight\.walk\(f,f\.enemy\);)/,
      `\n          if (inFaceFoe && f.enemy && order.target?.lane && action.cast?.slot === 'AA') { delete action.cast; order.hold = false; }$1`,
    );
    out['index.js'] = idx;
  }
  if (out['comms.js'] && !out['comms.js'].includes('passiveHold')) {
    out['comms.js'] = out['comms.js']
      .replace(
        'const pick = threat &&',
        "const passiveHold = order.lanePhase && order.role !== 'support' && (order.hold || order.holdForFarm || order.avoidTrade || order.declinedTrade || order.laneDisengage);\n    const pick = threat &&",
      )
      .replace(
        'if (invited.length) return {',
        "if (target === threat && passiveHold && !invited.some(id => id[1] !== '5')) return;\n    if (invited.length) return {",
      );
  }
  if (out['lane-safety.js'] && !out['lane-safety.js'].includes('heroBlocked')) {
    let ls = out['lane-safety.js'];
    ls = ls.replace(
      'order.holdWave = gap<=1250 || gap<=3200 && closing>=0;',
      'const dAdc = dist(here,adc.position);\n      const stranded = gap<=1250 && dAdc>1250 && dist(here,order.fountain)>dist(adc.position,order.fountain)+450 && ctx.sense.visibleEnemies.some(e => e.hp>0 && dist(e.position,adc.position)<dAdc && dist(e.position,here)<dAdc);\n      order.holdWave = !stranded && (gap<=1250 || gap<=3200 && closing>=0);',
    );
    ls = ls.replace(
      'const execute = focus && (focus.hp<focus.maxHp*0.30 || focus.hp<=h.stats.attackDamage*3) &&',
      'const execute = focus && (focus.hp<focus.maxHp*(gapTo(focus)<=320 ? 0.36 : 0.30) || focus.hp<=h.stats.attackDamage*3) &&',
    );
    if (ls.includes('const lanePad=o.holdWave ? 140 : (h.hp<maxHp*0.45 ? 85 : 55);')) {
      ls = ls
        .replace(
          'const lanePad=o.holdWave ? 140 : (h.hp<maxHp*0.45 ? 85 : 55);',
          `const duoLeadAdc=o.holdWave && !o.request && o.alliesNear>o.enemiesNear && h.hp>=maxHp*0.55
    ? ctx.allies.find(a=>a.hp>=a.maxHp*0.50 && a.seatId[1]==='4' && gapTo(a)<=1350 &&
        dist(a.position,o.fountain)>2000 && dist(a.position,o.fountain)>dist(here,o.fountain)+450) : undefined;
  const lanePad=o.holdWave ? (duoLeadAdc ? 55 : 140) : (h.hp<maxHp*0.45 ? 85 : 55);`,
        )
        .replace(
          'const spacingPad=o.holdWave ? 165 : (h.hp<maxHp*0.55 ? 115 : 85);',
          'const spacingPad=o.holdWave ? (duoLeadAdc ? 85 : 165) : (h.hp<maxHp*0.55 ? 115 : 85);',
        )
        .replace(
          'let stand=toward(fm.position,back,standGap);',
          `let stand=toward(fm.position,back,standGap);
  if (duoLeadAdc && dist(duoLeadAdc.position,o.fountain)>dist(stand,o.fountain)+120) {
    const buddyStand=toward(duoLeadAdc.position,back,95);
    if (passable(buddyStand)) stand=buddyStand;
  }`,
        )
        .replace(
          '(o.holdWave ? opps.length>=2 || rng(e)>range :',
          '(o.holdWave ? opps.length>=2 || !duoLeadAdc && rng(e)>range :',
        );
    }
    ls = ls.replace(
      /const unblocked=!qp\.blockedByMinions \|\| gap<=32\+qp\.width\/2 \|\|\s*!ctx\.math\.isBlockedByMinion\(spellOrigin,toward\(spellOrigin,m\.position,max\(0,edge-6\)\),qp\.width\);/,
      `const heroBlocked=qp.id==='P01' && opps.some(e=>dist(spellOrigin,e.position)+35<shotDistance &&
          segmentGap(spellOrigin,m.position,e.position)<=(qp.width || 60)/2+heroRadius) ||
          skill.targeting==='unit' && opps.some(e=>gapTo(e)<=320 && gapTo(e)+45<gap &&
            e.observedCasts?.some(c=>ctx.tick-c.tick<=30));
        const unblocked=!heroBlocked && (!qp.blockedByMinions || gap<=32+qp.width/2 ||
          !ctx.math.isBlockedByMinion(spellOrigin,toward(spellOrigin,m.position,max(0,edge-6)),qp.width));`,
    );
    ls = ls.replace(
      'if (!holdAuto && fastHit && nextWindow>period+8) target=fastHit;',
      'if (!holdAuto && fastHit && nextWindow>period+8 && !opps.some(e=>gapTo(e)<=(melee ? 185 : 380) && gapTo(e)+45<gapTo(fastHit))) target=fastHit;',
    );
    ls = ls.replace(
      /const exposed=unsafe\(here\);\s*for \(const anchor of exposed \? \[back,o\.fountain,away\] : \[back,o\.fountain\]\) \{\s*spacing=spPt\(stand,anchor\.x-stand\.x,anchor\.y-stand\.y\);\s*if \(spacing\) break;\s*\}\s*if \(!spacing && exposed\) \{\s*const bearing=Math\.atan2\(here\.y-nearestFoe\.position\.y,here\.x-nearestFoe\.position\.x\);\s*for \(const turn of \[0,60,-60,90,-90,120,-120,150,-150,180\]\) \{\s*const a=bearing\+turn\*Math\.PI\/180;\s*spacing=spPt\(here,Math\.cos\(a\),Math\.sin\(a\)\);\s*if \(spacing\) break;\s*\}\s*\}\s*return keepSpacing\(spacing && \(exposed \|\| dist\(here,spacing\)>2\) \? pathTo\(spacing\) : stop\(\),o\.holdWave \? '控线安全距离' : '保持补刀距离'\);/,
      `const exposed=unsafe(here);
    const cutOffPartner=(o.role==='bot' || o.role==='support') && ctx.allies.some(a=>a.hp>0 &&
      (a.seatId[1]==='4' || a.seatId[1]==='5') && dist(a.position,o.fountain)>2000 &&
      dist(here,a.position)>950 && dist(here,a.position)<=3200 &&
      dist(here,o.fountain)>dist(a.position,o.fountain)+450 &&
      opps.some(e=>dist(e.position,a.position)<dist(here,a.position) && gapTo(e)<dist(here,a.position)));
    for (const anchor of exposed && !cutOffPartner ? [back,o.fountain,away] : [back,o.fountain]) {
      spacing=spPt(stand,anchor.x-stand.x,anchor.y-stand.y);
      if (spacing) break;
    }
    if (!spacing && (exposed || cutOffPartner)) {
      const bearing=Math.atan2(here.y-nearestFoe.position.y,here.x-nearestFoe.position.x);
      let bestHome=Infinity;
      for (const turn of [0,60,-60,90,-90,120,-120,150,-150,180]) {
        const a=bearing+turn*Math.PI/180;
        const cand=spPt(here,Math.cos(a),Math.sin(a));
        if (cand) {
          if (!cutOffPartner) { spacing=cand; break; }
          const dHome=dist(cand,back);
          if (dHome<bestHome) { bestHome=dHome; spacing=cand; }
        }
      }
      if (!spacing && exposed) spacing=spPt(stand,away.x-stand.x,away.y-stand.y);
    }
    return keepSpacing(spacing && (exposed || cutOffPartner || dist(here,spacing)>2) ? pathTo(spacing) : stop(),o.holdWave ? '控线安全距离' : '保持补刀距离');`,
    );
    out['lane-safety.js'] = ls;
  }
  if (out['recall.js']) {
    out['recall.js'] = out['recall.js'].replace(
      /if \(dist\(here,\s*target\) <= 100 \|\| order\.enemies\.length && order\.enemies\.every\(e =>\s*dist\(here,\s*e\.position\) > max\(850,\s*\(e\.attackRange \|\| 550\) \+ 300\)\) && !order\.minionAggro\)\s*action\.move = stopMove\(\);/,
      `if (dist(here, target) <= 100 || order.enemies.length && order.enemies.every(e =>
        dist(here, e.position) > max(850, (e.attackRange || 550) + 300)) && !order.minionAggro) {
      action.move = stopMove();
      if (!h.attackCooldownTicks && !h.attackWindupTicks && h.hp >= h.maxHp * 0.32) {
        const ownTower = ctx.sense.structures.some(u => u.side === order.side && u.kind === 'turret' && u.hp > 0 && dist(here, u.position) <= 450);
        const creep = (order.wave || []).reduce((best, m) => m.hp > 0 && dist(here, m.position) <= h.stats.attackRange + 27 &&
          (!best || m.hp < best.hp) ? m : best, undefined);
        const invader = !creep && ownTower && order.enemies.find(e => e.hp > 0 && dist(here, e.position) <= h.stats.attackRange + 43 && !order.protectedFoe?.(e));
        const pick = creep || invader;
        if (pick) action.cast = { slot: 'AA', targetUnitId: pick.id };
      }
    }`,
    );
  }
  if (out['base.js']) {
    let b = out['base.js'];
    if (!b.includes('协同射手站位')) {
      b = b.replace(
        "const manageWave = ctx.tick < 16800 && !order.defense && !camp && order.role !== 'jungle';",
        `const manageWave = ctx.tick < 16800 && !order.defense && !camp && order.role !== 'jungle';
  if (manageWave && order.role === 'support' && !order.pitInvitation && !order.prepPit) {
    const duoAdc = ctx.allies.find(a => a.hp > 0 && a.seatId[1] === '4' && dist(here, a.position) <= 2400);
    if (duoAdc && order.wave.length >= 2 &&
        dist(here, order.fountain) > dist(duoAdc.position, order.fountain) + 460 &&
        dist(here, duoAdc.position) > 540 &&
        (!order.clash || dist(here, order.fountain) > dist(order.clash, order.fountain) + 160) &&
        (!focus || !execute && dist(duoAdc.position, focus.position) > duoAdc.stats.attackRange + 110)) {
      const frontRef = order.clash || order.anchor, gapA = dist(duoAdc.position, frontRef) || 1;
      const stepA = min(180, gapA);
      const regroup = {
        x: round(duoAdc.position.x + (frontRef.x - duoAdc.position.x) * stepA / gapA),
        y: round(duoAdc.position.y + (frontRef.y - duoAdc.position.y) * stepA / gapA),
      };
      order.hold = true;
      order.laneDisengage = true;
      order.request = undefined;
      action.move = walkTo(regroup);
      action.intentTag = '协同射手站位';
      order.guardMove?.(action);
      return action;
    }
  }`,
      );
    }
    b = b.replace(
      'order.convert && dist(here, structure.position) <= 1200);',
      "(structure.kind !== 'turret' || order.structureCover || breakGate) && order.convert && dist(here, structure.position) <= 1200);",
    );
    b = b.replace(
      "else if (request && !(jungleSeat && request.intent === 'GANK') && (pitRally || !laning || contractTrade && !waveDanger || request.intent === 'PUSH_TOWER' && order.structureCover))",
      "else if (request && !(jungleSeat && request.intent === 'GANK') && (pitRally || contractTrade && !waveDanger || (request.intent === 'PUSH_TOWER' ? order.structureCover && dist(here, request.rallyPos) > 260 && dist(request.rallyPos, order.anchor) <= 1400 : !laning && dist(here, request.rallyPos) > 260)))",
    );
    if (b.includes('if (target) {\n    const radius =') && b.includes('const d = dist(here, target.position), canAttack =')) {
      b = b.replace('if (target) {\n    const radius =', 'let canAttack = false;\n  if (target) {\n    const radius =');
      b = b.replace('const d = dist(here, target.position), canAttack =', 'const d = dist(here, target.position);\n    canAttack =');
      b = b.replace(
        /(\s*action\.move = \{ mode: 'stop' \};\n)(\s*return action;\n\};)/,
        `$1  if (target === structure && !canAttack && action.move.mode === 'stop' && !action.cast) {
    const clearable = (order.wave || []).find(m => m.hp > 0 && dist(here, m.position) <= max(range + 27, 650) && order.safeFarm?.(m));
    if (clearable) {
      if (dist(here, clearable.position) <= range + 27) {
        if (!h.attackCooldownTicks && !h.attackWindupTicks) action.cast = { slot: 'AA', targetUnitId: clearable.id };
      } else if (order.safeLanding?.(clearable.position)) {
        action.move = { mode: 'path_to', target: clearable.position };
        order.guardMove?.(action);
      }
    }
  }
$2`,
      );
    }
    out['base.js'] = b;
  }
  if (out['teamfight.js'] && !out['teamfight.js'].includes('inRecast')) {
    let tf = out['teamfight.js'];
    tf = tf
      .replace(
        /\n {2}const mark = \(target,pattern,id\) => max\(0,\.\.\.Object\.entries\(target\?\.marks \|\| \{\}\)\.map\(\(\[key,m\]\) =>\n {4}m\.sourceSeat === h\.seatId && m\.expiresTick > tick && \(key === id \|\| pattern\?\.test\(key\)\) \? m\.stacks : 0\)\);/,
        '',
      )
      .replace(
        `  const companion = kind => sense.companions?.find(c => c.owner === h.seatId && c.kind === kind &&
    (c.expiresTick === undefined || c.expiresTick > tick));
  const primitive = (slot,id) => kit[slot].primitives.find(p => p.id === id);
  const recast = slot => h.skills[slot].recastUntil > tick;
  const recent = mem.proposalTick === tick-1 && ctx.acceptedCasts;
  function ready(slot) {
    const s = h.skills[slot];
    if (!s.rank || lolRules && kit[slot].passiveOnly) return false;
    if (lolRules && cid === 'gnar' && slot === 'R' && !(h.transformedUntil > tick) && h.resource < h.maxResource) return false;
    if (kit[slot].requiredCompanion && sense.companions && !companion(kit[slot].requiredCompanion)) return false;
    if (kit[slot].primitives.some(p => p.id === 'P22' && (p.attackTrigger === 'always' || p.attackTrigger === 'counter'))) return false;
    if (recast(slot)) return true;`,
        `  const companion = kind => sense.companions?.find(c => c.owner === h.seatId && c.kind === kind && !c.variant &&
    (c.expiresTick === undefined || c.expiresTick > tick)) ||
    sense.companions?.find(c => c.owner === h.seatId && c.kind === kind &&
    (c.expiresTick === undefined || c.expiresTick > tick));
  const primitive = (slot,id) => kit[slot].primitives.find(p => p.id === id);
  const mark = (target,pattern,id) => max(0,...Object.entries(target?.marks || {}).map(([key,m]) =>
    m.sourceSeat === h.seatId && m.expiresTick > tick && (key === id || pattern?.test(key)) ? m.stacks : 0));
  const inRecast = slot => h.skills[slot].recastUntil > tick;
  const recast = slot => inRecast(slot) && !(h.skills[slot].recastReadyAt > tick);
  const recent = mem.proposalTick === tick-1 && ctx.acceptedCasts;
  function ready(slot) {
    const s = h.skills[slot];
    if (!s.rank || lolRules && kit[slot].passiveOnly) return false;
    if (lolRules && cid === 'gnar' && slot === 'R' && !(h.transformedUntil > tick) && h.resource < h.maxResource) return false;
    if (lolRules && cid === 'samira' && slot === 'R' && (h.stacks?.style || 0) < 6) return false;
    if (lolRules && cid === 'sejuani' && slot === 'E' && !foes.some(e => gapTo(e) <= 600 && mark(e,null,'sejuani_frost') >= 4)) return false;
    if (kit[slot].requiredCompanion && sense.companions && !companion(kit[slot].requiredCompanion)) return false;
    if (kit[slot].primitives.some(p => p.id === 'P22' && (p.attackTrigger === 'always' || p.attackTrigger === 'counter'))) return false;
    if (inRecast(slot)) return !(s.recastReadyAt > tick);`,
      )
      .replace(
        "    if (target?.seatId && target.seatId[0]!==h.seatId[0] && order.protectedFoe?.(target)) return false;",
        `    if (lolRules && cid === 'camille' && slot === 'E') {
      if (!inRecast(slot)) {
        if (!point || ctx.nav.isWalkable(point)) {
          const goal = point || target?.position;
          let best, score = Infinity;
          for (let i=0;i<16;i++) {
            const a = i*Math.PI/8, dx = Math.cos(a), dy = Math.sin(a);
            for (let r=120;r<=790;r+=35) {
              const w = {x:clip(here.x+r*dx),y:clip(here.y+r*dy)};
              if (ctx.nav.isWalkable(w)) continue;
              const c = goal ? dist(w,goal)+r*0.35 : r;
              if (safe(w) && c < score) { score = c; best = w; }
              break;
            }
          }
          if (!best) return false;
          target = undefined; point = best; range = 800;
        }
      } else if (target) { point = target.position; range = 820; }
    }
    if (lolRules && recast(slot) && primitive(slot,'P23')?.trackMissile) {
      const p23 = primitive(slot,'P23');
      if (p23.followup.kind === 'swap') {
        const claw = companion('shadow')?.position;
        if (!claw || !safe(claw)) return false;
        if (target && target.id !== h.id) {
          if (dist(claw,target.position) > 340 || dist(claw,target.position)+120 >= gapTo(target)) return false;
        } else if (dist(here,claw) < 360 && h.skills[slot].recastUntil-tick > 4) return false;
        target = undefined; point = claw; range = Infinity;
      } else if (p23.followup.kind === 'detonate') {
        const orb = sense.activeSkillshots.find(s => s.sourceId === h.id && s.primitiveId === 'P02');
        const c = orb?.position, rad = p23.followup.radius;
        if (!c || !(foes.some(e => dist(c,e.position) <= rad) || !foes.length &&
            sense.minions.filter(m => m.hp > 0 && m.side !== order.side && dist(c,m.position) <= rad).length >= 2)) return false;
        target = undefined; point = c; range = Infinity;
      }
    }
    if (target?.seatId && target.seatId[0]!==h.seatId[0] && order.protectedFoe?.(target)) return false;`,
      )
      .replace(
        `    const follow = part('P23');
    if (recast(slot) && follow?.followup.kind === 'swap') {
      const anchor = follow.followup.anchor === 'cast_origin' ? mem[slot+'Origin'] :
        companion(part('P27')?.companionKind || 'shadow')?.position;
      return h.hp < h.maxHp*0.4 && anchor && safe(anchor) && foes.every(e => dist(anchor,e.position) > gapTo(e)) &&
        fc(undefined,anchor,Infinity);
    }
    if (recast(slot) && follow?.followup.kind === 'detonate') {
      const point = mem[slot+'Point'];
      return point && foes.some(e => dist(point,e.position) <= follow.followup.radius) && fc(undefined,point,Infinity);
    }`,
        `    if (lolRules && cid === 'lissandra' && slot === 'R')
      return h.hp < h.maxHp*0.42 && foes.some(e => gapTo(e) <= 500) ? fc(h,here) : target && fc(target);
    if (lolRules && cid === 'xayah' && slot === 'E' &&
        (sense.companions?.filter(c => c.owner === h.seatId && c.variant === 'spell_shard' && c.expiresTick > tick).length || 0) < 2) return false;
    if (lolRules && cid === 'swain' && slot === 'E' && recast('E')) return fc(target,target?.position || here,Infinity);
    const follow = part('P23');
    if (recast(slot) && follow?.followup.kind === 'swap') {
      const anchor = follow.followup.anchor === 'cast_origin' ? mem[slot+'Origin'] :
        companion(part('P27')?.companionKind || 'shadow')?.position;
      if (!anchor || !safe(anchor)) return false;
      if (lolRules && follow.trackMissile && target && h.hp >= h.maxHp*0.42)
        return dist(anchor,target.position) <= 340 && dist(anchor,target.position)+120 < gapTo(target) && fc(target,anchor,Infinity);
      return h.hp < h.maxHp*0.4 && foes.every(e => dist(anchor,e.position) > gapTo(e)) &&
        fc(undefined,anchor,Infinity);
    }
    if (recast(slot) && follow?.followup.kind === 'detonate') {
      if (lolRules && cid === 'ornn' && slot === 'R')
        return target && fc(target,cluster(250,1500) || target.position,Infinity);
      if (lolRules && cid === 'riven' && slot === 'R')
        return target && gapTo(target) <= 1020 && (target.hp < target.maxHp*0.58 || executes(slot,target) ||
          h.skills.R.recastUntil-tick <= 25) && fc(target,target.position,Infinity);
      const orb = lolRules && follow.trackMissile &&
        sense.activeSkillshots.find(s => s.sourceId === h.id && s.primitiveId === 'P02');
      const point = orb ? orb.position : skill.targeting === 'self' ? here : mem[slot+'Point'];
      return point && foes.some(e => dist(point,e.position) <= follow.followup.radius) && fc(undefined,point,Infinity);
    }`,
      )
      .replace(
        `    if (recast(slot) && follow?.followup.kind === 'dash_to_mark') {
      const marked = engage.find(e => mark(e,null,cid+'_'+slot.toLowerCase())) ||
        engage.find(e => !e.marks && e.id === mem[slot+'Target']);
      return marked && fc(marked,marked.position,Infinity);
    }`,
        `    if (recast(slot) && follow?.followup.kind === 'dash_to_mark') {
      if (lolRules && follow.trigger === 'cast') {
        const lim = cid === 'camille' ? 820 : 750;
        const fin = engage.filter(e => gapTo(e) <= lim).sort((a,b) => a.hp-b.hp)[0];
        return fin && fc(fin,fin.position,lim);
      }
      const marked = engage.find(e => mark(e,null,cid+'_'+slot.toLowerCase())) ||
        engage.find(e => !e.marks && e.id === mem[slot+'Target']);
      return marked && fc(marked,marked.position,Infinity);
    }`,
      );
    out['teamfight.js'] = tf;
  }
  if (out['archetypes/hyper_adc.js'] && !out['archetypes/hyper_adc.js'].includes('samira_last_source')) {
    out['archetypes/hyper_adc.js'] = out['archetypes/hyper_adc.js'].replace(
      "if (f.h.championId === 'lucian' && f.aa(prey || f.enemy)) return;",
      "if ((f.h.championId === 'lucian' || f.h.championId === 'samira' && (f.h.stacks?.samira_last_source || 0) !== 1 && (f.h.stacks?.style || 0) < 6) && f.aa(prey || f.enemy)) return;",
    );
  }
  return SeatWorkspace.fromFiles(out).files;
}

async function cmdShowcaseBo1(
  sourceGen: number,
  tag: string,
  mode: BpMode,
  seedArg?: number,
  options: ShowcaseBo1Options = {},
): Promise<void> {
  const engine = createEngine();
  const [rawFiles, record, catalog] = await Promise.all([
    engine.files(CAMPAIGN_ID, sourceGen),
    engine.generation(CAMPAIGN_ID, sourceGen),
    engine.catalog,
  ]);
  const files = options.syncBaselineHotfixes ? bySeat((s) => syncSeatBaselineHotfixes(rawFiles[s])) : rawFiles;
  const history = readBo5History();
  const seatSpecialists = bySeat((s) => workspaceDiagnostics(files[s]).specialistChampions);
  const processDomForBo1 = loadCampaignProcessDominance(options.scrimHistory?.length ? options.scrimHistory : [CAMPAIGN_ID]);
  const scoutingPack = options.scrimHistory?.length
    ? buildMultiGenScoutingPack(options.scrimHistory, seatSpecialists, {
        scrimLab: options.scrimLab,
        catalog,
        sourceGen,
        filesBySeat: files,
      })
    : undefined;
  const matchPurpose: 'stage' | 'scrim_lab' = options.scrimLab ? 'scrim_lab' : 'stage';
  const coach = new Bo5AdaptiveCoach({ catalog, history, seatSpecialists });
  const coaches = { blue: coach, red: coach };

  const seriesId = `${CAMPAIGN_ID}-gen${sourceGen}-showcase-bo1-${tag}`;
  const matchId = `${seriesId}-game-1`;
  const seriesDir = join(DATA_DIR, 'series', seriesId);
  mkdirSync(seriesDir, { recursive: true });
  const callLogPath = join(seriesDir, 'war-room-calls.jsonl');
  let reusedSeries:
    | {
        blueSquad: 'USA' | 'CHN';
        redSquad: 'USA' | 'CHN';
        firstPickSide: Side;
        preDraftSelection?: PreDraftCoinTossResult;
        games: Array<{ draft: Bo5GameRecord['draft']; playbooks: Bo5GameRecord['playbooks'] }>;
      }
    | undefined;
  let reusedVoiceLog: BpVoiceRoomLog | undefined;
  let reusedSeed: number | undefined;
  if (options.reuseBpFrom) {
    const sourceDir = join(DATA_DIR, 'series', options.reuseBpFrom);
    if (sourceDir === seriesDir) throw new Error('--reuse-bp-from must name a different series; use --reuse-bp to regenerate in place');
    if (existsSync(join(seriesDir, 'replays', matchId))) {
      throw new Error(`Showcase replay already exists at ${seriesDir}. Choose an unused --tag for another match.`);
    }
    const source = await readJson<NonNullable<typeof reusedSeries> & { seed?: number }>(join(sourceDir, 'series.json'));
    reusedSeries = source;
    reusedSeed = source.seed;
    const voicePath = join(sourceDir, 'bp-voice-room-game-1.json');
    if (existsSync(voicePath)) reusedVoiceLog = await readJson<BpVoiceRoomLog>(voicePath);
  } else if (options.reuseBp) {
    reusedSeries = await readJson(join(seriesDir, 'series.json'));
    const voicePath = join(seriesDir, 'bp-voice-room-game-1.json');
    if (existsSync(voicePath)) reusedVoiceLog = await readJson<BpVoiceRoomLog>(voicePath);
    rmSync(join(seriesDir, 'replays', matchId), { recursive: true, force: true });
  } else if (existsSync(join(seriesDir, 'replays', matchId))) {
    throw new Error(`Showcase replay already exists at ${seriesDir}. Choose an unused --tag for another match.`);
  }

  const gameSeed = seedArg ?? reusedSeed ?? gameSeedFor(BASE_SEED + 9999, sourceGen * 100 + 1, true);

  // Gate 3: Zero-API-cost 10-seat preflight BEFORE burning War-Room BP time & money
  if (mode !== 'rank_scrim' && !process.argv.includes('--skip-preflight') && process.env.BO5_SKIP_PREFLIGHT !== '1') {
    const preflightGames = options.coinToss ? 2 : 1;
    console.error(`[showcase-bo1:${seriesId}] Running Gate 3 zero-cost 10-seat preflight (Static AST + ${preflightGames}x14m real 20Hz dry-run)...`);
    const preflight = await preflightTenSeatRoster({
      filesBySeat: files,
      catalog,
      baseSeed: gameSeed + 77_000,
      games: preflightGames,
    });
    if (!preflight.ok) {
      throw new Error(
        `Showcase BO1 (${seriesId}) ABORTED by Gate 3 preflight BEFORE War-Room BP ($0 spent):\n  - ${preflight.summaryFailures.join('\n  - ')}`,
      );
    }
    console.error(`[showcase-bo1:${seriesId}] Gate 3 preflight PASSED (${preflight.elapsedMs}ms, 0 faults, 0 livelocks).`);
  }

  let warRoomClient: WarRoomChatClient | undefined;
  if (mode !== 'rank_scrim') {
    const recordShowcaseCall = (rec: WarRoomCallRecord) => {
      const row = {
        ...rec,
        ts: new Date().toISOString(),
        campaignId: CAMPAIGN_ID,
        seriesId,
        gameNumber: 1,
      };
      appendFileSync(callLogPath, JSON.stringify(row) + '\n', 'utf8');
      appendWarRoomLedger({ ...rec, ts: row.ts, campaignId: CAMPAIGN_ID, bo5: 0, gameNumber: 1 });
    };
    warRoomClient = wrapWarRoomClientForCursorCli(
      createHttpWarRoomClient({
        bindings: buildWarRoomBindings(gatewayEndpoints(), mode, process.env, {
          includePlayers: PRE_DRAFT_PITCH_ENABLED,
        }),
        fetch: longTimeoutFetch,
        timeoutMs: 180_000,
        idleTimeoutMs: 30_000,
        onCall: recordShowcaseCall,
      }),
      { bpMode: mode, onCall: recordShowcaseCall },
    );
  }

  // Phase -1 (optional): 2026 Coin Toss + First Selection (Map Side vs Draft Order split decided by both Head Coaches)
  let blueSquad: 'USA' | 'CHN' = 'USA';
  let redSquad: 'USA' | 'CHN' = 'CHN';
  let firstPickSide: Side = 'blue';
  let preDraftSelection: PreDraftCoinTossResult | undefined;

  if (reusedSeries) {
    blueSquad = reusedSeries.blueSquad;
    redSquad = reusedSeries.redSquad;
    firstPickSide = reusedSeries.firstPickSide;
    preDraftSelection = reusedSeries.preDraftSelection;
  } else if (options.coinToss && warRoomClient) {
    const coinWinner: 'USA' | 'CHN' = options.coinWinner ?? (randomInt(0, 2) === 0 ? 'USA' : 'CHN');
    console.error(`[showcase-bo1:${seriesId}] Phase -1 Coin Toss: ${coinWinner} WINS coin toss! Letting both Head Coaches decide Side vs Draft Order...`);
    const fallbackBrief =
      scoutingPack?.scoutingBrief ??
      `【赛前公开信息】当前为 ${CAMPAIGN_ID} Gen ${sourceGen} 正赛 BO1，由两位主教练根据双方阵容习惯与英雄池自由博弈选边权与 BP 先后手权。`;
    const baseMem = readCoachMemories();
    const dossiersBySquad = scoutingPack?.dossiersBySquad ?? {
      USA: buildSeatDossiersForSide('blue', bySeat((s) => s), seatSpecialists, history, undefined, ENGINE_PARTICIPANTS, files, processDomForBo1),
      CHN: buildSeatDossiersForSide('red', bySeat((s) => s), seatSpecialists, history, undefined, ENGINE_PARTICIPANTS, files, processDomForBo1),
    };
    const memoriesBySquad = scoutingPack?.cleanMemoriesBySquad ?? {
      USA: refreshCoachMemoryForRoster(baseMem.blue, 'USA', files, processDomForBo1),
      CHN: refreshCoachMemoryForRoster(baseMem.red, 'CHN', files, processDomForBo1),
    };
    preDraftSelection = await runPreDraftCoinTossAndSelection({
      client: warRoomClient,
      coachSlots: { USA: 'coach:usa', CHN: 'coach:chn' },
      coinWinner,
      scoutingBrief: fallbackBrief,
      ...(scoutingPack?.teamScrimBriefsBySquad ? { teamScrimBriefsBySquad: scoutingPack.teamScrimBriefsBySquad } : {}),
      dossiersBySquad,
      coachMemoriesBySquad: memoriesBySquad,
      matchPurpose,
    });
    blueSquad = preDraftSelection.blueSquad;
    redSquad = preDraftSelection.redSquad;
    firstPickSide = preDraftSelection.firstPickSide;
    console.error(
      `[showcase-bo1:${seriesId}] First Selection locked: Blue=${blueSquad}, Red=${redSquad}, FirstPick=${preDraftSelection.firstPickSquad}(${firstPickSide}) | ` +
        `Winner(${preDraftSelection.winnerDecision.squad}) chose ${preDraftSelection.winnerDecision.choiceType}=${preDraftSelection.winnerDecision.mapSide ?? preDraftSelection.winnerDecision.draftOrder} | ` +
        `Loser(${preDraftSelection.loserDecision.squad}) chose ${preDraftSelection.loserDecision.choiceType}=${preDraftSelection.loserDecision.mapSide ?? preDraftSelection.loserDecision.draftOrder} | cost=$${preDraftSelection.totalCostUsd.toFixed(4)}`,
    );
  } else if (options.blueSquad) {
    blueSquad = options.blueSquad;
    redSquad = blueSquad === 'USA' ? 'CHN' : 'USA';
  }

  const swappedSides = blueSquad === 'CHN';
  // Physical map side -> canonical squad side ('blue'=USA, 'red'=CHN)
  const sides: Record<Side, Side> = swappedSides ? { blue: 'red', red: 'blue' } : { blue: 'blue', red: 'red' };
  const squadNames: Record<Side, 'USA' | 'CHN'> = { blue: blueSquad, red: redSquad };
  const seatMeta = bySeat((physSeat) => {
    const physSide = sideOf(physSeat);
    const laneIdx = (seatsForSide(physSide) as readonly SeatId[]).indexOf(physSeat);
    const trainSeat = seatsForSide(sides[physSide])[laneIdx]!;
    return {
      trainingSeat: trainSeat,
      version: record.seats[trainSeat].version,
    };
  });
  const trainingSeats = bySeat((s) => seatMeta[s].trainingSeat);
  const participants = bySeat((s) => ENGINE_PARTICIPANTS[trainingSeats[s]]);

  const input = {
    gameNumber: 1,
    seed: gameSeed,
    reports: [],
    diagnostics: [],
    trainingSeats,
    participants,
    proficiency: record.evaluation ? bySeat((s) => record.evaluation!.seats[trainingSeats[s]]) : undefined,
  };
  let draft: Bo5GameRecord['draft'];
  let playbooks: Bo5GameRecord['playbooks'];
  let voiceRoomLog: BpVoiceRoomLog | undefined;
  if (reusedSeries?.games[0]) {
    draft = reusedSeries.games[0].draft;
    playbooks = reusedSeries.games[0].playbooks;
    voiceRoomLog = reusedVoiceLog;
    console.error(`[showcase-bo1:${seriesId}] Reusing existing War-Room BP (${voiceRoomLog?.summary.totalCalls ?? 0} calls, $0 extra API cost).`);
  } else if (mode === 'rank_scrim') {
    ({ draft, playbooks } = await draftGame(catalog, coaches, input, [], true));
  } else {
    const rawMem = readCoachMemories();
    const memBySquad = scoutingPack?.cleanMemoriesBySquad ?? {
      USA: refreshCoachMemoryForRoster(rawMem.blue, 'USA', files, processDomForBo1),
      CHN: refreshCoachMemoryForRoster(rawMem.red, 'CHN', files, processDomForBo1),
    };
    const dossiersForDraft: Record<Side, SeatDraftDossier[]> = scoutingPack
      ? {
          blue: scoutingPack.buildDossiersForSide('blue', trainingSeats),
          red: scoutingPack.buildDossiersForSide('red', trainingSeats),
        }
      : {
          blue: buildSeatDossiersForSide('blue', trainingSeats, seatSpecialists, history, undefined, ENGINE_PARTICIPANTS, files, processDomForBo1),
          red: buildSeatDossiersForSide('red', trainingSeats, seatSpecialists, history, undefined, ENGINE_PARTICIPANTS, files, processDomForBo1),
        };

    console.error(
      `[showcase-bo1:${seriesId}] Starting ${mode} War-Room BP (Gen ${sourceGen}, Blue=${blueSquad}, Red=${redSquad}, FirstPick=${firstPickSide}, seed=${gameSeed}, pitch=${PRE_DRAFT_PITCH_ENABLED}, blueprint=${PRE_DRAFT_BLUEPRINT_ENABLED})...`,
    );
    ({ draft, playbooks, voiceRoomLog } = await runWarRoomDraft({
      mode,
      enablePreDraftPitch: PRE_DRAFT_PITCH_ENABLED,
      enablePreDraftBlueprint: PRE_DRAFT_BLUEPRINT_ENABLED,
      catalog,
      client: warRoomClient!,
      fallbackCoaches: coaches,
      input,
      history: [],
      fearlessDraft: true,
      firstPickSide,
      scoutingBrief: scoutingPack?.scoutingBrief,
      ...(scoutingPack?.teamScrimBriefsBySquad
        ? {
            teamScrimBriefs: {
              blue: scoutingPack.teamScrimBriefsBySquad[blueSquad],
              red: scoutingPack.teamScrimBriefsBySquad[redSquad],
            },
          }
        : {}),
      matchPurpose,
      preDraftSelection,
      dossiers: dossiersForDraft,
      playerPrivateNotes: bySeat((phys) => extractSeatPrivateNoteForPitch(trainingSeats[phys], files[trainingSeats[phys]])),
      squadNames,
      coachSlots: {
        blue: blueSquad === 'USA' ? 'coach:usa' : 'coach:chn',
        red: redSquad === 'USA' ? 'coach:usa' : 'coach:chn',
      },
      playerSlots: trainingSeats,
      coachMemories: {
        blue: memBySquad[blueSquad],
        red: memBySquad[redSquad],
      },
    }));

    await jsonFile(join(seriesDir, 'bp-voice-room-game-1.json'), voiceRoomLog);
    console.error(
      `[showcase-bo1:${seriesId}] War-Room BP done: calls=${voiceRoomLog.summary.totalCalls} ` +
        `disagreements=${voiceRoomLog.summary.totalDisagreements} clashes=${voiceRoomLog.summary.totalClashes} ` +
        `flex=${voiceRoomLog.summary.flexPicks.length} fallbacks=${voiceRoomLog.summary.fallbackTurns} ` +
        `cost=$${voiceRoomLog.summary.totalCostUsd.toFixed(4)}`,
    );
  }
  const bpSummary: BpVoiceRoomLog['summary'] = voiceRoomLog?.summary ?? {
    totalCalls: 0, totalTokens: 0, totalCostUsd: 0, totalDisagreements: 0, totalClashes: 0, flexPicks: [], fallbackTurns: 0,
  };

  console.error(`[showcase-bo1:${seriesId}] Running 20Hz deterministic simulation + 3D replay capture...`);
  const res = await runWorkerScrim({
    matchId,
    seriesId,
    retainReplay: true,
    campaignId: CAMPAIGN_ID,
    generation: sourceGen,
    gameNumber: 1,
    seed: gameSeed,
    catalog,
    draft,
    playbooks,
    seatMeta,
    participants,
    files: bySeat((s) => files[trainingSeats[s]]),
  });

  if (!res.replay) throw new Error(`Missing replay for ${matchId}`);
  const replayDir = join(seriesDir, 'replays', matchId);
  await publishDirectory(replayDir, async (stage) => {
    await atomicFile(join(stage, 'frames.bin'), res.replay!.frameData);
    await jsonFile(join(stage, 'manifest.json'), res.replay!.manifest);
  });

  const health = extractReplayHealthMetrics(res.replay.manifest, res.replay.frameData, res.report, res.diagnostics);
  const winningSquad = sides[res.report.winner];
  const durationMin = Number((res.report.durationTicks / (60 * TICK_RATE_HZ)).toFixed(2));
  const gameRecord: Bo5GameRecord = {
    gameNumber: 1,
    matchId,
    seed: gameSeed,
    sides,
    winner: res.report.winner,
    winnerMapSide: res.report.winner,
    winningSquad,
    durationMin,
    draft,
    playbooks,
    finish: res.finish,
    health,
  };

  const seriesWinner: 'USA' | 'CHN' = winningSquad === 'blue' ? 'USA' : 'CHN';
  recordResult(options.ledgerKind ?? 'showcase_bo1', seriesId, sourceGen, mode, gameRecord);
  await jsonFile(join(seriesDir, 'series.json'), {
    id: seriesId,
    campaignId: CAMPAIGN_ID,
    bestOf: 1,
    bpMode: mode,
    format: 'bo1',
    matchPurpose,
    sourceGeneration: sourceGen,
    seed: gameSeed,
    fearlessDraft: true,
    blueSquad,
    redSquad,
    firstPickSide,
    ...(preDraftSelection ? { preDraftSelection } : {}),
    ...(scoutingPack ? { scoutingCampaigns: scoutingPack.campaignIds, scoutingWeights: scoutingPack.weights, scoutingGames: scoutingPack.totalGames } : {}),
    winner: res.report.winner,
    winnerSquad: seriesWinner,
    score: { blue: res.report.winner === 'blue' ? 1 : 0, red: res.report.winner === 'red' ? 1 : 0 },
    squadScore: { usa: winningSquad === 'blue' ? 1 : 0, chn: winningSquad === 'red' ? 1 : 0 },
    games: [{ ...gameRecord, telemetry: res.report }],
  });

  // Build scoreboard + video broadcast pack + full Chinese transcript markdown (de-swapped cleanly via trainingSeat!)
  const scoreboard = SEAT_IDS.map((trainSeat) => {
    const d = res.diagnostics[trainSeat];
    const t = res.report.seats[d.physicalSeat];
    const sh = health.seats[trainSeat];
    return {
      seatId: trainSeat,
      physicalSeat: d.physicalSeat,
      mapSide: sideOf(d.physicalSeat),
      squad: sideOf(trainSeat) === 'blue' ? 'USA' : 'CHN',
      role: roleOf(trainSeat),
      modelId: PARTICIPANTS[trainSeat].modelId,
      championId: d.championId,
      kills: d.kills,
      deaths: d.deaths,
      assists: d.assists,
      csAt10Min: d.csAt10Min,
      finalCs: d.finalCs,
      earnedGold: t.earned,
      damageDealt: t.damageDealt,
      visionScore: t.visionScore,
      wardsPlaced: sh.wardsPlaced ?? 0,
      recallsBefore14m: sh.recallsBefore14m,
      fountainDoorBounces: sh.fountainDoorBounces,
      retreatPct2to10m: sh.laneIntentMix2to10m?.retreatPct ?? null,
      laneXpAttendPct: sh.laneXpAttendPct ?? null,
      itemsBuilt: d.itemsBuilt,
      keystone: d.keystone,
      junglePet: d.junglePet,
      faults: t.faults.length,
    };
  });

  const qualityFlags: string[] = [];
  const totalFaults = scoreboard.reduce((sum, x) => sum + x.faults, 0);
  if (totalFaults > 0) qualityFlags.push(`runtime_faults=${totalFaults}`);
  if (health.minionOuterBreaches > 0) qualityFlags.push(`minion_breaches=${health.minionOuterBreaches}`);
  if (bpSummary.fallbackTurns > 0) qualityFlags.push(`bp_fallback_turns=${bpSummary.fallbackTurns}`);
  if (durationMin < 24) qualityFlags.push(`too_short=${durationMin}m`);
  for (const row of scoreboard) {
    if (row.deaths >= 10 && row.kills <= 1) qualityFlags.push(`heavy_feed:${row.seatId}(${row.kills}/${row.deaths}/${row.assists})`);
    else if (row.deaths >= 9 && row.kills === 0) qualityFlags.push(`zero_kill_feed:${row.seatId}(0/${row.deaths}/${row.assists})`);
    if (row.recallsBefore14m > 8) qualityFlags.push(`recall_spam:${row.seatId}(${row.recallsBefore14m})`);
    if (row.fountainDoorBounces > 25) qualityFlags.push(`door_bounce:${row.seatId}(${row.fountainDoorBounces})`);
  }
  const usaKills = scoreboard.filter((x) => x.squad === 'USA').reduce((a, b) => a + b.kills, 0);
  const chnKills = scoreboard.filter((x) => x.squad === 'CHN').reduce((a, b) => a + b.kills, 0);
  const totalBpCost = Number((bpSummary.totalCostUsd + (preDraftSelection?.totalCostUsd ?? 0)).toFixed(4));

  const broadcastPack = {
    seriesId,
    matchId,
    matchPurpose,
    sourceGeneration: sourceGen,
    seed: gameSeed,
    blueSquad,
    redSquad,
    firstPickSide,
    ...(preDraftSelection ? { preDraftSelection } : {}),
    ...(scoutingPack ? { scoutingCampaigns: scoutingPack.campaignIds, scoutingGames: scoutingPack.totalGames } : {}),
    winnerSquad: seriesWinner,
    winnerMapSide: res.report.winner,
    durationMin,
    kills: { usa: usaKills, chn: chnKills },
    bpMode: mode,
    bpSummary,
    ...(voiceRoomLog?.blueprints ? { blueprints: voiceRoomLog.blueprints } : {}),
    totalBpCostUsd: totalBpCost,
    playbooks,
    draft,
    scoreboard,
    vodClip: health.vodClip,
    qualityAudit: {
      passed: qualityFlags.length === 0,
      flags: qualityFlags,
    },
  };
  await jsonFile(join(seriesDir, 'match-broadcast-pack.json'), broadcastPack);

  // Render human-readable video-production Markdown transcript
  const firstPickSquadLabel = squadNames[firstPickSide];
  const md: string[] = [
    `# AI MOBA S16 ${options.scrimLab ? '训练赛试阵（Scrim Lab）' : '正赛级'} BO1 全景视频脚本与复盘实录（${seriesId}）`,
    ``,
    `- **版本基底**：\`Gen ${sourceGen}\` | **BP 模式**：\`${mode}\`${options.scrimLab ? ' · `Scrim Lab 试阵模式`' : ''} | **Seed**：\`${gameSeed}\``,
    `- **选边与先手**：**蓝方(SW) = ${blueSquad}** · **红方(NE) = ${redSquad}** · **BP 先手一抢 = ${firstPickSquadLabel} (${firstPickSide === 'blue' ? '蓝方先选' : '红方先选 · 2026双权分离'})**`,
    `- **胜负与时长**：**${seriesWinner} 胜（${res.report.winner === 'blue' ? '蓝方' : '红方'}）** · \`${durationMin} 分钟\` · 总人头 **USA ${usaKills} - ${chnKills} CHN**`,
    `- **语音室统计**：总调用 \`${bpSummary.totalCalls + (preDraftSelection?.calls.length ?? 0)}\` 次 · 分歧 \`${bpSummary.totalDisagreements}\` 次 · 选手交锋 \`${bpSummary.totalClashes}\` 次 · 摇摆位 \`${bpSummary.flexPicks.length}\` 个 · 兜底 \`${bpSummary.fallbackTurns}\` 次 · 花费 \`$${totalBpCost.toFixed(4)}\``,
    `- **广播级质检**：${qualityFlags.length === 0 ? '✅ **PASS（零故障、无异常送头/回城抽搐）**' : `⚠️ **需关注**：${qualityFlags.join(' ; ')}`}`,
    ``,
  ];
  if (preDraftSelection || scoutingPack) {
    md.push(`---`, `## 〇、赛前抛硬币、2026 选边/先后手分离博弈与多代训练赛球探简报`);
    if (preDraftSelection) {
      const w = preDraftSelection.winnerDecision;
      const l = preDraftSelection.loserDecision;
      const fmtChoice = (c: typeof w) =>
        c.choiceType === 'side'
          ? `行使「选边权」→ 锁定 **${c.mapSide === 'blue' ? '蓝方 (SW)' : '红方 (NE)'}**`
          : `行使「BP 先后手权」→ 锁定 **${c.draftOrder === 'first_pick' ? '先选先 Ban（一抢）' : '后选后手（五楼康特）'}**`;
      md.push(
        `- 🪙 **抛硬币结果**：**${preDraftSelection.coinWinner} 队获胜**（先选权利）`,
        `- 🎙️ **${w.squad} 主教练（\`${w.coachModel}\`）先手拍板**：${fmtChoice(w)}`,
        `  > 理由：「${w.rationale}」`,
        `- 🎙️ **${l.squad} 主教练（\`${l.coachModel}\`）反手落子**：${fmtChoice(l)}`,
        `  > 理由：「${l.rationale}」`,
        `- ✅ **最终落定**：蓝方 = **${blueSquad}** | 红方 = **${redSquad}** | 先选先 Ban = **${firstPickSquadLabel}（${firstPickSide === 'blue' ? '蓝先红后' : '红先蓝后'}）**`,
      );
    }
    if (scoutingPack) {
      md.push(``, scoutingPack.scoutingBrief);
    }
    md.push(``);
  }
  md.push(`---`, `## 一、赛前选手 BP 请愿（Wishlists）与双主教练建队主轴（Blueprints）`);
  if (!voiceRoomLog?.wishlists.blue.length && !voiceRoomLog?.wishlists.red.length) md.push('本场 BP 未征集队员意愿。');
  for (const side of ['blue', 'red'] as const) {
    if (!voiceRoomLog?.wishlists[side].length && !voiceRoomLog?.blueprints?.[side]) continue;
    md.push(`\n### ${squadNames[side]} ${side === 'blue' ? '蓝方' : '红方'}语音室（${side === firstPickSide ? 'BP先手一抢' : 'BP后手五楼康特'}）`);
    for (const w of voiceRoomLog?.wishlists[side] ?? []) {
      const ts = trainingSeats[w.seatId];
      const counterTag = w.counterOnlyPicks?.length ? ` 后手刀=\`${w.counterOnlyPicks.join('/')}\`` : '';
      const avoidTag = w.avoidPicks?.length ? ` 拒选=\`${w.avoidPicks.join('/')}\`` : '';
      md.push(`- **${w.seatId}/${ts} (${w.role})** [${w.resourceDemand}] 想选=\`${w.wantPicks.join('/')}\`${counterTag}${avoidTag} 想Ban=\`${w.wantBans.join('/')}\` 摇摆=\`${w.flexOffers.join('/') || '无'}\`：「${w.pitch}」`);
    }
    const bp = voiceRoomLog?.blueprints?.[side];
    if (bp) {
      md.push(
        `- 🧭 **${squadNames[side]} 主教练建队主轴锁定（\`${bp.coachModel}\`）**：主轴=\`${bp.coreAxis}\` | 强侧=\`${bp.strongSide}\` | 前排责任席=\`${bp.frontlineProviderSeats.join('/')}\` | 后手康特保护席=\`${bp.counterPickSeat}\` | 前三手布局：「${bp.earlyPicksPlan}」 | 理由：「${bp.rationale}」`,
      );
    }
  }
  md.push(`\n---\n## 二、20 手 BP 征召记录（${firstPickSide === 'blue' ? '蓝方先选' : '红方先选'}）`);
  if (!voiceRoomLog) {
    for (const t of draft.selections) md.push(`- 第 ${t.step} 手 · ${squadNames[t.side]} ${t.side === 'blue' ? '蓝' : '红'} ${t.action.toUpperCase()} · ${t.championId}`);
  }
  for (const t of voiceRoomLog?.turns ?? []) {
    const sq = `${squadNames[t.side]} ${t.side === 'blue' ? '蓝' : '红'}`;
    md.push(`\n### 第 ${t.step} 手 · R${t.round} · ${sq} ${t.action.toUpperCase()} → **\`${t.championId}\`**${t.isFlex ? ` (摇摆: ${t.intendedRoles.join('/')})` : ''}`);
    for (const p of t.pitches) {
      md.push(`- 🎙️ **${p.seatId}/${trainingSeats[p.seatId]} (${p.role})** [${p.stance}${p.championId ? ` → ${p.championId}` : ''}]: ${p.reason}`);
    }
    for (const c of t.clashes) {
      md.push(`- 🔥 **${c.seatId}/${trainingSeats[c.seatId]} 反驳/回应 ${c.replyToSeats.join(',')}** [${c.stance}]: ${c.message}`);
    }
    if (t.addressedDisagreement) md.push(`- ⚖️ **主教练裁决分歧**: ${t.addressedDisagreement}`);
    md.push(`- 📋 **主教练拍板 (${t.coachModel})**: ${t.coachCall}`);
  }
  md.push(`\n---\n## 三、最终分路分发、召唤师技能/符文确认与双主教练战术板`);
  for (const side of ['blue', 'red'] as const) {
    const sq = `${squadNames[side]} ${side === 'blue' ? '蓝方' : '红方'}`;
    const distRec = voiceRoomLog?.distributions[side];
    const pb = playbooks[side];
    md.push(`\n### ${sq} 分路确认与主教练战术板（\`${distRec?.coachModel ?? '本地规则教练'}\`）`);
    if (distRec) md.push(`- **分路思路**：${distRec.distributionRationale}`);
    md.push(`- **战术纲领**：一级团=\`${pb.level1Plan}\` | 强侧=\`${pb.strongSide}\` | 弱侧=\`${pb.weakSide}\` | 团战风格=\`${pb.teamfightStyle}\` | 资源重心=\`${pb.objectiveFocus}\` | 集火序=\`${pb.priorityTargets.join(' → ')}\``);
    for (const s of seatsForSide(side)) {
      const asg = draft.assignments[s];
      const sd = pb.seatDirectives[s];
      const tw = distRec?.playerTweaks.find((x) => x.seatId === s);
      md.push(
        `- **${s}/${trainingSeats[s]} (${roleOf(s)}) → \`${asg.championId}\`** | 技能=\`${asg.summonerSpells.join('+')}\` | 基石=\`${asg.keystone ?? '默认'}\`${asg.junglePet ? ` | 野宠=\`${asg.junglePet}\`` : ''} | 对线姿态=\`${sd?.laningPosture ?? 'n/a'}\` | 反制方向=\`${sd?.recommendedCounterStat ?? 'none'}\`${tw?.note ? ` | 选手确认：「${tw.note}」` : ''}`,
      );
    }
  }
  md.push(`\n---\n## 四、正赛十人完整战绩与健康度面板`);
  md.push(`| 训练席 | 地图席 | 队伍 | 英雄 | K/D/A | CS@10 | 总刀 | 经济 | 伤害 | 视野分 | 实插眼 | 前14回城 | 泉水折返 | 2-10撤退% |`);
  md.push(`| :---: | :---: | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`);
  for (const r of scoreboard) {
    md.push(
      `| **${r.seatId}** | ${r.physicalSeat}(${r.mapSide === 'blue' ? '蓝' : '红'}) | ${r.squad} | ${r.championId} | \`${r.kills}/${r.deaths}/${r.assists}\` | ${r.csAt10Min ?? 'n/a'} | ${r.finalCs} | ${r.earnedGold} | ${r.damageDealt} | ${r.visionScore} | ${r.wardsPlaced} | ${r.recallsBefore14m} | ${r.fountainDoorBounces} | ${r.retreatPct2to10m ?? 'n/a'}% |`,
    );
  }
  if (health.vodClip) {
    md.push(`\n---\n## 五、比赛高光时间轴与经济曲线`);
    if (health.vodClip.goldCurve5m?.length) md.push(`- **5 分钟经济曲线 (${blueSquad}蓝方视角)**：${health.vodClip.goldCurve5m.join(' | ')}`);
    if (health.vodClip.commsSummary) md.push(`- **队内沟通统计**：${health.vodClip.commsSummary}`);
    if (health.vodClip.closingTimeline?.length) md.push(`- **收官**：\n  - ${health.vodClip.closingTimeline.join('\n  - ')}`);
    if (health.vodClip.macroTimeline?.length) md.push(`- **关键事件轴**：\n  - ${health.vodClip.macroTimeline.join('\n  - ')}`);
    if (health.vodClip.epicSetups30s?.length) md.push(`- **史诗资源前 30s 落位与实眼**：\n  - ${health.vodClip.epicSetups30s.join('\n  - ')}`);
  }
  writeFileSync(join(seriesDir, 'bp-transcript.md'), md.join('\n') + '\n', 'utf8');

  console.log(
    JSON.stringify({
      status: 'showcase_bo1_done',
      bpMode: mode,
      seriesId,
      seriesDir,
      blueSquad,
      redSquad,
      firstPickSide,
      coinWinner: preDraftSelection?.coinWinner,
      winnerSquad: seriesWinner,
      winnerMapSide: res.report.winner,
      durationMin,
      kills: { usa: usaKills, chn: chnKills },
      bpCalls: bpSummary.totalCalls + (preDraftSelection?.calls.length ?? 0),
      bpFallbacks: bpSummary.fallbackTurns,
      bpCostUsd: totalBpCost,
      qualityPassed: qualityFlags.length === 0,
      qualityFlags,
    }),
  );
}

interface LoadedShowcaseGame {
  seriesId: string;
  seriesWinner: 'USA' | 'CHN';
  bpMode?: BpMode;
  game: Bo5GameRecord;
  telemetry: MatchScrimTelemetry;
  diag: MatchDiagnostics;
  voiceLog?: BpVoiceRoomLog;
}

async function cmdShowcaseDebrief(
  seriesArg: string,
  sourceGen: number,
  options: { syncBaselineHotfixes?: boolean; force?: boolean } = {},
): Promise<void> {
  const seriesIds = seriesArg
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (seriesIds.length === 0) throw new RangeError('Missing --series <seriesId[,seriesId2,...]>');
  const anchorSeriesId = seriesIds.at(-1)!;
  const seriesDir = join(DATA_DIR, 'series', anchorSeriesId);
  if (!existsSync(seriesDir)) throw new Error(`Missing showcase series directory at ${seriesDir}`);

  const engine = createEngine();
  const [rawFiles, curRecord] = await Promise.all([
    engine.files(CAMPAIGN_ID, sourceGen),
    engine.generation(CAMPAIGN_ID, sourceGen),
  ]);
  const files = options.syncBaselineHotfixes
    ? bySeat((s) => syncSeatBaselineHotfixes(rawFiles[s]))
    : rawFiles;

  const loaded: LoadedShowcaseGame[] = [];
  let usaWins = 0;
  let chnWins = 0;

  for (let idx = 0; idx < seriesIds.length; idx++) {
    const sid = seriesIds[idx]!;
    const sDir = join(DATA_DIR, 'series', sid);
    const sPath = join(sDir, 'series.json');
    if (!existsSync(sPath)) throw new Error(`Missing showcase series.json at ${sPath}`);
    const rawSeries = await readJson<{
      id: string;
      sourceGeneration?: number;
      bpMode?: BpMode;
      winnerSquad?: 'USA' | 'CHN';
      squadScore?: { usa: number; chn: number };
      score?: { blue: number; red: number };
      games: Array<Bo5GameRecord & { telemetry: MatchScrimTelemetry }>;
    }>(sPath);
    const g0 = rawSeries.games[0];
    if (!g0) throw new Error(`No games found in ${sPath}`);
    const telemetry: MatchScrimTelemetry = {
      ...g0.telemetry,
      campaignId: CAMPAIGN_ID,
      generation: sourceGen,
    };
    const manifestPath = join(sDir, 'replays', g0.matchId, 'manifest.json');
    const manifest = existsSync(manifestPath) ? await readJson<ReplayManifest>(manifestPath) : undefined;
    const diag = matchDiagnostics(telemetry, manifest);
    const voicePath = join(sDir, 'bp-voice-room-game-1.json');
    const voiceLog =
      rawSeries.bpMode !== 'rank_scrim' && existsSync(voicePath)
        ? await readJson<BpVoiceRoomLog>(voicePath)
        : undefined;
    const winSquad: 'USA' | 'CHN' =
      rawSeries.winnerSquad ??
      (rawSeries.squadScore
        ? rawSeries.squadScore.usa >= rawSeries.squadScore.chn
          ? 'USA'
          : 'CHN'
        : g0.winningSquad === 'blue'
          ? 'USA'
          : 'CHN');
    if (winSquad === 'USA') usaWins++;
    else chnWins++;
    loaded.push({
      seriesId: sid,
      seriesWinner: winSquad,
      bpMode: rawSeries.bpMode,
      game: { ...g0, gameNumber: idx + 1 },
      telemetry,
      diag,
      voiceLog,
    });
  }

  const matches: MatchScrimTelemetry[] = loaded.map((x) => x.telemetry);
  const diagnostics: MatchDiagnostics[] = loaded.map((x) => x.diag);
  const games: Bo5GameRecord[] = loaded.map((x) => x.game);
  const evaluation = aggregateBatchTelemetry(matches);
  const history = readBo5History();

  const score = { usa: usaWins, chn: chnWins };
  const seriesWinner: 'USA' | 'CHN' =
    score.usa > score.chn ? 'USA' : score.chn > score.usa ? 'CHN' : loaded.at(-1)!.seriesWinner;
  const multiMatch = loaded.length > 1;
  const avgDurMin = (games.reduce((sum, g) => sum + g.durationMin, 0) / games.length).toFixed(2);
  const deathCap = loaded.length >= 5 ? 16 : 32;
  const epicSetupCap = loaded.length >= 5 ? 8 : 16;

  const reportLines: string[] = multiMatch
    ? [
        `正赛级跨场综合精修复盘（共 ${loaded.length} 场实战 BO1: ${seriesIds.join(', ')}） | 总比分: USA ${score.usa} - ${score.chn} CHN (${seriesWinner} 占优) | 平均时长: ${avgDurMin}m`,
        `注: 本次为跨 ${loaded.length} 场不同 BP 阵容与红蓝换边的系统性全面复盘！请两位主教练跳出单局偶然性，重点揪出自家 5 个席位在多局里反复出现的共性顽疾（如对线漏刀与 CS@10 落后、前14分钟高频回城/泉水折返、防 Gank 与关键河道视野盲区、捏闪现/主动装暴毙、中期拿资源不推塔终结或高地受袭仍恋龙坑、以及新实装英雄被动/二段技能/拾取物微操契约利用不足），并给出可落地的治本整改要求！`,
      ]
    : [
        `正赛级 BO1 复盘目标: ${anchorSeriesId} | 胜方: ${seriesWinner} (${score.usa}-${score.chn}) | 时长: ${games[0]!.durationMin.toFixed(2)}m`,
        `注: 本场为单场 BO1（非 BO5），双方都还存在对线/视野/团战/回城/泉水折返或康特应对上的具体瑕疵，请两位主教练客观找出自家全部问题并给足明确改法！`,
      ];

  for (const item of loaded) {
    const gNum = `G${item.game.gameNumber}`;
    const tagSuffix = multiMatch ? `(${item.seriesId})` : '';
    reportLines.push(`\n--- ${gNum}${tagSuffix} ---`);
    reportLines.push(formatBpGameLine(item.game, item.diag, item.telemetry));
    const clip = item.game.health?.vodClip;
    if (clip) {
      if (clip.goldCurve5m?.length || clip.commsSummary) {
        reportLines.push(
          `  ${gNum} 经济与沟通(蓝方视角): [${clip.goldCurve5m?.join(' | ') || '无'}] | ${clip.commsSummary || ''}`,
        );
      }
      if (clip.closingTimeline?.length) {
        reportLines.push(`  ${gNum} 收官: ${clip.closingTimeline.join(' | ')}`);
      }
      if (clip.macroTimeline?.length) {
        reportLines.push(`  ${gNum} 清洗事件轴: ${clip.macroTimeline.join(' ; ')}`);
      } else {
        reportLines.push(
          `  ${gNum} 录像时间轴: 14分前击杀=[${clip.earlyKills14m.join(', ') || '无'}] | 史诗=[${clip.epicsTimeline.join(', ') || '无'}] | 前期破塔=[${clip.firstTowers.join(', ') || '无'}]`,
        );
      }
      if (clip.deathDigest?.length) {
        const sliced = clip.deathDigest.slice(0, deathCap);
        const more = clip.deathDigest.length > deathCap ? ` ...(+${clip.deathDigest.length - deathCap}条)` : '';
        reportLines.push(`  ${gNum} 阵亡切片: ${sliced.join(' ; ')}${more}`);
      }
      if (clip.junglePath0to6m) {
        reportLines.push(`  ${gNum} 打野0-6m动线: B2[${clip.junglePath0to6m.B2 ?? '无'}] | R2[${clip.junglePath0to6m.R2 ?? '无'}]`);
      }
      if (clip.wardZones) {
        reportLines.push(`  ${gNum} 视野落点热区: ${SEAT_IDS.map((s) => `${s}:${clip.wardZones![s] ?? '0眼'}`).join(' | ')}`);
      }
      if (clip.mapPresence) {
        reportLines.push(`  ${gNum} 地图走位热区(0-14m/14m+): ${SEAT_IDS.map((s) => `${s}:${clip.mapPresence![s] ?? '无'}`).join(' | ')}`);
      }
      if (clip.epicSetups30s?.length) {
        reportLines.push(`  ${gNum} 史诗前30s落位与实眼:\n    ${clip.epicSetups30s.slice(0, epicSetupCap).join('\n    ')}`);
      }
    }
    if (item.voiceLog) {
      const flexes = item.voiceLog.summary.flexPicks.map((f) => `${f.side}:${f.championId}->${f.finalSeat}`).join(',');
      const wishes = [
        ...item.voiceLog.wishlists.blue.map((w) => `Blue-${w.seatId}:${w.wantPicks.join('/')}(${w.resourceDemand})`),
        ...item.voiceLog.wishlists.red.map((w) => `Red-${w.seatId}:${w.wantPicks.join('/')}(${w.resourceDemand})`),
      ].join(' | ');
      reportLines.push(
        `  ${gNum} 语音室: flex=[${flexes}] 分歧=${item.voiceLog.summary.totalDisagreements} 交锋=${item.voiceLog.summary.totalClashes} wishes=[${wishes}]`,
      );
    }
  }

  const lanePairs: ReadonlyArray<{ label: string; seats: readonly [SeatId, SeatId] }> = [
    { label: '上路对位', seats: ['B1', 'R1'] },
    { label: '打野对位', seats: ['B2', 'R2'] },
    { label: '中路对位', seats: ['B3', 'R3'] },
    { label: '下路对位', seats: ['B4', 'R4'] },
    { label: '辅助对位', seats: ['B5', 'R5'] },
  ];

  if (multiMatch) {
    const nGames = loaded.length;
    let usaBaronsTot = 0, chnBaronsTot = 0, usaDragsTot = 0, chnDragsTot = 0, usaGrubsTot = 0, chnGrubsTot = 0;
    for (const item of loaded) {
      for (const line of item.game.health?.vodClip?.macroTimeline ?? []) {
        if (!line.includes('史诗')) continue;
        const isUsa = line.includes('USA(');
        if (line.includes('baron')) {
          if (isUsa) usaBaronsTot++; else chnBaronsTot++;
        } else if (line.includes('dragon')) {
          if (isUsa) usaDragsTot++; else chnDragsTot++;
        } else if (line.includes('voidgrubs')) {
          if (isUsa) usaGrubsTot++; else chnGrubsTot++;
        }
      }
    }
    reportLines.push(
      `\n[跨 ${nGames} 场史诗资源与大龙终结总账] 大龙(Baron): USA ${usaBaronsTot} - ${chnBaronsTot} CHN | 小龙/远古龙: USA ${usaDragsTot} - ${chnDragsTot} CHN | 虚空巢虫: USA ${usaGrubsTot} - ${chnGrubsTot} CHN` +
        `（若某队长期大龙极少甚至顺风 40+ 分钟 0 大龙，重点审查打野与全队 macro.js/jungle.js/comms.js 是否因 order.siege 或 600t 推塔锁把大龙屏蔽成了死锁！）`,
    );
    reportLines.push(`\n[五路对位跨 ${nGames} 场综合录像体检总表（美中对称 · 已按训练席位自动还原红蓝换边 · 数字均为客观回放事实）]`);
    for (const pair of lanePairs) {
      reportLines.push(`【${pair.label}】`);
      for (const s of pair.seats) {
        const sq = sideOf(s) === 'blue' ? 'USA' : 'CHN';
        const evalSeat = evaluation.seats[s];
        const seatSpecs = new Set(workspaceDiagnostics(files[s]).specialistChampions);
        let totK = 0, totD = 0, totA = 0, totCs = 0, totVis = 0, totWards = 0, totDmg = 0, totGold = 0, totFaults = 0;
        let totEarlyD14 = 0, totPastRiverD14 = 0;
        let oppCs10Sum = 0, oppCs10N = 0;
        let totRecalls14 = 0, maxRecalls14 = 0, totBounces = 0, totRingStalls = 0;
        let totUncovTurret = 0, totInTurret = 0, totTurretDeaths = 0;
        let totUnusedFlashD = 0, totUnusedActiveD = 0, totUnusedActives = 0, maxDeadGold = 0, totShopRej = 0;
        let totPitOverpull = 0, totStructCasts20 = 0;
        const xpArr: number[] = [];
        const campArr: number[] = [];
        const base20Arr: number[] = [];
        const mixArr: Array<SeatGameHealth['laneIntentMix2to10m']> = [];
        const heroLogs: string[] = [];

        for (const item of loaded) {
          const sd = item.diag[s];
          const sh = item.game.health.seats[s];
          const ts = item.telemetry.seats[sd.physicalSeat];
          const physIsBlue = sideOf(sd.physicalSeat) === 'blue';
          const fx = physIsBlue ? 400 : 15600, fy = physIsBlue ? 400 : 15600;
          for (const dt of ts.deathTraces ?? []) {
            if (dt.deathTick <= 16800) {
              totEarlyD14++;
              const pos = dt.trajectory.at(-1)?.position;
              if (pos && Math.hypot(pos.x - fx, pos.y - fy) > 11300) totPastRiverD14++;
            }
          }
          totK += sd.kills;
          totD += sd.deaths;
          totA += sd.assists;
          totCs += sd.finalCs;
          totVis += ts.visionScore ?? 0;
          totWards += sh.wardsPlaced ?? 0;
          totDmg += ts.damageDealt ?? 0;
          totGold += ts.earned ?? 0;
          totFaults += ts.faults.length;
          if (sd.opponentCsAt10Min !== null) {
            oppCs10Sum += sd.opponentCsAt10Min;
            oppCs10N++;
          }
          totRecalls14 += sh.recallsBefore14m;
          maxRecalls14 = Math.max(maxRecalls14, sh.recallsBefore14m);
          totBounces += sh.fountainDoorBounces ?? 0;
          totRingStalls += sh.fountainRingStalls15s;
          totUncovTurret += sh.uncoveredTurretSec;
          totInTurret += sh.inEnemyTurretSec;
          totTurretDeaths += sh.directTurretDeaths;
          totUnusedFlashD += sh.unusedFlashDeaths ?? 0;
          totUnusedActiveD += sh.unusedActiveDeaths ?? 0;
          totUnusedActives += sd.unusedActiveItemCount;
          if (sd.deaths > 0) maxDeadGold = Math.max(maxDeadGold, sd.peakUnspentGoldOnDeath);
          totShopRej += sd.rejectedShopOps.length;
          totPitOverpull += sh.pitOverpullWhileBaseThreatSec ?? 0;
          totStructCasts20 += sh.structureCastsAfter20m ?? 0;
          if (sh.laneXpAttendPct != null) xpArr.push(sh.laneXpAttendPct);
          if (sh.earlyCampContactPct != null) campArr.push(sh.earlyCampContactPct);
          if (sh.enemyBasePct20m != null) base20Arr.push(sh.enemyBasePct20m);
          if (sh.laneIntentMix2to10m && sh.laneIntentMix2to10m.samples > 0) mixArr.push(sh.laneIntentMix2to10m);
          const heroTag = seatSpecs.has(sd.championId) ? '[有heroes专精脚本]' : '';
          heroLogs.push(`G${item.game.gameNumber}:${sd.championId}${heroTag}(${sd.won ? 'W' : 'L'},${sd.kills}/${sd.deaths}/${sd.assists},CS10=${sd.csAt10Min ?? 'n/a'})`);
        }

        const avgCs10 = evalSeat.csAt10Min.samples > 0 ? (evalSeat.csAt10Min.total / evalSeat.csAt10Min.samples).toFixed(1) : 'n/a';
        const avgOppCs10 = oppCs10N > 0 ? (oppCs10Sum / oppCs10N).toFixed(1) : 'n/a';
        const mixText = mixArr.length > 0
          ? `2-10分均占比(补${Math.round(mixArr.reduce((a, x) => a + x.farmPct, 0) / mixArr.length)}%/等${Math.round(mixArr.reduce((a, x) => a + x.waitPct, 0) / mixArr.length)}%/换${Math.round(mixArr.reduce((a, x) => a + x.tradePct, 0) / mixArr.length)}%/退${Math.round(mixArr.reduce((a, x) => a + x.retreatPct, 0) / mixArr.length)}%)`
          : '';
        const vodBits = [
          `前14分累计阵亡=${totEarlyD14}次(场均${(totEarlyD14 / nGames).toFixed(2)},过河暴毙${totPastRiverD14}次)`,
          roleOf(s) === 'jungle'
            ? campArr.length > 0
              ? `前10分均刷野接触率=${Math.round(campArr.reduce((a, b) => a + b, 0) / campArr.length)}%`
              : ''
            : xpArr.length > 0
              ? `对线均经验出席率=${Math.round(xpArr.reduce((a, b) => a + b, 0) / xpArr.length)}%`
              : '',
          mixText,
          `前14分均回城=${(totRecalls14 / nGames).toFixed(1)}次(峰值${maxRecalls14}次)`,
          `累计泉水折返=${totBounces}次`,
          totRingStalls > 0 ? `泉水外圈滞留>=15s=${totRingStalls}次` : '',
          totUncovTurret >= 1 ? `累计无兵抗塔=${totUncovTurret.toFixed(1)}秒(塔杀${totTurretDeaths}次)` : '',
          `场均敌塔下=${(totInTurret / nGames).toFixed(1)}秒`,
          roleOf(s) !== 'support' && roleOf(s) !== 'jungle'
            ? `累计射程外漏兵=${evalSeat.missedCs.outOfRange}个,时机失误=${evalSeat.missedCs.mistimedAttack}个,回城阵亡漏兵=${evalSeat.missedCs.deadOrRecalled}个`
            : '',
          totUnusedFlashD > 0 ? `累计捏闪现暴毙=${totUnusedFlashD}次` : '',
          totUnusedActiveD > 0 ? `累计捏主动装暴毙=${totUnusedActiveD}次` : '',
          maxDeadGold > 0 ? `阵亡未花金币峰值=${maxDeadGold}g` : '',
          totUnusedActives > 0 ? `累计全程未用主动装=${totUnusedActives}件次` : '',
          totShopRej > 0 ? `商店拒单=${totShopRej}次` : '',
          base20Arr.length > 0 ? `20分后敌高地均占比=${(base20Arr.reduce((a, b) => a + b, 0) / base20Arr.length).toFixed(1)}%(场均拆塔施法${(totStructCasts20 / nGames).toFixed(1)}次)` : '',
          totPitOverpull >= 5 ? `基地受胁仍恋龙坑=${totPitOverpull.toFixed(1)}秒` : '',
        ]
          .filter(Boolean)
          .join(' | ');
        reportLines.push(
          `  ${s}(${sq}/${FAMILIES[familyForSeat(s)].displayName}): 战绩=${evalSeat.wins}W-${evalSeat.losses}L 总KDA=${totK}/${totD}/${totA}(均${(totK / nGames).toFixed(1)}/${(totD / nGames).toFixed(1)}/${(totA / nGames).toFixed(1)}) 均CS@10=${avgCs10}(对位${avgOppCs10}) 均总刀=${(totCs / nGames).toFixed(1)} 均视野=${(totVis / nGames).toFixed(1)}(均实眼${(totWards / nGames).toFixed(1)}) 均经济=${Math.round(totGold / nGames)} 均伤害=${Math.round(totDmg / nGames)} 总故障=${totFaults} | 历场英雄=[${heroLogs.join(', ')}] | 跨场体检[${vodBits}]`,
        );
      }
    }
  }

  const lastItem = loaded.at(-1)!;
  const lastDiag = lastItem.diag;
  const lastGame = lastItem.game;
  reportLines.push(
    multiMatch
      ? `\n[最近一场（G${lastGame.gameNumber}: ${lastItem.seriesId}）五路对位单场快照]`
      : '\n[五路对位赛后中文录像体检单（美中对称 · 数字均为客观回放事实）]',
  );
  for (const pair of lanePairs) {
    reportLines.push(`【${pair.label}】`);
    for (const s of pair.seats) {
      const sd = lastDiag[s];
      const sh = lastGame.health.seats[s];
      const sq = sideOf(s) === 'blue' ? 'USA' : 'CHN';
      const ts = lastItem.telemetry.seats[sd.physicalSeat];
      const mix = sh.laneIntentMix2to10m;
      const mixText = mix && mix.samples > 0
        ? `2-10分占比(补${mix.farmPct}%/等${mix.waitPct}%/换${mix.tradePct}%/退${mix.retreatPct}%)`
        : '';
      const vodBits = [
        roleOf(s) === 'jungle'
          ? sh.earlyCampContactPct != null
            ? `前10分刷野接触率=${Math.round(sh.earlyCampContactPct)}%`
            : ''
          : sh.laneXpAttendPct != null
            ? `对线经验出席率=${Math.round(sh.laneXpAttendPct)}%`
            : '',
        mixText,
        `前14分回城=${sh.recallsBefore14m}次`,
        `泉水门口反复折返=${sh.fountainDoorBounces ?? 0}次`,
        sh.fountainRingStalls15s > 0 ? `泉水外圈滞留>=15s=${sh.fountainRingStalls15s}次` : '',
        sh.uncoveredTurretSec >= 1 ? `无兵抗塔=${sh.uncoveredTurretSec.toFixed(1)}秒` : '',
        `敌塔下时长=${sh.inEnemyTurretSec.toFixed(1)}秒`,
        roleOf(s) !== 'support' && roleOf(s) !== 'jungle'
          ? `射程外漏兵=${ts.missedCs.outOfRange}个,回城阵亡漏兵=${ts.missedCs.deadOrRecalled}个`
          : '',
        (sh.unusedFlashDeaths ?? 0) > 0 ? `捏闪现暴毙=${sh.unusedFlashDeaths}次` : '',
        (sh.unusedActiveDeaths ?? 0) > 0 ? `捏主动装暴毙=${sh.unusedActiveDeaths}次` : '',
        sd.deaths > 0 && sd.peakUnspentGoldOnDeath > 0 ? `阵亡未花金币峰=${sd.peakUnspentGoldOnDeath}g` : '',
        sd.unusedActiveItemCount > 0 ? `全程未用主动装=${sd.unusedActiveItemCount}件次` : '',
      ]
        .filter(Boolean)
        .join(' | ');
      reportLines.push(
        `  ${s}(${sq}/${FAMILIES[familyForSeat(s)].displayName}): 英雄=${sd.championId} KDA=${sd.kills}/${sd.deaths}/${sd.assists} 10分补刀=${sd.csAt10Min ?? 'n/a'} 总刀=${sd.finalCs} 视野=${ts.visionScore}(实插眼${sh.wardsPlaced ?? 0}) 经济=${ts.earned} 伤害=${ts.damageDealt} 成装=${sd.itemsBuilt.length}件 故障=${ts.faults.length} | 录像体检[${vodBits}]`,
      );
    }
  }

  const patchSelfRegressionBrief = [
    `[S16.3 版本更新公告 · 教练与全席位版本自回归审查核心任务（保留 Gen 40 高地收官与对线稳定性，重点根治大龙坑目标分裂与全图飞行大招盲狙！）]`,
    `1. 引擎物理更新（伊泽瑞尔/德莱文/斯莫德 R 改为真实飞行穿透弹道）：`,
    `   - projectileSpeed <= 200 的 P16 beam 大招（如 Ezreal R 100 u/tick = 2000 码/秒 + 20t 蓄力，对小兵与非史诗野怪降低为 DamageMinionMonster；Draven R 75 u/tick + 每次命中衰减 5% 至 50% 下限 + 崇拜层数处决）现已发射真实 Missile 飞行弹道，不再是全图 0 延迟瞬发激光！`,
    `   - 自回归必查 index.js & teamfight.js：修复旧版 P16 beam 分支“只要 25000 码全图内有队友普攻摸了一下满血对线敌人，走在泉水/高地的 EZ 就停步盲射 R”的严重浪费（g4 单场盲甩 22 发 R）！当目标距离 > 3200 码时，仅在 executes 斩杀线内、目标被硬控定身、史诗龙坑团战/抢龙或收到 CROSS_MAP_SYNC 协同合约时预判目标移动速度提前量施放；中近距离团战 (<= 3200) 正常刮满多人 AOE。`,
    `2. 公共 SDK @arena/sdk/tower-safety 新增五席同源史诗龙坑账单 require('@arena/sdk/tower-safety').inspectPit(ctx, campOrKind, opts)（亦可经 macroTactics(ctx).inspectPit(campOrKind, opts) 调用，保证非空冻结返回且同帧 O(1) 缓存）：`,
    `   - 完全以龙坑中心 + 全队共享视野为基准（剥离个人 h.position 距离偏置，同队 5 人同帧调用必得 100% 相同账单！），返回：{ active, kind, monsterId, hp, maxHp, hpPct, pitCenter, zoneChokes, alliesInner(<=820), alliesContest(<=1550), enemiesInner(<=720), enemiesContest(<=1450), enemiesApproach(<=1950), allySmiteReady, allySmiteInRange, allySmiteDamage, enemyJunglerAlive, enemyJunglerNear, pitBreachers(突入内坑<=720或贴脸<=460切我方坑内队友的全部职业敌方英雄ID，修复旧版 diver 只看打野/脆皮漏掉诺手/剑姬/阿木木的盲区), primaryFocusId(全队统一集火头号目标ID), zonerSeatId(单人卡口推荐前排席位), estimatedDpsPerTick, ticksToFinish, finishWindowTicks, inCommitFinishWindow, shouldTurnAndFight, canZoneWithOneFrontliner, recommendedTeamState }。`,
    `3. 本轮大龙/远古龙坑协同自回归必改三处（根治 g4 34:55 大龙坑“有人打龙、有人打人”分裂）：`,
    `   - ① jungle.js & base.js：用 inspectPit(ctx, best) 统一全队 pitMode！当 inCommitFinishWindow 为 true（大龙已进爆发+惩戒瞬秒窗）时全队坑内成员咬死 'burn' 配合打野秒龙；当 shouldTurnAndFight 为 true（敌方 >=2 人压入 1450 交战圈或 pitBreachers 有人冲坑且大龙不在瞬秒窗）时，全队 5 人同步切 pitMode = 'peel'、order.contestedPit = true，并将 order.focus 统一指向 primaryFocusId 对应的敌方英雄，5 人合力先赢团再拿龙！`,
    `   - ② teamfight.js：用 inspectPit(ctx, pit) 同步升级 stopPitBurn / diver 与 zoneChokes 卡口分工——仅在 canZoneWithOneFrontliner 为 true（单敌外围试探且未触发 shouldTurnAndFight）时派 zonerSeatId 去隘口拦人，一旦 shouldTurnAndFight 为 true 立即熔断全员集火 primaryFocusId，严禁坑口前排 2 打 5 而坑底 C 位还在打龙！`,
    `   - ③ index.js（及保留了本地自定义 clearCamp 的席位 B2/R1/R2/R4/R5）：在 inCommitFinishWindow 抢龙瞬秒窗内解禁对史诗怪施放短 CD 爆发技能（内置 @arena/sdk/wave-hazard clearCamp 已自动支持）；同时处于打龙态时若检测到 incomingShot 致命控制飞弹或自身残血受切，不得因 clearing && order.pitMode 直接盲目短路退帧放弃自保走位。`,
  ].join('\n');
  reportLines.unshift(patchSelfRegressionBrief, '');

  const squadMemories = existsSync(COACH_MEMORY_PATH)
    ? await readJson<Record<'blue' | 'red', CoachMemory>>(COACH_MEMORY_PATH)
    : { blue: createEmptyCoachMemory(), red: createEmptyCoachMemory() };

  const reviewLedgerPath = join(seriesDir, 'debrief-war-room-calls.jsonl');
  const recordDebriefCall = (rec: WarRoomCallRecord) => {
    const entry = { ...rec, ts: new Date().toISOString(), campaignId: CAMPAIGN_ID, seriesId: anchorSeriesId, bo5: sourceGen };
    appendWarRoomLedger(entry);
    appendFileSync(reviewLedgerPath, JSON.stringify(entry) + '\n', 'utf8');
  };
  const createCoachClient = () =>
    wrapWarRoomClientForCursorCli(
      createHttpWarRoomClient({
        bindings: buildWarRoomBindings(gatewayEndpoints(), 'coach_only'),
        fetch: longTimeoutFetch,
        timeoutMs: 260_000,
        idleTimeoutMs: 90_000,
        onCall: recordDebriefCall,
      }),
      { bpMode: 'coach_only', onCall: recordDebriefCall },
    );

  const debriefPath = join(seriesDir, 'coach-debrief.json');
  const debriefs = !options.force && existsSync(debriefPath)
    ? await readJson<Record<'blue' | 'red', PostBo5CoachDebrief>>(debriefPath)
    : await (async () => {
        console.error(
          `[showcase-debrief] Running USA (${USA_COACH_MODEL}) + CHN (${CHN_COACH_MODEL}) post-match VOD debrief across ${loaded.length} game(s) -> ${anchorSeriesId}...`,
        );
        const out = await runPostBo5CoachDebrief({
          bo5: sourceGen,
          client: createCoachClient(),
          coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
          squadNames: { blue: 'USA', red: 'CHN' },
          seriesWinner,
          seriesScore: score,
          seriesReportText: reportLines.join('\n'),
          previousMemories: squadMemories,
        });
        await jsonFile(debriefPath, out);
        await jsonFile(COACH_MEMORY_PATH, {
          blue: out.blue.nextMemory,
          red: out.red.nextMemory,
        });
        console.error(
          `[showcase-debrief] Post-match VOD debrief done: USA(${out.blue.coachModel} fb=${out.blue.fallbackUsed} cost=$${out.blue.costUsd.toFixed(4)}) | ` +
            `CHN(${out.red.coachModel} fb=${out.red.fallbackUsed} cost=$${out.red.costUsd.toFixed(4)})`,
        );
        return out;
      })();

  const baseDebriefsBySeat = await buildSeatVodSummaries(engine, curRecord, files,
    { bo5: sourceGen, seriesWinner, seriesScore: score, games, matches, diagnostics, evaluation }, history);

  const extraReviewPathsBySeat = bySeat<string[]>((s) => {
    const ws = files[s];
    const seatRole = roleOf(s);
    const allHeroSlugs = Object.keys(ws)
      .filter((p) => p.startsWith('heroes/') && p.endsWith('.js'))
      .map((p) => p.slice('heroes/'.length, -'.js'.length));
    const activeSpecs = workspaceDiagnostics(ws).specialistChampions;
    const playedSlugs = [...new Set(loaded.map((item) => item.diag[s].championId))];
    const offRoleSlugs: string[] = [];
    const singleRaySlugs: string[] = [];
    const minionStealSlugs: string[] = [];
    for (const slug of allHeroSlugs) {
      const aff = lolLaneAffinity(slug, seatRole) ?? 0;
      const onRole = aff >= 55 || (LOL_FLEX_ROLES[slug] ?? []).includes(seatRole) || (LOL_POCKET_ROLES[slug] ?? []).includes(seatRole);
      if (!onRole) offRoleSlugs.push(slug);
      const src = ws[`heroes/${slug}.js`] ?? '';
      if (/offset\([^)]*-\s*(?:Math\.|dash|reach|300|380|400|425|450|475|500)/.test(src) && !/Math\.PI\s*\/\s*4|for\s*\(/.test(src)) {
        singleRaySlugs.push(slug);
      }
      if (seatRole === 'support' && (src.includes('sense.minions') || (/flow\(\s*f\s*,\s*\[[^\]]*['"]E['"]/.test(src) && slug === 'lux' && !src.includes('support')))) {
        minionStealSlugs.push(slug);
      }
    }
    const baseSrc = ws['base.js'] ?? '';
    const macroSrc = ws['macro.js'] ?? '';
    const survSrc = ws['survival.js'] ?? '';
    const recSrc = ws['recall.js'] ?? '';
    const hasDeclined = macroSrc.includes('declinedTrade') || baseSrc.slice(0, Math.max(0, baseSrc.lastIndexOf('return laneAction'))).includes('declinedTrade');
    const retry300 = /300|240|360/.test((recSrc.match(/retryRecallAt\s*=[^\n;]+/g) ?? []).join(' '));
    const cantFlashLine = (survSrc.split('\n').find((l) => l.includes('cantFlash')) ?? '').trim();
    const missingFlashGuards = [
      !cantFlashLine.includes('root') ? 'root(禁锢禁闪)' : '',
      !cantFlashLine.includes('sil') && !cantFlashLine.includes('cantItem') ? 'sil(沉默禁闪)' : '',
      !cantFlashLine.includes('grounded') ? 'grounded(缚地禁闪)' : '',
    ].filter(Boolean);

    const hygieneNotes: string[] = [
      patchSelfRegressionBrief,
      `[本席专精目录、BP战术板全开关与跨英雄职业协同静态体检清单（本次进化必须保留 Gen 40 高地收官与对线补刀稳定性，同时完成 S16.3 大龙坑三态协同与远距离飞行大招纪律适配！）]`,
      `- 当前工作区全部 heroes/*.js (${allHeroSlugs.length}个): [${allHeroSlugs.join(', ')}]`,
      offRoleSlugs.length
        ? `- 🚨 跨路杂牌废专精（不属于 ${seatRole} 路，必须立即 {path:"heroes/<slug>.js", delete:true} 删除并移出 specialists.js）: [${offRoleSlugs.join(', ')}]`
        : `- ✅ 专精分路洁净度: 0 跨路杂牌专精`,
      singleRaySlugs.length
        ? `- 🚨 旧版单射线反向位移专精（贴河道墙会罚站，必须升级 8 方向 isWalkable 逃生或 delete）: [${singleRaySlugs.join(', ')}]`
        : '',
      minionStealSlugs.length
        ? `- 🚨 辅助清兵抢刀旧专精（严禁对线期往小兵放 W/E 或无保护调 flow 砸兵线）: [${minionStealSlugs.join(', ')}]`
        : '',
      seatRole !== 'jungle' && !hasDeclined
        ? `- 🚨 base.js 遗留早退死代码：提前 return laneAction 前未设置 order.declinedTrade！`
        : '',
      !retry300
        ? `- 🚨 recall.js 遗留 2 秒重按抽搐：maintainChannel 回城被打断后 retryRecallAt 仍为 +40（前 14 分钟非残血应设为 +300）！`
        : '',
      missingFlashGuards.length
        ? `- 🚨 survival.js 禁闪条件漏项：当前 "${cantFlashLine}" 缺少 [${missingFlashGuards.join(', ')}]（绝不可在 const hurt 声明前引用 hurt）！`
        : '',
      ...formatCoordinationAuditLines(ws),
    ].filter(Boolean);
    baseDebriefsBySeat[s] = `${baseDebriefsBySeat[s]}\n\n${hygieneNotes.join('\n')}`;

    const archetypeReviewPaths = Object.keys(ws).filter(path => /^archetypes\/[^/]+\.js$/.test(path)).sort().slice(0, 7);
    const candidateSlugs = [...new Set([...offRoleSlugs, ...singleRaySlugs, ...minionStealSlugs, ...playedSlugs, ...activeSpecs])];
    const heroPaths = candidateSlugs
      .map((slug) => `heroes/${slug}.js`)
      .filter((p) => typeof ws[p] === 'string')
      .slice(0, 10);
    return [
      ...(typeof ws['closing.js'] === 'string' ? ['closing.js'] : []),
      ...(typeof ws['specialists.js'] === 'string' ? ['specialists.js'] : []),
      ...archetypeReviewPaths,
      ...heroPaths,
    ];
  });

  const codeReviewsPath = join(seriesDir, 'coach-code-reviews.json');
  const codeReviews = !options.force && existsSync(codeReviewsPath)
    ? await readJson<Record<SeatId, SeatCodeReview>>(codeReviewsPath)
    : await (async () => {
        console.error(`[showcase-debrief] Running symmetric 10-seat line-by-line Head Coach Code Review (including played & legacy heroes/*.js) -> ${anchorSeriesId}...`);
        const out = await runHeadCoachCodeReview({
          bo5: sourceGen,
          client: createCoachClient(),
          coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
          squadNames: { blue: 'USA', red: 'CHN' },
          workspacesBySeat: files,
          seatVodSummaries: baseDebriefsBySeat,
          debriefs,
          extraReviewPathsBySeat,
        });
        await jsonFile(codeReviewsPath, out);
        return out;
      })();

  // Build readable Chinese locker-room debrief + code review script for video production
  const md: string[] = [
    `# ${multiMatch ? `${seriesIds[0]} .. ${anchorSeriesId}（共 ${loaded.length} 场）` : anchorSeriesId} — 赛后双主教练更衣室复盘与逐席审码实录`,
    ``,
    `- **复盘范围**：${seriesIds.join(', ')}（基底 \`Gen ${sourceGen}\`${options.syncBaselineHotfixes ? ' + 基线热补丁同步' : ''}）`,
    `- **综合赛果**：${seriesWinner} 占优（USA ${score.usa} - ${score.chn} CHN） · 平均局时 ${avgDurMin}m`,
    `- **USA 主教练**：\`${debriefs.blue.coachModel}\`（fb=${debriefs.blue.fallbackUsed}，花费 $${debriefs.blue.costUsd.toFixed(4)}）`,
    `- **CHN 主教练**：\`${debriefs.red.coachModel}\`（fb=${debriefs.red.fallbackUsed}，花费 $${debriefs.red.costUsd.toFixed(4)}）`,
  ];
  for (const side of ['blue', 'red'] as const) {
    const d = debriefs[side];
    md.push(`\n---\n## ${d.squadName} 更衣室复盘（\`${d.coachModel}\`）`);
    if (d.accountabilityAudit) md.push(`- **问题追责**：${d.accountabilityAudit}`);
    md.push(`- **全队诊断**：${d.teamDiagnosis}`);
    md.push(`- **语音室与 BP 复盘**：${d.voiceRoomAudit}`);
    md.push(`\n### 各席位整改指令与源码审出 Bug`);
    for (const seat of seatsForSide(side)) {
      const cr = codeReviews[seat];
      md.push(`\n#### ${seat} (${roleOf(seat)} · ${FAMILIES[familyForSeat(seat)].displayName})`);
      md.push(`- **主教练战术指令**：${d.seatDirectives[seat] ?? '无'}`);
      md.push(`- **逐行审码结论**（fb=${cr.fallbackUsed}，共 ${cr.bugs.length} 条）：${cr.codeReviewDirective}`);
      for (const b of cr.bugs) {
        md.push(`  - **[${b.severity}] \`${b.file}\` (${b.lines})** — 现象：${b.symptom}｜根因：${b.rootCause}｜改法：${b.exactFixSteps}`);
      }
      if (cr.keepWorking) md.push(`- **保留优势**：${cr.keepWorking}`);
    }
  }
  writeFileSync(join(seriesDir, 'coach-debrief.md'), md.join('\n') + '\n', 'utf8');

  const seatInputs = bySeat<EvolutionInput>((seatId) => {
    const seatMatchRows = diagnostics.map((d) => d[seatId]);
    const faults = matches
      .flatMap((m, idx) => m.seats[diagnostics[idx]![seatId].physicalSeat].faults)
      .slice(0, 8);
    const reviewBlock = formatCodeReviewForSeat(codeReviews[seatId]);
    const coachDebrief = [
      formatCoachDebriefForSeat(debriefs[sideOf(seatId)], seatId),
      reviewBlock,
      baseDebriefsBySeat[seatId],
    ]
      .filter(Boolean)
      .join('\n\n');
    return {
      seatId,
      generation: sourceGen,
      files: files[seatId],
      telemetry: evaluation.seats[seatId],
      faults,
      matches: seatMatchRows,
      unreachableFiles: workspaceDiagnostics(files[seatId]).unreachableFiles,
      topChampions: topChampions([evaluation.seats[seatId].heroProficiency]).map((hero) => ({
        ...hero,
        kit: CATALOG_BY_SLUG.get(hero.championId)?.kit,
      })),
      lastMatch: lastItem.telemetry,
      lastMatchDiagnostics: lastDiag,
      coachDebrief,
    };
  });
  await jsonFile(join(seriesDir, 'post-review-seat-inputs.json'), {
    seriesId: anchorSeriesId,
    seriesIds,
    sourceGen,
    syncBaselineHotfixes: Boolean(options.syncBaselineHotfixes),
    evaluation,
    createdAt: new Date().toISOString(),
    seatInputs,
  });

  const blueReviewOk = seatsForSide('blue').filter((s) => !codeReviews[s].fallbackUsed).length;
  const redReviewOk = seatsForSide('red').filter((s) => !codeReviews[s].fallbackUsed).length;
  const coachSuggestions = SEAT_IDS.reduce((n, s) => n + codeReviews[s].bugs.length, 0);
  const reviewCost = SEAT_IDS.reduce((n, s) => n + codeReviews[s].costUsd, 0);
  console.log(
    JSON.stringify({
      status: 'showcase_debrief_done',
      seriesId: anchorSeriesId,
      gamesReviewed: loaded.length,
      seriesIds,
      score,
      debriefFallback: { usa: debriefs.blue.fallbackUsed, chn: debriefs.red.fallbackUsed },
      debriefCostUsd: Number((debriefs.blue.costUsd + debriefs.red.costUsd).toFixed(4)),
      codeReviewOk: { usa: `${blueReviewOk}/5`, chn: `${redReviewOk}/5` },
      coachSuggestions,
      codeReviewCostUsd: Number(reviewCost.toFixed(4)),
      debriefMdPath: join(seriesDir, 'coach-debrief.md'),
    }),
  );
}

async function cmdShowcaseEvolve(
  seriesId: string,
  sourceGen: number,
  seatsOverride?: readonly SeatId[],
  options: { outGen?: number; force?: boolean } = {},
): Promise<void> {
  const targetGen = options.outGen ?? sourceGen + 1;
  if (targetGen !== sourceGen + 1)
    throw new Error(`showcase-evolve publishes generation ${sourceGen + 1} only: its evidence is games played by generation ${sourceGen}`);
  const seriesDir = join(DATA_DIR, 'series', seriesId);
  const inputsPath = join(seriesDir, 'post-review-seat-inputs.json');
  if (!existsSync(inputsPath)) throw new Error(`Missing ${inputsPath}; run showcase-debrief first`);
  const payload = await readJson<{
    seriesId: string;
    sourceGen: number;
    evaluation?: BatchScrimTelemetry;
    seatInputs: Record<SeatId, EvolutionInput>;
  }>(inputsPath);
  const stageDir = join(seriesDir, 'post-review-evolve');
  mkdirSync(stageDir, { recursive: true });

  const targetSeats = seatsOverride ?? SEAT_IDS;
  const bindings = evolutionBindingsForSeats(gatewayEndpoints(), targetSeats);

  const lastCallBySeat = new Map<SeatId, ExternalApiCallRecord>();
  const extProvider = new ExternalApiEvolutionProvider({
    allowLiveApi: true,
    fetch: longTimeoutFetch,
    bindings,
    concurrency: 6,
    retries: 1,
    fastTransientRetries: 3,
    fastRetryBaseDelayMs: 3_500,
    timeoutMs: 0,
    idleTimeoutMs: 0,
    maxRequests: 5_000,
    maxTokens: 250_000_000,
    pruneHeroFiles: true,
    onCompletion: (call) => {
      if (SEAT_IDS.includes(call.slot as SeatId)) lastCallBySeat.set(call.slot as SeatId, call);
    },
  });

  const codexProvider = new CodexCliEvolutionProvider({
    model: B4_CODEX_MODEL,
    reasoningEffort: { evolve: 'medium', draft: 'medium', playbook: 'medium' },
    timeoutMs: 840_000,
    retries: 1,
    pruneHeroFiles: true,
  });

  const cursorCallBySeat = new Map<SeatId, CursorCliCallRecord>();
  const cursorProviders: Record<'B2' | 'B3', CursorCliEvolutionProvider> = {
    B2: new CursorCliEvolutionProvider({
      model: B2_CURSOR_MODEL,
      pruneHeroFiles: true,
      idleTimeoutMs: 180_000,
      retries: 2,
      onCompletion: (rec) => cursorCallBySeat.set('B2', rec),
    }),
    B3: new CursorCliEvolutionProvider({
      model: B3_CURSOR_MODEL,
      pruneHeroFiles: true,
      idleTimeoutMs: 180_000,
      retries: 2,
      onCompletion: (rec) => cursorCallBySeat.set('B3', rec),
    }),
  };
  const defaultSeatChannel = (s: SeatId): FourChannel =>
    s === 'B4' ? 'codex_subagent' : s === 'B2' || s === 'B3' ? 'cursor_cli' : classifyGatewayChannel(bindings[s]!.baseUrl);

  console.error(
    `[showcase-evolve] Evolving ${targetSeats.length} seats (Gen ${sourceGen} -> Gen ${targetGen}) via Cursor CLI (B2/B3) + Codex CLI (B4) + OpenRouter/OpenAI: [${targetSeats.join(',')}]`,
  );

  const evolveOne = async (seatId: SeatId) => {
    const ckptFile = join(stageDir, `seat-${seatId}.json`);
    if (existsSync(ckptFile) && !seatsOverride && !options.force) {
      const existing = await readJson<SeatCheckpoint>(ckptFile);
      if (!existing.rolledBack) {
        console.error(`[showcase-evolve] ${seatId} reused passed checkpoint`);
        return existing;
      }
    }

    const baseInput: EvolutionInput = {
      ...payload.seatInputs[seatId],
      catalog: LOL_CATALOG,
    };
    let failedSource: WorkspaceFiles | undefined;
    let repairFeedback: string | undefined;
    let lastFault: { tick: number; kind: string; error: string } = { tick: 0, kind: 'runtime', error: 'unknown error' };

    for (let attempt = 0; attempt <= 1; attempt++) {
      const startedAt = Date.now();
      let usedFallback = false;
      let channel: FourChannel = defaultSeatChannel(seatId);
      let modelUsed = PARTICIPANTS[seatId].modelId;
      lastCallBySeat.delete(seatId);
      cursorCallBySeat.delete(seatId);
      const input: EvolutionInput = repairFeedback
        ? {
            ...baseInput,
            files: failedSource ?? baseInput.files,
            repairFeedback: failedSource
              ? `${repairFeedback}\nThis retry starts from your staged attempt-0 workspace shown below; apply a minimal fix for the fault above.`
              : repairFeedback,
          }
        : baseInput;

      try {
        let revision: Revision;
        if (seatId === 'B2' || seatId === 'B3') {
          const cursorModel = seatId === 'B2' ? B2_CURSOR_MODEL : B3_CURSOR_MODEL;
          const cursorBackupModel = seatId === 'B2' ? B2_CURSOR_BACKUP_MODEL : B3_CURSOR_BACKUP_MODEL;
          try {
            revision = await cursorProviders[seatId].evolveSeat(input);
            channel = 'cursor_cli';
            modelUsed = `cursor/${cursorModel}`;
          } catch (cursorErr) {
            if (cursorErr instanceof PatchSearchError || cursorErr instanceof WorkspaceFormatError || cursorErr instanceof WorkspaceQuotaError)
              throw cursorErr;
            console.warn(
              `[showcase-evolve] ${seatId} Cursor CLI (${cursorModel}) failed (${cursorErr instanceof Error ? cursorErr.message.slice(0, 120) : String(cursorErr)}); retrying backup (${cursorBackupModel})...`,
            );
            const backupCursor = new CursorCliEvolutionProvider({
              model: cursorBackupModel,
              pruneHeroFiles: true,
              idleTimeoutMs: 180_000,
              retries: 1,
              onCompletion: (rec) => cursorCallBySeat.set(seatId, rec),
            });
            try {
              revision = await backupCursor.evolveSeat(input);
              channel = 'cursor_cli';
              modelUsed = `cursor/${cursorBackupModel}`;
            } catch (backupErr) {
              if (backupErr instanceof PatchSearchError || backupErr instanceof WorkspaceFormatError || backupErr instanceof WorkspaceQuotaError)
                throw backupErr;
              const cursorThirdModel = seatId === 'B2' ? 'grok-4.7-medium-fast' : 'claude-opus-5-5-high';
              console.warn(
                `[showcase-evolve] ${seatId} Cursor CLI backup (${cursorBackupModel}) failed; retrying native Cursor CLI fast lane (${cursorThirdModel}) [HTTP downgrade disabled]...`,
              );
              const thirdCursor = new CursorCliEvolutionProvider({
                model: cursorThirdModel,
                pruneHeroFiles: true,
                idleTimeoutMs: 240_000,
                retries: 1,
                onCompletion: (rec) => cursorCallBySeat.set(seatId, rec),
              });
              revision = await thirdCursor.evolveSeat(input);
              channel = 'cursor_cli';
              modelUsed = `cursor/${cursorThirdModel}`;
            }
          }
        } else if (seatId === 'B4') {
          try {
            revision = await codexProvider.evolveSeat(input);
            channel = 'codex_subagent';
          } catch (codexErr) {
            if (codexErr instanceof PatchSearchError || codexErr instanceof WorkspaceFormatError || codexErr instanceof WorkspaceQuotaError)
              throw codexErr;
            if (!bindings.B4) throw codexErr;
            console.warn(
              `[showcase-evolve] B4 Codex failed (${codexErr instanceof Error ? codexErr.message.slice(0, 120) : String(codexErr)}); falling back to HTTP gateway ${B4_CODEX_MODEL}...`,
            );
            usedFallback = true;
            revision = await extProvider.evolveSeat(input);
          }
        } else {
          revision = await extProvider.evolveSeat(input);
        }

        const callMeta = lastCallBySeat.get(seatId);
        const cursorMeta = cursorCallBySeat.get(seatId);
        if (callMeta) {
          channel = classifyGatewayChannel(callMeta.baseUrl);
          modelUsed = callMeta.model;
          usedFallback = usedFallback || callMeta.usedFallback;
        } else if (cursorMeta) {
          channel = 'cursor_cli';
          modelUsed = `cursor/${cursorMeta.model}`;
        }
        const effMeta = callMeta ?? (cursorMeta ? {
          latencyMs: cursorMeta.latencyMs,
          promptTokens: cursorMeta.promptTokens,
          completionTokens: cursorMeta.completionTokens,
          reasoningTokens: undefined,
          totalTokens: (cursorMeta.promptTokens ?? 0) + (cursorMeta.completionTokens ?? 0),
          costUsd: 0,
        } : undefined);

        const enforcedFiles = enforceWorkspaceNotesPolicy(baseInput.files, revision.files, baseInput.teamNotes);
        const workspace = SeatWorkspace.fromFiles(enforcedFiles);
        const peerFilesBySeat = bySeat((s) => payload.seatInputs[s].files);
        const curSeriesSeed = gameSeedFor(BASE_SEED, sourceGen * 100, true);
        const nextSeriesSeed = gameSeedFor(BASE_SEED, targetGen * 100, true);
        const check = await validateCandidateWorkspace(workspace, baseInput, seatId, {
          peerFilesBySeat,
          seed: gameSeedFor(nextSeriesSeed + 77_000, 1, true),
          extraSeeds: [
            gameSeedFor(nextSeriesSeed + 77_000, 2, true),
            gameSeedFor(curSeriesSeed + 77_000, 1, true),
          ],
        });
        const bytes = workspaceBytes(workspace.files);
        if (check.ok) {
          const changedFiles = diffChangedPaths(baseInput.files, workspace.files);
          const ckpt: SeatCheckpoint = {
            seatId,
            bo5: targetGen,
            generation: targetGen,
            channel,
            revision: { ...revision, files: workspace.files },
            repaired: attempt > 0,
            rolledBack: false,
            usedFallback,
            model: modelUsed,
            workspaceBytes: bytes,
            changedFiles,
          };
          await jsonFile(ckptFile, ckpt);
          appendLedger({
            ts: new Date().toISOString(),
            campaignId: CAMPAIGN_ID,
            bo5: targetGen,
            generation: targetGen,
            seatId,
            channel,
            model: modelUsed,
            usedFallback,
            repairAttempt: attempt,
            smokeOk: true,
            rolledBack: false,
            latencyMs: effMeta?.latencyMs ?? Date.now() - startedAt,
            promptTokens: effMeta?.promptTokens,
            completionTokens: effMeta?.completionTokens,
            reasoningTokens: effMeta?.reasoningTokens,
            totalTokens: effMeta?.totalTokens,
            costUsd: effMeta?.costUsd,
            workspaceBytes: bytes,
          });
          console.error(
            `[showcase-evolve] ${seatId} [${channel}] (${modelUsed}${usedFallback ? ' FB' : ''}) OK attempt=${attempt} ` +
              `changed=${changedFiles.length} bytes=${bytes} smoke=${check.testedChampions}h cost=$${effMeta?.costUsd?.toFixed(4) ?? '0.0000'}`,
          );
          return ckpt;
        }

        lastFault = { tick: check.tick, kind: check.kind, error: check.error };
        failedSource = workspace.files;
        repairFeedback = `Candidate smoke/validation failed at tick ${lastFault.tick} (${lastFault.kind}): ${lastFault.error}`;
        console.warn(`[showcase-evolve] ${seatId} smoke failed attempt=${attempt}: ${lastFault.kind} ${lastFault.error.slice(0, 140)}`);
      } catch (err) {
        const callMeta = lastCallBySeat.get(seatId);
        const cursorMeta = cursorCallBySeat.get(seatId);
        if (callMeta) {
          channel = classifyGatewayChannel(callMeta.baseUrl);
          modelUsed = callMeta.model;
          usedFallback = usedFallback || callMeta.usedFallback;
        } else if (cursorMeta) {
          channel = 'cursor_cli';
          modelUsed = `cursor/${cursorMeta.model}`;
        }
        const errMeta = callMeta ?? (cursorMeta ? {
          latencyMs: cursorMeta.latencyMs,
          promptTokens: cursorMeta.promptTokens,
          completionTokens: cursorMeta.completionTokens,
          reasoningTokens: undefined,
          totalTokens: (cursorMeta.promptTokens ?? 0) + (cursorMeta.completionTokens ?? 0),
          costUsd: 0,
        } : undefined);
        const msg = err instanceof Error ? err.message : String(err);
        const isTransportErr = /Transient model HTTP|Model HTTP|SSE stream idle timeout|Request total timeout|fetch failed|aborted|ECONNRESET|ETIMEDOUT|budget exhausted/i.test(msg);
        lastFault = {
          tick: 0,
          kind: err instanceof WorkspaceQuotaError ? 'memory' : err instanceof WorkspaceFormatError ? 'syntax' : 'runtime',
          error: msg,
        };
        repairFeedback =
          `Submission rejected (${lastFault.kind}): ${msg}` +
          (/Patch search snippet not found/i.test(msg)
            ? ' — Copy the exact verbatim lines from the workspace source, or emit full {path, source} for that file instead of patches.'
            : '');
        appendLedger({
          ts: new Date().toISOString(),
          campaignId: CAMPAIGN_ID,
          bo5: targetGen,
          generation: targetGen,
          seatId,
          channel,
          model: modelUsed,
          usedFallback,
          repairAttempt: attempt,
          smokeOk: false,
          rolledBack: attempt === 1 || isTransportErr,
          latencyMs: errMeta?.latencyMs ?? Date.now() - startedAt,
          promptTokens: errMeta?.promptTokens,
          completionTokens: errMeta?.completionTokens,
          reasoningTokens: errMeta?.reasoningTokens,
          totalTokens: errMeta?.totalTokens,
          costUsd: errMeta?.costUsd,
          workspaceBytes: workspaceBytes(baseInput.files),
          error: msg.slice(0, 300),
        });
        console.warn(`[showcase-evolve] ${seatId} error attempt=${attempt}: ${msg.slice(0, 180)}`);
        if (isTransportErr) break;
      }
    }

    const rollbackCkpt: SeatCheckpoint = {
      seatId,
      bo5: targetGen,
      generation: targetGen,
      channel: defaultSeatChannel(seatId),
      revision: {
        files: baseInput.files,
        expression: 'cry',
        summary: `赛后复盘进化两次提交未过冒烟（${lastFault.kind}），沿用原 Gen ${sourceGen} 版本：${lastFault.error.slice(0, 120)}`,
      },
      smokeFault: lastFault,
      repaired: false,
      rolledBack: true,
      usedFallback: false,
      model: PARTICIPANTS[seatId].modelId,
      workspaceBytes: workspaceBytes(baseInput.files),
      changedFiles: [],
    };
    await jsonFile(ckptFile, rollbackCkpt);
    console.warn(`[showcase-evolve] ${seatId} ROLLED BACK (${lastFault.kind})`);
    return rollbackCkpt;
  };

  await Promise.all(targetSeats.map(evolveOne));

  // Write passed seats into generations/<targetGen> (keeping generations/<sourceGen> untouched when outGen != sourceGen)
  const engine = createEngine();
  const genDir = join(engine.root, CAMPAIGN_ID, 'generations', String(targetGen));
  if (existsSync(join(genDir, 'record.json'))) throw new Error(`Generation ${targetGen} is already published`);

  const [curRecord, curFiles] = await Promise.all([engine.generation(CAMPAIGN_ID, sourceGen), engine.files(CAMPAIGN_ID, sourceGen)]);
  const prevFiles = curFiles;

  const revisions = {} as Record<SeatId, Revision>;
  const summaryRows: Array<{
    seatId: SeatId;
    ok: boolean;
    rolledBack: boolean;
    repaired: boolean;
    usedFallback: boolean;
    channel: FourChannel;
    model: string;
    changedFiles: string[];
    error?: string;
  }> = [];

  for (const seat of SEAT_IDS) {
    const ckptFile = join(stageDir, `seat-${seat}.json`);
    if (existsSync(ckptFile)) {
      const ckpt = await readJson<SeatCheckpoint>(ckptFile);
      revisions[seat] = ckpt.revision;
      summaryRows.push({
        seatId: seat,
        ok: !ckpt.rolledBack,
        rolledBack: ckpt.rolledBack,
        repaired: ckpt.repaired,
        usedFallback: ckpt.usedFallback,
        channel: ckpt.channel,
        model: ckpt.model,
        changedFiles: ckpt.changedFiles,
        ...(ckpt.smokeFault ? { error: `${ckpt.smokeFault.kind}: ${ckpt.smokeFault.error.slice(0, 140)}` } : {}),
      });
    } else {
      const fallbackFiles = payload.seatInputs[seat]?.files ?? curFiles[seat];
      revisions[seat] = {
        files: fallbackFiles,
        expression: curRecord.seats[seat].expression,
        summary: curRecord.seats[seat].summary,
      };
      summaryRows.push({
        seatId: seat,
        ok: true,
        rolledBack: false,
        repaired: false,
        usedFallback: false,
        channel: PARTICIPANTS[seat].primaryChannel,
        model: PARTICIPANTS[seat].modelId,
        changedFiles: diffChangedPaths(prevFiles[seat], fallbackFiles),
      });
    }
  }

  const seriesPath = join(seriesDir, 'series.json');
  const seriesMatches = existsSync(seriesPath)
    ? ((await readJson<{ games?: { telemetry?: MatchScrimTelemetry }[] }>(seriesPath)).games ?? []).flatMap((g) => (g.telemetry ? [g.telemetry] : []))
    : [];
  const updatedRecord = buildGenerationRecord({
    campaignId: CAMPAIGN_ID,
    generation: targetGen,
    provider: 'external_api',
    previous: { record: curRecord, files: curFiles },
    evaluation: payload.evaluation,
    evaluationMatches: seriesMatches,
    revisions,
  });

  // Update each seat directory cleanly & write record.json atomically
  for (const seat of SEAT_IDS) {
    const seatDir = join(genDir, 'seats', seat);
    rmSync(seatDir, { recursive: true, force: true });
    mkdirSync(seatDir, { recursive: true });
    for (const [relPath, src] of Object.entries(revisions[seat].files)) {
      const fullPath = join(seatDir, relPath);
      mkdirSync(dirname(fullPath), { recursive: true });
      await atomicFile(fullPath, src);
    }
  }
  await jsonFile(join(genDir, 'record.json'), updatedRecord);

  console.log(
    JSON.stringify({
      status: 'showcase_evolve_done',
      seriesId,
      sourceGen,
      targetGen,
      passed: summaryRows.filter((x) => !x.rolledBack).length,
      rolledBack: summaryRows.filter((x) => x.rolledBack).length,
      seats: summaryRows,
    }),
  );
}

interface GrandFinalsOfficialMvp {
  trainingSeat: SeatId;
  physicalSeat: SeatId;
  squad: 'USA' | 'CHN';
  mapSide: Side;
  modelId: string;
  championId: string;
  kills: number;
  deaths: number;
  assists: number;
  damage: number;
  gold: number;
  finalCs: number;
  csAt10Min: number | null;
  objectives: number;
  participation: number;
  efficiency: number;
  mvpScore: number;
}

interface GrandFinalsAntiBladderAudit {
  durationMin: number;
  firstWinnerCrystalMin: number | null;
  crystalToNexusMin: number | null;
  baronCount: { usa: number; chn: number };
  elderCount: { usa: number; chn: number };
  totalFaults: number;
  maxFountainDoorBounces: number;
  minionOuterBreaches: number;
  closingTimeline: string[];
  isSuspectedBladder: boolean;
  bladderReasons: string[];
}

interface GrandFinalsState {
  seriesId: string;
  campaignId: string;
  sourceGen: number;
  baseSeed: number;
  bpMode: 'tournament_bo5';
  usaCoachModel: string;
  chnCoachModel: string;
  squadScore: { usa: number; chn: number };
  fearlessHistory: FearlessHistory;
  completedGames: number[];
  intermissionsCompleted: number[];
  coachMemories: { USA: CoachMemory; CHN: CoachMemory };
  teamNotesBySquad: Partial<Record<'USA' | 'CHN', string>>;
  latestIntermissionBySquad: Partial<Record<'USA' | 'CHN', IntermissionPlan>>;
  createdAt: string;
  updatedAt: string;
}

async function writeWorkspaceToDir(dir: string, wsFiles: WorkspaceFiles): Promise<void> {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [relPath, src] of Object.entries(wsFiles)) {
    const full = join(dir, relPath);
    mkdirSync(dirname(full), { recursive: true });
    await atomicFile(full, src);
  }
}

function computeOfficialFrontendMvpFromReplay(
  unpacked: ReturnType<typeof unpackMatchReplay>,
  report: MatchScrimTelemetry,
  diag: MatchDiagnostics,
): GrandFinalsOfficialMvp {
  const winnerSide = report.winner;
  const epicIds = new Map<string, string>();
  for (const ent of unpacked.entities) {
    if (ent.kind === 'monster') epicIds.set(ent.id, ent.monsterKind);
  }
  const castActions = unpacked.events.filter(
    (e): e is Extract<(typeof unpacked.events)[number], { kind: 'cast' }> => e.kind === 'cast',
  );
  const objectives = bySeat(() => 0);
  for (const ev of unpacked.events) {
    if (ev.kind !== 'epic_objective' && ev.kind !== 'structure_destroyed') continue;
    if (
      ev.kind === 'structure_destroyed' &&
      !RIFT_MAP_SPEC.structures.some((s) => s.id === ev.structureId && s.kind === 'turret')
    ) {
      continue;
    }
    const participants = new Set<SeatId>(ev.kind === 'epic_objective' ? [ev.slayer] : []);
    for (const cast of castActions) {
      if (cast.tick < ev.tick - 100 || cast.tick > ev.tick) continue;
      if (!cast.targetId || sideOf(cast.seatId) !== ev.creditedSide) continue;
      const hit =
        ev.kind === 'structure_destroyed'
          ? cast.targetId === ev.structureId
          : ev.monsterId
            ? cast.targetId === ev.monsterId
            : epicIds.get(cast.targetId) === ev.monster;
      if (hit) participants.add(cast.seatId);
    }
    for (const id of participants) objectives[id]++;
  }

  const sideKills: Record<Side, number> = { blue: 0, red: 0 };
  for (const phys of SEAT_IDS) {
    const ts = report.seats[phys].trainingSeat ?? phys;
    sideKills[sideOf(phys)] += diag[ts].kills;
  }

  const rows = SEAT_IDS.map((phys) => {
    const tSeat = report.seats[phys];
    const trainSeat = tSeat.trainingSeat ?? phys;
    const d = diag[trainSeat];
    const involvement = d.kills + d.assists;
    return {
      physicalSeat: phys,
      trainingSeat: trainSeat,
      mapSide: sideOf(phys),
      squad: (sideOf(trainSeat) === 'blue' ? 'USA' : 'CHN') as 'USA' | 'CHN',
      modelId: PARTICIPANTS[trainSeat].modelId,
      championId: d.championId,
      kills: d.kills,
      deaths: d.deaths,
      assists: d.assists,
      damage: tSeat.damageDealt,
      gold: tSeat.earned,
      finalCs: d.finalCs,
      csAt10Min: d.csAt10Min,
      objectives: objectives[phys],
      participation: involvement / Math.max(1, sideKills[sideOf(phys)]),
      efficiency: involvement / Math.max(1, d.deaths),
    };
  });
  const winners = rows.filter((r) => r.mapSide === winnerSide);
  const weights = { efficiency: 0.25, damage: 0.25, gold: 0.15, participation: 0.2, objectives: 0.15 } as const;
  const factors = Object.keys(weights) as (keyof typeof weights)[];
  const ranked = winners
    .map((row) => ({
      row,
      mvpScore: Number(
        factors
          .reduce((sum, k) => sum + (weights[k] * row[k]) / (Math.max(...winners.map((o) => o[k])) || 1), 0)
          .toFixed(4),
      ),
    }))
    .sort((a, b) => b.mvpScore - a.mvpScore);
  const top = ranked[0]!;
  return { ...top.row, mvpScore: top.mvpScore };
}

function buildAntiBladderAudit(
  unpacked: ReturnType<typeof unpackMatchReplay>,
  report: MatchScrimTelemetry,
  health: GameHealthReport,
  sides: Record<Side, Side>,
): GrandFinalsAntiBladderAudit {
  const durationMin = Number((report.durationTicks / (60 * TICK_RATE_HZ)).toFixed(2));
  const winnerSide = report.winner;
  const foeSide: Side = winnerSide === 'blue' ? 'red' : 'blue';
  let firstWinnerCrystalTick: number | null = null;
  const baronCount = { usa: 0, chn: 0 };
  const elderCount = { usa: 0, chn: 0 };
  for (const ev of unpacked.events) {
    if (ev.kind === 'structure_destroyed' && ev.structureId.startsWith(`${foeSide}-`) && ev.structureId.endsWith('-crystal')) {
      if (firstWinnerCrystalTick === null || ev.tick < firstWinnerCrystalTick) firstWinnerCrystalTick = ev.tick;
    }
    if (ev.kind === 'epic_objective') {
      const sq = sides[ev.creditedSide] === 'blue' ? 'usa' : 'chn';
      if (ev.monster === 'baron') baronCount[sq]++;
      else if (ev.monster === 'elder_dragon') elderCount[sq]++;
    }
  }
  const firstWinnerCrystalMin = firstWinnerCrystalTick !== null ? Number((firstWinnerCrystalTick / 1200).toFixed(2)) : null;
  const crystalToNexusMin =
    firstWinnerCrystalTick !== null ? Number(((report.durationTicks - firstWinnerCrystalTick) / 1200).toFixed(2)) : null;
  const totalFaults = SEAT_IDS.reduce((sum, s) => sum + report.seats[s].faults.length, 0);
  const maxFountainDoorBounces = Math.max(...SEAT_IDS.map((s) => health.seats[s].fountainDoorBounces ?? 0));
  const bladderReasons: string[] = [];
  if (durationMin > 52) bladderReasons.push(`duration_exceeds_52m(${durationMin}m)`);
  if (crystalToNexusMin !== null && crystalToNexusMin > 22 && durationMin > 48) {
    bladderReasons.push(`slow_close_after_crystal(${crystalToNexusMin}m)`);
  }
  if (totalFaults > 0) bladderReasons.push(`runtime_faults(${totalFaults})`);
  if (maxFountainDoorBounces > 25) bladderReasons.push(`fountain_door_bounce(${maxFountainDoorBounces})`);
  return {
    durationMin,
    firstWinnerCrystalMin,
    crystalToNexusMin,
    baronCount,
    elderCount,
    totalFaults,
    maxFountainDoorBounces,
    minionOuterBreaches: health.minionOuterBreaches,
    closingTimeline: health.vodClip?.closingTimeline ?? [],
    isSuspectedBladder: bladderReasons.length > 0,
    bladderReasons,
  };
}

async function syncGrandFinalsMasterFiles(seriesDir: string, state: GrandFinalsState): Promise<void> {
  const loadedGames: Bo5GameRecord[] = [];
  const loadedTelemetries: MatchScrimTelemetry[] = [];
  const loadedGamePacks: Array<Record<string, unknown>> = [];
  for (const gn of [...state.completedGames].sort((a, b) => a - b)) {
    const gDir = join(seriesDir, 'games', `game-${gn}`);
    const gRec = await readJson<Bo5GameRecord>(join(gDir, 'game-record.json'));
    const tel = await readJson<MatchScrimTelemetry>(join(gDir, 'telemetry.json'));
    const gPack = await readJson<Record<string, unknown>>(join(gDir, 'game-broadcast-pack.json'));
    loadedGames.push(gRec);
    loadedTelemetries.push(tel);
    loadedGamePacks.push(gPack);
  }
  const clinchedWinner: 'USA' | 'CHN' | null =
    state.squadScore.usa >= 3 ? 'USA' : state.squadScore.chn >= 3 ? 'CHN' : null;
  const leaderSquad: 'USA' | 'CHN' =
    clinchedWinner ?? (state.squadScore.usa >= state.squadScore.chn ? 'USA' : 'CHN');

  if (loadedGames.length > 0) {
    const firstG = loadedGames[0]!;
    await jsonFile(join(seriesDir, 'series.json'), {
      id: state.seriesId,
      campaignId: state.campaignId,
      bestOf: 5,
      bpMode: state.bpMode,
      format: 'bo5',
      matchPurpose: 'stage',
      sourceGeneration: state.sourceGen,
      seed: state.baseSeed,
      fearlessDraft: true,
      usaCoachModel: state.usaCoachModel,
      chnCoachModel: state.chnCoachModel,
      blueSquad: firstG.sides.blue === 'blue' ? 'USA' : 'CHN',
      redSquad: firstG.sides.red === 'blue' ? 'USA' : 'CHN',
      winner: leaderSquad === 'USA' ? 'blue' : 'red',
      winnerSquad: leaderSquad,
      clinched: clinchedWinner !== null,
      score: { blue: state.squadScore.usa, red: state.squadScore.chn },
      squadScore: state.squadScore,
      fearlessLockedChampions: [...new Set(state.fearlessHistory.flatMap((h) => [...h.picks.blue, ...h.picks.red]))],
      games: loadedGames.map((g, i) => ({ ...g, telemetry: loadedTelemetries[i]! })),
    });
  }

  await jsonFile(join(seriesDir, 'match-broadcast-pack.json'), {
    seriesId: state.seriesId,
    campaignId: state.campaignId,
    format: 'bo5',
    bestOf: 5,
    bpMode: state.bpMode,
    fearlessDraft: true,
    sourceGeneration: state.sourceGen,
    usaCoachModel: state.usaCoachModel,
    chnCoachModel: state.chnCoachModel,
    clinched: clinchedWinner !== null,
    winnerSquad: clinchedWinner,
    squadScore: state.squadScore,
    completedGames: state.completedGames,
    intermissionsCompleted: state.intermissionsCompleted,
    fearlessLockedChampions: [...new Set(state.fearlessHistory.flatMap((h) => [...h.picks.blue, ...h.picks.red]))],
    games: loadedGamePacks,
  });

  // Master readable overview & video asset index
  const md: string[] = [
    `# AI MOBA S16 全球总决赛 · 全局双边无畏 BP BO5 正赛总览（${state.seriesId}）`,
    ``,
    `- **赛制**：全局双边无畏征召 BO5（\`tournament_bo5\` · 12 人全开麦语音室 · 2026 败方优先选边/先后手权 · 赛间 4 轮更衣室战术会 + 十席受控代码热迭代）`,
    `- **起始世代**：\`Gen ${state.sourceGen}\` | **当前总比分**：**🇺🇸 USA ${state.squadScore.usa} : ${state.squadScore.chn} CHN 🇨🇳**${clinchedWinner ? `（🏆 **${clinchedWinner} 夺得总冠军！**）` : '（进行中）'}`,
    `- **🇺🇸 美队主教练**：\`${state.usaCoachModel}\`（原生 \`Cursor CLI\` 流式无硬上限）`,
    `- **🇨🇳 中队主教练**：\`${state.chnCoachModel}\`（二号网关 \`R2\` 满血原生思考链）`,
    `- **🇨🇳 中队中单 R3**：\`${PARTICIPANTS.R3.modelId}\`（二号网关 \`R2\` 满血原生思考链）`,
    `- **累计全局无畏封锁英雄（${state.fearlessHistory.length * 10} 名）**：\`${[...new Set(state.fearlessHistory.flatMap((h) => [...h.picks.blue, ...h.picks.red]))].join(', ') || '暂无'}\``,
    `- **3D 演播台回放直达**：http://127.0.0.1:5173/?view=broadcast&campaign=${state.campaignId}&series=${state.seriesId}`,
    ``,
    `## 分局战报与官方 MVP 总表`,
    ``,
    `| 局数 | 蓝方 vs 红方 (BP先手) | 胜方 | 时长 | 人头 (USA:CHN) | 首破水晶→终结 | 前端官方 MVP | 局内台本与赛间档案 |`,
    `| :---: | :--- | :---: | :---: | :---: | :---: | :--- | :--- |`,
  ];
  for (const gp of loadedGamePacks) {
    const gn = gp.gameNumber as number;
    const mvp = gp.officialMvp as GrandFinalsOfficialMvp;
    const ab = gp.antiBladderAudit as GrandFinalsAntiBladderAudit;
    const kills = gp.kills as { usa: number; chn: number };
    const closeStr =
      ab.firstWinnerCrystalMin !== null && ab.crystalToNexusMin !== null
        ? `${ab.firstWinnerCrystalMin}m → +${ab.crystalToNexusMin}m`
        : '一波速推';
    const interTag = state.intermissionsCompleted.includes(gn)
      ? ` + [G${gn}赛间更衣室](./intermissions/after-game-${gn}/locker-room-transcript.md) + [代码Diff](./intermissions/after-game-${gn}/code-changes-transcript.md)`
      : '';
    md.push(
      `| **G${gn}** | ${String(gp.blueSquad)}(蓝) vs ${String(gp.redSquad)}(红) · 先手:${String(gp.firstPickSquad)} | **${String(gp.winnerSquad)}** | \`${String(gp.durationMin)}m\` | \`${kills.usa}:${kills.chn}\` | \`${closeStr}\` | **${mvp.trainingSeat}** \`${mvp.championId}\` (\`${mvp.kills}/${mvp.deaths}/${mvp.assists}\`, \`${mvp.damage}\`伤) | [G${gn}全景台本](./games/game-${gn}/bp-transcript-game-${gn}.md)${interTag} |`,
    );
  }
  writeFileSync(join(seriesDir, 'bo5-master-transcript.md'), md.join('\n') + '\n', 'utf8');
}

async function cmdGrandFinalsBo5(options: {
  action: 'play-game' | 'intermission' | 'repair-class2' | 'finalize';
  seriesId: string;
  sourceGen: number;
  gameNumber?: number;
  afterGame?: number;
  seatId?: SeatId;
  evidenceFile?: string;
  seedOverride?: number;
  coinWinner?: 'USA' | 'CHN';
  reuseCachedBp?: boolean;
  bpOnly?: boolean;
  archiveReason?: string;
  scrimHistory?: readonly string[];
}): Promise<void> {
  const engine = createEngine();
  const [genRecord, genFiles, catalog] = await Promise.all([
    engine.generation(CAMPAIGN_ID, options.sourceGen),
    engine.files(CAMPAIGN_ID, options.sourceGen),
    engine.catalog,
  ]);
  const seriesDir = join(DATA_DIR, 'series', options.seriesId);
  mkdirSync(seriesDir, { recursive: true });
  const statePath = join(seriesDir, 'state.json');
  const seriesBaseSeed = gameSeedFor(BASE_SEED + 66_000, options.sourceGen * 100 + 88, true);
  const history = readBo5History();
  const processDom = loadCampaignProcessDominance(
    options.scrimHistory?.length ? options.scrimHistory : [CAMPAIGN_ID],
  );

  let state: GrandFinalsState;
  if (existsSync(statePath)) {
    state = await readJson<GrandFinalsState>(statePath);
  } else {
    const rawMem = readCoachMemories();
    state = {
      seriesId: options.seriesId,
      campaignId: CAMPAIGN_ID,
      sourceGen: options.sourceGen,
      baseSeed: seriesBaseSeed,
      bpMode: 'tournament_bo5',
      usaCoachModel: USA_COACH_MODEL,
      chnCoachModel: CHN_COACH_MODEL,
      squadScore: { usa: 0, chn: 0 },
      fearlessHistory: [],
      completedGames: [],
      intermissionsCompleted: [],
      coachMemories: {
        USA: refreshCoachMemoryForRoster(rawMem.blue, 'USA', genFiles, processDom),
        CHN: refreshCoachMemoryForRoster(rawMem.red, 'CHN', genFiles, processDom),
      },
      teamNotesBySquad: {
        ...(typeof genFiles.B1['team_notes.md'] === 'string' ? { USA: genFiles.B1['team_notes.md'] } : {}),
        ...(typeof genFiles.R1['team_notes.md'] === 'string' ? { CHN: genFiles.R1['team_notes.md'] } : {}),
      },
      latestIntermissionBySquad: {},
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const g1WsRoot = join(seriesDir, 'workspaces', 'game-1');
    for (const seat of SEAT_IDS) {
      await writeWorkspaceToDir(join(g1WsRoot, seat), genFiles[seat]);
    }
    await jsonFile(statePath, state);
  }

  const warRoomCallLogPath = join(seriesDir, 'war-room-calls.jsonl');
  const makeWarRoomClient = (gameNumForLog: number) => {
    const onCall = (rec: WarRoomCallRecord) => {
      const ts = new Date().toISOString();
      const row = { ...rec, ts, campaignId: CAMPAIGN_ID, seriesId: options.seriesId, gameNumber: gameNumForLog };
      appendFileSync(warRoomCallLogPath, JSON.stringify(row) + '\n', 'utf8');
      appendWarRoomLedger({ ...rec, ts, campaignId: CAMPAIGN_ID, bo5: options.sourceGen, gameNumber: gameNumForLog });
    };
    return wrapWarRoomClientForCursorCli(
      createHttpWarRoomClient({
        bindings: buildWarRoomBindings(gatewayEndpoints(), 'tournament_bo5', process.env, { includePlayers: true }),
        fetch: longTimeoutFetch,
        timeoutMs: 240_000,
        idleTimeoutMs: 45_000,
        onCall,
      }),
      { bpMode: 'tournament_bo5', onCall },
    );
  };

  if (options.action === 'play-game') {
    if (!options.reuseCachedBp && (state.squadScore.usa >= 3 || state.squadScore.chn >= 3)) {
      throw new Error(`Series ${options.seriesId} is already clinched (USA ${state.squadScore.usa}:${state.squadScore.chn} CHN)`);
    }
    const gameNumber =
      options.gameNumber ?? (state.completedGames.length === 0 ? 1 : Math.max(...state.completedGames) + 1);
    if (gameNumber < 1 || gameNumber > 5) throw new RangeError(`Invalid --game ${gameNumber} (expected 1..5)`);
    if (gameNumber > 1 && !state.intermissionsCompleted.includes(gameNumber - 1)) {
      throw new Error(`Run --action intermission --after-game ${gameNumber - 1} before starting Game ${gameNumber}`);
    }

    const wsRoot = join(seriesDir, 'workspaces', `game-${gameNumber}`);
    if (!existsSync(wsRoot)) {
      const fallbackRoot = join(seriesDir, 'workspaces', `game-${Math.max(1, gameNumber - 1)}`);
      for (const seat of SEAT_IDS) {
        const srcWs = existsSync(join(fallbackRoot, seat))
          ? loadJsWorkspaceFromDir(join(fallbackRoot, seat))
          : genFiles[seat];
        await writeWorkspaceToDir(join(wsRoot, seat), srcWs);
      }
    }
    const files = bySeat((seat) => loadJsWorkspaceFromDir(join(wsRoot, seat)));
    const gameDir = join(seriesDir, 'games', `game-${gameNumber}`);
    mkdirSync(gameDir, { recursive: true });
    let matchId = `${options.seriesId}-game-${gameNumber}`;
    let supersedesMatchId: string | undefined;
    const draftCachePath = join(gameDir, 'draft-cache.json');

    // If rolling back / re-seeding an abnormal match with --reuse-cached-bp, preserve 100% of prior files under archived-reruns/
    if (state.completedGames.includes(gameNumber)) {
      if (!options.reuseCachedBp) {
        throw new Error(`Game ${gameNumber} already completed; pass --reuse-cached-bp [--seed <newSeed>] to archive & rerun`);
      }
      const oldRecord = await readJson<Bo5GameRecord>(join(gameDir, 'game-record.json'));
      const rerunsRoot = join(seriesDir, 'archived-reruns');
      mkdirSync(rerunsRoot, { recursive: true });
      const attemptIdx =
        readdirSync(rerunsRoot).filter((d) => d.startsWith(`game-${gameNumber}-attempt-`)).length + 1;
      const archiveDir = join(rerunsRoot, `game-${gameNumber}-attempt-${attemptIdx}-seed-${oldRecord.seed}`);
      mkdirSync(archiveDir, { recursive: true });
      for (const fname of [
        'game-record.json',
        'telemetry.json',
        'diagnostics.json',
        'health.json',
        'review-evidence.json',
        'game-broadcast-pack.json',
        'orders.jsonl.gz',
        'orders-meta.json',
        `bp-transcript-game-${gameNumber}.md`,
      ]) {
        const srcP = join(gameDir, fname);
        if (existsSync(srcP)) await copyFile(srcP, join(archiveDir, fname));
      }
      const oldReplayDir = join(seriesDir, 'replays', oldRecord.matchId);
      if (existsSync(oldReplayDir)) {
        await cp(oldReplayDir, join(archiveDir, 'replay'), { recursive: true });
        rmSync(oldReplayDir, { recursive: true, force: true });
      }
      const partialInterDir = join(seriesDir, 'intermissions', `after-game-${gameNumber}`);
      if (existsSync(partialInterDir)) {
        await cp(partialInterDir, join(archiveDir, 'aborted-intermission'), { recursive: true });
        rmSync(partialInterDir, { recursive: true, force: true });
      }
      state.intermissionsCompleted = state.intermissionsCompleted.filter((n) => n < gameNumber);
      supersedesMatchId = oldRecord.matchId;
      matchId = `${options.seriesId}-game-${gameNumber}-r${attemptIdx + 1}`;
      await jsonFile(join(archiveDir, 'archive-reason.json'), {
        archivedAt: new Date().toISOString(),
        gameNumber,
        oldMatchId: oldRecord.matchId,
        newMatchId: matchId,
        oldSeed: oldRecord.seed,
        oldDurationMin: oldRecord.durationMin,
        oldWinnerSquad: oldRecord.winningSquad === 'blue' ? 'USA' : 'CHN',
        reason: options.archiveReason ?? 'bladder_or_anomaly_rerun_same_bp',
      });

      // Recompute score & fearlessHistory strictly from games 1..gameNumber-1
      state.completedGames = state.completedGames.filter((n) => n < gameNumber);
      state.squadScore = { usa: 0, chn: 0 };
      let rebuiltFearless: FearlessHistory = [];
      for (const gn of state.completedGames) {
        const gr = await readJson<Bo5GameRecord>(join(seriesDir, 'games', `game-${gn}`, 'game-record.json'));
        if (gr.winningSquad === 'blue') state.squadScore.usa++;
        else state.squadScore.chn++;
        if (rebuiltFearless.length < 4) rebuiltFearless = appendCompletedGameToFearlessHistory(rebuiltFearless, gr.draft);
      }
      state.fearlessHistory = rebuiltFearless;
      state.updatedAt = new Date().toISOString();
      await jsonFile(statePath, state);
      console.error(`[grand-finals:${options.seriesId}] Archived previous Game ${gameNumber} (seed=${oldRecord.seed}) -> ${archiveDir}`);
    }

    const gameSeed =
      options.seedOverride ?? gameSeedFor(state.baseSeed, gameNumber * 17 + 1, true);

    if (!process.argv.includes('--skip-preflight') && process.env.BO5_SKIP_PREFLIGHT !== '1') {
      console.error(`[grand-finals:${options.seriesId}] G${gameNumber} Gate 3 10-seat preflight (Static AST + 1x14m clean-worker 20Hz dry-run)...`);
      const preT0 = Date.now();
      for (const seatId of SEAT_IDS) {
        const st = staticCheckWorkspace(files[seatId]);
        if (!st.ok) {
          throw new Error(`Grand Finals G${gameNumber} ABORTED by Gate 1 static check (${seatId}): ${formatStaticIssues(st.issues, 4)}`);
        }
      }
      const stubCoach = new StubEvolutionProvider({ catalog });
      const preSeed = gameSeedFor(gameSeed + 77_000, 1, true);
      const preDrafted = await draftGame(catalog, { blue: stubCoach, red: stubCoach }, { gameNumber: 1, seed: preSeed, reports: [] });
      const preRes = await runWorkerScrim({
        matchId: `preflight-${matchId}`,
        seriesId: `preflight-${options.seriesId}`,
        retainReplay: false,
        retainOrders: false,
        campaignId: CAMPAIGN_ID,
        generation: options.sourceGen,
        gameNumber: 1,
        seed: preSeed,
        maxTicks: 16_800,
        catalog,
        draft: preDrafted.draft,
        playbooks: preDrafted.playbooks,
        seatMeta: bySeat((s) => ({ trainingSeat: s, version: 'preflight' })),
        participants: ENGINE_PARTICIPANTS,
        files,
      });
      const preFaults = SEAT_IDS.flatMap((s) =>
        preRes.report.seats[s].faults.map((f) => `${s}(${preDrafted.draft.assignments[s].championId})@${f.tick}:${f.kind}:${f.stack ?? ''}`),
      );
      if (preFaults.length > 0) {
        throw new Error(`Grand Finals G${gameNumber} ABORTED by Gate 3 clean-worker preflight BEFORE BP ($0 spent):\n  - ${preFaults.join('\n  - ')}`);
      }
      console.error(`[grand-finals:${options.seriesId}] G${gameNumber} Gate 3 clean-worker preflight PASSED (${Date.now() - preT0}ms, 0 faults).`);
    }

    const seatSpecialists = bySeat((s) => workspaceDiagnostics(files[s]).specialistChampions);
    const scoutingPack = buildMultiGenScoutingPack(
      options.scrimHistory?.length ? options.scrimHistory : [CAMPAIGN_ID],
      seatSpecialists,
      { scrimLab: false, catalog, sourceGen: options.sourceGen, filesBySeat: files },
    );
    const coach = new Bo5AdaptiveCoach({ catalog, history, seatSpecialists });
    const coaches = { blue: coach, red: coach };
    const warRoomClient = makeWarRoomClient(gameNumber);

    // Load prior games 1..gameNumber-1 for Global Fearless + 60s Fast-Diagnosis Card + Loser Priority Selection
    const priorGames: Bo5GameRecord[] = [];
    const priorMatches: MatchScrimTelemetry[] = [];
    const priorDiagnostics: MatchDiagnostics[] = [];
    for (const gn of [...state.completedGames].sort((a, b) => a - b)) {
      const gd = join(seriesDir, 'games', `game-${gn}`);
      priorGames.push(await readJson<Bo5GameRecord>(join(gd, 'game-record.json')));
      priorMatches.push(await readJson<MatchScrimTelemetry>(join(gd, 'telemetry.json')));
      priorDiagnostics.push(await readJson<MatchDiagnostics>(join(gd, 'diagnostics.json')));
    }

    let blueSquad: 'USA' | 'CHN';
    let redSquad: 'USA' | 'CHN';
    let firstPickSide: Side;
    let preDraftSelection: PreDraftCoinTossResult;
    let draft: Bo5GameRecord['draft'];
    let playbooks: Bo5GameRecord['playbooks'];
    let voiceRoomLog: BpVoiceRoomLog;

    if (options.reuseCachedBp && existsSync(draftCachePath)) {
      const cached = await readJson<{
        blueSquad: 'USA' | 'CHN';
        redSquad: 'USA' | 'CHN';
        firstPickSide: Side;
        preDraftSelection: PreDraftCoinTossResult;
        draft: Bo5GameRecord['draft'];
        playbooks: Bo5GameRecord['playbooks'];
        voiceRoomLog: BpVoiceRoomLog;
      }>(draftCachePath);
      blueSquad = cached.blueSquad;
      redSquad = cached.redSquad;
      firstPickSide = cached.firstPickSide;
      preDraftSelection = cached.preDraftSelection;
      draft = cached.draft;
      playbooks = cached.playbooks;
      voiceRoomLog = cached.voiceRoomLog;
      console.error(`[grand-finals:${options.seriesId}] G${gameNumber} reusing cached Global-BP draft ($0 extra BP cost) with seed=${gameSeed}...`);
    } else {
      // G1: Coin toss; G2..G5: Previous-game LOSER gets priority choice (Map Side OR Draft Order)!
      const prioritySquad: 'USA' | 'CHN' =
        gameNumber === 1
          ? options.coinWinner ?? (randomInt(0, 2) === 0 ? 'USA' : 'CHN')
          : priorGames.at(-1)!.winningSquad === 'blue'
            ? 'CHN'
            : 'USA';
      const fearlessLockedList = [...new Set(state.fearlessHistory.flatMap((h) => [...h.picks.blue, ...h.picks.red]))];
      const recentStageDraftReceipts = buildRecentStageDraftSelectionReceipts(options.seriesId);
      const selectionBrief = [
        `【S16 全球总决赛 BO5 · 第 ${gameNumber} 局（比分 USA ${state.squadScore.usa} : ${state.squadScore.chn} CHN）】`,
        gameNumber === 1
          ? `G1 赛前抛硬币结果：${prioritySquad} 获胜，获得优先选择权（先在「地图选边」与「BP 先后手」中二选一）。`
          : `2026 正赛败方优先选边/先后手规则：上一局（G${gameNumber - 1}）败方 **${prioritySquad}** 自动获得本局优先选择权！`,
        fearlessLockedList.length > 0
          ? `当前全局双边无畏已永久封锁 ${fearlessLockedList.length} 名英雄：[${fearlessLockedList.join(', ')}]`
          : `当前为 G1 首局，全局无畏封锁池为空（0 封锁）。`,
        recentStageDraftReceipts,
        scoutingPack.scoutingBrief,
      ]
        .filter(Boolean)
        .join('\n\n');

      const dossiersBySquad = {
        USA: buildSeatDossiersForSide('blue', bySeat((s) => s), seatSpecialists, history, undefined, ENGINE_PARTICIPANTS, files, processDom),
        CHN: buildSeatDossiersForSide('red', bySeat((s) => s), seatSpecialists, history, undefined, ENGINE_PARTICIPANTS, files, processDom),
      };
      const memoriesBySquad = {
        USA: refreshCoachMemoryForRoster(state.coachMemories.USA, 'USA', files, processDom),
        CHN: refreshCoachMemoryForRoster(state.coachMemories.CHN, 'CHN', files, processDom),
      };

      const savedSelectionPath = join(gameDir, 'pre-draft-selection.json');
      if (existsSync(savedSelectionPath)) {
        preDraftSelection = await readJson<PreDraftCoinTossResult>(savedSelectionPath);
        console.error(
          `[grand-finals:${options.seriesId}] G${gameNumber} reused saved Phase -1 Selection: Blue=${preDraftSelection.blueSquad}, Red=${preDraftSelection.redSquad}, FirstPick=${preDraftSelection.firstPickSquad}`,
        );
      } else {
        console.error(
          `[grand-finals:${options.seriesId}] G${gameNumber} Phase -1 Priority Selection (${gameNumber === 1 ? 'Coin Toss' : 'Prev-Game Loser'}=${prioritySquad})...`,
        );
        preDraftSelection = await runPreDraftCoinTossAndSelection({
          client: warRoomClient,
          coachSlots: { USA: 'coach:usa', CHN: 'coach:chn' },
          coinWinner: prioritySquad,
          scoutingBrief: selectionBrief,
          ...(scoutingPack.teamScrimBriefsBySquad ? { teamScrimBriefsBySquad: scoutingPack.teamScrimBriefsBySquad } : {}),
          dossiersBySquad,
          coachMemoriesBySquad: memoriesBySquad,
          matchPurpose: 'stage',
        });
        await jsonFile(savedSelectionPath, preDraftSelection);
      }
      blueSquad = preDraftSelection.blueSquad;
      redSquad = preDraftSelection.redSquad;
      firstPickSide = preDraftSelection.firstPickSide;
      console.error(
        `[grand-finals:${options.seriesId}] G${gameNumber} Side/Order locked: Blue=${blueSquad}, Red=${redSquad}, FirstPick=${preDraftSelection.firstPickSquad}(${firstPickSide})`,
      );

      const swappedSides = blueSquad === 'CHN';
      const sidesForDraft: Record<Side, Side> = swappedSides ? { blue: 'red', red: 'blue' } : { blue: 'blue', red: 'red' };
      const trainingSeatsForDraft = bySeat((physSeat) => {
        const physSide = sideOf(physSeat);
        const laneIdx = (seatsForSide(physSide) as readonly SeatId[]).indexOf(physSeat);
        return seatsForSide(sidesForDraft[physSide])[laneIdx]!;
      });
      const participantsForDraft = bySeat((s) => ENGINE_PARTICIPANTS[trainingSeatsForDraft[s]]);

      const priorSeriesSummary = priorGames.length
        ? priorGames
            .map((g, gi) => {
              const m = priorMatches[gi]!;
              const d = priorDiagnostics[gi]!;
              const bPicks = seatsForSide('blue')
                .map((s) => {
                  const ts = m.seats[s].trainingSeat;
                  return `${g.draft.assignments[s].championId}(${d[ts]?.kills ?? 0}/${d[ts]?.deaths ?? 0})`;
                })
                .join(',');
              const rPicks = seatsForSide('red')
                .map((s) => {
                  const ts = m.seats[s].trainingSeat;
                  return `${g.draft.assignments[s].championId}(${d[ts]?.kills ?? 0}/${d[ts]?.deaths ?? 0})`;
                })
                .join(',');
              const headerLine = `G${g.gameNumber} [${g.sides.blue === 'blue' ? 'USA' : 'CHN'}(Blue) vs ${g.sides.red === 'blue' ? 'USA' : 'CHN'}(Red)]: ${g.winningSquad === 'blue' ? 'USA' : 'CHN'} WIN (${g.durationMin}m) | Blue=${bPicks} vs Red=${rPicks}`;
              if (gi < priorGames.length - 1) return headerLine;
              const card: string[] = [`=== 刚打完的 G${g.gameNumber} 局间60秒快诊卡 ===`, headerLine];
              const clip = g.health.vodClip;
              if (clip?.goldCurve5m?.length || clip?.commsSummary) {
                card.push(`经济与沟通: [${clip.goldCurve5m?.join(' | ') || '无'}] | ${clip.commsSummary || ''}`);
              }
              const lanePairs: ReadonlyArray<{ label: string; seats: readonly [SeatId, SeatId] }> = [
                { label: '上路', seats: ['B1', 'R1'] },
                { label: '打野', seats: ['B2', 'R2'] },
                { label: '中路', seats: ['B3', 'R3'] },
                { label: '下路', seats: ['B4', 'R4'] },
                { label: '辅助', seats: ['B5', 'R5'] },
              ];
              card.push('五路对位快表:');
              for (const lp of lanePairs) {
                const pairTxt = lp.seats
                  .map((ts) => {
                    const sd = d[ts];
                    const ms = m.seats[sd.physicalSeat];
                    const sh = g.health.seats[ts];
                    return `${ts}(${sd.championId}):${sd.kills}/${sd.deaths}/${sd.assists} CS10=${sd.csAt10Min ?? 'n/a'} 金${Math.round((ms.earned ?? 0) / 100) / 10}k 视${ms.visionScore}(实插${sh.wardsPlaced ?? '?'}) 回城14=${sh.recallsBefore14m} 折返=${sh.fountainDoorBounces}`;
                  })
                  .join('  VS  ');
                card.push(`  [${lp.label}] ${pairTxt}`);
              }
              if (clip?.closingTimeline?.length) card.push(`收官时间轴: ${clip.closingTimeline.join(' | ')}`);
              if (clip?.epicSetups30s?.length) card.push(`史诗前30s全队落位:\n  ${clip.epicSetups30s.join('\n  ')}`);
              return card.join('\n');
            })
            .join('\n')
        : undefined;

      const previousPlaybooks: Partial<Record<Side, CoachPlaybook>> | undefined = (() => {
        const lastG = priorGames.at(-1);
        if (!lastG) return undefined;
        const bookForSquad = (sq: 'USA' | 'CHN'): CoachPlaybook => {
          const canonicalSide: Side = sq === 'USA' ? 'blue' : 'red';
          return lastG.sides.blue === canonicalSide ? lastG.playbooks.blue : lastG.playbooks.red;
        };
        return {
          blue: bookForSquad(blueSquad),
          red: bookForSquad(redSquad),
        };
      })();

      console.error(
        `[grand-finals:${options.seriesId}] G${gameNumber} starting 12-seat Global-BP tournament_bo5 Voice Room (FearlessLocked=${fearlessLockedList.length})...`,
      );
      const wr = await runWarRoomDraft({
        mode: 'tournament_bo5',
        enablePreDraftPitch: true,
        enablePreDraftBlueprint: true,
        catalog,
        client: warRoomClient,
        fallbackCoaches: coaches,
        input: {
          gameNumber,
          seed: gameSeed,
          reports: priorMatches,
          diagnostics: priorDiagnostics,
          trainingSeats: trainingSeatsForDraft,
          participants: participantsForDraft,
          proficiency: genRecord.evaluation ? bySeat((s) => genRecord.evaluation!.seats[trainingSeatsForDraft[s]]) : undefined,
        },
        history: state.fearlessHistory,
        fearlessDraft: true,
        firstPickSide,
        scoutingBrief: scoutingPack.scoutingBrief,
        ...(scoutingPack.teamScrimBriefsBySquad
          ? {
              teamScrimBriefs: {
                blue: scoutingPack.teamScrimBriefsBySquad[blueSquad],
                red: scoutingPack.teamScrimBriefsBySquad[redSquad],
              },
            }
          : {}),
        matchPurpose: 'stage',
        preDraftSelection,
        dossiers: {
          blue: scoutingPack.buildDossiersForSide('blue', trainingSeatsForDraft),
          red: scoutingPack.buildDossiersForSide('red', trainingSeatsForDraft),
        },
        playerPrivateNotes: bySeat((phys) =>
          extractSeatPrivateNoteForPitch(trainingSeatsForDraft[phys], files[trainingSeatsForDraft[phys]]),
        ),
        squadNames: { blue: blueSquad, red: redSquad },
        coachSlots: {
          blue: blueSquad === 'USA' ? 'coach:usa' : 'coach:chn',
          red: redSquad === 'USA' ? 'coach:usa' : 'coach:chn',
        },
        playerSlots: trainingSeatsForDraft,
        coachMemories: {
          blue: memoriesBySquad[blueSquad],
          red: memoriesBySquad[redSquad],
        },
        priorSeriesSummary,
        previousPlaybooks,
        ...(state.latestIntermissionBySquad[blueSquad] || state.latestIntermissionBySquad[redSquad]
          ? {
              precomputedIntermissionPlans: {
                ...(state.latestIntermissionBySquad[blueSquad] ? { blue: state.latestIntermissionBySquad[blueSquad] } : {}),
                ...(state.latestIntermissionBySquad[redSquad] ? { red: state.latestIntermissionBySquad[redSquad] } : {}),
              },
            }
          : {}),
      });
      draft = wr.draft;
      playbooks = wr.playbooks;
      voiceRoomLog = wr.voiceRoomLog;

      // Immediately persist BP cache BEFORE running simulation!
      await jsonFile(draftCachePath, {
        blueSquad,
        redSquad,
        firstPickSide,
        preDraftSelection,
        draft,
        playbooks,
        voiceRoomLog,
      });
      await jsonFile(join(gameDir, 'bp-voice-room.json'), voiceRoomLog);
      await jsonFile(join(seriesDir, `bp-voice-room-game-${gameNumber}.json`), voiceRoomLog);
      console.error(
        `[grand-finals:${options.seriesId}] G${gameNumber} Global-BP locked: calls=${voiceRoomLog.summary.totalCalls} ` +
          `disagreements=${voiceRoomLog.summary.totalDisagreements} clashes=${voiceRoomLog.summary.totalClashes} ` +
          `flex=${voiceRoomLog.summary.flexPicks.length} fallbacks=${voiceRoomLog.summary.fallbackTurns} ` +
          `cost=$${voiceRoomLog.summary.totalCostUsd.toFixed(4)}`,
      );
    }

    const swappedSides = blueSquad === 'CHN';
    const sides: Record<Side, Side> = swappedSides ? { blue: 'red', red: 'blue' } : { blue: 'blue', red: 'red' };
    const squadNames: Record<Side, 'USA' | 'CHN'> = { blue: blueSquad, red: redSquad };
    const seatMeta = bySeat((physSeat) => {
      const physSide = sideOf(physSeat);
      const laneIdx = (seatsForSide(physSide) as readonly SeatId[]).indexOf(physSeat);
      const trainSeat = seatsForSide(sides[physSide])[laneIdx]!;
      return { trainingSeat: trainSeat, version: workspaceVersion(files[trainSeat], 'v' + options.sourceGen) };
    });
    const trainingSeats = bySeat((s) => seatMeta[s].trainingSeat);
    const participants = bySeat((s) => ENGINE_PARTICIPANTS[trainingSeats[s]]);

    if (options.bpOnly) {
      const firstPickSquadLabel = squadNames[firstPickSide];
      const bpOnlyMd: string[] = [
        `# ${options.seriesId} · 第 ${gameNumber} 局（G${gameNumber}）BP 锁定档案（已停在 BP 结束，尚未运行 20Hz 算法比赛）`,
        ``,
        `- **状态**：\`BP_LOCKED_AWAITING_SIM\`（代码世代 \`Gen ${options.sourceGen}\`，随机种子 \`${gameSeed}\`）`,
        `- **选边与先手（${gameNumber === 1 ? '抛硬币' : '败方优先权'}=${preDraftSelection.coinWinner}）**：蓝方 = **${blueSquad}** · 红方 = **${redSquad}** · BP 一抢先手 = **${firstPickSquadLabel}（${firstPickSide === 'blue' ? '蓝先' : '红先'}）**`,
        `- **语音室统计**：总调用 \`${voiceRoomLog.summary.totalCalls}\` 次 · 异议 \`${voiceRoomLog.summary.totalDisagreements}\` · 交锋 \`${voiceRoomLog.summary.totalClashes}\` · 摇摆 \`${voiceRoomLog.summary.flexPicks.length}\` · 兜底 \`${voiceRoomLog.summary.fallbackTurns}\` · 费用 \`$${(voiceRoomLog.summary.totalCostUsd + preDraftSelection.totalCostUsd).toFixed(4)}\``,
        ``,
        `## 一、 最终锁定十席阵容与符文召唤师`,
        `| 物理席位 | 训练席位 | 阵营 | 职责 | 选手模型 | 锁定英雄 | 召唤师技能 | 基石符文 |`,
        `| :---: | :---: | :---: | :---: | :--- | :--- | :--- | :--- |`,
      ];
      for (const phys of SEAT_IDS) {
        const ts = trainingSeats[phys];
        const a = draft.assignments[phys];
        bpOnlyMd.push(
          `| \`${phys}\` | **${ts}** | ${sideOf(ts) === 'blue' ? 'USA' : 'CHN'} | \`${roleOf(ts)}\` | \`${PARTICIPANTS[ts].modelId}\` | **\`${a.championId}\`** | \`${a.summonerSpells.join('+')}\` | \`${a.keystone}\` |`,
        );
      }
      bpOnlyMd.push(
        ``,
        `## 二、 选边与先后手博弈`,
        `- **${preDraftSelection.winnerDecision.squad} 主教练（\`${preDraftSelection.winnerDecision.coachModel}\`）优先决策**：\`${preDraftSelection.winnerDecision.choiceType}\` → \`${preDraftSelection.winnerDecision.mapSide ?? preDraftSelection.winnerDecision.draftOrder}\` — 「${preDraftSelection.winnerDecision.rationale}」`,
        `- **${preDraftSelection.loserDecision.squad} 主教练（\`${preDraftSelection.loserDecision.coachModel}\`）反手决策**：\`${preDraftSelection.loserDecision.choiceType}\` → \`${preDraftSelection.loserDecision.mapSide ?? preDraftSelection.loserDecision.draftOrder}\` — 「${preDraftSelection.loserDecision.rationale}」`,
        ``,
        `## 三、 20 手双边全局无畏征召全记录`,
      );
      for (const t of voiceRoomLog.turns) {
        const sq = squadNames[t.side];
        bpOnlyMd.push(`- **Step ${t.step} [R${t.round} ${sq} ${t.action.toUpperCase()}] → \`${t.championId}\`**${t.isFlex ? ' *(摇摆)*' : ''}：主教练拍板「${t.coachCall}」`);
        for (const p of t.pitches) {
          bpOnlyMd.push(`  - 🎙️ \`${trainingSeats[p.seatId]}\` (\`${p.stance}\`${p.championId ? ` \`${p.championId}\`` : ''})：「${p.reason}」`);
        }
        for (const c of t.clashes) {
          bpOnlyMd.push(`  - ⚡ \`${trainingSeats[c.seatId]}\` 反驳 \`[${c.replyToSeats.map((x) => trainingSeats[x]).join(',')}]\` (\`${c.stance}\`)：「${c.message}」`);
        }
      }
      const bpOnlyMdPath = join(gameDir, `bp-locked-only-game-${gameNumber}.md`);
      writeFileSync(bpOnlyMdPath, bpOnlyMd.join('\n') + '\n', 'utf8');
      console.log(
        JSON.stringify({
          status: 'grand_finals_bp_locked_awaiting_sim',
          seriesId: options.seriesId,
          sourceGen: options.sourceGen,
          gameNumber,
          seed: gameSeed,
          blueSquad,
          redSquad,
          firstPickSide,
          firstPickSquad: firstPickSquadLabel,
          bpCalls: voiceRoomLog.summary.totalCalls,
          bpFallbacks: voiceRoomLog.summary.fallbackTurns,
          draftCachePath,
          bpOnlyTranscriptPath: bpOnlyMdPath,
        }),
      );
      return;
    }

    console.error(`[grand-finals:${options.seriesId}] G${gameNumber} running 20Hz simulation + 3D replay & order-stream capture (seed=${gameSeed})...`);
    const res = await runWorkerScrim({
      matchId,
      seriesId: options.seriesId,
      retainReplay: true,
      retainOrders: true,
      campaignId: CAMPAIGN_ID,
      generation: options.sourceGen,
      gameNumber,
      seed: gameSeed,
      catalog,
      draft,
      playbooks,
      seatMeta,
      participants,
      files: bySeat((s) => files[trainingSeats[s]]),
    });
    if (!res.replay || !res.orders) throw new Error(`Missing replay or orders for ${matchId}`);

    const replayDir = join(seriesDir, 'replays', matchId);
    rmSync(replayDir, { recursive: true, force: true });
    await publishDirectory(replayDir, async (stage) => {
      await atomicFile(join(stage, 'frames.bin'), res.replay!.frameData);
      await jsonFile(join(stage, 'manifest.json'), res.replay!.manifest);
    });
    await atomicFile(join(gameDir, 'orders.jsonl.gz'), res.orders.data);
    await jsonFile(join(gameDir, 'orders-meta.json'), {
      matchId,
      seed: gameSeed,
      finalStateHash: res.orders.finalStateHash,
      byPhysicalSeat: res.orders.byPhysicalSeat,
    });

    const unpacked = unpackMatchReplay(res.replay.manifest, res.replay.frameData);
    const health = extractReplayHealthMetrics(res.replay.manifest, res.replay.frameData, res.report, res.diagnostics);
    const evidence = extractReviewEvidence(res.report, unpacked);
    evidence.globalFacts.closingTimeline = health.vodClip?.closingTimeline;
    const officialMvp = computeOfficialFrontendMvpFromReplay(unpacked, res.report, res.diagnostics);
    const antiBladderAudit = buildAntiBladderAudit(unpacked, res.report, health, sides);

    const winningSquad = sides[res.report.winner];
    const winnerSquadLabel: 'USA' | 'CHN' = winningSquad === 'blue' ? 'USA' : 'CHN';
    const durationMin = antiBladderAudit.durationMin;
    const gameRecord: Bo5GameRecord = {
      gameNumber,
      matchId,
      seed: gameSeed,
      sides,
      winner: res.report.winner,
      winnerMapSide: res.report.winner,
      winningSquad,
      durationMin,
      draft,
      playbooks,
      finish: res.finish,
      health,
    };

    await jsonFile(join(gameDir, 'game-record.json'), gameRecord);
    await jsonFile(join(gameDir, 'telemetry.json'), res.report);
    await jsonFile(join(gameDir, 'diagnostics.json'), res.diagnostics);
    await jsonFile(join(gameDir, 'health.json'), health);
    await jsonFile(join(gameDir, 'review-evidence.json'), evidence);

    const scoreboard = SEAT_IDS.map((trainSeat) => {
      const d = res.diagnostics[trainSeat];
      const t = res.report.seats[d.physicalSeat];
      const sh = health.seats[trainSeat];
      return {
        seatId: trainSeat,
        physicalSeat: d.physicalSeat,
        mapSide: sideOf(d.physicalSeat),
        squad: sideOf(trainSeat) === 'blue' ? 'USA' : 'CHN',
        role: roleOf(trainSeat),
        modelId: PARTICIPANTS[trainSeat].modelId,
        championId: d.championId,
        kills: d.kills,
        deaths: d.deaths,
        assists: d.assists,
        csAt10Min: d.csAt10Min,
        finalCs: d.finalCs,
        earnedGold: t.earned,
        damageDealt: t.damageDealt,
        visionScore: t.visionScore,
        wardsPlaced: sh.wardsPlaced ?? 0,
        recallsBefore14m: sh.recallsBefore14m,
        fountainDoorBounces: sh.fountainDoorBounces,
        retreatPct2to10m: sh.laneIntentMix2to10m?.retreatPct ?? null,
        laneXpAttendPct: sh.laneXpAttendPct ?? null,
        itemsBuilt: d.itemsBuilt,
        keystone: d.keystone,
        junglePet: d.junglePet,
        faults: t.faults.length,
      };
    });

    const usaKills = scoreboard.filter((x) => x.squad === 'USA').reduce((a, b) => a + b.kills, 0);
    const chnKills = scoreboard.filter((x) => x.squad === 'CHN').reduce((a, b) => a + b.kills, 0);
    const totalBpCost = Number((voiceRoomLog.summary.totalCostUsd + preDraftSelection.totalCostUsd).toFixed(4));
    const qualityFlags = [...antiBladderAudit.bladderReasons];
    if (voiceRoomLog.summary.fallbackTurns > 0) qualityFlags.push(`bp_fallbacks=${voiceRoomLog.summary.fallbackTurns}`);
    for (const row of scoreboard) {
      if (row.recallsBefore14m > 8) qualityFlags.push(`recall_spam:${row.seatId}(${row.recallsBefore14m})`);
      if (row.fountainDoorBounces > 25) qualityFlags.push(`door_bounce:${row.seatId}(${row.fountainDoorBounces})`);
    }

    const firstPickSquadLabel = squadNames[firstPickSide];
    const gameBroadcastPack = {
      seriesId: options.seriesId,
      gameNumber,
      matchId,
      seed: gameSeed,
      blueSquad,
      redSquad,
      firstPickSide,
      firstPickSquad: firstPickSquadLabel,
      preDraftSelection,
      fearlessLockedBeforeGame: [...new Set(state.fearlessHistory.flatMap((h) => [...h.picks.blue, ...h.picks.red]))],
      winnerSquad: winnerSquadLabel,
      winnerMapSide: res.report.winner,
      durationMin,
      kills: { usa: usaKills, chn: chnKills },
      officialMvp,
      antiBladderAudit,
      bpSummary: voiceRoomLog.summary,
      blueprints: voiceRoomLog.blueprints,
      intermissionPlansUsed: voiceRoomLog.intermissionPlans,
      totalBpCostUsd: totalBpCost,
      playbooks,
      draft,
      scoreboard,
      vodClip: health.vodClip,
      qualityAudit: {
        passed: qualityFlags.length === 0,
        flags: qualityFlags,
      },
    };
    await jsonFile(join(gameDir, 'game-broadcast-pack.json'), gameBroadcastPack);

    // Update series state
    if (!state.completedGames.includes(gameNumber)) state.completedGames.push(gameNumber);
    state.completedGames.sort((a, b) => a - b);
    if (winnerSquadLabel === 'USA') state.squadScore.usa++;
    else state.squadScore.chn++;
    if (state.fearlessHistory.length < 4 && draft.gameNumber === state.fearlessHistory.length + 1) {
      state.fearlessHistory = appendCompletedGameToFearlessHistory(state.fearlessHistory, draft);
    }
    state.updatedAt = new Date().toISOString();
    await jsonFile(statePath, state);
    recordResult('bo5', options.seriesId, options.sourceGen, 'tournament_bo5', gameRecord, supersedesMatchId);

    // Per-game Chinese video production transcript
    const gMd: string[] = [
      `# ${options.seriesId} · 第 ${gameNumber} 局（G${gameNumber}）全景视频台本与战报`,
      ``,
      `- **赛果**：**${winnerSquadLabel} 获胜（${res.report.winner === 'blue' ? '蓝方' : '红方'}）** · 时长 \`${durationMin} 分钟\` · 人头 **USA ${usaKills} : ${chnKills} CHN** · 系列赛总比分 **USA ${state.squadScore.usa} : ${state.squadScore.chn} CHN**`,
      `- **选边与先手（${gameNumber === 1 ? '抛硬币' : '败方优先权'}=${preDraftSelection.coinWinner}）**：蓝方 = **${blueSquad}** · 红方 = **${redSquad}** · BP 一抢先手 = **${firstPickSquadLabel}（${firstPickSide === 'blue' ? '蓝先' : '红先'}）**`,
      `- **🏆 前端官方 MVP**：**${officialMvp.trainingSeat} (${officialMvp.squad} · \`${officialMvp.modelId}\`) — \`${officialMvp.championId}\`** | KDA \`${officialMvp.kills}/${officialMvp.deaths}/${officialMvp.assists}\` | 伤害 \`${officialMvp.damage}\` | 经济 \`${officialMvp.gold}\` | 补刀 \`${officialMvp.finalCs}\` (\`CS@10=${officialMvp.csAt10Min ?? 'n/a'}\`) | 战略目标 \`${officialMvp.objectives}\` | 综合分 \`${officialMvp.mvpScore}\``,
      `- **⏱️ 防膀胱局推进体检**：${antiBladderAudit.isSuspectedBladder ? `⚠️ 需审查 [${antiBladderAudit.bladderReasons.join(', ')}]` : '✅ 正常竞技推进节奏'} | 胜方首破水晶 \`${antiBladderAudit.firstWinnerCrystalMin ?? 'n/a'}m\` → 终结耗时 \`${antiBladderAudit.crystalToNexusMin ?? 0}m\` | 大龙 \`USA ${antiBladderAudit.baronCount.usa}:${antiBladderAudit.baronCount.chn} CHN\` | 故障 \`${antiBladderAudit.totalFaults}\` | 峰值泉水折返 \`${antiBladderAudit.maxFountainDoorBounces}\``,
      `- **赛前已封锁全局无畏英雄（${gameBroadcastPack.fearlessLockedBeforeGame.length} 名）**：\`${gameBroadcastPack.fearlessLockedBeforeGame.join(', ') || '无'}\``,
      ``,
      `---`,
      `## 一、 选边与先后手博弈`,
      `- **${preDraftSelection.winnerDecision.squad} 主教练（\`${preDraftSelection.winnerDecision.coachModel}\`）优先决策**：\`${preDraftSelection.winnerDecision.choiceType}\` → \`${preDraftSelection.winnerDecision.mapSide ?? preDraftSelection.winnerDecision.draftOrder}\` — 「${preDraftSelection.winnerDecision.rationale}」`,
      `- **${preDraftSelection.loserDecision.squad} 主教练（\`${preDraftSelection.loserDecision.coachModel}\`）反手决策**：\`${preDraftSelection.loserDecision.choiceType}\` → \`${preDraftSelection.loserDecision.mapSide ?? preDraftSelection.loserDecision.draftOrder}\` — 「${preDraftSelection.loserDecision.rationale}」`,
      ``,
      `---`,
      `## 二、 赛前十席 BP 请愿与双主教练建队蓝图`,
    ];
    for (const side of ['blue', 'red'] as const) {
      gMd.push(`\n### ${squadNames[side]}（${side === 'blue' ? '蓝方' : '红方'}）`);
      for (const w of voiceRoomLog.wishlists[side] ?? []) {
        const ts = trainingSeats[w.seatId];
        gMd.push(`- **${w.seatId}/${ts} (${w.role})** [${w.resourceDemand}] 想拿=\`${w.wantPicks.join('/')}\` 想Ban=\`${w.wantBans.join('/')}\` 摇摆=\`${w.flexOffers.join('/') || '无'}\`：「${w.pitch}」`);
      }
      const bp = voiceRoomLog.blueprints?.[side];
      if (bp) {
        gMd.push(`- 🧭 **主教练蓝图（\`${bp.coachModel}\`）**：主轴=\`${bp.coreAxis}\` | 强侧=\`${bp.strongSide}\` | 前排=\`${bp.frontlineProviderSeats.join('/')}\` | 康特位=\`${bp.counterPickSeat}\` | 前三手：「${bp.earlyPicksPlan}」 | 理由：「${bp.rationale}」`);
      }
    }
    gMd.push(`\n---\n## 三、 20 步全局无畏 BP 实录`);
    for (const t of voiceRoomLog.turns) {
      gMd.push(`\n### 第 ${t.step} 手 · R${t.round} · ${squadNames[t.side]} ${t.action.toUpperCase()} → **\`${t.championId}\`**${t.isFlex ? ` (摇摆:${t.intendedRoles.join('/')})` : ''}`);
      for (const p of t.pitches) gMd.push(`- 🎙️ **${p.seatId}/${trainingSeats[p.seatId]}** [${p.stance}${p.championId ? `→${p.championId}` : ''}]: ${p.reason}`);
      for (const c of t.clashes) gMd.push(`- 🔥 **${c.seatId}/${trainingSeats[c.seatId]} 回应 ${c.replyToSeats.join(',')}** [${c.stance}]: ${c.message}`);
      if (t.addressedDisagreement) gMd.push(`- ⚖️ **教练裁决**: ${t.addressedDisagreement}`);
      gMd.push(`- 📋 **教练拍板 (${t.coachModel})**: ${t.coachCall}`);
    }
    gMd.push(`\n---\n## 四、 最终战术板与十人完整结算表`);
    for (const side of ['blue', 'red'] as const) {
      const pb = playbooks[side];
      gMd.push(`- **${squadNames[side]} 战术板**：一级团=\`${pb.level1Plan}\` | 打野开局=\`${pb.jungleOpeningPlan}\` | 强侧=\`${pb.strongSide}\` | 弱侧=\`${pb.weakSide}\` | 团战=\`${pb.teamfightStyle}\` | 收官=\`${pb.closingPosture}\` | 集火=\`${pb.priorityTargets.join('→')}\``);
    }
    gMd.push(``, `| 训练席 | 物理席 | 阵营 | 模型 | 英雄 | K/D/A | CS@10 | 总刀 | 经济 | 伤害 | 视野(插眼) | 折返/故障 |`, `| :---: | :---: | :---: | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`);
    for (const r of scoreboard) {
      gMd.push(`| **${r.seatId}** | ${r.physicalSeat} | ${r.squad} | \`${r.modelId}\` | \`${r.championId}\` | \`${r.kills}/${r.deaths}/${r.assists}\` | ${r.csAt10Min ?? 'n/a'} | ${r.finalCs} | ${r.earnedGold} | ${r.damageDealt} | ${r.visionScore}(${r.wardsPlaced}) | ${r.fountainDoorBounces}/${r.faults} |`);
    }
    if (health.vodClip) {
      gMd.push(`\n---\n## 五、 关键时间轴与收官记录`);
      if (health.vodClip.goldCurve5m?.length) gMd.push(`- **5 分钟经济曲线 (${blueSquad}蓝方视角)**：${health.vodClip.goldCurve5m.join(' | ')}`);
      if (health.vodClip.closingTimeline?.length) gMd.push(`- **收官时间轴**：\n  - ${health.vodClip.closingTimeline.join('\n  - ')}`);
      if (health.vodClip.macroTimeline?.length) gMd.push(`- **宏观大事件轴**：\n  - ${health.vodClip.macroTimeline.join('\n  - ')}`);
    }
    writeFileSync(join(gameDir, `bp-transcript-game-${gameNumber}.md`), gMd.join('\n') + '\n', 'utf8');

    await syncGrandFinalsMasterFiles(seriesDir, state);

    console.log(
      JSON.stringify({
        status: 'grand_finals_game_done',
        seriesId: options.seriesId,
        gameNumber,
        seed: gameSeed,
        blueSquad,
        redSquad,
        firstPickSquad: firstPickSquadLabel,
        winnerSquad: winnerSquadLabel,
        winnerMapSide: res.report.winner,
        squadScore: state.squadScore,
        clinched: state.squadScore.usa >= 3 || state.squadScore.chn >= 3,
        durationMin,
        kills: { usa: usaKills, chn: chnKills },
        officialMvp,
        antiBladderAudit,
        bpFallbacks: voiceRoomLog.summary.fallbackTurns,
        bpCostUsd: totalBpCost,
        fearlessTotalLocked: state.fearlessHistory.length * 10,
      }),
    );
    return;
  }

  if (options.action === 'intermission') {
    const afterGame = options.afterGame ?? Math.max(0, ...state.completedGames);
    if (!state.completedGames.includes(afterGame)) {
      throw new Error(`Game ${afterGame} has not completed yet`);
    }
    if (state.squadScore.usa >= 3 || state.squadScore.chn >= 3) {
      throw new Error(`Series is already clinched (USA ${state.squadScore.usa}:${state.squadScore.chn} CHN); run --action finalize instead`);
    }

    const gameDir = join(seriesDir, 'games', `game-${afterGame}`);
    const interDir = join(seriesDir, 'intermissions', `after-game-${afterGame}`);
    mkdirSync(join(interDir, 'seats'), { recursive: true });
    mkdirSync(join(interDir, 'diffs'), { recursive: true });

    const curWsRoot = join(seriesDir, 'workspaces', `game-${afterGame}`);
    const curFiles = bySeat((seat) => loadJsWorkspaceFromDir(join(curWsRoot, seat)));
    const gameRecord = await readJson<Bo5GameRecord>(join(gameDir, 'game-record.json'));
    const lastTelemetry = await readJson<MatchScrimTelemetry>(join(gameDir, 'telemetry.json'));
    const lastDiag = await readJson<MatchDiagnostics>(join(gameDir, 'diagnostics.json'));
    const evidence = await readJson<MatchReviewEvidence>(join(gameDir, 'review-evidence.json'));
    const ordersMeta = await readJson<{ byPhysicalSeat: Record<SeatId, ActionWindow[]> }>(join(gameDir, 'orders-meta.json'));

    const allMatches: MatchScrimTelemetry[] = [];
    const allDiags: MatchDiagnostics[] = [];
    for (const gn of [...state.completedGames].filter((n) => n <= afterGame).sort((a, b) => a - b)) {
      const gd = join(seriesDir, 'games', `game-${gn}`);
      allMatches.push(await readJson<MatchScrimTelemetry>(join(gd, 'telemetry.json')));
      allDiags.push(await readJson<MatchDiagnostics>(join(gd, 'diagnostics.json')));
    }
    const evaluation = aggregateBatchTelemetry(allMatches);
    const fearlessLocked = [...new Set(state.fearlessHistory.flatMap((h) => [...h.picks.blue, ...h.picks.red]))];

    // Step A: 4-Round Locker-Room Tactical Review Meeting for BOTH USA & CHN
    const reviewPath = join(interDir, 'review-room.json');
    const warRoomClient = makeWarRoomClient(afterGame);
    const intermissionDraftReceipts = buildRecentStageDraftSelectionReceipts(options.seriesId);
    const reviewRoom = existsSync(reviewPath)
      ? await readJson<ReviewRoomResult>(reviewPath)
      : await (async () => {
          console.error(`[grand-finals:${options.seriesId}] Intermission after G${afterGame}: running Full 4-Round Locker-Room Review Meeting with R3 Rebuttal & Coach Self-Evolution (USA Cursor Opus 5.5 + CHN R2 DeepSeek V4.1 Flash)...`);
          for (const s of SEAT_IDS) {
            if (evidence.seatTimelines[s] && !evidence.seatTimelines[s].itemsBuilt) {
              evidence.seatTimelines[s] = { ...evidence.seatTimelines[s], itemsBuilt: lastDiag[s].itemsBuilt };
            }
          }
          const usaIsPhysBlue = squadOf(gameRecord.sides.blue) === 'USA';
          const rev = await runReviewRoom({
            mode: 'full',
            gameNumber: afterGame,
            bo5: options.sourceGen,
            client: warRoomClient,
            coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
            playerSlots: bySeat((s) => s),
            squadNames: { blue: 'USA', red: 'CHN' },
            evidence,
            workspacesBySeat: curFiles,
            previousTeamNotes: {
              ...(state.teamNotesBySquad.USA ? { blue: state.teamNotesBySquad.USA } : {}),
              ...(state.teamNotesBySquad.CHN ? { red: state.teamNotesBySquad.CHN } : {}),
            },
            previousMemories: {
              blue: state.coachMemories.USA,
              red: state.coachMemories.CHN,
            },
            previousPlaybooks: {
              blue: usaIsPhysBlue ? gameRecord.playbooks.blue : gameRecord.playbooks.red,
              red: usaIsPhysBlue ? gameRecord.playbooks.red : gameRecord.playbooks.blue,
            },
            fearlessLocked,
            sides: ['blue', 'red'],
            seriesContextSummary: intermissionDraftReceipts,
          });
          await jsonFile(reviewPath, rev);
          return rev;
        })();

    if (reviewRoom.blue) {
      state.teamNotesBySquad.USA = reviewRoom.blue.r4Resolution.teamNotesMd;
      state.latestIntermissionBySquad.USA = reviewRoom.blue.r4Resolution.intermissionPlan;
      state.coachMemories.USA = reviewRoom.blue.r4Resolution.nextMemory;
      writeFileSync(join(interDir, 'usa-team-notes.md'), reviewRoom.blue.r4Resolution.teamNotesMd + '\n', 'utf8');
      if (state.coachMemories.USA.coachStrategyMd) {
        writeFileSync(join(interDir, 'usa-coach-strategy.md'), state.coachMemories.USA.coachStrategyMd.trim() + '\n', 'utf8');
      }
    }
    if (reviewRoom.red) {
      state.teamNotesBySquad.CHN = reviewRoom.red.r4Resolution.teamNotesMd;
      state.latestIntermissionBySquad.CHN = reviewRoom.red.r4Resolution.intermissionPlan;
      state.coachMemories.CHN = reviewRoom.red.r4Resolution.nextMemory;
      writeFileSync(join(interDir, 'chn-team-notes.md'), reviewRoom.red.r4Resolution.teamNotesMd + '\n', 'utf8');
      if (state.coachMemories.CHN.coachStrategyMd) {
        writeFileSync(join(interDir, 'chn-coach-strategy.md'), state.coachMemories.CHN.coachStrategyMd.trim() + '\n', 'utf8');
      }
    }
    await jsonFile(COACH_MEMORY_PATH, {
      blue: state.coachMemories.USA,
      red: state.coachMemories.CHN,
    });

    // Write full readable Locker-Room Chinese Video Script
    const lrMd: string[] = [
      `# ${options.seriesId} · G${afterGame}→G${afterGame + 1} 赛间更衣室四轮战术复盘实录`,
      ``,
      `- **当前总比分**：**USA ${state.squadScore.usa} : ${state.squadScore.chn} CHN**（刚结束 G${afterGame}：${gameRecord.winningSquad === 'blue' ? 'USA' : 'CHN'} 胜，\`${gameRecord.durationMin}m\`）`,
      `- **已进入全局无畏禁用池（${fearlessLocked.length} 名）**：\`${fearlessLocked.join(', ')}\``,
    ];
    for (const side of ['blue', 'red'] as const) {
      const tr = reviewRoom[side];
      if (!tr) continue;
      lrMd.push(
        `\n---\n## ${tr.squadName} 闭门更衣室（主教练：\`${tr.r4Resolution.model}\`）`,
        `- **回放客观事实审计**：${tr.accountabilityAudit.summary}`,
        `\n### Round 1 · 五席队员自我复盘与诉求`,
      );
      for (const s1 of tr.r1Statements) {
        lrMd.push(
          `- **${s1.seatId} (${s1.role} · \`${s1.championId}\` · \`${s1.model}\`)**：自我检讨：「${s1.selfCritique}」｜代码疑点：「${s1.suspectedCodeIssue}」｜对队友诉求：「${s1.teammateRequest}」${s1.coachFeedback ? `｜对教练BP/战术板反馈：「${s1.coachFeedback}」` : ''}`,
        );
      }
      lrMd.push(`\n### Round 2 · 主教练自我复盘与点名质询（\`${tr.r2Challenge.model}\`）`);
      if (tr.r2Challenge.coachSelfCritique) {
        lrMd.push(`- **主教练选边/BP/战术板自我复盘**：${tr.r2Challenge.coachSelfCritique}`);
      }
      lrMd.push(`- **主教练定调**：${tr.r2Challenge.coachCall}`);
      for (const c of tr.r2Challenge.contradictions) {
        lrMd.push(`- **抓包矛盾 [${c.seats.join(', ')}]** — 说法A：「${c.claimA}」 vs 说法B：「${c.claimB}」 → **录像铁证**：「${c.replayFact}」`);
      }
      for (const [seat, q] of Object.entries(tr.r2Challenge.targetedQuestions)) {
        if (q) lrMd.push(`- **点名追问 ${seat}**：${q}`);
      }
      lrMd.push(`\n### Round 3 · 队员回应与博弈`);
      for (const r3 of tr.r3Responses) {
        lrMd.push(`- **${r3.seatId} (${r3.role}) [${r3.stance}]**：${r3.response}`);
      }
      const ip = tr.r4Resolution.intermissionPlan;
      lrMd.push(
        `\n### Round 4 · 主教练最终决议与下局针对部署（\`${tr.r4Resolution.model}\`）`,
        `- **上局核心症结**：${ip.lastGameRootCause ?? ''}`,
        `- **全局无畏池预警与变阵**：${ip.fearlessPoolAlert ?? ''}`,
        `- **我方短板护短方案**：${ip.protectOwnWeakness ?? ''}`,
        `- **针对敌方策略（Ban 调整: \`${(ip.banAdjustments ?? []).join('/')}\`）**：${ip.exploitEnemyWeakness ?? ''}`,
        `- **更衣室总动员令**：${ip.lockerRoomCall ?? ''}`,
        `- **全队达成公约**：\n  - ${(tr.r4Resolution.agreements ?? []).join('\n  - ')}`,
        ...(tr.r4Resolution.nextMemory.coachSelfCritique
          ? [`- **主教练本轮策略迭代结语**：${tr.r4Resolution.nextMemory.coachSelfCritique}`]
          : []),
      );
    }
    writeFileSync(join(interDir, 'locker-room-transcript.md'), lrMd.join('\n') + '\n', 'utf8');

    // Step B: 10-Seat Inter-Game Quick Code Hotfix Iteration (<= 2 code files, <= 120 changed lines + Gate 1/2/3)
    const seatInputs = bySeat<EvolutionInput>((seatId) => {
      const canonicalSide = sideOf(seatId);
      const teamRev = reviewRoom[canonicalSide];
      const authoritativeNotes =
        (canonicalSide === 'blue' ? state.teamNotesBySquad.USA : state.teamNotesBySquad.CHN) ??
        curFiles[seatId]['team_notes.md'];
      const withUpdatedTeamNotes: WorkspaceFiles =
        authoritativeNotes !== undefined
          ? { ...curFiles[seatId], 'team_notes.md': authoritativeNotes }
          : curFiles[seatId];
      const physSeat = lastDiag[seatId].physicalSeat;
      const anomalyWindows = (ordersMeta.byPhysicalSeat?.[physSeat] ?? []).slice(0, 3);
      const xray = anomalyWindows.length ? buildSeatControlXRay({ files: withUpdatedTeamNotes, windows: anomalyWindows }) : '';
      const sh = gameRecord.health.seats[seatId];
      const sd = lastDiag[seatId];
      const quickTelemetryNote = [
        `[G${afterGame} 客观对局面板（赛间受控热修上限 <= ${DEFAULT_QUICK_HOTFIX_BUDGET.maxCodeFiles} 文件 / <= ${DEFAULT_QUICK_HOTFIX_BUDGET.maxChangedLines} 行；若现有逻辑稳定也可 0 代码改动）]`,
        `- 你在 G${afterGame} 操刀 ${sd.championId}（${sd.won ? '获胜' : '失利'}）：KDA=${sd.kills}/${sd.deaths}/${sd.assists} | CS@10=${sd.csAt10Min ?? 'n/a'}(对位${sd.opponentCsAt10Min ?? 'n/a'}) | 总刀=${sd.finalCs} | 伤害=${lastTelemetry.seats[physSeat].damageDealt} | 视野分=${lastTelemetry.seats[physSeat].visionScore}(实插眼=${sh.wardsPlaced ?? 0}) | 前14分回城=${sh.recallsBefore14m} | 泉水折返=${sh.fountainDoorBounces ?? 0} | 运行时故障=${lastTelemetry.seats[physSeat].faults.length}`,
        `- 已进入全局无畏禁用池（后续局不可再选）：[${fearlessLocked.join(', ')}]`,
      ].join('\n');
      const coachDebrief = [formatReviewForSeat(teamRev, seatId), quickTelemetryNote, xray]
        .filter(Boolean)
        .join('\n\n');
      return {
        seatId,
        generation: options.sourceGen,
        files: withUpdatedTeamNotes,
        catalog,
        telemetry: evaluation.seats[seatId],
        faults: lastTelemetry.seats[physSeat].faults.slice(0, 4),
        matches: allDiags.map((d) => d[seatId]),
        unreachableFiles: workspaceDiagnostics(withUpdatedTeamNotes).unreachableFiles,
        topChampions: topChampions([evaluation.seats[seatId].heroProficiency]).map((hero) => ({
          ...hero,
          kit: CATALOG_BY_SLUG.get(hero.championId)?.kit,
        })),
        lastMatch: lastTelemetry,
        lastMatchDiagnostics: lastDiag,
        coachDebrief,
        evolutionMode: 'quick',
        hotfixBudget: DEFAULT_QUICK_HOTFIX_BUDGET,
        ...(authoritativeNotes !== undefined ? { teamNotes: authoritativeNotes } : {}),
      };
    });
    await jsonFile(join(interDir, 'seat-inputs.json'), seatInputs);

    const bindings = evolutionBindingsForSeats(gatewayEndpoints(), SEAT_IDS);
    const lastCallBySeat = new Map<SeatId, ExternalApiCallRecord>();
    const extProvider = new ExternalApiEvolutionProvider({
      allowLiveApi: true,
      fetch: longTimeoutFetch,
      bindings,
      concurrency: 6,
      retries: 1,
      fastTransientRetries: 3,
      fastRetryBaseDelayMs: 3_500,
      timeoutMs: 0,
      idleTimeoutMs: 90_000,
      maxRequests: 2_000,
      maxTokens: 120_000_000,
      pruneHeroFiles: true,
      onCompletion: (call) => {
        if (SEAT_IDS.includes(call.slot as SeatId)) lastCallBySeat.set(call.slot as SeatId, call);
      },
    });
    const codexProvider = new CodexCliEvolutionProvider({
      model: B4_CODEX_MODEL,
      reasoningEffort: { evolve: 'medium', draft: 'medium', playbook: 'medium' },
      timeoutMs: 840_000,
      retries: 1,
      pruneHeroFiles: true,
    });
    const cursorCallBySeat = new Map<SeatId, CursorCliCallRecord>();
    const cursorProviders: Record<'B2' | 'B3', CursorCliEvolutionProvider> = {
      B2: new CursorCliEvolutionProvider({
        model: B2_CURSOR_MODEL,
        pruneHeroFiles: true,
        idleTimeoutMs: 180_000,
        retries: 2,
        onCompletion: (rec) => cursorCallBySeat.set('B2', rec),
      }),
      B3: new CursorCliEvolutionProvider({
        model: B3_CURSOR_MODEL,
        pruneHeroFiles: true,
        idleTimeoutMs: 180_000,
        retries: 2,
        onCompletion: (rec) => cursorCallBySeat.set('B3', rec),
      }),
    };
    const defaultSeatChannel = (s: SeatId): FourChannel =>
      s === 'B4' ? 'codex_subagent' : s === 'B2' || s === 'B3' ? 'cursor_cli' : classifyGatewayChannel(bindings[s]!.baseUrl);

    const evoCallLogPath = join(seriesDir, 'evolution-calls.jsonl');
    const peerFilesBySeat = bySeat((s) => seatInputs[s].files);
    const probeSeedBase = gameSeedFor(state.baseSeed + 55_000, afterGame * 31 + 1, true);

    // Gate 2.5: Neutral Automated CI Behavioral Regression Benchmark (10m = 12,000 ticks, dragon_soul_first objective staging active)
    interface CiSeatBehaviorMetrics {
      seatId: SeatId;
      championId: string;
      faults: number;
      csAt10Min: number;
      damageDealt: number;
      fountainDoorBounces: number;
      fountainRingStalls15s: number;
      maxReversalScore: number;
      reversalSample: string;
      severeStationaryDamage?: {
        from: number;
        to: number;
        hpLost: number;
        sample: string[];
      };
    }
    const ciNextGameNum = Math.min(5, state.fearlessHistory.length + 1);
    const ciBenchSeed = probeSeedBase + 77;
    const ciAdaptiveCoach = new Bo5AdaptiveCoach({
      catalog,
      history: emptyHistoryState(),
      seatSpecialists: bySeat((s) => workspaceDiagnostics(peerFilesBySeat[s]).specialistChampions),
    });
    const ciStubCoaches = { blue: ciAdaptiveCoach, red: ciAdaptiveCoach };
    const ciDrafted = await draftGame(
      catalog,
      ciStubCoaches,
      { gameNumber: ciNextGameNum, seed: ciBenchSeed, reports: [] },
      state.fearlessHistory,
      true,
    );
    const ciPlaybooks: Record<Side, CoachPlaybook> = {
      blue: { ...ciDrafted.playbooks.blue, objectiveFocus: 'dragon_soul_first' },
      red: { ...ciDrafted.playbooks.red, objectiveFocus: 'dragon_soul_first' },
    };
    let ciActiveWorkers = 0;
    const ciWaitQueue: Array<() => void> = [];
    const withCiWorkerSlot = async <T>(fn: () => Promise<T>): Promise<T> => {
      if (ciActiveWorkers >= 3) {
        await new Promise<void>((resolve) => ciWaitQueue.push(resolve));
      }
      ciActiveWorkers++;
      try {
        return await fn();
      } finally {
        ciActiveWorkers--;
        const next = ciWaitQueue.shift();
        if (next) next();
      }
    };
    const runCiBehaviorProbe = async (label: string, probeFiles: Record<SeatId, WorkspaceFiles>): Promise<Record<SeatId, CiSeatBehaviorMetrics>> =>
      withCiWorkerSlot(async () => {
        const probeRes = await runWorkerScrim({
          matchId: `${options.seriesId}-ci-g${afterGame}-${label}`,
          seriesId: options.seriesId,
          retainReplay: true,
          retainOrders: true,
          campaignId: CAMPAIGN_ID,
          generation: options.sourceGen,
          gameNumber: ciNextGameNum,
          seed: ciBenchSeed,
          maxTicks: 12_000,
          catalog,
          draft: ciDrafted.draft,
          playbooks: ciPlaybooks,
          seatMeta: bySeat((s) => ({ trainingSeat: s, version: workspaceVersion(probeFiles[s], 'v' + options.sourceGen) })),
          participants: ENGINE_PARTICIPANTS,
          files: probeFiles,
        });
        if (!probeRes.replay || !probeRes.orders) {
          throw new Error(`CI behavioral probe missing replay/orders for ${label}`);
        }
        const probeHealth = extractReplayHealthMetrics(
          probeRes.replay.manifest,
          probeRes.replay.frameData,
          probeRes.report,
          probeRes.diagnostics,
        );
        return bySeat<CiSeatBehaviorMetrics>((s) => {
          const d = probeRes.diagnostics[s];
          const phys = d.physicalSeat;
          const t = probeRes.report.seats[phys];
          const sh = probeHealth.seats[s];
          const windows = probeRes.orders!.byPhysicalSeat[phys] ?? [];
          let maxReversalScore = 0;
          let reversalSample = '';
          let severeStationaryDamage: CiSeatBehaviorMetrics['severeStationaryDamage'];
          for (const w of windows) {
            if (w.kind === 'reversal' && w.displacement < 250) {
              const score = Math.max(w.turns, w.switches);
              if (score > maxReversalScore) {
                maxReversalScore = score;
                reversalSample = w.sample.slice(0, 3).join(' | ');
              }
            } else if (
              w.kind === 'stationary_damage' &&
              w.to - w.from >= 140 &&
              w.hpLost >= 120 &&
              w.casts === 0 &&
              w.displacement <= 15
            ) {
              if (!severeStationaryDamage || w.hpLost > severeStationaryDamage.hpLost) {
                severeStationaryDamage = {
                  from: w.from,
                  to: w.to,
                  hpLost: w.hpLost,
                  sample: w.sample.slice(0, 3),
                };
              }
            }
          }
          return {
            seatId: s,
            championId: d.championId,
            faults: t.faults.length,
            csAt10Min: d.csAt10Min ?? d.finalCs,
            damageDealt: t.damageDealt,
            fountainDoorBounces: sh.fountainDoorBounces,
            fountainRingStalls15s: sh.fountainRingStalls15s,
            maxReversalScore,
            reversalSample,
            ...(severeStationaryDamage ? { severeStationaryDamage } : {}),
          };
        });
      });

    console.error(`[grand-finals:${options.seriesId}] Intermission after G${afterGame}: capturing 10m CI Behavioral Baseline across 10 seats (seed=${ciBenchSeed})...`);
    const ciBaselineBySeat = await runCiBehaviorProbe('baseline', peerFilesBySeat);
    const ciAuditLog: Array<{
      seatId: SeatId;
      attempt: number;
      passed: boolean;
      reasons: string[];
      baseline: CiSeatBehaviorMetrics;
      candidate: CiSeatBehaviorMetrics;
    }> = [];

    const evaluateCiSeatRegression = (
      seatId: SeatId,
      base: CiSeatBehaviorMetrics,
      cand: CiSeatBehaviorMetrics,
    ): { ok: true } | { ok: false; reasons: string[] } => {
      const reasons: string[] = [];
      if (cand.faults > 0) {
        reasons.push(`runtime faults=${cand.faults} > 0`);
      }
      if (cand.fountainDoorBounces >= 15 && cand.fountainDoorBounces > base.fountainDoorBounces + 6) {
        reasons.push(`fountainDoorBounces=${cand.fountainDoorBounces} (baseline=${base.fountainDoorBounces})`);
      }
      if (cand.fountainRingStalls15s > base.fountainRingStalls15s) {
        reasons.push(`fountainRingStalls15s=${cand.fountainRingStalls15s} > baseline=${base.fountainRingStalls15s}`);
      }
      if (base.damageDealt >= 1_500 && cand.damageDealt < Math.max(600, Math.floor(base.damageDealt * 0.52))) {
        reasons.push(
          `10m hero damageDealt collapsed from ${base.damageDealt} to ${cand.damageDealt} (>48% drop on ${cand.championId}; check if new guard/return muted combat attacks or casts)`,
        );
      }
      if (roleOf(seatId) !== 'support' && base.csAt10Min >= 32 && cand.csAt10Min < Math.max(20, Math.floor(base.csAt10Min * 0.58))) {
        reasons.push(
          `10m CS collapsed from ${base.csAt10Min} to ${cand.csAt10Min} (>42% drop on ${cand.championId}; check if new rally/hold condition abandoned laning or jungle clear)`,
        );
      }
      if (cand.maxReversalScore >= 55 && cand.maxReversalScore >= base.maxReversalScore + 25) {
        reasons.push(
          `6s high-frequency thrashing/oscillation turns_or_switches=${cand.maxReversalScore} within <250 units (baseline=${base.maxReversalScore}; sample=${cand.reversalSample})`,
        );
      }
      if (
        cand.severeStationaryDamage &&
        (!base.severeStationaryDamage || cand.severeStationaryDamage.hpLost > base.severeStationaryDamage.hpLost + 120)
      ) {
        const sw = cand.severeStationaryDamage;
        reasons.push(
          `stationary punching-bag freeze at ticks ${sw.from}..${sw.to} (${((sw.to - sw.from) / TICK_RATE_HZ).toFixed(1)}s motionless taking ${sw.hpLost} HP damage with 0 casts/attacks; sample=${sw.sample.join(' | ')})`,
        );
      }
      return reasons.length === 0 ? { ok: true } : { ok: false, reasons };
    };

    console.error(`[grand-finals:${options.seriesId}] Intermission after G${afterGame}: running 10-seat Quick Code Hotfix Iteration (<=2 files / <=120 lines + Gates 1/2/2.5-CI)...`);
    const evolveIntermissionSeat = async (seatId: SeatId) => {
      const seatOutPath = join(interDir, 'seats', `seat-${seatId}.json`);
      if (existsSync(seatOutPath)) {
        return readJson<{
          seatId: SeatId;
          channel: FourChannel;
          model: string;
          ok: boolean;
          rolledBack: boolean;
          repaired: boolean;
          changedCodeFiles: number;
          changedCodeLines: number;
          codePaths: string[];
          expression: Expression;
          summary: string;
          costUsd: number;
          latencyMs: number;
          files: WorkspaceFiles;
          error?: string;
        }>(seatOutPath);
      }
      const baseInput = seatInputs[seatId];
      let failedSource: WorkspaceFiles | undefined;
      let repairFeedback: string | undefined;
      let lastErrMsg = 'unknown error';

      for (let attempt = 0; attempt <= 1; attempt++) {
        const startedAt = Date.now();
        let channel: FourChannel = defaultSeatChannel(seatId);
        let modelUsed = PARTICIPANTS[seatId].modelId;
        let usedFallback = false;
        lastCallBySeat.delete(seatId);
        cursorCallBySeat.delete(seatId);
        const input: EvolutionInput = repairFeedback
          ? {
              ...baseInput,
              files: failedSource ?? baseInput.files,
              repairFeedback,
            }
          : baseInput;
        try {
          let revision: Revision;
          if (seatId === 'B2' || seatId === 'B3') {
            const cModel = seatId === 'B2' ? B2_CURSOR_MODEL : B3_CURSOR_MODEL;
            const cBackup = seatId === 'B2' ? B2_CURSOR_BACKUP_MODEL : B3_CURSOR_BACKUP_MODEL;
            try {
              revision = await cursorProviders[seatId].evolveSeat(input);
              channel = 'cursor_cli';
              modelUsed = `cursor/${cModel}`;
            } catch (cErr) {
              if (cErr instanceof PatchSearchError || cErr instanceof WorkspaceFormatError || cErr instanceof WorkspaceQuotaError)
                throw cErr;
              const backupProv = new CursorCliEvolutionProvider({
                model: cBackup,
                pruneHeroFiles: true,
                idleTimeoutMs: 180_000,
                retries: 1,
                onCompletion: (rec) => cursorCallBySeat.set(seatId, rec),
              });
              revision = await backupProv.evolveSeat(input);
              channel = 'cursor_cli';
              modelUsed = `cursor/${cBackup}`;
              usedFallback = true;
            }
          } else if (seatId === 'B4') {
            revision = await codexProvider.evolveSeat(input);
            channel = 'codex_subagent';
            modelUsed = `codex/${B4_CODEX_MODEL}`;
          } else {
            revision = await extProvider.evolveSeat(input);
          }

          const callMeta = lastCallBySeat.get(seatId);
          const cursorMeta = cursorCallBySeat.get(seatId);
          if (callMeta) {
            channel = classifyGatewayChannel(callMeta.baseUrl);
            modelUsed = callMeta.model;
            usedFallback = usedFallback || callMeta.usedFallback;
          } else if (cursorMeta) {
            channel = 'cursor_cli';
            modelUsed = `cursor/${cursorMeta.model}`;
          }
          const latencyMs = callMeta?.latencyMs ?? cursorMeta?.latencyMs ?? Date.now() - startedAt;
          const costUsd = callMeta?.costUsd ?? 0;

          const enforcedFiles = enforceWorkspaceNotesPolicy(baseInput.files, revision.files, baseInput.teamNotes);
          const scope = measureCodeHotfixScope(baseInput.files, enforcedFiles);
          if (
            scope.changedCodeFiles > DEFAULT_QUICK_HOTFIX_BUDGET.maxCodeFiles ||
            scope.changedCodeLines > DEFAULT_QUICK_HOTFIX_BUDGET.maxChangedLines
          ) {
            failedSource = baseInput.files;
            lastErrMsg = `Inter-game quick hotfix exceeded budget (${scope.changedCodeFiles} files / ${scope.changedCodeLines} lines > max ${DEFAULT_QUICK_HOTFIX_BUDGET.maxCodeFiles} files / ${DEFAULT_QUICK_HOTFIX_BUDGET.maxChangedLines} lines: [${scope.codePaths.join(', ')}])`;
            repairFeedback = `${lastErrMsg}. Submit a surgical hotfix touching at most ${DEFAULT_QUICK_HOTFIX_BUDGET.maxCodeFiles} JS files and ${DEFAULT_QUICK_HOTFIX_BUDGET.maxChangedLines} changed lines.`;
            console.warn(`[grand-finals:intermission] ${seatId} attempt=${attempt} over budget: ${lastErrMsg}`);
            continue;
          }

          const workspace = SeatWorkspace.fromFiles(enforcedFiles);
          const check =
            scope.changedCodeFiles === 0
              ? ({ ok: true as const, testedChampions: 0 })
              : await validateCandidateWorkspace(workspace, baseInput, seatId, {
                  peerFilesBySeat,
                  seed: probeSeedBase,
                  extraSeeds: [probeSeedBase + 13],
                });
          if (check.ok) {
            if (scope.changedCodeFiles > 0) {
              const candProbeMap = await runCiBehaviorProbe(`${seatId}-a${attempt}`, {
                ...peerFilesBySeat,
                [seatId]: workspace.files,
              });
              const baseMetrics = ciBaselineBySeat[seatId];
              const candMetrics = candProbeMap[seatId];
              const ciVerdict = evaluateCiSeatRegression(seatId, baseMetrics, candMetrics);
              ciAuditLog.push({
                seatId,
                attempt,
                passed: ciVerdict.ok,
                reasons: ciVerdict.ok ? [] : ciVerdict.reasons,
                baseline: baseMetrics,
                candidate: candMetrics,
              });
              if (!ciVerdict.ok) {
                const rejectedDiff = computeWorkspaceDiffs(baseInput.files, workspace.files)
                  .filter((d) => d.path !== 'notes.md' && d.path !== 'team_notes.md' && d.path !== 'specialists.js')
                  .map((d) => d.unifiedDiff)
                  .join('\n')
                  .slice(0, 6_000);
                failedSource = baseInput.files;
                lastErrMsg = `Automated CI Behavioral Regression Gate (Gate 2.5) rejected patch: ${ciVerdict.reasons.join('; ')}`;
                repairFeedback = `${lastErrMsg}\nStarting cleanly from pre-intermission baseline, keep your valid improvements while fixing/omitting the specific hunk in your rejected diff below that caused the CI regression (keep total changed code <= ${DEFAULT_QUICK_HOTFIX_BUDGET.maxCodeFiles} files / <= ${DEFAULT_QUICK_HOTFIX_BUDGET.maxChangedLines} lines):\n${rejectedDiff}`;
                console.warn(`[grand-finals:intermission] ${seatId} attempt=${attempt} CI Gate 2.5 rejected: ${lastErrMsg.slice(0, 220)}`);
                continue;
              }
            }
            const diffs = computeWorkspaceDiffs(baseInput.files, workspace.files);
            const diffText = diffs.map((d) => d.unifiedDiff).join('\n');
            writeFileSync(join(interDir, 'diffs', `${seatId}.diff`), diffText || '# No code changes (steady workspace)\n', 'utf8');
            const outRow = {
              seatId,
              channel,
              model: modelUsed,
              ok: true,
              rolledBack: false,
              repaired: attempt > 0,
              usedFallback,
              changedCodeFiles: scope.changedCodeFiles,
              changedCodeLines: scope.changedCodeLines,
              codePaths: scope.codePaths,
              expression: revision.expression,
              summary: revision.summary,
              costUsd,
              latencyMs,
              files: workspace.files,
            };
            await jsonFile(seatOutPath, outRow);
            appendFileSync(
              evoCallLogPath,
              JSON.stringify({
                ts: new Date().toISOString(),
                afterGame,
                seatId,
                channel,
                model: modelUsed,
                attempt,
                ok: true,
                changedCodeFiles: scope.changedCodeFiles,
                changedCodeLines: scope.changedCodeLines,
                codePaths: scope.codePaths,
                costUsd,
                latencyMs,
              }) + '\n',
              'utf8',
            );
            console.error(
              `[grand-finals:intermission] ${seatId} [${channel}] (${modelUsed}) OK files=${scope.changedCodeFiles} lines=${scope.changedCodeLines} [${scope.codePaths.join(',')}] cost=$${costUsd.toFixed(4)}`,
            );
            return outRow;
          }
          failedSource = workspace.files;
          lastErrMsg = `Gate validation failed at tick ${check.tick} (${check.kind}): ${check.error}`;
          repairFeedback = `${lastErrMsg}\nFix the fault above while keeping total changed code within <= ${DEFAULT_QUICK_HOTFIX_BUDGET.maxCodeFiles} files and <= ${DEFAULT_QUICK_HOTFIX_BUDGET.maxChangedLines} lines from pre-intermission baseline.`;
          console.warn(`[grand-finals:intermission] ${seatId} attempt=${attempt} gate failed: ${lastErrMsg.slice(0, 160)}`);
        } catch (err) {
          lastErrMsg = err instanceof Error ? err.message : String(err);
          repairFeedback = `Submission rejected: ${lastErrMsg}`;
          console.warn(`[grand-finals:intermission] ${seatId} attempt=${attempt} error: ${lastErrMsg.slice(0, 160)}`);
        }
      }

      writeFileSync(
        join(interDir, 'diffs', `${seatId}.diff`),
        `# Rolled back to G${afterGame} stable code (${lastErrMsg.replace(/\n/g, ' ').slice(0, 180)})\n`,
        'utf8',
      );
      const rbRow = {
        seatId,
        channel: defaultSeatChannel(seatId),
        model: PARTICIPANTS[seatId].modelId,
        ok: false,
        rolledBack: true,
        repaired: false,
        usedFallback: false,
        changedCodeFiles: 0,
        changedCodeLines: 0,
        codePaths: [] as string[],
        expression: 'think' as Expression,
        summary: `赛间热修未过门禁，保持 G${afterGame} 稳定代码（已同步最新 team_notes.md）：${lastErrMsg.slice(0, 120)}`,
        costUsd: 0,
        latencyMs: 0,
        files: baseInput.files,
        error: lastErrMsg.slice(0, 240),
      };
      await jsonFile(seatOutPath, rbRow);
      return rbRow;
    };

    const seatResults = await Promise.all(SEAT_IDS.map(evolveIntermissionSeat));
    await jsonFile(join(interDir, 'ci-behavior-gate.json'), {
      seriesId: options.seriesId,
      afterGame,
      nextGame: afterGame + 1,
      benchSeed: ciBenchSeed,
      baselineBySeat: ciBaselineBySeat,
      evaluations: ciAuditLog,
    });
    const nextWsRoot = join(seriesDir, 'workspaces', `game-${afterGame + 1}`);
    for (const row of seatResults) {
      await writeWorkspaceToDir(join(nextWsRoot, row.seatId), row.files);
    }

    const summaryRows = seatResults.map((r) => ({
      seatId: r.seatId,
      channel: r.channel,
      model: r.model,
      ok: r.ok,
      rolledBack: r.rolledBack,
      repaired: r.repaired,
      usedFallback: r.usedFallback,
      changedCodeFiles: r.changedCodeFiles,
      changedCodeLines: r.changedCodeLines,
      codePaths: r.codePaths,
      expression: r.expression,
      summary: r.summary,
      costUsd: r.costUsd,
      latencyMs: r.latencyMs,
      ...(r.error !== undefined ? { error: r.error } : {}),
    }));
    await jsonFile(join(interDir, 'code-evolution-summary.json'), {
      seriesId: options.seriesId,
      afterGame,
      nextGame: afterGame + 1,
      seats: summaryRows,
    });

    const ccMd: string[] = [
      `# ${options.seriesId} · G${afterGame}→G${afterGame + 1} 赛间十席代码热迭代实录`,
      ``,
      `| 席位 | 阵营 | 模型与通道 | 状态 | 改动文件数 / 行数 | 修改路径 | 选手自述摘要 |`,
      `| :---: | :---: | :--- | :---: | :---: | :--- | :--- |`,
    ];
    for (const r of summaryRows) {
      ccMd.push(
        `| **${r.seatId}** | ${sideOf(r.seatId) === 'blue' ? 'USA' : 'CHN'} | \`${r.model}\` (\`${r.channel}\`) | ${r.rolledBack ? '⚠️ 保稳沿用' : r.changedCodeFiles === 0 ? '✅ 零改动保稳' : '🔧 热修上场'} | \`${r.changedCodeFiles} 文件 / ${r.changedCodeLines} 行\` | \`${r.codePaths.join(', ') || '-'}\` | ${r.summary.replace(/\|/g, '｜')} |`,
      );
    }
    for (const r of summaryRows) {
      if (r.changedCodeFiles > 0 && !r.rolledBack) {
        const dText = readFileSync(join(interDir, 'diffs', `${r.seatId}.diff`), 'utf8');
        ccMd.push(`\n---\n## ${r.seatId} (\`${r.model}\`) 代码热补丁 Diff\n\n\`\`\`diff\n${dText.trim()}\n\`\`\``);
      }
    }
    writeFileSync(join(interDir, 'code-changes-transcript.md'), ccMd.join('\n') + '\n', 'utf8');

    if (!state.intermissionsCompleted.includes(afterGame)) state.intermissionsCompleted.push(afterGame);
    state.intermissionsCompleted.sort((a, b) => a - b);
    state.updatedAt = new Date().toISOString();
    await jsonFile(statePath, state);
    await syncGrandFinalsMasterFiles(seriesDir, state);

    console.log(
      JSON.stringify({
        status: 'grand_finals_intermission_done',
        seriesId: options.seriesId,
        afterGame,
        nextGame: afterGame + 1,
        reviewRoomModels: {
          usaCoach: reviewRoom.blue?.r4Resolution.model,
          chnCoach: reviewRoom.red?.r4Resolution.model,
        },
        codeHotfixesApplied: summaryRows.filter((r) => !r.rolledBack && r.changedCodeFiles > 0).length,
        steadyZeroDiff: summaryRows.filter((r) => !r.rolledBack && r.changedCodeFiles === 0).length,
        rolledBackToStable: summaryRows.filter((r) => r.rolledBack).length,
        seats: summaryRows.map((r) => ({
          seatId: r.seatId,
          model: r.model,
          rolledBack: r.rolledBack,
          changedCodeFiles: r.changedCodeFiles,
          changedCodeLines: r.changedCodeLines,
          codePaths: r.codePaths,
        })),
      }),
    );
    return;
  }

  if (options.action === 'repair-class2') {
    const gameNumber = options.gameNumber ?? Math.max(1, ...state.completedGames);
    const seatId = options.seatId;
    if (!seatId || !SEAT_IDS.includes(seatId)) {
      throw new RangeError(`Missing or invalid --seat "${String(seatId)}" for --action repair-class2`);
    }
    const wsRoot = join(seriesDir, 'workspaces', `game-${gameNumber}`);
    const gameDir = join(seriesDir, 'games', `game-${gameNumber}`);
    if (!existsSync(join(wsRoot, seatId)) || !existsSync(join(gameDir, 'telemetry.json'))) {
      throw new Error(`Missing workspace or telemetry for Game ${gameNumber} seat ${seatId}`);
    }
    const curFiles = bySeat((s) => loadJsWorkspaceFromDir(join(wsRoot, s)));
    const lastTelemetry = await readJson<MatchScrimTelemetry>(join(gameDir, 'telemetry.json'));
    const lastDiag = await readJson<MatchDiagnostics>(join(gameDir, 'diagnostics.json'));
    const gameRecord = await readJson<Bo5GameRecord>(join(gameDir, 'game-record.json'));
    const ordersMeta = await readJson<{ byPhysicalSeat: Record<SeatId, ActionWindow[]> }>(join(gameDir, 'orders-meta.json'));
    const evaluation = aggregateBatchTelemetry([lastTelemetry]);

    const repairStamp = new Date().toISOString().replace(/[:.]/g, '-');
    const repairDir = join(seriesDir, 'archived-reruns', 'class2-repairs', `game-${gameNumber}-${seatId}-${repairStamp}`);
    mkdirSync(repairDir, { recursive: true });
    await writeWorkspaceToDir(join(repairDir, 'workspace-before'), curFiles[seatId]);

    const extraEvidence = options.evidenceFile ? readFileSync(options.evidenceFile, 'utf8') : '';
    if (extraEvidence) {
      writeFileSync(join(repairDir, 'forensic-evidence.md'), extraEvidence, 'utf8');
    }
    const physSeat = lastDiag[seatId].physicalSeat;
    const anomalyWindows = (ordersMeta.byPhysicalSeat?.[physSeat] ?? []).slice(0, 4);
    const xray = anomalyWindows.length ? buildSeatControlXRay({ files: curFiles[seatId], windows: anomalyWindows }) : '';
    const sh = gameRecord.health.seats[seatId];
    const sd = lastDiag[seatId];
    const class2Budget = { maxCodeFiles: 3, maxChangedLines: 140 };

    const coachDebrief = [
      `[第二类参赛模型严重行为异常 · 独立紧急自修复指令（仅修改你自己的工作区，严格控制在 <= ${class2Budget.maxCodeFiles} 个 JS 文件 / <= ${class2Budget.maxChangedLines} 行改动以内；严禁针对特定对手英雄硬编码一次性特判，必须从通用控制流机制根治异常！）]`,
      `- 异常对局：${gameRecord.matchId}（G${gameNumber}，时长 ${gameRecord.durationMin}m） | 你操刀 ${sd.championId}：KDA=${sd.kills}/${sd.deaths}/${sd.assists} | 伤害=${lastTelemetry.seats[physSeat].damageDealt} | CS@10=${sd.csAt10Min ?? 'n/a'} | 2~10m换血占比 tradePct=${sh.laneIntentMix2to10m?.tradePct ?? 'n/a'}% (waitPct=${sh.laneIntentMix2to10m?.waitPct ?? 'n/a'}%) | 大招施放=${sh.ultCasts} | 两帧往返抽搐峰值=${sh.peakTwoTickReturns.count}@tick${sh.peakTwoTickReturns.endTick}`,
      extraEvidence,
      xray,
    ]
      .filter(Boolean)
      .join('\n\n');

    const baseInput: EvolutionInput = {
      seatId,
      generation: options.sourceGen,
      files: curFiles[seatId],
      catalog,
      telemetry: evaluation.seats[seatId],
      faults: lastTelemetry.seats[physSeat].faults.slice(0, 4),
      matches: [sd],
      unreachableFiles: workspaceDiagnostics(curFiles[seatId]).unreachableFiles,
      topChampions: topChampions([evaluation.seats[seatId].heroProficiency]).map((hero) => ({
        ...hero,
        kit: CATALOG_BY_SLUG.get(hero.championId)?.kit,
      })),
      lastMatch: lastTelemetry,
      lastMatchDiagnostics: lastDiag,
      coachDebrief,
      evolutionMode: 'quick',
      hotfixBudget: class2Budget,
      ...(curFiles[seatId]['team_notes.md'] !== undefined ? { teamNotes: curFiles[seatId]['team_notes.md'] } : {}),
    };

    const bindings = evolutionBindingsForSeats(gatewayEndpoints(), SEAT_IDS);
    const lastCallBySeat = new Map<SeatId, ExternalApiCallRecord>();
    const extProvider = new ExternalApiEvolutionProvider({
      allowLiveApi: true,
      fetch: longTimeoutFetch,
      bindings,
      concurrency: 1,
      retries: 2,
      fastTransientRetries: 3,
      fastRetryBaseDelayMs: 3_500,
      timeoutMs: 0,
      idleTimeoutMs: 90_000,
      maxRequests: 200,
      maxTokens: 20_000_000,
      pruneHeroFiles: true,
      onCompletion: (call) => {
        if (SEAT_IDS.includes(call.slot as SeatId)) lastCallBySeat.set(call.slot as SeatId, call);
      },
    });
    const codexProvider = new CodexCliEvolutionProvider({
      model: B4_CODEX_MODEL,
      reasoningEffort: { evolve: 'medium', draft: 'medium', playbook: 'medium' },
      timeoutMs: 840_000,
      retries: 1,
      pruneHeroFiles: true,
    });
    const cursorCallBySeat = new Map<SeatId, CursorCliCallRecord>();
    const cursorModel = seatId === 'B2' ? B2_CURSOR_MODEL : B3_CURSOR_MODEL;
    const cursorProvider =
      seatId === 'B2' || seatId === 'B3'
        ? new CursorCliEvolutionProvider({
            model: cursorModel,
            pruneHeroFiles: true,
            idleTimeoutMs: 180_000,
            retries: 2,
            onCompletion: (rec) => cursorCallBySeat.set(seatId, rec),
          })
        : undefined;

    const probeSeedBase = gameSeedFor(state.baseSeed + 88_000, gameNumber * 41 + 7, true);
    let failedSource: WorkspaceFiles | undefined;
    let repairFeedback: string | undefined;
    let lastErrMsg = 'unknown error';

    for (let attempt = 0; attempt <= 2; attempt++) {
      const startedAt = Date.now();
      lastCallBySeat.delete(seatId);
      cursorCallBySeat.delete(seatId);
      const input: EvolutionInput = repairFeedback
        ? { ...baseInput, files: failedSource ?? baseInput.files, repairFeedback }
        : baseInput;
      try {
        console.error(`[grand-finals:repair-class2] Invoking ${seatId} own model (${PARTICIPANTS[seatId].modelId}) attempt=${attempt + 1}...`);
        const revision =
          seatId === 'B4'
            ? await codexProvider.evolveSeat(input)
            : cursorProvider
              ? await cursorProvider.evolveSeat(input)
              : await extProvider.evolveSeat(input);
        const callMeta = lastCallBySeat.get(seatId);
        const cursorMeta = cursorCallBySeat.get(seatId);
        const modelUsed = callMeta?.model ?? (cursorMeta ? `cursor/${cursorMeta.model}` : PARTICIPANTS[seatId].modelId);
        const costUsd = callMeta?.costUsd ?? 0;
        const latencyMs = callMeta?.latencyMs ?? cursorMeta?.latencyMs ?? Date.now() - startedAt;

        const enforcedFiles = enforceWorkspaceNotesPolicy(baseInput.files, revision.files, baseInput.teamNotes);
        const scope = measureCodeHotfixScope(baseInput.files, enforcedFiles);
        if (scope.changedCodeFiles === 0) {
          failedSource = baseInput.files;
          lastErrMsg = 'Zero code files changed during mandatory Class-2 behavior repair';
          repairFeedback = 'You submitted 0 JS code changes, but a confirmed Class-2 control-flow bug exists in your workspace. Apply a minimal surgical fix to the faulty JS branch(es).';
          continue;
        }
        if (scope.changedCodeFiles > class2Budget.maxCodeFiles || scope.changedCodeLines > class2Budget.maxChangedLines) {
          failedSource = baseInput.files;
          lastErrMsg = `Exceeded Class-2 repair budget (${scope.changedCodeFiles} files / ${scope.changedCodeLines} lines > max ${class2Budget.maxCodeFiles} files / ${class2Budget.maxChangedLines} lines)`;
          repairFeedback = `${lastErrMsg}. Keep total changes within <= ${class2Budget.maxCodeFiles} JS files and <= ${class2Budget.maxChangedLines} lines.`;
          continue;
        }
        const workspace = SeatWorkspace.fromFiles(enforcedFiles);
        const check = await validateCandidateWorkspace(workspace, baseInput, seatId, {
          peerFilesBySeat: curFiles,
          seed: probeSeedBase,
          extraSeeds: [probeSeedBase + 19],
        });
        if (!check.ok) {
          failedSource = workspace.files;
          lastErrMsg = `Gate validation failed at tick ${check.tick} (${check.kind}): ${check.error}`;
          repairFeedback = `${lastErrMsg}\nFix the fault above while keeping total changed code within <= ${class2Budget.maxCodeFiles} files / <= ${class2Budget.maxChangedLines} lines.`;
          continue;
        }

        const diffs = computeWorkspaceDiffs(baseInput.files, workspace.files);
        const diffText = diffs.map((d) => d.unifiedDiff).join('\n');
        await writeWorkspaceToDir(join(repairDir, 'workspace-after'), workspace.files);
        await writeWorkspaceToDir(join(wsRoot, seatId), workspace.files);
        writeFileSync(join(repairDir, `${seatId}-class2-repair.diff`), diffText + '\n', 'utf8');
        const reportObj = {
          status: 'class2_repair_done',
          seriesId: options.seriesId,
          gameNumber,
          seatId,
          model: modelUsed,
          attempt: attempt + 1,
          changedCodeFiles: scope.changedCodeFiles,
          changedCodeLines: scope.changedCodeLines,
          codePaths: scope.codePaths,
          summary: revision.summary,
          expression: revision.expression,
          costUsd,
          latencyMs,
          repairDir,
        };
        await jsonFile(join(repairDir, `${seatId}-class2-repair.json`), reportObj);
        appendFileSync(join(seriesDir, 'evolution-calls.jsonl'), JSON.stringify({ ts: new Date().toISOString(), kind: 'repair-class2', ...reportObj }) + '\n', 'utf8');
        console.log(JSON.stringify(reportObj));
        return;
      } catch (err) {
        lastErrMsg = err instanceof Error ? err.message : String(err);
        repairFeedback = `Submission rejected: ${lastErrMsg}`;
        console.warn(`[grand-finals:repair-class2] ${seatId} attempt=${attempt + 1} error: ${lastErrMsg.slice(0, 200)}`);
      }
    }
    throw new Error(`Class-2 repair for ${seatId} on Game ${gameNumber} failed after 3 attempts: ${lastErrMsg}`);
  }

  if (options.action === 'finalize') {
    await syncGrandFinalsMasterFiles(seriesDir, state);
    const walkRel = (base: string, prefix = ''): string[] => {
      const out: string[] = [];
      for (const e of readdirSync(join(base, prefix), { withFileTypes: true })) {
        const rel = prefix ? `${prefix}/${e.name}` : e.name;
        if (e.isDirectory()) out.push(...walkRel(base, rel));
        else if (e.isFile()) out.push(rel);
      }
      return out.sort();
    };
    const allFiles = walkRel(seriesDir);
    await jsonFile(join(seriesDir, 'VIDEO_ASSETS_MANIFEST.json'), {
      seriesId: state.seriesId,
      campaignId: state.campaignId,
      generatedAt: new Date().toISOString(),
      winnerSquad: state.squadScore.usa >= 3 ? 'USA' : state.squadScore.chn >= 3 ? 'CHN' : null,
      squadScore: state.squadScore,
      broadcastUrl: `http://127.0.0.1:5173/?view=broadcast&campaign=${state.campaignId}&series=${state.seriesId}`,
      totalFilesPreserved: allFiles.length,
      files: allFiles,
    });
    console.log(
      JSON.stringify({
        status: 'grand_finals_finalized',
        seriesId: options.seriesId,
        winnerSquad: state.squadScore.usa >= 3 ? 'USA' : state.squadScore.chn >= 3 ? 'CHN' : null,
        squadScore: state.squadScore,
        totalFilesPreserved: allFiles.length,
        seriesDir,
      }),
    );
  }
}

function buildRecentStageDraftSelectionReceipts(currentSeriesId?: string): string {
  const candidateSeries = [
    `${CAMPAIGN_ID}-gen44-ci-grand-finals-bo5`,
    ...(currentSeriesId && currentSeriesId !== `${CAMPAIGN_ID}-gen44-ci-grand-finals-bo5` ? [currentSeriesId] : []),
  ];
  const rows: string[] = [];
  for (const sid of candidateSeries) {
    const sDir = join(DATA_DIR, 'series', sid);
    const stPath = join(sDir, 'state.json');
    if (!existsSync(stPath)) continue;
    try {
      const st = JSON.parse(readFileSync(stPath, 'utf8')) as GrandFinalsState;
      const gNums = [...(st.completedGames ?? [])].sort((a, b) => a - b);
      for (const gn of gNums) {
        const gDir = join(sDir, 'games', `game-${gn}`);
        const recPath = join(gDir, 'game-record.json');
        const prePath = join(gDir, 'pre-draft-selection.json');
        const packPath = join(gDir, 'game-broadcast-pack.json');
        const diagPath = join(gDir, 'diagnostics.json');
        if (!existsSync(recPath) || !existsSync(diagPath)) continue;
        const rec = JSON.parse(readFileSync(recPath, 'utf8')) as Bo5GameRecord;
        const diag = JSON.parse(readFileSync(diagPath, 'utf8')) as MatchDiagnostics;
        const pre = existsSync(prePath) ? (JSON.parse(readFileSync(prePath, 'utf8')) as PreDraftCoinTossResult) : undefined;
        const pack = existsSync(packPath)
          ? (JSON.parse(readFileSync(packPath, 'utf8')) as {
              draft?: { selections?: Array<{ step: number; side: Side; action: 'ban' | 'pick'; championId: string }> };
            })
          : undefined;
        const blueSq = pre?.blueSquad ?? squadOf(rec.sides.blue);
        const redSq = pre?.redSquad ?? squadOf(rec.sides.red);
        const winSq = squadOf(rec.winningSquad);
        const sel = pack?.draft?.selections ?? [];
        const fmtStep = (s: { step: number; side: Side; action: 'ban' | 'pick'; championId: string }) =>
          `${s.step}.${s.side === 'blue' ? blueSq : redSq}_${s.action === 'ban' ? 'B' : 'P'}:${s.championId}`;
        const p1Bans = sel.filter((s) => s.step <= 6).map(fmtStep).join(', ');
        const p1Picks = sel.filter((s) => s.step >= 7 && s.step <= 12).map(fmtStep).join(', ');
        const p2Bans = sel.filter((s) => s.step >= 13 && s.step <= 16).map(fmtStep).join(', ');
        const p2Picks = sel.filter((s) => s.step >= 17 && s.step <= 20).map(fmtStep).join(', ');
        const preChoice = pre
          ? `优先权=${pre.coinWinner}选[${pre.winnerDecision.choiceType === 'side' ? `side:${pre.winnerDecision.mapSide}` : `order:${pre.winnerDecision.draftOrder}`}] / ${pre.coinLoser}选[${pre.loserDecision.choiceType === 'side' ? `side:${pre.loserDecision.mapSide}` : `order:${pre.loserDecision.draftOrder}`}] (蓝=${pre.blueSquad}, 红=${pre.redSquad}, 一抢=${pre.firstPickSquad})`
          : `蓝=${blueSq}, 红=${redSq}`;
        const usaBook = blueSq === 'USA' ? rec.playbooks.blue : rec.playbooks.red;
        const chnBook = blueSq === 'CHN' ? rec.playbooks.blue : rec.playbooks.red;
        const laneOutcomes = (['B1', 'B2', 'B3', 'B4', 'B5'] as const)
          .map((bs) => {
            const rs = opponent(bs);
            const bd = diag[bs];
            const rd = diag[rs];
            return `${roleOf(bs)}:USA(${bd.championId} ${bd.kills}/${bd.deaths}/${bd.assists} CS10=${bd.csAt10Min ?? '?'}/CS=${bd.finalCs}) vs CHN(${rd.championId} ${rd.kills}/${rd.deaths}/${rd.assists} CS10=${rd.csAt10Min ?? '?'}/CS=${rd.finalCs})`;
          })
          .join(' | ');
        rows.push(
          `- [${sid} G${gn} · ${rec.durationMin}m · 胜方=${winSq}] ${preChoice}\n` +
            `  首轮6Ban=[${p1Bans}] → 首轮6Pick=[${p1Picks}] → 次轮4Ban=[${p2Bans}] → 次轮4Pick=[${p2Picks}]\n` +
            `  战术板: USA(strong=${usaBook.strongSide},weak=${usaBook.weakSide},obj=${usaBook.objectiveFocus},style=${usaBook.teamfightStyle},close=${usaBook.closingPosture ?? 'calculated'}) vs CHN(strong=${chnBook.strongSide},weak=${chnBook.weakSide},obj=${chnBook.objectiveFocus},style=${chnBook.teamfightStyle},close=${chnBook.closingPosture ?? 'calculated'})\n` +
            `  五路客观战果: ${laneOutcomes}`,
        );
      }
    } catch {
      // Ignore unreadable historical series
    }
  }
  if (!rows.length) return '';
  return `[近期正赛选边/先后手、20步BP顺位与战术板客观历史实录（零预设结论，供主教练自行复盘博弈得失）]\n${rows.slice(-8).join('\n')}`;
}

async function cmdEvolveCoachStrategy(options: { gen: number; fromSeries: string }): Promise<void> {
  const engine = createEngine();
  const genFiles = await engine.files(CAMPAIGN_ID, options.gen);
  const outGenDir = join(CAMPAIGN_ROOT, 'generations', String(options.gen));
  mkdirSync(outGenDir, { recursive: true });
  const receipts = buildRecentStageDraftSelectionReceipts(options.fromSeries);
  if (!receipts) {
    throw new Error(`No completed stage games found for --from-series ${options.fromSeries}`);
  }
  const rawMemories = readCoachMemories();
  const warRoomCallLogPath = join(outGenDir, 'coach-strategy-evolution-calls.jsonl');
  const onWarCall = (rec: WarRoomCallRecord) => {
    const ts = new Date().toISOString();
    appendFileSync(warRoomCallLogPath, JSON.stringify({ ...rec, ts, campaignId: CAMPAIGN_ID, bo5: options.gen }) + '\n', 'utf8');
    appendWarRoomLedger({ ...rec, ts, campaignId: CAMPAIGN_ID, bo5: options.gen });
  };
  const warRoomClient = wrapWarRoomClientForCursorCli(
    createHttpWarRoomClient({
      bindings: buildWarRoomBindings(gatewayEndpoints(), 'tournament_bo5', process.env, { includePlayers: true }),
      fetch: longTimeoutFetch,
      timeoutMs: 260_000,
      idleTimeoutMs: 45_000,
      onCall: onWarCall,
    }),
    { bpMode: 'tournament_bo5', onCall: onWarCall },
  );

  const history = readBo5History();
  const processDom = loadCampaignProcessDominance(resolveScrimHistoryCampaignIds(undefined));
  const seatSpecialists = bySeat((s) => workspaceDiagnostics(genFiles[s]).specialistChampions);
  const dossiersBySide: Record<Side, SeatDraftDossier[]> = {
    blue: buildSeatDossiersForSide('blue', bySeat((s) => s), seatSpecialists, history, undefined, ENGINE_PARTICIPANTS, genFiles, processDom),
    red: buildSeatDossiersForSide('red', bySeat((s) => s), seatSpecialists, history, undefined, ENGINE_PARTICIPANTS, genFiles, processDom),
  };

  const feedbackCachePath = join(outGenDir, 'coach-player-feedback.json');
  const playerFeedbackBySeat = new Map<SeatId, string>();
  if (existsSync(feedbackCachePath)) {
    const cachedFb = await readJson<Record<SeatId, string>>(feedbackCachePath);
    for (const s of SEAT_IDS) {
      if (cachedFb[s]) playerFeedbackBySeat.set(s, cachedFb[s]);
    }
  }
  if (playerFeedbackBySeat.size < SEAT_IDS.length) {
    console.error(`[evolve-coach-strategy:Gen${options.gen}] Step 1/2: Collecting 10-player BP & Playbook feedback for their Head Coaches...`);
    await Promise.all(
      SEAT_IDS.map(async (seatId) => {
        if (playerFeedbackBySeat.has(seatId)) return;
        const side = sideOf(seatId);
        const sqName = side === 'blue' ? 'USA' : 'CHN';
        const specs = seatSpecialists[seatId];
        const ownDossier = dossiersBySide[side].find((d) => d.seatId === seatId);
        const prompt = [
          `你是 ${sqName} 队 ${seatId}(${roleOf(seatId)})，刚刚完成 Gen ${options.gen} 代码沉淀（你当前工作区已实装专属 heroes/*.js 专精共 ${specs.length} 个：[${specs.join(', ')}]）。`,
          `在即将开打下一场全球总决赛 BO5 之前，本队正在召开「针对主教练选边、BP 顺位与战术板（CoachPlaybook）的双向复盘会」。`,
          `请对照下方上一场系列赛（${options.fromSeries}）的完整选边/20步BP/战术板与五路战果客观实录，完全按你自己的真实数据与专精池向你队主教练提出直接、坦率的 BP 与战术板改进建议（不设任何标准答案，若认为主教练某处选边/留康特位/强弱侧分配有问题请直接指出）：`,
          `\n${receipts}`,
          ownDossier ? `\n[你的最新 Gen ${options.gen} 席位档案] ${JSON.stringify({ topChampions: ownDossier.topChampions.slice(0, 6), counterBlades: ownDossier.counterBlades?.slice(0, 4), archetypes: ownDossier.archetypeProfiles })}` : '',
          `\n请只输出严格 JSON（禁止代码块，内部引用请用「」）：`,
          `{"bpCritique":"1-2句对主教练上一轮选边先后手、Ban位及选人顺位保护的真实复盘意见","playbookRequest":"1-2句关于下一轮给你拿什么类型英雄时应配怎样的 CoachPlaybook（strongSide/weakSide/closingPosture/康特位需求）"}`,
        ]
          .filter(Boolean)
          .join('\n');
        try {
          const res = await warRoomClient.complete({
            slot: seatId,
            side,
            speaker: seatId,
            operation: 'review_r1_player',
            messages: [{ role: 'user', content: prompt }],
            reasoningEffort: 'medium',
          });
          const obj = extractJsonObject(res.content);
          const bpC = typeof obj.bpCritique === 'string' ? obj.bpCritique.trim().slice(0, 260) : '';
          const pbR = typeof obj.playbookRequest === 'string' ? obj.playbookRequest.trim().slice(0, 260) : '';
          playerFeedbackBySeat.set(seatId, `BP意见="${bpC}" | 战术板与选人诉求="${pbR}"`);
        } catch {
          playerFeedbackBySeat.set(seatId, `当前已实装专精=[${specs.join(',')}]，请结合对位射程与机制匹配强弱侧。`);
        }
      }),
    );
    await jsonFile(feedbackCachePath, Object.fromEntries(playerFeedbackBySeat.entries()));
  }

  console.error(`[evolve-coach-strategy:Gen${options.gen}] Step 2/2: Evolving USA (Cursor Opus 5.5) & CHN (DeepSeek V4.1 Flash) Head Coach Strategy Doctrines (coach_strategy.md)...`);
  const nextMemories: Record<'blue' | 'red', CoachMemory> = { ...rawMemories };
  const reportMd: string[] = [
    `# Gen ${options.gen} 双主教练选边/BP/战术板自我复盘与执教策略进化实录（基于 ${options.fromSeries}）`,
    ``,
  ];

  await Promise.all(
    (['blue', 'red'] as const).map(async (side) => {
      const sqName: 'USA' | 'CHN' = side === 'blue' ? 'USA' : 'CHN';
      const coachMemCachePath = join(outGenDir, `coach-evolved-memory-${sqName}.json`);
      if (existsSync(coachMemCachePath)) {
        const cachedMem = await readJson<CoachMemory>(coachMemCachePath);
        if (cachedMem.coachStrategyMd && cachedMem.coachStrategyMd.trim().length > 40) {
          nextMemories[side] = cachedMem;
          writeFileSync(join(outGenDir, `coach-strategy-${sqName}.md`), cachedMem.coachStrategyMd, 'utf8');
          console.error(`[evolve-coach-strategy:Gen${options.gen}] ${sqName} Coach reused cached evolved strategy (${Buffer.byteLength(cachedMem.coachStrategyMd, 'utf8')}B).`);
          return;
        }
      }
      const coachSlot = side === 'blue' ? 'coach:usa' : 'coach:chn';
      const prevMem = rawMemories[side];
      const sideSeats = seatsForSide(side);
      const feedbackLines = sideSeats
        .map((s) => `- **${s} (${roleOf(s)}, Gen${options.gen} 专精=[${seatSpecialists[s].join(',')}])**: ${playerFeedbackBySeat.get(s) ?? ''}`)
        .join('\n');
      const dossierText = dossiersBySide[side]
        .map(
          (d) =>
            `- ${d.seatId}(${d.role}, ${d.displayName}): 招牌=[${d.topChampions.slice(0, 6).map((c) => `${c.championId}(${c.wins}/${c.games},CS10差${c.avgCsDiff10 ?? 0})`).join(', ')}] | 后手康特刀=[${(d.counterBlades ?? []).slice(0, 4).map((c) => `${c.championId}(CS10差+${c.avgCsDiff10 ?? 0})`).join(', ')}] | 流派=[${(d.archetypeProfiles ?? []).map((a) => `${a.archetype}:${a.wins}/${a.games}(CS10差${a.avgCsDiff10})`).join(', ')}]`,
        )
        .join('\n');

      const prompt = [
        `你是 **${sqName} 队**主教练（纯文本战术决策角色，严禁调用任何文件搜索或本地工具，所有比赛记录与队员档案均已在下方完整给出！），即将率队出战《AI MOBA S16》Gen ${options.gen} 全新一场全球总决赛全局无畏 BO5！`,
        `此前我们的十名选手已经完成了 Gen ${options.gen} 代码进化，而现在轮到**你作为主教练对自己的执教策略（First Selection 选边/先后手、首轮/次轮 Ban 位博弈、康特位留存顺序、以及 CoachPlaybook 强弱侧与收官姿态配置）进行彻底的自我复盘与策略迭代**！`,
        `不设任何硬编码教条或预设答案：请仔细审视下方上一场系列赛（${options.fromSeries}）每一局真实的「优先权选择 → 首轮 6 Ban（注意在 Step 7 一抢前完成！）→ 选人顺位与第 20 手五楼康特 → 双方 CoachPlaybook → 五路客观战果」，以及本队五名队员刚刚对你提出的真实 BP 与战术板反馈，自主完成主教练策略进化：`,
        `\n${receipts}`,
        `\n[本队五名队员对主教练 BP 与战术板的直接反馈 + Gen ${options.gen} 最新专精库存]\n${feedbackLines}`,
        `\n[本队五席历史对线压制力与流派档案]\n${dossierText}`,
        `\n[你当前的旧版教练备忘录]\n${JSON.stringify(prevMem, null, 2)}`,
        `\n请直接只输出单个严格闭合的 JSON 对象（字符串内部引用请一律使用中文书名号或「」，严禁在值内部出现未转义英文双引号，严禁输出代码块标记或任何前置/后置说明）：`,
        `{"coachSelfCritique":"2-4句主教练对上一场 BO5 自身选边先后手、Ban/Pick顺位博弈与 CoachPlaybook 配置失误或亮点的诚实自我复盘","mustBanOpponents":["最多6个必防对手英雄slug"],"trustedComps":["最多5条结合本队Gen${options.gen}最新专精的信赖体系与摇摆组合"],"teamWeaknesses":["最多4条本队BP/协同需规避的短板"],"seriesNotes":["最多3条本轮核心执教铁律"],"coachStrategy":{"firstSelectionPolicy":"3-5句选边与先后手（first_pick vs second_pick vs side）触发条件与首轮6Ban博弈准则","banAndCounterPolicy":"3-5句首轮/次轮Ban位优先级与后手康特位（第12/20手）留存分配策略","fearlessDepthPolicy":"2-4句全局无畏G3-G5深水池梯队储备与以抢代Ban准则","playbookAlignmentPolicy":"3-5句所选阵容与CoachPlaybook（strongSide/weakSide/objectiveFocus/closingPosture）的动态匹配准则"}}`,
      ].join('\n');

      let res: WarRoomChatResponse | undefined;
      let obj: Record<string, unknown> = {};
      let stratMd = '';
      for (let attempt = 0; attempt < 2; attempt++) {
        res = await warRoomClient.complete({
          slot: coachSlot,
          side,
          speaker: 'coach',
          operation: 'review_r4_coach',
          messages:
            attempt === 0
              ? [{ role: 'user', content: prompt }]
              : [
                  { role: 'user', content: prompt },
                  {
                    role: 'user',
                    content: '不要调用任何工具，直接只输出单个严格合法的 JSON 对象（值内部严禁使用英文双引号，请用「」替代，不要输出任何代码块标记）。',
                  },
                ],
          reasoningEffort: 'high',
          totalTimeoutMs: 240_000,
        });
        writeFileSync(join(outGenDir, `raw-coach-reply-${sqName}-attempt${attempt}.txt`), res.content, 'utf8');
        try {
          const parsed = extractJsonObject(res.content);
          const candidateMd = renderCoachStrategyMdFromObj(
            sqName,
            options.gen,
            parsed.coachStrategy,
            parsed.coachStrategyMd,
            undefined,
          );
          if (candidateMd && candidateMd.trim().length > 40) {
            obj = parsed;
            stratMd = candidateMd;
            break;
          }
        } catch (parseErr) {
          console.warn(
            `[evolve-coach-strategy] ${sqName} attempt=${attempt} parse warning: ${parseErr instanceof Error ? parseErr.message.slice(0, 180) : String(parseErr)}`,
          );
          if (attempt === 1) {
            // Fallback: wrap non-empty raw strategic prose directly if model refused JSON wrapper
            if (res.content.trim().length > 80) {
              stratMd = `# ${sqName} 主教练自进化执教策略纲领 (BO5 #${options.gen})\n\n${res.content.trim().slice(0, 3_200)}\n`;
              break;
            }
            throw new Error(`Failed to parse ${sqName} coach strategy JSON`, { cause: parseErr });
          }
        }
        if (attempt === 1 && !stratMd) {
          if (res.content.trim().length > 80) {
            stratMd = `# ${sqName} 主教练自进化执教策略纲领 (BO5 #${options.gen})\n\n${res.content.trim().slice(0, 3_200)}\n`;
            break;
          }
          throw new Error(`Missing coachStrategy fields in ${sqName} coach reply`);
        }
      }
      const critique =
        typeof obj.coachSelfCritique === 'string' && obj.coachSelfCritique.trim()
          ? obj.coachSelfCritique.trim().slice(0, 520)
          : prevMem.coachSelfCritique ?? '';
      nextMemories[side] = {
        updatedAtBo5: options.gen,
        mustBanOpponents: Array.isArray(obj.mustBanOpponents)
          ? obj.mustBanOpponents.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim().slice(0, 80)).slice(0, 6)
          : prevMem.mustBanOpponents,
        trustedComps: Array.isArray(obj.trustedComps)
          ? obj.trustedComps.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim().slice(0, 110)).slice(0, 5)
          : prevMem.trustedComps,
        teamWeaknesses: Array.isArray(obj.teamWeaknesses)
          ? obj.teamWeaknesses.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim().slice(0, 120)).slice(0, 4)
          : prevMem.teamWeaknesses,
        playerTrustNotes: prevMem.playerTrustNotes,
        seriesNotes: Array.isArray(obj.seriesNotes)
          ? obj.seriesNotes.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim().slice(0, 120)).slice(0, 3)
          : prevMem.seriesNotes,
        ...(critique ? { coachSelfCritique: critique } : {}),
        ...(stratMd ? { coachStrategyMd: stratMd } : {}),
      };
      await jsonFile(coachMemCachePath, nextMemories[side]);
      writeFileSync(join(outGenDir, `coach-strategy-${sqName}.md`), stratMd, 'utf8');
      console.error(`[evolve-coach-strategy:Gen${options.gen}] ${sqName} Coach (${res?.model ?? coachSlot}) strategy evolved (${Buffer.byteLength(stratMd, 'utf8')}B)!`);
    }),
  );

  await jsonFile(COACH_MEMORY_PATH, nextMemories);
  for (const side of ['blue', 'red'] as const) {
    const sqName = side === 'blue' ? 'USA' : 'CHN';
    const sideSeats = seatsForSide(side);
    const m = nextMemories[side];
    reportMd.push(
      `\n---\n## ${sqName} 主教练执教策略进化档案`,
      `### 五席队员对主教练 BP 与战术板的直接反馈`,
      ...sideSeats.map((s) => `- **${s} (${roleOf(s)})**：${playerFeedbackBySeat.get(s) ?? ''}`),
      `\n### 主教练自我复盘（Coach Self-Critique）`,
      `> ${m.coachSelfCritique ?? 'n/a'}`,
      `\n### 更新后必禁与信赖体系`,
      `- **Must-Ban**：\`${m.mustBanOpponents.join(', ')}\``,
      `- **Trusted Comps**：\n  - ${m.trustedComps.join('\n  - ')}`,
      `\n### 主教练自进化策略纲领全文（\`coach-strategy-${sqName}.md\`）`,
      `\n\`\`\`markdown\n${(m.coachStrategyMd ?? '').trim()}\n\`\`\``,
    );
  }
  writeFileSync(join(outGenDir, 'coach-strategy-evolution.md'), reportMd.join('\n') + '\n', 'utf8');
  console.log(
    JSON.stringify({
      status: 'coach_strategy_evolved',
      gen: options.gen,
      fromSeries: options.fromSeries,
      usaStrategyBytes: Buffer.byteLength(nextMemories.blue.coachStrategyMd ?? '', 'utf8'),
      chnStrategyBytes: Buffer.byteLength(nextMemories.red.coachStrategyMd ?? '', 'utf8'),
      outPath: join(outGenDir, 'coach-strategy-evolution.md'),
    }),
  );
}

async function cmdPreBo5Evolve(options: { fromGen: number; toGen: number; fromSeries: string }): Promise<void> {
  const engine = createEngine();
  const [fromRecord, engineFromFiles, catalog] = await Promise.all([
    engine.generation(CAMPAIGN_ID, options.fromGen),
    engine.files(CAMPAIGN_ID, options.fromGen),
    engine.catalog,
  ]);
  const srcSeriesDir = join(DATA_DIR, 'series', options.fromSeries);
  const srcStatePath = join(srcSeriesDir, 'state.json');
  if (!existsSync(srcStatePath)) {
    throw new Error(`Missing source series state: ${srcStatePath}`);
  }
  const srcState = await readJson<GrandFinalsState>(srcStatePath);
  const completedNums = [...srcState.completedGames].sort((a, b) => a - b);
  if (completedNums.length === 0) {
    throw new Error(`Source series ${options.fromSeries} has 0 completed games`);
  }
  const latestSeriesWsRoot = join(srcSeriesDir, 'workspaces', `game-${completedNums.at(-1)!}`);
  const fromFiles: Record<SeatId, WorkspaceFiles> = bySeat((seat) =>
    existsSync(join(latestSeriesWsRoot, seat)) ? loadJsWorkspaceFromDir(join(latestSeriesWsRoot, seat)) : engineFromFiles[seat],
  );

  const outGenDir = join(CAMPAIGN_ROOT, 'generations', String(options.toGen));
  mkdirSync(join(outGenDir, 'diffs'), { recursive: true });
  mkdirSync(join(outGenDir, 'seat-results'), { recursive: true });

  const CONSUMABLE_SHOP_IDS = new Set<string>([
    'health_potion',
    'refillable_potion',
    'control_ward',
    'elixir_of_wrath',
    'elixir_of_sorcery',
    'elixir_of_iron',
  ]);
  const extractPost25mConsumablesBySeat = (ordersGzPath: string, tel: MatchScrimTelemetry): Record<SeatId, string> => {
    const counts = bySeat(() => new Map<string, number>());
    if (existsSync(ordersGzPath)) {
      try {
        const lines = gunzipSync(readFileSync(ordersGzPath)).toString('utf8').split('\n');
        for (const line of lines) {
          if (!line || !line.includes('shopOp')) continue;
          const parsed = JSON.parse(line) as [number, Array<[TickAction, number]>];
          const tick = parsed[0];
          if (typeof tick !== 'number' || tick < 30_000) continue; // >= 25m
          const arr = parsed[1];
          if (!Array.isArray(arr)) continue;
          for (let pi = 0; pi < SEAT_IDS.length; pi++) {
            const phys = SEAT_IDS[pi]!;
            const op = arr[pi]?.[0]?.shopOp;
            if (op && op.op === 'buy' && CONSUMABLE_SHOP_IDS.has(op.itemId)) {
              const tSeat = tel.seats[phys]?.trainingSeat ?? phys;
              counts[tSeat].set(op.itemId, (counts[tSeat].get(op.itemId) ?? 0) + 1);
            }
          }
        }
      } catch {
        // Ignore optional order scan failure
      }
    }
    return bySeat((s) => {
      const entries = [...counts[s].entries()].sort((a, b) => b[1] - a[1]);
      return entries.length ? entries.map(([id, n]) => `${id}×${n}`).join(',') : '无';
    });
  };

  const gamesData = await Promise.all(
    completedNums.map(async (gn) => {
      const gDir = join(srcSeriesDir, 'games', `game-${gn}`);
      const preDraftPath = join(gDir, 'pre-draft-selection.json');
      const packPath = join(gDir, 'game-broadcast-pack.json');
      const [record, telemetry, diagnostics, evidence, preDraft, pack] = await Promise.all([
        readJson<Bo5GameRecord>(join(gDir, 'game-record.json')),
        readJson<MatchScrimTelemetry>(join(gDir, 'telemetry.json')),
        readJson<MatchDiagnostics>(join(gDir, 'diagnostics.json')),
        readJson<MatchReviewEvidence>(join(gDir, 'review-evidence.json')),
        existsSync(preDraftPath) ? readJson<PreDraftCoinTossResult>(preDraftPath) : Promise.resolve(undefined),
        existsSync(packPath)
          ? readJson<{
              draft?: { selections?: Array<{ step: number; side: Side; action: 'ban' | 'pick'; championId: string }> };
              antiBladderAudit?: GrandFinalsAntiBladderAudit;
            }>(packPath)
          : Promise.resolve(undefined),
      ]);
      for (const s of SEAT_IDS) {
        if (evidence.seatTimelines[s] && !evidence.seatTimelines[s].itemsBuilt) {
          evidence.seatTimelines[s] = { ...evidence.seatTimelines[s], itemsBuilt: diagnostics[s].itemsBuilt };
        }
      }
      const post25mConsumables = extractPost25mConsumablesBySeat(join(gDir, 'orders.jsonl.gz'), telemetry);
      return { gn, record, telemetry, diagnostics, evidence, preDraft, pack, post25mConsumables };
    }),
  );

  // Pure raw multi-game series overview shared identically with both coaches & 10 seats (ZERO tactical prescriptions)
  const seriesContextSummary = [
    `系列赛=${options.fromSeries} | 完赛比分: USA ${srcState.squadScore.usa} : ${srcState.squadScore.chn} CHN（共 ${gamesData.length} 局）`,
    ...gamesData.map((g) => {
      const blueSq = g.preDraft?.blueSquad ?? squadOf(g.record.sides.blue);
      const redSq = g.preDraft?.redSquad ?? squadOf(g.record.sides.red);
      const preStr = g.preDraft
        ? `优先权=${g.preDraft.coinWinner}选[${g.preDraft.winnerDecision.choiceType === 'side' ? `边:${g.preDraft.winnerDecision.mapSide}` : `顺位:${g.preDraft.winnerDecision.draftOrder}`}](理由:${g.preDraft.winnerDecision.rationale.slice(0, 90)}) → ${g.preDraft.coinLoser}选[${g.preDraft.loserDecision.choiceType === 'side' ? `边:${g.preDraft.loserDecision.mapSide}` : `顺位:${g.preDraft.loserDecision.draftOrder}`}]`
        : `蓝=${blueSq} / 红=${redSq}`;
      const bpSteps =
        g.pack?.draft?.selections
          ?.map((s) => `${s.step}.${(s.side === 'blue' ? blueSq : redSq)}_${s.action.toUpperCase()}:${s.championId}`)
          .join(' | ') ?? 'n/a';
      const econCurve = (g.evidence.globalFacts.economySamples ?? [])
        .filter((_, idx, arr) => idx % 3 === 0 || idx === arr.length - 1)
        .map((e) => {
          const diff = e.goldDiffBlueMinusRed;
          const leadSq = diff >= 0 ? blueSq : redSq;
          return `${Math.round(e.timeSec / 60)}m:${leadSq}+${Math.abs(diff)}g`;
        })
        .join(', ');
      const epicsStr = (g.evidence.globalFacts.epicsTimeline ?? [])
        .map((e) => {
          const sq = e.creditedSquad === 'blue' ? 'USA' : 'CHN';
          return `${Math.round(e.timeSec / 60)}m:${sq}(${e.slayer})拿${e.monster}${e.stolen ? '[抢]' : ''}`;
        })
        .join(', ');
      const closeStr = (g.pack?.antiBladderAudit?.closingTimeline ?? g.evidence.globalFacts.closingTimeline ?? []).join(' ； ');
      const seatBriefs = SEAT_IDS.map((s) => {
        const sd = g.diagnostics[s];
        const mt = g.telemetry.seats[sd.physicalSeat];
        const sh = g.record.health.seats[s];
        return `  ${s}(${sd.championId}): KDA=${sd.kills}/${sd.deaths}/${sd.assists}, CS10=${sd.csAt10Min ?? 'n/a'}, 总CS=${sd.finalCs}, 金=${mt.earned}g, 伤=${mt.damageDealt}, 终局装备=[${sd.itemsBuilt.join(',')}], 25m+买药=[${g.post25mConsumables[s]}], 收官在敌高地=${sh.endWindowInBaseSec ?? 0}/${sh.endWindowSec ?? 0}s, 承压坑口滞留=${sh.pitOverpullWhileBaseThreatSec ?? 0}s`;
      }).join('\n');
      return [
        `--- G${g.gn} (${g.record.durationMin}m, 胜方=${squadOf(g.record.winningSquad)}) ---`,
        `选边与先后手: ${preStr}`,
        `20步BP实录: ${bpSteps}`,
        `全队经济差曲线: ${econCurve}`,
        `史诗资源归属: ${epicsStr}`,
        closeStr ? `高地收官统计: ${closeStr}` : '',
        seatBriefs,
      ]
        .filter(Boolean)
        .join('\n');
    }),
  ].join('\n\n');

  // Pure raw multi-game objective datasheet per seat (ZERO hardcoded tactical prescriptions)
  const rawSeatDatasheets = bySeat<string>((seatId) => {
    const oppSeat = opponent(seatId);
    const ws = fromFiles[seatId];
    const fileSizes = Object.entries(ws)
      .filter(([p]) => p.endsWith('.js') && p !== 'roles.js' && p !== 'grapple-clearance.js' && p !== 'specialists.js')
      .map(([p, s]) => [p, s.split('\n').length, Buffer.byteLength(s, 'utf8')] as const)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([p, lines, bytes]) => `${p}:${lines}行(${bytes}B)`)
      .join(', ');

    const rows: string[] = [
      `[${options.fromSeries} 全系列 ${gamesData.length} 局客观原始数据表 — ${seatId} (${roleOf(seatId)}) vs 对位 ${oppSeat}]`,
      `当前工作区文件体积（继承自 G${completedNums.at(-1)!} 最新状态）: ${fileSizes}`,
    ];
    for (const g of gamesData) {
      const sd = g.diagnostics[seatId];
      const od = g.diagnostics[oppSeat];
      const mt = g.telemetry.seats[sd.physicalSeat];
      const ot = g.telemetry.seats[od.physicalSeat];
      const sh = g.record.health.seats[seatId];
      const oh = g.record.health.seats[oppSeat];
      const lateRichDeaths = (g.evidence.seatTimelines[seatId]?.deathsDetail ?? [])
        .filter((d) => d.timeSec >= 1500 && (d.unspentGold ?? 0) >= 1500)
        .map((d) => `${Math.round(d.timeSec / 60)}m:${d.unspentGold}g`)
        .join(',');
      const topZones = (m?: Record<string, number>) =>
        m
          ? Object.entries(m)
              .sort((a, b) => b[1] - a[1])
              .slice(0, 4)
              .map(([k, v]) => `${k}:${v}%`)
              .join('/')
          : 'n/a';
      rows.push(
        `- G${g.gn} (${g.record.durationMin}m, ${sd.won ? '胜' : '负'}): ${sd.championId} vs ${od.championId} | KDA=${sd.kills}/${sd.deaths}/${sd.assists} (对位 ${od.kills}/${od.deaths}/${od.assists}) | CS@10=${sd.csAt10Min ?? 'n/a'} (对位 ${od.csAt10Min ?? 'n/a'}) | 总CS=${sd.finalCs} (对位 ${od.finalCs}) | 经济=${mt.earned}g (对位 ${ot.earned}g) | 伤害=${mt.damageDealt} (对位 ${ot.damageDealt}) | 终局装备=[${sd.itemsBuilt.join(',')}] (对位 [${od.itemsBuilt.join(',')}]) | 25m+买消耗品=[${g.post25mConsumables[seatId]}] | 25m+怀揣>=1.5k阵亡=[${lateRichDeaths || '无'}] | 收官窗在敌高地=${sh.endWindowInBaseSec ?? 0}/${sh.endWindowSec ?? 0}s (对位 ${oh.endWindowInBaseSec ?? 0}/${oh.endWindowSec ?? 0}s) | 承压期坑口滞留=${sh.pitOverpullWhileBaseThreatSec ?? 0}s | 前10m换血净值=${mt.laneTradeNetHp ?? 0} (对位 ${ot.laneTradeNetHp ?? 0}) | 线上经验出席率=${sh.laneXpAttendPct ?? 'n/a'}% (对位 ${oh.laneXpAttendPct ?? 'n/a'}%) | 漏刀分类=[outOfRange:${mt.missedCs?.outOfRange ?? 0}, mistimed:${mt.missedCs?.mistimedAttack ?? 0}, tower:${mt.missedCs?.lostToTurret ?? 0}] | 0-14m区域分布=[${topZones((sh as unknown as { mapPresence0to14m?: Record<string, number> }).mapPresence0to14m)}] | 14m+区域分布=[${topZones((sh as unknown as { mapPresenceAfter14m?: Record<string, number> }).mapPresenceAfter14m)}] | 插眼=${sh.wardsPlaced ?? 0} | 前14m回城=${sh.recallsBefore14m} | 泉水折返=${sh.fountainDoorBounces} | 故障=${mt.faults.length}`,
      );
    }
    return rows.join('\n');
  });

  const warRoomCallLogPath = join(outGenDir, 'pre-bo5-war-room-calls.jsonl');
  const onWarCall = (rec: WarRoomCallRecord) => {
    const ts = new Date().toISOString();
    appendFileSync(warRoomCallLogPath, JSON.stringify({ ...rec, ts, campaignId: CAMPAIGN_ID, bo5: options.toGen }) + '\n', 'utf8');
    appendWarRoomLedger({ ...rec, ts, campaignId: CAMPAIGN_ID, bo5: options.toGen, gameNumber: gamesData.length });
  };
  const warRoomClient = wrapWarRoomClientForCursorCli(
    createHttpWarRoomClient({
      bindings: buildWarRoomBindings(gatewayEndpoints(), 'tournament_bo5', process.env, { includePlayers: true }),
      fetch: longTimeoutFetch,
      timeoutMs: 260_000,
      idleTimeoutMs: 45_000,
      onCall: onWarCall,
    }),
    { bpMode: 'tournament_bo5', onCall: onWarCall },
  );

  const lastGame = gamesData.at(-1)!;
  const rawMemories = readCoachMemories();
  const reviewPath = join(outGenDir, 'pre-bo5-review-room.json');
  const reviewRoom = existsSync(reviewPath)
    ? await readJson<ReviewRoomResult>(reviewPath)
    : await (async () => {
        console.error(`[pre-bo5-evolve:Gen${options.fromGen}->Gen${options.toGen}] Step 1/3: Running Full 4-Round Autonomous Locker-Room Review with R3 Player Rebuttal...`);
        const enrichedWorkspaces = bySeat((s) => ({
          ...fromFiles[s],
          'notes.md': `${fromFiles[s]['notes.md'] ?? ''}\n\n${rawSeatDatasheets[s]}`.trim(),
        }));
        const rev = await runReviewRoom({
          mode: 'full',
          gameNumber: lastGame.gn,
          bo5: options.toGen,
          client: warRoomClient,
          coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
          playerSlots: bySeat((s) => s),
          squadNames: { blue: 'USA', red: 'CHN' },
          evidence: lastGame.evidence,
          workspacesBySeat: enrichedWorkspaces,
          previousTeamNotes: {
            ...(srcState.teamNotesBySquad.USA ? { blue: srcState.teamNotesBySquad.USA } : {}),
            ...(srcState.teamNotesBySquad.CHN ? { red: srcState.teamNotesBySquad.CHN } : {}),
          },
          previousMemories: {
            blue: srcState.coachMemories?.USA ?? rawMemories.blue,
            red: srcState.coachMemories?.CHN ?? rawMemories.red,
          },
          sides: ['blue', 'red'],
          seriesContextSummary,
        });
        await jsonFile(reviewPath, rev);
        return rev;
      })();

  const codeReviewsPath = join(outGenDir, 'pre-bo5-coach-code-reviews.json');
  const playedChampionsBySeat = bySeat((s) => [...new Set(gamesData.map((g) => g.diagnostics[s].championId))]);
  const fullCodeReviews = existsSync(codeReviewsPath)
    ? await readJson<Record<SeatId, SeatCodeReview>>(codeReviewsPath)
    : await (async () => {
        console.error(`[pre-bo5-evolve:Gen${options.fromGen}->Gen${options.toGen}] Step 2/3: Running Full-File Head Coach Code Review (untruncated core JS modules)...`);
        const revs = await runHeadCoachCodeReview({
          bo5: options.toGen,
          client: warRoomClient,
          coachSlots: { blue: 'coach:usa', red: 'coach:chn' },
          squadNames: { blue: 'USA', red: 'CHN' },
          workspacesBySeat: fromFiles,
          seatVodSummaries: bySeat((s) => `${seriesContextSummary}\n\n${rawSeatDatasheets[s]}`),
          playedChampionsBySeat,
        });
        await jsonFile(codeReviewsPath, revs);
        return revs;
      })();

  // Write readable Locker-Room + R3 Rebuttal Transcript
  const lrMd: string[] = [
    `# Gen ${options.fromGen} → Gen ${options.toGen} 赛前全量去八股复盘与 R3 选手反驳实录（基于 ${options.fromSeries} 全四局数据）`,
    ``,
  ];
  for (const side of ['blue', 'red'] as const) {
    const tr = reviewRoom[side];
    if (!tr) continue;
    lrMd.push(
      `\n---\n## ${tr.squadName} 闭门复盘室（主教练：\`${tr.r4Resolution.model}\`）`,
      `- **客观对位事实基线**：${tr.accountabilityAudit.summary}`,
      `\n### Round 1 · 五席队员自主诊断`,
    );
    for (const s1 of tr.r1Statements) {
      lrMd.push(`- **${s1.seatId} (${s1.role} · \`${s1.model}\`)**：自查「${s1.selfCritique}」｜代码问题「${s1.suspectedCodeIssue}」｜协同诉求「${s1.teammateRequest}」`);
    }
    lrMd.push(`\n### Round 2 · 主教练自主问题定义与追问（\`${tr.r2Challenge.model}\`）`);
    lrMd.push(`- **主教练诊断**：${tr.r2Challenge.coachCall}`);
    for (const [seat, q] of Object.entries(tr.r2Challenge.targetedQuestions)) {
      if (q) lrMd.push(`- **追问 ${seat}**：${q}`);
    }
    lrMd.push(`\n### Round 3 · 五席队员独立回应与反驳（rebut / insist / compromise / yield）`);
    for (const r3 of tr.r3Responses) {
      lrMd.push(`- **${r3.seatId} (${r3.role}) [\`${r3.stance}\`]**：「${r3.response}」｜主张约定：\`${r3.proposedAgreements.join('；')}\``);
    }
    lrMd.push(
      `\n### Round 4 · 主教练最终决议（\`${tr.r4Resolution.model}\`）`,
      `- **全队达成约定**：\n  - ${(tr.r4Resolution.agreements ?? []).join('\n  - ')}`,
    );
  }
  writeFileSync(join(outGenDir, 'pre-bo5-locker-room-transcript.md'), lrMd.join('\n') + '\n', 'utf8');

  if (reviewRoom.blue || reviewRoom.red) {
    const nextMem = {
      blue: reviewRoom.blue?.r4Resolution.nextMemory ?? rawMemories.blue,
      red: reviewRoom.red?.r4Resolution.nextMemory ?? rawMemories.red,
    };
    await jsonFile(COACH_MEMORY_PATH, nextMem);
  }

  const evaluation = aggregateBatchTelemetry(
    gamesData.map((g) => ({ ...g.telemetry, campaignId: CAMPAIGN_ID, generation: options.fromGen })),
    `${options.fromSeries}-batch`,
  );

  const seatInputs = bySeat<EvolutionInput>((seatId) => {
    const side = sideOf(seatId);
    const teamRev = reviewRoom[side];
    const teamNotes = teamRev?.r4Resolution.teamNotesMd ?? fromFiles[seatId]['team_notes.md'];
    const baseFiles: WorkspaceFiles =
      teamNotes !== undefined ? { ...fromFiles[seatId], 'team_notes.md': teamNotes } : fromFiles[seatId];
    const coachDebrief = [
      seriesContextSummary,
      rawSeatDatasheets[seatId],
      formatReviewForSeat(teamRev, seatId),
      formatCodeReviewForSeat(fullCodeReviews[seatId]),
    ]
      .filter(Boolean)
      .join('\n\n');
    return {
      seatId,
      generation: options.toGen,
      files: baseFiles,
      catalog,
      telemetry: evaluation.seats[seatId],
      faults: gamesData.flatMap((g) => g.telemetry.seats[g.diagnostics[seatId].physicalSeat].faults).slice(0, 4),
      matches: gamesData.map((g) => g.diagnostics[seatId]),
      unreachableFiles: workspaceDiagnostics(baseFiles).unreachableFiles,
      topChampions: topChampions([
        fromRecord.evaluation?.seats[seatId].heroProficiency ?? [],
        evaluation.seats[seatId].heroProficiency,
      ]).map((hero) => ({
        ...hero,
        kit: CATALOG_BY_SLUG.get(hero.championId)?.kit,
      })),
      lastMatch: lastGame.telemetry,
      lastMatchDiagnostics: lastGame.diagnostics,
      coachDebrief,
      evolutionMode: 'full',
      ...(teamNotes !== undefined ? { teamNotes } : {}),
    };
  });

  const bindings = evolutionBindingsForSeats(gatewayEndpoints(), SEAT_IDS);
  const lastCallBySeat = new Map<SeatId, ExternalApiCallRecord>();
  const extProvider = new ExternalApiEvolutionProvider({
    allowLiveApi: true,
    fetch: longTimeoutFetch,
    bindings,
    concurrency: 6,
    retries: 1,
    fastTransientRetries: 3,
    fastRetryBaseDelayMs: 3_500,
    timeoutMs: 0,
    idleTimeoutMs: 120_000,
    maxRequests: 2_000,
    maxTokens: 120_000_000,
    pruneHeroFiles: true,
    onCompletion: (call) => {
      if (SEAT_IDS.includes(call.slot as SeatId)) lastCallBySeat.set(call.slot as SeatId, call);
    },
  });
  const codexProvider = new CodexCliEvolutionProvider({
    model: B4_CODEX_MODEL,
    reasoningEffort: { evolve: 'high', draft: 'medium', playbook: 'medium' },
    timeoutMs: 960_000,
    retries: 1,
    pruneHeroFiles: true,
  });
  const cursorCallBySeat = new Map<SeatId, CursorCliCallRecord>();
  const cursorProviders: Record<'B2' | 'B3', CursorCliEvolutionProvider> = {
    B2: new CursorCliEvolutionProvider({
      model: B2_CURSOR_MODEL,
      pruneHeroFiles: true,
      idleTimeoutMs: 240_000,
      retries: 2,
      onCompletion: (rec) => cursorCallBySeat.set('B2', rec),
    }),
    B3: new CursorCliEvolutionProvider({
      model: B3_CURSOR_MODEL,
      pruneHeroFiles: true,
      idleTimeoutMs: 240_000,
      retries: 2,
      onCompletion: (rec) => cursorCallBySeat.set('B3', rec),
    }),
  };
  const defaultSeatChannel = (s: SeatId): FourChannel =>
    s === 'B4' ? 'codex_subagent' : s === 'B2' || s === 'B3' ? 'cursor_cli' : classifyGatewayChannel(bindings[s]!.baseUrl);

  const peerFilesBySeat = bySeat((s) => seatInputs[s].files);
  const probeSeedBase = gameSeedFor(BASE_SEED + 77_000, options.toGen * 37 + 5, true);
  const ciBenchSeed = probeSeedBase + 91;
  const ciAdaptiveCoach = new Bo5AdaptiveCoach({
    catalog,
    history: emptyHistoryState(),
    seatSpecialists: bySeat((s) => workspaceDiagnostics(peerFilesBySeat[s]).specialistChampions),
  });
  const ciStubCoaches = { blue: ciAdaptiveCoach, red: ciAdaptiveCoach };
  const ciDrafted = await draftGame(catalog, ciStubCoaches, { gameNumber: 1, seed: ciBenchSeed, reports: [] });
  const ciPlaybooks: Record<Side, CoachPlaybook> = {
    blue: { ...ciDrafted.playbooks.blue, objectiveFocus: 'dragon_soul_first' },
    red: { ...ciDrafted.playbooks.red, objectiveFocus: 'dragon_soul_first' },
  };

  interface PreBo5CiMetrics {
    seatId: SeatId;
    championId: string;
    faults: number;
    csAt10Min: number;
    damageDealt: number;
    fountainDoorBounces: number;
    fountainRingStalls15s: number;
    maxReversalScore: number;
    reversalSample: string;
    severeStationaryDamage?: { from: number; to: number; hpLost: number; sample: string[] };
  }
  let ciActive = 0;
  const ciQueue: Array<() => void> = [];
  const withCiSlot = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (ciActive >= 3) await new Promise<void>((r) => ciQueue.push(r));
    ciActive++;
    try {
      return await fn();
    } finally {
      ciActive--;
      const n = ciQueue.shift();
      if (n) n();
    }
  };
  const runCiProbe = async (label: string, probeFiles: Record<SeatId, WorkspaceFiles>): Promise<Record<SeatId, PreBo5CiMetrics>> =>
    withCiSlot(async () => {
      const probeRes = await runWorkerScrim({
        matchId: `pre-bo5-gen${options.toGen}-ci-${label}`,
        retainReplay: true,
        retainOrders: true,
        campaignId: CAMPAIGN_ID,
        generation: options.toGen,
        gameNumber: 1,
        seed: ciBenchSeed,
        maxTicks: 12_000,
        catalog,
        draft: ciDrafted.draft,
        playbooks: ciPlaybooks,
        seatMeta: bySeat((s) => ({ trainingSeat: s, version: workspaceVersion(probeFiles[s], 'v' + options.toGen) })),
        participants: ENGINE_PARTICIPANTS,
        files: probeFiles,
      });
      if (!probeRes.replay || !probeRes.orders) throw new Error(`Missing CI replay/orders for ${label}`);
      const ph = extractReplayHealthMetrics(probeRes.replay.manifest, probeRes.replay.frameData, probeRes.report, probeRes.diagnostics);
      return bySeat<PreBo5CiMetrics>((s) => {
        const d = probeRes.diagnostics[s];
        const phys = d.physicalSeat;
        const t = probeRes.report.seats[phys];
        const sh = ph.seats[s];
        const windows = probeRes.orders!.byPhysicalSeat[phys] ?? [];
        let maxReversalScore = 0;
        let reversalSample = '';
        let severeStationaryDamage: PreBo5CiMetrics['severeStationaryDamage'];
        for (const w of windows) {
          if (w.kind === 'reversal' && w.displacement < 250) {
            const sc = Math.max(w.turns, w.switches);
            if (sc > maxReversalScore) {
              maxReversalScore = sc;
              reversalSample = w.sample.slice(0, 3).join(' | ');
            }
          } else if (
            w.kind === 'stationary_damage' &&
            w.to - w.from >= 140 &&
            w.hpLost >= 120 &&
            w.casts === 0 &&
            w.displacement <= 15
          ) {
            if (!severeStationaryDamage || w.hpLost > severeStationaryDamage.hpLost) {
              severeStationaryDamage = { from: w.from, to: w.to, hpLost: w.hpLost, sample: w.sample.slice(0, 3) };
            }
          }
        }
        return {
          seatId: s,
          championId: d.championId,
          faults: t.faults.length,
          csAt10Min: d.csAt10Min ?? d.finalCs,
          damageDealt: t.damageDealt,
          fountainDoorBounces: sh.fountainDoorBounces,
          fountainRingStalls15s: sh.fountainRingStalls15s,
          maxReversalScore,
          reversalSample,
          ...(severeStationaryDamage ? { severeStationaryDamage } : {}),
        };
      });
    });

  console.error(`[pre-bo5-evolve:Gen${options.fromGen}->Gen${options.toGen}] Capturing 10m CI Behavioral Baseline (seed=${ciBenchSeed})...`);
  const ciBaseline = await runCiProbe('baseline', peerFilesBySeat);
  const ciLog: Array<{ seatId: SeatId; attempt: number; passed: boolean; reasons: string[]; baseline: PreBo5CiMetrics; candidate: PreBo5CiMetrics }> = [];

  console.error(`[pre-bo5-evolve:Gen${options.fromGen}->Gen${options.toGen}] Step 3/3: Running Full 10-Seat Autonomous Code Evolution (NO line/file budget cap; Gates 1/2/2.5-CI active)...`);
  const evolveOneSeat = async (seatId: SeatId) => {
    const outPath = join(outGenDir, 'seat-results', `seat-${seatId}.json`);
    if (existsSync(outPath)) {
      return readJson<{
        seatId: SeatId;
        channel: FourChannel;
        model: string;
        ok: boolean;
        rolledBack: boolean;
        changedCodeFiles: number;
        changedCodeLines: number;
        codePaths: string[];
        expression: Expression;
        summary: string;
        costUsd: number;
        latencyMs: number;
        files: WorkspaceFiles;
        error?: string;
      }>(outPath);
    }
    const baseInput = seatInputs[seatId];
    let failedSource: WorkspaceFiles | undefined;
    let repairFeedback: string | undefined;
    let lastErrMsg = 'unknown error';

    for (let attempt = 0; attempt <= 1; attempt++) {
      const startedAt = Date.now();
      let channel: FourChannel = defaultSeatChannel(seatId);
      let modelUsed = PARTICIPANTS[seatId].modelId;
      lastCallBySeat.delete(seatId);
      cursorCallBySeat.delete(seatId);
      const input: EvolutionInput = repairFeedback
        ? { ...baseInput, files: failedSource ?? baseInput.files, repairFeedback }
        : baseInput;
      try {
        let revision: Revision;
        if (seatId === 'B2' || seatId === 'B3') {
          revision = await cursorProviders[seatId].evolveSeat(input);
          channel = 'cursor_cli';
          modelUsed = `cursor/${seatId === 'B2' ? B2_CURSOR_MODEL : B3_CURSOR_MODEL}`;
        } else if (seatId === 'B4') {
          revision = await codexProvider.evolveSeat(input);
          channel = 'codex_subagent';
          modelUsed = `codex/${B4_CODEX_MODEL}`;
        } else {
          revision = await extProvider.evolveSeat(input);
        }
        const callMeta = lastCallBySeat.get(seatId);
        const cursorMeta = cursorCallBySeat.get(seatId);
        if (callMeta) {
          channel = classifyGatewayChannel(callMeta.baseUrl);
          modelUsed = callMeta.model;
        } else if (cursorMeta) {
          channel = 'cursor_cli';
          modelUsed = `cursor/${cursorMeta.model}`;
        }
        const latencyMs = callMeta?.latencyMs ?? cursorMeta?.latencyMs ?? Date.now() - startedAt;
        const costUsd = callMeta?.costUsd ?? 0;

        const enforcedFiles = enforceWorkspaceNotesPolicy(baseInput.files, revision.files, baseInput.teamNotes);
        const scope = measureCodeHotfixScope(baseInput.files, enforcedFiles);
        const workspace = SeatWorkspace.fromFiles(enforcedFiles);
        const check =
          scope.changedCodeFiles === 0
            ? ({ ok: true as const, testedChampions: 0 })
            : await validateCandidateWorkspace(workspace, baseInput, seatId, {
                peerFilesBySeat,
                seed: probeSeedBase,
                extraSeeds: [probeSeedBase + 17],
              });
        if (!check.ok) {
          failedSource = workspace.files;
          lastErrMsg = `Gate 1/2 validation failed at tick ${check.tick} (${check.kind}): ${check.error}`;
          repairFeedback = lastErrMsg;
          console.warn(`[pre-bo5-evolve] ${seatId} attempt=${attempt} Gate 1/2 failed: ${lastErrMsg.slice(0, 180)}`);
          continue;
        }

        if (scope.changedCodeFiles > 0) {
          const candProbe = await runCiProbe(`${seatId}-a${attempt}`, { ...peerFilesBySeat, [seatId]: workspace.files });
          const baseM = ciBaseline[seatId];
          const candM = candProbe[seatId];
          const reasons: string[] = [];
          if (candM.faults > 0) reasons.push(`runtime faults=${candM.faults}`);
          if (candM.fountainDoorBounces >= 15 && candM.fountainDoorBounces > baseM.fountainDoorBounces + 6)
            reasons.push(`fountainDoorBounces=${candM.fountainDoorBounces}`);
          if (candM.fountainRingStalls15s > baseM.fountainRingStalls15s)
            reasons.push(`fountainRingStalls15s=${candM.fountainRingStalls15s}`);
          if (baseM.damageDealt >= 1_500 && candM.damageDealt < Math.max(600, Math.floor(baseM.damageDealt * 0.52)))
            reasons.push(`10m hero damageDealt collapsed ${baseM.damageDealt} -> ${candM.damageDealt} (>48% drop)`);
          if (roleOf(seatId) !== 'support' && baseM.csAt10Min >= 32 && candM.csAt10Min < Math.max(20, Math.floor(baseM.csAt10Min * 0.58)))
            reasons.push(`10m CS collapsed ${baseM.csAt10Min} -> ${candM.csAt10Min} (>42% drop)`);
          if (candM.maxReversalScore >= 55 && candM.maxReversalScore >= baseM.maxReversalScore + 25)
            reasons.push(`6s high-frequency oscillation=${candM.maxReversalScore} (sample=${candM.reversalSample})`);
          if (
            candM.severeStationaryDamage &&
            (!baseM.severeStationaryDamage || candM.severeStationaryDamage.hpLost > baseM.severeStationaryDamage.hpLost + 120)
          ) {
            const sw = candM.severeStationaryDamage;
            reasons.push(`stationary damage freeze ${sw.from}..${sw.to} (${sw.hpLost} HP lost with 0 casts)`);
          }
          ciLog.push({ seatId, attempt, passed: reasons.length === 0, reasons, baseline: baseM, candidate: candM });
          if (reasons.length > 0) {
            const rejectedDiff = computeWorkspaceDiffs(baseInput.files, workspace.files)
              .filter((d) => d.path !== 'notes.md' && d.path !== 'team_notes.md' && d.path !== 'specialists.js')
              .map((d) => d.unifiedDiff)
              .join('\n')
              .slice(0, 8_000);
            failedSource = baseInput.files;
            lastErrMsg = `Automated CI Behavioral Regression Gate (Gate 2.5) rejected patch: ${reasons.join('; ')}`;
            repairFeedback = `${lastErrMsg}\nStarting cleanly from your pre-evolution baseline workspace, keep your valid fixes while revising/omitting the specific hunk in your rejected diff below that caused the CI regression:\n${rejectedDiff}`;
            console.warn(`[pre-bo5-evolve] ${seatId} attempt=${attempt} CI Gate 2.5 rejected: ${lastErrMsg.slice(0, 220)}`);
            continue;
          }
        }

        const diffs = computeWorkspaceDiffs(fromFiles[seatId], workspace.files);
        writeFileSync(join(outGenDir, 'diffs', `${seatId}.diff`), diffs.map((d) => d.unifiedDiff).join('\n') || '# Steady workspace\n', 'utf8');
        const row = {
          seatId,
          channel,
          model: modelUsed,
          ok: true,
          rolledBack: false,
          changedCodeFiles: scope.changedCodeFiles,
          changedCodeLines: scope.changedCodeLines,
          codePaths: scope.codePaths,
          expression: revision.expression,
          summary: revision.summary,
          costUsd,
          latencyMs,
          files: workspace.files,
        };
        await jsonFile(outPath, row);
        console.error(
          `[pre-bo5-evolve] ${seatId} [${channel}] (${modelUsed}) OK files=${scope.changedCodeFiles} lines=${scope.changedCodeLines} [${scope.codePaths.join(',')}] cost=$${costUsd.toFixed(4)}`,
        );
        return row;
      } catch (err) {
        lastErrMsg = err instanceof Error ? err.message : String(err);
        repairFeedback = `Submission rejected: ${lastErrMsg}`;
        console.warn(`[pre-bo5-evolve] ${seatId} attempt=${attempt} error: ${lastErrMsg.slice(0, 180)}`);
      }
    }

    writeFileSync(join(outGenDir, 'diffs', `${seatId}.diff`), `# Rolled back to Gen ${options.fromGen} (${lastErrMsg.replace(/\n/g, ' ').slice(0, 180)})\n`, 'utf8');
    const rb = {
      seatId,
      channel: defaultSeatChannel(seatId),
      model: PARTICIPANTS[seatId].modelId,
      ok: false,
      rolledBack: true,
      changedCodeFiles: 0,
      changedCodeLines: 0,
      codePaths: [] as string[],
      expression: 'think' as Expression,
      summary: `赛前进化未过 CI 门禁，沿用 Gen ${options.fromGen} 稳定工作区：${lastErrMsg.slice(0, 120)}`,
      costUsd: 0,
      latencyMs: 0,
      files: baseInput.files,
      error: lastErrMsg.slice(0, 240),
    };
    await jsonFile(outPath, rb);
    return rb;
  };

  const evolvedRows = await Promise.all(SEAT_IDS.map(evolveOneSeat));
  await jsonFile(join(outGenDir, 'ci-behavior-gate.json'), {
    fromGen: options.fromGen,
    toGen: options.toGen,
    benchSeed: ciBenchSeed,
    baseline: ciBaseline,
    evaluations: ciLog,
  });

  const nextSeatRecords: Record<string, ScrimGenerationRecord['seats'][SeatId]> = {};
  for (const row of evolvedRows) {
    await writeWorkspaceToDir(join(outGenDir, 'seats', row.seatId), row.files);
    const diffs = computeWorkspaceDiffs(fromFiles[row.seatId], row.files);
    const specs = Object.keys(row.files)
      .filter((p) => p.startsWith('heroes/') && p.endsWith('.js'))
      .map((p) => p.slice(7, -3))
      .sort();
    nextSeatRecords[row.seatId] = {
      previousVersion: fromRecord.seats[row.seatId].version,
      version: workspaceVersion(row.files, 'v' + options.toGen),
      summary: row.summary,
      expression: row.expression,
      changedFiles: diffs,
      activeModuleCount: Object.keys(row.files).filter((p) => p.endsWith('.js')).length,
      specialistChampions: specs,
    };
  }

  const nextGenRecord = ScrimGenerationRecordSchema.parse({
    campaignId: CAMPAIGN_ID,
    generation: options.toGen,
    previousGeneration: options.fromGen,
    provider: 'external_api',
    evaluation,
    seats: nextSeatRecords,
  });
  await jsonFile(join(outGenDir, 'record.json'), nextGenRecord);

  const campaignJsonPath = join(CAMPAIGN_ROOT, 'campaign.json');
  if (existsSync(campaignJsonPath)) {
    const campObj = await readJson<Record<string, unknown>>(campaignJsonPath);
    if (typeof campObj.currentGeneration === 'number' && options.toGen > campObj.currentGeneration) {
      campObj.currentGeneration = options.toGen;
      campObj.updatedAt = new Date().toISOString();
      await jsonFile(campaignJsonPath, campObj);
    }
  }

  const evoMd: string[] = [
    `# Gen ${options.fromGen} → Gen ${options.toGen} 赛前十席全量代码进化实录（零行数枷锁 · 自主拆脚手架 + CI 门禁）`,
    ``,
    `| 席位 | 阵营 | 模型与通道 | 状态 | 改动文件数 / 行数 | 修改路径 | 选手进化摘要 |`,
    `| :---: | :---: | :--- | :---: | :---: | :--- | :--- |`,
  ];
  for (const r of evolvedRows) {
    evoMd.push(
      `| **${r.seatId}** | ${sideOf(r.seatId) === 'blue' ? 'USA' : 'CHN'} | \`${r.model}\` (\`${r.channel}\`) | ${r.rolledBack ? '⚠️ CI拦截沿用' : r.changedCodeFiles === 0 ? '✅ 零改动保稳' : '🔧 进化通过'} | \`${r.changedCodeFiles} 文件 / ${r.changedCodeLines} 行\` | \`${r.codePaths.join(', ') || '-'}\` | ${r.summary.replace(/\|/g, '｜')} |`,
    );
  }
  for (const r of evolvedRows) {
    if (r.changedCodeFiles > 0 && !r.rolledBack) {
      const dTxt = readFileSync(join(outGenDir, 'diffs', `${r.seatId}.diff`), 'utf8');
      evoMd.push(`\n---\n## ${r.seatId} (\`${r.model}\`) 代码进化 Diff\n\n\`\`\`diff\n${dTxt.trim()}\n\`\`\``);
    }
  }
  writeFileSync(join(outGenDir, 'pre-bo5-code-evolution-transcript.md'), evoMd.join('\n') + '\n', 'utf8');

  console.log(
    JSON.stringify({
      status: 'pre_bo5_evolve_published',
      fromGen: options.fromGen,
      toGen: options.toGen,
      evolvedSeats: evolvedRows.filter((r) => !r.rolledBack && r.changedCodeFiles > 0).map((r) => r.seatId),
      rolledBackSeats: evolvedRows.filter((r) => r.rolledBack).map((r) => r.seatId),
      outGenDir,
    }),
  );
}

const cmd = process.argv[2];
// Red Line 4: saved keys are read only after an explicit live-run opt-in.
if (cmd !== 'dry-run' && (process.argv.includes('--use-saved-credentials') || process.env.BO5_USE_SAVED_CREDENTIALS === '1'))
  loadSavedGatewayCredentialsIfUnset();
switch (cmd) {
  case 'dry-run':
    await cmdDryRun();
    break;
  case 'init':
    await cmdInit();
    break;
  case 'prepare': {
    const bo5 = roundArg();
    await withRoundLock(bo5, 'prepare', () => cmdPrepare(bo5));
    break;
  }
  case 'code-review':
    await cmdCodeReview(roundArg());
    break;
  case 'grand-finals-bo5': {
    const actionRaw = parseArg('action') ?? 'play-game';
    if (actionRaw !== 'play-game' && actionRaw !== 'intermission' && actionRaw !== 'repair-class2' && actionRaw !== 'finalize') {
      throw new RangeError(`Invalid --action "${actionRaw}" (expected play-game, intermission, repair-class2, or finalize)`);
    }
    const gen = await resolveTargetGen();
    const seriesId = parseArg('series') ?? `${CAMPAIGN_ID}-gen${gen}-grand-finals-bo5`;
    const gameRaw = parseArg('game');
    const afterGameRaw = parseArg('after-game');
    const seatRaw = parseArg('seat') as SeatId | undefined;
    const evidenceFile = parseArg('evidence-file');
    const seedRaw = parseArg('seed');
    const coinWinnerRaw = parseArg('coin-winner')?.toUpperCase();
    const coinWinner = coinWinnerRaw === 'USA' || coinWinnerRaw === 'CHN' ? coinWinnerRaw : undefined;
    const scrimHistory = resolveScrimHistoryCampaignIds(parseArg('scrim-history'));
    await cmdGrandFinalsBo5({
      action: actionRaw,
      seriesId,
      sourceGen: gen,
      ...(gameRaw !== undefined ? { gameNumber: Number(gameRaw) } : {}),
      ...(afterGameRaw !== undefined ? { afterGame: Number(afterGameRaw) } : {}),
      ...(seatRaw !== undefined ? { seatId: seatRaw } : {}),
      ...(evidenceFile !== undefined ? { evidenceFile } : {}),
      ...(seedRaw !== undefined ? { seedOverride: Number(seedRaw) } : {}),
      ...(coinWinner !== undefined ? { coinWinner } : {}),
      reuseCachedBp: process.argv.includes('--reuse-cached-bp'),
      bpOnly: process.argv.includes('--bp-only'),
      ...(parseArg('archive-reason') !== undefined ? { archiveReason: parseArg('archive-reason') } : {}),
      scrimHistory,
    });
    break;
  }
  case 'pre-bo5-evolve': {
    const fromGen = Number(parseArg('from-gen') ?? 43);
    const toGen = Number(parseArg('to-gen') ?? fromGen + 1);
    const fromSeries = parseArg('from-series') ?? `${CAMPAIGN_ID}-gen42-grand-finals-bo5`;
    await cmdPreBo5Evolve({ fromGen, toGen, fromSeries });
    break;
  }
  case 'evolve-coach-strategy': {
    const gen = Number(parseArg('gen') ?? 45);
    const fromSeries = parseArg('from-series') ?? `${CAMPAIGN_ID}-gen44-ci-grand-finals-bo5`;
    await cmdEvolveCoachStrategy({ gen, fromSeries });
    break;
  }
  case 'showcase-bo1': {
    const gen = await resolveTargetGen();
    const tag = parseArg('tag') ?? 'r1';
    const seedRaw = parseArg('seed');
    const scrimHistory = resolveScrimHistoryCampaignIds(parseArg('scrim-history'));
    const coinToss = process.argv.includes('--coin-toss');
    const coinWinnerRaw = parseArg('coin-winner')?.toUpperCase();
    const coinWinner = coinWinnerRaw === 'USA' || coinWinnerRaw === 'CHN' ? coinWinnerRaw : undefined;
    const scrimLab = process.argv.includes('--scrim-lab');
    const syncBaselineHotfixes = process.argv.includes('--sync-baseline-hotfixes');
    const reuseBp = process.argv.includes('--reuse-bp');
    const reuseBpFrom = parseArg('reuse-bp-from');
    const ledgerKindRaw = parseArg('ledger-kind');
    const ledgerKinds: readonly LedgerKind[] = ['showcase_bo1', 'local_scrim', 'counterfactual'];
    if (ledgerKindRaw && !ledgerKinds.includes(ledgerKindRaw as LedgerKind)) throw new RangeError('Invalid --ledger-kind ' + ledgerKindRaw);
    const blueSquadRaw = parseArg('blue-squad')?.toUpperCase();
    if (blueSquadRaw !== undefined && blueSquadRaw !== 'USA' && blueSquadRaw !== 'CHN') throw new RangeError('Invalid --blue-squad ' + blueSquadRaw);
    await cmdShowcaseBo1(gen, tag, showcaseBpMode(), seedRaw ? Number(seedRaw) : undefined, {
      scrimHistory,
      coinToss,
      coinWinner,
      scrimLab,
      syncBaselineHotfixes,
      reuseBp,
      reuseBpFrom,
      ledgerKind: ledgerKindRaw as LedgerKind | undefined,
      blueSquad: blueSquadRaw,
    });
    break;
  }
  case 'showcase-debrief': {
    const seriesId = parseArg('series');
    if (!seriesId) throw new RangeError('Missing --series <seriesId[,seriesId2,...]>');
    const gen = await resolveTargetGen();
    const syncBaselineHotfixes = process.argv.includes('--sync-baseline-hotfixes');
    const force = process.argv.includes('--force');
    await cmdShowcaseDebrief(seriesId, gen, { syncBaselineHotfixes, force });
    break;
  }
  case 'showcase-evolve': {
    const seriesId = parseArg('series');
    if (!seriesId) throw new RangeError('Missing --series <seriesId>');
    const gen = await resolveTargetGen();
    const seatArg = parseArg('seat');
    const seatList = seatArg
      ? seatArg
          .split(',')
          .map((s) => s.trim() as SeatId)
          .filter(Boolean)
      : undefined;
    if (seatList) {
      for (const s of seatList) {
        if (!SEAT_IDS.includes(s)) throw new RangeError('Invalid --seat: ' + s);
      }
    }
    const outGenRaw = parseArg('out-gen');
    const outGen = outGenRaw !== undefined ? Number(outGenRaw) : undefined;
    if (outGen !== undefined && (!Number.isSafeInteger(outGen) || outGen < 1)) {
      throw new RangeError('Invalid --out-gen: ' + outGenRaw);
    }
    const force = process.argv.includes('--force');
    await cmdShowcaseEvolve(seriesId, gen, seatList, { outGen, force });
    break;
  }
  case 'preflight': {
    const gen = await resolveTargetGen();
    const games = Number(parseArg('games') ?? 1);
    const minutes = Number(parseArg('minutes') ?? 14);
    const engine = createEngine();
    const [files, catalog] = await Promise.all([engine.files(CAMPAIGN_ID, gen), engine.catalog]);
    const report = await preflightTenSeatRoster({
      filesBySeat: files,
      catalog,
      games,
      maxTicks: Math.max(1200, Math.round(minutes * 60 * TICK_RATE_HZ)),
    });
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
    break;
  }
  case 'evolve-remote': {
    const seatArg = parseArg('seat') as SeatId | undefined;
    if (seatArg !== undefined && !SEAT_IDS.includes(seatArg)) throw new RangeError('Invalid --seat: ' + seatArg);
    const bo5 = roundArg();
    await withRoundLock(bo5, seatArg ? 'evolve-' + seatArg : 'evolve-remote', () => cmdEvolveRemote(bo5, seatArg ? [seatArg] : undefined));
    break;
  }
  case 'evolve-all': {
    const bo5 = roundArg();
    await withRoundLock(bo5, 'evolve-all', () => cmdEvolveRemote(bo5, SEAT_IDS));
    break;
  }
  case 'bootcamp': {
    const seatArg = parseArg('seat') as SeatId | undefined;
    if (seatArg !== undefined && !SEAT_IDS.includes(seatArg)) throw new RangeError('Invalid --seat: ' + seatArg);
    const bo5 = roundArg();
    await withRoundLock(bo5, seatArg ? 'bootcamp-' + seatArg : 'bootcamp-all', () =>
      cmdSpecialistBootcamp(bo5, seatArg ? [seatArg] : SEAT_IDS),
    );
    break;
  }
  case 'repair-seat': {
    const seatArg = parseArg('seat') as SeatId | undefined;
    if (!seatArg || !SEAT_IDS.includes(seatArg)) throw new RangeError('Missing or invalid --seat: ' + String(seatArg));
    const bo5 = roundArg();
    await withRoundLock(bo5, 'repair-' + seatArg, () => cmdRepairSeat(bo5, seatArg));
    break;
  }
  case 'repair-behavior': {
    const seatArg = parseArg('seat') as SeatId | undefined;
    if (!seatArg || !SEAT_IDS.includes(seatArg)) throw new RangeError('Missing or invalid --seat: ' + String(seatArg));
    const bo5 = roundArg();
    await withRoundLock(bo5, 'evolve-' + seatArg, () => process.argv.includes('--accept')
      ? acceptBehaviorRepair(bo5, seatArg)
      : cmdRepairBehavior(bo5, seatArg));
    break;
  }
  case 'repair-gen25':
  case 'install-sdk-slim':
  case 'install-closing': {
    const bo5 = roundArg();
    await withRoundLock(bo5, cmd, () => cmdInstallRosterUpdate(bo5, cmd));
    break;
  }
  case 'counterfactual': {
    await cmdCounterfactual(roundArg(), process.argv.includes('--closing'));
    break;
  }
  case 'evolve-b1-remote': {
    const bo5 = roundArg();
    await withRoundLock(bo5, 'evolve-B1', () => cmdEvolveRemote(bo5, ['B1']));
    break;
  }
  case 'validate-b1':
    await cmdValidateB1(
      roundArg(),
      parseArg('reply-file'),
      Number(parseArg('attempt') ?? 0),
      process.argv.includes('--rollback'),
      Number(parseArg('latency-ms') ?? 0),
    );
    break;
  case 'commit': {
    const bo5 = roundArg();
    await withRoundLock(bo5, 'commit', () => cmdCommit(bo5));
    break;
  }
  case 'benchmark':
    await cmdBenchmark(await resolveTargetGen(), process.argv.includes('--force'));
    break;
  case 'export-vault':
    await cmdExportVault();
    break;
  case 'summary':
    await cmdSummary();
    break;
  default:
    throw new Error(`Unknown command: ${String(cmd)}`);
}
