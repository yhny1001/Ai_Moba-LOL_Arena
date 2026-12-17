import {
  Stage,
  h,
  w,
  night,
  white,
  ice,
  red,
  han,
  gold,
  condensed,
  latin,
  lerp,
  out,
  tau,
  clamp,
  ramp,
  team,
  role,
  portrait,
} from './stage';

export function emblem(s: Stage, key: 'aml' | 'cnl', x: number, y: number, d: number) {
  const src = s.media.art[key];
  s.g.drawImage(src, x - d / 2, y - d / 2, d, d);
}

export function medal(s: Stage, x: number, y: number, d: number, stroke: string, u: number) {
  const g = s.g;
  s.draw(() => {
    g.translate(x, y);
    g.scale(d, d);
    g.rotate(Math.PI * 0.25);
    g.lineWidth = 2 / d;
    g.strokeStyle = stroke;
    g.strokeRect(-0.5, -0.5, 1, 1);
    s.rect(-0.28, -0.28, 0.56, 0.56, stroke);
    g.rotate(u * tau);
    for (let i = 0; i < 4; i++) {
      g.rotate(tau / 4);
      s.rect(0.39, -0.03, 0.62, 0.06, stroke);
    }
  });
}

function names(s: Stage, id: string, age: number, scale = 1) {
  const g = s.g,
    p = role(id),
    side = p.club === 'AML' ? 1 : -1;
  const x = side > 0 ? 1320 : 84;
  const color = team(id);
  const show = out(age / 0.36);
  s.draw(
    () => {
      const gw =
        side === 1
          ? s.grad(980, 0, w, 0, '#02040b00', '#02041294', '#020411d0')
          : s.grad(0, 0, 921, 0, '#020411d0', '#02041294', '#02040b00');
      s.wash(gw, 0.99);
      g.translate(x + side * 122 * (1 - show), 570);
      g.scale(scale, scale);
      g.shadowColor = '#000000bd';
      g.shadowBlur = 13;
      g.shadowOffsetY = 5;
      s.word(p.club, 0, -84, 40, color, latin, 'left', 3);
      s.rect(105, -100, 3, 29, color);
      s.word(p.role, 133, -85, 31, white, han, 'left', 5);
      s.word(p.en, 237, -83, 32, color, latin, 'left', 4);
      const size = ['deepseek', 'gemini', 'claude'].includes(p.id) ? 128 : 153;
      g.shadowColor = 'transparent';
      s.draw(() => {
        s.paint([
          [-18, -55],
          [565, -55],
          [565, 125],
          [-18, 125],
        ]);
        g.translate(0, 132 * (1 - out((age - 0.035) / 0.36)));
        g.transform(1, 0, -0.105, 1, 0, 0);
        g.shadowBlur = 13;
        g.shadowColor = '#000717a8';
        s.word(
          p.name.toUpperCase(),
          1,
          37,
          size,
          s.grad(0, -40, 0, 115, white, white, '#cad9ec'),
          condensed,
          'left',
          2,
          511,
        );
      });
      s.rect(-1, 131, 493 * out((age - 0.08) / 0.47), 3, s.grad(0, 0, 490, 0, color, color + '20'));
      s.rect(-1, 131, 68 * show, 7, color);
      s.spark(482 * out((age - 0.12) / 0.68), 133, color, clamp(1 - age / 0.99));
    },
    Math.min(1, show * 2),
  );
}

export function player(s: Stage, id: string, start: number, end: number) {
  const t = s.t - start,
    u = clamp(t / (end - start)),
    p = role(id);
  const positive = p.club === 'AML',
    color = team(id),
    dir = positive ? 1 : -1;
  const outward = ['gemini', 'qwen', 'claude', 'kimi', 'muse'].includes(id);
  const name = portrait(id);
  const move = 1 - out(t / 0.48);
  const push = (outward ? 1.25 - 0.225 * u : 1.035 + 0.24 * u) + 0.17 * move + 0.05 * ramp(u, 0.78, 1);
  const offset = dir * lerp(-0.065, 0.004, u) * w * (outward ? 1 : -0.24);
  s.frame(name, push, p.x, p.y, offset - dir * move * 50, 13 * move, dir * (0.008 * (1 - u) + 0.012 * move));
  s.vignette(0.41, 1920 * p.x, 1080 * p.y);
  s.glow(positive ? 1744 : 128, 296 + 145 * u, 558, color, 0.21 + 0.09 * Math.sin(t * 3));
  s.dust(s.t, outward ? 'air' : 'embers', 0.52, color, 66);
  s.blade(t / 0.57, color, !positive, 0.92);
  s.draw(
    () => {
      s.g.translate(0, (1 - out((t - 0.07) / 0.44)) * 68);
      names(s, id, t - 0.07);
    },
    1 - ramp(u, 0.82, 0.995),
  );
  s.shade(722, 0.85);
  // Two color slashes carry movement out of a portrait into the live camera.
  const v = ramp(u, 0.86, 1);
  if (v > 0) s.blade(0.84 * v, color, positive, 0.66);
  s.flash(start, 0.146, 0.27);
}

export function lineup(s: Stage, club: 'AML' | 'CNL', start: number) {
  const a = s.t - start,
    isRed = club === 'AML',
    dir = isRed ? 1 : -1,
    c = isRed ? red : ice;
  const rosterIds = isRed
    ? ['gemini', 'grok', 'gpt', 'claude', 'muse']
    : ['glm', 'qwen', 'deepseek', 'kimi', 'seed'];
  s.wash(night);
  s.frame('stadium', 1.12 + 0.15 * a, 0.5, 0.29);
  s.wash(s.grad(0, 0, 0, h, '#020610b0', '#00010bde', '#020712e8'));
  s.glow(960, 156, 820, c, 0.52, 0.53);
  s.dust(s.t, 'embers', 0.81, c);
  for (let j = 0; j < 5; j++) {
    const i = isRed ? j : 4 - j;
    const id = rosterIds[i],
      u = out((a - j * 0.081) / 0.48);
    const x = 40 + i * 369.6;
    s.draw(() => {
      const top = 210 + Math.abs(2 - i) * 25 - 40 * ramp(a, 0.4, 2);
      const bottom = 810 - Math.abs(2 - i) * 21 + 22 * ramp(a, 0.4, 2);
      const dx = 84 * dir;
      const x0 = x + dx / 2;
      s.g.translate(0, (1 - u) * (i % 2 ? 570 : -520));
      s.draw(() => {
        s.paint([
          [x0, top],
          [x0 + 359, top],
          [x0 + 359 - dx, bottom],
          [x0 - dx, bottom],
        ]);
        const panel = x0 - Math.max(0, dx);
        s.face(id, panel, top, 447, bottom - top, 0.77 + 0.035 * (a - j * 0.04), Math.sin(i * 3.1 + a * 1.6) * 26);
        s.rect(
          panel,
          bottom - 242,
          493,
          242,
          s.grad(0, bottom - 242, 0, bottom, '#01061300', '#02061963', '#010414f7'),
        );
        s.word(role(id).name.toUpperCase(), x0 + 186 - dx, bottom - 60, 54, white, condensed, 'center', 2, 279);
        s.rect(panel, top, 465, 5, c);
        s.rect(panel, bottom - 5, 465, 5, c);
      });
      s.line(x0, top, x0 - dx, bottom, '#e9f5ff98', 2);
    }, u);
  }
  s.shade(836, 0.98);
  s.draw(
    () => {
      const x = 960 + dir * 80 * (1 - out(a / 0.4));
      s.word(club, x, 121, 96, c, condensed, 'center', 6);
      for (const side of [-1, 1]) {
        const inner = x + side * 130;
        const outer = x + side * 498;
        s.line(inner, 111, outer, 111, s.grad(inner, 0, outer, 0, c, c + '00'), 2);
      }
    },
    out(a / 0.35),
  );
  s.blade(a / 0.64, c, !isRed);
  s.flash(start, 0.28, 0.32);
}

export function lockup(s: Stage, age: number, y: number, scale = 1) {
  const g = s.g,
    a = out(age / 0.56);
  s.draw(() => {
    g.translate(960, y);
    g.scale(scale, scale);
    // The lockup always reads AML VS CNL, independent of map side.
    for (let side = -1; side <= 1; side += 2) {
      const color = side < 0 ? red : ice;
      const x = side * 379;
      s.draw(() => {
        const p = out((age - (side > 0 ? 0.04 : 0)) / 0.49);
        g.translate(x + side * 610 * (1 - p), 0);
        s.glow(0, 22, 470, color, 0.32, 0.49);
        g.transform(1, 0, -0.075, 1, 0, 0);
        const type = side < 0 ? 'AML' : 'CNL';
        g.shadowColor = '#000a';
        g.shadowBlur = 16;
        g.shadowOffsetY = 10;
        s.word(type, 0, 9, 242, '#060917', condensed, 'center', 7);
        g.shadowColor = 'transparent';
        s.word(type, 0, 6, 242, color, condensed, 'center', 7);
        s.word(
          type,
          0,
          0,
          242,
          s.grad(0, -107, 0, 120, '#ffffff', '#fffdf5', '#f3f8ff', side < 0 ? '#ffa1a3' : '#a3dfff'),
          condensed,
          'center',
          7,
        );
        s.line(-260, 144, 260, 144, s.grad(-260, 0, 260, 0, color + '00', color, color + '00'), 3);
        s.spark(lerp(-294, 290, out((age - 0.22) / 1.1)), 143, color, 0.8 * (1 - ramp(age, 1, 1.35)));
      }, a);
    }
    const vs = out((age - 0.14) / 0.39);
    s.draw(() => {
      g.scale(1 + (1 - vs) * 2.4, 1 + (1 - vs) * 2.4);
      s.glow(0, 0, 226, '#ffa23c', 0.49);
      g.transform(1, 0, -0.12, 1, 0, 0);
      s.line(-22, 123, 15, -119, '#ffda904f', 2);
      s.word('VS', 0, 5, 100, s.grad(0, -42, 0, 72, '#fff9dd', gold, '#d88338'), condensed, 'center', 1);
      s.spark(0, 46, gold, 1 - ramp(age, 0.52, 1.21));
    }, vs);
  }, a);
}

export function poster(s: Stage, age: number, main: boolean) {
  const end = main ? 3.81 : 2.08;
  const u = clamp(age / end),
    p = out(age / 0.68);
  s.frame('versus', 1.25 - 0.24 * p + 0.093 * u, 0.5, 0.42);
  s.vignette(0.63);
  s.shade(387, 1);
  const centerY = main ? 766 : 725;
  s.draw(() => {
    for (const side of [-1, 1]) {
      const x = 960 + side * (782 + (1 - p) * 300);
      const team = side < 0 ? 'aml' : 'cnl';
      const color = side < 0 ? red : ice;
      s.glow(x, centerY, 235, color, 0.5);
      emblem(s, team, x, centerY, 193);
    }
  }, p);
  s.dust(s.t, 'embers', 0.87, gold, 127);
  s.glow(960, 410, 226, '#ffc46c', 0.18 + Math.pow(1 - p, 3) * 0.7, 0.99);
  lockup(s, age, centerY + (main ? 27 : 23), main ? 1.025 : 0.88);
  s.draw(
    () => {
      s.rect(0, 0, w, 164, s.grad(0, 0, 0, 164, '#02040ba8', '#02040b00'));
      s.word('AI MOBA ARENA', 960, 79, 38, white, latin, 'center', 9);
      medal(s, 729, 77, 14, gold, 0.04 * age);
      medal(s, 1186, 77, 14, gold, 0.04 * age);
    },
    ramp(age, 0.16, 0.59),
  );
  s.blade(age / 0.65, gold, false, 0.73);
  s.flash(s.t - age, 0.33, 0.79);
}

export function farewell(s: Stage) {
  const t = s.t;
  if (t < 173) {
    s.wash('#000');
  } else if (t < 176.8) {
    poster(s, t - 173, true);
    s.wash('#000', ramp(t, 176.52, 176.8));
  } else {
    const a = t - 176.8,
      k = out(a / 0.29);
    s.wash('#000');
    if (t >= 178.78) return;
    s.draw(
      () => {
        const shift = k * 27;
        s.word('AI MOBA ARENA', 960, 479 - shift, 113, white, condensed, 'center', 5 + 3 * a);
        s.rect(960 - 284 * k, 553, 568 * k, 2, s.grad(676, 0, 1244, 0, '#ffdf9200', gold, '#ffdf9200'));
        s.word('下一战，敬请期待', 960, 640, 50, gold, han, 'center', 8);
      },
      k * (1 - ramp(a, 1.57, 1.94)),
    );
  }
}
