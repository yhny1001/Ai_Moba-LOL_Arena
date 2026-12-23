import { numberAt, ticksAt } from './m4-b-roster-common.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { heal, shield, slow } from '../combat.js';
import { airborne } from '../displacement.js';
import { blackShield, setStasis } from '../entities.js';
import type { Hero, Unit } from '../entities.js';
import { onRuneMobility } from '../rune-effects.js';
import { hardControl } from '../s16-mechanics.js';
import type { RiftWorld } from '../world.js';
import { watchChannel } from './channel.js';
import { placement } from './m4-a-effects.js';
import { carry, hasPassenger, stacks, throwPassenger } from './m4-b-combat.js';
import type { ChampionHooks } from './types.js';

function edible(w: RiftWorld, h: Hero, u: Hero) {
  const mark = u.marks['taste_' + h.seatId];
  return u !== h && u.hp > 0 && !u.carriedBy && (u.side === h.side ||
    (mark?.stacks === numberAt(h, 'P', 'MaxStacks') && mark.expiresTick > w.tick &&
      !u.dash?.unstoppable && !u.hooks?.controlImmune?.(w, u) && !blackShield(u, w.tick)));
}

// A queued R pays nothing until the tongue actually hits the intended champion.
export function queueDevour(w: RiftWorld, h: Hero, u: Unit | null) {
  if (!h.skills.R.rank || h.skills.R.cooldownTicks || h.stacks.queuedDevour ||
      (u && (u.type !== 'hero' || u.side === h.side || !edible(w, h, u)))) return false;
  h.stacks.queuedDevour = u ? u.index + 1 : -1;
  return true;
}

function shieldPassenger(w: RiftWorld, h: Hero, u: Hero) {
  const decay = numberAt(h, 'R', 'ShieldDecayPerSecond') / 20;
  const amount = Math.round(frozenCalculation(h, 'R', 'TotalShield'));
  shield(w, h, u, amount, Math.ceil(amount / decay) + 1, 'devour');
  const layer = u.temporaryShields.find(s => s.source === h.seatId && s.effect === 'devour');
  if (!layer) return;
  const tick = () => {
    if (!u.temporaryShields.includes(layer) || !layer.amount) return;
    const loss = Math.min(decay, layer.amount);
    layer.amount -= loss;
    u.shield -= loss;
    if (layer.amount) w.later(1, tick);
  };
  w.later(1, tick);
}

export const tahmKench: ChampionHooks = {
  attackImpact(w, h, u) {
    if (!u.hp || u.type === 'structure' || u.type === 'ward') return;
    w.damage(h, u, frozenCalculation(h, 'P', 'TotalDamage', u), 'magic');
    if (u.type === 'hero' && u.hp) stacks(w, h, u, 'taste', numberAt(h, 'P', 'MaxStacks'), ticksAt(h, 'P', 'Duration'));
  },
  hit(w, h, u, t) {
    if (t.slot !== 'Q') return;
    const queued = h.stacks.queuedDevour;
    delete h.stacks.queuedDevour;
    delete h.skills.Q.activeUntil;
    if (u.hp) slow(w, u, Math.round(10000 * numberAt(h, 'Q', 'SlowAmount')), ticksAt(h, 'Q', 'SlowDuration'), h);
    if (u.type !== 'hero') return;
    const key = 'taste_' + h.seatId;
    w.damage(h, u, frozenCalculation(h, 'P', 'TotalDamage', u), 'magic');
    heal(w, h, h, numberAt(h, 'Q', 'BaseHeal') + (h.maxHp - h.hp) * numberAt(h, 'Q', 'PercentHealthHealing'));
    if (!u.hp) return;
    const mark = u.marks[key];
    if (mark?.stacks === numberAt(h, 'P', 'MaxStacks') && mark.expiresTick > w.tick) {
      if ((queued === -1 || queued === u.index + 1) && edible(w, h, u)) {
        h.stacks.tongueCaught = u.index + 1;
        const swallowed = w.skills.cast(h, { slot: 'R', targetUnitId: u.id });
        delete h.stacks.tongueCaught;
        if (swallowed) return;
      }
      delete u.marks[key];
      hardControl(w, h, u, 'stun', ticksAt(h, 'Q', 'StunDuration'));
    } else stacks(w, h, u, 'taste', numberAt(h, 'P', 'MaxStacks'), ticksAt(h, 'P', 'Duration'));
  },
  takeDamage(w, h, amount) {
    if (!h.skills.E.rank || amount <= 0) return;
    const enemies = w.enemiesIn(h, h.position, numberAt(h, 'E', 'ThresholdRadius')).filter((u) => u.type === 'hero').length;
    const ratio = numberAt(
      h,
      'E',
      enemies >= numberAt(h, 'E', 'EnhancedThreshold') ? 'GreyHealthRatioEnhanced' : 'GreyHealthRatio'
    );
    h.stacks.grey = Math.min(h.maxHp, (h.stacks.grey ?? 0) + Math.round(amount * ratio));
    h.stacks.greyAt = w.tick + ticksAt(h, 'E', 'OOCTimer');
  },
  tick(w, h) {
    if (!h.hp || !(h.stacks.grey ?? 0) || (h.stacks.greyAt ?? 0) > w.tick) return;
    const restore = Math.min(h.stacks.grey!, Math.max(1, Math.round(h.maxHp * numberAt(h, 'E', 'MaxHPHealRatio'))));
    heal(w, h, h, restore * frozenCalculation(h, 'E', 'GreyHealthHealingRatio'));
    h.stacks.grey! -= restore;
    h.stacks.greyAt = w.tick + 20;
  },
  death(_w, h) {
    h.stacks.grey = 0;
    delete h.stacks.queuedDevour;
  },
  moveSpeed(_w, h) {
    if (!h.carrying) return 0;
    return Math.round(2 * h.stats.moveSpeed * (h.carrying.side === h.side
      ? numberAt(h, 'R', 'AllySpeedAmount') : -numberAt(h, 'R', 'SlowAmount')));
  },
  canCast(w, h, slot, u) {
    if (slot === 'E') return (h.stacks.grey ?? 0) > 0;
    if (slot === 'W' && (h.skills.Q.activeUntil ?? 0) > w.tick) return false;
    if (slot === 'Q' && h.carrying) return false;
    return slot !== 'R' || hasPassenger(h) || (u?.type === 'hero' && edible(w, h, u));
  },
  cast(w, h, slot, u, token, aim) {
    if (slot === 'Q') {
      const q = h.spec.kit.Q.primitives[0]!;
      const until = w.tick + q.castDelayTicks + Math.ceil(q.range / q.projectileSpeed);
      h.skills.Q.activeUntil = until;
      w.later(until - w.tick + 1, () => {
        if (h.skills.Q.activeUntil === until) delete h.skills.Q.activeUntil;
        delete h.stacks.queuedDevour;
      });
    }
    if (slot === 'E' && (h.stacks.grey ?? 0) > 0) {
      shield(w, h, h, h.stacks.grey!, ticksAt(h, 'E', 'ShieldDuration'), 'thick_skin');
      h.stacks.grey = 0;
    }
    if (slot === 'R' && hasPassenger(h)) {
      throwPassenger(h, aim);
      return;
    }
    if (slot !== 'R' || u?.type !== 'hero') return;
    const friendly = u.side === h.side;
    if (!friendly) {
      if (w.skills.resisted(u, token)) return;
      hardControl(w, h, u, 'suppress', ticksAt(h, 'R', 'EnemyDuration'));
      if (u.suppressed <= w.tick) return;
      delete u.marks['taste_' + h.seatId];
    }
    u.forcedMove = null;
    w.displaced.delete(u);
    u.dash = u.charge = u.attackTarget = null;
    u.attackAt = u.recallAt = 0;
    h.skills.R.recastReadyAt = w.tick + ticksAt(h, 'R', 'MinimumAllyDuration');
    w.skills.landed(h, u, token);
    carry(
      w,
      h,
      u,
      'swallowed',
      ticksAt(h, 'R', friendly ? 'AllyDuration' : 'EnemyDuration'),
      aim,
      numberAt(h, 'R', friendly ? 'SpitOutRangeAlly' : 'SpitOutRangeEnemy'),
      () => {
        if (friendly) shieldPassenger(w, h, u);
        else w.damage(h, u, numberAt(h, 'R', 'BaseDamage') + u.maxHp * frozenCalculation(h, 'R', 'PercentHPDamage'), 'magic');
      }
    );
  },
  primitive({ w, h, token, p, origin, aim, rank }) {
    if (token.slot === 'W' && p.id === 'P07') return true;
    if (token.slot === 'W' && p.id === 'P04') {
      const start = w.tick, center = w.nav.landing(origin, placement(origin, aim, p.range), true);
      const channel = ticksAt(h, 'W', 'ChannelTime'), end = start + ticksAt(h, 'W', 'TotalTime');
      const cooldown = h.skills.W.cooldownTicks;
      watchChannel(w, h, token, start + channel, false);
      w.later(ticksAt(h, 'W', 'EnemyWarningDelayFromChannelStart'), () => {
        if (token.cancelled) return;
        const warning = w.skills.field(h, p.id, center, { shape: 'circle', center, radius: p.radius }, start + p.detonationTicks);
        warning.slot = 'W';
        warning.token = token;
        w.skills.fields.push(warning);
      });
      w.later(channel, () => {
        token.checkChannel?.();
        if (token.cancelled || !h.hp) return;
        h.skills.W.activeUntil = h.castLockUntil = end;
        setStasis(w, h, end);
      });
      w.later(p.detonationTicks, () => {
        if (token.cancelled || !h.hp || h.skills.W.activeUntil !== end) return;
        w.place(h, center);
        if (h.carrying) w.place(h.carrying, center);
        onRuneMobility(h, w.tick);
        let refund = false;
        for (const enemy of w.enemiesIn(h, center, p.radius)) {
          if (!w.skills.hit(h, enemy, p.damage, rank, token)) continue;
          airborne(w, enemy, p.knockupTicks, h);
          if (enemy.type === 'hero') refund = true;
        }
        if (refund) {
          const ratio = numberAt(h, 'W', 'ChampRefund', rank);
          h.mana = Math.min(h.maxMana, h.mana + Math.round((token.manaCost ?? 0) * ratio));
          h.skills.W.cooldownTicks = Math.max(0, h.skills.W.cooldownTicks - Math.round(cooldown * ratio));
        }
      });
      return true;
    }
    return token.slot === 'R' || token.slot === 'E' || (token.slot === 'Q' && p.id === 'P17');
  },
};
