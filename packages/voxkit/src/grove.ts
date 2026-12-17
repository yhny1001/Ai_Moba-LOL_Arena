import { VoxelMeshBuilder } from './builder.js';

/** A single coloured mesh per species, with a ground-level pivot for instancing. */
export function createGroveGeometry(species: 'cedar' | 'oak' | 'cherry' | 'shrub' | 'ruin') {
  const b = new VoxelMeshBuilder({ voxelSize: 0.075 });
  if (species === 'ruin') {
    b.box(-4, 0, -3, 3, 1, 3, 0x57636a)
      .box(-3, 2, -3, 3, 3, 2, 0x869598)
      .box(-3, 4, -2, 1, 4, 2, 0x617f64)
      .box(-2, 5, -2, 1, 5, 1, 0xa6b775)
      .box(2, 2, 1, 4, 2, 3, 0xabb5a1)
      .set(-2, 3, 3, 0xbeb38e);
  } else if (species === 'cedar') {
    b.box(-1, 0, -1, 1, 7, 1, 0x705141);
    for (let tier = 0; tier < 4; tier++) {
      const y = 4 + tier * 3,
        width = 5 - tier;
      b.disc(0, y, 0, width, 0x255b57)
        .cylinder(0, y + 1, y + 2, 0, width - 0.6, 0x488365)
        .disc(0, y + 3, 0, width - 1.5, 0x83ac75);
    }
    b.box(0, 15, 0, 0, 17, 0, 0xaac68a);
  } else {
    const pink = species === 'cherry',
      low = species === 'shrub';
    const dark = pink ? 0xa56779 : 0x38674e,
      leaf = pink ? 0xe69aaa : 0x6a9c58;
    const sun = pink ? 0xffc7c4 : 0x9cbb69,
      tip = pink ? 0xffe3ce : 0xbccd83;
    const y = low ? 1 : 7;
    b.box(-1, 0, -1, 1, y, 1, 0x765740);
    for (const [x, h, z] of [
      [-3, 0, 0],
      [2, 1, 2],
      [1, 2, -2],
      [-1, 4, 0],
    ] as const) {
      b.stroke(
        [
          [0, 1, 0],
          [x, y + h, z],
        ],
        0x705343,
        1,
      );
      b.disc(x, y + h, z, 3.3, dark)
        .cylinder(x, y + h + 1, y + h + 2, z, 3.4, leaf)
        .disc(x, y + h + 3, z, 2.65, sun);
      b.box(x - 2, y + h + 3, z, x - 1, y + h + 4, z + 1, tip).set(x + 2, y + h + 2, z + 2, sun);
      if (pink) b.set(x + 3, y + h + 1, z, 0xe4a0b1).set(x + 1, y + h + 3, z - 2, 0xffe2d3);
      else b.set(x - 2, y + h + 2, z + 2, 0x95b766);
    }
  }
  const geometry = b.buildGeometry({ polished: [] });
  geometry.name = 'grove-' + species;
  return geometry;
}
