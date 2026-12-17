import { actionSchema, change } from '../src/core/actions';
import { applyPatch, freshSession, sessionSchema, type Session } from '../src/core/session';
import { cueTimes, currentTime, frameAt } from '../src/core/timeline';

export class StudioStore {
  state = freshSession();
  revision = 0;
  private past: Session[] = [];
  private future: Session[] = [];
  constructor(private now = Date.now) {}
  private snapshot() {
    return {
      ...this.state,
      transport: { ...this.state.transport, atMs: currentTime(this.state, this.now()), anchorMs: this.now() },
    };
  }
  get() {
    const s = this.state,
      serverTimeMs = this.now();
    return {
      session: s,
      frame: frameAt(s, currentTime(s, serverTimeMs)),
      timeline: cueTimes(s),
      serverTimeMs,
      revision: this.revision,
      canUndo: !!this.past.length,
      canRedo: !!this.future.length,
    };
  }
  set(value: unknown, record = true) {
    const next = sessionSchema.parse(value);
    if (record) {
      this.past.push(this.snapshot());
      if (this.past.length > 80) this.past.shift();
      this.future = [];
    }
    this.state = next;
    this.revision++;
    return this.get();
  }
  patch(value: unknown) {
    const s = applyPatch(this.state, value);
    if (s.speed !== this.state.speed && s.transport.running)
      s.transport = { ...s.transport, atMs: currentTime(this.state, this.now()), anchorMs: this.now() };
    return this.set(s);
  }
  action(raw: unknown) {
    const a = actionSchema.parse(raw);
    if (a.type === 'undo' || a.type === 'redo') {
      const source = a.type === 'undo' ? this.past : this.future,
        dest = a.type === 'undo' ? this.future : this.past;
      const prev = source.pop();
      if (!prev) throw Error('没有可' + (a.type === 'undo' ? '撤回' : '重做') + '的操作');
      dest.push(this.snapshot());
      return this.set({ ...prev, transport: { ...prev.transport, anchorMs: this.now() } }, false);
    }
    return this.set(change(this.state, a, this.now()), a.type !== 'hover');
  }
}
export type Envelope = ReturnType<StudioStore['get']>;
