// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { InstancedMesh, Matrix4, Scene, type Vector2, WebGLRenderer } from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {
  encodeReplayChunk, RANGED_ATTACK_MIN_RANGE, REPLAY_FRAME_ENCODING_V2, RIFT_MAP_SPEC,
  type MatchReplayPackage, type ReplayEvent, type ReplayFrameChange, type ReplayFrameState, type SeatId,
} from '@arena/protocol';
import { ArenaApp } from '../src/ArenaApp.js';
import { bySeat, CATALOG } from '../src/data/catalog.js';
import { createDemoReplay } from '../src/data/demo-replay.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { ArenaAudio, BroadcastAudioTrack } from '../src/stage/audio.js';
import { CombatCues } from '../src/stage/combatCues.js';
import { matchPhaseAt, StageAudioBridge } from '../src/stage/stageAudioBridge.js';
import { Battlefield } from '../src/stage/battlefield.js';
import { TacticalCommsFx } from '../src/stage/effects.js';
import { BroadcastClock, replayCinematics } from '../src/stage/timeline.js';
import { MockContext } from './webAudioMock.js';

const hasExtension = vi.hoisted(() => vi.fn(() => false));
vi.mock('three', async original => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {};
    extensions = { has: hasExtension };
    capabilities = { maxSamples: 4 };
    private pixelRatio = 1;
    setPixelRatio(value: number) { this.pixelRatio = value; }
    getPixelRatio() { return this.pixelRatio; }
    getSize(target: Vector2) { return target.set(1, 1); }
    setSize() {} render() {} dispose() {} forceContextLoss() {}
  },
}));

const demo = createDemoReplay(), position = RIFT_MAP_SPEC.center;
const champions = bySeat(id => {
  const champion = CATALOG[0]!;
  return { ...champion, baseStats: { ...champion.baseStats, health: 1000,
    attackRange: RANGED_ATTACK_MIN_RANGE - Number(id === 'B1') } };
});
const cast = (tick: number, slot: Extract<ReplayEvent, { kind: 'cast' }>['slot'], seatId: SeatId = 'B1'): ReplayEvent =>
  ({ kind: 'cast', tick, seatId, slot, position, targetId: seatId === 'B1' ? 'R1' : 'B1' });
const view = (ndcX = 0, inFront = true) => ({
  cameraMode: 'auto' as const, cameraDist: 17.5, viewportCombatHeat: inFront && Math.abs(ndcX) <= 1 ? .65 : 0,
  projectViewport: vi.fn(() => ({ ndcX, ndcY: 0, inFront, inView: inFront && Math.abs(ndcX) <= 1 })),
  impacts: [], transitions: [],
});
const state = (overrides: Partial<ReplayFrameState> = {}): ReplayFrameState =>
  ({ ...position, hp: 1000, mana: 100, shield: 0, headingDeg: 0, pose: 'idle', ...overrides });
let sound: ArenaAudio;
beforeEach(() => {
  vi.stubGlobal('AudioContext', MockContext);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })));
  sound = new ArenaAudio();
});
afterEach(() => {
  sound.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function setup(events: ReplayEvent[], overrides: Partial<MatchReplayPackage> = {}) {
  const index = new ReplayIndex({ ...demo, highlights: [], events, ...overrides });
  const track = new BroadcastAudioTrack(index);
  const clock = new BroadcastClock(index.replay.header.durationTicks, replayCinematics(index).marks);
  sound.toggle();
  await Promise.resolve();
  return { index, track, clock, bridge: new StageAudioBridge(index, champions, sound, track), ctx: MockContext.latest };
}

it.each([
  ['supersampled export', true, 3, 2, 1], ['720p export', true, 1, 1, .5], ['live playback', false, 2, 1.25, .5],
] as const)('sizes the scene buffers and glow input for %s', (_, exportMode, deviceRatio, renderRatio, glowScale) => {
  vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(deviceRatio);
  hasExtension.mockReturnValueOnce(true);
  const composerSize = vi.spyOn(EffectComposer.prototype, 'setSize');
  const bloomSize = vi.spyOn(UnrealBloomPass.prototype, 'setSize');
  const canvas = document.createElement('canvas');
  Object.defineProperties(canvas, { clientWidth: { value: 1280 }, clientHeight: { value: 720 } });
  const stage = new Battlefield(canvas, new ReplayIndex(demo), champions, () => {}, exportMode);
  try {
    const size = { width: 1280 * renderRatio, height: 720 * renderRatio };
    expect(composerSize.mock.contexts.at(-1)).toMatchObject({ readBuffer: size, writeBuffer: size });
    expect(bloomSize).toHaveBeenLastCalledWith(size.width * glowScale, size.height * glowScale);
  } finally { stage.dispose(); }
});

it('draws contact shadows and minion bars in the lane shot and resets wheel zoom on a canvas double click', () => {
  const entities: MatchReplayPackage['entities'] = [
    { id: 'B1', kind: 'hero', seatId: 'B1' },
    { id: 'mid-melee', kind: 'minion', side: 'red', minionKind: 'melee', lane: 'mid' },
    { id: 'camp', kind: 'monster', monsterKind: 'gromp', campId: 'camp' },
    { id: 'distant-melee', kind: 'minion', side: 'blue', minionKind: 'melee', lane: 'top' },
  ];
  const frames: ReplayFrameChange[][] = Array.from({ length: 37 }, () => []);
  frames[0] = [state(), state({ x: position.x + 300 }), state({ y: position.y + 450 }),
    state(RIFT_MAP_SPEC.bases.blue.fountain.center)].map((state, entity) => ({ kind: 'spawn', entity, state }));
  frames[36] = [{ kind: 'remove', entity: 1 }];
  const index = new ReplayIndex({ ...demo, entities, events: [], highlights: [],
    frames: { ...demo.frames, chunks: [encodeReplayChunk(0, frames)] } });
  const canvas = document.createElement('canvas');
  Object.defineProperties(canvas, { clientWidth: { value: 1280 }, clientHeight: { value: 720 } });
  const render = vi.spyOn(WebGLRenderer.prototype, 'render');
  const stage = new Battlefield(canvas, index, champions, () => {});
  const draw = (t: number) => stage.draw(t, 1 / 60, 'free', 'B1', index.frame(t));
  try {
    stage.focusLane('mid', 0);
    expect(draw(0).cameraDist).toBeCloseTo(5.8);
    const scene = render.mock.lastCall![0] as Scene;
    const shadows = scene.getObjectByName('contact-shadows') as InstancedMesh;
    const bars = scene.getObjectByName('minion-health-bars') as InstancedMesh;
    expect(shadows.count).toBe(3);
    expect(bars.count).toBe(1);

    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 2000, cancelable: true }));
    expect(draw(12).cameraDist).toBeGreaterThan(14);
    expect(bars.count).toBe(0);
    canvas.dispatchEvent(new MouseEvent('dblclick'));
    expect(draw(24).cameraDist).toBeCloseTo(5.8);
    expect(bars.count).toBe(1);

    draw(36);
    expect(shadows.count).toBe(2);
    expect(bars.count).toBe(0);
  } finally { stage.dispose(); }
});

it('binds one sky per rift, swaps it at the event in both directions and releases the last sky on teardown', () => {
  const index = new ReplayIndex({ ...demo, entities: [], highlights: [], frames: { ...demo.frames, chunks: [] },
    events: [{ kind: 'epic_objective', tick: 20, monster: 'elemental_dragon', slayer: 'B1', creditedSide: 'blue',
      position, stolen: false, riftElement: 'ocean' }] });
  const canvas = document.createElement('canvas');
  const render = vi.spyOn(WebGLRenderer.prototype, 'render');
  const stage = new Battlefield(canvas, index, champions, () => {});
  const draw = (t: number) => stage.draw(t, 1 / 60, 'auto', 'B1', []);
  const releases = [vi.fn(), vi.fn(), vi.fn()] as const;
  draw(19);
  const scene = render.mock.lastCall![0] as Scene;
  try {
    const neutral = scene.environment!;
    expect(neutral.name).toBe('rift-sky-neutral');
    neutral.addEventListener('dispose', releases[0]);
    draw(19.99);
    expect(scene.environment).toBe(neutral);
    draw(20);
    const ocean = scene.environment!;
    expect(ocean.name).toBe('rift-sky-ocean');
    expect(releases[0]).toHaveBeenCalledOnce();
    ocean.addEventListener('dispose', releases[1]);
    draw(80);
    expect(scene.environment).toBe(ocean);
    draw(19);
    expect(releases[1]).toHaveBeenCalledOnce();
    expect(scene.environment!.name).toBe('rift-sky-neutral');
    expect(scene.environment).not.toBe(neutral);
    scene.environment!.addEventListener('dispose', releases[2]);
  } finally { stage.dispose(); }
  expect(scene.environment).toBeNull();
  for (const dispose of releases) expect(dispose).toHaveBeenCalledOnce();
});

it.each([['elemental_dragon', 'dragonBreath', 'scorch'], ['baron', 'voidSpit', 'corruptionPool'],
  ['elder_dragon', 'dragonBreath', 'cone'], ['herald', 'slamArc', 'slamArc']] as const)(
  'pulses an idle %s at the nearest hero on a nearby cast or health loss, including direct seeks', (monsterKind, shot, ground) => {
    const frames: ReplayFrameChange[][] = Array.from({ length: 60 }, () => []);
    frames[0] = [state(), state({ x: position.x + 700 }), state({ y: position.y + 200 })]
      .map((state, entity) => ({ kind: 'spawn', state, entity }));
    frames[44] = [{ kind: 'update', entity: 0, state: { hp: 680 } }];
    const index = new ReplayIndex({ ...demo, entities: [{ kind: 'monster', id: 'epic', campId: 'pit', monsterKind },
      { kind: 'hero', seatId: 'B1', id: 'B1' }, { kind: 'hero', seatId: 'R1', id: 'R1' }],
      events: [cast(9, 'AA')], frames: { ...demo.frames, chunks: [encodeReplayChunk(0, frames)] } });
    const fx = new TacticalCommsFx(), mesh = fx.root.getObjectByName(shot) as InstancedMesh;
    const draw = (t: number) => fx.update(index, t, index.frame(t), champions, [], []);
    try {
      expect(draw(44).get(0)).toBe(2);
      expect((fx.root.getObjectByName(ground) as InstancedMesh).count).toBeGreaterThan(0);
      const original = new Matrix4();
      mesh.getMatrixAt(0, original);
      for (const quiet of [8, 32]) {
        expect(draw(quiet).has(0)).toBe(false);
        expect(mesh.count).toBe(0);
      }
      expect(draw(51).get(0)).toBe(2);
      expect(mesh.count).toBe(0);
      expect(draw(11).get(0)).toBe(2);
      expect(draw(44).get(0)).toBe(2);
      const again = new Matrix4();
      mesh.getMatrixAt(0, again);
      expect(again).toEqual(original);
    } finally { fx.dispose(); }
  });

it.each([['behind the camera', 0, false], ['beyond the right edge', 1.36, true]] as const)(
  'allocates zero nodes for a cast and hit %s, then applies the visible frame’s pan and gain', async (_, x, front) => {
    const { clock, bridge, ctx } = await setup([cast(1, 'R')]);
    const hit = { tick: 1, entity: 1, position, damage: 260, heal: 0, hpBefore: 1000, hpAfter: 740, maxHp: 1000, ultimate: true };
    const count = ctx.nodes.length, heat = vi.spyOn(sound, 'setTeamfightIntensity');
    const draw = (ndcX: number, inFront: boolean) => bridge.advance(.9, 1, { ...view(ndcX, inFront), impacts: [hit] }, clock, false, 1000);
    draw(x, front);
    expect(ctx.nodes).toHaveLength(count);
    expect(heat).toHaveBeenLastCalledWith(0);
    draw(-.5, true);
    const shots = ctx.sources.filter(s => !s.loop);
    expect(shots).toHaveLength(2);
    for (const shot of shots) {
      expect(shot.destination!.gain.value).toBeCloseTo(.86);
      expect(shot.destination!.destination!.pan.value).toBeCloseTo(-.325);
    }
    expect(heat).toHaveBeenLastCalledWith(.65);
  },
);

it('maps both summoner slots, melee and ranged attacks, and all four learned skills exactly once', async () => {
  const pairs = { B1: ['flash','smite'], B2: ['ignite','teleport'], B3: ['barrier','cleanse'], B4: ['exhaust','heal'] } as const;
  const assignments = { ...demo.header.draft.assignments };
  const events: ReplayEvent[] = [];
  for (const seat of ['B1', 'B2', 'B3', 'B4'] as const) {
    assignments[seat] = { ...assignments[seat], summonerSpells: pairs[seat] };
    events.push(cast(events.length + 1, 'SUMMONER_1', seat), cast(events.length + 2, 'SUMMONER_2', seat));
  }
  events.push(cast(9, 'AA'), cast(10, 'AA', 'R1'), cast(11, 'Q'), cast(12, 'W'), cast(13, 'E'), cast(14, 'R'),
    cast(15, 'ITEM_ACTIVE'), cast(16, 'WARD'));
  const { clock, bridge } = await setup(events, { header: { ...demo.header, draft: { ...demo.header.draft, assignments } } });
  const play = vi.spyOn(sound, 'playCombat'), frame = view();
  bridge.advance(0, 12, frame, clock, false, 600);
  bridge.advance(12, 16, frame, clock, false, 800);
  expect(play.mock.calls.map(([cue]) => cue)).toEqual([
    'summoner_flash','summoner_smite','summoner_ignite','summoner_teleport','summoner_barrier','summoner_cleanse','summoner_exhaust',
    'heal_proc','aa_melee','aa_ranged','skill_cast','skill_cast','skill_cast','ult_cast',
  ]);
  expect(frame.projectViewport).toHaveBeenCalledTimes(14);
  play.mockClear();
  for (const [from, to, speed, scrub] of [[0,13,1,false],[1,1,1,false],[16,14,1,false],[0,1,8,false],[0,1,1,true]] as const) {
    clock.speed = speed;
    bridge.advance(from, to, frame, clock, scrub, 900);
  }
  expect(play).not.toHaveBeenCalled();
});

it('sounds decoded impacts, status edges and the nexus shatter even when a render frame crosses several ticks', async () => {
  const entities = [{ kind: 'hero', id: 'B1', seatId: 'B1' }, { kind: 'hero', id: 'R1', seatId: 'R1' },
    { kind: 'structure', id: 'red-nexus' }] as const;
  const spawn = (entity: number, overrides?: Partial<ReplayFrameState>): ReplayFrameChange => ({ kind: 'spawn', entity, state: state(overrides) });
  const update = (entity: number, values: Partial<ReplayFrameState>): ReplayFrameChange => ({ kind: 'update', entity, state: values });
  const chunks = [
    encodeReplayChunk(0, [[spawn(0), spawn(1), spawn(2)], [update(1, { hp: 820 })]]),
    encodeReplayChunk(2, [[spawn(0), spawn(1, { hp: 820, pose: 'stunned', shield: 100 }), spawn(2)],
      [update(1, { hp: 790 })], [update(1, { hp: 530 })], [update(1, { hp: 610, pose: 'idle' })], [update(2, { hp: 0 })]]),
  ];
  const kill: ReplayEvent = { kind: 'kill', tick: 7, victim: 'R2', killer: 'B1', streak: 1, assists: [], position, bountyGold: 150 };
  const { index, clock, bridge } = await setup([cast(1, 'R'), cast(3, 'Q'), cast(4, 'AA'), kill,
    { kind: 'structure_destroyed', structureId: 'red-mid-outer', creditedSide: 'blue', tick: 8, position },
    { kind: 'structure_destroyed', structureId: 'red-mid-crystal', creditedSide: 'blue', tick: 9, position }],
  { entities, frames: { ...demo.frames, chunks } });
  const sample = new CombatCues(index, bySeat(() => 1000)).sample(9);
  const play = vi.spyOn(sound, 'playCombat');
  const render = (a: number, b: number) => bridge.advance(a, b, { ...view(), ...sample }, clock, false, b * 50);
  render(0, 2);
  expect(play.mock.calls.map(([cue]) => cue)).toEqual(['ult_cast','ult_impact','stun_proc','shield_proc']);
  play.mockClear();
  render(2, 9);
  expect(play.mock.calls.map(([cue]) => cue)).toEqual(['skill_cast','aa_melee','kill_drop','gold_coin','turret_fall','skill_hit','crit_impact','heal_proc','nexus_explode']);
  play.mockClear();
  render(9, 9.5);
  expect(play).not.toHaveBeenCalled();
});

it('locks the first turret shot in a volley only, including when the second shot is in a new chunk', async () => {
  const tower = RIFT_MAP_SPEC.structures.find(s => s.id === 'red-mid-outer')!;
  const target = { x: tower.position.x, y: tower.position.y - 300 };
  const opening = (hp: number): ReplayFrameChange[] => [
    { kind: 'spawn', entity: 0, state: state({ ...target, hp }) },
    { kind: 'spawn', entity: 1, state: state(tower.position) },
  ];
  const chunks = [encodeReplayChunk(0, [opening(1000), [{ kind: 'update', entity: 0, state: { hp: 900 } }],
    ...Array.from({ length: 19 }, () => [])]), encodeReplayChunk(21, [opening(800)])];
  const { index, clock, bridge } = await setup([], { entities: [{ kind: 'hero', id: 'B1', seatId: 'B1' },
    { kind: 'structure', id: tower.id }], frames: { ...demo.frames, chunks } });
  const cues = new CombatCues(index, bySeat(() => 1000)), play = vi.spyOn(sound, 'playCombat');
  for (const tick of [1, 21]) {
    const projection = view();
    bridge.advance(tick - 1, tick, { ...projection, ...cues.sample(tick) }, clock, false, tick * 50);
    expect(projection.projectViewport).toHaveBeenLastCalledWith(tower.position);
  }
  expect(play.mock.calls.map(([cue]) => cue)).toEqual(['turret_lock','turret_shot','turret_shot']);
});

it('plays a gold_coin cue on hero minion last-hits while ignoring uncredited minion deaths', async () => {
  const m1 = { x: 5200, y: 5200 }, m2 = { x: 5400, y: 5400 };
  const chunks = [encodeReplayChunk(0, [
    [
      { kind: 'spawn', entity: 0, state: state({ x: 5000, y: 5000, hp: 600 }) },
      { kind: 'spawn', entity: 1, state: state({ ...m1, hp: 40 }) },
      { kind: 'spawn', entity: 2, state: state({ ...m2, hp: 40 }) },
    ],
    [{ kind: 'remove', entity: 1 }],
    [], [], [], [],
    [{ kind: 'remove', entity: 2 }],
  ])];
  const { index, clock, bridge } = await setup(
    [{ kind: 'cast', tick: 1, position: { x: 5000, y: 5000 }, seatId: 'B1', slot: 'AA', targetId: 'red-minion-1' }],
    {
      entities: [
        { kind: 'hero', id: 'B1', seatId: 'B1' },
        { kind: 'minion', id: 'red-minion-1', side: 'red', minionKind: 'melee', lane: 'mid' },
        { kind: 'minion', id: 'red-minion-2', side: 'red', minionKind: 'melee', lane: 'mid' },
      ],
      frames: { ...demo.frames, chunks },
    },
  );
  const sample = new CombatCues(index, bySeat(() => 600)).sample(6);
  const play = vi.spyOn(sound, 'playCombat');
  bridge.advance(0, 6, { ...view(), ...sample }, clock, false, 300);
  expect(play.mock.calls.map(([cue]) => cue)).toEqual(['aa_melee', 'gold_coin']);
});

it('projects the clock’s highlight and triggers one 120 ms sub-bass duck through the whole freeze', async () => {
  const focus = { x: 7620, y: 8100 };
  const { clock, bridge } = await setup([], { highlights: [{ kind: 'steal', tick: 10, startTick: 5, endTick: 20, position: focus, focusSeats: [] }] });
  const duck = vi.spyOn(sound, 'triggerHitstopDuck'), play = vi.spyOn(sound, 'playCombat'), frame = view(.5);
  clock.seek(9);
  for (const ms of [50, 60, 60, 100]) {
    const from = clock.tick;
    bridge.advance(from, clock.advance(ms), frame, clock, false, 1000 + ms);
  }
  expect(frame.projectViewport).toHaveBeenCalledExactlyOnceWith(focus);
  const spatial = { ndcX: .5, ndcY: 0, inFront: true, cameraDist: 17.5, cameraMode: 'auto' };
  expect(duck).toHaveBeenCalledExactlyOnceWith(120, spatial);
  expect(play).toHaveBeenCalledExactlyOnceWith('kill_drop', spatial);
});

it('announces all off-camera lines including a simultaneous penta, ace, shutdown and a stolen Baron', async () => {
  const victims = ['R1','R2','R3','R4','R5'] as const;
  const kills: ReplayEvent[] = victims.map((victim, i) => ({ kind: 'kill', tick: 20 * (i + 1), killer: 'B1', victim,
    assists: [], streak: i + 1, bountyGold: i === 4 ? 150 : 0, position }));
  const epic = { kind: 'epic_objective', slayer: 'B1', creditedSide: 'blue', position, stolen: false } as const;
  const tower = { kind: 'structure_destroyed', creditedSide: 'blue', position } as const;
  const lock = demo.events.find(e => e.kind === 'contract_locked')!;
  const events: ReplayEvent[] = [...kills, { ...epic, tick: 101, monster: 'baron', stolen: true },
    { ...tower, tick: 102, structureId: 'red-top-outer' }, { ...tower, tick: 103, structureId: 'red-top-inner' },
    { ...tower, tick: 104, structureId: 'red-top-crystal' }, { ...epic, tick: 105, monster: 'herald' },
    { ...epic, tick: 106, monster: 'elder_dragon' }, { ...epic, tick: 107, monster: 'elemental_dragon', soulElement: 'cloud', riftElement: 'cloud' },
    { ...lock, tick: 108 }];
  const { bridge, track, clock, ctx } = await setup(events, { header: { ...demo.header, durationTicks: 109 } });
  const detailed = vi.spyOn(track, 'advanceDetailed'), global = vi.spyOn(sound, 'playGlobal'), offscreen = view(2, false);
  for (const to of [20,40,60,80,100,109]) bridge.advance(to === 109 ? 100 : to - 1, to, offscreen, clock, false, to * 50);
  expect(detailed).toHaveBeenCalledTimes(6);
  expect(global.mock.calls.map(([cue]) => cue)).toEqual(['first_blood','double_kill','triple_kill','quadra_kill','ace','penta_kill','shutdown',
    'steal','baron','first_tower','tower','inhibitor','herald','elder','soul','dragon','rift_shift','victory']);
  const voiceBus = ctx.sources.find(s => !s.loop)!.destination!.destination;
  const voices = () => ctx.sources.filter(s => !s.loop && s.destination!.destination === voiceBus);
  // Only the current line and the two highest priority pending lines survive this burst.
  for (let i = 0; i < 3; i++) {
    expect(voices()).toHaveLength(i + 1);
    expect(voices()[i]!.stop).not.toHaveBeenCalled();
    voices()[i]!.onended!();
  }
  expect(voices()).toHaveLength(3);
  const heard = voices().map(s => s.buffer);
  for (const [i, cue] of (['first_blood', 'steal', 'victory'] as const).entries()) {
    sound.playGlobal(cue);
    expect(voices().at(-1)!.buffer).toBe(heard[i]);
    voices().at(-1)!.onended!();
  }
});

it('voices assisted kills and shutdowns, drops each kill once and reserves freezes for paced or major beats', async () => {
  const death = { kind: 'kill', position, streak: 1, assists: ['B2'] } as const;
  const { bridge, clock } = await setup([
    { ...death, tick: 10, killer: 'B1', victim: 'R1' }, { ...death, tick: 120, killer: 'B3', victim: 'R3' },
    { ...death, tick: 130, killer: 'R2', victim: 'B5', assists: ['R3'] },
    { ...death, tick: 150, killer: 'B4', victim: 'R5', bountyGold: 200 },
  ]);
  expect(clock.highlights.map(m => m.tick)).toEqual([10, 120, 150]);
  const drop = vi.spyOn(sound, 'playCombat'), duck = vi.spyOn(sound, 'triggerHitstopDuck'), speech = vi.spyOn(sound, 'playGlobal');
  for (const tick of [120,130,150]) {
    clock.seek(tick - 1);
    bridge.advance(tick - 1, clock.advance(50), view(.5), clock, false, tick * 50);
    const from = clock.tick;
    bridge.advance(from, clock.advance(120), view(.5), clock, false, tick * 50 + 120);
    expect(clock.hitstopActive).toBe(false);
    expect(clock.multiplier).toBe(tick === 130 ? 1 : .35);
  }
  expect(drop.mock.calls.filter(([cue]) => cue === 'kill_drop')).toHaveLength(3);
  expect(duck).toHaveBeenCalledTimes(2);
  expect(speech.mock.calls).toEqual([['champion_slain'],['shutdown']]);
});

it('selects the phase at the exact clock, rift, turret, epic and inhibitor thresholds in either direction', () => {
  const epic = { kind: 'epic_objective', tick: 120, slayer: 'B1', creditedSide: 'blue', position, stolen: false } as const;
  const destroyed = { kind: 'structure_destroyed', tick: 120, creditedSide: 'blue', position } as const;
  const indexFor = (events: ReplayEvent[]) => new ReplayIndex({ ...demo, events });
  const empty = indexFor([]);
  expect([0, 14_399.9, 14_400, 26_399.9, 26_400, 0].map(t => matchPhaseAt(empty, t)))
    .toEqual(['early', 'early', 'mid', 'mid', 'late', 'early']);
  const triggers: [ReplayEvent[], 'mid' | 'late'][] = [
    [[{ ...epic, monster: 'elemental_dragon', riftElement: 'ocean' }], 'mid'],
    [[{ ...destroyed, tick: 48, structureId: 'red-mid-outer' }, { ...destroyed, structureId: 'blue-gate-1' }], 'mid'],
    [[{ ...epic, monster: 'baron' }], 'late'],
    [[{ ...epic, monster: 'elder_dragon' }], 'late'],
    [[{ ...destroyed, structureId: 'red-top-crystal' },
      { kind: 'inhibitor_respawn', tick: 140, position, structureId: 'red-top-crystal' }], 'late'],
  ];
  for (const [events, phase] of triggers) {
    const index = indexFor(events);
    expect([119.99, 120, 150, 119].map(t => matchPhaseAt(index, t))).toEqual(['early', phase, phase, 'early']);
  }
  const other = indexFor([{ ...epic, monster: 'herald' }, { ...epic, monster: 'elemental_dragon' },
    { ...destroyed, structureId: 'red-nexus' }, { kind: 'inhibitor_respawn', tick: 120, position, structureId: 'red-mid-crystal' }]);
  expect(matchPhaseAt(other, 120)).toBe('early');
});

it('crossfades 03:00 → 16:00 → 26:00 → 03:00 during a paused scrub without restarting any loop', async () => {
  const { bridge, clock, ctx } = await setup([], { header: { ...demo.header, durationTicks: 36_000 } });
  const phase = vi.spyOn(sound, 'setMatchPhase');
  const [calm, fight] = ctx.sources;
  const level = (s: typeof calm) => s!.destination!.destination!.gain.targets.at(-1);
  sound.setPlaybackState(0, true);
  function scrub(minutes: number) {
    ctx.currentTime += .25;
    sound.onSeek();
    clock.seek(minutes * 1200);
    bridge.advance(clock.tick, clock.tick, undefined, clock, true, ctx.currentTime * 1000);
  }
  scrub(3);
  expect(ctx.sources).toHaveLength(4);
  expect(level(calm)?.[0]).toBe(1);
  scrub(16);
  const mid = ctx.sources.at(-1)!;
  expect(level(calm)).toEqual([0, .5, .35]);
  expect(level(mid)).toEqual([1, .5, .35]);
  scrub(26);
  const late = ctx.sources.at(-1)!;
  expect(level(mid)).toEqual([0, .75, .35]);
  expect(level(late)).toEqual([1, .75, .35]);
  scrub(3);
  expect([level(calm)?.[0], level(mid)?.[0], level(late)?.[0], level(fight)?.[0]]).toEqual([1, 0, 0, 0]);
  expect(phase.mock.calls.flat()).toEqual(['early', 'mid', 'late', 'early']);
  expect(ctx.sources).toHaveLength(6);
  for (const bed of ctx.sources) {
    expect(bed.loop).toBe(true);
    expect(bed.start).toHaveBeenCalledOnce();
    expect(bed.stop).not.toHaveBeenCalled();
  }
});

it('recovers two seconds of in-view damage on the first frame of a seek, independently of visual transients', async () => {
  const entities = (['B1', 'R1', 'B2', 'R2'] as const).map(seatId => ({ kind: 'hero' as const, id: seatId, seatId }));
  const frames: ReplayFrameChange[][] = Array.from({ length: 60 }, () => []);
  frames[0] = entities.map((_, entity) => ({ kind: 'spawn', entity, state: state() }));
  frames[5] = entities.map((_, entity) => ({ kind: 'update', entity, state: { hp: 600 } }));
  const { index, bridge, clock, ctx } = await setup([], { entities,
    frames: { ...demo.frames, chunks: [encodeReplayChunk(0, frames)] } });
  const stage = new Battlefield(document.createElement('canvas'), index, champions, () => {});
  const draw = (tick: number) => stage.draw(tick, 1 / 60, 'aerial', 'B1', index.frame(tick));
  try {
    sound.setPlaybackState(1, true);
    const first = draw(25);
    expect(first.impacts).toHaveLength(0);
    expect(first.viewportCombatHeat).toBeCloseTo(.64);
    bridge.advance(25, 25, first, clock, true, 1000);
    expect(ctx.sources[1]!.destination!.destination!.gain.targets.at(-1)).toEqual([Math.sin(.64 * Math.PI / 2), 0, .24]);
    const impact = stage.presentation.cues.recent(5)[0];
    expect(impact).toBeDefined();
    stage.resetPresentation();
    expect(stage.presentation.cues.recent(5)[0]).toBe(impact);
    for (const tick of [25.5, 26, 44, 45, 25]) {
      expect(draw(tick).viewportCombatHeat).toBeCloseTo(4 * .32 * Math.max(0, 1 - (tick - 5) / 40));
    }
  } finally { stage.dispose(); }
});

it('follows the rift-change tick on playback, paused scrubs and fast seeks with no stage projection', async () => {
  const tick = 120;
  const {bridge, clock, ctx} = await setup([{kind: 'epic_objective', tick, monster: 'elemental_dragon',
    slayer: 'B1', creditedSide: 'blue', position, stolen: false, riftElement: 'mountain'}]);
  const [, , wind, river] = ctx.sources;
  const level = (s: typeof wind) => s!.destination!.destination!.gain.targets.at(-1)?.[0];
  bridge.advance(tick-1, tick-.01, undefined, clock, false, 1000);
  expect(ctx.sources.filter(s => s.loop)).toHaveLength(4);
  bridge.advance(tick-.01, tick, undefined, clock, false, 1050);
  const loops = ctx.sources.filter(s => s.loop), mountain = loops[4]!;
  expect([level(wind), level(river), level(mountain)]).toEqual([0, 0, .80]);
  sound.onSeek();
  sound.setPlaybackState(0, true);
  bridge.advance(tick, tick-.01, undefined, clock, true, 1100);
  expect([level(wind), level(river), level(mountain)]).toEqual([.66, .45, 0]);
  clock.speed = 16;
  sound.setPlaybackState(clock.speed);
  bridge.advance(tick-.01, tick+500, undefined, clock, false, 1150);
  expect([level(wind), level(river), level(mountain)]).toEqual([0, 0, .80]);
  expect(ctx.sources.filter(s => s.loop)).toEqual(loops);
  for (const bed of loops) expect(bed.stop).not.toHaveBeenCalled();
});

it('seeks without stopping or restarting a single bed and discards stale speech, heat and hitstop automation', async () => {
  const { ctx } = await setup([]);
  const beds = ctx.sources.filter(s => s.loop);
  expect(beds).toHaveLength(4);
  sound.setTeamfightIntensity(.9);
  sound.playCombat('ult_impact', { ...view(), ndcX: 0, ndcY: 0, inFront: true });
  sound.playGlobal('first_blood');
  sound.playGlobal('ace');
  sound.triggerHitstopDuck(120);
  const transients = ctx.sources.filter(s => !s.loop);
  expect(transients).toHaveLength(2);
  sound.onSeek();
  sound.setPlaybackState(2, true);
  sound.setPlaybackState(2, false);
  for (const shot of transients) { expect(shot.stop).toHaveBeenCalledOnce(); shot.onended!(); }
  expect(ctx.sources).toHaveLength(6);
  for (const bed of beds) { expect(bed.stop).not.toHaveBeenCalled(); expect(bed.start).toHaveBeenCalledOnce(); }
  const fight = beds[1]!.destination!.destination!, filter = fight.destination!.destination!;
  expect(fight.gain.targets.at(-1)?.[0]).toBe(0);
  expect(filter.frequency.targets.at(-1)?.[0]).toBe(30);
  expect(filter.destination!.gain.targets.at(-1)?.[0]).toBe(1);
  sound.silence();
  for (const bed of beds) expect(bed.stop).toHaveBeenCalledOnce();
});

it('mounts the broadcast with its global mixer, unlocks on a non-audio gesture and toggles once per M', async () => {
  history.replaceState(null, '', '?view=broadcast&live=0');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  const toggled = vi.spyOn(ArenaAudio.prototype, 'toggle');
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  try {
    await act(() => root.render(createElement(ArenaApp)));
    const button = host.querySelector<HTMLButtonElement>('.system-nav .audio-toggle')!;
    expect(button.getAttribute('aria-pressed')).toBe('true');
    await act(() => { host.querySelector('canvas')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    await act(() => host.querySelector<HTMLButtonElement>('.audio-mixer-trigger')!.click());
    expect(document.querySelectorAll('.arena-audio-panel input[type=range]')).toHaveLength(4);
    for (const [press, muted] of [[1, 'true'], [2, 'false']] as const) {
      await act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'M', bubbles: true })); });
      expect(toggled).toHaveBeenCalledTimes(press);
      expect(button.getAttribute('aria-pressed')).toBe(muted);
    }
    } finally {
      await act(() => root.unmount());
      host.remove();
      history.replaceState(null, '', '/');
    }
  });

it('damps pathological 20Hz single-tick ping-pong micro-oscillation in V2 replays into calm idle stance', () => {
  const entities: MatchReplayPackage['entities'] = [{ id: 'B3', kind: 'hero', seatId: 'B3' }];
  const frames: ReplayFrameChange[][] = Array.from({ length: 20 }, (_, t) => {
    const even = t % 2 === 0;
    const s = state({
      x: even ? 6807 : 6817,
      y: even ? 6918 : 6927,
      headingDeg: even ? 225 : 45,
      pose: t === 0 || t === 19 ? 'idle' : 'move',
    });
    return [{ kind: t === 0 ? 'spawn' : 'update', entity: 0, state: s }];
  });
  const index = new ReplayIndex({
    ...demo,
    entities,
    events: [],
    highlights: [],
    frames: { encoding: REPLAY_FRAME_ENCODING_V2, chunks: [encodeReplayChunk(0, frames, REPLAY_FRAME_ENCODING_V2)] },
  });
  const mid = index.frame(10)[0]!;
  expect(mid.pose).toBe('idle');
  expect(index.speed(0, 10)).toBe(0);
});
