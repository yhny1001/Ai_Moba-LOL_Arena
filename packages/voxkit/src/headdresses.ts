import type { FamilyId } from '@arena/protocol';
import { glow } from './builder.js';
import type { Point3, VoxelMeshBuilder } from './builder.js';
import { gold, ivory, skin } from './costumes.js';
import type { Costume } from './costumes.js';
import { hoop, jewel, lock } from './sculpt.js';

function laceBand(b: VoxelMeshBuilder, dark: number) {
  const ridge: Point3[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = Math.PI * i / 12;
    const x = 7.65 * Math.cos(t), y = 7.5 + 6.3 * Math.sin(t), z = -0.6 + 0.8 * Math.sin(t);
    ridge.push([x, y, z + 1.5]);
    b.ellipsoid(x, y, z, 1.6, 1.9, 1.6, i % 2 ? 0xf3dfd9 : ivory);
  }
  b.stroke(ridge, dark);
}

function elfEars(b: VoxelMeshBuilder) {
  for (const s of [-1, 1]) {
    lock(b, [[s * 6, 4, 1, 1.8], [s * 8, 5, 1, 1.5], [s * 10, 6, 0, 0.7]], skin, 0xf8b9aa);
  }
}

function pointedEars(b: VoxelMeshBuilder, fur: number, inside: number, wide: boolean) {
  for (const s of [-1, 1]) for (let y = 0; y < 7; y++) {
    const center = s * (5 + y * (wide ? 0.78 : 0.35)), w = (6 - y) * 0.47 + 0.44;
    b.ellipsoid(center, 10 + y * (wide ? 0.73 : 1), 0, w + 0.55, 1.1, w * 0.78 + 0.6, fur);
    if (y > 0 && y < 6) b.box(Math.round(center - w * 0.56), Math.round(10 + y * (wide ? 0.73 : 1)),
      Math.round(w * 0.76), Math.round(center + w * 0.56), Math.round(10 + y * (wide ? 0.73 : 1)), Math.round(w * 0.76), inside);
  }
}

export function headwear(b: VoxelMeshBuilder, id: FamilyId, { hair: [shade, mid, hi] }: Costume) {
  switch (id) {
    case 'claude':
      b.stroke([[6, 9, 4], [9, 6, 4], [8, 2, 4], [9, 0, 3]], 0x453635, 1);
      b.stroke([[7, 9, 4], [8, 6, 5], [7, 1, 5], [8, -2, 5]], ivory);
      b.stroke([[7, 10, 4], [9, 9, 5], [8, 8, 4]], 0x503832, 1);
      break;
    case 'dpsk':
      laceBand(b, 0x525887);

      for (const s of [-1, 1]) {
        lock(b, [[s * 6, 7, 0, 2.1], [s * 8, 5, 0, 2.25], [s * 11, 4, 1, 1.3], [s * 12, 4, 1, 0.6]], shade, mid);
        b.stroke([[s * 7, 5, 1], [s * 9, 3, 1], [s * 11, 3, 1]], ivory);
      }
      b.stroke([[5, 9, 5], [7, 8, 4], [9, 9, 3]], 0x51cbef, 1).set(7, 8, 5, 0x2477a3);
      break;
    case 'gemini':
      pointedEars(b, 0x6961aa, 0xffcddd, false);
      jewel(b, 7, 9, 5, 2, 3, 1, gold, 0xffdb86);
      jewel(b, 7, 9, 6, 1, 2, 1, 0x8556b9, 0xc999ee);
      b.set(7, 5, 5, gold).set(7, 4, 5, 0xd3a3e6);
      b.stroke([[-2, 13, 1], [-4, 14, 0], [-4, 15, 0], [-2, 15, 0]], hi);
      break;
    case 'glm':
      pointedEars(b, shade, ivory, true);
      laceBand(b, 0x393344);
      b.stroke([[6, 9, 3], [8, 10, 2], [9, 9, 2], [7, 8, 3], [9, 2, 2]], 0x25283d, 1);
      b.stroke([[6, 9, 4], [9, 9, 3], [8, 8, 3], [10, 1, 2]], ivory);
      b.sphere(8, 7, 4, 1.45, 0xc4c1cb).sphere(9, 6, 3, 1.3, 0xe3dfe2).set(8, 6, 5, 0x655b6e);
      break;
    case 'gpt':
      elfEars(b);
      for (const s of [-1, 1]) {
        lock(b, [[s * 6, 9, -1, 2.3], [s * 7, 12, -1, 1.95], [s * 7, 15, -1, 1.35],
          [s * 6, 17, 0, 0.8], [s * 5, 17, 1, 0.6]], 0xe6ccbc, 0xffefdf);
        b.stroke([[s * 6, 12, 1], [s * 7, 12, 0], [s * 8, 13, -1]], 0xbba3a2);
      }

      b.stroke([[8, 7, 3], [8, 3, 3], [8, 1, 4]], 0xc8c2d8).set(8, 0, 4, 0x9f81b1);
      b.stroke([[0, 13, 1], [-1, 15, 1], [0, 16, 0], [2, 16, 0]], hi);
      break;
    case 'grok':
      elfEars(b);
      b.cylinder(0, 13, 14, 0, 3.1, 0x3b2b32);
      hoop(b, [0, 14, 0], 3.1, 2.7, 'xz', gold);
      for (let i = 0; i < 5; i++) {
        const t = (i * 2 * Math.PI) / 5 + Math.PI / 2, x = Math.round(3 * Math.cos(t)), z = Math.round(2.6 * Math.sin(t));
        b.stroke([[x, 14, z], [x * 1.23, 16, z * 1.2], [x, 17, z]], gold);
      }
      jewel(b, 0, 15, 3, 1, 2, 1, 0x983949, glow(0xff6374));
      for (const s of [-1, 1]) {
        b.stroke([[s * 6, 9, 0], [s * 9, 12, -1], [s * 11, 12, 0], [s * 9, 10, 1]], 0x352937, 1);
        b.stroke([[s * 7, 9, 0], [s * 9, 7, 1], [s * 10, 5, 0]], 0x44313c, 1);
        b.set(s * 8, 10, 2, gold).set(s * 8, 9, 3, 0xc24858);
      }
      break;
    case 'kimi':
      laceBand(b, 0x79738b);
      b.stroke([[6, 9, 3], [9, 10, 3], [10, 9, 2], [8, 8, 2], [9, 5, 2]], 0x333656, 1);

      for (const x of [8, 10]) {
        const end = x === 8 ? 1 : 3;
        b.stroke([[x, 7, 4], [x, end, 4]], 0xc2bcc6);
        b.set(x, end, 5, ivory).set(x, end - 1, 4, gold);
      }
      break;
    case 'muse':
      for (const s of [-1, 1]) {
        lock(b, [[s * 4.5, 11, -0.7, 2.3], [s * 5, 14.5, -1, 2.1],
          [s * 5.6, 16.5, -0.5, 1.4], [s * 5.7, 18, 0, 0.65]], 0xe5cbb7, ivory);
        b.stroke([[s * 5, 13, 1], [s * 5, 15, 1], [s * 6, 16, 1]], 0xf4bbad);
        b.sphere(s * 4, 12, 1, 1.5, ivory);
      }
      jewel(b, 6, 8, 6, 1, 2, 1, 0x317fb8, 0x8ee2ff);
      break;
    case 'qwen':
      // Small pillbox perched diagonally, with pleated brim, piping and a hanging silk tassel.
      for (let x = -5; x <= 5; x++) for (let z = -4; z <= 4; z++) {
        const r = Math.hypot(x / 4.7, z / 3.6);
        if (r > 1.05) continue;
        const y = 12 + Math.round(x * 0.53);
        b.set(-4 + x, y, z + 1, (x + z) % 3 === 0 ? 0xe0c6c4 : ivory);
        if (r < 0.83) b.box(-4 + x, y + 1, z + 1, -4 + x, y + 3, z + 1, r > 0.64 ? 0x342e5b : 0x554a87);
      }
      jewel(b, -8, 11, 4, 2, 2, 1, gold, 0xf6d7a0);
      b.set(-8, 11, 6, 0x8563b0).stroke([[-8, 10, 4], [-9, 7, 4], [-9, 5, 4]], gold);
      b.box(-10, 2, 4, -9, 4, 4, ivory);
      for (const s of [-1, 1]) b.stroke([[s * 7, 4, 2], [s * 8, 1, 2]], gold).set(s * 8, 0, 2, 0x986aca);
      for (let i = 0; i <= 7; i++) {
        const t = i * Math.PI / 9;
        b.ellipsoid(7 * Math.sin(t), 6 + 7 * Math.cos(t), -1.5, 1.65, 1.45, 1.75, i % 2 ? mid : hi);
      }
      break;
    case 'seed':
      hoop(b, [7, 11, -1], 2.5, 3.1, 'yz', 0x3878a4, 0, Math.PI * 2, 1);
      hoop(b, [8, 11, -1], 2.5, 3.1, 'yz', glow(0x62e5f3), 0, Math.PI * 2, 1);
      hoop(b, [8, 11, -1], 2.5, 3.1, 'yz', 0xeeffff, 0.2, 1.9, 1);
      break;
  }
}

/** Tail joints sit at either temple; the single side ponytail belongs to the wearer's left. */
export function sideHair(b: VoxelMeshBuilder, id: FamilyId, s: number, { hair: [shade, mid, hi, tip] }: Costume) {
  if (id === 'gemini') {
    b.ellipsoid(s * 2.5, 0, -1, 3.4, 3.2, 3.1, mid);
    for (const z of [-2, 0, 2]) {
      hoop(b, [s * 2.5, 0, z], 2.55, 2.5, 'xy', z === 0 ? hi : shade, 0.6 + z, 4.9 + z);
    }
    lock(b, [[s * 3, -1, 0, 1.6], [s * 5, -4, 0, 1.3], [s * 4, -6, 1, 0.65]], mid, tip);
  } else if (id === 'grok' || (id === 'seed' && s === 1)) {
    const long = id === 'grok';
    lock(b, [[0, 0, -1, 2], [s * 3, -1, -2, 3.25], [s * 4, -5, -3, 3.0], [s * 3, -9, -3, 2.55],
      [s * 5, -12, -1, 2.1], [s * 4, -15, 1, 0.8]], mid, hi, 0.88);
    lock(b, [[s * 4, -7, -3, 2], [s * 5.5, -10, -2, 2.25], [s * 5, -13, 1, 1.7],
      [s * 3, -14, 2, 0.7]], long ? mid : tip, long ? hi : 0xb9f5ff);
    if (!long) lock(b, [[s * 3, -9, -3, 1.75], [s * 3, -12, -2, 1.9], [s * 4, -15, 1, 0.9]], tip, 0xb2efff);
  } else if (id === 'qwen' && s === 1) {
    for (let i = 0; i < 7; i++) {
      const x = 1 + (i % 2 ? 1.05 : -0.15);
      b.ellipsoid(x, -i * 2, i * 0.65, 2.25 - i * 0.11, 2.05, 1.75, i % 2 ? mid : shade);
      b.stroke([[x - 1, 1 - i * 2, i * 0.65 + 1], [x + 1, -i * 2 - 1, i * 0.65 + 1]], hi);
    }
    b.set(1, -14, 4, gold).set(1, -15, 4, tip);
  } else {
    const length = id === 'seed' ? 5 : id === 'muse' ? 11 : 9;
    lock(b, [[0, 0, -1, 1.7], [s, -3, -1, 1.95], [s * 1.5, -length + 3, 1, 1.7],
      [0, -length, 2, 0.75]], mid, tip);
  }
}
