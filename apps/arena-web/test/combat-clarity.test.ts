import { InstancedMesh } from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  encodeReplayChunk,
  HERO_STATUS_BITS as B,
  packMatchReplay,
  SEAT_IDS,
  type CombatProcEvent,
  type MatchReplayPackage,
  type ReplayEvent,
  type ReplayFrameChange,
  type ReplayFrameState,
  type SeatId,
  type SummonerSpell,
} from '@arena/protocol';
import { bySeat, CATALOG, resolveChampion } from '../src/data/catalog.js';
import { ReplayIndex } from '../src/services/replayIndex.js';
import { unpackStageReplay } from '../src/services/stageReplay.js';
import { BroadcastAudioTrack } from '../src/stage/audio.js';
import { CombatCues } from '../src/stage/combatCues.js';
import { synthesizeCue } from '../src/stage/designedSound.js';
import { procedural } from '../src/stage/soundscape.js';
import { TacticalCommsFx } from '../src/stage/effects.js';
import { StagePresentation } from '../src/stage/stagePresentation.js';
import { StageAudioBridge } from '../src/stage/stageAudioBridge.js';
import { BroadcastClock } from '../src/stage/timeline.js';
import { cast, center, makeM1Fixture } from './m1-replay-fixture.js';
import { MockContext } from './webAudioMock.js';

const base = makeM1Fixture().replay;
const spells: Partial<Record<SeatId, readonly [SummonerSpell, SummonerSpell]>> = {
  B1: ['ghost', 'ignite'],
  B2: ['exhaust', 'teleport'],
  R3: ['flash', 'cleanse'],
};
type Change = [number, SeatId, Partial<ReplayFrameState>];
const status = (tick: number, seatId: SeatId, bits: number): ReplayEvent => ({
  kind: 'hero_status',
  tick,
  position: center,
  seatId,
  bits,
});
const proc = (
  tick: number,
  name: CombatProcEvent['proc'],
  targetId: SeatId,
  amount: number,
  damageType: CombatProcEvent['damageType'] = 'magic',
): CombatProcEvent => ({
  kind: 'combat_proc',
  tick,
  sourceSeat: 'B3',
  position: { x: 9000 + SEAT_IDS.indexOf(targetId), y: 8000 },
  proc: name,
  targetId,
  amount,
  damageType,
});
function fixture(
  events: ReplayEvent[],
  changes: Change[] = [],
  projectiles: MatchReplayPackage['entities'] = [],
  roster = base.header.roster,
) {
  const states = bySeat((_, i): ReplayFrameState => ({
    x: 8000 + i * 30,
    y: 8000,
    hp: 1000,
    mana: 100,
    shield: 0,
    pose: 'idle',
    headingDeg: 0,
  }));
  const chunks = [0, 20].map((start, i) => {
    const end = i === 0 ? 19 : 220;
    const frames: ReplayFrameChange[][] = [];
    for (let tick = start; tick <= end; tick++) {
      const frame: ReplayFrameChange[] = [];
      for (const [t, seat, state] of changes)
        if (tick === t) {
          states[seat] = { ...states[seat], ...state };
          if (tick !== start) frame.push({ kind: 'update', entity: SEAT_IDS.indexOf(seat), state });
        }
      if (tick === start) SEAT_IDS.forEach((id, entity) => frame.push({ kind: 'spawn', entity, state: states[id] }));
      frames.push(frame);
    }
    return encodeReplayChunk(start, frames);
  });
  const assignments = bySeat((seat) => ({
    ...base.header.draft.assignments[seat],
    championId: roster[seat].championId,
    summonerSpells: spells[seat] ?? base.header.draft.assignments[seat].summonerSpells,
  }));
  const selections = base.header.draft.selections.map((row) => {
    const owner = SEAT_IDS.find((seat) => base.header.roster[seat].championId === row.championId);
    return owner ? { ...row, championId: roster[owner].championId } : row;
  });
  const packed = packMatchReplay({
    highlights: [],
    economySamples: [0, 200].map((tick) => ({ tick, goldDiff: 0, experienceDiff: 0 })),
    header: { ...base.header, roster, durationTicks: 220, draft: { ...base.header.draft, selections, assignments } },
    entities: [...base.entities.slice(0, 10), ...projectiles],
    events: events.sort((a, b) => a.tick - b.tick),
    frames: { ...base.frames, chunks },
  });
  return new ReplayIndex(unpackStageReplay(packed.manifest, packed.frameData));
}
function numbers(index: ReplayIndex, tick: number) {
  const cues = new CombatCues(
    index,
    bySeat(() => 1000),
  );
  return cues.numbers(tick, cues.sample(tick).impacts);
}

describe('combat status in the spectator replay', () => {
  it('uses recorded transitions across seats, including empty histories, cleanse and death', () => {
    const mask = B.IGNITED | B.EXHAUSTED | B.CHARMED | B.ROOTED;
    const index = fixture(
      [
        status(2, 'R2', mask),
        status(2, 'B3', B.GHOSTED),
        cast(4, 'B1', 'SUMMONER_2', 'R4'),
        cast(8, 'R3', 'SUMMONER_2'),
        status(3, 'R3', B.IGNITED),
        status(8, 'R3', 0),
      ],
      [[9, 'R2', { hp: 0, pose: 'dead' }]],
    );
    expect(index.heroStatusAt('R2', 1)).toBe(0);
    expect(index.heroStatusAt('R2', 8)).toBe(mask);
    expect(index.heroStatusAt('B3', 8)).toBe(B.GHOSTED);
    expect(index.heroStatusAt('R4', 8)).toBe(0);
    expect(index.heroStatusAt('R3', 7)).toBe(B.IGNITED);
    expect(index.heroStatusAt('R3', 8)).toBe(0);
    expect(index.heroStatusAt('R2', 9)).toBe(0);
  });

  it('reconstructs both summoner slots, final ignite damage, channel and airborne boundaries', () => {
    const index = fixture(
      [
        cast(2, 'B1', 'SUMMONER_1'),
        cast(3, 'B1', 'SUMMONER_2', 'R1'),
        cast(4, 'B2', 'SUMMONER_1', 'R4'),
        cast(6, 'B2', 'SUMMONER_2'),
        { kind: 'airborne', tick: 10, targetId: 'R5', position: center, durationTicks: 4, heightBps: 10000 },
      ],
      [
        [6, 'B2', { pose: 'channel' }],
        [9, 'B2', { pose: 'move' }],
        [14, 'B2', { pose: 'channel' }],
        [103, 'R1', { hp: 979 }],
        [15, 'R5', { pose: 'stunned' }],
      ],
    );
    for (const [seat, end, bit] of [
      ['B1', 202, B.GHOSTED],
      ['R1', 103, B.IGNITED],
      ['R4', 64, B.EXHAUSTED],
      ['R5', 14, B.AIRBORNE],
      ['B2', 9, B.TELEPORTING],
    ] as const) {
      expect(index.heroStatusAt(seat, end - 1) & bit).toBe(bit);
      expect(index.heroStatusAt(seat, end) & bit).toBe(0);
    }
    expect(index.heroStatusAt('B2', 14) & B.TELEPORTING).toBe(0);
    expect(index.heroStatusAt('R5', 15)).toBe(B.STUNNED);
    expect(numbers(index, 103)).toContainEqual(
      expect.objectContaining({ amount: 21, procTag: 'ignite', damageStyle: 'true' }),
    );
  });

  it.each([
    ['ahri', 'E', B.CHARMED],
    ['lux', 'Q', B.ROOTED],
  ] as const)('requires recorded enemy missile contact for %s %s', (champion, slot, bit) => {
    const owner: SeatId = champion === 'lux' ? 'B5' : 'B3';
    const roster = bySeat((seat) =>
      seat === owner ? { ...base.header.roster[seat], championId: champion } : base.header.roster[seat],
    );
    const skill = resolveChampion(champion, [])!.kit[slot];
    const shot = skill.primitives.find((p) => p.id === 'P01' || p.id === 'P02')!;
    const missile = {
      kind: 'skillshot' as const,
      id: 'recorded-shot',
      owner,
      primitiveId: shot.id,
      geometry: {
        shape: 'line' as const,
        origin: center,
        direction: { x: 1, y: 0 },
        width: shot.width,
        range: shot.range,
      },
    };
    const index = fixture(
      [
        cast(3, owner, slot, 'R1'),
        { kind: 'missile_hit', tick: 8, position: center, missileId: missile.id, targetId: 'R2' },
      ],
      [],
      [missile],
      roster,
    );
    expect(index.heroStatusAt('R1', 8)).toBe(0);
    expect(index.heroStatusAt('R2', 7)).toBe(0);
    expect(index.heroStatusAt('R2', 8)).toBe(bit);
  });

  it.each(['quicksilver_sash', 'mercurial_scimitar'] as const)('removes legacy ignite with %s', (itemId) => {
    const index = fixture(
      [
        cast(2, 'B1', 'SUMMONER_2', 'R3'),
        { kind: 'cast', tick: 22, position: center, seatId: 'R3', slot: 'ITEM_ACTIVE', itemId },
      ],
      [
        [22, 'R3', { hp: 979 }],
        [42, 'R3', { hp: 958 }],
      ],
    );
    expect(index.heroStatusAt('R3', 21) & B.IGNITED).toBe(B.IGNITED);
    for (const tick of [22, 42]) {
      expect(index.heroStatusAt('R3', tick)).toBe(0);
      expect(numbers(index, tick).filter((n) => n.procTag === 'ignite')).toEqual([]);
    }
  });

  it.each([
    [9, false],
    [10, true],
    [110, true],
    [111, false],
  ] as const)('classifies a legacy ignite pulse of %i damage', (amount, tagged) => {
    const index = fixture([cast(2, 'B1', 'SUMMONER_2', 'R1')], [[22, 'R1', { hp: 1000 - amount }]]);
    const burns = numbers(index, 22).filter((n) => n.procTag === 'ignite');
    expect(burns.map((n) => [n.kind, n.amount, n.damageStyle])).toEqual(tagged ? [['damage', amount, 'true']] : []);
  });

  it('ends legacy effects at cleanse or death even after respawn', () => {
    const index = fixture(
      [
        cast(2, 'B1', 'SUMMONER_2', 'R3'),
        cast(22, 'R3', 'SUMMONER_2'),
        cast(4, 'B2', 'SUMMONER_1', 'R4'),
        { kind: 'kill', tick: 10, position: center, killer: 'B2', victim: 'R4', assists: [], streak: 1 },
      ],
      [
        [22, 'R3', { hp: 979 }],
        [10, 'R4', { hp: 0, pose: 'dead' }],
        [18, 'R4', { hp: 1000, pose: 'idle' }],
      ],
    );
    expect(index.heroStatusAt('R3', 21) & B.IGNITED).toBe(B.IGNITED);
    expect(index.heroStatusAt('R3', 22)).toBe(0);
    expect(numbers(index, 22).filter((n) => n.procTag === 'ignite')).toEqual([]);
    expect(index.heroStatusAt('R4', 9)).toBe(B.EXHAUSTED);
    expect(index.heroStatusAt('R4', 18)).toBe(0);
  });
});

it('reconciles target-specific proc and frame damage across an opening keyframe', () => {
  const index = fixture(
    [
      proc(19, 'ignite_tick', 'R1', 21, 'true'),
      proc(20, 'scorch', 'R2', 16),
      proc(20, 'electrocute', 'R2', 68),
      proc(20, 'electrocute', 'R4', 68),
      proc(20, 'triumph', 'B3', 46, 'heal'),
      { ...proc(20, 'fleet_footwork', 'B2', 32, 'heal'), sourceSeat: 'B2' },
    ],
    [
      [19, 'R1', { hp: 979 }],
      [20, 'R2', { hp: 916 }],
      [20, 'R4', { hp: 832 }],
      [0, 'B3', { hp: 800 }],
      [20, 'B3', { hp: 846 }],
      [0, 'B2', { hp: 900 }],
      [20, 'B2', { hp: 932 }],
    ],
  );
  const rows = numbers(index, 20);
  expect(
    rows
      .filter((n) => n.kind === 'damage')
      .map((n) => n.amount)
      .sort((a, b) => a - b),
  ).toEqual([16, 21, 68, 68, 100]);
  for (const [amount, procTag, damageStyle, major] of [
    [21, 'ignite', 'true', false],
    [16, 'rune', 'magic', false],
    [68, 'keystone', 'magic', true],
  ] as const)
    expect(rows).toContainEqual(expect.objectContaining({ amount, procTag, damageStyle, major }));
  expect(new Set(rows.map((n) => n.id)).size).toBe(rows.length);
  expect(rows.filter((n) => n.kind === 'heal')).toEqual([
    expect.objectContaining({ amount: 46, procTag: 'rune', major: false }),
    expect.objectContaining({ amount: 32, procTag: 'keystone', major: true }),
  ]);
});

it('plays spatial audio on (from,to], one charm onset and one centered blast per area proc', () => {
  const events: ReplayEvent[] = [
    cast(5, 'B1', 'SUMMONER_1'),
    proc(6, 'ignite_tick', 'R5', 21, 'true'),
    proc(7, 'electrocute', 'R3', 68),
    status(6, 'R3', B.CHARMED),
    status(7, 'R3', B.CHARMED | B.ROOTED),
  ];
  for (const [tick, name] of [
    [8, 'arcane_comet'],
    [9, 'aftershock_burst'],
  ] as const) {
    events.push(
      { kind: 'combat_proc', sourceSeat: 'B3', tick, proc: name, position: center },
      proc(tick, name, 'R1', 40),
      proc(tick, name, 'R5', 40),
    );
  }
  const index = fixture(events);
  const sound = {
    muted: false,
    playGlobal: vi.fn(),
    playCombat: vi.fn(),
    setRiftElement: vi.fn(),
    setTeamfightIntensity: vi.fn(),
    triggerHitstopDuck: vi.fn(),
  };
  const bridge = new StageAudioBridge(
    index,
    bySeat(() => CATALOG[0]!),
    sound,
    new BroadcastAudioTrack(index),
  );
  const clock = new BroadcastClock(220, []);
  const view = {
    cameraMode: 'auto' as const,
    cameraDist: 10,
    viewportCombatHeat: 0,
    impacts: [],
    transitions: [],
    projectViewport: ({ x, y }: typeof center) => ({ ndcX: x / 16000, ndcY: y / 16000, inFront: true, inView: true }),
  };
  for (const [from, to] of [
    [4, 6],
    [6, 8],
    [8, 9],
  ] as const)
    bridge.advance(from, to, view, clock, false, to * 50);
  const audio = sound.playCombat.mock.calls;
  expect(audio.map(([cue]) => cue).sort()).toEqual(
    ['summoner_ghost', 'ignite_tick', 'rune_electrocute', 'charm_proc', 'rune_comet', 'rune_aftershock'].sort(),
  );
  for (const cue of ['rune_comet', 'rune_aftershock', 'charm_proc'])
    expect(audio.find(([name]) => name === cue)?.[1]).toMatchObject({ ndcX: 0.5, ndcY: 0.5, inFront: true });
  for (const [cue, target] of [
    ['ignite_tick', 'R5'],
    ['rune_electrocute', 'R3'],
  ] as const)
    expect(audio.find(([name]) => name === cue)?.[1]).toMatchObject({
      ndcX: (9000 + SEAT_IDS.indexOf(target)) / 16000,
    });
});

it.each([
  'summoner_ghost',
  'ignite_tick',
  'teleport_land',
  'charm_proc',
  'rune_electrocute',
  'rune_comet',
  'rune_aftershock',
  'rune_grasp',
  'rune_pta',
  'rune_harvest',
  'rune_scorch',
  'rune_demolish',
] as const)('synthesizes audible PCM and procedural AudioBuffer for %s', (cue) => {
  const ctx = new MockContext() as unknown as AudioContext;
  for (const pcm of [synthesizeCue(cue), procedural(ctx, cue).getChannelData(0)]) {
    expect(pcm.length).toBeGreaterThan(1000);
    expect(pcm.reduce((sum, v) => sum + v * v, 0) / pcm.length).toBeGreaterThan(0.0001);
  }
});

it('projects status priority and badges and clears persistent meshes on the recorded tick', () => {
  const index = fixture([
    status(2, 'R4', B.IGNITED | B.GRIEVOUS | B.EXHAUSTED | B.CHARMED | B.ROOTED),
    status(2, 'B2', B.STUNNED),
    status(2, 'R3', B.AIRBORNE),
    status(15, 'R4', 0),
  ]);
  const champions = bySeat(() => CATALOG[0]!);
  const stage = new StagePresentation(index, champions);
  const effects = new TacticalCommsFx();
  const count = (name: string) => (effects.root.getObjectByName(name) as InstancedMesh).count;
  try {
    for (const tick of [2, 14, 15]) {
      const states = index.frame(tick);
      const sample = stage.sample(tick, 1 / 60, 'aerial', 'B1', states, 1280, 720);
      const vitals = sample.overlay.vitals.R4;
      expect(sample.overlay.vitals.B2).toMatchObject({ cc: { kind: 'stunned' }, stunned: true });
      expect(sample.overlay.vitals.R3).toMatchObject({ cc: { kind: 'airborne' }, stunned: true });
      expect(vitals.stunned).toBe(false);
      effects.update(index, tick, states, champions, [], []);
      if (tick < 15) {
        expect(vitals.cc).toEqual({ kind: 'charmed', label: '魅惑' });
        expect(vitals.statusBadges).toEqual(['ignite', 'exhaust']);
        expect(count('heart')).toBeGreaterThan(0);
        expect(count('crystal')).toBeGreaterThan(0);
      } else {
        expect(vitals.cc).toBeUndefined();
        expect(vitals.statusBadges).toEqual([]);
        expect(count('heart')).toBe(0);
        expect(count('crystal')).toBe(0);
      }
    }
  } finally {
    effects.dispose();
  }
});
