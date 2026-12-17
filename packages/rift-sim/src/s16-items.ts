import { useQuicksilver } from './combat.js';
import { onRuneMobility, runeLifeStealBps } from './rune-effects.js';
import { clearControl } from './s16-mechanics.js';
import { RANGED_ATTACK_MIN_RANGE, resolveItemSpec } from '@arena/protocol';
import type { ItemActive, ItemId, SkillSlot, Vec2 } from '@arena/protocol';
import { baseAttackDamage, baseHealthAtLevel, opposite, refresh } from './entities.js';
import type { DamageSpec, Hero, Unit } from './entities.js';
import { distance2, toward } from './navigation.js';
import type { RiftWorld } from './world.js';

export interface HeroItemState {
  doransShieldUntil: number;
  gloryStacks: number;
  tearMana: number;
  tearReady: number;
  cullCs: number;
  cullDone: boolean;
  roaPurchaseTick: number;
  roaStacksApplied: number;
  heartsteelHp: number;
  heartsteelTargetReady: Int32Array;
  heartsteelChargeStart: Int32Array;
  krakenCount: number;
  guinsooStacks: number;
  guinsooUntil: number;
  guinsooPhantomCount: number;
  hullbreakerCount: number;
  yunTalCritBps: number;
  yunTalFlurryUntil: number;
  yunTalFlurryReady: number;
  terminusLight: number;
  terminusDark: number;
  terminusNextDark: boolean;
  terminusUntil: number;
  shojinStacks: number;
  shojinUntil: number;
  riftmakerStart: number;
  riftmakerUntil: number;
  jakshoStart: number;
  jakshoUntil: number;
  unendingReady: number;
  kaenicLastMagicDamage: number;
  kaenicShield: number;
  deadMansMomentum: number;
  energizedCharge: number;
  eclipseTargetId: number;
  eclipseHitTick: number;
  eclipseReady: number;
  sunderedSkyTargetReady: Int32Array;
  hubrisTrophies: number;
  hubrisUntil: number;
  opportunityActiveUntil: number;
  stormsurgeTargetId: number;
  stormsurgeAccum: number;
  stormsurgeStart: number;
  stormsurgeReady: number;
  electrosparkCharges: number;
  electrosparkReady: number;
  electrosparkUntil: number;
  fiendhunterLeft: number;
  fiendhunterUntil: number;
  hexplateUntil: number;
  hexplateReady: number;
  hexopticsRangeUntil: number;
  actualizerUntil: number;
  bastionSabotageReady: number;
  bastionSiegeCharged: boolean;
  endlessFeastUntil: number;
  spelldanceUntil: number;
  temperUntil: number;
  rapidsUntil: number;
  bandlepipesUntil: number;
  frozenHeartUntil: number;
  abyssalUntil: number;
  trailblazerAuraUntil: number;
  heliaShards: number;
  zekesUntil: number;
  zekesReady: number;
  fimbulReady: number;
  horizonTargetUntil: Int32Array;
  bloodletterStacks: number;
  bloodletterUntil: number;
  malignanceMrShredUntil: number;
  shieldReaverUntil: number;
  shieldReaverBps: number;
  mandateUntil: number;
  mandateSource: number;
  blackfireBurnUntil: number;
  blackfireBonusBps: number;
  protoplasmHealLeft: number;
  protoplasmHealPerSec: number;
  protoplasmNextTick: number;
  protoplasmUntil: number;
  mawOmnivampUntil: number;
}

export function createHeroItemState(): HeroItemState {
  return {
    doransShieldUntil: 0,
    gloryStacks: 0,
    tearMana: 0,
    tearReady: 0,
    cullCs: 0,
    cullDone: false,
    roaPurchaseTick: -1,
    roaStacksApplied: 0,
    heartsteelHp: 0,
    heartsteelTargetReady: new Int32Array(10),
    heartsteelChargeStart: new Int32Array(10).fill(-1),
    krakenCount: 0,
    guinsooStacks: 0,
    guinsooUntil: 0,
    guinsooPhantomCount: 0,
    hullbreakerCount: 0,
    yunTalCritBps: 0,
    yunTalFlurryUntil: 0,
    yunTalFlurryReady: 0,
    terminusLight: 0,
    terminusDark: 0,
    terminusNextDark: false,
    terminusUntil: 0,
    shojinStacks: 0,
    shojinUntil: 0,
    riftmakerStart: 0,
    riftmakerUntil: 0,
    jakshoStart: 0,
    jakshoUntil: 0,
    unendingReady: 0,
    kaenicLastMagicDamage: -1000,
    kaenicShield: 0,
    deadMansMomentum: 0,
    energizedCharge: 0,
    eclipseTargetId: -1,
    eclipseHitTick: -1000,
    eclipseReady: 0,
    sunderedSkyTargetReady: new Int32Array(10),
    hubrisTrophies: 0,
    hubrisUntil: 0,
    opportunityActiveUntil: 0,
    stormsurgeTargetId: -1,
    stormsurgeAccum: 0,
    stormsurgeStart: -1000,
    stormsurgeReady: 0,
    electrosparkCharges: 0,
    electrosparkReady: 0,
    electrosparkUntil: 0,
    fiendhunterLeft: 0,
    fiendhunterUntil: 0,
    hexplateUntil: 0,
    hexplateReady: 0,
    hexopticsRangeUntil: 0,
    actualizerUntil: 0,
    bastionSabotageReady: 0,
    bastionSiegeCharged: false,
    endlessFeastUntil: 0,
    spelldanceUntil: 0,
    temperUntil: 0,
    rapidsUntil: 0,
    bandlepipesUntil: 0,
    frozenHeartUntil: 0,
    abyssalUntil: 0,
    trailblazerAuraUntil: 0,
    heliaShards: 0,
    zekesUntil: 0,
    zekesReady: 0,
    fimbulReady: 0,
    horizonTargetUntil: new Int32Array(10),
    bloodletterStacks: 0,
    bloodletterUntil: 0,
    malignanceMrShredUntil: 0,
    shieldReaverUntil: 0,
    shieldReaverBps: 0,
    mandateUntil: 0,
    mandateSource: -1,
    blackfireBurnUntil: 0,
    blackfireBonusBps: 0,
    protoplasmHealLeft: 0,
    protoplasmHealPerSec: 0,
    protoplasmNextTick: 0,
    protoplasmUntil: 0,
    mawOmnivampUntil: 0,
  };
}

export function mixHeroItemState(h: Hero, mix: (n: number) => void) {
  const st = h.itemState;
  if (!st) return;
  mix(st.doransShieldUntil); mix(st.gloryStacks); mix(st.tearMana); mix(st.tearReady);
  mix(st.cullCs); mix(Number(st.cullDone)); mix(st.roaPurchaseTick); mix(st.heartsteelHp);
  mix(st.krakenCount); mix(st.guinsooStacks); mix(st.guinsooUntil); mix(st.hullbreakerCount);
  mix(st.yunTalCritBps); mix(st.yunTalFlurryUntil); mix(st.terminusLight); mix(st.terminusDark);
  mix(st.shojinStacks); mix(st.shojinUntil); mix(st.riftmakerStart); mix(st.riftmakerUntil);
  mix(st.jakshoStart); mix(st.jakshoUntil); mix(st.unendingReady); mix(st.kaenicShield);
  mix(st.deadMansMomentum); mix(st.energizedCharge); mix(st.eclipseReady); mix(st.hubrisTrophies);
  mix(st.hubrisUntil); mix(st.opportunityActiveUntil); mix(st.stormsurgeReady);
  mix(st.electrosparkCharges); mix(st.fiendhunterLeft); mix(st.hexplateUntil);
  mix(st.hexopticsRangeUntil); mix(st.actualizerUntil); mix(st.bastionSabotageReady);
  mix(Number(st.bastionSiegeCharged)); mix(st.endlessFeastUntil); mix(st.spelldanceUntil);
  mix(st.temperUntil); mix(st.rapidsUntil); mix(st.bandlepipesUntil); mix(st.frozenHeartUntil);
  mix(st.abyssalUntil); mix(st.trailblazerAuraUntil); mix(st.heliaShards); mix(st.zekesUntil);
  mix(st.fimbulReady); mix(st.bloodletterStacks); mix(st.bloodletterUntil);
  mix(st.malignanceMrShredUntil); mix(st.shieldReaverUntil); mix(st.mandateUntil);
  mix(st.blackfireBurnUntil); mix(st.protoplasmHealLeft); mix(st.protoplasmUntil);
  mix(st.mawOmnivampUntil);
}

export interface S16CombatOps {
  heal(w: RiftWorld, source: Hero, target: Hero, amount: number, fromChain?: boolean): void;
  shield(w: RiftWorld, source: Hero, target: Hero, amount: number, duration: number, effect?: string, stackReturn?: boolean, fromChain?: boolean): void;
  slow(w: RiftWorld, target: Unit, bps: number, ticks: number, caster?: Hero): void;
  ignite(w: RiftWorld, src: Hero, target: Hero, amount: number, count: number, magic: boolean, elder?: boolean, summoner?: boolean): void;
  equip(h: Hero, tick: number): void;
  grantGold(h: Hero, amount: number): void;
}

export function ownsItem(h: Hero, id: ItemId): boolean {
  for (let i = 0; i < 6; i++) if (h.inventory[i]?.itemId === id) return true;
  return false;
}

export function isRangedHero(h: Hero): boolean {
  return h.stats.attackRange >= RANGED_ATTACK_MIN_RANGE;
}

export function onS16ItemBought(h: Hero, id: ItemId, tick: number) {
  const st = h.itemState;
  if (!st) return;
  if (id === 'rod_of_ages' && st.roaPurchaseTick < 0) {
    st.roaPurchaseTick = tick;
    st.roaStacksApplied = 0;
  }
  if (id === 'world_atlas' && h.supportQuestCharges === 0 && h.supportQuestReady === 0) {
    h.supportQuestReady = Math.max(1300, tick + 1);
  }
}

function nearbySupportAlly(w: RiftWorld, h: Hero): Hero | null {
  let best: Hero | null = null;
  let bestD2 = 1050 ** 2;
  for (const ally of w.teams[h.side]) {
    if (ally === h || !ally.hp) continue;
    const d2 = distance2(h.position, ally.position);
    if (d2 <= bestD2) { bestD2 = d2; best = ally; }
  }
  return best;
}

export function advanceSupportQuest(h: Hero, goldDelta: number, tick: number, ops: S16CombatOps) {
  if (!h.lolRules || !h.passives.has('support_quest') || goldDelta <= 0) return;
  h.supportQuestGold += goldDelta;
  if (h.supportQuestGold >= 400) {
    const atlasIdx = h.inventory.findIndex(slot => slot?.itemId === 'world_atlas');
    if (atlasIdx >= 0) {
      h.inventory[atlasIdx] = { itemId: 'runic_compass', cooldownTicks: 0 };
      h.supportWardCharges = Math.max(h.supportWardCharges, 3);
      ops.equip(h, tick);
    }
  }
  if (h.supportQuestGold >= 800) {
    const compassIdx = h.inventory.findIndex(slot => slot?.itemId === 'runic_compass');
    if (compassIdx >= 0) {
      h.inventory[compassIdx] = { itemId: 'bounty_of_worlds', cooldownTicks: 0 };
      h.supportWardCharges = Math.max(h.supportWardCharges, 4);
      h.supportQuestCharges = 0;
      h.supportQuestReady = 0;
      ops.equip(h, tick);
    }
  }
}

function sharedRiches(h: Hero): boolean {
  return h.supportQuestCharges > 0 && (ownsItem(h, 'world_atlas') || ownsItem(h, 'runic_compass'));
}

export function s16TriggerSupportPoke(w: RiftWorld, h: Hero, target: Unit, ops: S16CombatOps): boolean {
  if (!h.lolRules || !sharedRiches(h)) return false;
  if (target.type !== 'hero' && target.type !== 'structure') return false;
  if (!nearbySupportAlly(w, h)) return false;
  h.supportQuestCharges--;
  if (!h.supportQuestReady) h.supportQuestReady = w.tick + 400;
  const reward = ownsItem(h, 'runic_compass') ? 21 : 18;
  ops.grantGold(h, reward);
  advanceSupportQuest(h, reward, w.tick, ops);
  return true;
}

export function s16CanSupportExecuteMinion(w: RiftWorld, h: Hero, target: Unit, damage: number): boolean {
  if (!h.lolRules || target.type !== 'minion' || !sharedRiches(h)) return false;
  if (!nearbySupportAlly(w, h)) return false;
  const thresholdBps = isRangedHero(h) ? 3000 : 5000;
  return (target.hp - damage) * 10000 <= target.maxHp * thresholdBps;
}

export function s16ShareSupportMinionGold(w: RiftWorld, h: Hero, minionGold: number, ops: S16CombatOps): boolean {
  if (!h.lolRules || !sharedRiches(h)) return false;
  const ally = nearbySupportAlly(w, h);
  if (!ally) return false;
  h.supportQuestCharges--;
  if (!h.supportQuestReady) h.supportQuestReady = w.tick + 400;
  ally.cs++;
  ops.grantGold(ally, minionGold);
  h.supportMinionsShared = (h.supportMinionsShared ?? 0) + 1;
  const reward = ownsItem(h, 'runic_compass') ? 21 : 18;
  ops.grantGold(h, reward);
  advanceSupportQuest(h, reward, w.tick, ops);
  return true;
}

export function s16ExtraHealShieldPowerBps(source: Hero): number {
  if (!source.lolRules || !source.passives.has('first_light')) return 0;
  return Math.floor((source.items.manaRegen ?? 0) / 2) * 200;
}

export function s16ExtraAbilityHaste(h: Hero, slot: SkillSlot, tick: number): number {
  const st = h.itemState;
  if (!h.lolRules || !st) return 0;
  let extra = 0;
  if (st.actualizerUntil > tick) extra += 25;
  if (h.passives.has('famine_feast')) {
    const bonusAd = Math.max(0, h.stats.attackDamage - baseAttackDamage(h));
    extra += Math.floor(bonusAd / 25) * 5;
  }
  if (slot !== 'R' && h.passives.has('focused_will')) extra += 15;
  if (slot === 'R') {
    if (h.passives.has('scorn_hatefog')) extra += 20;
    if (h.passives.has('night_vigil')) extra += 25;
    if (h.passives.has('hexcharged_overdrive')) extra += 30;
  }
  return extra;
}

export function s16BonusAttackSpeedBps(h: Hero, tick: number): number {
  const st = h.itemState;
  if (!h.lolRules || !st) return 0;
  let bonus = 0;
  if (st.guinsooUntil > tick) bonus += st.guinsooStacks * 800;
  if (st.yunTalFlurryUntil > tick) bonus += 3000;
  if (st.fiendhunterLeft > 0 && st.fiendhunterUntil > tick) bonus += 5000;
  if (st.hexplateUntil > tick) bonus += 3000;
  if (st.bandlepipesUntil > tick) bonus += 2500;
  return bonus;
}

export function applyS16ItemStats(h: Hero, tick: number) {
  const st = h.itemState;
  if (!h.lolRules || !st) return;
  const stats = h.stats;
  if (h.passives.has('glory_stacks_maj')) {
    stats.abilityPower += st.gloryStacks * 5;
    if (st.gloryStacks >= 10) stats.moveSpeed += Math.round(stats.moveSpeed * 0.1);
  } else if (h.passives.has('glory_stacks')) {
    stats.abilityPower += Math.min(10, st.gloryStacks) * 4;
  }
  if (h.passives.has('mana_charge') && st.tearMana > 0) stats.mana += st.tearMana;
  if (h.passives.has('timeless') && st.roaPurchaseTick >= 0) {
    const stacks = Math.min(10, Math.floor((tick - st.roaPurchaseTick) / 1200));
    stats.health += stacks * 20;
    stats.mana += stacks * 20;
    stats.abilityPower += stacks * 3;
  }
  if (h.passives.has('colossal_consumption') && st.heartsteelHp > 0) stats.health += st.heartsteelHp;
  if (st.protoplasmUntil > tick) stats.health += 200;

  const bonusMana = (h.items.mana ?? 0) + (h.passives.has('mana_charge') ? st.tearMana : 0);
  if (h.passives.has('awe_hp') && bonusMana > 0) stats.health += Math.round(bonusMana * 0.15);
  if (h.passives.has('warmogs_heart')) {
    const bonusHp = Math.max(0, stats.health - baseHealthAtLevel(h));
    if (bonusHp >= 1500) stats.health += Math.round(bonusHp * 0.1);
  }
  const bonusHp = Math.max(0, stats.health - baseHealthAtLevel(h));
  if (h.passives.has('awe_ap') && bonusMana > 0) stats.abilityPower += Math.round(bonusMana * 0.02);
  if (h.passives.has('awe_ad') && stats.mana > 0) stats.attackDamage += Math.round(stats.mana * 0.02);
  if (h.passives.has('void_corruption') && bonusHp > 0) stats.abilityPower += Math.round(bonusHp * 0.02);
  if (h.passives.has('tyranny_retribution')) {
    stats.attackDamage += Math.round(bonusHp * 0.025);
    const missingRatio = h.maxHp > 0 ? Math.min(1, Math.max(0, (h.maxHp - h.hp) / h.maxHp)) : 0;
    if (missingRatio > 0) stats.attackDamage += Math.round(stats.attackDamage * 0.12 * missingRatio);
  }
  if (h.passives.has('first_light')) stats.abilityPower += Math.floor((h.items.manaRegen ?? 0) / 2) * 10;
  if (h.passives.has('eminence') && st.hubrisUntil > tick) stats.attackDamage += 15 + 2 * st.hubrisTrophies;
  if (st.rapidsUntil > tick) stats.abilityPower += 45;
  if (h.passives.has('baleful_blaze') && st.blackfireBonusBps > 0) {
    stats.abilityPower += Math.round(stats.abilityPower * st.blackfireBonusBps / 10000);
  }
  if (h.passives.has('juxtaposition') && st.terminusUntil > tick && st.terminusLight > 0) {
    const perStack = Math.round(6 + 2 * (h.level - 1) / 17);
    stats.armor += perStack * st.terminusLight;
    stats.magicResist += perStack * st.terminusLight;
  }
  if (h.passives.has('voidborn_resilience') && st.jakshoUntil > tick && tick - st.jakshoStart >= 100) {
    const bonusArmor = h.items.armor ?? 0;
    const bonusMr = h.items.magicResist ?? 0;
    stats.armor += Math.round(bonusArmor * 0.3);
    stats.magicResist += Math.round(bonusMr * 0.3);
  }
  if (st.hexopticsRangeUntil > tick) stats.attackRange += 100;
  if (h.passives.has('shipwrecker') && st.deadMansMomentum > 0) {
    stats.moveSpeed += Math.floor(st.deadMansMomentum / 5);
  }
  if (st.temperUntil > tick) stats.moveSpeed += 20;
  if (h.passives.has('fanfare') && st.bandlepipesUntil > tick) stats.moveSpeed += 20;
  if (st.frozenHeartUntil > tick) {
    stats.attacksPerThousandTicks = Math.max(1, Math.round(stats.attacksPerThousandTicks * 0.8));
  }
}

export function s16MoveSpeedFactor(h: Hero, tick: number): number {
  const st = h.itemState;
  if (!h.lolRules || !st) return 1;
  let factor = 1;
  if (st.spelldanceUntil > tick) factor *= 1.12;
  if (st.hexplateUntil > tick) factor *= 1.15;
  if (st.protoplasmUntil > tick) factor *= 1.10;
  if (st.trailblazerAuraUntil > tick) factor *= 1.15;
  return factor;
}

export function s16ExtraPenetration(source: Hero | null, tick: number): {
  flatArmorPen: number;
  armorPenBps: number;
  magicPenBps: number;
} {
  const st = source?.itemState;
  if (!source?.lolRules || !st) return { flatArmorPen: 0, armorPenBps: 0, magicPenBps: 0 };
  const flatArmorPen = source.passives.has('preparation') &&
    (st.opportunityActiveUntil > tick || tick - source.lastCombat >= 160) ? 11 : 0;
  const darkPenBps = source.passives.has('juxtaposition') && st.terminusUntil > tick ? st.terminusDark * 1000 : 0;
  return { flatArmorPen, armorPenBps: darkPenBps, magicPenBps: darkPenBps };
}

export function s16AdjustMagicResist(target: Hero, mr: number, tick: number): number {
  const st = target.itemState;
  if (!target.lolRules || !st) return mr;
  let out = mr;
  if (st.bloodletterUntil > tick && st.bloodletterStacks > 0) {
    out *= 1 - st.bloodletterStacks * 0.075;
  }
  if (st.malignanceMrShredUntil > tick) out -= 10;
  return out;
}

export function s16ModifyRawDamage(
  source: Hero | null, target: Unit, raw: number, type: DamageSpec['type'], hit: string, tick: number,
): number {
  let out = raw;
  const srcSt = source?.itemState;
  if (source?.lolRules && srcSt) {
    if (source.passives.has('cinderbloom') && (type === 'magic' || type === 'true') && target.hp * 100 < target.maxHp * 40) {
      out *= 1.2;
    }
    if (source.passives.has('void_corruption') && srcSt.riftmakerUntil > tick) {
      const secs = Math.min(4, Math.floor((tick - srcSt.riftmakerStart) / 20));
      out *= 1 + secs * 0.02;
    }
    if (hit === 'spell' && source.passives.has('focused_will') && srcSt.shojinUntil > tick) {
      out *= 1 + srcSt.shojinStacks * 0.03;
    }
    if (hit === 'spell' && srcSt.actualizerUntil > tick) {
      out *= 1.15;
    }
    if (target.type === 'hero' && srcSt.horizonTargetUntil[target.index]! > tick) {
      out *= 1.1;
    }
  }
  if (type === 'magic' && target.type === 'hero' && target.lolRules && target.itemState && target.itemState.abyssalUntil > tick) {
    out *= 1.12;
  }
  return out;
}

export function spellbladeVariantDamage(h: Hero): { damage: number; type: 'physical' | 'magic'; iceborn: boolean; doubleOnHit: boolean } {
  const baseAd = baseAttackDamage(h);
  if (ownsItem(h, 'lich_bane')) {
    return { damage: Math.round(baseAd * 0.75 + h.stats.abilityPower * 0.4), type: 'magic', iceborn: false, doubleOnHit: false };
  }
  if (ownsItem(h, 'dusk_and_dawn')) {
    return { damage: Math.round(baseAd + h.stats.abilityPower * 0.1), type: 'magic', iceborn: false, doubleOnHit: true };
  }
  if (ownsItem(h, 'iceborn_gauntlet')) {
    return { damage: Math.round(baseAd * 1.5), type: 'physical', iceborn: true, doubleOnHit: false };
  }
  if (ownsItem(h, 'trinity_force')) {
    return { damage: baseAd * 2, type: 'physical', iceborn: false, doubleOnHit: false };
  }
  return { damage: baseAd, type: 'physical', iceborn: false, doubleOnHit: false };
}

export function s16EstimateAutoBonus(
  h: Hero, target: Unit, executionTick: number,
  project: (raw: number, type: DamageSpec['type'], attack: boolean) => number,
): number {
  if (!h.lolRules) return 0;
  const st = h.itemState;
  const isStruct = target.type === 'structure';
  let extra = 0;
  if (target.type === 'minion' && h.passives.has('focus_minion')) {
    extra += project(5, 'physical', true);
  }
  if (!isStruct && h.passives.has('mist_edge')) {
    extra += project(Math.min(target.type === 'hero' ? Infinity : 100, target.hp * 0.08), 'physical', false);
  }
  if (h.spellblade > executionTick) {
    const sb = spellbladeVariantDamage(h);
    extra += project(sb.damage, sb.type, false);
  }
  if (!isStruct) {
    if (h.passives.has('icathian_bite')) extra += project(15 + Math.round(h.stats.abilityPower * 0.15), 'magic', false);
    if (h.passives.has('fray')) extra += project(Math.round(15 + (h.level - 1) * 65 / 17), 'magic', false);
    if (h.passives.has('seething_strike')) extra += project(30, 'magic', false);
    if (h.passives.has('juxtaposition')) extra += project(30, 'magic', false);
    if (h.passives.has('titanic_cleave')) extra += project(Math.round(h.maxHp * 0.01), 'physical', false);
    if (h.passives.has('shock') && target.type === 'hero') extra += project(Math.round(h.maxMana * 0.015), 'physical', false);
    if (h.passives.has('bring_it_down') && st && st.krakenCount === 2) {
      const missingRatio = target.maxHp > 0 ? Math.max(0, (target.maxHp - target.hp) / target.maxHp) : 0;
      extra += project(Math.round((150 + 5 * h.level) * (1 + 0.5 * missingRatio)), 'physical', false);
    }
  }
  if (h.passives.has('skipper') && st && st.hullbreakerCount === 4) {
    const baseAd = baseAttackDamage(h);
    const dmg = isStruct ? Math.round(baseAd * 2.5 + h.maxHp * 0.1) : Math.round(baseAd * 1.2 + h.maxHp * 0.05);
    extra += project(dmg, 'physical', false);
  }
  return extra;
}

let inS16ItemEffect = false;

export function applyS16OnAttackHit(
  w: RiftWorld, h: Hero, target: Unit, dealt: number, doubleOnHit: boolean, ops: S16CombatOps, spellEfficacyBps?: number,
) {
  const st = h.itemState;
  if (!h.lolRules || !st || inS16ItemEffect) return;
  const t = w.tick, isStruct = target.type === 'structure', ranged = isRangedHero(h);
  const scale = (spellEfficacyBps ?? 10000) / 10000;
  const impact = (unit: Unit, amount: number, type: 'physical' | 'magic' | 'true') =>
    w.damage(h, unit, amount * scale, type, 'effect');
  inS16ItemEffect = true;
  try {
    if (h.passives.has('reap')) ops.heal(w, h, h, 3 * scale);
    if (h.passives.has('essence_drain') && (!h.spec.resourceType || h.spec.resourceType === 'mana')) {
      const bonusAd = Math.max(0, h.stats.attackDamage - baseAttackDamage(h));
      h.mana = Math.min(h.maxMana, h.mana + 15 + Math.round(bonusAd * 0.1));
    }
    if (spellEfficacyBps === undefined && h.passives.has('transcendence_cd')) {
      for (const slot of ['Q', 'W', 'E'] as const) {
        if (h.skills[slot].cooldownTicks > 0) {
          h.skills[slot].cooldownTicks = Math.max(0, Math.floor(h.skills[slot].cooldownTicks * 0.85));
        }
      }
    }
    if (spellEfficacyBps === undefined && h.passives.has('practice_makes_lethal')) {
      if (st.yunTalCritBps < 2500) st.yunTalCritBps = Math.min(2500, st.yunTalCritBps + 20);
      if (st.yunTalFlurryReady > t) st.yunTalFlurryReady = Math.max(t, st.yunTalFlurryReady - 20);
      if (target.type === 'hero' && st.yunTalFlurryReady <= t) {
        st.yunTalFlurryUntil = t + 120;
        st.yunTalFlurryReady = t + 600;
        refresh(h, t);
      }
    }

    // Check Guinsoo Phantom Hit
    let triggers = doubleOnHit ? 2 : 1;
    if (!isStruct && h.passives.has('seething_strike')) {
      st.guinsooStacks = Math.min(4, (st.guinsooUntil > t ? st.guinsooStacks : 0) + 1);
      st.guinsooUntil = t + 60;
      if (st.guinsooStacks >= 4) {
        st.guinsooPhantomCount++;
        if (st.guinsooPhantomCount >= 3) { st.guinsooPhantomCount = 0; triggers = Math.max(triggers, 2); }
      }
      refresh(h, t);
    }

    // On-hit trigger loop (1x normally, 2x for Phantom Hit or Dusk & Dawn)
    for (let pass = 0; pass < triggers; pass++) {
      if (!target.hp) break;
      if (!isStruct && pass > 0 && h.passives.has('mist_edge')) {
        impact(target, Math.min(target.type === 'hero' ? Infinity : 100, target.hp * 0.08), 'physical');
      }
      if (!isStruct && h.passives.has('icathian_bite')) {
        impact(target, 15 + Math.round(h.stats.abilityPower * 0.15), 'magic');
      }
      if (!isStruct && h.passives.has('fray')) {
        impact(target, Math.round(15 + (h.level - 1) * 65 / 17), 'magic');
      }
      if (!isStruct && h.passives.has('seething_strike')) {
        impact(target, 30, 'magic');
      }
      if (!isStruct && h.passives.has('juxtaposition')) {
        impact(target, 30, 'magic');
        if (st.terminusNextDark) st.terminusDark = Math.min(3, (st.terminusUntil > t ? st.terminusDark : 0) + 1);
        else st.terminusLight = Math.min(3, (st.terminusUntil > t ? st.terminusLight : 0) + 1);
        st.terminusNextDark = !st.terminusNextDark;
        st.terminusUntil = t + 100;
        refresh(h, t);
      }
      if (!isStruct && h.passives.has('bring_it_down')) {
        st.krakenCount++;
        if (st.krakenCount >= 3) {
          st.krakenCount = 0;
          const missingRatio = target.maxHp > 0 ? Math.max(0, (target.maxHp - target.hp) / target.maxHp) : 0;
          impact(target, Math.round((150 + 5 * h.level) * (1 + 0.5 * missingRatio)), 'physical');
        }
      }
      if (!isStruct && h.passives.has('titanic_cleave')) {
        impact(target, Math.round(h.maxHp * 0.01), 'physical');
        const splash = Math.round(h.maxHp * 0.03);
        for (const u of w.enemiesIn(h, target.position, 350)) if (u !== target) impact(u, splash, 'physical');
      }
      if (!isStruct && h.passives.has('shock') && target.type === 'hero') {
        impact(target, Math.round(h.maxMana * 0.015), 'physical');
      }
      if (h.passives.has('skipper')) {
        st.hullbreakerCount++;
        if (st.hullbreakerCount >= 5) {
          st.hullbreakerCount = 0;
          const baseAd = baseAttackDamage(h);
          const bonus = isStruct ? Math.round(baseAd * 2.5 + h.maxHp * 0.1) : Math.round(baseAd * 1.2 + h.maxHp * 0.05);
          impact(target, bonus, 'physical');
        }
      }
    }

    // Bastionbreaker siege charge vs turret or epic monster
    if (st.bastionSiegeCharged && h.passives.has('sabotage_shaped_charge') &&
        (target.type === 'structure' || (target.type === 'monster' && !target.homeSide && target.kind !== 'scuttle'))) {
      st.bastionSiegeCharged = false;
      const lethality = h.items.armorPen ?? 0;
      impact(target, Math.round(300 + lethality * 2.5), 'true');
    }

    // Cleave (Tiamat / Ravenous / Stridebreaker / Profane)
    if (!isStruct && h.passives.has('cleave')) {
      const splash = Math.round(h.stats.attackDamage * (ranged ? 0.2 : 0.4));
      for (const u of w.enemiesIn(h, target.position, 350)) if (u !== target) impact(u, splash, 'physical');
    }

    // Runaan's Hurricane secondary bolts
    if (spellEfficacyBps === undefined && !isStruct && ranged && h.passives.has('winds_fury')) {
      const boltDmg = Math.round(h.stats.attackDamage * 0.55);
      let fired = 0;
      for (const u of w.enemiesIn(h, target.position, 375)) {
        if (u === target) continue;
        impact(u, boltDmg, 'physical');
        if (++fired >= 2) break;
      }
    }

    // Statikk Shiv Electrospark
    if (!isStruct && h.passives.has('electrospark')) {
      if (st.electrosparkCharges <= 0 && st.electrosparkReady <= t) {
        st.electrosparkCharges = 3;
        st.electrosparkUntil = t + 160;
        st.electrosparkReady = t + 500;
      }
      if (st.electrosparkCharges > 0 && st.electrosparkUntil > t) {
        st.electrosparkCharges--;
        let bounced = 0;
        for (const u of w.enemiesIn(h, target.position, 500)) {
          if (u === target) continue;
          impact(u, 60, 'magic');
          if (++bounced >= 3) break;
        }
      }
    }

    // Energized attacks (Stormrazor / Voltaic Cyclosword / Trailblazer)
    if (!isStruct && st.energizedCharge >= 100 &&
        (h.passives.has('bolt_energized') || h.passives.has('firmament') || h.passives.has('lead_the_way'))) {
      st.energizedCharge = 0;
      if (h.passives.has('bolt_energized')) {
        impact(target, 100, 'magic');
        h.fast = Math.max(h.fast, t + 30); h.fastBps = Math.max(h.fastBps, 4500);
      }
      if (h.passives.has('firmament')) {
        impact(target, 100, 'physical');
        ops.slow(w, target, ranged ? 2000 : 9900, 15, h);
      }
      if (h.passives.has('lead_the_way')) {
        ops.slow(w, target, 5000, 20, h);
      }
    }

    // Dead Man's Plate Shipwrecker discharge
    if (!isStruct && h.passives.has('shipwrecker') && st.deadMansMomentum >= 100) {
      st.deadMansMomentum = 0;
      impact(target, 40 + baseAttackDamage(h), 'physical');
      refresh(h, t);
    }

    // Heartsteel Colossal Consumption
    if (target.type === 'hero' && h.passives.has('colossal_consumption')) {
      const idx = target.index;
      if (st.heartsteelTargetReady[idx]! <= t && st.heartsteelChargeStart[idx]! >= 0 && t - st.heartsteelChargeStart[idx]! >= 60) {
        st.heartsteelTargetReady[idx] = t + 600;
        st.heartsteelChargeStart[idx] = -1;
        const dmg = Math.round(80 + h.maxHp * 0.06);
        const procDealt = impact(target, dmg, 'physical');
        const hpGain = Math.max(1, Math.round((procDealt || dmg) * 0.1));
        st.heartsteelHp += hpGain;
        refresh(h, t);
      }
    }
  } finally {
    inS16ItemEffect = false;
  }
}

export function s16OnSpellCast(w: RiftWorld, h: Hero, slot: SkillSlot, manaSpent: number, ops: S16CombatOps) {
  const st = h.itemState;
  if (!h.lolRules || !st) return;
  const t = w.tick;
  if (h.passives.has('mana_charge') && t >= st.tearReady && st.tearMana < 360) {
    st.tearMana = Math.min(360, st.tearMana + 6);
    st.tearReady = t + 80;
    refresh(h, t);
  }
  if (h.passives.has('eternity') && manaSpent > 0) {
    ops.heal(w, h, h, Math.max(1, Math.round(manaSpent * 0.2)));
  }
  if (slot === 'R') {
    if (h.passives.has('night_vigil')) {
      st.fiendhunterLeft = 3;
      st.fiendhunterUntil = t + 160;
      refresh(h, t);
    }
    if (h.passives.has('hexcharged_overdrive') && st.hexplateReady <= t) {
      st.hexplateUntil = t + 160;
      st.hexplateReady = t + 600;
      refresh(h, t);
    }
    if (h.passives.has('frostfire_tempest') && st.zekesReady <= t) {
      st.zekesUntil = t + 100;
      st.zekesReady = t + 900;
    }
  }
}

export function s16OnChampionHit(
  w: RiftWorld, attacker: Hero, victim: Hero, dealt: number, type: DamageSpec['type'], hit: string, ops: S16CombatOps,
) {
  const st = attacker.itemState, vst = victim.itemState;
  if (!attacker.lolRules || !st || !vst || dealt <= 0) return;
  const t = w.tick;
  const ranged = isRangedHero(attacker);

  // Riftmaker & Jak'Sho champion combat timers
  if (attacker.passives.has('void_corruption')) {
    if (st.riftmakerUntil <= t) st.riftmakerStart = t;
    st.riftmakerUntil = t + 100;
  }
  if (attacker.passives.has('voidborn_resilience')) {
    if (st.jakshoUntil <= t) st.jakshoStart = t;
    st.jakshoUntil = t + 100;
  }
  if (victim.passives.has('voidborn_resilience')) {
    if (vst.jakshoUntil <= t) vst.jakshoStart = t;
    vst.jakshoUntil = t + 100;
  }
  // Opportunity out-of-combat lethality linger
  if (attacker.passives.has('preparation') && st.opportunityActiveUntil <= t && t - attacker.lastCombat >= 160) {
    st.opportunityActiveUntil = t + 60;
  }
  // Stridebreaker Temper
  if (type === 'physical' && attacker.passives.has('temper')) {
    st.temperUntil = t + 40;
    refresh(attacker, t);
  }
  // Echoes of Helia Soul Shards
  if (attacker.passives.has('soul_siphon') && st.heliaShards < 2) {
    st.heliaShards++;
  }
  // Bloodletter's Curse Vile Decay
  if (type === 'magic' && attacker.passives.has('vile_decay')) {
    vst.bloodletterStacks = Math.min(4, (vst.bloodletterUntil > t ? vst.bloodletterStacks : 0) + 1);
    vst.bloodletterUntil = t + 120;
  }
  // Imperial Mandate detonation by an ally
  if (vst.mandateUntil > t && vst.mandateSource >= 0 && vst.mandateSource !== attacker.index && !inS16ItemEffect) {
    const owner = w.heroList[vst.mandateSource];
    vst.mandateUntil = 0;
    vst.mandateSource = -1;
    if (owner && owner.side === attacker.side) {
      inS16ItemEffect = true;
      try {
        w.damage(attacker, victim, Math.max(1, Math.round(victim.hp * 0.1)), 'magic', 'effect');
        attacker.fast = Math.max(attacker.fast, t + 40); attacker.fastBps = Math.max(attacker.fastBps, 2000);
        owner.fast = Math.max(owner.fast, t + 40); owner.fastBps = Math.max(owner.fastBps, 2000);
      } finally { inS16ItemEffect = false; }
    }
  }

  // Spell-triggered passives
  if (hit === 'spell') {
    if (attacker.passives.has('spelldance')) st.spelldanceUntil = t + 80;
    if (attacker.passives.has('focused_will')) {
      st.shojinStacks = Math.min(4, (st.shojinUntil > t ? st.shojinStacks : 0) + 1);
      st.shojinUntil = t + 120;
    }
    if (attacker.passives.has('hypershot') && distance2(attacker.position, victim.position) >= 600 ** 2) {
      st.horizonTargetUntil[victim.index] = t + 120;
    }
    if (attacker.passives.has('baleful_blaze')) {
      ops.ignite(w, attacker, victim, Math.max(1, Math.round(20 + attacker.stats.abilityPower * 0.02)), 3, true);
      vst.blackfireBurnUntil = t + 60;
      const foes = w.teams[opposite(attacker.side)];
      let burning = 0;
      for (const f of foes) if (f.hp > 0 && (f.itemState?.blackfireBurnUntil ?? 0) > t) burning++;
      st.blackfireBonusBps = burning * 400;
      refresh(attacker, t);
    }
    if (attacker.passives.has('scorn_hatefog') && attacker.lastCast?.slot === 'R' && t - attacker.lastCast.tick <= 40) {
      ops.ignite(w, attacker, victim, Math.max(1, Math.round(20 + attacker.stats.abilityPower * 0.02)), 3, true);
      vst.malignanceMrShredUntil = t + 60;
    }
    if (!inS16ItemEffect && attacker.passives.has('shock')) {
      inS16ItemEffect = true;
      try { w.damage(attacker, victim, Math.round(attacker.maxMana * 0.035), 'physical', 'effect'); }
      finally { inS16ItemEffect = false; }
    }
    if (!inS16ItemEffect && attacker.passives.has('sabotage_shaped_charge') && st.bastionSabotageReady <= t) {
      st.bastionSabotageReady = t + 120;
      const lethality = attacker.items.armorPen ?? 0;
      inS16ItemEffect = true;
      try { w.damage(attacker, victim, Math.round(30 + lethality * 1.5), 'true', 'effect'); }
      finally { inS16ItemEffect = false; }
    }
  }

  // Eclipse 2-hit proc
  if (!inS16ItemEffect && (hit === 'attack' || hit === 'spell') && attacker.passives.has('ever_rising_moon') && st.eclipseReady <= t) {
    if (st.eclipseTargetId === victim.index && t - st.eclipseHitTick <= 40) {
      st.eclipseReady = t + 120;
      st.eclipseTargetId = -1;
      const bonusAd = Math.max(0, attacker.stats.attackDamage - baseAttackDamage(attacker));
      inS16ItemEffect = true;
      try {
        w.damage(attacker, victim, Math.round(victim.maxHp * (ranged ? 0.04 : 0.06)), 'physical', 'effect');
        ops.shield(w, attacker, attacker, Math.round(160 + bonusAd * 0.4), 40, 'eclipse');
      } finally { inS16ItemEffect = false; }
    } else {
      st.eclipseTargetId = victim.index;
      st.eclipseHitTick = t;
    }
  }

  // Stormsurge Squall burst tracking
  if (!inS16ItemEffect && attacker.passives.has('squall') && st.stormsurgeReady <= t) {
    if (st.stormsurgeTargetId !== victim.index || t - st.stormsurgeStart > 50) {
      st.stormsurgeTargetId = victim.index;
      st.stormsurgeStart = t;
      st.stormsurgeAccum = dealt;
    } else {
      st.stormsurgeAccum += dealt;
    }
    if (st.stormsurgeAccum * 4 >= victim.maxHp) {
      st.stormsurgeReady = t + 600;
      st.stormsurgeAccum = 0;
      attacker.fast = Math.max(attacker.fast, t + 40); attacker.fastBps = Math.max(attacker.fastBps, 2500);
      const strikeDmg = Math.round(125 + attacker.stats.abilityPower * 0.15);
      w.later(40, () => {
        if (victim.hp > 0) w.damage(attacker, victim, strikeDmg, 'magic', 'effect');
      });
    }
  }

  // Knight's Vow heal for allied wearer when partner deals champion damage
  if (!inS16ItemEffect) {
    for (const ally of w.teams[attacker.side]) {
      if (ally === attacker || !ally.hp || !ally.passives.has('sacrifice_vow')) continue;
      if (distance2(ally.position, attacker.position) <= 1250 ** 2) {
        ops.heal(w, ally, ally, Math.max(1, Math.round(dealt * 0.1)));
        break;
      }
    }
  }
}

export function s16OmnivampHeal(w: RiftWorld, attacker: Hero, target: Unit, dealt: number, ops: S16CombatOps) {
  const st = attacker.itemState;
  if (!attacker.lolRules || !st || dealt <= 0 || inS16ItemEffect) return;
  const t = w.tick;
  let vampBps = 0;
  if (attacker.passives.has('omnivamp_item')) vampBps += 1000;
  if (attacker.passives.has('void_corruption') && st.riftmakerUntil > t && t - st.riftmakerStart >= 80) vampBps += 1000;
  if (attacker.passives.has('famine_feast')) vampBps += st.endlessFeastUntil > t ? 2500 : 1000;
  if (st.mawOmnivampUntil > t) vampBps += 1000;
  if (!vampBps) return;
  const scale = target.type === 'hero' ? 1 : 0.33;
  const amount = Math.round(dealt * vampBps * scale / 10000);
  if (amount > 0) ops.heal(w, attacker, attacker, amount);
}

export function s16OnControlApplied(w: RiftWorld, caster: Hero | undefined, victim: Unit, ops: S16CombatOps) {
  if (!caster?.lolRules || !caster.itemState || victim.type !== 'hero' || victim.side === caster.side) return;
  const t = w.tick, st = caster.itemState;
  if (caster.passives.has('hypershot')) {
    st.horizonTargetUntil[victim.index] = t + 120;
  }
  if (caster.passives.has('everlasting') && st.fimbulReady <= t) {
    st.fimbulReady = t + 160;
    ops.shield(w, caster, caster, Math.round(100 + caster.mana * 0.045), 60, 'fimbulwinter');
  }
  if (caster.passives.has('coordinated_fire') && victim.itemState) {
    victim.itemState.mandateUntil = t + 100;
    victim.itemState.mandateSource = caster.index;
  }
  if (caster.passives.has('fanfare')) {
    const dur = isRangedHero(caster) ? 80 : 160;
    for (const ally of w.teams[caster.side]) {
      if (ally.hp > 0 && ally.itemState && distance2(caster.position, ally.position) <= 900 ** 2) {
        ally.itemState.bandlepipesUntil = Math.max(ally.itemState.bandlepipesUntil, t + dur);
        refresh(ally, t);
      }
    }
  }
}

export function s16OnAllyHealOrShield(
  w: RiftWorld, source: Hero, target: Hero, amount: number, isShield: boolean, duration: number, ops: S16CombatOps,
) {
  const st = source.itemState;
  if (!source.lolRules || !st || source === target || amount <= 0) return;
  const t = w.tick;
  if (source.passives.has('rapids')) {
    st.rapidsUntil = t + 120;
    refresh(source, t);
    if (target.itemState) { target.itemState.rapidsUntil = t + 120; refresh(target, t); }
  }
  if (source.passives.has('starlit_grace')) {
    let best: Hero | null = null;
    for (const ally of w.teams[source.side]) {
      if (ally === source || ally === target || !ally.hp || distance2(target.position, ally.position) > 800 ** 2) continue;
      if (!best || ally.hp / ally.maxHp < best.hp / best.maxHp) best = ally;
    }
    if (best) {
      if (isShield) ops.shield(w, source, best, Math.max(1, Math.round(amount * 0.35)), duration || 50, 'moonstone', false, true);
      else ops.heal(w, source, best, Math.max(1, Math.round(amount * 0.3)), true);
    }
  }
  if (source.passives.has('soul_siphon') && st.heliaShards > 0) {
    const shards = st.heliaShards;
    st.heliaShards = 0;
    ops.heal(w, source, target, shards * 65, true);
    let nearest: Hero | null = null, bestD = 1100 ** 2;
    for (const foe of w.teams[opposite(source.side)]) {
      if (!foe.hp || foe.stasis > t) continue;
      const d = distance2(source.position, foe.position);
      if (d <= bestD) { bestD = d; nearest = foe; }
    }
    if (nearest) w.damage(source, nearest, shards * 55, 'magic', 'effect');
  }
}

export function s16TriggerLifeline(
  w: RiftWorld, target: Hero, damageType: DamageSpec['type'], toHealth: number, ops: S16CombatOps,
): boolean {
  const st = target.itemState;
  if (!target.lolRules || !st) return false;
  const t = w.tick, threshold = target.maxHp * 0.3;
  if (toHealth <= 0 || target.lifelineReady > t || target.hp < threshold || target.hp - toHealth >= threshold) return false;

  // Magic Lifeline (Hexdrinker / Maw of Malmortius)
  if (target.passives.has('magic_lifeline') && damageType === 'magic') {
    const isMaw = ownsItem(target, 'maw_of_malmortius');
    const bonusAd = Math.max(0, target.stats.attackDamage - baseAttackDamage(target));
    const shieldVal = isMaw ? Math.round(200 + bonusAd * 1.5) : 110 + 10 * target.level;
    ops.shield(w, target, target, shieldVal, 60, 'lifeline');
    if (isMaw) st.mawOmnivampUntil = t + 100;
    target.lifelineReady = t + 1800;
    return true;
  }
  if (!target.passives.has('lifeline')) return false;

  if (ownsItem(target, 'protoplasm_harness')) {
    const bonusArmor = target.items.armor ?? 0;
    const bonusMr = target.items.magicResist ?? 0;
    const totalHeal = Math.round(200 + (bonusArmor + bonusMr) * 2.5);
    st.protoplasmUntil = t + 100;
    st.protoplasmHealLeft = 5;
    st.protoplasmHealPerSec = Math.max(1, Math.round(totalHeal / 5));
    st.protoplasmNextTick = t + 20;
    target.lifelineReady = t + 1800;
    refresh(target, t);
    return true;
  }
  if (ownsItem(target, 'seraphs_embrace')) {
    ops.shield(w, target, target, Math.round(200 + target.mana * 0.2), 60, 'lifeline');
    target.lifelineReady = t + 1800;
    return true;
  }
  if (ownsItem(target, 'immortal_shieldbow')) {
    ops.shield(w, target, target, Math.round(400 + (target.level - 1) * 300 / 17), 60, 'lifeline');
    target.lifelineReady = t + 1800;
    return true;
  }
  // Default / Sterak's Gage
  ops.shield(w, target, target, Math.round(target.maxHp * 0.27), 65, 'lifeline');
  target.lifelineReady = t + 1500;
  return true;
}

export function s16OnHeroTakedown(w: RiftWorld, h: Hero, victim: Hero, isKiller: boolean, ops: S16CombatOps) {
  const st = h.itemState;
  if (!h.lolRules || !st) return;
  const t = w.tick;
  if (h.passives.has('glory_stacks_maj')) {
    st.gloryStacks = Math.min(25, st.gloryStacks + (isKiller ? 4 : 2));
    refresh(h, t);
  } else if (h.passives.has('glory_stacks')) {
    st.gloryStacks = Math.min(10, st.gloryStacks + (isKiller ? 2 : 1));
    refresh(h, t);
  }
  if (h.passives.has('life_from_death')) {
    const healAmt = Math.round(100 + h.stats.abilityPower * 0.25);
    for (const ally of w.teams[h.side]) {
      if (ally.hp > 0 && distance2(victim.position, ally.position) <= 650 ** 2) ops.heal(w, h, ally, healAmt);
    }
  }
  if (h.passives.has('eminence')) {
    st.hubrisTrophies++;
    st.hubrisUntil = t + 1800;
    refresh(h, t);
  }
  if (h.passives.has('preparation')) {
    h.fast = Math.max(h.fast, t + 30); h.fastBps = Math.max(h.fastBps, 2000);
  }
  if (h.passives.has('electrospark')) {
    st.electrosparkReady = 0;
  }
  if (h.passives.has('magnification')) {
    st.hexopticsRangeUntil = t + 120;
    refresh(h, t);
  }
  if (h.passives.has('famine_feast')) {
    st.endlessFeastUntil = t + 160;
  }
  if (h.passives.has('sabotage_shaped_charge')) {
    st.bastionSiegeCharged = true;
  }
}

export function s16OnHeroDeath(h: Hero, tick: number) {
  const st = h.itemState;
  if (!h.lolRules || !st) return;
  if (h.passives.has('glory_stacks_maj')) st.gloryStacks = Math.max(0, st.gloryStacks - 10);
  else if (h.passives.has('glory_stacks')) st.gloryStacks = Math.max(0, st.gloryStacks - 5);
  st.doransShieldUntil = 0;
  st.kaenicShield = 0;
  st.protoplasmHealLeft = 0;
  st.protoplasmUntil = 0;
  st.zekesUntil = 0;
  st.actualizerUntil = 0;
  st.fiendhunterLeft = 0;
  st.mandateUntil = 0;
  st.blackfireBurnUntil = 0;
  st.shieldReaverUntil = 0;
  st.bloodletterStacks = 0;
  st.bloodletterUntil = 0;
  st.malignanceMrShredUntil = 0;
  refresh(h, tick);
}

export function s16OnNonHeroKill(w: RiftWorld, h: Hero, victim: Unit, grantGold: (hero: Hero, g: number) => void, ops: S16CombatOps) {
  const st = h.itemState;
  if (!h.lolRules || !st) return;
  if (victim.type === 'minion') {
    if (h.passives.has('drain_mana')) {
      if (!h.spec.resourceType || h.spec.resourceType === 'mana') h.mana = Math.min(h.maxMana, h.mana + 4);
      else ops.heal(w, h, h, 4);
    }
    if (h.passives.has('reap') && !st.cullDone) {
      st.cullCs++;
      grantGold(h, 1);
      if (st.cullCs >= 100) {
        st.cullDone = true;
        grantGold(h, 350);
      }
    }
  }
  if (h.passives.has('desolate') && !inS16ItemEffect) {
    const bonusHp = Math.max(0, h.maxHp - baseHealthAtLevel(h));
    const boom = Math.round(25 + bonusHp * 0.035);
    inS16ItemEffect = true;
    try {
      for (const u of w.enemiesIn(h, victim.position, 350)) if (u !== victim) w.damage(h, u, boom, 'magic', 'effect');
    } finally { inS16ItemEffect = false; }
  }
}

export function updateSupportQuest(w: RiftWorld, h: Hero, ops: S16CombatOps) {
  if (!h.passives.has('support_quest')) return;
  const t = w.tick;
  const earning = ownsItem(h, 'world_atlas') || ownsItem(h, 'runic_compass');
  if (earning && h.supportQuestCharges < 3) {
    if (!h.supportQuestReady) h.supportQuestReady = Math.max(1300, t + 400);
    if (t >= h.supportQuestReady) {
      h.supportQuestCharges++;
      h.supportQuestReady = h.supportQuestCharges < 3 ? t + 400 : 0;
    }
  }
  if (t >= 600 && t % 200 === 0) {
    const gold = ownsItem(h, 'world_atlas') ? 3 : 5;
    ops.grantGold(h, gold);
  }
  if (h.hp && w.inFountain(h)) {
    const cap = ownsItem(h, 'bounty_of_worlds') ? 4 : ownsItem(h, 'runic_compass') ? 3 : 0;
    if (cap > h.supportWardCharges) h.supportWardCharges = cap;
  }
}

export function updateS16ItemTick(w: RiftWorld, h: Hero, ops: S16CombatOps) {
  const st = h.itemState;
  if (!h.lolRules || !st || !h.hp) return;
  const t = w.tick;

  // Periodic expiration refreshes
  if (t === st.guinsooUntil || t === st.yunTalFlurryUntil || t === st.fiendhunterUntil ||
      t === st.hexplateUntil || t === st.hexopticsRangeUntil || t === st.hubrisUntil ||
      t === st.rapidsUntil || t === st.temperUntil || t === st.bandlepipesUntil ||
      t === st.frozenHeartUntil || t === st.terminusUntil || t === st.protoplasmUntil ||
      t === st.jakshoUntil) {
    refresh(h, t);
  }
  if (h.passives.has('voidborn_resilience') && st.jakshoUntil > t && t - st.jakshoStart === 100) {
    refresh(h, t);
  }

  // Movement charge builders (Dead Man's Plate & Energized items)
  if (h.velocity.x || h.velocity.y) {
    if (h.passives.has('shipwrecker') && st.deadMansMomentum < 100) {
      const before = Math.floor(st.deadMansMomentum / 5);
      st.deadMansMomentum = Math.min(100, st.deadMansMomentum + 2);
      if (Math.floor(st.deadMansMomentum / 5) !== before) refresh(h, t);
    }
    if ((h.passives.has('bolt_energized') || h.passives.has('firmament') || h.passives.has('lead_the_way')) && st.energizedCharge < 100) {
      st.energizedCharge = Math.min(100, st.energizedCharge + 2);
    }
  }

  // Protoplasm Harness HoT ticks
  if (st.protoplasmHealLeft > 0 && t >= st.protoplasmNextTick) {
    st.protoplasmHealLeft--;
    st.protoplasmNextTick = t + 20;
    ops.heal(w, h, h, st.protoplasmHealPerSec);
  }

  if (t % 20 !== 0) return;

  // Passive energized recharge (5s = 100 ticks idle -> +20/sec)
  if ((h.passives.has('bolt_energized') || h.passives.has('firmament') || h.passives.has('lead_the_way')) && st.energizedCharge < 100) {
    st.energizedCharge = Math.min(100, st.energizedCharge + 20);
  }

  // Rod of Ages minute stacking refresh
  if (h.passives.has('timeless') && st.roaPurchaseTick >= 0 && st.roaStacksApplied < 10) {
    const stacks = Math.min(10, Math.floor((t - st.roaPurchaseTick) / 1200));
    if (stacks > st.roaStacksApplied) {
      st.roaStacksApplied = stacks;
      refresh(h, t);
    }
  }

  // Doran's Shield Enduring Focus regen
  if (h.passives.has('enduring_focus') && t <= st.doransShieldUntil) {
    const missingRatio = h.maxHp > 0 ? Math.min(1, Math.max(0, (h.maxHp - h.hp) / h.maxHp)) : 0;
    const base = isRangedHero(h) ? 3.3 : 5;
    ops.heal(w, h, h, Math.max(1, Math.round(base * (0.25 + 0.75 * missingRatio))));
  }

  // Warmog's Heart out-of-combat regen
  if (h.passives.has('warmogs_heart') && t - h.lastDamage >= 120) {
    const bonusHp = Math.max(0, h.maxHp - baseHealthAtLevel(h));
    if (bonusHp >= 1500) ops.heal(w, h, h, Math.round(h.maxHp * 0.05));
  }

  // Kaenic Rookern out-of-magic-combat magic shield
  if (h.passives.has('magebane') && t - st.kaenicLastMagicDamage >= 240) {
    st.kaenicShield = Math.round(h.maxHp * 0.15);
  }

  // Unending Despair periodic AoE drain
  if (h.passives.has('anguish') && t - h.lastCombat <= 60 && t >= st.unendingReady) {
    const foes = w.teams[opposite(h.side)];
    const bonusHp = Math.max(0, h.maxHp - baseHealthAtLevel(h));
    let totalDealt = 0;
    for (const foe of foes) {
      if (!foe.hp || foe.stasis > t || distance2(h.position, foe.position) > 650 ** 2) continue;
      totalDealt += w.damage(h, foe, Math.round(30 + bonusHp * 0.03), 'magic', 'effect');
    }
    if (totalDealt > 0) {
      st.unendingReady = t + 80;
      ops.heal(w, h, h, totalDealt * 2);
    }
  }

  // Zeke's Convergence active Frostfire Tempest
  if (st.zekesUntil > t) {
    for (const u of w.enemiesIn(h, h.position, 350)) {
      w.damage(h, u, 40, 'magic', 'effect');
      ops.slow(w, u, 3000, 25, h);
    }
  }

  // Diadem of Songs Crescendo Heal
  if (h.passives.has('crescendo_heal') && t - h.lastCombat <= 60) {
    let lowest: Hero | null = null;
    for (const ally of w.teams[h.side]) {
      if (ally === h || !ally.hp || ally.hp >= ally.maxHp || distance2(h.position, ally.position) > 850 ** 2) continue;
      if (!lowest || ally.hp / ally.maxHp < lowest.hp / lowest.maxHp) lowest = ally;
    }
    if (lowest) ops.heal(w, h, lowest, Math.round(15 + h.maxMana * 0.01));
  }

  // Aura items: Frozen Heart, Abyssal Mask, Trailblazer, Heartsteel charge tracking
  const foes = w.teams[opposite(h.side)];
  if (h.passives.has('winters_caress') || h.passives.has('unmake') || h.passives.has('colossal_consumption')) {
    for (const foe of foes) {
      if (!foe.hp || !foe.itemState) continue;
      const in700 = distance2(h.position, foe.position) <= 700 ** 2;
      if (in700 && h.passives.has('winters_caress')) {
        const had = foe.itemState.frozenHeartUntil > t;
        foe.itemState.frozenHeartUntil = t + 25;
        if (!had) refresh(foe, t);
      }
      if (in700 && h.passives.has('unmake')) {
        foe.itemState.abyssalUntil = t + 25;
      }
      if (h.passives.has('colossal_consumption')) {
        const idx = foe.index;
        if (in700 && st.heartsteelTargetReady[idx]! <= t) {
          if (st.heartsteelChargeStart[idx]! < 0) st.heartsteelChargeStart[idx] = t;
        } else {
          st.heartsteelChargeStart[idx] = -1;
        }
      }
    }
  }
  if (h.passives.has('lead_the_way')) {
    for (const ally of w.teams[h.side]) {
      if (ally === h || !ally.hp || !ally.itemState) continue;
      if (distance2(h.position, ally.position) <= 650 ** 2) ally.itemState.trailblazerAuraUntil = t + 25;
    }
  }
}

export function activateS16Item(
  w: RiftWorld, h: Hero, active: ItemActive, target: Unit | null, aim: Vec2, ops: S16CombatOps,
): boolean {
  const t = w.tick;
  switch (active.kind) {
    case 'qss_cleanse':
      if (!h.lolRules) return false;
      useQuicksilver(w, h);
      return true;
    case 'rocketbelt_dash': {
      if (w.skills.grounded(h) || h.rooted > t) return false;
      const dest = w.nav.landing(h.position, toward(h.position, aim, active.dashDistance), false);
      w.place(h, dest);
      onRuneMobility(h, t);
      const dmg = active.damage + Math.round(h.stats.abilityPower * active.abilityPowerBps / 10000);
      for (const u of w.enemiesIn(h, h.position, active.radius)) w.damage(h, u, dmg, 'magic', 'spell');
      return true;
    }
    case 'gunblade_bolt': {
      const victim = target?.type === 'hero' && target.side !== h.side && target.hp > 0 &&
        distance2(h.position, target.position) <= active.range ** 2
        ? target
        : w.teams[opposite(h.side)].find(e => e.hp > 0 && e.stasis <= t && distance2(h.position, e.position) <= active.range ** 2) ?? null;
      if (!victim) return false;
      const dmg = active.damage + Math.round(h.stats.abilityPower * active.abilityPowerBps / 10000);
      w.damage(h, victim, dmg, 'magic', 'spell');
      ops.slow(w, victim, active.slowBps, active.durationTicks, h);
      return true;
    }
    case 'actualizer_overdrive': {
      if (h.itemState) h.itemState.actualizerUntil = t + active.durationTicks;
      return true;
    }
    case 'ravenous_crescent': {
      const dmg = Math.round(h.stats.attackDamage * active.attackDamageBps / 10000);
      const ls = (h.items.lifeStealBps ?? 0) + runeLifeStealBps(h);
      let total = 0;
      for (const u of w.enemiesIn(h, h.position, active.radius)) total += w.damage(h, u, dmg, 'physical', 'effect');
      if (total > 0 && ls > 0) ops.heal(w, h, h, Math.round(total * ls / 10000));
      return true;
    }
    case 'titanic_crescent': {
      const dmg = active.damage + Math.round(h.maxHp * active.maxHealthBps / 10000);
      for (const u of w.enemiesIn(h, h.position, active.radius)) w.damage(h, u, dmg, 'physical', 'effect');
      return true;
    }
    case 'breaking_shockwave': {
      const dmg = Math.round(h.stats.attackDamage * active.attackDamageBps / 10000);
      for (const u of w.enemiesIn(h, h.position, active.radius)) {
        w.damage(h, u, dmg, 'physical', 'effect');
        ops.slow(w, u, active.slowBps, active.durationTicks, h);
      }
      return true;
    }
    case 'heretical_cleave': {
      for (const u of w.enemiesIn(h, h.position, active.radius)) {
        const bps = u.hp * 2 < u.maxHp ? active.executeAttackDamageBps : active.attackDamageBps;
        w.damage(h, u, Math.round(h.stats.attackDamage * bps / 10000), 'physical', 'effect');
      }
      return true;
    }
    case 'shurelya_rush': {
      for (const ally of w.teams[h.side]) {
        if (ally.hp > 0 && distance2(h.position, ally.position) <= active.radius ** 2) {
          ally.fast = Math.max(ally.fast, t + active.durationTicks);
          ally.fastBps = Math.max(ally.fastBps, active.moveSpeedBps);
        }
      }
      return true;
    }
    case 'mikael_purify': {
      const ally = target?.type === 'hero' && target.side === h.side && target.hp > 0 &&
        distance2(h.position, target.position) <= active.range ** 2
        ? target
        : w.teams[h.side]
          .filter(a => a.hp > 0 && distance2(h.position, a.position) <= active.range ** 2)
          .sort((a, b) => {
            const aCc = Number(Math.max(a.stunned, a.rooted, a.silenced, a.slow, a.taunted, a.blinded, a.polymorphed) > t);
            const bCc = Number(Math.max(b.stunned, b.rooted, b.silenced, b.slow, b.taunted, b.blinded, b.polymorphed) > t);
            return bCc - aCc || a.hp - b.hp;
          })[0] ?? h;
      ally.stunned = ally.silenced = ally.rooted = ally.slow = ally.exhaust = 0;
      if (w.lolRules) clearControl(ally, t, false);
      w.overlappingSlows.delete(ally);
      ops.heal(w, h, ally, active.healBase + active.healPerLevel * h.level);
      return true;
    }
    default:
      return false;
  }
}

export function s16SpellManaCostMultiplier(h: Hero, tick: number): number {
  if (!h.lolRules || !h.itemState || h.itemState.actualizerUntil <= tick) return 1;
  const spec = h.inventory.map(s => s && resolveItemSpec(s.itemId, true).active).find(a => a?.kind === 'actualizer_overdrive');
  return spec?.kind === 'actualizer_overdrive' ? spec.manaCostBps / 10000 : 1.5;
}
