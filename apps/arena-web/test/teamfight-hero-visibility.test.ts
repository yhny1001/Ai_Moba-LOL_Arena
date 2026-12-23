// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as T from 'three';
import { Scene, type Vector2, WebGLRenderer } from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {
  encodeReplayChunk,
  RIFT_MAP_SPEC as map,
  SEAT_IDS,
  type ReplayEvent,
  type ReplayFrameChange,
  type ReplayFrameState,
  type SeatId,
} from '@arena/protocol';
import { FamilyRig } from '@arena/voxkit';
import { createDemoReplay, type Entity } from '../src/data/demo-replay.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { Battlefield, computeDirectorZoomOffset, heroHitFlash, heroStageScale } from '../src/stage/battlefield.js';
import { BroadcastFraming } from '../src/stage/broadcastFraming.js';
import { CombatCues } from '../src/stage/combatCues.js';
import { frameEngagement } from '../src/stage/timeline.js';
import { lineup } from './m1-replay-fixture.js';

const hasFloatBuffer = vi.hoisted(() => vi.fn(() => false));

vi.mock('three', async (original) => ({
  ...(await original<typeof import('three')>()),
  WebGLRenderer: class {
    readonly parameters?: T.WebGLRendererParameters;
    shadowMap = { enabled: false, type: 0, autoUpdate: true, needsUpdate: false, dispose: () => {} };
    extensions = { has: hasFloatBuffer };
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
  hasFloatBuffer.mockReturnValue(false);
  vi.restoreAllMocks();
});

describe('heroStageScale & multi-frame transform gear scale safety', () => {
  it('holds 0.28 in close laning shots (<= 7.2m) and scales smoothly up to 0.28 * 1.24 at 15m+', () => {
    expect(heroStageScale(5.2)).toBeCloseTo(0.28, 6);
    expect(heroStageScale(6.8)).toBeCloseTo(0.28, 6);
    expect(heroStageScale(7.2)).toBeCloseTo(0.28, 6);
    expect(heroStageScale(11.1)).toBeCloseTo(0.28 * 1.12, 5);
    expect(heroStageScale(15.0)).toBeCloseTo(0.28 * 1.24, 6);
    expect(heroStageScale(17.2)).toBeCloseTo(0.28 * 1.24, 6);
  });

  it('holds lane scale through a 5v5 fight and applies the World Ender multiplier only once across 40+ frames', () => {
    const entities: Entity[] = SEAT_IDS.map((id) => ({ id, kind: 'hero', seatId: id }));
    // lineup.R1 is Aatrox ('aatrox'), whose transform activates 'aatrox_wings' (+22% gearScale = 1.22x).
    const events: ReplayEvent[] = [
      { kind: 'transform', tick: 4, seatId: 'R1', formId: 'world_ender', active: true, position: center },
      { kind: 'transform', tick: 45, seatId: 'R1', formId: 'world_ender', active: false, position: center },
      ...SEAT_IDS.map((seatId, idx): ReplayEvent => ({
        kind: 'cast',
        tick: 8,
        seatId,
        slot: idx % 2 === 0 ? 'R' : 'Q',
        position: center,
        targetId: idx < 5 ? 'R1' : 'B1',
      })),
    ];
    const spawns: ReplayFrameChange[] = SEAT_IDS.map((_, entity) => ({
      kind: 'spawn',
      entity,
      state: frameState({
        x: center.x + (entity < 5 ? -720 : 720),
        y: center.y + ((entity % 5) - 2) * 320,
        pose: 'attack',
      }),
    }));
    const index = new ReplayIndex({
      ...demo,
      entities,
      events,
      highlights: [],
      frames: {
        ...demo.frames,
        chunks: [encodeReplayChunk(0, [spawns, ...Array.from({ length: 60 }, () => [])])],
      },
    });

    const renderSpy = vi.spyOn(WebGLRenderer.prototype, 'render');
    const canvas = document.createElement('canvas');
    Object.defineProperties(canvas, { clientWidth: { value: 1280 }, clientHeight: { value: 720 } });
    const stage = new Battlefield(canvas, index, lineup, () => {});

    try {
      let lastDrawnDist = 0;
      // Render 40 consecutive frames (including active wing ramp-up, full 1.22x plateau, and paused duplicate ticks).
      for (let step = 0; step < 40; step++) {
        const tick = 10 + Math.floor(step / 2) * 0.5;
        const dt = step % 2 === 0 ? 1 / 60 : 0;
        const drawn = stage.draw(tick, dt, 'auto', 'B1', index.frame(tick), {
          cinematic: true,
          cinematicStrength: 0,
          playing: true,
        });
        lastDrawnDist = drawn.cameraDist;
      }

      expect(lastDrawnDist).toBeCloseTo(6.8);
      const expectedBase = heroStageScale(lastDrawnDist);
      expect(expectedBase).toBeCloseTo(0.28);

      const scene = renderSpy.mock.lastCall![0] as Scene;
      const b1Root = scene.getObjectByName(index.replay.header.roster.B1.family)!;
      const r1Root = scene.getObjectByName(index.replay.header.roster.R1.family)!;

      // Mirrored clusters shrink equally. The gear multiplier must still apply only once.
      expect(b1Root.scale.x).toBeGreaterThanOrEqual(expectedBase * .89);
      expect(b1Root.scale.x).toBeLessThan(expectedBase);
      expect(r1Root.scale.x).toBeCloseTo(b1Root.scale.x * 1.22, 4);
      expect(r1Root.scale.x).toBeLessThan(0.45);

      // After World Ender ends both mirrored heroes use the same untransformed scale.
      const postTransform = stage.draw(56, 1 / 60, 'auto', 'B1', index.frame(56), {
        cinematic: true,
        cinematicStrength: 0,
        playing: true,
      });
      expect(r1Root.scale.x).toBeCloseTo(b1Root.scale.x, 4);
      expect(r1Root.scale.x).toBeGreaterThanOrEqual(heroStageScale(postTransform.cameraDist) * .89);

      // resetPresentation restores all hero root scales back to 0.28.
      stage.resetPresentation();
      expect(b1Root.scale.x).toBeCloseTo(0.28, 6);
      expect(r1Root.scale.x).toBeCloseTo(0.28, 6);
    } finally {
      stage.dispose();
    }
  });
});

describe('restrained teamfight hitFlash & dynamic Bloom glow suppression', () => {
  it('keeps pure heroHitFlash at 0.72 while attenuating live Battlefield hitFlash and death flash in high-heat teamfights', () => {
    expect(heroHitFlash(1, { damage: 240, maxHp: 1000 })).toBeCloseTo(0.72, 6);

    const entities: Entity[] = SEAT_IDS.map((id) => ({ id, kind: 'hero', seatId: id }));
    const spawns: ReplayFrameChange[] = SEAT_IDS.map((_, entity) => ({
      kind: 'spawn',
      entity,
      state: frameState({
        x: center.x + (entity < 5 ? -200 : 200),
        y: center.y + ((entity % 5) - 2) * 90,
        hp: 1000,
        pose: 'attack',
      }),
    }));
    const burstTickChanges: ReplayFrameChange[] = [
      { kind: 'update', entity: 0, state: { hp: 620 } },
      { kind: 'update', entity: 5, state: { hp: 0, pose: 'dead' } },
    ];
    const events: ReplayEvent[] = [
      ...SEAT_IDS.map((seatId, idx): ReplayEvent => ({
        kind: 'cast',
        tick: 10,
        seatId,
        slot: idx % 2 === 0 ? 'R' : 'Q',
        position: center,
        targetId: idx < 5 ? 'R1' : 'B1',
      })),
      { kind: 'kill', tick: 10, killer: 'B1', victim: 'R1', assists: ['B2', 'B3'], streak: 1, position: center },
    ];
    const frames: ReplayFrameChange[][] = Array.from({ length: 20 }, (_, t) =>
      t === 0 ? spawns : t === 10 ? burstTickChanges : [],
    );
    const index = new ReplayIndex({
      ...demo,
      entities,
      events,
      highlights: [],
      frames: { ...demo.frames, chunks: [encodeReplayChunk(0, frames)] },
    });

    hasFloatBuffer.mockReturnValue(true);
    const bloomRender = vi.spyOn(UnrealBloomPass.prototype, 'render').mockImplementation(() => {});
    const composerRender = vi.spyOn(EffectComposer.prototype, 'render').mockImplementation(() => {});
    const setFlashSpy = vi.spyOn(FamilyRig.prototype, 'setHitFlash');

    const canvas = document.createElement('canvas');
    Object.defineProperties(canvas, { clientWidth: { value: 1280 }, clientHeight: { value: 720 } });
    const stage = new Battlefield(canvas, index, lineup, () => {});

    try {
      setFlashSpy.mockClear();
      const drawn = stage.draw(10.2, 1 / 60, 'auto', 'B1', index.frame(10.2), {
        cinematic: true,
        cinematicStrength: 0,
        playing: true,
      });
      expect(drawn.viewportCombatHeat).toBeGreaterThan(0.72);

      const appliedFlashes = setFlashSpy.mock.calls.map(([v]) => v);
      const maxAppliedFlash = Math.max(...appliedFlashes);
      // Live burst hit flash at high heat is ~0.72 * 0.14 = 0.1008, and death collapse flash is <= 0.22 (never 0.65..0.72!).
      expect(maxAppliedFlash).toBeGreaterThan(0.08);
      expect(maxAppliedFlash).toBeLessThanOrEqual(0.22 + 1e-6);

      const nonDeadFlashes = setFlashSpy.mock.calls
        .filter((_, callIdx) => SEAT_IDS[callIdx] !== 'R1')
        .map(([v]) => v);
      expect(Math.max(...nonDeadFlashes)).toBeCloseTo(0.72 * 0.14 * (1 - 0.2 / 2.8), 3);

      // Bloom and per-hero edges share the same full-screen pass.
      expect(bloomRender).toHaveBeenCalled();
      expect(composerRender).toHaveBeenCalled();
      const composer = composerRender.mock.contexts.at(-1) as EffectComposer;
      const glowPass = composer.passes.find((p): p is ShaderPass => p instanceof ShaderPass && !!p.uniforms.glow)!;
      expect(glowPass.uniforms.heat!.value).toBeCloseTo(1, 3);
      expect(glowPass.uniforms.strength!.value).toBeCloseTo(.105, 3);
    } finally {
      stage.dispose();
    }
  });
});

describe('BroadcastFraming lane-scale camera', () => {
  it('allows a duel close-up without adding a zoom-out for reinforcements', () => {
    const closeDuelFullHp = computeDirectorZoomOffset(
      [
        { id: 'B1', x: 8000, y: 8000, active: true, hpRatio: 0.9 },
        { id: 'R1', x: 8320, y: 8000, active: true, hpRatio: 0.85 },
      ],
      false,
    );
    expect(closeDuelFullHp).toBeLessThanOrEqual(-0.85);
    expect(closeDuelFullHp).toBeGreaterThanOrEqual(-1.45);

    const closeDuelLowHpUlt = computeDirectorZoomOffset(
      [
        { id: 'B1', x: 8000, y: 8000, active: true, hpRatio: 0.24 },
        { id: 'R1', x: 8280, y: 8000, active: true, hpRatio: 0.31 },
      ],
      true,
    );
    expect(closeDuelLowHpUlt).toBeCloseTo(-1.45, 2);
    expect(closeDuelLowHpUlt).toBeLessThan(closeDuelFullHp);

    // Wide poke (> 1150) or peaceful idle positioning returns 0.
    expect(
      computeDirectorZoomOffset(
        [
          { id: 'B1', x: 8000, y: 8000, active: true, hpRatio: 0.3 },
          { id: 'R1', x: 9300, y: 8000, active: true, hpRatio: 0.3 },
        ],
        true,
      ),
    ).toBe(0);
    expect(
      computeDirectorZoomOffset(
        [
          { id: 'B1', x: 8000, y: 8000, active: false, hpRatio: 1 },
          { id: 'R1', x: 8250, y: 8000, active: false, hpRatio: 1 },
        ],
        false,
      ),
    ).toBe(0);

    // Peaceful 4-hero bot-lane farming (activeCount < 2) stays at baseline 0 offset.
    expect(
      computeDirectorZoomOffset(
        [
          { id: 'B4', x: 13200, y: 1850, active: false },
          { id: 'B5', x: 13350, y: 2020, active: false },
          { id: 'R4', x: 13880, y: 2320, active: false },
          { id: 'R5', x: 13720, y: 2480, active: false },
        ],
        false,
      ),
    ).toBe(0);

    // Adding a flank or more players must not make the fight smaller.
    const fourHeroClash = computeDirectorZoomOffset(
      [
        { id: 'B1', x: 7800, y: 8000, active: true },
        { id: 'B2', x: 7900, y: 8200, active: true },
        { id: 'R1', x: 8200, y: 8000, active: true },
        { id: 'R2', x: 8300, y: 8150, active: true },
      ],
      false,
    );
    expect(fourHeroClash).toBe(0);

    const tenHeroSpread = computeDirectorZoomOffset(
      SEAT_IDS.map((id, idx) => ({
        id,
        x: 8000 + (idx < 5 ? -1600 : 1600),
        y: 8000 + ((idx % 5) - 2) * 850,
        active: true,
      })),
      true,
    );
    expect(tenHeroSpread).toBe(0);
  });

  it('keeps a 49 degree pitch and lane-distance ceiling through a teamfight and a camera cut', () => {
    const entities: Entity[] = SEAT_IDS.map((id) => ({ id, kind: 'hero', seatId: id }));
    const duelFrame: (ReplayFrameState | undefined)[] = SEAT_IDS.map((_, idx) =>
      idx === 0
        ? frameState({ x: center.x - 160, y: center.y, hp: 210, pose: 'attack' })
        : idx === 5
          ? frameState({ x: center.x + 160, y: center.y, hp: 240, pose: 'attack' })
          : undefined,
    );
    const fullTeamfightFrame: (ReplayFrameState | undefined)[] = SEAT_IDS.map((_, idx) =>
      frameState({
        x: center.x + (idx < 5 ? -950 : 950),
        y: center.y + ((idx % 5) - 2) * 480,
        hp: 850,
        pose: 'attack',
      }),
    );
    const events: ReplayEvent[] = [
      { kind: 'cast', tick: 250, seatId: 'B1', slot: 'R', position: { x: center.x - 160, y: center.y }, targetId: 'R1' },
    ];
    const index = new ReplayIndex({
      ...demo,
      entities,
      events,
      highlights: [],
      frames: {
        ...demo.frames,
        chunks: [
          encodeReplayChunk(0, [
            SEAT_IDS.map((_, entity) => ({
              kind: 'spawn' as const,
              entity,
              state: duelFrame[entity] ?? frameState({ hp: 0, pose: 'dead' }),
            })),
          ]),
        ],
      },
    });

    // 1) Cinematic 1v1 close-quarters low-HP + ultimate duel pulls into tight close-up (~5.25m..5.55m, < 6.0m).
    const cinematicFraming = new BroadcastFraming(index, new CombatCues(index), lineup);
    const duelCloseUp = cinematicFraming.sample(260, 0, 'auto', 'B1', duelFrame, {
      cinematic: true,
      cinematicStrength: 0,
      playing: true,
    });
    expect(duelCloseUp.cameraDist).toBeGreaterThanOrEqual(5.25);
    expect(duelCloseUp.cameraDist).toBeLessThanOrEqual(5.55);

    // 2) A teamfight can end the duel close-up but never widen the lane lens.
    const firstExpandStep = cinematicFraming.sample(261, 1 / 60, 'auto', 'B1', fullTeamfightFrame, {
      cinematic: true,
      cinematicStrength: 0,
      playing: true,
    });
    expect(firstExpandStep.cameraDist).toBeLessThanOrEqual(6.8);

    cinematicFraming.reset();
    const settledTeamfight = cinematicFraming.sample(261, 0, 'auto', 'B1', fullTeamfightFrame, {
      cinematic: true,
      cinematicStrength: 0,
      playing: true,
    });
    expect(settledTeamfight.cameraDist).toBeCloseTo(6.8);
    for (const mode of ['auto', 'follow'] as const) {
      for (const strength of [0, 1, 0.5, 0]) {
        const sample = cinematicFraming.sample(262, 1 / 60, mode, 'B1', fullTeamfightFrame,
          { cinematic: true, cinematicStrength: strength, offline: true });
        const camera = cinematicFraming.camera;
        const direction = camera.getWorldDirection(camera.position.clone());
        expect(Math.asin(-direction.y) * 180 / Math.PI).toBeCloseTo(49, 6);
        expect(sample.cameraDist / camera.zoom).toBeLessThanOrEqual(6.8);
      }
    }

    // 3) cinematic: false preserves legacy frameEngagement distance and exact 3 / 2.35 zoom damping rates.
    const rawFraming = new BroadcastFraming(index, new CombatCues(index), lineup);
    const nonCinematicClock = { cinematic: false, cinematicStrength: 0, playing: true };
    const rawDuel = rawFraming.sample(260, 0, 'auto', 'B1', duelFrame, nonCinematicClock);
    const drawnDuel = rawDuel.states;
    const expectedLegacyDuel = frameEngagement(
      center,
      (['B1', 'R1'] as SeatId[]).map((id) => ({
        id,
        x: drawnDuel[index.heroes[id]]!.x,
        y: drawnDuel[index.heroes[id]]!.y,
        active: true,
      })),
      1,
    ).distance;
    expect(rawDuel.cameraDist).toBeCloseTo(expectedLegacyDuel, 8);
  });
});
