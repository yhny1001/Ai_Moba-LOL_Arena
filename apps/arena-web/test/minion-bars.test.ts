import { describe, expect, it } from 'vitest';
import { InstancedMesh, Matrix4, Scene, Vector3 } from 'three';
import { encodeReplayChunk, type ReplayFrameChange } from '@arena/protocol';
import { bySeat, CATALOG, S16_CATALOG } from '../src/data/catalog.js';
import type { Entity } from '../src/data/demo-replay.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { CombatCues } from '../src/stage/combatCues.js';
import { MinionBars } from '../src/stage/minionBars.js';
import { selectCombatNumbers, type StageFrame } from '../src/stage/stagePresentation.js';
import { cast, center, makeM1Fixture } from './m1-replay-fixture.js';

const replay = makeM1Fixture().replay;
const minions = [
  { id: 'top-melee', kind: 'minion', minionKind: 'melee', side: 'red', lane: 'top' },
  { id: 'bot-siege', kind: 'minion', minionKind: 'siege', side: 'blue', lane: 'bot' },
  { id: 'mid-super', kind: 'minion', minionKind: 'super', side: 'blue', lane: 'mid' },
] as const satisfies readonly Entity[];
const spawn = (entity: number, hp: number): ReplayFrameChange => ({
  kind: 'spawn', entity, state: { ...center, hp, pose: 'move', headingDeg: 0, mana: 0, shield: 0 },
});

describe('minion health bars', () => {
  it('restores each life’s HP on seek and applies both distance cutoffs in a single batch', () => {
    const chunks = [
      encodeReplayChunk(0, [[spawn(0, 120), spawn(1, 210), spawn(2, 300)], [{ kind: 'update', entity: 0, state: { hp: 30 } }]]),
      encodeReplayChunk(2, [[spawn(0, 30), spawn(1, 210), spawn(2, 300)], [{ kind: 'remove', entity: 0 }], [spawn(0, 160)]]),
    ];
    const index = new ReplayIndex({ ...replay, entities: minions, events: [], frames: { ...replay.frames, chunks } });
    const scene = new Scene(), position = new Vector3(-1, .6, 2);
    const bars = new MinionBars(scene, minions.length, new CombatCues(index));
    const mesh = scene.getObjectByName('minion-health-bars') as InstancedMesh;
    const state = mesh.geometry.getAttribute('barState');
    const draw = (dist: number, tick: number) => {
      bars.beginFrame(dist, tick);
      const states = index.frame(tick);
      minions.forEach((minion, i) => bars.add(i, minion.side, minion.minionKind, states[i]?.hp ?? 0, position));
      bars.endFrame();
      return mesh.count;
    };
    try {
      expect(draw(14, 2)).toBe(1);
      expect(state.getX(0)).toBeCloseTo(.25);
      expect(draw(14.001, 2)).toBe(0);
      expect(mesh.visible).toBe(false);
      expect(draw(8.8, 2)).toBe(3);
      expect([state.getY(0), state.getY(1)]).toEqual([1, 0]);
      expect([state.getW(0), state.getW(1), state.getW(2)]).toEqual([0, 1, 1]);
      expect(state.getZ(0)).toBeGreaterThan(state.getZ(1));
      const matrix = new Matrix4();
      mesh.getMatrixAt(0, matrix);
      expect(matrix.elements[12]).toBe(position.x);
      expect(matrix.elements[13]).toBeGreaterThan(position.y);
      expect(draw(8.801, 2)).toBe(1);
      expect(draw(8.8, 3)).toBe(2);
      expect(draw(14, 4)).toBe(0);
      expect(draw(14, 1)).toBe(1);
      expect(state.getX(0)).toBeCloseTo(.25);
    } finally {
      bars.dispose();
    }
    expect(scene.children).toHaveLength(0);
  });
});

describe('last-hit numbers', () => {
  it.each([
    { champion: CATALOG[0]!, amounts: [21, 60] },
    { champion: S16_CATALOG[0]!, amounts: [20, 49] },
  ])('shows both simultaneous credited last-hits with their ruleset’s bounty ($amounts)', ({ champion, amounts }) => {
    const chunks = [encodeReplayChunk(0, [
      minions.map((_, entity) => spawn(entity, 40)),
      minions.map((_, entity) => ({ entity, kind: 'remove' as const })),
    ])];
    const events = [cast(1, 'B1', 'AA', minions[0].id), cast(1, 'R4', 'AA', minions[1].id)];
    const index = new ReplayIndex({ ...replay, entities: minions, events, frames: { ...replay.frames, chunks } });
    const cues = new CombatCues(index, undefined, bySeat(() => champion));
    const sample = cues.sample(1);
    const gold = cues.numbers(1, sample.impacts).filter(n => n.lastHit);
    expect(gold.map(n => n.amount)).toEqual(amounts);
    expect(new Set(gold.map(n => n.id)).size).toBe(2);
    expect(sample.transitions.filter(n => n.kind === 'last_hit')).toHaveLength(1);
  });

  it.each([
    { version: 2 as const, amounts: [51, 52] },
    { version: undefined, amounts: [52, 49] },
  ])('prices a cannon and super minion across the 180-second keyframe (version $version)', ({ version, amounts }) => {
    const chunks = [
      encodeReplayChunk(3598, [[], [spawn(1, 40)]]),
      encodeReplayChunk(3600, [[spawn(1, 35), spawn(2, 40)], [{ entity: 1, kind: 'remove' }, { entity: 2, kind: 'remove' }]]),
    ];
    const events = [cast(3601, 'R1', 'AA', minions[1].id), cast(3601, 'R4', 'AA', minions[2].id)];
    const index = new ReplayIndex({ ...replay, entities: minions, events,
      header: { ...replay.header, combatTelemetryVersion: 1, s16RulesVersion: version, durationTicks: 3601 },
      frames: { ...replay.frames, chunks } });
    const cues = new CombatCues(index);
    expect(cues.spawnMaxHp(1, 3600, 35)).toBe(40);
    expect(cues.numbers(3601, []).filter(n => n.lastHit).map(n => n.amount)).toEqual(amounts);
  });

  it('rejects an earlier poke and a jungle CS credit across a replay chunk boundary', () => {
    const entities = minions.map(m => ({ ...m, side: 'red' as const }));
    const chunks = [
      encodeReplayChunk(0, [minions.map((_, i) => spawn(i, 40)), [], [{ entity: 0, kind: 'remove' }]]),
      encodeReplayChunk(3, [[spawn(2, 40)], [{ entity: 2, kind: 'remove' }]]),
    ];
    const start = replay.events.find(e => e.kind === 'hero_stats' && e.seatId === 'B1');
    if (start?.kind !== 'hero_stats') throw new Error('Missing B1 statistics in replay fixture');
    const events = [
      { ...start, tick: 0, cs: 4, jungleCs: 1 }, cast(1, 'B1', 'AA', minions[0].id),
      cast(3, 'B1', 'AA', minions[1].id), { ...start, tick: 3, cs: 5, jungleCs: 1 },
      cast(4, 'B1', 'AA', minions[2].id), { ...start, tick: 4, cs: 6, jungleCs: 2 },
    ];
    const index = new ReplayIndex({ ...replay, header: { ...replay.header, combatTelemetryVersion: 1 },
      entities, events, frames: { ...replay.frames, chunks } });
    const cues = new CombatCues(index, undefined, bySeat(() => CATALOG[0]!));
    expect(cues.numbers(4, []).filter(n => n.lastHit).map(n => [n.tick, n.amount])).toEqual([[3, 49]]);
    expect(cues.numbers(2, []).filter(n => n.lastHit)).toEqual([]);
  });

  it('reserves three visible coin readouts and lends unused slots to damage', () => {
    const damage: StageFrame['numbers'] = Array.from({ length: 12 }, (_, i) => ({
      kind: 'damage', amount: 180, major: true, id: 'hit' + i, position: center,
      tick: i, progress: .1, x: 160, y: 90, visible: true,
    }));
    const gold = damage.slice(0, 3).map(n => ({ ...n, id: n.id + '/cs', kind: 'gold' as const, amount: 21, major: false }));
    const picked = selectCombatNumbers([...damage, ...gold, { ...gold[0]!, id: 'offscreen', visible: false }]);
    expect(picked).toHaveLength(10);
    expect(picked.filter(n => n.kind === 'gold')).toHaveLength(3);
    expect(picked.some(n => n.id === 'offscreen')).toBe(false);
    expect(selectCombatNumbers(damage)).toHaveLength(10);
  });
});
