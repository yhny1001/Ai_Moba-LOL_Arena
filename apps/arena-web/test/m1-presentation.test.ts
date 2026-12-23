import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { Group, InstancedMesh, Matrix4, MeshBasicMaterial, Scene, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  CompanionKindSchema,
  decodeReplayChunk,
  encodeReplayChunk,
  REPLAY_FRAME_ENCODING,
  REPLAY_FRAME_ENCODING_V2,
  VfxThemeSchema,
  type AnimStyle,
  type ReplayEvent,
  type ReplayFrameChange,
  type SeatId,
} from '@arena/protocol';
import { createCompanionRig, createFamilyRig } from '@arena/voxkit';
import { CATALOG, lanesForChampion, parseChampionPool } from '../src/data/catalog.js';
import { WeaponCrest } from '../src/hud/art.js';
import { ResourceStrip } from '../src/hud/BottomScoreboard.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { unpackStageReplay } from '../src/services/stageReplay.js';
import { focusDurationMs, focusEnvelope, highlightFocusTrack } from '../src/stage/broadcastFraming.js';
import { audioAssetPath, type CombatCue } from '../src/stage/audioContracts.js';
import { synthesizeCue } from '../src/stage/designedSound.js';
import { TacticalCommsFx } from '../src/stage/effects.js';
import { elementThemes } from '../src/stage/elementThemes.js';
import { HeroPerformance } from '../src/stage/heroPerformance.js';
import { world } from '../src/stage/island.js';
import { drawSignature, signatureForCast, signatureRegistry, signatureStyles } from '../src/stage/signatureVfx.js';
import { castAnchor, missileBindings, stageOfCast } from '../src/stage/skillPresentation.js';
import { forEachCombatCue } from '../src/stage/stageAudioBridge.js';
import { StagePresentation, ultimateReadouts } from '../src/stage/stagePresentation.js';
import { PoseTimeline, replayCinematics } from '../src/stage/timeline.js';
import { resourceBar, WorldMarkTimeline } from '../src/stage/worldLabels.js';
import { cast, center, collision, lineup, m1Catalog, makeM1Fixture, orb } from './m1-replay-fixture.js';

const fixture = makeM1Fixture(),
  index = new ReplayIndex(fixture.replay);
const view = {
  cameraMode: 'auto' as const,
  cameraDist: 9,
  viewportCombatHeat: 0,
  impacts: [],
  transitions: [],
  projectViewport: (p: { x: number; y: number }) => ({
    ndcX: (p.x - 8000) / 1000,
    ndcY: 0,
    inFront: true,
    inView: true,
  }),
};
const brush = () => ({ line: vi.fn(), ring: vi.fn(), chip: vi.fn() });

describe('material and signature layers', () => {
  it('gives every protocol theme two identifiable PCM voices, two colors and a real impact shape', () => {
    expect(Object.keys(elementThemes)).toEqual(VfxThemeSchema.options);
    expect(new Set(Object.values(elementThemes).map((s) => s.core)).size).toBe(15);
    expect(new Set(Object.values(elementThemes).map((s) => s.particle)).size).toBeGreaterThan(5);
    const tones = new Set<string>();
    for (const theme of VfxThemeSchema.options)
      for (const part of ['cast', 'hit'] as const) {
        const cue = `${part}_${theme}` as const,
          pcm = synthesizeCue(cue);
        tones.add(String(pcm.slice(120, 125)));
        expect(pcm.some((value) => Math.abs(value) > 0.25)).toBe(true);
        expect(
          readFileSync(new URL('../public/assets/audio/' + audioAssetPath(cue), import.meta.url)).length,
        ).toBeGreaterThan(1000);
      }
    expect(tones.size).toBe(30);
  });
  it('dispatches all twelve stars, independent of model family, including every multi-slot signature', () => {
    expect(Object.keys(signatureRegistry).length).toBeGreaterThanOrEqual(32);
    for (const h of m1Catalog) {
      const slots = signatureRegistry[h.slug.replace(/_/g, '')]!;
      for (const [slot, id] of Object.entries(slots)) {
        expect(signatureForCast(h, slot as 'Q' | 'W' | 'E' | 'R', 2)).toBe(id);
        expect(synthesizeCue(`sig_${id}`).length).toBeGreaterThan(1000);
      }
    }
    expect(signatureForCast(m1Catalog[10]!, 'Q', 1)).toBeUndefined();
    expect(signatureForCast(CATALOG[0]!, 'R', 0)).toBeUndefined();
    expect(signatureForCast({ ...CATALOG[0]!, slug:'pyke' }, 'R', 0)).toBeUndefined();
    for (const id of Object.keys(signatureStyles) as (keyof typeof signatureStyles)[]) {
      const b = brush();
      drawSignature(id, {
        brush: b,
        from: new Vector3(),
        to: new Vector3(0.8, 0, 0),
        age: 5,
        radius: 0.6,
        stage: 1,
        heading: 0,
      });
      expect(b.line.mock.calls.length + b.ring.mock.calls.length + b.chip.mock.calls.length).toBeGreaterThan(0);
    }
  });
  it('switches the Lux warning to a broad gold beam, and emits five distinct prison walls', () => {
    const b = brush(),
      sample = { brush: b, from: new Vector3(), to: new Vector3(3, 0, 0), age: 1, radius: 0.5, stage: 0, heading: 0 };
    drawSignature('lux_laser', sample);
    expect(b.line.mock.calls[0]!.slice(2)).toEqual([0.012, 0xff343c]);
    b.line.mockClear();
    drawSignature('lux_laser', { ...sample, age: 8 });
    expect(b.line.mock.calls[0]![2]).toBeGreaterThan(0.1);
    expect(b.line.mock.calls[1]![3]).toBe(0xffffed);
    b.line.mockClear();
    drawSignature('thresh_prison', sample);
    expect(b.line.mock.calls.filter((c) => c[3] === 0x80ffc0)).toHaveLength(5);
  });
  it('uses a recorded source cast when a later spell shares a projectile type', () => {
    const { replay } = fixture;
    const entities = replay.entities.map(e => e.kind === 'skillshot' && e.id === 'stopped'
      ? { ...e, sourceCast: { slot: 'W' as const, tick: 6 } } : e);
    const events = [...replay.events, cast(6, 'B5', 'W')].sort((a, b) => a.tick - b.tick);
    const binding = missileBindings(new ReplayIndex({ ...replay, entities, events }), lineup).missiles.get('stopped');
    expect(binding?.cast).toMatchObject({ seatId: 'B5', slot: 'W', tick: 6 });
  });
  it('stops pooled projectile heads at contact, shatters at the recorded position and centers shockwave on the orb', () => {
    const fx = new TacticalCommsFx(),
      get = (n: string) => fx.root.getObjectByName(n) as InstancedMesh;
    const draw = (t: number) => fx.update(index, t, index.frame(t), lineup, [], []);
    try {
      expect(missileBindings(index, lineup).missiles.get('stopped')?.cast?.tick).toBe(10);
      draw(15.5);
      expect(get('ribbonSpine').count).toBeGreaterThan(0);
      draw(16);
      expect(get('ribbonSpine').count).toBe(0);
      expect(get('crystal').count).toBeGreaterThanOrEqual(11);
      const matrix = new Matrix4();
      get('shockwave').getMatrixAt(0, matrix);
      expect(matrix.elements[12]).toBeCloseTo(world(collision).x);
      expect(matrix.elements[14]).toBeCloseTo(world(collision).z);
      draw(24);
      get('voidSpit').getMatrixAt(0, matrix);
      expect(matrix.elements[12]).toBeCloseTo(world(orb).x);
      expect(matrix.elements[14]).toBeCloseTo(world(orb).z);
      draw(46);
      expect(get('ribbonSpine').count).toBe(0);
      draw(16);
      expect(get('crystal').count).toBeGreaterThanOrEqual(11);
      const hook = { ...lineup, B5: { ...lineup.B5, slug: 'thresh' } };
      fx.update(index, 15.5, index.frame(15.5), hook, [], []);
      expect(get('chain').count).toBeGreaterThan(0);
      fx.update(index, 16, index.frame(16), hook, [], []);
      expect(get('chain').count).toBe(0);
    } finally {
      fx.dispose();
    }
  });
  it('restores the combat shockwave after seeking back from the faded nexus explosion', () => {
    const fx = new TacticalCommsFx();
    const shockwave = fx.root.getObjectByName('shockwave') as InstancedMesh;
    const material = shockwave.material as MeshBasicMaterial;
    try {
      fx.update(index, 100, index.frame(100), lineup, [], [], { position: center, side: 'red', seconds: 1.849 });
      expect(material.opacity).toBeLessThan(.01);
      fx.update(index, 16, index.frame(16), lineup, [], []);
      expect(shockwave.count).toBeGreaterThan(0);
      expect(material.opacity).toBe(.78);
    } finally { fx.dispose(); }
  });
  it('emits spatial signature, parry, hit and proc cues once at exact event boundaries', () => {
    const cues: { cue: CombatCue; tick: number; pan: number }[] = [];
    for (const [a, b] of [
      [9, 16],
      [16, 30],
      [30, 55],
    ] as const)
      forEachCombatCue(index, lineup, a, b, view, (cue, s, tick) => cues.push({ cue, tick, pan: s.ndcX }));
    expect(cues).toContainEqual({ cue: 'missile_parry', tick: 16, pan: 0.32 });
    expect(cues.filter((c) => c.cue === 'missile_parry')).toHaveLength(1);
    expect(cues).toContainEqual({ cue: 'hit_arcane_beam', tick: 46, pan: 0.32 });
    expect(cues).toContainEqual({ cue: 'sig_orianna_vortex', tick: 20, pan: (orb.x - 8000) / 1000 });
    expect(cues.map((c) => c.cue)).toEqual(
      expect.arrayContaining(['sig_pyke_cross', 'sig_orianna_vortex', 'sig_vayne_silver', 'mark_impact']),
    );
  });
});

describe('replay pose, gear and HUD sampling', () => {
  it('continues snapshot stacks from the next attributed impact and clears the third silver ring', () => {
    const replay = fixture.replay;
    const frames = Array.from(decodeReplayChunk(replay.frames.chunks[0]!), (row) => [...row]);
    frames[4]!.push({ kind: 'update', entity: index.heroes.R4, state: { hp: 790 } });
    const events = [...replay.events, cast(3, 'B4', 'AA', 'R4')].sort((a, b) => a.tick - b.tick);
    const recorded = new ReplayIndex({
      ...replay,
      events,
      frames: { ...replay.frames, chunks: [encodeReplayChunk(0, frames)] },
    });
    const tracker = new WorldMarkTimeline(recorded, lineup);
    expect([3, 4, 10, 3].map((t) => tracker.sample('R4', t, 0.6).silver)).toEqual([2, 3, 0, 2]);
  });
  it('validates seven transient entity indices and stat extensions while rejecting malformed input', () => {
    expect([...index.companions.values()].map((e) => e.companionKind)).toEqual(CompanionKindSchema.options);
    expect(index.stats.R4[0]?.marks?.hemorrhage?.stacks).toBe(4);
    const direct = fixture.manifest.entities.map((e) =>
      'companionKind' in e ? { id: e.id, owner: e.owner, kind: e.companionKind } : e,
    );
    expect(unpackStageReplay({ ...fixture.manifest, entities: direct }, fixture.bytes).companions).toEqual(
      fixture.replay.companions,
    );
    expect(() =>
      unpackStageReplay(
        {
          ...fixture.manifest,
          entities: [
            ...fixture.manifest.entities,
            { kind: 'companion', companionKind: 'unknown', owner: 'B1', id: 'bad' },
          ],
        },
        fixture.bytes,
      ),
    ).toThrow();
    expect(() => unpackStageReplay(fixture.manifest, fixture.bytes.slice(0, -1))).toThrow();
    expect(parseChampionPool(CATALOG)).toHaveLength(64);
    expect(parseChampionPool(m1Catalog)).toHaveLength(12);
    expect(
      parseChampionPool(Array.from({ length: 112 }, (_, i) => ({ ...m1Catalog[i % 12]!, slug: 'hero_' + i }))),
    ).toHaveLength(112);
    expect(lanesForChampion(lineup.B2)).toEqual(['jungle', 'support']);
  });
  const pose = (id: SeatId, t: number) => {
    const frames = index.frame(t),
      i = index.heroes[id];
    return new PoseTimeline(index).layered(id, lineup[id], t, 1 / 60, frames[i]!, frames, 0, index.movement(i, t))!;
  };
  it('separates moving legs from target-facing strikes; snaps action height and hair after a seek', () => {
    const walk = pose('B1', 11);
    expect(pose('B1', 28).input.face).toBe('fierce');
    expect(pose('B2', 26).input.face).toBe('happy');
    expect(walk.input).toMatchObject({ gait: 'run_normal', binding: { style: 'spin_360', upperBodyOnly: true } });
    expect(Math.abs(walk.input.upperAimYawOffset!)).toBeGreaterThan(0.2);
    const rig = createFamilyRig('qwen'),
      scene = new Scene(),
      actor = new HeroPerformance(rig, scene, index, 'R1', lineup.R1);
    rig.root.scale.setScalar(0.41);
    scene.add(rig.root);
    try {
      const airborne = pose('R1', 30);
      expect(airborne.input).toMatchObject({ face: 'dizzy', binding: { style: 'airborne_tumble' } });
      expect(actor.draw(airborne, true, true)).toBeCloseTo(0.72);
      expect(rig.root.scale.x).toBeCloseTo(0.41 * 1.22);
      const land = pose('R1', 77.5);
      rig.root.position.y = 0;
      expect(actor.draw(land, true, true)).toBe(0);
      expect(rig.root.scale.x).toBeCloseTo(0.41);
      for (const style of ['leap_slam', 'flying_kick', 'roundhouse_kick'] as AnimStyle[]) {
        expect(rig.snapPose({ timeSec: 0.5, dtSec: 0, progress: 0.45, binding: { style } }).liftY).toBeGreaterThan(0.2);
      }
      const states = index.frame(11);
      expect(new PoseTimeline(index).layered('B1', CATALOG[0]!, 11, 0, states[0]!, states, 0, 0)).toBeUndefined();
    } finally {
      actor.dispose();
      rig.dispose();
    }
  });
  it('copies the owner pose to the shadow and releases the four frozen ghosts and ribbon after a rewind', () => {
    const scene = new Scene(),
      rig = createFamilyRig('qwen'),
      perf = new HeroPerformance(rig, scene, index, 'R3', lineup.R3);
    rig.equipWeapon(lineup.R3.weaponId);
    scene.add(rig.root);
    const shadow = createCompanionRig('shadow', 'red', { owner: rig });
    shadow.root.position.x = 4;
    try {
      for (let n = 0; n < 10; n++) {
        rig.root.position.x = n * 0.1;
        rig.root.rotation.y = 0.8;
        const input = {
          timeSec: n / 30,
          dtSec: 1 / 30,
          progress: 0.36 + n * 0.025,
          binding: { style: 'cross_x_slash' as const },
        };
        perf.draw({ input, lift: 0, ghost: true, recoil: 0 }, n === 0, true);
      }
      shadow.update(0.3);
      expect(shadow.armR.quaternion.equals(rig.armR.quaternion)).toBe(true);
      expect(shadow.root.rotation.y).toBeCloseTo(0.8);
      expect(shadow.root.position.x).toBe(4);
      const ghosts = scene.getObjectByName('afterimages') as Group;
      expect(ghosts.children.filter((c) => c.visible)).toHaveLength(4);
      const ribbon = scene.getObjectByName('weapon-trail')!;
      expect(ribbon.visible).toBe(true);
      perf.draw(pose('R3', 0), true, true);
      expect(ghosts.children.some((c) => c.visible) || ribbon.visible).toBe(false);
      perf.dispose();
      expect(scene.children).toEqual([rig.root]);
    } finally {
      shadow.dispose();
      perf.dispose();
      rig.dispose();
    }
  });
  it('reads all five resources, named marks, execution threshold and charges at any playhead', () => {
    const t = new WorldMarkTimeline(index, lineup),
      state = index.frame(0)[0]!;
    const colors = [];
    for (const type of ['mana', 'energy', 'fury', 'none', 'ammo'] as const) {
      const bar = resourceBar({ ...lineup.B1, resourceType: type }, state, { resource: 3, maxResource: 4 });
      colors.push(bar.color);
      expect(bar.fraction).toBe(type === 'none' ? 0 : 0.75);
      const html = renderToStaticMarkup(createElement(ResourceStrip, { value: bar }));
      if (type === 'none') expect(html).toBe('');
      else expect(html).toContain('data-resource="' + type + '"');
      if (type === 'ammo') expect(bar.rounds).toBe(3);
    }
    expect(new Set(colors).size).toBe(5);
    const sett = { ...lineup.B1, slug: 'sett', resourceType: 'none' as const };
    expect(resourceBar(sett, state).type).toBe('none');
    expect(resourceBar(sett, state, undefined, 60).fraction).toBe(.6);
    expect(resourceBar(sett, state, undefined, 100).color).not.toBe(resourceBar(sett, state, undefined, 60).color);
    expect(resourceBar(CATALOG[0]!, state).type).toBe('mana');
    expect(t.sample('R4', 12, 0.2)).toMatchObject({ blood: 4, silver: 2, charges: 'W·2', execute: 0.25 });
    expect(t.sample('R4', 27, 0.8)).toMatchObject({ blood: 5, silver: 2, execute: undefined });
    expect(t.sample('R4', 56, 0.3).silver).toBe(3);
    expect(t.sample('R4', 62, 0.3).silver).toBe(0);
    expect(t.sample('B1', 54, 0.2)).toMatchObject({ deathSeconds: 2, execute: undefined });
    expect(t.sample('R4', 12, 0.2).blood).toBe(4);
    expect(renderToStaticMarkup(createElement(WeaponCrest, { id: 'pyke_harpoon' }))).toContain('<path');
  });
  it('only focuses a unique three-hero knock-up, a chain kill or a steal and reaches 8% halfway through 380 ms', () => {
    const row = index.replay.events.find((e) => e.kind === 'airborne')!;
    const score = (events: ReplayEvent[]) =>
      highlightFocusTrack(new ReplayIndex({ ...index.replay, events, highlights: [] }));
    expect(score([cast(20, 'B3', 'R'), row, row, row])).toHaveLength(0);
    expect(highlightFocusTrack(index)).toEqual([{ tick: 22, position: orb }]);
    expect(replayCinematics(index, undefined, lineup).marks).toContainEqual({
      tick: 22,
      position: orb,
      kind: 'mass_control',
    });
    const kill = (tick: number, victim: SeatId) => ({
      kind: 'kill' as const,
      tick,
      position: center,
      killer: 'B2' as const,
      victim,
      assists: [],
      streak: 1,
    });
    expect(
      score([
        kill(1, 'R1'),
        kill(5, 'R2'),
        {
          kind: 'epic_objective',
          monster: 'baron',
          creditedSide: 'blue',
          slayer: 'B2',
          stolen: true,
          position: center,
          tick: 12,
        },
      ]).map((e) => e.tick),
    ).toEqual([5, 12]);
    expect(focusDurationMs).toBe(380);
    expect(1 + 0.08 * focusEnvelope(190)).toBeCloseTo(1.08);
    expect(focusEnvelope(0) + focusEnvelope(380)).toBe(0);
    const qs = [cast(3, 'B1', 'Q'), cast(9, 'B1', 'Q'), cast(14, 'B1', 'Q')];
    const testIndex = new ReplayIndex({ ...index.replay, events: qs });
    expect(qs.map((q) => stageOfCast(testIndex, q, m1Catalog[10]!.kit.Q))).toEqual([0, 1, 2]);
  });

  it.each(['recall', 'channel'] as const)('holds the whole %s window and snaps at completion, including on rewind', pose => {
    const start = { ...index.frame(0)[0]!, x: 4000, y: 2500, pose };
    const frames: ReplayFrameChange[][] = Array.from({ length: 164 }, () => []);
    frames[0] = [{ kind: 'spawn', entity: 0, state: start }];
    frames[160] = [{ kind: 'update', entity: 0, state: { x: 2100, y: 1600, pose: 'idle' } }];
    frames[163] = [{ kind: 'update', entity: 0, state: { x: 2120, pose: 'move' } }];
    const encoding = REPLAY_FRAME_ENCODING_V2;
    const sample = new ReplayIndex({ ...fixture.replay, header: { ...fixture.replay.header, durationTicks: 163 },
      frames: { encoding, chunks: [encodeReplayChunk(0, frames.slice(0, 80), encoding),
        encodeReplayChunk(80, [[{ kind: 'spawn', entity: 0, state: start }], ...frames.slice(81)], encoding)] } });
    expect(sample.frame(160)[0]).toMatchObject({ x: 2100, y: 1600, pose: 'idle' });
    for (const t of [159.999, 159, 110.5, 80.25, 79.99, .5]) {
      expect(sample.frame(t)[0]).toEqual(start);
      expect(sample.speed(0, t)).toBe(0);
      expect(sample.movement(0, t)).toBeUndefined();
    }
    expect(sample.frame(161.75)[0]!.x).toBe(2100);
    expect(sample.frame(162)[0]!.x).toBe(2100);
    expect(sample.frame(162.5)[0]!.x).toBe(2110);
    expect(sample.speed(0, 162.5)).toBe(20);
  });
  it('interpolates a dash, then snaps a 425-unit flash and emits its silhouettes at the landing tick', () => {
    const start = { ...index.frame(0)[0]!, ...center };
    const encoding = REPLAY_FRAME_ENCODING_V2;
    const x = start.x;
    const sample = new ReplayIndex({ ...fixture.replay, frames: { encoding, chunks: [encodeReplayChunk(0, [
      [{ kind: 'spawn', entity: 0, state: start }],
      [{ kind: 'update', entity: 0, state: { x: x + 180 } }],
      [{ kind: 'update', entity: 0, state: { x: x + 605 } }],
      [{ kind: 'update', entity: 0, state: { x: x + 625 } }],
    ], encoding)] } });
    expect(sample.frame(.5)[0]!.x).toBe(x + 90);
    expect(sample.frame(1.5)[0]!.x).toBe(x + 180);
    expect(sample.speed(0, 1.5)).toBe(0);
    const rig = createFamilyRig('qwen'), scene = new Scene();
    const perf = new HeroPerformance(rig, scene, sample, 'B1', lineup.B1);
    scene.add(rig.root);
    try {
      for (const tick of [1.5, 1.99, 2]) {
        rig.root.position.x = world(sample.frame(tick)[0]!).x;
        perf.draw({ input: { timeSec: tick / 20, dtSec: 1 / 60 }, lift: 0, ghost: true, recoil: 0 }, false, true);
      }
      expect(sample.frame(2)[0]!.x).toBe(x + 605);
      expect(rig.root.position.x).toBeCloseTo(world({ x: x + 605, y: start.y }).x);
      expect(scene.getObjectByName('afterimages')!.children.filter(c => c.visible)).toHaveLength(4);
    } finally { perf.dispose(); rig.dispose(); }
  });
  it('snaps a short recorded flash and both ends of a short shadow exchange', () => {
    const start = { ...index.frame(0)[0]!, ...center }, x = start.x, encoding = REPLAY_FRAME_ENCODING_V2;
    const { draft } = fixture.replay.header;
    const sample = new ReplayIndex({ ...fixture.replay,
      header: { ...fixture.replay.header, draft: { ...draft, assignments: { ...draft.assignments,
        B1: { ...draft.assignments.B1, summonerSpells: ['flash', 'heal'] } } } },
      entities: [{ kind: 'hero', id: 'B1', seatId: 'B1' }, { kind: 'summon', id: 'shadow-1', owner: 'B1', summonKind: 'beacon' }],
      events: [cast(1, 'B1', 'SUMMONER_1')],
      frames: { encoding, chunks: [encodeReplayChunk(0, [
        [{ kind: 'spawn', entity: 0, state: start }, { kind: 'spawn', entity: 1, state: { ...start, x: x + 80 } }],
        [{ kind: 'update', entity: 0, state: { x: x + 45 } }],
        [{ kind: 'update', entity: 0, state: { x: x + 80 } }, { kind: 'update', entity: 1, state: { x: x + 45 } }],
      ], encoding)] } });
    expect(sample.frame(.99)[0]!.x).toBe(x);
    expect(sample.frame(1.99).map(s => s?.x)).toEqual([x + 45, x + 80]);
    expect(sample.frame(2).map(s => s?.x)).toEqual([x + 80, x + 45]);
  });
  it('snaps sparse V1 positions at the flash tick, preserving other fields and ordinary interpolation across seeks', () => {
    const start = { ...index.frame(0)[0]!, ...center }, encoding = REPLAY_FRAME_ENCODING;
    const { draft } = fixture.replay.header;
    const sample = new ReplayIndex({ ...fixture.replay,
      header: { ...fixture.replay.header, draft: { ...draft, assignments: { ...draft.assignments,
        B1: { ...draft.assignments.B1, summonerSpells: ['heal', 'flash'] } } } },
      events: [cast(3, 'B1', 'SUMMONER_2')],
      frames: { encoding, chunks: [
        encodeReplayChunk(0, [[{ kind: 'spawn', entity: 0, state: start }, { kind: 'spawn', entity: 1, state: start }],
          [], [], [], []], encoding),
        encodeReplayChunk(5, [[{ kind: 'spawn', entity: 0, state: { ...start, x: start.x + 80, hp: 1 } },
          { kind: 'spawn', entity: 1, state: { ...start, x: start.x + 80 } }]], encoding),
      ] } });
    for (const t of [2.99, 3, 4.99, 5, 1, 3.5]) {
      expect(sample.frame(t)[0]).toMatchObject({ x: start.x + (t >= 3 ? 80 : 0), hp: t < 5 ? start.hp : 1 });
      expect(sample.speed(0, t)).toBe(0);
    }
    expect(sample.frame(2.5)[1]!.x).toBe(start.x + 40);
  });
  it('retains distinct anchors for the same targeted cast and its orbital effect across seeks', () => {
    const event = { ...cast(10, 'B3', 'Q'), targetPos: undefined };
    const target = castAnchor(index, event), origin = castAnchor(index, event, true);
    index.frame(90);
    expect(origin).toMatchObject(orb);
    expect(target).not.toMatchObject(orb);
    expect(castAnchor(index, event)).toBe(target);
    expect(castAnchor(index, event, true)).toBe(origin);
  });
  it('bridges orb-walk AA micro-pauses, smooths curved sub-tick paths without overshoot, and anchors 0.28-scale heads', () => {
    const heroIdx = index.heroes.B4;
    const baseState = index.frame(0)[heroIdx]!;
    const rows = Array.from({ length: 22 }, (_, t) => {
      // Ticks 0..4 walk east, ticks 5..7 pause to fire an orb-walk AA backward, ticks 8..12 curve north-east, ticks 13..21 stop.
      const pos =
        t <= 4
          ? { x: 6000 + t * 20, y: 6000, pose: 'move' as const, headingDeg: 90 }
          : t <= 7
            ? { x: 6080, y: 6000, pose: 'attack' as const, headingDeg: 270, mana: 140 - t }
            : t <= 12
              ? { x: 6080 + (t - 7) * 18, y: 6000 + (t - 7) * 14, pose: 'move' as const, headingDeg: 52 }
              : { x: 6170, y: 6070, pose: 'idle' as const, headingDeg: 52, mana: 130 - t };
      return [
        t === 0
          ? ({ kind: 'spawn', entity: heroIdx, state: { ...baseState, ...pos } } as const)
          : ({ kind: 'update', entity: heroIdx, state: pos } as const),
      ];
    });
    const kitingEvents: ReplayEvent[] = [
      { kind: 'cast', tick: 5, seatId: 'B4', slot: 'AA', position: { x: 6080, y: 6000 }, targetPos: { x: 5600, y: 6000 } },
      { kind: 'cast', tick: 9, seatId: 'B4', slot: 'R', position: { x: 6116, y: 6028 } },
    ];
    const kitingIndex = new ReplayIndex({
      ...fixture.replay,
      events: kitingEvents,
      frames: { ...fixture.replay.frames, chunks: [encodeReplayChunk(0, rows)] },
    });

    // Exact integer knots are preserved untouched.
    expect(kitingIndex.frame(4)[heroIdx]).toMatchObject({ x: 6080, y: 6000 });
    expect(kitingIndex.frame(8)[heroIdx]).toMatchObject({ x: 6098, y: 6014 });

    // During the 3-tick AA pause (ticks 5..7) between moving segments, movement() stays continuous and gait stays run_normal.
    const moveDuringAA = kitingIndex.movement(heroIdx, 6.2);
    expect(moveDuringAA).toBeDefined();
    const aaFrame = kitingIndex.frame(6.2);
    const kitingPose = new PoseTimeline(kitingIndex).layered(
      'B4',
      lineup.B4,
      6.2,
      1 / 60,
      aaFrame[heroIdx]!,
      aaFrame,
      moveDuringAA!,
      moveDuringAA,
    )!;
    expect(kitingPose.input.gait).toBe('run_normal');
    expect(kitingPose.input.binding?.upperBodyOnly).toBe(true);

    // Genuine stops longer than 4 ticks clear movement() back to undefined -> idle_breath.
    expect(kitingIndex.movement(heroIdx, 16.5)).toBeUndefined();

    // Curved sub-tick interpolation across a corner stays bounded and velocity-continuous.
    const midSubTick = kitingIndex.frame(8.5)[heroIdx]!;
    expect(midSubTick.x).toBeGreaterThan(6098);
    expect(midSubTick.x).toBeLessThan(6116);
    expect(midSubTick.y).toBeGreaterThan(6014);
    expect(midSubTick.y).toBeLessThan(6028);

    // Anchor the overhead nameplate and ultimate readout to the smaller hero silhouettes.
    const ults = ultimateReadouts(kitingIndex, 10, kitingIndex.frame(10), lineup, (p, h) => ({
      x: p.x,
      y: Math.round(h * 100),
      visible: true,
    }));
    expect(ults.ultCallouts[0]?.y).toBe(63);

    const presentation = new StagePresentation(kitingIndex, lineup);
    const sampled = presentation.sample(2, 1 / 60, 'aerial', 'B4', kitingIndex.frame(2), 1280, 720);
    const expectedHead = sampled.overlay.projectViewport(kitingIndex.frame(2)[heroIdx]!, .33);
    expect(sampled.overlay.heads.B4.y).toBeCloseTo((0.5 - 0.5 * expectedHead.ndcY) * 720, 3);
  });
});
