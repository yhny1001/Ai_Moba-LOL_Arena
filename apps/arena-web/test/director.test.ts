import { InstancedMesh, Matrix4 } from 'three';
import { bySeat, CATALOG } from '../src/data/catalog.js';
import { heroHitFlash } from '../src/stage/battlefield.js';
import { TacticalCommsFx } from '../src/stage/effects.js';
import { CombatCues } from '../src/stage/combatCues.js';
import { commentaryTrack } from '../src/hud/commentary.js';
import { describe, expect, it } from 'vitest';
import type { ReplayEvent, SkillPrimitiveSpec } from '@arena/protocol';
import { encodeReplayChunk, RIFT_MAP_SPEC as map, SKILL_SLOTS } from '@arena/protocol';
import { createDemoReplay, FIRST_BLOOD } from '../src/data/demo-replay.js';
import { expressionFor, ReplayIndex } from '../src/services/replayIndex.js';
import { BroadcastClock, heat, PoseTimeline, PredictiveDirectorCamera } from '../src/stage/timeline.js';
import { fromWorld, mini, world } from '../src/stage/island.js';
const replay = createDemoReplay();
describe('broadcast timing', () => {
  it('winds up over eight ticks, swings on cast and flashes for 80 milliseconds', () => {
    const index = new ReplayIndex(replay),
      pose = new PoseTimeline(index),
      event = index.casts.B3.find((e) => e.tick === FIRST_BLOOD - 18)!;
    const { tick } = event;
    expect(pose.sample('B3', tick - 8).windup).toBe(0);
    expect(pose.sample('B3', tick - 2).windup).toBeGreaterThan(pose.sample('B3', tick - 5).windup);
    expect(pose.sample('B3', tick).strike).toBe(1);
    expect(pose.sample('R3', tick).flash).toBe(1);
    expect(pose.sample('R3', tick + 1.6).flash).toBeGreaterThan(0);
    expect(pose.sample('R3', tick + 2.81).flash).toBe(0);
    const legacy = pose.sample('R3', tick, []);
    expect(heroHitFlash(legacy.flash, legacy.impact)).toBeCloseTo(.72);
  });
  it('preserves clothing colour on chip damage and the full flash on a large hit', () => {
    const pose = new PoseTimeline(new ReplayIndex(replay));
    const chip = { seat: 'B1' as const, tick: 5, entity: 0, position: map.center, hpBefore: 1000, hpAfter: 997,
      damage: 3, heal: 0, maxHp: 1000 };
    const flashAt = (tick: number, damage: number) => {
      const { flash, impact } = pose.sample('B1', tick, [{ ...chip, damage, hpAfter: chip.hpBefore - damage }]);
      return heroHitFlash(flash, impact);
    };
    expect(flashAt(5, 3)).toBeGreaterThan(0);
    expect(flashAt(5, 3)).toBeLessThan(.06);
    expect(flashAt(6, 3)).toBeLessThan(flashAt(5, 3));
    expect(flashAt(5, 120)).toBeCloseTo(.72);
  });
  it('holds 120ms then advances at 0.35 speed independently of replay ticks', () => {
    const c = new BroadcastClock(37200, replay.highlights, FIRST_BLOOD - 1);
    c.advance(50);
    expect(c.tick).toBe(FIRST_BLOOD);
    c.advance(100);
    c.advance(20);
    expect(c.tick).toBe(FIRST_BLOOD);
    c.advance(100);
    expect(c.tick).toBeCloseTo(FIRST_BLOOD + 0.7);
    c.seek(100);
    expect(c.multiplier).toBe(1);
    c.playing = false;
    c.advance(100);
    expect(c.tick).toBe(100);
  });
  it('uses the next 50 ticks with a 120-tick residence and resets on seek', () => {
    const pos = { x: 3000, y: 5000 },
      other = { x: 12200, y: 12200 };
    const kill: ReplayEvent = {
      kind: 'kill',
      tick: 50,
      killer: 'B1',
      victim: 'R1',
      assists: [],
      streak: 1,
      position: pos,
    };
    const cast: ReplayEvent = { kind: 'cast', tick: 122, seatId: 'B2', slot: 'R', position: other };
    const idx = new ReplayIndex({ ...replay, events: [kill, cast], highlights: [] }),
      d = new PredictiveDirectorCamera();
    expect(heat(kill, 50)).toBeGreaterThan(heat(cast, 0));
    expect(heat(kill, 51)).toBe(0);
    expect(d.shot(idx, 0, other).position).toEqual(pos);
    for (let t = 1; t <= 119; t++) expect(d.shot(idx, t, other).position).toEqual(pos);
    expect(d.shot(idx, 120, pos).position).toEqual(other);
    expect(d.shot(idx, 0, other).position).toEqual(pos);
  });
  it('maps all six portrait states', () => {
    expect([
      expressionFor(0, 500, 500),
      expressionFor(50, 500, 500, 48),
      expressionFor(50, 500, 500, 1, 40),
      expressionFor(50, 0, 500, 1, 1, 49),
      expressionFor(50, 60, 500),
      expressionFor(90, 0, 500, 1, 1, 50),
    ]).toEqual(['normal', 'think', 'smug', 'shock', 'angry', 'cry']);
  });
  it('keeps the two bases and objective pits oriented identically on stage and minimap', () => {
    expect(world({ x: 0, y: 0 })).toEqual({ x: -8, z: 8 });
    expect(world({ x: 16000, y: 16000 })).toEqual({ x: 8, z: -8 });
    for (const p of [
      map.bases.blue.fountain.center,
      map.bases.red.fountain.center,
      map.pits.baron.center,
      map.pits.dragon.center,
    ]) {
      const v = world(p);
      expect(fromWorld(v.x, v.z)).toEqual(p);
      expect(mini(p)).toEqual({ x: p.x / 16000, y: 1 - p.y / 16000 });
    }
  });
});

it('shows confirmed tower bearings and damage at the first tick of a new chunk, including on rewind', () => {
  const site = map.structures.find((s) => s.id === 'blue-mid-outer')!;
  const state = { ...site.position, hp: 500, mana: 0, shield: 0, headingDeg: 90, pose: 'idle' as const };
  const target = { ...state, x: state.x + 390 };
  const chunks = [500, 420, 420].map((hp, i) =>
    encodeReplayChunk(i, [
      [
        { kind: 'spawn', entity: 0, state },
        { kind: 'spawn', entity: 1, state: { ...target, hp } },
      ],
    ]),
  );
  const idx = new ReplayIndex({
    ...replay,
    entities: [
      { id: site.id, kind: 'structure' },
      { id: 'R3', kind: 'hero', seatId: 'R3' },
    ],
    events: [],
    frames: { ...replay.frames, chunks },
  });
  const cues = new CombatCues(idx);
  expect(cues.recent(2)).toMatchObject([{ tick: 1, seat: 'R3', tower: site.position }]);
  expect(cues.recent(0)).toEqual([]);
  expect(cues.recent(1)).toHaveLength(1);
});

it('calls rapid kills from the event timing independently of a season-long kill streak', () => {
  const kill = {
    kind: 'kill' as const,
    position: map.center,
    assists: [],
    killer: 'B3' as const,
    victim: 'R3' as const,
    streak: 12,
  };
  const idx = new ReplayIndex({
    ...replay,
    events: [
      { ...kill, tick: 10 },
      { ...kill, tick: 180, victim: 'R2', bountyGold: 650 },
      { ...kill, tick: 300, victim: 'R1' },
      { ...kill, tick: 520 },
    ],
  });
  const calls = commentaryTrack(idx);
  expect(calls.map((call) => call.label)).toEqual(['第一滴血', '双杀', '三杀', '击杀']);
  expect(calls[1]!.line).toContain('650');
});
it('renders every primitive from a cast, places global effects at the recorded target and clears them on seek', () => {
  const champ = CATALOG[0]!,
    position = map.center,
    targetPos = { x: 15000, y: 8000 };
  const index = new ReplayIndex({
    ...replay,
    entities: [],
    events: [{ kind: 'cast', tick: 10, slot: 'Q', seatId: 'B1', position, targetPos }],
  });
  const primitives = new Map(
    CATALOG.flatMap((c) => SKILL_SLOTS.flatMap((slot) => c.kit[slot].primitives.map((p) => [p.id, p] as const))),
  );
  const heal: SkillPrimitiveSpec = {
    id: 'P17',
    kind: 'ALLY_HEAL_SHIELD',
    radius: 750,
    range: 0,
    width: 0,
    angleDeg: 0,
    projectileSpeed: 0,
    castDelayTicks: 0,
    blockedByMinions: false,
    canPierceTerrain: false,
    mode: 'heal',
    base: 80,
    perRank: 10,
    abilityPowerBps: 0,
    durationTicks: 20,
  };
  primitives.set('P17', heal);
  expect(primitives.size).toBe(17);
  const fx = new TacticalCommsFx(),
    matrix = new Matrix4();
  const batches = fx.root.children.filter((o): o is InstancedMesh => o instanceof InstancedMesh);
  for (const p of [...primitives.values(), { ...heal, mode: 'shield' as const }]) {
    const seats = bySeat(() => ({ ...champ, kit: { ...champ.kit, Q: { ...champ.kit.Q, primitives: [p] } } }));
    fx.update(index, 10 + p.castDelayTicks + (p.id === 'P16' ? 8 : 2), [], seats, [], []);
    const active = batches.filter((mesh) => mesh.count > 0);
    expect(active.length, p.id).toBeGreaterThan(0);
    if (p.id === 'P16') {
      const ring = active.find((mesh) => mesh.geometry.type === 'TorusGeometry')!;
      ring.getMatrixAt(0, matrix);
      expect(matrix.elements[12]).toBeCloseTo(world(targetPos).x);
    }
    if (p.id === 'P17')
      expect(active.some((mesh) => mesh.geometry.type === 'SphereGeometry')).toBe(p.mode === 'shield');
    fx.update(index, 0, [], seats, [], []);
    expect(batches.every((mesh) => mesh.count === 0)).toBe(true);
  }
  fx.dispose();
});
