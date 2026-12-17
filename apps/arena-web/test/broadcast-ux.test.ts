// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { SEAT_IDS, sideOf, type HighlightMarker, type MatchReplayPackage, type ReplayEvent } from '@arena/protocol';
import { createDemoReplay } from '../src/data/demo-replay.js';
import { matchReport, serializeMatchReportJson } from '../src/hud/matchReport.js';
import { highlightDirectory } from '../src/hud/tacticalStats.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { CATALOG, clock, familyName } from '../src/data/catalog.js';
import { sidesForReplay, teamsForMapSides } from '../src/data/teams.js';
import { ArenaAudio } from '../src/stage/audio.js';
import { broadcastShortcut, MatchBroadcastView, shortcutSeekTick } from '../src/views/MatchBroadcastView.js';

const idleKeys = { ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, isComposing: false, defaultPrevented: false };
const position = { x: 1000, y: 1000 };
const kinds: HighlightMarker['kind'][] = [
  'first_blood', 'contract', 'solo_kill', 'multi_kill', 'teamfight', 'ace', 'dragon', 'baron', 'steal', 'tower',
];
const highlights: HighlightMarker[] = kinds.map((kind, i) => ({
  kind, startTick: i * 120, tick: i * 120, endTick: i * 120, position, focusSeats: ['R3', 'B1'],
}));
const curated = highlightDirectory(highlights).精选;

describe('broadcast shortcuts', () => {
  it.each([
    [' ', 'play'], ['ArrowLeft', 'rewind'], ['ArrowRight', 'forward'], ['[', 'previous'], [']', 'next'],
    ['1', 0.5], ['2', 1], ['3', 2], ['4', 4], ['c', 'code'], ['T', 'analysis'], ['H', 'directory'],
    ['Tab', 'dock'], ['O', 'dock'], ['u', 'hud'], ['F', 'fullscreen'],
    ['m', 'mute'], ['?', 'guide'], ['Escape', 'close'], ['5', undefined], ['/', undefined],
  ] as const)('maps %j to %s', (key, action) => {
    expect(broadcastShortcut({ ...idleKeys, key }, null, false)).toBe(action);
  });

  it.each(['input', 'textarea', 'select', '[contenteditable]'])('respects focus within %s', ancestor => {
    const focus = { closest: (selector: string) => selector.split(/,\s*/).includes(ancestor) ? focus : null } as Element;
    for (const key of [' ', 'ArrowRight', '1', 'M', '?', 'Escape', 'Tab', 'o', 'u', 'f'])
      expect(broadcastShortcut({ ...idleKeys, key }, focus, false)).toBeUndefined();
  });

  it.each(['button', 'a[href]', 'summary', '[role="button"]'])('preserves Space activation on %s', ancestor => {
    const focus = { closest: (selector: string) => selector.split(', ').includes(ancestor) ? focus : null } as Element;
    expect(broadcastShortcut({ ...idleKeys, key: ' ' }, focus, false)).toBeUndefined();
    expect(broadcastShortcut({ ...idleKeys, key: 'ArrowRight' }, focus, false)).toBe('forward');
  });

  it('leaves open dialogs, browser shortcuts, composition and already handled events alone', () => {
    for (const key of [' ', 'ArrowLeft', '?', 'Escape', 'Tab', 'o', 'u', 'f']) {
      expect(broadcastShortcut({ ...idleKeys, key }, null, true)).toBeUndefined();
      for (const flag of ['ctrlKey', 'altKey', 'metaKey', 'isComposing', 'defaultPrevented'])
        expect(broadcastShortcut({ ...idleKeys, key, [flag]: true }, null, false)).toBeUndefined();
    }
  });

  it('reserves Shift+Tab and panel Tab for focus navigation while O still toggles equipment', () => {
    expect(broadcastShortcut({ ...idleKeys, key: 'Tab', shiftKey: true }, null, false)).toBeUndefined();
    expect(broadcastShortcut({ ...idleKeys, key: 'Tab' }, null, false, true)).toBeUndefined();
    expect(broadcastShortcut({ ...idleKeys, key: 'O', shiftKey: true }, null, false, true)).toBe('dock');
  });

  it('scrubs by ten seconds and clamps at either end', () => {
    expect(shortcutSeekTick('rewind', 310, 1000, curated)).toBe(110);
    expect(shortcutSeekTick('forward', 310, 1000, curated)).toBe(510);
    expect(shortcutSeekTick('rewind', 40, 1000, curated)).toBe(0);
    expect(shortcutSeekTick('forward', 999, 1000, curated)).toBe(1000);
  });

  it('navigates strictly between curated peaks even with fractional ticks, ties or an empty directory', () => {
    const tied = [curated[0]!, ...curated];
    expect(shortcutSeekTick('next', 0, 1200, tied)).toBe(240);
    expect(shortcutSeekTick('previous', 240, 1200, tied)).toBe(0);
    expect(shortcutSeekTick('previous', 240.1, 1200, tied)).toBe(240);
    expect(shortcutSeekTick('next', 960, 1200, curated)).toBe(1080);
    expect(shortcutSeekTick('previous', 0, 1200, curated)).toBeUndefined();
    expect(shortcutSeekTick('next', 1080, 1200, curated)).toBeUndefined();
    expect(shortcutSeekTick('next', 50, 1200, [])).toBeUndefined();
  });
});

describe('post-match JSON', () => {
  const demo = createDemoReplay();
  const initial = demo.events.find(e => e.kind === 'hero_stats')!;
  const stats = SEAT_IDS.map((seatId, i) => ({
    ...initial, seatId, tick: 0, cs: i, jungleCs: i * 2, visionScore: i + 1, earned: 1000 + i,
    damageDealt: seatId === 'R3' ? 1000 : i + 1,
    inventory: [{ itemId: 'sheen' as const, cooldownTicks: 7 }, null, null, null, null, null],
  }));
  const kill = { kind: 'kill', tick: 10, position, streak: 1, assists: [] } as const;
  const objective = { kind: 'epic_objective', tick: 12, position, stolen: false } as const;
  const events: ReplayEvent[] = [...stats,
    { ...kill, killer: 'R3', victim: 'B1' }, { ...kill, killer: 'R1', victim: 'B2', assists: ['R3'] },
    { ...kill, killer: 'B1', victim: 'R3' },
    { kind: 'structure_destroyed', tick: 11, position, creditedSide: 'red', structureId: 'blue-top-outer' },
    { ...objective, monster: 'baron', creditedSide: 'red', slayer: 'R3' },
    { ...objective, monster: 'elemental_dragon', element: 'cloud', creditedSide: 'blue', slayer: 'B1' },
    { ...objective, monster: 'herald', creditedSide: 'blue', slayer: 'B2' },
    { ...objective, monster: 'elder_dragon', creditedSide: 'blue', slayer: 'B2' },
  ];
  const replay: MatchReplayPackage = {
    ...demo, header: { ...demo.header, durationTicks: 1261, seriesId: 'series-1', winner: 'red' }, events, highlights,
  };
  const report = matchReport(new ReplayIndex(replay));
  const json = serializeMatchReportJson(report, replay);
  const data = JSON.parse(json);

  it('writes deterministic, pretty-printed match metadata and box scores for both teams', () => {
    expect(serializeMatchReportJson(matchReport(new ReplayIndex(replay)), replay)).toBe(json);
    expect(json).toBe(JSON.stringify(data, null, 2) + '\n');
    expect(data).toMatchObject({
      matchId: replay.header.matchId, seriesId: 'series-1', winner: 'red', durationTicks: 1261,
      durationSeconds: 63.05, damageEstimated: false,
      score: {
        blue: { kills: 1, towers: 0, gold: 5010, dragons: 1, barons: 0, elders: 1, heralds: 1 },
        red: { kills: 2, towers: 1, gold: 5035, dragons: 0, barons: 1, elders: 0, heralds: 0 },
      },
    });
    expect(data.seats).toHaveLength(10);
    for (const [i, row] of report.rows.entries()) {
      const entry = replay.header.roster[row.id];
      expect(data.seats[i]).toEqual({
        seat: row.id, champion: entry.championId, family: entry.family, modelId: entry.modelId,
        kda: { kills: row.kda[0], deaths: row.kda[1], assists: row.kda[2] },
        cs: i, jungleCs: i * 2, visionScore: i + 1, earnedGold: 1000 + i, damageDealt: stats[i]!.damageDealt,
        damageSharePct: expect.any(Number), items: ['sheen', null, null, null, null, null],
      });
    }
  });

  it('uses the winning MVP and attributes damage shares within each team', () => {
    const mvp = replay.header.roster.R3;
    expect(data.mvp).toEqual({ seat: 'R3', champion: mvp.championId, family: mvp.family,
      kda: { kills: 1, deaths: 1, assists: 1 }, killParticipationPct: 100, damageDealt: 1000,
      earnedGold: 1007, objectives: 1 });
    for (const side of ['blue', 'red']) {
      const team = stats.map((s, i) => ({ ...s, share: Number(data.seats[i].damageSharePct) })).filter(s => sideOf(s.seatId) === side);
      const total = team.reduce((n, s) => n + s.damageDealt, 0);
      expect(team.reduce((n, s) => n + Math.round(s.share * 100), 0)).toBe(10000);
      for (const s of team) expect(Math.abs(s.share - 100 * s.damageDealt / total)).toBeLessThan(0.01);
    }
  });

  it('keeps the timestamp, exact peak and seat order for each curated kind, including towers', () => {
    expect(data.curatedHighlights).toEqual(highlights.filter(h => h.kind !== 'contract').map(h => ({
      timestamp: '00:' + String(h.tick / 20).padStart(2, '0'), tick: h.tick, kind: h.kind, focusSeats: ['R3', 'B1'],
    })));
  });

  it('keeps missing legacy telemetry explicit and produces zero shares for a team with no damage', () => {
    const legacy = { ...replay, header: { ...replay.header, seriesId: undefined }, highlights: [],
      events: stats.map(s => ({ ...s, damageDealt: 0, jungleCs: undefined, visionScore: undefined })) };
    const result = JSON.parse(serializeMatchReportJson(matchReport(new ReplayIndex(legacy)), legacy));
    expect(result.seriesId).toBeNull();
    expect(result.curatedHighlights).toEqual([]);
    for (const seat of result.seats) expect(seat).toMatchObject({ damageSharePct: 0, visionScore: null, jungleCs: null });
  });
});

it('shows victory first, opens the full report on request and restores victory after a rewind even without WebGL', async () => {
  const replay = createDemoReplay();
  const { winner, roster, durationTicks } = replay.header;
  const { score, mvp } = matchReport(new ReplayIndex(replay));
  const teams = teamsForMapSides(replay.header.seriesId, sidesForReplay(replay));
  history.replaceState(null, '', '?tick=' + (replay.header.durationTicks - 1));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => { throw Error('WebGL unavailable'); });
  const host = document.createElement('div'), root = createRoot(host);
  try {
    await act(() => root.render(createElement(MatchBroadcastView, {
      replay, catalog: CATALOG, sound: new ArenaAudio(), cinematic: false,
      past: { blue: 0, red: 0 }, watchGame: vi.fn(),
    })));
    await act(() => { vi.advanceTimersByTime(16); });
    expect(host.textContent).toContain('WebGL unavailable');
    expect(host.querySelector('.victory-ceremony, .report-sheet')).toBeNull();
    await act(() => { vi.advanceTimersByTime(160); });
    const victory = () => host.querySelector('.victory-ceremony');
    const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent.includes(label))!;
    expect(victory()?.querySelector('h2')?.textContent).toBe('VICTORY');
    expect(victory()?.textContent).toContain(teams[winner].name + ' · 胜利');
    expect(victory()?.querySelector('.victory-summary')?.textContent).toBe(
      `${score.kills.blue} : ${score.kills.red} · ${clock(durationTicks)} · 本局 MVP ${familyName(roster[mvp.id].family)} (${mvp.kda.join('/')})`);
    expect(host.querySelector('.report-sheet, .report-reopen')).toBeNull();
    await act(() => button('查看赛后战报').click());
    const sheet = host.querySelector('.report-sheet')!;
    expect(victory()).toBeNull();
    expect(sheet.querySelector('.report-feature')?.textContent).toContain('本局 MVP');
    expect(sheet.querySelectorAll('.report-row')).toHaveLength(10);
    expect(sheet.querySelector('.report-export')?.textContent).toContain('导出战报 JSON');
    await act(() => button('收起看战场').click());
    expect(host.querySelector('.report-sheet')).toBeNull();
    await act(() => button('展开赛后战报').click());
    expect(host.querySelector('.report-sheet')).toBeTruthy();

    const press = (key: string) => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true })); });
    await press('ArrowLeft');
    expect(host.querySelector('.victory-ceremony, .report-sheet, .report-reopen')).toBeNull();
    await press('ArrowRight');
    await act(() => { vi.advanceTimersByTime(160); });
    expect(victory()).toBeTruthy();
    await act(() => button('继续观看战场').click());
    expect(host.querySelector('.victory-ceremony, .report-sheet')).toBeNull();
    expect(host.querySelector('.report-reopen')?.textContent).toBe('展开赛后战报');
  } finally {
    await act(() => root.unmount());
    history.replaceState(null, '', '/');
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
