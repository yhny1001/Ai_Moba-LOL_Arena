import { settleWardVision } from './vision-score.js';
import { averageHeroLevel, pitMonsterRetired, pitStats, updatePitCombat } from './s16-epics.js';
import { advanceCompanion } from './companions.js';
import { LANES, LOL_S16_CONSTANTS, RIFT_MAP_SPEC, lolMinionGoldAtSpawn, lolSharedXpFactorBps, lolStatAtLevel, mirrorLane, pointInPolygon, projectPointToPolyline, roleOf } from '@arena/protocol';
import type { Lane, Side, Vec2 } from '@arena/protocol';
import { body, experience, face, grantGold, opposite, refresh } from './entities.js';
import type { Deployable, Hero, Minion, Monster, Structure, Unit } from './entities.js';
import { canMinionTargetHero, handOfBaronSplash, handOfBaronTakenBps, lolBaronEmpowered, lolScanMinion, minionBoltFlightTicks, updateMinionsLol } from './minion-aggro.js';
import { distance2, toward } from './navigation.js';
import { mitigated, s16CombatOps, splitGold } from './combat.js';
import { onPetClear } from './s16-mechanics.js';
import { onRuneUnitDeath } from './rune-effects.js';
import { s16OnNonHeroKill, s16ShareSupportMinionGold } from './s16-items.js';
import type { RiftWorld } from './world.js';

const durability = { outer: [12000, 100], inner: [10500, 85], inhibitor: [9800, 85], gate: [7500, 85],
  crystal: [5500, 65], nexus: [8600, 65] } as const;
const { turrets, monsters, minions, minionCaps } = LOL_S16_CONSTANTS;
const lolDurability = { outer: turrets.outer, inner: turrets.inner, inhibitor: turrets.inhibitor,
  gate: turrets.nexusTurret, crystal: turrets.inhibitorCrystal, nexus: turrets.nexus };
export function makeStructures(lolRules = false): Structure[] {
  const towers: Structure[] = RIFT_MAP_SPEC.structures.map(s => {
    const tier = s.kind === 'nexus' ? 'nexus' : s.kind === 'inhibitor' ? 'crystal' : s.tier === 'nexus' ? 'gate' : s.tier;
    const spec = lolDurability[tier];
    const hp = lolRules ? spec.hp : durability[tier][0], resistance = lolRules ? spec.resist : durability[tier][1];
    const magicResistance = lolRules && 'magicResist' in spec ? spec.magicResist : resistance;
    return { ...body(s.id, s.side, s.position, hp, 100), type: 'structure', side: s.side, kind: s.kind, lane: s.lane,
      resistance, magicResistance, heroShots: 0, nearbyAttackers: 0, bulwarkUntil: 0,
      tier: s.kind === 'turret' ? s.tier : undefined, overgrowthReadyAt: lolRules && s.kind === 'turret' && tier !== 'gate' ? (tier === 'outer' ? 2000 : undefined) : undefined,
      platesRemaining: (lolRules ? s.kind === 'turret' && tier !== 'gate' : tier === 'outer') ? 5 : 0, respawnAt: 0, prerequisites: [] };
  });
  for (const s of towers) {
    const own = towers.filter(t => t.side === s.side);
    if (s.kind === 'nexus') s.prerequisites = own.filter(t => t.tier === 'nexus');
    else if (s.tier === 'nexus') s.prerequisites = own.filter(t => t.kind === 'inhibitor');
    else {
      const tier = s.kind === 'inhibitor' ? 'inhibitor' : s.tier === 'inhibitor' ? 'inner' : s.tier === 'inner' ? 'outer' : null;
      if (tier) s.prerequisites = own.filter(t => t.lane === s.lane && t.tier === tier);
    }
  }
  return towers;
}
export function vulnerable(s: Structure): boolean {
  const pre = s.prerequisites;
  if (s.tier === 'nexus') {
    for (let i = 0; i < pre.length; i++) if (!pre[i]!.hp) return true;
    return false;
  }
  for (let i = 0; i < pre.length; i++) if (pre[i]!.hp) return false;
  if (s.kind === 'nexus') {
    const crystals = pre[0]!.prerequisites;
    for (let i = 0; i < crystals.length; i++) if (!crystals[i]!.hp) return true;
    return false;
  }
  return true;
}
const campHealth = { red_buff: monsters.redBuff, blue_buff: monsters.blueBuff, gromp: monsters.gromp, wolves: monsters.wolves,
  raptors: monsters.raptors, krugs: monsters.krugs, scuttle: monsters.scuttle };
type RegularCamp = keyof typeof campHealth;
function regularCampHealth(kind: RegularCamp, level: number) {
  return Math.round(campHealth[kind] * (1 + Math.max(0, level - 1) * 0.08));
}
function spawnStats(m: Monster, average: number, tick: number) {
  if (m.kind === 'baron' || m.kind === 'herald' || m.kind === 'voidgrubs') {
    pitStats(m, average, tick);
  } else if (m.kind === 'elemental_dragon' || m.kind === 'elder_dragon') {
    const elder = m.kind === 'elder_dragon';
    m.level = Math.min(18, Math.max(elder ? 13 : 6, Math.floor(average)));
    m.armor = lolStatAtLevel(monsters.epicArmor, monsters.epicArmorGrowthCenti, m.level);
    m.magicResist = lolStatAtLevel(monsters.epicMagicResist, monsters.epicMagicResistGrowthCenti, m.level);
    const hp = elder ? lolStatAtLevel(monsters.elderBase, monsters.elderGrowthCenti, m.level) : lolStatAtLevel(monsters.dragonBase, monsters.dragonGrowthCenti, m.level);
    m.maxHp = !elder && m.element === 'mountain' ? Math.round(hp * 1.15) : hp;
    m.attackDamage = elder ? monsters.elderAd : monsters.dragonAd;
  } else {
    m.maxHp = regularCampHealth(m.kind, average);
    m.attackDamage = m.kind === 'scuttle' ? 0 : Math.round(19 * m.maxHp / campHealth[m.kind]);
  }
}
export function makeMonsters(lolRules = false): Monster[] {
  function camp(id: string, kind: Monster['kind'], home: Vec2, homeSide: Side | null, hp: number, at: number, patrol: readonly Vec2[] = [], zone: readonly Vec2[] = []): Monster {
    const m: Monster = { ...body(id, null, home, hp, 68), type: 'monster', side: null, kind, homeSide, home, hp: at ? 0 : hp, leashRadius:
        lolRules && kind === 'baron' ? monsters.baron.range :
        lolRules && kind === 'herald' ? monsters.herald.leashRadius :
        lolRules && kind === 'voidgrubs' ? monsters.voidgrubs.leashRadius : 650,
      level: 1, armor: 10, magicResist: 15, attackDamage: homeSide ? 32 : 50,
      disengagedAt: -1, attacksInCycle: 0, nextCorrosion: 0, gazeTarget: null, gazeUntil: 0, eyeOpenAt: 0,
      respawnAt: at, patrol, waypoint: 0, damageBy: { blue: 0, red: 0 }, zoneSide: null, zoneUntil: 0, zone };
    if (lolRules) spawnStats(m, 0, 0);
    return m;
  }
  const m = RIFT_MAP_SPEC;
  return [...m.camps.map(c => camp(c.id, c.kind, c.position, c.side, c.kind.endsWith('buff') ? 850 : 570, 600)),
    ...m.scuttles.map(s => camp(s.id, 'scuttle', s.waypoints[0]!, null, 520, 2400, s.waypoints, s.polygon)),
    camp('elemental-dragon', 'elemental_dragon', m.pits.dragon.center, null, 2700, 6000),
    camp('elder-dragon', 'elder_dragon', m.pits.dragon.center, null, 5700, Infinity),
    ...(lolRules ? m.pits.baron.voidgrubs.map(g => camp(g.id, 'voidgrubs', g.position, null, 0, monsters.voidgrubs.spawnTick)) : []),
    camp('herald', 'herald', m.pits.baron.center, null, 3100, lolRules ? monsters.herald.spawnTick : 9600),
    camp('baron', 'baron', m.pits.baron.center, null, 6200, monsters.baron.spawnTick)];
}
// Health, attack damage, range, attack period, health per late minute and siege growth per minute.
const waves = { melee: [260, 22, 55, 26, 53, 0.055], ranged: [165, 19, 440, 30, 44, 0.05],
  siege: [550, 54, 490, 32, 88, 0.14], super: [1450, 110, 90, 24, 130, 0.12] } as const;
function lateral(w: RiftWorld, road: readonly Vec2[], base: Vec2, from: Vec2, to: Vec2, offset: number): Vec2 {
  const dx = to.x - from.x, dy = to.y - from.y, scale = offset / Math.sqrt(dx * dx + dy * dy);
  const aim = { x: base.x - dy * scale, y: base.y + dx * scale }, slot = w.nav.landing(base, aim);
  if (w.nav.isWalkable(slot)) return slot;
  // A temporary pillar can cover both the centerline and the slot. Approach its edge from the road.
  const anchor = w.nav.isWalkable(from) ? from : w.nav.isWalkable(to) ? to : road.find(p => w.nav.isWalkable(p));
  if (!anchor) throw new Error('The entire lane formation route is blocked');
  return w.nav.landing(anchor, aim);
}
function formationRoute(w: RiftWorld, side: Side, lane: Lane, offset: number) {
  const road = RIFT_MAP_SPEC.lanes[lane].waypoints;
  if (!offset && !w.nav.revision) return road;
  if (w.laneFormationRevision !== w.nav.revision) {
    w.laneFormationRoutes.clear(); w.laneFormationRevision = w.nav.revision;
  }
  const key = side + '/' + lane + '/' + offset, cached = w.laneFormationRoutes.get(key);
  if (cached) return cached;
  const route = road.map((p, i) => {
    const before = road[Math.max(0, i - 1)]!, after = road[Math.min(road.length - 1, i + 1)]!;
    return lateral(w, road, p, side === 'blue' ? before : after, side === 'blue' ? after : before, offset);
  });
  w.laneFormationRoutes.set(key, route);
  return route;
}
export function spawnMinion(w: RiftWorld, side: Side, lane: Lane, kind: Minion['kind'], pos?: Vec2, formation = 0,
  speed = w.lolRules ? minions.moveSpeedPerTick : 18 + w.rng.int('minion', 2), offset = 0): Minion {
  const waypoints = RIFT_MAP_SPEC.lanes[lane].waypoints, blue = side === 'blue';
  const end = waypoints.length - 1, from = waypoints[blue ? 0 : end]!, to = waypoints[blue ? 1 : end - 1]!;
  const base = toward(from, to, 60 + formation * 57);
  const start = pos ?? lateral(w, waypoints, base, from, to, offset);
  const route = formationRoute(w, side, lane, offset);
  const [baseHp, baseDamage, range, period, hpGrowth, siegeGrowth] = waves[kind], scaling = Math.floor(w.tick / 3600);
  const late = Math.max(0, Math.min(30, (w.tick - 24000) / 1200)), siegeMinutes = Math.max(0, late - 5);
  const siegeGrowthMinutes = siegeMinutes * (1 + Math.max(0, siegeMinutes - 5) / 8);
  const s = minions[kind];
  let hp: number, attackDamage: number;
  if (w.lolRules) {
    const upgrades = Math.min(minionCaps.maxUpgrades, Math.floor(w.tick / minionCaps.upgradeTicks));
    const growth = minionCaps[kind];
    const bonusHp = growth.hpPerUpgrade * upgrades;
    const lateUpgrades = kind === 'siege' ? Math.max(0, upgrades - minionCaps.siege.lateUpgrade + 1) : 0;
    const bonusAd = growth.adPerUpgrade * (upgrades - lateUpgrades) + minionCaps.siege.lateAdPerUpgrade * lateUpgrades;
    hp = s.hp + (kind === 'ranged' ? Math.min(bonusHp, minionCaps.ranged.maxBonusHp) : bonusHp);
    attackDamage = s.ad + (kind === 'ranged' ? Math.min(bonusAd, minionCaps.ranged.maxBonusAd) : bonusAd);
  } else {
    hp = baseHp + 16 * scaling + Math.round(hpGrowth * late);
    attackDamage = baseDamage + scaling * 2 + Math.round(baseDamage * late * 0.075);
  }
  const m: Minion = { ...body(w.id('m'), side, start, hp, 27), type: 'minion', side, lane, kind,
    waypoint: blue ? 1 : end - 1, waypoints: route, attackDamage, range: w.lolRules ? s.range : range, period: w.lolRules ? s.periodTicks : period,
    armor: w.lolRules ? (kind === 'super' ? minions.super.armor : 0) : 10,
    speed, lastAttackTick: -100, helpUntil: 0, nextScan: w.tick, siegeMultiplier: w.lolRules ? 1 : 1 + siegeGrowthMinutes * siegeGrowth,
    towerRate: 0, minionRate: 0, incomingTowerDamagePerTick: 0, incomingMinionDamagePerTick: 0,
    nextHitTick: 0, nextHitDamage: 0 };
  if (w.lolRules) m.magicResist = kind === 'super' ? minions.super.magicResist : 0;
  if (w.lolRules && (kind === 'siege' || kind === 'super')) m.siegeGoldAtSpawn = lolMinionGoldAtSpawn(kind, w.tick);
  w.register(m); w.minions.push(m);
  for (const observer of w.minionSpawnObservers) observer.hooks!.minionSpawn!(w, observer, m);
  return m;
}
// Wave 28 spawns at 14:00, wave 66 at 29:50, and wave 67 at 30:10.
function waveNumber(w: RiftWorld) {
  if (!w.lolRules || w.tick < 16800) return w.tick / 600;
  if (w.tick < 36000) return 28 + (w.tick - 16800) / 500;
  return 66 + (w.tick - 35800) / 400;
}
export function spawnWave(w: RiftWorld, wave = waveNumber(w)) {
  const cadence = w.tick < 18000 ? 3 : w.tick < 30000 ? 2 : 1;
  // Wave 27 (13:30) is followed by cannons on waves 29 and 31 (14:25 and 15:15).
  const cannon = w.lolRules && w.tick >= 16800 && w.tick < 30000
    ? wave % 2 === 1 : wave % cadence === 0;
  const first = wave & 1 ? 'red' : 'blue', second = opposite(first);
  for (const blueLane of LANES) {
    const redLane = mirrorLane(blueLane), a = first === 'blue' ? blueLane : redLane, b = first === 'blue' ? redLane : blueLane;
    for (let i = 0; i < 8; i++) {
      if (i === 6 && !cannon) continue;
      if (w.lolRules && ((i === 2 && cannon && w.tick >= 16800) || (i === 5 && w.tick >= 36000))) continue;
      const kind = i < 3 ? 'melee' : i < 6 ? 'ranged' : i === 6 ? 'siege' : 'super';
      const speed = w.lolRules ? minions.moveSpeedPerTick : 18 + w.rng.int('minion', 2), formation = Math.max(0, 5 - i);
      const offset = i < 6 ? (i % 3 - 1) * (i < 3 ? 75 : 80) : 0;
      if (i !== 7 || !w.units.get(second + '-' + a + '-crystal')!.hp) spawnMinion(w, first, a, kind, undefined, formation, speed, offset);
      if (i !== 7 || !w.units.get(first + '-' + b + '-crystal')!.hp) spawnMinion(w, second, b, kind, undefined, formation, speed, offset);
    }
  }
}
// Common denominator of the four minion periods and both turret periods (20 and 24 ticks).
const rateScale = 6240;
function forecast(attacker: Minion | Structure, rate: number) {
  const m = attacker.target;
  if (attacker.forecast === rate || m?.type !== 'minion') return;
  const delta = rate - attacker.forecast; attacker.forecast = rate;
  if (attacker.type === 'minion') {
    m.minionRate += delta; m.incomingMinionDamagePerTick = Math.ceil(m.minionRate / rateScale);
  } else {
    m.towerRate += delta; m.incomingTowerDamagePerTick = Math.ceil(m.towerRate / rateScale);
  }
}
export function changeFocus(attacker: Minion | Structure, target: Unit | null) {
  if (attacker.target === target) return;
  forecast(attacker, 0); attacker.target = target;
}
function enemy(w: RiftWorld, a: Unit, b: Unit): boolean {
  if (b.type === 'minion') return b.side !== a.side && b.hp > 0;
  return b.side !== null && b.side !== a.side && b.hp > 0 && b.type !== 'ward' &&
    (b.type !== 'structure' || vulnerable(b)) && (b.type !== 'hero' || (b.stasis <= w.tick && !w.untargetableFrom(b, a) && w.fog.seesHero(a.side!, b)));
}
// Query the defending team only when a champion attack lands. Walking waves keep their cached routes.
export function callForHelp(w: RiftWorld, attacker: Hero, victim: Hero) {
  if (!attacker.hp || !w.fog.seesHero(victim.side, attacker)) return;
  w.space.visit(attacker.position, 700, (m, distance) => {
    if (m.type !== 'minion' || (distance > 550 ** 2 && distance2(m.position, victim.position) > 550 ** 2)) return;
    const target = m.target;
    if (w.lolRules) {
      if (target?.type === 'structure' && target.hp && vulnerable(target) &&
          distance2(m.position, target.position) <= (m.range + target.radius + 40) ** 2) return;
      if (!canMinionTargetHero(w, m, attacker, 700)) return;
    } else if ((m.kind === 'siege' || m.kind === 'super') && target?.type === 'structure' && target.hp && vulnerable(target) &&
        distance2(m.position, target.position) <= (m.range + target.radius) ** 2) return;
    changeFocus(m, attacker);
    m.helpUntil = w.tick + 40;
  }, victim.side);
}
function turretCanTarget(w: RiftWorld, s: Structure, u: Unit): boolean {
  if (!w.lolRules) return u.type !== 'structure' && enemy(w, s, u);
  if (w.untargetableFrom(u,s)) return false;
  if (u.type === 'minion') return u.side !== s.side && u.hp > 0;
  if (u.type === 'structure' || u.type === 'ward' || u.side === null || u.side === s.side || u.hp <= 0) return false;
  return u.type !== 'hero' || u.stasis <= w.tick;
}
function validTurretLock(w: RiftWorld, s: Structure, target: Unit) {
  return turretCanTarget(w, s, target) && distance2(s.position, target.position) <= 800 ** 2;
}
function hasHeroAggroOnTurret(w: RiftWorld, s: Structure, u: Hero): boolean {
  if (u.aggression <= w.tick) return false;
  if (!w.lolRules) return u.attackedHero?.side === s.side && distance2(s.position, u.attackedHero.position) <= 850 ** 2;
  const defenders = w.teams[s.side], row = u.index * 10;
  for (let i = 0; i < 5; i++) {
    const d = defenders[i]!;
    if ((w.turretCalls.get(row + d.index)?.get(s) ?? 0) > w.tick && distance2(s.position, d.position) <= 850 ** 2) return true;
  }
  return false;
}
export function triggerTurretCallForHelp(w: RiftWorld, attacker: Hero, victim: Hero) {
  const pair = attacker.index * 10 + victim.index, until = w.tick + 40;
  if (!attacker.hp || attacker.stasis > w.tick) return;
  const list = w.turrets;
  for (let i = 0, len = list.length; i < len; i++) {
    const s = list[i]!;
    if (!s.hp || s.side !== victim.side) continue;
    if (distance2(s.position, victim.position) > 850 ** 2 || !validTurretLock(w, s, attacker)) continue;
    let calls = w.turretCalls.get(pair);
    if (!calls) w.turretCalls.set(pair, calls = new Map());
    calls.set(s, until);
    w.aggroMatrix[pair] = until;
    if (s.target?.type === 'hero' && validTurretLock(w, s, s.target)) continue;
    changeFocus(s, attacker);
    s.pose = 'attack';
    face(s, attacker.position);
    if (!w.activeTurrets.includes(s)) w.activeTurrets.push(s);
    w.nextTurretScan = Math.min(w.nextTurretScan, Math.max(w.tick, s.nextAttack));
  }
}
export function towerTarget(w: RiftWorld, s: Structure): Unit | null {
  const locked = s.target && validTurretLock(w, s, s.target) ? s.target : null;
  let best: Unit | null = null, rank = 6, dist = Infinity;
  if (locked) {
    if (locked.type === 'hero' || (w.lolRules && !w.turretCalls.size)) return locked;
    // Only a defending champion's call can interrupt a valid minion or summon lock.
    for (const h of w.teams[opposite(s.side)]) {
      if (!hasHeroAggroOnTurret(w, s, h) || !turretCanTarget(w, s, h)) continue;
      const d = distance2(h.position, s.position);
      if (d > 800 ** 2) continue;
      if (d < dist || (d === dist && (w.tick & 1 ? h.index > best!.index : h.index < best!.index))) {
        best = h; dist = d;
      }
    }
    return best ?? locked;
  }
  w.space.visit(s.position, 800, (u, d) => {
    if (!turretCanTarget(w, s, u)) return;
    let r = 4;
    if (u.type === 'hero' && hasHeroAggroOnTurret(w, s, u)) r = 0;
    else if (u.type === 'summon' || (u.type === 'minion' && (u.kind === 'siege' || u.kind === 'super'))) r = 1;
    else if (u.type === 'minion') r = u.kind === 'ranged' ? 3 : 2;
    if (r < rank || (r === rank && (d < dist || (d === dist && (w.tick & 1 ? u.index > best!.index : u.index < best!.index))))) { rank = r; dist = d; best = u; }
  }, opposite(s.side));
  return best;
}
export function scuttleZone(w: RiftWorld, side: Side, p: Vec2): boolean {
  const c0 = w.crabs[0]!, c1 = w.crabs[1]!;
  if (c0.zoneSide === side && c0.zoneUntil > w.tick && pointInPolygon(p, c0.zone)) return true;
  return c1.zoneSide === side && c1.zoneUntil > w.tick && pointInPolygon(p, c1.zone);
}
export function baronEmpowered(w: RiftWorld, m: Minion): boolean {
  const team = w.teams[m.side];
  for (let i = 0; i < 5; i++) {
    const h = team[i]!;
    if (h.hp && h.baronBuff > w.tick && distance2(h.position, m.position) < 1822500) return true;
  }
  return false;
}
function resolvePendingBolts(w: RiftWorld) {
  const bolts = w.pendingBolts;
  if (!bolts.length) return;
  const t = w.tick;
  let keep = 0;
  for (let i = 0; i < bolts.length; i++) {
    const bolt = bolts[i]!;
    if (!bolt.target.hp || w.untargetableFrom(bolt.target,bolt.source)) continue;
    if (bolt.impactTick <= t) {
      if (!(bolt.target.type === 'hero' && bolt.target.stasis > t)) {
        w.damage(bolt.source, bolt.target, bolt.damage, bolt.type, 'attack');
        if (bolt.splash && bolt.source.type === 'minion') handOfBaronSplash(w, bolt.source, bolt.target);
      }
    } else {
      bolts[keep++] = bolt;
    }
  }
  bolts.length = keep;
}
function addNextMinionHit(target: Minion, arrivalTick: number, dmg: number, now: number) {
  if (dmg <= 0 || arrivalTick <= now) return;
  const delay = arrivalTick - now;
  if (delay <= 20) {
    const hits = target.alliedHits ??= [];
    const hit = hits.find(v => v.delay === delay);
    if (hit) hit.damage += dmg;
    else hits.push({ delay, damage: dmg });
  }
  if (!target.nextHitDamage || arrivalTick < target.nextHitTick) {
    target.nextHitTick = arrivalTick;
    target.nextHitDamage = dmg;
  } else if (arrivalTick === target.nextHitTick) {
    target.nextHitDamage += dmg;
  }
}
function refreshMinionNextHits(w: RiftWorld) {
  const t = w.tick, allMinions = w.minions;
  for (let i = 0, len = allMinions.length; i < len; i++) {
    const m = allMinions[i]!;
    m.nextHitTick = 0;
    m.nextHitDamage = 0;
    if (m.alliedHits) m.alliedHits.length = 0;
  }
  let blueAura = false, redAura = false;
  for (let i = 0; i < 5; i++) {
    if (w.teams.blue[i]!.hp && w.teams.blue[i]!.baronBuff > t) blueAura = true;
    if (w.teams.red[i]!.hp && w.teams.red[i]!.baronBuff > t) redAura = true;
  }
  const bolts = w.pendingBolts;
  for (let i = 0, len = bolts.length; i < len; i++) {
    const bolt = bolts[i]!;
    if (bolt.target.type !== 'minion' || !bolt.target.hp) continue;
    const protectedTarget = bolt.source.type !== 'structure' && (bolt.target.side === 'blue' ? blueAura : redAura) && lolBaronEmpowered(w, bolt.target);
    const scale = protectedTarget ? handOfBaronTakenBps(w, bolt.target, bolt.source, null, 'attack') / 10000 : 1;
    const dmg = mitigated(null, bolt.target, bolt.damage * scale, bolt.type, t);
    addNextMinionHit(bolt.target, bolt.impactTick, dmg, t);
  }
  for (let i = 0, len = allMinions.length; i < len; i++) {
    const m = allMinions[i]!;
    if (!m.hp || !m.forecast || m.target?.type !== 'minion' || !m.target.hp) continue;
    const dmg = Math.round(m.forecast * m.period / rateScale);
    const arrival = Math.max(t + 1, m.nextAttack) + minionBoltFlightTicks(m, m.target);
    addNextMinionHit(m.target, arrival, dmg, t);
    if (arrival + m.period <= t + 20) addNextMinionHit(m.target, arrival + m.period, dmg, t);
  }
  const activeTowers = w.activeTurrets;
  for (let i = 0, len = activeTowers.length; i < len; i++) {
    const s = activeTowers[i]!;
    if (!s.hp || s.target?.type !== 'minion' || !s.target.hp) continue;
    const dmg = Math.round(s.target.maxHp * turrets.minionDamage[`${s.target.kind}Bps`] / 10000);
    addNextMinionHit(s.target, Math.max(t + 1, s.nextAttack), dmg, t);
  }
}
export function updateBattlefield(w: RiftWorld) {
  const t = w.tick;
  if (w.pendingBolts.length) resolvePendingBolts(w);
  if (w.lolRules) {
    const wave = waveNumber(w);
    if (wave > 0 && Number.isInteger(wave)) spawnWave(w, wave);
  } else if (t % 600 === 0) spawnWave(w);
  updateStructures(w); updateMinions(w); updateMonsters(w);
  if (w.deployables.length) updateDeployables(w);
  if (w.lolRules) refreshMinionNextHits(w);
}
function releaseTurretLock(w: RiftWorld, s: Structure, onMovement: boolean) {
  changeFocus(s, null);
  const next = w.lolRules && s.nearbyAttackers ? towerTarget(w, s) : null;
  if (next && (onMovement || next.type === 'hero')) {
    changeFocus(s, next);
    s.pose = 'attack';
    face(s, next.position);
  } else {
    if (!w.lolRules) s.heroShots = 0;
    s.pose = 'idle';
  }
}
// Only turrets covering the previous spatial cell can witness an exit on this movement.
export function pruneHeroTurretLocks(w: RiftWorld, h: Hero, oldCell: number, oldX: number, oldY: number) {
  for (const tower of w.space.enemyTurretsInCell(h.side, oldCell)) {
    if (!tower.hp || distance2(tower.position, h.position) <= 800 ** 2 ||
        (oldX - tower.position.x) ** 2 + (oldY - tower.position.y) ** 2 > 800 ** 2) continue;
    if (w.turretCalls.size) for (const defender of w.teams[tower.side]) {
      const pair = h.index * 10 + defender.index, calls = w.turretCalls.get(pair);
      if (!calls?.delete(tower)) continue;
      let latest = 0;
      for (const until of calls.values()) if (until > w.tick) latest = Math.max(latest, until);
      w.aggroMatrix[pair] = latest;
      if (!latest) w.turretCalls.delete(pair);
    }
    if (tower.target === h) releaseTurretLock(w, tower, true);
  }
}
function pruneTurretLocks(w: RiftWorld) {
  const t = w.tick;
  // A call belongs to the towers that witnessed it. Leaving one gate cannot erase the other gate's call.
  if (w.turretCalls.size) for (const [pair, calls] of w.turretCalls) {
    const attacker = w.heroList[Math.floor(pair / 10)]!;
    let latest = 0;
    for (const [tower, until] of calls) {
      if (until <= t || !tower.hp || !validTurretLock(w, tower, attacker)) calls.delete(tower);
      else latest = Math.max(latest, until);
    }
    w.aggroMatrix[pair] = latest;
    if (!calls.size) w.turretCalls.delete(pair);
  }
  const active = w.activeTurrets;
  for (let i = 0, len = active.length; i < len; i++) {
    const s = active[i]!;
    const previous = s.target;
    if (previous && !validTurretLock(w, s, previous)) releaseTurretLock(w, s, false);
  }
}
const suppressesOvergrowth = (u: Unit) => u.hp > 0 && (u.type === 'minion' || u.type === 'hero');
function updateStructures(w: RiftWorld) {
  const t = w.tick;
  if (w.fallenInhibitors.size) {
    for (const s of w.fallenInhibitors) if (t >= s.respawnAt) {
      s.hp = s.maxHp; s.respawnAt = 0; w.space.update(s); w.fallenInhibitors.delete(s);
      w.emit({ kind: 'inhibitor_respawn', position: s.position, tick: t, structureId: s.id });
    }
  }
  if (!w.lolRules && t === 16800) {
    for (let i = 0; i < w.turrets.length; i++) { w.turrets[i]!.platesRemaining = 0; w.turrets[i]!.bulwarkUntil = 0; }

  }
  if (w.lolRules) for (const tower of w.turrets) {
    if (tower.tier === 'nexus') {
      if (!tower.hp && tower.respawnAt && t >= tower.respawnAt) {
        tower.hp = Math.round(tower.maxHp * 0.4);
        tower.respawnAt = 0;
        tower.heroShots = 0;
        tower.pose = 'idle';
        tower.nextAttack = t;
        w.turretHeatUntil[tower.index] = 0;
        w.nextTurretScan = Math.min(w.nextTurretScan, t);
        w.space.update(tower);
      }
    } else if (tower.hp && !tower.overgrowthActive && vulnerable(tower)) {
      tower.overgrowthReadyAt ??= t + 1800;
      if (t >= tower.overgrowthReadyAt && !w.space.nearest(tower.position, 800, suppressesOvergrowth, opposite(tower.side)))
        tower.overgrowthActive = true;
    }
  }
  if (w.lolRules && t > 0 && t % 20 === 0) {
    for (let i = 0, len = w.structures.length; i < len; i++) {
      const s = w.structures[i]!;
      if (!s.hp || s.hp >= s.maxHp) continue;
      if (s.kind === 'inhibitor' || s.kind === 'nexus') {
        if (t - w.structureLastDamage[s.index]! < 100) continue;
        s.hp = Math.min(s.maxHp, s.hp + (s.kind === 'inhibitor' ? turrets.inhibitorCrystal.regenPerSec : turrets.nexus.regenPerSec));
      } else if (s.tier === 'inhibitor' || s.tier === 'nexus') {
        const t1 = Math.ceil(s.maxHp * (s.tier === 'inhibitor' ? 0.3 : 0.4)), t2 = Math.ceil(s.maxHp * (s.tier === 'inhibitor' ? 0.75 : 0.7));
        const cap = s.hp <= t1 ? t1 : s.hp <= t2 ? t2 : s.maxHp;
        const rate = s.tier === 'inhibitor' ? turrets.inhibitor.regenPerSec : turrets.nexusTurret.regenPerSec;
        if (s.hp < cap) s.hp = Math.min(cap, s.hp + rate);
      }
    }
  }
  pruneTurretLocks(w);
  if (t >= w.nextTurretScan) {
    w.activeTurrets.length = 0; w.nextTurretScan = 0x3fffffff;
    for (let i = 0; i < w.turrets.length; i++) {
      const s = w.turrets[t & 1 ? w.turrets.length - 1 - i : i]!;
      if (!s.hp) continue;
      if (w.lolRules && s.heroShots && t >= w.turretHeatUntil[s.index]!) { s.heroShots = 0; w.turretHeatUntil[s.index] = 0; }
      if (t >= s.nextAttack) {
        const previous = s.target, target = s.nearbyAttackers ? towerTarget(w, s) : null;
        if (!w.lolRules && target !== previous) s.heroShots = 0;
        changeFocus(s, target);
        s.pose = target ? 'attack' : 'idle';
        if (target) {
          face(s, target.position);
          const interval = w.lolRules ? turrets.attackIntervalTicks : 20;
          let damage = 160, type: 'physical' | 'true' = 'physical';
          if (target.type === 'minion') {
            if (w.lolRules) {
              damage = Math.round(target.maxHp * turrets.minionDamage[`${target.kind}Bps`] / 10000);
              type = 'true';
            }
            forecast(s, mitigated(null, target, damage, type, t) * (rateScale / interval));
          } else if (target.type === 'hero') {
            const c = turrets.championDamage;
            const tc = w.lolRules && s.tier ? turrets.tierChampionDamage[s.tier] : c;
            damage = w.lolRules ? Math.round((tc.base + Math.min(tc.maxMinuteBonus, Math.floor(t / 1200) * tc.perMinute)) *
              (10000 + Math.min(c.maxRampBps, s.heroShots * c.rampPerShotBps)) / 10000) : 160 + 64 * s.heroShots;
          }
          if (target.type === 'hero') {
            s.heroShots = Math.min(3, s.heroShots + 1);
            if (w.lolRules) w.turretHeatUntil[s.index] = t + turrets.heatDecayTicks;
          } else if (!w.lolRules) {
            s.heroShots = 0;
          }
          s.nextAttack = t + interval; w.damage(s, target, damage, type, 'attack');
        } else {
          s.nextAttack = t + 3;
          if (!w.lolRules) s.heroShots = 0;
        }
      }
      if (s.target) w.activeTurrets.push(s);
      w.nextTurretScan = Math.min(w.nextTurretScan, s.nextAttack);
      if (w.lolRules && s.heroShots) w.nextTurretScan = Math.min(w.nextTurretScan, w.turretHeatUntil[s.index]!);
    }
  }
}
const siegeTarget = (u: Unit) => u.type === 'structure' && vulnerable(u);
const baseDefense = (u: Unit) => u.type === 'structure' && (u.tier === 'nexus' || u.kind === 'nexus');
const baseSiegeDefense = (u: Unit) => baseDefense(u) && siegeTarget(u);
function scanMinion(w: RiftWorld, m: Minion, reach: number, sieging: boolean, reverse: boolean) {
  if (w.lolRules) { lolScanMinion(w, m, reach, sieging, reverse); return; }
  m.nextScan = w.tick + 11;
  const side = opposite(m.side);
  const structure = sieging ? w.space.nearest(m.position, reach + 100, siegeTarget, side, reverse) : null;
  let nearest = structure ?? m.target ?? w.space.nearest(m.position, 640, u => enemy(w, m, u), side, reverse);
  // The last lane waypoint is the Nexus. Its two gate turrets are 881 units from that point.
  if (!nearest && m.waypoint === (m.side === 'blue' ? m.waypoints.length - 1 : 0))
    nearest = w.space.nearest(m.position, 1200, baseSiegeDefense, side, reverse);
  changeFocus(m, nearest);
}
function updateMinions(w: RiftWorld) {
  if (w.lolRules) { updateMinionsLol(w); return; }
  const t = w.tick, reverse = Boolean(t & 1);
  const hasZones = w.skills.zones.length > 0, modern = w.modern;
  let blueAura = false, redAura = false;
  for (let i = 0; i < 5; i++) {
    const bh = w.teams.blue[i]!, rh = w.teams.red[i]!;
    if (bh.hp && bh.baronBuff > t) blueAura = true;
    if (rh.hp && rh.baronBuff > t) redAura = true;
  }
  const minions = w.minions;
  for (let i = 0, len = minions.length; i < len; i++) {
    const m = minions[reverse ? len - 1 - i : i]!;
    if (!m.hp) continue;
    if (m.helpUntil) {
      const hero = m.target;
      if (t >= m.helpUntil || hero?.type !== 'hero' || !hero.hp || hero.stasis > t ||
          distance2(m.position, hero.position) > 700 ** 2 || !w.fog.seesHero(m.side, hero)) {
        m.helpUntil = 0;
        changeFocus(m, w.space.nearest(m.position, 640, u => u.type !== 'hero' && enemy(w, m, u), opposite(m.side), reverse));
        m.nextScan = t + 11;
      }
    }
    if (m.stunned > t || (modern && (m.airborneUntil > t || m.forcedMove))) { m.velocity.x = m.velocity.y = 0; m.pose = 'idle'; if (m.forecast) forecast(m, 0); continue; }
    const sideAura = m.side === 'blue' ? blueAura : redAura;
    const aura = sideAura && baronEmpowered(w, m);
    let speed = aura ? Math.round(m.speed * 1.25) : m.speed;
    if (hasZones || m.slow > t) speed *= 1 - (hasZones ? w.skills.slowBps(m) : m.slowBps) / 10000;
    const leg = m.leg;
    if (leg && !m.target && t < m.nextScan && leg.left > 1 && leg.revision === w.nav.forSide(m.side).revision &&
        m.slow <= t && leg.speed === speed && w.advanceLeg(m, leg)) continue;
    // Between strikes an in-range minion keeps the same forecast and facing. Siege scans can still replace it.
    const previous = m.target, previousDistance = previous ? distance2(m.position, previous.position) : Infinity;
    if (!sideAura && previous?.type === 'minion' && previous.hp && m.forecast && m.nextAttack > t &&
        (m.nextScan > t || m.siegeMultiplier === 1 || (m.kind !== 'siege' && m.kind !== 'super')) &&
        previousDistance <= (m.range + previous.radius) ** 2) {
      m.velocity.x = m.velocity.y = 0; m.leg = null;
      face(m, previous.position); m.pose = t < m.lastAttackTick + 10 ? 'attack' : 'idle'; continue;
    }
    if (previous && (!previous.hp || (previousDistance > 750 ** 2 && (!baseDefense(previous) || previousDistance > 1200 ** 2)) ||
        (previous.type === 'structure' && !vulnerable(previous)) ||
        (previous.type === 'hero' && !w.fog.seesHero(m.side, previous)))) changeFocus(m, null);
    const reach = m.range + (aura ? 75 : 0);
    const sieging = m.siegeMultiplier > 1 && (m.kind === 'siege' || m.kind === 'super');
    if (t >= m.nextScan && (!m.target || (!m.helpUntil && sieging && m.target.type !== 'structure'))) scanMinion(w, m, reach, sieging, reverse);
    const waypoints = m.waypoints, target = m.target;
    if (target && (target === previous ? previousDistance : distance2(target.position, m.position)) <= (reach + target.radius) ** 2) {
      m.velocity.x = m.velocity.y = 0; m.leg = null;
      face(m, target.position);
      if (m.nextAttack > t && (target.type !== 'minion' || m.forecast)) {
        m.pose = t < m.lastAttackTick + 10 ? 'attack' : 'idle'; continue;
      }
      const power = m.attackDamage * (aura ? 1.4 : 1) * (target.type === 'structure' ? m.siegeMultiplier * (aura ? 1.8 : 1) : 1);
      if (target.type === 'minion') {
        const protectedTarget = (target.side === 'blue' ? blueAura : redAura) && baronEmpowered(w, target);
        const raw = power * (protectedTarget ? 0.5 : 1);
        forecast(m, mitigated(null, target, raw, 'physical', t) * (rateScale / m.period));
      }
      if (m.nextAttack <= t) {
        m.nextAttack = t + m.period; m.lastAttackTick = t;
        w.damage(m, target, power, 'physical', 'attack');
      }
      m.pose = t < m.lastAttackTick + 10 ? 'attack' : 'idle';
    } else {
      if (m.forecast) forecast(m, 0);
      const goal = target?.position ?? waypoints[m.waypoint]!;
      if (!target && distance2(m.position, goal) <= m.speed ** 2) m.waypoint = Math.min(waypoints.length - 1, Math.max(0, m.waypoint + (m.side === 'blue' ? 1 : -1)));
      m.velocity.x = m.velocity.y = 0; m.pose = 'idle';
      w.walkUnit(m, goal, speed, !target && m.slow <= t);
    }
  }
}
function inCampLeash(w: RiftWorld, m: Monster, h: Hero, center: Vec2) {
  return h.hp > 0 && h.stasis <= w.tick && !w.untargetableFrom(h, m) && distance2(center, h.position) <= m.leashRadius ** 2;
}
function nearestCampHero(w: RiftWorld, m: Monster, center: Vec2) {
  let best: Hero | null = null, closest = Infinity;
  const heroes = w.heroList, leash2 = m.leashRadius * m.leashRadius;
  for (let i = 0; i < heroes.length; i++) {
    const h = heroes[w.tick & 1 ? heroes.length - 1 - i : i]!;
    if (!h.hp || h.stasis > w.tick || w.untargetableFrom(h, m) || distance2(center, h.position) > leash2) continue;
    const d = distance2(m.position, h.position);
    if (d < closest) { closest = d; best = h; }
  }
  return best;
}
function updateMonsters(w: RiftWorld) {
  const t = w.tick;
  if (w.lolRules) {
    const checkGrowth = t % 20 === 0;
    const checkRetirement = t >= monsters.voidgrubs.retireTick && t <= monsters.voidgrubs.combatRetireTick ||
      t >= monsters.herald.retireTick && t <= monsters.herald.combatRetireTick;
    if (checkGrowth || checkRetirement) {
      const average = checkGrowth ? averageHeroLevel(w) : 0;
      for (const m of w.pitMonsters) {
        if (m.respawnAt === Infinity) continue;
        if (pitMonsterRetired(w, m)) {
          m.hp = 0; m.target = null; m.respawnAt = Infinity;
          w.space.remove(m); w.activeMonsters.delete(m);
        } else if (checkGrowth && m.hp) {
          const oldMax = m.maxHp;
          pitStats(m, average, t);
          if (m.maxHp !== oldMax) w.recorder?.recordMonsterHealth(m);
        }
      }
    }
  } else if (t === 24000) {
    const herald = w.units.get('herald') as Monster;
    herald.hp = 0; herald.respawnAt = Infinity; w.space.remove(herald); w.activeMonsters.delete(herald);
  }
  if (t >= w.nextMonsterSpawn) {
    w.nextMonsterSpawn = 0x3fffffff;
    const avgLevel = w.lolRules ? averageHeroLevel(w) : 1;
    for (const m of w.monsters) if (!m.hp) {
      if (t < m.respawnAt) { if (m.respawnAt < w.nextMonsterSpawn) w.nextMonsterSpawn = m.respawnAt; continue; }
      if (w.lolRules) {
        if (pitMonsterRetired(w, m)) { m.respawnAt = Infinity; continue; }
        spawnStats(m, avgLevel, t);
        if (w.pitMonsters.includes(m)) {
          m.target = m.gazeTarget = null; m.gazeUntil = m.attacksInCycle = m.nextCorrosion = m.nextAttack = m.eyeOpenAt = 0; m.disengagedAt = -1;
          w.recorder?.recordMonsterHealth(m);
        }
      }
      m.hp = m.maxHp; m.everSpawned = true; m.respawnAt = 0; m.disengagedAt = -1; w.place(m, m.home); m.damageBy.blue = m.damageBy.red = 0;
      if (m.patrol.length) w.activeMonsters.add(m);
    }
  }
  if (!w.activeMonsters.size) return;
  for (const m of w.activeMonsters) {
    if (m.marks.force_of_will) continue;
    if (w.lolRules && (m.kind === 'baron' || m.kind === 'herald' || m.kind === 'voidgrubs')) { updatePitCombat(w, m); continue; }
    let target = m.target;
    const crab = w.lolRules && m.kind === 'scuttle', leashCenter = crab ? m.position : m.home;
    if (w.lolRules) {
      if (target && (target.type !== 'hero' || !inCampLeash(w, m, target, leashCenter))) target = null;
      if (!target && (m.target || m.disengagedAt >= 0)) target = nearestCampHero(w, m, leashCenter);
      m.target = target;
      if (!target) {
        if (crab && m.hp === m.maxHp && m.disengagedAt < 0) {
          const p = m.patrol[m.waypoint]!;
          if (distance2(m.position, p) <= 49) m.waypoint = (m.waypoint + 1) % m.patrol.length;
          w.walkUnit(m, p, 6, true);
          continue;
        }
        if (m.disengagedAt < 0) m.disengagedAt = t;
        if (crab) {
          const p = m.patrol[m.waypoint]!;
          if (distance2(m.position, p) <= 49) m.waypoint = (m.waypoint + 1) % m.patrol.length;
          w.walkUnit(m, p, 6, true);
        } else {
          m.pose = 'idle';
          if (distance2(m.position, m.home) > 0) w.walkUnit(m, m.home, 9);
        }
        const elapsed = t - m.disengagedAt - monsters.patienceTicks;
        if (elapsed >= 0 && elapsed % monsters.recoveryPeriodTicks === 0) {
          m.hp = Math.min(m.maxHp, m.hp + Math.round(m.maxHp * monsters.recoveryBps / 10000));
        }
        if (m.hp === m.maxHp && elapsed >= 0) {
          if (!crab && distance2(m.position, m.home) > 0 && elapsed < 180) continue;
          m.damageBy.blue = m.damageBy.red = 0; m.disengagedAt = -1;
          if (!crab) { w.place(m, m.home); w.activeMonsters.delete(m); }
        }
        continue;
      }
      m.disengagedAt = -1;
    } else if (target && (!target.hp || distance2(target.position, leashCenter) > m.leashRadius ** 2 ||
        distance2(m.position, m.home) > m.leashRadius ** 2)) {
      m.target = null;
      m.hp = m.maxHp; m.damageBy.blue = m.damageBy.red = 0;
      w.place(m, m.home);
      if (!m.patrol.length) w.activeMonsters.delete(m);
      continue;
    }
    if (target && crab) {
      const first = m.patrol[0]!, last = m.patrol[m.patrol.length - 1]!;
      m.waypoint = distance2(target.position, first) > distance2(target.position, last) ? 0 : m.patrol.length - 1;
      w.walkUnit(m, m.patrol[m.waypoint]!, 9, true);
    } else if (target) {
      if (distance2(m.position, target.position) > 150 ** 2) {
        w.walkUnit(m, target.position, 9);
      }
      else if (t >= m.nextAttack) {
        face(m, target.position);
        const breathBps = m.element === 'chemtech' ? monsters.chemtechBreathCurrentHpBps : monsters.dragonBreathCurrentHpBps;
        if (w.lolRules && m.kind === 'elemental_dragon') {
          m.nextAttack = t + monsters.dragonAttackPeriodTicks;
          w.damage(m, target, m.attackDamage + Math.floor(target.hp * breathBps / 10000), 'physical', 'attack');
        } else if (m.kind === 'elder_dragon' || (!w.lolRules && m.kind === 'baron')) {
          m.nextAttack = t + (w.lolRules ? monsters.dragonAttackPeriodTicks : 28);
          w.damage(m, target, w.lolRules ? m.attackDamage + Math.floor(target.hp * breathBps / 10000) : 90 + Math.round(target.maxHp * 0.045), 'physical', 'attack');
          for (let i = 0; i < w.heroList.length; i++) {
            const u = w.heroList[t & 1 ? w.heroList.length - 1 - i : i]!;
            if (!u.hp || (w.lolRules && u.stasis > t) || distance2(u.position, m.position) > 560 ** 2) continue;
            w.damage(m, u, 45 + Math.round(u.maxHp * 0.022), 'magic', 'effect');
            if (w.lolRules) continue; // Elder's bite and area burn do not apply Baron's debuffs.
            u.armorStacks = Math.min(6, Math.max(u.shredUntil > t ? u.armorStacks : 0, 2) + 1);
            u.shredUntil = Math.max(u.shredUntil, t + 120);
            u.grievous = Math.max(u.grievous, t + 80);
          }
        } else {
          m.nextAttack = t + 32; w.damage(m, target, m.attackDamage, 'physical', 'attack');
        }
      }
    } else if (m.patrol.length) {
      const p = m.patrol[m.waypoint]!;
      if (distance2(m.position, p) <= 49) m.waypoint = (m.waypoint + 1) % m.patrol.length;
      w.walkUnit(m, p, 6, true);
    }
  }
}
function updateDeployables(w: RiftWorld) {
  const t = w.tick;
  for (let i = 0; i < w.deployables.length; i++) {
    const d = w.deployables[t & 1 ? w.deployables.length - 1 - i : i]!;
    if (w.lolRules && d.hp && d.type === 'ward' && (t % 20 === 0 || d.expires <= t)) settleWardVision(w, d);
    if (!d.hp || d.expires <= t) {
      if (d.variant === 'brush') w.nav.removeBrush(d.id);
      if (d.wallCells) { w.nav.removeWall(d.wallCells); d.wallCells = undefined; }
      d.hp = 0; continue;
    }
    if (d.variant && d.kind === 'turret' && d.owner.hooks?.companion?.(w, d)) continue;
    if (d.companionKind && d.kind !== 'turret') { advanceCompanion(w, d); continue; }
    if (d.type === 'ward' || d.nextAttack > t) continue;
    if (d.kind === 'herald') {
      if (!d.target?.hp) {
        const towers = w.structures.filter(s => s.side !== d.side && s.hp && vulnerable(s) && (s.lane === d.lane || !s.lane));
        d.target = towers.sort((a, b) => distance2(d.position, a.position) - distance2(d.position, b.position) || (t & 1 ? b.index - a.index : a.index - b.index))[0] ?? null;
      }
      if (d.target && distance2(d.position, d.target.position) > 150 ** 2) { w.walkUnit(d, d.target.position, w.lolRules ? 17 : 27); continue; }
    } else d.target = w.space.nearest(d.position, d.range, u => enemy(w, d, u), opposite(d.side), Boolean(t & 1));
    if (d.target) {
      face(d, d.target.position);
      const charging = d.kind === 'herald' && !d.charged;
      w.damage(d, d.target, charging ? (w.lolRules ? monsters.herald.chargeDamage : 2250) : d.damage, charging ? 'true' : d.damageType, 'attack');
      d.charged = true;
      if (charging && w.lolRules && d.hp > 0) d.hp = Math.max(1, Math.round(d.hp * 0.34));
    }
    d.nextAttack = t + (d.target ? d.period : 6);
  }
}
export function killedMinion(w: RiftWorld, m: Minion, killer: Unit | null, credit: Hero | null) {
  const opposing = w.teams[opposite(m.side)];
  changeFocus(m, null);
  if (w.lolRules) {
    const recipients = opposing.filter(h => h.hp && distance2(h.position, m.position) <= 1400 ** 2);
    const xp = Math.round(minions[m.kind].xp * lolSharedXpFactorBps(recipients.length) / 10000);
    for (const h of recipients) experience(h, xp, w.tick);
    if (credit && recipients.length > 1 && recipients.includes(credit))
      credit.hooks?.sharedMinionXp?.(w, credit, recipients, minions[m.kind].xp, xp);
  } else for (const h of opposing) if (h.hp && distance2(h.position, m.position) <= 1350 ** 2) experience(h, m.kind === 'siege' ? 95 : 48, w.tick);
  if (w.lolRules) onRuneUnitDeath(w, m, credit);
  if (credit) {
    const gold = w.lolRules ? minions[m.kind].gold : m.kind === 'melee' ? 21 : m.kind === 'ranged' ? 14 : 60;
    const paid = m.siegeGoldAtSpawn ?? (!w.lolRules && m.kind === 'siege'
      ? Math.min(90, gold + 3 * Math.floor(w.tick / 3600)) : gold);
    credit.cs++;
    if (w.lolRules) {
      const shared = s16ShareSupportMinionGold(w, credit, paid, s16CombatOps);
      if (!shared) grantGold(credit, paid);
      s16OnNonHeroKill(w, credit, m, grantGold, s16CombatOps);
    } else grantGold(credit, paid);
    return;
  }
  const h = opposing[m.lane === 'top' ? 0 : m.lane === 'mid' ? 2 : 3]!;
  const miss = h.bill.missedCs;
  if (!h.hp || h.recallAt || w.tick - h.lastRecall < 80) miss.deadOrRecalled++;
  else if (distance2(h.position, m.position) > (h.stats.attackRange + m.radius) ** 2) miss.outOfRange++;
  else if ((h.attackTarget === m && (h.attackAt > w.tick || h.nextAttack > w.tick)) ||
      (h.lastAttack >= w.tick - 10 && h.nextAttack > w.tick) || w.projectiles.some(p => p.owner === h && p.target === m)) miss.mistimedAttack++;
  else if (w.teams[m.side].some(e => e.hp && distance2(e.position, m.position) < 550 ** 2)) miss.contested++;
  else if (killer?.type === 'structure') miss.tower++; else miss.alliedMinion++;
}
export function killedMonster(w: RiftWorld, m: Monster, h: Hero | null) {
  const t = w.tick; m.target = null; m.disengagedAt = -1;
  if (w.lolRules) for (const hero of w.heroList) {
    hero.groveReadyAt?.delete(m.id);
    if (hero.groveChannel?.camp === m) hero.groveChannel.cancel();
  }
  m.respawnAt = t + (m.kind.endsWith('buff') ? monsters.buffRespawnTicks : w.lolRules ? monsters.campRespawnTicks : 2400);
  const grubs = w.lolRules && m.kind === 'voidgrubs';
  const grub = monsters.voidgrubs, baron = w.lolRules && m.kind === 'baron';
  if (grubs) {
    m.respawnAt = Infinity;
    for (const ally of w.pitMonsters) if (ally !== m && ally.kind === 'voidgrubs' && ally.hp > 0) {
      const heal = Math.round(((ally.maxHp - ally.hp) * grub.siblingMissingHealBps + ally.maxHp * grub.siblingMaxHealBps) / 10000);
      ally.hp = Math.min(ally.maxHp, ally.hp + heal);
    }
  }
  if (baron) m.respawnAt = t + monsters.baron.respawnTicks;
  w.activeMonsters.delete(m); w.nextMonsterSpawn = Math.min(w.nextMonsterSpawn, m.respawnAt);
  if (w.lolRules) onRuneUnitDeath(w, m, h);
  if (!h) { if (w.lolRules) { m.everSpawned = true; w.fog.onMonsterKilled(m, null); } return; }
  if (w.lolRules) w.bus.creditTargetKill(h.side, m.id);
  // Each simulated camp represents the whole pack. A Smite user's first clear unlocks level two.
  const firstCamp = w.lolRules && !h.jungleCs && m.homeSide && h.summoners.some(s => s.spell === 'smite');
  const kind = m.kind;
  const epic = kind === 'baron' || kind === 'herald' || kind === 'elder_dragon' || kind === 'elemental_dragon' || (w.lolRules && kind === 'voidgrubs');
  const bounty = epic && w.lolRules && (!grubs || w.voidgrubs.blue + w.voidgrubs.red === grub.maxStacks - 1) ? w.objectiveBountyShare(h.side, 'epic') : 0;
  const cs = grubs ? grub.cs : w.lolRules ? 4 : 1;
  h.cs += cs; h.jungleCs += cs;
  const campXp = firstCamp ? 280 : w.lolRules ? 195 : 175;
  const teamXpLevel = baron || (w.lolRules && kind === 'elder_dragon') ? Math.floor(averageHeroLevel(w)) : 0;
  const scuttle = w.lolRules && kind === 'scuttle';
  const campScaleSteps = Math.max(0, Math.floor(t / 3600) - 1);
  const regularGold = w.lolRules && m.homeSide
    ? monsters.campGold[kind as RegularCamp] + Math.min(monsters.campGoldMaxBonus, campScaleSteps * monsters.campGoldStepPer3Min)
    : 85;
  const scuttleGold = monsters.campGold.scuttle + Math.min(monsters.scuttleGoldMaxBonus, campScaleSteps * monsters.scuttleGoldStepPer3Min);
  const petBonus = w.lolRules && h.junglePet && (m.homeSide || scuttle) ? monsters.junglePetTreatGold : 0;
  const scuttleXp = monsters.scuttleBaseXp + Math.min(monsters.scuttleMaxBonusXp, campScaleSteps * monsters.scuttleXpStepPer3Min);
  const personalReward = w.lolRules && kind === 'elemental_dragon' ? LOL_S16_CONSTANTS.dragons :
    w.lolRules && kind === 'herald' ? monsters.herald : undefined;
  const dragons = LOL_S16_CONSTANTS.dragons, lolElder = w.lolRules && kind === 'elder_dragon';
  const personalXp = personalReward === dragons ? dragons.killXp + dragons.killXpPerLevel * Math.max(0, m.level - 6) : personalReward?.killXp;
  grantGold(h, personalReward ? personalReward.killGold : grubs ? grub.killGold : baron ? monsters.baron.killGold : lolElder ? dragons.elderKillGold : scuttle ? scuttleGold + petBonus : m.homeSide ? regularGold + petBonus : 160);
  if (!baron && !lolElder) experience(h, personalXp ?? (grubs ? Math.round(grub.killXp * (100 + 2 * Math.max(0, m.level - 4)) / 100) : scuttle ? scuttleXp : m.homeSide ? campXp : 340), t);
  if (w.lolRules) onPetClear(h, t);
  if (w.lolRules) s16OnNonHeroKill(w, h, m, grantGold, s16CombatOps);
  if (m.kind === 'blue_buff') h.blueBuff = t + 2400;
  if (m.kind === 'red_buff') h.redBuff = t + 2400;
  if (m.kind === 'scuttle') { m.zoneSide = h.side; m.zoneUntil = t + 1800; m.respawnAt = t + monsters.scuttleRespawnTicks; }
  if (epic) {
    const side = h.side, stolen = m.damageBy[opposite(side)] > m.damageBy[side];
    const major = m.kind === 'baron' || m.kind === 'elder_dragon';
    if (w.lolRules && kind === 'herald') {
      const { localGold, localGoldRadius } = monsters.herald;
      const recipients = w.teams[side].filter(ally => ally === h ||
        (ally.hp > 0 && distance2(ally.position, m.position) <= localGoldRadius ** 2));
      splitGold(recipients, localGold);
    }
    for (const ally of w.teams[side]) {
      grantGold(ally, (personalReward ? 0 : grubs ? grub.globalGold : baron ? monsters.baron.globalGold : lolElder ? dragons.elderGlobalGold : major ? 220 : 65) + bounty);
      if (baron || lolElder) experience(ally, Math.round((baron ? monsters.baron.globalXp : dragons.elderGlobalXp) * (4 + Math.min(4, Math.max(0, teamXpLevel - ally.level))) / 4), t);
      else if (major) experience(ally, 280, t);
    }
    const slain = m.element;
    const transform = m.kind === 'elemental_dragon' && w.dragons.blue + w.dragons.red === 1;
    if (transform) w.transformRift(w.drawDragon());
    w.emit({ kind: 'epic_objective', tick: t, position: m.position, monster: kind, creditedSide: side, slayer: h.seatId, stolen,
      ...(w.lolRules && w.recorder && { outOfRangeReadySmite: w.heroList.filter(jungler => {
        if (!jungler.hp || roleOf(jungler.seatId) !== 'jungle' || !jungler.summoners.some(s => s.spell === 'smite' && !s.cooldownTicks)) return false;
        const rangeSquared = distance2(jungler.position, m.position);
        return rangeSquared > 550 ** 2 && rangeSquared <= 1400 ** 2;
      }).map(jungler => jungler.seatId) }),
      ...(grubs && { monsterId: m.id }),
      ...(m.kind === 'elemental_dragon' && { element: slain!, ...(transform && { riftElement: w.riftElement }),
        ...(w.dragons[side] === 3 && {soulElement: slain}) }) });
    if (grubs) w.voidgrubs[side] = Math.min(grub.maxStacks, w.voidgrubs[side] + 1);
    else if (m.kind === 'herald') { h.heraldEye = true; m.respawnAt = Infinity; }
    else if (m.kind === 'elemental_dragon') {
      m.respawnAt = t + 6000; w.dragons[side]++;
      if (w.lolRules && w.dragons[side] === 4) w.soul[side] = slain!;
      for (const ally of w.teams[side]) { ally.dragonBuffs[slain!]++; refresh(ally, t); }
      m.element = w.riftElement ?? w.drawDragon();
      if (w.lolRules && w.dragons.blue + w.dragons.red <= 2) w.recorder?.recordDragonElement(m);
      if (w.dragons[side] === 4) {
        if (!w.lolRules) w.soul[side] = m.element!;
        m.respawnAt = Infinity;
        w.monsters.find(n => n.kind === 'elder_dragon')!.respawnAt = t + 7200;
      }
    } else {
      m.respawnAt = t + (baron ? monsters.baron.respawnTicks : 7200);
      for (const ally of w.teams[side]) {
        if (!ally.hp) continue;
        if (m.kind === 'baron') {
          ally.baronBuff = t + monsters.baron.buffTicks;
          if (baron) refresh(ally, t);
        } else ally.elderBuff = t + 3000;
      }
    }
  }
  if (w.lolRules) { m.everSpawned = true; w.fog.onMonsterKilled(m, h); }
}
export function summonHerald(w: RiftWorld, h: Hero, position: Vec2): Deployable {
  const lane = [...LANES].sort((a, b) => projectPointToPolyline(position, RIFT_MAP_SPEC.lanes[a].waypoints).distanceSquared -
    projectPointToPolyline(position, RIFT_MAP_SPEC.lanes[b].waypoints).distanceSquared ||
    (h.side === 'blue' ? LANES.indexOf(a) - LANES.indexOf(b) : LANES.indexOf(b) - LANES.indexOf(a)))[0]!;
  const d = w.deploy(h, 'herald', position, w.lolRules ? 4000 : 2600, w.lolRules ? 2400 : 2000);
  d.lane = lane; d.damage = w.lolRules ? 120 : 130; d.period = w.lolRules ? 40 : 36; d.damageType = w.lolRules ? 'physical' : 'true';
  h.heraldEye = false; return d;
}

