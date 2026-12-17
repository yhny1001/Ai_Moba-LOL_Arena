import type { MonsterCampState } from '@arena/protocol';
import { glow } from './builder.js';
import type { Point3, VoxelMeshBuilder } from './builder.js';
import { jewel, lock } from './sculpt.js';

export type DragonElement = NonNullable<MonsterCampState['element']>;
type Brood = DragonElement | 'elder';
export interface DragonColors { scale: number; shade: number; rim: number; membrane: number; core: number; horn: number }
export const DRAGON_COLORS: Record<Brood, DragonColors> = {
  infernal: { scale: 0x9c483b, shade: 0x513348, rim: 0xf78b49, membrane: 0xc95734, core: 0xffad4d, horn: 0x633b47 },
  mountain: { scale: 0x9f9273, shade: 0x555e51, rim: 0xe8c388, membrane: 0x858d69, core: 0xc3e678, horn: 0xd9b477 },
  ocean:    { scale: 0x3c9c9c, shade: 0x28546d, rim: 0x90e5d4, membrane: 0x61c6bd, core: 0x83fff0, horn: 0xf5a88f },
  cloud:    { scale: 0xc6d6ea, shade: 0x7587ab, rim: 0xf4f7ff, membrane: 0xdce8fe, core: 0xc5ebff, horn: 0xa8b9da },
  hextech:  { scale: 0x265587, shade: 0x282d55, rim: 0xeac06c, membrane: 0x338cd4, core: 0x64ffff, horn: 0xb59046 },
  chemtech: { scale: 0x47703e, shade: 0x373841, rim: 0xc1cb58, membrane: 0x739649, core: 0xcaff42, horn: 0x756655 },
  elder:    { scale: 0xd8d7d3, shade: 0x8a8797, rim: 0xfff4db, membrane: 0xc6cad4, core: 0x86f9fb, horn: 0xe4b564 },
};

export function dragonBody(b: VoxelMeshBuilder, brood: Brood, p: DragonColors) {
  b.ellipsoid(0, 5, -1, 4.7, 3.7, 7.0, p.shade).ellipsoid(0, 6, -1, 4.55, 3.2, 6.55, p.scale);
  lock(b, [[0, 5, -5, 3.2], [1, 4, -9, 2.3], [3, 3, -12, 1.7], [5, 4, -15, 1.2],
    [6, 6, -17, 0.7]], p.scale, p.rim);
  // The neck rises in front of the shoulders. Separate ventral bands read even under spread wings.
  lock(b, [[0, 6, 2, 3.6], [0, 8, 4, 3.1], [0, 11, 5, 2.65], [0, 13, 6, 2.1]], p.scale, p.rim, 0.95);
  for (let i = 0; i < 4; i++) {
    b.stroke([[-2, 7 + i * 2, 5 + i * 0.6], [0, 6 + i * 2, 6 + i * 0.6],
      [2, 7 + i * 2, 5 + i * 0.6]], i % 2 ? p.rim : p.horn);
  }
  jewel(b, 0, 9, 7, 2, 3, 1, p.rim, glow(p.core));
  for (const side of [-1, 1]) {
    if (brood === 'hextech') {
      jewel(b, side * 3, 10, -2, 2, 4, 2, p.horn, glow(p.core));
      const coil: Point3[] = Array.from({ length: 37 }, (_, i) => {
        const angle = i * Math.PI / 6;
        return [side * (3 + 1.8 * Math.cos(angle)), 8 + i / 9, -2 + 1.8 * Math.sin(angle)];
      });
      b.stroke(coil, p.rim);
    }
    if (brood === 'chemtech') {
      b.ellipsoid(side * 4, 8, -3, 2, 3, 2, glow(p.core));
      for (const y of [6, 10]) b.box(side * 4 - 2, y, -5, side * 4 + 2, y, -1, p.horn);
      b.stroke([[side * 4, 11, -3], [side * 5, 11, 0], [side * 3, 9, 2]], p.shade, 1);
    }
    for (let z = -5; z <= 1; z += 3) {
      jewel(b, side * 4, 7, z, 1, 2, 2, p.horn, glow(p.core));
    }
  }
  for (let i = 0; i < 7; i++) {
    const z = -10 + i * 2, y = i < 2 ? 5 + i : 8;
    lock(b, [[0, y, z, 1.5], [0, y + 2 + i % 2, z - 1.7, 0.65]], p.shade, p.horn);
  }
  for (const s of [-1, 1]) for (const z of [-4, 2]) {
    lock(b, [[s * 3, 5, z, 2.3], [s * 4.5, 2.6, z - 0.5, 1.75],
      [s * 4, 1, z + 1, 1.3]], p.scale, p.shade);
    b.ellipsoid(s * 4, 1, z + 1.8, 2.1, 1.3, 2.05, p.shade);
    for (const dx of [-1, 1]) b.set(s * 4 + dx, 0, z + 3, p.horn);
  }
}

export function dragonHead(b: VoxelMeshBuilder, brood: Brood, p: DragonColors) {
  b.ellipsoid(0, 1, 0, 3.65, 2.7, 3.45, p.scale)
    .ellipsoid(0, 0.4, 3, 2.45, 1.55, 3.4, p.scale)
    .box(-1, 0, 4, 1, 1, 6, p.rim);
  for (const s of [-1, 1]) {
    b.stroke([[s, 2, 4], [s * 2, 2, 2], [s * 3, 3, 1]], p.shade, 1);
    b.set(s * 3, 2, 2, glow(p.core)).set(s, 1, 6, p.shade).set(s * 2, -1, 4, 0xffefd7);
    const horns: Record<Brood, readonly Point3[]> = {
      infernal: [[2, 2, -1], [4, 4, -3], [5, 4, -6], [4, 6, -7]],
      mountain: [[2, 2, -1], [5, 4, -2], [6, 4, -4], [7, 5, -4]],
      ocean: [[2, 2, -1], [3, 4, -3], [3, 6, -4], [4, 7, -4]],
      cloud: [[2, 2, -1], [4, 3, -4], [5, 5, -7], [4, 6, -9]],
      hextech: [[2, 2, -1], [4, 5, -2], [4, 7, -5], [6, 8, -6]],
      chemtech: [[2, 2, -1], [5, 3, -2], [7, 4, -5], [6, 7, -5]],
      elder: [[2, 2, -1], [4, 4, -4], [6, 5, -7], [5, 7, -9]],
    };
    const path = horns[brood];
    lock(b, path.map(([x,y,z], i) => [s * x, y, z, 2.0 - 0.42 * i]), p.horn, p.rim);
    if (brood === 'ocean' || brood === 'mountain')
      b.stroke([[s * 3, 4, -3], [s * 5, 5, -2], [s * 5, 6, -1]], p.horn, 1);
    const fins = brood === 'cloud' || brood === 'elder' ? 4 : 2;
    for (let i = 0; i < fins; i++)
      lock(b, [[s * 2, 1 - i * 0.5, -1, 1.65], [s * (4 + i), 1 - i, -3 - i, 1.05],
        [s * (4.5 + i), 2 - i, -5 - i, 0.6]], p.scale, p.rim);
  }
  if (brood === 'elder') {
    jewel(b, 0, 3, 1, 2, 3, 1, p.horn, glow(p.core));
    for (const s of [-1, 1]) b.stroke([[0, 2, 3], [s * 2, 4, 1], [s * 3, 5, -1]], p.horn);
  }
}

/** A curved, solid membrane between articulated fingers. Leading and trailing profiles
 * are authored independently for each brood, with a real notch between successive tips. */
export function dragonWing(b: VoxelMeshBuilder, brood: Brood, s: number, rear = false) {
  const p = DRAGON_COLORS[brood];
  const profiles: Record<Brood, readonly [number, number, number, number]> = {
    infernal: [13, 7, 11, 4.0], mountain: [11, 4, 12, 1.4], ocean: [14, 5, 13, 2.8],
    hextech: [15, 8, 10, 2], chemtech: [14, 4, 14, 5.4],
    cloud: [16, 6, 10, 5.1], elder: [19, 8, 14, 4.2],
  };
  const [span, rise, depth, notch] = profiles[brood];
  const w = rear ? Math.round(span * 0.76) : span;
  const height = (x: number, z: number) => Math.round(rise * Math.sin((x / w) * 2.35) + z * 0.24);
  const leading = (x: number) => Math.round(4 * Math.sin(x / w * Math.PI) - (x / w) ** 2 * 3);
  for (let x = 0; x <= w; x++) {
    const t = x / w, front = leading(x);
    const length = Math.sin(Math.PI * (0.16 + t * 0.84)) * depth;
    const back = Math.round(front - length + Math.abs(Math.sin(t * Math.PI * 3)) * notch);
    for (let z = back; z <= front; z++) {
      const y = height(x, z);
      const paint = z === front ? p.horn : z === back ? p.rim : p.membrane;
      b.box(s * x, y - (z === front ? 1 : 0), z, s * x, y, z, paint);
    }
  }
  for (const t of [0.32, 0.64, 0.94]) {
    const x = Math.round(w * t), z = leading(x) - Math.round(depth * Math.sin(Math.PI * (0.16 + t * 0.84)));
    b.stroke([[s * 2, 2, 1], [s * Math.round(x * 0.55), height(x * 0.55, 0) + 1, 0],
      [s * x, height(x, z) + 1, z]], brood === 'infernal' ? glow(p.rim) : p.rim);
    if (brood === 'cloud' || brood === 'elder')
      lock(b, [[s * x, height(x,z), z + 2, 1.4], [s * (x + 2), height(x,z), z - 2, 0.7]], p.scale, p.rim);
    if (brood === 'hextech') jewel(b, s * x, height(x, z) + 2, z, 1, 3, 1, p.horn, glow(p.core));
    if (brood === 'chemtech')
      lock(b, [[s * x, height(x,z), z, 1.4], [s * (x + 2), height(x,z) + 2, z - 3, .85],
        [s * (x + 1), height(x,z) + 3, z - 5, .5]], p.horn, p.rim);
    if (brood === 'mountain') jewel(b, s * x, height(x, 0) + 1, 0, 2, 2, 1, p.shade, p.horn);
  }
}
