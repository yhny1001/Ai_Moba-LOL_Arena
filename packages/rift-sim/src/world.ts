import { settleWardVision } from './vision-score.js';
import { advanceDisplacements } from './displacement.js';
import { ELEMENTAL_ZONES, LOL_S16_CONSTANTS, MatchScrimTelemetrySchema, RIFT_MAP_SPEC, SEAT_IDS, SKILL_SLOTS, freezeData } from '@arena/protocol';
import type { CombatProcEvent, CombatProcKind, ItemId, LolChampionSpec, MatchRosterEntry, MatchSimulationOutput, PlayerObservation, ReplayEvent, SeatControllerMap, SeatId, ShopRejectReason, Side, TickAction, TickContext, UnitMark, Vec2 } from '@arena/protocol';
import { makeMonsters, makeStructures, pruneHeroTurretLocks, scuttleZone, updateBattlefield } from './battlefield.js';
import { isTeleportAnchoredMinion } from './minion-aggro.js';
import { advanceHeroEffects, advanceTeleport, dealDamage, updateHero } from './combat.js';
import type { Hit } from './combat.js';
import { TeamBus } from './comms.js';
import { body, bySeat, channeling, cloudAdjustedSlow, face, headingFromDelta, idleAction, levelUpSkill, lineupUsesLolRules, makeHero, refresh } from './entities.js';
import type { CastToken, DamageSpec, Deployable, Element, Hero, Minion, Monster, Mutable, RiftRequest, Structure, Unit } from './entities.js';
import { RiftNavigation, coordinate, distance2, toward } from './navigation.js';
import { SplitMix64 } from './random.js';
import { Recorder } from './replay.js';
import { ITEM_ACTIVE_GROUP_COUNT, buyWithReason, sell, swapTrinket } from './shop.js';
import { mixHeroItemState, s16MoveSpeedFactor } from './s16-items.js';
import { spellbookSwap } from './keystones.js';
import type { GlacialZone } from './keystones.js';
import { hashRuneFx } from './rune-effects.js';
import { clearTaunt, followBerserk, onS16Movement } from './s16-mechanics.js';
import { SkillSystem } from './skills.js';
import { UnitIndex } from './spatial.js';
import { Fog } from './vision.js';

function championDamageType(spec: LolChampionSpec): MatchRosterEntry['damageType'] {
  let phys = 0, magic = 0;
  for (const slot of SKILL_SLOTS) {
    for (const p of spec.kit[slot].primitives) {
      const specs: (DamageSpec | undefined)[] = [
        'damage' in p ? p.damage : undefined,
        p.id === 'P14' ? p.openingDamage : undefined,
        p.id === 'P16' && p.effect.kind === 'beam' ? p.effect.damage : undefined,
        p.id === 'P22' && p.effect.kind === 'damage' ? p.effect.damage : undefined,
        p.id === 'P23' && p.followup.kind !== 'swap' ? p.followup.damage : undefined,
        p.id === 'P29' ? p.onHitDamage : undefined,
        ...(p.id === 'P24' ? p.stages.map(s => s.damage) : []),
      ];
      for (const d of specs) {
        if (!d) continue;
        const adScale = d.attackDamageBps > 0 || (d.bonusAttackDamageBps ?? 0) > 0 ||
          !!d.attackDamageBpsByRank?.some(v => v > 0) || !!d.bonusAttackDamageBpsByRank?.some(v => v > 0) ||
          !!d.lethalityBpsByRank?.some(v => v > 0);
        const apScale = d.abilityPowerBps >= 2500 || !!d.abilityPowerBpsByRank?.some(v => v >= 2500);
        if (d.type === 'physical' || adScale) phys++;
        if (d.type === 'magic' || apScale) magic++;
      }
    }
  }
  if (spec.class === 'Marksman') return magic >= 2 ? 'mixed' : 'physical';
  if (spec.class === 'Mage') return phys >= 2 ? 'mixed' : 'magic';
  if (phys > 0 && magic > 0 && Math.min(phys, magic) * 2 >= Math.max(phys, magic)) return 'mixed';
  if (phys > magic) return 'physical';
  if (magic > phys) return 'magic';
  return spec.class === 'Fighter' || spec.class === 'Assassin' ? 'physical' : 'magic';
}

export const EMERGENCY_MAX_TICKS = 360_000;
export interface PendingBolt {
  id: number;
  source: Minion | Structure;
  target: Unit;
  damage: number;
  type: 'physical' | 'true';
  impactTick: number;
  splash?: boolean;
}
const blueFirst = [0, 5, 1, 6, 2, 7, 3, 8, 4, 9];
const redFirst = [5, 0, 6, 1, 7, 2, 8, 3, 9, 4];
// Integer-scaled (cos, sin) * 1024 for ±45°, ±65° and ±85° deterministic wall-slide tangents.
const slideRotations = [[724, 724], [433, 928], [89, 1020]] as const;
const slideSigns = [1, -1] as const;
const byIndexAsc = (a: Unit, b: Unit) => a.index - b.index;
const byIndexDesc = (a: Unit, b: Unit) => b.index - a.index;
const BLUE_FOUNTAIN = RIFT_MAP_SPEC.bases.blue.fountain;
const RED_FOUNTAIN = RIFT_MAP_SPEC.bases.red.fountain;
const BLUE_FOUNTAIN_CX = BLUE_FOUNTAIN.center.x, BLUE_FOUNTAIN_CY = BLUE_FOUNTAIN.center.y;
const BLUE_FOUNTAIN_MAX_X = BLUE_FOUNTAIN_CX + BLUE_FOUNTAIN.radius, BLUE_FOUNTAIN_MAX_Y = BLUE_FOUNTAIN_CY + BLUE_FOUNTAIN.radius;
const BLUE_FOUNTAIN_R2 = BLUE_FOUNTAIN.radius * BLUE_FOUNTAIN.radius;
const RED_FOUNTAIN_CX = RED_FOUNTAIN.center.x, RED_FOUNTAIN_CY = RED_FOUNTAIN.center.y;
const RED_FOUNTAIN_MIN_X = RED_FOUNTAIN_CX - RED_FOUNTAIN.radius, RED_FOUNTAIN_MIN_Y = RED_FOUNTAIN_CY - RED_FOUNTAIN.radius;
const RED_FOUNTAIN_R2 = RED_FOUNTAIN.radius * RED_FOUNTAIN.radius;
let activeSeparateTick = 0;
let worldMapsGeneralized = false;
const worldMapAnchors: unknown[] = [];
const unitShapeAnchors: unknown[] = [];
const noopClosure = () => {};
const warmSeats = {
  contextLifetime: 'callback' as const,
  onMatchStart() { return { elapsedMs: 0 }; },
  onTick() { return { action: idleAction, elapsedMs: 0 }; },
};
function isSeparableHero(h: Hero): boolean {
  const t = activeSeparateTick;
  if (h.hp <= 0 || h.recallAt || h.teleportAt || h.dash || h.forcedMove ||
      h.airborneUntil > t || h.stasis > t || h.stunned > t || h.rooted > t || (h.lolRules && (h.suppressed > t || channeling(h, t)))) return false;
  const p = h.position;
  if (h.side === 'blue') {
    if (p.x > BLUE_FOUNTAIN_MAX_X || p.y > BLUE_FOUNTAIN_MAX_Y) return true;
    const dx = p.x - BLUE_FOUNTAIN_CX, dy = p.y - BLUE_FOUNTAIN_CY;
    return dx * dx + dy * dy > BLUE_FOUNTAIN_R2;
  }
  if (p.x < RED_FOUNTAIN_MIN_X || p.y < RED_FOUNTAIN_MIN_Y) return true;
  const dx = p.x - RED_FOUNTAIN_CX, dy = p.y - RED_FOUNTAIN_CY;
  return dx * dx + dy * dy > RED_FOUNTAIN_R2;
}

export class RiftWorld {
  tick = 0;
  winner: Side | null = null;
  readonly maxTicks: number;
  readonly rng: SplitMix64;
  readonly nav: RiftNavigation;
  readonly space = new UnitIndex();
  readonly heroes: Record<SeatId, Hero>;
  readonly heroList: Hero[];
  readonly activeCastObservers: readonly Hero[];
  readonly allyHitObservers: readonly Hero[];
  readonly championDeathObservers: readonly Hero[];
  readonly aidObservers: readonly Hero[];
  readonly minionSpawnObservers: readonly Hero[];
  readonly teams: Record<Side, Hero[]>;
  readonly lolRules: boolean;
  readonly structures: Structure[];
  readonly turrets: Structure[];
  readonly turretCalls = new Map<number, Map<Structure, number>>();
  readonly aggroMatrix = new Int32Array(100);
  readonly turretHeatUntil = new Int32Array(64);
  readonly structureLastDamage = new Int32Array(64).fill(-1000);
  readonly structureBulwarkExpiries = new Int32Array(64 * 5);
  readonly activeTurrets: Structure[] = [];
  readonly fallenInhibitors = new Set<Structure>();
  nextTurretScan = 0;
  readonly monsters: Monster[];
  readonly activeMonsters = new Set<Monster>();
  nextMonsterSpawn: number;
  readonly crabs: Monster[];
  readonly minions: Minion[] = [];
  readonly pendingBolts: PendingBolt[] = [];
  readonly laneFormationRoutes = new Map<string, readonly Vec2[]>();
  laneFormationRevision = 0;
  readonly deployables: Deployable[] = [];
  readonly displaced = new Set<Unit>();
  readonly recordingMarks = new Set<{ source: Hero; target: Unit; mark: Mutable<UnitMark> }>();
  readonly modern: boolean;
  readonly units = new Map<string, Unit>();
  readonly events: ReplayEvent[] = [];
  riftElement?: Element;
  readonly remainingElements: Element[] = ['infernal','mountain','ocean','cloud'];
  drawDragon(): Element { return this.remainingElements.splice(this.rng.int('dragon',this.remainingElements.length),1)[0]!; }
  transformRift(element: Element) {
    if (!this.lolRules && (element === 'hextech' || element === 'chemtech')) return;
    this.riftElement = element;
    const mobile = element === 'mountain'
      ? [...this.heroList, ...this.minions, ...this.activeMonsters, ...this.summons]
        .filter(unit => unit.hp > 0 && this.nav.isWalkable(unit.position))
      : [];
    this.nav.transform(element);
    for (const unit of mobile) {
      if (!this.nav.isWalkable(unit.position)) this.place(unit, this.nav.outsideWall(unit.position));
    }
  }
  readonly voidgrubs = { blue: 0, red: 0 };
  readonly pitMonsters: Monster[];
  readonly glacialZones: GlacialZone[] = [];
  readonly objectiveBounties = { blueActive: false, redActive: false, turretBonus: 250, epicBonus: 300 };
  updateObjectiveBounties() {
    if (!this.lolRules || this.tick < 12000) return;
    let diff = 0;
    for (let i = 0; i < 5; i++) diff += this.teams.blue[i]!.earned - this.teams.red[i]!.earned;
    const b = this.objectiveBounties;
    b.blueActive = diff <= -3500 || (b.blueActive && diff <= -1500);
    b.redActive = diff >= 3500 || (b.redActive && diff >= 1500);
  }
  objectiveBountyShare(side: Side, objective: 'turret' | 'epic') {
    if (!this.lolRules || this.tick < 12000) return 0;
    this.updateObjectiveBounties();
    const b = this.objectiveBounties;
    return (side === 'blue' ? b.blueActive : b.redActive) ? (objective === 'turret' ? b.turretBonus : b.epicBonus) / 5 : 0;
  }
  readonly dragons = { blue: 0, red: 0 };
  readonly soul: Record<Side, Element | null> = { blue: null, red: null };
  readonly destroyed = { blue: 0, red: 0 };
  firstBloodClaimed = false;
  firstTowerClaimed = false;
  readonly skills = new SkillSystem(this);
  readonly bus = new TeamBus(this);
  readonly fog: Fog;
  private readonly borrowed: Record<SeatId, TickContext>;
  private readonly borrowedList: TickContext[];
  readonly recorder: Recorder | null;
  serial = 0;
  private nextId = 0;
  private readonly scheduled = new Map<number, (() => void)[]>();
  private scheduledCount = 0;
  private readonly tie: Side;
  readonly request: RiftRequest;
  private readonly seats: SeatControllerMap;
  private hashA = 0.5;
  private hashB = 0.5;
  private readonly actions: TickAction[] = Array(10).fill(idleAction);
  readonly itemActiveUntil = new Int32Array(10 * ITEM_ACTIVE_GROUP_COUNT);
  readonly overhealShield = new Int32Array(10);
  readonly overhealUntil = new Int32Array(10);
  readonly deferralGeneration = new Int32Array(10);
  readonly spellManaSpent = new Int32Array(10);
  readonly overlappingSlows = new WeakMap<Unit, { ends: Map<number, number>; transition: number }>();
  readonly hemorrhagePulses = new WeakMap<Unit, () => void>();
  constructor(rawRequest: RiftRequest) {
    const limit = rawRequest.maxTicks ?? 0;
    this.maxTicks = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : EMERGENCY_MAX_TICKS;
    const request: RiftRequest = {
      matchId: rawRequest.matchId,
      campaignId: rawRequest.campaignId,
      generation: rawRequest.generation,
      seriesId: rawRequest.seriesId,
      gameNumber: rawRequest.gameNumber,
      seed: rawRequest.seed,
      maxTicks: this.maxTicks,
      catalog: rawRequest.catalog,
      catalogVersion: rawRequest.catalogVersion,
      participants: rawRequest.participants,
      draft: rawRequest.draft,
      playbooks: rawRequest.playbooks,
      seatMeta: rawRequest.seatMeta,
      seats: rawRequest.seats,
      recordReplay: rawRequest.recordReplay ?? true,
    };
    this.request = request;
    this.seats = request.seats;
    this.rng = new SplitMix64(request.seed);
    this.hashA = Number(this.rng.seed & 0xffffffffn) ^ 0x811c9dc5; this.hashB = Number(this.rng.seed >> 32n) ^ 0x9e3779b9;
    this.tie = this.rng.int('tiebreak', 2) ? 'red' : 'blue';
    this.lolRules = lineupUsesLolRules(request);
    this.nav = new RiftNavigation(this.lolRules);
    if (this.lolRules) this.remainingElements.push('hextech', 'chemtech');
    this.structures = makeStructures(this.lolRules); this.turrets = this.structures.filter(s => s.kind === 'turret');
    this.monsters = makeMonsters(this.lolRules); this.crabs = this.monsters.filter(m => m.kind === 'scuttle');
    this.pitMonsters = this.lolRules ? this.monsters.filter(m => m.kind === 'baron' || m.kind === 'herald' || m.kind === 'voidgrubs') : [];
    this.nextMonsterSpawn = Math.min(...this.monsters.map(m => m.respawnAt));
    this.heroes = bySeat(id => makeHero(request, id, this.lolRules)); this.heroList = SEAT_IDS.map(id => this.heroes[id]);
    if (this.lolRules) for (const h of this.heroList) { h.elementalNav = this.nav; h.teamSouls = this.soul; }
    this.activeCastObservers = this.heroList.filter(h => h.hooks?.otherActive);
    this.allyHitObservers = this.heroList.filter(h => h.hooks?.allyOnHit);
    this.championDeathObservers = this.heroList.filter(h => h.hooks?.championDeath);
    this.aidObservers = this.heroList.filter(h => h.hooks?.allyAid);
    this.minionSpawnObservers = this.heroList.filter(h => h.hooks?.minionSpawn);
    this.modern = this.lolRules || this.heroList.some(h => h.modern);
    this.teams = { blue: this.heroList.slice(0, 5), red: this.heroList.slice(5) };
    this.monsters.find(m => m.kind === 'elemental_dragon')!.element = this.drawDragon();
    for (const turret of this.turrets) this.space.watchTurret(turret, 800);
    for (const u of [...this.heroList, ...this.structures, ...this.monsters]) this.register(u);
    for (const h of this.heroList) h.hooks?.init?.(this, h);
    this.fog = new Fog(this); this.fog.refresh();
    this.borrowed = bySeat(id => this.fog.borrowed(this.heroes[id]));
    this.borrowedList = SEAT_IDS.map(id => this.borrowed[id]);
    const roster = freezeData(bySeat<MatchRosterEntry>(id => {
      const h = this.heroes[id];
      const spells = request.draft.assignments[id].summonerSpells;
      return {
        seatId: h.seatId, championId: h.spec.slug, class: h.spec.class,
        attackRange: h.spec.baseStats.attackRange,
        damageType: championDamageType(h.spec),
        summoners: [spells[0], spells[1]] as const,
        ...(this.lolRules && { keystone: h.keystone, ...(h.runePage && { secondaryTree: h.runePage.secondaryTree }), ...(h.junglePet && { junglePet: h.junglePet }),
          powerSpike: h.spec.powerSpike, ...(h.spec.archetype && { archetype: h.spec.archetype }), kit: h.spec.kit }),
        resourceType: h.spec.resourceType ?? 'mana',
      };
    }));
    for (const h of this.heroList) {
      freezeData(h.spec.kit); freezeData(request.playbooks[h.side]);
      this.mixText(h.spec.slug); refresh(h, 0);
      try {
        const init = request.seats.onMatchStart?.(h.seatId, { matchId: request.matchId, seatId: h.seatId, championId: h.spec.slug,
          myHeroSpec: h.spec.kit, playbook: request.playbooks[h.side], roster }, request.catalog);
        if (init?.error) h.bill.faults.push({ tick: 0, kind: 'runtime', elapsedMs: init.elapsedMs, stack: init.error });
      } catch (error) { h.bill.faults.push({ tick: 0, kind: 'runtime', elapsedMs: 0, stack: String(error) }); }
    }
    this.recorder = request.recordReplay === false ? null : new Recorder(this);
    this.updateHash(); this.recorder?.capture();
    if (!worldMapsGeneralized) {
      worldMapsGeneralized = true;
      const makeWarm = (seedOffset: number, transform?: { el: Element; side: Side }) => {
        const peer = new RiftWorld({ ...request, seed: request.seed + seedOffset, seats: warmSeats, recordReplay: false });
        peer.step();
        peer.fog.sense('blue');
        peer.fog.sense('red');
        if (transform) {
          peer.firstBloodClaimed = true;
          peer.firstTowerClaimed = true;
          peer.transformRift(transform.el);
          peer.soul.blue = transform.el;
          peer.soul.red = transform.el;
          peer.step();
          peer.winner = transform.side;
        }
        return peer;
      };
      const peers = [
        makeWarm(1),
        makeWarm(2),
        makeWarm(3, { el: 'ocean', side: 'blue' }),
        makeWarm(4, { el: 'infernal', side: 'red' }),
      ];
      worldMapAnchors.push(...peers);
    }
  }
  get projectiles() { return this.skills.missiles; }
  get wards() { return this.deployables.filter(d => d.type === 'ward'); }
  get summons() { return this.deployables.filter(d => d.type === 'summon'); }
  id(prefix: string) { return prefix + '-' + ++this.nextId; }
  register(u: Unit) {
    u.index = this.serial++; this.units.set(u.id, u); if (u.hp) this.space.update(u);
    this.hashA = Math.imul(this.hashA ^ (u.position.x + (u.position.y << 15) + u.index + u.hp), 16777619);
  }
  place(u: Unit, p: Vec2) {
    u.detourIndex = u.detour.length; u.leg = null;
    if (u.type === 'hero') u.pathRevision = -1;
    this.placeXY(u, coordinate(p.x), coordinate(p.y));
  }
  private placeXY(u: Unit, x: number, y: number) {
    const position = u.position, dx = x - position.x, dy = y - position.y;
    u.velocity.x = dx; u.velocity.y = dy;
    if (!dx && !dy && (u.bucket >= 0 || u.sightBin >= 0)) return;
    const oldCell = u.bucket;
    position.x = x; position.y = y;
    u.sightTick = -1;
    const bx = (x / 1000) | 0, by = (y / 1000) | 0;
    const bucket = (bx > 15 ? 15 : bx) + ((by > 15 ? 15 : by) << 4);
    if (u.bucket !== bucket && u.sightBin !== bucket) this.space.update(u);
    if (dx || dy) {
      u.pose = 'move'; u.heading = headingFromDelta(dx, dy);
      if (this.lolRules && u.type === 'hero') {
        if (u.hp) onS16Movement(this, u, dx, dy);
        if (oldCell >= 0 && (this.activeTurrets.length || this.turretCalls.size)) pruneHeroTurretLocks(this, u, oldCell, x - dx, y - dy);
      }
    }
  }
  advanceLeg(u: Unit, leg: NonNullable<Unit['leg']>, nav = this.nav.forSide(u.side)): boolean {
    leg.x += leg.dx; leg.y += leg.dy;
    if (!--leg.left) { this.placeXY(u, leg.target.x, leg.target.y); u.leg = null; return true; }
    const x = (leg.x + 512) >> 10, y = (leg.y + 512) >> 10;
    if (!leg.open && !nav.walkableXY(x, y)) { u.leg = null; return false; }
    this.placeXY(u, x, y); return true;
  }
  walkUnit(u: Unit, to: Vec2, speed: number, fixedWaypoint = false) {
    const nav = this.nav.forSide(u.side);
    // Minion waypoint speeds already include their Baron aura and slows.
    if (u.type !== 'minion' && (this.skills.zones.length || u.slow > this.tick)) speed *= 1 - this.skills.slowBps(u) / 10000;
    if (!speed) return;
    // Integrate a certified lane or patrol segment in 1/1024 units.
    const leg = u.leg;
    if (fixedWaypoint && leg && leg.target === to && leg.revision === nav.revision && leg.speed === speed && this.advanceLeg(u, leg, nav)) return;
    u.leg = null;
    const bypass = u.detourIndex < u.detour.length && u.detourRevision === nav.revision;
    const goal = bypass ? u.detour[u.detourIndex]! : to;
    const dx = goal.x - u.position.x, dy = goal.y - u.position.y, squared = dx * dx + dy * dy;
    if (!squared) { if (bypass) u.detourIndex++; return; }
    const near = squared <= speed * speed, length = near ? speed : Math.sqrt(squared), fraction = speed / length;
    if (fixedWaypoint && !bypass && !near) {
      const ticks = Math.ceil(length / speed) | 0;
      // With at most 1,024 steps the integrated error before the final snap is below half a unit.
      const open = ticks <= 1024 && nav.openRectangle(u.position.x, u.position.y, to.x, to.y);
      if (open || nav.clearXY(u.position.x, u.position.y, to.x, to.y)) {
        const stepX = Math.round(dx * 1024 / ticks) | 0, stepY = Math.round(dy * 1024 / ticks) | 0;
        const x = u.position.x * 1024 + stepX, y = u.position.y * 1024 + stepY;
        const nextX = (x + 512) >> 10, nextY = (y + 512) >> 10;
        if (open || nav.walkableXY(nextX, nextY)) {
          u.leg = { target: to, revision: nav.revision, speed, x, y, dx: stepX, dy: stepY, left: ticks - 1, open };
          this.placeXY(u, nextX, nextY); return;
        }
      }
    }
    const x = Math.round(u.position.x + dx * fraction) | 0, y = Math.round(u.position.y + dy * fraction) | 0;
    if (nav.walkableXY(x, y)) {
      this.placeXY(u, x, y); if (near && bypass) u.detourIndex++;
    } else if (this.tick >= u.retryPathAt || u.detourRevision !== nav.revision) {
      u.detour = nav.findPath(u.position, to); u.detourIndex = 0; u.detourRevision = nav.revision; u.retryPathAt = this.tick + 30;
    }
  }
  inFountain(h: Hero) {
    const p = h.position;
    if (this.lolRules) {
      const f = RIFT_MAP_SPEC.bases[h.side].fountain;
      return distance2(p, f.center) <= (f.radius / 4) ** 2;
    }
    if (h.side === 'blue') {
      if (p.x > BLUE_FOUNTAIN_MAX_X || p.y > BLUE_FOUNTAIN_MAX_Y) return false;
      const dx = p.x - BLUE_FOUNTAIN_CX, dy = p.y - BLUE_FOUNTAIN_CY;
      return dx * dx + dy * dy <= BLUE_FOUNTAIN_R2;
    }
    if (p.x < RED_FOUNTAIN_MIN_X || p.y < RED_FOUNTAIN_MIN_Y) return false;
    const dx = p.x - RED_FOUNTAIN_CX, dy = p.y - RED_FOUNTAIN_CY;
    return dx * dx + dy * dy <= RED_FOUNTAIN_R2;
  }
  private separateAllies(units: (Hero | Minion)[], spacing: 52 | 60) {
    activeSeparateTick = this.tick;
    const displaced = this.space.separate(units, spacing, Boolean(this.tick & 1), isSeparableHero);
    for (let i = 0, len = displaced.length; i < len; i++) {
      const u = displaced[i]!;
      if (!u.pushX && !u.pushY) continue;
      if (this.lolRules && u.type === 'minion' && isTeleportAnchoredMinion(this, u)) { u.pushX = u.pushY = 0; continue; }
      const x = u.position.x + u.pushX, y = u.position.y + u.pushY;
      u.pushX = u.pushY = 0;
      if (!this.nav.forSide(u.side).walkableXY(x, y)) continue;
      const pose = u.pose, vx = u.velocity.x, vy = u.velocity.y;
      this.placeXY(u, x, y); u.leg = null;
      u.velocity.x += vx; u.velocity.y += vy;
      if (pose === 'move' && (u.velocity.x || u.velocity.y)) u.heading = headingFromDelta(u.velocity.x, u.velocity.y);
      else {
        u.pose = pose === 'move' ? 'idle' : pose;
        if (u.target?.hp && (pose === 'attack' || u.type === 'minion')) face(u, u.target.position);
      }
    }
  }
  enemiesIn(h: Hero, center: Vec2, radius: number) {
    const units: Unit[] = [], side = h.side, tick = this.tick, skipStructures = this.lolRules;
    this.space.visit(center, radius + 100, (u, d) => {
      if (skipStructures && u.type === 'structure') return;
      const limit = radius + u.radius;
      if (u.side !== side && d <= limit * limit && !(u.type === 'hero' && (u.stasis > tick || (this.modern && u.hooks?.untargetableFrom?.(this, u, h))))) units.push(u);
    });
    if (units.length > 1) units.sort(tick & 1 ? byIndexDesc : byIndexAsc);
    return units;
  }
  moveIntent(h: Hero): Vec2 | undefined {
    const move = this.actions[h.index]?.move;
    if (move?.mode === 'step_dir') return move.dir;
    if (move?.mode === 'path_to') return { x: move.target.x - h.position.x, y: move.target.y - h.position.y };
  }
  deploy(h: Hero, kind: Deployable['kind'], pos: Vec2, hp: number, duration: number, variant?: Deployable['variant'], effectRadius?: number) {
    if (this.lolRules && (kind === 'stealth' || kind === 'control' || kind === 'beacon')) {
      hp = kind === 'control' ? 4 : kind === 'stealth' ? 3 : 1;
      const limit = kind === 'control' ? 1 : 3;
      let count = 0;
      let oldest: Deployable | null = null;
      for (const d of this.deployables) {
        if (d.hp > 0 && d.type === 'ward' && d.owner === h && d.kind === kind) {
          count++;
          if (!oldest || (d.born ?? 0) < (oldest.born ?? 0)) oldest = d;
        }
      }
      if (count >= limit && oldest) {
        settleWardVision(this, oldest);
        oldest.hp = 0;
        this.space.remove(oldest);
        this.units.delete(oldest.id);
      }
    }
    if (!this.lolRules && (kind === 'control' || kind === 'stealth' || kind === 'beacon')) h.visionScore++;
    const unit: Deployable = { ...body(this.id(kind), h.side, pos, hp, 36), type: kind === 'control' || kind === 'stealth' || kind === 'beacon' ? 'ward' : 'summon',
      owner: h, side: h.side, kind, born: this.tick, variant, effectRadius,
      companionKind: kind === 'stealth' || kind === 'control' || kind === 'beacon' || kind === 'herald' ? undefined : kind,
      expires: this.tick + duration,
      visionRadius: variant === 'brush' || variant === 'spell_shard' ? 0 : this.lolRules && kind === 'beacon' ? 500
        : this.lolRules && (kind === 'orb' || kind === 'shadow' || kind === 'lantern' || kind === 'trap') ? 350 : 900,
      revealsStealth: kind === 'control',
      range: 500, period: 24, damage: 35, damageType: 'physical', lane: 'mid', charged: false };
    if (variant === 'brush') this.nav.addBrush(unit.id, pos, effectRadius ?? 160);
    this.register(unit); this.deployables.push(unit); if (this.modern) this.recorder?.remember(unit); return unit;
  }
  later(delay: number, task: () => void) {
    if (!delay) { task(); return; }
    const t = this.tick + delay, tasks = this.scheduled.get(t);
    if (tasks) tasks.push(task); else { this.scheduled.set(t, [task]); this.scheduledCount++; }
  }
  emote(h: Hero, emote: Extract<ReplayEvent, { kind: 'emote' }>['emote']) {
    this.emit({ kind: 'emote', tick: this.tick, position: h.position, seatId: h.seatId, emote });
  }
  private mixText(value: string) {
    let b = this.hashB;
    for (let i = 0; i < value.length; i++) b = Math.imul(b ^ value.charCodeAt(i), 16777619);
    this.hashB = b;
  }
  emitVisual(e: ReplayEvent) {
    if (this.recorder) this.emit(e);
  }
  recordProc(proc: CombatProcKind, source: Hero, target: Unit, amount?: number, damageType?: CombatProcEvent['damageType'], origin = source.position, position = target.position) {
    if (this.recorder) this.emitVisual({ kind: 'combat_proc', proc, tick: this.tick, sourceSeat: source.seatId,
      targetId: target.id, origin: { ...origin }, position, ...(amount !== undefined && { amount }), ...(damageType && { damageType }) });
  }
  procDamage(proc: CombatProcKind, source: Hero, target: Unit, raw: number, type: DamageSpec['type'], origin?: Vec2, position?: Vec2, hit: Hit = 'proc') {
    if (!this.recorder) return this.damage(source, target, raw, type, hit);
    origin ??= source.position;
    position ??= target.position;
    const breakdown = { elderExecute: 0 };
    const dealt = this.damage(source, target, raw, type, hit, false, undefined, undefined, breakdown);
    if (dealt > breakdown.elderExecute) this.recordProc(proc, source, target, dealt - breakdown.elderExecute, type, origin, position);
    return dealt;
  }
  emit(e: ReplayEvent) {
    this.events.push({ ...e, position: { ...e.position } });
    // Include the discrete action payload. This distinguishes identical-cost casts, targets and contract responses.
    if (e.kind === 'cast') {
      this.mixText(e.seatId + e.slot + (e.targetId ?? ''));
      if (e.targetPos) this.hashB = Math.imul(this.hashB ^ (e.targetPos.x + (e.targetPos.y << 15)), 16777619);
    } else if (e.kind === 'hero_stats' || e.kind === 'channel_interrupted' || e.kind === 'hero_status' || e.kind === 'combat_proc') return;
    else if (e.kind === 'epic_objective' && e.outOfRangeReadySmite !== undefined) {
      // Recorder-only observations must leave the gameplay hash identical in headless matches.
      const gameplayEvent = { ...e };
      delete gameplayEvent.outOfRangeReadySmite;
      this.mixText(JSON.stringify(gameplayEvent));
    } else this.mixText(JSON.stringify(e));
  }
  untargetableFrom(target: Unit, source?: Unit | null): boolean {
    if (target.marks.force_of_will) return true;
    if (target.type !== 'hero') return false;
    if (this.lolRules && source !== target && target.stasis > this.tick) return true;
    return !!source && !!target.hooks?.untargetableFrom?.(this, target, source);
  }
  damage(src: Unit | null, dst: Unit, amount: number, type: DamageSpec['type'], hit: Hit = 'effect', allowJunglePet = false, cast?: CastToken, killCredit?: Hero, breakdown?: { elderExecute: number }): number {
    const result = dealDamage(this, src, dst, amount, type, hit, allowJunglePet, cast, killCredit, breakdown);
    this.hashA = Math.imul(this.hashA ^ (result + dst.index * 31 + (src?.index ?? 0)), 16777619); return result;
  }
  observation(seat: SeatId): PlayerObservation { return freezeData(this.fog.observation(this.heroes[seat])); }
  tickContext(seat: SeatId): TickContext { return this.fog.context(this.heroes[seat]); }
  private moveOrder(h: Hero, move: NonNullable<TickAction['move']>) {
    const nav = this.nav.forSide(h.side);
    if (move.mode === 'recall') {
      if (!h.recallAt && h.lastDamage < this.tick && !this.inFountain(h) && h.airborneUntil <= this.tick) {
        h.recallAt = this.tick + (h.lolRules && h.baronBuff > this.tick ? 80 : 160); if (this.modern) this.emote(h, 'recall');
      }
      h.path = []; h.destination = h.direction = null; return;
    }
    if (move.mode === 'stop') { h.path = []; h.destination = h.direction = null; return; }
    h.recallAt = 0;
    if (move.mode === 'step_dir') { h.direction = move.dir; h.destination = null; h.path = []; return; }
    const dest = move.target;
    if (move.kiteKeepDistance && distance2(h.position, dest) < move.kiteKeepDistance ** 2) {
      h.path = []; h.destination = null; h.direction = { x: h.position.x - dest.x, y: h.position.y - dest.y }; return;
    }
    h.direction = null;
    if (h.destination?.x !== dest.x || h.destination.y !== dest.y || h.pathRevision !== nav.revision) {
      if (h.destination && h.waypoint < h.path.length && h.pathRevision === nav.revision && distance2(dest, h.destination) < 175 ** 2) {
        const prev = h.waypoint < h.path.length - 1 ? h.path[h.path.length - 2]! : h.position;
        if (nav.clear(prev, dest)) { h.destination = { ...dest }; h.path = [...h.path.slice(0, -1), h.destination]; return; }
      }
      h.destination = { ...dest }; h.path = nav.findPath(h.position, dest); h.waypoint = 0; h.pathRevision = nav.revision;
    } else if (this.lolRules && h.waypoint >= h.path.length && distance2(h.position, dest) > 4 && !this.isCrowdedArrival(h, dest)) {
      h.path = nav.clear(h.position, dest) ? [{ ...dest }] : nav.findPath(h.position, dest);
      h.waypoint = 0;
    }
  }
  private isAllyStationary(ally: Hero): boolean {
    return !ally.direction && ally.waypoint >= ally.path.length && !ally.velocity.x && !ally.velocity.y;
  }
  private isCrowdedArrival(h: Hero, target: Vec2): boolean {
    if (!this.lolRules) return false;
    activeSeparateTick = this.tick;
    if (!isSeparableHero(h)) return false;
    const hx = h.position.x, hy = h.position.y;
    const tx = target.x - hx, ty = target.y - hy;
    const dist2 = tx * tx + ty * ty;
    if (!dist2 || dist2 > 96 * 96) return false;
    const team = this.teams[h.side];
    for (let i = 0; i < 5; i++) {
      const ally = team[i]!;
      if (ally === h || !ally.hp) continue;
      const ax = ally.position.x - hx, ay = ally.position.y - hy;
      if (ax * ax + ay * ay > 63 * 63 || tx * ax + ty * ay <= 0) continue;
      const adx = target.x - ally.position.x, ady = target.y - ally.position.y;
      const ad2 = adx * adx + ady * ady;
      if (ad2 <= 36 * 36) return true;
    }
    return false;
  }
  private followTaunt(h: Hero) {
    const source = h.tauntSource, t = this.tick;
    if (!source || h.taunted <= t || (h.tauntMode !== 'berserk' && (!source.hp || source.stasis > t)) || (!h.tauntMode && !this.fog.visible(h.side, source))) { clearTaunt(h, t); return; }
    if (h.tauntMode === 'berserk') { followBerserk(this, h, target => this.moveOrder(h, { mode: 'path_to', target })); return; }
    if (h.tauntMode) {
      const distance = Math.sqrt(distance2(source.position, h.position));
      if (h.tauntMode === 'charm' && distance <= source.radius + h.radius) {
        h.direction = h.destination = null; h.path = [];
      } else {
        const away = distance ? toward(source.position, h.position, distance + 400) : { x: h.position.x + 300, y: h.position.y };
        this.moveOrder(h, { mode: 'path_to', target: h.tauntMode === 'fear' ? away : source.position });
      }
      return;
    }
    face(h, source.position);
    if (distance2(h.position, source.position) <= (h.stats.attackRange + source.radius) ** 2) {
      h.direction = h.destination = null; h.path = [];
      if (!h.attackAt && h.nextAttack <= t) this.skills.cast(h, { slot: 'AA', targetUnitId: source.id });
    } else this.moveOrder(h, { mode: 'path_to', target: source.position });
  }
  private move(h: Hero) {
    const nav = this.nav.forSide(h.side);
    if (h.lolRules && h.suppressed > this.tick) return;
    if (h.airborneUntil > this.tick || h.forcedMove || h.castLockUntil > this.tick || h.rooted > this.tick || h.stunned > this.tick || h.stasis > this.tick || h.recallAt || h.attackAt) return;
    if (h.destination && h.pathRevision !== nav.revision) this.moveOrder(h, { mode: 'path_to', target: h.destination });
    let target = h.path[h.waypoint];
    if (h.lolRules && target && h.waypoint + 1 < h.path.length && distance2(h.position, target) <= 60 ** 2) {
      // Allied collision spacing can prevent two heroes from reaching the exact same bend.
      const next = h.path[h.waypoint + 1]!;
      if (this.teams[h.side].some(ally => ally !== h && ally.hp > 0 && distance2(ally.position, target!) < 60 ** 2) && nav.clear(h.position, next)) {
        h.waypoint++; target = next;
      }
    }
    if (h.lolRules && target && h.waypoint + 1 === h.path.length && this.isCrowdedArrival(h, target)) {
      h.waypoint = h.path.length; h.remainderX = h.remainderY = 0; return;
    }
    const dir = h.direction;
    if (!target && !dir) return;
    const dx = dir?.x ?? target!.x - h.position.x, dy = dir?.y ?? target!.y - h.position.y;
    const len = Math.sqrt(dx * dx + dy * dy);
    let speed = h.stats.moveSpeed * (1 + (h.items.moveSpeedBps ?? 0) / 10000) / 10;
    if (this.modern && h.hooks?.moveSpeed) speed += h.hooks.moveSpeed(this, h, dx, dy) / 20;
    if (this.riftElement === 'cloud') {
      for (const wind of ELEMENTAL_ZONES.cloud) {
        if (distance2(h.position, wind.center) <= wind.radius ** 2) { speed *= 1.2; break; }
      }
    }
    if (this.skills.zones.length || h.slow > this.tick || (h.lolRules && this.glacialZones.length)) speed *= 1 - this.skills.slowBps(h) / 10000;
    if (h.fast > this.tick || h.healHasteUntil > this.tick)
      speed *= 1 + Math.max(h.fast > this.tick ? h.fastBps : 0, h.healHasteUntil > this.tick ? 3000 : 0) / 10000;
    if (this.lolRules) {
      const field = this.nav.hextechField(h.position);
      if (field) speed *= 1 + field.moveSpeedBps / 10000;
      const cloud = LOL_S16_CONSTANTS.dragons.cloud;
      if (h.dragonBuffs.cloud && this.tick - Math.max(h.lastCombat, h.lastDamage) >= cloud.outOfCombatTicks)
        speed *= 1 + h.dragonBuffs.cloud * cloud.outOfCombatMoveSpeedBps / 10000;
      if (h.cloudSoulUntil > this.tick) speed *= 1 + cloud.burstMoveSpeedBps / 10000;
      if (h.homeguardBps > 0) speed *= 1 + h.homeguardBps / 10000;
      speed *= s16MoveSpeedFactor(h, this.tick);
    }
    if (h.stealth > this.tick) speed *= 1 + h.stealthBps / 10000;
    if (h.charge) {
      const slow = h.charge.p.selfSlowBps;
      speed *= 1 - (h.lolRules && h.dragonBuffs.cloud ? cloudAdjustedSlow(h, slow) : slow) / 10000;
    }
    if ((this.crabs[0]!.zoneUntil > this.tick || this.crabs[1]!.zoneUntil > this.tick) && scuttleZone(this, h.side, h.position)) speed *= 1.18;
    const foes = h.side === 'blue' ? this.teams.red : this.teams.blue;
    for (let i = 0; i < 5; i++) {
      const enemy = foes[i]!;
      if (!enemy.hp || enemy.hp * 10 > enemy.maxHp * 3) continue;
      const ex = enemy.position.x - h.position.x, ey = enemy.position.y - h.position.y;
      const range2 = ex * ex + ey * ey, dot = dx * ex + dy * ey;
      // cos(angle) > 0.5, using squared lengths for both walking modes.
      if (range2 <= 1100 ** 2 && dot > 0 && 4 * dot * dot > (dx * dx + dy * dy) * range2 && this.fog.seesHero(h.side, enemy)) {
        speed *= 1.08;
        break;
      }
    }
    if (target && len <= speed) { this.placeXY(h, target.x, target.y); h.waypoint++; h.remainderX = h.remainderY = 0; return; }
    if (!len) return;
    const px = h.position.x, py = h.position.y;
    const fx = (Math.round(dx / len * speed * 1024) | 0) + h.remainderX;
    const fy = (Math.round(dy / len * speed * 1024) | 0) + h.remainderY;
    const sx = (fx / 1024) | 0, sy = (fy / 1024) | 0;
    h.remainderX = fx - (sx << 10); h.remainderY = fy - (sy << 10);
    const nx0 = px + sx, ny0 = py + sy;
    const x = nx0 <= 0 ? 0 : nx0 >= 16000 ? 16000 : nx0;
    const y = ny0 <= 0 ? 0 : ny0 >= 16000 ? 16000 : ny0;
    if (this.lolRules && (x !== px || y !== py)) {
      activeSeparateTick = this.tick;
      if (isSeparableHero(h)) {
        const team = this.teams[h.side];
        if (target && h.waypoint + 1 === h.path.length) {
          for (let i = 0; i < 5; i++) {
            const ally = team[i]!;
            if (ally === h || !ally.hp) continue;
            const ax = ally.position.x, ay = ally.position.y;
            if (Math.abs(x - ax) >= 60 || Math.abs(y - ay) >= 60) continue;
            if (distance2(ally.position, target) > 36 * 36) continue;
            const nextD2 = (x - ax) * (x - ax) + (y - ay) * (y - ay);
            if (nextD2 >= 60 * 60) continue;
            const stopPos = toward(ally.position, h.position, 61);
            if (nav.walkableXY(stopPos.x, stopPos.y) && nav.clearXY(px, py, stopPos.x, stopPos.y)) {
              this.placeXY(h, stopPos.x, stopPos.y);
            }
            h.waypoint = h.path.length;
            h.remainderX = h.remainderY = 0;
            return;
          }
        }
        for (let i = 0; i < 5; i++) {
          const ally = team[i]!;
          if (ally === h || !ally.hp || !this.isAllyStationary(ally)) continue;
          const ax = ally.position.x, ay = ally.position.y;
          if (Math.abs(x - ax) >= 58 || Math.abs(y - ay) >= 58) continue;
          if (target && distance2(ally.position, target) <= 36 * 36) continue;
          const relX = ax - px, relY = ay - py;
          if (dx * relX + dy * relY <= 0) continue;
          const nextD2 = (x - ax) * (x - ax) + (y - ay) * (y - ay);
          const curD2 = relX * relX + relY * relY;
          if (nextD2 >= 58 * 58 || nextD2 >= curD2) continue;
          const ux = dx / len, uy = dy / len;
          const cross = dx * relY - dy * relX;
          const firstSign: 1 | -1 = cross > 0 ? -1 : cross < 0 ? 1 : (h.index < ally.index ? 1 : -1);
          const signs = [firstSign, (firstSign === 1 ? -1 : 1)] as const;
          for (const [c, s] of slideRotations) {
            for (const sign of signs) {
              const rx = coordinate(px + Math.round((ux * c - uy * s * sign) * speed / 1024));
              const ry = coordinate(py + Math.round((ux * s * sign + uy * c) * speed / 1024));
              const candD2 = (rx - ax) * (rx - ax) + (ry - ay) * (ry - ay);
              if (candD2 > nextD2 && candD2 >= Math.min(curD2, 56 * 56) && this.trySlide(h, px, py, rx, ry)) {
                h.remainderX = h.remainderY = 0;
                return;
              }
            }
          }
          break;
        }
      }
    }
    if (nav.walkableXY(x, y) && (target || nav.clearXY(px, py, x, y))) {
      this.placeXY(h, x, y); return;
    }
    if (!nav.walkableXY(px, py)) {
      const escape = nav.outsideWall(h.position);
      const curDist2 = distance2(h.position, escape);
      const stepDistX = x - escape.x, stepDistY = y - escape.y;
      if (stepDistX * stepDistX + stepDistY * stepDistY < curDist2) {
        this.placeXY(h, x, y); return;
      }
      const ex = escape.x - px, ey = escape.y - py, elen = Math.sqrt(ex * ex + ey * ey);
      if (elen <= speed) { this.placeXY(h, escape.x, escape.y); h.remainderX = h.remainderY = 0; return; }
      const esx = coordinate(px + ex / elen * speed), esy = coordinate(py + ey / elen * speed);
      const edx = esx - escape.x, edy = esy - escape.y;
      if (edx * edx + edy * edy < curDist2) {
        this.placeXY(h, esx, esy); return;
      }
    }
    if (h.destination) h.pathRevision = -1;
    h.remainderX = h.remainderY = 0;
    const cx = px >= 16000 ? 255 : (px / 62.5) | 0, cy = py >= 16000 ? 255 : (py / 62.5) | 0;
    const sxSign = Math.sign(dx), sySign = Math.sign(dy);
    const cornered = sxSign !== 0 && sySign !== 0 && !this.cellWalkable(nav, cx + sxSign, cy) && !this.cellWalkable(nav, cx, cy + sySign);
    const xFirst = Math.abs(dx) >= Math.abs(dy);
    if (!cornered && (this.trySlide(h, px, py, xFirst ? x : px, xFirst ? py : y) || this.trySlide(h, px, py, xFirst ? px : x, xFirst ? y : py))) return;
    const slideLen = speed * 0.75, ux = dx / len, uy = dy / len;
    const slideSe = cornered && xFirst && this.cellWalkable(nav, cx + sxSign, cy - sySign);
    const slideNw = cornered && !xFirst && this.cellWalkable(nav, cx - sxSign, cy + sySign);
    for (const [c, s] of slideRotations) {
      for (const sign of slideSigns) {
        const rx = coordinate(px + Math.round((ux * c - uy * s * sign) * slideLen / 1024));
        const ry = coordinate(py + Math.round((ux * s * sign + uy * c) * slideLen / 1024));
        if (slideSe && (ry - py) * sySign > 0) continue;
        if (slideNw && (rx - px) * sxSign > 0) continue;
        if (this.trySlide(h, px, py, rx, ry)) return;
      }
    }
    const toothStep = Math.max(1, Math.round(slideLen));
    if (slideSe && this.trySlide(h, px, py, px, coordinate(py - sySign * toothStep))) return;
    if (slideNw && this.trySlide(h, px, py, coordinate(px - sxSign * toothStep), py)) return;
  }
  private cellWalkable(nav: RiftNavigation, cx: number, cy: number): boolean {
    return cx >= 0 && cy >= 0 && cx < 256 && cy < 256 && nav.walkableXY((cx + 0.5) * 62.5, (cy + 0.5) * 62.5);
  }
  private trySlide(h: Hero, px: number, py: number, nx: number, ny: number): boolean {
    const nav = this.nav.forSide(h.side);
    if ((nx === px && ny === py) || !nav.walkableXY(nx, ny) || !nav.clearXY(px, py, nx, ny)) return false;
    this.placeXY(h, nx, ny); return true;
  }
  private updateHash() {
    const j = (this.tick % 81) * 3, heroes = this.heroList, minions = this.minions;
    let a = Math.imul(this.hashA ^ this.tick, 16777619), b = this.hashB;
    for (let i = 0; i < 10; i++) {
      const h = heroes[i]!;
      h.trajectory[j] = h.position.x; h.trajectory[j + 1] = h.position.y; h.trajectory[j + 2] = h.hp;
      if (this.tick === 12000) h.bill.csAt10Min = h.cs;
      a = Math.imul(a ^ (h.position.x + (h.position.y << 15)), 16777619);
      b = Math.imul(b ^ (h.hp + (h.mana << 12) + h.gold + h.experience + h.shield), 0x85ebca6b);
      const s = h.skills;
      b = Math.imul(b ^ (s.Q.cooldownTicks + (s.W.cooldownTicks << 12)), 16777619);
      b = Math.imul(b ^ (s.E.cooldownTicks + (s.R.cooldownTicks << 12) + h.wardCharges), 16777619);
    }
    let alive = 0;
    for (let i = 0, len = minions.length; i < len; i++) {
      const m = minions[i]!;
      if (m.hp) {
        a = Math.imul(a ^ (m.position.x + (m.position.y << 15) + m.hp), 16777619);
        if (alive !== i) minions[alive] = m;
        alive++;
      } else { this.space.remove(m); this.units.delete(m.id); }
    }
    minions.length = alive;
    if (this.lolRules) {
      const mix = (n: number) => { b = Math.imul(b ^ n, 16777619); };
      this.fog.mixHashIfDirty(mix);
    }
    if (this.modern || this.bus.v2Touched) {
      const [busA, busB] = this.bus.hashPair();
      a = Math.imul(a ^ busA, 16777619);
      b = Math.imul(b ^ busB, 16777619);
    }
    this.hashA = a; this.hashB = b;
  }
  get finalStateHash() {
    let b = this.hashB;
    if (this.modern) {
      const mix = (n: number) => { b = Math.imul(b ^ n, 16777619); };
      const label = (s: string) => { mix(s.length); for (let i = 0; i < s.length; i++) mix(s.charCodeAt(i)); };
      if (this.lolRules) {
        label(this.riftElement ?? ''); label(this.soul.blue ?? ''); label(this.soul.red ?? '');
        mix(this.dragons.blue); mix(this.dragons.red);
        for (const element of this.remainingElements) label(element);
      }
      for (const h of this.heroList) {
        if (this.lolRules) {
          const i = h.index;
          mix(h.mountainSoulShield); mix(h.mountainSoulReady); mix(h.infernalSoulReady); mix(h.hextechSoulReady); mix(h.oceanSoulReady); mix(h.oceanSoulStart); mix(h.oceanSoulHp); mix(h.oceanSoulMana); mix(h.cloudSoulUntil); mix(h.cloudSoulReady);
          for (const element of ['infernal','mountain','ocean','cloud','hextech','chemtech'] as const) mix(h.dragonBuffs[element]);
          mix(h.baronBuff); mix(h.elderBuff);
          mix(h.attackRemainder); mix(h.hpRegenRemainder); mix(h.mpRegenRemainder);
          mix(this.spellManaSpent[i]!); mix(h.graniteShield); mix(this.overhealShield[i]!); mix(this.overhealUntil[i]!);
          mix(h.shieldUntil); mix(h.deferred); mix(h.junglePetReady);
          for (const layer of h.temporaryShields) { label(layer.source); label(layer.effect); mix(layer.amount); mix(layer.expires); }
          mix(h.corrosionHalfPoints); mix(h.corrosionUntil);
          mix(h.lastChampionDamage); label(h.homeguardMode); mix(h.homeguardStart); mix(h.homeguardReady); mix(h.leftSpawn ? 1 : 0); mix(h.homeguardBps);
          if (this.modern) {
            if (h.deathCastUntil) { label('deathCastUntil'); mix(h.deathCastUntil); }
            if (h.invulnerableUntil) { label('invulnerableUntil'); mix(h.invulnerableUntil); }
            if (h.carriedBy) { label('carriedBy'); mix(h.carriedBy.index); }
            if (h.tauntMode) label(h.tauntMode);
            if (h.nearsightUntil) { label('nearsight'); mix(h.nearsightUntil); mix(h.nearsightRadius ?? 0); }
            if (h.dodgeAttackUntil) { label('dodge'); mix(h.dodgeAttackUntil); }
          }
          label(h.trinket); mix(h.sweeperUntil);
          if (h.visionScoreCenti || h.wardsCleared) { label('visionScore'); mix(h.visionScoreCenti); mix(h.wardsCleared); }
          mix(h.supportQuestGold); mix(h.supportQuestCharges); mix(h.supportQuestReady); mix(h.supportWardCharges);
          const r = h.rune!;
          label(h.keystone!); label(h.junglePet ?? ''); label(h.elixir ?? '');
          for (const n of [h.deathStreak, h.skillPoints, Number(h.manualLeveling), Number(h.hasCastSkill), h.ghostUntil, h.ghostBps,
            h.elixirUntil, h.ironTrailUntil, h.sorceryReadyAt, h.sorceryManaRemainder, h.potionUntil, h.potionHealRemainder,
            h.potionDuration, h.potionTotal, h.refillableCharges, h.scorchclawReadyAt, h.gustwalkerUntil, Number(h.inBrush), h.mossShield,
            h.taunted, h.tauntSource?.index ?? -1, h.suppressed, h.blinded, h.polymorphed, h.bonusPermHp,
            r.stacks, r.stacksUntil, r.readyAt, r.activeUntil, r.target, r.firstHit, r.secondHit, r.distanceRemainder,
            r.graspSince, r.graspLastCombat, r.goldRemainder, r.swapReadyAt,
            r.pendingConqueror ?? -1, r.graspEmpowerUntil, r.resetStacks, r.conquerorEffectAt, r.swapCount]) mix(n);
          for (const slot of h.summoners) { label(slot.spell); mix(slot.cooldownTicks); }
          for (const slot of [0, 1] as const) {
            const original = r.originals?.[slot];
            if (original) { mix(slot); label(original.spell); mix(original.readyAt); }
          }
          if (r.swapHistory) for (const spell of [...r.swapHistory].sort()) label(spell);
          if (r.swapOrder) for (const spell of r.swapOrder) label(spell);
          if (r.hitsByTarget) for (const [target, ticks] of [...r.hitsByTarget].sort(([a],[b]) => a-b)) {
            mix(target); for (const tick of ticks) mix(tick);
          }
          if (r.stormLog) for (let si = 0; si < r.stormLog.length; si++) {
            const sl = r.stormLog[si]!; mix(si); mix(sl.length); for (const v of sl) mix(v);
          }
          if (r.guardUntil) for (let gi = 0; gi < r.guardUntil.length; gi++) { mix(gi); mix(r.guardUntil[gi]!); }
          if (h.runeFx) hashRuneFx(h.runeFx, mix, label);
          if (h.runeBurns) for (const burn of h.runeBurns) { mix(burn.source.index); mix(burn.start); mix(burn.until); mix(burn.next); }
          if (h.voidgrubTurretReady) for (const [id, ready] of [...h.voidgrubTurretReady].sort(([a],[b]) => a-b)) {
            mix(id); mix(ready);
          }
          if (h.groveReadyAt) for (const [id, ready] of [...h.groveReadyAt].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)) {
            label(id); mix(ready);
          }
          mixHeroItemState(h, mix);
          for (let group = 0; group < ITEM_ACTIVE_GROUP_COUNT; group++) mix(this.itemActiveUntil[i * ITEM_ACTIVE_GROUP_COUNT + group]!);
        }
        for (const slot of SKILL_SLOTS) {
          const s = h.skills[slot];
          mix(s.charges ?? -1); mix(s.rechargeTicks ?? 0); mix(s.stage ?? 0); mix(s.recastUntil ?? 0); mix(s.activeUntil ?? 0);
        }
        label(h.form?.p.formId ?? ''); mix(h.counter); mix(h.reloadUntil); mix(h.empower?.left ?? 0);
        for (const key of Object.keys(h.stacks).sort()) { label(key); mix(h.stacks[key]!); }
      }
      if (this.lolRules) {
        mix(this.voidgrubs.blue); mix(this.voidgrubs.red); mix(this.nextMonsterSpawn);
        for (const m of this.monsters) {
          label(m.id); mix(m.hp); mix(m.maxHp); mix(m.level); mix(m.armor); mix(m.magicResist); mix(m.attackDamage);
          mix(m.position.x); mix(m.position.y); mix(m.leashRadius); mix(m.target?.index ?? -1); mix(m.nextAttack);
          mix(Number.isFinite(m.respawnAt) ? m.respawnAt : -1); mix(m.damageBy.blue); mix(m.damageBy.red);
          mix(m.disengagedAt); mix(m.attacksInCycle); mix(m.nextCorrosion); mix(m.gazeTarget?.index ?? -1); mix(m.gazeUntil); mix(m.eyeOpenAt); mix(Number(!!m.everSpawned));
        }
        this.fog.mixHash(mix, label);
        for (const m of this.activeMonsters) mix(m.index);
        for (const s of this.structures) if (s.destroyedOnce) { mix(s.index); mix(1); }
        mix(Number(this.objectiveBounties.blueActive)); mix(Number(this.objectiveBounties.redActive));
        for (const z of this.glacialZones) {
          mix(z.owner.index); mix(z.center.x); mix(z.center.y); mix(z.until); mix(z.slowBps);
          for (const end of z.ends) { mix(end.x); mix(end.y); }
        }
        mix(this.nextTurretScan);
        mix(this.pendingBolts.length);
        for (const bolt of this.pendingBolts) {
          mix(bolt.impactTick); mix(bolt.target.index); mix(Math.round(bolt.damage));
          if (bolt.splash) mix(1);
        }
        for (const [pair, calls] of [...this.turretCalls].sort(([a], [b]) => a - b)) {
          for (const [tower, until] of [...calls].sort(([a], [b]) => a.index - b.index)) {
            if (until > this.tick) { mix(pair); mix(tower.index); mix(until); }
          }
        }
      }
      for (const u of this.units.values()) {
        mix(u.index); mix(u.airborneUntil); mix(u.forcedMove?.start ?? -1);
        if (this.modern) {
          if (u.type === 'summon' && u.resists) { label('resists'); mix(u.resists.armor); mix(u.resists.magicResist); }
          if (u.type === 'summon' && u.rageUntil) { label('rage'); mix(u.rageUntil); }
          if (u.type === 'summon' && u.petShield && u.petShield.expires > this.tick) {
            label('petShield'); mix(u.petShield.amount); mix(u.petShield.expires);
          }
          if (u.approachOnAttack) { label(u.approachOnAttack.side); mix(u.approachOnAttack.until); mix(u.approachOnAttack.range); }
        }
        if (this.lolRules && u.forcedMove) { mix(Number(u.forcedMove.hostile)); mix(Number(!!u.forcedMove.unitTargeted)); }
        for (const key of Object.keys(u.marks).sort()) {
          const mark = u.marks[key]!;
          label(key); label(mark.sourceSeat); mix(mark.stacks); mix(mark.expiresTick); mix(mark.payload ?? 0);
        }
        if (this.lolRules && u.type === 'structure') {
          mix(this.structureLastDamage[u.index]!);
          if (u.kind === 'turret') {
            mix(u.target?.index ?? -1); mix(u.nextAttack);
            mix(u.heroShots); mix(this.turretHeatUntil[u.index]!);
            mix(u.respawnAt); mix(u.platesRemaining); mix(u.overgrowthReadyAt ?? -1); mix(Number(!!u.overgrowthActive));
            if (u.tier !== 'nexus') for (let k = 0; k < 5; k++) mix(this.structureBulwarkExpiries[u.index * 5 + k]!);
          }
        }
        if (this.lolRules && u.type === 'ward') {
          label(u.kind); mix(u.owner.index); mix(u.hp); mix(u.position.x); mix(u.position.y);
          mix(u.born ?? -1); mix(Number.isFinite(u.expires) ? u.expires : -1);
          mix(u.visionAccrued ?? 0); mix(u.visionRemainder ?? 0);
          mix(u.visionLastSeen ?? -1); mix(u.visionSettledAt ?? -1);
          if (u.trackedBy) for (const s of u.trackedBy) label(s);
          if (u.revealedUntil) { label(u.revealedSide ?? ''); mix(u.revealedUntil); }
        }
        if (u.type === 'summon' && u.companionKind) {
          label(u.companionKind); mix(u.owner.index); mix(u.position.x); mix(u.position.y); mix(u.hp);
          if (u.variant) { label(u.variant); mix(u.expires); mix(u.effectRadius ?? 0); }
        }
      }
    }
    return (this.hashA >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
  }
  step(seats: SeatControllerMap = this.seats): boolean {
    if (this.winner || this.tick >= this.maxTicks) return false;
    const synchronous = (seats as { contextLifetime?: string }).contextLifetime === 'callback';
    const order = (this.tick + 1) & 1 ? redFirst : blueFirst;
    const heroes = this.heroList, actions = this.actions, borrowed = this.borrowedList;
    for (let k = 0; k < 10; k++) {
      const i = order[k]!, h = heroes[i]!, cpu = h.bill.cpu;
      cpu.steps++; actions[i] = idleAction;
      try {
        const reply = seats.onTick(h.seatId, synchronous ? borrowed[i]! : this.tickContext(h.seatId)), ms = reply.elapsedMs;
        if (reply.fuelUsed !== h.fuelUsed) h.fuelUsed = reply.fuelUsed;
        if (!ms && !reply.timedOut && !reply.error && !reply.faultKind) { actions[i] = reply.action; continue; }
        h.cpuTotal += ms; cpu.peakMs = Math.max(cpu.peakMs, ms);
        const exceeded = reply.timedOut;
        if (exceeded || reply.error || reply.faultKind) {
          const kind = exceeded ? 'timeout' : reply.faultKind ?? 'runtime';
          if (kind === 'timeout') cpu.timeoutCount++;
          const stack = h.bill.faults.length < 16 ? (reply.error ?? kind) : '';
          h.bill.faults.push({ tick: this.tick, kind, elapsedMs: ms, stack });
        } else actions[i] = reply.action;
      } catch (e) {
        const stack = h.bill.faults.length < 16 ? (e instanceof Error ? e.stack ?? e.message : String(e)) : '';
        h.bill.faults.push({ tick: this.tick, kind: 'runtime', elapsedMs: 0, stack });
      }
    }
    this.bus.closeFrame(this.tick); this.fog.beginResolution();
    // Targeted orders and attacks reaching release use the frame in which the seats saw the target.
    for (let k = 0; k < 10; k++) {
      const i = order[k]!, h = heroes[i]!, action = actions[i]!;
      if (h.attackAt === this.tick + 1 && h.attackTarget) this.fog.visible(h.side, h.attackTarget);
      if (action !== idleAction) {
        if (action.cast?.targetUnitId) {
          const target = this.units.get(action.cast.targetUnitId);
          if (target) this.fog.visible(h.side, target);
        }
        if (action.instantCast?.targetUnitId) {
          const target = this.units.get(action.instantCast.targetUnitId);
          if (target) this.fog.visible(h.side, target);
        }
      }
    }
    this.tick++;
    for (let k = 0; k < 10; k++) {
      const h = heroes[order[k]!]!;
      if (this.lolRules && h.baronBuff === this.tick) refresh(h, this.tick);
      h.velocity.x = h.velocity.y = 0; h.pose = 'idle'; updateHero(this, h);
    }
    for (let k = 0; k < 10; k++) {
      const i = order[k]!, h = heroes[i]!, a = actions[i]!;
      advanceHeroEffects(this, h);
      if (a !== idleAction) this.applyAction(h, a);
      if (h.lolRules && h.hp && h.tauntSource) this.followTaunt(h);
      if (!h.hp || h.teleportAt || ((h.attackAt || h.charge || h.dash) && this.skills.advanceHero(h))) continue;
      if (h.direction || h.destination) {
        this.move(h);
        if (this.modern && h.hooks?.moved && (h.velocity.x || h.velocity.y))
          h.hooks.moved(h, Math.round(Math.hypot(h.velocity.x, h.velocity.y)));
      }
    }
    if (this.scheduledCount) {
      const tasks = this.scheduled.get(this.tick);
      if (tasks) { this.scheduled.delete(this.tick); this.scheduledCount--; for (let i = 0; i < tasks.length; i++) tasks[i]!(); }
    }
    this.skills.advance();
    if (this.displaced.size) advanceDisplacements(this);
    updateBattlefield(this);
    this.separateAllies(this.heroList, 60);
    if (this.minions.length > 1) this.separateAllies(this.minions, 52);
    if (this.deployables.length) this.compact(this.deployables);
    for (let i = 0; i < 10; i++) {
      const h = heroes[i]!;
      if (h.teleportAt) advanceTeleport(this, h);
    }

    if (this.lolRules && this.tick >= 12000) this.updateObjectiveBounties();
    if (this.tick === this.maxTicks && !this.winner) this.winner = this.tieBreak();
    if (this.lolRules && (this.bus.slots.blue.length || this.bus.slots.red.length)) this.bus.endResolution(this.tick);
    if (this.bus.hasBoardMessages()) this.bus.pruneBoard(this.tick);
    this.updateHash(); this.fog.refresh(); this.recorder?.capture(); return true;
  }
  private applyAction(h: Hero, a: TickAction) {
    if (a.commsOp) this.bus.deliver(h, a.commsOp);
    if (a.intentTag !== undefined && a.intentTag !== h.intent && this.tick - h.intentTick >= 20) {
      if (this.modern && (a.intentTag === 'mastery' || a.intentTag === 'taunt')) this.emote(h, a.intentTag);
      h.intentTick = this.tick;
      h.intent = a.intentTag; this.emit({ kind: 'intent', tick: this.tick, position: h.position, seatId: h.seatId, intentTag: a.intentTag });
    }
    if (h.lolRules && a.levelUpSkill) levelUpSkill(h, a.levelUpSkill, this.tick);
    if (!h.hp) {
      if ((h.deathCastUntil ?? 0) > this.tick) {
        if (a.cast) this.skills.cast(h, a.cast);
        if (a.instantCast) this.skills.cast(h, a.instantCast);
      }
      return;
    }
    if (h.lolRules && a.spellbookSwap) spellbookSwap(this, h, a.spellbookSwap);
    if (a.shopOp) {
      if (this.inFountain(h)) {
        if (a.shopOp.op === 'buy') {
          const res = buyWithReason(h, a.shopOp.itemId, this.tick, this.lolRules, this.itemActiveUntil);
          if (res.ok) this.mixText(h.id + a.shopOp.itemId);
          else if (this.lolRules) this.recordShopReject(h, a.shopOp.itemId, res.reason);
        } else if (a.shopOp.op === 'swap_trinket') {
          if (this.lolRules && swapTrinket(h, a.shopOp.trinket, this.tick)) {
            this.mixText(h.id + 'trinket' + a.shopOp.trinket);
          }
        } else {
          const slot = h.inventory[a.shopOp.slotIndex]; if (slot) this.mixText(h.id + 'sell' + slot.itemId);
          sell(h, a.shopOp.slotIndex, this.tick);
        }
      } else if (this.lolRules && a.shopOp.op === 'buy') {
        this.recordShopReject(h, a.shopOp.itemId, 'out_of_shop_range');
      }
    }
    if (h.teleportAt) {
      if (h.lolRules) {
        if (a.cast) this.skills.cast(h, a.cast);
        if (a.instantCast) this.skills.cast(h, a.instantCast);
      }
      return;
    }
    if (a.move && !(h.lolRules && (h.taunted > this.tick || h.suppressed > this.tick || h.hooks?.forcedTarget?.(this, h) !== undefined))) this.moveOrder(h, a.move);
    if (a.cast) this.skills.cast(h, a.cast);
    if (a.instantCast) this.skills.cast(h, a.instantCast);
  }
  private recordShopReject(h: Hero, itemId: ItemId, reason: ShopRejectReason) {
    const list = (h.bill.rejectedShopOps ??= []);
    if (list.length >= 16) return;
    const prev = list.at(-1);
    if (prev && prev.itemId === itemId && prev.reason === reason && this.tick - prev.tick < 20) return;
    list.push({ tick: this.tick, itemId, reason });
  }
  private compact<T extends Unit>(list: T[]) {
    let n = 0;
    for (const u of list) { if (u.hp) list[n++] = u; else { this.space.remove(u); this.units.delete(u.id); } } list.length = n;
  }
  private tieBreak(): Side {
    const diff = (key: 'earned' | 'kills') => this.teams.blue.reduce((s, h) => s + h[key], 0) - this.teams.red.reduce((s, h) => s + h[key], 0);
    const lead = this.destroyed.blue - this.destroyed.red || diff('earned') || diff('kills');
    return lead ? (lead > 0 ? 'blue' : 'red') : this.tie;
  }
  output(): MatchSimulationOutput {
    const winner = this.winner ?? this.tieBreak();
    const seats = bySeat(id => {
      const h = this.heroes[id], cpu = h.bill.cpu;
      cpu.averageMs = cpu.steps ? Math.min(cpu.peakMs, h.cpuTotal / cpu.steps) : 0;
      return {...h.bill, earned:h.earned, damageDealt:h.damageDealt, jungleCs:h.jungleCs, visionScore:h.visionScore};
    });
    const out: MatchSimulationOutput = { matchId: this.request.matchId, durationTicks: this.tick, winner, finalStateHash: this.finalStateHash,
      telemetry: MatchScrimTelemetrySchema.parse({ scope: 'match', campaignId: this.request.campaignId ?? this.request.matchId, generation: this.request.generation ?? 0,
        matchId: this.request.matchId, durationTicks: this.tick, winner, seats }), ...(this.recorder && { replay: this.recorder.build(winner) }) };
    if (!this.lolRules && !unitShapeAnchors.length && this.tick >= 12000 && !this.recorder) {
      for (const h of this.heroList) {
        if (h.dash?.landing) h.dash.landing = noopClosure;
        if (h.nextHitToken?.onImpact) h.nextHitToken.onImpact = noopClosure;
        if (h.steroid?.token.onImpact) h.steroid.token.onImpact = noopClosure;
        if (h.empower?.token.onImpact) h.empower.token.onImpact = noopClosure;
      }
      for (const d of this.deployables) if (d.arrival) d.arrival = noopClosure;
      unitShapeAnchors.push(
        ...this.heroList,
        ...this.minions.slice(0, 8),
        ...this.structures.slice(0, 4),
        ...this.monsters.slice(0, 4),
        ...this.deployables.slice(0, 4),
      );
    }
    return out;
  }
}

