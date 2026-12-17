import {AbsoluteFill, OffthreadVideo, staticFile, useCurrentFrame} from 'remotion';
import {RIFT_MAP_SPEC as spec} from '../../../packages/protocol/src/map-spec';
import {
  Stage,
  Take,
  Actor,
  clamp,
  gold,
  white,
  ice,
  w,
  h,
  condensed,
  latin,
  han,
  team,
  role,
  tau,
  out,
  ramp,
} from './stage';

const clock = (t: number) =>
  String(Math.floor(t / 1200)).padStart(2, '0') + ':' + String(Math.floor(t / 20) % 60).padStart(2, '0');
const cut = (take: Take, f: number) => {
  // The centre follows a window of actual projected coordinates. Using the same
  // filtered samples on each worker avoids drift at a rendering chunk boundary.
  const current = take.ledger[f][1],
    last = take.ledger.length;
  const duel = ['gemini', 'glm', 'seed', 'claude', 'deepseek', 'edge', 'rival', 'mid'].includes(take.key);
  const nearest = Math.min(...take.news.map((n) => Math.abs(n.f - f)));
  let x = 0,
    y = 0,
    total = 0;
  for (let i = -13; i <= 13; i++) {
    const pop = take.ledger[clamp(f + i, 0, last - 1)][1];
    const focus = pop[take.seat],
      opponent = pop[take.news.at(-1)!.target];
    const scale = 14 - Math.abs(i),
      p = duel ? 0.4 : 0.0;
    x += scale * (focus[3] * (1 - p) + (opponent?.[3] ?? 0) * p);
    y += scale * (focus[4] * (1 - p) + (opponent?.[4] ?? 0) * p);
    total += scale;
  }
  x /= total;
  y /= total;
  const u = f / last;
  const base = duel ? 1.9 : take.key === 'grok' ? 1.75 : take.key === 'comeback' ? 1.3 : 1.49;
  const zoom = base + 0.15 * ramp(u, 0.03, 0.86) + 0.08 * (1 - ramp(nearest, 0, 25)) + 0.07 * (1 - out(f / 19));
  const power = clamp(1 - nearest / 10);
  const off = take.key === 'comeback' ? 0.48 + 0.47 * ramp(u, 0.13, 0.49) : duel ? 1 : 0.81;
  const tx = clamp((960 - x) * zoom * off + Math.sin(f * 2.79) * power * 7, -949 * (zoom - 1), 949 * (zoom - 1));
  const ty = clamp(
    (540 - y) * zoom * off + 34 + Math.cos(f * 2.29) * power * 5,
    -535 * (zoom - 1),
    535 * (zoom - 1),
  );
  const anchor = (state: Actor) => [960 + (state[3] - 960) * zoom + tx, 540 + (state[4] - 540) * zoom + ty];
  return {zoom, tx, ty, point: anchor(current[take.seat]), power};
};
export function GamePlate({take}: {take: Take}) {
  const f = useCurrentFrame(),
    {zoom, tx, ty} = cut(take, f);
  return (
    <AbsoluteFill style={{overflow: 'hidden'}}>
      <OffthreadVideo
        muted
        trimBefore={take.trim}
        src={staticFile('battle/' + take.key + '.mp4')}
        style={{
          width: w,
          height: h,
          transform: 'translate(' + tx + 'px,' + ty + 'px) scale(' + zoom + ')',
          filter: 'saturate(1.21) contrast(1.075) brightness(1.025)',
        }}
      />
    </AbsoluteFill>
  );
}

function radar(s: Stage, actors: Actor[], focus: number) {
  const g = s.g,
    n = 172,
    x = 1704,
    y = 810,
    project = (p: {x: number; y: number}): [number, number] => [
      x + (n * p.x) / spec.width,
      y + n - (n * p.y) / spec.height,
    ];
  s.draw(() => {
    s.rect(x - 5, y - 5, n + 10, n + 10, '#01091ddb');
    s.rect(x, y, n, n, '#061527');
    const region = (a: ReadonlyArray<{x: number; y: number}>, color: string) => s.paint(a.map(project), color);
    region(spec.lowland.polygon, '#123548');
    region(spec.river.polygon, '#17759d');
    for (const rock of spec.obstacles) region(rock.polygon, '#364e5c');
    for (const b of spec.brushes) region(b.polygon, '#2b584b');
    for (const lane of Object.values(spec.lanes)) {
      g.beginPath();
      lane.waypoints.forEach((p, i) => {
        const [a, b] = project(p);
        if (i) g.lineTo(a, b);
        else g.moveTo(a, b);
      });
      g.lineWidth = 4;
      g.strokeStyle = '#8fb3c580';
      g.stroke();
    }
    for (const pit of Object.values(spec.pits)) {
      const [a, b] = project(pit.center);
      g.beginPath();
      g.arc(a, b, (n * pit.radius) / spec.width, 0, tau);
      g.strokeStyle = ice;
      g.lineWidth = 1.3;
      g.stroke();
    }
    const point = (p: Actor, i: number) => {
      if (!p[0]) return;
      const a = x + p[1] * n * 0.001,
        b = y + (1 - p[2] * 0.001) * n;
      g.beginPath();
      g.arc(a, b, focus === i ? 6 : 4, 0, tau);
      g.fillStyle = i === focus ? gold : i < 5 ? '#69d9ff' : '#ff797b';
      g.fill();
      g.lineWidth = i === focus ? 1.8 : 1;
      g.strokeStyle = i === focus ? white : '#01061f';
      g.stroke();
      if (focus === i) {
        g.beginPath();
        g.arc(a, b, 9 + 8 * ((s.t * 1.7) % 1), 0, tau);
        g.strokeStyle = '#ffe9b686';
        g.stroke();
      }
    };
    actors.forEach(point);
    point(actors[focus], focus);
    s.line(x, y, x + n, y, '#ffe7a88a', 2);
    s.line(x, y + n, x + n, y + n, '#e7f5ff4d', 1);
  }, 0.93);
}

const phrases: Record<string, [string, string]> = {
  gemini: ['单杀', 'SOLO KILL'],
  glm: ['单杀', 'SOLO KILL'],
  mid: ['单杀', 'SOLO KILL'],
  claude: ['单杀', 'SOLO KILL'],
  deepseek: ['单杀', 'SOLO KILL'],
  seed: ['辅助单杀', 'SOLO KILL'],
  muse: ['五次助攻', '5 ASSISTS'],
  grok: ['惩戒抢龙', 'BARON STEAL'],
  qwen: ['三杀', 'TRIPLE KILL'],
  strike: ['三杀', 'TRIPLE KILL'],
  comeback: ['双杀', 'DOUBLE KILL'],
  kimi: ['四杀', 'QUADRA KILL'],
  reign: ['四杀', 'QUADRA KILL'],
  edge: ['残血单杀', 'SOLO KILL'],
  burst: ['三杀', 'TRIPLE KILL'],
  answer: ['双杀', 'DOUBLE KILL'],
  rival: ['单杀', 'SOLO KILL'],
};
export function gameGraphics(s: Stage, take: Take) {
  const f = s.f - take.from,
    g = s.g,
    {news, key, seat, focus, players} = take;
  const {
    zoom,
    point: [cx, cy],
    power,
  } = cut(take, f);
  const [tick, actors, epic] = take.ledger[f];
  const p = role(focus),
    color = team(focus);
  const hits = news.filter((q) => q.f <= f),
    latest = hits.at(-1);
  const age = latest ? f - latest.f : 1000;
  const final = news.at(-1)!;
  const finished = f >= final.f;
  const timer = ['reign', 'kimi', 'burst', 'answer'].includes(key);
  const count = hits.filter((e) => (key === 'muse' ? e.assists.includes(seat) : e.actor === seat)).length;
  s.vignette(0.69);
  s.rect(0, 0, w, 243, s.grad(0, 0, 0, 243, '#020711d6', '#02081770', '#03071800'));
  s.shade(780, 0.86);
  // Amber floor reticle follows the filmed athlete, irrespective of their side in this replay.
  s.draw(() => {
    const radius = zoom * (39 + 5 * power);
    g.translate(cx, cy + 18 * zoom);
    g.scale(1, 0.56);
    for (let j = 0; j < 4; j++) {
      const a = (j / 4 + s.t * 0.12) * tau;
      g.beginPath();
      g.arc(0, 0, radius, a, a + 1.13);
      g.strokeStyle = gold;
      g.lineWidth = 4;
      g.stroke();
    }
    g.beginPath();
    g.arc(0, 0, radius + 3, 0, tau);
    g.strokeStyle = '#ffde8677';
    g.lineWidth = 1.45;
    g.stroke();
    s.paint(
      [
        [-9, radius + 23],
        [0, radius + 9],
        [9, radius + 23],
      ],
      gold,
    );
  }, 0.91);
  // Event time and observed player. League colors stay separate from the map side colors.
  s.draw(() => {
    g.translate(-180 * (1 - out(f / 18)), 0);
    s.paint(
      [
        [0, 41],
        [483, 41],
        [461, 159],
        [0, 159],
      ],
      s.grad(0, 41, 445, 159, '#020817fa', '#071627f7', '#071426cf'),
    );
    s.draw(() => {
      s.paint([
        [0, 41],
        [203, 41],
        [180, 159],
        [0, 159],
      ]);
      s.face(focus, 0, 37, 212, 130, 1.02 + 0.05 * (f / take.ledger.length));
    });
    s.line(201, 41, 178, 159, color, 5);
    s.line(0, 159, 461, 159, color, 2);
    s.word(p.name, 217, 86, 48, white, condensed, 'left', 1, 215);
    s.word(p.club + '  /  ' + p.en, 217, 134, 25, color, latin, 'left', 1.3, 160);
    s.word(p.role, 434, 133, 19, '#e7f4ff', han, 'right', 2);
    s.rect(50, 169, 245, 4, '#091322bd');
    s.rect(50, 169, (245 * actors[seat][0]) / 1000, 4, actors[seat][0] < 250 ? '#ff7d69' : ice);
    s.word(clock(tick), 308, 185, 24, white, latin, 'left', 1);
  });
  // The call stack uses original killer / victim seats, including both kills at a single tick.
  hits
    .slice(-5)
    .reverse()
    .forEach((e, i) => {
      const a = f - e.f;
      if (e.target < 0) return;
      const killer = players[e.actor],
        victim = players[e.target],
        cc = team(killer);
      const shift = ramp(age, 0, 9);
      const y = 61 + (i - (i > 0 && e.f !== latest!.f ? (1 - shift) * 0.5 : 0)) * 59;
      s.draw(
        () => {
          g.translate(113 * (1 - out(a / 12)), y);
          s.paint(
            [
              [1519, -1],
              [1884, -1],
              [1884, 51],
              [1508, 51],
            ],
            s.grad(1510, 0, 1884, 0, '#050c1edb', '#020a19f1'),
          );
          s.rect(1880, 0, 4, 51, cc);
          s.word(killer, 1663, 27, 30, cc, latin, 'right', 0, 128);
          s.word('›', 1694, 25, 44, gold, han);
          s.word(victim, 1728, 27, 30, white, latin, 'left', 0, 136);
          if (a < 12) s.rect(1518, 0, 366, 51, gold, 0.35 * (1 - a / 12));
        },
        out((a + 1) / 7),
      );
    });
  radar(s, actors, seat);
  const lift = out((f + 1) / 16);
  s.draw(() => {
    g.translate(-210 * (1 - lift), 0);
    if (timer) {
      const span = clamp(tick - news[0].tick, 0, final.tick - news[0].tick) / 20;
      s.rect(0, 708, 504, 205, s.grad(0, 0, 486, 0, '#010619eb', '#061224ac', '#010a1900'));
      s.word(
        p.name.toUpperCase() + '     /     ' + count + (count === 1 ? ' KILL' : ' KILLS'),
        56,
        748,
        28,
        gold,
        latin,
        'left',
        3,
      );
      s.word(span.toFixed(2), 50, 830, 112, finished ? gold : white, condensed, 'left', 0.2, 270);
      s.word('SEC', 271, 855, 32, white, latin, 'left', 2);
      const step = 264 / news.length;
      for (let j = 0; j < news.length; j++)
        s.rect(56 + step * j, 899, step - 7, 4, j < count ? gold : '#ffffff52');
    } else if (key === 'grok') {
      s.rect(0, 743, 532, 162, s.grad(0, 0, 490, 0, '#030614ec', '#030614ad', '#03061400'));
      s.word('BARON   /   大龙', 55, 774, 26, gold, han, 'left', 1, 212);
      s.word(finished ? '惩戒抢下' : f < 83 ? '龙坑争夺' : '闪现进场', 53, 850, 55, white, han, 'left', 2);
      s.word(Math.round(epic[0]).toString(), 410, 776, 34, white, latin, 'right', 1);
      s.rect(55, 803, 355, 4, '#ffffff56');
      s.rect(55, 803, 355 * clamp(epic[0] / Math.max(1, take.ledger[0][2][0])), 4, '#e4aeff');
    } else if (key === 'muse' || key === 'qwen' || key === 'strike' || key === 'comeback') {
      const isSave = key === 'comeback' && !count;
      const title = isSave ? (hits.length < 2 ? '龙坑团战' : '上野阵亡') : key === 'muse' ? '助攻' : '击杀';
      s.rect(0, 745, 460, 168, s.grad(0, 0, 450, 0, '#010713ee', '#020e2188', '#08132000'));
      if (!isSave) s.word('0' + count, 55, 830, 99, count ? gold : white, condensed, 'left');
      s.word(title, isSave ? 55 : 196, 844, 45, white, han, 'left', 3);
    }
  });
  if (finished) {
    const q = f - final.f,
      pop = out((q + 1) / 12),
      popScale = 1 + 0.39 * (1 - pop);
    const [cn, en] = phrases[key];
    s.draw(() => {
      g.translate(960, 146 - 22 * (1 - pop));
      g.scale(popScale, popScale);
      s.rect(
        -514,
        -110,
        1028,
        214,
        s.grad(-505, 0, 505, 0, '#02061200', '#040616ad', '#040618e1', '#040616ad', '#02061200'),
      );
      s.word(en, 0, -55, 27, gold, latin, 'center', 5);
      g.shadowColor = '#020512b0';
      g.shadowBlur = 9;
      s.word(cn, 0, 11, cn.length > 2 ? 70 : 85, s.grad(0, -21, 0, 63, white, gold, '#e6a953'), han, 'center', 6);
      g.shadowColor = 'transparent';
      for (const side of [-1, 1]) {
        const edge = cn.length > 2 ? 191 : 134;
        const x = side * (edge + 222 * pop);
        s.line(edge * side, 13, x, 13, s.grad(edge * side, 0, x, 0, gold, gold + '00'), 2);
        s.paint(
          [
            [side * edge, 13],
            [side * (edge + 9), 7],
            [side * (edge + 17), 13],
            [side * (edge + 9), 19],
          ],
          gold,
        );
      }
      s.spark(0, 63, gold, 0.68 * (1 - ramp(q, 10, 48)));
    }, pop);
  }
  if (age < 13) {
    s.glow(cx, cy, 405, gold, 0.27 * (1 - age / 13) ** 2);
    s.wash(white, 0.165 * (1 - age / 13) ** 3);
  }
  if (key === 'seed' && finished) {
    const n = out((f - final.f) / 16);
    s.draw(() => {
      g.translate(240, 738);
      g.rotate(-0.075);
      g.scale(1.55 - 0.55 * n, 1.55 - 0.55 * n);
      g.shadowColor = '#06132b';
      g.shadowBlur = 8;
      s.word('辅助', 0, 29, 136, ice, han);
      s.rect(-133, 106, 266 * n, 6, white);
    }, n);
  }
  if (key === 'kimi' && f > 370) {
    const k = out((f - 370) / 24);
    s.draw(() => {
      s.paint([
        [1920 - 620 * k, 0],
        [1920, 0],
        [1920, 1080],
        [1920 - 935 * k, 1080],
      ]);
      s.face('kimi', 985 + (1 - k) * 760, 0, 973, 1080, 1.03 + 0.032 * k);
    });
    s.line(1920 - 620 * k, 0, 1920 - 935 * k, 1080, ice, 4);
  }
  s.flash(take.from / 60, 0.16, 0.27);
}
