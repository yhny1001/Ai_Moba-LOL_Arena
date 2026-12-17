// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  encodeReplayChunk, RIFT_MAP_SPEC, SEAT_IDS, type DragonElement, type MatchReplayPackage, type ReplayEvent, type ReplayFrameChange, type ReplayFrameState, type SeatId, type Side,
  type VideoExportJob,
} from '@arena/protocol';
import { ArenaApp } from '../src/ArenaApp.js';
import { bySeat, CATALOG, familyName } from '../src/data/catalog.js';
import { createDemoReplay } from '../src/data/demo-replay.js';
import { generations } from '../src/data/scrim-campaign.js';
import { Scoreboard, ScreenLabelSolver } from '../src/hud/BroadcastHud.js';
import { resolveAutoBoard } from '../src/hud/BottomScoreboard.js';
import { Minimap, resolveMinimapMonsters } from '../src/hud/Minimap.js';
import { ExportVideoModal } from '../src/hud/ExportVideoModal.js';
import { computeTeamfightRecaps, TeamfightRecap } from '../src/hud/TeamfightRecap.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { ArenaClient } from '../src/services/arenaClient.js';
import { ArenaAudio } from '../src/stage/audio.js';
import { MatchBroadcastView } from '../src/views/MatchBroadcastView.js';

const demo = createDemoReplay();
const baseStats = demo.events.find(e => e.kind === 'hero_stats')!;
const champions = bySeat(id => CATALOG.find(c => c.slug === demo.header.roster[id].championId)!);
const position = { x: 3200, y: 3800 }, dragon = RIFT_MAP_SPEC.pits.dragon, baron = RIFT_MAP_SPEC.pits.baron;
const tor = RIFT_MAP_SPEC.structures.find(s => s.side === 'blue' && s.kind === 'turret')!;
const state = (extra: Partial<ReplayFrameState> = {}): ReplayFrameState =>
  ({ ...position, hp: 900, mana: 250, shield: 0, headingDeg: 0, pose: 'idle', ...extra });
type Kill = Extract<ReplayEvent, { kind: 'kill' }>;
const kill = (tick: number, killer: SeatId | null, victim: SeatId, extra: Partial<Kill> = {}): Kill =>
  ({ kind: 'kill', tick, killer, victim, position, assists: [], streak: 1, ...extra });
const cast = (tick: number, seatId: SeatId, slot: Extract<ReplayEvent, { kind: 'cast' }>['slot'],
  extra: Partial<Extract<ReplayEvent, { kind: 'cast' }>> = {}): ReplayEvent => ({ kind: 'cast', tick, seatId, slot, position, ...extra });
const sample = (tick: number, seatId: SeatId, extra: Partial<typeof baseStats> = {}): typeof baseStats => ({
  ...baseStats, tick, seatId, level: 9, gold: 1175, cs: 173, damageDealt: 0,
  skills: { Q: { rank: 3, cooldownTicks: 0 }, W: { rank: 2, cooldownTicks: 0 },
    E: { rank: 2, cooldownTicks: 0 }, R: { rank: 1, cooldownTicks: 0 } },
  summonerCooldownTicks: [0, 0], inventory: [{ itemId: 'dagger', cooldownTicks: 0 }, null, null, null, null, null], ...extra,
});
function fixture(events: ReplayEvent[]): MatchReplayPackage {
  return { ...demo, header: { ...demo.header, durationTicks: 1000, draft: { ...demo.header.draft,
    assignments: { ...demo.header.draft.assignments, B1: { ...demo.header.draft.assignments.B1, summonerSpells: ['flash','teleport'] } } } },
    entities: [...SEAT_IDS.map(seatId => ({ kind: 'hero' as const, id: seatId, seatId })), { kind: 'structure', id: tor.id }],
    frames: { ...demo.frames, chunks: [encodeReplayChunk(0, [[...SEAT_IDS.map((_, entity) => ({
      kind: 'spawn' as const, entity, state: state(),
    })), { kind: 'spawn', entity: 10, state: state(tor.position) }]])] },
    events: [...events].sort((a,b) => a.tick - b.tick), economySamples: [], highlights: [] };
}

let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  history.replaceState(null, '', '/');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const render = (element: ReactElement) => act(() => root.render(element));
const click = (el: Element) => act(() => (el as HTMLElement).click());
const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === label)!;
async function key(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  await act(() => { window.dispatchEvent(event); });
  return event;
}

const events: ReplayEvent[] = [
  ...SEAT_IDS.map(id => sample(0, id)), kill(10, 'B1', 'R1'), kill(52, 'B1', 'R2'), kill(95, 'B1', 'R3', { bountyGold: 300 }),
  { kind: 'intent', tick: 95, seatId: 'B3', position, intentTag: '控线 · 等待尾刀' },
  { kind: 'comms', tick: 98, position, message: { from: 'B1', tick: 98, proposalId: 'p', operation: {
    kind: 'PROPOSE', intent: 'GANK', rallyPos: position, etaTicks: 12, invitedSeats: ['B3'],
  } } },
  { kind: 'comms', tick: 99, position, message: { from: 'B3', tick: 99, proposalId: 'p',
    operation: { kind: 'ACK', proposalId: 'p', readyInTicks: 0 } } },
  cast(98, 'B1', 'R'), cast(99, 'B1', 'Q'), cast(96, 'B1', 'SUMMONER_2', { targetPos: dragon.center }),
  kill(180, null, 'B1'),
];
async function broadcast(tick = 100, catalog = CATALOG) {
  history.replaceState(null, '', '?tick=' + tick);
  const replay = fixture(events);
  await render(createElement(MatchBroadcastView, {
    replay, catalog, sound: new ArenaAudio(), cinematic: false, past: { blue: 0, red: 0 }, watchGame: vi.fn(),
  }));
}

it('seeks both a highlight dot and directory row to the engage, clamping the opening at zero', async () => {
  const mark = { kind: 'first_blood', position, focusSeats: ['B1'], startTick: 0, endTick: 180 } as const;
  const replay = { ...fixture(events), highlights: [{...mark,tick:130}, {...mark,kind:'ace' as const,tick:170}] };
  await render(createElement(MatchBroadcastView, { replay, catalog: CATALOG, sound: new ArenaAudio(), cinematic: true,
    past: { blue: 0, red: 0 }, watchGame: vi.fn() }));
  const slider = host.querySelector('[role="slider"]')!;
  await click(slider.querySelector('button')!);
  expect(slider.getAttribute('aria-valuenow')).toBe('85');
  await click(button('高光目录'));
  await click(host.querySelector('.highlight-directory button[aria-label*="团灭"]')!);
  expect(slider.getAttribute('aria-valuenow')).toBe('125');
  expect(host.querySelector('.highlight-directory')).toBeNull();
  await render(createElement(MatchBroadcastView, { replay: { ...replay, highlights: [{...mark,tick:20}] },
    catalog: CATALOG, sound: new ArenaAudio(), cinematic: true, past: { blue: 0, red: 0 }, watchGame: vi.fn() }));
  await click(slider.querySelector('button')!);
  expect(slider.getAttribute('aria-valuenow')).toBe('0');
});

describe('broadcast scoreboard', () => {
  type Objective = Extract<ReplayEvent, { kind: 'epic_objective' }>;
  const claim = (tick: number, creditedSide: Side, element: DragonElement): Objective => ({
    kind: 'epic_objective', monster: 'elemental_dragon', tick, position: dragon.center,
    creditedSide, element, slayer: creditedSide === 'blue' ? 'B2' : 'R2', stolen: false,
  });
  const show = (index: ReplayIndex, t: number, score = index.score(t)) => render(createElement(Scoreboard, { index, t, score }));
  const expectTimer = (timer: 'dragon' | 'epic', icon: string, label: string) => {
    const node = host.querySelector('.score-tail .objective.' + timer + '-timer');
    expect(node?.textContent).toBe(label);
    expect(node?.querySelector('img')?.getAttribute('src')).toBe('/assets/icons/' + icon + '.png');
  };

  it('fills four slots in claim order, including repeated elements, and rewinds the soul award', async () => {
    const index = new ReplayIndex({ ...demo, events: [
      claim(6200, 'blue', 'infernal'), claim(12300, 'red', 'mountain'), claim(18400, 'blue', 'cloud'),
      claim(24500, 'blue', 'cloud'), claim(30600, 'blue', 'cloud'),
    ] });
    await show(index, 24500);
    const blue = host.querySelector('.souls.blue')!, red = host.querySelector('.souls.red')!;
    expect([...blue.querySelectorAll('.soul-slot.earned img')].map(img => img.getAttribute('src'))).toEqual([
      '/assets/icons/dragon_infernal.png', '/assets/icons/dragon_cloud.png', '/assets/icons/dragon_cloud.png',
    ]);
    expect(blue.children).toHaveLength(4);
    expect(blue.lastElementChild?.matches('.soul-slot.empty[aria-hidden="true"]:empty')).toBe(true);
    expect(red.querySelectorAll('.earned')).toHaveLength(1);
    expect(red.querySelectorAll('.empty')).toHaveLength(3);
    expect(host.querySelector('.soul-complete')).toBeNull();

    await show(index, 30600);
    expect(blue.matches('.soul-complete')).toBe(true);
    expect(blue.querySelectorAll('.earned')).toHaveLength(4);
    expect(red.matches('.soul-complete')).toBe(false);
    expectTimer('dragon', 'dragon_cloud', '龙魂');
    expect(host.querySelector('.dragon-timer.blue')).toBeTruthy();

    await show(index, 6199);
    expect(host.querySelectorAll('.soul-slot.empty')).toHaveLength(8);
    expect(host.querySelector('.soul-complete')).toBeNull();
  });

  it.each([['hextech', '海克斯科技'], ['chemtech', '炼金科技']] as const)('renders the %s claim and soul', async (element, name) => {
    const index = new ReplayIndex({ ...demo, events: [{ ...claim(24000, 'red', element), soulElement: element }] });
    await show(index, 24000);
    expectTimer('dragon', 'dragon_' + element, '龙魂');
    expect(host.querySelector('.dragon-timer')?.getAttribute('title')).toContain(name + '龙魂');
    expect(host.querySelector('.souls.red .earned img')?.getAttribute('src')).toBe('/assets/icons/dragon_' + element + '.png');
    expect(index.boons.filter(boon => boon.kind === 'soul')).toHaveLength(5);
  });

  it('seeks recorded selections and renders an unclaimed tech dragon on both HUD views', async () => {
    const index = new ReplayIndex({ ...demo, events: [claim(6300, 'blue', 'hextech')], entities: [
      ...demo.entities, { kind: 'monster', id: 'tech-pit', campId: 'dragon', monsterKind: 'elemental_dragon',
        elementHistory: [{ tick: 0, element: 'hextech' }, { tick: 6300, element: 'chemtech' }] },
    ] });
    const pit = index.ids.get('tech-pit')!;
    for (const [tick, element] of [[12300, 'chemtech'], [6299, 'hextech'], [6300, 'chemtech']] as const) {
      await show(index, tick);
      expect(host.querySelector('.dragon-timer img')?.getAttribute('src')).toBe('/assets/icons/dragon_' + element + '.png');
      const states: (ReplayFrameState | undefined)[] = [];
      states[pit] = state();
      expect(resolveMinimapMonsters(index, states, tick).find(m => m.id === 'tech-pit')?.element).toBe(element);
    }
  });

  it('only uses an already recorded rift transformation in a legacy replay', () => {
    const index = new ReplayIndex({ ...demo, events: [{ ...claim(6400, 'blue', 'chemtech'), element: undefined, riftElement: 'hextech' }] });
    expect(index.dragonElementAt(6400)).toBe('hextech');
    expect(index.dragonElementAt(6399)).toBeUndefined();
  });

  it('honors an explicit soul element even with a partial dragon history', async () => {
    const index = new ReplayIndex({ ...demo, events: [{ ...claim(24000, 'red', 'ocean'), soulElement: 'cloud' }] });
    await show(index, 23999);
    expectTimer('dragon', 'dragon_ocean', '存活');
    await show(index, 24000);
    expect(host.querySelectorAll('.souls.red.soul-complete .earned')).toHaveLength(1);
    expect(host.querySelector('.dragon-timer.red')).toBeTruthy();
    expectTimer('dragon', 'dragon_cloud', '龙魂');
  });

  it('shows both scheduled spawns and switches each timer to live at its own spawn tick', async () => {
    const index = new ReplayIndex(demo);
    await show(index, 0);
    expectTimer('dragon', 'dragon_infernal', '05:00');
    expectTimer('epic', 'obj_herald', '08:00');
    await show(index, 480 * 20);
    expectTimer('dragon', 'dragon_mountain', '03:42');
    expectTimer('epic', 'obj_herald', '存活');
    await show(index, 705 * 20);
    expectTimer('dragon', 'dragon_mountain', '存活');
    expectTimer('epic', 'obj_baron', '08:15');
    await show(index, 1740 * 20);
    expectTimer('dragon', 'dragon_infernal', '已结算');
    expectTimer('epic', 'obj_elder', '存活');
  });

  it('uses five-minute dragon spawns and recorded epic claims on replays without a schedule', async () => {
    const index = new ReplayIndex({ ...demo, events: [
      { ...claim(6400, 'red', 'mountain'), riftElement: 'ocean' },
      { kind: 'epic_objective', tick: 10000, monster: 'herald', position: baron.center,
        creditedSide: 'blue', slayer: 'B2', stolen: false },
    ] });
    await show(index, 0);
    expectTimer('dragon', 'dragon_mountain', '05:00');
    expectTimer('epic', 'obj_herald', '08:20');
    await show(index, 6000);
    expectTimer('dragon', 'dragon_mountain', '存活');
    await show(index, 6400);
    expectTimer('dragon', 'dragon_ocean', '05:00');
    await show(index, 12400);
    expectTimer('dragon', 'dragon_ocean', '存活');
    expectTimer('epic', 'obj_baron', '已结算');
  });

  it.each([
    [1000, 'blue', 'ASTRA +1.0k', '◀'], [-1000, 'red', 'EMBER +1.0k', '▶'], [0, 'even', 'ASTRA +0', ''],
  ] as const)('keeps the team and gold lead together at a difference of %i', async (lead, side, text, arrow) => {
    const index = new ReplayIndex(demo);
    await show(index, 0, { ...index.score(0), gold: { blue: 4000 + lead, red: 4000 } });
    const value = host.querySelector('.score-lead.' + side)!;
    expect(value.textContent).toBe(lead > 0 ? arrow + text : text + arrow);
    expect(value.querySelector('.lead-dir[aria-hidden="true"]')?.textContent ?? '').toBe(arrow);
  });
});

describe('replay edition corner', () => {
  const checkCorner = (heading: string, detail: string) => {
    const corner = host.querySelector('.broadcast-edition')!;
    expect(corner.querySelector('.edition-heading b')?.textContent).toBe(heading);
    expect(corner.querySelector('.edition-heading span')?.textContent).toBe(detail);
    expect(corner.querySelector('.series-score, .win-tag')).toBeNull();
    expect(corner.outerHTML).not.toMatch(/worlds-s|\bS\s*[123]\b|胜|总比分|\d+\s*[:：]\s*\d+/i);
    return corner;
  };
  const props = { catalog: CATALOG, sound: new ArenaAudio(), cinematic: false, past: { blue: 0, red: 0 } };

  it.each(['worlds-s1-grand-finals', 'worlds-s2-grand-finals'])('switches games without disclosing the result of %s', async seriesId => {
    const base = fixture([]), watchGame = vi.fn();
    const games = ([1, 2, 3] as const).map(gameNumber => ({ gameNumber, draft: { ...base.header.draft, gameNumber },
      matchId: `${seriesId}-game-${gameNumber}`, winner: gameNumber === 2 ? 'red' as const : 'blue' as const }));
    const replay = { ...base, header: { ...base.header, seriesId, draft: games[0]!.draft, matchId: games[0]!.matchId } };
    await render(createElement(MatchBroadcastView, { ...props, replay, games, watchGame }));
    const corner = checkCorner('决赛回放', 'GAME 01 / BO5'), picker = corner.querySelector('button.edition-picker')!;
    expect(picker.getAttribute('aria-expanded')).toBe('false');
    expect(corner.querySelector('.replay-games')).toBeNull();
    expect(host.textContent).not.toMatch(/Game [123]\b/);
    await click(picker);
    expect(picker.getAttribute('aria-expanded')).toBe('true');
    const buttons = [...checkCorner('决赛回放', 'GAME 01 / BO5').querySelectorAll('.replay-games[role="menu"] button')];
    expect(buttons.map(b => b.textContent)).toEqual(['Game 1', 'Game 2', 'Game 3']);
    expect(buttons.map(b => b.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    await click(buttons[1]!);
    expect(watchGame).toHaveBeenCalledExactlyOnceWith(games[1]!.matchId);
    expect(corner.querySelector('.replay-games')).toBeNull();
    await click(picker);
    await key('Escape');
    expect(corner.querySelector('.replay-games')).toBeNull();
    expect(document.activeElement).toBe(picker);
    await click(picker);
    await click(host.querySelector('canvas')!);
    expect(corner.querySelector('.replay-games')).toBeNull();
  });

  it('shows the game number on an exhibition replay without a series switcher', async () => {
    const replay = fixture([]);
    await render(createElement(MatchBroadcastView, { ...props, replay, watchGame: vi.fn() }));
    expect(checkCorner('决赛回放', `GAME 0${replay.header.draft.gameNumber} / BO5`).querySelector('.replay-games, .edition-picker, .edition-caret')).toBeNull();
  });

  it('shows just the generation on a scrim replay and keeps season IDs out of tooltips', async () => {
    const id = 'worlds-s3-10model-scrim', base = fixture([]), matchId = id + '-g90-m1';
    const replay = { ...base, header: { ...base.header, seriesId: id, matchId } };
    const campaign = { id, currentGeneration: 90, provider: 'stub' as const,
      generations: [{ ...generations[1]!, generation: 90, campaignId: id, representativeReplayId: matchId }] };
    await render(createElement(MatchBroadcastView, { ...props, replay, campaign, watchGame: vi.fn() }));
    expect(checkCorner('训练赛回放', 'Gen 90').querySelector('.replay-games, .edition-picker, .edition-caret')).toBeNull();
  });
});

describe('video export dialog', () => {
  it('opens from the transport, suppresses hotkeys, and explains offline availability', async () => {
    await broadcast();
    await click(button('导出视频'));
    expect(host.querySelector('[role="dialog"][aria-modal="true"]')?.textContent).toContain('pnpm dev');
    expect(button('开始导出').disabled).toBe(true);
    await key('u');
    expect(host.querySelector('[data-hud-hidden]')).toBeNull();
    await key('Escape');
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    await click(button('导出视频'));
    await click(host.querySelector('[aria-label="关闭导出窗口"]')!);
    await click(button('导出视频'));
    await click(host.querySelector('dialog')!);
    expect(host.querySelector('dialog')).toBeNull();
    await key('u');
    expect(host.querySelector('.export-toggle')).toBeNull();
  });

  it('selects broadcast defaults and follows start, progress, cancellation and download', async () => {
    const client = new ArenaClient('http://localhost:4310'), replay = fixture([]);
    const job: VideoExportJob = { id: 'first', replayId: replay.header.matchId, status: 'running', stage: 'preparing',
      renderedFrames: 0, totalFrames: 120, effectiveFps: 0, percent: 0, etaSeconds: null };
    const start = vi.spyOn(client, 'startExport').mockResolvedValueOnce(job).mockResolvedValueOnce({ ...job, id: 'second' });
    const poll = vi.spyOn(client, 'getExport').mockResolvedValueOnce({ ...job, stage: 'rendering', renderedFrames: 60,
      effectiveFps: 25, percent: 50, etaSeconds: 2.4 }).mockResolvedValueOnce({ ...job, id: 'second', stage: 'completed',
      status: 'completed', renderedFrames: 120, percent: 100, etaSeconds: 0, outputPath: '/tmp/clip.mp4' });
    const cancel = vi.spyOn(client, 'cancelExport').mockResolvedValue({ ...job, stage: 'cancelled', status: 'cancelled' });
    const close = vi.fn();
    await render(createElement(ExportVideoModal, { replay, client, seriesId: 'finals', campaignId: 'camp', onClose: close }));
    const labels = () => Array.from(host.querySelectorAll('input:checked'), i => i.parentElement!.textContent);
    const option = (name: string) => Array.from(host.querySelectorAll('label')).find(l => l.textContent === name)!.querySelector('input')!;
    expect(labels()).toEqual(['完整比赛', '1080p (1920×1080)', '60 fps', '1× 原速', '完整转播 HUD', '自动切换', '完整四层声景']);
    await click(button('开始导出'));
    expect(start).toHaveBeenCalledWith({ replayId: replay.header.matchId, mode: 'full', resolution: '1080p',
      fps: 60, speed: 1, hud: 'full', board: 'auto', audio: true, webUrl: window.location.origin,
      seriesId: 'finals', campaignId: 'camp', camera: undefined });
    await key('Escape');
    expect(close).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(450); });
    expect(poll).toHaveBeenCalledWith('first', expect.any(AbortSignal));
    expect(host.querySelector('progress')?.value).toBe(50);
    expect(host.querySelector('.export-progress')?.textContent).toContain('60 / 120 帧 · 25.0 fps');
    await click(button('取消导出'));
    expect(cancel).toHaveBeenCalledExactlyOnceWith('first');
    expect(host.querySelector('.export-progress')?.textContent).toContain('已取消导出');
    for (const name of ['精选高光集锦', '2× 速览', '纯净无 HUD', '静音', '30 fps', '720p (1280×720)']) await click(option(name));
    expect(host.querySelector('.export-estimate')?.textContent).toBe('1 个片段 · 预计时长 0:08');
    expect(host.textContent).not.toContain('底部装备栏');
    await click(button('开始导出'));
    expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'highlights', fps: 30, speed: 2,
      hud: 'clean', resolution: '720p', audio: false }));
    await act(async () => { await vi.advanceTimersByTimeAsync(450); });
    const download = host.querySelector<HTMLAnchorElement>('a[download]')!;
    expect(download.textContent).toBe('下载 MP4');
    expect(download.href).toBe('http://localhost:4310/api/exports/second/download');
    expect(host.textContent).toContain('/tmp/clip.mp4');
  });
});

describe('export replay source', () => {
  it.each(['series', 'campaign'] as const)('loads the exact replay and its %s badge without opening a live subscription', async kind => {
    const base = fixture([]), id = 'capture-game-2', seriesId = 'capture-finals', campaignId = 'capture-scrim';
    const replay = { ...base, header: { ...base.header, matchId: id, seriesId, draft: { ...base.header.draft, gameNumber: 2 } } };
    const api = ArenaClient.prototype;
    const replayRequest = vi.spyOn(api, 'replay').mockResolvedValue(replay);
    const seriesRequest = vi.spyOn(api, 'series').mockResolvedValue({ id: seriesId, games: [
      { gameNumber: 1, matchId: 'capture-game-1', draft: base.header.draft, winner: 'blue' },
      { gameNumber: 2, matchId: id, draft: replay.header.draft, winner: 'red', sides: { blue: 'red', red: 'blue' } },
    ] });
    const campaignRequest = vi.spyOn(api, 'campaign').mockResolvedValue({ id: campaignId, currentGeneration: 90, provider: 'stub',
      generations: [{ ...generations[1]!, generation: 90, campaignId, representativeReplayId: id }] });
    vi.spyOn(api, 'catalog').mockResolvedValue(CATALOG);
    const discover = vi.spyOn(api, 'discover'), watch = vi.spyOn(api, 'watch');
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => { throw Error('Headless test canvas'); });
    try {
      history.replaceState(null, '', '?export=1&replay=' + id + (kind === 'series' ? '&seriesId=' + seriesId : '&campaignId=' + campaignId));
      await render(createElement(ArenaApp));
      expect(replayRequest).toHaveBeenCalledExactlyOnceWith(id);
      expect(discover).not.toHaveBeenCalled();
      expect(watch).not.toHaveBeenCalled();
      expect(host.querySelector('.replay-games, .edition-picker, .edition-caret, .export-toggle')).toBeNull();
      expect(host.querySelector('.arena-client[data-export="true"] .broadcast[data-export="true"]')?.getAttribute('data-match-id')).toBe(id);
      if (kind === 'series') {
        expect(seriesRequest).toHaveBeenCalledExactlyOnceWith(seriesId);
        expect(campaignRequest).not.toHaveBeenCalled();
        expect(host.querySelector('.edition-heading')?.textContent).toContain('GAME 02 / BO5');
        expect(host.querySelector('.score-team.red small i')?.textContent).toBe('◆◇◇');
        expect(host.querySelector('.score-team.blue small i')?.textContent).toBe('◇◇◇');
      } else {
        expect(campaignRequest).toHaveBeenCalledExactlyOnceWith(campaignId);
        expect(seriesRequest).not.toHaveBeenCalled();
        expect(host.querySelector('.edition-heading')?.textContent).toBe('训练赛回放Gen 90');
        expect(host.querySelector('.score-team small i')).toBeNull();
      }
    } finally { vi.restoreAllMocks(); }
  });

  it('reports a missing requested replay and keeps the bridge unpublished', async () => {
    vi.spyOn(ArenaClient.prototype, 'replay').mockRejectedValue(Error('replay missing'));
    vi.spyOn(ArenaClient.prototype, 'catalog').mockResolvedValue(CATALOG);
    try {
      history.replaceState(null, '', '?export=1&replay=missing');
      await render(createElement(ArenaApp));
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('replay missing');
      expect(host.querySelector('[data-match-id]')).toBeNull();
      expect(window.__ARENA_EXPORT__).toBeUndefined();
    } finally { vi.restoreAllMocks(); }
  });
});

describe('live broadcast equipment desk', () => {
  const longReplay = (events: ReplayEvent[]) => {
    const replay = fixture(events);
    return { ...replay, header: { ...replay.header, durationTicks: 6000 } };
  };
  const baron = (tick: number, slayer: SeatId = 'R2'): ReplayEvent => ({ kind: 'epic_objective', monster: 'baron',
    position, tick, slayer, creditedSide: slayer.startsWith('R') ? 'red' : 'blue', stolen: false });

  it('holds all ten seats through the opening, fights, every kill review and the finale', () => {
    const index = new ReplayIndex(longReplay([kill(1950, 'B1', 'R1'), kill(2200, 'B2', 'R2'),
      kill(2450, 'R3', 'B3', { assists: ['R4'] }), kill(2700, 'B1', 'R3', { bountyGold: 300 }),
      kill(2750, 'B1', 'R2'), kill(3100, null, 'B2'), cast(3710, 'R3', 'AA', { targetId: 'B3' }),
      cast(3735, 'B3', 'R', { targetPos: position })]));
    const at = (t: number) => resolveAutoBoard(index, t, 'B5');
    const equipment = { view: 'equipment', seat: 'B5' };
    for (const death of index.kills) {
      for (let age = -30; age < 100; age++) expect(at(death.tick + age)).toEqual(equipment);
      expect(at(death.tick + 99.99)).toEqual(equipment);
    }
    for (const t of [0, 1799.9, 3710, 3739, 3764.9, 5880, 6000]) expect(at(t)).toEqual(equipment);
    for (let t = 1800; t < 5880; t++) expect(at(t).reason).not.toBe('epic');
  });

  it('reserves exactly five calm seconds for the slayer after a rare headline and drops a disrupted recap', () => {
    const index = new ReplayIndex(longReplay([baron(3000), baron(3900), kill(3950, 'B4', 'R3'),
      { kind: 'epic_objective', tick: 4800, monster: 'herald', slayer: 'B2', creditedSide: 'blue', stolen: false, position }]));
    const at = (t: number) => resolveAutoBoard(index, t, 'B5');
    for (const t of [3000, 3099.9, 3200, 4000, 4049.9]) expect(at(t).view).toBe('equipment');
    for (const t of [3100, 3140, 3199.9]) expect(at(t)).toEqual({ view: 'detail', seat: 'R2', reason: 'epic' });
    for (const t of [4050, 4099, 4100, 4900, 4999]) expect(at(t).reason).not.toBe('epic');
  });

  it('keeps the overview during a Baron attempt and allows calm farming and wards during a build spotlight', () => {
    const replay = longReplay([cast(1820, 'B3', 'AA', { targetId: 'pit-baron' }),
      cast(1860, 'R2', 'WARD', { targetPos: position }), cast(1870, 'B3', 'AA', { targetId: 'jungle-gromp' })]);
    const index = new ReplayIndex({ ...replay, entities: [...replay.entities,
      { kind: 'monster', id: 'pit-baron', monsterKind: 'baron', campId: 'baron' },
      { kind: 'monster', id: 'jungle-gromp', monsterKind: 'gromp', campId: 'gromp' }] });
    for (const t of [1800, 1820, 1839.9]) expect(resolveAutoBoard(index, t, 'B2').view).toBe('equipment');
    for (const t of [1840, 1860, 1870]) expect(resolveAutoBoard(index, t, 'B2').reason).toBe('spike');
  });

  it.each([
    { monster: 'herald', stolen: true },
    { monster: 'elder_dragon', stolen: false },
    { monster: 'elemental_dragon', stolen: false, element: 'ocean', soulElement: 'ocean' },
  ] as const)('waits for a calm recap of $monster (stolen=$stolen)', objective => {
    const index = new ReplayIndex(longReplay([{ kind: 'epic_objective', tick: 3000, slayer: 'R2',
      creditedSide: 'red', position, ...objective }]));
    expect(resolveAutoBoard(index, 3099.9, 'B5').view).toBe('equipment');
    expect(resolveAutoBoard(index, 3100, 'B5')).toEqual({ view: 'detail', seat: 'R2', reason: 'epic' });
    expect(resolveAutoBoard(index, 3200, 'B5').view).toBe('equipment');
  });

  it.each([3, 4, 5])('waits for the last death of a %i-kill chain before featuring its MVP', count => {
    const victims: SeatId[] = ['R1', 'R2', 'R3', 'R4', 'R5'];
    const events = victims.slice(0, count).map((victim, i) => kill(3100 - (count - 1 - i) * 20, 'B1', victim));
    const index = new ReplayIndex(longReplay(events));
    expect(resolveAutoBoard(index, 3199.99, 'B3').view).toBe('equipment');
    for (const t of [3200, 3299.99]) expect(resolveAutoBoard(index, t, 'B3')).toEqual({ view: 'detail', seat: 'B1', reason: 'epic' });
    expect(resolveAutoBoard(index, 3300, 'B3').view).toBe('equipment');
  });

  it('rotates calm carries and features fresh core purchases without changing cards mid-shot', () => {
    const major = { itemId: 'infinity_edge', cooldownTicks: 0 } as const;
    const samples = [sample(0, 'B3', { earned: 9000 }), sample(0, 'R4', { earned: 8900 })];
    const calm = new ReplayIndex(longReplay(samples));
    expect([1800, 2760, 3720].map(t => resolveAutoBoard(calm, t, 'B1').seat)).toEqual(['B3', 'R4', 'B3']);
    const index = new ReplayIndex(longReplay([...samples, sample(2220, 'B4', { inventory: [major] }), sample(2500, 'R2'),
      sample(2640, 'B4', { inventory: [null, major] }), sample(3000, 'B4', { inventory: [major] }),
      sample(3210, 'B4', { inventory: [major, major] }),
      sample(3250, 'R1', { inventory: [major] }), sample(3800, 'B4', { inventory: [] }),
      sample(4110, 'B4', { inventory: [major] })]));
    const at = (t: number) => resolveAutoBoard(index, t, 'B2');
    for (const t of [1799.9, 1910, 2219.9, 2330, 2500, 2640, 2759.9, 3000, 3320]) expect(at(t).view).toBe('equipment');
    for (const [t, seat] of [[1800, 'B3'], [2220, 'B4'], [2329.9, 'B4'], [2760, 'R4'], [3210, 'B4'],
      [3250, 'B4'], [3319.9, 'B4'], [3420, 'R1'], [4110, 'B4'], [2220, 'B4']] as const)
      expect(at(t)).toEqual({ view: 'detail', seat, reason: 'spike' });
  });

  it.each([[2050, undefined], [3150, 'R2']] as const)('keeps manual choices and restores the automatic board at tick %i', async (tick, seat) => {
    history.replaceState(null, '', '?tick=' + tick);
    await render(createElement(MatchBroadcastView, { replay: longReplay([kill(2000, 'R4', 'B3'), baron(3000)]), catalog: CATALOG,
      sound: new ArenaAudio(), cinematic: false, past: { blue: 0, red: 0 }, watchGame: vi.fn() }));
    const detail = () => host.querySelector('.hero-detail')?.getAttribute('data-seat');
    expect(button('自动').getAttribute('aria-pressed')).toBe('true');
    expect(detail()).toBe(seat);
    expect(host.querySelector('.dock-auto-tag')?.textContent).toContain(seat ? '关键回顾' : '十人装备');
    await click(button('十人装备'));
    expect(host.querySelectorAll('.board-seat')).toHaveLength(10);
    await click(host.querySelector('.board-seat[data-seat="B1"]')!);
    await key('ArrowRight');
    expect(detail()).toBe('B1');
    await key('ArrowLeft');
    await click(button('自动'));
    expect(detail()).toBe(seat);
    await key('u'); await key('Tab');
    expect(button('十人装备').getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelectorAll('.board-seat')).toHaveLength(10);
  });

  it('toggles equipment with Tab and O and keeps native Tab navigation in every panel', async () => {
    await broadcast();
    const collapse = host.querySelector<HTMLButtonElement>('.dock-collapse')!;
    const content = host.querySelector<HTMLElement>('.dock-content')!;
    expect(collapse.title).toBe('收起装备面板 (Tab / O)');
    expect((await key('Tab', { shiftKey: true })).defaultPrevented).toBe(false);
    for (const shortcut of ['Tab', 'O']) {
      expect((await key(shortcut)).defaultPrevented).toBe(true);
      expect(content.hidden).toBe(true);
      expect(collapse.title).toBe('展开装备面板 (Tab / O)');
      await key(shortcut);
      expect(content.hidden).toBe(false);
    }
    for (const shortcut of ['c', 't', 'h', '?']) {
      await key(shortcut);
      expect((await key('Tab')).defaultPrevented).toBe(false);
      expect(content.hidden).toBe(false);
    }
    await key('o');
    expect(content.hidden).toBe(true);
    const guide = host.querySelector('.shortcut-guide')!;
    const rows = [...guide.querySelectorAll('dl > div')].map(row =>
      [row.querySelector('dt')!.textContent, ...[...row.querySelectorAll('kbd')].map(kbd => kbd.textContent)]);
    expect(rows).toEqual(expect.arrayContaining([['装备面板', 'Tab', 'O'], ['纯净观赛', 'U'], ['全屏观看', 'F']]));
    for (const label of ['纯净观赛', '全屏观看', '快捷键指南'])
      expect(host.querySelector(`.transport-main button[aria-label="${label}"]`)).toBeTruthy();
  });

  it('restores cinema with U, Escape or the pill and preserves the camera and dock choices', async () => {
    await broadcast();
    const main = host.querySelector('main')!, field = main.querySelector('canvas')!, labels = main.querySelector('.world-labels')!;
    const camera = host.querySelector<HTMLSelectElement>('[aria-label="镜头模式"]')!;
    const pill = () => main.querySelector<HTMLButtonElement>('.hud-restore-pill');
    await click(main.querySelector('.seat-card[data-seat="B1"]')!);
    await key('Tab');
    await key('t');
    expect(main.querySelector('.drawer')).toBeTruthy();

    for (const restore of ['Escape', 'U', 'click']) {
      if (restore === 'U') await click(main.querySelector('[aria-label="纯净观赛"]')!);
      else await key('u');
      expect(main.dataset.hudHidden).toBe('true');
      expect(main.querySelector('.drawer')).toBeNull();
      expect(main.querySelector('.battle-canvas')).toBe(field);
      expect(main.querySelector('.world-labels')).toBe(labels);
      expect(pill()?.textContent).toContain('U / Esc 恢复');
      if (restore === 'click') await click(pill()!);
      else await key(restore);
      expect(main.hasAttribute('data-hud-hidden')).toBe(false);
      expect(pill()).toBeNull();
      expect(camera.value).toBe('follow');
      expect(main.querySelector('.broadcast-dock.collapsed')).toBeTruthy();
    }

    await key('h');
    await key('Escape');
    expect(main.querySelector('.highlight-directory')).toBeNull();
    expect(camera.value).toBe('follow');
    await key('Escape');
    expect(camera.value).toBe('auto');
  });

  it.each(['cinema', 'restored'])('applies the shell and battlefield styles for the %s view', async view => {
    history.replaceState(null, '', '?view=broadcast&live=0');
    await render(createElement(ArenaApp));
    await key('u');
    if (view === 'restored') await key('Escape');
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(readFileSync(resolve(import.meta.dirname, '../src/client.css'), 'utf8'));
    const sheets = document.adoptedStyleSheets;
    document.adoptedStyleSheets = [...sheets, sheet];
    const visibility = (selector: string) => getComputedStyle(host.querySelector(selector)!).visibility;
    const chrome = ['.app-nav', '.system-nav', '.scoreboard', '.score-tail', '.seat-stack.blue', '.seat-stack.red',
      '.broadcast-edition', '.map-desk', '.broadcast-dock', '.broadcast-stories'];
    try {
      for (const selector of chrome) expect(visibility(selector) === 'hidden', selector).toBe(view === 'cinema');
      for (const selector of ['.battle-canvas', '.world-labels'])
        expect(visibility(selector), selector).not.toBe('hidden');
      if (view === 'cinema') expect(visibility('.hud-restore-pill')).not.toBe('hidden');
      else expect(host.querySelector('.hud-restore-pill')).toBeNull();
    } finally {
      document.adoptedStyleSheets = sheets;
    }
  });

  it.each(['Tab', 'O'])('reveals the equipment dock from cinema with %s regardless of its prior state', async shortcut => {
    await broadcast();
    const main = host.querySelector('main')!, content = main.querySelector<HTMLElement>('.dock-content')!;
    for (const collapsed of [false, true]) {
      if (collapsed) await key('o');
      await key('u');
      await key(shortcut);
      expect(main.hasAttribute('data-hud-hidden')).toBe(false);
      expect(content.hidden).toBe(false);
      expect(content.querySelectorAll('.board-seat')).toHaveLength(10);
    }
  });

  it.each(['Tab', 'O'])('hides victory in cinema and opens the ten-hero board from the finale with %s', async shortcut => {
    await broadcast(999);
    await click(host.querySelector('.seat-card[data-seat="B1"]')!);
    await key('o');
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(readFileSync(resolve(import.meta.dirname, '../src/client.css'), 'utf8'));
    const sheets = document.adoptedStyleSheets;
    document.adoptedStyleSheets = [...sheets, sheet];
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => { throw Error('WebGL unavailable'); });
    try {
      await act(() => { vi.advanceTimersByTime(180); });
      const ceremony = host.querySelector('.victory-ceremony')!;
      expect(ceremony?.querySelector('h2')?.textContent).toBe('VICTORY');
      expect(getComputedStyle(ceremony).visibility).not.toBe('hidden');
      await key('u');
      expect(getComputedStyle(ceremony).visibility).toBe('hidden');
      await key('Escape');
      expect(getComputedStyle(ceremony).visibility).not.toBe('hidden');

      for (const stage of ['victory', 'report']) {
        if (stage === 'report') {
          await click(button('展开赛后战报'));
          expect(host.querySelector('.report-sheet')).toBeTruthy();
          await key('u');
        }
        expect((await key(shortcut)).defaultPrevented).toBe(true);
        expect(host.querySelector('.victory-ceremony, .report-sheet, [data-hud-hidden]')).toBeNull();
        expect(host.querySelector('.report-reopen')).toBeTruthy();
        expect(host.querySelector<HTMLElement>('.dock-content')!.hidden).toBe(false);
        expect(host.querySelectorAll('.equipment-board .board-seat')).toHaveLength(10);
      }
    } finally {
      context.mockRestore();
      document.adoptedStyleSheets = sheets;
    }
  });

  it('requests and exits fullscreen through the keyboard and button, following browser events and denials', async () => {
    const request = vi.fn().mockResolvedValue(undefined), exit = vi.fn().mockResolvedValue(undefined);
    const api = { fullscreenEnabled: true, fullscreenElement: null, exitFullscreen: exit };
    Object.assign(document, api);
    Object.assign(document.documentElement, { requestFullscreen: request });
    const change = (element: Element | null) => act(() => {
      Object.assign(document, { fullscreenElement: element });
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    try {
      await broadcast();
      const button = host.querySelector<HTMLButtonElement>('[aria-label="全屏观看"]')!;
      await key('F');
      expect(request).toHaveBeenCalledOnce();
      expect(button.getAttribute('aria-label')).toBe('全屏观看');
      await change(document.documentElement);
      expect(button.getAttribute('aria-label')).toBe('退出全屏');
      await key('f');
      expect(exit).toHaveBeenCalledOnce();
      await change(null);
      expect(button.getAttribute('aria-label')).toBe('全屏观看');

      request.mockRejectedValueOnce(new TypeError('Fullscreen denied'));
      await click(button);
      expect(request).toHaveBeenCalledTimes(2);
      expect(button.getAttribute('aria-label')).toBe('全屏观看');
      await change(document.documentElement);
      exit.mockRejectedValueOnce(new TypeError('Exit denied'));
      await click(button);
      expect(exit).toHaveBeenCalledTimes(2);
      expect(button.getAttribute('aria-label')).toBe('退出全屏');
      await change(null);
      Object.assign(document, { fullscreenEnabled: false });
      await key('f');
      expect(request).toHaveBeenCalledTimes(2);
      expect(button.getAttribute('aria-label')).toBe('全屏观看');
    } finally {
      for (const property of Object.keys(api)) Reflect.deleteProperty(document, property);
      Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
    }
  });

  it('keeps intent, proposals and responses in the tactical drawer through open, seek and close', async () => {
    await broadcast();
    const cleanStage = () => {
      expect(host.querySelector('.commentary')).toBeNull();
      expect(host.textContent).not.toMatch(/席位意图|等待尾刀|包夹线上对手|ACK|REJECT/);
      expect(host.querySelector('[title^="跟随"]')).toBeNull();
    };
    cleanStage();
    await key('t');
    const drawer = host.querySelector('.tactical-drawer')!;
    expect(drawer.textContent).toContain('控线 · 等待尾刀');
    expect(drawer.querySelector('ol')!.textContent).toMatch(/ACK.*包夹线上对手/);
    await key('ArrowLeft');
    expect(drawer.textContent).toContain('暂无通信记录');
    expect(drawer.textContent).not.toContain('等待尾刀');
    await key('Escape');
    cleanStage();
  });

  it('shows five rows per side, six slots per row, item tooltips, live cooldowns and a synchronized selection', async () => {
    await broadcast();
    for (const team of host.querySelectorAll('.board-team')) {
      expect(team.querySelectorAll('.board-seat')).toHaveLength(5);
    }
    expect(host.querySelectorAll('.board-seat')).toHaveLength(10);
    for (const row of host.querySelectorAll('.board-seat')) {
      expect(row.querySelectorAll('.equipment-slot')).toHaveLength(6);
      expect(row.querySelectorAll('.equipment-slot.filled')).toHaveLength(1);
      expect(row.querySelectorAll('.summoner')).toHaveLength(2);
    }
    const b1 = host.querySelector('.board-seat[data-seat="B1"]')!;
    expect(b1.querySelector('.board-cs')?.textContent).toBe('173');
    expect(b1.querySelector('.board-kda')?.textContent).toBe('3/0/0');
    expect(b1.querySelector('.summoner.cooling img')?.getAttribute('alt')).toBe('传送');
    expect(b1.querySelector('.ult-diamond')?.classList.contains('r-off')).toBe(true);
    expect(host.querySelector('.board-seat[data-seat="B2"] .r-ready')).toBeTruthy();
    const item = b1.querySelector('.equipment-slot.filled')!;
    expect(item.querySelector('img')?.getAttribute('src')).toContain('/assets/items/dagger.png');
    await act(() => { item.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toMatch(/短剑.*300 G.*攻速 \+10%/);
    await click(b1);
    const detail = host.querySelector('.hero-detail')!;
    expect(detail.getAttribute('data-seat')).toBe('B1');
    expect(detail.querySelectorAll('.equipment-slot')).toHaveLength(6);
    expect([...detail.querySelectorAll('.ability b')].map(s => s.textContent)).toEqual(['P','Q','W','E','R']);
    expect(detail.querySelectorAll('.ability:not(.passive) em')).toHaveLength(2);
    expect(detail.querySelectorAll('.summoner')).toHaveLength(2);
    expect(detail.querySelector('.combat-stats')?.textContent).toMatch(/AD.*AP.*护甲.*魔抗.*持金1,175/);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(host.querySelector<HTMLSelectElement>('[aria-label="镜头模式"]')?.value).toBe('follow');
    await click(button('收起'));
    expect(host.querySelector('.dock-content')?.hasAttribute('hidden')).toBe(true);
    expect(button('十人装备')).toBeUndefined();
    expect(host.querySelector('.transport [role="slider"]')).toBeTruthy();
    await key('4');
    expect(host.querySelector<HTMLSelectElement>('[aria-label="播放倍速"]')?.value).toBe('4');
    await key('H');
    expect(host.querySelector('.highlight-directory')).toBeTruthy();
    await key('?');
    expect(host.querySelector('.shortcut-guide')).toBeTruthy();
    await key('Escape');
    await click(button('展开'));
    expect(host.querySelector('.hero-detail')?.getAttribute('data-seat')).toBe('B1');
    await click(button('十人装备'));
    expect(host.querySelector('.equipment-board')).toBeTruthy();
    await click(button('收起'));
    await click(host.querySelector('.seat-card[data-seat="R4"]')!);
    expect(host.querySelector('.hero-detail')?.getAttribute('data-seat')).toBe('R4');
    expect(host.querySelector('.seat-card[data-seat="R4"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('sweeps a passive cooldown from recorded triggers and ignores further triggers until it is ready', async () => {
    const catalog = CATALOG.map(champ => champ.slug === champions.B1.slug ? { ...champ, kit: { ...champ.kit,
      passive: { ...champ.kit.passive, trigger: 'on_cast' as const, cooldownTicks: 100 } } } : champ);
    await broadcast(121, catalog);
    await click(host.querySelector('.board-seat[data-seat="B1"]')!);
    const passive = host.querySelector('.ability.passive')!;
    // The summoner cast at 96 triggers it. R/Q at 98/99 cannot refresh the running cooldown.
    expect(passive.querySelector('i')?.textContent).toBe('4');
    expect(passive.querySelector('em')?.style.background).toContain('270deg');
    await key('ArrowRight');
    expect(passive.querySelector('em')).toBeNull();
    await key('ArrowLeft');
    expect(passive.querySelector('em')?.style.background).toContain('270deg');
  });

  it('separates the R flash and callout windows, resets streaks on execution and restores them on rewind', async () => {
    await broadcast(122);
    const seat = () => host.querySelector('.seat-card[data-seat="B1"]')!;
    const label = () => host.querySelector('.world-label[data-seat="B1"]')!;
    expect(seat().classList.contains('r-burst')).toBe(false);
    expect(label().querySelector('.ultimate-callout')?.textContent).toBe('R · ' + champions.B1.kit.R.name);
    expect(seat().querySelector('.seat-spree')?.textContent).toBe('3+300');
    expect(label().querySelector('.spree-flame')?.getAttribute('aria-label')).toBe('3 连杀');
    await key('ArrowRight');
    expect(seat().querySelector('.seat-spree')).toBeNull();
    expect(label().querySelector('.ultimate-callout, .spree-flame')).toBeNull();
    await key('ArrowLeft');
    expect(label().querySelector('.spree-flame')).toBeTruthy();
    await key('ArrowLeft');
    expect(label().querySelector('.spree-flame, .ultimate-callout')).toBeNull();
  });

  it('flashes on a recent R even when the most recent cast was a basic ability', async () => {
    await broadcast(121);
    expect(host.querySelector('.seat-card.r-burst')?.getAttribute('data-seat')).toBe('B1');
    const solver = new ScreenLabelSolver();
    const boxes = solver.layout(SEAT_IDS.map(id => ({
      id, x: 190, y: 145, hero: true, callout: true, width: 104, height: 38,
    })), 390, 310, 100, .016);
    expect(boxes).toHaveLength(10);
    boxes.forEach((box, i) => {
      expect(box).toMatchObject({ compact: true, height: 34, width: 104 });
      for (const b of boxes.slice(i + 1)) expect(Math.abs(box.x-b.x) >= 104 || Math.abs(box.y-b.y) >= 34).toBe(true);
    });
  });
});

describe('teamfight recaps', () => {
  it('keeps simultaneous distant fights distinct, includes exact range boundaries and closes after 40 quiet ticks', () => {
    const far = { x: 15000, y: 15000 };
    const replay = fixture([kill(1,null,'R1'), kill(10,'B1','R1'), kill(20,'R4','B4',{position:far}),
      kill(170,'B2','R2',{position:{x:position.x+4200,y:position.y}}), kill(175,'R5','B5',{position:far}),
      kill(210,'R3','B3'), kill(251,'B1','R4'), kill(412,'B1','R2'),
      kill(413,'B1','R1',{position:{x:position.x+4201,y:position.y}})]);
    const recaps = computeTeamfightRecaps(new ReplayIndex(replay), champions);
    expect(recaps.map(r => [r.startTick,r.lastKillTick,r.endTick,r.exchange])).toEqual([
      [20,175,215,{blue:0,red:2}], [10,210,250,{blue:2,red:1}],
    ]);
    expect(computeTeamfightRecaps(new ReplayIndex(replay),champions)).toEqual(recaps);
  });

  it('attributes local kill/assist/bounty gold, fight damage and KDA, with cursor-bound display on rewind', async () => {
    const replay = fixture([sample(90,'B2',{damageDealt:1000}), kill(100,'B1','R1',{assists:['B2'],bountyGold:100}),
      kill(150,'R2','B3',{assists:['R4'],bountyGold:200}), kill(180,'B1','R2',{assists:['B2']}),
      sample(185,'B2',{damageDealt:2100}), sample(190,'B5',{damageDealt:99999}), sample(600,'B2',{damageDealt:7000})]);
    const index = new ReplayIndex(replay), recaps = computeTeamfightRecaps(index,champions);
    expect(recaps).toHaveLength(1);
    expect(recaps[0]).toMatchObject({endTick:220, exchange:{blue:2,red:1}, goldSwing:500,
      carry:{id:'B2',kills:0,deaths:0,assists:2,damage:1100}});
    const at = (t: number) => render(createElement(TeamfightRecap,{index,recaps,t}));
    await at(254.9); expect(host.textContent).toBe('');
    await at(255); expect(host.textContent).toContain('蓝方 2 换 1');
    expect(host.textContent).toContain('蓝方 约 +500 G');
    expect(host.textContent).toContain(familyName(replay.header.roster.B2.family));
    expect(host.textContent).toContain('约 1,100 伤害');
    await at(385); expect(host.querySelector('.teamfight-recap')).toBeTruthy();
    await at(386); expect(host.textContent).toBe('');
    await at(284); expect(host.textContent).toContain('0/0/2');
    await at(0); expect(host.textContent).toBe('');
  });

  it('uses bracketing economy samples for the swing and excludes income from a concurrent fight elsewhere', () => {
    const local = [kill(100,'R1','B1'), kill(160,'B2','R1')];
    const economySamples = [{tick:80,goldDiff:-750,experienceDiff:0}, {tick:200,goldDiff:1400,experienceDiff:0}];
    const fight = (events: ReplayEvent[]) => computeTeamfightRecaps(new ReplayIndex({...fixture(events), economySamples}), champions)[0];
    expect(fight(local)).toMatchObject({goldSwing:2150,goldEstimated:false});
    expect(fight([...local, kill(151,'B5','R5',{position:{x:14000,y:14000}})])).toMatchObject({goldSwing:-150,goldEstimated:true});
  });

  it('uses only local hero-targeted damage when samples are sparse, with a KDA fallback', () => {
    const kills = [kill(100,'B1','R1'), kill(106,'B1','R2')];
    const index = new ReplayIndex(fixture([...kills, cast(88,'B3','AA',{targetId:'R1'}),
      cast(99,'R4','AA',{targetId:'R3'}), cast(101,'R5','R',{targetId:'B2',targetPos:{x:15000,y:15000}})]));
    expect(computeTeamfightRecaps(index,champions)[0]?.carry).toMatchObject({id:'B3',damage:champions.B3.baseStats.attackDamage});
    expect(computeTeamfightRecaps(new ReplayIndex(fixture(kills)),champions)[0]?.carry).toMatchObject({id:'B1',kills:2,damage:0});
  });
});

describe('minimap event geometry', () => {
  it('draws kill rings at the death, teleport rings at the destination, and expires them at 40/60 ticks', async () => {
    const index = new ReplayIndex(fixture([kill(100,'R2','B3'),cast(100,'B1','SUMMONER_1',{targetPos:baron.center}),
      cast(100,'B1','SUMMONER_2',{targetId:tor.id,targetPos:position})]));
    const states = index.frame(100);
    const at = (t: number) => render(createElement(Minimap,{index,states,t,focus:vi.fn(),frustum:[]}));
    await at(99); expect(host.querySelector('.map-kill,.map-teleport')).toBeNull();
    await at(100);
    expect(host.querySelector('.map-kill')?.getAttribute('transform')).toBe('translate(20 76.25)');
    expect(host.querySelector('.map-kill path')).toBeTruthy();
    expect(host.querySelectorAll('.map-teleport')).toHaveLength(1);
    expect(host.querySelector('.map-teleport')?.getAttribute('transform')).toBe('translate(' + tor.position.x/160 + ' ' + (100-tor.position.y/160) + ')');
    expect(host.querySelectorAll('.map-teleport circle')).toHaveLength(2);
    await at(139.9); expect(Number(host.querySelector('.map-kill circle')?.getAttribute('r'))).toBeGreaterThan(8);
    await at(140); expect(host.querySelector('.map-kill')).toBeNull();
    await at(159.9); expect(host.querySelector('.map-teleport')).toBeTruthy();
    await at(160); expect(host.querySelector('.map-teleport')).toBeNull();
    await at(105); expect(host.querySelectorAll('.map-kill,.map-teleport')).toHaveLength(2);
  });

  it('uses both map pits and requires combat, suppressing dead or idle occupants and interrupted teleports', async () => {
    const replay = fixture([cast(20,'B1','SUMMONER_2',{targetPos:dragon.center})]);
    const frames = SEAT_IDS.map((_,entity) => ({kind:'spawn' as const,entity,state:state(entity === 0 ? {pose:'channel'} : {})}));
    const index = new ReplayIndex({...replay,frames:{...replay.frames,chunks:[encodeReplayChunk(0,[frames])]}});
    const states = index.frame(20);
    const draw = () => render(createElement(Minimap,{index,states,t:21,focus:vi.fn(),frustum:[]}));
    states[index.heroes.B2] = state({...dragon.center,pose:'move'});
    states[index.heroes.R3] = state({...baron.center,pose:'dead',hp:0});
    await draw();
    expect(host.querySelector('.map-teleport')).toBeTruthy();
    expect(host.querySelector('.map-pit-contest')).toBeNull();
    states[index.heroes.B1] = state();
    states[index.heroes.B2] = state({...dragon.center,pose:'attack'});
    states[index.heroes.R3] = state({...baron.center,pose:'cast'});
    await draw();
    expect(host.querySelector('.map-teleport')).toBeNull();
    expect([...host.querySelectorAll('.map-pit-contest')].map(p=>p.getAttribute('data-pit')).sort()).toEqual(['baron-pit','dragon-pit']);
  });

  it('renders AI portrait badges, Plan-A camp/epic timers across chunk keyframes, and inhibitor respawn rings', async () => {
    const blueBuff = RIFT_MAP_SPEC.camps.find(c => c.id === 'blue-blue_buff')!;
    const wolves = RIFT_MAP_SPEC.camps.find(c => c.id === 'blue-wolves')!;
    const inhib = RIFT_MAP_SPEC.structures.find(s => s.side === 'blue' && s.kind === 'inhibitor')!;
    const entities: MatchReplayPackage['entities'] = [
      ...SEAT_IDS.map(seatId => ({ id: seatId, kind: 'hero' as const, seatId })),
      { id: blueBuff.id, kind: 'monster', campId: blueBuff.id, monsterKind: 'blue_buff' },
      { id: wolves.id, kind: 'monster', campId: wolves.id, monsterKind: 'wolves' },
      { id: 'elemental-dragon', kind: 'monster', campId: 'dragon-pit', monsterKind: 'elemental_dragon' },
    ];
    // Chunk 0 (ticks 0..799): buff & wolves spawn at t=600.
    // Chunk 1 (ticks 800..859): chunk keyframe re-spawns buff & wolves at t=800 (must NOT count as respawn), buff killed at t=810, wolves killed at t=820.
    const c0: ReplayFrameChange[][] = Array.from({ length: 800 }, () => []);
    c0[0] = SEAT_IDS.map((_, i) => ({ kind: 'spawn', entity: i, state: state({ x: 3000 + i * 200, y: 3000 }) }));
    c0[600] = [
      { kind: 'spawn', entity: 10, state: state({ ...blueBuff.position, hp: 900 }) },
      { kind: 'spawn', entity: 11, state: state({ ...wolves.position, hp: 600 }) },
    ];
    const c1: ReplayFrameChange[][] = Array.from({ length: 60 }, () => []);
    c1[0] = [
      ...SEAT_IDS.map((_, i) => ({ kind: 'spawn' as const, entity: i, state: state({ x: 3000 + i * 200, y: 3000, pose: i === 0 ? 'dead' : 'idle', hp: i === 0 ? 0 : 900 }) })),
      { kind: 'spawn', entity: 10, state: state({ ...blueBuff.position, hp: 900 }) },
      { kind: 'spawn', entity: 11, state: state({ ...wolves.position, hp: 600 }) },
    ];
    c1[10] = [{ kind: 'remove', entity: 10 }];
    c1[20] = [{ kind: 'remove', entity: 11 }];
    const base = fixture([
      { kind: 'structure_destroyed', tick: 200, position: inhib.position, structureId: inhib.id, creditedSide: 'red' },
      { kind: 'inhibitor_respawn', tick: 6200, position: inhib.position, structureId: inhib.id },
    ]);
    const index = new ReplayIndex({
      ...base,
      header: { ...base.header, durationTicks: 7000 },
      entities,
      frames: { ...base.frames, chunks: [encodeReplayChunk(0, c0), encodeReplayChunk(800, c1)] },
    });

    // Chunk boundary keyframe must not double-count spawns.
    const buffTrack = index.monsterTracks.find(m => m.id === blueBuff.id)!;
    expect(buffTrack.spawns).toEqual([600]);
    expect(buffTrack.deaths).toEqual([810]);

    // t=200 (20s before 0:30 initial spawn): buff gets grey upcoming hourglass, minor wolves stay hidden.
    expect(resolveMinimapMonsters(index, index.frame(200), 200)).toEqual([
      expect.objectContaining({ id: blueBuff.id, status: 'upcoming' }),
    ]);
    // t=360 (12s before 0:30): buff turns gold imminent, minor wolves show minor grey hourglass.
    expect(resolveMinimapMonsters(index, index.frame(360), 360)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: blueBuff.id, status: 'imminent' }),
      expect.objectContaining({ id: wolves.id, status: 'upcoming_minor' }),
    ]));
    // t=650: both camps alive.
    expect(resolveMinimapMonsters(index, index.frame(650), 650)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: blueBuff.id, status: 'alive' }),
      expect.objectContaining({ id: wolves.id, status: 'alive' }),
    ]));
    // t=5100 (45s before 5:00 dragon initial spawn): dragon shows grey hourglass.
    expect(resolveMinimapMonsters(index, [], 5100)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'elemental-dragon', status: 'upcoming' }),
    ]));

    // Render check at t=815: B1 is dead (hidden under Plan A), 9 alive AI portraits shown, blue buff dead, wolves alive, inhibitor respawning.
    await render(createElement(Minimap, { index, states: index.frame(815), t: 815, focus: vi.fn(), frustum: [], selected: 'B2' }));
    expect(host.querySelector('.minimap-bezel')).toBeNull();
    expect(host.querySelectorAll('.minimap-hero')).toHaveLength(9);
    expect(host.querySelector('.minimap-hero[data-seat="B1"]')).toBeNull();
    const b2 = host.querySelector<HTMLImageElement>('.minimap-hero[data-seat="B2"] img');
    expect(b2?.getAttribute('src')).toBe('/assets/portraits/' + index.replay.header.roster.B2.family + '/normal.png');
    expect(host.querySelector('.minimap-hero[data-seat="B2"]')?.classList.contains('selected')).toBe(true);
    expect(host.querySelector(`.map-structure.inhibitor.respawning[data-structure="${inhib.id}"]`)).toBeTruthy();
    expect(host.querySelector(`.map-monster.wolves.alive[data-monster="${wolves.id}"]`)).toBeTruthy();
    expect(host.querySelector(`.map-monster.blue_buff[data-monster="${blueBuff.id}"]`)).toBeNull();
  });
});
