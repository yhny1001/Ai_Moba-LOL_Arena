import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { CATALOG_VERSION, CHAMPION_CATALOG } from '../packages/hero-catalog/src/index.js';
import {
  CoachPlaybookSchema, FAMILIES, FAMILY_IDS, LockedDraftSchema,
  MatchScrimTelemetrySchema, SEAT_IDS, SIDES, TICK_RATE_HZ, seatsForSide, unpackMatchReplay,
} from '../packages/protocol/src/index.js';
import type { FearlessHistory, MatchScrimTelemetry, ScrimGenerationRecord } from '../packages/protocol/src/index.js';
import { EMERGENCY_MAX_TICKS, createRiftSimulator } from '../packages/rift-sim/src/index.js';
import {
  Bo5SeriesRunner, CodexCliEvolutionProvider, ScrimCampaignEngine, StubEvolutionProvider,
  gameSeedFor, aggregateBatchTelemetry, buildGenerationRecord, nexusFinish,
} from '../packages/scrim-runner/src/index.js';
import type { ScrimMatchInput, SeatFiles, runScrimMatch } from '../packages/scrim-runner/src/index.js';
import { bySeat, opponent, otherSide } from '../packages/scrim-runner/src/common.js';
import { checkpointFinals } from './showcase-finals.js';

const dataDir = fileURLToPath(new URL('../data/showcase/', import.meta.url));
const campaignId = 'worlds-s1-codex-scrim';
const seriesId = 'worlds-s1-grand-finals';
const model = 'gpt-6.2-astra';
const generations = 8;
const scrimsPerGeneration = 4;
const trainingSeed = 20261128;
const finalsSeed = 20261205;
const participants = Object.fromEntries(FAMILY_IDS.map(family => [FAMILIES[family].defaultSeat, { family, modelId: model }]));

let stage = 'scrim';
const attempt = randomUUID();
const provider = new CodexCliEvolutionProvider({
  model,
  reasoningEffort: { evolve: 'high', draft: 'low', playbook: 'medium' },
  onCompletion(call) {
    appendFileSync(join(dataDir, 'codex-calls.jsonl'), JSON.stringify({ stage, attempt, ...call }) + '\n');
    console.log(stage, call.operation, call.slot, call.model);
  },
});
const dependencies = {
  dataDir, provider, scrimCoachProvider: new StubEvolutionProvider(), evolutionConcurrency: 10,
  independentScrimRunner: (input: ScrimMatchInput): ReturnType<typeof runScrimMatch> => new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./showcase-scrim-worker.mjs', import.meta.url), { workerData: input });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error('Scrim worker exited before returning its result (' + code + ')')));
  }),
  simulator: createRiftSimulator(), catalog: CHAMPION_CATALOG,
};
const engine = new ScrimCampaignEngine(dependencies);
const series = new Bo5SeriesRunner(dependencies);

function verifyNexus(match: MatchScrimTelemetry, finish: ReturnType<typeof nexusFinish>) {
  assert.ok(match.durationTicks > 0 && match.durationTicks < EMERGENCY_MAX_TICKS, match.matchId + ': emergency time limit');
  assert.deepEqual(finish, {
    structureId: otherSide(match.winner) + '-nexus', creditedSide: match.winner, tick: match.durationTicks, hp: 0,
  }, match.matchId + ': losing Nexus must be destroyed on the final tick');
}

async function verifyCampaign() {
  let previous: { record: ScrimGenerationRecord; files: SeatFiles } | undefined;
  let changes = 0;
  for (let g = 0; g <= generations; g++) {
    const [record, files] = await Promise.all([engine.generation(campaignId, g, true), engine.files(campaignId, g)]);
    let evaluation;
    if (previous) {
      const dir = join(engine.root, campaignId, 'generations', String(g));
      const matches = MatchScrimTelemetrySchema.array().length(scrimsPerGeneration).parse(
        JSON.parse(await readFile(join(dir, 'matches.json'), 'utf8')),
      );
      const drafts = JSON.parse(await readFile(join(dir, 'drafts.json'), 'utf8'));
      assert.equal(drafts.length, matches.length);
      for (const [i, match] of matches.entries()) {
        const entry = drafts[i];
        const draft = LockedDraftSchema.parse(entry.draft);
        assert.equal(entry.matchId, match.matchId);
        assert.equal(match.matchId, campaignId + '-g' + (g - 1) + '-m' + (i + 1));
        assert.equal(match.campaignId, campaignId);
        assert.equal(match.generation, g - 1);
        verifyNexus(match, entry.finish);
        assert.equal(entry.seed, gameSeedFor(trainingSeed, (g - 1) * scrimsPerGeneration + i, !!campaign.mixedSeeds));
        for (const side of SIDES) assert.ok(CoachPlaybookSchema.parse(entry.playbooks[side]).seatDirectives[seatsForSide(side)[0]]);
        for (const id of SEAT_IDS) {
          const bill = match.seats[id];
          assert.equal(bill.trainingSeat, (g - 1 + i) % 2 ? opponent(id) : id);
          assert.equal(bill.version, previous.record.seats[bill.trainingSeat].version);
          assert.equal(bill.championId, draft.assignments[id].championId);
          assert.equal(bill.cpu.steps, match.durationTicks);
        }
      }
      evaluation = aggregateBatchTelemetry(matches);
    }
    const revisions = bySeat(id => ({
      files: files[id], summary: record.seats[id].summary, expression: record.seats[id].expression,
    }));
    // Rebuild from the files read back from disk, including every unified hunk and parent/content hash.
    const { representativeReplayId, ...generationRecord } = record;
    if (representativeReplayId !== undefined) assert.equal(representativeReplayId, campaignId + '-g' + g + '-m1');
    assert.deepEqual(generationRecord, buildGenerationRecord({ campaignId, generation: g, provider: 'codex_cli', revisions, previous, evaluation }));
    if (g) for (const id of SEAT_IDS) changes += record.seats[id].changedFiles.length;
    previous = { record, files };
  }
  console.log('Verified %d generation records, %d seat snapshots, %d training matches, %d file changes.',
    generations + 1, (generations + 1) * SEAT_IDS.length, generations * scrimsPerGeneration, changes);
  return previous!.record;
}

async function verifySeries(final: ScrimGenerationRecord) {
  const record = await series.getSeries(seriesId);
  assert.equal(record.id, seriesId);
  assert.equal(record.fearlessDraft, true);
  const score = { blue: 0, red: 0 };
  const history: FearlessHistory[number][] = [];
  const pacingFailures: string[] = [];
  for (const [i, game] of record.games.entries()) {
    assert.ok(Math.max(score.blue, score.red) < 3);
    assert.equal(game.gameNumber, i + 1);
    assert.equal(game.matchId, seriesId + '-game-' + game.gameNumber);
    const dir = series.replayPath(game.matchId);
    const [manifest, frames] = await Promise.all([readFile(join(dir, 'manifest.json'), 'utf8'), readFile(join(dir, 'frames.bin'))]);
    // unpackMatchReplay validates the manifest, byte ranges and every frame from tick zero to the final tick.
    const replay = unpackMatchReplay(JSON.parse(manifest), frames);
    const { header } = replay;
    const telemetry = MatchScrimTelemetrySchema.parse(game.telemetry);
    assert.equal(telemetry.campaignId, campaignId);
    assert.equal(telemetry.generation, final.generation);
    assert.equal(telemetry.matchId, game.matchId);
    assert.equal(header.winner, game.winner);
    assert.equal(telemetry.winner, game.winner);
    assert.equal(header.matchId, game.matchId);
    assert.equal(header.seriesId, seriesId);
    assert.equal(header.seed, String(gameSeedFor(finalsSeed, i, record.seed !== undefined)));
    assert.equal(header.catalogVersion, record.seed === undefined ? 'openrouter-64-v1' : CATALOG_VERSION);
    assert.equal(header.durationTicks, telemetry.durationTicks);
    verifyNexus(telemetry, nexusFinish(replay));
    const kills = replay.events.filter(e => e.kind === 'kill' && e.killer !== null).length;
    const epics = replay.events.filter(e => e.kind === 'epic_objective').length;
    assert.equal(kills, SEAT_IDS.reduce((n, id) => n + telemetry.seats[id].deathTraces.filter(d => d.killer !== null).length, 0));
    if (header.durationTicks < 20 * 60 * TICK_RATE_HZ) pacingFailures.push(game.matchId + ': shorter than 20 minutes');
    if (kills < 1 || kills > 75) pacingFailures.push(game.matchId + ': ' + kills + ' champion kills (expected 1–75)');
    if (epics < 2) pacingFailures.push(game.matchId + ': ' + epics + ' epic objectives (expected at least 2)');
    assert.deepEqual(header.draft, game.draft);
    assert.deepEqual(header.draft.history, history);
    assert.equal(header.draft.fearlessDraft, true);
    assert.deepEqual(header.playbooks, game.playbooks);
    const swapped = game.gameNumber % 2 === 0;
    assert.deepEqual(game.sides, swapped ? { blue: 'red', red: 'blue' } : { blue: 'blue', red: 'red' });
    assert.equal(header.roster.B1.family, swapped ? 'glm' : 'gemini');
    assert.equal(header.roster.R1.family, swapped ? 'gemini' : 'glm');
    for (const id of SEAT_IDS) {
      const trainingSeat = swapped ? opponent(id) : id;
      assert.deepEqual(header.roster[id], {
        ...participants[trainingSeat], championId: game.draft.assignments[id].championId, workspaceVersion: final.seats[trainingSeat].version,
      });
      assert.equal(telemetry.seats[id].trainingSeat, trainingSeat);
      assert.equal(telemetry.seats[id].version, final.seats[trainingSeat].version);
      assert.equal(telemetry.seats[id].cpu.steps, header.durationTicks);
    }
    const picks = (side: 'blue' | 'red') => seatsForSide(side).map(id => game.draft.assignments[id].championId) as
      [string, string, string, string, string];
    history.push({ gameNumber: game.gameNumber, picks: { blue: picks('blue'), red: picks('red') } });
    const squad = swapped ? otherSide(game.winner) : game.winner;
    assert.equal(game.winningSquad, squad);
    score[squad]++;
    console.log('%s | %s (%s) | %d ticks | %d kills | %d epics | %d bytes | %s',
      game.matchId, squad === 'blue' ? 'USA' : 'CHN', game.winner, header.durationTicks, kills, epics, frames.length, game.finalStateHash);
  }
  assert.deepEqual(record.score, score);
  assert.equal(score[record.winner], 3);
  console.log(record.id, record.score, record.winner);
  return { games: record.games.length, pacingFailures };
}

async function verifyCodexCalls(finalGames: number) {
  const lines = (await readFile(join(dataDir, 'codex-calls.jsonl'), 'utf8')).trim().split('\n');
  const threads = new Set<string>();
  const counts = new Map<string, number>();
  let interrupted = 0;
  const expected = new Map<string, number>();
  for (let g = 0; g < generations; g++) {
    for (const id of SEAT_IDS) expected.set('scrim-gen-' + g + '/evolve/' + id, 1);
  }
  for (const side of SIDES) {
    expected.set('finals/draft/' + side, finalGames * 10);
    expected.set('finals/playbook/' + side, finalGames);
  }
  for (const line of lines) {
    const call = JSON.parse(line);
    assert.equal(call.model, model);
    assert.ok(typeof call.threadId === 'string' && call.threadId.length > 0 && !threads.has(call.threadId));
    threads.add(call.threadId);
    const key = [call.stage, call.operation, call.slot].join('/');
    assert.ok(expected.has(key), 'Unexpected Codex operation: ' + key);
    if (call.status === 'reply_unavailable_after_interruption') {
      assert.equal(call.stage, 'finals');
      assert.equal(call.operation, 'draft');
      interrupted++;
      continue;
    }
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  assert.deepEqual(counts, expected, 'Expected one evolution per seat and generation, and only finals coach calls');
  console.log('Verified %d distinct local Codex CLI threads (%s), %d seat evolutions, %d published finals coach decisions, %d interrupted replies.',
    threads.size, model, generations * SEAT_IDS.length, finalGames * 22, interrupted);
}

let campaign = (await engine.listCampaigns()).find(c => c.id === campaignId);
const hasFinals = (await series.listSeries()).some(s => s.id === seriesId);
if (campaign?.currentGeneration === generations && hasFinals)
  console.log('Verifying the existing Worlds S1 archive (read-only).');
if (!campaign) campaign = await engine.createCampaign({
  id: campaignId, provider: provider.name, gamesPerGeneration: scrimsPerGeneration, maxTicks: 0, seed: trainingSeed,
});
assert.equal(campaign.provider, provider.name);
assert.equal(campaign.gamesPerGeneration, scrimsPerGeneration);
assert.equal(campaign.maxTicks, 0);
assert.equal(campaign.seed, trainingSeed);
for (let g = campaign.currentGeneration; g < generations; g++) {
  stage = 'scrim-gen-' + g;
  await engine.resumeCampaign(campaignId, g + 1, e => console.log(e.type, e.generation, e.matchId ?? '', e.winner ?? ''));
}

const final = await verifyCampaign();
stage = 'finals';
if (!hasFinals) {
  const checkpointDir = join(dataDir, '.' + seriesId + '-progress');
  const ledger = (await readFile(join(dataDir, 'codex-calls.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const limit = Number(process.env.SHOWCASE_FINALS_CALL_LIMIT ?? 5 * 22);
  assert.ok(Number.isSafeInteger(limit) && limit > 0);
  const recovery = checkpointFinals(checkpointDir, provider, dependencies.simulator, ledger.filter(c => c.stage === 'finals').length, limit);
  await new Bo5SeriesRunner({ ...dependencies, ...recovery }).runSeries({
    id: seriesId, campaignId, generation: final.generation, participants, catalogVersion: CATALOG_VERSION,
    fearlessDraft: true, alternateSides: true, seed: finalsSeed,
  });
  await rm(checkpointDir, { recursive: true, force: true });
}
const finals = await verifySeries(final);
await verifyCodexCalls(finals.games);
assert.deepEqual(finals.pacingFailures, [], 'Grand Finals pacing');
