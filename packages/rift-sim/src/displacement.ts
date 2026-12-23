import type { Vec2 } from '@arena/protocol';
import { controlDuration, unitSpellCallForHelp } from './combat.js';
import { isTeleportAnchoredMinion } from './minion-aggro.js';
import { onImmobilize } from './keystones.js';
import { blackShield, skillPower } from './entities.js';
import type { Hero, Unit } from './entities.js';
import type { Part } from './hooks/types.js';
import { distance2, point, segmentDistance2 } from './navigation.js';
import type { RiftWorld } from './world.js';

export function airborne(w: RiftWorld, u: Unit, ticks: number, source?: Hero) {
  if (!u.hp || ticks <= 0 || (u.type !== 'hero' && u.type !== 'minion') ||
      (w.lolRules && u.type === 'minion' && isTeleportAnchoredMinion(w, u)) ||
      (u.type === 'hero' && (u.dash?.unstoppable || blackShield(u,w.tick,source && source.side !== u.side ? w : undefined) || u.hooks?.controlImmune?.(w,u) || w.untargetableFrom(u, source)))) return;
  u.airborneUntil = Math.max(u.airborneUntil, w.tick + ticks);
  if (source) w.recorder?.combat?.control(source, u, 'airborneUntil');
  if (u.type === 'hero') { u.attackAt = 0; u.dash = null; u.recallAt = 0; u.charge = null; }
  if (w.lolRules && source) onImmobilize(w, source, u);
  w.emit({ kind: 'airborne', tick: w.tick, position: u.position, targetId: u.id, durationTicks: ticks, heightBps: 10000 });
}
export function forceMove(w: RiftWorld, h: Hero, u: Unit, end: Vec2, ticks: number, slam?: Part<'P25'>, rank = 1, unitTargeted = false) {
  if (!u.hp || (u.type !== 'hero' && u.type !== 'minion') ||
      (w.lolRules && u.type === 'minion' && isTeleportAnchoredMinion(w, u)) ||
      (u.type === 'hero' && (u.dash?.unstoppable || (h.side !== u.side && blackShield(u,w.tick,w)) || u.hooks?.controlImmune?.(w,u) || w.untargetableFrom(u, h)))) return;
  u.forcedMove = { from: { ...u.position }, end: { ...end }, start: w.tick, ticks: Math.max(1, ticks), hostile: h.side !== u.side, source: h, slam, rank, unitTargeted, hit: new Set() };
  if (u.type === 'hero') { u.dash = u.charge = null; u.attackAt = u.recallAt = 0; }
  w.displaced.add(u);
  w.recorder?.combat?.control(h, u, 'forcedMove');
  if (w.lolRules) onImmobilize(w, h, u);
  return u.forcedMove;
}
export function airborneTicks(u: Hero, tick: number) {
  const move = u.forcedMove;
  return Math.max(0, u.airborneUntil - tick, u.lolRules && move?.hostile ? move.start + move.ticks - tick : 0);
}
/** Replay-era kits have instantaneous P03/P06 displacement. Mixed and LoL matches use the continuous motion model. */
export function displaceFromSpell(w: RiftWorld, h: Hero, u: Unit, end: Vec2, ticks: number) {
  if (w.modern) forceMove(w, h, u, end, ticks);
  else w.place(u, w.nav.landing(u.position, end));
}
export function advanceDisplacements(w: RiftWorld) {
  for (const u of w.displaced) {
    const f = u.forcedMove;
    if (!f || !u.hp) { u.forcedMove = null; w.displaced.delete(u); continue; }
    const elapsed = Math.min(f.ticks, w.tick - f.start);
    if (!elapsed) continue;
    // Quadratic ease-out. Sample the original arc, so rounding never accumulates across ticks.
    const frac = elapsed * (2 * f.ticks - elapsed) / (f.ticks * f.ticks);
    const next = point(f.from.x + (f.end.x - f.from.x) * frac, f.from.y + (f.end.y - f.from.y) * frac);
    if (f.overTerrain) {
      w.place(u,next);
      if (elapsed === f.ticks) { u.forcedMove = null; w.displaced.delete(u); }
      continue;
    }
    const start = { ...u.position };
    const nav = f.ignoreTeamWall ? w.nav : w.nav.forSide(u.side);
    const hitWall = nav.hitsSolidSegment(start.x, start.y, next.x, next.y) ||
      (w.lolRules && !!f.slam?.wallSlamStunTicks && nav.wallSlamContact(start, next, u.radius));
    const unwalkable = hitWall || !nav.clear(start, next) || !nav.isWalkable(next);
    const landed = unwalkable ? nav.landing(start, next) : next;
    w.place(u, nav.isWalkable(landed) ? landed : nav.outsideWall(landed));
    const p = f.slam;
    if (p?.pathKnockupTicks) {
      for (const other of w.enemiesIn(f.source, start, Math.sqrt(distance2(start, u.position)) + u.radius + 100)) {
        if (other === u || other.type !== 'hero' || f.hit.has(other.index) ||
          segmentDistance2(other.position, start, u.position) > (u.radius + other.radius) ** 2) continue;
        f.hit.add(other.index); airborne(w, other, p.pathKnockupTicks, f.source);
        w.damage(f.source, other, skillPower(f.source, p.damage, f.rank, other) + Math.floor(u.maxHp * (9 + 3 * f.rank) / 100), p.damage.type, 'spell');
      }
    }
    if (hitWall && p?.wallSlamStunTicks) {
      f.hitWall = true;
      u.stunned = Math.max(u.stunned, w.tick + controlDuration(u, p.wallSlamStunTicks));
      w.recorder?.combat?.control(f.source, u, 'stunned');
      if (w.lolRules) onImmobilize(w, f.source, u);
      if (p.wallDamage) {
        const dealt = w.damage(f.source, u, skillPower(f.source, p.wallDamage, f.rank, u), p.wallDamage.type, 'spell');
        if (dealt > 0 && f.unitTargeted && u.type === 'hero' && u.side !== f.source.side) unitSpellCallForHelp(w, f.source, u);
      }
    }
    if (hitWall || elapsed === f.ticks) {
      u.forcedMove = null; w.displaced.delete(u);
      if (!hitWall && u.hp) f.onLand?.();
    }
  }
}
