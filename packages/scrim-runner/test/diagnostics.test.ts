import { expect, it } from 'vitest';
import { MatchScrimTelemetrySchema, RIFT_MAP_SPEC, SEAT_IDS } from '@arena/protocol';
import type { ReplayEvent, SeatId } from '@arena/protocol';
import { DeterministicMockRiftSimulator, matchDiagnostics, sumCombatMetrics } from '../src/index.js';
import { opponent } from '../src/common.js';
import { formatCombatFeedback } from '../../../scripts/s16-benchmark.js';
import { request } from './helpers.js';

it('attributes replay evidence to the physical seat before mapping to training seats', async () => {
  const { replay, telemetry } = new DeterministicMockRiftSimulator().runMatch({ ...await request(), recordReplay: true });
  const report = MatchScrimTelemetrySchema.parse(telemetry);
  for (const seat of SEAT_IDS) report.seats[seat].trainingSeat = opponent(seat);
  const position = RIFT_MAP_SPEC.pits.baron.center;
  const intent = (seatId: SeatId, tick: number, intentTag: string, dx = 0): ReplayEvent =>
    ({ kind: 'intent', seatId, tick, intentTag, position: { ...position, x: position.x + dx } });
  const cast = (seatId: SeatId, tick: number, slot: 'AA' | 'R'): ReplayEvent =>
    ({ kind: 'cast', seatId, tick, slot, position, targetId: 'baron' });
  const interrupted = (tick: number, duration: number, reason: 'move' | 'cast' | 'control' | 'death'): ReplayEvent =>
    ({ kind: 'channel_interrupted', seatId: 'B2', tick, startedTick: tick - duration, reason, position, slot: 'R' });
  const events: ReplayEvent[] = [
    intent('B2', 0, '争夺史诗资源'), intent('B3', 0, '等待队友'), intent('B4', 0, '龙坑'),
    intent('B2', 10, '推线', 1400), intent('B3', 10, '龙坑'), intent('B4', 10, '脱战补给', 1401),
    intent('B2', 45, '争夺史诗资源'), intent('B3', 46, '等待队友'), intent('B4', 46, '龙坑'),
    intent('B5', 50, '推线'), intent('B5', 51, '龙坑', 1401), intent('B5', 52, '推线'),
    intent('B1', 60, 'avoid dragon pit'), intent('B1', 70, '推线'), intent('B1', 80, 'avoid dragon pit'),
    interrupted(100, 2, 'move'), interrupted(110, 1, 'cast'), interrupted(120, 1, 'control'),
    interrupted(130, 2, 'death'), interrupted(140, 3, 'move'),
    cast('B2', 23999, 'AA'), cast('B2', 24000, 'AA'), cast('R4', 24001, 'AA'),
    cast('B4', 24160, 'R'), cast('B2', 24321, 'R'),
    { kind: 'epic_objective', tick: 24322, position, monster: 'baron', slayer: 'B4', creditedSide: 'blue',
      stolen: false, outOfRangeReadySmite: ['B2','R2'] },
  ];
  const data = {events, economySamples: []};
  const modern = matchDiagnostics(report, {...data, header: {...replay!.header, combatTelemetryVersion: 1}});
  expect(modern.R2).toMatchObject({ physicalSeat: 'B2', intentPingPongs: 1, pitOscillations: 1, teamBaronBouts: 2,
    earlyUltSelfCancels: 2, missedSmiteInPit: 1, ultCasts: 1, baronKills: 0, teamEpics: { allied: { barons: 1 } } });
  expect(modern.R1).toMatchObject({intentPingPongs: 1, pitOscillations: 0});
  expect(modern.R3.intentPingPongs).toBe(0);
  expect(modern.R5).toMatchObject({intentPingPongs: 1, pitOscillations: 0});
  expect(modern.B2).toMatchObject({teamBaronBouts: 1, missedSmiteInPit: 1, earlyUltSelfCancels: 0});
  expect(modern.R4.baronKills).toBe(1);
  const legacy = matchDiagnostics(report, data);
  const debrief = formatCombatFeedback([modern.R2, modern.R2]);
  expect(debrief).toContain('teamBaronBouts=4, teamBaronKills=2');
  expect(debrief).toContain('earlyUltSelfCancels=4');
  expect(formatCombatFeedback([modern.R2, legacy.R2])).toContain('earlyUltSelfCancels=n/a');
  expect(legacy.R2.earlyUltSelfCancels).toBeUndefined();
  expect(legacy.R2.missedSmiteInPit).toBeUndefined();
  expect(sumCombatMetrics([modern.R2, legacy.R2])).toMatchObject({ teamBaronBouts: 4, ultCasts: 2 });
  expect(sumCombatMetrics([modern.R2, legacy.R2]).missedSmiteInPit).toBeUndefined();
  expect(sumCombatMetrics([modern.R2, matchDiagnostics(report).R2])).toEqual({});
});

it('tracks combat active-item casts (excluding potions/wards) plus riftElement and dragonSoul', async () => {
  const { replay, telemetry } = new DeterministicMockRiftSimulator().runMatch({ ...await request(), recordReplay: true });
  const report = MatchScrimTelemetrySchema.parse(telemetry);
  const pos = RIFT_MAP_SPEC.pits.dragon.center;
  const events: ReplayEvent[] = [
    { kind: 'cast', seatId: 'B3', tick: 1000, slot: 'ITEM_ACTIVE', position: pos, itemId: 'zhonya_hourglass' },
    { kind: 'cast', seatId: 'B3', tick: 3500, slot: 'ITEM_ACTIVE', position: pos, itemId: 'zhonya_hourglass' },
    { kind: 'cast', seatId: 'B3', tick: 3600, slot: 'ITEM_ACTIVE', position: pos, itemId: 'refillable_potion' },
    { kind: 'cast', seatId: 'B5', tick: 3700, slot: 'ITEM_ACTIVE', position: pos, itemId: 'locket' },
    { kind: 'cast', seatId: 'B5', tick: 3800, slot: 'ITEM_ACTIVE', position: pos, itemId: 'bounty_of_worlds' },
    { kind: 'epic_objective', tick: 14000, position: pos, monster: 'elemental_dragon', slayer: 'B2', creditedSide: 'blue',
      stolen: false, element: 'hextech', riftElement: 'hextech' },
    { kind: 'epic_objective', tick: 28000, position: pos, monster: 'elemental_dragon', slayer: 'B2', creditedSide: 'blue',
      stolen: false, element: 'hextech', soulElement: 'hextech' },
  ];
  const diag = matchDiagnostics(report, { events, economySamples: [], header: replay!.header });
  expect(diag.B3.combatActiveItemCasts).toEqual({ zhonya_hourglass: 2 });
  expect(diag.B5.combatActiveItemCasts).toEqual({ locket: 1 });
  expect(diag.B1.riftElement).toBe('hextech');
  expect(diag.B1.dragonSoul).toEqual({ side: 'blue', element: 'hextech' });
});
