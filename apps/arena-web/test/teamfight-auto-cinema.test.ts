// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  encodeReplayChunk,
  RIFT_MAP_SPEC,
  SEAT_IDS,
  sideOf,
  type HighlightMarker,
  type MatchReplayPackage,
  type ReplayEvent,
  type ReplayFrameChange,
  type ReplayFrameState,
  type SeatId,
  type Vec2,
} from '@arena/protocol';
import { bySeat, CATALOG } from '../src/data/catalog.js';
import { createDemoReplay } from '../src/data/demo-replay.js';
import { isTeamfightGathering, resolveAutoBoard, shouldAutoCollapseHud } from '../src/hud/autoBoard.js';
import { ScreenLabelSolver } from '../src/stage/worldLabels.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { ArenaAudio } from '../src/stage/audio.js';
import { MatchBroadcastView } from '../src/views/MatchBroadcastView.js';

const demo = createDemoReplay();
const blueFountain = RIFT_MAP_SPEC.bases.blue.fountain.center;
const redFountain = RIFT_MAP_SPEC.bases.red.fountain.center;
const dragonPit = RIFT_MAP_SPEC.pits.dragon.center;
const baronPit = RIFT_MAP_SPEC.pits.baron.center;
const midCenter = RIFT_MAP_SPEC.center;

function makeHeroState(pos: Vec2, overrides: Partial<ReplayFrameState> = {}): ReplayFrameState {
  return {
    x: Math.round(pos.x),
    y: Math.round(pos.y),
    hp: 1100,
    mana: 320,
    shield: 0,
    headingDeg: 45,
    pose: 'move',
    ...overrides,
  };
}

function fountainLayout(): Record<SeatId, ReplayFrameState> {
  return bySeat((seat, idx) => {
    const base = sideOf(seat) === 'blue' ? blueFountain : redFountain;
    const sign = sideOf(seat) === 'blue' ? 1 : -1;
    const slot = idx % 5;
    return makeHeroState({
      x: base.x + sign * (slot % 3) * 160,
      y: base.y + sign * Math.floor(slot / 3) * 180,
    });
  });
}

function buildPhasedReplay({
  durationTicks = 1000,
  frameAt,
  events = [],
  highlights = [],
}: {
  durationTicks?: number;
  frameAt: (tick: number) => Record<SeatId, ReplayFrameState>;
  events?: ReplayEvent[];
  highlights?: HighlightMarker[];
}): MatchReplayPackage {
  const entities: MatchReplayPackage['entities'] = SEAT_IDS.map((seatId) => ({
    id: seatId,
    kind: 'hero' as const,
    seatId,
  }));
  const frames: ReplayFrameChange[][] = [];
  let prev: Record<SeatId, ReplayFrameState> | undefined;
  for (let t = 0; t <= durationTicks; t++) {
    const cur = frameAt(t);
    if (t === 0) {
      frames.push(
        SEAT_IDS.map((seat, entity) => ({
          kind: 'spawn' as const,
          entity,
          state: cur[seat],
        })),
      );
    } else {
      const changes: ReplayFrameChange[] = [];
      SEAT_IDS.forEach((seat, entity) => {
        const a = prev![seat], b = cur[seat];
        if (a.x !== b.x || a.y !== b.y || a.hp !== b.hp || a.pose !== b.pose) {
          changes.push({ kind: 'update', entity, state: b });
        }
      });
      frames.push(changes);
    }
    prev = cur;
  }
  return {
    ...demo,
    header: { ...demo.header, durationTicks },
    entities,
    events: [...events].sort((a, b) => a.tick - b.tick),
    economySamples: [],
    highlights,
    frames: { ...demo.frames, chunks: [encodeReplayChunk(0, frames)] },
  };
}

describe('isTeamfightGathering & shouldAutoCollapseHud', () => {
  const heroIndices = bySeat((_, idx) => idx);
  const toStates = (layout: Record<SeatId, ReplayFrameState>) => SEAT_IDS.map((id) => layout[id]);

  it('ignores fountain spawns, 1v1 duels, 3v1 picks and dead corpses while triggering on 2v2..5v5 gatherings', () => {
    // 1. Opening fountains: 5 blue SW, 5 red NE
    const fountains = fountainLayout();
    expect(isTeamfightGathering(toStates(fountains), heroIndices)).toBe(false);

    // 2. 1v1 mid duel: B3 vs R3 within 300 units, everyone else in fountains
    const duel1v1 = {
      ...fountains,
      B3: makeHeroState({ x: midCenter.x - 140, y: midCenter.y - 120 }, { pose: 'attack' }),
      R3: makeHeroState({ x: midCenter.x + 140, y: midCenter.y + 120 }, { pose: 'attack' }),
    };
    expect(isTeamfightGathering(toStates(duel1v1), heroIndices)).toBe(false);

    // 3. 3v1 gank: 3 blue + 1 red = 4 heroes, but red < 2 -> false
    const pick3v1 = {
      ...fountains,
      B1: makeHeroState({ x: baronPit.x - 200, y: baronPit.y }),
      B2: makeHeroState({ x: baronPit.x, y: baronPit.y - 200 }),
      B3: makeHeroState({ x: baronPit.x + 180, y: baronPit.y + 120 }),
      R1: makeHeroState({ x: baronPit.x + 80, y: baronPit.y - 60 }),
    };
    expect(isTeamfightGathering(toStates(pick3v1), heroIndices)).toBe(false);

    // 4. 2v2 river / dragon-pit standoff before any kill occurs -> true
    const river2v2 = {
      ...fountains,
      B2: makeHeroState({ x: dragonPit.x - 450, y: dragonPit.y - 200 }),
      B3: makeHeroState({ x: dragonPit.x - 620, y: dragonPit.y + 180 }),
      R2: makeHeroState({ x: dragonPit.x + 420, y: dragonPit.y + 150 }),
      R3: makeHeroState({ x: dragonPit.x + 580, y: dragonPit.y - 160 }),
    };
    expect(isTeamfightGathering(toStates(river2v2), heroIndices)).toBe(true);

    // 5. If one of the 2 red heroes is dead (hp=0 / pose='dead'), remaining alive is 2B + 1R -> false
    const afterPick = {
      ...river2v2,
      R3: makeHeroState({ x: dragonPit.x + 580, y: dragonPit.y - 160 }, { hp: 0, pose: 'dead' }),
    };
    expect(isTeamfightGathering(toStates(afterPick), heroIndices)).toBe(false);

    // 5b. Peaceful 2v2 bot-lane farming outside epic pits -> false (3v2 bot gank -> true)
    const bot2v2Farming = {
      ...fountains,
      B4: makeHeroState({ x: 13200, y: 1850 }),
      B5: makeHeroState({ x: 13350, y: 2020 }),
      R4: makeHeroState({ x: 13880, y: 2320 }),
      R5: makeHeroState({ x: 13720, y: 2480 }),
    };
    expect(isTeamfightGathering(toStates(bot2v2Farming), heroIndices)).toBe(false);
    const bot3v2Gank = {
      ...bot2v2Farming,
      B2: makeHeroState({ x: 13100, y: 2250 }),
    };
    expect(isTeamfightGathering(toStates(bot3v2Gank), heroIndices)).toBe(true);

    // 6. Full 5v5 Baron pit gathering -> true
    const baron5v5 = bySeat((seat, idx) => {
      const blue = sideOf(seat) === 'blue';
      const slot = idx % 5;
      return makeHeroState({
        x: baronPit.x + (blue ? -600 : 600) + slot * 95,
        y: baronPit.y + (slot - 2) * 140,
      });
    });
    expect(isTeamfightGathering(toStates(baron5v5), heroIndices)).toBe(true);
  });

  it('pre-rolls 10 ticks, holds for 65 ticks after scattering, merges <= 40-tick gaps and preserves resolveAutoBoard', () => {
    const fountains = fountainLayout();
    const duel1v1 = {
      ...fountains,
      B3: makeHeroState({ x: midCenter.x - 150, y: midCenter.y }),
      R3: makeHeroState({ x: midCenter.x + 150, y: midCenter.y }),
    };
    const pitGather = {
      ...fountains,
      B2: makeHeroState({ x: dragonPit.x - 400, y: dragonPit.y - 120 }),
      B4: makeHeroState({ x: dragonPit.x - 520, y: dragonPit.y + 180 }),
      B5: makeHeroState({ x: dragonPit.x - 280, y: dragonPit.y + 90 }),
      R2: makeHeroState({ x: dragonPit.x + 360, y: dragonPit.y - 100 }),
      R4: makeHeroState({ x: dragonPit.x + 540, y: dragonPit.y + 160 }),
    };

    // Gathering 1: ticks 300..400 (disperses at 401 -> holds 65 ticks through 465, clears at 466)
    // Gathering 2: ticks 510..540 (pre-roll 500; gap 500 - 465 = 35 <= 40 -> merges continuously!)
    // Gathering 3: ticks 700..730 (pre-roll 690; gap 690 - 605 = 85 > 40 -> separate window!)
    const replay = buildPhasedReplay({
      durationTicks: 900,
      frameAt: (t) => {
        if (t < 200) return fountains;
        if (t < 300) return duel1v1;
        if (t <= 400) return pitGather;
        if (t >= 510 && t <= 540) return pitGather;
        if (t >= 700 && t <= 730) return pitGather;
        return duel1v1;
      },
    });
    const index = new ReplayIndex(replay);

    // Opening & 1v1 never collapse
    for (const t of [0, 120, 239, 250, 289]) {
      expect(shouldAutoCollapseHud(index, t)).toBe(false);
    }

    // Gathering 1 + pre-roll (290) + merged gap (466..509) + Gathering 2 + 65-tick hold (540 + 65 = 605)
    for (const t of [290, 300, 350, 400, 465, 485, 510, 540, 605]) {
      expect(shouldAutoCollapseHud(index, t)).toBe(true);
    }
    expect(shouldAutoCollapseHud(index, 606)).toBe(false);
    expect(shouldAutoCollapseHud(index, 689)).toBe(false);

    // Gathering 3: [690, 795]
    expect(shouldAutoCollapseHud(index, 690)).toBe(true);
    expect(shouldAutoCollapseHud(index, 730)).toBe(true);
    expect(shouldAutoCollapseHud(index, 795)).toBe(true);
    expect(shouldAutoCollapseHud(index, 796)).toBe(false);

    // Camera ground focus near dragonPit collapses HUD, while a top-lane 1v1 camera focus ignores off-camera gathering
    expect(shouldAutoCollapseHud(index, 720, dragonPit)).toBe(true);
    expect(shouldAutoCollapseHud(index, 720, { x: 1800, y: 13600 })).toBe(false);

    // resolveAutoBoard return contract stays 100% intact
    expect(resolveAutoBoard(index, 320, 'B3')).toEqual({ view: 'equipment', seat: 'B3' });
  });
});

describe('MatchBroadcastView teamfight auto-cinema HUD & manual Tab/O override', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let previousSheets: CSSStyleSheet[];

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      throw new Error('WebGL unavailable in happy-dom');
    });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(readFileSync(resolve(import.meta.dirname, '../src/client.css'), 'utf8'));
    previousSheets = [...document.adoptedStyleSheets];
    document.adoptedStyleSheets = [...previousSheets, sheet];
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.adoptedStyleSheets = previousSheets;
    history.replaceState(null, '', '/');
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const pressKey = async (key: string) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    await act(async () => {
      window.dispatchEvent(event);
    });
    return event;
  };

  it('collapses all peripheral HUD in teamfights, wakes on Tab/O, and restores after fight dispersal', async () => {
    const fountains = fountainLayout();
    const dragon5v5 = bySeat((seat, idx) => {
      const blue = sideOf(seat) === 'blue';
      const slot = idx % 5;
      return makeHeroState({
        x: dragonPit.x + (blue ? -520 : 520) + slot * 90,
        y: dragonPit.y + (slot - 2) * 130,
      });
    });

    // Teamfight 1 at 300..360 (holds through 425); peaceful at 520; Teamfight 2 at 700..780
    const replay = buildPhasedReplay({
      durationTicks: 1000,
      frameAt: (t) => {
        if ((t >= 300 && t <= 360) || (t >= 700 && t <= 780)) return dragon5v5;
        return fountains;
      },
      events: [
        { kind: 'cast', tick: 315, seatId: 'B3', slot: 'R', position: dragonPit },
      ],
    });

    history.replaceState(null, '', '?tick=320');
    await act(async () => {
      root.render(
        createElement(MatchBroadcastView, {
          replay,
          catalog: CATALOG,
          sound: new ArenaAudio(),
          cinematic: false,
          past: { blue: 1, red: 1 },
          watchGame: vi.fn(),
        }),
      );
    });

    const main = host.querySelector<HTMLElement>('main.broadcast')!;
    const blueStack = main.querySelector<HTMLElement>('.seat-stack.blue')!;
    const redStack = main.querySelector<HTMLElement>('.seat-stack.red')!;
    const edition = main.querySelector<HTMLElement>('.broadcast-edition')!;
    const drawerActions = main.querySelector<HTMLElement>('.drawer-actions')!;
    const dockHead = main.querySelector<HTMLElement>('.broadcast-dock > .dock-head')!;
    const dockContent = main.querySelector<HTMLElement>('.broadcast-dock > .dock-content')!;
    const scoreWrap = main.querySelector<HTMLElement>('.score-wrap')!;
    const transport = main.querySelector<HTMLElement>('.transport')!;
    const minimap = main.querySelector<HTMLElement>('.minimap')!;
    const liveFeed = main.querySelector<HTMLElement>('.live-combat-feed')!;

    // 1. At tick 320 (5v5 gathering): auto-cinema engages and retracts all peripheral chrome
    expect(main.dataset.teamfightCinema).toBe('true');
    expect(dockContent.hidden).toBe(true);
    expect(getComputedStyle(blueStack).opacity).toBe('0');
    expect(getComputedStyle(blueStack).pointerEvents).toBe('none');
    expect(getComputedStyle(redStack).opacity).toBe('0');
    expect(getComputedStyle(redStack).pointerEvents).toBe('none');
    expect(getComputedStyle(edition).visibility).toBe('hidden');
    expect(getComputedStyle(drawerActions).visibility).toBe('hidden');
    expect(getComputedStyle(dockHead).display).toBe('none');
    expect(getComputedStyle(dockContent).display).toBe('none');
    expect(getComputedStyle(scoreWrap).opacity).toBe('0.92');
    expect(getComputedStyle(scoreWrap).transform).toContain('scale(0.9)');
    expect(getComputedStyle(blueStack).transition).toContain('220ms');

    // Timeline, lightweight scoreboard, minimap, and live ult/kill feed stay visible
    expect(getComputedStyle(transport).display).not.toBe('none');
    expect(getComputedStyle(minimap).visibility).not.toBe('hidden');
    expect(getComputedStyle(liveFeed).visibility).not.toBe('hidden');

    // 2. Pressing Tab manually wakes the equipment dock & full HUD during the teamfight
    await pressKey('Tab');
    expect(main.dataset.teamfightCinema).toBeUndefined();
    expect(dockContent.hidden).toBe(false);
    expect(getComputedStyle(dockHead).display).not.toBe('none');
    expect(getComputedStyle(dockContent).display).not.toBe('none');
    expect(getComputedStyle(blueStack).opacity).not.toBe('0');
    expect(getComputedStyle(edition).visibility).not.toBe('hidden');
    expect(dockContent.querySelectorAll('.board-seat')).toHaveLength(10);

    // Pressing O folds back to teamfight cinema; pressing O again wakes it back up
    await pressKey('o');
    expect(main.dataset.teamfightCinema).toBe('true');
    expect(dockContent.hidden).toBe(true);

    await pressKey('O');
    expect(main.dataset.teamfightCinema).toBeUndefined();
    expect(dockContent.hidden).toBe(false);

    // Clicking '自动' mode button also immediately resets manualDockWake
    const autoBtn = [...main.querySelectorAll('button')].find((b) => b.textContent?.trim() === '自动')!;
    await act(async () => autoBtn.click());
    expect(main.dataset.teamfightCinema).toBe('true');

    // Wake once more with Tab, then scrub forward +200 ticks to tick 520 (peaceful post-fight)
    await pressKey('Tab');
    expect(main.dataset.teamfightCinema).toBeUndefined();
    await pressKey('ArrowRight'); // tick = 520 (peaceful)
    expect(main.dataset.teamfightCinema).toBeUndefined();
    expect(dockContent.hidden).toBe(false);
    expect(dockContent.querySelectorAll('.board-seat')).toHaveLength(10);

    // Scrub forward +200 ticks to tick 720 (Teamfight 2): manualDockWake auto-reset during peace, so cinema triggers again!
    await pressKey('ArrowRight'); // tick = 720
    expect(main.dataset.teamfightCinema).toBe('true');
    expect(dockContent.hidden).toBe(true);

    // Rewind back -200 ticks to tick 520 (peaceful): full HUD automatically restores!
    await pressKey('ArrowLeft'); // tick = 520
    expect(main.dataset.teamfightCinema).toBeUndefined();
    expect(dockContent.hidden).toBe(false);
    expect(getComputedStyle(dockHead).display).not.toBe('none');
    expect(getComputedStyle(blueStack).opacity).not.toBe('0');
  });
});

describe('ScreenLabelSolver 1080p teamfight compact clustering', () => {
  it('activates 68px compact bars for 120px-spaced 1080p pit fights while keeping 240x320px spread heroes expanded', () => {
    const solver = new ScreenLabelSolver();

    // 6 heroes in a 1920x1080 pit fight spaced 120px horizontally x 80px vertically
    const pitFight6 = SEAT_IDS.slice(0, 6).map((id, i) => ({
      id,
      x: 840 + (i % 3) * 120,
      y: 480 + Math.floor(i / 3) * 80,
      width: 96,
      height: 23,
      hero: true,
    }));
    const placedPit = solver.layout(pitFight6, 1920, 1080, 300, 1 / 60);
    expect(placedPit).toHaveLength(6);
    expect(placedPit.every((box) => box.compact && box.width === 68)).toBe(true);

    // Hysteresis hold: slight expansion to 224px x 144px (< 232 x 152) keeps compact without flickering
    const hysteresisPit = SEAT_IDS.slice(0, 6).map((id, i) => ({
      id,
      x: 720 + (i % 3) * 224,
      y: 460 + Math.floor(i / 3) * 144,
      width: 96,
      height: 23,
      hero: true,
    }));
    const placedHysteresis = solver.layout(hysteresisPit, 1920, 1080, 301, 1 / 60);
    expect(placedHysteresis.every((box) => box.compact && box.width === 68)).toBe(true);

    // 10 spread heroes at 240px x 320px (> 232 x 152) stay non-compact (width 96)
    const spread10 = SEAT_IDS.map((id, idx) => ({
      id,
      x: 140 + (idx % 5) * 240,
      y: idx < 5 ? 200 : 520,
      width: 96,
      height: 23,
      hero: true,
    }));
    const placedSpread = solver.layout(spread10, 1920, 1080, 302, 1 / 60);
    expect(placedSpread).toHaveLength(10);
    expect(placedSpread.every((box) => !box.compact && box.width === 96)).toBe(true);
  });
});
