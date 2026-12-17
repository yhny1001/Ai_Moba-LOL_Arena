import { canTargetCamp } from '../companions.js';
import { watchChannel } from './channel.js';
import { controlDuration } from '../combat.js';
import { lolGrowthFactorBps, lolStatAtLevel } from '@arena/protocol';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import type { CastToken, Hero, Unit } from '../entities.js';
import { hardControl } from '../s16-mechanics.js';
import { distance2, toward } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import { first, hit, placement } from './m4-a-effects.js';
import type { ChampionHooks } from './types.js';

const infections = new WeakMap<Unit, Map<Hero, CastToken>>();
function infect(w: RiftWorld, h: Hero, u: Unit, token: CastToken) {
  const period = Math.round(20 * frozenValue(h, 'E', 'SecondsPerTick'));
  const duration = Math.round(20 * frozenValue(h, 'E', 'Duration'));
  const key = 'malefic_visions_' + h.seatId;
  const mark = { stacks: 1, maxStacks: 1, expiresTick: w.tick + duration, sourceSeat: h.seatId };
  u.marks[key] = mark;
  const sources = infections.get(u) ?? new Map<Hero, CastToken>();
  infections.set(u, sources);
  sources.set(h, token);
  function pulse() {
    if (sources.get(h) !== token || (u.hp && u.marks[key] !== mark)) return;
    if (u.hp) hit(w, h, u, token, 'TotalDamage', period / duration);
    if (!u.hp) {
      sources.delete(h);
      delete u.marks[key];
      h.mana = Math.min(h.maxMana, h.mana + Math.round(frozenCalculation(h, 'E', 'ManaRestore')));
      const v = w.space.nearest(
        u.position,
        350,
        (t) =>
          t.hp > 0 &&
          t.side !== h.side &&
          t.type !== 'structure' &&
          t.type !== 'ward' &&
          (t.type !== 'hero' || t.stasis <= w.tick) &&
          !w.untargetableFrom(t, h) &&
          !(t.type === 'summon' && t.companionKind && t.kind !== 'turret' && t.kind !== 'pet')
      );
      if (v) infect(w, h, v, token);
    } else if (w.tick < mark.expiresTick) w.later(period, pulse);
    else {
      sources.delete(h);
      delete u.marks[key];
    }
  }
  w.later(period, pulse);
}
export const malzahar: ChampionHooks = {
  controlImmune(w, h) {
    return (h.stacks.voidShiftReady ?? 0) <= w.tick || (h.stacks.voidShiftUntil ?? 0) > w.tick;
  },
  incomingMultiplier(w, h, source) {
    if (source?.side === h.side || source?.type === 'minion' || source?.type === 'monster') return 10000;
    return (h.stacks.voidShiftReady ?? 0) <= w.tick || (h.stacks.voidShiftUntil ?? 0) > w.tick
      ? Math.round(10000 - 100 * frozenValue(h, 'P', 'DRPercent'))
      : 10000;
  },
  beforeDamage(_w, h, source) {
    h.stacks.voidShiftTriggered = source?.side !== h.side && source?.type !== 'minion' && source?.type !== 'monster' ? 1 : 0;
  },
  takeDamage(w, h) {
    if (!h.stacks.voidShiftTriggered) return;
    h.stacks.voidShiftTriggered = 0;
    if ((h.stacks.voidShiftReady ?? 0) <= w.tick) h.stacks.voidShiftUntil = w.tick + Math.round(20 * frozenValue(h, 'P', 'LingerDuration'));
    h.stacks.voidShiftReady = w.tick + Math.round(20 * frozenCalculation(h, 'P', 'ShieldCooldown'));
  },
  cast(_w, h, slot) {
    if (slot !== 'W') h.stacks.voidSwarm = Math.min(frozenValue(h, 'W', 'MaxStacks'), 1 + (h.stacks.voidSwarm ?? 0));
  },
  hit(w, h, u, token) {
    if (token.slot !== 'Q' && token.slot !== 'R') return;
    if (token.slot === 'Q') u.silenced = Math.max(u.silenced, w.tick + controlDuration(u, Math.round(20 * frozenValue(h, 'Q', 'SilenceDuration')), w.tick));
    const mark = u.marks['malefic_visions_' + h.seatId];
    if (mark && mark.expiresTick > w.tick) mark.expiresTick = w.tick + Math.round(20 * frozenValue(h, 'E', 'Duration'));
  },
  primitive(c) {
    const { w, h, token, target, aim } = c;
    if (token.slot === 'R' && c.p.id === 'P12') {
      if (target?.type !== 'hero' || target.side === h.side || w.skills.resisted(target, token)) return true;
      const end = w.tick + Math.round(20 * frozenValue(h, 'R', 'SuppressDuration'));
      hardControl(w, h, target, 'suppress', end - w.tick);
      if (target.suppressed < end) return true;
      target.marks['nether_grasp_' + h.seatId] = {
        stacks: 1,
        maxStacks: 1,
        expiresTick: end,
        sourceSeat: h.seatId,
      };
      h.castLockUntil = end;
      watchChannel(w, h, token, end, true);
      const ticks = frozenValue(h, 'R', 'BeamDamageTicks');
      const beam = () => {
        token.checkChannel?.();
        if (
          !h.hp ||
          token.cancelled || !target.hp ||
          (!h.lolRules && target.suppressed < end) ||
          Math.max(h.stunned, h.suppressed, h.silenced, h.airborneUntil, h.stasis) > w.tick ||
          distance2(h.position, target.position) > frozenValue(h, 'R', 'BeamTetherRange') ** 2
        ) {
          if (target.suppressed === end) target.suppressed = w.tick;
          if (h.castLockUntil === end) h.castLockUntil = w.tick;
          if (h.lolRules && h.skills.R.activeUntil === end) delete h.skills.R.activeUntil;
          return;
        }
        if ((end - w.tick) % Math.round((20 * frozenValue(h, 'R', 'SuppressDuration')) / ticks) === 0)
          hit(w, h, target, token, 'TotalDamageTooltip', 1 / ticks);
        if (w.tick + 1 < end) w.later(1, beam);
      };
      beam();
      return true;
    }
    if (token.slot !== 'W' && token.slot !== 'E') return;
    if (!first(c)) return true;
    if (token.slot === 'E') {
      if (target && target.side !== h.side) infect(w, h, target, token);
    } else {
      const count = 1 + (h.stacks.voidSwarm ?? 0);
      h.stacks.voidSwarm = 0;
      for (let i = 0; i < count; i++) {
        const d = w.deploy(
          h,
          'pet',
          placement(h.position, aim, 150),
          // 16.23 game/data/characters/malzaharvoidling/malzaharvoidling.bin.json, CharacterRecords/Root.
          lolStatAtLevel(65, 800, h.level),
          Math.round(20 * frozenValue(h, 'W', 'VoidlingDuration')),
          'voidling',
        );
        d.damage = Math.round(frozenCalculation(h, 'W', 'VoidlingBonusDamageTooltip'));
        d.period = Math.round(20 / (0.665 * (1 + (0.02 * lolGrowthFactorBps(h.level)) / 10000)));
        d.range = 150;
        d.resists = { armor: lolStatAtLevel(16, 200, h.level), magicResist: lolStatAtLevel(8, 100, h.level) };
      }
    }
    return true;
  },
  death(w, h) {
    for (const d of w.deployables) if (d.owner === h && d.variant === 'voidling') d.hp = 0;
  },
  companion(w, d) {
    if (d.variant !== 'voidling') return;
    const h = d.owner;
    if (w.lolRules && !h.hp) {
      d.hp = 0;
      return true;
    }
    if (w.lolRules && distance2(d.position, h.position) > 1350 ** 2) {
      d.target = null;
      w.place(d, w.nav.landing(h.position, toward(h.position, d.position, 130), true));
    }
    const targets = w
      .enemiesIn(h, d.position, 1000)
      .filter((u) => (!w.lolRules || distance2(u.position, h.position) <= 1200 ** 2) && canTargetCamp(w, d, u) && (!w.lolRules || w.fog.visible(d.side, u)));
    const marked = (u: Unit) => ['nether_grasp_', 'malefic_visions_'].some((k) => (u.marks[k + h.seatId]?.expiresTick ?? 0) > w.tick);
    const u = targets.find(marked) ?? targets[0];
    if (u && distance2(d.position, u.position) <= (d.range + u.radius) ** 2) {
      if (d.nextAttack <= w.tick) {
        d.nextAttack = w.tick + d.period;
        const modifier =
          u.type === 'minion' && (u.marks['malefic_visions_' + h.seatId]?.expiresTick ?? 0) > w.tick
            ? frozenValue(h, 'W', 'LaneMinionMod')
            : u.type === 'monster' && !u.homeSide && u.kind !== 'scuttle'
              ? frozenValue(h, 'W', 'EpicMonsterMod')
              : 1;
        w.damage(d, u, d.damage * modifier, 'magic', 'attack');
      }
    } else if (u || distance2(d.position, h.position) > 200 ** 2) w.walkUnit(d, u?.position ?? h.position, 21);
    return true;
  },
};
