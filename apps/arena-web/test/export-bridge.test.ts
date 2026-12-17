import { existsSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { encodeReplayChunk, exportSegmentTiming, RIFT_MAP_SPEC, type MatchReplayPackage, type ReplayEvent, type ReplayFrameState } from '@arena/protocol';
import { bySeat, CATALOG } from '../src/data/catalog.js';
import { createDemoReplay } from '../src/data/demo-replay.js';
import { resolveBoard } from '../src/hud/autoBoard.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { BroadcastFraming } from '../src/stage/broadcastFraming.js';
import { BroadcastClock, replayCinematics } from '../src/stage/timeline.js';
import { createExportBridge, exportSettings, extractAudioPlan, type ExportAudioPlan, type ExportAudioSegment } from '../src/stage/exportBridge.js';
import type { Battlefield } from '../src/stage/battlefield.js';
import { planCheckpoints, type WarmFrame } from '../src/stage/exportCheckpoints.js';
import { StagePresentation } from '../src/stage/stagePresentation.js';

const duration = 320, demo = createDemoReplay(undefined, 12, { durationTicks: duration });
const position = RIFT_MAP_SPEC.center, remote = RIFT_MAP_SPEC.bases.red.fountain.center;
const state: ReplayFrameState = { ...position, hp: 1000, mana: 500, shield: 0, headingDeg: 0, pose: 'idle' };
const events: ReplayEvent[] = [
  { kind: 'cast', slot: 'AA', tick: 0, seatId: 'B1', position },
  { kind: 'cast', slot: 'R', tick: 8, seatId: 'B1', position: { ...position, x: position.x + 800 } },
  { kind: 'kill', tick: 20, killer: 'B1', victim: 'R1', position, assists: [], streak: 1 },
  { kind: 'cast', slot: 'W', tick: 30, seatId: 'B1', position: remote },
  { kind: 'epic_objective', tick: 190, monster: 'elemental_dragon', slayer: 'B1', creditedSide: 'blue',
    position, riftElement: 'ocean', stolen: false },
  { kind: 'epic_objective', tick: 230, monster: 'baron', slayer: 'R1', creditedSide: 'red', position, stolen: true },
];
const replay: MatchReplayPackage = { ...demo, entities: [{ kind: 'hero', id: 'B1', seatId: 'B1' },
  { kind: 'hero', id: 'R1', seatId: 'R1' }], events,
  highlights: [{ kind: 'first_blood', tick: 20, startTick: 0, endTick: 45, focusSeats: ['B1'], position }],
  frames: { ...demo.frames, chunks: [encodeReplayChunk(0, [[{ kind: 'spawn', entity: 0, state },
    { kind: 'spawn', entity: 1, state: { ...state, x: state.x + 500 } }]])] } };
const champions = bySeat(id => CATALOG.find(c => c.slug === replay.header.roster[id].championId)!);
const index = new ReplayIndex(replay);
const full = [{ startTick: 0, endTick: duration, speed: 1, outputStartSec: 0, finaleHoldSec: 2 }];
const clips = [
  { startTick: 8, endTick: 28, speed: .5, outputStartSec: 0 },
  { startTick: 180, endTick: 240, speed: 2, outputStartSec: 2 },
  { startTick: duration, endTick: duration, speed: 1, outputStartSec: 3.5, finaleHoldSec: 2 },
] satisfies ExportAudioSegment[];

it('reads capture settings with offline defaults, scoped to the export URL', () => {
  const parse = (query: string) => exportSettings(new URLSearchParams(query));
  expect(parse('export=0&hud=clean')).toBeUndefined();
  expect(parse('export=1&board=no&camera=no')).toMatchObject({ replay: 'demo', board: 'auto', camera: 'auto', clean: false });
  expect(parse('export=1&seat=R6&zoom=Infinity')).toMatchObject({ seat: undefined, zoom: undefined });
  expect(parse('export=1&zoom=')?.zoom).toBeUndefined();
  expect(parse('export=1&zoom=0')?.zoom).toBe(.45);
  expect(parse('export=1&zoom=3')?.zoom).toBe(2.2);
  expect(parse('export=1&replay=match-5&seriesId=finals&campaignId=camp&board=detail&camera=aerial&hud=clean'))
    .toEqual({ replay: 'match-5', seriesId: 'finals', campaignId: 'camp', board: 'detail', camera: 'aerial', clean: true });
});

it('locks the follow seat and zoom through resets, pre-roll, drawing and both planners', async () => {
  const settings = exportSettings(new URLSearchParams('export=1&camera=follow&seat=R4&zoom=0.75'))!;
  expect(settings).toMatchObject({ camera: 'follow', seat: 'R4', zoom: .75 });
  expect(resolveBoard(settings.board, index, 20, settings.seat, settings.camera)).toEqual({ view: 'detail', seat: 'R4' });
  const framing = { zoom: 1 };
  const sample = vi.fn((_t: number, _dt: number, camera: string, seat: string) => [camera, seat, framing.zoom]);
  const field = { presentation: { framing }, resetPresentation() { framing.zoom = 1; }, warmFraming: sample, draw: sample };
  const root = { style: {}, querySelectorAll: () => [] } as unknown as HTMLElement;
  const bridge = createExportBridge(index, champions, field as unknown as Battlefield, settings, root, vi.fn(), vi.fn());
  await bridge.stepTo(19, 0, { resetCamera: true, preRoll: true });
  await bridge.stepTo(20, 0, { resetCamera: true });
  expect(sample.mock.results.map(r => r.value)).toEqual([['follow', 'R4', .75], ['follow', 'R4', .75]]);
  const spy = vi.spyOn(BroadcastFraming.prototype, 'sample');
  try {
    const segment = [{ startTick: 1, endTick: 5, outputStartSec: 0, speed: 1 }];
    planCheckpoints(index, champions, segment, [2], { ...settings, fps: 60, width: 1280, height: 720 }, vi.fn());
    const checkpointCalls = spy.mock.calls.length;
    extractAudioPlan(index, champions, segment, settings);
    expect(checkpointCalls).toBeGreaterThan(0);
    expect(spy.mock.calls.length).toBeGreaterThan(checkpointCalls);
    for (const [i, call] of spy.mock.calls.entries()) {
      expect(call.slice(2, 4)).toEqual(['follow', 'R4']);
      expect(spy.mock.contexts[i]).toMatchObject({ zoom: .75 });
    }
  } finally { spy.mockRestore(); }
});

it('pre-roll advances presentation state without drawing, committing the HUD or touching the DOM', async () => {
  const field = { resetPresentation: vi.fn(), warmFraming: vi.fn(), draw: vi.fn() };
  const root = new Proxy({} as HTMLElement, { get() { throw Error('DOM access during CPU pre-roll'); } });
  const reset = vi.fn(), present = vi.fn();
  const bridge = createExportBridge(index, champions, field as unknown as Battlefield,
    exportSettings(new URLSearchParams('export=1'))!, root, reset, present);
  await bridge.stepTo(20, 0, { resetCamera: true, preRoll: true });
  await bridge.stepTo(20.25, 1/60, { preRoll: true, cinematicStrength: .5 });
  expect(field.resetPresentation).toHaveBeenCalledTimes(1);
  expect(field.warmFraming).toHaveBeenCalledTimes(2);
  expect(field.warmFraming.mock.calls[1]).toMatchObject([20.25, 1/60, 'auto', 'B3', index.frame(20.25),
    { offline: true, cinematicStrength: .5 }]);
  expect(field.draw).not.toHaveBeenCalled();
  expect(reset).not.toHaveBeenCalled();
  expect(present).not.toHaveBeenCalled();
});
it('terminates both planners and rejects pending work when the capture is cancelled', async () => {
  class Planner {
    static all: Planner[] = [];
    terminate = vi.fn();
    postMessage = vi.fn();
    constructor() { Planner.all.push(this); }
  }
  vi.stubGlobal('Worker', Planner);
  try {
    const root = { querySelector: () => ({ clientWidth: 1280, clientHeight: 720 }) } as unknown as HTMLElement;
    const bridge = createExportBridge(index, champions, {} as Battlefield,
      exportSettings(new URLSearchParams('export=1&camera=follow&seat=R4&zoom=0.75'))!,
      root, vi.fn(), vi.fn());
    bridge.prepareChunks(full, 30, [60]);
    const checkpoint = bridge.checkpoint(60), audio = bridge.extractAudioPlan(full);
    bridge.terminate();
    bridge.terminate();
    await expect(checkpoint).rejects.toMatchObject({ name: 'AbortError' });
    await expect(audio).rejects.toMatchObject({ name: 'AbortError' });
    await expect(bridge.extractAudioPlan(full)).rejects.toMatchObject({ name: 'AbortError' });
    expect(Planner.all).toHaveLength(2);
    for (const worker of Planner.all) {
      expect(worker.postMessage.mock.calls[0]?.[0]).toMatchObject({ options: { camera: 'follow', seat: 'R4', zoom: .75 } });
      expect(worker.terminate).toHaveBeenCalledOnce();
    }
  } finally { vi.unstubAllGlobals(); }
});

it('restores consecutive broadcast state at worker joins, including a frozen impact, a cut and the finale', () => {
  const fps = 24, width = 1920, height = 1080;
  const first = { ...full[0]!, hitstopTicks: [20], finaleHoldSec: 0 };
  const nextSec = exportSegmentTiming(first).playSec;
  const last = { ...clips[2]!, outputStartSec: nextSec };
  const segments = [first, last], cut = Math.ceil(nextSec * fps - 1e-9);
  const starts = [1, 25, 32, 125, cut + 1, cut + 31];
  const warm = new Map<number, WarmFrame[]>();
  planCheckpoints(new ReplayIndex(replay), champions, segments, starts, { fps, width, height, camera: 'auto', board: 'auto' },
    (i, frames) => warm.set(i, JSON.parse(JSON.stringify(frames)) as WarmFrame[]));
  const setup = () => {
    const replayIndex = new ReplayIndex(replay), stage = new StagePresentation(replayIndex, champions);
    stage.framing.camera.aspect = width / height;
    stage.framing.camera.updateProjectionMatrix();
    const sample = ({ tick, cinematicStrength, finaleSeconds }: Pick<WarmFrame, 'tick' | 'cinematicStrength' | 'finaleSeconds'>, dt: number) =>
      stage.sample(tick, dt, 'auto', resolveBoard('auto', replayIndex, tick, 'B3').seat, replayIndex.frame(tick),
        width, height, { cinematic: true, offline: true, cinematicStrength, finaleSeconds });
    return { stage, sample };
  };
  const serial = setup();
  for (const segment of segments) {
    serial.stage.reset();
    const timing = exportSegmentTiming(segment), start = Math.ceil(segment.outputStartSec * fps - 1e-9);
    const end = Math.ceil((segment.outputStartSec + timing.playSec + segment.finaleHoldSec!) * fps - 1e-9);
    for (let i = start; i < end; i++) {
      const frame = timing.sample(Math.max(0, i / fps - segment.outputStartSec));
      const expected = serial.sample(frame, i === start ? 0 : 1 / fps);
      const frames = warm.get(i);
      if (!frames) continue;
      expect(frames.length).toBeLessThanOrEqual(2);
      const joined = setup();
      for (const prime of frames) {
        joined.stage.restore(prime.state);
        const result = joined.sample(prime, prime.dt);
        if (prime === frames[0]) expect(result.shadow).toBe(true);
      }
      const actual = joined.sample(frame, 1 / fps);
      expect(actual.overlay.labels).toEqual(expected.overlay.labels);
      expect(actual.overlay.viewportCombatHeat).toBe(expected.overlay.viewportCombatHeat);
      expect(actual.heroes).toEqual(expected.heroes);
      expect(joined.stage.framing.matrix.elements).toEqual(serial.stage.framing.matrix.elements);
      expect(joined.stage.checkpoint()).toEqual(serial.stage.checkpoint());
    }
  }
  expect([...warm.keys()]).toEqual(starts);
});

it('uses the live desk seat when an independent export worker joins during a kill review or a delayed headline', () => {
  const match: MatchReplayPackage = { ...replay, header: { ...replay.header, durationTicks: 4500 }, highlights: [], events: [
    { kind: 'kill', tick: 2400, position, killer: 'R1', victim: 'B1', assists: [], streak: 1 },
    { kind: 'epic_objective', tick: 3000, position, monster: 'baron', creditedSide: 'blue', slayer: 'B1', stolen: false },
  ] };
  const live = new ReplayIndex(match), board = exportSettings(new URLSearchParams('export=1'))!.board;
  const times = [2430, 2499, 3099, 3100, 3199, 3200];
  expect(times.map(t => resolveBoard(board, live, t, 'B3').view)).toEqual(
    ['equipment', 'equipment', 'equipment', 'detail', 'detail', 'equipment']);
  const framing = vi.spyOn(BroadcastFraming.prototype, 'sample');
  try {
    for (const tick of times.reverse()) {
      framing.mockClear();
      extractAudioPlan(new ReplayIndex(match), champions, [{ startTick: tick, endTick: tick + 1, speed: 1, outputStartSec: 0 }],
        { board, fps: 20 });
      expect(framing.mock.calls[0]?.[3]).toBe(resolveBoard(board, live, tick, 'B3').seat);
    }
  } finally { framing.mockRestore(); }
});

function checkAssets(plan: ExportAudioPlan) {
  for (const { asset } of [...plan.ambienceSegments, ...plan.cues])
    expect(existsSync(new URL('../public/assets/audio/' + asset, import.meta.url)), asset).toBe(true);
  for (const cue of plan.cues) {
    expect(cue.asset).toMatch(new RegExp('^' + cue.layer + '/[a-z0-9_]+\\.mp3$'));
    expect(cue.gain).toBeGreaterThan(0);
    expect(Math.abs(cue.pan)).toBeLessThanOrEqual(1);
  }
  expect(plan.cues.map(c => c.tSec)).toEqual(plan.cues.map(c => c.tSec).sort((a, b) => a - b));
}

it('extracts all four layers across phase and weather changes with the real director and fight hold', () => {
  const plan = extractAudioPlan(index, champions, full);
  expect(plan).toEqual(extractAudioPlan(index, champions, full));
  expect(JSON.parse(JSON.stringify(plan))).toEqual(plan);
  expect(plan.durationSec).toBe(18);
  expect(plan.segmentCutsSec).toEqual([]);
  expect(plan.bgmSamples.map(s => s.tSec)).toEqual(Array.from({ length: 72 }, (_, i) => i / 4));
  const at = (t: number) => plan.bgmSamples[t * 4]!;
  expect(at(0).phase).toBe('early');
  expect(at(9.5).phase).toBe('mid');
  expect(at(11.5).phase).toBe('late');
  expect(at(1).fight).toBeGreaterThanOrEqual(.75);
  expect(at(5.5).fight).toBe(at(1).fight);
  expect(at(9).fight).toBe(0);
  expect(plan.ambienceSegments).toEqual([{ startSec: 0, endSec: 9.5, asset: 'ambience/rift_wind.mp3' },
    { startSec: 9.5, endSec: 18, asset: 'ambience/rift_ocean.mp3' }]);
  expect(plan.cues.filter(c => c.layer === 'voice').map(c => [c.tSec, c.asset])).toEqual([
    [.75, 'voice/welcome.mp3'], [1, 'voice/first_blood.mp3'], [9.5, 'voice/rift_shift.mp3'], [9.5, 'voice/dragon.mp3'],
    [11.5, 'voice/steal.mp3'], [11.5, 'voice/baron.mp3'], [16, 'voice/victory.mp3'],
  ]);
  expect(plan.cues.find(c => c.asset === 'sfx/ult_cast.mp3')).toMatchObject({ tSec: .4, pan: expect.any(Number) });
  expect(plan.cues.find(c => c.asset === 'sfx/ult_cast.mp3')!.pan).toBeGreaterThan(0);
  expect(plan.cues.some(c => c.asset === 'sfx/kill_drop.mp3' && c.tSec === 1)).toBe(true);
  expect(plan.cues.some(c => c.asset === 'sfx/skill_cast.mp3')).toBe(false); // The W was off camera.
  checkAssets(plan);
});

it('uses output seconds at clip cuts, including fractional-speed events, first ticks and the frozen finale', () => {
  const plan = extractAudioPlan(index, champions, clips, { fps: 24 });
  expect(plan).toEqual(extractAudioPlan(new ReplayIndex(replay), champions, clips, { fps: 24 }));
  expect(plan.segmentCutsSec).toEqual([2, 3.5]);
  expect(plan.durationSec).toBe(5.5);
  const cueAt = (asset: string) => plan.cues.filter(c => c.asset === asset).map(c => c.tSec);
  expect(cueAt('sfx/ult_cast.mp3')).toEqual([0]);
  expect(cueAt('voice/first_blood.mp3')).toEqual([1.2]);
  expect(cueAt('voice/dragon.mp3')).toEqual([2.25]);
  expect(cueAt('voice/baron.mp3')).toEqual([3.25]);
  expect(cueAt('voice/victory.mp3')).toEqual([3.5]);
  expect(plan.ambienceSegments.at(-1)).toEqual({ startSec: 3.5, endSec: 5.5, asset: 'ambience/rift_ocean.mp3' });
  checkAssets(plan);
  expect(extractAudioPlan(index, champions, clips, { includeAudio: false })).toEqual({
    durationSec: 5.5, segmentCutsSec: [2, 3.5], ambienceSegments: [], bgmSamples: [], cues: [],
  });
});

it('applies the selected aerial camera and includes each cue at a shared boundary only once', () => {
  const plan = extractAudioPlan(index, champions, [
    { startTick: 0, endTick: 20, outputStartSec: 0, speed: 2 },
    { startTick: 20, endTick: 80, outputStartSec: .5, speed: 2 },
  ], { camera: 'aerial', fps: 2 });
  expect(plan.cues.filter(c => c.asset === 'voice/first_blood.mp3')).toHaveLength(1);
  expect(plan.cues.filter(c => c.asset === 'sfx/kill_drop.mp3')).toHaveLength(1);
  expect(plan.cues.some(c => c.asset.includes('sfx/aa_') || c.asset.includes('gold_coin'))).toBe(false);
  expect(plan.cues.find(c => c.asset === 'sfx/ult_cast.mp3')).toMatchObject({ tSec: .2, gain: .3 });
  expect(() => extractAudioPlan(index, champions, [{ ...clips[0]!, speed: 0 }])).toThrow(RangeError);
});

it('projects every assisted kill and all six spree recordings on the same output clock as the freeze', () => {
  const kills: ReplayEvent[] = Array.from({ length: 8 }, (_, i) => ({ kind: 'kill', tick: 100 + 220*i,
    position, killer: 'B1', victim: 'R1', streak: i+1, assists: ['B2'] }));
  const battle = new ReplayIndex({ ...replay, header: { ...replay.header, durationTicks: 1800 }, highlights: [], events: kills });
  const { marks } = replayCinematics(battle);
  const segment = { startTick: 0, endTick: 1800, speed: 1, outputStartSec: 0, hitstopTicks: marks.map(m => m.tick) };
  const timing = exportSegmentTiming(segment);
  const plan = extractAudioPlan(battle,champions,[segment],{fps:30});
  const names = ['first_blood','champion_slain','killing_spree','rampage','unstoppable','dominating','godlike','legendary'];
  expect(plan.cues.filter(c => c.layer === 'voice').map(c => c.asset)).toEqual(
    ['welcome',...names,'victory'].map(name => 'voice/'+name+'.mp3'));
  expect(plan.cues.filter(c => c.asset === 'sfx/kill_drop.mp3').map(c => c.tSec)).toEqual(kills.map(k => timing.timeAt(k.tick)));
  expect(plan.hitstopDucks).toEqual(kills.map(k => ({ tSec:timing.timeAt(k.tick), durationSec:.12 })));
  const clock = new BroadcastClock(1800,marks);
  for (let i = 0; i < 30 * 27; i++) {
    const frame = timing.sample(i/30);
    expect(clock.tick).toBeCloseTo(frame.tick,7);
    expect(clock.cinematicStrength).toBeCloseTo(frame.cinematicStrength,7);
    clock.advance(1000/30);
  }
});
