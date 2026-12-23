import { LOL_S16_CONSTANTS, RIFT_MAP_SPEC, projectPointToPolyline } from '@arena/protocol';
import type { Lane, Side } from '@arena/protocol';
import { face, opposite } from './entities.js';
import type { Hero, Minion, Structure, Unit } from './entities.js';
import { distance2 } from './navigation.js';
import type { RiftWorld } from './world.js';

const RATE_SCALE = 6240;
const LANE_STRUCTURE_BASE: Record<Side, Record<Lane, number>> = {
  blue: { top: 1, mid: 5, bot: 9 },
  red: { bot: 16, mid: 20, top: 24 },
};

function isVulnerable(s: Structure): boolean {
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
const HOB = LOL_S16_CONSTANTS.handOfBaron;
export function isTeleportAnchoredMinion(w: RiftWorld, m: Minion): boolean {
  const team = w.teams[m.side];
  for (let i = 0; i < 5; i++) {
    const h = team[i]!;
    if (h.hp > 0 && h.teleportAt >= w.tick && h.teleportTarget === m) return true;
  }
  return false;
}
export function lolBaronEmpowered(w: RiftWorld, m: Minion): boolean {
  const team = w.teams[m.side];
  for (let i = 0; i < 5; i++) {
    const h = team[i]!;
    if (h.hp && h.baronBuff > w.tick && distance2(h.position, m.position) <= HOB.radius ** 2) return true;
  }
  return false;
}
/** Incoming damage scale for a Hand of Baron minion: melee and caster minions resist champions, melee minions also resist minions. */
export function handOfBaronTakenBps(w: RiftWorld, target: Minion, source: Unit | null, champion: Hero | null, hit: string): number {
  if (target.kind !== 'melee' && target.kind !== 'ranged') return 10000;
  let bps = 10000;
  if (champion) {
    const minutes = Math.max(0, Math.floor((w.tick - LOL_S16_CONSTANTS.monsters.baron.spawnTick) / 1200));
    bps -= Math.min(HOB.championReductionMaxBps, HOB.championReductionStartBps + minutes * HOB.championReductionPerMinuteBps);
  } else if (source?.type === 'minion' && target.kind === 'melee') bps -= HOB.meleeMinionReductionBps;
  if (hit === 'proc') bps = Math.floor(bps * (10000 - HOB.procReductionBps) / 10000);
  return bps;
}
function isMinionOrTurret(u: Unit): boolean {
  return u.type === 'minion' || (u.type === 'structure' && u.kind === 'turret');
}
/** Empowered minions move at least 92.5% of the nearby allied champions' average speed, capped at 500. */
function baronEscortSpeed(w: RiftWorld, m: Minion): number {
  const team = w.teams[m.side];
  let total = 0, count = 0;
  for (let i = 0; i < 5; i++) {
    const h = team[i]!;
    if (!h.hp || distance2(h.position, m.position) > HOB.radius ** 2) continue;
    total += h.stats.moveSpeed * (1 + (h.items.moveSpeedBps ?? 0) / 10000) / 10;
    count++;
  }
  return count ? Math.min(HOB.escortSpeedCapPerTick, total / count * HOB.escortSpeedBps / 10000) : 0;
}
/** Empowered siege minion attacks splash their champion and minion damage in a 200-unit radius. */
export function handOfBaronSplash(w: RiftWorld, source: Minion, target: Unit) {
  const damage = source.attackDamage + HOB.bonusAd.siege * HOB.siegeUnitBonusBps / 10000;
  const hits: Unit[] = [];
  w.space.visit(target.position, HOB.siegeSplashRadius, (u) => {
    if (u !== target && (u.type === 'minion' || (u.type === 'hero' && u.stasis <= w.tick))) hits.push(u);
  }, opposite(source.side));
  for (const u of hits) if (u.hp) w.damage(source, u, damage, 'physical', 'proc');
}
function siegeTarget(u: Unit): boolean {
  return u.type === 'structure' && isVulnerable(u);
}
function baseDefense(u: Unit): boolean {
  return u.type === 'structure' && (u.tier === 'nexus' || u.kind === 'nexus');
}
function baseSiegeDefense(u: Unit): boolean {
  return baseDefense(u) && siegeTarget(u);
}
function enemyUnit(w: RiftWorld, a: Minion, b: Unit): boolean {
  if (b.type === 'minion') return b.side !== a.side && b.hp > 0;
  return b.side !== null && b.side !== a.side && b.hp > 0 && b.type !== 'ward' &&
    (b.type !== 'structure' || isVulnerable(b)) && (b.type !== 'hero' || (b.stasis <= w.tick && w.fog.seesHero(a.side, b)));
}
function forecastMinion(attacker: Minion, rate: number) {
  const m = attacker.target;
  if (attacker.forecast === rate || m?.type !== 'minion') return;
  const delta = rate - attacker.forecast;
  attacker.forecast = rate;
  m.minionRate += delta;
  m.incomingMinionDamagePerTick = Math.ceil(m.minionRate / RATE_SCALE);
}
function setMinionFocus(attacker: Minion, target: Unit | null) {
  if (attacker.target === target) return;
  forecastMinion(attacker, 0);
  attacker.target = target;
}
function frontLaneStructure(w: RiftWorld, opp: Side, lane: Lane): Structure | null {
  const base = LANE_STRUCTURE_BASE[opp][lane], s = w.structures;
  for (let i = 0; i < 4; i++) if (s[base + i]!.hp > 0) return s[base + i]!;
  return null;
}
// Formation routes have lateral offsets. All units use the same lane centreline for this boundary.
type LanePosition = { x: number; y: number; progress: number; distanceSquared: number };
const projections: Record<Lane, WeakMap<Unit, LanePosition>> = { top: new WeakMap(), mid: new WeakMap(), bot: new WeakMap() };
function lanePosition(lane: Lane, u: Unit): LanePosition {
  const { x, y } = u.position, cache = projections[lane], known = cache.get(u);
  if (known && known.x === x && known.y === y) return known;
  const p = projectPointToPolyline(u.position, RIFT_MAP_SPEC.lanes[lane].waypoints);
  const result = { x, y, progress: p.segmentIndex + p.t, distanceSquared: p.distanceSquared };
  cache.set(u, result);
  return result;
}
function pastFront(m: Minion, u: Unit, front: Structure): boolean {
  const delta = lanePosition(m.lane, u).progress - lanePosition(m.lane, front).progress;
  return m.side === 'blue' ? delta > 0 : delta < 0;
}
function withinLane(m: Minion, u: Unit, front: Structure | null): boolean {
  return lanePosition(m.lane, u).distanceSquared <= 850 ** 2 && !(front && pastFront(m, u, front));
}
export function clampLaneWaypoint(w: RiftWorld, m: Minion, nextWp: number, last: number,
  front = frontLaneStructure(w, opposite(m.side), m.lane)): number {
  const stop = !front ? 0 : front.kind === 'inhibitor' ? 1 : front.tier === 'inhibitor' ? 2 : front.tier === 'inner' ? 3 : 4;
  return m.side === 'blue' ? Math.min(last - stop, nextWp) : Math.max(stop, nextWp);
}
function visibleTargetHero(w: RiftWorld, m: Minion, hero: Hero, maxRange: number): boolean {
  return hero.hp > 0 && hero.side !== m.side && hero.stasis <= w.tick && !w.untargetableFrom(hero, m) && w.fog.seesHero(m.side, hero) &&
    distance2(m.position, hero.position) <= maxRange * maxRange;
}
export function canMinionTargetHero(w: RiftWorld, m: Minion, hero: Hero, maxRange: number): boolean {
  const front = frontLaneStructure(w, opposite(m.side), m.lane);
  return visibleTargetHero(w, m, hero, maxRange) && withinLane(m, m, front) && withinLane(m, hero, front);
}
// A wave already attacking the base when its inhibitor returns can finish a still-vulnerable base target.
function recoveryTarget(w: RiftWorld, m: Minion, front: Structure, reverse: boolean): Unit {
  if (front.kind === 'inhibitor' && m.target && baseDefense(m.target)) {
    if (m.target.hp && siegeTarget(m.target)) return m.target;
    return w.space.nearest(m.position, 1200, baseSiegeDefense, front.side, reverse) ?? front;
  }
  return front;
}
export function lolScanMinion(w: RiftWorld, m: Minion, reach: number, sieging: boolean, reverse: boolean) {
  m.nextScan = w.tick + 11;
  const side = opposite(m.side), front = frontLaneStructure(w, side, m.lane);
  if (front && pastFront(m, m, front)) {
    setMinionFocus(m, recoveryTarget(w, m, front, reverse));
    m.helpUntil = 0;
    return;
  }
  const onLane = withinLane(m, m, front);
  if (m.helpUntil > w.tick && m.target?.type === 'hero' && canMinionTargetHero(w, m, m.target, 700)) return;
  if (sieging) {
    const siegeStruct = front ? (distance2(m.position, front.position) <= (reach + 150) ** 2 ? front : null)
      : w.space.nearest(m.position, reach + 150, siegeTarget, side, reverse);
    if (siegeStruct) { setMinionFocus(m, siegeStruct); return; }
  }
  if (onLane && m.target?.type === 'minion' && m.target.hp > 0 && withinLane(m, m.target, front) &&
      distance2(m.position, m.target.position) <= (reach + m.target.radius) ** 2) return;
  let best: Unit | null = null, rank = 9, dist = Infinity;
  w.space.visit(m.position, 680, (u, d) => {
    if (!enemyUnit(w, m, u)) return;
    if (u.type === 'structure' ? front && u !== front : !onLane || !withinLane(m, u, front)) return;
    let r: number;
    if (u.type === 'minion') {
      if (d > 620 ** 2) return;
      r = u.target?.type === 'hero' && u.target.side === m.side ? 1 : 2;
    } else if (u.type === 'summon') {
      if (d > 620 ** 2 || (u.companionKind && u.kind !== 'turret' && u.kind !== 'pet')) return;
      r = 2;
    } else if (u.type === 'structure') {
      if (!isVulnerable(u)) return;
      r = 3;
    } else if (u.type === 'hero') {
      if (!visibleTargetHero(w, m, u, 500)) return;
      r = 4;
    } else return;
    if (r < rank || (r === rank && (d < dist || (d === dist && (reverse ? u.index > best!.index : u.index < best!.index))))) {
      rank = r; dist = d; best = u;
    }
  }, side);
  if (!front && !best && m.waypoint === (m.side === 'blue' ? m.waypoints.length - 1 : 0))
    best = w.space.nearest(m.position, 1200, baseSiegeDefense, side, reverse);
  setMinionFocus(m, best);
}
export function minionBoltFlightTicks(m: Minion, target: Unit): number {
  if (m.kind !== 'ranged' && m.kind !== 'siege') return 0;
  const speed = m.kind === 'ranged'
    ? LOL_S16_CONSTANTS.minions.rangedBoltSpeedPerTick
    : LOL_S16_CONSTANTS.minions.siegeBoltSpeedPerTick;
  const d = Math.sqrt(distance2(m.position, target.position));
  if (d <= m.radius + target.radius) return 0;
  return Math.max(1, Math.ceil((d - target.radius) / speed));
}

export function updateMinionsLol(w: RiftWorld) {
  const t = w.tick, reverse = Boolean(t & 1);
  const hasZones = w.skills.zones.length > 0;
  let blueAura = false, redAura = false, blueTpMinion = false, redTpMinion = false;
  for (let i = 0; i < 5; i++) {
    const bh = w.teams.blue[i]!, rh = w.teams.red[i]!;
    if (bh.hp && bh.baronBuff > t) blueAura = true;
    if (rh.hp && rh.baronBuff > t) redAura = true;
    if (bh.hp && bh.teleportAt >= t && bh.teleportTarget?.type === 'minion') blueTpMinion = true;
    if (rh.hp && rh.teleportAt >= t && rh.teleportTarget?.type === 'minion') redTpMinion = true;
  }
  const minions = w.minions;
  for (let i = 0, len = minions.length; i < len; i++) {
    const m = minions[reverse ? len - 1 - i : i]!;
    if (!m.hp || m.marks.force_of_will) continue;
    if (m.target?.marks.force_of_will) {
      setMinionFocus(m,null);
      m.nextScan = t;
    }
    if (m.helpUntil) {
      const hero = m.target;
      if (t >= m.helpUntil || hero?.type !== 'hero' || !canMinionTargetHero(w, m, hero, 700)) {
        m.helpUntil = 0;
        lolScanMinion(w, m, m.range, false, reverse);
      }
    }
    const front = frontLaneStructure(w, opposite(m.side), m.lane);
    const recovering = front && pastFront(m, m, front);
    if (recovering) {
      setMinionFocus(m, recoveryTarget(w, m, front, reverse));
      m.helpUntil = 0;
    }
    const tpLocked = (m.side === 'blue' ? blueTpMinion : redTpMinion) && isTeleportAnchoredMinion(w, m);
    if (tpLocked || m.stunned > t || m.airborneUntil > t || m.forcedMove) {
      m.velocity.x = m.velocity.y = 0;
      if (tpLocked) m.leg = null;
      m.pose = 'idle';
      if (m.forecast) forecastMinion(m, 0);
      continue;
    }
    const sideAura = m.side === 'blue' ? blueAura : redAura;
    const aura = sideAura && lolBaronEmpowered(w, m);
    let speed = m.speed, escort = 0;
    if (aura) {
      escort = baronEscortSpeed(w, m);
      const hasteRadius = m.kind === 'melee' ? HOB.meleeHasteRadius : m.kind === 'super' ? HOB.superHasteRadius : 0;
      if (hasteRadius && w.space.nearest(m.position, hasteRadius, isMinionOrTurret, opposite(m.side), reverse)) speed = speed * (10000 + HOB.hasteBps) / 10000;
    }
    if (hasZones || m.slow > t) speed *= 1 - (hasZones ? w.skills.slowBps(m) : m.slowBps) / 10000;
    if (speed < escort) speed = escort;
    const last = m.waypoints.length - 1, blue = m.side === 'blue';
    const end = clampLaneWaypoint(w, m, blue ? last : 0, last, front);
    m.waypoint = blue ? Math.min(end, m.waypoint) : Math.max(end, m.waypoint);
    // Combat and displacement can leave the formation's next waypoint far behind the wave.
    if (front?.kind === 'inhibitor' && !m.target && (blue ? m.waypoint < end - 1 : m.waypoint > end + 1)) {
      const progress = lanePosition(m.lane, m).progress;
      if (blue ? progress >= end - 1 : progress <= end + 1) m.waypoint = end;
    }
    const waypoint = front && m.waypoint === end ? front.position : m.waypoints[m.waypoint]!;
    const leg = m.leg;
    if (leg && leg.target === waypoint && !m.target && t < m.nextScan && leg.left > 1 && leg.revision === w.nav.revision &&
        m.slow <= t && leg.speed === speed && w.advanceLeg(m, leg)) continue;
    const previous = m.target, previousDistance = previous ? distance2(m.position, previous.position) : Infinity;
    if (previous && !recovering) {
      const outsideLane = previous.type !== 'structure' && (!withinLane(m, m, front) || !withinLane(m, previous, front));
      const invalid = previous.type === 'structure'
        ? !isVulnerable(previous) || front && previous !== front || previousDistance > (baseDefense(previous) ? 1200 : 750) ** 2
        : previous.type === 'hero' ? !visibleTargetHero(w, m, previous, m.helpUntil > t ? 700 : 550) : previousDistance > 750 ** 2;
      if (!previous.hp || outsideLane || invalid) {
        setMinionFocus(m, null);
        m.helpUntil = 0;
        if (outsideLane) m.nextScan = t;
      }
    }
    const reach = m.range + (aura ? HOB.bonusRange[m.kind] : 0);
    if (!recovering && t >= m.nextScan && (!m.target || (!m.helpUntil && m.target.type === 'hero') || m.target.type === 'structure')) {
      lolScanMinion(w, m, reach, false, reverse);
    }
    const target = m.target;
    if (target && (target === previous ? previousDistance : distance2(target.position, m.position)) <= (reach + target.radius) ** 2) {
      m.velocity.x = m.velocity.y = 0; m.leg = null;
      face(m, target.position);
      if (m.nextAttack > t && (target.type !== 'minion' || m.forecast)) {
        m.pose = t < m.lastAttackTick + 10 ? 'attack' : 'idle'; continue;
      }
      const bonusAd = aura ? HOB.bonusAd[m.kind] : 0;
      const siegeAura = aura && m.kind === 'siege';
      const power = !siegeAura ? m.attackDamage + bonusAd
        : target.type === 'structure' ? (m.attackDamage * HOB.siegeStructureBaseBps + bonusAd * HOB.siegeStructureBonusBps) / 10000
        : m.attackDamage + bonusAd * HOB.siegeUnitBonusBps / 10000;
      if (target.type === 'minion') {
        const protectedTarget = (target.side === 'blue' ? blueAura : redAura) && lolBaronEmpowered(w, target);
        const raw = protectedTarget ? power * handOfBaronTakenBps(w, target, m, null, 'attack') / 10000 : power;
        const mitigatedDmg = Math.max(0, Math.floor(raw * 100 / (100 + Math.max(0, target.armor))));
        forecastMinion(m, mitigatedDmg * (RATE_SCALE / m.period));
      }
      if (m.nextAttack <= t) {
        const period = siegeAura ? m.period * 2
          : aura && m.kind === 'super' ? Math.round(m.period * 10000 / (10000 + HOB.superAttackSpeedBps)) : m.period;
        m.nextAttack = t + period; m.lastAttackTick = t;
        const flight = minionBoltFlightTicks(m, target);
        if (flight > 0) {
          w.pendingBolts.push({ id: w.serial++, source: m, target, damage: power, type: 'physical', impactTick: t + flight, ...(siegeAura ? { splash: true } : {}) });
        } else {
          w.damage(m, target, power, 'physical', 'attack');
          if (siegeAura) handOfBaronSplash(w, m, target);
        }
      }
      m.pose = t < m.lastAttackTick + 10 ? 'attack' : 'idle';
    } else {
      if (m.forecast) forecastMinion(m, 0);
      let goal = target?.position ?? waypoint;
      if (!target && m.waypoint !== end) {
        const next = m.waypoint + (blue ? 1 : -1);
        const d2 = distance2(m.position, goal);
        if (d2 <= m.speed ** 2) m.waypoint = next;
        // Separation can cancel a step or make a crowd oscillate around a bend.
        else if (m.velocity.x ** 2 + m.velocity.y ** 2 < (speed / 2) ** 2 &&
          w.space.nearest(m.position, 2 * m.radius + m.speed, u => u !== m && u.type === 'minion', m.side)) {
          const ahead = front && next === end ? front.position : m.waypoints[next]!;
          const passed = (lanePosition(m.lane, m).progress - m.waypoint) * (blue ? 1 : -1) >= 0;
          if ((passed || d2 <= (m.speed + 2 * m.radius) ** 2) && w.nav.forSide(m.side).clear(m.position, ahead)) {
            m.waypoint = next;
            goal = ahead;
          }
        }
      }
      m.velocity.x = m.velocity.y = 0; m.pose = 'idle';
      // Fixed lane legs integrate in 1/1024 units. Chasing uses alternating integer steps.
      const fixed = !target && m.slow <= t;
      w.walkUnit(m, goal, fixed ? speed : Math.floor((t + 1) * speed) - Math.floor(t * speed), fixed);
    }
  }
}
