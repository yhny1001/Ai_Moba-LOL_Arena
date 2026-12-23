import type { Hit } from './combat.js';
import type { RiftWorld } from './world.js';
import type { ChampionHooks, Part } from './hooks/types.js';
import { championHooks } from './hooks/index.js';
import { HERO_COLLISION_RADIUS, LOL_S16_CONSTANTS, LOL_XP_CUMULATIVE_BY_LEVEL, RIFT_MAP_SPEC, RUNE_VALUES, SEAT_IDS, SKILL_SLOTS, emptyCommsBill, lolAttackSpeedFromBps, lolAttackSpeedPerThousandTicks,
  lolStatAtLevel, resolveItemSpec, sideOf } from '@arena/protocol';
import type { LolChampionSpec, CompanionKind, CompanionVariant, UnitMark, DragonElementSchema, ItemId, ItemStats, Lane, MatchSimulationRequest,
  MatchScrimTelemetry, MinionState, MonsterCampState, ReplayPose, RunePage, SeatControllerMap, SeatId, SelfHeroState, Side, SkillPrimitiveSpecV2,
  SkillSlot, TickAction, TrinketId, TurretTier, UniquePassive, Vec2 } from '@arena/protocol';
import { applyS16ItemStats, createHeroItemState, s16BonusAttackSpeedBps } from './s16-items.js';
import { createKeystoneState, runeAttackSpeed, applyRuneStats, runeUncapsAttackSpeed } from './keystones.js';
import type { KeystoneState } from './keystones.js';
import { createRuneFx, hexflashChanneling, initialRunePage, setFootwearEquip } from './rune-effects.js';
import type { RuneBurn, RuneFx } from './rune-effects.js';
import { equip } from './shop.js';
import type { ElixirItemId, HardControl, JunglePet, KeystoneId, SummonerSpell } from '@arena/protocol';
import type { HeroItemState } from './s16-items.js';

setFootwearEquip((h, t) => equip(h, t, h.lolRules));

export type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> };
export type Point = Mutable<Vec2>;
export type DamageSpec = Extract<SkillPrimitiveSpecV2, { id: 'P01' }>['damage'];
export interface StasisCastWindow { until: number; slots: readonly SkillSlot[] }
export interface CastToken { stasisWindow?: StasisCastWindow; slot: SkillSlot | null; hit: boolean; opening: DamageSpec | null; blocked?: Set<number>;
  castTick?: number; stage?: number; anchor?: Deployable; origin?: Vec2; recast?: Part<'P23'>; opened?: boolean; firstTarget?: Unit; unitTarget?: Unit;
  attack?: ReleasedAttack; contacts?: Set<number>; maxHits?: number; onImpact?: (u: Unit) => void; rank?: number; restored?: boolean;
  caster?: Hero; credit?: CastToken; tether?: Part<'P12'>; pendingStage?: number; cancelled?: boolean; checkChannel?: () => void; barrageFactor?: number;
  keystoneTargets?: number; conquerorAt?: number; nextAttackControl?: HardControl; supportPoked?: boolean; manaCost?: number;
  recastMissile?: import('./skills.js').Missile;
  chargeDamage?: { channel: Part<'P11'>; fraction: number } }
/** A replacement effect revokes the prior cast permission, even at the same expiry. */
export function setStasis(w: RiftWorld, h: Hero, until: number, slots?: readonly SkillSlot[]) {
  h.stasis = until;
  if (!slots) {
    h.stasisWindow = undefined;
    return;
  }
  const permission: StasisCastWindow = { until, slots };
  h.stasisWindow = permission;
  w.later(until - w.tick, () => {
    if (h.stasisWindow === permission) h.stasisWindow = undefined;
  });
}
export interface ReleasedAttack { empower: Hero['empower']; fourth: boolean; critical?: boolean; damageRatio?: number; fishbones?: boolean }
export const BASIC_MISSILE_SPEED = 105;
export function lolAttackWindupTicks(h: Hero, interval: number) {
  return Math.max(1, Math.min(interval - 1, Math.round(interval * (h.spec.attackWindupBps ?? 2500) / 10000)));
}
/** A new impact may consume another shield. All impacts still credit the same cast. */
export function nextImpact(token: CastToken): CastToken {
  return { slot: token.slot, rank: token.rank, stage: token.stage, unitTarget: token.unitTarget, caster: token.caster, opening: null, hit: false, credit: token.credit ?? token };
}
export interface ForcedMove {
  ignoreTeamWall?: boolean;
  overTerrain?: boolean;
  from: Vec2; end: Vec2; start: number; ticks: number; hostile: boolean; source: Hero; slam?: Part<'P25'>; rank: number; hit: Set<number>;
  unitTargeted?: boolean; hitWall?: boolean; onLand?: () => void;
}
export type Recast = {
  p: Part<'P23'>; token: CastToken; target: Unit | null; point: Vec2; rank: number;
  readyAt: number; onClose?: () => void;
};
export type Element = typeof DragonElementSchema.options[number];
export type Bill = Mutable<MatchScrimTelemetry['seats'][SeatId]>;
export type Inv = Mutable<SelfHeroState['inventory']>;
/** Opt-in for controllers consuming their read-only SDK context synchronously, without retaining the facade. */
export interface SynchronousSeatController extends SeatControllerMap { readonly contextLifetime: 'callback' }
export type RiftRequest = Omit<MatchSimulationRequest, 'catalog'> & { readonly catalog: readonly LolChampionSpec[] };
export const idleAction: TickAction = Object.freeze({});
export const opposite = (s: Side): Side => s === 'blue' ? 'red' : 'blue';
export const zero = () => ({ x: 0, y: 0 });
function angle(dx: number, dy: number): number {
  return ((Math.round(Math.atan2(dx, -dy) * 180 / Math.PI) % 360) + 360) % 360;
}
// Walking steps (including hasted late-game heroes) are integer displacements within ±64 units.
const HEADING_SPAN = 64, HEADING_STRIDE = HEADING_SPAN * 2 + 1;
const stepHeadings = Uint16Array.from({ length: HEADING_STRIDE * HEADING_STRIDE },
  (_, i) => angle(i % HEADING_STRIDE - HEADING_SPAN, Math.floor(i / HEADING_STRIDE) - HEADING_SPAN));
export function headingFromDelta(dx: number, dy: number): number {
  if ((dx | 0) === dx && (dy | 0) === dy && dx >= -HEADING_SPAN && dx <= HEADING_SPAN && dy >= -HEADING_SPAN && dy <= HEADING_SPAN && (dx || dy))
    return stepHeadings[(dy + HEADING_SPAN) * HEADING_STRIDE + dx + HEADING_SPAN]!;
  return angle(dx, dy);
}
export function face(u: Unit, aim: Vec2) {
  const dx = aim.x - u.position.x, dy = aim.y - u.position.y;
  if (!dx && !dy) return;
  if (dx !== u.aimDx || dy !== u.aimDy) {
    u.aimDx = dx; u.aimDy = dy; u.aimHeading = headingFromDelta(dx, dy);
  }
  u.heading = u.aimHeading;
}
export function bySeat<T>(make: (id: SeatId, i: number) => T): Record<SeatId, T> {
  return Object.fromEntries(SEAT_IDS.map((id, i) => [id, make(id, i)])) as Record<SeatId, T>;
}
export function body(id: string, side: Side | null, pos: Vec2, hp: number, radius: number) {
  return { id, side, position: { ...pos }, velocity: zero(), hp, maxHp: hp, radius, index: -1, bucket: -1,
    target: null as Unit | null, nextAttack: 0, heading: side === 'blue' ? 135 : side === 'red' ? 315 : 0, pose: 'idle' as ReplayPose, exposed: -1000,
    airborneUntil: 0, forcedMove: null as ForcedMove | null, marks: {} as Record<string, Mutable<UnitMark>>,
    stunned: 0, silenced: 0, slow: 0, slowBps: 0, pushX: 0, pushY: 0, aimDx: 0, aimDy: 0, aimHeading: 0,
    sightBin: -1, sightTick: -1, sightMask: 0, sightRange: 0, detects: false,
    detour: [] as readonly Vec2[], detourIndex: 0, detourRevision: -1, retryPathAt: 0, forecast: 0,
    leg: null as { target: Vec2; left: number; revision: number; speed: number; x: number; y: number; dx: number; dy: number; open: boolean } | null };
}
type Body = ReturnType<typeof body> & {
  afterHit?: (w: RiftWorld, source: Unit | null, dealt: number, hit: Hit) => void;
  approachOnAttack?: { side: Side; until: number; range: number };
};
export interface Hero extends Body {
  invulnerableUntil?: number; deathCastUntil?: number; carrying?: Hero; carriedBy?: Hero;
  nearsightUntil?: number; nearsightRadius?: number; dodgeAttackUntil?: number;
  tauntMode?: 'charm' | 'fear' | 'berserk';
  preventDeath?: (w: RiftWorld, h: Hero, source: Unit | null) => boolean;
  enchantedHit?: (w: RiftWorld, bearer: Hero, target: Unit, hit: 'attack' | 'spell', cast?: CastToken) => void;
  tidecallerHit?: Hero['enchantedHit'];
  lastActivatedItem?: ItemId;
  type: 'hero'; side: Side; seatId: SeatId; spec: LolChampionSpec; stats: Mutable<LolChampionSpec['baseStats']>;
  readonly lolRules: boolean; attackRemainder: number; hpRegenRemainder: number; mpRegenRemainder: number;
  keystone?: KeystoneId; rune?: KeystoneState; runePage?: RunePage; runeFx?: RuneFx; runeBurns?: RuneBurn[]; skillPoints: number; manualLeveling: boolean; hasCastSkill: boolean;
  deathStreak: number; ghostUntil: number; ghostBps: number; ironTrailUntil: number;
  elixir: ElixirItemId | null; elixirUntil: number; sorceryReadyAt: number; sorceryManaRemainder: number;
  potionUntil: number; potionHealRemainder: number; potionTotal: number; potionDuration: number; refillableCharges: number;
  junglePet?: JunglePet; scorchclawReadyAt: number; gustwalkerUntil: number; inBrush: boolean; mossShield: number;
  corrosionHalfPoints: number; corrosionUntil: number;
  voidgrubTurretReady?: Map<number, number>; bonusPermHp: number;
  taunted: number; tauntSource: Hero | null; blinded: number; suppressed: number; polymorphed: number;
  alternateKit?: LolChampionSpec['kit']; modern: boolean; hooks?: ChampionHooks; stacks: Record<string, number>; recasts: Partial<Record<SkillSlot, Recast>>;
  attackMarks?: readonly {slot: SkillSlot; primitive: Part<'P22'>}[];
  chargeSlots: SkillSlot[]; reloadUntil: number; lastCombat: number; castLockUntil: number; revealedUntil: number;
  form: { p: Part<'P28'>; until: number; slot: SkillSlot | null } | null;
  empower: { p: Part<'P29'>; left: number; until: number; rank: number; token: CastToken; championsOnly?: boolean } | null;
  lastMarked: Unit | null; hookReady: number; counter: number;
  mana: number; maxMana: number; level: number; experience: number; cs: number; kills: number; deaths: number; assists: number;
  gold: number; earned: number; damageDealt: number; jungleCs: number; junglePetReady: number; visionScore: number; visionScoreCenti: number; wardsCleared: number; supportMinionsShared?: number; shield: number; shieldUntil: number; respawnAt: number; recallAt: number; lastRecall: number;
  graniteShield: number; temporaryShields: { magicOnly?: boolean; blocksControl?: boolean; source: SeatId; effect: string; amount: number; expires: number; onDamage?: (attacker: Unit, hit: Hit) => void }[];
  lastChampionDamage: number;
  teleportStart: number; teleportAt: number; teleportTarget: Unit | null;
  skills: Mutable<SelfHeroState['skills']>; summoners: Mutable<SelfHeroState['summoners']>; inventory: Inv;
  items: ItemStats; passives: Set<UniquePassive>; wardCharges: number; wardReady: number;
  trinket: TrinketId; sweeperUntil: number;
  supportQuestGold: number; supportQuestCharges: number; supportQuestReady: number; supportWardCharges: number;
  path: readonly Vec2[]; waypoint: number; destination: Vec2 | null; pathRevision: number; remainderX: number; remainderY: number;
  direction: Vec2 | null; attackAt: number; attackTarget: Unit | null; attackOpening: DamageSpec | null; lastAttack: number; lastDamage: number;
  stunned: number; rooted: number; silenced: number; slow: number; slowBps: number; fast: number; fastBps: number; healHasteUntil: number;
  homeguardMode: 'none' | 'opening' | 'fountain' | 'respawn'; homeguardStart: number; homeguardReady: number; leftSpawn: boolean; homeguardBps: number; itemState?: HeroItemState;
  stasisWindow?: StasisCastWindow; stasis: number; stealth: number; stealthBps: number; opening: DamageSpec | null; exposed: number; attackedHero: Hero | null; aggression: number;
  passiveAt: number; bonusUntil: number; passiveBusy: boolean; nextHit: DamageSpec | null; nextHitRank: number; nextHitToken: CastToken | null;
  groveReadyAt?: Map<string, number>;
  groveChannel?: { camp: Monster; cancel: () => void };
  executeMarks: Map<SeatId, { until: number; slot: SkillSlot }>; contributors: Map<SeatId, number>;
  healthDamageTaken: number;
  spellblade: number; spellbladeReady: number; lifelineReady: number; reviveReady: number; spellShieldReady: number; echoReady: number;
  grievous: number; armorStacks: number; shredUntil: number; absorbStacks: number; absorbUntil: number;
  exhaust: number; inspired: number; deferred: number; deferredBy: Hero | null; burns: { source: Hero; amount: number; remaining: number; magic: boolean; elder: boolean; ignite: boolean; next: number }[];
  blueBuff: number; redBuff: number; baronBuff: number; elderBuff: number; heraldEye: boolean;
  elementalNav?: import('./navigation.js').RiftNavigation;
  teamSouls?: Record<Side, Element | null>;
  mountainSoulShield: number; mountainSoulReady: number; infernalSoulReady: number; hextechSoulReady: number; oceanSoulReady: number; oceanSoulStart: number; oceanSoulHp: number; oceanSoulMana: number; cloudSoulUntil: number; cloudSoulReady: number;
  dragonBuffs: Record<Element,number>;
  charge: { p: Part<'P11'>; start: number; aim: Vec2; slot: SkillSlot; rank: number; token: CastToken } | null;
  dash: { end: Vec2; remaining: number; through: boolean; damage?: DamageSpec; secondaryDamage?: DamageSpec; control?: HardControl; hit: Set<number>; rank: number; token: CastToken; unstoppable?: boolean; landing?: () => void; track?: Unit; onStep?: (from: Vec2, to: Vec2) => void; captive?: Hero; collideHeroes?: boolean } | null;
  priorCast: Hero['lastCast']; critMisses: number; critRun: number; critBalance: number; critRate: number; bountyBaseline: number; streak: number; lastKill: number; multi: number; lastCast: { slot: NonNullable<TickAction['cast']>['slot']; tick: number; spell?: SummonerSpell } | null;
  steroid: { spec: Extract<SkillPrimitiveSpecV2, { id: 'P18' }>; expires: number; rank: number; token: CastToken; target?: Unit } | null;
  intentTick: number; intent: string; bill: Bill; cpuTotal: number; fuelUsed?: number; trajectory: Int32Array;
}
export interface Minion extends Body {
  siegeGoldAtSpawn?: number;
  spellShardCarrier?: boolean;
  type: 'minion'; side: Side; lane: Lane; kind: MinionState['kind']; waypoint: number; attackDamage: number;
  waypoints: readonly Vec2[]; lastAttackTick: number; helpUntil: number; nextScan: number; siegeMultiplier: number;
  range: number; period: number; speed: number; armor: number; magicResist?: number; towerRate: number; minionRate: number;
  incomingTowerDamagePerTick: number; incomingMinionDamagePerTick: number;
  nextHitTick: number; nextHitDamage: number;
  alliedHits?: { delay: number; damage: number }[];
}
export interface Structure extends Body {
  type: 'structure'; side: Side; kind: 'turret' | 'inhibitor' | 'nexus'; lane: Lane | null; tier?: TurretTier;
  overgrowthReadyAt?: number; overgrowthActive?: boolean; destroyedOnce?: boolean;
  platesRemaining: number; bulwarkUntil: number; respawnAt: number; prerequisites: Structure[]; nearbyAttackers: number;
  resistance: number; magicResistance: number; heroShots: number;
}
export interface Monster extends Body {
  type: 'monster'; side: null; kind: MonsterCampState['kind']; homeSide: Side | null; home: Vec2; leashRadius: number;
  level: number; armor: number; magicResist: number; attackDamage: number;
  disengagedAt: number; attacksInCycle: number; nextCorrosion: number; gazeTarget: Hero | null; gazeUntil: number; eyeOpenAt: number;
  respawnAt: number; everSpawned?: boolean; element?: Element; patrol: readonly Vec2[]; waypoint: number; damageBy: Record<Side, number>;
  zoneSide: Side | null; zoneUntil: number; zone: readonly Vec2[];
}
export interface Deployable extends Body {
  rageUntil?: number; petShield?: Hero['temporaryShields'][number];
  visionLastSeen?: number; visionRemainder?: number; visionAccrued?: number; visionSettledAt?: number; baseWallDist?: number;
  trackedBy?: Side[]; revealedSide?: Side; revealedUntil?: number;
  type: 'ward' | 'summon'; side: Side; owner: Hero; kind: 'stealth' | 'control' | 'beacon' | 'herald' | CompanionKind;
  variant?: CompanionVariant; effectRadius?: number; resists?: {armor:number;magicResist:number};
  receiveHit?: (w: RiftWorld, source: Unit | null, amount: number, hit: Hit, cast?: CastToken) => number;
  companionKind?: CompanionKind; castSlot?: SkillSlot | null; attachedTo?: Unit; destination?: Vec2; speed?: number;
  arrival?: () => void; seen?: Set<number>; wallCells?: number[]; born?: number;
  expires: number; visionRadius: number; revealsStealth: boolean; range: number; period: number; damage: number; damageType: DamageSpec['type'];
  lane: Lane; charged: boolean;
}
export type Unit = Hero | Minion | Structure | Monster | Deployable;
export function blackShield(h: Hero, tick: number, controlAttempt?: RiftWorld) {
  if (h.shield <= 0) return false;
  const layer = h.temporaryShields.find(s => s.blocksControl && s.amount > 0 && s.expires > tick);
  if (layer) controlAttempt?.recorder?.combat?.blockedControl(tick, h, layer);
  return !!layer;
}
export function isGroveCamp(u: Unit | null): u is Monster {
  return u?.type === 'monster' && (u.homeSide !== null || u.kind === 'scuttle');
}
export function isEpicMonster(kind: Monster['kind']): boolean {
  return kind === 'herald' || kind === 'baron' || kind === 'elemental_dragon' || kind === 'elder_dragon' || kind === 'voidgrubs';
}

export function lineupUsesLolRules(req: RiftRequest): boolean {
  const drafted = new Set(SEAT_IDS.map(id => req.draft.assignments[id].championId));
  return req.catalog.some(spec => drafted.has(spec.slug) && (spec.lolPatch || spec.useLolNonlinearGrowth));
}
export function makeHero(req: RiftRequest, seatId: SeatId, lolRules = lineupUsesLolRules(req)): Hero {
  const assignment = req.draft.assignments[seatId], spec = req.catalog.find(c => c.slug === assignment.championId);
  if (!spec) throw new Error('Missing drafted champion ' + assignment.championId);
  const side = sideOf(seatId), s = spec.baseStats;
  const hooks = spec.hookId && (lolRules || (spec.hookId !== 'gnar' && spec.hookId !== 'xin_zhao')) ? championHooks[spec.hookId] : undefined;
  const chargeSlots = SKILL_SLOTS.filter(slot => spec.kit[slot].charges !== undefined);
  const attackMarks = SKILL_SLOTS.flatMap(slot => spec.kit[slot].primitives
    .filter((p): p is Part<'P22'> => p.id === 'P22' && !!p.attackTrigger).map(primitive => ({slot,primitive})));
  const rank = (slot: SkillSlot, n: number) => {
    const charges = spec.kit[slot].charges;
    return { rank: n, cooldownTicks: 0, ...(spec.kit[slot].cooldownTicksByRank.length === 6 && { stance: true as const }), ...(charges && { charges, maxCharges: charges, rechargeTicks: 0 }) };
  };
  const cap = resourceCap(spec, s.mana);
  const runeInit = lolRules ? initialRunePage(spec, assignment, seatId) : undefined;
  const ht = () => ({ attempts: 0, hits: 0 });
  const bill: Bill = { trainingSeat: req.seatMeta?.[seatId].trainingSeat ?? seatId, version: req.seatMeta?.[seatId].version ?? 'v0',
    championId: spec.slug, csAt10Min: null, missedCs: { mistimedAttack: 0, outOfRange: 0, alliedMinion: 0, tower: 0, contested: 0, deadOrRecalled: 0 },
    laneTradeNetHp: 0, skillHitRateBySlot: { Q: ht(), W: ht(), E: ht(), R: ht() }, hookExposure: ht(), redCircleExposure: ht(),
    comms: emptyCommsBill(),
    cpu: { steps: 0, averageMs: 0, peakMs: 0, timeoutCount: 0 }, deathTraces: [], faults: [] };
  return { ...body(seatId, side, RIFT_MAP_SPEC.bases[side].fountain.center, s.health, HERO_COLLISION_RADIUS), type: 'hero', side, seatId, spec,
    lolRules, attackRemainder: 0, hpRegenRemainder: 0, mpRegenRemainder: 0,
    ...(lolRules && runeInit && { supportMinionsShared: 0, keystone: runeInit.page.keystone, rune: createKeystoneState(),
      runePage: runeInit.page, runeFx: createRuneFx(runeInit.page),
      junglePet: assignment.junglePet ?? (assignment.summonerSpells.includes('smite') ? 'scorchclaw' : undefined) }),
    skillPoints: 0, manualLeveling: false, hasCastSkill: false, deathStreak: 0, ghostUntil: 0, ghostBps: 0, ironTrailUntil: 0,
    elixir: null, elixirUntil: 0, sorceryReadyAt: 0, sorceryManaRemainder: 0, potionUntil: 0, potionHealRemainder: 0, potionTotal: 0, potionDuration: 0, refillableCharges: 0,
    corrosionHalfPoints: 0, corrosionUntil: 0, scorchclawReadyAt: 0, gustwalkerUntil: 0, inBrush: false, mossShield: 0, bonusPermHp: 0,
    taunted: 0, tauntSource: null, blinded: 0, suppressed: 0, polymorphed: 0,
    alternateKit: undefined, modern: !!(spec.resourceType || spec.lolPatch || spec.hookId || spec.growthPerLevelCenti ||
      SKILL_SLOTS.some(slot => spec.kit[slot].castWhileMoving !== undefined || spec.kit[slot].resetsAutoAttack ||
        spec.kit[slot].charges || spec.kit[slot].primitives.some(p => p.id >= 'P20'))), hooks, chargeSlots, ...(attackMarks.length && {attackMarks}), stacks: {}, recasts: {}, reloadUntil: 0, lastCombat: -1000, castLockUntil: 0, revealedUntil: 0,
    form: null, empower: null, lastMarked: null, hookReady: 0, counter: 0,
    stats: { ...s }, mana: initialResource(spec, cap), maxMana: cap, level: 1, experience: 0, cs: 0, kills: 0, deaths: 0, assists: 0,
    gold: 500, earned: 500, damageDealt: 0, jungleCs: 0, junglePetReady: 0, visionScore: 0, visionScoreCenti: 0, wardsCleared: 0, shield: 0, shieldUntil: 0, respawnAt: 0, recallAt: 0, lastRecall: -10000,
    graniteShield: 0, temporaryShields: [], lastChampionDamage: -1000,
    teleportStart: 0, teleportAt: 0, teleportTarget: null,
    skills: { Q: rank('Q', Number((spec.skillOrder?.[0] ?? 'Q') === 'Q')), W: rank('W', Number(spec.skillOrder?.[0] === 'W')),
      E: rank('E', Number(spec.skillOrder?.[0] === 'E')), R: rank('R', Number(lolRules && innateUltimate(spec.slug))) },
    summoners: [{ spell: assignment.summonerSpells[0], cooldownTicks: 0 }, { spell: assignment.summonerSpells[1], cooldownTicks: 0 }],
    inventory: Array(6).fill(null), items: {}, passives: new Set(), wardCharges: 2, wardReady: 0,
    trinket: 'stealth_ward', sweeperUntil: 0,
    supportQuestGold: 0, supportQuestCharges: 0, supportQuestReady: 0, supportWardCharges: 0,
    path: [], waypoint: 0, destination: null, pathRevision: -1, remainderX: 0, remainderY: 0, direction: null,
    attackAt: 0, attackTarget: null, attackOpening: null, lastAttack: -1000, lastDamage: -1000, stunned: 0, rooted: 0, silenced: 0,
    slow: 0, slowBps: 0, fast: 0, fastBps: 0, healHasteUntil: 0, homeguardMode: 'none', homeguardStart: 0, homeguardReady: 0, leftSpawn: false, homeguardBps: 0,
    ...(lolRules && { itemState: createHeroItemState() }),
    // Keep the same object layout regardless of the order of deaths, item activations and stasis.
    deathCastUntil: undefined, lastActivatedItem: undefined, stasisWindow: undefined,
    stasis: 0, stealth: 0, stealthBps: 0, opening: null, exposed: -1000,
    attackedHero: null, aggression: 0, passiveAt: 0, bonusUntil: 0, passiveBusy: false, nextHit: null, nextHitRank: 1, nextHitToken: null,
    executeMarks: new Map(), contributors: new Map(), healthDamageTaken: 0, spellblade: 0, spellbladeReady: 0, lifelineReady: 0, reviveReady: 0,
    spellShieldReady: 0, echoReady: 0, grievous: 0, armorStacks: 0, shredUntil: 0, absorbStacks: 0, absorbUntil: 0,
    exhaust: 0, inspired: 0, deferred: 0, deferredBy: null, burns: [], blueBuff: 0, redBuff: 0, baronBuff: 0, elderBuff: 0,
    mountainSoulShield: 0, mountainSoulReady: 0, infernalSoulReady: 0, hextechSoulReady: 0, oceanSoulReady: 0, oceanSoulStart: 0, oceanSoulHp: 0, oceanSoulMana: 0, cloudSoulUntil: 0, cloudSoulReady: 0,
    heraldEye: false, dragonBuffs: {infernal:0,mountain:0,ocean:0,cloud:0,hextech:0,chemtech:0}, charge: null, dash: null, priorCast: null, critMisses: 0, critRun: 0, critBalance: 0, critRate: 0, bountyBaseline: 0, streak: 0, lastKill: -10000, multi: 0, lastCast: null, steroid: null, intentTick: -20, intent: '', bill, cpuTotal: 0,
    trajectory: new Int32Array(81 * 3) };
}
export function activeKit(h: Hero) { return h.alternateKit ?? h.spec.kit; }
export function chargeReleaseShape(parts: readonly SkillPrimitiveSpecV2[]) {
  const shape = parts[1];
  return parts[0]?.id === 'P11' && (shape?.id === 'P02' || shape?.id === 'P06' || shape?.id === 'P20') ? shape : undefined;
}
export function chargeProgress(c: NonNullable<Hero['charge']>, tick: number) {
  return Math.min(1, Math.max(0, (tick - c.start - c.p.minChargeTicks) / Math.max(1, c.p.maxChargeTicks - c.p.minChargeTicks)));
}
export function chargeMultiplier(p: Part<'P11'>, fraction: number) {
  return 1 + ((p.maxDamageMultiplierBps ?? 10000) - 10000) * fraction / 10000;
}
export function chargedSkillPower(h: Hero, channel: Part<'P11'>, full: DamageSpec, rank: number, target: Unit, fraction: number) {
  const min = skillPower(h, channel.damage, rank, target);
  if (channel.maxDamageMultiplierBps) return min * chargeMultiplier(channel, fraction);
  // Non-proportional rank and stat curves use the formula on the release shape as the other endpoint.
  return min + (skillPower(h, full, rank, target) - min) * fraction;
}
function innateUltimate(slug: string) {
  return slug === 'jayce' || slug === 'nidalee' || slug === 'elise' || slug === 'karma';
}
// The ammo resource remains the magazine. These champions also pay spell costs from their mana stat.
export function hasMagazineMana(h: Hero) {
  return h.lolRules && h.spec.resourceType === 'ammo' && h.spec.baseStats.mana > 4;
}
export function channeling(h: Hero, t: number) {
  return !!(h.recallAt || h.teleportAt || h.charge || h.castLockUntil > t || hexflashChanneling(h) ||
    (h.spec.slug === 'katarina' && (h.skills.R.activeUntil ?? 0) > t));
}
export function grantGold(h: Hero, amount: number) { h.gold += amount; h.earned += amount; }
export function initialResource(spec: LolChampionSpec, cap: number) {
  return spec.resourceType === 'fury' || spec.resourceType === 'ferocity' || spec.resourceType === 'courage' || spec.resourceType === 'crimson_rush' ? 0 : cap;
}
function resourceCap(spec: LolChampionSpec, mana: number) {
  switch (spec.resourceType) {
    case 'none': return 0;
    case 'energy': return 200;
    case 'courage':
    case 'fury': return 100;
    case 'ferocity': return 4;
    case 'crimson_rush': return 2;
    case 'ammo': return spec.lolChampionKey === '104' || spec.baseStats.mana === 2 ? 2 : 4;
    default: return mana;
  }
}
export function baseStat(h: Hero, stat: 'attackDamage' | 'armor' | 'magicResist' | 'health') {
  const growth = h.spec.growthPerLevelCenti?.[stat] ?? h.spec.growthPerLevel[stat] * 100;
  if (h.lolRules) return lolStatAtLevel(h.spec.baseStats[stat], growth, h.level);
  return h.spec.baseStats[stat] + Math.round(growth * (h.level - 1) / 100);
}
export function baseAttackDamage(h: Hero) {
  return baseStat(h, 'attackDamage');
}
export function baseHealthAtLevel(h: Hero) {
  return lolStatAtLevel(h.spec.baseStats.health, h.spec.growthPerLevelCenti?.health ?? h.spec.growthPerLevel.health * 100, h.level) + (h.stacks.skaarlBase ?? 0);
}
export function totalCritChanceBps(h: Hero) {
  let chance = h.items.critChanceBps ?? 0;
  if (h.lolRules && h.itemState) chance += h.itemState.yunTalCritBps;
  if (h.lolRules && h.spec.slug === 'tryndamere') chance += Math.round(h.mana * (35 + 15 * (h.level - 1) / 17));
  if (h.lolRules && h.spec.slug === 'senna') chance += 1000 * Math.floor((h.stacks.mist ?? 0) / 20);
  return Math.round(chance * (h.spec.critChanceMultiplierBps ?? 10000) / 10000);
}
export function critChanceBps(h: Hero) {
  return Math.min(10000, totalCritChanceBps(h));
}
export function lolCritMultiplierBps(h: Hero) {
  const base = h.spec.critDamageBps ?? LOL_S16_CONSTANTS.critDamageBps;
  const bonus = h.passives.has('crit_amp') ? LOL_S16_CONSTANTS.infinityEdgeCritBonusBps : 0;
  return Math.round((base + bonus) * (10000 - (h.spec.critDamagePenaltyBps ?? 0)) / 10000);
}
type FormulaStat = NonNullable<DamageSpec['statProducts']>[number]['per'];
function formulaStat(h: Hero, target: Unit | undefined, field: FormulaStat, basicAttackDamage?: number): number {
  if (typeof field !== 'string') return h.stacks[field.buff] ?? h.marks[field.buff]?.stacks ?? target?.marks[field.buff]?.stacks ?? 0;
  switch (field) {
    case 'abilityPower': case 'bonusAbilityPower': return h.stats.abilityPower;
    case 'attackDamage': return h.stats.attackDamage;
    case 'basicAttackDamage': return basicAttackDamage ?? h.stats.attackDamage;
    case 'bonusAttackDamage': return Math.max(0,h.stats.attackDamage - baseAttackDamage(h));
    case 'armor': return h.stats.armor;
    case 'bonusArmor': return Math.max(0,h.stats.armor-baseStat(h,'armor'));
    case 'magicResist': return h.stats.magicResist;
    case 'bonusMagicResist': return Math.max(0,h.stats.magicResist-baseStat(h,'magicResist'));
    case 'maxHealth': return h.maxHp;
    case 'bonusHealth': return Math.max(0,h.maxHp-baseHealthAtLevel(h));
    case 'maxMana': return h.maxMana;
    case 'bonusMana': return h.items.mana ?? 0;
    case 'moveSpeed': return h.stats.moveSpeed*2;
    case 'bonusMoveSpeed': return Math.max(0,h.stats.moveSpeed-h.spec.baseStats.moveSpeed)*2;
    case 'lethality': return h.items.armorPen ?? 0;
    case 'targetMaxHealth': return target?.maxHp ?? 0;
    case 'targetCurrentHealth': return target?.hp ?? 0;
    case 'targetMissingHealth': return target ? target.maxHp-target.hp : 0;
    case 'targetBonusHealth': return target?.type === 'hero' ? Math.max(0,target.maxHp-baseHealthAtLevel(target)) : 0;
    case 'expendedGrit': return h.stacks.expendedGrit ?? 0;
    case 'recordedDamage': return target?.marks['recorded_damage_'+h.seatId]?.payload ?? 0;
  }
}
export function skillPower(h: Hero, d: DamageSpec, rank: number, target?: Unit, basicAttackDamage?: number) {
  if (h.lolRules) {
    const idx = Math.max(0, rank - 1);
    const atRank = (values: readonly number[] | undefined, fallback = 0) => values?.[Math.min(idx, values.length - 1)] ?? fallback;
    const base = atRank(d.baseByLevelByRank?.[h.level-1] ?? d.baseByRank, d.base + idx * d.perRank);
    const bonusAD = atRank(d.bonusAttackDamageBpsByRank, d.bonusAttackDamageBps);
    const bonusArmor = atRank(d.bonusArmorBpsByRank, d.bonusArmorBps);
    const bonusMR = atRank(d.bonusMagicResistBpsByRank, d.bonusMagicResistBps);
    const currentHealth = atRank(d.targetCurrentHealthBpsByRank, d.targetCurrentHealthBps);
    const scaling = h.stats.attackDamage * atRank(d.attackDamageBpsByRank, d.attackDamageBps) +
      (bonusAD && Math.max(0, h.stats.attackDamage - baseAttackDamage(h)) * bonusAD) +
      (bonusArmor && Math.max(0, h.stats.armor - baseStat(h, 'armor')) * bonusArmor) +
      (bonusMR && Math.max(0, h.stats.magicResist - baseStat(h, 'magicResist')) * bonusMR) +
      h.stats.abilityPower * atRank(d.abilityPowerBpsByRank, d.abilityPowerBps) + h.stats.armor * atRank(d.armorBpsByRank, d.armorBps) +
      h.maxHp * atRank(d.maxHealthBpsByRank, d.maxHealthBps) + (h.items.health ?? 0) * atRank(d.bonusHealthBpsByRank, d.bonusHealthBps) +
      ((h.spec.resourceType ?? 'mana') === 'mana' || hasMagazineMana(h) ? h.items.mana ?? 0 : 0) * atRank(d.bonusManaBpsByRank, d.bonusManaBps) +
      (target ? target.hp * currentHealth + target.maxHp * atRank(d.targetMaxHealthBpsByRank) +
        (target.maxHp - target.hp) * atRank(d.targetMissingHealthBpsByRank, d.missingHealthDamageBps) : 0) +
      (h.items.armorPen ?? 0) * atRank(d.lethalityBpsByRank);
    let points = scaling / 10000;
    if (d.statProducts) for (const p of d.statProducts)
      points += formulaStat(h,target,p.quantity,basicAttackDamage) * formulaStat(h,target,p.per,basicAttackDamage) * atRank(p.coefficientPpmByRank) / 1_000_000;
    if (d.extraRatiosBpsByRank) for (const field of (Object.keys(d.extraRatiosBpsByRank) as (keyof typeof d.extraRatiosBpsByRank)[]).sort())
      points += formulaStat(h,target,field,basicAttackDamage) * atRank(d.extraRatiosBpsByRank[field]) / 10000;
    if (d.buffRatiosBpsByRank) for (const buff of Object.keys(d.buffRatiosBpsByRank).sort())
      points += formulaStat(h,target,{buff}) * atRank(d.buffRatiosBpsByRank[buff]) / 10000;
    let raw = Math.max(atRank(d.minimumByRank), base + Math.floor(points));
    if (target?.type === 'monster' && d.monsterCapByRank) raw = Math.min(raw,atRank(d.monsterCapByRank));
    if (d.bonusAttackSpeedScaleBpsByRank) {
      const ratio = h.spec.attackSpeedRatioPerThousandTicks ?? h.spec.baseStats.attacksPerThousandTicks;
      const bonus = (h.stats.attacksPerThousandTicks - h.spec.baseStats.attacksPerThousandTicks) / Math.max(1, ratio);
      raw = Math.round(raw * (1 + bonus * atRank(d.bonusAttackSpeedScaleBpsByRank) / 10000));
    }
    if (!d.critScaleBps) return raw;
    const multiplier = d.critScaleUsesCritDamage === false ? 10000 : lolCritMultiplierBps(h) - 10000;
    return raw + Math.floor(raw * d.critScaleBps * critChanceBps(h) * multiplier / 1e12);
  }
  return d.base + d.perRank * Math.max(0, rank - 1) + Math.floor((h.stats.attackDamage * d.attackDamageBps + h.stats.abilityPower * d.abilityPowerBps +
    (d.bonusAttackDamageBps ? Math.max(0, h.stats.attackDamage - baseAttackDamage(h)) * d.bonusAttackDamageBps : 0) +
    (target ? (target.maxHp - target.hp) * (d.missingHealthDamageBps ?? 0) : 0) + h.maxHp * (d.maxHealthBps ?? 0) + (h.items.health ?? 0) * (d.bonusHealthBps ?? 0) + h.stats.armor * (d.armorBps ?? 0)) / 10000);
}
export function cloudAdjustedSlow(h: Hero, strengthBps: number) {
  const cloud = LOL_S16_CONSTANTS.dragons.cloud;
  const resistance = Math.min(cloud.maxSlowResistBps, h.dragonBuffs.cloud * cloud.slowResistBps);
  return Math.round(strengthBps * (10000 - resistance) / 10000);
}

const baron = LOL_S16_CONSTANTS.monsters.baron;
export function refresh(h: Hero, tick: number) {
  const stats = h.stats, base = h.spec.baseStats, g = h.spec.growthPerLevel, b = h.items, levels = h.level - 1;
  const fields = ['health', 'mana', 'attackDamage', 'abilityPower', 'armor', 'magicResist', 'moveSpeed'] as const;
  for (const k of fields) stats[k] = base[k] * (k === 'moveSpeed' && base[k] <= 60 ? 10 : 1) + g[k] * levels + (b[k] ?? 0);
  const serpentineBaseMs = h.lolRules && h.spec.slug === 'cassiopeia'
    ? base.moveSpeed * (base.moveSpeed <= 60 ? 10 : 1) + 2 * levels
    : 0;
  if (serpentineBaseMs > 0) stats.moveSpeed += 2 * levels;
  const centi = h.spec.growthPerLevelCenti;
  if (centi || h.lolRules) for (const k of ['health','mana','attackDamage','armor','magicResist'] as const) {
    const growth = centi?.[k] ?? g[k] * 100;
    stats[k] = (h.lolRules ? lolStatAtLevel(base[k], growth, h.level) : base[k] + Math.round(growth * levels / 100)) + (b[k] ?? 0);
  }
  const activeSteroid = h.steroid && tick < h.steroid.expires ? h.steroid : null;
  const steroid = activeSteroid?.spec;
  if (steroid) stats.moveSpeed += Math.round(stats.moveSpeed * steroid.moveSpeedBps / 10000);
  stats.attackRange = base.attackRange + g.attackRange * levels;
  const steroidAttackSpeed = activeSteroid?.spec.attackSpeedBpsByRank?.[activeSteroid.rank - 1] ?? steroid?.attackSpeedBps ?? 0;
  const whimsy = h.marks.whimsy;
  let bonusAsBps = (whimsy && whimsy.expiresTick>tick ? whimsy.payload ?? 0 : 0) + (b.attackSpeedBps ?? 0) + steroidAttackSpeed + (h.inspired > tick ? 2500 : 0) + ((h.marks.call_of_the_freljord?.expiresTick ?? 0) > tick ? h.marks.call_of_the_freljord!.payload ?? 0 : 0) +
    (h.lolRules ? h.dragonBuffs.hextech * LOL_S16_CONSTANTS.dragons.hextech.attackSpeedBps + s16BonusAttackSpeedBps(h, tick) + runeAttackSpeed(h, tick) + (h.hooks?.bonusAttackSpeedBps?.(h) ?? 0) : 0);
  if (h.attackMarks) for (const {slot,primitive} of h.attackMarks) {
    bonusAsBps += primitive.passiveAttackSpeedBpsByRank?.[h.skills[slot].rank - 1] ?? 0;
  }
  if (h.lolRules && h.taunted > tick && h.tauntMode === 'berserk') bonusAsBps += 10000;
  stats.attacksPerThousandTicks = h.lolRules && h.spec.baseAttackSpeedBps !== undefined && h.spec.attackSpeedRatioBps !== undefined
    ? lolAttackSpeedFromBps(h.spec.baseAttackSpeedBps, h.spec.attackSpeedRatioBps, h.spec.attackSpeedGrowthBps ?? 0, bonusAsBps, h.level)
    : h.lolRules ? lolAttackSpeedPerThousandTicks(base.attacksPerThousandTicks,
    h.spec.attackSpeedRatioPerThousandTicks ?? base.attacksPerThousandTicks, h.spec.attackSpeedGrowthBps ?? 0, bonusAsBps, h.level) :
    Math.max(1, Math.round((base.attacksPerThousandTicks + (h.spec.attackSpeedGrowthBps === undefined ? levels * g.attacksPerThousandTicks : 0)) *
      (10000 + levels * (h.spec.attackSpeedGrowthBps ?? 0) + bonusAsBps) / 10000));
  if (!h.lolRules && h.passives.has('spell_amp')) stats.abilityPower = Math.round(stats.abilityPower * 1.35);
  if (h.lolRules && h.baronBuff > tick) {
    const elapsed = Math.max(0, h.baronBuff - baron.buffTicks - baron.spawnTick);
    stats.attackDamage += Math.min(baron.buffMaxAd, Math.round(baron.buffAd + baron.buffAdPerMinute * elapsed / 1200));
    stats.abilityPower += Math.min(baron.buffMaxAp, Math.round(baron.buffAp + baron.buffApPerMinute * elapsed / 1200));
  }
  const buffs = h.dragonBuffs;
  const infernal = h.lolRules ? LOL_S16_CONSTANTS.dragons.infernal.statBps / 10000 : 0.03;
  const mountain = h.lolRules ? LOL_S16_CONSTANTS.dragons.mountain.resistBps / 10000 : 0.04;
  stats.attackDamage += Math.round(stats.attackDamage * buffs.infernal * infernal);
  stats.abilityPower += Math.round(stats.abilityPower * buffs.infernal * infernal);
  stats.armor += Math.round(stats.armor * buffs.mountain * mountain);
  stats.magicResist += Math.round(stats.magicResist * buffs.mountain * mountain);
  if (h.lolRules) {
    const cloud = LOL_S16_CONSTANTS.dragons.cloud;
    const soulBonus = h.teamSouls?.[h.side] === 'cloud' ? cloud.soulMoveSpeedBps : 0;
    stats.moveSpeed += Math.round(stats.moveSpeed * soulBonus / 10000);
  } else stats.moveSpeed += Math.round(stats.moveSpeed * buffs.cloud * 0.025);
  const effect = activeKit(h).passive.effect;
  if (effect.kind === 'stat_bonus' && (h.bonusUntil > tick || activeKit(h).passive.trigger === 'always')) {
    const stat = ({ attack_damage: 'attackDamage', armor: 'armor', magic_resist: 'magicResist', move_speed: 'moveSpeed', attack_speed: 'attacksPerThousandTicks' } as const)[effect.stat];
    stats[stat] += Math.round(stats[stat] * effect.bonusBps / 10000);
  }
  if (h.form) {
    const p = h.form.p;
    stats.attackDamage += Math.round(stats.attackDamage * (p.attackDamageBonusBps ?? 0) / 10000);
    stats.moveSpeed += Math.round(stats.moveSpeed * (p.moveSpeedBonusBps ?? 0) / 10000);
    stats.attackRange = p.attackRange ?? stats.attackRange;
  }
  if ((h.marks.ground_slam?.expiresTick ?? 0) > tick)
    stats.attacksPerThousandTicks = Math.max(1,Math.round(stats.attacksPerThousandTicks * (10000 - h.marks.ground_slam!.payload!) / 10000));
  if (serpentineBaseMs > 0 && stats.moveSpeed > serpentineBaseMs) {
    // Serpentine Grace (16.23.1): Cassiopeia cannot buy boots, scales MS with level, and amplifies bonus MS by 5% + 1.8%/level.
    stats.moveSpeed += Math.round((stats.moveSpeed - serpentineBaseMs) * (500 + 180 * levels) / 10000);
  }
  const priorRiderMax = h.stacks.riderMax;
  h.hooks?.stats?.(h, tick);
  if (h.lolRules) {
    stats.armor += h.marks.stand_behind_me_armor?.payload ?? 0;
    stats.magicResist += h.marks.stand_behind_me_mr?.payload ?? 0;
    const campfire = h.marks.milio_campfire_range;
    if (campfire?.payload && campfire.expiresTick > tick)
      stats.attackRange += Math.round(base.attackRange * campfire.payload / 10000);
    if (h.elixirUntil <= tick) h.elixir = null;
    if (h.elixir === 'elixir_of_iron') stats.health += 300;
    if (h.elixir === 'elixir_of_sorcery') stats.abilityPower += 50;
    if (h.elixir === 'elixir_of_wrath') stats.attackDamage += 30;
    stats.health += h.bonusPermHp;
    const growth = h.marks.wild_growth;
    if (growth && growth.expiresTick > tick) stats.health += growth.payload ?? 0;
    applyS16ItemStats(h, tick);
    applyRuneStats(h, tick);
    let adDrain = 0;
    for (const key in h.marks) {
      if (key.charCodeAt(0) !== 115 || !key.startsWith('stat_drain_')) continue;
      const mark = h.marks[key]!;
      if (mark.expiresTick <= tick || !mark.payload) continue;
      if (key.startsWith('stat_drain_armor_')) stats.armor -= mark.payload;
      else if (key.startsWith('stat_drain_magicResist_')) stats.magicResist -= mark.payload;
      else if (key.startsWith('stat_drain_attackDamage_')) adDrain += mark.payload;
    }
    if (adDrain) stats.attackDamage = Math.max(0, stats.attackDamage - adDrain);
    if (h.passives.has('spell_amp')) stats.abilityPower = Math.round(stats.abilityPower * (10000 + LOL_S16_CONSTANTS.deathcapApAmpBps) / 10000);
    stats.attacksPerThousandTicks = Math.min(runeUncapsAttackSpeed(h, tick) ? RUNE_VALUES.hail_of_blades.attackSpeedCap * 50 : 150, stats.attacksPerThousandTicks);
  }
  for (const slot of h.chargeSlots) {
    const state = h.skills[slot], limit = h.hooks?.chargeLimit?.(h, slot) ?? activeKit(h)[slot].charges!;
    state.charges = Math.min(limit, state.charges! + Math.max(0, limit - state.maxCharges!)); state.maxCharges = limit;
  }
  const cap = resourceCap(h.spec, stats.mana);
  if (!hasMagazineMana(h)) stats.mana = cap;
  if (h.spec.resourceType === 'ammo' && cap === 4) stats.attacksPerThousandTicks = base.attacksPerThousandTicks;
  if (h.lolRules) {
    if (h.hp > 0 && h.stacks.dismounted && !h.stacks.riderHp && priorRiderMax)
      h.hp = Math.min(h.stacks.riderMax!, h.hp + Math.max(0,h.stacks.riderMax! - priorRiderMax));
    else if (h.hp > 0) h.hp = Math.min(stats.health, h.hp + Math.max(0, stats.health - h.maxHp));
  } else h.hp = Math.max(0, Math.min(stats.health, h.hp + (h.hp ? stats.health - h.maxHp : 0)));
  h.maxHp = stats.health;
  h.mana = Math.max(0, Math.min(cap, h.mana + cap - h.maxMana)); h.maxMana = cap;
}
export function experience(h: Hero, xp: number, tick: number) {
  h.experience += xp;
  const [a='Q', b='W', c='E'] = h.spec.skillOrder ?? [];
  const order: SkillSlot[] = h.skills.R.stance ? [a,'R',b,c,'R',a,'R',b,'R',a,'R',b,a,b,a,'R',a,b] :
    [a,b,c,a,a,'R',a,b,a,b,'R',b,b,c,c,'R',c,c];
  while (h.level < 18 && h.experience >= (h.lolRules ? LOL_XP_CUMULATIVE_BY_LEVEL[h.level]! : 95 * h.level + 32 * h.level * h.level)) {
    const slot = order[h.level]!;
    // The protocol projects four-rank innate ultimates onto three observable ranks.
    if (h.lolRules && h.manualLeveling) h.skillPoints++;
    else if (!(h.lolRules && slot === 'R' && innateUltimate(h.spec.slug) && (h.spec.slug === 'jayce' || h.level === 5)))
      h.skills[slot].rank++;
    h.level++; refresh(h, tick);
    if (h.lolRules && h.passives.has('enlighten') && (!h.spec.resourceType || h.spec.resourceType === 'mana')) {
      h.mana = Math.min(h.maxMana, h.mana + Math.round(h.maxMana * 0.2));
    }
  }
}
export function levelUpSkill(h: Hero, slot: SkillSlot, tick: number) {
  if (!h.lolRules) return;
  if (!h.manualLeveling && h.level === 1 && tick <= 20 && !h.hasCastSkill && (slot !== 'R' || h.skills.R.stance)) {
    for (const ability of h.skills.R.stance ? SKILL_SLOTS : ['Q', 'W', 'E'] as const) h.skills[ability].rank = Number(slot === ability);
  } else if (h.skillPoints > 0) {
    const limit = h.skills[slot].stance ? (h.level >= 16 ? 6 : Math.min(5, Math.ceil(h.level / 2))) :
      slot === 'R' ? Number(h.level >= 6) + Number(h.level >= 11) + Number(h.level >= 16) : Math.min(5, Math.ceil(h.level / 2));
    if (h.skills[slot].rank < limit) { h.skills[slot].rank++; h.skillPoints--; }
  }
  h.manualLeveling = true;
}
export function activeInventory(h: Hero): ItemId[] {
  return h.inventory.flatMap(i => {
    if (!i || i.cooldownTicks) return [];
    const active = resolveItemSpec(i.itemId, h.lolRules).active;
    if (!active || active.kind === 'place_control_ward' || active.kind === 'place_sightstone_ward') return [];
    if (h.lolRules && (active.kind === 'consume_health_potion' || active.kind === 'consume_refillable_potion')) return [];
    return [i.itemId];
  });
}

