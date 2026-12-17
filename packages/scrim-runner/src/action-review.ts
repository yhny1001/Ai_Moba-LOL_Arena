import { TICK_RATE_HZ } from '@arena/protocol';
import type { TickAction, TickContext } from '@arena/protocol';

export interface ActionWindow {
  kind: 'reversal' | 'stationary_damage' | 'blocked_move' | 'idle' | 'repeated_cast';
  from: number;
  to: number;
  turns: number;
  switches: number;
  distance: number;
  displacement: number;
  hpLost: number;
  casts: number;
  sample: string[];
}

// Read the seat's own observations only. These are triage hints, never a gate.
// Use the same 1-based resulting frame numbers as the private order history.
export function createActionReview() {
  const span = 6 * TICK_RATE_HZ;
  const best = new Map<ActionWindow['kind'], ActionWindow>();
  let previousTick = -2, count = 0, sx = 0, sy = 0, x = 0, y = 0, hp = 0;
  let dx = 0, dy = 0, turns = 0, switches = 0, travel = 0, loss = 0;
  let moves = 0, pending = 0, casts = 0, repeated = 0, longest = 0, windups = 0;
  let stopped = 0, stopLoss = 0, stopHp = 0, stopX = 0, stopY = 0, stopSwitches = 0;
  let stopIntent = '';
  let intent = '', castId = '';
  let sample: string[] = [];
  function observe(ctx: TickContext, a: TickAction) {
    const h = ctx.self;
    if (!h.hp || h.respawnTicksRemaining || h.recallTicksRemaining || h.teleportTicksRemaining ||
        h.castLockTicksRemaining || h.stunnedTicks || h.stasisTicks || h.suppressedTicks ||
        h.airborneTicks || h.tauntedTicks || h.fearedTicks || h.charmedTicks || h.rootedTicks ||
        h.polymorphedTicks || h.dashing || a.move?.mode === 'recall') {
      count = stopped = 0;
      return;
    }
    const p = h.position;
    const move = a.move;
    const cast = a.cast ?? a.instantCast;
    // A stationary period can straddle two windows. Count it continuously
    // until movement, control, an actual cast order or an attack windup.
    if (previousTick+1 !== ctx.tick || p.x !== stopX || p.y !== stopY) stopped = 0;
    if (cast || h.attackWindupTicks) stopped = 0;
    else if (!stopped) {
      stopped = 1;
      stopX = p.x; stopY = p.y; stopHp = h.hp;
      stopLoss = stopSwitches = 0;
      stopIntent = a.intentTag ?? '';
    } else {
      stopped++;
      if (stopIntent !== (a.intentTag ?? '')) stopSwitches++;
      stopIntent = a.intentTag ?? '';
      stopLoss += Math.max(0,stopHp-h.hp);
      if (stopped >= 3*TICK_RATE_HZ && stopLoss > (best.get('stationary_damage')?.hpLost ?? 0)) {
        best.set('stationary_damage',{kind:'stationary_damage',from:ctx.tick+2-stopped,to:ctx.tick+1,
          turns:0,switches:stopSwitches,distance:0,displacement:0,hpLost:stopLoss,casts:0,
          sample:[[ctx.tick+1,p.x,p.y,h.hp,stopIntent,move?.mode ?? '-','-'].join('/')]});
      }
      stopHp = h.hp;
    }
    if (!count || previousTick+1 !== ctx.tick) {
      count = dx = dy = turns = switches = travel = loss = moves = pending = casts = repeated = longest = windups = 0;
      sx = x = p.x;
      sy = y = p.y;
      hp = h.hp;
      intent = castId = '';
      sample = [];
    }
    previousTick = ctx.tick;
    const vx = p.x-x, vy = p.y-y;
    const reverse = vx*dx + vy*dy < 0;
    if (reverse) turns++;
    if (count && intent !== (a.intentTag ?? '')) switches++;
    intent = a.intentTag ?? '';
    travel += Math.hypot(vx,vy);
    loss += Math.max(0,hp-h.hp);
    x = p.x; y = p.y; hp = h.hp; dx = vx; dy = vy;
    if (move?.mode === 'path_to' || move?.mode === 'step_dir') moves++;
    // Two allies can share a destination while collision keeps them a body
    // width apart. Ignore an already reached point and requested kite range.
    if (move?.mode === 'path_to' && Math.hypot(move.target.x-x, move.target.y-y) > (move.kiteKeepDistance ?? 0)+100 ||
        move?.mode === 'step_dir' && (move.dir.x || move.dir.y)) pending++;
    if (h.attackWindupTicks) windups++;
    if (cast) {
      casts++;
      const key = cast.slot + '/' + (cast.targetUnitId ?? '');
      repeated = key === castId ? repeated+1 : 1;
      castId = key;
      longest = Math.max(longest,repeated);
    } else repeated = 0;
    if ((!count || reverse || count%40 === 0) && sample.length < 5) {
      const dest = move?.mode === 'path_to' ? move.target.x + ',' + move.target.y : move?.mode ?? '-';
      sample.push([ctx.tick+1,x,y,h.hp,intent,dest,cast?.slot ?? '-'].join('/'));
    }
    if (++count < span) return;
    const displacement = Math.round(Math.hypot(x-sx,y-sy));
    const still = travel < 60 && !windups;
    const kind = turns >= 36 && travel >= 400 && displacement*4 < travel && casts < 6 ? 'reversal'
      : still && loss && !casts ? 'stationary_damage'
      : still && pending >= span*0.9 && !casts ? 'blocked_move'
      : still && longest >= span*0.9 ? 'repeated_cast'
      : still && !moves && !casts ? 'idle' : undefined;
    if (kind) {
      const prev = best.get(kind);
      if (!prev || turns > prev.turns || loss > prev.hpLost) best.set(kind, {
        kind, from: ctx.tick+2-span, to: ctx.tick+1, turns, switches, distance: Math.round(travel),
        displacement, hpLost: loss, casts, sample,
      });
    }
    count = 0;
  }
  return { observe, windows: () => [...best.values()] };
}
