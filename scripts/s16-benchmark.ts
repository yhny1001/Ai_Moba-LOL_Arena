import { sideOf } from '../packages/protocol/src/index.js';
import type { BatchScrimTelemetry, ScrimGenerationRecord, SeatId } from '../packages/protocol/src/index.js';

import { combatMetricKeys, sumCombatMetrics } from '../packages/scrim-runner/src/diagnostics.js';
import type { CombatMetrics, SeatDiagnostics } from '../packages/scrim-runner/src/diagnostics.js';

export interface SeatBenchmarkMetrics extends CombatMetrics {
  wins: number;
  games: number;
  kills: number;
  deaths: number;
  assists: number;
  kda: number;
  avgCs10: number;
  avgFinalCs: number;
  avgGoldDiff: number;
  faultCount: number;
  workspaceBytes: number;
  activeModuleCount: number;
  specialistCount: number;
  compositeScore: number;
  /** Counts are totals across this squad's fixtures. Older records omit these fields. */
  missedCsOutOfRange?: number;
  missedCsDeadOrRecalled?: number;
  voidgrubKills?: number;
  baronKills?: number;
  combatActiveItemCasts?: number;
  shopRejections?: number;
  bloatWarnings?: string[];
}

interface TeamBenchmarkMetrics {
  teamBaronBouts?: number;
  wins: number;
  games: number;
  avgDurationMin: number;
  avgGoldDiff: number;
  /** Four-game totals. Steals are a subset of voidgrubs and dragons count elemental dragons. */
  epics?: { voidgrubs: number; voidgrubSteals: number; heralds: number; barons: number; dragons: number };
}

export interface BenchmarkRecord {
  ts: string;
  campaignId: string;
  generation: number;
  baselineTemplate: 'lol_sparring' | 'lol_baseline';
  usaVsBaseline: TeamBenchmarkMetrics;
  chnVsBaseline: TeamBenchmarkMetrics;
  seats: Record<SeatId, SeatBenchmarkMetrics>;
}

/** Use the newest measured generation that the deciding coach could have seen.
 * A forced rerun of an older generation can be newer on disk than the current baseline. */
export function benchmarkPair(records: readonly BenchmarkRecord[], campaignId: string, sourceGen: number) {
  const eligible = records.filter(r => r.campaignId === campaignId && r.generation <= sourceGen)
    .sort((a, b) => b.generation - a.generation);
  const latest = eligible[0];
  const previous = latest && eligible.find(r => r.generation < latest.generation && r.baselineTemplate === latest.baselineTemplate);
  return { latest, previous };
}

function metric(value?: number, before?: number, unit = '', deltaUnit = unit) {
  if (value === undefined) return 'n/a';
  const delta = before === undefined ? undefined : Number((value - before).toFixed(2));
  return `${value}${unit}` + (delta === undefined ? '' : ` (Δ${delta >= 0 ? '+' : ''}${delta}${deltaUnit})`);
}

const combatHeading = '[COMBAT, ULTIMATE & OBJECTIVE PIT TELEMETRY (FACTUAL)]';

export function formatCombatFeedback(seatResults: readonly SeatDiagnostics[]): string {
  const combat = sumCombatMetrics(seatResults);
  const barons = combat.teamBaronBouts === undefined ? undefined :
    seatResults.reduce((sum, r) => sum + r.teamEpics.allied.barons, 0);
  const lines = [combatHeading + ' ' +
    combatMetricKeys.map(key => key + '=' + (combat[key] ?? 'n/a')).join(', ') + ', teamBaronKills=' + (barons ?? 'n/a') + '.'];
  if (combat.pitOscillations) lines.push('Pit intent reversed within 45 ticks. Inspect entry and exit hysteresis.');
  if (combat.missedSmiteInPit) lines.push('At an epic death your Smite was ready at >550 to 1400 units. Smite range is 550.');
  if (combat.teamBaronBouts && barons !== undefined && combat.teamBaronBouts > barons)
    lines.push('Baron bouts group targeted attacks separated by at most 8s. Baron attacks from 955 units and regenerates after 3s without a target.');
  if (combat.earlyUltSelfCancels) lines.push('Movement or another cast interrupted your channeled R within 0.1s. Preserve the channel for its intended duration.');
  return lines.join(' ');
}

type SeriesSeat = Pick<BatchScrimTelemetry['seats'][SeatId], 'wins' | 'losses' | 'csAt10Min' | 'deaths'>;
const recordText = (s: { wins: number; losses: number }) => `${s.wins}W-${s.losses}L`;
const rate = (s?: { wins: number; games: number }) => s?.games ? Number((100 * s.wins / s.games).toFixed(1)) : undefined;
const cs10 = (s?: SeriesSeat) => s?.csAt10Min.samples ? Number((s.csAt10Min.total / s.csAt10Min.samples).toFixed(1)) : undefined;
const avgDeaths = (s?: SeriesSeat) => s && s.wins + s.losses ? Number((s.deaths / (s.wins + s.losses)).toFixed(1)) : undefined;

export function formatBenchmarkFeedback(input: {
  seatId: SeatId;
  sourceGen: number;
  benchmarks: ReturnType<typeof benchmarkPair>;
  changedFiles: readonly Pick<ScrimGenerationRecord['seats'][SeatId]['changedFiles'][number], 'kind' | 'path'>[];
  workspaceBytes: number;
  previousBytes?: number;
  bloatWarnings: readonly string[];
  currentSeries: SeriesSeat;
  previousSeries?: SeriesSeat;
}): string {
  const { seatId, sourceGen, benchmarks: { latest, previous }, currentSeries, previousSeries } = input;
  const lines = ['[EXTERNAL BENCHMARK & PRIOR-ROUND DELTA]'];
  if (latest) {
    const key = sideOf(seatId) === 'blue' ? 'usaVsBaseline' : 'chnVsBaseline';
    const team = latest[key], priorTeam = previous?.[key];
    const seat = latest.seats[seatId], priorSeat = previous?.seats[seatId];
    const reference = previous ? `deltas vs Gen ${previous.generation}` : 'baseline measurement';
    const gCount = Math.max(1, seat.games);
    const avgKdaText = `${(seat.kills / gCount).toFixed(1)}/${(seat.deaths / gCount).toFixed(1)}/${(seat.assists / gCount).toFixed(1)}`;
    const flags: string[] = [];
    if (seat.kda < 0.85) flags.push(`lowKDA=${seat.kda}(${avgKdaText})`);
    const isLaner = seatId[1] === '1' || seatId[1] === '3' || seatId[1] === '4';
    if (isLaner && seat.avgCs10 < 50) flags.push(`lowCS@10=${seat.avgCs10}`);
    if (isLaner && seat.missedCsOutOfRange !== undefined && seat.missedCsOutOfRange / gCount > 200) {
      flags.push(`highMissOOR=${(seat.missedCsOutOfRange / gCount).toFixed(0)}/g`);
    }
    if (seat.shopRejections !== undefined && seat.shopRejections > 0) {
      flags.push(`shopRejections=${seat.shopRejections}`);
    }
    lines.push(
      `Gen ${latest.generation} vs ${latest.baselineTemplate} (${reference}). Team ${team.wins}W-${team.games - team.wins}L, winRate=${metric(rate(team), rate(priorTeam), '%', 'pp')}, avgGoldDiff=${metric(team.avgGoldDiff, priorTeam?.avgGoldDiff, 'g')}.`,
      `Team epics (${team.games}-game totals): ` + (['voidgrubs', 'voidgrubSteals', 'heralds', 'barons', 'dragons'] as const)
        .map(k => `${k}=${metric(team.epics?.[k], priorTeam?.epics?.[k])}`).join(', '),
      combatHeading,
      `Team Baron bouts=${metric(team.teamBaronBouts, priorTeam?.teamBaronBouts)}, team Baron kills=${metric(team.epics?.barons, priorTeam?.epics?.barons)}.`,
      `Seat combat totals: ` + combatMetricKeys.filter(k => k !== 'teamBaronBouts').map(k => k + '=' + metric(seat[k], priorSeat?.[k])).join(', '),
      `Seat ${seatId} avgCs10=${metric(seat.avgCs10, priorSeat?.avgCs10)}, avgFinalCS=${metric(seat.avgFinalCs, priorSeat?.avgFinalCs)}, KDA=${seat.kda} (${avgKdaText}/g), faults=${seat.faultCount}.`,
      `Seat totals (${seat.games} games): ` + (['missedCsOutOfRange', 'missedCsDeadOrRecalled', 'voidgrubKills', 'baronKills'] as const)
        .map(k => `${k}=${metric(seat[k], priorSeat?.[k])}`).join(', ') +
        (seat.combatActiveItemCasts !== undefined ? `, combatActiveItemCasts=${metric(seat.combatActiveItemCasts, priorSeat?.combatActiveItemCasts)}` : '') +
        (seat.shopRejections !== undefined ? `, shopRejections=${metric(seat.shopRejections, priorSeat?.shopRejections)}` : '') + '.',
      ...(flags.length > 0 ? [`BENCHMARK RED FLAGS vs ${latest.baselineTemplate}: ${flags.join(', ')} — fix fundamental lane/farming/survival execution instead of relying only on head-to-head chaos.`] : []),
      `Benchmark workspaceBytes=${metric(seat.workspaceBytes, priorSeat?.workspaceBytes)}, bloatWarnings=${seat.bloatWarnings?.join(', ') || (seat.bloatWarnings ? 'none' : 'n/a')}.`,
    );
  } else lines.push(`No external benchmark recorded through Gen ${sourceGen}.`);

  lines.push(sourceGen === 0
    ? 'Gen 0 baseline. No prior self-edit or prior BO5.'
    : `Prior self-edit Gen ${sourceGen - 1} -> Gen ${sourceGen}. changedFiles=[${input.changedFiles.map(f => f.kind + ' ' + f.path).join(', ') || 'none'}].`);
  lines.push(
    `Gen ${sourceGen} workspaceBytes=${metric(input.workspaceBytes, input.previousBytes)}, coreBloatWarnings=[${input.bloatWarnings.join(', ') || 'none'}].`,
    `Series record ${previousSeries ? recordText(previousSeries) + ' -> ' : ''}${recordText(currentSeries)}, avgCs10=${metric(cs10(currentSeries), cs10(previousSeries))}, avgDeaths=${metric(avgDeaths(currentSeries), avgDeaths(previousSeries))}.`,
  );
  if (sourceGen > 0 && input.changedFiles.length > 0) {
    const regressions: string[] = [];
    const curD = avgDeaths(currentSeries), prevD = avgDeaths(previousSeries);
    if (curD !== undefined && prevD !== undefined && curD - prevD >= 2.0) {
      regressions.push(`seriesAvgDeaths ${prevD} -> ${curD} (+${(curD - prevD).toFixed(1)}/g)`);
    }
    const curC = cs10(currentSeries), prevC = cs10(previousSeries);
    if (curC !== undefined && prevC !== undefined && curC - prevC <= -6.0) {
      regressions.push(`seriesAvgCs10 ${prevC} -> ${curC} (${(curC - prevC).toFixed(1)})`);
    }
    if (latest && previous && latest.generation === sourceGen) {
      const ls = latest.seats[seatId], ps = previous.seats[seatId];
      if (ls.compositeScore - ps.compositeScore <= -6.0) {
        regressions.push(`benchmarkScore ${ps.compositeScore} -> ${ls.compositeScore} (${(ls.compositeScore - ps.compositeScore).toFixed(2)})`);
      }
      if (ls.kda - ps.kda <= -0.8) {
        regressions.push(`benchmarkKDA ${ps.kda} -> ${ls.kda} (${(ls.kda - ps.kda).toFixed(2)})`);
      }
    }
    if (regressions.length > 0) {
      lines.push(
        `SELF-EDIT REGRESSION ALERT: Immediately after your Gen ${sourceGen - 1} -> Gen ${sourceGen} edits [${input.changedFiles.map(f => f.kind + ' ' + f.path).join(', ')}], performance regressed (${regressions.join(', ')}). Audit those exact modified thresholds/branches first and revert or recalibrate over-corrections instead of stacking new workarounds.`,
      );
    }
  }
  lines.push('Use these measurements to inspect your own changes. Decide whether to simplify or delete redundant patches.');
  return lines.join('\n');
}
