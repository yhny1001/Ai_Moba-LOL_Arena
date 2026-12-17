import { expect, it } from 'vitest';
import { bySeat } from '../packages/scrim-runner/src/common.js';
import { benchmarkPair, formatBenchmarkFeedback } from './s16-benchmark.js';
import type { BenchmarkRecord } from './s16-benchmark.js';

function benchmark(generation: number): BenchmarkRecord {
  const team = { wins: 3, games: 4, avgGoldDiff: 350, avgDurationMin: 30 };
  return {
    ts: '', generation, campaignId: 'v6', baselineTemplate: 'lol_sparring',
    usaVsBaseline: team, chnVsBaseline: { ...team, wins: 1, avgGoldDiff: -400 },
    seats: bySeat(() => ({ ...team, kills: 5, deaths: 2, assists: 3, kda: 4, avgCs10: 45, avgFinalCs: 150,
      faultCount: 0, workspaceBytes: 12000, activeModuleCount: 4, specialistCount: 1, compositeScore: 42 })),
  };
}
const series = { wins: 2, losses: 3, csAt10Min: { total: 206, samples: 5 }, deaths: 10 };

it('shows a Gen 0 baseline without inventing prior edits or turning unmeasured legacy totals into zeroes', () => {
  const baseline = benchmark(0);
  const evidence = formatBenchmarkFeedback({
    seatId: 'R2', sourceGen: 0, benchmarks: benchmarkPair([baseline], 'v6', 0),
    changedFiles: [{ path: 'seed.js', kind: 'add' }], currentSeries: series, workspaceBytes: 12000, bloatWarnings: [],
  });
  expect(evidence).toContain('[EXTERNAL BENCHMARK & PRIOR-ROUND DELTA]');
  expect(evidence).toContain('Gen 0 vs lol_sparring (baseline measurement). Team 1W-3L, winRate=25%, avgGoldDiff=-400g');
  expect(evidence).toContain('voidgrubSteals=n/a');
  expect(evidence).toContain('missedCsOutOfRange=n/a');
  expect(evidence).toContain('earlyUltSelfCancels=n/a');
  expect(evidence).toContain('bloatWarnings=n/a');
  expect(evidence).toContain('No prior self-edit');
  expect(evidence).not.toContain('seed.js');
});

it('compares measured generations against the same opponent and reports the immediate self-edit separately', () => {
  const older = benchmark(1), latest = benchmark(3);
  older.seats.B2.avgCs10 = 51;
  older.seats.B2.missedCsOutOfRange = 10;
  older.usaVsBaseline.wins = 1;
  latest.seats.B2 = { ...latest.seats.B2, missedCsOutOfRange: 12, missedCsDeadOrRecalled: 0, voidgrubKills: 4,
    baronKills: 1, earlyUltSelfCancels: 2, missedSmiteInPit: 1, bloatWarnings: ['jungle.js oversized'] };
  latest.usaVsBaseline.teamBaronBouts = 7;
  latest.usaVsBaseline.epics = { voidgrubs: 6, voidgrubSteals: 2, heralds: 1, barons: 2, dragons: 3 };
  const pair = benchmarkPair([latest, { ...benchmark(2), baselineTemplate: 'lol_baseline' }, benchmark(6),
    { ...benchmark(4), campaignId: 'other' }, older], 'v6', 4);
  expect([pair.previous?.generation, pair.latest?.generation]).toEqual([1, 3]);
  const evidence = formatBenchmarkFeedback({
    seatId: 'B2', sourceGen: 4, benchmarks: pair, currentSeries: series,
    previousSeries: { ...series, wins: 3, losses: 1 }, previousBytes: 14000, workspaceBytes: 13000,
    bloatWarnings: [], changedFiles: [{ kind: 'delete', path: 'old.js' }, { kind: 'modify', path: 'jungle.js' }],
  });
  for (const detail of ['winRate=75% (Δ+50pp)', 'avgCs10=45 (Δ-6)', 'missedCsOutOfRange=12 (Δ+2)',
    'missedCsDeadOrRecalled=0', 'voidgrubSteals=2', 'voidgrubKills=4', 'baronKills=1', 'jungle.js oversized',
    'Gen 3 -> Gen 4', 'changedFiles=[delete old.js, modify jungle.js]', 'workspaceBytes=13000 (Δ-1000)',
    '3W-1L -> 2W-3L', 'Team Baron bouts=7, team Baron kills=2', 'earlyUltSelfCancels=2', 'missedSmiteInPit=1']) expect(evidence).toContain(detail);
});

it('flags laner CS@10 < 50, shop rejections, and reports combatActiveItemCasts deltas', () => {
  const prev = benchmark(0), cur = benchmark(1);
  prev.seats.B1 = { ...prev.seats.B1, avgCs10: 55, combatActiveItemCasts: 2, shopRejections: 0 };
  cur.seats.B1 = { ...cur.seats.B1, avgCs10: 44, combatActiveItemCasts: 6, shopRejections: 3 };
  const evidence = formatBenchmarkFeedback({
    seatId: 'B1', sourceGen: 1, benchmarks: benchmarkPair([prev, cur], 'v6', 1),
    changedFiles: [{ kind: 'modify', path: 'base.js' }], currentSeries: series, workspaceBytes: 12000, bloatWarnings: [],
  });
  expect(evidence).toContain('lowCS@10=44');
  expect(evidence).toContain('shopRejections=3');
  expect(evidence).toContain('combatActiveItemCasts=6 (Δ+4)');
});

it('emits SELF-EDIT REGRESSION ALERT when prior generation edits coincide with death spike or benchmark score drop', () => {
  const prev = benchmark(0), cur = benchmark(1);
  prev.seats.B3 = { ...prev.seats.B3, compositeScore: 52, kda: 2.8 };
  cur.seats.B3 = { ...cur.seats.B3, compositeScore: 31, kda: 1.1 };
  const evidence = formatBenchmarkFeedback({
    seatId: 'B3',
    sourceGen: 1,
    benchmarks: benchmarkPair([prev, cur], 'v6', 1),
    changedFiles: [{ kind: 'modify', path: 'lane-safety.js' }, { kind: 'modify', path: 'base.js' }],
    previousSeries: { wins: 3, losses: 1, csAt10Min: { total: 310, samples: 4 }, deaths: 12 },
    currentSeries: { wins: 1, losses: 3, csAt10Min: { total: 256, samples: 4 }, deaths: 28 },
    workspaceBytes: 12000,
    bloatWarnings: [],
  });
  expect(evidence).toContain('SELF-EDIT REGRESSION ALERT');
  expect(evidence).toContain('modify lane-safety.js, modify base.js');
  expect(evidence).toContain('seriesAvgDeaths 3 -> 7 (+4.0/g)');
  expect(evidence).toContain('seriesAvgCs10 77.5 -> 64 (-13.5)');
  expect(evidence).toContain('benchmarkScore 52 -> 31 (-21.00)');
});
