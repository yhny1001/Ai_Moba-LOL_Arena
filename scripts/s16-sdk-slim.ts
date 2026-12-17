import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { posix } from 'node:path';
import { createInterface } from 'node:readline';
import { createGunzip, gunzipSync } from 'node:zlib';
import ts from 'typescript';
import { SEAT_IDS, TICK_RATE_HZ } from '../packages/protocol/src/index.js';
import type {
  CoachPlaybook,
  LockedDraft,
  LolChampionSpec,
  MatchInitContext,
  SeatControllerMap,
  SeatId,
  TickAction,
  TickContext,
} from '../packages/protocol/src/index.js';
import { RiftWorld } from '../packages/rift-sim/src/index.js';
import type { SynchronousSeatController } from '../packages/rift-sim/src/index.js';
import { SeatRuntime, SeatWorkspace } from '../packages/sandbox/src/index.js';
import type { SeatOptions, WorkspaceFiles } from '../packages/sandbox/src/index.js';

export interface SlimOptions {
  applyInFaceFoeHotfix?: boolean;
}

export interface SlimResult {
  files: WorkspaceFiles;
  beforeBytes: number;
  afterBytes: number;
  savedBytes: number;
  extracted: string[];
  hotfixesApplied: string[];
}

export interface ReplaySeatAnomalyClipParams {
  seed: number;
  draft: LockedDraft;
  playbooks: { blue: CoachPlaybook; red: CoachPlaybook };
  catalog: readonly LolChampionSpec[];
  recordedOrdersByTick?: ReadonlyArray<Partial<Record<SeatId, TickAction>>>;
  getRecordedOrder?: (tick: number, seat: SeatId) => TickAction | undefined;
  candidateFiles?: WorkspaceFiles | SeatWorkspace;
  candidateController?: SeatControllerMap;
  peerController?: SeatControllerMap;
  seatOptions?: SeatOptions;
  targetPhysicalSeat: SeatId;
  startTick: number;
  durationTicks?: number;
  matchId?: string;
  campaignId?: string;
  generation?: number;
  gameNumber?: number;
}

export interface SeatAnomalyClipResult {
  startTick: number;
  endTick: number;
  ticks: number;
  gameTime: string;
  beginPos: { x: number; y: number };
  endPos: { x: number; y: number };
  beginHp: number;
  endHp: number;
  hpLoss: number;
  netMove: number;
  pathMove: number;
  turns: number;
  intentSwitches: number;
  emptyTicks: number;
  topIntents: [string, number][];
  moveModes: [string, number][];
  castSlots: [string, number][];
  fault?: string;
}

const DEFAULT_CLIP_DURATION_TICKS = 160;
const IDLE_ACTION: TickAction = Object.freeze({});

const astPrinter = ts.createPrinter({
  removeComments: true,
  newLine: ts.NewLineKind.LineFeed,
});

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function workspaceByteLength(files: WorkspaceFiles): number {
  let total = 0;
  for (const source of Object.values(files)) {
    total += Buffer.byteLength(source, 'utf8');
  }
  return total;
}

function parseJsSource(fileName: string, source: string): ts.SourceFile | undefined {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.ES2022, false, ts.ScriptKind.JS);
  const diags = (sf as unknown as { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics;
  if (diags && diags.length > 0) return undefined;
  return sf;
}

function astHashFile(fileName: string, source: string): string | undefined {
  const sf = parseJsSource(fileName, source);
  if (!sf) return undefined;
  return sha256(astPrinter.printFile(sf));
}

function astHashStatements(stmts: readonly ts.Statement[], sf: ts.SourceFile): string {
  return sha256(stmts.map((st) => astPrinter.printNode(ts.EmitHint.Unspecified, st, sf)).join('\n'));
}

function astHashFunctionDecl(fn: ts.FunctionDeclaration, sf: ts.SourceFile): string {
  return sha256(astPrinter.printNode(ts.EmitHint.Unspecified, fn, sf));
}

function astHashConstDeclarator(decl: ts.VariableDeclaration, sf: ts.SourceFile): string {
  return sha256('const ' + astPrinter.printNode(ts.EmitHint.Unspecified, decl, sf));
}

// Canonical AST SHA-256 fingerprints derived from generations/28/seats/B1 and standard decision modules.
const WHOLE_FILE_SDK_TARGETS: ReadonlyArray<{
  path: string;
  specifier: string;
  hashes: ReadonlySet<string>;
}> = [
  {
    path: 'tower-safety.js',
    specifier: '@arena/sdk/tower-safety',
    hashes: new Set(['128bb00a7b7050f4b5872a72bc4fa97765de655ea19b6d609e0c744d3d120a06']),
  },
  {
    path: 'grapple-clearance.js',
    specifier: '@arena/sdk/grapple-clearance',
    hashes: new Set(['afcc9ce7bff91b0c5df42b40a0e6712eee72b2ea71f4a4dad445b50462bbfa3f']),
  },
  {
    path: 'roles.js',
    specifier: '@arena/sdk/roles',
    hashes: new Set(['20f2824f5133ff8f31e0272bcbf905f94b15b830cb3d440008051dd1b2a3e341']),
  },
  {
    path: 'decision.js',
    specifier: '@arena/sdk/decision',
    hashes: new Set([
      // 4-helper DECISION_MODULE (choose, latch, progress, timerReady)
      '4f131bb76249689e9f6a38d7672ebe54db096c4fdde762c39099efd14842dec3',
      // 5-helper @arena/sdk/decision (choose, latch, deadband, progress, timerReady)
      'fc75f7eeac878650305e767a21568f2bfba9a369d118f51fdd6bbc7a3cb3c5f8',
    ]),
  },
];

const B1_CLOSING_FILE_HASH = '0ad91a98a43f7278519c9db174857e2c47fe42f5adc4a4b1d81d844ac799eff5';
const B1_CLOSING_BODY_HASH = '6a557c9d7cd4817be6f6725ae73ad75634e59bbdcbd3d2f50b41d6c97e728287';

const B1_CLOSING_STATIC_HASHES: Readonly<Record<string, string>> = {
  SITES: '9b818329a0875070e587737e15a699797c9e1d81d45435424093f9f726dda34e',
  DURABILITY: 'c60d50a1367787fda657a10a5140ab2b92b9c4bdadc20a385ed1504cb388dd72',
  LANES: 'f3ca27b9f0adb0aee14a65f54246e7023186b236eea14bd85d6f0ae676935b18',
  ROUTES: 'b7266249526997003099a3eecde4af56de16c85721da371e948ea1130e91c9a1',
  KEEP: '8dca833c250a4e305b4b0dd0e8aed92304c46064e2e33494239e2c651961a135',
};

const B1_CLOSING_STATIC_ORDER = ['SITES', 'DURABILITY', 'LANES', 'ROUTES', 'KEEP'] as const;

const B1_CLOSING_NUMERIC_DEFAULTS: Readonly<Record<string, number>> = {
  HZ: 20,
  GATE_RESPAWN_TICKS: 3600,
  GATE_RESPAWN_SHARE: 0.4,
  BACKDOOR_SHARE: 0.2,
  MELEE_TURRET_SHARE: 1.2,
  MELEE_RANGE: 400,
  ESCORT_RADIUS: 900,
  STRUCTURE_RADIUS: 100,
  HERO_RADIUS: 43,
  TURRET_STAGING: 1000,
  DEFENDER_RADIUS: 1500,
  RALLY_DISTANCE: 2000,
  GROUP_RADIUS: 2400,
  WAVE_LEAD_DISTANCE: 1200,
  MINION_SPEED: 17.5,
  FIT_SHARE: 0.4,
  COMMIT_MARGIN: 100,
  DIVE_TICKS: 80,
  PATH_SLACK: 1.15,
};

const B1_WAVE_HAZARD_ORDER = [
  'campSpells',
  'notForWaves',
  'mobility',
  'baseStructure',
  'segmentGap',
  'waveShape',
  'shapeHits',
  'clearCamp',
  'waveClear',
  'minionEscape',
  'crossesHazard',
  'skirtHazard',
] as const;

const B1_WAVE_HAZARD_HASHES: Readonly<Record<string, string>> = {
  campSpells: '36087b03cd776838d13b0e37bd91f1e0da2b7e0dffc5c2c5cc2069116ab9e42d',
  notForWaves: '1c719fc0f600e81d996b3ecd154c3494498744e61f8376ff2220e9c9b8e37951',
  mobility: '7d95886b1a7ce7b410a7cbd1549f22f94aafe03659eb3c67cdebf90fd9c20df1',
  baseStructure: '380aae7083008d8b7c6f5ba35e9ed1f62345654a70ba5b7cf8fde463755d56ea',
  segmentGap: '222f8b44749131e8541796b35d6a03793855370eb8afc3e77cc5654cfbee2055',
  waveShape: 'ff7a20ac9e2d1b1d62ebdecdccd607abc6a693b52d6c524d410cf42782ff4327',
  shapeHits: '388843ada5eb5ce7f949afc4eb327d010f7b36bced38bb34585d509cb7bf2a53',
  clearCamp: '0de978050278e5bed54870d32094d74aa19767500f18a7272fdf65761ccbf44b',
  waveClear: '976a3aacb8f1d5bde58e0607bf671257a92b9eca6efae5d665d80057e865389e',
  minionEscape: '8175e17f57dd668b760ca985b61ebad7e6c2c6b3c734fe90acd1ff8329e7027d',
  crossesHazard: '9489f5f2e0c136c60a9575703cd8d98993d107d5d76ff8dccd76a0afb77e103d',
  skirtHazard: '9391d3a744a4e71861e2d478fe02a1703af0d2f8fa660ac2e9d800cf8242f6c1',
};

const B1_WAVE_HAZARD_DEPS: Readonly<Record<string, readonly string[]>> = {
  clearCamp: ['campSpells'],
  shapeHits: ['segmentGap'],
  waveClear: ['baseStructure', 'notForWaves', 'waveShape', 'mobility', 'shapeHits', 'segmentGap'],
};

const B1_COMBAT_GEOM_ORDER = [
  'walkTo',
  'stopMove',
  'slots',
  'summoner',
  'dist',
  'clip',
  'offset',
  'hitsLine',
  'movementLocked',
  'mobilityBlocked',
  'threatens',
] as const;

const B1_COMBAT_GEOM_HASHES: Readonly<Record<string, string>> = {
  walkTo: 'caf02e894f37f91c283de9e23bb1749e8bfc1dc3c0112ccfe405f20f00f65327',
  stopMove: '6817ffa2ac592ed83993f7e2f585d04541ef6300dd666ae1d1691ed736ace966',
  slots: '7fa37ea718b40428bbae1c684d8ee098052aa8e3880c54a0e2afc5e00745a217',
  summoner: '2bc00060726b2a0d1f323c7403cb36329beec23bac6ac39832d4edb4882524b3',
  dist: '2aad6cdd03dc3bd1256b4691856c960b692f1f1f7f8149cd7485eef74641c482',
  clip: '7508699eb2b1afed244bc10e3ed84c988e95daff62d1f62149fd440825febcc6',
  offset: 'ae701b73c1be82eec4fa64c9754e9eb64c960707cfa81ad4fb9622889b020c28',
  hitsLine: 'a8029aa19a1a2615eb86f10bd6d8ed74b69b731504ea0accc0ad8de0c371cf87',
  movementLocked: '0c4b21c23ec95a2372798f9fcb730540955ef4a68df3b230f35c09a167b64d7e',
  mobilityBlocked: '4e4ac790bda3415f3e91c47cde602825363139b14d8fc42814feb4f2105481e0',
  threatens: 'bdd8e62c1b6d6611e57289a587a60f07952365b7c3f01ec994b57ea049f26b96',
};

const B1_COMBAT_GEOM_DEPS: Readonly<Record<string, readonly string[]>> = {
  offset: ['dist', 'clip'],
  mobilityBlocked: ['movementLocked'],
  threatens: ['hitsLine', 'dist'],
};

const B1_MACRO_LANES_HASH = '6439c3351e05dd37b4747c51d6db1632b468f6b27737eed9f80aac69374a4d76';
const B1_MACRO_SITES_HASH = '127517fc1a8ad1ce87c13956864ad32f5330cefe38f7411375f4462638868ce5';
const B1_VISION_WARD_SITES_HASH = 'b65b247e442d27279b965ca595475d81e2ed629b6906be861ff1c3752c4bd808';
const B1_SHOP_BUILDS_HASH = '26abad509a6e5a9cd7f716cf14986d8864c0443c1b32e26ea902018be3e92bb9';
const B1_SHOP_SKILL_DAMAGES_HASH = 'e41a81f0d67451ddf02f6597a10af59be2951137b2542a7b893cec4931e1995c';
const B1_SHOP_KIT_PROFILE_HASH = '765d2028c31558dfc684435c26ffdbf2ccb6391b9ed6d18db9d7c2a8b1930a97';

interface TextEdit {
  start: number;
  end: number;
  replacement: string;
}

function applyTextEdits(source: string, edits: readonly TextEdit[]): string {
  if (!edits.length) return source;
  const ordered = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = source;
  let lastStart = source.length + 1;
  for (const edit of ordered) {
    if (edit.end > lastStart) {
      throw new Error(`Overlapping text edits at [${edit.start}, ${edit.end})`);
    }
    out = out.slice(0, edit.start) + edit.replacement + out.slice(edit.end);
    lastStart = edit.start;
  }
  return out;
}

function resolveRelativeRequireTarget(fromFile: string, specifier: string): string | undefined {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return undefined;
  const dir = posix.dirname(fromFile);
  const joined = dir === '.' ? posix.normalize(specifier) : posix.normalize(posix.join(dir, specifier));
  if (joined.startsWith('../') || joined === '..') return undefined;
  return joined.endsWith('.js') ? joined : `${joined}.js`;
}

function upgradeRelativeRequireCalls(
  fileName: string,
  source: string,
  replacements: ReadonlyMap<string, string>,
): string {
  if (!replacements.size || !source.includes('require')) return source;
  const sf = parseJsSource(fileName, source);
  if (!sf) return source;
  const edits: TextEdit[] = [];

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require' &&
      node.arguments.length === 1
    ) {
      const arg = node.arguments[0]!;
      if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
        const resolved = resolveRelativeRequireTarget(fileName, arg.text);
        const sdkSpecifier = resolved ? replacements.get(resolved) : undefined;
        if (sdkSpecifier) {
          edits.push({
            start: arg.getStart(sf),
            end: arg.end,
            replacement: `'${sdkSpecifier}'`,
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return applyTextEdits(source, edits);
}

function statementDeleteRange(source: string, sf: ts.SourceFile, stmt: ts.Statement): { start: number; end: number } {
  let start = stmt.getStart(sf);
  const comments = ts.getLeadingCommentRanges(source, stmt.getFullStart());
  if (comments && comments.length > 0) {
    const last = comments[comments.length - 1]!;
    const commentText = source.slice(last.pos, last.end);
    const between = source.slice(last.end, start);
    if (commentText.startsWith('/**') && /^[\t ]*\r?\n[\t ]*$/.test(between)) {
      start = last.pos;
    }
  }
  while (start > 0 && (source[start - 1] === ' ' || source[start - 1] === '\t')) {
    start--;
  }
  let end = stmt.end;
  if (source[end] === '\r' && source[end + 1] === '\n') end += 2;
  else if (source[end] === '\n') end += 1;
  return { start, end };
}

function applyDependencyClosure(
  matched: ReadonlySet<string>,
  depsMap: Readonly<Record<string, readonly string[]>>,
): Set<string> {
  const closed = new Set(matched);
  let changed = true;
  while (changed) {
    changed = false;
    for (const sym of [...closed]) {
      const deps = depsMap[sym];
      if (deps && deps.some((dep) => !closed.has(dep))) {
        closed.delete(sym);
        changed = true;
      }
    }
  }
  return closed;
}

interface TopSymbolExtractionSpec {
  fileName: string;
  sdkSpecifier: string;
  orderedSymbols: readonly string[];
  expectedHashes: Readonly<Record<string, string>>;
  deps?: Readonly<Record<string, readonly string[]>>;
  bindingAliases?: Readonly<Record<string, string>>;
  guardSymbols?: Readonly<Record<string, string>>;
  cloneRecordOfArrays?: ReadonlySet<string>;
}

function extractMatchingTopSymbols(
  source: string,
  spec: TopSymbolExtractionSpec,
): { source: string; extractedSymbols: string[] } {
  const sf = parseJsSource(spec.fileName, source);
  if (!sf) return { source, extractedSymbols: [] };

  const targetSet = new Set(spec.orderedSymbols);
  const guardHashes = spec.guardSymbols ?? {};
  const matchedRaw = new Set<string>();
  const guardMatched = new Set<string>();

  type CandidateStmt =
    | { kind: 'fn'; stmt: ts.FunctionDeclaration; name: string }
    | { kind: 'var'; stmt: ts.VariableStatement; matchedDecls: Set<string> };

  const candidates: CandidateStmt[] = [];

  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) {
      const name = st.name.text;
      if (Object.hasOwn(guardHashes, name) && astHashFunctionDecl(st, sf) === guardHashes[name]) {
        guardMatched.add(name);
      }
      if (targetSet.has(name) && astHashFunctionDecl(st, sf) === spec.expectedHashes[name]) {
        matchedRaw.add(name);
        candidates.push({ kind: 'fn', stmt: st, name });
      }
    } else if (ts.isVariableStatement(st) && (st.declarationList.flags & ts.NodeFlags.Const)) {
      const matchedDecls = new Set<string>();
      for (const decl of st.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name)) continue;
        const name = decl.name.text;
        if (Object.hasOwn(guardHashes, name) && astHashConstDeclarator(decl, sf) === guardHashes[name]) {
          guardMatched.add(name);
        }
        if (targetSet.has(name) && astHashConstDeclarator(decl, sf) === spec.expectedHashes[name]) {
          matchedRaw.add(name);
          matchedDecls.add(name);
        }
      }
      if (matchedDecls.size > 0) {
        candidates.push({ kind: 'var', stmt: st, matchedDecls });
      }
    }
  }

  for (const sym of [...matchedRaw]) {
    const deps = spec.deps?.[sym];
    if (deps && deps.some((dep) => !matchedRaw.has(dep) && !guardMatched.has(dep))) {
      matchedRaw.delete(sym);
    }
  }
  const closed = applyDependencyClosure(
    new Set([...matchedRaw, ...guardMatched]),
    spec.deps ?? {},
  );
  const finalSymbols = spec.orderedSymbols.filter((s) => matchedRaw.has(s) && closed.has(s));
  if (!finalSymbols.length) return { source, extractedSymbols: [] };

  const finalSet = new Set(finalSymbols);
  const rawEdits: Array<{ start: number; end: number; replacement: string }> = [];

  for (const cand of candidates) {
    if (cand.kind === 'fn') {
      if (!finalSet.has(cand.name)) continue;
      const range = statementDeleteRange(source, sf, cand.stmt);
      rawEdits.push({ start: range.start, end: range.end, replacement: '' });
    } else {
      const allDecls = cand.stmt.declarationList.declarations;
      const removing = allDecls.filter((d) => ts.isIdentifier(d.name) && finalSet.has(d.name.text));
      if (!removing.length) continue;
      if (removing.length === allDecls.length) {
        const range = statementDeleteRange(source, sf, cand.stmt);
        rawEdits.push({ start: range.start, end: range.end, replacement: '' });
      } else {
        const kept = allDecls
          .filter((d) => !(ts.isIdentifier(d.name) && finalSet.has(d.name.text)))
          .map((d) => source.slice(d.getStart(sf), d.end));
        rawEdits.push({
          start: cand.stmt.getStart(sf),
          end: cand.stmt.end,
          replacement: `const ${kept.join(', ')};`,
        });
      }
    }
  }

  if (!rawEdits.length) return { source, extractedSymbols: [] };
  rawEdits.sort((a, b) => a.start - b.start);

  const postCloneLines: string[] = [];
  const bindings = finalSymbols.map((sym) => {
    const sdkExport = spec.bindingAliases?.[sym] ?? sym;
    if (spec.cloneRecordOfArrays?.has(sym)) {
      const tmp = `__sdk_${sym}`;
      postCloneLines.push(
        `const ${sym} = Object.fromEntries(Object.entries(${tmp}).map(([k, v]) => [k, v.slice()]));\n`,
      );
      return `${sdkExport}: ${tmp}`;
    }
    return sdkExport !== sym ? `${sdkExport}: ${sym}` : sym;
  });
  const importLine =
    `const { ${bindings.join(', ')} } = require('${spec.sdkSpecifier}');\n` + postCloneLines.join('');

  const first = rawEdits[0]!;
  if (first.replacement === '') {
    first.replacement = importLine;
  } else {
    first.replacement = importLine + first.replacement;
  }

  return {
    source: applyTextEdits(source, rawEdits),
    extractedSymbols: finalSymbols,
  };
}

function evalConstNumericExpr(expr: ts.Expression, env: ReadonlyMap<string, number>): number | undefined {
  if (ts.isNumericLiteral(expr)) {
    const v = Number(expr.text);
    return Number.isFinite(v) ? v : undefined;
  }
  if (ts.isParenthesizedExpression(expr)) {
    return evalConstNumericExpr(expr.expression, env);
  }
  if (ts.isPrefixUnaryExpression(expr)) {
    const inner = evalConstNumericExpr(expr.operand, env);
    if (inner === undefined) return undefined;
    if (expr.operator === ts.SyntaxKind.PlusToken) return inner;
    if (expr.operator === ts.SyntaxKind.MinusToken) return -inner;
    return undefined;
  }
  if (ts.isIdentifier(expr)) {
    return env.get(expr.text);
  }
  if (ts.isBinaryExpression(expr)) {
    const left = evalConstNumericExpr(expr.left, env);
    const right = evalConstNumericExpr(expr.right, env);
    if (left === undefined || right === undefined) return undefined;
    switch (expr.operatorToken.kind) {
      case ts.SyntaxKind.PlusToken:
        return left + right;
      case ts.SyntaxKind.MinusToken:
        return left - right;
      case ts.SyntaxKind.AsteriskToken:
        return left * right;
      case ts.SyntaxKind.SlashToken:
        return right !== 0 && Number.isFinite(left / right) ? left / right : undefined;
      default:
        return undefined;
    }
  }
  return undefined;
}

function slimClosingModule(source: string): { source: string; tag?: string } {
  const fullHash = astHashFile('closing.js', source);
  if (!fullHash) return { source };
  if (fullHash === B1_CLOSING_FILE_HASH) {
    return {
      source: "module.exports = require('@arena/sdk/closing-core');\n",
      tag: 'closing.js -> @arena/sdk/closing-core',
    };
  }

  const sf = parseJsSource('closing.js', source);
  if (!sf) return { source };

  // Check if only top numeric constants were customized while SITES..KEEP and body match B1.
  const distIdx = sf.statements.findIndex(
    (st) =>
      ts.isVariableStatement(st) &&
      (st.declarationList.flags & ts.NodeFlags.Const) !== 0 &&
      st.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && d.name.text === 'dist'),
  );

  if (distIdx > 0 && astHashStatements(sf.statements.slice(distIdx), sf) === B1_CLOSING_BODY_HASH) {
    const staticSeen = new Set<string>();
    const numericEnv = new Map<string, number>();
    let validHeader = true;

    for (let i = 0; i < distIdx; i++) {
      const st = sf.statements[i]!;
      if (!ts.isVariableStatement(st) || !(st.declarationList.flags & ts.NodeFlags.Const)) {
        validHeader = false;
        break;
      }
      for (const decl of st.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) {
          validHeader = false;
          break;
        }
        const name = decl.name.text;
        if (Object.hasOwn(B1_CLOSING_STATIC_HASHES, name)) {
          if (staticSeen.has(name) || astHashConstDeclarator(decl, sf) !== B1_CLOSING_STATIC_HASHES[name]) {
            validHeader = false;
            break;
          }
          staticSeen.add(name);
        } else if (Object.hasOwn(B1_CLOSING_NUMERIC_DEFAULTS, name)) {
          if (numericEnv.has(name)) {
            validHeader = false;
            break;
          }
          const val = evalConstNumericExpr(decl.initializer, numericEnv);
          if (val === undefined || !Number.isFinite(val)) {
            validHeader = false;
            break;
          }
          numericEnv.set(name, val);
        } else {
          validHeader = false;
          break;
        }
      }
      if (!validHeader) break;
    }

    const allStaticMatched = B1_CLOSING_STATIC_ORDER.every((k) => staticSeen.has(k));
    const allNumericPresent = Object.keys(B1_CLOSING_NUMERIC_DEFAULTS).every((k) => numericEnv.has(k));
    if (validHeader && allStaticMatched && allNumericPresent && numericEnv.get('HZ') === B1_CLOSING_NUMERIC_DEFAULTS.HZ) {
      const overrides: string[] = [];
      for (const [k, defVal] of Object.entries(B1_CLOSING_NUMERIC_DEFAULTS)) {
        if (k === 'HZ') continue;
        const actual = numericEnv.get(k)!;
        if (actual !== defVal) {
          overrides.push(`${k}: ${JSON.stringify(actual)}`);
        }
      }
      if (overrides.length === 0) {
        return {
          source: "module.exports = require('@arena/sdk/closing-core');\n",
          tag: 'closing.js -> @arena/sdk/closing-core',
        };
      }
      return {
        source: `module.exports = require('@arena/sdk/closing-core').createClosing({ ${overrides.join(', ')} });\n`,
        tag: `closing.js -> @arena/sdk/closing-core#createClosing(${overrides.length})`,
      };
    }
  }

  // Fallback for seats with custom closing.js internal logic: extract static tables only.
  const partial = extractMatchingTopSymbols(source, {
    fileName: 'closing.js',
    sdkSpecifier: '@arena/sdk/closing-core',
    orderedSymbols: B1_CLOSING_STATIC_ORDER,
    expectedHashes: B1_CLOSING_STATIC_HASHES,
  });
  if (partial.extractedSymbols.length > 0) {
    return {
      source: partial.source,
      tag: `closing.js:{${partial.extractedSymbols.join(',')}} -> @arena/sdk/closing-core`,
    };
  }
  return { source };
}

function slimMacroModule(source: string): { source: string; tag?: string } {
  const sf = parseJsSource('macro.js', source);
  if (!sf) return { source };

  const stmts = sf.statements;
  let lanesIdx = -1;
  let sitesIdx = -1;

  for (let i = 0; i + 2 < stmts.length; i++) {
    const st = stmts[i]!;
    if (!ts.isVariableStatement(st) || !(st.declarationList.flags & ts.NodeFlags.Const)) continue;
    const firstDecl = st.declarationList.declarations[0];
    if (!firstDecl || !ts.isIdentifier(firstDecl.name)) continue;
    if (
      lanesIdx < 0 &&
      firstDecl.name.text === 'lanes' &&
      astHashStatements(stmts.slice(i, i + 3), sf) === B1_MACRO_LANES_HASH
    ) {
      lanesIdx = i;
    } else if (
      sitesIdx < 0 &&
      firstDecl.name.text === 'sites' &&
      astHashStatements(stmts.slice(i, i + 3), sf) === B1_MACRO_SITES_HASH
    ) {
      sitesIdx = i;
    }
  }

  if (lanesIdx < 0 && sitesIdx < 0) return { source };
  if (lanesIdx >= 0 && sitesIdx >= 0 && Math.abs(lanesIdx - sitesIdx) < 3) return { source };

  const imported: string[] = [];
  const edits: TextEdit[] = [];

  if (lanesIdx >= 0) {
    imported.push('lanes');
    const first = statementDeleteRange(source, sf, stmts[lanesIdx]!);
    const last = statementDeleteRange(source, sf, stmts[lanesIdx + 2]!);
    edits.push({ start: first.start, end: last.end, replacement: '' });
  }
  if (sitesIdx >= 0) {
    imported.push('sites');
    const first = statementDeleteRange(source, sf, stmts[sitesIdx]!);
    const last = statementDeleteRange(source, sf, stmts[sitesIdx + 2]!);
    edits.push({ start: first.start, end: last.end, replacement: '' });
  }

  edits.sort((a, b) => a.start - b.start);
  edits[0]!.replacement = `const { ${imported.join(', ')} } = require('@arena/sdk/map-data');\n`;

  return {
    source: applyTextEdits(source, edits),
    tag: `macro.js:{${imported.join(',')}} -> @arena/sdk/map-data`,
  };
}

const TEMPLATE_INFACE_BLOCKS: ReadonlyArray<string> = [
  // Standard 7-seat original template block (B2, B3, B5, R1, R2, R4, R5)
  `const inFaceFoe = Boolean(order.target?.lane && sense.visibleEnemies.some(e => e.hp > 0 && !order.protectedFoe?.(e) &&
\t\t\t\tgapTo(e)+45 < tGap && (trueLh
\t\t\t\t\t? (h.stats.attackRange < 350 ? gapTo(e) <= 145 && recentlyCast(e)
\t\t\t\t\t\t\t: gapTo(e) <= 300 && (e.hp < e.maxHp*0.36 || recentlyCast(e)))
\t\t\t\t\t: (gapTo(e) <= (h.stats.attackRange < 350 ? 220 : 380) ||
\t\t\t\t\t\t\tgapTo(e) <= 480 && recentlyCast(e)))));`,
  // B1 passiveFarmTag variant that still retains the unfixed melee 220/480 range & !lanePhase guard
  `const inFaceFoe = Boolean((order.target?.lane || passiveFarmTag) && sense.visibleEnemies.some(e => e.hp > 0 && !order.protectedFoe?.(e) &&
\t\t\t\t(!order.target?.lane || gapTo(e)+45 < tGap) && (trueLh
\t\t\t\t\t? (h.stats.attackRange < 350 ? gapTo(e) <= 145 && recentlyCast(e)
\t\t\t\t\t\t\t: gapTo(e) <= 300 && (e.hp < e.maxHp*0.36 || recentlyCast(e)))
\t\t\t\t\t: (gapTo(e) <= (h.stats.attackRange < 350 ? 220 : 380) ||
\t\t\t\t\t\t\tgapTo(e) <= 480 && recentlyCast(e)))));`,
];

const TEMPLATE_HOLD_GUARDS: ReadonlyArray<{ target: string; replacement: string }> = [
  {
    target: 'if ((order.laneDisengage || (order.holdForFarm || order.avoidTrade) && !inFaceFoe || order.smiteApproach) &&',
    replacement:
      'if ((order.laneDisengage || order.lanePhase && (order.holdForFarm || order.avoidTrade) && !inFaceFoe || order.smiteApproach) &&',
  },
  {
    target:
      'if ((order.laneDisengage || ((order.holdForFarm && !allowPassiveClear) || order.avoidTrade) && !inFaceFoe || order.smiteApproach) &&',
    replacement:
      'if ((order.laneDisengage || order.lanePhase && ((order.holdForFarm && !allowPassiveClear) || order.avoidTrade) && !inFaceFoe || order.smiteApproach) &&',
  },
];

function applyInFaceFoeTemplateHotfix(indexSource: string): { source: string; applied: boolean } {
  if (indexSource.includes('prevFarmHp')) return { source: indexSource, applied: false };

  const matchedInFace = TEMPLATE_INFACE_BLOCKS.find((block) => indexSource.split(block).length === 2);
  const matchedGuard = TEMPLATE_HOLD_GUARDS.find(({ target }) => indexSource.split(target).length === 2);
  if (!matchedInFace || !matchedGuard) return { source: indexSource, applied: false };

  const innerExpr = matchedInFace.slice('const inFaceFoe = Boolean('.length, -');'.length);
  const patchedInFace =
    `const farmDamaged = h.hp < (mem.prevFarmHp ?? h.hp);\n` +
    `\t\t\tmem.prevFarmHp = h.hp;\n` +
    `\t\t\tconst inFaceFoe = Boolean(((action.move?.mode === 'stop' || farmDamaged) && ` +
    `sense.visibleEnemies.some(e => e.hp > 0 && !order.protectedFoe?.(e) && gapTo(e) <= (e.attackRange || 450) + 65)) || (${innerExpr}));`;

  let updated = indexSource
    .replace(matchedInFace, patchedInFace)
    .replace(matchedGuard.target, matchedGuard.replacement);

  const finishTickTarget = 'const finishTick = () => finish(ctx,action,order,mem);';
  if (updated.split(finishTickTarget).length === 2) {
    updated = updated.replace(
      finishTickTarget,
      'const finishTick = () => (mem.prevFarmHp = h.hp, finish(ctx,action,order,mem));',
    );
  }

  if (!parseJsSource('index.js', updated)) {
    return { source: indexSource, applied: false };
  }
  return { source: updated, applied: true };
}

export function slimSeatWorkspaceToSdk(files: WorkspaceFiles, options?: SlimOptions): SlimResult {
  const beforeBytes = workspaceByteLength(files);
  const working: Record<string, string> = {};
  for (const key of Object.keys(files).sort()) {
    working[key] = files[key]!;
  }

  const extracted: string[] = [];
  const hotfixesApplied: string[] = [];
  const upgradedRequires = new Map<string, string>();

  // Action A: Remove identical whole-file modules & upgrade relative require() calls.
  for (const target of WHOLE_FILE_SDK_TARGETS) {
    const src = working[target.path];
    if (src !== undefined) {
      const hash = astHashFile(target.path, src);
      if (hash && target.hashes.has(hash)) {
        delete working[target.path];
        upgradedRequires.set(target.path, target.specifier);
        extracted.push(`${target.path} -> ${target.specifier}`);
      }
    }
  }

  if (upgradedRequires.size > 0) {
    for (const [path, src] of Object.entries(working)) {
      if (!path.endsWith('.js')) continue;
      working[path] = upgradeRelativeRequireCalls(path, src, upgradedRequires);
    }
  }

  // Action B: Slim closing.js while preserving custom constants or custom bodies.
  if (working['closing.js'] !== undefined) {
    const res = slimClosingModule(working['closing.js']);
    if (res.tag) {
      working['closing.js'] = res.source;
      extracted.push(res.tag);
    }
  }

  // Action C: Extract standard wave-clear & hazard geometry helpers from index.js.
  if (working['index.js'] !== undefined) {
    const res = extractMatchingTopSymbols(working['index.js'], {
      fileName: 'index.js',
      sdkSpecifier: '@arena/sdk/wave-hazard',
      orderedSymbols: B1_WAVE_HAZARD_ORDER,
      expectedHashes: B1_WAVE_HAZARD_HASHES,
      deps: B1_WAVE_HAZARD_DEPS,
    });
    if (res.extractedSymbols.length > 0) {
      working['index.js'] = res.source;
      extracted.push(`index.js:{${res.extractedSymbols.join(',')}} -> @arena/sdk/wave-hazard`);
    }
  }

  // Action D1: Extract standard combat geometry helpers from teamfight.js.
  if (working['teamfight.js'] !== undefined) {
    const res = extractMatchingTopSymbols(working['teamfight.js'], {
      fileName: 'teamfight.js',
      sdkSpecifier: '@arena/sdk/combat-geom',
      orderedSymbols: B1_COMBAT_GEOM_ORDER,
      expectedHashes: B1_COMBAT_GEOM_HASHES,
      deps: B1_COMBAT_GEOM_DEPS,
    });
    if (res.extractedSymbols.length > 0) {
      working['teamfight.js'] = res.source;
      extracted.push(`teamfight.js:{${res.extractedSymbols.join(',')}} -> @arena/sdk/combat-geom`);
    }
  }

  // Action D2: Extract lanes / sites static unpacking from macro.js.
  if (working['macro.js'] !== undefined) {
    const res = slimMacroModule(working['macro.js']);
    if (res.tag) {
      working['macro.js'] = res.source;
      extracted.push(res.tag);
    }
  }

  // Action D3: Extract wardSites from vision.js.
  if (working['vision.js'] !== undefined) {
    const res = extractMatchingTopSymbols(working['vision.js'], {
      fileName: 'vision.js',
      sdkSpecifier: '@arena/sdk/map-data',
      orderedSymbols: ['wardSites'],
      expectedHashes: { wardSites: B1_VISION_WARD_SITES_HASH },
    });
    if (res.extractedSymbols.length > 0) {
      working['vision.js'] = res.source;
      extracted.push(`vision.js:{${res.extractedSymbols.join(',')}} -> @arena/sdk/map-data`);
    }
  }

  // Action D4: Extract builds (and kitProfile when skillDamages is unchanged) from shop.js.
  if (working['shop.js'] !== undefined) {
    const res = extractMatchingTopSymbols(working['shop.js'], {
      fileName: 'shop.js',
      sdkSpecifier: '@arena/sdk/map-data',
      orderedSymbols: ['builds', 'kitProfile'],
      expectedHashes: {
        builds: B1_SHOP_BUILDS_HASH,
        kitProfile: B1_SHOP_KIT_PROFILE_HASH,
      },
      deps: { kitProfile: ['skillDamages'] },
      guardSymbols: { skillDamages: B1_SHOP_SKILL_DAMAGES_HASH },
      bindingAliases: { builds: 'shopBuilds', kitProfile: 'createKitProfile' },
      cloneRecordOfArrays: new Set(['builds']),
    });
    if (res.extractedSymbols.length > 0) {
      working['shop.js'] = res.source;
      extracted.push(`shop.js:{${res.extractedSymbols.join(',')}} -> @arena/sdk/map-data`);
    }
  }

  // Action E: Optional 3-line template hotfix for melee ranged-harass & post-laning holdForFarm freeze.
  if (options?.applyInFaceFoeHotfix === true && working['index.js'] !== undefined) {
    const hotfix = applyInFaceFoeTemplateHotfix(working['index.js']);
    if (hotfix.applied) {
      working['index.js'] = hotfix.source;
      hotfixesApplied.push('index.js:inFaceFoe-lanePhase-farmThreat');
    }
  }

  const outFiles: WorkspaceFiles = Object.freeze({ ...working });
  const afterBytes = workspaceByteLength(outFiles);
  return {
    files: outFiles,
    beforeBytes,
    afterBytes,
    savedBytes: beforeBytes - afterBytes,
    extracted,
    hotfixesApplied,
  };
}

// ---------- Fast Seat Anomaly Clip Fork Replayer (Zero Fog Leakage) ----------

function formatGameClock(tick: number): string {
  const totalSec = Math.max(0, tick) / TICK_RATE_HZ;
  const mins = Math.floor(totalSec / 60);
  const secs = (totalSec % 60).toFixed(2).padStart(5, '0');
  return `${String(mins).padStart(2, '0')}:${secs}`;
}

function isEmptyTickAction(action: TickAction | undefined): boolean {
  if (!action) return true;
  return (
    action.move === undefined &&
    action.cast === undefined &&
    action.instantCast === undefined &&
    action.shopOp === undefined &&
    action.commsOp === undefined &&
    action.levelUpSkill === undefined &&
    action.spellbookSwap === undefined
  );
}

function sortedCounts(counts: ReadonlyMap<string, number>, limit?: number): [string, number][] {
  const rows = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return limit !== undefined ? rows.slice(0, limit) : rows;
}

function parseOrdersRow(
  row: string,
  target: Array<Partial<Record<SeatId, TickAction>>>,
  upToTick?: number,
): boolean {
  const trimmed = row.trim();
  if (!trimmed) return true;
  const parsed = JSON.parse(trimmed) as [number, ReadonlyArray<unknown>];
  const frame = parsed[0];
  const orders = parsed[1];
  if (!Number.isInteger(frame) || frame < 1 || !Array.isArray(orders)) {
    throw new Error('Invalid recorded orders JSONL row');
  }
  const tick = frame - 1;
  if (upToTick !== undefined && tick > upToTick) return false;
  const bySeat: Partial<Record<SeatId, TickAction>> = {};
  for (let i = 0; i < SEAT_IDS.length; i++) {
    const seat = SEAT_IDS[i]!;
    const cell = orders[i];
    const action = (Array.isArray(cell) ? cell[0] : cell) as TickAction | undefined;
    bySeat[seat] = action ?? IDLE_ACTION;
  }
  target[tick] = bySeat;
  return true;
}

export function parseRecordedOrdersJsonl(
  input: string | Uint8Array,
  options?: { upToTick?: number },
): Array<Partial<Record<SeatId, TickAction>>> {
  const text =
    typeof input === 'string'
      ? input
      : input.length >= 2 && input[0] === 0x1f && input[1] === 0x8b
        ? gunzipSync(input).toString('utf8')
        : Buffer.from(input).toString('utf8');
  const out: Array<Partial<Record<SeatId, TickAction>>> = [];
  for (const line of text.split('\n')) {
    if (!parseOrdersRow(line, out, options?.upToTick)) break;
  }
  return out;
}

export async function loadRecordedOrdersJsonlGz(
  filePath: string,
  options?: { upToTick?: number },
): Promise<Array<Partial<Record<SeatId, TickAction>>>> {
  const out: Array<Partial<Record<SeatId, TickAction>>> = [];
  const source = createReadStream(filePath);
  const stream = filePath.endsWith('.gz') ? source.pipe(createGunzip()) : source;
  if (stream !== source) {
    source.on('error', (err) => stream.destroy(err));
  }
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      if (!parseOrdersRow(line, out, options?.upToTick)) break;
    }
  } finally {
    rl.close();
    stream.destroy();
    source.destroy();
  }
  return out;
}

export function replaySeatAnomalyClip(params: ReplaySeatAnomalyClipParams): SeatAnomalyClipResult {
  const startTick = Math.max(0, Math.floor(params.startTick));
  const requestedDuration = Math.max(1, Math.floor(params.durationTicks ?? DEFAULT_CLIP_DURATION_TICKS));
  const targetEndTick = startTick + requestedDuration;
  const targetSeat = params.targetPhysicalSeat;

  const hasRecordedHistory =
    params.recordedOrdersByTick !== undefined || params.getRecordedOrder !== undefined;
  const readRecorded = (tick: number, seat: SeatId): TickAction =>
    params.getRecordedOrder?.(tick, seat) ?? params.recordedOrdersByTick?.[tick]?.[seat] ?? IDLE_ACTION;

  const candidateRuntime =
    params.candidateFiles !== undefined
      ? new SeatRuntime(params.candidateFiles, params.seatOptions)
      : undefined;

  let firstFault: string | undefined;
  const recordTargetFault = (tick: number, faultKind?: string, error?: string) => {
    if (!firstFault && (faultKind || error)) {
      firstFault = `tick ${tick} (${faultKind ?? 'runtime'}): ${error ?? faultKind ?? 'Seat fault'}`;
    }
  };

  let capturedBegin = false;
  let beginPos = { x: 0, y: 0 };
  let beginHp = 0;
  let lastAction: TickAction | undefined;
  let hasLastIntent = false;
  let lastIntent = '';
  let intentSwitches = 0;
  let emptyTicks = 0;
  const intentCounts = new Map<string, number>();
  const moveModeCounts = new Map<string, number>();
  const castSlotCounts = new Map<string, number>();

  const controller: SynchronousSeatController = {
    contextLifetime: 'callback',
    onMatchStart(seat: SeatId, init: MatchInitContext, publicCatalog?: readonly LolChampionSpec[]) {
      if (seat === targetSeat) {
        if (candidateRuntime) {
          const step = candidateRuntime.onMatchStart(init, publicCatalog ?? params.catalog);
          if (step.faultKind || step.error) recordTargetFault(0, step.faultKind, step.error);
          return step;
        }
        if (params.candidateController?.onMatchStart) {
          const step = params.candidateController.onMatchStart(seat, init, publicCatalog ?? params.catalog);
          if (step.error) recordTargetFault(0, 'runtime', step.error);
          return step;
        }
        return { elapsedMs: 0 };
      }
      if (params.peerController?.onMatchStart) {
        return params.peerController.onMatchStart(seat, init, publicCatalog ?? params.catalog);
      }
      return { elapsedMs: 0 };
    },
    onTick(seat: SeatId, ctx: TickContext) {
      const inWindow = ctx.tick >= startTick && ctx.tick < targetEndTick;

      if (!inWindow) {
        if (hasRecordedHistory) {
          return { action: readRecorded(ctx.tick, seat), elapsedMs: 0 };
        }
        if (seat === targetSeat) {
          if (candidateRuntime) return candidateRuntime.onTick(ctx);
          if (params.candidateController) return params.candidateController.onTick(seat, ctx);
        }
        if (params.peerController) return params.peerController.onTick(seat, ctx);
        return { action: IDLE_ACTION, elapsedMs: 0 };
      }

      if (seat !== targetSeat) {
        if (params.peerController) {
          return params.peerController.onTick(seat, ctx);
        }
        if (hasRecordedHistory) {
          return { action: readRecorded(ctx.tick, seat), elapsedMs: 0 };
        }
        return { action: IDLE_ACTION, elapsedMs: 0 };
      }

      // Target physical seat inside [startTick, targetEndTick): read ONLY own ctx.self & own TickAction.
      if (!capturedBegin) {
        beginPos = { x: ctx.self.position.x, y: ctx.self.position.y };
        beginHp = ctx.self.hp;
        capturedBegin = true;
      }

      let step: ReturnType<SeatControllerMap['onTick']>;
      if (candidateRuntime) {
        step = candidateRuntime.onTick(ctx);
      } else if (params.candidateController) {
        step = params.candidateController.onTick(seat, ctx);
      } else if (hasRecordedHistory) {
        step = { action: readRecorded(ctx.tick, seat), elapsedMs: 0 };
      } else if (params.peerController) {
        step = params.peerController.onTick(seat, ctx);
      } else {
        step = { action: IDLE_ACTION, elapsedMs: 0 };
      }

      if (step.faultKind || step.error || step.timedOut) {
        recordTargetFault(ctx.tick, step.timedOut ? 'timeout' : step.faultKind, step.error);
      }

      const action = step.action ?? IDLE_ACTION;
      lastAction = action;

      if (isEmptyTickAction(action)) emptyTicks++;

      const intent = action.intentTag ?? '';
      if (hasLastIntent && intent !== lastIntent) intentSwitches++;
      lastIntent = intent;
      hasLastIntent = true;

      const intentKey = intent || '(none)';
      intentCounts.set(intentKey, (intentCounts.get(intentKey) ?? 0) + 1);

      const moveKey = action.move?.mode ?? 'none';
      moveModeCounts.set(moveKey, (moveModeCounts.get(moveKey) ?? 0) + 1);

      if (action.cast?.slot) {
        castSlotCounts.set(action.cast.slot, (castSlotCounts.get(action.cast.slot) ?? 0) + 1);
      }
      if (action.instantCast?.slot) {
        castSlotCounts.set(
          action.instantCast.slot,
          (castSlotCounts.get(action.instantCast.slot) ?? 0) + 1,
        );
      }

      return step;
    },
  };

  const seatMeta = Object.fromEntries(
    SEAT_IDS.map((seat) => [seat, { trainingSeat: seat, version: 'anomaly-clip' }]),
  ) as Record<SeatId, { trainingSeat: SeatId; version: string }>;

  try {
    const world = new RiftWorld({
      matchId: params.matchId ?? 'anomaly-clip',
      campaignId: params.campaignId ?? 's16-anomaly-clip',
      generation: params.generation ?? 0,
      gameNumber: params.gameNumber,
      seed: params.seed,
      maxTicks: targetEndTick,
      catalog: params.catalog,
      draft: params.draft,
      playbooks: params.playbooks,
      seatMeta,
      seats: controller,
      recordReplay: false,
    });

    const selfHero = world.heroes[targetSeat];

    // Fast-forward [0, startTick)
    while (world.tick < startTick && world.step()) {
      // deterministic fast-forward
    }

    if (!capturedBegin) {
      beginPos = { x: selfHero.position.x, y: selfHero.position.y };
      beginHp = selfHero.hp;
    }

    let prevX = selfHero.position.x;
    let prevY = selfHero.position.y;
    let prevHp = selfHero.hp;
    let prevAlive = selfHero.hp > 0;
    let prevDx = 0;
    let prevDy = 0;
    let totalPathMove = 0;
    let totalHpLoss = 0;
    let turns = 0;
    let windowTicks = 0;

    while (world.tick < targetEndTick) {
      const preX = selfHero.position.x;
      const preY = selfHero.position.y;
      const preHp = selfHero.hp;
      const preAlive = preHp > 0;
      lastAction = IDLE_ACTION;

      if (!world.step()) break;
      windowTicks++;

      const curX = selfHero.position.x;
      const curY = selfHero.position.y;
      const curHp = selfHero.hp;

      if (preAlive) {
        totalHpLoss += Math.max(0, preHp - curHp);
        const vx = curX - preX;
        const vy = curY - preY;
        const stepDist = Math.hypot(vx, vy);
        // Exclude fountain respawn/teleport jumps across map from continuous walking reversal math.
        const wasTeleported = !prevAlive || lastAction.move?.mode === 'recall' || stepDist > 1500;
        if (!wasTeleported) {
          totalPathMove += stepDist;
          if (vx !== 0 || vy !== 0) {
            if (vx * prevDx + vy * prevDy < 0) turns++;
            prevDx = vx;
            prevDy = vy;
          }
        } else {
          prevDx = 0;
          prevDy = 0;
        }
      } else {
        prevDx = 0;
        prevDy = 0;
      }

      prevX = curX;
      prevY = curY;
      prevHp = curHp;
      prevAlive = curHp > 0;
    }

    const endTick = startTick + windowTicks;
    const endPos = { x: prevX, y: prevY };
    const endHp = prevHp;
    const netMove = Math.round(Math.hypot(endPos.x - beginPos.x, endPos.y - beginPos.y));
    const pathMove = Math.round(totalPathMove);
    const hpLoss = Math.round(totalHpLoss);

    return {
      startTick,
      endTick,
      ticks: windowTicks,
      gameTime: `${formatGameClock(startTick)}-${formatGameClock(endTick)}`,
      beginPos,
      endPos,
      beginHp,
      endHp,
      hpLoss,
      netMove,
      pathMove,
      turns,
      intentSwitches,
      emptyTicks,
      topIntents: sortedCounts(intentCounts, 8),
      moveModes: sortedCounts(moveModeCounts),
      castSlots: sortedCounts(castSlotCounts),
      ...(firstFault !== undefined ? { fault: firstFault } : {}),
    };
  } finally {
    void candidateRuntime?.close();
  }
}
