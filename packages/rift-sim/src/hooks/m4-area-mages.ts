import { channelControlled } from './channel.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import type { Vec2 } from '@arena/protocol';
import { heal, slow as applySlow } from '../combat.js';
import { closeRecast, setMark } from '../advanced.js';
import { airborne, forceMove } from '../displacement.js';
import type { CastToken, Hero, Unit } from '../entities.js';
import { nextImpact, opposite, skillPower } from '../entities.js';
import { distance2, toward } from '../navigation.js';
import { hardControl } from '../s16-mechanics.js';
import type { RiftWorld } from '../world.js';
import { line, packet, placement, slow } from './m4-a-effects.js';
import type { ChampionHooks } from './types.js';

export function flee(w: RiftWorld, h: Hero, u: Unit, ticks: number) {
  if (u.type === 'hero') {
    hardControl(w, h, u, 'fear', ticks);
    return;
  }
  hardControl(w, h, u, 'stun', ticks);
  if (u.stunned > w.tick)
    forceMove(w, h, u, toward(h.position, u.position, Math.sqrt(distance2(h.position, u.position)) + ticks * 7), ticks);
}
const massPulses = new WeakMap<CastToken, Map<Unit, number>>();
interface StarBreath {
  token: CastToken;
  start: number;
  origin: Vec2;
  aim: Vec2;
  previous?: Unit;
}
const breaths = new WeakMap<Hero, StarBreath>();
function stopBreath(w: RiftWorld, h: Hero) {
  breaths.delete(h);
  h.skills.Q.stage = 0;
  delete h.skills.Q.recastUntil;
  delete h.skills.Q.activeUntil;
  h.castLockUntil = w.tick;
  h.skills.Q.cooldownTicks = h.spec.kit.Q.cooldownTicksByRank[4]!;
}
export const aurelionSol: ChampionHooks = {
  cast(w, h, slot, _target, token, aim) {
    if (slot !== 'Q' || h.skills.Q.rank !== 5) return;
    if (breaths.has(h)) {
      stopBreath(w, h);
      w.later(1, () => {
        if (!breaths.has(h)) h.castLockUntil = w.tick;
      });
      return;
    }
    breaths.set(h, { token, start: w.tick, aim: { ...aim }, origin: { ...h.position } });
    h.skills.Q.stage = 1;
    h.skills.Q.recastUntil = h.skills.Q.activeUntil = Number.MAX_SAFE_INTEGER;
  },
  death(w, h) {
    if (breaths.has(h)) stopBreath(w, h);
  },
  tick(w, h) {
    const breath = breaths.get(h);
    if (!breath) return;
    const elapsed = w.tick - breath.start;
    if (
      !h.hp ||
      channelControlled(h, w.tick) ||
      (elapsed > 0 && !h.dash && w.moveIntent(h))
    ) {
      stopBreath(w, h);
      return;
    }
    if (elapsed <= 0 || elapsed % 5) return;
    if (elapsed % 20 === 0) {
      const cost = frozenValue(h, 'Q', 'ManaCostPerSecond');
      if (h.mana < cost) {
        stopBreath(w, h);
        return;
      }
      h.mana -= cost;
    }
    const p = h.spec.kit.Q.primitives[0];
    if (p?.id !== 'P02') return;
    const endpoint = toward(
      h.position,
      breath.aim,
      frozenCalculation(h, 'Q', 'LevelBasedRangeScaling') + Math.round((h.stacks.stardust ?? 0) * frozenValue(h, 'Q', 'DistancePerMass')),
    );
    const target = line(w, h, h.position, endpoint, p.width / 2).find((u) => u.type !== 'ward' && u.type !== 'summon');
    if (target !== breath.previous) {
      massPulses.delete(breath.token);
      breath.previous = target;
    }
    if (!target) return;
    w.skills.hit(h, target, p.damage, 5, breath.token);
    for (const u of w.enemiesIn(h, target.position, 80))
      if (u !== target) w.damage(h, u, skillPower(h, p.damage, 5, u) * frozenValue(h, 'Q', 'AOEModifier'), 'magic', 'effect');
  },
  championDeath(w, h, _u, killer, assists) {
    if ((killer === h || assists.includes(h.seatId)) && w.tick - h.lastCombat <= 20 * frozenValue(h, 'W', 'ResetWindow'))
      h.skills.W.cooldownTicks = Math.round(h.skills.W.cooldownTicks * frozenValue(h, 'W', 'TakedownCooldownMultiplier'));
  },
  hit(w, h, u, t) {
    if (u.type !== 'hero' || !t.slot) return;
    const times = massPulses.get(t.credit ?? t) ?? new Map<Unit, number>();
    massPulses.set(t.credit ?? t, times);
    const prior = times.get(u);
    if (t.slot === 'Q' || t.slot === 'E') {
      if (prior === undefined && t.slot === 'Q') {
        times.set(u, w.tick);
        return;
      }
      if (prior !== undefined && w.tick - prior < 20) return;
    } else if (t.slot !== 'R' || prior !== undefined) return;
    times.set(u, w.tick);
    h.stacks.stardust =
      (h.stacks.stardust ?? 0) +
      (t.slot === 'Q'
        ? frozenValue(h, 'Q', 'QMassStolen')
        : t.slot === 'R'
          ? frozenValue(h, 'R', 'MassStolen')
          : frozenValue(h, 'E', 'ChampionMassPerSecond'));
    if (t.slot === 'Q') {
      w.damage(h, u, frozenCalculation(h, 'Q', 'BurstDamage'), 'magic', 'effect');
      if (u.hp) w.damage(h, u, u.maxHp * (h.stacks.stardust * frozenValue(h, 'Q', 'QMaxHealthTrueDamagePerStack')), 'true', 'effect');
    }
  },
  primitive({ w, h, p, token, aim, rank }) {
    if (token.slot === 'Q' && rank === 5) return true;
    const mass = h.stacks.stardust ?? 0;
    if (token.slot === 'W' && p.id === 'P07') {
      const end = placement(
        h.position,
        aim,
        Math.round(frozenValue(h, 'W', 'OverrideECastRange') + mass * frozenValue(h, 'W', 'DistancePerMass')),
      );
      h.dash = {
        end,
        remaining: Math.max(1, Math.ceil(Math.sqrt(distance2(h.position, end)) / 35)),
        through: true,
        rank,
        token,
        hit: new Set(),
      };
      return true;
    }
    if (token.slot === 'Q' && p.id === 'P02' && mass > 0) {
      w.skills.launch(
        h,
        p,
        aim,
        rank,
        token,
        Math.round(frozenCalculation(h, 'Q', 'LevelBasedRangeScaling') + mass * frozenValue(h, 'Q', 'DistancePerMass')),
      );
      return true;
    }
    if (token.slot === 'E' && p.id === 'P19') {
      const center = placement(h.position, aim, p.range),
        end = w.tick + p.durationTicks;
      const radius = Math.round(Math.sqrt(p.radius ** 2 + (mass * frozenValue(h, 'E', 'OuterRadiusAreaPerStack')) / Math.PI));
      const pulse = () => {
        for (const u of w.enemiesIn(h, center, radius)) {
          const inner = Math.sqrt(
            frozenValue(h, 'E', 'StartingInnerRadius') ** 2 + (mass * frozenValue(h, 'E', 'InnerRadiusAreaPerStack')) / Math.PI,
          );
          if (
            u.hp / u.maxHp <
              (frozenValue(h, 'E', 'BaseExecutionThreshold') + frozenValue(h, 'E', 'ExecutionGrowthPerBreakpoint') * mass) / 100 &&
            distance2(u.position, center) <= inner ** 2
          )
            w.damage(h, u, u.hp + 1, 'true', 'execute');
          else {
            w.skills.hit(h, u, p.damage, rank, token);
            if (u.hp) w.place(u, w.nav.landing(u.position, placement(u.position, center, u.type === 'hero' ? 38 : 75)));
          }
          if (!u.hp) h.stacks.stardust = (h.stacks.stardust ?? 0) + (u.type === 'hero' || u.type === 'monster' ? 3 : 1);
        }
        if (w.tick + 5 < end) w.later(5, pulse);
      };
      pulse();
      return true;
    }
    if (token.slot === 'R' && p.id === 'P04') {
      const upgraded = mass - (h.stacks.lastSkies ?? 0) >= frozenValue(h, 'R', 'CalamityStacks');
      if (upgraded) h.stacks.lastSkies = mass;
      const radius =
        Math.round(Math.sqrt(p.radius ** 2 + (mass * frozenValue(h, 'R', 'AreaPerPassiveStack')) / Math.PI)) *
        (upgraded ? frozenValue(h, 'R', 'CalamitySizeBonus') : 1);
      const center = placement(h.position, aim, p.range);
      w.later(p.detonationTicks, () => {
        for (const u of w.enemiesIn(h, center, upgraded ? radius + 500 : radius)) {
          const inner = distance2(u.position, center) <= (radius + u.radius) ** 2;
          if (
            w.skills.hit(
              h,
              u,
              p.damage,
              rank,
              token,
              upgraded ? (inner ? frozenValue(h, 'R', 'R2DamageRatio') : frozenValue(h, 'R', 'ShockwaveDamageRatio')) : 1,
            )
          ) {
            if (inner) {
              if (upgraded) airborne(w, u, 25, h);
              else hardControl(w, h, u, 'stun', 20);
            } else slow(w, u, 20, 5000);
          }
        }
      });
      return true;
    }
  },
};
const realms = new WeakMap<Hero, { center: Vec2; until: number }>();
const hexes = new WeakMap<Hero, Set<Unit>>();
export const aurora: ChampionHooks = {
  canCast(_w, h, slot) {
    return slot !== 'Q' || !h.skills.Q.stage || !!hexes.get(h)?.size;
  },
  tick(w, h) {
    const realm = realms.get(h);
    if (!realm) return;
    if (realm.until <= w.tick || !h.hp) {
      realms.delete(h);
      return;
    }
    if (distance2(h.position, realm.center) > 680 ** 2) w.place(h, w.nav.landing(h.position, toward(realm.center, h.position, -620), true));
    for (const u of w.teams[opposite(h.side)])
      if (u.hp && distance2(realm.center, u.position) >= 630 ** 2 && distance2(realm.center, u.position) <= 730 ** 2) slow(w, u, 20, 5000);
  },
  cast(w, h, slot, _u, t, aim) {
    if (slot === 'R')
      realms.set(h, {
        center: placement(h.position, aim, frozenValue(h, 'R', 'JumpMaxDistance')),
        until: w.tick + Math.round(20 * frozenValue(h, 'R', 'AreaDuration')),
      });
    if (slot !== 'Q') return;
    if (t.stage) {
      const p = h.spec.kit.Q.primitives.find((p) => p.id === 'P02');
      const counts = new Set<Unit>();
      for (const u of hexes.get(h) ?? []) {
        const mark = u.marks.twofold_hex;
        if (!u.hp || !mark || mark.sourceSeat !== h.seatId || mark.expiresTick <= w.tick || !p) continue;
        delete u.marks.twofold_hex;
        const rank = h.skills.Q.rank;
        const bolt = w.skills.launch(
          h,
          { ...p, damage: packet(frozenCalculation(h, 'Q', '{f7c018c7}')), damageFalloffBps: 0 },
          h.position,
          rank,
          t,
          Math.ceil(Math.sqrt(distance2(u.position, h.position))),
          undefined,
          { ...u.position },
        );
        bolt.impactPower = (v) => {
          const scale =
            (1 + frozenValue(h, 'Q', 'MissingHealthPercentMod') * (1 - v.hp / v.maxHp)) *
            (counts.has(v) ? frozenValue(h, 'Q', 'DamageReduction') : 1);
          counts.add(v);
          return scale;
        };
        // Aim each segment toward Aurora's current position, including after she jumps.
        const track = () => {
          if (!w.skills.missiles.includes(bolt)) return;
          const dx = h.position.x - bolt.position.x,
            dy = h.position.y - bolt.position.y,
            length = Math.hypot(dx, dy);
          bolt.dx = dx / (length || 1);
          bolt.dy = dy / (length || 1);
          bolt.range = bolt.distance + Math.max(1, Math.ceil(length));
          if (length > bolt.speed) w.later(1, track);
        };
        track();
      }
      hexes.delete(h);
      h.skills.Q.stage = 0;
      delete h.skills.Q.recastUntil;
    } else {
      hexes.set(h, new Set());
      h.skills.Q.stage = 1;
      h.skills.Q.recastUntil = w.tick + Math.round(20 * frozenValue(h, 'Q', 'MarkDuration'));
      const casts = hexes.get(h);
      w.later(Math.round(20 * frozenValue(h, 'Q', 'MarkDuration')), () => {
        if (hexes.get(h) === casts) {
          hexes.delete(h);
          h.skills.Q.stage = 0;
        }
      });
    }
  },
  primitive({ token, p }) {
    if (!token.slot && p.id === 'P22') return true;
    if (token.slot === 'Q' && (p.id === 'P30' || token.stage)) return true;
  },
  hit(w, h, u, t) {
    if (t.slot === 'Q' && !t.stage) {
      hexes.get(h)?.add(u);
      u.marks.twofold_hex = {
        stacks: 1,
        maxStacks: 1,
        sourceSeat: h.seatId,
        expiresTick: w.tick + Math.round(20 * frozenValue(h, 'Q', 'MarkDuration')),
      };
    }
    if (t.slot === 'E')
      slow(w, u, Math.round(20 * frozenValue(h, 'E', 'SlowDuration')), Math.round(-10000 * frozenValue(h, 'E', 'SlowPercent')));
  },
  outgoingDamage(w, h, u, _n, kind) {
    if ((kind !== 'attack' && kind !== 'spell') || u.type === 'structure') return;
    const key = 'abjuration_' + h.seatId,
      m = u.marks[key],
      n = (m && m.expiresTick > w.tick ? m.stacks : 0) + 1;
    if (n === 3) {
      delete u.marks[key];
      h.stacks.spirits = (h.stacks.spirits ?? 0) + 1;
      h.fast = w.tick + Math.round(20 * frozenValue(h, 'P', 'SpiritModeDuration'));
      h.fastBps = Math.round(
        10000 * (frozenCalculation(h, 'P', 'MoveSpeedCalc') + h.stacks.spirits * frozenCalculation(h, 'P', 'BonusMSCalc')),
      );
      w.damage(
        h,
        u,
        Math.min(
          u.type === 'monster' ? frozenValue(h, 'P', 'MonsterMaxDamage') : Infinity,
          u.maxHp * frozenCalculation(h, 'P', 'ProcDamage'),
        ),
        'magic',
        'effect',
      );
      const duration = Math.round(frozenValue(h, 'P', 'SpiritModeDuration'));
      for (let i = 0; i < duration; i++)
        w.later(i * 20, () => {
          if (h.hp) heal(w, h, h, frozenCalculation(h, 'P', 'HealCalc'));
        });
    } else u.marks[key] = { stacks: n, maxStacks: 3, sourceSeat: h.seatId, expiresTick: w.tick + 80 };
  },
  championDeath(_w, h, _victim, killer, assists) {
    if (killer === h || assists.includes(h.seatId)) h.skills.W.cooldownTicks = 0;
  },
};
function blaze(w: RiftWorld, h: Hero, u: Unit) {
  if (!u.hp || u.type === 'structure') return;
  const key = 'ablaze_' + h.seatId,
    old = u.marks[key],
    stacks = Math.min(3, 1 + (old && old.expiresTick > w.tick ? old.stacks : 0));
  const mark = { stacks, maxStacks: 3, sourceSeat: h.seatId, expiresTick: w.tick + 80 };
  u.marks[key] = mark;
  function burn() {
    if (!u.hp || u.marks[key] !== mark) return;
    w.damage(h, u, (u.maxHp * frozenValue(h, 'P', 'PercentHealthDamage') * stacks) / 400, 'magic', 'effect');
    if (w.tick < mark.expiresTick) w.later(20, burn);
  }
  w.later(20, burn);
  const blastKey = 'conflagration_' + h.seatId;
  if (stacks === 3 && (u.type === 'hero' || u.type === 'monster') && (u.marks[blastKey]?.expiresTick ?? 0) <= w.tick) {
    u.marks[blastKey] = { stacks: 1, maxStacks: 1, expiresTick: w.tick + 100, sourceSeat: h.seatId };
    w.later(40, () => {
      for (const v of w.enemiesIn(h, u.position, 300)) {
        w.damage(h, v, v.maxHp * frozenCalculation(h, 'P', 'ExplosionDamage'), 'magic', 'effect');
        if (v !== u) blaze(w, h, v);
      }
    });
  }
}
export const brand: ChampionHooks = {
  primitive({ token, p }) {
    if (!token.slot && p.id === 'P22') return true;
  },
  hit(w, h, u, t) {
    const burning = (u.marks['ablaze_' + h.seatId]?.expiresTick ?? 0) > w.tick;
    if (burning && t.slot === 'Q') hardControl(w, h, u, 'stun', Math.round(20 * frozenValue(h, 'Q', 'StunDuration')));
    if (burning && t.slot === 'W')
      w.damage(h, u, frozenCalculation(h, 'W', 'EmpoweredDamage') - frozenCalculation(h, 'W', 'TotalDamage'), 'magic', 'effect');
    blaze(w, h, u);
    if (t.slot === 'R' && !t.firstTarget) {
      t.firstTarget = u;
      const p = h.spec.kit.R.primitives[0];
      if (p?.id !== 'P01') return;
      const bounce = (last: Unit, left: number) => {
        const options = w.enemiesIn(h, last.position, 550).filter((v) => v !== last && v.hp);
        const next =
          options.find((v) => v.type === 'hero') ??
          options[0] ??
          (last !== h && distance2(last.position, h.position) <= 550 ** 2 ? h : null);
        if (!next) return;
        if (next !== h) {
          w.skills.hit(h, next, p.damage, h.skills.R.rank, t);
          slow(w, next, Math.round(20 * frozenValue(h, 'R', 'SlowDuration')), Math.round(100 * frozenValue(h, 'R', 'SlowAmount')));
        }
        if (left > 1) w.later(5, () => bounce(next, left - 1));
      };
      w.later(5, () => bounce(u, 4));
    }
  },
  kill(w, h, u) {
    if ((u.marks['ablaze_' + h.seatId]?.expiresTick ?? 0) > w.tick)
      h.mana = Math.min(h.maxMana, h.mana + Math.round(frozenCalculation(h, 'P', 'ManaRestore')));
  },
};
const riftStacks = new WeakMap<CastToken, number>();
export const kassadin: ChampionHooks = {
  incomingMultiplier(_w, h, _source, _hit, type) {
    return type === 'magic' ? Math.round(10000 * (1 - frozenValue(h, 'P', 'DamageReductionPercent'))) : 10000;
  },
  primitive({ w, h, p, aim, token }) {
    if (token.slot === 'R' && p.id === 'P07') {
      w.place(h, w.nav.landing(h.position, placement(h.position, aim, p.range), true));
      return true;
    }
  },
  canCast(w, h, slot) {
    const n = (h.stacks.riftUntil ?? 0) > w.tick ? (h.stacks.riftwalk ?? 0) : 0;
    return slot !== 'R' || h.mana >= frozenValue(h, 'R', 'RBaseCost') * 2 ** n;
  },
  cast(w, h, slot, _u, t) {
    if (slot === 'R') {
      const n = (h.stacks.riftUntil ?? 0) > w.tick ? (h.stacks.riftwalk ?? 0) : 0;
      h.mana = Math.max(0, h.mana - frozenValue(h, 'R', 'RBaseCost') * (2 ** n - 1));
      riftStacks.set(t, n);
      h.stacks.riftwalk = Math.min(frozenValue(h, 'R', 'MaxStacks'), n + 1);
      h.stacks.riftUntil = w.tick + Math.round(20 * frozenValue(h, 'R', 'RStackDuration'));
    }
    if (slot === 'W') h.stacks.netherBlade = w.tick + 100;
  },
  hit(w, h, u, t) {
    const n = riftStacks.get(t) ?? 0;
    if (t.slot === 'R' && n) w.damage(h, u, n * frozenCalculation(h, 'R', 'BonusDamage'), 'magic', 'effect');
  },
  attack(w, h, u) {
    if (!h.skills.W.rank) return;
    w.damage(h, u, frozenCalculation(h, 'W', 'OnHitDamage'), 'magic', 'effect');
    if ((h.stacks.netherBlade ?? 0) > w.tick) {
      h.stacks.netherBlade = 0;
      h.mana = Math.min(
        h.maxMana,
        h.mana +
          Math.round(
            (h.maxMana - h.mana) * (frozenValue(h, 'W', u.type === 'hero' ? 'ChampionMissingManaRatio' : 'MissingManaRatio') / 100),
          ),
      );
    }
  },
};
const worked = new WeakMap<Hero, { center: Vec2; until: number }[]>(),
  boulders = new WeakSet<CastToken>();
export const taliyah: ChampionHooks = {
  moveSpeed(w, h) {
    if (w.tick - h.lastCombat < 40) return 0;
    const { x, y } = h.position;
    return [
      [100, 0],
      [-100, 0],
      [0, 100],
      [0, -100],
    ].some(([dx, dy]) => !w.nav.isWalkable({ x: x + dx!, y: y + dy! }))
      ? Math.round(h.stats.moveSpeed * frozenCalculation(h, 'P', 'TotalMS'))
      : 0;
  },
  cast(w, h, slot, _u, token) {
    if (slot !== 'Q') return;
    const fields = (worked.get(h) ?? []).filter((f) => f.until > w.tick);
    const found = fields.find((f) => distance2(h.position, f.center) <= 400 ** 2);
    if (found) {
      boulders.add(token);
      fields.splice(fields.indexOf(found), 1);
      h.skills.Q.cooldownTicks = Math.max(
        Math.round(20 * frozenValue(h, 'Q', 'MinimumWorkedGroundCD')),
        Math.round(h.skills.Q.cooldownTicks * frozenValue(h, 'Q', 'WorkedGroundCDR')),
      );
      h.mana = Math.min(
        h.maxMana,
        h.mana + Math.max(0, h.spec.kit.Q.manaCostByRank[h.skills.Q.rank - 1]! - frozenValue(h, 'Q', 'BigRockManaCost')),
      );
    } else fields.push({ center: { ...h.position }, until: w.tick + Math.round(20 * frozenValue(h, 'Q', 'GroundExhaustDuration')) });
    worked.set(h, fields);
  },
  primitive({ w, h, p, aim, rank, token }) {
    if (token.slot === 'E' && p.id === 'P19') {
      const center = placement(h.position, aim, p.range),
        stop = w.tick + p.durationTicks,
        stunned = new Set<Unit>();
      function sense() {
        for (const u of w.enemiesIn(h, center, p.radius)) {
          if (stunned.has(u) || (!u.forcedMove && !(u.type === 'hero' && u.dash))) continue;
          stunned.add(u);
          hardControl(w, h, u, 'stun', Math.round(20 * frozenValue(h, 'E', 'StunDuration')));
          w.damage(h, u, frozenCalculation(h, 'E', 'DetonationDamage'), 'magic', 'effect');
        }
        if (w.tick + 2 < stop) w.later(2, sense);
      }
      for (const u of w.enemiesIn(h, center, p.radius)) w.skills.hit(h, u, packet(frozenCalculation(h, 'E', 'ScatterDamage')), rank, token);
      sense();
      return true;
    }
    if (!boulders.has(token.credit ?? token) || p.id !== 'P01') return;
    if (p === h.spec.kit.Q.primitives[0]) w.skills.launch(h, p, aim, rank, token).power = frozenValue(h, 'Q', 'BigRockDamageMult');
    return true;
  },
  hit(w, h, u, t) {
    if (boulders.has(t.credit ?? t))
      slow(w, u, Math.round(20 * frozenValue(h, 'Q', 'SlowDuration')), Math.round(10000 * frozenValue(h, 'Q', 'SlowPercent')));
  },
};
const doom = new WeakSet<CastToken>();

function resetShadowSurge(w: RiftWorld, h: Hero) {
  if (!h.hp || !h.skills.R.cooldownTicks) return;
  const ready = w.tick + h.skills.R.cooldownTicks;
  closeRecast(h, 'R');
  h.skills.R.cooldownTicks = 0;
  setMark(w, h, h, 'shadow_surge_reset', 1, 1, Math.round(20 * frozenValue(h, 'R', 'ResetWindow')), ready,
    current => { if (current) h.skills.R.cooldownTicks = Math.max(0, ready - w.tick); });
}

function refundDoom(w: RiftWorld, h: Hero, u: Unit) {
  const share = frozenValue(h, 'P', u.type === 'hero' ? 'GloomCDChamp' : 'GloomCDNonChamp');
  h.stacks.doomReady = Math.max(w.tick, (h.stacks.doomReady ?? 0) - Math.round(20 * frozenCalculation(h, 'P', 'DoomCD') * share));
}

function consumeGloom(w: RiftWorld, h: Hero, u: Unit) {
  const m = u.marks.gloom;
  if (!m || m.sourceSeat !== h.seatId || m.expiresTick <= w.tick) return;
  delete u.marks.gloom;
  w.damage(h, u, frozenCalculation(h, 'P', 'GloomProcCalc'), 'magic', 'effect');
  refundDoom(w, h, u);
}

export const vex: ChampionHooks = {
  cast(w, h, s, _u, t) {
    if (s === 'R' && !t.stage) delete h.marks.shadow_surge_reset;
    if (s !== 'R' && (h.stacks.doomReady ?? 0) <= w.tick) {
      doom.add(t);
      h.stacks.doomReady = w.tick + Math.round(20 * frozenCalculation(h, 'P', 'DoomCD'));
    }
  },
  primitive({ w, h, p, aim, origin, rank, token }) {
    if (!h.lolRules) return;
    if (token.slot === 'Q' && p.id === 'P02') {
      const bolt = w.skills.launch(h, { ...p, width: 360 }, aim, rank, token);
      bolt.onTravel = () => {
        if (bolt.distance < 500) return;
        bolt.p = p;
        bolt.speed = 160;
        if (bolt.geometry.shape === 'line') bolt.geometry = { ...bolt.geometry, width: p.width };
        bolt.onTravel = undefined;
      };
      return true;
    }
    if (token.slot === 'E' && p.id === 'P04' && p === h.spec.kit.E.primitives[0]) {
      const travel = Math.max(1, Math.ceil(Math.min(p.range, Math.sqrt(distance2(origin, aim))) / 65));
      const radius = Math.min(frozenValue(h, 'E', 'MaxRadius'), frozenValue(h, 'E', 'StartingRadius') +
        Math.round(travel * frozenValue(h, 'E', 'RadiusGrowthRate')));
      w.skills.apply(h, { ...p, radius, detonationTicks: travel }, aim, null, rank, token);
      return true;
    }
    if (token.slot === 'R' && p.id === 'P01') {
      const range = h.spec.kit.R.castRangeByRank?.[rank - 1] ?? p.range;
      const shadow = w.skills.launch(h, p, aim, rank, token, range);
      shadow.onContact = u => {
        if (u.type !== 'hero') {
          w.skills.hit(h, u, p.damage, rank, nextImpact(token));
          return 'pierce';
        }
        w.skills.hit(h, u, p.damage, rank, token);
        return 'stop';
      };
      return true;
    }
  },
  attackImpact: consumeGloom,
  hit(w, h, u, t) {
    if (doom.has(t)) flee(w, h, u, Math.round(20 * frozenCalculation(h, 'P', 'FearDuration')));
    if (t.slot === 'Q' || t.slot === 'W') consumeGloom(w, h, u);
    if (t.slot === 'E') {
      if (!u.hp) { refundDoom(w, h, u); return; }
      applySlow(w, u, Math.round(10000 * frozenValue(h, 'E', 'SlowAmount', t.rank)), Math.round(20 * frozenValue(h, 'E', 'SlowDuration')), h);
      setMark(w, h, u, 'gloom', 1, 1, Math.round(20 * frozenValue(h, 'P', 'GloomDuration')));
    }
    if (t.slot === 'R' && u.type === 'hero') {
      if (!u.hp) resetShadowSurge(w, h);
      else setMark(w, h, u, 'shadow_surge', 1, 1, Math.round(20 * frozenValue(h, 'R', 'TakedownWindow')));
    }
  },
  tick(w, h) {
    if (w.tick % 2) return;
    for (const u of w.teams[opposite(h.side)])
      if (u.dash && distance2(h.position, u.position) <= frozenValue(h, 'P', 'DashListenerRange') ** 2)
        u.marks.gloom = {
          stacks: 1,
          maxStacks: 1,
          sourceSeat: h.seatId,
          expiresTick: w.tick + Math.round(20 * frozenValue(h, 'P', 'GloomDuration')),
        };
  },
  championDeath(w, h, u) {
    if ((u.marks.shadow_surge?.expiresTick ?? 0) > w.tick && u.marks.shadow_surge?.sourceSeat === h.seatId) resetShadowSurge(w, h);
  },
  death(w, h) {
    const ready = h.marks.shadow_surge_reset?.payload;
    if (ready !== undefined) h.skills.R.cooldownTicks = Math.max(0, ready - w.tick);
  },
};
const bloodCharges = new WeakMap<Hero, { start: number; token: CastToken }>();
const empoweredBlood = new WeakSet<CastToken>();
export const vladimir: ChampionHooks = {
  canCast(_w, h, s, u) {
    return s !== 'Q' || (!!u && u.side !== h.side);
  },
  stats(h) {
    const bonusAp = h.items.abilityPower ?? 0;
    h.stats.health += Math.round(bonusAp * frozenValue(h, 'P', 'APRatioBonusHP'));
    h.stats.abilityPower += Math.floor((h.items.health ?? 0) / frozenValue(h, 'P', 'HPforAP'));
  },
  cast(w, h, slot, _u, t) {
    if (slot === 'Q') {
      if ((h.stacks.crimsonRush ?? 0) === 2 && (h.stacks.crimsonUntil ?? 0) > w.tick) {
        empoweredBlood.add(t);
        h.stacks.crimsonRush = 0;
      } else {
        h.stacks.crimsonRush = (h.stacks.crimsonRush ?? 0) === 1 ? 2 : 1;
        if (h.stacks.crimsonRush === 2)
          h.stacks.crimsonUntil = w.tick + h.skills.Q.cooldownTicks + Math.round(20 * frozenValue(h, 'Q', 'FrenzyDuration'));
      }
    }
    if (slot === 'W') {
      h.hp = Math.max(1, Math.round(h.hp * (1 - frozenValue(h, 'W', 'HealthCost'))));
      h.invulnerableUntil = w.tick + 40;
      h.stealth = w.tick + 40;
    }
  },
  primitive({ w, h, p, rank, token, target }) {
    if (token.slot === 'E' && p.id === 'P04') {
      const current = bloodCharges.get(h),
        started = current?.start ?? w.tick;
      const release = () => {
        const charge = bloodCharges.get(h);
        if (!charge || charge.start !== started) return;
        bloodCharges.delete(h);
        h.skills.E.stage = 0;
        delete h.skills.E.recastUntil;
        if (!h.hp) return;
        const f = Math.min(1, (w.tick - started) / (20 * frozenValue(h, 'E', 'TimetoRampMaxDamage')));
        h.hp = Math.max(1, Math.round(h.hp - h.maxHp * (0.025 + (frozenValue(h, 'E', 'MaxHealthCost') / 100 - 0.025) * f)));
        for (const u of w.enemiesIn(h, h.position, 600)) {
          const min = frozenCalculation(h, 'E', 'MinDamageTooltip');
          w.skills.hit(h, u, packet(min + (frozenCalculation(h, 'E', 'MaxDamageTooltip') - min) * f), rank, charge.token);
          if (f === 1) slow(w, u, 10, Math.round(100 * frozenValue(h, 'E', 'SlowPercent')));
        }
      };
      if (current) release();
      else {
        bloodCharges.set(h, { start: started, token });
        h.skills.E.stage = 1;
        const channel = Math.round(20 * frozenValue(h, 'E', 'MaxChannelTime'));
        h.skills.E.recastUntil = w.tick + channel + 1;
        w.later(channel, release);
      }
      return true;
    }
    if (token.slot === 'Q' && p.id === 'P17') return true;
    if (token.slot === 'Q' && p.id === 'P04' && target) {
      if (w.skills.hit(h, target, p.damage, rank, token))
        heal(
          w,
          h,
          h,
          frozenCalculation(h, 'Q', 'BaseHealTooltip') +
            (empoweredBlood.has(token)
              ? (frozenCalculation(h, 'Q', 'EmpoweredHealTooltip') + frozenCalculation(h, 'Q', 'EmpoweredHealPercent') * (h.maxHp - h.hp)) *
                (target.type === 'minion' ? frozenValue(h, 'Q', 'MinionHealPercent') / 100 : 1)
              : 0),
        );
      return true;
    }
    if (token.slot === 'R' && p.id === 'P30' && target) {
      const victims = w.enemiesIn(h, target.position, 375);
      let n = 0;
      for (const u of victims) {
        const expires = w.tick + 80,
          prior = u.afterHit;
        let processing = false;
        u.marks.hemoplague = { stacks: 1, maxStacks: 1, sourceSeat: h.seatId, expiresTick: expires };
        const amplify: NonNullable<Unit['afterHit']> = (world, source, dealt, kind) => {
          prior?.(world, source, dealt, kind);
          if (processing || !u.hp || world.tick >= expires || source?.side !== h.side) return;
          processing = true;
          world.damage(source, u, (dealt * frozenValue(h, 'R', 'DamageAmp')) / 100, 'true', 'effect');
          processing = false;
        };
        u.afterHit = amplify;
        w.later(80, () => {
          if (u.afterHit === amplify) u.afterHit = prior;
        });
      }
      w.later(80, () => {
        for (const u of victims)
          if (u.hp) {
            const amount = skillPower(h, p.damage, rank, u);
            w.skills.hit(h, u, p.damage, rank, token);
            if (u.type === 'hero') {
              heal(w, h, h, (amount * frozenValue(h, 'R', n ? 'VampPercentAdditionalChamp' : 'VampPercentFirstChamp')) / 100);
              n++;
            }
          }
      });
      return true;
    }
  },
  hit(w, h, u, t) {
    if (empoweredBlood.has(t))
      w.damage(
        h,
        u,
        frozenCalculation(h, 'Q', 'EmpoweredDamageTooltip') - frozenCalculation(h, 'Q', 'BaseDamageTooltip'),
        'magic',
        'effect',
      );
  },

  death(_w, h) {
    bloodCharges.delete(h);
    h.stacks.crimsonRush = 0;
    h.invulnerableUntil = 0;
  },
};
