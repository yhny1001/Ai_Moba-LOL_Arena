import { mirrorPoint, RIFT_MAP_SPEC as map, SEAT_IDS, sideOf } from '@arena/protocol';
import type { ChampionSpec, HighlightMarker, ReplayEvent, SeatId, Side, Vec2 } from '@arena/protocol';
import { clamp } from './catalog.js';

export const DURATION = 37200, FIRST_BLOOD = 3190;
export const flipSeat = (id: SeatId) => SEAT_IDS[(SEAT_IDS.indexOf(id) + 5) % 10]!;
type Objective = Extract<ReplayEvent, { kind: 'epic_objective' }>;
export interface ScheduledObjective {
  spawn: number;
  claim: number;
  monster: Objective['monster'];
  element?: Objective['element'];
  slayer: SeatId;
  stolen: boolean;
}
const openingObjectives: readonly [number, number, Objective['monster'], Objective['element'], SeatId, boolean][] = [
  [300, 402, 'elemental_dragon', 'infernal', 'B2', false],
  [480, 705, 'herald', undefined, 'R2', false],
  [702, 813, 'elemental_dragon', 'mountain', 'R2', false],
  [1113, 1124, 'elemental_dragon', 'ocean', 'B2', false],
  [1200, 1344, 'baron', undefined, 'R2', false],
  [1424, 1450, 'elemental_dragon', 'cloud', 'B2', false],
  [1644, 1650, 'baron', undefined, 'B2', true],
  [1740, 1785, 'elder_dragon', undefined, 'B2', false],
];
export const spawnSchedule: ScheduledObjective[] = openingObjectives.map(([spawn, claim, monster, element, slayer, stolen]) =>
  ({ spawn: spawn * 20, claim: claim * 20, monster, element, slayer, stolen }));
const P = (x: number, y: number): Vec2 => ({ x, y });
const mid = P(7960, 8040);
const finalFights: readonly [number, SeatId, SeatId, SeatId[], Vec2, HighlightMarker['kind']?][] = [
  [FIRST_BLOOD / 20, 'B3', 'R3', ['B2'], mid, 'first_blood'],
  [281, 'R1', 'B1', [], P(1260, 12600), 'solo_kill'],
  [397, 'B4', 'R4', ['B5'], map.pits.dragon.center],
  [530, 'R3', 'B2', ['R2'], P(6100, 7200)],
  [700, 'R2', 'B3', ['R1'], map.pits.baron.center],
  [814, 'R4', 'B5', ['R2'], map.pits.dragon.center],
  [936, 'B3', 'R3', ['B2'], mid],
  [939, 'B3', 'R2', ['B2', 'B4'], mid, 'multi_kill'],
  [1121, 'B4', 'R4', ['B5'], map.pits.dragon.center],
  [1153, 'R1', 'B1', [], P(1800, 13700), 'solo_kill'],
  [1338, 'R3', 'B5', ['R2'], map.pits.baron.center, 'teamfight'],
  [1341, 'R4', 'B4', ['R3'], map.pits.baron.center],
  [1448, 'B2', 'R2', ['B3'], map.pits.dragon.center],
  [1506, 'R4', 'B1', ['R5'], P(10900, 11300)],
  [1647, 'R4', 'B5', ['R3'], map.pits.baron.center],
  [1651, 'B3', 'R2', ['B2'], map.pits.baron.center],
  [1784, 'B2', 'R2', ['B5'], map.pits.dragon.center],
  [1810, 'B1', 'R1', ['B3'], P(12230, 12200)],
  [1812, 'B3', 'R3', ['B2'], P(12600, 12500)],
  [1814, 'B3', 'R4', ['B4'], P(13100, 12900), 'multi_kill'],
  [1817, 'B3', 'R5', ['B5'], P(13200, 13200), 'multi_kill'],
  [1819, 'B4', 'R2', ['B3'], P(13600, 13500), 'ace'],
];

export interface Fight {
  tick: number;
  killer: SeatId;
  victim: SeatId;
  assists: SeatId[];
  position: Vec2;
  kind?: HighlightMarker['kind'];
}
export const pitFor = (monster: Objective['monster']) =>
  monster === 'herald' || monster === 'baron' ? map.pits.baron : map.pits.dragon;

export function battleSchedule(duration: number, winner: Side) {
  const pushStart = duration - (1860 - 1810) * 20;
  const hasClosingPush = pushStart > FIRST_BLOOD + 140;
  const objectives = spawnSchedule.filter(o => o.claim <= duration && (!hasClosingPush || o.claim + 170 < pushStart)).map(o => ({
    ...o, slayer: winner === 'red' && o.claim >= 1500 * 20 ? flipSeat(o.slayer) : o.slayer,
  }));
  const fights: Fight[] = [];
  // Keep the opening on the match clock and the final base push relative to Nexus destruction.
  for (const [sec, k, v, a, p, kind] of finalFights) {
    const closing = sec >= 1810;
    const tick = sec * 20 + (closing ? duration - DURATION : 0);
    if (tick > duration || (closing && !hasClosingPush)) continue;
    if (!closing && sec > FIRST_BLOOD / 20 && tick >= pushStart - 170) continue;
    const flip = winner === 'red' && sec >= 1500;
    fights.push({ tick, killer: flip ? flipSeat(k) : k, victim: flip ? flipSeat(v) : v,
      assists: flip ? a.map(flipSeat) : a, position: flip && closing ? mirrorPoint(p) : p, kind });
  }
  for (const monster of ['baron', 'elder_dragon'] as const) {
    let previous = objectives.filter(o => o.monster === monster).at(-1);
    while (previous && previous.claim + 380 * 20 < pushStart - 170) {
      const claim = previous.claim + 380 * 20;
      const slayer = flipSeat(previous.slayer);
      objectives.push({ monster, slayer, claim, stolen: false,
        spawn: previous.claim + (monster === 'baron' ? 300 : 360) * 20 });
      const killer: SeatId = sideOf(slayer) === 'blue' ? 'B4' : 'R4';
      fights.push({ tick: claim - 40, killer, victim: flipSeat(slayer), assists: [slayer],
        position: pitFor(monster).center, kind: 'teamfight' });
      previous = objectives.at(-1);
    }
  }
  return { fights: fights.sort((a, b) => a.tick - b.tick), objectives: objectives.sort((a, b) => a.claim - b.claim) };
}

export interface Engagement {
  start: number;
  end: number;
  seats: SeatId[];
  formation: Partial<Record<SeatId, Vec2>>;
}
export function combatFormations(fights: Fight[], objectives: ScheduledObjective[], champions: Record<SeatId, Pick<ChampionSpec, 'class'>>): Engagement[] {
  const scenes = [
    ...fights.map(f => ({ tick: f.tick, center: f.position,
      seats: f.kind === 'teamfight' || f.kind === 'ace' ? [...SEAT_IDS] : [f.killer, f.victim, ...f.assists] })),
    ...objectives.map(o => ({ tick: o.claim, center: pitFor(o.monster).center, seats: [...SEAT_IDS] })),
  ].sort((a, b) => a.tick - b.tick);
  const windows: { start: number; end: number; center: Vec2; participants: Set<SeatId> }[] = [];
  for (const scene of scenes) {
    const start = scene.tick - 140, end = scene.tick + 30, last = windows.at(-1);
    // Consecutive kills and the objective claim share a formation throughout the same fight.
    if (last && start <= last.end && Math.hypot(scene.center.x - last.center.x, scene.center.y - last.center.y) < 2200) {
      last.end = end;
      scene.seats.forEach(id => last.participants.add(id));
    } else windows.push({ start, end, center: scene.center, participants: new Set(scene.seats) });
  }
  const melee = (id: SeatId) => ['Fighter', 'Tank', 'Assassin'].includes(champions[id].class);
  return windows.map(({ start, end, center, participants }) => {
    const seats = SEAT_IDS.filter(id => participants.has(id));
    const formation: Engagement['formation'] = {};
    const pit = Object.values(map.pits).find(p => p.center.x === center.x && p.center.y === center.y);
    // Fight across the pit mouth, leaving the monster visible in the pit behind the two lines.
    const riverHeading = Math.atan2(map.center.y - center.y, map.center.x - center.x);
    const offset = pit ? pit.radius + 820 : 0;
    const x = center.x + Math.cos(riverHeading) * offset, y = center.y + Math.sin(riverHeading) * offset;
    for (const id of seats) {
      const side = sideOf(id), front = melee(id);
      const allies = seats.filter(s => sideOf(s) === side);
      const enemyFront = seats.some(s => sideOf(s) !== side && melee(s));
      const depth = (side === 'blue' ? -1 : 1) * (front ? 520 : enemyFront ? 1320 : 960);
      const lateral = (allies.indexOf(id) - (allies.length - 1) / 2) * 900 + (side === 'blue' ? 180 : -180);
      formation[id] = P(Math.round(clamp(x + (depth - lateral) * Math.SQRT1_2, 950, 15050)),
        Math.round(clamp(y + (pit ? -1 : 1) * (depth + lateral) * Math.SQRT1_2, 950, 15050)));
    }
    return { start, end, seats, formation };
  });
}
