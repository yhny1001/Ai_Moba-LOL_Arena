import { LANES, RIFT_MAP_SPEC } from '@arena/protocol';
import type { Lane, ReplayFrameState, Side } from '@arena/protocol';
import { clamp } from './catalog.js';

const paths = new Map(LANES.map(lane => {
  const points = RIFT_MAP_SPEC.lanes[lane].waypoints;
  let length = 0;
  const segments = points.slice(1).map((end, i) => {
    const point = points[i]!, dx = end.x - point.x, dy = end.y - point.y;
    const size = Math.hypot(dx, dy), start = length;
    length += size;
    return { point, start, end: length, dx: dx / size, dy: dy / size };
  });
  function sample(distance: number) {
    const along = clamp(distance, 0, length);
    const { point, start, dx, dy } = segments.find(s => along <= s.end) ?? segments.at(-1)!;
    return {
      x: point.x + (along - start) * dx,
      y: point.y + (along - start) * dy,
      dx, dy,
    };
  }
  return [lane, { length, sample }] as const;
}));
export function onLane(lane: Lane, fraction: number) {
  const path = paths.get(lane)!;
  const { x, y } = path.sample(fraction * path.length);
  return { x: Math.round(x), y: Math.round(y) };
}
export const heading = (dx: number, dy: number) => ((Math.round(Math.atan2(dx, -dy) * 180 / Math.PI) % 360) + 360) % 360;

export const WAVE_PERIOD = 600;
const clashAge = 350;
const meleeBack = 280, rangedBack = 820;
export const waveMinions = (['melee', 'melee', 'melee', 'ranged', 'ranged', 'ranged', 'siege', 'super'] as const)
  .map((kind, slot) => ({
    kind, lateral: slot < 6 ? ((slot % 3) - 1) * 300 : 0,
    back: slot < 3 ? meleeBack : slot < 6 ? rangedBack : slot === 6 ? 1220 : 1580,
    dieAge: [420, 445, 470, 495, 520, 545, 565, 585][slot]!,
  }));

export function minionAt(lane: Lane, side: Side, minion: typeof waveMinions[number], age: number,
  front: number): ReplayFrameState {
  const sign = side === 'blue' ? 1 : -1;
  const start = side === 'blue' ? 0 : 1;
  const progress = Math.min(1, age / clashAge);
  const path = paths.get(lane)!;
  const clashDist = clamp(progress === 1 ? front : start + (front - start) * progress, 0, 1) * path.length;
  const p = path.sample(clashDist - sign * minion.back);
  let lateralX = 0, lateralY = 0;
  if (minion.lateral !== 0) {
    // Both ranks use the same world-space normal. Separate segment normals fold the inner slots together at a bend.
    const blueRear = path.sample(clashDist - rangedBack), redRear = path.sample(clashDist + rangedBack);
    const acrossX = redRear.x - blueRear.x, acrossY = redRear.y - blueRear.y;
    const scale = minion.lateral / Math.hypot(acrossX, acrossY);
    lateralX = -acrossY * scale;
    lateralY = acrossX * scale;
  }
  const x = Math.round(p.x + lateralX), y = Math.round(p.y + lateralY);
  const attacking = age >= clashAge;
  let dx = sign * p.dx, dy = sign * p.dy;
  if (attacking) {
    const enemy = path.sample(clashDist + sign * meleeBack);
    dx = Math.round(enemy.x + lateralX) - x;
    dy = Math.round(enemy.y + lateralY) - y;
  }
  return {
    x, y, headingDeg: heading(dx, dy),
    hp: Math.max(1, Math.round(330 * Math.min(1, (minion.dieAge - age) / (minion.dieAge - clashAge)))),
    mana: 0, shield: 0, pose: attacking ? 'attack' : 'move',
  };
}
