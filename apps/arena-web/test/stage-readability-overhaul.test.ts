// @vitest-environment happy-dom
import { act, createElement, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as T from 'three';
import {
  AlwaysStencilFunc,
  GreaterDepth,
  Mesh,
  MeshBasicMaterial,
  NotEqualStencilFunc,
  ReplaceStencilOp,
  Scene,
  type Vector2,
  WebGLRenderer,
} from 'three';
import {
  encodeReplayChunk,
  pointInPolygon,
  RIFT_MAP_SPEC as map,
  SEAT_IDS,
  sideOf,
  type ReplayEvent,
  type ReplayFrameChange,
  type ReplayFrameState,
  type Vec2,
} from '@arena/protocol';
import { createFamilyRig, FamilyRig } from '@arena/voxkit';
import { bySeat, familyName } from '../src/data/catalog.js';
import { createDemoReplay, type Entity } from '../src/data/demo-replay.js';
import { readHudSeat } from '../src/hud/BottomScoreboard.js';
import { ScreenLabelSolver, WorldOverlay, type WorldOverlayHandle } from '../src/hud/BroadcastHud.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import {
  Battlefield,
  recentTradeCast,
  StageSpacingSolver,
  type StageFrame,
} from '../src/stage/battlefield.js';
import { BroadcastFraming } from '../src/stage/broadcastFraming.js';
import { CombatCues, type CombatNumber } from '../src/stage/combatCues.js';
import { HeroPerformance } from '../src/stage/heroPerformance.js';
import { RiftIslandBuilder } from '../src/stage/island.js';
import { StagePresentation } from '../src/stage/stagePresentation.js';
import { PoseTimeline } from '../src/stage/timeline.js';
import { worldLabelAnchors } from '../src/stage/worldLabels.js';
import { lineup, makeM1Fixture } from './m1-replay-fixture.js';

vi.mock('three', async (original) => ({
  ...(await original<typeof import('three')>()),
  WebGLRenderer: class {
    readonly parameters?: T.WebGLRendererParameters;
    shadowMap = { enabled: false, type: 0, autoUpdate: true, needsUpdate: false, dispose: () => {} };
    extensions = { has: () => false };
    capabilities = { maxSamples: 4 };
    outputColorSpace = '';
    toneMapping = 0;
    toneMappingExposure = 1;
    autoClear = true;
    private pixelRatio = 1;
    constructor(parameters?: T.WebGLRendererParameters) {
      this.parameters = parameters;
    }
    setPixelRatio(value: number) {
      this.pixelRatio = value;
    }
    getPixelRatio() {
      return this.pixelRatio;
    }
    getSize(target: Vector2) {
      return target.set(1280, 720);
    }
    setSize() {}
    setRenderTarget() {}
    render() {}
    dispose() {}
    forceContextLoss() {}
  },
}));

const demo = createDemoReplay();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const center = map.center;
const frameState = (overrides: Partial<ReplayFrameState> = {}): ReplayFrameState => ({
  ...center,
  hp: 1000,
  shield: 0,
  mana: 200,
  headingDeg: 0,
  pose: 'idle',
  ...overrides,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('in-world dual identity, Q/W/E trade cast pills and 4-color damage numbers', () => {
  it('renders weapon crest, model family + LoL champion name, and recent Q/W/E cast pills without overriding R', async () => {
    const customLineup = {
      ...lineup,
      B1: lineup.B1, // 德莱厄斯
      B3: lineup.B3, // 奥莉安娜
    };
    const events: ReplayEvent[] = [
      { kind: 'cast', tick: 10, seatId: 'B1', slot: 'Q', position: center, targetId: 'R1' },
      { kind: 'cast', tick: 14, seatId: 'B3', slot: 'W', position: center },
      { kind: 'cast', tick: 30, seatId: 'B1', slot: 'R', position: center, targetId: 'R1' },
      { kind: 'cast', tick: 34, seatId: 'B1', slot: 'E', position: center, targetId: 'R1' },
    ];
    const entities: Entity[] = SEAT_IDS.map((id) => ({ id, kind: 'hero', seatId: id }));
    const chunks = [
      encodeReplayChunk(0, [
        SEAT_IDS.map((_, entity) => ({
          kind: 'spawn' as const,
          entity,
          state: frameState({ x: center.x + entity * 180 }),
        })),
      ]),
    ];
    const index = new ReplayIndex({
      ...demo,
      entities,
      events,
      highlights: [],
      frames: { ...demo.frames, chunks },
    });

    expect(recentTradeCast(index, 'B1', customLineup.B1, 15)).toMatchObject({
      seat: 'B1',
      slot: 'Q',
      skillName: customLineup.B1.kit.Q.name,
      age: 5,
    });
    expect(recentTradeCast(index, 'B1', customLineup.B1, 23)).toBeUndefined();
    // At tick 36, R (tick 30, age 6 < 36) suppresses E (tick 34).
    expect(recentTradeCast(index, 'B1', customLineup.B1, 36)).toBeUndefined();

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const overlayRef = createRef<WorldOverlayHandle>();
    const presentation = new StagePresentation(index, customLineup);

    const renderAt = async (tick: number) => {
      const states = index.frame(tick);
      const score = index.score(tick);
      const seats = bySeat((id) => ({
        ...readHudSeat(index, id, customLineup[id], states[index.heroes[id]], score.kda[id], tick),
        streak: 0,
        bounty: 0,
      }));
      await act(async () => {
        root.render(createElement(WorldOverlay, { ref: overlayRef, index, seats, tick }));
      });
      const wrapper = host.querySelector<HTMLDivElement>('.world-labels')!;
      Object.defineProperties(wrapper, {
        clientWidth: { value: 1280, configurable: true },
        clientHeight: { value: 720, configurable: true },
      });
      const sampled = presentation.sample(tick, 1 / 60, 'aerial', 'B1', states, 1280, 720);
      const stageFrame: StageFrame = { ...sampled.overlay, frustum: [] };
      overlayRef.current!.paint(stageFrame, tick, 1 / 60, 0);
      return stageFrame;
    };

    try {
      await renderAt(15);
      const b1Label = host.querySelector<HTMLElement>('.world-label[data-seat="B1"]')!;
      const b3Label = host.querySelector<HTMLElement>('.world-label[data-seat="B3"]')!;
      expect(b1Label.querySelector('.weapon-crest svg')).toBeTruthy();
      expect(b1Label.querySelector('.world-name')?.textContent).toBe(
        `${familyName(index.replay.header.roster.B1.family)} · 德莱厄斯`,
      );
      expect(b3Label.querySelector('.world-name')?.textContent).toBe(
        `${familyName(index.replay.header.roster.B3.family)} · 奥莉安娜`,
      );

      const b1Pill = b1Label.querySelector<HTMLElement>('.skill-cast-pill')!;
      const b3Pill = b3Label.querySelector<HTMLElement>('.skill-cast-pill')!;
      expect(b1Pill.dataset.slot).toBe('Q');
      expect(b1Pill.textContent).toBe(`Q · ${customLineup.B1.kit.Q.name}`);
      expect(b3Pill.dataset.slot).toBe('W');
      expect(b3Pill.textContent).toBe(`W · ${customLineup.B3.kit.W.name}`);

      // Advance past 13 ticks for Q (10 + 13 = 23): Q expires while W (14 + 9 = 23 < 27) stays active.
      await renderAt(23);
      expect(b1Pill.textContent).toBe('');
      expect(b1Pill.dataset.slot).toBe('');
      expect(b3Pill.dataset.slot).toBe('W');

      // At tick 36, B1 shows ultimate R callout and suppresses E pill.
      await renderAt(36);
      expect(b1Label.querySelector('.ultimate-callout')?.textContent).toBe(`R · ${customLineup.B1.kit.R.name}`);
      expect(b1Pill.textContent).toBe('');

      // Check updated anchor widths (96 normal, 108 ult callout, 68 compact).
      const sampledAt36 = await renderAt(36);
      const anchors = worldLabelAnchors(sampledAt36);
      expect(anchors.find((a) => a.id === 'B1')?.width).toBe(108);
      expect(anchors.find((a) => a.id === 'B3')?.width).toBe(96);
      const clumped = new ScreenLabelSolver().layout(
        SEAT_IDS.map((id) => ({ id, x: 400, y: 300, width: 96, height: 23, hero: true })),
        1280,
        720,
        50,
        1 / 60,
      );
      expect(clumped.every((box) => box.compact && box.width === 68)).toBe(true);

      // Verify Q/W/E skillCallouts add +18 extraHeight and clamp near y=0 so .skill-cast-pill never clips off-screen
      const sampledAt15 = await renderAt(15);
      const pillAnchors = worldLabelAnchors(sampledAt15);
      const b1WithPill = pillAnchors.find((a) => a.id === 'B1')!;
      const b2WithoutPill = pillAnchors.find((a) => a.id === 'B2')!;
      expect(b1WithPill.extraHeight! - b2WithoutPill.extraHeight!).toBe(18);
      expect(b1WithPill.height - b2WithoutPill.height).toBe(18);

      const topEdgePlaced = new ScreenLabelSolver().layout(
        [{ ...b1WithPill, x: 320, y: 6 }],
        1280,
        720,
        15,
        1 / 60,
      );
      expect(topEdgePlaced[0]!.y - topEdgePlaced[0]!.height).toBeGreaterThanOrEqual(2);

      // Verify StagePresentation.sample invokes CombatCues.sample only ONCE per frame across all 10 layered heroes
      const cuesSpy = vi.spyOn(presentation.cues, 'sample');
      presentation.sample(15, 1 / 60, 'aerial', 'B1', index.frame(15), 1280, 720);
      expect(cuesSpy).toHaveBeenCalledTimes(1);
      cuesSpy.mockRestore();
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it('binds data-damage-style (physical, magic, true, crit) on floating combat numbers', async () => {
    const entities: Entity[] = SEAT_IDS.map((id) => ({ id, kind: 'hero', seatId: id }));
    const chunks = [encodeReplayChunk(0, [SEAT_IDS.map((_, entity) => ({ kind: 'spawn' as const, entity, state: frameState() }))])];
    const index = new ReplayIndex({ ...demo, entities, events: [], highlights: [], frames: { ...demo.frames, chunks } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const overlayRef = createRef<WorldOverlayHandle>();
    const states = index.frame(0);
    const score = index.score(0);
    const seats = bySeat((id) => ({
      ...readHudSeat(index, id, lineup[id], states[index.heroes[id]], score.kda[id], 0),
      streak: 0,
      bounty: 0,
    }));

    try {
      await act(async () => {
        root.render(createElement(WorldOverlay, { ref: overlayRef, index, seats, tick: 0 }));
      });
      const wrapper = host.querySelector<HTMLDivElement>('.world-labels')!;
      Object.defineProperties(wrapper, {
        clientWidth: { value: 1280, configurable: true },
        clientHeight: { value: 720, configurable: true },
      });
      const presentation = new StagePresentation(index, lineup);
      const base = presentation.sample(0, 1 / 60, 'aerial', 'B1', states, 1280, 720).overlay;
      type StyledNumber = CombatNumber & { x: number; y: number; visible: boolean; progress: number; damageStyle?: string };
      const numbers: StyledNumber[] = [
        { id: 'n0', tick: 0, position: center, kind: 'damage', amount: 120, major: false, x: 200, y: 220, visible: true, progress: 0.1 },
        { id: 'n1', tick: 0, position: center, kind: 'damage', amount: 240, major: false, damageStyle: 'magic', x: 320, y: 220, visible: true, progress: 0.1 },
        { id: 'n2', tick: 0, position: center, kind: 'damage', amount: 185, major: false, damageStyle: 'true', x: 440, y: 220, visible: true, progress: 0.1 },
        { id: 'n3', tick: 0, position: center, kind: 'damage', amount: 510, major: true, x: 560, y: 220, visible: true, progress: 0.1 },
      ];
      overlayRef.current!.paint({ ...base, numbers, frustum: [] }, 0, 1 / 60, 0);

      const domNumbers = [...host.querySelectorAll<HTMLElement>('.combat-number')].slice(0, 4);
      expect(domNumbers.map((el) => [el.dataset.damageStyle, el.textContent])).toEqual([
        ['physical', '−120'],
        ['magic', '−240'],
        ['true', '−185'],
        ['crit', '−510'],
      ]);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});

describe('StageSpacingSolver obstacle/cliff clamping and skirmish framing', () => {
  it('never pushes displaced heroes or minions inside any RIFT_MAP_SPEC obstacle or outside lowland', () => {
    const pair: Entity[] = [
      { id: 'B1', kind: 'hero', seatId: 'B1' },
      { id: 'R1', kind: 'hero', seatId: 'R1' },
      { id: 'm1', kind: 'minion', side: 'blue', lane: 'top', minionKind: 'melee' },
    ];

    const inAnyObstacle = (p: Vec2) => map.obstacles.some((o) => pointInPolygon(p, o.polygon));
    let testedObstacles = 0;

    for (const obs of map.obstacles) {
      const centroid = obs.polygon.reduce(
        (acc, v) => ({ x: acc.x + v.x / obs.polygon.length, y: acc.y + v.y / obs.polygon.length }),
        { x: 0, y: 0 },
      );
      let chosen: { spawn: Vec2; dir: Vec2 } | undefined;
      for (let eIdx = 0; eIdx < obs.polygon.length; eIdx++) {
        const a = obs.polygon[eIdx]!, b = obs.polygon[(eIdx + 1) % obs.polygon.length]!;
        const mx = (a.x + b.x) * 0.5, my = (a.y + b.y) * 0.5;
        for (const sign of [1, -1] as const) {
          const ox = (mx - centroid.x) * sign, oy = (my - centroid.y) * sign;
          const len = Math.hypot(ox, oy) || 1;
          const dir = { x: ox / len, y: oy / len };
          const s0 = { x: mx + dir.x * 65, y: my + dir.y * 65 };
          const s1 = { x: s0.x + dir.x * 20, y: s0.y + dir.y * 20 };
          const s2 = { x: s0.x + dir.x * 10, y: s0.y + dir.y * 10 };
          if (
            [s0, s1, s2].every((p) => pointInPolygon(p, map.lowland.polygon) && !inAnyObstacle(p))
          ) {
            chosen = { spawn: s0, dir };
            break;
          }
        }
        if (chosen) break;
      }
      expect(chosen, `walkable corridor edge for ${obs.id}`).toBeDefined();
      testedObstacles++;
      const { spawn, dir } = chosen!;

      const solver = new StageSpacingSolver();
      for (let tick = 0; tick < 5; tick++) {
        const states = [
          frameState(spawn),
          frameState({ x: spawn.x + dir.x * 20, y: spawn.y + dir.y * 20 }),
          frameState({ x: spawn.x + dir.x * 10, y: spawn.y + dir.y * 10 }),
        ];
        const drawn = solver.stagePositions(states, pair, tick, 1 / 60);
        for (const s of drawn) {
          expect(s).toBeDefined();
          for (const check of map.obstacles) {
            expect(pointInPolygon(s!, check.polygon), `${check.id} at tick ${tick}`).toBe(false);
          }
          expect(pointInPolygon(s!, map.lowland.polygon)).toBe(true);
        }
      }
    }
    expect(testedObstacles).toBe(map.obstacles.length);

    // Also verify cliff edge clamping near lowland boundary [0, 900] -> [900, 0].
    const cliffSpot = { x: 480, y: 480 };
    expect(pointInPolygon(cliffSpot, map.lowland.polygon)).toBe(true);
    const cliffSolver = new StageSpacingSolver();
    const cliffDrawn = cliffSolver.stagePositions(
      [frameState(cliffSpot), frameState({ x: 510, y: 510 })],
      pair.slice(0, 2),
      0,
      1 / 60,
    );
    for (const s of cliffDrawn) {
      expect(pointInPolygon(s!, map.lowland.polygon)).toBe(true);
    }
  });

  it('frames a solo skirmish at 6.8', () => {
    const entities: Entity[] = [{ id: 'B1', kind: 'hero', seatId: 'B1' }];
    const chunks = [encodeReplayChunk(0, [[{ kind: 'spawn', entity: 0, state: frameState({ pose: 'attack' }) }]])];
    const index = new ReplayIndex({
      ...demo,
      entities,
      events: [{ kind: 'cast', tick: 250, seatId: 'B1', slot: 'Q', position: center }],
      highlights: [],
      frames: { ...demo.frames, chunks },
    });
    const framing = new BroadcastFraming(index, new CombatCues(index), lineup);
    const view = framing.sample(250, 0, 'auto', 'B1', [frameState({ pose: 'attack' })]);
    expect(view.cameraDist).toBeCloseTo(6.8, 3);
  });
});

describe('Battlefield scales, shadow maps, layered hit recoil and depth-occluded X-ray hero silhouettes', () => {
  it('releases the partial rig, terrain and renderer when equipping a hero fails during construction', () => {
    const rig = vi.spyOn(FamilyRig.prototype, 'dispose'), terrain = vi.spyOn(RiftIslandBuilder.prototype, 'dispose');
    const renderer = vi.spyOn(WebGLRenderer.prototype, 'dispose');
    vi.spyOn(FamilyRig.prototype, 'equipWeapon').mockImplementationOnce(() => { throw Error('weapon unavailable'); });
    expect(() => new Battlefield(document.createElement('canvas'), new ReplayIndex(demo), lineup, () => {}))
      .toThrow('weapon unavailable');
    expect(rig).toHaveBeenCalledOnce();
    expect(terrain).toHaveBeenCalledOnce();
    expect(renderer).toHaveBeenCalledOnce();
  });
  it('renders aerial scales with low resolution structure shadows, contact-only heroes and X-ray silhouettes', () => {
    const entities: Entity[] = [
      ...SEAT_IDS.map((id): Entity => ({ id, kind: 'hero', seatId: id })),
      { id: 'dragon-1', kind: 'monster', campId: 'dragon', monsterKind: 'elemental_dragon' },
      { id: 'red-1', kind: 'monster', campId: 'blue-red_buff', monsterKind: 'red_buff' },
      { id: 'ori-ball', kind: 'summon', owner: 'B3', summonKind: 'beacon' },
      { id: 'blue-mid-outer', kind: 'structure' },
      { id: 'control-1', kind: 'ward', owner: 'B1' },
      { id: 'beacon-1', kind: 'summon', owner: 'B1', summonKind: 'beacon' },
    ];
    const spawns: ReplayFrameChange[] = entities.map((_, entity) => ({
      kind: 'spawn',
      entity,
      state: frameState({ x: center.x + (entity - 6) * 140, y: center.y }),
    }));
    const index = new ReplayIndex({
      ...demo,
      entities,
      companions: [{ id: 'ori-ball', owner: 'B3', companionKind: 'orb' }],
      events: [],
      highlights: [],
      frames: { ...demo.frames, chunks: [encodeReplayChunk(0, [spawns])] },
    });

    const renderSpy = vi.spyOn(WebGLRenderer.prototype, 'render');
    const canvas = document.createElement('canvas');
    Object.defineProperties(canvas, { clientWidth: { value: 1280 }, clientHeight: { value: 720 } });
    const stage = new Battlefield(canvas, index, lineup, () => {});

    try {
      stage.draw(0, 1 / 60, 'aerial', 'B1', index.frame(0));
      const rendererInstance = renderSpy.mock.contexts.at(-1) as WebGLRenderer & {
        toneMappingExposure: number;
        shadowMap: { enabled: boolean };
        parameters?: T.WebGLRendererParameters;
      };
      expect(rendererInstance.toneMappingExposure).toBeCloseTo(0.82);
      expect(rendererInstance.shadowMap.enabled).toBe(true);
      expect(rendererInstance.shadowMap.type).toBe(T.PCFShadowMap);
      expect(rendererInstance.shadowMap.autoUpdate).toBe(false);
      expect(rendererInstance.parameters?.stencil).toBe(true);

      const scene = renderSpy.mock.lastCall![0] as Scene;
      const sun = scene.children.find((obj): obj is T.DirectionalLight => obj instanceof T.DirectionalLight)!;
      expect(sun.castShadow).toBe(true);
      expect(sun.shadow.mapSize.toArray()).toEqual([512, 512]);

      const b1Family = index.replay.header.roster.B1.family;
      const heroRoot = scene.children.find((obj) => obj.name === b1Family)!;
      expect(heroRoot.scale.x).toBeCloseTo(0.28);
      expect(heroRoot.getObjectByName('weaponSocket')?.scale.x).toBeCloseTo(1.18);
      expect(heroRoot.getObjectByName('weaponSocketL')?.scale.x).toBeCloseTo(1.18);

      // Epic monster (0.54), camp monster (0.44), and non-shadow companion (0.35) scales.
      const dragonRig = scene.children.find((obj) => Math.abs(obj.scale.x - 0.54) < 1e-6);
      const campRig = scene.children.find((obj) => Math.abs(obj.scale.x - 0.44) < 1e-6);
      const companionRig = scene.children.find((obj) => obj.userData.entityId === 'ori-ball');
      expect(dragonRig).toBeTruthy();
      expect(campRig).toBeTruthy();
      expect(companionRig?.scale.x).toBeCloseTo(0.35);

      // Verify all 10 X-ray occlusion silhouettes exist with team colors and GreaterDepth + stencil guard.
      for (const seat of SEAT_IDS) {
        const sil = scene.getObjectByName('hero-silhouette-' + seat) as T.Group | undefined;
        expect(sil, `silhouette for ${seat}`).toBeDefined();
        expect(sil!.visible).toBe(true);
        const parts = sil!.children.filter((c): c is Mesh<T.BufferGeometry, MeshBasicMaterial> => c instanceof Mesh);
        expect(parts.length).toBeGreaterThan(0);
        const mat = parts[0]!.material;
        expect(parts[0]!.renderOrder).toBe(12);
        expect(mat.depthFunc).toBe(GreaterDepth);
        expect(mat.depthWrite).toBe(false);
        expect(mat.transparent).toBe(true);
        expect(mat.opacity).toBeCloseTo(0.45);
        expect(mat.color.getHex()).toBe(sideOf(seat) === 'blue' ? 0xbae6fd : 0xfecdd3);
        expect(mat.stencilWrite).toBe(true);
        expect(mat.stencilFuncMask).toBe(0x01);
        expect(mat.stencilWriteMask).toBe(0x01);
        expect(mat.stencilFunc).toBe(NotEqualStencilFunc);
        expect(mat.stencilZPass).toBe(ReplaceStencilOp);
      }

      // Hero mesh materials write stencilRef = 1 at renderOrder = 2 AFTER turrets/structures (renderOrder = 0).
      let heroMeshChecked = false;
      heroRoot.traverse((node) => {
        if (node instanceof Mesh) {
          expect(node.castShadow).toBe(false);
          expect(node.receiveShadow).toBe(false);
          expect(node.renderOrder).toBe(2);
          if (node.parent?.name !== 'baseRing' && !node.name.startsWith('expression-')) {
            const mat = Array.isArray(node.material) ? node.material[0]! : node.material;
            expect(mat.stencilWrite).toBe(true);
            expect(mat.stencilRef).toBe(1);
            expect(mat.stencilFunc).toBe(AlwaysStencilFunc);
            heroMeshChecked = true;
          }
        }
      });
      expect(heroMeshChecked).toBe(true);

      const turretRoot = scene.children.find((obj) => Math.abs(obj.scale.x - 0.56) < 1e-6)!;
      expect(turretRoot).toBeDefined();
      turretRoot.traverse((node) => {
        if (node instanceof Mesh) {
          expect(node.renderOrder).toBe(0);
          expect(node.castShadow).toBe(true);
          expect(node.receiveShadow).toBe(true);
        }
      });

      // Dead heroes hide their silhouette immediately.
      const deadFrame = index.frame(0).slice();
      deadFrame[index.heroes.B1] = frameState({ hp: 0, pose: 'dead' });
      const expired = ['blue-control', 'blue-beacon'].map(name => {
        const root = scene.getObjectByName(name)!;
        const part = root.getObjectByName('ward-housing') as Mesh;
        const material = Array.isArray(part.material) ? part.material[0]! : part.material;
        return { name, root, material: vi.spyOn(material, 'dispose'), geometry: vi.spyOn(part.geometry, 'dispose') };
      });
      deadFrame[index.ids.get('control-1')!] = undefined;
      deadFrame[index.ids.get('beacon-1')!] = frameState({ hp: 0, pose: 'dead' });
      stage.draw(15, 1 / 60, 'aerial', 'B1', deadFrame);
      expect(scene.getObjectByName('hero-silhouette-B1')?.visible).toBe(false);
      for (const actor of expired) {
        expect(actor.root.parent).toBeNull();
        expect(actor.material).toHaveBeenCalledOnce();
        expect(actor.geometry).toHaveBeenCalledOnce();
      }
      stage.resetPresentation();
      stage.draw(0, 1 / 60, 'aerial', 'B1', index.frame(0));
      for (const { name, root } of expired) {
        expect(scene.getObjectByName(name)).toBeDefined();
        expect(scene.getObjectByName(name)).not.toBe(root);
      }
    } finally {
      stage.dispose();
    }
  });

  it('compacts Nexus (0.50), Gate Turret (0.42), and Inhibitor (0.38) scales, separates heroes outside live structure cores, and fades upper crystal + fountain arch mid-match', () => {
    const blueNexusSite = map.structures.find((s) => s.id === 'blue-nexus')!;
    const redNexusSite = map.structures.find((s) => s.id === 'red-nexus')!;
    const blueCrystalSite = map.structures.find((s) => s.id === 'blue-mid-crystal')!;
    const blueGateSite = map.structures.find((s) => s.id === 'blue-gate-1')!;
    const entities: Entity[] = [
      ...SEAT_IDS.map((id): Entity => ({ id, kind: 'hero', seatId: id })),
      { id: 'blue-nexus', kind: 'structure' },
      { id: 'red-nexus', kind: 'structure' },
      { id: 'blue-mid-crystal', kind: 'structure' },
      { id: 'blue-gate-1', kind: 'structure' },
    ];
    const spawns: ReplayFrameChange[] = entities.map((e, entity) => ({
      kind: 'spawn',
      entity,
      state: frameState(
        e.kind === 'structure'
          ? map.structures.find((s) => s.id === e.id)!.position
          : { x: center.x + entity * 90, y: center.y },
      ),
    }));
    const index = new ReplayIndex({
      ...demo,
      entities,
      events: [],
      highlights: [],
      frames: { ...demo.frames, chunks: [encodeReplayChunk(0, [spawns])] },
    });
    const renderSpy = vi.spyOn(WebGLRenderer.prototype, 'render');
    const canvas = document.createElement('canvas');
    Object.defineProperties(canvas, { clientWidth: { value: 1280 }, clientHeight: { value: 720 } });
    const stage = new Battlefield(canvas, index, lineup, () => {});
    try {
      const midGameTick = 6000;
      const clearFrame = index.frame(0).slice();
      stage.pan(blueNexusSite.position);
      stage.draw(midGameTick, 1 / 60, 'free', 'B1', clearFrame);
      const scene = renderSpy.mock.lastCall![0] as Scene;
      const blueNexus = scene.getObjectByName('blue-nexus')!;
      const redNexus = scene.getObjectByName('red-nexus')!;
      const blueCrystal = scene.getObjectByName('blue-mid-crystal')!;
      const blueGate = scene.getObjectByName('blue-gate-1')!;
      const blueArch = scene.getObjectByName('blue-fountain-arch') as T.InstancedMesh<T.BoxGeometry, T.MeshStandardMaterial>;
      const redArch = scene.getObjectByName('red-fountain-arch') as T.InstancedMesh<T.BoxGeometry, T.MeshStandardMaterial>;

      expect(blueNexus.scale.x).toBeCloseTo(0.50);
      expect(redNexus.scale.x).toBeCloseTo(0.50);
      expect(blueCrystal.scale.x).toBeCloseTo(0.38);
      expect(blueGate.scale.x).toBeCloseTo(0.42);
      expect(blueGateSite).toBeDefined();

      const meshOpacity = (root: T.Object3D, partName: string) => {
        const mesh = root.getObjectByName(partName) as Mesh;
        const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as T.MeshStandardMaterial;
        return {
          opacity: mat.opacity,
          transparent: mat.transparent,
          depthWrite: mat.depthWrite,
          emissiveIntensity: mat.emissiveIntensity,
        };
      };

      expect(meshOpacity(blueNexus, 'faceted-core')).toMatchObject({ opacity: 1, transparent: false, depthWrite: true });
      expect(blueArch.material.opacity).toBe(1);

      // Move B1 into the northern (-Z) rear blind-spot behind Blue Nexus, R1 inside Red Nexus, B3 behind Blue Inhibitor.
      const occludedFrame = clearFrame.slice();
      occludedFrame[index.heroes.B1] = frameState({ x: blueNexusSite.position.x, y: blueNexusSite.position.y + 760 });
      occludedFrame[index.heroes.R1] = frameState({ x: redNexusSite.position.x + 20, y: redNexusSite.position.y + 20 });
      occludedFrame[index.heroes.B3] = frameState({ x: blueCrystalSite.position.x, y: blueCrystalSite.position.y + 420 });

      stage.pan(blueNexusSite.position);
      stage.draw(midGameTick + 60, 0, 'free', 'B1', occludedFrame);
      expect(meshOpacity(blueNexus, 'sandstone-foundation')).toMatchObject({ transparent: true, depthWrite: false });
      expect(meshOpacity(blueNexus, 'sandstone-foundation').opacity).toBeCloseTo(0.14, 2);
      expect(meshOpacity(blueNexus, 'four-guardian-pillars')).toMatchObject({ transparent: true, depthWrite: false });
      expect(meshOpacity(blueNexus, 'four-guardian-pillars').opacity).toBeCloseTo(0.14, 2);
      expect(meshOpacity(blueNexus, 'faceted-core')).toMatchObject({ transparent: true, depthWrite: false });
      expect(meshOpacity(blueNexus, 'faceted-core').opacity).toBeCloseTo(0.14, 2);
      expect(meshOpacity(blueNexus, 'faceted-core').emissiveIntensity).toBeGreaterThanOrEqual(0.38);
      expect(blueArch.material.opacity).toBeCloseTo(0.14, 2);
      expect(redArch.material.opacity).toBeCloseTo(0.14, 2);

      stage.pan(redNexusSite.position);
      stage.draw(midGameTick + 120, 0, 'free', 'R1', occludedFrame);
      expect(meshOpacity(redNexus, 'sandstone-foundation').opacity).toBeCloseTo(0.14, 2);
      expect(meshOpacity(redNexus, 'four-guardian-pillars').opacity).toBeCloseTo(0.14, 2);

      stage.pan(blueCrystalSite.position);
      stage.draw(midGameTick + 180, 0, 'free', 'B3', occludedFrame);
      expect(meshOpacity(blueCrystal, 'sandstone-foundation').opacity).toBeCloseTo(0.18, 2);
      expect(meshOpacity(blueCrystal, 'octagonal-altar').opacity).toBeCloseTo(0.18, 2);

      // Heroes clear out -> upper crystal and fountain arches restore cleanly to opaque 1.0.
      stage.pan(blueNexusSite.position);
      stage.draw(midGameTick + 300, 0, 'free', 'B1', clearFrame);
      expect(meshOpacity(blueNexus, 'faceted-core')).toMatchObject({ opacity: 1, transparent: false, depthWrite: true });
      expect(blueArch.material.opacity).toBe(1);
      expect(blueArch.material.transparent).toBe(false);
      expect(redArch.material.opacity).toBe(1);
    } finally {
      stage.dispose();
    }
  });

  it('jolts rig body backward and nudges root when layered action carries optional recoil', () => {
    const fixture = makeM1Fixture();
    const index = new ReplayIndex(fixture.replay);
    const states = index.frame(11);
    const baseAction = new PoseTimeline(index).layered('B1', lineup.B1, 11, 1 / 60, states[0]!, states, 0, 0)!;
    const scene = new Scene();
    const rig = createFamilyRig('claude');
    rig.equipWeapon(lineup.B1.weaponId, lineup.B1.class);
    const perf = new HeroPerformance(rig, scene, index, 'B1', lineup.B1);

    try {
      rig.root.position.set(1, 0, 2);
      rig.root.rotation.y = 0;
      perf.draw(baseAction, true, true);
      const baseRotX = rig.body.rotation.x;
      const baseZ = rig.root.position.z;

      rig.root.position.set(1, 0, 2);
      rig.root.rotation.y = 0;
      const withRecoil = Object.assign({}, baseAction, { recoil: 0.75 });
      perf.draw(withRecoil, true, true);
      const firstRotX = rig.body.rotation.x;
      const firstPos = rig.root.position.clone();
      expect(firstRotX).toBeCloseTo(baseRotX - 0.24 * 0.75, 5);
      expect(firstPos.z).toBeCloseTo(baseZ - 0.032 * 0.75, 5);

      // 5 consecutive paused/stepTo redraws at the same timeSec (jumped = false, elapsed = 0) must stay 100% idempotent!
      for (let repeat = 0; repeat < 5; repeat++) {
        rig.root.position.set(1, 0, 2);
        rig.root.rotation.y = 0;
        perf.draw(withRecoil, false, true);
        expect(rig.body.rotation.x).toBeCloseTo(firstRotX, 6);
        expect(rig.root.position.x).toBeCloseTo(firstPos.x, 6);
        expect(rig.root.position.y).toBeCloseTo(firstPos.y, 6);
        expect(rig.root.position.z).toBeCloseTo(firstPos.z, 6);
      }
    } finally {
      perf.dispose();
      rig.dispose();
    }
  });
});
