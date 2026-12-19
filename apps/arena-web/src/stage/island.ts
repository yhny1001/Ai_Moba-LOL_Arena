import * as T from 'three';
import { createBannerGeometry, createGatePillarGeometry, createGroveGeometry, createLanternGeometry, createSceneryVoxelMaterial } from '@arena/voxkit';
import { ELEMENTAL_ZONES, LANES, MAP_SIZE, pointInCircle, pointInPolygon, projectPointToPolyline, RIFT_MAP_SPEC as map, SIDES } from '@arena/protocol';
import type { DragonElement, Polygon, Side, Vec2 } from '@arena/protocol';
import { clamp } from '../data/catalog.js';
export { atmosphereForElement } from './skyIbl.js';

export function world(p: Vec2, out = { x: 0, z: 0 }) {
  out.x = (p.x - map.center.x) / map.unitsPerMeter;
  out.z = (map.center.y - p.y) / map.unitsPerMeter;
  return out;
}
export function fromWorld(x: number, z: number): Vec2 {
  return { x: x * map.unitsPerMeter + map.center.x, y: map.center.y - z * map.unitsPerMeter };
}
export function mini(p: Vec2) {
  return { x: p.x / MAP_SIZE, y: 1 - p.y / MAP_SIZE };
}
const smooth = (lo: number, hi: number, x: number) => {
  const t = clamp((x - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
};
const close = (p: Polygon) => [...p, p[0]!];
const shore = soften(soften(map.lowland.polygon));
const boundary = close(shore);
const waterOutline = clipRiverToShore(soften(map.river.polygon), shore, 140);
const river = close(waterOutline);
// The offline painter samples the very same clipped outlines as the surface meshes.
export { shore as turfOutline, waterOutline as riverOutline };
const baseEdges = SIDES.map((s) => close(map.bases[s].highland.polygon));
function signed(p: Vec2, polygon: Polygon) {
  // Surface queries only need the distance to these closed outlines, not a projected point.
  let best = Infinity;
  for (let i = 1; i < polygon.length; i++) {
    const a = polygon[i - 1]!, b = polygon[i]!, dx = b.x - a.x, dy = b.y - a.y;
    const length = dx * dx + dy * dy;
    const u = length ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / length, 0, 1) : 0;
    best = Math.min(best, (p.x - (a.x + u * dx)) ** 2 + (p.y - (a.y + u * dy)) ** 2);
  }
  const d = Math.sqrt(best);
  return pointInPolygon(p, polygon) ? d : -d;
}
function ground(p: Vec2, out = { high: [0, 0], water: 0, h: 0 }) {
  for (let i = 0; i < baseEdges.length; i++) out.high[i] = smooth(-180, 190, signed(p, baseEdges[i]!));
  out.water = smooth(-170, 135, signed(p, river));
  out.h = 0.6 * Math.max(out.high[0]!, out.high[1]!) - 0.2 * out.water;
  return out;
}
const heightSample = { high: [0, 0], water: 0, h: 0 };
export function heightAt(p: Vec2) {
  return ground(p, heightSample).h;
}
const riverSurface = -0.115;
const platformThickness = .048;
const fountainPlatformScale = 1.23;
const fountainPlatformOffset = .016;
const fountainPlatforms = SIDES.map(side => {
  const { center, radius } = map.bases[side].fountain;
  return { center, radius: radius * fountainPlatformScale, top: heightAt(center) + fountainPlatformOffset + platformThickness / 2 };
});
const pitPlatforms = [map.pits.baron, map.pits.dragon].map(pit => {
  const rim = Math.max(heightAt(pit.center), riverSurface) + .13, center = rim - .035;
  return { pit, rim, center, top: center + platformThickness / 2 };
});
export function walkingSurfaceAt(p: Vec2) {
  let y = Math.max(heightAt(p), riverSurface);
  for (let i = 0; i < pitPlatforms.length; i++) {
    const platform = pitPlatforms[i]!;
    if (pointInCircle(p, platform.pit)) y = Math.max(y, platform.top);
  }
  for (const platform of fountainPlatforms)
    if (pointInCircle(p, platform)) y = Math.max(y, platform.top);
  return y;
}
function rng() {
  let n = 7139;
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return n / 4294967296;
  };
}
const rgb = (v: string) => new T.Color(v);
const turfReflectance = .68;
const curbTints = ['#A9A38C', '#C4B99E'].map(hex => rgb(hex).multiplyScalar(turfReflectance));
const bladeTints = ['#ACCE7B', '#72AA60'].map(hex => rgb(hex).multiplyScalar(turfReflectance));
const shade = {
  grass: rgb('#539E4C'),
  moss: rgb('#36783A'),
  meadow: rgb('#7EB056'),
  road: rgb('#A69E8E'),
  curb: rgb('#827B6B'),
  bed: rgb('#2E8F9C'),
  blue: rgb('#8FA3BA'),
  red: rgb('#B59993'),
  lip: rgb('#7BA156'),
};
const center = (polygon: Polygon): Vec2 => ({
  x: polygon.reduce((s, p) => s + p.x, 0) / polygon.length,
  y: polygon.reduce((s, p) => s + p.y, 0) / polygon.length,
});
const closedObstacles = map.obstacles.map((o) => ({
  ...o,
  closed: close(o.polygon),
  isPitWall: o.site === 'pit-back' || o.site === 'pit-rim',
}));
const jungleWallHeight = 0.25;
function soften(poly: Polygon): Vec2[] {
  return poly.flatMap((p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    return [0.1, 0.9].map((t) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }));
  });
}
// Clip against the inward half-planes of the same convex shoreline used by the turf and cliff.
// Distances are in map units. The remaining bank rises from the riverbed to the cliff lip.
function clipRiverToShore(channel: Vec2[], shoreline: Polygon, inset: number): Vec2[] {
  let clipped = channel;
  for (let i = 0; i < shoreline.length; i++) {
    const a = shoreline[i]!,
      b = shoreline[(i + 1) % shoreline.length]!;
    const dx = b.x - a.x,
      dy = b.y - a.y,
      length = Math.hypot(dx, dy);
    const distance = (p: Vec2) => (dx * (p.y - a.y) - dy * (p.x - a.x)) / length - inset;
    const next: Vec2[] = [];
    for (let j = 0; j < clipped.length; j++) {
      const p = clipped[j]!,
        q = clipped[(j + 1) % clipped.length]!;
      const start = distance(p),
        end = distance(q);
      const startsInside = start >= 0,
        endsInside = end >= 0;
      if (startsInside) next.push(p);
      if (startsInside !== endsInside) {
        const t = start / (start - end);
        next.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
      }
    }
    clipped = next;
  }
  return clipped;
}
export function disposeTree(root: T.Object3D) {
  const geom = new Set<T.BufferGeometry>(),
    mat = new Set<T.Material>();
  root.traverse((obj) => {
    if (obj instanceof T.Mesh || obj instanceof T.Line) {
      geom.add(obj.geometry);
      for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) mat.add(m);
      if (obj instanceof T.InstancedMesh) obj.dispose();
    }
  });
  geom.forEach((g) => g.dispose());
  mat.forEach((m) => m.dispose());
  root.removeFromParent();
}

function createObstacleWalls() {
  const positions: number[] = [], colors: number[] = [];
  const foot = rgb('#485F68'), slate = rgb('#667C89'), bevel = rgb('#8A9DA6');
  const crown = rgb('#9BAAB1'), coping = rgb('#ABB7BB'), sandstone = rgb('#B7B09F');
  const triangle = (a: T.Vector3, b: T.Vector3, c: T.Vector3, tint: T.Color) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (let i = 0; i < 3; i++) colors.push(tint.r, tint.g, tint.b);
  };
  const quad = (a: T.Vector3, b: T.Vector3, c: T.Vector3, d: T.Vector3, tint: T.Color) => {
    triangle(a, b, c, tint);
    triangle(a, c, d, tint);
  };
  const stone = (outline: T.Vector2[], topY: number, pit: boolean) => {
    // Map north points toward -Z, so CCW map triangles face scene +Y.
    if (T.ShapeUtils.isClockWise(outline)) outline.reverse();
    const edges = outline.map((p, i) => outline[(i + 1) % outline.length]!.clone().sub(p));
    const inset = Math.min(pit ? 12 : 52, ...edges.map((edge) => edge.length() * 0.12));
    const inward = edges.map((edge) => new T.Vector2(-edge.y, edge.x).normalize());
    const cap = outline.map((p, i) => {
      const prev = inward[(i + outline.length - 1) % outline.length]!, next = inward[i]!;
      // Intersect the two inward-offset edge lines, retaining re-entrant corners.
      return p.clone().addScaledVector(prev.clone().add(next), inset / (1 + prev.dot(next)));
    });
    const rings = outline.map((p, i) => {
      const w = world(p), h = heightAt(p), inner = world(cap[i]!);
      return {
        base: new T.Vector3(w.x, h - 0.24, w.z),
        foot: new T.Vector3(w.x, h + (pit ? 0.034 : 0.055), w.z),
        shoulder: new T.Vector3(w.x, h + (pit ? 0.104 : 0.18), w.z),
        top: new T.Vector3(inner.x, topY, inner.z),
      };
    });
    for (const [i, a] of rings.entries()) {
      const b = rings[(i + 1) % rings.length]!;
      const facet = 0.97 + 0.07 * inward[i]!.x;
      quad(a.base, b.base, b.foot, a.foot, foot);
      quad(a.foot, b.foot, b.shoulder, a.shoulder, slate.clone().multiplyScalar(facet));
      quad(a.shoulder, b.shoulder, b.top, a.top, bevel.clone().multiplyScalar(facet));
    }
    for (const [a, b, c] of T.ShapeUtils.triangulateShape(cap, [])) {
      const p = rings[a!]!.top, q = rings[b!]!.top, r = rings[c!]!.top;
      const grain = 0.18 + 0.14 * Math.sin(p.x * 8 + q.z * 5 + r.x);
      triangle(p, q, r, (pit ? coping : crown).clone().lerp(sandstone, grain));
    }
  };

  const pitStone = (a: T.Vector2, b: T.Vector2, c: T.Vector2, d: T.Vector2) => {
    const ha = heightAt(a), hb = heightAt(b), hc = heightAt(c), hd = heightAt(d);
    const low = Math.min(ha, hb, hc, hd), high = Math.max(ha, hb, hc, hd);
    // Shorten stones on the riverbank so a level crown stays 0.135–0.185 m above grade.
    if (high - low > 0.05) {
      if (Math.max(Math.abs(ha - hd), Math.abs(hb - hc)) > Math.max(Math.abs(ha - hb), Math.abs(hd - hc)))
        [a, b, c, d] = [b, c, d, a];
      const ab = a.clone().lerp(b, 0.5), dc = d.clone().lerp(c, 0.5);
      pitStone(a, ab, dc, d);
      pitStone(ab, b, c, dc);
    } else {
      stone([a, b, c, d], (low + high) / 2 + 0.16, true);
    }
  };
  for (const o of closedObstacles) {
    const outline = o.polygon.map((p) => new T.Vector2(p.x, p.y));
    if (!o.isPitWall) {
      stone(outline, heightAt(center(outline)) + jungleWallHeight, false);
      continue;
    }
    // Pit contours walk out along one bank and return along the other. Pair those
    // edges to cut masonry joints through the strip without bridging its open mouth.
    for (let i = 0; i < outline.length / 2 - 1; i++) {
      const a = outline[i]!, b = outline[i + 1]!;
      const d = outline[outline.length - 1 - i]!, c = outline[outline.length - 2 - i]!;
      const count = Math.ceil(Math.max(a.distanceTo(b), d.distanceTo(c)) / (0.22 * map.unitsPerMeter));
      for (let j = 0; j < count; j++) {
        const start = j / count, end = (j + 1) / count;
        pitStone(a.clone().lerp(b, start), a.clone().lerp(b, end), d.clone().lerp(c, end), d.clone().lerp(c, start));
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.90 }));
  mesh.name = 'jungle-walls';
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'varying vec3 wallPoint;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nwallPoint = position;');
    shader.fragmentShader = 'varying vec3 wallPoint;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>', `#include <color_fragment>
        float bed = dot(wallPoint, vec3(2.2, 6.5, -3.4)) + .24*sin(wallPoint.x*8. + wallPoint.z*5.);
        float pixel = fwidth(bed);
        float vein = 1. - smoothstep(.015, .04 + pixel, abs(fract(bed) - .5));
        vein *= smoothstep(-.5, .55, sin(wallPoint.x*12. - wallPoint.z*7.));
        float detail = 1. - smoothstep(.08, .35, pixel);
        diffuseColor.rgb *= 1. + .035*detail*cos(6.283*bed);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.49, .43, .34), .32*vein*detail);`);
  };
  return mesh;
}

type Instance = {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  tint: T.Color;
  ry: number;
  rz: number;
};

/** Three culls an instanced mesh as a single object. Keep the original order of
 * the visible instances and the full bounds used for draw sorting. */
class SceneryBatch {
  private matrices;
  private colors;
  private bounds: T.Sphere[];
  private shown: Int32Array;
  private transform = new T.Matrix4();
  private clip = new T.Frustum();

  constructor(private mesh: T.InstancedMesh) {
    mesh.computeBoundingSphere();
    this.matrices = mesh.instanceMatrix.array.slice();
    this.colors = mesh.instanceColor!.array.slice();
    this.shown = Int32Array.from({ length: mesh.count }, (_, i) => i);
    this.bounds = Array.from(this.shown, i => {
      mesh.getMatrixAt(i, this.transform);
      return mesh.geometry.boundingSphere!.clone().applyMatrix4(this.transform);
    });
  }

  update(viewProjection: T.Matrix4) {
    const m = this.mesh;
    m.updateWorldMatrix(true, false);
    this.clip.setFromProjectionMatrix(this.transform.multiplyMatrices(viewProjection, m.matrixWorld));
    let count = 0, changed = false;
    for (let i = 0; i < this.bounds.length; i++) {
      if (!this.clip.intersectsSphere(this.bounds[i]!)) continue;
      if (this.shown[count] !== i) {
        this.shown[count] = i;
        m.instanceMatrix.array.set(this.matrices.subarray(i * 16, i * 16 + 16), count * 16);
        m.instanceColor!.array.set(this.colors.subarray(i * 3, i * 3 + 3), count * 3);
        changed = true;
      }
      count++;
    }
    m.count = count;
    if (changed) {
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor!.needsUpdate = true;
    }
  }
}
/** Locate the lane segment crossing a map polygon and its local outward normal. */
function boundaryCrossing(path: readonly Vec2[], polygon: Polygon) {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!;
    const inside = pointInPolygon(a, polygon);
    if (inside === pointInPolygon(b, polygon)) continue;
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    const point = (f: number) => ({ x: a.x + f * dx, y: a.y + f * dy });
    let lo = 0, hi = 1;
    for (let n = 0; n < 16; n++) {
      const mid = (lo + hi) / 2;
      if (pointInPolygon(point(mid), polygon) === inside) lo = mid;
      else hi = mid;
    }
    return { p: point((lo + hi) / 2), nx: -dy / length, ny: dx / length };
  }
}

export function gateSites() {
  return SIDES.flatMap(side => LANES.flatMap(lane => {
    const spec = map.lanes[lane];
    const path = side === 'blue' ? spec.waypoints : [...spec.waypoints].reverse();
    const crossing = boundaryCrossing(path, map.bases[side].highland.polygon)!;
    return [-1, 1].map(sign => {
      const { p, nx, ny } = crossing;
      const offset = sign * (spec.width / 2 + 385);
      return { side, lane, p: { x: p.x + nx * offset, y: p.y + ny * offset },
        yaw: Math.atan2(sign * ny, sign * nx) };
    });
  }));
}

export function riverFords() {
  const path = map.lanes.mid.waypoints;
  return SIDES.map(side => {
    const { p, nx, ny } = boundaryCrossing(side === 'blue' ? path : [...path].reverse(), river)!;
    const offset = (along: number, across: number) => ({
      x: p.x + nx * along + ny * across, y: p.y + ny * along - nx * across,
    });
    return { side, lamp: offset(map.lanes.mid.width / 2 + 250, 0),
      stones: Array.from({ length: 4 }, (_, n) => offset(405 + 60 * (n % 2), n * 175)) };
  });
}

/** In the Y-up scene, the north edge maps to the top scanline of the flipped WebP. */
function setGroundUvs(geometry: T.BufferGeometry, originX = 0, originZ = 0) {
  const position = geometry.getAttribute('position');
  const uv = new T.BufferAttribute(new Float32Array(position.count * 2), 2);
  for (let i = 0; i < position.count; i++) {
    const p = fromWorld(originX + position.getX(i), originZ + position.getZ(i));
    uv.setXY(i, p.x / map.width, p.y / map.height);
  }
  geometry.setAttribute('uv', uv);
}

export class BrushFades {
  private opacity = Array<number>(map.brushes.length + map.elementalSites.length).fill(.88);
  private fading = new Set<number>();
  checkpoint() { return { opacity: this.opacity.slice(), fading: [...this.fading] }; }
  restore(state: ReturnType<BrushFades['checkpoint']>) {
    this.opacity = state.opacity.slice();
    this.fading = new Set(state.fading);
  }
  sample(foliage: Set<number>, snap: boolean) {
    for (let i = 0; i < this.opacity.length; i++) {
      if (!snap && !foliage.has(i) && !this.fading.has(i)) continue;
      const target = foliage.has(i) ? .5 : .88, prior = this.opacity[i]!;
      const opacity = snap ? target : prior + (target - prior) * .18;
      this.opacity[i] = opacity;
      if (opacity < .877) this.fading.add(i); else this.fading.delete(i);
    }
    return this.opacity;
  }
}

export function brushAt(p: Vec2, element?: DragonElement) {
  const i = map.brushes.findIndex((b) => pointInPolygon(p, b.polygon));
  if (i >= 0 && element === 'infernal' && map.elementalSites.some((s) => s.burnedBrush === map.brushes[i]!.id))
    return -1;
  if (element !== 'ocean' && element !== 'chemtech') return i;
  const extra = ELEMENTAL_ZONES[element].findIndex((s) => pointInPolygon(p, s.polygon));
  return extra < 0 ? i : map.brushes.length + extra;
}

export class RiftIslandBuilder {
  readonly root = new T.Group();
  private readonly scenery: SceneryBatch[] = [];
  private readonly fountainArches = new Map<Side, T.InstancedMesh<T.BufferGeometry, T.MeshStandardMaterial>>();
  private readonly wind: T.InstancedMesh[] = [];
  private readonly motes: T.InstancedMesh[] = [];
  private readonly toned = new WeakSet<T.Material>();
  private readonly climates = {
    infernal: new T.Group(),
    ocean: new T.Group(),
    mountain: new T.Group(),
    cloud: new T.Group(),
    hextech: new T.Group(),
    chemtech: new T.Group(),
  };
  private readonly techMix = { value: new T.Vector2() };
  private readonly climateMix = { value: new T.Vector4() };
  private readonly cyclones: T.Group[] = [];
  brushAt = brushAt;
  private readonly clouds: T.Group[] = [];
  private readonly tide = { value: 0 };
  private readonly ripples: T.Mesh[] = [];
  private readonly brushFades = new BrushFades();
  private readonly groundTextures: T.Texture[] = [];
  readonly texturesReady: Promise<boolean> = Promise.resolve(true);
  readonly combatMix = { value: 0 };
  private disposed = false;
  constructor() {
    const rand = rng(),
      geometry = new T.BufferGeometry(),
      pos: number[] = [],
      color: number[] = [],
      indices: number[] = [],
      meadowMask: number[] = [],
      turfLight: number[] = [];
    // A square sampling lattice projected onto the rounded protocol perimeter keeps the rim watertight.
    const radial = (nx: number, ny: number) => {
      const t = Math.max(Math.abs(nx), Math.abs(ny));
      if (t === 0) return map.center;
      const dx = nx / t,
        dy = ny / t;
      let ray = 8000;
      for (let i = 0; i < shore.length; i++) {
        const a = shore[i]!,
          b = shore[(i + 1) % shore.length]!,
          ex = b.x - a.x,
          ey = b.y - a.y,
          det = dx * ey - dy * ex;
        if (Math.abs(det) < 0.0001) continue;
        const ax = a.x - 8000,
          ay = a.y - 8000,
          d = (ax * ey - ay * ex) / det,
          u = (ax * dy - ay * dx) / det;
        if (d > 0 && u >= 0 && u <= 1) ray = Math.min(ray, d);
      }
      return { x: 8000 + dx * t * ray, y: 8000 + dy * t * ray };
    };
    const N = 172;
    for (let j = 0; j <= N; j++)
      for (let i = 0; i <= N; i++) {
        const p = radial((i / N) * 2 - 1, (j / N) * 2 - 1),
          w = world(p),
          { h, high, water } = ground(p);
        const edgeDist = Math.sqrt(projectPointToPolyline(p, boundary).distanceSquared);
        const noise =
          (Math.sin(w.x * 1.76 + w.z * 0.8) + Math.cos(w.z * 2.1 - w.x * 0.65) + Math.sin(w.z * 0.84 + w.x * 1.3)) / 3;
        const laneDist = Math.min(
          ...LANES.map(
            (l) =>
              Math.sqrt(projectPointToPolyline(p, map.lanes[l].waypoints).distanceSquared) - map.lanes[l].width / 2,
          ),
        );
        const meadow = smooth(-0.12, 0.42, noise);
        const col = shade.grass
          .clone()
          .lerp(shade.moss, 0.23 + 0.57 * (1 - meadow))
          .lerp(shade.meadow, 0.28 * meadow);
        col
          .lerp(shade.lip, 1 - smooth(55, 210, edgeDist))
          .lerp(shade.blue, high[0]!)
          .lerp(shade.red, high[1]!);
        const curb = 1 - smooth(25, 130, laneDist);
        col.lerp(shade.curb, curb).lerp(shade.road, 1 - smooth(-75, 10, laneDist));
        col.lerp(shade.bed, water * (laneDist < -40 ? 0.58 : 1));
        col.multiplyScalar(0.985 + noise * 0.05);
        pos.push(w.x, h - 0.055 * (1 - smooth(10, 125, edgeDist)), w.z);
        color.push(col.r, col.g, col.b);
        meadowMask.push(smooth(0, 240, laneDist) * (1 - Math.max(...high)) * (1 - water));
        const grass = smooth(55, 210, edgeDist) * (1 - Math.max(...high));
        turfLight.push(Math.round(255 * T.MathUtils.lerp(1, turfReflectance, Math.max(curb, grass) * (1 - water))));
        if (i < N && j < N) {
          const a = j * (N + 1) + i;
          indices.push(a, a + 1, a + N + 1, a + 1, a + N + 2, a + N + 1);
        }
      }
    geometry.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    geometry.setAttribute('color', new T.Float32BufferAttribute(color, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    setGroundUvs(geometry);
    const turf = new T.Mesh(geometry, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.91 }));
    geometry.setAttribute('meadowMask', new T.Float32BufferAttribute(meadowMask, 1));
    geometry.setAttribute('turfLight', new T.Uint8BufferAttribute(turfLight, 1, true));
    turf.material.onBeforeCompile = (shader) => {
      shader.uniforms.climate = this.climateMix;
      shader.uniforms.techClimate = this.techMix;
      shader.uniforms.combatMix = this.combatMix;
      shader.vertexShader =
        'attribute float meadowMask, turfLight; varying float meadowWeight, landLight; varying vec2 land;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nmeadowWeight=meadowMask; landLight=turfLight; land=position.xz;',
        );
      shader.fragmentShader =
        'uniform float combatMix; uniform vec2 techClimate; uniform vec4 climate; varying float meadowWeight, landLight; varying vec2 land;\n' +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec2 tile=floor(land*12.)/12.;
          float vein=sin(tile.x*3.+sin(tile.y*4.))+cos(tile.y*2.5-tile.x);
          float patches=smoothstep(-.8,1.,vein);
          vec4 w=climate*meadowWeight;
          float paintLight=clamp(dot(diffuseColor.rgb,vec3(.2126,.7152,.0722))/.46,.36,1.46);
          diffuseColor.rgb=pow(max(diffuseColor.rgb,vec3(0.)),vec3(1.16))*.95;
          diffuseColor.rgb=mix(diffuseColor.rgb,paintLight*mix(vec3(.24,.12,.08),vec3(.14,.095,.095),patches),w.x*.72);
          diffuseColor.rgb+=vec3(.48,.13,.018)*w.x*smoothstep(.07,.13,vein)*(1.-smoothstep(.13,.19,vein));
          diffuseColor.rgb=mix(diffuseColor.rgb,paintLight*mix(vec3(.016,.10,.16),vec3(.035,.23,.22),patches),w.y*.85);
          diffuseColor.rgb=mix(diffuseColor.rgb,paintLight*mix(vec3(.32,.20,.09),vec3(.56,.40,.19),patches),w.z*.77);
          diffuseColor.rgb=mix(diffuseColor.rgb,paintLight*vec3(.34,.60,.45),w.w*(.32+.25*patches));
          diffuseColor.rgb=mix(diffuseColor.rgb,paintLight*mix(vec3(.025,.10,.22),vec3(.05,.24,.40),patches),techClimate.x*meadowWeight*(.44+.24*patches));
          diffuseColor.rgb+=vec3(.05,.38,.64)*techClimate.x*meadowWeight*smoothstep(.08,.15,vein)*(1.-smoothstep(.15,.22,vein));
          diffuseColor.rgb=mix(diffuseColor.rgb,paintLight*mix(vec3(.055,.075,.072),vec3(.095,.145,.075),patches),techClimate.y*meadowWeight*(.52+.26*patches));
          diffuseColor.rgb+=vec3(.14,.36,.10)*techClimate.y*meadowWeight*smoothstep(.08,.15,vein)*(1.-smoothstep(.15,.22,vein));
          diffuseColor.rgb*=landLight;
          float luma=dot(diffuseColor.rgb,vec3(.2126,.7152,.0722));
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(luma),.21*combatMix)*(1.-.13*combatMix);`,
        );
    };
    turf.name = 'island-turf';
    turf.castShadow = false;
    turf.receiveShadow = true;
    this.root.add(turf);
    const rim: Vec2[] = [];
    for (let i = 0; i < shore.length; i++) {
      const a = shore[i]!,
        b = shore[(i + 1) % shore.length]!,
        count = Math.ceil(Math.hypot(a.x - b.x, a.y - b.y) / 270);
      for (let j = 0; j < count; j++)
        rim.push({ x: a.x + ((b.x - a.x) * j) / count, y: a.y + ((b.y - a.y) * j) / count });
    }
    const cliffPos: number[] = [],
      cliffCol: number[] = [],
      tri: number[] = [];
    const bands = [
      [-0.05, 1, '#B1C877'],
      [-0.17, 1.008, '#ABAC75'],
      [-0.31, 1.012, '#C0A07E'],
      [-0.62, 0.997, '#9D816F'],
      [-0.76, 1.009, '#BD9E81'],
      [-1.09, 1.002, '#967E79'],
      [-1.54, 0.99, '#81737A'],
      [-1.97, 0.982, '#686674'],
      [-2.39, 0.956, '#787887'],
    ] as const;
    for (const [k, [y, scale, tint]] of bands.entries())
      for (const [i, p] of rim.entries()) {
        const w = world(p),
          phase = Math.sin(i * 2.23) + Math.cos(i * 0.63),
          s = scale + (k > 1 ? phase * 0.004 : 0);
        cliffPos.push(w.x * s, y + (k ? phase * 0.016 * k : heightAt(p)), w.z * s);
        const c = rgb(tint).multiplyScalar(0.95 + 0.06 * Math.sin(i * 0.72) + 0.04 * Math.cos(i * 1.7));
        cliffCol.push(c.r, c.g, c.b);
        if (k) {
          const a = (k - 1) * rim.length + i,
            b = (k - 1) * rim.length + ((i + 1) % rim.length);
          tri.push(a, b + rim.length, b, a, a + rim.length, b + rim.length);
        }
      }
    const cg = new T.BufferGeometry();
    cg.setAttribute('position', new T.Float32BufferAttribute(cliffPos, 3));
    cg.setAttribute('color', new T.Float32BufferAttribute(cliffCol, 3));
    cg.setIndex(tri);
    cg.computeVertexNormals();
    const cliff = new T.Mesh(
      cg,
      new T.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.94, side: T.DoubleSide }),
    );
    cliff.name = 'cliff';
    cliff.castShadow = false;
    cliff.receiveShadow = false;
    cliff.material.onBeforeCompile = shader => {
      shader.vertexShader = 'varying vec3 rockPoint;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nrockPoint = position;');
      shader.fragmentShader = 'varying vec3 rockPoint;\n' + shader.fragmentShader
        .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
          vec3 facet = transformDirectionByInverseViewMatrix(normal, viewMatrix);
          float bedding = rockPoint.y + .058*sin(rockPoint.x*1.8 + rockPoint.z*.8)
                                      + .028*sin(rockPoint.z*4.2 - rockPoint.x*1.2);
          float sediment = smoothstep(.68,.96,cos(bedding*34. + .4*sin(bedding*17.)));
          diffuseColor.rgb *= (1. - sediment*.095) * (1. + .055*facet.x - .035*facet.z);
          diffuseColor.rgb *= mix(vec3(.78,.81,.88),vec3(1.),smoothstep(-.5,-.15,facet.y));
          diffuseColor.rgb += vec3(.064,.044,.019)*smoothstep(.3,.72,facet.y);`)
        .replace('#include <fog_fragment>', `#include <fog_fragment>
          #ifdef USE_FOG
            float altitudeHaze = 1. - smoothstep(-2.48,-1.15,rockPoint.y);
            gl_FragColor.rgb = mix(gl_FragColor.rgb,fogColor,.64*altitudeHaze);
          #endif`);
    };
    this.root.add(cliff);
    this.root.add(createObstacleWalls());
    const cube = new T.BoxGeometry(),
      leaf = new T.BoxGeometry();
    const cedar = createGroveGeometry('cedar'),
      oak = createGroveGeometry('oak'),
      cherry = createGroveGeometry('cherry'),
      shrub = createGroveGeometry('shrub');
    const sets = new Map<T.BufferGeometry, Instance[]>();
    const add = (
      geo: T.BufferGeometry,
      x: number,
      y: number,
      z: number,
      sx: number,
      sy: number,
      sz: number,
      tint: string | T.Color,
      ry = rand() * 6.28,
      rz = 0,
    ) => {
      if (!sets.has(geo)) sets.set(geo, []);
      sets.get(geo)!.push({ x, y, z, sx, sy, sz, tint: typeof tint === 'string' ? rgb(tint) : tint, ry, rz });
    };
    const tree = (x: number, z: number, h: number, size: number, pink: boolean, conifer: boolean) => {
      add(
        pink ? cherry : conifer ? cedar : oak,
        x,
        h,
        z,
        size,
        size,
        size,
        '#ffffff',
        (Math.floor(rand() * 4) * Math.PI) / 2,
      );
    };
    for (const [i, o] of closedObstacles.entries()) {
      if (o.isPitWall) continue;
      const c = center(o.polygon), w = world(c);
      if (signed(c, o.closed) >= 180)
        tree(w.x, w.z, heightAt(c) + jungleWallHeight, 0.24 + rand() * 0.05, i % 6 === 1, i % 3 === 0);
    }
    // Allow room for leaves and petals offset from a scatter point.
    const nearStonework = (p: Vec2) => pitPlatforms.some(({ pit }) => pointInCircle(p, pit)) ||
      closedObstacles.some((o) => pointInPolygon(p, o.polygon) || projectPointToPolyline(p, o.closed).distanceSquared <= 150 ** 2);
    for (let n = 0; n < 1450; n++) {
      const p = { x: 200 + rand() * 15600, y: 200 + rand() * 15600 },
        w = world(p),
        g = ground(p);
      if (
        !pointInPolygon(p, map.lowland.polygon) ||
        g.water > 0.2 ||
        Math.max(...g.high) > 0.2 ||
        Math.min(...LANES.map((l) => Math.sqrt(projectPointToPolyline(p, map.lanes[l].waypoints).distanceSquared) - map.lanes[l].width / 2)) <
          260
      )
        continue;
      if (
        [...map.camps, map.pits.baron, map.pits.dragon].some((c) => {
          const q = 'position' in c ? c.position : c.center;
          return Math.hypot(p.x - q.x, p.y - q.y) < ('radius' in c ? 970 : 470);
        })
      )
        continue;
      if (map.brushes.some((b) => pointInPolygon(p, b.polygon))) continue;
      if (n % 5 === 0 && !nearStonework(p)) {
        add(shrub, w.x, g.h, w.z, 0.18, 0.10, 0.18, '#ddeab9');
        if (n % 3 === 0)
          for (let k = 0; k < 4; k++)
            add(
              cube,
              w.x + (rand() - 0.5) * 0.15,
              g.h + 0.048,
              w.z + (rand() - 0.5) * 0.15,
              0.032,
              0.026,
              0.032,
              k % 2 ? '#FFF0BC' : '#FFA3A8',
            );
      }
    }
    for (const l of LANES) {
      const path = map.lanes[l].waypoints;
      for (let i = 1; i < path.length; i++) {
        const a = world(path[i - 1]!),
          b = world(path[i]!),
          dx = b.x - a.x,
          dz = b.z - a.z,
          len = Math.hypot(dx, dz),
          ang = Math.atan2(dx, dz);
        for (let d = 0.16; d < len; d += 0.37) {
          const x = a.x + (dx * d) / len, z = a.z + (dz * d) / len;
          for (const s of [-1, 1]) {
            const r = (s * map.lanes[l].width) / 2050,
              xx = x + (dz / len) * r,
              zz = z - (dx / len) * r;
            add(
              cube,
              xx,
              heightAt(fromWorld(xx, zz)) + 0.018,
              zz,
              0.065,
              0.047,
              0.34,
              curbTints[i % 2 ? 0 : 1]!,
              ang,
            );
          }
        }
      }
    }
    // Small leaf blades and clover patches follow meadow density. The seeded scatter is baked into draw batches.
    for (let n = 0; n < 3400; n++) {
      const p = { x: rand() * 16000, y: rand() * 16000 },
        w = world(p),
        g = ground(p);
      if (!pointInPolygon(p, shore) || g.water > 0.14 || Math.max(...g.high) > 0.1) continue;
      const lane = Math.min(
        ...LANES.map(
          (l) => Math.sqrt(projectPointToPolyline(p, map.lanes[l].waypoints).distanceSquared) - map.lanes[l].width / 2,
        ),
      );
      if (lane < 100 || nearStonework(p)) continue;
      const bright = Math.sin(w.x * 2 + w.z) * Math.cos(w.z * 0.75) > 0.26;
      if (n % 3 === 0) {
        for (let j = 0; j < 3; j++)
          add(
            leaf,
            w.x + j * 0.027,
            g.h + 0.025 + rand() * 0.025,
            w.z + rand() * 0.05,
            0.015,
            0.06 + rand() * 0.05,
            0.017,
            bladeTints[bright ? 0 : 1]!,
            rand() * 3,
            (j - 1) * 0.29,
          );
      }
      if (n % 19 === 0) {
        for (let j = 0; j < 3; j++) {
          const x = w.x + (rand() - 0.5) * 0.18,
            z = w.z + (rand() - 0.5) * 0.17;
          add(cube, x, g.h + 0.035, z, 0.026, 0.029, 0.025, bright ? '#FBE0A0' : '#EAC8D4');
        }
      }
    }
    for (const [i, a] of map.river.polygon.entries()) {
      const b = map.river.polygon[(i + 1) % map.river.polygon.length]!,
        len = Math.hypot(b.x - a.x, b.y - a.y);
      for (let l = 100; l < len; l += 160 + rand() * 270) {
        const p = { x: a.x + ((b.x - a.x) * l) / len, y: a.y + ((b.y - a.y) * l) / len },
          w = world(p);
        if (
          !pointInPolygon(p, shore) ||
          nearStonework(p) ||
          LANES.some((k) => projectPointToPolyline(p, map.lanes[k].waypoints).distanceSquared < (map.lanes[k].width / 2 + 140) ** 2)
        )
          continue;
        const sz = 0.06 + rand() * 0.13;
        add(cube, w.x, heightAt(p) - 0.025, w.z, sz * 1.35, sz * 0.65, sz, '#A9B6A0');
        if (rand() > 0.55) {
          for (let j = 0; j < 5; j++)
            add(
              leaf,
              w.x + (rand() - 0.5) * 0.12,
              heightAt(p) + 0.09,
              w.z + (rand() - 0.5) * 0.12,
              0.022,
              0.21,
              0.03,
              '#92B66A',
              rand() * 3,
              (rand() - 0.5) * 0.56,
            );
        }
      }
    }
    const ring = (x: number, y: number, z: number, r: number, width: number, tint: string) => {
      const m = new T.Mesh(
        new T.TorusGeometry(r, width, 6, 64),
        new T.MeshStandardMaterial({ color: tint, emissive: tint, emissiveIntensity: 0.18 }),
      );
      m.castShadow = false;
      m.receiveShadow = false;
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, y, z);
      this.root.add(m);
      return m;
    };
    const painted = [turf.material];
    const disc = (x: number, y: number, z: number, r: number, tint: string) => {
      const drum = new T.CylinderGeometry(r, r, platformThickness, 48);
      setGroundUvs(drum, x, z);
      const side = new T.MeshStandardMaterial({ color: tint, roughness: .86 });
      const cap = side.clone();
      painted.push(cap);
      const m = new T.Mesh(drum, [side, cap, side]);
      m.name = 'stone-platform';
      m.castShadow = false;
      m.receiveShadow = true;
      m.position.set(x, y, z);
      this.root.add(m);
    };
    const waterShape = new T.Shape(
      waterOutline.map((p) => {
        const w = world(p);
        return new T.Vector2(w.x, -w.z);
      }),
    );
    const waterMaterial = new T.MeshStandardMaterial({
      roughness: 0.28,
      metalness: 0.035,
      transparent: true,
      depthWrite: false,
    });
    waterMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uTide = this.tide;
      shader.uniforms.climate = this.climateMix;
      shader.vertexShader =
        'varying vec2 streamUv;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nstreamUv=position.xz;');
      shader.fragmentShader =
        'uniform float uTide; uniform vec4 climate; varying vec2 streamUv;\n' +
        shader.fragmentShader.replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float channelDepth = .45;
          #ifdef USE_ROUGHNESSMAP
            channelDepth = texelRoughness.r;
          #endif
          vec2 p = streamUv;
          float a = sin(dot(p,vec2(17.,-12.)) + 2.1*sin(p.y*3.7 + uTide*.52) + uTide*1.35);
          float b = sin(dot(p,vec2(-9.,21.)) + 1.6*sin(p.x*4.6 - uTide*.36) - uTide*1.1);
          float ridge = abs(a + b*.72);
          float caustic = 1. - smoothstep(.04,.12 + fwidth(ridge),ridge);
          vec3 shallow = vec3(.22,.72,.58);
          vec3 deep = mix(vec3(.018,.226,.205),vec3(.013,.17,.245),climate.y);
          vec3 waterNormal = normalize(mat3(viewMatrix)*vec3(.045*a,1.,.055*b));
          float fresnel = pow(1. - clamp(dot(normalize(vViewPosition),waterNormal),0.,1.),3.);
          diffuseColor.rgb = mix(shallow,deep,channelDepth);
          diffuseColor.rgb += vec3(.16,.20,.11)*caustic*mix(1.,.22,channelDepth);
          diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.64,.84,.91),.42*fresnel);
          diffuseColor.a *= mix(.44,.88,channelDepth) + fresnel*.08;`,
        );
    };
    const waterGeometry = new T.ShapeGeometry(waterShape).rotateX(-Math.PI / 2);
    setGroundUvs(waterGeometry);
    const water = new T.Mesh(waterGeometry, waterMaterial);
    water.name = 'river-surface';
    water.castShadow = false;
    water.receiveShadow = true;
    water.renderOrder = .5; // Blended water precedes contact shadows (1) and bank foam (2).
    water.position.y = riverSurface;
    this.root.add(water);
    for (let i = 0; i < 100; i++) {
      const p = { x: rand() * 16000, y: rand() * 16000 };
      const clearance = signed(p, river);
      if (clearance < 130) continue;
      const radius = 0.11 + rand() * 0.16;
      if (clearance < (radius + 0.008) * 1.05 * map.unitsPerMeter) continue;
      const w = world(p);
      const ripple = ring(w.x, -0.103, w.z, radius, 0.008, '#A6F0E9');
      ripple.scale.y = 0.36;
      this.ripples.push(ripple);
    }
    for (const [i, { pit, rim: y, center }] of pitPlatforms.entries()) {
      const w = world(pit.center),
        tint = i ? '#26C6DA' : '#7C4DFF';
      const radius = pit.radius / map.unitsPerMeter, floorY = center + platformThickness / 2;
      disc(w.x, center, w.z, radius, i ? '#476D67' : '#5C506C');
      ring(w.x, y, w.z, radius * 0.93, 0.015, tint);
      ring(w.x, y, w.z, radius * 0.72, 0.009, '#E3CC99');
      for (let j = 0; j < 24; j++) {
        const angle = (j * Math.PI) / 12,
          x = w.x + Math.cos(angle) * radius * 0.84,
          z = w.z + Math.sin(angle) * radius * 0.84;
        const probe = fromWorld(w.x + Math.cos(angle) * radius * 1.1, w.z + Math.sin(angle) * radius * 1.1);
        if (!closedObstacles.some((o) => o.isPitWall && pointInPolygon(probe, o.polygon))) continue;
        // Low pavers sit between the floor rings. Braziers belong on the rear arc of the +Z camera.
        const pillar = j % 8 === 2 && z <= w.z + 0.05;
        const height = pillar ? 0.15 : 0.014, top = floorY + height;
        add(cube, x, floorY + height / 2, z, 0.092, height, 0.14, j % 2 ? '#657B88' : '#728591', -angle);
        add(cube, x, top + 0.005, z, 0.078, 0.010, 0.13, '#C4BBA6', -angle);
        if (pillar) {
          add(cube, x, top + 0.050, z, 0.135, 0.08, 0.135, '#545F6C', -angle);
          add(cube, x, top + 0.15, z, 0.095, 0.14, 0.095, i ? '#FB8A44' : '#A879FF', -angle, 0.24);
          add(cube, x - 0.018, top + 0.20, z, 0.055, 0.10, 0.055, i ? '#FFF5A2' : '#ECC7FF', -angle, -0.17);
        } else if (j % 3 === 0) {
          add(cube, x, top + 0.012, z, 0.032, 0.004, 0.056, i ? '#79B9B7' : '#AC98C4', -angle);
        }
      }
    }
    const instance = (g: T.BufferGeometry, rows: Instance[], parent: T.Group = this.root, transparent = false) => {
      const material = g.hasAttribute('voxelPolish') ? createSceneryVoxelMaterial()
        : new T.MeshStandardMaterial({ roughness: 0.84, vertexColors: g.hasAttribute('color') });
      material.transparent = transparent;
      material.depthWrite = !transparent;
      const m = new T.InstancedMesh(g, material, rows.length), obj = new T.Object3D();
      rows.forEach((r, i) => {
        obj.position.set(r.x, r.y, r.z);
        obj.scale.set(r.sx, r.sy, r.sz);
        obj.rotation.set(0, r.ry, r.rz);
        obj.updateMatrix();
        m.setMatrixAt(i, obj.matrix);
        m.setColorAt(i, r.tint);
      });
      m.castShadow = false;
      m.receiveShadow = false;
      parent.add(m);
      return m;
    };
    for (const [g, list] of sets) {
      const batch = instance(g, list);
      if (g !== cube && g !== leaf) this.scenery.push(new SceneryBatch(batch));
    }
    for (const side of SIDES) {
      const site = map.bases[side].fountain, w = world(site.center), h = heightAt(site.center);
      const r = site.radius / map.unitsPerMeter;
      disc(w.x, h + fountainPlatformOffset, w.z, r * fountainPlatformScale, side === 'blue' ? '#6d9bc4' : '#cb7d88');
      ring(w.x, h + .053, w.z, r * fountainPlatformScale, .026, '#e3c378');
      // Place both fountain arches on the northern (-Z) backdrop arc so neither stands
      // between the +Z broadcast camera and heroes spawning or defending at the Nexus.
      const stones: Instance[] = [], trim = rgb(side === 'blue' ? '#64DFFF' : '#FF8996');
      for (let j = 0; j <= 14; j++) {
        const a = j * Math.PI / 14, x = Math.cos(a) * r, y = .10 + Math.sin(a) * r * 1.12, z = -r * .83;
        stones.push({ x, y, z, sx: .18, sy: .19, sz: .19, ry: 0, rz: 0, tint: rgb(j % 2 ? '#9ea5b2' : '#b8bec9') },
          { x, y, z: z + .12, sx: .086, sy: .115, sz: .05, ry: 0, rz: 0, tint: trim });
      }
      const arch = instance(cube, stones);
      arch.name = `${side}-fountain-arch`;
      arch.position.set(w.x, h, w.z);
      this.fountainArches.set(side, arch);
    }
    const placed = (p: Vec2, y: number, ry = 0, tint = '#ffffff'): Instance => ({
      ...world(p), y, ry, rz: 0, sx: 1, sy: 1, sz: 1, tint: rgb(tint),
    });
    // Trace the clipped water polygon. Short, staggered crests collect around the fords.
    const crests: Instance[] = [];
    for (let i = 1; i < river.length; i++) {
      const a = river[i - 1]!, b = river[i]!;
      const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
      const count = Math.floor(length / 270);
      for (let j = 0; j < count; j++) {
        const f = (j + 0.5) / count, x = a.x + dx * f, y = a.y + dy * f;
        const yaw = Math.atan2(dy, dx);
        const at = (inset: number) => ({ x: x - dy / length * inset, y: y + dx / length * inset });
        const inward = pointInPolygon(at(55), river) ? 1 : -1;
        const p = at(inward * (85 + 26 * Math.sin(i * 3 + j)));
        if (signed(p, river) < 45) continue;
        const ford = LANES.some(lane => projectPointToPolyline(p, map.lanes[lane].waypoints).distanceSquared
          < (map.lanes[lane].width * 0.65) ** 2);
        if (!ford && j % 4 === 2) continue;
        crests.push({ ...placed(p, riverSurface + 0.009, yaw, '#a8ddd4'),
          sx: 0.12 + 0.045 * Math.sin(j + i), sy: 0.009, sz: 0.024 });
        if (ford) crests.push({ ...placed(at(inward * 196), riverSurface + 0.009, yaw, '#d0eee2'),
          sx: 0.085, sy: 0.008, sz: 0.018 });
      }
    }
    const foam = instance(cube, crests, this.root, true);
    foam.name = 'riverbank-foam';
    foam.castShadow = foam.receiveShadow = false;
    foam.renderOrder = 2;
    foam.material.opacity = 0.71;
    foam.material.emissive.set('#8bc8cc');
    foam.material.emissiveIntensity = 0.34;
    foam.material.onBeforeCompile = shader => {
      shader.uniforms.uTide = this.tide;
      shader.vertexShader = 'uniform float uTide;\n' + shader.vertexShader.replace('#include <begin_vertex>',
        `#include <begin_vertex>
         float phase = uTide * 1.1 + float(gl_InstanceID) * 2.4;
         transformed.x = transformed.x * (.83 + .17 * cos(phase)) + .52 * sin(phase);
         transformed.z += .6 * sin(phase * .7);`);
    };
    const gates = gateSites();
    const pillars = instance(createGatePillarGeometry(), gates.map(g => placed(g.p, heightAt(g.p), g.yaw)));
    pillars.name = 'highland-pillars';
    const banners = instance(createBannerGeometry(), gates.map(g =>
      placed(g.p, heightAt(g.p) + 0.91, g.yaw, g.side === 'blue' ? '#398bd5' : '#d94559')));
    banners.name = 'faction-banners';
    banners.castShadow = false;
    const shadeCloth = banners.material.onBeforeCompile;
    banners.material.onBeforeCompile = (shader, renderer) => {
      shadeCloth.call(banners.material, shader, renderer);
      shader.uniforms.windTime = this.tide;
      shader.vertexShader = 'uniform float windTime;\n' + shader.vertexShader.replace('#include <begin_vertex>',
        `#include <begin_vertex>
         float wind = windTime * 3.5 + float(gl_InstanceID) * 1.7;
         transformed.z += position.x * .29 * sin(wind - position.x * 17.);
         transformed.y += position.x * .09 * cos(wind - position.x * 12.);`);
    };
    // Warm lights mark the two mid-lane banks and the shoulders of jungle entrances.
    const lamps: Vec2[] = [];
    const stones: Instance[] = [];
    for (const ford of riverFords()) {
      lamps.push(ford.lamp);
      for (const [n, step] of ford.stones.entries()) {
        stones.push({ ...placed(step, walkingSurfaceAt(step) + 0.013, n * 0.24, '#b5bdad'),
          sx: 0.19, sy: 0.034, sz: 0.135 });
      }
      for (const o of map.obstacles.filter(o => o.side === ford.side && ['wolf-ridge', 'raptor-ridge'].includes(o.site)))
        lamps.push(o.polygon[0]!);
    }
    const posts = instance(createLanternGeometry(), lamps.map(p => placed(p, heightAt(p))));
    posts.name = 'path-lanterns';
    const lights = instance(cube, lamps.map(p => ({ ...placed(p, heightAt(p) + 0.305),
      sx: 0.093, sy: 0.116, sz: 0.093 })));
    lights.material.color.set('#ffdd92');
    lights.material.emissive.set('#ffae50');
    lights.material.emissiveIntensity = 1.1;
    lights.castShadow = false;
    instance(cube, stones).name = 'river-stepping-stones';
    for (const [name, group] of Object.entries(this.climates)) {
      group.name = 'rift-' + name;
      group.visible = false;
      this.root.add(group);
    }
    for (const field of ELEMENTAL_ZONES.hextech) {
      const radius = field.radius / map.unitsPerMeter;
      const crystal = new T.OctahedronGeometry(.14);
      const material = new T.MeshStandardMaterial({ color: 0x7cf3ff, emissive: 0x00c8ff, emissiveIntensity: 1.65 });
      const ring = new T.Mesh(new T.RingGeometry(radius * .88, radius, 48), material);
      const origin = world(field.center);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(origin.x, walkingSurfaceAt(field.center) + .055, origin.z);
      this.climates.hextech.add(ring);
      for (let i = 0; i < 6; i++) {
        const angle = i * Math.PI / 3;
        const x = origin.x + radius * Math.cos(angle), z = origin.z + radius * Math.sin(angle);
        const node = new T.Mesh(crystal, material);
        node.scale.y = 2;
        node.position.set(x, walkingSurfaceAt(fromWorld(x,z)) + .26, z);
        this.climates.hextech.add(node);
      }
    }
    for (const zone of ELEMENTAL_ZONES.chemtech) {
      const points = zone.polygon.map(p => new T.Vector2(p.x, p.y));
      const vertices = zone.polygon.flatMap(p => {
        const v = world(p);
        return [v.x, walkingSurfaceAt(p) + .055, v.z];
      });
      const geometry = new T.BufferGeometry();
      geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
      geometry.setIndex(T.ShapeUtils.triangulateShape(points, []).flat());
      const pool = new T.Mesh(geometry, new T.MeshBasicMaterial({
        color: 0x8cf527, transparent: true, opacity: .68, depthWrite: false, side: T.DoubleSide,
      }));
      this.climates.chemtech.add(pool);
    }
    for (const site of map.elementalSites) {
      const a = world(site.wall.a),
        b = world(site.wall.b),
        wallWidth = site.wall.width / map.unitsPerMeter;
      const stones: Instance[] = [];
      for (let j = 0; j < 8; j++) {
        const f = j / 7,
          x = a.x + (b.x - a.x) * f,
          z = a.z + (b.z - a.z) * f;
        const y = walkingSurfaceAt(fromWorld(x, z)),
          h = 0.18 + 0.39 * Math.sin(f * Math.PI);
        for (const [level, width, height, tint] of [
          [0.13, 1.45, 0.27, '#6B534D'],
          [h / 2 + 0.11, 0.8, h, '#C29362'],
          [h + 0.1, 0.52, 0.12, '#F9D487'],
        ] as const)
          stones.push({
            x,
            y: y + level,
            z,
            sx: wallWidth * width,
            sy: height,
            sz: wallWidth * width,
            tint: rgb(tint),
            ry: 0.42,
            rz: (f - 0.5) * 0.65,
          });
      }
      for (let j = 0; j < 5; j++) {
        const f = j / 4,
          x = a.x + (b.x - a.x) * f,
          z = a.z + (b.z - a.z) * f;
        const h = 0.18 + 0.22 * Math.sin(f * Math.PI),
          y = walkingSurfaceAt(fromWorld(x, z)) + 0.18;
        for (let k = 0; k < 3; k++) {
          const width = 0.13 - 0.029 * k,
            lean = (f - 0.5) * 0.66;
          stones.push({
            x: x + (k + 1) * lean * 0.08,
            y: y + h + k * 0.085,
            z: z + Math.cos(j * 2) * 0.06,
            sx: width,
            sy: 0.15,
            sz: width * 0.82,
            tint: rgb(['#A77143', '#E0AE61', '#FFE5A2'][k]!),
            ry: 0.79,
            rz: -lean,
          });
        }
      }
      instance(cube, stones, this.climates.mountain);
      const c = world(site.wind.center),
        radius = site.wind.radius / map.unitsPerMeter;
      const rotor = new T.Group();
      rotor.position.set(c.x, walkingSurfaceAt(site.wind.center) + 0.025, c.z);
      this.climates.cloud.add(rotor);
      this.cyclones.push(rotor);
      for (let j = 0; j < 6; j++) {
        const arc = new T.Mesh(
          new T.RingGeometry(radius * (j < 3 ? 0.88 : 0.54), radius * (j < 3 ? 1 : 0.59), 24, 1, j * 2.1, 1.5),
          new T.MeshBasicMaterial({
            color: j < 3 ? '#D2FFF3' : '#FFFFFF',
            transparent: true,
            opacity: 0.95,
            depthWrite: false,
            side: T.DoubleSide,
          }),
        );
        arc.rotation.x = -Math.PI / 2 + (j >= 3 ? 0.19 : 0);
        arc.position.y = j < 3 ? 0 : 0.23;
        arc.renderOrder = 3;
        rotor.add(arc);
      }
      // Two tapering streamers climb out of the marked wind zone.
      for (let arm = 0; arm < 2; arm++) {
        const verts: number[] = [],
          triangles: number[] = [];
        for (let n = 0; n <= 36; n++) {
          const f = n / 36,
            angle = f * 5.4 + arm * Math.PI,
            r = radius * (0.83 - 0.53 * f);
          const x = Math.cos(angle) * r,
            z = Math.sin(angle) * r,
            y = 0.04 + f * 0.45;
          verts.push(x, y, z, x, y + 0.039 * Math.sin(Math.PI * f), z);
          if (n) {
            const i = n * 2;
            triangles.push(i - 2, i - 1, i, i, i - 1, i + 1);
          }
        }
        const ribbon = new T.BufferGeometry();
        ribbon.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
        ribbon.setIndex(triangles);
        const stream = new T.Mesh(
          ribbon,
          new T.MeshBasicMaterial({
            color: '#ECFFF7',
            transparent: true,
            opacity: 0.78,
            depthWrite: false,
            side: T.DoubleSide,
          }),
        );
        stream.renderOrder = 3;
        rotor.add(stream);
      }
      for (const weather of ['infernal', 'ocean'] as const) {
        const poly = weather === 'ocean' ? site.brush : map.brushes.find((b) => b.id === site.burnedBrush)!.polygon;
        const origin = center(poly),
          particles: Instance[] = [],
          cinders: Instance[] = [];
        for (let j = 0; j < 150; j++) {
          const p = { x: origin.x + (rand() - 0.5) * 1550, y: origin.y + (rand() - 0.5) * 1550 };
          if (!pointInPolygon(p, poly)) continue;
          const v = world(p),
            size = 0.018 + rand() * 0.018;
          if (weather === 'infernal')
            cinders.push({
              x: v.x,
              y: walkingSurfaceAt(p) + 0.012 + j * 0.00005,
              z: v.z,
              sx: 0.12,
              sy: 0.015,
              sz: 0.09,
              tint: rgb(j % 4 ? '#3F343A' : '#90462F'),
              ry: 0.25,
              rz: 0,
            });
          particles.push({
            x: v.x,
            y: walkingSurfaceAt(p) + rand() * 0.33,
            z: v.z,
            sx: size,
            sy: size * (weather === 'ocean' ? 1 : 2),
            sz: size,
            tint: rgb(weather === 'ocean' ? '#C6FFFB' : j % 3 ? '#FF9346' : '#FFE8A0'),
            ry: 0.7,
            rz: 0.2,
          });
        }
        if (cinders.length) instance(cube, cinders, this.climates.infernal);
        const motes = instance(cube, particles, this.climates[weather]);
        this.motes.push(motes);
        motes.castShadow = motes.receiveShadow = false;
        motes.material.emissive.set(weather === 'ocean' ? '#57C9DD' : '#FF6A24');
        motes.material.onBeforeCompile = (shader) => {
          shader.uniforms.uTime = this.tide;
          shader.vertexShader =
            'uniform float uTime;\n' +
            shader.vertexShader.replace(
              '#include <project_vertex>',
              `#include <project_vertex>
            float phase=uTime*.65+float(gl_InstanceID)*.618;
            mvPosition.xy+=vec2(.05*sin(phase*6.28),fract(phase)*.38);
            gl_Position=projectionMatrix*mvPosition;`,
            );
        };
      }
    }
    for (const [i, b] of [...map.brushes, ...map.elementalSites.map((s) => ({ polygon: s.brush }))].entries()) {
      const aquatic = i >= map.brushes.length;
      const c = center(b.polygon),
        w = world(c),
        pts: Instance[] = [];
      for (let n = 0; n < (aquatic ? 280 : 165); n++) {
        const p = { x: c.x + (rand() - 0.5) * 1400, y: c.y + (rand() - 0.5) * 1400 };
        if (!pointInPolygon(p, b.polygon)) continue;
        const q = world(p);
        for (let j = 0; j < 3; j++)
          pts.push({
            x: q.x - w.x + rand() * 0.06,
            y: walkingSurfaceAt(p) + 0.115,
            z: q.z - w.z + rand() * 0.05,
            sx: 0.045,
            sy: aquatic ? 0.27 + rand() * 0.17 : 0.23 + rand() * 0.09,
            sz: 0.058,
            tint: rgb(aquatic ? (j % 2 ? '#39C990' : '#246F69') : j % 2 ? '#97C669' : '#598D52'),
            ry: rand() * 6,
            rz: (rand() - 0.5) * 0.49,
          });
      }
      const group = instance(leaf, pts, this.root, true);
      group.position.set(w.x, 0, w.z);
      group.visible = !aquatic;
      group.material.opacity = 0.88;
      group.renderOrder = 2;
      this.wind.push(group);
    }
    const puff = new T.SphereGeometry(1, 12, 8);
    const surface = puff.getAttribute('normal'),
      cloudColors: number[] = [];
    const underside = rgb('#5D7994'),
      sunlit = rgb('#C8DBE8');
    for (let i = 0; i < surface.count; i++) {
      const c = underside.clone().lerp(sunlit, smooth(-0.65, 0.65, surface.getY(i)));
      cloudColors.push(c.r, c.g, c.b);
    }
    puff.setAttribute('color', new T.Float32BufferAttribute(cloudColors, 3));
    for (let layer = 0; layer < 2; layer++) {
      const g = new T.Group();
      this.root.add(g);
      this.clouds.push(g);
      const cloud: Instance[] = [];
      for (let n = 0; n < 73; n++) {
        const a = rand() * Math.PI * 2,
          r = 11 + rand() * 25;
        const x = Math.cos(a) * r,
          z = Math.sin(a) * r;
        // Keep even the tallest puff below the floating rocks and the foot of the cliff.
        const base = -6.1 - layer * 1.8 + rand() * 0.45;
        const size = 1.0 + rand() * 1.15,
          turn = rand() * Math.PI * 2;
        for (let j = 0; j < 5; j++) {
          const main = j === 0;
          const angle = turn + (j * Math.PI) / 2 + (rand() - 0.5) * 0.5;
          const spread = main ? 0 : size * (0.7 + rand() * 0.32);
          const radius = main ? size : size * (0.49 + rand() * 0.35);
          cloud.push({
            x: x + spread * Math.cos(angle) * 1.2,
            y: base + radius * (main ? 0.45 : 0.22),
            z: z + spread * Math.sin(angle),
            sx: radius * 1.15,
            sy: radius * (main ? 0.86 : 0.72),
            sz: radius,
            tint: rgb(layer ? '#8AA6BC' : '#B8CEE0'),
            ry: angle,
            rz: 0,
          });
        }
      }
      const m = instance(puff, cloud, g);
      m.name = 'cloud-bank';
      m.material.vertexColors = true;
      m.material.roughness = 1;
      m.material.emissive.set('#6D92B0');
      m.material.emissiveIntensity = 0.14;
      m.castShadow = m.receiveShadow = false;
      this.scenery.push(new SceneryBatch(m));
    }
    const islets: Instance[] = [];
    for (let n = 0; n < 16; n++) {
      const a = n * 0.73,
        r = 17.5 + (n % 4) * 2.4,
        x = Math.cos(a) * r,
        z = Math.sin(a) * r,
        sz = 0.35 + rand() * 0.55;
      islets.push(
        { x, y: -5.85, z, sx: sz, sy: sz * 1.13, sz: sz * 0.8, tint: rgb('#9A9685'), ry: a, rz: 0.2 },
        { x, y: -5.41, z, sx: sz, sy: sz * 0.33, sz: sz * 0.8, tint: rgb('#89B675'), ry: a, rz: 0.1 },
      );
    }
    instance(cube, islets);
    this.root.traverse(node => {
      if (node instanceof T.Mesh && node !== turf) this.toneScenery(node);
    });
    if (typeof Image === 'function' && typeof document !== 'undefined' && typeof document.createElementNS === 'function') {
      const loader = new T.TextureLoader().setPath('/assets/map/');
      const load = (name: string, apply: (texture: T.Texture) => void) => new Promise<boolean>(resolve => {
        this.groundTextures.push(loader.load(name, texture => {
          if (!this.disposed) {
            texture.minFilter = T.LinearMipmapLinearFilter;
            texture.magFilter = T.LinearFilter;
            apply(texture);
          }
          resolve(!this.disposed);
        }, undefined, () => resolve(false)));
      });
      // Keep the vertex-painted fallback visible until the albedo has actually decoded.
      const albedo = load('ground_albedo.webp', texture => {
        texture.colorSpace = T.SRGBColorSpace;
        for (const material of painted) {
          material.map = texture;
          material.vertexColors = false;
          material.color.set(0xffffff);
          material.needsUpdate = true;
        }
      });
      const roughness = load('ground_roughness.webp', texture => {
        // Linear channels carry bank/ford depth in R and the material's roughness in G.
        texture.colorSpace = T.NoColorSpace;
        for (const material of [...painted, waterMaterial]) {
          material.roughnessMap = texture;
          material.needsUpdate = true;
        }
      });
      this.texturesReady = Promise.all([albedo, roughness]).then(results => results.every(Boolean));
    }
  }
  toneScenery(mesh: T.Mesh) {
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!(mat instanceof T.MeshStandardMaterial) || this.toned.has(mat)) continue;
      this.toned.add(mat);
      const original = mat.onBeforeCompile, key = mat.customProgramCacheKey();
      mat.customProgramCacheKey = () => key + '/battle-focus';
      mat.onBeforeCompile = (shader, renderer) => {
        original.call(mat, shader, renderer);
        shader.uniforms.battleFocus = this.combatMix;
        shader.fragmentShader = 'uniform float battleFocus;\n' + shader.fragmentShader.replace('#include <opaque_fragment>', `
          float backgroundLight = dot(outgoingLight, vec3(.2126,.7152,.0722));
          outgoingLight = mix(outgoingLight, vec3(backgroundLight), .24 * battleFocus);
          outgoingLight *= 1. - .16 * battleFocus;
          #include <opaque_fragment>
        `);
      };
    }
  }
  cullScenery(viewProjection: T.Matrix4) {
    for (const batch of this.scenery) batch.update(viewProjection);
  }
  setFountainOpacity(side: Side, opacity: number) {
    const material = this.fountainArches.get(side)!.material;
    const transparent = opacity < 1;
    if (material.transparent !== transparent) material.needsUpdate = true;
    material.opacity = opacity;
    material.transparent = transparent;
    material.depthWrite = !transparent;
    material.envMapIntensity = transparent ? opacity * opacity : 1;
  }
  setNexusShatter(side: Side, seconds: number) {
    const arch = this.fountainArches.get(side)!;
    const scale = 1 - smooth(0, .55, seconds);
    if (scale === arch.scale.y) return false;
    arch.scale.y = scale;
    arch.visible = scale > 0;
    return true;
  }
  update(t: number, brushes: Set<number> | readonly number[], element?: DragonElement, snap = false) {
    const opacity = brushes instanceof Set ? this.brushFades.sample(brushes, snap) : brushes;
    for (const [key, group] of Object.entries(this.climates)) group.visible = key === element;
    this.techMix.value.set(Number(element === 'hextech'), Number(element === 'chemtech'));
    this.climateMix.value.set(
      Number(element === 'infernal'),
      Number(element === 'ocean'),
      Number(element === 'mountain'),
      Number(element === 'cloud'),
    );
    if (element === 'cloud')
      this.cyclones.forEach((g, i) => {
        g.rotation.y = (i ? -1 : 1) * t * 1.7;
      });
    this.tide.value = t;
    for (const batch of this.motes) batch.count = Math.round(batch.instanceMatrix.count * (1 - .7 * this.combatMix.value));
    this.wind.forEach((m, i) => {
      m.visible =
        i >= map.brushes.length
          ? element === 'ocean' || element === 'chemtech'
          : element !== 'infernal' || !map.elementalSites.some((s) => s.burnedBrush === map.brushes[i]!.id);
      m.rotation.z = Math.sin(t * 1.6 + i) * .038 * (1 - .65 * this.combatMix.value);
      const mat = m.material as T.MeshStandardMaterial;
      mat.opacity = opacity[i]!;
    });
    this.clouds.forEach((g, i) => {
      g.position.x = Math.sin(t * 0.014 + i) * 0.62;
      g.position.z = Math.cos(t * 0.012 + i) * 0.36;
    });
    this.ripples.forEach((m, i) => {
      const s = 0.87 + 0.18 * Math.sin(t * 1.8 + i);
      m.scale.set(s, s * 0.4, s);
    });
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const texture of this.groundTextures.splice(0)) texture.dispose();
    disposeTree(this.root);
  }
}
