import type { WorkspaceFiles } from '@arena/sandbox';
import type { ActionWindow } from './action-review.js';

export interface IntentTagSite {
  tag: string;
  file: string;
  line: number;
  snippet: string;
}

export interface ControlOverrideSite {
  file: string;
  line: number;
  kind: 'short_circuit' | 'move_override';
  conditionSnippet: string;
}

export interface SeatIntentMap {
  intents: IntentTagSite[];
  byTag: Record<string, IntentTagSite[]>;
  overrides: ControlOverrideSite[];
}

export interface OrderFlipDiff {
  tick: number;
  changedKeys: readonly string[];
}

export interface BuildSeatControlXRayParams {
  files: WorkspaceFiles;
  windows?: readonly ActionWindow[];
  observedTags?: readonly (readonly [tag: string, ticks: number])[];
  orderFlipDiffs?: readonly OrderFlipDiff[];
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'case',
  'throw',
  'typeof',
  'void',
  'delete',
  'in',
  'instanceof',
  'yield',
  'await',
]);

function canStartRegexLiteral(source: string, slashIndex: number): boolean {
  let k = slashIndex - 1;
  while (k >= 0 && (source[k] === ' ' || source[k] === '\t' || source[k] === '\r' || source[k] === '\n')) k--;
  if (k < 0) return true;
  const prev = source[k]!;
  if ('(,=:[!&|?{};~^+-*%<>'.includes(prev)) return true;
  if (/[A-Za-z_$]/.test(prev)) {
    let start = k;
    while (start > 0 && /[A-Za-z0-9_$]/.test(source[start - 1]!)) start--;
    return REGEX_PRECEDING_KEYWORDS.has(source.slice(start, k + 1));
  }
  return false;
}

/**
 * Replaces JS comments with spaces while keeping exact character offsets,
 * newlines, string literals, and single-line regex literals intact.
 */
function stripCommentsPreservingLines(source: string): string {
  const out: string[] = [];
  const n = source.length;
  let i = 0;
  while (i < n) {
    const ch = source[i]!;
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out.push(ch);
      i++;
      while (i < n) {
        const c = source[i]!;
        out.push(c);
        i++;
        if (c === '\\' && i < n) {
          out.push(source[i]!);
          i++;
        } else if (c === quote) {
          break;
        }
      }
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      out.push(' ', ' ');
      i += 2;
      while (i < n && source[i] !== '\n') {
        out.push(' ');
        i++;
      }
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      out.push(' ', ' ');
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        out.push(source[i] === '\n' ? '\n' : ' ');
        i++;
      }
      if (i < n) {
        out.push(' ', ' ');
        i += 2;
      }
      continue;
    }
    if (ch === '/' && canStartRegexLiteral(source, i)) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n && source[j] !== '\n') {
        const c = source[j]!;
        if (c === '\\' && j + 1 < n && source[j + 1] !== '\n') {
          j += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          closed = true;
          j++;
          while (j < n && /[dgimsuvy]/.test(source[j]!)) j++;
          break;
        }
        j++;
      }
      if (closed) {
        out.push(' '.repeat(j - i));
        i = j;
        continue;
      }
    }
    out.push(ch);
    i++;
  }
  return out.join('');
}

function buildLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function lineAtOffset(lineStarts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (lineStarts[mid]! <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return Math.max(1, hi + 1);
}

function compactSnippet(raw: string, maxLen = 96): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  return collapsed.length <= maxLen ? collapsed : collapsed.slice(0, maxLen - 3) + '...';
}

function skipString(source: string, start: number): number {
  const quote = source[start]!;
  let i = start + 1;
  while (i < source.length) {
    const c = source[i]!;
    i++;
    if (c === '\\' && i < source.length) i++;
    else if (c === quote) break;
  }
  return i;
}

function scanBalancedValueEnd(clean: string, fromOffset: number, stopAtParen = false): number {
  const limit = Math.min(clean.length, fromOffset + 640);
  let depth = 0;
  let i = fromOffset;
  let seenToken = false;
  while (i < limit) {
    const ch = clean[i]!;
    if (ch === "'" || ch === '"' || ch === '`') {
      seenToken = true;
      i = skipString(clean, i);
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      seenToken = true;
      depth++;
      i++;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) {
        if (ch === '}' || ch === ']' || stopAtParen) break;
      }
      depth--;
      if (depth < 0) break;
      i++;
      continue;
    }
    if (depth === 0) {
      if (ch === ';' || ch === ',') break;
      if (ch === '\n' && seenToken) {
        const before = clean.slice(fromOffset, i).trimEnd();
        const after = clean.slice(i + 1, Math.min(limit, i + 96)).trimStart();
        const continuesBefore = /(?:[?:=+]|\|\||&&|\?\?)$/.test(before);
        const continuesAfter = /^(?:[?:+]|\|\||&&|\?\?)/.test(after);
        if (!continuesBefore && !continuesAfter) break;
      }
    }
    if (!/\s/.test(ch)) seenToken = true;
    i++;
  }
  return i;
}

function extractCallArgumentSpan(
  clean: string,
  openParenOffset: number,
  argIndex: number,
): { text: string; startOffset: number } | undefined {
  const limit = Math.min(clean.length, openParenOffset + 800);
  let depth = 1;
  let currentArg = 0;
  let argStart = openParenOffset + 1;
  let i = openParenOffset + 1;
  while (i < limit && depth > 0) {
    const ch = clean[i]!;
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipString(clean, i);
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++;
      i++;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      depth--;
      if (depth === 0) {
        if (currentArg === argIndex) {
          return { text: clean.slice(argStart, i), startOffset: argStart };
        }
        return undefined;
      }
      i++;
      continue;
    }
    if (ch === ',' && depth === 1) {
      if (currentArg === argIndex) {
        return { text: clean.slice(argStart, i), startOffset: argStart };
      }
      currentArg++;
      argStart = i + 1;
    }
    i++;
  }
  return undefined;
}

function unescapeJsString(body: string): string {
  return body.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[nrtbfv0'"\\])/g, (_, seq: string) => {
    if (seq[0] === 'u' || seq[0] === 'x') return String.fromCharCode(parseInt(seq.slice(1), 16));
    switch (seq) {
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      case '0':
        return '\0';
      default:
        return seq;
    }
  });
}

function extractAssignedStringLiterals(
  expr: string,
  exprStartOffset: number,
): { tag: string; offset: number }[] {
  const found: { tag: string; offset: number }[] = [];
  const n = expr.length;
  let i = 0;
  while (i < n) {
    const ch = expr[i]!;
    if (ch !== "'" && ch !== '"' && ch !== '`') {
      i++;
      continue;
    }
    const litStart = i;
    const litEnd = skipString(expr, i);
    const rawBody = expr.slice(litStart + 1, Math.max(litStart + 1, litEnd - 1));
    i = litEnd;
    if (ch === '`' && rawBody.includes('${')) continue;

    const before = expr.slice(0, litStart);
    const after = expr.slice(litEnd);

    // Filter out condition literals in ternaries/guards (e.g. `kind === 'voidgrubs' ? '进坑抢虫' : '进坑惩戒'`).
    if (/(?:===?|!==?|[<>]=?)\s*\(*\s*$/.test(before)) continue;
    if (/^\s*\)*\s*(?:===?|!==?|[<>]=?)/.test(after)) continue;
    if (/\b(?:includes|startsWith|endsWith|indexOf|has|get|require|primitive|case|in)\s*\(?\s*$/.test(before)) continue;
    if (/^\s*\.\s*(?:includes|startsWith|endsWith|indexOf|test)\b/.test(after)) continue;
    if (/\[[^\]]*$/.test(before) && /^[^\]]*\]\s*\.\s*(?:includes|indexOf)\b/.test(after)) continue;

    const tag = unescapeJsString(rawBody).trim();
    if (!tag || tag.length > 40) continue;
    found.push({ tag, offset: exprStartOffset + litStart });
  }
  return found;
}

const RESERVED_ALIAS_WORDS = new Set([
  'intentTag',
  'true',
  'false',
  'null',
  'undefined',
  'this',
  'return',
]);

function splitTopLevelParams(paramList: string): string[] {
  const params: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < paramList.length; i++) {
    const ch = paramList[i]!;
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipString(paramList, i) - 1;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      params.push(paramList.slice(start, i));
      start = i + 1;
    }
  }
  if (paramList.slice(start).trim()) params.push(paramList.slice(start));
  return params;
}

function discoverIntentHelpers(clean: string): Map<string, number> {
  const helpers = new Map<string, number>([
    ['attack', 1],
    ['farmAttack', 1],
    ['rally', 1],
    ['keepSpacing', 1],
    ['stage', 5],
  ]);
  const declRe =
    /(?:function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\(([^)]*)\)\s*=>)/g;
  for (const m of clean.matchAll(declRe)) {
    const fnName = m[1] ?? m[3];
    const rawParams = m[2] ?? m[4] ?? '';
    if (!fnName) continue;
    const params = splitTopLevelParams(rawParams).map((p) => p.split('=')[0]!.trim());
    const exactIdx = params.findIndex((p) => p === 'intentTag');
    if (exactIdx >= 0) {
      helpers.set(fnName, exactIdx);
      continue;
    }
    const tagIdx = params.findIndex((p) => p === 'tag');
    if (tagIdx >= 0) {
      const bodySlice = clean.slice(m.index, Math.min(clean.length, m.index + m[0].length + 220));
      if (/\b(?:intentTag|attack|farmAttack|rally|keepSpacing)\b/.test(bodySlice)) {
        helpers.set(fnName, tagIdx);
      }
    }
  }
  return helpers;
}

function discoverIntentAliases(clean: string): Set<string> {
  const aliases = new Set<string>();
  for (const m of clean.matchAll(/\bintentTag\s*=(?!=)\s*([A-Za-z_$][\w$]*)\s*[;,}\n)]/g)) {
    const name = m[1]!;
    if (!RESERVED_ALIAS_WORDS.has(name)) aliases.add(name);
  }
  for (const m of clean.matchAll(/(?:^|[{,]\s*)intentTag\s*:\s*([A-Za-z_$][\w$]*)\s*[,}\n]/gm)) {
    const name = m[1]!;
    if (!RESERVED_ALIAS_WORDS.has(name)) aliases.add(name);
  }
  return aliases;
}

function indentWidth(rawLine: string): number {
  let width = 0;
  for (const ch of rawLine) {
    if (ch === '\t') width += 2;
    else if (ch === ' ') width += 1;
    else break;
  }
  return width;
}

function buildConditionSnippet(
  rawLines: readonly string[],
  cleanLines: readonly string[],
  lineIdx: number,
): string {
  const currentClean = cleanLines[lineIdx] ?? '';
  const currentRaw = rawLines[lineIdx] ?? '';
  if (/\bif\s*\(/.test(currentClean)) {
    return compactSnippet(currentRaw, 112);
  }
  // Multi-line `if (...)` header directly preceding this statement without opening brace
  for (let k = lineIdx - 1; k >= Math.max(0, lineIdx - 5); k--) {
    const prevClean = cleanLines[k]?.trim() ?? '';
    if (!prevClean) break;
    if (/\b(?:else\s+)?if\s*\(/.test(prevClean) && !/[{};]\s*$/.test(prevClean)) {
      return compactSnippet(rawLines.slice(k, lineIdx + 1).join(' '), 112);
    }
    if (/[{};]\s*$/.test(prevClean)) break;
  }
  // Enclosing `if (...) {` block at shallower indentation
  const curIndent = indentWidth(currentRaw);
  for (let k = lineIdx - 1; k >= Math.max(0, lineIdx - 14); k--) {
    const prevRaw = rawLines[k] ?? '';
    const prevClean = cleanLines[k]?.trim() ?? '';
    if (!prevClean) continue;
    if (indentWidth(prevRaw) < curIndent && /\b(?:else\s+)?if\s*\(/.test(prevClean)) {
      return `${compactSnippet(prevRaw, 58)} -> ${compactSnippet(currentRaw, 50)}`;
    }
  }
  return compactSnippet(currentRaw, 112);
}

/**
 * Pure static control-flow scanner for a single seat's own `WorkspaceFiles`.
 * Never reads across seats, touches the filesystem, or executes untrusted code.
 */
export function scanSeatIntentMap(files: WorkspaceFiles): SeatIntentMap {
  const paths = Object.keys(files)
    .filter((p) => p.endsWith('.js'))
    .sort();
  const intents: IntentTagSite[] = [];
  const byTag: Record<string, IntentTagSite[]> = Object.create(null) as Record<string, IntentTagSite[]>;
  const overrides: ControlOverrideSite[] = [];
  const seenIntents = new Set<string>();

  const recordIntent = (tag: string, file: string, line: number, snippet: string) => {
    const dedupKey = `${file}\0${line}\0${tag}`;
    if (seenIntents.has(dedupKey)) return;
    seenIntents.add(dedupKey);
    const site: IntentTagSite = { tag, file, line, snippet };
    intents.push(site);
    const bucket = byTag[tag] ?? (byTag[tag] = []);
    bucket.push(site);
  };

  for (const file of paths) {
    const source = files[file];
    if (typeof source !== 'string' || !source.length) continue;
    const rawLines = source.split('\n');
    const clean = stripCommentsPreservingLines(source);
    const cleanLines = clean.split('\n');
    const lineStarts = buildLineStarts(clean);

    // (a) Extract intentTag assignment sites (direct, object properties, default params, local aliases, helper calls)
    const aliases = discoverIntentAliases(clean);
    const helpers = discoverIntentHelpers(clean);

    for (const m of clean.matchAll(/\bintentTag\s*=(?!=)\s*/g)) {
      const valStart = m.index + m[0].length;
      const before = clean.slice(Math.max(0, m.index - 40), m.index);
      const isParamDefault = /\([^)]*$/.test(before);
      const valEnd = scanBalancedValueEnd(clean, valStart, isParamDefault);
      for (const hit of extractAssignedStringLiterals(clean.slice(valStart, valEnd), valStart)) {
        const line = lineAtOffset(lineStarts, hit.offset);
        recordIntent(hit.tag, file, line, compactSnippet(rawLines[line - 1] ?? ''));
      }
    }

    for (const m of clean.matchAll(/(?:^|[{,(]\s*)intentTag\s*:\s*/gm)) {
      const valStart = m.index + m[0].length;
      const valEnd = scanBalancedValueEnd(clean, valStart, false);
      for (const hit of extractAssignedStringLiterals(clean.slice(valStart, valEnd), valStart)) {
        const line = lineAtOffset(lineStarts, hit.offset);
        recordIntent(hit.tag, file, line, compactSnippet(rawLines[line - 1] ?? ''));
      }
    }

    for (const alias of aliases) {
      const aliasRe = new RegExp(`(?<![.\\w$])${alias.replace(/\$/g, '\\$')}\\s*=(?!=)\\s*`, 'g');
      for (const m of clean.matchAll(aliasRe)) {
        const valStart = m.index + m[0].length;
        const valEnd = scanBalancedValueEnd(clean, valStart, false);
        for (const hit of extractAssignedStringLiterals(clean.slice(valStart, valEnd), valStart)) {
          const line = lineAtOffset(lineStarts, hit.offset);
          recordIntent(hit.tag, file, line, compactSnippet(rawLines[line - 1] ?? ''));
        }
      }
    }

    for (const [fnName, argIdx] of helpers) {
      const escaped = fnName.replace(/\$/g, '\\$');
      const callRe = new RegExp(`(?<!function\\s+)(?<![.\\w$])${escaped}\\s*\\(`, 'g');
      for (const m of clean.matchAll(callRe)) {
        const openParen = m.index + m[0].length - 1;
        const span = extractCallArgumentSpan(clean, openParen, argIdx);
        if (!span) continue;
        for (const hit of extractAssignedStringLiterals(span.text, span.startOffset)) {
          const line = lineAtOffset(lineStarts, hit.offset);
          recordIntent(hit.tag, file, line, compactSnippet(rawLines[line - 1] ?? ''));
        }
      }
    }

    // (b) Extract top-level / critical short-circuit returns & move/preemption overrides
    let lastUnconditionalFinishLine = -1;
    for (let i = cleanLines.length - 1; i >= 0; i--) {
      const cl = cleanLines[i]!;
      if (/\breturn\s+finish(?:Tick)?\s*\(/.test(cl) && !/\bif\s*\(/.test(cl)) {
        lastUnconditionalFinishLine = i;
        break;
      }
    }

    for (let i = 0; i < cleanLines.length; i++) {
      const cl = cleanLines[i]!;
      const trimmed = cl.trim();
      if (!trimmed) continue;

      const isFinishReturn =
        /\breturn\s+finish(?:Tick)?\s*\(/.test(cl) &&
        (/\bif\s*\(/.test(cl) || i !== lastUnconditionalFinishLine);
      const isEarlyOrchReturn =
        (file === 'index.js' || file === 'base.js' || file === 'closing.js') &&
        ((/\bif\s*\(/.test(cl) &&
          /\breturn\s+(?:\{\s*\}|held|opening|holdRecall|towerExit|fountainStep|shopStep|laneAction|farmAction|earlyRecall|recallStep)\b/.test(
            cl,
          )) ||
          /\breturn\s+recall\.fallBack\s*\(/.test(cl));
      const isHoldGateMutation =
        /\b(?:order|o)\.(?:holdForFarm|hold|laneDisengage|avoidTrade|returningToShop|towerEscape|smiteApproach)\s*=(?!=)\s*(?!false\b|undefined\b|null\b)/.test(
          cl,
        );

      if (isFinishReturn || isEarlyOrchReturn || isHoldGateMutation) {
        overrides.push({
          file,
          line: i + 1,
          kind: 'short_circuit',
          conditionSnippet: buildConditionSnippet(rawLines, cleanLines, i),
        });
        continue;
      }

      const isActionMoveAssign = /\baction\.move\s*=(?!=)/.test(cl);
      const isOrderPreemptAssign =
        /\b(?:order|o)\.(?:reinforce|preEpicRally|collectLane|collectAt|defense|fieldTarget|kiteOut|crossMapTrade|conversion)\s*=(?!=)\s*(?!false\b|undefined\b|null\b)/.test(
          cl,
        );
      const isHelperDecl =
        /^\s*(?:function\b|(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>|(?:const|let|var)\s*\{[^}]*\}\s*=)/.test(
          cl,
        );
      const isMoveCallOverride =
        !isHelperDecl &&
        ((/\b(?:return\b|move\s*:)/.test(cl) && /\b(?:walkTo|pathTo|stopMove)\s*\(/.test(cl)) ||
          /\b(?:order|o)\.guardMove(?:\?\.)?\(\s*action\s*\)/.test(cl));

      if (isActionMoveAssign || isOrderPreemptAssign || isMoveCallOverride) {
        overrides.push({
          file,
          line: i + 1,
          kind: 'move_override',
          conditionSnippet: buildConditionSnippet(rawLines, cleanLines, i),
        });
      }
    }
  }

  intents.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.tag.localeCompare(b.tag));
  overrides.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return { intents, byTag, overrides };
}

function findOrderKeyWriterSites(files: WorkspaceFiles, keys: readonly string[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  const uniqueKeys = [...new Set(keys.filter((k) => /^[A-Za-z_$][\w$]*$/.test(k)))].slice(0, 6);
  if (!uniqueKeys.length) return result;
  const paths = Object.keys(files)
    .filter((p) => p.endsWith('.js'))
    .sort();
  for (const key of uniqueKeys) {
    const sites: string[] = [];
    const writeRe = new RegExp(`\\b(?:order|o)\\.${key.replace(/\$/g, '\\$')}\\s*=(?!=)`);
    for (const file of paths) {
      const clean = stripCommentsPreservingLines(files[file] ?? '');
      const lines = clean.split('\n');
      for (let i = 0; i < lines.length && sites.length < 3; i++) {
        if (writeRe.test(lines[i]!)) {
          sites.push(`${file}:${i + 1}`);
        }
      }
      if (sites.length >= 3) break;
    }
    if (sites.length) result.set(key, sites);
  }
  return result;
}

function collectObservedTags(
  windows: readonly ActionWindow[],
  explicitTags: readonly (readonly [tag: string, ticks: number])[],
): [tag: string, ticks: number][] {
  const counts = new Map<string, number>();
  for (const [tag, ticks] of explicitTags) {
    const trimmed = tag.trim();
    if (!trimmed) continue;
    counts.set(trimmed, (counts.get(trimmed) ?? 0) + Math.max(1, Math.round(ticks)));
  }
  for (const w of windows) {
    for (const row of w.sample) {
      const parts = row.split('/');
      const sampleTag = parts[4]?.trim();
      if (sampleTag && sampleTag !== '-' && !counts.has(sampleTag)) {
        counts.set(sampleTag, Math.max(1, w.to - w.from + 1));
      }
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function formatWindowLine(w: ActionWindow): string {
  const span = `${w.from}..${w.to}`;
  switch (w.kind) {
    case 'reversal':
      return `- [reversal] ticks ${span}: turns=${w.turns}, tagSwitches=${w.switches}, travel=${w.distance}u vs net=${w.displacement}u, hpLost=${w.hpLost}`;
    case 'stationary_damage':
      return `- [stationary_damage] ticks ${span}: stationary under fire, hpLost=${w.hpLost}, switches=${w.switches} (sample=${w.sample[0] ?? '-'})`;
    case 'blocked_move':
      return `- [blocked_move] ticks ${span}: move stalled (travel=${w.distance}u, net=${w.displacement}u, switches=${w.switches})`;
    case 'repeated_cast':
      return `- [repeated_cast] ticks ${span}: repeated invalid/stalled casts=${w.casts}, hpLost=${w.hpLost} (sample=${w.sample[0] ?? '-'})`;
    case 'idle':
      return `- [idle] ticks ${span}: zero move/cast emitted for ${Math.max(1, w.to - w.from + 1)}t, hpLost=${w.hpLost}`;
  }
}

function selectRelevantOverrides(
  intentMap: SeatIntentMap,
  activeSites: readonly IntentTagSite[],
  windows: readonly ActionWindow[],
  maxCount: number,
): ControlOverrideSite[] {
  const hasStationaryDamage = windows.some((w) => w.kind === 'stationary_damage');
  const hasReversalOrBlocked = windows.some((w) => w.kind === 'reversal' || w.kind === 'blocked_move');
  const activeFiles = new Set(activeSites.map((s) => s.file));

  const scored = intentMap.overrides.map((ov) => {
    let score = 0;
    const isFinishTick = /\breturn\s+finish(?:Tick)?\s*\(/.test(ov.conditionSnippet);
    const isHeroSpecific = /\bid\s*===\s*['"]/.test(ov.conditionSnippet);

    if (hasStationaryDamage) {
      if (ov.file === 'index.js' && ov.kind === 'short_circuit' && isFinishTick) {
        score += isHeroSpecific ? 45 : 100;
        if (/\b(?:holdForFarm|avoidTrade|laneDisengage|hold|unsafeLaneFight|recall|towerEscape|fieldTarget)\b/.test(ov.conditionSnippet)) {
          score += 35;
        }
      }
      if (ov.kind === 'short_circuit' && activeFiles.has(ov.file)) {
        const nearest = activeSites
          .filter((s) => s.file === ov.file)
          .reduce((best, s) => Math.min(best, Math.abs(s.line - ov.line)), Infinity);
        score += nearest <= 25 ? 85 : 55;
      }
    }

    if (hasReversalOrBlocked || !windows.length) {
      if (activeFiles.has(ov.file)) {
        const nearest = activeSites
          .filter((s) => s.file === ov.file)
          .reduce((best, s) => Math.min(best, Math.abs(s.line - ov.line)), Infinity);
        score += nearest <= 20 ? 90 : 60;
      }
      if ((ov.file === 'index.js' || ov.file === 'base.js') && !isHeroSpecific) {
        score += ov.kind === 'move_override' ? 50 : 45;
      }
    }

    if (!hasStationaryDamage && !hasReversalOrBlocked) {
      if (ov.file === 'index.js' || ov.file === 'base.js') score += isHeroSpecific ? 20 : 70;
      if (activeFiles.has(ov.file)) score += 50;
    }

    return { ov, score };
  });

  scored.sort((a, b) => b.score - a.score || a.ov.file.localeCompare(b.ov.file) || a.ov.line - b.ov.line);

  const chosen: ControlOverrideSite[] = [];
  const seen = new Set<string>();
  for (const { ov } of scored) {
    if (chosen.length >= maxCount) break;
    const key = `${ov.file}:${ov.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    chosen.push(ov);
  }
  return chosen;
}

/**
 * Generates a concise 15–28 line Control-Flow X-Ray diagnostic sheet for a single seat.
 * Emits exact `file.js:line` anchors matching `seatSourceView` so competing branches
 * and `index.js` short-circuits are automatically sliced into the model's visible context.
 */
export function buildSeatControlXRay(params: BuildSeatControlXRayParams): string {
  const windows = params.windows ?? [];
  const rawTags = params.observedTags ?? [];
  const orderFlipDiffs = params.orderFlipDiffs ?? [];
  if (!windows.length && !rawTags.length && !orderFlipDiffs.length) return '';

  const intentMap = scanSeatIntentMap(params.files);
  const mergedTags = collectObservedTags(windows, rawTags);
  const hasStationaryDamage = windows.some((w) => w.kind === 'stationary_damage');

  const lines: string[] = [
    '=== CONTROL-FLOW X-RAY (冲突帧抢权归因定位单) ===',
    'Scope: seat-local static attribution + private anomaly trace (mechanism-only; you own all thresholds & tactics).',
    '[Flagged Anomaly Windows]',
  ];

  if (windows.length) {
    for (const w of windows.slice(0, 3)) {
      lines.push(formatWindowLine(w));
    }
  } else {
    const tagPreview = mergedTags
      .slice(0, 4)
      .map(([t, n]) => `"${t}"=${n}t`)
      .join(', ');
    lines.push(`- [control_oscillation] rapid control handoff observed (${tagPreview || 'order field flips'})`);
  }

  lines.push('[Competing Intent Writers (exact seat file:line)]');
  const activeSites: IntentTagSite[] = [];
  if (mergedTags.length) {
    for (const [tag, ticks] of mergedTags.slice(0, 4)) {
      let sites = intentMap.byTag[tag] ?? [];
      if (!sites.length) {
        sites = intentMap.intents.filter((s) => s.tag.includes(tag) || tag.includes(s.tag));
      }
      if (sites.length) {
        for (const s of sites.slice(0, 3)) activeSites.push(s);
        const refs = sites
          .slice(0, 3)
          .map((s) => `${s.file}:${s.line} (${compactSnippet(s.snippet, 48)})`)
          .join(' | ');
        lines.push(`- "${tag}" (${ticks}t) -> ${refs}`);
      } else {
        lines.push(`- "${tag}" (${ticks}t) -> dynamic/untagged writer; check move/return overrides below`);
      }
    }
  } else if (intentMap.intents.length) {
    for (const s of intentMap.intents.slice(0, 2)) {
      activeSites.push(s);
      lines.push(`- "${s.tag}" -> ${s.file}:${s.line} (${compactSnippet(s.snippet, 56)})`);
    }
  } else {
    const entryFile = Object.keys(params.files)
      .filter((p) => p.endsWith('.js'))
      .sort()[0] ?? 'index.js';
    lines.push(`- (no literal intentTag emitted) -> inspect ${entryFile}:1 onTick action return path`);
  }

  if (orderFlipDiffs.length) {
    const keyCounts = new Map<string, number>();
    for (const diff of orderFlipDiffs) {
      for (const k of diff.changedKeys) {
        keyCounts.set(k, (keyCounts.get(k) ?? 0) + 1);
      }
    }
    const rankedKeys = [...keyCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([k]) => k);
    const sampleFrames = orderFlipDiffs
      .slice(0, 3)
      .map((d) => `t=${d.tick}:[${d.changedKeys.slice(0, 5).join(',')}]`)
      .join('; ');
    lines.push('[Order Flip Diffs Across Adjacent Ticks]');
    lines.push(`- Flipped keys (${orderFlipDiffs.length} flip frame(s)): ${rankedKeys.slice(0, 6).join(', ')} (${sampleFrames})`);
    const writerSites = findOrderKeyWriterSites(params.files, rankedKeys.slice(0, 4));
    if (writerSites.size) {
      const writerSummary = [...writerSites.entries()]
        .map(([k, locs]) => `${k} @ ${locs.join(', ')}`)
        .join(' | ');
      lines.push(`- Order field writers: ${writerSummary}`);
    }
  }

  lines.push(
    hasStationaryDamage
      ? '[Stationary-Damage Short-Circuit & Return Interceptors]'
      : '[Short-Circuit & Move Override Gates]',
  );
  const selectedOverrides = selectRelevantOverrides(intentMap, activeSites, windows, 4);
  if (selectedOverrides.length) {
    for (const ov of selectedOverrides) {
      const interceptNote =
        hasStationaryDamage && ov.file === 'index.js' && /\breturn\s+finish(?:Tick)?\s*\(/.test(ov.conditionSnippet)
          ? ' [intercepts before combat/retreat]'
          : '';
      lines.push(`- ${ov.file}:${ov.line} [${ov.kind}]${interceptNote} ${compactSnippet(ov.conditionSnippet, 78)}`);
    }
  } else {
    const fallbackFile = Object.keys(params.files).includes('index.js')
      ? 'index.js'
      : Object.keys(params.files)
          .filter((p) => p.endsWith('.js'))
          .sort()[0] ?? 'index.js';
    lines.push(`- ${fallbackFile}:1 [short_circuit] inspect top-level onTick return / move assignment`);
  }

  lines.push('[Mechanism Tools (Built-in Read-Only SDK — Zero Tactical Presets)]');
  lines.push("- Load built-in arbitration helpers directly: `const decision = require('@arena/sdk/decision');`");
  lines.push(
    '- Commit competing goals via `decision.choose(prevState, ctx.tick, offers)` (set `holdTicks` commitment window + damage/danger `interrupt`).',
  );
  lines.push(
    '- Cure single-threshold boundary jitter with `decision.latch(active, enterCond, leaveCond)` or `decision.deadband(active, value, enterAtOrBelow, leaveAbove)`.',
  );
  lines.push(
    '- Detect stuck movement or cast readiness cleanly via `decision.progress(prev, key, ctx.tick, dist, gain, waitTicks)` and `decision.timerReady(skill, ctx.tick)`.',
  );
  lines.push(
    '- Draft 0.2s verification: add `"draft":[{"op":"run_anomaly_clip"}]` (optional `game`, `tick`, `durationTicks`) to replay this clip and verify reversals/hpLoss drop.',
  );
  lines.push('=== END CONTROL-FLOW X-RAY ===');

  return lines.join('\n');
}
