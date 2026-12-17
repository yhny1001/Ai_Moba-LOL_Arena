import { LANES, projectPointToPolyline, RIFT_MAP_SPEC as map, sideOf, type Lane, type Side, type Vec2 } from '@arena/protocol';
import type { ReplayIndex } from '../services/replayIndex.js';
import { recentlyFighting } from './timeline.js';

type LaneUnit = Vec2 & { side: Side; hero: boolean; active: boolean };
const distanceSquared = (a: Vec2, b: Vec2) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const fountains = [map.bases.blue.fountain, map.bases.red.fountain];

function onLane(p: Vec2, lane: Lane) {
  const road = map.lanes[lane];
  const offset = projectPointToPolyline(p, road.waypoints).distanceSquared;
  // Include the two shoulders of the road so a sidestepping laner stays in the shot.
  return offset <= road.width ** 2 && LANES.every(other => other === lane ||
    offset <= projectPointToPolyline(p, map.lanes[other].waypoints).distanceSquared);
}

/** Resolve a spectator cut once, against the playhead at the instant of the click. */
export function laneFocusPosition(index: ReplayIndex, lane: Lane, tick: number): Vec2 {
  const frame = index.frame(tick), units: LaneUnit[] = [];
  for (const i of index.entitiesInFrame(frame)) {
    const state = frame[i], entity = index.replay.entities[i];
    if (!state?.hp || state.pose === 'dead' || !entity || (entity.kind !== 'hero' && entity.kind !== 'minion')) continue;
    if (fountains.some(fountain => distanceSquared(state, fountain.center) <= fountain.radius ** 2)) continue;
    if (entity.kind === 'hero') {
      if (onLane(state, lane)) units.push({ x: state.x, y: state.y, side: sideOf(entity.seatId), hero: true,
        active: recentlyFighting(index, entity.seatId, state, tick) });
    } else if (entity.lane === lane) {
      units.push({ x: state.x, y: state.y, side: entity.side, hero: false, active: state.pose === 'attack' });
    }
  }

  const road = map.lanes[lane].waypoints;
  const crossing = road[Math.floor(road.length / 2)]!;
  let focus = crossing, bestScore = -1, bestDistance = Infinity;
  // Score a local group around each possible subject. Reinforcements walking up the
  // same lane should not drag the camera away from the two fronts that are trading.
  const reachSquared = (1.7 * map.unitsPerMeter) ** 2;
  for (const anchor of units) {
    let blue = 0, red = 0, heroes = 0, active = 0;
    let x = 0, y = 0, weight = 0;
    for (const unit of units) {
      if (distanceSquared(anchor, unit) > reachSquared) continue;
      if (unit.side === 'blue') blue++; else red++;
      if (unit.hero) heroes++;
      if (unit.active) active++;
      const w = unit.hero ? 3 : 1;
      x += w * unit.x;
      y += w * unit.y;
      weight += w;
    }
    const contested = blue > 0 && red > 0;
    const score = (contested ? 64 : 0) + heroes * 4 + Math.min(6, active) * 2 +
      Math.min(4, blue, red) + Math.min(8, blue + red) * .25;
    const candidate = { x: x / weight, y: y / weight };
    const fromCrossing = distanceSquared(candidate, crossing);
    if (score > bestScore || (score === bestScore && fromCrossing < bestDistance)) {
      focus = candidate;
      bestScore = score;
      bestDistance = fromCrossing;
    }
  }
  return focus;
}
