import { describe, expect, it } from 'vitest';
import {
  BLUE_SEATS, DRAFT_STEPS, DraftStateSchema, FearlessHistorySchema, LockedDraftSchema, SEAT_IDS, SIDES, getFearlessLockedPool, roleOf, seatsForSide,
} from '@arena/protocol';
import type { SeatId } from '@arena/protocol';
import {
  CHAMPION_CATALOG, applyDraftSelection, appendCompletedGameToFearlessHistory, assignTeamLineup, createDraftState,
  getCurrentDraftStep, getLegalDraftCandidates, isDraftComplete, lockDraft, recommendSummonerSpells, requireChampionBySlug,
} from '../src/index.js';
import { blueFive, prefix, redFive, sealed } from './draft-fixtures.js';

describe('two-round draft state and Fearless locks', () => {
  it('uses the protocol turn order and returns a fresh validated prefix on each move', () => {
    let state = createDraftState();
    expect(state).toEqual({ gameNumber: 1, fearlessDraft: true, history: [], selections: [] });
    for (const [index, step] of DRAFT_STEPS.entries()) {
      expect(getCurrentDraftStep(state)).toEqual(step);
      const candidates = getLegalDraftCandidates(state);
      expect(candidates).toHaveLength(64 - index);
      expect(candidates.every(h => !state.selections.some(s => s.championId === h.slug))).toBe(true);
      const next = applyDraftSelection(state, candidates[0]!.slug);
      expect(DraftStateSchema.parse(next)).toEqual(next);
      expect(next.selections[index]).toEqual({ ...step, championId: candidates[0]!.slug });
      expect(state.selections).toHaveLength(index);
      state = next;
    }
    expect(isDraftComplete(state)).toBe(true);
    expect(getCurrentDraftStep(state)).toBeNull();
    expect(getLegalDraftCandidates(state)).toEqual([]);
    expect(LockedDraftSchema.parse(lockDraft(state)).selections).toHaveLength(20);
    expect(() => applyDraftSelection(state, 'grok_hook')).toThrow();
  });

  it('rejects unknown, off-catalog, duplicate, out-of-turn and incomplete selections', () => {
    const initial = createDraftState();
    expect(() => applyDraftSelection(initial, 'never_published')).toThrow();
    expect(() => applyDraftSelection(initial, 'grok_hook', [requireChampionBySlug('kimi_moon')])).toThrow();
    const state = applyDraftSelection(initial, 'grok_hook');
    expect(() => applyDraftSelection(state, 'grok_hook')).toThrow();
    expect(() => applyDraftSelection({ ...state, selections: [{ ...state.selections[0]!, side: 'red' }] }, 'kimi_moon')).toThrow();
    const pickTurn = prefix(blueFive, redFive, 7);
    expect(() => applyDraftSelection(pickTurn, pickTurn.selections[0]!.championId)).toThrow();
    expect(() => applyDraftSelection(pickTurn, blueFive[0])).toThrow();
    expect(() => lockDraft(prefix(blueFive, redFive, 19))).toThrow();
    expect(() => lockDraft(prefix(blueFive, redFive), { catalog: CHAMPION_CATALOG.filter(h => h.slug !== redFive[4]) })).toThrow();
    expect(() => createDraftState({ gameNumber: 2 })).toThrow();
  });

  it('excludes previous picks from recommendations, accepts a deliberate old ban and reopens picks with Fearless off', () => {
    const previous = sealed(), history = appendCompletedGameToFearlessHistory([], previous);
    expect(history).toEqual([{ gameNumber: 1, picks: { blue: blueFive, red: redFive } }]);
    expect(FearlessHistorySchema.parse(history)).toEqual(history);
    const locked = getFearlessLockedPool(history);
    const old = redFive[1];
    let on = createDraftState({ history }), off = createDraftState({ history, fearlessDraft: false });
    expect(getLegalDraftCandidates(on)).toHaveLength(54);
    expect(getLegalDraftCandidates(off)).toHaveLength(64);
    expect(on.gameNumber).toBe(2);
    expect(getLegalDraftCandidates(on).some(h => h.slug === old)).toBe(false);
    expect(applyDraftSelection(on, old).selections[0]?.action).toBe('ban');
    for (const h of CHAMPION_CATALOG.filter(h => !locked.has(h.slug)).slice(0, 6)) {
      on = applyDraftSelection(on, h.slug);
      off = applyDraftSelection(off, h.slug);
    }
    expect(() => applyDraftSelection(on, old)).toThrow();
    expect(applyDraftSelection(off, old).selections.at(-1)?.championId).toBe(old);
    expect(() => appendCompletedGameToFearlessHistory(history, previous)).toThrow();
    expect(() => createDraftState({ history: [history[0]!, { ...history[0]!, gameNumber: 2 }] })).toThrow();
    expect(createDraftState({ history: [history[0]!, { ...history[0]!, gameNumber: 2 }], fearlessDraft: false }).gameNumber).toBe(3);
  });
});

describe('five-seat matching and summoners', () => {
  it('optimizes across all five roles regardless of pick order and respects partial seat swaps', () => {
    const heroes = [...blueFive].reverse();
    const lineup = assignTeamLineup('blue', heroes);
    expect(BLUE_SEATS.map(id => lineup[id].championId)).toEqual(blueFive);
    expect(Object.keys(lineup).sort()).toEqual([...seatsForSide('blue')]);
    const swapped = assignTeamLineup('blue', heroes, CHAMPION_CATALOG, { B1: blueFive[4], B5: blueFive[0] });
    expect(swapped.B1.championId).toBe(blueFive[4]);
    expect(swapped.B5.championId).toBe(blueFive[0]);
    expect(swapped.B2).toEqual(lineup.B2);
    // Reserving B1 for an assassin forces the soldier into jungle, even though jungle is the assassin's natural seat.
    const partial = assignTeamLineup('blue', heroes, CHAMPION_CATALOG, { B1: blueFive[1] });
    expect(partial.B2.championId).toBe(blueFive[0]);
    expect(partial.B2.summonerSpells).toContain('smite');
    for (const swap of [{ R1: blueFive[0] }, { B2: redFive[2] }, { B1: blueFive[1], B2: blueFive[1] }])
      expect(() => assignTeamLineup('blue', heroes, CHAMPION_CATALOG, swap)).toThrow();
    expect(() => assignTeamLineup('blue', heroes.slice(1))).toThrow();
    expect(() => assignTeamLineup('blue', [...heroes.slice(1), heroes[1]!])).toThrow();
    expect(() => assignTeamLineup('red', redFive, CHAMPION_CATALOG.filter(h => h.slug !== redFive[1]))).toThrow();
  });

  it('permutes existing picks, validates both explicit maps and assignments, and enforces jungle smite', () => {
    const state = prefix(blueFive, redFive);
    const locked = lockDraft(state, { blueSeatMap: { B1: blueFive[4], B5: blueFive[0] }, redSeatMap: { R1: redFive[2] } });
    expect(locked.assignments.B1.championId).toBe(blueFive[4]);
    expect(locked.assignments.R1.championId).toBe(redFive[2]);
    expect(lockDraft(state, { assignments: locked.assignments, blueSeatMap: { B1: blueFive[4] } })).toEqual(locked);
    const custom = { ...locked.assignments, B2: { ...locked.assignments.B2, summonerSpells: ['teleport', 'smite'] as const } };
    expect(lockDraft(state, { assignments: custom }).assignments.B2.summonerSpells).toEqual(['teleport', 'smite']);
    expect(() => lockDraft(state, { assignments: locked.assignments, blueSeatMap: { B1: blueFive[0] } })).toThrow();
    for (const side of SIDES) {
      const seats = seatsForSide(side);
      expect(new Set(seats.map(id => locked.assignments[id].championId))).toEqual(new Set(side === 'blue' ? blueFive : redFive));
      expect(() => lockDraft(state, { assignments: { ...locked.assignments, [seats[1]]: {
        ...locked.assignments[seats[1]], summonerSpells: ['flash', 'ignite'],
      } } })).toThrow(/smite/);
    }
    expect(() => lockDraft(state, { assignments: { ...locked.assignments, B3: locked.assignments.R3 } })).toThrow();
    expect(() => lockDraft(state, { assignments: { ...locked.assignments, B3: { ...locked.assignments.B3, summonerSpells: ['ignite', 'ignite'] } } })).toThrow();
    expect(LockedDraftSchema.parse(locked)).toEqual(locked);
  });

  it('equips late carries with cleanse into a control-heavy draft while keeping flash on all ten seats', () => {
    const draft = sealed(['qwen_bastion', 'haiku_wind', 'opus_arbiter', 'o4_prism', 'kimi_moon'], redFive);
    for (const seat of SEAT_IDS) expect(draft.assignments[seat].summonerSpells[0]).toBe('flash');
    for (const seat of ['B3', 'B4'] as const) expect(draft.assignments[seat].summonerSpells[1]).toBe('cleanse');
    expect(draft.assignments.B2.summonerSpells[1]).toBe('smite');
  });

  it('recommends distinct flash pairs by lane and spike, with smite reserved for both jungles', () => {
    const spells = new Set<string>();
    for (const h of CHAMPION_CATALOG) for (const seat of SEAT_IDS) {
      const pair = recommendSummonerSpells(roleOf(seat), h);
      expect(pair[0]).toBe('flash');
      expect(new Set(pair).size).toBe(2);
      expect(pair.includes('smite')).toBe((['B2', 'R2'] as SeatId[]).includes(seat));
      spells.add(pair[1]);
    }
    expect(spells).toEqual(new Set(['smite', 'teleport', 'ignite', 'exhaust', 'heal', 'barrier']));
  });
});
