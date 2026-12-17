import {Frame, clamp, range, lerp, start, smooth, blue, red, gold, white, lanes, marks, names, TAU, rand} from './cut';
import type {Mark} from './river';

type Paint = string | CanvasGradient;
const ink = '#020711';
const leg = 'Rajdhani',
  big = 'Anton',
  cn = '"PingFang SC","Heiti SC","Noto Sans SC",sans-serif';
export function titles(g: CanvasRenderingContext2D, x: Frame, tracking: Mark[]) {
  const {s, t, name, u, len, hit, role} = x;
  const w = 1920,
    h = 1080;
  const auth = '#ffecca';
  function rect(x: number, y: number, w: number, h: number, c: Paint, a = 1) {
    g.save();
    g.globalAlpha *= clamp(a);
    g.fillStyle = c;
    g.fillRect(x, y, w, h);
    g.restore();
  }
  function tint(y: number, y2: number, c: string, opacity: number) {
    const grad = g.createLinearGradient(0, y, 0, y2);
    grad.addColorStop(0, c);
    grad.addColorStop(1, c + '00');
    rect(0, 0, w, h, grad, opacity);
  }
  function type(
    str: string,
    cx: number,
    cy: number,
    size: number,
    c: Paint,
    face = cn,
    tracking = 0,
    a = 1,
    anchor: CanvasTextAlign = 'center',
    shadow = false,
    limit = 1800,
    outline = false,
  ) {
    if (a <= 0 || size <= 0) return;
    g.save();
    g.globalAlpha *= clamp(a);
    g.font = (face === big ? '400 ' : face === cn ? '900 ' : '700 ') + size + 'px ' + face;
    g.textBaseline = 'middle';
    g.textAlign = anchor;
    g.letterSpacing = tracking + 'px';
    if (shadow) {
      g.shadowColor = '#000716e6';
      g.shadowBlur = 22;
      g.shadowOffsetY = 6;
    }
    g.fillStyle = c;
    g.strokeStyle = c;
    if (outline) {
      g.lineWidth = 2.5;
      g.strokeText(str, cx, cy, limit);
    } else {
      if (face === cn && size > 54) {
        g.lineWidth = size * 0.027;
        g.lineJoin = 'round';
        g.strokeText(str, cx, cy, limit);
        g.shadowBlur = 0;
        g.shadowOffsetY = 0;
      }
      g.fillText(str, cx, cy, limit);
    }
    g.restore();
  }
  function han(
    str: string,
    cx: number,
    cy: number,
    size: number,
    c: Paint = white,
    delay = 0,
    gap = 7,
    pace = 0.067,
    dir = 1,
  ) {
    const offset = ((str.length - 1) * (size + gap)) / 2;
    Array.from(str).forEach((letter, i) => {
      const r = start((s - delay - i * pace) / 0.56);
      const y = cy + dir * (1 - r) * size * 0.78;
      const xx = cx + (i * (size + gap) - offset) * (1.04 - 0.04 * r);
      g.save();
      g.translate(xx, y);
      g.transform(1, 0, -0.092, 1, 0, 0);
      g.scale(0.85 + 0.15 * r, 0.4 + r * 0.6);
      type(letter, 0, 0, size, c, cn, 0, r, 'center', true);
      g.restore();
    });
  }
  function line(cx: number, y: number, d: number, c: Paint = gold, a = 1) {
    const width = d * start(s / 0.6);
    rect(cx - width / 2, y - 1.5, width, 3, c, a);
    g.save();
    g.translate(cx, y);
    g.rotate(Math.PI / 4);
    rect(-7, -7, 14, 14, c, a);
    g.restore();
  }
  function foil(c: string, y: number, size: number) {
    const f = g.createLinearGradient(0, y - size * 0.53, 0, y + size * 0.53);
    for (const [a, col] of [
      [0, '#fffcec'],
      [0.34, '#fffbef'],
      [0.48, c],
      [0.51, c],
      [0.85, '#fffcea'],
      [1, c],
    ] as const)
      f.addColorStop(a, col);
    return f;
  }
  function strap(words: string, sub: string, col = gold, offset = 0) {
    tint(1080, 636, ink, 0.95);
    const v = start((s - offset) / 0.6);
    type(sub, 960, 824 + 18 * (1 - v), 29, col, leg, 7, v, 'center', true);
    han(words, 960, 913, 74, white, offset + 0.06, 3, 0.041);
  }
  function center(str: string, note: string, accent = gold) {
    rect(0, 0, w, h, ink, 0.46);
    const k = start(s / 0.48);
    type(note, 960, 346, 39, accent, leg, 7 + 12 * (1 - k), k, 'center', true);
    han(str, 960, 540, Math.min(223, 1510 / str.length), foil(accent, 540, 196), 0.03, 4, 0.062);
    line(960, 725, 630, accent, 0.85);
  }
  function banner(phrase: string, detail: string, color = white, side = 'left', delay = 0.04) {
    const a = side === 'left' ? 1 : -1,
      b = a === 1 ? 106 : 1814;
    const p = start((s - delay) / 0.52);
    const width = 1150;
    const shade = g.createLinearGradient(b - a * 152, 0, b + a * width, 0);
    shade.addColorStop(0, ink + 'fa');
    shade.addColorStop(0.39, ink + '96');
    shade.addColorStop(1, ink + '00');
    rect(0, 0, w, h, shade, 0.64);
    g.save();
    g.translate(b - a * 80 * (1 - p), 0);
    const align = a === 1 ? 'left' : 'right';
    rect(a === 1 ? 1 : -126, 722, 125 * p, 5, color);
    type(detail, 0, 776, 30, color, leg, 4, p, align, true);
    type(phrase, 0, 886, Math.min(105, 855 / phrase.length), white, cn, 2, p, align, true, 900);
    g.restore();
  }
  function timeArc(cx: number, cy: number, r: number, k: number, col: string) {
    g.save();
    g.lineWidth = 3;
    g.strokeStyle = col;
    g.beginPath();
    g.arc(cx, cy, r, -Math.PI / 2, TAU * k - Math.PI / 2);
    g.stroke();
    for (let i = 0; i < 60; i++) {
      g.save();
      g.translate(cx, cy);
      g.rotate((i * TAU) / 60);
      rect(-1, -r - 16, 2, i % 5 === 0 ? 12 : 5, col, i / 60 < k ? 1 : 0.23);
      g.restore();
    }
    g.restore();
  }
  function bands() {
    const n = 40;
    for (let i = -n; i <= n; i++) {
      const b = (0.26 + 0.74 * rand(i + 25 + Math.floor(t * 12))) * (0.31 + hit);
      rect(960 + 13 * i - 3, 833 - b * 21, 5, 2 + b * 42, i < 0 ? blue : gold, 0.56);
    }
  }
  // Lettering stays independent of the moving camera and its depth of field.
  if (x.map) {
    tint(0, 213, ink, 0.73);
    type('AI MOBA  /  5V5', 91, 78, 29, white, leg, 4, 0.92, 'left', true);
    type('战术演绎', 1824, 78, 24, auth, cn, 5, 0.95, 'right', true);
    const pick = name === 'choice' || name === 'bait' || name === 'replay' || name === 'vision';
    for (const m of tracking) {
      if (!pick || m.y < 172 || m.y > 790 || m.x < 165 || m.x > 1730) continue;
      const q = m.id === 2 ? blue : red;
      rect(m.x - 71, m.y - 22, 142, 44, ink, 0.82);
      rect(m.x - 71, m.y + 19, 142, 2, q);
      type(m.id === 2 ? 'DeepSeek' : 'Claude', m.x, m.y, 29, q, leg, 0, 1);
    }
  }
  switch (name) {
    case 'face':
    case 'vote': {
      const end = name === 'vote';
      const k = start(s / 0.53);
      const r = (end ? 0.85 : 1) * (1 + 0.076 * u + 0.22 * (1 - k) + 0.017 * hit);
      const y = end ? 701 : 525;
      if (end) {
        tint(1080, 405, ink, 0.97);
        tint(0, 218, ink, 0.7);
      } else rect(0, 0, w, h, ink, 0.46);
      const window = g.createLinearGradient(0, end ? 491 : 197, 0, end ? 1036 : 862);
      window.addColorStop(0, ink + '00');
      window.addColorStop(0.5, ink + 'a0');
      window.addColorStop(1, ink + '00');
      rect(0, 0, w, h, window, 0.84);
      g.save();
      g.translate(960, y);
      g.scale(r, r);
      for (let side of [-1, 1]) {
        const col = side < 0 ? blue : red;
        const word = side < 0 ? '国模' : '美模';
        const xx = side * (441 + 350 * (1 - k));
        for (let i = 2; i >= 1; i--)
          type(word, xx + side * i * 39 * (1 - k), 0, 242, col, cn, 4, (1 - k) * 0.4, 'center', false, 700, true);
        han(word, xx, 0, 241, foil(col, 0, 237), 0.012, 4, 0.042, side);
      }
      g.transform(1, 0, -0.11, 1, 0, 0);
      type('VS', 0, 4, 208, foil(gold, 0, 200), big, 4, start((s - 0.17) / 0.3), 'center', true);
      g.restore();
      type('AI MOBA ARENA', 960, end ? 91 : y - 231, 44, white, leg, 12 + 15 * (1 - k), k, 'center', true);
      line(960, y + (end ? 158 : 196), 946);
      if (end) {
        han('你站哪边？', 975, 949, 66, white, 1.15, 6, 0.07);
      } else {
        type('全华班     对阵     全美班', 960, y + 285, 46, white, cn, 10, start((s - 0.39) / 0.38), 'center', true);
      }
      break;
    }
    case 'ten': {
      rect(0, 0, w, h, ink, 0.43);
      let count = Math.min(10, 1 + Math.floor(s * 14));
      type(String(count).padStart(2, '0'), 960, 472, 510, foil(gold, 465, 475), big, 6, 1, 'center', true);
      strap('十个大模型', '5  /  5', gold, 0.39);
      break;
    }
    case 'cn':
    case 'us': {
      const k = name === 'cn' ? 0 : 1,
        c = k ? red : blue;
      const p = start(s / 0.69);
      tint(1080, 395, ink, 0.98);
      tint(0, 183, ink, 0.74);
      type(k ? 'AML' : 'CNL', 960, 112, 83, c, big, 6 + 16 * (1 - p), p, 'center', true);
      han(k ? '全美班' : '全华班', 960, 720, 164, foil(c, 720, 164), 0.26, 20, 0.08);
      line(960, 866, 1330, c, 0.87);
      names[k].forEach((n, i) => {
        let a = start((s - 0.85 - i * 0.28) / 0.67);
        const cx = 960 + (i - 2) * 290;
        type(n, cx, 943 + 75 * (1 - a), 54, white, big, 1, a, 'center', true);
        type(marks[i], cx, 999, 23, c, leg, 5, a, 'center', true);
      });
      break;
    }
    case 'question':
      center('自己写代码', '10  /  MODELS', blue);
      break;
    case 'pro':
      center('上场打职业', '5 V 5', gold);
      break;
    case 'blackout':
    case 'fail': {
      const fail = name === 'fail';
      rect(0, 0, w, h, ink, fail ? 0.8 : 0.56);
      const p = start((s - 0.08) / 0.42);
      if (!fail) {
        type('AI MOBA ARENA', 960, 520, 173, white, big, 6 + 23 * (1 - p), p, 'center', true);
        line(960, 677, 790);
      } else {
        const rewind = Math.pow(u, 2.1);
        g.save();
        g.translate(960, 533);
        g.rotate(-TAU * (u * 0.27 + rewind * 0.34));
        const radius = 395 + 46 * (1 - p) + 242 * rewind;
        for (let i = 0; i < 120; i++) {
          g.rotate(TAU / 120);
          const accent = i % 5 === 0;
          const active = i / 120 < 1 - u;
          rect(-2, radius, accent ? 5 : 2, accent ? 44 : 14, active ? gold : blue, active ? 0.84 : 0.39);
        }
        for (let i = 0; i < 3; i++) {
          g.beginPath();
          const a = TAU * (i / 3 - rewind * 0.24);
          g.arc(0, 0, radius - 27, a, a + TAU * 0.25);
          g.lineWidth = i === 1 ? 6 : 3;
          g.strokeStyle = i === 1 ? gold : '#87ceff96';
          g.stroke();
        }
        g.restore();
        const span = 1 + u * 0.14;
        g.save();
        g.translate(960, 525);
        g.scale(span, span);
        type('再来一次', 0, 0, 128, white, cn, 9 + 13 * (1 - p), p, 'center', true);
        rect(301, -65, 10, 130, gold, Math.cos(s * 9) > 0.01 ? 1 : 0);
        g.restore();
        for (let j = 0; j < 5; j++) {
          const v = (u * 3.2 + j * 0.2) % 1;
          g.beginPath();
          g.moveTo(1040 - v * 142, 656);
          g.lineTo(1015 - v * 142, 678);
          g.lineTo(1040 - v * 142, 700);
          g.strokeStyle = gold;
          g.lineWidth = 7;
          g.globalAlpha = Math.sin(v * Math.PI);
          g.stroke();
        }
        g.globalAlpha = 1;
      }
      break;
    }
    case 'source':
    case 'patch': {
      const patch = name === 'patch';
      rect(0, 0, w, h, ink, 0.67);
      g.save();
      g.translate(960, 540);
      g.transform(1, -0.045, -0.04, 1, 0, 0);
      const lines = patch
        ? ['if (enemy.visible) {', '    chase(enemy);', '    scout(river);', '    waitFor(team);', '}']
        : ['observe(vision)', 'chooseTarget()', 'sendSignal()', 'move(position)', 'onTick(obs)'];
      for (let i = -6; i <= 6; i++) {
        const str = lines[(i + 10) % 5],
          a = i * 138 + ((s * 119) % 138);
        type(str, 0, a, 123, i % 3 ? blue : gold, 'monospace', 2, 0.125, 'center', false, 1800, true);
      }
      g.restore();
      if (patch) {
        type('模型复盘    /    自主改写', 960, 214, 39, gold, cn, 5, 1, 'center', true);
        const k = start(s / 0.39),
          exit = smooth((s - 2.24) / 0.65);
        const y = 477 - 60 * exit;
        type('追击', 960, y, 145, white, cn, 12, k * (1 - 0.77 * exit), 'center', true);
        rect(740, y - 5, 440 * start((s - 1.07) / 0.71), 10, red);
        if (s > 2.27) {
          const i = start((s - 2.27) / 0.58);
          type('先探视野，再等队友', 960, 616 + 49 * (1 - i), 113, foil(gold, 618, 118), cn, 6, i, 'center', true);
          const q = start((s - 4.27) / 0.43);
          type(q > 0.8 ? '策略已更新' : '修改策略', 960, 814, 43, q > 0.8 ? blue : white, cn, 4, i, 'center', true);
          rect(663, 860, 594, 4, white, 0.34);
          rect(663, 860, 594 * range(s, 2.66, 4.57), 4, blue);
        }
      } else {
        type('01    /    TRAINING', 960, 303, 39, blue, leg, 9, 1, 'center', true);
        han('十个独立席位', 960, 483, 142, white, 0.07, 7, 0.057);
        han('各写各的策略', 960, 675, 68, gold, 0.81, 6, 0.058);
        bands();
      }
      break;
    }
    case 'draft': {
      rect(0, 0, w, h, ink, 0.47);
      const sets = [
        {txt: '禁用', en: 'BAN', a: 0, c: red},
        {txt: '选择', en: 'PICK', a: 2.9, c: blue},
      ];

      type('02   /   DRAFT', 960, 149, 39, gold, leg, 8, 1, 'center', true);
      type('教练征召', 960, 302, 106, white, cn, 8, 1, 'center', true);
      sets.forEach(({txt, en, a, c}, row) => {
        const y = 544 + row * 240;
        type(en, 219, y - 24, 67, c, big, 3, 1, 'left', true);
        type(txt, 219, y + 48, 29, white, cn, 11, 1, 'left', true);
        for (let i = 0; i < 10; i++) {
          const cx = 477 + i * 132;
          const v = start((s - a - 0.203 * i) / 0.44);
          g.save();
          g.translate(cx, y);
          g.transform(0.96, 0, -0.13, 1, 0, 0);
          rect(-54, -76, 108, 152, ink, 0.83);
          rect(-54, 76, 108, 3, c, 0.85);
          g.scale(Math.max(0.002, Math.abs(Math.cos(v * Math.PI))), 1);
          if (v > 0.5) {
            rect(-54, -76, 108, 152, c, 0.2);
            type(String(i + 1).padStart(2, '0'), 0, 0, 56, white, big, 2, v, 'center', true);
            if (row === 0) {
              g.rotate(0.61);
              rect(-3, -88, 6, 176, c);
            }
          } else {
            type('·', 0, 0, 58, c, leg, 0, 1);
          }
          g.restore();
        }
      });
      break;
    }
    case 'lock': {
      const k = 1 - start(s / 1.21);
      for (const side of [-1, 1]) {
        for (let i = 0; i < 5; i++) {
          rect(960 + side * (32 + 190 * i + 620 * k) - 46, 30, 92, 1020, side === 1 ? red : blue, 0.085);
        }
      }
      center('教练离场', 'LOCK  IN', gold);
      break;
    }
    case 'role': {
      const p = start(s / 0.57),
        v = start((s - 0.16) / 0.57);
      tint(1080, 428, ink, 0.96);
      tint(0, 317, ink, 0.65);
      type('0' + (role + 1) + '   /   ' + marks[role], 960, 107, 42, gold, leg, 6 + 11 * (1 - p), p, 'center', true);
      for (const side of [-1, 1]) {
        const k = side > 0 ? 1 : 0,
          c = k ? red : blue;
        const cy = 790;
        const cx = 960 + side * (467 + 365 * (1 - v));
        const nm = names[k][role];
        type(nm, cx, cy, 145, white, big, 1, v, 'center', true, 637);
        rect(cx - 195, 899, 390, 5, c, v);
        type(k ? '全美班' : '全华班', cx, 953, 34, c, cn, 9, v, 'center', true);
      }
      han(lanes[role], 960, 764, 75, gold, 0.06, 2, 0.035);
      type('VS', 960, 873, 72, white, big, 0, p, 'center', true);
      break;
    }
    case 'drop': {
      rect(0, 0, w, h, ink, 0.3);
      type('5 V 5', 960, 519, 275, white, big, 9 + 20 * u, start(s / 0.53), 'center', true);
      break;
    }
    case 'bait':
      banner('只看到一个人', '河道   /   己方视野', blue);
      break;
    case 'choice': {
      rect(0, 0, w, h, ink, 0.36);
      timeArc(1440, 508, 189, 1 - u, gold);
      type('追？', 1474, 511, 118, white, cn, 6, 1, 'center', true);
      type((len - s).toFixed(2), 1440, 771, 52, gold, leg, 4, 1, 'center', true);
      break;
    }
    case 'ambush': {
      const n = Math.min(5, 1 + Math.floor(s / 0.16));
      type('1', 155, 206, 125, blue, big, 0, 1, 'left', true);
      type('V', 237, 211, 70, white, big, 0, 1, 'left', true);
      type(String(n), 297, 206, 125, red, big, 0, 1, 'left', true);
      if (s < 4.31) strap('还有四个，在等你', 'AMBUSH', red, 0.54);
      break;
    }
    case 'rewind': {
      for (let j = 0; j < 32; j++) {
        const y = rand(j * 3 + x.f) * 1080;
        rect(rand(x.f + j) * 1140, y, 130 + rand(j) * 600, 2, blue, 0.38);
      }
      rect(0, 0, w, h, ink, 0.38);
      const p = smooth(u);
      type('REWIND', 960, 384, 46, gold, leg, 16, 1, 'center', true);
      const zero = Math.round(268 * (1 - p));
      type(
        '−  ' + String(Math.floor(zero / 20)).padStart(2, '0') + ' : ' + String(zero % 20).padStart(2, '0'),
        960,
        568,
        194,
        white,
        big,
        5,
        1,
        'center',
        true,
      );
      for (let j = 0; j < 120; j++) {
        const d = j / 119;
        rect(284 + 1352 * d, 770, 3, j % 10 ? 15 : 33, d > 1 - p ? gold : white, 0.91);
      }
      break;
    }
    case 'replay':
      banner('同一条河', '再试一次   /   新策略', gold);
      break;
    case 'vision':
      banner('先探视野', '01    /    SCOUT', blue);
      break;
    case 'rally':
      banner('五人集合', '02    /    REGROUP', blue);
      break;
    case 'empty': {
      const p = start(s / 0.66);
      const cy = 492;
      rect(0, 0, w, h, ink, 0.38 * p);
      type('人呢？', 988, cy, 172, white, cn, 7, p, 'center', true);
      type('目标消失', 960, 661, 41, gold, cn, 12, p, 'center', true);
      break;
    }
    case 'flank':
      banner('对手绕了下路', '另一侧   /   全美班', red);
      break;
    case 'home': {
      banner('直奔主堡', '高地告急', red);
      for (let j = 0; j < 3; j++) rect(0, 957 + j * 16, 1920, 2, red, Math.sin(s * 7 + j) * 0.32 + 0.33);
      break;
    }
    case 'other':
    case 'also': {
      const left = name === 'other',
        c = left ? blue : red;
      const center = left ? 1410 : 512;
      const shade = g.createLinearGradient(left ? 829 : 1091, 0, left ? 1780 : 140, 0);
      shade.addColorStop(0, ink + '00');
      shade.addColorStop(0.74, ink + 'ac');
      rect(0, 0, w, h, shade);
      type(
        left ? 'CNL    /    DEEPSEEK' : 'AML    /    CLAUDE',
        center,
        378,
        39,
        c,
        leg,
        5,
        start(s / 0.55),
        'center',
        true,
      );
      han(left ? '你改了代码' : '对面也改了', center, 535, 121, foil(c, 535, 121), 0.09, 4, 0.073);
      line(center, 665, 494, c);
      break;
    }
    case 'return':
      banner('回防！', '全华班   /   五人回撤', blue);
      break;
    case 'contact': {
      if (s < 2.6) strap('谁先一步？', '5 V 5', gold, 0.29);
      break;
    }
    case 'forge': {
      strap('每一局，都是新对手', 'AI  MOBA  ARENA', gold, 0.2);
      break;
    }
    case 'brand': {
      tint(1080, 263, ink, 0.97);
      const v = start(s / 0.52);
      const fade = start((s - 0.18) / 0.52);
      type('AI MOBA ARENA', 960, 713, 189, foil(gold, 709, 200), big, 5 + 31 * (1 - v), v, 'center', true);
      line(960, 865, 1215, gold, fade);
      han('大模型自进化竞技场', 960, 949, 44, white, 0.42, 12, 0.041);
      break;
    }
  }
  const flash = 1 - range(s, 0, 0.157);
  const dark = ['blackout', 'fail', 'other', 'choice'].includes(name);
  if (name === 'rewind') rect(0, 0, w, h, blue, 0.15 * flash);
  if (dark) rect(0, 0, w, h, '#000', flash * 0.9);
  else if (t > 0.45) rect(0, 0, w, h, auth, flash * flash * 0.27);
  if (s > len - 0.215 && name !== 'brand') {
    const p = range(s, len - 0.215, len);
    const dir = x.i % 2 ? 1 : -1;
    g.save();
    g.translate(960, 540);
    g.transform(dir, 0, -0.28 * dir, 1, 0, 0);
    const left = lerp(-1680, 1490, p);
    for (let j = 0; j < 4; j++)
      rect(
        left - 140 * j,
        -550,
        j === 0 ? 86 : 8,
        1100,
        j === 1 ? white : j === 2 ? gold : x.i % 2 ? blue : red,
        0.61 - 0.1 * j,
      );
    g.restore();
  }
  if (t >= 148.83 || t < 0.12) rect(0, 0, w, h, '#000', Math.max(1 - range(t, 0, 0.12), range(t, 148.83, 149.78)));
}
