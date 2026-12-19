// LoL V26.24 minor runes, stat shards and the supporting mechanisms they need (wiki-sourced numbers live in
// @arena/protocol RUNE_VALUES / SHARD_VALUES). Keystones stay in keystones.ts; this module is called from
// keystones.ts, entities.ts (stat refresh), combat.ts (damage / heal / takedown hooks), shop.ts and world.ts.
// Approximations are listed in docs/runes-v26.md ("近似清单"); each is also commented where it is implemented.
import {
  LANES, MAP_SIZE, RANGED_ATTACK_MIN_RANGE, RIFT_MAP_SPEC, RUNE_VALUES as V, SHARD_VALUES as S,
  defaultRunePage, normalizeLegacyKeystone, pointInPolygon, resolveItemSpec, resolveRunePage, roleOf, runePageRunes, substituteRunePage,
} from '@arena/protocol';
import type { ItemId, LolChampionSpec, RuneId, RunePage, RuneStates, SeatId, ShardId, SkillSlot, Vec2 } from '@arena/protocol';
import { heal } from './combat.js';
import type { Hit } from './combat.js';
import { baseAttackDamage, baseHealthAtLevel, grantGold, refresh } from './entities.js';
import type { CastToken, Deployable, Hero, Unit } from './entities.js';
import { distance2, segmentDistance2 } from './navigation.js';
import type { RiftWorld } from './world.js';

type Assignment = { readonly championId: string; readonly summonerSpells: readonly string[]; readonly keystone?: string; readonly runes?: unknown };

export interface RuneBurn { source: Hero; start: number; until: number; next: number }
export interface RuneFx {
  readonly runes: ReadonlySet<RuneId>;
  readonly shards: readonly ShardId[];
  legendPoints: number; bounty: number; mementos: number;
  manaflowMana: number; manaflowReadyAt: number;
  pomReadyAt: number; cheapReadyAt: number; tasteReadyAt: number; suddenUntil: number; suddenReadyAt: number;
  scorchReadyAt: number; fontReadyAt: number; sixthReadyAt: number;
  boneReadyAt: number; boneUntil: number; boneSource: number; boneHits: number;
  secondWindUntil: number; secondWindRemainder: number;
  shieldBashUntil: number; shieldBashShield: number;
  unflinchingUntil: number; overgrowthKills: number;
  demolishStacks: number; demolishTurret: number; demolishReadyAt: number; demolishLast: number;
  footwearAt: number; footwearDone: number;
  biscuits: number; biscuitUntil: number; biscuitTotal: number; biscuitRemainder: number;
  tonics: number; forceUntil: number; avariceUntil: number;
  nimbusUntil: number; nimbusBps: number;
  approachBps: number; approachMarks: number[];
  waterUntil: number; signature: number;
  hexStart: number; hexReadyAt: number; hexBoostUntil: number;
  wasDashing: number; wasStealthed: number;
  guardDamage: number[];
  cashBack: number;
}

const ranged = (h: Hero) => (h.spec.slug === 'gnar' ? h.stats.attackRange : h.spec.baseStats.attackRange) >= RANGED_ATTACK_MIN_RANGE;
const lvl = (h: Hero) => Math.max(1, Math.min(18, h.level));
const at = (table: readonly number[], h: Hero) => table[lvl(h) - 1]!;
const bonusAD = (h: Hero) => Math.max(0, h.stats.attackDamage - baseAttackDamage(h));
const bonusAP = (h: Hero) => Math.max(0, h.stats.abilityPower - h.spec.baseStats.abilityPower - h.spec.growthPerLevel.abilityPower * (h.level - 1));
const bonusHealth = (h: Hero) => Math.max(0, h.maxHp - baseHealthAtLevel(h));
const pick = <A, B = A>(pair: { readonly melee: A; readonly ranged: B }, h: Hero): A | B => ranged(h) ? pair.ranged : pair.melee;
export const has = (h: Hero, id: RuneId) => !!h.runeFx?.runes.has(id);
/** Adaptive damage/stat: AP when bonus AP exceeds bonus AD, otherwise AD (wiki: "Defaults to the first listed", AD). */
export const prefersAP = (h: Hero) => bonusAP(h) > bonusAD(h);

// ---------- Page selection & substitutions ----------
const IMMOBILIZE = /"kind":"(stun|suppress)"|"(rootTicks|stunTicks|knockupTicks|pathKnockupTicks|pullTicks|knockbackTicks|wallSlamStunTicks)":[1-9]|"controlKind":"root"/;
/** Kit-text heuristic for "champion has immobilizing effects" (custom-hook champions are assumed to have one). */
export function championHasImmobilize(spec: LolChampionSpec): boolean {
  if (spec.slug === 'yorick') return false;
  return IMMOBILIZE.test(JSON.stringify(spec.kit)) || !!spec.hookId;
}
export function initialRunePage(spec: LolChampionSpec, assignment: Assignment, seatId: SeatId) {
  const keystone = normalizeLegacyKeystone(assignment.keystone ?? (assignment.runes as RunePage | undefined)?.keystone ?? 'conqueror') as RunePage['keystone'];
  const hints = { ranged: spec.baseStats.attackRange >= RANGED_ATTACK_MIN_RANGE, magicDamage: spec.class === 'Mage' };
  const page = assignment.runes ? resolveRunePage(assignment.runes, keystone, roleOf(seatId), hints) : defaultRunePage(keystone, roleOf(seatId), hints);
  const resource = spec.resourceType ?? 'mana';
  return substituteRunePage(page, {
    championId: spec.slug, hasMana: resource === 'mana' || (resource === 'ammo' && spec.baseStats.mana > 4), hasEnergy: resource === 'energy',
    hasImmobilize: championHasImmobilize(spec), hasFlash: assignment.summonerSpells.includes('flash'),
  });
}
export function createRuneFx(page: RunePage): RuneFx {
  return { runes: new Set(runePageRunes(page)), shards: [...page.shards],
    legendPoints: 0, bounty: 0, mementos: 0, manaflowMana: 0, manaflowReadyAt: 0,
    pomReadyAt: 0, cheapReadyAt: 0, tasteReadyAt: 0, suddenUntil: 0, suddenReadyAt: 0, scorchReadyAt: 0, fontReadyAt: 0, sixthReadyAt: 0,
    boneReadyAt: 0, boneUntil: 0, boneSource: -1, boneHits: 0, secondWindUntil: 0, secondWindRemainder: 0,
    shieldBashUntil: 0, shieldBashShield: 0, unflinchingUntil: 0, overgrowthKills: 0,
    demolishStacks: 0, demolishTurret: -1, demolishReadyAt: 0, demolishLast: -1000,
    footwearAt: V.magical_footwear.deliveryTimeTicks, footwearDone: 0,
    biscuits: 0, biscuitUntil: 0, biscuitTotal: 0, biscuitRemainder: 0, tonics: 0, forceUntil: 0, avariceUntil: 0,
    nimbusUntil: 0, nimbusBps: 0, approachBps: 0, approachMarks: Array(10).fill(0), waterUntil: 0, signature: -1,
    hexStart: -1, hexReadyAt: 0, hexBoostUntil: 0, wasDashing: 0, wasStealthed: 0, guardDamage: [], cashBack: 0 };
}
export function hashRuneFx(fx: RuneFx, mix: (n: number) => void, label: (s: string) => void) {
  for (const id of [...fx.runes].sort()) label(id);
  for (const s of fx.shards) label(s);
  for (const n of [fx.legendPoints, fx.bounty, fx.mementos, fx.manaflowMana, fx.manaflowReadyAt, fx.pomReadyAt, fx.cheapReadyAt, fx.tasteReadyAt,
    fx.suddenUntil, fx.suddenReadyAt, fx.scorchReadyAt, fx.fontReadyAt, fx.sixthReadyAt, fx.boneReadyAt, fx.boneUntil, fx.boneSource, fx.boneHits,
    fx.secondWindUntil, fx.secondWindRemainder, fx.shieldBashUntil, fx.shieldBashShield, fx.unflinchingUntil, fx.overgrowthKills,
    fx.demolishStacks, fx.demolishTurret, fx.demolishReadyAt, fx.demolishLast, fx.footwearAt, fx.footwearDone, fx.biscuits, fx.biscuitUntil,
    fx.biscuitTotal, fx.biscuitRemainder, fx.tonics, fx.forceUntil, fx.avariceUntil, fx.nimbusUntil, fx.nimbusBps, fx.approachBps,
    fx.waterUntil, fx.signature, fx.hexStart, fx.hexReadyAt, fx.hexBoostUntil, fx.wasDashing, fx.wasStealthed, fx.cashBack,
    ...fx.approachMarks, fx.guardDamage.length, ...fx.guardDamage]) mix(n);
}

// ---------- Map regions (derived from RIFT_MAP_SPEC, single source of truth) ----------
export function inRiver(p: Vec2) { return pointInPolygon(p, RIFT_MAP_SPEC.river.polygon); }
function onLane(p: Vec2) {
  for (const lane of LANES) {
    const { waypoints, width } = RIFT_MAP_SPEC.lanes[lane];
    for (let i = 1; i < waypoints.length; i++) if (segmentDistance2(p, waypoints[i - 1]!, waypoints[i]!) <= (width / 2) ** 2) return true;
  }
  return false;
}
/** Jungle owned by a side: off-lane, out of river and bases, on that side of the river diagonal (blue: x + y < map size). */
export function jungleSideAt(p: Vec2): 'blue' | 'red' | null {
  if (inRiver(p) || onLane(p) || pointInPolygon(p, RIFT_MAP_SPEC.bases.blue.highland.polygon) || pointInPolygon(p, RIFT_MAP_SPEC.bases.red.highland.polygon)) return null;
  return p.x + p.y < MAP_SIZE ? 'blue' : 'red';
}

// ---------- Stats ----------
export interface RuneStatAcc { apMilli: number; flatMs: number; pctMsBps: number }
const legendStacks = (fx: RuneFx, cap: number) => Math.min(cap, Math.floor(fx.legendPoints / V.legend_alacrity.legendPointsPerStack));
const bountyStacks = (fx: RuneFx) => { let n = 0; for (let b = fx.bounty; b; b &= b - 1) n++; return Math.min(5, n); };
const gatheringM = (t: number) => 1 + Math.floor(t / V.gathering_storm.intervalTicks);
function jackStacks(h: Hero) {
  let n = 0;
  for (const key of Object.keys(h.items).sort()) if ((h.items as Record<string, number | undefined>)[key]! > 0) n++;
  return Math.min(V.jack_of_all_trades.maxStacks, n);
}
function ccNow(h: Hero, t: number) {
  return Math.max(h.stunned, h.rooted, h.silenced, h.suppressed, h.taunted, h.blinded, h.polymorphed, h.airborneUntil) > t || (h.slow > t && h.slowBps > 0);
}
/** Minor rune + shard stat contributions; adaptive force accumulates in AP-units (AD = 0.6x) and is resolved by the caller. */
export function applyMinorRuneStats(h: Hero, t: number, acc: RuneStatAcc) {
  const fx = h.runeFx; if (!fx) return;
  const s = h.stats;
  for (const shard of fx.shards) switch (shard) {
    case 'adaptive_force': acc.apMilli += S.offense_adaptive_force.apMilli; break;
    case 'move_speed': acc.pctMsBps += S.flex_move_speed.valueBps; break;
    case 'health_scaling': s.health += at(S.flex_health_scaling.healthByLevel, h); break;
    case 'health': s.health += S.defense_health.value; break;
  }
  const r = fx.runes;
  if (r.has('absolute_focus') && h.hp * 10000 > h.maxHp * V.absolute_focus.healthThresholdBps) acc.apMilli += at(V.absolute_focus.adaptiveAPMilli, h);
  if (r.has('waterwalking')) {
    if (inRiver(h.position)) acc.apMilli += at(V.waterwalking.adaptiveAP, h) * 1000;
    // Leaving the river keeps the flat bonus for the 1 s decay window instead of decaying it continuously (approximation).
    if (fx.waterUntil > t) acc.flatMs += V.waterwalking.flatMs;
  }
  if (r.has('gathering_storm')) { const m = gatheringM(t); acc.apMilli += 4000 * m * (m - 1); }
  if (r.has('conditioning') && t >= V.conditioning.activationTimeTicks) {
    s.armor += V.conditioning.flatArmor; s.magicResist += V.conditioning.flatMr;
    s.armor += Math.round(s.armor * V.conditioning.totalResistAmpBps / 10000);
    s.magicResist += Math.round(s.magicResist * V.conditioning.totalResistAmpBps / 10000);
  }
  if (r.has('legend_bloodline') && legendStacks(fx, V.legend_bloodline.maxStacks) === V.legend_bloodline.maxStacks) s.health += V.legend_bloodline.maxStackBonusHealth;
  if (r.has('jack_of_all_trades')) {
    const n = jackStacks(h);
    if (n >= 10) acc.apMilli += V.jack_of_all_trades.adaptiveAt10.AP * 1000; else if (n >= 5) acc.apMilli += V.jack_of_all_trades.adaptiveAt5.AP * 1000;
  }
  if (r.has('overgrowth')) {
    const stacks = Math.floor(fx.overgrowthKills / V.overgrowth.unitsPerStack);
    s.health += stacks * V.overgrowth.healthPerStack;
    if (stacks >= V.overgrowth.thresholdStacks) s.health += Math.round(s.health * V.overgrowth.healthAmpBps / 10000);
  }
  s.health += fx.biscuits * V.biscuit_delivery.maxHealthPerBiscuit;
  if (r.has('relentless_hunter') && t - Math.max(h.lastCombat, h.lastDamage, h.lastAttack) >= V.relentless_hunter.outOfCombatAfterTicks)
    acc.flatMs += bountyStacks(fx) * V.relentless_hunter.flatMsPerStack;
  if (r.has('magical_footwear') && h.inventory.some(i => i && isBoot(i.itemId))) acc.flatMs += V.magical_footwear.bootsFlatMs;
  if (fx.unflinchingUntil > t) { s.armor += V.unflinching.armor; s.magicResist += V.unflinching.mr; }
  if (fx.forceUntil > t) acc.apMilli += V.triple_tonic.force.AP * 1000;
  if (r.has('manaflow_band')) s.mana += fx.manaflowMana;
  if (r.has('celerity')) acc.pctMsBps += V.celerity.bonusMsBps;
  if (fx.approachBps) acc.pctMsBps += fx.approachBps;
  if (fx.nimbusUntil > t) acc.pctMsBps += Math.round(fx.nimbusBps * (fx.nimbusUntil - t) / V.nimbus_cloak.decayDurationTicks);
  if (fx.hexBoostUntil > t) acc.pctMsBps += V.hextech_flashtraption.recastMoveSpeedBps;
}
/** Celerity amplifies every flat and percent movement-speed bonus by 7% (applied after all other bonuses are known). */
export function celerityAmplify(h: Hero, acc: RuneStatAcc) {
  if (!has(h, 'celerity')) return;
  const eff = V.celerity.msEffectivenessBps;
  acc.flatMs += Math.round((acc.flatMs + (h.items.moveSpeed ?? 0)) * eff / 10000);
  acc.pctMsBps += Math.round(acc.pctMsBps * eff / 10000);
}
export function runeMinorAttackSpeedBps(h: Hero): number {
  const fx = h.runeFx; if (!fx) return 0;
  let bps = 0;
  for (const shard of fx.shards) if (shard === 'attack_speed') bps += S.offense_attack_speed.valueBps;
  if (fx.runes.has('legend_alacrity')) bps += V.legend_alacrity.baseAttackSpeedBps + legendStacks(fx, V.legend_alacrity.maxStacks) * V.legend_alacrity.attackSpeedPerStackBps;
  return bps;
}
export function runeLifeStealBps(h: Hero): number {
  const fx = h.runeFx;
  return fx?.runes.has('legend_bloodline') ? legendStacks(fx, V.legend_bloodline.maxStacks) * V.legend_bloodline.lifeStealPerStackBps : 0;
}
/** Ability haste from shards and runes for one slot (ultimate haste / basic ability haste only apply to their slots). */
export function runeAbilityHaste(h: Hero, slot: SkillSlot): number {
  const fx = h.runeFx; if (!fx) return 0;
  let haste = 0;
  for (const shard of fx.shards) if (shard === 'ability_haste') haste += S.offense_ability_haste.value;
  const r = fx.runes;
  if (r.has('transcendence')) haste += (h.level >= 5 ? V.transcendence.haste['5'] : 0) + (h.level >= 8 ? V.transcendence.haste['8'] : 0);
  if (r.has('jack_of_all_trades')) haste += jackStacks(h) * V.jack_of_all_trades.hastePerStack;
  if (r.has('legend_haste') && slot !== 'R') haste += Math.floor(legendStacks(fx, V.legend_haste.maxStacks) * V.legend_haste.basicAbilityHastePerStackMilli / 1000);
  if (r.has('ultimate_hunter') && slot === 'R') haste += V.ultimate_hunter.baseUltHaste + bountyStacks(fx) * V.ultimate_hunter.ultHastePerStack;
  return haste;
}
export function runeTenacityBps(h: Hero): number {
  return h.runeFx?.shards.includes('tenacity_slow_resist') ? S.defense_tenacity_slow_resist.valueBps : 0;
}
export function runeHealShieldPowerBps(h: Hero): number { return has(h, 'revitalize') ? V.revitalize.healShieldPowerBps : 0; }
/** Revitalize's low-health 10% applies to the healer's outgoing and the receiver's incoming healing/shielding. */
export function revitalizeFactor(source: Hero, target: Hero): number {
  if (target.hp * 10000 >= target.maxHp * V.revitalize.lowHealthThresholdBps) return 1;
  let f = 1;
  if (has(source, 'revitalize')) f *= 1 + V.revitalize.lowHealthAmpBps / 10000;
  if (target !== source && has(target, 'revitalize')) f *= 1 + V.revitalize.lowHealthAmpBps / 10000;
  return f;
}
const hasted = (ticks: number, haste: number) => haste ? Math.max(1, Math.round(ticks * 100 / (100 + haste))) : ticks;
export function runeSummonerCooldown(h: Hero, ticks: number) { return has(h, 'cosmic_insight') ? hasted(ticks, V.cosmic_insight.summonerHaste) : ticks; }
export function runeItemCooldown(h: Hero, ticks: number) { return has(h, 'cosmic_insight') ? hasted(ticks, V.cosmic_insight.itemHaste) : ticks; }
export function runeTrinketCooldown(h: Hero, ticks: number) {
  return has(h, 'grisly_mementos') ? hasted(ticks, Math.min(V.grisly_mementos.maxTrinketHaste, h.runeFx!.mementos * V.grisly_mementos.trinketHastePerStack)) : ticks;
}

// ---------- Damage modifiers ----------
/** Outgoing champion-damage amplification (Coup de Grace, Cut Down, Last Stand, Axiom Arcanist). Smite is excluded by the caller. */
export function minorRuneDamageAmp(h: Hero, target: Hero, cast: CastToken | undefined): number {
  const fx = h.runeFx; if (!fx) return 1;
  let amp = 1;
  const r = fx.runes;
  if (r.has('coup_de_grace') && target.hp * 10000 < target.maxHp * V.coup_de_grace.healthThresholdBps) amp *= 1 + V.coup_de_grace.damageAmpBps / 10000;
  if (r.has('cut_down') && target.hp * 10000 > target.maxHp * V.cut_down.healthThresholdBps) amp *= 1 + V.cut_down.damageAmpBps / 10000;
  if (r.has('last_stand')) {
    const missing = 100 - Math.floor(h.hp * 100 / Math.max(1, h.maxHp));
    if (missing >= 40) amp *= 1 + Math.min(V.last_stand.damageAmpMaxBps, V.last_stand.damageAmpMinBps + Math.floor((V.last_stand.damageAmpMaxBps - V.last_stand.damageAmpMinBps) * (missing - 40) / 30)) / 10000;
  }
  const root = cast?.credit ?? cast;
  // Area-vs-single is approximated: unit-targeted ultimates get 12%, all other ultimate damage 8%.
  if (r.has('axiom_arcanist') && root?.slot === 'R') amp *= 1 + (root.unitTarget ? V.axiom_arcanist.ultAmpBps : V.axiom_arcanist.ultAmpAoeBps) / 10000;
  return amp;
}
/** Bone Plating flat reduction of the triggering champion's next three hits (true damage included). */
export function bonePlatingReduce(w: RiftWorld, victim: Hero, source: Hero, amount: number): number {
  const fx = victim.runeFx;
  if (!fx?.runes.has('bone_plating') || amount <= 0 || source.side === victim.side) return amount;
  const t = w.tick;
  if (fx.boneUntil > t && fx.boneSource === source.index && fx.boneHits > 0) {
    fx.boneHits--;
    const reduced = Math.max(0, amount - Math.round(at(V.bone_plating.damageReductionMilli, victim) / 1000));
    if (w.recorder && amount > reduced) w.recordProc('bone_plating', victim, victim, amount - reduced, 'shield');
    return reduced;
  }
  if (fx.boneReadyAt <= t) {
    fx.boneUntil = t + V.bone_plating.durationTicks; fx.boneSource = source.index; fx.boneHits = V.bone_plating.hits;
    fx.boneReadyAt = t + V.bone_plating.durationTicks + V.bone_plating.cooldownTicks;
  }
  return amount;
}

// ---------- Hit / damage-taken hooks ----------
function impaired(w: RiftWorld, u: Hero, t: number) {
  return Math.max(u.stunned, u.rooted, u.silenced, u.blinded, u.polymorphed, u.suppressed, u.airborneUntil, u.nearsightUntil ?? 0) > t ||
    (u.slow > t && u.slowBps > 0) || w.skills.grounded(u, true);
}
const manaUser = (h: Hero) => (h.spec.resourceType ?? 'mana') === 'mana';
/** Minor runes reacting to a hero's own damage (called from onRuneHit). */
export function onMinorRuneHit(w: RiftWorld, h: Hero, target: Unit, hit: Hit, dealt: number, cast?: CastToken) {
  const fx = h.runeFx; if (!fx) return;
  const t = w.tick, r = fx.runes, root = cast?.credit ?? cast;
  if (target.type === 'minion' && hit === 'attack' && fx.avariceUntil > t) w.damage(h, target, V.triple_tonic.avarice.minionOnHitTrue, 'true', 'proc');
  if (target.type === 'structure' && target.kind === 'turret' && hit === 'attack' && r.has('demolish')) demolish(w, h, target);
  if (target.type !== 'hero' || target.side === h.side) return;
  if (dealt > 0) {
    if (r.has('cheap_shot') && fx.cheapReadyAt <= t && impaired(w, target, t)) {
      fx.cheapReadyAt = t + V.cheap_shot.cooldownTicks;
      w.procDamage('cheap_shot', h, target, Math.round(at(V.cheap_shot.trueDamageMilli, h) / 1000), 'true');
    }
    if (r.has('taste_of_blood') && fx.tasteReadyAt <= t && h.hp < h.maxHp) {
      fx.tasteReadyAt = t + V.taste_of_blood.cooldownTicks;
      heal(w, h, h, Math.round(at(V.taste_of_blood.healMilli, h) / 1000 + bonusAD(h) * V.taste_of_blood.bonusAdRatioBps / 10000 + h.stats.abilityPower * V.taste_of_blood.apRatioBps / 10000));
    }
    if (r.has('presence_of_mind') && fx.pomReadyAt <= t) {
      fx.pomReadyAt = t + V.presence_of_mind.damageRestoreCooldownTicks;
      if (manaUser(h)) h.mana = Math.min(h.maxMana, h.mana + Math.round(at(pick(V.presence_of_mind.manaOnDamageMilli, h), h) / 1000));
      else if (h.spec.resourceType === 'energy') h.mana = Math.min(h.maxMana, h.mana + V.presence_of_mind.energyOnDamage);
    }
  }
  if (r.has('sudden_impact') && fx.suddenUntil > t && fx.suddenReadyAt <= t) {
    fx.suddenUntil = 0; fx.suddenReadyAt = t + V.sudden_impact.cooldownTicks;
    w.procDamage('sudden_impact', h, target, Math.round(at(V.sudden_impact.trueDamageMilli, h) / 1000), 'true');
  }
  if (hit === 'spell' && dealt > 0) {
    if (r.has('scorch') && fx.scorchReadyAt <= t) {
      fx.scorchReadyAt = t + V.scorch.cooldownTicks;
      const power = Math.round(at(V.scorch.damageMilli, h) / 1000), deaths = target.deaths;
      w.later(V.scorch.delayTicks, () => { if (target.hp && target.deaths === deaths) w.procDamage('scorch', h, target, power, 'magic'); });
    }
    if (r.has('manaflow_band') && root?.slot && fx.manaflowReadyAt <= t && fx.manaflowMana < V.manaflow_band.maxMana) {
      fx.manaflowReadyAt = t + V.manaflow_band.cooldownTicks;
      fx.manaflowMana = Math.min(V.manaflow_band.maxMana, fx.manaflowMana + V.manaflow_band.manaPerProc);
      refresh(h, t);
    }
  }
  if (hit === 'attack' && r.has('shield_bash') && fx.shieldBashUntil > t) {
    fx.shieldBashUntil = 0;
    const power = Math.round(at(V.shield_bash.damageMilli, h) / 1000 + bonusHealth(h) * V.shield_bash.bonusHpRatioBps / 10000 + fx.shieldBashShield * V.shield_bash.shieldAmountRatioBps / 10000);
    w.procDamage('shield_bash', h, target, power, prefersAP(h) ? 'magic' : 'physical');
  }
}
function demolish(w: RiftWorld, h: Hero, turret: Unit) {
  const fx = h.runeFx!, t = w.tick;
  if (fx.demolishTurret !== turret.index) { fx.demolishTurret = turret.index; fx.demolishStacks = 0; }
  if (++fx.demolishStacks < V.demolish.stacksRequired) return;
  fx.demolishStacks = 0;
  if (fx.demolishReadyAt > t) return;
  // Same-turret lockout is shared by every Demolish user of the team.
  for (const ally of w.teams[h.side]) if (ally.runeFx && ally.runeFx.demolishTurret === turret.index && t - ally.runeFx.demolishLast < V.demolish.sameTurretLockoutTicks) return;
  fx.demolishReadyAt = t + V.demolish.cooldownTicks; fx.demolishLast = t;
  w.procDamage('demolish', h, turret, pick(V.demolish.damage, h) + Math.round(h.maxHp * pick(V.demolish.damageMaxHpRatioBps, h) / 10000), 'physical');
}
/** A hero took damage from an enemy champion (after mitigation): Second Wind regen window. */
export function onRuneChampionDamaged(victim: Hero, t: number) {
  const fx = victim.runeFx;
  if (fx?.runes.has('second_wind')) fx.secondWindUntil = t + V.second_wind.durationTicks;
}
/** A hero gained a shield: Shield Bash empowers the next attack for up to 2 s after the shield expires. */
export function onRuneShieldGained(target: Hero, value: number, duration: number, t: number) {
  const fx = target.runeFx;
  if (!fx?.runes.has('shield_bash') || value <= 0) return;
  fx.shieldBashShield = fx.shieldBashUntil > t ? Math.max(fx.shieldBashShield, value) : value;
  fx.shieldBashUntil = Math.max(fx.shieldBashUntil, t + duration + V.shield_bash.lingerAfterShieldTicks);
}
/** Caster slowed or immobilized an enemy champion (Font of Life, Approach Velocity marks). */
export function onRuneImpair(w: RiftWorld, caster: Hero | undefined, target: Unit, until: number) {
  if (!caster?.runeFx || target.type !== 'hero' || target.side === caster.side) return;
  const fx = caster.runeFx, t = w.tick;
  fx.approachMarks[target.index] = Math.max(fx.approachMarks[target.index]!, until);
  if (fx.runes.has('font_of_life') && fx.fontReadyAt <= t) {
    fx.fontReadyAt = t + V.font_of_life.cooldownTicks;
    const amount = Math.round(at(pick(V.font_of_life.healMilli, caster), caster) / 1000);
    let ally: Hero | undefined;
    for (const other of w.teams[caster.side]) {
      if (other === caster || !other.hp || distance2(other.position, caster.position) > V.font_of_life.allyRangeUnits ** 2) continue;
      if (!ally || other.hp * ally.maxHp < ally.hp * other.maxHp) ally = other;
    }
    if (caster.hp) heal(w, caster, caster, amount);
    if (ally) heal(w, caster, ally, amount);
  }
}

// ---------- Takedowns & unit deaths ----------
export function onMinorRuneTakedown(w: RiftWorld, h: Hero, victim: Hero) {
  const fx = h.runeFx; if (!fx) return;
  const t = w.tick, r = fx.runes;
  fx.legendPoints += V.legend_alacrity.pointsChampionTakedown;
  const bit = 1 << victim.index, unique = !(fx.bounty & bit);
  if (r.has('treasure_hunter') && unique) grantGold(h, V.treasure_hunter.goldBase + bountyStacks(fx) * V.treasure_hunter.goldPerStack);
  fx.bounty |= bit;
  fx.mementos = Math.min(V.grisly_mementos.maxStacks, fx.mementos + 1);
  if (r.has('triumph')) w.later(V.triumph.delayTicks, () => {
    if (!h.hp) return;
    const before = h.hp;
    heal(w, h, h, Math.round(h.maxHp * V.triumph.healMaxHpBps / 10000 + (h.maxHp - h.hp) * V.triumph.healMissingHpBps / 10000));
    if (w.recorder && h.hp > before) w.recordProc('triumph', h, h, h.hp - before, 'heal');
    grantGold(h, V.triumph.bonusGold);
  });
  if (r.has('presence_of_mind') && (manaUser(h) || h.spec.resourceType === 'energy')) w.later(V.presence_of_mind.takedownDelayTicks, () => {
    if (h.hp) h.mana = Math.min(h.maxMana, h.mana + Math.round(h.maxMana * V.presence_of_mind.takedownRestoreBps / 10000));
  });
  if (r.has('transcendence') && h.level >= 11) for (const slot of ['Q', 'W', 'E'] as const)
    h.skills[slot].cooldownTicks = Math.floor(h.skills[slot].cooldownTicks * (10000 - V.transcendence.takedownBasicCdrBps) / 10000);
  if (r.has('axiom_arcanist')) h.skills.R.cooldownTicks = Math.floor(h.skills.R.cooldownTicks * (10000 - V.axiom_arcanist.takedownUltCdrBps) / 10000);
  if (r.has('magical_footwear')) fx.footwearAt -= V.magical_footwear.takedownReductionTicks;
  refresh(h, t);
}
const EPIC = new Set(['herald', 'baron', 'elemental_dragon', 'elder_dragon', 'voidgrubs']);
/** Any unit died (killer may be null): Absorb Life, Legend points, Overgrowth. */
export function onRuneUnitDeath(w: RiftWorld, target: Unit, killer: Hero | null) {
  if (target.type !== 'minion' && target.type !== 'monster' && target.type !== 'hero') return;
  const kfx = killer?.runeFx;
  if (killer && kfx && killer.hp && killer.side !== target.side) {
    if (kfx.runes.has('absorb_life')) heal(w, killer, killer, Math.round(at(V.absorb_life.healOnKillMilli, killer) / 1000));
    if (target.type === 'minion') kfx.legendPoints += V.legend_alacrity.pointsMinion;
    else if (target.type === 'monster' && !EPIC.has(target.kind)) kfx.legendPoints += V.legend_alacrity.pointsLargeMonster;
  }
  if (target.type === 'monster' && EPIC.has(target.kind) && killer) {
    // Epic takedown credit: the killer and allies within 1400 units (approximation of "participation").
    for (const ally of w.teams[killer.side]) if (ally.runeFx && ally.hp && (ally === killer || distance2(ally.position, target.position) <= 1400 ** 2))
      ally.runeFx.legendPoints += V.legend_alacrity.pointsEpicMonster;
  }
  if (target.type === 'hero') return;
  for (const h of w.heroList) {
    const fx = h.runeFx;
    if (!fx?.runes.has('overgrowth') || !h.hp || (target.type === 'minion' && target.side === h.side)) continue;
    if (distance2(h.position, target.position) > V.overgrowth.rangeUnits ** 2) continue;
    if (++fx.overgrowthKills % V.overgrowth.unitsPerStack === 0) refresh(h, w.tick);
  }
}

// ---------- Shop, consumables, summoners ----------
function isBoot(id: ItemId) { return id === 'boots' || resolveItemSpec(id, true).tier === 'boots'; }
export function runeBlocksPurchase(h: Hero, id: ItemId): boolean {
  return !!h.runeFx?.runes.has('magical_footwear') && !h.runeFx.footwearDone && isBoot(id);
}
export function cashBackRefund(id: ItemId, balance = Infinity): number {
  if (!balance) return 0;
  const item = resolveItemSpec(id, true);
  return item.tier === 'finished' ? Math.min(balance, Math.floor(item.gold * V.cash_back.refundBps / 10000)) : 0;
}
export function onRunePurchase(h: Hero, id: ItemId) {
  const fx = h.runeFx;
  if (!fx?.runes.has('cash_back')) return;
  const refund = cashBackRefund(id);
  if (!refund) return;
  h.gold += refund; h.earned += refund; fx.cashBack += refund;
}
export function onRuneSell(h: Hero, id: ItemId) {
  const fx = h.runeFx;
  if (!fx?.runes.has('cash_back')) return;
  // Selling a Legendary item cancels its refund (assumes it was bought with this page).
  const refund = cashBackRefund(id, fx.cashBack);
  if (!refund) return;
  h.gold = Math.max(0, h.gold - refund); fx.cashBack -= refund;
}
export function timeWarpHeal(w: RiftWorld, h: Hero, potionTotal: number) {
  if (has(h, 'time_warp_tonic')) heal(w, h, h, Math.round(potionTotal * V.time_warp_tonic.instantHealRatioBps / 10000));
}
const SUMMONER_BASE_COOLDOWN: Record<string, number> = { flash: 6000, smite: 900, teleport: 6000, ignite: 3600, exhaust: 3600, cleanse: 4200, heal: 4800, barrier: 3600, ghost: 4200 };
export function onRuneSummonerCast(w: RiftWorld, h: Hero, spell: string) {
  const fx = h.runeFx; if (!fx) return;
  const t = w.tick;
  if (spell === 'flash') onRuneMobility(h, t);
  if (fx.runes.has('nimbus_cloak')) {
    const { cdThresholdsTick, moveSpeedBps } = V.nimbus_cloak.moveSpeedByCdBracket;
    const cd = spell === 'teleport' ? Infinity : SUMMONER_BASE_COOLDOWN[spell] ?? 0;
    let bps: number = moveSpeedBps[0]!;
    for (let i = 0; i < cdThresholdsTick.length; i++) if (cd >= cdThresholdsTick[i]!) bps = moveSpeedBps[i]!;
    fx.nimbusBps = Math.max(fx.nimbusUntil > t ? Math.round(fx.nimbusBps * (fx.nimbusUntil - t) / V.nimbus_cloak.decayDurationTicks) : 0, bps);
    fx.nimbusUntil = t + V.nimbus_cloak.decayDurationTicks;
    refresh(h, t);
  }
}
/** Dash, blink or stealth exit readies Sudden Impact for 4 s. */
export function onRuneMobility(h: Hero, t: number) {
  const fx = h.runeFx;
  if (fx?.runes.has('sudden_impact') && fx.suddenReadyAt <= t) fx.suddenUntil = t + V.sudden_impact.windowTicks;
}
/** Hextech Flashtraption: while Flash cools down for more than 2 s the Flash slot channels Hexflash. Returns true when the cast was consumed. */
export function hexflash(w: RiftWorld, h: Hero, slotCooldown: number, aim: Vec2, place: (to: Vec2) => void): boolean {
  const fx = h.runeFx, t = w.tick;
  if (!fx?.runes.has('hextech_flashtraption') || slotCooldown <= V.hextech_flashtraption.flashCdThresholdTicks || fx.hexReadyAt > t) return false;
  if (fx.hexStart < 0) {
    if (t - Math.max(h.lastDamage, h.lastChampionDamage) < 100) return false;
    fx.hexStart = t; refresh(h, t); return true;
  }
  const channel = t - fx.hexStart;
  if (channel < V.hextech_flashtraption.minChannelTicks) {
    fx.hexStart = -1; fx.hexReadyAt = t + V.hextech_flashtraption.interruptCooldownTicks; refresh(h, t); return true;
  }
  releaseHexflash(w, h, aim, place);
  return true;
}
function releaseHexflash(w: RiftWorld, h: Hero, aim: Vec2, place: (to: Vec2) => void) {
  const fx = h.runeFx!, t = w.tick;
  const channel = Math.min(V.hextech_flashtraption.maxChannelTicks, t - fx.hexStart);
  // Range grows 40 units every 0.3 s from 200 at the 1 s minimum (wiki formula "200 + 40 every 0.3 seconds").
  const range = 200 + 40 * Math.floor(Math.max(0, channel - V.hextech_flashtraption.minChannelTicks) / 6);
  const d = Math.sqrt(distance2(h.position, aim));
  const to = d <= range ? aim : { x: Math.round(h.position.x + (aim.x - h.position.x) * range / d), y: Math.round(h.position.y + (aim.y - h.position.y) * range / d) };
  fx.hexStart = -1; fx.hexReadyAt = t + V.hextech_flashtraption.cooldownTicks; fx.hexBoostUntil = t + V.hextech_flashtraption.recastMoveSpeedDurationTicks;
  place(to); onRuneMobility(h, t); refresh(h, t);
}
export function hexflashChanneling(h: Hero) { return (h.runeFx?.hexStart ?? -1) >= 0; }

// ---------- Per tick ----------
function biscuit(w: RiftWorld, h: Hero) {
  const fx = h.runeFx!, b = V.biscuit_delivery.biscuitRestore;
  fx.biscuits++;
  const missingPct = Math.floor((h.maxHp - h.hp) * 100 / Math.max(1, h.maxHp));
  const bonusPct = Math.min(100, Math.floor(Math.min(b.missingHpBonus['missing%'][1]!, missingPct) * 100 / b.missingHpBonus['missing%'][1]!));
  fx.biscuitTotal = Math.round((b.base + h.maxHp * b.maxHpBps / 10000) * (100 + bonusPct) / 100);
  fx.biscuitUntil = w.tick + b.durationTick; fx.biscuitRemainder = 0;
}
function spendSkillPoint(h: Hero) {
  h.skillPoints++;
  if (h.manualLeveling) return;
  for (const slot of [...(h.spec.skillOrder ?? ['Q', 'W', 'E']), 'Q', 'W', 'E'] as SkillSlot[]) {
    if (slot === 'R') continue;
    const limit = Math.min(5, Math.ceil(h.level / 2));
    if (h.skills[slot].rank < limit) { h.skills[slot].rank++; h.skillPoints--; return; }
  }
}
function signature(w: RiftWorld, h: Hero, fx: RuneFx, t: number) {
  const r = fx.runes;
  let sig = 0;
  if (r.has('absolute_focus') && h.hp * 10000 > h.maxHp * V.absolute_focus.healthThresholdBps) sig |= 1;
  if (r.has('waterwalking')) {
    const river = inRiver(h.position);
    if (river) fx.waterUntil = t + V.waterwalking.msDecayAfterLeavingTicks;
    if (river) sig |= 2;
    if (fx.waterUntil > t) sig |= 4;
  }
  if (r.has('relentless_hunter') && t - Math.max(h.lastCombat, h.lastDamage, h.lastAttack) >= V.relentless_hunter.outOfCombatAfterTicks) sig |= 8;
  if (r.has('conditioning') && t >= V.conditioning.activationTimeTicks) sig |= 16;
  if (r.has('unflinching')) {
    if (ccNow(h, t)) fx.unflinchingUntil = t + V.unflinching.lingerTicks;
    if (fx.unflinchingUntil > t) sig |= 32;
  }
  if (fx.forceUntil > t) sig |= 64;
  if (fx.hexStart >= 0 || fx.hexBoostUntil > t) sig |= 128;
  if (r.has('gathering_storm')) sig |= gatheringM(t) << 8;
  if (fx.nimbusUntil > t) sig |= (((fx.nimbusUntil - t) >> 2) + 1) << 14;
  if (r.has('approach_velocity')) {
    fx.approachBps = approachVelocity(w, h, fx, t);
    sig |= (fx.approachBps / 750) << 20;
  }
  return sig;
}
function approachVelocity(w: RiftWorld, h: Hero, fx: RuneFx, t: number) {
  let best = 0;
  const dir = h.direction;
  for (const e of w.teams[h.side === 'blue' ? 'red' : 'blue']) {
    if (!e.hp) continue;
    const dx = e.position.x - h.position.x, dy = e.position.y - h.position.y;
    if (dir && dx * dir.x + dy * dir.y < 0) continue; // 180° facing cone (standing still counts)
    if (fx.approachMarks[e.index]! > t) { best = Math.max(best, V.approach_velocity.moveSpeedOwnCcBps); continue; }
    if (!impaired(w, e, t) || !w.fog.visible(h.side, e) || dx * dx + dy * dy > V.approach_velocity.rangeUnits ** 2) continue;
    best = Math.max(best, V.approach_velocity.moveSpeedBps);
  }
  return best;
}
/** Per-tick minor-rune upkeep; stat-affecting state is re-signed every 5 ticks (0.25 s stat updates) and refreshed only on change. */
export function updateMinorRunes(w: RiftWorld, h: Hero, t: number) {
  const fx = h.runeFx; if (!fx) return;
  const r = fx.runes;
  if (!h.hp) return;
  const dashing = h.dash ? 1 : 0, stealthed = h.stealth > t ? 1 : 0;
  if ((dashing && !fx.wasDashing) || (!stealthed && fx.wasStealthed)) onRuneMobility(h, t);
  fx.wasDashing = dashing; fx.wasStealthed = stealthed;
  const hexInterrupted = fx.hexStart >= 0 && (h.lastChampionDamage > fx.hexStart || h.lastDamage > fx.hexStart ||
    Math.max(h.stunned, h.airborneUntil, h.silenced, h.rooted, h.suppressed, h.taunted, h.polymorphed) > t || !!h.forcedMove || w.skills.grounded(h, true));
  if (fx.hexStart >= 0 && (t - fx.hexStart >= V.hextech_flashtraption.maxChannelTicks || hexInterrupted)) {
    if (t - fx.hexStart >= V.hextech_flashtraption.maxChannelTicks && !hexInterrupted) releaseHexflash(w, h, h.destination ?? h.position, to => w.place(h, w.nav.landing(h.position, to, true)));
    else { fx.hexStart = -1; fx.hexReadyAt = t + V.hextech_flashtraption.interruptCooldownTicks; refresh(h, t); }
  }
  if (fx.secondWindUntil > t && t % 10 === 0) {
    fx.secondWindRemainder += (h.maxHp - h.hp) * V.second_wind.missingHpRegenBps * 10 / V.second_wind.durationTicks;
    const amount = Math.floor(fx.secondWindRemainder / 10000);
    if (amount) { fx.secondWindRemainder %= 10000; heal(w, h, h, amount); }
  }
  if (r.has('manaflow_band') && fx.manaflowMana >= V.manaflow_band.maxMana && t % V.manaflow_band.restoreIntervalTicks === 0 && manaUser(h))
    h.mana = Math.min(h.maxMana, h.mana + Math.floor((h.maxMana - h.mana) * V.manaflow_band.missingManaRestoreBps / 10000));
  if (fx.biscuitUntil > t) {
    fx.biscuitRemainder += fx.biscuitTotal;
    const amount = Math.floor(fx.biscuitRemainder / V.biscuit_delivery.biscuitRestore.durationTick);
    if (amount) { fx.biscuitRemainder %= V.biscuit_delivery.biscuitRestore.durationTick; heal(w, h, h, amount); }
  }
  if (r.has('biscuit_delivery')) {
    const times = V.biscuit_delivery.deliveryTimesTicks;
    // Biscuits are consumed on delivery (approximation: no separate inventory consumable).
    if (fx.biscuits < times.length && t >= times[fx.biscuits]!) { biscuit(w, h); refresh(h, t); }
  }
  if (r.has('triple_tonic')) {
    const levels = [3, 6, 9];
    while (fx.tonics < levels.length && h.level >= levels[fx.tonics]!) {
      // Elixirs are consumed on delivery (approximation: no separate inventory consumable).
      if (fx.tonics === 0) fx.avariceUntil = t + V.triple_tonic.avarice.durationTick;
      else if (fx.tonics === 1) fx.forceUntil = t + V.triple_tonic.force.durationTick;
      else spendSkillPoint(h);
      fx.tonics++;
    }
  }
  if (fx.avariceUntil && fx.avariceUntil <= t) { fx.avariceUntil = 0; grantGold(h, V.triple_tonic.avarice.goldOnExpire); }
  if (r.has('magical_footwear') && !fx.footwearDone && t >= fx.footwearAt && t % 5 === 0) {
    const free = h.inventory.findIndex(i => !i);
    if (free >= 0 || h.inventory.some(i => i && isBoot(i.itemId))) {
      fx.footwearDone = 1;
      if (free >= 0 && !h.inventory.some(i => i && isBoot(i.itemId))) { h.inventory[free] = { itemId: 'boots', cooldownTicks: 0 }; footwearEquip(h, t); }
    }
  }
  if (r.has('sixth_sense') && fx.sixthReadyAt <= t && t % 10 === 0) sixthSense(w, h, fx, t);
  if (t % 5 === 0) {
    const sig = signature(w, h, fx, t);
    if (sig !== fx.signature) { fx.signature = sig; refresh(h, t); }
  }
}
let footwearEquip: (h: Hero, t: number) => void = (h, t) => refresh(h, t);
export function setFootwearEquip(fn: (h: Hero, t: number) => void) { footwearEquip = fn; }
function sixthSense(w: RiftWorld, h: Hero, fx: RuneFx, t: number) {
  for (const d of w.deployables) {
    if (d.type !== 'ward' || !d.hp || d.side === h.side || distance2(d.position, h.position) > V.sixth_sense.rangeUnits ** 2) continue;
    if (d.trackedBy?.includes(h.side)) continue;
    fx.sixthReadyAt = t + V.sixth_sense.cooldownTicks;
    // Ward timers are already exposed for visible wards; tracking marks the ward and, from level 11, reveals it.
    d.trackedBy = [...(d.trackedBy ?? []), h.side];
    if (h.level >= V.sixth_sense.revealLevel) { d.revealedSide = h.side; d.revealedUntil = t + V.sixth_sense.revealDurationTicks; }
    return;
  }
}
/** Deep Ward: wards placed in the enemy jungle (river from level 9) gain 1 health and extra duration. */
export function deepWard(w: RiftWorld, h: Hero, ward: Deployable, kind: 'stealth' | 'totem') {
  if (!has(h, 'deep_ward') || ward.kind !== 'stealth') return;
  const jungle = jungleSideAt(ward.position);
  if (!(jungle && jungle !== h.side) && !(h.level >= V.deep_ward.riverLevel && inRiver(ward.position))) return;
  const avg = Math.max(1, Math.min(18, Math.round(w.heroList.reduce((sum, u) => sum + u.level, 0) / Math.max(1, w.heroList.length))));
  ward.hp += V.deep_ward.bonusWardHealth; ward.maxHp += V.deep_ward.bonusWardHealth;
  ward.expires += (kind === 'totem' ? V.deep_ward.totemWardExtraDurationTicks : V.deep_ward.stealthWardExtraDurationTicks)[avg - 1]!;
}

// ---------- Guardian damage window helper ----------
export function recordGuardDamage(victim: Hero, t: number, amount: number) {
  const fx = victim.runeFx; if (!fx) return 0;
  const log = fx.guardDamage, span = V.guardian.damageWindowTicks;
  while (log.length && log[0]! + span <= t) log.splice(0, 2);
  let sum = amount;
  for (let i = 1; i < log.length; i += 2) sum += log[i]!;
  log.push(t, amount);
  return sum;
}

// ---------- Observation ----------
export function minorRuneStates(h: Hero, t: number, out: Record<string, { stacks?: number; cooldownTicks?: number; activeTicks?: number; value?: number }>) {
  const fx = h.runeFx; if (!fx) return;
  const cd = (n: number) => Math.max(0, n - t);
  const r = fx.runes;
  for (const id of ['legend_alacrity', 'legend_haste', 'legend_bloodline'] as const) if (r.has(id)) out[id] = { stacks: legendStacks(fx, V[id].maxStacks), value: fx.legendPoints };
  for (const id of ['treasure_hunter', 'relentless_hunter', 'ultimate_hunter'] as const) if (r.has(id)) out[id] = { stacks: bountyStacks(fx) };
  if (r.has('grisly_mementos')) out.grisly_mementos = { stacks: fx.mementos };
  if (r.has('manaflow_band')) out.manaflow_band = { value: fx.manaflowMana, cooldownTicks: cd(fx.manaflowReadyAt) };
  if (r.has('presence_of_mind')) out.presence_of_mind = { cooldownTicks: cd(fx.pomReadyAt) };
  if (r.has('cheap_shot')) out.cheap_shot = { cooldownTicks: cd(fx.cheapReadyAt) };
  if (r.has('taste_of_blood')) out.taste_of_blood = { cooldownTicks: cd(fx.tasteReadyAt) };
  if (r.has('sudden_impact')) out.sudden_impact = { cooldownTicks: cd(fx.suddenReadyAt), activeTicks: cd(fx.suddenUntil) };
  if (r.has('scorch')) out.scorch = { cooldownTicks: cd(fx.scorchReadyAt) };
  if (r.has('font_of_life')) out.font_of_life = { cooldownTicks: cd(fx.fontReadyAt) };
  if (r.has('sixth_sense')) out.sixth_sense = { cooldownTicks: cd(fx.sixthReadyAt) };
  if (r.has('bone_plating')) out.bone_plating = { cooldownTicks: cd(fx.boneReadyAt), activeTicks: cd(fx.boneUntil), stacks: fx.boneUntil > t ? fx.boneHits : 0 };
  if (r.has('second_wind')) out.second_wind = { activeTicks: cd(fx.secondWindUntil) };
  if (r.has('shield_bash')) out.shield_bash = { activeTicks: cd(fx.shieldBashUntil) };
  if (r.has('unflinching')) out.unflinching = { activeTicks: cd(fx.unflinchingUntil) };
  if (r.has('overgrowth')) out.overgrowth = { stacks: Math.floor(fx.overgrowthKills / V.overgrowth.unitsPerStack), value: fx.overgrowthKills };
  if (r.has('demolish')) out.demolish = { stacks: fx.demolishStacks, cooldownTicks: cd(fx.demolishReadyAt) };
  if (r.has('magical_footwear')) out.magical_footwear = { cooldownTicks: fx.footwearDone ? 0 : cd(fx.footwearAt) };
  if (r.has('biscuit_delivery')) out.biscuit_delivery = { stacks: fx.biscuits };
  if (r.has('triple_tonic')) out.triple_tonic = { stacks: fx.tonics, activeTicks: cd(Math.max(fx.forceUntil, fx.avariceUntil)) };
  if (r.has('nimbus_cloak')) out.nimbus_cloak = { activeTicks: cd(fx.nimbusUntil) };
  if (r.has('approach_velocity')) out.approach_velocity = { value: fx.approachBps };
  if (r.has('waterwalking')) out.waterwalking = { activeTicks: cd(fx.waterUntil) };
  if (r.has('hextech_flashtraption')) out.hextech_flashtraption = { cooldownTicks: cd(fx.hexReadyAt), activeTicks: fx.hexStart >= 0 ? t - fx.hexStart : 0 };
  if (r.has('cash_back')) out.cash_back = { value: fx.cashBack };
  if (r.has('jack_of_all_trades')) out.jack_of_all_trades = { stacks: jackStacks(h) };
  if (r.has('gathering_storm')) out.gathering_storm = { stacks: gatheringM(t) - 1 };
}
export type { RuneStates };
