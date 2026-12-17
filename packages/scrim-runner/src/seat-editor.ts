import { createHash } from 'node:crypto';
import { WorkspaceFormatError } from '@arena/sandbox';
import type { WorkspaceFiles } from '@arena/sandbox';

export type SeatQuery =
  | { op: 'read_file'; path: string; start?: number; end?: number }
  | { op: 'search_code'; text: string; path?: string }
  | { op: 'get_action_trace'; game: number; tick: number }
  | { op: 'run_anomaly_clip'; game?: number; tick?: number; durationTicks?: number }
  | { op: 'run_scenario'; champion: string }
  | { op: 'run_scrim' | 'run_static_check' | 'diff_workspace' };

export interface SeatEditor {
  allowDraft: boolean;
  focus?: readonly string[];
  queries?: readonly SeatQuery[];
  /** Local transaction boundary. Never serialized into player input. */
  exchange?: (prompt: string, send: () => Promise<string>) => Promise<string>;
}

export function parseSeatQueries(value: unknown): SeatQuery[] {
  if (!Array.isArray(value) || value.length > 6) throw new WorkspaceFormatError('Expected up to six workspace queries');
  for (const q of value) {
    if (!q || typeof q !== 'object') throw new WorkspaceFormatError('Invalid workspace query');
    const position = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 1;
    const path = (p: unknown) => typeof p === 'string' && p.length > 0 && p.length <= 200;
    if (q.op === 'read_file' && path(q.path) && (q.start === undefined || position(q.start)) &&
        (q.end === undefined || position(q.end) && q.end >= (q.start ?? 1))) continue;
    if (q.op === 'search_code' && (q.path === undefined || path(q.path)) &&
        typeof q.text === 'string' && q.text.length && q.text.length <= 160) continue;
    if (q.op === 'get_action_trace' && position(q.game) && q.game <= 5 && position(q.tick)) continue;
    if (
      q.op === 'run_anomaly_clip' &&
      (q.game === undefined || (position(q.game) && q.game <= 5)) &&
      (q.tick === undefined || position(q.tick)) &&
      (q.durationTicks === undefined ||
        (Number.isSafeInteger(q.durationTicks) && q.durationTicks >= 20 && q.durationTicks <= 600))
    )
      continue;
    if (q.op === 'run_scenario' && typeof q.champion === 'string' && /^[a-z0-9_]{1,50}$/.test(q.champion)) continue;
    if (['run_scrim', 'run_static_check', 'diff_workspace'].includes(q.op)) continue;
    throw new WorkspaceFormatError('Unknown workspace operation or invalid arguments');
  }
  return value;
}

// A line address binds the exact path, entire source revision and line number.
// Labels are for editing only. The sandbox sees plain source.
function lineAddress(path: string, source: string) {
  const hash = createHash('sha256').update(path).update('\0').update(source);
  return (line: number) => line + '@' + hash.copy().update('\0'+line).digest('hex').slice(0, 6);
}

export function replaceSeatLines(path: string, source: string, changes: unknown, visible: ReadonlySet<number>): string {
  if (!Array.isArray(changes) || !changes.length) throw new WorkspaceFormatError('Expected nonempty ranges in ' + path);
  const id = lineAddress(path, source);
  const lines = source.split('\n');
  const ranges = changes.map(change => {
    const start = Number(String(change?.from).split('@')[0]);
    const end = Number(String(change?.to ?? change?.from).split('@')[0]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || start > end || end > lines.length ||
        change?.from !== id(start) || (change.to ?? change.from) !== id(end) || typeof change.replace !== 'string')
      throw new WorkspaceFormatError('Invalid or stale line address in ' + path + ' near line ' + start + '. Copy both labels from the current revision.');
    for (let n = start; n <= end; n++) if (!visible.has(n))
      throw new WorkspaceFormatError('Range crosses omitted lines in ' + path + ' near line ' + n);
    return { start, end, text: change.replace as string };
  }).sort((a,b) => b.start - a.start);
  let boundary = lines.length + 1;
  for (const { start, end, text } of ranges) {
    if (end >= boundary) throw new WorkspaceFormatError('Overlapping edit ranges in ' + path);
    const count = end - start + 1;
    if (text === '') lines.splice(start - 1, count);
    else lines.splice(start - 1, count, text.replace(/\r?\n$/, ''));
    boundary = start;
  }
  return lines.join('\n');
}

// Build a bounded view of this seat's immutable snapshot. No filesystem access,
// model-controlled regular expressions, or reads of other workspaces.
export function seatSourceView(files: WorkspaceFiles, editor: SeatEditor, evidence: string, played: readonly string[]) {
  const paths = Object.keys(files).sort();
  const lines = new Map(paths.map(p => [p, files[p]!.split('\n')]));
  const selected = new Map<string, Set<number>>();
  const status: string[] = [];
  let remaining = 142_000;
  const add = (path: string, start = 1, end = Infinity) => {
    const rows = lines.get(path);
    if (!rows) return 0;
    let found = 0;
    const chosen = selected.get(path) ?? new Set<number>();
    selected.set(path, chosen);
    for (let n = Math.max(1, start); n <= Math.min(rows.length, end); n++) {
      if (!chosen.has(n)) {
        const cost = rows[n-1]!.length + 15;
        if (cost > remaining) break;
        remaining -= cost;
        chosen.add(n);
      }
      found++;
    }
    return found;
  };
  for (const q of editor.queries ?? []) {
    if (q.op === 'read_file') {
      const start = q.start ?? 1;
      const count = add(q.path, start, Math.min(q.end ?? Infinity, start + 399));
      status.push(q.path + ' read ' + count + ' lines from ' + start);
    }
    if (q.op === 'search_code') {
      let hits = 0;
      for (const [p, rows] of lines) {
        if (q.path && q.path !== p) continue;
        for (let i = 0; i < rows.length && hits < 12; i++) {
          if (rows[i]!.includes(q.text)) {
            if (add(p, i-5, i+7)) hits++;
          }
        }
      }
      status.push('Search ' + JSON.stringify(q.text) + ' returned ' + hits + ' windows (limit 12)');
    }
  }
  // Include precise diagnostics first, even if several large files compete for space.
  for (const match of evidence.matchAll(/([\w./-]+\.js)(?:[:#]|\s*\(?L| near line )(\d{1,6})(?:-L?(\d{1,6}))?/g)) {
    const n = Number(match[2]);
    add(match[1]!, n-18, Math.min(n+60, Number(match[3] ?? n)+18));
  }
  const mentioned = [...new Set(evidence.match(/[\w/-]+\.js\b/g) ?? [])];
  const priority = new Set(['notes.md', 'team_notes.md', ...(editor.focus ?? []), 'index.js',
    ...played.map(slug => 'heroes/' + slug + '.js'), ...mentioned, 'base.js', ...paths]);
  // Include module interfaces and call sites so the player can choose what to inspect next.
  for (const p of paths) {
    const rows = lines.get(p)!;
    if (!p.endsWith('.js') || p.startsWith('heroes/') && !played.includes(p.slice(7,-3))) continue;
    for (let i=0; i<rows.length; i++) {
      if (/^(?:function |module\.exports|exports\.|const \w+\s*=\s*require\()/.test(rows[i]!) && rows[i]!.length < 400)
        add(p, i+1, i+1);
    }
  }
  for (const p of priority) add(p);
  const blocks: string[] = [];
  const manifest = paths.map(p => {
    const rows = lines.get(p)!;
    const chosen = selected.get(p);
    if (chosen?.size) {
      const id = lineAddress(p, files[p]!);
      blocks.push('File ' + p);
      let last = 0;
      for (const n of [...chosen].sort((a,b) => a-b)) {
        if (n !== last+1) blocks.push('... omitted ...');
        blocks.push(id(n) + '|' + rows[n-1]);
        last = n;
      }
    }
    return [p, rows.length, chosen?.size ?? 0];
  });
  return { manifest, status, source: blocks.join('\n'), selected };
}

// Optional contestant code. Runs inside the same VM, under the same fuel limit,
// with state, priorities and thresholds supplied exclusively by the player.
export const DECISION_MODULE = `// Each key must identify a goal AND its target. Offer only currently valid choices.
// Recompute actions every tick. No stale action is replayed when an offer expires.
exports.choose = function (previous, tick, offers) {
  let active, best;
  for (const item of offers) {
    if (!item || !Number.isFinite(item.priority)) continue;
    if (previous && previous.key === item.key) active = item;
    if (!best || item.priority > best.priority) best = item;
  }
  if (!best) return null;
  const held = active && tick >= previous.since && tick < previous.until;
  const winner = held && !best.interrupt ? active : best;
  const same = previous && winner.key === previous.key && tick >= previous.since;
  const since = same ? previous.since : tick;
  const until = same ? previous.until : tick + Math.max(0, winner.holdTicks || 0);
  return { state: { key: winner.key, since, until }, action: winner.action,
    switched: !!previous && !same, deferred: best.key !== winner.key ? best.key : null };
};
// Enter and leave are separate conditions. Leave takes precedence.
exports.latch = (active, enter, leave) => !leave && (!!active || !!enter);
// Track progress toward a persistent goal. Call only when movement is expected.
exports.progress = function (previous, key, tick, distance, gain, waitTicks) {
  if (!previous || key !== previous.key || tick < previous.since ||
      distance < previous.distance && previous.distance - distance >= gain)
    return { key, distance, since: tick, stalled: false };
  return { key, distance: previous.distance, since: previous.since,
    stalled: tick - previous.since >= waitTicks };
};
// Skill timer only. Check hero mechanics, control, cost, range and target separately.
exports.timerReady = function (skill, tick) {
  if (!skill || !skill.rank) return false;
  if (skill.recastUntil > tick) return (skill.recastReadyAt || 0) <= tick;
  return skill.cooldownTicks === 0 && skill.charges !== 0;
};
// Enter at or below enterAtOrBelow; hold until value exceeds leaveAbove.
exports.deadband = (active, value, enterAtOrBelow, leaveAbove) => !(value > leaveAbove) && (!!active || value <= enterAtOrBelow);
`;
