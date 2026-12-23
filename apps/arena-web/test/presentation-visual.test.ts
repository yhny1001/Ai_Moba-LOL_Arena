import { describe, expect, it } from 'vitest';
import { AdditiveBlending, InstancedMesh, Matrix4, MeshBasicMaterial, NormalBlending, PerspectiveCamera } from 'three';
import { encodeReplayChunk, RIFT_MAP_SPEC as map, SEAT_IDS } from '@arena/protocol';
import type { ReplayEvent, ReplayFrameState, SummonerSpell } from '@arena/protocol';
import { createFamilyRig } from '@arena/voxkit';
import { bySeat, CATALOG } from '../src/data/catalog.js';
import { createDemoReplay, type Entity } from '../src/data/demo-replay.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { heroVitals, StageSpacingSolver, viewportCombatHeat, viewportProjector, worldObjectiveKind } from '../src/stage/battlefield.js';
import { CombatCues, isBurst, resolveSummoner } from '../src/stage/combatCues.js';
import { TacticalCommsFx } from '../src/stage/effects.js';
import { BroadcastClock, cameraImpact, frameEngagement } from '../src/stage/timeline.js';
import { ScreenLabelSolver } from '../src/hud/BroadcastHud.js';

const replay = createDemoReplay();
const center = map.center, champions = bySeat(() => CATALOG[0]!);
const state = (extra: Partial<ReplayFrameState> = {}): ReplayFrameState =>
  ({ ...center, hp: 1000, shield: 0, mana: 100, headingDeg: 0, pose: 'idle', ...extra });
const heroes: Entity[] = [{ id: 'B1', kind: 'hero', seatId: 'B1' }, { id: 'R1', kind: 'hero', seatId: 'R1' }];
const minion: Entity = { id: 'wave', kind: 'minion', side: 'red', lane: 'mid', minionKind: 'melee' };

describe('battlefield composition', () => {
  it('shows 30% of hero separation, keeps minion spacing and resets damped offsets on seek', () => {
    const solver = new StageSpacingSolver(), pair = [heroes[0]!, minion];
    const raw = [state(), state({ x: center.x + 90 })];
    const split = solver.stagePositions(raw, pair, 0, .016);
    expect(split[0]!.x).toBeCloseTo(center.x - 2.61);
    expect(split[1]!.x).toBeCloseTo(center.x + 90 + 49.3);
    const apart = [raw[0]!, state({ x: center.x + 850 })];
    const damped = solver.stagePositions(apart, pair, 1, 1 / 60);
    expect(damped[0]!.x).toBeGreaterThan(split[0]!.x);
    expect(damped[0]!.x).toBeLessThan(center.x);
    expect(solver.stagePositions(apart, pair, 12, .016)).toEqual(apart);
    const equal = solver.stagePositions(raw, heroes, 0, 0);
    expect(equal[1]!.x - equal[0]!.x).toBeCloseTo(121.8);
    expect(center.x - equal[0]!.x).toBeCloseTo(equal[1]!.x - raw[1]!.x);
    expect(raw[0]).toEqual(state());
  });
  it('keeps the duel radius when a third hero joins, including along the camera depth axis', () => {
    const actors: Entity[] = [...heroes, { kind: 'hero', seatId: 'B2', id: 'B2' }];
    const input = [state(), state({ x: center.x + 210 }), state({ y: center.y + 210 })];
    expect(new StageSpacingSolver().stagePositions(input, actors, 0, 0)).toEqual(input);
  });
  it('limits visible crowd offsets to 63.6 without moving replay positions', () => {
    const actors = SEAT_IDS.slice(0, 5).map(seatId => ({ kind: 'hero' as const, seatId, id: seatId }));
    const input = actors.map(() => state());
    const output = new StageSpacingSolver().stagePositions(input, actors, 0, 0);
    for (const [i, a] of output.entries()) {
      expect(Math.hypot(a!.x - center.x, a!.y - center.y)).toBeLessThanOrEqual(63.601);
      for (const b of output.slice(i + 1)) expect(Math.hypot(a!.x - b!.x, a!.y - b!.y)).toBeGreaterThan(0);
    }
    expect(input).toEqual(actors.map(() => state()));
  });
  it('restores the same weak hero spacing on the checkpoint frame and the next frame', () => {
    const entities = [heroes[0]!, minion];
    const chunks = [encodeReplayChunk(0, [[{ kind: 'spawn', entity: 0, state: state() },
      { kind: 'spawn', entity: 1, state: state({ x: center.x + 90 }) }], []])];
    const index = new ReplayIndex({ ...replay, entities, events: [], frames: { ...replay.frames, chunks } });
    const live = new StageSpacingSolver(), restored = new StageSpacingSolver();
    const initial = live.stagePositions(index.frame(0), entities, 0, 0);
    restored.restore(live.checkpoint(), index);
    expect(restored.stagePositions(index.frame(0), entities, 0, 0)).toEqual(initial);
    expect(restored.stagePositions(index.frame(1), entities, 1, 1 / 60))
      .toEqual(live.stagePositions(index.frame(1), entities, 1, 1 / 60));
  });
  it('also balances coincident minions and gives supers their wider footprint', () => {
    const pair: Entity[] = [minion, { ...minion, id: 'super', minionKind: 'super' }];
    const [a, b] = new StageSpacingSolver().stagePositions([state(), state()], pair, 4, 0);
    expect(Math.hypot(a!.x - b!.x, a!.y - b!.y)).toBeCloseTo(120);
    expect((a!.x + b!.x) / 2).toBeCloseTo(center.x);
  });
  it('frames the measured spread continuously and keeps an idle friendly wave out of the shot', () => {
    const team = SEAT_IDS.map((id,i) => ({ id, active: true,
      x: center.x + (i % 5 - 2) * 1210, y: center.y + (i < 5 ? -1220 : 1220) }));
    const duel = [{ ...center, id: 'B1' as const, active: true }, { ...center, x: center.x + 720, id: 'R1' as const, active: true }];
    const small = frameEngagement(center, duel, 16/9), wide = frameEngagement(center, team, 16/9);
    expect(small.distance).toBeCloseTo(6.8);
    expect(wide.distance).toBeGreaterThan(12.5);
    expect(wide.distance).toBeLessThanOrEqual(15.5);
    const portrait = frameEngagement(center, team, 9 / 16);
    expect(portrait.distance).toBe(15.5);
    expect(portrait.lensZoom).toBeLessThan(1);
    const closer = team.map(h => ({ ...h, x: (h.x + center.x) / 2 }));
    expect(frameEngagement(center, closer, 16/9).distance).toBeLessThan(wide.distance);
    expect(frameEngagement(center, [...duel, { ...team[0]!, x: center.x - 2900, active: false }], 16/9)).toEqual(small);
  });
  it('packs ten coincident labels, an objective and numbers with stable identities while they cross and rewind', () => {
    const labels = SEAT_IDS.map(id => ({ id, x: 250, y: 170, width: 72, height: 37, hero: true }));
    const solver = new ScreenLabelSolver();
    const draw = (tick: number, move = 0) => solver.layout([...labels.map((a,i) => ({ ...a, x: a.x + (i % 2 ? move : -move) })),
      { id: 'bar', x: 250, y: 180, width: 74, height: 23 }, { id: 'hit', x: 250, y: 152, width: 62, height: 23 }], 500, 340, tick, .016);
    const initial = draw(0);
    for (const boxes of [initial, draw(1, 12), draw(2, -12), draw(18, 210)]) {
      expect(boxes).toHaveLength(12);
      for (const [i,a] of boxes.entries()) {
        expect(a.x - a.width/2).toBeGreaterThanOrEqual(0);
        for (const b of boxes.slice(i + 1)) expect(Math.abs(a.x - b.x) >= (a.width + b.width)/2 ||
          a.y <= b.y - b.height || a.y - a.height >= b.y).toBe(true);
      }
    }
    expect(initial.filter(a => a.compact)).toHaveLength(10);
    expect(draw(0)).toEqual(initial);
  });
});

describe('authoritative combat readouts', () => {
  const epic: Entity = { kind: 'monster', id: 'dragon', campId: 'dragon', monsterKind: 'elemental_dragon' };
  const cast = { kind: 'cast' as const, seatId: 'B1' as const, position: center, tick: 2, slot: 'SUMMONER_1' as const, targetId: 'dragon' };
  const chunks = [
    encodeReplayChunk(0, [[{ kind: 'spawn', entity: 0, state: state() }, { kind: 'spawn', entity: 1, state: state({ shield: 100 }) },
      { kind: 'spawn', entity: 2, state: state({ hp: 800 }) }], [{ kind: 'update', entity: 2, state: { hp: 510 } }]]),
    encodeReplayChunk(2, [[{ kind: 'spawn', entity: 0, state: state() }, { kind: 'spawn', entity: 1, state: state({ hp: 850 }) }],
      [{ kind: 'update', entity: 1, state: { hp: 842 } }], [{ kind: 'update', entity: 1, state: { hp: 932 } }],
      [{ kind: 'update', entity: 1, state: { shield: 170 } }], [{ kind: 'update', entity: 1, state: { hp: 0, shield: 0, pose: 'dead' } }],
      [{ kind: 'update', entity: 1, state: { hp: 1000, pose: 'idle' } }]]),
  ];
  const kill: ReplayEvent = { kind: 'kill', killer: 'B1', victim: 'R1', tick: 6, position: center, assists: [], streak: 2, bountyGold: 350 };
  const events: ReplayEvent[] = [{ ...kill, tick: 0, victim: 'R2', bountyGold: 0 }, cast, kill];
  const header = { ...replay.header, draft: { ...replay.header.draft, assignments: { ...replay.header.draft.assignments,
    B1: { ...replay.header.draft.assignments.B1, summonerSpells: ['smite', 'flash'] as const } } } };
  const index = new ReplayIndex({ ...replay, header, entities: [...heroes, epic], events, frames: { ...replay.frames, chunks } });
  it('recovers loss, heal, disappearing smite and credited kill gold without chip, shield gains or respawn heals', () => {
    const cues = new CombatCues(index, bySeat(() => 1000)), { impacts, spells } = cues.sample(5);
    expect(impacts.map(h => [h.tick, h.damage, h.heal])).toEqual([[2,250,0],[2,510,0],[3,8,0],[4,0,90]]);
    expect(spells).toMatchObject([{ spell: 'smite', destination: { hp: 510 }, target: 2 }]);
    expect(cues.numbers(5, impacts).map(n => [n.kind,n.amount,n.major])).toEqual([
      ['damage',250,true],['smite',510,true],['heal',90,false],['gold',450,false]]);
    expect(cues.numbers(7, cues.recent(7)).at(-1)).toMatchObject({ kind: 'gold', amount: 650 });
    expect(cues.recent(7).some(h => h.tick === 7)).toBe(false);
    expect(cues.recent(1)).toEqual([]);
    expect(cues.sample(5).impacts).toEqual(impacts);
    expect(isBurst(179, 3000)).toBe(false);
    expect(isBurst(180, 3000)).toBe(true);
    expect(isBurst(80, 1000)).toBe(true);
  });
  it('replays the nine-tick damage trail and shows absorption even at full HP', () => {
    const cues = new CombatCues(index, bySeat(() => 1000)), hits = cues.recent(2).filter(h => h.seat === 'R1');
    expect(heroVitals(850, 0, 1000, hits, 2)).toMatchObject({ hp: .85, lag: 1 });
    expect(heroVitals(850, 0, 1000, hits, 6).lag).toBeGreaterThan(.85);
    expect(heroVitals(850, 0, 1000, hits, 11).lag).toBe(.85);
    const v = heroVitals(1000, 200, 1000, [], 0);
    expect(v.hp + v.shield).toBeCloseTo(1);
    expect(v.shield).toBeGreaterThan(0);
    expect(cues.objectiveMaxHp(2,1,510)).toBe(800);
  });
  it('labels only the four epic types and turrets', () => {
    expect(worldObjectiveKind(minion)).toBeUndefined();
    expect(worldObjectiveKind({ ...epic, monsterKind: 'scuttle' })).toBeUndefined();
    for (const monsterKind of ['elemental_dragon','elder_dragon','herald','baron'] as const)
      expect(worldObjectiveKind({ ...epic, monsterKind })).toBe(monsterKind);
    expect(worldObjectiveKind({ kind: 'structure', id: 'blue-mid-outer' })).toBe('turret');
    expect(worldObjectiveKind({ kind: 'structure', id: 'red-nexus' })).toBeUndefined();
  });
  it('uses each dragon spawn’s full HP when seeking across wounds, chunk boundaries and respawns', () => {
    const spawn = (hp: number) => ({ kind: 'spawn' as const, entity: 0, state: state({ hp }) });
    const change = (hp: number) => ({ kind: 'update' as const, entity: 0, state: { hp } });
    const chunks = [encodeReplayChunk(0, [[spawn(800)], [change(430)], [{ kind: 'remove', entity: 0 }],
      [spawn(1400)], [change(770)]]), encodeReplayChunk(5, [[spawn(650)], [change(520)]])];
    const cues = new CombatCues(new ReplayIndex({ ...replay, entities: [epic], events: [], frames: { ...replay.frames, chunks } }));
    expect(cues.objectiveMaxHp(0, 6, 520)).toBe(1400);
    expect(cues.objectiveMaxHp(0, 1, 430)).toBe(800);
    expect(cues.objectiveMaxHp(0, 4, 770)).toBe(1400);
    expect(cues.objectiveMaxHp(0, 5, 650)).toBe(1400);
  });
  it('uses both flash snapshots and the lowest-health eligible heal recipient', () => {
    const old = state({x: 7400}), landing = state({x: 7800});
    const hosts = new ReplayIndex({...replay, entities: [...heroes,{id:'B2',kind:'hero',seatId:'B2'},{id:'B3',kind:'hero',seatId:'B3'}], events:[]});
    const before = [old, state(), state({hp:360}), state({hp:120})];
    expect(resolveSummoner(hosts,{...cast,targetId:undefined,position:landing},'flash',before,[landing]))
      .toMatchObject({origin:old,destination:landing});
    expect(resolveSummoner(hosts,{...cast,targetId:undefined},'heal',before,before).target).toBe(3);
  });
  it('keeps spatial audio bound to the given camera frame and rejects off-screen heat', () => {
    const camera = new PerspectiveCamera(30,16/9,.1,100);
    camera.position.set(0,8,6); camera.lookAt(0,0,0); camera.updateMatrixWorld();
    const matrix = new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    const project = viewportProjector(matrix), p = project(center);
    matrix.identity();
    expect(project(center)).toEqual(p);
    expect(p.inFront && p.inView).toBe(true);
    expect(project({x:16000,y:0}).inView).toBe(false);
    const cues = new CombatCues(index);
    expect(viewportCombatHeat(index,6,cues.recent(6),project)).toBeGreaterThan(.5);
    expect(viewportCombatHeat(index,6,cues.recent(6),() => ({...p,inView:false}))).toBe(0);
    // A direct seek reconstructs both kills and the summoner cast in the previous three seconds.
    expect(viewportCombatHeat(index, 34, [], project)).toBeCloseTo(.75*(1 - 34/60) + .20*(1 - 32/60) + .75*(1 - 28/60));
    expect(viewportCombatHeat(index, 66, [], project)).toBe(0);
  });
});

describe('spell silhouettes and choreography', () => {
  const fx = new TacticalCommsFx();
  it('gives each summoner a distinct silhouette, keeps glow off the rims and clears pools on rewind', () => {
    const signatures = new Set<string>();
    for (const spell of ['flash','smite','ignite','heal','barrier','exhaust','cleanse'] satisfies SummonerSpell[]) {
      const index = new ReplayIndex({...replay,entities:[],events:[]});
      fx.update(index,4,[],champions,[],[],undefined,[{tick:0,spell,caster:'B1',origin:center,destination:{...center,x:center.x+425}}]);
      const active = fx.root.children.filter((m): m is InstancedMesh => m instanceof InstancedMesh && m.count > 0);
      signatures.add(active.map(m => m.name + m.count).join(','));
      const rim = active.find(m => m.name.startsWith('rim'))!, core = active.find(m => m.layers.isEnabled(1))!;
      expect((rim.material as MeshBasicMaterial).blending).toBe(NormalBlending);
      expect((core.material as MeshBasicMaterial).blending).toBe(AdditiveBlending);
      fx.update(index,0,[],champions,[],[]);
      expect(fx.hasGlow).toBe(false);
    }
    expect(signatures.size).toBe(7);
    fx.dispose();
  });
  it('marks ultimates with a sigil instead of extra arcs, and spins stars only while stunned', () => {
    const fx = new TacticalCommsFx(), matrix = new Matrix4();
    const champ = CATALOG[0]!;
    const seats = bySeat(() => ({ ...champ, kit: { ...champ.kit, R: { ...champ.kit.R, primitives: champ.kit.Q.primitives } } }));
    const mesh = (name: string) => fx.root.getObjectByName(name) as InstancedMesh;
    const scene = (slot: 'AA' | 'Q' | 'R') => new ReplayIndex({...replay,entities:heroes,
      events:[{kind:'cast',slot,seatId:'B1',tick:0,position:center,targetId:'R1'}]});
    const states = [state(),state({x:center.x + 480})];
    try {
      fx.update(scene('AA'),2,states,seats,[],[]);
      const stroke = fx.root.children.find(m => m.name.startsWith('aa') && (m as InstancedMesh).count)! as InstancedMesh;
      expect((stroke.material as MeshBasicMaterial).opacity).toBeCloseTo(.6);
      expect(mesh('rimRing').count).toBe(0);
      fx.update(scene('Q'),2,states,seats,[],[]);
      const ordinaryArcs = mesh('arc').count;
      fx.update(scene('R'),2,states,seats,[],[]);
      expect(mesh('arc').count).toBe(ordinaryArcs);
      expect(mesh('sigil').count).toBe(1);
      mesh('sigil').getMatrixAt(0, matrix);
      expect(Math.hypot(matrix.elements[0], matrix.elements[1], matrix.elements[2])).toBeCloseTo(.48);
      const idle = new ReplayIndex({...replay,entities:heroes,events:[]});
      fx.update(idle,3,[state({pose:'stunned'}),states[1]],seats,[],[]);
      expect(mesh('star').count).toBe(3);
      mesh('star').getMatrixAt(0,matrix);
      const x = matrix.elements[12];
      fx.update(idle,4,[state({pose:'stunned'}),states[1]],seats,[],[]);
      mesh('star').getMatrixAt(0,matrix);
      expect(matrix.elements[12]).not.toBe(x);
      fx.update(idle,1,states,seats,[],[]);
      expect(mesh('star').count).toBe(0);
    } finally { fx.dispose(); }
  });
  it('exposes freeze and a smooth release, resets on seek and shakes only for a nearby major event', () => {
    const clock = new BroadcastClock(100,[{kind:'ace',tick:10,startTick:5,endTick:20,position:center,focusSeats:[]}],9);
    clock.advance(50); expect(clock.hitstopActive).toBe(true);
    clock.advance(70); expect(clock.cinematicStrength).toBe(1);
    clock.advance(50); expect(clock.hitstopActive).toBe(false);
    clock.advance(150); expect(clock.slowMoProgress).toBeCloseTo(150/520);
    expect(clock.cinematicStrength).toBeLessThan(1);
    clock.seek(6); expect(clock.cinematicStrength).toBe(0);
    const base = {kind:'cast' as const,tick:2,seatId:'B1' as const,position:center};
    const index = new ReplayIndex({...replay,events:[{...base,slot:'AA'},{...base,tick:3,slot:'R'}]});
    expect(cameraImpact(index,2,center).strength).toBe(0);
    expect(cameraImpact(index,3,center).strength).toBeGreaterThan(0);
    expect(cameraImpact(index,3,{x:0,y:0}).strength).toBe(0);
  });
  it('poses recoil, a slumped stun and the seven-tick collapse reversibly without shrinking the team ring', () => {
    const rig = createFamilyRig('gpt');
    try {
      rig.update(0,'idle',{hit:1});
      expect(rig.body.scale.y).toBeLessThan(1);
      rig.update(.25,'stunned');
      expect(rig.head.rotation.x).toBeGreaterThan(rig.restTransforms.head.rotation.x);
      rig.update(.35,'dead',{collapse:1});
      expect(rig.body.rotation.x).toBeLessThan(-1);
      expect(rig.baseRing.scale.y).toBe(1);
      rig.update(0,'idle');
      expect(rig.body.scale.y).toBe(1);
      expect(rig.body.rotation.x).toBe(rig.restTransforms.body.rotation.x);
    } finally { rig.dispose(); }
  });
});
