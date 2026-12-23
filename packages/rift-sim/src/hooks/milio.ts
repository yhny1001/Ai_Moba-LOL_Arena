import { TICK_RATE_HZ } from '@arena/protocol';
import type { SkillSlot, Vec2 } from '@arena/protocol';
import { heal, shield, slow } from '../combat.js';
import { displaceFromSpell } from '../displacement.js';
import { refresh } from '../entities.js';
import type { Hero, Unit } from '../entities.js';
import { frozenCalculation, frozenDamage, frozenValue } from '../frozen-numbers.js';
import { onRuneAid } from '../keystones.js';
import { distance2, segmentDistance2 } from '../navigation.js';
import { clearControl, hardControl } from '../s16-mechanics.js';
import type { RiftWorld } from '../world.js';
import { placement } from './m4-a-effects.js';
import type { CastEffect, ChampionHooks, Part } from './types.js';

const enchantTicks = 4 * TICK_RATE_HZ;
const burnInterval = TICK_RATE_HZ / 4;

function ticks(h: Hero, slot: SkillSlot | 'P', key: string) {
  return Math.round(frozenValue(h, slot, key) * TICK_RATE_HZ);
}

function fire(w: RiftWorld, bearer: Hero, target: Unit) {
  const charge = bearer.marks.milio_fired_up;
  if (!charge || charge.expiresTick <= w.tick || !bearer.hp) {
    delete bearer.enchantedHit;
    return;
  }
  if (target.type === 'ward' || target.type === 'structure') return;
  delete bearer.marks.milio_fired_up;
  delete bearer.enchantedHit;
  if (!target.hp) return;
  const source = w.heroes[charge.sourceSeat];
  const burstBps = Math.round(10000 * frozenCalculation(source, 'P', 'ADBurstRatio'));
  const burst = Math.round(bearer.stats.attackDamage * burstBps / 10000);
  const cap = target.type === 'monster' ? frozenValue(source, 'P', 'MaxMonsterDamage') : Infinity;
  // Both bonus packets belong to the enchanter. The bearer retains credit for a lethal packet.
  const hit = source === bearer ? 'effect' : 'proc';
  w.damage(source, target, Math.min(cap, burst), 'magic', hit, false, undefined, bearer);
  if (!target.hp) return;
  const duration = ticks(source, 'P', 'BurnDuration');
  const count = duration / burnInterval;
  const total = Math.min(Math.max(0, cap - burst), Math.round(frozenCalculation(source, 'P', 'BurnDamage')));
  const mark = { sourceSeat: source.seatId, payload: bearer.index, stacks: 1, maxStacks: 1, expiresTick: w.tick + duration };
  target.marks.milio_burn = mark;
  // A fresh application replaces the previous burn. Quantize cumulative raw damage to preserve its BIN total.
  for (let i = 1; i <= count; i++) {
    w.later(i * burnInterval, () => {
      if (target.marks.milio_burn !== mark || !target.hp) return;
      const packet = Math.round(total * i / count) - Math.round(total * (i - 1) / count);
      w.damage(source, target, packet, 'magic', hit, false, undefined, bearer);
      if (i === count && target.marks.milio_burn === mark) delete target.marks.milio_burn;
    });
  }
}

function enchant(w: RiftWorld, source: Hero, bearer: Hero) {
  const charge = { sourceSeat: source.seatId, stacks: 1, maxStacks: 1, expiresTick: w.tick + enchantTicks };
  bearer.marks.milio_fired_up = charge;
  bearer.enchantedHit = fire;
  w.later(enchantTicks, () => {
    if (bearer.marks.milio_fired_up === charge) {
      delete bearer.marks.milio_fired_up;
      delete bearer.enchantedHit;
    }
  });
}

function kick(c: CastEffect, p: Part<'P01'>) {
  const { w, h, aim, origin, rank, token } = c;
  const ball = w.skills.launch(h, p, aim, rank, token, p.range, undefined, origin);
  const touched = new Set<Hero>();
  const warm = (ally: Hero) => {
    if (touched.has(ally)) return;
    touched.add(ally);
    enchant(w, h, ally);
  };
  ball.onTravel = (from, to) => {
    for (const ally of w.teams[h.side]) {
      if (ally !== h && ally.hp && segmentDistance2(ally.position, from, to) <= (ally.radius + p.width / 2) ** 2) warm(ally);
    }
  };
  let refunded = false;
  const refund = () => {
    if (refunded) return;
    refunded = true;
    h.mana = Math.min(h.maxMana, h.mana + Math.round((token.manaCost ?? h.spec.kit.Q.manaCostByRank[rank - 1]!) * frozenValue(h, 'Q', 'RefundRatio', rank)));
  };
  ball.onContact = (u) => {
    if (u.type === 'ward' || u.type === 'structure') return 'pierce';
    const isChampion = u.type === 'hero';
    const distance = frozenValue(h, 'Q', isChampion ? 'KnockbackDistance' : 'KnockbackMinionDistance', rank);
    const delay = ticks(h, 'Q', isChampion ? 'FallTime' : 'MinionFallTime');
    const radius = frozenValue(h, 'Q', isChampion ? 'FallRadius' : 'MinionFallRadius', rank);
    const landing = { x: Math.round(u.position.x + ball.dx * distance), y: Math.round(u.position.y + ball.dy * distance) };
    if (!w.skills.resisted(u, token)) {
      if (isChampion) refund();
      hardControl(w, h, u, 'stun', TICK_RATE_HZ);
      displaceFromSpell(w, h, u, landing, TICK_RATE_HZ);
    }
    w.later(delay, () => {
      for (const ally of w.teams[h.side]) if (ally.hp && distance2(ally.position, landing) <= (radius + ally.radius) ** 2) warm(ally);
      for (const enemy of w.enemiesIn(h, landing, radius)) {
        if (!w.skills.hit(h, enemy, frozenDamage(h, 'Q', 'Damage', 1, 'magic'), rank, token)) continue;
        if (enemy.type === 'hero') {
          refund();
          slow(w, enemy, Math.round(frozenCalculation(h, 'Q', 'SlowAmountPercent', enemy, rank) * 10000), ticks(h, 'Q', 'SlowDuration'), h);
        }
      }
    });
    return 'stop';
  };
}

interface Campfire { holder: Hero; expires: number; cooldownEnd: number; nextCommand: number }
const camps = new WeakMap<Hero, Campfire>();
const healingPulses = 25; // One heal every 0.24 s for 6 s.

function nearestAlly(w: RiftWorld, h: Hero, at: Vec2) {
  let nearest = h, best = Infinity;
  for (const ally of w.teams[h.side]) {
    const d = distance2(at, ally.position);
    if (ally.hp && d < best) { nearest = ally; best = d; }
  }
  return nearest;
}

function campfire(c: CastEffect, p: Part<'P17'>) {
  const { w, h, target, aim, rank } = c;
  const old = camps.get(h);
  const center = placement(h.position, aim, old ? 3000 : p.range);
  const holder = target?.type === 'hero' && target.side === h.side && distance2(target.position, center) <= target.radius ** 2
    ? target : nearestAlly(w, h, center);
  const state = h.skills.W;
  if (old) {
    old.holder = holder;
    old.nextCommand = w.tick + TICK_RATE_HZ / 2;
    state.cooldownTicks = Math.max(0, old.cooldownEnd - w.tick);
    state.stage = 1;
    state.recastUntil = old.expires;
    state.recastReadyAt = old.nextCommand;
    h.stacks.milioCampHolder = holder.index;
    return;
  }
  const duration = ticks(h, 'W', 'ZoneDuration'), period = ticks(h, 'W', 'HealFrequencySeconds');
  const camp = { holder, expires: w.tick + duration, cooldownEnd: w.tick + state.cooldownTicks, nextCommand: w.tick + TICK_RATE_HZ / 2 };
  camps.set(h, camp);
  h.stacks.milioCampHolder = holder.index;
  state.stage = 1;
  state.recastUntil = camp.expires;
  state.recastReadyAt = camp.nextCommand;
  state.activeUntil = camp.expires;
  const radius = frozenValue(h, 'W', 'Radius', rank);
  const rangeBps = Math.round(10000 * frozenValue(h, 'W', 'RangePctIncrease', rank));
  const healTotal = frozenCalculation(h, 'W', 'HealingOverTime', undefined, rank);
  const affected = () => {
    if (!camp.holder.hp) {
      camp.holder = nearestAlly(w, h, camp.holder.position);
      h.stacks.milioCampHolder = camp.holder.index;
    }
    return w.teams[h.side].filter(a => a.hp && distance2(a.position, camp.holder.position) <= (radius + a.radius) ** 2);
  };
  const grant = () => { for (const a of affected()) enchant(w, h, a); };
  grant();
  for (let dt = period; dt <= duration; dt += period) w.later(dt, grant);
  const rangeMark = { sourceSeat: h.seatId, stacks: 1, maxStacks: 1, payload: rangeBps, expiresTick: camp.expires };
  const updateRange = (allies: readonly Hero[]) => {
    for (const a of w.teams[h.side]) {
      if (allies.includes(a)) {
        if (a.marks.milio_campfire_range === rangeMark) continue;
        a.marks.milio_campfire_range = rangeMark;
      } else if (a.marks.milio_campfire_range === rangeMark) delete a.marks.milio_campfire_range;
      else continue;
      refresh(a, w.tick);
    }
  };
  updateRange(affected());
  for (let i = 1; i <= healingPulses; i++) {
    w.later(Math.round(i * duration / healingPulses), () => {
      const allies = affected();
      const amount = Math.round(healTotal * i / healingPulses) - Math.round(healTotal * (i - 1) / healingPulses);
      for (const a of allies) { heal(w, h, a, amount); onRuneAid(w, h, a); }
      updateRange(i === healingPulses ? [] : allies);
      if (i === healingPulses) {
        camps.delete(h);
        delete h.stacks.milioCampHolder;
        delete state.activeUntil;
        delete state.recastUntil;
        delete state.recastReadyAt;
        state.stage = 0;
      }
    });
  }
}

export const milio: ChampionHooks = {
  canCast(w, h, slot, target) {
    if ((h.stacks.milioBreathLock ?? 0) > w.tick) return false;
    if (slot === 'E' && target && (target.type !== 'hero' || target.side !== h.side)) return false;
    return slot !== 'W' || (camps.get(h)?.nextCommand ?? 0) <= w.tick;
  },
  cast(_w, h, slot) {
    // Haste shortens recharge, not the static lock between the two charges.
    if (slot === 'E') h.skills.E.cooldownTicks = h.spec.kit.E.cooldownTicksByRank[h.skills.E.rank - 1]!;
  },
  primitive(c) {
    const { w, h, p, token, rank, target } = c;
    if (token.slot === 'Q' && p.id === 'P01') { kick(c, p); return true; }
    if (p.id !== 'P17') return;
    if (token.slot === 'W') { campfire(c, p); return true; }
    if (token.slot === 'E') {
      const ally = target?.type === 'hero' && target.side === h.side ? target : h;
      const duration = ticks(h, 'E', 'MoveSpeedDuration');
      const speed = Math.round(10000 * frozenValue(h, 'E', 'MoveSpeedAmount', rank));
      const first = ally.marks.milio_warm_hugs;
      const stacks = first && first.expiresTick > w.tick ? 2 : 1;
      const mark = { sourceSeat: h.seatId, stacks, maxStacks: 2, expiresTick: w.tick + duration };
      ally.marks.milio_warm_hugs = mark;
      ally.fastBps = Math.max(ally.fast > w.tick ? ally.fastBps : 0, stacks * speed);
      ally.fast = Math.max(ally.fast, mark.expiresTick);
      w.later(duration, () => {
        if (ally.marks.milio_warm_hugs === mark) delete ally.marks.milio_warm_hugs;
      });
      shield(w, h, ally, Math.round(frozenCalculation(h, 'E', 'ShieldCalc', ally, rank)), duration, 'E', true);
      enchant(w, h, ally);
      return true;
    }
    if (token.slot === 'R') {
      const tenacity = { sourceSeat: h.seatId, stacks: 1, maxStacks: 1, expiresTick: w.tick + ticks(h, 'R', 'TenacityDuration'),
        payload: Math.round(10000 * frozenValue(h, 'R', 'TenacityAmount', rank)) };
      h.stacks.milioBreathLock = w.tick + Math.round(0.75 * TICK_RATE_HZ);
      for (const ally of w.teams[h.side]) {
        if (!ally.hp || ally.carriedBy || ally.stasis > w.tick || distance2(ally.position, h.position) > (p.radius + ally.radius) ** 2) continue;
        ally.stunned = ally.rooted = ally.silenced = ally.slow = 0;
        delete ally.marks.frost_shot;
        w.overlappingSlows.delete(ally);
        clearControl(ally, w.tick, true);
        ally.marks.milio_breath_tenacity = tenacity;
        heal(w, h, ally, Math.round(frozenCalculation(h, 'R', 'HealCalc', ally, rank)));
        onRuneAid(w, h, ally);
        enchant(w, h, ally);
      }
      return true;
    }
  },
};
