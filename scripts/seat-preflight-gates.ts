import { Linter } from 'eslint';
import ts from 'typescript';
import {
  RIFT_MAP_SPEC,
  SEAT_IDS,
  TICK_RATE_HZ,
  seatsForSide,
  sideOf,
} from '../packages/protocol/src/index.js';
import type {
  CoachPlaybook,
  LockedDraft,
  LolChampionSpec,
  SeatId,
  Side,
  TickAction,
  TickContext,
} from '../packages/protocol/src/index.js';
import { createBenchmarkSeatController, createRiftSimulator } from '../packages/rift-sim/src/index.js';
import type { SynchronousSeatController } from '../packages/rift-sim/src/index.js';
import {
  BUILTIN_SDK_MODULES,
  BUILTIN_SDK_RELATIVE_FALLBACKS,
  BUILTIN_SDK_SPECIFIERS,
  SeatRuntime,
  createMatchSeatController,
} from '../packages/sandbox/src/index.js';
import type { WorkspaceFiles } from '../packages/sandbox/src/index.js';
import { StubEvolutionProvider, createActionReview, draftGame, gameSeedFor } from '../packages/scrim-runner/src/index.js';
import type { ActionWindow } from '../packages/scrim-runner/src/index.js';
import { bySeat } from '../packages/scrim-runner/src/common.js';

// ---------- Gate 1: Static AST Scope & Sandbox-Invariant Check (<20ms/seat) ----------

/** Exact globals available inside packages/sandbox/src/realm.ts (plus CommonJS wrapper params). */
const SANDBOX_ALLOWED_GLOBALS: Record<string, 'readonly'> = {
  Object: 'readonly',
  Array: 'readonly',
  Math: 'readonly',
  JSON: 'readonly',
  Number: 'readonly',
  String: 'readonly',
  Boolean: 'readonly',
  Symbol: 'readonly',
  BigInt: 'readonly',
  Error: 'readonly',
  TypeError: 'readonly',
  RangeError: 'readonly',
  SyntaxError: 'readonly',
  ReferenceError: 'readonly',
  URIError: 'readonly',
  EvalError: 'readonly',
  Map: 'readonly',
  Set: 'readonly',
  WeakMap: 'readonly',
  WeakSet: 'readonly',
  RegExp: 'readonly',
  Reflect: 'readonly',
  Proxy: 'readonly',
  DataView: 'readonly',
  ArrayBuffer: 'readonly',
  Int8Array: 'readonly',
  Uint8Array: 'readonly',
  Uint8ClampedArray: 'readonly',
  Int16Array: 'readonly',
  Uint16Array: 'readonly',
  Int32Array: 'readonly',
  Uint32Array: 'readonly',
  Float16Array: 'readonly',
  Float32Array: 'readonly',
  Float64Array: 'readonly',
  BigInt64Array: 'readonly',
  BigUint64Array: 'readonly',
  Infinity: 'readonly',
  NaN: 'readonly',
  undefined: 'readonly',
  isFinite: 'readonly',
  isNaN: 'readonly',
  parseInt: 'readonly',
  parseFloat: 'readonly',
  encodeURI: 'readonly',
  decodeURI: 'readonly',
  encodeURIComponent: 'readonly',
  decodeURIComponent: 'readonly',
  globalThis: 'readonly',
};

/** Exact host globals explicitly set to undefined in packages/sandbox/src/realm.ts. */
const SANDBOX_FORBIDDEN_GLOBALS = [
  'process',
  'fetch',
  'console',
  'Buffer',
  'Worker',
  'WebAssembly',
  'SharedArrayBuffer',
  'Atomics',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'queueMicrotask',
  'eval',
  'Function',
  'WeakRef',
  'FinalizationRegistry',
  'Date',
  'Intl',
  'performance',
  'Promise',
] as const;

export interface StaticIssue {
  file: string;
  line: number;
  column: number;
  rule: string;
  message: string;
}

export interface StaticCheckResult {
  ok: boolean;
  checkedFiles: number;
  issues: StaticIssue[];
}

const seatLinter = new Linter();
// ESLint checks one CommonJS module at a time with a fixed configuration.
// Reuse clean results for identical path + text in this process only.
const cleanSources = new Map<string, string>();
const SEAT_LINT_CONFIG: Linter.Config[] = [
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: SANDBOX_ALLOWED_GLOBALS,
    },
    rules: {
      'no-undef': 'error',
      'no-const-assign': 'error',
      'no-dupe-args': 'error',
      'no-func-assign': 'error',
      'use-isnan': 'error',
      'valid-typeof': 'error',
      'no-use-before-define': ['error', { functions: false, classes: true, variables: true }],
      'no-restricted-globals': [
        'error',
        ...SANDBOX_FORBIDDEN_GLOBALS.map((name) => ({
          name,
          message: `Global '${name}' is disabled (undefined) inside the deterministic seat sandbox.`,
        })),
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message: 'Math.random() throws in the deterministic seat sandbox; use deterministic state instead.',
        },
      ],
    },
  },
];

// A CommonJS export may wrap a helper declared on the next line. Creating
// that arrow does not run its body. Only recognize direct calls in an
// expression body followed immediately by a function-valued const. An
// intervening statement or eager initializer can run the wrapper too early.
function deferredFactoryCalls(path: string, source: string): Set<string> {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.ES2022, false, ts.ScriptKind.JS);
  const delayed = new Set<string>();
  for (const [i, stmt] of file.statements.entries()) {
    const next = file.statements[i + 1];
    if (!ts.isExpressionStatement(stmt) || !next || !ts.isVariableStatement(next)) continue;
    const assignment = stmt.expression;
    if (!ts.isBinaryExpression(assignment) || assignment.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
        !ts.isPropertyAccessExpression(assignment.left) ||
        !['exports', 'module.exports'].includes(assignment.left.expression.getText(file)) ||
        !ts.isArrowFunction(assignment.right)) continue;
    const list = next.declarationList;
    const helper = list.declarations[0];
    if (!(list.flags & ts.NodeFlags.Const) || !helper || !ts.isIdentifier(helper.name) ||
        !helper.initializer || !(ts.isArrowFunction(helper.initializer) || ts.isFunctionExpression(helper.initializer))) continue;
    const name = helper.name.text;
    const scan = (node: ts.Node): void => {
      if (!ts.isCallExpression(node)) return;
      if (ts.isIdentifier(node.expression) && node.expression.text === name) {
        const pos = file.getLineAndCharacterOfPosition(node.expression.getStart(file));
        delayed.add(`${pos.line + 1}:${pos.character + 1}`);
      }
      node.arguments.forEach(scan);
    };
    scan(assignment.right.body);
  }
  return delayed;
}

function bindsRequireName(name: ts.BindingName): boolean {
  if (ts.isIdentifier(name)) return name.text === 'require';
  return name.elements.some((el) => !ts.isOmittedExpression(el) && bindsRequireName(el.name));
}

function blockDeclaresRequire(stmts: readonly ts.Statement[]): boolean {
  for (const s of stmts) {
    if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name?.text === 'require') return true;
    if (ts.isVariableStatement(s) && !(s.declarationList.flags & ts.NodeFlags.BlockScoped)) {
      if (s.declarationList.declarations.some((d) => bindsRequireName(d.name))) return true;
    }
    if (ts.isVariableStatement(s) && s.declarationList.flags & ts.NodeFlags.BlockScoped) {
      if (s.declarationList.declarations.some((d) => bindsRequireName(d.name))) return true;
    }
  }
  return false;
}

function checkStaticRequires(
  path: string,
  source: string,
  files: WorkspaceFiles,
  issues: StaticIssue[],
  parsed?: ts.SourceFile,
): void {
  if (!source.includes('require')) return;
  const file = parsed ?? ts.createSourceFile(path, source, ts.ScriptTarget.ES2022, false, ts.ScriptKind.JS);
  const dir = path.slice(0, path.lastIndexOf('/') + 1);
  const checkResolution = Object.hasOwn(files, 'index.js') || Object.keys(files).length > 1;
  const topShadowed = blockDeclaresRequire(file.statements);

  const visit = (node: ts.Node, shadowed: boolean): void => {
    let nextShadowed = shadowed;
    if (ts.isFunctionLike(node)) {
      if (
        ((ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) && node.name?.text === 'require') ||
        node.parameters.some((p) => bindsRequireName(p.name))
      ) {
        nextShadowed = true;
      }
      if (!nextShadowed && 'body' in node && node.body && ts.isBlock(node.body)) {
        if (blockDeclaresRequire(node.body.statements)) nextShadowed = true;
      }
    } else if (ts.isBlock(node)) {
      if (blockDeclaresRequire(node.statements)) nextShadowed = true;
    } else if (ts.isCatchClause(node) && node.variableDeclaration && bindsRequireName(node.variableDeclaration.name)) {
      nextShadowed = true;
    } else if (
      (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) &&
      node.initializer &&
      ts.isVariableDeclarationList(node.initializer) &&
      node.initializer.declarations.some((d) => bindsRequireName(d.name))
    ) {
      nextShadowed = true;
    }

    if (
      !nextShadowed &&
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require'
    ) {
      const arg = node.arguments[0];
      if (!arg) {
        const pos = file.getLineAndCharacterOfPosition(node.getStart(file));
        issues.push({
          file: path,
          line: pos.line + 1,
          column: pos.character + 1,
          rule: 'sandbox-require',
          message: 'require() expects a module specifier string.',
        });
      } else if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
        const spec = arg.text;
        if (!Object.hasOwn(BUILTIN_SDK_MODULES, spec)) {
          const invalidRelative =
            !spec.startsWith('./') ||
            spec.includes('\\') ||
            spec.slice(2).split('/').some((p) => !p || p === '.' || p === '..');
          if (invalidRelative) {
            const pos = file.getLineAndCharacterOfPosition(arg.getStart(file));
            issues.push({
              file: path,
              line: pos.line + 1,
              column: pos.character + 1,
              rule: 'sandbox-require',
              message: `Invalid module specifier '${spec}': expected a './...' workspace module or builtin SDK module (${BUILTIN_SDK_SPECIFIERS.join(', ')}).`,
            });
          } else if (checkResolution) {
            const base = dir + spec.slice(2);
            const inWorkspace = [base, `${base}.js`, `${base}/index.js`].some(
              (id) => id.endsWith('.js') && Object.hasOwn(files, id),
            );
            const inFallback = [base, `${base}.js`].some((id) => Object.hasOwn(BUILTIN_SDK_RELATIVE_FALLBACKS, id));
            if (!inWorkspace && !inFallback) {
              const pos = file.getLineAndCharacterOfPosition(arg.getStart(file));
              issues.push({
                file: path,
                line: pos.line + 1,
                column: pos.character + 1,
                rule: 'unresolved-require',
                message: `Unknown workspace module '${spec}' (not found in workspace files or builtin SDK fallbacks).`,
              });
            }
          }
        }
      }
    }

    ts.forEachChild(node, (child) => visit(child, nextShadowed));
  };

  ts.forEachChild(file, (child) => visit(child, topShadowed));
}

export function staticCheckWorkspace(files: WorkspaceFiles): StaticCheckResult {
  const issues: StaticIssue[] = [];
  let checkedFiles = 0;

  for (const [path, src] of Object.entries(files)) {
    if (!path.endsWith('.js')) continue;
    checkedFiles++;
    if (cleanSources.get(path) !== src) {
      const msgs = seatLinter.verify(src, SEAT_LINT_CONFIG, path);
      let delayed: Set<string> | undefined;
      const before = issues.length;
      for (const m of msgs) {
        if (m.severity < 2 && !m.fatal) continue;
        if (m.ruleId === 'no-use-before-define' && !m.fatal) {
          delayed ??= deferredFactoryCalls(path, src);
          if (delayed.has(`${m.line}:${m.column}`)) continue;
        }
        issues.push({
          file: path,
          line: m.line ?? 1,
          column: m.column ?? 1,
          rule: m.fatal ? 'syntax' : (m.ruleId ?? 'static'),
          message: m.message,
        });
      }
      if (before === issues.length && (cleanSources.size < 512 || cleanSources.has(path))) cleanSources.set(path, src);
    }
    checkStaticRequires(path, src, files, issues);
  }

  return { ok: issues.length === 0, checkedFiles, issues };
}

export function formatStaticIssues(issues: readonly StaticIssue[], limit = 8): string {
  return issues
    .slice(0, limit)
    .map((i) => `${i.file}:${i.line}:${i.column} [${i.rule}] ${i.message}`)
    .join(' | ');
}

// ---------- Gate 2 & Gate 3: Zero-Overhead 20Hz Real-Physics Livelock & Crash Probe ----------

export interface PreflightThresholds {
  maxFaults: number;
  maxDoorBounces: number;
  maxRingStalls15s: number;
  maxRecallsBefore14m: number;
  maxFountainCenterStallSec?: number;
  maxShopRejections?: number;
}

/** Pure engineering crash/livelock thresholds (Red Line 3 compliant: zero win-rate / KDA / CS gating). */
export const DEFAULT_PREFLIGHT_THRESHOLDS: PreflightThresholds = {
  maxFaults: 0,
  maxDoorBounces: 30,
  maxRingStalls15s: 2,
  maxRecallsBefore14m: 16,
  maxFountainCenterStallSec: 60,
  maxShopRejections: 16,
};

// Post-match evidence only. A failed channel or a respawn is not a trip to the shop.
export function createRecallLoopAudit() {
  const loops: { startTick: number; endTick: number; returns: number; channelTicks: number }[] = [];
  let seen = -2, started = -1, arrived = -Infinity, run: (typeof loops)[number] | undefined;
  function observe(tick: number, recalling: boolean, inShop: boolean) {
    if (tick !== seen + 1) {
      started = -1;
      arrived = -Infinity;
      run = undefined;
    }
    seen = tick;
    if (recalling) {
      if (started < 0) started = tick;
      return;
    }
    if (started < 0) return;
    const elapsed = tick - started;
    const completed = inShop && (elapsed === 4 * TICK_RATE_HZ || elapsed === 8 * TICK_RATE_HZ);
    if (completed && started - arrived <= TICK_RATE_HZ) {
      run ??= { startTick: started, endTick: tick, returns: 0, channelTicks: 0 };
      run.endTick = tick;
      run.channelTicks += elapsed;
      if (++run.returns === 3) loops.push(run);
    } else run = undefined;
    arrived = completed ? tick : -Infinity;
    started = -1;
  }
  return { observe, loops };
}

export interface SeatLiveProbeMetrics {
  seatId: SeatId;
  championId: string;
  review?: Array<{ seed: number; champion: string; windows: ActionWindow[] }>;
  faultCount: number;
  firstFault?: { tick: number; kind: string; detail: string };
  fountainDoorBounces: number;
  fountainRingStalls15s: number;
  maxFountainRingSec: number;
  maxFountainCenterSec: number;
  recallsBefore14m: number;
  shopRejections: number;
}

export interface LiveProbeFailure {
  seatId: SeatId;
  championId: string;
  kind: 'runtime' | 'livelock';
  tick: number;
  message: string;
}

export interface LiveProbeResult {
  ok: boolean;
  durationTicks: number;
  elapsedMs: number;
  metrics: Partial<Record<SeatId, SeatLiveProbeMetrics>>;
  failures: LiveProbeFailure[];
}

interface SeatObserverState {
  prevZone: 'in' | 'ring' | 'out';
  lastCrossTick: number;
  doorBounces: number;
  ringCurTicks: number;
  ringMaxTicks: number;
  ringStalls15s: number;
  inCurTicks: number;
  inMaxTicks: number;
  prevRecalling: boolean;
  recallsBefore14m: number;
}

function runObservedSimulation(params: {
  matchId: string;
  seed: number;
  maxTicks: number;
  catalog: readonly LolChampionSpec[];
  draft: LockedDraft;
  playbooks: Record<Side, CoachPlaybook>;
  controller: SynchronousSeatController & { close(): Promise<void> };
  watchedSeats: readonly SeatId[];
  thresholds: PreflightThresholds;
  observe?: (seat: SeatId, ctx: TickContext, action: TickAction) => void;
}): Promise<LiveProbeResult> {
  const { matchId, seed, maxTicks, catalog, draft, playbooks, controller: inner, watchedSeats, thresholds, observe } = params;
  const startedAt = Date.now();
  const watchedSet = new Set<SeatId>(watchedSeats);
  const reviews = bySeat(() => createActionReview());

  const blueFountain = RIFT_MAP_SPEC.bases.blue.fountain.center;
  const redFountain = RIFT_MAP_SPEC.bases.red.fountain.center;
  const shopRadius = RIFT_MAP_SPEC.bases.blue.fountain.radius / 4; // 140
  const outerRingRadius = shopRadius * 5; // 700
  const shopRadiusSq = shopRadius * shopRadius;
  const outerRingRadiusSq = outerRingRadius * outerRingRadius;
  const ringStallLimitTicks = 15 * TICK_RATE_HZ;
  const fourteenMinTicks = 14 * 60 * TICK_RATE_HZ; // 16,800

  const obsState = new Map<SeatId, SeatObserverState>();
  for (const s of watchedSeats) {
    obsState.set(s, {
      prevZone: 'in',
      lastCrossTick: -1000,
      doorBounces: 0,
      ringCurTicks: 0,
      ringMaxTicks: 0,
      ringStalls15s: 0,
      inCurTicks: 0,
      inMaxTicks: 0,
      prevRecalling: false,
      recallsBefore14m: 0,
    });
  }

  const wrapped: SynchronousSeatController = {
    contextLifetime: 'callback',
    onMatchStart: (seat, init) => inner.onMatchStart!(seat, init),
    onTick: (seat: SeatId, ctx: TickContext) => {
      const step = inner.onTick(seat, ctx);
      observe?.(seat, ctx, step.action);
      if (watchedSet.has(seat)) {
        reviews[seat].observe(ctx, step.action);
        const st = obsState.get(seat)!;
        const h = ctx.self;
        const alive = h.hp > 0;
        const fCenter = sideOf(seat) === 'blue' ? blueFountain : redFountain;
        const dx = h.position.x - fCenter.x;
        const dy = h.position.y - fCenter.y;
        const d2 = dx * dx + dy * dy;
        const curZone: 'in' | 'ring' | 'out' = d2 <= shopRadiusSq ? 'in' : d2 <= outerRingRadiusSq ? 'ring' : 'out';

        if (alive) {
          if ((st.prevZone === 'in' && curZone === 'ring') || (st.prevZone === 'ring' && curZone === 'in')) {
            if (ctx.tick - st.lastCrossTick <= 30) st.doorBounces++;
            st.lastCrossTick = ctx.tick;
          }
          st.prevZone = curZone;

          if (curZone === 'ring') {
            st.ringCurTicks++;
            if (st.ringCurTicks > st.ringMaxTicks) st.ringMaxTicks = st.ringCurTicks;
          } else {
            if (st.ringCurTicks >= ringStallLimitTicks) st.ringStalls15s++;
            st.ringCurTicks = 0;
          }

          if (curZone === 'in' && ctx.tick >= 200) {
            st.inCurTicks++;
            if (st.inCurTicks > st.inMaxTicks) st.inMaxTicks = st.inCurTicks;
          } else {
            st.inCurTicks = 0;
          }

          const recallingNow = (h.recallTicksRemaining ?? 0) > 0 || step.action?.move?.mode === 'recall';
          if (ctx.tick <= fourteenMinTicks && recallingNow && !st.prevRecalling) {
            st.recallsBefore14m++;
          }
          st.prevRecalling = recallingNow;
        } else {
          if (st.ringCurTicks >= ringStallLimitTicks) st.ringStalls15s++;
          st.ringCurTicks = 0;
          st.inCurTicks = 0;
          st.prevRecalling = false;
        }
      }
      return step;
    },
  };

  const seatMeta = bySeat((seat) => ({ trainingSeat: seat, version: 'preflight' }));
  const simulator = createRiftSimulator();

  return (async () => {
    try {
      const out = simulator.runMatch({
        matchId,
        campaignId: 'preflight',
        generation: 0,
        seed,
        maxTicks,
        catalog,
        draft,
        playbooks,
        seatMeta,
        seats: wrapped,
        recordReplay: false,
      });

      const metrics: Partial<Record<SeatId, SeatLiveProbeMetrics>> = {};
      const failures: LiveProbeFailure[] = [];

      for (const s of watchedSeats) {
        const st = obsState.get(s)!;
        if (st.ringCurTicks >= ringStallLimitTicks) st.ringStalls15s++;
        const seatReport = out.telemetry.seats[s];
        const faults = seatReport.faults;
        const first = faults[0];
        const firstFault = first
          ? {
              tick: first.tick,
              kind: first.kind,
              detail: (first.stack ?? first.kind).split('\n').slice(0, 3).join(' | '),
            }
          : undefined;
        const championId = draft.assignments[s].championId;
        const shopRejects = seatReport.rejectedShopOps ?? [];
        metrics[s] = {
          seatId: s,
          championId,
          faultCount: faults.length,
          ...(firstFault ? { firstFault } : {}),
          fountainDoorBounces: st.doorBounces,
          fountainRingStalls15s: st.ringStalls15s,
          maxFountainRingSec: Number((st.ringMaxTicks / TICK_RATE_HZ).toFixed(1)),
          maxFountainCenterSec: Number((st.inMaxTicks / TICK_RATE_HZ).toFixed(1)),
          recallsBefore14m: st.recallsBefore14m,
          shopRejections: shopRejects.length,
          review: [{ seed, champion: championId, windows: reviews[s].windows() }],
        };

        if (faults.length > thresholds.maxFaults && firstFault) {
          failures.push({
            seatId: s,
            championId,
            kind: 'runtime',
            tick: firstFault.tick,
            message: `${s} (${championId}) had ${faults.length} runtime fault(s) in real 20Hz preflight sim, first at tick ${firstFault.tick} (${firstFault.kind}): ${firstFault.detail}`,
          });
        }
        if (st.doorBounces >= thresholds.maxDoorBounces) {
          failures.push({
            seatId: s,
            championId,
            kind: 'livelock',
            tick: out.durationTicks,
            message: `${s} (${championId}) triggered fountain doorway oscillation livelock (${st.doorBounces} bounces across 140u shop radius in ${Math.round(out.durationTicks / 1200)}m; limit < ${thresholds.maxDoorBounces}). Check canBuy / homeUpgrade / leftShopUntil guards in base.js so you never walk back into atShop when purchase() returns null.`,
          });
        }
        if (st.ringStalls15s >= thresholds.maxRingStalls15s) {
          failures.push({
            seatId: s,
            championId,
            kind: 'livelock',
            tick: out.durationTicks,
            message: `${s} (${championId}) stalled >=15s in fountain outer ring ${st.ringStalls15s} times (max ${(st.ringMaxTicks / TICK_RATE_HZ).toFixed(1)}s; limit < ${thresholds.maxRingStalls15s}).`,
          });
        }
        const maxCenterSec = thresholds.maxFountainCenterStallSec ?? 60;
        if (st.inMaxTicks >= maxCenterSec * TICK_RATE_HZ) {
          failures.push({
            seatId: s,
            championId,
            kind: 'livelock',
            tick: out.durationTicks,
            message: `${s} (${championId}) stayed AFK inside fountain center (<=140u) for ${(st.inMaxTicks / TICK_RATE_HZ).toFixed(1)}s straight (limit < ${maxCenterSec}s). Check needsFountainRegen / needVisionRefill / world_atlas or atShop stop locks in base.js.`,
          });
        }
        if (st.recallsBefore14m >= thresholds.maxRecallsBefore14m) {
          failures.push({
            seatId: s,
            championId,
            kind: 'livelock',
            tick: Math.min(out.durationTicks, fourteenMinTicks),
            message: `${s} (${championId}) triggered recall-cancel stutter loop (${st.recallsBefore14m} recall starts before 14m; limit < ${thresholds.maxRecallsBefore14m}). Ensure active recall (h.recallTicksRemaining > 0) is only interrupted by immediate close danger, not 1350u safeToRecall checks.`,
          });
        }
        const maxShopRej = thresholds.maxShopRejections ?? 16;
        if (shopRejects.length >= maxShopRej) {
          const sample = shopRejects.slice(0, 3).map((r) => `${r.itemId}:${r.reason}`).join(', ');
          failures.push({
            seatId: s,
            championId,
            kind: 'livelock',
            tick: shopRejects[0]?.tick ?? out.durationTicks,
            message: `${s} (${championId}) hit shop-rejection loop (${shopRejects.length} rejected ops; limit < ${maxShopRej}; samples: ${sample}). Check atShop <=140u, exclusiveGroups (tier === 'finished' only), and canBuy guards in base.js.`,
          });
        }
      }

      return {
        ok: failures.length === 0,
        durationTicks: out.durationTicks,
        elapsedMs: Date.now() - startedAt,
        metrics,
        failures,
      };
    } finally {
      await inner.close();
    }
  })();
}

/**
 * Gate 2: Single-seat 14-minute real 20Hz simulation probe.
 * When peerFilesBySeat is provided, the primary probe runs against the REAL 9-seat roster so real teammate
 * comms (PROPOSE/ACK/SOS) and live team interactions are tested; optional extraSeeds run fast additional
 * champion drafts so dormant champion-specific crashes are caught before commit.
 */
export async function probeSeatWorkspaceLiveSim(params: {
  seatId: SeatId;
  files: WorkspaceFiles;
  catalog: readonly LolChampionSpec[];
  seed?: number;
  extraSeeds?: readonly number[];
  peerFilesBySeat?: Readonly<Record<SeatId, WorkspaceFiles>>;
  maxTicks?: number;
  thresholds?: Partial<PreflightThresholds>;
}): Promise<LiveProbeResult> {
  const {
    seatId,
    files,
    catalog,
    seed = 20269901,
    extraSeeds = [],
    peerFilesBySeat,
    maxTicks = 16_800,
    thresholds: customThresholds,
  } = params;
  const thresholds: PreflightThresholds = { ...DEFAULT_PREFLIGHT_THRESHOLDS, ...customThresholds };
  const coach = new StubEvolutionProvider({ catalog });

  const runOne = async (runSeed: number, useRealPeers: boolean): Promise<LiveProbeResult> => {
    const { draft, playbooks } = await draftGame(catalog, { blue: coach, red: coach }, { gameNumber: 1, seed: runSeed, reports: [] });
    let controller: SynchronousSeatController & { close(): Promise<void> };
    if (useRealPeers && peerFilesBySeat) {
      const merged = bySeat<WorkspaceFiles>((s) => (s === seatId ? files : peerFilesBySeat[s]));
      controller = createMatchSeatController(merged);
    } else {
      const candidateRuntime = new SeatRuntime(files);
      const peers = createBenchmarkSeatController();
      controller = {
        contextLifetime: 'callback',
        onMatchStart: (seat, init) => (seat === seatId ? candidateRuntime.onMatchStart(init) : peers.onMatchStart!(seat, init)),
        onTick: (seat, ctx) => (seat === seatId ? candidateRuntime.onTick(ctx) : peers.onTick(seat, ctx)),
        close: () => candidateRuntime.close(),
      };
    }

    return runObservedSimulation({
      matchId: `probe-${seatId}-${runSeed}`,
      seed: runSeed,
      maxTicks,
      catalog,
      draft,
      playbooks,
      controller,
      watchedSeats: [seatId],
      thresholds,
    });
  };

  const primary = await runOne(seed, Boolean(peerFilesBySeat));
  if (!primary.ok || extraSeeds.length === 0) return primary;

  let totalElapsed = primary.elapsedMs;
  for (const extraSeed of new Set(extraSeeds)) {
    if (extraSeed === seed) continue;
    const extra = await runOne(extraSeed, false);
    totalElapsed += extra.elapsedMs;
    if (!extra.ok) {
      return { ...extra, elapsedMs: totalElapsed };
    }
    primary.metrics[seatId]?.review?.push(...(extra.metrics[seatId]?.review ?? []));
  }
  return { ...primary, elapsedMs: totalElapsed };
}

export interface RosterPreflightReport {
  ok: boolean;
  elapsedMs: number;
  staticFailures: Array<{ seatId: SeatId; issues: StaticIssue[] }>;
  liveGames: Array<{
    game: number;
    seed: number;
    swapped: boolean;
    durationTicks: number;
    elapsedMs: number;
    failures: LiveProbeFailure[];
    metrics: Partial<Record<SeatId, SeatLiveProbeMetrics>>;
  }>;
  summaryFailures: string[];
}

/**
 * Gate 3: Zero-API-cost pre-match dry-run preflight across ALL 10 real seats before spending War-Room BP money.
 * Runs Gate 1 static AST scan on all 10 seats + 2 alternating-side real 20Hz headless matches (20m each).
 */
export async function preflightTenSeatRoster(params: {
  filesBySeat: Record<SeatId, WorkspaceFiles>;
  catalog: readonly LolChampionSpec[];
  baseSeed?: number;
  games?: number;
  maxTicks?: number;
  thresholds?: Partial<PreflightThresholds>;
  /** Read-only per-tick hook, reported under training-seat labels. */
  observe?: (event: { game: number; trainingSeat: SeatId; ctx: TickContext; action: TickAction }) => void;
}): Promise<RosterPreflightReport> {
  const {
    filesBySeat,
    catalog,
    baseSeed = 20268801,
    games = 1,
    maxTicks = 16_800,
    thresholds: customThresholds,
    observe,
  } = params;
  const startedAt = Date.now();
  const thresholds: PreflightThresholds = { ...DEFAULT_PREFLIGHT_THRESHOLDS, ...customThresholds };

  const staticFailures: Array<{ seatId: SeatId; issues: StaticIssue[] }> = [];
  const summaryFailures: string[] = [];

  for (const seatId of SEAT_IDS) {
    const res = staticCheckWorkspace(filesBySeat[seatId]);
    if (!res.ok) {
      staticFailures.push({ seatId, issues: res.issues });
      summaryFailures.push(`[Gate1/Static] ${seatId}: ${formatStaticIssues(res.issues, 4)}`);
    }
  }

  const liveGames: RosterPreflightReport['liveGames'] = [];
  const coach = new StubEvolutionProvider({ catalog });

  for (let i = 0; i < games; i++) {
    const swapped = i % 2 === 1;
    const seed = gameSeedFor(baseSeed, i + 1, true);
    const { draft, playbooks } = await draftGame(catalog, { blue: coach, red: coach }, { gameNumber: 1, seed, reports: [] });

    // Map training seats -> physical seats (swapping USA/CHN map sides on even games)
    const physicalToTraining = new Map<SeatId, SeatId>();
    const physicalFiles = bySeat<WorkspaceFiles>((phys) => {
      const idx = (seatsForSide(sideOf(phys)) as readonly SeatId[]).indexOf(phys);
      const sourceSide: Side = swapped ? (sideOf(phys) === 'blue' ? 'red' : 'blue') : sideOf(phys);
      const trainSeat = seatsForSide(sourceSide)[idx]!;
      physicalToTraining.set(phys, trainSeat);
      return filesBySeat[trainSeat];
    });

    const probe = await runObservedSimulation({
      matchId: `preflight-roster-g${i + 1}-${seed}`,
      seed,
      maxTicks,
      catalog,
      draft,
      playbooks,
      controller: createMatchSeatController(physicalFiles),
      watchedSeats: SEAT_IDS,
      thresholds,
      ...(observe && {
        observe: (phys: SeatId, ctx: TickContext, action: TickAction) =>
          observe({ game: i + 1, trainingSeat: physicalToTraining.get(phys)!, ctx, action }),
      }),
    });

    // Remap physical seat labels back to training seat labels for clear diagnostics
    const mappedMetrics: Partial<Record<SeatId, SeatLiveProbeMetrics>> = {};
    for (const phys of SEAT_IDS) {
      const m = probe.metrics[phys];
      const train = physicalToTraining.get(phys)!;
      if (m) mappedMetrics[train] = { ...m, seatId: train };
    }
    const mappedFailures: LiveProbeFailure[] = probe.failures.map((f) => {
      const train = physicalToTraining.get(f.seatId)!;
      return {
        ...f,
        seatId: train,
        message: train === f.seatId ? f.message : `[train=${train}/phys=${f.seatId}] ${f.message}`,
      };
    });

    for (const f of mappedFailures) {
      summaryFailures.push(`[Gate3/DryRun G${i + 1}] ${f.message}`);
    }

    liveGames.push({
      game: i + 1,
      seed,
      swapped,
      durationTicks: probe.durationTicks,
      elapsedMs: probe.elapsedMs,
      failures: mappedFailures,
      metrics: mappedMetrics,
    });
  }

  return {
    ok: staticFailures.length === 0 && liveGames.every((g) => g.failures.length === 0),
    elapsedMs: Date.now() - startedAt,
    staticFailures,
    liveGames,
    summaryFailures,
  };
}
