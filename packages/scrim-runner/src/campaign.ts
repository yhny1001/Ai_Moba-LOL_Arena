import { randomUUID } from 'node:crypto';
import { access, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { SEAT_IDS, ScrimGenerationRecordSchema, sideOf } from '@arena/protocol';
import type {
  LolChampionSpec,
  MatchScrimTelemetry,
  ReplayManifest,
  ScrimGenerationRecord,
  SeatId,
  Side,
} from '@arena/protocol';
import {
  SeatWorkspace,
  WorkspaceFormatError,
  WorkspaceQuotaError,
  WORKSPACE_TEMPLATES,
  createLolBaselineWorkspace,
  smokeTestWorkspace,
} from '@arena/sandbox';
import type { TemplateName } from '@arena/sandbox';
import { bySeat, checkedId, gameSeedFor, newMatchSeed, integer, opponent } from './common.js';
import { resolveChampionCatalog } from './catalog.js';
import { draftGame } from './draft.js';
import { topChampions, workspaceDiagnostics, type nexusFinish } from './diagnostics.js';
import type { MatchDiagnostics } from './diagnostics.js';
import { buildGenerationRecord } from './generation.js';
import type { ProviderName, Revision, SeatFiles } from './generation.js';
import { StubEvolutionProvider } from './providers.js';
import type { EvolutionProvider } from './providers.js';
import { resolveMatchSimulator, type ScrimSimulator } from './simulator.js';
import { runScrimMatch } from './scrim-match.js';
import type { ScrimMatchInput } from './scrim-match.js';
import { atomicFile, children, jsonFile, publishDirectory, readJson } from './storage.js';
import { aggregateBatchTelemetry } from './telemetry.js';

export interface ArenaDependencies {
  dataDir: string;
  simulator?: ScrimSimulator;
  catalog?: readonly LolChampionSpec[];
  provider?: EvolutionProvider;
  scrimCoachProvider?: EvolutionProvider;
  /** Pre-draft a batch from one generation snapshot and run its independent fixtures concurrently. */
  independentScrimRunner?: (input: ScrimMatchInput) => ReturnType<typeof runScrimMatch>;
  evolutionConcurrency?: number;
  recordRepresentativeReplay?: boolean;
  recordReplayEvery?: number;
  strictSmokeGate?: boolean;
  maxRepairAttempts?: number;
  rollbackOnSeatError?: boolean;
}
export interface CampaignConfig {
  id: string;
  provider: ProviderName;
  seed: number;
  mixedSeeds?: boolean;
  recordRepresentativeReplay?: boolean;
  gamesPerGeneration: number;
  maxTicks: number;
  templates: Record<Side, TemplateName>;
}
export type CampaignState = CampaignConfig & { currentGeneration: number };
export type CampaignEvent = {
  type: 'match_completed' | 'generation_completed' | 'campaign_completed';
  campaignId: string;
  generation: number;
  matchId?: string;
  winner?: Side;
};
export type EventSink = (event: CampaignEvent) => void;
const running = new Set<string>();
export class ScrimCampaignEngine {
  readonly provider: EvolutionProvider;
  private readonly scrimCoachProvider: EvolutionProvider;
  private readonly independentScrimRunner: ArenaDependencies['independentScrimRunner'];
  readonly root: string;
  readonly evolutionConcurrency: number;
  private readonly recordRepresentativeReplay: boolean;
  private readonly recordReplayEvery: number;
  private readonly strictSmokeGate: boolean;
  private readonly maxRepairAttempts: number;
  private readonly rollbackOnSeatError: boolean;
  readonly catalog: Promise<readonly LolChampionSpec[]>;
  readonly simulator: Promise<ScrimSimulator>;
  constructor(options: ArenaDependencies) {
    this.evolutionConcurrency = integer(options.evolutionConcurrency ?? 1, 'seat evolution concurrency', 1);
    this.recordRepresentativeReplay = options.recordRepresentativeReplay ?? true;
    this.recordReplayEvery = integer(options.recordReplayEvery ?? 1, 'recordReplayEvery', 1);
    this.strictSmokeGate = options.strictSmokeGate ?? false;
    this.maxRepairAttempts = integer(options.maxRepairAttempts ?? (this.strictSmokeGate ? 1 : 0), 'maxRepairAttempts', 0);
    this.rollbackOnSeatError = options.rollbackOnSeatError ?? false;
    this.root = resolve(options.dataDir, 'campaigns');
    this.provider = options.provider ?? new StubEvolutionProvider();
    this.scrimCoachProvider = options.scrimCoachProvider ?? this.provider;
    this.independentScrimRunner = options.independentScrimRunner;
    this.catalog = resolveChampionCatalog(options.catalog);
    this.simulator = resolveMatchSimulator(options.simulator);
  }
  private dir(id: string) {
    return join(this.root, checkedId(id));
  }
  private generationDir(id: string, g: number) {
    return join(this.dir(id), 'generations', String(integer(g, 'generation')));
  }
  async generationNumbers(id: string) {
    return (await children(join(this.dir(id), 'generations'))).filter(n => /^(0|[1-9][0-9]*)$/.test(n))
      .map(Number).sort((a, b) => a - b);
  }
  async getCampaign(id: string): Promise<CampaignState> {
    const dir = this.dir(id),
      config = await readJson<CampaignConfig>(join(dir, 'campaign.json'));
    const committed = await this.generationNumbers(id);
    if (!committed.length) throw new Error('Campaign has no committed initial generation');
    return { ...config, currentGeneration: Math.max(...committed) };
  }
  async listCampaigns() {
    const settled = await Promise.allSettled((await children(this.root)).map((id) => this.getCampaign(id)));
    return settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  }
  async generation(id: string, g: number, includeModuleHealth = false) {
    const dir = this.generationDir(id, g);
    const record = ScrimGenerationRecordSchema.parse(await readJson(join(dir, 'record.json')));
    if (includeModuleHealth && SEAT_IDS.some(seat => record.seats[seat].activeModuleCount === undefined)) {
      const files = await this.files(id, g);
      for (const seat of SEAT_IDS) {
        const { activeModuleCount, specialistChampions } = workspaceDiagnostics(files[seat]);
        Object.assign(record.seats[seat], { activeModuleCount, specialistChampions });
      }
    }
    const matchId = id + '-g' + g + '-m1';
    try {
      await access(join(dir, 'replays', matchId, 'manifest.json'));
      record.representativeReplayId = matchId;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    return record;
  }
  async seatSnapshot(id: string, g: number, seat: SeatId) {
    if (!SEAT_IDS.includes(seat)) throw new RangeError('Invalid seat');
    const dir = this.generationDir(id, g);
    const [record, workspace] = await Promise.all([
      this.generation(id, g),
      SeatWorkspace.fromDisk(join(dir, 'seats', seat)),
    ]);
    const { activeModuleCount, specialistChampions } = workspaceDiagnostics(workspace.files);
    return { campaignId: id, generation: g, seatId: seat, files: workspace.files, ...record.seats[seat],
      activeModuleCount, specialistChampions };
  }
  async files(id: string, g: number): Promise<SeatFiles> {
    const dir = this.generationDir(id, g);
    const seats = await Promise.all(SEAT_IDS.map((seat) => SeatWorkspace.fromDisk(join(dir, 'seats', seat))));
    return bySeat((_, i) => seats[i]!.files);
  }
  private async snapshot(dir: string, record: ScrimGenerationRecord, revisions: Record<SeatId, Revision>) {
    const workspaces = bySeat((id) => SeatWorkspace.fromFiles(revisions[id].files));
    const written = await Promise.allSettled(SEAT_IDS.map((id) => workspaces[id].saveToDisk(join(dir, 'seats', id))));
    for (const result of written) if (result.status === 'rejected') throw result.reason;
    await jsonFile(join(dir, 'record.json'), record);
  }
  async createCampaign(
    input: Partial<Omit<CampaignConfig, 'templates'>> & { templates?: Partial<CampaignConfig['templates']> } = {},
    initial?: SeatFiles,
  ) {
    const id = checkedId(input.id ?? randomUUID());
    if (input.provider && input.provider !== this.provider.name)
      throw new Error('Requested evolution provider is not configured');
    const config: CampaignConfig = {
      id,
      provider: this.provider.name,
      seed: integer(input.seed ?? newMatchSeed(), 'seed'), mixedSeeds: true,
      maxTicks: integer(input.maxTicks ?? 0, 'maxTicks'),
      recordRepresentativeReplay: input.recordRepresentativeReplay ?? this.recordRepresentativeReplay,
      gamesPerGeneration: integer(input.gamesPerGeneration ?? 4, 'games per generation', 1),
      templates: { blue: 'v0_starter', red: 'v0_starter', ...input.templates },
    };
    for (const t of Object.values(config.templates))
      if (!Object.hasOwn(WORKSPACE_TEMPLATES, t)) throw new RangeError('Unknown workspace template');
    const templates = { ...WORKSPACE_TEMPLATES };
    if (Object.values(config.templates).includes('lol_baseline')) templates.lol_baseline = createLolBaselineWorkspace(await this.catalog).files;
    const revisions = bySeat<Revision>((seat) => ({
      files: initial?.[seat] ?? templates[config.templates[sideOf(seat)]],
      summary: '初始工作区已入库，等待第一轮对线评测。',
      expression: 'normal',
    }));
    const record = buildGenerationRecord({ campaignId: id, generation: 0, provider: this.provider.name, revisions });
    await publishDirectory(this.dir(id), async (dir) => {
      await jsonFile(join(dir, 'campaign.json'), config);
      const gen = join(dir, 'generations', '0');
      await mkdir(gen, { recursive: true });
      await this.snapshot(gen, record, revisions);
    });
    return { ...config, currentGeneration: 0 };
  }

  async runCampaign(id: string, generations: number, onEvent?: EventSink, signal?: AbortSignal) {
    integer(generations, 'generation count', 1);
    return this.advance(id, (state) => state.currentGeneration + generations, onEvent, signal);
  }
  async resumeCampaign(id: string, targetGeneration: number, onEvent?: EventSink, signal?: AbortSignal) {
    integer(targetGeneration, 'target generation');
    return this.advance(id, () => targetGeneration, onEvent, signal);
  }
  private async advance(id: string, target: (s: CampaignState) => number, onEvent?: EventSink, signal?: AbortSignal) {
    const key = this.dir(id);
    if (running.has(key)) throw new Error('Campaign already running');
    running.add(key);
    try {
      let state = await this.getCampaign(id);
      if (state.provider !== this.provider.name) throw new Error('Resume requires the original configured provider');
      const end = target(state);
      while (state.currentGeneration < end) {
        signal?.throwIfAborted();
        await this.advanceOne(state, onEvent, signal);
        state = { ...state, currentGeneration: state.currentGeneration + 1 };
        onEvent?.({ type: 'generation_completed', campaignId: id, generation: state.currentGeneration });
        await yieldTurn();
      }
      onEvent?.({ type: 'campaign_completed', campaignId: id, generation: state.currentGeneration });
      return state;
    } finally {
      running.delete(key);
    }
  }
  private async advanceOne(config: CampaignState, onEvent?: EventSink, signal?: AbortSignal) {
    const { id, currentGeneration: g } = config;
    const [files, record, catalog, sim] = await Promise.all([
      this.files(id, g),
      this.generation(id, g),
      this.catalog,
      this.simulator,
    ]);
    const matches: MatchScrimTelemetry[] = [];
    const diagnostics: MatchDiagnostics[] = [];
    const drafts: Array<Pick<ReplayManifest['header'], 'draft' | 'playbooks'> & {
      matchId: string; seed: number; finish: ReturnType<typeof nexusFinish>;
    }> = [];
    const coaches = { blue: this.scrimCoachProvider, red: this.scrimCoachProvider };
    const previousBatch = this.independentScrimRunner && g > 0
      ? await readJson<MatchScrimTelemetry[]>(join(this.generationDir(id, g), 'matches.json')) : [];
    const roster = this.provider.participants;
    const play = async (i: number) => {
      signal?.throwIfAborted();
      const seed = gameSeedFor(config.seed, g * config.gamesPerGeneration + i, !!config.mixedSeeds),
        matchId = id + '-g' + g + '-m' + (i + 1);
      const seatMeta = bySeat((seat) => {
        const trainingSeat = (i + g) % 2 ? opponent(seat) : seat;
        return { trainingSeat, version: record.seats[trainingSeat].version };
      });
      const participants = roster && bySeat(seat => roster[seatMeta[seat].trainingSeat]);
      const previous = record.evaluation;
      // Reuse the published fixture's draft when resuming an interrupted evolution.
      const replayDir = join(this.generationDir(id, g), 'replays', matchId);
      const saved = record.representativeReplayId === matchId
        ? await readJson<ReplayManifest>(join(replayDir, 'manifest.json')) : undefined;
      const { draft, playbooks } = saved?.header ?? await draftGame(catalog, coaches, {
        gameNumber: 1,
        seed, participants,
        reports: this.independentScrimRunner ? previousBatch.slice(i, i+1) : matches.slice(-1),
        diagnostics: this.independentScrimRunner ? [] : diagnostics.slice(-1),
        trainingSeats: bySeat(seat => seatMeta[seat].trainingSeat),
        proficiency: previous ? bySeat(seat => previous.seats[seatMeta[seat].trainingSeat]) : undefined,
      });
      const retainReplay = !!config.recordRepresentativeReplay && g % this.recordReplayEvery === 0 && i === 0 && !saved;
      const request = { matchId, retainReplay, campaignId: id, generation: g, seed, catalog, draft, playbooks, seatMeta, participants,
        files: bySeat(seat => files[seatMeta[seat].trainingSeat]), maxTicks: config.maxTicks || undefined };
      const result = await (this.independentScrimRunner ? this.independentScrimRunner(request) : runScrimMatch(request, sim));
      if (retainReplay) {
        const replay = result.replay;
        if (replay?.manifest.header.matchId !== matchId) throw new Error('Missing or mismatched representative replay');
        await publishDirectory(replayDir, async stage => {
          await atomicFile(join(stage, 'frames.bin'), replay.frameData);
          await jsonFile(join(stage, 'manifest.json'), replay.manifest);
        });
      }
      // Workers may complete out of order. Training evidence always follows fixture order.
      drafts[i] = { matchId, seed, draft, playbooks, finish: result.finish };
      matches[i] = result.report;
      diagnostics[i] = result.diagnostics;
      onEvent?.({ type: 'match_completed', campaignId: id, generation: g, matchId, winner: result.report.winner });
      await yieldTurn();
    };
    if (this.independentScrimRunner) {
      const completed = await Promise.allSettled(Array.from({ length: config.gamesPerGeneration }, (_, i) => play(i)));
      for (const result of completed) if (result.status === 'rejected') throw result.reason;
    } else {
      for (let i = 0; i < config.gamesPerGeneration; i++) await play(i);
    }
    const evaluation = aggregateBatchTelemetry(matches);
    const previous = g > 1 ? await this.generation(id, g - 1) : undefined;
    const recent = [previous?.evaluation, record.evaluation, evaluation].filter(batch => !!batch);
    const revisions = {} as Record<SeatId, Revision>;
    const smoke: Partial<Record<SeatId, { tick: number; kind: string; error: string }>> = {};
    const evolve = async (seatId: SeatId) => {
      signal?.throwIfAborted();
      const results = diagnostics.map(game => game[seatId]);
      const faults = results.flatMap((result, i) => matches[i]!.seats[result.physicalSeat].faults);
      const baseInput = {
        seatId,
        generation: g + 1,
        files: files[seatId],
        catalog,
        telemetry: evaluation.seats[seatId],
        faults,
        matches: results,
        unreachableFiles: workspaceDiagnostics(files[seatId]).unreachableFiles,
        topChampions: topChampions(recent.map(batch => batch.seats[seatId].heroProficiency))
          .map(hero => ({ ...hero, kit: catalog.find(h => h.slug === hero.championId)?.kit })),
      };
      if (!this.strictSmokeGate) {
        let proposal: Revision, workspace: SeatWorkspace;
        try {
          proposal = await this.provider.evolveSeat(baseInput);
          workspace = SeatWorkspace.fromFiles(proposal.files);
        } catch (error) {
          if (!(error instanceof WorkspaceQuotaError || error instanceof WorkspaceFormatError)) throw error;
          smoke[seatId] = {
            tick: 0,
            kind: error instanceof WorkspaceQuotaError ? 'memory' : 'runtime',
            error: error.message,
          };
          revisions[seatId] = {
            files: files[seatId],
            expression: 'cry',
            summary: '提交文件未能载入，沿用上一版。' + error.message,
          };
          return;
        }
        const check = smokeTestWorkspace(workspace, 100);
        // Legal but weak code advances. Even guest faults are recorded and penalized in play.
        if (!check.ok && check.fault)
          smoke[seatId] = { tick: check.ticks, kind: check.fault.faultKind!, error: check.fault.error! };
        revisions[seatId] = { ...proposal, files: workspace.files };
        await yieldTurn();
        return;
      }
      let repairFeedback: string | undefined;
      let lastFault: { tick: number; kind: string; error: string } = { tick: 0, kind: 'runtime', error: '未知校验失败' };
      for (let attempt = 0; attempt <= this.maxRepairAttempts; attempt++) {
        try {
          const proposal = await this.provider.evolveSeat(repairFeedback ? { ...baseInput, repairFeedback } : baseInput);
          const workspace = SeatWorkspace.fromFiles(proposal.files);
          const check = smokeTestWorkspace(workspace, 100);
          if (check.ok) {
            revisions[seatId] = { ...proposal, files: workspace.files };
            await yieldTurn();
            return;
          }
          lastFault = {
            tick: check.ticks,
            kind: check.fault?.faultKind ?? 'runtime',
            error: check.fault?.error ?? '100-tick smoke test failed',
          };
          repairFeedback = `100-tick smoke test failed at tick ${lastFault.tick} (${lastFault.kind}): ${lastFault.error}`;
        } catch (error) {
          const isWorkspace = error instanceof WorkspaceQuotaError || error instanceof WorkspaceFormatError;
          if (!isWorkspace && !this.rollbackOnSeatError) throw error;
          const msg = error instanceof Error ? error.message : String(error);
          lastFault = {
            tick: 0,
            kind: error instanceof WorkspaceQuotaError ? 'memory' : 'runtime',
            error: msg,
          };
          repairFeedback = `Submission rejected (${lastFault.kind}): ${msg}`;
        }
      }
      smoke[seatId] = lastFault;
      revisions[seatId] = {
        files: files[seatId],
        expression: 'cry',
        summary: `提交未通过冒烟门禁（${lastFault.kind}），沿用上一代完好版本：${lastFault.error.slice(0, 140)}`,
      };
      await yieldTurn();
    };
    for (let i = 0; i < SEAT_IDS.length; i += this.evolutionConcurrency) {
      const group = SEAT_IDS.slice(i, i + this.evolutionConcurrency);
      const results = await Promise.allSettled(group.map(evolve));
      for (const result of results) if (result.status === 'rejected') throw result.reason;
    }
    const next = buildGenerationRecord({
      campaignId: id,
      generation: g + 1,
      provider: this.provider.name,
      previous: { record, files },
      evaluation,
      evaluationMatches: matches,
      revisions,
    });
    await publishDirectory(this.generationDir(id, g + 1), async (stage) => {
      await this.snapshot(stage, next, revisions);
      await jsonFile(join(stage, 'matches.json'), matches);
      await jsonFile(join(stage, 'drafts.json'), drafts);
      await jsonFile(join(stage, 'smoke-faults.json'), smoke);
    });
  }
}
