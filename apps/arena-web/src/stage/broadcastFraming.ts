import * as T from 'three';
import {
  pointInPolygon,
  RIFT_MAP_SPEC as map,
  SEAT_IDS,
  segmentIntersectsPolygon,
  sideOf,
  type Lane,
  type Polygon,
  type ReplayFrameState,
  type SeatId,
  type Side,
  type Vec2,
} from '@arena/protocol';
import { latest } from '../services/replayIndex.js';
import { massControlBeats, type Lineup } from './skillPresentation.js';
import { clamp } from '../data/catalog.js';
import type { Entity } from '../data/demo-replay.js';
import type { ReplayIndex } from '../services/replayIndex.js';
import type { CombatCues, Impact } from './combatCues.js';
import { walkingSurfaceAt, world } from './island.js';
import { laneFocusPosition } from './laneFocus.js';
import { broadcastPitchDegrees, cameraImpact, frameEngagement, laningDistance, openingBeat, PredictiveDirectorCamera, recentlyFighting, type CameraMode } from './timeline.js';

const HERO_RADIUS = 98;
const CROWD_RADIUS = 122;
const MAX_HERO_OFFSET = 212;
const MIN_CAMERA_DISTANCE = 3;
const OBSTACLE_CLEARANCE = 38;
const OBSTACLE_CLEARANCE_SQ = OBSTACLE_CLEARANCE * OBSTACLE_CLEARANCE;

function distToSegmentSq(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  const qx = ax + t * dx, qy = ay + t * dy;
  return (px - qx) ** 2 + (py - qy) ** 2;
}

function distToPolygonEdgeSq(p: Vec2, poly: Polygon) {
  let minSq = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j]!, b = poly[i]!;
    const dSq = distToSegmentSq(p.x, p.y, a.x, a.y, b.x, b.y);
    if (dSq < minSq) minSq = dSq;
  }
  return minSq;
}

const obstacleBounds = map.obstacles.map(obs => {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const v of obs.polygon) {
    if (v.x < minX) minX = v.x;
    if (v.x > maxX) maxX = v.x;
    if (v.y < minY) minY = v.y;
    if (v.y > maxY) maxY = v.y;
  }
  return { polygon: obs.polygon, minX, maxX, minY, maxY };
});

function isDisplayPositionSafe(origin: Vec2, candidate: Vec2, originInLowland: boolean): boolean {
  if (originInLowland && !pointInPolygon(candidate, map.lowland.polygon)) return false;
  const segMinX = Math.min(origin.x, candidate.x) - OBSTACLE_CLEARANCE;
  const segMaxX = Math.max(origin.x, candidate.x) + OBSTACLE_CLEARANCE;
  const segMinY = Math.min(origin.y, candidate.y) - OBSTACLE_CLEARANCE;
  const segMaxY = Math.max(origin.y, candidate.y) + OBSTACLE_CLEARANCE;
  for (const obs of obstacleBounds) {
    if (segMaxX < obs.minX || segMinX > obs.maxX || segMaxY < obs.minY || segMinY > obs.maxY) continue;
    if (pointInPolygon(candidate, obs.polygon)) return false;
    if (!pointInPolygon(origin, obs.polygon) && segmentIntersectsPolygon(origin, candidate, obs.polygon)) return false;
    const candClearanceSq = distToPolygonEdgeSq(candidate, obs.polygon);
    if (candClearanceSq < OBSTACLE_CLEARANCE_SQ) {
      const origClearanceSq = distToPolygonEdgeSq(origin, obs.polygon);
      if (candClearanceSq < Math.min(OBSTACLE_CLEARANCE_SQ, origClearanceSq)) return false;
    }
  }
  return true;
}

function clampDisplayOffset(origin: Vec2, dx: number, dy: number): Vec2 {
  if (dx === 0 && dy === 0) return { x: 0, y: 0 };
  const originInLowland = pointInPolygon(origin, map.lowland.polygon);
  const target = { x: origin.x + dx, y: origin.y + dy };
  if (isDisplayPositionSafe(origin, target, originInLowland)) return { x: dx, y: dy };
  let lo = 0, hi = 1;
  for (let step = 0; step < 10; step++) {
    const mid = (lo + hi) * 0.5;
    if (isDisplayPositionSafe(origin, { x: origin.x + dx * mid, y: origin.y + dy * mid }, originInLowland)) lo = mid;
    else hi = mid;
  }
  return { x: dx * lo, y: dy * lo };
}

/** Display-only offsets. Replay coordinates stay authoritative for navigation and damage. */
export class StageSpacingSolver {
  private offsets = new Map<number, Vec2>();
  private lastTick = -Infinity;
  private drawn: (ReplayFrameState | undefined)[] = [];

  reset() { this.lastTick = -Infinity; this.offsets.clear(); }

  checkpoint() { return { tick: Number.isFinite(this.lastTick) ? this.lastTick : null, offsets: [...this.offsets] }; }
  restore(state: ReturnType<StageSpacingSolver['checkpoint']>, index: ReplayIndex) {
    this.lastTick = state.tick ?? -Infinity;
    this.offsets = new Map(state.offsets);
    this.drawn = state.tick === null ? [] : index.frame(state.tick).slice();
    for (const [i, offset] of this.offsets) {
      const s = this.drawn[i];
      if (s && (offset.x || offset.y)) this.drawn[i] = { ...s, x: s.x + offset.x, y: s.y + offset.y };
    }
  }

  stagePositions(states: readonly (ReplayFrameState | undefined)[], entities: readonly Entity[], tick: number, dt: number,
    indices: readonly number[] = states.flatMap((s, i) => s ? [i] : [])) {
    if (tick === this.lastTick) return this.drawn;
    if (tick < this.lastTick || tick - this.lastTick > 10) this.offsets.clear();
    const blend = 1 - Math.exp(-16 * dt);
    const bodies: { i: number; hero: boolean; radius: number; x: number; y: number }[] = [];
    for (const i of indices) {
      const s = states[i], e = entities[i];
      if (!s?.hp || s.pose === 'dead' || (e?.kind !== 'hero' && e?.kind !== 'minion')) continue;
      const hero = e.kind === 'hero', radius = hero ? HERO_RADIUS : e.minionKind === 'super' ? 70 : 50;
      const old = this.offsets.get(i);
      const warm = old ? clampDisplayOffset(s, old.x * .85, old.y * .85) : { x: 0, y: 0 };
      // Warm-start the contact normal so two almost coincident paths do not swap sides.
      bodies.push({ i, hero, radius, x: s.x + warm.x, y: s.y + warm.y });
    }
    // Keep ordinary duels at replay scale. Give the third overlapping silhouette
    // some room, including the foreshortening along the camera's depth axis.
    const heroes = bodies.filter(b => b.hero);
    for (const a of heroes) {
      const p = states[a.i]!;
      let neighbors = 0;
      for (const b of heroes) {
        if (a === b) continue;
        const q = states[b.i]!;
        if ((p.x - q.x) ** 2 + (p.y - q.y) ** 2 < 470 ** 2 && ++neighbors === 2) {
          a.radius = CROWD_RADIUS;
          break;
        }
      }
    }
    for (let pass = 0; pass < 12; pass++) {
      bodies.sort((a, b) => a.x - b.x || a.i - b.i);
      let moved = false;
      for (const [i, a] of bodies.entries()) {
        for (let j = i + 1; j < bodies.length; j++) {
          const b = bodies[j]!, dx = b.x - a.x, dy = b.y - a.y;
          if (dx > a.radius + CROWD_RADIUS) break;
          const reach = a.radius + b.radius;
          const depth = a.hero && b.hero && reach > HERO_RADIUS * 2 ? .84 : 1;
          if (Math.abs(dy) * depth >= reach) continue;
          const distance = Math.hypot(dx, dy * depth), overlap = reach - distance;
          if (overlap < .5) continue;
          const angle = ((a.i + 1) * 31 + b.i * 13) * 2.39996;
          const x = overlap * (distance ? dx / distance : Math.cos(angle));
          const y = overlap * (distance ? dy / distance : Math.sin(angle));
          const weight = a.hero === b.hero ? .5 : a.hero ? .15 : .85;
          a.x -= x * weight; a.y -= y * weight;
          b.x += x * (1 - weight); b.y += y * (1 - weight);
          moved = true;
        }
      }
      if (!moved) break;
      for (const b of bodies) {
        const s = states[b.i]!;
        const dx = b.x - s.x, dy = b.y - s.y;
        const scale = b.hero ? MAX_HERO_OFFSET / Math.max(MAX_HERO_OFFSET, Math.hypot(dx, dy)) : 1;
        const safe = clampDisplayOffset(s, dx * scale, dy * scale);
        b.x = s.x + safe.x;
        b.y = s.y + safe.y;
      }
    }
    const offsets = new Map<number, Vec2>(), drawn = states.slice();
    for (const b of bodies) {
      const s = states[b.i]!, old = this.offsets.get(b.i);
      let x = b.x - s.x, y = b.y - s.y;
      if (old) { x = old.x + (x - old.x) * blend; y = old.y + (y - old.y) * blend; }
      const safe = clampDisplayOffset(s, x, y);
      x = safe.x; y = safe.y;
      offsets.set(b.i, { x, y });
      if (x || y) drawn[b.i] = { ...s, x: s.x + x, y: s.y + y };
    }
    this.lastTick = tick;
    this.offsets = offsets;
    return this.drawn = drawn;
  }
}
/** Angles are radians above the ground plane and around the losing Nexus. */
export function nexusOrbit(seconds: number, distance: number, side: Side) {
  const descent = T.MathUtils.smoothstep(seconds, 0, 1.24);
  const turn = .22 * descent + .29 * T.MathUtils.smoothstep(seconds, 0, 4.8);
  return { pitch: T.MathUtils.degToRad(T.MathUtils.lerp(broadcastPitchDegrees, 38, descent)), yaw: (side === 'blue' ? -1 : 1) * turn,
    distance: distance * (1 - .19 * T.MathUtils.smoothstep(seconds, 0, 2.4)) };
}
/** Capture the matrix so a retained audio frame still describes its own camera. */
export function viewportProjector(matrix: T.Matrix4) {
  const m = matrix.clone(), v = new T.Vector4();
  return (pos: Vec2, height = .24) => {
    const p = world(pos);
    v.set(p.x, walkingSurfaceAt(pos) + height, p.z, 1).applyMatrix4(m);
    const ndcX = v.w ? v.x / v.w : 0, ndcY = v.w ? v.y / v.w : 0, inFront = v.w > 0;
    return { ndcX, ndcY, inFront, inView: inFront && Math.abs(v.z) <= v.w && Math.abs(ndcX) <= 1 && Math.abs(ndcY) <= 1 };
  };
}
type ProjectViewport = ReturnType<typeof viewportProjector>;
function viewportImpactWindow(cues: CombatCues) {
  let lastTick = -Infinity, history: Impact[] = [];
  return (t: number, recent: readonly Impact[]) => {
    const tick = Math.floor(t);
    if (tick === lastTick) return history;
    // The visual sample always contains the latest 15 integer ticks, even at fractional playheads.
    // A cold seek needs two earlier, disjoint 16-tick samples (recent() includes both endpoints).
    const olderEnd = tick - 15;
    if (tick < lastTick || tick - lastTick > 15) {
      history = [];
      for (const end of [olderEnd - 16, olderEnd]) if (end >= 0) history.push(...cues.recent(end));
    }
    history = history.filter(hit => hit.tick > tick - 40 && hit.tick <= olderEnd);
    for (const hit of recent) if (hit.tick > olderEnd) history.push(hit);
    lastTick = tick;
    return history;
  };
}
export function viewportCombatHeat(index: ReplayIndex, t: number, hits: readonly Impact[], project: ProjectViewport) {
  let energy = 0;
  for (const e of index.window(index.directorEvents, t - 60, t)) {
    const weight = e.kind === 'kill' || e.kind === 'epic_objective' ? .75 :
      e.kind === 'structure_destroyed' ? .55 : e.kind === 'cast' ? (e.slot === 'AA' ? .08 : e.slot === 'R' ? .42 : .20) : 0;
    if (weight && (project(e.position).inView || (e.kind === 'cast' && e.targetPos && project(e.targetPos).inView)))
      energy += weight * (1 - (t - e.tick) / 60);
  }
  for (const hit of hits) {
    const age = t - hit.tick;
    if (hit.damage && age >= 0 && age < 40 && project(hit.position).inView)
      energy += Math.min(.32, hit.damage / hit.maxHp) * (1 - age / 40);
  }
  return clamp(energy, 0, 1);
}
export const focusDurationMs = 380;
export function focusEnvelope(elapsedMs: number) {
  return elapsedMs <= 0 || elapsedMs >= focusDurationMs ? 0 : Math.sin((Math.PI * elapsedMs) / focusDurationMs) ** 2;
}
export function highlightFocusTrack(index: ReplayIndex, champions?: Lineup) {
  const beats = new Map<number, Vec2>();
  for (const e of index.objectives) if (e.stolen) beats.set(e.tick, e.position);
  for (const m of index.replay.highlights)
    if (m.kind === 'steal' || m.kind === 'multi_kill') beats.set(m.tick, m.position);
  const lastKill = new Map<SeatId, number>();
  for (const k of index.kills) {
    lastKill.delete(k.victim);
    if (!k.killer) continue;
    if (k.tick - (lastKill.get(k.killer) ?? -Infinity) <= 200) beats.set(k.tick, k.position);
    lastKill.set(k.killer, k.tick);
  }
  for (const beat of massControlBeats(index,champions)) beats.set(beat.tick,beat.position);
  return [...beats].sort(([a], [b]) => a - b).map(([tick, position]) => ({ tick, position }));
}
export const cutSettleMs = 180;
export interface PresentationClock {
  cinematic: boolean;
  cinematicStrength: number;
  playing?: boolean;
  offline?: boolean;
  finaleSeconds?: number;
}

export function computeDirectorZoomOffset(
  localFighters: readonly { id: SeatId; x: number; y: number; active: boolean; hpRatio?: number }[],
  recentUltInView: boolean,
): number {
  const count = localFighters.length;
  if (count < 2) return 0;
  let hasBlue = false, hasRed = false;
  let activeCount = 0;
  let lowHp = false;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const f of localFighters) {
    if (sideOf(f.id) === 'blue') hasBlue = true;
    else hasRed = true;
    if (f.active) activeCount++;
    if (f.hpRatio !== undefined && f.hpRatio < 0.42) lowHp = true;
    if (f.x < minX) minX = f.x;
    if (f.x > maxX) maxX = f.x;
    if (f.y < minY) minY = f.y;
    if (f.y > maxY) maxY = f.y;
  }
  if (!hasBlue || !hasRed) return 0;

  if (count >= 5 || (count === 4 && activeCount >= 2)) {
    const spreadMeters = Math.hypot(maxX - minX, maxY - minY) / 1000;
    const countWeight = T.MathUtils.smoothstep(count, 4, 10);
    const spreadWeight = T.MathUtils.smoothstep(spreadMeters, 0.9, 4.6);
    return clamp(0.95 + 1.15 * countWeight + 0.75 * spreadWeight, 0.95, 2.85);
  }

  if (count > 3 || activeCount < 1) return 0;
  let maxPairDist = 0;
  for (let i = 0; i < count; i++) {
    const a = localFighters[i]!;
    for (let j = i + 1; j < count; j++) {
      const b = localFighters[j]!;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d > maxPairDist) maxPairDist = d;
    }
  }
  if (maxPairDist >= 1240) return 0;

  const closeness = 1 - T.MathUtils.smoothstep(maxPairDist, 280, 1150);
  const rangeFade = 1 - T.MathUtils.smoothstep(maxPairDist, 980, 1240);
  const dramaBoost = lowHp && recentUltInView ? 1 : lowHp || recentUltInView ? 0.85 : 0;
  const duelScale = count === 2 ? 1 : 0.65;
  const pull = 0.85 + (0.26 * closeness + 0.34 * dramaBoost) * duelScale;
  return -clamp(pull, 0.85, 1.45) * rangeFade;
}

/** CPU-side framing shared by the WebGL renderer and the offline audio cue projection. */
export class BroadcastFraming {
  readonly camera = new T.PerspectiveCamera(30, 1, .07, 130);
  readonly focus = new T.Vector3();
  readonly matrix = new T.Matrix4();
  readonly nexus;
  readonly losingSide: Side;
  private readonly nexusIndex;
  private readonly shatterTick?: number;
  private director = new PredictiveDirectorCamera();
  private spacing = new StageSpacingSolver();
  private heatImpacts: ReturnType<typeof viewportImpactWindow>;
  private targetPos = new T.Vector3();
  private dist = 10;
  private pitch = broadcastPitchDegrees;
  private yaw = 0;
  private freeDistance = 8.8;
  private pendingLaneCut = false;
  private lastTime = -Infinity;
  private view = '';
  private settleRemaining = 0;
  private focusElapsed = focusDurationMs;
  private teamfightCalm = 0;
  private focusBeats;
  lastCameraDist = 10;
  finaleSeconds = -1;
  zoom = 1;
  desired?: Vec2;

  constructor(private index: ReplayIndex, private cues: CombatCues, private champions?: Lineup) {
    this.focusBeats = highlightFocusTrack(index,champions);
    this.losingSide = index.replay.header.winner === 'blue' ? 'red' : 'blue';
    this.nexus = map.bases[this.losingSide];
    this.nexusIndex = index.ids.get(this.nexus.nexusId) ?? -1;
    this.shatterTick = index.structures.find(e => e.kind === 'structure_destroyed' && e.structureId === this.nexus.nexusId)?.tick;
    this.heatImpacts = viewportImpactWindow(cues);
  }

  focusLane(lane: Lane, tick: number) {
    this.desired = laneFocusPosition(this.index, lane, tick);
    this.freeDistance = 5.8;
    this.pendingLaneCut = true;
    this.zoom = 1;
  }

  reset() {
    this.director = new PredictiveDirectorCamera();
    this.spacing.reset();
    this.heatImpacts = viewportImpactWindow(this.cues);
    this.focusElapsed = focusDurationMs;
    this.teamfightCalm = 0;
    this.lastCameraDist = 10;
    this.lastTime = -Infinity;
    this.finaleSeconds = -1;
  }

  checkpoint() {
    return { director: this.director.checkpoint(this.index), spacing: this.spacing.checkpoint(), focus: this.focus.toArray(),
      dist: this.dist, pitch: this.pitch, yaw: this.yaw, view: this.view, settle: this.settleRemaining, focusElapsed: this.focusElapsed,
      teamfightCalm: this.teamfightCalm,
      lastTime: Number.isFinite(this.lastTime) ? this.lastTime : null, finaleSeconds: this.finaleSeconds };
  }
  restore(s: ReturnType<BroadcastFraming['checkpoint']>) {
    this.director.restore(this.index, this.cues, s.director);
    this.spacing.restore(s.spacing, this.index);
    this.focus.fromArray(s.focus);
    this.dist = s.dist;
    this.pitch = s.pitch;
    this.yaw = s.yaw;
    this.view = s.view;
    this.settleRemaining = s.settle;
    this.focusElapsed = s.focusElapsed;
    this.teamfightCalm = s.teamfightCalm;
    this.lastTime = s.lastTime ?? -Infinity;
    this.finaleSeconds = s.finaleSeconds;
    this.heatImpacts = viewportImpactWindow(this.cues);
  }

  sample(t: number, dt: number, mode: CameraMode, selected: SeatId, frame: (ReplayFrameState | undefined)[],
    clock?: PresentationClock, dragging = false, reducedMotion = false) {
    const states = this.spacing.stagePositions(frame, this.index.replay.entities, t, dt, this.index.entitiesInFrame(frame));
    const focusState = states[this.index.heroes[selected]] ?? map.center,
      shot = this.director.shot(this.index, t, focusState, frame, this.cues);
    const lead = shot.seat ? states[this.index.heroes[shot.seat]] : undefined;
    const terminal = t >= this.index.replay.header.durationTicks;
    const shattered = frame[this.nexusIndex]?.hp === 0 || (this.shatterTick !== undefined && t >= this.shatterTick);
    const jumped = t < this.lastTime || Math.abs(t - this.lastTime) > 10;
    this.finaleSeconds = shattered || terminal
      ? clock?.finaleSeconds ?? (this.finaleSeconds < 0 || jumped ? 0 : this.finaleSeconds + dt) : -1;
    const nexusShot = mode === 'auto' && (shattered || (this.shatterTick !== undefined && t >= this.shatterTick - 32));
    const aim = nexusShot ? this.nexus.fountain.center :
      mode === 'aerial'
        ? map.center
        : mode === 'free'
          ? (this.desired ?? focusState)
          : mode === 'follow'
            ? focusState
            : lead?.hp && lead.pose !== 'dead' && Math.hypot(lead.x - shot.position.x, lead.y - shot.position.y) <= 2200
              ? { x: (shot.position.x + lead.x) / 2, y: (shot.position.y + lead.y) / 2 }
              : shot.position;
    const { impacts: hits, spells, transitions, turretShots } = this.cues.sample(t);
    const fighters = SEAT_IDS.flatMap(id => {
      const s = states[this.index.heroes[id]];
      if (!s?.hp || s.pose === 'dead') return [];
      const stats = latest(this.index.stats[id], t);
      const baseMaxHp = stats?.maxHp ?? this.champions?.[id]?.baseStats.health ?? 1000;
      return [{
        id,
        x: s.x,
        y: s.y,
        active: s.pose === 'channel' || recentlyFighting(this.index, id, s, t) ||
          hits.some(hit => hit.seat === id && hit.damage > 0),
        hpRatio: clamp(s.hp / Math.max(1, baseMaxHp, s.hp), 0, 1),
      }];
    });
    const localFighters = fighters.filter(f =>
      Math.hypot(f.x - aim.x, f.y - aim.y) < 3400 &&
      (f.active || fighters.some(o => sideOf(o.id) !== sideOf(f.id) && Math.hypot(o.x - f.x, o.y - f.y) <= 1500)),
    );
    const hasBlue = localFighters.some(f => sideOf(f.id) === 'blue');
    const hasRed = localFighters.some(f => sideOf(f.id) === 'red');
    const localActiveCount = localFighters.filter(f => f.active).length;
    const multiTeamfight = localFighters.length >= 5 && hasBlue && hasRed && localActiveCount >= 3;
    const phase = mode === 'auto' && !nexusShot && this.director.openingPhase;
    const baseRollout = phase === 'blue_base' || phase === 'red_base';
    const sweep = T.MathUtils.smoothstep(t - (phase === 'red_base' ? openingBeat : 0), 0, openingBeat);
    const soloDistance = this.director.isMacroShot ? 11.2 : this.director.isJungleShot ? 8.6 : laningDistance;
    const group = mode === 'auto' && !baseRollout && !nexusShot
      ? frameEngagement(aim, fighters, this.camera.aspect, soloDistance) : undefined;
    const center = mode === 'auto' && shot.anchored ? aim : group?.center ?? aim, w = world(center);
    this.targetPos.set(w.x, mode === 'aerial' ? -.15 : walkingSurfaceAt(center) + .22, w.z);
    const teamfightHeadroom = mode === 'auto' && !baseRollout && !nexusShot && multiTeamfight
      ? 0.28 + Math.min(3, localFighters.length - 5) * 0.08
      : 0;
    const cinematicAuto = mode === 'auto' && !baseRollout && !nexusShot && clock?.cinematic !== false;
    const recentUltInView = cinematicAuto && this.index.window(this.index.directorEvents, t - 24, t).some(e =>
      e.kind === 'cast' && e.slot === 'R' && t >= e.tick && (
        Math.hypot(e.position.x - center.x, e.position.y - center.y) < 2600 ||
        (!!e.targetPos && Math.hypot(e.targetPos.x - center.x, e.targetPos.y - center.y) < 2600)
      ),
    );
    const directorZoomOffset = cinematicAuto ? computeDirectorZoomOffset(localFighters, recentUltInView) : 0;
    const baseAutoDistance = (group?.distance ?? soloDistance) + teamfightHeadroom;
    const autoDistance = cinematicAuto
      ? clamp(baseAutoDistance + directorZoomOffset, MIN_CAMERA_DISTANCE, 17.2)
      : baseAutoDistance;
    const shotDistance = baseRollout ? 9.6 + 2.2 * sweep : nexusShot ? 7.9 : mode === 'aerial' ? 35 :
      mode === 'follow' ? 5.4 : mode === 'free' ? this.freeDistance : autoDistance;
    const wanted = clamp(shotDistance * this.zoom, MIN_CAMERA_DISTANCE, 42);
    const change = this.view !== mode;
    const targetCalm = multiTeamfight ? 1 : 0;
    this.teamfightCalm = jumped || change ? targetCalm : T.MathUtils.damp(this.teamfightCalm, targetCalm, 8, Math.min(dt, .16));
    const laneCut = mode === 'free' && this.pendingLaneCut;
    if (laneCut) this.pendingLaneCut = false;
    const automatic = mode === 'auto' && !dragging;
    const drift = Math.hypot(w.x - this.focus.x, w.z - this.focus.z);
    const cut = automatic && !jumped && drift > 7.8;
    const startCut = cut && !change && t > this.lastTime && clock?.playing !== false && !reducedMotion;
    this.settleRemaining = Math.max(0, this.settleRemaining - dt * 1000);
    if (jumped || change || laneCut || clock?.playing === false) {
      this.settleRemaining = 0;
    }
    if (jumped || cut || laneCut) {
      this.focus.copy(this.targetPos);
      this.dist = wanted;
      if (startCut) this.settleRemaining = cutSettleMs;
    } else {
      const seconds = Math.min(dt, .16);
      const panRate = automatic ? (4.4 + 2.4 * T.MathUtils.smoothstep(drift, 0, 7.8)) * T.MathUtils.smoothstep(drift, 0, .12)
        : dragging ? 30 : change ? 12 : 4.6;
      const crane = automatic && !baseRollout && !nexusShot ? .68 * T.MathUtils.smoothstep(drift, .12, 7.8) : 0;
      const zoomOutRate = clock?.cinematic !== false ? 4.2 : 3;
      const zoomInRate = clock?.cinematic !== false ? 2.8 : 2.35;
      const zoomRate = automatic ? (wanted + crane > this.dist ? zoomOutRate : zoomInRate) : panRate;
      this.focus.lerp(this.targetPos, 1 - Math.exp(-panRate * seconds));
      this.dist = T.MathUtils.damp(this.dist, wanted + crane, zoomRate, seconds);
    }
    // The lens settles independently of the tracking dolly.
    const beat = latest(this.focusBeats,t);
    const allowFocus = (mode==='auto' || mode==='follow') && clock?.cinematic!==false && !reducedMotion && !nexusShot;
    const inShot=beat && Math.hypot(center.x-beat.position.x,center.y-beat.position.y)<3500;
    if (!allowFocus) this.focusElapsed=focusDurationMs;
    else if (jumped || change) this.focusElapsed=inShot ? Math.min(focusDurationMs,(t-beat.tick)*50) : focusDurationMs;
    else if (inShot && beat.tick>this.lastTime) this.focusElapsed=0;
    else if (clock?.playing!==false) this.focusElapsed=Math.min(focusDurationMs,this.focusElapsed+dt*1000);
    const baseVignette=focusEnvelope(this.focusElapsed);
    const lensZoom = (group?.lensZoom ?? 1) * (1+.08*baseVignette) / (1 + .10 * (this.settleRemaining / cutSettleMs) ** 2);
    if (this.camera.zoom !== lensZoom) {
      this.camera.zoom = lensZoom;
      this.camera.updateProjectionMatrix();
    }
    const broadcast = (mode === 'auto' || mode === 'follow') && clock?.cinematic !== false && !reducedMotion;
    const impact = broadcast ? cameraImpact(this.index, t, center) : { age: 0, strength: 0 };
    const punch = Math.max(broadcast ? clock?.cinematicStrength ?? 0 : 0,
      impact.strength * Math.min(1, .15 + impact.age * 1.5));
    const crowd = automatic && !nexusShot && !baseRollout && !reducedMotion && hasBlue && hasRed && localActiveCount >= 2
      ? T.MathUtils.smoothstep(localFighters.length, 2, 7) : 0;
    const pitch = baseRollout ? T.MathUtils.lerp(47, broadcastPitchDegrees, sweep) : T.MathUtils.lerp(broadcastPitchDegrees, 65, crowd);
    const yaw = baseRollout ? (phase === 'blue_base' ? 1 : -1) * (-9 + 14 * sweep) : 0;
    if (baseRollout || jumped || change || cut) { this.pitch = pitch; this.yaw = yaw; }
    else {
      this.pitch = T.MathUtils.damp(this.pitch, pitch, 5, dt);
      this.yaw = T.MathUtils.damp(this.yaw, yaw, 5, dt);
    }
    const punchPull = T.MathUtils.lerp(0.145, 0.065, this.teamfightCalm);
    const orbit = nexusShot ? nexusOrbit(shattered ? this.finaleSeconds : -1, this.dist, this.losingSide)
      : { pitch: T.MathUtils.degToRad(this.pitch - (6 - 5 * this.teamfightCalm) * punch), yaw: T.MathUtils.degToRad(this.yaw),
        distance: this.dist * (1 - punchPull * punch) };
    const cameraDist = Math.max(MIN_CAMERA_DISTANCE, orbit.distance), horizontal = Math.cos(orbit.pitch) * cameraDist;
    this.lastCameraDist = cameraDist;
    this.camera.position.set(Math.sin(orbit.yaw) * horizontal, Math.sin(orbit.pitch) * cameraDist,
      Math.cos(orbit.yaw) * horizontal).add(this.focus);
    if (nexusShot && shattered && !reducedMotion && this.finaleSeconds < 0.42) {
      const age = this.finaleSeconds, decay = 1 - age / 0.42;
      this.camera.position.z += Math.cos(age * 28) * 0.16 * decay;
      this.camera.position.x += Math.sin(age * 45) * 0.055 * decay;
    }
    this.camera.lookAt(this.focus);
    if (broadcast) {
      const { age, strength } = impact;
      const shakeScale = 1 - 0.85 * this.teamfightCalm;
      this.camera.translateX(Math.cos(age * 2.4 + punch) * strength * .088 * shakeScale);
      this.camera.translateY(Math.sin(age * 2.9 + punch) * strength * .052 * shakeScale);
    }
    this.camera.updateMatrixWorld();
    this.matrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const projectViewport = viewportProjector(this.matrix);
    let ultSpotlight = 0;
    if (allowFocus && this.teamfightCalm > 0) {
      for (const e of this.index.window(this.index.directorEvents, t - 14, t)) {
        if (e.kind !== 'cast' || e.slot !== 'R') continue;
        const age = t - e.tick;
        if (age < 0 || age >= 14) continue;
        if (projectViewport(e.position).inView || (e.targetPos && projectViewport(e.targetPos).inView)) {
          const sinEnvelope = Math.sin((Math.PI * (age + 0.5)) / 14.5);
          ultSpotlight = Math.max(ultSpotlight, 0.42 * sinEnvelope * this.teamfightCalm);
        }
      }
    }
    const vignette = Math.max(baseVignette, ultSpotlight);
    // Nearby bodies share a small amount of screen space. A second fight across the river stays independent.
    const heat = viewportCombatHeat(this.index, t, this.heatImpacts(t, hits), projectViewport);
    const clusters = fighters.flatMap(f => {
      if (heat < .35 || !projectViewport(f).inView) return [];
      let count = 0, enemy = false;
      for (const other of fighters) {
        const gap = Math.hypot(other.x - f.x, other.y - f.y);
        if (gap >= 1550) continue;
        count += 1 - T.MathUtils.smoothstep(gap, 620, 1550);
        if (sideOf(other.id) !== sideOf(f.id)) enemy = true;
      }
      const activity = T.MathUtils.smoothstep(heat, .35, .82);
      const pressure = T.MathUtils.smoothstep(count, 2, 5) * activity;
      // Names and silhouettes already compact at five. Keep thinning decoration up to 8+.
      const decoration = T.MathUtils.smoothstep(count, 2, 8) * activity;
      return enemy && pressure > 0 ? [{ ...world(f), pressure, decoration }] : [];
    });
    const pressureAt = (x: number, z: number, kind?: 'decoration') => {
      let weight = 0;
      for (const p of clusters) {
        const d2 = (x - p.x) ** 2 + (z - p.z) ** 2;
        if (d2 < 1.69) weight = Math.max(weight, (kind ? p.decoration : p.pressure) * (1 - T.MathUtils.smoothstep(d2, .16, 1.69)));
      }
      return weight;
    };
    this.lastTime = t;
    this.view = mode;
    const rolloutSide = phase === 'blue_base' ? 'blue' : phase === 'red_base' ? 'red' : undefined;
    return { states, rolloutSide, terminal, shattered, jumped, change, startCut, vignette, cutOpacity: 1 - .06 * (this.settleRemaining / cutSettleMs) ** 2,
      cameraDist, cameraMode: mode, projectViewport, impacts: hits, spells, transitions, turretShots,
      viewportCombatHeat: heat, pressureAt };
  }
}
