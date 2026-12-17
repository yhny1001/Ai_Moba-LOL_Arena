import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { compileFunction, createContext, Script } from 'node:vm';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  ITEM_CATALOG,
  PlayerObservationSchema,
  RIFT_MAP_SPEC,
  SEAT_IDS,
  WORKSPACE_FILE_LIMIT_BYTES,
  WORKSPACE_LIMIT_BYTES,
  segmentIntersectsObstacles,
} from '@arena/protocol';
import type { MatchInitContext, SeatControllerMap, SeatId, TickContext } from '@arena/protocol';
import {
  SeatRuntime,
  SeatWorkspace,
  WORKSPACE_TEMPLATES,
  createMatchSeatController,
  createSdkHelpers,
  createSmokeObservation,
  smokeTestWorkspace,
} from '../src/index.js';
import { instrument } from '../src/instrument.js';
import { realmBootstrap } from '../src/realm.js';

const source = (body: string) => ({ 'index.js': 'exports.createAgent = () => ({onTick(ctx) {' + body + '}});' });
function context(id: SeatId = 'B1'): TickContext {
  const obs = createSmokeObservation(id);
  return { ...obs, ...createSdkHelpers(obs) };
}
function init(ctx: TickContext): MatchInitContext {
  return {
    seatId: ctx.self.seatId,
    championId: ctx.self.championId,
    matchId: 'test',
    myHeroSpec: ctx.myHeroSpec,
    playbook: ctx.playbook,
  };
}
function step(body: string, ctx = context()) {
  const runtime = new SeatRuntime(source(body));
  try {
    return runtime.onTick(ctx);
  } finally {
    runtime.close();
  }
}

describe('isolated seat execution', () => {
  it('hides clock and time-zone globals in independent seat processes', () => {
    const files = source("const d = Object.getOwnPropertyDescriptor(globalThis, 'Intl');" +
      "return {intentTag:String([typeof Intl,typeof Date,typeof performance].every(t=>t==='undefined') && !d.writable && !d.configurable)}");
    const program = `import {SeatRuntime,createSmokeObservation,createSdkHelpers} from ${JSON.stringify(new URL('../src/index.ts', import.meta.url).href)};
      const seat = new SeatRuntime(${JSON.stringify(files)}), obs = createSmokeObservation();
      try { console.log(JSON.stringify(seat.onTick({...obs,...createSdkHelpers(obs)}).action)); }
      finally { await seat.close(); }`;
    for (const TZ of ['UTC', 'Asia/Shanghai']) {
      const output = execFileSync(process.execPath, ['--conditions=development', '--import', 'tsx', '--input-type=module', '-e', program],
        { env: { ...process.env, TZ }, encoding: 'utf8' });
      expect(JSON.parse(output)).toEqual({ intentTag: 'true' });
    }
  });
  it('uses the plain controller interface without holding worker or port handles', async () => {
    const resources = () =>
      process.getActiveResourcesInfo().filter((type) => type === 'MessagePort' || type === 'Worker');
    const before = resources();
    const files = source('return {intentTag:"awake"}');
    const controller = createMatchSeatController(
      Object.fromEntries(SEAT_IDS.map((s) => [s, files])) as Record<SeatId, typeof files>,
    );
    const map: SeatControllerMap = controller;
    for (const id of SEAT_IDS) expect(map.onTick(id, context(id)).action.intentTag).toBe('awake');
    expect(resources()).toEqual(before);
    await controller.close();
    await controller.close();
    expect(map.onTick('B1', context())).toMatchObject({ action: {}, faultKind: 'runtime' });
  });
  it.each(['while (true) {}', 'for (;;) {}', 'function recur() { return recur(); } recur();'])(
    'fuses %s within ten milliseconds',
    (body) => {
      const runtime = new SeatRuntime(source(body)),
        ctx = context();
      try {
        runtime.onMatchStart(init(ctx));
        const start = performance.now(),
          result = runtime.onTick(ctx),
          wall = performance.now() - start;
        expect(result.action).toEqual({});
        expect(result.faultKind).toBe('timeout');
        expect(result.timedOut).toBe(true);
        expect(result.elapsedMs).toBeGreaterThan(0);
        expect(result.elapsedMs).toBeLessThanOrEqual(10);
        expect(wall).toBeLessThanOrEqual(10);
      } finally {
        runtime.close();
      }
    },
  );
  it('isolates module state and a faulty player across all ten seats', () => {
    const healthy = {
      'index.js': 'let n=0; exports.createAgent=()=>({onMatchStart(){n=1}, onTick(){return {intentTag:String(n++)}}})',
    };
    const files = Object.fromEntries(
      SEAT_IDS.map((s) => [s, s === 'B1' ? source('for(;;) continue;') : healthy]),
    ) as Record<SeatId, typeof healthy>;
    const seats = createMatchSeatController(files);
    try {
      for (const s of SEAT_IDS) expect(seats.onMatchStart(s, init(context(s))).elapsedMs).toBeGreaterThan(0);
      for (const n of [1, 2])
        for (const s of SEAT_IDS) {
          const r = seats.onTick(s, context(s));
          if (s === 'B1') expect(r.faultKind).toBe('timeout');
          else expect(r.action).toEqual({ intentTag: String(n) });
        }
    } finally {
      seats.close();
    }
  });
  it('classifies module syntax, runtime, protocol and memory failures', () => {
    for (const [body, kind] of [
      ['return (', 'syntax'],
      ['throw new Error("broken strategy")', 'runtime'],
      ['return {move:{mode:"unknown"}}', 'runtime'],
      ['return {unexpected:true}', 'runtime'],
      ['return undefined', 'runtime'],
      ['return {intentTag:()=>42}', 'runtime'],
      ['new Array(2_000_000);return {}', 'memory'],
      ['"a".repeat(9_000_000);return {}', 'memory'],
      ['let s="a";while(s.length<10_000_000) s+=s;return {};', 'memory'],
      ['new Uint8Array(9_000_000);return {}', 'memory'],
      ['new ArrayBuffer(9_000_000);return {}', 'memory'],
      ['"x".padEnd(5_000_000);return {}', 'memory'],
      ['"x".padStart(5_000_000);return {}', 'memory'],
      ['const a=[];a.length=2_000_000;a.push(1);return {}', 'memory'],
    ]) {
      const result = step(body!);
      expect(result.faultKind, body).toBe(kind);
      expect(result.action).toEqual({});
    }
    const large = source(' '.repeat(WORKSPACE_FILE_LIMIT_BYTES));
    expect(smokeTestWorkspace(large).fault?.faultKind).toBe('memory');
  });
  it('allows longer finite loops and preserves valid module syntax under the VM watchdog', async () => {
    const r = step('let n=0;for(let i=0;i<80;i++){for(let j=0;j<100;j++){n++}}return {intentTag:String(n)}');
    expect(r.action, r.error).toEqual({ intentTag: '8000' });
    // A parenthesized class heritage ends in the same tokens as a function head.
    const rt = new SeatRuntime({
      'index.js':
        'const factory = () => Object; class Parent extends (Object) {};' +
        'class Label extends factory() { value(){return "valid"} };' +
        'exports.createAgent=()=>({onTick(c){if(c.tick===1)while(true){};return {intentTag:new Label().value()}}})',
    });
    const ctx = context();
    try {
      expect(rt.onTick(ctx).action).toEqual({ intentTag: 'valid' });
      expect(rt.onTick({ ...ctx, tick: 1 })).toMatchObject({ action: {}, timedOut: true, faultKind: 'timeout' });
      expect(rt.onTick({ ...ctx, tick: 2 }).action).toEqual({ intentTag: 'valid' });
    } finally {
      await rt.close();
    }
  });
  it('keeps synchronous action validation and detached seat rejections local to one invocation', async () => {
    const before = process.listenerCount('unhandledRejection');
    const ok = step('(async () => { await 1; throw Error("seat task"); })(); return {intentTag:"ready"}');
    const invalid = step('return (async () => { throw Error("no action"); })()');
    expect(ok.action, ok.error).toEqual({ intentTag: 'ready' });
    expect(invalid).toMatchObject({ action: {}, faultKind: 'runtime' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(process.listenerCount('unhandledRejection')).toBe(before);
  });
  it('accounts for retained backing stores across ticks without charging another seat or counting shared views twice', async () => {
    const workspace = {
      'index.js':
        'const kept=[];exports.createAgent=()=>({onTick(){const b=new ArrayBuffer(1048576);' +
        'kept.push(new Uint8Array(b),new Uint8Array(b));return {intentTag:String(kept.length)}}})',
    };
    const one = new SeatRuntime(workspace),
      two = new SeatRuntime(workspace),
      ctx = context();
    try {
      for (let n = 1; n <= 8; n++) {
        expect(one.onTick(ctx).action.intentTag).toBe(String(2 * n));
        expect(two.onTick(ctx).action.intentTag).toBe(String(2 * n));
      }
      expect(one.onTick(ctx)).toMatchObject({ action: {}, faultKind: 'memory' });
      expect(two.onTick(ctx)).toMatchObject({ action: {}, faultKind: 'memory' });
    } finally {
      await Promise.all([one.close(), two.close()]);
    }
  }, 60000);
  it('reuses the memory budget when previous ticks have released their scratch buffers', async () => {
    const runtime = new SeatRuntime(source('const scratch = new Uint8Array(1048576); return {intentTag:String(scratch.length)}'));
    const ctx = context();
    try {
      for (let tick = 0; tick < 20; tick++) {
        const result = runtime.onTick({ ...ctx, tick });
        expect(result.error ?? result.action.intentTag).toBe('1048576');
      }
    } finally { await runtime.close(); }
  }, 60000);
  it('evaluates computed updates in order and reads a property before its right operand', () => {
    const result = step(`
      const calls=[], obj={get a(){calls.push("get");return "a"},set a(v){calls.push(v)}};
      function target(){calls.push("target");return obj}
      function key(){calls.push("key");return "a"}
      function rhs(){calls.push("rhs");return "b"}
      const sum=target()[key()]+=rhs();
      return {intentTag:calls.join(",")+","+sum};
    `);
    expect(result.error ?? result.action.intentTag).toBe('target,key,get,rhs,ab,ab');
  });
  it('reflects realm-local read-only data lazily and passes only plain points to the SDK', () => {
    const ctx = context();
    let reads = 0,
      calls = 0;
    const input = {
      ...ctx,
      nav: {
        ...ctx.nav,
        findPath(from: { x: number; y: number }, to: { x: number; y: number }) {
          calls++;
          expect(Object.getPrototypeOf(from)).toBe(Object.prototype);
          expect(Object.keys(from)).toEqual(['x', 'y']);
          return Object.freeze([Object.freeze(to)]);
        },
      },
      get unused() {
        reads++;
        throw new Error('Unrequested observation field');
      },
    };
    const result = step(
      `
      const p={x:1,y:2,extra:true}, path=ctx.nav.findPath(p,p), end=path[0];
      const d=Object.getOwnPropertyDescriptor(path,'0');
      if(!Array.isArray(path) || path.constructor!==Array || end.constructor!==Object ||
         Object.getPrototypeOf(path)!==Array.prototype || Object.getPrototypeOf(end)!==Object.prototype ||
         !d || d.value!==end || d.writable || Reflect.ownKeys(path).join(',')!=='0,length' ||
         Object.getOwnPropertyDescriptor(path,'length').value!==1 || [...path][0]!==end ||
         ctx.self!==ctx.self || ctx.nav!==Object.getOwnPropertyDescriptor(ctx,'nav').value) throw Error('reflection');
      let count=0;
      for(const edit of [()=>Reflect.set(end,'x',55),()=>Object.defineProperty(end,'x',{value:1}),
        ()=>Reflect.deleteProperty(path,0),()=>Object.setPrototypeOf(end,null),()=>Object.preventExtensions(path),
        ...['push','pop','shift','unshift','splice','sort','reverse','fill','copyWithin'].map(k=>()=>path[k]())]){
        try{edit()}catch(e){if(Object.getPrototypeOf(e)===TypeError.prototype)count++}
      }
      return {intentTag:String(count)};
    `,
      input,
    );
    expect(result.action, result.error).toEqual({ intentTag: '14' });
    expect([reads, calls]).toEqual([0, 1]);
  });
  it('provides only realm-local constructors and exceptions and disables code generation', () => {
    const r = step(`
      for (const name of ['process','fetch','global','Function','eval','WebAssembly','Buffer','Worker','setTimeout','setInterval','setImmediate','queueMicrotask']) {
        if (typeof globalThis[name] !== 'undefined') throw Error(name);
      }
      const localFunction = Object.getPrototypeOf(() => {}).constructor;
      const localError = Error;
      const functions = [globalThis.constructor.constructor,ctx.nav.findPath.constructor];
      try { ctx.shop.getItem('missing'); } catch(e) {
        if (Object.getPrototypeOf(e) !== localError.prototype) throw Error('foreign SDK exception');
        functions.push(e.constructor.constructor);
      }
      if (functions.length!==3) throw Error('missing SDK exception');
      for(const ctor of functions) {
        if(ctor!==localFunction) throw Error('foreign constructor');
        let denied=false;
        try { ctor(''); } catch(e) { denied = e instanceof EvalError; }
        if(!denied) throw Error('string compilation enabled');
      }
      return {intentTag:'isolated'};
    `);
    expect(r.action, r.error).toEqual({ intentTag: 'isolated' });
  });
  it('freezes init, nested observations and helper results without mutating host data', () => {
    const ctx = context(),
      initial = init(ctx);
    const runtime = new SeatRuntime({
      'index.js': `let start=false;exports.createAgent=()=>({
      onMatchStart(i){try{i.playbook.priorityTargets[0]='B1'}catch{start=true}},
      onTick(c){let denied=0;for(const edit of [()=>{c.self.hp=9999},()=>c.sense.minions.push(1),
        ()=>{c.playbook.priorityTargets[0]='B1'},()=>{c.shop.getItem('long_sword').gold=1},
        ()=>c.nav.findPath(c.self.position,c.self.position).push(1)]){try{edit()}catch{denied++}}
        return {intentTag:String(start)+'-'+denied}}});`,
    });
    try {
      const snapshot = JSON.stringify(ctx);
      expect(runtime.onMatchStart(initial).faultKind).toBeUndefined();
      expect(runtime.onTick(ctx).action.intentTag).toBe('true-5');
      expect(JSON.stringify(ctx)).toBe(snapshot);
      expect(ITEM_CATALOG.long_sword.gold).toBe(350);
    } finally {
      runtime.close();
    }
  });
  it('preserves literal text, regular expressions, comments and nested templates during instrumentation', () => {
    const result = step(
      "const raw='while(true){}'; /* for(;;){} */ const re=/while\\(true\\)\\{\\}/; " +
        'const text=`for(;;) { ${`nested: ${raw}`} }`; let n=0; do n++; while(n<2); for (const x of [1,2]) n+=x; ' +
        'const twice = v => v*2; if(re.test(raw) && text.includes(raw))return {intentTag:String(twice(n))};return {};',
    );
    expect(result.action, result.error).toEqual({ intentTag: '10' });
  });
  it.each([
    ['n += 8 / 2\n++j', '5,4'],
    ['o.n += j\r\n--j', '4,2'],
    ['o["n"] += j /*\u2028*/ ++j', '4,4'],
    ['n += j++\u2029--j', '4,3'],
    ['n += 2 +\n++j', '7,4'],
    ['n += ++\nj', '5,4'],
    ['n += j++', '4,4'],
    ['o.n += j++\n+ 4', '8,4'],
  ])('preserves update-expression boundaries in %s', (expression, result) => {
    const useMember = expression.startsWith('o');
    const call = step('let n=1,j=3; const o={n}; ' + expression + '\nreturn {intentTag:[' + (useMember ? 'o.n' : 'n') + ',j].join()}');
    expect(call.error ?? call.action.intentTag).toBe(result);
  });
  it.each(['o.delete / 2','o.in / 2','o.return / 2','o?.return / 2','o.catch(1) / 2',
    'new Names().if(1) / 2','new Names().catch(1) / 2'])('meters the loop following %s', expression => {
    const prefix = 'const o={delete:8,in:8,return:8,catch(n){return 8*n}};' +
      'class Names {if(n){return 8*n} catch(n){return 8*n}} let n=' + expression + ';';
    const body = prefix + 'for(let i=0;i<ctx.tick;i++) n++; return {intentTag:String(n / 2)}';
    const first = step(body), later = step(body,{...context(),tick:6});
    expect(first.error ?? first.action.intentTag).toBe('2');
    expect(later.action.intentTag).toBe('5');
    expect(later.fuelUsed! - first.fuelUsed!).toBe(6);
    expect(step(prefix + 'if(false) import("./unused"); return {};').error).toContain('relative CommonJS');
  });
  it('preserves a RegExp statement after do/while and keyword-named methods including import', () => {
    const result = step('let n=0;do { n++ } while(n<2) / 2 /.test(" 2 ");' +
      'const m={if(){return 4},catch(){return 6},import(){return 8}};' +
      'return {intentTag:[m.if()/2,m.catch()/2,m.import()/2,n].join()}');
    expect(result.error ?? result.action.intentTag).toBe('2,3,4,2');
  });
  it('meters every iteration of an unbraced for-await body', async () => {
    const input = 'return async function(values){let n=0; for await (const x of values) n+=x; return n}';
    const parse = (body: string) => { try { compileFunction(body); return true; } catch { return false; } };
    const transformed = instrument(input,'guard',parse);
    let steps = 0;
    const guard = Object.assign(() => steps++, {value: (x: number) => x});
    const sum = compileFunction(transformed,['guard'])(guard);
    expect(await sum([])).toBe(0);
    const overhead = steps;
    steps = 0;
    expect(await sum([1,2,3,4])).toBe(10);
    expect(steps - overhead).toBe(4);
  });
  it('freezes the shared and concrete intrinsic prototypes in each seat', () => {
    const result = step('const types=[ArrayBuffer,Uint8Array,Float64Array,Object.getPrototypeOf(Uint8Array),' +
      'DataView,Map,Set,WeakMap,RegExp]; return {intentTag:String(types.every(C=>' +
      'Object.isFrozen(C) && Object.isFrozen(C.prototype)) && typeof SharedArrayBuffer==="undefined")}');
    expect(result.error ?? result.action.intentTag).toBe('true');
  });
  it.each([
    'new ArrayBuffer(8,{maxByteLength:129})', 'new ArrayBuffer(8,{maxByteLength:64}).resize(129)',
    'new ArrayBuffer(8).transfer(129)', 'new ArrayBuffer(8).transferToFixedLength(129)',
    '["12345678","12345678"].join(".".repeat(50))',
    'Array(9).concat([1,2,3,4,5,6,7,8])', 'const a={v:"x".repeat(33)}; let k="v"; a[k]+=a[k]',
  ])('enforces a 128-byte logical limit for %s', body => {
    const vm = createContext({}), factory = compileFunction(instrument(source(body+';return {}')['index.js'],'guard',
      candidate => { try { compileFunction(candidate); return true; } catch { return false; } }),
      ['exports','module','require','guard'],{parsingContext:vm});
    const controls = new Script(realmBootstrap).runInContext(vm)({'index.js':factory},
      { isRiftTickContext: () => false, isProxy: () => false }, 128, class { constructor(readonly bytes: number) {} });
    controls.stage('load');
    expect(JSON.parse(controls.run()).faultKind).toBeUndefined();
    controls.stage('tick',{});
    expect(JSON.parse(controls.run())).toMatchObject({action:{},faultKind:'memory'});
  });
});

describe('virtual workspace', () => {
  it('edits immutable workspace versions and validates each resulting file tree', () => {
    const first = SeatWorkspace.fromFiles(source('return {}'));
    const second = first.withFile('heroes/pick.js', 'exports.rank=1');
    expect(Object.isFrozen(second.getFiles())).toBe(true);
    expect([first.getFile('heroes/pick.js'), second.getFile('heroes/pick.js')]).toEqual([undefined, 'exports.rank=1']);
    expect(second.withoutFile('heroes/pick.js').getFiles()).toEqual(first.getFiles());
    expect(() => second.withFile('../bad.js', '')).toThrow();
    expect(() => second.withoutFile('index.js')).toThrow();
    expect(() => second.withFile('heroes/pick.js', 'x'.repeat(WORKSPACE_FILE_LIMIT_BYTES + 1))).toThrow(/quota/);
  });
  it('validates paths and UTF-8 capacities before exposing files', () => {
    for (const p of ['../a.js', '/a.js', 'nested/../a.js', './a.js', 'a//b.js', 'a\\b.js', 'C:/a.js', 'x\0.js'])
      expect(() => SeatWorkspace.fromFiles({ ...source('return {}'), [p]: '' })).toThrow();
    expect(() => SeatWorkspace.fromFiles({ 'index.js': '界'.repeat(22000) })).toThrow(/quota/);
    const block = 'a'.repeat(WORKSPACE_FILE_LIMIT_BYTES);
    const full = Object.fromEntries(Array.from({ length: WORKSPACE_LIMIT_BYTES / WORKSPACE_FILE_LIMIT_BYTES },
      (_, i) => [i ? i + '.js' : 'index.js', block]));
    expect(Object.values(full).reduce((sum, src) => sum + Buffer.byteLength(src), 0)).toBe(524_288);
    expect(() => SeatWorkspace.fromFiles(full)).not.toThrow();
    expect(() => SeatWorkspace.fromFiles({ ...full, 'extra.js': 'x' })).toThrow(/quota/);
  });
  it('synchronizes snapshots, removes old files, rejects symlinks and resolves cyclic CommonJS modules', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'arena-workspace-')),
      dir = join(temp, 'seat');
    try {
      const files = {
        'index.js':
          "exports.label='cached';const m=require('./heroes');exports.createAgent=()=>({onTick(){return {intentTag:m()}}})",
        'heroes/index.js': "const a=require('./a');module.exports=()=>a.value+require('./b').value",
        'heroes/a.js': "exports.value='A';require('./b')",
        'heroes/b.js': "exports.value=require('./a').value+'B'",
      };
      const workspace = SeatWorkspace.fromFiles(files);
      await workspace.saveToDisk(dir);
      await mkdir(join(dir, 'obsolete'));
      await writeFile(join(dir, 'obsolete', 'old.js'), '');
      await workspace.saveToDisk(dir);
      expect(await readdir(dir)).toEqual(['heroes', 'index.js']);
      const disk = await SeatWorkspace.loadFromDisk(dir);
      expect(disk.files).toEqual(files);
      expect(await readFile(join(dir, 'heroes', 'b.js'), 'utf8')).toEqual(files['heroes/b.js']);
      const runtime = new SeatRuntime(disk);
      try {
        expect(runtime.onTick(context()).action.intentTag).toBe('AAB');
      } finally {
        runtime.close();
      }
      await symlink(temp, join(dir, 'link'));
      await expect(SeatWorkspace.fromDisk(dir)).rejects.toThrow(/link/);
      await expect(workspace.saveToDisk(dir)).rejects.toThrow(/link/);
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
    for (const name of ['fs', 'node:fs', './../escape', '/tmp/other.js'])
      expect(step('require(' + JSON.stringify(name) + ');return {}').faultKind).toBe('runtime');
  });
});
describe('SDK and example seats', () => {
  it('runs all ten pro seats for 1,000 consecutive ticks under individual watchdogs', async () => {
    const roster = Object.fromEntries(SEAT_IDS.map((id) => [id, WORKSPACE_TEMPLATES.pro_tactician])) as Record<
      SeatId,
      typeof WORKSPACE_TEMPLATES.pro_tactician
    >;
    const players = SEAT_IDS.map((id) => ({ id, ctx: context(id) }));
    const start = performance.now();
    const seats = createMatchSeatController(roster);
    const initMs = performance.now() - start;
    try {
      // Compare with the same 10,000 watchdog dispatches on this machine under
      // the current test load. An empty VM already incurs the native timeout cost.
      const empty = new Script('0');
      const vms = SEAT_IDS.map(() =>
        createContext(Object.create(null), {
          codeGeneration: { strings: false, wasm: false },
          microtaskMode: 'afterEvaluate',
        }),
      );
      const options = { timeout: 125, displayErrors: false };
      const controlStart = performance.now();
      let controlTimeouts = 0;
      for (let tick = 0; tick < 1000; tick++) {
        for (const vm of vms) {
          try {
            empty.runInContext(vm, options);
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw e;
            controlTimeouts++;
          }
        }
      }
      const controlMs = performance.now() - controlStart;
      for (const { id, ctx } of players) expect(seats.onMatchStart(id, init(ctx)).faultKind).toBeUndefined();
      function play(tick: number) {
        for (const { id, ctx } of players) {
          const r = seats.onTick(id,{ ...ctx, tick, gameTimeSec: tick/20 });
          if (r.faultKind || r.action.shopOp?.op !== 'buy' || r.action.move?.mode !== 'stop')
            throw new Error('Unexpected pro action at ' + id + '/' + tick + ': ' + JSON.stringify(r));
        }
      }
      for (let tick = 0; tick < 20; tick++) play(tick);
      const begin = performance.now();
      for (let tick = 20; tick < 1020; tick++) play(tick);
      const elapsed = performance.now() - begin;
      console.info('Ten pro seats: init %d ms, 10,000 healthy calls %d ms, empty VM %d ms',initMs,elapsed,controlMs);
      expect(controlTimeouts).toBe(0);
      expect(elapsed).toBeLessThan(Math.max(250, 2.5 * controlMs));
    } finally {
      await seats.close();
    }
  }, 30000);
  it('plans around map obstacles, leads moving targets, and consumes duplicate recipe ingredients', () => {
    const obs = createSmokeObservation(),
      ctx = context(),
      rock = RIFT_MAP_SPEC.obstacles[0]!;
    expect(PlayerObservationSchema.safeParse(obs).success).toBe(true);
    expect(ctx.nav.isWalkable(rock.polygon[0]!)).toBe(false);
    expect(ctx.nav.isBrush(RIFT_MAP_SPEC.brushes[0]!.polygon[0]!)).toBe(true);
    const from = { x: 2900, y: 8050 },
      to = { x: 4300, y: 8050 },
      path = ctx.nav.findPath(from, to);
    expect(path.at(-1)).toEqual(to);
    expect(path.length).toBeGreaterThan(1);
    for (const [i, p] of path.entries()) expect(segmentIntersectsObstacles(path[i - 1] ?? from, p)).toBe(false);
    expect(ctx.math.predictIntercept({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 10, y: 0 }, 20)).toEqual({ x: 200, y: 0 });
    expect(ctx.math.predictIntercept({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 20, y: 0 }, 10)).toBeNull();
    const helpers = createSdkHelpers({
      ...obs,
      self: {
        ...obs.self,
        gold: 0,
        inventory: [{ itemId: 'long_sword', cooldownTicks: 0 }, null, null, null, null, null],
      },
    });
    expect(helpers.shop.goldNeeded('pickaxe')).toBe(525);
    expect(helpers.shop.buildPath('pickaxe')).toEqual(['long_sword', 'pickaxe']);
  });
  it('smokes all three multi-file templates and distinguishes their lane decisions', () => {
    for (const files of Object.values(WORKSPACE_TEMPLATES))
      expect(smokeTestWorkspace(files)).toMatchObject({ ok: true, ticks: 100 });
    const initial = createSmokeObservation(),
      p = initial.self.position;
    const enemy = {
      ...initial.self,
      id: 'R1',
      seatId: 'R1' as const,
      position: { x: p.x + 250, y: p.y },
      observedCasts: [],
    };
    const obs = {
      ...initial,
      sense: {
        ...initial.sense,
        visibleEnemies: [enemy],
        minions: [
          {
            id: 'wave',
            position: { x: p.x + 80, y: p.y },
            hp: 72,
            maxHp: 300,
            side: 'red' as const,
            lane: 'top' as const,
            kind: 'ranged' as const,
            velocity: { x: 0, y: 0 },
            targetId: null,
            incomingMinionDamagePerTick: 5,
            incomingTowerDamagePerTick: 4,
          },
        ],
      },
    };
    const actions = Object.values(WORKSPACE_TEMPLATES).map((files) => {
      const runtime = new SeatRuntime(files);
      try {
        return runtime.onTick({ ...obs, ...createSdkHelpers(obs) }).action;
      } finally {
        runtime.close();
      }
    });
    expect(actions[0]?.shopOp).toEqual({ op: 'buy', itemId: 'long_sword' });
    expect(actions[1]?.commsOp).toMatchObject({ kind: 'PROPOSE', intent: 'DIVE_TOWER' });
    expect(actions[2]).toMatchObject({ shopOp: { op: 'buy' }, move: { mode: 'stop' } });
  });
});

it('recovers the next tick after a guard trips and honors ASI in expression-bodied functions', () => {
  const runtime = new SeatRuntime({
    'index.js': [
      'const read = x => x + 1',
      'module.exports.createAgent = () => ({ onTick(ctx){',
      '  if(ctx.tick === 0) { while (true) {} }',
      '  if(ctx.tick) {} /while(true){}/.test("literal");',
      '  return { intentTag: String(read(ctx.tick)) };',
      '} });',
    ].join('\n'),
  });
  try {
    const ctx = context();
    expect(runtime.onTick(ctx).faultKind).toBe('timeout');
    expect(runtime.onTick({ ...ctx, tick: 1, gameTimeSec: 0.05 }).action.intentTag).toBe('2');
  } finally {
    runtime.close();
  }
});
it('uses stasis at lethal blast timing and assesses ally requests against health', () => {
  const obs = createSmokeObservation(),
    p = obs.self.position;
  const enemy = { ...obs.self, id: 'R1', seatId: 'R1' as const, position: { x: p.x + 300, y: p.y }, observedCasts: [] };
  const rich = {
    ...obs,
    self: {
      ...obs.self,
      hp: 120,
      inventory: [{ itemId: 'locket' as const, cooldownTicks: 0 }, { itemId: 'zhonya_hourglass' as const, cooldownTicks: 0 }, null, null, null, null],
    },
    sense: {
      ...obs.sense,
      visibleEnemies: [enemy],
      activeSkillshots: [
        {
          id: 'blast',
          sourceId: 'R1',
          side: 'red' as const,
          primitiveId: 'P04' as const,
          position: p,
          geometry: { shape: 'circle' as const, center: p, radius: 200 },
          velocity: { x: 0, y: 0 },
          ticksToImpact: 1,
          ticksToExpire: 2,
        },
      ],
    },
  };
  const runtime = new SeatRuntime(WORKSPACE_TEMPLATES.pro_tactician);
  try {
    const a = runtime.onTick({ ...rich, ...createSdkHelpers(rich) }).action;
    expect(a.cast).toEqual({ slot: 'ITEM_ACTIVE', targetUnitId: 'zhonya_hourglass' });
    expect(a.move?.mode).toBe('step_dir');
    expect(a.commsOp?.kind).toBe('SOS');
    const next = {
      ...rich,
      tick: 1,
      gameTimeSec: 0.05,
      comms: {
        ...rich.comms,
        activeContract: {
          status: 'PENDING' as const,
          initiator: 'B2' as const,
          proposalId: 'proposal',
          openedTick: 0,
          request: { kind: 'SOS' as const, threatId: 'R1', invitedSeats: ['B1' as const] },
          responses: [],
        },
      },
    };
    expect(runtime.onTick({ ...next, ...createSdkHelpers(next) }).action.commsOp).toEqual({
      kind: 'REJECT',
      proposalId: 'proposal',
      reason: 'LOW_HP_MP',
    });
  } finally {
    runtime.close();
  }
});

it('meters the same finite loop by fuel and tolerates a delayed host SDK response', () => {
  const ctx = context();
  for (const [watchdogMs, hostDelay] of [[65, 18], [undefined, 180]] as const) {
    const nav = { ...ctx.nav, isWalkable() {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, hostDelay);
      return true;
    }};
    const seat = new SeatRuntime(source(`ctx.nav.isWalkable(ctx.self.position);
      let n=0; for(let i=0;i<(ctx.tick ? 40000 : 1200);i++) n++;
      return {intentTag:String(n)}`),watchdogMs ? {watchdogMs} : {});
    try {
      const healthy = seat.onTick({...ctx,tick:0,nav});
      expect(healthy.action, healthy.error).toEqual({intentTag:'1200'}); expect(healthy.elapsedMs).toBeGreaterThanOrEqual(hostDelay - 1);
      const exhausted = seat.onTick({...ctx,tick:1,nav});
      expect(exhausted).toMatchObject({action:{},faultKind:'timeout'});
      expect(exhausted.error).toContain('timeout budget exceeded');
    } finally { void seat.close(); }
  }
});

it('interrupts a long synchronous SDK call and reuses the same seat on the next tick', () => {
  const seat = new SeatRuntime(source("ctx.nav.isWalkable(ctx.self.position); return {intentTag:'ok'}"), {watchdogMs:30});
  const ctx = context(), nav = { ...ctx.nav, isWalkable() {
    const until = performance.now() + 350;
    while (performance.now() < until) { /* simulate a blocked native call */ }
    return true;
  }};
  try {
    expect(seat.onTick({...ctx,nav})).toMatchObject({action:{},faultKind:'timeout',timedOut:true});
    expect(seat.onTick(ctx).action).toEqual({intentTag:'ok'});
  } finally { void seat.close(); }
});
