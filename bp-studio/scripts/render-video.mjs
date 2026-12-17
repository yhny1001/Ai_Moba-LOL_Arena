import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { copyFile, link, mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { audioInputs } from './render-audio.mjs';
import { privateServer, root, runtime, tmp } from './runtime.mjs';

const W = 1920;
const H = 1080;
const ROW_BYTES = W * 3;
const STAGE_FX_H = 780;
const STAGE_BEAM_H = 670;
const HUD_Y0 = 670;
const HUD_H = H - HUD_Y0; // 410 rows: trays (0..110) + track (110..120) + pick-row (120..410)
const TRACK_DY0 = 110;
const TRACK_DY1 = 120;
const HOVER_PULSE_HZ = 1.35;
const SWAP_HIGHLIGHT_MS = 850;

const spec = {
  prores4444: {
    ext: '.mov',
    video: ['-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-alpha_bits', '16'],
    audio: ['-c:a', 'pcm_s16le'],
  },
  'webm-alpha': {
    ext: '.webm',
    video: [
      '-c:v',
      'libvpx-vp9',
      '-pix_fmt',
      'yuva420p',
      '-crf',
      '18',
      '-b:v',
      '0',
      '-row-mt',
      '1',
      '-auto-alt-ref',
      '0',
    ],
    audio: ['-c:a', 'libopus'],
  },
  mp4: {
    ext: '.mp4',
    video:
      process.platform === 'darwin'
        ? ['-c:v', 'h264_videotoolbox', '-q:v', '78', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']
        : ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-crf', '16', '-movflags', '+faststart'],
    audio: ['-c:a', 'aac', '-b:a', '256k', '-ar', '48000'],
  },
};

function parseBgmArg(bgm, current) {
  if (!bgm) return current;
  return { src: bgm, volume: current?.volume ?? 0.82 };
}

const stageAliases = {
  'stage-b': '/assets/s16_blue_silk_roster_stage.png',
  'stage-a': '/assets/s16_blue_silk_crest_stage.png',
  stage: '/assets/indigo_velvet_stage.png',
};

function resolveStageFile(rawSrc, blueTeamName) {
  let src = rawSrc;
  if (blueTeamName === 'AML') {
    if (src === '/assets/s16_blue_silk_roster_stage.png') src = '/assets/s16_blue_silk_roster_stage_aml_blue.png';
    if (src === '/assets/s16_blue_silk_crest_stage.png') src = '/assets/s16_blue_silk_crest_stage_aml_blue.png';
  }
  if (src.startsWith('/')) {
    const pub = path.join(root, 'public', src);
    if (existsSync(pub)) return pub;
    if (existsSync(src)) return src;
  }
  const rel = path.resolve(root, src);
  return existsSync(rel) ? rel : null;
}

async function outputPath(arg, ext, overwrite = false) {
  const file = path.resolve(root, arg);
  if (!file.startsWith(root + path.sep) || path.extname(file).toLowerCase() !== ext)
    throw Error('输出必须位于 bp-studio 内，后缀应为 ' + ext);
  let parent = path.dirname(file);
  while (!existsSync(parent)) parent = path.dirname(parent);
  const resolved = await realpath(parent);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) throw Error('输出目录指向工作区之外');
  await mkdir(path.dirname(file), { recursive: true });
  if (!overwrite && existsSync(file)) throw Error('输出文件已存在：' + path.relative(root, file));
  return file;
}

function parsePresetSpec(rawPreset, explicitSeries, explicitGame) {
  if (explicitSeries) {
    return { seriesKey: explicitSeries, gameNumber: Number(explicitGame ?? 1) };
  }
  const p = rawPreset ?? 'bo5-01-g4';
  const m = p.match(/^(.+)-g([1-5])$/);
  if (m) return { seriesKey: m[1], gameNumber: Number(m[2]) };
  return { seriesKey: p, gameNumber: Number(explicitGame ?? 1) };
}

function pulseWave(tMs) {
  return 0.5 + 0.5 * Math.sin((tMs / 1000) * 2 * Math.PI * HOVER_PULSE_HZ);
}

// ============================================================================
// S16 Deterministic 60fps Stage Atmosphere Engine (Matches src/core/stage-fx.ts)
// ============================================================================
function splitMix32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return ((z ^ (z >>> 16)) >>> 0) / 4294967296;
  };
}

function faceSafeFactor(x, y) {
  const lx = (x - 380) / 315;
  const ly = (y - 472) / 172;
  const dLeft = lx * lx + ly * ly;
  if (dLeft < 1) {
    const smooth = dLeft * dLeft * (3 - 2 * dLeft);
    return 0.18 + 0.82 * smooth;
  }
  const rx = (x - 1540) / 315;
  const ry = (y - 472) / 172;
  const dRight = rx * rx + ry * ry;
  if (dRight < 1) {
    const smooth = dRight * dRight * (3 - 2 * dRight);
    return 0.18 + 0.82 * smooth;
  }
  return 1;
}

function createStageFxRenderer() {
  const rand = splitMix32(20261604);
  const particles = [];
  for (let i = 0; i < 94; i++) {
    const foreground = i >= 56;
    const gold = i % 3 === 0;
    const star = foreground && i % 2 === 0;
    let x0 = rand() * W;
    if (i % 5 === 0) x0 = 690 + rand() * 540;
    const radius = foreground ? 3.4 + rand() * 3.1 : 1.7 + rand() * 1.9;
    // Pre-bake 4x4 subpixel additive sprite templates for butter-smooth subpixel 60fps drift
    const half = Math.ceil(star ? radius * 3.8 : radius * 2.5) + 1;
    const side = half * 2 + 1;
    const subSprites = [];
    const cr = gold ? 255 : 185;
    const cg = gold ? 228 : 226;
    const cb = gold ? 168 : 255;
    for (let sy = 0; sy < 4; sy++) {
      for (let sx = 0; sx < 4; sx++) {
        const ox = sx * 0.25;
        const oy = sy * 0.25;
        const weights = new Uint16Array(side * side * 3);
        const rGlow = radius * 2.4;
        const flareLen = radius * 3.6;
        let ptr = 0;
        for (let py = -half; py <= half; py++) {
          for (let px = -half; px <= half; px++) {
            const dx = px - ox;
            const dy = py - oy;
            const dist = Math.hypot(dx, dy);
            let core = 0;
            let halo = 0;
            if (dist < rGlow) {
              const u = 1 - dist / rGlow;
              halo = u * u * 0.82;
              if (dist < radius * 0.9) {
                const c = 1 - dist / (radius * 0.9);
                core = c * c * 0.72;
              }
            }
            if (star) {
              if (Math.abs(dy) < 1.15 && Math.abs(dx) < flareLen) {
                const f = (1 - Math.abs(dx) / flareLen) * (1 - Math.abs(dy) / 1.15);
                core += f * 0.58;
              }
              if (Math.abs(dx) < 1.15 && Math.abs(dy) < flareLen) {
                const f = (1 - Math.abs(dy) / flareLen) * (1 - Math.abs(dx) / 1.15);
                core += f * 0.58;
              }
            }
            const rr = Math.min(255, Math.round(255 * core + cr * halo));
            const gg = Math.min(255, Math.round(252 * core + cg * halo));
            const bb = Math.min(255, Math.round(244 * core + cb * halo));
            weights[ptr++] = rr;
            weights[ptr++] = gg;
            weights[ptr++] = bb;
          }
        }
        subSprites.push(weights);
      }
    }
    particles.push({
      x0,
      y0: rand() * 690,
      vx: (foreground ? 10 : 6) + rand() * (foreground ? 16 : 11),
      vy: (foreground ? 28 : 16) + rand() * (foreground ? 26 : 18),
      swayAmp: (foreground ? 14 : 8) + rand() * (foreground ? 18 : 12),
      swayOmega: 0.45 + rand() * 0.75,
      swayPhase: rand() * Math.PI * 2,
      twinkleOmega: 1.15 + rand() * 2.1,
      twinklePhase: rand() * Math.PI * 2,
      radius,
      alphaMax: foreground ? 0.56 + rand() * 0.28 : 0.28 + rand() * 0.24,
      half,
      side,
      subSprites,
    });
  }

  // Precompute diagonal projection & face-safe LUT
  const BEAM_COS = 0.8480481;
  const BEAM_SIN = 0.5299193;
  const BEAM_OFFSET = 640;
  const BEAM_LUT_LEN = 3600;
  const xProj = new Int32Array(W);
  for (let x = 0; x < W; x++) xProj[x] = Math.round(x * BEAM_COS) + BEAM_OFFSET;
  const yProj = new Int32Array(STAGE_BEAM_H);
  for (let y = 0; y < STAGE_BEAM_H; y++) yProj[y] = Math.round(y * BEAM_SIN);

  const faceLut = new Uint16Array(W * STAGE_FX_H);
  for (let y = 0; y < STAGE_FX_H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      faceLut[row + x] = Math.round(faceSafeFactor(x, y) * 256);
    }
  }

  // Precompute radial falloff maps for left crest (490,182), right crest (1430,182), center VS (960,274)
  function buildRadialPatch(cx, cy, r) {
    const x0 = Math.max(0, cx - r);
    const x1 = Math.min(W - 1, cx + r);
    const y0 = Math.max(0, cy - r);
    const y1 = Math.min(STAGE_BEAM_H - 1, cy + r);
    const pw = x1 - x0 + 1;
    const ph = y1 - y0 + 1;
    const map = new Uint16Array(pw * ph);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d >= r) continue;
        const u = 1 - d / r;
        const w = d < r * 0.48 ? 0.45 + ((0.48 - d / r) / 0.48) * 0.55 : (u / 0.52) * 0.45;
        map[(y - y0) * pw + (x - x0)] = Math.round(w * (faceLut[y * W + x] / 256) * 256);
      }
    }
    return { x0, x1, y0, y1, pw, ph, map };
  }
  const leftPatch = buildRadialPatch(490, 182, 265);
  const rightPatch = buildRadialPatch(1430, 182, 265);
  const centerPatch = buildRadialPatch(960, 274, 230);

  const beamR = new Uint16Array(BEAM_LUT_LEN);
  const beamG = new Uint16Array(BEAM_LUT_LEN);
  const beamB = new Uint16Array(BEAM_LUT_LEN);
  const beamActive = new Uint8Array(BEAM_LUT_LEN);

  function addPatch(frameBuf, patch, rgb, alpha) {
    if (alpha <= 0.002) return;
    const aScale = Math.round(alpha * 256);
    if (aScale <= 0) return;
    const cr = rgb[0];
    const cg = rgb[1];
    const cb = rgb[2];
    const { x0, y0, pw, ph, map } = patch;
    for (let dy = 0; dy < ph; dy++) {
      let mIdx = dy * pw;
      let fOff = (y0 + dy) * ROW_BYTES + x0 * 3;
      for (let dx = 0; dx < pw; dx++, mIdx++, fOff += 3) {
        const mw = map[mIdx];
        if (!mw) continue;
        const k = (mw * aScale) >> 8;
        if (!k) continue;
        const r = frameBuf[fOff] + ((cr * k) >> 8);
        const g = frameBuf[fOff + 1] + ((cg * k) >> 8);
        const b = frameBuf[fOff + 2] + ((cb * k) >> 8);
        frameBuf[fOff] = r > 255 ? 255 : r;
        frameBuf[fOff + 1] = g > 255 ? 255 : g;
        frameBuf[fOff + 2] = b > 255 ? 255 : b;
      }
    }
  }

  return function renderStageAtmosphere(frameBuf, tMs, auraMode) {
    const sec = tMs / 1000;
    const BEAM_SPAN = 2600;
    const u1 = (((sec * 165 + 220) % BEAM_SPAN) + BEAM_SPAN) % BEAM_SPAN - 280;
    const u2 = (((sec * 118 + 1120) % BEAM_SPAN) + BEAM_SPAN) % BEAM_SPAN - 280;
    const u3 = (((-sec * 92 + 1860) % BEAM_SPAN) + BEAM_SPAN) % BEAM_SPAN - 280;
    const pulse1 = 0.82 + 0.18 * Math.sin(sec * 1.7);
    const pulse2 = 0.82 + 0.18 * Math.cos(sec * 1.3 + 1.1);
    const beams = [
      { c: u1 + BEAM_OFFSET, hw: 235, r: 145, g: 205, b: 255, a: 0.125 * pulse1 },
      { c: u2 + BEAM_OFFSET, hw: 290, r: 92, g: 162, b: 255, a: 0.105 * pulse2 },
      { c: u3 + BEAM_OFFSET, hw: 195, r: 236, g: 214, b: 178, a: 0.082 * pulse1 },
    ];

    beamR.fill(0);
    beamG.fill(0);
    beamB.fill(0);
    beamActive.fill(0);
    for (let k = 0; k < 3; k++) {
      const bm = beams[k];
      const lo = Math.max(0, Math.floor(bm.c - bm.hw));
      const hi = Math.min(BEAM_LUT_LEN - 1, Math.ceil(bm.c + bm.hw));
      for (let u = lo; u <= hi; u++) {
        const w = 1 - Math.abs(u - bm.c) / bm.hw;
        if (w <= 0) continue;
        const s = w * bm.a * 256;
        beamR[u] += Math.round(bm.r * (s / 256));
        beamG[u] += Math.round(bm.g * (s / 256));
        beamB[u] += Math.round(bm.b * (s / 256));
        beamActive[u] = 1;
      }
    }

    // Apply volumetric silk beams across y = 0..670
    for (let y = 0; y < STAGE_BEAM_H; y++) {
      const yp = yProj[y];
      const fRow = y * W;
      let off = y * ROW_BYTES;
      for (let x = 0; x < W; x++, off += 3) {
        const u = xProj[x] + yp;
        if (!beamActive[u]) continue;
        const fm = faceLut[fRow + x];
        const dr = (beamR[u] * fm) >> 8;
        const dg = (beamG[u] * fm) >> 8;
        const db = (beamB[u] * fm) >> 8;
        const r = frameBuf[off] + dr;
        const g = frameBuf[off + 1] + dg;
        const b = frameBuf[off + 2] + db;
        frameBuf[off] = r > 255 ? 255 : r;
        frameBuf[off + 1] = g > 255 ? 255 : g;
        frameBuf[off + 2] = b > 255 ? 255 : b;
      }
    }

    // Apply team crest & VS breathing energy auras
    const breath = 0.5 + 0.5 * Math.sin(sec * 2 * Math.PI * 0.85);
    const counterBreath = 0.5 + 0.5 * Math.sin(sec * 2 * Math.PI * 0.85 + 1.9);
    if (auraMode === 'blue') {
      addPatch(frameBuf, leftPatch, [48, 162, 255], 0.16 + 0.18 * breath);
      addPatch(frameBuf, rightPatch, [215, 72, 62], 0.04 + 0.03 * counterBreath);
      addPatch(frameBuf, centerPatch, [195, 226, 255], 0.08 + 0.06 * breath);
    } else if (auraMode === 'red') {
      addPatch(frameBuf, leftPatch, [48, 162, 255], 0.04 + 0.03 * counterBreath);
      addPatch(frameBuf, rightPatch, [255, 78, 64], 0.16 + 0.18 * breath);
      addPatch(frameBuf, centerPatch, [195, 226, 255], 0.08 + 0.06 * breath);
    } else {
      addPatch(frameBuf, leftPatch, [232, 198, 138], 0.14 + 0.13 * breath);
      addPatch(frameBuf, rightPatch, [232, 198, 138], 0.14 + 0.13 * counterBreath);
      addPatch(frameBuf, centerPatch, [225, 232, 255], 0.12 + 0.09 * breath);
    }

    // Splat 94 subpixel-interpolated floating particles & star glints
    const spanY = 690;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const yf = (((p.y0 - p.vy * sec) % spanY) + spanY) % spanY;
      const xf = (((p.x0 + p.vx * sec + p.swayAmp * Math.sin(p.swayOmega * sec + p.swayPhase)) % W) + W) % W;
      const edgeFadeY = yf < 48 ? yf / 48 : yf > spanY - 65 ? Math.max(0, (spanY - yf) / 65) : 1;
      if (edgeFadeY <= 0.01) continue;
      const ix = Math.floor(xf);
      const iy = Math.floor(yf);
      const twinkle = 0.28 + 0.72 * (0.5 + 0.5 * Math.sin(p.twinkleOmega * sec + p.twinklePhase));
      const fm = iy < STAGE_FX_H ? faceLut[iy * W + ix] / 256 : 1;
      const alpha = p.alphaMax * edgeFadeY * twinkle * fm;
      if (alpha <= 0.012) continue;
      const a256 = Math.min(280, Math.round(alpha * 256));
      const sx = Math.min(3, Math.floor((xf - ix) * 4));
      const sy = Math.min(3, Math.floor((yf - iy) * 4));
      const sprite = p.subSprites[sy * 4 + sx];
      const { half, side } = p;
      const pyLo = Math.max(-half, -iy);
      const pyHi = Math.min(half, STAGE_FX_H - 1 - iy);
      const pxLo = Math.max(-half, -ix);
      const pxHi = Math.min(half, W - 1 - ix);
      for (let py = pyLo; py <= pyHi; py++) {
        let sPtr = ((py + half) * side + (pxLo + half)) * 3;
        let dOff = (iy + py) * ROW_BYTES + (ix + pxLo) * 3;
        for (let px = pxLo; px <= pxHi; px++, sPtr += 3, dOff += 3) {
          const sr = sprite[sPtr];
          const sg = sprite[sPtr + 1];
          const sb = sprite[sPtr + 2];
          if ((sr | sg | sb) === 0) continue;
          const r = frameBuf[dOff] + ((sr * a256) >> 8);
          const g = frameBuf[dOff + 1] + ((sg * a256) >> 8);
          const b = frameBuf[dOff + 2] + ((sb * a256) >> 8);
          frameBuf[dOff] = r > 255 ? 255 : r;
          frameBuf[dOff + 1] = g > 255 ? 255 : g;
          frameBuf[dOff + 2] = b > 255 ? 255 : b;
        }
      }
    }
  };
}

function computeDiffBox(loRgba, hiRgba) {
  let minX = W,
    maxX = -1,
    minY = HUD_H,
    maxY = -1;
  for (let y = 0; y < HUD_H; y++) {
    const rowOff = y * W * 4;
    for (let x = 0; x < W; x++) {
      const o = rowOff + x * 4;
      if (
        loRgba[o] !== hiRgba[o] ||
        loRgba[o + 1] !== hiRgba[o + 1] ||
        loRgba[o + 2] !== hiRgba[o + 2] ||
        loRgba[o + 3] !== hiRgba[o + 3]
      ) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX >= minX ? { minX, maxX, minY, maxY } : null;
}

function compositeHudRgba(frameBuf, loRgba, hiRgba, diffBox, w256) {
  // 1. Trays band: dy = 0 .. TRACK_DY0 - 1 (may have transparent center exposing animated stage)
  for (let dy = 0; dy < TRACK_DY0; dy++) {
    const useDiff = diffBox && dy >= diffBox.minY && dy <= diffBox.maxY;
    const dLoX = useDiff ? diffBox.minX : W;
    const dHiX = useDiff ? diffBox.maxX : -1;
    let sOff = dy * W * 4;
    let dOff = (HUD_Y0 + dy) * ROW_BYTES;
    for (let x = 0; x < W; x++, sOff += 4, dOff += 3) {
      let a = loRgba[sOff + 3];
      let r, g, b;
      if (x >= dLoX && x <= dHiX) {
        a = a + (((hiRgba[sOff + 3] - a) * w256) >> 8);
        if (a === 0) continue;
        r = loRgba[sOff] + (((hiRgba[sOff] - loRgba[sOff]) * w256) >> 8);
        g = loRgba[sOff + 1] + (((hiRgba[sOff + 1] - loRgba[sOff + 1]) * w256) >> 8);
        b = loRgba[sOff + 2] + (((hiRgba[sOff + 2] - loRgba[sOff + 2]) * w256) >> 8);
      } else {
        if (a === 0) continue;
        r = loRgba[sOff];
        g = loRgba[sOff + 1];
        b = loRgba[sOff + 2];
      }
      if (a === 255) {
        frameBuf[dOff] = r;
        frameBuf[dOff + 1] = g;
        frameBuf[dOff + 2] = b;
      } else {
        const inv = 255 - a;
        frameBuf[dOff] = (r * a + frameBuf[dOff] * inv + 127) >> 8;
        frameBuf[dOff + 1] = (g * a + frameBuf[dOff + 1] * inv + 127) >> 8;
        frameBuf[dOff + 2] = (b * a + frameBuf[dOff + 2] * inv + 127) >> 8;
      }
    }
  }

  // 2. Pick-row band: dy = TRACK_DY1 .. HUD_H - 1 (fully opaque)
  for (let dy = TRACK_DY1; dy < HUD_H; dy++) {
    const useDiff = diffBox && dy >= diffBox.minY && dy <= diffBox.maxY;
    const dLoX = useDiff ? diffBox.minX : W;
    const dHiX = useDiff ? diffBox.maxX : -1;
    let sOff = dy * W * 4;
    let dOff = (HUD_Y0 + dy) * ROW_BYTES;
    for (let x = 0; x < W; x++, sOff += 4, dOff += 3) {
      if (x >= dLoX && x <= dHiX) {
        frameBuf[dOff] = loRgba[sOff] + (((hiRgba[sOff] - loRgba[sOff]) * w256) >> 8);
        frameBuf[dOff + 1] = loRgba[sOff + 1] + (((hiRgba[sOff + 1] - loRgba[sOff + 1]) * w256) >> 8);
        frameBuf[dOff + 2] = loRgba[sOff + 2] + (((hiRgba[sOff + 2] - loRgba[sOff + 2]) * w256) >> 8);
      } else {
        frameBuf[dOff] = loRgba[sOff];
        frameBuf[dOff + 1] = loRgba[sOff + 1];
        frameBuf[dOff + 2] = loRgba[sOff + 2];
      }
    }
  }
}

const trackColors = {
  gold: Buffer.from([226, 193, 142]),
  blue: Buffer.from([0, 112, 255]),
  red: Buffer.from([217, 43, 30]),
  rail: Buffer.from([18, 21, 30]),
};

export function drawTrackBar(frameBuf, trackRowBuf, { trackMode, trackWidth }) {
  const left = trackMode === 'gold' ? (W - trackWidth) / 2 : trackMode === 'red' ? W - trackWidth : 0;
  trackRowBuf.fill(trackColors.rail);
  trackRowBuf.fill(trackColors[trackMode], left * 3, (left + trackWidth) * 3);
  for (let dy = TRACK_DY0; dy < TRACK_DY1; dy++) {
    trackRowBuf.copy(frameBuf, (HUD_Y0 + dy) * ROW_BYTES, 0, ROW_BYTES);
  }
}

export function applyFadeToBlack(frameBuf, fadeOut) {
  if (fadeOut <= 0.001) return;
  const keep256 = Math.max(0, Math.min(256, Math.round((1 - fadeOut) * 256)));
  if (keep256 === 0) {
    frameBuf.fill(0);
    return;
  }
  const len = frameBuf.length;
  for (let i = 0; i < len; i++) {
    frameBuf[i] = (frameBuf[i] * keep256) >> 8;
  }
}

async function writeChunk(stream, buf, endedPromise) {
  if (!stream.write(buf)) {
    await Promise.race([
      once(stream, 'drain'),
      endedPromise.then(() => {
        throw Error('FFmpeg 提前退出');
      }),
    ]);
  }
}

async function main() {
  const stringOpts = [
    'preset',
    'series',
    'game',
    'out',
    'copy-to',
    'format',
    'session-file',
    'scene',
    'fps',
    'duration',
    'from',
    'to',
    'bgm',
    'stage',
    'workers',
    'desk-plan',
  ];
  const { values: a } = parseArgs({
    options: {
      ...Object.fromEntries(stringOpts.map((k) => [k, { type: 'string' }])),
      'no-voice': { type: 'boolean' },
      overwrite: { type: 'boolean' },
    },
  });

  const format = a.format ?? 'prores4444',
    codec = Object.hasOwn(spec, format) ? spec[format] : null;
  if (!codec) throw Error('未知视频格式');
  const file = await outputPath(a.out ?? 'out/bp-' + Date.now() + codec.ext, codec.ext, Boolean(a.overwrite)),
    fps = Number(a.fps ?? 60),
    from = Number(a.from ?? 0);
  if (!Number.isInteger(fps) || fps < 1 || fps > 120 || !Number.isFinite(from) || from < 0)
    throw Error('无效帧率或起始秒');
  if (a.scene && !['bp', 'recap'].includes(a.scene)) throw Error('scene 须为 bp 或 recap');
  if ((a.preset && a['session-file']) || (a.to && a.duration)) throw Error('输入来源或结束时间重复');

  const t0 = Date.now();
  const studio = await privateServer();
  let driver, dir, ff;
  try {
    driver = await runtime();
    const deskPlan = a['desk-plan'] ? JSON.parse(await readFile(path.resolve(a['desk-plan']), 'utf8')) : null;
    const overlaySuffix = deskPlan ? '/overlay?render=1&desk=1' : '/overlay?render=1';
    const openPage = async () => {
      const p = await driver.browser.newPage();
      await p.goto(studio.address + overlaySuffix);
      await p.waitForFunction(() => Boolean(window.__BP_RENDER_DRIVER__));
      return p;
    };
    const page = await openPage();

    let sessionPayload;
    if (a['session-file']) {
      sessionPayload = JSON.parse(await readFile(path.resolve(a['session-file']), 'utf8'));
    } else {
      const { seriesKey, gameNumber } = parsePresetSpec(a.preset, a.series, a.game);
      const impRes = await fetch(studio.address + '/api/import-series', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seriesPath: seriesKey, gameNumber }),
      });
      if (!impRes.ok) throw Error((await impRes.json()).error);
      sessionPayload = await impRes.json();
    }

    const s = sessionPayload.session ?? sessionPayload;
    if (a.scene) s.scene = a.scene;
    if (a['no-voice']) s.voice = false;
    const customBgm = parseBgmArg(a.bgm, s.bgm);
    if (a.stage) {
      if (a.stage === 'transparent') {
        s.stageBackdrop = { ...s.stageBackdrop, mode: 'transparent' };
      } else {
        s.stageBackdrop = {
          ...s.stageBackdrop,
          mode: 'image',
          src: stageAliases[a.stage] ?? a.stage,
          blurPx: 0,
          dimOpacity: 0,
          kenBurns: false,
          showTopHeader: false,
        };
      }
    }
    if (format === 'mp4' && s.stageBackdrop.mode === 'transparent') {
      s.stageBackdrop = {
        ...s.stageBackdrop,
        mode: 'image',
        src: '/assets/s16_blue_silk_roster_stage.png',
        blurPx: 0,
        dimOpacity: 0,
        kenBurns: false,
        showTopHeader: false,
      };
      s.showSummonerSpells = true;
    }

    let hoverEvents = [];
    let swapAudioCues = [];
    let stepCountdowns = null;
    if (deskPlan) {
      const lockShowcaseSeconds = deskPlan.lockShowcaseSeconds ?? s.lockShowcaseSeconds ?? 2.8;
      s.lockShowcaseSeconds = lockShowcaseSeconds;
      const locksMs = deskPlan.steps.map((st) => Math.round(st.lock * 1000));
      const swapDelayMs = 450 + lockShowcaseSeconds * 1000 + 450;
      const swapStartMs = locksMs[19] + swapDelayMs;
      const revealMs = Math.round(deskPlan.revealSec * 1000);
      const prepEndMs = deskPlan.totalSec ? Math.round(deskPlan.totalSec * 1000) : swapStartMs + 60_000;

      stepCountdowns = deskPlan.steps.map((st, idx) => {
        if (typeof st.countdown === 'number' && st.countdown > 0) return st.countdown;
        const prev = idx > 0 ? deskPlan.steps[idx - 1].lock : 0;
        const dur = st.lock - prev;
        const ratio = st.hovers.length >= 3 ? 0.9 : st.hovers.length === 2 ? 0.82 : 0.68;
        return Number((dur / ratio).toFixed(2));
      });
      let prevLock = 0;
      for (let i = 0; i < deskPlan.steps.length; i++) {
        const st = deskPlan.steps[i];
        for (let k = 0; k < st.hovers.length; k++) {
          const slug = st.hovers[k][1];
          if (!slug) continue;
          const startMs = Math.round((prevLock + st.hovers[k][0]) * 1000);
          const endMs = Math.round((k + 1 < st.hovers.length ? prevLock + st.hovers[k + 1][0] : st.lock) * 1000);
          hoverEvents.push({ startMs, endMs, slug });
        }
        prevLock = st.lock;
      }

      const parsedSwaps = Array.isArray(deskPlan.swaps)
        ? deskPlan.swaps.map((sw) => {
            const atMs =
              typeof sw.atSec === 'number'
                ? Math.round(sw.atSec * 1000)
                : Math.round(swapStartMs + Number(sw.offsetSec ?? 0) * 1000);
            swapAudioCues.push({ at: atMs, kind: 'swap-init', slug: null });
            swapAudioCues.push({ at: atMs + SWAP_HIGHLIGHT_MS, kind: 'swap', slug: null });
            return {
              atMs,
              side: sw.side,
              from: Number(sw.from),
              to: Number(sw.to),
            };
          })
        : undefined;

      const settleSide = (side) => {
        const picks = s.steps.filter((v) => v.side === side && v.action === 'pick').map((v) => v.champion);
        return s.assignments[side].map((x) => picks.indexOf(x.champion));
      };
      s.transport = { mode: 'desk', running: false, atMs: 0, anchorMs: 0 };
      s.desk = {
        started: true,
        locks: locksMs,
        hover: null,
        revealAt: revealMs,
        ...(parsedSwaps?.length ? { swaps: parsedSwaps } : {}),
        prepEndAt: prepEndMs,
      };
      s.order = { blue: settleSide('blue'), red: settleSide('red') };
      s.showSummonerSpells = true;
    }

    const registered = await fetch(studio.address + '/api/session', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(s),
    });
    if (!registered.ok) throw Error((await registered.json()).error);

    const duration = await page.evaluate((sess) => window.__BP_RENDER_DRIVER__.setSession(sess), s);

    const defaultToSec = deskPlan?.totalSec ?? duration / (1000 * s.speed);
    const to = Number(a.to ?? (a.duration ? from + Number(a.duration) : defaultToSec));
    if (!Number.isFinite(to) || to <= from) throw Error('时间范围为空或无效');
    const frames = Math.ceil((to - from) * fps - 1e-8),
      length = frames / fps;

    dir = await mkdtemp(path.join(tmp, 'render-'));
    const partial = path.join(dir, 'output' + codec.ext);
    const baseCues = await page.evaluate(() => window.__BP_RENDER_DRIVER__.cues());
    const fullCues = [
      ...hoverEvents.map((ev) => ({ at: ev.startMs, kind: 'hover', slug: ev.slug })),
      ...swapAudioCues,
      ...baseCues,
    ];
    const audio = await audioInputs(
      path.join(dir, 'cues.wav'),
      fullCues,
      { ...s, bgm: customBgm },
      from,
      length,
    );

    const binary =
      process.env.FFMPEG_PATH ??
      (existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg');

    const stageImgFile =
      s.stageBackdrop.mode === 'image' ? resolveStageFile(s.stageBackdrop.src, s.teams.blue.name) : null;
    const fastMp4 =
      format === 'mp4' &&
      s.scene === 'bp' &&
      s.stageBackdrop.mode === 'image' &&
      Boolean(stageImgFile) &&
      s.stageBackdrop.blurPx === 0 &&
      !s.stageBackdrop.kenBurns &&
      !s.stageBackdrop.showTopHeader;

    if (fastMp4) {
      // Load 1920x1080 base stage RGB24 buffer (with dimOpacity baked in if any)
      let stagePipe = sharp(stageImgFile).resize(W, H, { fit: 'cover' }).removeAlpha();
      if (s.stageBackdrop.dimOpacity > 0) {
        const keep = 1 - s.stageBackdrop.dimOpacity;
        stagePipe = stagePipe.linear(keep, 0);
      }
      const stageBaseBuf = await stagePipe.raw().toBuffer();
      const renderStageAtmosphere = createStageFxRenderer();

      // Use transparent backdrop on HUD worker pages so we extract crisp RGBA HUD strips (1920 x 410)
      const hudOnlySession = {
        ...s,
        stageBackdrop: { ...s.stageBackdrop, mode: 'transparent' },
      };
      await page.evaluate((sess) => window.__BP_RENDER_DRIVER__.setSession(sess), hudOnlySession);

      const hoverAt = (tm) => {
        for (let k = hoverEvents.length - 1; k >= 0; k--) {
          const ev = hoverEvents[k];
          if (tm >= ev.startMs && tm < ev.endMs) return ev.slug;
        }
        return null;
      };
      const countdownAt = (tm) => {
        if (!stepCountdowns) return undefined;
        const locks = s.desk.locks;
        let idx = 0;
        while (idx < locks.length && locks[idx] <= tm) idx++;
        return idx < stepCountdowns.length ? stepCountdowns[idx] : stepCountdowns.at(-1);
      };
      const entries = Array.from({ length: frames }, (_, i) => {
        const tm = (from + i / fps) * 1000 * s.speed;
        return deskPlan
          ? { t: tm, hover: hoverAt(tm), countdownSec: countdownAt(tm) }
          : { t: tm };
      });
      const frameInfos = await page.evaluate((ents) => window.__BP_RENDER_DRIVER__.inspectFrames(ents), entries);

      const uniqueTasks = [];
      const seenKeys = new Set();
      for (let i = 0; i < frames; i++) {
        const info = frameInfos[i];
        if (!seenKeys.has(info.plateKey)) {
          seenKeys.add(info.plateKey);
          uniqueTasks.push({
            plateKey: info.plateKey,
            entry: entries[i],
            isStaticHold: info.isStaticHold,
            hasBreathing: info.hasBreathing,
          });
        }
      }

      console.log(
        `Inspecting ${frames} frames -> ${uniqueTasks.length} unique HUD plates (${uniqueTasks.filter((t) => t.isStaticHold).length} holds, ${uniqueTasks.filter((t) => !t.isStaticHold).length} motion frames)...`,
      );

      const workerCount = Math.max(1, Math.min(6, Number(a.workers ?? 5)));
      const extraDrivers = await Promise.all(
        Array.from({ length: workerCount - 1 }, () => runtime()),
      );
      const holdMap = new Map();
      const movePngMap = new Map();

      try {
        const extraPages = await Promise.all(
          extraDrivers.map(async (drv) => {
            const p = await drv.browser.newPage();
            await p.goto(studio.address + overlaySuffix);
            await p.waitForFunction(() => Boolean(window.__BP_RENDER_DRIVER__));
            await p.evaluate((sess) => window.__BP_RENDER_DRIVER__.setSession(sess), hudOnlySession);
            return p;
          }),
        );
        const pages = [page, ...extraPages];

        // Preload all referenced square/splash/spell icons across worker pages
        const allSlugs = [
          ...new Set([
            ...s.steps.map((x) => x.champion).filter(Boolean),
            ...hoverEvents.map((h) => h.slug),
            ...Object.values(s.seriesBans).flat(),
          ]),
        ];
        const allSpells = [
          ...new Set([
            'flash',
            'teleport',
            'smite',
            'heal',
            'ignite',
            'ghost',
            'cleanse',
            'exhaust',
            'barrier',
            ...Object.values(s.assignments)
              .flat()
              .flatMap((x) => x.spells ?? []),
          ]),
        ];
        await Promise.all(
          pages.map((p) =>
            p.evaluate(
              async ([slugs, spList]) => {
                const urls = [
                  ...slugs.flatMap((sl) => [`/cdragon/square/${sl}.png`, `/cdragon/centered/${sl}.jpg`]),
                  ...spList.map((sp) => `/cdragon/spells/${sp}.png`),
                ];
                await Promise.all(
                  urls.map(
                    (u) =>
                      new Promise((resolve) => {
                        const img = new Image();
                        img.onload = () => resolve(true);
                        img.onerror = () => resolve(false);
                        img.src = u;
                      }),
                  ),
                );
              },
              [allSlugs, allSpells],
            ),
          ),
        );

        let cursor = 0;
        let donePlates = 0;
        const clipRect = { x: 0, y: HUD_Y0, width: W, height: HUD_H };

        await Promise.all(
          pages.map(async (p) => {
            while (true) {
              const idx = cursor++;
              if (idx >= uniqueTasks.length) break;
              const task = uniqueTasks[idx];
              if (task.isStaticHold) {
                await p.evaluate(
                  ([ent]) => window.__BP_RENDER_DRIVER__.seek(ent.t, true, ent.hover, ent.countdownSec, 0),
                  [task.entry],
                );
                const loPng = await p.screenshot({
                  type: 'png',
                  omitBackground: true,
                  clip: clipRect,
                  timeout: 30000,
                });
                const loRgba = await sharp(loPng).ensureAlpha().raw().toBuffer();
                if (task.hasBreathing) {
                  await p.evaluate(
                    ([ent]) => window.__BP_RENDER_DRIVER__.seek(ent.t, true, ent.hover, ent.countdownSec, 1),
                    [task.entry],
                  );
                  const hiPng = await p.screenshot({
                    type: 'png',
                    omitBackground: true,
                    clip: clipRect,
                    timeout: 30000,
                  });
                  const hiRgba = await sharp(hiPng).ensureAlpha().raw().toBuffer();
                  const diffBox = computeDiffBox(loRgba, hiRgba);
                  holdMap.set(task.plateKey, { loRgba, hiRgba, diffBox });
                } else {
                  holdMap.set(task.plateKey, { loRgba, hiRgba: loRgba, diffBox: null });
                }
              } else {
                await p.evaluate(
                  ([ent]) =>
                    window.__BP_RENDER_DRIVER__.seek(ent.t, true, ent.hover, ent.countdownSec, undefined),
                  [task.entry],
                );
                const png = await p.screenshot({
                  type: 'png',
                  omitBackground: true,
                  clip: clipRect,
                  timeout: 30000,
                });
                movePngMap.set(task.plateKey, png);
              }
              donePlates++;
              if (donePlates % 120 === 0 || donePlates === uniqueTasks.length) {
                console.log(
                  `HUD plates ${donePlates} / ${uniqueTasks.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)`,
                );
                process.send?.({
                  frames: Math.round((donePlates / uniqueTasks.length) * Math.floor(frames * 0.35)),
                  total: frames,
                });
              }
            }
          }),
        );
      } finally {
        await Promise.all(extraDrivers.map((d) => d.close()));
      }

      ff = spawn(
        binary,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-f',
          'rawvideo',
          '-pix_fmt',
          'rgb24',
          '-s',
          `${W}x${H}`,
          '-framerate',
          String(fps),
          '-i',
          'pipe:0',
          ...audio.inputs,
          '-map',
          '0:v',
          ...audio.map,
          ...codec.video,
          '-threads',
          '8',
          '-color_primaries',
          'bt709',
          '-color_trc',
          'bt709',
          '-colorspace',
          'bt709',
          ...(audio.inputs.length ? codec.audio : ['-an']),
          '-t',
          String(length),
          partial,
        ],
        { stdio: ['pipe', 'ignore', 'pipe'] },
      );

      let errors = '';
      ff.stderr.on('data', (v) => {
        errors = (errors + v).slice(-1800);
      });
      let fail;
      const ended = new Promise((resolve, reject) => {
        ff.once('error', reject);
        ff.once('close', (code) => (code === 0 ? resolve() : reject(Error(errors || 'FFmpeg 已退出'))));
      });
      ended.catch((e) => {
        fail = e;
      });
      ff.stdin.on('error', (e) => {
        fail = e;
      });

      const frameBuf = Buffer.allocUnsafe(W * H * 3);
      const trackRowBuf = Buffer.allocUnsafe(ROW_BYTES);
      const stageCopyBytes = STAGE_FX_H * ROW_BYTES;

      for (let i = 0; i < frames; i++) {
        if (fail) throw fail;
        const info = frameInfos[i];
        const tm = entries[i].t;

        // 1. Copy clean stage base (y: 0..780) & render live 60fps particles/beams/auras
        stageBaseBuf.copy(frameBuf, 0, 0, stageCopyBytes);
        renderStageAtmosphere(frameBuf, tm, info.auraMode);

        // 2. Composite bottom HUD (y: 670..1080) with live 1.35 Hz hover/active pulse or motion plate
        if (info.isStaticHold) {
          const plate = holdMap.get(info.plateKey);
          const w256 = plate.diffBox ? Math.round(pulseWave(tm) * 256) : 0;
          compositeHudRgba(frameBuf, plate.loRgba, plate.hiRgba, plate.diffBox, w256);
        } else {
          const png = movePngMap.get(info.plateKey);
          const rgba = await sharp(png).ensureAlpha().raw().toBuffer();
          movePngMap.delete(info.plateKey);
          compositeHudRgba(frameBuf, rgba, rgba, null, 0);
        }

        // 3. Render 10px countdown / gold preparation bar (100% -> 0%)
        drawTrackBar(frameBuf, trackRowBuf, info);

        // 4. Final 0.8s smooth fade to black
        if (info.fadeOut > 0.001) {
          applyFadeToBlack(frameBuf, info.fadeOut);
        }

        await writeChunk(ff.stdin, frameBuf, ended);
        if (i > 0 && (i % (fps * 30) === 0 || i === frames - 1)) {
          console.log(
            `Composited ${i + 1} / ${frames} frames (${((i + 1) / fps).toFixed(1)}s / ${length.toFixed(1)}s, wall ${((Date.now() - t0) / 1000).toFixed(1)}s)`,
          );
          process.send?.({
            frames: Math.floor(frames * 0.35) + Math.round(((i + 1) / frames) * Math.ceil(frames * 0.65)),
            total: frames,
          });
        }
      }
      ff.stdin.end();
      await ended;
    } else {
      if (format === 'mp4') await page.addStyleTag({ content: 'html,body{background:#02040a}' });
      ff = spawn(
        binary,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-f',
          'image2pipe',
          '-framerate',
          String(fps),
          '-vcodec',
          'png',
          '-i',
          'pipe:0',
          ...audio.inputs,
          '-map',
          '0:v',
          ...audio.map,
          ...codec.video,
          '-threads',
          '6',
          '-color_primaries',
          'bt709',
          '-color_trc',
          'bt709',
          '-colorspace',
          'bt709',
          ...(audio.inputs.length ? codec.audio : ['-an']),
          '-t',
          String(length),
          partial,
        ],
        { stdio: ['pipe', 'ignore', 'pipe'] },
      );
      let errors = '';
      ff.stderr.on('data', (v) => {
        errors = (errors + v).slice(-1800);
      });
      let fail;
      const ended = new Promise((resolve, reject) => {
        ff.once('error', reject);
        ff.once('close', (code) => (code === 0 ? resolve() : reject(Error(errors || 'FFmpeg 已退出'))));
      });
      ended.catch((e) => {
        fail = e;
      });
      ff.stdin.on('error', (e) => {
        fail = e;
      });
      for (let i = 0; i < frames; i++) {
        if (fail) throw fail;
        await page.evaluate((t) => window.__BP_RENDER_DRIVER__.seek(t), (from + i / fps) * 1000 * s.speed);
        const png = await page.screenshot({ type: 'png', omitBackground: format !== 'mp4', timeout: 30000 });
        await writeChunk(ff.stdin, png, ended);
        if (i % fps === 0 || i === frames - 1) {
          process.send?.({ frames: i + 1, total: frames });
        }
      }
      ff.stdin.end();
      await ended;
    }

    if (existsSync(file)) await rm(file, { force: true });
    await link(partial, file);
    if (a['copy-to']) {
      const dst = path.resolve(a['copy-to']);
      await mkdir(path.dirname(dst), { recursive: true });
      await copyFile(file, dst);
    }
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(
      `${path.relative(root, file)} · 1920×1080 · ${fps} fps · ${format} · ${frames} frames (${length.toFixed(2)}s) in ${elapsed}s`,
    );
  } finally {
    if (ff && ff.exitCode === null) ff.kill();
    if (driver) await driver.close();
    await studio.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => {
  console.error(e.message);
  process.send?.({ error: e.message });
  process.exitCode = 1;
});
