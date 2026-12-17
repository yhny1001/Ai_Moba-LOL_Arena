// Film frames are 60 Hz. The second coordinate is a replay tick relative to the verified play at "anchor".
export const shots = {
  burst: {
    series: 'worlds-s16-s1-gen19-showcase-bo1-local-07',
    anchor: 39110,
    from: 166,
    ramp: [
      [0, -63],
      [158, -9],
      [187, -3],
      [197, 0],
      [214, 2],
      [236, 6],
      [257, 11],
      [431, 58],
      [494, 78],
    ],
  },
  turn: {
    series: 'worlds-s16-s1-gen19-showcase-bo1-local-07',
    anchor: 25306,
    from: 3390,
    ramp: [
      [0, -26],
      [87, 0],
      [120, 8],
      [315, 105],
      [350, 113],
      [525, 219],
      [611, 251],
      [640, 258],
      [701, 283],
      [740, 293],
      [840, 326],
    ],
  },
  steal: {
    series: 'worlds-s16-s1-gen18-showcase-bo1-r2cf-engine',
    anchor: 42354,
    from: 5394,
    ramp: [
      [0, -128],
      [206, -62],
      [336, -17],
      [376, -6],
      [402, 0],
      [428, 3],
      [469, 12],
      [653, 70],
      [711, 87],
      [810, 118],
    ],
  },
  raid: {
    series: 'worlds-s16-s1-gen19-showcase-bo1-local-03',
    anchor: 40384,
    from: 6204,
    ramp: [
      [0, -68],
      [173, -11],
      [211, 0],
      [248, 5],
      [328, 29],
      [357, 33],
      [407, 45],
      [435, 49],
      [606, 103],
    ],
  },
  siege: {
    series: 'worlds-s16-s1-gen19-showcase-bo1-local-08',
    anchor: 28252,
    from: 6810,
    ramp: [
      [0, -24],
      [39, -10],
      [69, 0],
      [294, 85],
      [504, 159],
      [555, 170],
      [764, 303],
      [804, 313],
      [839, 322],
      [957, 367],
      [1010, 379],
      [1110, 412],
    ],
  },
};
export type Shot = (typeof shots)[keyof typeof shots];
export function tickAt(shot: Shot, frame: number) {
  const ramp = shot.ramp;
  const idx = ramp.findIndex(([f]) => f > frame);
  if (idx < 0) return shot.anchor + ramp[ramp.length - 1][1];
  if (idx === 0) return shot.anchor + ramp[0][1] + frame / 3;
  const [f, t] = ramp[idx - 1],
    [next, end] = ramp[idx];
  return shot.anchor + t + ((frame - f) * (end - t)) / (next - f);
}
