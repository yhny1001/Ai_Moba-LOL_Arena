import { freezeData } from './ids.js';

/** 10,000 represents one full increment of the champion's growth stat. */
export function lolGrowthFactorBps(level: number): number {
  const n = Math.min(18, Math.max(1, Math.trunc(level))) - 1;
  return n * (7025 + 175 * n);
}

export function lolStatAtLevel(base: number, growthCenti: number, level: number): number {
  return base + Math.round(growthCenti * lolGrowthFactorBps(level) / 1_000_000);
}

export function lolStatCentiAtLevel(baseCenti: number, growthCenti: number, level: number): number {
  return baseCenti + Math.round(growthCenti * lolGrowthFactorBps(level) / 10_000);
}

/** At 20 Hz, 1,000 ticks last 50 seconds. The default cap is 3.00 attacks/second. */
export function lolAttackSpeedPerThousandTicks(baseAsPer1000: number, asRatioPer1000: number,
  growthBps: number, bonusBps: number, level: number, capPer1000 = 150): number {
  const levelAsBps = Math.round(growthBps * lolGrowthFactorBps(level) / 10_000);
  const total = Math.max(1, baseAsPer1000 + Math.round(asRatioPer1000 * (levelAsBps + bonusBps) / 10_000));
  return capPer1000 > 0 ? Math.min(capPer1000, total) : total;
}

/** Keep both official rates in attacks/second × 10,000 until the final 50-second tick projection. */
export function lolAttackSpeedFromBps(baseBps: number, ratioBps: number, growthBps: number,
  bonusBps: number, level: number, capPer1000 = 150): number {
  const bonus = bonusBps * 10_000 + growthBps * lolGrowthFactorBps(level);
  const attacks = Math.max(1, Math.round((baseBps * 100_000_000 + ratioBps * bonus) / 20_000_000_000));
  return capPer1000 > 0 ? Math.min(capPer1000, attacks) : attacks;
}

/** Index zero is level one. */
export const LOL_XP_CUMULATIVE_BY_LEVEL: readonly number[] = Object.freeze([
  0, 280, 660, 1140, 1720, 2400, 3180, 4060, 5040, 6120, 7300, 8580, 9960, 11440, 13020, 14700, 16480, 18360,
]);

export function lolSharedXpFactorBps(allyCount: number): number {
  return allyCount <= 1 ? 10_000 : Math.round(13_000 / allyCount);
}

export const LOL_RESPAWN_BRW_SECONDS: readonly number[] = Object.freeze([
  10, 10, 12, 12, 14, 16, 20, 25, 28, 32.5, 35, 37.5, 40, 42.5, 45, 47.5, 50, 52.5,
]);

/** Official respawn timer: BRW plus a time increase factor stepped every started half-minute after 15:00, capped at 50%. */
export function lolRespawnTicks(level: number, tick: number): number {
  const idx = Math.min(18, Math.max(1, Math.trunc(level))) - 1;
  const brw = LOL_RESPAWN_BRW_SECONDS[idx]!;
  const halves = (fromMinute: number) => Math.ceil((tick - fromMinute * 1200) / 600);
  let tif = 0;
  if (tick >= 45 * 1200) tif = Math.min(0.5, 0.2175 + halves(45) * 0.0145);
  else if (tick >= 30 * 1200) tif = 0.1275 + halves(30) * 0.003;
  else if (tick >= 15 * 1200) tif = halves(15) * 0.00425;
  return Math.round(brw * (1 + tif) * 20);
}

export const LOL_S16_CONSTANTS = freezeData({
  critDamageBps: 20_000, infinityEdgeCritBonusBps: 3000, deathcapApAmpBps: 3000,
  blackCleaverShredPerStackBps: 600, blackCleaverMaxStacks: 5, steelcapsAttackReductionBps: 1000,
  homeguard: { availableTick: 400, upgradeTick: 16800, decayTicks: 80, earlyPeakBps: 8000, earlyFloorBps: 4000, latePeakBps: 15000, lateFloorBps: 6500, respawnBps: 7500, lockoutTicks: 160, turretMargin: 500, waveMargin: 2000, homestartRefreshTick: 1100, homestartTicks: 300, homestartFadeTicks: 15, homestartBps: 17500 },
  kills: { firstBloodBonus: 100, firstBloodAssistBonus: 0 },
  dragons: {
    /** Drake XP is 160 at level 6 plus 20 per level (400 at 18). Elder grants no local XP. */
    killGold: 75, killXp: 160, killXpPerLevel: 20, elderKillGold: 100, elderGlobalGold: 150, elderGlobalXp: 650,
    ancientGrudgeBpsPerStack: 1500, ancientGrudgeMaxStacks: 4,
    infernal: { statBps: 300, cooldownTicks: 60, radius: 250, damage: 100, bonusAdBps: 2250, apBps: 1350, bonusHpBps: 275 },
    mountain: { resistBps: 500, outOfCombatTicks: 100, shield: 220, bonusAdBps: 1600, apBps: 1300, bonusHpBps: 1300 },
    ocean: { missingHpPerSecondBps: 40, cooldownTicks: 80, durationTicks: 80, nonChampionBps: 3000,
      heal: 150, bonusAdBps: 2500, apBps: 1500, bonusHpBps: 700, mana: 100, maxManaBps: 350 },
    cloud: { slowResistBps: 500, maxSlowResistBps: 5000, outOfCombatMoveSpeedBps: 500, outOfCombatTicks: 100,
      soulMoveSpeedBps: 1500, burstMoveSpeedBps: 5000, burstTicks: 120, burstCooldownTicks: 600 },
    hextech: { abilityHaste: 5, attackSpeedBps: 500, cooldownTicks: 160, radius: 400, secondaryTargets: 3,
      damage: 25, maxDamage: 50, meleeSlowBps: 4500, rangedSlowBps: 3500, slowBpsPerBonusAd: 3,
      slowBpsPerAp: 1, bonusHpPerSlowBp: 10, maxSlowBps: 9900, slowTicks: 40 },
    chemtech: { tenacityBps: 600, healShieldBps: 600, lowHealthBps: 5000, damageBonusBps: 1300, damageReductionBps: 1300 },
  },
  minionCaps: {
    upgradeTicks: 1800, maxUpgrades: 25,
    melee: { hpPerUpgrade: 34, adPerUpgrade: 1 },
    ranged: { hpPerUpgrade: 12, adPerUpgrade: 2, maxBonusHp: 210, maxBonusAd: 35 },
    siege: { hpPerUpgrade: 75, adPerUpgrade: 1.5, lateAdPerUpgrade: 4, lateUpgrade: 5 },
    super: { hpPerUpgrade: 100, adPerUpgrade: 10 },
  },
  minions: {
    moveSpeedPerTick: 17.5,
    rangedBoltSpeedPerTick: 33,
    siegeBoltSpeedPerTick: 60,
    melee: { hp: 430, ad: 11, gold: 20, xp: 62, range: 110, periodTicks: 16 },
    ranged: { hp: 275, ad: 20, gold: 14, xp: 31, range: 550, periodTicks: 30 },
    siege: { hp: 750, ad: 39, gold: 50, xp: 75, range: 300, periodTicks: 20 },
    super: { hp: 1500, ad: 180, armor: 100, magicResist: -30, gold: 50, xp: 75, range: 170, periodTicks: 24 },
  },
  turrets: {
    destroyGold: { outerGlobal: 50, outerLocal: 0, firstTowerBonus: 300, innerGlobal: 25, sideInnerLocal: 0,
      midInnerLocal: 0, inhibitorGlobal: 25, inhibitorLocal: 0, nexusGlobal: 50, nexusLocal: 0, crystalGlobal: 50 },
    outer: {
      hp: 9000, plates: 5, plateGold: 120, resist: 60,
      bulwarkBaseResist: 30, bulwarkResistPerExtraHero: 5, bulwarkDurationTicks: 400, bulwarkRadius: 1000,
      fortificationEndTick: 6000, fortificationReductionBps: 5000,
    },
    inner: { hp: 5000, resist: 60 },
    inhibitor: { hp: 4750, resist: 60, regenPerSec: 3 },
    nexusTurret: { hp: 3500, resist: 60, regenPerSec: 6 },
    inhibitorCrystal: { hp: 4000, resist: 20, magicResist: 0, regenPerSec: 15 },
    nexus: { hp: 5500, resist: 20, magicResist: 0, regenPerSec: 20 },
    /** Turret-only Reinforced Armor while no enemy minion or Herald is nearby. Inhibitors and the Nexus have no such passive. */
    backdoorDamageBps: 2000,
    /** Minions deal 60% to every structure; siege minions deal 84% to turrets and super minions 12.5% to non-turret structures. */
    minionStructureDamageBps: 6000, siegeTurretDamageBps: 8400, superBuildingDamageBps: 1250,
    armorPenBps: 3000,
    attackIntervalTicks: 24,
    heatDecayTicks: 100,
    minionDamage: { meleeBps: 4500, rangedBps: 7000, siegeBps: 1400, superBps: 500 },
    championDamage: { base: 182, perMinute: 12, maxMinuteBonus: 168, rampPerShotBps: 5000, maxRampBps: 15000 },
    tierChampionDamage: {
      outer: { base: 182, perMinute: 12, maxMinuteBonus: 168 },
      inner: { base: 187, perMinute: 12, maxMinuteBonus: 240 },
      inhibitor: { base: 187, perMinute: 12, maxMinuteBonus: 240 },
      nexus: { base: 165, perMinute: 12, maxMinuteBonus: 240 },
    },
  },
  monsters: {
    redBuff: 2300, blueBuff: 2300, gromp: 2050, wolves: 1600, raptors: 1200, krugs: 1400, scuttle: 1550,
    campRespawnTicks: 2700, buffRespawnTicks: 6000, scuttleRespawnTicks: 3000,
    campGold: { red_buff: 90, blue_buff: 90, gromp: 80, wolves: 85, raptors: 85, krugs: 100, scuttle: 65 },
    campGoldStepPer3Min: 4, campGoldMaxBonus: 24,
    scuttleGoldStepPer3Min: 5, scuttleGoldMaxBonus: 30,
    scuttleBaseXp: 130, scuttleXpStepPer3Min: 15, scuttleMaxBonusXp: 120,
    junglePetTreatGold: 15,
    /** Health uses the standard stat curve: base + growth x (L-1)(0.7025 + 0.0175(L-1)), drakes from level 6, Elder from 13. */
    dragonBase: 3625, dragonGrowthCenti: 37500, elderBase: 11500, elderGrowthCenti: 57500,
    dragonAd: 70, elderAd: 105, dragonAttackPeriodTicks: 40, dragonBreathCurrentHpBps: 500, chemtechBreathCurrentHpBps: 400,
    epicArmor: 34, epicArmorGrowthCenti: 800, epicMagicResist: 32, epicMagicResistGrowthCenti: 400,
    patienceTicks: 60, recoveryPeriodTicks: 20, recoveryBps: 800,
    baron: {
      minLevel: 11, hp: 16300, hpGrowthCenti: 17000, ad: 175, adGrowthCenti: 2000, adCap: 520,
      range: 955, attackPeriodTicks: 32, spellEveryAttacks: 6, spellRadius: 220,
      corrosionPeriodTicks: 20, corrosionDurationTicks: 160, corrosionMaxHalfPoints: 100,
      gazeDurationTicks: 300, gazeDamageBps: 5000,
      spawnTick: 24000, respawnTicks: 7200, buffTicks: 3600, killGold: 100, globalGold: 150, globalXp: 650,
      buffAd: 12, buffAdPerMinute: 1.8, buffMaxAd: 48, buffAp: 20, buffApPerMinute: 3, buffMaxAp: 80,
    },
    herald: {
      minLevel: 9, hp: 7000, hpGrowthCenti: 70000,
      range: 180, leashRadius: 750, attackPeriodTicks: 32,
      eyeDamageBps: 1200, eyeCooldownTicks: 200, eyeAttackRefundTicks: 50, eyeMinHpBps: 1500,
      spawnTick: 18000, retireTick: 23900, combatRetireTick: 24000,
      killGold: 100, localGold: 100, localGoldRadius: 1200, killXp: 240, chargeDamage: 3000,
    },
    voidgrubs: {
      minLevel: 7, hp: 1300, hpGrowthCenti: 20000, baseAd: 10, adGrowthPerMinuteCenti: 250,
      range: 500, leashRadius: 700, attackPeriodTicks: 40, spawnTick: 9600, retireTick: 17700, combatRetireTick: 17900,
      siblingMissingHealBps: 2500, siblingMaxHealBps: 1200, killGold: 20, globalGold: 10, killXp: 75,
      cs: 2, maxStacks: 3, turretDamagePerStack: 8, turretPeriodTicks: 40,
    },
  },
  smiteDamage: [600, 900, 1200],
  /** Hand of Baron minion empowerment, per minion type. */
  handOfBaron: {
    radius: 1450, escortSpeedBps: 9250, escortSpeedCapPerTick: 25,
    championReductionStartBps: 5000, championReductionMaxBps: 7000, championReductionPerMinuteBps: 100,
    meleeMinionReductionBps: 8500, procReductionBps: 1500,
    bonusRange: { melee: 75, ranged: 100, siege: 750, super: 0 }, bonusAd: { melee: 0, ranged: 20, siege: 50, super: 0 },
    siegeStructureBaseBps: 20000, siegeStructureBonusBps: 30000, siegeUnitBonusBps: 20000, siegeSplashRadius: 200,
    meleeHasteRadius: 500, superHasteRadius: 800, hasteBps: 5000, superAttackSpeedBps: 2500,
  },
} as const);

export function lolMinionGoldAtSpawn(kind: 'melee' | 'ranged' | 'siege' | 'super', tick: number): number {
  const { minions, minionCaps } = LOL_S16_CONSTANTS;
  return minions[kind].gold + (kind === 'siege' || kind === 'super' ? Math.floor(tick / minionCaps.upgradeTicks) : 0);
}
