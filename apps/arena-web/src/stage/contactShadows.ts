import type { MinionState } from '@arena/protocol';
import * as T from 'three';
import { isEpicMonster, type MonsterKind } from '../services/replayIndex.js';

const minionRadius: Record<MinionState['kind'], number> = {
  melee: .065, ranged: .065, siege: .093, super: .105,
};

function radialShadow() {
  const size = 64, pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = (y + .5) * 2 / size - 1;
    for (let x = 0; x < size; x++) {
      const u = (x + .5) * 2 / size - 1;
      const falloff = Math.max(0, 1 - u * u - v * v);
      // Tight ambient occlusion under the feet with a wide soft penumbra.
      pixels[4 * (y * size + x) + 3] = Math.round(255 * (.56 * falloff ** 2 + .44 * falloff ** 7));
    }
  }
  const texture = new T.DataTexture(pixels, size, size);
  texture.minFilter = texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function uploadVisible(attribute: T.InstancedBufferAttribute, count: number) {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}

export class ContactShadows {
  readonly mesh: T.InstancedMesh<T.PlaneGeometry, T.MeshBasicMaterial>;
  private readonly colors: T.InstancedBufferAttribute;
  private readonly frustum = new T.Frustum();
  private readonly sphere = new T.Sphere();
  private readonly matrix = new T.Matrix4();

  constructor(capacity: number) {
    const geometry = new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    // Standard RGBA vertex colours can be instanced, including their alpha channel.
    this.colors = new T.InstancedBufferAttribute(new Uint8Array(capacity * 4).fill(255), 4, true);
    geometry.setAttribute('color', this.colors.setUsage(T.DynamicDrawUsage));
    const material = new T.MeshBasicMaterial({
      map: radialShadow(), vertexColors: true, transparent: true, depthWrite: false,
    });
    this.mesh = new T.InstancedMesh(geometry, material, capacity);
    this.mesh.name = 'contact-shadows';
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.count = 0;
  }

  begin(viewProjection: T.Matrix4) {
    this.mesh.count = 0;
    this.frustum.setFromProjectionMatrix(viewProjection);
  }

  hero(x: number, z: number, surfaceY: number, lift: number, opacity: number, scale = .28) {
    const air = T.MathUtils.clamp(lift / .72, 0, 1);
    this.write(x, z, surfaceY, scale * .68 * (1 - .25 * air), .78 * opacity * (1 - .65 * air));
  }

  minion(x: number, z: number, surfaceY: number, kind: MinionState['kind']) {
    this.write(x, z, surfaceY, minionRadius[kind], .62);
  }

  monster(x: number, z: number, surfaceY: number, kind: MonsterKind, rigScale: number) {
    const footprint = kind === 'voidgrubs' ? .8 : isEpicMonster(kind) ? 1.18 : .64;
    this.write(x, z, surfaceY, footprint * rigScale, .65);
  }

  private write(x: number, z: number, surfaceY: number, radius: number, opacity: number) {
    this.sphere.center.set(x, surfaceY + .005, z);
    this.sphere.radius = radius;
    if (!this.frustum.intersectsSphere(this.sphere)) return;
    const i = this.mesh.count++;
    this.matrix.makeScale(radius, 1, radius).setPosition(this.sphere.center);
    this.mesh.setMatrixAt(i, this.matrix);
    this.colors.setW(i, opacity);
  }

  end() {
    const count = this.mesh.count;
    this.mesh.visible = count > 0;
    if (!count) return;
    uploadVisible(this.mesh.instanceMatrix, count);
    uploadVisible(this.colors, count);
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.map!.dispose();
    this.mesh.material.dispose();
  }
}
