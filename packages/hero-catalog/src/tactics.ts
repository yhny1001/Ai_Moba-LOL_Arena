import { SKILL_SLOTS } from '@arena/protocol';
import type { LolChampionSpec, SeatId, Side } from '@arena/protocol';

export const otherSide = (side: Side): Side => side === 'blue' ? 'red' : 'blue';
export function oppositeSeat(seat: SeatId): SeatId {
  return (seat[0] === 'B' ? 'R' + seat[1] : 'B' + seat[1]) as SeatId;
}

function readKit(hero: LolChampionSpec) {
  const effect = hero.kit.passive.effect;
  const parts = SKILL_SLOTS.flatMap(slot => hero.kit[slot].primitives);
  if (effect.kind === 'primitive') parts.push(effect.primitive);
  const steroid = parts.some(p => p.id === 'P18'), zoneControl = parts.some(p => p.id === 'P19');
  const sustain = parts.some(p => p.id === 'P18' && p.lifestealBps > 0) || parts.some(p => (p.id === 'P05' && p.healPerChampion > 0) || (p.id === 'P17' && p.mode === 'heal')) || (effect.kind === 'heal_or_shield' && effect.mode === 'heal');
  const volleys = parts.filter(p => ['P01', 'P02', 'P03', 'P11'].includes(p.id) || (p.id === 'P16' && p.effect.kind === 'beam')).length;
  const control = parts.filter(p => ['P20','P21','P25','P26'].includes(p.id) || p.id === 'P03' || p.id === 'P12' || (p.id === 'P04' && p.knockupTicks > 0)
    || (p.id === 'P06' && p.control.kind !== 'slow') || (p.id === 'P16' && p.effect.kind === 'ally_arrival')).length;
  const damageBias = parts.reduce((sum, p) => {
    const d = 'damage' in p ? p.damage : p.id === 'P18' ? p.onHitDamage : p.id === 'P14' ? p.openingDamage :
      p.id === 'P10' && p.deployable.kind === 'turret' ? p.deployable.damage :
      p.id === 'P16' && p.effect.kind === 'beam' ? p.effect.damage : undefined;
    return sum + (d?.type === 'magic' ? 1 : d?.type === 'physical' ? -1 : 0);
  }, 0);
  return {
    sustain, volleys, control, steroid, zoneControl,
    duel: steroid || parts.some(p => p.id === 'P05' || p.id === 'P15'),
    engage: parts.some(p => p.id === 'P20' || p.id === 'P03' || p.id === 'P07' || p.id === 'P16' && p.effect.kind === 'ally_arrival'),
    aoe: zoneControl || parts.some(p => p.id === 'P04' || p.id === 'P05' || p.id === 'P06'),
    carry: hero.class === 'Mage' || hero.class === 'Marksman',
    frontline: hero.class === 'Fighter' || hero.class === 'Tank',
    magic: damageBias ? damageBias > 0 : hero.class === 'Mage' || hero.class === 'Support' || hero.class === 'Tank',
    intercept: parts.some(p => p.id === 'P09'),
    vision: parts.some(p => p.id === 'P10' && p.deployable.kind === 'ward' && p.deployable.revealsStealth),
    stealth: parts.some(p => p.id === 'P14'),
    dive: parts.some(p => p.id === 'P07' || p.id === 'P14'),
    peel: zoneControl || parts.some(p => p.id === 'P06' && p.control.kind === 'knockback'),
    snipe: parts.some(p => p.id === 'P11' || (p.id === 'P16' && p.effect.kind === 'beam')),
    arrival: parts.some(p => p.id === 'P16' && p.effect.kind === 'ally_arrival'),
    finisher: parts.some(p => p.id === 'P15'),
    bypassArmor: (effect.kind === 'damage' && effect.damage.type === 'true') || parts.some(p => 'damage' in p && p.damage.type === 'true'),
  };
}
const profiles = new WeakMap<LolChampionSpec, ReturnType<typeof readKit>>();
export function combatProfile(hero: LolChampionSpec) {
  const known = profiles.get(hero);
  if (known) return known;
  const result = readKit(hero);
  if (Object.isFrozen(hero)) profiles.set(hero, result);
  return result;
}

export function compositionGain(hero: LolChampionSpec, allies: readonly LolChampionSpec[]): number {
  const kit = combatProfile(hero), team = allies.map(combatProfile);
  const sameDamage = team.filter(k => k.magic === kit.magic).length;
  const damage = sameDamage >= 3 ? -24 : team.length && !sameDamage ? 6 : 0;
  const followUp = (kit.engage && !team.some(k => k.engage) && team.some(k => k.aoe)) ||
    (kit.aoe && !team.some(k => k.aoe) && team.some(k => k.engage));
  return damage + (followUp ? 5 : 0) + (kit.frontline && !team.some(k => k.frontline) ? 4 : 0)
    + (kit.carry && team.length >= 2 && !team.some(k => k.carry) ? 6 : 0);
}

/** Mechanical advantages relevant to both the counterpick and the sealed lane plan. */
export function matchupEdge(hero: LolChampionSpec, enemy: LolChampionSpec): number {
  const own = combatProfile(hero), foe = combatProfile(enemy);
  return (own.intercept ? Math.min(foe.volleys, 3) * 3 : 0)
    + (own.vision && foe.stealth ? 9 : 0) + (own.peel && foe.dive ? 7 : 0)
    + (own.bypassArmor && foe.frontline ? 7 : 0) + (own.finisher && foe.frontline ? 4 : 0)
    + (own.dive && !foe.frontline && !foe.peel ? 5 : 0) + (own.snipe && !foe.dive && !foe.intercept ? 4 : 0);
}
export const openingTempo = { early: 5, mid: 3, balanced: 2, late: 0 } as const;
const carryThreat = { Fighter: 21, Tank: 8, Assassin: 28, Mage: 32, Marksman: 36, Support: 10 };
export function threat(hero: LolChampionSpec): number {
  const kit = combatProfile(hero);
  return carryThreat[hero.class] + (hero.powerSpike === 'late' ? 8 : 0) + Math.min(kit.control, 3) * 2
    + (kit.finisher ? 5 : 0) + (kit.snipe ? 3 : 0) + (kit.sustain ? 2 : 0);
}
