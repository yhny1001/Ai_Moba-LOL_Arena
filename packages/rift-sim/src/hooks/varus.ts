import { procMark, setMark } from '../advanced.js';
import { chargeMultiplier, chargeProgress, isEpicMonster, refresh } from '../entities.js';
import { hastedCooldownTicks } from '../combat.js';
import type { CastToken, Hero, Unit } from '../entities.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { distance2 } from '../navigation.js';
import { hardControl } from '../s16-mechanics.js';
import type { RiftWorld } from '../world.js';
import { placement } from './m4-a-effects.js';
import { close, ticksAt } from './m4-b-roster-common.js';
import type { ChampionHooks, Part } from './types.js';

function vengeance(w: RiftWorld, h: Hero, champion: boolean) {
  if (!h.hp) return;
  const duration = Math.round(20 * frozenCalculation(h, 'P', 'ASDuration'));
  // A minion kill should not downgrade or extend a champion takedown bonus.
  setMark(w, h, h, champion ? 'vengeance_champion' : 'vengeance', 1, 1, duration, undefined,
    current => { if (current) refresh(h, w.tick); });
  refresh(h, w.tick);
}

function blight(w: RiftWorld, h: Hero, u: Unit) {
  if (!u.hp || !h.skills.W.rank || u.type === 'structure' || u.type === 'ward') return;
  const max = frozenValue(h, 'W', 'MaxStacks');
  const prior = u.marks.blight;
  const stacks = prior && prior.sourceSeat === h.seatId && prior.expiresTick > w.tick ? prior.stacks : 0;
  setMark(w, h, u, 'blight', Math.min(max, stacks + 1), max, ticksAt(h, 'W', 'DebuffDuration'));
}

const empowered = new WeakSet<CastToken>();

function endQuiver(w: RiftWorld, h: Hero, spent: boolean) {
  const state = h.skills.W;
  close(h, 'W');
  delete state.activeUntil;
  state.cooldownTicks = spent ? hastedCooldownTicks(w, h, 'W', h.spec.kit.W.cooldownTicksByRank[state.rank - 1]!, w.tick) : 20;
}

function bindArrow(h: Hero, arrow: CastToken) {
  empowered.add(arrow);
  close(h, 'W');
  // The arrow owns the buff through release, even if the original activation window ends.
  const q = h.spec.kit.Q.primitives[0]!;
  if (q.id === 'P11' && arrow.castTick !== undefined) h.skills.W.activeUntil = arrow.castTick + (q.maxHoldTicks ?? q.maxChargeTicks);
}

function detonate(w: RiftWorld, h: Hero, u: Unit, token: CastToken) {
  const mark = u.marks.blight;
  const charge = token.chargeDamage;
  const amp = charge ? chargeMultiplier(charge.channel, charge.fraction) : 1;
  if (mark?.sourceSeat === h.seatId && mark.expiresTick > w.tick) {
    delete u.marks.blight;
    procMark(w, h, u, 'blight', mark.stacks);
    const amount = u.maxHp * frozenCalculation(h, 'W', 'PercentHPPerStack') * amp;
    const perStack = u.type === 'monster' ? Math.min(amount, frozenValue(h, 'W', 'MaxMonsterDamage')) : amount;
    if (u.hp) w.damage(h, u, Math.round(perStack * mark.stacks), 'magic', 'effect');
    if (u.type === 'hero' || (u.type === 'monster' && isEpicMonster(u.kind))) {
      const fraction = mark.stacks * frozenValue(h, 'W', 'CDRPerBlightStack') * amp;
      for (const slot of ['Q', 'W', 'E'] as const) {
        const state = h.skills[slot];
        if (state.rank && state.cooldownTicks) {
          const base = h.spec.kit[slot].cooldownTicksByRank[state.rank - 1]!;
          const refund = Math.round(hastedCooldownTicks(w, h, slot, base, w.tick) * fraction);
          state.cooldownTicks = Math.max(0, state.cooldownTicks - refund);
        }
      }
    }
  }
  if (u.hp && empowered.has(token)) {
    const amount = (u.maxHp - u.hp) * frozenCalculation(h, 'W', 'QEmpowerPercentHP') * amp;
    w.damage(h, u, Math.round(u.type === 'monster' ? Math.min(amount, frozenValue(h, 'W', 'QEmpowerMonsterCap')) : amount), 'magic', 'effect');
  }
}

function corruption(w: RiftWorld, h: Hero, p: Part<'P01'>, token: CastToken, rank: number, first: Unit) {
  const visited = new Set<number>();
  const duration = ticksAt(h, 'R', 'RootDuration');
  const delay = ticksAt(h, 'R', 'VarusRLeashTimer');
  const range = frozenValue(h, 'R', 'VarusRTargetLeashRange');
  const interval = ticksAt(h, 'R', 'TimeBetweenStackAddition');
  const infect = (u: Unit) => {
    if (u.type !== 'hero' || visited.has(u.index)) return;
    visited.add(u.index);
    const center = { ...u.position };
    if (!w.skills.hit(h, u, p.damage, rank, token)) return;
    if (u.hp) {
      hardControl(w, h, u, 'root', duration);
      u.revealedUntil = Math.max(u.revealedUntil, w.tick + duration);
      const deaths = u.deaths;
      for (let i = 1; i <= frozenValue(h, 'R', 'PassiveStacksAdded'); i++) {
        w.later(i * interval, () => { if (u.deaths === deaths && !w.untargetableFrom(u, h)) blight(w, h, u); });
      }
    }
    // Each infection anchors its own spread. Overlapping branches share one hit list.
    const field = w.skills.field(h, 'P12', center, { shape: 'circle', center, radius: range }, w.tick + delay);
    field.slot = 'R';
    field.token = token;
    w.skills.fields.push(field);
    const candidates = w.enemiesIn(h, center, frozenValue(h, 'R', 'VarusRTargetAcquisitionRange'))
      .filter(unit => unit.type === 'hero' && !visited.has(unit.index));
    w.later(delay, () => {
      for (const next of candidates) {
        if (next.hp && !w.untargetableFrom(next, h) && distance2(center, next.position) <= (range + next.radius) ** 2) infect(next);
      }
    });
  };
  infect(first);
}

export const varus: ChampionHooks = {
  kill(w, h, u) {
    if (u.type === 'minion' || u.type === 'monster' || u.type === 'summon') vengeance(w, h, false);
  },
  championDeath(w, h, victim, killer, assists) {
    if (victim.side !== h.side && (killer === h || assists.includes(h.seatId))) vengeance(w, h, true);
  },
  bonusAttackSpeedBps(h) {
    const key = h.marks.vengeance_champion ? 'ChampionAS' : h.marks.vengeance ? 'MinionAS' : null;
    return key ? Math.round(10000 * frozenCalculation(h, 'P', key)) : 0;
  },
  stats(h) {
    const key = h.marks.vengeance_champion ? 'Champion' : h.marks.vengeance ? 'Minion' : null;
    if (!key) return;
    h.stats.attackDamage += Math.round(frozenCalculation(h, 'P', key + 'AD'));
    h.stats.abilityPower += Math.round(frozenCalculation(h, 'P', key + 'AP'));
  },
  attack(w, h, u) {
    if (!h.skills.W.rank || u.type === 'structure' || u.type === 'ward') return;
    w.damage(h, u, Math.round(frozenCalculation(h, 'W', 'OnHitDamage', u)), 'magic', 'effect');
    blight(w, h, u);
  },
  breaksControl(h, slot) { return slot === 'W' && !h.charge; },
  canCast(w, h, slot) { return !h.charge || (slot === 'W' && w.tick - h.charge.start <= 17); },
  cast(w, h, slot, _target, token) {
    const state = h.skills.W;
    if (slot === 'Q' && state.stage && (state.activeUntil ?? 0) > w.tick) bindArrow(h, token);
    if (slot !== 'W') return;
    if (token.stage) return endQuiver(w, h, false);
    if (h.charge) return bindArrow(h, h.charge.token);
    const p = h.spec.kit.W.primitives[0]!;
    if (p.id !== 'P18') return;
    state.stage = 1;
    state.activeUntil = state.recastUntil = w.tick + p.durationTicks;
    state.recastReadyAt = w.tick + 20;
  },
  tick(w, h) {
    const state = h.skills.W;
    if (state.activeUntil !== undefined && (state.stage ? w.tick >= state.activeUntil : !h.charge))
      endQuiver(w, h, !state.stage);
  },
  death(w, h) {
    if (h.skills.W.activeUntil !== undefined) endQuiver(w, h, !h.skills.W.stage);
  },
  releaseCharge(w, h, charge, aim) {
    const { token, p, rank } = charge;
    if (empowered.has(token)) endQuiver(w, h, true);
    if (w.tick - charge.start >= (p.maxHoldTicks ?? p.maxChargeTicks)) {
      h.mana = Math.min(h.maxMana, h.mana + Math.round((token.manaCost ?? 0) * frozenValue(h, 'Q', 'ManaRefund')));
      return;
    }
    const fraction = chargeProgress(charge, w.tick);
    token.chargeDamage = { channel: p, fraction };
    const range = Math.round(p.minRange + (p.range - p.minRange) * fraction);
    const arrow = w.skills.launch(h, p, aim, rank, token, range);
    const falloff = frozenValue(h, 'Q', 'FalloffPercent'), min = frozenValue(h, 'Q', 'MinDamagePercent');
    arrow.impactPower = () => Math.max(min, 1 - (arrow.seen.size - 1) * falloff);
  },
  hit(w, h, u, token) {
    if (token.slot === 'Q' || token.slot === 'E' || token.slot === 'R') detonate(w, h, u, token);
  },
  primitive({ w, h, p, token, rank, aim, origin }) {
    if (p.id === 'P18') return true;
    if (p.id === 'P19') {
      const center = placement(origin, aim, p.range);
      const f = w.skills.field(h, p.id, center, { shape: 'circle', center, radius: p.radius }, w.tick + p.durationTicks);
      const slowBps = Math.round(-10000 * frozenValue(h, 'E', 'SlowPercent', rank));
      const ticks = ticksAt(h, 'E', 'GrievousDuration');
      f.slot = 'E';
      f.impact = w.tick + 1;
      f.zone = { spec: { ...p, slowBps }, rank, token, pulse(u) {
        if (u.type === 'hero') u.grievous = Math.max(u.grievous, w.tick + ticks);
      } };
      w.skills.addZone(f);
      return true;
    }
    if (p.id === 'P01' && token.slot === 'R') {
      const vine = w.skills.launch(h, p, aim, rank, token, p.range, undefined, origin);
      vine.interceptHeroes = true;
      vine.onContact = u => { corruption(w, h, p, token, rank, u); return 'stop'; };
      return true;
    }
  },
};
