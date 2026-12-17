import type { z } from 'zod';
import { describe, expect, it } from 'vitest';
import {
  BatchScrimTelemetrySchema, CS_SAMPLE_TICK, DEATH_TRACE_TICKS, DeathTraceSchema, hitRate, MatchScrimTelemetrySchema,
  ScrimGenerationRecordSchema, ScrimTelemetryReportSchema, sideOf,
} from '../src/index.js';
import { bySeat } from './fixtures.js';

const metrics = {
  missedCs: { mistimedAttack: 3, outOfRange: 1, alliedMinion: 2, tower: 1, contested: 0, deadOrRecalled: 2 }, laneTradeNetHp: -24,
  skillHitRateBySlot: { Q: { hits: 2, attempts: 5 }, W: { hits: 0, attempts: 2 }, E: { hits: 1, attempts: 1 }, R: { hits: 0, attempts: 0 } },
  hookExposure: { hits: 2, attempts: 4 }, redCircleExposure: { hits: 0, attempts: 4 },
  comms: { proposalsSent: 3, sosSent: 1, invitationsReceived: 3, acksSent: 1, acksReceived: 2, rejectsReceived: 1,
    rejectsSent: { LOW_HP_MP: 1, SKILL_ON_CD: 0, WAVE_TRAPPED: 1, DANGER_FOG: 0, LANE_PRIORITY: 0, OBJECTIVE_CONFLICT: 0, BETTER_OPTION: 0 },
    contractsLocked: 2, proposalsTimedOut: 1,
    pingsSent: { ENEMY_MISSING: 1, SUMMONER_DOWN: 0, DANGER: 1, ON_MY_WAY: 0, RETREAT: 0, VISION_HERE: 0, PLAN: 1, ASSIST_ME: 0 },
    pingsDropped: 0, countersSent: 0 },
  cpu: { steps: 500, averageMs: 0.38, peakMs: 10.3, timeoutCount: 1 },
};
const death: z.infer<typeof DeathTraceSchema> = {
  deathTick: 90, killer: null, lastCast: 'E', unusedSummoners: ['flash'], unusedActiveItems: ['zhonya_hourglass'],
  trajectory: [10, 58, 90].map(tick => ({ tick, position: { x: 400 + tick, y: 1200 }, hp: 90 - tick })),
};
function match(): z.infer<typeof MatchScrimTelemetrySchema> {
  return { scope: 'match', campaignId: 'scrim', generation: 0, matchId: 'scrim-1', durationTicks: CS_SAMPLE_TICK, winner: 'blue',
    seats: bySeat(seat => ({ ...metrics, trainingSeat: seat, championId: 'prism', version: 'v0', csAt10Min: 80, deathTraces: [death],
      faults: [{ tick: 100, kind: 'timeout', elapsedMs: 10.3, stack: 'onTick at index.js:2' }] })) };
}
function batch(): z.infer<typeof BatchScrimTelemetrySchema> {
  return { scope: 'batch', campaignId: 'scrim', batchId: 'batch-0', generation: 0, matchIds: ['scrim-1'],
    seats: bySeat(seat => {
      const wins = sideOf(seat) === 'blue' ? 1 : 0;
      return { ...metrics, wins, losses: 1 - wins, csAt10Min: { total: 80, samples: 1 }, deaths: 1,
        heroProficiency: [{ championId: 'prism', games: 1, wins, csDiffAt10Total: -2 }] };
    }) };
}

describe('scrim telemetry and persistent generations', () => {
  it('preserves the 10-minute sample, four-second death trail, misses, response reasons, hit denominators and measured CPU overruns', () => {
    const game = match();
    expect(CS_SAMPLE_TICK).toBe(12000); expect(DEATH_TRACE_TICKS).toBe(80);
    expect(ScrimTelemetryReportSchema.parse(game)).toEqual(game);
    expect(hitRate(metrics.skillHitRateBySlot.Q)).toBe(0.4);
    expect(hitRate(metrics.skillHitRateBySlot.R)).toBeNull();
    expect(hitRate(metrics.redCircleExposure)).toBe(0);
    const early = { ...game, durationTicks: 11999, seats: bySeat(id => ({ ...game.seats[id], csAt10Min: null })) };
    expect(MatchScrimTelemetrySchema.safeParse(early).success).toBe(true);
    expect(MatchScrimTelemetrySchema.safeParse({ ...early, durationTicks: CS_SAMPLE_TICK }).success).toBe(false);
    for (const fields of [
      { csAt10Min: -1 }, { trainingSeat: 'B2' }, { faults: [] }, { deathTraces: [{ ...death, killer: 'B3' }] },
      { deathTraces: [{ ...death, deathTick: 91 }] }, { deathTraces: [{ ...death, unusedActiveItems: ['long_sword'] }] }, { faults: [{ ...game.seats.B1.faults[0], tick: 12001 }] },
      { deathTraces: [{ ...death, trajectory: [{ ...death.trajectory[0], tick: 9 }, ...death.trajectory.slice(1)] }] },
      { hookExposure: { hits: 5, attempts: 2 } }, { cpu: { ...metrics.cpu, averageMs: 11 } },
      { comms: { ...metrics.comms, acksSent: 4 } },
    ]) expect(MatchScrimTelemetrySchema.safeParse({ ...game, seats: { ...game.seats, B1: { ...game.seats.B1, ...fields } } }).success).toBe(false);
  });
  it('keys batch totals by training seat and checks wins and pooling denominators', () => {
    const report = batch();
    expect(ScrimTelemetryReportSchema.parse(report)).toEqual(report);
    expect(BatchScrimTelemetrySchema.safeParse({ ...report, matchIds: ['scrim-1', 'scrim-1'] }).success).toBe(false);
    for (const fields of [{ wins: 2 }, { csAt10Min: { total: 80, samples: 0 } }, { heroProficiency: [] },
      { wins: 0, losses: 1, heroProficiency: [{ ...report.seats.B1.heroProficiency[0], wins: 0 }] }])
      expect(BatchScrimTelemetrySchema.safeParse({ ...report, seats: { ...report.seats, B1: { ...report.seats.B1, ...fields } } }).success).toBe(false);
  });
  it('links an initial snapshot and a following file diff to the generating batch, including losing seats', () => {
    const initial = { generation: 0, campaignId: 'scrim', previousGeneration: null, provider: 'stub', evaluation: null,
      seats: bySeat(() => ({ previousVersion: null, version: 'v0', summary: 'Initial workspace', expression: 'normal', changedFiles: [] })) };
    expect(ScrimGenerationRecordSchema.parse(initial)).toEqual(initial);
    const next = { ...initial, generation: 1, previousGeneration: 0, evaluation: batch(), seats: bySeat(() => ({
      previousVersion: 'v0', version: 'v1', summary: 'Adjust hook timing', expression: 'think',
      changedFiles: [{ kind: 'modify', path: 'heroes/hook.js', unifiedDiff: '@@ -1 +1 @@\n-fire(2)\n+fire(3)' }],
    })) };
    expect(ScrimGenerationRecordSchema.parse(next)).toEqual(next);
    for (const invalid of [
      { ...next, previousGeneration: 1 }, { ...next, evaluation: null }, { ...next, evaluation: { ...batch(), campaignId: 'another' } },
      { ...next, seats: { ...next.seats, B1: { ...next.seats.B1, changedFiles: [{ ...next.seats.B1.changedFiles[0], path: '../outside.js' }] } } },
      { ...initial, previousGeneration: 0 },
    ]) expect(ScrimGenerationRecordSchema.safeParse(invalid).success).toBe(false);
    const legacySeat = {
      ...next.evaluation.seats.B1,
      comms: {
        proposalsSent: 3, sosSent: 1, invitationsReceived: 3, acksSent: 1, acksReceived: 2, rejectsReceived: 1,
        rejectsSent: { LOW_HP_MP: 1, SKILL_ON_CD: 0, WAVE_TRAPPED: 1, DANGER_FOG: 0 },
        contractsLocked: 2, proposalsTimedOut: 1,
      },
    };
    const parsedLegacy = BatchScrimTelemetrySchema.parse({
      ...next.evaluation,
      seats: { ...next.evaluation.seats, B1: legacySeat },
    });
    expect(parsedLegacy.seats.B1.comms.rejectsSent.LANE_PRIORITY).toBe(0);
    expect(parsedLegacy.seats.B1.comms.pingsDropped).toBe(0);
    expect(parsedLegacy.seats.B1.comms.countersSent).toBe(0);
  });
});
