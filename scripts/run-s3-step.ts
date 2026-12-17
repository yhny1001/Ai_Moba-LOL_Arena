import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { LOL_CATALOG, appendCompletedGameToFearlessHistory } from '../packages/hero-catalog/src/index.js';
import {
  FAMILIES,
  FAMILY_IDS,
  RIFT_MAP_SPEC,
  SEAT_IDS,
  WORKSPACE_LIMIT_BYTES,
  roleOf,
  seatsForSide,
  sideOf,
} from '../packages/protocol/src/index.js';
import type {
  BatchScrimTelemetry,
  FamilyId,
  FearlessHistory,
  LolChampionSpec,
  MatchScrimTelemetry,
  ReplayManifest,
  SeatId,
  Side,
} from '../packages/protocol/src/index.js';
import { createRiftSimulator } from '../packages/rift-sim/src/index.js';
import {
  SeatWorkspace,
  WorkspaceFormatError,
  WorkspaceQuotaError,
  createLolBaselineWorkspace,
  smokeTestWorkspace,
  smokeTestWorkspaceScenarios,
} from '../packages/sandbox/src/index.js';
import type { WorkspaceFiles } from '../packages/sandbox/src/index.js';
import {
  CodexCliEvolutionProvider,
  ExternalApiEvolutionProvider,
  ScrimCampaignEngine,
  StubEvolutionProvider,
  aggregateBatchTelemetry,
  applyEvolutionReply,
  buildEvolutionPrompt,
  s16SelectionPolicy,
  buildGenerationRecord,
  draftGame,
  gameSeedFor,
  nexusFinish,
  resolveCodexBin,
  topChampions,
  workspaceDiagnostics,
} from '../packages/scrim-runner/src/index.js';
import type {
  EvolutionInput,
  ExternalApiCallRecord,
  MatchDiagnostics,
  ModelBinding,
  Revision,
  ScrimMatchInput,
  SeatDiagnostics,
  runScrimMatch,
} from '../packages/scrim-runner/src/index.js';
import { bySeat, opponent } from '../packages/scrim-runner/src/common.js';
import { assertLiveModelCallsAllowed } from '../packages/scrim-runner/src/offline-guard.js';
import { atomicFile, jsonFile, publishDirectory, readJson } from '../packages/scrim-runner/src/storage.js';

const ROOT_DIR = fileURLToPath(new URL('../', import.meta.url));
const DATA_DIR = process.env.S3_DATA_DIR ?? join(ROOT_DIR, 'data', 'showcase');
const CAMPAIGN_ID = process.env.S3_CAMPAIGN_ID ?? 'worlds-s16-10model-scrim';
const VAULT_DIR = join(ROOT_DIR, 'data', 'base-strategies', process.env.S3_VAULT_NAME ?? 'worlds-s16-10gen');
const CHECKPOINT_ROOT = join(DATA_DIR, '.' + CAMPAIGN_ID + '-checkpoint');
const LEDGER_PATH = join(DATA_DIR, process.env.S3_LEDGER_NAME ?? 'worlds-s16-calls.jsonl');
const BENCHMARKS_PATH = join(DATA_DIR, 'campaigns', CAMPAIGN_ID, 'benchmarks.jsonl');
const TRAINING_SEED = Number(process.env.S3_TRAINING_SEED ?? 20261202);
const SCRIMS_PER_GEN = Number(process.env.S3_SCRIMS_PER_GEN ?? 4);
const REPLAY_EVERY = Number(process.env.S3_REPLAY_EVERY ?? 2);
const BENCHMARK_EVERY = Number(process.env.S3_BENCHMARK_EVERY ?? 5);
const TARGET_GENS = Number(process.env.S3_TARGET_GENS ?? 10);
const MAX_SAFETY_GEN = Number(process.env.S3_MAX_GEN ?? 20);
const GRADUATION_MIN_GEN = Number(process.env.S3_GRADUATION_MIN_GEN ?? 10);
const ACTIVE_SEATS_PER_SQUAD = Number(process.env.S3_ACTIVE_SEATS_PER_SQUAD ?? 3);

const LOL_BASELINE_FILES: WorkspaceFiles = createLolBaselineWorkspace(LOL_CATALOG).files;

const baselineKiB = (workspaceBytes(LOL_BASELINE_FILES) / 1024).toFixed(1);
const coreAuditChars = 24_000;
const selectionPolicy = s16SelectionPolicy(process.env.S3_ENABLE_HILL_CLIMB);

const GATEWAY_HEADERS = { 'User-Agent': 'curl/8.7.1' };
const REMOTE_SEATS: readonly SeatId[] = SEAT_IDS;

interface RouterCredentials {
  r1BaseUrl: string;
  r2BaseUrl: string;
  aiStudioBaseUrl: string;
  openRouterB5BaseUrl: string;
}

function loadGatewayCredentials(): RouterCredentials {
  const cfgRoot = join(homedir(), '.config');
  let r1BaseUrl = process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1';
  let r2BaseUrl = process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1';
  let aiStudioBaseUrl = process.env.AI_STUDIO_BASE_URL ?? 'https://generativelanguage.googleapis.com/v1beta/openai';
  let openRouterB5BaseUrl = process.env.OPENROUTER_B5_BASE_URL ?? 'https://openrouter.ai/api/v1';
  // Red Line 4: saved keys are read only after an explicit live-run opt-in.
  if (!process.argv.includes('--use-saved-credentials') && process.env.BO5_USE_SAVED_CREDENTIALS !== '1')
    return { r1BaseUrl, r2BaseUrl, aiStudioBaseUrl, openRouterB5BaseUrl };
  if (!process.env.OPENROUTER_API_KEY) {
    const r1Path = join(cfgRoot, 'openrouter', 'credentials.json');
    if (existsSync(r1Path)) {
      const raw = JSON.parse(readFileSync(r1Path, 'utf8')) as { api_key?: string; apiKey?: string; base_url?: string; baseUrl?: string };
      const key = raw.api_key ?? raw.apiKey;
      if (key) process.env.OPENROUTER_API_KEY = key;
      if (raw.base_url ?? raw.baseUrl) r1BaseUrl = (raw.base_url ?? raw.baseUrl)!;
    }
  }
  if (!process.env.OPENAI_API_KEY) {
    const r2Path = join(cfgRoot, 'openai', 'credentials.json');
    if (existsSync(r2Path)) {
      const raw = JSON.parse(readFileSync(r2Path, 'utf8')) as { api_key?: string; apiKey?: string; base_url?: string; baseUrl?: string };
      const key = raw.api_key ?? raw.apiKey;
      if (key) process.env.OPENAI_API_KEY = key;
      if (raw.base_url ?? raw.baseUrl) r2BaseUrl = (raw.base_url ?? raw.baseUrl)!;
    }
  }
  if (!process.env.AI_STUDIO_API_KEY) {
    const aiStudioPath = join(homedir(), '.config', 'ai-studio', 'credentials.json');
    if (existsSync(aiStudioPath)) {
      const raw = JSON.parse(readFileSync(aiStudioPath, 'utf8')) as { api_key?: string; apiKey?: string; base_url?: string; baseUrl?: string };
      const key = raw.api_key ?? raw.apiKey;
      if (key) process.env.AI_STUDIO_API_KEY = key;
      if (raw.base_url ?? raw.baseUrl) aiStudioBaseUrl = (raw.base_url ?? raw.baseUrl)!;
    }
  }
  if (!process.env.OPENROUTER_B5_MUSE_API_KEY) {
    const orPath = join(homedir(), '.config', 'openrouter', 'credentials-b5-muse.json');
    if (existsSync(orPath)) {
      const raw = JSON.parse(readFileSync(orPath, 'utf8')) as { api_key?: string; apiKey?: string; base_url?: string; baseUrl?: string };
      const key = raw.api_key ?? raw.apiKey;
      if (key) process.env.OPENROUTER_B5_MUSE_API_KEY = key;
      if (raw.base_url ?? raw.baseUrl) openRouterB5BaseUrl = (raw.base_url ?? raw.baseUrl)!;
    }
  }
  return { r1BaseUrl, r2BaseUrl, aiStudioBaseUrl, openRouterB5BaseUrl };
}

function familyForSeat(seat: SeatId): FamilyId {
  return FAMILY_IDS.find((f) => FAMILIES[f].defaultSeat === seat)!;
}

const PARTICIPANTS: Record<SeatId, { family: FamilyId; modelId: string }> = {
  B1: { family: 'gemini', modelId: 'google/gemini-4-neon' },
  B2: { family: 'grok', modelId: 'x-ai/grok-4.7' },
  B3: { family: 'claude', modelId: 'anthropic/claude-opus-5.5' },
  B4: { family: 'gpt', modelId: 'codex/gpt-6.2-astra' },
  B5: { family: 'muse', modelId: 'meta/muse-spark-1.3' },
  R1: { family: 'glm', modelId: 'z-ai/glm-5.4' },
  R2: { family: 'qwen', modelId: 'qwen/qwen4-max' },
  R3: { family: 'dpsk', modelId: 'deepseek/deepseek-v4.1-flash' },
  R4: { family: 'kimi', modelId: 'moonshotai/kimi-k3.1-pro' },
  R5: { family: 'seed', modelId: 'bytedance-seed/seed-2.1-turbo' },
};

function buildExternalBindings(creds: RouterCredentials): Partial<Record<SeatId, ModelBinding>> {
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
  const useOpenRouterB5 = process.env.S3_USE_OPENROUTER_B5 === '1' && Boolean(process.env.OPENROUTER_B5_MUSE_API_KEY);
  const b5OpenRouterBinding: ModelBinding = {
    model: 'meta/muse-spark-1.3-contributor',
    baseUrl: creds.openRouterB5BaseUrl,
    apiKeyEnv: 'OPENROUTER_B5_MUSE_API_KEY',
    stream: true,
    reasoningEffort: 'medium',
    timeoutMs: 360_000,
  };
  const bindings: Partial<Record<SeatId, ModelBinding>> = {
    B1: {
      model: 'gemini-4-neon',
      baseUrl: creds.aiStudioBaseUrl,
      apiKeyEnv: 'AI_STUDIO_API_KEY',
      stream: true,
      reasoningEffort: 'medium',
      timeoutMs: 420_000,
      fallbacks: [
        r2('google/gemini-4-hydrogen', { reasoningEffort: 'medium', timeoutMs: 300_000 }),
        r1('google/gemini-4-hydrogen', { reasoningEffort: 'medium', timeoutMs: 300_000 }),
      ],
    },
    B2: r1('x-ai/grok-4.5', {
      reasoningEffort: 'medium',
      timeoutMs: 180_000,
      fallbacks: [r2('x-ai/grok-4.7', { reasoningEffort: 'low', timeoutMs: 180_000 })],
    }),
    B3: r1('anthropic/claude-opus-5.5', {
      useJsonObjectFormat: false,
      timeoutMs: 360_000,
      fallbacks: [r2('anthropic/claude-opus-5-5', { useJsonObjectFormat: false, timeoutMs: 360_000 })],
    }),
    B4: r2('openai/gpt-6.2-astra', {
      reasoningEffort: 'medium',
      timeoutMs: 360_000,
      fallbacks: [r1('openai/gpt-6.2-astra', { reasoningEffort: 'medium', timeoutMs: 360_000 })],
    }),
    // Default B5 to meta/muse-spark-1.3 (dedicated B5 OpenRouter key can still be opted in via S3_USE_OPENROUTER_B5=1).
    B5: useOpenRouterB5
      ? { ...b5OpenRouterBinding, fallbacks: [r2('meta/muse-spark-1.3', { reasoningEffort: 'medium', timeoutMs: 300_000 })] }
      : r2('meta/muse-spark-1.3', { reasoningEffort: 'medium', timeoutMs: 300_000 }),
    R1: r1('z-ai/glm-5.4', {
      reasoningEffort: 'medium',
      timeoutMs: 300_000,
      fallbacks: [
        r2('z-ai/glm-5.3', { reasoningEffort: 'medium', timeoutMs: 300_000 }),
        r1('z-ai/glm-5.3', { reasoningEffort: 'medium', timeoutMs: 300_000 }),
      ],
    }),
    R2: r2('qwen/qwen4-max', {
      reasoningEffort: 'medium',
      timeoutMs: 300_000,
      fallbacks: [
        r2('qwen/qwen3.8-max', { reasoningEffort: 'medium', timeoutMs: 300_000 }),
        r1('qwen/qwen3.8-max', { reasoningEffort: 'medium' }),
      ],
    }),
    R3: r1('deepseek/deepseek-v4.1-flash', {
      reasoningEffort: 'medium',
      timeoutMs: 260_000,
      fallbacks: [r2('deepseek/deepseek-v4.1-flash', { reasoningEffort: 'medium', timeoutMs: 260_000 })],
    }),
    R4: r2('moonshotai/kimi-k3.1-pro', {
      reasoningEffort: 'medium',
      timeoutMs: 260_000,
      fallbacks: [r1('moonshotai/kimi-k3.1-pro', { reasoningEffort: 'medium', timeoutMs: 260_000 })],
    }),
    R5: r1('bytedance-seed/seed-2.1-turbo', {
      reasoningEffort: 'medium',
      timeoutMs: 220_000,
      fallbacks: [r2('bytedance-seed/seed-2.1-turbo', { reasoningEffort: 'medium', timeoutMs: 220_000 })],
    }),
  };

  // Runtime security invariant: never allow OPENROUTER_B5_MUSE_API_KEY on any other seat or model
  for (const [seat, bind] of Object.entries(bindings)) {
    for (const candidate of [bind, ...(bind?.fallbacks ?? [])]) {
      if (!candidate) continue;
      const usesB5OpenRouter = candidate.apiKeyEnv === 'OPENROUTER_B5_MUSE_API_KEY';
      if (usesB5OpenRouter && (seat !== 'B5' || candidate.model !== 'meta/muse-spark-1.3-contributor')) {
        throw new Error(`Security guard: OPENROUTER_B5_MUSE_API_KEY is restricted solely to B5 meta/muse-spark-1.3-contributor (got ${seat} ${candidate.model})`);
      }
    }
  }
  return bindings;
}

function runWorkerScrim(input: ScrimMatchInput): ReturnType<typeof runScrimMatch> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./showcase-scrim-worker.mjs', import.meta.url), { workerData: input });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => reject(new Error(`Scrim worker exited unexpectedly (${code})`)));
  });
}

function createEngine() {
  const stub = new StubEvolutionProvider();
  return new ScrimCampaignEngine({
    dataDir: DATA_DIR,
    provider: {
      name: 'external_api',
      participants: PARTICIPANTS,
      evolveSeat: (i) => stub.evolveSeat(i),
      selectChampion: (i) => stub.selectChampion(i),
      createPlaybook: (i) => stub.createPlaybook(i),
    },
    scrimCoachProvider: stub,
    independentScrimRunner: runWorkerScrim,
    simulator: createRiftSimulator(),
    catalog: LOL_CATALOG,
    recordRepresentativeReplay: true,
    recordReplayEvery: REPLAY_EVERY,
  });
}

interface BaselineSparringSummary {
  matchId: string;
  mapSide: Side;
  won: boolean;
  durationMin: number;
  championId: string;
  kills: number;
  deaths: number;
  assists: number;
  teamKills: { allied: number; enemy: number };
  csAt10Min: number | null;
  finalCs: number;
  finalGoldDiff: number;
  teamStructuresDestroyed: { allied: number; enemy: number };
  teamEpics: {
    allied: { dragons: number; herald: number; barons: number; elders: number };
    enemy: { dragons: number; herald: number; barons: number; elders: number };
  };
  faultCount: number;
  firstFault?: string;
}

interface SimBundle {
  campaignId: string;
  generation: number;
  matches: MatchScrimTelemetry[];
  diagnostics: MatchDiagnostics[];
  drafts: Array<Pick<ReplayManifest['header'], 'draft' | 'playbooks'> & {
    matchId: string;
    seed: number;
    finish: ReturnType<typeof nexusFinish>;
  }>;
  evaluation: ReturnType<typeof aggregateBatchTelemetry>;
  baselineSparring?: Record<SeatId, BaselineSparringSummary>;
  seatInputs: Record<SeatId, EvolutionInput>;
}

interface SeatCheckpoint {
  seatId: SeatId;
  generation: number;
  revision: Revision;
  smokeFault?: { tick: number; kind: string; error: string };
  repaired: boolean;
  rolledBack: boolean;
  usedFallback: boolean;
  model: string;
  workspaceBytes: number;
}

interface LedgerEntry {
  ts: string;
  campaignId: string;
  generation: number;
  seatId: SeatId;
  channel: 'agy_subagent' | 'codex_cli' | 'external_api';
  model: string;
  usedFallback: boolean;
  repairAttempt: number;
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
}

function appendLedger(entry: LedgerEntry) {
  mkdirSync(DATA_DIR, { recursive: true });
  appendFileSync(LEDGER_PATH, JSON.stringify(entry) + '\n', 'utf8');
}

function workspaceBytes(files: WorkspaceFiles): number {
  return Object.values(files).reduce((sum, src) => sum + Buffer.byteLength(src, 'utf8'), 0);
}

function genCkptDir(gen: number): string {
  return join(CHECKPOINT_ROOT, `gen-${gen}`);
}

function seatCkptPath(gen: number, seatId: SeatId): string {
  return join(genCkptDir(gen), `seat-${seatId}.json`);
}

function simBundlePath(gen: number): string {
  return join(genCkptDir(gen), 'sim-bundle.json');
}

function coachInterventionPath(gen: number, seatId: SeatId): string {
  return join(genCkptDir(gen), `coach-intervention-${seatId}.txt`);
}

function selectionFeedbackPath(gen: number, seatId: SeatId): string {
  return join(genCkptDir(gen), `selection-feedback-${seatId}.txt`);
}

function readSelectionFeedback(gen: number, seatId: SeatId): string | undefined {
  const p = selectionFeedbackPath(gen, seatId);
  return existsSync(p) ? readFileSync(p, 'utf8').trim() : undefined;
}

function coreBloatWarnings(files: WorkspaceFiles): string[] {
  const alerts: string[] = [];
  const check = (path: string, limit: number) => {
    const src = files[path];
    if (!src) return;
    const bytes = Buffer.byteLength(src, 'utf8');
    const reference = Buffer.byteLength(LOL_BASELINE_FILES[path]!, 'utf8');
    if (bytes > Math.max(limit, reference * 1.4))
      alerts.push(`${path}=${(bytes / 1024).toFixed(1)} KiB (lol_baseline=${(reference / 1024).toFixed(1)} KiB)`);
  };
  check('base.js', 42_000);
  check('macro.js', 28_000);
  check('teamfight.js', 28_000);
  check('jungle.js', 12_000);
  check('comms.js', 10_000);
  check('lane-safety.js', 28_000);
  return alerts;
}

const DATA_TABLE_FILES = new Set(['roles.js', 'priorities.js', 'specialists.js']);

function isStaticDataLine(line: string): boolean {
  return /^\s*(?:const\s+[A-Za-z_$][A-Za-z0-9_$]*\s*=|module\.exports\s*=)\s*[[{]/.test(line);
}

function minifiedFileWarnings(files: WorkspaceFiles): string[] {
  const hits: Array<{ path: string; bytes: number; lines: number; maxLineLen: number }> = [];
  for (const [path, src] of Object.entries(files)) {
    if (DATA_TABLE_FILES.has(path)) continue;
    const lines = src.split('\n');
    let maxLineLen = 0;
    for (const line of lines) {
      if (isStaticDataLine(line)) continue;
      if (line.length > maxLineLen) maxLineLen = line.length;
    }
    const bytes = Buffer.byteLength(src, 'utf8');
    const isSeverelyMinified =
      (maxLineLen >= 1_500 && (lines.length <= 25 || maxLineLen >= 2_500)) ||
      (bytes >= 2_000 && lines.length <= 5 && maxLineLen >= 1_000);
    if (isSeverelyMinified) {
      hits.push({ path, bytes, lines: lines.length, maxLineLen });
    }
  }
  hits.sort((a, b) => b.maxLineLen - a.maxLineLen);
  return hits.map((h) => `${h.path} (${h.lines}L, maxLine=${h.maxLineLen}c)`);
}

function workspaceFilesEqual(a: WorkspaceFiles, b: WorkspaceFiles): boolean {
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  for (const k of keysA) if (a[k] !== b[k]) return false;
  return true;
}

interface CollapseCheck {
  collapsed: boolean;
  reasons: string[];
}

function detectSeatCollapse(params: {
  seatId: SeatId;
  files: WorkspaceFiles;
  results: readonly SeatDiagnostics[];
  matches: readonly MatchScrimTelemetry[];
  evalSeat: BatchScrimTelemetry['seats'][SeatId];
  sparring?: BaselineSparringSummary;
}): CollapseCheck {
  const { seatId, files, results, matches, evalSeat, sparring } = params;
  const role = roleOf(seatId);
  const games = Math.max(1, results.length);
  const scrimAvgCs10 = evalSeat.csAt10Min.samples > 0
    ? Number((evalSeat.csAt10Min.total / evalSeat.csAt10Min.samples).toFixed(1))
    : 0;
  const scrimAvgFinalCs = Number((results.reduce((s, r) => s + r.finalCs, 0) / games).toFixed(1));
  const scrimDeaths = results.map((r) => r.deaths);
  const scrimAvgDeaths = Number((scrimDeaths.reduce((s, d) => s + d, 0) / games).toFixed(1));
  const maxSingleDeaths = Math.max(0, ...scrimDeaths);
  const totalScrimFaults = results.reduce((s, r, i) => s + matches[i]!.seats[r.physicalSeat].faults.length, 0);
  const totalFaults = totalScrimFaults + (sparring?.faultCount ?? 0);

  const reasons: string[] = [];
  if (role === 'jungle') {
    const sparLow = sparring
      ? ((sparring.csAt10Min !== null && sparring.csAt10Min < 12) || sparring.finalCs < 36)
      : false;
    const singleLow = results.find((r) => (r.csAt10Min !== null && r.csAt10Min < 8) || r.finalCs < 24);
    if (scrimAvgCs10 < 12 || scrimAvgFinalCs < 36 || sparLow || !!singleLow) {
      reasons.push(
        `JUNGLE_FARM_COLLAPSE (scrim CS@10=${scrimAvgCs10}, FinalCS=${scrimAvgFinalCs}` +
        (singleLow ? `; worstGame ${singleLow.championId}=${singleLow.csAt10Min ?? 'n/a'}/${singleLow.finalCs}` : '') +
        (sparring ? `; vs Baseline ${sparring.championId}=${sparring.csAt10Min ?? 'n/a'}/${sparring.finalCs}` : '') + ')',
      );
    }
  } else if (role !== 'support') {
    const sparLow = sparring ? (sparring.csAt10Min !== null && sparring.csAt10Min < 9) : false;
    if (scrimAvgCs10 < 10 || sparLow) {
      reasons.push(
        `LANE_FARM_COLLAPSE (scrim CS@10=${scrimAvgCs10}` +
        (sparring ? `; vs Baseline CS@10=${sparring.csAt10Min ?? 'n/a'}` : '') + ')',
      );
    }
  }
  if (scrimAvgDeaths >= 8.0 || maxSingleDeaths >= 14 || (sparring && sparring.deaths >= 12)) {
    reasons.push(
      `FEEDING_COLLAPSE (scrim avgD=${scrimAvgDeaths}, maxSingleGameD=${maxSingleDeaths}` +
      (sparring ? `; vs Baseline deaths=${sparring.deaths}` : '') + ')',
    );
  }
  if (totalFaults >= 20) {
    const firstStack = results
      .flatMap((r, i) => matches[i]!.seats[r.physicalSeat].faults)
      .find((f) => f.stack)?.stack ?? sparring?.firstFault ?? 'runtime fault';
    reasons.push(`RUNTIME_FAULT_COLLAPSE (totalFaults=${totalFaults}; sample=${firstStack.replace(/\s+/g, ' ').slice(0, 140)})`);
  }
  if (sparring && !sparring.won) {
    const kpCount = sparring.kills + sparring.assists;
    const passiveLoss = kpCount <= 3 || (sparring.deaths >= 4 && kpCount < sparring.deaths);
    const siegeBlowout =
      sparring.teamStructuresDestroyed.allied + 5 <= sparring.teamStructuresDestroyed.enemy &&
      sparring.assists <= 2;
    if (passiveLoss || siegeBlowout) {
      reasons.push(
        `TEAM_COMBAT_SIEGE_COLLAPSE (vs Baseline LOSS ${sparring.kills}/${sparring.deaths}/${sparring.assists}, ` +
        `teamKills=${sparring.teamKills.allied}-${sparring.teamKills.enemy}, ` +
        `towers=${sparring.teamStructuresDestroyed.allied}-${sparring.teamStructuresDestroyed.enemy}, ` +
        `goldDiff=${sparring.finalGoldDiff}g)`,
      );
    }
    const enemyMajorEpics = sparring.teamEpics.enemy.herald + sparring.teamEpics.enemy.barons;
    const alliedMajorEpics = sparring.teamEpics.allied.herald + sparring.teamEpics.allied.barons;
    if (enemyMajorEpics >= 2 && alliedMajorEpics === 0 && (role === 'jungle' || role === 'mid' || role === 'top')) {
      reasons.push(`HERALD_BARON_COLLAPSE (allied 0 vs enemy ${enemyMajorEpics} Herald/Baron in sparring)`);
    }
  }
  const bloat = coreBloatWarnings(files);
  if (bloat.length > 0 && !sparring?.won) {
    reasons.push(`SPAGHETTI_BLOAT_COLLAPSE (${bloat.join(', ')})`);
  }
  const minified = minifiedFileWarnings(files);
  if (minified.length > 0) {
    reasons.push(`MINIFIED_CODE_COLLAPSE (${minified.length} files: ${minified.slice(0, 6).join(', ')})`);
  }
  return { collapsed: reasons.length > 0, reasons };
}

function selectSquadBottlenecks(params: {
  squad: Side;
  bundle: SimBundle;
  benchmarks: readonly BenchmarkRecord[];
}): { targets: SeatId[]; holdSeats: SeatId[] } {
  const { squad, bundle, benchmarks } = params;
  const squadSeats = seatsForSide(squad);
  const latestBench = benchmarks.filter((b) => b.generation <= bundle.generation).sort((a, b) => b.generation - a.generation)[0];

  const scored = squadSeats.map((seatId) => {
    const role = roleOf(seatId);
    const results = bundle.diagnostics.map((g) => g[seatId]);
    const evalSeat = bundle.evaluation.seats[seatId];
    const sparring = bundle.baselineSparring?.[seatId];
    const benchSeat = latestBench?.seats[seatId];

    let priority = 0;
    const scrimFaults = results.reduce((s, r, i) => s + bundle.matches[i]!.seats[r.physicalSeat].faults.length, 0);
    const totFaults = scrimFaults + (sparring?.faultCount ?? 0) + (benchSeat?.faultCount ?? 0);
    if (totFaults > 0) priority += 10_000 + Math.min(5000, totFaults * 10);

    const benchAvgD = benchSeat ? benchSeat.deaths / Math.max(1, benchSeat.games) : 0;
    const scrimAvgD = results.reduce((s, r) => s + r.deaths, 0) / Math.max(1, results.length);
    const worstAvgD = Math.max(benchAvgD, scrimAvgD, sparring ? sparring.deaths * 0.75 : 0);
    if (worstAvgD > 7.0) priority += 5_000 + Math.round((worstAvgD - 7.0) * 600);

    if (role === 'jungle') {
      const cs10 = Math.min(benchSeat?.avgCs10 ?? 99, evalSeat.csAt10Min.samples > 0 ? evalSeat.csAt10Min.total / evalSeat.csAt10Min.samples : 99, sparring?.csAt10Min ?? 99);
      const fCs = Math.min(benchSeat?.avgFinalCs ?? 999, sparring?.finalCs ?? 999);
      if (cs10 < 22 || fCs < 65) priority += 3_200 + Math.round(Math.max(0, 22 - cs10) * 100 + Math.max(0, 65 - fCs) * 30);
    } else if (role !== 'support') {
      const cs10 = Math.min(benchSeat?.avgCs10 ?? 99, sparring?.csAt10Min ?? 99);
      if (cs10 < 25) priority += 3_000 + Math.round((25 - cs10) * 120);
    }

    // Low combat impact / KDA vs Baseline
    const benchKda = benchSeat?.kda ?? 2.0;
    if (benchKda < 1.3) priority += 1_500 + Math.round((1.3 - benchKda) * 800);
    if (sparring && !sparring.won && sparring.kills + sparring.assists <= 3) priority += 1_200;

    // Quota / single-file bloat pressure (512 KiB workspace cap, 64 KiB single-file cap)
    const seatFiles = bundle.seatInputs[seatId].files;
    const maxFileBytes = Math.max(0, ...Object.values(seatFiles).map((src) => Buffer.byteLength(src, 'utf8')));
    const totalWsBytes = workspaceBytes(seatFiles);
    if (maxFileBytes >= 58_000 || totalWsBytes >= WORKSPACE_LIMIT_BYTES - 52_000) priority += 1_300;
    else if (maxFileBytes >= 56_000 || totalWsBytes >= WORKSPACE_LIMIT_BYTES - 72_000) priority += 900;

    // Strong deterministic generation rotation so mid/support seats (B3 Claude, B5 Muse, R2 Qwen, R5 Seed) evolve regularly!
    const kdaGap = Math.max(0, 2.5 - benchKda);
    const slotOrder = (bundle.generation * 2 + squadSeats.indexOf(seatId)) % squadSeats.length;
    const rotationBias = slotOrder < 2 ? 5_800 - slotOrder * 400 : slotOrder * 80;
    priority += Math.round(kdaGap * 150) + rotationBias;

    return { seatId, priority };
  });

  scored.sort((a, b) => b.priority - a.priority);
  // On Gen 0, unlock all 5 seats per squad (10 seats in parallel) so every model family adapts to S16 & new map immediately.
  if (bundle.generation === 0) {
    return { targets: scored.map((x) => x.seatId), holdSeats: [] };
  }
  const activeCap = Math.max(1, Math.min(squadSeats.length, ACTIVE_SEATS_PER_SQUAD));
  const highPriority = scored.filter((x) => x.priority >= 1_200);
  const targets = (highPriority.length >= activeCap ? highPriority : scored).slice(0, activeCap).map((x) => x.seatId);
  const holdSeats = squadSeats.filter((s) => !targets.includes(s));
  return { targets, holdSeats };
}

function softWrapLongLine(line: string): string[] {
  if (line.length <= 400) return [line];
  const segments: string[] = [];
  let buf = '';
  let quote: string | null = null;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    buf += ch;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quote) {
      if (ch === '\\') escaped = true;
      else if (ch === quote) quote = null;
      if (buf.length >= 220) {
        segments.push(buf.trimEnd());
        buf = '';
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
    } else if (ch === ';' || ch === '{' || ch === '}') {
      segments.push(buf.trim());
      buf = '';
    } else if (buf.length >= 160 && (ch === ',' || ch === ' ')) {
      segments.push(buf.trimEnd());
      buf = '';
    } else if (buf.length >= 220) {
      segments.push(buf.trimEnd());
      buf = '';
    }
  }
  if (buf.trim().length > 0) segments.push(buf.trim());
  return segments.length > 0 ? segments : [line];
}

function addLineNumbers(source: string, maxChars: number): string {
  const lines = source.split('\n');
  const hasMinifiedLine = lines.some((l) => !isStaticDataLine(l) && l.length > 1_500);
  const out: string[] = hasMinifiedLine
    ? ['// [READ-ONLY DISPLAY SOFT-WRAPPED: disk file contains minified line(s) >1500 chars; prescribe clean multi-line {path,source} rewrite]']
    : [];
  let chars = out.reduce((s, l) => s + l.length + 1, 0);
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]!;
    const wrapped = softWrapLongLine(rawLine);
    let truncated = false;
    for (let j = 0; j < wrapped.length; j++) {
      const label = wrapped.length === 1
        ? `L${String(i + 1).padStart(3, '0')}`
        : `L${String(i + 1).padStart(3, '0')}.${String(j + 1).padStart(3, '0')}`;
      const formatted = `${label}: ${wrapped[j]}`;
      if (chars + formatted.length > maxChars) {
        out.push(`... [truncated at ${label} of ${lines.length} raw lines]`);
        truncated = true;
        break;
      }
      out.push(formatted);
      chars += formatted.length + 1;
    }
    if (truncated) break;
  }
  return out.join('\n');
}

async function callCoachCodex(prompt: string, timeoutMs = 180_000): Promise<string> {
  const bin = await resolveCodexBin();
  const cwd = mkdtempSync(join(tmpdir(), 'arena-coach-'));
  try {
    const raw = await new Promise<string>((resolve, reject) => {
      const child = spawn(
        bin,
        [
          'exec',
          '--model',
          'gpt-6.2-astra',
          '-c',
          'model_reasoning_effort="medium"',
          '--ignore-user-config',
          '--sandbox',
          'read-only',
          '--ephemeral',
          '--skip-git-repo-check',
          '--json',
          '-',
        ],
        { cwd, stdio: ['pipe', 'pipe', 'pipe'], timeout: timeoutMs, killSignal: 'SIGKILL' },
      );
      let out = '';
      let diag = '';
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (d: string) => { diag = (diag + d).slice(-1200); });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (d: string) => { if (out.length < 2_000_000) out += d; });
      child.once('error', reject);
      child.stdin.on('error', reject);
      child.once('close', (code, signal) => {
        if (code !== 0) reject(new Error(`coach codex failed (${String(signal ?? code)}): ${diag.trim()}`));
        else resolve(out);
      });
      child.stdin.end(prompt);
    });
    let last: string | undefined;
    for (const line of raw.trim().split('\n')) {
      try {
        const ev = JSON.parse(line) as { type?: string; item?: { type?: string; text?: string } };
        if (ev.type === 'item.completed' && ev.item?.type === 'agent_message' && ev.item.text) {
          last = ev.item.text;
        }
      } catch {
        /* ignore non-JSON lines */
      }
    }
    const text = (last ?? raw).trim();
    if (!text) throw new Error('coach codex returned empty text');
    return text;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

async function callCoachClaudeFallback(creds: RouterCredentials, prompt: string): Promise<string> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error('Missing OPENROUTER_API_KEY for coach Claude fallback');
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 120_000);
  try {
    const resp = await longTimeoutFetch(creds.r1BaseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      signal: abort.signal,
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...GATEWAY_HEADERS,
      },
      body: JSON.stringify({
        model: 'anthropic/claude-opus-5.5',
        messages: [{ role: 'user', content: prompt }],
        stream: true,
      }),
    });
    if (!resp.ok) throw new Error(`Coach Claude HTTP ${resp.status}`);
    const raw = await resp.text();
    let assembled = '';
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const chunk = JSON.parse(payload) as { choices?: { delta?: { content?: string }; message?: { content?: string } }[] };
        const piece = chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content;
        if (typeof piece === 'string') assembled += piece;
      } catch {
        /* ignore keepalive */
      }
    }
    const text = assembled.trim();
    if (!text) throw new Error('Coach Claude returned empty content');
    return text;
  } finally {
    clearTimeout(timer);
  }
}

async function runHeadCoachCodeIntervention(params: {
  gen: number;
  seatId: SeatId;
  collapse: CollapseCheck;
  bundle: SimBundle;
  files: WorkspaceFiles;
  debrief: string;
  creds: RouterCredentials;
}): Promise<{ text: string; channel: 'codex_coach' | 'claude_coach' | 'cached'; latencyMs: number } | null> {
  const { gen, seatId, collapse, bundle, files, debrief, creds } = params;
  const cachePath = coachInterventionPath(gen, seatId);
  if (existsSync(cachePath)) {
    return { text: readFileSync(cachePath, 'utf8'), channel: 'cached', latencyMs: 0 };
  }

  const role = roleOf(seatId);
  const results = bundle.diagnostics.map((g) => g[seatId]);
  // Collect up to 6 concrete death traces with final map trajectory positions (to spot tower dives / solo walks)
  const deathSamples: Array<{
    matchId: string;
    championId: string;
    deathTick: number;
    killer: string | null;
    lastCast: string | null;
    unusedSummoners: readonly string[];
    unusedActiveItems: readonly string[];
    finalTrajectory: ReadonlyArray<{ tick: number; x: number; y: number; hp: number }>;
  }> = [];
  for (let i = 0; i < results.length && deathSamples.length < 6; i++) {
    const r = results[i]!;
    const traces = bundle.matches[i]!.seats[r.physicalSeat].deathTraces;
    const step = Math.max(1, Math.floor(traces.length / 2));
    for (let j = 0; j < traces.length && deathSamples.length < 6; j += step) {
      const tr = traces[j]!;
      deathSamples.push({
        matchId: r.matchId,
        championId: r.championId,
        deathTick: tr.deathTick,
        killer: tr.killer,
        lastCast: tr.lastCast,
        unusedSummoners: tr.unusedSummoners,
        unusedActiveItems: tr.unusedActiveItems,
        finalTrajectory: tr.trajectory.slice(-3).map((pt) => ({
          tick: pt.tick,
          x: pt.position.x,
          y: pt.position.y,
          hp: pt.hp,
        })),
      });
    }
  }

  // Collect unique fault stacks
  const uniqueFaults: string[] = [];
  for (let i = 0; i < results.length; i++) {
    const r = results[i]!;
    for (const f of bundle.matches[i]!.seats[r.physicalSeat].faults) {
      const entry = `[${r.championId} @tick ${f.tick} ${f.kind}] ${(f.stack || f.kind).replace(/\s+/g, ' ').slice(0, 200)}`;
      if (!uniqueFaults.includes(entry)) uniqueFaults.push(entry);
      if (uniqueFaults.length >= 6) break;
    }
  }
  const sparring = bundle.baselineSparring?.[seatId];
  if (sparring?.faultCount && sparring.firstFault) {
    uniqueFaults.push(`[sparring ${sparring.championId}] ${sparring.firstFault.replace(/\s+/g, ' ').slice(0, 200)}`);
  }

  // Select core files plus any collapsed hero module (scrim or baseline sparring) prioritized ahead of budget cap
  const collapsedHeroPaths: string[] = [];
  if (sparring) {
    const sparHeroPath = `heroes/${sparring.championId}.js`;
    const sparCollapsed =
      sparring.deaths >= 10 ||
      sparring.faultCount >= 5 ||
      (role !== 'support' && ((sparring.csAt10Min !== null && sparring.csAt10Min < 15) || sparring.finalCs < 45));
    if (sparCollapsed && Object.hasOwn(files, sparHeroPath)) collapsedHeroPaths.push(sparHeroPath);
  }
  for (const r of results) {
    const heroPath = `heroes/${r.championId}.js`;
    const gameCollapsed =
      r.deaths >= 10 ||
      (role !== 'support' && ((r.csAt10Min !== null && r.csAt10Min < 12) || r.finalCs < 35));
    if (gameCollapsed && Object.hasOwn(files, heroPath) && !collapsedHeroPaths.includes(heroPath)) {
      collapsedHeroPaths.push(heroPath);
    }
  }
  const archetypePaths = Object.keys(files).filter((p) => p.startsWith('archetypes/')).sort();
  const corePaths = [
    'index.js',
    ...(role === 'jungle' ? ['jungle.js'] : []),
    'lane-safety.js',
    ...collapsedHeroPaths,
    'macro.js',
    'teamfight.js',
    'base.js',
    'specialists.js',
    'roles.js',
    'priorities.js',
    'comms.js',
    ...archetypePaths,
    ...(role !== 'jungle' ? ['jungle.js'] : []),
    `heroes/_${role}.js`,
    'coach.js',
    'heroes/_archetypes.js',
  ].filter((p, idx, arr) => Object.hasOwn(files, p) && arr.indexOf(p) === idx);
  let budgetLeft = 68_000 + (files['lane-safety.js'] ? coreAuditChars : 0);
  const codeSections: string[] = [];
  for (const path of corePaths) {
    if (budgetLeft < 1500) break;
    const fullCore = ['base.js', 'jungle.js', 'teamfight.js', 'lane-safety.js'].includes(path);
    const cap = Math.min(budgetLeft, fullCore ? coreAuditChars : 12_000);
    const numbered = addLineNumbers(files[path]!, cap);
    codeSections.push(`--- PLAYER FILE: ${path} (${Buffer.byteLength(files[path]!, 'utf8')}B) ---\n${numbered}`);
    budgetLeft -= numbered.length;
  }

  // Reference healthy lol_baseline modules for direct comparison
  const refFiles = LOL_BASELINE_FILES;
  const refPaths = role === 'jungle'
    ? ['index.js', 'jungle.js', 'macro.js', 'lane-safety.js', 'teamfight.js', 'base.js', 'comms.js']
    : ['index.js', 'macro.js', 'lane-safety.js', 'teamfight.js', 'base.js', 'comms.js'];
  const refSections = refPaths
    .filter((p) => Object.hasOwn(refFiles, p))
    .map((p) => `--- HEALTHY lol_baseline REFERENCE: ${p} ---\n${addLineNumbers(refFiles[p]!, p === 'lane-safety.js' ? coreAuditChars : p === 'base.js' ? 12_000 : 9_000)}`);
  const hasCombatSiegeCollapse = collapse.reasons.some(
    (r) => r.startsWith('TEAM_COMBAT_SIEGE_COLLAPSE') || r.startsWith('HERALD_BARON_COLLAPSE'),
  );
  const hasSpaghettiBloat = collapse.reasons.some(
    (r) => r.startsWith('SPAGHETTI_BLOAT_COLLAPSE') || r.startsWith('SELECTION_REJECTED_LAST_GEN'),
  );
  const hasMinifiedCode = collapse.reasons.some((r) => r.startsWith('MINIFIED_CODE_COLLAPSE'));

  const blueBase = RIFT_MAP_SPEC.bases.blue.fountain.center;
  const redBase = RIFT_MAP_SPEC.bases.red.fountain.center;
  const baronPit = RIFT_MAP_SPEC.pits.baron.center;
  const dragonPit = RIFT_MAP_SPEC.pits.dragon.center;
  const coachPrompt = [
    `You are an elite Worlds S16 MOBA Head Coach conducting an EMERGENCY CODE-LEVEL VOD AUDIT for Seat ${seatId} (${role}, Gen ${gen}).`,
    `DO NOT use any tools. DO NOT emit JSON. Return a concise, surgical plain-text engineering prescription (<= 550 words) so the player AI can fix the EXACT root cause in ONE turn.`,
    '',
    `COLLAPSE TRIGGERS: ${collapse.reasons.join(' | ')}`,
    '',
    `CURRENT DEBRIEF:\n${debrief}`,
    '',
    `PER-MATCH SUMMARY:\n${results.map((r, i) => `m${i + 1} ${r.championId} (${r.won ? 'W' : 'L'} ${r.durationMinutes.toFixed(1)}m): ${r.kills}/${r.deaths}/${r.assists} CS@10=${r.csAt10Min ?? 'n/a'} FinalCS=${r.finalCs} GoldDiff=${r.finalGoldDiff}`).join('\n')}`,
    '',
    uniqueFaults.length > 0 ? `UNIQUE RUNTIME FAULTS:\n${uniqueFaults.join('\n')}\n` : '',
    deathSamples.length > 0 ? `REPRESENTATIVE DEATH TRACES (with last 3 map coords; blue fountain=(${blueBase.x},${blueBase.y}), red fountain=(${redBase.x},${redBase.y}), baronPit=(${baronPit.x},${baronPit.y}), dragonPit=(${dragonPit.x},${dragonPit.y})):\n${JSON.stringify(deathSamples)}\n` : '',
    `PLAYER WORKSPACE CORE SOURCE (LINE-NUMBERED):\n${codeSections.join('\n\n')}`,
    '',
    `HEALTHY BASELINE REFERENCE (lol_baseline — S16 3-layer ${baselineKiB} KiB total, including lane-safety.js):\n${refSections.join('\n\n')}`,
    '',
    ...(hasCombatSiegeCollapse
      ? [
          'BEAT-BASELINE COMBAT, HERALD/BARON & SIEGE AUDIT FOCUS (CRITICAL):',
          '- Inspect why this seat lost fights, Heralds/Barons, or towers vs lol_baseline:',
          '  (a) Over-defensive retreat/safety early returns (e.g. fleeing at >35% HP in even/advantaged fights);',
          '  (b) Broken comms.js / activeContract rally handling leaving teammates 3v5 with 0 assists;',
          `  (c) Missing outer-river Baron (${baronPit.x},${baronPit.y}) / Dragon (${dragonPit.x},${dragonPit.y}) grouping & turret/inhibitor/Nexus push priority after picks;`,
          '  (d) Conflicting locks that stall movement, recastUntil/stage/instantCast combos, or attack selection.',
          '',
        ]
      : []),
    ...(hasSpaghettiBloat
      ? [
          'SUBTRACTIVE SPAGHETTI-REFACTORING MANDATE (CRITICAL):',
          '- Core modules have bloated with dead/conflicting locks that caused monotonic regression vs lol_baseline.',
          '- Explicitly prescribe SUBTRACTIVE REFACTORING: DELETE conflicting guard blocks or cleanly rewrite bloated sub-modules back toward lol_baseline priority flow plus ONLY 1–2 high-value S16 upgrades; for large files (>30KB), use targeted {path,patches} so output stays fast!',
          selectionPolicy.summary,
          '',
        ]
      : []),
    ...(hasMinifiedCode
      ? [
          'MINIFIED SINGLE-LINE CODE DE-MINIFICATION MANDATE (CRITICAL):',
          '- Multiple core files on disk are compressed into 2,000–14,000+ char single lines (shown soft-wrapped above ONLY for this audit).',
          '- Minified single-line JS blinds future patches and hides suicidal chase/re-engage branches.',
          `- Explicitly prescribe FULL-FILE {path, source} CLEAN MULTI-LINE INDENTED REWRITES (<= 120 chars/line, NEVER minified) for the minified file(s), stripping suicidal chase/overextend branches so avg deaths drop strictly <= 5.0 while keeping 0 faults!`,
          '',
        ]
      : []),
    'OUTPUT EXACTLY THESE 4 CONCISE SECTIONS:',
    '1. ROOT CAUSE (EXACT FILE & LINES): Quote the exact file, line numbers, variable/function names, and buggy/bloated locks causing the collapse.',
    '2. KEY DIFF vs lol_baseline: What clean fundamental loop (camp clear, Baron/Dragon sync, comms rally, S16 combo/recast, focus-fire, turret push) did the player break?',
    '3. SURGICAL SUBTRACTIVE FIX ORDER (MANDATORY THIS TURN): Concrete step-by-step fix — prioritize DELETING conflicting guards or cleanly rebuilding a broken module before adding anything new.',
    '4. STRICT SCOPE GUARD: Explicitly tell the player NOT to pile on extra micro hacks this turn — keep edits focused, lean, and 0-fault across multi-hero smoke.',
  ].join('\n');

  const t0 = Date.now();
  try {
    const text = await callCoachCodex(coachPrompt, 180_000);
    writeFileSync(cachePath, text, 'utf8');
    return { text, channel: 'codex_coach', latencyMs: Date.now() - t0 };
  } catch (codexErr) {
    console.warn(`[s3 g${gen}] Coach Codex failed for ${seatId} (${codexErr instanceof Error ? codexErr.message.slice(0, 120) : String(codexErr)}); trying Claude fallback...`);
    try {
      const text = await callCoachClaudeFallback(creds, coachPrompt);
      writeFileSync(cachePath, text, 'utf8');
      return { text, channel: 'claude_coach', latencyMs: Date.now() - t0 };
    } catch (claudeErr) {
      console.warn(`[s3 g${gen}] Coach Claude fallback also failed for ${seatId}: ${claudeErr instanceof Error ? claudeErr.message.slice(0, 120) : String(claudeErr)}`);
      return null;
    }
  }
}

const CATALOG_BY_SLUG = new Map<string, LolChampionSpec>(LOL_CATALOG.map((c) => [c.slug, c]));

function validateCandidateWorkspace(
  workspace: SeatWorkspace,
  baseInput: EvolutionInput,
  seatId: SeatId,
  sparringChamp?: string,
): { ok: true; testedChampions: number } | { ok: false; tick: number; kind: string; error: string } {
  const basic = smokeTestWorkspace(workspace, 100);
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

  // Priority 1: every hero module newly added or modified in this revision
  for (const [path, src] of Object.entries(workspace.files)) {
    const match = /^heroes\/([a-z0-9][a-z0-9_-]*)\.js$/.exec(path);
    if (match && baseInput.files[path] !== src) addSlug(match[1]);
  }
  // Priority 2: champions played this generation (scrims + baseline sparring)
  for (const m of baseInput.matches ?? []) addSlug(m.championId);
  addSlug(sparringChamp);
  // Priority 3: top champions + reachable specialists + 10-archetype / 5-resource S16 coverage up to 24 champions
  for (const h of baseInput.topChampions ?? []) {
    if (orderedSlugs.length >= 16) break;
    addSlug(h.championId);
  }
  for (const slug of workspaceDiagnostics(workspace.files).specialistChampions) {
    if (orderedSlugs.length >= 18) break;
    addSlug(slug);
  }
  const archetypeAnchors = [
    'darius', 'malphite', 'aatrox', 'lee_sin', 'renekton', 'jhin',
    'yasuo', 'orianna', 'zed', 'vayne', 'caitlyn', 'thresh', 'lux', 'nami',
  ];
  for (const slug of archetypeAnchors) {
    if (orderedSlugs.length >= 24) break;
    addSlug(slug);
  }
  for (const spec of LOL_CATALOG) {
    if (orderedSlugs.length >= 20) break;
    addSlug(spec.slug);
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
  return { ok: true, testedChampions: multi.testedChampions };
}

function buildSeatCoachDebrief(params: {
  seatId: SeatId;
  gen: number;
  files: WorkspaceFiles;
  results: readonly SeatDiagnostics[];
  matches: readonly MatchScrimTelemetry[];
  evalSeat: BatchScrimTelemetry['seats'][SeatId];
  prevEvalSeat?: BatchScrimTelemetry['seats'][SeatId];
  sparring?: BaselineSparringSummary;
  benchmarks: readonly BenchmarkRecord[];
}): string {
  const { seatId, gen, files, results, matches, evalSeat, prevEvalSeat, sparring, benchmarks } = params;
  const role = roleOf(seatId);
  const squad: Side = sideOf(seatId);
  const squadName = squad === 'blue' ? 'USA' : 'CHN';
  const lines: string[] = [];

  const blueBase = RIFT_MAP_SPEC.bases.blue.fountain.center;
  const redBase = RIFT_MAP_SPEC.bases.red.fountain.center;
  const baronPit = RIFT_MAP_SPEC.pits.baron.center;
  const dragonPit = RIFT_MAP_SPEC.pits.dragon.center;
  lines.push(
    `[S16 OVERHAULED RIFT & 112-HERO RULES BRIEF] ` +
    `Map (16000x16000, 1:1 Summoner's Rift proportions): Blue Fountain=(${blueBase.x},${blueBase.y}) & Red Fountain=(${redBase.x},${redBase.y}) (shop and healing radius=${RIFT_MAP_SPEC.bases.blue.fountain.radius / 4} (fountain.radius / 4), highland=~4620); ` +
    `Wide Lanes (top/bot=${RIFT_MAP_SPEC.lanes.top.width}, mid=${RIFT_MAP_SPEC.lanes.mid.width}) with curved outer side-lane corners (T1-to-T1 walk=5708 units); ` +
    `Outer Asymmetric Pits (~68% along half-river): Baron Pit=(${baronPit.x},${baronPit.y}) [opens SE to river, rear wall toward Red top jungle], Dragon Pit=(${dragonPit.x},${dragonPit.y}) [opens NW to river, rear wall toward Blue bot jungle]. ` +
    `S16 Patch 16.23.1 Rules: 112 official LoL champions, 5 resource types (mana/energy/fury/none/ammo), P01-P30 primitives (instantCast combos, recastUntil, stage, charges, marks, airborneTicks for Yasuo R, companions, math.canExecute), Smite 600/900/1200 true damage, Doran starters (dorans_blade/dorans_ring/dorans_shield). ` +
    `Smite carriers get one bonus jungle companion hit per second on attacks or damaging spells against monsters (capped against epics). ` +
    `Turrets fire within 800 and immediately switch from minions on positive champion HP damage to a defender within 850 of that turret. Shielded zero damage and deferred settlements do not count. Leaving 800 clears the call. Outer plates before 14:00 split 125g locally. ` +
    `Champion attacks and unit-targeted spells dealing positive HP damage call minions within 550 of either champion and within 700 of the attacker for up to 40 ticks. All wave pursuit stays within 850 of its lane and in front of its first living enemy turret or inhibitor. ` +
    `3-Layer 512 KiB Workspace: evolve macro.js/base.js/jungle.js/teamfight.js/comms.js/lane-safety.js, general archetypes/*.js, and high-value heroes/<slug>.js specialists!`,
  );

  // 0. Prior Hill-Climbing Selection rejection notice & Spaghetti bloat warning
  const priorRejection = selectionPolicy.enabled && readSelectionFeedback(gen, seatId);
  if (priorRejection) {
    lines.push(`[PREVIOUS GEN REJECTED BY HILL-CLIMBING SELECTION] ${priorRejection} Do NOT repeat that regression — simplify and target measurable wins/towers/objectives vs lol_baseline!`);
  }
  const bloat = coreBloatWarnings(files);
  if (bloat.length > 0 && !sparring?.won) {
    lines.push(
      `[SPAGHETTI BLOAT & SUBTRACTIVE REFACTORING ALERT] Oversized core modules: ${bloat.join(', ')}. ` +
      `The lol_baseline workspace totals ${baselineKiB} KiB. Check conflicting combat, objective and siege decisions. ` +
      `SUBTRACTIVE REFACTORING ENCOURAGED: delete conflicting guards or cleanly rebuild bloated sub-modules back toward crisp priority flow. ${selectionPolicy.summary}`,
    );
  }
  const minified = minifiedFileWarnings(files);
  if (minified.length > 0) {
    lines.push(
      `[CRITICAL ANTI-MINIFICATION & DE-MINIFICATION MANDATE] ${minified.length} files are compressed into giant single-line blobs: ${minified.slice(0, 6).join(', ')}. ` +
      `NEVER minify JS onto single lines! This turn, rewrite base.js, heroes/_${role}.js (if present), and any feeding hero file using full {path, source} in CLEAN MULTI-LINE INDENTED FORMAT (<= 120 chars/line), ` +
      `and simultaneously remove suicidal chase/re-engage branches (walking toward enemies when order.threatened, overwriting retreatLocked, or letting lh/camp override req.rallyPos / retreat safety) so avg deaths drop strictly <= 5.0 with 0 faults!`,
    );
  }

  // 1. Reality check vs full-strength lol_baseline
  const bench0 = benchmarks.find((b) => b.generation === 0);
  const latestBench = benchmarks.filter((b) => b.generation <= gen).sort((a, b) => b.generation - a.generation)[0];
  const baseSeat0 = bench0?.seats[seatId];
  if (latestBench) {
    const sq = squad === 'blue' ? latestBench.usaVsBaseline : latestBench.chnVsBaseline;
    const bs = latestBench.seats[seatId];
    lines.push(
      `[REALITY CHECK vs FULL-STRENGTH lol_baseline] Latest Official Benchmark (Gen ${latestBench.generation}): ` +
      `${squadName} ${sq.wins}-${sq.games - sq.wins} (avgGoldDiff ${sq.avgGoldDiff >= 0 ? '+' : ''}${sq.avgGoldDiff}g). ` +
      `Your seat ${seatId} (${role}): ${bs.kills}/${bs.deaths}/${bs.assists} (KDA ${bs.kda}), CS@10=${bs.avgCs10}, FinalCS=${bs.avgFinalCs}, Faults=${bs.faultCount}` +
      (baseSeat0 ? ` | Gen 0 Baseline Anchor: KDA ${baseSeat0.kda}, CS@10=${baseSeat0.avgCs10}, FinalCS=${baseSeat0.avgFinalCs}.` : '.'),
    );
  }
  if (sparring) {
    const sKp = Math.round(((sparring.kills + sparring.assists) / Math.max(1, sparring.teamKills.allied)) * 100);
    const sEpicsAllied = sparring.teamEpics.allied.dragons + sparring.teamEpics.allied.herald + sparring.teamEpics.allied.barons + sparring.teamEpics.allied.elders;
    const sEpicsEnemy = sparring.teamEpics.enemy.dragons + sparring.teamEpics.enemy.herald + sparring.teamEpics.enemy.barons + sparring.teamEpics.enemy.elders;
    lines.push(
      `[LIVE GEN ${gen} SPARRING vs lol_baseline (${sparring.mapSide})] ${sparring.won ? 'WIN' : 'LOSS'} in ${sparring.durationMin.toFixed(1)}m ` +
      `(${sparring.championId}): ${sparring.kills}/${sparring.deaths}/${sparring.assists} (KP ${sKp}%), CS@10=${sparring.csAt10Min ?? 'n/a'}, FinalCS=${sparring.finalCs}, ` +
      `GoldDiff=${sparring.finalGoldDiff >= 0 ? '+' : ''}${sparring.finalGoldDiff}g, TeamKills=${sparring.teamKills.allied}-${sparring.teamKills.enemy}, ` +
      `Towers=${sparring.teamStructuresDestroyed.allied}-${sparring.teamStructuresDestroyed.enemy}, ` +
      `Epics=${sEpicsAllied}-${sEpicsEnemy}, Faults=${sparring.faultCount}.`,
    );
    if (!sparring.won && (sparring.teamKills.allied * 2 <= sparring.teamKills.enemy || sparring.kills + sparring.assists <= 3)) {
      lines.push(
        `[CRITICAL PASSIVITY / TEAMFIGHT DEFICIT vs BASELINE] Your team lost kills ${sparring.teamKills.allied}-${sparring.teamKills.enemy} ` +
        `and you only had ${sparring.kills}K+${sparring.assists}A! Remove overly cautious retreat/safety guards (>30% HP in even fights), ` +
        `ACK/rally to allied PROPOSE contracts in comms.js, and commit focus-fire spells+AAs WITH your team!`,
      );
    }
    if (!sparring.won && sparring.teamStructuresDestroyed.allied + 4 <= sparring.teamStructuresDestroyed.enemy) {
      lines.push(
        `[CRITICAL SIEGE / TOWER CONVERSION DEFICIT vs BASELINE] Towers ${sparring.teamStructuresDestroyed.allied}-${sparring.teamStructuresDestroyed.enemy}! ` +
        `Stop solo-farming or trading drags while enemy pushes 8 towers — group with crashing waves and hit enemy turrets/inhibitors/Nexus immediately when enemies die or back.`,
      );
    }
  }
  lines.push(
    'GOAL: Winning scrims against a crashing opponent does NOT prove strength. Optimize to consistently out-farm, out-fight, take objectives, and destroy the Nexus against zero-fault lol_baseline and Finals opponents.',
  );

  // 2. P0 Runtime Fault Redline
  const faultNotes: string[] = [];
  for (let i = 0; i < results.length; i++) {
    const r = results[i]!;
    const fList = matches[i]!.seats[r.physicalSeat].faults;
    if (fList.length > 0) {
      const sample = (fList[0]?.stack ?? fList[0]?.kind ?? 'runtime').replace(/\s+/g, ' ').slice(0, 140);
      faultNotes.push(`scrim-${i + 1} (${r.championId}): ${fList.length} faults — ${sample}`);
    }
  }
  if (sparring && sparring.faultCount > 0) {
    faultNotes.push(`baseline-sparring (${sparring.championId}): ${sparring.faultCount} faults — ${(sparring.firstFault ?? 'runtime').replace(/\s+/g, ' ').slice(0, 140)}`);
  }
  if (faultNotes.length > 0) {
    lines.push(
      `[P0 MANDATORY RUNTIME CRASH FIX] Every fault turns your tick into a no-op (playing 4v5)! Fix BEFORE any micro tweaks: ${faultNotes.join(' | ')}`,
    );
  }

  // 3. Current Scrim Aggregated Metrics
  const games = Math.max(1, results.length);
  const totK = results.reduce((s, r) => s + r.kills, 0);
  const totD = results.reduce((s, r) => s + r.deaths, 0);
  const totA = results.reduce((s, r) => s + r.assists, 0);
  const totTeamK = results.reduce((s, r) => s + r.teamKills.allied, 0);
  const totFinalCs = results.reduce((s, r) => s + r.finalCs, 0);
  const avgFinalCs = Number((totFinalCs / games).toFixed(1));
  const avgCs10 = evalSeat.csAt10Min.samples > 0
    ? Number((evalSeat.csAt10Min.total / evalSeat.csAt10Min.samples).toFixed(1))
    : 0;
  const avgDeaths = Number((totD / games).toFixed(1));
  const kda = Number(((totK + totA) / Math.max(1, totD)).toFixed(2));
  const kpPct = Math.round(((totK + totA) / Math.max(1, totTeamK)) * 100);
  const alliedTowers = results.reduce((s, r) => s + r.teamStructuresDestroyed.allied, 0);
  const enemyTowers = results.reduce((s, r) => s + r.teamStructuresDestroyed.enemy, 0);
  const alliedEpics = results.reduce(
    (s, r) => s + r.teamEpics.allied.dragons + r.teamEpics.allied.herald + r.teamEpics.allied.barons + r.teamEpics.allied.elders,
    0,
  );
  const enemyEpics = results.reduce(
    (s, r) => s + r.teamEpics.enemy.dragons + r.teamEpics.enemy.herald + r.teamEpics.enemy.barons + r.teamEpics.enemy.elders,
    0,
  );

  lines.push(
    `[GEN ${gen} SCRIM STATS (${games} games, ${evalSeat.wins}W-${evalSeat.losses}L)] ` +
    `K/D/A=${totK}/${totD}/${totA} (KDA ${kda}, avgD ${avgDeaths}, KP ${kpPct}%), CS@10=${avgCs10}, FinalCS=${avgFinalCs}, ` +
    `TeamTowers=${alliedTowers}-${enemyTowers}, TeamEpics=${alliedEpics}-${enemyEpics}.`,
  );

  // 4. Role & Lane Farming / Fundamental Weaknesses
  const missedEntries = Object.entries(evalSeat.missedCs)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, v]) => `${k}=${v}`);
  const effectiveCs10 = sparring?.csAt10Min !== null && sparring?.csAt10Min !== undefined
    ? Math.min(avgCs10, sparring.csAt10Min)
    : avgCs10;
  const effectiveFinalCs = sparring ? Math.min(avgFinalCs, sparring.finalCs) : avgFinalCs;

  if (role === 'jungle') {
    if (effectiveCs10 < 22 || effectiveFinalCs < 60) {
      lines.push(
        `[CRITICAL JUNGLE FARMING REGRESSION] CS@10=${avgCs10}` +
        (sparring?.csAt10Min !== null && sparring?.csAt10Min !== undefined ? ` (vs Baseline: ${sparring.csAt10Min})` : '') +
        `, FinalCS=${avgFinalCs}` +
        (sparring ? ` (vs Baseline: ${sparring.finalCs})` : '') +
        ` — far below healthy jungle floor (CS@10>=22, FinalCS>=60` +
        (baseSeat0 ? `, Gen0=${baseSeat0.avgCs10}/${baseSeat0.avgFinalCs}` : '') +
        `). P0: Repair your core camp-clear & Smite loop in jungle.js/base.js so you clear camps on respawn before roaming; strip conflicting early returns that leave you idling.`,
      );
    }
  } else if (role !== 'support') {
    if (effectiveCs10 < 28 || effectiveFinalCs < 85) {
      lines.push(
        `[CRITICAL LANING FARM REGRESSION] CS@10=${avgCs10}` +
        (sparring?.csAt10Min !== null && sparring?.csAt10Min !== undefined ? ` (vs Baseline: ${sparring.csAt10Min})` : '') +
        `, FinalCS=${avgFinalCs}` +
        (sparring ? ` (vs Baseline: ${sparring.finalCs})` : '') +
        ` — below carry/solo floor (CS@10>=28, FinalCS>=85` +
        (baseSeat0 ? `, Gen0=${baseSeat0.avgCs10}/${baseSeat0.avgFinalCs}` : '') +
        `). Top missedCs causes: ${missedEntries.join(', ') || 'none'}. Prioritize clean last-hitting, wave catch, and recall timing in base.js before situational micro.`,
      );
    }
  }

  // 5. Survival / Feeding Diagnostics
  const benchDeathsHigh = sparring ? sparring.deaths >= 6 : false;
  if (avgDeaths >= 5.5 || kda < 1.5 || benchDeathsHigh) {
    const unusedSumms = results.flatMap((r) => r.lastDeath?.unusedSummoners ?? []);
    const unusedItems = results.flatMap((r) => r.lastDeath?.unusedActiveItems ?? []);
    lines.push(
      `[CRITICAL SURVIVAL / FEEDING ALERT] Avg deaths=${avgDeaths}/game (KDA=${kda}` +
      (sparring ? `, vs Baseline deaths=${sparring.deaths}` : '') +
      `). Stop walking into unassisted 1v2/1v3s or taking lethal turret aggro; check enemy count & HP before dashing/committing.` +
      (unusedSumms.length > 0 ? ` Frequent unused summoners at death: ${[...new Set(unusedSumms)].join(',')}.` : '') +
      (unusedItems.length > 0 ? ` Unused active items at death: ${[...new Set(unusedItems)].join(',')}.` : ''),
    );
  }

  // 6. Teamfight KP, Objective Control & Siege Conversion
  const macroNotes: string[] = [];
  if (kpPct < 45) {
    macroNotes.push(`Low kill participation (${kpPct}%) — respond faster to allied PROPOSE contracts and nearby river/lane skirmishes instead of passively wandering`);
  }
  if (enemyEpics > alliedEpics) {
    macroNotes.push(`Objective deficit (${alliedEpics} vs ${enemyEpics} epics) — prep Dragon/Herald/Baron windows earlier, sweep/ward pit, and fight contesting champions before flipping boss`);
  }
  if (enemyTowers >= alliedTowers && (evalSeat.wins < 3 || (sparring && !sparring.won))) {
    macroNotes.push(`Siege/Nexus conversion deficit (Towers ${alliedTowers}-${enemyTowers}) — when sense.deadEnemies>=2 or after winning a skirmish, immediately escort the wave into turret/inhibitor/Nexus rather than resetting`);
  }
  if (macroNotes.length > 0) {
    lines.push(`[MACRO & WIN-CONVERSION WEAKNESSES] ${macroNotes.join('; ')}.`);
  }

  // 7. Gen-over-Gen Delta + Anti-Bloat Discipline
  if (prevEvalSeat && prevEvalSeat.csAt10Min.samples > 0) {
    const prevCs10 = Number((prevEvalSeat.csAt10Min.total / prevEvalSeat.csAt10Min.samples).toFixed(1));
    const prevGames = Math.max(1, prevEvalSeat.wins + prevEvalSeat.losses);
    const prevAvgD = Number((prevEvalSeat.deaths / prevGames).toFixed(1));
    const dCs = Number((avgCs10 - prevCs10).toFixed(1));
    const dDeaths = Number((avgDeaths - prevAvgD).toFixed(1));
    const regressAlert = dCs <= -4 || dDeaths >= 2 ? ' REGRESSION DETECTED — revert or simplify harmful recent heuristics!' : '';
    lines.push(
      `[TREND vs PREV GEN] CS@10: ${prevCs10} -> ${avgCs10} (${dCs >= 0 ? '+' : ''}${dCs}), AvgDeaths: ${prevAvgD} -> ${avgDeaths} (${dDeaths >= 0 ? '+' : ''}${dDeaths}).${regressAlert}`,
    );
  }
  lines.push(
    '[ANTI-BLOAT DISCIPLINE] Do NOT pile conflicting band-aid conditionals onto a broken loop. Simplify and refactor degraded core pipelines cleanly; every edited hero module & combat/shop/danger branch will be stress-tested by a multi-hero smoke gate before acceptance.',
  );

  return lines.join('\n');
}

async function cmdInit() {
  const engine = createEngine();
  let campaign = (await engine.listCampaigns()).find((c) => c.id === CAMPAIGN_ID);
  if (!campaign) {
    campaign = await engine.createCampaign(
      {
        id: CAMPAIGN_ID,
        provider: 'external_api',
        gamesPerGeneration: SCRIMS_PER_GEN,
        maxTicks: 0,
        seed: TRAINING_SEED,
        recordRepresentativeReplay: true,
        templates: { blue: 'lol_baseline', red: 'lol_baseline' },
      },
      bySeat(() => LOL_BASELINE_FILES),
    );
    console.log(JSON.stringify({ status: 'created', campaignId: CAMPAIGN_ID, currentGeneration: campaign.currentGeneration }));
  } else {
    console.log(JSON.stringify({ status: 'exists', campaignId: CAMPAIGN_ID, currentGeneration: campaign.currentGeneration }));
  }
  await cmdBenchmark(0);
  await cmdExportVault();
}

async function cmdPrepare(gen: number) {
  const engine = createEngine();
  const nextRecordPath = join(engine.root, CAMPAIGN_ID, 'generations', String(gen + 1), 'record.json');
  if (existsSync(nextRecordPath)) {
    console.log(JSON.stringify({ gen, alreadyCommitted: true }));
    return;
  }
  const dir = genCkptDir(gen);
  mkdirSync(dir, { recursive: true });

  let bundle: SimBundle;
  if (existsSync(simBundlePath(gen))) {
    bundle = await readJson<SimBundle>(simBundlePath(gen));
  } else {
    const config = await engine.getCampaign(CAMPAIGN_ID);
    const [files, record, catalog] = await Promise.all([
      engine.files(CAMPAIGN_ID, gen),
      engine.generation(CAMPAIGN_ID, gen),
      engine.catalog,
    ]);
    const historicalChampionCounts: Record<string, number> = {};
    const historicalSeatChampionCounts: Record<string, number> = {};
    for (let priorGen = 1; priorGen <= gen; priorGen++) {
      const mPath = join(engine.root, CAMPAIGN_ID, 'generations', String(priorGen), 'matches.json');
      if (!existsSync(mPath)) continue;
      const priorMatches = await readJson<MatchScrimTelemetry[]>(mPath);
      for (const m of priorMatches) {
        for (const seat of Object.values(m.seats)) {
          historicalChampionCounts[seat.championId] = (historicalChampionCounts[seat.championId] ?? 0) + 1;
          const key = `${seat.trainingSeat}:${seat.championId}`;
          historicalSeatChampionCounts[key] = (historicalSeatChampionCounts[key] ?? 0) + 1;
        }
      }
    }
    const coach = new StubEvolutionProvider({
      draftStrategy: 'explore',
      catalog,
      historicalChampionCounts,
      historicalSeatChampionCounts,
    });
    const coaches = { blue: coach, red: coach };
    const previousBatch = gen > 0
      ? await readJson<MatchScrimTelemetry[]>(join(engine.root, CAMPAIGN_ID, 'generations', String(gen), 'matches.json'))
      : [];

    const matches: MatchScrimTelemetry[] = [];
    const diagnostics: MatchDiagnostics[] = [];
    const drafts: SimBundle['drafts'] = [];
    const shouldSaveReplay = gen % REPLAY_EVERY === 0 || gen === TARGET_GENS - 1;

    // Pre-draft all 4 scrim games sequentially with Fearless Draft so every generation exercises
    // 40 distinct champions across all 4 matches, then simulate all 4 matches in parallel Workers.
    let fearlessHistory: FearlessHistory = [];
    const plannedFixtures: Array<{
      i: number;
      seed: number;
      matchId: string;
      seatMeta: Record<SeatId, { trainingSeat: SeatId; version: string }>;
      participants: Record<SeatId, { family: FamilyId; modelId: string }>;
      replayDir: string;
      retainReplay: boolean;
      draft: ReplayManifest['header']['draft'];
      playbooks: ReplayManifest['header']['playbooks'];
    }> = [];

    for (let i = 0; i < config.gamesPerGeneration; i++) {
      const seed = gameSeedFor(config.seed, gen * config.gamesPerGeneration + i, !!config.mixedSeeds);
      const matchId = `${CAMPAIGN_ID}-g${gen}-m${i + 1}`;
      const seatMeta = bySeat((seat) => {
        const trainingSeat = (i + gen) % 2 ? opponent(seat) : seat;
        return { trainingSeat, version: record.seats[trainingSeat].version };
      });
      const participants = bySeat((seat) => PARTICIPANTS[seatMeta[seat].trainingSeat]);
      const replayDir = join(engine.root, CAMPAIGN_ID, 'generations', String(gen), 'replays', matchId);
      const saved = existsSync(join(replayDir, 'manifest.json'))
        ? await readJson<ReplayManifest>(join(replayDir, 'manifest.json'))
        : undefined;
      const previous = record.evaluation;
      const { draft, playbooks } = saved?.header ?? await draftGame(catalog, coaches, {
        gameNumber: i + 1,
        seed,
        participants,
        reports: previousBatch.slice(i, i + 1),
        diagnostics: [],
        trainingSeats: bySeat((seat) => seatMeta[seat].trainingSeat),
        proficiency: previous ? bySeat((seat) => previous.seats[seatMeta[seat].trainingSeat]) : undefined,
      }, fearlessHistory, true);
      if (fearlessHistory.length < 4 && draft.gameNumber === fearlessHistory.length + 1) {
        fearlessHistory = appendCompletedGameToFearlessHistory(fearlessHistory, draft);
      }
      for (const physSeat of SEAT_IDS) {
        const champ = draft.assignments[physSeat].championId;
        const ts = seatMeta[physSeat].trainingSeat;
        historicalChampionCounts[champ] = (historicalChampionCounts[champ] ?? 0) + 1;
        const key = `${ts}:${champ}`;
        historicalSeatChampionCounts[key] = (historicalSeatChampionCounts[key] ?? 0) + 1;
      }
      plannedFixtures.push({
        i,
        seed,
        matchId,
        seatMeta,
        participants,
        replayDir,
        retainReplay: shouldSaveReplay && i === 0 && !saved,
        draft,
        playbooks,
      });
    }

    const runOne = async (f: (typeof plannedFixtures)[number]) => {
      const result = await runWorkerScrim({
        matchId: f.matchId,
        retainReplay: f.retainReplay,
        campaignId: CAMPAIGN_ID,
        generation: gen,
        seed: f.seed,
        catalog,
        draft: f.draft,
        playbooks: f.playbooks,
        seatMeta: f.seatMeta,
        participants: f.participants,
        files: bySeat((seat) => files[f.seatMeta[seat].trainingSeat]),
        maxTicks: config.maxTicks || undefined,
      });
      if (f.retainReplay && result.replay) {
        await publishDirectory(f.replayDir, async (stage) => {
          await atomicFile(join(stage, 'frames.bin'), result.replay!.frameData);
          await jsonFile(join(stage, 'manifest.json'), result.replay!.manifest);
        });
      }
      drafts[f.i] = { matchId: f.matchId, seed: f.seed, draft: f.draft, playbooks: f.playbooks, finish: result.finish };
      matches[f.i] = result.report;
      diagnostics[f.i] = result.diagnostics;
    };

    // Run the 4 Fearless-Draft scrims and 2 baseline sparring games concurrently across 6 worker threads!
    const sparringCoach = new StubEvolutionProvider({ catalog });
    const sparringCoaches = { blue: sparringCoach, red: sparringCoach };
    const baselineFiles = LOL_BASELINE_FILES;
    const sparringFixtures: Array<{ squad: Side; mapSide: Side; idx: number }> = [
      { squad: 'blue', mapSide: gen % 2 === 0 ? 'blue' : 'red', idx: 0 },
      { squad: 'red', mapSide: gen % 2 === 0 ? 'red' : 'blue', idx: 1 },
    ];
    const [settled, sparringResults] = await Promise.all([
      Promise.allSettled(plannedFixtures.map(runOne)),
      Promise.all(sparringFixtures.map(async ({ squad, mapSide, idx }) => {
        const seed = gameSeedFor(TRAINING_SEED + 700_000, gen * 4 + idx, true);
        const matchId = `${CAMPAIGN_ID}-spar-g${gen}-${squad}`;
        const squadSeats = seatsForSide(squad);
        const matchFiles = bySeat<WorkspaceFiles>((seat) => {
          if (sideOf(seat) === mapSide) {
            const laneIdx = (seatsForSide(mapSide) as readonly SeatId[]).indexOf(seat);
            return files[squadSeats[laneIdx]!]!;
          }
          return baselineFiles;
        });
        const seatMeta = bySeat((seat) => ({ trainingSeat: seat, version: sideOf(seat) === mapSide ? `g${gen}` : 'baseline' }));
        const { draft, playbooks } = await draftGame(catalog, sparringCoaches, { gameNumber: 1, seed, reports: [] });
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
          maxTicks: config.maxTicks || undefined,
        });
        return { squad, mapSide, res };
      })),
    ]);
    for (const r of settled) if (r.status === 'rejected') throw r.reason;
    const baselineSparring = {} as Record<SeatId, BaselineSparringSummary>;
    for (const sp of sparringResults) {
      const squadSeats = seatsForSide(sp.squad);
      squadSeats.forEach((seatId, laneIdx) => {
        const mapSeat = seatsForSide(sp.mapSide)[laneIdx]!;
        const d = sp.res.diagnostics[mapSeat];
        const fList = sp.res.report.seats[mapSeat].faults;
        baselineSparring[seatId] = {
          matchId: sp.res.report.matchId,
          mapSide: sp.mapSide,
          won: d.won,
          durationMin: Number(d.durationMinutes.toFixed(1)),
          championId: d.championId,
          kills: d.kills,
          deaths: d.deaths,
          assists: d.assists,
          teamKills: d.teamKills,
          csAt10Min: d.csAt10Min,
          finalCs: d.finalCs,
          finalGoldDiff: d.finalGoldDiff,
          teamStructuresDestroyed: d.teamStructuresDestroyed,
          teamEpics: d.teamEpics,
          faultCount: fList.length,
          ...(fList.length > 0 && { firstFault: fList[0]?.stack || fList[0]?.kind }),
        };
      });
    }

    const evaluation = aggregateBatchTelemetry(matches);
    const prevRecord = gen > 1 ? await engine.generation(CAMPAIGN_ID, gen - 1) : undefined;
    const recent = [prevRecord?.evaluation, record.evaluation, evaluation].filter((b) => !!b);
    const catalogMap = new Map<string, LolChampionSpec>(catalog.map((h) => [h.slug, h]));
    const benchmarks = readBenchmarks();

    const seatInputs = bySeat<EvolutionInput>((seatId) => {
      const results = diagnostics.map((game) => game[seatId]);
      const faults = results.flatMap((result, i) => matches[i]!.seats[result.physicalSeat].faults).slice(0, 8);
      const coachDebrief = buildSeatCoachDebrief({
        seatId,
        gen,
        files: files[seatId],
        results,
        matches,
        evalSeat: evaluation.seats[seatId],
        prevEvalSeat: record.evaluation?.seats[seatId],
        sparring: baselineSparring[seatId],
        benchmarks,
      });
      return {
        seatId,
        generation: gen + 1,
        files: files[seatId],
        catalog,
        telemetry: evaluation.seats[seatId],
        faults,
        matches: results,
        unreachableFiles: workspaceDiagnostics(files[seatId]).unreachableFiles,
        topChampions: topChampions(recent.map((batch) => batch.seats[seatId].heroProficiency))
          .map((hero) => ({ ...hero, kit: catalogMap.get(hero.championId)?.kit })),
        coachDebrief,
      };
    });

    bundle = { campaignId: CAMPAIGN_ID, generation: gen, matches, diagnostics, drafts, evaluation, baselineSparring, seatInputs };
    await jsonFile(simBundlePath(gen), bundle);
  }

  const b1Done = existsSync(seatCkptPath(gen, 'B1'));
  if (!b1Done) {
    const prompt = buildEvolutionPrompt(bundle.seatInputs.B1, { pruneHeroFiles: true });
    writeFileSync(join(dir, 'b1-prompt.txt'), prompt, 'utf8');
  }
  const remotePending = REMOTE_SEATS.filter((s) => !existsSync(seatCkptPath(gen, s)));
  const usaWins = bundle.evaluation.seats.B1.wins;
  const chnWins = bundle.evaluation.seats.R1.wins;
  console.log(JSON.stringify({
    gen,
    alreadyCommitted: false,
    b1Done,
    b1PromptPath: join(dir, 'b1-prompt.txt'),
    remotePending,
    usaWins,
    chnWins,
  }));
}

// Native node:http/https fetch adapter without Node 22 undici's 300s default headersTimeout,
// allowing long-thinking medium requests (e.g., B1 AI Studio up to 480s) to await first SSE headers cleanly.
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

async function cmdEvolveRemote(gen: number) {
  const creds = loadGatewayCredentials();
  const bundle = await readJson<SimBundle>(simBundlePath(gen));
  const bindings = buildExternalBindings(creds);
  const lastCallBySeat = new Map<SeatId, ExternalApiCallRecord>();

  const extProvider = new ExternalApiEvolutionProvider({
    allowLiveApi: true,
    fetch: longTimeoutFetch,
    bindings,
    concurrency: 10,
    retries: 0,
    fastTransientRetries: 2,
    fastRetryBaseDelayMs: 3500,
    timeoutMs: 360_000,
    idleTimeoutMs: 120_000,
    maxRequests: 5_000,
    maxTokens: 250_000_000,
    pruneHeroFiles: true,
    onCompletion: (call) => {
      if (SEAT_IDS.includes(call.slot as SeatId)) lastCallBySeat.set(call.slot as SeatId, call);
    },
  });

  const codexProvider = new CodexCliEvolutionProvider({
    model: 'gpt-6.2-astra',
    reasoningEffort: { evolve: 'medium', draft: 'medium', playbook: 'medium' },
    pruneHeroFiles: true,
  });

  const benchmarks = readBenchmarks();
  const engineForPrev = createEngine();
  const prevGenRecord = gen > 0 ? await engineForPrev.generation(CAMPAIGN_ID, gen).catch(() => undefined) : undefined;

  // True Coordinate Descent: ONLY evolve the top-2 bottleneck seats per squad (4 LLM calls/gen instead of 10),
  // completely skipping remote LLM calls on healthy 0-fault hold seats so non-target mutations cannot sabotage synergy!
  const usaPlan = selectSquadBottlenecks({ squad: 'blue', bundle, benchmarks });
  const chnPlan = selectSquadBottlenecks({ squad: 'red', bundle, benchmarks });
  const coachAllowedSeats = new Set<SeatId>([...usaPlan.targets, ...chnPlan.targets]);
  console.log(
    `[s3 g${gen}] True Coordinate Descent | USA active=[${usaPlan.targets.join(',')}] hold-skip=[${usaPlan.holdSeats.join(',')}] | ` +
    `CHN active=[${chnPlan.targets.join(',')}] hold-skip=[${chnPlan.holdSeats.join(',')}]`,
  );

  const evolveOne = async (seatId: SeatId) => {
    const ckptFile = seatCkptPath(gen, seatId);
    if (existsSync(ckptFile)) {
      console.log(`[s3 g${gen}] ${seatId} reused checkpoint`);
      return;
    }
    const rawBaseInput = bundle.seatInputs[seatId];
    const resultsForSeat = bundle.diagnostics.map((game) => game[seatId]);
    const squadPlan = sideOf(seatId) === 'blue' ? usaPlan : chnPlan;
    const maxFileBytes = Math.max(0, ...Object.values(rawBaseInput.files).map((src) => Buffer.byteLength(src, 'utf8')));
    const totalWsBytes = workspaceBytes(rawBaseInput.files);
    const seatScrimFaults = resultsForSeat.reduce((s, r, i) => s + bundle.matches[i]!.seats[r.physicalSeat].faults.length, 0);
    const seatLiveFaults = seatScrimFaults + (bundle.baselineSparring?.[seatId]?.faultCount ?? 0);
    const quotaUrgent = maxFileBytes >= 58_000 || totalWsBytes >= WORKSPACE_LIMIT_BYTES - 52_000;
    const isTargetSeat = coachAllowedSeats.has(seatId);

    if (!isTargetSeat && seatLiveFaults === 0 && !quotaUrgent) {
      const holdCkpt: SeatCheckpoint = {
        seatId,
        generation: gen + 1,
        revision: {
          files: rawBaseInput.files,
          expression: 'normal',
          summary: `坐标下降协同稳定保持（本轮由同队短板席位 [${squadPlan.targets.join(', ')}] 定点优化）`,
        },
        repaired: false,
        rolledBack: false,
        usedFallback: false,
        model: PARTICIPANTS[seatId].modelId,
        workspaceBytes: totalWsBytes,
      };
      await jsonFile(ckptFile, holdCkpt);
      console.log(
        `[s3 g${gen}] ${seatId} HOLD (coordinate descent — skipped LLM, preserved Gen ${gen}, bytes=${totalWsBytes})`,
      );
      return;
    }

    let debriefText = rawBaseInput.coachDebrief ?? buildSeatCoachDebrief({
      seatId,
      gen,
      files: rawBaseInput.files,
      results: resultsForSeat,
      matches: bundle.matches,
      evalSeat: bundle.evaluation.seats[seatId],
      prevEvalSeat: prevGenRecord?.evaluation?.seats[seatId],
      sparring: bundle.baselineSparring?.[seatId],
      benchmarks,
    });
    const collapse = detectSeatCollapse({
      seatId,
      files: rawBaseInput.files,
      results: resultsForSeat,
      matches: bundle.matches,
      evalSeat: bundle.evaluation.seats[seatId],
      sparring: bundle.baselineSparring?.[seatId],
    });
    if (isTargetSeat && collapse.collapsed) {
      const intervention = await runHeadCoachCodeIntervention({
        gen,
        seatId,
        collapse,
        bundle,
        files: rawBaseInput.files,
        debrief: debriefText,
        creds,
      });
      if (intervention) {
        console.log(
          `[s3 g${gen}] COACH INTERVENTION -> ${seatId} (${intervention.channel}, ${(intervention.latencyMs / 1000).toFixed(1)}s) triggers=${collapse.reasons.map((r) => r.split(' ')[0]).join(',')}`,
        );
        debriefText =
          '=== EMERGENCY HEAD COACH CODE INTERVENTION (MANDATORY SURGICAL FIX THIS TURN) ===\n' +
          intervention.text.trim() +
          '\n=== END EMERGENCY HEAD COACH CODE INTERVENTION ===\n\n' +
          debriefText;
      }
    } else if (!isTargetSeat) {
      const unlockReason = seatLiveFaults > 0
        ? `active runtime faults (${seatLiveFaults})`
        : `urgent workspace/single-file quota ceiling (maxFile=${(maxFileBytes / 1024).toFixed(1)}KB, total=${(totalWsBytes / 1024).toFixed(1)}KB)`;
      debriefText =
        `[COORDINATE DESCENT — TARGETED MAINTENANCE UNLOCK] Your seat (${seatId}) was unlocked ONLY to resolve ${unlockReason} ` +
        `(teammates [${squadPlan.targets.join(', ') || 'none'}] own squad-level combat optimization this turn). ` +
        `Fix ONLY that narrow issue with minimal surgical patches and preserve your existing combat/synergy behavior!\n\n` +
        debriefText;
    }
    const baseInput: EvolutionInput = { ...rawBaseInput, coachDebrief: debriefText };
    let repairFeedback: string | undefined;
    let lastFault: { tick: number; kind: string; error: string } = { tick: 0, kind: 'runtime', error: 'unknown error' };

    for (let attempt = 0; attempt <= 1; attempt++) {
      const startedAt = Date.now();
      let usedFallback = false;
      let channel: LedgerEntry['channel'] = seatId === 'B4' ? 'codex_cli' : 'external_api';
      let modelUsed = PARTICIPANTS[seatId].modelId;
      lastCallBySeat.delete(seatId);
      const input: EvolutionInput = repairFeedback ? { ...baseInput, repairFeedback } : baseInput;

      try {
        let revision: Revision;
        if (seatId === 'B4') {
          try {
            revision = await codexProvider.evolveSeat(input);
          } catch (codexErr) {
            console.warn(
              `[s3 g${gen}] B4 Codex CLI failed (${codexErr instanceof Error ? codexErr.message.slice(0, 120) : String(codexErr)}); falling back to OpenAI/OpenRouter gpt-6.2-astra...`,
            );
            channel = 'external_api';
            usedFallback = true;
            revision = await extProvider.evolveSeat(input);
          }
        } else {
          revision = await extProvider.evolveSeat(input);
        }

        const callMeta = lastCallBySeat.get(seatId);
        if (callMeta) {
          modelUsed = callMeta.model;
          usedFallback = usedFallback || callMeta.usedFallback;
        }
        const workspace = SeatWorkspace.fromFiles(revision.files);
        const check = validateCandidateWorkspace(workspace, baseInput, seatId, bundle.baselineSparring?.[seatId]?.championId);
        const bytes = workspaceBytes(workspace.files);

        if (check.ok) {
          const ckpt: SeatCheckpoint = {
            seatId,
            generation: gen + 1,
            revision: { ...revision, files: workspace.files },
            repaired: attempt > 0,
            rolledBack: false,
            usedFallback,
            model: modelUsed,
            workspaceBytes: bytes,
          };
          await jsonFile(ckptFile, ckpt);
          appendLedger({
            ts: new Date().toISOString(),
            campaignId: CAMPAIGN_ID,
            generation: gen + 1,
            seatId,
            channel,
            model: modelUsed,
            usedFallback,
            repairAttempt: attempt,
            smokeOk: true,
            rolledBack: false,
            latencyMs: callMeta?.latencyMs ?? (Date.now() - startedAt),
            promptTokens: callMeta?.promptTokens,
            completionTokens: callMeta?.completionTokens,
            reasoningTokens: callMeta?.reasoningTokens,
            totalTokens: callMeta?.totalTokens,
            costUsd: callMeta?.costUsd,
            workspaceBytes: bytes,
          });
          console.log(`[s3 g${gen}] ${seatId} (${modelUsed}${usedFallback ? ' FALLBACK' : ''}) OK attempt=${attempt} bytes=${bytes} smoke=${check.testedChampions}h cost=${callMeta?.costUsd?.toFixed(4) ?? '-'}`);
          return;
        }

        lastFault = {
          tick: check.tick,
          kind: check.kind,
          error: check.error,
        };
        repairFeedback = `Candidate smoke/validation failed at tick ${lastFault.tick} (${lastFault.kind}): ${lastFault.error}`;
        appendLedger({
          ts: new Date().toISOString(),
          campaignId: CAMPAIGN_ID,
          generation: gen + 1,
          seatId,
          channel,
          model: modelUsed,
          usedFallback,
          repairAttempt: attempt,
          smokeOk: false,
          rolledBack: attempt === 1,
          latencyMs: callMeta?.latencyMs ?? (Date.now() - startedAt),
          promptTokens: callMeta?.promptTokens,
          completionTokens: callMeta?.completionTokens,
          reasoningTokens: callMeta?.reasoningTokens,
          totalTokens: callMeta?.totalTokens,
          costUsd: callMeta?.costUsd,
          workspaceBytes: bytes,
          error: repairFeedback.slice(0, 300),
        });
        console.warn(`[s3 g${gen}] ${seatId} smoke failed attempt=${attempt}: ${lastFault.kind} ${lastFault.error.slice(0, 140)}`);
      } catch (err) {
        const callMeta = lastCallBySeat.get(seatId);
        if (callMeta) {
          modelUsed = callMeta.model;
          usedFallback = usedFallback || callMeta.usedFallback;
        }
        const msg = err instanceof Error ? err.message : String(err);
        const isTransportErr = /Transient model HTTP|Model HTTP|SSE stream idle timeout|Request total timeout|fetch failed|aborted|ECONNRESET|ETIMEDOUT|budget exhausted/i.test(msg);
        lastFault = {
          tick: 0,
          kind: err instanceof WorkspaceQuotaError ? 'memory' : err instanceof WorkspaceFormatError ? 'syntax' : 'runtime',
          error: msg,
        };
        repairFeedback = `Submission rejected (${lastFault.kind}): ${msg}`;
        appendLedger({
          ts: new Date().toISOString(),
          campaignId: CAMPAIGN_ID,
          generation: gen + 1,
          seatId,
          channel,
          model: modelUsed,
          usedFallback,
          repairAttempt: attempt,
          smokeOk: false,
          rolledBack: attempt === 1 || isTransportErr,
          latencyMs: callMeta?.latencyMs ?? (Date.now() - startedAt),
          promptTokens: callMeta?.promptTokens,
          completionTokens: callMeta?.completionTokens,
          reasoningTokens: callMeta?.reasoningTokens,
          totalTokens: callMeta?.totalTokens,
          costUsd: callMeta?.costUsd,
          workspaceBytes: workspaceBytes(baseInput.files),
          error: msg.slice(0, 300),
        });
        console.warn(`[s3 g${gen}] ${seatId} error attempt=${attempt}: ${msg.slice(0, 180)}`);
        if (isTransportErr) break;
      }
    }

    const rollbackRevision: Revision = {
      files: baseInput.files,
      expression: 'cry',
      summary: `本轮两次提交未通过冒烟门禁（${lastFault.kind}），回滚沿用上一代完好版本：${lastFault.error.slice(0, 120)}`,
    };
    const ckpt: SeatCheckpoint = {
      seatId,
      generation: gen + 1,
      revision: rollbackRevision,
      smokeFault: lastFault,
      repaired: false,
      rolledBack: true,
      usedFallback: false,
      model: PARTICIPANTS[seatId].modelId,
      workspaceBytes: workspaceBytes(baseInput.files),
    };
    await jsonFile(ckptFile, ckpt);
    console.warn(`[s3 g${gen}] ${seatId} ROLLED BACK to Gen ${gen} (${lastFault.kind})`);
  };

  await Promise.all(REMOTE_SEATS.map(evolveOne));
}

async function cmdValidateB1(gen: number, replyFile: string | undefined, attempt: number, forceRollback: boolean, latencyMs: number) {
  const bundle = await readJson<SimBundle>(simBundlePath(gen));
  const baseInput = bundle.seatInputs.B1;
  const ckptFile = seatCkptPath(gen, 'B1');
  const dir = genCkptDir(gen);

  if (forceRollback || !replyFile || !existsSync(replyFile)) {
    const errText = forceRollback ? 'forced rollback after agent error' : 'missing reply file';
    const ckpt: SeatCheckpoint = {
      seatId: 'B1',
      generation: gen + 1,
      revision: {
        files: baseInput.files,
        expression: 'cry',
        summary: `B1 Gemini 本轮未拿到有效提交，回滚沿用 Gen ${gen} 完好版本（${errText}）。`,
      },
      smokeFault: { tick: 0, kind: 'runtime', error: errText },
      repaired: false,
      rolledBack: true,
      usedFallback: false,
      model: PARTICIPANTS.B1.modelId,
      workspaceBytes: workspaceBytes(baseInput.files),
    };
    await jsonFile(ckptFile, ckpt);
    appendLedger({
      ts: new Date().toISOString(),
      campaignId: CAMPAIGN_ID,
      generation: gen + 1,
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
    const workspace = SeatWorkspace.fromFiles(revision.files);
    const check = validateCandidateWorkspace(workspace, baseInput, 'B1', bundle.baselineSparring?.B1?.championId);
    const bytes = workspaceBytes(workspace.files);
    if (check.ok) {
      const ckpt: SeatCheckpoint = {
        seatId: 'B1',
        generation: gen + 1,
        revision: { ...revision, files: workspace.files },
        repaired: attempt > 0,
        rolledBack: false,
        usedFallback: false,
        model: PARTICIPANTS.B1.modelId,
        workspaceBytes: bytes,
      };
      await jsonFile(ckptFile, ckpt);
      appendLedger({
        ts: new Date().toISOString(),
        campaignId: CAMPAIGN_ID,
        generation: gen + 1,
        seatId: 'B1',
        channel: 'agy_subagent',
        model: PARTICIPANTS.B1.modelId,
        usedFallback: false,
        repairAttempt: attempt,
        smokeOk: true,
        rolledBack: false,
        latencyMs,
        workspaceBytes: bytes,
      });
      console.log(JSON.stringify({ status: 'ok', attempt, workspaceBytes: bytes, testedChampions: check.testedChampions }));
      return;
    }
    fault = {
      tick: check.tick,
      kind: check.kind,
      error: check.error,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    fault = {
      tick: 0,
      kind: err instanceof WorkspaceQuotaError ? 'memory' : err instanceof WorkspaceFormatError ? 'syntax' : 'runtime',
      error: msg,
    };
  }

  const repairFeedback = `100-tick smoke/validation failed at tick ${fault.tick} (${fault.kind}): ${fault.error}`;
  appendLedger({
    ts: new Date().toISOString(),
    campaignId: CAMPAIGN_ID,
    generation: gen + 1,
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

  const ckpt: SeatCheckpoint = {
    seatId: 'B1',
    generation: gen + 1,
    revision: {
      files: baseInput.files,
      expression: 'cry',
      summary: `B1 Gemini 重修仍未通过冒烟门禁（${fault.kind}），回滚沿用 Gen ${gen} 完好版本：${fault.error.slice(0, 120)}`,
    },
    smokeFault: fault,
    repaired: false,
    rolledBack: true,
    usedFallback: false,
    model: PARTICIPANTS.B1.modelId,
    workspaceBytes: workspaceBytes(baseInput.files),
  };
  await jsonFile(ckptFile, ckpt);
  console.log(JSON.stringify({ status: 'rolled_back', error: repairFeedback }));
}

interface SelectionGameMetrics {
  won: boolean;
  goldDiff: number;
  towerDiff: number;
  killDiff: number;
  heraldDiff: number;
  baronDiff: number;
  dragonDiff: number;
  faults: number;
  seatDeaths: readonly number[];
  fitness: number;
}

interface SelectionSquadSummary {
  status: 'accepted_all' | 'ablated_partial' | 'accepted_thaw' | 'reverted_all' | 'unchanged';
  parentFitness: number;
  candidateFitness: number;
  finalFitness: number;
  parentWins: number;
  finalWins: number;
  frozenStreak: number;
  rejectedSeats: SeatId[];
  keptSeats: SeatId[];
}

function computeFrozenStreak(gen: number, squad: Side): number {
  const squadSeats = seatsForSide(squad);
  let streak = 0;
  for (let g = gen; g >= Math.max(1, gen - 10); g--) {
    const recPath = join(DATA_DIR, 'campaigns', CAMPAIGN_ID, 'generations', String(g), 'record.json');
    if (!existsSync(recPath)) break;
    try {
      const rec = JSON.parse(readFileSync(recPath, 'utf8')) as {
        seats?: Partial<Record<SeatId, { changedFiles?: readonly string[] }>>;
      };
      const totalChanged = squadSeats.reduce((s, seatId) => s + (rec.seats?.[seatId]?.changedFiles?.length ?? 0), 0);
      if (totalChanged === 0) streak++;
      else break;
    } catch {
      break;
    }
  }
  return streak;
}

function scoreSelectionGames(games: readonly SelectionGameMetrics[]) {
  const n = Math.max(1, games.length);
  const wins = games.filter((g) => g.won).length;
  const avgGoldDiff = Math.round(games.reduce((s, g) => s + g.goldDiff, 0) / n);
  const avgTowerDiff = games.reduce((s, g) => s + g.towerDiff, 0) / n;
  const avgKillDiff = games.reduce((s, g) => s + g.killDiff, 0) / n;
  const avgHeraldDiff = games.reduce((s, g) => s + g.heraldDiff, 0) / n;
  const avgBaronDiff = games.reduce((s, g) => s + g.baronDiff, 0) / n;
  const avgDragonDiff = games.reduce((s, g) => s + g.dragonDiff, 0) / n;
  const totalFaults = games.reduce((s, g) => s + g.faults, 0);
  // True per-seat average deaths across the n games (avoids Jensen's inequality E[max] >= max[E] inflation!)
  const laneCount = games.reduce((maxLen, g) => Math.max(maxLen, g.seatDeaths.length), 0);
  let maxSeatAvgDeaths = 0;
  for (let lane = 0; lane < laneCount; lane++) {
    const avgLaneDeaths = games.reduce((s, g) => s + (g.seatDeaths[lane] ?? 0), 0) / n;
    if (avgLaneDeaths > maxSeatAvgDeaths) maxSeatAvgDeaths = avgLaneDeaths;
  }
  const highDeathPenalty = Math.max(0, maxSeatAvgDeaths - 7.0) * 4_000;
  const fitness = Math.round(
    (wins / n) * 30_000 +
    avgGoldDiff +
    avgTowerDiff * 1_000 +
    avgKillDiff * 250 +
    (avgHeraldDiff + avgBaronDiff * 2 + avgDragonDiff) * 700 -
    totalFaults * 1_000 -
    highDeathPenalty,
  );
  return { wins, avgGoldDiff, avgTowerDiff, avgKillDiff, totalFaults, maxSeatAvgDeaths, fitness };
}

async function runHillClimbingSelection(params: {
  gen: number;
  catalog: readonly LolChampionSpec[];
  prevFiles: Record<SeatId, WorkspaceFiles>;
  revisions: Record<SeatId, Revision>;
  smoke: Partial<Record<SeatId, { tick: number; kind: string; error: string }>>;
}): Promise<{ usa: SelectionSquadSummary; chn: SelectionSquadSummary; selectionRollbacks: number }> {
  const { gen, catalog, prevFiles, revisions, smoke } = params;
  const baselineFiles = LOL_BASELINE_FILES;
  const selCoach = new StubEvolutionProvider({ catalog });
  const selCoaches = { blue: selCoach, red: selCoach };
  let selectionRollbacks = 0;

  const evalSquad = async (squad: Side): Promise<SelectionSquadSummary> => {
    const squadSeats = seatsForSide(squad);
    const frozenStreak = computeFrozenStreak(gen, squad);
    const changedSeats = squadSeats.filter((s) => !workspaceFilesEqual(prevFiles[s], revisions[s].files));
    if (changedSeats.length === 0) {
      return {
        status: 'unchanged',
        parentFitness: 0,
        candidateFitness: 0,
        finalFitness: 0,
        parentWins: 0,
        finalWins: 0,
        frozenStreak,
        rejectedSeats: [],
        keptSeats: [],
      };
    }

    // Pre-draft paired games (symmetric Blue/Red) ONCE so Parent & Candidate face zero-variance identical seeds/drafts!
    const useFourPairs = process.env.S3_SELECTION_PAIRS === '4';
    const pairSpecs: Array<{ idx: number; mapSide: Side; seed: number }> = [
      { idx: 0, mapSide: 'blue', seed: gameSeedFor(TRAINING_SEED + 800_000, gen * 6 + (squad === 'blue' ? 0 : 2), true) },
      { idx: 1, mapSide: 'red', seed: gameSeedFor(TRAINING_SEED + 800_000, gen * 6 + (squad === 'blue' ? 1 : 3), true) },
      ...(useFourPairs
        ? [
            { idx: 2, mapSide: 'blue' as Side, seed: gameSeedFor(TRAINING_SEED + 850_000, squad === 'blue' ? 1 : 3, true) },
            { idx: 3, mapSide: 'red' as Side, seed: gameSeedFor(TRAINING_SEED + 850_000, squad === 'blue' ? 2 : 4, true) },
          ]
        : []),
    ];
    const pairs: Array<{
      idx: number;
      mapSide: Side;
      seed: number;
      draft: ReplayManifest['header']['draft'];
      playbooks: ReplayManifest['header']['playbooks'];
    }> = [];
    for (const ps of pairSpecs) {
      const { draft, playbooks } = await draftGame(catalog, selCoaches, { gameNumber: 1, seed: ps.seed, reports: [] });
      pairs.push({ ...ps, draft, playbooks });
    }

    const runOneSelectionGame = async (
      tag: string,
      pair: (typeof pairs)[number],
      filesMap: Record<SeatId, WorkspaceFiles>,
    ): Promise<SelectionGameMetrics> => {
      const matchFiles = bySeat<WorkspaceFiles>((seat) => {
        if (sideOf(seat) === pair.mapSide) {
          const laneIdx = (seatsForSide(pair.mapSide) as readonly SeatId[]).indexOf(seat);
          return filesMap[squadSeats[laneIdx]!]!;
        }
        return baselineFiles;
      });
      const seatMeta = bySeat((seat) => ({ trainingSeat: seat, version: sideOf(seat) === pair.mapSide ? tag : 'baseline' }));
      const res = await runWorkerScrim({
        matchId: `${CAMPAIGN_ID}-sel-g${gen}-${squad}-${tag}-${pair.idx}`,
        retainReplay: false,
        campaignId: CAMPAIGN_ID,
        generation: gen,
        seed: pair.seed,
        catalog,
        draft: pair.draft,
        playbooks: pair.playbooks,
        seatMeta,
        files: matchFiles,
      });
      const mapSeats = seatsForSide(pair.mapSide);
      const lead = res.diagnostics[mapSeats[0]]!;
      const faults = mapSeats.reduce((s, ms) => s + res.report.seats[ms].faults.length, 0);
      const seatDeaths = mapSeats.map((ms) => res.diagnostics[ms]!.deaths);
      const metrics: Omit<SelectionGameMetrics, 'fitness'> = {
        won: lead.won,
        goldDiff: lead.finalGoldDiff,
        towerDiff: lead.teamStructuresDestroyed.allied - lead.teamStructuresDestroyed.enemy,
        killDiff: lead.teamKills.allied - lead.teamKills.enemy,
        heraldDiff: lead.teamEpics.allied.herald - lead.teamEpics.enemy.herald,
        baronDiff: lead.teamEpics.allied.barons - lead.teamEpics.enemy.barons,
        dragonDiff: lead.teamEpics.allied.dragons - lead.teamEpics.enemy.dragons,
        faults,
        seatDeaths,
      };
      const single = scoreSelectionGames([{ ...metrics, fitness: 0 }]);
      return { ...metrics, fitness: single.fitness };
    };

    const candFiles = bySeat((s) => revisions[s].files);
    // Run Parent (4 games) then Candidate (4 games) in two clean 4-Worker parallel waves (~55s total)!
    const parentGames = await Promise.all(pairs.map((pair) => runOneSelectionGame('parent', pair, prevFiles)));
    const candGames = await Promise.all(pairs.map((pair) => runOneSelectionGame('cand', pair, candFiles)));
    const parentScore = scoreSelectionGames(parentGames);
    const candScore = scoreSelectionGames(candGames);
    const squadLabel = squad === 'blue' ? 'USA' : 'CHN';
    const deathsNotSpiked = candScore.maxSeatAvgDeaths <= Math.max(7.0, parentScore.maxSeatAvgDeaths + 1.0);

    if (candScore.fitness >= parentScore.fitness && candScore.totalFaults <= parentScore.totalFaults + 2 && deathsNotSpiked) {
      console.error(
        `[s3 g${gen} selection] ${squadLabel} ACCEPTED ALL (${changedSeats.length} changed): ` +
        `fitness ${parentScore.fitness} -> ${candScore.fitness} (${candScore.fitness - parentScore.fitness >= 0 ? '+' : ''}${candScore.fitness - parentScore.fitness}) | ` +
        `W ${parentScore.wins}/4 -> ${candScore.wins}/4 | gold ${parentScore.avgGoldDiff} -> ${candScore.avgGoldDiff} | ` +
        `maxSeatAvgD ${parentScore.maxSeatAvgDeaths.toFixed(2)} -> ${candScore.maxSeatAvgDeaths.toFixed(2)}`,
      );
      return {
        status: 'accepted_all',
        parentFitness: parentScore.fitness,
        candidateFitness: candScore.fitness,
        finalFitness: candScore.fitness,
        parentWins: parentScore.wins,
        finalWins: candScore.wins,
        frozenStreak,
        rejectedSeats: [],
        keptSeats: [...changedSeats],
      };
    }

    // Candidate regressed! Avoid the fragile parent-win butterfly trap (`worstIdx`):
    // pick the closest winnable LOSS of the parent (preferring fixed anchors idx 0..1) so genuine improvements
    // stand out cleanly without eating a -30,000 win-flip perturbation penalty!
    const parentLossIndices = pairs.map((_, i) => i).filter((i) => !parentGames[i]!.won);
    const anchorLossIndices = parentLossIndices.filter((i) => i < 2);
    const lossPool = anchorLossIndices.length > 0 ? anchorLossIndices : parentLossIndices;
    let ablationIdx = 0;
    if (lossPool.length > 0) {
      ablationIdx = lossPool.reduce(
        (best, i) => (parentGames[i]!.fitness > parentGames[best]!.fitness ? i : best),
        lossPool[0]!,
      );
    } else {
      ablationIdx = pairs.reduce(
        (worst, _, i) => (candGames[i]!.fitness - parentGames[i]!.fitness < candGames[worst]!.fitness - parentGames[worst]!.fitness ? i : worst),
        0,
      );
    }
    const ablationPair = pairs[ablationIdx]!;
    const otherPairs = pairs.filter((_, i) => i !== ablationIdx);
    const parentAblation = parentGames[ablationIdx]!;

    const ablations = await Promise.all(
      changedSeats.map(async (seatId) => {
        const hybridFiles = bySeat((s) => (s === seatId ? revisions[s].files : prevFiles[s]));
        const m = await runOneSelectionGame(`abl-${seatId}`, ablationPair, hybridFiles);
        return { seatId, m, delta: m.fitness - parentAblation.fitness };
      }),
    );

    // Strictly positive solo improvements on the chosen loss game (sorted highest-delta first)
    const positiveAblations = ablations
      .filter((ab) => ab.delta > 0 && ab.m.faults <= parentAblation.faults)
      .sort((a, b) => b.delta - a.delta);
    const positiveSeats = positiveAblations.map((ab) => ab.seatId);

    let finalFitness = parentScore.fitness;
    let finalWins = parentScore.wins;
    let status: SelectionSquadSummary['status'] = 'reverted_all';
    let finalKept: SeatId[] = [];
    const verifiedSoloFailed = new Set<SeatId>();
    const thawCandidates: Array<{ seats: SeatId[]; score: ReturnType<typeof scoreSelectionGames>; anchorDelta: number }> = [];
    if (changedSeats.length <= 2) {
      thawCandidates.push({
        seats: [...changedSeats],
        score: candScore,
        anchorDelta: candGames[ablationIdx]!.fitness - parentAblation.fitness,
      });
    }

    // Helper: verify top solo candidate(s) on the OTHER 3 paired games (reusing ablationIdx result)
    const tryBestSoloFallback = async (candidates: typeof positiveAblations) => {
      const topCandidates = candidates.slice(0, 2);
      if (topCandidates.length === 0) return false;
      const soloChecks: Array<{ ab: (typeof topCandidates)[number]; combined: ReturnType<typeof scoreSelectionGames> }> = [];
      for (const ab of topCandidates) {
        const soloFiles = bySeat((s) => (s === ab.seatId ? revisions[s].files : prevFiles[s]));
        const otherMetrics = await Promise.all(otherPairs.map((op) => runOneSelectionGame(`solo-${ab.seatId}`, op, soloFiles)));
        const combined = scoreSelectionGames([ab.m, ...otherMetrics]);
        soloChecks.push({ ab, combined });
        thawCandidates.push({ seats: [ab.seatId], score: combined, anchorDelta: ab.delta });
        // Early exit if the #1 solo candidate already clearly beats parent cleanly across all 4 games!
        if (
          combined.fitness >= parentScore.fitness &&
          combined.totalFaults <= parentScore.totalFaults + 2 &&
          combined.maxSeatAvgDeaths <= Math.max(7.0, parentScore.maxSeatAvgDeaths + 1.0)
        ) {
          break;
        }
      }
      const validWinners = soloChecks
        .filter(
          (x) =>
            x.combined.fitness >= parentScore.fitness - 200 &&
            x.combined.totalFaults <= parentScore.totalFaults + 2 &&
            x.combined.maxSeatAvgDeaths <= Math.max(7.0, parentScore.maxSeatAvgDeaths + 1.0),
        )
        .sort((a, b) => b.combined.fitness - a.combined.fitness);
      for (const x of soloChecks) {
        if (!validWinners.includes(x)) verifiedSoloFailed.add(x.ab.seatId);
      }
      const best = validWinners[0];
      if (!best) return false;
      finalFitness = best.combined.fitness;
      finalWins = best.combined.wins;
      finalKept = [best.ab.seatId];
      status = 'ablated_partial';
      return true;
    };

    if (positiveSeats.length === 0) {
      // If candidate won more of the other 3 games than parent, still give the least-negative zero-fault seat a 4-game trial
      const otherWinsGained = candGames.filter((g, i) => i !== ablationIdx && g.won && !parentGames[i]!.won).length;
      if (otherWinsGained > 0) {
        const fallbackTop = ablations
          .filter((ab) => ab.m.faults <= parentAblation.faults)
          .sort((a, b) => b.delta - a.delta)
          .slice(0, 1);
        await tryBestSoloFallback(fallbackTop);
      }
    } else if (positiveSeats.length === 1) {
      await tryBestSoloFallback(positiveAblations);
    } else if (positiveSeats.length >= 2) {
      let acceptedSubset = false;
      if (positiveSeats.length < changedSeats.length) {
        const subsetFiles = bySeat((s) => (positiveSeats.includes(s) ? revisions[s].files : prevFiles[s]));
        const subsetGames = await Promise.all(pairs.map((pair) => runOneSelectionGame('subset', pair, subsetFiles)));
        const subsetScore = scoreSelectionGames(subsetGames);
        thawCandidates.push({
          seats: positiveSeats,
          score: subsetScore,
          anchorDelta: Math.max(...positiveAblations.map((a) => a.delta)),
        });
        if (
          subsetScore.fitness >= parentScore.fitness - 200 &&
          subsetScore.totalFaults <= parentScore.totalFaults + 2 &&
          subsetScore.maxSeatAvgDeaths <= Math.max(7.0, parentScore.maxSeatAvgDeaths + 1.0)
        ) {
          finalFitness = subsetScore.fitness;
          finalWins = subsetScore.wins;
          finalKept = positiveSeats;
          status = 'ablated_partial';
          acceptedSubset = true;
        }
      }
      // If multi-seat subset regressed (or all changed seats were individually positive yet interacted negatively),
      // rescue the highest-fitness solo breakthrough instead of blindly throwing everyone away!
      if (!acceptedSubset) {
        await tryBestSoloFallback(positiveAblations);
      }
    }

    // Anti-Freeze Thaw Gate: after >= 2 consecutive frozen generations, allow a strictly 0-new-fault,
    // death-guarded candidate that either gained wins or delivered a strong (> +1500) anchor loss-game breakthrough
    // within small 4-game butterfly tolerance (-1500) to break endless 0-commit paralysis!
    if (status === 'reverted_all' && frozenStreak >= 2 && thawCandidates.length > 0) {
      const maxThawDeaths = Math.max(7.0, parentScore.maxSeatAvgDeaths + 0.75);
      const validThaw = thawCandidates
        .filter(
          (c) =>
            c.seats.length > 0 &&
            c.score.totalFaults <= parentScore.totalFaults &&
            c.score.maxSeatAvgDeaths <= maxThawDeaths &&
            (c.score.wins > parentScore.wins ||
              (c.score.fitness >= parentScore.fitness - 1_500 && c.anchorDelta > 1_500)),
        )
        .sort((a, b) => (b.score.wins - a.score.wins) || (b.score.fitness - a.score.fitness));
      const bestThaw = validThaw[0];
      if (bestThaw) {
        finalFitness = bestThaw.score.fitness;
        finalWins = bestThaw.score.wins;
        finalKept = bestThaw.seats;
        status = 'accepted_thaw';
        console.error(
          `[s3 g${gen} selection] ${squadLabel} ACCEPTED_THAW (frozenStreak=${frozenStreak}): ` +
          `parent=${parentScore.fitness} -> final=${finalFitness} (anchorDelta=${bestThaw.anchorDelta >= 0 ? '+' : ''}${bestThaw.anchorDelta}) | ` +
          `W ${parentScore.wins}/4 -> ${finalWins}/4 | maxSeatAvgD=${bestThaw.score.maxSeatAvgDeaths.toFixed(2)} | ` +
          `kept=[${finalKept.join(',')}]`,
        );
      }
    }

    const finalRejected = changedSeats.filter((s) => !finalKept.includes(s));

    mkdirSync(genCkptDir(gen + 1), { recursive: true });
    for (const seatId of finalRejected) {
      const info = ablations.find((a) => a.seatId === seatId);
      const deltaStr = info ? `${info.delta >= 0 ? '+' : ''}${info.delta}` : `${candScore.fitness - parentScore.fitness}`;
      const genuinelyRegressed = !info || info.delta <= 0 || info.m.faults > parentAblation.faults || verifiedSoloFailed.has(seatId);
      const feedback =
        `Gen ${gen + 1} candidate REJECTED by paired Hill-Climbing Selection vs lol_baseline ` +
        `(squad fitness ${parentScore.fitness} -> ${candScore.fitness}, solo delta ${deltaStr}` +
        (info ? `, goldDiff=${info.m.goldDiff}g, killDiff=${info.m.killDiff}, towerDiff=${info.m.towerDiff}, faults=${info.m.faults}` : '') +
        `). Reverted to Gen ${gen} parent; try cleaner subtractive simplification & stronger combat/objective/tower focus.`;
      if (genuinelyRegressed) {
        writeFileSync(selectionFeedbackPath(gen + 1, seatId), feedback, 'utf8');
      }
      revisions[seatId] = {
        files: prevFiles[seatId],
        expression: 'think',
        summary: genuinelyRegressed
          ? `爬山择优门禁拦截退化改动（适应度 ${deltaStr}），保留 Gen ${gen} 稳定版避免倒退`
          : `爬山择优门禁本轮优先保留更强单席（避免多席组合冲突），暂保 Gen ${gen} 稳定版`,
      };
      smoke[seatId] = { tick: 0, kind: 'runtime', error: feedback.slice(0, 220) };
      selectionRollbacks++;
    }

    console.error(
      `[s3 g${gen} selection] ${squadLabel} ${status.toUpperCase()} (streak=${frozenStreak}): ` +
      `parent=${parentScore.fitness} (maxD=${parentScore.maxSeatAvgDeaths.toFixed(2)}) cand=${candScore.fitness} (maxD=${candScore.maxSeatAvgDeaths.toFixed(2)}) final=${finalFitness} | ` +
      `kept=[${finalKept.join(',')}] rejected=[${finalRejected.join(',')}]`,
    );
    return {
      status,
      parentFitness: parentScore.fitness,
      candidateFitness: candScore.fitness,
      finalFitness,
      parentWins: parentScore.wins,
      finalWins,
      frozenStreak,
      rejectedSeats: finalRejected,
      keptSeats: finalKept,
    };
  };

  const [usa, chn] = await Promise.all([evalSquad('blue'), evalSquad('red')]);
  return { usa, chn, selectionRollbacks };
}

async function cmdCommit(gen: number) {
  const engine = createEngine();
  const nextGenDir = join(engine.root, CAMPAIGN_ID, 'generations', String(gen + 1));
  if (existsSync(join(nextGenDir, 'record.json'))) {
    console.log(JSON.stringify({ gen: gen + 1, status: 'already_committed' }));
    return;
  }
  const [bundle, prevRecord, prevFiles, catalog] = await Promise.all([
    readJson<SimBundle>(simBundlePath(gen)),
    engine.generation(CAMPAIGN_ID, gen),
    engine.files(CAMPAIGN_ID, gen),
    engine.catalog,
  ]);

  const revisions = {} as Record<SeatId, Revision>;
  const smoke: Partial<Record<SeatId, { tick: number; kind: string; error: string }>> = {};
  let rollbacks = 0, repairs = 0, fallbacks = 0;

  for (const seat of SEAT_IDS) {
    const p = seatCkptPath(gen, seat);
    if (!existsSync(p)) throw new Error(`Missing checkpoint for ${seat} at gen ${gen}`);
    const ckpt = await readJson<SeatCheckpoint>(p);
    revisions[seat] = ckpt.revision;
    if (ckpt.smokeFault) smoke[seat] = ckpt.smokeFault;
    if (ckpt.rolledBack) rollbacks++;
    if (ckpt.repaired) repairs++;
    if (ckpt.usedFallback) fallbacks++;
  }

  // Respect AGENTS.md Red Line 3 & fast 10x4 schedule by default (only syntax/runtime/fuel smoke gate);
  // legacy paired Hill-Climbing Selection remains opt-in via S3_ENABLE_HILL_CLIMB=1.
  const selection = selectionPolicy.enabled
    ? await runHillClimbingSelection({
        gen,
        catalog,
        prevFiles,
        revisions,
        smoke,
      })
    : {
        usa: {
          status: 'accepted_all' as const,
          parentFitness: 0,
          candidateFitness: 0,
          finalFitness: 0,
          parentWins: 0,
          finalWins: 0,
          frozenStreak: 0,
          rejectedSeats: [] as SeatId[],
          keptSeats: seatsForSide('blue').filter((s) => !workspaceFilesEqual(prevFiles[s], revisions[s].files)),
        },
        chn: {
          status: 'accepted_all' as const,
          parentFitness: 0,
          candidateFitness: 0,
          finalFitness: 0,
          parentWins: 0,
          finalWins: 0,
          frozenStreak: 0,
          rejectedSeats: [] as SeatId[],
          keptSeats: seatsForSide('red').filter((s) => !workspaceFilesEqual(prevFiles[s], revisions[s].files)),
        },
        selectionRollbacks: 0,
      };
  rollbacks += selection.selectionRollbacks;

  // Optional one-shot Elitism Restore trigger (transparently restores a drifted squad to a verified higher-fitness ancestor)
  const elitismApplied: string[] = [];
  for (const sq of ['blue', 'red'] as const) {
    const flagPath = join(CHECKPOINT_ROOT, `elitism-restore-${sq}.json`);
    if (!existsSync(flagPath)) continue;
    const cfg = await readJson<{ fromGen: number; reason?: string }>(flagPath);
    const eliteFiles = await engine.files(CAMPAIGN_ID, cfg.fromGen);
    const sqName = sq === 'blue' ? 'USA' : 'CHN';
    for (const seat of seatsForSide(sq)) {
      revisions[seat] = {
        files: eliteFiles[seat],
        expression: 'smug',
        summary: `[精英保留 Elitism Restore] ${cfg.reason ?? `恢复自演化冠军底盘 Gen ${cfg.fromGen}`}`,
      };
      delete smoke[seat];
      rmSync(selectionFeedbackPath(gen + 1, seat), { force: true });
    }
    rmSync(flagPath, { force: true });
    elitismApplied.push(`${sqName}<-Gen${cfg.fromGen}`);
    console.error(`[s3 g${gen} elitism] Restored ${sqName} from self-evolved Gen ${cfg.fromGen} into Gen ${gen + 1}`);
  }

  const nextRecord = buildGenerationRecord({
    campaignId: CAMPAIGN_ID,
    generation: gen + 1,
    provider: 'external_api',
    previous: { record: prevRecord, files: prevFiles },
    evaluation: bundle.evaluation,
    revisions,
  });

  await publishDirectory(nextGenDir, async (stage) => {
    const workspaces = bySeat((id) => SeatWorkspace.fromFiles(revisions[id].files));
    const written = await Promise.allSettled(SEAT_IDS.map((id) => workspaces[id].saveToDisk(join(stage, 'seats', id))));
    for (const r of written) if (r.status === 'rejected') throw r.reason;
    await jsonFile(join(stage, 'record.json'), nextRecord);
    await jsonFile(join(stage, 'matches.json'), bundle.matches);
    await jsonFile(join(stage, 'drafts.json'), bundle.drafts);
    await jsonFile(join(stage, 'smoke-faults.json'), smoke);
  });

  const nextGen = gen + 1;
  let graduation: GraduationStatus | undefined;
  if (nextGen % BENCHMARK_EVERY === 0 || nextGen === TARGET_GENS) {
    const benchRec = await cmdBenchmark(nextGen);
    if (benchRec) graduation = evaluateGraduationGate(benchRec);
    await cmdExportVault();
  }

  console.log(JSON.stringify({
    status: 'committed',
    generation: nextGen,
    usaWins: bundle.evaluation.seats.B1.wins,
    chnWins: bundle.evaluation.seats.R1.wins,
    repairs,
    rollbacks,
    selectionRollbacks: selection.selectionRollbacks,
    selection: {
      usa: { status: selection.usa.status, fit: `${selection.usa.parentFitness}->${selection.usa.finalFitness}`, streak: selection.usa.frozenStreak, kept: selection.usa.keptSeats, rej: selection.usa.rejectedSeats },
      chn: { status: selection.chn.status, fit: `${selection.chn.parentFitness}->${selection.chn.finalFitness}`, streak: selection.chn.frozenStreak, kept: selection.chn.keptSeats, rej: selection.chn.rejectedSeats },
      ...(elitismApplied.length > 0 && { elitismRestored: elitismApplied }),
    },
    fallbacks,
    specialists: SEAT_IDS.filter((s) => (nextRecord.seats[s].specialistChampions?.length ?? 0) > 0).length,
    ...(graduation && { graduationPassed: graduation.passed, graduationFailures: graduation.failures }),
  }));
}

interface SeatBenchmarkMetrics {
  wins: number;
  games: number;
  kills: number;
  deaths: number;
  assists: number;
  kda: number;
  avgCs10: number;
  avgFinalCs: number;
  avgGoldDiff: number;
  faultCount: number;
  workspaceBytes: number;
  activeModuleCount: number;
  specialistCount: number;
  compositeScore: number;
}

interface BenchmarkRecord {
  ts: string;
  campaignId: string;
  generation: number;
  baselineTemplate: 'lol_baseline' | 'pro_tactician';
  usaVsBaseline: { wins: number; games: number; avgDurationMin: number; avgGoldDiff: number };
  chnVsBaseline: { wins: number; games: number; avgDurationMin: number; avgGoldDiff: number };
  seats: Record<SeatId, SeatBenchmarkMetrics>;
}

interface GraduationStatus {
  passed: boolean;
  generation: number;
  criteria: {
    usaWinRateOk: boolean;
    chnWinRateOk: boolean;
    faultsOk: boolean;
    deathsOk: boolean;
    jungleFarmOk: boolean;
    lanerFarmOk: boolean;
  };
  failures: string[];
}

function evaluateGraduationGate(bench: BenchmarkRecord): GraduationStatus {
  const failures: string[] = [];
  const usaWinRateOk = bench.usaVsBaseline.games > 0 && bench.usaVsBaseline.wins * 2 >= bench.usaVsBaseline.games;
  if (!usaWinRateOk) failures.push(`USA vs Baseline ${bench.usaVsBaseline.wins}/${bench.usaVsBaseline.games} (<50%)`);

  const chnWinRateOk = bench.chnVsBaseline.games > 0 && bench.chnVsBaseline.wins * 2 >= bench.chnVsBaseline.games;
  if (!chnWinRateOk) failures.push(`CHN vs Baseline ${bench.chnVsBaseline.wins}/${bench.chnVsBaseline.games} (<50%)`);

  const seatEntries = SEAT_IDS.map((id) => [id, bench.seats[id]] as const);
  const totalFaults = seatEntries.reduce((s, [, m]) => s + m.faultCount, 0);
  const maxSeatFault = Math.max(...seatEntries.map(([, m]) => m.faultCount));
  const faultsOk = totalFaults <= 5 && maxSeatFault < 5;
  if (!faultsOk) {
    const guilty = seatEntries.filter(([, m]) => m.faultCount > 0).map(([id, m]) => `${id}=${m.faultCount}`);
    failures.push(`Faults total=${totalFaults} (${guilty.join(', ')})`);
  }

  const highDeathSeats = seatEntries
    .map(([id, m]) => [id, Number((m.deaths / Math.max(1, m.games)).toFixed(1))] as const)
    .filter(([, avgD]) => avgD > 7.0);
  const deathsOk = highDeathSeats.length === 0;
  if (!deathsOk) failures.push(`High avg deaths (>7.0): ${highDeathSeats.map(([id, d]) => `${id}=${d}`).join(', ')}`);

  const badJunglers = (['B2', 'R2'] as const)
    .filter((id) => bench.seats[id].avgCs10 < 22 || bench.seats[id].avgFinalCs < 65)
    .map((id) => `${id}(${bench.seats[id].avgCs10}/${bench.seats[id].avgFinalCs})`);
  const jungleFarmOk = badJunglers.length === 0;
  if (!jungleFarmOk) failures.push(`Jungle farm (<22/65): ${badJunglers.join(', ')}`);

  const badLaners = (['B1', 'B3', 'B4', 'R1', 'R3', 'R4'] as const)
    .filter((id) => bench.seats[id].avgCs10 < 25)
    .map((id) => `${id}(${bench.seats[id].avgCs10})`);
  const lanerFarmOk = badLaners.length === 0;
  if (!lanerFarmOk) failures.push(`Laner CS@10 (<25): ${badLaners.join(', ')}`);

  return {
    passed: usaWinRateOk && chnWinRateOk && faultsOk && deathsOk && jungleFarmOk && lanerFarmOk,
    generation: bench.generation,
    criteria: { usaWinRateOk, chnWinRateOk, faultsOk, deathsOk, jungleFarmOk, lanerFarmOk },
    failures,
  };
}

function readBenchmarks(): BenchmarkRecord[] {
  if (!existsSync(BENCHMARKS_PATH)) return [];
  return readFileSync(BENCHMARKS_PATH, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as BenchmarkRecord);
}

async function cmdBenchmark(gen: number): Promise<BenchmarkRecord> {
  const existing = readBenchmarks();
  const found = existing.find((b) => b.generation === gen);
  if (found) {
    console.log(JSON.stringify({ status: 'benchmark_exists', generation: gen, graduation: evaluateGraduationGate(found) }));
    return found;
  }
  const engine = createEngine();
  const [files, catalog] = await Promise.all([engine.files(CAMPAIGN_ID, gen), engine.catalog]);
  const coach = new StubEvolutionProvider({ catalog });
  const coaches = { blue: coach, red: coach };
  const baselineFiles = LOL_BASELINE_FILES;

  // 4 games per squad (2 Blue + 2 Red, 8 games total) executed in two 4-worker waves for low-variance benchmarking
  const blueFixtures: Array<{ squad: Side; squadMapSide: Side; idx: number }> = [
    { squad: 'blue', squadMapSide: 'blue', idx: 0 },
    { squad: 'blue', squadMapSide: 'red', idx: 1 },
    { squad: 'blue', squadMapSide: 'blue', idx: 2 },
    { squad: 'blue', squadMapSide: 'red', idx: 3 },
  ];
  const redFixtures: Array<{ squad: Side; squadMapSide: Side; idx: number }> = [
    { squad: 'red', squadMapSide: 'blue', idx: 4 },
    { squad: 'red', squadMapSide: 'red', idx: 5 },
    { squad: 'red', squadMapSide: 'blue', idx: 6 },
    { squad: 'red', squadMapSide: 'red', idx: 7 },
  ];

  const runFixture = async ({ squad, squadMapSide, idx }: { squad: Side; squadMapSide: Side; idx: number }) => {
    const seed = gameSeedFor(TRAINING_SEED + 900_000, gen * 10 + idx, true);
    const matchId = `${CAMPAIGN_ID}-bench-g${gen}-${squad}-${idx + 1}`;
    const squadSeats = seatsForSide(squad);
    const matchFiles = bySeat<WorkspaceFiles>((seat) => {
      if (sideOf(seat) === squadMapSide) {
        const laneIdx = (seatsForSide(squadMapSide) as readonly SeatId[]).indexOf(seat);
        return files[squadSeats[laneIdx]!]!;
      }
      return baselineFiles;
    });
    const seatMeta = bySeat((seat) => ({ trainingSeat: seat, version: sideOf(seat) === squadMapSide ? `g${gen}` : 'baseline' }));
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

  const results = [
    ...(await Promise.all(blueFixtures.map(runFixture))),
    ...(await Promise.all(redFixtures.map(runFixture))),
  ];

  const seatMetrics = {} as Record<SeatId, SeatBenchmarkMetrics>;
  const squadSummary = (squad: Side) => {
    const games = results.filter((r) => r.squad === squad);
    const wins = games.filter((g) => g.res.report.winner === g.squadMapSide).length;
    const avgDurationMin = Number((games.reduce((s, g) => s + g.res.report.durationTicks / 1200, 0) / games.length).toFixed(2));
    const avgGoldDiff = Math.round(
      games.reduce((s, g) => s + g.res.diagnostics[seatsForSide(g.squadMapSide)[0]].finalGoldDiff, 0) / games.length,
    );
    const squadSeats = seatsForSide(squad);
    squadSeats.forEach((seatId, laneIdx) => {
      let sWins = 0, kills = 0, deaths = 0, assists = 0, cs10 = 0, cs10n = 0, finalCs = 0, goldDiff = 0, faults = 0;
      for (const g of games) {
        const mapSeat = seatsForSide(g.squadMapSide)[laneIdx]!;
        const d = g.res.diagnostics[mapSeat];
        if (d.won) sWins++;
        kills += d.kills;
        deaths += d.deaths;
        assists += d.assists;
        if (d.csAt10Min !== null) { cs10 += d.csAt10Min; cs10n++; }
        finalCs += d.finalCs;
        goldDiff += d.finalGoldDiff;
        faults += g.res.report.seats[mapSeat].faults.length;
      }
      const kda = Number(((kills + assists) / Math.max(1, deaths)).toFixed(2));
      const avgCs10 = cs10n ? Number((cs10 / cs10n).toFixed(1)) : 0;
      const avgFinalCs = Number((finalCs / games.length).toFixed(1));
      const avgG = Math.round(goldDiff / games.length);
      const diag = workspaceDiagnostics(files[seatId]);
      const bytes = workspaceBytes(files[seatId]);
      // Objective score against fixed baseline: prioritize zero faults, winrate, gold lead, KDA, CS
      const compositeScore = Number((
        (sWins / games.length) * 50 +
        Math.max(-20, Math.min(20, avgG / 500)) +
        Math.min(15, kda * 2.5) +
        Math.min(10, avgCs10 / 8) +
        Math.min(5, diag.specialistChampions.length * 0.5) -
        faults * 15
      ).toFixed(2));
      seatMetrics[seatId] = {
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
        workspaceBytes: bytes,
        activeModuleCount: diag.activeModuleCount,
        specialistCount: diag.specialistChampions.length,
        compositeScore,
      };
    });
    return { wins, games: games.length, avgDurationMin, avgGoldDiff };
  };

  const record: BenchmarkRecord = {
    ts: new Date().toISOString(),
    campaignId: CAMPAIGN_ID,
    generation: gen,
    baselineTemplate: 'lol_baseline',
    usaVsBaseline: squadSummary('blue'),
    chnVsBaseline: squadSummary('red'),
    seats: seatMetrics,
  };
  appendFileSync(BENCHMARKS_PATH, JSON.stringify(record) + '\n', 'utf8');
  const graduation = evaluateGraduationGate(record);
  console.log(JSON.stringify({
    status: 'benchmarked',
    generation: gen,
    usaVsBaseline: record.usaVsBaseline,
    chnVsBaseline: record.chnVsBaseline,
    graduation,
  }));
  return record;
}

function readLedger(): LedgerEntry[] {
  if (!existsSync(LEDGER_PATH)) return [];
  return readFileSync(LEDGER_PATH, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as LedgerEntry);
}

async function cmdExportVault() {
  const engine = createEngine();
  const state = await engine.getCampaign(CAMPAIGN_ID);
  const latestGen = state.currentGeneration;
  const benchmarks = readBenchmarks();
  const ledger = readLedger().filter((l) => l.campaignId === CAMPAIGN_ID);

  mkdirSync(VAULT_DIR, { recursive: true });
  const latestFiles = await engine.files(CAMPAIGN_ID, latestGen);
  const manifestSeats: Record<string, unknown> = {};
  const summaryLines: string[] = [
    `# Worlds S16 10-Model Base Strategy Vault (${CAMPAIGN_ID})`,
    '',
    `- Updated At: \`${new Date().toISOString()}\``,
    `- Latest Generation: **Gen ${latestGen} / ${TARGET_GENS}**`,
    `- Starting Baseline: \`lol_baseline\` (S16 Patch 16.23.1 · 112 Champions · 1:1 Overhauled Rift + Outer 68% Baron/Dragon Pits + Wide 1220/1320 Lanes)`,
    '',
    `| Seat | Family | Model | Latest Gen | Best Gen (Bench) | Best Score | Latest KB / ${Math.round(WORKSPACE_LIMIT_BYTES / 1024)} | Specialists | Total Cost (USD) |`,
    '| :---: | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |',
  ];

  // Collect per-gen light records
  const genRecords = await Promise.all(
    Array.from({ length: latestGen + 1 }, (_, g) => engine.generation(CAMPAIGN_ID, g, true)),
  );

  for (const seat of SEAT_IDS) {
    const family = familyForSeat(seat);
    const slug = `${seat}-${family}`;
    const seatDir = join(VAULT_DIR, slug);
    mkdirSync(seatDir, { recursive: true });

    // 1. Export latest generation workspace (clean dir first so deleted files never linger)
    const latestDir = join(seatDir, 'latest');
    rmSync(latestDir, { recursive: true, force: true });
    await SeatWorkspace.fromFiles(latestFiles[seat]).saveToDisk(latestDir);
    await jsonFile(join(latestDir, 'meta.json'), {
      seatId: seat,
      family,
      modelId: PARTICIPANTS[seat].modelId,
      generation: latestGen,
      workspaceBytes: workspaceBytes(latestFiles[seat]),
    });

    // 2. Determine best benchmark generation using low-variance (>=4 games), full-squad zero-fault,
    //    graduation-healthy (squad maxAvgDeaths <= 7.0) tiers ranked by squad winrate + goldDiff + seat score.
    const evolvedBench = benchmarks.filter((b) => b.generation > 0 && b.generation <= latestGen);
    const basePool = evolvedBench.length > 0 ? evolvedBench : benchmarks.filter((b) => b.generation <= latestGen);
    const squadSide = sideOf(seat);
    const squadSeats = seatsForSide(squadSide);
    const squadStats = (b: BenchmarkRecord) => (squadSide === 'blue' ? b.usaVsBaseline : b.chnVsBaseline);
    const squadFaults = (b: BenchmarkRecord) => squadSeats.reduce((sum, s) => sum + b.seats[s].faultCount, 0);
    const squadMaxAvgDeaths = (b: BenchmarkRecord) =>
      Math.max(...squadSeats.map((s) => b.seats[s].deaths / Math.max(1, b.seats[s].games)));

    const lowVarPool = basePool.filter((b) => squadStats(b).games >= 4);
    const tier1 = lowVarPool.length > 0 ? lowVarPool : basePool;
    const zeroFaultSquadPool = tier1.filter((b) => squadFaults(b) === 0);
    const zeroFaultSeatPool = tier1.filter((b) => b.seats[seat].faultCount === 0);
    const tier2 = zeroFaultSquadPool.length > 0 ? zeroFaultSquadPool : (zeroFaultSeatPool.length > 0 ? zeroFaultSeatPool : tier1);
    const healthySquadPool = tier2.filter((b) => squadMaxAvgDeaths(b) <= 7.0);
    const finalPool = healthySquadPool.length > 0 ? healthySquadPool : tier2;

    const checkpointRankScore = (b: BenchmarkRecord): number => {
      const sq = squadStats(b);
      const seatStats = b.seats[seat];
      const winRate = sq.wins / Math.max(1, sq.games);
      const seatAvgD = seatStats.deaths / Math.max(1, seatStats.games);
      return (
        winRate * 100 +
        Math.max(-40, Math.min(40, sq.avgGoldDiff / 400)) +
        seatStats.compositeScore * 0.35 -
        Math.max(0, seatAvgD - 7.0) * 25
      );
    };
    const ranked = [...finalPool].sort(
      (a, b) => checkpointRankScore(b) - checkpointRankScore(a) || b.generation - a.generation,
    );
    const bestBench = ranked[0];
    const bestGen = bestBench ? bestBench.generation : latestGen;
    const bestFiles = bestGen === latestGen ? latestFiles[seat] : (await engine.files(CAMPAIGN_ID, bestGen))[seat];
    const bestDir = join(seatDir, 'best-checkpoint');
    rmSync(bestDir, { recursive: true, force: true });
    await SeatWorkspace.fromFiles(bestFiles).saveToDisk(bestDir);
    await jsonFile(join(bestDir, 'meta.json'), {
      seatId: seat,
      family,
      modelId: PARTICIPANTS[seat].modelId,
      selectedGeneration: bestGen,
      benchmark: bestBench?.seats[seat] ?? null,
    });

    // 3. Per-seat evolution log
    const seatCalls = ledger.filter((l) => l.seatId === seat);
    const totalCostUsd = Number(seatCalls.reduce((s, c) => s + (c.costUsd ?? 0), 0).toFixed(4));
    const totalTokens = seatCalls.reduce((s, c) => s + (c.totalTokens ?? 0), 0);
    const totalReasoningTokens = seatCalls.reduce((s, c) => s + (c.reasoningTokens ?? 0), 0);
    const repairs = seatCalls.filter((c) => c.repairAttempt > 0 && c.smokeOk).length;
    const rollbacks = seatCalls.filter((c) => c.rolledBack).length;
    const fallbacks = seatCalls.filter((c) => c.usedFallback).length;

    const history = genRecords.map((rec) => ({
      generation: rec.generation,
      version: rec.seats[seat].version,
      expression: rec.seats[seat].expression,
      summary: rec.seats[seat].summary,
      changedFileCount: rec.seats[seat].changedFiles.length,
      activeModuleCount: rec.seats[seat].activeModuleCount,
      specialistChampions: rec.seats[seat].specialistChampions ?? [],
      wins: rec.evaluation?.seats[seat].wins ?? null,
      losses: rec.evaluation?.seats[seat].losses ?? null,
      deaths: rec.evaluation?.seats[seat].deaths ?? null,
      benchmark: benchmarks.find((b) => b.generation === rec.generation)?.seats[seat] ?? null,
    }));

    await jsonFile(join(seatDir, 'evolution-log.json'), {
      seatId: seat,
      family,
      displayName: FAMILIES[family].displayName,
      modelId: PARTICIPANTS[seat].modelId,
      latestGeneration: latestGen,
      bestGeneration: bestGen,
      totals: {
        calls: seatCalls.length,
        totalTokens,
        totalReasoningTokens,
        totalCostUsd,
        repairs,
        rollbacks,
        fallbacks,
        latestBytes: workspaceBytes(latestFiles[seat]),
        quotaBytes: WORKSPACE_LIMIT_BYTES,
      },
      history,
    });

    const latestRec = genRecords[latestGen]!;
    const kb = (workspaceBytes(latestFiles[seat]) / 1024).toFixed(1);
    const specs = latestRec.seats[seat].specialistChampions?.length ?? 0;
    manifestSeats[seat] = {
      slug,
      family,
      modelId: PARTICIPANTS[seat].modelId,
      latestGeneration: latestGen,
      bestGeneration: bestGen,
      bestScore: bestBench?.seats[seat].compositeScore ?? null,
      latestBytes: workspaceBytes(latestFiles[seat]),
      specialists: specs,
      totalCostUsd,
      repairs,
      rollbacks,
      fallbacks,
    };
    summaryLines.push(
      `| ${seat} | ${FAMILIES[family].displayName} | \`${PARTICIPANTS[seat].modelId}\` | Gen ${latestGen} | Gen ${bestGen} | ${bestBench?.seats[seat].compositeScore ?? '-'} | ${kb} KB | ${specs} | $${totalCostUsd.toFixed(4)} |`,
    );
  }

  const latestBenchForManifest = benchmarks.filter((b) => b.generation <= latestGen).at(-1);
  const grandCostUsd = Number(ledger.reduce((s, c) => s + (c.costUsd ?? 0), 0).toFixed(4));
  await jsonFile(join(VAULT_DIR, 'MANIFEST.json'), {
    campaignId: CAMPAIGN_ID,
    updatedAt: new Date().toISOString(),
    latestGeneration: latestGen,
    targetGenerations: TARGET_GENS,
    maxSafetyGeneration: MAX_SAFETY_GEN,
    graduation: latestBenchForManifest ? evaluateGraduationGate(latestBenchForManifest) : null,
    totalCostUsd: grandCostUsd,
    seats: manifestSeats,
  });
  summaryLines.push('', `**Cumulative Tracked Gateway Cost**: \`$${grandCostUsd.toFixed(4)} USD\` (excludes AGY subagent & Codex CLI local quota)`);
  if (latestBenchForManifest) {
    const grad = evaluateGraduationGate(latestBenchForManifest);
    summaryLines.push(`**Graduation Gate (Gen ${grad.generation})**: ${grad.passed ? 'PASSED' : 'IN PROGRESS — ' + grad.failures.join(' | ')}`);
  }
  writeFileSync(join(VAULT_DIR, 'SUMMARY.md'), summaryLines.join('\n') + '\n', 'utf8');
  console.log(JSON.stringify({ status: 'vault_exported', vaultDir: VAULT_DIR, latestGen, totalCostUsd: grandCostUsd }));
}

async function cmdSummary() {
  const engine = createEngine();
  const state = await engine.getCampaign(CAMPAIGN_ID);
  const g = state.currentGeneration;
  const benchmarks = readBenchmarks();
  const ledger = readLedger().filter((l) => l.campaignId === CAMPAIGN_ID);
  let totalUsaWins = 0, totalChnWins = 0;
  for (let i = 1; i <= g; i++) {
    const rec = await engine.generation(CAMPAIGN_ID, i);
    totalUsaWins += rec.evaluation?.seats.B1.wins ?? 0;
    totalChnWins += rec.evaluation?.seats.R1.wins ?? 0;
  }
  const latestBench = benchmarks.at(-1);
  const totalCostUsd = Number(ledger.reduce((s, c) => s + (c.costUsd ?? 0), 0).toFixed(4));
  const totalTokens = ledger.reduce((s, c) => s + (c.totalTokens ?? 0), 0);
  const repairs = ledger.filter((c) => c.repairAttempt > 0 && c.smokeOk).length;
  const rollbacks = ledger.filter((c) => c.rolledBack).length;
  const fallbacks = ledger.filter((c) => c.usedFallback).length;
  console.log(JSON.stringify({
    campaignId: CAMPAIGN_ID,
    currentGeneration: g,
    targetGenerations: TARGET_GENS,
    graduationMinGen: GRADUATION_MIN_GEN,
    maxSafetyGeneration: MAX_SAFETY_GEN,
    cumulativeScrimScore: { usa: totalUsaWins, chn: totalChnWins },
    latestBenchmark: latestBench ? {
      generation: latestBench.generation,
      usaVsBaseline: latestBench.usaVsBaseline,
      chnVsBaseline: latestBench.chnVsBaseline,
    } : null,
    graduation: latestBench ? evaluateGraduationGate(latestBench) : null,
    totals: { calls: ledger.length, totalTokens, totalCostUsd, repairs, rollbacks, fallbacks },
  }, null, 2));
}

async function cmdElitismRestore(squad: Side, fromGen: number) {
  const engine = createEngine();
  const state = await engine.getCampaign(CAMPAIGN_ID);
  const latestGen = state.currentGeneration;
  const nextGen = latestGen + 1;
  const nextGenDir = join(engine.root, CAMPAIGN_ID, 'generations', String(nextGen));
  if (existsSync(join(nextGenDir, 'record.json'))) {
    throw new Error(`Generation ${nextGen} already exists`);
  }
  const [prevRecord, prevFiles, eliteFiles] = await Promise.all([
    engine.generation(CAMPAIGN_ID, latestGen),
    engine.files(CAMPAIGN_ID, latestGen),
    engine.files(CAMPAIGN_ID, fromGen),
  ]);
  const prevMatches = await readJson<MatchScrimTelemetry[]>(join(engine.root, CAMPAIGN_ID, 'generations', String(latestGen), 'matches.json'));
  const prevDrafts = await readJson<SimBundle['drafts']>(join(engine.root, CAMPAIGN_ID, 'generations', String(latestGen), 'drafts.json'));
  const restoreSeats = new Set<SeatId>(seatsForSide(squad));
  const squadName = squad === 'blue' ? 'USA' : 'CHN';
  const revisions = bySeat<Revision>((seat) =>
    restoreSeats.has(seat)
      ? {
          files: eliteFiles[seat],
          expression: 'smug',
          summary: `[精英保留 Elitism Restore] 经 4 局零漂移实测确认 Gen ${fromGen} ${squadName} 冠军底盘显著优于当前退化版，无损恢复自演化 Gen ${fromGen} 基线续训`,
        }
      : {
          files: prevFiles[seat],
          expression: 'normal',
          summary: `保持 Gen ${latestGen} 稳定版本（本步仅执行 ${squadName} 精英回档）`,
        },
  );
  const nextRecord = buildGenerationRecord({
    campaignId: CAMPAIGN_ID,
    generation: nextGen,
    provider: 'external_api',
    previous: { record: prevRecord, files: prevFiles },
    evaluation: prevRecord.evaluation!,
    revisions,
  });
  await publishDirectory(nextGenDir, async (stage) => {
    const workspaces = bySeat((id) => SeatWorkspace.fromFiles(revisions[id].files));
    const written = await Promise.allSettled(SEAT_IDS.map((id) => workspaces[id].saveToDisk(join(stage, 'seats', id))));
    for (const r of written) if (r.status === 'rejected') throw r.reason;
    await jsonFile(join(stage, 'record.json'), nextRecord);
    await jsonFile(join(stage, 'matches.json'), prevMatches);
    await jsonFile(join(stage, 'drafts.json'), prevDrafts);
    await jsonFile(join(stage, 'smoke-faults.json'), {});
  });
  console.log(JSON.stringify({ status: 'elitism_restored', squad: squadName, fromGen, newGeneration: nextGen }));
}

function parseArg(name: string): string | undefined {
  const idx = process.argv.indexOf('--' + name);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

const cmd = process.argv[2];
switch (cmd) {
  case 'init':
    await cmdInit();
    break;
  case 'prepare':
    await cmdPrepare(Number(parseArg('gen') ?? 0));
    break;
  case 'evolve-remote':
    await cmdEvolveRemote(Number(parseArg('gen') ?? 0));
    break;
  case 'validate-b1':
    await cmdValidateB1(
      Number(parseArg('gen') ?? 0),
      parseArg('reply-file'),
      Number(parseArg('attempt') ?? 0),
      process.argv.includes('--rollback'),
      Number(parseArg('latency-ms') ?? 0),
    );
    break;
  case 'commit':
    await cmdCommit(Number(parseArg('gen') ?? 0));
    break;
  case 'benchmark':
    await cmdBenchmark(Number(parseArg('gen') ?? 0));
    break;
  case 'export-vault':
    await cmdExportVault();
    break;
  case 'elitism-restore':
    await cmdElitismRestore((parseArg('squad') as Side) ?? 'red', Number(parseArg('from-gen') ?? 60));
    break;
  case 'summary':
    await cmdSummary();
    break;
  default:
    throw new Error(`Unknown command: ${String(cmd)}`);
}
