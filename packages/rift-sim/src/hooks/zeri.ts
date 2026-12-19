import type { Vec2 } from '@arena/protocol';
import { applySpellOnHit, heal, rollCrit, slow } from '../combat.js';
import { lolCritMultiplierBps, refresh, skillPower } from '../entities.js';
import type { CastToken, Hero, Unit } from '../entities.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { distance2, segmentDistance2, toward } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import { ticksAt } from './m4-b-roster-common.js';
import type { ChampionHooks, Part } from './types.js';

export function zapDamage(h: Hero, u: Unit) {
  if ((h.stacks.charge ?? 0) < 100) {
    if (u.type === 'minion' && u.hp <= frozenCalculation(h, 'Q', 'PassiveExecuteThreshold')) return { amount: u.hp, type: 'true' as const };
    return { amount: frozenCalculation(h, 'Q', 'MinDamage'), type: 'magic' as const };
  }
  const percent = u.maxHp * frozenCalculation(h, 'Q', 'PassiveMaxChargePercentHealth');
  const cap = u.type === 'monster' ? frozenValue(h, 'Q', 'MaxPercentHealthToMonsters') : Infinity;
  return { amount: frozenCalculation(h, 'Q', 'PassiveMaxDamage') + Math.min(cap, percent), type: 'magic' as const };
}

function championHit(w: RiftWorld, h: Hero, critical: boolean) {
  if (h.skills.E.cooldownTicks) {
    const refund = ticksAt(h, 'E', critical ? 'CritCDReductionPerHit' : 'CDReductionPerHit');
    h.skills.E.cooldownTicks = Math.max(0, h.skills.E.cooldownTicks - refund);
  }
  const boost = h.steroid;
  if (!boost || boost.token.slot !== 'R' || boost.expires <= w.tick) return;
  boost.expires = Math.min(w.tick + boost.spec.durationTicks, boost.expires + ticksAt(h, 'R', 'DurationIncreasePerHit'));
  const field = w.skills.fields.find(f => f.owner === h && f.primitiveId === 'P18');
  if (field) field.expires = field.impact = boost.expires;
  h.skills.R.activeUntil = boost.expires;
  h.stacks.hypercharge = (h.stacks.hypercharge ?? 0) + (critical ? 3 : 1);
  h.stacks.hyperchargeUntil = w.tick + ticksAt(h, 'R', 'MaxHyperchargeDuration');
  refresh(h, w.tick);
}

function chain(w: RiftWorld, h: Hero, first: Unit, crit: number) {
  const struck = new Set<Unit>([first]);
  let last = first;
  while (struck.size < frozenValue(h, 'R', 'MaxChainTargets')) {
    const next = w.space.nearest(last.position, 650, u => u.side !== h.side && !struck.has(u) &&
      u.type !== 'ward' && u.type !== 'structure' && !w.untargetableFrom(u, h) && w.fog.visibleTo(h, u));
    if (!next) return;
    struck.add(next);
    w.damage(h, next, frozenCalculation(h, 'R', 'ChainPhysicalDamage') * crit, 'physical', 'effect');
    last = next;
  }
}

function burst(w: RiftWorld, h: Hero, p: Part<'P01'>, aim: Vec2, rank: number, token: CastToken) {
  const boosted = (h.steroid?.expires ?? 0) > w.tick;
  const pierce = (h.skills.E.activeUntil ?? 0) > w.tick;
  const bolt = w.skills.launch(h, { ...p, projectileSpeed: boosted ? 170 : 130 }, aim, rank, token);
  bolt.interceptUnits = 'all';
  // The frozen formula is for the whole burst. Roll and apply attack effects once per cast.
  let first = true, critical = false, extended = false;
  bolt.onContact = u => {
    if (u.type === 'ward' && !w.fog.visibleTo(h, u)) return 'pierce';
    const normal = u.type !== 'structure' && u.type !== 'ward';
    if (first && normal) critical = rollCrit(w, h);
    const crit = critical && normal ? lolCritMultiplierBps(h) / 10000 : 1;
    const factor = first ? 1 : frozenValue(h, 'E', 'PenDamagePercent');
    const guard = critical && u.type === 'hero' && u.passives.has('crit_guard') ? 0.75 : 1;
    if (u.type === 'hero' && (u.dodgeAttackUntil ?? 0) > w.tick) return 'stop';
    const raw = skillPower(h, p.damage, rank, u) * crit * guard * factor;
    const dealt = w.damage(h, u, raw, 'physical', first ? 'attack' : 'effect', false, token);
    if (dealt || (u.type === 'hero' && u.hp)) {
      w.skills.landed(h, u, token);
      if (!extended && u.type === 'hero') { extended = true; championHit(w, h, critical); }
      if (first && normal) {
        applySpellOnHit(w, h, u, dealt, 10000);
        if (h.items.lifeStealBps) heal(w, h, h, dealt * h.items.lifeStealBps / 10000);
        if (pierce && u.hp) w.damage(h, u, frozenCalculation(h, 'E', 'BonusDamageTotal', u), 'magic', 'effect');
        if (boosted) {
          if (u.hp) w.damage(h, u, frozenCalculation(h, 'R', 'TotalBonusDamage'), 'magic', 'effect');
          chain(w, h, u, crit);
        }
      }
    }
    first = false;
    return pierce && normal ? 'pierce' : 'stop';
  };
}

function laser(w: RiftWorld, h: Hero, p: Part<'P02'>, aim: Vec2, rank: number, token: CastToken) {
  const bolt = w.skills.launch(h, { ...p, width: 80 }, aim, rank, token);
  const hit = (u: Unit, wall: boolean) => {
    const critical = wall && (u.type === 'hero' || u.type === 'monster');
    const factor = critical ? 1 + frozenValue(h, 'W', 'CriticalEffectiveness', rank) : 1;
    if (!w.skills.hit(h, u, p.damage, rank, token, factor)) return;
    if (u.hp) slow(w, u, Math.round(frozenValue(h, 'W', 'SlowPercent', rank) * 10000), ticksAt(h, 'W', 'SlowDuration'), h);
    if (u.type === 'hero') championHit(w, h, critical);
  };
  bolt.onContact = (u, at) => {
    if (u.type === 'ward') return 'pierce';
    if (!w.nav.hitsSolidSegment(bolt.position.x, bolt.position.y, at.x, at.y)) {
      bolt.onTravel = undefined;
      hit(u, false);
    }
    return 'stop';
  };
  bolt.onTravel = (from, to) => {
    if (!w.nav.hitsSolidSegment(from.x, from.y, to.x, to.y)) return;
    w.skills.removeMissile(bolt);
    const range = frozenValue(h, 'W', 'WallBeamRange'), width = frozenValue(h, 'W', 'BeamWidth');
    const end = toward(from, to, range), delay = ticksAt(h, 'W', 'BeamCastTime');
    w.skills.fields.push(w.skills.field(h, 'P02', from, { shape: 'line', origin: from,
      direction: { x: Math.round(bolt.dx * 1000), y: Math.round(bolt.dy * 1000) }, range, width }, w.tick + delay));
    w.later(delay, () => {
      for (const u of w.enemiesIn(h, from, range))
        if (segmentDistance2(u.position, from, end) <= (u.radius + width / 2) ** 2) hit(u, true);
    });
  };
}

function grantShieldHaste(w: RiftWorld, h: Hero) {
  h.fastBps = Math.max(h.fast > w.tick ? h.fastBps : 0, Math.round(10000 * frozenValue(h, 'P', 'HastePercent')));
  h.fast = Math.max(h.fast, w.tick + ticksAt(h, 'P', 'ShieldDuration'));
}

export const zeri: ChampionHooks = {
  allyAid(w, observer, _source, target, amount, kind) {
    if (observer.lolRules && observer === target && kind === 'shield' && amount > 0) grantShieldHaste(w, observer);
  },
  moved(h, distance) {
    if (!h.lolRules || distance <= 0) return;
    const step = Math.round(1 / frozenValue(h, 'Q', 'ChargeDistanceMultiplier'));
    const total = (h.stacks.zeri_charge_dist ?? 0) + distance;
    h.stacks.zeri_charge_dist = total % step;
    h.stacks.charge = Math.min(100, (h.stacks.charge ?? 0) + Math.floor(total / step));
  },
  cast(_w, h, slot) {
    if (h.lolRules && slot === 'Q') h.stacks.charge = Math.min(100, (h.stacks.charge ?? 0) + frozenValue(h, 'Q', 'ChargePerAttack'));
  },
  primitive({ w, h, p, aim, origin, rank, token }) {
    if (!h.lolRules) return;
    if (token.slot === 'Q' && p.id === 'P01') { burst(w, h, p, aim, rank, token); return true; }
    if (token.slot === 'W' && p.id === 'P02') { laser(w, h, p, aim, rank, token); return true; }
    if (token.slot === 'E' && p.id === 'P29') {
      h.skills.E.activeUntil = w.tick + ticksAt(h, 'E', 'BuffDuration');
      const dash = h.dash;
      if (!dash || !distance2(origin, aim)) return true;
      const distance = frozenValue(h, 'E', 'MaxDistance');
      let dest = toward(origin, aim, distance);
      if (w.nav.hitsSolidSegment(origin.x, origin.y, dest.x, dest.y) || w.nav.wallSlamContact(origin, dest, h.radius)) {
        const max = frozenValue(h, 'E', 'MaxDistanceOverWalls');
        for (let d = distance; d <= max; d += 20) {
          const beyond = toward(origin, aim, d);
          if (w.nav.isWalkable(beyond)) { dest = beyond; break; }
        }
      }
      dash.end = w.nav.landing(origin, dest, true);
      dash.remaining = Math.max(1, Math.ceil(20 * Math.sqrt(distance2(origin, dash.end)) / frozenCalculation(h, 'E', 'DashSpeed')));
      return true;
    }
    if (token.slot === 'R' && p.id === 'P18' && !token.hit) {
      // P04 resolves after the windup. Only a champion contact starts Overcharge.
      token.onImpact = u => {
        if (u.type !== 'hero' || !h.hp) return;
        delete token.onImpact;
        w.skills.apply(h, p, aim, null, rank, token);
        h.skills.R.activeUntil = w.tick + p.durationTicks;
      };
      return true;
    }
  },
  replaceAttack(w, h, u) {
    if (!h.lolRules || u.type === 'structure' || u.type === 'ward') return false;
    const zap = zapDamage(h, u);
    if ((h.stacks.charge ?? 0) >= 100) h.stacks.charge = h.stacks.zeri_charge_dist = 0;
    const dealt = w.damage(h, u, zap.amount, zap.type, 'spell');
    if (dealt && u.type === 'hero') championHit(w, h, false);
    return true;
  },
  stats(h, tick) {
    if (!h.lolRules) return;
    const boosted = (h.steroid?.expires ?? 0) > tick;
    const cap = Math.round(50 * frozenValue(h, 'Q', 'AttackSpeedCap') * (boosted ? 1.125 : 1));
    const excess = h.stats.attacksPerThousandTicks - cap;
    if (excess > 0) {
      const ratio = h.spec.attackSpeedRatioPerThousandTicks ?? h.spec.baseStats.attacksPerThousandTicks;
      h.stats.attackDamage += Math.round(100 * excess / ratio * frozenValue(h, 'Q', 'ExcessAttackSpeedToADMult'));
      h.stats.attacksPerThousandTicks = cap;
    }
    if (boosted && (h.stacks.hyperchargeUntil ?? 0) > tick)
      h.stats.moveSpeed += Math.round(h.spec.baseStats.moveSpeed * (h.stacks.hypercharge ?? 0) * frozenValue(h, 'R', 'MSPercent'));
  },
  tick(w, h) {
    if (!h.lolRules) return;
    if (h.shield > (h.stacks.zeri_prev_shield ?? 0)) grantShieldHaste(w, h);
    h.stacks.zeri_prev_shield = h.shield;
    if (h.stacks.hypercharge && (h.stacks.hyperchargeUntil ?? 0) <= w.tick) {
      delete h.stacks.hypercharge;
      delete h.stacks.hyperchargeUntil;
      refresh(h, w.tick);
    }
  },
  death(_w, h) {
    h.stacks.charge = h.stacks.zeri_charge_dist = h.stacks.zeri_prev_shield = 0;
    delete h.stacks.hypercharge;
    delete h.stacks.hyperchargeUntil;
  },
};
