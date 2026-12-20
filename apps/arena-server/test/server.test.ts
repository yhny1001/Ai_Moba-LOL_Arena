import { once } from 'node:events';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOL_CATALOG } from '@arena/hero-catalog';
import { WebSocket } from 'ws';
import { expect, it, vi } from 'vitest';
import {
  ChampionCatalogSchema,
  ItemCatalogSchema,
  MatchReplayPackageSchema,
  ReplayManifestSchema,
  ScrimGenerationRecordSchema,
  readReplaySnapshot,
  unpackMatchReplay,
} from '@arena/protocol';
import type { CampaignEvent, ScrimCampaignEngine, SeriesRecord } from '@arena/scrim-runner';
import { DeterministicMockRiftSimulator, workspaceVersion } from '@arena/scrim-runner';
import type { MatchSimulationRequest } from '@arena/protocol';
import { modelOptionsFromEnv } from '../src/model-config.js';
import { startArenaServer } from '../src/index.js';

async function progress(response: Response): Promise<CampaignEvent[]> {
  const reader = response.body!.getReader(),
    decoder = new TextDecoder(),
    events: CampaignEvent[] = [];
  let pending = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) throw new Error('SSE closed before campaign_completed');
      pending += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = pending.indexOf('\n\n')) >= 0) {
        const lines = pending.slice(0, end).split('\n');
        pending = pending.slice(end + 2);
        const data = lines.find((s) => s.startsWith('data: '));
        if (!data) continue;
        const event = JSON.parse(data.slice(6)) as CampaignEvent;
        expect(lines).toContain('event: ' + event.type);
        events.push(event);
        if (event.type === 'campaign_completed') return events;
      }
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}
it('serves archived series code by training seat, normalizing checkouts and excluding unreleased games', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'arena-archive-'));
  const root = join(dataDir, 'series', 'cup');
  const server = await startArenaServer({ dataDir, port: 0, allowLiveApi: false });
  const url = server.url + '/api/series/cup';
  const get = (g: number, id = 'B2') => fetch(url + '/games/' + g + '/seats/' + id);
  try {
    const games = [];
    for (let i = 1; i <= 3; i++) {
      const dir = join(root, 'workspaces', 'game-' + i, 'B2');
      const code = 'module.exports = ' + i + ';\n';
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'index.js'), code.replace('\n', '\r\n'));
      const version = workspaceVersion({ 'index.js': code }, 'v7');
      games.push({ gameNumber: i, winner: 'red', telemetry: { generation: 7, seats: {
        [i === 1 ? 'B2' : 'R2']: { trainingSeat: 'B2', version },
      } } });
    }
    const notes = join(root, 'intermissions', 'after-game-1');
    await mkdir(notes, { recursive: true });
    await writeFile(join(notes, 'code-evolution-summary.json'), JSON.stringify({
      seats: [{ seatId: 'B2', summary: 'Changed route', expression: 'think' }],
    }));
    await writeFile(join(root, 'series.json'), JSON.stringify({ id: 'cup', games: games.slice(0, 2) }));
    expect((await (await fetch(url)).json()).games[1]).toMatchObject({ archivedWorkspace: true });
    const baseline = await (await get(1)).json();
    expect(baseline).toMatchObject({ previousVersion: null, changedFiles: [] });
    const current = await (await get(2)).json();
    expect(current).toMatchObject({ previousVersion: baseline.version, summary: 'Changed route',
      files: { 'index.js': 'module.exports = 2;\n' }, changedFiles: [{ path: 'index.js', kind: 'modify' }] });
    expect(current.changedFiles[0].unifiedDiff).toContain('-module.exports = 1;\n+module.exports = 2;');
    expect((await get(3)).status).toBe(404);
    expect((await get(0)).status).toBe(400);
    expect((await get(1, 'B9')).status).toBe(400);
  } finally {
    await server.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

it('serves a complete local training and BO5 workflow over HTTP, SSE, WS and ranged replay frames', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-http-')),
    fake = vi.fn<typeof fetch>();
  const server = await startArenaServer({ dataDir: dir, port: 0, externalApi: { fetch: fake } });
  const api = server.url + '/api',
    get = (path: string) => fetch(api + path);
  const post = (path: string, body: unknown) =>
    fetch(api + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let ws: WebSocket | undefined;
  try {
    expect(server.port).toBeGreaterThan(0);
    const health = await fetch(api + '/health', { headers: { Origin: 'http://localhost:5173' } });
    expect(health.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(await health.json()).toMatchObject({ ok: true, status: 'ok', service: '@arena/server', catalogSize: 64 });
    expect((await fetch(api + '/health', { headers: { Origin: 'http://localhost.example.org' } })).status).toBe(403);
    const catalog = (await (await get('/catalog')).json()) as { champions: unknown; items: unknown };
    expect(ChampionCatalogSchema.parse(catalog.champions)).toHaveLength(64);
    expect(ItemCatalogSchema.safeParse(catalog.items).success).toBe(true);
    const current = await (await fetch(api + '/catalog', { headers: { Accept: 'application/vnd.arena.catalog.s16+json' } })).json() as
      { champions: typeof LOL_CATALOG; roster: unknown[]; tournamentChampions: unknown };
    expect(current.champions).toEqual(JSON.parse(JSON.stringify(LOL_CATALOG)));
    expect(current.roster).toHaveLength(166);
    expect(current.champions.find(h => h.slug === 'pyke')?.kit.Q.name).toBe('透骨尖钉');
    expect(ChampionCatalogSchema.parse(current.tournamentChampions)).toHaveLength(64);
    expect(await (await get('/campaigns')).json()).toEqual([]);
    expect((await post('/campaigns', { provider: 'external_api', allowLiveApi: true })).status).toBe(403);
    expect(fake).not.toHaveBeenCalled();
    expect((await post('/campaigns', { id: '../escape' })).status).toBe(400);
    const created = await post('/campaigns', { id: 'spring', maxTicks: 7, gamesPerGeneration: 2 });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ id: 'spring', currentGeneration: 0, provider: 'stub' });
    expect((await post('/campaigns', { id: 'spring' })).status).toBe(409);
    ws = new WebSocket(server.url.replace('http:', 'ws:') + '/ws', { origin: 'http://127.0.0.1:5173' });
    await once(ws, 'open');
    const websocketEvents: CampaignEvent[] = [];
    const finished = new Promise<void>((resolve) =>
      ws!.on('message', (data) => {
        const event = JSON.parse(data.toString()) as CampaignEvent;
        websocketEvents.push(event);
        if (event.type === 'campaign_completed') resolve();
      }),
    );
    const sse = await fetch(api + '/campaigns/spring/events', { signal: AbortSignal.timeout(25000) });
    expect(sse.headers.get('content-type')).toContain('text/event-stream');
    const collected = progress(sse);
    expect((await post('/campaigns/spring/run', { generations: 2 })).status).toBe(202);
    expect((await post('/campaigns/spring/run', { generations: 1 })).status).toBe(409);
    const [events] = await Promise.all([collected, finished]);
    expect(websocketEvents).toEqual(events);
    expect(events.map((e) => e.type)).toEqual([
      'match_completed',
      'match_completed',
      'generation_completed',
      'match_completed',
      'match_completed',
      'generation_completed',
      'campaign_completed',
    ]);
    expect(events.map((e) => e.generation)).toEqual([0, 0, 1, 1, 1, 2, 2]);
    const detail = (await (await get('/campaigns/spring')).json()) as { generations: unknown };
    expect(detail).toMatchObject({ id: 'spring', currentGeneration: 2 });
    const history = ScrimGenerationRecordSchema.array().parse(detail.generations);
    expect(history).toHaveLength(3);
    expect(history.map((record) => record.generation)).toEqual([0, 1, 2]);
    expect(await (await get('/campaigns')).json()).toMatchObject([{ id: 'spring', currentGeneration: 2 }]);
    const snap = (await (await get('/campaigns/spring/generations/2/seats/B1')).json()) as Awaited<
      ReturnType<ScrimCampaignEngine['seatSnapshot']>
    >;
    expect(snap.files['index.js']).toContain('createAgent');
    expect(snap.changedFiles.some((f: { unifiedDiff: string }) => f.unifiedDiff.includes('@@'))).toBe(true);
    expect((await get('/campaigns/spring/generations/999/seats/B1')).status).toBe(404);
    expect(await (await get('/campaigns?studio=1')).json()).toEqual([expect.objectContaining({
      id: 'spring', currentGeneration: 2, savedAt: expect.any(Number),
    })]);
    expect(await (await get('/series')).json()).toEqual([]);
    const trainingId = history[0]!.representativeReplayId!;
    expect(trainingId).toBe('spring-g0-m1');
    const training = ReplayManifestSchema.parse(await (await get('/replays/' + trainingId)).json());
    expect(training.header.matchId).toBe(trainingId);
    expect((await fetch(api + '/replays/' + trainingId + '/frames', { headers: { Range: 'bytes=0-3' } })).status).toBe(206);
    expect((await get('/replays/spring-g0-m2')).status).toBe(404);
    const response = await post('/series', {
      id: 'cup',
      campaignId: 'spring',
      generation: 2,
      maxTicks: 205,
      fearlessDraft: true,
    });
    expect(response.status).toBe(201);
    const series = (await response.json()) as SeriesRecord;
    expect(series.score[series.winner]).toBe(3);
    expect(series.games.length).toBeGreaterThanOrEqual(3);
    expect(await (await get('/series/cup')).json()).toEqual(series);
    expect(await (await get('/series')).json()).toEqual([series]);
    const replay = '/replays/' + series.games[0]!.matchId;
    const manifest = ReplayManifestSchema.parse(await (await get(replay)).json());
    expect(manifest.header.roster.B1.workspaceVersion).toBe(snap.version);
    const all = await fetch(api + replay, { headers: { Accept: 'application/octet-stream' } });
    expect(all.headers.get('content-type')).toBe('application/octet-stream');
    const bytes = new Uint8Array(await all.arrayBuffer());
    expect(new Uint8Array(await (await get(replay + '?format=frames')).arrayBuffer())).toEqual(bytes);
    const buffer = new Uint8Array(bytes.length);
    for (const c of manifest.frames.chunks) {
      const end = c.byteOffset + c.byteLength - 1;
      const fragment = await fetch(api + replay + '/frames', {
        headers: { Range: 'bytes=' + c.byteOffset + '-' + end },
      });
      expect(fragment.status).toBe(206);
      expect(fragment.headers.get('content-range')).toBe('bytes ' + c.byteOffset + '-' + end + '/' + bytes.length);
      buffer.set(new Uint8Array(await fragment.arrayBuffer()), c.byteOffset);
    }
    const suffix = await fetch(api + replay + '/frames', { headers: { Range: 'bytes=-5' } });
    expect(new Uint8Array(await suffix.arrayBuffer())).toEqual(bytes.slice(-5));
    expect((await fetch(api + replay + '/frames', { headers: { Range: 'bytes=' + bytes.length + '-' } })).status).toBe(
      416,
    );
    expect(buffer).toEqual(bytes);
    const unpacked = unpackMatchReplay(manifest, buffer);
    expect(MatchReplayPackageSchema.safeParse(unpacked).success).toBe(true);
    expect(readReplaySnapshot(unpacked.frames.chunks, 205).size).toBeGreaterThanOrEqual(10);
    const saved = join(dir, 'campaigns', 'spring', 'generations');
    await rename(join(saved, '0'), join(saved, '.archived'));
    const partial = await (await get('/campaigns/spring')).json();
    expect(partial.generations.map((r: { generation: number }) => r.generation)).toEqual([1, 2]);
    const stillOpen = await get('/campaigns/spring/events');
    const wsClose = once(ws, 'close');
    await server.close();
    await wsClose;
    expect(await stillOpen.text()).toContain('connected');
    await expect(fetch(api + '/health')).rejects.toThrow();
    expect(fake).not.toHaveBeenCalled();
  } finally {
    ws?.terminate();
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 60000);

it('keeps valid studio rows when an adjacent archive or generation record is damaged', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-studio-'));
  const server = await startArenaServer({ dataDir: dir, port: 0 });
  try {
    for (const id of ['cup', 'broken']) {
      const folder = join(dir, 'series', id);
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, 'series.json'), id === 'broken' ? '{' : JSON.stringify({ id, score: { blue: 3, red: 1 }, games: [] }));
      const res = await fetch(server.url + '/api/campaigns', { method: 'POST', body: JSON.stringify({ id, maxTicks: 1 }) });
      expect(res.status).toBe(201);
    }
    await rm(join(dir, 'campaigns', 'broken', 'generations', '0', 'record.json'));
    for (const resource of ['series', 'campaigns']) {
      const res = await fetch(server.url + '/api/' + resource + '?studio=1');
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual([expect.objectContaining({ id: 'cup', savedAt: expect.any(Number) })]);
    }
  } finally { await server.close(); await rm(dir, { recursive: true, force: true }); }
});

it('accepts omitted or zero time limits over HTTP and can keep squads on fixed sides', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-options-'));
  const mock = new DeterministicMockRiftSimulator();
  const limits: (number | undefined)[] = [];
  const server = await startArenaServer({ dataDir: dir, port: 0, simulator: {
    runMatch(r: MatchSimulationRequest) {
      limits.push(r.maxTicks);
      return mock.runMatch({ ...r, maxTicks: 1 });
    },
  } });
  const post = (path: string, body: unknown) => fetch(server.url + '/api/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  try {
    for (const maxTicks of [undefined, 0]) {
      const campaign = await post('campaigns', { gamesPerGeneration: 1, maxTicks });
      expect(campaign.status).toBe(201);
      expect(await campaign.json()).toMatchObject({ maxTicks: 0 });
      const fixed = maxTicks === 0;
      const response = await post('series', { maxTicks, ...(fixed && { alternateSides: false }) });
      expect(response.status).toBe(201);
      const record = (await response.json()) as SeriesRecord;
      expect(record.games[1]!.sides.blue).toBe(fixed ? 'blue' : 'red');
      for (const game of record.games) {
        if (fixed) {
          expect(game.winningSquad).toBe(game.winner);
          expect(game.telemetry.seats.R1.trainingSeat).toBe('R1');
        }
      }
    }
    expect(limits.length).toBeGreaterThanOrEqual(6);
    expect(limits.every(limit => limit === undefined)).toBe(true);
    expect((await post('series', { alternateSides: 'false' })).status).toBe(400);
  } finally {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it('accepts async series, streams each interval and publishes the terminal event after the archive', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-async-'));
  const server = await startArenaServer({ dataDir: dir, port: 0 });
  const ws = new WebSocket(server.url.replace('http:', 'ws:') + '/ws');
  const messages: { type: string; gameNumber?: number; seriesId: string }[] = [];
  try {
    await once(ws, 'open');
    ws.on('message', data => messages.push(JSON.parse(data.toString())));
    const post = () => fetch(server.url + '/api/series', { method: 'POST',
      body: JSON.stringify({ id: 'async-cup', async: true, interGameHotfix: true, maxTicks: 2 }) });
    const result = await post();
    expect(result.status).toBe(202);
    expect(await result.json()).toMatchObject({ seriesId: 'async-cup' });
    const directory = await (await fetch(server.url + '/api/series?studio=1')).json();
    expect(directory).toContainEqual(expect.objectContaining({ id: 'async-cup', status: 'running',
      hotfixEnabled: true, score: { blue: 0, red: 0 } }));
    expect((await post()).status).toBe(409);
    const events = await fetch(server.url + '/api/series/async-cup/events', { signal: AbortSignal.timeout(30000) });
    const reader = events.body!.getReader();
    const decoder = new TextDecoder();
    let body = '';
    while (!body.includes('event: series_completed') && !body.includes('event: series_failed')) {
      const { value, done } = await reader.read();
      if (done) break;
      body += decoder.decode(value, { stream: true });
    }
    await reader.cancel();
    expect(body).toContain('event: series_completed');
    const record = await (await fetch(server.url + '/api/series/async-cup')).json() as SeriesRecord;
    expect(await (await fetch(server.url + '/api/series?studio=1')).json()).toEqual([expect.objectContaining({ id: record.id, hotfixEnabled: true, score: record.score })]);
    const sse = body.split('\n').filter(line => line.startsWith('data: ')).map(line => JSON.parse(line.slice(6)));
    expect(sse).toEqual(messages);
    expect(messages.map(m => m.type)).toEqual(record.games.flatMap((_, i) => ['series_game_completed',
      i === record.games.length - 1 ? 'series_completed' : 'series_hotfix_completed']));
    expect(messages.every(m => m.seriesId === record.id)).toBe(true);
    expect(Object.keys(record.games[1]!.hotfixes!)).toHaveLength(5);
    expect((await post()).status).toBe(409);
  } finally {
    ws.terminate();
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 45000);

it('loads file and inline team/slot bindings and keeps live authorization in the environment', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-models-'));
  const team = { model: 'one', apiKeyEnv: 'ARENA_BLUE_KEY', baseUrl: 'https://example.invalid/v1' };
  const config = { teams: { blue: team, red: { ...team, model: 'two', protocol: 'anthropic_messages' } },
    bindings: { B1: { ...team, model: 'solo', headers: { 'X-Route': 'top' } } }, maxRequests: 55, allowLiveApi: true };
  try {
    const file = join(dir, 'models.json');
    await writeFile(file, JSON.stringify(config));
    const fromFile = await modelOptionsFromEnv({ ARENA_MODELS_CONFIG: file });
    const inline = await modelOptionsFromEnv({ ARENA_MODELS_CONFIG: JSON.stringify(config), ARENA_ALLOW_LIVE_API: '1' });
    expect(fromFile).toMatchObject({ allowLiveApi: false });
    expect(inline).toEqual({ ...fromFile, allowLiveApi: true });
    const bindings = inline.externalApi!.bindings!;
    expect(Object.keys(bindings)).toHaveLength(12);
    expect(bindings.B2).toEqual(bindings.blue);
    expect(bindings.R5).toEqual(bindings.red);
    expect(bindings.B1).toMatchObject({ model: 'solo', headers: { 'X-Route': 'top' } });
    await expect(modelOptionsFromEnv({ ARENA_MODELS_CONFIG: '{"bindings":{}}' })).rejects.toThrow('all ten seats');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
