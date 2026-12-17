import {
  Stage,
  clamp,
  white,
  red,
  ice,
  gold,
  blue,
  han,
  latin,
  night,
  roster,
  team,
  rand,
  out,
  ramp,
  condensed,
} from './stage';
import {player, emblem} from './graphics';

// Excerpts from the arena player strategy, used as legible typography in the training montage.
const signals = [
  'const { min, max, round, hypot, abs } = Math;',
  "const macro = require('./macro');",
  'const { clearWard, vision } = visionCtl;',
  'function clearCamp(ctx, action, order, mem) {',
  '  const h = ctx.self, camp = order.obj;',
  "  const epic = require('./jungle').pits[camp.kind];",
  "  for (const slot of ['Q', 'E', 'W']) {",
  '    const state = h.skills[slot];',
  '    const skill = ctx.myHeroSpec[slot];',
  '    if (!state.rank || state.cooldownTicks) continue;',
  '    if (state.recastUntil > ctx.tick) {',
  '      const p23 = skill.primitives.find(',
  "        p => p.id === 'P23'",
  '      );',
  '    }',
  '  }',
  '}',
];

export function circuit(s: Stage, start: number, span: number) {
  const age = s.t - start,
    u = clamp(age / span),
    g = s.g;
  s.frame('keys', 1.038 + 0.28 * u, 0.69, 0.55, -57 * (1 - u), 0, -0.008);
  s.wash(s.grad(0, 0, 1518, 0, '#010310ec', '#030719ab', '#080a2100'));
  s.draw(() => {
    g.translate(85, 42);
    g.rotate(-0.023);
    for (let i = 0; i < 15; i++) {
      const l = signals[i],
        y = i * 57 + 66 - 156 * u;
      s.word(String(i + 1).padStart(2, '0'), 12, y, 23, '#e7f0ff75', latin, 'left');
      s.word(
        l.slice(0, Math.floor(age * 100 + 69 - 11 * i)),
        68,
        y,
        25,
        i === 6 || i === 9 ? ice : i === 3 ? gold : '#ccf4ff8f',
        '"Menlo",monospace',
        'left',
        0,
        873,
        500,
      );
    }
    s.rect(53, 387 - 156 * u, 4, 47, ice);
  }, 0.95);
  s.glow(1309 + u * 46, 649, 320, blue, 0.23 + 0.3 * Math.sin(u * 9) ** 2);
  s.blade(u * 1.6, ice, true, 0.33);
  s.vignette(0.54);
  s.shade();
}

function development(s: Stage) {
  const t = s.t,
    u = clamp((t - 147) / 1.24);
  if (t < 148.23) {
    s.frame('keys', 1.34 - 0.29 * u, 0.681, 0.53);
    s.glow(1348, 619, 322, ice, 0.43 + 0.13 * Math.sin(t * 36));
    s.blade(u * 1.4, ice, true, 0.67);
    s.wash(night, 0.26);
    const k = out(u * 2.4);
    s.draw(() => {
      s.word('训练', 175, 530 + 55 * (1 - k), 156, white, han, 'left', 14);
      s.word('SCRIM LAB', 187, 675, 43, gold, latin, 'left', 8);
    }, k);
    s.flash(147, 0.18, 0.3);
  } else if (t < 150.28) {
    const a = t - 148.23;
    s.wash(night);
    s.glow(546, 480, 947, '#234aae', 0.5);
    s.glow(1453, 200, 855, '#601744', 0.44);
    for (let i = 0; i < 10; i++) {
      const r = roster[i],
        right = i % 2;
      const k = out((a - 0.053 * (i >> 1)) / 0.42);
      const y = 146 + 150 * (i >> 1);
      const x = right ? 1150 : 69;
      s.draw(() => {
        s.g.translate((right ? 1 : -1) * (1 - k) * 560, 0);
        s.rect(x, y - 61, 695, 117, s.grad(x, 0, x + 713, 0, (right ? blue : red) + '42', '#02102436'));
        s.rect(x, y - 61, 4, 117, team(r.id));
        s.face(r.id, x + 6, y - 61, 146, 116, 1.21);
        s.word(r.name, x + 179, y - 16, 41, white, latin, 'left');
        s.word(r.en, x + 179, y + 28, 24, team(r.id), latin, 'left', 1);
        for (let j = 0; j < 8; j++) {
          const n = clamp((a - i * 0.037 - j * 0.05) * 2.05);
          const len = (74 + rand(i * 123 + j) * 174) * n;
          s.rect(
            x + 405 + 22 * rand(j + 13 * i),
            y - 44 + j * 12,
            len,
            5,
            j === 4 ? gold : team(r.id),
            0.45 + 0.53 * rand(17 * i + j),
          );
        }
      }, k);
    }
    s.draw(
      () => {
        s.word('改', 960, 384, 106, white, han);
        s.word('写', 960, 522, 106, white, han);
        s.word('REWRITE', 960, 647, 30, gold, latin, 'center', 6);
      },
      out(a / 0.48),
    );
    s.blade((a - 0.25) / 1.26, gold, false, 0.53);
  } else if (t < 151.77) {
    const a = t - 150.28;
    s.wash('#020714');
    s.frame('stadium', 1.48 - 0.27 * a, 0.5, 0.51);
    s.wash(night, 0.76);
    s.dust(t, 'paper', 0.56, gold);
    s.draw(
      () => {
        const x = 400 - (1 - out(a / 0.38)) * 370;
        emblem(s, 'aml', x, 513, 283);
        emblem(s, 'cnl', 1920 - x, 513, 283);
        s.word('阵容锁定', 960, 480, 97, white, han, 'center', 10);
        s.word('10 BAN    /    10 PICK', 960, 614, 45, gold, latin, 'center', 8);
      },
      out(a / 0.25),
    );
    s.flash(150.28, 0.21, 0.38);
  } else {
    const a = t - 151.77;
    if (a < 1.14) {
      s.frame('versus', 1.02 + 0.22 * a, 0.5, 0.436);
      s.dust(t, 'paper', 0.77, gold);
      s.blade(a / 0.82, gold, true, 0.69);
    } else {
      const k = (a - 1.14) / 1.28;
      s.frame('stadium', 1.04 + 0.36 * k + 0.91 * k * k, 0.5, 0.554);
      s.wash(night, 0.35);
      s.draw(
        () => {
          s.word('上场', 960, 496, 163, white, han, 'center', 16);
          s.word('GAME ON', 960, 665, 44, gold, latin, 'center', 11);
        },
        out(k / 0.26) * (1 - ramp(k, 0.75, 1)),
      );
      s.dust(t, 'embers', 0.85, ice);
      s.glow(960, 565, 550, ice, 0.44 * ramp(k, 0.4, 1));
    }
  }
  s.vignette(0.48);
  s.shade();
}

// The 5-second boast is spoken before the stopwatch starts. All clocks in
// the battle overlay are derived from the replay, never from the dialogue.
function countdown(s: Stage) {
  const age = s.t - 132,
    u = clamp(age / 3.6);
  s.frame('kimi', 1.17 + 0.1 * u + 0.34 * ramp(age, 2.02, 3.35), 0.6, 0.397, 15, 8);
  s.wash(s.grad(0, 0, 1190, 0, '#010419ea', '#03051a98', '#10142e00'));
  s.vignette(0.62);
  s.dust(s.t, 'air', 0.57, ice);
  const rise = out(age / 0.3),
    dial = out((age - 2.6) / 0.37);
  s.draw(
    () => {
      s.g.translate(-50 * (1 - rise), 0);
      s.word('CNL    /    射手', 119, 363, 38, ice, han, 'left', 3);
      s.word('KIMI', 114, 508, 187, white, condensed, 'left', 5);
      s.rect(121, 637, 360 * rise, 4, ice);
      s.spark(121 + 360 * rise, 639, ice, 1 - ramp(age, 0.3, 1.05));
    },
    rise * (1 - ramp(age, 2.37, 2.64)),
  );
  s.draw(() => {
    const g = s.g;
    g.translate(379, 513);
    g.scale(0.77 + 0.23 * dial, 0.77 + 0.23 * dial);
    for (let j = 0; j < 60; j++) {
      const theta = (j * Math.PI) / 30;
      const mark = j % 5 === 0;
      s.line(
        Math.sin(theta) * (mark ? 250 : 270),
        -Math.cos(theta) * (mark ? 250 : 270),
        Math.sin(theta) * 284,
        -Math.cos(theta) * 284,
        j / 60 < dial ? ice : '#ffffff36',
        mark ? 4 : 2,
      );
    }
    g.beginPath();
    g.arc(0, 0, 297, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * dial);
    g.lineWidth = 4;
    g.strokeStyle = ice;
    g.stroke();
    s.word('5', -22, -8, 304, white, condensed);
    s.word('秒', 112, 80, 59, ice, han);
    s.spark(Math.sin(Math.PI * 2 * dial) * 297, -Math.cos(Math.PI * 2 * dial) * 297, ice, 0.8);
  }, dial);
  s.flash(132, 0.17, 0.35);
  s.shade();
}

function returnShot(s: Stage) {
  const t = s.t,
    u = clamp((t - 142.4) / 1.7);
  s.frame('mic', 1.045 + 0.27 * u, 0.543, 0.31, -36 * (1 - u), -14 * u, -0.009 * (1 - u));
  s.spark(1221, 311, red, 0.54 * (1 - ramp(u, 0.05, 0.43)));
  s.vignette(0.55);
  s.shade(685);
  s.blade((u - 0.7) / 0.38, red, true, 0.46);
}

function lastChallenge(s: Stage) {
  const a = s.t - 154.2;
  if (a < 2) {
    s.frame('throne', 1.63 - 0.49 * out(a / 2), 0.51, 0.265, 0, 27);
    s.wash(s.grad(0, 0, 975, 0, '#030816c7', '#11091900'));
    s.dust(s.t, 'paper', 0.86, red);
    s.glow(1110, 260, 485, '#ffb564', 0.11);
    s.flash(154.2, 0.2, 0.33);
  } else {
    const u = clamp((s.t - 158.6) / 2.95);
    s.frame('deepseek', 1.01 + 0.14 * u + 0.23 * ramp(u, 0.62, 1), 0.66, 0.35);
    s.dust(s.t, 'air', 0.54, ice);
    s.glow(1340, 489, 416, ice, 0.15);
    s.blade(ramp(u, 0.78, 1), ice, true, 0.7);
  }
  s.vignette(0.5);
  s.shade();
}

// Move from the last takedown to the player behind the monitor. The highlight
// follows the catchlights in the painting as the camera pulls back.
export function closingPortrait(s: Stage) {
  const t = s.t;
  const enter = ramp(t, 168.23, 168.55);
  const u = clamp((t - 168.23) / 3.77);
  const pull = 1 - (1 - u) ** 2;
  const accent = ramp(t, 170.48, 170.69) * (1 - ramp(t, 170.69, 171.16));
  const zoom = 2.56 - 1.08 * pull + 0.035 * ramp(t, 170.58, 171.96);
  s.draw(() => {
    s.frame('focus', zoom, 0.55, 0.47, -115 * (1 - pull) + 68 * pull, -66, -0.008 * (1 - pull), () => {
      s.glow(1153, 505, 84, ice, 0.09 + 0.27 * accent, 0.63);
      s.glow(943, 558, 65, ice, 0.06 + 0.18 * accent, 0.63);
    });
    s.glow(126 + 560 * u, 917, 927, blue, 0.24 + 0.11 * accent);
    s.glow(430 + 740 * u, 850 - 280 * u, 640, ice, 0.21 * (1 - pull), 0.55);
    s.vignette(0.49, 1050, 457);
    s.dust(t * 0.6, 'air', 0.47, ice, 59);
    s.shade(771);
  }, enter);
  s.glow(931, 560, 1250, ice, 0.3 * Math.sin(enter * Math.PI), 0.73);
}

export function studio(s: Stage) {
  const t = s.t;
  if (t >= 154.2) {
    lastChallenge(s);
    return;
  }
  if (t >= 147) {
    development(s);
    return;
  }
  if (t >= 142.4) {
    returnShot(s);
    return;
  }
  if (t >= 132) {
    countdown(s);
    return;
  }
  if (t >= 125) {
    player(s, 'gpt', 125, 126.9);
    return;
  }
  const p = [...roster].reverse().find((r) => t >= r.at)!;
  const next = s.media.takes.find((q) => q.key === (p.id === 'claude' ? 'mid' : p.id))!;
  player(s, p.id, p.at, next.from / 60);
}
