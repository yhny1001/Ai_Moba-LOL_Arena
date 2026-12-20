import * as T from 'three';
import { HERO_STATUS_BITS as B, TICK_RATE_HZ, type SeatId } from '@arena/protocol';
import { latest, type ReplayIndex } from '../services/replayIndex.js';

type Roll = ReplayIndex['snowballs'][SeatId][number];
type Step = { x: number; y: number; yaw: number; spin: number; radius: number };
const tracks = new WeakMap<Roll, { steps: Step[]; released: boolean }>();

// Integrate distance over the growing radius once per roll. Rewinding, slow motion
// and a direct seek then give the same rotation as playing from the first frame.
function trace(index: ReplayIndex, seat: SeatId, roll: Roll) {
  const steps: Step[] = [];
  const hero = index.heroes[seat];
  const last = Math.min(index.replay.header.durationTicks, roll.tick + 11 * TICK_RATE_HZ);
  let entity = hero;
  for (let tick = roll.tick; tick <= last; tick++) {
    const frame = index.frame(tick);
    if (tick === roll.end) {
      const shot = index.entitiesInFrame(frame).find(i => {
        const e = index.replay.entities[i];
        return frame[i] && e?.kind === 'skillshot' && e.owner === seat && e.primitiveId === 'P20';
      });
      if (shot !== undefined) entity = shot;
    }
    const p = frame[entity];
    if (!p) break;
    const prev = steps.at(-1);
    const radius = 75 + 125 * Math.min(1, (Math.min(tick, roll.end) - roll.tick) / (5 * TICK_RATE_HZ));
    const dx = p.x - (prev?.x ?? p.x), dy = p.y - (prev?.y ?? p.y);
    const yaw = dx || dy ? Math.atan2(dx, -dy) : (prev?.yaw ?? p.headingDeg * Math.PI / 180);
    if (steps.length === 1) prev!.yaw = yaw;
    const spin = (prev?.spin ?? 0) + Math.hypot(dx, dy) / radius;
    steps.push({ x: p.x, y: p.y, yaw, spin, radius });
    if (tick >= roll.end && entity === hero) break;
  }
  const track = { steps, released: entity !== hero };
  tracks.set(roll, track);
  return track;
}

export function snowballAt(index: ReplayIndex, seat: SeatId, tick: number) {
  const roll = latest(index.snowballs[seat], tick);
  if (!roll || tick > roll.end + 2 * TICK_RATE_HZ) return;
  const { steps, released } = tracks.get(roll) ?? trace(index, seat, roll);
  const age = tick - roll.tick, i = Math.floor(age), u = age - i;
  const a = steps[Math.min(i, steps.length - 1)];
  if (!a) return;
  const b = steps[i + 1] ?? a;
  const yaw = a.yaw + Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw)) * u;
  const held = tick < roll.end;
  const burst = released ? age - steps.length : tick - roll.end;
  if (burst >= 8) return;
  if (burst >= 0 && !released) {
    const hero = index.frame(roll.end)[index.heroes[seat]];
    const bits = index.heroStatusAt(seat, roll.end, hero);
    if (!hero?.hp || bits & (B.ROOTED | B.STUNNED | B.AIRBORNE | B.SUPPRESSED | B.SILENCED |
      B.FEARED | B.CHARMED | B.TAUNTED | B.BERSERK | B.POLYMORPHED) || index.activeForm(seat, 'zhonya_stasis', roll.end)) return;
  }
  const x = T.MathUtils.lerp(a.x, b.x, u), y = T.MathUtils.lerp(a.y, b.y, u);
  const radius = T.MathUtils.lerp(a.radius, b.radius, u);
  // Keep the ball in front of the hands, then ease onto the recorded flight.
  const lead = burst >= 0 ? 0 : Math.max(0, 130 + radius * .91 - Math.max(0, tick - roll.end) * 9);
  const center = { x: x + Math.sin(yaw) * lead, y: y - Math.cos(yaw) * lead };
  return { x, y, center, yaw, spin: T.MathUtils.lerp(a.spin, b.spin, u), radius: radius / 1000, held, age, burst };
}

export function snowballGeometry() {
  const g = new T.IcosahedronGeometry(1, 2);
  const pos = g.getAttribute('position'), colors: number[] = [];
  for (let i = 0; i < pos.count; i += 3) {
    const frost = Math.sin(9 * pos.getX(i) + 5 * pos.getY(i)) + Math.cos(7 * pos.getZ(i));
    const ice = new T.Color(frost < -1.2 ? 0x65b3e3 : frost < -.35 ? 0xa5dafa : frost > .65 ? 0xffffff : 0xdaf4ff);
    for (let j = 0; j < 3; j++) colors.push(ice.r, ice.g, ice.b);
  }
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  return g;
}
