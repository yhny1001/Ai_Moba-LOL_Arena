import { frozenCalculation, frozenValue } from './frozen-numbers.js';
import { cancelHomeguard, updateHomeguard } from './homeguard.js';
import { clearWardVision } from './vision-score.js';
import { channelControlled } from './hooks/channel.js';
import { zapDamage } from './hooks/zeri.js';
import { pitMonsterRetired } from './s16-epics.js';
import { closeRecast, consumeEmpower, endForm, insideStage, releaseAttack, setMark, stackMark } from './advanced.js';
import { ITEM_CATALOG, LOL_S16_CONSTANTS, RANGED_ATTACK_MIN_RANGE, RIFT_MAP_SPEC, TICK_RATE_HZ, lolRespawnTicks, lolSharedXpFactorBps, lolStatCentiAtLevel, resolveItemSpec } from '@arena/protocol';
import type { HeroKitMetadata, SkillSlot, TickAction, Vec2 } from '@arena/protocol';
import { BASIC_MISSILE_SPEED, activeKit, activeInventory, baseAttackDamage, baseHealthAtLevel, chargedSkillPower, chargeMultiplier, chargeProgress, chargeReleaseShape,
  blackShield, critChanceBps, isGroveCamp, experience, grantGold, hasMagazineMana, initialResource, lolAttackWindupTicks, lolCritMultiplierBps, opposite, refresh, setStasis, skillPower } from './entities.js';
import type { CastToken, DamageSpec, Hero, Monster, ReleasedAttack, Unit } from './entities.js';
import { baronEmpowered, callForHelp, changeFocus, killedMinion, killedMonster, summonHerald, triggerTurretCallForHelp, vulnerable } from './battlefield.js';
import { handOfBaronTakenBps, isTeleportAnchoredMinion, lolBaronEmpowered } from './minion-aggro.js';
import { distance2, point, segmentDistance2, toward } from './navigation.js';
import { activeIndex, equip, trinketSpec } from './shop.js';
import {
  activateS16Item, applyS16OnAttackHit, s16AdjustMagicResist, s16CanSupportExecuteMinion, s16EstimateAutoBonus,
  s16ExtraAbilityHaste, s16ExtraHealShieldPowerBps, s16ExtraPenetration, s16ModifyRawDamage, s16OmnivampHeal,
  s16OnAllyHealOrShield, s16OnChampionHit, s16OnControlApplied, s16OnHeroDeath, s16OnHeroTakedown,
  s16TriggerLifeline, s16TriggerSupportPoke, spellbladeVariantDamage, updateS16ItemTick, updateSupportQuest,
} from './s16-items.js';
import type { S16CombatOps } from './s16-items.js';
import {
  advanceRuneBurns, beforeRuneDamage, beginConquerorImpact, darkHarvestCredit, finishConquerorImpact, graspCombat, guardianCheck, inGlacialZone,
  onRuneAid, onRuneDeath, onRuneHit, onRunePetHit, onRuneTakedown, restoreSpellbookSlot, runeChampionCombat, runeDamageAmp,
  spellbookSmiteDamage, updateKeystone,
} from './keystones.js';
import {
  bonePlatingReduce, deepWard, hexflash, onRuneChampionDamaged, onRuneImpair, onRuneMobility, onRuneShieldGained, onRuneSummonerCast,
  onRuneUnitDeath, revitalizeFactor, runeAbilityHaste, runeHealShieldPowerBps, runeItemCooldown, runeLifeStealBps,
  runeSummonerCooldown, runeTenacityBps, runeTrinketCooldown, timeWarpHeal,
} from './rune-effects.js';
import { clearControl, clearTaunt, mossShield, onS16MechanicHit } from './s16-mechanics.js';
import type { RiftWorld } from './world.js';

const dragons = LOL_S16_CONSTANTS.dragons;
export type Hit = 'attack' | 'spell' | 'effect' | 'execute' | 'deferred' | 'proc' | 'smite';
export const s16CombatOps: S16CombatOps = {
  heal: (w, source, target, amount, fromChain) => heal(w, source, target, amount, fromChain),
  shield: (w, source, target, amount, duration, effect, stackReturn, fromChain) => shield(w, source, target, amount, duration, effect, stackReturn, fromChain),
  slow: (w, target, bps, ticks, caster) => slow(w, target, bps, ticks, caster),
  ignite: (w, src, target, amount, count, magic, elder, summoner) => ignite(w, src, target, amount, count, magic, elder, summoner),
  equip: (h, tick) => equip(h, tick, h.lolRules),
  grantGold: (h, amount) => grantGold(h, amount),
};
export function owner(u: Unit | null): Hero | null { return u?.type === 'hero' ? u : u?.type === 'summon' ? u.owner : null; }
function corrosion(h: Hero, tick: number) {
  return h.corrosionUntil > tick ? h.corrosionHalfPoints / 2 : 0;
}
function diceMultiplier(u: Unit, tick: number) {
  const { dice, dented, crushing_blow, dragon_strike } = u.marks;
  let multiplier = 1;
  for (const mark of [dice, dented, crushing_blow, dragon_strike])
    if (mark && mark.expiresTick > tick) multiplier *= 1 - (mark.payload ?? 0) / 10000;
  return multiplier;
}
function armorAfterShred(h: Hero, tick: number) {
  const perStack = h.lolRules ? LOL_S16_CONSTANTS.blackCleaverShredPerStackBps / 10000 : 0.05;
  return (h.stats.armor - corrosion(h, tick)) * (1 - (h.shredUntil > tick ? h.armorStacks * perStack : 0)) * diceMultiplier(h, tick);
}
export function mitigated(source: Hero | null, target: Unit, raw: number, type: DamageSpec['type'], tick: number, platingResist = 0): number {
  let resist = 0, negativeResistance = 0;
  const ignoresPenetration = target.type === 'structure' && target.kind !== 'turret' && source?.lolRules;
  const extraPen = source?.lolRules ? s16ExtraPenetration(source, tick) : null;
  if (type === 'physical') {
    if (target.type === 'hero') {
      resist = armorAfterShred(target, tick);
      if (target.corrosionUntil > tick) negativeResistance = Math.min(0, resist);
    } else resist = target.type === 'structure' ? target.resistance + platingResist : target.type === 'minion' || target.type === 'monster' ? target.armor * diceMultiplier(target, tick) : target.resists?.armor ?? 10;
    if (!ignoresPenetration) {
      const pctPen = Math.max(source?.items.armorPenBps ?? 0, extraPen?.armorPenBps ?? 0);
      const flatPen = (source?.items.armorPen ?? 0) + (extraPen?.flatArmorPen ?? 0);
      const innatePen = source?.hooks?.armorPenetrationBps?.(source, tick) ?? 0;
      resist = resist * (1 - pctPen / 10000) * (1 - innatePen / 10000) - flatPen;
    }
  } else if (type === 'magic') {
    resist = target.type === 'hero' ? s16AdjustMagicResist(target, target.stats.magicResist - corrosion(target, tick) + (target.absorbUntil > tick ? target.absorbStacks * 5 : 0), tick) :
      target.type === 'structure' ? target.magicResistance + platingResist : target.type === 'monster' ? target.magicResist : target.type === 'summon' ? target.resists?.magicResist ?? 15 : target.type === 'minion' ? target.magicResist ?? 15 : 15;
    if ((target.type === 'hero' && target.corrosionUntil > tick) || target.type === 'minion') negativeResistance = Math.min(0, resist);
    if (!ignoresPenetration) {
      const pctPen = Math.max(source?.items.magicPenBps ?? 0, extraPen?.magicPenBps ?? 0);
      const innatePen = source?.hooks?.magicPenetrationBps?.(source, tick) ?? 0;
      resist = resist * (1 - pctPen / 10000) * (1 - innatePen / 10000) - (source?.items.magicPen ?? 0);
    }
  }
  if (source?.spec.damageDealtBps) raw *= source.spec.damageDealtBps / 10000;
  if (target.type === 'hero' && target.spec.damageTakenBps) raw *= target.spec.damageTakenBps / 10000;
  if (negativeResistance < 0) return Math.max(0, Math.floor(raw * (2 - 100 / (100 - negativeResistance))));
  return Math.max(0, Math.floor(raw * 100 / (100 + Math.max(0, resist))));
}
function turretMitigated(target: Hero, raw: number, tick: number): number {
  const armor = armorAfterShred(target, tick);
  const resist = armor * (1 - LOL_S16_CONSTANTS.turrets.armorPenBps / 10000);
  const scaled = target.spec.damageTakenBps ? raw * target.spec.damageTakenBps / 10000 : raw;
  if (armor < 0 && target.corrosionUntil > tick) return Math.max(0, Math.floor(scaled * (2 - 100 / (100 - armor))));
  return Math.max(0, Math.floor(scaled * 100 / (100 + Math.max(0, resist))));
}
function healShieldPowerBps(source: Hero) {
  return (source.items.healShieldPowerBps ?? 0) + s16ExtraHealShieldPowerBps(source) +
    (source.lolRules ? runeHealShieldPowerBps(source) + source.dragonBuffs.chemtech * dragons.chemtech.healShieldBps + (source.elementalNav?.chemtechZone(source.position)?.healShieldBps ?? 0) : 0);
}
function healMultiplier(w: RiftWorld, source: Hero, target: Hero) {
  const hspBps = healShieldPowerBps(source);
  const visage = target.lolRules && target.passives.has('boundless_vitality') ? 1.25 : 1;
  const rev = source.lolRules ? revitalizeFactor(source, target) : 1;
  return (1 + hspBps / 10000) * visage * rev * (target.grievous > w.tick ? 0.6 : 1);
}
export function heal(w: RiftWorld, source: Hero, target: Hero, amount: number, fromChain = false) {
  if (!target.hp) return;
  restoreHealth(w, source, target, Math.round(amount * healMultiplier(w, source, target)), fromChain);
}
function restoreHealth(w: RiftWorld, source: Hero, target: Hero, hp: number, fromChain: boolean) {
  const limit = target.stacks.dismounted && !target.stacks.riderHp ? target.stacks.riderMax! : target.maxHp;
  if (source.passives.has('overheal') && target.hp + hp > limit) {
    const excess = Math.min(150, target.hp + hp - limit);
    if (target.lolRules) {
      if (target.shield) expireShields(w, target);
      const i = target.index, prior = w.overhealShield[i]!;
      const next = Math.max(prior, shieldAmount(source, excess, target, w.tick));
      target.shield += next - prior; w.overhealShield[i] = next; w.overhealUntil[i] = w.tick + 100;
    } else shield(w, source, target, excess, 100);
  }
  const before = target.hp;
  target.hp = Math.min(limit, target.hp + hp);
  if (target.stacks.riderHp)
    target.stacks.riderHp = Math.max(target.stacks.riderHp,target.hp - (target.maxHp - target.stacks.riderMax!));
  if (target !== source && target.side === source.side)
    w.recorder?.combat?.record(w.tick, source.seatId, target, 'heal', target.hp - before);
  if (!fromChain && hp > 0 && w.aidObservers.length)
    for (const ally of w.aidObservers) if (ally.hp && ally.side === target.side) ally.hooks!.allyAid!(w, ally, source, target, hp, 'heal', 0);
  if (target !== source && source.passives.has('inspire')) { target.inspired = w.tick + 120; refresh(target, w.tick); }
  if (!fromChain && target !== source && source.lolRules) s16OnAllyHealOrShield(w, source, target, hp, false, 0, s16CombatOps);
}
function shieldAmount(source: Hero, amount: number, target?: Hero, tick = 0) {
  const hspBps = healShieldPowerBps(source);
  const visage = target?.lolRules && target.passives.has('boundless_vitality') ? 1.25 : 1;
  const rev = source.lolRules && target ? revitalizeFactor(source, target) : 1;
  const reaver = target?.lolRules && target.itemState && target.itemState.shieldReaverUntil > tick
    ? (10000 - target.itemState.shieldReaverBps) / 10000 : 1;
  return Math.round(amount * (1 + hspBps / 10000) * visage * rev * reaver);
}
export function graniteShield(w: RiftWorld, h: Hero) {
  const amount = shieldAmount(h, h.maxHp / 10, h, w.tick);
  const prior = h.graniteShield;
  h.shield += amount - prior; h.graniteShield = amount;
  if (h.lolRules && amount > prior) onRuneShieldGained(h, amount - prior, 100, w.tick);
  if (!prior && h.skills.W.rank) refresh(h, w.tick);
}
export function shield(w: RiftWorld, source: Hero, target: Hero, amount: number, duration: number, effect = 'passive', stackReturn = false, fromChain = false) {
  if (!target.hp) return;
  const value = shieldAmount(source, amount, target, w.tick);
  if (target.lolRules) {
    if (target.shield) expireShields(w, target);
    const layers = target.temporaryShields;
    let i = 0;
    while (i < layers.length && (layers[i]!.source !== source.seatId || layers[i]!.effect !== effect)) i++;
    const prior = layers[i], previous = prior?.amount ?? 0;
    const next = stackReturn ? Math.min(value * 2, value + previous) : value;
    if (next > 0 && next >= previous) {
      const layer = prior ?? { source: source.seatId, effect, amount: 0, expires: 0 };
      const expires = w.tick + duration;
      layer.expires = next === previous ? Math.max(layer.expires, expires) : expires;
      layer.amount = next;
      target.shield += next - previous;
      // Earliest expiry is at the end, so absorbing or expiring an entry only needs a pop.
      while (i > 0 && layers[i - 1]!.expires < layer.expires) { layers[i] = layers[i - 1]!; i--; }
      while (i + 1 < layers.length && layers[i + 1]!.expires > layer.expires) { layers[i] = layers[i + 1]!; i++; }
      layers[i] = layer;
      target.shieldUntil = layers[layers.length - 1]!.expires;
    }
    if (value > 0) onRuneShieldGained(target, value, duration, w.tick);
  } else {
    target.shield = Math.max(target.shield, value);
    target.shieldUntil = Math.max(target.shieldUntil, w.tick + duration);
  }
  if (source !== target && source.passives.has('inspire')) { target.inspired = w.tick + 120; refresh(target, w.tick); }
  if (!fromChain && value > 0 && w.aidObservers.length)
    for (const ally of w.aidObservers) if (ally.hp && ally.side === target.side) ally.hooks!.allyAid!(w, ally, source, target, value, 'shield', duration);
  if (!fromChain && source !== target && source.lolRules) {
    if (effect === 'Q' || effect === 'W' || effect === 'E' || effect === 'R') onRuneAid(w, source, target);
    s16OnAllyHealOrShield(w, source, target, value, true, duration, s16CombatOps);
  }
}
function expireShields(w: RiftWorld, h: Hero) {
  const t = w.tick, i = h.index;
  if (h.shieldUntil && h.shieldUntil <= t) {
    const layers = h.temporaryShields;
    while (layers.length && layers[layers.length - 1]!.expires <= t) h.shield -= layers.pop()!.amount;
    h.shieldUntil = layers.at(-1)?.expires ?? 0;
    if (!layers.length) h.shield = h.graniteShield + h.mountainSoulShield + h.mossShield + w.overhealShield[i]!;
  }
  if (w.overhealUntil[i] && w.overhealUntil[i]! <= t) {
    h.shield -= w.overhealShield[i]!; w.overhealShield[i] = w.overhealUntil[i] = 0;
  }
}
export function magicShield(w: RiftWorld, source: Hero, target: Hero, amount: number, ticks: number, effect: string, blocksControl = false) {
  shield(w,source,target,amount,ticks,effect);
  const layer = target.temporaryShields.find(s => s.source === source.seatId && s.effect === effect);
  if (layer) { layer.magicOnly = true; layer.blocksControl = blocksControl; }
}
function applicableShield(h: Hero, type?: DamageSpec['type']) {
  let value = h.shield;
  if (value && type && type !== 'magic') for (const layer of h.temporaryShields) if (layer.magicOnly) value -= layer.amount;
  return value;
}
export function absorbShield(w: RiftWorld, h: Hero, amount: number, attacker?: Unit | null, hit?: Hit, type?: DamageSpec['type']) {
  let reactions: ((attacker: Unit, hit: Hit) => void)[] | undefined;
  const absorbed = Math.min(applicableShield(h,type), amount), i = h.index;
  if (h.lolRules && absorbed) {
    const layers = h.temporaryShields;
    let remaining = absorbed, cursor = layers.length - 1;
    while (remaining > 0) {
      const layer = layers[cursor];
      if (layer?.magicOnly && type && type !== 'magic') { cursor--; continue; }
      if (w.overhealShield[i] && (!layer || w.overhealUntil[i]! < layer.expires)) {
        const used = Math.min(remaining, w.overhealShield[i]!);
        w.overhealShield[i] = w.overhealShield[i]! - used; remaining -= used;
        if (!w.overhealShield[i]) w.overhealUntil[i] = 0;
      } else if (layer) {
        const used = Math.min(remaining, layer.amount);
        layer.amount -= used; remaining -= used;
        if (w.recorder?.combat && layer.source !== h.seatId && attacker && attacker.side !== h.side && owner(attacker))
          w.recorder.combat.record(w.tick, layer.source, h, 'shield', used);
        if (used && attacker && (hit === 'attack' || hit === 'spell') && layer.onDamage) (reactions ??= []).push(layer.onDamage);
        if (!layer.amount) {
          if (cursor === layers.length-1) layers.pop(); else layers.splice(cursor,1);
          cursor--;
        }
      } else {
        if (h.mountainSoulShield) {
          const used = Math.min(h.mountainSoulShield, remaining);
          h.mountainSoulShield -= used; remaining -= used;
        }
        if (h.mossShield) {
          const used = Math.min(h.mossShield, remaining);
          h.mossShield -= used; remaining -= used;
        }
        if (h.graniteShield && remaining) {
          h.graniteShield = Math.max(0, h.graniteShield - remaining);
          if (!h.graniteShield && h.skills.W.rank) refresh(h, w.tick);
        }
        break;
      }
    }
    h.shieldUntil = layers.at(-1)?.expires ?? 0;
  }
  h.shield -= absorbed;
  if (h.lolRules && !h.shield) h.shieldUntil = 0;
  if (reactions && attacker && hit) for (const react of reactions) react(attacker,hit);
  return amount - absorbed;
}
export function passive(w: RiftWorld, h: Hero, trigger: HeroKitMetadata['passive']['trigger'], target: Unit | null) {
  // These passives require champion-specific targets or hit types.
  if (h.lolRules && (h.spec.slug === 'vi' || h.spec.slug === 'sivir')) return;
  const p = activeKit(h).passive;
  if (!h.hp || h.passiveBusy || p.trigger !== trigger || h.passiveAt > w.tick) return;
  const e = p.effect;
  if (h.lolRules && target?.type === 'structure' && (e.kind === 'damage' || e.kind === 'primitive')) return;
  h.passiveAt = w.tick + p.cooldownTicks; h.passiveBusy = true;
  if (e.kind === 'primitive') w.skills.schedule(h, e.primitive, target?.position ?? h.position, target, 1, null);
  else if (e.kind === 'damage' && target && target.side !== h.side) w.damage(h, target, skillPower(h, e.damage, 1, h.lolRules ? target : undefined), e.damage.type, 'effect');
  else if (e.kind === 'heal_or_shield') { if (e.mode === 'heal') heal(w, h, h, e.amount); else shield(w, h, h, e.amount, e.durationTicks); }
  else if (e.kind === 'stat_bonus') { h.bonusUntil = w.tick + e.durationTicks; refresh(h, w.tick); }
  h.passiveBusy = false;
}
export function revealOpening(w: RiftWorld, h: Hero): DamageSpec | null {
  h.exposed = w.tick;
  if (h.stealth <= w.tick) return null;
  const opening = h.opening; h.opening = null; h.stealth = 0;
  if (h.lolRules) onRuneMobility(h, w.tick);
  return opening;
}
function structureAttack(h: Hero) {
  const ad = h.stats.attackDamage, base = baseAttackDamage(h);
  const ap = h.stats.abilityPower * 3;
  // Since 13.10 both contributions count. Only the damage type depends on which is larger.
  const power = h.lolRules ? ad + Math.floor(ap / 5) : Math.max(ad, base + Math.floor(ap / 5));
  const magic = h.lolRules ? ap > (ad - base) * 5 : power > ad;
  return { power, magic };
}
// The balance is expected critical hits minus actual hits, in basis points.
export function rollCrit(w: RiftWorld, h: Hero): boolean {
  const rate = critChanceBps(h);
  if (rate !== h.critRate) {
    h.critRate = rate; h.critBalance = h.critMisses = h.critRun = 0;
  }
  if (!rate || rate === 10000) return !!rate;
  h.critBalance += rate;
  const roll = w.rng.int('crit', 10000);
  const crit = (rate > 8000 || h.critRun < 4) &&
    (roll < h.critBalance || rate >= 1000 && h.critMisses >= 9);
  if (crit) { h.critBalance -= 10000; h.critRun++; h.critMisses = 0; }
  else { h.critRun = 0; h.critMisses++; }
  return crit;
}

export function bountyGold(w: RiftWorld, h: Hero) {
  const opponents = h.side === 'blue' ? w.teams.red : w.teams.blue;
  const oppSum = opponents[0]!.earned + opponents[1]!.earned + opponents[2]!.earned + opponents[3]!.earned + opponents[4]!.earned;
  const lead = h.earned - oppSum * 0.2;
  return Math.min(700, Math.max(0, (h.streak-1)*100, 50*Math.floor((lead - h.bountyBaseline - 1000)/500)));
}

export function canReceiveOnHit(u: Unit, tick: number) {
  return u.hp > 0 && (u.type !== 'hero' || u.stasis <= tick);
}
function allyOnHit(w: RiftWorld, h: Hero, target: Unit) {
  for (const ally of w.allyHitObservers) {
    if (ally !== h && ally.side === h.side && target.side !== h.side && canReceiveOnHit(target, w.tick))
      ally.hooks!.allyOnHit!(w, ally, h, target);
  }
}
/** Apply the on-hit portion of a spell without issuing another basic attack. */
export function applySpellOnHit(w: RiftWorld, h: Hero, target: Unit, dealt: number, efficacyBps: number) {
  if (!canReceiveOnHit(target, w.tick) || target.side === h.side || target.type === 'structure' || target.type === 'ward' || efficacyBps <= 0) return;
  const scale = efficacyBps / 10000;
  if (h.passives.has('mist_edge')) w.damage(h, target, Math.min(target.type === 'hero' ? Infinity : 100, target.hp * .08) * scale, 'physical', 'effect');
  let doubleOnHit = false;
  if (h.spellblade > w.tick) {
    const proc = spellbladeVariantDamage(h);
    h.spellblade = 0;
    w.damage(h, target, proc.damage * scale, proc.type, 'effect');
    if (proc.iceborn) for (const enemy of w.enemiesIn(h, target.position, 300)) slow(w, enemy, 2500, 40, h);
    doubleOnHit = proc.doubleOnHit;
  }
  applyS16OnAttackHit(w, h, target, dealt, doubleOnHit, s16CombatOps, efficacyBps);
  const steroid = h.steroid;
  if (target.hp && steroid?.spec.onHitDamage && steroid.expires > w.tick && (!steroid.target || steroid.target === target)) {
    w.skills.landed(h, target, steroid.token);
    const bonus = steroid.spec.onHitDamage;
    w.damage(h, target, skillPower(h, bonus, steroid.rank, target) * scale, bonus.type, 'effect');
  }
  allyOnHit(w, h, target);
}
export function basicAttack(w: RiftWorld, h: Hero, target: Unit, opening: DamageSpec | null = null, released?: ReleasedAttack) {
  if (target.type === 'hero' && ((target.dodgeAttackUntil ?? 0) > w.tick || w.untargetableFrom(target, h))) {
    if ((target.dodgeAttackUntil ?? 0) > w.tick) target.hooks?.incomingMultiplier?.(w, target, h, 'attack', 'physical');
    return;
  }
  if (h.lolRules) {
    if (h.blinded > w.tick || h.suppressed > w.tick || h.polymorphed > w.tick ||
        (h.taunted > w.tick && (h.tauntMode === 'charm' || h.tauntMode === 'fear' || (!h.tauntMode && target !== h.tauntSource)))) return;
    if (target.type === 'ward') { w.damage(h, target, 1, 'physical', 'attack'); return; }
    if (h.spec.slug === 'zeri' && h.hooks?.replaceAttack?.(w, h, target)) return;
  }
  const conquerorImpact = h.lolRules && beginConquerorImpact(h);
  const impactHook = h.hooks?.attackImpact;
  const landedImpact = impactHook && canReceiveOnHit(target, w.tick) && (target.type !== 'structure' || vulnerable(target));
  const damageBefore = target.type === 'hero' ? target.healthDamageTaken : 0;
  const structure = target.type === 'structure' ? structureAttack(h) : undefined;
  const smash = h.lolRules && !structure && h.spec.slug === 'galio' && h.passiveAt <= w.tick;
  const power = structure?.power ?? (smash ? Math.round(frozenCalculation(h, 'P', 'TotalDamage')) : h.stats.attackDamage);
  const lolStruct = h.lolRules && target.type === 'structure';
  let raw = power;
  if (target.type === 'hero' && h.spec.slug === 'kled' && h.stacks.dismounted)
    raw *= 1 - (h.stacks.attackPenalty ?? 0) / 10000;
  let basicAttackDamage = raw;
  if (!lolStruct && h.lolRules && target.type === 'minion' && h.passives.has('focus_minion')) raw += 5;
  if (!lolStruct && h.lolRules && h.passives.has('magnification')) {
    raw *= 1 + 0.1 * Math.min(1, Math.sqrt(distance2(h.position, target.position)) / 750);
  }
  if (!lolStruct && h.passives.has('mist_edge')) raw += Math.min(target.type === 'hero' ? Infinity : 100, target.hp * 0.08);
  const attack: ReleasedAttack | undefined = released ?? (h.empower || h.spec.resourceType === 'ammo' ? releaseAttack(w, h, false, target) : undefined);
  const fourth = attack?.fourth;
  if (fourth && !lolStruct) raw += (target.maxHp - target.hp) * (h.level >= 11 ? 0.25 : h.level >= 6 ? 0.2 : 0.15);
  let sunderedCrit = false;
  if (h.lolRules && target.type === 'hero' && h.passives.has('lightshield_strike') && h.itemState &&
      h.itemState.sunderedSkyTargetReady[target.index]! <= w.tick) {
    sunderedCrit = true;
    h.itemState.sunderedSkyTargetReady[target.index] = w.tick + 160;
    heal(w, h, h, baseAttackDamage(h) + Math.round((h.maxHp - h.hp) * 0.06));
  }
  let fiendBonusTrue = 0;
  let fiendCrit = false;
  if (h.lolRules && !lolStruct && h.itemState && h.itemState.fiendhunterLeft > 0 && h.itemState.fiendhunterUntil > w.tick) {
    h.itemState.fiendhunterLeft--;
    if (!h.itemState.fiendhunterLeft) refresh(h, w.tick);
    fiendCrit = true;
  }
  const naturalCrit = !lolStruct && (fourth || attack?.empower?.p.guaranteedCrit || ((h.lolRules || h.items.critChanceBps) && rollCrit(w, h)));
  if (fiendCrit && naturalCrit) fiendBonusTrue = Math.round(power * 0.25);
  const crit = !lolStruct && (naturalCrit || sunderedCrit || fiendCrit);
  if (attack) attack.critical = crit;
  if (h.lolRules && h.spec.slug === 'ashe' && target.type !== 'structure') {
    const frost = target.marks.frost_shot;
    if (frost?.sourceSeat === h.seatId && frost.expiresTick > w.tick) {
      const bonus = critChanceBps(h) * (1 + (h.passives.has('crit_amp') ? LOL_S16_CONSTANTS.infinityEdgeCritBonusBps / 10000 : 0));
      raw += power * bonus / 10000 * (target.type === 'hero' && target.passives.has('crit_guard') ? 0.75 : 1);
    }
    slow(w, target, frostSlow(h, crit), 40, h);
  } else if (crit) {
    const guard = target.type === 'hero' && target.passives.has('crit_guard');
    if (h.lolRules) {
      const critBps = sunderedCrit && !naturalCrit ? 17500 : lolCritMultiplierBps(h);
      const guardBps = guard ? 7500 : 10000;
      raw = raw * critBps * guardBps / 1e8;
      basicAttackDamage = power * critBps * guardBps / 1e8;
    } else raw *= (h.passives.has('crit_amp') ? 2.15 : 1.75) * (1 - (h.spec.critDamagePenaltyBps ?? 0) / 10000) * (guard ? 0.75 : 1);
  }
  let spellbladeMagic = 0, spellbladeIceborn = false, spellbladeDoubleOnHit = false;
  if (h.spellblade > w.tick) {
    if (h.lolRules) {
      const sb = spellbladeVariantDamage(h);
      if (sb.type === 'magic') { spellbladeMagic = sb.damage; spellbladeDoubleOnHit = sb.doubleOnHit; }
      else { raw += sb.damage; spellbladeIceborn = sb.iceborn; }
    } else raw += h.spec.baseStats.attackDamage;
    h.spellblade = 0;
  }
  if (opening && !lolStruct) w.damage(h, target, skillPower(h, opening, 1, h.lolRules ? target : undefined), opening.type, 'effect');
  if (h.nextHit) w.skills.armedStrike(h, target);
  const empoweredPower = attack?.empower && h.hooks?.empoweredAttackDamage?.(w, h, target, attack.empower);
  const empoweredType = typeof empoweredPower === 'number' ? 'magic' : empoweredPower?.type;
  if (empoweredPower != null) raw += (typeof empoweredPower === 'number' ? empoweredPower : empoweredPower.amount) - power;
  let spiritBlade = 0;
  if (h.lolRules && h.spec.slug === 'yone' && !lolStruct) {
    if (h.stacks.spiritBlade) spiritBlade = Math.min(raw, basicAttackDamage * frozenValue(h, 'P', 'MagicDamageSplit'));
    h.stacks.spiritBlade = h.stacks.spiritBlade ? 0 : 1;
  }
  const ratio = attack?.damageRatio ?? 1;
  let dealt = w.damage(h, target, (raw - spiritBlade) * ratio, empoweredType ?? (structure?.magic || smash ? 'magic' : 'physical'), 'attack');
  if (spiritBlade && target.hp) dealt += w.damage(h, target, spiritBlade * ratio, 'magic', 'effect');
  if (lolStruct && dealt && target.hp && target.overgrowthActive && target.overgrowthReadyAt !== undefined &&
      w.space.nearest(target.position, 900, siegeSupport, h.side)) {
    const sumMinus5 = w.teams[h.side].reduce((total, hero) => total + hero.level, 0) - 5;
    const growthTicks = Math.max(0, Math.min(4800, w.tick - target.overgrowthReadyAt - 1200));
    const minBps17 = (200 + sumMinus5 * 8) * 17, maxBps17 = 5610 + sumMinus5 * 312;
    const scaledBps = minBps17 * 4800 + (maxBps17 - minBps17) * growthTicks;
    target.overgrowthActive = false;
    target.overgrowthReadyAt = w.tick + 1800;
    w.damage(h, target, Math.round(target.maxHp * scaledBps / (17 * 4800 * 10000)), 'true', 'deferred');
  }
  if (spellbladeMagic > 0 && target.hp > 0) w.damage(h, target, spellbladeMagic, 'magic', 'effect');
  if (fiendBonusTrue > 0 && target.hp > 0) w.damage(h, target, fiendBonusTrue, 'true', 'effect');
  if (spellbladeIceborn) for (const u of w.enemiesIn(h, target.position, 300)) slow(w, u, 2500, 40, h);
  const steroid = h.steroid && w.tick < h.steroid.expires ? h.steroid : null;
  const lifesteal = lolStruct ? 0 : (h.items.lifeStealBps ?? 0) + (steroid?.spec.lifestealBps ?? 0) + (h.hooks?.lifeStealBps?.(h) ?? 0) + (h.lolRules ? runeLifeStealBps(h) : 0);
  if (dealt && lifesteal) heal(w, h, h, dealt * lifesteal / 10000);
  if (h.lolRules) applyS16OnAttackHit(w, h, target, dealt, spellbladeDoubleOnHit, s16CombatOps);
  if (steroid && (dealt || (target.type === 'hero' && target.side !== h.side && target.hp > 0 && target.stasis <= w.tick))) {
    w.skills.landed(h, target, steroid.token);
    const d = steroid.spec.onHitDamage;
    if (d && !lolStruct && (!steroid.target || steroid.target === target)) {
      w.damage(h, target, skillPower(h, d, steroid.rank, h.lolRules ? target : undefined, basicAttackDamage), d.type, 'effect');
    }
    const haste = steroid.spec.onChampionHitHaste;
    if (haste && target.type === 'hero' && target.side !== h.side) {
      h.fastBps = Math.max(h.fast > w.tick ? h.fastBps : 0, haste.bonusBps);
      h.fast = Math.max(h.fast, w.tick + haste.durationTicks);
    }
  }
  if (target.type === 'hero' && dealt) {
    if (h.redBuff > w.tick && (!w.lolRules || canReceiveOnHit(target, w.tick))) { ignite(w, h, target, 9 + h.level, 3, false); slow(w, target, 2200, 35); }
    if (h.passives.has('spectral_waltz')) { h.fast = w.tick + 45; h.fastBps = 1200; }
  }
  if (h.attackMarks && h.lolRules && target.side !== h.side && canReceiveOnHit(target,w.tick) && target.type !== 'structure' && target.type !== 'ward') {
    for (const {slot, primitive:p} of h.attackMarks) {
      const rank = h.skills[slot].rank;
      if (!rank) continue;
      if (p.attackTrigger === 'marked' && (target.marks[p.markId]?.sourceSeat !== h.seatId || target.marks[p.markId]!.expiresTick <= w.tick)) continue;
      if (p.attackTrigger === 'counter') {
        h.stacks[p.markId] = ((h.stacks[p.markId] ?? 0) + 1) % p.maxStacks;
        if (h.stacks[p.markId]) continue;
      }
      stackMark(w,h,target,p,rank,slot,p.attackTrigger === 'counter' ? p.maxStacks : 1);
    }
  }
  if ((attack?.empower || h.hooks) && target.side !== h.side) {
    if (attack?.empower && canReceiveOnHit(target, w.tick)) consumeEmpower(w, h, target, attack.empower);
    // Resolve the attacker's impact and last-hit rewards before an ally's on-hit (e.g. Braum) can take the kill.
    if (landedImpact) impactHook(w, h, target, attack);
    if (h.hooks?.attack && canReceiveOnHit(target, w.tick)) h.hooks.attack(w, h, target, attack);
  }
  allyOnHit(w, h, target);
  if (dealt || (h.lolRules && target.type === 'hero' && target.hp && target.side !== h.side && target.stasis <= w.tick))
    passive(w, h, 'on_hit', target);
  // A damaging base attack already called in dealDamage. Its on-hit effects can also be the only HP loss.
  if (!dealt && h.lolRules && target.type === 'hero' && target.side !== h.side && target.healthDamageTaken > damageBefore)
    callForHelp(w, h, target);
  if (conquerorImpact) finishConquerorImpact(h, w.tick);
}
export function frostSlow(h: Hero, critical = false) {
  return Math.round((2000 + (h.level - 1) * 1000 / 17) * (critical ? 2 : 1));
}
export function slow(w: RiftWorld, h: Unit, bps: number, ticks: number, caster?: Hero) {
  if (h.type === 'hero' && (h.stacks.frost_armor || (caster?.side !== h.side && blackShield(h,w.tick)))) return;
  if (caster && w.untargetableFrom(h, caster)) return;
  if (w.lolRules && h.type === 'hero' && h.passives.has('slow_resist')) bps = Math.max(1, Math.round(bps * 0.75));
  const until = w.tick + controlDuration(h, ticks, w.tick);
  if (!w.lolRules) {
    h.slowBps = Math.max(h.slow > w.tick ? h.slowBps : 0, bps); h.slow = until; return;
  }
  if (caster?.spec.slug === 'ashe' && bps > 0)
    setMark(w, caster, h, 'frost_shot', 1, 1, until - w.tick);
  if (caster && h.type === 'hero' && h.side !== caster.side) onRuneImpair(w, caster, h, until);
  s16OnControlApplied(w, caster, h, s16CombatOps);
  let layers = w.overlappingSlows.get(h);
  if (!layers && (h.slow <= w.tick || h.slowBps === bps)) {
    h.slowBps = bps; h.slow = Math.max(h.slow, until); return;
  }
  if (!layers) {
    layers = { ends: new Map([[h.slowBps, h.slow]]), transition: 0 }; w.overlappingSlows.set(h, layers);
  }
  layers.ends.set(bps, Math.max(layers.ends.get(bps) ?? 0, until));
  resolveSlows(w, h, layers);
}
function resolveSlows(w: RiftWorld, h: Unit, layers: { ends: Map<number, number>; transition: number }) {
  let strength = 0, expires = 0;
  for (const [bps, end] of layers.ends) {
    if (end <= w.tick) layers.ends.delete(bps);
    else if (bps > strength) { strength = bps; expires = end; }
  }
  h.slowBps = strength; h.slow = expires;
  if (layers.ends.size <= 1) { w.overlappingSlows.delete(h); return; }
  if (layers.transition === expires) return;
  layers.transition = expires;
  // A later equal-strength refresh or Cleanse invalidates this transition.
  w.later(expires - w.tick, () => {
    if (h.hp && h.slow === expires && w.overlappingSlows.get(h) === layers) resolveSlows(w, h, layers);
  });
}
export function controlDuration(u: Unit, ticks: number, tick = 0) {
  if (u.type !== 'hero') return Math.max(1, ticks);
  let factor = (u.passives.has('tenacity') ? 0.7 : 1) * (1 - (u.steroid?.spec.tenacityBps ?? 0) / 10000);
  if (u.lolRules) {
    factor *= 1 - runeTenacityBps(u) / 10000;
    factor *= 1 - (u.dragonBuffs.chemtech * dragons.chemtech.tenacityBps + (u.elementalNav?.chemtechZone(u.position)?.tenacityBps ?? 0)) / 10000;
    const breath = u.marks.milio_breath_tenacity;
    if (breath?.payload && breath.expiresTick > tick) factor *= 1 - breath.payload / 10000;
    if (u.elixir === 'elixir_of_iron' && u.elixirUntil > tick) factor *= 0.75;
    if (u.mossShield > 0) factor *= 0.85;
  }
  return Math.max(1, Math.round(ticks * factor));
}
export function ignite(w: RiftWorld, src: Hero, h: Hero, amount: number, count: number, magic: boolean, elder = false, summoner = false) {
  const existing = h.burns.find(b => b.source === src && b.magic === magic && b.elder === elder && (!w.lolRules || b.ignite === summoner));
  if (existing) { existing.remaining = Math.max(count, existing.remaining); existing.amount = Math.max(existing.amount, amount); }
  else h.burns.push({ source: src, amount, remaining: count, magic, elder, ignite: summoner, next: w.tick + 20 });
}
const outerDecaySteps = (tick: number) => Math.max(0, Math.min(4, Math.floor(tick / 1200) - 10));
const siegeSupport = (u: Unit) => u.type === 'minion' || (u.type === 'summon' && u.kind === 'herald');
export function splitGold(heroes: Hero[], pool: number) {
  const share = Math.floor(pool / heroes.length), remainder = pool % heroes.length;
  heroes.forEach((hero, i) => grantGold(hero, share + Number(i < remainder)));
}
function incomingDamage(w: RiftWorld, source: Unit | null, h: Hero | null, target: Unit, raw: number, type: DamageSpec['type'], hit: Hit = 'effect', cast?: CastToken): number {
  const t = w.tick;
  if (w.lolRules) {
    if (target.type === 'ward') return hit === 'attack' ? (source?.type === 'hero' && source.passives.has('blackout') ? 3 : 1) : 0;
    if (h && w.soul[h.side] === 'chemtech' && h.hp * 10000 < h.maxHp * dragons.chemtech.lowHealthBps) raw *= 1 + dragons.chemtech.damageBonusBps / 10000;
    if (target.type === 'hero' && w.soul[target.side] === 'chemtech' && target.hp * 10000 < target.maxHp * dragons.chemtech.lowHealthBps && type !== 'true')
      raw *= 1 - dragons.chemtech.damageReductionBps / 10000;
    if (hit === 'proc' && type === 'true') return Math.max(0, Math.floor(raw));
    raw = s16ModifyRawDamage(h, target, raw, type, hit, t);
    if (h && target.type === 'hero') {
      if (hit !== 'proc') raw *= runeDamageAmp(w, h, target, cast);
      if (w.glacialZones.length && inGlacialZone(w, h, target)) raw *= 0.85;
    }
  }
  if (h && type !== 'true') {
    if (w.lolRules && target.type === 'monster' && target.gazeTarget === h && target.gazeUntil > t)
      raw *= LOL_S16_CONSTANTS.monsters.baron.gazeDamageBps / 10000;
    if (h.exhaust > t) raw *= 0.65;
    if (!w.lolRules && w.soul[h.side] === 'infernal') raw *= 1.12;
    if (!w.lolRules && h.baronBuff > t) raw *= 1.12;
  }
  let platingResist = 0;
  if (target.type === 'structure' && type !== 'true') {
    const attackers = opposite(target.side), tSpec = LOL_S16_CONSTANTS.turrets;
    if (w.lolRules && source?.type === 'minion') {
      const turret = target.kind === 'turret';
      raw *= (turret && source.kind === 'siege' ? tSpec.siegeTurretDamageBps
        : !turret && source.kind === 'super' ? tSpec.superBuildingDamageBps : tSpec.minionStructureDamageBps) / 10000;
    }
    if (w.lolRules && target.kind === 'turret' && source?.type === 'hero' && source.stats.attackRange < RANGED_ATTACK_MIN_RANGE) raw *= 1.2;
    if (!w.lolRules || target.kind === 'turret') {
      const escorted = source && source.hp && siegeSupport(source) && distance2(source.position, target.position) <= 900 ** 2;
      if (!escorted && !w.space.nearest(target.position, 900, siegeSupport, attackers))
        raw *= w.lolRules ? tSpec.backdoorDamageBps / 10000 : 0.34;
    }
    if (w.lolRules && target.kind === 'turret' && target.tier === 'outer' && t < tSpec.outer.fortificationEndTick)
      raw *= (10000 - tSpec.outer.fortificationReductionBps) / 10000;
    if (target.platesRemaining && (w.lolRules || t < 16800)) {
      if (w.lolRules) {
        let count = 0;
        for (const ally of w.teams[attackers]) if (ally.hp && distance2(ally.position, target.position) <= tSpec.outer.bulwarkRadius ** 2) count++;
        let stacks = 0;
        const base = target.index * 5;
        for (let k = 0; k < 5; k++) if (w.structureBulwarkExpiries[base + k]! > t) stacks++;
        platingResist = stacks * (tSpec.outer.bulwarkBaseResist + tSpec.outer.bulwarkResistPerExtraHero * Math.max(0, count - 1));
      } else {
        let count = 0;
        for (const ally of w.teams[attackers]) if (ally.hp && distance2(ally.position, target.position) < 950 ** 2) count++;
        raw /= 1 + Math.max(0, count - 1) * 0.35 + (5 - target.platesRemaining) * 0.4;
      }
    }
  }
  if (w.lolRules && target.type === 'structure' && target.tier === 'outer') platingResist -= 15 * outerDecaySteps(t);
  if (target.type === 'minion' && source?.type !== 'structure') {
    if (w.lolRules) {
      if (lolBaronEmpowered(w, target)) raw = raw * handOfBaronTakenBps(w, target, source, h, hit) / 10000;
    } else if (type !== 'true' && baronEmpowered(w, target)) raw *= 0.5;
  }
  if (w.lolRules && h && target.type === 'monster' && target.kind === 'elemental_dragon') {
    const { ancientGrudgeBpsPerStack, ancientGrudgeMaxStacks } = LOL_S16_CONSTANTS.dragons;
    raw = raw * (10000 - ancientGrudgeBpsPerStack * Math.min(ancientGrudgeMaxStacks, w.dragons[h.side])) / 10000;
  }
  return w.lolRules && source?.type === 'structure' && source.kind === 'turret' && target.type === 'hero' && type === 'physical'
    ? turretMitigated(target, raw, t)
    : mitigated(h, target, raw, type, t, platingResist);
}
function deferDamage(w: RiftWorld, source: Hero | null, victim: Hero, amount: number) {
  if (!amount) return;
  const generation = w.deferralGeneration[victim.index]!;
  victim.deferred += amount;
  // Each hit pays exactly its own debt on its next three one-second anniversaries.
  for (let n = 1; n <= 3; n++) {
    const part = Math.floor(amount * n / 3) - Math.floor(amount * (n - 1) / 3);
    if (part) w.later(n * TICK_RATE_HZ, () => {
      if (!victim.hp || w.deferralGeneration[victim.index] !== generation) return;
      victim.deferred -= part;
      w.damage(source, victim, part, 'true', 'deferred');
    });
  }
}
function clearDebt(w: RiftWorld, h: Hero) {
  w.deferralGeneration[h.index] = w.deferralGeneration[h.index]! + 1;
  h.deferred = 0; h.deferredBy = null;
}
function healthFloor(h: Hero, tick: number) {
  if (h.stacks.riderHp) return Math.min(h.hp,h.stacks.riderHp);
  return h.form?.p.formId === 'undying_rage' && h.form.until > tick ? Math.min(h.hp, 30 + (h.skills.R.rank - 1) * 20) : 0;
}
function triggersLifeline(h: Hero, amount: number, t: number) {
  const threshold = h.maxHp * 0.3;
  const toHealth = h.lolRules ? amount - h.shield : amount;
  return toHealth > 0 && h.passives.has('lifeline') && h.lifelineReady <= t &&
    (!h.lolRules || h.hp >= threshold) && h.hp - toHealth < threshold;
}
function projectedDamage(w: RiftWorld, h: Hero, u: Unit, raw: number, type: DamageSpec['type'], attack: boolean) {
  if (!h.lolRules) return mitigated(h, u, raw, type, w.tick);
  if (u.type === 'structure' && !vulnerable(u)) return 0;
  let value = incomingDamage(w, h, h, u, raw, type, attack ? 'attack' : 'spell');
  if (u.type !== 'hero') return value;
  if (attack && u.passives.has('attack_guard')) value = Math.round(value * (10000 - LOL_S16_CONSTANTS.steelcapsAttackReductionBps) / 10000);
  if (type !== 'true' && u.passives.has('damage_deferral')) value -= Math.floor(value * 0.25);
  return value;
}
export function lethalSpell(w: RiftWorld, h: Hero, u: Unit, power: number, type: DamageSpec['type'], execute: boolean) {
  if (!u.hp || w.untargetableFrom(u, h)) return false;
  const base = projectedDamage(w, h, u, power, type, false);
  const amount = base + projectedSoulStrike(w, h, u, w.tick, base);
  if (u.type !== 'hero') return amount >= u.hp;
  if (u.stasis > w.tick || (u.passives.has('spell_shield') && u.spellShieldReady <= w.tick) || healthFloor(u, w.tick) ||
      (u.passives.has('revive') && u.reviveReady <= w.tick)) return false;
  if (execute) return u.hp <= power;
  let protection = applicableShield(u,type);
  if (triggersLifeline(u, amount, w.tick)) protection += shieldAmount(u, Math.round(u.maxHp * 0.27));
  const remaining = u.hp - Math.max(0, amount - protection);
  return remaining <= 0 || (amount > 0 && h.elderBuff > w.tick && remaining * 5 < u.maxHp);
}
function soulScaling(h: Hero, spec: { bonusAdBps: number; apBps: number; bonusHpBps: number }) {
  return (Math.max(0, h.stats.attackDamage - baseAttackDamage(h)) * spec.bonusAdBps +
    h.stats.abilityPower * spec.apBps + Math.max(0, h.maxHp - baseHealthAtLevel(h)) * spec.bonusHpBps) / 10000;
}
function soulTarget(u: Unit) {
  return u.type === 'hero' || u.type === 'minion' || u.type === 'monster' || u.type === 'summon';
}
function soulStrike(w: RiftWorld, h: Hero, tick: number) {
  if (w.soul[h.side] === 'infernal' && tick >= h.infernalSoulReady) {
    const bonusAP = h.stats.abilityPower - h.spec.baseStats.abilityPower - h.spec.growthPerLevel.abilityPower * (h.level - 1);
    const type = bonusAP > Math.max(0, h.stats.attackDamage - baseAttackDamage(h)) ? 'magic' : 'physical';
    return { type, raw: dragons.infernal.damage + soulScaling(h, dragons.infernal) } as const;
  }
  if (w.soul[h.side] === 'hextech' && tick >= h.hextechSoulReady) {
    const spec = dragons.hextech;
    const raw = spec.damage + Math.round((spec.maxDamage - spec.damage) * (h.level - 1) / 17);
    const baseSlow = h.stats.attackRange >= RANGED_ATTACK_MIN_RANGE ? spec.rangedSlowBps : spec.meleeSlowBps;
    const bonusAd = Math.max(0, h.stats.attackDamage - baseAttackDamage(h));
    const bonusHp = Math.max(0, h.maxHp - baseHealthAtLevel(h));
    const slowBps = Math.min(spec.maxSlowBps, baseSlow + Math.round(bonusAd * spec.slowBpsPerBonusAd) +
      Math.round(h.stats.abilityPower * spec.slowBpsPerAp) + Math.round(bonusHp / spec.bonusHpPerSlowBp));
    return { type: 'true', raw, slowBps } as const;
  }
  return null;
}
function projectedSoulStrike(w: RiftWorld, h: Hero, u: Unit, tick: number, baseDamage: number) {
  if (!w.lolRules || !soulTarget(u) || !baseDamage) return 0;
  const strike = soulStrike(w, h, tick);
  if (!strike) return 0;
  const projected = u.type === 'hero' && w.soul[u.side] === 'chemtech' ?
    { ...u, hp: Math.max(0, u.hp - Math.max(0, baseDamage - u.shield)) } : u;
  let value = incomingDamage(w, h, h, projected, strike.raw, strike.type, 'proc');
  if (u.type === 'hero' && u.hooks?.incomingMultiplier)
    value = Math.round(value * u.hooks.incomingMultiplier(w, u, h, 'proc', strike.type) / 10000);
  if (u.type === 'hero' && strike.type !== 'true' && u.passives.has('damage_deferral')) value -= Math.floor(value * 0.25);
  return value;
}
function onSoulHit(w: RiftWorld, h: Hero, target: Unit) {
  if (!soulTarget(target)) return;
  const t = w.tick, soul = w.soul[h.side];
  if (soul === 'ocean' && t >= h.oceanSoulReady) {
    const spec = dragons.ocean, factor = target.type === 'monster' || target.type === 'minion' ? spec.nonChampionBps / 10000 : 1;
    settleOceanSoul(w, h);
    h.oceanSoulStart = t; h.oceanSoulReady = t + spec.cooldownTicks;
    h.oceanSoulHp = Math.round((spec.heal + soulScaling(h, spec)) * factor);
    const maxMana = hasMagazineMana(h) ? h.stats.mana : h.maxMana;
    h.oceanSoulMana = Math.round((spec.mana + maxMana * spec.maxManaBps / 10000) * factor);
    return;
  }
  const strike = soulStrike(w, h, t);
  if (!strike) return;
  const lightning = strike.type === 'true';
  const radius = lightning ? dragons.hextech.radius : dragons.infernal.radius;
  if (lightning) h.hextechSoulReady = t + dragons.hextech.cooldownTicks;
  else h.infernalSoulReady = t + dragons.infernal.cooldownTicks;
  const nearby = w.enemiesIn(h, target.position, radius).filter(u => u !== target && soulTarget(u) &&
    distance2(u.position, target.position) <= radius * radius);
  const victims = [target, ...(lightning ? nearby.slice(0, dragons.hextech.secondaryTargets) : nearby)];
  for (const u of victims) if (u.hp) {
    w.damage(h, u, strike.raw, strike.type, 'proc');
    if (lightning && u.hp) slow(w, u, strike.slowBps, dragons.hextech.slowTicks, h);
  }
}
function updateSoul(w: RiftWorld, h: Hero) {
  const t = w.tick;
  if (w.soul[h.side] === 'mountain' && t >= h.mountainSoulReady &&
      t - Math.max(h.lastCombat, h.lastDamage) >= dragons.mountain.outOfCombatTicks) {
    const amount = shieldAmount(h, dragons.mountain.shield + soulScaling(h, dragons.mountain), h, t);
    h.shield += amount - h.mountainSoulShield; h.mountainSoulShield = amount;
    h.mountainSoulReady = t + dragons.mountain.outOfCombatTicks;
  }
  settleOceanSoul(w, h);
}
function settleOceanSoul(w: RiftWorld, h: Hero) {
  if (!h.oceanSoulHp && !h.oceanSoulMana) return;
  const elapsed = w.tick - h.oceanSoulStart, duration = dragons.ocean.durationTicks;
  if (elapsed <= 0 || elapsed > duration || elapsed % TICK_RATE_HZ) return;
  const portion = (total: number) => Math.floor(total * elapsed / duration) - Math.floor(total * (elapsed - TICK_RATE_HZ) / duration);
  const hp = portion(Math.round(h.oceanSoulHp * healMultiplier(w, h, h))), mana = portion(h.oceanSoulMana);
  if (hp) restoreHealth(w, h, h, hp, false);
  if ((h.spec.resourceType ?? 'mana') === 'mana') h.mana = Math.min(h.maxMana, h.mana + mana);
  else if (hasMagazineMana(h)) w.spellManaSpent[h.index] = Math.max(0, w.spellManaSpent[h.index]! - mana);
  if (elapsed === duration) h.oceanSoulHp = h.oceanSoulMana = 0;
}
function junglePetDamage(h: Hero, target: Monster, tick: number): number {
  if (!h.lolRules || h.junglePetReady > tick || !h.summoners.some(s => s.spell === 'smite')) return 0;
  const bonusAd = Math.max(0, h.stats.attackDamage - baseAttackDamage(h));
  const bonusHp = Math.max(0, h.maxHp - baseHealthAtLevel(h));
  const damage = Math.round(24 + h.level * 4 + bonusAd * 0.12 + h.stats.abilityPower * 0.14 + bonusHp * 0.03);
  return target.homeSide || target.kind === 'scuttle' ? damage : Math.min(55, damage);
}
function berserkFriendlyCredit(w: RiftWorld, source: Unit | null, target: Unit, hit: Hit): Hero | null | false {
  if (!w.lolRules || source?.type !== 'hero' || source === target || source.taunted <= w.tick || source.tauntMode !== 'berserk') return false;
  if (hit !== 'attack' && hit !== 'effect' && hit !== 'proc') return false;
  return source.tauntSource?.side !== target.side ? source.tauntSource : null;
}
export function dealDamage(w: RiftWorld, source: Unit | null, target: Unit, raw: number, type: DamageSpec['type'], hit: Hit, allowJunglePet = false, cast?: CastToken, killCredit?: Hero, breakdown?: { elderExecute: number }): number {
  if (target.type === 'summon' && (target.variant === 'brush' || target.variant === 'spell_shard' || target.variant === 'sand_soldier')) return 0;
  if (target.hp > 0 && target.type === 'summon' && target.receiveHit) return target.receiveHit(w, source, raw, hit, cast);
  let berserkCredit: Hero | null | false = false;
  if (target.hp <= 0 || target.marks.force_of_will || (source?.side && source.side === target.side && (berserkCredit = berserkFriendlyCredit(w, source, target, hit)) === false) ||
      (target.type === 'structure' && (!vulnerable(target) || (target.kind === 'nexus' && w.winner)))) return 0;
  const h = owner(source), t = w.tick;
  const creditHero = berserkCredit !== false ? berserkCredit : h;
  if (w.lolRules && h?.hooks?.channelGrove && isGroveCamp(target) &&
      (hit !== 'smite' || !h.groveReadyAt?.has(target.id))) return 0;
  const soulAtImpact = w.lolRules && h ? w.soul[h.side] : null;
  if (target.type === 'hero' && ((target.invulnerableUntil ?? 0) > t || w.untargetableFrom(target, source))) return 0;
  if (target.type === 'hero' && (target.stasis > t || (hit === 'spell' && target.passives.has('spell_shield') && target.spellShieldReady <= t))) {
    if (target.stasis <= t) target.spellShieldReady = t + 800;
    return 0;
  }
  if (w.lolRules && ((target.type === 'ward' && (hit !== 'attack' || (target.owner.spec.slug === 'jarvan_iv' && target.castSlot === 'E'))) ||
      (target.type === 'minion' && isTeleportAnchoredMinion(w, target)) ||
      (target.type === 'monster' && pitMonsterRetired(w, target)))) return 0;
  if (source && hit === 'attack') source.exposed = t;
  const fixedSmite = hit === 'smite';
  if (fixedSmite) hit = 'effect';
  let amount = hit === 'deferred' || fixedSmite ? raw : incomingDamage(w, source, h, target, raw, type, hit, cast);
  if (target.type === 'summon' && target.petShield && amount > 0) {
    const layer = target.petShield;
    if (layer.expires > t && layer.amount > 0) {
      const absorbed = Math.min(layer.amount, amount);
      amount -= absorbed;
      layer.amount -= absorbed;
      if (source) layer.onDamage?.(source, hit);
    }
    if (!layer.amount || layer.expires <= t) delete target.petShield;
  }
  // One companion strike per second, shared across the owner's targets and multi-hit spells.
  let petHeal = 0;
  if (w.lolRules && target.type === 'monster' && source?.type === 'hero' && amount > 0 && (hit === 'attack' || hit === 'spell' || allowJunglePet)) {
    const pet = junglePetDamage(source, target, t);
    if (pet) {
      amount += pet;
      source.junglePetReady = t + TICK_RATE_HZ;
      if (source.hp > 0 && source.hp < source.maxHp) petHeal = 12 + 3 * source.level;
    }
  }
  const soulContact = w.lolRules && amount > 0 && h && source === h && (hit === 'spell' || hit === 'attack') && soulTarget(target);
  if (w.lolRules && amount > 0 && hit !== 'deferred') {
    if (h && w.soul[h.side] === 'mountain') h.mountainSoulReady = t + dragons.mountain.outOfCombatTicks;
    if (target.type === 'hero' && w.soul[target.side] === 'mountain') target.mountainSoulReady = t + dragons.mountain.outOfCombatTicks;
  }
  const championContact = w.lolRules && source?.type === 'hero' && target.type === 'hero' && amount > 0 && hit !== 'deferred';
  if (target.type === 'hero') {
    if (championContact) {
      beforeRuneDamage(w, target);
      if (h && h !== target && h.side !== target.side) runeChampionCombat(h, target, t);
    }
    if (target.lolRules && target.shield) expireShields(w, target);
    if (amount > 0 && target.hooks?.incomingMultiplier) amount = Math.round(amount * target.hooks.incomingMultiplier(w, target, source, hit, type) / 10000);
    if (amount > 0) amount = target.hooks?.beforeDamage?.(w, target, source, amount, hit, type) ?? amount;
    if (!w.lolRules && type !== 'true' && w.soul[target.side] === 'mountain') amount = Math.round(amount * 0.9);
    if (hit === 'attack' && target.passives.has('attack_guard') && !(w.lolRules && source?.type === 'structure')) amount = target.lolRules ?
      Math.round(amount * (10000 - LOL_S16_CONSTANTS.steelcapsAttackReductionBps) / 10000) : Math.round(amount * 0.88);
    if (amount > 0 && target.passives.has('damage_deferral') && (w.lolRules ? type !== 'true' : hit !== 'effect')) {
      const deferred = Math.floor(amount * 0.25);
      if (w.lolRules) deferDamage(w, h, target, deferred);
      else { target.deferred += deferred; target.deferredBy = h; }
      amount -= deferred;
    }
    if (h && h !== target && hit !== 'deferred') {
      if (!w.lolRules && source?.type === 'hero' && hit === 'attack') callForHelp(w, source, target);
      if (creditHero && creditHero.side !== target.side) target.contributors.set(creditHero.seatId, t);
      h.attackedHero = target; h.aggression = t + 40;
      if (target.lolRules && amount > 0) {
        target.lastChampionDamage = t;
        if (source?.type === 'hero') onRuneChampionDamaged(target, t);
        if (target.passives.has('enduring_focus') && target.itemState) target.itemState.doransShieldUntil = t + 160;
        if (target.passives.has('eternity') && (!target.spec.resourceType || target.spec.resourceType === 'mana')) {
          target.mana = Math.min(target.maxMana, target.mana + Math.max(1, Math.round(raw * 0.07)));
        }
      }
      if (h.passives.has('grievous_wounds')) target.grievous = Math.max(target.grievous, t + 60);
      if (type === 'physical' && h.passives.has('armor_shred')) {
        target.armorStacks = Math.min(h.lolRules ? LOL_S16_CONSTANTS.blackCleaverMaxStacks : 6, 1 + (target.shredUntil > t ? target.armorStacks : 0));
        target.shredUntil = Math.max(target.shredUntil, t + 100);
      }
      if (h.passives.has('slow_on_hit') && (h.lolRules ? hit === 'spell' && amount > 0 : hit === 'spell' || hit === 'attack')) slow(w, target, 2500, 25, h);
      if (hit === 'spell' && h.passives.has('burn')) ignite(w, h, target, Math.max(1, Math.round(target.maxHp * 0.015)), 3, true);
      if (type === 'magic' && target.passives.has('magic_absorption')) {
        target.absorbStacks = Math.min(6, 1 + (target.absorbUntil > t ? target.absorbStacks : 0)); target.absorbUntil = t + 100;
      }
    }
    if (hit !== 'deferred') {
      if (target.teleportAt) endTeleport(target);
      if (!w.lolRules) target.recallAt = 0;
      target.lastDamage = t;
    }
    // Knight's Vow damage redirection from a nearby allied carry
    if (w.lolRules && amount > 0 && hit !== 'deferred' && hit !== 'execute' && !target.passives.has('sacrifice_vow')) {
      for (const ally of w.teams[target.side]) {
        if (ally === target || !ally.hp || ally.hp * 10 <= ally.maxHp * 3 || !ally.passives.has('sacrifice_vow')) continue;
        if (distance2(ally.position, target.position) <= 1250 ** 2) {
          const share = Math.floor(amount * 0.12);
          if (share > 0) { amount -= share; w.damage(h, ally, share, 'true', 'deferred'); }
          break;
        }
      }
    }
    // Kaenic Rookern magic-only shield
    if (target.lolRules && type === 'magic' && target.itemState && hit !== 'deferred') {
      target.itemState.kaenicLastMagicDamage = t;
      if (target.itemState.kaenicShield > 0 && amount > 0 && hit !== 'execute') {
        const used = Math.min(amount, target.itemState.kaenicShield);
        target.itemState.kaenicShield -= used;
        amount -= used;
      }
    }
    if (w.lolRules && source?.type === 'hero' && hit !== 'deferred' && hit !== 'execute' && hit !== 'proc') amount = bonePlatingReduce(w, target, source, amount);
    if (w.lolRules && amount > 0 && hit !== 'deferred' && hit !== 'execute') guardianCheck(w, target, source, amount);
    if (hit !== 'execute' && target.lolRules) {
      const toHealth = amount - applicableShield(target,type);
      if (toHealth > 0 && target.lifelineReady <= t && target.hp >= target.maxHp * 0.3 && target.hp - toHealth < target.maxHp * 0.3 &&
          (target.passives.has('lifeline') || (type === 'magic' && target.passives.has('magic_lifeline')))) {
        amount = absorbShield(w, target, amount, source, hit, type);
        s16TriggerLifeline(w, target, type, toHealth, s16CombatOps);
      }
    } else if (hit !== 'execute' && triggersLifeline(target, amount, t)) {
      shield(w, target, target, Math.round(target.maxHp * 0.27), 65, 'lifeline'); target.lifelineReady = t + 1500;
    }
    if (hit === 'execute') amount = target.hp + target.shield;
    if (w.lolRules && h && h !== target && amount > 0 && hit !== 'deferred' && h.passives.has('shield_reaver') && target.itemState) {
      const cutBps = h.stats.attackRange >= RANGED_ATTACK_MIN_RANGE ? 3500 : 5000;
      if (target.shield > 0 && target.itemState.shieldReaverUntil <= t) {
        absorbShield(w, target, Math.floor(target.shield * cutBps / 10000));
      }
      target.itemState.shieldReaverUntil = t + 60;
      target.itemState.shieldReaverBps = Math.max(target.itemState.shieldReaverBps, cutBps);
    }
    const triggeredElder = amount > 0 && h && h.elderBuff > t && hit !== 'deferred';
    amount = absorbShield(w, target, amount, source, hit, hit === 'execute' ? undefined : type);
    let elderExecuteAmount = 0;
    if (triggeredElder && (w.lolRules || amount > 0)) {
      if (w.lolRules ? (target.hp - amount) * 5 < target.maxHp : target.hp - amount <= target.maxHp * 0.2) {
        elderExecuteAmount = target.hp - amount;
        amount = target.hp;
      }
      else if (hit !== 'effect' && hit !== 'proc') ignite(w, h, target, 35 + h.level * 2, 3, false, true);
    }
    if (target.lolRules && (target.form || target.stacks.riderHp)) amount = Math.min(amount, target.hp - healthFloor(target, t));
    if (w.recorder && elderExecuteAmount > 0 && h && amount === target.hp) {
      if (breakdown) breakdown.elderExecute = elderExecuteAmount;
      w.recordProc('elder_execute', h, target, elderExecuteAmount, 'true');
    }
  }
  if (h?.lolRules && hit === 'spell' && amount > 0 && (target.type === 'minion' || target.type === 'monster') && h.passives.has('slow_on_hit'))
    slow(w, target, 2500, 25);
  if (source?.type === 'hero' && source.lolRules && hit === 'attack' && amount > 0 && target.type === 'minion' && s16CanSupportExecuteMinion(w, source, target, amount)) {
    amount = target.hp;
  }
  const healthBefore = target.hp;
  const dealt = Math.min(target.hp, Math.max(0, amount)); target.hp -= dealt;
  if (target.type === 'hero' && dealt > 0 && target.hp === target.stacks.riderHp)
    target.preventDeath?.(w,target,source);
  if (w.lolRules && dealt > 0 && target.type === 'hero' && target.hp > 0 && h && h.side !== target.side &&
      h.passives.has('death_and_taxes') && target.hp * 20 < target.maxHp && !healthFloor(target, t) && target.stasis <= t) {
    target.hp = 0;
    grantGold(h, 25);
  }
  const killedByHit = target.hp === 0;
  if (target.type === 'hero' && creditHero && creditHero.side !== target.side)
    w.recorder?.combat?.record(t, creditHero.seatId, target, 'damage', dealt);
  const turretBounty = w.lolRules && killedByHit && target.type === 'structure' && target.kind !== 'nexus'
    ? w.objectiveBountyShare(opposite(target.side), 'turret') : 0;
  if (dealt && w.lolRules) {
    if (h?.keystone === 'grasp_of_the_undying') graspCombat(h, t);
    if (target.type === 'hero' && target.keystone === 'grasp_of_the_undying') graspCombat(target, t);
  }
  if (dealt && w.lolRules && target.type === 'structure') w.structureLastDamage[target.index] = t;
  if (dealt && h) {
    h.lastCombat = t;
    if (w.lolRules && hit !== 'deferred' && distance2(h.position,target.position)<=5000**2) cancelHomeguard(h,t);
    if (h.spec.resourceType === 'fury' && !h.hooks?.managesFury && hit !== 'effect' && hit !== 'deferred') h.mana = Math.min(h.maxMana, h.mana + (hit === 'attack' ? 5 : 10));
    if (w.recordingMarks.size) for (const rec of w.recordingMarks) {
      if (rec.target === target && rec.source === h) rec.mark.payload = (rec.mark.payload ?? 0) + dealt;
    }
    if (h.lolRules && hit !== 'deferred') {
      const rootCast = cast?.credit ?? cast;
      if (target.type === 'hero' && h !== target && (hit === 'attack' || hit === 'spell')) {
        s16OnChampionHit(w, h, target, dealt, type, hit, s16CombatOps);
        if (source?.type === 'hero' && !rootCast?.supportPoked && s16TriggerSupportPoke(w, source, target, s16CombatOps) && rootCast) rootCast.supportPoked = true;
      } else if (target.type === 'structure' && (hit === 'attack' || hit === 'spell')) {
        if (source?.type === 'hero' && !rootCast?.supportPoked && s16TriggerSupportPoke(w, source, target, s16CombatOps) && rootCast) rootCast.supportPoked = true;
      }
      s16OmnivampHeal(w, h, target, dealt, s16CombatOps);
    }
  }
  if (dealt && target.type === 'hero') {
    // Each synchronous impact compares this victim's receipts across all of its damage segments, even through a revive.
    target.healthDamageTaken += dealt;
    if (w.lolRules && target.recallAt && (killedByHit || hit !== 'deferred' && target.recallAt - t > 2)) target.recallAt = 0;
    if (w.lolRules && hit !== 'deferred') cancelHomeguard(target,t);
    if (w.lolRules && h && h.side !== target.side && hit !== 'deferred') {
      if (source?.type === 'hero' && hit === 'attack') callForHelp(w, source, target);
      triggerTurretCallForHelp(w, h, target);
    }
    target.lastCombat = t; target.hooks?.takeDamage?.(w, target, dealt);
  }
  if (target.type === 'hero' && creditHero && creditHero.side !== target.side) creditHero.damageDealt += dealt;
  if (target.type === 'ward' && !target.hp && h && target.side !== h.side) {
    if (w.lolRules) clearWardVision(w, target, h);
    else h.visionScore++;
    if (w.lolRules) grantGold(h, target.kind === 'control' ? 30 : target.kind === 'beacon' ? 15 : 25);
  }
  if (target.type === 'monster' && h) {
    if (!w.lolRules) {
      target.target = h;
      target.damageBy[h.side] += dealt; w.activeMonsters.add(target);
    } else {
      const center = target.kind === 'scuttle' ? target.position : target.home;
      const inLeash = distance2(h.position, center) <= target.leashRadius ** 2;
      if (inLeash || (!target.target?.hp && target.disengagedAt < 0))
        target.target = h;
      if (inLeash) target.disengagedAt = -1;
      target.damageBy[h.side] += dealt; w.activeMonsters.add(target);
      if (hit !== 'effect' && h.summoners.some(s => s.spell === 'smite')) heal(w, h, h, dealt * 0.08 + petHeal);
    }
    if (w.lolRules && target.kind === 'herald' && hit === 'attack' && target.hp > 0) {
      const heraldSpec = LOL_S16_CONSTANTS.monsters.herald;
      if (t >= target.eyeOpenAt && target.hp * 10000 > target.maxHp * heraldSpec.eyeMinHpBps) {
        target.eyeOpenAt = t + heraldSpec.eyeCooldownTicks;
        const eyeDamage = Math.round(target.maxHp * heraldSpec.eyeDamageBps / 10000);
        if (eyeDamage > 0) w.damage(h, target, eyeDamage, 'true', 'effect');
      } else if (target.eyeOpenAt > t) {
        target.eyeOpenAt = Math.max(t, target.eyeOpenAt - heraldSpec.eyeAttackRefundTicks);
      }
    }
  }
  if (target.type === 'structure' && target.platesRemaining && (w.lolRules || t < 16800)) {
    const attackerSide = source?.side ?? opposite(target.side);
    const left = w.lolRules ? [90, 75, 55, 30, 0].filter(pct => target.hp * 100 > target.maxHp * pct).length : Math.ceil(target.hp / (target.maxHp / 5));
    while (target.platesRemaining > left) {
      target.platesRemaining--;
      if (w.lolRules) {
        const exp = t + LOL_S16_CONSTANTS.turrets.outer.bulwarkDurationTicks;
        target.bulwarkUntil = exp;
        w.structureBulwarkExpiries[target.index * 5 + (LOL_S16_CONSTANTS.turrets.outer.plates - 1 - target.platesRemaining)] = exp;
      }
      const nearby = w.teams[attackerSide].filter(a => a.hp && distance2(a.position, target.position) <= 1200 ** 2);
      if (nearby.length) splitGold(nearby, w.lolRules ? LOL_S16_CONSTANTS.turrets.outer.plateGold - (target.tier === 'outer' ? 10 * outerDecaySteps(t) : 0) : 165);
      w.emit({ kind: 'turret_plate', tick: t, position: target.position, structureId: target.id, platesRemaining: target.platesRemaining, creditedSide: attackerSide });
    }
  }
  if (target.type === 'hero' && h && t < 16800) { h.bill.laneTradeNetHp += dealt; target.bill.laneTradeNetHp -= dealt; }
  if (w.lolRules && source?.type === 'hero' && source.elixir === 'elixir_of_wrath' && source.elixirUntil > t &&
      dealt && type === 'physical' && target.type === 'hero') heal(w, source, source, Math.round(dealt * 0.12));
  if (w.lolRules && source?.type === 'hero' && source.hp && hit !== 'proc' && hit !== 'deferred' &&
      (dealt || championContact || target.type === 'structure' && hit === 'attack')) {
    onRuneHit(w, source, target, hit, dealt, healthBefore, cast);
    onS16MechanicHit(w, source, target, dealt, hit);
  } else if (w.lolRules && source?.type === 'summon' && source.kind !== 'herald' && h && h.hp && target.type === 'hero' &&
      hit !== 'proc' && hit !== 'deferred' && dealt > 0) {
    onRunePetHit(w, h, target, dealt, healthBefore);
  }
  if (w.lolRules ? killedByHit : target.hp === 0) {
    const killer = killCredit ?? creditHero;
    if (target.type === 'hero') {
      if (!target.preventDeath?.(w, target, source)) killHero(w, target, killer, source);
    }
    else if (target.type === 'monster') killedMonster(w, target, killer);
    else if (target.type === 'minion') killedMinion(w, target, source, killer);
    else if (target.type === 'structure') {
      const side = opposite(target.side);
      const respawnedNexusTurret = w.lolRules && target.tier === 'nexus' && !!target.destroyedOnce;
      if (!respawnedNexusTurret) w.destroyed[side]++;
      target.destroyedOnce = true;
      changeFocus(target, null);
      if (target.kind === 'inhibitor') { target.respawnAt = t + 6000; w.fallenInhibitors.add(target); }
      if (w.lolRules && target.tier === 'nexus') target.respawnAt = t + 3600;
      if (target.kind === 'nexus') w.winner = side;
      if (w.lolRules) { w.bus.creditTargetKill(side, target.id); w.fog.recordStructureDestroyed(target.id, target.side, t); }
      w.emit({ kind: 'structure_destroyed', tick: t, position: target.position, structureId: target.id, creditedSide: side });
      const gold = w.lolRules && target.kind !== 'nexus' ? LOL_S16_CONSTANTS.turrets.destroyGold : undefined;
      let globalGold = gold ? gold.crystalGlobal : 80;
      let pool = w.firstTowerClaimed ? 300 : 450;
      if (target.kind === 'turret' && gold) {
        switch (target.tier) {
          case 'outer': globalGold = gold.outerGlobal; pool = gold.outerLocal; break;
          case 'inner': globalGold = gold.innerGlobal; pool = target.lane === 'mid' ? gold.midInnerLocal : gold.sideInnerLocal; break;
          case 'inhibitor': globalGold = gold.inhibitorGlobal; pool = gold.inhibitorLocal; break;
          case 'nexus': globalGold = respawnedNexusTurret ? 0 : gold.nexusGlobal; pool = gold.nexusLocal; break;
        }
        if (!w.firstTowerClaimed && !respawnedNexusTurret) pool += gold.firstTowerBonus;
      }
      if (w.lolRules && target.kind === 'nexus') {
        if (killer) grantGold(killer, 50);
      } else if (!respawnedNexusTurret) {
        for (const ally of w.teams[side]) grantGold(ally, globalGold + turretBounty);
      }
      if (target.kind === 'turret') {
        w.firstTowerClaimed = true;
        if (pool > 0) {
          const nearby = w.teams[side].filter(a => a.hp && distance2(a.position, target.position) <= 1350 ** 2);
          if (nearby.length) splitGold(nearby, pool);
          else if (h?.hp && h.side === side) grantGold(h, pool);
        }
      }
    }
    if (!target.hp) {
      w.space.remove(target); killer?.hooks?.kill?.(w, killer, target);
      if (w.lolRules && (target.type === 'minion' || target.type === 'hero' || target.type === 'monster')) {
        const witnesses = target.side ? w.teams[opposite(target.side)] : w.heroList;
        for (const ally of witnesses) if (ally.hooks?.nearbyDeath && ally.hp && distance2(ally.position, target.position) <= 1400 ** 2)
          ally.hooks.nearbyDeath(w, ally, target, killer);
      }
      if (w.recordingMarks.size) for (const rec of w.recordingMarks) if (rec.target === target) w.recordingMarks.delete(rec);
    }
  } else if ((!w.lolRules || target.hp) && target.type === 'hero' && dealt && hit !== 'effect' && hit !== 'proc' && hit !== 'deferred') passive(w, target, 'on_damage_taken', source);
  if (target.type === 'hero' && hit === 'attack' && h && target.passives.has('thorns')) {
    h.grievous = Math.max(h.grievous, t + 60); w.damage(target, h, 15 + target.stats.armor * 0.12, 'magic', 'effect');
  }
  if (h && hit === 'spell' && dealt && h.passives.has('echo') && h.echoReady <= t) {
    h.echoReady = t + 180;
    for (const u of w.enemiesIn(h, target.position, 320).slice(0, 3)) w.damage(h, u, 55 + h.stats.abilityPower * 0.1, 'magic', 'effect');
  }
  if (dealt > 0) {
    h?.hooks?.outgoingDamage?.(w, h, target, dealt, hit);
    target.afterHit?.(w, source, dealt, hit);
    const curse = type === 'magic' && target.hp && target.marks.cursed_touch;
    if (curse && curse.expiresTick > t) {
      const mummy = w.heroes[curse.sourceSeat];
      if (mummy && (h?.side ?? source?.side) === mummy.side)
        w.damage(h ?? mummy, target, Math.max(1, Math.round(dealt * 0.1)), 'true', 'proc');
    }
    if (source?.type === 'hero' && (hit === 'attack' || hit === 'spell')) {
      source.enchantedHit?.(w, source, target, hit, cast);
      source.tidecallerHit?.(w, source, target, hit, cast);
    }
  }
  if (soulAtImpact && h?.hp) {
    const eligible = soulAtImpact === 'ocean' ? dealt > 0 && hit !== 'deferred' : soulContact;
    if (eligible) onSoulHit(w, h, target);
  }
  return dealt;
}
const deathBounties = [300, 274, 220, 176, 140, 100] as const;
function killHero(w: RiftWorld, victim: Hero, killer: Hero | null, source: Unit | null = null) {
  const t = w.tick;
  if (victim.passives.has('revive') && victim.reviveReady <= t) {
    victim.hp = Math.max(1, Math.floor(victim.maxHp * 0.4)); setStasis(w, victim, t + 60); victim.reviveReady = t + 6000; return;
  }
  const credited = w.teams[opposite(victim.side)].filter(h => t - (victim.contributors.get(h.seatId) ?? -10000) <= 15 * TICK_RATE_HZ);
  if (!killer) killer = credited.reduce<Hero | null>((last, h) => !last || victim.contributors.get(h.seatId)! > victim.contributors.get(last.seatId)! ? h : last, null);
  const shutdown = bountyGold(w,victim);
  const assists = credited.filter(h => h !== killer);
  const firstBlood = killer !== null && !w.firstBloodClaimed;
  const baseKill = w.lolRules ? deathBounties[Math.min(5, victim.deathStreak)]! : 300;
  if (w.lolRules) {
    victim.deathStreak++;
    if (killer) {
      killer.deathStreak = 0;
      if (killer.hp > 0) {
        if (victim.redBuff > t) killer.redBuff = Math.max(killer.redBuff, victim.redBuff, t + 600);
        if (victim.blueBuff > t) killer.blueBuff = Math.max(killer.blueBuff, victim.blueBuff, t + 600);
      }
    }
  }
  if (killer) {
    w.firstBloodClaimed = true;
    killer.kills++;
    if (w.lolRules) w.bus.creditTargetKill(killer.side, victim.id);
  }
  if (w.lolRules) {
    darkHarvestCredit(w, killer, source);
    onRuneUnitDeath(w, victim, killer);
  }
  if (w.recorder && w.teams[victim.side].every(h => !h.hp)) w.recorder.aces.add(t + '-' + victim.seatId);
  const participants = killer ? [killer, ...assists] : assists;
  if (w.lolRules && assists.length) splitGold(assists, Math.floor(baseKill / 2) +
    (firstBlood ? LOL_S16_CONSTANTS.kills.firstBloodAssistBonus : 0));
  const share = w.lolRules ? lolSharedXpFactorBps(participants.filter(h => h.hp > 0).length) : 0;
  for (const h of participants) {
    if (h === killer) { h.streak++; h.multi = t - h.lastKill <= 200 ? h.multi + 1 : 1; h.lastKill = t; grantGold(h, baseKill + shutdown + (firstBlood ? (w.lolRules ? LOL_S16_CONSTANTS.kills.firstBloodBonus : 150) : 0)); }
    else { h.assists++; if (!w.lolRules) grantGold(h, firstBlood ? 150 : 100); }
    if (w.lolRules && h.deferred) clearDebt(w, h);
    if (w.lolRules && !h.hp && h.hooks?.death) refresh(h, t);
    if (h.hp > 0) {
      if (!w.lolRules) {
        heal(w, h, h, Math.max(1, Math.round((h.maxHp - h.hp) * 0.14)));
        if (!h.spec.resourceType || h.spec.resourceType === 'mana') h.mana = Math.min(h.maxMana, h.mana + Math.round(h.maxMana * 0.15));
        if (hasMagazineMana(h)) w.spellManaSpent[h.index] = Math.max(0, w.spellManaSpent[h.index]! - Math.round(h.stats.mana * 0.15));
        h.fast = Math.max(h.fast, t + 35); h.fastBps = Math.max(h.fastBps, 1000);
      }
      if (h.form?.p.extendOnTakedownTicks) {
        h.form.until += h.form.p.extendOnTakedownTicks; if (h.form.slot) h.skills[h.form.slot].activeUntil = h.form.until;
      }
      if (w.lolRules) {
        const catchup = Math.min(18000, Math.max(6000, 10000 + 1500 * (victim.level - h.level)));
        experience(h, Math.round((150 + 45 * victim.level) * catchup * share / 1e8), t);
      } else experience(h, 260 + 42 * victim.level, t);
    }
    const mark = victim.executeMarks.get(h.seatId);
    if (mark && mark.until >= t) h.skills[mark.slot].cooldownTicks = 0;
    if (h.passives.has('ultimate_refund')) h.skills.R.cooldownTicks = Math.floor(h.skills.R.cooldownTicks * 0.8);
    if (w.lolRules) {
      if (h.ghostUntil > t) h.ghostUntil += 80;
      onRuneTakedown(h, t, w, victim);
      s16OnHeroTakedown(w, h, victim, h === killer, s16CombatOps);
    }
    passive(w, h, 'on_takedown', victim);
  }
  if (!w.lolRules || participants.length) {
    victim.bountyBaseline = Math.max(0, victim.earned - w.teams[opposite(victim.side)].reduce((sum,e) => sum + e.earned,0) / 5);
    victim.streak = 0;
  }
  victim.deaths++; victim.recallAt = 0; victim.charge = null; victim.dash = null; victim.attackTarget = null; victim.attackAt = 0;
  if (w.lolRules) {
    clearControl(victim, t, true);
    victim.potionUntil = victim.potionHealRemainder = victim.mossShield = victim.ghostUntil = victim.gustwalkerUntil = 0;
    onRuneDeath(victim, t);
    for (const enemy of w.teams[opposite(victim.side)]) if (enemy.tauntSource === victim) clearTaunt(enemy);
    victim.aggression = 0; victim.attackedHero = null;
    const row = victim.index * 10;
    w.aggroMatrix.fill(0, row, row + 10);
    if (w.turretCalls.size) for (let pair = row; pair < row + 10; pair++) w.turretCalls.delete(pair);
    victim.graniteShield = w.overhealShield[victim.index] = w.overhealUntil[victim.index] = victim.shieldUntil = 0;
    victim.mountainSoulShield = victim.oceanSoulHp = victim.oceanSoulMana = 0;
    victim.mountainSoulReady = t + dragons.mountain.outOfCombatTicks;
    victim.temporaryShields.length = 0;
    victim.lastChampionDamage = -1000;
    w.skills.endFollowingZones(victim);
    clearDebt(w, victim);
    w.overlappingSlows.delete(victim);
    victim.multi = 0; victim.lastKill = -10000;
    s16OnHeroDeath(victim, t);
    victim.hooks?.death?.(w, victim);
  }
  victim.attackRemainder = victim.hpRegenRemainder = victim.mpRegenRemainder = 0;
  if (w.lolRules) {
    victim.respawnAt = t + lolRespawnTicks(victim.level, t);
  } else {
    const minute = 60 * TICK_RATE_HZ;
    const lateTicks = Math.max(0, t - 23 * minute);
    const deathTicks = 10 * TICK_RATE_HZ + (victim.level - 1) * 34 +
      Math.min(25, Math.floor(t / minute)) * 8 + Math.floor(lateTicks / 45);
    victim.respawnAt = t + Math.min(65 * TICK_RATE_HZ, deathTicks);
  }
  if (w.championDeathObservers.length) {
    const assistSeats = assists.map(a => a.seatId);
    for (const observer of w.championDeathObservers) observer.hooks!.championDeath!(w, observer, victim, killer, assistSeats);
  }
  const lostBaron = w.lolRules && victim.baronBuff > t;
  victim.baronBuff = victim.elderBuff = victim.redBuff = victim.blueBuff = victim.stealth = victim.shield = 0;
  if (lostBaron) refresh(victim, t);
  if (victim.form) endForm(w, victim);
  victim.empower = victim.forcedMove = null; victim.airborneUntil = victim.castLockUntil = 0; victim.marks = {};
  delete victim.enchantedHit;
  delete victim.tidecallerHit;
  for (const slot of ['Q','W','E','R'] as const) {
    if (victim.skills[slot].stage || victim.recasts[slot]) closeRecast(victim,slot);
    delete victim.skills[slot].activeUntil;
  }
  if (victim.steroid) w.skills.endSteroid(victim);
  victim.burns.length = 0; victim.deferred = 0; victim.destination = null; victim.direction = null; victim.path = [];
  victim.nextHit = victim.nextHitToken = victim.opening = victim.attackOpening = null;
  const trajectory = [];
  for (let i = Math.max(0, t - 80); i < t; i++) {
    const j = (i % 81) * 3;
    trajectory.push({ tick: i, position: { x: victim.trajectory[j]!, y: victim.trajectory[j + 1]! }, hp: victim.trajectory[j + 2]! });
  }
  trajectory.push({ tick: t, position: { ...victim.position }, hp: 0 });
  victim.bill.deathTraces.push({ deathTick: t, killer: killer?.seatId ?? null, trajectory,
    unusedSummoners: victim.summoners.filter(s => !s.cooldownTicks).map(s => s.spell), unusedActiveItems: activeInventory(victim), lastCast: victim.lastCast?.slot ?? null,
    ...(w.lolRules && { unspentGold: victim.gold }) });
  if (w.lolRules) w.fog.recordKill(t, killer?.seatId ?? null, victim.seatId, assists.map(a => a.seatId));
  w.emit({ kind: 'kill', tick: t, position: victim.position, killer: killer?.seatId ?? null, victim: victim.seatId, assists: assists.map(a => a.seatId), bountyGold: killer ? shutdown : 0, streak: killer?.streak ?? 0 });
  if (w.modern && killer) {
    if (killer.multi > 1) w.emote(killer, 'multi_kill'); else if (!assists.length) w.emote(killer, 'solo_kill');
  }
  victim.contributors.clear(); victim.executeMarks.clear();
}
export function smiteDamage(h: Hero, tick: number) {
  if (!h.lolRules) return 490 + 28 * h.level;
  const borrowed = spellbookSmiteDamage(h);
  if (borrowed !== undefined) return borrowed;
  const tier = h.jungleCs >= 40 || tick >= 16800 ? 2 : h.jungleCs >= 20 || tick >= 9600 ? 1 : 0;
  return LOL_S16_CONSTANTS.smiteDamage[tier];
}
// Dispatch on the active kind so both Quicksilver items use the same cleanse and cooldown.
export function isQuicksilver(active: { kind: string }) { return active.kind === 'qss_cleanse'; }
export function useQuicksilver(w: RiftWorld, h: Hero) {
  if (!h.lolRules) return;
  h.stunned = h.rooted = h.silenced = h.slow = h.exhaust = 0;
  delete h.marks.frost_shot; w.overlappingSlows.delete(h);
  clearControl(h, w.tick, true);
}
export function activate(w: RiftWorld, h: Hero, cast: NonNullable<TickAction['cast']>, target: Unit | null, aim: Vec2): boolean {
  const t = w.tick;
  const controlled = h.lolRules && Math.max(h.suppressed, h.taunted, h.polymorphed) > t;
  if (cast.slot === 'WARD') {
    if (controlled) return false;
    if (h.heraldEye) { summonHerald(w, h, w.nav.landing(h.position, toward(h.position, aim, Math.min(550, Math.sqrt(distance2(h.position, aim)))))); return true; }
    if (!h.lolRules) {
      if (!h.wardCharges || distance2(h.position, aim) > 650 ** 2 || !w.nav.isWalkable(aim)) return false;
      h.wardCharges--; if (!h.wardReady) h.wardReady = t + 1800;
      w.deploy(h, 'stealth', aim, 90, 1800); return true;
    }
    if (!h.wardCharges) return false;
    const spec = trinketSpec(h.trinket);
    const trinketCd = runeTrinketCooldown(h, spec.cooldownTicks);
    if (h.trinket === 'oracle_lens') {
      h.wardCharges--; if (!h.wardReady) h.wardReady = t + trinketCd;
      h.sweeperUntil = t + 120;
      return true;
    }
    const maxRange = h.trinket === 'farsight_alteration' ? 4000 : 650;
    if (distance2(h.position, aim) > maxRange ** 2 || !w.nav.isWalkable(aim)) return false;
    h.wardCharges--; if (!h.wardReady) h.wardReady = t + trinketCd;
    if (h.trinket === 'farsight_alteration') w.deploy(h, 'beacon', aim, 1, Infinity);
    else { const ward = w.deploy(h, 'stealth', aim, 90, 1800); deepWard(w, h, ward, 'totem'); }
    return true;
  }
  if (cast.slot === 'ITEM_ACTIVE') {
    const slotIdx = h.inventory.findIndex(i => {
      if (!i || i.cooldownTicks || (cast.targetUnitId && Object.hasOwn(ITEM_CATALOG, cast.targetUnitId) && cast.targetUnitId !== i.itemId)) return false;
      const active = resolveItemSpec(i.itemId, h.lolRules).active;
      if (!active) return false;
      if (controlled || h.lolRules && h.stunned > t) return isQuicksilver(active);
      if (h.lolRules && h.silenced > t) {
        return isQuicksilver(active) || active.kind === 'consume_health_potion' || active.kind === 'consume_refillable_potion';
      }
      return true;
    });
    const slot = slotIdx >= 0 ? h.inventory[slotIdx] : null;
    const a = slot && resolveItemSpec(slot.itemId, h.lolRules).active; if (!slot || !a) return false;
    const group = activeIndex(h, a.kind);
    if (h.lolRules && w.itemActiveUntil[group]! > t) return false;
    let consumedSlot = false;
    switch (a.kind) {
      case 'consume_health_potion': case 'consume_refillable_potion':
        if (!h.lolRules || (a.kind === 'consume_refillable_potion' && !h.refillableCharges)) return false;
        h.potionUntil = t + a.durationTicks; h.potionDuration = a.durationTicks; h.potionTotal = a.heal; h.potionHealRemainder = 0;
        timeWarpHeal(w, h, a.heal);
        if (a.kind === 'consume_refillable_potion') h.refillableCharges--;
        else { h.inventory[slotIdx] = null; consumedSlot = true; equip(h, t, true); }
        break;
      case 'consume_elixir': return false; // The shop applies elixirs immediately.
      case 'zhonya_stasis': {
        const until = t + a.durationTicks;
        setStasis(w, h, until);
        h.charge = null; h.dash = null;
        if (w.lolRules) {
          w.emit({ kind: 'transform', tick: t, position: h.position, seatId: h.seatId, formId: 'zhonya_stasis', active: true });
          w.later(a.durationTicks, () => {
            if (h.stasis <= w.tick) {
              w.emit({ kind: 'transform', tick: w.tick, position: h.position, seatId: h.seatId, formId: 'zhonya_stasis', active: false });
            }
          });
        }
        break;
      }
      case 'redemption_heal':
        if (distance2(h.position, aim) > a.range ** 2) return false;
        w.later(a.delayTicks, () => { for (const ally of w.teams[h.side]) if (distance2(aim, ally.position) <= a.radius ** 2) heal(w, h, ally, a.heal); }); break;
      case 'locket_shield': for (const ally of w.teams[h.side]) if (distance2(h.position, ally.position) <= a.radius ** 2) shield(w, h, ally, a.shield, a.durationTicks, a.kind); break;
      case 'ghostblade_haste': h.fast = t + a.durationTicks; h.fastBps = a.moveSpeedBps; break;
      case 'gargoyle_fortify': {
        const bonus = h.lolRules ? Math.max(0, h.maxHp - baseHealthAtLevel(h)) : h.maxHp - h.spec.baseStats.health;
        shield(w, h, h, a.shield + Math.floor(bonus * a.bonusHealthShieldBps / 10000), a.durationTicks, a.kind); break;
      }
      case 'place_control_ward':
        if (distance2(h.position, aim) > a.range ** 2 || !w.nav.isWalkable(aim)) return false;
        w.deploy(h, 'control', aim, 160, Infinity);
        h.inventory[slotIdx] = null;
        equip(h, t, h.lolRules);
        consumedSlot = true;
        break;
      case 'place_sightstone_ward': {
        if (h.supportWardCharges <= 0 || distance2(h.position, aim) > a.range ** 2 || !w.nav.isWalkable(aim)) return false;
        h.supportWardCharges--;
        const ward = w.deploy(h, 'stealth', aim, 90, 1800);
        deepWard(w, h, ward, 'stealth');
        break;
      }
      default:
        if (!activateS16Item(w, h, a, target, aim, s16CombatOps)) return false;
        break;
    }
    const itemCd = h.lolRules ? runeItemCooldown(h, a.cooldownTicks) : a.cooldownTicks;
    if (h.lolRules) w.itemActiveUntil[group] = t + itemCd;
    h.lastActivatedItem = slot.itemId;
    if (!consumedSlot) slot.cooldownTicks = itemCd;
    return true;
  }
  const slot = h.summoners[cast.slot === 'SUMMONER_1' ? 0 : 1];
  if (slot.cooldownTicks) {
    if (h.lolRules && slot.spell === 'flash' && !controlled && h.rooted <= t && h.silenced <= t && !w.skills.grounded(h) &&
        hexflash(w, h, slot.cooldownTicks, aim, to => w.place(h, w.nav.landing(h.position, to, true)))) {
      return true;
    }
    return false;
  }
  if (controlled && (h.suppressed > t || slot.spell !== 'cleanse')) return false;
  if (h.lolRules && (slot.spell === 'flash' || slot.spell === 'teleport') &&
    (h.rooted > t || h.silenced > t || w.skills.grounded(h))) return false;
  switch (slot.spell) {
    case 'heal': {
      let ally: Hero | undefined;
      for (const other of w.teams[h.side]) if (other !== h && other.hp && distance2(h.position, other.position) <= 850 ** 2 &&
          (!ally || other.hp < ally.hp)) ally = other;
      for (const recipient of ally ? [h, ally] : [h]) {
        heal(w, h, recipient, 90 + 15 * h.level);
        recipient.healHasteUntil = t + 20;
      }
      break;
    }
    case 'ghost':
      if (!h.lolRules) return false;
      h.ghostBps = 2400 + Math.round((h.level - 1) * 2400 / 17);
      h.ghostUntil = t + 200; refresh(h, t);
      break;
    case 'barrier': shield(w, h, h, 115 + 20 * h.level, 40, 'barrier'); break;
    case 'flash':
      if (w.skills.grounded(h)) return false;
      w.place(h, w.nav.landing(h.position, toward(h.position, aim, Math.min(425, Math.sqrt(distance2(h.position, aim)))), true)); break;
    case 'smite': {
      if (target?.type !== 'monster' || distance2(h.position, target.position) > 550 ** 2) return false;
      const grove = h.lolRules && h.hooks?.channelGrove && isGroveCamp(target);
      if (grove && !h.groveReadyAt?.has(target.id)) return false;
      const damage = grove ? target.hp : smiteDamage(h,t);
      w.damage(h, target, damage, 'true', h.lolRules ? 'smite' : 'effect'); break;
    }
    case 'teleport':
      if (h.lolRules && t < 12000 && target?.type !== 'structure') return false;
      if (!target?.hp || target.side !== h.side || !['minion', 'structure', 'ward', 'summon'].includes(target.type)) return false;
      if (h.lastDamage >= t || h.silenced > t) return false;
      h.teleportStart = t; h.teleportAt = t + 60; h.teleportTarget = target;
      if (w.lolRules && target.type === 'minion') {
        target.velocity.x = target.velocity.y = 0;
        target.leg = null;
        target.pose = 'idle';
      }
      h.path = []; h.direction = h.destination = null;
      h.dash = h.charge = h.attackOpening = h.attackTarget = null; h.attackAt = 0;
      break;
    case 'ignite': case 'exhaust':
      if (!target?.hp || target.type !== 'hero' || target.side === h.side || distance2(h.position, target.position) > 650 ** 2) return false;
      if (slot.spell === 'ignite') { ignite(w, h, target, 12 + h.level * 3, 5, false, false, true); target.grievous = Math.max(target.grievous, t + 100); }
      else { target.exhaust = t + 60; slow(w, target, 3500, 60, h); } break;
    case 'cleanse':
      h.stunned = h.silenced = h.rooted = h.slow = h.exhaust = h.grievous = 0;
      if (h.lolRules) {
        clearControl(h, t, false);
        delete h.marks.frost_shot;
        w.overlappingSlows.delete(h);
        if (h.airborneUntil <= t) { h.forcedMove = null; w.displaced.delete(h); }
        h.burns = h.burns.filter(b => !b.ignite);
      } else h.burns.length = 0;
      break;
  }
  const castSpell = slot.spell;
  const baseCd = ({ flash: 6000, smite: 900, teleport: 6000, ignite: 3600, exhaust: 3600, cleanse: 4200, heal: 4800, barrier: 3600, ghost: 4200 })[castSpell];
  slot.cooldownTicks = h.lolRules ? runeSummonerCooldown(h, baseCd) : baseCd;
  if (h.lolRules) {
    if (h.keystone === 'unsealed_spellbook') restoreSpellbookSlot(h, cast.slot === 'SUMMONER_1' ? 0 : 1, t);
    onRuneSummonerCast(w, h, castSpell);
  }
  return true;
}
function endTeleport(h: Hero) {
  h.teleportStart = h.teleportAt = 0; h.teleportTarget = null;
  if (h.pose === 'channel') h.pose = 'idle';
}
// Resolve after impacts, crowd control and ward expiry, including on the landing tick.
export function advanceTeleport(w: RiftWorld, h: Hero) {
  const target = h.teleportTarget;
  if (!h.hp || !target?.hp || h.lastDamage >= h.teleportStart || h.airborneUntil > w.tick || h.forcedMove || h.stunned > w.tick || h.silenced > w.tick || (h.lolRules && Math.max(h.suppressed, h.taunted, h.polymorphed) > w.tick)) endTeleport(h);
  else if (w.tick >= h.teleportAt) {
    endTeleport(h);
    if (w.lolRules) cancelHomeguard(h,w.tick);
    const origin = w.recorder ? { ...h.position } : undefined;
    w.place(h, w.nav.isWalkable(target.position) ? target.position : w.nav.outsideWall(target.position));
    if (w.recorder) w.recordProc('teleport_arrive', h, target, undefined, undefined, origin, h.position);
    return true;
  } else h.pose = 'channel';
  return false;
}
export function unitSpellCallForHelp(w: RiftWorld, attacker: Hero, victim: Hero) {
  callForHelp(w, attacker, victim);
}
export function hastedCooldownTicks(w: RiftWorld, h: Hero, slot: SkillSlot, baseTicks: number, t: number): number {
  const sphereHaste = slot === 'Q' && h.spec.slug === 'syndra' ? h.skills.R.rank * frozenValue(h, 'R', 'QHastePerRank') : 0;
  return Math.max(1, Math.round(baseTicks * 100 /
    (100 + sphereHaste + (h.items.abilityHaste ?? 0) + s16ExtraAbilityHaste(h, slot, t) + (h.lolRules ? runeAbilityHaste(h, slot) : 0) + (h.blueBuff > t ? 15 : 0) + (w.lolRules ? h.dragonBuffs.hextech * dragons.hextech.abilityHaste + (h.elementalNav?.hextechField(h.position)?.abilityHaste ?? 0) : w.soul[h.side] === 'cloud' && slot === 'R' ? 20 : 0))));
}
function advanceSkillStates(w: RiftWorld, h: Hero) {
  const t = w.tick;
  for (const key of h.chargeSlots) {
    const state = h.skills[key], kit = activeKit(h)[key];
    if (state.rechargeTicks && !--state.rechargeTicks && state.charges! < state.maxCharges!) {
      state.charges!++;
      if (state.charges! < state.maxCharges!) {
        const baseRecharge = (kit.rechargeTicksByRank ?? kit.cooldownTicksByRank)[Math.max(0, state.rank-1)]!;
        state.rechargeTicks = h.lolRules ? hastedCooldownTicks(w, h, key, baseRecharge, t) : baseRecharge;
      }
    }
  }
  if (h.form && t >= h.form.until) endForm(w, h);
  if (h.empower && t >= h.empower.until) {
    if (h.empower.token.slot) delete h.skills[h.empower.token.slot].activeUntil;
    h.empower = null;
  }
}
export function updateHero(w: RiftWorld, h: Hero) {
  const t = w.tick;
  const { Q, W, E, R } = h.skills;
  if (Q.cooldownTicks) Q.cooldownTicks--; if (W.cooldownTicks) W.cooldownTicks--;
  if (E.cooldownTicks) E.cooldownTicks--; if (R.cooldownTicks) R.cooldownTicks--;
  const sum0 = h.summoners[0], sum1 = h.summoners[1];
  if (sum0.cooldownTicks) sum0.cooldownTicks--;
  if (sum1.cooldownTicks) sum1.cooldownTicks--;
  const inv = h.inventory;
  for (let i = 0; i < 6; i++) { const slot = inv[i]; if (slot && slot.cooldownTicks) slot.cooldownTicks--; }
  if (h.chargeSlots.length || h.form || h.empower) advanceSkillStates(w,h);
  if (t === h.wardReady) {
    const spec = h.lolRules ? trinketSpec(h.trinket) : { maxCharges: 2, cooldownTicks: 1800 };
    h.wardCharges = Math.min(spec.maxCharges, h.wardCharges + 1);
    h.wardReady = h.wardCharges < spec.maxCharges ? t + (h.lolRules ? runeTrinketCooldown(h, spec.cooldownTicks) : spec.cooldownTicks) : 0;
  }
  if (h.lolRules && h.shield) expireShields(w, h);
  else if (t === h.shieldUntil) h.shield = 0;
  if (t === h.fast) h.fastBps = 0;
  if (h.steroid && t >= h.steroid.expires) w.skills.endSteroid(h);
  if (t === h.bonusUntil || t === h.inspired) refresh(h, t);
  if (h.lolRules) {
    // Each half-second pays 1.02 gold. Integer wallets receive the extra gold every 50 payouts.
    if (t >= 1300 && t % 10 === 0) {
      const payout = (t - 1300) / 10 + 1;
      grantGold(h, payout % 50 === 0 ? 2 : 1);
    }
    if (h.corrosionUntil && t >= h.corrosionUntil) h.corrosionHalfPoints = h.corrosionUntil = 0;
    if (h.tauntSource && (h.taunted <= t || (!h.tauntMode && (!h.tauntSource.hp || h.tauntSource.stasis > t || !w.fog.visible(h.side, h.tauntSource))) || (h.tauntMode && h.tauntMode !== 'berserk' && (!h.tauntSource.hp || h.tauntSource.stasis > t)))) clearTaunt(h, t);
    updateKeystone(h, t, w);
    updateSupportQuest(w, h, s16CombatOps);
    if ((h.elixir && h.elixirUntil <= t) || t === h.ghostUntil || t === h.gustwalkerUntil || t === h.ironTrailUntil || t === h.polymorphed)
      refresh(h, t);
  }
  if (!h.hp) {
    if ((h.lolRules && !h.respawnAt) || t < h.respawnAt) return;
    h.hp = h.maxHp; h.mana = initialResource(h.spec, h.maxMana); h.deathCastUntil = undefined; h.reloadUntil = 0; h.respawnAt = 0; w.place(h, RIFT_MAP_SPEC.bases[h.side].fountain.center);
    if (h.lolRules) {
      h.leftSpawn=true; h.homeguardReady=0; h.homeguardMode=t<LOL_S16_CONSTANTS.homeguard.upgradeTick?'respawn':'fountain';
      w.spellManaSpent[h.index] = 0; clearControl(h, t, true);
      h.lastCombat = -1000;
      h.hooks?.fountainArrival?.(w, h);
    }
  }
  if (h.lolRules && w.soul[h.side]) updateSoul(w, h);
  if (h.spec.resourceType === 'energy' && !(t & 1)) h.mana = Math.min(h.maxMana, h.mana + 1);
  if (h.spec.resourceType === 'fury' && !h.hooks?.managesFury && t - h.lastCombat > 100 && t % 10 === 0) h.mana = Math.max(0, h.mana - 1);
  if (h.reloadUntil && h.reloadUntil <= t) { h.mana = h.maxMana; h.reloadUntil = 0; }
  h.hooks?.tick?.(w,h);
  if (h.lolRules && h.recallAt && (channelControlled(h, t) || h.rooted > t || w.skills.grounded(h, true))) h.recallAt = 0;
  if (h.recallAt && t >= h.recallAt) {
    w.place(h, RIFT_MAP_SPEC.bases[h.side].fountain.center); h.recallAt = 0; h.lastRecall = t;
    if (h.lolRules) {
      h.leftSpawn=true; h.homeguardReady=0; h.homeguardMode='none';
      h.lastCombat = -1000;
      h.hooks?.fountainArrival?.(w, h);
    }
  }
  if (h.lolRules) {
    if (h.elixir === 'elixir_of_sorcery' && h.elixirUntil > t) {
      h.sorceryManaRemainder += 15;
      if (h.sorceryManaRemainder >= 20) {
        h.sorceryManaRemainder -= 20;
        if (!h.spec.resourceType || h.spec.resourceType === 'mana') h.mana = Math.min(h.maxMana, h.mana + 1);
        else if (hasMagazineMana(h)) w.spellManaSpent[h.index] = Math.max(0, w.spellManaSpent[h.index]! - 1);
      }
    }
    if (h.potionUntil && t <= h.potionUntil) {
      // Carry fractional effective healing through changes in Grievous Wounds, including the final tick.
      const denominator = h.potionDuration * 10000;
      h.potionHealRemainder += Math.round(h.potionTotal * 10000 * healMultiplier(w, h, h));
      const hp = Math.floor(h.potionHealRemainder / denominator);
      if (hp) { h.potionHealRemainder %= denominator; restoreHealth(w, h, h, hp, true); }
      if (t === h.potionUntil) h.potionUntil = h.potionHealRemainder = 0;
    }
    if (h.junglePet === 'mosstomper' && t - Math.max(0, h.lastCombat, h.lastAttack, h.lastDamage) >= 200) mossShield(h);
    const fountain = w.inFountain(h);
    if (fountain && h.refillableCharges < 2 && h.inventory.some(i => i?.itemId === 'refillable_potion')) h.refillableCharges = 2;
    updateHomeguard(w,h);
    updateS16ItemTick(w, h, s16CombatOps);
  }
  if (t % 20 === 0) {
    if (!h.lolRules && t >= 600) grantGold(h, 2);
    const fountain = w.inFountain(h);
    if (!w.lolRules && w.soul[h.side] === 'mountain' && t - h.lastDamage > 120) shield(w, h, h, Math.round(h.maxHp * 0.08), 60, 'mountain_soul');
    const oceanRegen = h.dragonBuffs.ocean * (w.lolRules ? (h.maxHp - h.hp) * dragons.ocean.missingHpPerSecondBps / 10000 : 2);
    let natHp = 2, natMp = 3;
    const manaUser = (h.spec.resourceType ?? 'mana') === 'mana';
    if (h.lolRules) {
      const baseRegen = lolStatCentiAtLevel(h.spec.hpRegenPer5Centi ?? 700, h.spec.hpRegenGrowthPer5Centi ?? 55, h.level);
      h.hpRegenRemainder += Math.round(baseRegen * (10000 + (h.items.healthRegenBps ?? 0)) / 10000);
      natHp = Math.floor(h.hpRegenRemainder / 500); h.hpRegenRemainder %= 500;
      if (manaUser || hasMagazineMana(h)) {
        h.mpRegenRemainder += lolStatCentiAtLevel(h.spec.mpRegenPer5Centi ?? 700, h.spec.mpRegenGrowthPer5Centi ?? 55, h.level);
        natMp = Math.floor(h.mpRegenRemainder / 500); h.mpRegenRemainder %= 500;
      }
    }
    heal(w, h, h, fountain ? Math.ceil(h.maxHp / 4) : natHp + (h.items.healthRegen ?? 0) + oceanRegen + (h.redBuff > t && t - h.lastDamage > 100 ? 15 : 0) + (!w.lolRules && w.soul[h.side] === 'ocean' ? 12 : 0));
    const manaRestored = fountain ? 100 : natMp + (h.items.manaRegen ?? 0) + (h.blueBuff > t ? 14 : 0);
    if (manaUser) h.mana = Math.min(h.maxMana, h.mana + manaRestored);
    else if (hasMagazineMana(h)) w.spellManaSpent[h.index] = Math.max(0, Math.min(h.stats.mana, w.spellManaSpent[h.index]!) - manaRestored);
  }
}
// Periodic damage and hostile passives resolve only after all ten status clocks have advanced.
export function advanceHeroEffects(w: RiftWorld, h: Hero) {
  if (!h.hp) return;
  const t = w.tick;
  if (t % 20 === 0) {
    if (!w.lolRules && h.deferred) { const part = Math.ceil(h.deferred / 3); h.deferred -= part; w.damage(h.deferredBy, h, part, 'true', 'effect'); }
    if (h.hp && h.passives.has('immolate')) for (const u of w.enemiesIn(h, h.position, 300)) w.damage(h, u, 15 + h.maxHp * 0.01, 'magic', 'effect');
  }
  for (let i = h.burns.length - 1; i >= 0; i--) {
    const b = h.burns[i]!; if (t < b.next) continue;
    const proc = w.recorder ? b.ignite ? 'ignite_tick' : b.elder ? 'elder_burn' : 'red_burn' : undefined;
    b.next += 20; if (!--b.remaining) h.burns.splice(i, 1);
    const type = b.magic ? 'magic' : 'true';
    if (proc) w.procDamage(proc, b.source, h, b.amount, type, undefined, undefined, 'effect');
    else w.damage(b.source, h, b.amount, type, 'effect');
    if (!h.hp) break;
  }
  if (w.lolRules) advanceRuneBurns(w, h);
  const innate = activeKit(h).passive;
  if (innate.trigger === 'periodic' || (innate.trigger === 'always' && innate.effect.kind !== 'stat_bonus'))
    passive(w, h, innate.trigger, h.target);
}
export function intercept(origin: Vec2, target: Vec2, velocity: Vec2, speed: number): Vec2 | null {
  if (speed <= 0) return null;
  const dx = target.x - origin.x, dy = target.y - origin.y;
  const a = velocity.x ** 2 + velocity.y ** 2 - speed ** 2, b = 2 * (dx * velocity.x + dy * velocity.y), c = dx * dx + dy * dy;
  if (!c) return { ...target };
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const roots = Math.abs(a) < 1e-9 ? [-c / b] : [(-b - Math.sqrt(disc)) / (2 * a), (-b + Math.sqrt(disc)) / (2 * a)];
  const t = Math.min(...roots.filter(n => n >= 0 && Number.isFinite(n)));
  return Number.isFinite(t) ? point(target.x + velocity.x * t, target.y + velocity.y * t) : null;
}
// SkillSystem.fly rounds each position. The first segment is swept in the launch tick.
function projectileContactTick(firstStep: number, from: Vec2, to: Vec2, speed: number, radius: number, homing: boolean) {
  if (speed <= 0) return Infinity;
  const distance = Math.sqrt(distance2(from, to)), norm = distance || 1;
  const dx = (to.x - from.x) * speed / norm, dy = (to.y - from.y) * speed / norm;
  let start = from;
  for (let step = 0; step <= Math.ceil(distance / Math.max(1, speed - 1)) + 1; step++) {
    const end = homing ? toward(start, to, Math.min(speed, Math.sqrt(distance2(start, to)))) : point(start.x + dx, start.y + dy);
    if (segmentDistance2(to, start, end) <= radius * radius) return firstStep + step;
    start = end;
  }
  return Infinity;
}
export function estimate(w: RiftWorld, h: Hero, slot: SkillSlot | 'AA', u: Unit, executionTick = w.tick): number {
  if (u.marks.force_of_will || w.untargetableFrom(u, h) || (w.lolRules && h.hooks?.channelGrove && isGroveCamp(u))) return 0;
  if (slot === 'R' && (h.spec.slug === 'veigar' || h.spec.slug === 'syndra') && u.type !== 'hero') return 0;
  if (h.lolRules && u.type === 'ward') return slot === 'AA' && h.blinded <= executionTick &&
    !(u.owner.spec.slug === 'jarvan_iv' && u.castSlot === 'E') ? (h.passives.has('blackout') ? 3 : 1) : 0;
  if (slot === 'AA') {
    if (h.lolRules && (h.blinded > executionTick || h.polymorphed > executionTick || h.suppressed > executionTick)) return 0;
    if (h.lolRules && h.spec.slug === 'zeri' && u.type !== 'structure') {
      const zap = zapDamage(h, u);
      return projectedDamage(w, h, u, zap.amount, zap.type, false);
    }
    const structure = u.type === 'structure' ? structureAttack(h) : undefined;
    const smash = h.lolRules && !structure && h.spec.slug === 'galio' && h.passiveAt <= executionTick;
    const power = structure?.power ?? (smash ? Math.round(frozenCalculation(h, 'P', 'TotalDamage')) : h.stats.attackDamage);
    const attack = projectedDamage(w, h, u, power, structure?.magic || smash ? 'magic' : 'physical', true) +
      (h.lolRules && !structure && h.spec.slug === 'varus' && h.skills.W.rank
        ? projectedDamage(w, h, u, Math.round(frozenCalculation(h, 'W', 'OnHitDamage', u)), 'magic', false) : 0) +
      (h.lolRules ? s16EstimateAutoBonus(h, u, executionTick, (raw, type, atk) => projectedDamage(w, h, u, raw, type, atk)) : 0);
    if (!h.lolRules || !attack) return attack;
    const pet = u.type === 'monster' && h.summoners.some(s => s.spell === 'smite');
    if (!pet && !h.attackMarks && !w.soul[h.side]) return attack;
    const interval = Math.max(1, Math.floor((1000 + h.attackRemainder) / Math.max(1, h.stats.attacksPerThousandTicks)));
    const release = executionTick + lolAttackWindupTicks(h, interval);
    const impact = h.stats.attackRange < RANGED_ATTACK_MIN_RANGE ? release :
      projectileContactTick(release, h.position, u.position, BASIC_MISSILE_SPEED, u.radius, true);
    let total = attack + (pet && u.type === 'monster' ? junglePetDamage(h, u, impact) : 0);
    if (h.attackMarks && u.type !== 'structure' && canReceiveOnHit(u, impact)) {
      for (const {slot: key,primitive:p} of h.attackMarks) {
        const rank = h.skills[key].rank, mark = u.marks[p.markId];
        if (!rank || p.effect.kind !== 'damage' || total >= u.hp) continue;
        const armed = mark?.sourceSeat === h.seatId && mark.expiresTick > impact;
        if (p.attackTrigger === 'marked' && !armed) continue;
        const stacks = p.attackTrigger === 'counter' ? h.stacks[p.markId] ?? 0 : armed ? mark.stacks : 0;
        if (stacks + 1 < p.maxStacks) continue;
        const d = p.effect.damage;
        const projected = d.missingHealthDamageBps || d.targetMissingHealthBpsByRank || d.targetCurrentHealthBps ||
          d.targetCurrentHealthBpsByRank || d.statProducts?.length ? {...u, hp:Math.max(0,u.hp - total)} : u;
        total += projectedDamage(w,h,u,skillPower(h,d,rank,projected),d.type,false);
      }
    }
    return total + projectedSoulStrike(w, h, u, impact, total);
  }
  if (h.lolRules && u.type === 'structure' && !(h.spec.slug === 'zeri' && slot === 'Q')) return 0;
  const rank = h.skills[slot].rank;
  if (!rank) return 0;
  const monster = h.lolRules && u.type === 'monster' ? u : null;
  const silverBolts = h.spec.slug === 'vayne' && slot === 'W';
  const entry = h.recasts[slot];
  if (h.lolRules && entry && (h.skills[slot].recastUntil ?? 0) > w.tick) {
    const f = entry.p.followup;
    if (f.kind === 'swap' || (f.kind === 'dash_to_mark' && entry.target !== u) ||
        (f.kind === 'detonate' && distance2(entry.point, u.position) > (f.radius + u.radius) ** 2) || !f.damage) return 0;
    const factor = f.kind === 'dash_to_mark' ? h.hooks?.recastHitMultiplier?.(u) ?? 1 : 1;
    const damage = projectedDamage(w, h, u, skillPower(h, f.damage, entry.rank, u) * factor, f.damage.type, false);
    const impact = f.kind === 'dash_to_mark' ? Math.max(w.tick + 1, executionTick) + f.dashTicks - 1 : executionTick;
    return damage + projectedSoulStrike(w, h, u, impact, damage) + (monster && damage > 0 ? junglePetDamage(h, monster, impact) : 0);
  }
  if (monster && !silverBolts && h.hooks?.canCast?.(w, h, slot, monster, monster.position) === false) return 0;
  let total = 0, windup = 0;
  let petHits: number[] | undefined;
  const petOwner = monster && h.summoners.some(s => s.spell === 'smite');
  const parts = activeKit(h)[slot].primitives;
  const channel = h.lolRules && parts[0]?.id === 'P11' ? parts[0] : undefined;
  const shape = channel && chargeReleaseShape(parts);
  const fraction = h.charge?.slot === slot ? chargeProgress(h.charge, w.tick) : 0;
  for (const p of parts) {
    windup += p.castDelayTicks;
    if (shape && p === channel) continue;
    if (monster && (p.id === 'P26' || (p.id === 'P02' && p.heroesOnly))) continue;
    let d = 'damage' in p ? p.damage : p.id === 'P14' ? p.openingDamage : p.id === 'P16' && p.effect.kind === 'beam' ? p.effect.damage : null;
    if (!h.lolRules) {
      if (d) total += mitigated(h, u, skillPower(h, d, rank, u), d.type, w.tick);
      continue;
    }
    let factor = 1, bonus = 0;
    if (p.id === 'P24') {
      const index = h.skills[slot].stage ?? 0, stage = p.stages[index];
      if (!stage || !insideStage(stage.geometry, h.position, u.position, u)) continue;
      d = stage.damage;
      if (stage.sweetSpot && insideStage(stage.sweetSpot.geometry, h.position, u.position, u)) factor = stage.sweetSpot.damageMultiplierBps / 10000;
      if (h.spec.slug === 'aatrox') factor *= 1 + index * 0.25;
    } else if (p.id === 'P29') {
      if (h.empower?.token.slot === slot && h.empower.until > w.tick) {
        const armed = h.empower.p.onHitDamage;
        if (armed) total += projectedDamage(w, h, u, skillPower(h, armed, h.empower.rank, u), armed.type, false);
        continue;
      }
      d = p.onHitDamage ?? null;
      if (h.spec.slug === 'nasus') bonus = h.stacks.siphoning_strike ?? 0;
      if (h.spec.slug === 'renekton' && d) {
        const hits = h.mana >= 50 ? 3 : 2;
        d = { type: d.type, base: 5 * hits, perRank: 15 * hits, attackDamageBps: 7500 * hits - 10000, abilityPowerBps: 0 };
      }
    } else if (p.id === 'P22' && p.effect.kind === 'damage' && u.type !== 'structure') {
      const mark = u.marks[p.markId], stacks = mark?.sourceSeat === h.seatId && mark.expiresTick > executionTick + windup ? mark.stacks : 0;
      if (!p.attackTrigger && (p.trigger === slot || (p.trigger === 'max_stacks' && stacks + 1 >= p.maxStacks))) d = p.effect.damage;
    }
    if (d) {
      if (
        p.id === 'P16' &&
        p.effect.kind === 'beam' &&
        h.spec.slug === 'ezreal' &&
        (u.type === 'minion' ||
          (u.type === 'monster' &&
            u.kind !== 'baron' &&
            u.kind !== 'herald' &&
            u.kind !== 'voidgrubs' &&
            !u.kind.endsWith('dragon')))
      ) {
        d = {
          type: 'magic',
          base: 150,
          perRank: 75,
          attackDamageBps: 0,
          abilityPowerBps: 11000,
          bonusAttackDamageBps: 10000,
          baseByRank: [150, 225, 300],
          bonusAttackDamageBpsByRank: [10000, 10000, 10000],
          abilityPowerBpsByRank: [11000, 11000, 11000],
        };
      }
      let raw = p === shape && channel ? chargedSkillPower(h, channel, d, rank, u, fraction) :
        p.id === 'P15' ? w.skills.executePower(h, u, p, rank) : skillPower(h, d, rank, u);
      let type = d.type;
      if (p === channel) factor *= chargeMultiplier(channel, fraction);
      if (p.id === 'P15') {
        if (h.spec.slug === 'darius' && u.type !== 'hero') continue;
        if (h.hooks?.executesThroughShield && (u.type !== 'hero' || u.hp > raw)) { raw /= 2; type = 'physical'; }
      }
      if (p.id === 'P22' && h.spec.slug === 'vayne') {
        raw = Math.max(raw, 40 + (rank - 1) * 15);
        if (u.type === 'monster') raw = Math.min(raw, 140 + (rank - 1) * 15);
      }
      const burst = h.lolRules && h.spec.slug === 'zeri' && slot === 'Q';
      if (burst && u.type !== 'structure' && critChanceBps(h) === 10000)
        factor *= lolCritMultiplierBps(h) / 10000 * (u.type === 'hero' && u.passives.has('crit_guard') ? 0.75 : 1);
      const damage = projectedDamage(w, h, u, (raw + bonus) * factor, type, burst);
      if (burst && u.type !== 'structure' && (h.skills.E.activeUntil ?? 0) > executionTick) {
        const emp = h.spec.kit.E.primitives.find(part => part.id === 'P29')?.onHitDamage;
        if (emp) total += projectedDamage(w, h, u, skillPower(h, emp, h.skills.E.rank, u), emp.type, false);
      }
      total += damage;
      if ((p.id === 'P07' || p.id === 'P19' || p.id === 'P20') && p.secondaryDamage) {
        total += projectedDamage(w,h,u,skillPower(h,p.secondaryDamage,rank,u),p.secondaryDamage.type,false);
      }
      // Bonuses delivered by a later basic attack share that attack's pet proc. Marks proc on settlement.
      if (petOwner && damage > 0 && !silverBolts && p.id !== 'P14' && p.id !== 'P29' && !(p.id === 'P07' && p.hitMode === 'next_attack')) {
        let impact = executionTick + windup;
        if (p.id === 'P30') impact += p.durationTicks;
        else if (p.id === 'P04') impact += p.detonationTicks;
        else if (p.id === 'P01' || p.id === 'P02' || p.id === 'P03' || (p.id === 'P16' && p.effect.kind === 'beam' && p.projectileSpeed > 0 && p.projectileSpeed <= 200 && h.spec.slug !== 'vel_koz')) {
          impact = projectileContactTick(Math.max(w.tick + 1, impact), h.position, u.position, p.projectileSpeed,
            u.radius + p.width / 2, p.id === 'P01' && !!h.hooks?.homingP01);
        }
        if (Number.isFinite(impact)) (petHits ??= []).push(impact);
      }
    }
  }
  if (monster && petHits) {
    let ready = h.junglePetReady;
    for (const tick of petHits.sort((a,b) => a-b)) if (tick >= ready) {
      total += junglePetDamage(h, monster, tick);
      ready = tick + TICK_RATE_HZ;
    }
  }
  return total + projectedSoulStrike(w, h, u, executionTick + windup, total);
}

