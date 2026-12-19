import { afterEach, describe, expect, it } from 'vitest';
import { AdditiveBlending, InstancedMesh, Matrix4, MeshBasicMaterial, Vector3 } from 'three';
import { encodeReplayChunk, RIFT_MAP_SPEC as map, SEAT_IDS, SKILL_SLOTS } from '@arena/protocol';
import type {
  HighlightMarker,
  ReplayEvent,
  ReplayFrameChange,
  ReplayFrameState,
  SeatId,
  SkillPrimitiveSpecV2,
  Vec2,
} from '@arena/protocol';
import { bySeat, CATALOG } from '../src/data/catalog.js';
import { createDemoReplay, type Entity } from '../src/data/demo-replay.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { BroadcastFraming } from '../src/stage/broadcastFraming.js';
import { CombatCues } from '../src/stage/combatCues.js';
import { TacticalCommsFx, vfxHeatDucking } from '../src/stage/effects.js';
import { BroadcastClock, cameraImpact, computeTeamfightWindows } from '../src/stage/timeline.js';

const demo = createDemoReplay();
const center = map.center;
const champions = bySeat((seat) => CATALOG[SEAT_IDS.indexOf(seat) % CATALOG.length]!);

const hero = (seat: SeatId): Entity => ({ kind: 'hero', id: seat, seatId: seat });
const state = (at: Vec2 = center, patch: Partial<ReplayFrameState> = {}): ReplayFrameState => ({
  ...at,
  hp: 1200,
  mana: 300,
  shield: 0,
  headingDeg: 0,
  pose: 'idle',
  ...patch,
});
const spawn = (states: ReplayFrameState[]): ReplayFrameChange[] =>
  states.map((s, entity) => ({ kind: 'spawn', entity, state: s }));

function makeReplayIndex(
  durationTicks: number,
  entities: Entity[],
  events: ReplayEvent[],
  frames: ReplayFrameChange[][],
  highlights: HighlightMarker[] = [],
) {
  return new ReplayIndex({
    ...demo,
    header: { ...demo.header, durationTicks },
    entities,
    events,
    highlights,
    frames: { ...demo.frames, chunks: [encodeReplayChunk(0, frames)] },
  });
}

const fxPools: TacticalCommsFx[] = [];
const makeFx = () => {
  const fx = new TacticalCommsFx();
  fxPools.push(fx);
  return fx;
};
afterEach(() => {
  for (const fx of fxPools.splice(0)) fx.dispose();
});

const getMesh = (fx: TacticalCommsFx, name: string) =>
  fx.root.getObjectByName(name) as InstancedMesh<InstancedMesh['geometry'], MeshBasicMaterial>;

function instanceScaleSq(fx: TacticalCommsFx, name: string, index = 0) {
  const m = new Matrix4();
  getMesh(fx, name).getMatrixAt(index, m);
  return m.elements[0]! ** 2 + m.elements[1]! ** 2 + m.elements[2]! ** 2;
}

describe('computeTeamfightWindows pre-kill engage detection', () => {
  it('detects a 5v5 engage window during opening spell exchange before any kill occurs, with 6-tick pre-roll', () => {
    const entities = SEAT_IDS.map(hero);
    const farBlue = map.bases.blue.fountain.center;
    const farRed = map.bases.red.fountain.center;
    const frames: ReplayFrameChange[][] = Array.from({ length: 141 }, () => []);

    // Ticks 0..29: peaceful rollout far apart
    frames[0] = spawn(
      SEAT_IDS.map((id, i) =>
        state(i < 5 ? { x: farBlue.x + i * 80, y: farBlue.y } : { x: farRed.x - (i - 5) * 80, y: farRed.y }),
      ),
    );
    // Ticks 32..80: 5v5 cluster around mid river (within 2600 radius), no kills at all
    frames[32] = SEAT_IDS.map((id, entity) => ({
      kind: 'update',
      entity,
      state: {
        x: center.x + (entity < 5 ? -420 : 420),
        y: center.y + ((entity % 5) - 2) * 180,
      },
    }));
    // Tick 84: disengage back to bases (> 32 ticks before duration 140)
    frames[84] = SEAT_IDS.map((_, entity) => ({
      kind: 'update',
      entity,
      state: {
        x: entity < 5 ? farBlue.x : farRed.x,
        y: entity < 5 ? farBlue.y : farRed.y,
        pose: 'move',
      },
    }));

    const events: ReplayEvent[] = [
      // Pre-first-blood engage spells starting at tick 40 (no kill events anywhere!)
      { kind: 'cast', tick: 40, seatId: 'B1', slot: 'R', position: { x: center.x - 420, y: center.y }, targetPos: { x: center.x + 420, y: center.y } },
      { kind: 'cast', tick: 44, seatId: 'R1', slot: 'Q', position: { x: center.x + 420, y: center.y }, targetId: 'B1' },
      { kind: 'cast', tick: 48, seatId: 'B3', slot: 'W', position: { x: center.x - 420, y: center.y }, targetId: 'R3' },
      { kind: 'cast', tick: 60, seatId: 'R4', slot: 'E', position: { x: center.x + 420, y: center.y }, targetId: 'B4' },
    ];

    const index = makeReplayIndex(140, entities, events, frames);
    expect(index.kills).toHaveLength(0);

    const windows = computeTeamfightWindows(index);
    expect(windows).toHaveLength(1);
    const win = windows[0]!;
    // Pre-roll captures ~6 ticks before tick 40 engage
    expect(win.startTick).toBeLessThanOrEqual(34);
    expect(win.startTick).toBeGreaterThanOrEqual(26);
    expect(win.endTick).toBeGreaterThanOrEqual(76);
    expect(win.endTick).toBeLessThanOrEqual(84);
    expect(win.peakFighters).toBe(10);
    expect(Math.hypot(win.center.x - center.x, win.center.y - center.y)).toBeLessThan(600);
  });

  it('filters brief <16-tick brush-pasts and merges continuous skirmish pulls separated by <=28 ticks', () => {
    const entities = SEAT_IDS.map(hero);
    const farBlue = map.bases.blue.fountain.center;
    const farRed = map.bases.red.fountain.center;
    const frames: ReplayFrameChange[][] = Array.from({ length: 241 }, () => []);

    const scatter = (): ReplayFrameChange[] =>
      SEAT_IDS.map((_, entity) => ({
        kind: 'update',
        entity,
        state: {
          x: entity < 5 ? farBlue.x : farRed.x,
          y: entity < 5 ? farBlue.y : farRed.y,
          pose: 'move',
        },
      }));
    const gather = (): ReplayFrameChange[] =>
      SEAT_IDS.map((_, entity) => ({
        kind: 'update',
        entity,
        state: {
          x: center.x + (entity < 5 ? -350 : 350),
          y: center.y + ((entity % 5) - 2) * 140,
        },
      }));

    frames[0] = spawn(
      SEAT_IDS.map((_, i) => state(i < 5 ? farBlue : farRed)),
    );
    // 1) Brief brush-past at ticks 20..24 (4 ticks, total with 6-tick pre-roll = 10 < 16 -> filtered out)
    frames[20] = gather();
    frames[25] = scatter();

    // 2) First pull of a real teamfight: ticks 80..104
    frames[80] = gather();
    frames[105] = scatter();

    // 3) Re-engage at tick 136 (after >32 ticks drop so first closes at 104; second startTick = 136 - 6 = 130; gap = 130 - 104 = 26 <= 28 -> merged!)
    frames[136] = gather();
    frames[168] = scatter();

    const events: ReplayEvent[] = [
      { kind: 'cast', tick: 20, seatId: 'B1', slot: 'Q', position: center, targetId: 'R1' },
      { kind: 'cast', tick: 20, seatId: 'R1', slot: 'Q', position: center, targetId: 'B1' },
      { kind: 'cast', tick: 20, seatId: 'B2', slot: 'Q', position: center, targetId: 'R2' },

      { kind: 'cast', tick: 80, seatId: 'B1', slot: 'R', position: center, targetId: 'R1' },
      { kind: 'cast', tick: 88, seatId: 'R2', slot: 'Q', position: center, targetId: 'B1' },
      { kind: 'cast', tick: 96, seatId: 'B3', slot: 'W', position: center, targetId: 'R3' },

      { kind: 'cast', tick: 136, seatId: 'R1', slot: 'R', position: center, targetId: 'B1' },
      { kind: 'cast', tick: 148, seatId: 'B4', slot: 'Q', position: center, targetId: 'R4' },
      { kind: 'cast', tick: 156, seatId: 'R5', slot: 'E', position: center, targetId: 'B5' },
    ];

    const index = makeReplayIndex(240, entities, events, frames);
    const windows = computeTeamfightWindows(index);
    expect(windows).toHaveLength(1);
    expect(windows[0]!.startTick).toBe(74);
    expect(windows[0]!.endTick).toBeGreaterThanOrEqual(164);
  });
});

describe('BroadcastClock normal live speed contract and cameraImpact damping', () => {
  it('advances strictly at normal selected speed (1x / 2x / 4x / 0.5x) without continuous teamfight auto-slowdown', () => {
    const marks: HighlightMarker[] = [
      { kind: 'first_blood', tick: 260, startTick: 245, endTick: 280, position: center, focusSeats: ['B1', 'R1'] },
    ];
    const windows = [{ startTick: 60, endTick: 200, peakFighters: 10, center }];

    for (const userSpeed of [0.5, 1, 2, 4] as const) {
      const plain = new BroadcastClock(500, marks, 40);
      const withWindows = new BroadcastClock(500, marks, 40).setTeamfightWindows(windows);
      plain.speed = userSpeed;
      withWindows.speed = userSpeed;

      for (let step = 0; step < 60; step++) {
        expect(withWindows.tick).toBe(plain.tick);
        expect(withWindows.multiplier).toBe(plain.multiplier);
        expect(withWindows.effectiveSpeed).toBe(plain.effectiveSpeed);
        // Inside the teamfight window (ticks 60..200) before the discrete hitstop at 260, speed stays at 100% userSpeed
        if (withWindows.tick >= 60 && withWindows.tick <= 200) {
          expect(withWindows.multiplier).toBe(1);
          expect(withWindows.effectiveSpeed).toBe(userSpeed);
        }
        plain.advance(50);
        withWindows.advance(50);
      }
    }
  });

  it('preserves single-event cameraImpact strength while damping rapid consecutive R casts', () => {
    const single = makeReplayIndex(40, [hero('B1')], [
      { kind: 'cast', tick: 10, seatId: 'B1', slot: 'R', position: center },
    ], [spawn([state(center)])]);
    const singleImpact = cameraImpact(single, 10, center);
    expect(singleImpact.strength).toBeGreaterThan(0);

    const barrage = makeReplayIndex(40, [hero('B1'), hero('R1'), hero('B2')], [
      { kind: 'cast', tick: 4, seatId: 'B1', slot: 'R', position: center },
      { kind: 'cast', tick: 7, seatId: 'R1', slot: 'R', position: center },
      { kind: 'cast', tick: 10, seatId: 'B2', slot: 'R', position: center },
    ], [spawn([state(center), state(center), state(center)])]);

    // First R at tick 4 is undamped; third R at tick 10 is gently damped by 0.55
    expect(cameraImpact(barrage, 4, center).strength).toBeCloseTo(singleImpact.strength, 6);
    expect(cameraImpact(barrage, 10, center).strength).toBeCloseTo(singleImpact.strength * 0.55, 6);
  });
});

describe('VFX hierarchy, heat ducking, comms retreat, and minionBolt bloom isolation', () => {
  it('computes deterministic vfxHeatDucking curves and strips minionBolt from Layer 1 Bloom', () => {
    const cold = vfxHeatDucking(0);
    expect(cold).toEqual({
      duck: 0,
      minionOpacityScale: 1,
      aaOpacityScale: 1,
      scorchOpacityScale: 1,
      ultCastScale: 1,
      minorCastScale: .9,
      signatureScale: 1,
      volumetricOpacityScale: 1,
      suppressCommsLines: false,
    });

    const hot = vfxHeatDucking(0.8);
    expect(hot.duck).toBeGreaterThan(0.95);
    expect(hot.minionOpacityScale).toBeCloseTo(1 - 0.68 * hot.duck, 6);
    expect(hot.aaOpacityScale).toBeCloseTo(1 - 0.52 * hot.duck, 6);
    expect(hot.scorchOpacityScale).toBeCloseTo(1 - 0.42 * hot.duck, 6);
    expect(hot.ultCastScale).toBeLessThan(.88);
    expect(hot.minorCastScale).toBeLessThan(0.88);
    expect(hot.suppressCommsLines).toBe(true);

    const fx = makeFx();
    const bolt = getMesh(fx, 'minionBolt');
    expect(bolt.material.blending).toBe(AdditiveBlending);
    expect(bolt.material.opacity).toBeCloseTo(0.55, 5);
    expect(bolt.layers.isEnabled(1)).toBe(false);

    // Minion bolts alone must never trigger Layer 1 bloom pass
    const minion: Entity = { kind: 'minion', id: 'm1', side: 'blue', minionKind: 'ranged', lane: 'mid' };
    const foe: Entity = { kind: 'minion', id: 'm2', side: 'red', minionKind: 'melee', lane: 'mid' };
    const raw = [state(center, { pose: 'attack' }), state({ x: center.x, y: center.y + 180 })];
    const idx = makeReplayIndex(20, [minion, foe], [], [spawn(raw)]);
    fx.update(idx, 5, raw, champions, [], [], undefined, [], {
      frame: raw,
      visible: () => true,
      crystals: new Map(),
      combatHeat: 0,
    });
    expect(bolt.count).toBe(1);
    expect(fx.hasGlow).toBe(false);
  });

  it('ducks background opacities, suppresses tactical comms gold lines, and separates R vs minor Q casts at combatHeat=0.8', () => {
    const fx = makeFx();
    const samplePropose = demo.events.find(
      (e): e is Extract<ReplayEvent, { kind: 'comms' }> => e.kind === 'comms' && e.message.operation.kind === 'PROPOSE',
    )!;
    const op = samplePropose.message.operation;
    if (op.kind !== 'PROPOSE') throw new Error('Expected PROPOSE operation');
    const fromSeat = samplePropose.message.from;
    const toSeat = op.invitedSeats[0]!;
    const nearPos = { x: center.x + 600, y: center.y };

    const proposeEvent: ReplayEvent = {
      ...samplePropose,
      tick: 10,
      message: {
        ...samplePropose.message,
        proposalId: 'tf-test-prop',
        from: fromSeat,
        operation: {
          ...op,
          invitedSeats: [toSeat],
        },
      },
    };

    // Build a lineup where Q has a non-CC primitive (P05 ring slash) and R shares the same primitive for direct scale comparison
    const nonCcPrim = CATALOG.flatMap((c) => SKILL_SLOTS.flatMap((s) => c.kit[s].primitives)).find(
      (p): p is Extract<SkillPrimitiveSpecV2, { id: 'P05' }> => p.id === 'P05',
    )!;
    const baseChamp = CATALOG[0]!;
    const lineup = bySeat(() => ({
      ...baseChamp,
      vfxTheme: undefined,
      kit: {
        ...baseChamp.kit,
        Q: { ...baseChamp.kit.Q, vfxOverride: undefined, primitives: [nonCcPrim] },
        R: { ...baseChamp.kit.R, vfxOverride: undefined, primitives: [nonCcPrim] },
      },
    }));

    const entities = SEAT_IDS.map(hero);
    const raw = SEAT_IDS.map((id) =>
      id === fromSeat ? state(center) : id === toSeat ? state(nearPos) : state({ x: 2000, y: 2000 }),
    );
    const commsIdx = makeReplayIndex(40, entities, [proposeEvent], [spawn(raw)]);

    // At combatHeat = 0: full base opacities & 6 dashed gold aaBeam segments drawn
    fx.update(commsIdx, 14, raw, lineup, [], [], undefined, [], {
      frame: raw,
      visible: () => true,
      crystals: new Map(),
      combatHeat: 0,
    });
    expect(getMesh(fx, 'minionBolt').material.opacity).toBeCloseTo(0.55, 5);
    expect(getMesh(fx, 'aaBeam').material.opacity).toBeCloseTo(0.6, 5);
    expect(getMesh(fx, 'scorch').material.opacity).toBeCloseTo(0.62, 5);
    expect(getMesh(fx, 'aaBeam').count).toBe(6);

    // At combatHeat = 0.8: opacities ducked & cross-battlefield gold comms lines suppressed
    const expected = vfxHeatDucking(0.8);
    fx.update(commsIdx, 14, raw, lineup, [], [], undefined, [], {
      frame: raw,
      visible: () => true,
      crystals: new Map(),
      combatHeat: 0.8,
    });
    expect(getMesh(fx, 'minionBolt').material.opacity).toBeCloseTo(0.55 * expected.minionOpacityScale, 5);
    expect(getMesh(fx, 'aaBeam').material.opacity).toBeCloseTo(0.6 * expected.aaOpacityScale, 5);
    expect(getMesh(fx, 'scorch').material.opacity).toBeCloseTo(0.62 * expected.scorchOpacityScale, 5);
    expect(getMesh(fx, 'aaBeam').count).toBe(0);
    expect(getMesh(fx, 'factionRing').count).toBe(1);

    // Returning to combatHeat = 0 restores base opacities with zero side effects
    fx.update(commsIdx, 14, raw, lineup, [], [], undefined, []);
    expect(getMesh(fx, 'minionBolt').material.opacity).toBeCloseTo(0.55, 5);
    expect(getMesh(fx, 'aaBeam').material.opacity).toBeCloseTo(0.6, 5);
    expect(getMesh(fx, 'scorch').material.opacity).toBeCloseTo(0.62, 5);
    expect(getMesh(fx, 'aaBeam').count).toBe(6);

    // Attack boundaries have the same physical radius for Q and R, even at peak heat.
    const qIdx = makeReplayIndex(30, entities, [{ kind: 'cast', tick: 10, seatId: 'B1', slot: 'Q', position: center, targetPos: nearPos }], [spawn(raw)]);
    fx.update(qIdx, 12, raw, lineup, [], [], undefined, [], { frame: raw, visible: () => true, crystals: new Map(), combatHeat: 0 });
    const qScaleCold = Math.sqrt(instanceScaleSq(fx, 'ring', 0));
    fx.update(qIdx, 12, raw, lineup, [], [], undefined, [], { frame: raw, visible: () => true, crystals: new Map(), combatHeat: 0.8 });
    const qScaleHot = Math.sqrt(instanceScaleSq(fx, 'ring', 0));
    expect(qScaleCold).toBeCloseTo(nonCcPrim.radius / 1000, 4);
    expect(qScaleHot).toBeCloseTo(qScaleCold, 4);

    const rIdx = makeReplayIndex(30, entities, [{ kind: 'cast', tick: 10, seatId: 'B1', slot: 'R', position: center, targetPos: nearPos }], [spawn(raw)]);
    fx.update(rIdx, 12, raw, lineup, [], [], undefined, [], { frame: raw, visible: () => true, crystals: new Map(), combatHeat: 0 });
    const rScaleCold = Math.sqrt(instanceScaleSq(fx, 'ring', 0));
    fx.update(rIdx, 12, raw, lineup, [], [], undefined, [], { frame: raw, visible: () => true, crystals: new Map(), combatHeat: 0.8 });
    const rScaleHot = Math.sqrt(instanceScaleSq(fx, 'ring', 0));
    expect(rScaleCold).toBeCloseTo(qScaleCold, 4);
    expect(rScaleHot).toBeCloseTo(qScaleCold, 4);
  });
});

describe('BroadcastFraming multi-hero teamfight steadiness and Ult Spotlight vignette', () => {
  it('reduces punch zoom-in, attenuates camera shake by 85%, and pulses Ult Spotlight vignette in >=5-fighter teamfights', () => {
    const entities = SEAT_IDS.map(hero);
    const duelStates = SEAT_IDS.map((_, i) =>
      i === 0
        ? state({ x: center.x - 220, y: center.y }, { pose: 'attack' })
        : i === 5
          ? state({ x: center.x + 220, y: center.y }, { pose: 'attack' })
          : state({ x: 1500, y: 1500 }, { hp: 0, pose: 'dead' }),
    );
    const teamfightStates = SEAT_IDS.map((_, i) =>
      state(
        {
          x: center.x + (i < 5 ? -260 : 260),
          y: center.y + ((i % 5) - 2) * 150,
        },
        { pose: 'attack' },
      ),
    );

    const ultEvents: ReplayEvent[] = [
      { kind: 'cast', tick: 50, seatId: 'B1', slot: 'R', position: { x: center.x - 260, y: center.y }, targetPos: center },
    ];

    const duelIdx = makeReplayIndex(120, entities, ultEvents, [spawn(duelStates)]);
    const tfIdx = makeReplayIndex(120, entities, ultEvents, [spawn(teamfightStates)]);

    // 1) Compare punch distance pull (0.145 in duel vs 0.065 in >=5-fighter teamfight)
    const duelStage = new BroadcastFraming(duelIdx, new CombatCues(duelIdx), champions);
    const duelRest = duelStage.sample(30, 0, 'follow', 'B1', duelStates, { cinematic: true, cinematicStrength: 0, playing: true });
    duelStage.reset();
    const duelPunch = duelStage.sample(30, 0, 'follow', 'B1', duelStates, { cinematic: true, cinematicStrength: 1, playing: true });
    expect(duelPunch.cameraDist / duelRest.cameraDist).toBeCloseTo(1 - 0.145, 5);

    const tfStage = new BroadcastFraming(tfIdx, new CombatCues(tfIdx), champions);
    const tfRest = tfStage.sample(30, 0, 'follow', 'B1', teamfightStates, { cinematic: true, cinematicStrength: 0, playing: true });
    tfStage.reset();
    const tfPunch = tfStage.sample(30, 0, 'follow', 'B1', teamfightStates, { cinematic: true, cinematicStrength: 1, playing: true });
    expect(tfPunch.cameraDist / tfRest.cameraDist).toBeCloseTo(1 - 0.065, 5);

    // 2) Compare lateral shake translation displacement at ult tick=50 in follow mode (same base dist=5.4)
    const lateralOffset = (framing: BroadcastFraming, states: ReplayFrameState[]) => {
      framing.reset();
      framing.sample(50, 0, 'follow', 'B1', states, { cinematic: true, cinematicStrength: 0, playing: true });
      const offset = framing.camera.position.clone().sub(framing.focus);
      // Unshaken camera at yaw=0 sits purely in the Y-Z plane (x === 0)
      return Math.abs(offset.x);
    };
    const duelShakeX = lateralOffset(duelStage, duelStates);
    const tfShakeX = lateralOffset(tfStage, teamfightStates);
    expect(duelShakeX).toBeGreaterThan(0.01);
    expect(tfShakeX / duelShakeX).toBeCloseTo(0.15, 2);

    // 3) Ult Spotlight gentle vignette pulse (0 <= t - e.tick < 14) in multi-hero teamfight
    tfStage.reset();
    const beforeUlt = tfStage.sample(45, 0.05, 'auto', 'B1', teamfightStates, { cinematic: true, cinematicStrength: 0, playing: true });
    expect(beforeUlt.vignette).toBe(0);

    const peakUlt = tfStage.sample(56, 0.05, 'auto', 'B1', teamfightStates, { cinematic: true, cinematicStrength: 0, playing: true });
    expect(peakUlt.vignette).toBeGreaterThan(0.35);
    expect(peakUlt.vignette).toBeLessThanOrEqual(0.42 + 1e-6);

    const afterUlt = tfStage.sample(65, 0.05, 'auto', 'B1', teamfightStates, { cinematic: true, cinematicStrength: 0, playing: true });
    expect(afterUlt.vignette).toBe(0);
    expect(new Vector3().copy(tfStage.focus).length()).toBeGreaterThan(0);

    // 4) 10 alive heroes farming across distant lanes must NOT false-trigger multiTeamfight on a 1v1 mid duel
    const splitLanePositions: Vec2[] = [
      { x: center.x - 220, y: center.y },
      { x: 2200, y: 13500 },
      { x: 3500, y: 3500 },
      { x: 13500, y: 2400 },
      { x: 13800, y: 2700 },
      { x: center.x + 220, y: center.y },
      { x: 2500, y: 13800 },
      { x: 12500, y: 12500 },
      { x: 13900, y: 2100 },
      { x: 14100, y: 2500 },
    ];
    const splitStates = SEAT_IDS.map((_, i) => state(splitLanePositions[i]!, { pose: 'attack' }));
    const splitIdx = makeReplayIndex(120, entities, ultEvents, [spawn(splitStates)]);
    const splitStage = new BroadcastFraming(splitIdx, new CombatCues(splitIdx), champions);
    const splitRest = splitStage.sample(30, 0, 'follow', 'B1', splitStates, { cinematic: true, cinematicStrength: 0, playing: true });
    splitStage.reset();
    const splitPunch = splitStage.sample(30, 0, 'follow', 'B1', splitStates, { cinematic: true, cinematicStrength: 1, playing: true });
    expect(splitPunch.cameraDist / splitRest.cameraDist).toBeCloseTo(1 - 0.145, 5);
  });
});
