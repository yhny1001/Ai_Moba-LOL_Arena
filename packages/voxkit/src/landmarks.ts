import { VoxelMeshBuilder } from './builder.js';

/** Ground-pivoted masonry and a separate, mast-pivoted swallowtail for instancing. */
export function createGatePillarGeometry() {
  const b = new VoxelMeshBuilder({ voxelSize: 0.038 });
  b.box(-3, -3, -3, 3, 1, 3, 0x626e77)
    .box(-3, 2, -3, 3, 2, 3, 0xc4bfaa)
    .box(-2, 3, -2, 2, 10, 2, 0x929a9d)
    .box(-2, 7, -2, 2, 7, 2, 0x73808a)
    .box(-3, 11, -3, 3, 12, 3, 0xd2c9af)
    .box(-2, 13, -2, 2, 13, 2, 0x75848a)
    .box(0, 14, 0, 0, 25, 0, 0x836548)
    .set(0, 26, 0, 0xffda89);
  for (const z of [-2, 2]) b.box(-1, 4, z, -1, 9, z, 0xbec4bb);
  return b.buildGeometry({ polished: [0xffda89] });
}

export function createBannerGeometry() {
  const b = new VoxelMeshBuilder({ voxelSize: 0.036 });
  for (let x = 1; x <= 8; x++) {
    const bottom = x <= 4 ? -5 : -4 - Math.abs(x - 6);
    b.box(x, bottom, 0, x, -1, 0, 0xf2f0ed).set(x, 0, 0, 0xc7a46d);
    b.set(x, bottom, 0, 0xdbbe89);
  }
  b.set(3, -2, 0, 0xffffff).set(4, -3, 0, 0xffffff);
  return b.buildGeometry({ polished: [0xc7a46d, 0xdbbe89] });
}

export function createLanternGeometry() {
  const b = new VoxelMeshBuilder({ voxelSize: 0.029 });
  b.box(-2, -1, -2, 2, 1, 2, 0x787f78)
    .box(-1, 2, -1, 1, 7, 1, 0x685647)
    .box(-2, 8, -2, 2, 8, 2, 0xc19b63)
    .box(-2, 13, -2, 2, 13, 2, 0x526269)
    .box(-1, 14, -1, 1, 14, 1, 0x899989).set(0, 15, 0, 0xd0aa70);
  for (const x of [-2, 2]) for (const z of [-2, 2])
    b.box(x, 9, z, x, 12, z, 0x594f47);
  return b.buildGeometry({ polished: [0xc19b63, 0xd0aa70] });
}
