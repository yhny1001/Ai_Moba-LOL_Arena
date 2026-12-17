import { z } from 'zod';
import {
  ChampionIdSchema, distinct, freezeData, JunglePetSchema, KeystoneIdSchema, LaneSchema, SeatIdSchema,
  seatsForSide, sideOf, SideSchema, SIDES, SummonerSpellSchema,
} from './ids.js';
import type { DeepReadonly, Side } from './ids.js';
import { RunePageSchema } from './runes.js';

export const JungleOpeningPlanSchema = z.enum([
  'full_clear_to_strong_side', 'level3_gank_strong_side', 'early_counter_jungle',
  'cover_weak_side_dive', 'rush_level6_power_spike',
]);
export type JungleOpeningPlan = z.infer<typeof JungleOpeningPlanSchema>;

export const EarlyObjectiveTradeSchema = z.enum([
  'contest_both', 'steal_one_grub_and_disengage', 'trade_grubs_for_dragon',
  'trade_dragon_for_grubs', 'concede_early_pits_for_plates',
]);
export type EarlyObjectiveTrade = z.infer<typeof EarlyObjectiveTradeSchema>;

export const SeatComboRoleSchema = z.enum([
  'primary_engage', 'secondary_followup', 'payload_enabler',
  'peel_warden', 'cleanup_carry', 'side_split_flank',
]);
export type SeatComboRole = z.infer<typeof SeatComboRoleSchema>;

export const SeatUltDisciplineSchema = z.enum([
  'on_cooldown_pick', 'follow_ally_cc_or_engage', 'counter_enemy_dive',
  'cross_map_snipe_or_save', 'execute_low_hp',
]);
export type SeatUltDiscipline = z.infer<typeof SeatUltDisciplineSchema>;

export const SeatDirectiveSchema = z.strictObject({
  laningPosture: z.enum(['aggressive_trade', 'freeze_near_tower', 'fast_push_roam', 'safe_farm']),
  recommendedCounterStat: z.enum([
    'anti_heal', 'armor_pen', 'magic_pen', 'zhonya_rush', 'qss_tenacity',
    'anti_shield', 'armor_defense', 'mr_defense',
  ]).optional(),
  comboRole: SeatComboRoleSchema.optional(),
  ultDiscipline: SeatUltDisciplineSchema.optional(),
  keystone: KeystoneIdSchema.optional(), junglePet: JunglePetSchema.optional(),
  runes: RunePageSchema.optional(),
});
export const ClosingPostureSchema = z.enum([
  'disciplined_reset',
  'calculated',
  'aggressive_finish',
]);
export type ClosingPosture = z.infer<typeof ClosingPostureSchema>;

export const CoachPlaybookSchema = z.strictObject({
  level1Plan: z.enum(['standard_guard', 'invade_top_jungle', 'invade_bot_jungle', 'late_ward_river']),
  jungleOpeningPlan: JungleOpeningPlanSchema.optional(),
  earlyObjectiveTrade: EarlyObjectiveTradeSchema.optional(),
  strongSide: LaneSchema, weakSide: LaneSchema,
  objectiveFocus: z.enum(['dragon_soul_first', 'herald_plates_first', 'scale_for_late']),
  teamfightStyle: z.enum(['front_to_back', 'dive_backline', 'poke_and_disengage', 'split_1_3_1']),
  closingPosture: ClosingPostureSchema.optional(),
  primaryEngageSeat: SeatIdSchema.optional(),
  protectedCarrySeat: SeatIdSchema.optional(),
  priorityTargets: z.array(SeatIdSchema).max(5).refine(distinct),
  seatDirectives: z.partialRecord(SeatIdSchema, SeatDirectiveSchema),
}).superRefine((book, ctx) => {
  const side = SIDES.find(s => seatsForSide(s).every(id => book.seatDirectives[id]));
  if (!side || Object.keys(book.seatDirectives).length !== 5)
    ctx.addIssue({ code: 'custom', path: ['seatDirectives'], message: 'Provide directives for exactly five allied seats' });
  if (book.priorityTargets.some(id => sideOf(id) === side))
    ctx.addIssue({ code: 'custom', path: ['priorityTargets'], message: 'Focus targets must be opponents' });
  if (side && book.primaryEngageSeat && sideOf(book.primaryEngageSeat) !== side)
    ctx.addIssue({ code: 'custom', path: ['primaryEngageSeat'], message: 'Primary engage seat must belong to allied side' });
  if (side && book.protectedCarrySeat && sideOf(book.protectedCarrySeat) !== side)
    ctx.addIssue({ code: 'custom', path: ['protectedCarrySeat'], message: 'Protected carry seat must belong to allied side' });
  if (book.strongSide === book.weakSide)
    ctx.addIssue({ code: 'custom', path: ['weakSide'], message: 'Strong and weak lanes must differ' });
});
export type CoachPlaybook = DeepReadonly<z.infer<typeof CoachPlaybookSchema>>;

export const DraftStepSchema = z.strictObject({
  step: z.int().min(1).max(20), round: z.union([z.literal(1), z.literal(2)]),
  action: z.enum(['ban', 'pick']), side: SideSchema,
});
export type DraftStep = DeepReadonly<z.infer<typeof DraftStepSchema>>;
function steps(start: number, round: 1 | 2, action: DraftStep['action'], sides: Side[]): DraftStep[] {
  return sides.map((side, i) => ({ step: start + i, round, action, side }));
}
export const DRAFT_STEPS = freezeData([
  ...steps(1, 1, 'ban', ['blue', 'red', 'blue', 'red', 'blue', 'red']),
  ...steps(7, 1, 'pick', ['blue', 'red', 'red', 'blue', 'blue', 'red']),
  ...steps(13, 2, 'ban', ['red', 'blue', 'red', 'blue']),
  ...steps(17, 2, 'pick', ['red', 'blue', 'blue', 'red']),
]);
const RED_FIRST_DRAFT_STEPS = freezeData(
  DRAFT_STEPS.map((s) => ({ ...s, side: (s.side === 'blue' ? 'red' : 'blue') as Side })),
);
export function draftStepsFor(firstPickSide: Side = 'blue'): readonly DraftStep[] {
  return firstPickSide === 'red' ? RED_FIRST_DRAFT_STEPS : DRAFT_STEPS;
}
export const DraftSelectionSchema = DraftStepSchema.extend({ championId: ChampionIdSchema });
export type DraftSelection = DeepReadonly<z.infer<typeof DraftSelectionSchema>>;
const gameNumber = z.int().min(1).max(5);
const fivePicks = z.tuple([ChampionIdSchema, ChampionIdSchema, ChampionIdSchema, ChampionIdSchema, ChampionIdSchema]);
export const FearlessGameSchema = z.strictObject({
  gameNumber, picks: z.strictObject({ blue: fivePicks, red: fivePicks }),
}).refine(g => distinct([...g.picks.blue, ...g.picks.red]), 'Each game has ten different picks');
export const FearlessHistorySchema = z.array(FearlessGameSchema).max(4).refine(
  games => games.every((game, i) => game.gameNumber === i + 1), 'History must be a chronological BO5 prefix',
);
export type FearlessHistory = DeepReadonly<z.infer<typeof FearlessHistorySchema>>;
export function getFearlessLockedPool(history: FearlessHistory, fearlessDraft = true): ReadonlySet<string> {
  return new Set(fearlessDraft ? history.flatMap(g => [...g.picks.blue, ...g.picks.red]) : []);
}
export const DraftStateSchema = z.strictObject({
  gameNumber,
  fearlessDraft: z.boolean().default(true),
  firstPickSide: SideSchema.optional(),
  history: FearlessHistorySchema,
  selections: z.array(DraftSelectionSchema).max(DRAFT_STEPS.length),
}).superRefine((draft, ctx) => {
  if (draft.gameNumber !== draft.history.length + 1)
    ctx.addIssue({ code: 'custom', path: ['history'], message: 'Provide all earlier games' });
  const locked = getFearlessLockedPool(draft.history, draft.fearlessDraft);
  if (draft.fearlessDraft && locked.size !== draft.history.length * 10)
    ctx.addIssue({ code: 'custom', path: ['history'], message: 'Prior games reused a Fearless pick' });
  const expectedSteps = draftStepsFor(draft.firstPickSide ?? 'blue');
  const used = new Set<string>();
  draft.selections.forEach((s, i) => {
    const expected = expectedSteps[i];
    if (!expected || s.step !== expected.step || s.round !== expected.round || s.side !== expected.side ||
        s.action !== expected.action || used.has(s.championId) || (s.action === 'pick' && locked.has(s.championId))) {
      ctx.addIssue({ code: 'custom', path: ['selections', i], message: 'Illegal turn or unavailable champion' });
    }
    used.add(s.championId);
  });
});
export type DraftState = DeepReadonly<z.infer<typeof DraftStateSchema>>;

export const SummonerPairSchema = z.tuple([SummonerSpellSchema, SummonerSpellSchema]).refine(distinct, 'Choose two different summoners');
export const SeatAssignmentSchema = z.strictObject({
  championId: ChampionIdSchema, summonerSpells: SummonerPairSchema,
  keystone: KeystoneIdSchema.optional(), junglePet: JunglePetSchema.optional(),
  runes: RunePageSchema.optional(),
}).superRefine((seat, ctx) => {
  if (seat.runes && seat.keystone !== undefined && seat.runes.keystone !== seat.keystone)
    ctx.addIssue({ code: 'custom', path: ['runes', 'keystone'], message: 'Rune page keystone must match the seat keystone' });
});
export const SeatAssignmentsSchema = z.record(SeatIdSchema, SeatAssignmentSchema);
export type SeatAssignments = DeepReadonly<z.infer<typeof SeatAssignmentsSchema>>;
export const LockedDraftSchema = DraftStateSchema.safeExtend({ assignments: SeatAssignmentsSchema }).superRefine((draft, ctx) => {
  if (draft.selections.length !== DRAFT_STEPS.length)
    ctx.addIssue({ code: 'custom', path: ['selections'], message: 'All twenty turns must be complete' });
  for (const side of SIDES) {
    const picked = draft.selections.filter(s => s.action === 'pick' && s.side === side).map(s => s.championId);
    const assigned = seatsForSide(side).map(id => draft.assignments[id].championId);
    if (!distinct(assigned) || assigned.some(id => !picked.includes(id)))
      ctx.addIssue({ code: 'custom', path: ['assignments'], message: 'Assignments must permute the five ' + side + ' picks' });
  }
});
export type LockedDraft = DeepReadonly<z.infer<typeof LockedDraftSchema>>;
