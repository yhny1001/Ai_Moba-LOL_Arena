import { describe, expect, it } from 'vitest';
import { InstancedMesh, Mesh, MeshStandardMaterial, Object3D } from 'three';
import {
  encodeReplayChunk,
  RIFT_MAP_SPEC as map,
  SEAT_IDS,
  type ItemId,
  type ReplayEvent,
  type ReplayFrameChange,
  type ReplayFrameState,
} from '@arena/protocol';
import { createFamilyRig } from '@arena/voxkit';
import { bySeat, CATALOG, resolveChampion } from '../src/data/catalog.js';
import { createDemoReplay } from '../src/data/demo-replay.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { TacticalCommsFx } from '../src/stage/effects.js';
import { forEachCombatCue } from '../src/stage/stageAudioBridge.js';
import { StagePresentation } from '../src/stage/stagePresentation.js';

const demo = createDemoReplay();
const center = map.center;

function buildReplayWithEvents(events: ReplayEvent[], durationTicks = 160) {
  const entities = SEAT_IDS.map((seatId) => ({ kind: 'hero' as const, id: seatId, seatId }));
  const spawn: ReplayFrameChange[] = SEAT_IDS.map((seatId, i) => ({
    kind: 'spawn',
    entity: i,
    state: {
      x: center.x + (i < 5 ? -180 : 220) + (i % 5) * 40,
      y: center.y + (i % 5) * 35,
      hp: 1500,
      mana: 400,
      shield: 0,
      headingDeg: i < 5 ? 90 : 270,
      pose: i === 2 ? 'stunned' : 'idle',
    } as ReplayFrameState,
  }));
  const ticks: ReplayFrameChange[][] = [spawn];
  for (let t = 1; t <= durationTicks; t++) ticks.push([]);
  const chunk = encodeReplayChunk(0, ticks);
  const replay = {
    ...demo,
    header: { ...demo.header, durationTicks },
    entities,
    events: events.slice().sort((a, b) => a.tick - b.tick),
    highlights: [],
    economySamples: demo.economySamples.filter((s) => s.tick <= durationTicks),
    frames: { encoding: 'arena-delta-varint-v1' as const, chunks: [chunk] },
  };
  return new ReplayIndex(replay);
}

function meshCountMap(fx: TacticalCommsFx) {
  const counts: Record<string, number> = {};
  for (const child of fx.root.children) {
    if (child instanceof InstancedMesh && child.count > 0) counts[child.name] = child.count;
  }
  return counts;
}

describe('Zhonya golden statue material & S16 active-item 3D VFX/SFX', () => {
  it('swaps body & weapon meshes to metallic 24K gold on setStasisGold while keeping baseRing untouched, and restores cleanly', () => {
    const rig = createFamilyRig('claude', { side: 'blue', championClass: 'Mage' });
    try {
      rig.equipWeapon('orb_arcane', 'Mage');
      const collect = (node: Object3D, skip?: Object3D): Mesh[] => {
        if (node === skip) return [];
        const out: Mesh[] = [];
        if (node instanceof Mesh) out.push(node);
        for (const c of node.children) out.push(...collect(c, skip));
        return out;
      };
      const bodyMeshes = collect(rig.root, rig.baseRing);
      const ringMeshes = collect(rig.baseRing);
      expect(bodyMeshes.length).toBeGreaterThan(5);
      expect(ringMeshes.length).toBeGreaterThan(0);

      const originalBodyMats = bodyMeshes.map((m) => m.material);
      const originalRingMats = ringMeshes.map((m) => m.material);

      rig.setStasisGold(true);
      expect(rig.isStasisGold).toBe(true);
      for (const m of bodyMeshes) {
        const mat = m.material as MeshStandardMaterial;
        expect(mat).toBeInstanceOf(MeshStandardMaterial);
        expect(mat.name).toBe('zhonya-stasis-gold');
        expect(mat.metalness).toBeGreaterThanOrEqual(0.85);
        expect(mat.roughness).toBeLessThanOrEqual(0.25);
        expect(mat.vertexColors).toBe(false);
      }
      for (const [i, m] of ringMeshes.entries()) expect(m.material).toBe(originalRingMats[i]);

      rig.setStasisGold(false);
      expect(rig.isStasisGold).toBe(false);
      for (const [i, m] of bodyMeshes.entries()) expect(m.material).toBe(originalBodyMats[i]);
    } finally {
      rig.dispose();
    }
  });

  it('tracks zhonya_stasis on HeroPose across forward/backward scrub and draws golden aura + shatter without dizzy stars', () => {
    const events: ReplayEvent[] = [
      { kind: 'cast', tick: 20, position: center, seatId: 'B3', slot: 'ITEM_ACTIVE', itemId: 'zhonya_hourglass' },
      { kind: 'transform', tick: 20, position: center, seatId: 'B3', formId: 'zhonya_stasis', active: true },
      { kind: 'transform', tick: 70, position: center, seatId: 'B3', formId: 'zhonya_stasis', active: false },
    ];
    const index = buildReplayWithEvents(events, 120);
    const champions = bySeat((s) => resolveChampion(index.replay.header.roster[s].championId, CATALOG)!);
    const pres = new StagePresentation(index, champions);
    const fx = new TacticalCommsFx();
    try {
      const sampleAt = (tick: number) => {
        const frame = index.frame(tick);
        return { frame, res: pres.sample(tick, 0.05, 'auto', 'B3', frame, 1280, 720) };
      };
      const before = sampleAt(10);
      expect(before.res.heroes.B3?.stasis).toBeUndefined();

      const mid = sampleAt(35);
      expect(mid.res.heroes.B3?.stasis).toBe(20);
      expect(mid.res.overlay.vitals.B3.stunned).toBe(false);
      fx.update(index, 35, mid.frame, champions, [], []);
      const midCounts = meshCountMap(fx);
      expect(midCounts.ring ?? 0).toBeGreaterThan(0);
      expect(midCounts.arc ?? 0).toBeGreaterThan(0);
      expect(midCounts.star ?? 0).toBe(0);

      // Golden shatter right after stasis ends
      const after = sampleAt(72);
      expect(after.res.heroes.B3?.stasis).toBeUndefined();
      fx.update(index, 72, after.frame, champions, [], []);
      const shatterCounts = meshCountMap(fx);
      expect(shatterCounts.shockwave ?? 0).toBeGreaterThan(0);
      expect(shatterCounts.crystal ?? 0).toBeGreaterThan(0);

      // Rewind scrub back into stasis stays deterministic
      const rewound = sampleAt(40);
      expect(rewound.res.heroes.B3?.stasis).toBe(20);
    } finally {
      fx.dispose();
    }
  });

  it('draws distinct 3D VFX and emits spatial SFX cues for all major S16 active items', () => {
    const cases: readonly { itemId: ItemId; sampleOffset: number; expectedCue: string; minMesh: string }[] = [
      { itemId: 'zhonya_hourglass', sampleOffset: 4, expectedCue: 'missile_parry', minMesh: 'shockwave' },
      { itemId: 'redemption', sampleOffset: 20, expectedCue: 'heal_proc', minMesh: 'disc' },
      { itemId: 'redemption', sampleOffset: 54, expectedCue: 'heal_proc', minMesh: 'shaft' },
      { itemId: 'locket', sampleOffset: 8, expectedCue: 'shield_proc', minMesh: 'hexDome' },
      { itemId: 'gargoyle_plate', sampleOffset: 8, expectedCue: 'shield_proc', minMesh: 'hexDome' },
      { itemId: 'hextech_rocketbelt', sampleOffset: 6, expectedCue: 'cast_clockwork_tech', minMesh: 'crystal' },
      { itemId: 'hextech_gunblade', sampleOffset: 4, expectedCue: 'cast_lightning_arc', minMesh: 'shaft' },
      { itemId: 'stridebreaker', sampleOffset: 5, expectedCue: 'cast_frost_shard', minMesh: 'slamArc' },
      { itemId: 'ravenous_hydra', sampleOffset: 5, expectedCue: 'cast_heavy_blood', minMesh: 'slamArc' },
      { itemId: 'titanic_hydra', sampleOffset: 5, expectedCue: 'cast_stone_quake', minMesh: 'slamArc' },
      { itemId: 'profane_hydra', sampleOffset: 5, expectedCue: 'cast_shadow_blade', minMesh: 'slamArc' },
      { itemId: 'quicksilver_sash', sampleOffset: 5, expectedCue: 'summoner_cleanse', minMesh: 'shockwave' },
      { itemId: 'mercurial_scimitar', sampleOffset: 5, expectedCue: 'summoner_cleanse', minMesh: 'shockwave' },
      { itemId: 'mikaels_blessing', sampleOffset: 5, expectedCue: 'summoner_cleanse', minMesh: 'shockwave' },
      { itemId: 'shurelyas_battlesong', sampleOffset: 6, expectedCue: 'cast_holy_bloom', minMesh: 'shockwave' },
      { itemId: 'ghostblade', sampleOffset: 6, expectedCue: 'cast_shadow_blade', minMesh: 'shockwave' },
      { itemId: 'actualizer', sampleOffset: 6, expectedCue: 'cast_arcane_beam', minMesh: 'crystal' },
    ];
    const fx = new TacticalCommsFx();
    try {
      for (const c of cases) {
        const events: ReplayEvent[] = [
          {
            kind: 'cast',
            tick: 20,
            position: center,
            seatId: 'B1',
            slot: 'ITEM_ACTIVE',
            itemId: c.itemId,
            targetPos: { x: center.x + 360, y: center.y + 80 },
          },
        ];
        const index = buildReplayWithEvents(events, 120);
        const champions = bySeat((s) => resolveChampion(index.replay.header.roster[s].championId, CATALOG)!);
        const t = 20 + c.sampleOffset;
        const frame = index.frame(t);
        fx.update(index, t, frame, champions, [], []);
        const counts = meshCountMap(fx);
        expect(counts[c.minMesh] ?? 0, `${c.itemId}@+${c.sampleOffset} ${c.minMesh}`).toBeGreaterThan(0);

        const cues: string[] = [];
        forEachCombatCue(
          index,
          champions,
          19,
          20,
          {
            projectViewport: () => ({ ndcX: 0, ndcY: 0, inFront: true, inView: true }),
            cameraDist: 10,
            cameraMode: 'auto',
            viewportCombatHeat: 0.4,
            impacts: [],
            transitions: [],
          },
          (cue) => cues.push(cue),
        );
        expect(cues, `${c.itemId} SFX`).toContain(c.expectedCue);
      }
    } finally {
      fx.dispose();
    }
  });
});
