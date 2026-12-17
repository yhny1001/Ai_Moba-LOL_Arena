import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { CATALOG_VERSION, CHAMPION_CATALOG } from '../packages/hero-catalog/src/index.js';
import {
  FAMILIES, FAMILY_IDS, MatchScrimTelemetrySchema, SEAT_IDS,
  packMatchReplay, seatsForSide, unpackMatchReplay,
} from '../packages/protocol/src/index.js';
import type { MatchSimulationOutput, RiftMatchSimulator } from '../packages/protocol/src/index.js';
import { EMERGENCY_MAX_TICKS, createRiftSimulator } from '../packages/rift-sim/src/index.js';
import {
  Bo5SeriesRunner, CodexCliEvolutionProvider, ScrimCampaignEngine, StubEvolutionProvider,
  nexusFinish,
} from '../packages/scrim-runner/src/index.js';
import type { CoachInput, EvolutionInput, EvolutionProvider, Revision, ScrimMatchInput, runScrimMatch } from '../packages/scrim-runner/src/index.js';
import { jsonFile, readJson } from '../packages/scrim-runner/src/storage.js';

const dataDir = fileURLToPath(new URL('../data/showcase/', import.meta.url));
const campaignId = process.env.S2_CAMPAIGN_ID ?? 'worlds-s2-v2-scrim';
const seriesId = process.env.S2_SERIES_ID ?? 'worlds-s2-grand-finals';
const ledgerName = process.env.S2_LEDGER_NAME ?? 'worlds-s2-codex-calls.jsonl';
const model = process.env.S2_MODEL ?? 'gpt-6.2-astra';
const targetGenerations = Number(process.env.S2_GENERATIONS ?? 10);
const scrimsPerGeneration = Number(process.env.S2_SCRIMS_PER_GEN ?? 4);
const trainingSeed = Number(process.env.S2_TRAINING_SEED ?? 20261212);
const finalsSeed = Number(process.env.S2_FINALS_SEED ?? 20261219);
const trainQuotaStopPct = Number(process.env.S2_TRAIN_QUOTA_STOP_PCT ?? 86);
const finalsQuotaStopPct = Number(process.env.S2_FINALS_QUOTA_STOP_PCT ?? 98);
const evolveEffort = (process.env.S2_EVOLVE_EFFORT ?? 'xhigh') as 'low' | 'medium' | 'high' | 'xhigh';
const coachEffort = (process.env.S2_COACH_EFFORT ?? 'high') as 'low' | 'medium' | 'high' | 'xhigh';
const evolutionConcurrency = Number(process.env.S2_CONCURRENCY ?? 5);
function parseHotfixMode(value = 'both') {
  switch (value) {
    case '': case '0': case 'off': case 'false': return false;
    case 'loser': case 'both': return value;
    default: throw new Error(`Unknown S2_HOTFIX_MODE: ${JSON.stringify(value)}`);
  }
}
const hotfixMode = parseHotfixMode(process.env.S2_HOTFIX_MODE);
const participants = Object.fromEntries(FAMILY_IDS.map(family => [FAMILIES[family].defaultSeat, { family, modelId: model }]));

function readCodexUsedPercent(): number | null {
  try {
    const root = join(homedir(), '.codex', 'sessions');
    const files: Array<{ path: string; mtime: number }> = [];
    const walk = (dir: string, depth: number) => {
      if (depth > 4 || !existsSync(dir)) return;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full, depth + 1);
        else if (entry.name.endsWith('.jsonl')) files.push({ path: full, mtime: statSync(full).mtimeMs });
      }
    };
    walk(root, 0);
    files.sort((a, b) => b.mtime - a.mtime);
    for (const file of files.slice(0, 20)) {
      const lines = readFileSync(file.path, 'utf8').trim().split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          const obj = JSON.parse(lines[i]!) as { payload?: { rate_limits?: { primary?: { used_percent?: number } } } };
          const pct = obj.payload?.rate_limits?.primary?.used_percent;
          if (typeof pct === 'number') return pct;
        } catch { /* ignore partial lines */ }
      }
    }
  } catch { /* best-effort telemetry */ }
  return null;
}

function isQuotaError(error: unknown): boolean {
  const msg = String(error).toLowerCase();
  return msg.includes('usage_limit') || msg.includes('rate_limit') || msg.includes('quota') || msg.includes('429');
}

async function withRetry<T>(label: string, fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (error) {
      if (isQuotaError(error) || attempt >= maxRetries) throw error;
      attempt++;
      console.warn(`[retry ${attempt}/${maxRetries}] ${label}: ${String(error).slice(0, 220)}`);
    }
  }
}

let stage = 'scrim';
const runAttempt = randomUUID();
const baseProvider = new CodexCliEvolutionProvider({
  model,
  reasoningEffort: { evolve: evolveEffort, draft: coachEffort, playbook: coachEffort },
  onCompletion(call) {
    appendFileSync(join(dataDir, ledgerName), JSON.stringify({
      ts: new Date().toISOString(), stage, attempt: runAttempt, ...call,
    }) + '\n');
    const pct = readCodexUsedPercent();
    console.log(`[codex] ${stage} ${call.operation} ${call.slot} (${call.model}, quota=${pct ?? '?'}%)`);
  },
});

const provider: EvolutionProvider = {
  name: baseProvider.name,
  participants,
  evolveSeat: (input) => withRetry(`${stage}:evolve:${input.seatId}`, () => baseProvider.evolveSeat(input)),
  selectChampion: (input) => withRetry(`${stage}:draft:${input.side}:s${input.step.step}`, () => baseProvider.selectChampion(input)),
  createPlaybook: (input) => withRetry(`${stage}:playbook:${input.side}`, () => baseProvider.createPlaybook(input)),
};

function checkpointS2Finals(dir: string, inner: EvolutionProvider, simulator: RiftMatchSimulator) {
  mkdirSync(dir, { recursive: true });
  async function cachedDecision<T>(name: string, input: CoachInput, draft: { history: unknown; selections: readonly { championId: string }[] },
    choose: () => Promise<T>): Promise<T> {
    const path = join(dir, `g${input.gameNumber}-${name}.json`);
    const context = [input.seed, input.side, draft.history, draft.selections.map(s => s.championId),
      input.reports.map(m => [m.matchId, m.durationTicks, m.winner])];
    if (existsSync(path)) {
      const saved = await readJson<{ context: unknown; value: T }>(path);
      assert.deepEqual(saved.context, context, 'Finals coach checkpoint mismatch');
      return saved.value;
    }
    const pct = readCodexUsedPercent();
    if (pct !== null && pct >= finalsQuotaStopPct) throw new Error(`Quota stop guard reached (${pct}% >= ${finalsQuotaStopPct}%)`);
    const value = await choose();
    await jsonFile(path, { context, value });
    return value;
  }

  async function cachedHotfix(input: EvolutionInput): Promise<Revision> {
    const path = join(dir, `g${input.generation}-hotfix-${input.seatId}.json`);
    const context = [input.seatId, input.generation, input.lastMatch?.matchId ?? null, input.telemetry.wins, input.telemetry.losses];
    if (existsSync(path)) {
      const saved = await readJson<{ context: unknown; value: Revision }>(path);
      assert.deepEqual(saved.context, context, 'Finals hotfix checkpoint mismatch');
      console.log(`[checkpoint] reused hotfix g${input.generation} ${input.seatId}`);
      return saved.value;
    }
    const pct = readCodexUsedPercent();
    if (pct !== null && pct >= finalsQuotaStopPct) throw new Error(`Quota stop guard reached (${pct}% >= ${finalsQuotaStopPct}%)`);
    const value = await inner.evolveSeat(input);
    await jsonFile(path, { context, value });
    return value;
  }

  const wrapped: EvolutionProvider = {
    name: inner.name,
    participants: inner.participants,
    evolveSeat: cachedHotfix,
    selectChampion: input => cachedDecision(`turn-${input.step.step}`, input, input.state, () => inner.selectChampion(input)),
    createPlaybook: input => cachedDecision(`book-${input.side}`, input, input.draft, () => inner.createPlaybook(input)),
  };

  const matches: RiftMatchSimulator = {
    runMatch(request) {
      const path = join(dir, request.matchId);
      const context = [request.seed, request.catalogVersion ?? null, request.seatMeta ?? null,
        request.participants ?? null, request.draft, request.playbooks];
      if (existsSync(path)) {
        const saved = JSON.parse(readFileSync(join(path, 'result.json'), 'utf8')) as {
          context: unknown; output: Omit<MatchSimulationOutput, 'replay'>;
        };
        assert.deepEqual(saved.context, context, 'Finals simulation checkpoint mismatch');
        const manifest = JSON.parse(readFileSync(join(path, 'manifest.json'), 'utf8'));
        const bytes = readFileSync(join(path, 'frames.bin'));
        const frames = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        console.log(`[checkpoint] reused match ${request.matchId}`);
        return { ...saved.output, replay: unpackMatchReplay(manifest, frames) };
      }
      const result = simulator.runMatch(request);
      const { replay, ...output } = result;
      assert.ok(replay);
      const { manifest, frameData } = packMatchReplay(replay);
      const staging = mkdtempSync(join(dir, '.game-'));
      try {
        writeFileSync(join(staging, 'manifest.json'), JSON.stringify(manifest));
        writeFileSync(join(staging, 'frames.bin'), frameData);
        writeFileSync(join(staging, 'result.json'), JSON.stringify({ context, output }));
        renameSync(staging, path);
      } finally { rmSync(staging, { recursive: true, force: true }); }
      console.log(`[match] ${request.matchId} winner=${result.winner} ticks=${replay.header.durationTicks} frames=${frameData.length}B`);
      return result;
    },
  };
  return { provider: wrapped, coaches: { blue: wrapped, red: wrapped }, simulator: matches };
}

const dependencies = {
  dataDir,
  provider,
  scrimCoachProvider: new StubEvolutionProvider(),
  evolutionConcurrency,
  recordRepresentativeReplay: true,
  independentScrimRunner: (input: ScrimMatchInput): ReturnType<typeof runScrimMatch> => new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./showcase-scrim-worker.mjs', import.meta.url), { workerData: input });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error('Scrim worker exited before returning its result (' + code + ')')));
  }),
  simulator: createRiftSimulator(),
  catalog: CHAMPION_CATALOG,
};

const seriesRunner = new Bo5SeriesRunner(dependencies);

const hasFinals = (await seriesRunner.listSeries()).some(s => s.id === seriesId);
if (!hasFinals) {
  if (process.env.S2_ALLOW_LIVE_CODEX !== '1') {
    throw new Error('Set S2_ALLOW_LIVE_CODEX=1 to run live Codex training and finals for unpublished series ' + seriesId);
  }
  const engine = new ScrimCampaignEngine(dependencies);
  console.log(`=== Worlds S2 Runner: campaign=${campaignId} series=${seriesId} gens=${targetGenerations} effort=${evolveEffort}/${coachEffort} hotfix=${String(hotfixMode)} quota=${readCodexUsedPercent() ?? '?'}% ===`);

  let campaign = (await engine.listCampaigns()).find(c => c.id === campaignId);
  if (!campaign) {
    campaign = await engine.createCampaign({
      id: campaignId,
      provider: provider.name,
      gamesPerGeneration: scrimsPerGeneration,
      maxTicks: 0,
      seed: trainingSeed,
      recordRepresentativeReplay: true,
    });
  }

  for (let g = campaign.currentGeneration; g < targetGenerations; g++) {
    const pct = readCodexUsedPercent();
    if (pct !== null && pct >= trainQuotaStopPct) {
      console.log(`[quota-guard] Stopping S2 training at Gen ${g} because quota=${pct}% >= ${trainQuotaStopPct}%; advancing to BO5 Finals.`);
      break;
    }
    stage = `s2-scrim-gen-${g}`;
    console.log(`\n--- Starting S2 Scrim Generation ${g} -> ${g + 1} (quota=${pct ?? '?'}%) ---`);
    await engine.resumeCampaign(campaignId, g + 1, e => {
      console.log(`[scrim] ${e.type} g=${e.generation} ${e.matchId ?? ''} ${e.winner ?? ''}`);
    });
    const rec = await engine.generation(campaignId, g + 1, true);
    const specCount = SEAT_IDS.filter(s => (rec.seats[s].specialistChampions?.length ?? 0) > 0).length;
    console.log(`[gen ${g + 1} committed] specialists=${specCount}/10 quota=${readCodexUsedPercent() ?? '?'}%`);
  }

  const finalCampaign = await engine.getCampaign(campaignId);
  const finalGen = finalCampaign.currentGeneration;
  console.log(`\n=== S2 Training Complete at Gen ${finalGen} (quota=${readCodexUsedPercent() ?? '?'}%) ===`);

  stage = 's2-finals';
  const checkpointDir = join(dataDir, '.' + seriesId + '-progress');
  const recovery = checkpointS2Finals(checkpointDir, provider, dependencies.simulator);
  const finalsRunner = new Bo5SeriesRunner({ ...dependencies, ...recovery });
  console.log(`\n=== Starting Worlds S2 BO5 Grand Finals (interGameHotfix=${String(hotfixMode)}, gen=${finalGen}) ===`);
  const result = await finalsRunner.runSeries({
    id: seriesId,
    campaignId,
    generation: finalGen,
    participants,
    catalogVersion: CATALOG_VERSION,
    fearlessDraft: true,
    alternateSides: true,
    seed: finalsSeed,
    interGameHotfix: hotfixMode,
  }, undefined, event => {
    console.log(`[finals] ${event.type} ${JSON.stringify(event)}`);
  });
  await rm(checkpointDir, { recursive: true, force: true });
  console.log(`\n=== Worlds S2 Finals Published: winner=${result.winner} score=${JSON.stringify(result.score)} games=${result.games.length} ===`);
} else {
  console.log(`Series ${seriesId} already published; verifying read-only.`);
}

// Final read-only verification of S2 series
const published = await seriesRunner.getSeries(seriesId);
for (const game of published.games) {
  const dir = seriesRunner.replayPath(game.matchId);
  const [manifestRaw, frameBytes] = await Promise.all([
    readFile(join(dir, 'manifest.json'), 'utf8'),
    readFile(join(dir, 'frames.bin')),
  ]);
  const replay = unpackMatchReplay(JSON.parse(manifestRaw), frameBytes);
  const finish = nexusFinish(replay);
  assert.ok(game.telemetry.durationTicks > 0 && game.telemetry.durationTicks < EMERGENCY_MAX_TICKS);
  assert.equal(finish?.hp, 0, `${game.matchId}: losing Nexus must reach 0 HP`);
  const kills = replay.events.filter(e => e.kind === 'kill' && e.killer !== null).length;
  const epics = replay.events.filter(e => e.kind === 'epic_objective').length;
  const hotfixSeats = game.hotfixes ? Object.values(game.hotfixes).filter(h => h.changedFiles.length > 0).length : 0;
  const totalBytes = Buffer.byteLength(manifestRaw) + frameBytes.length;
  const bluePicks = seatsForSide('blue').map(s => game.draft.assignments[s].championId).length;
  assert.equal(bluePicks, 5);
  MatchScrimTelemetrySchema.parse(game.telemetry);
  console.log(`[verify] ${game.matchId} | ${game.winningSquad === 'blue' ? 'USA' : 'CHN'} (${game.winner}) | ${replay.header.durationTicks} ticks | ${kills} kills | ${epics} epics | hotfixedSeats=${hotfixSeats} | total=${(totalBytes / 1024 / 1024).toFixed(2)}MB | encoding=${replay.frames.encoding}`);
}
console.log(`=== Worlds S2 Verified! Final Codex Quota=${readCodexUsedPercent() ?? '?'}% ===`);
