import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { types } from 'node:util';
import { promiseHooks } from 'node:v8';
import { compileFunction, createContext, Script } from 'node:vm';
import type { Context } from 'node:vm';
import { SEAT_IDS, SEAT_MEMORY_LIMIT_BYTES, TickActionSchema } from '@arena/protocol';
import type { ItemId, ItemTier, LolChampionSpec, TacticsHelper, MatchInitContext, SeatControllerMap, SeatId, SkillSlot, TickContext } from '@arena/protocol';
import { isRiftTickContext, type SynchronousSeatController } from '@arena/rift-sim';
import { seatWatchdog } from './watchdog.js';
import { validateTickAction } from './action.js';
import { BUILTIN_SDK_MODULES, BUILTIN_SDK_RELATIVE_FALLBACKS } from './builtin-sdk-modules.js';
import { instrument } from './instrument.js';
import { realmBootstrap } from './realm.js';
import { canExecuteInView, createTacticsHelper } from './sdk.js';
import { SeatWorkspace, WorkspaceQuotaError } from './workspace.js';
import type { WorkspaceFiles } from './workspace.js';

export type SeatStep = ReturnType<SeatControllerMap['onTick']>;
export type WorkspacesBySeat = Readonly<Record<SeatId, SeatWorkspace | WorkspaceFiles>>;
export interface SeatOptions {
  /** Emergency watchdog for native operations outside the instrumented JS budget. */
  watchdogMs?: number;
  /** Host-side observer of actual recipe and price queries made by the seat. */
  onShopQuery?: (method: 'goldNeeded' | 'buildPath', item: ItemId, price?: number) => void;
  cpuBudgetMs?: number;
}

type Operation = 'load' | 'start' | 'tick';
type Input = MatchInitContext | TickContext;
type Fault = NonNullable<SeatStep['faultKind']>;
interface RealmControls {
  readonly promisePrototype: object;
  observePromise(promise: Promise<unknown>): void;
  budgetFault(): Fault | undefined;
  reservedBytes(): number;
  reconcile(bytes: number): void;
  stage(op: Operation, input?: Input): void;
  run(): string;
}
const bootstrap = new Script(realmBootstrap, { filename: 'seat-realm' });
const newTable = new Script('Object.create(null)');
const importPolicy = new Script("((SeatError) => () => { throw new SeatError('Only relative CommonJS imports are supported'); })(Error)");
// Never inspect a contestant-thrown object on the host after the watchdog stops.
const dispatch = new Script(
  `try { __arenaRun() } catch { '{"action":{},"faultKind":"runtime","error":"Seat exception"}' }`,
  { filename: 'seat-dispatch' },
);
// All seats and SDK calls are synchronous. Reuse V8's native hook across a
// synchronous match loop, restore the previous observer on return, and detach
// at the host microtask checkpoint even for controllers whose close is never called.
type PromiseObserver = (promise: Promise<unknown>) => void;
let activeObserver: PromiseObserver | undefined;
let watchingPromises = false;
function observeSeatPromises(observer: PromiseObserver) {
  if (!watchingPromises) {
    const detach = promiseHooks.onInit((p) => activeObserver?.(p));
    watchingPromises = true;
    queueMicrotask(() => {
      detach();
      watchingPromises = false;
    });
  }
  const previous = activeObserver;
  activeObserver = observer;
  return previous;
}
function failed(kind: Fault, error: string, elapsedMs = 0): SeatStep {
  return { action: {}, faultKind: kind, error, elapsedMs, ...(kind === 'timeout' && { timedOut: true }) };
}

// Bytecode may be shared. Factories and their import callbacks belong to one seat.
class ModuleCompiler {
  private readonly guard = '__seat_' + randomBytes(12).toString('hex');
  private readonly modules = new Map<string, { body: string; cachedData?: Buffer }>();

  factory(context: Context, path: string, source: string, importModuleDynamically: () => never) {
    const key = path + '\0' + source;
    const params = ['exports', 'module', 'require', this.guard];
    const options = { parsingContext: context, filename: path, importModuleDynamically };
    const cached = this.modules.get(key);
    if (cached) return compileFunction(cached.body, params, { ...options, cachedData: cached.cachedData });
    let prefix = '"use strict";\n';
    const parses = (candidate: string) => {
      try { compileFunction(prefix + candidate, params, options); return true; }
      catch { return false; }
    };
    if (!parses(source)) {
      prefix = '';
      try { compileFunction(source, params, options); }
      catch (e) { throw new SyntaxError(path + ': ' + String(e), { cause:e }); }
    }
    const body = prefix + instrument(source, this.guard, parses);
    const factory = compileFunction(body, params, { ...options, produceCachedData: true });
    if (this.modules.size >= 256) this.modules.delete(this.modules.keys().next().value!);
    this.modules.set(key, { body, cachedData: factory.cachedData });
    return factory;
  }
}

const moduleCompiler = new ModuleCompiler();

// Only validated strings and numbers arrive here. Points are constructed in the
// host realm so an SDK implementation never invokes a contestant getter or proxy.
function sdkBridge(active: () => TickContext, tactics: () => TacticsHelper, onShopQuery?: SeatOptions['onShopQuery']) {
    const sdk = {
    heroSpec: (id: string) => tactics().heroSpec(id),
    ccLockTicks: (id: string) => tactics().ccLockTicks(id),
    stasisTicks: (id: string) => tactics().stasisTicks(id),
    alliedMarksOn: (id: string) => tactics().alliedMarksOn(id),
    isRiftTickContext,
    isProxy: types.isProxy,
    findPath: (x: number, y: number, u: number, v: number) => active().nav.findPath({ x, y }, { x: u, y: v }),
    isWalkable: (x: number, y: number) => active().nav.isWalkable({ x, y }),
    isBrush: (x: number, y: number) => active().nav.isBrush({ x, y }),
    predictIntercept: (x: number, y: number, u: number, v: number, dx: number, dy: number, speed: number) =>
      active().math.predictIntercept({ x, y }, { x: u, y: v }, { x: dx, y: dy }, speed),
    isBlockedByMinion: (x: number, y: number, u: number, v: number, width: number) =>
      active().math.isBlockedByMinion({ x, y }, { x: u, y: v }, width),
    estimateDamage: (slot: SkillSlot | 'AA', target: string) => active().math.estimateDamage(slot, target),
    canExecute: (slot: SkillSlot, target: string) => {
      const ctx = active();
      return canExecuteInView(ctx, ctx.math, slot, target);
    },
    getItem: (id: ItemId) => active().shop.getItem(id),
    goldNeeded: (id: ItemId) => active().shop.goldNeeded(id),
    buildPath: (id: ItemId) => active().shop.buildPath(id),
    listItems: (tier?: ItemTier) => active().shop.listItems?.(tier) ?? [],
    exclusiveGroups: (id: ItemId) => active().shop.exclusiveGroups?.(id) ?? [],
    canBuy: (id: ItemId, gold?: number, sellSlot?: number) => active().shop.canBuy?.(id, gold, sellSlot) ?? false,
  };
  if (onShopQuery) {
    const {goldNeeded,buildPath}=sdk;
    sdk.goldNeeded=id=>{
      const price=goldNeeded(id);
      onShopQuery('goldNeeded',id,price);
      return price;
    };
    sdk.buildPath=id=>{
      const path=buildPath(id);
      onShopQuery('buildPath',id);
      return path;
    };
  }
  return sdk;
}

export class SeatRuntime {
  private context?: Context;
  private controls?: RealmControls;
  private active?: TickContext;
  private catalog: readonly LolChampionSpec[] = [];
  private tactics?: TacticsHelper;
  private failure?: SeatStep;
  private watchdog?: ReturnType<typeof seatWatchdog>;
  private observingPromise = false;
  private readonly onPromise = (promise: Promise<unknown>) => {
    const realm = this.controls;
    if (!realm || this.observingPromise || Object.getPrototypeOf(promise) !== realm.promisePrototype) return;
    this.observingPromise = true;
    try {
      realm.observePromise(promise);
    } finally {
      this.observingPromise = false;
    }
  };

  constructor(workspace: SeatWorkspace | WorkspaceFiles, options: SeatOptions = {}) {
    const timeout = options.watchdogMs ?? options.cpuBudgetMs ?? 1000;
    if (!Number.isInteger(timeout) || timeout < 1) throw new RangeError('Invalid seat CPU budget');

    try {
      const { files } = workspace instanceof SeatWorkspace ? workspace : SeatWorkspace.fromFiles(workspace);
      const context = createContext(Object.create(null), {
        codeGeneration: { strings: false, wasm: false },
        microtaskMode: 'afterEvaluate',
      });
      const factories = newTable.runInContext(context) as Record<string, ReturnType<typeof compileFunction>>;
      const builtinFactories = newTable.runInContext(context) as Record<string, ReturnType<typeof compileFunction>>;
      const relativeFallbacks = newTable.runInContext(context) as Record<string, string>;
      const denyImport = importPolicy.runInContext(context) as () => never;
      for (const [path, source] of Object.entries(files)) {
        if (!path.endsWith('.js')) continue;
        factories[path] = moduleCompiler.factory(context, path, source, denyImport);
      }
      for (const [spec, source] of Object.entries(BUILTIN_SDK_MODULES)) {
        builtinFactories[spec] = moduleCompiler.factory(context, spec, source, denyImport);
      }
      for (const [relPath, spec] of Object.entries(BUILTIN_SDK_RELATIVE_FALLBACKS)) {
        relativeFallbacks[relPath] = spec;
      }
      const makeRealm = bootstrap.runInContext(context);
      this.watchdog = seatWatchdog(context, dispatch, timeout);
      this.controls = makeRealm(
        factories,
        sdkBridge(() => {
          if (!this.active) throw new Error('SDK called outside a tick');
          return this.active;
        }, () => {
          if (!this.active) throw new Error('SDK called outside a tick');
          if (!this.tactics) {
            const supplied = this.catalog.length ? undefined : this.active.tactics;
            this.tactics = supplied ?? createTacticsHelper(this.active, this.catalog);
          }
          return this.tactics;
        }, options.onShopQuery),
        SEAT_MEMORY_LIMIT_BYTES,
        this.watchdog.Reservation,
        builtinFactories,
        relativeFallbacks,
      ) as RealmControls;
      Object.defineProperty(context, '__arenaRun', { value: this.controls.run });
      this.context = context;
      const ready = this.invoke('load');
      if (ready.faultKind) this.failure = ready;
    } catch (e) {
      this.failure = failed(
        e instanceof WorkspaceQuotaError ? 'memory' : e instanceof SyntaxError ? 'syntax' : 'runtime',
        String(e),
      );
    }
    if (this.failure) void this.close();
  }

  private invoke(op: Operation, input?: Input): SeatStep {
    const start = performance.now();
    if (this.failure) return { ...this.failure, action: {}, elapsedMs: performance.now() - start };
    if (!this.context || !this.controls) return failed('runtime', 'Seat is closed', performance.now() - start);
    const previousObserver = observeSeatPromises(this.onPromise);
    try {
      this.active = op === 'tick' ? (input as TickContext) : undefined;
      this.controls.stage(op, input);
      const encoded: string = this.watchdog!.run();
      if (this.controls.reservedBytes() > SEAT_MEMORY_LIMIT_BYTES)
        this.controls.reconcile(this.watchdog!.retainedBytes());
      const packet = JSON.parse(encoded) as { action: unknown; fuelUsed?: number; faultKind?: Fault; error?: string };
      // afterEvaluate drains realm microtasks before returning to this frame.
      const exhausted = this.controls.budgetFault();
      if (exhausted && exhausted !== packet.faultKind)
        return { ...failed(exhausted, 'Seat ' + exhausted + ' budget exceeded', performance.now()-start), fuelUsed: packet.fuelUsed };
      if (packet.faultKind) return { ...failed(packet.faultKind, packet.error ?? 'Seat failed', performance.now()-start), fuelUsed: packet.fuelUsed };
      const action = validateTickAction(packet.action, this.active?.self.seatId);
      if (action) return { action, fuelUsed: packet.fuelUsed, elapsedMs: performance.now() - start };
      const parsed = TickActionSchema.safeParse(packet.action);
      const issue = parsed.success ? undefined : parsed.error.issues[0];
      const detail = issue
        ? `${issue.path.join('.') || 'root'}: ${issue.message}`
        : 'schema mismatch';
      let rawSample = '';
      try {
        rawSample = ' ' + JSON.stringify(packet.action).slice(0, 140);
      } catch {
        rawSample = '';
      }
      return failed('runtime', `Invalid tick action (${detail})${rawSample}`, performance.now() - start);
    } catch (e) {
      const timed =
        types.isNativeError(e) && Object.getOwnPropertyDescriptor(e, 'code')?.value === 'ERR_INSPECTOR_COMMAND' &&
        Object.getOwnPropertyDescriptor(e, 'message')?.value === 'Inspector error -32000: Execution was terminated';
      return failed(
        timed ? 'timeout' : 'runtime',
        timed ? 'Seat emergency watchdog expired' : 'Seat dispatch failed',
        performance.now() - start,
      );
    } finally {
      activeObserver = previousObserver;
      this.observingPromise = false;
      this.tactics = undefined;
      this.active = undefined;
    }
  }

  onMatchStart(init: MatchInitContext, publicCatalog: readonly LolChampionSpec[] = []): SeatStep {
    this.catalog = publicCatalog;
    return this.invoke('start', init);
  }
  onTick(ctx: TickContext): SeatStep {
    return this.invoke('tick', ctx);
  }
  close(): Promise<void> {
    this.watchdog?.close();
    this.watchdog = undefined;
    this.context = undefined;
    this.controls = undefined;
    return Promise.resolve();
  }
}

export function createMatchSeatController(workspacesBySeat: WorkspacesBySeat, options?: SeatOptions) {
  const seats = new Map(SEAT_IDS.map((seat) => [seat, new SeatRuntime(workspacesBySeat[seat], options)]));
  return {
    contextLifetime: 'callback',
    onMatchStart: (seat: SeatId, init: MatchInitContext, publicCatalog?: readonly LolChampionSpec[]) => seats.get(seat)!.onMatchStart(init, publicCatalog),
    onTick: (seat: SeatId, ctx: TickContext) => seats.get(seat)!.onTick(ctx),
    close: async () => {
      await Promise.all([...seats.values()].map((runtime) => runtime.close()));
    },
  } satisfies SynchronousSeatController & { close(): Promise<void> };
}
