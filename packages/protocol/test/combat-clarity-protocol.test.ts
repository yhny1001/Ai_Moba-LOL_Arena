import { describe, expect, it } from 'vitest';
import {
  CombatProcEventSchema, CombatProcKindSchema, HERO_STATUS_BITS, HeroStatusEventSchema, ReplayEventSchema,
  ReplayManifestSchema, REPLAY_FRAME_ENCODING_V2, RIFT_MAP_ID, SEAT_IDS,
} from '../src/index.js';
import type { CombatProcEvent, HeroStatusEvent } from '../src/index.js';
import { bySeat, familyBySeat, lockedDraft, playbook } from './fixtures.js';

const position = { x: 4800, y: 7300 };
const status: HeroStatusEvent = {
  tick: 6, position, kind: 'hero_status', seatId: 'R3', sourceSeat: 'B4',
  bits: HERO_STATUS_BITS.CHARMED | HERO_STATUS_BITS.IGNITED,
};
const proc: CombatProcEvent = {
  tick: 6, position, kind: 'combat_proc', proc: 'ignite_tick', sourceSeat: 'B4', targetId: 'hero-R3',
  origin: { x: 4700, y: 7300 }, amount: 21, damageType: 'true',
};

describe('combat presentation in the manifest event stream', () => {
  it('uses one distinct bit per status and transports changes including a clear', () => {
    expect(Object.values(HERO_STATUS_BITS)).toEqual(Array.from({ length: 23 }, (_, i) => 2 ** i));
    for (const bits of [0, status.bits, HERO_STATUS_BITS.ROLLING_SNOWBALL, (1 << 23) - 1]) {
      const event = { ...status, bits };
      expect(HeroStatusEventSchema.parse(event)).toEqual(event);
      expect(ReplayEventSchema.parse(event)).toEqual(event);
    }
  });

  it('accepts each proc with optional impact details and rejects malformed events', () => {
    for (const kind of CombatProcKindSchema.options) {
      const minimal = { kind: 'combat_proc', proc: kind, tick: 0, position, sourceSeat: 'B1' };
      expect(CombatProcEventSchema.parse(minimal)).toEqual(minimal);
      expect(ReplayEventSchema.parse({ ...proc, proc: kind })).toEqual({ ...proc, proc: kind });
    }
    for (const event of [
      { ...status, bits: -1 }, { ...status, bits: 1.5 }, { ...status, seatId: 'B6' }, { ...status, extra: 0 },
      { ...proc, proc: 'unknown' }, { ...proc, sourceSeat: undefined }, { ...proc, amount: -1 },
      { ...proc, damageType: 'fire' }, { ...proc, origin: { x: -1, y: 0 } }, { ...proc, extra: 1 },
    ]) expect(ReplayEventSchema.safeParse(event).success).toBe(false);
  });

  it('reads legacy manifests and carries new events without changing frame offsets or encoding', () => {
    const draft = lockedDraft();
    const legacy = {
      header: {
        version: 1, mapId: RIFT_MAP_ID, tickRateHz: 20, matchId: 'clarity', catalogVersion: 'test',
        seed: '1', durationTicks: 10, winner: 'blue', draft,
        roster: bySeat(seat => ({ family: familyBySeat[seat], modelId: 'test', workspaceVersion: 'v1',
          championId: draft.assignments[seat].championId })),
        playbooks: { blue: playbook('blue'), red: playbook('red') },
      },
      entities: SEAT_IDS.map(seatId => ({ id: 'hero-' + seatId, kind: 'hero', seatId })),
      events: [
        { kind: 'cast', tick: 5, position, seatId: 'B4', slot: 'E' },
        { kind: 'mark_proc', tick: 5, position, sourceSeat: 'B4', targetId: 'hero-R3', markId: 'fiora_vital', stacks: 0 },
      ],
      economySamples: [{ tick: 0, goldDiff: 0, experienceDiff: 0 }], highlights: [],
      frames: { encoding: REPLAY_FRAME_ENCODING_V2, chunks: [{ startTick: 0, tickCount: 11, byteOffset: 0, byteLength: 120 }] },
    };
    expect(ReplayManifestSchema.parse(legacy)).toEqual(legacy);
    const recorded = { ...legacy, events: [...legacy.events, status, proc] };
    expect(ReplayManifestSchema.parse(recorded)).toEqual(recorded);
  });
});
