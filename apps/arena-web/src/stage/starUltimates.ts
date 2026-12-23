import type { Vector3 } from 'three';
import { axes, cracks, point, polar, signature, tau, type Stroke } from './signatureBrush.js';

const gold = 0xffbc38,
  ivory = 0xfff3be,
  ice = 0x8fe7ff,
  ruby = 0xe32d53;
const progress = (s: Stroke) => s.age / s.life;
const travel = (s: Stroke, f = progress(s)) => s.missileHead ?? s.from.clone().lerp(s.to, Math.min(1, f));
function arc(s: Stroke, center: Vector3, radius: number, start: number, angle: number, width: number, color: number) {
  let previous = polar(center, start, radius);
  for (let i = 1; i <= 10; i++) {
    const next = polar(center, start + (angle * i) / 10, radius);
    s.brush.line(previous, next, width, color);
    previous = next;
  }
}
function desertStorm(s: Stroke, sand: number, fire: number, arms: number) {
  const f = progress(s),
    r = s.radius * (0.65 + 0.35 * Math.sin(Math.PI * f));
  s.brush.ring(s.from, r, sand, 'shockwave');
  for (let i = 0; i < arms * 3; i++) {
    const a = (tau * i) / arms + f * 8,
      level = Math.floor(i / arms) / 3;
    const p = polar(s.from, a + level * 1.7, r * (1 - level * 0.28), 0.04 + level * 0.42);
    s.brush.line(p, polar(s.from, a + level * 1.7 + 0.5, r, p.y - s.from.y + 0.04), 0.025, i % 2 ? sand : fire);
    s.brush.chip('crystal', p, 0.028, 0.068, 0.028, fire, a);
  }
}
function barrage(s: Stroke, fan: number, rounds: number, core: number, edge: number) {
  const { d } = axes(s),
    heading = Math.atan2(d.z, d.x),
    t = progress(s);
  const cast = s.skill?.primitives[0];
  const range = cast?.range ? cast.range / 1000 : s.from.distanceTo(s.to);
  if (cast?.id === 'P06') fan = cast.angleDeg * Math.PI / 360;
  const origin = point(s.from, 0, 0.27, 0);
  for (let i = 0; i < rounds; i++) {
    const f = (t * 2.4 + i / rounds) % 1;
    const angle = heading + fan * Math.sin(i * 2.4 + t * 1.2);
    const head = polar(origin, angle, range * f);
    s.brush.line(polar(origin, angle, range * Math.max(0, f - 0.16)), head, i % 2 ? 0.017 : 0.027, i % 2 ? core : edge);
    s.brush.chip('spark', head, 0.025, 0.025, 0.025, edge);
  }
}
function wingSeal(s: Stroke, lift: number) {
  const { d, cross } = axes(s);
  for (const side of [-1, 1])
    for (let j = 0; j < 4; j++) {
      const root = point(s.to, 0, lift, 0);
      const joint = root
        .clone()
        .addScaledVector(cross, side * (0.22 + j * 0.09))
        .addScaledVector(d, -0.1);
      const wing = joint
        .clone()
        .addScaledVector(cross, side * (0.35 + j * 0.08))
        .addScaledVector(d, -0.16 - j * 0.09);
      wing.y += 0.12 + j * 0.08;
      s.brush.line(root, joint, 0.06, gold);
      s.brush.line(joint, wing, 0.042, ivory);
    }
}
function iceFlower(s: Stroke, p: Vector3, f: number) {
  for (let i = 0; i < 8; i++) {
    const a = (tau * i) / 8,
      tip = polar(p, a, 0.14 + f * 0.55, 0.1 + 0.18 * Math.sin(f * Math.PI));
    s.brush.line(p, tip, 0.022, ice);
    for (const sign of [-1, 1])
      s.brush.line(tip.clone().lerp(p, 0.42), polar(p, a + sign * 0.22, 0.12 + f * 0.47, 0.13), 0.013, 0xe8faff);
  }
}
function rocketBlast(s: Stroke, p: Vector3, f: number) {
  const r = 0.26 + Math.min(1, f * 3) * 0.36;
  s.brush.ring(p, r * (1 + f), 0xff8340, 'shockwave');
  for (const side of [-1, 1]) {
    const eye = point(p, r * side * 0.48, 0.11, -r * 0.33);
    s.brush.line(point(eye, -0.05, 0, -0.04), point(eye, 0.05, 0, 0.04), 0.035, ruby);
    s.brush.line(point(eye, 0.05, 0, -0.04), point(eye, -0.05, 0, 0.04), 0.035, ruby);
  }
  arc(s, point(p, 0, 0.1, -0.06), r * 0.62, 0.16, Math.PI - 0.32, 0.039, 0xffcc45);
}
export function projectileImpact(id: string, s: Stroke) {
  if (id === 'ashe_arrow') iceFlower(s, s.to, progress(s));
  if (id === 'jinx_rocket') rocketBlast(s, s.to, progress(s));
}

export const starUltimates = {
  karthus_requiem: signature('spirit_flame', [116, 47, 1.6, 0.6, 2.8], 76, (s) => {
    const f = progress(s),
      focus = point(s.to, 0, 1.85 - 0.65 * f, 0);
    for (let i = 0; i < 6; i++) {
      const a = (i * tau) / 6 + f * 4,
        seal = polar(focus, a, 0.4 * (1 - f));
      s.brush.line(seal, polar(s.to, a - 0.55, 0.2, 0.1), 0.017 + Math.max(0, f - 0.75) * 0.2, ruby);
    }
    s.brush.ring(focus, 0.48 * (1 - f) + 0.08, 0xeeb1ff);
    if (s.age >= 60) {
      s.brush.line(focus, s.to, 0.08, 0xffaacb);
      cracks(s.brush, s.to, (s.age - 59) * 0.07, ruby);
    }
  }),
  azir_phalanx: signature('stone_quake', [210, 66, 1.2, 0.55, 1.4], 37, (s) => {
    const { d, cross } = axes(s),
      f = progress(s),
      center = s.from.clone().addScaledVector(d, 0.24 + Math.min(1, f * 2) * 0.94);
    for (let i = -3; i <= 3; i++) {
      const foot = center.clone().addScaledVector(cross, i * 0.25),
        head = point(foot, 0, 0.24, 0);
      s.brush.chip('wall', point(foot, 0, 0.11, 0), 0.13, 0.17, 0.08, gold, s.heading);
      s.brush.chip('crystal', head, 0.07, 0.11, 0.07, ivory);
      s.brush.line(point(foot, 0.08, 0.06, 0), point(head, 0.08, 0.08, 0).addScaledVector(d, 0.2), 0.02, ivory);
      s.brush.chip('spark', foot.clone().addScaledVector(d, -0.32 * f), 0.07, 0.04, 0.11, 0xc99448);
    }
  }),
  asol_falling_star: signature('arcane_beam', [330, 57, 1.5, 0.68, 2.5], 46, (s) => {
    const f = progress(s),
      star = point(s.to, 0, Math.max(0.05, 1.85 - 2.95 * f), 0),
      impactFade = f > 0.6 ? Math.max(0.18, 1 - (f - 0.6) * 2.05) : 1;
    s.brush.chip('crystal', star, 0.21 * impactFade, 0.31 * impactFade, 0.21 * impactFade, 0xdaf3ff, f * 8);
    for (let i = 0; i < 3; i++)
      arc(s, star, (0.21 + 0.09 * i) * impactFade, f * 7 + i * 2, 2.4, 0.028, i % 2 ? 0x8f70ed : 0x75d6ff);
    if (f > 0.6) {
      s.brush.ring(s.to, s.radius * (.4 + (f - .6) * 1.5), 0xbb8cff, 'shockwave');
      cracks(s.brush, s.to, s.radius, ice);
    }
  }),
  gangplank_barrage: signature('gunpowder_shot', [97, 42, 0.8, 0.6, 2.1], 112, (s) => {
    const f = progress(s),
      r = s.radius;
    for (let i = 0; i < 7; i++) {
      const p = polar(s.to, i * 2.4, r * (0.3 + 0.1 * i)),
        phase = (f * 4 + i * 0.37) % 1;
      const shell = point(p, 0.24 * (1 - phase), 1.4 * (1 - phase), 0);
      s.brush.chip('crystal', shell, 0.09, 0.1, 0.09, 0x41352e);
      s.brush.line(shell, point(shell, 0.06, 0.24, 0), 0.029, gold);
      if (phase > 0.57) {
        s.brush.ring(p, 0.08 + (phase - 0.57) * 0.5, 0xf87a37, 'shockwave');
        s.brush.chip('dragonBreath', p, 0.16, 0.2, 0.16, gold);
      }
    }
    s.brush.ring(s.to, r, 0xc79248);
  }),
  fiddle_crowstorm: signature('shadow_blade', [208, 62, 1.7, 0.41, 3.4], 100, (s) => {
    const f = progress(s),
      r = s.radius;
    for (let i = 0; i < 16; i++) {
      const a = i * 2.4 + f * 9,
        p = polar(s.from, a, r * (0.55 + (i % 3) * 0.22), 0.14 + (i % 5) * 0.15);
      for (const sign of [-1, 1])
        s.brush.line(p, polar(p, a + sign * 1.8, 0.13, 0.08 * Math.sin(i + f * 28)), 0.045, i % 3 ? 0x302638 : 0x942944);
    }
    cracks(s.brush, s.from, r, 0xad294b);
    s.brush.ring(s.from, r * (0.5 + f * 0.5), 0x992843, 'shockwave');
  }),
  malzahar_grasp: signature('void_venom', [145, 73, 1.1, 0.5, 2.1], 52, (s) => {
    const f = progress(s),
      { cross } = axes(s),
      origin = point(s.from, 0, 0.47, 0),
      target = point(s.to, 0, 0.44, 0);
    for (let j = 0; j < 2; j++) {
      let prev = origin;
      for (let i = 1; i <= 12; i++) {
        const p = origin
          .clone()
          .lerp(target, i / 12)
          .addScaledVector(cross, 0.075 * Math.sin(i + f * 29 + j * Math.PI));
        s.brush.line(prev, p, 0.035, j ? 0x933bba : 0xf7a4ff);
        prev = p;
      }
    }
    arc(s, s.to, 0.46, f * 4, 5.9, 0.05, 0x993ac8);
    s.brush.ring(s.to, 0.28, 0xd194ff);
  }),
  zilean_chronoshift: signature('clockwork_tech', [540, 270, 1.4, 0.28, 3.1], 60, (s) => {
    const f = progress(s),
      c = point(s.to, 0, 0.24, 0);
    s.brush.ring(c, 0.57, gold);
    s.brush.ring(c, 0.43, ivory);
    for (let i = 0; i < 12; i++) {
      const a = (i * tau) / 12 - f * 2;
      s.brush.line(polar(c, a, 0.47), polar(c, a, 0.57), 0.024, gold);
    }
    s.brush.line(c, polar(c, f * 12, 0.35), 0.032, ivory);
    for (const sign of [-1, 1])
      for (let i = 0; i < 4; i++)
        s.brush.line(point(c, 0, 0.27, 0), polar(c, (i * tau) / 4, 0.16, 0.27 + sign * 0.22), 0.027, 0xf3c663);
  }),
  taric_radiance: signature('holy_bloom', [630, 209, 1.55, 0.35, 3.6], 75, (s) => {
    const f = progress(s),
      center = point(s.to, 0, Math.max(0.12, 1.5 - 2 * f), 0);
    for (let i = 0; i < 8; i++) {
      const a = (i * tau) / 8,
        p = polar(center, a, 0.57, 0.2);
      s.brush.line(p, polar(center, a + tau / 8, 0.57, 0.2), 0.028, ice);
      s.brush.line(p, point(center, 0, 0.74, 0), 0.016, 0xceafff);
      s.brush.chip('crystal', p, 0.08, 0.17, 0.08, 0xcc99ff, a);
    }
    s.brush.ring(s.to, 0.67, ivory, 'shockwave');
  }),
  kayle_judgment: signature('holy_bloom', [790, 295, 1.55, 0.3, 3.3], 52, (s) => {
    const f = progress(s);
    wingSeal(s, 0.44);
    s.brush.ring(s.to, 0.71, gold);
    for (let i = 0; i < 8; i++) {
      const a = (i * tau) / 8 + f,
        p = polar(s.to, a, 0.62, 1.35 * (1 - ((f + i * 0.1) % 1)));
      s.brush.line(p, point(p, 0, 0.48, 0), 0.041, ivory);
      s.brush.line(point(p, -0.09, 0.35, 0), point(p, 0.09, 0.35, 0), 0.035, gold);
    }
  }),
  ksante_all_out: signature('stone_quake', [108, 54, 1.2, 0.58, 1.5], 32, (s) => {
    const f = progress(s),
      p = travel(s),
      { cross } = axes(s);
    cracks(s.brush, p, 0.25 + 0.5 * f, gold, 5);
    for (const sign of [-1, 1]) {
      s.brush.line(
        s.from.clone().addScaledVector(cross, sign * 0.19),
        p.clone().addScaledVector(cross, sign * 0.13),
        0.038,
        0xf0b35d,
      );
      for (let i = 0; i < 4; i++) {
        const q = p.clone().addScaledVector(cross, sign * (0.14 + i * 0.08) * f);
        q.y += 0.04 + 0.18 * Math.sin(f * Math.PI + i * 0.32);
        s.brush.chip('wall', q, 0.08, 0.09, 0.05, 0x967d61, i + f * 5);
      }
    }
  }),
  qiyana_supreme: signature('wind_steel', [340, 135, 1.3, 0.44, 2.3], 40, (s) => {
    const f = progress(s),
      r = 0.32 + f * 0.96,
      colors = [0x53dfb0, 0x64bdff, 0xf6ad53];
    for (let j = 0; j < 3; j++) {
      const a = (j * tau) / 3 + f;
      arc(s, s.to, r, a, 1.95, 0.055, colors[j]!);
      for (let i = 0; i < 4; i++) {
        const theta = a + i * 0.45,
          p = polar(s.to, theta, r, 0.18 * Math.sin(f * Math.PI));
        s.brush.chip('crystal', p, 0.095, 0.22, 0.09, colors[j]!, theta);
      }
    }
  }),
  kalista_fate: signature('spirit_flame', [275, 119, 1.15, 0.4, 2.4], 44, (s) => {
    const f = progress(s),
      { cross } = axes(s);
    for (let i = 0; i < 11; i++) {
      const u = i / 10,
        p = s.from
          .clone()
          .lerp(s.to, u)
          .addScaledVector(cross, 0.07 * Math.sin(i * 0.8 + f * 9));
      p.y += 0.16 + 0.32 * Math.sin(u * Math.PI);
      s.brush.ring(p, 0.06 + (i % 2) * 0.02, i % 2 ? 0x94ffdf : 0x259f95);
    }
    const p = s.to.clone().lerp(s.from, Math.min(1, f * 1.8));
    s.brush.chip('afterimage', p, 0.14, 0.32, 0.14, 0x6cffcf);
    if (f > 0.5) s.brush.ring(s.to, (f - 0.49) * 1.8, 0x87ffdb, 'shockwave');
  }),
  mel_golden_eclipse: signature('holy_bloom', [732, 183, 1.45, 0.34, 3.2], 33, (s) => {
    const f = progress(s),
      core = point(s.to, 0, 0.22, 0);
    for (let i = 0; i < 6; i++) {
      const a = (i * tau) / 6 + f * 2,
        p = polar(core, a, 0.58 - 0.32 * f, 0.1 * Math.sin(a));
      s.brush.chip('crystal', p, 0.11, 0.19, 0.035, i % 2 ? gold : ivory, a);
      s.brush.line(p, polar(core, a + (2 * tau) / 6, 0.58 - 0.32 * f), 0.017, gold);
    }
    s.brush.chip('spark', core, 0.075 + 0.12 * f, 0.18, 0.075 + 0.12 * f, ivory);
  }),
  zaahen_absolution: signature('heavy_blood', [163, 67, 1.22, 0.5, 2.1], 41, (s) => {
    const f = progress(s),
      height = f < 0.42 ? f * 3 : Math.max(0, 1.26 - (f - 0.42) * 5),
      p = point(s.to, 0, height, 0);
    s.brush.line(p, point(p, 0, 0.96, 0), 0.046, gold);
    s.brush.chip('crystal', p, 0.14, 0.32, 0.1, ruby);
    if (f > 0.55) {
      for (let i = 0; i < 4; i++) s.brush.line(s.to, polar(s.to, (i * tau) / 4 + 0.4, (f - 0.54) * 2.5), 0.077, ruby);
      cracks(s.brush, s.to, 0.7, gold);
    }
  }),
  yunara_transcend: signature('spirit_flame', [612, 306, 1.4, 0.3, 3.1], 50, (s) => {
    const f = progress(s),
      r = 0.18 + 0.57 * f;
    for (let i = 0; i < 8; i++) {
      const a = (i * tau) / 8,
        p = polar(s.from, a, r, 0.28 + 0.1 * Math.sin(f * 8 + i));
      s.brush.chip('crystal', p, 0.12, 0.25, 0.08, 0x59dac9, a);
      const bead = polar(s.from, a + f * 2, r * 0.9, 0.74);
      s.brush.chip('spark', bead, 0.07, 0.07, 0.07, gold);
      s.brush.line(bead, p, 0.013, 0xbbfff0);
    }
    s.brush.ring(s.from, r * 1.22, 0x83ece2);
  }),
  locke_purgatory: signature('shadow_blade', [155, 52, 1.25, 0.55, 2.2], 48, (s) => {
    const f = progress(s);
    for (let i = 0; i < 6; i++) {
      const a = (i * tau) / 6,
        p = polar(s.to, a, 0.68, Math.max(0, 1.2 - f * 4 + i * 0.06));
      s.brush.line(p, point(p, 0, 0.54, 0), 0.045, 0xd8dff0);
      s.brush.line(polar(p, a + 0.5 * Math.PI, 0.13, 0.37), polar(p, a - 0.5 * Math.PI, 0.13, 0.37), 0.038, 0xb4abc9);
      s.brush.line(polar(s.to, a, 0.68, 0.13), polar(s.to, a + tau / 6, 0.68, 0.13), 0.025, 0xa987c8);
    }
    s.brush.ring(s.to, 0.52, 0x9676a4);
    cracks(s.brush, s.to, 0.45, 0xc5afdf, 6);
  }),
  garen_justice: signature('holy_bloom', [820, 88, 0.92, 0.22, 2.98], 19, (s) => {
    const fall = Math.max(0, 1 - s.age / 7) ** 1.3,
      tip = point(s.to, 0, 0.03 + 1.75 * fall, 0);
    const guard = point(tip, 0, 0.88, 0);
    s.brush.line(tip, guard, 0.085, ivory);
    for (const sign of [-1, 1]) {
      const edge = point(guard, sign * 0.105, -0.14, 0);
      s.brush.line(tip, edge, 0.028, gold);
      s.brush.line(guard, point(guard, sign * 0.27, 0.07, 0), 0.045, gold);
    }
    s.brush.line(guard, point(guard, 0, 0.25, 0), 0.035, gold);
    if (!fall) {
      cracks(s.brush, s.to, s.radius, gold);
      s.brush.ring(s.to, 0.15 + (s.age - 7) * 0.07, ivory);
    }
  }),
  ornn_ram: signature('flame_burst', [115, 57, 1.42, 0.36, 1.51], 30, (s) => {
    const f = progress(s),
      liveMissile = !!s.missileHead,
      returning = !liveMissile && f >= 0.46,
      { d, cross } = axes(s);
    const p = s.missileHead ?? s.from.clone().lerp(s.to, returning ? (f - 0.46) / 0.54 : 1 - f / 0.46);
    const head = point(p, 0, 0.2, 0);
    s.brush.chip('afterimage', head, s.stage ? 0.19 : 0.16, 0.15, 0.22, s.stage ? 0xff5a26 : 0xcb4928);
    for (const sign of [-1, 1]) {
      const horn = head.clone().addScaledVector(cross, sign * 0.13);
      const top = point(horn, 0, 0.17, 0).addScaledVector(cross, sign * 0.13);
      s.brush.line(horn, top, 0.055, gold);
      s.brush.line(top, point(top, 0, -0.04, 0).addScaledVector(d, returning ? -0.13 : 0.13), 0.038, ivory);
    }
    for (let i = 1; i <= 4; i++)
      s.brush.chip(
        'dragonBreath',
        head.clone().addScaledVector(d, (returning ? 1 : liveMissile ? -1 : 1) * i * 0.12),
        0.12 / Math.sqrt(i),
        0.16 / Math.sqrt(i),
        0.13 / Math.sqrt(i),
        i % 2 ? 0xff5c29 : gold,
      );
    if (s.stage > 0 || !liveMissile && (Math.abs(f - 0.46) < 0.14 || f > 0.87))
      s.brush.ring(p, 0.36 + 0.12 * Math.sin((liveMissile ? s.age * 0.45 : f * 8)), gold, 'shockwave');
  }),
  renekton_dominus: signature('flame_burst', [147, 52, 1.18, 0.68, 1.69], 26, (s) =>
    desertStorm(s, 0xcb6732, 0xffad36, 5),
  ),
  nasus_fury: signature('stone_quake', [109, 63, 1.31, 0.49, 2.38], 28, (s) => desertStorm(s, 0xffce73, 0xb18a58, 7)),
  riven_windslash: signature('wind_steel', [620, 188, 0.78, 0.52, 2.14], 16, (s) => {
    const f = progress(s);
    if (s.stage === 0 && s.skill?.primitives.some((p) => p.id === 'P23')) {
      s.brush.ring(s.from, 0.28 + f * 0.44, 0x41dc9b, 'shockwave');
      for (let i = 0; i < 6; i++) {
        const a = (i * tau) / 6 + f * 1.6;
        const p = polar(s.from, a, 0.24 + 0.1 * Math.sin(f * Math.PI), 0.08 + f * 0.52);
        s.brush.chip('crystal', p, 0.038, 0.11, 0.038, i % 2 ? 0xd8ffde : 0x41dc9b, a);
      }
      return;
    }
    const { d } = axes(s),
      angle = Math.atan2(d.z, d.x);
    for (const offset of [-0.43, 0, 0.43]) {
      const a = angle + offset,
        p = polar(s.from, a, (0.23 + f) * Math.max(1, s.from.distanceTo(s.to)), 0.18);
      arc(s, p, 0.19 + f * 0.22, a - 1.12, 2.24, 0.05, 0x41dc9b);
      arc(s, p, 0.22 + f * 0.22, a - 0.92, 1.84, 0.016, 0xd8ffde);
    }
  }),
  jarvan_cataclysm: signature('stone_quake', [184, 38, 0.94, 0.86, 1.32], 22, (s) => {
    const r = s.radius,
      rise = Math.min(1, (s.age + 1) / 6);
    cracks(s.brush, s.to, r * 1.25, 0xd5a262);
    for (let i = 0; i < 13; i++) {
      const a = (tau * i) / 13,
        h = rise * (0.15 + 0.09 * Math.cos(i * 2.7) ** 2);
      const p = polar(s.to, a, r, h / 2);
      s.brush.chip('wall', p, 0.21, h, 0.12, i % 2 ? 0xa37656 : 0x715649, a);
      s.brush.chip('crystal', point(p, 0, h * 0.48, 0), 0.08, 0.065, 0.08, 0xc49d69, a);
    }
  }),
  amumu_curse: signature('spirit_flame', [320, 94, 1.12, 0.21, 3.31], 23, (s) => {
    const f = progress(s),
      r = s.radius * Math.min(1, (s.age + 2) / 7);
    s.brush.ring(s.from, r, 0x72ffd2);
    s.brush.ring(s.from, r * 0.78, 0x36a885);
    for (let i = 0; i < 9; i++) {
      const a = (tau * i) / 9 + f * 0.6;
      const elbow = polar(s.from, a + 0.38, r * 0.55, 0.12 + 0.1 * Math.sin(a + f * 5));
      s.brush.line(polar(s.from, a, r * 0.17), elbow, 0.04, 0xadf4b1);
      s.brush.line(elbow, polar(s.from, a, r), 0.027, 0x57cfae);
      s.brush.line(polar(s.from, a - 0.1, r * 0.84), polar(s.from, a, r), 0.019, 0xe4f6ad);
    }
  }),
  ahri_spirit: signature('spirit_flame', [584, 1090, 0.98, 0.05, 1.5], 23, (s) => {
    const f = progress(s),
      p = travel(s),
      r = 0.25;
    const heart = (a: number) =>
      point(
        p,
        r * Math.sin(a) ** 3,
        0.38,
        (-r * (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))) / 16,
      );
    for (let i = 0; i < 20; i++) s.brush.line(heart((i * tau) / 20), heart(((i + 1) * tau) / 20), 0.028, 0xff83c6);
    for (let i = 0; i < 3; i++) {
      const a = (i * tau) / 3 + f * 7,
        fire = polar(p, a, 0.42, 0.23);
      s.brush.chip('dragonBreath', fire, 0.075, 0.15, 0.075, 0x56bbff);
      s.brush.line(fire, polar(p, a - 0.55, 0.37, 0.28), 0.021, 0xbbf6ff);
    }
  }),
  annie_tibbers: signature('flame_burst', [194, 47, 1.04, 0.77, 1.47], 22, (s) => {
    const p = point(s.to, 0, Math.max(0, 0.56 - s.age * 0.11), 0);
    s.brush.chip('pixel', point(p, 0, 0.21, 0), 0.28, 0.32, 0.19, 0x9b452c);
    s.brush.chip('pixel', point(p, 0, 0.43, 0), 0.22, 0.21, 0.19, 0xb96734);
    for (const sign of [-1, 1]) {
      s.brush.chip('pixel', point(p, sign * 0.1, 0.55, 0), 0.08, 0.085, 0.07, 0xff923e);
      s.brush.chip('pixel', point(p, sign * 0.18, 0.23, 0), 0.11, 0.2, 0.12, 0xcd642d);
      s.brush.chip('spark', point(p, sign * 0.06, 0.45, 0.1), 0.026, 0.026, 0.02, gold);
    }
    if (s.age >= 5) {
      const r = s.radius * (.55 + .45 * progress(s));
      s.brush.ring(s.to, r, 0xff6e29);
      for (let i = 0; i < 8; i++)
        s.brush.chip('dragonBreath', polar(s.to, (i * tau) / 8, r, 0.08), 0.06, 0.14, 0.06, gold);
    }
  }),
  xerath_barrage: signature('arcane_beam', [912, 193, 1.34, 0.27, 2.77], 30, (s) => {
    // Each recorded shot has its own cast, mark exactly one landing.
    const blast = s.skill?.primitives.find(p => p.id === 'P04');
    const age = s.age - (blast?.detonationTicks ?? 14);
    s.brush.ring(s.to, s.radius, 0x7eb5ff);
    if (age >= -4) {
      s.brush.line(point(s.to, 0.12, 1.7, 0), s.to, .065 * (1 - Math.max(age, 0) / 12), 0x87a6ff);
      s.brush.chip('star', point(s.to, 0, .13, 0), .14, .14, .14, 0xe5ebff, age * .15);
    }
  }),
  galio_arrival: signature('holy_bloom', [208, 82, 1.35, 0.41, 2.02], 63, (s) => {
    const f = Math.min(1, s.age / 55),
      r = s.radius;
    s.brush.ring(s.to, r, gold);
    s.brush.ring(s.to, r * 0.77, ivory, 'arc', f * tau);
    wingSeal(s, f < 0.52 ? 0.03 : Math.max(0, 1.9 * (1 - f) / .48));
    if (s.age >= 55) {
      cracks(s.brush, s.to, r, 0xd89859);
      s.brush.ring(s.to, r * (.56 + (s.age - 55) * .055), ivory, 'shockwave');
    }
  }),
  ezreal_barrage: signature('arcane_beam', [351, 825, 0.94, 0.16, 2.51], 20, (s) => {
    if (!s.missileHead) {
      const f = progress(s), size = .11 + .12 * f;
      s.brush.ring(s.from, .44 * (1 - .35 * f), gold, 'arc', f * tau);
      s.brush.ring(s.from, .28 + .16 * f, ivory);
      s.brush.chip('spark', point(s.from, 0, .26, 0), size, size, size, ivory);
      return;
    }
    // Line shots carry their full collision width in s.radius.
    const { d } = axes(s),
      a = Math.atan2(d.z, d.x),
      r = s.radius / 2,
      p = s.missileHead.clone().addScaledVector(d, -.48 * r);
    arc(s, p, .89 * r, a - 1.33, 2.66, .21 * r, gold);
    arc(s, p, .94 * r, a - 1.17, 2.34, .09 * r, ivory);
    for (const sign of [-1, 1]) {
      const tip = polar(p, a + sign * 1.33, .89 * r);
      s.brush.line(tip, tip.clone().addScaledVector(d, -.14 * r), .06 * r, 0xec9d55);
    }
  }),
  ashe_arrow: signature('frost_shard', [1190, 344, 0.92, 0.29, 3.62], 25, (s) => {
    const f = progress(s),
      { d, cross } = axes(s),
      p = point(travel(s, f / 0.77), 0, 0.25, 0);
    const tail = p.clone().addScaledVector(d, -0.62);
    s.brush.line(tail, p, 0.045, ice);
    for (const sign of [-1, 1]) {
      const barb = p
        .clone()
        .addScaledVector(d, -0.26)
        .addScaledVector(cross, sign * 0.16);
      s.brush.line(p, barb, 0.05, 0xd8faff);
      s.brush.line(barb, p.clone().addScaledVector(d, -0.16), 0.035, 0x5bb8f7);
      s.brush.line(
        tail,
        tail
          .clone()
          .addScaledVector(cross, sign * 0.1)
          .addScaledVector(d, -0.12),
        0.027,
        ice,
      );
    }
    if (!s.missileHead && f > 0.77) iceFlower(s, s.to, (f - 0.77) / 0.23);
  }),
  jinx_rocket: signature('gunpowder_shot', [276, 41, 1.12, 0.89, 2.11], 25, (s) => {
    const f = progress(s),
      { d, cross } = axes(s),
      p = point(travel(s, f / 0.71), 0, 0.26, 0);
    s.brush.line(p, p.clone().addScaledVector(d, -0.32), 0.092, 0xc9849c);
    s.brush.chip('crystal', p, 0.09, 0.1, 0.09, ruby);
    for (const sign of [-1, 1])
      s.brush.line(
        p.clone().addScaledVector(d, -0.16),
        p
          .clone()
          .addScaledVector(d, -0.39)
          .addScaledVector(cross, sign * 0.14),
        0.043,
        0xff6382,
      );
    for (let i = 0; i < 6; i++)
      s.brush.chip(
        'dragonBreath',
        p.clone().addScaledVector(d, -0.39 - i * 0.1),
        0.13 - i * 0.017,
        0.12 - i * 0.012,
        0.11 - i * 0.012,
        i % 2 ? gold : 0xff6c31,
      );
    if (!s.missileHead && f > 0.71) rocketBlast(s, s.to, (f - 0.71) / 0.29);
  }),
  lucian_culling: signature('holy_bloom', [830, 154, 1.15, 0.41, 2.95], 28, (s) =>
    barrage(s, 0.045, 10, ivory, 0xffda81),
  ),
  jhin_curtain: signature('gunpowder_shot', [375, 68, 1.48, 0.33, 1.74], 32, (s) => {
    const { d } = axes(s),
      a = Math.atan2(d.z, d.x),
      range = Math.max(1.6, s.from.distanceTo(s.to));
    const shot = Math.min(3, Math.floor(s.age / 8));
    for (const sign of [-1, 1]) {
      const edge = polar(s.from, a + sign * 0.56, range);
      s.brush.line(s.from, edge, 0.024, 0x942e4b);
      for (let i = 1; i <= 4; i++) {
        const pleat = s.from.clone().lerp(edge, i / 4);
        s.brush.line(pleat, point(pleat, 0, 0.08 + i * 0.09, 0), 0.045, 0x751e39);
      }
    }
    arc(s, s.from, range, a - 0.56, 1.12, 0.017, gold);
    const head = polar(s.from, a + (0.22 - 0.13 * shot), (range * ((s.age % 8) + 1)) / 8, 0.22);
    s.brush.line(point(s.from, 0, 0.22, 0), head, shot === 3 ? 0.058 : 0.018, shot === 3 ? ruby : ivory);
  }),
  blitz_grab: signature('clockwork_tech', [466, 103, 0.83, 0.28, 4.31], 19, (s) => {
    const f = progress(s),
      { d, cross } = axes(s),
      head = point(travel(s, 1 - Math.abs(1 - 2 * f)), 0, 0.24, 0);
    const start = point(s.from, 0, 0.22, 0),
      links = Math.min(40, Math.max(2, Math.ceil(start.distanceTo(head) / 0.09)));
    for (let i = 0; i < links; i++)
      s.brush.chip(
        'chain',
        start.clone().lerp(head, i / links),
        0.061,
        0.048,
        0.042,
        i % 2 ? gold : 0x987443,
        (i * Math.PI) / 2,
      );
    s.brush.chip('pixel', head, 0.16, 0.14, 0.15, gold);
    for (const sign of [-1, 1]) {
      const finger = head
        .clone()
        .addScaledVector(cross, sign * 0.105)
        .addScaledVector(d, 0.1);
      s.brush.line(head, finger, 0.043, gold);
      s.brush.line(
        finger,
        head
          .clone()
          .addScaledVector(d, 0.22)
          .addScaledVector(cross, sign * 0.06),
        0.03,
        ivory,
      );
    }
  }),
  blitz_static_field: signature('lightning_arc', [1320, 99, 0.66, 0.53, 3.13], 15, (s) => {
    const r = s.radius * (.45 + progress(s) * .55);
    for (let i = 0; i < 10; i++) {
      const a = (tau * i) / 10,
        mid = polar(s.from, a + 0.27, r * 0.65, 0.23);
      s.brush.line(polar(s.from, a, r * 0.28, 0.1), mid, 0.028, ivory);
      s.brush.line(mid, polar(s.from, a, r), 0.022, 0x85d7ff);
    }
  }),
  braum_fissure: signature('frost_shard', [285, 48, 1.08, 0.72, 3.71], 24, (s) => {
    const { d, cross } = axes(s),
      range = Math.max(1.4, s.from.distanceTo(s.to)),
      n = Math.min(9, Math.floor(s.age / 1.5) + 1);
    for (let i = 0; i < n; i++) {
      const p = s.from.clone().addScaledVector(d, (i * range) / 9);
      const tip = p.clone().addScaledVector(cross, (i % 2 ? -1 : 1) * 0.14);
      s.brush.line(p, tip, 0.045, ivory);
      for (const side of [-1, 1])
        s.brush.chip(
          'crystal',
          point(tip, 0, 0.15, 0).addScaledVector(cross, side * 0.13),
          0.11,
          0.18 + 0.1 * Math.sin(i * 1.8) ** 2,
          0.14,
          side === 1 ? ice : 0x469de3,
        );
    }
  }),
  leona_solar: signature('holy_bloom', [726, 293, 0.99, 0.1, 3.0], 21, (s) => {
    const r = s.radius,
      p = s.to;
    s.brush.ring(p, r, gold);
    for (let i = 0; i < 12; i++)
      s.brush.line(polar(p, (i * tau) / 12, r * 0.79), polar(p, (i * tau) / 12, r), 0.017, gold);
    if (s.age >= 6) {
      const w = 0.045 + 0.14 * Math.sin((Math.PI * (s.age - 6)) / (s.life - 6));
      s.brush.line(p, point(p, 0, 2.1, 0), w, gold);
      s.brush.line(p, point(p, 0, 2.1, 0), w * 0.52, ivory);
    }
  }),
  katarina_lotus: signature('shadow_blade', [740, 162, 1.03, 0.4, 2.68], 25, (s) => {
    const f = progress(s);
    for (let i = 0; i < 14; i++) {
      const a = (i * tau) / 14 + f * 12,
        r = s.radius * (.36 + .4 * ((f * 2 + i * .38) % 1)),
        y = 0.17 + (i % 3) * 0.07;
      const p = polar(s.from, a, r, y),
        tip = polar(s.from, a + 0.25, r + s.radius * .24, y + 0.04);
      s.brush.line(p, tip, 0.027, 0xff5c74);
      s.brush.line(polar(s.from, a - 0.09, r - 0.04, y), polar(s.from, a + 0.08, r - 0.04, y), 0.026, 0xa72445);
      s.brush.line(p, polar(s.from, a - 0.48, r * 0.86, y), 0.015, 0x8b1839);
    }
  }),
  yone_fate: signature('shadow_blade', [482, 82, 0.81, 0.25, 1.53], 19, (s) => {
    const { cross } = axes(s), end = s.to;
    const width = s.age < 7 ? 0.23 : Math.max(0.016, 0.23 * (1 - (s.age - 7) / 8));
    for (const side of [-1, 1]) {
      const edge = s.from.clone().addScaledVector(cross, width * side);
      s.brush.line(edge, end.clone().addScaledVector(cross, width * side), 0.021, ruby);
      if (s.age >= 7) s.brush.line(edge, end, 0.051, side === 1 ? 0xff525a : ivory);
    }
  }),
  mf_bullet_time: signature('gunpowder_shot', [585, 82, 1.36, 0.69, 1.89], 30, (s) =>
    barrage(s, 0.53, 19, 0xff7147, gold),
  ),
  yasuo_last_breath: signature('wind_steel', [587, 149, 0.88, 0.46, 1.71], 19, (s) => {
    for (let i = 0; i < 4; i++) {
      const a = progress(s) * 7 + (i * Math.PI) / 2,
        p = point(s.to, 0, 0.16 + i * 0.14, 0);
      arc(s, p, 0.44, a, 2.3, 0.028, i % 2 ? ice : ivory);
    }
  }),
  vayne_final_hour: signature('shadow_blade', [337, 83, 0.91, 0.16, 2.37], 18, (s) => {
    const { cross, d } = axes(s),
      p = point(s.from, 0, 0.35, 0),
      f = progress(s);
    for (const sign of [-1, 1]) {
      const arm = p.clone().addScaledVector(cross, sign * (0.2 + f * 0.24));
      s.brush.line(arm, p.clone().addScaledVector(d, -0.21), 0.035, 0xc8afff);
      s.brush.line(arm, p.clone().addScaledVector(d, 0.22), 0.017, 0x8073bb);
    }
    s.brush.ring(s.from, 0.26 + f * 0.32, 0x9663bb, 'arc', f * tau);
  }),
};
