// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as T from 'three';
import { Box3, InstancedMesh, MathUtils, Mesh, MeshStandardMaterial, Scene, Vector3, WebGLRenderer } from 'three';
import {
  encodeReplayChunk,
  RIFT_MAP_SPEC as map,
  SEAT_IDS,
  type ReplayEvent,
  type ReplayFrameChange,
  type ReplayFrameState,
} from '@arena/protocol';
import {
  createFamilyRig,
  createMinionRig,
  createSummonRig,
  createWardRig,
  type ModelRig,
} from '@arena/voxkit';
import { createDemoReplay, type Entity } from '../src/data/demo-replay.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { Battlefield, summonStageStyle, wardStageStyle } from '../src/stage/battlefield.js';
import { CombatCues } from '../src/stage/combatCues.js';
import { TacticalCommsFx } from '../src/stage/effects.js';
import { walkingSurfaceAt } from '../src/stage/island.js';
import { MinionBars } from '../src/stage/minionBars.js';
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
    getSize(target: T.Vector2) {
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

function worldBoundsSize(rig: ModelRig): Vector3 {
  rig.root.updateMatrixWorld(true);
  return new Box3().setFromObject(rig.root, true).getSize(new Vector3());
}

function meshMaterials(root: T.Object3D): MeshStandardMaterial[] {
  const mats = new Set<MeshStandardMaterial>();
  root.traverse((node) => {
    if (node instanceof Mesh) {
      for (const m of [node.material].flat()) {
        if (m instanceof MeshStandardMaterial) mats.add(m);
      }
    }
  });
  return [...mats];
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ward and summon 3D stage proportions & opacity', () => {
  it('keeps stealth/control/beacon wards and sentry turrets strictly smaller than heroes, with stealth wards shorter than minions and semi-transparent', () => {
    expect(wardStageStyle('ward-stealth-1')).toEqual({
      wardKind: 'stealth',
      scale: 0.21,
      groundOffset: 0.004,
      opacity: 0.56,
    });
    expect(wardStageStyle('blue-control-ward-2')).toEqual({
      wardKind: 'control',
      scale: 0.26,
      groundOffset: 0.005,
      opacity: 1,
    });
    expect(wardStageStyle('farsight-beacon-3')).toEqual({
      wardKind: 'beacon',
      scale: 0.25,
      groundOffset: 0.005,
      opacity: 0.88,
    });
    expect(summonStageStyle('beacon')).toEqual({ scale: 0.25, groundOffset: 0.005, opacity: 0.88 });
    expect(summonStageStyle('turret')).toEqual({ scale: 0.32, groundOffset: 0.006, opacity: 1 });
    expect(summonStageStyle('herald')).toEqual({ groundOffset: 0.03 });

    const hero = createFamilyRig('claude', { side: 'blue', championClass: 'Mage' });
    hero.root.scale.setScalar(0.28);
    const meleeMinion = createMinionRig('blue', 'melee');
    meleeMinion.root.scale.setScalar(0.14);
    const siegeMinion = createMinionRig('blue', 'siege');
    siegeMinion.root.scale.setScalar(0.14);

    const stealthCfg = wardStageStyle('ward-1');
    const stealthWard = createWardRig('blue', stealthCfg.wardKind);
    stealthWard.root.scale.setScalar(stealthCfg.scale);
    stealthWard.setStealthOpacity(stealthCfg.opacity);

    const controlCfg = wardStageStyle('control-ward-1');
    const controlWard = createWardRig('red', controlCfg.wardKind);
    controlWard.root.scale.setScalar(controlCfg.scale);
    controlWard.setStealthOpacity(controlCfg.opacity);

    const beaconCfg = wardStageStyle('beacon-ward-1');
    const beaconWard = createWardRig('blue', beaconCfg.wardKind);
    beaconWard.root.scale.setScalar(beaconCfg.scale);
    beaconWard.setStealthOpacity(beaconCfg.opacity);

    const sentry = createSummonRig('red', 'turret');
    sentry.root.scale.setScalar(0.32);

    try {
      const heroSize = worldBoundsSize(hero);
      const meleeSize = worldBoundsSize(meleeMinion);
      const siegeSize = worldBoundsSize(siegeMinion);
      const stealthSize = worldBoundsSize(stealthWard);
      const controlSize = worldBoundsSize(controlWard);
      const beaconSize = worldBoundsSize(beaconWard);
      const sentrySize = worldBoundsSize(sentry);

      for (const actorSize of [stealthSize, controlSize, beaconSize, sentrySize]) {
        expect(actorSize.x).toBeLessThan(heroSize.x);
        expect(actorSize.y).toBeLessThan(heroSize.y);
        expect(actorSize.z).toBeLessThan(heroSize.z);
      }

      // Stealth wards stay shorter than lane minions and fade into the background at 0.56 opacity.
      expect(stealthSize.y).toBeLessThan(meleeSize.y);
      expect(stealthSize.y).toBeLessThan(siegeSize.y);

      const stealthMats = meshMaterials(stealthWard.root);
      const controlMats = meshMaterials(controlWard.root);
      const beaconMats = meshMaterials(beaconWard.root);
      expect(stealthMats.length).toBeGreaterThan(0);
      expect(stealthMats.every((m) => Math.abs(m.opacity - 0.56) < 1e-6 && m.transparent && !m.depthWrite)).toBe(true);
      expect(controlMats.every((m) => m.opacity === 1 && !m.transparent && m.depthWrite)).toBe(true);
      expect(beaconMats.every((m) => Math.abs(m.opacity - 0.88) < 1e-6 && m.transparent && !m.depthWrite)).toBe(true);
    } finally {
      hero.dispose();
      meleeMinion.dispose();
      siegeMinion.dispose();
      stealthWard.dispose();
      controlWard.dispose();
      beaconWard.dispose();
      sentry.dispose();
    }
  });

  it('applies ward/summon scales, stealth opacity and grounded offsets in Battlefield while preserving 0.72 summoned herald and monster elevation', () => {
    const entities: Entity[] = [
      ...SEAT_IDS.map((id): Entity => ({ id, kind: 'hero', seatId: id })),
      { id: 'ward-stealth-b1', kind: 'ward', owner: 'B1' },
      { id: 'ward-control-b2', kind: 'ward', owner: 'B2' },
      { id: 'ward-beacon-r1', kind: 'ward', owner: 'R1' },
      { id: 'summon-sentry-r2', kind: 'summon', owner: 'R2', summonKind: 'turret' },
      { id: 'summon-beacon-b3', kind: 'summon', owner: 'B3', summonKind: 'beacon' },
      { id: 'summon-herald-b4', kind: 'summon', owner: 'B4', summonKind: 'herald' },
      { id: 'camp-red', kind: 'monster', campId: 'blue-red_buff', monsterKind: 'red_buff' },
    ];
    const spawns: ReplayFrameChange[] = entities.map((_, entity) => ({
      kind: 'spawn',
      entity,
      state: frameState({ x: center.x + (entity - 8) * 90, y: center.y }),
    }));
    const index = new ReplayIndex({
      ...demo,
      entities,
      events: [],
      highlights: [],
      frames: { ...demo.frames, chunks: [encodeReplayChunk(0, [spawns])] },
    });

    const renderSpy = vi.spyOn(WebGLRenderer.prototype, 'render');
    const fxSpy = vi.spyOn(TacticalCommsFx.prototype, 'update');
    const canvas = document.createElement('canvas');
    Object.defineProperties(canvas, { clientWidth: { value: 1280 }, clientHeight: { value: 720 } });
    const stage = new Battlefield(canvas, index, lineup, () => {});

    try {
      const states = index.frame(0);
      const frame = stage.draw(0, 1 / 60, 'aerial', 'B1', states);
      const scene = renderSpy.mock.lastCall![0] as Scene;

      const stealthObj = scene.getObjectByName('blue-stealth')!;
      const controlObj = scene.getObjectByName('blue-control')!;
      const beaconWardObj = scene.getObjectByName('red-beacon')!;
      const sentryObj = scene.getObjectByName('red-sentry')!;
      const beaconSummonObj = scene.getObjectByName('blue-beacon')!;
      const heraldObj = scene.getObjectByName('blue-summoned-herald')!;
      const monsterObj = scene.children.find((o) => Math.abs(o.scale.x - 0.44) < 1e-6)!;

      expect(stealthObj.scale.x).toBeCloseTo(0.21);
      expect(controlObj.scale.x).toBeCloseTo(0.26);
      expect(beaconWardObj.scale.x).toBeCloseTo(0.25);
      expect(sentryObj.scale.x).toBeCloseTo(0.32);
      expect(beaconSummonObj.scale.x).toBeCloseTo(0.25);
      expect(heraldObj.scale.x).toBeCloseTo(0.72);

      expect(meshMaterials(stealthObj)[0]!.opacity).toBeCloseTo(0.56);
      expect(meshMaterials(controlObj)[0]!.opacity).toBeCloseTo(1);
      expect(meshMaterials(beaconWardObj)[0]!.opacity).toBeCloseTo(0.88);

      const posOf = (id: string) => states[index.ids.get(id)!]!;
      expect(stealthObj.position.y).toBeCloseTo(walkingSurfaceAt(posOf('ward-stealth-b1')) + 0.004, 5);
      expect(controlObj.position.y).toBeCloseTo(walkingSurfaceAt(posOf('ward-control-b2')) + 0.005, 5);
      expect(beaconWardObj.position.y).toBeCloseTo(walkingSurfaceAt(posOf('ward-beacon-r1')) + 0.005, 5);
      expect(sentryObj.position.y).toBeCloseTo(walkingSurfaceAt(posOf('summon-sentry-r2')) + 0.006, 5);
      expect(beaconSummonObj.position.y).toBeCloseTo(walkingSurfaceAt(posOf('summon-beacon-b3')) + 0.005, 5);
      expect(heraldObj.position.y).toBeCloseTo(walkingSurfaceAt(posOf('summon-herald-b4')) + 0.03, 5);
      expect(monsterObj.position.y).toBeCloseTo(walkingSurfaceAt(posOf('camp-red')) + 0.03, 5);

      const fxViewArg = fxSpy.mock.lastCall?.[8] as { combatHeat?: number } | undefined;
      expect(fxViewArg?.combatHeat).toBeCloseTo(frame.viewportCombatHeat);
    } finally {
      stage.dispose();
    }
  });
});

describe('hero team ring +Z heading pointer & combat highlight', () => {
  it('sculpts a +Z directional arrow tip with bright white highlight voxels and clamps setCombatHighlight without disturbing stasis gold', () => {
    for (const side of ['blue', 'red'] as const) {
      const rig = createFamilyRig('gemini', { side, championClass: 'Fighter' });
      try {
        const ring = rig.baseRing.getObjectByName('team-ring-' + side) as Mesh;
        expect(ring).toBeInstanceOf(Mesh);
        expect(ring.scale.y).toBeCloseTo(0.2);

        ring.geometry.computeBoundingBox();
        const box = ring.geometry.boundingBox!;
        // +Z front chevron protrudes at least 2 detail voxels past the lateral and rear hoop bounds.
        expect(box.max.z - -box.min.z).toBeGreaterThan(0.08);
        expect(box.max.z - box.max.x).toBeGreaterThan(0.06);

        const pos = ring.geometry.getAttribute('position');
        const col = ring.geometry.getAttribute('color');
        let tipWhiteVertices = 0;
        for (let i = 0; i < pos.count; i++) {
          if (pos.getZ(i) > 0.34 && col.getX(i) > 0.72 && col.getY(i) > 0.72 && col.getZ(i) > 0.72) {
            tipWhiteVertices++;
          }
        }
        expect(tipWhiteVertices).toBeGreaterThan(0);

        expect(rig.baseRing.scale.toArray()).toEqual([1, 1, 1]);
        rig.setCombatHighlight(-0.5);
        expect(rig.baseRing.scale.toArray()).toEqual([1, 1, 1]);

        rig.setCombatHighlight(0.5);
        expect(rig.baseRing.scale.x).toBeCloseTo(1.09);
        expect(rig.baseRing.scale.y).toBeCloseTo(1.175);
        expect(rig.baseRing.scale.z).toBeCloseTo(1.09);
        expect(ring.scale.y).toBeCloseTo(0.2);

        rig.setCombatHighlight(2.4);
        expect(rig.baseRing.scale.x).toBeCloseTo(1.18);
        expect(rig.baseRing.scale.y).toBeCloseTo(1.35);
        expect(rig.baseRing.scale.z).toBeCloseTo(1.18);

        const ringMaterialBefore = ring.material;
        rig.setStasisGold(true);
        expect(ring.material).toBe(ringMaterialBefore);
        rig.setStasisGold(false);
        expect(ring.material).toBe(ringMaterialBefore);

        rig.setCombatHighlight(0);
        expect(rig.baseRing.scale.toArray()).toEqual([1, 1, 1]);
      } finally {
        rig.dispose();
      }
    }
  });

  it('amplifies live hero team rings during high-heat 5v5 clashes and resets dead or scrubbed heroes to 1.0', () => {
    const entities: Entity[] = SEAT_IDS.map((id) => ({ id, kind: 'hero', seatId: id }));
    const clashEvents: ReplayEvent[] = SEAT_IDS.map((seatId, idx) => ({
      kind: 'cast',
      tick: 18,
      seatId,
      slot: idx % 2 === 0 ? 'R' : 'Q',
      position: center,
      targetId: idx < 5 ? 'R1' : 'B1',
    }));
    const clashSpawns: ReplayFrameChange[] = SEAT_IDS.map((_, entity) => ({
      kind: 'spawn',
      entity,
      state: frameState({
        x: center.x + (entity < 5 ? -120 : 120),
        y: center.y + ((entity % 5) - 2) * 70,
        hp: 320,
        pose: 'attack',
      }),
    }));
    const index = new ReplayIndex({
      ...demo,
      entities,
      events: clashEvents,
      highlights: [],
      frames: {
        ...demo.frames,
        chunks: [encodeReplayChunk(0, [clashSpawns, ...Array.from({ length: 24 }, () => [])])],
      },
    });

    const renderSpy = vi.spyOn(WebGLRenderer.prototype, 'render');
    const canvas = document.createElement('canvas');
    Object.defineProperties(canvas, { clientWidth: { value: 1280 }, clientHeight: { value: 720 } });
    const stage = new Battlefield(canvas, index, lineup, () => {});

    try {
      const states = index.frame(20).slice();
      states[index.heroes.R5] = frameState({ ...states[index.heroes.R5]!, hp: 0, pose: 'dead' });
      const drawn = stage.draw(20, 1 / 60, 'auto', 'B1', states);
      expect(drawn.viewportCombatHeat).toBeGreaterThan(0.5);

      const scene = renderSpy.mock.lastCall![0] as Scene;
      const b1Root = scene.getObjectByName(index.replay.header.roster.B1.family)!;
      const r5Root = scene.getObjectByName(index.replay.header.roster.R5.family)!;
      const b1Ring = b1Root.getObjectByName('baseRing')!;
      const r5Ring = r5Root.getObjectByName('baseRing')!;

      expect(b1Ring.scale.x).toBeGreaterThan(1.08);
      expect(b1Ring.scale.y).toBeGreaterThan(1.15);
      expect(r5Ring.scale.toArray()).toEqual([1, 1, 1]);

      stage.resetPresentation();
      expect(b1Ring.scale.toArray()).toEqual([1, 1, 1]);
    } finally {
      stage.dispose();
    }
  });
});

describe('minion health bar teamfight de-noising', () => {
  const replay = makeM1Fixture().replay;
  const minions = [
    { id: 'full-melee', kind: 'minion', minionKind: 'melee', side: 'red', lane: 'mid' },
    { id: 'chip-melee', kind: 'minion', minionKind: 'melee', side: 'red', lane: 'mid' },
    { id: 'low-ranged', kind: 'minion', minionKind: 'ranged', side: 'blue', lane: 'mid' },
    { id: 'full-siege', kind: 'minion', minionKind: 'siege', side: 'blue', lane: 'mid' },
    { id: 'wounded-siege', kind: 'minion', minionKind: 'siege', side: 'red', lane: 'mid' },
    { id: 'wounded-super', kind: 'minion', minionKind: 'super', side: 'blue', lane: 'mid' },
  ] as const satisfies readonly Entity[];

  const spawn = (entity: number, hp: number): ReplayFrameChange => ({
    kind: 'spawn',
    entity,
    state: { ...center, hp, pose: 'move', headingDeg: 0, mana: 0, shield: 0 },
  });

  it('matches legacy behavior at combatHeat = 0 and suppresses full/mildly-wounded ordinary minions at combatHeat = 0.7 while keeping siege/super readable', () => {
    const chunks = [
      encodeReplayChunk(0, [
        [
          spawn(0, 120),
          spawn(1, 120),
          spawn(2, 100),
          spawn(3, 210),
          spawn(4, 210),
          spawn(5, 300),
        ],
        [
          { kind: 'update', entity: 1, state: { hp: 80 } }, // 66.7% HP (>= 0.35)
          { kind: 'update', entity: 2, state: { hp: 30 } }, // 30.0% HP (< 0.35)
          { kind: 'update', entity: 4, state: { hp: 168 } }, // 80.0% HP siege
          { kind: 'update', entity: 5, state: { hp: 240 } }, // 80.0% HP super
        ],
      ]),
    ];
    const index = new ReplayIndex({ ...replay, entities: minions, events: [], frames: { ...replay.frames, chunks } });
    const scene = new Scene();
    const pos = new Vector3(0, 0.5, 0);
    const bars = new MinionBars(scene, minions.length, new CombatCues(index));
    const mesh = scene.getObjectByName('minion-health-bars') as InstancedMesh;
    const state = mesh.geometry.getAttribute('barState');

    const draw = (dist: number, heat?: number) => {
      if (heat === undefined) bars.beginFrame(dist, 1);
      else bars.beginFrame(dist, 1, heat);
      const frame = index.frame(1);
      minions.forEach((m, i) => bars.add(i, m.side, m.minionKind, frame[i]?.hp ?? 0, pos));
      bars.endFrame();
      return Array.from({ length: mesh.count }, (_, i) => ({
        hpRatio: state.getX(i),
        sideRed: state.getY(i),
        alpha: state.getZ(i),
        elite: state.getW(i),
      }));
    };

    try {
      // combatHeat = 0 (default and explicit) matches legacy behavior 100%.
      const defaultClose = draw(8.0);
      const zeroClose = draw(8.0, 0);
      expect(zeroClose).toEqual(defaultClose);
      expect(zeroClose).toHaveLength(6);
      expect(zeroClose[0]!.alpha).toBeCloseTo(0.55);
      expect(zeroClose[1]!.alpha).toBeCloseTo(0.98);
      expect(draw(11.0, 0)).toHaveLength(4);

      // Moderate heat (> 0.36, < 0.56) hides full-HP bars even when zoomed in <= 8.8.
      const skirmishClose = draw(8.0, 0.42);
      expect(skirmishClose).toHaveLength(4);
      expect(skirmishClose.every((b) => b.hpRatio < 1)).toBe(true);

      // High teamfight heat (0.7 >= 0.56) culls full-HP + mildly wounded melee/ranged,
      // dims last-hittable (< 35% HP) ranged to 0.28..0.45, and keeps wounded siege/super readable.
      const teamfight = draw(8.0, 0.7);
      expect(teamfight).toHaveLength(3);

      const [lowOrdinary, siegeBar, superBar] = teamfight;
      expect(lowOrdinary!.elite).toBe(0);
      expect(lowOrdinary!.hpRatio).toBeCloseTo(0.3);
      expect(lowOrdinary!.alpha).toBeGreaterThanOrEqual(0.28);
      expect(lowOrdinary!.alpha).toBeLessThanOrEqual(0.45);

      const expectedEliteAlpha = 0.98 * (1 - 0.35 * MathUtils.smoothstep(0.7, 0.4, 0.85));
      expect(siegeBar!.elite).toBe(1);
      expect(siegeBar!.hpRatio).toBeCloseTo(0.8);
      expect(siegeBar!.alpha).toBeCloseTo(expectedEliteAlpha, 5);
      expect(superBar!.elite).toBe(1);
      expect(superBar!.hpRatio).toBeCloseTo(0.8);
      expect(superBar!.alpha).toBeCloseTo(expectedEliteAlpha, 5);
      expect(siegeBar!.alpha).toBeGreaterThan(lowOrdinary!.alpha);
    } finally {
      bars.dispose();
    }
  });
});
