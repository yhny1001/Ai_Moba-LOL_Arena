import { describe, expect, it } from 'vitest';
import {
  LANES, MAP_SIZE, mirrorLane, mirrorPoint, pointInCircle, pointInPolygon, projectPointToPolyline,
  RIFT_MAP_SPEC as map, segmentIntersectsObstacles, segmentIntersectsPolygon, segmentsIntersect, SIDES, UNITS_PER_METER,
} from '../src/index.js';
import type { Polygon, Vec2 } from '../src/index.js';

function assertMirror(blue: Vec2, red: Vec2) {
  expect(blue.x + red.x - MAP_SIZE).toBe(0);
  expect(blue.y + red.y - MAP_SIZE).toBe(0);
  expect(mirrorPoint(red)).toEqual(blue);
}
function assertMirroredPolygon(blue: Polygon, red: Polygon) {
  expect(red).toHaveLength(blue.length);
  blue.forEach((p, i) => assertMirror(p, red[i]!));
}
const p = (x: number, y: number) => ({ x, y });

describe('authoritative SW/NE rift', () => {
  it('fixes size, units, bases, highland, lowland and river', () => {
    expect([map.width, map.height, UNITS_PER_METER]).toEqual([16000, 16000, 1000]);
    expect(map.center).toEqual(p(8000, 8000));
    expect(map.bases.blue.fountain.center).toEqual(p(1620, 1620));
    expect(map.bases.red.fountain.center).toEqual(p(14380, 14380));
    expect(map.bases.blue.fountain.radius).toBe(560);
    assertMirror(map.bases.blue.fountain.center, map.bases.red.fountain.center);
    expect(map.bases.blue.fountain.radius).toBe(map.bases.red.fountain.radius);
    assertMirroredPolygon(map.bases.blue.highland.polygon, map.bases.red.highland.polygon);
    for (const region of [map.river, map.lowland]) {
      const half = region.polygon.length / 2;
      assertMirroredPolygon(region.polygon.slice(0, half), region.polygon.slice(half));
      expect(pointInPolygon(map.center, region.polygon)).toBe(true);
    }
    expect(map.river.elevation).toBeLessThan(map.lowland.elevation);
    for (const side of SIDES) {
      const base = map.bases[side];
      expect(pointInPolygon(base.fountain.center, base.highland.polygon)).toBe(true);
      expect(base.highland.elevation).toBeGreaterThan(map.lowland.elevation);
    }
    expect(Object.isFrozen(map.lanes.top.waypoints[0])).toBe(true);
  });

  it('pairs each of the 11 turrets, 3 inhibitors, nexus and 6 distinct jungle camps per side', () => {
    for (const side of SIDES) {
      const sites = map.structures.filter(s => s.side === side);
      expect(sites.filter(s => s.kind === 'turret')).toHaveLength(11);
      expect(sites.filter(s => s.kind === 'turret' && s.tier === 'nexus')).toHaveLength(2);
      expect(sites.filter(s => s.kind === 'inhibitor')).toHaveLength(3);
      expect(sites.filter(s => s.kind === 'nexus').map(s => s.position)).toEqual([map.bases[side].fountain.center]);
      for (const lane of LANES) {
        expect(sites.filter(s => s.kind === 'turret' && s.lane === lane).map(s => s.kind === 'turret' && s.tier).sort())
          .toEqual(['inhibitor', 'inner', 'outer']);
        expect(sites.filter(s => s.kind === 'inhibitor' && s.lane === lane)).toHaveLength(1);
      }
      expect(map.camps.filter(c => c.side === side).map(c => c.kind).sort()).toEqual(['blue_buff', 'gromp', 'krugs', 'raptors', 'red_buff', 'wolves']);
    }
    for (const blue of map.structures.filter(s => s.side === 'blue')) {
      const twins = map.structures.filter(s => s.side === 'red' && s.kind === blue.kind &&
        s.lane === (blue.lane ? mirrorLane(blue.lane) : null) &&
        (blue.kind !== 'turret' || (s.kind === 'turret' && s.tier === blue.tier)) &&
        s.position.x === MAP_SIZE - blue.position.x);
      expect(twins).toHaveLength(1);
      assertMirror(blue.position, twins[0]!.position);
    }
    for (const blue of map.camps.filter(c => c.side === 'blue')) {
      const red = map.camps.find(c => c.side === 'red' && c.kind === blue.kind)!;
      assertMirror(blue.position, red.position);
      expect(red.leashRadius).toBe(blue.leashRadius);
    }
  });

  it('places the epic pits on the correct river sides and mirrors both crab patrols', () => {
    const { baron, dragon } = map.pits;
    expect(baron.center).toEqual(p(4250, 12350)); expect(baron.center.x).toBeLessThan(baron.center.y);
    expect(dragon.center).toEqual(p(11750, 3650)); expect(dragon.center.x).toBeGreaterThan(dragon.center.y);
    expect(baron.center.x + baron.center.y).toBeGreaterThan(MAP_SIZE);
    expect(dragon.center.x + dragon.center.y).toBeLessThan(MAP_SIZE);
    expect(baron.occupants).toEqual(['voidgrubs', 'herald', 'baron']); expect(dragon.occupants).toEqual(['elemental_dragon', 'elder_dragon']);
    assertMirror(baron.center, dragon.center);
    expect(baron.radius).toBe(dragon.radius);
    for (const pit of [baron, dragon]) expect(pointInPolygon(pit.center, map.river.polygon)).toBe(true);
    // Baron opens SSW/SE toward River (Blue direct entry) while C-wall blocks Red top jungle & Top lane.
    expect(segmentIntersectsObstacles(p(3900, 11500), baron.center)).toBe(false);
    expect(segmentIntersectsObstacles(p(4750, 11450), baron.center)).toBe(false);
    expect(segmentIntersectsObstacles(p(8450, 12250), baron.center)).toBe(true);
    expect(segmentIntersectsObstacles(p(3480, 14650), baron.center)).toBe(true);
    // Dragon opens NNE/NW toward River (Red direct entry) while mirrored C-wall blocks Blue bot jungle & Bot lane.
    expect(segmentIntersectsObstacles(p(12100, 4500), dragon.center)).toBe(false);
    expect(segmentIntersectsObstacles(p(11250, 4550), dragon.center)).toBe(false);
    expect(segmentIntersectsObstacles(p(7550, 3750), dragon.center)).toBe(true);
    expect(segmentIntersectsObstacles(p(12520, 1350), dragon.center)).toBe(true);
    // Chamfered outer side-lane corners keep T1-to-T1 walking distance around ~5,700 units instead of 8,700.
    const topWps = map.lanes.top.waypoints;
    const t1Blue = topWps.findIndex(pt => pt.x === 1180 && pt.y === 11250);
    const t1Red = topWps.findIndex(pt => pt.x === 4750 && pt.y === 14820);
    let t1Length = 0;
    for (let i = t1Blue; i < t1Red; i++) t1Length += Math.hypot(topWps[i + 1]!.x - topWps[i]!.x, topWps[i + 1]!.y - topWps[i]!.y);
    expect(t1Length).toBeGreaterThan(5400);
    expect(t1Length).toBeLessThan(6100);
    const [upper, lower] = map.scuttles;
    assertMirroredPolygon(upper.polygon, lower.polygon);
    assertMirroredPolygon(upper.waypoints, lower.waypoints);
    for (const crab of map.scuttles) for (const wp of crab.waypoints) {
      expect(pointInPolygon(wp, crab.polygon)).toBe(true);
      expect(pointInPolygon(wp, map.river.polygon)).toBe(true);
    }
  });

  it('mirrors every named brush and wall vertex and keeps sites inside the island', () => {
    const regions = [...map.brushes, ...map.obstacles];
    for (const blue of regions.filter(r => r.side === 'blue')) {
      const twin = regions.filter(r => r.site === blue.site && r.side === 'red');
      expect(twin).toHaveLength(1);
      assertMirroredPolygon(blue.polygon, twin[0]!.polygon);
    }
    for (const side of SIDES) {
      const brush = map.brushes.filter(b => b.side === side);
      expect(brush.filter(b => b.kind === 'side')).toHaveLength(3);
      for (const kind of ['tri', 'jungle', 'river']) expect(brush.some(b => b.kind === kind)).toBe(true);
    }
    const ids = [...regions, ...map.camps, ...map.structures, ...map.scuttles, map.pits.baron, map.pits.dragon].map(e => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const poly of [...regions.map(r => r.polygon), map.river.polygon, ...SIDES.map(s => map.bases[s].highland.polygon)]) {
      expect(poly.length).toBeGreaterThanOrEqual(3);
      for (const pt of poly) expect(pointInPolygon(pt, map.lowland.polygon)).toBe(true);
    }
    for (const site of [...map.camps, ...map.structures]) {
      expect(pointInPolygon(site.position, map.lowland.polygon)).toBe(true);
      expect(segmentIntersectsObstacles(site.position, site.position)).toBe(false);
    }
  });

  it.each(LANES)('mirrors every %s waypoint in reverse and clears the full road width for walls and brushes', lane => {
    const road = map.lanes[lane], twin = map.lanes[mirrorLane(lane)];
    expect(road.width).toBe(lane === 'mid' ? 1320 : 1220);
    expect(road.waypoints[0]).toEqual(map.bases.blue.fountain.center);
    expect(road.waypoints.at(-1)).toEqual(map.bases.red.fountain.center);
    expect(twin.width).toBe(road.width);
    assertMirroredPolygon(road.waypoints, [...twin.waypoints].reverse());
    for (const [i, a] of road.waypoints.slice(0, -1).entries()) {
      const b = road.waypoints[i + 1]!;
      expect(segmentIntersectsObstacles(a, b)).toBe(false);
      for (const region of [...map.obstacles, ...map.brushes]) {
        for (const [j, v] of region.polygon.entries()) {
          const edge = [v, region.polygon[(j + 1) % region.polygon.length]!];
          for (const distance of [projectPointToPolyline(v, [a, b]), projectPointToPolyline(a, edge), projectPointToPolyline(b, edge)])
            expect(distance.distanceSquared).toBeGreaterThan((road.width / 2) ** 2);
        }
      }
    }
  });
});

describe('pure geometry, closed boundaries', () => {
  const concave = [p(0, 0), p(4, 0), p(4, 2), p(2, 2), p(2, 4), p(0, 4)];
  it('handles winding, edge/vertex hits and the missing concave quadrant', () => {
    for (const vertices of [concave, [...concave].reverse()]) {
      for (const pt of [p(0, 0), p(3, 2), p(1, 3)]) expect(pointInPolygon(pt, vertices)).toBe(true);
      expect(pointInPolygon(p(3, 3), vertices)).toBe(false);
    }
    expect(pointInCircle(p(3, 4), { center: p(0, 0), radius: 5 })).toBe(true);
    expect(pointInCircle(p(4, 4), { center: p(0, 0), radius: 5 })).toBe(false);
    expect(pointInPolygon(p(0, 0), [])).toBe(false);
  });
  it('detects containment, tangency, collinear overlap and point segments', () => {
    expect(segmentIntersectsPolygon(p(1, 1), p(2, 1), concave)).toBe(true);
    expect(segmentIntersectsPolygon(p(-2, 0), p(0, 0), concave)).toBe(true);
    expect(segmentIntersectsPolygon(p(3, 3), p(5, 5), concave)).toBe(false);
    expect(segmentsIntersect(p(0, 0), p(0, 5), p(0, 3), p(0, 8))).toBe(true);
    expect(segmentsIntersect(p(0, 0), p(0, 1), p(0, 3), p(0, 8))).toBe(false);
    expect(segmentsIntersect(p(1, 1), p(1, 1), p(0, 0), p(2, 2))).toBe(true);
    expect(segmentsIntersect(p(1, 1), p(3, 3), p(1, 3), p(3, 1))).toBe(true);
  });
  it('projects onto the nearest finite segment with stable ties and zero-length handling', () => {
    const path = [p(0, 0), p(4, 0), p(4, 4)];
    expect(projectPointToPolyline(p(5, 3), path)).toEqual({ point: p(4, 3), segmentIndex: 1, t: 0.75, distanceSquared: 1 });
    expect(projectPointToPolyline(p(4, 0), path).segmentIndex).toBe(0);
    expect(projectPointToPolyline(p(-1, 0), path).point).toEqual(p(0, 0));
    expect(projectPointToPolyline(p(2, 0), [p(0, 0), p(0, 0), p(4, 0)]).segmentIndex).toBe(1);
    expect(projectPointToPolyline(p(1, 1), [p(0, 0)]).distanceSquared).toBe(2);
    expect(() => projectPointToPolyline(p(0, 0), [])).toThrow(RangeError);
  });
});
