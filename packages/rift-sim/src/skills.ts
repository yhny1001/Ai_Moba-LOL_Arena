import { pixAttack } from './hooks/lulu.js';
import { advanced, airTarget, closeRecast, followup, openRecast, releaseAttack, stackMark } from './advanced.js';
import { frozenCalculation, frozenValue } from './frozen-numbers.js';
import { airborne, displaceFromSpell, forceMove } from './displacement.js';
import type { Part } from './hooks/types.js';

import { LOL_S16_CONSTANTS, RANGED_ATTACK_MIN_RANGE } from '@arena/protocol';
import type { ItemId, SkillPrimitiveSpecV2, SkillSlot, SkillshotEntity, TickAction, Vec2 } from '@arena/protocol';
import { castMayInterrupt, channelBarrage, chargeRequiresFullWindup, channelControlled, watchChannel } from './hooks/channel.js';
import { queueDevour } from './hooks/tahm-kench.js';
import { GALIO_ARRIVAL_TICKS } from './hooks/galio.js';
import { commandTibbers, refundDisintegrate } from './hooks/annie.js';
import { BASIC_MISSILE_SPEED, activeKit, blackShield, chargedSkillPower, chargeMultiplier, chargeProgress, chargeReleaseShape, cloudAdjustedSlow, face, hasMagazineMana, headingFromDelta, lolAttackWindupTicks, nextImpact, refresh, skillPower } from './entities.js';
import type { CastToken as Token, DamageSpec, Hero, Unit } from './entities.js';
import { activate, basicAttack, controlDuration, hastedCooldownTicks, heal, lethalSpell, mitigated, passive, revealOpening, s16CombatOps, shield, slow, unitSpellCallForHelp } from './combat.js';
import { beginConquerorImpact, finishConquerorImpact, glacialSlowBps, onImmobilize, onRuneAid, onRuneAttackReset, runeSlowResistBps } from './keystones.js';
import { onRuneImpair, onRuneMobility } from './rune-effects.js';
import { hardControl } from './s16-mechanics.js';
import { s16OnControlApplied, s16OnSpellCast, s16SpellManaCostMultiplier } from './s16-items.js';
import { capsuleEntry, distance2, mapEdgeDistance, point, segmentDistance2, toward } from './navigation.js';
import type { RiftWorld } from './world.js';

type Primitive = SkillPrimitiveSpecV2;

// Consumables and these instant item actives are usable during Recall.
const recallItems = new Set<ItemId>(['health_potion', 'refillable_potion', 'control_ward', 'ghostblade', 'shurelyas_battlesong']);

const directDamageCache = new WeakMap<Primitive, boolean>();
function dealsDirectDamage(p: Primitive) {
  const cached = directDamageCache.get(p);
  if (cached !== undefined) return cached;
  const d = 'damage' in p ? p.damage : p.id === 'P16' && p.effect.kind === 'beam' ? p.effect.damage : undefined;
  let result = false;
  if (d) {
    if (d.statProducts?.length || d.extraRatiosBpsByRank || d.buffRatiosBpsByRank) result = true;
    else {
      for (const key in d) {
        if (key === 'formulaDivisor' || key === 'monsterCapByRank' || key === 'critScaleBps' || key === 'bonusAttackSpeedScaleBpsByRank') continue;
        const value = d[key as keyof DamageSpec];
        if (typeof value === 'number' ? value > 0 : Array.isArray(value) && value.some(n => n > 0)) { result = true; break; }
      }
    }
  }
  directDamageCache.set(p, result);
  return result;
}
type Line = Extract<Primitive, { id: 'P01' | 'P02' | 'P03' | 'P11' | 'P16' }>;
export interface Field {
  id: string; owner: Hero; primitiveId: Primitive['id']; position: Vec2; velocity: Vec2; geometry: SkillshotEntity['geometry'];
  stopDash?: (h: Hero,start: Vec2,next: Vec2) => boolean;
  zone?: { spec: Extract<Primitive, { id: 'P19' }>; rank: number; token: Token; factor?: (u: Unit) => number; pulse?: (u: Unit) => void };
  slot?: SkillSlot | null; token?: Token; expires: number; impact: number; index: number; warned?: Set<number>;
}
export interface Missile extends Field {
  retired?: boolean;
  interceptUnits?: 'champion_minion_structure' | 'champion_structure_epic' | 'all'; impactPower?: (target: Unit) => number;
  onContact?: (target: Unit, position: Vec2) => 'stop' | 'pierce';
  onTravel?: (from: Vec2, to: Vec2) => void; onRangeEnd?: (position: Vec2) => void;
  onTerrain?: (position: Vec2) => void; returnToCaster?: boolean; hitsVisibleWards?: boolean;
  p: Line | null; target: Unit | null; homing?: Unit; interceptHeroes?: boolean; distance: number; range: number; speed: number; dx: number; dy: number;
  seen: Set<number>; threatened: Set<number>; rank: number; token: Token; power: number;
}
interface Barrier extends Field { a: Vec2; b: Vec2; width: number; cells?: number[]; anchor?: Vec2 }
export function clampGeometry(g: Field['geometry']): Field['geometry'] {
  switch (g.shape) {
    case 'line':
    case 'cone':
      return { ...g, origin: point(g.origin.x, g.origin.y) };
    case 'circle':
    case 'ring':
      return { ...g, center: point(g.center.x, g.center.y) };
    case 'wall':
      return { ...g, from: point(g.from.x, g.from.y), to: point(g.to.x, g.to.y) };
  }
}
export class SkillSystem {
  readonly missiles: Missile[] = [];
  readonly fields: Field[] = [];
  readonly zones: Field[] = [];
  readonly barriers: Barrier[] = [];
  readonly fieldGroups = [this.fields, this.missiles, this.barriers] as const;
  private fieldCursor = 0;
  private advancingMissiles = false;
  private readonly tethers: { h: Hero; target: Hero; p: Extract<Primitive, { id: 'P12' }>; at: number; token: Token }[] = [];
  private readonly windingStages = new WeakSet<Hero['skills']['Q']>();
  constructor(private readonly w: RiftWorld) {}
  field(h: Hero, p: Primitive['id'], pos: Vec2, geometry: Field['geometry'], until: number): Field {
    const f = { id: this.w.id('s'), owner: h, primitiveId: p, position: point(pos.x, pos.y), velocity: { x: 0, y: 0 },
      geometry: clampGeometry(geometry), expires: until, impact: until, index: this.w.serial++ };
    return f;
  }
  endSteroid(h: Hero) {
    h.steroid = null;
    refresh(h, this.w.tick);
    const aura = this.fields.findIndex(f => f.primitiveId === 'P18' && f.owner === h);
    if (aura >= 0) this.removeField(this.fields[aura]!, aura);
  }
  private insideZone(f: Field, u: Unit, observeOnly = false) {
    if (!f.zone || f.owner.side === u.side || this.w.tick >= f.expires) return false;
    const follows = f.owner.lolRules && f.zone.spec.followCaster;
    return (!follows || f.owner.hp > 0) && distance2(u.position, follows ? f.owner.position : f.position) <= f.zone.spec.radius ** 2 &&
      !this.resisted(u, f.zone.token, observeOnly);
  }
  grounded(h: Hero, observeOnly = false, ignorePassenger = false): boolean {
    if (!ignorePassenger && h.carrying && h.spec.slug === 'tahm_kench') return true;
    if (blackShield(h,this.w.tick)) return false;
    return (h.marks.grounded?.expiresTick ?? 0) > this.w.tick || this.zones.length > 0 && this.zones.some(f => f.zone?.spec.grounding && this.insideZone(f, h, observeOnly));
  }
  groundingTicks(h: Hero): number {
    if (h.carrying && h.spec.slug === 'tahm_kench') return Math.max(1, (h.skills.R.recastUntil ?? 0) - this.w.tick);
    if (blackShield(h,this.w.tick)) return 0;
    let remaining = Math.max(0,(h.marks.grounded?.expiresTick ?? 0) - this.w.tick);
    for (const f of this.zones) {
      if (f.zone?.spec.grounding && this.insideZone(f, h, true)) remaining = Math.max(remaining, f.expires - this.w.tick);
    }
    return remaining;
  }
  slowBps(u: Unit): number {
    if (u.type === 'hero' && (u.stacks.frost_armor || blackShield(u,this.w.tick))) return 0;
    let slow = u.slow > this.w.tick ? u.slowBps : 0;
    const resist = this.w.lolRules && u.type === 'hero' && u.passives.has('slow_resist') ? 0.75 : 1;
    for (const f of this.zones) if (f.zone && !f.stopDash && this.insideZone(f, u)) slow = Math.max(slow, Math.round(f.zone.spec.slowBps * resist));
    if (this.w.lolRules && u.type === 'hero') {
      if (this.w.glacialZones.length) slow = Math.max(slow, Math.round(glacialSlowBps(this.w, u) * resist));
      const runeResist = runeSlowResistBps(u, this.w.tick);
      if (runeResist) slow = Math.round(slow * (10000 - runeResist) / 10000);
      if (u.dragonBuffs.cloud) slow = cloudAdjustedSlow(u, slow);
    }
    return slow;
  }
  landed(h: Hero, u: Unit, token: Token) {
    const credit = token.credit ?? token;
    if (u.type === 'hero' && token.slot && !credit.hit) { h.bill.skillHitRateBySlot[token.slot].hits++; credit.hit = true; }
    if (token.opening) { const d = token.opening; token.opening = null; if (!(h.lolRules && u.type === 'structure')) this.w.damage(h, u, skillPower(h, d, 1, h.lolRules ? u : undefined), d.type, 'effect'); }
  }
  addZone(f: Field) {
    // Refresh one moving aura per caster and slot without resetting its pulse clock.
    if (f.owner.lolRules && f.slot && f.zone?.spec.followCaster) {
      const active = this.zones.find(z => z.owner === f.owner && z.slot === f.slot && z.zone?.spec.followCaster);
      if (active) {
        f.impact = Math.max(f.impact, active.impact);
        this.removeField(active);
      }
    }
    this.fields.push(f); this.zones.push(f);
  }
  removeMissile(m: Missile) {
    if (this.advancingMissiles) {
      m.retired = true;
      return;
    }
    const index = this.missiles.indexOf(m);
    if (index >= 0) this.missiles.splice(index, 1);
  }
  private removeField(f: Field, index = this.fields.indexOf(f)) {
    if (index < 0) return;
    if (index < this.fieldCursor) this.fieldCursor--;
    f.expires = this.w.tick;
    this.fields.splice(index, 1);
    if (f.zone) this.zones.splice(this.zones.indexOf(f), 1);
  }
  endFields(h: Hero, slot: SkillSlot) {
    for (let i = this.fields.length - 1; i >= 0; i--) if (this.fields[i]!.owner === h && this.fields[i]!.slot === slot) this.removeField(this.fields[i]!, i);
  }
  endFollowingZones(h: Hero, slot?: SkillSlot) {
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const f = this.zones[i]!;
      if (f.owner === h && f.zone!.spec.followCaster && (!slot || f.slot === slot)) this.removeField(f);
    }
  }
  executePower(h: Hero, u: Unit, p: Part<'P15'>, rank: number) {
    return h.hooks?.executePower?.(h, u, p.damage, rank) ??
      skillPower(h, p.damage, rank, u) + Math.floor((u.maxHp - u.hp) * p.missingHealthDamageBps / 10000);
  }
  canExecute(h: Hero, slot: SkillSlot, u: Unit) {
    const rank = h.skills[slot]?.rank, p = activeKit(h)[slot]?.primitives.find(p => p.id === 'P15');
    if (!p || !rank || (h.lolRules && u.type === 'structure') || u.hp * 10000 > u.maxHp * p.healthThresholdBps || (u.type === 'hero' && u.stasis > this.w.tick)) return false;
    const power = this.executePower(h, u, p, rank);
    if (h.lolRules) {
      if (h.hooks?.executesThroughShield && u.type !== 'hero') return lethalSpell(this.w, h, u, power / 2, 'physical', false);
      if (h.spec.slug === 'darius' && u.type !== 'hero') return false;
      return lethalSpell(this.w, h, u, power, p.damage.type, !!h.hooks?.executesThroughShield);
    }
    if (h.hooks?.executesThroughShield && u.type === 'hero') return u.hp <= power;
    return mitigated(h, u, power, p.damage.type, this.w.tick) >= u.hp + (u.type === 'hero' ? u.shield : 0);
  }
  armedStrike(h: Hero, u: Unit) {
    const d = h.nextHit; if (!d) return;
    const token = h.nextHitToken; h.nextHit = null; h.nextHitToken = null;
    if (h.lolRules && u.type === 'structure') return;
    if (h.lolRules && token?.nextAttackControl && this.resisted(u, token)) return;
    const dealt = this.w.damage(h, u, skillPower(h, d, h.nextHitRank, h.lolRules ? u : undefined), d.type, 'effect');
    if (h.lolRules && token?.nextAttackControl) hardControl(this.w, h, u, token.nextAttackControl.kind, token.nextAttackControl.durationTicks);
    if (dealt && token) this.landed(h, u, token);
  }
  resisted(u: Unit, token: Token, observeOnly = false): boolean {
    if (u.type !== 'hero') return false;
    if (u.stasis > this.w.tick || token.blocked?.has(u.index) || this.w.untargetableFrom(u, token.caster)) return true;
    if (u.hooks?.spellBlock?.(this.w, u, observeOnly)) {
      if (!observeOnly) (token.blocked ??= new Set()).add(u.index);
      return true;
    }
    if (!u.passives.has('spell_shield') || u.spellShieldReady > this.w.tick) return false;
    if (observeOnly) return true;
    u.spellShieldReady = this.w.tick + 800;
    (token.blocked ??= new Set()).add(u.index);
    return true;
  }
  hitForDrain(h: Hero, u: Unit, d: DamageSpec, rank: number, token: Token, factor = 1): number {
    // A lethal hit can refill a hero's HP synchronously (e.g. Glory in Death).
    const before = u.type === 'hero' ? u.healthDamageTaken : u.hp;
    this.hit(h, u, d, rank, token, factor);
    return u.type === 'hero' ? u.healthDamageTaken - before : before - u.hp;
  }
  hit(h: Hero, u: Unit, d: DamageSpec, rank: number, token: Token, factor = 1, secondary?: DamageSpec, trueFraction = 0) {
    if ((h.lolRules && (u.type === 'structure' || u.type === 'ward')) ||
        (!token.caster && this.w.untargetableFrom(u, h)) || this.resisted(u, token)) return false;
    const victim = token.unitTarget === u && u.type === 'hero' && u.side !== h.side ? u : undefined;
    const damageBefore = victim?.healthDamageTaken ?? 0;
    const charge = token.chargeDamage;
    const power = charge ? chargedSkillPower(h, charge.channel, d, rank, u, charge.fraction) : skillPower(h, d, rank, u);
    const conquerorImpact = h.lolRules && beginConquerorImpact(h);
    let dealt = this.w.damage(h, u, power * factor * (1 - trueFraction), d.type, 'spell', false, token);
    if (trueFraction && u.hp) dealt += this.w.damage(h, u, power * factor * trueFraction, 'true', 'spell', false, token);
    if (secondary && u.hp) dealt += this.w.damage(h, u, skillPower(h, secondary, rank, u) * factor, secondary.type, 'spell', false, token);
    if (dealt > 0 || (h.spec.resourceType && u.hp)) {
      this.landed(h, u, token);
      if (token.slot) {
        if (u.hp && token.recast?.trigger === 'hit') openRecast(this.w, h, token.recast, token, u, u.position, rank);
        if (h.spec.resourceType === 'energy' && h.spec.slug !== 'ambessa' && !token.restored) {
          h.mana = Math.min(h.maxMana, h.mana + 10); token.restored = true;
        }
        if (h.attackMarks) for (const {slot,primitive} of h.attackMarks) {
          if (h.skills[slot].rank && primitive.spellStacks?.includes(token.slot)) stackMark(this.w,h,u,primitive,h.skills[slot].rank,slot);
        }
        h.hooks?.hit?.(this.w, h, u, token, dealt); token.onImpact?.(u);
        passive(this.w, h, 'on_hit', u);
        if (victim && victim.healthDamageTaken > damageBefore) unitSpellCallForHelp(this.w, h, victim);
      }
    }
    if (conquerorImpact) finishConquerorImpact(h, this.w.tick);
    return true;
  }
  cast(h: Hero, action: NonNullable<TickAction['cast']>): boolean {
    const w = this.w, t = w.tick, slot = action.slot;
    const skillSlot = slot === 'Q' || slot === 'W' || slot === 'E' || slot === 'R';
    const spiritCast = !h.hp && skillSlot && (h.deathCastUntil ?? 0) > t;
    const stasisWindow = skillSlot && h.stasisWindow && h.stasisWindow.until > t && h.stasisWindow.slots.includes(slot) ? h.stasisWindow : undefined;
    if ((!h.hp && !spiritCast) || (h.stasis > t && !stasisWindow) || (h.stacks.eggnivia_until ?? 0) > t) return false;
    let witnesses = 0;
    const summoner = slot === 'SUMMONER_1' || slot === 'SUMMONER_2' ? h.summoners[slot === 'SUMMONER_1' ? 0 : 1].spell : null;
    const controlled = h.lolRules && (h.taunted > t || h.suppressed > t || h.polymorphed > t);
    const cleanse = skillSlot && h.hooks?.breaksControl?.(h, slot);
    if (controlled && !cleanse && slot !== 'ITEM_ACTIVE' && !(summoner === 'cleanse' && h.suppressed <= t) &&
        !(slot === 'AA' && h.taunted > t && h.polymorphed <= t && h.suppressed <= t &&
          (h.tauntMode === 'berserk' || (!h.tauntMode && action.targetUnitId === h.tauntSource?.id)))) return false;
    const quicksilver = h.lolRules && slot === 'ITEM_ACTIVE' && (controlled || h.stunned > t);
    const rage = h.lolRules && slot === 'R' && h.spec.slug === 'tryndamere';
    const freeSummoner = h.lolRules && summoner && summoner !== 'flash' && summoner !== 'teleport';
    if (!cleanse && !rage && !freeSummoner && !quicksilver && (h.teleportAt || h.airborneUntil > t || h.forcedMove)) return false;
    if (!cleanse && !rage && !freeSummoner && !quicksilver && h.stunned > t && summoner !== 'cleanse') return false;
    let target = action.targetUnitId ? w.units.get(action.targetUnitId) ?? null : null;
    if (slot === 'R' && h.carrying && target === h.carrying) target = null;
    if (target?.type === 'ward' && target.owner.spec.slug === 'jarvan_iv' && target.castSlot === 'E') return false;
    if (target?.marks.force_of_will || (target?.type === 'hero' && target.carriedBy)) return false;
    if (h.lolRules && skillSlot && !action.targetUnitId && activeKit(h)[slot].targeting === 'unit') {
      if (activeKit(h)[slot].primitives.some(p => p.id === 'P17')) target = h;
      else if (h.spec.slug === 'lillia' && slot === 'R')
        target = w.teams[h.side === 'blue' ? 'red' : 'blue'].find(e => e.hp > 0 && e.marks.dream_dust?.sourceSeat === h.seatId && e.marks.dream_dust.expiresTick > t) ?? null;
    }
    const search = slot === 'R' && activeKit(h).R.primitives.find(p => p.id === 'P26');
    if (search) {
      if (h.lolRules && action.targetUnitId && !target) return false;
      target = airTarget(w, h, target, search.range) ?? null;
      if (!target) return false;
    }
    if (target?.type === 'summon' && target.companionKind && target.kind !== 'turret' && target.kind !== 'pet' && !target.receiveHit && target.variant !== 'spirit' && target.side !== h.side) return false;
    if (!search && target && target.side !== h.side && (!target.hp || !w.fog.visibleTo(h, target))) return false;
    if (target?.type === 'hero' && w.untargetableFrom(target, h) &&
        (slot === 'AA' || (skillSlot ? activeKit(h)[slot].targeting === 'unit' : !!summoner && summoner !== 'flash'))) return false;
    const aim = { ...(action.targetPos ?? target?.position ?? h.position) };
    const dx = aim.x - h.position.x, dy = aim.y - h.position.y;
    const interruptCast = h.lolRules ? castMayInterrupt(h, t) : undefined;
    if (slot === 'R' && h.spec.slug === 'annie' && h.skills.R.stage && (h.skills.R.recastUntil ?? 0) > t) {
      if (!commandTibbers(w, h, target, aim)) return false;
      h.priorCast = h.lastCast?.tick === t ? h.lastCast : null;
      h.lastCast = { tick: t, slot };
      return true;
    }
    if (slot === 'AA' && h.lolRules && target?.type === 'monster' && (target.homeSide || target.kind === 'scuttle') && h.hooks?.channelGrove) {
      if (!h.hooks.channelGrove(w,h,target)) return false;
    } else if (slot === 'AA') {
      if (h.charge?.p.maxHoldTicks || h.hooks?.attackLocked?.(w,h)) return false;
      const forcedTarget = h.hooks?.forcedTarget?.(w, h);
      if (forcedTarget !== undefined && target !== forcedTarget) return false;
      if (h.lolRules && ((h.castLockUntil > t && !interruptCast) || h.reloadUntil > t || (h.spec.slug === 'garen' && (h.skills.E.activeUntil ?? 0) > t))) return false;
      const range = ((target ? h.hooks?.attackReach?.(w, h, target) : undefined) ?? h.stats.attackRange) + (h.passives.has('energized_range') && t - h.lastAttack >= 100 ? 150 : 0);
      if (!target?.hp || (target.side === h.side && !(h.taunted > t && h.tauntMode === 'berserk' && target !== h) && !h.hooks?.friendlyAttack?.(w, h, target)) || h.nextAttack > t || h.attackAt || (h.spec.resourceType === 'ammo' && !h.mana)) return false;
      if (distance2(h.position, target.position) > (range + target.radius) ** 2) {
        const root = target.approachOnAttack, distance = Math.sqrt(distance2(h.position, target.position));
        if (!root || root.side !== h.side || root.until <= t || distance > root.range || h.rooted > t || this.grounded(h)) return false;
        w.place(h, w.nav.landing(h.position, toward(h.position, target.position, distance - range - target.radius), true));
        if (h.lolRules) onRuneMobility(h, t);
        if (distance2(h.position, target.position) > (range + target.radius + 1) ** 2) return false;
      }
      interruptCast?.('cast');
      const smashBonus = h.lolRules && h.spec.slug === 'galio' && target.type !== 'structure' && h.passiveAt <= t
        ? Math.round((h.spec.attackSpeedRatioPerThousandTicks ?? h.spec.baseStats.attacksPerThousandTicks) * .4) : 0;
      const as = Math.max(1, h.stats.attacksPerThousandTicks + smashBonus), numerator = 1000 + h.attackRemainder;
      const interval = h.lolRules ? Math.max(1, Math.floor(numerator / as)) : Math.max(4, Math.round(1000 / as));
      if (h.lolRules) h.attackRemainder = numerator % as;
      const windupTicks = h.lolRules ? lolAttackWindupTicks(h, interval) :
        h.modern ? Math.max(2, Math.min(4, Math.round(interval / 9))) : 3;
      h.attackTarget = target; h.attackAt = t + windupTicks; h.lastAttack = t; h.target = target;
      if (target.type === 'hero' && !h.lolRules) { h.attackedHero = target; h.aggression = t + 40; }
      h.nextAttack = t + interval;
      h.attackOpening = revealOpening(w, h);
      if (!h.hooks && !(h.lolRules && (h.blinded > t || target.type === 'ward'))) passive(w, h, 'on_attack', target);
    } else if (h.charge && h.charge.slot === slot) {
      if (chargeRequiresFullWindup(h, h.charge.slot)) return false;
      if (h.silenced > t || t < h.charge.start + h.charge.p.minChargeTicks) return false;
      if (slot === 'R' && w.lolRules) witnesses = w.fog.castWitnesses(h);
      this.release(h, aim);
    } else if (skillSlot && h.recasts[slot] && (h.skills[slot].recastUntil ?? 0) > t) {
      const entry = h.recasts[slot]!;
      if (h.silenced > t || t < entry.readyAt || h.hooks?.canCast?.(w, h, slot, target, aim) === false) return false;
      if (slot === 'R' && w.lolRules) witnesses = w.fog.castWitnesses(h);
      if (!followup(w, h, slot, entry, aim)) return false;
      if (h.lolRules) { h.bill.skillHitRateBySlot[slot].attempts++; this.onCast(h, entry.target); }
    } else if (skillSlot) {
      if (h.silenced > t && !rage && !cleanse) return false;
      const state = h.skills[slot], skill = activeKit(h)[slot], rank = state.rank;
      const stage = (state.recastUntil ?? 0) > t && (state.stage ?? 0) > 0;
      if (slot === 'R' && h.spec.slug === 'tahm_kench' && (h.skills.Q.activeUntil ?? -1) >= t &&
          !h.carrying && !h.stacks.tongueCaught) return queueDevour(w, h, target);
      if (
        h.lolRules &&
        h.castLockUntil > t && !interruptCast &&
        !cleanse &&
        !rage &&
        !stage &&
        h.lastCast?.tick !== t &&
        !(h.spec.slug === 'aatrox' && slot === 'E')
      ) {
        return false;
      }
      const releasePassenger = stage && slot === 'R' && !!h.carrying;
      const magazine = hasMagazineMana(h);
      const freeR = h.lolRules && slot === 'R' && (h.marks.guillotine_reset?.expiresTick ?? 0) > t;
      const baseCost = stage ? h.hooks?.recastCost?.(slot, h) ?? 0 :
        spiritCast || freeR || h.spec.resourceType === 'none' || (h.spec.resourceType === 'ammo' && !magazine) ? 0 : skill.manaCostByRank[rank - 1]!;
      const cost = baseCost > 0 && h.lolRules ? Math.round(baseCost * s16SpellManaCostMultiplier(h, t)) : baseCost;
      const available = magazine ? h.stats.mana - w.spellManaSpent[h.index]! : h.mana;
      if (!rank || h.lolRules && skill.passiveOnly || (!stage && state.cooldownTicks) || state.charges === 0 || available < cost ||
          (stage && t < (state.recastReadyAt ?? 0)) || this.windingStages.has(state) || h.hooks?.canCast?.(w,h,slot,target,aim) === false) return false;
      if (skill.primitives.some(p => p.id === 'P22' && (p.attackTrigger === 'always' || p.attackTrigger === 'counter'))) return false;
      const first = skill.primitives[0]!;
      if (!releasePassenger && skill.targeting === 'unit') {
        const towerCharge = h.spec.slug === 'tristana' && slot === 'E' && target?.type === 'structure' && target.kind === 'turret';
        if (!target?.hp || (h.lolRules && target.type === 'structure' && !towerCharge)) return false;
        const ranges = skill.castRangeByRank;
        let range = ranges && (!first.range || first.range === ranges[0]) ? ranges[rank - 1] ?? first.range : first.range;
        if (slot === 'R' && h.spec.slug === 'tahm_kench' && h.stacks.tongueCaught === target.index + 1)
          range = h.spec.kit.Q.primitives[0]!.range;
        if (h.lolRules && h.spec.slug === 'cho_gath' && slot === 'R')
          range += Math.round(Math.min(frozenValue(h, 'R', 'MaxBonusCastRange'), frozenValue(h, 'R', 'CastRangePerStack') * (h.stacks.feast ?? 0)));
        if (range && distance2(h.position, target.position) > (range + target.radius) ** 2) return false;
        if (skill.targetTeam === 'ally' && target.side !== h.side || skill.targetTeam === 'enemy' && target.side === h.side) return false;
      }
      if (target?.side !== h.side && (first.id === 'P16' && first.effect.kind === 'ally_arrival' ||
        h.lolRules && skill.primitives.some(p => p.id === 'P16' && p.effect.kind === 'ally_arrival'))) return false;
      const targetedAid = h.lolRules && skill.targeting === 'unit' && skill.primitives.some(p => p.id === 'P17');
      const dualUse = targetedAid && skill.primitives.some(dealsDirectDamage);
      if (!skill.targetTeam && targetedAid && !dualUse && target?.side !== h.side) return false;
      const mobility = skill.primitives.some(p => p.id === 'P07' || p.id === 'P08' || p.id === 'P20' || p.id === 'P26' ||
        (h.lolRules && (p.id === 'P16' && p.effect.kind === 'ally_arrival' || p.id === 'P27' && p.command.kind === 'swap'))) ||
        (h.lolRules && (h.spec.slug === 'zed' && slot === 'R' || h.spec.slug === 'yone' && slot === 'Q' && state.stage === 2));
      const recoilOnly = h.lolRules && h.spec.slug === 'graves' && slot === 'R';
      const allyDive = slot === 'W' && h.spec.slug === 'tahm_kench' && h.carrying?.side === h.side;
      if (mobility && !recoilOnly && (h.lolRules && h.rooted > t || this.grounded(h, false, allyDive))) return false;
      if (slot === 'R' && w.lolRules) witnesses = w.fog.castWitnesses(h);
      const manualRelease = stage && slot === 'R' && h.spec.slug === 'nunu';
      if (!manualRelease) interruptCast?.('cast');
      if (magazine) w.spellManaSpent[h.index] = w.spellManaSpent[h.index]! + cost;
      else h.mana -= cost;
      if (freeR) delete h.marks.guillotine_reset;
      const pending = h.lolRules && stage && first.castDelayTicks > 0 ? state.recastUntil : undefined;
      if (pending) {
        this.windingStages.add(state);
        // The repeated cast cannot be issued again until its windup resolves.
        state.recastReadyAt = t + first.castDelayTicks;
      } else if (stage) delete state.recastUntil;
      if (state.charges !== undefined) {
        state.charges--;
        const baseRecharge = skill.rechargeTicksByRank?.[rank - 1] ?? skill.cooldownTicksByRank[rank - 1]!;
        if (!state.rechargeTicks) state.rechargeTicks = h.lolRules ? hastedCooldownTicks(w, h, slot, baseRecharge, t) : baseRecharge;
      }
      if (skill.resetsAutoAttack) {
        h.nextAttack = h.attackRemainder = 0;
        if (h.lolRules && !skill.primitives.some(p => p.id === 'P29')) onRuneAttackReset(h, t);
      }
      const recastSpec = h.modern ? skill.primitives.find((p): p is Part<'P23'> => p.id === 'P23') : undefined;
      const deferCooldown = h.lolRules && !stage && state.charges === undefined && recastSpec?.cooldownMode === 'on_finish';
      // A recast inside a running dash, volley or channel does not start a second cooldown.
      const continuing = stage && (h.spec.slug === 'nunu' || (first.id === 'P07' && skill.recastWindowTicks));
      if (!releasePassenger && !continuing) state.cooldownTicks = deferCooldown ? 0 : h.lolRules && h.spec.slug === 'zeri' && slot === 'Q' ? Math.max(7, Math.round(1000 / h.stats.attacksPerThousandTicks)) :
        hastedCooldownTicks(w, h, slot, skill.cooldownTicksByRank[rank - 1]!, t);
      const token: Token = { slot, castTick: t, hit: false, opening: revealOpening(w, h), caster: h, manaCost: cost };
      if (stasisWindow) token.stasisWindow = stasisWindow;
      if (h.lolRules && skill.targeting === 'unit' && target) token.unitTarget = target;
      if (pending) token.pendingStage = pending;
      if (h.modern) {
        token.origin = { ...h.position }; token.stage = state.stage ?? 0; token.rank = rank;
        token.recast = recastSpec;
        if (h.lolRules && skill.primitives.some(p => p.id === 'P01' || p.id === 'P02')) token.tether = skill.primitives.find(p => p.id === 'P12');
      }
      h.hooks?.cast?.(w, h, slot, target, token, aim); h.bill.skillHitRateBySlot[slot].attempts++;
      const releaseShape = h.lolRules && first.id === 'P11' ? chargeReleaseShape(skill.primitives) : undefined;
      let primitives = skill.primitives;
      const volley = channelBarrage(h, slot, rank);
      if (h.lolRules && h.spec.slug === 'yone' && (slot === 'Q' || slot === 'W')) {
        const ratio = h.spec.attackSpeedRatioPerThousandTicks ?? h.spec.baseStats.attacksPerThousandTicks;
        const bonus = Math.max(0, (h.stats.attacksPerThousandTicks - h.spec.baseStats.attacksPerThousandTicks) / Math.max(1, ratio));
        const factor = (key: string) => 1 - Math.min(frozenValue(h, slot, slot + key + 'Max'), bonus * frozenValue(h, slot, slot + key + 'Percent'));
        state.cooldownTicks = Math.round(skill.cooldownTicksByRank[rank - 1]! * factor('AttackSpeedCD'));
        primitives = [{ ...first, castDelayTicks: Math.round(first.castDelayTicks * factor('AttackSpeedCastReduction')) }, ...primitives.slice(1)];
      } else if (volley) {
        primitives = Array.from({ length: volley.waves }, (_, i) => i ? { ...first, castDelayTicks: volley.intervalTicks } : first);
      } else if (h.lolRules && slot === 'R' && (h.spec.slug === 'galio' || h.spec.slug === 'ezreal')) {
        primitives = [{ ...first, castDelayTicks: h.spec.slug === 'galio' ? GALIO_ARRIVAL_TICKS : 20 }, ...primitives.slice(1)];
      }
      if (h.lolRules && slot === 'W' && h.spec.slug === 'galio' && first.id === 'P06') {
        const charge: Part<'P11'> = { ...first, id: 'P11', kind: 'CHANNEL_SNIPE', minRange: 200, minChargeTicks: 1,
          maxChargeTicks: 25, maxHoldTicks: Math.round(20 * frozenValue(h, 'W', 'MaxChargeDuration')), selfSlowBps: 100 * frozenValue(h, 'W', 'SelfSlowPercent'),
          maxDamageMultiplierBps: Math.round(10000 * frozenValue(h, 'W', 'MaximumWBaseDamage') / frozenValue(h, 'W', 'MinimumWBaseDamage')) };
        primitives = [charge];
      }
      if (h.lolRules && (slot === 'R' || (slot === 'Q' && h.spec.slug === 'aurelion_sol' && rank < 5))) {
        const slug = h.spec.slug;
        const barrage = slug === 'aurelion_sol' || slug === 'miss_fortune' || slug === 'vel_koz' || slug === 'jhin' || slug === 'xerath';
        if (barrage) {
          const duration = primitives.reduce((sum, primitive) => sum + primitive.castDelayTicks, 0);
          watchChannel(w, h, token, t + duration, barrage);
        }
      }
      let windup = 0, previous: Primitive | undefined;
      for (const p of primitives) {
        windup += p.castDelayTicks;
        if (p === token.tether || p === releaseShape || (dualUse && (p.id === 'P17') !== (target?.side === h.side))) continue;
        const barrage = h.lolRules && p.castDelayTicks > 0 && p.id === previous?.id && ('damage' in p || p.id === 'P16');
        const impact = (barrage || (h.lolRules && slot === 'R' && h.spec.slug === 'xerath')) ? nextImpact(token) : token;
        if (volley && volley.damagePerWave !== 1) impact.barrageFactor = volley.damagePerWave;
        this.schedule(h, p, aim, target, rank, slot, impact, windup);
        previous = p;
      }
      if (h.modern && !skill.castWhileMoving && !(h.lolRules && h.spec.slug === 'qiyana' && slot === 'Q')) h.castLockUntil = Math.max(h.castLockUntil, t + windup);
      // Trueshot Barrage has a locked cast time, not an interruptible channel.
      if (h.lolRules && slot === 'R' && h.spec.slug === 'ezreal') state.activeUntil = t + windup;
      if (!(h.spec.slug === 'syndra' && slot === 'W' && !stage)) {
        if (h.lolRules) s16OnSpellCast(w, h, slot, cost, s16CombatOps);
        this.onCast(h, target);
      }
    } else {
      if (summoner && w.lolRules) witnesses = w.fog.castWitnesses(h);
      if (!activate(w, h, action, target, aim)) return false;
      if (summoner === 'flash') interruptCast?.('cast');
      if (slot !== 'WARD') for (const observer of w.activeCastObservers) {
        if (observer.side !== h.side) observer.hooks!.otherActive!(w, observer, h, slot, aim);
      }
      const d = revealOpening(w, h); if (d && target && target.side !== h.side && !(h.lolRules && target.type === 'structure')) w.damage(h, target, skillPower(h, d, 1, h.lolRules ? target : undefined), d.type, 'effect');
    }
    if (h.lolRules && slot === 'R' && w.soul[h.side] === 'cloud' && t >= h.cloudSoulReady) {
      const cloud = LOL_S16_CONSTANTS.dragons.cloud;
      h.cloudSoulUntil = t + cloud.burstTicks;
      h.cloudSoulReady = t + cloud.burstCooldownTicks;
    }
    if (h.lolRules && skillSlot) h.hasCastSkill = true;
    if (h.recallAt && !(freeSummoner || h.lolRules && slot === 'ITEM_ACTIVE' && h.lastActivatedItem && recallItems.has(h.lastActivatedItem))) h.recallAt = 0;
    h.priorCast = h.lastCast?.tick === t ? h.lastCast : null; h.lastCast = { tick: t, slot, ...(summoner && { spell: summoner }) };
    if (w.lolRules && (summoner || slot === 'R')) w.fog.recordWitnesses(h, witnesses);
    h.pose = h.teleportAt ? 'channel' : slot === 'AA' ? 'attack' : 'cast';
    if (dx || dy) h.heading = headingFromDelta(dx, dy);
    w.emit({ kind: 'cast', tick: t, position: h.position, seatId: h.seatId, slot, targetPos: aim,
      ...(target && { targetId: target.id }),
      ...(h.lolRules && slot === 'ITEM_ACTIVE' && h.lastActivatedItem && { itemId: h.lastActivatedItem }) }); return true;
  }
  private onCast(h: Hero, target: Unit | null) {
    const t = this.w.tick;
    passive(this.w, h, 'on_cast', target);
    if (h.passives.has('spellblade') && t >= h.spellbladeReady) { h.spellblade = t + 160; h.spellbladeReady = t + 30; }
  }
  schedule(h: Hero, p: Primitive, aim: Vec2, target: Unit | null, rank: number, slot: SkillSlot | null,
    token: Token = { slot, hit: false, opening: null, caster: h }, delay = p.castDelayTicks) {
    const saved = { ...aim };
    const run = () => {
      const t = this.w.tick, rage = h.lolRules && slot === 'R' && h.spec.slug === 'tryndamere';
      (token.credit ?? token).checkChannel?.();
      const trueshot = h.lolRules && slot === 'R' && h.spec.slug === 'ezreal';
      const lockedCast = trueshot || (h.lolRules && slot === 'R' && h.spec.slug === 'lux') ||
        (h.lolRules && h.spec.slug === 'sett' && (slot === 'W' || slot === 'R') && h.stasis <= t);
      const interrupted = lockedCast ? !h.hp : (!h.hp && (h.deathCastUntil ?? 0) <= t) || (h.lolRules && (Math.max(h.taunted, h.suppressed, h.polymorphed) > t || (h.stasis > t && (!token.stasisWindow || token.stasisWindow !== h.stasisWindow)))) || (!rage &&
        (h.stunned > t || h.airborneUntil > t || (h.lolRules && h.forcedMove)));
      if (token.pendingStage && slot) {
        const state = h.skills[slot];
        this.windingStages.delete(state);
        if (state.recastReadyAt === t) delete state.recastReadyAt;
        if (interrupted || state.recastUntil !== token.pendingStage) token.cancelled = true;
        else delete state.recastUntil;
        delete token.pendingStage;
      }
      if (interrupted || token.cancelled || token.credit?.cancelled) return;
      const origins = slot && h.hooks?.origins?.(this.w, h, slot);
      if (origins) for (const origin of origins) this.apply(h, p, saved, target, rank, token, origin);
      else this.apply(h, p, saved, target, rank, token, trueshot ? token.origin : undefined);
    };
    if (delay) this.w.later(delay, run); else run();
  }
  apply(h: Hero, p: Primitive, aim: Vec2, target: Unit | null, rank: number, token: Token, origin: Vec2 = h.position) {
    const w = this.w, t = w.tick;
    if (token.unitTarget && w.untargetableFrom(token.unitTarget, h)) return;
    if (h.lolRules && p.id === 'P06' && aim.x === origin.x && aim.y === origin.y) {
      const angle = h.heading * Math.PI / 180;
      aim = { x: origin.x + Math.round(1000 * Math.sin(angle)), y: origin.y - Math.round(1000 * Math.cos(angle)) };
    }
    if (h.hooks?.primitive?.({ w, h, p, aim, target, rank, token, origin })) return;
    const distance = Math.sqrt(distance2(origin, aim)), placement = p.range && distance > p.range ? toward(origin, aim, p.range) : aim;
    if (h.teleportAt && (p.id === 'P07' || p.id === 'P08' || p.id === 'P11' ||
        (p.id === 'P16' && p.effect.kind === 'ally_arrival'))) return;
    switch (p.id) {
      case 'P18': {
        const expires = t + p.durationTicks;
        if (h.steroid) this.endSteroid(h);
        h.steroid = { spec: p, rank, token, expires };
        if (h.lolRules && p.onHitDamage && target && token.slot && activeKit(h)[token.slot].targeting === 'unit') h.steroid.target = target;
        refresh(h, t);
        const aura = () => ({ shape: 'circle' as const, center: { ...h.position }, radius: h.radius * 2 });
        this.fields.push({ ...this.field(h, p.id, origin, aura(), expires),
          get position() { return { ...h.position }; }, get geometry() { return aura(); } });
        break;
      }
      case 'P19': {
        const center = h.lolRules && p.followCaster ? { ...h.position } : placement;
        const f = this.field(h, p.id, center, { shape: 'circle', center, radius: p.radius }, t + p.durationTicks);
        f.zone = { spec: p, rank, token }; f.slot = token.slot;
        f.impact = t;
        this.addZone(f);
        break;
      }
      case 'P17': {
        const amountFor = (ally: Hero) => p.numberKey && token.slot
          ? Math.round(frozenCalculation(h,token.slot,p.numberKey,ally,rank))
          : p.base + p.perRank * (rank - 1) + Math.floor(h.stats.abilityPower * p.abilityPowerBps / 10000);
        if (h.lolRules && token.slot && activeKit(h)[token.slot].targeting === 'unit') {
          const ally = target ?? h;
          if (ally.type === 'hero' && ally.side === h.side) {
            const amount = amountFor(ally);
            if (p.mode === 'heal') heal(w, h, ally, amount); else shield(w, h, ally, amount, p.durationTicks, token.slot);
            if (p.mode === 'heal') onRuneAid(w, h, ally);
          }
          break;
        }
        for (const ally of w.teams[h.side]) {
          if (!ally.hp || (p.mode === 'heal' && ally.hp >= ally.maxHp) || distance2(origin, ally.position) > p.radius ** 2) continue;
          const amount = amountFor(ally);
          if (p.mode === 'heal') heal(w,h,ally,amount); else shield(w,h,ally,amount,p.durationTicks,token.slot ?? 'passive');
          if (w.lolRules && (p.mode === 'heal' || !token.slot)) onRuneAid(w, h, ally);
        }
        break;
      }
      case 'P01': case 'P02': case 'P03': this.launch(h, p, aim, rank, token, undefined, undefined, origin, target); break;
      case 'P04': {
        const center = p.range ? placement : { ...origin }, warned = new Set<number>();
        const f = this.field(h, p.id, center, { shape: 'circle', center, radius: p.radius }, t + p.detonationTicks);
        if (h.lolRules && token.recast?.followup.kind === 'detonate') f.slot = token.slot;
        f.warned = warned; this.fields.push(f);
        for (const e of w.teams[h.side === 'blue' ? 'red' : 'blue']) if (e.hp && distance2(e.position, center) <= (p.radius + e.radius) ** 2) {
          e.bill.redCircleExposure.attempts++; warned.add(e.index);
        }
        w.later(p.detonationTicks, () => {
          if (token.cancelled) return;
          for (const u of w.enemiesIn(h, center, p.radius)) {
            if (!this.hit(h, u, p.damage, rank, token)) continue;
            if (u.type === 'hero') {
              if (!warned.has(u.index)) u.bill.redCircleExposure.attempts++;
              u.bill.redCircleExposure.hits++;
            }
            if (w.lolRules && p.control) hardControl(w, h, u, p.control.kind, p.control.durationTicks);
            if (w.modern) airborne(w, u, p.knockupTicks, h);
            else if (u.hp && (u.type === 'hero' || u.type === 'minion')) u.stunned = Math.max(u.stunned, w.tick + controlDuration(u,p.knockupTicks));
            if (w.lolRules && u.hp) s16OnControlApplied(w, h, u, s16CombatOps);
          }
        }); break;
      }
      case 'P05':
        for (const u of w.enemiesIn(h, origin, p.radius)) {
          const outer = distance2(origin, u.position) >= p.innerRadius ** 2;
          if (this.hit(h, u, p.damage, rank, token, outer ? 1 : p.innerDamageBps / 10000) && outer && u.type === 'hero')
            heal(w, h, h, p.healPerChampion);
        } break;
      case 'P06': {
        const dx = aim.x - origin.x, dy = aim.y - origin.y, cos = Math.cos(p.angleDeg * Math.PI / 360);
        for (const u of w.enemiesIn(h, origin, p.range)) {
          const x = u.position.x - origin.x, y = u.position.y - origin.y;
          if (x * dx + y * dy < Math.sqrt((x * x + y * y) * (dx * dx + dy * dy)) * cos) continue;
          const center = p.centerWidth && (x * dy - y * dx) ** 2 <= (p.centerWidth / 2) ** 2 * (dx * dx + dy * dy);
          if (!this.hit(h, u, p.damage, rank, token, 1, undefined, center ? (p.centerTrueDamageBps ?? 0) / 10000 : 0) ||
              (u.type !== 'hero' && u.type !== 'minion') || !u.hp) continue;
          const c = p.control;
          if (c.kind === 'slow') slow(w, u, c.slowBps, c.durationTicks, h);
          else if (c.kind === 'silence') u.silenced = Math.max(u.silenced, t + controlDuration(u, c.durationTicks));
          else if (c.kind === 'knockback') {
            u.stunned = Math.max(w.lolRules ? u.stunned : 0, t + controlDuration(u, c.durationTicks, t));
            w.recorder?.combat?.control(h, u, 'stunned');
            if (w.lolRules) {
              if (u.type === 'hero') onRuneImpair(w, h, u, u.stunned);
              s16OnControlApplied(w, h, u, s16CombatOps);
            }
            const end = toward(u.position, origin, -c.distance);
            displaceFromSpell(w, h, u, end, c.durationTicks);
          } else if (h.lolRules) {
            hardControl(w, h, u, c.kind, c.durationTicks);
            s16OnControlApplied(w, h, u, s16CombatOps);
          }
        } break;
      }
      case 'P07': {
        const track = h.lolRules && token.slot && activeKit(h)[token.slot].targeting === 'unit' ? target : null;
        const end = track?.position ?? toward(origin, aim, p.dashDistance);
        h.dash = { end: w.nav.landing(origin, end, p.canPierceTerrain), remaining: p.dashTicks,
          through: p.canPierceTerrain, ...(track && { track }), ...(p.secondaryDamage && {secondaryDamage:p.secondaryDamage}),
          ...(h.lolRules && p.hitMode === 'path' && p.control && { control: p.control }), hit: new Set(), rank, token, ...(p.hitMode === 'path' && (!h.modern || skillPower(h, p.damage, rank) || p.damage.missingHealthDamageBps ||
            (h.lolRules && (p.damage.targetMaxHealthBpsByRank || p.damage.targetMissingHealthBpsByRank ||
              p.damage.targetCurrentHealthBpsByRank || p.damage.targetCurrentHealthBps))) && { damage: p.damage }) };
        if (h.lolRules) onRuneMobility(h, t);
        if (p.hitMode === 'next_attack') { if (h.lolRules) token.nextAttackControl = p.control; h.nextHit = p.damage; h.nextHitRank = rank; h.nextHitToken = token; } break;
      }
      case 'P08': {
        const u = target?.hp && target.side !== h.side && distance2(origin, target.position) <= (p.range + target.radius) ** 2 ? target :
          w.space.nearest(origin, p.range, a => a.side !== h.side && a.type !== 'structure' && w.fog.visible(h.side, a), undefined, Boolean(t & 1));
        if (u) {
          this.hit(h, u, p.damage, rank, token);
          h.dash = { end: w.nav.landing(origin, toward(origin, u.position, -p.vaultDistance)), remaining: p.vaultTicks, through: false, hit: new Set(), rank, token };
          if (h.lolRules) onRuneMobility(h, t);
        } break;
      }
      case 'P09': case 'P13': {
        if (p.id === 'P13' && p.ringOnLanding && h.dash) {
          const dash = h.dash, impact = dash.damage;
          delete dash.damage;
          dash.unstoppable = true;
          dash.landing = () => {
            const center = {...h.position}, radius = p.length / 2;
            if (impact) for (const enemy of w.enemiesIn(h,center,radius))
              this.hit(h,enemy,impact,rank,token);
            if (h.lolRules && h.spec.slug === 'jarvan_iv' && h.hp) {
              openRecast(w, h, {
                ...p, id: 'P23', kind: 'RECAST_FOLLOWUP', trigger: 'cast',
                windowTicks: p.durationTicks, minRecastTicks: 15, cooldownMode: 'on_cast',
                followup: { kind: 'detonate', radius, damage: { type: 'physical', base: 0, perRank: 0, attackDamageBps: 0, abilityPowerBps: 0 } }
              },
                token, null, center, rank);
            }
            // Keep the boundary clear before enabling collision for the new ring.
            if (h.lolRules && h.spec.slug === 'jarvan_iv') for (const u of w.enemiesIn(h, center, radius + p.width / 2)) {
              if (u.type !== 'hero' && u.type !== 'minion') continue;
              const d = Math.sqrt(distance2(center, u.position)), clearance = p.width / 2 + u.radius;
              if (d <= radius - clearance || d >= radius + clearance || token.blocked?.has(u.index)) continue;
              const goal = toward(center, u.position, radius + (d <= radius ? -1 : 1) * (clearance + 8));
              forceMove(w, h, u, w.nav.landing(u.position, goal, true), 3);
              if (u.forcedMove?.source === h && u.forcedMove.start === w.tick) u.forcedMove.overTerrain = true;
            }
            const segments = 16;
            const vertices = Array.from({length:segments}, (_,i) => point(center.x + radius*Math.cos(2*Math.PI*i/segments), center.y + radius*Math.sin(2*Math.PI*i/segments)));
            for (let i=0;i<segments;i++) {
              const a=vertices[i]!,b=vertices[(i+1)%segments]!,width=p.width;
              const f=this.field(h,p.id,center,{shape:'wall',from:a,to:b,width},w.tick+p.durationTicks);
              this.barriers.push({ ...f, slot: token.slot, a, b, width, cells: w.nav.addWall(a, b, width) });
            }
          };
          break;
        }
        const center = p.id === 'P09' ? toward(origin, aim, 65) : placement, n = distance || 1;
        const half = (p.id === 'P09' ? p.width : p.length) / 2, tx = -(aim.y - origin.y) / n * half, ty = (aim.x - origin.x) / n * half;
        const a = point(center.x - tx, center.y - ty), b = point(center.x + tx, center.y + ty), width = p.id === 'P09' ? 35 : p.width;
        const duration = p.id === 'P09' && h.spec.slug === 'braum' ? Math.round(20 * frozenValue(h,'E','ShieldHoldDuration')) : p.durationTicks;
        const f = this.field(h, p.id, center, { shape: 'wall', from: a, to: b, width }, t + duration);
        this.barriers.push({ ...f, a, b, width, ...(p.id === 'P13' ? { cells: w.nav.addWall(a, b, width) } : { anchor: { ...origin } }) }); break;
      }
      case 'P10': {
        const d = p.deployable, u = w.deploy(h, d.kind === 'turret' ? 'turret' : 'beacon', w.nav.landing(origin, placement, true), p.hitPoints, p.durationTicks);
        if (d.kind === 'ward') { w.space.remove(u); u.visionRadius = d.visionRadius; u.revealsStealth = d.revealsStealth; w.space.update(u); }
        else { u.damage = skillPower(h, d.damage, rank); u.damageType = d.damage.type; u.range = d.attackRange; u.period = d.attackPeriodTicks; } break;
      }
      case 'P11': token.firstTarget = target ?? undefined; h.charge = { p, start: t, aim, slot: token.slot ?? 'Q', rank, token }; break;
      case 'P12':
        if (target?.type === 'hero' && target.side !== h.side && distance2(origin, target.position) <= p.range ** 2 && !this.resisted(target, token))
          this.tethers.push({ h, target, p, at: t + p.tetherTicks, token }); break;
      case 'P14': h.stealth = t + p.durationTicks; h.stealthBps = p.moveSpeedBonusBps; h.opening = p.openingDamage; break;
      case 'P15': {
        const u = target ?? w.space.nearest(origin, p.range, e => e.side !== h.side && e.type === 'hero', undefined, Boolean(t & 1));
        if (!u?.hp || u.side === h.side || u.hp * 10000 > u.maxHp * p.healthThresholdBps || distance2(origin, u.position) > (p.range + u.radius) ** 2) break;
        if (this.resisted(u, token)) break;
        if (u.type === 'hero') u.executeMarks.set(h.seatId, { until: t + p.assistWindowTicks, slot: p.resetSlot });
        const victim = token.unitTarget === u && u.type === 'hero' ? u : undefined;
        const damageBefore = victim?.healthDamageTaken ?? 0;
        this.landed(h, u, token);
        w.damage(h, u, this.executePower(h, u, p, rank), p.damage.type, 'spell', false, token);
        if (victim && victim.healthDamageTaken > damageBefore) unitSpellCallForHelp(w, h, victim);
        break;
      }
      case 'P16':
        if (p.effect.kind === 'beam') {
          const travelingWave = !h.lolRules || (p.projectileSpeed > 0 && p.projectileSpeed <= 200 && h.spec.slug !== 'vel_koz');
          if (travelingWave) {
            const m = this.launch(h, p, aim, rank, token, undefined, undefined, origin);
            const beamDamage = p.effect.damage;
            if (h.lolRules && h.spec.slug === 'ezreal') {
              const pveSpec: DamageSpec = {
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
              m.impactPower = (u) => {
                if (u.type === 'hero' || (u.type === 'monster' && (u.kind === 'baron' || u.kind === 'herald' || u.kind === 'voidgrubs' || u.kind.endsWith('dragon')))) return 1;
                const full = skillPower(h, beamDamage, rank, u);
                return full > 0 ? skillPower(h, pveSpec, rank, u) / full : 0.5;
              };
            }
          } else {
            const end = toward(origin, aim, p.range);
            for (const u of w.enemiesIn(h, origin, p.range)) if (segmentDistance2(u.position, origin, end) <= (u.radius + p.width / 2) ** 2)
              this.hit(h, u, p.effect.damage, rank, token, token.barrageFactor ?? 1);
          }
        }
        else if (target?.type === 'hero' && target.side === h.side && target.hp && distance2(origin, target.position) <= p.range ** 2) {
          w.place(h, w.nav.landing(origin, target.position, true));
          if (h.lolRules) onRuneMobility(h, t);
          shield(w, h, target, p.effect.shield, 80, token.slot ?? 'passive');
          if (w.lolRules && !token.slot) onRuneAid(w, h, target);
          for (const u of w.enemiesIn(h, h.position, p.radius)) if (u.type === 'hero' && !this.resisted(u, token)) {
            if (w.modern) airborne(w, u, p.effect.knockupTicks, h); else u.stunned = t + controlDuration(u, p.effect.knockupTicks);
            this.landed(h, u, token);
          }
        } break;
      default: advanced({ w, h, p, aim, target, rank, token, origin }, placement);
    }
  }
  private release(h: Hero, aim: Vec2) {
    const c = h.charge!;
    face(h, aim);
    const fraction = chargeProgress(c, this.w.tick);
    const token = c.token, skill = activeKit(h)[c.slot];
    const hook = h.modern ? skill.primitives.find(p => p.id === 'P03') : undefined;
    const range = c.p.minRange + Math.round((c.p.range - c.p.minRange) * fraction);
    const galioShield = h.lolRules && h.spec.slug === 'galio' && c.slot === 'W' ? skill.primitives.find(p => p.id === 'P06') : undefined;
    const shape = galioShield ?? (h.lolRules ? chargeReleaseShape(skill.primitives) : undefined);
    h.charge = null;
    if (h.lolRules && c.slot === 'Q' && h.spec.slug === 'vi' && c.p.maxHoldTicks &&
        this.w.tick - c.start >= c.p.maxHoldTicks) {
      h.mana = Math.min(h.maxMana, h.mana + Math.round((token.manaCost ?? 0) * frozenValue(h, 'Q', 'ManaRefundPercent')));
      h.skills.Q.cooldownTicks = hastedCooldownTicks(this.w, h, 'Q', skill.cooldownTicksByRank[c.rank - 1]!, this.w.tick);
      return;
    }
    if (h.hooks?.releaseCharge) { h.hooks.releaseCharge(this.w,h,c,aim); return; }
    if (shape) {
      token.chargeDamage = { channel: c.p, fraction };
      if (shape.id === 'P02') this.launch(h, shape, aim, c.rank, token, range);
      else if (shape.id === 'P06' && h.spec.slug === 'galio' && shape.control.kind === 'taunt') {
        const min = frozenValue(h, 'W', 'CCDurationMin') * 20;
        this.apply(h, { ...shape, range, control: { kind: 'taunt', durationTicks: Math.round(min + (shape.control.durationTicks - min) * fraction) } }, aim, null, c.rank, token);
      } else this.apply(h, shape, distance2(h.position, aim) > range * range ? toward(h.position, aim, range) : aim, null, c.rank, token);
      return;
    }
    const locked = h.modern && skill.targeting === 'unit' ? token.firstTarget : undefined;
    const m = this.launch(h, hook ?? c.p, locked?.hp ? locked.position : aim, c.rank, token, range);
    if (h.lolRules) m.power = chargeMultiplier(c.p, fraction);
    if (locked) { m.homing = locked; m.interceptHeroes = true; }
  }
  launch(h: Hero, p: Line | null, aim: Vec2, rank: number, token: Token, length?: number, aa?: Unit, origin: Vec2 = h.position, castTarget?: Unit | null): Missile {
    const dx = aim.x - origin.x, dy = aim.y - origin.y, norm = Math.sqrt(dx * dx + dy * dy) || 1;
    const speed = p?.projectileSpeed ?? BASIC_MISSILE_SPEED, width = p?.width ?? 18, range = length ?? p?.range ?? Math.ceil(norm + 550);
    const geometry = { shape: 'line' as const, origin: { ...origin }, direction: { x: Math.round(dx / norm * 1000), y: Math.round(dy / norm * 1000) }, width, range };
    const f = this.field(h, p?.id ?? 'P01', origin, geometry, this.w.tick + Math.ceil(range / speed));
    const m: Missile = { ...f, velocity: { x: Math.round(dx / norm * speed), y: Math.round(dy / norm * speed) },
      p, target: aa ?? null, distance: 0, range, speed, dx: dx / norm, dy: dy / norm, seen: new Set<number>(), threatened: new Set<number>(), rank, token, power: 1 };
    if (p?.id === 'P01' && h.hooks?.homingP01 && castTarget) m.homing = castTarget;
    if (p?.id === 'P03') {
      const end = toward(origin, aim, range);
      for (const e of this.w.teams[h.side === 'blue' ? 'red' : 'blue']) if (e.hp && segmentDistance2(e.position, origin, end) <= (width / 2 + e.radius) ** 2) {
        m.threatened.add(e.index); e.bill.hookExposure.attempts++;
      }
    }
    if (p && token.slot && token.recast?.trackMissile) {
      token.recastMissile = m;
      const prevTravel = m.onTravel;
      m.onTravel = (from, to) => {
        prevTravel?.(from, to);
        if (token.anchor?.hp) this.w.place(token.anchor, to);
        const rec = token.slot ? h.recasts[token.slot] : undefined;
        if (rec?.token === token) rec.point = { ...to };
      };
    }
    this.missiles.push(m); if (this.w.modern) this.w.recorder?.remember(m); return m;
  }
  advanceHero(h: Hero): boolean {
    const w = this.w, t = w.tick;
    if (h.lolRules && h.charge && channelControlled(h, t)) {
      if (h.spec.slug === 'caitlyn' && h.charge.slot === 'R') h.castLockUntil = t;
      h.charge = null;
    }
    if (!h.hp || (h.lolRules && Math.max(h.suppressed, h.polymorphed) > t) || (!h.dash?.unstoppable && (h.stunned > t || h.airborneUntil > t || h.forcedMove)) || h.stasis > t) { h.charge = null; h.dash = null; h.attackAt = 0; return false; }
    if (h.rooted > t && !h.dash?.unstoppable) h.dash = null;
    if (h.charge && h.silenced > t) h.charge = null;
    if (h.charge && t - h.charge.start >= (h.charge.p.maxHoldTicks ?? h.charge.p.maxChargeTicks)) this.release(h, h.charge.aim);
    if (h.attackAt && h.attackTarget?.hp) { face(h, h.attackTarget.position); h.pose = 'attack'; }
    if (h.attackAt && h.attackAt <= t) {
      const target = h.attackTarget, opening = h.attackOpening; h.attackAt = 0; h.attackOpening = null;
      if (target?.hp && (!h.lolRules || h.reloadUntil <= t && h.blinded <= t && !w.untargetableFrom(target, h)) && w.fog.visibleTo(h, target)) {
        // An enhanced melee reach can exceed the usual 80-unit release tolerance.
        // Read it before releaseAttack consumes the last charge. The two margins do not stack.
        const reach = Math.max(h.stats.attackRange + 80, h.hooks?.attackReach?.(w, h, target) ?? 0);
        const attack = h.spec.resourceType || h.empower ? releaseAttack(w,h,true,target) : undefined;
        const delivery = h.hooks?.attackRelease?.(w, h, target);
        if (h.hooks?.replaceAttack?.(w, h, target)) return false;
        if (h.spec.slug === 'lulu' || h.marks.pix) pixAttack(w,h,target);
        if (delivery === 'on_landing' && h.dash) {
          const land = h.dash.landing;
          h.dash.landing = () => {
            land?.();
            if (target.hp && h.hp && !(target.type === 'hero' && target.stasis > w.tick) &&
                distance2(h.position, target.position) <= (h.stats.attackRange + target.radius + 80) ** 2)
              basicAttack(w, h, target, opening, attack);
          };
        } else if (h.stats.attackRange >= RANGED_ATTACK_MIN_RANGE) this.launch(h, null, target.position, 1, { slot: null, hit: false, opening, attack }, undefined, target);
        else if (distance2(h.position, target.position) <= (reach + target.radius) ** 2) basicAttack(w, h, target, opening, attack);
      }
    }
    const d = h.dash; if (!d) return false;
    if (d.track?.hp) d.end = w.nav.landing(h.position, d.track.position, d.through);
    const start = { ...h.position }, next = point(start.x + (d.end.x - start.x) / d.remaining, start.y + (d.end.y - start.y) / d.remaining);
    if (!d.unstoppable && this.zones.length) {
      for (const field of this.zones)
        if (field.stopDash && field.expires>t && field.owner.side!==h.side && field.stopDash(h,start,next)) {
          if (!h.dash) w.recorder?.combat?.record(t, field.owner.seatId, h, 'intercept', 1);
          return false;
        }
    }
    d.remaining--;
    if (w.nav.forSide(h.side).isWalkable(next) && (d.through || w.nav.forSide(h.side).clear(start, next))) w.place(h, next);
    h.hooks?.moved?.(h, Math.round(Math.sqrt(distance2(start, h.position))));
    d.onStep?.(start,h.position);
    if (d.captive?.hp && d.captive.suppressed > t) w.place(d.captive,{...h.position});
    if (d.damage || d.control) {
      for (const u of w.enemiesIn(h, h.position, Math.sqrt(distance2(start, h.position)) + 100)) {
        if (d.hit.has(u.index) || segmentDistance2(u.position, start, h.position) > (u.radius + 45) ** 2) continue;
        d.hit.add(u.index);
        if (d.damage ? !this.hit(h, u, d.damage, d.rank, d.token, 1, d.secondaryDamage) : this.resisted(u, d.token)) continue;
        if (d.control) hardControl(w, h, u, d.control.kind, d.control.durationTicks);
      }
    }
    if (d.collideHeroes) {
      let contact = Infinity;
      for (const u of w.enemiesIn(h, start, Math.ceil(Math.sqrt(distance2(start, h.position))) + h.radius)) {
        if (u.type === 'hero' || (h.lolRules && h.spec.slug === 'gragas' && (u.type === 'minion' || u.type === 'monster')))
          contact = Math.min(contact, capsuleEntry(start, h.position, u.position, u.position, u.radius + h.radius));
      }
      if (contact <= 1) {
        w.place(h, point(start.x + (h.position.x - start.x) * contact, start.y + (h.position.y - start.y) * contact));
        d.remaining = 0;
      }
    }
    if (!d.remaining && h.dash === d) { h.dash = null; d.landing?.(); }
    return true;
  }
  private fly(m: Missile): boolean {
    const w = this.w, p = m.p, start = m.position;
    // The return leg still pierces units, but ends at the moving caster, not at the old cast location.
    if (m.returnToCaster) {
      const dx = m.owner.position.x - start.x, dy = m.owner.position.y - start.y, dist = Math.hypot(dx, dy);
      if (!m.owner.hp || dist <= 1) return false;
      m.dx = dx / dist; m.dy = dy / dist;
      m.range = m.distance + Math.ceil(dist);
      m.impact = m.expires = w.tick + Math.ceil(dist / m.speed);
    }
    const locked = w.lolRules && (m.homing ?? m.target);
    if (locked && !locked.hp && m.owner.spec.slug === 'annie' && m.token.slot === 'Q')
      refundDisintegrate(w, m.owner, m.token);
    if (locked && (!locked.hp || (locked.type === 'hero' && locked.stasis > w.tick) || w.untargetableFrom(locked, m.owner))) return false;
    if (locked && m.expires <= w.tick) {
      const remaining = Math.max(1, Math.ceil((Math.sqrt(distance2(start, locked.position)) - locked.radius) / m.speed));
      m.expires = m.impact = w.tick + remaining;
    }
    if (m.target && !m.target.hp) return false;
    if (m.homing?.hp) {
      const dx = m.homing.position.x - start.x, dy = m.homing.position.y - start.y, length = Math.hypot(dx, dy) || 1;
      m.dx = dx / length; m.dy = dy / length;
    }
    // Clip the swept segment before point() clamps each axis independently.
    // Otherwise a diagonal shot turns along the boundary and can hit off its path.
    const edge = m.target || m.homing ? Infinity : mapEdgeDistance(start, m.dx, m.dy);
    if (edge === 0) {
      m.onRangeEnd?.(start);
      return false;
    }
    const delta = Math.min(edge, locked ? m.speed : Math.min(m.speed, m.range - m.distance));
    m.distance += delta === edge ? Math.round(delta) : delta;
    const next = m.target ? toward(start, m.target.position, Math.min(delta, Math.sqrt(distance2(start, m.target.position)))) :
      point(start.x + m.dx * delta, start.y + m.dy * delta);
    const width = p?.width ?? 18;
    let blocked = Infinity, blocker: Barrier | undefined;
    for (const b of this.barriers) {
      if (!b.cells && b.primitiveId === 'P09' && b.owner.side !== m.owner.side) {
        if (b.owner.spec.slug === 'braum' && b.anchor &&
            (b.position.x - b.anchor.x) * (next.x - start.x) + (b.position.y - b.anchor.y) * (next.y - start.y) >= 0) continue;
        const entry = capsuleEntry(start, next, b.a, b.b, (width + b.width) / 2);
        if (entry < blocked) { blocked = entry; blocker = b; }
      }
    }
    if (!locked && p && !p.canPierceTerrain && !w.nav.clear(start, next)) {
      let lo = 0, hi = 1;
      while ((hi - lo) * delta > 1) {
        const mid = (hi + lo) / 2;
        if (w.nav.clear(start, point(start.x + mid*(next.x-start.x), start.y + mid*(next.y-start.y)))) lo = mid;
        else hi = mid;
      }
      if (hi < blocked) { blocked = hi; blocker = undefined; }
    }
    if (m.target) {
      if (distance2(next, m.target.position) <= m.target.radius ** 2 && (!Number.isFinite(blocked) ||
          capsuleEntry(start, next, m.target.position, m.target.position, m.target.radius) < blocked)) {
        if (this.reflected(m, m.target)) return false;
        this.missileHit(m, m.target, start, next, capsuleEntry(start, next, m.target.position, m.target.position, m.target.radius));
        basicAttack(w, m.owner, m.target, m.token.opening, m.token.attack); return false;
      }
    } else if (p) {
      let contacts: { unit: Unit; along: number }[] | undefined;
      const jhinW = m.owner.lolRules && m.owner.spec.slug === 'jhin' && m.token.slot === 'W' && p.id === 'P02';
      w.space.visit(next, delta + width + (m.interceptUnits ? 350 : 110), u => {
        if (m.interceptUnits === 'champion_minion_structure' ? u.type !== 'structure' && u.type !== 'hero' && u.type !== 'minion' :
          !m.interceptUnits && m.owner.lolRules && u.type === 'structure') return;
        if (m.interceptUnits === 'champion_structure_epic' && u.type !== 'hero' && u.type !== 'structure' &&
            !(u.type === 'monster' && (u.kind === 'baron' || u.kind === 'herald' || u.kind === 'voidgrubs' || u.kind.endsWith('dragon')))) return;
        // Ordinary skillshots must not stop, consume falloff or reveal an enemy ward.
        if (u.type === 'ward' && m.owner.lolRules &&
          (!m.hitsVisibleWards || (u.owner.spec.slug === 'jarvan_iv' && u.castSlot === 'E') || !w.fog.visibleTo(m.owner, u))) return;
        if (u.side === m.owner.side || m.seen.has(u.index) || (m.interceptHeroes && u.type !== 'hero') || (m.homing && !m.interceptHeroes && !m.interceptUnits && u !== m.homing) || (p.id === 'P02' && p.heroesOnly && u.type !== 'hero') ||
            (u.type === 'hero' && (u.stasis > w.tick || w.untargetableFrom(u, m.owner))) || segmentDistance2(u.position, start, next) > (u.radius + width / 2) ** 2) return;
        const forward = (u.position.x - start.x) * m.dx + (u.position.y - start.y) * m.dy;
        const perp2 = Math.max(0, distance2(u.position, start) - forward ** 2);
        (contacts ??= []).push({ unit: u, along: Math.max(0, forward - Math.sqrt(Math.max(0, (u.radius + width / 2) ** 2 - perp2))) });
      });
      if (contacts && contacts.length > 1) contacts.sort((a, b) => a.along - b.along || (w.tick & 1 ? b.unit.index - a.unit.index : a.unit.index - b.unit.index));
      if (contacts) for (const { unit: u, along } of contacts) {
        if (along >= blocked * delta) break;
        const contact = m.onContact || m.onTravel ? toward(start, next, Math.min(delta, along)) : undefined;
        if (this.reflected(m, u)) { if (contact) m.onTravel?.(start, contact); return false; }
        m.seen.add(u.index); this.missileHit(m, u, start, next, along / delta);
        if (m.onContact && contact) {
          if (m.onContact(u, contact) === 'stop') { m.onTravel?.(start, contact); return false; }
          continue;
        }
        this.lineHit(m, p, u, jhinW);
        if (m.homing || (jhinW && u.type === 'hero') || m.seen.size >= (m.token.maxHits ?? Infinity) || p.id === 'P01' || p.id === 'P03' || (p.blockedByMinions && u.type === 'minion')) return false;
        if (p.id === 'P02') m.power *= 1 - p.damageFalloffBps / 10000;
      }
    }
    if (w.modern && blocker && Number.isFinite(blocked)) {
      w.emit({ kind: 'missile_blocked', tick: w.tick, position: point(start.x + (next.x-start.x)*blocked, start.y + (next.y-start.y)*blocked),
        missileId: m.id, blockerId: blocker.id });
      const guard = blocker.owner;
        if (guard.spec.slug === 'mel') guard.hooks?.projectileBlock?.(w,guard,m.owner);
      if (guard.spec.slug === 'braum' && !m.seen.has(guard.index)) {
        // Unbreakable redirects the impact (including its control) before retiring the missile.
        guard.stacks.intercept = guard.stacks.firstBlock ? 0 : 10000 - Math.round(frozenValue(guard,'E','ShieldFacingDRAmount') * 100);
        guard.stacks.firstBlock = 0;
        try {
          this.missileHit(m, guard, start, next, blocked);
          m.seen.add(guard.index);
          if (m.target) basicAttack(w, m.owner, guard, m.token.opening, m.token.attack);
          else if (m.onContact) m.onContact(guard, toward(start, next, delta * blocked));
          else if (p) this.lineHit(m,p,guard,m.owner.spec.slug === 'jhin' && m.token.slot === 'W');
        } finally {
          delete guard.stacks.intercept;
        }
      }
    }
    m.velocity = { x: next.x - start.x, y: next.y - start.y };
    m.position = next;
    if (m.onTravel) m.onTravel(start, Number.isFinite(blocked) ? toward(start, next, delta * blocked) : next);
    if (m.onTerrain && !blocker && Number.isFinite(blocked)) m.onTerrain(toward(start, next, delta * blocked));
    const ended = delta === edge || (!locked && m.distance >= m.range);
    if (ended && !Number.isFinite(blocked)) m.onRangeEnd?.(next);
    return !ended && !Number.isFinite(blocked) && (next.x !== start.x || next.y !== start.y);
  }
  private lineHit(m: Missile, p: Line, u: Unit, jhinW: boolean) {
    const w = this.w;
    const d = p.id === 'P16' ? (p.effect.kind === 'beam' ? p.effect.damage : null) : p.damage;
    const canTether = !jhinW || (u.type === 'hero' && (w.tick - u.lastChampionDamage < 80 ||
      (u.marks.deadly_flourish?.sourceSeat === m.owner.seatId && u.marks.deadly_flourish.expiresTick > w.tick)));
    const factor = m.power * (m.impactPower?.(u) ?? 1);
    const hit = d && (m.interceptUnits && u.type === 'structure' ?
      w.damage(m.owner, u, skillPower(m.owner, d, m.rank, u) * factor, d.type, 'spell', false, m.token) > 0 :
      this.hit(m.owner, u, d, m.rank, m.token, factor));
    if (hit && canTether && u.hp && u.type === 'hero' && m.token.tether)
      this.apply(m.owner, m.token.tether, u.position, u, m.rank, m.token, u.position);
    if (hit && p.id === 'P03' && (u.type === 'hero' || u.type === 'minion')) {
      if (u.type === 'hero') { if (!m.threatened.has(u.index)) u.bill.hookExposure.attempts++; u.bill.hookExposure.hits++; }
      if (u.hp) {
        const prior = u.forcedMove;
        displaceFromSpell(w, m.owner, u, toward(u.position, m.owner.position, Math.min(p.pullDistance, Math.sqrt(distance2(u.position, m.owner.position)))), Math.min(8, p.stunTicks));
        if (w.lolRules && u.forcedMove === prior) return;
        if (u.forcedMove && m.owner.spec.slug === 'blitzcrank') u.forcedMove.overTerrain = true;
        u.stunned = Math.max(w.lolRules ? u.stunned : 0, w.tick + controlDuration(u, p.stunTicks));
        w.recorder?.combat?.control(m.owner, u, 'stunned');
        if (w.lolRules) { onImmobilize(w, m.owner, u); s16OnControlApplied(w, m.owner, u, s16CombatOps); }
      }
    }
  }
  private reflected(m: Missile, u: Unit) {
    if (u.type !== 'hero' || !u.hooks?.projectileBlock?.(this.w, u, m.owner)) return false;
    this.w.emit({ kind: 'missile_blocked', tick: this.w.tick, position: u.position, missileId: m.id, blockerId: u.id });
    return true;
  }
  private missileHit(m: Missile, u: Unit, start: Vec2, end: Vec2, fraction: number) {
    if (!this.w.modern) return;
    const f = Math.min(1, Math.max(0, fraction));
    this.w.emit({ kind: 'missile_hit', tick: this.w.tick, missileId: m.id, targetId: u.id,
      position: point(start.x + (end.x - start.x)*f, start.y + (end.y - start.y)*f) });
  }
  advance() {
    const t = this.w.tick;
    for (let i = this.barriers.length - 1; i >= 0; i--) {
      const b = this.barriers[i]!;
      if (t >= b.expires || (b.anchor && !b.owner.hp)) {
        if (b.cells) this.w.nav.removeWall(b.cells); this.barriers.splice(i, 1); continue;
      }
      if (b.anchor && (b.anchor.x !== b.owner.position.x || b.anchor.y !== b.owner.position.y)) {
        const dx = b.owner.position.x - b.anchor.x, dy = b.owner.position.y - b.anchor.y;
        b.a = point(b.a.x+dx,b.a.y+dy); b.b = point(b.b.x+dx,b.b.y+dy);
        b.position = point(b.position.x+dx,b.position.y+dy); b.anchor = { ...b.owner.position };
        b.geometry = { shape: 'wall', from: b.a, to: b.b, width: b.width };
      }
    }
    // removeField adjusts the cursor when a pulse kills an owner whose field is still ahead.
    this.fieldCursor = this.fields.length;
    while (this.fieldCursor > 0) {
      const f = this.fields[--this.fieldCursor]!;
      const follows = f.owner.lolRules && f.zone?.spec.followCaster;
      if (f.expires <= t || (follows && !f.owner.hp)) { this.removeField(f, this.fieldCursor); continue; }
      if (follows && (f.position.x !== f.owner.position.x || f.position.y !== f.owner.position.y)) {
        f.position = { ...f.owner.position };
        f.geometry = { shape: 'circle', center: f.position, radius: f.zone!.spec.radius };
      }
      if (f.zone && t >= f.impact) {
        if (f.owner.lolRules && f.zone.token.blocked?.size && f.impact > f.expires - f.zone.spec.durationTicks)
          f.zone.token = nextImpact(f.zone.token);
        const { spec, rank, token } = f.zone;
        for (const u of this.w.enemiesIn(f.owner, f.position, spec.radius))
          if (this.insideZone(f, u)) {
            if (f.zone.pulse) f.zone.pulse(u);
            else this.hit(f.owner, u, spec.damage, rank, token, f.zone.factor?.(u) ?? 1, spec.secondaryDamage);
            if (this.w.lolRules && u.type === 'hero' && (spec.slowBps > 0 || spec.grounding))
              onRuneImpair(this.w, f.owner, u, Math.min(f.expires, t + spec.pulseIntervalTicks));
          }
        f.impact = Math.min(f.expires, f.impact + spec.pulseIntervalTicks);
      }
      if (f.warned && f.geometry.shape === 'circle') for (const e of this.w.teams[f.owner.side === 'blue' ? 'red' : 'blue']) {
        if (e.hp && !f.warned.has(e.index) && distance2(e.position, f.position) <= (f.geometry.radius + e.radius) ** 2) {
          f.warned.add(e.index); e.bill.redCircleExposure.attempts++;
        }
      }
    }
    for (let i = this.tethers.length - 1; i >= 0; i--) {
      const c = this.tethers[i]!, linked = c.h.hp && c.target.hp && distance2(c.h.position, c.target.position) <= c.p.breakRadius ** 2;
      if (linked && t < c.at) continue;
      if (linked && (!c.h.lolRules || c.target.stasis <= t)) {
        if (c.h.lolRules) hardControl(this.w, c.h, c.target, c.p.controlKind ?? 'root', c.p.rootTicks);
        else c.target.rooted = t + controlDuration(c.target, c.p.rootTicks);
        this.landed(c.h, c.target, c.token);
        if (c.h.lolRules) s16OnControlApplied(this.w, c.h, c.target, s16CombatOps);
      }
      this.tethers.splice(i, 1);
    }
    const missiles = this.missiles, mLen = missiles.length;
    if (mLen) {
      // Impact callbacks can cancel an earlier or later missile (e.g. Lissandra dies
      // with E in flight). Keep indices stable and defer new launches to the next tick.
      this.advancingMissiles = true;
      for (let i = 0; i < mLen; i++) {
        const m = missiles[i]!;
        if (m.retired || this.fly(m)) continue;
        if (!m.retired && (m.token.recastMissile === m || m.token.recast?.cooldownMode === 'on_finish')) this.finishMissile(m);
        m.retired = true;
      }
      this.advancingMissiles = false;
      let n = 0;
      for (const m of missiles) if (!m.retired) missiles[n++] = m;
      missiles.length = n;
    }
  }
  private finishMissile(m: Missile) {
    const token = m.token, slot = token.slot, owner = m.owner;
    if (token.recastMissile === m) {
      token.recastMissile = undefined;
      const entry = slot ? owner.recasts[slot] : undefined;
      if (entry?.token === token) {
        entry.point = { ...m.position };
        if (token.anchor?.hp) this.w.place(token.anchor, m.position);
        if (entry.p.autoDetonateOnExpire && owner.hp > 0) followup(this.w, owner, slot!, entry, undefined, true);
        else if (entry.p.followup.kind === 'swap' && entry.p.followup.anchor === 'companion') {
          if (token.anchor) token.anchor.hp = 0;
          closeRecast(owner, slot!);
        }
      }
    }
    if (slot && owner.lolRules && token.recast?.cooldownMode === 'on_finish' && !token.opened && !owner.skills[slot].cooldownTicks) {
      const rank = token.rank ?? owner.skills[slot].rank;
      if (rank > 0) {
        const baseCd = activeKit(owner)[slot].cooldownTicksByRank[Math.max(0, rank - 1)]!;
        owner.skills[slot].cooldownTicks = hastedCooldownTicks(this.w, owner, slot, baseCd, this.w.tick);
      }
    }
  }
}

