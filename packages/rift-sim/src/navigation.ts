import { ELEMENTAL_ZONES, MAP_SIZE, RIFT_MAP_SPEC, pointInPolygon } from '@arena/protocol';
import type { DragonElement, NavHelper, Side, Vec2 } from '@arena/protocol';

export function distance2(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x, dy = a.y - b.y;
  return dx * dx + dy * dy;
}
export function coordinate(v: number): number {
  const r = Math.round(v) | 0;
  return r <= 0 ? 0 : r >= MAP_SIZE ? MAP_SIZE : r;
}
export const point = (x: number, y: number) => ({ x: coordinate(x), y: coordinate(y) });
/** Distance along a unit ray to the first map edge. A parallel axis never limits travel. */
export function mapEdgeDistance(from: Vec2, dx: number, dy: number) {
  return Math.min(
    dx ? ((dx > 0 ? MAP_SIZE : 0) - from.x) / dx : Infinity,
    dy ? ((dy > 0 ? MAP_SIZE : 0) - from.y) / dy : Infinity,
  );
}
export function toward(a: Vec2, b: Vec2, amount: number) {
  const dx = b.x - a.x, dy = b.y - a.y, length = Math.sqrt(dx * dx + dy * dy) || 1;
  return point(a.x + dx * amount / length, a.y + dy * amount / length);
}
export function segmentDistance2(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return (p.x - a.x - dx * t) ** 2 + (p.y - a.y - dy * t) ** 2;
}
/** Earliest fraction along a moving point's segment that enters a capsule, including both round caps. */
export function capsuleEntry(from: Vec2, to: Vec2, a: Vec2, b: Vec2, radius: number): number {
  if (segmentDistance2(from, a, b) <= radius * radius) return 0;
  const vx = to.x - from.x, vy = to.y - from.y, speed2 = vx * vx + vy * vy;
  if (!speed2) return Infinity;
  let first = Infinity;
  for (const cap of [a,b]) {
    const dx = from.x - cap.x, dy = from.y - cap.y, projection = dx * vx + dy * vy;
    const disc = projection * projection - speed2 * (dx * dx + dy * dy - radius * radius);
    if (disc < 0) continue;
    const t = (-projection - Math.sqrt(disc)) / speed2;
    if (t >= 0 && t <= 1) first = Math.min(first,t);
  }
  const ex = b.x-a.x, ey = b.y-a.y, edge2 = ex*ex + ey*ey, crossSpeed = vx*ey - vy*ex;
  if (crossSpeed) {
    const cross = (from.x-a.x)*ey - (from.y-a.y)*ex, width = radius * Math.sqrt(edge2);
    for (const offset of [-width,width]) {
      const t = (offset - cross) / crossSpeed;
      if (t < 0 || t > 1 || t >= first) continue;
      const along = (from.x + t*vx - a.x)*ex + (from.y + t*vy - a.y)*ey;
      if (along >= 0 && along <= edge2) first = t;
    }
  }
  return first;
}
const N = 256, CELL = MAP_SIZE / N;
export const OBSTACLE_CLEARANCE = 60;
const axis = (v: number) => v <= 0 ? 0 : v >= MAP_SIZE ? N - 1 : (v / CELL) | 0;
export const cellOf = (p: Vec2) => axis(p.y) * N + axis(p.x);
export function pointHitsObstacle(p: Vec2, polygon: readonly Vec2[], clearance = OBSTACLE_CLEARANCE): boolean {
  if (pointInPolygon(p, polygon)) return true;
  if (clearance <= 0) return false;
  const r2 = clearance * clearance;
  for (let i = 0; i < polygon.length; i++) {
    if (segmentDistance2(p, polygon[i]!, polygon[(i + 1) % polygon.length]!) <= r2) return true;
  }
  return false;
}
function raster(polygon: readonly Vec2[], grid: Uint8Array | Int8Array, value: number) {
  const xs = polygon.map(v => v.x), ys = polygon.map(v => v.y);
  const left = axis(Math.min(...xs)), right = axis(Math.max(...xs));
  const bottom = axis(Math.min(...ys)), top = axis(Math.max(...ys));
  for (let y = bottom; y <= top; y++) for (let x = left; x <= right; x++) {
    if (pointInPolygon({ x: (x + 0.5) * CELL, y: (y + 0.5) * CELL }, polygon)) grid[y * N + x] = value;
  }
}
function rasterObstacle(polygon: readonly Vec2[], grid: Uint8Array, clearance: number) {
  const xs = polygon.map(v => v.x), ys = polygon.map(v => v.y);
  const left = axis(Math.min(...xs) - clearance), right = axis(Math.max(...xs) + clearance);
  const bottom = axis(Math.min(...ys) - clearance), top = axis(Math.max(...ys) + clearance);
  for (let y = bottom; y <= top; y++) for (let x = left; x <= right; x++) {
    if (pointHitsObstacle({ x: (x + 0.5) * CELL, y: (y + 0.5) * CELL }, polygon, clearance)) grid[y * N + x] = 0;
  }
}
function bake() {
  const walkable = new Uint8Array(N * N), solid = new Uint8Array(N * N).fill(1), brush = new Int8Array(N * N).fill(-1);
  const blockedPrefix = new Uint32Array((N + 1) ** 2);
  raster(RIFT_MAP_SPEC.lowland.polygon, walkable, 1);
  for (let i = 0; i < N * N; i++) if (walkable[i]) solid[i] = 0;
  for (const obstacle of RIFT_MAP_SPEC.obstacles) {
    rasterObstacle(obstacle.polygon, walkable, OBSTACLE_CLEARANCE);
    raster(obstacle.polygon, solid, 1);
  }
  RIFT_MAP_SPEC.brushes.forEach((b, i) => raster(b.polygon, brush, i));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x;
    const j = (y + 1) * (N + 1) + x + 1;
    blockedPrefix[j] = 1 - walkable[i]! + blockedPrefix[j - 1]! + blockedPrefix[j - N - 1]! - blockedPrefix[j - N - 2]!;
  }
  return { width: N, height: N, walkable, solid, brush, blockedPrefix };
}
let baked: ReturnType<typeof bake> | undefined;
export function getBakedRiftMap() { return baked ??= bake(); }

const coarse = 64, spacing = MAP_SIZE / coarse;
const coarseIndex = (p: Vec2) => Math.min(63, Math.floor(p.y / spacing)) * coarse + Math.min(63, Math.floor(p.x / spacing));
const center = (i: number) => point(((i % coarse) + 0.5) * spacing, (Math.floor(i / coarse) + 0.5) * spacing);
const centers = Array.from({ length: coarse ** 2 }, (_, i) => Object.freeze(center(i)));
const adjacent = Array.from({ length: coarse ** 2 }, (_, id) => {
  const list: { id: number; cost: number }[] = [];
  for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
    const nx = id % coarse + x, ny = Math.floor(id / coarse) + y;
    if ((x || y) && nx >= 0 && nx < coarse && ny >= 0 && ny < coarse) list.push({ id: ny * coarse + nx, cost: x && y ? 354 : 250 });
  }
  return list;
});
let staticEdges: typeof adjacent | undefined;
export class RiftNavigation implements NavHelper {
  constructor(private readonly fineEntrances = false) {}
  readonly terrain = getBakedRiftMap();
  private readonly walkable = this.terrain.walkable;
  private readonly solid = this.terrain.solid;
  private readonly blockedPrefix = this.terrain.blockedPrefix;
  private readonly walls = new Uint16Array(N * N);
  private readonly wallBounds = new Map<readonly number[], { x0: number; y0: number; x1: number; y1: number }>();
  private wallCount = 0;
  private sideNavigation: Partial<Record<Side, RiftNavigation>> | undefined;
  private readonly brushCircles = new Map<string, { center: Vec2; radius: number; group: number }>();
  hasTemporaryBrush = false;
  addBrush(id: string, center: Vec2, radius: number) {
    this.brushCircles.set(id, { center: { ...center }, radius, group: 0 });
    this.hasTemporaryBrush = true;
    this.connectBrushes();
  }
  removeBrush(id: string) {
    if (this.brushCircles.delete(id)) {
      this.hasTemporaryBrush = this.brushCircles.size > 0;
      this.connectBrushes();
    }
  }
  private connectBrushes() {
    const circles = [...this.brushCircles.values()];
    const groups = circles.map((_c, index) => index);
    for (let i = 0; i < circles.length; i++) {
      const c = circles[i]!;
      for (let j = 0; j < i; j++) {
        const other = circles[j]!;
        if (distance2(c.center, other.center) > (c.radius + other.radius) ** 2) continue;
        const previous = groups[i]!, joined = groups[j]!;
        for (let k = 0; k <= i; k++) if (groups[k] === previous) groups[k] = joined;
      }
    }
    const ids = new Map<number, number>();
    for (let i = 0; i < circles.length; i++) {
      const c = circles[i]!, group = groups[i]!;
      let identity = ids.get(group) ?? (256 + group);
      for (let y = axis(c.center.y - c.radius); y <= axis(c.center.y + c.radius); y++) {
        for (let x = axis(c.center.x - c.radius); x <= axis(c.center.x + c.radius); x++) {
          const natural = this.brush[(y << 8) + x]!;
          if (natural >= 0 && distance2(c.center, { x: (x + .5) * CELL, y: (y + .5) * CELL }) <= c.radius ** 2)
            identity = Math.min(identity, natural);
        }
      }
      ids.set(group, identity);
    }
    circles.forEach((c, index) => { c.group = ids.get(groups[index]!)!; });
  }
  forSide(side: Side | null): RiftNavigation {
    return this.sideNavigation === undefined || side === null ? this : (this.sideNavigation[side] ?? this);
  }
  addTeamWall(side: Side, a: Vec2, b: Vec2, width: number): number[] {
    this.sideNavigation ??= {};
    let nav = this.sideNavigation[side];
    if (!nav) {
      nav = new RiftNavigation(this.fineEntrances);
      nav.walls.set(this.walls);
      for (const [cells, bounds] of this.wallBounds) nav.wallBounds.set(cells, bounds);
      nav.wallCount = this.wallCount;
      nav.revision = this.revision;
      this.sideNavigation[side] = nav;
    }
    return nav.addWall(a, b, width);
  }
  removeTeamWall(side: Side, cells: readonly number[]) { this.sideNavigation?.[side]?.removeWall(cells); }
  private readonly routes = new Map<number, readonly Vec2[]>();
  private readonly approaches = new Map<number, (readonly Vec2[])[]>();
  private readonly parents = new Int16Array(coarse ** 2);
  private readonly costs = new Float64Array(coarse ** 2);
  private readonly visited = new Int32Array(coarse ** 2);
  private readonly closed = new Int32Array(coarse ** 2);
  private readonly heap: number[] = [];
  private readonly priorities: number[] = [];
  private search = 0;
  revision = 0;
  brush = this.terrain.brush;
  private element?: DragonElement;
  hextechField(p: Vec2) {
    if (this.element === 'hextech') return ELEMENTAL_ZONES.hextech.find(z => distance2(p, z.center) <= z.radius ** 2);
  }
  chemtechZone(p: Vec2) {
    if (this.element === 'chemtech') return ELEMENTAL_ZONES.chemtech.find(z => pointInPolygon(p, z.polygon));
  }
  transform(element: DragonElement) {
    this.element = element;
    if (element === 'mountain') {
      for (const wall of ELEMENTAL_ZONES.mountain) this.addWall(wall.a,wall.b,wall.width);
    } else if (element === 'ocean' || element === 'chemtech' || element === 'infernal') {
      this.brush = this.terrain.brush.slice();
      for (const [index,site] of RIFT_MAP_SPEC.elementalSites.entries()) {
        const burned = RIFT_MAP_SPEC.brushes.findIndex(b => b.id === site.burnedBrush);
        if (element !== 'infernal') raster(ELEMENTAL_ZONES[element][index]!.polygon, this.brush, RIFT_MAP_SPEC.brushes.length + index);
        else for (let i=0; i<this.brush.length; i++) if (this.brush[i] === burned) this.brush[i] = -1;
      }
      if (this.hasTemporaryBrush) this.connectBrushes();
    }
  }
  brushId(p: Vec2): number {
    const x = p.x <= 0 ? 0 : p.x >= MAP_SIZE ? 255 : (p.x / CELL) | 0;
    const y = p.y <= 0 ? 0 : p.y >= MAP_SIZE ? 255 : (p.y / CELL) | 0;
    if (this.brushCircles.size) for (const c of this.brushCircles.values()) if (distance2(p, c.center) <= c.radius ** 2) return c.group;
    return this.brush[(y << 8) + x]!;
  }
  /** Push an occupant of a newly raised wall to the closest open cell in the first open ring. */
  outsideWall(from: Vec2): Vec2 {
    const x = axis(from.x), y = axis(from.y);
    const orientation = from.x < RIFT_MAP_SPEC.center.x ? 1 : -1;
    for (let ring = 1; ring < N; ring++) {
      let nearest: Vec2 | undefined, best = Infinity;
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dy = -ring; dy <= ring; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const nx = x + orientation * dx, ny = y + orientation * dy;
          if (nx < 0 || nx >= N || ny < 0 || ny >= N) continue;
          const cx = coordinate((nx + 0.5) * CELL), cy = coordinate((ny + 0.5) * CELL);
          if (!this.walkableXY(cx, cy)) continue;
          const distance = (from.x - cx) ** 2 + (from.y - cy) ** 2;
          if (distance < best) { nearest = { x: cx, y: cy }; best = distance; }
        }
      }
      if (nearest) return nearest;
    }
    throw new Error('Rift has no walkable terrain');
  }
  isBrush(p: Vec2): boolean { return this.brushId(p) >= 0; }
  isWalkable(p: Vec2): boolean {
    const x = p.x, y = p.y;
    if (x < 0 || y < 0 || x > MAP_SIZE || y > MAP_SIZE) return false;
    const i = ((y >= MAP_SIZE ? 255 : (y / CELL) | 0) << 8) + (x >= MAP_SIZE ? 255 : (x / CELL) | 0);
    return this.walkable[i] !== 0 && (this.wallCount === 0 || this.walls[i] === 0);
  }
  walkableXY(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x > MAP_SIZE || y > MAP_SIZE) return false;
    const i = ((y >= MAP_SIZE ? 255 : (y / CELL) | 0) << 8) + (x >= MAP_SIZE ? 255 : (x / CELL) | 0);
    return this.walkable[i] !== 0 && (this.wallCount === 0 || this.walls[i] === 0);
  }
  /** Every rounded step between the two integer endpoints stays in this open rectangle. */
  openRectangle(ax: number, ay: number, bx: number, by: number): boolean {
    if (this.wallCount || ax < 0 || bx < 0 || ay < 0 || by < 0 ||
        ax > MAP_SIZE || bx > MAP_SIZE || ay > MAP_SIZE || by > MAP_SIZE) return false;
    const x0 = axis(Math.min(ax, bx)), x1 = axis(Math.max(ax, bx)) + 1;
    const bottom = axis(Math.min(ay, by)) * (N + 1), top = (axis(Math.max(ay, by)) + 1) * (N + 1), p = this.blockedPrefix;
    return p[top + x1]! - p[bottom + x1]! - p[top + x0]! + p[bottom + x0]! === 0;
  }
  hitsSolidWall(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x > MAP_SIZE || y > MAP_SIZE) return true;
    const i = ((y >= MAP_SIZE ? 255 : (y / CELL) | 0) << 8) + (x >= MAP_SIZE ? 255 : (x / CELL) | 0);
    return this.solid[i] !== 0 || (this.wallCount !== 0 && this.walls[i] !== 0);
  }
  hitsSolidSegment(ax: number, ay: number, bx: number, by: number): boolean {
    if (this.hitsSolidWall(bx, by)) return true;
    let x = axis(ax), y = axis(ay);
    const ex = axis(bx), ey = axis(by);
    const solid = this.solid, hasWalls = this.wallCount !== 0, walls = this.walls;
    if (x === ex && y === ey) return solid[(y << 8) + x] !== 0 || (hasWalls && walls[(y << 8) + x] !== 0);
    const dx = bx - ax, dy = by - ay;
    const sx = Math.sign(dx), sy = Math.sign(dy), tx = CELL / Math.abs(dx), ty = CELL / Math.abs(dy);
    let hx = dx ? ((x + (sx > 0 ? 1 : 0)) * CELL - ax) / dx : Infinity;
    let hy = dy ? ((y + (sy > 0 ? 1 : 0)) * CELL - ay) / dy : Infinity;
    for (;;) {
      const i = (y << 8) + x;
      if (solid[i] !== 0 || (hasWalls && walls[i] !== 0)) return true;
      if (x === ex && y === ey) return false;
      if (x !== ex && (hx <= hy || y === ey)) { x += sx; hx += tx; }
      else { y += sy; hy += ty; }
    }
  }
  // Wall-slam contact uses the victim's swept body against rock edges, including corners
  // that fall between raster cell centers. Pathfinding clearance is not solid terrain.
  wallSlamContact(from: Vec2, to: Vec2, radius: number): boolean {
    for (const { polygon } of RIFT_MAP_SPEC.obstacles) {
      for (let i = 0; i < polygon.length; i++) {
        if (capsuleEntry(from, to, polygon[i]!, polygon[(i + 1) % polygon.length]!, radius) <= 1) return true;
      }
    }
    return false;
  }
  addWall(a: Vec2, b: Vec2, width: number): number[] {
    const cells: number[] = [], radius = width / 2 + CELL * 0.5;
    for (let y = axis(Math.min(a.y, b.y) - radius); y <= axis(Math.max(a.y, b.y) + radius); y++)
      for (let x = axis(Math.min(a.x, b.x) - radius); x <= axis(Math.max(a.x, b.x) + radius); x++) {
        if (segmentDistance2({ x: (x + 0.5) * CELL, y: (y + 0.5) * CELL }, a, b) <= radius ** 2) {
          const i = y * N + x; this.walls[i] = this.walls[i]! + 1; cells.push(i);
        }
      }
    const bounds = { x0: axis(Math.min(a.x,b.x) - radius), x1: axis(Math.max(a.x,b.x) + radius),
      y0: axis(Math.min(a.y,b.y) - radius), y1: axis(Math.max(a.y,b.y) + radius) };
    this.wallBounds.set(cells, bounds);
    if (this.sideNavigation) for (const side of ['blue', 'red'] as const) {
      const nav = this.sideNavigation[side];
      if (!nav) continue;
      for (const i of cells) nav.walls[i] = nav.walls[i]! + 1;
      nav.wallBounds.set(cells, bounds); nav.wallCount = nav.wallBounds.size;
      nav.revision++; nav.routes.clear();
    }
    this.wallCount = this.wallBounds.size;
    this.revision++; this.routes.clear(); return cells;
  }
  removeWall(cells: readonly number[]) {
    if (this.sideNavigation) for (const side of ['blue', 'red'] as const) this.sideNavigation[side]?.removeWall(cells);
    for (const i of cells) this.walls[i] = this.walls[i]! - 1;
    this.wallBounds.delete(cells); this.wallCount = this.wallBounds.size;
    this.revision++; this.routes.clear();
  }
  clear(a: Vec2, b: Vec2): boolean {
    const ax = a.x, ay = a.y, bx = b.x, by = b.y;
    const x = ax <= 0 ? 0 : ax >= MAP_SIZE ? 255 : (ax / CELL) | 0;
    const y = ay <= 0 ? 0 : ay >= MAP_SIZE ? 255 : (ay / CELL) | 0;
    const ex = bx <= 0 ? 0 : bx >= MAP_SIZE ? 255 : (bx / CELL) | 0;
    const ey = by <= 0 ? 0 : by >= MAP_SIZE ? 255 : (by / CELL) | 0;
    const walkable = this.walkable, hasWalls = this.wallCount > 0;
    const startIdx = (y << 8) + x, endIdx = (ey << 8) + ex;
    if (!walkable[startIdx] || !walkable[endIdx]) return false;
    if (!hasWalls) {
      if (x === ex && y === ey) return true;
      const left = x < ex ? x : ex, right = x > ex ? x : ex, bottom = y < ey ? y : ey, top = y > ey ? y : ey;
      const lower = bottom * (N + 1), upper = (top + 1) * (N + 1), s = this.blockedPrefix;
      if (s[upper + right + 1]! - s[lower + right + 1]! - s[upper + left]! + s[lower + left]! === 0) return true;
    }
    return this.clearXY(ax, ay, bx, by);
  }
  clearXY(ax: number, ay: number, bx: number, by: number): boolean {
    let x = axis(ax), y = axis(ay);
    const ex = axis(bx), ey = axis(by);
    const walkable = this.walkable, hasWalls = this.wallCount > 0, walls = this.walls;
    const startIdx = (y << 8) + x, endIdx = (ey << 8) + ex;
    if (!walkable[startIdx] || !walkable[endIdx] || (hasWalls && (walls[startIdx] || walls[endIdx]))) return false;
    if (x === ex && y === ey) return true;
    const left = x < ex ? x : ex, right = x > ex ? x : ex, bottom = y < ey ? y : ey, top = y > ey ? y : ey;
    const lower = bottom * (N + 1), upper = (top + 1) * (N + 1), s = this.blockedPrefix;
    if (s[upper + right + 1]! - s[lower + right + 1]! - s[upper + left]! + s[lower + left]! === 0) {
      if (!hasWalls) return true;
      let obstructed = false;
      for (const box of this.wallBounds.values()) {
        if (box.x0 <= right && left <= box.x1 && box.y0 <= top && bottom <= box.y1) { obstructed = true; break; }
      }
      if (!obstructed) return true;
    }
    const dx = bx - ax, dy = by - ay;
    const sx = Math.sign(dx), sy = Math.sign(dy), tx = CELL / Math.abs(dx), ty = CELL / Math.abs(dy);
    let hx = dx ? ((x + (sx > 0 ? 1 : 0)) * CELL - ax) / dx : Infinity;
    let hy = dy ? ((y + (sy > 0 ? 1 : 0)) * CELL - ay) / dy : Infinity;
    if (!hasWalls) {
      for (;;) {
        if (!walkable[(y << 8) + x]) return false;
        if (x === ex && y === ey) return true;
        if (x !== ex && (hx <= hy || y === ey)) { x += sx; hx += tx; }
        else { y += sy; hy += ty; }
      }
    }
    for (;;) {
      const i = (y << 8) + x;
      if (!walkable[i] || walls[i]) return false;
      if (x === ex && y === ey) return true;
      if (x !== ex && (hx <= hy || y === ey)) { x += sx; hx += tx; }
      else { y += sy; hy += ty; }
    }
  }
  landing(a: Vec2, dest: Vec2, pierce = false): Vec2 {
    const b = point(dest.x, dest.y);
    if (this.isWalkable(b) && (pierce || this.clearXY(a.x, a.y, b.x, b.y))) return b;
    const n = Math.ceil(Math.sqrt(distance2(a, b)) / (CELL / 3));
    let result = a;
    for (let i = 1; i <= n; i++) {
      const p = point(a.x + (b.x - a.x) * i / n, a.y + (b.y - a.y) * i / n);
      if (this.isWalkable(p)) result = p;
      else if (!pierce) break;
    }
    return result;
  }
  findPath(from: Vec2, to: Vec2, recordCache = true): readonly Vec2[] {
    const fromOpen = this.walkableXY(from.x, from.y), start = fromOpen ? from : this.outsideWall(from);
    const rawTarget = point(to.x, to.y);
    const target = this.walkableXY(rawTarget.x, rawTarget.y) ? rawTarget : this.outsideWall(rawTarget);
    if (this.clearXY(start.x, start.y, target.x, target.y))
      return fromOpen || (target.x === start.x && target.y === start.y) ? [target] : [start, target];
    // A* over 250-unit cells; check every edge against the fine collision raster.
    const origin = coarseIndex(start), end = coarseIndex(target), key = origin * coarse ** 2 + end;
    const cached = this.routes.get(key);
    if (cached?.length && this.clearXY(start.x, start.y, cached[0]!.x, cached[0]!.y) &&
        this.clearXY(cached[cached.length - 1]!.x, cached[cached.length - 1]!.y, target.x, target.y))
      return fromOpen ? [...cached, target] : [start, ...cached, target];
    // Nearby routes to a fixed camp or tower frequently share the same last bend.
    // Recheck every reused segment so a newly placed wall can never invalidate the result.
    const prior = this.approaches.get(end);
    if (prior) {
      const direct = Math.sqrt(distance2(start,target)), limit = direct * 1.3 + spacing;
      for (const bends of prior) {
        let suffix = 0, next = target;
        for (let i = bends.length - 1; i >= 0; i--) {
          const bend = bends[i]!;
          suffix += Math.sqrt(distance2(bend,next));
          if (suffix > limit || !this.clearXY(bend.x, bend.y, next.x, next.y)) break;
          if (suffix + Math.sqrt(distance2(bend,start)) <= limit && this.clearXY(start.x, start.y, bend.x, bend.y))
            return fromOpen ? [...bends.slice(i),target] : [start,...bends.slice(i),target];
          next = bend;
        }
      }
    }
    if (!staticEdges && !this.wallCount) staticEdges = adjacent.map((edges, i) => edges.filter(e => this.clearXY(centers[i]!.x, centers[i]!.y, centers[e.id]!.x, centers[e.id]!.y)));
    if (this.search === 0x7fffffff) { this.visited.fill(0); this.closed.fill(0); this.search = 0; }
    const parents = this.parents, cost = this.costs, closed = this.closed, generation = ++this.search;
    const open = this.heap, priority = this.priorities;
    open.length = priority.length = 1; open[0] = origin; priority[0] = 0; this.visited[origin] = generation;
    cost[origin] = 0;
    let entryBends: Map<number, Vec2> | undefined;
    while (open.length) {
      const id: number = open[0]!, last = open.pop()!, lastScore = priority.pop()!;
      if (open.length) {
        let k = 0;
        while (2 * k + 1 < open.length) {
          let child = 2 * k + 1;
          if (child + 1 < open.length && priority[child + 1]! < priority[child]!) child++;
          if (priority[child]! >= lastScore) break;
          open[k] = open[child]!; priority[k] = priority[child]!; k = child;
        }
        open[k] = last; priority[k] = lastScore;
      }
      if (closed[id] === generation) continue;
      closed[id] = generation;
      const p = id === origin ? start : centers[id]!;
      if ((id === end || distance2(p, target) < spacing ** 2 * 9) && this.clearXY(p.x, p.y, target.x, target.y)) {
        const chain: Vec2[] = [target];
        for (let i = id; i !== origin; i = parents[i]!) chain.push(centers[i]!);
        const firstBend = entryBends?.get(coarseIndex(chain[chain.length-1]!));
        if (firstBend) chain.push(firstBend);
        chain.reverse();
        const path: Vec2[] = [];
        let cursor = start;
        for (let i = 0; i < chain.length; i++) {
          while (i + 1 < chain.length && this.clearXY(cursor.x, cursor.y, chain[i + 1]!.x, chain[i + 1]!.y)) i++;
          cursor = chain[i]!; path.push(cursor);
        }
        if (recordCache && path.length > 1) {
          const bends = path.slice(0,-1); this.routes.set(key,bends);
          const approaches = prior ?? [];
          approaches.unshift(bends); if (approaches.length > 4) approaches.pop();
          if (!prior) this.approaches.set(end,approaches);
        }
        return fromOpen || (path.length > 0 && path[0]!.x === start.x && path[0]!.y === start.y) ? path : [start, ...path];
      }
      const precomputed: typeof adjacent | undefined = id !== origin ? staticEdges : undefined;
      for (const edge of (precomputed || adjacent)[id]!) {
        const j = edge.id, goal = centers[j]!, next = cost[id]! + edge.cost;
        if (closed[j] === generation || (this.visited[j] === generation && next >= cost[j]!) ||
            ((!precomputed || this.wallCount) && !this.clearXY(p.x, p.y, goal.x, goal.y))) continue;
        parents[j] = id; cost[j] = next; this.visited[j] = generation;
        const score = next + Math.sqrt(distance2(goal, target));
        let k = open.length;
        while (k) {
          const parent = (k - 1) >> 1;
          if (priority[parent]! <= score) break;
          open[k] = open[parent]!; priority[k] = priority[parent]!; k = parent;
        }
        open[k] = j; priority[k] = score;
      }
      if (!open.length && id === origin && this.fineEntrances && fromOpen && this.isWalkable(target)) {
        // A walkable corner may have no direct edge to any neighboring 250-unit center.
        // Join the existing graph through one nearby fine cell, validating both legs.
        entryBends = new Map();
        const sx = axis(start.x), sy = axis(start.y);
        for (const edge of adjacent[origin]!) {
          const goal = centers[edge.id]!;
          if (!this.isWalkable(goal)) continue;
          let best = Infinity, bend: Vec2 | undefined;
          for (let y = Math.max(0,sy-2); y <= Math.min(N-1,sy+2); y++)
            for (let x = Math.max(0,sx-2); x <= Math.min(N-1,sx+2); x++) {
              const mid = point((x+.5)*CELL,(y+.5)*CELL);
              const length = Math.sqrt(distance2(start,mid)) + Math.sqrt(distance2(mid,goal));
              if (length < best && this.clearXY(start.x,start.y,mid.x,mid.y) && this.clearXY(mid.x,mid.y,goal.x,goal.y)) {
                best = length; bend = mid;
              }
            }
          if (!bend) continue;
          entryBends.set(edge.id,bend);
          parents[edge.id] = origin; cost[edge.id] = best; this.visited[edge.id] = generation;
          // Seed the initially empty heap with equal priorities; subsequent edges use normal A* costs.
          open.push(edge.id); priority.push(0);
        }
      }
    }
    return fromOpen ? [] : [start];
  }
}

