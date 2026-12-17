import { encodeReplayChunk, RIFT_MAP_SPEC as map, type ReplayFrameChange, type ReplayFrameState, type SeatId, type Vec2 } from '@arena/protocol';
import { expect, it } from 'vitest';
import { createDemoReplay, type Entity } from '../src/data/demo-replay.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { BroadcastFraming } from '../src/stage/broadcastFraming.js';
import { CombatCues } from '../src/stage/combatCues.js';
import { world } from '../src/stage/island.js';
import { laneFocusPosition } from '../src/stage/laneFocus.js';

const top = map.lanes.top.waypoints[3]!, quietTop = map.lanes.top.waypoints[6]!, bot = map.lanes.bot.waypoints[3]!;
const at = (p: Vec2, dx = 0) => ({ x: p.x + dx, y: p.y });
const hero = (seatId: SeatId): Entity => ({ kind: 'hero', id: seatId, seatId });
const minion = (side: 'blue' | 'red', id: string): Entity => ({ kind: 'minion', id, lane: 'bot', side, minionKind: 'melee' });

function laneReplay() {
  const subjects: [Entity, Vec2, ReplayFrameState['pose']][] = [
    [hero('B4'), at(top, -110), 'attack'], [hero('R2'), at(top, 110), 'cast'],
    [hero('B1'), at(quietTop, -90), 'idle'], [hero('R1'), at(quietTop, 90), 'idle'],
    [minion('blue', 'front-blue'), at(bot, -180), 'attack'], [minion('red', 'front-red'), at(bot, 180), 'attack'],
    [minion('blue', 'reinforcement'), map.lanes.bot.waypoints[2]!, 'move'],
    [hero('B3'), map.bases.blue.fountain.center, 'idle'], [hero('R3'), map.camps[0]!.position, 'attack'],
  ];
  const spawn: ReplayFrameChange[] = subjects.map(([, position, pose], entity) => ({
    entity, kind: 'spawn', state: { ...position, pose, hp: 500, mana: 0, shield: 0, headingDeg: 0 },
  }));
  const dead: ReplayFrameChange[] = [0, 1].map(entity => ({ entity, kind: 'update', state: { hp: 0, pose: 'dead' } }));
  const base = createDemoReplay(undefined, 12, { durationTicks: 120 });
  return new ReplayIndex({ ...base, entities: subjects.map(([entity]) => entity), events: [], highlights: [],
    frames: { ...base.frames, chunks: [encodeReplayChunk(0, [spawn, dead])] } });
}

it('finds a live trade on the requested road, ignores the back wave and uses its crossing when empty', () => {
  const index = laneReplay();
  expect(laneFocusPosition(index, 'top', 0)).toEqual(top);
  expect(laneFocusPosition(index, 'bot', 0)).toEqual(bot);
  expect(laneFocusPosition(index, 'mid', 0)).toEqual(map.center);
  expect(laneFocusPosition(index, 'top', 1)).toEqual(quietTop);
  expect(laneFocusPosition(index, 'top', 0)).toEqual(top);
});

it('cuts on the first free frame, including a second selection while paused, and respects the zoom floor', () => {
  const index = laneReplay(), framing = new BroadcastFraming(index, new CombatCues(index));
  const frame = index.frame(0), clock = { cinematic: false, cinematicStrength: 0, playing: false };
  expect(framing.sample(0, 0, 'follow', 'B4', frame, clock).cameraDist).toBe(5.4);
  for (const [lane, expected] of [['top', top], ['bot', bot]] as const) {
    framing.zoom = 3;
    framing.focusLane(lane, 0);
    expect(framing.sample(0, 0, 'free', 'B4', frame, clock).cameraDist).toBe(5.8);
    expect(framing.zoom).toBe(1);
    expect(framing.focus.x).toBeCloseTo(world(expected).x);
    expect(framing.focus.z).toBeCloseTo(world(expected).z);
  }
  framing.zoom = .42;
  expect(framing.sample(20, 0, 'free', 'B4', index.frame(20), clock).cameraDist).toBe(3);
  expect(framing.sample(40, 0, 'follow', 'B4', index.frame(40),
    { cinematic: true, cinematicStrength: 1 }).cameraDist).toBe(3);
});
