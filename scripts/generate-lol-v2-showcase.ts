import assert from 'node:assert/strict';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  LOL_M1_CATALOG as catalog, LOL_SNAPSHOT_PATCH, appendCompletedGameToFearlessHistory,
  applyDraftSelection, createDraftState, generateHeuristicPlaybook, getLegalDraftCandidates, lockDraft,
} from '../packages/hero-catalog/src/index.js';
import { DRAFT_STEPS, FAMILIES, SEAT_IDS, SIDES, TICK_RATE_HZ, packMatchReplay, sideOf } from '../packages/protocol/src/index.js';
import type { FamilyId, FearlessHistory, SeatId } from '../packages/protocol/src/index.js';
import { SeatWorkspace, createLolBaselineWorkspace, createMatchSeatController } from '../packages/sandbox/src/index.js';
import { bySeat } from '../packages/scrim-runner/src/common.js';
import { nexusFinish } from '../packages/scrim-runner/src/diagnostics.js';
import { simulateShowcase, gameClock, topHighlights, type ShowcaseHighlight } from '../packages/scrim-runner/src/showcase-highlights.js';
import { atomicFile } from '../packages/scrim-runner/src/storage.js';

const { values } = parseArgs({
  options: {
    out: { type: 'string', default: '/tmp/arena-lol-v2-showcase' },
    vault: { type: 'string' },
    campaign: { type: 'string' },
  },
});
const out = resolve(values.out);
// The spectator uses the Worlds team identities (AML/CNL) for this series prefix.
const seriesId = 'worlds-s16-all-stars';
const families: Record<SeatId, FamilyId> = {
  B1: 'glm', B2: 'qwen', B3: 'dpsk', B4: 'kimi', B5: 'seed',
  R1: 'gemini', R2: 'grok', R3: 'claude', R4: 'gpt', R5: 'muse',
};
const fixtures = [
  { title: '经典铁三角开团局', seed: 162301, blue: ['darius','lee_sin','yasuo','vayne','thresh'], red: ['malphite','pyke','orianna','caitlyn','lux'] },
  { title: '血翼剑魔与暗影劫', seed: 162302, blue: ['aatrox','pyke','zed','caitlyn','lux'], red: ['darius','lee_sin','yasuo','vayne','thresh'] },
] as const;
type Fixture = typeof fixtures[number];
const baselineWorkspace = createLolBaselineWorkspace(catalog);

async function readVaultJsFiles(root: string, prefix = ''): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const rel = prefix + entry.name;
    if (entry.isDirectory()) Object.assign(files, await readVaultJsFiles(root, rel + '/'));
    else if (entry.isFile() && rel.endsWith('.js')) files[rel] = await readFile(join(root, rel), 'utf8');
  }
  return files;
}

const seatWorkspaces: Record<SeatId, { workspace: SeatWorkspace; version: string }> = {} as Record<
  SeatId,
  { workspace: SeatWorkspace; version: string }
>;
if (values.vault) {
  const vaultRoot = resolve(values.vault);
  for (const id of SEAT_IDS) {
    const family = families[id];
    const trainSeat = FAMILIES[family].defaultSeat;
    const ckptDir = join(vaultRoot, `${trainSeat}-${family}`, 'best-checkpoint');
    const jsFiles = await readVaultJsFiles(ckptDir);
    const metaRaw = JSON.parse(await readFile(join(ckptDir, 'meta.json'), 'utf8')) as { selectedGeneration?: number };
    seatWorkspaces[id] = {
      workspace: SeatWorkspace.fromFiles(jsFiles),
      version: `${trainSeat}-g${metaRaw.selectedGeneration ?? 0}`,
    };
  }
} else {
  for (const id of SEAT_IDS) {
    seatWorkspaces[id] = { workspace: baselineWorkspace, version: 'lol-baseline-v2' };
  }
}
const workspaceBytes = Math.round(
  SEAT_IDS.reduce(
    (sum, id) => sum + Object.values(seatWorkspaces[id].workspace.files).reduce((n, s) => n + Buffer.byteLength(s), 0),
    0,
  ) / SEAT_IDS.length,
);

function lockLineup(game: Fixture, history: FearlessHistory) {
  let state = createDraftState({ fearlessDraft: false, history });
  const next = { blue: 0, red: 0 };
  for (const step of DRAFT_STEPS) {
    const id = step.action === 'pick' ? game[step.side][next[step.side]++]! :
      getLegalDraftCandidates(state, catalog).find(h => !catalog.includes(h))!.slug;
    state = applyDraftSelection(state, id, catalog);
  }
  const seatMap = (team: Fixture['blue'] | Fixture['red'], side: 'B' | 'R') =>
    Object.fromEntries(team.map((slug, i) => [side + (i + 1), slug]));
  return lockDraft(state, { catalog, blueSeatMap: seatMap(game.blue, 'B'), redSeatMap: seatMap(game.red, 'R') });
}

async function play(game: Fixture, history: FearlessHistory) {
  const draft = lockLineup(game, history), matchId = seriesId + '-game-' + draft.gameNumber;
  const participants = bySeat(id => ({ family: families[id], modelId: FAMILIES[families[id]].displayName }));
  const playbooks = { blue: generateHeuristicPlaybook('blue', draft, catalog), red: generateHeuristicPlaybook('red', draft, catalog) };
  const seats = createMatchSeatController(bySeat(id => seatWorkspaces[id].workspace));
  try {
    const { world, observer } = simulateShowcase({ matchId, seriesId, seed: game.seed, catalog, catalogVersion: LOL_SNAPSHOT_PATCH, draft, playbooks, seats,
      participants, seatMeta: bySeat(id => ({ trainingSeat: FAMILIES[families[id]].defaultSeat, version: seatWorkspaces[id].version })), recordReplay: true });
    const { winner, durationTicks, finalStateHash, telemetry, replay } = world.output();
    assert(replay);
    const nexus = nexusFinish(replay);
    assert(nexus && nexus.hp === 0 && nexus.creditedSide === winner && nexus.tick === durationTicks, matchId + ': missing terminal nexus kill');
    const faults = SEAT_IDS.flatMap(id => telemetry.seats[id].faults.map(f => ({ seat: id, ...f })));
    assert.equal(faults.length, 0, matchId + ': ' + JSON.stringify(faults.slice(0, 2)));
    observer.finish(replay);
    const { manifest, frameData } = packMatchReplay(replay);
    // Keep the original frame indices. The stage reader accepts these typed spectator fields on the wire envelopes.
    const stageManifest = { ...manifest,
      entities: manifest.entities.map(e => {
        const companion = observer.companions.get(e.id);
        return companion ? { ...e, companionKind: companion.kind } : e;
      }),
      events: manifest.events.map(e => e.kind === 'hero_stats' ? { ...e, ...observer.status.get(e) } : e),
    };
    const folder = join('series', seriesId, 'replays', matchId);
    await mkdir(join(out, folder), { recursive: true });
    await atomicFile(join(out, folder, 'frames.bin'), frameData);
    await atomicFile(join(out, folder, 'manifest.json'), JSON.stringify(stageManifest));
    const players = world.heroList.map(h => ({ seat: h.seatId, team: h.side === 'blue' ? 'CNL' : 'AML',
      player: participants[h.seatId].modelId, championId: h.spec.slug, kills: h.kills, deaths: h.deaths, assists: h.assists,
      damageToChampions: h.damageDealt, goldEarned: h.earned, goldUnspent: h.gold, faults: h.bill.faults.length, peakFuel: observer.peakFuel[h.seatId] }));
    const companions: Record<string, number> = {};
    for (const { kind } of observer.companions.values()) companions[kind] = (companions[kind] ?? 0) + 1;
    const highlightCounts: Record<string, number> = {};
    const firstHighlights: Record<string, ShowcaseHighlight> = {};
    for (const h of observer.candidates) {
      highlightCounts[h.kind] = (highlightCounts[h.kind] ?? 0) + 1;
      const first = firstHighlights[h.kind];
      if (!first || h.tick < first.tick) firstHighlights[h.kind] = h;
    }
    const teams = SIDES.map(side => {
      const members = players.filter(p => sideOf(p.seat) === side);
      return { side, team: members[0]!.team, kills: members.reduce((n,p) => n+p.kills,0),
        goldEarned: members.reduce((n,p) => n+p.goldEarned,0), damageToChampions: members.reduce((n,p) => n+p.damageToChampions,0) };
    });
    const summary = { matchId, title: game.title, seed: game.seed, winner, winningTeam: winner === 'blue' ? 'CNL' : 'AML',
      durationTicks, durationSeconds: durationTicks / TICK_RATE_HZ, duration: gameClock(durationTicks), finalStateHash, nexus, faultCount: faults.length, teams, players,
      peakFuel: Math.max(...Object.values(observer.peakFuel)), events: observer.counts, companions, highlightCounts, firstHighlights,
      highlights: topHighlights(observer.candidates), manifest: join(folder, 'manifest.json'), frames: join(folder, 'frames.bin') };
    console.log('%s %s won at %s, hash %s, peak fuel %d', matchId, summary.winningTeam, summary.duration, finalStateHash, summary.peakFuel);
    // The browser's series directory needs the locked draft, sides and playbooks for game selection.
    // The exhibition has no training campaign. Its public index contains deterministic seat counters.
    const sides = { blue: sideOf(FAMILIES[families.B1].defaultSeat), red: sideOf(FAMILIES[families.R1].defaultSeat) };
    const directoryEntry = { gameNumber: draft.gameNumber, matchId, winner, sides, winningSquad: sides[winner], draft, playbooks, finalStateHash,
      telemetry: { durationTicks, seats: bySeat(id => ({ trainingSeat: telemetry.seats[id].trainingSeat,
        steps: telemetry.seats[id].cpu.steps, peakFuel: observer.peakFuel[id], faultCount: telemetry.seats[id].faults.length })) } };
    return { summary, directoryEntry, candidates: observer.candidates, history: appendCompletedGameToFearlessHistory(history, draft) };
  } finally {
    await seats.close();
  }
}

const first = await play(fixtures[0], []);
const second = await play(fixtures[1], first.history);
const games = [first.summary, second.summary];
const played = new Set(games.flatMap(g => g.players.map(p => p.championId)));
assert(catalog.every(h => played.has(h.slug)) && played.size === 12);
const summary = { patch: LOL_SNAPSHOT_PATCH, tickRateHz: TICK_RATE_HZ, workspaceBytes, games,
  top12: topHighlights([...first.candidates, ...second.candidates]) };
const entries = [first.directoryEntry, second.directoryEntry], score = { blue: 0, red: 0 };
for (const game of entries) score[game.winningSquad]++;
await atomicFile(join(out, 'series', seriesId, 'series.json'), JSON.stringify({ id: seriesId, fearlessDraft: false, score, games: entries }));
await atomicFile(join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(join(out, 'summary.json'));
