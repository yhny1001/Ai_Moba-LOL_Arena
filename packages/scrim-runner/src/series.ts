import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { stat, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { MatchReplayPackageSchema, MatchScrimTelemetrySchema, packMatchReplay, seatsForSide, SEAT_IDS, SeatGenerationSchema, sideOf } from '@arena/protocol';
import type {
  BatchScrimTelemetry,
  CoachPlaybook,
  FearlessHistory,
  LockedDraft,
  MatchReplayPackage,
  MatchScrimTelemetry,
  MatchSimulationRequest,
  SeatId,
  ScrimGenerationRecord,
  MatchSimulationOutput,
  Side,
} from '@arena/protocol';
import { WORKSPACE_TEMPLATES, SeatWorkspace, smokeTestWorkspace, createLolBaselineWorkspace, createMatchSeatController } from '@arena/sandbox';
import type { TemplateName, WorkspaceFiles } from '@arena/sandbox';
import type { WarRoomChatClient } from './bp-war-room.js';
import { ScrimCampaignEngine } from './campaign.js';
import type { ArenaDependencies } from './campaign.js';
import { bySeat, checkedId, gameSeedFor, newMatchSeed, integer, opponent } from './common.js';
import { extractReviewEvidence, matchDiagnostics, topChampions, workspaceDiagnostics } from './diagnostics.js';
import type { MatchDiagnostics } from './diagnostics.js';
import { computeWorkspaceDiffs, workspaceVersion } from './generation.js';
import { aggregateBatchTelemetry } from './telemetry.js';
import type { SeatFiles } from './generation.js';
import { draftGame } from './draft.js';
import {
  DEFAULT_QUICK_HOTFIX_BUDGET,
  enforceWorkspaceNotesPolicy,
  measureCodeHotfixScope,
} from './providers.js';
import type { EvolutionProvider, HotfixBudget } from './providers.js';
import { createStubReviewClient, formatReviewForSeat, runReviewRoom } from './review-room.js';
import type { ReviewRoomResult } from './review-room.js';
import type { ScrimSimulationRequest } from './simulator.js';
import { atomicFile, children, jsonFile, publishDirectory, readJson } from './storage.js';

const runningSeries = new Set<string>();

export interface SeriesOptions {
  id?: string;
  seed?: number;
  maxTicks?: number;
  fearlessDraft?: boolean;
  alternateSides?: boolean;
  /** Defaults to 'both'. false disables hotfixes; true and 'loser' evolve only the losing squad. Keys always follow the squad. */
  interGameHotfix?: boolean | 'loser' | 'both';
  /** Enable inter-game review room (uses reviewClient or deterministic offline stub). */
  reviewRoom?: boolean;
  reviewClient?: WarRoomChatClient;
  hotfixBudget?: HotfixBudget;
  participants?: MatchSimulationRequest['participants'];
  catalogVersion?: string;
  campaignId?: string;
  generation?: number;
  templates?: Partial<Record<Side, TemplateName>>;
  teams?: Partial<Record<Side, { campaignId: string; generation?: number; side?: Side }>>;
}
export type Hotfix = Pick<ScrimGenerationRecord['seats'][SeatId], 'version' | 'expression' | 'changedFiles' | 'summary'> & {
  files: WorkspaceFiles;
};
type Hotfixes = Partial<Record<SeatId, Hotfix>>;
export type SeriesEvent = { seriesId: string } & (
  { type: 'series_game_completed'; gameNumber: number; matchId: string; winningSquad: Side } |
  { type: 'series_hotfix_completed'; gameNumber: number; seats: SeatId[] } |
  { type: 'series_completed'; winner: Side; score: Record<Side, number> }
);
export type SeriesFixture = Omit<ScrimSimulationRequest, 'seats'> & { files: SeatFiles };
export interface SeriesGame {
  gameNumber: number;
  matchId: string;
  winner: Side;
  sides: Record<Side, Side>;
  winningSquad: Side;
  draft: LockedDraft;
  playbooks: Record<Side, CoachPlaybook>;
  hotfixes?: Hotfixes;
  archivedWorkspace?: boolean;
  finalStateHash: string;
  telemetry: MatchScrimTelemetry;
}
export interface SeriesRecord {
  seed?: number;
  id: string;
  fearlessDraft: boolean;
  winner: Side;
  score: Record<Side, number>;
  games: SeriesGame[];
}
export class Bo5SeriesRunner {
  private engine: ScrimCampaignEngine;
  readonly root: string;
  private coaches: Record<Side, EvolutionProvider>;
  private readonly playFixture?: (request: SeriesFixture) => Promise<MatchSimulationOutput>;
  private readonly defaultHotfix: SeriesOptions['interGameHotfix'];
  private readonly defaultReviewClient?: WarRoomChatClient;
  private readonly defaultHotfixBudget: HotfixBudget;
  constructor(options: ArenaDependencies & { coaches?: Partial<Record<Side, EvolutionProvider>>;
    interGameHotfix?: SeriesOptions['interGameHotfix']; reviewClient?: WarRoomChatClient;
    hotfixBudget?: HotfixBudget; playFixture?: (request: SeriesFixture) => Promise<MatchSimulationOutput> }) {
    this.playFixture = options.playFixture;
    this.defaultHotfix = options.interGameHotfix ?? 'both';
    this.defaultReviewClient = options.reviewClient;
    this.defaultHotfixBudget = options.hotfixBudget ?? DEFAULT_QUICK_HOTFIX_BUDGET;
    this.engine = new ScrimCampaignEngine(options);
    this.coaches = { blue: this.engine.provider, red: this.engine.provider, ...options.coaches };
    this.root = resolve(options.dataDir, 'series');
  }
  seriesDirectory(id: string) {
    const safeId = checkedId(id);
    const direct = join(this.root, safeId);
    if (existsSync(direct)) return direct;
    const nested = /^(.+)-(bo5-\d+)$/.exec(safeId);
    if (nested) {
      const candidate = join(this.engine.root, checkedId(nested[1]!), 'series', checkedId(nested[2]!));
      if (existsSync(candidate)) return candidate;
    }
    return direct;
  }
  async listSeriesIds() {
    const ids = new Set(await children(this.root));
    for (const campId of await children(this.engine.root)) {
      for (const sub of await children(join(this.engine.root, campId, 'series'))) {
        if (/^bo5-\d+$/.test(sub)) ids.add(`${campId}-${sub}`);
      }
    }
    return [...ids].sort();
  }
  async listSeries() {
    const series = await Promise.all((await this.listSeriesIds()).map(async id => {
      try { return await this.getSeries(id); }
      catch (e) {
        // Game replays are public while the final series record is still pending.
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    }));
    return series.filter(record => record !== undefined);
  }
  async getSeries(id: string) {
    const directory = this.seriesDirectory(id);
    const record = await readJson<SeriesRecord>(join(directory, 'series.json'));
    // Older series always used the initial map sides; S16 evolution series may store winnerMapSide.
    for (const game of record.games) {
      game.sides ??= { blue: 'blue', red: 'red' };
      const mapWinner = (game as { winnerMapSide?: Side }).winnerMapSide;
      if (game.winner !== 'blue' && game.winner !== 'red' && (mapWinner === 'blue' || mapWinner === 'red')) {
        game.winner = mapWinner;
      }
      game.winningSquad ??= game.sides[game.winner];
      if (existsSync(join(directory, 'workspaces', `game-${game.gameNumber}`))) game.archivedWorkspace = true;
    }
    return record;
  }
  // Finals store immutable per-game workspaces separately. Load just the requested training seat.
  async archivedSeat(id: string, number: number, seat: SeatId) {
    integer(number, 'game', 1, 5);
    if (!SEAT_IDS.includes(seat)) throw new RangeError('Invalid seat');
    const { games } = await this.getSeries(id);
    const current = games.find(g => g.gameNumber === number);
    if (!current?.archivedWorkspace) return;
    const dir = this.seriesDirectory(id);
    async function load(game: SeriesGame) {
      const entry = Object.values(game.telemetry.seats).find(s => s.trainingSeat === seat);
      if (!entry) throw new RangeError('Missing training seat');
      const { files } = await SeatWorkspace.fromDisk(join(dir, 'workspaces', `game-${game.gameNumber}`, seat));
      // A Windows checkout can change line endings without changing a strategy.
      const normalized = Object.fromEntries(Object.entries(files).map(([path, text]) => [path, text.replace(/\r\n/g, '\n')]));
      const prefix = 'v' + game.telemetry.generation;
      if (workspaceVersion(files, prefix) !== entry.version && workspaceVersion(normalized, prefix) !== entry.version)
        throw new Error('Archived workspace does not match the recorded version');
      return { version: entry.version, files: normalized };
    }
    const previous = games.find(g => g.gameNumber === number - 1);
    const { files, version } = await load(current);
    const base = previous?.archivedWorkspace ? await load(previous) : undefined;
    type Summary = { seats: { seatId: SeatId; rolledBack: boolean; expression: string; summary: string }[] };
    const path = join(dir, 'intermissions', `after-game-${number - 1}`, 'code-evolution-summary.json');
    const note = base && existsSync(path) ? (await readJson<Summary>(path)).seats.find(s => s.seatId === seat) : undefined;
    const summary = note?.rolledBack ? `本轮热修未通过校验，沿用第 ${number - 1} 局策略。` :
      note?.summary || (number === 1 ? `首局使用第 ${current.telemetry.generation} 代赛前封盘代码。` : '本局实际使用的选手代码。');
    const changedFiles = base ? computeWorkspaceDiffs(base.files, files).filter(f => f.path !== 'team_notes.md') : [];
    const snapshot = SeatGenerationSchema.parse({ version, previousVersion: base?.version ?? null, summary,
      expression: note?.expression ?? 'normal', changedFiles });
    return { ...snapshot, files };
  }
  replayPath(matchId: string) {
    const match = /^(.+)-game-([1-5])(?:-r[1-9]\d*)?$/.exec(matchId);
    const scrim = /^(.+)-g(0|[1-9]\d*)-m([1-9]\d*)$/.exec(matchId);
    if (scrim) return join(this.engine.root, checkedId(scrim[1]!), 'generations', scrim[2]!, 'replays', matchId);
    if (!match) throw new RangeError('Unknown replay identifier');
    return join(this.seriesDirectory(match[1]!), 'replays', matchId);
  }
  private async hotfix(
    game: SeriesGame,
    replay: MatchReplayPackage,
    diagnostics: MatchDiagnostics,
    mode: SeriesOptions['interGameHotfix'],
    files: Record<SeatId, WorkspaceFiles>,
    versions: Record<SeatId, string>,
    options: {
      signal?: AbortSignal;
      reviewClient?: WarRoomChatClient;
      teamNotesBySide: Partial<Record<Side, string>>;
      budget: HotfixBudget;
    },
  ) {
    const { signal, reviewClient, teamNotesBySide, budget } = options;
    const evaluation = aggregateBatchTelemetry([game.telemetry]);
    const catalog = await this.engine.catalog;
    const targets = SEAT_IDS.filter(seat => mode === 'both' || sideOf(seat) !== game.winningSquad);
    const reviewSides: Side[] = mode === 'both' ? ['blue', 'red'] : [game.winningSquad === 'blue' ? 'red' : 'blue'];
    let reviewResult: ReviewRoomResult | undefined;
    if (reviewClient) {
      const evidence = extractReviewEvidence(game.telemetry, replay);
      reviewResult = await runReviewRoom({
        mode: 'quick',
        gameNumber: game.gameNumber,
        bo5: 1,
        client: reviewClient,
        coachSlots: { blue: 'coach:blue', red: 'coach:red' },
        playerSlots: bySeat((s) => s),
        evidence,
        workspacesBySeat: files,
        previousTeamNotes: teamNotesBySide,
        sides: reviewSides,
      });
      for (const side of reviewSides) {
        const res = reviewResult[side];
        if (res) {
          teamNotesBySide[side] = res.r4Resolution.teamNotesMd;
          for (const s of seatsForSide(side)) {
            files[s] = { ...files[s], 'team_notes.md': res.r4Resolution.teamNotesMd };
          }
        }
      }
    }
    const result: Hotfixes = {};
    const evolve = async (seat: SeatId) => {
      const evidence = diagnostics[seat], before = files[seat], telemetry = evaluation.seats[seat];
      const side = sideOf(seat);
      const teamNotes = teamNotesBySide[side];
      const reviewDebrief = reviewResult?.[side] ? formatReviewForSeat(reviewResult[side], seat) : undefined;
      try {
        const revision = await this.engine.provider.evolveSeat({
          seatId: seat, generation: game.gameNumber, files: before, telemetry, catalog,
          faults: game.telemetry.seats[evidence.physicalSeat].faults, matches: [evidence],
          lastMatch: game.telemetry, lastMatchDiagnostics: diagnostics,
          unreachableFiles: workspaceDiagnostics(before).unreachableFiles,
          topChampions: topChampions([telemetry.heroProficiency]).map(hero => ({
            ...hero, kit: catalog.find(h => h.slug === hero.championId)?.kit,
          })),
          evolutionMode: 'quick',
          hotfixBudget: budget,
          ...(teamNotes !== undefined && { teamNotes }),
          ...(reviewDebrief && { coachDebrief: reviewDebrief }),
        });
        const enforced = enforceWorkspaceNotesPolicy(before, revision.files, teamNotes);
        const scope = measureCodeHotfixScope(before, enforced);
        if (scope.changedCodeFiles > budget.maxCodeFiles || scope.changedCodeLines > budget.maxChangedLines) {
          result[seat] = {
            version: versions[seat],
            files: before,
            changedFiles: [],
            expression: 'cry',
            summary: `本次局间小规模热修超限（改动 ${scope.changedCodeFiles} 个代码文件 / ${scope.changedCodeLines} 行，上限 ${budget.maxCodeFiles} 文件 / ${budget.maxChangedLines} 行），已回退到热修前版本。`,
          };
          return;
        }
        const workspace = SeatWorkspace.fromFiles(enforced);
        const smoke = smokeTestWorkspace(workspace, 100);
        if (!smoke.ok) throw new Error('冒烟校验失败');
        const changedFiles = computeWorkspaceDiffs(before, workspace.files);
        const version = changedFiles.length ? workspaceVersion(workspace.files, 'hf' + game.gameNumber) : versions[seat];
        const metadata = SeatGenerationSchema.parse({ previousVersion: versions[seat], version,
          summary: revision.summary, expression: revision.expression, changedFiles });
        result[seat] = { version, summary: metadata.summary, expression: metadata.expression, changedFiles, files: workspace.files };
        versions[seat] = version;
        files[seat] = workspace.files;
      } catch {
        result[seat] = { version: versions[seat], files: before, changedFiles: [], expression: 'cry',
          summary: '本次热修未通过提交或冒烟校验，沿用上一局版本。' };
      }
    };
    for (let i = 0; i < targets.length; i += this.engine.evolutionConcurrency) {
      signal?.throwIfAborted();
      await Promise.all(targets.slice(i, i + this.engine.evolutionConcurrency).map(evolve));
    }
    return result;
  }
  async runSeries(options: SeriesOptions = {}, signal?: AbortSignal, onEvent?: (event: SeriesEvent) => void): Promise<SeriesRecord> {
    const id = checkedId(options.id ?? randomUUID()),
      seed = integer(options.seed ?? newMatchSeed(), 'seed'),
      maxTicks = integer(options.maxTicks ?? 0, 'maxTicks');
    const fearlessDraft = options.fearlessDraft ?? true;
    const [catalog, sim] = await Promise.all([this.engine.catalog, this.engine.simulator]);
    const files = {} as Record<SeatId, WorkspaceFiles>,
      versions = {} as Record<SeatId, string>;
    const proficiency: Partial<Record<SeatId, BatchScrimTelemetry['seats'][SeatId]>> = {};
    const sources: Partial<Record<Side, { campaignId: string; generation: number }>> = {};
    const latest = new Map<string, number>();
    for (const side of ['blue', 'red'] as const) {
      const team =
        options.teams?.[side] ??
        (options.campaignId ? { campaignId: options.campaignId, generation: options.generation } : undefined);
      if (team) {
        if (team.generation === undefined && !latest.has(team.campaignId))
          latest.set(team.campaignId, (await this.engine.getCampaign(team.campaignId)).currentGeneration);
        const g = team.generation ?? latest.get(team.campaignId)!;
        sources[side] = { campaignId: team.campaignId, generation: g };
        const [snap, record] = await Promise.all([
          this.engine.files(team.campaignId, g),
          this.engine.generation(team.campaignId, g),
        ]);
        seatsForSide(side).forEach((seat, i) => {
          const training = seatsForSide(team.side ?? side)[i]!;
          files[seat] = snap[training];
          versions[seat] = record.seats[training].version;
          if (record.evaluation) proficiency[seat] = record.evaluation.seats[training];
        });
      } else {
        const preset = options.templates?.[side] ?? (side === 'blue' ? 'pro_tactician' : 'rookie_brawler');
        if (!Object.hasOwn(WORKSPACE_TEMPLATES, preset)) throw new RangeError('Unknown workspace template');
        const template = preset === 'lol_baseline' ? createLolBaselineWorkspace(catalog).files : WORKSPACE_TEMPLATES[preset];
        for (const seat of seatsForSide(side)) {
          files[seat] = template;
          versions[seat] = preset;
        }
      }
    }
    const squadParticipants = options.participants ?? this.engine.provider.participants;
    const source = sources.blue && sources.blue.campaignId === sources.red?.campaignId &&
      sources.blue.generation === sources.red.generation ? sources.blue : undefined;
    const directory = join(this.root, id);
    const exists = await stat(directory).then(() => true, (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    if (exists || runningSeries.has(directory)) throw Object.assign(new Error('Series already exists'), { code: 'EEXIST' });
    runningSeries.add(directory);
    let record: SeriesRecord;
    try {
      const score = { blue: 0, red: 0 },
        games: SeriesGame[] = [],
        diagnostics: MatchDiagnostics[] = [],
        history: FearlessHistory[number][] = [];
      let hotfixes: Hotfixes | undefined;
      const mode = options.interGameHotfix ?? this.defaultHotfix ?? 'both';
      const reviewClient = options.reviewClient ?? this.defaultReviewClient ?? (options.reviewRoom ? createStubReviewClient() : undefined);
      const budget = options.hotfixBudget ?? this.defaultHotfixBudget;
      const teamNotesBySide: Partial<Record<Side, string>> = {};
      while (score.blue < 3 && score.red < 3) {
        signal?.throwIfAborted();
        const gameNumber = games.length + 1,
          matchId = id + '-game-' + gameNumber,
          gameSeed = gameSeedFor(seed, gameNumber - 1, true);
        const swapped = (options.alternateSides ?? true) && gameNumber % 2 === 0;
        const sides: Record<Side, Side> = swapped ? { blue: 'red', red: 'blue' } : { blue: 'blue', red: 'red' };
        const seatMeta = bySeat(seat => {
          const trainingSeat = swapped ? opponent(seat) : seat;
          return { trainingSeat, version: versions[trainingSeat] };
        });
        const trainingSeats = bySeat(seat => seatMeta[seat].trainingSeat);
        const participants = squadParticipants && bySeat(seat => squadParticipants[trainingSeats[seat]]);
        const { draft, playbooks } = await draftGame(
          catalog,
          { blue: this.coaches[sides.blue], red: this.coaches[sides.red] },
          {
            gameNumber,
            seed: gameSeed,
            reports: games.map((g) => g.telemetry),
            diagnostics,
            trainingSeats,
            participants,
            proficiency: Object.keys(proficiency).length ? bySeat(seat => proficiency[trainingSeats[seat]]) : undefined,
          },
          history,
          fearlessDraft,
        );
        const fixture: SeriesFixture = {
          matchId,
          seriesId: id,
          campaignId: source?.campaignId,
          generation: source?.generation,
          participants,
          catalogVersion: options.catalogVersion,
          gameNumber,
          seed: gameSeed,
          maxTicks: maxTicks > 0 ? maxTicks : undefined,
          catalog,
          draft,
          playbooks,
          files: bySeat(seat => files[trainingSeats[seat]]),
          recordReplay: true,
          seatMeta,
        };
        const result = await (this.playFixture ? this.playFixture(fixture) : runSeriesFixture(fixture, sim));
        const replay = MatchReplayPackageSchema.parse(result.replay),
          telemetry = MatchScrimTelemetrySchema.parse(result.telemetry);
        if (
          replay.header.matchId !== matchId ||
          replay.header.winner !== result.winner ||
          telemetry.winner !== result.winner
        )
          throw new Error('Inconsistent match result or replay identity');
        const { manifest, frameData } = packMatchReplay(replay);
        const writeReplay = async (dir: string) => {
          await atomicFile(join(dir, 'frames.bin'), frameData);
          await jsonFile(join(dir, 'manifest.json'), manifest);
        };
        signal?.throwIfAborted();
        if (gameNumber === 1) {
          // The public ID and its first complete replay appear in one rename. Even a
          // process exit during simulation or staging leaves the ID available to retry.
          await publishDirectory(directory, async stage => {
            const dir = join(stage, 'replays', matchId);
            await mkdir(dir, { recursive: true });
            await writeReplay(dir);
          });
        } else await publishDirectory(this.replayPath(matchId), writeReplay);
        const winningSquad = sides[result.winner];
        diagnostics.push(matchDiagnostics(telemetry, replay));
        games.push({
          gameNumber,
          matchId,
          draft,
          playbooks,
          winner: result.winner,
          sides,
          winningSquad,
          finalStateHash: result.finalStateHash,
          telemetry,
          ...(hotfixes && { hotfixes }),
        });
        score[winningSquad]++;
        const game = games.at(-1)!;
        onEvent?.({ type: 'series_game_completed', seriesId: id, gameNumber, matchId, winningSquad });
        if (mode && score[winningSquad] < 3) {
          hotfixes = await this.hotfix(game, replay, diagnostics.at(-1)!, mode, files, versions, {
            signal,
            reviewClient,
            teamNotesBySide,
            budget,
          });
          onEvent?.({ type: 'series_hotfix_completed', seriesId: id, gameNumber: gameNumber + 1,
            seats: SEAT_IDS.filter(seat => !!hotfixes?.[seat]) });
        }
        const picks = (side: Side) =>
          seatsForSide(side).map((id) => draft.assignments[id].championId) as [string, string, string, string, string];
        history.push({ gameNumber, picks: { blue: picks('blue'), red: picks('red') } });
        await yieldTurn();
      }
      record = { id, seed, fearlessDraft, winner: score.blue === 3 ? 'blue' : 'red', score, games };
      await jsonFile(join(directory, 'series.json'), record);
    } finally { runningSeries.delete(directory); }
    onEvent?.({ type: 'series_completed', seriesId: id, winner: record.winner, score: record.score });
    return record;
  }
}

export async function runSeriesFixture({ files, ...request }: SeriesFixture, sim: Awaited<ScrimCampaignEngine['simulator']>) {
  const seats = createMatchSeatController(files);
  try {
    return sim.runMatch({ ...request, seats });
  } finally {
    await seats.close();
  }
}
