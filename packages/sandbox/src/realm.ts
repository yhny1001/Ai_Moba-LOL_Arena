import { observationRecords } from './projection.js';
import { SEAT_FUEL_STEPS } from '@arena/protocol';

// Evaluated once in each seat. Only the trusted installer receives the SDK bridges.
// Player modules, proxy targets, getters, errors and method wrappers belong to this realm.
export const realmBootstrap = String.raw`
(function install(factories, nativeSdk, limit, Reservation, builtinFactories, relativeFallbacks) {
  'use strict';
  const { Object, Reflect, JSON, String, Number, Error, TypeError, RangeError, Proxy, Math, Symbol, DataView } = globalThis;
  const { create, freeze, hasOwn: own, keys, getOwnPropertyDescriptor: descriptor } = Object;
  const isArray = Array.isArray, finite = Number.isFinite, stringify = JSON.stringify;
  const weakGet = Function.prototype.call.bind(WeakMap.prototype.get);
  const weakSet = Function.prototype.call.bind(WeakMap.prototype.set);
  const allocations = new WeakMap();
  const typedPrototype = Object.getPrototypeOf(Uint8Array.prototype);
  const backingBuffer = descriptor(typedPrototype, 'buffer').get;
  const typedLength = descriptor(typedPrototype, 'length').get;
  const isView = ArrayBuffer.isView;
  const bufferProto = ArrayBuffer.prototype;
  const bufferLength = descriptor(bufferProto, 'byteLength').get;
  const bufferCapacity = descriptor(bufferProto, 'maxByteLength')?.get || bufferLength;
  const resizable = descriptor(bufferProto, 'resizable')?.get;
  const intrinsics = [Object, String, Number, Boolean, Symbol, BigInt, Error, RangeError, TypeError, JSON, Math,
    Reflect, Map, Set, WeakMap, WeakSet, RegExp, DataView, SharedArrayBuffer, Object.getPrototypeOf(Uint8Array)];
  let reserved = 0, allocated = 0, overLimit = false;
  const IdentityMap = WeakMap, views = new IdentityMap();
  let currentGraph = new IdentityMap();
  const functionPrototype = Function.prototype;
  const promisePrototype = Promise.prototype, then = promisePrototype.then;
  const ignore = () => undefined;
  // Async function syntax still creates intrinsic promises with the global hidden.
  // No constructor/species hook may run when observing a freshly created promise.
  Object.defineProperty(promisePrototype, 'constructor', { value: undefined, configurable: false, writable: false });
  freeze(promisePrototype);
  for (const name of ['process', 'fetch', 'console', 'Buffer', 'Worker', 'WebAssembly', 'SharedArrayBuffer',
    'Atomics', 'setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask', 'eval', 'Function',
    'WeakRef', 'FinalizationRegistry', 'Date', 'Intl', 'performance', 'Promise']) {
    Object.defineProperty(globalThis, name, { value: undefined, writable: false, configurable: false });
  }
  Object.defineProperty(Error, 'prepareStackTrace', { value: undefined, writable: false, configurable: false });
  Object.defineProperty(Math, 'random', { value() { throw new Error('Use deterministic seat state'); } });
  const modules = create(null), empty = freeze({});
  let steps, fault, agent, operation, stagedInput;
  function fail(kind) { fault = kind; throw new RangeError(kind + ' budget exceeded'); }
  function size(bytes) { if (bytes > limit) fail('memory'); }
  function spend(bytes) { size(allocated + bytes); allocated += bytes; }
  // Bound allocation in the current callback immediately. Large stores also carry
  // private reservations, shared by aliases. Their sum is an upper bound until
  // the host counts reachable reservations at the next callback boundary.
  function capacity(bytes, previous = 0) {
    size(bytes);
    size(allocated + Math.max(0,bytes-previous));
    if (overLimit && bytes > previous) fail('memory');
  }
  function bytesOf(value) {
    const entry = weakGet(allocations,value);
    return typeof entry === 'object' ? entry.bytes : entry || 0;
  }
  function account(value, bytes) {
    const previous = bytesOf(value);
    if (bytes === previous) return;
    capacity(bytes,previous);
    const array = isArray(value), minimum = array ? 4096 : 1;
    reserved += (bytes >= minimum ? bytes : 0) - (previous >= minimum ? previous : 0);
    if (reserved <= limit) overLimit = false;
    allocated += Math.max(0,bytes-previous);
    const entry = weakGet(allocations,value);
    if (bytes >= minimum && typeof entry === 'object') entry.bytes = bytes;
    else weakSet(allocations,value,bytes >= minimum ?
      new Reservation(bytes, array && !nativeSdk.isProxy(value) ? value : undefined) : bytes);
  }
  function guard() {
    if (++steps > ${SEAT_FUEL_STEPS}) fail('timeout');
  }
  Object.defineProperty(guard, 'exhaust', { value() { steps = ${SEAT_FUEL_STEPS}; fail('timeout'); } });
  Object.defineProperty(guard, 'value', { value(value) {
    if (typeof value === 'string') spend(value.length * 2);
    else if (isArray(value)) size(value.length * 8);
    return value;
  } });
  Object.defineProperty(guard, 'add', { value(receiver,key,write) {
    const previous = receiver[key];
    return right => write(receiver,key,guard.value(previous + right));
  } });
  for (const [name, bytes] of Object.entries({ Array: 8, ArrayBuffer: 1, Int8Array: 1, Uint8Array: 1,
    Uint8ClampedArray: 1, Int16Array: 2, Uint16Array: 2, Int32Array: 4, Uint32Array: 4,
    Float16Array: 2, Float32Array: 4, Float64Array: 8, BigInt64Array: 8, BigUint64Array: 8 })) {
    const original = globalThis[name];
    if (!original) continue;
    const check = args => {
      const first = args[0];
      if (name === 'ArrayBuffer') {
        const length = +(first ?? 0);
        args[0] = length;
        capacity(length);
        const maximum = args[1]?.maxByteLength;
        if (maximum !== undefined) {
          const maxByteLength = +maximum;
          capacity(maxByteLength);
          args[1] = {maxByteLength};
        } else args[1] = undefined;
      } else if (name === 'Array') {
        if (typeof first === 'number' && args.length === 1) capacity(first * bytes);
      } else if (first === null || typeof first !== 'object' && typeof first !== 'function') {
        const count = +(first ?? 0);
        capacity(count * bytes);
        args[0] = count;
      } else {
        // Buffer views share an existing reservation. Typed-array copies allocate
        // a new store. Check other iterable/array-like inputs before native allocation.
        try { Reflect.apply(bufferLength,first,[]); return; } catch { /* not a buffer */ }
        if (isView(first) && !(first instanceof DataView)) {
          capacity(Reflect.apply(typedLength,first,[]) * bytes);
          return;
        }
        const iterator = first[Symbol.iterator];
        if (iterator != null) {
          const values = [];
          for (const value of { [Symbol.iterator]: () => Reflect.apply(iterator,first,[]) }) {
            size((values.length+1)*8);
            capacity((values.length+1)*bytes);
            values[values.length] = value;
          }
          args[0] = values;
        } else {
          const length = lengthOf(first.length);
          capacity(length*bytes);
          args[0] = new Proxy(create(null),{get(_,k) {
            return k === Symbol.iterator ? undefined : k === 'length' ? length : first[k];
          }});
        }
      }
    };
    const charge = value => {
      if (name === 'Array') account(value, value.length * 8);
      else {
        const buffer = name === 'ArrayBuffer' ? value : Reflect.apply(backingBuffer, value, []);
        account(buffer, Reflect.apply(bufferCapacity, buffer, []));
      }
      return value;
    };
    const wrapped = new Proxy(original, {
      construct(target, args, newTarget) { check(args); return charge(Reflect.construct(target, args, newTarget)); },
      apply(target, receiver, args) { check(args); return charge(Reflect.apply(target, receiver, args)); }
    });
    Object.defineProperty(original.prototype, 'constructor', { value: wrapped, writable: false, configurable: false });
    Object.defineProperty(globalThis,name,{value:wrapped,writable:false,configurable:false});
    intrinsics.push(wrapped);
  }
  for (const name of ['resize','transfer','transferToFixedLength']) {
    const original = bufferProto[name];
    if (!original) continue;
    bufferProto[name] = function(length) {
      const bytes = name !== 'resize' && length === undefined ? Reflect.apply(bufferLength,this,[]) : +(length ?? 0);
      size(bytes);
      if (name === 'resize') return Reflect.apply(original,this,[bytes]);
      const previous = bytesOf(this);
      const next = name === 'transfer' && resizable && Reflect.apply(resizable,this,[]) ?
        Reflect.apply(bufferCapacity,this,[]) : bytes;
      capacity(next,previous);
      const result = Reflect.apply(original,this,[bytes]);
      weakSet(allocations,result,weakGet(allocations,this));
      weakSet(allocations,this,0);
      account(result,next);
      return result;
    };
  }
  const RealmArray = globalThis.Array;
  const repeat = String.prototype.repeat;
  String.prototype.repeat = function(count) {
    const s = String(this), n = +count; size(s.length * n * 2);
    const result = repeat.call(s,n); spend(result.length*2); return result;
  };
  for (const key of ['padStart', 'padEnd']) {
    const original = String.prototype[key];
    String.prototype[key] = function(length, fill) {
      const n = +length; size(n * 2);
      const result = original.call(this,n,fill); spend(result.length*2); return result;
    };
  }
  const push = RealmArray.prototype.push;
  RealmArray.prototype.push = function(...values) {
    const bytes = (this.length + values.length) * 8;
    size(bytes);
    if (bytes >= 4096 && isArray(this)) capacity(bytes,bytesOf(this));
    const n = Reflect.apply(push, this, values);
    if (bytes >= 4096 && isArray(this)) account(this, bytes);
    return n;
  };
  const lengthOf = value => Math.max(0,Math.trunc(+value) || 0);
  const stringFrom = functionPrototype.call.bind(String.prototype.concat, '');
  const join = RealmArray.prototype.join, joining = new WeakSet();
  RealmArray.prototype.join = function(separator) {
    if (this == null) throw new TypeError('Expected an array-like receiver');
    const array = Object(this), length = lengthOf(array.length);
    size(length * 8);
    const sep = separator === undefined ? ',' : stringFrom(separator);
    let bytes = Math.max(0,length-1)*sep.length*2;
    size(bytes);
    if (joining.has(array)) return '';
    joining.add(array);
    try {
      const parts = [];
      for (let i = 0; i < length; i++) {
        const value = array[i], part = value == null ? '' : stringFrom(value);
        bytes += part.length*2;
        size(bytes);
        parts[i] = part;
      }
      spend(bytes);
      return Reflect.apply(join,parts,[sep]);
    } finally { joining.delete(array); }
  };
  RealmArray.prototype.concat = function(...items) {
    if (this == null) throw new TypeError('Expected an array-like receiver');
    const receiver = Object(this);
    let C = isArray(receiver) ? receiver.constructor : undefined;
    if (C !== null && (typeof C === 'function' || typeof C === 'object')) C = C[Symbol.species] ?? undefined;
    const result = C === undefined ? [] : new C(0);
    let n = 0;
    const plain = C === undefined;
    function append(value) {
      if (plain) result[n] = value;
      else Object.defineProperty(result,n,{value,writable:true,enumerable:true,configurable:true});
    }
    for (const item of [receiver,...items]) {
      const object = item !== null && (typeof item === 'object' || typeof item === 'function');
      const spread = object ? item[Symbol.isConcatSpreadable] : false;
      if (spread === undefined ? isArray(item) : spread) {
        const length = lengthOf(item.length);
        size((n+length)*8);
        for (let i = 0; i < length; i++, n++) if (i in item) append(item[i]);
      } else { size((n+1)*8); append(item); n++; }
    }
    result.length = n;
    if (n >= 512 && isArray(result)) account(result,n*8);
    return result;
  };
  // Array iteration is also used by the trusted wrappers above.
  for (const iterator of [[][Symbol.iterator](),new Map()[Symbol.iterator](),new Set()[Symbol.iterator](),''[Symbol.iterator]()]) {
    const proto = Object.getPrototypeOf(iterator);
    freeze(proto); freeze(Object.getPrototypeOf(proto));
  }
  for (const intrinsic of intrinsics) {
    if (intrinsic.prototype) freeze(intrinsic.prototype);
    freeze(intrinsic);
  }
  freeze(functionPrototype);

  function readonly() { throw new TypeError('Read-only seat observation'); }
  const observationProxies = new WeakMap();
  const mutators = create(null);
  for (const name of ['push','pop','shift','unshift','splice','sort','reverse','fill','copyWithin']) mutators[name] = true;
  // The foreign object is never a Proxy target. Frozen fields and array length
  // can therefore be reflected without returning their original foreign values.
  function wrap(value, tickRoot = false, graph = currentGraph) {
    if (value === null || typeof value === 'undefined' || typeof value === 'boolean' ||
        typeof value === 'number' || typeof value === 'string') return value;
    if (typeof value !== 'object') throw new TypeError('Expected observation data');
    const previous = weakGet(graph, value);
    if (previous) return previous;
    const shadow = isArray(value) ? [] : {};
    weakSet(views, shadow, {raw:value, graph, tickRoot});
    const proxy = new Proxy(shadow, membrane);
    weakSet(observationProxies, proxy, value);
    weakSet(graph, value, proxy);
    return proxy;
  }
  // Engine observations are detached JSON records. Copy dense tables into this realm
  // once so a champion can scan a wave without a foreign access on each read.
  const protect = freeze;
  const emptyArray = protect([]);
  const emptyObject = protect({});
  const emptyDict = protect(create(null));
  ${observationRecords}
  function numeric(value) { return typeof value === 'number' ? value : project(value); }
  function textual(value) { return typeof value === 'string' ? value : project(value); }
  function primitive(value) {
    return value === null || typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean' || value === undefined
      ? value : project(value);
  }
  function spells(rows) { return protect([summoner(rows[0]),summoner(rows[1])]); }
  function structure(row) {
    return row.kind === 'turret' ? turretView(row) : row.kind === 'inhibitor' ? inhibitorView(row) : nexusView(row);
  }
  const staticViews = new WeakMap();
  function project(raw) {
    if (raw === null || typeof raw !== 'object') {
      if (typeof raw === 'function' || typeof raw === 'symbol') throw new TypeError('Expected snapshot data');
      return raw;
    }
    if (isArray(raw)) {
      const len = raw.length;
      if (!len) return emptyArray;
      const local = [];
      for (let i = 0; i < len; i++) local[i] = project(raw[i]);
      return protect(local);
    }
    const local = {};
    for (const k in raw) local[k] = project(raw[k]);
    return protect(local);
  }
  function dictionary(raw) {
    if (raw === undefined) return undefined;
    let local;
    for (const key in raw) {
      if (!own(raw, key)) continue;
      (local ??= create(null))[key] = project(raw[key]);
    }
    return local ? protect(local) : emptyDict;
  }
  function stable(raw) {
    let view = weakGet(staticViews,raw);
    if (!view) { view = project(raw); weakSet(staticViews,raw,view); }
    return view;
  }
  // Borrowed engine roots advance with the world. Capture detached rows in this tick,
  // and only convert large tables to local objects when the seat reads them.
  const pendingSnapshots = new WeakMap();
  function materialize(target, key) {
    const rows = weakGet(pendingSnapshots,target);
    if (rows) {
      if (key === 'self' && rows.self) { target.self = hero(rows.self); rows.self = null; }
      if (key === 'allies' && rows.allies) { target.allies = heroList(rows.allies); rows.allies = null; }
      if (key === 'sense' && rows.sense) { target.sense = sense(rows.sense); rows.sense = null; }
    }
  }
  function finishSnapshot(target) {
    if (!Object.isFrozen(target)) {
      materialize(target,'self'); materialize(target,'allies'); materialize(target,'sense');
      freeze(target);
    }
  }
  const snapshotView = {
    get(target,key,receiver) {
      materialize(target,key);
      return Reflect.get(target,key,receiver);
    },
    getOwnPropertyDescriptor(target,key) { finishSnapshot(target); return descriptor(target,key); },
    isExtensible(target) { finishSnapshot(target); return false; },
    preventExtensions(target) { finishSnapshot(target); return true; },
    defineProperty(target,key,d) { finishSnapshot(target); return Reflect.defineProperty(target,key,d); },
    setPrototypeOf(target,p) { finishSnapshot(target); return Reflect.setPrototypeOf(target,p); },
    deleteProperty(target,key) { finishSnapshot(target); return Reflect.deleteProperty(target,key); },
    set() { return false; }
  };
  function snapshot(raw) {
    const acceptedCasts = raw.acceptedCasts;
    const rows = {self:raw.self, allies:raw.allies, sense:raw.sense};
    // Active geometry belongs to an engine field whose shape may move on later ticks.
    if (rows.sense.activeSkillshots.length) {
      rows.sense = {...rows.sense, activeSkillshots:project(rows.sense.activeSkillshots)};
    }
    const target = {tick:raw.tick, gameTimeSec:raw.gameTimeSec, self:undefined,
      ...(acceptedCasts === undefined ? {} : {acceptedCasts:project(acceptedCasts)}),
      myHeroSpec:stable(raw.myHeroSpec), playbook:stable(raw.playbook), allies:undefined,
      sense:undefined, comms:stable(raw.comms), tactics:sdk.tactics, nav:sdk.nav, shop:sdk.shop, math:sdk.math};
    weakSet(pendingSnapshots,target,rows);
    return new Proxy(target,snapshotView);
  }
  function field(raw, key) {
    let d;
    try { d = descriptor(raw, key); }
    catch { throw new Error('Could not read observation field'); }
    return d;
  }
  function prototype(target) { return isArray(target) ? RealmArray.prototype : Object.prototype; }
  function read(view, target, key) {
    const array = isArray(target);
    if (key === 'constructor') return array ? RealmArray : Object;
    if (key === '__proto__') return prototype(target);
    if (array && own(mutators, key)) return readonly;
    const {raw, graph, tickRoot} = view;
    if (tickRoot && own(sdk, key)) return sdk[key];
    if (typeof key === 'string') {
      // Ordinary observation reads dominate each tick. Reflection still consults
      // descriptors, and even an exceptional producer getter stays in the membrane.
      let value;
      try {
        if (own(raw, key)) value = raw[key];
        else return Reflect.get(prototype(target), key);
      } catch { throw new Error('Could not read observation field'); }
      return wrap(value, false, graph);
    }
    return Reflect.get(prototype(target), key);
  }
  const membrane = {
    get(target, key) {
      const view = weakGet(views,target);
      if (view) return read(view,target,key);
      return isArray(target) && own(mutators,key) ? readonly : Reflect.get(target,key);
    },
    has(target, key) {
      const view = weakGet(views,target);
      return key in target || (typeof key === 'string' && !!view && !!field(view.raw,key));
    },
    ownKeys(target) {
      try { return Object.getOwnPropertyNames(weakGet(views,target)?.raw ?? target); }
      catch { throw new Error('Could not enumerate observation'); }
    },
    getOwnPropertyDescriptor(target, key) {
      const view = weakGet(views,target);
      if (!view) return descriptor(target,key);
      const d = typeof key === 'string' && field(view.raw,key);
      if (!d) return undefined;
      if (!own(d, 'value')) return { get: () => read(view,target,key), enumerable: d.enumerable, configurable: true };
      const length = key === 'length' && isArray(target);
      return { value: read(view,target,key), enumerable: d.enumerable, configurable: !length, writable: length };
    },
    isExtensible(target) {
      // Integrity checks require real frozen descriptors on the local shadow.
      // Materialize one level on demand, keeping producer getters and children lazy.
      if (Object.isExtensible(target)) {
        for (const key of membrane.ownKeys(target))
          Object.defineProperty(target,key,membrane.getOwnPropertyDescriptor(target,key));
        freeze(target);
        views.delete(target);
      }
      return false;
    },
    set: readonly, defineProperty: readonly, deleteProperty: readonly, setPrototypeOf: readonly, preventExtensions: readonly
  };

  function number(n) {
    if (!finite(n)) throw new TypeError('Expected a finite SDK coordinate or number');
    return n;
  }
  function coordinate(point, key) {
    if (!point || typeof point !== 'object') throw new TypeError('Expected an SDK point');
    const raw = weakGet(observationProxies, point) ?? point;
    if (nativeSdk.isProxy(raw)) throw new TypeError('Expected a plain SDK point');
    return number(descriptor(raw, key)?.value);
  }
  function choice(value, choices) {
    if (!choices.includes(value)) throw new TypeError('Invalid tactical argument');
    return value;
  }
  function text(s) {
    if (typeof s !== 'string' || s.length > 8192) throw new TypeError('Expected an SDK identifier');
    return s;
  }
  // No contestant object, including points with getters, crosses into a host SDK function.
  function callNative(method, args) {
    guard();
    let result;
    try { result = Reflect.apply(method, undefined, args); }
    catch (e) {
      let message = typeof e === 'string' ? e.slice(0, 2048) : 'SDK call failed';
      try {
        const d = e && descriptor(e, 'message');
        if (d && typeof d.value === 'string') message = d.value.slice(0, 2048);
      } catch { /* Foreign exception formatting is optional. */ }
      throw new Error(message);
    }
    return result;
  }
  function invoke(method, ...args) { return wrap(callNative(method, args)); }
  function queryTactics(method, ...args) { const raw = callNative(method,args); return raw === null ? null : stable(raw); }
  function heroSpec(id) {
    const raw = callNative(nativeSdk.heroSpec, [text(id)]);
    return raw === null ? null : stable(raw);
  }
  const sdk = freeze({
    tactics: freeze({
      heroSpec,
      ccLockTicks: id => invoke(nativeSdk.ccLockTicks, text(id)),
      stasisTicks: id => invoke(nativeSdk.stasisTicks, text(id)),
      alliedMarksOn: id => queryTactics(nativeSdk.alliedMarksOn, text(id)),
    }),
    nav: freeze({
      findPath: (a, b) => invoke(nativeSdk.findPath, number(a.x), number(a.y), number(b.x), number(b.y)),
      isWalkable: p => invoke(nativeSdk.isWalkable, number(p.x), number(p.y)),
      isBrush: p => invoke(nativeSdk.isBrush, number(p.x), number(p.y))
    }),
    math: freeze({
      predictIntercept: (a, b, v, speed) => invoke(nativeSdk.predictIntercept, number(a.x), number(a.y),
        number(b.x), number(b.y), number(v.x), number(v.y), number(speed)),
      isBlockedByMinion: (a, b, width) => invoke(nativeSdk.isBlockedByMinion,
        number(a.x), number(a.y), number(b.x), number(b.y), number(width)),
      estimateDamage: (slot, id) => invoke(nativeSdk.estimateDamage, text(slot), text(id)),
      canExecute: (slot, id) => invoke(nativeSdk.canExecute, text(slot), text(id))
    }),
    shop: freeze({
      getItem: id => invoke(nativeSdk.getItem, text(id)),
      goldNeeded: id => invoke(nativeSdk.goldNeeded, text(id)),
      buildPath: id => invoke(nativeSdk.buildPath, text(id)),
      listItems: tier => invoke(nativeSdk.listItems, tier === undefined ? undefined : text(tier)),
      exclusiveGroups: id => invoke(nativeSdk.exclusiveGroups, text(id)),
      canBuy: (id, gold, sellSlot) => invoke(nativeSdk.canBuy, text(id), gold === undefined ? undefined : number(gold),
        sellSlot === undefined ? undefined : number(sellSlot))
    })
  });

  const builtins = builtinFactories || create(null);
  const fallbacks = relativeFallbacks || create(null);
  function load(path) {
    if (own(modules, path)) return modules[path].exports;
    const isBuiltin = !own(factories, path) && own(builtins, path);
    const module = { exports: {} };
    modules[path] = module;
    const dir = isBuiltin ? '' : path.slice(0, path.lastIndexOf('/') + 1);
    function require(spec) {
      if (typeof spec === 'string' && own(builtins, spec)) return load(spec);
      if (typeof spec !== 'string' || !spec.startsWith('./') || spec.includes('\\') ||
          spec.slice(2).split('/').some(p => !p || p === '.' || p === '..')) throw new Error('Expected a workspace-relative module');
      const base = dir + spec.slice(2);
      for (const id of [base, base + '.js', base + '/index.js']) if (own(factories, id)) return load(id);
      for (const id of [base, base + '.js']) if (own(fallbacks, id)) return load(fallbacks[id]);
      throw new Error('Unknown workspace module: ' + spec);
    }
    try { Reflect.apply(isBuiltin ? builtins[path] : factories[path], module.exports, [module.exports, module, require, guard]); }
    catch (error) { delete modules[path]; throw error; }
    return module.exports;
  }

  // Read action descriptors under the watchdog; only bounded, synchronous JSON leaves this realm.
  function copy(value, depth, budget) {
    if (++budget.nodes > 1024 || depth > 16) throw new TypeError('Action exceeds protocol depth or size');
    if (value === null || typeof value === 'boolean' || finite(value)) return value;
    if (typeof value === 'string') {
      size(value.length * 2);
      budget.bytes += value.length * 2;
      if (value.length > 8192 || budget.bytes > 65536) throw new TypeError('Oversized action');
      return value;
    }
    if (typeof value !== 'object') throw new TypeError('Expected a synchronous JSON action');
    const array = isArray(value), proto = Object.getPrototypeOf(value);
    if (proto !== null && proto !== (array ? RealmArray.prototype : Object.prototype)) throw new TypeError('Expected a plain action');
    if (array && value.length > 1024) throw new TypeError('Oversized action array');
    const result = array ? [] : create(null);
    for (const k of keys(value)) {
      budget.bytes += k.length * 2;
      if (budget.bytes > 65536) throw new TypeError('Oversized action');
      const d = descriptor(value, k);
      if (!d || !own(d, 'value')) throw new TypeError('Action accessors are unsupported');
      result[k] = copy(d.value, depth + 1, budget);
    }
    return result;
  }
  return {
    promisePrototype,
    reservedBytes() { return reserved; },
    reconcile(bytes) { reserved = bytes; overLimit = bytes > limit; if (overLimit) fault = 'memory'; },
    observePromise(promise) { Reflect.apply(then, promise, [ignore, ignore]); },
    budgetFault() { return fault; },
    stage(op, input) {
      operation = op; stagedInput = input;
      // A producer can reuse a mutable record for the next observation.
      currentGraph = new IdentityMap();
    },
    run() {
      if (!operation) throw new Error('No pending seat step');
      const op = operation, input = stagedInput;
      operation = stagedInput = undefined;
      steps = 0; allocated = 0; fault = undefined;
      try {
        let action = empty;
        if (op === 'load') {
          agent = load('index.js').createAgent();
          if (typeof agent?.onTick !== 'function') throw new TypeError('createAgent must return an onTick function');
        } else if (op === 'start') agent.onMatchStart?.(wrap(input));
        else action = copy(agent.onTick(nativeSdk.isRiftTickContext(input) ? snapshot(input) : wrap(input, true)), 0, { nodes: 0, bytes: 0 });
        if (fault) fail(fault);
        return stringify({ action, fuelUsed: steps });
      } catch (e) {
        const fuelUsed = Math.min(steps,${SEAT_FUEL_STEPS});
        if (fault) return stringify({ action:{}, fuelUsed, faultKind:fault, error:fault + ' budget exceeded' });
        if (e instanceof RangeError && e.message === 'Maximum call stack size exceeded')
          return stringify({ action:{}, fuelUsed, faultKind:'timeout', error:e.message });
        const stack = typeof e?.stack === 'string' ? e.stack.slice(0, 2048) : String(e).slice(0, 2048);
        return stringify({ action: {}, fuelUsed, faultKind: /Maximum call stack size exceeded/.test(stack) ? 'timeout' : 'runtime', error: stack });
      }
    }
  };
})
`;
