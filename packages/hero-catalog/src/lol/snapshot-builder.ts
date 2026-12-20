import { CHAMPION_POWER_BUDGET, LolChampionSpecSchema, TICK_RATE_HZ, freezeData, projectFrozenDamage } from '@arena/protocol';
import type {
  AnimBinding, HeroKitMetadataV2, LolChampionSpec, LolSnapshotChampion, LolSnapshotSpell,
  SkillPrimitiveSpecV2, SkillSlot
} from '@arena/protocol';

export type Primitive = SkillPrimitiveSpecV2;
export type Damage = Extract<Primitive, { id: 'P01' }>['damage'];
export type SnapshotRow = Readonly<LolSnapshotChampion>;
export type SpellDesign = Pick<HeroKitMetadataV2['Q'], 'targeting' | 'primitives'> &
  Partial<Pick<HeroKitMetadataV2[SkillSlot], 'requiredCompanion' | 'passiveOnly' | 'castWhileMoving' | 'resetsAutoAttack' | 'charges' | 'recastWindowTicks' | 'rechargeTicksByRank'>> &
{ anim: AnimBinding; vfxOverride?: string; cooldownTicksByRank?: readonly number[] };
export interface ChampionDesign {
  weaponId: string;
  resourceType?: LolChampionSpec['resourceType'];
  weaponStance: NonNullable<LolChampionSpec['weaponStance']>;
  vfxTheme: NonNullable<LolChampionSpec['vfxTheme']>;
  archetype: NonNullable<LolChampionSpec['archetype']>;
  powerSpike: LolChampionSpec['powerSpike'];
  passive: Pick<HeroKitMetadataV2['passive'], 'trigger' | 'effect' | 'cooldownTicks'>;
  spells: Record<SkillSlot, SpellDesign>;
  traits?: Pick<LolChampionSpec, 'critChanceMultiplierBps' | 'critDamagePenaltyBps' | 'transformGear' | 'skillOrder'>;
}
export const geometry = {
  range: 0, radius: 0, width: 0, angleDeg: 0, projectileSpeed: 0, castDelayTicks: 0,
  blockedByMinions: false, canPierceTerrain: true
} as const;
export const noDamage: Damage = { type: 'physical', base: 0, perRank: 0, attackDamageBps: 0, abilityPowerBps: 0 };

// Target allegiance from the frozen ability descriptions. Secondary heals, shields
// and explosions do not necessarily land on the selected unit.
const castTargets: Readonly<Record<string, Partial<Record<SkillSlot, NonNullable<HeroKitMetadataV2['Q']['targetTeam']>>>>> = {
  alistar: { W: 'enemy' }, braum: { W: 'ally' }, galio: { R: 'ally' }, ivern: { E: 'ally' }, janna: { E: 'ally' }, kayle: { W: 'ally', R: 'ally' },
  lee_sin: { W: 'ally' }, lulu: { W: 'either', E: 'either', R: 'ally' }, milio: { E: 'ally' },
  morgana: { E: 'ally' }, nami: { W: 'either', E: 'ally' }, nunu: { Q: 'enemy' },
  orianna: { E: 'ally' }, poppy: { E: 'enemy' }, rakan: { E: 'ally' }, renata_glasc: { W: 'ally' }, senna: { Q: 'either' },
  sett: { R: 'enemy' }, soraka: { W: 'ally' }, tahm_kench: { Q: 'enemy', R: 'either' }, taric: { W: 'ally' },
  vi: { R: 'enemy' }, vladimir: { Q: 'enemy' }, volibear: { W: 'enemy' }, zilean: { E: 'either', R: 'ally' },
};

export function damage(spell: LolSnapshotSpell, type: Damage['type'], formula: number | string = 0, divisor = 1): Damage {
  const f = typeof formula === 'number' ? spell.damage.formulas[formula] : spell.damage.formulas.find(f => f.name === formula);
  if (!f) throw new Error(spell.id + ' has no frozen damage formula ' + formula);
  return projectFrozenDamage(f, type, divisor);
}
/** BIN totals for empowered attacks include the ordinary hit that the simulator already applies. */
export function bonusAfterAttack(total: Damage): Damage {
  return { ...total, attackDamageBps: total.attackDamageBps - 10000,
    attackDamageBpsByRank: total.attackDamageBpsByRank?.map(ratio => ratio - 10000) };
}
/** The match protocol learns five basic ranks and three ultimate ranks (at 6/11/16).
 * Four-rank transforms start with an innate rank; Jayce has one invariant transform rank.
 * getLolSpellRanks exposes the unprojected official arrays, including Jayce's sixth basic rank.
 */
function matchRanks(values: readonly number[], slot: SkillSlot, fourStances: boolean) {
  if (fourStances) return values;
  const size = slot === 'R' ? 3 : 5;
  if (values.length === size) return values;
  if (slot === 'R' && values.length === 4) return values.slice(1);
  return Array.from({ length: size }, (_, i) => values[Math.min(i, values.length - 1)]!);
}
export function buildSnapshotChampion(row: SnapshotRow, patch: string, design: ChampionDesign): LolChampionSpec {
  const { stats: s, simDerived: derived } = row;
  const g = derived.growthPerLevelCenti;
  const fourStances = derived.cooldownTicksByRank.R.length === 6;
  const buildSlot = (slot: SkillSlot) => {
    const spell = row.spells[slot], designSlot = design.spells[slot];
    const recast = designSlot.primitives.find(p => p.id === 'P23');
    const cooldown = designSlot.cooldownTicksByRank ?? matchRanks(derived.cooldownTicksByRank[slot], slot, fourStances);
    if (cooldown.some(ticks => !Number.isInteger(ticks) || ticks < 0)) throw new Error(row.slug + '.' + slot + ' has an invalid match cooldown');
    const bin = spell.communityDragon?.dataValuesByRank;
    const charges = bin?.mMaxAmmo?.[0];
    const recharge = bin?.mAmmoRechargeTime?.map(seconds => Math.round(seconds * TICK_RATE_HZ));
    const targetTeam = castTargets[row.slug]?.[slot];
    return {
      name: spell.name, description: spell.description, castRangeByRank: spell.range,
      ...(targetTeam && { targetTeam }),
      ...(charges && recharge && { charges, rechargeTicksByRank: matchRanks(recharge, slot, fourStances) }),
      vfxTheme: design.vfxTheme, ...(recast && { recastWindowTicks: recast.windowTicks }), ...designSlot,
      cooldownTicksByRank: cooldown, manaCostByRank: matchRanks(derived.costByRank[slot], slot, fourStances),
    };
  };
  return freezeData(LolChampionSpecSchema.parse({
    slug: row.slug, name: row.name, title: row.title, class: row.tags[0], powerBudget: CHAMPION_POWER_BUDGET,
    weaponId: design.weaponId, weaponStance: design.weaponStance, vfxTheme: design.vfxTheme, archetype: design.archetype,
    powerSpike: design.powerSpike, resourceType: design.resourceType ?? row.resourceType, hookId: row.slug, lolPatch: patch, lolChampionKey: row.key,
    baseStats: {
      health: Math.round(s.hp), mana: Math.round(s.mp), armor: Math.round(s.armor), magicResist: Math.round(s.spellblock),
      attackDamage: Math.round(s.attackdamage), abilityPower: 0, attackRange: s.attackrange,
      moveSpeed: derived.moveSpeed, attacksPerThousandTicks: derived.attacksPerThousandTicks
    },
    useLolNonlinearGrowth: true, growthPerLevelCenti: g, attackSpeedGrowthBps: derived.attackSpeedGrowthBps,
    baseAttackSpeedBps: Math.round(s.attackspeed * 10000),
    attackSpeedRatioPerThousandTicks: derived.attackSpeedRatioPerThousandTicks, attackSpeedRatioBps: derived.attackSpeedRatioBps,
    critDamageBps: derived.critDamageBps, attackWindupBps: derived.attackWindupBps,
    hpRegenPer5Centi: derived.regenPer5Centi?.health, hpRegenGrowthPer5Centi: derived.regenPer5Centi?.healthGrowth,
    mpRegenPer5Centi: derived.regenPer5Centi?.mana, mpRegenGrowthPer5Centi: derived.regenPer5Centi?.manaGrowth,
    growthPerLevel: {
      health: Math.round(g.health / 100), mana: Math.round(g.mana / 100), armor: Math.round(g.armor / 100),
      magicResist: Math.round(g.magicResist / 100), attackDamage: Math.round(g.attackDamage / 100), abilityPower: 0,
      attackRange: 0, moveSpeed: 0, attacksPerThousandTicks: 0
    },
    ...design.traits, kit: {
      passive: { name: row.passive.name, description: row.passive.description, ...design.passive },
      Q: buildSlot('Q'), W: buildSlot('W'), E: buildSlot('E'), R: buildSlot('R')
    },
  }));
}
