import { lolAttackSpeedFromBps, lolAttackSpeedPerThousandTicks, lolStatAtLevel } from '@arena/protocol';
import type { LolChampionSpec, SkillSlot } from '@arena/protocol';

type Kit = LolChampionSpec['kit'];
type ProfileSkill = Omit<Kit[SkillSlot], 'targeting' | 'cooldownTicksByRank' | 'manaCostByRank'> &
  Partial<Pick<Kit[SkillSlot], 'targeting'>> & { cooldownTicksByRank: readonly number[]; manaCostByRank: readonly number[] };
type ProfilePassive = Pick<Kit['passive'], 'name' | 'description'> & Partial<Kit['passive']>;

/** Snapshot-only profiles have official spell text and costs but no authored simulation primitives. */
export type ChampionProfile = Omit<LolChampionSpec, 'kit' | 'powerSpike' | 'powerBudget'> &
  Partial<Pick<LolChampionSpec, 'powerSpike' | 'powerBudget'>> &
  { kit: Record<SkillSlot, ProfileSkill> & { passive: ProfilePassive } };

export function statAtLevel(hero: ChampionProfile, stat: keyof ChampionProfile['baseStats'], level: number) {
  const levels = level - 1, base = hero.baseStats[stat];
  const lolRules = !!(hero.lolPatch || hero.useLolNonlinearGrowth);
  if (stat === 'attacksPerThousandTicks') {
    if (lolRules) {
      if (hero.baseAttackSpeedBps !== undefined && hero.attackSpeedRatioBps !== undefined)
        return lolAttackSpeedFromBps(hero.baseAttackSpeedBps, hero.attackSpeedRatioBps, hero.attackSpeedGrowthBps ?? 0, 0, level);
      return lolAttackSpeedPerThousandTicks(base, hero.attackSpeedRatioPerThousandTicks ?? base, hero.attackSpeedGrowthBps ?? 0, 0, level);
    }
    if (hero.attackSpeedGrowthBps !== undefined)
      return Math.max(1, Math.round(base * (10000 + levels * hero.attackSpeedGrowthBps) / 10000));
  }
  if (stat === 'health' || stat === 'mana' || stat === 'attackDamage' || stat === 'armor' || stat === 'magicResist') {
    const centi = hero.growthPerLevelCenti?.[stat];
    if (lolRules) return lolStatAtLevel(base, centi ?? 100 * hero.growthPerLevel[stat], level);
    if (centi !== undefined) return base + Math.round(centi * levels / 100);
  }
  return base + levels * hero.growthPerLevel[stat];
}
