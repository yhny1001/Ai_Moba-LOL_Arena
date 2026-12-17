import { z } from 'zod';
import { distinct, EntityIdSchema, IdSchema, MapPointSchema, SeatIdSchema, sideOf, SummonerSpellSchema, TickSchema } from './ids.js';
import type { DeepReadonly } from './ids.js';

export const COMMS_COOLDOWN_TICKS = 60;
export const COMMS_RESPONSE_WINDOW_TICKS = 30;
export const COMMS_MAX_ACTIVE_CONTRACTS = 2;
export const COMMS_PING_WINDOW_TICKS = 100;
export const COMMS_PING_MAX_PER_WINDOW = 4;
export const COMMS_BOARD_TTL_TICKS = 200;
export const COMMS_PLAN_TTL_TICKS = 1200;
export const ProposalIntentSchema = z.enum([
  'GANK', 'DIVE_TOWER', 'CONTEST_DRAGON', 'START_BARON', 'PUSH_TOWER', 'INVADE_BUFF',
  'DISENGAGE', 'DEFEND_STRUCTURE', 'GROUP', 'SPLIT_PUSH', 'SETUP_VISION',
  'CONTEST_GRUBS', 'CONTEST_HERALD', 'COUNTER_GANK',
]);
export type ProposalIntent = z.infer<typeof ProposalIntentSchema>;
export const ProposalTacticSchema = z.enum(['CROSS_MAP_SYNC', 'WOMBO_ENGAGE', 'PEEL_CARRY', 'BAIT_TRAP']);
export type ProposalTactic = z.infer<typeof ProposalTacticSchema>;
export const ProposalNeedTagSchema = z.enum(['HARD_CC', 'TANK_TOWER', 'BURST_FOLLOW', 'VISION_SWEEP',
  'BALL_OR_BUFF_DELIVERY', 'KNOCKUP_CHAIN', 'GLOBAL_ARRIVAL', 'STACK_MARK']);
export const RejectReasonSchema = z.enum([
  'LOW_HP_MP', 'SKILL_ON_CD', 'WAVE_TRAPPED', 'DANGER_FOG',
  'LANE_PRIORITY', 'OBJECTIVE_CONFLICT', 'BETTER_OPTION',
]);
export type RejectReason = z.infer<typeof RejectReasonSchema>;
export const PingKindSchema = z.enum([
  'ENEMY_MISSING', 'SUMMONER_DOWN', 'DANGER', 'ON_MY_WAY',
  'RETREAT', 'VISION_HERE', 'PLAN', 'ASSIST_ME',
]);
export type PingKind = z.infer<typeof PingKindSchema>;
const invitedSeats = z.array(SeatIdSchema).min(1).max(4).refine(distinct)
  .refine(ids => ids.every(id => sideOf(id) === sideOf(ids[0]!)), 'Invite one team only');
export const ProposeSchema = z.strictObject({
  kind: z.literal('PROPOSE'), intent: ProposalIntentSchema, tactic: ProposalTacticSchema.optional(),
  targetId: EntityIdSchema.optional(),
  rallyPos: MapPointSchema, etaTicks: TickSchema, invitedSeats,
  anchorSeat: SeatIdSchema.optional(),
  needTag: ProposalNeedTagSchema.optional(),
}).refine(p => !p.anchorSeat || !p.invitedSeats[0] || sideOf(p.anchorSeat) === sideOf(p.invitedSeats[0]),
  { message: 'Anchor must belong to the invited team', path: ['anchorSeat'] });
export const AckSchema = z.strictObject({ kind: z.literal('ACK'), proposalId: IdSchema, readyInTicks: TickSchema });
export const RejectSchema = z.strictObject({ kind: z.literal('REJECT'), proposalId: IdSchema, reason: RejectReasonSchema });
export const SosSchema = z.strictObject({ kind: z.literal('SOS'), threatId: EntityIdSchema });
export const CounterSchema = z.strictObject({
  kind: z.literal('COUNTER'), proposalId: IdSchema, intent: ProposalIntentSchema,
  rallyPos: MapPointSchema, etaTicks: TickSchema, targetId: EntityIdSchema.optional(),
});
export const PingSchema = z.discriminatedUnion('pingKind', [
  z.strictObject({ kind: z.literal('PING'), pingKind: z.literal('ENEMY_MISSING'), seatId: SeatIdSchema }),
  z.strictObject({ kind: z.literal('PING'), pingKind: z.literal('SUMMONER_DOWN'), seatId: SeatIdSchema, spell: SummonerSpellSchema, estReadyTick: TickSchema }),
  z.strictObject({ kind: z.literal('PING'), pingKind: z.literal('DANGER'), pos: MapPointSchema }),
  z.strictObject({ kind: z.literal('PING'), pingKind: z.literal('ON_MY_WAY'), pos: MapPointSchema, etaTicks: TickSchema }),
  z.strictObject({ kind: z.literal('PING'), pingKind: z.literal('RETREAT'), pos: MapPointSchema.optional() }),
  z.strictObject({ kind: z.literal('PING'), pingKind: z.literal('VISION_HERE'), pos: MapPointSchema }),
  z.strictObject({
    kind: z.literal('PING'), pingKind: z.literal('PLAN'), intent: ProposalIntentSchema,
    targetPos: MapPointSchema.optional(), targetId: EntityIdSchema.optional(), etaTicks: TickSchema.optional(),
  }),
  z.strictObject({ kind: z.literal('PING'), pingKind: z.literal('ASSIST_ME'), targetId: EntityIdSchema.optional() }),
]);
export type PingOperation = DeepReadonly<z.infer<typeof PingSchema>>;
export type CounterOperation = DeepReadonly<z.infer<typeof CounterSchema>>;
export const CommsOperationSchema = z.discriminatedUnion('kind', [ProposeSchema, AckSchema, RejectSchema, SosSchema, CounterSchema, PingSchema]);
export type CommsOperation = DeepReadonly<z.infer<typeof CommsOperationSchema>>;
export function consumesInitiationCooldown(op: CommsOperation): boolean {
  return op.kind === 'PROPOSE' || op.kind === 'SOS' || op.kind === 'COUNTER';
}

// For SOS the bus resolves nearby eligible allies when the contract opens.
const requestSchema = z.discriminatedUnion('kind', [ProposeSchema, SosSchema.extend({ invitedSeats })]);
const responseFields = { seatId: SeatIdSchema, tick: TickSchema };
const response = z.discriminatedUnion('kind', [
  AckSchema.omit({ proposalId: true }).extend(responseFields), RejectSchema.omit({ proposalId: true }).extend(responseFields),
]);
const common = {
  proposalId: IdSchema, initiator: SeatIdSchema, openedTick: TickSchema, request: requestSchema,
  responses: z.array(response).max(4),
};
const pending = z.strictObject({ ...common, status: z.literal('PENDING') });
const locked = z.strictObject({ ...common, status: z.literal('LOCKED_CONTRACT'), lockedTick: TickSchema, executeTick: TickSchema });
const aborted = z.strictObject({ ...common, status: z.literal('ABORTED'), abortedTick: TickSchema,
  reason: z.enum(['ALL_REJECTED', 'TIMEOUT']) });

type ContractData = z.infer<typeof pending> | z.infer<typeof locked> | z.infer<typeof aborted>;
function validContract(c: ContractData): boolean {
  const invited = c.request.invitedSeats;
  if (c.request.kind === 'PROPOSE' && c.request.anchorSeat && sideOf(c.request.anchorSeat) !== sideOf(c.initiator)) return false;
  if (invited.some(s => s === c.initiator || sideOf(s) !== sideOf(c.initiator))) return false;
  const deadline = c.openedTick + COMMS_RESPONSE_WINDOW_TICKS;
  if (!distinct(c.responses.map(r => r.seatId)) || c.responses.some((r, i) =>
    !invited.includes(r.seatId) || r.tick <= c.openedTick || r.tick > deadline ||
    (i > 0 && r.tick < c.responses[i - 1]!.tick))) return false;
  const ack = c.responses.find(r => r.kind === 'ACK');
  switch (c.status) {
    case 'PENDING': return !ack && c.responses.length < invited.length;
    case 'LOCKED_CONTRACT': return !!ack && c.lockedTick === ack.tick && c.executeTick >= ack.tick + ack.readyInTicks;
    case 'ABORTED': {
      if (ack) return false;
      if (c.reason === 'TIMEOUT') return c.abortedTick === deadline && c.responses.length < invited.length;
      return c.responses.length === invited.length && c.abortedTick === c.responses.at(-1)?.tick;
    }
  }
}
export const LockedContractSchema = locked.refine(validContract, 'Invalid locked contract');
export const ContractStateSchema = z.discriminatedUnion('status', [pending, locked, aborted]).refine(validContract, 'Invalid contract transition');
export const ActiveContractSchema = z.discriminatedUnion('status', [pending, locked]).refine(validContract, 'Invalid active contract');
export type ContractState = DeepReadonly<z.infer<typeof ContractStateSchema>>;
export type ActiveContract = DeepReadonly<z.infer<typeof ActiveContractSchema>>;
export const CommsMessageSchema = z.strictObject({
  from: SeatIdSchema, proposalId: IdSchema, tick: TickSchema, operation: CommsOperationSchema,
}).refine(m => !('proposalId' in m.operation) || m.operation.proposalId === m.proposalId, 'Response references another proposal');
export const CommsViewSchema = z.strictObject({
  nextInitiationTick: TickSchema,
  activeContract: ActiveContractSchema.nullable(),
  activeContracts: z.array(ActiveContractSchema).max(COMMS_MAX_ACTIVE_CONTRACTS),
  inbox: z.array(CommsMessageSchema),
  board: z.array(CommsMessageSchema),
});
export type CommsView = DeepReadonly<z.infer<typeof CommsViewSchema>>;
