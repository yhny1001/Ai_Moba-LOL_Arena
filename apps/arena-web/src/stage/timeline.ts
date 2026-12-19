import type { ChampionProfile } from '../data/champion-profile.js';
import type { AnimBinding, FaceState, LayeredAnimInput } from '@arena/voxkit';

import { layeredChampion, massControlBeats, rangedAttack, skillSlot, stageOfCast, type Lineup } from './skillPresentation.js';
import { HITSTOP_MS, SLOW_MO_MS, SLOW_MO_RATE, impactEnvelope, RIFT_MAP_SPEC, SEAT_IDS, sideOf, type HighlightMarker, type ReplayEvent, type ReplayFrameState, type SeatId, type Vec2 } from '@arena/protocol';
import { announcementTrack, type Announcement } from '../hud/announcer.js';
import { championKey, clamp, heroes as champions } from '../data/catalog.js';
import { CombatCues, summonerSpell } from './combatCues.js';
import { damageLedgers, upper, type Entity } from '../data/demo-replay.js';
import { isEpicMonster, latest, type ReplayIndex } from '../services/replayIndex.js';

export class PoseTimeline {
  constructor(
    readonly index: ReplayIndex,
    private readonly cues = new CombatCues(index),
  ) {}
  layered(
    id: SeatId,
    hero: ChampionProfile,
    t: number,
    dtSec: number,
    state: ReplayFrameState,
    states: readonly (ReplayFrameState | undefined)[],
    yaw: number,
    movement: number | undefined,
    recentHits: ReturnType<CombatCues['recent']> = this.cues.recent(t),
  ): { input: LayeredAnimInput; lift: number; ghost: boolean; recoil: number } | undefined {
    const entity = this.index.replay.entities[this.index.heroes[id]];
    const air = latest(this.index.airborne.get(entity?.id ?? '') ?? [], t);
    const airborne = air && t < air.tick + air.durationTicks ? air : undefined;
    const emote = latest(this.index.emotes[id], t);
    const gesture = emote && t < emote.tick + 28 ? emote : undefined;
    const form = latest(this.index.transforms[id], t);
    if (!layeredChampion(hero) && !airborne && !gesture && !form?.active) return;
    let binding: AnimBinding | undefined,
      progress = 0,
      aim = 0,
      lift = 0,
      recoil = 0,
      face: FaceState | undefined;
    for (const hit of recentHits) {
      if (hit.seat !== id || hit.damage <= 0) continue;
      const hitAge = t - hit.tick;
      if (hitAge < 0 || hitAge >= 4.5) continue;
      if (hit.damage >= 45 || hit.damage >= hit.maxHp * 0.05 || hit.skillHit) {
        const peak = hit.ultimate || hit.damage >= hit.maxHp * 0.15
          ? 1
          : clamp(0.62 + hit.damage / Math.max(180, hit.maxHp * 0.22), 0.62, 1);
        const ramp = clamp((hitAge + 0.08) / 0.35, 0, 1);
        const decay = 1 - hitAge / 4.5;
        recoil = Math.max(recoil, peak * ramp * decay * decay * (3 - 2 * decay));
      }
    }
    const moving = movement !== undefined || state.pose === 'move';
    const heroIdx = this.index.heroes[id];
    const speed = moving && heroIdx >= 0 ? this.index.speed(heroIdx, t) : 0;
    const ranged = rangedAttack(this.index, id, hero, t);
    const aaLife = ranged ? 8 : 9;
    const input: LayeredAnimInput = {
      timeSec: t / 20,
      dtSec,
      stance: hero.weaponStance,
      gait: moving ? (speed >= 26 ? 'sprint_lean' : 'run_normal') : 'idle_breath',
    };
    const priorityOf = (c: Cast) => {
      if (c.slot === 'R') return 3;
      if (c.slot === 'Q' || c.slot === 'W' || c.slot === 'E') return 2;
      if (c.slot === 'ITEM_ACTIVE') return 1;
      if (c.slot === 'SUMMONER_1' || c.slot === 'SUMMONER_2')
        return summonerSpell(this.index, c) === 'teleport' ? -1 : 1;
      return c.slot === 'AA' ? 0 : -1;
    };
    const timingOf = (c: Cast) => {
      const s = skillSlot(c.slot),
        sk = s && hero.kit[s];
      const life = s ? Math.max(s === 'R' ? 16 : 10, Math.min(30, (sk?.primitives[0]?.castDelayTicks ?? 0) + 7)) : aaLife;
      return { life, speedScale: sk?.anim?.speedScale ?? 1 };
    };
    const recentCasts = this.index.window(this.index.casts[id], t - 30, t);
    let cast: Cast | undefined,
      bestPriority = -1,
      recentAimCast: { cast: Cast; afterTicks: number } | undefined;
    for (let k = recentCasts.length - 1; k >= 0; k--) {
      const candidate = recentCasts[k]!,
        prio = priorityOf(candidate);
      if (prio < 0) continue;
      const { life: candLife, speedScale: candSpeed } = timingOf(candidate);
      const norm = ((t - candidate.tick) / candLife) * candSpeed;
      if (norm < 0) continue;
      if (norm >= 1) {
        const afterTicks = t - (candidate.tick + candLife / candSpeed);
        if (!recentAimCast && afterTicks >= 0 && afterTicks < 6) {
          recentAimCast = { cast: candidate, afterTicks };
        }
        continue;
      }
      if (!cast) {
        cast = candidate;
        bestPriority = prio;
      } else if (prio > bestPriority && norm < 0.88) {
        cast = candidate;
        bestPriority = prio;
      }
    }
    let ghost = false;
    if (airborne) {
      progress = (t - airborne.tick) / airborne.durationTicks;
      lift = 0.72 * (airborne.heightBps / 10000) * 4 * progress * (1 - progress);
      binding = { style: 'airborne_tumble', airArc: 0 };
      input.gait = 'airborne_float';
      face = 'dizzy';
    } else if (state.pose === 'stunned') {
      face = 'dizzy';
    } else if (cast) {
      const slot = skillSlot(cast.slot),
        skill = slot && hero.kit[slot];
      const action: AnimBinding = skill?.anim ?? {
        style: slot || cast.slot !== 'AA' ? 'rapid_cast' : ranged ? 'aa_shoot_recoil' : 'aa_slash_combo',
      };
      const stage = skill ? stageOfCast(this.index, cast, skill) : 0;
      const key = championKey(hero);
      const brittleClap =
        key === 'ornn' &&
        cast.slot === 'AA' &&
        this.index.window(this.index.procs, cast.tick, cast.tick + 9).some((p) => p.sourceSeat === id && p.markId === 'ornn_brittle');
      const cycle = skill?.primitives.find((p) => p.id === 'P24');
      const followup = stage && skill?.primitives.find((p) => p.id === 'P23')?.followup;
      const twoStageOverride =
        brittleClap
          ? 'slash_heavy'
          : key === 'camille' && slot === 'E' && stage > 0
            ? 'flying_kick'
            : key === 'swain' && slot === 'E' && stage > 0
              ? 'hook_throw_pull'
              : undefined;
      const followStyle =
        twoStageOverride ??
        (followup &&
          (followup.kind === 'swap'
            ? 'dash_lean'
            : followup.kind === 'dash_to_mark'
              ? key === 'leesin' && slot === 'Q'
                ? 'flying_kick'
                : 'dash_lean'
              : undefined));
      const style = cycle?.stages[stage]?.anim ?? (followStyle || action.style);
      const life = slot
        ? Math.max(slot === 'R' ? 16 : 10, Math.min(30, (skill?.primitives[0]?.castDelayTicks ?? 0) + 7))
        : aaLife;
      progress = (t - cast.tick) / life;
      if (progress * (action.speedScale ?? 1) < 1) {
        binding = {
          ...action,
          style,
          upperBodyOnly: !slot || skill?.castWhileMoving || action.upperBodyOnly,
          // An empty preset also disables the rig's default slash ribbon.
          trailPreset: cast.slot === 'AA' ? '' :
            action.trailPreset ??
            (slot === 'R' || /slash|spin|sweep|kick|leap/.test(style) ? (skill?.vfxTheme ?? hero.vfxTheme) : undefined),
        };
        const target = (cast.targetId && states[this.index.ids.get(cast.targetId) ?? -1]) || cast.targetPos;
        if (target && Math.hypot(target.x - state.x, target.y - state.y) > 1) {
          const angle = Math.atan2(target.x - state.x, state.y - target.y) - yaw;
          aim = Math.atan2(Math.sin(angle), Math.cos(angle));
        }
        ghost =
          ['dash_lean', 'tumble_roll', 'backflip_shot', 'flying_kick', 'high_arc_pounce', 'unstoppable_ram'].includes(
            style,
          ) || !!skill?.primitives.some((p) => p.id === 'P26');
        if (style === 'tumble_roll') input.gait = 'dash_roll';
        if (style === 'stealth_crouch') input.gait = 'stealth_creep';
        if (slot === 'R') face = 'fierce';
      }
    } else if (moving && recentAimCast) {
      const c = recentAimCast.cast;
      const target = (c.targetId && states[this.index.ids.get(c.targetId) ?? -1]) || c.targetPos;
      if (target && Math.hypot(target.x - state.x, target.y - state.y) > 1) {
        const angle = Math.atan2(target.x - state.x, state.y - target.y) - yaw;
        const u = 1 - recentAimCast.afterTicks / 6;
        aim = Math.atan2(Math.sin(angle), Math.cos(angle)) * u * u * (3 - 2 * u);
      }
    }
    if (!binding && (gesture || state.pose === 'recall')) {
      binding = { style: 'recall_and_taunt' };
      progress = gesture ? (t - gesture.tick) / 28 : (t % 32) / 32;
    }
    if (!airborne && state.pose !== 'stunned') {
      if (
        (gesture && gesture.emote !== 'recall') ||
        this.index.window(this.index.kills, t - 38, t).some((k) => k.killer === id)
      )
        face = 'happy';
      else if (form?.active) face = 'fierce';
      else if (championKey(hero) === 'darius') {
        const passive = hero.kit.passive.effect;
        const ticks =
          passive?.kind === 'primitive' && passive.primitive.id === 'P22' ? passive.primitive.durationTicks : 100;
        if (this.index.window(this.index.procs, t - ticks + 1, t).some((p) => p.sourceSeat === id && p.stacks >= 5))
          face = 'fierce';
      }
      if (this.index.window(this.index.casts[id], t - 3, t).some((c) => summonerSpell(this.index, c) === 'flash'))
        ghost = true;
    }
    return { input: { ...input, binding, progress, upperAimYawOffset: aim, face }, lift, ghost, recoil: clamp(recoil, 0, 1) };
  }
  sample(id: SeatId, t: number, hits: ReturnType<CombatCues['recent']> = this.cues.recent(t)) {
    const casts = this.index.casts[id],
      n = upper(casts, t, (r) => r.tick);
    const ahead = (casts[n]?.tick ?? Infinity) - t,
      age = t - (casts[n - 1]?.tick ?? -Infinity);
    const windup = ahead <= 8 ? (1 - ahead / 8) ** 1.5 : 0,
      strike = age < 6 ? (1 - age / 6) ** 2 : 0;
    const hit = hits.filter((h) => h.seat === id && h.damage > 0).at(-1);
    // The authored exhibition holds victims at one HP until its scheduled kill.
    const contact = damageLedgers.has(this.index.replay)
      ? this.index
          .window(this.index.actions, t - 2.8, t)
          .filter((e) => e.kind === 'cast' && this.index.ids.get(e.targetId ?? '') === this.index.heroes[id])
          .at(-1)
      : undefined;
    const impactTick = Math.max(hit?.tick ?? -Infinity, contact?.tick ?? -Infinity);
    return { windup, strike, flash: clamp(1 - (t - impactTick) / 2.8, 0, 1),
      impact: hit?.tick === impactTick ? hit : undefined };
  }
}
export type HitstopMark = Pick<HighlightMarker, 'tick' | 'position'> & {
  kind: HighlightMarker['kind'] | 'kill' | 'shutdown' | 'elder' | 'mass_control';
};
const majorBeats = new Set<HitstopMark['kind']>(['first_blood', 'multi_kill', 'steal', 'ace', 'shutdown', 'baron', 'elder', 'mass_control']);
export const isHitstopHighlight = (m: HitstopMark) => majorBeats.has(m.kind) || m.kind === 'solo_kill' || m.kind === 'kill';
const killBeats: Partial<Record<Announcement['tag'], HitstopMark['kind']>> = {
  'FIRST BLOOD': 'first_blood', ACE: 'ace', SHUTDOWN: 'shutdown', 'DOUBLE KILL': 'multi_kill',
  'TRIPLE KILL': 'multi_kill', 'QUADRA KILL': 'multi_kill', 'PENTA KILL': 'multi_kill',
};

function pacedMarks(marks: readonly HitstopMark[]) {
  let last = -Infinity;
  return marks.filter(m => {
    if (!isHitstopHighlight(m) || m.tick === last || (!majorBeats.has(m.kind) && m.tick - last < 40)) return false;
    last = m.tick;
    return true;
  });
}

const cinematics = new WeakMap<ReplayIndex, { champions?: Lineup; marks: HitstopMark[]; goldKills: Set<ReplayIndex['kills'][number]> }>();
export function replayCinematics(index: ReplayIndex, announcements?: readonly Announcement[], champions?: Lineup) {
  const cached = cinematics.get(index);
  if (cached && (!champions || champions === cached.champions)) return cached;
  const authored = index.replay.highlights.filter(isHitstopHighlight);
  const byTick = new Map<number, HitstopMark>();
  const add = (m: HitstopMark) => {
    const old = byTick.get(m.tick);
    if (!old || !majorBeats.has(old.kind)) byTick.set(m.tick, m);
  };
  for (const m of authored) add(m);
  const rows = (announcements ?? announcementTrack(index.replay)).filter(row => row.victim);
  const goldKills = new Set<ReplayIndex['kills'][number]>();
  const eventTicks = new Set([...index.kills, ...index.objectives].map(e => e.tick));
  const addEvent = (tick: number, position: Vec2, kind: HitstopMark['kind']) => {
    const near = index.window(authored, tick - 10, tick + 10)
      .filter(m => (m.tick === tick || !eventTicks.has(m.tick)) && distance(m.position, position) <= 900)
      .sort((a, b) => Math.abs(a.tick - tick) - Math.abs(b.tick - tick))[0];
    add({ tick: near?.tick ?? tick, position: near?.position ?? position, kind });
    return near;
  };
  for (const kill of index.kills) {
    if (!kill.killer) continue;
    const row = index.window(rows, kill.tick, kill.tick).find(r => r.victim === kill.victim);
    const beat = row && [row.tag, ...row.secondaryTags ?? []].map(tag => killBeats[tag]).find(Boolean);
    const nearby = addEvent(kill.tick, kill.position, beat ?? 'kill');
    if (beat || kill.bountyGold || (nearby && majorBeats.has(nearby.kind))) goldKills.add(kill);
  }
  for (const e of index.objectives) {
    if (e.stolen || e.monster === 'baron' || e.monster === 'elder_dragon')
      addEvent(e.tick, e.position, e.stolen ? 'steal' : e.monster === 'baron' ? 'baron' : 'elder');
  }
  for (const beat of massControlBeats(index,champions)) add({ ...beat, kind: 'mass_control' });
  const track = { champions, marks: pacedMarks([...byTick.values()].sort((a, b) => a.tick - b.tick)), goldKills };
  cinematics.set(index, track);
  return track;
}
export { HITSTOP_MS, SLOW_MO_MS };

export interface TeamfightWindow {
  readonly startTick: number;
  readonly endTick: number;
  readonly peakFighters: number;
  readonly center: Vec2;
}

export class BroadcastClock {
  readonly highlights: readonly HitstopMark[];
  tick: number;
  playing = true;
  speed = 1;
  cinematic = true;
  private freeze = 0;
  private highlightPosition?: Vec2;
  private slow = 0;
  private teamfightWindows: readonly TeamfightWindow[] = [];
  constructor(
    readonly duration: number,
    highlights: readonly (HighlightMarker | HitstopMark)[],
    tick = 0,
  ) {
    this.highlights = pacedMarks(highlights);
    this.tick = clamp(tick, 0, duration);
  }
  /** Stores read-only teamfight analysis windows for post-match editing without altering live broadcast playback speed. */
  setTeamfightWindows(windows: readonly TeamfightWindow[]): this {
    this.teamfightWindows = [...windows].sort((a, b) => a.startTick - b.startTick);
    return this;
  }
  get registeredTeamfightWindows(): readonly TeamfightWindow[] {
    return this.teamfightWindows;
  }
  seek(t: number) {
    this.tick = clamp(t, 0, this.duration);
    this.freeze = this.slow = 0;
  }
  setCinematic(value: boolean) {
    this.cinematic = value;
    if (!value) this.freeze = this.slow = 0;
  }
  get hitstopActive() { return this.freeze > 0; }
  get hitstopFocus() { return this.hitstopActive ? this.highlightPosition : undefined; }
  get slowMoProgress() { return this.slow > 0 && !this.hitstopActive ? 1 - this.slow / SLOW_MO_MS : 0; }
  get cinematicStrength() {
    return impactEnvelope(this.freeze ? HITSTOP_MS - this.freeze : HITSTOP_MS + SLOW_MO_MS - this.slow);
  }
  get multiplier() {
    return this.freeze > 0 ? 0 : this.slow > 0 ? SLOW_MO_RATE : 1;
  }
  get effectiveSpeed(): number {
    return this.speed * this.multiplier;
  }
  advance(ms: number) {
    if (!this.playing) return this.tick;
    let time = clamp(ms, 0, 150);
    let next = upper(this.highlights, this.tick, m => m.tick);
    while (time > 0) {
      const held = Math.min(time, this.freeze);
      this.freeze -= held;
      time -= held;
      if (!time) break;
      const rate = this.speed * (this.slow ? SLOW_MO_RATE : 1) / 50;
      const step = this.slow ? Math.min(time, this.slow) : time;
      const mark = this.cinematic && this.highlights[next];
      if (mark && mark.tick <= this.tick + step * rate + 1e-9 && rate > 0) {
        time = Math.max(0, time - (mark.tick - this.tick) / rate);
        this.tick = mark.tick;
        this.highlightPosition = mark.position;
        this.freeze = HITSTOP_MS;
        this.slow = SLOW_MO_MS;
        next++;
      } else {
        this.tick = Math.min(this.duration, this.tick + step * rate);
        this.slow = Math.max(0, this.slow - step);
        time -= step;
      }
    }
    if (this.tick >= this.duration) this.playing = false;
    return this.tick;
  }
}
export type CameraMode = 'auto' | 'aerial' | 'follow' | 'free';
type Fighter = Vec2 & { id: SeatId; active: boolean };
export const broadcastPitchDegrees = 49;
export const laningDistance = 6.8;
const elevation = broadcastPitchDegrees * Math.PI / 180;
const halfFov = Math.tan(15 * Math.PI / 180);
const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const turrets = new Set(RIFT_MAP_SPEC.structures.filter(s => s.kind === 'turret').map(s => s.id));

/** Fit live combat to the unobstructed middle of a 30° broadcast lens. */
export function frameEngagement(aim: Vec2, heroes: readonly Fighter[], aspect: number, soloDistance = laningDistance) {
  const nearby = heroes.filter(h => distance(h, aim) < 3400);
  const fighters = nearby.filter(h => h.active || nearby.some(o => sideOf(o.id) !== sideOf(h.id)
    && distance(o, h) <= 1500)).map(h => {
    // A fighter crossing the edge of the composition should release the lens gradually.
    const edge = clamp((3400 - distance(h, aim)) / 800, 0, 1);
    const weight = edge * edge * (3 - 2 * edge);
    return { x: aim.x + (h.x - aim.x) * weight, y: aim.y + (h.y - aim.y) * weight, weight };
  });
  if (fighters.length < 2) return { center: aim, distance: soloDistance, lensZoom: 1 };
  const xs = fighters.map(h => h.x), ys = fighters.map(h => h.y);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.max(...ys), bottom = Math.min(...ys);
  const center = { x: aim.x * .18 + (left + right) * .41, y: aim.y * .18 + (top + bottom) * .41 };
  const units = RIFT_MAP_SPEC.unitsPerMeter;
  const radius = Math.hypot(right - left, top - bottom) / (2 * units);
  const count = fighters.reduce((sum, h) => sum + h.weight, 0);
  const composition = laningDistance + Math.max(0, radius - .45) * 1.65 + Math.max(0, count - 2) * .38;
  const maxDistance = 15.5;
  let fit = 0, lensZoom = 1;
  for (const h of fighters) {
    const dx = Math.abs(h.x - center.x) / units, z = (center.y - h.y) / units;
    const halfWidth = (dx + .48) / (halfFov * aspect * .72);
    const halfHeight = (Math.abs(z) * Math.sin(elevation) + .57) / (halfFov * .71);
    const depth = z * Math.cos(elevation), extent = Math.max(halfWidth, halfHeight);
    fit = Math.max(fit, depth + extent);
    // At the dolly limit a narrow viewport can still need a wider lens to include both flanks.
    lensZoom = Math.min(lensZoom, (maxDistance - depth) / extent);
  }
  return { center, distance: clamp(Math.max(composition, fit), laningDistance, maxDistance), lensZoom };
}

function impactEventWeight(e: ReplayEvent): number {
  return e.kind === 'kill' ? 1 : e.kind === 'epic_objective' ? 1.1 :
    e.kind === 'cast' && e.slot === 'R' ? .58 :
    e.kind === 'structure_destroyed' && turrets.has(e.structureId) ? .85 : 0;
}

export function cameraImpact(index: ReplayIndex, tick: number, aim: Vec2) {
  const recentMajor = index.window(index.directorEvents, tick - 24, tick).filter(e =>
    impactEventWeight(e) > 0 && Math.hypot(e.position.x - aim.x, e.position.y - aim.y) < 3200 * 1.45);
  const crowdedMajor = recentMajor.length >= 2;
  const firstMajor = recentMajor[0];
  let strength = 0, age = 0;
  for (const e of index.window(index.directorEvents, tick - 7, tick)) {
    const weight = impactEventWeight(e);
    if (!weight) continue;
    const damp = crowdedMajor && e !== firstMajor && e.kind === 'cast' && e.slot === 'R' ? 0.55 : 1;
    const elapsed = tick - e.tick;
    const pulse = weight * damp * (1 - elapsed / 7) ** 2 * clamp(1.45 - Math.hypot(e.position.x - aim.x, e.position.y - aim.y) / 3200, 0, 1);
    if (pulse > strength) { strength = pulse; age = elapsed; }
  }
  return { strength, age };
}
type LiveFighter = Fighter & { bit: number; danger: boolean; moving: boolean; farming: boolean };
type FightContext = { index: ReplayIndex; heroes: readonly (Vec2 & { id: SeatId })[] };
type CampRef = { index: number; kind: string; homeSide?: 'blue' | 'red' };
type JungleBeat = { seat: 'B2' | 'R2'; position: Vec2; score: number; hot: boolean; cooldown: number };
type Cast = Extract<ReplayEvent, { kind: 'cast' }>;
const combatSlots = new Set<Cast['slot']>(['AA', 'Q', 'W', 'E', 'R']);

function combatSummoner(index: ReplayIndex, e: Cast) {
  const spell = summonerSpell(index, e);
  return !!spell && spell !== 'teleport' && spell !== 'smite';
}

export function recentlyFighting(index: ReplayIndex, id: SeatId, state: ReplayFrameState, t: number, pvpOnly = false) {
  const combatPose = state.pose === 'attack' || state.pose === 'cast' || state.pose === 'stunned';
  if (state.pose === 'stunned' || (!pvpOnly && combatPose)) return true;
  const casts = index.casts[id];
  let recorded = false;
  for (let i = upper(casts, t, e => e.tick) - 1; i >= 0; i--) {
    const cast = casts[i]!;
    if (t - cast.tick >= 28) break;
    recorded = true;
    if (!combatSlots.has(cast.slot) && !combatSummoner(index, cast)) continue;
    if (!pvpOnly || !cast.targetId) return true;
    const target = index.replay.entities[index.ids.get(cast.targetId) ?? -1];
    if (target?.kind === 'hero' && sideOf(target.seatId) !== sideOf(id)) return true;
  }
  // Pose-only replays can still show a duel. A recorded last-hit is peaceful CS.
  return combatPose && !recorded;
}

function pvpCast(e: Cast, { index, heroes }: FightContext) {
  const side = sideOf(e.seatId);
  const target = e.targetId ? index.replay.entities[index.ids.get(e.targetId) ?? -1] : undefined;
  if (target?.kind === 'hero' && sideOf(target.seatId) !== side) return true;
  const caster = heroes.find(h => h.id === e.seatId), reach = e.slot === 'R' ? 2200 : 1700;
  return heroes.some(h => sideOf(h.id) !== side && (distance(h, e.position) <= reach ||
    (e.targetPos && distance(h, e.targetPos) <= reach) || (caster && distance(h, caster) <= reach)));
}

const teamfightWindowCache = new WeakMap<ReplayIndex, readonly TeamfightWindow[]>();

export function computeTeamfightWindows(index: ReplayIndex): TeamfightWindow[] {
  const cached = teamfightWindowCache.get(index);
  if (cached) return [...cached];
  const duration = index.replay.header.durationTicks;
  const heroSeats = SEAT_IDS.filter(id => index.heroes[id] >= 0);
  const blueSeats = heroSeats.filter(id => sideOf(id) === 'blue');
  const redSeats = heroSeats.filter(id => sideOf(id) === 'red');
  if (duration <= 0 || heroSeats.length < 5 || blueSeats.length < 2 || redSeats.length < 2) {
    teamfightWindowCache.set(index, []);
    return [];
  }
  const TEAMFIGHT_CLUSTER_RADIUS = 2600;
  const PRE_ROLL_TICKS = 6;
  const SUSTAIN_DROP_TICKS = 32;
  const MIN_DURATION_TICKS = 16;
  const MERGE_GAP_TICKS = 40;
  const MERGE_MAX_DISTANCE = 3800;
  const SCAN_STEP = 4;

  type ScanHero = { id: SeatId; side: 'blue' | 'red'; x: number; y: number; fighting: boolean };
  type ClusterEval = { count: number; blue: number; red: number; fighting: number; engageUlt: boolean; center: Vec2 };
  type RawSegment = {
    rawStart: number;
    lastSustained: number;
    peakFighters: number;
    sumX: number;
    sumY: number;
    weight: number;
    lastCenter: Vec2;
  };

  const rawSegments: RawSegment[] = [];
  let active: RawSegment | undefined;

  const evalClusterAt = (seed: Vec2, alive: readonly ScanHero[], t: number, context: FightContext): ClusterEval | undefined => {
    const members = alive.filter(h => distance(h, seed) <= TEAMFIGHT_CLUSTER_RADIUS);
    if (members.length < 4) return undefined;
    let blue = 0, red = 0, fighting = 0, sumX = 0, sumY = 0;
    for (const m of members) {
      if (m.side === 'blue') blue++;
      else red++;
      if (m.fighting) fighting++;
      sumX += m.x;
      sumY += m.y;
    }
    if (blue < 1 || red < 1) return undefined;
    const center = { x: sumX / members.length, y: sumY / members.length };
    const engageUlt = members.some(m =>
      index.window(index.casts[m.id], t - 16, t).some(c => {
        if (c.slot !== 'R') return false;
        if (c.targetId) {
          const ent = index.replay.entities[index.ids.get(c.targetId) ?? -1];
          return ent?.kind === 'hero' && sideOf(ent.seatId) !== m.side;
        }
        return pvpCast(c, context);
      }),
    );
    return { count: members.length, blue, red, fighting, engageUlt, center };
  };

  const scanTick = (t: number) => {
    const frame = index.frame(t);
    const alive: ScanHero[] = [];
    let aliveBlue = 0, aliveRed = 0;
    for (const id of heroSeats) {
      const s = frame[index.heroes[id]];
      if (!s?.hp || s.pose === 'dead') continue;
      const side = sideOf(id);
      if (side === 'blue') aliveBlue++;
      else aliveRed++;
      alive.push({ id, side, x: s.x, y: s.y, fighting: recentlyFighting(index, id, s, t, true) });
    }
    const seeds: Vec2[] = [];
    if (alive.length >= 4 && aliveBlue >= 1 && aliveRed >= 1) {
      for (const h of alive) seeds.push({ x: h.x, y: h.y });
      for (const b of alive) {
        if (b.side !== 'blue') continue;
        for (const r of alive) {
          if (r.side !== 'red') continue;
          if (distance(b, r) <= TEAMFIGHT_CLUSTER_RADIUS * 2) {
            seeds.push({ x: (b.x + r.x) * 0.5, y: (b.y + r.y) * 0.5 });
          }
        }
      }
    }
    const context: FightContext = { index, heroes: alive };
    if (active) {
      let bestSustain: ClusterEval | undefined;
      for (const seed of seeds) {
        if (distance(seed, active.lastCenter) > 3800) continue;
        const cluster = evalClusterAt(seed, alive, t, context);
        if (!cluster || cluster.count < 4) continue;
        const recentLocalKill = index.window(index.kills, t - 20, t).some(k => distance(k.position, cluster.center) <= TEAMFIGHT_CLUSTER_RADIUS);
        if (cluster.fighting >= 1 || cluster.engageUlt || recentLocalKill) {
          if (
            !bestSustain ||
            cluster.count > bestSustain.count ||
            (cluster.count === bestSustain.count && cluster.fighting > bestSustain.fighting)
          ) {
            bestSustain = cluster;
          }
        }
      }
      if (bestSustain) {
        active.lastSustained = t;
        active.peakFighters = Math.max(active.peakFighters, bestSustain.count);
        active.sumX += bestSustain.center.x * bestSustain.count;
        active.sumY += bestSustain.center.y * bestSustain.count;
        active.weight += bestSustain.count;
        active.lastCenter = bestSustain.center;
        return;
      }
      if (t - active.lastSustained > SUSTAIN_DROP_TICKS) {
        rawSegments.push(active);
        active = undefined;
      } else {
        return;
      }
    }

    if (alive.length < 5 || aliveBlue < 2 || aliveRed < 2) return;
    let bestIgnite: ClusterEval | undefined;
    for (const seed of seeds) {
      const cluster = evalClusterAt(seed, alive, t, context);
      if (!cluster || cluster.count < 5 || cluster.blue < 2 || cluster.red < 2) continue;
      if (cluster.fighting < 3 && !cluster.engageUlt) continue;
      if (
        !bestIgnite ||
        cluster.count > bestIgnite.count ||
        (cluster.count === bestIgnite.count && cluster.fighting > bestIgnite.fighting)
      ) {
        bestIgnite = cluster;
      }
    }
    if (bestIgnite) {
      active = {
        rawStart: t,
        lastSustained: t,
        peakFighters: bestIgnite.count,
        sumX: bestIgnite.center.x * bestIgnite.count,
        sumY: bestIgnite.center.y * bestIgnite.count,
        weight: bestIgnite.count,
        lastCenter: bestIgnite.center,
      };
    }
  };

  for (let t = 0; t <= duration; t += SCAN_STEP) scanTick(t);
  if (duration % SCAN_STEP !== 0) scanTick(duration);
  if (active) rawSegments.push(active);

  const filtered: TeamfightWindow[] = [];
  for (const seg of rawSegments) {
    if (seg.lastSustained <= seg.rawStart) continue;
    const startTick = Math.max(0, seg.rawStart - PRE_ROLL_TICKS);
    const endTick = Math.min(duration, seg.lastSustained);
    if (endTick - startTick < MIN_DURATION_TICKS) continue;
    filtered.push({
      startTick,
      endTick,
      peakFighters: seg.peakFighters,
      center: {
        x: Math.round(seg.sumX / seg.weight),
        y: Math.round(seg.sumY / seg.weight),
      },
    });
  }

  const merged: TeamfightWindow[] = [];
  for (const win of filtered) {
    const prev = merged.at(-1);
    if (prev && win.startTick - prev.endTick <= MERGE_GAP_TICKS && distance(prev.center, win.center) <= MERGE_MAX_DISTANCE) {
      const prevSpan = Math.max(1, prev.endTick - prev.startTick);
      const curSpan = Math.max(1, win.endTick - win.startTick);
      const totalSpan = prevSpan + curSpan;
      merged[merged.length - 1] = {
        startTick: prev.startTick,
        endTick: Math.max(prev.endTick, win.endTick),
        peakFighters: Math.max(prev.peakFighters, win.peakFighters),
        center: {
          x: Math.round((prev.center.x * prevSpan + win.center.x * curSpan) / totalSpan),
          y: Math.round((prev.center.y * prevSpan + win.center.y * curSpan) / totalSpan),
        },
      };
    } else {
      merged.push(win);
    }
  }

  teamfightWindowCache.set(index, merged);
  return [...merged];
}

export function heat(e: ReplayEvent, remaining: number, context?: FightContext) {
  if (remaining < 0 || remaining > 50) return 0;
  let weight: number;
  switch (e.kind) {
    case 'epic_objective': weight = e.stolen ? 205 : remaining <= 40 ? 146 : 105; break;
    case 'kill': weight = 80; break;
    case 'structure_destroyed': case 'turret_plate': weight = 50; break;
    case 'contract_locked':
      if (context && !context.heroes.some(h => sideOf(h.id) !== sideOf(e.contract.initiator) && distance(h, e.position) <= 2600)) return 0;
      weight = 14;
      break;
    case 'cast': {
      if (e.slot === 'AA' || e.slot === 'WARD' || e.slot === 'ITEM_ACTIVE') return 0;
      if ((e.slot === 'SUMMONER_1' || e.slot === 'SUMMONER_2') && !(context && combatSummoner(context.index, e))) return 0;
      if (context && !pvpCast(e, context)) return 0;
      weight = e.slot === 'R' ? 38 : 25;
      break;
    }
    default: return 0;
  }
  return weight * (1 - remaining / 165);
}

type Signal = { event: ReplayEvent; score: number };
type Engagement = { position: Vec2; score: number; trading: boolean; danger: boolean; count: number };

// Two waves can face off outside combat range. Show that approach only as relief for a quiet lane.
function laneApproaches(heroes: readonly LiveFighter[]): Engagement[] {
  const fronts: Engagement[] = [];
  for (const blue of heroes.filter(h => sideOf(h.id) === 'blue' && h.id !== 'B2')) {
    for (const red of heroes) {
      if (sideOf(red.id) !== 'red' || red.id === 'R2') continue;
      const gap = distance(blue, red);
      if (gap > 2400 && gap <= 4500) fronts.push({ position: { x: (blue.x + red.x) / 2, y: (blue.y + red.y) / 2 },
        score: 32 - gap / 1200, trading: false, danger: false, count: 2 });
    }
  }
  return fronts.sort((a, b) => b.score - a.score);
}

function liveFighters(index: ReplayIndex, frame: readonly (ReplayFrameState | undefined)[], t: number): LiveFighter[] {
  return SEAT_IDS.flatMap((id, i) => {
    const s = frame[index.heroes[id]];
    if (!s?.hp || s.pose === 'dead') return [];
    const maxHp = latest(index.stats[id], t)?.maxHp ?? champions.get(index.replay.header.roster[id].championId)?.baseStats.health ?? s.hp;
    const active = recentlyFighting(index, id, s, t, true);
    const farming = (id === 'B2' || id === 'R2') && (s.pose === 'attack' || s.pose === 'cast' || recentlyFighting(index, id, s, t, false));
    return [{ id, bit: 1 << i, x: s.x, y: s.y, active, danger: s.hp < .4 * maxHp, moving: s.pose === 'move', farming }];
  });
}

function engagements(heroes: readonly LiveFighter[], signals: readonly Signal[]): Engagement[] {
  const pairs = [];
  let engaged = 0;
  for (const blue of heroes.filter(h => sideOf(h.id) === 'blue')) {
    for (const red of heroes) {
      if (sideOf(red.id) !== 'red') continue;
      const gap = distance(blue, red);
      if (gap > 2400) continue;
      const mask = blue.bit | red.bit;
      engaged |= mask;
      pairs.push({ mask, gap, x: (blue.x + red.x) / 2, y: (blue.y + red.y) / 2, active: blue.active || red.active });
    }
  }
  const seen = new Set<number>(), zones: Engagement[] = [];
  for (const pair of pairs) {
    // Bound each shot around a contested pair. A chain of contacts can span two distinct lanes.
    const members = heroes.filter(h => (engaged & h.bit) && distance(h, pair) <= 2200);
    const mask = members.reduce((bits, h) => bits | h.bit, 0);
    if (seen.has(mask)) continue;
    seen.add(mask);
    const count = members.length, blue = members.filter(h => sideOf(h.id) === 'blue').length;
    const position = { x: members.reduce((sum, h) => sum + h.x, 0) / count, y: members.reduce((sum, h) => sum + h.y, 0) / count };
    const contacts = pairs.filter(p => (p.mask & mask) === p.mask);
    const gap = Math.min(...contacts.map(p => p.gap));
    let pressure = 0;
    for (const { event, score } of signals) {
      if (distance(event.position, position) > 2200) continue;
      const siege = event.kind === 'turret_plate' || (event.kind === 'structure_destroyed' && turrets.has(event.structureId)) ||
        (event.kind === 'cast' && turrets.has(event.targetId ?? ''));
      pressure += Math.min(15, score * .35) + (siege ? 8 : 0);
    }
    const trading = contacts.some(p => p.gap <= 2200 && p.active);
    const danger = members.some(h => h.danger);
    const red = count - blue;
    const gank = blue !== red && members.some(h => h.id === (blue > red ? 'B2' : 'R2'));
    const peacefulTwoVTwo = !trading && !danger && !gank && pressure === 0 && blue === 2 && red === 2;
    const score = 10 + 6 * count + 8 * Math.min(blue, red) - (peacefulTwoVTwo ? 14 : 0) + 8 * (1 - gap / 2400) + (gank ? 20 : 0) +
      members.reduce((sum, h) => sum + (h.active ? 5 : 0) + (h.danger ? 9 : 0), 0) + Math.min(30, pressure);
    zones.push({ position, score, trading, danger, count });
  }
  return zones.sort((a, b) => b.score - a.score);
}

function jungleBeats(
  heroes: readonly LiveFighter[],
  frame: readonly (ReplayFrameState | undefined)[],
  camps: readonly CampRef[],
  t: number,
): JungleBeat[] {
  if (!camps.length) return [];
  const aliveCamps = camps.flatMap((camp) => {
    const s = frame[camp.index];
    return s?.hp && s.pose !== 'dead' ? [{ ...camp, x: s.x, y: s.y }] : [];
  });
  const beats: JungleBeat[] = [];
  for (const jg of heroes) {
    if (jg.id !== 'B2' && jg.id !== 'R2') continue;
    const side = sideOf(jg.id);
    const fountain = RIFT_MAP_SPEC.bases[side].fountain.center;
    if (distance(jg, fountain) < 1800) continue;
    const enemies = heroes.filter((h) => sideOf(h.id) !== side);
    let nearestEnemy: LiveFighter | undefined;
    let enemyDist = Infinity;
    for (const enemy of enemies) {
      const d = distance(jg, enemy);
      if (d < enemyDist) {
        enemyDist = d;
        nearestEnemy = enemy;
      }
    }
    // Already part of a live engagement zone.
    if (enemyDist <= 2400) continue;
    const invading = side === 'blue' ? jg.x + jg.y > 17400 : jg.x + jg.y < 14600;
    const nearEnemyCamp = aliveCamps.some(
      (c) => c.kind !== 'scuttle' && c.homeSide && c.homeSide !== side && distance(jg, c) <= 1100,
    );
    const nearScuttle = aliveCamps.some((c) => c.kind === 'scuttle' && distance(jg, c) <= 1200);
    const nearAnyCamp = aliveCamps.some((c) => distance(jg, c) <= 1150);
    const routingCamp = aliveCamps.some((c) => distance(jg, c) <= 2300);
    const stalking =
      t <= 14400 &&
      !!nearestEnemy &&
      enemyDist <= 3600 &&
      heroes.some((ally) => ally.id !== jg.id && sideOf(ally.id) === side && distance(ally, nearestEnemy!) <= 2600);
    if (invading && t <= 14400 && (nearEnemyCamp || enemyDist <= 3800 || jg.farming)) {
      beats.push({ seat: jg.id, position: { x: jg.x, y: jg.y }, score: 46, hot: true, cooldown: 340 });
    } else if (nearScuttle && t >= 2320 && t <= 12000) {
      beats.push({ seat: jg.id, position: { x: jg.x, y: jg.y }, score: 44, hot: true, cooldown: 340 });
    } else if (stalking && nearestEnemy) {
      beats.push({
        seat: jg.id,
        position: { x: jg.x * 0.68 + nearestEnemy.x * 0.32, y: jg.y * 0.68 + nearestEnemy.y * 0.32 },
        score: 45,
        hot: true,
        cooldown: 320,
      });
    } else if (t >= 600 && t <= 5600 && ((nearAnyCamp && (jg.farming || jg.moving)) || (routingCamp && jg.moving))) {
      beats.push({ seat: jg.id, position: { x: jg.x, y: jg.y }, score: 38, hot: false, cooldown: 460 });
    }
  }
  return beats.sort((a, b) => b.score - a.score);
}

type DirectorTarget = {
  position: Vec2; seat?: SeatId; score: number;
  key: ReplayEvent | HighlightMarker | Entity | 'skirmish' | 'approach' | 'jungle' | 'macro' | 'survivor' | 'follow';
  urgent?: boolean; tracking?: boolean; anchored?: boolean; jungleHot?: boolean;
  eventTick?: number; priority?: number;
};
const aftermathTicks = 30;
const teleportChannelTicks = 60;
export const openingBeat = 110;
const tourBeat = 125;
const quietLimit = 160;
const dwellLimit = 240;
const fatigueRamp = 160;
export class PredictiveDirectorCamera {
  private cut = -Infinity;
  private last = -Infinity;
  private quietTicks = 0;
  private opening = true;
  private visited: { position: Vec2; tick: number }[] = [];
  private tour?: { start: number; beat: number; subject?: SeatId };
  private current?: DirectorTarget;
  private index?: ReplayIndex;
  private cues?: CombatCues;
  private epics: number[] = [];
  private camps: CampRef[] = [];
  private jungleSeen: Record<'B2' | 'R2', number> = { B2: -Infinity, R2: -Infinity };
  private teleports: ReplayIndex['casts'][SeatId] = [];

  get openingPhase() {
    if (!this.opening || !this.isMacroShot) return null;
    return this.last < openingBeat ? 'blue_base' : this.last < openingBeat * 2 ? 'red_base' : 'tour';
  }

  get isMacroShot() { return this.current?.key === 'macro'; }
  get isJungleShot() { return this.current?.key === 'jungle'; }

  checkpoint(index: ReplayIndex) {
    const current = this.current, key = current?.key;
    // The director compares targets by replay object identity, including after a handoff.
    const source = key && typeof key !== 'string'
      ? [index.replay.events.indexOf(key as ReplayEvent), index.replay.highlights.indexOf(key as HighlightMarker),
          index.replay.entities.indexOf(key as Entity)] : undefined;
    return { cut: Number.isFinite(this.cut) ? this.cut : null, last: Number.isFinite(this.last) ? this.last : null,
      quietTicks: this.quietTicks, opening: this.opening, visited: this.visited, tour: this.tour && { ...this.tour },
      jungleSeen: {
        B2: Number.isFinite(this.jungleSeen.B2) ? this.jungleSeen.B2 : null,
        R2: Number.isFinite(this.jungleSeen.R2) ? this.jungleSeen.R2 : null,
      },
      current: current && { ...current, key: typeof key === 'string' ? key : undefined }, source };
  }

  restore(index: ReplayIndex, cues: CombatCues, state: ReturnType<PredictiveDirectorCamera['checkpoint']>) {
    this.bind(index, cues);
    this.cut = state.cut ?? -Infinity;
    this.last = state.last ?? -Infinity;
    this.quietTicks = state.quietTicks;
    this.opening = state.opening;
    this.visited = state.visited;
    this.tour = state.tour && { ...state.tour };
    this.jungleSeen = {
      B2: state.jungleSeen?.B2 ?? -Infinity,
      R2: state.jungleSeen?.R2 ?? -Infinity,
    };
    const source = state.source;
    const key = state.current?.key ?? (source && (index.replay.events[source[0]!] ??
      index.replay.highlights[source[1]!] ?? index.replay.entities[source[2]!]));
    this.current = state.current && key ? { ...state.current, key } : undefined;
  }

  private freshness(position: Vec2, t: number) {
    const visit = this.visited.find(v => distance(v.position, position) <= 2800);
    return visit ? 24 * clamp((t - visit.tick) / 1000, 0, 1) : 24;
  }

  private macroPosition(heroes: readonly LiveFighter[], t: number): Vec2 {
    if (this.opening && t < openingBeat * 2) {
      const side = t < openingBeat ? 'blue' : 'red', inward = side === 'blue' ? 1100 : -1100;
      const base = RIFT_MAP_SPEC.bases[side].fountain.center;
      const gate = { x: base.x + inward, y: base.y + inward };
      const squad = heroes.filter(h => sideOf(h.id) === side);
      if (!squad.length) return gate;
      return { x: .08 * gate.x + .92 * squad.reduce((sum, h) => sum + h.x, 0) / squad.length,
        y: .08 * gate.y + .92 * squad.reduce((sum, h) => sum + h.y, 0) / squad.length };
    }
    const tour = this.tour ??= { start: this.opening ? 2 * openingBeat : t, beat: -1 };
    const openingJungleWindow = this.opening && t >= 520 && this.camps.length > 0;
    const beat = Math.floor((t - tour.start) / (openingJungleWindow ? 95 : this.opening ? 115 : tourBeat));
    if (beat !== tour.beat || (tour.subject && !heroes.some(h => h.id === tour.subject))) {
      const phase = beat % 4;
      const side = phase === 1 ? 'blue' : phase === 3 ? 'red' : undefined;
      // After a disengage, cover the nearby survivors before moving to the next region.
      const regional = !this.opening && (beat === 0 || (beat % 3 !== 2 && t - this.cut < 360));
      let best = -Infinity;
      tour.subject = undefined;
      for (const h of heroes) {
        const allies = heroes.filter(a => sideOf(a.id) === sideOf(h.id) && distance(a, h) <= 1800);
        const progress = distance(h, RIFT_MAP_SPEC.bases[sideOf(h.id)].fountain.center);
        const nearby = this.current && distance(h, this.current.position) < 2600;
        const continuity = nearby ? (regional ? 72 : -30) : 0;
        const river = phase === 2 ? 23 - distance(h, RIFT_MAP_SPEC.center) / 320 : 0;
        const openingJungleBonus =
          openingJungleWindow && (h.id === 'B2' || h.id === 'R2') && progress >= 1800 && this.jungleSeen[h.id] < 520
            ? 46
            : 0;
        const rank = this.freshness(h, t) + continuity + river + openingJungleBonus + Math.min(2, allies.length - 1) * 7 +
          Math.min(15, progress / 600) + (side === sideOf(h.id) ? 18 : 0) - (progress < 1400 ? 28 : 0) -
          (allies.length === 1 && !h.moving && !h.farming ? 24 : 0);
        if (rank > best) { best = rank; tour.subject = h.id; }
      }
      if (openingJungleWindow && (tour.subject === 'B2' || tour.subject === 'R2')) {
        this.jungleSeen[tour.subject] = t;
      }
      tour.beat = beat;
    }
    const subject = heroes.find(h => h.id === tour.subject);
    if (!subject) return RIFT_MAP_SPEC.center;
    const group = heroes.filter(h => sideOf(h.id) === sideOf(subject.id) && distance(h, subject) <= 1800);
    return { x: group.reduce((sum, h) => sum + h.x, 0) / group.length,
      y: group.reduce((sum, h) => sum + h.y, 0) / group.length };
  }

  private bind(index: ReplayIndex, cues?: CombatCues) {
    if (index !== this.index) {
      this.index = index;
      this.cues = cues ?? new CombatCues(index);
      this.epics = index.replay.entities.flatMap((e, i) => e.kind === 'monster' &&
        isEpicMonster(e.monsterKind) ? [i] : []);
      this.camps = index.replay.entities.flatMap((e, i) => {
        if (e.kind !== 'monster') return [];
        if (isEpicMonster(e.monsterKind)) return [];
        const camp = RIFT_MAP_SPEC.camps.find((c) => c.id === e.id || c.id === e.campId);
        return [{ index: i, kind: e.monsterKind, homeSide: camp?.side }];
      });
      this.teleports = index.actions.filter((e): e is ReplayIndex['casts'][SeatId][number] =>
        e.kind === 'cast' && index.heroes[e.seatId] >= 0 && summonerSpell(index, e) === 'teleport');
      this.last = -Infinity;
    }
  }

  shot(index: ReplayIndex, t: number, follow: Vec2, frame?: readonly (ReplayFrameState | undefined)[], cues?: CombatCues) {
    this.bind(index, cues);
    const elapsed = t - this.last;
    if (elapsed < 0 || elapsed > 10) {
      this.cut = -Infinity;
      this.current = undefined;
      this.visited = [];
      this.quietTicks = 0;
      this.opening = t < 2400;
      this.tour = undefined;
      this.jungleSeen = { B2: -Infinity, R2: -Infinity };
    }
    this.last = t;
    const current = this.current, eventTick = current?.eventTick ?? -Infinity;
    const lingering = t >= eventTick && t < eventTick + aftermathTicks;
    const pendingKill = typeof current?.key === 'object' && current.key.kind === 'kill' && t < eventTick;
    const context = frame && SEAT_IDS.some(id => index.heroes[id] >= 0) ? { index, heroes: liveFighters(index, frame, t) } : undefined;
    if (context && current && current.key !== 'jungle' && t >= 520) {
      for (const h of context.heroes) {
        if ((h.id === 'B2' || h.id === 'R2') && distance(h, current.position) <= 2200) {
          this.jungleSeen[h.id] = t;
        }
      }
    }
    const signals: Signal[] = [];
    for (const event of index.window(index.directorEvents, t - aftermathTicks, t + 50)) {
      const score = heat(event, Math.max(0, event.tick - t), context);
      if (score || (event.kind === 'cast' && event.slot === 'AA' && turrets.has(event.targetId ?? ''))) signals.push({ event, score });
    }
    const zones = context ? engagements(context.heroes, signals.filter(s => s.event.tick >= t - 15)) : [];
    const firstContact = this.opening && zones.length > 0;
    if (zones.length) this.opening = false;
    const missingRollout = this.opening && t < openingBeat * 2 && (!frame || !context?.heroes.length) &&
      SEAT_IDS.some(id => index.heroes[id] >= 0);
    const preContact = !zones.length && ((context?.heroes.length ?? 0) >= 2 || missingRollout);
    const nearCurrent = (zone: Engagement) => !!current && distance(zone.position, current.position) <= 2800;
    const idleLane = this.quietTicks >= dwellLimit + tourBeat && zones.every(nearCurrent);
    const approaches = context && zones.length && (idleLane || current?.key === 'approach') ? laneApproaches(context.heroes) : [];
    const local = zones.find(nearCurrent) ?? (current?.key === 'approach' ? approaches.find(nearCurrent) : undefined);
    const trading = current && local?.trading && distance(local.position, current.position) <= 2200;
    // Don't start a quiet-lane cut that would have to be reversed for a kill next beat.
    const developingKill = local && index.window(index.kills, t, t + 160).some(k =>
      (k.killer || k.assists.length) && distance(k.position, local.position) <= 2200);
    const action = trading || local?.danger || lingering || pendingKill || developingKill || current?.urgent || (local &&
      signals.some(({ event }) => (event.kind === 'kill' || event.kind === 'epic_objective' ||
        event.kind === 'structure_destroyed' || event.kind === 'turret_plate' ||
        (event.kind === 'cast' && turrets.has(event.targetId ?? ''))) && distance(event.position, local.position) <= 2400));
    this.quietTicks = local && !action ? this.quietTicks + elapsed : 0;
    const dwellTicks = t - this.cut;
    const fatigue = local && !action ? clamp(Math.max(this.quietTicks - quietLimit, dwellTicks - dwellLimit) / fatigueRamp, 0, 1) : 0;
    const prevZone = this.visited[0];
    const onCamera = current && context?.heroes.filter(h => distance(h, current.position) <= 2400);
    const vacant = context?.heroes.length && onCamera?.length === 0;
    const jungleLimit = current?.jungleHot ? 115 : 95;
    const jungleDone = current?.key === 'jungle' && dwellTicks >= jungleLimit;
    const residence = current?.key === 'jungle' ? (current.jungleHot ? 105 : 85) : trading && local.count >= 3 ? 160 : 120;
    const jungles = context && frame && this.camps.length && !action ? jungleBeats(context.heroes, frame, this.camps, t) : [];
    let best: DirectorTarget | undefined, bestRank = -Infinity;
    const consider = (target: DirectorTarget, liveDuel = false) => {
      const higherPriority = (target.priority ?? 0) > (current?.priority ?? 0);
      if (lingering && (!higherPriority || (target.eventTick ?? Infinity) > t)) return;
      if (pendingKill && target.key !== current?.key && !higherPriority &&
        !(typeof target.key === 'object' && target.key.kind === 'epic_objective' && target.urgent &&
          target.key.tick >= t && target.key.tick < eventTick)) return;
      const nearby = current && distance(current.position, target.position) <= 2800;
      let rank = target.score;
      const patrol = target.key === 'skirmish' || target.key === 'approach' || target.key === 'jungle';
      const tourBeatChange = target.key === 'macro' && (this.opening || current?.key === 'macro');
      const fallback = target.key === 'follow' && typeof current?.key === 'string';
      const interruptJungle = current?.key === 'jungle' && (liveDuel || jungleDone);
      if (current && !target.urgent && !firstContact && !tourBeatChange && !fallback) {
        const continuing = nearby && (target.key === current.key || patrol || target.key === 'survivor' || target.key === 'macro');
        if (!vacant && !current.tracking && !continuing && !interruptJungle && dwellTicks < residence) return;
        if (!nearby) {
          if (local?.danger || developingKill) return;
          if (patrol) rank += fatigue * this.freshness(target.position, t);
          if (prevZone && distance(target.position, prevZone.position) <= 2600 &&
            t - prevZone.tick < (liveDuel && !local && onCamera?.length === 1 ? 180 : 420)) {
            if (!vacant && !interruptJungle) return;
            rank *= liveDuel && current.key === 'jungle' ? 1 : jungleDone ? .55 : .12;
          }
          if (local && rank < (trading ? Math.min(local.score + 35, local.score * 1.45) : local.score + 18 - fatigue * 36)) return;
        } else rank += 12 - (patrol ? fatigue * 28 : 0);
      }
      if (best?.urgent && !target.urgent) return;
      if (!best || (target.urgent && !best.urgent) || rank > bestRank) {
        best = target;
        bestRank = rank;
      }
    };
    for (const { event: e, score } of signals) {
      const remaining = e.tick - t, turretFall = e.kind === 'structure_destroyed' && turrets.has(e.structureId);
      const decisive = e.kind === 'kill' || e.kind === 'epic_objective' || turretFall;
      if (!score || (remaining < 0 && (!decisive || -remaining >= aftermathTicks))) continue;
      // A contract corroborates a live clash. Its initiator alone is not a camera subject.
      if (frame && e.kind === 'contract_locked') continue;
      if (context && (e.kind === 'cast' || e.kind === 'turret_plate') &&
        !zones.some(z => distance(z.position, e.position) <= 2400)) continue;
      if (context && e.kind === 'kill') {
        if (!e.killer && !e.assists.length && !context.heroes.some(h =>
          sideOf(h.id) !== sideOf(e.victim) && distance(h, e.position) <= 2200)) continue;
        // If another shot covered the kill tick, don't arrive late to a remote death location.
        if (current && current.key !== e && remaining < -elapsed && distance(current.position, e.position) > 2800) continue;
      }
      if (context && (e.kind === 'turret_plate' || e.kind === 'structure_destroyed') &&
        (remaining > 0 || e.kind === 'turret_plate') && !context.heroes.some(h => distance(h, e.position) <= 2600)) continue;
      consider({ key: e, position: e.position, score: score + (decisive && remaining <= 0 ? 150 : 0),
        eventTick: decisive ? e.tick : undefined,
        priority: e.kind === 'epic_objective' && e.stolen ? 1 : 0,
        urgent: e.kind === 'kill' || (e.kind === 'epic_objective' && remaining <= 40) || (turretFall && remaining <= 20),
        anchored: e.kind === 'epic_objective',
        seat: e.kind === 'kill' ? e.killer ?? undefined : e.kind === 'cast' ? e.seatId :
          e.kind === 'contract_locked' ? e.contract.initiator : undefined });
    }
    for (const mark of index.window(index.replay.highlights, t - aftermathTicks, t + 40)) {
      if ((mark.kind !== 'ace' && mark.kind !== 'steal') || t - mark.tick >= aftermathTicks) continue;
      const priority = mark.kind === 'ace' ? 2 : 1;
      consider({ key: mark, position: mark.position, score: 210 + priority * 12 - Math.max(0, mark.tick - t) + (mark.tick <= t ? 150 : 0),
        priority, eventTick: mark.tick, urgent: true, anchored: true });
    }
    if (!lingering && (this.epics.length || this.teleports.length)) {
      const landings = index.window(this.teleports, t - teleportChannelTicks - 8, t - 30);
      const states = frame ?? (this.epics.length || landings.length ? index.frame(t) : []);
      const recent = index.window(index.actions, t - 40, t);
      for (const i of this.epics) {
        const s = states[i], entity = index.replay.entities[i]!;
        if (!s?.hp || s.pose === 'dead') continue;
        const engaged = s.pose === 'attack' || s.pose === 'cast' ||
          recent.some(e => e.kind === 'cast' && (e.targetId ? e.targetId === entity.id : (e.targetPos &&
            Math.hypot(e.targetPos.x - s.x, e.targetPos.y - s.y) <= 280)));
        if (!engaged) continue;
        const fraction = s.hp / this.cues!.objectiveMaxHp(i, t, s.hp);
        if (fraction < .30) consider({ key: entity, position: s, score: 113 - fraction * 10,
          urgent: true, tracking: true, anchored: true });
      }
      for (const cast of landings) {
        const caster = states[index.heroes[cast.seatId]];
        const landed = t >= cast.tick + teleportChannelTicks;
        if (!caster?.hp || (!landed && caster.pose !== 'channel')) continue;
        const target = cast.targetId ? states[index.ids.get(cast.targetId) ?? -1] : undefined;
        if (cast.targetId && (!target?.hp || target.pose === 'dead')) continue;
        const position = target ?? cast.targetPos;
        if (position && (!landed || Math.hypot(caster.x - position.x, caster.y - position.y) <= 350))
          consider({ key: cast, position, score: 90 + (t - cast.tick - 30) / 3,
            urgent: true, tracking: !landed, anchored: true });
      }
    }
    for (const zone of zones) {
      if (action && local && !zone.trading && !zone.danger && distance(zone.position, local.position) > 2800) continue;
      consider({ key: 'skirmish', position: zone.position, score: zone.score }, zone.trading || zone.danger);
    }
    for (const lane of approaches) {
      if (lane === local || (idleLane && fatigue === 1 && !nearCurrent(lane)))
        consider({ key: 'approach', position: lane.position, score: lane.score });
    }
    for (const beat of jungles) {
      const activeSame = current?.key === 'jungle' && current.seat === beat.seat;
      if (activeSame) {
        if (dwellTicks < (beat.hot ? 115 : 95)) {
          consider({ key: 'jungle', seat: beat.seat, position: beat.position, score: beat.hot ? 36 : 30, jungleHot: beat.hot });
        }
        continue;
      }
      const sinceSeen = t - this.jungleSeen[beat.seat];
      if (sinceSeen < beat.cooldown) continue;
      // Only enter a non-hot farming route check-in when no lanes are engaged or the current lane has been peaceful.
      const readyForRoute = zones.length === 0 || (!!local && (this.quietTicks >= 110 || dwellTicks >= 170));
      if (!beat.hot && !readyForRoute) continue;
      const starve = clamp((sinceSeen - beat.cooldown) / 600, 0, 1) * (t <= 5600 ? 22 : 12);
      const earlyCheckIn = !beat.hot && readyForRoute && t <= 5600 ? 12 : 0;
      consider({
        key: 'jungle',
        seat: beat.seat,
        position: beat.position,
        score: beat.score + starve + earlyCheckIn,
        jungleHot: beat.hot,
      });
    }
    if (preContact) {
      consider({ key: 'macro', position: this.macroPosition(context?.heroes ?? [], t), score: 2, anchored: true });
    } else {
      const survivor = current && context?.heroes.reduce<LiveFighter | undefined>((nearest, h) =>
        !nearest || distance(h, current.position) < distance(nearest, current.position) ? h : nearest, undefined);
      if (survivor) consider({ key: 'survivor', position: { x: survivor.x, y: survivor.y }, score: 1 });
      else if (!current || !zones.length) consider({ key: 'follow', position: follow, score: 0 });
    }
    if (best) {
      const next: DirectorTarget = best;
      const moved = current && distance(current.position, next.position) > 2800;
      if (moved) {
        if (current.key === 'jungle' && (current.seat === 'B2' || current.seat === 'R2')) {
          this.jungleSeen[current.seat] = t;
        }
        this.visited = [{ position: current.position, tick: t },
          ...this.visited.filter(v => distance(v.position, current.position) > 2800).slice(0, 4)];
        this.quietTicks = 0;
      } else if (current?.key === 'jungle' && next.key !== 'jungle' && (current.seat === 'B2' || current.seat === 'R2')) {
        this.jungleSeen[current.seat] = t;
      }
      if (!current || moved) this.cut = t;
      if (current && !moved && (next.key === 'skirmish' || next.key === 'approach' || next.key === 'jungle' || next.key === 'survivor' || next.key === 'macro')) {
        const blend = 1 - Math.exp(-.16 * elapsed);
        next.position = { x: current.position.x + (next.position.x - current.position.x) * blend,
          y: current.position.y + (next.position.y - current.position.y) * blend };
      }
      this.current = next;
      if (next.key !== 'macro') {
        this.tour = undefined;
        if ((context || next.urgent) && next.key !== 'follow' && next.key !== 'survivor') this.opening = false;
      }
    }
    const shot = this.current!;
    const landed = shot.eventTick !== undefined && t >= shot.eventTick;
    return { position: shot.position, seat: landed ? undefined : shot.seat,
      anchored: !!shot.anchored || (landed && t < shot.eventTick! + aftermathTicks) };
  }
}
