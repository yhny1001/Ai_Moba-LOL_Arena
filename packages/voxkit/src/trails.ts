import {
  AdditiveBlending, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Float32BufferAttribute,
  Group, Matrix4, Mesh, MeshBasicMaterial, Vector3,
} from 'three';
import type { Object3D } from 'three';
import type { LayeredAnimFrame } from './animations.js';
import type { WeaponAttachment } from './weapons.js';

const palettes = {
  wind_steel: [0xbaf9ed, .78], heavy_blood: [0xfc3555, 1.18], stone_quake: [0xf3bd7c, 1.1],
  shadow_blade: [0xad66f9, .83], deep_hook: [0x49e4b0, .68], arcane_beam: [0xffe5a4, .85],
  clockwork_tech: [0x6be3ed, .65], frost_shard: [0x9deaff, .94], flame_burst: [0xff8a4d, 1.05],
  lightning_arc: [0xaebaff, .71], void_venom: [0xe272f1, .89], holy_bloom: [0xffda80, .83],
  gunpowder_shot: [0xffc59c, .55], spirit_flame: [0x9ba6ff, .92], martial_ki: [0xfeebbb, .68],
} as const;
const ribbons = new Map(Object.entries(palettes).map(([id,[color,width]]) => [id, { color: new Color(color), width }]));
const defaultRibbon = ribbons.get('wind_steel')!;

function checkDimensions(capacity: number, lifetime: number, minimum: number) {
  if (!Number.isInteger(capacity) || capacity < minimum || !Number.isFinite(lifetime) || lifetime <= 0)
    throw new RangeError('Expected a positive lifetime and an integer sample capacity of at least ' + minimum);
}

interface BladeSample { base: Vector3; tip: Vector3; time: number; alpha: number; preset: typeof defaultRibbon }

/** Attach root to the effects scene. Both endpoints and the replay clock are sampled in world space. */
export class WeaponTrailRibbon {
  readonly root: Mesh<BufferGeometry, MeshBasicMaterial>;
  private readonly points: Float32BufferAttribute;
  private readonly colors: Float32BufferAttribute;
  private readonly samples: BladeSample[];
  private readonly inverse = new Matrix4();
  private readonly base = new Vector3();
  private readonly tip = new Vector3();
  private first = 0;
  private count = 0;
  private drawing = false;
  private time = -Infinity;
  private disposed = false;

  constructor(readonly capacity = 16, readonly lifetimeSec = .16) {
    checkDimensions(capacity,lifetimeSec,2);
    this.samples = Array.from({ length: capacity }, () => ({
      base: new Vector3(), tip: new Vector3(), time: 0, alpha: 0, preset: defaultRibbon,
    }));
    const geometry = new BufferGeometry(), indices: number[] = [];
    for (let i=0;i<capacity-1;i++) {
      const v = i*2;
      indices.push(v,v+1,v+2, v+1,v+3,v+2);
    }
    this.points = new Float32BufferAttribute(capacity*6,3).setUsage(DynamicDrawUsage);
    this.colors = new Float32BufferAttribute(capacity*8,4).setUsage(DynamicDrawUsage);
    geometry.setAttribute('position',this.points).setAttribute('color',this.colors).setIndex(indices);
    this.root = new Mesh(geometry,new MeshBasicMaterial({
      vertexColors: true, transparent: true, blending: AdditiveBlending, side: DoubleSide, depthWrite: false, toneMapped: false,
    }));
    this.root.name = 'weapon-trail';
    this.root.frustumCulled = false;
    this.clear();
  }

  update(timeSec: number, base: Vector3, tip: Vector3, alpha: number, preset = 'wind_steel') {
    if (this.disposed) return;
    if (timeSec < this.time || timeSec - this.time >= this.lifetimeSec || (alpha > 0 && !this.drawing)) this.clear();
    this.time = timeSec;
    while (this.count && timeSec - this.samples[this.first]!.time >= this.lifetimeSec) {
      this.first = (this.first + 1) % this.capacity;
      this.count--;
    }
    this.drawing = alpha > 0;
    if (this.drawing) {
      const last = this.samples[(this.first + this.count - 1 + this.capacity) % this.capacity]!;
      if (!this.count || last.time !== timeSec) {
        if (this.count === this.capacity) this.first = (this.first + 1) % this.capacity;
        else this.count++;
      }
      const sample = this.samples[(this.first + this.count - 1) % this.capacity]!;
      sample.base.copy(base);
      sample.tip.copy(tip);
      sample.time = timeSec;
      sample.alpha = Math.min(1,alpha);
      sample.preset = ribbons.get(preset) ?? defaultRibbon;
    }
    this.root.visible = this.count >= 2;
    this.root.geometry.setDrawRange(0, Math.max(0, this.count-1) * 6);
    if (!this.root.visible) return;
    this.root.updateWorldMatrix(true,false);
    this.inverse.copy(this.root.matrixWorld).invert();
    for (let i=0;i<this.count;i++) {
      const sample = this.samples[(this.first+i)%this.capacity]!;
      const { color, width } = sample.preset;
      const fade = sample.alpha * (1 - (timeSec - sample.time) / this.lifetimeSec) ** 2;
      this.base.copy(sample.tip).lerp(sample.base,width).applyMatrix4(this.inverse);
      this.tip.copy(sample.tip).applyMatrix4(this.inverse);
      this.points.setXYZ(i*2,this.base.x,this.base.y,this.base.z);
      this.points.setXYZ(i*2+1,this.tip.x,this.tip.y,this.tip.z);
      this.colors.setXYZW(i*2,color.r,color.g,color.b,fade*.20);
      this.colors.setXYZW(i*2+1,color.r,color.g,color.b,fade);
    }
    this.points.needsUpdate = this.colors.needsUpdate = true;
  }

  sampleWeapon(timeSec: number, weapon: WeaponAttachment, frame: LayeredAnimFrame, hand: 'R' | 'L' = 'R') {
    if (frame.discontinuity) this.clear();
    const hasEdge = weapon.getBladeEdge(this.base,this.tip,hand);
    this.update(timeSec,this.base,this.tip,hasEdge ? frame.trailAlpha : 0,frame.trailPreset);
  }

  /** Call for an explicit seek, including short forward jumps inside the lifetime. */
  clear() {
    this.first = this.count = 0;
    this.drawing = this.root.visible = false;
    this.time = -Infinity;
    this.root.geometry.setDrawRange(0,0);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
    this.root.removeFromParent();
    this.root.geometry.dispose();
    this.root.material.dispose();
  }
}

interface GhostSlot { root: Group; material: MeshBasicMaterial; born: number; opacity: number; parts: Mesh[] }
interface GhostGeometry { geometry: BufferGeometry; users: number }

/** A bounded pool of frozen, visible voxel meshes. Slots own their geometry independently of the live rig. */
export class AfterimageGhostPool {
  readonly root = new Group();
  private readonly slots: GhostSlot[];
  private readonly copies = new Map<BufferGeometry, GhostGeometry>();
  private readonly originals = new Map<BufferGeometry, BufferGeometry>();
  private readonly inverse = new Matrix4();
  private next = 0;
  private time = -Infinity;
  private disposed = false;

  constructor(readonly capacity = 4, readonly lifetimeSec = .18, color = 0x9781cb) {
    checkDimensions(capacity,lifetimeSec,1);
    this.root.name = 'afterimages';
    this.slots = Array.from({ length: capacity }, () => {
      const root = new Group();
      root.visible = false;
      this.root.add(root);
      return { root, material: new MeshBasicMaterial({ color, vertexColors: true, transparent: true, depthWrite: false }),
        born: -Infinity, opacity: 0, parts: [] };
    });
  }

  private acquire(original: BufferGeometry) {
    let entry = this.copies.get(original);
    if (!entry) {
      entry = { geometry: original.clone(), users: 0 };
      this.copies.set(original,entry);
      this.originals.set(entry.geometry,original);
    }
    entry.users++;
    return entry.geometry;
  }

  private release(copy: BufferGeometry) {
    const original = this.originals.get(copy)!;
    const entry = this.copies.get(original)!;
    if (--entry.users) return;
    copy.dispose();
    this.copies.delete(original);
    this.originals.delete(copy);
  }

  capture(source: Object3D, timeSec: number, opacity = .42) {
    if (this.disposed) return;
    this.update(timeSec);
    const previous = (this.next + this.capacity - 1) % this.capacity;
    const index = this.slots[previous]!.born === timeSec ? previous : this.next;
    const slot = this.slots[index]!;
    this.next = (index + 1) % this.capacity;
    source.updateWorldMatrix(true,true);
    this.root.updateWorldMatrix(true,false);
    this.inverse.copy(this.root.matrixWorld).invert();
    let used = 0;
    source.traverseVisible(node => {
      if (!(node instanceof Mesh) || node.parent?.name === 'baseRing') return;
      let part = slot.parts[used++];
      if (!part) {
        part = new Mesh(this.acquire(node.geometry),slot.material);
        part.matrixAutoUpdate = false;
        slot.root.add(part);
        slot.parts.push(part);
      } else if (this.originals.get(part.geometry) !== node.geometry) {
        this.release(part.geometry);
        part.geometry = this.acquire(node.geometry);
      }
      part.matrix.multiplyMatrices(this.inverse,node.matrixWorld);
      part.matrixWorldNeedsUpdate = true;
    });
    while (slot.parts.length > used) {
      const part = slot.parts.pop()!;
      part.removeFromParent();
      this.release(part.geometry);
    }
    slot.born = timeSec;
    slot.opacity = slot.material.opacity = Math.max(0,Math.min(1,opacity));
    slot.root.visible = used > 0 && slot.opacity > 0;
  }

  update(timeSec: number, frame?: LayeredAnimFrame) {
    if (timeSec < this.time || frame?.discontinuity) this.clear();
    this.time = timeSec;
    for (const slot of this.slots) {
      const remaining = Math.max(0,1-(timeSec-slot.born)/this.lifetimeSec);
      slot.material.opacity = slot.opacity * remaining * remaining;
      slot.root.visible = remaining > 0 && slot.opacity > 0 && slot.parts.length > 0;
    }
  }

  clear() {
    this.next = 0;
    this.time = -Infinity;
    for (const slot of this.slots) {
      slot.born = -Infinity;
      slot.root.visible = false;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
    this.root.removeFromParent();
    for (const slot of this.slots) {
      for (const part of slot.parts) this.release(part.geometry);
      slot.parts.length = 0;
      slot.root.clear();
      slot.material.dispose();
    }
    this.root.clear();
  }
}
