// LoL V26.24 keystones. Every number comes from @arena/protocol RUNE_VALUES (wiki Template:Rune data <Name>, V26.24).
// Minor runes, shards and supporting mechanisms live in rune-effects.ts. Approximations are commented in place and
// listed in docs/runes-v26.md ("近似清单").
import { HERO_COLLISION_RADIUS, RANGED_ATTACK_MIN_RANGE, RUNE_VALUES as V, SHARD_VALUES as S } from '@arena/protocol';
import type { SummonerSpell, TickAction, Vec2 } from '@arena/protocol';
import { heal, shield } from './combat.js';
import type { Hit } from './combat.js';
import { baseAttackDamage, baseHealthAtLevel, baseStat, cloudAdjustedSlow, grantGold, refresh } from './entities.js';
import type { CastToken, Hero, Unit } from './entities.js';
import { distance2, segmentDistance2 } from './navigation.js';
import {
  applyMinorRuneStats, celerityAmplify, hexflashChanneling, minorRuneDamageAmp, onMinorRuneHit, onMinorRuneTakedown, onRuneImpair,
  prefersAP, recordGuardDamage, runeMinorAttackSpeedBps, updateMinorRunes,
} from './rune-effects.js';
import type { RuneStatAcc } from './rune-effects.js';
import type { RiftWorld } from './world.js';

export interface KeystoneState {
  stacks: number; stacksUntil: number; readyAt: number; activeUntil: number;
  target: number; firstHit: number; secondHit: number; distanceRemainder: number;
  pendingConqueror?: number;
  hitsByTarget?: Map<number, number[]>; graspSince: number; graspLastCombat: number; goldRemainder: number;
  swapReadyAt: number; swapHistory?: Set<SummonerSpell>;
  originals?: Partial<Record<0 | 1, { spell: SummonerSpell; readyAt: number }>>;
  /** Grasp: empowered-attack window end once four stacks are reached (0 when not yet reached). */
  graspEmpowerUntil: number;
  /** Hail of Blades: extra stacks already granted by attack resets (max 2). */
  resetStacks: number;
  /** Conqueror: last tick a damage source without a cast token granted stacks. */
  conquerorEffectAt: number;
  /** Stormraider's Surge: per-enemy-index flat [tick, damage, tick, damage, ...] inside the 3 s window. */
  stormLog?: number[][];
  /** Guardian: per-ally-index tick until which a unit-targeted ability guards that ally. */
  guardUntil?: number[];
  /** Unsealed Spellbook: ordered swap history (most recent last) and total swaps. */
  swapOrder?: SummonerSpell[]; swapCount: number;
}
export function createKeystoneState(): KeystoneState {
  return { stacks: 0, stacksUntil: 0, readyAt: 0, activeUntil: 0, target: -1, firstHit: -1, secondHit: -1,
    distanceRemainder: 0, graspSince: -1, graspLastCombat: -1000, goldRemainder: 0, swapReadyAt: V.unsealed_spellbook.firstSwapTicks,
    graspEmpowerUntil: 0, resetStacks: 0, conquerorEffectAt: -1000, swapCount: 0 };
}
const ranged = (h: Hero) => (h.spec.slug === 'gnar' ? h.stats.attackRange : h.spec.baseStats.attackRange) >= RANGED_ATTACK_MIN_RANGE;
const lvl = (h: Hero) => Math.max(1, Math.min(18, h.level));
const at = (table: readonly number[], h: Hero) => table[lvl(h) - 1]!;
const milli = (table: readonly number[], h: Hero) => at(table, h) / 1000;
const pick = <A, B = A>(pair: { readonly melee: A; readonly ranged: B }, h: Hero): A | B => ranged(h) ? pair.ranged : pair.melee;
const bonusAD = (h: Hero) => Math.max(0, h.stats.attackDamage - baseAttackDamage(h));
const bonusHealth = (h: Hero) => Math.max(0, h.maxHp - baseHealthAtLevel(h));
const adaptive = (h: Hero) => prefersAP(h) ? 'magic' : 'physical';
/** Wiki "Variable Damage": the larger bonus-damage contribution of the AD vs AP ratio decides; ties (including zero) are magic. */
const variable = (h: Hero, adBps: number, apBps: number) => bonusAD(h) * adBps > h.stats.abilityPower * apBps ? 'physical' : 'magic';
const ratios = (h: Hero, adBps: number, apBps: number) => bonusAD(h) * adBps / 10000 + h.stats.abilityPower * apBps / 10000;

export function runeAttackSpeed(h: Hero, t: number) {
  const r = h.rune!;
  let bps = runeMinorAttackSpeedBps(h);
  if (h.keystone === 'lethal_tempo' && r.stacks) bps += r.stacks * pick(V.lethal_tempo.attackSpeedPerStackBps, h);
  if (h.keystone === 'hail_of_blades' && r.activeUntil > t) bps += pick(V.hail_of_blades.attackSpeedBps, h);
  return bps;
}
/** Hail of Blades lets attack speed exceed the normal cap while active. */
export function runeUncapsAttackSpeed(h: Hero, t: number) { return h.keystone === 'hail_of_blades' && h.rune!.activeUntil > t; }
/** Combined slow resist from the defense shard and Stormraider's Surge (multiplicative). */
export function runeSlowResistBps(h: Hero, t: number) {
  let keep = 10000;
  if (h.runeFx?.shards.includes('tenacity_slow_resist')) keep = keep * (10000 - S.defense_tenacity_slow_resist.valueBps) / 10000;
  if (h.keystone === 'stormraiders_surge' && h.rune!.activeUntil > t) keep = keep * (10000 - V.stormraiders_surge.slowResistBps) / 10000;
  return 10000 - Math.round(keep);
}
export function applyRuneStats(h: Hero, t: number) {
  const r = h.rune!, s = h.stats;
  const preferAP = prefersAP(h);
  const acc: RuneStatAcc = { apMilli: 0, flatMs: 0, pctMsBps: 0 };
  if (h.keystone === 'conqueror' && r.stacksUntil > t) acc.apMilli += r.stacks * at(V.conqueror.adaptivePerStackAPMilli, h);
  if (h.keystone === 'aftershock' && r.activeUntil > t) {
    const cap = Math.round(milli(V.aftershock.bonusResistCapMilli, h));
    for (const stat of ['armor', 'magicResist'] as const)
      s[stat] += V.aftershock.flatResist + Math.min(cap, Math.round(Math.max(0, s[stat] - baseStat(h, stat)) * V.aftershock.bonusResistRatioBps / 10000));
  }
  applyMinorRuneStats(h, t, acc);
  if (acc.apMilli) {
    if (preferAP) s.abilityPower += Math.round(acc.apMilli / 1000);
    else s.attackDamage += Math.round(acc.apMilli * 6 / 10000);
  }
  acc.pctMsBps += (h.ghostUntil > t ? h.ghostBps : 0) + (h.ironTrailUntil > t ? 1000 : 0) + (h.gustwalkerUntil > t ? 2500 : 0);
  if (r.activeUntil > t) {
    if (h.keystone === 'fleet_footwork') acc.pctMsBps += pick(V.fleet_footwork.moveSpeedBps, h);
    if (h.keystone === 'stormraiders_surge') acc.pctMsBps += pick(V.stormraiders_surge.moveSpeedBps, h);
  }
  celerityAmplify(h, acc);
  // Flat bonuses are added before percent bonuses; rune and buff percent bonuses stack additively (LoL movement formula).
  if (acc.flatMs || acc.pctMsBps) s.moveSpeed = Math.round((s.moveSpeed + acc.flatMs) * (10000 + acc.pctMsBps) / 10000);
  if (hexflashChanneling(h)) s.moveSpeed = 0;
  if (h.polymorphed > t || (h.taunted > t && (h.tauntMode === 'charm' || h.tauntMode === 'fear'))) {
    const baseSlow = h.polymorphed > t ? 6000 : h.tauntMode === 'charm' ? 6500 : 6000;
    const slow = cloudAdjustedSlow(h, Math.round(baseSlow * (10000 - runeSlowResistBps(h, t)) / 10000));
    s.moveSpeed = Math.round(s.moveSpeed * (10000 - slow) / 10000);
  }
}
export function fleetMovement(h: Hero, dx: number, dy: number) {
  const r = h.rune!, per = V.fleet_footwork.unitsPerChargeUnits;
  const distance = r.distanceRemainder + Math.round(Math.hypot(dx, dy));
  r.stacks = Math.min(V.fleet_footwork.maxCharges, r.stacks + Math.floor(distance / per));
  r.distanceRemainder = distance % per;
}
export function graspCombat(h: Hero, t: number) {
  const r = h.rune!;
  if (r.graspSince < 0 || t - r.graspLastCombat > V.grasp_of_the_undying.combatRefreshWindowTicks) { r.graspSince = t; r.graspEmpowerUntil = 0; }
  r.graspLastCombat = t;
}
export function updateKeystone(h: Hero, t: number, w?: RiftWorld) {
  const r = h.rune!;
  if (h.keystone === 'lethal_tempo') {
    // When the duration ends one stack expires immediately and the rest expire one by one every 0.3 s.
    if (r.stacks && r.stacksUntil <= t) { r.stacks--; r.stacksUntil = r.stacks ? t + V.lethal_tempo.decayIntervalTicks : 0; refresh(h, t); }
  } else if (r.stacksUntil && r.stacksUntil <= t) {
    r.stacks = r.stacksUntil = 0; r.target = -1;
    if (h.keystone === 'conqueror') refresh(h, t);
  }
  if (r.activeUntil && r.activeUntil <= t) {
    if (h.keystone === 'hail_of_blades') { r.readyAt = r.activeUntil + V.hail_of_blades.cooldownTicks; r.stacks = 0; r.resetStacks = 0; }
    r.activeUntil = 0;
    refresh(h, t);
  }
  if (h.keystone === 'grasp_of_the_undying' && r.graspSince >= 0) {
    const g = V.grasp_of_the_undying;
    if (t - r.graspLastCombat > g.combatRefreshWindowTicks && !r.graspEmpowerUntil) { r.graspSince = -1; r.stacks = 0; }
    else {
      r.stacks = Math.min(g.maxStacks, Math.floor((t - r.graspSince) / g.stackIntervalTicks));
      if (r.stacks === g.maxStacks && !r.graspEmpowerUntil) r.graspEmpowerUntil = t + g.empoweredWindowTicks;
      if (r.graspEmpowerUntil && r.graspEmpowerUntil <= t) {
        r.graspEmpowerUntil = 0; r.stacks = 0;
        r.graspSince = t - r.graspLastCombat <= g.combatRefreshWindowTicks ? t : -1;
      }
    }
  }
  if (w) updateMinorRunes(w, h, t);
}
export function onRuneTakedown(h: Hero, t: number, w?: RiftWorld, victim?: Hero) {
  if (h.keystone === 'dark_harvest') h.rune!.readyAt = Math.min(h.rune!.readyAt, t + V.dark_harvest.cooldownOnTakedownTicks);
  if (w && victim) onMinorRuneTakedown(w, h, victim);
}
export function onRuneDeath(h: Hero, t: number) {
  const r = h.rune!;
  if (h.keystone === 'hail_of_blades' && r.activeUntil > t) r.readyAt = t + V.hail_of_blades.cooldownTicks;
  if (h.keystone !== 'dark_harvest') r.stacks = 0;
  r.stacksUntil = r.activeUntil = r.distanceRemainder = r.graspEmpowerUntil = r.resetStacks = 0;
  r.graspSince = r.target = -1;
  r.pendingConqueror = undefined;
  r.hitsByTarget?.clear();
  r.stormLog = undefined;
  const fx = h.runeFx;
  if (fx) { fx.hexStart = -1; fx.secondWindUntil = fx.biscuitUntil = fx.nimbusUntil = fx.shieldBashUntil = fx.boneUntil = 0; fx.guardDamage.length = 0; }
  refresh(h, t);
}
/** Ticks until Aery is back: outbound flight, ~2 s linger, then a return flight starting slow and gaining 10 speed per 51 units. */
function aeryAwayTicks(h: Hero, target: Unit, outbound: number) {
  const a = V.summon_aery, initial = a.returnSpeedInitial;
  let speed = h.level >= 11 ? initial['L11+'] : h.level >= 6 ? initial['L6-10'] : initial['L1-5'];
  let d = Math.sqrt(distance2(h.position, target.position)), ticks = 0;
  while (d > a.pickupRadius.radius) {
    const step = Math.min(a.returnAccel.perUnits, d - a.pickupRadius.radius);
    ticks += step * 20 / speed; d -= step; speed += a.returnAccel.speedGain;
  }
  return outbound + a.lingerTimeTicks + Math.ceil(ticks);
}
export function onRuneAid(w: RiftWorld, h: Hero, ally: Hero) {
  if (h === ally || h.side !== ally.side || !ally.hp) return;
  if (h.keystone === 'guardian') (h.rune!.guardUntil ??= Array(10).fill(0))[ally.index] = w.tick + V.guardian.targetedGuardDurationTicks;
  if (h.keystone !== 'summon_aery' || h.rune!.readyAt > w.tick) return;
  const a = V.summon_aery;
  h.rune!.readyAt = w.tick + aeryAwayTicks(h, ally, a.allyTravelTimeTicks);
  const amount = Math.round(milli(a.shieldMilli, h) + ratios(h, a.shieldBonusAdRatioBps, a.shieldApRatioBps));
  const origin = w.recorder ? { ...h.position } : undefined;
  w.later(a.allyTravelTimeTicks, () => {
    if (!ally.hp || !h.hp) return;
    const before = ally.shield;
    shield(w, h, ally, amount, a.shieldDurationTicks, 'aery', false, true);
    if (w.recorder && ally.shield > before) w.recordProc('summon_aery', h, ally, ally.shield - before, 'shield', origin);
  });
}
function nearbyAlly(w: RiftWorld, h: Hero) {
  let nearest: Hero | undefined, best = V.guardian.guardRadiusUnits ** 2;
  for (const ally of w.teams[h.side]) {
    if (ally === h || !ally.hp) continue;
    const d = distance2(h.position, ally.position);
    if (d <= best && (!nearest || d < best)) { nearest = ally; best = d; }
  }
  return nearest;
}
export function beforeRuneDamage(w: RiftWorld, victim: Hero) {
  const t = w.tick;
  if (victim.keystone === 'first_strike' && victim.rune!.readyAt <= t && victim.rune!.activeUntil <= t)
    victim.rune!.readyAt = t + at(V.first_strike.cooldownTicks, victim);
}
/**
 * Guardian: if a guarded hero would take the level threshold within 2.5 s (or lethal damage) from an enemy champion,
 * monster or turret, the Guardian and that hero are both shielded before the hit lands.
 */
export function guardianCheck(w: RiftWorld, victim: Hero, source: Unit | null, amount: number) {
  if (amount <= 0 || !source || source.side === victim.side ||
      (source.type !== 'hero' && source.type !== 'monster' && !(source.type === 'structure' && source.kind === 'turret'))) return;
  const team = w.teams[victim.side];
  if (!team.some(g => g.keystone === 'guardian')) return;
  const t = w.tick, total = recordGuardDamage(victim, t, amount);
  for (const g of team) {
    if (g.keystone !== 'guardian' || !g.hp || g.rune!.readyAt > t) continue;
    const partner = g === victim ? nearbyAlly(w, g) : victim;
    if (!partner) continue;
    const guarded = g === victim || distance2(g.position, victim.position) <= V.guardian.guardRadiusUnits ** 2 || (g.rune!.guardUntil?.[victim.index] ?? 0) > t;
    if (!guarded) continue;
    if (total < milli(V.guardian.damageThresholdMilli, g) && amount < victim.hp + victim.shield) continue;
    g.rune!.readyAt = t + at(V.guardian.cooldownTicks, g);
    const value = Math.round(milli(V.guardian.shieldMilli, g) + g.stats.abilityPower * V.guardian.shieldApRatioBps / 10000 + bonusHealth(g) * V.guardian.shieldBonusHpRatioBps / 10000);
    const ownShield = g.shield, allyShield = partner.shield;
    shield(w, g, g, value, V.guardian.shieldDurationTicks, 'guardian', false, true);
    shield(w, g, partner, value, V.guardian.shieldDurationTicks, 'guardian', false, true);
    if (w.recorder && g.shield > ownShield) w.recordProc('guardian', g, g, g.shield - ownShield, 'shield');
    if (w.recorder && partner.shield > allyShield) w.recordProc('guardian', g, partner, partner.shield - allyShield, 'shield');
    return;
  }
}
export interface GlacialZone { owner: Hero; center: Vec2; until: number; ends: Vec2[]; slowBps: number }
function inZone(z: GlacialZone, p: Vec2) {
  const reach = (V.glacial_augment.zoneWidthUnits / 2 + HERO_COLLISION_RADIUS) ** 2;
  for (const end of z.ends) if (segmentDistance2(p, z.center, end) <= reach) return true;
  return false;
}
export function inGlacialZone(w: RiftWorld, h: Hero, protectedAlly?: Hero) {
  return w.glacialZones.some(z => z.until > w.tick && z.owner.side !== h.side && z.owner !== protectedAlly && inZone(z, h.position));
}
/** Strongest Glacial Augment slow currently affecting a hero (0 when outside every zone). */
export function glacialSlowBps(w: RiftWorld, h: Hero) {
  let slow = 0;
  for (const z of w.glacialZones) if (z.until > w.tick && z.owner.side !== h.side && inZone(z, h.position)) slow = Math.max(slow, z.slowBps);
  return slow;
}
function immobilizeTicks(target: Hero, t: number) {
  return Math.max(0, Math.max(target.stunned, target.rooted, target.suppressed, target.airborneUntil, target.taunted) - t);
}
export function onImmobilize(w: RiftWorld, h: Hero, target: Unit) {
  if (!w.lolRules || target.type !== 'hero' || !target.hp || target.side === h.side) return;
  const r = h.rune!, t = w.tick;
  const duration = immobilizeTicks(target, t);
  onRuneImpair(w, h, target, t + duration);
  if (r.readyAt > t) return;
  if (h.keystone === 'aftershock') {
    const a = V.aftershock;
    r.readyAt = t + a.cooldownTicks; r.activeUntil = t + a.durationTicks; refresh(h, t);
    if (w.recorder) w.recordProc('aftershock_arm', h, h);
    const deaths = h.deaths;
    w.later(a.durationTicks, () => {
      if (!h.hp || h.deaths !== deaths) return;
      refresh(h, w.tick);
      const power = Math.round(milli(a.shockwaveDamageMilli, h) + bonusHealth(h) * a.shockwaveBonusHpRatioBps / 10000);
      if (w.recorder) w.emitVisual({ kind: 'combat_proc', proc: 'aftershock_burst', tick: w.tick, sourceSeat: h.seatId, position: h.position });
      for (const u of w.enemiesIn(h, h.position, a.radiusUnits)) {
        if (u.type === 'hero' || u.type === 'monster') w.procDamage('aftershock_burst', h, u, power, 'magic');
      }
    });
  } else if (h.keystone === 'glacial_augment') {
    const g = V.glacial_augment;
    r.readyAt = t + g.cooldownTicks;
    const reach = g.zoneRadiusUnits, center = { ...target.position };
    const toward = (p: Vec2): Vec2 => {
      const dx = p.x - center.x, dy = p.y - center.y, d = Math.max(1, Math.sqrt(dx * dx + dy * dy));
      return { x: Math.round(center.x + dx * reach / d), y: Math.round(center.y + dy * reach / d) };
    };
    // Three rays toward you and the nearest other allied champions within ray length (700 long, 80 wide).
    const others = w.teams[h.side].filter(a => a !== h && a.hp && distance2(a.position, center) <= reach ** 2)
      .sort((a, b) => distance2(a.position, center) - distance2(b.position, center) || a.index - b.index).slice(0, g.rays - 1);
    const ends = [h, ...others].map(u => toward(u.position));
    const slowBps = g.slowBaseBps + Math.floor(bonusAD(h) * g.slowPer100BonusAdBps / 100) + Math.floor(h.stats.abilityPower * g.slowPer100ApBps / 100) +
      Math.floor((h.items.healShieldPowerBps ?? 0) * g.slowPer10HspBps / 1000);
    const life = g.zoneDurationBaseTicks + Math.round(duration * g.zoneDurationImmobilizeRatioBps / 10000);
    const zone: GlacialZone = { owner: h, center, until: t + life, ends, slowBps };
    w.glacialZones.push(zone);
    if (w.recorder) w.recordProc('glacial_augment', h, target);
    w.later(life, () => { const i = w.glacialZones.indexOf(zone); if (i >= 0) w.glacialZones.splice(i, 1); });
  }
}
/** Electrocute counts distinct stack sources against one champion inside a non-refreshing window. */
function tripleHit(r: KeystoneState, target: Hero, t: number, span: number) {
  const byTarget = r.hitsByTarget ??= new Map();
  let hits = byTarget.get(target.index);
  if (!hits) { hits = []; byTarget.set(target.index, hits); }
  while (hits.length && hits[0]! + span < t) hits.shift();
  hits.push(t);
  r.stacks = hits.length; r.stacksUntil = t + span + 1;
  if (hits.length < 3) return false;
  byTarget.clear(); r.stacks = r.stacksUntil = 0;
  return true;
}
/** Subsequent missiles or pulses of a single cast share credit, including a cast with several targets. */
function independentSpell(token: CastToken | undefined, target: Hero) {
  if (!token) return true;
  const root = token.credit ?? token, bit = 1 << target.index;
  if ((root.keystoneTargets ?? 0) & bit) return false;
  root.keystoneTargets = (root.keystoneTargets ?? 0) | bit;
  return true;
}
/** Conqueror: non-attack damage grants 2 stacks up to once every 4 seconds per cast instance. */
function conquerorCast(r: KeystoneState, token: CastToken | undefined, t: number) {
  const lock = V.conqueror.perCastInstanceLockoutTicks;
  if (!token) { if (t - r.conquerorEffectAt < lock) return false; r.conquerorEffectAt = t; return true; }
  const root = token.credit ?? token;
  if (root.conquerorAt !== undefined && t - root.conquerorAt < lock) return false;
  root.conquerorAt = t;
  return true;
}
// A single impact can include an empowered attack, a champion hook and several damage types.
// Its own new adaptive power is available only after all those parts have resolved.
export function beginConquerorImpact(h: Hero) {
  if (h.keystone !== 'conqueror' || h.rune!.pendingConqueror !== undefined) return false;
  h.rune!.pendingConqueror = 0;
  return true;
}
function gainConqueror(h: Hero, count: number, t: number) {
  const r = h.rune!;
  r.stacks = Math.min(V.conqueror.maxStacks, (r.stacksUntil > t ? r.stacks : 0) + count);
  r.stacksUntil = t + V.conqueror.stackDurationTicks;
  refresh(h, t);
}
export function finishConquerorImpact(h: Hero, t: number) {
  const count = h.rune!.pendingConqueror;
  h.rune!.pendingConqueror = undefined;
  if (count && h.hp) gainConqueror(h, count, t);
}
/** Outgoing damage multiplier against a champion from Press the Attack and minor runes (smite and deferred damage excluded by caller). */
export function runeDamageAmp(w: RiftWorld, h: Hero, target: Unit, cast?: CastToken) {
  if (target.type !== 'hero' || target.side === h.side) return 1;
  let amp = minorRuneDamageAmp(h, target, cast);
  if (h.keystone === 'press_the_attack' && h.rune!.activeUntil > w.tick) amp *= 1 + V.press_the_attack.damageAmpBps / 10000;
  return amp;
}
/** Champion combat (either direction) keeps Press the Attack's amplification alive until 5 s after combat ends. */
export function runeChampionCombat(a: Hero, b: Hero, t: number) {
  for (const h of [a, b]) if (h.keystone === 'press_the_attack' && h.rune!.activeUntil > t)
    h.rune!.activeUntil = Math.max(h.rune!.activeUntil, t + V.press_the_attack.ampLingerAfterCombatTicks);
}
/** Burn duration by ability-damage form (Deathfire Touch); unit-targeted or single-hit spells count as spell damage. */
function deathfireTicks(hit: Hit, token: CastToken | undefined, pet: boolean) {
  const d = V.deathfire_touch.durationByFormTicks;
  if (pet) return d.pet;
  if (hit === 'spell') { const root = token?.credit ?? token; return root?.unitTarget || root?.maxHits === 1 ? d.spell : d.area; }
  return hit === 'effect' ? d.persistent : 0;
}
function applyDeathfire(w: RiftWorld, h: Hero, target: Hero, ticks: number) {
  if (!ticks) return;
  const t = w.tick, burns = target.runeBurns ??= [];
  const burn = burns.find(b => b.source === h);
  // V26.15: a shorter application no longer overwrites a longer remaining burn.
  if (burn && burn.until >= t) burn.until = Math.max(burn.until, t + ticks);
  else if (burn) { burn.start = t; burn.until = t + ticks; burn.next = t + V.deathfire_touch.tickIntervalTicks; }
  else burns.push({ source: h, start: t, until: t + ticks, next: t + V.deathfire_touch.tickIntervalTicks });
}
/** Deathfire Touch burn ticks every 0.5 s; after lingering 3 s on the target the damage is increased by 75%. */
export function advanceRuneBurns(w: RiftWorld, h: Hero) {
  const burns = h.runeBurns; if (!burns?.length || !h.hp) return;
  const t = w.tick, d = V.deathfire_touch;
  for (let i = 0; i < burns.length; i++) {
    const b = burns[i]!;
    if (t < b.next || b.next > b.until) continue;
    b.next += d.tickIntervalTicks;
    const amplified = t - b.start >= d.lingerThresholdTicks;
    const base = milli(d.damagePerTickMilli, b.source) + ratios(b.source, d.bonusAdRatioPerTickBps, d.apRatioPerTickBps);
    w.damage(b.source, h, Math.round(base * (amplified ? 10000 + d.lingerAmpBps : 10000) / 10000), 'magic', 'proc');
    if (!h.hp) break;
  }
  if (h.hp) h.runeBurns = burns.filter(b => b.next <= b.until);
}
/** Stormraider's Surge tracks post-mitigation damage per enemy champion inside the 3 s window. */
function stormraider(w: RiftWorld, h: Hero, target: Hero, dealt: number) {
  const r = h.rune!, t = w.tick, s = V.stormraiders_surge;
  if (r.readyAt > t || dealt <= 0) return;
  const logs = r.stormLog ??= Array.from({ length: 10 }, () => []);
  const log = logs[target.index]!;
  while (log.length && log[0]! + s.windowTicks <= t) log.splice(0, 2);
  log.push(t, dealt);
  let sum = 0;
  for (let i = 1; i < log.length; i += 2) sum += log[i]!;
  if (sum * 10000 < target.maxHp * s.damageThresholdBps) return;
  if (w.recorder) w.recordProc('phase_rush', h, h);
  r.stormLog = undefined;
  r.readyAt = t + at(s.cooldownTicks, h); r.activeUntil = t + s.durationTicks; refresh(h, t);
}
function arcaneComet(w: RiftWorld, h: Hero, target: Hero) {
  const r = h.rune!, c = V.arcane_comet, t = w.tick;
  if (r.readyAt > t) return;
  const center = { ...target.position };
  const origin = w.recorder ? { ...h.position } : undefined;
  const travelled = Math.min(c.distanceBonus.maxDistance, Math.sqrt(distance2(h.position, center)));
  const bonusBps = Math.min(c.distanceBonus.maxBonusBps, Math.floor(travelled * 1000 / c.distanceBonus.stepUnitsMilli) * c.distanceBonus.stepPct * 100);
  const type = variable(h, c.bonusAdRatioBps, c.apRatioBps);
  const power = Math.round((at(c.damage, h) + ratios(h, c.bonusAdRatioBps, c.apRatioBps)) * (10000 + bonusBps) / 10000);
  r.readyAt = t + at(c.cooldownTicks, h);
  w.later(c.landDelayTicks, () => {
    if (w.recorder && origin) w.emitVisual({ kind: 'combat_proc', proc: 'arcane_comet', tick: w.tick, sourceSeat: h.seatId, origin, position: center });
    for (const u of w.enemiesIn(h, center, c.radiusUnits)) if (distance2(u.position, center) <= c.radiusUnits ** 2) w.procDamage('arcane_comet', h, u, power, type, origin);
  });
}
function darkHarvest(w: RiftWorld, h: Hero, target: Hero, healthBefore: number, dealt: number) {
  const r = h.rune!, d = V.dark_harvest, t = w.tick;
  if (r.readyAt > t || healthBefore * 10000 >= target.maxHp * d.healthThresholdBps || dealt < d.minDamageToTrigger) return;
  r.readyAt = t + d.cooldownTicks;
  w.procDamage('dark_harvest', h, target, Math.round(d.baseDamage + d.damagePerSoul * r.stacks + ratios(h, d.bonusAdRatioBps, d.apRatioBps)), adaptive(h));
  const deaths = h.deaths;
  w.later(d.soulDelayTicks, () => { if (h.deaths === deaths) h.rune!.stacks++; });
}
/** Dark Harvest also reaps a soul while off cooldown when credited with a champion killed by a minion, monster or turret. */
export function darkHarvestCredit(w: RiftWorld, killer: Hero | null, source: Unit | null) {
  if (killer?.keystone === 'dark_harvest' && source && source.type !== 'hero' && source.type !== 'summon' && killer.rune!.readyAt <= w.tick) killer.rune!.stacks++;
}
/** Pet damage triggers (Arcane Comet, Deathfire Touch, Dark Harvest) for champion-owned summons. */
export function onRunePetHit(w: RiftWorld, h: Hero, target: Unit, dealt: number, healthBefore: number) {
  if (target.type !== 'hero' || target.side === h.side || !h.hp) return;
  if (h.keystone === 'arcane_comet' && dealt > 0) arcaneComet(w, h, target);
  else if (h.keystone === 'deathfire_touch' && dealt > 0) applyDeathfire(w, h, target, deathfireTicks('effect', undefined, true));
  else if (h.keystone === 'dark_harvest') darkHarvest(w, h, target, healthBefore, dealt);
}
/** Hail of Blades: attack resets grant one more empowered attack, up to 2 times per activation. */
export function onRuneAttackReset(h: Hero, t: number) {
  const r = h.rune;
  if (h.keystone === 'hail_of_blades' && r && r.activeUntil > t && r.resetStacks < V.hail_of_blades.extraStacksFromResets) { r.stacks++; r.resetStacks++; }
}
export function onRuneHit(w: RiftWorld, h: Hero, target: Unit, hit: Hit, dealt: number, healthBefore: number, token?: CastToken) {
  const t = w.tick, r = h.rune!, attack = hit === 'attack', spell = hit === 'spell';
  onMinorRuneHit(w, h, target, hit, dealt, token);
  if (attack && h.keystone === 'fleet_footwork') {
    const f = V.fleet_footwork;
    if (r.stacks >= f.maxCharges) {
      const amount = milli(pick(f.healMilli, h), h) + ratios(h, pick(f.healBonusAdRatioBps, h), pick(f.healApRatioBps, h));
      const before = h.hp;
      heal(w, h, h, Math.round(target.type === 'minion' ? amount * f.minionHealEffectivenessBps / 10000 : amount));
      if (w.recorder) w.recordProc('fleet_footwork', h, h, h.hp - before, 'heal');
      r.stacks = r.distanceRemainder = 0; r.activeUntil = t + f.moveSpeedDurationTicks; refresh(h, t);
    } else r.stacks = Math.min(f.maxCharges, r.stacks + f.chargesPerAttack);
  }
  if (target.type !== 'hero' || target.side === h.side) return;
  if (h.keystone === 'first_strike') {
    const f = V.first_strike, opening = r.activeUntil <= t;
    if (opening) {
      if (r.readyAt > t) return;
      r.activeUntil = t + f.durationTicks; r.readyAt = t + at(f.cooldownTicks, h); r.goldRemainder = 0;
      grantGold(h, f.gold);
    }
    const extra = w.procDamage('first_strike', h, target, Math.round(dealt * f.bonusTrueDamageBps / 10000), 'true');
    if (w.recorder && opening && extra === 0) w.recordProc('first_strike', h, target);
    r.goldRemainder += extra * pick(f.goldFromDamageBps, h);
    grantGold(h, Math.floor(r.goldRemainder / 10000)); r.goldRemainder %= 10000;
    return;
  }
  if (h.keystone === 'dark_harvest') { darkHarvest(w, h, target, healthBefore, dealt); return; }
  if (h.keystone === 'conqueror' && r.stacks === V.conqueror.maxStacks && r.stacksUntil > t)
    heal(w, h, h, Math.round(dealt * pick(V.conqueror.maxStackHealBps, h) / 10000));
  if (h.keystone === 'stormraiders_surge') { stormraider(w, h, target, dealt); return; }
  if (h.keystone === 'deathfire_touch') { if (dealt > 0) applyDeathfire(w, h, target, deathfireTicks(hit, token, false)); return; }
  if (!attack && !spell && hit !== 'effect') return;
  switch (h.keystone) {
    case 'press_the_attack': {
      const p = V.press_the_attack;
      if (!attack || r.readyAt > t) return;
      if (r.target !== target.index || r.stacksUntil <= t) { r.stacks = 0; r.target = target.index; }
      // Keep the oldest two hits so a slowly refreshed pair cannot extend the four-second window.
      if (r.stacks === 2 && r.firstHit + p.stackDurationTicks < t) { r.firstHit = r.secondHit; r.stacks = 1; }
      if (!r.stacks) r.firstHit = t;
      r.secondHit = t; r.stacksUntil = t + p.stackDurationTicks + 1;
      if (++r.stacks === p.maxStacks) {
        r.stacks = r.stacksUntil = 0; r.readyAt = t + p.cooldownTicks; r.activeUntil = t + p.ampLingerAfterCombatTicks;
        w.procDamage('press_the_attack', h, target, Math.round(milli(p.procDamageMilli, h)), adaptive(h));
      }
      break;
    }
    case 'lethal_tempo': {
      const l = V.lethal_tempo;
      if (!attack) return;
      r.stacks = Math.min(l.maxStacks, r.stacks + 1); r.stacksUntil = t + l.stackDurationTicks;
      refresh(h, t);
      if (r.stacks === l.maxStacks) {
        const ratio = h.spec.attackSpeedRatioPerThousandTicks ?? h.spec.baseStats.attacksPerThousandTicks;
        const bonusAsBps = Math.max(0, Math.round((h.stats.attacksPerThousandTicks - h.spec.baseStats.attacksPerThousandTicks) * 10000 / Math.max(1, ratio)));
        w.procDamage('lethal_tempo', h, target, Math.round(milli(pick(l.boltDamageMilli, h), h) * (10000 + bonusAsBps * l.boltBonusAsScalingBps) / 10000), adaptive(h));
      }
      break;
    }
    case 'conqueror': {
      if (!attack && (!conquerorCast(r, token, t) || (spell && !independentSpell(token, target)))) return;
      const count = attack ? pick(V.conqueror.stacksPerAttack, h) : V.conqueror.stacksPerOtherDamage;
      if (r.pendingConqueror !== undefined) r.pendingConqueror += count;
      else gainConqueror(h, count, t);
      break;
    }
    case 'electrocute': {
      const e = V.electrocute;
      if (r.readyAt > t || (!attack && !independentSpell(token, target)) || !tripleHit(r, target, t, e.windowTicks)) return;
      r.readyAt = t + e.cooldownTicks;
      const power = Math.round(at(e.damage, h) + ratios(h, e.bonusAdRatioBps, e.apRatioBps)), type = variable(h, e.bonusAdRatioBps, e.apRatioBps);
      w.later(e.delayTicks, () => { if (target.hp) w.procDamage('electrocute', h, target, power, type); });
      break;
    }
    case 'hail_of_blades': {
      const b = V.hail_of_blades;
      if (!attack) return;
      if (r.activeUntil <= t) {
        if (r.readyAt > t) return;
        const speed = h.stats.attacksPerThousandTicks;
        // The triggering attack benefits, then two more stacks (2 + trigger = 3 empowered attacks).
        r.stacks = b.stacksOnWindup; r.resetStacks = 0; r.activeUntil = t + b.durationTicks; refresh(h, t);
        if (h.nextAttack > t) h.nextAttack = t + Math.ceil((h.nextAttack - t) * speed / h.stats.attacksPerThousandTicks);
      } else {
        r.activeUntil = t + b.durationTicks;
        if (--r.stacks <= 0) { r.activeUntil = 0; r.readyAt = t + b.cooldownTicks; refresh(h, t); }
      }
      w.procDamage('hail_of_blades', h, target, Math.round(milli(b.trueDamageMilli, h) + ratios(h, b.trueDamageBonusAdRatioBps, b.trueDamageApRatioBps)), 'true');
      break;
    }
    case 'summon_aery': {
      const a = V.summon_aery;
      if (r.readyAt > t || dealt <= 0) return;
      r.readyAt = t + aeryAwayTicks(h, target, a.pounceTimeTicks);
      const power = Math.round(milli(a.damageMilli, h) + ratios(h, a.damageBonusAdRatioBps, a.damageApRatioBps)), type = adaptive(h);
      const origin = w.recorder ? { ...h.position } : undefined;
      w.later(a.pounceTimeTicks, () => { if (target.hp) w.procDamage('summon_aery', h, target, power, type, origin); });
      break;
    }
    case 'arcane_comet':
      if (spell && dealt > 0) arcaneComet(w, h, target);
      break;
    case 'grasp_of_the_undying': {
      const g = V.grasp_of_the_undying;
      if (!attack || r.stacks < g.maxStacks) return;
      r.stacks = 0; r.graspEmpowerUntil = 0; r.graspSince = t; r.graspLastCombat = t;
      w.procDamage('grasp_of_the_undying', h, target, Math.round(h.maxHp * pick(g.damageMaxHpBps, h) / 10000), 'magic');
      const bonus = pick(g.permanentHealth, h);
      h.bonusPermHp += bonus; refresh(h, t);
      heal(w, h, h, Math.round(h.maxHp * pick(g.healMaxHpBps, h) / 10000));
      break;
    }
  }
}
export function spellbookSwap(w: RiftWorld, h: Hero, swap: NonNullable<TickAction['spellbookSwap']>) {
  const t = w.tick, r = h.rune!, u = V.unsealed_spellbook;
  if (!h.lolRules || h.keystone !== 'unsealed_spellbook' || t < u.firstSwapTicks || r.swapReadyAt > t || h.teleportAt ||
      t - Math.max(h.lastDamage, h.lastAttack, h.lastCombat) < u.outOfCombatTicks || h.summoners.some(s => s.spell === swap.spell)) return;
  // You must swap to 3 different summoner spells before returning to one you already used.
  const order = r.swapOrder ??= [];
  if (order.slice(-(u.distinctBeforeReuse - 1)).includes(swap.spell)) return;
  const index = swap.slot === 'SUMMONER_1' ? 0 : 1, slot = h.summoners[index];
  const originals = r.originals ??= {};
  // Neither slot may borrow a spell that is currently stored as an original on either slot.
  if (originals[0]?.spell === swap.spell || originals[1]?.spell === swap.spell) return;
  originals[index] ??= { spell: slot.spell, readyAt: t + slot.cooldownTicks };
  slot.spell = swap.spell; slot.cooldownTicks = u.selectCooldownTicks;
  const history = r.swapHistory ??= new Set();
  history.add(swap.spell); order.push(swap.spell); r.swapCount++;
  const ticks = u.swapCooldown.ticks;
  r.swapReadyAt = t + ticks[Math.min(ticks.length - 1, history.size)]!;
}
/** Damage of a Smite borrowed through Unsealed Spellbook: 600 for the first two swaps, 1000 from the third swap on. */
export function spellbookSmiteDamage(h: Hero): number | undefined {
  const r = h.rune;
  if (h.keystone !== 'unsealed_spellbook' || !r?.originals || !h.summoners.some(s => s.spell === 'smite') ||
      (r.originals[0]?.spell !== undefined && h.summoners[0].spell !== 'smite' && h.summoners[1].spell !== 'smite')) return undefined;
  const borrowed = ([0, 1] as const).some(i => r.originals![i] && h.summoners[i].spell === 'smite');
  if (!borrowed) return undefined;
  const dmg = V.unsealed_spellbook.swappedSmiteDamage;
  return dmg[Math.min(dmg.length, Math.max(1, r.swapCount)) - 1];
}
export function restoreSpellbookSlot(h: Hero, index: 0 | 1, t: number) {
  const originals = h.rune!.originals, original = originals?.[index];
  if (!original) return;
  // Using the borrowed spell returns the slot with a 10 s cooldown (or the original spell's longer remaining cooldown).
  h.summoners[index] = { spell: original.spell, cooldownTicks: Math.max(V.unsealed_spellbook.useSlotCooldownTicks, original.readyAt - t) };
  delete originals![index];
}
