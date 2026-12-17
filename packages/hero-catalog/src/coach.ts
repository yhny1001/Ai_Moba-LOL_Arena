import { freezeData, seatsForSide } from '@arena/protocol';
import type { BatchScrimTelemetry, LolChampionSpec, CoachPlaybook, DraftState, LockedDraft, SeatId, Side } from '@arena/protocol';
import { CHAMPION_CATALOG, requireChampionBySlug } from './catalog.js';
import { applyDraftSelection, createDraftState, getCurrentDraftStep, getLegalDraftCandidates, isDraftComplete, lockDraft, pickedIds } from './draft.js';
import type { DraftOptions } from './draft.js';
import { bestPlacement, compareSlug, roleAffinity } from './lineup.js';
import type { Placement, SeatMap, SeatScore } from './lineup.js';
import { generateHeuristicPlaybook } from './playbook.js';
import { compositionGain, matchupEdge, openingTempo, oppositeSeat, otherSide, threat } from './tactics.js';

export type SeatProficiency = Partial<Record<SeatId, BatchScrimTelemetry['seats'][SeatId]['heroProficiency']>>;
export interface HeuristicDraftOptions extends DraftOptions {
  catalog?: readonly LolChampionSpec[];
  /** Per-seat pooled games, wins and total CS difference at ten minutes, as emitted by Scrim Lab. */
  proficiency?: SeatProficiency;
  /** Keyed by the observing side. Each sighting is an enemy pick, and repeated sightings carry more weight. */
  opponentExposure?: Partial<Record<Side, readonly string[]>>;
}
export interface HeuristicDraftResult {
  readonly lockedDraft: LockedDraft;
  readonly playbooks: Readonly<Record<Side, CoachPlaybook>>;
}

function mastery(records: SeatProficiency, seat: SeatId, hero: LolChampionSpec): number {
  const stat = records[seat]?.find(row => row.championId === hero.slug);
  if (!stat || stat.games <= 0) return 0;
  // Shrink sparse win rates and CS means towards zero before using them in a lane assignment.
  const confidence = stat.games / (stat.games + 4);
  const cs = Math.max(-12, Math.min(12, stat.csDiffAt10Total / stat.games));
  return Math.round(confidence * (Math.min(8, stat.games / 2) + (stat.wins / stat.games - 0.5) * 26 + cs * 0.7));
}
const phases = ['early', 'mid', 'late'] as const;
const phase = (hero: LolChampionSpec) => hero.powerSpike === 'balanced' ? 'mid' : hero.powerSpike;
function curveValue(hero: LolChampionSpec, allies: readonly LolChampionSpec[], round: number, scarce: boolean): number {
  const matches = allies.filter(h => phase(h) === phase(hero)).length;
  const missing = phases.length - new Set(allies.map(phase)).size;
  const urgent = missing >= 5 - allies.length || scarce;
  const coverage = matches === 0 ? (urgent ? 45 : 22) : -5 * matches;
  return coverage + (round === 1 ? 2 * openingTempo[hero.powerSpike] : 0);
}

export class HeuristicDraftCoach {
  private readonly catalog: readonly LolChampionSpec[];
  private readonly proficiency: SeatProficiency;

  constructor(private readonly options: HeuristicDraftOptions = {}) {
    this.catalog = options.catalog ?? CHAMPION_CATALOG;
    this.proficiency = options.proficiency ?? {};
  }
  private picks(state: DraftState, side: Side) {
    return pickedIds(state, side).map(id => requireChampionBySlug(id, this.catalog));
  }
  private seatScore(foes?: Placement, counterWeight = 0): SeatScore {
    return (seat, hero) => {
      const opponent = foes?.seats[oppositeSeat(seat)];
      return roleAffinity(seat, hero) + mastery(this.proficiency, seat, hero)
        + (opponent ? counterWeight * matchupEdge(hero, opponent) : 0);
    };
  }

  selectChampion(state: DraftState): string {
    const step = getCurrentDraftStep(state);
    if (!step) throw new Error('No draft turn remains');
    const candidates = [...getLegalDraftCandidates(state, this.catalog)].sort(compareSlug);
    if (!candidates.length) throw new Error('No legal candidates for draft turn ' + step.step);
    const target = step.action === 'pick' ? step.side : otherSide(step.side), enemySide = otherSide(target);
    const allies = this.picks(state, target), enemies = this.picks(state, enemySide);
    const opposing = bestPlacement(enemySide, enemies, {}, this.seatScore());
    const counterWeight = step.step === 20 ? 1.4 : step.round === 2 ? 0.65 : 0.15;
    const seatScore = this.seatScore(opposing, counterWeight);
    const current = bestPlacement(target, allies, {}, seatScore);
    const targetSeats = seatsForSide(target);
    const sightings = [...(this.options.opponentExposure?.[step.side] ?? []), ...state.history.flatMap(g => g.picks[target])];
    // With only 24 heroes left in game five, avoid banning away the last natural fit for an open seat.
    const scarceSeats = targetSeats.filter(seat => {
      const needed = Number(!current.seats[seat]) + Number(!opposing.seats[oppositeSeat(seat)]);
      return needed > 0 && candidates.filter(h => roleAffinity(seat, h) >= 95).length <= needed;
    });
    const scarcePhases = phases.filter(p => {
      const needed = Number(!allies.some(h => phase(h) === p)) + Number(!enemies.some(h => phase(h) === p));
      return needed > 0 && candidates.filter(h => phase(h) === p).length <= needed;
    });
    let best = candidates[0]!, bestScore = -Infinity;
    for (const hero of candidates) {
      let score: number;
      if (step.action === 'ban') {
        const observed = Math.min(5, sightings.filter(id => id === hero.slug).length);
        const specialty = Math.max(...targetSeats.map(seat => mastery(this.proficiency, seat, hero)));
        if (step.round === 1) score = specialty * 2 + observed * 19 + threat(hero) / 4;
        else {
          const gain = bestPlacement(target, [...allies, hero], {}, seatScore).score - current.score;
          const fillsOpenSeat = targetSeats.some(seat => !current.seats[seat] && roleAffinity(seat, hero) >= 95);
          score = gain + (fillsOpenSeat ? 22 : 0) + observed * 7 + threat(hero) / 8;
        }
        if (scarceSeats.some(seat => roleAffinity(seat, hero) >= 95) || scarcePhases.includes(phase(hero))) score -= 180;
      } else {
        const gain = bestPlacement(target, [...allies, hero], {}, seatScore).score - current.score;
        const flex = step.round === 1 ? targetSeats.filter(seat => roleAffinity(seat, hero) >= 88).length : 0;
        score = gain + curveValue(hero, allies, step.round, scarcePhases.includes(phase(hero))) + compositionGain(hero, allies) + flex;
      }
      // Candidates are in ASCII slug order, so equal scores are independent of snapshot or input order.
      if (score > bestScore) { bestScore = score; best = hero; }
    }
    return best.slug;
  }

  run(): HeuristicDraftResult {
    let state = createDraftState(this.options);
    while (!isDraftComplete(state)) state = applyDraftSelection(state, this.selectChampion(state), this.catalog);
    const blue = this.picks(state, 'blue'), red = this.picks(state, 'red');
    const blueOpening = bestPlacement('blue', blue, {}, this.seatScore());
    const redFinal = bestPlacement('red', red, {}, this.seatScore(blueOpening, 0.65));
    const blueFinal = bestPlacement('blue', blue, {}, this.seatScore(redFinal, 0.65));
    const seatMap = (placement: Placement): SeatMap => Object.fromEntries(Object.entries(placement.seats).map(([seat, h]) => [seat, h.slug]));
    const lockedDraft = lockDraft(state, { catalog: this.catalog, blueSeatMap: seatMap(blueFinal), redSeatMap: seatMap(redFinal) });
    return freezeData({ lockedDraft, playbooks: {
      blue: generateHeuristicPlaybook('blue', lockedDraft, this.catalog),
      red: generateHeuristicPlaybook('red', lockedDraft, this.catalog),
    } });
  }
}

export function runHeuristicDraft(options: HeuristicDraftOptions = {}): HeuristicDraftResult {
  return new HeuristicDraftCoach(options).run();
}
