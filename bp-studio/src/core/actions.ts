import { z } from 'zod';
import { type Side } from './catalog';
import { identityOrder, sideSchema, slugSchema, type Session } from './session';
import {
  cueTimes,
  currentTime,
  emptyDraft,
  finalOrder,
  frameAt,
  isUnavailable,
  scriptCount,
  settleOrder,
} from './timeline';

const pos = z.number().int().min(0).max(4);
export const actionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.enum([
      'start',
      'empty-ban',
      'skip-pick',
      'undo',
      'redo',
      'reset',
      'auto-settle',
      'complete-swap',
    ]),
  }),
  z.strictObject({ type: z.literal('hover'), champion: slugSchema.nullable() }),
  z.strictObject({ type: z.literal('lock'), champion: slugSchema.optional() }),
  z.strictObject({ type: z.literal('swap'), side: sideSchema, from: pos, to: pos }),
  z.strictObject({ type: z.literal('set-scene'), scene: z.enum(['bp', 'recap']) }),
  z.strictObject({ type: z.literal('seek-step'), step: z.number().int().min(0).max(22) }),
  z.strictObject({ type: z.literal('autoplay'), playing: z.boolean() }),
]);
export type Action = z.infer<typeof actionSchema>;
export function change(s0: Session, a: Action, now: number) {
  const s = structuredClone(s0),
    time = currentTime(s, now);
  const clock = (mode: 'desk' | 'script', running: boolean, atMs: number) => {
    s.transport = { mode, running, atMs, anchorMs: now };
  };
  if (a.type === 'set-scene') {
    s.scene = a.scene;
    return s;
  }
  if (a.type === 'reset' || a.type === 'start') {
    emptyDraft(s);
    if (a.type === 'reset') {
      s.steps = s.steps.map((v) => ({ ...v, champion: null, skip: false }));
      s.assignments = { blue: [], red: [] };
      s.source = null;
    } else {
      s.desk.started = true;
      clock('desk', true, 0);
    }
    return s;
  }
  if (a.type === 'seek-step' || a.type === 'autoplay') {
    const cues = cueTimes(s),
      count = scriptCount(s);
    if (!count && a.type === 'autoplay' && a.playing) throw Error('请先导入或编排禁选剧本');
    if (a.type === 'seek-step') {
      if (a.step > count && count !== 20) throw Error('该步骤还没有禁选记录');
      clock(
        'script',
        false,
        a.step === 22 ? cues.final : a.step === 21 ? cues.swap : a.step * s.stepSeconds * 1000,
      );
    } else {
      const start =
        s.transport.mode === 'desk' ? Math.min(count, s.desk.locks.length) * s.stepSeconds * 1000 : time;
      clock('script', a.playing, a.playing && start >= cues.durationMs ? 0 : start);
    }
    return s;
  }
  const f = frameAt(s, time);
  if (s.transport.mode === 'script') {
    s.desk = {
      started: true,
      locks: f.locks,
      hover: null,
      revealAt: f.phase === 'final' ? cueTimes(s).final : null,
    };
    if (f.phase === 'swap' && !s.order) s.order = finalOrder(s);
    clock('desk', true, time);
  }
  if (a.type === 'swap' || a.type === 'auto-settle' || a.type === 'complete-swap') {
    if (f.phase !== 'swap') throw Error('请在 20 步禁选完成、锁定动画收回后交换');
    if (a.type === 'auto-settle') s.order = { blue: settleOrder(s, 'blue'), red: settleOrder(s, 'red') };
    if (a.type === 'swap') {
      s.order ??= identityOrder();
      const order = s.order[a.side as Side];
      [order[a.from], order[a.to]] = [order[a.to]!, order[a.from]!];
    }
    if (a.type === 'complete-swap') {
      s.order = finalOrder(s);
      s.desk.revealAt = time;
    }
    return s;
  }
  if (f.phase !== 'draft' || !f.next) throw Error('请先开始 BP，或撤回到禁选阶段');
  if (a.type === 'hover' || a.type === 'lock' || a.type === 'empty-ban' || a.type === 'skip-pick') {
    const slug = a.type === 'hover' ? a.champion : a.type === 'lock' ? (a.champion ?? s.desk.hover) : null;
    if (slug && isUnavailable(s, slug, f.cursor)) throw Error('该英雄已禁选或已进入 SERIES BAN');
    if (a.type === 'hover') {
      s.desk.hover = slug;
      return s;
    }
    if (a.type === 'lock' && !slug) throw Error('请先预选英雄');
    if (
      (a.type === 'empty-ban' && f.next.action !== 'ban') ||
      (a.type === 'skip-pick' && f.next.action !== 'pick')
    )
      throw Error('当前步骤与跳过类型不符');
    // Editing a recorded choice starts a new branch. Future conflicting choices cannot stay programmed.
    const prev = f.next;
    if (prev.champion !== slug || prev.skip !== !slug) {
      s.steps = s.steps.map((v, i) => (i > f.cursor ? { ...v, champion: null, skip: false } : v));
      s.assignments = { blue: [], red: [] };
      s.order = null;
    }
    s.steps[f.cursor] = { ...prev, champion: slug, skip: !slug };
    s.desk.locks.push(time);
    s.desk.hover = null;
    return s;
  }
  throw Error('此动作属于导播历史记录');
}
