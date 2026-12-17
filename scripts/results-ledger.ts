import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export type Squad = 'USA' | 'CHN';
export type LedgerKind = 'bo5' | 'showcase_bo1' | 'local_scrim' | 'counterfactual';

/** One finished game. Every played game is recorded; curating showcase replays never removes ledger rows. */
export interface ResultLedgerEntry {
  matchId: string;
  seriesId: string;
  kind: LedgerKind;
  sourceGeneration: number | null;
  seed: number | null;
  bpMode: string | null;
  /** Map side to squad; null when the archive no longer records it. */
  sides: { blue: Squad; red: Squad } | null;
  winnerSquad: Squad;
  durationMin: number | null;
  source: 'live' | 'backfill';
  /** A replayed opener supersedes a void result without rewriting the historical row. */
  supersedesMatchId?: string;
  note?: string;
}

const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const squadOf = (trainingSide: string): Squad => (trainingSide === 'blue' ? 'USA' : 'CHN');
const key = (e: ResultLedgerEntry) => [e.matchId, e.seed ?? '', e.durationMin ?? '', e.winnerSquad].join('|');

export function readResultLedger(path: string): ResultLedgerEntry[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as ResultLedgerEntry);
}

/** Appends rows that are not already present. Existing rows are never rewritten. */
export function appendResultLedger(path: string, entries: readonly ResultLedgerEntry[]): number {
  const seen = new Set(readResultLedger(path).map(key));
  let added = 0;
  for (const entry of entries) {
    if (seen.has(key(entry))) continue;
    seen.add(key(entry));
    appendFileSync(path, JSON.stringify(entry) + '\n');
    added++;
  }
  return added;
}

export function summarizeResultLedger(history: readonly ResultLedgerEntry[]) {
  const voided = new Set(history.flatMap(e => e.supersedesMatchId ? [e.supersedesMatchId] : []));
  const entries = history.filter(e => !voided.has(e.matchId));
  const tally = (rows: readonly ResultLedgerEntry[]) => ({
    games: rows.length,
    usa: rows.filter((r) => r.winnerSquad === 'USA').length,
    chn: rows.filter((r) => r.winnerSquad === 'CHN').length,
  });
  const byKind = Object.fromEntries([...new Set(entries.map((e) => e.kind))].map((k) => [k, tally(entries.filter((e) => e.kind === k))]));
  const byGeneration = Object.fromEntries(
    [...new Set(entries.map((e) => e.sourceGeneration))].sort((a, b) => (a ?? -1) - (b ?? -1))
      .map((g) => [String(g), tally(entries.filter((e) => e.sourceGeneration === g))]),
  );
  return { total: tally(entries), byKind, byGeneration,
    usaBlueSide: tally(entries.filter((e) => e.sides?.blue === 'USA')), usaRedSide: tally(entries.filter((e) => e.sides?.red === 'USA')) };
}

type GameLike = { matchId: string; seed?: number; sides: { blue: string; red: string }; winningSquad: string; durationMin?: number };
type SeriesLike = { id: string; bpMode?: string; sourceGeneration?: number; games: GameLike[] };
function fromSeries(series: SeriesLike, kind: LedgerKind, note?: string): ResultLedgerEntry[] {
  return series.games.map((g) => ({
    matchId: g.matchId,
    seriesId: series.id,
    kind,
    sourceGeneration: series.sourceGeneration ?? null,
    seed: g.seed ?? null,
    bpMode: series.bpMode ?? null,
    sides: { blue: squadOf(g.sides.blue), red: squadOf(g.sides.red) },
    winnerSquad: squadOf(g.winningSquad),
    durationMin: g.durationMin ?? null,
    source: 'backfill',
    ...(note ? { note } : {}),
  }));
}

/** Rebuilds the historical rows for a campaign from archived series, git history and the 2026-12-11 deletion record. */
export function backfillCampaign(campaignId: string, dataDir = join(ROOT, 'data', 'showcase')): ResultLedgerEntry[] {
  const rows: ResultLedgerEntry[] = [];
  const bo5Root = join(dataDir, 'campaigns', campaignId, 'series');
  if (existsSync(bo5Root)) {
    for (const dir of readdirSync(bo5Root).filter((d) => /^bo5-\d+$/.test(d)).sort()) {
      const series = JSON.parse(readFileSync(join(bo5Root, dir, 'series.json'), 'utf8')) as SeriesLike;
      rows.push(...fromSeries(series, 'bo5'));
    }
  }
  const showcaseRoot = join(dataDir, 'series');
  for (const dir of readdirSync(showcaseRoot).filter((d) => d.startsWith(campaignId + '-gen') && d.includes('-showcase-bo1-')).sort()) {
    const path = join(showcaseRoot, dir, 'series.json');
    if (!existsSync(path)) continue;
    rows.push(...fromSeries(JSON.parse(readFileSync(path, 'utf8')) as SeriesLike, 'showcase_bo1'));
  }
  if (campaignId === 'worlds-s16-s1') {
    const deleted = 'data/showcase/series/worlds-s16-s1-gen18-showcase-bo1-r1/series.json';
    try {
      const raw = execFileSync('git', ['show', 'b7a8ddf:' + deleted], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });
      rows.push(...fromSeries(JSON.parse(raw) as SeriesLike, 'showcase_bo1', 'Deleted from disk on 2026-12-11; restored from git b7a8ddf'));
    } catch { /* The row is still covered by the manual record below when git history is unavailable. */ }
    for (const tag of ['r1-rerun', 'r3']) {
      rows.push({ matchId: `worlds-s16-s1-gen18-showcase-bo1-${tag}-game-1`, seriesId: `worlds-s16-s1-gen18-showcase-bo1-${tag}`,
        kind: 'showcase_bo1', sourceGeneration: 18, seed: null, bpMode: null, sides: null, winnerSquad: 'CHN',
        durationMin: null, source: 'backfill',
        note: 'CHN win deleted on 2026-12-11 before commit; result from docs/fix-plans/2026-12-11-02 (sides unknown)' });
    }
  }
  return rows;
}

function main() {
  const [command = 'summary', campaignId = 'worlds-s16-s1'] = process.argv.slice(2);
  const path = join(ROOT, 'data', 'showcase', 'campaigns', campaignId, 'results-ledger.jsonl');
  if (command === 'backfill') {
    const added = appendResultLedger(path, backfillCampaign(campaignId));
    console.log(JSON.stringify({ path, added }));
  }
  console.log(JSON.stringify(summarizeResultLedger(readResultLedger(path)), null, 2));
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main();
