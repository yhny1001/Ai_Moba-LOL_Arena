import type { ChampionProfile } from '../data/champion-profile.js';
import * as T from 'three';
import { HERO_STATUS_BITS as B, RIFT_MAP_SPEC as map, SEAT_IDS, TICK_RATE_HZ, type DragonElement, type ReplayFrameState, type SeatId, type SummonerSpell, type Vec2 } from '@arena/protocol';
import { bySeat, championKey, clamp } from '../data/catalog.js';
import { upper, type Entity } from '../data/demo-replay.js';
import { isEpicMonster, latest, summonerSpell, type ReplayIndex } from '../services/replayIndex.js';
import { CombatCues, type CombatNumber, type CombatTransition, type Impact } from './combatCues.js';
import { BroadcastFraming, type PresentationClock } from './broadcastFraming.js';
import { epicAttackTarget } from './effects.js';
import { BrushFades, brushAt, world } from './island.js';
import { PoseTimeline, type CameraMode } from './timeline.js';
import { snowballAt } from './snowball.js';
import { hasControlPrimitive, layeredChampion, stageOfCast } from './skillPresentation.js';
import { kledMount, resourceBar, ScreenLabelSolver, WorldMarkTimeline, worldLabelAnchors, type WorldMarks } from './worldLabels.js';

// The export worker also builds these callouts, without mounting the HUD.
const spellNames = {
  flash: '闪现', ghost: '疾跑', smite: '惩戒', cleanse: '净化', ignite: '引燃',
  teleport: '传送', exhaust: '虚弱', heal: '治疗', barrier: '屏障',
} satisfies Record<SummonerSpell, string>;

export type Projection = { x: number; y: number; visible: boolean };
export interface UltCallout extends Projection { seat: SeatId; skillName: string; age: number }
export type TradeCastSlot = 'Q' | 'W' | 'E' | 'SUMMONER' | 'ITEM';
export interface SkillCastCallout { seat: SeatId; slot: TradeCastSlot; skillName: string; age: number; repeats?: number }
export const TRADE_CAST_TICKS = 13;
export function recentTradeCast(
  index: ReplayIndex,
  seat: SeatId,
  champ: ChampionProfile,
  t: number,
): SkillCastCallout | undefined {
  const casts = index.casts[seat];
  if (championKey(champ) === 'nunu') {
    const ball = snowballAt(index, seat, t);
    if (ball && ball.burst < 0) return { seat, slot: 'W', skillName: ball.held ? '推雪球' : '放开雪球', age: ball.age };
  }
  let picked: SkillCastCallout | undefined;
  let priority = 0;
  for (let i = upper(casts, t, e => e.tick) - 1; i >= 0; i--) {
    const cast = casts[i]!, age = t - cast.tick;
    if (age >= 20) break;
    if (cast.slot === 'W' && index.snowballs[seat].length) continue;
    // Give R its first 400 ms. A follow-up control cast can then take the same line.
    if (cast.slot === 'R') return age < 8 ? undefined : picked;
    if (cast.slot === 'SUMMONER_1' || cast.slot === 'SUMMONER_2' || cast.slot === 'ITEM_ACTIVE') {
      const spell = summonerSpell(index, cast);
      const skillName = spell ? spellNames[spell] : cast.itemId ? index.item(cast.itemId).name : undefined;
      if (skillName) return { seat, slot: cast.slot === 'ITEM_ACTIVE' ? 'ITEM' : 'SUMMONER', skillName, age };
    }
    if (cast.slot === 'Q' || cast.slot === 'W' || cast.slot === 'E') {
      if (picked?.slot === cast.slot) {
        picked.repeats = (picked.repeats ?? 1) + 1;
        continue;
      }
      if (age >= TRADE_CAST_TICKS) continue;
      const skill = champ.kit[cast.slot];
      const weight = skill.primitives.some(p => p.id === 'P04' && p.knockupTicks > 0) ? 3
        : hasControlPrimitive(skill, stageOfCast(index, cast, skill)) ? 2 : 1;
      if (weight <= priority) continue;
      const name = cast.slot === 'Q' && championKey(champ) === 'kled' && index.skaarl(seat, cast.tick)?.active === false
        ? '随身手枪' : championKey(champ) === 'gnar'
        ? skill.name.split(/\s*\/\s*/)[index.activeForm(seat, 'mega_gnar', cast.tick) ? 1 : 0] : undefined;
      picked = { seat, slot: cast.slot, skillName: name ?? skill.name, age };
      priority = weight;
    }
  }
  return picked;
}
export function ultimateReadouts(index: ReplayIndex, t: number, states: readonly (ReplayFrameState | undefined)[],
  champions: Record<SeatId, ChampionProfile>, project: (p: Vec2, height: number) => Projection) {
  const ultCallouts: UltCallout[] = [], activeUlts: SeatId[] = [];
  for (const seat of SEAT_IDS) {
    const casts = index.casts[seat];
    for (let i = upper(casts, t, e => e.tick) - 1; i >= 0; i--) {
      const cast = casts[i]!, age = t - cast.tick;
      if (age >= 36) break;
      if (cast.slot !== 'R') continue;
      const s = states[index.heroes[seat]], point = project(s ?? cast.position, .63);
      ultCallouts.push({ seat, skillName: champions[seat].kit.R.name, age, ...point,
        visible: point.visible && !!s?.hp && s.pose !== 'dead' });
      if (age < 24) activeUlts.push(seat);
      break;
    }
  }
  return { ultCallouts, activeUlts };
}
export const objectiveNames = { turret: '防御塔', elemental_dragon: '元素亚龙', herald: '峡谷先锋', voidgrubs: '虚空巢虫', baron: '纳什男爵', elder_dragon: '远古巨龙' };
type ObjectiveKind = keyof typeof objectiveNames;
const sites = new Map(map.structures.map(site => [site.id as string, site]));
export function worldObjectiveKind(e: Entity): ObjectiveKind | undefined {
  if (e.kind === 'structure') return sites.get(e.id)?.kind === 'turret' ? 'turret' : undefined;
  if (e.kind === 'monster' && isEpicMonster(e.monsterKind)) return e.monsterKind;
}
export interface WorldBar extends Projection { id: string; kind: ObjectiveKind; hp: number; maxHp: number; plates?: number }
export function heroVitals(hp: number, shield: number, maxHp: number, hits: readonly Impact[], t: number, lagTicks = 9) {
  const capacity = Math.max(maxHp, hp + shield, 1);
  const windowTicks = Math.max(1, lagTicks);
  let lag = hp;
  for (const hit of hits) {
    const age = t - hit.tick;
    if (age >= 0 && age < windowTicks && hit.hpBefore > hit.hpAfter)
      lag = Math.max(lag, hp + (hit.hpBefore - hp) * (1 - age / windowTicks) ** 2);
  }
  return { hp: hp / capacity, lag: Math.min(lag, maxHp) / capacity, shield: shield / capacity, tickSpacing: 10000 / capacity };
}
const ccBadges = [
  [B.SUPPRESSED, 'suppressed', '压制'], [B.AIRBORNE, 'airborne', '击飞'], [B.CHARMED, 'charmed', '魅惑'],
  [B.FEARED, 'feared', '恐惧'], [B.BERSERK, 'berserk', '狂暴'], [B.TAUNTED, 'taunted', '嘲讽'],
  [B.POLYMORPHED, 'polymorphed', '变形'], [B.SLEEPING, 'sleeping', '催眠'], [B.STUNNED, 'stunned', '晕眩'],
  [B.ROOTED, 'rooted', '禁锢'], [B.SILENCED, 'silenced', '沉默'], [B.BLINDED, 'blinded', '致盲'],
  [B.NEARSIGHTED, 'nearsighted', '近视'],
] as const;
export function resolveCcBadge(bits: number) {
  for (const [bit, kind, label] of ccBadges) if (bits & bit) return { kind, label };
}
type StatusBadge = 'ignite' | 'exhaust' | 'ghost' | 'grievous' | 'teleport';
function statusBadges(bits: number): readonly StatusBadge[] {
  const badges: StatusBadge[] = [];
  if (bits & B.IGNITED) badges.push('ignite');
  if (bits & B.EXHAUSTED) badges.push('exhaust');
  if (bits & B.GHOSTED) badges.push('ghost');
  if ((bits & B.GRIEVOUS) && !(bits & B.IGNITED)) badges.push('grievous');
  if (bits & B.TELEPORTING) badges.push('teleport');
  return badges;
}
export interface StageFrame {
  vignette?: number;
  labels?: ReturnType<ScreenLabelSolver['layout']>;
  reportReady: boolean;
  heads: Record<SeatId, Projection & { nameWidth?: number; bodyHeight?: number }>;
  vitals: Record<SeatId, ReturnType<typeof heroVitals> & { stunned: boolean; cc?: ReturnType<typeof resolveCcBadge>; statusBadges?: readonly StatusBadge[]; level: number; resource?: ReturnType<typeof resourceBar>; marks?: WorldMarks; mount?: ReturnType<typeof kledMount> }>;
  worldBars: WorldBar[];
  numbers: (CombatNumber & Projection & { progress: number })[];
  frustum: Vec2[];
  cameraDist: number;
  cameraMode: CameraMode;
  viewportCombatHeat: number;
  projectViewport: ReturnType<BroadcastFraming['sample']>['projectViewport'];
  impacts: readonly Impact[];
  transitions: readonly CombatTransition[];
  ultCallouts: UltCallout[];
  activeUlts: SeatId[];
  skillCallouts?: Partial<Record<SeatId, SkillCastCallout>>;
  riftElement?: DragonElement;
}

export const COMBAT_NUMBER_SLOTS = 10;
const GOLD_NUMBER_RESERVE = 3;
export const TEAMFIGHT_NUMBER_HEAT_THRESHOLD = 0.42;
export function selectCombatNumbers(candidates: StageFrame['numbers'], combatHeat = 0) {
  const inTeamfight = combatHeat >= TEAMFIGHT_NUMBER_HEAT_THRESHOLD;
  const crowded = combatHeat >= .8;
  const visible = candidates.filter(n => n.visible && n.progress < 1 && (!inTeamfight || !n.lastHit)
    && (!crowded || n.major || n.kind === 'smite' || n.kind === 'gold' || ((n.parts ?? 0) > 1 && n.amount >= 80)));
  const goldReserve = inTeamfight ? 0 : GOLD_NUMBER_RESERVE;
  const selected = goldReserve > 0
    ? visible.filter(n => n.kind === 'gold')
        .sort((a, b) => b.tick - a.tick || Number(!!b.lastHit) - Number(!!a.lastHit)).slice(0, goldReserve)
    : [];
  visible.sort((a, b) =>
    Number(b.major) - Number(a.major) ||
    (inTeamfight ? Number(b.kind !== 'gold') - Number(a.kind !== 'gold') : 0) ||
    b.tick - a.tick ||
    b.amount - a.amount,
  );
  for (const n of visible) {
    if (selected.length === (crowded ? 4 : COMBAT_NUMBER_SLOTS)) break;
    if (!selected.includes(n)) selected.push(n);
  }
  return selected;
}

export type HeroPose = { layered?: ReturnType<PoseTimeline['layered']>; lift: number; position: Vec2; state: ReplayFrameState; yaw: number; opacity: number; spirit: boolean; egg?: boolean; split?: boolean; frenzy?: boolean; stasis?: number; collapse: number; visible: boolean; dead: boolean; crowd?: number; snowball?: ReturnType<typeof snowballAt>; mount?: ReturnType<typeof kledMount> };
/** Temporal state shared by live drawing and the CPU export planner. No meshes or DOM nodes are needed to advance it. */
export class StagePresentation {
  readonly cues: CombatCues;
  readonly framing: BroadcastFraming;
  readonly marks: WorldMarkTimeline;
  readonly poses: PoseTimeline;
  private yaw = bySeat(() => 0);
  private faded = bySeat(() => 1);
  private brushes = new BrushFades();
  private labels = new ScreenLabelSolver();
  private clip = new T.Frustum();
  private ball = new T.Sphere(new T.Vector3(), 1.1);
  private objectives;
  private lastShadow = -1;
  private archScale = 1;

  constructor(private index: ReplayIndex, private champions: Record<SeatId, ChampionProfile>) {
    this.cues = new CombatCues(index, bySeat(id => champions[id].baseStats.health), champions);
    this.marks = new WorldMarkTimeline(index, champions, this.cues);
    this.poses = new PoseTimeline(index, this.cues);
    this.framing = new BroadcastFraming(index, this.cues, champions);
    const objectives = index.replay.entities.flatMap((e, i) => worldObjectiveKind(e) ? [i] : []);
    this.objectives = [...objectives.filter(i => index.replay.entities[i]!.kind === 'structure'),
      ...objectives.filter(i => index.replay.entities[i]!.kind === 'monster')];
  }
  reset() {
    this.framing.reset();
    this.yaw = bySeat(() => 0);
    this.faded = bySeat(() => 1);
    this.labels.reset();
  }
  checkpoint() {
    return { framing: this.framing.checkpoint(), yaw: { ...this.yaw }, faded: { ...this.faded },
      brushes: this.brushes.checkpoint(), labels: this.labels.checkpoint(),
      lastShadow: this.lastShadow, archScale: this.archScale };
  }
  restore(s: ReturnType<StagePresentation['checkpoint']>) {
    this.framing.restore(s.framing);
    this.yaw = { ...s.yaw };
    this.faded = { ...s.faded };
    this.brushes.restore(s.brushes);
    this.labels.restore(s.labels);
    this.lastShadow = s.lastShadow;
    this.archScale = s.archScale;
  }
  near = (x: number, z: number) => {
    this.ball.center.set(x, .45, z);
    return this.clip.intersectsSphere(this.ball);
  };
  sample(t: number, dt: number, mode: CameraMode, selected: SeatId, frame: (ReplayFrameState | undefined)[],
    width: number, height: number, clock?: PresentationClock, dragging = false, reducedMotion = false,
    poseHeight?: (id: SeatId, hero: HeroPose, jumped: boolean) => number) {
    const view = this.framing.sample(t, dt, mode, selected, frame, clock, dragging, reducedMotion);
    this.clip.setFromProjectionMatrix(this.framing.matrix);
    const { states, terminal, shattered, jumped, impacts: hits, transitions, cameraDist, projectViewport, viewportCombatHeat } = view;
    const screen = (pos: Vec2, h: number): Projection => {
      const p = projectViewport(pos, h);
      return { x: (.5 + .5 * p.ndcX) * width, y: (.5 - .5 * p.ndcY) * height, visible: p.inView };
    };
    const rift = this.index.riftChange, element = rift && t >= rift.tick ? rift.riftElement : undefined;
    const deaths = this.index.window(this.index.kills, t - 7, t);
    const foliage = new Set<number>();
    const heroes = bySeat((id): HeroPose | undefined => {
      const kill = deaths.find(e => e.victim === id), death = hits.find(h => h.seat === id && h.died);
      const spirit = this.index.activeForm(id, 'death_defied', t);
      const eggForm = this.index.activeForm(id, 'eggnivia', t);
      const splitForm = this.index.activeForm(id, 'zac_rebirth', t);
      const frenzyForm = this.index.activeForm(id, 'glory_in_death', t) ?? this.index.activeForm(id, 'icathian_surprise', t);
      const stasis = !splitForm ? this.index.activeForm(id, 'zhonya_stasis', t)?.tick : undefined;
      const frozen = stasis ?? eggForm?.tick ?? splitForm?.tick;
      const carried = this.index.activeForm(id, 'swallowed', t) ?? this.index.activeForm(id, 'fate_call', t);
      const s = states[this.index.heroes[id]] ?? (spirit && { ...spirit.position, hp: 1, shield: 0, mana: 0, headingDeg: 0, pose: 'idle' as const }) ?? (kill && { ...kill.position, hp: 0, shield: 0, mana: 0, headingDeg: 0, pose: 'dead' as const });
      const dead = !spirit && (!s?.hp || s.pose === 'dead');
      const collapse = dead ? clamp((t - (kill?.tick ?? death?.tick ?? -Infinity)) / 7, 0, 1) : 0;
      if (!s || collapse >= 1) return;
      const position = dead ? kill?.position ?? death?.position ?? s : s, p = world(position);
      const visible = !carried && this.near(p.x, p.z), brush = brushAt(position, element);
      if (brush >= 0) foliage.add(brush);
      const dest = brush >= 0 ? .65 : 1;
      const eased = this.faded[id] + (dest - this.faded[id]) * (jumped ? 1 : Math.min(1, dt * 9));
      this.faded[id] = Math.abs(dest - eased) < .008 ? dest : eased;
      const hero = this.champions[id], layered = layeredChampion(hero);
      const ball = this.index.snowballs[id].length ? snowballAt(this.index, id, t) : undefined;
      const movement = layered && frozen === undefined ? this.index.movement(this.index.heroes[id], t) : undefined;
      if ((visible || layered) && (frozen === undefined || jumped)) {
        const recentCast = this.index.window(this.index.casts[id], (frozen ?? t) - 12, (frozen ?? t) + 6).at(-1);
        const target = (recentCast?.targetId !== undefined ? states[this.index.ids.get(recentCast.targetId) ?? -1] : undefined) ?? recentCast?.targetPos;
        const facingTarget = target && Math.hypot(target.x - s.x, target.y - s.y) > 25;
        const targetYaw = facingTarget ? Math.atan2(target.x - s.x, s.y - target.y) : (s.headingDeg * Math.PI) / 180;
        const theta = layered ? movement ?? targetYaw : targetYaw;
        const delta = Math.atan2(Math.sin(theta - this.yaw[id]), Math.cos(theta - this.yaw[id]));
        this.yaw[id] += delta * (jumped ? 1 : 1 - Math.exp(-(facingTarget ? 16 : 9.5) * Math.max(0, dt)));
      }
      const poseTick = frozen ?? t;
      if (ball?.held) this.yaw[id] = ball.yaw;
      const action = dead ? undefined : this.poses.layered(id,hero,poseTick,frozen !== undefined ? 0 : dt,s,states,this.yaw[id],movement,hits);
      const grabbed = latest(this.index.statuses[id], t)?.markStacks?.carried_by_sett;
      if (grabbed && action && !dead) action.lift = Math.max(action.lift, .4);
      if (ball?.held && action) {
        action.input.binding = undefined;
        action.input.gait = ball.age < 45 ? 'run_normal' : 'sprint_lean';
        action.input.upperAimYawOffset = 0;
        action.lift = 0;
      }
      const pose: HeroPose = { state: s, position, visible, yaw: this.yaw[id], opacity: this.faded[id] * (spirit ? .52 : 1 - collapse * collapse), spirit: !!spirit,
        egg: !!eggForm, split: !!splitForm, frenzy: !!frenzyForm, stasis, dead, collapse, layered: action, lift: action?.lift ?? (grabbed && !dead ? .4 : 0),
        snowball: ball, mount: championKey(hero) === 'kled' ? kledMount(this.index, id, t, s) : undefined,
        crowd: view.pressureAt(p.x, p.z) };
      if (poseHeight) pose.lift = poseHeight(id,pose,jumped);
      return pose;
    });
    const brushOpacity = this.brushes.sample(foliage, jumped);
    const heads = bySeat(id => {
      const h = heroes[id];
      if (!h) return { x: 0, y: 0, visible: false };
      const p = screen(h.position, .33 * (h.mount?.scale ?? 1) + h.lift);
      if (h.snowball && h.snowball.burst < 0) {
        const top = screen(h.snowball.center, 2 * h.snowball.radius + .07);
        if (Math.abs(top.x - p.x) < 58) p.y = Math.min(p.y, top.y - 5);
      }
      return { ...p, bodyHeight: clamp(screen(h.position, h.lift).y - p.y, 12, 44),
        nameWidth: this.champions[id].name.length * 12, visible: !h.dead && h.visible && p.visible };
    });
    const lagTicks = T.MathUtils.lerp(11, 17, T.MathUtils.smoothstep(viewportCombatHeat, 0.28, 0.50));
    const vitals = bySeat(id => {
      const s = states[this.index.heroes[id]], stats = latest(this.index.stats[id], t);
      const bits = this.index.heroStatusAt(id, t, s);
      const cc = resolveCcBadge(bits);
      return { ...heroVitals(s?.hp ?? 0, s?.shield ?? 0, stats?.maxHp ?? this.champions[id].baseStats.health,
        hits.filter(hit => hit.seat === id), t, lagTicks), cc, statusBadges: statusBadges(bits),
        stunned: !!(bits & (B.STUNNED | B.AIRBORNE)) && heroes[id]?.stasis === undefined, level: stats?.level ?? 1,
        mount: heroes[id]?.mount, resource: resourceBar(this.champions[id],s,stats,latest(this.index.statuses[id], t)?.markStacks?.grit_percent),
        marks:this.marks.sample(id,t,(s?.hp ?? 0)/(stats?.maxHp ?? this.champions[id].baseStats.health)) };
    });
    const worldBars: WorldBar[] = [];
    const targeted = new Set(this.index.window(this.index.actions, t - 12, t).flatMap(e => e.kind === 'cast' && e.targetId ? [e.targetId] : []));
    const addBar = (i: number, s: ReplayFrameState, active: boolean, plates?: number) => {
      const entity = this.index.replay.entities[i]!, kind = worldObjectiveKind(entity);
      if (!kind || !s.hp || s.pose === 'dead') return;
      const singleGrub = kind === 'voidgrubs' && entity.id !== 'voidgrubs';
      const p = screen(s, singleGrub ? .29 : kind === 'turret' ? 1.12 : kind === 'herald' ? .9 : 1.24);
      if (!p.visible) return;
      const maxHp = this.cues.objectiveMaxHp(i, t, s.hp);
      if (s.hp < maxHp || active || targeted.has(entity.id) || singleGrub)
        worldBars.push({ ...p, id: entity.id, kind, hp: s.hp, maxHp, plates });
    };
    for (const i of this.objectives) {
      const s = states[i], e = this.index.replay.entities[i]!;
      if (!s?.hp || s.pose === 'dead') continue;
      const p = world(e.kind === 'structure' ? sites.get(e.id)!.position : s);
      if (!this.near(p.x, p.z)) continue;
      if (e.kind === 'structure') {
        const site = sites.get(e.id)!, v = this.index.structure(e.id, t);
        if (!v.destroyed) addBar(i, s, s.pose === 'attack' || hits.some(hit => hit.tower === site.position),
          v.plates || undefined);
      } else addBar(i, s, s.pose === 'attack' || s.pose === 'cast' || epicAttackTarget(this.index, t, frame, i, this.cues) >= 0);
    }
    const numberTick = terminal && shattered ? t + this.framing.finaleSeconds * TICK_RATE_HZ : t;
    const ults = ultimateReadouts(this.index, t, states, this.champions, screen);
    const skillCallouts: Partial<Record<SeatId, SkillCastCallout>> = {};
    for (const id of SEAT_IDS) {
      const h = heroes[id];
      if (!h || h.dead) continue;
      const call = recentTradeCast(this.index, id, this.champions[id], t);
      if (call) skillCallouts[id] = call;
    }
    const overlay = {
      vignette: view.vignette,
      reportReady: terminal && (!shattered || this.framing.finaleSeconds >= 1.28),
      heads, vitals, worldBars, cameraDist, cameraMode: mode, projectViewport, impacts: hits, transitions,
      ...ults, skillCallouts, riftElement: element,
      viewportCombatHeat,
      numbers: selectCombatNumbers(this.cues.numbers(t, hits, true).map(n => ({
        ...n, ...screen(n.position, n.lastHit ? .19 : .7), progress: (numberTick - n.tick) / 15,
      })), viewportCombatHeat),
    };
    // Lay out against the known viewport before HUD writes. Reading DOM sizes
    // after updating every health bar would force a synchronous layout per frame.
    const labels = this.labels.layout(worldLabelAnchors(overlay), width, height, t, dt);
    const scale = 1 - T.MathUtils.smoothstep(shattered ? this.framing.finaleSeconds : -1, 0, .55);
    const shadow = jumped || view.change || Math.abs(t - this.lastShadow) >= 7 || scale !== this.archScale;
    if (shadow) this.lastShadow = t;
    this.archScale = scale;
    return { view, overlay: { ...overlay, labels }, heroes, brushOpacity, shadow };
  }
}
