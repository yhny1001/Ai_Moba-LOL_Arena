import { z } from 'zod';
import { freezeData, LANES, MAP_SIZE, UNITS_PER_METER } from './ids.js';
import type { Lane, Side, Vec2 } from './ids.js';

export type Polygon = readonly Vec2[];
export interface Circle { readonly center: Vec2; readonly radius: number }
export const RIFT_MAP_ID = 'rift-v1';
export const CampKindSchema = z.enum(['blue_buff', 'red_buff', 'gromp', 'wolves', 'raptors', 'krugs']);
export const EpicMonsterSchema = z.enum(['herald', 'baron', 'elemental_dragon', 'elder_dragon', 'voidgrubs']);
export type EpicMonster = z.infer<typeof EpicMonsterSchema>;
export const DragonElementSchema = z.enum(['infernal', 'mountain', 'ocean', 'cloud', 'hextech', 'chemtech']);
export const TurretTierSchema = z.enum(['outer', 'inner', 'inhibitor', 'nexus']);
export type DragonElement = z.infer<typeof DragonElementSchema>;
export type CampKind = z.infer<typeof CampKindSchema>;
export type TurretTier = z.infer<typeof TurretTierSchema>;

const point = (x: number, y: number): Vec2 => ({ x, y });
type CoordinatePair = readonly [number, number];
const polygon = (...pairs: CoordinatePair[]): Vec2[] => pairs.map(([x, y]) => point(x, y));
export const mirrorPoint = (p: Vec2): Vec2 => point(MAP_SIZE - p.x, MAP_SIZE - p.y);
export function mirrorLane(lane: Lane): Lane { return lane === 'top' ? 'bot' : lane === 'bot' ? 'top' : 'mid'; }
function locate(p: Vec2, side: Side) { return side === 'blue' ? p : mirrorPoint(p); }
function region(vertices: Polygon, side: Side) { return vertices.map(p => locate(p, side)); }

// World lane names refer to the NW edge (top), diagonal (mid), and SE edge (bot).
// Both halves end on x + y = MAP_SIZE. A half turn exchanges the two outer lanes.
const nexus = point(1620, 1620);
const blueHalf: Record<Lane, Vec2[]> = {
  top: [nexus, ...polygon([1350, 2850], [1350, 4580], [1350, 7400], [1180, 11250], [1350, 12520], [1720, 13380], [2180, 13820])],
  mid: [nexus, ...polygon([2750, 2750], [3940, 3940], [5260, 5260], [6600, 6600], [8000, 8000])],
  bot: [nexus, ...polygon([2850, 1350], [4580, 1350], [7400, 1350], [11250, 1180], [12520, 1350], [13380, 1720], [13820, 2180])],
};
function laneSpec(lane: Lane) {
  const other = blueHalf[mirrorLane(lane)];
  return { width: lane === 'mid' ? 1320 : 1220,
    waypoints: [...blueHalf[lane], ...other.slice(0, -1).reverse().map(mirrorPoint)] };
}

type SiteBase = { id: string; side: Side; position: Vec2 };
export type StructureSite = SiteBase & (
  | { kind: 'turret'; lane: Lane; tier: Exclude<TurretTier, 'nexus'> }
  | { kind: 'turret'; lane: null; tier: 'nexus' }
  | { kind: 'inhibitor'; lane: Lane }
  | { kind: 'nexus'; lane: null }
);
const towerPositions = {
  top: { outer: point(1180, 11250), inner: point(1350, 7400), inhibitor: point(1350, 4580) },
  mid: { outer: point(6550, 6680), inner: point(5260, 5260), inhibitor: point(3940, 3940) },
  bot: { outer: point(11250, 1180), inner: point(7400, 1350), inhibitor: point(4580, 1350) },
};
const inhibitors = { top: point(1350, 3780), mid: point(3420, 3420), bot: point(3780, 1350) };
function buildStructures(side: Side): StructureSite[] {
  const sites: StructureSite[] = [{ kind: 'nexus', lane: null, id: side + '-nexus', side, position: locate(nexus, side) }];
  for (const originLane of LANES) {
    const lane = side === 'blue' ? originLane : mirrorLane(originLane);
    for (const tier of ['outer', 'inner', 'inhibitor'] as const) {
      sites.push({ kind: 'turret', tier, lane, id: [side, lane, tier].join('-'), side,
        position: locate(towerPositions[originLane][tier], side) });
    }
    sites.push({ kind: 'inhibitor', lane, id: side + '-' + lane + '-crystal', side, position: locate(inhibitors[originLane], side) });
  }
  for (const [i, p] of [point(1950, 2380), point(2380, 1950)].entries()) {
    sites.push({ kind: 'turret', tier: 'nexus', lane: null, id: side + '-gate-' + (i + 1), side, position: locate(p, side) });
  }
  return sites;
}

const campPositions: Record<CampKind, Vec2> = {
  blue_buff: point(3800, 7600), gromp: point(2500, 8550), wolves: point(4100, 6050),
  red_buff: point(7550, 3750), raptors: point(6550, 4550), krugs: point(8950, 2450),
};
function buildCamps(side: Side) {
  return CampKindSchema.options.map(kind => ({
    id: side + '-' + kind, kind, side, position: locate(campPositions[kind], side), leashRadius: 650,
  }));
}

const brushSeeds = [
  ['river-mouth', 'river', polygon([5800, 9600], [6030, 9890], [6600, 9570], [6360, 9340])],
  ['river-bank', 'river', polygon([8840, 6510], [9060, 6760], [9550, 6400], [9290, 6180])],
  ['upper-tri', 'tri', polygon([2020, 11820], [2640, 11660], [2140, 11080])],
  ['lower-tri', 'tri', polygon([10350, 2030], [10950, 1950], [10680, 2520])],
  ['side-1', 'side', polygon([330, 12440], [590, 12550], [850, 13350], [570, 13250])],
  ['side-2', 'side', polygon([1130, 14270], [1350, 14050], [1950, 14650], [1730, 14870])],
  ['side-3', 'side', polygon([2650, 15150], [2750, 15430], [3560, 15670], [3450, 15410])],
  ['blue-grove', 'jungle', polygon([2950, 7230], [3450, 7140], [3510, 7430], [3040, 7550])],
  ['wolf-grove', 'jungle', polygon([3450, 5600], [3920, 5520], [3970, 5720], [3570, 5830])],
  ['red-grove', 'jungle', polygon([7800, 3150], [8160, 3280], [8040, 3570], [7600, 3430])],
  ['raptor-grove', 'jungle', polygon([6680, 5080], [7180, 5030], [7210, 5290], [6850, 5420])],
] as const;
const rockSeeds = [
  ['blue-ridge', polygon([3100, 8000], [3400, 7860], [4100, 8290], [4000, 8640], [3430, 8510])],
  ['wolf-ridge', polygon([2550, 6100], [2930, 6020], [3540, 6500], [3310, 6890], [2660, 6620])],
  ['gromp-ridge', polygon([2020, 8950], [2320, 8880], [2840, 9570], [2470, 9790])],
  ['upper-river-bank', polygon([2720, 10720], [3110, 10140], [3420, 10280], [3210, 10950])],
  ['red-ridge', polygon([7850, 4080], [8200, 3700], [8650, 3900], [8420, 4430], [8040, 4520])],
  ['raptor-ridge', polygon([5950, 3460], [6180, 3250], [6880, 3570], [6780, 3900], [6300, 3820])],
  ['krug-ridge', polygon([8770, 2900], [9450, 2620], [9740, 2840], [9360, 3150], [8860, 3220])],
  ['lower-river-bank', polygon([9850, 3300], [10310, 2820], [10630, 3060], [10150, 3540])],
  // Baron pit at ~64% of the NW half-river, recessed NE into Red's top-jungle bank: C-wall wraps NW -> N -> NE -> ESE, mouth opens SSW/SE to river.
  ['pit-back', polygon([4665, 13125], [5020, 12775], [5130, 12305], [4970, 11845], [4845, 11955], [4955, 12315], [4865, 12690], [4580, 12970])],
  ['pit-rim', polygon([4665, 13125], [4175, 13225], [3720, 13055], [3425, 12650], [3585, 12585], [3825, 12915], [4190, 13050], [4580, 12970])],
] as const;
const highland = polygon([240, 820], [820, 240], [4620, 240], [4620, 1850], [4380, 3080], [4020, 4020], [3080, 4380], [1850, 4620], [240, 4620]);
const islandHalf = polygon([0, 900], [900, 0], [15100, 0], [16000, 900]);
const bankHalf = polygon([0, 15100], [3800, 11350], [7000, 8140], [11650, 3420], [15100, 0]);
const nwPit: Circle = { center: point(4250, 12350), radius: 730 };
const crabPath = polygon([4850, 11150], [5380, 10620], [5910, 10090]);
const crabZone = polygon([4520, 11120], [4880, 11480], [6240, 10120], [5880, 9760]);
function base(side: Side) {
  return { highland: { polygon: region(highland, side), elevation: 240 },
    fountain: { center: locate(nexus, side), radius: 560 }, nexusId: side + '-nexus' };
}

export const RIFT_MAP_SPEC = freezeData({
  id: RIFT_MAP_ID, width: MAP_SIZE, height: MAP_SIZE, unitsPerMeter: UNITS_PER_METER,
  center: point(MAP_SIZE / 2, MAP_SIZE / 2),
  lowland: { polygon: [...islandHalf, ...islandHalf.map(mirrorPoint)], elevation: 0 },
  bases: { blue: base('blue'), red: base('red') },
  lanes: { top: laneSpec('top'), mid: laneSpec('mid'), bot: laneSpec('bot') },
  elementalSites: (['blue','red'] as const).map(side => ({
    burnedBrush: side + '-river-mouth',
    brush: region(polygon([6590,9050],[6850,9270],[7310,8880],[7070,8680]),side),
    wall: { a: locate(point(6870,8940),side), b: locate(point(7150,8760),side), width: 165 },
    wind: { center: locate(point(6970,8940),side), radius: 550 },
  })),
  river: { polygon: [...bankHalf, ...bankHalf.map(mirrorPoint)], elevation: -120 },
  pits: {
    baron: { id: 'baron-pit', ...nwPit, occupants: ['voidgrubs', 'herald', 'baron'],
      voidgrubs: polygon([-145, -90], [145, -90], [0, 145]).map((p, i) =>
        ({ id: 'voidgrub-' + (i + 1), position: point(nwPit.center.x + p.x, nwPit.center.y + p.y) })) },
    dragon: { id: 'dragon-pit', center: mirrorPoint(nwPit.center), radius: nwPit.radius, occupants: ['elemental_dragon', 'elder_dragon'] },
  },
  scuttles: [
    { id: 'upper-scuttle', polygon: crabZone, waypoints: crabPath },
    { id: 'lower-scuttle', polygon: crabZone.map(mirrorPoint), waypoints: crabPath.map(mirrorPoint) },
  ],
  structures: [...buildStructures('blue'), ...buildStructures('red')],
  camps: [...buildCamps('blue'), ...buildCamps('red')],
  brushes: (['blue', 'red'] as const).flatMap(side => brushSeeds.map(([site, kind, vertices]) =>
    ({ id: side + '-' + site, side, site, kind, polygon: region(vertices, side) }))),
  obstacles: (['blue', 'red'] as const).flatMap(side => rockSeeds.map(([site, vertices]) =>
    ({ id: side + '-' + site, side, site, polygon: region(vertices, side) }))),
} as const);
// Public geometry applied immediately when the second dragon falls.
export const ELEMENTAL_ZONES = freezeData({
  infernal: RIFT_MAP_SPEC.elementalSites.map(s => ({kind:'burned_brush' as const, polygon:RIFT_MAP_SPEC.brushes.find(b=>b.id===s.burnedBrush)!.polygon})),
  ocean: RIFT_MAP_SPEC.elementalSites.map(s => ({kind:'brush' as const, polygon:s.brush})),
  mountain: RIFT_MAP_SPEC.elementalSites.map(s => ({kind:'wall' as const, ...s.wall})),
  cloud: RIFT_MAP_SPEC.elementalSites.map(s => ({kind:'wind' as const, ...s.wind, moveSpeedBps:2000})),
  hextech: RIFT_MAP_SPEC.elementalSites.map(s => ({
    kind: 'hex_field' as const, ...s.wind, moveSpeedBps: 1200, abilityHaste: 12,
  })),
  chemtech: RIFT_MAP_SPEC.elementalSites.map(s => ({
    kind: 'chem_zone' as const, polygon: s.brush, tenacityBps: 1000, healShieldBps: 1000,
  })),
});
export type RiftMapSpec = typeof RIFT_MAP_SPEC;

function cross(a: Vec2, b: Vec2, p: Vec2): number {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}
function onSegment(p: Vec2, a: Vec2, b: Vec2): boolean {
  return cross(a, b, p) === 0 && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) &&
    p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y);
}

/** Boundaries count as inside for all containment and intersection queries. */
export function pointInCircle(p: Vec2, circle: Circle): boolean {
  return circle.radius >= 0 && (p.x - circle.center.x) ** 2 + (p.y - circle.center.y) ** 2 <= circle.radius ** 2;
}
export function pointInPolygon(p: Vec2, vertices: Polygon): boolean {
  if (vertices.length < 3) return false;
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const a = vertices[j]!, b = vertices[i]!;
    if (onSegment(p, a, b)) return true;
    if ((a.y > p.y) !== (b.y > p.y) && (cross(a, b, p) > 0) === (b.y > a.y)) inside = !inside;
  }
  return inside;
}
export function segmentsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  if (onSegment(c, a, b) || onSegment(d, a, b) || onSegment(a, c, d) || onSegment(b, c, d)) return true;
  return cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
}
export function segmentIntersectsPolygon(a: Vec2, b: Vec2, vertices: Polygon): boolean {
  return pointInPolygon(a, vertices) || pointInPolygon(b, vertices) ||
    vertices.some((v, i) => segmentsIntersect(a, b, v, vertices[(i + 1) % vertices.length]!));
}
export function segmentIntersectsObstacles(a: Vec2, b: Vec2, obstacles: readonly { polygon: Polygon }[] = RIFT_MAP_SPEC.obstacles): boolean {
  return obstacles.some(obstacle => segmentIntersectsPolygon(a, b, obstacle.polygon));
}

export interface PolylineProjection {
  readonly point: Vec2; readonly segmentIndex: number; readonly t: number; readonly distanceSquared: number;
}
/** Continuous geometric result. Round the point before storing an authoritative world position.
 * For ties (including repeated vertices), the earliest segment wins. */
export function projectPointToPolyline(p: Vec2, line: Polygon): PolylineProjection {
  const first = line[0];
  if (!first) throw new RangeError('Cannot project onto an empty polyline');
  let best = { point: first, segmentIndex: 0, t: 0, distanceSquared: (p.x - first.x) ** 2 + (p.y - first.y) ** 2 };
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!, dx = b.x - a.x, dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared));
    const projected = point(a.x + t * dx, a.y + t * dy);
    const distanceSquared = (p.x - projected.x) ** 2 + (p.y - projected.y) ** 2;
    if (distanceSquared < best.distanceSquared) best = { point: projected, segmentIndex: i - 1, t, distanceSquared };
  }
  return best;
}
