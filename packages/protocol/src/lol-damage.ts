import type { DeepReadonly } from './ids.js';
import type { LolDamageFormula } from './lol-snapshot.js';
import type { SkillPrimitiveSpecV2 } from './skills-and-heroes.js';
type Damage = Extract<SkillPrimitiveSpecV2, { id: 'P01' }>['damage'];

/** Translate the patch's normalized rank table into the simulation's fixed-point units. */
export function projectFrozenDamage(f: DeepReadonly<LolDamageFormula>, type: Damage['type'], divisor = 1): Damage {
  const divide = (values: readonly number[]) => divisor === 1 ? values : values.map(value => Math.round(value / divisor));
  const baseByRank = divide(f.baseByRank);
  const r: Partial<Record<keyof typeof f.ratiosBpsByRank, readonly number[]>> = divisor === 1 ? f.ratiosBpsByRank
    : Object.fromEntries(Object.keys(f.ratiosBpsByRank).sort().map(stat => [stat, divide(f.ratiosBpsByRank[stat as keyof typeof f.ratiosBpsByRank]!)]));
  // S16 champions start at zero AP, so bonus AP and total AP coincide in their spell calculations.
  const ap = r.abilityPower ?? r.bonusAbilityPower;
  const extra = Object.fromEntries((['magicResist','maxMana','moveSpeed','bonusMoveSpeed','basicAttackDamage','recordedDamage','expendedGrit','targetBonusHealth'] as const)
    .filter(key => r[key]).map(key => [key, r[key]]));
  return {
    formulaName: f.name, ...(divisor !== 1 && {formulaDivisor:divisor}),
    ...(Object.keys(extra).length && {extraRatiosBpsByRank:extra}),
    baseByLevelByRank: f.baseByLevelByRank?.map(divide),
    statProducts: f.statProducts?.map(p => ({...p, coefficientPpmByRank: divide(p.coefficientPpmByRank)})),
    buffRatiosBpsByRank: f.buffRatiosBpsByRank && Object.fromEntries(Object.keys(f.buffRatiosBpsByRank).sort().map(k=>[k,divide(f.buffRatiosBpsByRank![k]!)])),
    type, base: baseByRank[0]!, perRank: (baseByRank[1] ?? baseByRank[0]!) - baseByRank[0]!,
    attackDamageBps: r.attackDamage?.[0] ?? 0, abilityPowerBps: ap?.[0] ?? 0,
    bonusAttackDamageBps: r.bonusAttackDamage?.[0], missingHealthDamageBps: r.targetMissingHealth?.[0],
    bonusManaBps: r.bonusMana?.[0], bonusManaBpsByRank: r.bonusMana,
    armorBps: r.armor?.[0], bonusHealthBps: r.bonusHealth?.[0], maxHealthBps: r.maxHealth?.[0],
    bonusArmorBps: r.bonusArmor?.[0], bonusMagicResistBps: r.bonusMagicResist?.[0], targetCurrentHealthBps: r.targetCurrentHealth?.[0],
    baseByRank, attackDamageBpsByRank: r.attackDamage, bonusAttackDamageBpsByRank: r.bonusAttackDamage,
    abilityPowerBpsByRank: ap, armorBpsByRank: r.armor, maxHealthBpsByRank: r.maxHealth,
    bonusArmorBpsByRank: r.bonusArmor, bonusMagicResistBpsByRank: r.bonusMagicResist, targetCurrentHealthBpsByRank: r.targetCurrentHealth,
    bonusHealthBpsByRank: r.bonusHealth, targetMaxHealthBpsByRank: r.targetMaxHealth,
    targetMissingHealthBpsByRank: r.targetMissingHealth, lethalityBpsByRank: r.lethality, bonusAttackSpeedScaleBpsByRank: f.bonusAttackSpeedScaleBpsByRank, critScaleBps: f.critScaleBps,
    critScaleUsesCritDamage: f.critScaleUsesCritDamage,
  };
}
