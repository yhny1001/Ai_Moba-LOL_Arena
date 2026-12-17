import { createHash } from 'node:crypto';
import { SEAT_IDS, ScrimGenerationRecordSchema } from '@arena/protocol';
import type { BatchScrimTelemetry, Expression, MatchScrimTelemetry, ScrimGenerationRecord, SeatId } from '@arena/protocol';
import type { WorkspaceFiles } from '@arena/sandbox';
import { workspaceDiagnostics } from './diagnostics.js';
import { bySeat } from './common.js';

type Line = { op: ' ' | '+' | '-'; text: string };
function lengths(a: string[], b: string[]) {
  const row = new Uint32Array(b.length + 1);
  for (const x of a) {
    let diagonal = 0;
    for (let j = 0; j < b.length; j++) {
      const old = row[j + 1]!;
      row[j + 1] = x === b[j] ? diagonal + 1 : Math.max(row[j]!, old);
      diagonal = old;
    }
  }
  return row;
}
// Hirschberg LCS keeps the working rows linear in the file length, including for
// workspaces with thousands of short lines. Equal prefixes/suffixes skip the DP.
function edits(a: string[], b: string[], out: Line[]) {
  let start = 0,
    ae = a.length,
    be = b.length;
  while (start < ae && start < be && a[start] === b[start]) {
    out.push({ op: ' ', text: a[start]! });
    start++;
  }
  while (ae > start && be > start && a[ae - 1] === b[be - 1]) {
    ae--;
    be--;
  }
  const x = a.slice(start, ae),
    y = b.slice(start, be);
  if (x.length < 2 || !y.length) {
    const found = x.length ? y.indexOf(x[0]!) : -1;
    if (found < 0) for (const text of x) out.push({ op: '-', text });
    y.forEach((text, i) => out.push({ op: i === found ? ' ' : '+', text }));
  } else {
    const mid = Math.floor(x.length / 2),
      left = x.slice(0, mid),
      right = x.slice(mid);
    const f = lengths(left, y),
      r = lengths([...right].reverse(), [...y].reverse());
    let split = 0;
    for (let j = 1; j <= y.length; j++) if (f[j]! + r[y.length - j]! > f[split]! + r[y.length - split]!) split = j;
    edits(left, y.slice(0, split), out);
    edits(right, y.slice(split), out);
  }
  for (let i = ae; i < a.length; i++) out.push({ op: ' ', text: a[i]! });
}
export function computeWorkspaceDiffs(before: WorkspaceFiles, after: WorkspaceFiles) {
  const paths = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return paths
    .filter((path) => before[path] !== after[path])
    .map((path) => {
      const old = before[path],
        next = after[path];
      const kind = old === undefined ? 'add' : next === undefined ? 'delete' : 'modify';
      const header =
        '--- ' +
        (old === undefined ? '/dev/null' : 'a/' + path) +
        '\n+++ ' +
        (next === undefined ? '/dev/null' : 'b/' + path) +
        '\n';
      const lines = (s?: string) => s?.match(/[^\n]*\n|[^\n]+$/g) ?? [];
      const changes: Line[] = [];
      edits(lines(old), lines(next), changes);
      const hunks: { start: number; end: number }[] = [];
      changes.forEach((c, i) => {
        if (c.op === ' ') return;
        const start = Math.max(0, i - 3),
          end = Math.min(changes.length, i + 4),
          last = hunks.at(-1);
        if (last && start <= last.end) last.end = end;
        else hunks.push({ start, end });
      });
      let unifiedDiff = header,
        oldLine = 1,
        newLine = 1,
        cursor = 0;
      for (const { start, end } of hunks) {
        oldLine += start - cursor;
        newLine += start - cursor;
        const part = changes.slice(start, end),
          removed = part.filter((c) => c.op !== '+').length,
          added = part.filter((c) => c.op !== '-').length;
        unifiedDiff +=
          '@@ -' +
          (removed ? oldLine : oldLine - 1) +
          ',' +
          removed +
          ' +' +
          (added ? newLine : newLine - 1) +
          ',' +
          added +
          ' @@\n';
        for (const c of part)
          unifiedDiff += c.op + c.text + (c.text.endsWith('\n') ? '' : '\n\\ No newline at end of file\n');
        oldLine += removed;
        newLine += added;
        cursor = end;
      }
      return { path, kind, unifiedDiff } satisfies ScrimGenerationRecord['seats'][SeatId]['changedFiles'][number];
    });
}
export function workspaceVersion(files: WorkspaceFiles, prefix: string) {
  const entries = Object.keys(files).sort().map(path => [path, files[path]]);
  return prefix + '-' + createHash('sha256').update(JSON.stringify(entries)).digest('hex').slice(0, 16);
}
export interface Revision {
  files: WorkspaceFiles;
  summary: string;
  expression: Expression;
}
export type SeatFiles = Readonly<Record<SeatId, WorkspaceFiles>>;
export type ProviderName = ScrimGenerationRecord['provider'];

/** Data integrity, not a win-rate gate: a child generation is judged on new games played by its parent's code. */
export function assertFreshEvaluation(
  parent: ScrimGenerationRecord,
  evaluation: BatchScrimTelemetry | null | undefined,
  matches: readonly MatchScrimTelemetry[] = [],
): BatchScrimTelemetry {
  if (!evaluation) throw new Error(`Generation ${parent.generation + 1} needs new games played by generation ${parent.generation}`);
  if (evaluation.campaignId !== parent.campaignId || evaluation.generation !== parent.generation)
    throw new Error(`Evaluation was played by ${evaluation.campaignId} generation ${evaluation.generation}, not parent generation ${parent.generation}`);
  const credited = new Set(parent.evaluation?.matchIds ?? []);
  const reused = evaluation.matchIds.filter((id) => credited.has(id));
  if (reused.length) throw new Error(`Evaluation reuses games already credited to generation ${parent.generation}: ${reused.join(', ')}`);
  for (const match of matches) {
    if (!evaluation.matchIds.includes(match.matchId)) continue;
    for (const id of SEAT_IDS) {
      const seat = match.seats[id], expected = parent.seats[seat.trainingSeat].version;
      if (seat.version !== expected)
        throw new Error(`${match.matchId}: ${seat.trainingSeat} ran ${seat.version}, but generation ${parent.generation} is ${expected}`);
    }
  }
  return evaluation;
}

export function buildGenerationRecord(input: {
  campaignId: string;
  generation: number;
  provider: ProviderName;
  revisions: Readonly<Record<SeatId, Revision>>;
  previous?: { record: ScrimGenerationRecord; files: SeatFiles };
  evaluation?: BatchScrimTelemetry;
  /** When supplied, every credited match must have run the parent's recorded seat versions. */
  evaluationMatches?: readonly MatchScrimTelemetry[];
}): ScrimGenerationRecord {
  const { generation, campaignId, provider, previous, evaluation } = input;
  if (previous) assertFreshEvaluation(previous.record, evaluation, input.evaluationMatches);
  return ScrimGenerationRecordSchema.parse({
    campaignId,
    generation,
    provider,
    previousGeneration: previous?.record.generation ?? null,
    evaluation: evaluation ?? null,
    seats: bySeat((id) => {
      const { files, summary, expression } = input.revisions[id];
      const { activeModuleCount, specialistChampions } = workspaceDiagnostics(files);
      return {
        previousVersion: previous?.record.seats[id].version ?? null,
        version: workspaceVersion(files, 'v' + generation),
        activeModuleCount, specialistChampions,
        summary,
        expression,
        changedFiles: computeWorkspaceDiffs(previous?.files[id] ?? {}, files),
      };
    }),
  });
}
