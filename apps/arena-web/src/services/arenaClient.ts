import {
  CoachPlaybookSchema,
  CountSchema,
  LockedDraftSchema,
  ScrimGenerationRecordSchema,
  SeatGenerationSchema,
  ReplayEventSchema,
  ReplayHeaderSchema,
  ReplayManifestSchema,
  SEAT_IDS,
  SeatIdSchema,
  SideSchema,
  VideoExportJobSchema,
} from '@arena/protocol';
import type {
  CoachPlaybook,
  LockedDraft,
  MatchReplayPackage,
  ScrimGenerationRecord,
  SeatId,
  Side,
  VideoExportRequest,
} from '@arena/protocol';
import type { ChampionProfile } from '../data/champion-profile.js';
import { resolveChampion, spectatorPool } from '../data/catalog.js';
import { unpackStageReplay } from './stageReplay.js';
import type { MetaMatch } from '../data/metaStats.js';
import type { SeatSnapshot } from '../data/scrim-campaign.js';
import type { GameResult } from '../data/teams.js';
import { computeSeriesSquadScore, WORLDS_CAMPAIGN, WORLDS_SERIES } from '../data/teams.js';

export interface Game extends GameResult {
  matchId: string;
  mvpVersion?: 1 | 2;
  draft: LockedDraft;
  playbooks?: Record<Side, CoachPlaybook>;
  source?: { campaignId: string; generation: number; trainingSeats: Partial<Record<SeatId, SeatId>> };
  hotfixes?: Partial<Record<SeatId, Omit<SeatSnapshot, 'previousVersion'>>>;
  archiveSeries?: string;
}
export interface SeriesSummary {
  savedAt?: number;
  running?: boolean;
  campaignId?: string;
  hotfixEnabled?: boolean;
  bestOf?: number;
  format?: 'bo1' | 'bo5';
  id: string;
  score?: Record<Side, number>;
}
export interface Series extends SeriesSummary {
  games: Game[];
  winner?: Side;
}
export interface Campaign {
  id: string;
  currentGeneration: number;
  provider: ScrimGenerationRecord['provider'];
  generations: readonly ScrimGenerationRecord[];
  maxTicks?: number;
  gamesPerGeneration?: number;
  run?: { status: string; error?: string } | null;
}
export type HotfixMode = 'loser' | 'both' | 'off';
export const STARTER_TEMPLATES = ['v0_starter', 'pro_tactician', 'rookie_brawler'] as const;
export interface CampaignLaunch {
  id: string;
  gamesPerGeneration: number;
  maxTicks: number;
  recordRepresentativeReplay: boolean;
  templates: Record<Side, typeof STARTER_TEMPLATES[number]>;
  seed?: number;
}
export interface SeriesLaunch {
  campaignId: string;
  generation: number;
  interGameHotfix: HotfixMode;
  fearlessDraft: boolean;
  alternateSides: boolean;
  seed?: number;
}
interface UsageCount { requests: number; tokens: number }
export interface ArenaUsage extends UsageCount { provider?: string; usageBySlot: Record<string, UsageCount> }
export interface Directory {
  campaigns: (Pick<Campaign, 'id' | 'currentGeneration'> & { savedAt?: number })[];
  competitions: SeriesSummary[];
}
export interface TournamentChoice { series?: string | null; campaign?: string | null }
export interface LiveData extends Directory {
  catalog: readonly ChampionProfile[];
  campaign?: Campaign;
  series?: Series;
  replay?: MatchReplayPackage;
}
export const DEFAULT_SERVER = 'http://127.0.0.1:3001';
export function initialEndpoint(config: string | undefined, query: string) {
  const params = new URLSearchParams(query), exportApi = params.get('exportApi');
  if (params.get('export') === '1' && exportApi && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(exportApi)) return exportApi;
  if (params.get('live') === '0') return undefined;
  return config?.trim() || DEFAULT_SERVER;
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('服务器返回了无法读取的数据对象');
  return value as Record<string, unknown>;
}
function workspaceFiles(value: unknown) {
  const files = record(value);
  if (!Object.values(files).every(source => typeof source === 'string')) throw Error('工作区文件类型错误');
  return files as Record<string, string>;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw Error('服务器列表格式不正确');
  return value;
}
function summaryFields(s: Record<string, unknown>): SeriesSummary {
  const score = s.score === undefined ? undefined : record(s.score);
  return {
    id: String(s.id),
    running: s.status === 'running',
    hotfixEnabled: s.hotfixEnabled === true,
    campaignId: typeof s.campaignId === 'string' ? s.campaignId : undefined,
    savedAt: typeof s.savedAt === 'number' ? s.savedAt : undefined,
    ...(typeof s.bestOf === 'number' && { bestOf: s.bestOf }),
    ...(s.format === 'bo1' || s.format === 'bo5' ? { format: s.format } : {}),
    ...(score && { score: { blue: CountSchema.parse(score.blue), red: CountSchema.parse(score.red) } }),
  };
}
export function summarizeSeries(series: Series): SeriesSummary {
  return { id: series.id, campaignId: series.campaignId ?? series.games[0]?.source?.campaignId,
    ...(series.bestOf !== undefined && { bestOf: series.bestOf }),
    ...(series.format !== undefined && { format: series.format }),
    score: series.score ?? computeSeriesSquadScore(series.games),
    hotfixEnabled: series.games.some(g => (g.gameNumber > 1 && g.archiveSeries) || Object.keys(g.hotfixes ?? {}).length > 0) };
}
function preferred<T extends { id: string; savedAt?: number }>(items: readonly T[], primary: string) {
  const newest = items.reduce<T | undefined>((best, row) =>
    (row.savedAt ?? 0) > (best?.savedAt ?? 0) ? row : best, undefined);
  return newest ?? items.find(row => row.id === primary) ?? items.at(-1);
}
function seriesInfo(data: unknown): Series {
  const s = record(data);
  return {
    ...summaryFields(s),
    ...(s.winner === undefined ? {} : { winner: SideSchema.parse(s.winner) }),
    games: list(s.games).map((row) => {
      const g = record(row);
      const telemetry = g.telemetry ? record(g.telemetry) : undefined;
      let source: Game['source'];
      if (telemetry && typeof telemetry.campaignId === 'string') {
        const seats = record(telemetry.seats), trainingSeats: Partial<Record<SeatId, SeatId>> = {};
        for (const id of SEAT_IDS) {
          const seat = record(seats[id]).trainingSeat;
          if (seat !== undefined) trainingSeats[id] = SeatIdSchema.parse(seat);
        }
        source = { campaignId: telemetry.campaignId, generation: CountSchema.parse(telemetry.generation), trainingSeats };
      }
      const sides = g.sides === undefined ? undefined : record(g.sides);
      if (g.winner !== 'blue' && g.winner !== 'red') throw Error('缺少比赛胜方');
      const hotfixes: Game['hotfixes'] = {};
      for (const [seat, raw] of Object.entries(record(g.hotfixes ?? {}))) {
        const { version, expression, summary, changedFiles, activeModuleCount, specialistChampions, files } = record(raw);
        const fix = SeatGenerationSchema.parse({ version, expression, summary, changedFiles, activeModuleCount, specialistChampions, previousVersion: null });
        hotfixes[SeatIdSchema.parse(seat)] = { ...fix, files: workspaceFiles(files) };
      }
      return {
        source,
        ...(g.archivedWorkspace === true && { archiveSeries: String(s.id) }),
        ...(g.hotfixes !== undefined && { hotfixes }),
        gameNumber: Number(g.gameNumber),
        matchId: String(g.matchId),
        ...(g.mvpVersion === 2 ? { mvpVersion: 2 as const } :
          (g.mvpVersion === 1 || s.bpMode === 'tournament_bo5') && { mvpVersion: 1 as const }),
        winner: g.winner,
        ...(sides && { sides: { blue: SideSchema.parse(sides.blue), red: SideSchema.parse(sides.red) } }),
        ...(g.winningSquad === undefined ? {} : { winningSquad: SideSchema.parse(g.winningSquad) }),
        draft: LockedDraftSchema.parse(g.draft),
        playbooks: g.playbooks
          ? {
              blue: CoachPlaybookSchema.parse(record(g.playbooks).blue),
              red: CoachPlaybookSchema.parse(record(g.playbooks).red),
            }
          : undefined,
      };
    }),
  };
}
export class ArenaClient {
  readonly base: string;
  private controller = new AbortController();
  private socket?: WebSocket;
  private replays = new Map<string, Promise<MatchReplayPackage>>();
  private stats = new Map<string, Promise<MetaMatch>>();
  constructor(
    endpoint: string,
    private request: typeof fetch = (input, init) => fetch(input, init),
  ) {
    const url = new URL(endpoint);
    if (!['http:', 'https:'].includes(url.protocol)) throw Error('请输入 HTTP 或 HTTPS 服务地址');
    this.base = url.href.replace(/\/$/, '').replace(/\/api$/, '');
  }
  private async get(path: string, body?: unknown, cancel?: AbortSignal) {
    const signal = cancel ? AbortSignal.any([this.controller.signal, cancel]) : this.controller.signal;
    const response = await this.request(this.base + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: path === 'catalog' ? { Accept: 'application/vnd.arena.catalog.s16+json' } :
        body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal:
        body === undefined
          ? AbortSignal.any([signal, AbortSignal.timeout(12000)])
          : signal,
    });
    if (!response.ok) throw Error('服务返回 ' + response.status + ' ' + response.statusText);
    return await response.json() as unknown;
  }
  async campaign(id: string, cancel?: AbortSignal): Promise<Campaign> {
    const c = record(await this.get('campaigns/' + encodeURIComponent(id), undefined, cancel));
    return {
      id: String(c.id),
      currentGeneration: Number(c.currentGeneration),
      provider: c.provider as Campaign['provider'],
      ...(typeof c.maxTicks === 'number' && { maxTicks: c.maxTicks }),
      ...(typeof c.gamesPerGeneration === 'number' && { gamesPerGeneration: c.gamesPerGeneration }),
      generations: list(c.generations ?? []).map((g) => ScrimGenerationRecordSchema.parse(g)),
      run: c.run as Campaign['run'],
    };
  }
  async startExport(options: VideoExportRequest) {
    return VideoExportJobSchema.parse(await this.get('exports', options));
  }
  async getExport(id: string, signal?: AbortSignal) {
    return VideoExportJobSchema.parse(await this.get('exports/' + encodeURIComponent(id), undefined, signal));
  }
  async cancelExport(id: string) {
    return VideoExportJobSchema.parse(await this.get('exports/' + encodeURIComponent(id) + '/cancel', {}));
  }
  exportDownloadUrl(id: string) {
    return this.base + '/api/exports/' + encodeURIComponent(id) + '/download';
  }
  async series(id: string, cancel?: AbortSignal) {
    return seriesInfo(await this.get('series/' + encodeURIComponent(id), undefined, cancel));
  }
  matchStats(id: string) {
    const cached = this.stats.get(id);
    if (cached) return cached;
    const pending = this.readMatchStats(id).catch(error => {
      this.stats.delete(id);
      throw error;
    });
    this.stats.set(id, pending);
    return pending;
  }
  private async readMatchStats(id: string) {
    const raw = record(await this.get('replays/' + encodeURIComponent(id) + '?summary=1'));
    const header = ReplayHeaderSchema.parse(raw.header);
    if (header.matchId !== id) throw Error('统计回放编号不符');
    const kills = list(raw.events).filter(e => record(e).kind === 'kill')
      .map(e => ReplayEventSchema.parse(e)).filter(e => e.kind === 'kill');
    const { replayMatch } = await import('../data/metaStats.js');
    return replayMatch(header, kills);
  }
  async usage(cancel?: AbortSignal): Promise<ArenaUsage> {
    const raw = record(await this.get('usage', undefined, cancel));
    const counts = (v: Record<string, unknown>) => ({
      requests: CountSchema.parse(v.requests), tokens: CountSchema.parse(v.tokens),
    });
    return { ...counts(raw), ...(typeof raw.provider === 'string' && { provider: raw.provider }), usageBySlot: Object.fromEntries(Object.entries(record(raw.usageBySlot))
      .map(([slot, value]) => [slot, counts(record(value))])) };
  }
  async launchCampaign(config: CampaignLaunch) {
    const created = record(await this.get('campaigns', { ...config, provider: 'stub' }));
    const id = created.id;
    if (typeof id !== 'string' || !id) throw Error('未收到新训练营编号，请刷新赛事列表');
    try {
      await this.get('campaigns/' + encodeURIComponent(id) + '/run', { generations: 1 });
    } catch (error) {
      throw Error('训练营 ' + id + ' 已创建。请在训练营查看运行状态。' + (error instanceof Error ? error.message : ''), { cause: error });
    }
    return id;
  }
  async launchSeries(config: SeriesLaunch) {
    const accepted = record(await this.get('series', { ...config, provider: 'stub', async: true,
      interGameHotfix: config.interGameHotfix === 'off' ? false : config.interGameHotfix }));
    if (accepted.status !== 'running' || typeof accepted.seriesId !== 'string') throw Error('未收到系列赛任务编号');
    return accepted.seriesId;
  }
  async directory(): Promise<Directory> {
    const [camps, series] = await Promise.all([this.get('campaigns?studio=1'), this.get('series?studio=1')]);
    return {
      campaigns: list(camps).map(value => {
        const c = record(value);
        return { id: String(c.id), currentGeneration: Number(c.currentGeneration ?? 0),
          savedAt: typeof c.savedAt === 'number' ? c.savedAt : undefined };
      }),
      competitions: list(series).map(value => {
        const s = record(value);
        return Array.isArray(s.games) ? summarizeSeries(seriesInfo(s)) : summaryFields(s);
      }),
    };
  }
  async select(directory: Directory, choice: TournamentChoice, previous?: LiveData) {
    const { campaigns, competitions } = directory;
    const entry = competitions.find(s => s.id === choice.series)
      ?? preferred(choice.campaign ? competitions.filter(s => s.campaignId === choice.campaign) : competitions, WORLDS_SERIES);
    const camp = campaigns.find(c => c.id === choice.campaign) ?? campaigns.find(c => c.id === entry?.campaignId)
      ?? preferred(campaigns, WORLDS_CAMPAIGN);
    let competition: Series | undefined;
    if (entry?.running) competition = { ...entry, games: [] };
    else if (entry) {
      competition = previous?.series?.id === entry.id && !previous.series.running
        ? previous.series : await this.series(entry.id);
    }
    const firstMatch = competition?.games[0]?.matchId;
    const preserveReplay = previous?.series?.id === entry?.id && previous?.replay?.header.seriesId === entry?.id;
    const [campaign, replay] = await Promise.all([
      camp && (previous?.campaign?.id === camp.id ? previous.campaign : this.campaign(camp.id)),
      firstMatch ? (preserveReplay ? previous?.replay : this.replay(firstMatch)) : undefined,
    ]);
    return { ...directory, campaign, series: competition, replay };
  }
  async catalog(): Promise<readonly ChampionProfile[]> {
    const feed = record(await this.get('catalog'));
    return feed.tournamentChampions ? spectatorPool(feed.tournamentChampions, feed.champions) :
      spectatorPool(feed.champions, feed.s16 && record(feed.s16).champions);
  }
  async connect(choice: TournamentChoice = {}): Promise<LiveData> {
    const [champions, directory] = await Promise.all([this.catalog(), this.directory()]);
    const selected = await this.select(directory, choice);
    const { replay } = selected;
    if (replay) {
      if (Object.values(replay.header.roster).some((seat) => !resolveChampion(seat.championId, champions)))
        throw Error('回放英雄与服务端图鉴版本不匹配');
    }
    return { catalog: champions, ...selected };
  }
  replay(matchId: string) {
    const cached = this.replays.get(matchId);
    if (cached) return cached;
    // A spectator can revisit a whole BO5 without downloading or validating the same frames again.
    if (this.replays.size === 5) this.replays.delete(this.replays.keys().next().value!);
    const pending = this.readReplay(matchId);
    this.replays.set(matchId, pending);
    void pending.catch(() => {
      if (this.replays.get(matchId) === pending) this.replays.delete(matchId);
    });
    return pending;
  }
  private async readReplay(matchId: string) {
    const path = 'replays/' + encodeURIComponent(matchId);
    const manifest = record(await this.get(path));
    const { chunks } = ReplayManifestSchema.shape.frames.parse(manifest.frames);
    const windows: { byteOffset: number; byteLength: number }[] = [];
    let total = 0;
    for (const chunk of chunks) {
      if (chunk.byteOffset !== total) throw Error('回放分块偏移不连续');
      const last = windows.at(-1);
      if (last && last.byteLength + chunk.byteLength <= 2 * 1024 * 1024) last.byteLength += chunk.byteLength;
      else windows.push({ byteOffset: chunk.byteOffset, byteLength: chunk.byteLength });
      total += chunk.byteLength;
    }
    const framesUrl = this.base + '/api/' + path + '/frames';
    const abort = new AbortController();
    const fetchFrames = (range?: string) => this.request(framesUrl, {
      headers: range ? { Range: range } : undefined,
      signal: AbortSignal.any([this.controller.signal, abort.signal, AbortSignal.timeout(30000)]),
    });
    const full = async (response: Response) => {
      if (response.status !== 200) throw Error('完整回放读取失败 ' + response.status);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length !== total) throw Error('完整回放长度错误');
      return bytes;
    };
    const fragment = async ({ byteOffset, byteLength }: typeof windows[number]) => {
      const end = byteOffset + byteLength - 1;
      const response = await fetchFrames('bytes=' + byteOffset + '-' + end);
      if (response.status !== 206) return { response };
      if (response.headers.get('Content-Range') !== 'bytes ' + byteOffset + '-' + end + '/' + total)
        throw Error('回放分块范围错误');
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length !== byteLength) throw Error('回放分块长度错误');
      return { bytes };
    };
    const fallback = async (response: Response) => {
      if (response.status === 200) return full(response);
      await response.body?.cancel();
      if (![400, 405, 416, 501].includes(response.status)) throw Error('回放读取失败 ' + response.status);
      return full(await fetchFrames());
    };
    let data: Uint8Array;
    try {
      const first = await fragment(windows[0]!);
      if (first.response) data = await fallback(first.response);
      else {
        data = new Uint8Array(total);
        data.set(first.bytes);
        let next = 1;
        let whole: Promise<Uint8Array> | undefined;
        const worker = async () => {
          while (!whole && next < windows.length) {
            const window = windows[next++]!;
            const part = await fragment(window);
            if (part.response) {
              if (!whole) whole = fallback(part.response);
              else await part.response.body?.cancel();
              await whole;
            } else data.set(part.bytes, window.byteOffset);
          }
        };
        await Promise.all(Array.from({ length: Math.min(4, windows.length - 1) }, worker));
        if (whole) data = await whole;
      }
    } finally {
      abort.abort();
    }
    const replay = unpackStageReplay(manifest, data);
    if (replay.header.matchId !== matchId) throw Error('回放清单与所选对局不符');
    return replay;
  }
  discover(): Promise<boolean> {
    const signal = this.controller.signal;
    if (signal.aborted) return Promise.resolve(false);
    const probe = new Worker(new URL('./serverProbe.ts', import.meta.url), { type: 'module' });
    return new Promise(resolve => {
      function finish(available: boolean) {
        signal.removeEventListener('abort', cancel);
        probe.terminate();
        resolve(available);
      }
      const cancel = () => finish(false);
      signal.addEventListener('abort', cancel, { once: true });
      probe.onmessage = (event: MessageEvent<boolean>) => finish(event.data);
      probe.onerror = cancel;
      probe.postMessage(this.base);
    });
  }
  seat(id: string, g: number, seat: SeatId) {
    return this.readSeat('campaigns/' + encodeURIComponent(id) + '/generations/' + g + '/seats/' + seat);
  }
  archivedSeat(series: string, game: number, seat: SeatId) {
    return this.readSeat('series/' + encodeURIComponent(series) + '/games/' + game + '/seats/' + seat);
  }
  private async readSeat(path: string): Promise<SeatSnapshot> {
    const raw = record(await this.get(path)),
      { files, previousVersion, version, changedFiles, summary, expression, activeModuleCount, specialistChampions } = raw;
    const parsed = SeatGenerationSchema.parse({ previousVersion, version, changedFiles, summary, expression,
      activeModuleCount, specialistChampions });
    return { ...parsed, files: workspaceFiles(files) };
  }
  async train(id?: string) {
    const name = id ?? String(record(await this.get('campaigns', { provider: 'stub' })).id);
    await this.get('campaigns/' + encodeURIComponent(name) + '/run', { generations: 1 });
    return this.campaign(name);
  }
  async bo5(id?: string, generation?: number, interGameHotfix?: HotfixMode) {
    const accepted = record(await this.get('series', { campaignId: id, generation, fearlessDraft: true,
      provider: 'stub', interGameHotfix: interGameHotfix === 'off' ? false : interGameHotfix, async: interGameHotfix ? true : undefined }));
    const series = typeof accepted.seriesId === 'string' && accepted.status === 'running'
      ? await this.seriesResult(accepted.seriesId) : seriesInfo(accepted);
    return { series, replay: await this.replay(series.games[0]!.matchId) };
  }
  async seriesResult(id: string, cancel?: AbortSignal) {
    const signal = cancel ? AbortSignal.any([cancel, this.controller.signal]) : this.controller.signal;
    signal.throwIfAborted();
    const path = 'series/' + encodeURIComponent(id);
    // A late subscriber receives all events since the job was accepted, including completion.
    const events = new EventSource(this.base + '/api/' + path + '/events');
    try {
      await new Promise<void>((resolve, reject) => {
        const abort = () => reject(signal.reason);
        const finish = (error?: Error) => {
          signal.removeEventListener('abort', abort);
          if (error) reject(error);
          else resolve();
        };
        signal.addEventListener('abort', abort, { once: true });
        events.addEventListener('series_completed', () => finish());
        events.addEventListener('series_failed', () => finish(Error('系列赛生成失败')));
        events.onerror = () => finish(Error('无法读取系列赛进度'));
      });
    } finally {
      events.close();
    }
    return seriesInfo(await this.get(path));
  }
  watch(onMessage: (type: string, id: string) => void, onClose: () => void) {
    const u = new URL(this.base + '/ws');
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
    const s = new WebSocket(u);
    this.socket = s;
    s.onmessage = (e) => {
      try {
        const m = record(JSON.parse(e.data));
        if (typeof m.type === 'string' && typeof (m.campaignId ?? m.seriesId) === 'string') onMessage(m.type, String(m.campaignId ?? m.seriesId));
      } catch {
        onClose();
      }
    };
    s.onclose = () => {
      if (!this.controller.signal.aborted) onClose();
    };
  }
  dispose() {
    this.controller.abort();
    this.replays.clear();
    this.stats.clear();
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.onmessage = null;
      const socket = this.socket;
      if (socket.readyState === WebSocket.CONNECTING) socket.onopen = () => socket.close();
      else socket.close();
    }
  }
}
