import { Group } from 'three';
import type { BufferGeometry, Mesh } from 'three';
import { meshFromVoxels, VoxelMaterials, VoxelMeshBuilder } from './builder.js';
import type { Point3, VoxelPaint } from './builder.js';

export type Sculpt = (voxels: VoxelMeshBuilder) => void;
export const SIDE_COLOR = { blue: 0x38bdf8, red: 0xfb7185 } as const;

export interface ModelRig {
  readonly root: Group;
  setHitFlash(intensity: number): void;
  triggerHitFlash(timeSec: number): void;
  setStealthOpacity(opacity: number): void;
  update(timeSec: number): void;
  dispose(): void;
}

interface GeometrySet { users: number; parts: Map<string, BufferGeometry> }
const shared = new Map<string, GeometrySet>();

/** Only an explicit, finite model key (e.g. minion side/kind) shares immutable geometry.
 * Its last live rig releases the GPU buffers. Materials always belong to the instance. */
export class Sculpture implements ModelRig {
  readonly root = new Group();
  readonly materials = new VoxelMaterials();
  private readonly library: GeometrySet;
  private readonly details: { mesh: Mesh; levels: BufferGeometry[] }[] = [];
  private disposed = false;

  constructor(name: string, readonly unit: number, private readonly sharedKey?: string) {
    this.root.name = name;
    this.library = (sharedKey && shared.get(sharedKey)) || { users: 0, parts: new Map() };
    this.library.users++;
    if (sharedKey) shared.set(sharedKey, this.library);
  }

  joint(parent: Group, name: string, x = 0, y = 0, z = 0) {
    const group = new Group();
    group.name = name;
    group.position.set(x * this.unit, y * this.unit, z * this.unit);
    parent.add(group);
    return group;
  }

  part(parent: Group, name: string, sculpt: Sculpt, size = this.unit, materials = this.materials, simplify = false) {
    let geometry = this.library.parts.get(name);
    if (!geometry) {
      const builder = new VoxelMeshBuilder({ voxelSize: size });
      sculpt(builder);
      geometry = builder.buildGeometry();
      this.library.parts.set(name, geometry);
      if (simplify) for (const factor of [2, 3] as const) {
        const lod = builder.coarsen(factor).buildGeometry();
        // Preserve the full-detail material indices, including emissive accessories and stasis overrides.
        for (const group of lod.groups) {
          group.materialIndex = geometry.userData.emissions.indexOf(lod.userData.emissions[group.materialIndex ?? 0]);
        }
        this.library.parts.set(name + '/' + factor, lod);
      }
    }
    const mesh = meshFromVoxels(geometry, materials);
    if (simplify) this.details.push({ mesh, levels: [geometry,
      this.library.parts.get(name + '/2')!, this.library.parts.get(name + '/3')!] });
    mesh.name = name;
    parent.add(mesh);
    return mesh;
  }

  setDetailLevel(level: 0 | 1 | 2) {
    for (const part of this.details) part.mesh.geometry = part.levels[level]!;
  }

  setHitFlash(i: number) { this.materials.setHitFlash(i); }
  triggerHitFlash(t: number) { this.materials.triggerHitFlash(t); }
  setStealthOpacity(o: number) { this.materials.setStealthOpacity(o); }
  update(t: number) { this.materials.update(t); }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.root.removeFromParent();
    this.materials.dispose();
    if (--this.library.users === 0) {
      for (const geometry of this.library.parts.values()) geometry.dispose();
      this.library.parts.clear();
      if (this.sharedKey) shared.delete(this.sharedKey);
    }
  }
}

export type Plane = 'xy' | 'xz' | 'yz';
export function hoop(b: VoxelMeshBuilder, center: Point3, a: number, d: number, plane: Plane,
  paint: VoxelPaint, start = 0, end = Math.PI * 2, thickness = 0) {
  const points: Point3[] = [];
  const count = Math.max(4, Math.ceil(Math.abs(end - start) * Math.max(a, d) * 2));
  for (let i = 0; i <= count; i++) {
    const angle = start + (end - start) * i / count, u = a * Math.cos(angle), v = d * Math.sin(angle);
    points.push([center[0] + (plane === 'yz' ? 0 : u), center[1] + (plane === 'xy' ? v : plane === 'yz' ? u : 0),
      center[2] + (plane === 'xy' ? 0 : v)]);
  }
  b.stroke(points, paint, thickness);
}

/** A cut jewel with an asymmetric highlight on the front facet. */
export function jewel(b: VoxelMeshBuilder, x: number, y: number, z: number, width: number,
  height: number, depth: number, body: VoxelPaint, facet: VoxelPaint) {
  for (let dy = -height; dy <= height; dy++) {
    const span = 1 - Math.abs(dy) / height;
    for (let dx = -Math.floor(width * span); dx <= width * span; dx++) {
      const thick = Math.max(0, Math.round(depth * (span - Math.abs(dx) / width)));
      b.box(x + dx, y + dy, z - thick, x + dx, y + dy, z + thick, body);
      if (dx <= 0 && dy >= -height / 3) b.set(x + dx, y + dy, z + thick, facet);
    }
  }
}

/** Clumps follow a tapered spine. A continuous raised ribbon follows its lit side. */
export type LockPoint = readonly [x: number, y: number, z: number, width: number];
export function lock(b: VoxelMeshBuilder, path: readonly LockPoint[], dark: VoxelPaint, light: VoxelPaint, depth = 0.72) {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, c = path[i]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2])));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps, lerp = (n: number) => a[n]! + (c[n]! - a[n]!) * t;
      const x = lerp(0), y = lerp(1), z = lerp(2), w = lerp(3);
      b.ellipsoid(x, y, z, w, Math.max(0.8, w * 0.8), Math.max(0.8, w * depth), dark);
      b.set(Math.round(x - w * 0.28), Math.round(y), Math.round(z + w * depth * 0.78), light);
    }
  }
}

export function relief(b: VoxelMeshBuilder, rows: readonly string[], x: number, yTop: number, z: number,
  inks: Readonly<Record<string, VoxelPaint>>) {
  for (const [row, pixels] of rows.entries()) for (let col = 0; col < pixels.length; col++) {
    const ink = inks[pixels[col]!];
    if (ink !== undefined) b.set(x + col, yTop - row, z, ink);
  }
}
