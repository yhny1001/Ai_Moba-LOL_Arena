import type { Side } from './catalog';

export const STAGE_W = 1920;
export const STAGE_FX_H = 780;
export const STAGE_VISIBLE_TOP_H = 670;

export type StageAuraMode = 'blue' | 'red' | 'gold';

export interface StageParticle {
  x0: number;
  y0: number;
  vx: number;
  vy: number;
  swayAmp: number;
  swayOmega: number;
  swayPhase: number;
  twinkleOmega: number;
  twinklePhase: number;
  radius: number;
  alphaMax: number;
  gold: boolean;
  star: boolean;
}

function splitMix32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return ((z ^ (z >>> 16)) >>> 0) / 4294967296;
  };
}

export const STAGE_PARTICLES: readonly StageParticle[] = (() => {
  const rand = splitMix32(20261604);
  const out: StageParticle[] = [];
  const count = 94;
  for (let i = 0; i < count; i++) {
    const foreground = i >= 56;
    const gold = i % 3 === 0;
    const star = foreground && i % 2 === 0;
    // Bias horizontal spawn slightly toward the silk center canyon, upper sky, and outer wings
    let x0 = rand() * STAGE_W;
    if (i % 5 === 0) {
      x0 = 690 + rand() * 540;
    }
    out.push({
      x0,
      y0: rand() * 690,
      vx: (foreground ? 10 : 6) + rand() * (foreground ? 16 : 11),
      vy: (foreground ? 28 : 16) + rand() * (foreground ? 26 : 18),
      swayAmp: (foreground ? 14 : 8) + rand() * (foreground ? 18 : 12),
      swayOmega: 0.45 + rand() * 0.75,
      swayPhase: rand() * Math.PI * 2,
      twinkleOmega: 1.15 + rand() * 2.1,
      twinklePhase: rand() * Math.PI * 2,
      radius: foreground ? 3.4 + rand() * 3.1 : 1.7 + rand() * 1.9,
      alphaMax: foreground ? 0.56 + rand() * 0.28 : 0.28 + rand() * 0.24,
      gold,
      star,
    });
  }
  return out;
})();

/**
 * Smooth face-protection attenuation so particles & silk beams stay subtle over the 10 character faces
 * while remaining vivid across the silk sky, center VS canyon, and team crests.
 */
export function faceSafeFactor(x: number, y: number): number {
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

export function resolveAuraMode(phase: string, nextSide?: Side): StageAuraMode {
  if (phase === 'draft') {
    return nextSide === 'red' ? 'red' : 'blue';
  }
  return 'gold';
}

export function computeAuraStrengths(tMs: number, mode: StageAuraMode) {
  const sec = tMs / 1000;
  const breath = 0.5 + 0.5 * Math.sin(sec * 2 * Math.PI * 0.85);
  const counterBreath = 0.5 + 0.5 * Math.sin(sec * 2 * Math.PI * 0.85 + 1.9);
  if (mode === 'blue') {
    return {
      leftColor: [48, 162, 255] as const,
      leftAlpha: 0.16 + 0.18 * breath,
      rightColor: [215, 72, 62] as const,
      rightAlpha: 0.04 + 0.03 * counterBreath,
      centerAlpha: 0.08 + 0.06 * breath,
    };
  }
  if (mode === 'red') {
    return {
      leftColor: [48, 162, 255] as const,
      leftAlpha: 0.04 + 0.03 * counterBreath,
      rightColor: [255, 78, 64] as const,
      rightAlpha: 0.16 + 0.18 * breath,
      centerAlpha: 0.08 + 0.06 * breath,
    };
  }
  return {
    leftColor: [232, 198, 138] as const,
    leftAlpha: 0.14 + 0.13 * breath,
    rightColor: [232, 198, 138] as const,
    rightAlpha: 0.14 + 0.13 * counterBreath,
    centerAlpha: 0.12 + 0.09 * breath,
  };
}

export interface SilkBeamSpec {
  centerU: number;
  halfWidth: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
}

// Normal vector for -32 deg diagonal silk volumetric light rays: u = x * 0.848 + y * 0.530
export const BEAM_COS = 0.8480481;
export const BEAM_SIN = 0.5299193;
const BEAM_SPAN = 2600;

export function computeSilkBeams(tMs: number): [SilkBeamSpec, SilkBeamSpec, SilkBeamSpec] {
  const sec = tMs / 1000;
  const u1 = (((sec * 165 + 220) % BEAM_SPAN) + BEAM_SPAN) % BEAM_SPAN - 280;
  const u2 = (((sec * 118 + 1120) % BEAM_SPAN) + BEAM_SPAN) % BEAM_SPAN - 280;
  const u3 = (((-sec * 92 + 1860) % BEAM_SPAN) + BEAM_SPAN) % BEAM_SPAN - 280;
  const pulse1 = 0.82 + 0.18 * Math.sin(sec * 1.7);
  const pulse2 = 0.82 + 0.18 * Math.cos(sec * 1.3 + 1.1);
  return [
    { centerU: u1, halfWidth: 235, r: 145, g: 205, b: 255, alpha: 0.125 * pulse1 },
    { centerU: u2, halfWidth: 290, r: 92, g: 162, b: 255, alpha: 0.105 * pulse2 },
    { centerU: u3, halfWidth: 195, r: 236, g: 214, b: 178, alpha: 0.082 * pulse1 },
  ];
}

export function sampleParticleAt(p: StageParticle, tMs: number) {
  const sec = tMs / 1000;
  const spanY = 690;
  const y = (((p.y0 - p.vy * sec) % spanY) + spanY) % spanY;
  const x =
    (((p.x0 + p.vx * sec + p.swayAmp * Math.sin(p.swayOmega * sec + p.swayPhase)) % STAGE_W) + STAGE_W) %
    STAGE_W;
  const edgeFadeY =
    y < 48 ? y / 48 : y > spanY - 65 ? Math.max(0, (spanY - y) / 65) : 1;
  const twinkle = 0.28 + 0.72 * (0.5 + 0.5 * Math.sin(p.twinkleOmega * sec + p.twinklePhase));
  const alpha = p.alphaMax * edgeFadeY * twinkle * faceSafeFactor(x, y);
  return { x, y, alpha };
}

export function drawStageAtmosphereCanvas(
  ctx: CanvasRenderingContext2D,
  tMs: number,
  mode: StageAuraMode,
) {
  ctx.clearRect(0, 0, STAGE_W, STAGE_FX_H);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  // 1. Volumetric diagonal silk light sweeps
  const beams = computeSilkBeams(tMs);
  for (const bm of beams) {
    const x0 = (bm.centerU - bm.halfWidth) * BEAM_COS;
    const y0 = (bm.centerU - bm.halfWidth) * BEAM_SIN;
    const x1 = (bm.centerU + bm.halfWidth) * BEAM_COS;
    const y1 = (bm.centerU + bm.halfWidth) * BEAM_SIN;
    const grad = ctx.createLinearGradient(x0, y0, x1, y1);
    const col = `${bm.r}, ${bm.g}, ${bm.b}`;
    grad.addColorStop(0, `rgba(${col}, 0)`);
    grad.addColorStop(0.5, `rgba(${col}, ${bm.alpha.toFixed(4)})`);
    grad.addColorStop(1, `rgba(${col}, 0)`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, STAGE_W, STAGE_VISIBLE_TOP_H);
  }

  // 2. Team crest & center VS breathing energy auras
  const aura = computeAuraStrengths(tMs, mode);
  const drawRadial = (cx: number, cy: number, r: number, rgb: readonly [number, number, number], a: number) => {
    if (a <= 0.002) return;
    const g = ctx.createRadialGradient(cx, cy, 8, cx, cy, r);
    const c = `${rgb[0]}, ${rgb[1]}, ${rgb[2]}`;
    g.addColorStop(0, `rgba(${c}, ${a.toFixed(4)})`);
    g.addColorStop(0.48, `rgba(${c}, ${(a * 0.45).toFixed(4)})`);
    g.addColorStop(1, `rgba(${c}, 0)`);
    ctx.fillStyle = g;
    ctx.fillRect(Math.max(0, cx - r), Math.max(0, cy - r), r * 2, r * 2);
  };
  drawRadial(490, 182, 265, aura.leftColor, aura.leftAlpha);
  drawRadial(1430, 182, 265, aura.rightColor, aura.rightAlpha);
  drawRadial(960, 274, 230, [195, 226, 255], aura.centerAlpha);

  // 3. Dual-depth floating light motes & star glints
  for (let i = 0; i < STAGE_PARTICLES.length; i++) {
    const p = STAGE_PARTICLES[i]!;
    const { x, y, alpha } = sampleParticleAt(p, tMs);
    if (alpha <= 0.012) continue;
    const r = p.radius * 2.4;
    const rgb = p.gold ? '255, 224, 160' : '178, 222, 255';
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(255, 252, 245, ${Math.min(1, alpha * 1.15).toFixed(4)})`);
    g.addColorStop(0.35, `rgba(${rgb}, ${(alpha * 0.72).toFixed(4)})`);
    g.addColorStop(1, `rgba(${rgb}, 0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    if (p.star && alpha > 0.16) {
      const flareLen = p.radius * 3.6;
      ctx.strokeStyle = `rgba(255, 246, 226, ${(alpha * 0.58).toFixed(4)})`;
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(x - flareLen, y);
      ctx.lineTo(x + flareLen, y);
      ctx.moveTo(x, y - flareLen);
      ctx.lineTo(x, y + flareLen);
      ctx.stroke();
    }
  }

  ctx.restore();
}
