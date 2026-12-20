import { randomUUID } from 'node:crypto';
import { readSpectatorCatalog } from './spectator-catalog.js';
import { backgroundFixture } from './background-fixture.js';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { access, readdir, readFile, rm, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { WebSocket, WebSocketServer } from 'ws';
import { ITEM_CATALOG, SeatIdSchema, type VideoExportJob } from '@arena/protocol';
import {
  Bo5SeriesRunner,
  CodexCliEvolutionProvider,
  ExternalApiEvolutionProvider,
  ScrimCampaignEngine,
  StubEvolutionProvider,
} from '@arena/scrim-runner';
import type {
  ArenaDependencies,
  CampaignConfig,
  CampaignEvent,
  EvolutionProvider,
  ExternalApiOptions,
  ProviderName,
  SeriesEvent,
} from '@arena/scrim-runner';
import { HttpError, json, localOrigin, readBody, sendFile } from './http.js';
import { ExportSubmissionSchema, renderVideoExport } from './video-export.js';

import { count, resourceId, seriesOptions, templates } from './inputs.js';

async function studioRows<T>(reads: Promise<T>[]) {
  return (await Promise.allSettled(reads)).flatMap(row => row.status === 'fulfilled' ? [row.value] : []);
}

const exportLimit = 50;
async function previousExports(root: string) {
  try {
    const entries = await readdir(root, { withFileTypes: true });
    const rows = await Promise.all(entries.filter(e => e.isFile() && e.name.endsWith('.mp4')).map(async e => {
      const path = resolve(root, e.name);
      try { return { path, time: (await stat(path)).mtimeMs }; }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }));
    const files = rows.filter(f => f !== undefined);
    files.sort((a, b) => a.time - b.time || a.path.localeCompare(b.path));
    return new Set(files.map(f => f.path));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set<string>();
    throw error;
  }
}

export interface ArenaServerOptions extends Omit<ArenaDependencies, 'dataDir'> {
  dataDir?: string;
  exportOutputDir?: string;
  host?: 'localhost' | '127.0.0.1' | '::1';
  port?: number;
  allowLiveApi?: boolean;
  externalApi?: ExternalApiOptions;
  codexCli?: ConstructorParameters<typeof CodexCliEvolutionProvider>[0];
}
export async function startArenaServer(options: ArenaServerOptions = {}) {
  const dataDir = options.dataDir ?? process.env.ARENA_DATA_DIR ?? fileURLToPath(new URL('../../../data/showcase/', import.meta.url));
  const providers = new Map<ProviderName, EvolutionProvider>([['stub', new StubEvolutionProvider()]]);
  if (options.provider) providers.set(options.provider.name, options.provider);
  const allowLive = options.allowLiveApi === true || options.externalApi?.allowLiveApi === true;
  function provider(name: unknown): EvolutionProvider {
    if (name === 'external_api' && !allowLive)
      throw new HttpError(403, 'External model calls require server-side allowLiveApi: true');
    if (name !== 'stub' && name !== 'codex_cli' && name !== 'external_api')
      throw new HttpError(400, 'Unknown evolution provider');
    if (!providers.has(name))
      providers.set(
        name,
        name === 'codex_cli'
          ? new CodexCliEvolutionProvider(options.codexCli)
          : new ExternalApiEvolutionProvider({ ...options.externalApi, allowLiveApi: allowLive }),
      );
    return providers.get(name)!;
  }
  const base = new ScrimCampaignEngine({ ...options, dataDir, provider: providers.get('stub') });
  const [catalog, simulator] = await Promise.all([base.catalog, base.simulator]);
  const s16 = readSpectatorCatalog();
  const dependencies = { dataDir, catalog, simulator, evolutionConcurrency: options.evolutionConcurrency,
    independentScrimRunner: options.independentScrimRunner, scrimCoachProvider: options.scrimCoachProvider,
    recordRepresentativeReplay: options.recordRepresentativeReplay };
  const series = new Bo5SeriesRunner(dependencies);
  const http = createServer(),
    ws = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  const streams = new Map<ServerResponse, string>(),
    pending = new Set<Promise<unknown>>(),
    running = new Set<string>();
  const jobs = new Map<string, { status: 'running' | 'failed' | 'completed'; error?: string }>();
  const shutdown = new AbortController();
  const exportDir = options.exportOutputDir ?? fileURLToPath(new URL('../../../data/exports/', import.meta.url));
  const exports = new Map<string, VideoExportJob>();
  const replaySummaries = new Map<string, Buffer>();
  const previous = await previousExports(exportDir);
  async function pruneExports(capacity: number) {
    while (previous.size + exports.size > capacity) {
      const path = previous.values().next().value;
      if (path !== undefined) {
        await rm(path, { force: true });
        previous.delete(path);
      } else {
        const oldest = exports.values().next().value!;
        if (oldest.outputPath) await rm(oldest.outputPath, { force: true });
        exports.delete(oldest.id);
      }
    }
  }
  await pruneExports(exportLimit);
  let activeExport: { id: string; controller: AbortController; done: Promise<void> } | undefined;
  type SeriesProgress = SeriesEvent | { type: 'series_failed'; seriesId: string; error: string };
  const seriesProgress = new Map<string, SeriesProgress[]>();
  const activeSeries = new Map<string, { campaignId?: string; hotfixEnabled: boolean; savedAt: number }>();
  function subscribe(res: ServerResponse, key: string, history: readonly SeriesProgress[] = []) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(': connected\n\n');
    for (const event of history) res.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n');
    streams.set(res, key);
    res.on('close', () => streams.delete(res));
  }
  function broadcast(event: CampaignEvent | SeriesProgress | { type: 'campaign_failed'; campaignId: string; error: string }) {
    const key = 'seriesId' in event ? 'series/' + event.seriesId : 'campaigns/' + event.campaignId;
    if ('seriesId' in event) seriesProgress.get(event.seriesId)?.push(event);
    const message = JSON.stringify(event);
    for (const [res, id] of streams)
      if (id === key) {
        if (res.writableLength > 1024 * 1024) res.destroy();
        else res.write('event: ' + event.type + '\ndata: ' + message + '\n\n');
      }
    for (const client of ws.clients)
      if (client.readyState === WebSocket.OPEN) {
        if (client.bufferedAmount > 1024 * 1024) client.terminate();
        else client.send(message);
      }
  }
  function track<T>(p: Promise<T>) {
    pending.add(p);
    void p.then(
      () => pending.delete(p),
      () => pending.delete(p),
    );
    return p;
  }
  function denyBrowser(req: IncomingMessage) {
    const host = req.headers.host;
    try {
      return (
        !localOrigin(req.headers.origin) ||
        !host ||
        !['localhost', '127.0.0.1', '[::1]'].includes(new URL('http://' + host).hostname)
      );
    } catch {
      return true;
    }
  }
  http.on('upgrade', (req, socket, head) => {
    const path = req.url?.split('?')[0];
    if (denyBrowser(req) || !['/ws', '/api/ws', '/api/events', '/'].includes(path ?? '')) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    ws.handleUpgrade(req, socket, head, (client) => ws.emit('connection', client, req));
  });
  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (denyBrowser(req)) throw new HttpError(403, 'Local origin required');
    if (req.headers.origin) {
      res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Range, Accept',
      });
      res.end();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://localhost'),
      parts = url.pathname.split('/').slice(1);
    if (parts.shift() !== 'api') throw new HttpError(404, 'Route not found');
    const [resource, id, action, gen, segment, seat] = parts,
      n = parts.length,
      get = req.method === 'GET',
      post = req.method === 'POST';
    if (resource === 'health' && get && n === 1)
      return json(res, 200, { ok: true, status: 'ok', service: '@arena/server', catalogSize: catalog.length });
    if (resource === 'catalog' && get && n === 1) {
      // Keep the original 64-entry wire contract for existing spectators.
      const accept = req.headers.accept ?? '';
      const current = url.searchParams.get('season') === 's16' || accept.includes('application/vnd.arena.catalog.s16+json')
        || accept.includes('application/json') || accept.includes('text/html');
      res.setHeader('Vary', req.headers.origin ? 'Origin, Accept' : 'Accept');
      return json(res, 200, current ? { ...s16, tournamentChampions: catalog, items: ITEM_CATALOG }
        : { s16, champions: catalog, items: ITEM_CATALOG });
    }
    if (resource === 'exports') {
      if (get && n === 1) return json(res, 200, Array.from(exports.values()).reverse());
      if (post && n === 1) {
        const parsed = ExportSubmissionSchema.safeParse(await readBody(req));
        if (!parsed.success) throw new HttpError(400, 'Invalid export option: ' + parsed.error.issues[0]?.path.join('.'));
        const request = parsed.data;
        if (request.webUrl) {
          const frontend = new URL(request.webUrl);
          if (!['http:', 'https:'].includes(frontend.protocol) || !localOrigin(frontend.origin) || frontend.username || frontend.password)
            throw new HttpError(400, 'Expected a local frontend URL');
        }
        if ((request.startTick !== undefined && request.previewSeconds === undefined) ||
            (request.previewSeconds !== undefined && request.mode !== 'full')) throw new HttpError(400, 'Invalid preview range');
        if (activeExport) throw new HttpError(409, '已有导出任务正在运行');
        const id = randomUUID(), controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, shutdown.signal]);
        const job: VideoExportJob = { id, replayId: request.replayId, status: 'running', stage: 'preparing',
          renderedFrames: 0, totalFrames: 0, effectiveFps: 0, percent: 0, etaSeconds: null };
        const admitted = (async () => {
          await pruneExports(exportLimit - 1);
          exports.set(id, job);
        })();
        const done = track(admitted.then(() => yieldTurn()).then(() => renderVideoExport(request, { id, apiUrl: serverUrl, outputDir: exportDir,
          signal, onProgress: update => { if (!signal.aborted) Object.assign(job, update); } }))
          .then(outputPath => {
            previous.delete(resolve(outputPath));
            Object.assign(job, { status: 'completed', stage: 'completed', percent: 100, etaSeconds: 0, outputPath });
          }, (error: unknown) => {
            const status = signal.aborted ? 'cancelled' : 'failed';
            Object.assign(job, { status, stage: status, etaSeconds: null,
              ...(status === 'failed' && { error: error instanceof Error ? error.message : String(error) }) });
          }).finally(() => { activeExport = undefined; }));
        activeExport = { id, controller, done };
        await admitted;
        return json(res, 202, job);
      }
      const job = id && exports.get(id);
      if (!job) throw new HttpError(404, 'Unknown export');
      if (get && n === 2) return json(res, 200, job);
      if (post && n === 3 && action === 'cancel') {
        if (activeExport && activeExport.id === id) {
          activeExport.controller.abort();
          await activeExport.done;
        }
        return json(res, 200, job);
      }
      if (get && n === 3 && action === 'download') {
        if (job.status !== 'completed' || !job.outputPath) throw new HttpError(409, 'Export is not complete');
        res.setHeader('Content-Disposition', 'attachment; filename="' + basename(job.outputPath) + '"');
        return sendFile(job.outputPath, req, res, 'video/mp4');
      }
    }
    if (resource === 'usage' && get && n === 1) {
      const external = providers.get('external_api');
      return json(res, 200, external instanceof ExternalApiEvolutionProvider
        ? { ...external.usage, usageBySlot: external.usageBySlot } : { requests: 0, tokens: 0, usageBySlot: {} });
    }
    if (resource === 'campaigns') {
      if (n === 1 && get) {
        const campaigns = await base.listCampaigns();
        if (url.searchParams.get('studio') !== '1') return json(res, 200, campaigns);
        return json(res, 200, await studioRows(campaigns.map(async ({ id, currentGeneration }) => ({
          id, currentGeneration, savedAt: (await stat(join(base.root, id, 'generations', String(currentGeneration), 'record.json'))).mtimeMs,
        }))));
      }
      if (n === 1 && post) {
        const b = await readBody(req),
          p = provider(b.provider ?? 'stub');
        const engine = new ScrimCampaignEngine({ ...dependencies, provider: p });
        const config: Partial<Omit<CampaignConfig, 'templates'>> & {
          templates?: Partial<CampaignConfig['templates']>;
        } = { provider: p.name, templates: templates(b.templates) };
        if (b.id !== undefined) config.id = resourceId(b.id);
        if (b.seed !== undefined) config.seed = count(b.seed, 'seed', 0);
        if (b.maxTicks !== undefined) config.maxTicks = count(b.maxTicks, 'maxTicks', 0);
        if (b.recordRepresentativeReplay !== undefined) {
          if (typeof b.recordRepresentativeReplay !== 'boolean') throw new HttpError(400, 'Invalid recordRepresentativeReplay');
          config.recordRepresentativeReplay = b.recordRepresentativeReplay;
        }
        if (b.gamesPerGeneration !== undefined)
          config.gamesPerGeneration = count(b.gamesPerGeneration, 'gamesPerGeneration', 1);
        return json(res, 201, await engine.createCampaign(config));
      }
      const campaign = await base.getCampaign(resourceId(id));
      if (n === 2 && get) {
        // Archived campaigns may only retain the generation locked for the series.
        const saved = await base.generationNumbers(campaign.id);
        const generations = await Promise.all(saved.filter(g => g <= campaign.currentGeneration)
          .map(g => base.generation(campaign.id, g, true)));
        return json(res, 200, { ...campaign, generations, run: jobs.get(campaign.id) ?? null });
      }
      if (n === 3 && action === 'events' && get) {
        subscribe(res, 'campaigns/' + campaign.id);
        return;
      }
      if (n === 3 && action === 'run' && post) {
        const b = await readBody(req),
          generations = count(b.generations ?? 1, 'generations', 1);
        if (running.has(campaign.id)) throw new HttpError(409, 'Campaign already running');
        const engine = new ScrimCampaignEngine({ ...dependencies, provider: provider(campaign.provider) });
        running.add(campaign.id);
        jobs.set(campaign.id, { status: 'running' });
        track(
          yieldTurn()
            .then(() => engine.runCampaign(campaign.id, generations, broadcast, shutdown.signal))
            .then(() => {
              jobs.set(campaign.id, { status: 'completed' });
            })
            .catch((e: unknown) => {
              const error = e instanceof Error ? e.message : 'Campaign run failed';
              jobs.set(campaign.id, { status: 'failed', error });
              broadcast({ type: 'campaign_failed', campaignId: campaign.id, error });
            })
            .finally(() => running.delete(campaign.id)),
        );
        return json(res, 202, { campaignId: campaign.id, generations, status: 'running' });
      }
      if (n === 6 && action === 'generations' && segment === 'seats' && get) {
        const s = SeatIdSchema.safeParse(seat);
        if (!s.success || !/^(0|[1-9][0-9]*)$/.test(gen!)) throw new HttpError(400, 'Invalid generation or seat');
        return json(res, 200, await base.seatSnapshot(campaign.id, Number(gen), s.data));
      }
    }
    if (resource === 'series') {
      if (get && n === 1) {
        if (url.searchParams.get('studio') !== '1') return json(res, 200, await series.listSeries());
        const directories = await series.listSeriesIds();
        const archives = await studioRows(directories.map(async id => {
          const s = await series.getSeries(id);
          const meta = s as { bestOf?: number; format?: 'bo1' | 'bo5' };
          return { id, score: s.score, campaignId: s.games[0]?.telemetry.campaignId,
            ...(typeof meta.bestOf === 'number' && { bestOf: meta.bestOf }),
            ...(meta.format === 'bo1' || meta.format === 'bo5' ? { format: meta.format } : {}),
            hotfixEnabled: s.games.some(g => (g.gameNumber > 1 && g.archivedWorkspace) || Object.keys(g.hotfixes ?? {}).length > 0),
            savedAt: (await stat(join(series.seriesDirectory(id), 'series.json'))).mtimeMs };
        }));
        const running = Array.from(activeSeries).filter(([id]) => !archives.some(s => s.id === id)).map(([id, options]) => {
          const score = { blue: 0, red: 0 };
          for (const event of seriesProgress.get(id) ?? []) {
            if (event.type === 'series_game_completed') score[event.winningSquad]++;
          }
          return { id, status: 'running', ...options, score };
        });
        return json(res, 200, [...archives, ...running]);
      }
      if (get && n === 6 && action === 'games' && segment === 'seats') {
        const s = SeatIdSchema.safeParse(seat);
        if (!s.success || !/^[1-5]$/.test(gen!)) throw new HttpError(400, 'Invalid game or seat');
        const snapshot = await series.archivedSeat(resourceId(id), Number(gen), s.data);
        if (!snapshot) throw new HttpError(404, 'Game workspace unavailable');
        return json(res, 200, snapshot);
      }
      if (get && n === 3 && action === 'events') {
        const seriesId = resourceId(id);
        const history = seriesProgress.get(seriesId);
        if (history) return subscribe(res, 'series/' + seriesId, history);
        const record = await series.getSeries(seriesId);
        return subscribe(res, 'series/' + seriesId, [{ type: 'series_completed', seriesId, winner: record.winner, score: record.score }]);
      }
      if (get && n === 2) {
        const seriesId = resourceId(id);
        if (activeSeries.has(seriesId)) return json(res, 202, { seriesId, status: 'running' });
        const last = seriesProgress.get(seriesId)?.at(-1);
        if (last?.type === 'series_failed') return json(res, 200, { seriesId, status: 'failed', error: last.error });
        return json(res, 200, await series.getSeries(seriesId));
      }
      if (post && n === 1) {
        const b = await readBody(req);
        const p = provider(b.provider ?? 'stub');
        if (b.async !== undefined && typeof b.async !== 'boolean') throw new HttpError(400, 'Invalid async setting');
        const input = seriesOptions(b);
        const seriesId = input.id ?? randomUUID();
        if (activeSeries.has(seriesId)) throw new HttpError(409, 'Series already running');
        activeSeries.set(seriesId, { campaignId: input.campaignId, hotfixEnabled: !!input.interGameHotfix, savedAt: Date.now() });
        try {
          await access(series.seriesDirectory(seriesId));
          throw new HttpError(409, 'Series already exists');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            activeSeries.delete(seriesId);
            throw error;
          }
        }
        seriesProgress.set(seriesId, []);
        const runner = new Bo5SeriesRunner({ ...dependencies, provider: p,
          playFixture: b.async && !options.simulator ? fixture => backgroundFixture(fixture, shutdown.signal) : undefined });
        const job = yieldTurn().then(() => runner.runSeries({ ...input, id: seriesId }, shutdown.signal, broadcast))
          .catch((error: unknown) => {
            broadcast({ type: 'series_failed', seriesId, error: 'Series run failed' });
            throw error;
          }).finally(() => activeSeries.delete(seriesId));
        if (b.async) {
          track(job);
          return json(res, 202, { seriesId, status: 'running' });
        }
        return json(res, 201, await job);
      }
    }
    if (resource === 'replays' && get && id && (n === 2 || (n === 3 && action === 'frames'))) {
      const path = series.replayPath(id);
      if (
        action === 'frames' ||
        url.searchParams.get('format') === 'frames' ||
        req.headers.accept?.includes('application/octet-stream') ||
        req.headers.range
      )
        return sendFile(join(path, 'frames.bin'), req, res);
      const manifest = await readFile(join(path, 'manifest.json'));
      if (url.searchParams.get('summary') === '1') {
        let summary = replaySummaries.get(id);
        if (!summary) {
          const parsed = JSON.parse(manifest.toString('utf8')) as { header?: unknown; events?: { kind?: string }[] };
          const kills = Array.isArray(parsed.events) ? parsed.events.filter(e => e?.kind === 'kill') : [];
          summary = Buffer.from(JSON.stringify({ header: parsed.header, events: kills }));
          if (replaySummaries.size >= 512) replaySummaries.delete(replaySummaries.keys().next().value!);
          replaySummaries.set(id, summary);
        }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': summary.length });
        res.end(summary);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': manifest.length });
      res.end(manifest);
      return;
    }
    throw new HttpError(404, 'Route not found');
  }
  http.on('request', (req, res) => {
    track(
      handle(req, res).catch((e: unknown) => {
        if (res.headersSent || res.destroyed) {
          res.destroy();
          return;
        }
        const code = (e as NodeJS.ErrnoException)?.code;
        const status =
          e instanceof HttpError
            ? e.status
            : code === 'ENOENT'
              ? 404
              : code === 'ENOTEMPTY' || code === 'EEXIST'
                ? 409
                : e instanceof RangeError
                  ? 400
                  : 500;
        json(res, status, {
          error:
            status === 500
              ? 'Internal arena error'
              : status === 404
                ? 'Resource not found'
                : e instanceof Error
                  ? e.message
                  : 'Request failed',
        });
      }),
    );
  });
  const host = options.host ?? '127.0.0.1';
  await new Promise<void>((yes, no) => {
    http.once('error', no);
    http.listen(options.port ?? 3001, host, () => {
      http.off('error', no);
      yes();
    });
  });
  const address = http.address();
  if (!address || typeof address === 'string') throw new Error('Missing HTTP port');
  const serverUrl = 'http://' + (host === '::1' ? '[::1]' : host) + ':' + address.port;
  let closing: Promise<void> | undefined;
  function close() {
    return (closing ??= (async () => {
      shutdown.abort();
      const stopped = new Promise<void>((yes, no) => http.close((e) => (e ? no(e) : yes())));
      for (const res of streams.keys()) res.end();
      for (const client of ws.clients) client.terminate();
      const wsClosed = new Promise<void>((yes) => ws.close(() => yes()));
      http.closeAllConnections();
      await Promise.allSettled([...pending]);
      await Promise.all([stopped, wsClosed]);
    })());
  }
  return { port: address.port, url: serverUrl, close };
}
