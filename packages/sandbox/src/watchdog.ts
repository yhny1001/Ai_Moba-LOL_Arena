import { Session, type Runtime } from 'node:inspector';
import { createContext, Script } from 'node:vm';
import type { Context } from 'node:vm';

// Same-thread inspector calls delivering synchronous V8 results.
function inspectorResult<T>(request: (receive: (error: Error | null, result: T) => void) => void): T {
  let failure: Error | null = null, response: T | undefined;
  request((error, result) => { failure = error; response = result; });
  if (failure) throw failure;
  if (response === undefined) throw new Error('Missing inspector response');
  return response;
}
const reservationClass = new Script('(class Reservation { constructor(bytes, array) { this.bytes = bytes; this.array = array; } })');
type ReservationClass = new (bytes: number, array?: unknown[]) => { bytes: number };

// V8's in-process inspector schedules evaluation deadlines on its existing task pool.
// The only evaluated expression is a trusted thunk. Contestant code still runs in
// its own restricted vm.Context, including that context's afterEvaluate microtasks.
class DispatchWatchdog {
  private readonly session = new Session();
  private readonly bridge: Context;
  private readonly options;
  private runSeat?: () => void;
  users = 0;

  constructor() {
    this.session.connect();
    let contextId: number | undefined;
    const name = 'arena-dispatch-watchdog';
    this.session.on('Runtime.executionContextCreated', ({ params }) => {
      if (params.context.name === name) contextId = params.context.id;
    });
    this.session.post('Runtime.enable');
    this.bridge = createContext({ run: () => this.runSeat!() }, { name, codeGeneration: { strings:false, wasm:false } });
    if (contextId === undefined) throw new Error('Could not initialize the local VM watchdog');
    this.session.post('Runtime.disable');
    this.session.removeAllListeners('Runtime.executionContextCreated');
    this.options = { expression:'run()', contextId, timeout:0, returnByValue:true, disableBreaks:true, allowUnsafeEvalBlockedByCSP:false };
  }
  run(runSeat: () => string, timeout: number): string {
    const previous = this.runSeat;
    let value: string | undefined;
    this.runSeat = () => { value = runSeat(); };
    this.options.timeout = timeout;
    let failure: Error | null = null;
    try {
      // Same-thread sessions deliver the result of synchronous evaluation before post returns.
      this.session.post('Runtime.evaluate', this.options, (error, response: Runtime.EvaluateReturnType) => {
        failure = error;
        if (response?.exceptionDetails) failure = new Error('VM dispatch failed');
      });
      if (failure) throw failure;
      if (typeof value !== 'string') throw new Error('VM dispatch did not return an action');
      return value;
    } finally { this.runSeat = previous; }
  }
  reservationClass(): ReservationClass { return reservationClass.runInContext(this.bridge); }
  retainedBytes(reservation: ReservationClass): number {
    // queryObjects performs a full reachability pass. Only this seat's private
    // records are summed, between callbacks after all contestant frames unwind.
    const group = 'arena-memory-check';
    this.bridge.reservationPrototype = reservation.prototype;
    try {
      const proto = inspectorResult<Runtime.EvaluateReturnType>(cb => this.session.post('Runtime.evaluate',
        {expression:'reservationPrototype',contextId:this.options.contextId,objectGroup:group},cb)).result.objectId!;
      const query = { prototypeObjectId: proto, objectGroup: group };
      const records = inspectorResult<Runtime.QueryObjectsReturnType>(cb => this.session.post('Runtime.queryObjects', query, cb)).objects.objectId!;
      const bytes = inspectorResult<Runtime.CallFunctionOnReturnType>(cb => this.session.post('Runtime.callFunctionOn',
        { objectId: records, returnByValue: true, functionDeclaration: `function() {
          let bytes = 0;
          for (let i = 0; i < this.length; i++) {
            const record = this[i];
            if (record.array) record.bytes = record.array.length * 8;
            if (!record.array || record.bytes >= 4096) bytes += record.bytes;
          }
          return bytes;
        }` }, cb)).result.value;
      if (typeof bytes !== 'number') throw new Error('Invalid seat reservation total');
      return bytes;
    } finally {
      delete this.bridge.reservationPrototype;
      this.session.post('Runtime.releaseObjectGroup',{objectGroup:group});
    }
  }
  close() { this.session.disconnect(); }
}
let shared: DispatchWatchdog | undefined;
export function seatWatchdog(context: Context, script: Script, timeout: number) {
  const watchdog = shared ??= new DispatchWatchdog();
  watchdog.users++;
  const Reservation = watchdog.reservationClass();
  const evaluate = () => script.runInContext(context) as string;
  return {
    Reservation,
    retainedBytes: () => watchdog.retainedBytes(Reservation),
    run: () => watchdog.run(evaluate, timeout),
    close() {
      if (--watchdog.users === 0) { watchdog.close(); shared = undefined; }
    },
  };
}
