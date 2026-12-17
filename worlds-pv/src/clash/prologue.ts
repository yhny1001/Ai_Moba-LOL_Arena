import {
  Stage,
  w,
  white,
  gold,
  blue,
  red,
  ice,
  night,
  condensed,
  latin,
  han,
  ramp,
  out,
  clamp,
  frac,
  rand,
} from './stage';
import {lineup, poster} from './graphics';
import {circuit} from './studio';

function shootingStars(s: Stage, at: number, speed = 1) {
  for (let j = 0; j < 34; j++) {
    const a = frac(rand(j * 2.5) + at * (0.48 + rand(j + 88) * 0.87) * speed);
    const x = rand(360 + j) * w,
      y = 695 + rand(j + 78) * 292;
    if (a < 0.075) {
      s.glow(x, y, 52, white, 0.89 * (1 - a / 0.075));
      s.glow(x, y, 195, ice, 0.58 * (1 - a / 0.075), 0.042);
    }
  }
}

function question(s: Stage, ds: boolean) {
  const name = ds ? 'DeepSeek' : 'GPT';
  const start = ds ? 65.17 : 8.88;
  const color = ds ? ice : red;
  const age = s.t - start;
  const nameAt = ds ? 66.47 : 9.87;
  const open = out((s.t - nameAt) / 0.24);
  const right = ds ? 1 : -1;
  s.frame(
    ds ? 'focus' : 'gpt',
    1.4 + 0.16 * age + 0.07 * open,
    ds ? 0.55 : 0.41,
    0.408,
    right * (220 + 54 * age),
    35,
  );
  s.wash(s.grad(ds ? 0 : w, 0, ds ? 1480 : 440, 0, '#010516f8', '#040717e3', '#0105128e', '#02061700'));
  s.vignette(0.31);
  s.dust(s.t, 'air', 0.57, color, 98);
  const x = ds ? 134 : 1040;
  s.draw(
    () => {
      s.word('它，', x, 352, 92, white, han, 'left', 3);
      s.draw(() => s.word('打得过', x + 159, 352, 92, white, han, 'left', 5), out((age - 0.32) / 0.22));
      const m = out(age / 0.6);
      s.rect(x, 439, 660 * m, 2, s.grad(x, 0, x + 640, 0, color, color + '00'));
    },
    out(age / 0.26),
  );
  const m = ds ? 608 : 326;
  s.draw(() => {
    const g = s.g;
    g.translate(x, 631);
    g.scale(1 + 0.31 * (1 - open), 1 + 0.31 * (1 - open));
    g.transform(1, 0, -0.094, 1, 0, 0);
    s.word(
      name,
      0,
      -23,
      ds ? 173 : 222,
      s.grad(0, -138, 0, 111, '#ffffff', white, color),
      condensed,
      'left',
      2,
      m,
    );
    s.word('吗？', m + 46, -1, 93, white, han, 'left', 1, 225);
    s.spark(m * 0.46, 103, color, 1 - ramp(s.t, nameAt + 0.09, nameAt + 0.9));
  }, open);
  s.flash(nameAt, 0.19, 0.11, color);
  s.shade(842, 0.59);
}

function launch(s: Stage) {
  const t = s.t;
  if (t < 0.3) {
    s.wash('#000');
    return;
  }
  if (t < 3.83) {
    const u = (t - 0.3) / 3.53;
    s.frame('launch', 1.015 + 0.14 * u + 0.08 * (1 - out(u * 4)), 0.5, 0.344, 0, 0, 0, () => {
      const k = out((t - 0.51) / 0.53);
      s.draw(() => {
        s.word('2022  /  11  /  30', 960, 290, 37, '#9bffe7', latin, 'center', 8);
        const title = 'ChatGPT'.slice(0, Math.floor(7 * clamp((t - 0.73) / 1.01)));
        s.word(title + (title.length === 7 ? '' : '▏'), 960, 434, 172, white, 'Arial', 'center', -3);
        s.rect(945 - 252 * k, 573, 504 * k, 2, s.grad(714, 0, 1218, 0, '#52fad100', '#b1fff3', '#52fad100'));
      }, k);
    });
    shootingStars(s, t);
    s.glow(960, 370, 830, '#17b9c7', 0.12, 0.56);
    s.flash(0.3, 0.32, 0.74);
    s.vignette(0.51);
  } else if (t < 6.17) {
    // Each name takes the stage in the same projection space.
    const names = ['Claude', 'Gemini', 'Qwen'];
    const idx = t < 4.5 ? 0 : t < 5.37 ? 1 : 2;
    const a = t - [3.83, 4.5, 5.37][idx];
    const c = ['#ff9357', '#829aff', '#b096ff'][idx];
    s.frame('launch', 1.26 + a * 0.149, 0.5, 0.319, 0, 10, 0, () => {
      s.rect(246, 146, 1423, 515, s.grad(245, 0, 1658, 690, '#080923', '#131736', '#090b16'));
      s.glow(960, 382, 715, c, 0.32, 0.48);
      s.draw(
        () => {
          const x = 960 + 170 * (1 - out(a / 0.32));
          s.word(names[idx], x, 407, 179, white, 'Arial', 'center', -4);
          s.rect(760, 551, 401, 3, c);
        },
        out((a + 0.045) / 0.18),
      );
    });
    s.blade(a / 0.45, c, idx === 1, 0.59);
    s.flash(t - a, 0.16, 0.28);
    shootingStars(s, t, 1.6);
    s.vignette(0.61);
  } else if (t < 8.88) {
    const u = clamp((t - 6.17) / 2.71);
    s.frame('press', 1.018 + 0.24 * u + 0.72 * ramp(u, 0.68, 1), 0.5, 0.491);
    s.spark(200, 212, white, 0.66 * clamp(1 - 2 * u));
    s.flash(6.18, 0.24, 0.55);
    s.flash(7.1, 0.167, 0.21);
    s.flash(7.6, 0.18, 0.32);
    s.vignette(0.64);
    s.wash(night, ramp(t, 8.45, 8.83));
  } else {
    question(s, false);
    s.wash('#000', ramp(t, 11.52, 11.91));
  }
  if (t < 8.88) s.shade(760, 0.94);
}

function reign(s: Stage) {
  const t = s.t;
  if (t < 22.35) {
    const u = (t - 21) / 1.35;
    s.frame('stadium', 1.56 - 0.43 * out(u) - 0.13 * u, 0.5, 0.48);
    shootingStars(s, t, 1.8);
    s.dust(t, 'paper', 0.92, gold, 115);
    s.flash(21, 0.36, 0.65);
  } else if (t < 24.49) {
    const u = clamp((t - 22.35) / 2.14);
    s.frame('gpt', 1.065 + 0.22 * u, 0.406, 0.424, 105 * u, 0, -0.016 * (1 - u));
    s.vignette(0.49);
    s.spark(1490, 198, red, 0.43 + 0.25 * Math.sin(5 * u));
    s.dust(t, 'air', 0.55, red);
    const c = out((u - 0.11) / 0.19);
    s.draw(() => {
      s.wash(s.grad(935, 0, 1920, 0, '#06071300', '#070a1ba7', '#030515d2'));
      s.word('GPT', 1484, 526, 204, white, condensed, 'center', 7);
      s.word('AML    /    射手', 1483, 697, 40, '#ffacaa', han, 'center', 5);
      s.rect(1484 - 192 * c, 654, 384 * c, 3, red);
    }, c);
  } else if (t < 25.47) {
    s.frame('press', 1.51 - 0.36 * (t - 24.49), 0.5, 0.5);
    s.flash(24.49, 0.21, 0.63);
    s.flash(24.81, 0.19, 0.26);
    s.flash(25.26, 0.14, 0.19);
  } else {
    const a = t - 25.47;
    s.frame('throne', 1.6 - 0.46 * out(a / 1.21) - 0.066 * a, 0.5, 0.18, 0, 38);
    s.dust(t, 'paper', 1, red, 146);
    s.glow(960, 103, 468, '#ffca83', 0.36, 0.31);
    s.flash(25.47, 0.18, 0.64);
    s.wash(night, ramp(t, 27.11, 27.64));
  }
  s.shade();
}

function crossing(s: Stage) {
  const t = s.t;
  if (t < 31.36) {
    const a = t - 27.5,
      u = clamp(a / 3.86);
    s.frame('east', 1.18 - 0.148 * u, 0.52, 0.53, 64 * u, 0);
    s.wash(s.grad(0, 0, 0, 1080, '#00091d64', '#04153d25', '#020517b9'));
    s.draw(
      () => {
        const entry = out((a - 0.11) / 0.68);
        s.rect(112, 284, 4, 192 * entry, gold);
        s.word('2025 . 01', 157 - 74 * (1 - entry), 345, 123, white, condensed, 'left', 4);
        s.word('中国  ·  杭州', 164, 456, 41, gold, han, 'left', 7);
      },
      ramp(a, 0.06, 0.53) * (1 - ramp(a, 3.08, 3.73)),
    );
    s.dust(t * 0.47, 'air', 0.64, gold, 100);
    s.wash(night, 1 - ramp(a, 0, 0.37));
    s.vignette(0.36);
  } else if (t < 36.61) {
    const a = t - 31.36,
      u = clamp(a / 5.25);
    const lift = ramp(a, 1.01, 2.47);
    s.frame('direct', 1.08 + 0.36 * u, 0.5, 0.38, 430, 15);
    s.wash(night, 0.53);
    s.wash(s.grad(0, 0, 1850, 0, '#010414f7', '#010415cc', '#01061751', '#01082014'));
    s.glow(76, 663, 560, blue, 0.31);
    s.draw(
      () => {
        const g = s.g;
        const x = 137;
        s.word('2025  /  01', x, 204, 32, ice, latin, 'left', 6);
        s.word('App Store 免费应用榜', x, 275, 51, white, han, 'left', 1);
        s.line(x, 340, x + 853, 340, s.grad(x, 0, x + 853, 0, ice, ice + '00'), 2);
        // The prior leader loses the highlight as DeepSeek rises. No invented rank for ChatGPT.
        s.draw(
          () => {
            g.translate(x + 32 * lift, 498 + 231 * lift);
            s.word('ChatGPT', 0, 0, 109, '#e7e6ff', 'Arial', 'left', -3);
          },
          0.84 - 0.5 * lift - 0.78 * Math.sin(lift * Math.PI),
        );
        s.draw(
          () => {
            g.translate(x, 718 - 203 * lift);
            s.glow(288, -12, 430, blue, 0.38, 0.39);
            s.word('DeepSeek', 0, 0, 108 + lift * 27, white, 'Arial', 'left', -4);
            s.draw(() => s.word('01', 714, 0, 136, gold, condensed, 'left', 2, 191), ramp(lift, 0.85, 1));
            s.line(0, 109, 880 * lift, 109, s.grad(0, 0, 878, 0, blue, ice, '#8ae1ff00'), 4);
            s.spark(780, 101, gold, ramp(a, 2.46, 2.56) * (1 - ramp(a, 2.65, 3.6)));
          },
          out((a - 0.52) / 0.54),
        );
      },
      out(a / 0.4),
    );
    s.blade(a / 0.73, blue);
    s.flash(34.11, 0.24, 0.19, ice);
    s.dust(t, 'air', 0.42, ice, 66);
  } else {
    const u = (t - 36.61) / 2.32;
    s.frame('west', 1.037 + u * 0.194, 0.62, 0.46, -u * 46, 0);
    s.wash(s.grad(0, 0, 0, 954, '#04071b72', '#06112d26', '#02051579'));
    s.draw(
      () => {
        s.word('UNITED STATES', 92, 252, 118, white, condensed, 'left', 3);
        s.rect(98, 354, 331 * out(u * 3), 4, gold);
        s.word('美国区免费应用榜    /    2025.01', 98, 413, 37, white, han, 'left', 2);
      },
      out((u - 0.06) / 0.27),
    );
    s.blade(u * 3.12, gold, true, 0.48);
    s.wash(night, ramp(t, 38.41, 38.95));
  }
  s.shade();
}

function ambition(s: Stage) {
  const t = s.t;
  if (t < 42.48) {
    const a = t - 38.92,
      u = a / 3.56;
    s.frame('deepseek', 1.036 + 0.196 * u, 0.641, 0.388, 21 * u, 34 * u);
    s.glow(140 + 280 * u, 57, 480, '#fdebc2', 0.32 + 0.12 * Math.cos(u * 5));
    s.draw(
      () => {
        s.rect(126, 525, 89, 5, ice);
        s.word('DeepSeek', 116, 622, 117, white, condensed, 'left', 1);
        s.word('CNL    /    中单', 125, 741, 37, '#99dbff', han, 'left', 2);
      },
      ramp(a, 0.39, 1) * (1 - ramp(a, 2.97, 3.45)),
    );
    s.wash(night, 1 - ramp(a, 0, 0.42));
  } else if (t < 46.14) {
    const u = clamp((t - 42.48) / 3.66);
    s.frame('memory', 1.28 - 0.275 * (u * 0.56 + 0.44 * out(u)), 0.71, 0.726);
    s.glow(1500, 448, 429, '#fff0dd', 0.168 + 0.054 * u);
    s.glow(228, 201, 425, red, 0.16);
  } else if (t < 48) {
    const u = (t - 46.14) / 1.86;
    s.frame('deepseek', 1.45 + 0.18 * u, 0.638, 0.371, -78, 44);
    s.blade(u * 1.6, ice, false, 0.32);
    s.glow(447, 123, 988, '#edcb90', 0.19);
  } else if (t < 57.11) {
    s.frame('focus', 1.48 - 0.38 * out((t - 56) / 1.26), 0.534, 0.495);
    s.blade((t - 56) / 0.87, ice, true, 0.67);
    s.flash(56, 0.23, 0.47);
    s.wash(night, ramp(t, 56.55, 57.1));
  } else if (t < 60.9) {
    const u = (t - 57.11) / 3.8;
    s.frame('aisle', 1.22 - 0.206 * u, 0.621, 0.347, 0, 15 * u);
    s.wash(night, 1 - ramp(t, 57.11, 57.64));
    s.glow(114 + 102 * u, 49, 506, gold, 0.27);
    s.blade((u - 0.57) / 0.63, ice, false, 0.24);
  } else if (t < 65.17) {
    const u = (t - 60.9) / 4.27;
    s.frame('direct', 1.017 + 0.35 * u + 0.16 * ramp(u, 0.63, 1), 0.504, 0.412);
    s.glow(399, 176, 425, blue, 0.23);
    s.glow(1575, 214, 531, blue, 0.18);
    s.dust(t, 'paper', 0.51, ice, 62);
    s.wash(night, 0.56 * ramp(t, 64.69, 65.18));
  } else question(s, true);
  s.dust(t, 'air', 0.73, t < 47 ? gold : ice, 97);
  s.vignette(0.41);
  s.shade(746);
}

function ignition(s: Stage) {
  const a = s.t - 68;
  if (s.t < 70.89) {
    const u = clamp(a / 2.89);
    s.frame('stadium', 1.97 - 0.7 * out(u * 1.46) - 0.247 * u, 0.499, 0.45);
    shootingStars(s, a, 1.72);
    s.dust(s.t, 'paper', 1, gold, 141);
    s.glow(960, 566, 858, gold, 0.68 * (1 - out(u * 2)) + 0.1, 0.67);
    s.vignette(0.66);
    s.draw(
      () => {
        const x = out((a - 0.23) / 0.41);
        s.rect(0, 223, w, 533, s.grad(0, 223, 0, 756, '#02040a00', '#0106178c', '#02040a00'));
        s.word('5', 721 - (1 - x) * 232, 470, 251, white, condensed);
        s.word('V', 960, 469, 159, gold, condensed);
        s.word('5', 1199 + (1 - x) * 232, 470, 251, white, condensed);
        s.word('AI MOBA ARENA', 960, 669, 47, white, latin, 'center', 9);
      },
      ramp(a, 0.27, 0.67) * (1 - ramp(a, 2.47, 2.86)),
    );
    s.flash(68, 0.42, 0.96);
    s.shade();
  } else if (s.t < 73.01) lineup(s, 'AML', 70.89);
  else if (s.t < 75.33) lineup(s, 'CNL', 73.01);
  else if (s.t < 76.96) circuit(s, 75.33, 1.63);
  else poster(s, s.t - 76.96, false);
}

export function prologue(s: Stage) {
  const t = s.t;
  if (t < 12) launch(s);
  else if (t < 27.5) reign(s);
  else if (t < 38.92) crossing(s);
  else if (t < 68) ambition(s);
  else ignition(s);
}
