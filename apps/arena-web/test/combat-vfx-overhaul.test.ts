import { afterEach, describe, expect, it } from 'vitest';
import { InstancedMesh, Matrix4, Vector3 } from 'three';
import {
  encodeReplayChunk,
  HERO_STATUS_BITS,
  RIFT_MAP_SPEC as map,
  SKILL_SLOTS,
  SkillPrimitiveSpecSchema,
  type ReplayEvent,
  type ReplayFrameChange,
  type ReplayFrameState,
  type SeatId,
  type SkillPrimitiveSpecV2,
  type Vec2,
} from '@arena/protocol';
import { bySeat, CATALOG, resolveChampion, S16_CATALOG } from '../src/data/catalog.js';
import type { ChampionProfile } from '../src/data/champion-profile.js';
import { createDemoReplay, type Entity } from '../src/data/demo-replay.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { CombatCues } from '../src/stage/combatCues.js';
import { TacticalCommsFx } from '../src/stage/effects.js';
import { snowballAt } from '../src/stage/snowball.js';
import { kledMount } from '../src/stage/worldLabels.js';
import { walkingSurfaceAt, world } from '../src/stage/island.js';
import { StagePresentation } from '../src/stage/stagePresentation.js';
import { frameEngagement, PoseTimeline } from '../src/stage/timeline.js';

const demo = createDemoReplay();
const center = map.center;
const target = { x: center.x + 520, y: center.y - 180 };
const heroEntity = (seat: SeatId): Entity => ({ kind: 'hero', id: seat, seatId: seat });
const stateAt = (at: Vec2 = center, patch: Partial<ReplayFrameState> = {}): ReplayFrameState => ({
  ...at,
  hp: 1200,
  mana: 200,
  shield: 0,
  headingDeg: 90,
  pose: 'idle',
  ...patch,
});
const spawnAll = (states: ReplayFrameState[]): ReplayFrameChange[] =>
  states.map((state, entity) => ({ kind: 'spawn', entity, state }));

const baseGeometry = {
  range: 700,
  radius: 360,
  width: 90,
  angleDeg: 0,
  projectileSpeed: 0,
  castDelayTicks: 2,
  blockedByMinions: false,
  canPierceTerrain: false,
} as const;

const physDmg = {
  type: 'physical' as const,
  base: 110,
  perRank: 30,
  attackDamageBps: 8500,
  abilityPowerBps: 0,
};
const magicDmg = {
  type: 'magic' as const,
  base: 120,
  perRank: 35,
  attackDamageBps: 0,
  abilityPowerBps: 8000,
};
const trueDmg = {
  type: 'true' as const,
  base: 90,
  perRank: 25,
  attackDamageBps: 5000,
  abilityPowerBps: 0,
};

const p20ToP30Fixtures: readonly SkillPrimitiveSpecV2[] = [
  SkillPrimitiveSpecSchema.parse({
    ...baseGeometry,
    id: 'P20',
    kind: 'UNSTOPPABLE_CHARGE_KNOCKUP',
    range: 900,
    radius: 340,
    dashTicks: 8,
    knockupTicks: 20,
    damage: magicDmg,
  }),
  SkillPrimitiveSpecSchema.parse({
    ...baseGeometry,
    id: 'P21',
    kind: 'PULL_TO_CENTER',
    center: 'point',
    radius: 420,
    pullTicks: 6,
    knockupTicks: 12,
    damage: magicDmg,
  }),
  SkillPrimitiveSpecSchema.parse({
    ...baseGeometry,
    id: 'P22',
    kind: 'STACK_MARK_PROC',
    markId: 'silver_bolts',
    maxStacks: 3,
    durationTicks: 70,
    trigger: 'max_stacks',
    effect: { kind: 'damage', damage: trueDmg },
  }),
  SkillPrimitiveSpecSchema.parse({
    ...baseGeometry,
    id: 'P23',
    kind: 'RECAST_FOLLOWUP',
    trigger: 'hit',
    windowTicks: 60,
    followup: { kind: 'dash_to_mark', dashTicks: 6, damage: physDmg },
  }),
  SkillPrimitiveSpecSchema.parse({
    ...baseGeometry,
    id: 'P24',
    kind: 'MULTI_STAGE_CYCLE',
    resetTicks: 80,
    stages: [
      {
        anim: 'combo_slash_1',
        geometry: { shape: 'line', range: 620, width: 180 },
        damage: physDmg,
        sweetSpot: { geometry: { shape: 'ring', radius: 620, innerRadius: 460 }, damageMultiplierBps: 16000, knockupTicks: 5 },
      },
      {
        anim: 'combo_slash_2',
        geometry: { shape: 'cone', range: 520, angleDeg: 95 },
        damage: physDmg,
      },
      {
        anim: 'combo_slash_3_flip',
        geometry: { shape: 'circle', radius: 320, forwardOffset: 200 },
        damage: physDmg,
        knockupTicks: 10,
      },
    ],
  }),
  SkillPrimitiveSpecSchema.parse({
    ...baseGeometry,
    id: 'P25',
    kind: 'KNOCKBACK_WALL_SLAM',
    knockbackDistance: 480,
    knockbackTicks: 6,
    wallSlamStunTicks: 24,
    damage: physDmg,
  }),
  SkillPrimitiveSpecSchema.parse({
    ...baseGeometry,
    id: 'P26',
    kind: 'AIRBORNE_BLINK_SUSPEND',
    range: 1200,
    suspendTicks: 20,
    damage: physDmg,
  }),
  SkillPrimitiveSpecSchema.parse({
    ...baseGeometry,
    id: 'P27',
    kind: 'COMPANION_SPAWN_CONTROL',
    companionKind: 'orb',
    command: { kind: 'move', speedPerTick: 70 },
  }),
  SkillPrimitiveSpecSchema.parse({
    ...baseGeometry,
    id: 'P28',
    kind: 'TRANSFORM_BUFF_STATE',
    formId: 'world_ender',
    durationTicks: 180,
    attackDamageBonusBps: 2000,
  }),
  SkillPrimitiveSpecSchema.parse({
    ...baseGeometry,
    id: 'P29',
    kind: 'AA_RESET_EMPOWER',
    attacks: 1,
    durationTicks: 80,
    onHitDamage: physDmg,
  }),
  SkillPrimitiveSpecSchema.parse({
    ...baseGeometry,
    id: 'P30',
    kind: 'DELAYED_MARK_POP',
    markId: 'death_mark',
    durationTicks: 60,
    recordedDamageBps: 2500,
    damage: physDmg,
  }),
];

const fxPools: TacticalCommsFx[] = [];
const createFx = () => {
  const fx = new TacticalCommsFx();
  fxPools.push(fx);
  return fx;
};
afterEach(() => {
  for (const fx of fxPools.splice(0)) fx.dispose();
});

const getMesh = (fx: TacticalCommsFx, name: string) =>
  fx.root.getObjectByName(name) as InstancedMesh;
const totalInstances = (fx: TacticalCommsFx) =>
  fx.root.children.reduce((sum, child) => sum + (child instanceof InstancedMesh ? child.count : 0), 0);

it('anchors Ezreal R to its cast, draws only the recorded wave and respects its full width', () => {
  const fx = createFx(), lineup = bySeat(() => resolveChampion('ezreal', [])!);
  const cast = { kind: 'cast', seatId: 'B1', slot: 'R', position: center, targetPos: target, tick: 1 } as const;
  for (const interrupted of [true, false]) {
    const rows: ReplayFrameChange[][] = Array.from({ length: 32 }, () => []);
    rows[0] = spawnAll([stateAt()]);
    rows[4]!.push({ kind: 'update', entity: 0, state: { x: center.x + 600 } });
    const entities: Entity[] = [heroEntity('B1')], events: ReplayEvent[] = [cast];
    if (interrupted) {
      events.push({ kind: 'channel_interrupted', seatId: 'B1', slot: 'R', reason: 'control', position: center, tick: 8, startedTick: 1 });
    } else {
      entities.push({ kind: 'skillshot', id: 'wave', owner: 'B1', primitiveId: 'P16',
        geometry: { shape: 'line', origin: center, direction: { x: 1000, y: 0 }, width: 320, range: 25000 } });
      rows[21]!.push({ kind: 'spawn', entity: 1, state: stateAt(target) });
      rows[22]!.push({ kind: 'update', entity: 1, state: { x: target.x + 100 } });
      rows[23]!.push({ kind: 'remove', entity: 1 });
    }
    const index = new ReplayIndex({ ...demo, entities, events, frames: { ...demo.frames, chunks: [encodeReplayChunk(0, rows)] } });
    const draw = (t: number) => fx.update(index, t, index.frame(t), lineup, [], []);
    const matrix = new Matrix4(), arc = getMesh(fx, 'arc'), lines = getMesh(fx, 'shaft');
    draw(6);
    expect(arc.count).toBeGreaterThan(0);
    arc.getMatrixAt(0, matrix);
    expect(matrix.elements[12]).toBeCloseTo(world(center).x, 3);
    draw(9);
    expect(totalInstances(fx) > 0).toBe(!interrupted);
    draw(24);
    expect(totalInstances(fx)).toBe(0);
    for (const t of [22, 21]) {
      draw(t);
      expect(lines.count > 0).toBe(!interrupted);
      const head = world(target);
      for (let i = 0; i < lines.count; i++) {
        lines.getMatrixAt(i, matrix);
        expect(Math.abs(matrix.elements[12] - head.x - (t - 21) * .1)).toBeLessThanOrEqual(.16);
        expect(Math.abs(matrix.elements[14] - head.z)).toBeLessThanOrEqual(.16);
      }
    }
  }
});

it('replays Flux and independent mark counts through expiry and reverse seeks', () => {
  const fx=createFx(), lineup=bySeat(()=>resolveChampion('ezreal',[])!);
  const base={kind:'hero_status',seatId:'B1',position:center,bits:0} as const;
  const index=new ReplayIndex({...demo,entities:[heroEntity('B1')],events:[
    {...base,tick:1,markStacks:{essence_flux:1}},
    {...base,tick:2,markStacks:{explosive_charge:0}},
    {...base,tick:3,markStacks:{explosive_charge:3}},
    {...base,tick:4,markStacks:{concussive_blows:2,sejuani_frost:4}},
    {...base,tick:5},
  ],frames:{...demo.frames,chunks:[encodeReplayChunk(0,[spawnAll([stateAt()]),[],[],[],[],[]])]}});
  for (const t of [1,2,3,4,5,3,1]) {
    fx.update(index,t,index.frame(t),lineup,[],[]);
    expect(getMesh(fx,'ring').count).toBe(t===1?1:0);
    expect(getMesh(fx,'arc').count).toBe(t<=3?1:0);
    expect(getMesh(fx,'crystal').count).toBe(t===4?6:t===3?3:0);
    if (t===5) expect(totalInstances(fx)).toBe(0);
  }
});

it('rolls through a long W, follows the released ball, and restores the same spin when seeking', () => {
  const fx = createFx(), lineup = bySeat(() => resolveChampion('nunu', [])!);
  const rows: ReplayFrameChange[][] = Array.from({ length: 48 }, () => []);
  rows[0] = spawnAll([stateAt()]);
  for (let t = 1; t <= 22; t++) rows[t]!.push({ kind: 'update', entity: 0, state: { x: center.x - 20 * t } });
  const at = { x: center.x - 440, y: center.y };
  rows[22]!.push({ kind: 'spawn', entity: 1, state: stateAt(at) });
  rows[23]!.push({ kind: 'update', entity: 1, state: { x: at.x - 21 } });
  rows[24]!.push({ kind: 'remove', entity: 1 });
  const idx = new ReplayIndex({ ...demo,
    entities: [heroEntity('B1'), { kind: 'skillshot', owner: 'B1', primitiveId: 'P20', id: 'roll',
      geometry: { shape: 'circle', center: at, radius: 100 } }],
    events: [
      { kind: 'cast', seatId: 'B1', tick: 1, position: center, slot: 'W', targetPos: at },
      { kind: 'hero_status', seatId: 'B1', tick: 1, position: center, bits: HERO_STATUS_BITS.ROLLING_SNOWBALL },
      { kind: 'hero_status', seatId: 'B1', tick: 8, position: center, bits: HERO_STATUS_BITS.ROLLING_SNOWBALL | HERO_STATUS_BITS.BLUE_BUFF },
      { kind: 'cast', seatId: 'B1', tick: 22, position: at, slot: 'W' },
      { kind: 'hero_status', seatId: 'B1', tick: 22, position: at, bits: 0 },
    ], frames: { ...demo.frames, chunks: [encodeReplayChunk(0, rows)] } });
  expect(idx.snowballs.B1).toEqual([{ tick: 1, end: 22 }]);
  const late = snowballAt(idx, 'B1', 19)!;
  expect(late.held).toBe(true);
  expect(late.radius).toBeGreaterThan(snowballAt(idx, 'B1', 3)!.radius);
  expect(late.spin).toBeGreaterThan(0);
  expect(snowballAt(idx, 'B1', 23)).toMatchObject({ x: at.x - 21, held: false });
  expect(snowballAt(idx, 'B1', 24)?.burst).toBe(0);
  for (const tick of [19, 22, 23, 36, 0, 19]) {
    fx.update(idx, tick, idx.frame(tick), lineup, [], []);
    expect(getMesh(fx, 'snowball').count).toBe(tick >= 1 && tick < 24 ? 1 : 0);
  }
  expect(snowballAt(idx, 'B1', 19)).toEqual(late);
});

it('shows courage on foot and resets Kled to mounted after a death or a remount', () => {
  const swap = (tick: number, active: boolean): ReplayEvent =>
    ({ kind: 'transform', seatId: 'B1', tick, active, formId: 'skaarl', position: center });
  const idx = new ReplayIndex({ ...demo, events: [swap(5, false), swap(25, true), swap(60, false),
    { kind: 'kill', tick: 70, killer: 'R1', victim: 'B1', position: center, assists: [], streak: 1 }] });
  const at = (t: number) => kledMount(idx, 'B1', t, stateAt(center, { mana: 63 }));
  expect(at(1).mounted).toBe(true);
  expect(at(15).label).toContain('勇气 63/100');
  expect(at(15).scale).toBeLessThan(at(1).scale);
  expect(at(25).label).toBe('上马');
  expect(at(64).mounted).toBe(false);
  expect(at(80)).toEqual(at(1));
  expect(at(15).mounted).toBe(false);
});

it('draws finite, bounded strokes for every catalog slot and clears them on a seek', () => {
  const fx = createFx(), projection = new Matrix4().makeScale(.23, .23, .23);
  const entities = [heroEntity('B1'), heroEntity('R1'), heroEntity('B2')];
  const frames = { ...demo.frames, chunks: [encodeReplayChunk(0, [spawnAll([stateAt(), stateAt(target), stateAt(target)])])] };
  const missing: string[] = [];
  for (const hero of S16_CATALOG) {
    const lineup = bySeat(() => hero);
    for (const slot of SKILL_SLOTS) {
      const skill = hero.kit[slot], key = hero.slug + slot;
      const events: ReplayEvent[] = [{ kind: 'cast', tick: 2, seatId: 'B1', slot, position: center,
        targetPos: skill.targeting === 'self' ? center : target,
        targetId: skill.targeting === 'unit' ? (skill.primitives[0]!.id === 'P17' ? 'B2' : 'R1') : undefined }];
      if (key === 'melR') events.push({ kind: 'mark_proc', tick: 18, markId: 'mel_golden_eclipse',
        sourceSeat: 'B1', targetId: 'R1', position: target, stacks: 4 });
      const index = new ReplayIndex({ ...demo, events, entities, frames });
      const view = { frame: index.frame(0), visible: () => true, crystals: new Map(), projection, pressureAt: () => 1, combatHeat: 1 };
      let visible = false;
      for (const age of [0, 1, 3, 6, 10, 14, 17, 20, 25, 35, 60, 90, 121]) {
        fx.update(index, age + 2, view.frame, lineup, [], [], undefined, [], view);
        for (const m of fx.root.children) {
          if (!(m instanceof InstancedMesh) || !m.count || m.name === 'scorch') continue;
          visible = true;
          const a = m.instanceMatrix.array, fade = m.geometry.getAttribute('fxFade');
          for (let i = 0; i < m.count; i++) {
            const j = i * 16, opacity = fade.getX(i);
            if (age > 120 || !(opacity >= 0 && opacity <= 1) || Math.hypot(a[j]!, a[j + 1]!, a[j + 2]!) > 4 ||
              !a.subarray(j, j + 16).every(Number.isFinite)) throw new Error(`${key}: invalid ${m.name} at +${age}`);
          }
        }
      }
      if (!visible) missing.push(key);
      fx.update(index, 0, view.frame, lineup, [], [], undefined, [], view);
      expect(totalInstances(fx), key).toBe(0);
    }
  }
  expect(missing).toEqual([]);
});

it('reserves independent local capacity for attacks and spell telegraphs', () => {
  const fx = createFx(), hero = S16_CATALOG.find(c => c.slug === 'alistar')!;
  const other = { x: center.x + 2600, y: center.y };
  const events: ReplayEvent[] = Array.from({ length: 20 }, () =>
    ({ kind: 'cast', tick: 0, position: center, targetPos: center, seatId: 'B1', slot: 'AA' }));
  events.push({ kind: 'cast', tick: 0, position: other, targetPos: other, seatId: 'B2', slot: 'AA' },
    { kind: 'cast', tick: 0, position: center, seatId: 'B1', slot: 'Q' });
  const index = new ReplayIndex({ ...demo, entities: [], events });
  const view = { frame: [], visible: () => true, crystals: new Map(), projection: new Matrix4().makeScale(.2, .2, .2), pressureAt: () => 1 };
  const lineup = bySeat(() => hero);
  for (const tick of [3, 0, 3]) {
    fx.update(index, tick, [], lineup, [], [], undefined, [], view);
    if (!tick) continue;
    const sparks = getMesh(fx, 'aaSpark');
    expect(sparks.count).toBe(8);
    expect(sparks.instanceMatrix.array[7 * 16 + 12]).toBeCloseTo(2.6);
    expect(getMesh(fx, 'ring').count).toBe(1);
    expect(getMesh(fx, 'rimRing').count).toBe(1);
  }
});

it('removes status circles in a melee but keeps both sides of each live range and the complete terrain wall', () => {
  const fx = createFx(), lineup = bySeat(() => CATALOG[0]!);
  const entities: Entity[] = [heroEntity('B1'),
    { kind: 'skillshot', id: 'self', owner: 'B1', primitiveId: 'P18', geometry: { shape: 'circle', center, radius: 260 } },
    { kind: 'skillshot', id: 'zone', owner: 'R1', primitiveId: 'P19', geometry: { shape: 'circle', center, radius: 520 } },
  ];
  // Share a screen cell and exceed the normal control-particle allowance.
  for (let i = 0; i < 16; i++) {
    const edge = (j: number) => ({ x: center.x + Math.round(380 * Math.cos(j * Math.PI / 8)),
      y: center.y + Math.round(380 * Math.sin(j * Math.PI / 8)) });
    entities.push({ kind: 'skillshot', id: 'wall' + i, owner: 'B1', primitiveId: 'P13',
      geometry: { shape: 'wall', from: edge(i), to: edge(i + 1), width: 65 } });
  }
  for (const radius of [600, 610]) entities.push({ kind: 'skillshot', id: 'area' + radius, owner: 'R2', primitiveId: 'P05',
    geometry: { shape: 'ring', center, radius, innerRadius: radius - 200 } });
  const index = new ReplayIndex({ ...demo, entities, events: [] });
  const frame = entities.map(() => stateAt(center, { shield: 150 }));
  const view = { frame, visible: () => true, crystals: new Map(), projection: new Matrix4().makeScale(.02, .02, .02),
    pressureAt: () => 1, combatHeat: 1 };
  const boon = { kind: 'baron' as const, seat: 'B1' as const, start: 0, end: 60, expires: 60, color: '#C38AFF' };
  for (const tick of [5, 61, 5]) {
    const states = tick < 60 ? frame : [frame[0]];
    fx.update(index, tick, states, lineup, [], [boon], undefined, [], { ...view, frame: states });
    const terrain = getMesh(fx, 'terrain');
    expect(terrain.count).toBe(tick < 60 ? 16 : 0);
    for (let i = 0; i < terrain.count; i++) {
      const m = new Matrix4();
      terrain.getMatrixAt(i, m);
      const wall = entities[i + 3]!;
      if (wall.kind !== 'skillshot' || wall.geometry.shape !== 'wall') throw Error('Expected a terrain segment');
      for (const [x, endpoint] of [[-.5, wall.geometry.from], [.5, wall.geometry.to]] as const) {
        const v = new Vector3(x, -.5, 0).applyMatrix4(m);
        expect(v.x).toBeCloseTo(world(endpoint).x, 5);
        expect(v.y).toBeCloseTo(walkingSurfaceAt(endpoint) + .055, 5);
        expect(v.z).toBeCloseTo(world(endpoint).z, 5);
      }
    }
    expect(getMesh(fx, 'rimBeam').count).toBe(tick < 60 ? 16 : 0);
    expect(getMesh(fx, 'factionRing').count).toBe(tick < 60 ? 1 : 0);
    const rings = getMesh(fx, 'ring');
    expect(rings.count).toBe(tick < 60 ? 4 : 0);
    for (let i = 0; i < rings.count; i++) {
      const matrix = new Matrix4();
      rings.getMatrixAt(i, matrix);
      expect(matrix.elements[0]).toBeCloseTo([.6, .4, .61, .41][i]!, 4);
      expect(rings.geometry.getAttribute('fxFade').getX(i)).toBeGreaterThan(.5);
    }
  }
});

describe('P20-P30 primitive 3D VFX coverage', () => {
  it('renders non-zero unmistakable 3D geometry for every primitive P20 through P30 and clears on rewind', () => {
    expect(p20ToP30Fixtures.map((p) => p.id)).toEqual([
      'P20', 'P21', 'P22', 'P23', 'P24', 'P25', 'P26', 'P27', 'P28', 'P29', 'P30',
    ]);
    const fx = createFx();
    const baseHero: ChampionProfile = { ...CATALOG[0]!, slug: 'generic_fighter', vfxOverride: undefined } as ChampionProfile;

    for (const prim of p20ToP30Fixtures) {
      const lineup = bySeat(() => ({
        ...baseHero,
        kit: {
          ...baseHero.kit,
          Q: { ...baseHero.kit.Q, vfxOverride: undefined, primitives: [prim] },
        },
      }));
      for (const aim of [target, center]) {
        const idx = new ReplayIndex({
          ...demo,
          entities: [heroEntity('B1'), heroEntity('R1')],
          events: [{ kind: 'cast', tick: 10, slot: 'Q', seatId: 'B1', position: center, targetPos: aim }],
          frames: { ...demo.frames, chunks: [encodeReplayChunk(0, [spawnAll([stateAt(center), stateAt(target)])])] },
        });
        fx.update(idx, 14, idx.frame(14), lineup, [], []);
        const activeBatches = fx.root.children.filter(
          (o): o is InstancedMesh => o instanceof InstancedMesh && o.count > 0,
        );
        if (prim.id === 'P29') {
          expect(activeBatches.map(b => b.name)).toEqual(['spark']);
        } else if (prim.id === 'P25') {
          expect(getMesh(fx, 'blade').count).toBe(1);
          expect(getMesh(fx, 'beam').count).toBe(1);
          expect(getMesh(fx, 'cone').count).toBe(0);
        } else if (prim.id === 'P28') {
          expect(getMesh(fx, 'sigil').count).toBe(1);
          expect(getMesh(fx, 'hexDome').count).toBe(1);
          expect(getMesh(fx, 'arc').count).toBe(0);
        } else {
          expect(activeBatches.length, `${prim.id} active batches`).toBeGreaterThanOrEqual(2);
          expect(totalInstances(fx), `${prim.id} total instances`).toBeGreaterThanOrEqual(6);
        }

        if (prim.id === 'P26') {
          const expectedAirY = walkingSurfaceAt(aim) + 0.055 + 0.55;
          const m = new Matrix4();
          const arcMesh = getMesh(fx, 'arc');
          expect(arcMesh.count).toBeGreaterThanOrEqual(2);
          arcMesh.getMatrixAt(0, m);
          expect(m.elements[13]).toBeCloseTo(expectedAirY, 2);
        }

        fx.update(idx, 2, idx.frame(2), lineup, [], []);
        expect(totalInstances(fx), `${prim.id} rewind clear`).toBe(0);
      }
    }
  });

  it('differentiates P24 stages 0, 1 and 2 and fires P23 recast streak on followup cast', () => {
    const fx = createFx();
    const p24 = p20ToP30Fixtures.find((p) => p.id === 'P24')!;
    const p23 = p20ToP30Fixtures.find((p) => p.id === 'P23')!;
    const p01 = SkillPrimitiveSpecSchema.parse({
      ...baseGeometry,
      id: 'P01',
      kind: 'LINEAR_BLOCKABLE_SHOT',
      range: 900,
      width: 90,
      projectileSpeed: 95,
      blockedByMinions: true,
      damage: physDmg,
    });
    const comboHero: ChampionProfile = {
      ...CATALOG[0]!,
      slug: 'combo_blade',
      kit: {
        ...CATALOG[0]!.kit,
        Q: { ...CATALOG[0]!.kit.Q, vfxOverride: undefined, primitives: [p24] },
        E: { ...CATALOG[0]!.kit.E, vfxOverride: undefined, primitives: [p01, p23] },
      },
    };
    const lineup = bySeat(() => comboHero);
    const idx = new ReplayIndex({
      ...demo,
      entities: [heroEntity('B1'), heroEntity('R1')],
      events: [
        { kind: 'cast', tick: 10, slot: 'Q', seatId: 'B1', position: center, targetPos: target },
        { kind: 'cast', tick: 40, slot: 'Q', seatId: 'B1', position: center, targetPos: target },
        { kind: 'cast', tick: 70, slot: 'Q', seatId: 'B1', position: center, targetPos: target },
        { kind: 'cast', tick: 110, slot: 'E', seatId: 'B1', position: center, targetPos: target },
        { kind: 'cast', tick: 122, slot: 'E', seatId: 'B1', position: center, targetPos: target },
      ],
      frames: { ...demo.frames, chunks: [encodeReplayChunk(0, [spawnAll([stateAt(center), stateAt(target)])])] },
    });

    const stageSignatures = [14, 44, 74].map((t) => {
      fx.update(idx, t, idx.frame(t), lineup, [], []);
      return fx.root.children
        .filter((o): o is InstancedMesh => o instanceof InstancedMesh && o.count > 0)
        .map((m) => `${m.name}:${m.count}`)
        .join(',');
    });
    expect(new Set(stageSignatures).size).toBe(3);

    // Q2 uses the authored sector with a single blade. Q3 emits a ground impact.
    fx.update(idx, 44, idx.frame(44), lineup, [], []);
    expect(getMesh(fx, 'cone').count).toBeGreaterThan(0);
    expect(getMesh(fx, 'blade').count).toBe(1);
    expect(getMesh(fx, 'cone').geometry.getAttribute('sweep').getX(0)).toBeCloseTo(95 * Math.PI / 180);
    const cone = new Matrix4();
    getMesh(fx, 'cone').getMatrixAt(0, cone);
    expect(new Vector3().setFromMatrixScale(cone).x).toBeCloseTo(.52);

    fx.update(idx, 74, idx.frame(74), lineup, [], []);
    expect(getMesh(fx, 'shockwave').count).toBeGreaterThan(0);
    expect(getMesh(fx, 'disc').count).toBeGreaterThan(0);

    // Only the recast draws parallel streaks. Check their shorter tail also expires.
    fx.update(idx, 112, idx.frame(112), lineup, [], []);
    expect(getMesh(fx, 'shaft').count).toBe(0);
    fx.update(idx, 130, idx.frame(130), lineup, [], []);
    expect(getMesh(fx, 'shaft').count).toBe(2);
    expect(getMesh(fx, 'shockwave').count).toBeGreaterThan(0);
    fx.update(idx, 140, idx.frame(140), lineup, [], []);
    expect(getMesh(fx, 'shaft').count).toBe(0);
  });

  it('detonates Lux E1 -> E2 (P23 detonate without targetPos) at the E1 placed zone anchor rather than caster heading', () => {
    const fx = createFx();
    const lux = resolveChampion('lux', [])!;
    const zonePos = { x: center.x + 620, y: center.y - 310 };
    const movedCaster = { x: center.x - 240, y: center.y + 120 };
    const lineup = bySeat((seat) => (seat === 'B5' ? lux : CATALOG[0]!));
    const frames: ReplayFrameChange[][] = Array.from({ length: 50 }, () => []);
    frames[0] = spawnAll([stateAt(center), stateAt(zonePos)]);
    frames[38] = [{ kind: 'update', entity: 0, state: { ...movedCaster, headingDeg: 270 } }];
    const idx = new ReplayIndex({
      ...demo,
      entities: [heroEntity('B5'), heroEntity('R1')],
      events: [
        { kind: 'cast', tick: 10, slot: 'E', seatId: 'B5', position: center, targetPos: zonePos },
        // E2 detonate has no targetPos and Lux is now facing west (270 deg) at movedCaster
        { kind: 'cast', tick: 40, slot: 'E', seatId: 'B5', position: movedCaster },
      ],
      frames: { ...demo.frames, chunks: [encodeReplayChunk(0, frames)] },
    });

    // At t=44, E1 (tick 10, age 34 > 26) has expired; only E2 detonate is active
    fx.update(idx, 44, idx.frame(44), lineup, [], []);
    expect(getMesh(fx, 'shockwave').count).toBeGreaterThan(0);
    const m = new Matrix4();
    getMesh(fx, 'shockwave').getMatrixAt(0, m);
    expect(m.elements[12]).toBeCloseTo(world(zonePos).x, 3);
    expect(m.elements[14]).toBeCloseTo(world(zonePos).z, 3);
  });

  it('renders P22 ground stack rings under marked units and concentric proc bursts on mark_proc', () => {
    const fx = createFx();
    const vayne = resolveChampion('vayne', [])!;
    const darius = resolveChampion('darius', [])!;
    const lineup = bySeat((seat) => (seat === 'B4' ? vayne : seat === 'B1' ? darius : CATALOG[0]!));
    const idx = new ReplayIndex({
      ...demo,
      entities: [heroEntity('B1'), heroEntity('B4'), heroEntity('R1')],
      events: [
        {
          kind: 'hero_stats',
          tick: 0,
          position: target,
          seatId: 'R1',
          level: 9,
          cs: 60,
          gold: 1200,
          experience: 800,
          maxHp: 1400,
          maxMana: 300,
          respawnTicksRemaining: 0,
          skills: {
            Q: { rank: 3, cooldownTicks: 0 },
            W: { rank: 2, cooldownTicks: 0 },
            E: { rank: 1, cooldownTicks: 0 },
            R: { rank: 1, cooldownTicks: 0 },
          },
          summonerCooldownTicks: [0, 0],
          inventory: [null, null, null, null, null, null],
          marks: {
            silver_bolts: { stacks: 2, maxStacks: 3, expiresTick: 40, sourceSeat: 'B4' },
            hemorrhage: { stacks: 4, maxStacks: 5, expiresTick: 40, sourceSeat: 'B1' },
          },
        } as ReplayEvent,
        {
          kind: 'mark_proc',
          tick: 45,
          position: target,
          markId: 'hemorrhage',
          sourceSeat: 'B1',
          targetId: 'R1',
          stacks: 5,
        },
      ],
      frames: {
        ...demo.frames,
        chunks: [encodeReplayChunk(0, [spawnAll([stateAt(center), stateAt(center), stateAt(target)])])],
      },
    });

    fx.update(idx, 12, idx.frame(12), lineup, [], []);
    expect(getMesh(fx, 'ring').count).toBeGreaterThanOrEqual(2);
    expect(getMesh(fx, 'crystal').count).toBeGreaterThanOrEqual(2);
    expect(getMesh(fx, 'arc').count).toBeGreaterThanOrEqual(3);

    const frame = idx.frame(12);
    fx.update(idx, 12, frame, lineup, [], [], undefined, [], {
      frame, visible: () => true, crystals: new Map(), pressureAt: () => 1,
    });
    expect(getMesh(fx, 'ring').count + getMesh(fx, 'arc').count).toBe(0);
    expect(getMesh(fx, 'crystal').count).toBeGreaterThan(0);

    fx.update(idx, 47, idx.frame(47), lineup, [], []);
    expect(getMesh(fx, 'shockwave').count).toBeGreaterThanOrEqual(2);
    expect(getMesh(fx, 'ring').count).toBeGreaterThanOrEqual(3);
  });
});

describe('AA & generic skillshot visual silhouettes', () => {
  it('draws a single small ranged auto, a melee contact point, and a separate ribbon for skills', () => {
    const fx = createFx();
    const rangedHero = CATALOG.find((c) => c.baseStats.attackRange >= 500)!;
    const meleeHero = CATALOG.find((c) => c.baseStats.attackRange < 300)!;
    const lineupRanged = bySeat(() => rangedHero);
    const lineupMelee = bySeat(() => meleeHero);
    const baseFrames = [spawnAll([stateAt(center), stateAt(target)])];

    const aaIndex = new ReplayIndex({
      ...demo,
      entities: [heroEntity('B1'), heroEntity('R1')],
      events: [{ kind: 'cast', tick: 10, slot: 'AA', seatId: 'B1', position: center, targetId: 'R1' }],
      frames: { ...demo.frames, chunks: [encodeReplayChunk(0, baseFrames)] },
    });

    for (const t of [12, 15.6]) {
      fx.update(aaIndex, t, aaIndex.frame(t), lineupRanged, [], []);
      expect(getMesh(fx, 'aaBolt').count).toBe(1);
      expect(totalInstances(fx)).toBe(1);
      const bolt = new Matrix4();
      getMesh(fx, 'aaBolt').getMatrixAt(0, bolt);
      expect(new Vector3().setFromMatrixScale(bolt).x).toBeCloseTo(.034);
    }
    fx.update(aaIndex, 12.5, aaIndex.frame(12.5), lineupMelee, [], []);
    expect(getMesh(fx, 'aaSpark').count).toBe(1);
    expect(totalInstances(fx)).toBe(1);

    // Travelling generic line skillshot entity
    const missile: Entity = {
      kind: 'skillshot',
      id: 'generic-q',
      owner: 'B1',
      primitiveId: 'P01',
      geometry: { shape: 'line', origin: center, direction: { x: 1, y: 0 }, width: 90, range: 900 },
    };
    const skillIdx = new ReplayIndex({
      ...demo,
      entities: [missile],
      events: [],
      frames: { ...demo.frames, chunks: [encodeReplayChunk(0, [[{ kind: 'spawn', entity: 0, state: stateAt(target) }]])] },
    });
    fx.update(skillIdx, 4, [stateAt(target)], lineupRanged, [], []);
    expect(getMesh(fx, 'beam').count).toBe(1);
    expect(getMesh(fx, 'aaBolt').count).toBe(0);
    expect(getMesh(fx, 'factionRing').count).toBe(0);
    expect(getMesh(fx, 'crystal').count).toBe(1);
    const headMatrix = new Matrix4();
    getMesh(fx, 'crystal').getMatrixAt(0, headMatrix);
    const scaleY = new Vector3().setFromMatrixScale(headMatrix).y;
    expect(scaleY).toBeCloseTo(.09 * .92);
    expect(scaleY).toBeLessThanOrEqual(0.175);
    expect(headMatrix.elements[12]).toBeCloseTo(world(target).x, 3);
  });

  it('never paints a recorded auto twice or lets it pass a blocking wall', () => {
    const fx = createFx();
    const rangedHero = CATALOG.find((c) => c.baseStats.attackRange >= 500)!;
    const lineupRanged = bySeat(() => rangedHero);
    const farTarget = { x: center.x + 600, y: center.y };
    const wallPoint = { x: center.x + 240, y: center.y };
    const aaBolt: Entity = {
      kind: 'skillshot',
      id: 'aa-bolt-1',
      owner: 'B1',
      primitiveId: 'P01',
      geometry: { shape: 'line', origin: center, direction: { x: 1000, y: 0 }, width: 18, range: 650 },
    };
    const blockedIdx = new ReplayIndex({
      ...demo,
      entities: [heroEntity('B1'), heroEntity('R1'), aaBolt],
      events: [
        { kind: 'cast', tick: 10, slot: 'AA', seatId: 'B1', position: center, targetId: 'R1' },
        { kind: 'missile_blocked', tick: 12, missileId: 'aa-bolt-1', blockerId: 'wind-wall', position: wallPoint },
      ],
      frames: { ...demo.frames, chunks: [encodeReplayChunk(10, [
        spawnAll([stateAt(center), stateAt(farTarget), stateAt({ ...center, x: center.x + 120 })]), [], [], [],
      ])] },
    });

    const m = new Matrix4();
    fx.update(blockedIdx, 11.5, blockedIdx.frame(11.5), lineupRanged, [], []);
    expect(getMesh(fx, 'aaBolt').count).toBe(1);
    expect(totalInstances(fx)).toBe(1);
    getMesh(fx, 'aaBolt').getMatrixAt(0, m);
    expect(m.elements[12]).toBeLessThanOrEqual(world(wallPoint).x);
    fx.update(blockedIdx, 12.5, blockedIdx.frame(12.5), lineupRanged, [], []);
    expect(getMesh(fx, 'aaSpark').count).toBe(1);
    expect(totalInstances(fx)).toBe(1);
    getMesh(fx, 'aaSpark').getMatrixAt(0, m);
    expect(m.elements[12]).toBeCloseTo(world(wallPoint).x, 3);
    fx.update(blockedIdx, 15.8, blockedIdx.frame(15.8), lineupRanged, [], []);
    expect(totalInstances(fx)).toBe(0);
  });
});

describe('PoseTimeline skill animation priority, hit recoil & skirmish framing', () => {
  it('preserves an active Q/W/E/R animation when an AA occurs 2-4 ticks later and keeps R over Q', () => {
    const darius = resolveChampion('darius', [])!;
    const frames: ReplayFrameChange[][] = Array.from({ length: 50 }, () => []);
    frames[0] = spawnAll([stateAt(center), stateAt(target)]);
    frames[12] = [{ kind: 'update', entity: 1, state: { hp: 960 } }];

    const idx = new ReplayIndex({
      ...demo,
      entities: [heroEntity('B1'), heroEntity('R1')],
      events: [
        { kind: 'cast', tick: 10, slot: 'Q', seatId: 'B1', position: center, targetPos: target },
        { kind: 'cast', tick: 13, slot: 'AA', seatId: 'B1', position: center, targetId: 'R1' },
        { kind: 'cast', tick: 30, slot: 'R', seatId: 'B1', position: center, targetId: 'R1' },
        { kind: 'cast', tick: 33, slot: 'Q', seatId: 'B1', position: center, targetPos: target },
        { kind: 'cast', tick: 34, slot: 'AA', seatId: 'B1', position: center, targetId: 'R1' },
      ],
      frames: { ...demo.frames, chunks: [encodeReplayChunk(0, frames)] },
    });

    const timeline = new PoseTimeline(idx);
    // Darius Q castDelayTicks=15 -> life=22; at tick 14 (4 ticks after Q, 1 tick after AA), Q ('spin_360') must keep playing!
    const duringQ = timeline.layered('B1', darius, 14, 1 / 60, idx.frame(14)[0]!, idx.frame(14), 0, undefined)!;
    expect(duringQ.input.binding?.style).toBe(darius.kit.Q.anim!.style);
    expect(duringQ.input.binding?.style).not.toBe('aa_slash_combo');

    // Darius R ('leap_slam') at tick 30 must not be overwritten by Q at 33 or AA at 34 while active (< 0.88)
    const duringR = timeline.layered('B1', darius, 35, 1 / 60, idx.frame(35)[0]!, idx.frame(35), 0, undefined)!;
    expect(duringR.input.binding?.style).toBe(darius.kit.R.anim!.style);
    expect(duringR.input.face).toBe('fierce');

    // Victim R1 receives burst/skill hit at tick 12 (240 dmg) -> positive recoil decaying over 4.5 ticks
    const victimHit = timeline.layered('R1', darius, 12.5, 1 / 60, idx.frame(12.5)[1]!, idx.frame(12.5), 0, undefined)!;
    const victimLater = timeline.layered('R1', darius, 15, 1 / 60, idx.frame(15)[1]!, idx.frame(15), 0, undefined)!;
    const victimSettled = timeline.layered('R1', darius, 17, 1 / 60, idx.frame(17)[1]!, idx.frame(17), 0, undefined)!;
    expect(victimHit.recoil).toBeGreaterThan(0.6);
    expect(victimLater.recoil).toBeGreaterThan(0);
    expect(victimLater.recoil).toBeLessThan(victimHit.recoil);
    expect(victimSettled.recoil).toBe(0);

    // closer skirmish framing defaults
    expect(frameEngagement(center, [{ ...center, id: 'B1', active: true }], 16 / 9).distance).toBeCloseTo(6.8);
    const duel = frameEngagement(
      center,
      [
        { ...center, id: 'B1', active: true },
        { x: center.x + 600, y: center.y, id: 'R1', active: true },
      ],
      16 / 9,
    );
    expect(duel.distance).toBeCloseTo(6.8);
  });
});

describe('CombatCues damageStyle classification & lane poke numbers', () => {
  it('tags physical, magic, true and crit damageStyle accurately and surfaces Q/W/E pokes without minion spam', () => {
    const zed = resolveChampion('zed', [])!;
    const lux = resolveChampion('lux', [])!;
    const vayne = resolveChampion('vayne', [])!;
    const caitlyn = resolveChampion('caitlyn', [])!;
    const lineup: Partial<Record<SeatId, ChampionProfile>> = {
      B1: zed,
      B2: lux,
      B3: vayne,
      B4: caitlyn,
      R1: resolveChampion('malphite', [])!,
    };

    const frames: ReplayFrameChange[][] = Array.from({ length: 20 }, () => []);
    frames[0] = spawnAll([
      stateAt(center, { hp: 1500 }),
      stateAt(center),
      stateAt(center),
      stateAt(center),
      stateAt(target, { hp: 1500 }),
    ]);
    // tick 2: Zed Q small physical lane poke (65 dmg on 1500 maxHp = 4.3% < 8%, previously swallowed!)
    frames[2] = [{ kind: 'update', entity: 4, state: { hp: 1435 } }];
    // tick 5: Lux E magic hit (95 dmg)
    frames[5] = [{ kind: 'update', entity: 4, state: { hp: 1340 } }];
    // tick 8: Vayne silver_bolts 3-stack mark_proc true damage (130 dmg)
    frames[8] = [{ kind: 'update', entity: 4, state: { hp: 1210 } }];
    // tick 11: Caitlyn crit AA (165 dmg > 1.55x level-1 base AD)
    frames[11] = [{ kind: 'update', entity: 4, state: { hp: 1045 } }];
    // tick 13: Caitlyn ordinary AA trade (62 dmg < 1.55x base AD -> physical)
    frames[13] = [{ kind: 'update', entity: 4, state: { hp: 983 } }];
    // tick 15: tiny unattributed minion chip (9 dmg -> suppressed!)
    frames[15] = [{ kind: 'update', entity: 4, state: { hp: 974 } }];

    const header = {
      ...demo.header,
      roster: {
        ...demo.header.roster,
        B1: { ...demo.header.roster.B1, championId: 'zed' },
        B2: { ...demo.header.roster.B2, championId: 'lux' },
        B3: { ...demo.header.roster.B3, championId: 'vayne' },
        B4: { ...demo.header.roster.B4, championId: 'caitlyn' },
        R1: { ...demo.header.roster.R1, championId: 'malphite' },
      },
    };
    const idx = new ReplayIndex({
      ...demo,
      header,
      entities: [heroEntity('B1'), heroEntity('B2'), heroEntity('B3'), heroEntity('B4'), heroEntity('R1')],
      events: [
        { kind: 'cast', tick: 1, slot: 'Q', seatId: 'B1', position: center, targetPos: target },
        { kind: 'cast', tick: 4, slot: 'E', seatId: 'B2', position: center, targetPos: target },
        { kind: 'cast', tick: 7, slot: 'AA', seatId: 'B3', position: center, targetId: 'R1' },
        {
          kind: 'mark_proc',
          tick: 8,
          position: target,
          markId: 'silver_bolts',
          sourceSeat: 'B3',
          targetId: 'R1',
          stacks: 3,
        },
        { kind: 'cast', tick: 10, slot: 'AA', seatId: 'B4', position: center, targetId: 'R1' },
        { kind: 'cast', tick: 13, slot: 'AA', seatId: 'B4', position: center, targetId: 'R1' },
      ],
      kills: [],
      highlights: [],
      frames: { ...demo.frames, chunks: [encodeReplayChunk(0, frames)] },
    } as typeof demo);

    const cues = new CombatCues(idx, bySeat(() => 1500), lineup);
    const nums = cues.numbers(16, cues.recent(16)).filter((n) => n.kind === 'damage');
    expect(nums.map((n) => [n.tick, n.amount, n.damageStyle])).toEqual([
      [2, 65, 'physical'],
      [5, 95, 'magic'],
      [8, 130, 'true'],
      [11, 165, 'crit'],
      [13, 62, 'physical'],
    ]);
  });

  it('classifies Ahri/Annie/Lucian ranged P01 AA bolts as physical, caps P29 attacks count, and forwards StagePresentation champions', () => {
    const ahri = resolveChampion('ahri', [])!;
    const annie = resolveChampion('annie', [])!;
    const lucian = resolveChampion('lucian', [])!;
    const fioraLike: ChampionProfile = {
      ...resolveChampion('darius', [])!,
      slug: 'fiora_test',
      kit: {
        ...resolveChampion('darius', [])!.kit,
        E: {
          ...resolveChampion('darius', [])!.kit.W,
          primitives: [
            SkillPrimitiveSpecSchema.parse({
              ...baseGeometry,
              id: 'P29',
              kind: 'AA_RESET_EMPOWER',
              attacks: 2,
              durationTicks: 80,
              guaranteedCrit: true,
              onHitDamage: physDmg,
            }),
          ],
        },
      },
    };
    const lineup = bySeat((seat) =>
      seat === 'B1' ? ahri : seat === 'B2' ? annie : seat === 'B3' ? lucian : seat === 'B4' ? fioraLike : resolveChampion('malphite', [])!,
    );
    const aaBolts: Entity[] = (['B1', 'B2', 'B3'] as const).map((owner, idx) => ({
      kind: 'skillshot',
      id: `aa-bolt-${idx}`,
      owner,
      primitiveId: 'P01',
      geometry: { shape: 'line', origin: center, direction: { x: 1000, y: 0 }, width: 18, range: 600 },
    }));
    const frames: ReplayFrameChange[][] = Array.from({ length: 24 }, () => []);
    frames[0] = spawnAll([
      stateAt(center),
      stateAt(center),
      stateAt(center),
      stateAt(center),
      stateAt(target, { hp: 2000 }),
    ]);
    // ticks 2, 5, 8: Ahri, Annie, Lucian ordinary ranged AAs (60 dmg each) with missile_hit on P01 width-18 bolts
    frames[2] = [{ kind: 'update', entity: 4, state: { hp: 1940 } }];
    frames[5] = [{ kind: 'update', entity: 4, state: { hp: 1880 } }];
    frames[8] = [{ kind: 'update', entity: 4, state: { hp: 1820 } }];
    // ticks 12, 15, 18: 2-attack P29 empower -> 1st & 2nd AAs crit, 3rd unempowered AA (60 dmg) stays physical
    frames[12] = [{ kind: 'update', entity: 4, state: { hp: 1750 } }];
    frames[15] = [{ kind: 'update', entity: 4, state: { hp: 1680 } }];
    frames[18] = [{ kind: 'update', entity: 4, state: { hp: 1620 } }];

    const idx = new ReplayIndex({
      ...demo,
      entities: [
        heroEntity('B1'),
        heroEntity('B2'),
        heroEntity('B3'),
        heroEntity('B4'),
        heroEntity('R1'),
        ...aaBolts,
      ],
      events: [
        { kind: 'cast', tick: 1, slot: 'AA', seatId: 'B1', position: center, targetId: 'R1' },
        { kind: 'missile_hit', tick: 2, missileId: 'aa-bolt-0', targetId: 'R1', position: target },
        { kind: 'cast', tick: 4, slot: 'AA', seatId: 'B2', position: center, targetId: 'R1' },
        { kind: 'missile_hit', tick: 5, missileId: 'aa-bolt-1', targetId: 'R1', position: target },
        { kind: 'cast', tick: 7, slot: 'AA', seatId: 'B3', position: center, targetId: 'R1' },
        { kind: 'missile_hit', tick: 8, missileId: 'aa-bolt-2', targetId: 'R1', position: target },
        { kind: 'cast', tick: 10, slot: 'E', seatId: 'B4', position: center },
        { kind: 'cast', tick: 11, slot: 'AA', seatId: 'B4', position: center, targetId: 'R1' },
        { kind: 'cast', tick: 14, slot: 'AA', seatId: 'B4', position: center, targetId: 'R1' },
        { kind: 'cast', tick: 17, slot: 'AA', seatId: 'B4', position: center, targetId: 'R1' },
      ],
      kills: [],
      highlights: [],
      frames: { ...demo.frames, chunks: [encodeReplayChunk(0, frames)] },
    } as typeof demo);

    // StagePresentation passes match-specific lineup into CombatCues (even though roster header has demo slugs!)
    const presentation = new StagePresentation(idx, lineup);
    const stageNums = presentation.cues.numbers(19, presentation.cues.recent(19)).filter((n) => n.kind === 'damage');
    expect(stageNums.map((n) => [n.tick, n.damageStyle])).toEqual([
      [5, 'physical'],
      [8, 'physical'],
      [12, 'crit'],
      [15, 'crit'],
      [18, 'physical'],
    ]);
    // Also sample earlier window for tick 2 (within 15-tick recent window)
    const earlyNums = presentation.cues.numbers(6, presentation.cues.recent(6)).filter((n) => n.kind === 'damage');
    expect(earlyNums.map((n) => [n.tick, n.damageStyle])).toEqual([
      [2, 'physical'],
      [5, 'physical'],
    ]);
  });
});
