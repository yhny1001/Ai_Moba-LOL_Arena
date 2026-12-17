import { z } from 'zod';
import {
  ChampionIdSchema, CountSchema, distinct, IdSchema, MapPointSchema, SEAT_IDS, SeatIdSchema, sideOf, SideSchema,
  SkillSlotSchema, SummonerSpellSchema, TickSchema, TICK_RATE_HZ,
} from './ids.js';
import type { DeepReadonly } from './ids.js';
import { ExpressionSchema } from './families.js';
import { PingKindSchema } from './comms.js';
import { INVENTORY_SLOTS, ITEM_CATALOG, ItemIdSchema } from './items.js';
import { CastSlotSchema } from './sdk-and-comms.js';

export const CS_SAMPLE_TICK = 10 * 60 * TICK_RATE_HZ;
export const DEATH_TRACE_TICKS = 4 * TICK_RATE_HZ;
const ms = z.number().nonnegative();
/** Retain denominators so batches can pool attempts instead of averaging percentages. */
export const HitRateSchema = z.strictObject({ hits: CountSchema, attempts: CountSchema }).refine(c => c.hits <= c.attempts, 'Hits exceed attempts');
export function hitRate(c: z.infer<typeof HitRateSchema>): number | null { return c.attempts ? c.hits / c.attempts : null; }
export const MissedCsSchema = z.strictObject({
  mistimedAttack: CountSchema, outOfRange: CountSchema, alliedMinion: CountSchema, tower: CountSchema,
  contested: CountSchema, deadOrRecalled: CountSchema,
});
const defaultPingsSent = (): Record<z.infer<typeof PingKindSchema>, number> => ({
  ENEMY_MISSING: 0, SUMMONER_DOWN: 0, DANGER: 0, ON_MY_WAY: 0,
  RETREAT: 0, VISION_HERE: 0, PLAN: 0, ASSIST_ME: 0,
});
const RejectCountsSchema = z.strictObject({
  LOW_HP_MP: CountSchema,
  SKILL_ON_CD: CountSchema,
  WAVE_TRAPPED: CountSchema,
  DANGER_FOG: CountSchema,
  LANE_PRIORITY: CountSchema.default(0),
  OBJECTIVE_CONFLICT: CountSchema.default(0),
  BETTER_OPTION: CountSchema.default(0),
});
export const CommsBillSchema = z.strictObject({
  proposalsSent: CountSchema, sosSent: CountSchema, invitationsReceived: CountSchema, acksSent: CountSchema,
  rejectsSent: RejectCountsSchema, acksReceived: CountSchema, rejectsReceived: CountSchema,
  contractsLocked: CountSchema, proposalsTimedOut: CountSchema,
  pingsSent: z.record(PingKindSchema, CountSchema).default(defaultPingsSent),
  pingsDropped: CountSchema.default(0),
  countersSent: CountSchema.default(0),
}).refine(b => b.acksSent + Object.values(b.rejectsSent).reduce((sum, n) => sum + n, 0) <= b.invitationsReceived,
  'More replies than invitations');
export type CommsBill = z.infer<typeof CommsBillSchema>;
export function emptyCommsBill(): CommsBill {
  return {
    proposalsSent: 0, sosSent: 0, invitationsReceived: 0, acksSent: 0,
    rejectsSent: {
      LOW_HP_MP: 0, SKILL_ON_CD: 0, WAVE_TRAPPED: 0, DANGER_FOG: 0,
      LANE_PRIORITY: 0, OBJECTIVE_CONFLICT: 0, BETTER_OPTION: 0,
    },
    acksReceived: 0, rejectsReceived: 0, contractsLocked: 0, proposalsTimedOut: 0,
    pingsSent: {
      ENEMY_MISSING: 0, SUMMONER_DOWN: 0, DANGER: 0, ON_MY_WAY: 0,
      RETREAT: 0, VISION_HERE: 0, PLAN: 0, ASSIST_ME: 0,
    },
    pingsDropped: 0, countersSent: 0,
  };
}
export const CpuBillSchema = z.strictObject({
  steps: CountSchema, averageMs: ms, peakMs: ms, timeoutCount: CountSchema,
}).refine(b => b.averageMs <= b.peakMs && b.timeoutCount <= b.steps && (b.steps > 0 || b.peakMs === 0), 'Invalid CPU bill');
export const SandboxFaultSchema = z.strictObject({
  tick: TickSchema, kind: z.enum(['syntax', 'runtime', 'memory', 'timeout']), elapsedMs: ms, stack: z.string(),
});
export const ShopRejectReasonSchema = z.enum([
  'out_of_shop_range', 'exclusive_group', 'duplicate_unique', 'insufficient_gold', 'inventory_full', 'quest_upgrade_only', 'level_locked',
]);
export type ShopRejectReason = z.infer<typeof ShopRejectReasonSchema>;
export const RejectedShopOpSchema = z.strictObject({
  tick: TickSchema, itemId: ItemIdSchema, reason: ShopRejectReasonSchema,
});
export type RejectedShopOp = DeepReadonly<z.infer<typeof RejectedShopOpSchema>>;
export const DeathTraceSchema = z.strictObject({
  deathTick: TickSchema, killer: SeatIdSchema.nullable(),
  trajectory: z.array(z.strictObject({ tick: TickSchema, position: MapPointSchema, hp: CountSchema }))
    .min(1).max(DEATH_TRACE_TICKS + 1),
  unusedSummoners: z.array(SummonerSpellSchema).max(2).refine(distinct),
  unusedActiveItems: z.array(ItemIdSchema.refine(id => !!ITEM_CATALOG[id].active, 'Expected an active item')).max(INVENTORY_SLOTS),
  lastCast: CastSlotSchema.nullable(),
  unspentGold: CountSchema.optional(),
}).refine(d => d.trajectory.at(-1)?.tick === d.deathTick &&
  d.trajectory.every((p, i) => p.tick >= d.deathTick - DEATH_TRACE_TICKS && (i === 0 || p.tick > d.trajectory[i - 1]!.tick)),
  'Death trajectory must be ordered inside the final four seconds and end at death');

const metrics = {
  missedCs: MissedCsSchema, laneTradeNetHp: z.int(), skillHitRateBySlot: z.record(SkillSlotSchema, HitRateSchema),
  hookExposure: HitRateSchema, redCircleExposure: HitRateSchema, comms: CommsBillSchema, cpu: CpuBillSchema,
};
export const SeatMatchTelemetrySchema = z.strictObject({
  // Stable campaign seat. The enclosing record key is the actual side/seat for this match.
  trainingSeat: SeatIdSchema, championId: ChampionIdSchema, version: IdSchema,
  earned: CountSchema.optional(), damageDealt: CountSchema.optional(), jungleCs: CountSchema.optional(), visionScore: CountSchema.optional(),
  csAt10Min: CountSchema.nullable(), ...metrics, deathTraces: z.array(DeathTraceSchema), faults: z.array(SandboxFaultSchema),
  rejectedShopOps: z.array(RejectedShopOpSchema).max(16).optional(),
});
export const MatchScrimTelemetrySchema = z.strictObject({
  scope: z.literal('match'), campaignId: IdSchema, generation: CountSchema, matchId: IdSchema,
  durationTicks: TickSchema, winner: SideSchema, seats: z.record(SeatIdSchema, SeatMatchTelemetrySchema),
}).superRefine((match, ctx) => {
  if (!distinct(SEAT_IDS.map(id => match.seats[id].trainingSeat)))
    ctx.addIssue({ code: 'custom', path: ['seats'], message: 'Training seats must be a permutation' });
  for (const id of SEAT_IDS) {
    const seat = match.seats[id];
    if ((match.durationTicks >= CS_SAMPLE_TICK) !== (seat.csAt10Min !== null) ||
        seat.deathTraces.some(d => d.deathTick > match.durationTicks || (d.killer && sideOf(d.killer) === sideOf(id))) ||
        seat.faults.some(f => f.tick > match.durationTicks) ||
        seat.faults.filter(f => f.kind === 'timeout').length !== seat.cpu.timeoutCount)
      ctx.addIssue({ code: 'custom', path: ['seats', id], message: 'Invalid CS sample, death or fault ledger' });
  }
});
export type MatchScrimTelemetry = DeepReadonly<z.infer<typeof MatchScrimTelemetrySchema>>;

/** Batch sums for counts/net HP, pooled numerators and denominators for hit rates,
 * step-weighted CPU mean and maximum individual step for peakMs. Keys are stable training seats. */
export const SeatBatchTelemetrySchema = z.strictObject({
  wins: CountSchema, losses: CountSchema, csAt10Min: z.strictObject({ total: CountSchema, samples: CountSchema }),
  ...metrics, deaths: CountSchema, heroProficiency: z.array(z.strictObject({
    championId: ChampionIdSchema, games: z.int().positive(), wins: CountSchema, csDiffAt10Total: z.int(),
  }).refine(h => h.wins <= h.games, 'Wins exceed games')),
});
export const BatchScrimTelemetrySchema = z.strictObject({
  scope: z.literal('batch'), campaignId: IdSchema, generation: CountSchema, batchId: IdSchema,
  matchIds: z.array(IdSchema).min(1).refine(distinct), seats: z.record(SeatIdSchema, SeatBatchTelemetrySchema),
}).superRefine((batch, ctx) => {
  let totalWins = 0;
  for (const id of SEAT_IDS) {
    const s = batch.seats[id], games = batch.matchIds.length;
    totalWins += s.wins;
    if (s.wins + s.losses !== games || s.csAt10Min.samples > games || (s.csAt10Min.samples === 0 && s.csAt10Min.total > 0) ||
        !distinct(s.heroProficiency.map(h => h.championId)) || s.heroProficiency.reduce((n, h) => n + h.games, 0) !== games ||
        s.heroProficiency.reduce((n, h) => n + h.wins, 0) !== s.wins)
      ctx.addIssue({ code: 'custom', path: ['seats', id], message: 'Inconsistent batch totals' });
  }
  if (totalWins !== batch.matchIds.length * 5) ctx.addIssue({ code: 'custom', message: 'Expected five winning seats per game' });
});
export type BatchScrimTelemetry = DeepReadonly<z.infer<typeof BatchScrimTelemetrySchema>>;
export const ScrimTelemetryReportSchema = z.discriminatedUnion('scope', [MatchScrimTelemetrySchema, BatchScrimTelemetrySchema]);
export type ScrimTelemetryReport = DeepReadonly<z.infer<typeof ScrimTelemetryReportSchema>>;

const relativePath = IdSchema.refine(s => !s.includes('\\') && !s.startsWith('/') && s.split('/').every(p => p && p !== '.' && p !== '..'),
  'Expected a relative workspace path');
export const WorkspaceDiffSchema = z.strictObject({
  path: relativePath, kind: z.enum(['add', 'modify', 'delete']), unifiedDiff: z.string().min(1),
});
export const SeatGenerationSchema = z.strictObject({
  activeModuleCount: CountSchema.optional(), specialistChampions: z.array(ChampionIdSchema).optional(),
  previousVersion: IdSchema.nullable(), version: IdSchema, summary: IdSchema, expression: ExpressionSchema,
  changedFiles: z.array(WorkspaceDiffSchema).refine(d => distinct(d.map(f => f.path)), 'Duplicate file diff'),
});
/** Generation zero is the initial snapshot. Generation k records edits based on the batch for k-1. */
export const ScrimGenerationRecordSchema = z.strictObject({
  campaignId: IdSchema, generation: CountSchema, previousGeneration: CountSchema.nullable(),
  representativeReplayId: IdSchema.optional(),
  provider: z.enum(['stub', 'codex_cli', 'external_api']), evaluation: BatchScrimTelemetrySchema.nullable(),
  seats: z.record(SeatIdSchema, SeatGenerationSchema),
}).superRefine((g, ctx) => {
  const initial = g.generation === 0;
  if (g.previousGeneration !== (initial ? null : g.generation - 1) ||
      (initial ? g.evaluation !== null : !g.evaluation || g.evaluation.generation !== g.previousGeneration || g.evaluation.campaignId !== g.campaignId))
    ctx.addIssue({ code: 'custom', message: 'Generation ancestry or evaluation mismatch' });
  for (const id of SEAT_IDS) {
    if (initial !== (g.seats[id].previousVersion === null))
      ctx.addIssue({ code: 'custom', path: ['seats', id], message: 'Invalid parent snapshot' });
  }
});
export type ScrimGenerationRecord = DeepReadonly<z.infer<typeof ScrimGenerationRecordSchema>>;
