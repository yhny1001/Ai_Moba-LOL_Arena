import { BufferGeometry, Color, Float32BufferAttribute, Mesh, MeshStandardMaterial, Uint8BufferAttribute } from 'three';

export const HERO_VOXEL_SIZE = 0.07;
export const HIT_FLASH_SECONDS = 0.08;
export type Point3 = readonly [number, number, number];
export type Pigment = number | string;
export type VoxelPaint = Pigment | { readonly color: Pigment; readonly emissive: Pigment };
export interface VoxelOptions { voxelSize?: number; pivot?: Point3 }
export const glow = (color: Pigment, emissive: Pigment = color): VoxelPaint => ({ color, emissive });

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const white = new Color(0xffffff);
const blood = new Color(0xff1936);

export function createVoxelMaterial(emissive: Pigment = 0): MeshStandardMaterial {
  const emission = new Color(emissive);
  const luminous = emission.r + emission.g + emission.b > 0;
  return new MeshStandardMaterial({
    vertexColors: true, roughness: luminous ? 0.34 : 0.56, metalness: luminous ? 0.12 : 0.06,
    emissive: emission.multiplyScalar(0.35),
  });
}

/** A single instanced draw can contain both porous masonry and polished fittings. */
export function createSceneryVoxelMaterial() {
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: .94 });
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float voxelPolish; varying float vPolish;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvPolish = voxelPolish;');
    shader.fragmentShader = 'varying float vPolish;\n' + shader.fragmentShader.replace(
      '#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
      roughnessFactor = mix(roughnessFactor,.34,vPolish);
      metalnessFactor += .48*smoothstep(.45,.9,vPolish);`);
  };
  return material;
}

/** One palette per actor, shared by its joints. Time is absolute replay time in seconds. */
export class VoxelMaterials {
  private readonly entries = new Map<Pigment, { material: MeshStandardMaterial; base: Color }>();
  private flash = 0;
  private rage = 0;
  private readonly tint = new Color(0xffffff);
  private opacity = 1;
  private hitTime: number | undefined;

  get(emission: Pigment = 0): MeshStandardMaterial {
    let entry = this.entries.get(emission);
    if (!entry) {
      const material = createVoxelMaterial(emission);
      entry = { material, base: material.emissive.clone() };
      this.entries.set(emission, entry);
      this.applyOpacity(material);
      material.color.copy(this.tint);
      material.emissive.copy(entry.base).lerp(blood, this.rage).lerp(white, this.flash);
    }
    return entry.material;
  }

  private paintFlash(value: number) {
    const next = clamp01(value);
    if (next === this.flash) return;
    this.flash = next;
    this.paintEmission();
  }

  private paintEmission() {
    for (const { material, base } of this.entries.values())
      material.emissive.copy(base).lerp(blood, this.rage).lerp(white, this.flash);
  }

  setRageGlow(value: number) {
    const next = clamp01(value);
    if (next === this.rage) return;
    this.rage = next;
    this.paintEmission();
  }

  setTint(color: Pigment) {
    this.tint.set(color);
    for (const { material } of this.entries.values()) material.color.copy(this.tint);
  }

  setHitFlash(intensity: number) { this.hitTime = undefined; this.paintFlash(intensity); }
  triggerHitFlash(timeSec: number) { this.hitTime = timeSec; this.paintFlash(1); }
  update(timeSec: number) {
    if (this.hitTime === undefined) return;
    const age = timeSec - this.hitTime;
    this.paintFlash(age < 0 ? 0 : 1 - age / HIT_FLASH_SECONDS);
  }

  private applyOpacity(material: MeshStandardMaterial) {
    const transparent = this.opacity < 1;
    if (material.transparent !== transparent) material.needsUpdate = true;
    material.transparent = transparent;
    material.depthWrite = !transparent;
    material.opacity = this.opacity;
    material.emissiveIntensity = transparent ? Math.max(0.38, this.opacity) : 1;
    material.envMapIntensity = transparent ? 0.55 : 1;
  }

  setStealthOpacity(value: number) {
    const next = clamp01(value);
    if (next === this.opacity) return;
    this.opacity = next;
    for (const { material } of this.entries.values()) this.applyOpacity(material);
  }

  dispose() { for (const { material } of this.entries.values()) material.dispose(); this.entries.clear(); }
}

interface Cell { x: number; y: number; z: number; paint: VoxelPaint }
interface Face { n: Point3; u: Point3; v: Point3; light: number }
// u cross v is the outward normal. Front is +Z.
const faces: readonly Face[] = [
  { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1], light: 1.06 },
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], light: 0.78 },
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], light: 0.96 },
  { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0], light: 0.91 },
  { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0], light: 0.93 },
  { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0], light: 0.93 },
];
const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
const occlusion = [1, 0.91, 0.83, 0.75] as const;

// The common case fits exactly in a JS integer. Distant sparse cells still have unique keys.
function cellKey(x: number, y: number, z: number) {
  if (Math.abs(x) < 32768 && Math.abs(y) < 32768 && Math.abs(z) < 32768)
    return (x + 32768) * 4294967296 + (y + 32768) * 65536 + z + 32768;
  return [x, y, z].join(',');
}

/** Integer coordinates denote cell centres. Shape bounds are inclusive; pivot is in grid units. */
export class VoxelMeshBuilder {
  readonly voxelSize: number;
  readonly pivot: Point3;
  private readonly cells = new Map<number | string, Cell>();

  constructor({ voxelSize = HERO_VOXEL_SIZE, pivot = [0, 0, 0] }: VoxelOptions = {}) {
    if (!(voxelSize > 0 && Number.isFinite(voxelSize))) throw new RangeError('Expected a finite positive voxel size');
    this.voxelSize = voxelSize;
    this.pivot = pivot;
  }

  set(x: number, y: number, z: number, paint: VoxelPaint): this {
    if (!(Number.isSafeInteger(x) && Number.isSafeInteger(y) && Number.isSafeInteger(z)))
      throw new RangeError('Expected integer voxel coordinates');
    this.cells.set(cellKey(x, y, z), { x, y, z, paint });
    return this;
  }

  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, paint: VoxelPaint): this {
    for (let x = Math.ceil(x0); x <= x1; x++)
      for (let y = Math.ceil(y0); y <= y1; y++)
        for (let z = Math.ceil(z0); z <= z1; z++) this.set(x, y, z, paint);
    return this;
  }

  clearBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): this {
    for (const [key, { x, y, z }] of this.cells)
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1 && z >= z0 && z <= z1) this.cells.delete(key);
    return this;
  }

  /** Keep the original and stamp its reflection about the specified X plane. */
  mirrorX(plane = 0): this {
    for (const { x, y, z, paint } of [...this.cells.values()]) this.set(2 * plane - x, y, z, paint);
    return this;
  }

  disc(cx: number, y: number, cz: number, radius: number, paint: VoxelPaint): this {
    return this.cylinder(cx, y, y, cz, radius, paint);
  }

  cylinder(cx: number, y0: number, y1: number, cz: number, radius: number, paint: VoxelPaint): this {
    for (let x = Math.ceil(cx - radius); x <= cx + radius; x++)
      for (let z = Math.ceil(cz - radius); z <= cz + radius; z++)
        if ((x - cx) ** 2 + (z - cz) ** 2 <= radius ** 2)
          this.box(x, y0, z, x, y1, z, paint);
    return this;
  }

  ellipsoid(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, paint: VoxelPaint): this {
    for (let y = Math.ceil(cy - ry); y <= cy + ry; y++)
      for (let x = Math.ceil(cx - rx); x <= cx + rx; x++)
        for (let z = Math.ceil(cz - rz); z <= cz + rz; z++)
          if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 + ((z - cz) / rz) ** 2 <= 1)
            this.set(x, y, z, paint);
    return this;
  }

  sphere(x: number, y: number, z: number, radius: number, paint: VoxelPaint): this {
    return this.ellipsoid(x, y, z, radius, radius, radius, paint);
  }

  /** Sweep a stepped round strand through control points in cell space. */
  stroke(points: readonly Point3[], paint: VoxelPaint, radius = 0): this {
    for (let i = 0; i < points.length; i++) {
      const a = points[Math.max(0, i - 1)]!, b = points[i]!;
      const steps = Math.max(1, Math.ceil(Math.max(...b.map((value, axis) => Math.abs(value - a[axis]!)))));
      for (let j = i === 0 ? steps : 1; j <= steps; j++) {
        const t = j / steps;
        const x = Math.round(a[0] + (b[0] - a[0]) * t);
        const y = Math.round(a[1] + (b[1] - a[1]) * t);
        const z = Math.round(a[2] + (b[2] - a[2]) * t);
        if (radius >= 1) this.sphere(x, y, z, radius, paint);
        else this.set(x, y, z, paint);
      }
    }
    return this;
  }

  /** Keep the dominant pigment in each block; a single bright stitch must not tint the entire coat. */
  coarsen(factor: 2 | 3) {
    const shift = (factor - 1) / 2;
    const [x, y, z] = this.pivot;
    const reduced = new VoxelMeshBuilder({ voxelSize: this.voxelSize * factor,
      pivot: [(x - shift) / factor, (y - shift) / factor, (z - shift) / factor] });
    const votes = new Map<number | string, Map<VoxelPaint, number>>();
    for (const cell of this.cells.values()) {
      const i = Math.floor(cell.x / factor), j = Math.floor(cell.y / factor), k = Math.floor(cell.z / factor);
      const key = cellKey(i, j, k);
      let block = votes.get(key);
      if (!block) votes.set(key, block = new Map());
      const count = (block.get(cell.paint) ?? 0) + 1;
      block.set(cell.paint, count);
      const best = reduced.cells.get(key);
      if (!best || count > block.get(best.paint)!) reduced.set(i, j, k, cell.paint);
    }
    return reduced;
  }

  /** Scenery also bakes ground-to-crown shading and a byte of surface finish per vertex. */
  buildGeometry(scenery?: { polished: readonly Pigment[] }): BufferGeometry {
    const positions: number[] = [], normals: number[] = [], colors: number[] = [];
    const polish: number[] = [];
    let bottom = Infinity, top = -Infinity;
    if (scenery) for (const { y } of this.cells.values()) {
      bottom = Math.min(bottom, y);
      top = Math.max(top, y);
    }
    const batches = new Map<Pigment, number[]>(), pigments = new Map<Pigment, Color>();
    const occupied = (x: number, y: number, z: number) => Number(this.cells.has(cellKey(x, y, z)));
    const [px, py, pz] = this.pivot, size = this.voxelSize;
    for (const { x, y, z, paint } of this.cells.values()) {
      const pigment = typeof paint === 'object' ? paint.color : paint;
      const emission = typeof paint === 'object' ? paint.emissive : 0;
      let exposure = 1, finish = 0;
      if (scenery) {
        const grain = ((Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & 255) / 255;
        exposure = .89 + .12 * (y - bottom) / Math.max(1, top - bottom) + .042 * (grain - .5);
        finish = Math.round((scenery.polished.includes(pigment) ? 209 : 0) + 25 * grain);
      }
      let color = pigments.get(pigment);
      if (!color) { color = new Color(pigment); pigments.set(pigment, color); }
      let indices = batches.get(emission);
      if (!indices) { indices = []; batches.set(emission, indices); }
      for (const { n, u, v, light } of faces) {
        const ox = x + n[0], oy = y + n[1], oz = z + n[2];
        if (occupied(ox, oy, oz)) continue;
        const start = positions.length / 3;
        const shades: number[] = [];
        for (const [s, t] of corners) {
          const ux = s * u[0], uy = s * u[1], uz = s * u[2];
          const vx = t * v[0], vy = t * v[1], vz = t * v[2];
          const count = occupied(ox + ux, oy + uy, oz + uz) + occupied(ox + vx, oy + vy, oz + vz)
            + occupied(ox + ux + vx, oy + uy + vy, oz + uz + vz);
          const shade = occlusion[count]! * light * exposure;
          shades.push(shade);
          positions.push((x - px + (n[0] + ux + vx) / 2) * size,
            (y - py + (n[1] + uy + vy) / 2) * size, (z - pz + (n[2] + uz + vz) / 2) * size);
          normals.push(...n);
          colors.push(color.r * shade, color.g * shade, color.b * shade);
          if (scenery) polish.push(finish);
        }
        if (shades[0]! + shades[2]! > shades[1]! + shades[3]!)
          indices.push(start, start + 1, start + 3, start + 1, start + 2, start + 3);
        else indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
      }
    }
    const geometry = new BufferGeometry(), indices: number[] = [], emissions: Pigment[] = [];
    for (const [emission, batch] of batches) {
      if (batch.length === 0) continue;
      geometry.addGroup(indices.length, batch.length, emissions.length);
      emissions.push(emission);
      for (const index of batch) indices.push(index);
    }
    geometry.setIndex(indices);
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    if (scenery) geometry.setAttribute('voxelPolish', new Uint8BufferAttribute(polish, 1, true));
    geometry.userData.emissions = emissions;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }

  buildMesh(materials = new VoxelMaterials()) { return meshFromVoxels(this.buildGeometry(), materials); }
}

export function meshFromVoxels(geometry: BufferGeometry, palette: VoxelMaterials) {
  const emissions: Pigment[] = geometry.userData.emissions;
  const materials = emissions.map(color => palette.get(color));
  const mesh = new Mesh(geometry, materials.length > 1 ? materials : materials[0] ?? palette.get());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
