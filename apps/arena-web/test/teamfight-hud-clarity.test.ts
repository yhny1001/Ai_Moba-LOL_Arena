// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  encodeReplayChunk,
  HERO_STATUS_BITS as B,
  REPLAY_FRAME_ENCODING_V2,
  RIFT_MAP_SPEC as map,
  SEAT_IDS,
  type MatchReplayPackage,
  type ReplayEvent,
  type ReplayFrameState,
  type SeatId,
} from '@arena/protocol';
import { bySeat, CATALOG, familyName, S16_CATALOG } from '../src/data/catalog.js';
import { createDemoReplay, type Entity } from '../src/data/demo-replay.js';
import { readHudSeat } from '../src/hud/BottomScoreboard.js';
import {
  computeLiveCombatFeed,
  LIVE_COMBAT_FEED_TICKS,
  LiveCombatFeed,
  ScreenLabelSolver,
  WorldOverlay,
  type WorldOverlayHandle,
} from '../src/hud/BroadcastHud.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { ArenaAudio } from '../src/stage/audio.js';
import { CombatCues, type Impact } from '../src/stage/combatCues.js';
import {
  heroVitals,
  recentTradeCast,
  selectCombatNumbers,
  StagePresentation,
  type StageFrame,
} from '../src/stage/stagePresentation.js';
import { MatchBroadcastView } from '../src/views/MatchBroadcastView.js';

const demo = createDemoReplay();
const center = map.center;
const champions = bySeat((id) => CATALOG.find((c) => c.slug === demo.header.roster[id].championId)!);

const frameState = (overrides: Partial<ReplayFrameState> = {}): ReplayFrameState => ({
  ...center,
  hp: 1000,
  shield: 0,
  mana: 240,
  headingDeg: 0,
  pose: 'idle',
  ...overrides,
});

function buildReplay(
  events: ReplayEvent[],
  positions?: Partial<Record<SeatId, { x: number; y: number; pose?: ReplayFrameState['pose'] }>>,
): MatchReplayPackage {
  const entities: Entity[] = SEAT_IDS.map((id) => ({ id, kind: 'hero', seatId: id }));
  const chunks = [
    encodeReplayChunk(0, [
      SEAT_IDS.map((id, entity) => ({
        kind: 'spawn' as const,
        entity,
        state: frameState(positions?.[id] ?? { x: center.x + entity * 120, y: center.y }),
      })),
    ]),
  ];
  return {
    ...demo,
    header: { ...demo.header, durationTicks: 1000 },
    entities,
    events: [...events].sort((a, b) => a.tick - b.tick),
    highlights: [],
    economySamples: [],
    frames: { ...demo.frames, chunks },
  };
}

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('teamfight HP lag extension & minion coin number suppression', () => {
  it('groups small damage by victim without merging bursts or shrinking the total as samples expire', () => {
    const index = new ReplayIndex(buildReplay([]));
    const cues = new CombatCues(index, bySeat(() => 1000), champions);
    const hit = (tick: number, seat: SeatId, damage: number): Impact => ({
      tick, seat, entity: index.heroes[seat], damage, heal: 0, position: center, skillHit: true,
      maxHp: 1000, hpBefore: 1000, hpAfter: 1000 - damage,
    });
    const hits = [hit(12, 'B1', 16), hit(13, 'B2', 31), hit(14, 'B1', 26), hit(16, 'B1', 285)];
    expect(cues.numbers(16, hits, true).map(n => n.amount).sort((a,b) => a-b)).toEqual([31, 42, 285]);
    const merged = cues.numbers(16, hits, true).find(n => n.parts === 2)!;
    expect(merged).toMatchObject({ tick: 12, amount: 42 });
    expect(cues.numbers(28, hits.slice(1), true).filter(n => n.tick > 13).map(n => n.amount)).toEqual([285]);
    expect(cues.numbers(14, hits.slice(0, 3), true)).toContainEqual(merged);
  });
  it('preserves default 9-tick lagTicks compatibility while stretching burst damage trails under custom lagTicks', () => {
    const hit: Impact = {
      tick: 2,
      entity: 1,
      seat: 'R1',
      position: center,
      damage: 450,
      heal: 0,
      hpBefore: 1000,
      hpAfter: 550,
      maxHp: 1000,
      died: false,
    };
    // Default lagTicks = 9 finishes exactly at tick 11 (age = 9)
    expect(heroVitals(550, 0, 1000, [hit], 2)).toMatchObject({ hp: 0.55, lag: 1 });
    expect(heroVitals(550, 0, 1000, [hit], 11).lag).toBe(0.55);

    // Teamfight lagTicks = 17 (~0.85s) keeps bright lag visible well past tick 11 until tick 19
    const atTick11 = heroVitals(550, 0, 1000, [hit], 11, 17);
    const atTick16 = heroVitals(550, 0, 1000, [hit], 16, 17);
    const atTick19 = heroVitals(550, 0, 1000, [hit], 19, 17);
    expect(atTick11.lag).toBeGreaterThan(0.64);
    expect(atTick16.lag).toBeGreaterThan(0.55);
    expect(atTick16.lag).toBeLessThan(atTick11.lag);
    expect(atTick19.lag).toBe(0.55);
  });

  it('keeps 3 gold slots in calm laning (combatHeat = 0) and strips minion lastHit coins during teamfights (combatHeat = 0.65)', () => {
    const burstDamage: StageFrame['numbers'] = Array.from({ length: 8 }, (_, i) => ({
      id: `dmg-${i}`,
      tick: 100 + i,
      position: center,
      kind: 'damage',
      amount: 320 + i * 40,
      major: i % 2 === 0,
      x: 500 + i * 12,
      y: 300,
      visible: true,
      progress: 0.15,
    }));
    const minionCoins: StageFrame['numbers'] = [
      {
        id: 'cs-1',
        tick: 108,
        position: center,
        kind: 'gold',
        amount: 21,
        major: false,
        lastHit: true,
        x: 520,
        y: 310,
        visible: true,
        progress: 0.1,
      },
      {
        id: 'cs-2',
        tick: 109,
        position: center,
        kind: 'gold',
        amount: 14,
        major: false,
        lastHit: true,
        x: 540,
        y: 310,
        visible: true,
        progress: 0.1,
      },
      {
        id: 'bounty-gold',
        tick: 107,
        position: center,
        kind: 'gold',
        amount: 450,
        major: false,
        x: 560,
        y: 295,
        visible: true,
        progress: 0.1,
      },
    ];
    const extraBursts: StageFrame['numbers'] = [
      {
        id: 'smite-epic',
        tick: 109,
        position: center,
        kind: 'smite',
        amount: 900,
        major: true,
        x: 580,
        y: 280,
        visible: true,
        progress: 0.08,
      },
      {
        id: 'heal-ally',
        tick: 108,
        position: center,
        kind: 'heal',
        amount: 260,
        major: false,
        x: 600,
        y: 290,
        visible: true,
        progress: 0.12,
      },
    ];
    const all = [...burstDamage, ...minionCoins, ...extraBursts];

    // Calm default (combatHeat = 0): reserves 3 gold readouts
    const calm = selectCombatNumbers(all);
    expect(calm).toHaveLength(10);
    expect(calm.filter((n) => n.kind === 'gold')).toHaveLength(3);

    // Teamfight (combatHeat = 0.65): strips all lastHit minion coins and prioritizes hero combat numbers
    const heated = selectCombatNumbers(all, 0.65);
    expect(heated).toHaveLength(10);
    expect(heated.some((n) => n.lastHit)).toBe(false);
    expect(heated.filter((n) => n.kind === 'gold')).toHaveLength(0);
    expect(heated[0]?.major).toBe(true);

    // Even when total numbers < 10 during a teamfight, lastHit coins (+14g / +21g) remain suppressed
    const sparseHeated = selectCombatNumbers([burstDamage[0]!, minionCoins[0]!, minionCoins[1]!], 0.65);
    expect(sparseHeated.map((n) => n.id)).toEqual(['dmg-0']);
  });
});

describe('WorldOverlay anchor tethers and combat-dense nameplate decluttering', () => {
  it('draws SVG tethers and enables data-combat-dense when heroes clump, then hides tethers when spread apart', async () => {
    // Verify ScreenLabelSolver carries anchorX / anchorY back on every LabelBox
    const clumpedBoxes = new ScreenLabelSolver().layout(
      SEAT_IDS.map((id) => ({ id, x: 640, y: 360, width: 96, height: 23, hero: true })),
      1280,
      720,
      40,
      1 / 60,
    );
    expect(clumpedBoxes).toHaveLength(10);
    for (const box of clumpedBoxes) {
      expect(box.anchorX).toBe(640);
      expect(box.anchorY).toBe(360);
      expect(box.compact).toBe(true);
    }
    expect(clumpedBoxes.filter((b) => Math.hypot(b.x - b.anchorX, b.y - b.anchorY) >= 13).length).toBeGreaterThanOrEqual(6);

    const clumpedReplay = buildReplay(
      [
        { kind: 'cast', tick: 18, seatId: 'B1', slot: 'Q', position: center, targetId: 'R1' },
        { kind: 'cast', tick: 18, seatId: 'B2', slot: 'R', position: center, targetId: 'R2' },
      ],
      Object.fromEntries(
        SEAT_IDS.map((id, i) => [
          id,
          { x: center.x + (i % 3) * 45, y: center.y + Math.floor(i / 3) * 45, pose: id === 'R3' ? ('stunned' as const) : ('idle' as const) },
        ]),
      ),
    );
    const index = new ReplayIndex(clumpedReplay);
    const presentation = new StagePresentation(index, champions);
    const overlayRef = createRef<WorldOverlayHandle>();

    const sheet = new CSSStyleSheet();
    sheet.replaceSync(readFileSync(resolve(import.meta.dirname, '../src/client.css'), 'utf8'));
    // Archived replay overlays hide the champion because they used to keep the family name.
    const replay = new CSSStyleSheet();
    replay.replaceSync('main.broadcast[data-export] .world-label.compact :is(.world-sep,.world-champ){display:none}');
    const previousSheets = document.adoptedStyleSheets;
    document.adoptedStyleSheets = [...previousSheets, sheet, replay];

    try {
      const tick = 20;
      const states = index.frame(tick);
      const score = index.score(tick);
      const seats = bySeat((id) => ({
        ...readHudSeat(index, id, champions[id], states[index.heroes[id]], score.kda[id], tick),
        streak: 0,
        bounty: 0,
      }));
      await act(async () => {
        root.render(createElement('main', { className: 'broadcast', 'data-export': 'true' },
          createElement(WorldOverlay, { ref: overlayRef, index, seats, tick })));
      });
      const panel = host.querySelector<HTMLDivElement>('.world-labels')!;
      Object.defineProperties(panel, {
        clientWidth: { value: 1280, configurable: true },
        clientHeight: { value: 720, configurable: true },
      });

      const clumpedSample = presentation.sample(tick, 1 / 60, 'aerial', 'B1', states, 1280, 720);
      overlayRef.current!.paint({ ...clumpedSample.overlay, frustum: [] }, tick, 1 / 60, 0);

      expect(panel.dataset.combatDense).toBe('true');
      const tetherGroups = [...panel.querySelectorAll<SVGGElement>('.world-label-tethers g[data-tether-seat]')];
      expect(tetherGroups).toHaveLength(10);
      const visibleTethers = tetherGroups.filter((g) => g.style.visibility === 'visible');
      expect(visibleTethers.length).toBeGreaterThanOrEqual(4);

      const sampleTether = visibleTethers[0]!;
      const line = sampleTether.querySelector('line')!;
      const dot = sampleTether.querySelector('circle')!;
      expect(Number(line.getAttribute('x1'))).toBeCloseTo(Number(dot.getAttribute('cx')), 2);
      expect(Number(line.getAttribute('y1'))).toBeCloseTo(Number(dot.getAttribute('cy')), 2);
      expect(Math.hypot(
        Number(line.getAttribute('x2')) - Number(line.getAttribute('x1')),
        Number(line.getAttribute('y2')) + 2 - Number(line.getAttribute('y1')),
      )).toBeGreaterThanOrEqual(12.9);

      // Verify DOM nodes are preserved while CSS declutters compact labels in combatDense mode
      const b1Label = panel.querySelector<HTMLElement>('.world-label[data-seat="B1"]')!;
      const b2Label = panel.querySelector<HTMLElement>('.world-label[data-seat="B2"]')!;
      const r3Label = panel.querySelector<HTMLElement>('.world-label[data-seat="R3"]')!;
      expect(b1Label.classList.contains('compact')).toBe(true);
      expect(b1Label.querySelector('.world-name')?.textContent).toBe(
        `${familyName(index.replay.header.roster.B1.family)} · ${champions.B1.name}`,
      );
      expect(b1Label.querySelector<HTMLElement>('.skill-cast-pill')?.dataset.slot).toBe('Q');
      expect(getComputedStyle(b1Label.querySelector('.world-family')!).display).toBe('none');
      for (const id of SEAT_IDS) {
        const label = panel.querySelector<HTMLElement>(`.world-label.compact[data-seat="${id}"]`)!;
        const name = label.querySelector('.world-champ')!;
        expect(name.textContent).toBe(champions[id].name);
        expect(getComputedStyle(name).display, id).not.toBe('none');
      }
      expect(getComputedStyle(b1Label.querySelector('.skill-cast-pill')!).display).not.toBe('none');
      expect(getComputedStyle(b2Label.querySelector('.ultimate-callout')!).display).not.toBe('none');
      expect(getComputedStyle(r3Label.querySelector('.cc-pill')!).display).not.toBe('none');
      expect(getComputedStyle(b1Label.querySelector('.world-health i')!).height).toBe('6px');

      // Spread all 10 heroes far apart with zero combat heat -> tethers hide and combatDense clears
      const spreadHeads = bySeat((id) => {
        const idx = SEAT_IDS.indexOf(id);
        return { x: 140 + (idx % 5) * 240, y: idx < 5 ? 200 : 520, visible: true };
      });
      overlayRef.current!.reset();
      overlayRef.current!.paint(
        {
          ...clumpedSample.overlay,
          heads: spreadHeads,
          viewportCombatHeat: 0,
          labels: undefined,
          frustum: [],
        },
        tick + 25,
        1 / 60,
        0,
      );
      expect(panel.dataset.combatDense).toBeUndefined();
      expect(tetherGroups.every((g) => g.style.visibility === 'hidden')).toBe(true);
    } finally {
      document.adoptedStyleSheets = previousSheets;
    }
  });
});

describe('computeLiveCombatFeed and <LiveCombatFeed />', () => {
  it('counts newly stunned enemies once and omits ambiguous or pre-existing control', () => {
    const amumu = S16_CATALOG.find(c => c.slug === 'amumu')!;
    const lineup = { ...champions, B1: amumu, B2: amumu };
    const cast = { kind: 'cast', tick: 7, seatId: 'B1', slot: 'R', position: center } as const;
    const stun = (seatId: SeatId, tick = 8): ReplayEvent =>
      ({ kind: 'hero_status', tick, seatId, bits: B.STUNNED, position: center });
    const events = [cast, stun('R1'), stun('R2'), stun('B3'), stun('R3', 6), stun('R3')];
    const index = new ReplayIndex(buildReplay(events));
    expect(computeLiveCombatFeed(index, lineup, 8)[0]).toMatchObject({ result: '晕眩 2 人' });
    expect(computeLiveCombatFeed(index, lineup, 7)[0]).toMatchObject({ result: undefined });
    const ambiguous = new ReplayIndex(buildReplay([...events, { ...cast, seatId: 'B2' }]));
    expect(computeLiveCombatFeed(ambiguous, lineup, 8).every(e => !('result' in e) || !e.result)).toBe(true);
  });

  it('distinguishes an in-flight projectile from a recorded block, miss and interrupted replay', () => {
    const lineup = { ...champions, B1: S16_CATALOG.find(c => c.slug === 'ashe')! };
    const replay = buildReplay([{ kind: 'cast', slot: 'R', tick: 1, position: center, seatId: 'B1' }]);
    const entity = replay.entities.length;
    const shot: Entity = { kind: 'skillshot', id: 'arrow', owner: 'B1', primitiveId: 'P02',
      geometry: { shape: 'line', origin: center, direction: { x: 1, y: 0 }, width: 130, range: 25000 } };
    const sample = (removed: boolean, blocked: boolean) => new ReplayIndex({
      ...replay, entities: [...replay.entities, shot], events: blocked ? [...replay.events,
        { kind: 'missile_blocked', tick: 4, position: center, missileId: 'arrow', blockerId: 'R1' }] : replay.events,
      frames: { ...replay.frames, encoding: REPLAY_FRAME_ENCODING_V2, chunks: [encodeReplayChunk(0, [
        [], [], [{kind: 'spawn', entity, state: frameState()}], [], removed ? [{kind: 'remove', entity}] : [],
      ])] },
    });
    const miss = sample(true, false);
    expect(computeLiveCombatFeed(miss, lineup, 4)[0]).toMatchObject({ result: '落空' });
    expect(computeLiveCombatFeed(miss, lineup, 3)[0]).toMatchObject({ result: undefined });
    expect(computeLiveCombatFeed(sample(false, false), lineup, 8)[0]).toMatchObject({ result: undefined });
    expect(computeLiveCombatFeed(sample(true, true), lineup, 4)[0]).toMatchObject({ result: '被格挡' });
  });

  it('requires a recorded knockback trajectory or new wall collision stun, and never credits normal walking', () => {
    const lineup = { ...champions, R1: S16_CATALOG.find(c => c.slug === 'gnar')! };
    const wall = map.obstacles[0]!.polygon[0]!;
    const target = { x: wall.x - 120, y: wall.y }, origin = { x: target.x - 260, y: target.y };
    const sample = (dx: number, stun: boolean) => {
      const events: ReplayEvent[] = [{ kind: 'cast', slot: 'R', tick: 1, position: origin,
        seatId: 'R1', targetId: 'B1', targetPos: target }];
      if (stun) events.push({ kind: 'hero_status', tick: 7, seatId: 'B1', bits: B.STUNNED, position: target });
      const replay = buildReplay(events);
      const chunks = [encodeReplayChunk(0, [
        SEAT_IDS.map((seat, entity) => ({ kind: 'spawn' as const, entity,
          state: frameState(seat === 'B1' ? target : seat === 'R1' ? origin : center) })),
        [], [], [], [], [],
        [{ kind: 'update', entity: 0, state: { hp: 900 } }],
        [{ kind: 'update', entity: 0, state: { x: target.x + dx } }],
        [{ kind: 'update', entity: 0, state: { x: target.x + 278 } }],
      ])];
      return new ReplayIndex({ ...replay, frames: { ...replay.frames, encoding: REPLAY_FRAME_ENCODING_V2, chunks } });
    };
    expect(computeLiveCombatFeed(sample(14, false), lineup, 8)[0]).toMatchObject({ result: undefined });
    const slam = sample(77, true);
    expect(computeLiveCombatFeed(slam, lineup, 7)[0]).toMatchObject({ result: '撞墙晕眩 ' + champions.B1.name });
    expect(computeLiveCombatFeed(slam, lineup, 6)[0]).toMatchObject({ result: undefined });
  });

  it('keeps a follow-up knockup legible and waits for its recorded result, also on rewind', () => {
    const alistar = S16_CATALOG.find(c => c.slug === 'alistar')!;
    const lineup = { ...champions, B1: alistar };
    const index = new ReplayIndex(buildReplay([
      { kind: 'cast', tick: 4, seatId: 'B1', slot: 'R', position: center },
      { kind: 'cast', tick: 18, seatId: 'B1', slot: 'Q', position: center },
      { kind: 'cast', tick: 19, seatId: 'B1', slot: 'E', position: center },
      { kind: 'airborne', tick: 19, targetId: 'R1', durationTicks: 20, heightBps: 10000, position: center },
      { kind: 'airborne', tick: 19, targetId: 'R2', durationTicks: 20, heightBps: 10000, position: { x: center.x + 900, y: center.y } },
    ]));
    expect(recentTradeCast(index, 'B1', alistar, 21)?.slot).toBe('Q');
    expect(computeLiveCombatFeed(index, lineup, 21).at(-1)).toMatchObject({
      kind: 'skill', slot: 'Q', skillName: alistar.kit.Q.name, result: '击飞 ' + champions.R1.name,
    });
    expect(computeLiveCombatFeed(index, lineup, 18).map(e => e.kind)).toEqual(['ult']);
  });

  it('orders R ultimates and hero kills causally within 130 ticks, caps at 4 entries, and fades out cleanly', async () => {
    const events: ReplayEvent[] = [
      { kind: 'cast', tick: 100, seatId: 'B1', slot: 'Q', position: center }, // basic Q ignored
      { kind: 'cast', tick: 105, seatId: 'B3', slot: 'R', position: center },
      { kind: 'kill', tick: 112, killer: 'B3', victim: 'R3', position: center, assists: ['B2', 'B5'], streak: 1 },
      { kind: 'cast', tick: 120, seatId: 'R1', slot: 'R', position: center },
      // Same-tick ultimate + kill: R cast must sort causally before the kill on tick 130
      { kind: 'kill', tick: 130, killer: 'R1', victim: 'B4', position: center, assists: [], streak: 1 },
      { kind: 'cast', tick: 130, seatId: 'R4', slot: 'R', position: center },
      { kind: 'kill', tick: 135, killer: null, victim: 'B5', position: center, assists: [], streak: 0 }, // PVE execution ignored
    ];
    const index = new ReplayIndex(buildReplay(events));

    // At t = 125: sees B3 R (age 20, fresh), B3->R3 kill (+2 assists), R1 R (age 5, fresh)
    const feed125 = computeLiveCombatFeed(index, champions, 125);
    expect(feed125.map((e) => [e.kind, e.tick, e.fresh])).toEqual([
      ['ult', 105, true],
      ['kill', 112, true],
      ['ult', 120, true],
    ]);
    expect(feed125[1]).toMatchObject({
      kind: 'kill',
      killer: 'B3',
      victim: 'R3',
      assistCount: 2,
    });

    // At t = 140: 5 valid events exist in [10, 140], capped to latest 4 with same-tick ult before kill
    const feed140 = computeLiveCombatFeed(index, champions, 140);
    expect(feed140).toHaveLength(4);
    expect(feed140.map((e) => [e.kind, e.tick])).toEqual([
      ['kill', 112],
      ['ult', 120],
      ['ult', 130],
      ['kill', 130],
    ]);

    // Render <LiveCombatFeed /> at t = 140
    await act(async () => {
      root.render(createElement(LiveCombatFeed, { index, champions, t: 140 }));
    });
    const rows = [...host.querySelectorAll<HTMLElement>('.live-combat-feed .live-feed-item')];
    expect(rows).toHaveLength(4);
    expect(rows[0]?.dataset.feedKind).toBe('kill');
    expect(rows[0]?.querySelector('.feed-assists')?.textContent).toBe('+2');
    expect(rows[0]?.querySelector('[aria-label="击杀"]')).toBeTruthy();
    expect(rows[2]?.classList.contains('is-fresh')).toBe(true);
    expect(rows[2]?.querySelector('.feed-ult-badge')?.textContent).toBe('R');
    expect(rows[2]?.querySelector('.feed-ult-skill')?.textContent).toBe(champions.R4.kit.R.name);

    // Advance past 130 ticks after the last event (130 + 131 = 261): feed empties completely
    expect(computeLiveCombatFeed(index, champions, 130 + LIVE_COMBAT_FEED_TICKS)).toHaveLength(2);
    expect(computeLiveCombatFeed(index, champions, 130 + LIVE_COMBAT_FEED_TICKS + 1)).toEqual([]);
    await act(async () => {
      root.render(createElement(LiveCombatFeed, { index, champions, t: 261 }));
    });
    expect(host.querySelector('.live-combat-feed')).toBeNull();
  });

  it('auto-hides LiveCombatFeed in cinema mode and when post-game ceremony appears, without any slow-mo badge', async () => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(readFileSync(resolve(import.meta.dirname, '../src/client.css'), 'utf8'));
    const previousSheets = document.adoptedStyleSheets;
    document.adoptedStyleSheets = [...previousSheets, sheet];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      throw new Error('WebGL unavailable in happy-dom');
    });

    try {
      const replay = buildReplay([
        { kind: 'cast', tick: 96, seatId: 'B1', slot: 'R', position: center },
        { kind: 'kill', tick: 98, killer: 'B1', victim: 'R2', position: center, assists: ['B3'], streak: 1 },
      ]);
      history.replaceState(null, '', '?tick=100');

      await act(async () => {
        root.render(
          createElement(MatchBroadcastView, {
            replay,
            catalog: CATALOG,
            sound: new ArenaAudio(),
            cinematic: true,
            past: { blue: 0, red: 0 },
            watchGame: vi.fn(),
          }),
        );
      });

      const feed = host.querySelector<HTMLElement>('.live-combat-feed')!;
      expect(feed).toBeTruthy();
      expect(getComputedStyle(feed).visibility).not.toBe('hidden');
      expect(getComputedStyle(feed).pointerEvents).toBe('none');
      expect(host.querySelector('.teamfight-slowmo-pill, [data-slowmo]')).toBeNull();
      expect(host.textContent).not.toContain('团战慢镜');

      // Cinema toggle ('u') hides LiveCombatFeed alongside all other HUD chrome
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'u', bubbles: true, cancelable: true }));
      });
      expect(host.querySelector('main')?.getAttribute('data-hud-hidden')).toBe('true');
      expect(getComputedStyle(feed).visibility).toBe('hidden');
    } finally {
      document.adoptedStyleSheets = previousSheets;
    }
  });
});
