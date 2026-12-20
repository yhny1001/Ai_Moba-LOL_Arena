import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdditiveBlending, Color, InstancedMesh, Matrix4, MeshBasicMaterial, MultiplyBlending,
  NormalBlending, Object3D, Vector3 } from 'three';
import { encodeReplayChunk, MAP_SIZE, RIFT_MAP_SPEC as map, SKILL_SLOTS } from '@arena/protocol';
import { FamilyRig } from '@arena/voxkit';
import type { ChampionClass, HighlightMarker, ReplayEvent, ReplayFrameChange, ReplayFrameState, SeatId,
  SkillPrimitiveSpec, Vec2 } from '@arena/protocol';
import { bySeat, CATALOG, S16_CATALOG } from '../src/data/catalog.js';
import { createDemoReplay, type Entity } from '../src/data/demo-replay.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { BroadcastAudioTrack } from '../src/stage/audio.js';
import { BroadcastFraming } from '../src/stage/broadcastFraming.js';
import { Battlefield, nexusOrbit, ultimateReadouts } from '../src/stage/battlefield.js';
import { CombatCues } from '../src/stage/combatCues.js';
import { TacticalCommsFx, skillPalette } from '../src/stage/effects.js';
import { walkingSurfaceAt, world } from '../src/stage/island.js';
import { StageAudioBridge } from '../src/stage/stageAudioBridge.js';
import { BroadcastClock, frameEngagement, heat, PredictiveDirectorCamera, recentlyFighting } from '../src/stage/timeline.js';

// Exercise the real scene, transforms, projection, pools and disposal with only the GL driver replaced.
vi.mock('three', async importOriginal => ({
  ...await importOriginal<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {};
    extensions = { has: () => false };
    setPixelRatio() {}
    setSize() {}
    render() {}
    dispose() {}
  },
}));
const demo = createDemoReplay(), center = map.center;
const target = { x: center.x + 400, y: center.y }, remote = { x: 1900, y: 2600 };
const champions = bySeat(() => CATALOG[0]!);
const hero = (seat: SeatId): Entity => ({ kind: 'hero', id: seat, seatId: seat });
const state = (at: Vec2 = center, patch: Partial<ReplayFrameState> = {}): ReplayFrameState =>
  ({ ...at, hp: 1000, mana: 100, shield: 0, headingDeg: 0, pose: 'idle', ...patch });
const spawn = (states: ReplayFrameState[]): ReplayFrameChange[] => states.map((state, entity) => ({ kind: 'spawn', entity, state }));
const indexOf = (entities: Entity[] = [], events: ReplayEvent[] = [], frames: ReplayFrameChange[][] = [[]],
  highlights: HighlightMarker[] = []) => new ReplayIndex({ ...demo, entities, events, highlights,
    frames: { ...demo.frames, chunks: [encodeReplayChunk(0, frames)] } });
const cast = (tick: number, slot: Extract<ReplayEvent, { kind: 'cast' }>['slot'] = 'Q', seatId: SeatId = 'B1') =>
  ({ kind: 'cast' as const, tick, seatId, slot, position: center, targetPos: target });
const kill = (tick: number, position: Vec2): ReplayEvent =>
  ({ kind: 'kill', tick, position, killer: 'B1', victim: 'R1', assists: [], streak: 1 });
const epic = (tick: number, position: Vec2, stolen = false) =>
  ({ kind: 'epic_objective' as const, tick, position, monster: 'baron' as const, slayer: 'R2' as const, creditedSide: 'red' as const, stolen });
const primitives = new Map(CATALOG.flatMap(c => SKILL_SLOTS.flatMap(slot => c.kit[slot].primitives.map(p => [p.id, p] as const))));
function withPrimitive(id: SkillPrimitiveSpec['id'], role: ChampionClass = 'Mage') {
  const p = primitives.get(id)!, champion = CATALOG.find(c => c.class === role)!;
  return bySeat(() => ({ ...champion, kit: { ...champion.kit,
    Q: { ...champion.kit.Q, primitives: [p] }, R: { ...champion.kit.R, primitives: [p] } } }));
}
const pools: TacticalCommsFx[] = [];
const effects = () => { const fx = new TacticalCommsFx(); pools.push(fx); return fx; };
afterEach(() => { for (const fx of pools.splice(0)) fx.dispose(); vi.unstubAllGlobals(); });
const mesh = (fx: TacticalCommsFx, name: string) => fx.root.getObjectByName(name) as InstancedMesh<InstancedMesh['geometry'], MeshBasicMaterial>;
function transform(fx: TacticalCommsFx, name: string, i = 0) {
  const m = new Matrix4(); mesh(fx, name).getMatrixAt(i, m); return m;
}
function color(fx: TacticalCommsFx, name: string, i = 0) {
  const c = new Color(); mesh(fx, name).getColorAt(i, c); return c.getHex();
}

describe('pooled class and faction effects', () => {
  it.each([
    ['Mage', 0xb983ff, 0x7ae6ff], ['Assassin', 0xff6b9a, 0xff9e57], ['Fighter', 0xffb84d, 0xffdc83],
    ['Marksman', 0x5cf2ff, 0xffe27a], ['Tank', 0xe6c97a, 0x8dd4ff], ['Support', 0x5af5b8, 0x9ef7ff],
  ] as const)('keeps the %s core on both teams and draws the correct outer ring', (role, core, accent) => {
    expect(skillPalette(role, 'B1')).toEqual({ core, accent, rim: 0x1e5fa8, edge: 0x38bdf8 });
    expect(skillPalette(role, 'R1')).toEqual({ core, accent, rim: 0xa32642, edge: 0xfb7185 });
    expect(skillPalette(role, 'B5').core).not.toBe(core);
    expect(skillPalette(role, 'B5').core).toBe(skillPalette(role, 'R5').core);
    const fx = effects(), idx = indexOf([], [cast(0), cast(0, 'Q', 'R5')]);
    fx.update(idx, 5, [], withPrimitive('P04', role), [], []);
    expect([color(fx, 'ring'), color(fx, 'ring', 1)]).toEqual([core, skillPalette(role, 'R5').core]);
    expect([color(fx, 'rimRing'), color(fx, 'rimRing', 1)]).toEqual([0x1e5fa8, 0xa32642]);
    expect(mesh(fx, 'rimRing').layers.isEnabled(1)).toBe(false);
  });
  it.each(['P01', 'P02', 'P03', 'P07', 'P08', 'P11'] as const)('draws %s with the same tapered buffers after a seek', id => {
    const fx = effects(), idx = indexOf([], [cast(10)]), seats = withPrimitive(id);
    const body = mesh(fx, 'beam'), spine = mesh(fx, 'ribbonSpine'), rim = mesh(fx, 'rimRibbon');
    const draw = (tick: number) => fx.update(idx, tick, [], seats, [], []);
    const release = 10 + primitives.get(id)!.castDelayTicks;
    draw(release + 2);
    expect([body.count, spine.count, rim.count, mesh(fx, 'shaft').count]).toEqual([1, 1, 1, 0]);
    expect([color(fx, 'beam'), color(fx, 'ribbonSpine'), color(fx, 'rimRibbon')]).toEqual([0xb983ff, 0xffffff, 0x38bdf8]);
    expect(body.material.blending).toBe(AdditiveBlending);
    expect(rim.material.blending).toBe(NormalBlending);
    const pos = body.geometry.getAttribute('position'), rgba = body.geometry.getAttribute('color');
    expect(pos.count).toBeGreaterThan(40);
    expect(rgba.itemSize).toBe(4);
    const mid = (pos.count / 5 - 1) / 2 * 5;
    expect(pos.getX(0)).toBeCloseTo(pos.getX(4));
    expect(pos.getX(pos.count - 1)).toBeCloseTo(pos.getX(pos.count - 5));
    expect(pos.getX(mid + 4) - pos.getX(mid)).toBeGreaterThan(.5);
    for (const strip of [body, spine, rim]) {
      const vertices = strip.geometry.getAttribute('position');
      for (let i = 2; i < vertices.count; i += 5) {
        expect(vertices.getX(i)).toBe(0);
        expect(vertices.getY(i)).toBe(0);
        expect(vertices.getX(i + 2) + vertices.getX(i - 2)).toBe(0);
      }
    }
    expect(rgba.getW(mid + 2)).toBeGreaterThan(rgba.getW(mid));
    const original = transform(fx, 'beam');
    expect(Math.sign(original.elements[8]!)).toBe(id === 'P08' ? -1 : 1);
    const attributes = [body.instanceMatrix, body.instanceColor, body.geometry.index, pos];
    draw(8); expect(body.count).toBe(0);
    draw(release + 1); expect(transform(fx, 'beam').equals(original)).toBe(false);
    draw(release + 2); expect(transform(fx, 'beam')).toEqual(original);
    [body.instanceMatrix, body.instanceColor, body.geometry.index, body.geometry.getAttribute('position')]
      .forEach((value, i) => expect(value).toBe(attributes[i]));
  });
  it('uses ribbons for wire projectiles and the actual flash endpoints, including simultaneous owners', () => {
    const fx = effects(), seats = withPrimitive('P01');
    const projectile: Entity = { kind: 'skillshot', id: 'shot', owner: 'R1', primitiveId: 'P01',
      geometry: { shape: 'line', origin: center, direction: { x: 1000, y: 0 }, width: 70, range: 800 } };
    const idx = indexOf([projectile]);
    fx.update(idx, 3, [state(target)], seats, [], [], undefined,
      [{ spell: 'flash', tick: 2, caster: 'B1', origin: remote, destination: center }]);
    expect(mesh(fx, 'beam').count).toBe(2);
    expect([color(fx, 'rimRibbon'), color(fx, 'rimRibbon', 1)]).toEqual([0x38bdf8, 0xfb7185]);
    for (const [i, end] of [center, target].entries()) {
      const tip = new Vector3(0, 0, 1).applyMatrix4(transform(fx, 'beam', i));
      expect(tip.x).toBeCloseTo(world(end).x); expect(tip.z).toBeCloseTo(world(end).z);
    }
    // A returning shot still has its original launch geometry.
    fx.update(idx, 4, [state(target, { pose: 'move', headingDeg: 270 })], seats, [], []);
    expect(transform(fx, 'beam').elements[8]).toBeLessThan(0);
  });
  it('turns a signature arrow with its recorded heading and ends it at the map boundary', () => {
    const seats = bySeat(() => S16_CATALOG.find(c => c.slug === 'ashe')!);
    const arrow: Entity = { kind: 'skillshot', owner: 'B1', primitiveId: 'P02', id: 'arrow',
      geometry: { shape: 'line', origin: center, direction: { x: 1000, y: 0 }, width: 260, range: 25000 } };
    const fx = effects(), idx = indexOf([arrow], [cast(0, 'R')], [spawn([state()])]);
    fx.update(idx, 2, [state(target, { pose: 'move', headingDeg: 180 })], seats, [], []);
    expect(transform(fx, 'shaft').elements[6]).toBeCloseTo(-.62);
    fx.update(idx, 100, [state({ x: MAP_SIZE, y: center.y }, { pose: 'move', headingDeg: 180 })], seats, [], []);
    expect(mesh(fx, 'shaft').count).toBe(0);
  });
  it.each(['nami', 'ziggs', 'heimerdinger'] as const)('lobs %s above the cast line and lands on the recorded blast tick', slug => {
    const slot = slug === 'heimerdinger' ? 'E' : 'Q';
    const seats = bySeat(() => S16_CATALOG.find(c => c.slug === slug)!);
    const blast = seats.B1.kit[slot].primitives[0]!;
    if (blast.id !== 'P04') throw new Error('Expected a delayed blast');
    const fx = effects(), idx = indexOf([], [cast(0, slot)]);
    const draw = (u: number) => fx.update(idx, blast.castDelayTicks + u * blast.detonationTicks, [], seats, [], []);
    draw(.5);
    const head = new Vector3().setFromMatrixPosition(transform(fx, 'crystal'));
    expect(head.x).toBeCloseTo((world(center).x + world(target).x) / 2);
    expect(head.z).toBeCloseTo(world(center).z);
    expect(head.y).toBeGreaterThan((walkingSurfaceAt(center) + walkingSurfaceAt(target)) / 2 + .3);
    const mid = transform(fx, 'crystal');
    draw(1);
    expect(mesh(fx, 'crystal').count).toBe(0);
    const landing = new Vector3(0, .5, 0).applyMatrix4(transform(fx, 'aaBeam', mesh(fx, 'aaBeam').count - 1));
    expect(landing.x).toBeCloseTo(world(target).x);
    expect(landing.y).toBeCloseTo(walkingSurfaceAt(target) + .055);
    draw(.5);
    expect(transform(fx, 'crystal')).toEqual(mid);
  });
  it('distinguishes a Syndra W pickup from a throw and uses the recorded field lifetime', () => {
    const seats = bySeat(() => S16_CATALOG.find(c => c.slug === 'syndra')!);
    const circle: Entity = { kind: 'skillshot', owner: 'B1', primitiveId: 'P04', id: 'land',
      geometry: { shape: 'circle', center: target, radius: 225 } };
    const frames = Array.from({ length: 15 }, (): ReplayFrameChange[] => []);
    frames[10] = spawn([state(target)]);
    frames[14] = [{ kind: 'remove', entity: 0 }];
    const fx = effects(), idx = indexOf([circle], [cast(0, 'W'), cast(10, 'W')], frames);
    fx.update(idx, 2, idx.frame(2), seats, [], []);
    expect(mesh(fx, 'arc').count).toBe(1);
    expect([mesh(fx, 'crystal').count, mesh(fx, 'scorch').count]).toEqual([0, 0]);
    fx.update(idx, 12, idx.frame(12), seats, [], []);
    expect(transform(fx, 'crystal').elements[12]).toBeCloseTo(world(target).x / 2);
    expect(mesh(fx, 'scorch').count).toBe(0);
    fx.update(idx, 14, idx.frame(14), seats, [], []);
    expect([mesh(fx, 'crystal').count, mesh(fx, 'scorch').count]).toEqual([0, 1]);
  });
  it('does not lob a bubble when Nami is interrupted before release', () => {
    const seats = bySeat(() => S16_CATALOG.find(c => c.slug === 'nami')!);
    const fx = effects(), idx = indexOf([hero('B1')], [cast(0)], [spawn([state(center, { pose: 'stunned' })])]);
    fx.update(idx, 12, idx.frame(12), seats, [], []);
    expect([mesh(fx, 'crystal').count, mesh(fx, 'aaBeam').count]).toEqual([0, 0]);
  });
  it('keeps Lillia E on the recorded line while it drops into a ground roll', () => {
    const seats = bySeat(() => S16_CATALOG.find(c => c.slug === 'lillia')!);
    const seed: Entity = { kind: 'skillshot', owner: 'B1', primitiveId: 'P01', id: 'seed',
      geometry: { shape: 'line', origin: center, direction: { x: 1000, y: 0 }, width: 140, range: 25000 } };
    const fx = effects(), idx = indexOf([seed], [cast(0, 'E')], [spawn([state()])]);
    const draw = (offset: number) => {
      const pos = { x: center.x + offset, y: center.y };
      fx.update(idx, 7 + offset / 70, [state(pos, { pose: 'move', headingDeg: 90 })], seats, [], []);
      const head = new Vector3().setFromMatrixPosition(transform(fx, 'crystal'));
      expect(head.x).toBeCloseTo(world(pos).x);
      expect(head.z).toBeCloseTo(world(pos).z);
      return head.y - walkingSurfaceAt(pos);
    };
    expect(draw(200)).toBeGreaterThan(.35);
    expect(draw(550)).toBeCloseTo(.055);
    expect(mesh(fx, 'beam').count).toBe(1);
  });
  it.each(['xayah', 'orianna', 'syndra'])('does not add a second flight for a %s Q companion', slug => {
    const seats = bySeat(() => S16_CATALOG.find(c => c.slug === slug)!);
    const fx = effects(), idx = indexOf([], [cast(0)]);
    fx.update(idx, seats.B1.kit.Q.primitives[0]!.castDelayTicks + 1, [], seats, [], []);
    const shots = slug === 'syndra' ? 0 : 1;
    expect(mesh(fx, 'beam').count).toBe(shots);
    expect(mesh(fx, 'crystal').count).toBe(shots);
    expect(mesh(fx, 'aaBeam').count).toBeLessThanOrEqual(shots);
  });
});

describe('living attacks and impact decals', () => {
  it.each([['ranged', 440], ['siege', 490]] as const)('arcs a %s bolt to the nearest live hostile in range and in view', (minionKind, reach) => {
    const fx = effects(), minion: Entity = { kind: 'minion', id: 'caster', side: 'blue', minionKind, lane: 'mid' };
    const idx = indexOf([minion, hero('B1'), hero('R1'), { ...minion, id: 'foe', side: 'red', minionKind: 'melee' }]);
    const raw = [state(center, { pose: 'attack' }), state({ ...center, x: center.x + 5 }),
      state({ ...center, x: center.x + reach }), state({ ...center, y: center.y + 160 })];
    const draw = (visible: boolean, frame = raw) => fx.update(idx, 5, frame, champions, [], [], undefined, [],
      { frame, visible: () => visible, crystals: new Map() });
    draw(true);
    const bolt = mesh(fx, 'minionBolt'), p = new Vector3().setFromMatrixPosition(transform(fx, 'minionBolt'));
    expect(bolt.count).toBe(1);
    expect(bolt.material.opacity).toBeLessThan(.6);
    expect(bolt.material.blending).toBe(AdditiveBlending);
    expect(p.x).toBeCloseTo(world(center).x);
    expect(p.z).toBeCloseTo(world({ ...center, y: center.y + 80 }).z);
    expect(p.y).toBeGreaterThan((walkingSurfaceAt(raw[0]!) + walkingSurfaceAt(raw[3]!)) / 2 + .2);
    const dead = [...raw]; dead[3] = state(raw[3], { hp: 0 });
    draw(true, dead);
    expect(transform(fx, 'minionBolt').elements[12]).toBeCloseTo(world({ ...center, x: center.x + reach / 2 }).x);
    dead[2] = state({ ...center, x: center.x + reach + 150 });
    draw(true, dead); expect(bolt.count).toBe(0);
    draw(false); expect(bolt.count).toBe(0);
    draw(true, [state(), ...raw.slice(1)]); expect(bolt.count).toBe(0);
  });
  it.each([
    ['elemental_dragon', 'attack', 'dragonBreath'], ['elder_dragon', 'cast', 'dragonBreath'],
    ['baron', 'cast', 'voidSpit'], ['herald', 'attack', 'slamArc'],
  ] as const)('aims the %s attack at a nearby attacker and clears it when the pose or viewport changes', (monsterKind, pose, shape) => {
    const fx = effects(), e: Entity = { kind: 'monster', id: 'pit', campId: 'pit', monsterKind };
    const idx = indexOf([e, hero('B1'), hero('R1')], [{ ...cast(0, 'AA'), targetId: 'pit' },
      { ...epic(40, center), monster: 'elemental_dragon', element: 'ocean' }]);
    const raw = [state(center, { pose }), state(target), state({ ...center, y: center.y + 60 })];
    const draw = (visible: boolean, frame = raw) => fx.update(idx, 6, frame, champions, [], [], undefined, [],
      { frame, visible: () => visible, crystals: new Map() });
    expect(draw(true).get(0)).toBe(1);
    expect(mesh(fx, shape).count).toBeGreaterThan(0);
    if (monsterKind === 'baron') {
      expect(mesh(fx, 'corruptionPool').count).toBe(2);
      expect(transform(fx, 'corruptionPool').elements[12]).toBeCloseTo(world(target).x);
      expect(color(fx, 'voidSpit')).toBe(0xb55df5);
    } else if (shape === 'dragonBreath') {
      expect(color(fx, shape, 1)).toBe(monsterKind === 'elder_dragon' ? 0xc8dfff : 0x59e1c9);
      expect(mesh(fx, 'cone').count).toBe(1);
      expect(transform(fx, 'scorch').elements[12]).toBeCloseTo(world(target).x);
    } else expect(mesh(fx, 'slamArc').count).toBe(2);
    expect(draw(false).size).toBe(0); expect(mesh(fx, shape).count).toBe(0);
    draw(true, [state(), ...raw.slice(1)]); expect(mesh(fx, shape).count).toBe(0);
    draw(true, [raw[0]!, state(remote), state(center, { hp: 0 })]); expect(mesh(fx, shape).count).toBe(0);
  });
  it('keeps stale idle headings dark and aims an explicit attack pose at the closest aligned hostile', () => {
    const site = map.structures.find(s => s.id === 'blue-mid-outer')!, p = site.position;
    const minion: Entity = { id: 'wave', kind: 'minion', side: 'red', lane: 'mid', minionKind: 'melee' };
    const fx = effects(), idx = indexOf([{ kind: 'structure', id: site.id }, hero('R1'), hero('B2'), hero('R2'), minion]);
    const crystal = new Object3D(); crystal.position.set(world(p).x, 1.07, world(p).z);
    const raw = [state(p, { headingDeg: 90 }), state({ x: p.x + 800, y: p.y }), state({ x: p.x + 2, y: p.y }),
      state({ x: p.x, y: p.y + 200 })];
    const draw = (frame: ReplayFrameState[], visible = true) => fx.update(idx, 1, frame, champions, [], [], undefined, [],
      { frame, visible: () => visible, crystals: new Map([[0, crystal]]) });
    draw(raw);
    const laser = mesh(fx, 'turretLaser');
    expect(laser.count).toBe(0);
    raw[0] = state(p, { pose: 'attack', headingDeg: 90 });
    draw(raw);
    expect(laser.count).toBe(1);
    expect(color(fx, 'turretLaser')).toBe(0xff4757);
    const line = transform(fx, 'turretLaser'), source = new Vector3(0, -.5, 0).applyMatrix4(line);
    expect(source.distanceTo(crystal.position)).toBeLessThan(.00001);
    expect(new Vector3(0, .5, 0).applyMatrix4(line).x).toBeCloseTo(world(raw[1]!).x);
    const miss = [...raw]; miss[1] = state({ x: p.x + 801, y: p.y });
    draw(miss); expect(laser.count).toBe(0);
    const front = state({ x: p.x + 310, y: p.y });
    draw([...raw, front]); expect(laser.count).toBe(1);
    expect(color(fx, 'turretLaser')).toBe(0xffb85c);
    expect(new Vector3(0, .5, 0).applyMatrix4(transform(fx, 'turretLaser')).x).toBeCloseTo(world(front).x);
    expect(mesh(fx, 'shaft').count).toBe(0);
    draw(raw, false); expect(laser.count).toBe(0);
    draw([state(p, { hp: 0 }), ...raw.slice(1)]); expect(laser.count).toBe(0);
  });
  it.each(['minion', 'summon'] as const)('keeps historical %s shots on the front unit when a hero behind it also takes damage', kind => {
    const site = map.structures.find(s => s.id === 'blue-mid-outer')!, p = site.position;
    const front = { x: p.x + 310, y: p.y }, back = { x: p.x + 650, y: p.y };
    const troop: Entity = kind === 'minion' ? { id: 'wave', kind, side: 'red', lane: 'mid', minionKind: 'siege' } :
      { id: 'pet', kind, owner: 'R1', summonKind: 'turret' };
    const frames: ReplayFrameChange[][] = Array.from({ length: 42 }, () => []);
    frames[0] = spawn([state(p, { headingDeg: 90 }), state(back), state(front)]);
    frames[1] = [{ kind: 'update', entity: 2, state: { hp: 855 } }];
    frames[2] = [{ kind: 'update', entity: 1, state: { hp: 850 } }];
    frames[21] = [{ kind: 'update', entity: 1, state: { hp: 700 } }, { kind: 'update', entity: 2, state: { hp: 710 } }];
    const idx = indexOf([{ kind: 'structure', id: site.id }, hero('R1'), troop], [], frames);
    const cues = new CombatCues(idx, bySeat(() => 1000)), fx = effects();
    const draw = (t: number) => {
      const frame = idx.frame(t), sample = cues.sample(t);
      fx.update(idx, t, frame, champions, sample.impacts, [], undefined, [],
        { frame, visible: () => true, crystals: new Map(), turretShots: sample.turretShots });
      return sample;
    };
    const first = draw(1);
    expect(first.impacts).toEqual([]);
    expect(cues.numbers(1, first.impacts)).toEqual([]);
    const sound = { muted: false, playCombat: vi.fn(), playGlobal: vi.fn(), triggerHitstopDuck: vi.fn(),
      setTeamfightIntensity: vi.fn(), setRiftElement: vi.fn() };
    const bridge = new StageAudioBridge(idx, champions, sound, new BroadcastAudioTrack(idx));
    bridge.advance(0, 1, { ...first, cameraMode: 'auto', cameraDist: 10, viewportCombatHeat: 0,
      projectViewport: () => ({ ndcX: 0, ndcY: 0, inFront: true, inView: true }) }, new BroadcastClock(41, []), false, 50);
    expect(sound.playCombat).not.toHaveBeenCalled();
    const tip = (name: string) => new Vector3(0, .5, 0).applyMatrix4(transform(fx, name));
    for (const tick of [6, 20.9, 21, 26]) {
      const sample = draw(tick);
      expect(sample.turretShots.get(0)?.target).toBe(2);
      expect(sample.impacts.every(h => h.entity === 1 && !h.tower)).toBe(true);
      expect(mesh(fx, 'turretLaser').count).toBe(1);
      expect(color(fx, 'turretLaser')).toBe(0xffb85c);
      expect(tip('turretLaser').x).toBeCloseTo(world(front).x);
      expect(mesh(fx, 'shaft').count).toBe(tick === 20.9 ? 0 : 1);
      if (tick === 6 || tick === 26) expect(tip('shaft').x).toBeCloseTo(world(front).x);
      expect(mesh(fx, 'ring').count).toBe(0);
    }
    draw(41); expect(mesh(fx, 'turretLaser').count).toBe(0);
  });
  it('attributes a two-degree drift across north, follows the hit hero off-axis, and expires the lock on a seek', () => {
    const site = map.structures.find(s => s.id === 'blue-mid-outer')!, p = site.position;
    const frames: ReplayFrameChange[][] = Array.from({ length: 22 }, () => []);
    frames[0] = spawn([state(p, { headingDeg: 359 }), state({ x: p.x - 7, y: p.y - 400 })]);
    frames[1] = [{ kind: 'update', entity: 1, state: { x: p.x + 7, hp: 855 } }];
    frames[7] = [{ kind: 'update', entity: 1, state: { x: p.x + 240 } }];
    const idx = indexOf([{ kind: 'structure', id: site.id }, hero('R1')], [], frames);
    const cues = new CombatCues(idx), fx = effects();
    const draw = (t: number, frame = idx.frame(t)) => fx.update(idx, t, frame, champions, cues.recent(t), []);
    expect(cues.recent(1)).toMatchObject([{ seat: 'R1', tower: p, towerLock: true }]);
    draw(1);
    expect(color(fx, 'turretLaser')).toBe(0xff4757);
    expect([mesh(fx, 'shaft').count, mesh(fx, 'ring').count]).toEqual([1, 1]);
    draw(20.99);
    expect(mesh(fx, 'turretLaser').count).toBe(1);
    expect(new Vector3(0, .5, 0).applyMatrix4(transform(fx, 'turretLaser')).x).toBeCloseTo(world(idx.frame(7)[1]!).x);
    expect([mesh(fx, 'shaft').count, mesh(fx, 'ring').count]).toEqual([0, 0]);
    draw(21); expect(mesh(fx, 'turretLaser').count).toBe(0);
    draw(1, [state(p), state({ x: p.x + 801, y: p.y })]); expect(mesh(fx, 'turretLaser').count).toBe(0);
    draw(1, [state(p), state(p, { hp: 0 })]); expect(mesh(fx, 'turretLaser').count).toBe(0);
    draw(1); expect(mesh(fx, 'turretLaser').count).toBe(1);
    draw(0); expect(mesh(fx, 'turretLaser').count).toBe(0);
  });
  it('keeps a known skill hit and a later minion chip off an idle turret ray', () => {
    const site = map.structures.find(s => s.id === 'blue-mid-outer')!, p = site.position;
    const at = { x: p.x + 380, y: p.y }, frames: ReplayFrameChange[][] = Array.from({ length: 22 }, () => []);
    frames[0] = spawn([state(p, { headingDeg: 90 }), state(at), state({ x: at.x, y: at.y + 100 })]);
    frames[1] = [{ kind: 'update', entity: 1, state: { hp: 880 } }];
    frames[21] = [{ kind: 'update', entity: 1, state: { hp: 850 } }];
    const idx = indexOf([{ kind: 'structure', id: site.id }, hero('R1'),
      { id: 'caster', kind: 'minion', side: 'blue', lane: 'mid', minionKind: 'ranged' }],
    [{ ...cast(1), targetId: 'R1' }], frames);
    const cues = new CombatCues(idx), fx = effects();
    expect(cues.recent(1)[0]).toMatchObject({ damage: 120, skillHit: true });
    for (const tick of [1, 21]) {
      const hits = cues.recent(tick);
      expect(hits[0]!.tower).toBeUndefined();
      fx.update(idx, tick, idx.frame(tick), champions, hits, []);
      expect(mesh(fx, 'turretLaser').count).toBe(0);
    }
  });
  it.each(['range', 'idle pose'] as const)('releases a lock on %s across a chunk boundary until the next shot', reason => {
    const site = map.structures.find(s => s.id === 'blue-mid-outer')!, p = site.position;
    const tower = state(p, { headingDeg: 90, pose: reason === 'range' ? 'idle' : 'attack' });
    const at = state({ x: p.x + 400, y: p.y }), hit = { ...at, hp: 855 };
    const frames: ReplayFrameChange[][] = Array.from({ length: 17 }, () => []);
    frames[0] = spawn([state(p, { headingDeg: 90 }), reason === 'range' ? { ...hit, x: p.x + 801 } : hit]);
    frames[1] = [{ kind: 'update', entity: 1, state: { x: at.x } }];
    frames[16] = [{ kind: 'update', entity: 0, state: { pose: tower.pose } }, { kind: 'update', entity: 1, state: { hp: 710 } }];
    const chunks = [encodeReplayChunk(0, [spawn([tower, at]), [{ kind: 'update', entity: 1, state: { hp: 855 } }], [], [], []]),
      encodeReplayChunk(5, frames)];
    const idx = new ReplayIndex({ ...demo, events: [], entities: [{ kind: 'structure', id: site.id }, hero('R1')],
      frames: { ...demo.frames, chunks } });
    const fx = effects(), cues = new CombatCues(idx);
    for (const [tick, count] of [[6, 0], [1, 1], [5, 0], [20, 0], [21, 1]] as const) {
      fx.update(idx, tick, idx.frame(tick), champions, cues.recent(tick), []);
      expect(mesh(fx, 'turretLaser').count).toBe(count);
    }
    expect(cues.recent(21).at(-1)).toMatchObject({ tower: p, towerLock: true });
  });
  it('credits just the closer of two aligned Nexus turrets', () => {
    const gates = map.structures.filter(s => s.side === 'blue' && s.kind === 'turret' && s.tier === 'nexus');
    const at = { x: 1800, y: 1900 };
    const towers = gates.map(({ position: p }) => state(p,
      { headingDeg: (Math.round(Math.atan2(at.x - p.x, p.y - at.y) * 180 / Math.PI) + 360) % 360 }));
    const idx = indexOf([...gates.map(s => ({ kind: 'structure' as const, id: s.id })), hero('R1')], [],
      [spawn([...towers, state(at)]), [{ kind: 'update', entity: 2, state: { hp: 855 } }]]);
    const sample = new CombatCues(idx).sample(1);
    expect([...sample.turretShots.keys()]).toEqual([0]);
    expect(sample.impacts[0]?.tower).toBe(gates[0]!.position);
  });
  it.each(['remove', 'keyframe'] as const)('does not redirect a killing shot through a troop omitted by %s', mode => {
    const site = map.structures.find(s => s.id === 'blue-mid-outer')!, p = site.position;
    const tower = state(p, { headingDeg: 90 }), back = state({ x: p.x + 600, y: p.y });
    const opening = spawn([tower, back, state({ x: p.x + 300, y: p.y }, { hp: 50 })]);
    const firing = { ...tower, pose: 'attack' as const }, hit = { ...back, hp: 850 };
    const chunks = mode === 'keyframe' ? [encodeReplayChunk(0, [opening]), encodeReplayChunk(1, [spawn([firing, hit])])] :
      [encodeReplayChunk(0, [opening, [{ kind: 'update', entity: 0, state: { pose: 'attack' } },
        { kind: 'update', entity: 1, state: { hp: hit.hp } }, { kind: 'remove', entity: 2 }]])];
    const idx = new ReplayIndex({ ...demo, events: [], entities: [{ kind: 'structure', id: site.id }, hero('R1'),
      { kind: 'minion', id: 'dying', side: 'red', lane: 'mid', minionKind: 'melee' }], frames: { ...demo.frames, chunks } });
    const sample = new CombatCues(idx).sample(1), fx = effects();
    expect(sample.turretShots.get(0)?.target).toBe(2);
    expect(sample.impacts[0]?.tower).toBeUndefined();
    fx.update(idx, 1, idx.frame(1), champions, sample.impacts, []);
    expect(mesh(fx, 'turretLaser').count).toBe(0);
  });
  it('preserves the one-second firing cadence on a direct seek through overlapping chunk boundaries', () => {
    const site = map.structures.find(s => s.id === 'blue-mid-outer')!, p = site.position;
    const minion = { kind: 'minion', side: 'red', lane: 'mid', minionKind: 'siege' } as const;
    const raw = [state(p, { headingDeg: 90 }), state({ x: p.x + 300, y: p.y }), state({ x: p.x + 350, y: p.y })];
    const chunks = [];
    for (const [start, length] of [[0, 22], [22, 20], [42, 20], [62, 20], [82, 2]] as const) {
      const frames: ReplayFrameChange[][] = [];
      for (let tick = start; tick < start + length; tick++) {
        const id = tick % 20, changes: ReplayFrameChange[] = [];
        if (id === 1 || id === 2) {
          raw[id] = { ...raw[id]!, hp: raw[id]!.hp - 145 };
          changes.push({ kind: 'update', entity: id, state: { hp: raw[id]!.hp } });
        }
        frames.push(tick === start ? spawn(raw) : changes);
      }
      chunks.push(encodeReplayChunk(start, frames));
    }
    const idx = new ReplayIndex({ ...demo, events: [], frames: { ...demo.frames, chunks },
      entities: [{ kind: 'structure', id: site.id }, { ...minion, id: 'focus' }, { ...minion, id: 'other' }] });
    const cues = new CombatCues(idx);
    for (const tick of [82, 2, 42, 62, 82])
      expect(cues.sample(tick).turretShots.get(0)).toMatchObject({ tick: tick - 1, target: 1 });
  });
  it('anchors delayed blasts to the recorded ground, fades overlapping kill and turret marks independently, and rewinds', () => {
    const fx = effects(), seats = withPrimitive('P04');
    const p = seats.B1.kit.Q.primitives[0]!;
    if (p.id !== 'P04') throw new Error('Expected a delayed blast');
    const impact = 5 + p.castDelayTicks + p.detonationTicks;
    const tower = map.structures.find(s => s.id === 'red-mid-outer')!;
    const idx = indexOf([], [cast(5), kill(25, remote),
      { kind: 'structure_destroyed', structureId: tower.id, creditedSide: 'blue', position: tower.position, tick: 35 }]);
    const draw = (t: number) => fx.update(idx, t, [], seats, [], []);
    const decal = mesh(fx, 'scorch');
    draw(impact - .01); expect(decal.count).toBe(0);
    draw(impact); expect(decal.count).toBe(1);
    const original = transform(fx, 'scorch'), dark = color(fx, 'scorch');
    expect(original.elements[12]).toBeCloseTo(world(target).x);
    expect(decal.material.blending).toBe(MultiplyBlending);
    expect(decal.material.depthWrite || decal.layers.isEnabled(1)).toBe(false);
    draw(36); expect(decal.count).toBe(3);
    expect(color(fx, 'scorch', 2)).toBeGreaterThan(color(fx, 'scorch', 0));
    draw(65); expect(decal.count).toBe(1);
    expect(transform(fx, 'scorch').elements[12]).toBeCloseTo(world(tower.position).x);
    expect(color(fx, 'scorch')).toBeGreaterThan(dark);
    draw(85); expect(decal.count).toBe(0);
    draw(impact); expect(transform(fx, 'scorch')).toEqual(original); expect(color(fx, 'scorch')).toBe(dark);
  });
  it('renders a pooled shockwave, white-core pillar and radial crystals even on an unmarked assisted kill', () => {
    const first = kill(10,center), assisted = { kind:'kill', tick:300, position:target, killer:'B1', victim:'R1',
      assists:['B2'], streak:2 } as const;
    const idx = indexOf([], [first,assisted]), fx = new TacticalCommsFx();
    const draw = (t: number) => fx.update(idx,t,[],champions,[],[]);
    try {
      draw(10); expect(mesh(fx,'ring').count).toBe(2);
      draw(300); expect(mesh(fx,'ring').count).toBe(1);
      expect(mesh(fx,'scorch').count).toBe(1);
      expect(mesh(fx,'shaft').count).toBe(4);
      expect(mesh(fx,'crystal').count).toBe(21);
      expect(mesh(fx,'spark').count).toBe(14);
      const initial = transform(fx,'ring');
      draw(327); expect(transform(fx,'ring').elements[0]).toBeGreaterThan(initial.elements[0]);
      draw(328); expect(mesh(fx,'shaft').count).toBe(0);
      draw(300); expect(transform(fx,'ring')).toEqual(initial);
    } finally { fx.dispose(); }
  });

  it.each([['smite', 38], ['ignite', 44]] as const)('leaves %s at its hit position after the target moves or disappears', (spell, life) => {
    const fx = effects(), idx = indexOf([hero('R1')]), cue = { tick: 10, spell, caster: 'B1' as const,
      origin: remote, destination: target, target: 0 };
    const draw = (tick: number) => fx.update(idx, tick, [state(remote)], champions, [], [], undefined, [cue]);
    draw(9); expect(mesh(fx, 'scorch').count).toBe(0);
    draw(10 + life - .5);
    expect(mesh(fx, 'scorch').count).toBe(1);
    expect(transform(fx, 'scorch').elements[12]).toBeCloseTo(world(target).x);
    draw(10 + life); expect(mesh(fx, 'scorch').count).toBe(0);
  });
  it('recovers the confirmed ultimate impact on a direct seek after the damage-number window', () => {
    const fx = effects(), seats = withPrimitive('P15'), frames: ReplayFrameChange[][] = Array.from({ length: 17 }, () => []);
    frames[0] = spawn([state(), state(target)]);
    frames[14] = [{ kind: 'update', entity: 1, state: { hp: 600, ...remote } }];
    const idx = indexOf([hero('B1'), hero('R1')], [{ ...cast(10, 'R'), targetId: 'R1' }], frames);
    const draw = (t: number) => fx.update(idx, t, idx.frame(t), seats, [], []);
    draw(52); expect(mesh(fx, 'scorch').count).toBe(1);
    expect(transform(fx, 'scorch').elements[12]).toBeCloseTo(world(remote).x);
    draw(13.9); expect(mesh(fx, 'scorch').count).toBe(0);
    draw(14); expect(mesh(fx, 'scorch').count).toBe(1);
    draw(60); expect(mesh(fx, 'scorch').count).toBe(0);
  });
  it('releases each instance buffer, geometry and material once after replaying and rewinding', () => {
    const fx = new TacticalCommsFx(), parent = new Object3D(); parent.add(fx.root);
    const meshes = [...fx.root.children] as InstancedMesh<InstancedMesh['geometry'], MeshBasicMaterial>[];
    const resources = new Set<{ addEventListener(type: 'dispose', listener: () => void): void }>(
      meshes.flatMap(m => [m, m.geometry, m.material]));
    const released = new Map<object, number>();
    for (const r of resources) r.addEventListener('dispose', () => released.set(r, (released.get(r) ?? 0) + 1));
    const minion: Entity = { kind: 'minion', minionKind: 'siege', lane: 'mid', side: 'blue', id: 'wave' };
    const idx = indexOf([minion, hero('R1'), { kind: 'monster', monsterKind: 'baron', campId: 'pit', id: 'pit' }], [kill(5, target)]);
    for (const t of [5, 8, 10, 5, 0, 120])
      fx.update(idx, t, [state(center, { pose: 'attack' }), state(target), state(center, { pose: 'cast' })], champions, [], []);
    expect(fx.root.children).toHaveLength(meshes.length);
    expect(released.size).toBe(0);
    fx.dispose();
    expect(fx.root.parent).toBeNull();
    expect(released.size).toBe(resources.size);
    expect([...released.values()].every(n => n === 1)).toBe(true);
  });
});

describe('predictive broadcast direction', () => {
  it.each(['elemental_dragon', 'elder_dragon', 'baron', 'herald'] as const)('cuts to an engaged %s below 30 percent without a claim event', monsterKind => {
    const monster: Entity = { id: 'epic', kind: 'monster', campId: 'pit', monsterKind };
    const frames: ReplayFrameChange[][] = [spawn([state(remote, { hp: 1000 })]),
      [{ kind: 'update', entity: 0, state: { hp: 300, pose: 'attack' } }],
      [{ kind: 'update', entity: 0, state: { hp: 299, pose: 'idle' } }], []];
    const idx = indexOf([monster], [{ ...cast(3, 'AA'), targetId: 'epic' }], frames);
    const d = new PredictiveDirectorCamera();
    for (const t of [0, 1, 2]) expect(d.shot(idx, t, center).position.x).toBe(center.x);
    expect(d.shot(idx, 3, center)).toMatchObject({ position: remote, anchored: true });
    expect(d.shot(idx, 1, center).position.x).toBe(center.x);
    const active = [state(remote, { hp: 260, pose: 'cast' })];
    expect(d.shot(idx, 2, center, active).position).toMatchObject(remote);
  });
  it('preempts normal shot residence forty ticks before a claim and holds through its aftermath', () => {
    const idx = indexOf([], [cast(0), epic(70, remote), kill(100, target)]);
    const snapshots = vi.spyOn(idx, 'frame');
    const d = new PredictiveDirectorCamera();
    for (let t = 0; t < 30; t++) expect(d.shot(idx, t, center).position).toEqual(center);
    for (let t = 30; t < 100; t++) expect(d.shot(idx, t, center)).toMatchObject({ position: remote, anchored: true });
    expect(d.shot(idx, 100, center).position).toEqual(target);
    expect(snapshots).not.toHaveBeenCalled();
  });
  it('holds a kill location for 30 ticks even if the killer leaves and a distant ordinary kill follows', () => {
    const idx = indexOf([], [kill(20, center), kill(31, remote)]);
    const d = new PredictiveDirectorCamera();
    for (let t = 0; t < 20; t++) expect(d.shot(idx, t, target).position).toEqual(center);
    for (let t = 20; t < 50; t += .5) {
      const shot = d.shot(idx, t, target);
      expect(shot).toEqual({ position: center, seat: undefined, anchored: true });
    }
    expect(d.shot(idx, 50, target).position).toEqual(remote);
    expect(d.shot(idx, 23, target)).toMatchObject({ position: center, anchored: true });
  });
  it.each(['ace', 'steal'] as const)('lets a confirmed remote %s interrupt the aftermath on its event tick', kind => {
    const idx = indexOf([], [kill(10, center), kind === 'steal' ? epic(28, remote, true) : kill(28, remote)],
      [[]], [{ kind, tick: 28, startTick: 8, endTick: 58, position: remote, focusSeats: ['R2'] }]);
    const d = new PredictiveDirectorCamera();
    expect(d.shot(idx, 10, target).position).toEqual(center);
    for (let t = 11; t < 28; t++) expect(d.shot(idx, t, target).position).toEqual(center);
    expect(d.shot(idx, 28, target)).toMatchObject({ position: remote, anchored: true });
  });
  it.each(['SUMMONER_1', 'SUMMONER_2'] as const)('tracks the moving teleport destination in the last 30 ticks of %s', slot => {
    const anchor: Entity = { kind: 'minion', id: 'anchor', minionKind: 'ranged', side: 'blue', lane: 'top' };
    const idx = indexOf([hero('B1'), anchor], [{ ...cast(10, slot), targetPos: remote, targetId: 'anchor' }]);
    const assignments = demo.header.draft.assignments;
    const replay = new ReplayIndex({ ...idx.replay, header: { ...demo.header, draft: { ...demo.header.draft,
      assignments: { ...assignments, B1: { ...assignments.B1, summonerSpells: slot === 'SUMMONER_1'
        ? ['teleport', 'flash'] : ['flash', 'teleport'] } } } } });
    const d = new PredictiveDirectorCamera(), channel = state(center, { pose: 'channel' }), atTarget = state(target);
    for (let t = 10; t < 40; t++) expect(d.shot(replay, t, center, [channel, atTarget]).position).toEqual(center);
    expect(d.shot(replay, 40, center, [channel, atTarget])).toMatchObject({ position: target, anchored: true });
    const moved = state({ ...remote, x: remote.x + 180 });
    expect(d.shot(replay, 41, center, [channel, moved]).position).toMatchObject(moved);
    expect(d.shot(replay, 42, center, [state(center), moved]).position).toEqual(center);
    expect(d.shot(replay, 43, center, [channel, state(moved, { hp: 0 })]).position).toEqual(center);
    for (let t = 44; t < 70; t++) expect(d.shot(replay, t, center, [channel, moved]).position).toMatchObject(moved);
    expect(d.shot(replay, 70, center, [moved, moved]).position).toMatchObject(moved);
    expect(d.shot(replay, 39.9, center, [channel, moved]).position).toEqual(center);
  });
});

describe('live broadcast shot selection', () => {
  const offset = (p: Vec2, x: number, y = 0) => ({ x: p.x + x, y: p.y + y });
  const fighting = (p: Vec2, hp = 1000) => state(p, { hp, pose: 'attack' });

  it('frames all five home champions at 0 and 110, tours advancing squads and leaves on first contact', () => {
    const seats = ['B1','B2','B3','B4','B5','R1','R2','R3','R4','R5'] as const;
    const idx = indexOf(seats.map(hero)), director = new PredictiveDirectorCamera();
    const blue = map.bases.blue.fountain.center, red = map.bases.red.fountain.center;
    const stage = new BroadcastFraming(idx, new CombatCues(idx));
    stage.camera.aspect = 1.6; stage.camera.updateProjectionMatrix();
    const walkout = (t: number) => seats.map((_, i) => {
      const sign = i < 5 ? 1 : -1;
      return state(offset(sign === 1 ? blue : red, sign * (4 * t + 60 * (i % 5)), sign * 1.5 * t));
    });
    for (let t = 0; t < 400; t += 2) {
      const frame = walkout(t), shot = director.shot(idx,t,blue,frame);
      const v = stage.sample(t,.1,'auto','B3',frame);
      expect(shot.anchored).toBe(true);
      expect(director.openingPhase).toBe(t < 110 ? 'blue_base' : t < 220 ? 'red_base' : 'tour');
      const nearby = frame.filter(h => Math.hypot(h.x-shot.position.x,h.y-shot.position.y) < 1500);
      expect(nearby.length).toBeGreaterThan(0);
      if (t < 220) {
        for (const h of frame.slice(t < 110 ? 0 : 5, t < 110 ? 5 : 10)) expect(v.projectViewport(h).inView).toBe(true);
        if (t === 0 || t === 110) {
          const xyz = stage.camera.position.clone().sub(stage.focus);
          expect(Math.asin(xyz.y / xyz.length()) * 180 / Math.PI).toBeCloseTo(47);
          expect(Math.atan2(xyz.x, xyz.z) * 180 / Math.PI).toBeCloseTo(t === 0 ? -9 : 9);
          expect(v.cameraDist).toBeCloseTo(9.6);
        }
      }
    }
    const contact = walkout(400);
    contact[0] = state(center); contact[5] = state(offset(center, 2300));
    expect(director.shot(idx,400,blue,contact)).toMatchObject({ position: offset(center,1150), anchored: false });
    expect(director.openingPhase).toBeNull();
    expect(director.shot(idx,120,blue).position).toEqual(offset(red,-1100,-1100));
    expect(director.shot(idx,0,red).position).toEqual(offset(blue,1100,1100));
  });

  it.each(['last-hits', 'trading', 'low HP'] as const)('patrols peaceful lanes while protecting %s', action => {
    const seats = ['B1', 'R1', 'B3', 'R3', 'B4', 'R4', 'B5', 'R5'] as const;
    const minion: Entity = { id: 'wave', kind: 'minion', side: 'red', lane: 'top', minionKind: 'melee' };
    const hits = Array.from({ length: 21 }, (_, i) => ({ ...cast(i * 20, 'AA'), targetId: action === 'trading' ? 'R1' : 'wave' }));
    const idx = indexOf([...seats.map(hero), minion], hits), director = new PredictiveDirectorCamera();
    const top = [fighting(offset(center, -220)), state(offset(center, 220)), state(offset(center, -80)), state(offset(center, 80))];
    if (action === 'low HP') {
      const maxHp = CATALOG.find(c => c.slug === idx.replay.header.roster.R1.championId)!.baseStats.health;
      top[1] = state(offset(center, 220), { hp: Math.floor(.39 * maxHp) });
    }
    const bot = [-220, 220, -80, 80].map(x => state(offset(remote, x)));
    let firstBot = Infinity;
    for (let t = 0; t <= 380; t++) {
      const shot = director.shot(idx, t, remote, t < 40 ? top : [...top, ...bot]);
      if (Math.hypot(shot.position.x - remote.x, shot.position.y - remote.y) < 1000) firstBot = Math.min(t, firstBot);
    }
    if (action === 'last-hits') {
      expect(firstBot).toBeGreaterThanOrEqual(160);
      expect(firstBot).toBeLessThanOrEqual(240);
    } else expect(firstBot).toBe(Infinity);
  });

  it('anticipates a jungler tipping a distant lane to 2v1 before any attacks or kills', () => {
    for (const reinforcement of ['B2', 'B5'] as const) {
      const idx = indexOf([hero('B1'), hero('R1'), hero('B3'), hero('R3'), hero(reinforcement)]);
      const director = new PredictiveDirectorCamera();
      const lanes = [state(offset(center, -300)), state(offset(center, 300)), state(offset(remote, -300)), state(offset(remote, 300))];
      for (let t = 0; t < 140; t++) expect(director.shot(idx, t, remote, lanes).position).toEqual(center);
      const arrival = director.shot(idx, 140, remote, [...lanes, state(remote)]);
      expect(arrival.position).toEqual(reinforcement === 'B2' ? remote : center);
    }
  });

  it('visits an unseen third lane before returning to either of two quiet duels', () => {
    const lanes = [map.lanes.top.waypoints[6]!, center, map.lanes.bot.waypoints[6]!];
    const seats = ['B1', 'R1', 'B3', 'R3', 'B4', 'R4'] as const;
    const idx = indexOf(seats.map(hero)), director = new PredictiveDirectorCamera();
    const frame = lanes.flatMap(p => [state(offset(p, -200)), state(offset(p, 200))]);
    const visits: number[] = [];
    for (let t = 0; t <= 480; t++) {
      const { position } = director.shot(idx, t, center, frame);
      const lane = lanes.findIndex(p => Math.hypot(p.x - position.x, p.y - position.y) < 500);
      expect(lane).toBeGreaterThanOrEqual(0);
      if (visits.at(-1) !== lane) visits.push(lane);
    }
    expect(visits.slice(0, 3)).toEqual([0, 1, 2]);
  });

  it('glides through a six-unit pan and settles a true cross-map cut over 180 ms', () => {
    const idx = indexOf([hero('B1'),hero('R1')]);
    const stage = new BroadcastFraming(idx,new CombatCues(idx));
    const duel = (x: number) => [state({x:x-100,y:8000}),state({x:x+100,y:8000})];
    const frame = (t: number, x: number, dt: number) => stage.sample(t,dt,'auto','B1',duel(x));
    frame(0,2000,0);
    const start = stage.focus.x, medium = frame(1,8000,.05);
    expect(medium.startCut).toBe(false);
    expect(stage.focus.x).toBeGreaterThan(start);
    expect(stage.focus.x).toBeLessThan(start+6);
    expect(medium.cameraDist).toBeGreaterThan(6.8);
    const far = frame(2,15700,.05);
    expect(far.startCut).toBe(true);
    expect(stage.camera.zoom).toBeCloseTo(1/1.10,10);
    frame(3,15700,.09);
    expect(stage.camera.zoom).toBeCloseTo(1/1.025,10);
    frame(4,15700,.09);
    expect(stage.camera.zoom).toBe(1);
  });

  it('filters farming, wards, items and isolated contracts before they can displace lane PvP', () => {
    const farm = (slot: Extract<ReplayEvent, { kind: 'cast' }>['slot'], targetId = 'camp') =>
      ({ ...cast(150, slot, 'B2'), position: remote, targetPos: remote, targetId });
    const locked = demo.events.find(e => e.kind === 'contract_locked')!;
    const contract = { ...locked, tick: 150, position: remote, contract: { ...locked.contract, initiator: 'B2' as const } };
    const noise = [farm('WARD', 'R1'), farm('ITEM_ACTIVE'), farm('AA'), farm('AA', 'wave'), farm('SUMMONER_2'),
      ...SKILL_SLOTS.map(slot => farm(slot)), contract];
    const template = indexOf([hero('B1'), hero('R1'), hero('B2'),
      { kind: 'monster', id: 'camp', campId: 'buff', monsterKind: 'red_buff' },
      { kind: 'minion', id: 'wave', side: 'red', lane: 'top', minionKind: 'melee' }], noise);
    const { header } = template.replay, { assignments } = header.draft;
    const idx = new ReplayIndex({ ...template.replay, header: { ...header, draft: { ...header.draft, assignments: {
      ...assignments, B2: { ...assignments.B2, summonerSpells: ['flash', 'smite'] },
    } } } });
    const context = { index: idx, heroes: [{ id: 'B1' as const, ...center }, { id: 'R1' as const, ...target }, { id: 'B2' as const, ...remote }] };
    for (const e of [...noise, farm('SUMMONER_1')]) expect(heat(e, 0, context)).toBe(0);
    for (const slot of ['WARD', 'ITEM_ACTIVE', 'AA'] as const) expect(heat(farm(slot), 0)).toBe(0);
    expect(heat(farm('SUMMONER_2', 'R1'), 0, context)).toBe(0);
    expect(heat(farm('SUMMONER_1', 'R1'), 0, context)).toBeGreaterThan(0);
    expect(heat(farm('Q', 'R1'), 0, context)).toBe(25);
    expect(heat({ ...farm('Q'), targetPos: offset(target, 1800) }, 0, context)).toBe(0);
    expect(heat({ ...farm('R'), targetPos: offset(target, 1800) }, 0, context)).toBe(38);
    expect(heat({ ...contract, position: target }, 0, context)).toBe(14);
    const d = new PredictiveDirectorCamera(), frame = [fighting(center), fighting(target), state(remote)];
    for (let t = 0; t <= 210; t += 5) expect(d.shot(idx, t, remote, frame).position).toEqual(offset(center, 200));
  });

  it('retains a fighter through a ward cast and releases a hero at the edge of the composition', () => {
    const idx = indexOf([hero('B1')], [cast(0, 'Q'), cast(10, 'WARD')]);
    expect(recentlyFighting(idx, 'B1', state(), 27.9)).toBe(true);
    expect(recentlyFighting(idx, 'B1', state(), 28)).toBe(false);
    const duel = [{ id: 'B1' as const, ...offset(center, -400), active: true }, { id: 'R1' as const, ...target, active: true }];
    const base = frameEngagement(center, duel, 16 / 9);
    const reinforce = (x: number) => frameEngagement(center, [...duel, { id: 'R2', ...offset(center, x), active: true }], 16 / 9);
    expect(reinforce(2600).distance).toBeGreaterThan(base.distance + 1);
    expect(reinforce(3399).distance).toBeCloseTo(base.distance, 4);
    expect(reinforce(9000)).toEqual(base);
  });

  it('tracks a moving 2v2, holds it for 160 ticks and changes lanes for a stronger fight', () => {
    const seats = ['B1', 'R1', 'B2', 'R2', 'B3', 'R3', 'B4', 'R4', 'B5', 'R5'] as const;
    const idx = indexOf(seats.map(hero), [130, 168, 180].map(tick => ({
      ...cast(tick, 'R', 'B3'), position: remote, targetPos: remote, targetId: 'R3',
    })));
    const d = new PredictiveDirectorCamera();
    let previous = center.x;
    for (let t = 0; t <= 180; t++) {
      const lane = offset(center, t * 4);
      const brawl = (t >= 120 && t < 145) || t >= 180;
      const frame = [fighting(offset(lane, -200)), fighting(offset(lane, 200)), fighting(offset(lane, 0, -300)),
        fighting(offset(lane, 0, 300)), fighting(offset(remote, -250)), fighting(offset(remote, 250)),
        ...[-500, 500, -750, 750].map(x => brawl ? fighting(offset(remote, x), 30) : undefined)];
      const shot = d.shot(idx, t, remote, frame);
      if (t === 180) expect(shot.position).toEqual(remote);
      else {
        expect(shot.position.x).toBeGreaterThanOrEqual(previous);
        expect(shot.position.x - previous).toBeLessThan(5);
        expect(lane.x - shot.position.x).toBeLessThan(30);
        previous = shot.position.x;
      }
    }
  });

  it('releases the kill seat permanently and follows live opponents in quiet windows', () => {
    const idx = indexOf([hero('B1'), hero('R1'), hero('B2'), hero('R2')], [kill(20, center)]);
    const d = new PredictiveDirectorCamera(), fountain = { x: 100, y: 100 };
    for (let t = 0; t <= 180; t++) {
      const lane = t === 180 ? remote : offset(center, Math.max(0, t - 50) * 4);
      const frame = [state(t >= 20 ? fountain : center), t >= 20 ? undefined : state(center),
        fighting(offset(lane, -300)), fighting(offset(lane, 300))];
      const shot = d.shot(idx, t, fountain, frame);
      if (t >= 20 && t < 50) expect(shot).toEqual({ position: center, seat: undefined, anchored: true });
      if (t >= 50) {
        expect(shot.seat).toBeUndefined();
        expect(shot.anchored).toBe(false);
        expect(Math.hypot(shot.position.x - lane.x, shot.position.y - lane.y)).toBeLessThan(30);
      }
    }
  });

  it('delays returning to a departed lane for nine seconds and forgets it on seek', () => {
    const idx = indexOf([hero('B1'), hero('R1'), hero('B2'), hero('R2')]), d = new PredictiveDirectorCamera();
    const frame = (t: number) => [
      fighting(center), t < 120 || t >= 170 ? fighting(offset(center, 400)) : undefined,
      fighting(remote), t >= 120 && t < 170 ? fighting(offset(remote, 400)) : undefined,
    ];
    for (let t = 0; t <= 300; t++) {
      const p = d.shot(idx, t, center, frame(t)).position;
      expect(Math.hypot(p.x - center.x, p.y - center.y) < 800).toBe(t < 120 || t === 300);
    }
    expect(d.shot(idx, 180, remote, frame(180)).position).toEqual(offset(center, 200));
  });

  it('finishes the selected kill ahead of later claims but yields to an earlier epic claim', () => {
    const first = new PredictiveDirectorCamera(), later = indexOf([], [kill(40, center), kill(49, target), epic(50, remote)]);
    for (let t = 0; t < 70; t++) expect(first.shot(later, t, remote).position).toEqual(center);
    const second = new PredictiveDirectorCamera(), sooner = indexOf([], [epic(45, remote), kill(50, center)]);
    for (let t = 0; t < 45; t++) expect(second.shot(sooner, t, target).position).toEqual(t < 5 ? center : remote);
  });

  it('cuts the real camera and lens in one draw, then widens faster than it tightens', () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    const canvas = Object.assign(new EventTarget(), { clientWidth: 1280, clientHeight: 720, isConnected: true, style: { opacity: '' } }) as unknown as HTMLCanvasElement;
    const idx = indexOf([hero('B1'), hero('R1'), hero('B2'), hero('R2')], [kill(52, remote)]);
    const stage = new Battlefield(canvas, idx, champions, () => {});
    const clock = { cinematic: false, cinematicStrength: 0, playing: true };
    const opening = [-300, 300, -1800, 1800].map(x => fighting(offset(center, x)));
    const duel = (spread: number, pan = 0) => [fighting(center), fighting(target),
      fighting(offset(remote, pan - spread)), fighting(offset(remote, pan + spread))];
    const framing = (spread: number, pan = 0) => frameEngagement(remote, [
      { ...offset(remote, pan - spread), id: 'B2', active: true }, { ...offset(remote, pan + spread), id: 'R2', active: true },
    ], 16 / 9);
    const draw = (t: number, frame: ReplayFrameState[]) => stage.draw(t, 1 / 60, 'auto', 'B1', frame, clock);
    try {
      const from = draw(0, opening).cameraDist;
      draw(1, opening);
      const cut = draw(2, duel(450));
      expect(from).toBeGreaterThan(cut.cameraDist);
      expect(cut.cameraDist).toBeCloseTo(framing(450).distance, 8);
      expect(stage.camera.position.x).toBeCloseTo(world(remote).x, 8);
      expect(stage.camera.position.z - cut.cameraDist * Math.cos(49 * Math.PI / 180)).toBeCloseTo(world(remote).z, 8);
      expect(Number(canvas.style.opacity)).toBeCloseTo(.94);
      const wider = draw(3, duel(1500)).cameraDist, tighter = draw(4, duel(450)).cameraDist;
      expect((wider - cut.cameraDist) / (framing(1500).distance - cut.cameraDist)).toBeCloseTo(1 - Math.exp(-3 / 60), 8);
      expect((wider - tighter) / (wider - cut.cameraDist)).toBeCloseTo(1 - Math.exp(-2.35 / 60), 8);
      const startX = stage.camera.position.x;
      draw(5, duel(450, 100));
      const smallPan = stage.camera.position.x - startX;
      expect(smallPan).toBeGreaterThan(0);
      expect(smallPan).toBeLessThan(world(framing(450,100).center).x - startX);
      draw(6, duel(450,1000));
      expect(stage.camera.position.x).toBeGreaterThan(startX + smallPan);
      expect(stage.camera.position.x).toBeLessThan(world(framing(450,1000).center).x);
      clock.playing = false;
      stage.resetPresentation();
      draw(0, opening); draw(2, duel(450)); draw(2, duel(450));
      expect(Number(canvas.style.opacity)).toBe(1);
    } finally { stage.dispose(); }
  });
});

describe('stage metadata and Nexus finale', () => {
  it('returns the latest R per seat, even after another spell, with independent visibility and sidebar expiry', () => {
    const idx = indexOf([hero('B1'), hero('R1')], [cast(5, 'R'), cast(13, 'R', 'R1'), cast(17, 'R'), cast(20, 'Q')]);
    const seats = bySeat(seat => CATALOG[seat === 'B1' ? 1 : 2]!);
    const draw = (t: number, alive = true) => ultimateReadouts(idx, t, [state(target, { hp: alive ? 1000 : 0 }), state(remote)],
      seats, (p, h) => ({ x: p.x, y: p.y - 100 * h, visible: p.x > 3000 }));
    expect(draw(4)).toEqual({ activeUlts: [], ultCallouts: [] });
    const sample = draw(30.5);
    expect(sample.activeUlts).toEqual(['B1', 'R1']);
    expect(sample.ultCallouts).toEqual([
      { seat: 'B1', skillName: seats.B1.kit.R.name, x: target.x, y: target.y - 63, visible: true, age: 13.5 },
      { seat: 'R1', skillName: seats.R1.kit.R.name, x: remote.x, y: remote.y - 63, visible: false, age: 17.5 },
    ]);
    expect(draw(37).activeUlts).toEqual(['B1']);
    expect(draw(40, false).ultCallouts[0]!.visible).toBe(false);
    expect(draw(41).activeUlts).toEqual([]);
    expect(draw(49).ultCallouts.map(r => r.seat)).toEqual(['B1']);
    expect(draw(53).ultCallouts).toEqual([]);
    expect(draw(30.5)).toEqual(sample);
  });
  it('starts at the broadcast pitch, eases to 38 degrees and pushes in on opposite orbital arcs', () => {
    const from = nexusOrbit(-1, 8, 'red'), start = nexusOrbit(0, 8, 'red');
    expect(from).toEqual(start);
    expect(start.pitch * 180 / Math.PI).toBeCloseTo(49);
    expect(start.yaw).toBe(0); expect(start.distance).toBe(8);
    let last = start;
    for (const seconds of [.01, .25, .6, 1.24, 2.4, 4.8, 12]) {
      const next = nexusOrbit(seconds, 8, 'red'), mirrored = nexusOrbit(seconds, 8, 'blue');
      expect(next.pitch).toBeLessThanOrEqual(last.pitch);
      expect(next.distance).toBeLessThanOrEqual(last.distance);
      expect(next.yaw).toBeGreaterThanOrEqual(last.yaw);
      expect(mirrored.yaw).toBe(-next.yaw);
      last = next;
    }
    expect(last.pitch * 180 / Math.PI).toBeCloseTo(38);
    expect(last.distance).toBeCloseTo(8 * .81);
    expect(last.yaw).toBeGreaterThan(.2); expect(last.yaw).toBeLessThan(Math.PI / 4);
  });
  it('publishes projected callouts and rift element in draw, orbits the shattered Nexus on a frozen replay tick, and restores the manual lens', () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    const canvas = Object.assign(new EventTarget(), { clientWidth: 1200, clientHeight: 800, isConnected: true }) as HTMLCanvasElement;
    const loser = demo.header.winner === 'blue' ? 'red' : 'blue', base = map.bases[loser];
    const p = base.fountain.center, frames: ReplayFrameChange[][] = Array.from({ length: 81 }, () => []);
    const redHero = { x: p.x + 600, y: p.y };
    frames[0] = spawn([state(p), state(redHero), state(p)]);
    frames[80] = [{ kind: 'update', entity: 2, state: { hp: 0, pose: 'dead' } }];
    const template = indexOf([hero('B1'), hero('R1'), { kind: 'structure', id: base.nexusId }], [
      { ...epic(20, center), monster: 'elemental_dragon', element: 'ocean', riftElement: 'ocean' },
      { ...cast(65, 'R'), position: p, targetPos: p },
      { kind: 'structure_destroyed', tick: 80, position: p, structureId: base.nexusId, creditedSide: demo.header.winner },
    ], frames);
    const idx = new ReplayIndex({ ...template.replay, header: { ...template.replay.header, durationTicks: 80 } });
    const stage = new Battlefield(canvas, idx, champions, () => {});
    const pose = vi.spyOn(FamilyRig.prototype, 'update');
    const draw = (t: number, mode: 'auto' | 'follow' = 'auto') => stage.draw(t, 1 / 60, mode, 'B1', idx.frame(t));
    const pitch = () => Math.asin(-stage.camera.getWorldDirection(new Vector3()).y) * 180 / Math.PI;
    try {
      expect(draw(19).riftElement).toBeUndefined();
      const view = draw(67);
      expect(view.riftElement).toBe('ocean');
      expect(view.activeUlts).toEqual(['B1']);
      const call = view.ultCallouts[0]!, projected = view.projectViewport(p, .63);
      expect(call).toMatchObject({ seat: 'B1', age: 2, skillName: champions.B1.kit.R.name, visible: true });
      expect(call.x).toBeCloseTo((1 + projected.ndcX) * 600);
      expect(call.y).toBeCloseTo((1 - projected.ndcY) * 400);
      expect(call.y).toBeLessThan(view.heads.B1.y);
      expect(view.cameraMode).toBe('auto'); expect(view.impacts).toEqual([]);
      expect(view.viewportCombatHeat).toBeGreaterThan(0);
      pose.mockClear();
      const first = draw(80);
      expect(first.reportReady).toBe(false);
      expect(first.transitions).toContainEqual(expect.objectContaining({ kind: 'nexus_shatter', tick: 80 }));
      expect(pose.mock.calls.filter(call => call[1] === 'victory')).toHaveLength(1);
      const winner = pose.mock.contexts[pose.mock.calls.findIndex(call => call[1] === 'victory')]!;
      if (!(winner instanceof FamilyRig)) throw new Error('Missing winning hero rig');
      expect(winner.root.position.x).toBeCloseTo(world(demo.header.winner === 'blue' ? p : redHero).x);
      const jumpHeight = winner.body.position.y;
      draw(80); expect(winner.body.position.y).not.toBe(jumpHeight);
      for (let i = 0; i < 150; i++) draw(80);
      const end = draw(80);
      expect(end.reportReady).toBe(true);
      expect(end.cameraDist).toBeLessThan(first.cameraDist);
      expect(pitch()).toBeCloseTo(38, 3);
      expect(Math.abs(stage.camera.position.x - world(p).x)).toBeGreaterThan(.4);
      draw(80, 'follow'); expect(pitch()).toBeCloseTo(49, 3);
      stage.resetPresentation(); expect(draw(40).ultCallouts).toEqual([]);
      expect(pitch()).toBeCloseTo(49, 3);
    } finally { pose.mockRestore(); stage.dispose(); }
  });

  it('checks in on early jungler clear routes during peaceful laning, yields instantly to lane trades, and checkpoints jungleSeen', () => {
    const offset = (p: Vec2, x: number, y = 0) => ({ x: p.x + x, y: p.y + y });
    const fighting = (p: Vec2, hp = 1000) => state(p, { hp, pose: 'attack' });
    const campPos = map.camps.find(c => c.id === 'blue-blue_buff')!.position;
    const lanePos = map.lanes.mid.waypoints[6]!;
    const idx = indexOf([
      hero('B3'),
      hero('R3'),
      hero('B2'),
      { kind: 'monster', id: 'blue-blue_buff', campId: 'blue-blue_buff', monsterKind: 'blue_buff' },
    ]);
    const cues = new CombatCues(idx);
    const d = new PredictiveDirectorCamera();
    const peaceful = [
      state(offset(lanePos, -250)),
      state(offset(lanePos, 250)),
      fighting(campPos),
      state(campPos, { hp: 800 }),
    ];
    let enteredJungle = -1;
    let returnedToLane = -1;
    for (let t = 700; t <= 1050; t += 2) {
      const shot = d.shot(idx, t, lanePos, peaceful, cues);
      const onJungle = Math.hypot(shot.position.x - campPos.x, shot.position.y - campPos.y) < 500;
      if (enteredJungle < 0 && onJungle) enteredJungle = t;
      else if (enteredJungle >= 0 && returnedToLane < 0 && !onJungle) returnedToLane = t;
    }
    expect(enteredJungle).toBeGreaterThanOrEqual(810);
    expect(enteredJungle).toBeLessThanOrEqual(920);
    // Short check-in (~4.75s) returns cleanly to lane rather than camping jungle forever.
    expect(returnedToLane - enteredJungle).toBeGreaterThanOrEqual(80);
    expect(returnedToLane - enteredJungle).toBeLessThanOrEqual(130);

    // Checkpoint/restore preserves jungleSeen cooldown cleanly.
    const snap = d.checkpoint(idx);
    expect(snap.jungleSeen.B2).toBeGreaterThanOrEqual(returnedToLane);
    const restored = new PredictiveDirectorCamera();
    restored.restore(idx, cues, snap);
    expect(restored.checkpoint(idx).jungleSeen).toEqual(snap.jungleSeen);

    // A sudden lane trade interrupts an active jungle check-in immediately.
    const d2 = new PredictiveDirectorCamera();
    let jgTick = -1;
    for (let t = 700; t <= 940; t += 2) {
      const shot = d2.shot(idx, t, lanePos, peaceful, cues);
      if (Math.hypot(shot.position.x - campPos.x, shot.position.y - campPos.y) < 500) {
        jgTick = t;
        break;
      }
    }
    expect(jgTick).toBeGreaterThan(0);
    const laneTrade = [
      fighting(offset(lanePos, -200)),
      fighting(offset(lanePos, 200)),
      fighting(campPos),
      state(campPos, { hp: 800 }),
    ];
    const interrupt = d2.shot(idx, jgTick + 2, lanePos, laneTrade, cues);
    expect(Math.hypot(interrupt.position.x - lanePos.x, interrupt.position.y - lanePos.y)).toBeLessThan(400);
  });
});
