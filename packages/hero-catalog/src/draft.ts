import {
  DRAFT_STEPS, DraftStateSchema, FearlessHistorySchema, LockedDraftSchema, SIDES, draftStepsFor, freezeData, getFearlessLockedPool, seatsForSide,
} from '@arena/protocol';
import type { ChampionSpec, LolChampionSpec, DraftState, DraftStep, FearlessHistory, LockedDraft, SeatAssignments, Side } from '@arena/protocol';
import { CHAMPION_CATALOG, requireChampionBySlug } from './catalog.js';
import { assignTeamLineup } from './lineup.js';
import type { SeatMap } from './lineup.js';

export interface DraftOptions { gameNumber?: number; fearlessDraft?: boolean; firstPickSide?: Side; history?: FearlessHistory }
export interface LockDraftOptions {
  catalog?: readonly LolChampionSpec[];
  blueSeatMap?: SeatMap;
  redSeatMap?: SeatMap;
  assignments?: SeatAssignments;
}

export function createDraftState({ history = [], gameNumber = history.length + 1, fearlessDraft = true, firstPickSide }: DraftOptions = {}): DraftState {
  return freezeData(DraftStateSchema.parse({ gameNumber, fearlessDraft, ...(firstPickSide ? { firstPickSide } : {}), history, selections: [] }));
}
export function getCurrentDraftStep(state: DraftState): DraftStep | null {
  return draftStepsFor(state.firstPickSide ?? 'blue')[state.selections.length] ?? null;
}
export function isDraftComplete(state: DraftState): boolean {
  return state.selections.length === DRAFT_STEPS.length;
}
// The M1 exhibition can field ten distinct picks before its pool can also supply ten bans.
function turnPool(action: 'pick' | 'ban', catalog: readonly LolChampionSpec[], state: DraftState) {
  if (action === 'ban' && catalog.length >= 10 && catalog.length < 20 && catalog.every(h => h.lolPatch)) {
    const locked = getFearlessLockedPool(state.history, state.fearlessDraft);
    const banned = new Set(state.selections.filter(s => s.action === 'ban').map(s => s.championId));
    const remaining = catalog.filter(h => !locked.has(h.slug) && !banned.has(h.slug));
    const reserve = CHAMPION_CATALOG.filter(h => !catalog.some(p => p.slug === h.slug));
    // Once ten playable IDs remain, only locked or already recorded roster bans are legal.
    return [...reserve, ...catalog.filter(h => remaining.length > 10 || locked.has(h.slug) || banned.has(h.slug))];
  }
  return catalog;
}
export function getLegalDraftCandidates(state: DraftState): readonly ChampionSpec[];
export function getLegalDraftCandidates(state: DraftState, catalog: readonly LolChampionSpec[]): readonly LolChampionSpec[];
export function getLegalDraftCandidates(state: DraftState, catalog: readonly LolChampionSpec[] = CHAMPION_CATALOG): readonly LolChampionSpec[] {
  if (isDraftComplete(state)) return [];
  const used = new Set(state.selections.map(s => s.championId));
  const locked = getFearlessLockedPool(state.history, state.fearlessDraft);
  const action = getCurrentDraftStep(state)!.action;
  const unused = turnPool(action, catalog, state).filter(hero => !used.has(hero.slug));
  const open = unused.filter(hero => !locked.has(hero.slug));
  const remainingPicks = 10 - state.selections.filter(s => s.action === 'pick').length;
  // A Fearless lock can still be banned. Keep the last ten playable picks available in a small pool.
  if (action === 'ban' && open.length <= remainingPicks && locked.size) return unused.filter(hero => locked.has(hero.slug));
  return open;
}
export function applyDraftSelection(state: DraftState, championId: string, catalog: readonly LolChampionSpec[] = CHAMPION_CATALOG): DraftState {
  const step = getCurrentDraftStep(state);
  if (!step) throw new Error('All twenty draft turns are complete');
  requireChampionBySlug(championId, turnPool(step.action, catalog, state));
  // Fearless history restricts picks. A team can still spend a ban on a previously played champion.
  return freezeData(DraftStateSchema.parse({ ...state, selections: [...state.selections, { ...step, championId }] }));
}
export function pickedIds(state: DraftState, side: Side): string[] {
  return state.selections.filter(s => s.side === side && s.action === 'pick').map(s => s.championId);
}
export function lockDraft(state: DraftState, options: LockDraftOptions = {}): LockedDraft {
  if (!isDraftComplete(state)) throw new Error('All twenty turns must be complete before locking');
  const catalog = options.catalog ?? CHAMPION_CATALOG;
  for (const choice of state.selections) requireChampionBySlug(choice.championId, turnPool(choice.action, catalog, state));
  const assignments = options.assignments ?? {
    ...assignTeamLineup('blue', pickedIds(state, 'blue'), catalog, options.blueSeatMap, pickedIds(state, 'red')),
    ...assignTeamLineup('red', pickedIds(state, 'red'), catalog, options.redSeatMap, pickedIds(state, 'blue')),
  };
  const locked = LockedDraftSchema.parse({ ...state, assignments });
  for (const seat of ['B2', 'R2'] as const) {
    if (!locked.assignments[seat].summonerSpells.includes('smite')) throw new Error('Jungle seat requires smite: ' + seat);
  }
  if (options.assignments) {
    for (const side of SIDES) {
      const map = side === 'blue' ? options.blueSeatMap : options.redSeatMap;
      for (const [seat, slug] of Object.entries(map ?? {})) {
        if (slug !== undefined && !seatsForSide(side).some(id => id === seat && locked.assignments[id].championId === slug))
          throw new Error('Seat map conflicts with explicit assignment: ' + seat);
      }
    }
  }
  return freezeData(locked);
}

/** FearlessHistory is the prefix for the next game. The BO5 protocol admits up to four previous games. */
export function appendCompletedGameToFearlessHistory(history: FearlessHistory, lockedDraft: LockedDraft): FearlessHistory {
  const draft = LockedDraftSchema.parse(lockedDraft);
  if (draft.history.length !== history.length || history.some((game, i) =>
    game.gameNumber !== draft.history[i]!.gameNumber ||
    SIDES.some(side => game.picks[side].some((slug, j) => slug !== draft.history[i]!.picks[side][j]))))
    throw new Error('History differs from the completed draft');
  return freezeData(FearlessHistorySchema.parse([...history, { gameNumber: draft.gameNumber,
    picks: { blue: pickedIds(draft, 'blue'), red: pickedIds(draft, 'red') } }]));
}
