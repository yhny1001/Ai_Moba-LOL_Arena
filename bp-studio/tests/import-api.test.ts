import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { importData, listBuiltInSeries, loadSeries } from '../server/import-series';
import { StudioStore } from '../server/store';
import { createApp } from '../server/app';
import { change } from '../src/core/actions';
import { freshSession, teamBook, teamSchema } from '../src/core/session';
import { frameAt, settleOrder } from '../src/core/timeline';
import { lanes } from '../src/core/catalog';

describe('coach names', () => {
  it.each([
    ['', ''],
    ['  \t ', ''],
    [' cOaCh : COACH： AABB  ', 'AABB'],
    ['Coach： coach :  ', ''],
    [' coach： 周屿  ', '周屿'],
    ['GPT-5.4', 'GPT-5.4'],
    ['Coachman', 'Coachman'],
  ])('normalizes %j to %j', (input, expected) => {
    expect(teamSchema.shape.coach.parse(input)).toBe(expected);
  });
  it('accepts up to 60 trimmed characters', () => {
    expect(teamSchema.shape.coach.parse(' ' + 'A'.repeat(60) + ' ')).toBe('A'.repeat(60));
    expect(teamSchema.shape.coach.safeParse('A'.repeat(61)).success).toBe(false);
  });
});

describe('tournament import', () => {
  it('carries series coaches with their squads and applies per-map game overrides, including blank', async () => {
    const file = new URL('../../data/showcase/series/worlds-s16-v3-2bo5-bo5-01/series.json', import.meta.url);
    const data = JSON.parse(await readFile(file, 'utf8'));
    const names = (n: number) => {
      const { blue, red } = importData(data, null, n).teams;
      return [blue.coach, red.coach];
    };
    expect(names(4)).toEqual(['LIANG', 'DARIO']);
    data.teams = { blue: { ...teamBook.AML }, red: { ...teamBook.CNL, coach: 'CNL DEFAULT' } };
    delete data.teams.blue.coach;
    expect(names(1)).toEqual(['DARIO', 'CNL DEFAULT']);
    data.coaches = { blue: 'AML SERIES' };
    expect(names(4)).toEqual(['CNL DEFAULT', 'AML SERIES']);
    data.coaches.red = 'CNL SERIES';
    expect(names(1)).toEqual(['AML SERIES', 'CNL SERIES']);
    expect(names(4)).toEqual(['CNL SERIES', 'AML SERIES']);
    const game = data.games.find((g: { gameNumber: number }) => g.gameNumber === 4);
    game.coaches = { red: 'Coach： 周屿' };
    expect(names(4)).toEqual(['CNL SERIES', '周屿']);
    game.coaches.blue = '';
    expect(names(4)).toEqual(['', '周屿']);
    expect(names(1)).toEqual(['AML SERIES', 'CNL SERIES']);
  });
  it('reconstructs swapped map sides, pregame scores, recorded actions and training-seat stats', async () => {
    const s = await loadSeries({ seriesPath: 'bo5-01', gameNumber: 4 });
    expect([s.teams.blue.name, s.teams.red.name, s.teams.blue.score, s.teams.red.score]).toEqual([
      'CNL',
      'AML',
      1,
      2,
    ]);
    expect(s.teams.blue.players).toEqual(['GLM', 'QWEN', 'DEEPSEEK', 'KIMI', 'SEED']);
    expect(s.championStats.vel_koz).toEqual({ games: 1, wins: 1, bans: 1 });
    expect(s.playerStats['GLM:shen']?.wins).toBe(1);
    expect(s.steps.filter((v) => v.action === 'ban').map((v) => v.champion)).toEqual([
      'lee_sin',
      'lux',
      'thresh',
      'yasuo',
      'zed',
      'darius',
      'pyke',
      'orianna',
      'cassiopeia',
      'vayne',
    ]);
    expect(s.source?.recordedBans).toHaveLength(10);
    expect(() => change(s, { type: 'lock', champion: 'lee_sin' }, 500)).toThrow('SERIES BAN');
    expect(frameAt(s, 4000).bans.blue[0]?.champion).toBe('lee_sin');
    expect(lanes.map((l) => s.seriesBans[l].length)).toEqual([6, 6, 6, 6, 6]);
    expect(s.seriesBans.SUP).toEqual(['thresh', 'pyke', 'soraka', 'zac', 'janna', 'lux']);
    expect(s.assignments.red[2]).toEqual({ champion: 'syndra', spells: ['flash', 'cleanse'] });
    expect(settleOrder(s, 'blue')).toEqual([0, 1, 4, 2, 3]);
    expect(frameAt(s, 100000).picks.red.map((c) => c.champion)).toEqual([
      'gwen',
      'wukong',
      'syndra',
      'smolder',
      'rakan',
    ]);
  });
  it.each(['bo5-01', 'bo5-02'])('loads all five archived games of %s', async (preset) => {
    for (let i = 1; i <= 5; i++) {
      const s = await loadSeries({ seriesPath: preset, gameNumber: i });
      expect(s.steps).toHaveLength(20);
      expect(s.teams.blue.name).toBe(i % 2 ? 'AML' : 'CNL');
      expect(Object.values(s.seriesBans).flat()).toHaveLength((i - 1) * 10);
      expect(s.teams.blue.score + s.teams.red.score).toBe(i - 1);
      expect(new Set(frameAt(s, 100000).picks.blue.map((v) => v.champion)).size).toBe(5);
    }
  });
  it('discovers and loads built-in BO1 showcase matches with clean single-game state', async () => {
    const items = await listBuiltInSeries();
    expect(items.some((x) => x.id === 'bo1-r1' && x.bestOf === 1 && x.games.length === 1)).toBe(true);
    const s = await loadSeries({ seriesPath: 'bo1-r1', gameNumber: 1 });
    expect(s.bestOf).toBe(1);
    expect(s.gameNumber).toBe(1);
    expect([s.teams.blue.score, s.teams.red.score]).toEqual([0, 0]);
    expect(Object.values(s.seriesBans).flat()).toHaveLength(0);
    expect(s.steps).toHaveLength(20);
  });
});
describe('JSON API and explicit AI edits', () => {
  const store = new StudioStore();
  let content = JSON.stringify({
    patch: { stageBackdrop: { mode: 'chroma', chroma: '#0000FF' }, teams: { blue: { coach: 'TEST' } } },
  });
  const spy = vi.fn(
    async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 }),
  );
  const server = createApp(store, () => {}, spy, {}).listen(0, '127.0.0.1');
  let address = '';
  beforeAll(async () => {
    if (!server.listening) await once(server, 'listening');
    address = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  async function req(url: string, method = 'GET', body?: unknown) {
    const resp = await fetch(address + url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: resp.status, body: await resp.json() };
  }
  it('validates deep updates atomically and round-trips the full session', async () => {
    expect((await req('/api/health')).body.ok).toBe(true);
    const original = (await req('/api/session')).body;
    expect(
      (await req('/api/session', 'PATCH', { teams: { blue: { score: 2 } } })).body.session.teams.red,
    ).toEqual(original.session.teams.red);
    expect((await req('/api/session', 'PATCH', { gameNumber: 99 })).status).toBe(400);
    // Switching from BO5 Game 4 down to BO1 automatically clamps gameNumber=1, scores=0, and clears seriesBans
    await req('/api/import-series', 'POST', { seriesPath: 'bo5-01', gameNumber: 4 });
    const bo1Patched = await req('/api/session', 'PATCH', { bestOf: 1 });
    expect(bo1Patched.status).toBe(200);
    expect(bo1Patched.body.session.bestOf).toBe(1);
    expect(bo1Patched.body.session.gameNumber).toBe(1);
    expect([bo1Patched.body.session.teams.blue.score, bo1Patched.body.session.teams.red.score]).toEqual([0, 0]);
    expect(Object.values(bo1Patched.body.session.seriesBans).flat()).toHaveLength(0);
    expect(bo1Patched.body.session.source).toBeNull();
    await req('/api/session', 'PUT', original.session);
    const seriesList = await req('/api/series-list');
    expect(seriesList.status).toBe(200);
    expect(seriesList.body.items.some((x: { id: string }) => x.id === 'bo1-r1')).toBe(true);
    expect((await req('/api/session', 'PATCH', { randomInput: true })).status).toBe(400);
    expect((await req('/api/session', 'PUT', original)).body.session).toEqual(original.session);
    expect(spy).not.toHaveBeenCalled();
  });
  it('patches and clears a coach during the draft while preserving the timeline, rosters and picks', async () => {
    await req('/api/import-series', 'POST', { seriesPath: 'bo5-01', gameNumber: 4 });
    const before = (await req('/api/action', 'POST', { type: 'seek-step', step: 12 })).body;
    for (const [input, expected] of [
      ['AABB', 'AABB'],
      ['COACH: AABB', 'AABB'],
      ['   ', ''],
    ]) {
      const updated = await req('/api/session', 'PATCH', { teams: { blue: { coach: input } } });
      expect(updated.status).toBe(200);
      const session = structuredClone(before.session);
      session.teams.blue.coach = expected;
      expect(updated.body.session).toEqual(session);
      expect(updated.body.frame.cursor).toBe(before.frame.cursor);
    }
  });
  it('accepts imports, action endpoints, legal empty bans and undo / redo', async () => {
    const imp = await req('/api/import-series', 'POST', { seriesPath: 'bo5-02', gameNumber: 2 });
    expect(imp.status).toBe(200);
    expect(imp.body.timeline.locks.length).toBe(20);
    const switchGame = await req('/api/import-series', 'POST', { gameNumber: 3 });
    expect(switchGame.body.session.gameNumber).toBe(3);
    expect(switchGame.body.session.teams.blue.name).toBe('AML');
    expect((await req('/api/action', 'POST', { type: 'seek-step', step: 22 })).body.frame.phase).toBe(
      'final',
    );
    await req('/api/session', 'PUT', freshSession());
    await req('/api/action', 'POST', { type: 'start' });
    await req('/api/action', 'POST', { type: 'empty-ban' });
    expect((await req('/api/action', 'POST', { type: 'undo' })).body.frame.cursor).toBe(0);
    expect((await req('/api/action', 'POST', { type: 'redo' })).body.frame.cursor).toBe(1);
    expect((await req('/api/action', 'POST', { type: 'skip-pick' })).status).toBe(400);
  });
  it('fails clearly without credentials, invokes a mock only on explicit POST, rejects bad model patches', async () => {
    const missing = await req('/api/ai/edit', 'POST', { instruction: '使用蓝幕' });
    expect(missing.status).toBe(400);
    expect(missing.body.error).toContain('OPENAI_API_KEY');
    expect(spy).not.toHaveBeenCalled();
    const body = {
      instruction: '切换蓝幕',
      apiKey: 'test-request-only-token',
      baseUrl: 'https://mock.invalid/v1',
      model: 'mock',
    };
    const response = await req('/api/ai/edit', 'POST', body);
    expect(response.status).toBe(200);
    expect(response.body.session.stageBackdrop.chroma).toBe('#0000FF');
    expect(response.body.session.teams.blue.coach).toBe('TEST');
    expect(JSON.stringify(response.body)).not.toContain(body.apiKey);
    expect(spy).toHaveBeenCalledTimes(1);
    const before = store.get();
    content = JSON.stringify({ patch: { stageBackdrop: { dimOpacity: 4 } } });
    expect((await req('/api/ai/edit', 'POST', body)).status).toBe(400);
    expect(store.revision).toBe(before.revision);
    content = JSON.stringify({ patch: { desk: { started: true } } });
    expect((await req('/api/ai/edit', 'POST', body)).status).toBe(400);
  });
});
