import { frozenCalculation } from '../frozen-numbers.js';
import { SKILL_SLOTS } from '@arena/protocol';
import { advanced, endForm, setMark } from '../advanced.js';
import { heal, shield, slow } from '../combat.js';
import type { Hero, Unit } from '../entities.js';
import { refresh } from '../entities.js';
import { distance2, toward } from '../navigation.js';
import { airborne, forceMove } from '../displacement.js';
import { hardControl } from '../s16-mechanics.js';
import type { RiftWorld } from '../world.js';
import { nearest, numberAt, open, close, raw, statDrain, ticksAt } from './m4-b-roster-common.js';
import type { ChampionHooks } from './types.js';
import { dash } from './m4-b-combat.js';

import { armEmberstrike, emberPassive, emberAttack, shyvanaAbility, furyOnAttack } from './m4-b-roster-emberstrike.js';

export const shyvana: ChampionHooks = {
  managesFury: true,
  canCast(w, h, s) {
    if (s === 'Q' && (h.skills.Q.stage ?? 0) > 0 && (h.stacks.emberLock ?? 0) > w.tick) return false;
    return s !== 'R' || (!h.form && h.mana >= 100);
  },
  cast(w, h, s, _u, t) {
    if (s === 'R') {
      h.mana = 100;
      h.stacks.furySpent = 0;
    }
    if (s === 'Q') armEmberstrike(w, h, t);
  },
  tick(w, h) {
    if (!h.skills.R.rank) return;
    if (h.form) {
      const n = (h.stacks.furySpent ?? 0) + Math.round(numberAt(h, 'R', 'FuryDrainPerSecond') * 100);
      h.mana = Math.max(0, h.mana - Math.floor(n / 2000));
      h.stacks.furySpent = n % 2000;
      if (!h.mana) endForm(w, h);
    } else if (w.tick % 20 === 0) {
      h.stacks.furyRemainder = (h.stacks.furyRemainder ?? 0) + Math.round(numberAt(h, 'R', 'Fury_Generation') * 100);
      h.mana = Math.min(100, h.mana + Math.floor(h.stacks.furyRemainder / 100));
      h.stacks.furyRemainder %= 100;
    }
  },
  attackReach(w, h) {
    if ((h.stacks.emberExpires ?? 0) > w.tick && h.stacks.emberStage)
      return h.stats.attackRange + numberAt(h, 'Q', 'Bonus_Attack_Range');
  },
  replaceAttack: emberAttack,
  primitive: shyvanaAbility,
  attackImpact(w, h, u) {
    emberPassive(w, h, u);
    h.stacks.emberLock = 0;
    if (!h.form) furyOnAttack(h);
  },
  championDeath(w, h, _v, k, a) {
    if (k === h || a.includes(h.seatId)) {
      h.counter += numberAt(h, 'P', 'Stacks_Per_Champion');
      refresh(h, w.tick);
    }
  },
  kill(w, h, u) {
    if (u.type === 'monster' || (u.type === 'minion' && u.kind === 'siege')) {
      h.counter += numberAt(
        h,
        'P',
        u.type === 'monster' && !u.homeSide && u.kind !== 'scuttle' ? 'Stacks_Per_Epic_Monster' : 'Stacks_Per_Large_Monster'
      );
      refresh(h, w.tick);
    }
  },
  stats(h) {
    h.stats.armor += Math.round(h.counter * numberAt(h, 'P', 'BonusArmor'));
    h.stats.magicResist += Math.round(h.counter * numberAt(h, 'P', 'BonusMagicResist'));
    if (h.form) {
      h.stats.health += numberAt(h, 'R', 'BonusHealth');
      h.stats.attackRange += numberAt(h, 'R', 'BonusAttackRange');
    }
  },
  hit(w, h, u, t) {
    if (t.slot === 'R' && u.type === 'hero') {
      const d = Math.sqrt(distance2(h.position, u.position));
      hardControl(w, h, u, 'fear', ticksAt(h, 'R', 'FearDuration'));
      forceMove(w, h, u, w.nav.landing(u.position, toward(h.position, u.position, d + 200)), 15);
    }
    if (t.slot === 'W' && h.form && u.type === 'hero' && h.stacks.lastWHeal !== w.tick) {
      h.stacks.lastWHeal = w.tick;
      heal(
        w,
        h,
        h,
        frozenCalculation(h, 'W', 'Calc_Base_Heal') + (h.maxHp - h.hp) * frozenCalculation(h, 'W', 'Calc_Missing_Health_Heal')
      );
    }
  },
};

function storm(w: RiftWorld, h: Hero) {
  let center = { ...h.position };
  const duration = ticksAt(h, 'R', 'BuffDuration'),
    pulses = duration / 10;
  for (let i = 1; i <= pulses; i++)
    w.later(i * 10, () => {
      if (!h.hp) return;
      const u = (h.attackTarget?.hp ? h.attackTarget : null) ?? nearest(w, h, center, 1000, true) ?? nearest(w, h, center, 1000);
      if (u) center = toward(center, u.position, Math.min(160, Math.sqrt(distance2(center, u.position))));
      for (const v of w.enemiesIn(h, center, 370)) {
        w.damage(
          h,
          v,
          frozenCalculation(h, 'R', 'StormDamage') / 2 + (frozenCalculation(h, 'R', 'PercentHPBlast') * v.maxHp) / pulses,
          'magic'
        );
        slow(
          w,
          v,
          Math.round(10000 * (numberAt(h, 'R', 'SlowPotency') + frozenCalculation(h, 'R', 'EmpoweredSlow'))),
          ticksAt(h, 'R', 'SlowDuration'),
          h
        );
      }
    });
}
export const udyr: ChampionHooks = {
  controlImmune(w, h) {
    return (h.stacks.unstoppable ?? 0) > w.tick;
  },
  cast(w, h, s, _u, t) {
    const stance = SKILL_SLOTS.indexOf(s) + 1,
      awaken = h.stacks.stance === stance && !!t.stage && (h.stacks.awakenReady ?? 0) <= w.tick;
    for (const other of SKILL_SLOTS)
      if (other !== s) {
        close(h, other);
        h.skills[other].cooldownTicks = Math.max(
          h.skills[other].cooldownTicks,
          ticksAt(h, 'P', awaken ? 'GlobalCDEmpowered' : 'GlobalCD')
        );
      }
    h.stacks.stance = stance;
    h.stacks.stanceHits = 2;
    h.stacks.awakened = Number(awaken);
    h.stacks.stanceUntil = w.tick + ticksAt(h, 'P', 'AttackSpeedDuration');
    if (!awaken) {
      if ((h.stacks.awakenReady ?? 0) <= w.tick) open(w, h, s, ticksAt(h, 'P', 'AttackSpeedDuration'));
      return;
    }
    h.stacks.awakenReady = w.tick + Math.round(20 * frozenCalculation(h, 'P', 'UltCD'));
    close(h, s);
    if (s === 'W') {
      shield(w, h, h, frozenCalculation(h, 'W', 'RecastShield'), ticksAt(h, 'W', 'ShieldDuration'), 'awakened_mantle');
      const seconds = numberAt(h, 'W', 'ShieldDuration');
      for (let n = 1; n <= seconds; n++)
        w.later(n * 20, () => {
          if (h.hp) heal(w, h, h, frozenCalculation(h, 'W', 'RecastHeal') / seconds);
        });
    }
    if (s === 'E') {
      h.stacks.unstoppable = w.tick + ticksAt(h, 'E', 'UnstoppableDuration');
      h.fast = w.tick + ticksAt(h, 'E', 'MoveSpeedDuration');
      h.fastBps = Math.round(10000 * frozenCalculation(h, 'E', 'MoveSpeedBonus'));
    }
    if (s === 'R') storm(w, h);
  },
  primitive({ w, h, token, p }) {
    if (token.slot === 'W' && p.id === 'P17') {
      if (!h.stacks.awakened)
        shield(w, h, h, frozenCalculation(h, 'W', 'TotalShield'), ticksAt(h, 'W', 'ShieldDuration'), 'iron_mantle');
      return true;
    }
    if (token.slot === 'E' && p.id === 'P29') return true;
    if (token.slot === 'R' && h.stacks.awakened) return true;
  },
  attackImpact(w, h, u) {
    const available = (h.stacks.stanceUntil ?? 0) > w.tick && (h.stacks.stanceHits ?? 0) > 0;
    if (h.stacks.stance === 3 && !u.marks['blazing_stampede_' + h.seatId]) {
      hardControl(w, h, u, 'stun', ticksAt(h, 'E', 'StunDuration'));
      setMark(w, h, u, 'blazing_stampede_' + h.seatId, 1, 1, ticksAt(h, 'E', 'ICD'));
    }
    if (!available) return;
    h.stacks.stanceHits = (h.stacks.stanceHits ?? 1) - 1;
    h.stacks.awakenReady = Math.max(
      0,
      (h.stacks.awakenReady ?? 0) - Math.round(20 * frozenCalculation(h, 'P', 'UltCD') * numberAt(h, 'P', 'UltCDReduction'))
    );
    if (h.stacks.stance === 2)
      heal(
        w,
        h,
        h,
        frozenCalculation(h, 'W', h.stacks.awakened ? 'LifeOnHitAwakened' : 'LifeOnHit') *
          (u.type === 'minion' ? numberAt(h, 'W', 'HealOnHitMinionPenalty') : 1)
      );
    if (h.stacks.stance === 4)
      for (const v of w.enemiesIn(h, h.position, 370)) w.damage(h, v, frozenCalculation(h, 'R', 'PulseDamage'), 'magic');
    if (h.stacks.stance === 1) {
      w.damage(h, u, frozenCalculation(h, 'Q', 'MaxHPOnHit1') * u.maxHp, 'physical');
      if (h.stacks.awakened) {
        let v: Unit = u;
        for (let n = 0; n < numberAt(h, 'Q', 'Bounces'); n++) {
          if (v.hp) w.damage(h, v, v.maxHp * frozenCalculation(h, 'Q', 'EmpoweredLightningBonus'), 'magic');
          const other = w
            .enemiesIn(h, v.position, numberAt(h, 'Q', 'BounceRange'))
            .filter((x) => x !== v && x.hp)
            .sort((a, b) => distance2(v.position, a.position) - distance2(v.position, b.position))[0];
          if (other) v = other;
        }
      }
    }
  },
};

export const nocturne: ChampionHooks = {
  init(_w, h) {
    h.passiveAt = Number.MAX_SAFE_INTEGER;
  },
  cast(w, h, s, u, t) {
    if (s === 'R') {
      if (t.stage && u?.type === 'hero' && u.side !== h.side) {
        dash(
          w,
          h,
          u.position,
          numberAt(h, 'R', 'TrackDistance'),
          Math.max(1, Math.round((20 * Math.sqrt(distance2(h.position, u.position))) / numberAt(h, 'R', 'DashSpeed'))),
          t,
          true
        );
        if (h.dash) {
          h.dash.track = u;
          h.dash.landing = () => {
            if (u.hp) w.damage(h, u, raw(h, 'R', u), 'physical');
          };
        }
        close(h, 'R');
      } else {
        open(w, h, 'R', ticksAt(h, 'R', 'ParanoiaDuration'));
        for (const v of w.teams[h.side === 'blue' ? 'red' : 'blue']) {
          v.nearsightUntil = w.tick + ticksAt(h, 'R', 'ParanoiaDuration');
          v.nearsightRadius = 350;
        }
      }
    }
    if (s === 'W') h.stacks.shroud = w.tick + ticksAt(h, 'W', 'ShieldDuration');
    if (s === 'E' && u && u.side !== h.side && !w.skills.resisted(u, t)) {
      const period = 5,
        count = ticksAt(h, 'E', 'LeashDuration') / period;
      let pulses = 0;
      const tether = () => {
        if (!h.hp || !u.hp || distance2(h.position, u.position) > numberAt(h, 'E', 'LeashBreakRange') ** 2) return;
        w.damage(h, u, frozenCalculation(h, 'E', 'TotalDamage') / count, 'magic', 'spell');
        if (++pulses < count) w.later(period, tether);
        else {
          hardControl(w, h, u, 'fear', ticksAt(h, 'E', 'CCDuration'));
        }
      };
      w.later(period, tether);
    }
  },
  spellBlock(w, h, observeOnly) {
    if ((h.stacks.shroud ?? 0) <= w.tick) return false;
    if (observeOnly) return true;
    h.stacks.shroud = 0;
    h.stacks.shroudHaste = w.tick + ticksAt(h, 'W', 'DoubleASDuration');
    w.later(ticksAt(h, 'W', 'DoubleASDuration'), () => refresh(h, w.tick));
    refresh(h, w.tick);
    return true;
  },
  canCast(w, h, s, u) {
    return (
      s !== 'R' ||
      !(h.skills.R.recastUntil && h.skills.R.recastUntil > w.tick) ||
      (u?.type === 'hero' && u.side !== h.side && distance2(h.position, u.position) <= numberAt(h, 'R', 'TrackDistance') ** 2)
    );
  },
  stats(h, t) {
    if (h.skills.W.rank)
      h.stats.attacksPerThousandTicks = Math.round(
        h.stats.attacksPerThousandTicks * (1 + (numberAt(h, 'W', 'ActiveAS') / 100) * ((h.stacks.shroudHaste ?? 0) > t ? 2 : 1))
      );
  },
  attackImpact(w, h, u) {
    if ((h.stacks.umbra ?? 0) <= w.tick) {
      let amount = 0;
      for (const v of w.enemiesIn(h, h.position, numberAt(h, 'P', 'Radius'))) {
        amount += v.type === 'minion' ? numberAt(h, 'P', 'HealMinionMod') : 1;
        w.damage(
          h,
          v,
          Math.max(0, frozenCalculation(h, 'P', 'TotalDamageNoCrit') - (v === u ? h.stats.attackDamage : 0)) *
            (v.type === 'minion' ? numberAt(h, 'P', 'DamageMinionMod') : 1),
          'physical'
        );
      }
      heal(w, h, h, amount * frozenCalculation(h, 'P', 'TotalHealing'));
      h.stacks.umbra = w.tick + ticksAt(h, 'P', 'Cooldown');
    }
    h.stacks.umbra =
      (h.stacks.umbra ?? w.tick) - ticksAt(h, 'P', u.type === 'hero' || u.type === 'monster' ? 'AAChampMonsterCDR' : 'AACDR');
  },
  primitive({ token: t }) {
    return t.slot === 'R' || t.slot === 'W' || t.slot === 'E';
  },
};

export const rammus: ChampionHooks = {
  init(_w, h) {
    h.passiveAt = Number.MAX_SAFE_INTEGER;
  },
  cast(w, h, s) {
    if (s === 'W') {
      h.stacks.curl = w.tick + 20 * numberAt(h, 'W', 'BuffDuration');
      refresh(h, w.tick);
      w.later(20 * numberAt(h, 'W', 'BuffDuration'), () => refresh(h, w.tick));
    }
  },
  stats(h, t) {
    if ((h.stacks.curl ?? 0) > t) {
      h.stats.armor += Math.round(numberAt(h, 'W', 'FlatBonusArmor') + h.stats.armor * numberAt(h, 'W', 'BonusArmorPercent'));
      h.stats.magicResist += Math.round(
        numberAt(h, 'W', 'FlatBonusMR') + h.stats.magicResist * numberAt(h, 'W', 'BonusMRPercent')
      );
    }
    h.stats.attackDamage += Math.round(frozenCalculation(h, 'P', 'TotalDamage'));
  },
  primitive(c) {
    const { w, h, p, token: t, aim } = c;
    if (t.slot === 'E' && p.id === 'P12' && c.target) {
      const victim = c.target;
      if (w.skills.resisted(victim, t)) return true;
      hardControl(w, h, victim, 'taunt', ticksAt(h, 'E', 'Duration'));
      if (victim.type === 'monster')
        w.damage(h, victim, frozenCalculation(h, 'E', 'MonsterDamageCalc'), 'magic', 'spell', false, t);
      w.skills.landed(h, victim, t);
      return true;
    }
    if (t.slot !== 'R' || p.id !== 'P20') return;
    const powered = h.dash?.token.slot === 'Q';
    advanced(c, aim);
    if (h.dash)
      h.dash.landing = () => {
        const center = { ...h.position };
        for (const u of w.enemiesIn(h, center, numberAt(h, 'R', 'TremorsAoERange'))) {
          w.skills.hit(h, u, p.damage, h.skills.R.rank, t);
          slow(w, u, Math.round(10000 * numberAt(h, 'R', 'SlowAmount')), ticksAt(h, 'R', 'SlowDuration'), h);
          if (powered && distance2(center, u.position) <= numberAt(h, 'R', 'TremorsKnockupRange') ** 2) {
            w.damage(h, u, frozenCalculation(h, 'Q', 'PowerBallDamage'), 'magic');
            airborne(w, u, ticksAt(h, 'R', 'KnockupDuration'), h);
          }
        }
        for (let i = 1; i <= numberAt(h, 'R', 'NumberOfPulses'); i++)
          w.later(i * 20, () => {
            for (const u of w.enemiesIn(h, center, numberAt(h, 'R', 'TremorsAoERange'))) {
              slow(w, u, Math.round(10000 * numberAt(h, 'R', 'SlowAmount')), ticksAt(h, 'R', 'SlowDuration'), h);
            }
          });
      };
    return true;
  },
  incomingMultiplier(w, h, src, hit) {
    if (hit === 'attack' && src?.hp && src.side !== h.side && (h.stacks.curl ?? 0) > w.tick)
      w.damage(h, src, frozenCalculation(h, 'W', 'ReturnDamageCalc'), 'magic');
    return 10000;
  },
};

export const trundle: ChampionHooks = {
  init(_w, h) {
    h.passiveAt = Number.MAX_SAFE_INTEGER;
  },
  nearbyDeath(w, h, u) {
    if (distance2(h.position, u.position) <= 1400 ** 2) heal(w, h, h, u.maxHp * frozenCalculation(h, 'P', 'RegenPercent'));
  },
  cast(w, h, s, u, _t, aim) {
    if (s === 'Q') h.stacks.chomp = w.tick + ticksAt(h, 'Q', 'PrepDuration');
    if (s === 'W') {
      h.stacks.domainX = aim.x;
      h.stacks.domainY = aim.y;
      h.stacks.domainUntil = w.tick + ticksAt(h, 'W', 'Duration');
    }
    if (s === 'E') {
      h.stacks.iceX = aim.x;
      h.stacks.iceY = aim.y;
      h.stacks.iceUntil = w.tick + ticksAt(h, 'E', 'PillarDuration');
    }
    if (s === 'R' && u?.type === 'hero' && u.side !== h.side) {
      const armor = Math.round(u.stats.armor * numberAt(h, 'R', 'ArmorMRShred')),
        mr = Math.round(u.stats.magicResist * numberAt(h, 'R', 'ArmorMRShred'));
      const total =
        u.maxHp * (numberAt(h, 'R', 'PercentHPDamage') + h.stats.abilityPower * numberAt(h, 'R', 'PercentHPDamageAPRatio'));
      const parts = numberAt(h, 'R', 'NumberOfTicks'),
        upfront = numberAt(h, 'R', 'PercentOfDamageAndShredUpfront');
      const interval = ticksAt(h, 'R', 'DurationOfDrainForTooltip') / parts,
        duration = ticksAt(h, 'R', 'ShredDuration');
      for (let i = 0; i <= parts; i++) {
        const pulse = () => {
          if (!h.hp || !u.hp) return;
          const part = upfront + (i * (1 - upfront)) / parts,
            until = duration - i * interval;
          statDrain(w, h, u, 'armor', armor * part, until);
          statDrain(w, h, u, 'magicResist', mr * part, until);
          h.stacks.stolenArmor = Math.round(armor * part);
          h.stacks.stolenMR = Math.round(mr * part);
          h.stacks.subjugate = w.tick + until;
          refresh(h, w.tick);
          heal(w, h, h, w.damage(h, u, total * (i === 0 ? upfront : (1 - upfront) / parts), 'magic'));
        };
        if (i) w.later(i * interval, pulse);
        else pulse();
      }
      w.later(duration, () => refresh(h, w.tick));
    }
  },
  attackImpact(w, h, u) {
    if ((h.stacks.chomp ?? 0) <= w.tick) return;
    h.stacks.chomp = 0;
    const bonus = frozenCalculation(h, 'Q', 'TotalDamage') - h.stats.attackDamage;
    w.damage(h, u, bonus, 'physical', 'spell');
    h.stacks.chompAD = w.tick + ticksAt(h, 'Q', 'SapDebuffDuration');
    refresh(h, w.tick);
    slow(w, u, Math.round(10000 * numberAt(h, 'Q', 'SlowAmount')), ticksAt(h, 'Q', 'SlowDuration'), h);
    if (u.type === 'hero')
      statDrain(w, h, u, 'attackDamage', -numberAt(h, 'Q', 'SappedAD'), ticksAt(h, 'Q', 'SapDebuffDuration'));
    w.later(ticksAt(h, 'Q', 'SapDebuffDuration'), () => refresh(h, w.tick));
  },
  tick(w, h) {
    const inside =
      (h.stacks.domainUntil ?? 0) > w.tick &&
      distance2(h.position, { x: h.stacks.domainX!, y: h.stacks.domainY! }) <= numberAt(h, 'W', 'DomainArea') ** 2;
    if (Number(inside) !== (h.stacks.inDomain ?? 0)) {
      h.stacks.inDomain = Number(inside);
      refresh(h, w.tick);
    }
    if ((h.stacks.iceUntil ?? 0) > w.tick && w.tick % 4 === 0)
      for (const u of w.enemiesIn(h, { x: h.stacks.iceX!, y: h.stacks.iceY! }, numberAt(h, 'E', 'SlowRadius')))
        slow(w, u, 100 * numberAt(h, 'E', 'SlowAmount'), 6, h);
  },
  stats(h, t) {
    if (h.stacks.inDomain) {
      h.stats.moveSpeed = Math.round(h.stats.moveSpeed * (1 + numberAt(h, 'W', 'MSBonus')));
      h.stats.attacksPerThousandTicks = Math.round(h.stats.attacksPerThousandTicks * (1 + numberAt(h, 'W', 'ASBonus')));
    }
    if ((h.stacks.chompAD ?? 0) > t) h.stats.attackDamage += numberAt(h, 'Q', 'BonusAD');
    if ((h.stacks.subjugate ?? 0) > t) {
      h.stats.armor += h.stacks.stolenArmor ?? 0;
      h.stats.magicResist += h.stacks.stolenMR ?? 0;
    }
  },
  primitive({ h, p, token: t }) {
    if (t.slot === 'Q' && p.id === 'P29') {
      h.nextAttack = h.attackRemainder = 0;
      return true;
    }
    return t.slot === 'R' || t.slot === 'W';
  },
};

function howl(w: RiftWorld, h: Hero) {
  if (!h.stacks.howl) return;
  h.stacks.howl = 0;
  close(h, 'E');
  for (const v of w.enemiesIn(h, h.position, 375)) {
    hardControl(w, h, v, 'fear', ticksAt(h, 'E', 'FearDuration'));
  }
}
function bloodHunt(h: Hero, u: Unit | null, w: RiftWorld) {
  if (!h.skills.W.rank || !u?.hp || u.side === h.side) return 0;
  if (u.hp / u.maxHp < numberAt(h, 'W', 'SecondHPThreshold')) return 3;
  return u.hp / u.maxHp < numberAt(h, 'W', 'FirstHPThreshold') || (h.lastMarked === u && (h.stacks.hunt ?? 0) > w.tick) ? 1 : 0;
}
export const warwick: ChampionHooks = {
  init(_w, h) {
    h.passiveAt = Number.MAX_SAFE_INTEGER;
  },
  cast(w, h, s, _u, t) {
    if (s === 'E') {
      if (t.stage) howl(w, h);
      else {
        h.stacks.howl = w.tick + ticksAt(h, 'E', 'DRDuration');
        open(w, h, 'E', ticksAt(h, 'E', 'DRDuration'));
        w.later(ticksAt(h, 'E', 'DRDuration'), () => howl(w, h));
      }
    }
    if (s === 'W') {
      h.lastMarked = nearest(w, h, h.position, 4000, true) ?? null;
      h.stacks.hunt = w.tick + ticksAt(h, 'W', 'Duration');
    }
  },
  tick(w, h) {
    const boost = bloodHunt(h, h.attackTarget ?? h.target, w);
    if (boost !== (h.stacks.bloodHunt ?? 0)) {
      h.stacks.bloodHunt = boost;
      refresh(h, w.tick);
    }
  },
  stats(h) {
    if (h.stacks.bloodHunt)
      h.stats.attacksPerThousandTicks = Math.round(
        h.stats.attacksPerThousandTicks * (1 + (h.stacks.bloodHunt * numberAt(h, 'W', 'PassiveASBonus')) / 100)
      );
  },
  moveSpeed(w, h, dx, dy) {
    let boost = 0;
    for (const u of w.teams[h.side === 'blue' ? 'red' : 'blue'])
      if ((u.position.x - h.position.x) * dx + (u.position.y - h.position.y) * dy > 0)
        boost = Math.max(boost, bloodHunt(h, u, w));
    return (2 * h.stats.moveSpeed * boost * numberAt(h, 'W', 'PassiveMSBonus')) / 100;
  },
  incomingMultiplier(w, h) {
    return (h.stacks.howl ?? 0) > w.tick ? 10000 - 100 * numberAt(h, 'E', 'DRAmount') : 10000;
  },
  attackImpact(w, h, u) {
    if (!u.hp) return;
    const p = h.spec.kit.passive.effect;
    if (p.kind !== 'damage') return;
    const dealt = w.damage(h, u, frozenCalculation(h, 'P', 'OnHitDamage'), 'magic');
    if (h.hp / h.maxHp < numberAt(h, 'P', 'HealingThreshold'))
      heal(
        w,
        h,
        h,
        dealt *
          numberAt(
            h,
            'P',
            h.hp / h.maxHp < numberAt(h, 'P', 'EmpoweredHealingThreshold') ? 'EmpoweredHealingRatio' : 'HealingRatio'
          )
      );
  },
  primitive(c) {
    const { w, h, p, token: t, target, rank, origin, aim } = c;
    if (t.slot === 'R' && p.id === 'P20') {
      const speedFactor = h.stats.moveSpeed / h.spec.baseStats.moveSpeed;
      const range = Math.round(p.range * Math.min(2.5, Math.max(0.75, speedFactor)));
      dash(w, h, toward(origin, aim, range), range, p.dashTicks, t, true);
      if (!h.dash) return true;
      h.dash.collideHeroes = true;
      h.dash.unstoppable = true;
      h.dash.landing = () => {
        const victim = nearest(w, h, h.position, 150, true);
        if (victim?.type !== 'hero' || w.skills.resisted(victim, t)) return;
        hardControl(w, h, victim, 'suppress', ticksAt(h, 'R', 'RDuration'));
        if (victim.suppressed <= w.tick) return;
        h.rooted = w.tick + ticksAt(h, 'R', 'RDuration');
        for (let i = 0; i < 3; i++)
          w.later(1 + i * 10, () => {
            if (!h.hp || !victim.hp || victim.suppressed <= w.tick || h.stunned > w.tick) return;
            const dealt = w.skills.hitForDrain(h, victim, p.damage, rank, t, 1 / 3);
            heal(w, h, h, dealt);
          });
      };
      return true;
    }
    if (t.slot === 'E' || t.slot === 'W') return true;
    if (t.slot === 'Q' && p.id === 'P04' && target) {
      if (w.skills.resisted(target, t)) return true;
      const dealt = w.skills.hitForDrain(h, target, p.damage, rank, t);
      heal(w, h, h, (dealt * numberAt(h, 'Q', 'LifestealPercent')) / 100);
      return true;
    }
  },
};
