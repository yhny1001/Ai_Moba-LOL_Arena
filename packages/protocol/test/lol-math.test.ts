import { expect, it } from 'vitest';
import {
  lolAttackSpeedPerThousandTicks, lolGrowthFactorBps, lolRespawnTicks, lolSharedXpFactorBps, lolStatAtLevel, lolStatCentiAtLevel,
  LOL_RESPAWN_BRW_SECONDS, LOL_S16_CONSTANTS, LOL_XP_CUMULATIVE_BY_LEVEL,
} from '../src/index.js';

it.each([
  [1, 0, 652], [2, 7200, 734], [6, 39500, 1102], [9, 67400, 1420], [11, 87750, 1652], [18, 170000, 2590],
])('samples Darius HP at level %i', (level, growth, hp) => {
  expect(lolGrowthFactorBps(level)).toBe(growth);
  expect(lolStatAtLevel(652, 11400, level)).toBe(hp);
});

it('clamps levels and rounds regen in hundredths per five seconds', () => {
  expect(lolGrowthFactorBps(-1)).toBe(0);
  expect(lolGrowthFactorBps(20)).toBe(170000);
  expect([1, 2, 6, 9, 11, 18].map(l => lolStatCentiAtLevel(1000, 95, l))).toEqual([1000, 1068, 1375, 1640, 1834, 2615]);
  expect(lolStatCentiAtLevel(660, 35, 18)).toBe(1255);
});

it('adds growth and item attack speed through the champion ratio, then applies the cap', () => {
  // Caitlyn has 34 base attacks/1,000 ticks and gains 31 per 100% bonus AS.
  expect(lolAttackSpeedPerThousandTicks(34, 31, 400, 10000, 1)).toBe(65);
  expect(lolAttackSpeedPerThousandTicks(34, 31, 400, 10000, 18)).toBe(86);
  expect(lolAttackSpeedPerThousandTicks(34, 31, 400, 40000, 18)).toBe(150);
  expect(lolAttackSpeedPerThousandTicks(34, 31, 400, 30000, 18, 0)).toBe(148);
  expect(lolAttackSpeedPerThousandTicks(34, 31, 400, -30000, 1, 0)).toBe(1);
  expect(lolAttackSpeedPerThousandTicks(31, 0, 400, 30000, 18)).toBe(31);
});

it('uses cumulative XP from level one and rounds a shared award per ally', () => {
  expect(LOL_XP_CUMULATIVE_BY_LEVEL).toEqual([
    0, 280, 660, 1140, 1720, 2400, 3180, 4060, 5040, 6120, 7300, 8580, 9960, 11440, 13020, 14700, 16480, 18360,
  ]);
  expect([0, 1, 2, 3, 4, 5].map(lolSharedXpFactorBps)).toEqual([10000, 10000, 6500, 4333, 3250, 2600]);
});

it('pins combat, lane, structure and jungle contracts in simulation units', () => {
  const { minions, turrets, monsters, smiteDamage, homeguard, kills, dragons, minionCaps, handOfBaron, ...combat } = LOL_S16_CONSTANTS;
  expect(combat).toEqual({ critDamageBps: 20000, infinityEdgeCritBonusBps: 3000, deathcapApAmpBps: 3000,
    blackCleaverShredPerStackBps: 600, blackCleaverMaxStacks: 5, steelcapsAttackReductionBps: 1000 });
  expect(homeguard).toEqual({ availableTick: 400, upgradeTick: 16800, decayTicks: 80, earlyPeakBps: 8000, earlyFloorBps: 4000, latePeakBps: 15000, lateFloorBps: 6500, respawnBps: 7500, lockoutTicks: 160, turretMargin: 500, waveMargin: 2000, homestartRefreshTick: 1100, homestartTicks: 300, homestartFadeTicks: 15, homestartBps: 17500 });
  expect(kills).toEqual({ firstBloodBonus: 100, firstBloodAssistBonus: 0 });
  expect(turrets.destroyGold).toEqual({ outerGlobal: 50, outerLocal: 0, firstTowerBonus: 300, innerGlobal: 25, sideInnerLocal: 0,
    midInnerLocal: 0, inhibitorGlobal: 25, inhibitorLocal: 0, nexusGlobal: 50, nexusLocal: 0, crystalGlobal: 50 });
  expect(dragons).toEqual({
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
  });
  expect(monsters.herald).toMatchObject({ killGold: 100, localGold: 100, localGoldRadius: 1200, killXp: 240 });
  expect(monsters.baron).toMatchObject({ spawnTick: 24000, buffTicks: 3600, buffAd: 12, buffAdPerMinute: 1.8,
    buffMaxAd: 48, buffAp: 20, buffApPerMinute: 3, buffMaxAp: 80 });
  expect(minionCaps.upgradeTicks * minionCaps.maxUpgrades).toBe(37.5 * 60 * 20);
  expect(minions.moveSpeedPerTick * 20).toBe(350);
  expect([minions.rangedBoltSpeedPerTick, minions.siegeBoltSpeedPerTick]).toEqual([33, 60]);
  expect([minions.melee, minions.ranged, minions.siege, minions.super].map(m => [m.hp, m.ad, m.gold, m.xp, m.range, m.periodTicks]))
    .toEqual([[430,11,20,62,110,16], [275,20,14,31,550,30], [750,39,50,75,300,20], [1500,180,50,75,170,24]]);
  expect(minions.super.armor).toBe(100);
  expect([turrets.outer, turrets.inner, turrets.inhibitor, turrets.nexusTurret, turrets.inhibitorCrystal, turrets.nexus].map(t => [t.hp, t.resist]))
    .toEqual([[9000,60], [5000,60], [4750,60], [3500,60], [4000,20], [5500,20]]);
  expect(turrets.inhibitorCrystal).toEqual({ hp: 4000, resist: 20, magicResist: 0, regenPerSec: 15 });
  expect(turrets.nexus).toEqual({ hp: 5500, resist: 20, magicResist: 0, regenPerSec: 20 });
  expect(minions.super.magicResist).toBe(-30);
  expect(turrets.outer).toMatchObject({
    plates: 5, plateGold: 120,
    bulwarkBaseResist: 30, bulwarkResistPerExtraHero: 5, bulwarkDurationTicks: 400, bulwarkRadius: 1000,
    fortificationEndTick: 6000, fortificationReductionBps: 5000,
  });
  expect([turrets.backdoorDamageBps, turrets.minionStructureDamageBps, turrets.siegeTurretDamageBps, turrets.superBuildingDamageBps]).toEqual([2000, 6000, 8400, 1250]);
  expect(turrets.minionDamage).toEqual({ meleeBps: 4500, rangedBps: 7000, siegeBps: 1400, superBps: 500 });
  expect(turrets.armorPenBps).toBe(3000);
  expect(turrets.heatDecayTicks).toBe(100);
  expect(turrets.attackIntervalTicks).toBe(24);
  expect(turrets.championDamage).toEqual({ base: 182, perMinute: 12, maxMinuteBonus: 168, rampPerShotBps: 5000, maxRampBps: 15000 });
  expect(turrets.tierChampionDamage).toEqual({
    outer: { base: 182, perMinute: 12, maxMinuteBonus: 168 },
    inner: { base: 187, perMinute: 12, maxMinuteBonus: 240 },
    inhibitor: { base: 187, perMinute: 12, maxMinuteBonus: 240 },
    nexus: { base: 165, perMinute: 12, maxMinuteBonus: 240 },
  });
  expect(monsters).toMatchObject({ redBuff: 2300, blueBuff: 2300, gromp: 2050, wolves: 1600, raptors: 1200, krugs: 1400,
    scuttle: 1550, dragonBase: 3625, dragonGrowthCenti: 37500, elderBase: 11500, elderGrowthCenti: 57500,
    dragonAd: 70, elderAd: 105, dragonAttackPeriodTicks: 40, dragonBreathCurrentHpBps: 500, chemtechBreathCurrentHpBps: 400,
    herald: { minLevel: 9, hp: 7000, hpGrowthCenti: 70000 },
    baron: { minLevel: 11, hp: 16300, hpGrowthCenti: 17000, ad: 175, adGrowthCenti: 2000, attackPeriodTicks: 32 },
    voidgrubs: { minLevel: 7, hp: 1300, hpGrowthCenti: 20000, maxStacks: 3, attackPeriodTicks: 40 } });
  expect(smiteDamage).toEqual([600, 900, 1200]);
  // Patch 26.01 drake and Elder health endpoints.
  expect([lolStatAtLevel(3625, 37500, 6), lolStatAtLevel(3625, 37500, 18), lolStatAtLevel(11500, 57500, 13), lolStatAtLevel(11500, 57500, 18)])
    .toEqual([5106, 10000, 17796, 21275]);
  expect(dragons).toMatchObject({ killGold: 75, killXp: 160, killXpPerLevel: 20, elderKillGold: 100,
    elderGlobalGold: 150, elderGlobalXp: 650, ancientGrudgeBpsPerStack: 1500, ancientGrudgeMaxStacks: 4 });
  expect(handOfBaron).toMatchObject({ radius: 1450, championReductionStartBps: 5000, championReductionMaxBps: 7000,
    meleeMinionReductionBps: 8500, procReductionBps: 1500, bonusRange: { melee: 75, ranged: 100, siege: 750, super: 0 },
    bonusAd: { melee: 0, ranged: 20, siege: 50, super: 0 }, siegeSplashRadius: 200, hasteBps: 5000, superAttackSpeedBps: 2500 });
});

it('matches the official LoL BRW and post-15:00 stepped TIF respawn timer curve', () => {
  expect(LOL_RESPAWN_BRW_SECONDS).toHaveLength(18);
  expect([
    lolRespawnTicks(1, 2 * 1200),
    lolRespawnTicks(3, 3 * 1200),
    lolRespawnTicks(4, 4 * 1200),
    lolRespawnTicks(6, 7 * 1200),
    lolRespawnTicks(11, 15 * 1200),
    lolRespawnTicks(11, 15 * 1200 + 20),
    lolRespawnTicks(14, 22 * 1200),
    lolRespawnTicks(18, 35 * 1200),
    lolRespawnTicks(18, 45 * 1200),
    lolRespawnTicks(18, 55 * 1200),
  ]).toEqual([
    200, // Lv1 @ 2:00 -> 10.0s
    240, // Lv3 @ 3:00 -> 12.0s
    240, // Lv4 @ 4:00 -> 12.0s
    320, // Lv6 @ 7:00 -> 16.0s
    700, // Lv11 @ 15:00 -> 35.0s
    Math.round(35 * (1 + 0.00425) * 20), // Lv11 @ 15:01 -> the started half-minute already counts
    Math.round(42.5 * (1 + 14 * 0.00425) * 20), // Lv14 @ 22:00 -> ~45.0s
    Math.round(52.5 * (1 + 0.1275 + 10 * 0.003) * 20), // Lv18 @ 35:00 -> ~60.8s
    Math.round(52.5 * (1 + 0.2175) * 20), // Lv18 @ 45:00 -> ~63.9s
    1575, // Lv18 @ 55:00 -> capped at 52.5 * 1.5 = 78.75s
  ]);
});
