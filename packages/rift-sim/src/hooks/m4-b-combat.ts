import type { Vec2 } from '@arena/protocol';
import { setMark } from '../advanced.js';
import { setStasis } from '../entities.js';
import type { CastToken, Hero, Unit } from '../entities.js';
import { distance2, point, segmentDistance2, toward } from '../navigation.js';
import type { RiftWorld } from '../world.js';

export function intentAim(w: RiftWorld, h: Hero) {
  const dir = w.moveIntent(h);
  return dir && (dir.x || dir.y) ? point(h.position.x + dir.x, h.position.y + dir.y) : undefined;
}
export function directed(h: Hero) {
  if (h.direction) return point(h.position.x + h.direction.x, h.position.y + h.direction.y);
  return h.destination ?? h.path[h.waypoint];
}
export function dash(w: RiftWorld, h: Hero, aim: Vec2, range: number, ticks: number, token: CastToken, through = false) {
  const end = w.nav.landing(h.position, toward(h.position, aim, Math.min(range, Math.sqrt(distance2(h.position, aim)))), through);
  h.dash = { end, remaining: ticks, through, hit: new Set(), rank: token.rank ?? 1, token };
}
export function line(w: RiftWorld, h: Hero, from: Vec2, to: Vec2, width: number) {
  return w
    .enemiesIn(h, from, Math.sqrt(distance2(from, to)) + width + 100)
    .filter((u) => segmentDistance2(u.position, from, to) <= (width + u.radius) ** 2)
    .sort((a, b) => distance2(a.position, from) - distance2(b.position, from) || a.index - b.index);
}
export function stacks(w: RiftWorld, h: Hero, u: Unit, id: string, limit: number, ticks: number) {
  const key = id + '_' + h.seatId;
  const count = Math.min(limit, (u.marks[key]?.stacks ?? 0) + 1);
  setMark(w, h, u, key, count, limit, ticks);
  return count;
}
const passengers = new WeakMap<Hero, { throwTo: (aim: Vec2) => void }>();
export function hasPassenger(h: Hero) {
  return passengers.has(h);
}
export function throwPassenger(h: Hero, aim: Vec2) {
  passengers.get(h)?.throwTo(aim);
}
export function carry(
  w: RiftWorld,
  h: Hero,
  ally: Hero,
  form: 'swallowed' | 'fate_call',
  ticks: number,
  aim: Vec2,
  range: number,
  land?: () => void
) {
  let until = w.tick + ticks;
  h.carrying = ally;
  ally.carriedBy = h;
  setStasis(w, ally, Math.max(ally.stasis, until));
  h.skills.R.stage = 1;
  h.skills.R.recastUntil = until;
  w.emit({
    kind: 'transform',
    tick: w.tick,
    position: ally.position,
    seatId: ally.seatId,
    hostId: h.seatId,
    formId: form,
    active: true,
  });
  const passenger = {
    throwTo(to: Vec2) {
      if (passengers.get(h) !== passenger) return;
      passengers.delete(h);
      h.carrying = undefined;
      ally.carriedBy = undefined;
      h.skills.R.stage = 0;
      delete h.skills.R.recastReadyAt;
      delete h.skills.R.recastUntil;
      if (ally.stasis === until) setStasis(w, ally, 0);
      if (ally.suppressed === until) ally.suppressed = 0;
      w.place(
        ally,
        w.nav.landing(h.position, toward(h.position, to, Math.min(range, Math.sqrt(distance2(h.position, to)))), true)
      );
      w.emit({ kind: 'transform', tick: w.tick, position: ally.position, seatId: ally.seatId, formId: form, active: false });
      land?.();
    },
  };
  passengers.set(h, passenger);
  const advance = () => {
    if (passengers.get(h) !== passenger) return;
    if (form === 'swallowed' && ally.side === h.side && h.hp && ally.hp) {
      const diveEnd = h.skills.W.activeUntil ?? 0;
      if (diveEnd > w.tick && until <= w.tick) {
        until = diveEnd + 1;
        h.skills.R.recastUntil = until;
        setStasis(w, ally, until);
      }
      const exit = intentAim(w, ally);
      if (exit && w.tick >= (h.skills.R.recastReadyAt ?? 0) && Math.max(ally.stunned, ally.rooted,
          ally.airborneUntil, ally.suppressed, ally.taunted) <= w.tick) return passenger.throwTo(exit);
    }
    if (w.tick < until && h.hp && ally.hp) {
      w.place(ally, h.position);
      w.later(1, advance);
      return;
    }
    passenger.throwTo(directed(h) ?? aim);
  };
  advance();
}
