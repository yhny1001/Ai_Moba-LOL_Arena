import { RIFT_MAP_SPEC, pointInPolygon } from '@arena/protocol';
import type { Deployable, Hero, Unit } from './entities.js';
import { distance2, segmentDistance2 } from './navigation.js';
import type { RiftWorld } from './world.js';

const scale = 10000;
const minuteTicks = 1200;

function credit(h: Hero, centi: number) {
  h.visionScoreCenti += centi;
  h.visionScore = Math.round(h.visionScoreCenti / 100);
}

function distanceFromBaseWall(ward: Deployable): number {
  if (ward.baseWallDist !== undefined) return ward.baseWallDist;
  const polygon = RIFT_MAP_SPEC.bases[ward.side].highland.polygon;
  if (pointInPolygon(ward.position, polygon)) return (ward.baseWallDist = -1);
  let nearest = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    nearest = Math.min(nearest, segmentDistance2(ward.position, polygon[i]!, polygon[(i + 1) % polygon.length]!));
  }
  return (ward.baseWallDist = Math.sqrt(nearest));
}

function wardWeight(w: RiftWorld, ward: Deployable): number {
  const brush = w.nav.brushId(ward.position);
  const covers = (unit: Unit, range: number) => unit.hp > 0 &&
    distance2(ward.position, unit.position) <= range ** 2;
  const spots = (unit: Unit) => {
    if (!covers(unit, ward.visionRadius)) return false;
    const targetBrush = w.nav.brushId(unit.position);
    return targetBrush < 0 || targetBrush === brush || w.tick - unit.exposed < 20;
  };
  if (w.fog.wardDisabled(ward)) return 0;
  const enemies = w.teams[ward.side === 'blue' ? 'red' : 'blue'];
  if (enemies.some(h => spots(h) && !h.carriedBy && (h.stealth <= w.tick || h.revealedUntil > w.tick || ward.revealsStealth)) ||
      w.deployables.some(d => d.type === 'ward' && d.side !== ward.side &&
        (d.kind !== 'stealth' || ward.revealsStealth) && spots(d)) ||
      w.monsters.some(m => !m.homeSide && m.kind !== 'scuttle' && spots(m))) ward.visionLastSeen = w.tick;
  const wall = distanceFromBaseWall(ward);
  if (wall < 0) return 0;
  let redundant = 0;
  for (const turret of w.turrets) {
    if (turret.side !== ward.side || !turret.hp) continue;
    if (distance2(ward.position, turret.position) < 700 ** 2) return 0;
    if (brush < 0 && covers(turret, turret.sightRange)) redundant++;
  }
  for (const other of w.deployables) {
    if (redundant >= 3) break;
    if (other !== ward && other.side === ward.side && other.type === 'ward' && covers(other, other.visionRadius) &&
        (brush < 0 || w.nav.brushId(other.position) === brush) && !w.fog.wardDisabled(other)) redundant++;
  }
  for (const minion of w.minions) {
    if (redundant >= 3) break;
    if (minion.side === ward.side && covers(minion, minion.sightRange) &&
        (brush < 0 || w.nav.brushId(minion.position) === brush)) redundant++;
  }
  const idle = w.tick - (ward.visionLastSeen ?? ward.born ?? w.tick);
  const stale = scale - Math.round(5000 * Math.min(minuteTicks, Math.max(0, idle - minuteTicks)) / minuteTicks);
  // The allied buff camps are approximately 3000 units outside the highland wall.
  const safety = 5000 + Math.round(5000 * Math.min(3000, wall) / 3000);
  return Math.round(stale * safety * (4 - Math.min(3, redundant)) / (4 * scale));
}

export function settleWardVision(w: RiftWorld, ward: Deployable) {
  const until = Math.min(w.tick, ward.expires);
  const elapsed = until - (ward.visionSettledAt ?? ward.born ?? until);
  if (elapsed <= 0) return;
  ward.visionSettledAt = until;
  const numerator = (ward.visionRemainder ?? 0) + elapsed * wardWeight(w, ward);
  const centi = Math.floor(numerator / (12 * scale));
  ward.visionRemainder = numerator % (12 * scale);
  ward.visionAccrued = (ward.visionAccrued ?? 0) + centi;
  credit(ward.owner, centi);
}

export function clearWardVision(w: RiftWorld, ward: Deployable, killer: Hero) {
  settleWardVision(w, ward);
  killer.wardsCleared++;
  if (w.tick - (ward.born ?? w.tick) < 400 && distanceFromBaseWall(ward) >= 0 &&
      !w.turrets.some(t => t.hp && t.side === ward.side && distance2(t.position, ward.position) < 700 ** 2))
    credit(ward.owner, Math.max(0, 33 - (ward.visionAccrued ?? 0)));
  credit(killer, ward.kind === 'control' || !Number.isFinite(ward.expires) ? 150 : Math.max(0, Math.round((ward.expires - w.tick) / 12)));
}
