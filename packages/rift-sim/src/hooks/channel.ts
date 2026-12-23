import type { SkillSlot } from '@arena/protocol';
import { frozenValue } from '../frozen-numbers.js';
import type { CastToken, Hero } from '../entities.js';
import type { RiftWorld } from '../world.js';

// The catalog describes a single shot (Jhin/Xerath) or the entire beam (Vel'Koz).
export function channelBarrage(h: Hero, slot: SkillSlot, rank: number) {
  if (!h.lolRules || slot !== 'R') return;
  switch (h.spec.slug) {
    case 'xerath':
      return { waves: frozenValue(h, slot, 'NumberOfShots', rank), intervalTicks: Math.round(20 * frozenValue(h, slot, 'CDPerShot', rank)), damagePerWave: 1 };
    case 'jhin':
      return { waves: 4, intervalTicks: Math.round(20 * frozenValue(h, slot, 'MInimumDelayBetweenShots', rank)), damagePerWave: 1 };
    case 'vel_koz':
      return { waves: 10, intervalTicks: 5, damagePerWave: 1 / 10 };
  }
}

export function chargeRequiresFullWindup(h: Hero, slot: SkillSlot) {
  return h.lolRules && h.spec.slug === 'caitlyn' && slot === 'R';
}

export function channelControlled(h: Hero, tick: number) {
  return Math.max(h.stunned, h.silenced, h.airborneUntil, h.suppressed, h.taunted, h.polymorphed, h.stasis) > tick || !!h.forcedMove?.hostile;
}

type InterruptReason = 'move' | 'cast' | 'control' | 'death';
const cancellable = new WeakMap<Hero, { end: number; voluntaryFrom: number; voluntaryUntil: number; cancel: (reason: InterruptReason) => void }>();

export function castMayInterrupt(h: Hero, tick: number) {
  const channel = cancellable.get(h);
  return channel && channel.voluntaryFrom <= tick && tick < channel.voluntaryUntil && h.castLockUntil === channel.end ? channel.cancel : undefined;
}

/** Check intervening frames as well as the exact frames that release individual waves. */
export function watchChannel(w: RiftWorld, h: Hero, token: CastToken, end: number, movementCancels: boolean, onCancel?: () => void,
  passiveWindow?: { voluntaryFrom: number; voluntaryUntil: number }) {
  const slot = token.slot;
  if ((!slot && !passiveWindow) || !h.lolRules || end <= w.tick) return;
  const state = slot && h.skills[slot], start = w.tick;
  if (state) state.activeUntil = end;
  h.castLockUntil = Math.max(h.castLockUntil, end);
  const cancel = (reason: InterruptReason) => {
    if (token.cancelled) return;
    token.cancelled = true;
    if (state && state.activeUntil === end) delete state.activeUntil;
    if (h.castLockUntil === end) h.castLockUntil = w.tick;
    // Control resolved earlier on the release tick can still cancel the landing.
    if (slot && w.request.recordReplay && w.tick <= end)
      w.emit({ kind: 'channel_interrupted', tick: w.tick, position: h.position, startedTick: start, seatId: h.seatId, slot, reason });
    onCancel?.();
  };
  let completed = false;
  const check = () => {
    if (completed || token.cancelled || w.tick === start) return;
    if (!h.hp) { cancel('death'); return; }
    if (state && state.activeUntil !== end) {
      token.cancelled = true;
      if (h.castLockUntil === end) h.castLockUntil = w.tick;
      return;
    }
    if (channelControlled(h, w.tick)) { cancel('control'); return; }
    const voluntary = !passiveWindow || (w.tick >= passiveWindow.voluntaryFrom && w.tick < passiveWindow.voluntaryUntil);
    const move = movementCancels && voluntary && w.moveIntent(h);
    if (move && (move.x || move.y)) cancel('move');
    // The release can start a new stage before the scheduled monitor runs on the same tick.
    if (w.tick >= end) completed = true;
  };
  if (movementCancels) cancellable.set(h, { end, voluntaryFrom:start+1, voluntaryUntil:end, ...passiveWindow, cancel });
  token.checkChannel = check;
  const monitor = () => {
    check();
    if (!token.cancelled && w.tick < end) w.later(1, monitor);
    else {
      delete token.checkChannel;
      if (cancellable.get(h)?.cancel === cancel) cancellable.delete(h);
    }
  };
  w.later(1, monitor);
  return cancel;
}
