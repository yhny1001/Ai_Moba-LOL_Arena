import { describe, expect, it, vi } from 'vitest';
import { ECONOMY_SAMPLE_INTERVAL_TICKS, packMatchReplay } from '@arena/protocol';
import { ArenaClient, DEFAULT_SERVER, initialEndpoint } from '../src/services/arenaClient.js';
import { CATALOG } from '../src/data/catalog.js';
import { createDemoReplay } from '../src/data/demo-replay.js';
import { generations, snapshot } from '../src/data/scrim-campaign.js';
import { fullDraft, playbooks } from '../src/data/draft.js';

describe('dual source transport', () => {
  it('discovers loopback by default, respects a configured endpoint and supports explicit offline viewing', () => {
    const fetcher = vi.fn();
    new ArenaClient(DEFAULT_SERVER, fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    expect(initialEndpoint('', '?view=broadcast&tick=132')).toBe(DEFAULT_SERVER);
    expect(initialEndpoint(undefined, '?live=0')).toBeUndefined();
    expect(initialEndpoint(undefined, '?live=1')).toBe(DEFAULT_SERVER);
    expect(initialEndpoint('http://localhost:4000', '?live=1')).toBe('http://localhost:4000');
  });
  it('shares pending and parsed match stats by match ID and retries a failed manifest', async () => {
    const { header, events } = createDemoReplay();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockImplementation(async url => Response.json({ header: { ...header, matchId: new URL(String(url)).pathname.split('/').pop() }, events: events.filter(e => e.kind === 'kill') }));
    const client = new ArenaClient(DEFAULT_SERVER, fetcher);
    await expect(client.matchStats('game-1')).rejects.toThrow('503');
    const pending = client.matchStats('game-1');
    expect(client.matchStats('game-1')).toBe(pending);
    const stats = await pending;
    expect(stats.picks).toHaveLength(10);
    expect(await client.matchStats('game-2')).toMatchObject({ matchId: 'game-2' });
    expect(await client.matchStats('game-1')).toBe(stats);
    expect(fetcher).toHaveBeenCalledTimes(3);
    client.dispose();
  });
  it('reads the server catalog, versions, draft and unmodified binary replay payload', async () => {
    const replay = createDemoReplay(fullDraft(1)),
      small = {
        ...replay,
        header: { ...replay.header, matchId: 'match', durationTicks: 0 },
        events: [],
        highlights: [],
        economySamples: [replay.economySamples[0]!],
        frames: { ...replay.frames, chunks: [{ ...replay.frames.chunks.at(-1)!, startTick: 0 }] },
      };
    const { frameData, manifest } = packMatchReplay(small),
      series = {
        id: 'worlds-s1-grand-finals',
        games: [
          { gameNumber: 1, matchId: 'match', winner: 'blue', draft: fullDraft(1), playbooks },
          { gameNumber: 2, matchId: 'later-game', winner: 'red', draft: fullDraft(2), playbooks },
        ],
      };
    const campaign = { id: 'worlds-s1-codex-scrim', currentGeneration: 0, provider: 'stub', generations: [generations[0]] };
    const routes: Record<string, unknown> = {
      health: { ok: true },
      catalog: { champions: CATALOG, items: {} },
      campaigns: [campaign, { ...campaign, id: 'another-training' }],
      series: [{ id: series.id, score: { blue: 1, red: 1 }, hotfixEnabled: false },
        { id: 'another-final', score: { blue: 1, red: 3 }, campaignId: 'another-training', hotfixEnabled: false }],
      ['series/' + series.id]: series,
      'series/another-final': { ...series, id: 'another-final', score: { blue: 1, red: 3 } },
      ['campaigns/' + campaign.id]: campaign,
      'replays/match': manifest,
      'campaigns/another-training': { ...campaign, id: 'another-training' },
      'campaigns/training/generations/0/seats/B2': {
        ...snapshot(0, 'B2'),
        campaignId: 'training',
        generation: 0,
        seatId: 'B2',
      },
    };
    const requests: { path: string; body: unknown }[] = [];
    const fetcher: typeof fetch = async (url, init) => {
      const path = new URL(String(url)).pathname.slice(5);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ path, body });
      if (path.endsWith('/frames')) return new Response(new Uint8Array(frameData));
      return Response.json(
        init?.method === 'POST'
          ? path === 'series'
            ? series
            : path === 'campaigns'
              ? campaign
              : { status: 'running' }
          : routes[path],
      );
    };
    const client = new ArenaClient(DEFAULT_SERVER + '/api/', fetcher),
      data = await client.connect();
    expect(data.catalog).toHaveLength(64);
    expect(data.series?.id).toBe(series.id);
    expect(data.replay?.header.draft.gameNumber).toBe(1);
    expect(await client.replay('match')).toBe(data.replay);
    expect(requests.filter(r => r.path === 'replays/match/frames')).toHaveLength(1);
    expect(data.replay?.frames.chunks[0]?.data).toEqual(frameData);
    expect(data.campaign?.generations).toHaveLength(1);
    expect((await client.seat('training', 0, 'B2')).files).toEqual(snapshot(0, 'B2').files);
    const dated = { ...data, competitions: data.competitions.map((s, i) => ({ ...s, savedAt: i + 1 })) };
    expect((await client.select(dated, {})).series?.id).toBe('another-final');
    const unpaired = await client.select(data, { campaign: campaign.id }, data);
    expect(unpaired.campaign?.id).toBe(campaign.id);
    expect(unpaired.series).toBeUndefined();
    expect(unpaired.replay).toBeUndefined();
    const alternate = await client.select(data, { series: 'another-final' }, data);
    expect(alternate.series?.score).toEqual({ blue: 1, red: 3 });
    expect(alternate.campaign?.id).toBe('another-training');
    const explicit = await client.connect({ series: series.id, campaign: 'another-training' });
    expect(explicit.series?.id).toBe(series.id);
    expect(explicit.campaign?.id).toBe('another-training');
    expect(explicit.campaigns.map(c => c.id)).toEqual([campaign.id, 'another-training']);
    expect(explicit.competitions.map(s => s.id)).toEqual([series.id, 'another-final']);
    await client.bo5(campaign.id, 0, 'off');
    expect(requests.at(-1)?.body).toMatchObject({ interGameHotfix: false });
    await client.train();
    await client.bo5('training', 0);
    expect(requests).toContainEqual({ path: 'campaigns', body: { provider: 'stub' } });
    expect(requests).toContainEqual({ path: 'campaigns/' + campaign.id + '/run', body: { generations: 1 } });
    expect(requests).toContainEqual({
      path: 'series',
      body: { campaignId: 'training', generation: 0, fearlessDraft: true, provider: 'stub' },
    });
    client.dispose();
  });
  it('surfaces connection errors and closes active requests when switching back offline', async () => {
    const fail = new ArenaClient(DEFAULT_SERVER, async () => new Response(null, { status: 503 }));
    await expect(fail.connect()).rejects.toThrow('503');
    const client = new ArenaClient(
      DEFAULT_SERVER,
      (_u, options) =>
        new Promise<Response>((_, reject) =>
          options?.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
        ),
    );
    const pending = client.connect();
    client.dispose();
    await expect(pending).rejects.toThrow('aborted');
  });
});

it.each(['ranges', 'ignored', 'rejected'] as const)('loads chunk-indexed frames through a proxy (%s)', async mode => {
  const replay = createDemoReplay(fullDraft(1)), chunk = replay.frames.chunks[0]!;
  const windowSize = 2 * 1024 * 1024, chunksPerWindow = Math.floor(windowSize / chunk.data.length);
  const count = mode === 'ranges' ? chunksPerWindow * 4 + 1 : 6;
  const durationTicks = count * chunk.tickCount - 1;
  const { manifest, frameData } = packMatchReplay({ ...replay, events: [], highlights: [],
    economySamples: Array.from({ length: Math.floor(durationTicks / ECONOMY_SAMPLE_INTERVAL_TICKS) + 1 },
      (_, i) => ({ ...replay.economySamples[0]!, tick: i * ECONOMY_SAMPLE_INTERVAL_TICKS })),
    header: { ...replay.header, durationTicks },
    frames: { ...replay.frames, chunks: Array.from({ length: count }, (_, i) => ({ ...chunk, startTick: i * chunk.tickCount })) } });
  const ranges: (string | null)[] = [];
  let active = 0, peak = 0;
  const client = new ArenaClient(DEFAULT_SERVER, async (url, options) => {
    if (!String(url).endsWith('/frames')) return Response.json(manifest);
    const range = new Headers(options?.headers).get('range');
    ranges.push(range);
    if (mode === 'rejected' && range) return new Response(null, { status: 416 });
    if (!range || mode === 'ignored') return new Response(new Uint8Array(frameData));
    const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(range)!;
    const start = Number(a), end = Number(b);
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 1));
    active--;
    return new Response(frameData.slice(start, end + 1), { status: 206,
      headers: { 'Content-Range': 'bytes ' + start + '-' + end + '/' + frameData.length } });
  });
  const result = await client.replay(manifest.header.matchId);
  const expected = [];
  for (let offset = 0; offset < frameData.length; offset += chunksPerWindow * chunk.data.length)
    expected.push('bytes=' + offset + '-' + (Math.min(frameData.length, offset + chunksPerWindow * chunk.data.length) - 1));
  expect(ranges).toEqual(mode === 'rejected' ? [expected[0], null] : expected);
  if (mode === 'ranges') expect(peak).toBe(4);
  expect(Buffer.from(packMatchReplay(result).frameData).equals(frameData)).toBe(true);
  client.dispose();
});

it('waits for async BO5 completion before reading hotfix diffs and the opening replay', async () => {
  const draft = fullDraft(1), replay = createDemoReplay(draft);
  const { manifest, frameData } = packMatchReplay({ ...replay, events: [], highlights: [],
    header: { ...replay.header, durationTicks: 0 }, economySamples: replay.economySamples.slice(0, 1),
    frames: { ...replay.frames, chunks: [{ ...replay.frames.chunks.at(-1)!, startTick: 0 }] } });
  const diff = { path: 'index.js', kind: 'modify', unifiedDiff: '@@ -1 +1 @@\n-old\n+new' };
  const fix = { version: 'hf1-abc', summary: '更新中路反制。', expression: 'think',
    changedFiles: [diff], files: { 'index.js': 'new' } };
  const close = vi.fn();
  class Events extends EventTarget {
    constructor(url: string) {
      super();
      expect(url).toBe(DEFAULT_SERVER + '/api/series/cup/events');
      queueMicrotask(() => this.dispatchEvent(new Event('series_completed')));
    }
    close = close;
  }
  vi.stubGlobal('EventSource', Events);
  try {
    const client = new ArenaClient(DEFAULT_SERVER, async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (init?.method === 'POST') {
        expect(JSON.parse(String(init.body))).toMatchObject({ async: true, interGameHotfix: 'loser' });
        return Response.json({ seriesId: 'cup', status: 'running' }, { status: 202 });
      }
      if (path === '/api/series/cup') return Response.json({ id: 'cup', games: [
        { gameNumber: 1, matchId: manifest.header.matchId, winner: 'blue', draft },
        { gameNumber: 2, matchId: 'cup-game-2', winner: 'red', draft: fullDraft(2), hotfixes: { R3: fix } },
      ] });
      return path.endsWith('/frames') ? new Response(new Uint8Array(frameData)) : Response.json(manifest);
    });
    const result = await client.bo5('camp', 1, 'loser');
    expect(result.series.games[0]?.hotfixes).toBeUndefined();
    expect(result.series.games[1]?.hotfixes?.R3).toMatchObject(fix);
    expect(close).toHaveBeenCalledOnce();
    client.dispose();
  } finally { vi.unstubAllGlobals(); }
});
