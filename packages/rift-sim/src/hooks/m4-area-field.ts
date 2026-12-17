import { canTargetCamp } from '../companions.js';
import { watchChannel, channelControlled } from './channel.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import type { Vec2 } from '@arena/protocol';
import { airborne } from '../displacement.js';
import { heal, shield } from '../combat.js';
import type { Hero, Unit, CastToken, Deployable } from '../entities.js';
import { nextImpact, opposite, refresh, skillPower } from '../entities.js';
import { capsuleEntry, distance2, point, toward } from '../navigation.js';
import { hardControl } from '../s16-mechanics.js';
import type { RiftWorld } from '../world.js';
import { first, packet, placement, slow } from './m4-a-effects.js';
import { flee } from './m4-area-mages.js';
import type { ChampionHooks } from './types.js';

export const choGath: ChampionHooks = {
  kill(w, h, u) {
    if (u.type !== 'structure') {
      heal(w, h, h, frozenCalculation(h, 'P', 'ChogathCarnivoreHeal'));
      h.mana = Math.min(h.maxMana, h.mana + Math.round(frozenCalculation(h, 'P', 'ChogathCarnivoreMana')));
    }
  },
  primitive({ w, h, token, rank, p, target }) {
    if (token.slot !== 'R' || p.id !== 'P04' || !target) return;
    if (target.type === 'structure' || target.side === h.side) return true;
    const amount = target.type === 'hero' ? skillPower(h, p.damage, rank, target) : frozenCalculation(h, 'R', 'RMonsterDamage');
    if (!w.skills.resisted(target, token)) {
      w.damage(h, target, amount, 'true', 'spell', false, token);
      const limited = target.type === 'minion' || (target.type === 'monster' && target.homeSide !== null);
      if (!target.hp && (!limited || (h.stacks.smallFeasts ?? 0) < frozenValue(h, 'R', 'RMinionMaxStacks'))) {
        if (limited) h.stacks.smallFeasts = (h.stacks.smallFeasts ?? 0) + 1;
        h.stacks.feast = (h.stacks.feast ?? 0) + 1;
        const hp = frozenValue(h, 'R', 'RHealthPerStack');
        h.bonusPermHp += hp;
        refresh(h, w.tick);
        heal(w, h, h, hp);
      }
    }
    return true;
  },
  stats(h) {
    h.stats.attackRange += Math.min(
      frozenValue(h, 'R', 'MaxBonusAttackRange'),
      Math.round(frozenValue(h, 'R', 'AttackRangePerStack') * (h.stacks.feast ?? 0)),
    );
  },
};
const surprise = new WeakSet<CastToken>();
export const fiddlesticks: ChampionHooks = {
  cast(w, h, _slot, _u, t) {
    if (!w.fog.visible(opposite(h.side), h) && w.tick - h.lastCombat > 50) surprise.add(t);
  },
  hit(w, h, u, t) {
    const key = 'terrified_' + h.seatId;
    if ((t.slot === 'Q' || surprise.has(t)) && (u.marks[key]?.expiresTick ?? 0) <= w.tick) {
      flee(w, h, u, Math.round(20 * frozenValue(h, 'Q', 'FearDuration')));
      u.marks[key] = { stacks: 1, maxStacks: 1, sourceSeat: h.seatId, expiresTick: w.tick + 240 };
    }
  },
  primitive({ w, h, p, aim, token, rank, target }) {
    if (token.slot === 'Q' && p.id === 'P04' && target && target.side !== h.side) {
      const feared = (target.marks['terrified_' + h.seatId]?.expiresTick ?? 0) > w.tick;
      const percent = frozenCalculation(h, 'Q', feared ? 'TotalPercentHealthDamageFeared' : 'TotalPercentHealthDamage');
      w.skills.hit(h, target, packet(Math.max(frozenValue(h, 'Q', 'MinimumDamage') * (feared ? 2 : 1), target.hp * percent)), rank, token);
      return true;
    }
    if (token.slot === 'W') {
      if (p.id !== 'P19') return true;
      const ticks = frozenValue(h, 'W', 'DrainDuration') * frozenValue(h, 'W', 'TicksPerSecond');
      const interval = Math.round(20 / frozenValue(h, 'W', 'TicksPerSecond'));
      const start = { ...h.position },
        until = w.tick + ticks * interval;
      h.castLockUntil = until;
      watchChannel(w, h, token, until, true);
      const drain = (n: number) => {
        token.checkChannel?.();
        if (token.cancelled || !h.hp || Math.max(h.stunned, h.silenced, h.airborneUntil, h.suppressed) > w.tick || (!h.lolRules && distance2(h.position, start) > 30 ** 2)) {
          if (h.castLockUntil === until) h.castLockUntil = w.tick;
          return;
        }
        for (const u of w.enemiesIn(h, h.position, p.radius)) {
          if (u.type !== 'hero' && u.type !== 'monster' && u.type !== 'minion') continue;
          const mod = u.type === 'minion'
            ? frozenValue(h, 'W', 'MinionDamageMod')
            : u.type === 'monster'
              ? frozenValue(h, 'W', 'MonsterDamageMod')
              : 1;
          const drain = frozenCalculation(h, 'W', 'DrainDamageCalc') / frozenValue(h, 'W', 'TicksPerSecond');
          const finisher = n === ticks ? (u.maxHp - u.hp) * frozenValue(h, 'W', 'PercentMultiplier') : 0;
          const amount = (drain + (u.type === 'monster' ? Math.min(finisher, frozenValue(h, 'W', 'MonsterMaxDamage')) : finisher)) * mod;
          const dealt = w.skills.hitForDrain(h, u, packet(amount), rank, token);
          const healing = (dealt * frozenValue(h, 'W', 'VampPercentage')) / 100;
          heal(
            w,
            h,
            h,
            healing *
              (u.type === 'minion'
                ? frozenValue(h, 'W', 'MinionHealingMod') / 100
                : u.type === 'monster'
                  ? frozenValue(h, 'W', 'MonsterHealingMod')
                  : 1),
          );
        }
        if (n < ticks) w.later(interval, () => drain(n + 1));
        else h.skills.W.cooldownTicks = Math.round(h.skills.W.cooldownTicks * 0.4);
      };
      w.later(interval, () => drain(1));
      return true;
    }
    if (token.slot !== 'R') return;
    if (p.id === 'P07') {
      const dest = placement(h.position, aim, 800),
        origin = { ...h.position },
        end = w.tick + Math.round(20 * frozenValue(h, 'R', 'ChannelTime'));
      h.castLockUntil = end;
      watchChannel(w, h, token, end, false);
      w.later(end - w.tick, () => {
        if (
          !h.hp ||
          token.cancelled || (!h.lolRules && distance2(origin, h.position) > 30 ** 2) ||
          Math.max(h.stunned, h.silenced, h.airborneUntil) > w.tick ||
          h.castLockUntil < end
        )
          return;
        w.place(h, w.nav.landing(h.position, dest, true));
        const z = h.spec.kit.R.primitives.find((x) => x.id === 'P19');
        if (z) {
          const stop = w.tick + z.durationTicks;
          const pulse = () => {
            if (!h.hp) return;
            for (const u of w.enemiesIn(h, h.position, z.radius)) w.skills.hit(h, u, z.damage, rank, token);
            if (w.tick + z.pulseIntervalTicks < stop) w.later(z.pulseIntervalTicks, pulse);
          };
          pulse();
        }
      });
    }
    return true;
  },
};
const saplings = new WeakSet<Deployable>();
export const maokai: ChampionHooks = {
  cast(w, h) {
    h.hookReady = Math.max(w.tick, h.hookReady - Math.round(20 * frozenValue(h, 'P', 'PassiveCooldownReduction')));
  },
  attack(w, h) {
    if (h.hp < h.maxHp * frozenValue(h, 'P', 'PassiveHealthThreshold') && h.hookReady <= w.tick) {
      heal(w, h, h, frozenCalculation(h, 'P', 'PassiveHealingTotal'));
      h.hookReady = w.tick + Math.round(20 * frozenCalculation(h, 'P', 'PassiveCooldown'));
    }
  },
  primitive(c) {
    const { w, h, token, target, p, rank, aim } = c;
    if (token.slot === 'W' && p.id === 'P07' && target?.type === 'hero') {
      const ticks = Math.max(1, Math.ceil(Math.sqrt(distance2(h.position, target.position)) / (frozenValue(h, 'W', 'DashSpeed') / 20)));
      h.invulnerableUntil = w.tick + ticks;
      h.dash = {
        end: target.position,
        track: target,
        remaining: ticks,
        through: true,
        rank,
        token,
        hit: new Set(),
        landing: () => {
          if (target.hp && w.skills.hit(h, target, p.damage, rank, token))
            hardControl(w, h, target, 'root', Math.round(20 * frozenValue(h, 'W', 'RootDuration')));
        },
      };
      return true;
    }
    if (token.slot === 'W' && p.id === 'P12') return true;
    if (token.slot === 'E') {
      if (first(c)) {
        const d = w.deploy(h, 'shadow', placement(h.position, aim, p.range), 1, Math.round(20 * frozenValue(h, 'E', 'SaplingDuration')));
        d.castSlot = 'E';
        d.damage = Math.round(frozenCalculation(h, 'E', 'TotalDamage'));
        d.charged = w.nav.isBrush(d.position);
        if (d.charged) d.expires = w.tick + Math.round(20 * frozenCalculation(h, 'E', 'EmpoweredSaplingDuration'));
        saplings.add(d);
      }
      return true;
    }
  },
  companion(w, d) {
    if (!saplings.has(d)) return;
    if (w.tick < (d.born ?? 0) + Math.round(20 * frozenValue(d.owner, 'E', 'GrowthDuration'))) return true;
    const target = d.target?.hp && canTargetCamp(w, d, d.target)
      ? d.target
      : w
          .enemiesIn(d.owner, d.position, frozenValue(d.owner, 'E', 'SaplingDetectionRadius'))
          .find((u) => (u.type === 'hero' || u.type === 'minion' || u.type === 'monster') && canTargetCamp(w, d, u));
    if (!target) return true;
    d.target = target;
    if (distance2(d.position, target.position) > (65 + target.radius) ** 2) w.walkUnit(d, target.position, 25);
    else {
      d.hp = 0;
      for (const u of w.enemiesIn(d.owner, d.position, 200)) {
        if (!canTargetCamp(w, d, u)) continue;
        w.damage(d.owner, u, d.damage, 'magic', 'spell');
        slow(
          w,
          u,
          Math.round(20 * frozenValue(d.owner, 'E', 'SlowDuration')),
          Math.round(
            10000 * (d.charged ? frozenCalculation(d.owner, 'E', 'EmpoweredSlowAmount') : frozenValue(d.owner, 'E', 'SlowAmount')),
          ),
        );
        if (d.charged)
          for (let i = 1; i <= 4; i++)
            w.later(i * 10, () => {
              if (u.hp) w.damage(d.owner, u, (frozenCalculation(d.owner, 'E', 'TotalEmpoweredDamage') - d.damage) / 4, 'magic', 'effect');
            });
      }
    }
    return true;
  },
};
interface Snowball {
  start: number;
  direction: Vec2;
  token: CastToken;
  rank: number;
}
interface SnowVolley {
  ends: number;
  salvos: number;
  frosted: Set<Unit>;
}
const volleys = new WeakMap<Hero, SnowVolley>();
const snowballs = new WeakMap<Hero, Snowball>();
function snowImpact(w: RiftWorld, h: Hero, ball: Snowball, pos: Vec2, radius: number, fraction: number) {
  for (const u of w.enemiesIn(h, pos, radius)) {
    w.damage(
      h,
      u,
      frozenCalculation(h, 'W', 'NoImpactSnowballDamage') +
        (frozenCalculation(h, 'W', 'MaximumSnowballDamage') - frozenCalculation(h, 'W', 'NoImpactSnowballDamage')) * fraction,
      'magic',
      'spell',
      false,
      ball.token,
    );
    airborne(
      w,
      u,
      Math.round(20 * (frozenValue(h, 'W', 'BaseKnockupDuration') + frozenValue(h, 'W', 'AdditionalKnockupOverTime') * fraction)),
      h,
    );
  }
}
function roll(w: RiftWorld, h: Hero, release: boolean) {
  const ball = snowballs.get(h);
  if (!ball) return;
  const endRoll = () => {
    snowballs.delete(h);
    h.skills.W.stage = 0;
    delete h.skills.W.recastUntil;
    delete h.skills.W.activeUntil;
  };
  if (!h.hp || channelControlled(h, w.tick)) {
    endRoll();
    return;
  }
  const age = w.tick - ball.start,
    fraction = Math.min(1, age / (20 * frozenValue(h, 'W', 'MaxDamageTime'))),
    radius = Math.round(
      frozenValue(h, 'W', 'MinimumSnowballRadius') +
        (frozenValue(h, 'W', 'MaximumSnowballRadius') - frozenValue(h, 'W', 'MinimumSnowballRadius')) * fraction,
    );
  const input = w.moveIntent(h);
  if (input && (input.x || input.y)) ball.direction = { ...input };
  const length = Math.hypot(ball.direction.x, ball.direction.y) || 1,
    dx = ball.direction.x / length,
    dy = ball.direction.y / length;
  const speed = Math.round(17 + Math.min(20, age * 0.2)),
    nav = w.nav.forSide(h.side);
  function sweep(from: Vec2, step: number) {
    const next = point(from.x + dx * step, from.y + dy * step);
    const wall = !nav.clear(from, next) || !nav.isWalkable(next),
      end = wall ? nav.landing(from, next) : next;
    let contact = Infinity;
    for (const u of w.enemiesIn(h, from, radius + step))
      if (u.type === 'hero' || u.type === 'monster') {
        const time = capsuleEntry(from, end, u.position, u.position, radius + u.radius);
        contact = Math.min(contact, time);
      }
    const pos = Number.isFinite(contact) ? point(from.x + (end.x - from.x) * contact, from.y + (end.y - from.y) * contact) : end;
    return { pos, collision: wall || Number.isFinite(contact) };
  }
  if (release) {
    endRoll();
    let pos = { ...h.position },
      remaining = frozenValue(h, 'W', 'WalkDistanceAfterThrow');
    const field = w.skills.field(h, 'P20', pos, { shape: 'circle', center: pos, radius }, w.tick + Math.ceil(remaining / speed) + 1);
    w.skills.fields.push(field);
    const travel = () => {
      const step = Math.min(speed, remaining),
        result = sweep(pos, step);
      remaining -= step;
      pos = result.pos;
      field.position = pos;
      field.geometry = { shape: 'circle', center: pos, radius };
      if (result.collision || remaining === 0) {
        field.expires = w.tick;
        snowImpact(w, h, ball!, pos, radius, fraction);
      } else w.later(1, travel);
    };
    w.later(1, travel);
    return;
  }
  const result = sweep(h.position, speed);
  w.place(h, result.pos);
  if (result.collision || age >= Math.round(20 * frozenValue(h, 'W', 'MaxDuration'))) {
    endRoll();
    snowImpact(w, h, ball, result.pos, radius, fraction);
  }
}
export const nunu: ChampionHooks = {
  tick(w, h) {
    if (snowballs.has(h)) roll(w, h, false);
  },
  canCast(_w, h, s, u) {
    return s !== 'Q' || (!!u && u.side !== h.side);
  },
  primitive(c) {
    const { w, h, token, p, target, rank } = c;
    if (token.slot === 'E') {
      if (p.id !== 'P01' && p.id !== 'P02') return true;
      delete token.tether;
      const state = h.skills.E;
      let active = volleys.get(h);
      if (!active || active.ends <= w.tick) {
        const duration = Math.round(20 * frozenValue(h, 'E', 'TotalSpellDuration'));
        active = { ends: w.tick + duration, salvos: 0, frosted: new Set() };
        const volley = active;
        volleys.set(h, volley);
        w.later(duration, () => {
          if (volleys.get(h) !== volley) return;
          volleys.delete(h);
          state.stage = 0;
          delete state.recastUntil;
          if (!h.hp) return;
          for (const u of volley.frosted)
            if (u.hp && distance2(h.position, u.position) <= (650 + u.radius) ** 2) {
              if (w.skills.hit(h, u, packet(frozenCalculation(h, 'E', 'TotalRootDamage')), rank, nextImpact(token)))
                hardControl(w, h, u, 'root', Math.round(20 * frozenCalculation(h, 'E', 'RootDuration')));
            }
        });
      }
      const volley = active;
      volley.salvos++;
      state.stage = volley.salvos < 3 ? 1 : 0;
      state.recastUntil = volley.salvos < 3 ? volley.ends : undefined;
      const contacts = new Map<Unit, number>();
      const interval = Math.round(20 * frozenValue(h, 'E', 'DelayBetweenSnowballs'));
      for (let i = 0; i < 3; i++)
        w.later(i * interval, () => {
          if (!h.hp || volleys.get(h) !== volley) return;
          const bolt = nextImpact(token);
          bolt.onImpact = (u) => {
            const count = (contacts.get(u) ?? 0) + 1;
            contacts.set(u, count);
            if (count >= 3) {
              volley.frosted.add(u);
              slow(w, u, Math.round(20 * frozenValue(h, 'E', 'SlowDuration')), Math.round(-10000 * frozenValue(h, 'E', 'SlowAmount')));
            }
          };
          w.skills.launch(h, { ...p, damage: packet(frozenCalculation(h, 'E', 'TotalSnowballDamage')) }, c.aim, rank, bolt);
        });
      return true;
    }
    if (token.slot === 'W' && (p.id === 'P11' || p.id === 'P20')) {
      if (snowballs.has(h)) roll(w, h, true);
      else {
        snowballs.set(h, { start: w.tick, direction: { x: c.aim.x - h.position.x, y: c.aim.y - h.position.y }, token, rank });
        h.skills.W.stage = 1;
        h.skills.W.activeUntil = h.skills.W.recastUntil = w.tick + Math.round(20 * frozenValue(h, 'W', 'MaxDuration')) + 1;
      }
      return true;
    }
    if (token.slot === 'R' && p.id === 'P04') {
      const origin = { ...h.position },
        channelDuration = Math.round(20 * frozenValue(h, 'R', 'ChannelDuration')),
        end = w.tick + channelDuration;
      h.castLockUntil = end;
      watchChannel(w, h, token, end, true);
      shield(w, h, h, frozenCalculation(h, 'R', 'TotalShieldAmount'), Math.round(20 * frozenValue(h, 'R', 'MaxShieldDuration')), 'R');
      const channel = () => {
        token.checkChannel?.();
        const elapsed = channelDuration - (end - w.tick),
          interrupted =
            token.cancelled || !h.hp || channelControlled(h, w.tick) || (!h.lolRules && distance2(origin, h.position) > 40 ** 2);
        if (interrupted || w.tick >= end) {
          if (h.hp)
            for (const u of w.enemiesIn(h, origin, 650))
              w.skills.hit(
                h,
                u,
                p.damage,
                rank,
                token,
                Math.max(
                  frozenCalculation(h, 'R', 'MinDamage') / frozenCalculation(h, 'R', 'MaximumDamage'),
                  (elapsed / channelDuration) ** 2,
                ),
              );
          if (h.castLockUntil === end) h.castLockUntil = w.tick;
          return;
        }
        if (elapsed % 5 === 0)
          for (const u of w.enemiesIn(h, origin, 650))
            slow(
              w,
              u,
              6,
              Math.round(
                -10000 *
                  (frozenValue(h, 'R', 'SlowStartAmount') +
                    ((frozenValue(h, 'R', 'MaxSlowAmount') - frozenValue(h, 'R', 'SlowStartAmount')) * elapsed) / channelDuration),
              ),
            );
        w.later(1, channel);
      };
      channel();
      return true;
    }
    if (token.slot === 'R' && p.id === 'P17') return true;
    if (token.slot === 'Q' && target) {
      if (p.id !== 'P04') return true;
      {
        if (target.type === 'hero') {
          if (!w.skills.hit(h, target, p.damage, rank, token)) return true;
        } else w.damage(h, target, frozenValue(h, 'Q', 'MonsterMinionDamage'), 'true', 'spell', false, token);
        heal(
          w,
          h,
          h,
          frozenCalculation(h, 'Q', target.type === 'hero' ? 'ChampionHealing' : 'MonsterHealing') *
            (h.hp < h.maxHp * frozenValue(h, 'Q', 'LowHealthThreshhold') ? 1 + frozenValue(h, 'Q', 'LowHealthHealingScalar') : 1),
        );
        return true;
      }
    }
  },
  attack(w, h, u) {
    if ((u.type !== 'hero' && u.type !== 'monster') || h.hookReady > w.tick) return;
    h.hookReady = w.tick + Math.round(20 * frozenValue(h, 'P', 'cooldownTime'));
    const duration = Math.round(20 * frozenValue(h, 'P', 'BloodBoilBaseDuration'));
    const moveBonus = Math.round(10000 * frozenValue(h, 'P', 'MSIncrease'));
    h.fast = w.tick + duration;
    h.fastBps = moveBonus;
    h.bonusUntil = w.tick + duration;
    refresh(h, w.tick);
    const a = w.teams[h.side]
      .filter((t) => t !== h && t.hp && distance2(t.position, h.position) <= 1000 ** 2)
      .sort((a, b) => b.stats.attacksPerThousandTicks - a.stats.attacksPerThousandTicks)[0];
    if (a) {
      a.inspired = w.tick + duration;
      a.fast = w.tick + duration;
      a.fastBps = moveBonus;
      refresh(a, w.tick);
    }
  },
};
const clouds = new WeakMap<Hero, { p: Vec2; until: number }[]>();
export const singed: ChampionHooks = {
  cast(w, h, s) {
    if (s === 'Q') h.stacks.poisonTrail = h.stacks.poisonTrail ? 0 : 1;
    if (s === 'R') {
      h.stacks.insanityUntil = w.tick + Math.round(20 * frozenValue(h, 'R', 'Duration'));
      refresh(h, w.tick);
    }
  },
  primitive({ token, p }) {
    if ((token.slot === 'Q' && p.id === 'P19') || token.slot === 'R') return true;
  },
  stats(h, t) {
    if ((h.stacks.insanityUntil ?? 0) > t) {
      const n = frozenValue(h, 'R', 'StatAmount');
      for (const k of ['armor', 'magicResist', 'abilityPower'] as const) h.stats[k] += n;
      h.stats.moveSpeed += Math.round(n / 2);
    }
  },
  tick(w, h) {
    if (w.tick % 5) return;
    const trail = (clouds.get(h) ?? []).filter((x) => x.until > w.tick);
    if (h.hp && h.stacks.poisonTrail) {
      if (h.mana < 3) h.stacks.poisonTrail = 0;
      else {
        h.mana -= 3;
        if (!trail.some((v) => distance2(v.p, h.position) < 40 ** 2 && v.until > w.tick + 40))
          trail.push({ p: { ...h.position }, until: w.tick + Math.round(20 * frozenValue(h, 'Q', 'CloudDuration')) });
      }
    }
    clouds.set(h, trail);
    const units = new Set<Unit>();
    for (const c of trail) for (const u of w.enemiesIn(h, c.p, 130)) units.add(u);
    for (const u of units) {
      const key = 'singed_poison_' + h.seatId,
        old = u.marks[key];
      if (old && old.expiresTick > w.tick) {
        old.expiresTick = w.tick + Math.round(20 * frozenValue(h, 'Q', 'PoisonDuration'));
        continue;
      }
      const m = {
        stacks: 1,
        maxStacks: 1,
        sourceSeat: h.seatId,
        expiresTick: w.tick + Math.round(20 * frozenValue(h, 'Q', 'PoisonDuration')),
      };
      u.marks[key] = m;
      const tick = () => {
        if (!u.hp || u.marks[key] !== m || w.tick >= m.expiresTick) return;
        w.damage(h, u, frozenCalculation(h, 'Q', 'DamagePerSecond') / frozenValue(h, 'Q', 'TicksPerSecond'), 'magic', 'effect');
        if (u.type === 'hero' && (h.stacks.insanityUntil ?? 0) > w.tick) u.grievous = w.tick + 20;
        w.later(5, tick);
      };
      tick();
    }
    if (w.tick % 10 === 0)
      for (const a of w.heroList)
        if (
          a !== h &&
          a.hp &&
          distance2(a.position, h.position) <= frozenValue(h, 'P', 'TriggerArea') ** 2 &&
          (h.stacks['draft_' + a.index] ?? 0) <= w.tick
        ) {
          h.stacks['draft_' + a.index] = w.tick + Math.round(20 * frozenValue(h, 'P', 'PerTargetCD'));
          h.fast = w.tick + 40;
          h.fastBps = Math.round(10000 * frozenValue(h, 'P', 'MSPercent'));
        }
  },
  death(_w, h) {
    h.stacks.poisonTrail = 0;
    h.stacks.insanityUntil = 0;
  },
};
const teemoWorlds = new WeakMap<Hero, RiftWorld>();
function interruptCamouflage(w: RiftWorld, h: Hero) {
  h.stacks.camoAt = w.tick + Math.round(20 * frozenValue(h, 'P', 'StealthCooldownDuration'));
  if (h.stealth > w.tick) {
    h.stealth = 0;
    h.inspired = w.tick + Math.round(20 * frozenValue(h, 'P', 'AttackSpeedDuration'));
    refresh(h, w.tick);
  }
}
export const teemo: ChampionHooks = {
  init(w, h) {
    teemoWorlds.set(h, w);
  },
  moved(h, distance) {
    const w = teemoWorlds.get(h);
    if (w && distance > 0 && !w.nav.isBrush(h.position)) interruptCamouflage(w, h);
  },
  homingP01: true,
  canCast(_w, _h, s) {
    return s !== 'E';
  },
  tick(w, h) {
    if (!h.hp) return;
    if (h.lastAttack === w.tick || h.lastDamage === w.tick || h.lastCast?.tick === w.tick) {
      interruptCamouflage(w, h);
      return;
    }
    if (w.tick >= (h.stacks.camoAt ?? 30)) h.stealth = Math.max(h.stealth, w.tick + 2);
  },
  attack(w, h, u) {
    const rank = h.skills.E.rank;
    if (!rank || u.type === 'structure') return;
    w.damage(
      h,
      u,
      frozenCalculation(h, 'E', 'ImpactCalculatedDamage') * (u.type === 'monster' ? frozenValue(h, 'E', 'MonsterMod') : 1),
      'magic',
      'effect',
    );
    const key = 'toxic_shot_' + h.seatId,
      m = { stacks: 1, maxStacks: 1, sourceSeat: h.seatId, expiresTick: w.tick + 80 };
    u.marks[key] = m;
    const tick = () => {
      if (!u.hp || u.marks[key] !== m) return;
      w.damage(
        h,
        u,
        frozenCalculation(h, 'E', 'TickCalculatedDamage') * (u.type === 'monster' ? frozenValue(h, 'E', 'MonsterMod') : 1),
        'magic',
        'effect',
      );
      if (w.tick < m.expiresTick) w.later(20, tick);
    };
    w.later(20, tick);
  },
  primitive(c) {
    const { w, h, p, token, aim } = c;
    if (token.slot !== 'R') return;
    if (first(c)) {
      let pos = placement(h.position, aim, p.range || 600);
      const prior = w.deployables.find(
        (d) => d.hp && d.variant === 'toxic_mushroom' && d.owner === h && distance2(d.position, pos) <= 90 ** 2,
      );
      if (prior)
        pos = w.nav.landing(
          pos,
          toward(h.position, pos, Math.sqrt(distance2(h.position, pos)) + frozenValue(h, 'R', 'MaxBounceDistance')),
          true,
        );
      const d = w.deploy(
        h,
        'trap',
        pos,
        3,
        Math.round(1200 * frozenValue(h, 'R', 'MushroomDuration')),
        'toxic_mushroom',
        frozenValue(h, 'R', 'ExplosionRadius'),
      );
      d.castSlot = 'R';
      d.range = frozenValue(h, 'R', 'TriggerRadius');
      d.visionRadius = frozenValue(h, 'R', 'VisionRadius');
      d.damage = Math.round(frozenCalculation(h, 'R', 'TotalDamage'));
      d.receiveHit = (_world, src, _amount, kind) => {
        if (src?.side === d.side || kind !== 'attack') return 0;
        d.hp = Math.max(0, d.hp - 1);
        return 1;
      };
    }
    return true;
  },
  companion(w, d) {
    if (d.variant !== 'toxic_mushroom') return;
    if (
      w.tick < (d.born ?? 0) + Math.round(20 * frozenValue(d.owner, 'R', 'ArmTime')) ||
      !w.enemiesIn(d.owner, d.position, d.range).some((u) => u.type === 'hero' || u.type === 'minion' || u.type === 'monster')
    )
      return true;
    d.hp = 0;
    for (const u of w.enemiesIn(d.owner, d.position, frozenValue(d.owner, 'R', 'ExplosionRadius'))) {
      if (u.type === 'ward' || u.type === 'summon') continue;
      slow(w, u, Math.round(20 * frozenValue(d.owner, 'R', 'DebuffDuration')), Math.round(100 * frozenValue(d.owner, 'R', 'SlowAmount')));
      const key = 'noxious_trap_' + d.owner.seatId;
      const mark = { stacks: 1, maxStacks: 1, sourceSeat: d.owner.seatId, expiresTick: w.tick + 80 };
      u.marks[key] = mark;
      for (let i = 0; i < 4; i++)
        w.later(i * 20, () => {
          if (u.hp && u.marks[key] === mark) w.damage(d.owner, u, d.damage / 4, 'magic', 'spell');
        });
    }
    return true;
  },
};
