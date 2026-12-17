import {useLayoutEffect, useRef} from 'react';
import {AbsoluteFill, OffthreadVideo, staticFile, useCurrentFrame} from 'remotion';
import {RIFT_MAP_SPEC as spec} from '../../../packages/protocol/src/map-spec';
import {clamp, smooth, start, TAU, lanes} from './cut';

type Player = [hp: number, x: number, y: number, screenX: number, screenY: number];
type Moment = [tick: number, players: Player[], objectives: number[]];
type Event = {f: number; who: string; target: string; kind: string};
export type Take = {
  key: 'burst' | 'turn' | 'steal' | 'raid' | 'siege';
  from: number;
  players: string[];
  ledger: Moment[];
  news: Event[];
};
const ice = '#86dcff',
  fire = '#ff8071',
  gold = '#ffde93',
  white = '#fcfaff',
  ink = '#020716';
const cn = '"PingFang SC","Noto Sans SC",sans-serif',
  latin = 'Rajdhani',
  face = 'Anton';
const sideColor = (i: number) => (i < 5 ? ice : fire);
const id = (s: string) => (s[0] === 'B' ? 0 : 5) + Number(s[1]) - 1;
const indexOf = (take: Take, f: number) => {
  switch (take.key) {
    case 'burst':
      return f < 205 ? 3 : f < 453 ? 6 : 8;
    case 'turn':
      return f < 184 ? 6 : f < 380 ? 5 : 7;
    case 'steal':
      return f < 665 ? 6 : 0;
    case 'raid':
      return f < 248 ? 1 : f < 345 ? 2 : 0;
    case 'siege':
      return f < 93 ? 2 : f < 311 ? 0 : 3;
  }
};
const clock = (t: number) =>
  [Math.floor(t / 1200), Math.floor(t / 20) % 60].map((n) => String(n).padStart(2, '0')).join(':');
function camera(take: Take, f: number) {
  const {ledger, news} = take;
  const age = f - news.reduce((a, b) => (f >= b.f ? b.f : a), -900);
  const power = Math.min(...news.map((k) => Math.abs(k.f - f)));
  const dolly = 0.25 * (1 - smooth((power - 12) / 74));
  const cut = start(f / 36),
    exit = smooth((f - ledger.length + 65) / 65);
  const xtra = take.key === 'burst' ? 0.1 : take.key === 'steal' ? 0.16 : take.key === 'siege' ? 0.09 : 0.03;
  const zoom = 1.24 + xtra + 0.18 * cut + dolly + 0.06 * Math.exp(-age / 5) - 0.16 * exit;
  let ax = 0,
    ay = 0,
    sum = 0;
  for (let d = -26; d <= 26; d += 2) {
    const n = Math.max(0, Math.min(ledger.length - 1, f + d));
    const [hp, , , px, py] = ledger[n][1][indexOf(take, n)];
    const w = (27 - Math.abs(d)) * (hp ? 0.82 : 0.3);
    const v = px < 70 || px > 1850 || py < 65 || py > 1010 ? 0 : 1;
    ax += w * (px - 960) * v;
    ay += w * (py - 540) * v;
    sum += w;
  }
  const dx = (ax / sum) * 0.55,
    dy = (ay / sum) * 0.48;
  const safe = (a: number, r: number) => Math.max(-r * (zoom - 1) + 4, Math.min(r * (zoom - 1) - 4, a));
  const tx = safe(-dx * zoom + Math.sin(age * 1.5) * 12 * Math.exp(-age / 4), 960);
  const ty = safe(-dy * zoom + 34 + Math.cos(age * 1.2) * 9 * Math.exp(-age / 5), 540);
  return {zoom, tx, ty, age};
}
function overlay(g: CanvasRenderingContext2D, take: Take, f: number) {
  const {ledger, news, key, players} = take;
  const [tick, team, hp] = ledger[f];
  const {zoom, tx, ty, age} = camera(take, f);
  const cnLeft = players[0] === 'GLM';
  const active = indexOf(take, f);
  const margin = 54;
  g.clearRect(0, 0, 1920, 1080);
  function rect(x: number, y: number, w: number, h: number, c: string | CanvasGradient, a = 1) {
    g.save();
    g.globalAlpha *= clamp(a);
    g.fillStyle = c;
    g.fillRect(x, y, w, h);
    g.restore();
  }
  function label(
    t: string,
    x: number,
    y: number,
    size: number,
    c: string,
    font = cn,
    align: CanvasTextAlign = 'center',
    space = 0,
    limit = 1750,
  ) {
    g.save();
    g.fillStyle = c;
    g.font = (font === face ? '400 ' : '700 ') + size + 'px ' + font;
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.letterSpacing = space + 'px';
    g.shadowBlur = 8;
    g.shadowOffsetY = 2;
    g.shadowColor = '#01091daa';
    g.fillText(t, x, y, limit);
    g.restore();
  }
  function fade(x: number, y: number, X: number, Y: number, a: string, b: string) {
    const grad = g.createLinearGradient(x, y, X, Y);
    grad.addColorStop(0, a);
    grad.addColorStop(1, b);
    return grad;
  }
  function box(x: number, y: number, w: number, h: number, c: string, a = 1, cut = 12) {
    g.save();
    g.globalAlpha *= clamp(a);
    g.fillStyle = c;
    g.beginPath();
    g.moveTo(x + cut, y);
    g.lineTo(x + w, y);
    g.lineTo(x + w - cut, y + h);
    g.lineTo(x, y + h);
    g.closePath();
    g.fill();
    g.restore();
  }
  function line(x: number, y: number, x2: number, y2: number, c: string, width = 2) {
    g.strokeStyle = c;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x2, y2);
    g.stroke();
  }
  rect(0, 0, 1920, 295, fade(0, 0, 0, 295, '#000517cc', '#00051700'));
  rect(0, 750, 1920, 330, fade(0, 1080, 0, 750, '#000516d6', '#00051600'));
  for (const s of [0, 1]) {
    const home = (s === 0) === cnLeft,
      col = s ? fire : ice,
      sign = s ? 1 : -1;
    const x = 960 + sign * 254;
    box(x - 163, 30, 326, 83, s ? '#5b1626' : '#062963', 0.95, 16);
    box(x - 160, 109, 313, 4, col, 0.95, 1);
    label(home ? '全华班' : '全美班', x + sign * 46, 73, 40, white, cn, 'center', 5);
    label(home ? 'CNL' : 'AML', x - sign * 85, 74, 36, col, face, 'center', 1);
    rect(s ? 1610 : 0, 213, 310, 655, fade(s ? 1920 : 0, 0, s ? 1610 : 310, 0, '#00051461', '#00051500'));
    for (let i = 0; i < 5; i++) {
      const j = s * 5 + i,
        hp = team[j][0] * 0.001,
        prev = ledger[Math.max(0, f - 15)][1][j][0] * 0.001;
      const hot = j === active,
        x = s ? 1691 : 38,
        y = 337 + 76 * i;
      if (hot) {
        rect(x - 4, y - 3, 201, 71, col, 0.7);
      }
      rect(x, y, 193, 65, ink, hot ? 0.98 : hp ? 0.83 : 0.68);
      rect(x, y + 60, 193, 5, '#26364c');
      rect(x, y + 60, 193 * prev, 5, white, 0.85);
      rect(x, y + 60, 193 * hp, 5, col);
      label(players[j], x + 14, y + 30, players[j].length > 6 ? 28 : 31, hp ? white : '#9ea6b3', latin, 'left', 0, 125);
      if (hp) label(String(Math.max(1, Math.round(hp * 100))), x + 181, y + 30, 24, col, latin, 'right');
      else {
        line(x + 156, y + 21, x + 174, y + 39, '#acb7c7', 3);
        line(x + 174, y + 21, x + 156, y + 39, '#acb7c7', 3);
      }
    }
  }
  box(840, 24, 240, 96, '#061022', 0.99, 18);
  line(859, 24, 1080, 24, gold, 3);
  line(840, 120, 1062, 120, gold, 2);
  label(clock(tick), 960, 74, 55, white, face, 'center', 2);
  const number = {burst: '01', turn: '02', steal: '03', raid: '04', siege: '05'}[key];
  rect(margin, 47, 5, 65, gold);
  label('ARENA   /   ' + number, margin + 19, 57, 28, gold, latin, 'left', 3);
  label('实战回放', margin + 18, 96, 31, white, cn, 'left', 4);
  const slot = key === 'steal' ? '大龙争夺' : key === 'burst' ? '河道交锋' : key === 'turn' ? '龙坑团战' : '高地攻防';
  label(slot, 1866, 67, 33, white, cn, 'right', 3);
  label('AI  MOBA  ARENA', 1866, 103, 23, gold, latin, 'right', 4);
  // Mounted focus bar and the position of the player, both taken from the same replay tick.
  const focus = key === 'burst' && f <= 276 ? 3 : active;
  const obj = key === 'steal' && f < 523;
  const hpRatio = obj ? hp[0] / ledger[0][2][0] : team[focus][0] / 1000;
  const pct = team[focus][0] > 0 ? Math.max(1, Math.round(hpRatio * 100)) : 0;
  const color = obj ? gold : sideColor(focus);
  const title = obj ? '大龙' : players[focus];
  const status = obj ? String(hp[0]) : String(pct) + '%';
  box(744, 139, 432, 65, ink, 0.91, 11);
  label(title, 777, 169, obj ? 31 : 35, color, obj ? cn : latin, 'left', 0.6);
  label(obj ? '剩余生命' : '生命值', 996, 169, 22, '#d7dce7');
  label(status, 1146, 170, 35, white, latin, 'right');
  rect(750, 201, 409, 6, '#1a2436');
  rect(750, 201, 409 * clamp(hpRatio), 6, color);
  let track = active;
  if (key === 'burst' && f < 197) track = 3;
  const [alive, , , px, py] = team[track];
  const xx = 960 + (px - 960) * zoom + tx,
    yy = 540 + (py - 540) * zoom + ty;
  if (alive && xx > 305 && xx < 1590 && yy > 293 && yy < 815) {
    g.save();
    g.translate(xx, yy);
    g.scale(1, 0.62);
    const r = 70 + 3 * Math.sin(0.18 * f),
      tint = sideColor(track);
    for (let j = 0; j < 4; j++) {
      g.beginPath();
      g.arc(0, 0, r, 0.024 * f + (j * TAU) / 4, 0.024 * f + ((j + 0.56) * TAU) / 4);
      g.lineWidth = 5;
      g.strokeStyle = tint;
      g.stroke();
    }
    g.restore();
    const stemX = xx + (xx > 960 ? 120 : -120);
    line(xx + (xx > 960 ? 34 : -34), yy - 58, stemX, yy - 141, sideColor(track), 3);
    const center = stemX + (xx > 960 ? 61 : -61);
    box(center - 86, yy - 181, 172, 49, ink, 0.9, 8);
    label(players[track], center, yy - 155, 31, sideColor(track), latin, 'center', 0, 147);
  }
  // Teamfight feed stays aligned to the actual killer and slain player, even after a side swap.
  const recent = news
    .filter((e) => f >= e.f + 3 && f - e.f < 192)
    .reverse()
    .slice(0, 3);
  recent.forEach(({who, target, f: at}, j) => {
    const x = 1698 + 340 * (1 - start((f - at - 2) / 15));
    const y = 184 + j * 47;
    const epic = target === 'baron';
    const w = id(who),
      v = id(target);
    g.save();
    g.globalAlpha = clamp((at + 192 - f) / 18);
    box(x - 165, y - 22, 332, 43, ink, 0.92, 7);
    label(players[w], x - 26, y, 29, sideColor(w), latin, 'right', 0, 120);
    label(epic ? '抢下' : '击杀', x + 7, y, 19, gold);
    label(
      epic ? '大龙' : players[v],
      x + 41,
      y,
      epic ? 23 : 29,
      epic ? gold : sideColor(v),
      epic ? cn : latin,
      'left',
      0,
      114,
    );
    g.restore();
  });
  const job =
    key === 'burst' && f > 208 && f < 453
      ? '0.25 秒击杀'
      : key === 'turn' && f > 708
        ? '连续双杀'
        : key === 'steal' && f > 410 && f < 662
          ? '惩戒抢下大龙'
          : key === 'raid' && f > 415
            ? '全美班连取三人'
            : key === 'siege' && f > 967
              ? '连斩三人'
              : '导播追踪';
  box(47, 868, 380, 146, ink, 0.91, 18);
  rect(69, 884, 4, 107, sideColor(active));
  label(players[active], 92, 918, 54, white, face, 'left', 1, 224);
  label(lanes[active % 5], 391, 916, 28, sideColor(active), cn, 'right', 2);
  label(job, 92, 977, 29, gold, cn, 'left', 3);
  // The minimap uses the arena's authoritative path geometry and all ten live positions.
  const size = 228,
    left = 1632,
    top = 802;
  rect(left - 4, top - 4, size + 8, size + 8, '#adc1da', 0.5);
  rect(left, top, size, size, '#041025', 0.93);
  function region(points: readonly {x: number; y: number}[], color: string) {
    g.beginPath();
    points.forEach((p, i) => {
      const x = left + (size * p.x) / spec.width,
        y = top + size - (size * p.y) / spec.height;
      if (!i) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.closePath();
    g.fillStyle = color;
    g.fill();
  }
  region(spec.lowland.polygon, '#10293a');
  region(spec.river.polygon, '#12607d');
  for (const patch of spec.brushes) region(patch.polygon, '#205b52');
  for (const rock of spec.obstacles) region(rock.polygon, '#264359');
  for (const pit of Object.values(spec.pits)) {
    g.beginPath();
    g.arc(
      left + (size * pit.center.x) / spec.width,
      top + size - (size * pit.center.y) / spec.height,
      (size * pit.radius) / spec.width,
      0,
      TAU,
    );
    g.strokeStyle = '#9cc0cd';
    g.lineWidth = 1.3;
    g.stroke();
  }
  for (const lane of Object.values(spec.lanes)) {
    g.beginPath();
    lane.waypoints.forEach((p, i) => {
      const x = left + (size * p.x) / spec.width,
        y = top + size - (size * p.y) / spec.height;
      if (!i) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.lineWidth = 5;
    g.strokeStyle = '#55748e';
    g.stroke();
  }
  team.forEach(([a, x, y], j) => {
    if (!a) return;
    const cx = left + (x * size) / 1000,
      cy = top + size - (y * size) / 1000;
    g.fillStyle = sideColor(j);
    g.strokeStyle = j === active ? '#fff' : '#000b';
    g.lineWidth = j === active ? 3 : 1.5;
    g.beginPath();
    g.arc(cx, cy, j === active ? 9 : 6, 0, TAU);
    g.fill();
    g.stroke();
  });
  rect(0, 0, 1920, 1080, white, 0.145 * clamp(1 - age / 8) ** 2);
}
export function LiveGame({take}: {take: Take}) {
  const f = useCurrentFrame(),
    ref = useRef<HTMLCanvasElement>(null);
  const {zoom, tx, ty} = camera(take, f);
  useLayoutEffect(() => overlay(ref.current!.getContext('2d')!, take, f), [take, f]);
  return (
    <AbsoluteFill style={{overflow: 'hidden'}}>
      <OffthreadVideo
        src={staticFile(take.key + '.mp4')}
        muted
        style={{
          width: 1920,
          height: 1080,
          transform: 'translate(' + tx + 'px,' + ty + 'px) scale(' + zoom + ')',
          filter: 'contrast(1.055) saturate(1.12)',
        }}
      />
      <canvas ref={ref} width={1920} height={1080} style={{position: 'absolute', inset: 0}} />
    </AbsoluteFill>
  );
}
