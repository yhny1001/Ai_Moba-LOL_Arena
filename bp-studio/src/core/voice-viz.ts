import type { Side } from './catalog';
import type { VoiceCue } from './voice-timeline';

// One opaque raster for ImageData and the offscreen RGB24 compositor.
export const VIZ_WIDTH = 608, VIZ_HEIGHT = 66;
const W = VIZ_WIDTH, H = VIZ_HEIGHT, TAU = Math.PI * 2;
type Pixels = Uint8ClampedArray<ArrayBuffer>;

export function envelopeFrame(cue: VoiceCue, tMs: number) {
  return Math.floor((tMs - cue.startMs) * 60 / 1000 + 1e-8);
}

function grid(side: Side) {
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = 4 * (y * W + x);
      const line = y % 16 === 0 || x % 38 === 0;
      if (side === 'blue') {
        out[i] = line ? 16 : 4;
        out[i+1] = line ? 41 : 15;
        out[i+2] = line ? 73 : 35;
      } else {
        const tick = x % 19 === 0 && Math.abs(y - H/2) <= (x % 76 ? 3 : 6);
        out[i] = tick ? 117 : line ? 58 : 26;
        out[i+1] = tick ? 68 : line ? 25 : 7;
        out[i+2] = tick ? 57 : line ? 34 : 15;
      }
      out[i+3] = 255;
    }
  }
  return out;
}
const backgrounds = { blue: grid('blue'), red: grid('red') };

function bars(out: Pixels, env: number[], t: number) {
  for (let band = 0; band < 32; band++) {
    const phase = band * 1.27 + t * (1.73 + band * .021);
    const power = .48 * env[3]! + .32 * env[band % 7]! + .2 * env[(band * 3 + 2) % 7]!;
    const ripple = .71 + .2 * Math.sin(phase) + .19 * Math.cos(phase * .53 - t * 2);
    const height = Math.max(2, Math.min(H - 2, Math.round(H * Math.sqrt(power) * ripple)));
    for (let row = 0; row < height; row++) {
      const cap = height >= 38 && row >= height - 2;
      const base = 4 * ((H - row - 1) * W + band * 19);
      const r = cap ? 255 : 57 + 63 * row / height;
      const g = cap ? 218 : 126 + 80 * row / height;
      for (let i = base + (row < 2 ? 0 : 2)*4; i < base + (row < 2 ? 19 : 17)*4; i += 4) {
        out[i] = r; out[i+1] = g; out[i+2] = cap ? 128 : 255;
      }
    }
  }
}

function scope(out: Pixels, env: number[], t: number) {
  const level = Math.sqrt(.52 * env[3]! + .08 * env.reduce((sum, v) => sum + v, 0)) / Math.sqrt(1.08);
  // Approximate perpendicular coverage for a constant-width, antialiased trace on steep slopes.
  function trace(gold: boolean, width: number) {
    const color = gold ? [255, 218, 128] : [214, 79, 98];
    let prev = H / 2;
    for (let x = 0; x < W; x++) {
      const u = x / (W - 1), p = u * TAU;
      const k = u * 6, j = Math.min(5, Math.floor(k));
      const amp = (.5 * level + .5 * Math.sqrt(env[j]! + (env[j+1]! - env[j]!) * (k-j))) *
        (.22 + .78 * Math.sin(Math.PI * u));
      const wave = gold
        ? 10 * Math.sin(6*p - 1.2*t) + 6 * Math.sin(13*p + 2*t) + 3 * Math.cos(23*p - 3*t)
        : 16 * Math.sin(4*p + t) + 10 * Math.cos(9*p - 1.6*t) + 5 * Math.sin(19*p + 2.7*t);
      const y = H / 2 + amp * wave;
      const half = width * .5 * Math.sqrt(1 + (x ? (y-prev)**2 : 0));
      const extent = half + (level ? 3 : .5);
      prev = y;
      for (let row = Math.max(0, Math.floor(y-extent)); row < Math.min(H, y+extent); row++) {
        const edge = Math.abs(row + .5 - y) - half;
        const alpha = Math.min(1, Math.max(.5 - edge, level ? .2 - .067 * edge : 0, 0));
        const i = (row*W + x)*4;
        for (let ch = 0; ch < 3; ch++)
          out[i+ch] = out[i+ch]! * (1-alpha) + color[ch]! * alpha;
      }
    }
  }
  if (level) trace(true, 1.55);
  trace(false, level ? 2.35 : 1.5);
}

export function voiceVizPixels(side: Side, cue: VoiceCue | undefined, tMs: number): Pixels {
  const f = cue ? envelopeFrame(cue, tMs) : -1;
  const live = cue?.side === side && tMs >= cue.startMs && tMs < cue.endMs;
  const env = Array.from({ length: 7 }, (_, j) => live ? cue.env60[f + j - 3] ?? 0 : 0);
  const out = backgrounds[side].slice();
  const phase = TAU * tMs / 1000;
  if (side === 'blue') bars(out, env, phase);
  else scope(out, env, phase);
  return out;
}
