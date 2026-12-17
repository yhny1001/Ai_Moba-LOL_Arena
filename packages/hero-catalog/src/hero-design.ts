import { CHAMPION_POWER_BUDGET } from '@arena/protocol';
import type { ChampionClass, ChampionSpec, HeroKitMetadata, PowerSpike, SkillPrimitiveSpec, SkillSlot } from '@arena/protocol';
import type { ModelId } from './openrouter-snapshot.js';
import type { Damage, Technique } from './primitives.js';
import { dealsDamage } from './primitives.js';

type Passive = HeroKitMetadata['passive'];
type PassiveEffect = (damage: Damage) => Passive['effect'];
type Targeting = HeroKitMetadata['Q']['targeting'];

export function bonus(stat: Extract<Passive['effect'], { kind: 'stat_bonus' }>['stat'], bonusBps: number, durationTicks: number): PassiveEffect {
  return () => ({ kind: 'stat_bonus', stat, bonusBps, durationTicks });
}
export function bonusDamage(type: Damage['type']): PassiveEffect {
  return damage => ({ kind: 'damage', damage: { ...damage, type } });
}
export function sustain(mode: 'heal' | 'shield', amount: number, durationTicks = 0): PassiveEffect {
  return () => ({ kind: 'heal_or_shield', mode, amount, durationTicks });
}
export function proc(technique: Technique): PassiveEffect {
  return damage => ({ kind: 'primitive', primitive: technique(damage) });
}
export function passive(name: string, description: string, trigger: Passive['trigger'], cooldownTicks: number, effect: PassiveEffect) {
  return { name, description, trigger, cooldownTicks, effect };
}
export function skill(name: string, description: string, first: Technique, ...followups: Technique[]) {
  return { name, description, techniques: [first, ...followups] };
}

type Move = ReturnType<typeof skill>;
export function hero(slug: string, name: string, title: string, modelId: ModelId, weaponId: string,
  powerSpike: PowerSpike, attackRange: number, innate: ReturnType<typeof passive>, Q: Move, W: Move, E: Move, R: Move) {
  return { slug, name, title, modelId, weaponId, powerSpike, attackRange, innate, Q, W, E, R };
}
type HeroDesign = ReturnType<typeof hero>;

// Neutral class bodies. Movement ratings encode distance travelled in ten simulation ticks.
const bodies = {
  Fighter:  { hp: 611, mp: 320, ad: 4, armor: 34, mr: 33, speed: 4, rate: 2, hpGrowth: 7 },
  Tank:     { hp: 632, mp: 315, ad: 2, armor: 40, mr: 35, speed: 0, rate: 0, hpGrowth: 10 },
  Assassin: { hp: 581, mp: 300, ad: 5, armor: 29, mr: 32, speed: 8, rate: 2, hpGrowth: 4 },
  Mage:     { hp: 550, mp: 425, ad: 0, armor: 24, mr: 30, speed: 1, rate: 0, hpGrowth: 0 },
  Marksman: { hp: 564, mp: 325, ad: 3, armor: 26, mr: 29, speed: 5, rate: 3, hpGrowth: 2 },
  Support:  { hp: 585, mp: 405, ad: 1, armor: 30, mr: 34, speed: 3, rate: 1, hpGrowth: 5 },
} as const;

const curves = {
  // The same curve prices starting stats, level income, spell recovery and rank scaling across all six classes.
  early: {
    hp: 44, mp: -18, ad: 63, resist: 1, speed: 184, rate: 35,
    hpGrowth: 78, mpGrowth: 28, adGrowth: 2, armorGrowth: 3, mrGrowth: 1, rateGrowth: 1,
    cooldown: 88, ultCooldown: 1360, base: 78, perRank: 15, ratio: 5000,
  },
  mid: {
    hp: 14, mp: 0, ad: 57, resist: 0, speed: 181, rate: 34,
    hpGrowth: 92, mpGrowth: 38, adGrowth: 3, armorGrowth: 4, mrGrowth: 1, rateGrowth: 1,
    cooldown: 120, ultCooldown: 1540, base: 68, perRank: 24, ratio: 6400,
  },
  balanced: {
    hp: 0, mp: 8, ad: 55, resist: 0, speed: 179, rate: 33,
    hpGrowth: 96, mpGrowth: 42, adGrowth: 4, armorGrowth: 4, mrGrowth: 2, rateGrowth: 1,
    cooldown: 132, ultCooldown: 1620, base: 63, perRank: 26, ratio: 6800,
  },
  late: {
    hp: -38, mp: 24, ad: 48, resist: -1, speed: 176, rate: 31,
    hpGrowth: 108, mpGrowth: 50, adGrowth: 5, armorGrowth: 5, mrGrowth: 2, rateGrowth: 2,
    cooldown: 166, ultCooldown: 1920, base: 54, perRank: 39, ratio: 9200,
  },
};

function spellDamage(role: ChampionClass, spike: PowerSpike, slot: SkillSlot | 'passive', hits: number): Damage {
  const curve = curves[spike];
  const magic = role === 'Mage' || role === 'Support' || role === 'Tank';
  const weight = slot === 'R' ? 2.4 : slot === 'passive' ? 0.35 : 1;
  const scale = (n: number) => Math.round(n * weight / hits);
  return { type: magic ? 'magic' : 'physical', base: scale(curve.base), perRank: scale(curve.perRank),
    attackDamageBps: magic ? 0 : scale(curve.ratio), abilityPowerBps: magic && role !== 'Tank' ? scale(curve.ratio) : 0,
    ...(role === 'Tank' && { maxHealthBps: scale(130), bonusHealthBps: scale(180), armorBps: scale(2200) }) };
}

function targeting(first: SkillPrimitiveSpec): Targeting {
  switch (first.id) {
    case 'P04': case 'P10': case 'P13': case 'P19': return 'point';
    case 'P05': case 'P14': case 'P17': case 'P18': return 'self';
    case 'P08': case 'P12': case 'P15': return 'unit';
    case 'P16': return first.effect.kind === 'ally_arrival' ? 'unit' : 'direction';
    default: return 'direction';
  }
}

export function buildChampion(design: HeroDesign, role: ChampionClass, prototype: ChampionSpec['prototype']): ChampionSpec {
  const { slug, name, title, powerSpike, weaponId, attackRange, innate } = design;
  const body = bodies[role], curve = curves[powerSpike];
  function active(slot: SkillSlot) {
    const move = design[slot];
    const build = (hits: number) => {
      const damage = spellDamage(role, powerSpike, slot, hits);
      return move.techniques.map(make => make(damage));
    };
    const full = build(1), hits = Math.max(1, full.filter(dealsDamage).length);
    const hardControl = full.some(p => p.id === 'P04' || p.id === 'P06' && p.control.kind !== 'slow');
    const utility = full.reduce((sum, p) => sum + (p.id === 'P18' ? 0.35 : p.id === 'P19' ? (p.grounding ? 0.30 : 0.18) : 0), 0);
    const complexity = utility + (hardControl ? 0.12 : 0) + (full.length - 1) * 0.14;
    const primitives = complexity || hits > 1 ? build(hits * (1 + complexity)) : full;
    return { name: move.name, description: move.description, targeting: targeting(primitives[0]!), primitives };
  }
  function basic(slot: 'Q' | 'W' | 'E', recovery: number, mana: number): HeroKitMetadata['Q'] {
    const data = active(slot);
    const control = data.primitives.some(p => p.id === 'P04' || p.id === 'P06' && p.control.kind !== 'slow');
    const uptimeCost = data.primitives.reduce((cost, p) => cost + (p.id === 'P18' || p.id === 'P19' ? p.durationTicks : 0), 0);
    const cd = curve.cooldown + uptimeCost + recovery + (control ? 12 : 0) + 12 * (data.primitives.length - 1);
    const step = powerSpike === 'late' ? 22 : powerSpike === 'early' ? 5 : 10;
    return { ...data, cooldownTicksByRank: [cd, cd - step, cd - 2*step, cd - 3*step, cd - 4*step],
      manaCostByRank: [mana, mana + 3, mana + 6, mana + 9, mana + 12] };
  }
  const ult = curve.ultCooldown, ultStep = powerSpike === 'late' ? 480 : 220;
  const basics = { Q: basic('Q', 0, 36), W: basic('W', 48, 48), E: basic('E', 28, 42) };
  const skillOrder = (['Q','W','E'] as const).slice();
  const priority = (slot: typeof skillOrder[number]) => basics[slot].primitives.reduce((score,p) =>
    score + (p.id === 'P17' ? 120 : dealsDamage(p) ? 75 + (p.range || p.radius)/50 : p.id === 'P12' ? 40 : 0), 0) /
    basics[slot].cooldownTicksByRank[0];
  skillOrder.sort((a,b) => priority(b) - priority(a));
  return { slug, name, title, prototype, weaponId, class: role, powerSpike, powerBudget: CHAMPION_POWER_BUDGET,
    skillOrder, baseStats: { health: body.hp + curve.hp, mana: body.mp + curve.mp, attackDamage: body.ad + curve.ad, abilityPower: 0,
      armor: body.armor + curve.resist, magicResist: body.mr + curve.resist, moveSpeed: body.speed + curve.speed,
      attackRange, attacksPerThousandTicks: body.rate + curve.rate },
    growthPerLevel: { health: curve.hpGrowth + body.hpGrowth, mana: curve.mpGrowth + Math.floor((body.mp - 300) / 16),
      attackDamage: curve.adGrowth, abilityPower: 0, armor: curve.armorGrowth, magicResist: curve.mrGrowth,
      moveSpeed: 0, attackRange: 0, attacksPerThousandTicks: curve.rateGrowth },
    kit: { passive: { ...innate, effect: innate.effect(spellDamage(role, powerSpike, 'passive', 1)) },
      ...basics,
      R: { ...active('R'), cooldownTicksByRank: [ult, ult - ultStep, ult - 2*ultStep], manaCostByRank: [80, 100, 120] } },
  };
}
