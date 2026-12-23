import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  decodeReplayChunk, ECONOMY_SAMPLE_INTERVAL_TICKS, encodeReplayChunk, HighlightMarkerSchema,
  MatchReplayPackageSchema, packMatchReplay, readReplaySnapshot, REPLAY_FRAME_ENCODING, REPLAY_FRAME_ENCODING_V2, ReplayEventSchema, ReplayFrameChunkSchema,
  rankMatchMvp, RIFT_MAP_ID, SEAT_IDS, SeedSchema, unpackMatchReplay,
} from '../src/index.js';
import type { ReplayEvent, ReplayFrameChange, ReplayFrameState } from '../src/index.js';
import { bySeat, familyBySeat, lockedDraft, playbook } from './fixtures.js';

const base: ReplayFrameState = { x: 1200, y: 1200, hp: 500, mana: 100, shield: 0, headingDeg: 45, pose: 'idle' };
const spawn = (entity: number, state = base): ReplayFrameChange => ({ kind: 'spawn', entity, state });
const eventBase = { tick: 10, position: { x: 8000, y: 8000 } };
function replay(): z.infer<typeof MatchReplayPackageSchema> {
  const draft = lockedDraft();
  const frames: ReplayFrameChange[][] = Array.from({ length: 200 }, () => []);
  frames[0] = SEAT_IDS.map((_, i) => spawn(i));
  frames[199] = [{ kind: 'update', entity: 0, state: { x: 1450 } }];
  return { header: { version: 1, mapId: RIFT_MAP_ID, tickRateHz: 20, seed: '18446744073709551615',
    durationTicks: 200, winner: 'blue', matchId: 'match-1', catalogVersion: 'test-catalog-v1', draft,
    roster: bySeat(seat => ({ family: familyBySeat[seat], modelId: 'same-participant-model', workspaceVersion: 'v0',
      championId: draft.assignments[seat].championId })), playbooks: { blue: playbook('blue'), red: playbook('red') } },
    entities: SEAT_IDS.map(seatId => ({ id: 'hero-' + seatId, kind: 'hero', seatId })),
    frames: { encoding: REPLAY_FRAME_ENCODING, chunks: [encodeReplayChunk(0, frames),
      encodeReplayChunk(200, [SEAT_IDS.map((_, i) => spawn(i, { ...base, x: i === 0 ? 1450 : 1200 }))])] },
    events: [{ ...eventBase, kind: 'kill', killer: 'B1', victim: 'R2', assists: ['B2'], streak: 1 }],
    economySamples: [{ tick: 0, goldDiff: 0, experienceDiff: 0 }, { tick: 200, goldDiff: -300, experienceDiff: 120 }],
    highlights: [{ ...eventBase, kind: 'first_blood', startTick: 5, endTick: 16, focusSeats: ['B1', 'R2'] }] };
}

describe('post-game MVP', () => {
  const players = SEAT_IDS.map(id => ({
    id, kda: [0, 0, 0], damage: 0, gold: 0, visionScore: 0,
  }));
  const cast = { ...eventBase, kind: 'cast', seatId: 'B1', slot: 'AA' } as const;
  const destroyed = { ...eventBase, kind: 'structure_destroyed', creditedSide: 'blue' } as const;

  it('credits each attacker once per building life, retaining legacy turret-only scoring', () => {
    const crystal = 'red-mid-crystal';
    const events: ReplayEvent[] = [
      { ...cast, targetId: 'red-mid-inhibitor' },
      { ...destroyed, structureId: 'red-mid-inhibitor' },
      { ...cast, tick: 11, targetId: crystal }, { ...cast, tick: 12, targetId: crystal },
      { ...cast, tick: 14, seatId: 'R1', targetId: crystal },
      { ...destroyed, tick: 120, structureId: crystal },
      { ...eventBase, tick: 130, kind: 'inhibitor_respawn', structureId: crystal },
      { ...cast, tick: 140, seatId: 'B2', targetId: crystal },
      { ...destroyed, tick: 150, structureId: crystal },
      { ...destroyed, tick: 155, structureId: 'red-bot-crystal' },
      { ...cast, tick: 160, seatId: 'B2', targetId: 'red-nexus' },
      { ...destroyed, tick: 175, structureId: 'red-nexus' },
    ];
    const match = { ...replay(), events };
    const { rows, mvp } = rankMatchMvp(match, players);
    expect(rows[0]).toMatchObject({ objectives: 2, structures: { turret: 1, inhibitor: 1, nexus: 0 } });
    expect(rows[1]).toMatchObject({ objectives: 2, structures: { turret: 0, inhibitor: 1, nexus: 1 } });
    expect(rows.slice(2).every(r => !r.objectives)).toBe(true);
    expect(mvp.moments.firstTower).toBe(1);
    expect(rankMatchMvp(match, players, 1).mvp).toMatchObject({ id: 'B1', objectives: 1, mvpScore: 0.15 });
  });

  it('shares first blood and shutdowns, caps key events and keeps a grub camp worth one objective', () => {
    const kill = { ...eventBase, kind: 'kill', killer: 'B2', assists: ['B3'], victim: 'R4', streak: 1 } as const;
    const epic = { ...eventBase, kind: 'epic_objective', creditedSide: 'blue', slayer: 'B2' } as const;
    const events: ReplayEvent[] = [
      { ...kill, killer: null, assists: [] },
      ...[0, 1, 2].map(i => ({ ...epic, monster: 'voidgrubs' as const, monsterId: 'grub-' + i, stolen: false })),
      { ...epic, monster: 'baron', stolen: true },
      ...[11, 12, 13, 14].map(tick => ({ ...kill, tick, bountyGold: 700 })),
      { ...destroyed, tick: 20, structureId: 'red-nexus' },
    ];
    const totals = players.map(p => ({ ...p, kda: p.id === 'B2' ? [4, 1, 0] : p.id === 'B3' ? [0, 0, 4] : p.kda }));
    const { ranking, mvp } = rankMatchMvp({ ...replay(), events }, totals);
    expect(mvp).toMatchObject({ id: 'B2', objectives: 4, objectiveUnits: 3,
      mvpPoints: { objectives: 12, moments: 9, participation: 20, survival: 5 } });
    expect(ranking[1]!.moments).toEqual({ firstBlood: 2, firstTower: 0, shutdown: 2, steal: 0, closing: 3 });
    expect(ranking).toHaveLength(5);
    expect(ranking.every(r => r.mvpScore >= 0 && r.mvpScore <= 1)).toBe(true);
  });
});

describe('compact integer keyframes and deltas', () => {
  it('defines a byte-exact vector and deterministic round trips', () => {
    const frames: ReplayFrameChange[][] = [
      [spawn(0, { x: 1, y: 2, hp: 3, mana: 4, shield: 5, headingDeg: 6, pose: 'idle' })], [],
      [{ kind: 'update', entity: 0, state: { x: 150, pose: 'move' } }, spawn(1)],
      [{ kind: 'remove', entity: 1 }], [spawn(1)],
    ];
    const packed = encodeReplayChunk(300, frames);
    expect([...packed.data.subarray(0, 12)]).toEqual([1, 0, 255, 1, 1, 2, 3, 4, 5, 6, 0, 0]);
    expect([...packed.data.subarray(12, 18)]).toEqual([2, 0, 65, 150, 1, 1]);
    expect([...decodeReplayChunk(packed)]).toEqual(frames);
    expect(encodeReplayChunk(300, [...decodeReplayChunk(packed)]).data).toEqual(packed.data);
    expect(readReplaySnapshot([packed], 302).get(0)).toEqual({ x: 150, y: 2, hp: 3, mana: 4, shield: 5, headingDeg: 6, pose: 'move' });
    expect(readReplaySnapshot([packed], 303).has(1)).toBe(false);
    expect(readReplaySnapshot([packed], 304).get(1)).toEqual(base);
  });
  it('round trips signed uint32 extremes, sparse entity indices, removals and respawns in v2', () => {
    const frames: ReplayFrameChange[][] = [
      [spawn(3), spawn(100_000)], [{ entity: 3, kind: 'update', state: { hp: 0xffffffff, x: 0, headingDeg: 359 } }],
      [{ entity: 3, kind: 'update', state: { hp: 0, y: 0, headingDeg: 0 } }, { entity: 100_000, kind: 'remove' }],
      [spawn(100_000, { ...base, hp: 1 })],
    ];
    const original = encodeReplayChunk(400, frames), compact = encodeReplayChunk(400, frames, REPLAY_FRAME_ENCODING_V2);
    expect([...decodeReplayChunk(compact)]).toEqual(frames);
    for (let tick = 400; tick < 404; tick++) expect(readReplaySnapshot([compact], tick)).toEqual(readReplaySnapshot([original], tick));
    expect(() => [...decodeReplayChunk(compact, REPLAY_FRAME_ENCODING)]).toThrow('encoding mismatch');
    expect(() => [...decodeReplayChunk(original, REPLAY_FRAME_ENCODING_V2)]).toThrow('encoding mismatch');
    for (const data of [compact.data.slice(0,-1), Uint8Array.of(128,0,4,0,0,0,129,0,0),
      Uint8Array.of(128,0,3,0,0,0,128,1,0), Uint8Array.of(128,0,4,0,0,0,5,0,0)])
      expect(() => [...decodeReplayChunk({ ...compact, data })]).toThrow(RangeError);
  });

  it.each([REPLAY_FRAME_ENCODING, REPLAY_FRAME_ENCODING_V2] as const)('packs, unpacks and seeks %s across keyframes', encoding => {
    const game = replay();
    game.frames = { encoding, chunks: game.frames.chunks.map(c => encodeReplayChunk(c.startTick, [...decodeReplayChunk(c)], encoding)) };
    const { manifest, frameData } = packMatchReplay(game);
    const unpacked = unpackMatchReplay(JSON.parse(JSON.stringify(manifest)), frameData);
    expect(unpacked).toEqual(game);
    for (const [i, c] of manifest.frames.chunks.entries()) {
      const range = { ...c, data: frameData.subarray(c.byteOffset, c.byteOffset + c.byteLength) };
      expect(readReplaySnapshot([range], c.startTick)).toEqual(readReplaySnapshot(game.frames.chunks, c.startTick));
      expect(range.data).toEqual(unpacked.frames.chunks[i]!.data);
    }
  });

  it('detects malformed bytes, partial spawns, unordered entities, bad fields and broken lifecycles', () => {
    for (const bytes of [[], [0, 0], [1, 0], [1, 0, 1, 1], [128, 0], [255, 255, 255, 255, 16],
      [1, 0, 129, 1], [1, 0, 255, 1, 0, 0, 0, 0, 0, 0, 20]]) {
      const chunk = { startTick: 0, tickCount: 1, data: Uint8Array.from(bytes) };
      expect(ReplayFrameChunkSchema.safeParse(chunk).success).toBe(false);
    }
    for (const frames of [
      [], [[spawn(2), spawn(1)]], [[spawn(0)], [spawn(0)]], [[{ kind: 'remove', entity: 0 }]],
      [[spawn(0)], [{ kind: 'update', entity: 0, state: {} }]], [[spawn(0, { ...base, x: 16001 })]],
      [[spawn(0, { ...base, hp: -1 })]], [[spawn(0, { ...base, headingDeg: 360 })]],
    ] satisfies ReplayFrameChange[][][]) expect(() => encodeReplayChunk(0, frames)).toThrow(RangeError);
  });
});

describe('complete match replay envelope', () => {
  it.each([REPLAY_FRAME_ENCODING, REPLAY_FRAME_ENCODING_V2] as const)('transports six v3 events alongside legacy events in %s', encoding => {
    const game = replay();
    const events = [
      { ...eventBase, kind: 'missile_hit', missileId: 'missile-1', targetId: 'hero-R3' },
      { ...eventBase, kind: 'missile_blocked', missileId: 'missile-2', blockerId: 'wind-wall' },
      { ...eventBase, kind: 'mark_proc', markId: 'silver_bolts', sourceSeat: 'B4', targetId: 'hero-R4', stacks: 3 },
      { ...eventBase, kind: 'airborne', targetId: 'hero-R2', durationTicks: 30, heightBps: 12_500 },
      { ...eventBase, kind: 'transform', seatId: 'B1', formId: 'world_ender', active: true, gear: { id: 'blood_wings', scaleBps: 12_200 } },
      { ...eventBase, kind: 'emote', seatId: 'B1', emote: 'mastery' },
    ] satisfies ReplayEvent[];
    game.events.push(...events);
    game.frames = { encoding, chunks: game.frames.chunks.map(c => encodeReplayChunk(c.startTick, [...decodeReplayChunk(c)], encoding)) };
    const { manifest, frameData } = packMatchReplay(game);
    expect(unpackMatchReplay(JSON.parse(JSON.stringify(manifest)), frameData)).toEqual(game);
    for (const invalid of [
      { ...events[0], targetId: '' }, { ...events[1], blockerId: undefined }, { ...events[2], stacks: -1 },
      { ...events[3], durationTicks: 1.5 }, { ...events[4], active: 'ended' }, { ...events[5], emote: 'unknown' },
    ]) expect(ReplayEventSchema.safeParse(invalid).success).toBe(false);
  });
  it('round trips seed, BO5 draft, ten lineups, per-tick snapshots and signed 10-second samples', () => {
    const game = replay();
    expect(MatchReplayPackageSchema.parse(game)).toEqual(game);
    expect(ECONOMY_SAMPLE_INTERVAL_TICKS).toBe(200);
    expect(readReplaySnapshot(game.frames.chunks, 198).get(0)?.x).toBe(1200);
    expect(readReplaySnapshot(game.frames.chunks, 199).get(0)?.x).toBe(1450);
    expect(readReplaySnapshot(game.frames.chunks, 200).get(0)?.x).toBe(1450);
    expect(() => readReplaySnapshot(game.frames.chunks, 201)).toThrow(RangeError);
    for (const seed of ['01', '-1', '18446744073709551616', 12]) expect(SeedSchema.safeParse(seed).success).toBe(false);
  });
  it('survives JSON manifest transport, binary range reads and rejects truncated or overlapping payloads', () => {
    const game = replay(), { manifest, frameData } = packMatchReplay(game);
    const json = JSON.stringify(manifest);
    expect(json).not.toContain('"data":');
    expect(unpackMatchReplay(JSON.parse(json), frameData)).toEqual(game);
    expect(() => unpackMatchReplay(manifest, frameData.subarray(1))).toThrow(RangeError);
    expect(() => unpackMatchReplay(manifest, new Uint8Array(frameData.length + 1))).toThrow(RangeError);
    const chunks = manifest.frames.chunks.map(c => ({ ...c, byteOffset: 0 }));
    expect(() => unpackMatchReplay({ ...manifest, frames: { ...manifest.frames, chunks } }, frameData)).toThrow(RangeError);
  });
  it('rejects missing ticks, out-of-order events, duplicate seats, wrong BP and transposed playbooks', () => {
    const g = replay();
    const [first, second] = g.frames.chunks;
    const header = g.header, event = g.events[0]!, sample = g.economySamples[1]!;
    for (const invalid of [
      { ...g, header: { ...header, tickRateHz: 30 } }, { ...g, header: { ...header, durationTicks: 201 } },
      { ...g, header: { ...header, roster: { ...header.roster, B1: header.roster.R1 } } },
      { ...g, header: { ...header, playbooks: { blue: playbook('red'), red: playbook('blue') } } },
      { ...g, entities: g.entities.slice(1) }, { ...g, entities: [...g.entities.slice(1), g.entities[1]] },
      { ...g, frames: { ...g.frames, chunks: [first, { ...second, startTick: 199 }] } },
      { ...g, frames: { ...g.frames, chunks: [first, encodeReplayChunk(200, [[spawn(100)]])] } },
      { ...g, events: [{ ...event, tick: 201 }] }, { ...g, events: [event, { ...event, tick: 0 }] },
      { ...g, economySamples: [sample] }, { ...g, economySamples: [g.economySamples[0], { ...sample, tick: 199 }] },
      { ...g, highlights: [{ ...g.highlights[0], endTick: 201 }] },
    ]) expect(MatchReplayPackageSchema.safeParse(invalid).success).toBe(false);
  });
  it('carries objective types, tower IDs, lock timing, caster position and focus anchors', () => {
    const lock = { proposalId: 'p', initiator: 'B1', openedTick: 1, status: 'LOCKED_CONTRACT', lockedTick: 10, executeTick: 15,
      request: { kind: 'SOS', threatId: 'hero-R1', invitedSeats: ['B2'] }, responses: [{ kind: 'ACK', seatId: 'B2', readyInTicks: 2, tick: 10 }] };
    const objective = { ...eventBase, kind: 'epic_objective', monster: 'elemental_dragon', creditedSide: 'red', slayer: 'R2', stolen: true, element: 'ocean' };
    const destroyed = { ...eventBase, kind: 'structure_destroyed', structureId: 'blue-top-outer', creditedSide: 'red' };
    for (const e of [objective, destroyed, { ...eventBase, kind: 'contract_locked', contract: lock },
      ...['outer', 'inner', 'inhibitor'].map(tier => ({ ...destroyed, kind: 'turret_plate', structureId: 'blue-top-' + tier, platesRemaining: 0 })),
      { ...eventBase, kind: 'cast', seatId: 'R3', slot: 'AA', targetId: 'hero-B4' }]) expect(ReplayEventSchema.safeParse(e).success).toBe(true);
    for (const e of [{ ...objective, element: undefined }, { ...objective, creditedSide: 'blue' }, { ...destroyed, structureId: 'air-tower' },
      { ...destroyed, creditedSide: 'blue' }, { ...destroyed, kind: 'turret_plate', structureId: 'blue-nexus', platesRemaining: 3 },
      { ...destroyed, kind: 'turret_plate', structureId: 'blue-gate-1', platesRemaining: 3 },
      { ...eventBase, kind: 'inhibitor_respawn', structureId: 'blue-mid-outer' },
      { ...eventBase, kind: 'contract_locked', contract: { ...lock, lockedTick: 12 } }])
      expect(ReplayEventSchema.safeParse(e).success).toBe(false);
    expect(HighlightMarkerSchema.safeParse({ ...replay().highlights[0], startTick: 19 }).success).toBe(false);
  });
});
