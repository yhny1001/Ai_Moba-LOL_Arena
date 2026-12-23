import { freezeData } from '@arena/protocol';
import type { LolChampionSpec, SkillSlot, Vec2 } from '@arena/protocol';
import { closeRecast, openRecast, damageFromMark, endForm, procMark, setMark } from '../advanced.js';
import { absorbShield, applySpellOnHit, controlDuration, frostSlow, heal, magicShield, owner, shield, slow, useQuicksilver } from '../combat.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { onRuneMobility } from '../rune-effects.js';
import { onRuneAid } from '../keystones.js';
import type { Hit } from '../combat.js';
import { canTargetCamp } from '../companions.js';
import { airborne, forceMove } from '../displacement.js';
import {
  BASIC_MISSILE_SPEED,
  baseAttackDamage,
  critChanceBps,
  face,
  grantGold,
  lolCritMultiplierBps,
  nextImpact,
  opposite,
  refresh,
  skillPower,
} from '../entities.js';
import type { CastToken, DamageSpec, Deployable, Hero, Unit } from '../entities.js';
import { distance2, mapEdgeDistance, point, segmentDistance2, toward } from '../navigation.js';
import { clearControl, hardControl } from '../s16-mechanics.js';
import type { RiftWorld } from '../world.js';
import { first, placement } from './m4-a-effects.js';
import { dash, directed } from './m4-b-combat.js';
import { numberAt, statDrain, ticksAt } from './m4-b-roster-common.js';
import type { ChampionHooks, Part } from './types.js';
import { zeri } from './zeri.js';

function headingAim(origin: Vec2, headingDeg: number, dist: number): Vec2 {
  const rad = (headingDeg * Math.PI) / 180;
  return point(origin.x + Math.sin(rad) * dist, origin.y - Math.cos(rad) * dist);
}

function isImmobilized(w: RiftWorld, u: Unit): boolean {
  if (u.stunned > w.tick || u.airborneUntil > w.tick || Boolean(u.forcedMove?.hostile)) return true;
  return u.type === 'hero' && (u.rooted > w.tick || u.suppressed > w.tick || u.taunted > w.tick);
}

// ---------------------------------------------------------------------------
// 1. Ezreal — Rising Spell Force (+10% AS per stack up to 50%, Q 1.5s CDR)
// ---------------------------------------------------------------------------
function detonateFlux(w: RiftWorld, h: Hero, u: Unit, trigger?: CastToken) {
  const mark = u.marks.essence_flux;
  if (!mark || mark.sourceSeat !== h.seatId || mark.expiresTick <= w.tick || !u.hp) return;
  delete u.marks.essence_flux;
  procMark(w,h,u,'essence_flux',1);
  damageFromMark(w,h,u,frozenCalculation(h,'W','Damage',u,mark.payload),'magic','direction');
  if (trigger) h.mana = Math.min(h.maxMana,h.mana + (trigger.manaCost ?? 0) + numberAt(h,'W','ManaReturn'));
}

export const ezreal: ChampionHooks = {
  primitive({w,h,p,token,origin,aim,rank}) {
    if (token.slot === 'W' && p.id === 'P02') {
      const m = w.skills.launch(h,{...p,heroesOnly:false},aim,rank,token);
      m.interceptUnits = 'champion_structure_epic';
      m.onContact = u => {
        if (!w.skills.resisted(u,token)) {
          setMark(w,h,u,'essence_flux',1,1,ticksAt(h,'W','DetonationTimeout'),rank);
          w.skills.landed(h,u,token);
          h.hooks?.hit?.(w,h,u,token);
        }
        return 'stop';
      };
      return true;
    }
    if (token.slot !== 'E') return;
    if (p.id === 'P07') {
      const end = w.nav.landing(origin,placement(origin,aim,p.dashDistance),true);
      w.later(p.dashTicks, () => {
        if (!h.hp || h.stasis > w.tick) return;
        w.place(h,end);
        onRuneMobility(h,w.tick);
        const marked = (u: Unit) => +(u.marks.essence_flux?.sourceSeat === h.seatId && u.marks.essence_flux.expiresTick > w.tick);
        const target = w.enemiesIn(h,end,numberAt(h,'E','MissileRange'))
          .filter(u => u.type !== 'ward' && w.fog.visibleTo(h,u))
          .sort((a,b) => marked(b)-marked(a) || distance2(end,a.position)-distance2(end,b.position) || a.index-b.index)[0];
        const bolt = h.spec.kit.Q.primitives[0], spell = h.spec.kit.E.primitives.find(x => x.id === 'P04');
        if (target && bolt?.id === 'P01' && spell) {
          const shot = w.skills.launch(h,{...bolt,damage:spell.damage},target.position,rank,token);
          shot.homing = target;
        }
      });
    }
    return true;
  },
  attackImpact(w,h,u) {
    detonateFlux(w,h,u);
  },
  hit(w, h, u, token, dealt = 0) {
    if (!h.lolRules) return;
    if (token.slot !== 'W') detonateFlux(w,h,u,token);
    if (token.slot === 'Q' && !token.opened) {
      token.opened = true;
      applySpellOnHit(w, h, u, dealt, 10000);
      for (const slot of ['Q', 'W', 'E', 'R'] as const) {
        if (h.skills[slot].cooldownTicks > 0) {
          h.skills[slot].cooldownTicks = Math.max(0, h.skills[slot].cooldownTicks - 30);
        }
      }
    }
    const prior = (h.stacks.rising_spell_force_until ?? 0) > w.tick ? (h.stacks.rising_spell_force ?? 0) : 0;
    h.stacks.rising_spell_force = Math.min(5, prior + 1);
    h.stacks.rising_spell_force_until = w.tick + 120;
    refresh(h, w.tick);
  },
  bonusAttackSpeedBps(h) {
    if (!h.lolRules) return 0;
    return (h.stacks.rising_spell_force ?? 0) * 1000;
  },
  tick(w, h) {
    if (!h.lolRules) return;
    if ((h.stacks.rising_spell_force ?? 0) > 0 && w.tick >= (h.stacks.rising_spell_force_until ?? 0)) {
      h.stacks.rising_spell_force = 0;
      delete h.stacks.rising_spell_force_until;
      refresh(h, w.tick);
    }
  },
  death(w, h) {
    if (!h.lolRules) return;
    h.stacks.rising_spell_force = 0;
    delete h.stacks.rising_spell_force_until;
    refresh(h, w.tick);
  },
};

// ---------------------------------------------------------------------------
// 2. Draven — League of Draven & Spinning Axe Drop / Catch
// ---------------------------------------------------------------------------
const dravenAxes = new WeakSet<Deployable>();

function dravenAxePrimitive(h: Hero): Part<'P29'> | undefined {
  return h.spec.kit.Q.primitives.find((pr): pr is Part<'P29'> => pr.id === 'P29');
}

function armSpinningAxe(w: RiftWorld, h: Hero, fromCastToken?: CastToken) {
  const p = dravenAxePrimitive(h);
  if (!p) return;
  const rank = Math.max(1, h.skills.Q.rank);
  const until = w.tick + p.durationTicks;
  if (h.empower?.p === p && h.empower.until > w.tick) {
    h.stacks.draven_second_axe_until = until;
    h.skills.Q.activeUntil = Math.max(h.skills.Q.activeUntil ?? 0, until);
  } else {
    h.empower = {
      p,
      left: 1,
      until,
      rank,
      token: fromCastToken ?? { slot: null, hit: false, opening: null, rank, caster: h },
    };
    h.skills.Q.activeUntil = until;
  }
}

function returnAxes(w: RiftWorld, h: Hero, origin: Vec2) {
  const entry = h.recasts.R, outward = entry?.token.recastMissile;
  if (!entry || !outward || outward.p?.id !== 'P16' || outward.p.effect.kind !== 'beam') return;
  const damage = outward.p.effect.damage;
  closeRecast(h, 'R');
  w.skills.removeMissile(outward);
  const back = w.skills.launch(h,outward.p,h.position,entry.rank,nextImpact(entry.token),undefined,undefined,origin);
  back.homing = h;
  back.interceptUnits = 'all';
  back.onContact = u => {
    w.skills.hit(h,u,damage,entry.rank,back.token,Math.max(0.5,1-0.05*(back.seen.size-1)));
    return 'pierce';
  };
  back.onTravel = (from,to) => {
    if (segmentDistance2(h.position,from,to) <= h.radius ** 2) w.skills.removeMissile(back);
  };
}

export const draven: ChampionHooks = {
  canCast(_w,h,slot) {
    return slot !== 'R' || !h.recasts.R || !!h.recasts.R.token.recastMissile;
  },
  primitive(c) {
    const { w,h,p,token,aim,origin,rank } = c;
    if (!first(c)) return;
    if (token.slot === 'W' && p.id === 'P18') {
      w.skills.apply(h,{...p,moveSpeedBps:0,attackSpeedBps:Math.round(frozenValue(h,'W','AttackSpeed',rank)*10000)},aim,null,rank,token);
      h.fast = w.tick+Math.round(20*frozenValue(h,'W','MoveSpeedDuration',rank));
      h.fastBps = Math.round(10000*frozenValue(h,'W','MoveSpeed',rank));
      h.stacks.bloodRush = h.fast;
      return true;
    }
    if (token.slot === 'E' && p.id === 'P02') {
      const m = w.skills.launch(h,p,aim,rank,token);
      token.onImpact = u => {
        if (!u.hp) return;
        const sign = (u.position.x-origin.x)*m.dy - (u.position.y-origin.y)*m.dx < 0 ? -1 : 1;
        forceMove(w,h,u,point(u.position.x+sign*m.dy*150,u.position.y-sign*m.dx*150),Math.round(20*frozenValue(h,'E','KnockbackDuration',rank)));
        slow(w,u,Math.round(100*frozenValue(h,'E','SlowAmount',rank)),Math.round(20*frozenValue(h,'E','SlowDuration',rank)),h);
      };
      return true;
    }
    if (token.slot !== 'R' || p.id !== 'P16' || p.effect.kind !== 'beam') return;
    const damage = p.effect.damage;
    const axe = w.skills.launch(h,p,aim,rank,token);
    axe.range = Math.max(1, Math.round(Math.min(p.range, mapEdgeDistance(origin, axe.dx, axe.dy))));
    openRecast(w,h,{...p,id:'P23',kind:'RECAST_FOLLOWUP',trigger:'cast',windowTicks:Math.ceil(axe.range/axe.speed)+1,
      castDelayTicks:0,followup:{kind:'detonate',radius:0,damage}},token,null,origin,rank);
    token.recastMissile = axe;
    axe.impactPower = () => Math.max(0.5,1 - 0.05*(axe.seen.size-1));
    axe.onContact = u => {
      w.skills.hit(h,u,damage,rank,token,axe.impactPower!(u));
      if (u.type !== 'hero') return 'pierce';
      returnAxes(w,h,{...u.position});
      return 'stop';
    };
    axe.onRangeEnd = pos => returnAxes(w,h,pos);
    return true;
  },
  cast(w, h, slot) {
    if (slot === 'R' && h.recasts.R?.token.recastMissile) returnAxes(w,h,h.recasts.R.token.recastMissile.position);
    if (!h.lolRules || slot !== 'Q') return;
    const p = dravenAxePrimitive(h);
    if (p && h.empower?.p === p && h.empower.until > w.tick) {
      h.stacks.draven_second_axe_until = w.tick + p.durationTicks;
    }
  },
  attackImpact(w, h, _u, released) {
    if (!h.lolRules) return;
    const axeP = dravenAxePrimitive(h);
    const usedSpinningAxe = !!axeP && released?.empower?.p === axeP;
    if (!h.empower && (h.stacks.draven_second_axe_until ?? 0) > w.tick) {
      delete h.stacks.draven_second_axe_until;
      armSpinningAxe(w, h);
    }
    if (!usedSpinningAxe) return;
    let dropPos: Vec2 = { ...h.position };
    const speed = Math.hypot(h.velocity.x, h.velocity.y);
    if (speed > 0 && speed <= 120) {
      const ahead = { x: h.position.x + h.velocity.x, y: h.position.y + h.velocity.y };
      dropPos = w.nav.landing(h.position, toward(h.position, ahead, 160), false);
    } else {
      const goal = directed(h);
      if (goal && distance2(h.position, goal) > 0) {
        dropPos = w.nav.landing(h.position, toward(h.position, goal, 160), false);
      }
    }
    const orb = w.deploy(h, 'orb', dropPos, 1, 40, 'spell_shard');
    dravenAxes.add(orb);
    w.later(40, () => {
      if (dravenAxes.has(orb)) {
        dravenAxes.delete(orb);
        h.stacks.draven_streak = 0;
      }
    });
  },
  tick(w, h) {
    if (!h.lolRules || !h.hp) return;
    if (h.recasts.R && !h.recasts.R.token.recastMissile) closeRecast(h,'R');
    if (h.fast > w.tick && h.stacks.bloodRush === h.fast) {
      h.fastBps = Math.round(10000*frozenValue(h,'W','MoveSpeed')*(h.fast-w.tick)/(20*frozenValue(h,'W','MoveSpeedDuration')));
    }
    for (const d of w.deployables) {
      if (!d.hp || d.owner !== h || !dravenAxes.has(d)) continue;
      if (distance2(h.position, d.position) <= 140 ** 2) {
        dravenAxes.delete(d);
        d.hp = 0;
        armSpinningAxe(w, h);
        h.stacks.adoration = (h.stacks.adoration ?? 0) + 1;
        h.skills.W.cooldownTicks = 0;
      }
    }
  },
  hit(w, h, u, token) {
    if (!h.lolRules || token.slot !== 'R' || u.type !== 'hero' || !u.hp) return;
    const threshold = h.stacks.adoration ?? 0;
    if (threshold > 0 && u.hp <= threshold) {
      w.damage(h, u, u.hp + u.shield + 1, 'true', 'effect');
    }
  },
  kill(_w, h, u) {
    if (!h.lolRules) return;
    if (u.type === 'minion' || u.type === 'monster' || u.type === 'structure' && u.kind === 'turret') {
      const streak = (h.stacks.draven_streak ?? 0) + 1;
      h.stacks.draven_streak = streak;
      h.stacks.adoration = (h.stacks.adoration ?? 0) + 1 + (streak % 6 === 0 ? 2 : 0);
    } else if (u.type === 'hero' && u.side !== h.side) {
      const stacks = h.stacks.adoration ?? 0;
      grantGold(h, frozenValue(h,'P','PassiveGoldBase') + Math.round(frozenValue(h,'P','PassiveGoldPerStack') * stacks));
      h.stacks.adoration = 0;
    }
  },
  death(_w, h) {
    if (!h.lolRules) return;
    h.stacks.adoration = Math.floor((h.stacks.adoration ?? 0) * (1-frozenValue(h,'P','PercentOfStacksLost')/100));
    h.stacks.draven_streak = 0;
    delete h.stacks.draven_second_axe_until;
  },
};

// ---------------------------------------------------------------------------
// 3. Xayah — Clean Cuts & Bladecaller (E) Feather Recall + 3-Feather Root
// ---------------------------------------------------------------------------
const xayahFeathers = new WeakSet<Deployable>();

function plantFeather(w: RiftWorld, h: Hero, pos: Vec2): Deployable {
  const landed = w.nav.isWalkable(pos) ? pos : point(pos.x, pos.y);
  const orb = w.deploy(h, 'orb', landed, 1, ticksAt(h, 'P', 'PFeatherDuration'), 'spell_shard');
  xayahFeathers.add(orb);
  return orb;
}

function cleanCut(w: RiftWorld, h: Hero, target: Unit) {
  if (!h.stacks.clean_cuts || (h.stacks.clean_cuts_until ?? 0) <= w.tick || target.type === 'ward') return;
  if (target.type === 'structure') {
    h.stacks.clean_cuts_until = w.tick + ticksAt(h, 'P', 'PEmpoweredDuration');
    return;
  }
  const p = h.spec.kit.Q.primitives[0];
  if (p?.id !== 'P02') return;
  if (!--h.stacks.clean_cuts) delete h.stacks.clean_cuts_until;
  // Consume at attack release. Neither a sidestep nor a later spell can rotate an airborne feather.
  const aim = distance2(h.position, target.position) ? target.position : headingAim(h.position, h.heading, 1000);
  const ratio = frozenValue(h, 'P', h.level >= 13 ? 'PDamageFalloffMax' : h.level >= 7 ? 'PDamageFalloffMid' : 'PDamageFalloffMin');
  const damage = Math.round(h.stats.attackDamage * ratio);
  const shot = w.skills.launch(h, { ...p, width: 100, projectileSpeed: BASIC_MISSILE_SPEED }, aim, 1, { slot: null, hit: false, opening: null, caster: h }, 1000);
  shot.seen.add(target.index);
  shot.onContact = u => {
    w.damage(h, u, damage, 'physical', 'effect');
    return 'pierce';
  };
  shot.onRangeEnd = pos => { if (h.hp) plantFeather(w, h, pos); };
}

export const xayah: ChampionHooks = {
  canCast(w,h,slot) {
    if ((h.skills.R.activeUntil ?? 0) > w.tick) return false;
    return slot !== 'E' || w.deployables.some(d => d.hp && d.owner === h && xayahFeathers.has(d));
  },
  untargetableFrom(w,h,source) {
    return source.side !== h.side && (h.skills.R.activeUntil ?? 0) > w.tick;
  },
  cast(w, h, slot, _target, token) {
    if (!h.lolRules) return;
    if (slot === 'Q' || slot === 'W' || slot === 'E' || slot === 'R') {
      h.stacks.clean_cuts = Math.min(frozenValue(h, 'P', 'PStackMax'), (h.stacks.clean_cuts ?? 0) + frozenValue(h, 'P', 'PStacksPerCast'));
      h.stacks.clean_cuts_until = w.tick + Math.round(20 * frozenValue(h,'P','PEmpoweredDuration'));
    }
    if (slot === 'E') {
      delete token.tether;
    }
  },
  primitive(c) {
    const { w, h, p, aim, origin, rank, token } = c;
    if (!h.lolRules) return;
    if (token.slot === 'Q') {
      if (p.id === 'P27') return true;
      if (p.id !== 'P02') return;
      const dir = distance2(origin, aim) ? aim : headingAim(origin, h.heading, p.range);
      const length = Math.sqrt(distance2(origin,dir));
      const ox = Math.round((origin.y-dir.y)*20/length), oy = Math.round((dir.x-origin.x)*20/length);
      const fire = (sign:number) => {
        const from = point(origin.x + sign*ox, origin.y + sign*oy);
        const speed = Math.round(frozenValue(h,'Q',sign === 1 ? 'Missile1DelaySpeed' : 'Missile2DelaySpeed') / 20);
        const m = w.skills.launch(h,{...p, projectileSpeed:speed},point(dir.x + sign*ox,dir.y + sign*oy),rank,nextImpact(token),undefined,undefined,from);
        m.impactPower = () => m.seen.size > 1 ? frozenValue(h,'Q','MultiHitRatio',rank) : 1;
        m.onRangeEnd = pos => { if (h.hp) plantFeather(w,h,pos); };
      };
      fire(1);
      w.later(Math.round(20*(frozenValue(h,'Q','Missile2DelayTime')-frozenValue(h,'Q','Missile1DelayTime'))), () => fire(-1));
      return true;
    }
    if (token.slot === 'R' && first(c) && p.id === 'P06') {
      const duration = Math.round(20 * frozenValue(h,'R','RUntargetable'));
      const until = w.tick + duration;
      h.skills.R.activeUntil = until;
      h.attackAt = 0; h.attackTarget = null;
      h.nextAttack = Math.max(h.nextAttack,until);
      const dir = distance2(origin,aim) ? aim : headingAim(origin,h.heading,p.range);
      const angle = Math.atan2(dir.y-origin.y,dir.x-origin.x);
      // Keep movement free during the leap. Fire in the original direction from the new position.
      w.later(Math.round(20 * frozenValue(h,'R','RAttackDelay')), () => {
        if (!h.hp || h.skills.R.activeUntil !== until) return;
        const end = (a:number) => point(h.position.x + Math.cos(a)*1050, h.position.y + Math.sin(a)*1050);
        for (const deg of [-24,-12,0,12,24]) plantFeather(w,h,end(angle+deg*Math.PI/180));
        w.skills.apply(h,{...p},end(angle),null,rank,token);
      });
      w.later(duration, () => { if (h.skills.R.activeUntil === until) delete h.skills.R.activeUntil; });
      return true;
    }
    if (token.slot === 'E') {
      if (!first(c) || p.id !== 'P02') return true;
      const feathers = w.deployables.filter(
        (d) => d.hp > 0 && d.owner === h && xayahFeathers.has(d)
      );
      if (!feathers.length) return true;
      for (const feather of feathers) {
        xayahFeathers.delete(feather);
        feather.hp = 0;
      }
      w.later(ticksAt(h,'E','FeatherReturnDelay'), () => {
        if (!h.hp) return;
        const hitsPerTarget = new Map<Unit, number>();
        for (const feather of feathers) {
          const back = w.skills.launch(h, p, h.position, rank, token, undefined, undefined, feather.position);
          back.returnToCaster = true;
          back.onContact = u => {
            const prev = hitsPerTarget.get(u) ?? 0;
            const falloff = Math.max(0.1, 1 - frozenValue(h,'E','FeatherFalloff',rank) * prev);
            const minionMod = u.type === 'minion' ? frozenValue(h,'E','MinionMultiplier',rank) : 1;
            if (!w.skills.hit(h,u,p.damage,rank,token,falloff * minionMod)) return 'pierce';
            const nextCount = prev + 1;
            hitsPerTarget.set(u, nextCount);
            if (nextCount === frozenValue(h,'E','FeatherThreshold',rank) && u.hp > 0) {
              if (u.type === 'hero') hardControl(w,h,u,'root',ticksAt(h,'E','RootDuration'));
              else if (u.type === 'minion') u.stunned = Math.max(u.stunned, w.tick + ticksAt(h,'E','RootDuration'));
            }
            return 'pierce';
          };
        }
      });
      return true;
    }
  },
  attackRelease: cleanCut,
  attackImpact(w, h, u, attack) {
    // Direct melee-style impacts do not go through the missile release path.
    if (!attack) cleanCut(w, h, u);
  },
  tick(w, h) {
    if (!h.lolRules) return;
    if ((h.stacks.clean_cuts ?? 0) > 0 && w.tick >= (h.stacks.clean_cuts_until ?? 0)) {
      h.stacks.clean_cuts = 0;
      delete h.stacks.clean_cuts_until;
    }
  },
  death(w, h) {
    if (!h.lolRules) return;
    for (const feather of w.deployables) if (feather.owner === h && xayahFeathers.has(feather)) feather.hp = 0;
    h.stacks.clean_cuts = 0;
    delete h.stacks.clean_cuts_until;
  },
};

// ---------------------------------------------------------------------------
// 4. Tristana — Draw a Bead (+0..150 AA, E & R Range by Level 1..18)
// ---------------------------------------------------------------------------
const tristanaKitCache = new WeakMap<LolChampionSpec, Map<number, LolChampionSpec['kit']>>();

function tristanaBonusRange(level: number): number {
  return Math.round((150 * Math.max(0, level - 1)) / 17);
}

function tristanaKitWithBonus(spec: LolChampionSpec, bonus: number): LolChampionSpec['kit'] {
  let byBonus = tristanaKitCache.get(spec);
  if (!byBonus) {
    byBonus = new Map();
    tristanaKitCache.set(spec, byBonus);
  }
  const existing = byBonus.get(bonus);
  if (existing) return existing;
  const extendSlot = <S extends 'E' | 'R'>(slot: S): LolChampionSpec['kit'][S] => {
    const base = spec.kit[slot];
    return {
      ...base,
      ...(base.castRangeByRank && { castRangeByRank: base.castRangeByRank.map((r) => r + bonus) }),
      primitives: base.primitives.map((p, idx) => (idx === 0 && p.range > 0 ? { ...p, range: p.range + bonus } : p)),
    };
  };
  const built = freezeData<LolChampionSpec['kit']>({
    ...spec.kit,
    E: extendSlot('E'),
    R: extendSlot('R'),
  });
  byBonus.set(bonus, built);
  return built;
}

const charges = new WeakMap<Hero, {target: Unit; increment: () => void; explode: () => void}>();

function applyCharge(w: RiftWorld, h: Hero, target: Unit, p: Part<'P30'>, rank: number, token: CastToken) {
  if (!target.hp || w.skills.resisted(target, token)) return;
  const limit = numberAt(h,'E','ActiveMaxStacks');
  const mark = setMark(w,h,target,p.markId,0,limit,p.durationTicks,undefined,() => explode());
  const explode = () => {
    if (charges.get(h)?.target !== target || charges.get(h)?.explode !== explode) return;
    charges.delete(h);
    if (target.marks[p.markId] === mark) delete target.marks[p.markId];
    procMark(w,h,target,p.markId,mark.stacks);
    if (mark.stacks === limit && target.type === 'hero') h.skills.W.cooldownTicks = 0;
    const damage = skillPower(h,p.damage,rank,target) * (1 + numberAt(h,'E','ActivePerStackAmp') * mark.stacks);
    const radius = numberAt(h,'E',target.type === 'structure' || mark.payload ? 'ActiveTowerRadius' : 'ActiveRadius');
    const nearby = w.enemiesIn(h,target.position,radius);
    if (target.hp) damageFromMark(w,h,target,damage,p.damage.type,'unit');
    for (const u of nearby) {
      if (u !== target && u.hp) damageFromMark(w,h,u,damage,p.damage.type,'point');
    }
  };
  charges.set(h,{target,explode,increment() {
    if (++mark.stacks >= limit || !target.hp) explode();
  }});
  w.skills.landed(h,target,token);
}

export const tristana: ChampionHooks = {
  canCast(_w,h,slot,target) {
    if (slot !== 'E' && slot !== 'R') return true;
    return !!target && target.side !== h.side && target.type !== 'ward' &&
      (target.type !== 'structure' || (slot === 'E' && target.kind === 'turret'));
  },
  primitive({w,h,p,rank,token,aim,target,origin}) {
    if (p.id === 'P30' && target) {
      applyCharge(w,h,target,p,rank,token);
      return true;
    }
    if (token.slot === 'W') {
      if (p.id === 'P07') {
        dash(w,h,aim,p.dashDistance,p.dashTicks,token,true);
        onRuneMobility(h,w.tick);
        const area = h.spec.kit.W.primitives.find(x => x.id === 'P04');
        if (area) h.dash!.landing = () => {
          for (const u of w.enemiesIn(h,h.position,area.radius)) {
            if (w.skills.hit(h,u,area.damage,rank,token) && u.hp)
              slow(w,u,Math.round(-10000 * numberAt(h,'W','SlowMod')),ticksAt(h,'W','SlowDuration'),h);
          }
        };
      }
      return true;
    }
    if (p.id === 'P25' && target) {
      const center = { ...target.position };
      if (!w.skills.hit(h,target,p.damage,rank,token)) return true;
      const end = toward(center,origin,-numberAt(h,'R','KnockbackDistance'));
      const ticks = ticksAt(h,'R','StunDuration');
      for (const u of w.enemiesIn(h,center,numberAt(h,'R','KnockbackArea'))) {
        if (!u.hp || (u !== target && w.skills.resisted(u,token))) continue;
        forceMove(w,h,u,point(u.position.x+end.x-center.x,u.position.y+end.y-center.y),ticks);
        hardControl(w,h,u,'stun',ticks);
      }
      return true;
    }
  },
  attackImpact(w,h,u) {
    const killed = !u.hp;
    const charge = charges.get(h);
    if (charge?.target === u) charge.increment();
    if (killed && h.skills.E.rank) {
      for (const nearby of w.enemiesIn(h,u.position,numberAt(h,'E','PassiveRadius')))
        if (nearby.hp && nearby !== u) w.damage(h,nearby,frozenCalculation(h,'E','PassiveDamage',nearby),'magic','effect');
    }
  },
  hit(_w,h,u,token) {
    const charge = charges.get(h);
    if (charge?.target === u && (token.slot === 'W' || token.slot === 'R')) {
      if (token.slot === 'R' && u.marks.explosive_charge) u.marks.explosive_charge.payload = 1;
      charge.increment();
    }
  },
  championDeath(_w,h,_u,killer,assists) {
    if (killer === h || assists.includes(h.seatId)) h.skills.W.cooldownTicks = 0;
  },
  tick(_w,h) {
    const charge = charges.get(h);
    if (charge && !charge.target.hp) charge.explode();
  },
  stats(h) {
    if (!h.lolRules) return;
    const bonus = tristanaBonusRange(h.level);
    h.stats.attackRange += bonus;
    h.alternateKit = bonus > 0 ? tristanaKitWithBonus(h.spec, bonus) : undefined;
  },
  attackReach(_w, h) {
    if (!h.lolRules) return undefined;
    return h.stats.attackRange;
  },
};

// ---------------------------------------------------------------------------
// 5. Kog'Maw — Icathian Surprise (4s Untargetable Accelerating Suicide Sprint)
// ---------------------------------------------------------------------------
const kogKiller = new WeakMap<Hero, Hero | null>();

function explodeIcathianSurprise(w: RiftWorld, h: Hero) {
  const end = h.stacks.icathian_surprise ?? 0;
  if (!end) return;
  delete h.stacks.icathian_surprise;
  delete h.stacks.icathian_start;
  h.invulnerableUntil = 0;
  delete h.preventDeath;
  const explosionDamage = 140 + 25 * h.level;
  for (const enemy of w.enemiesIn(h, h.position, 400)) {
    if (enemy.type === 'structure' || enemy.type === 'ward') continue;
    w.damage(h, enemy, explosionDamage, 'true', 'spell');
  }
  const killer = kogKiller.get(h) ?? null;
  kogKiller.delete(h);
  if (h.hp > 0) {
    w.damage(killer, h, h.hp + h.shield + h.maxHp, 'true', 'execute');
  }
}

function armKogPreventDeath(h: Hero) {
  h.preventDeath = (w, self, source) => {
    if (!self.lolRules || (self.stacks.icathian_surprise ?? 0) > 0) return false;
    delete self.preventDeath;
    kogKiller.set(self, owner(source));
    self.hp = 1;
    clearControl(self, w.tick, true);
    self.stunned = self.rooted = self.silenced = self.slow = self.airborneUntil = self.castLockUntil = 0;
    self.forcedMove = null;
    w.displaced.delete(self);
    self.attackAt = self.recallAt = 0;
    self.attackTarget = self.charge = self.dash = null;
    self.burns.length = 0;
    if (self.form) endForm(w, self);
    const until = w.tick + 80;
    self.stacks.icathian_start = w.tick;
    self.stacks.icathian_surprise = until;
    self.invulnerableUntil = until;
    w.emit({ kind: 'transform', tick: w.tick, position: self.position, seatId: self.seatId, formId: 'icathian_surprise', active: true });
    w.later(80, () => {
      if ((self.stacks.icathian_surprise ?? 0) === until) {
        w.emit({ kind: 'transform', tick: w.tick, position: self.position, seatId: self.seatId, formId: 'icathian_surprise', active: false });
        explodeIcathianSurprise(w, self);
      }
    });
    return true;
  };
}

export const kogMaw: ChampionHooks = {
  init(_w, h) {
    if (!h.lolRules) return;
    armKogPreventDeath(h);
  },
  fountainArrival(_w, h) {
    if (!h.lolRules) return;
    delete h.stacks.icathian_surprise;
    delete h.stacks.icathian_start;
    kogKiller.delete(h);
    armKogPreventDeath(h);
  },
  death(_w, h) {
    if (!h.lolRules) return;
    delete h.stacks.icathian_surprise;
    delete h.stacks.icathian_start;
    kogKiller.delete(h);
  },
  canCast(w, h) {
    if (!h.lolRules) return true;
    return (h.stacks.icathian_surprise ?? 0) <= w.tick;
  },
  forcedTarget(w, h) {
    if (h.lolRules && (h.stacks.icathian_surprise ?? 0) > w.tick) return null;
    return undefined;
  },
  replaceAttack(w, h) {
    return h.lolRules && (h.stacks.icathian_surprise ?? 0) > w.tick;
  },
  untargetableFrom(w, h) {
    return h.lolRules && (h.stacks.icathian_surprise ?? 0) > w.tick;
  },
  controlImmune(w, h) {
    return h.lolRules && (h.stacks.icathian_surprise ?? 0) > w.tick;
  },
  moveSpeed(w, h) {
    if (!h.lolRules) return 0;
    const until = h.stacks.icathian_surprise ?? 0;
    if (until <= w.tick) return 0;
    const elapsed = Math.max(0, Math.min(80, 80 - (until - w.tick)));
    return Math.round((2 * h.stats.moveSpeed * 0.4 * elapsed) / 80);
  },
  tick(w, h) {
    if (!h.lolRules) return;
    const until = h.stacks.icathian_surprise ?? 0;
    if (!until) return;
    if (w.tick >= until) {
      explodeIcathianSurprise(w, h);
      return;
    }
    h.hp = 1;
    const elapsed = Math.max(0, Math.min(80, 80 - (until - w.tick)));
    const bonusBps = Math.round((4000 * elapsed) / 80);
    h.fast = Math.max(h.fast, until);
    h.fastBps = Math.max(h.fastBps, bonusBps);
    const nearestFoe = w.teams[opposite(h.side)]
      .filter((e) => e.hp > 0 && e.stasis <= w.tick && distance2(h.position, e.position) <= 1200 ** 2)
      .sort((a, b) => distance2(h.position, a.position) - distance2(h.position, b.position) || a.index - b.index)[0];
    if (nearestFoe) {
      h.direction = h.destination = null;
      h.path = [];
      const stepSpeed = (h.stats.moveSpeed / 10) * (1 + (0.4 * elapsed) / 80);
      w.walkUnit(h, nearestFoe.position, stepSpeed);
    }
  },
};

// ---------------------------------------------------------------------------
// 6. Miss Fortune — Love Tap (50%..100% AD on New Target, 50% vs Minions)
// ---------------------------------------------------------------------------
export const missFortune: ChampionHooks = {
  attackImpact(w, h, u) {
    if (!h.lolRules || u.type === 'ward') return;
    if (h.lastMarked === u) return;
    h.lastMarked = u;
    const adRatio = 0.5 + (0.5 * (h.level - 1)) / 17;
    const minionFactor = u.type === 'minion' ? 0.5 : 1;
    const bonus = Math.round(h.stats.attackDamage * adRatio * minionFactor);
    if (bonus > 0 && u.hp > 0) {
      w.damage(h, u, bonus, 'physical', 'effect');
    }
  },
  death(_w, h) {
    if (!h.lolRules) return;
    h.lastMarked = null;
  },
};

// ---------------------------------------------------------------------------
// 7. Samira — Daredevil Impulse (Style 1..6, Melee Sword Bonus, Knockup, R Gate)
// ---------------------------------------------------------------------------
const SAMIRA_SOURCE_CODES: Readonly<Record<'AA' | SkillSlot, number>> = {
  AA: 1,
  Q: 2,
  W: 3,
  E: 4,
  R: 5,
};

function advanceSamiraStyle(w: RiftWorld, h: Hero, source: 'AA' | SkillSlot) {
  if (source === 'R') return;
  const code = SAMIRA_SOURCE_CODES[source];
  const active = (h.stacks.style_until ?? 0) > w.tick;
  const current = active ? (h.stacks.style ?? 0) : 0;
  const lastCode = active ? (h.stacks.samira_last_source ?? 0) : 0;
  h.stacks.style_until = w.tick + 120;
  if (lastCode !== code) {
    h.stacks.samira_last_source = code;
    h.stacks.style = Math.min(6, current + 1);
    refresh(h, w.tick);
  }
}

export const samira: ChampionHooks = {
  canCast(w, h, slot) {
    if (!h.lolRules) return true;
    if (slot === 'R') {
      return (h.stacks.style_until ?? 0) > w.tick && (h.stacks.style ?? 0) >= 6;
    }
    return true;
  },
  cast(w, h, slot) {
    if (!h.lolRules || slot !== 'R') return;
    const finishTick = w.tick + 40;
    h.stacks.style_until = Math.max(h.stacks.style_until ?? 0, finishTick);
    w.later(40, () => {
      h.stacks.style = 0;
      delete h.stacks.style_until;
      delete h.stacks.samira_last_source;
      refresh(h, w.tick);
    });
  },
  hit(w, h, u, token) {
    if (!h.lolRules || !token.slot || u.type !== 'hero' || u.side === h.side) return;
    advanceSamiraStyle(w, h, token.slot);
  },
  attackImpact(w, h, u) {
    if (!h.lolRules || u.type === 'structure' || u.type === 'ward') return;
    if (u.type === 'hero' && u.side !== h.side) {
      advanceSamiraStyle(w, h, 'AA');
      const cdKey = 'samira_knockup_cd_' + h.seatId;
      if (u.hp > 0 && isImmobilized(w, u) && (u.marks[cdKey]?.expiresTick ?? 0) <= w.tick) {
        setMark(w, h, u, cdKey, 1, 1, 200);
        airborne(w, u, 10, h);
      }
    }
    if (u.hp > 0 && distance2(h.position, u.position) <= 200 ** 2) {
      const base =
        2 + h.level + (0.035 + (0.07 * (h.level - 1)) / 17) * h.stats.attackDamage;
      const missingAmp = 1 + (u.maxHp - u.hp) / Math.max(1, u.maxHp);
      const dmg = Math.round(base * missingAmp);
      if (dmg > 0) w.damage(h, u, dmg, 'magic', 'effect');
    }
  },
  stats(h, tick) {
    if (!h.lolRules) return;
    const style = (h.stacks.style_until ?? 0) > tick ? (h.stacks.style ?? 0) : 0;
    if (style > 0) {
      h.stats.moveSpeed += Math.round((h.stats.moveSpeed * 275 * style) / 10000);
    }
  },
  tick(w, h) {
    if (!h.lolRules) return;
    if ((h.stacks.style ?? 0) > 0 && w.tick >= (h.stacks.style_until ?? 0)) {
      h.stacks.style = 0;
      delete h.stacks.style_until;
      delete h.stacks.samira_last_source;
      refresh(h, w.tick);
    }
  },
  death(w, h) {
    if (!h.lolRules) return;
    h.stacks.style = 0;
    delete h.stacks.style_until;
    delete h.stacks.samira_last_source;
    refresh(h, w.tick);
  },
};

// ---------------------------------------------------------------------------
// 9. Corki — Hextech Munitions (15% Pre-Mitigation Basic Attack True Damage)
// ---------------------------------------------------------------------------
export const corki: ChampionHooks = {
  attackImpact(w, h, u) {
    if (!h.lolRules || !u.hp || u.type === 'structure' || u.type === 'ward') return;
    const naturalCrit = critChanceBps(h) >= 10000 || h.critRun > 0;
    const sunderedCrit =
      !naturalCrit &&
      u.type === 'hero' &&
      h.passives.has('lightshield_strike') &&
      h.itemState?.sunderedSkyTargetReady[u.index] === w.tick + 160;
    const critBps = naturalCrit ? lolCritMultiplierBps(h) : sunderedCrit ? 17500 : 10000;
    const guardBps = (naturalCrit || sunderedCrit) && u.type === 'hero' && u.passives.has('crit_guard') ? 7500 : 10000;
    const preMitigationAd = (h.stats.attackDamage * critBps * guardBps) / 1e8;
    const bonusTrue = Math.round(preMitigationAd * 0.15);
    if (bonusTrue > 0) {
      w.damage(h, u, bonusTrue, 'true', 'effect');
    }
  },
};

// ---------------------------------------------------------------------------
// 10. Smolder — Dragon Practice & Tiered Super Scorcher Breath (25 / 125 / 225)
// ---------------------------------------------------------------------------
const smolderPracticedUnits = new WeakSet<Unit>();

function awardSmolderKillStack(h: Hero, u: Unit) {
  if ((u.type === 'minion' || u.type === 'monster') && !u.hp && !smolderPracticedUnits.has(u)) {
    smolderPracticedUnits.add(u);
    h.stacks.dragon_practice = (h.stacks.dragon_practice ?? 0) + 1;
  }
}

function awardSmolderHeroHit(h: Hero, u: Unit, token: CastToken) {
  if (u.type !== 'hero' || u.side === h.side) return;
  const seen = (token.contacts ??= new Set<number>());
  if (!seen.has(u.index)) {
    seen.add(u.index);
    h.stacks.dragon_practice = (h.stacks.dragon_practice ?? 0) + 1;
  }
}

function checkSmolderTier3Execute(w: RiftWorld, h: Hero, u: Unit) {
  if ((h.stacks.dragon_practice ?? 0) < 225) return;
  if (u.type === 'hero' && u.hp > 0 && u.stasis <= w.tick && u.hp * 1000 < u.maxHp * 65) {
    w.damage(h, u, u.hp + u.shield + u.maxHp, 'true', 'execute');
  }
}

function applySmolderTier3Burn(w: RiftWorld, h: Hero, u: Unit) {
  const stacks = h.stacks.dragon_practice ?? 0;
  if (stacks < 225 || !u.hp || u.type === 'structure' || u.type === 'ward') return;
  checkSmolderTier3Execute(w, h, u);
  if (!u.hp) return;
  const bonusAD = Math.max(0, h.stats.attackDamage - baseAttackDamage(h));
  const ap = h.stats.abilityPower;
  const burnPct = 0.04 + (0.02 * bonusAD) / 100 + (0.01 * ap) / 100 + (0.008 * stacks) / 100;
  const totalTrue = Math.max(1, Math.round(burnPct * u.maxHp));
  const mark = setMark(w, h, u, 'smolder_burn', 1, 1, 60);
  const pulses = 6;
  for (let i = 1; i <= pulses; i++) {
    w.later(i * 10, () => {
      if (u.marks.smolder_burn !== mark || !u.hp) return;
      const part = Math.round((totalTrue * i) / pulses) - Math.round((totalTrue * (i - 1)) / pulses);
      if (part > 0) {
        w.damage(h, u, part, 'true', 'effect');
        awardSmolderKillStack(h, u);
      }
      if (u.hp > 0) checkSmolderTier3Execute(w, h, u);
    });
  }
}

export const smolder: ChampionHooks = {
  homingP01: true,
  hit(w, h, u, token) {
    if (!h.lolRules || !token.slot) return;
    const slot = token.slot;
    const alreadyCountedW = slot === 'W' && Boolean(token.contacts?.has(u.index));
    awardSmolderHeroHit(h, u, token);
    if (slot === 'Q') awardSmolderKillStack(h, u);

    const stacks = h.stacks.dragon_practice ?? 0;
    if (u.hp > 0 && stacks > 0 && u.type !== 'structure' && u.type !== 'ward') {
      const bonusMagic =
        slot === 'Q'
          ? Math.round(0.4 * stacks)
          : slot === 'W' && !alreadyCountedW
            ? Math.round(0.55 * stacks)
            : slot === 'R'
              ? Math.round(0.5 * stacks)
              : 0;
      if (bonusMagic > 0) {
        w.damage(h, u, bonusMagic, 'magic', 'effect');
        if (slot === 'Q') awardSmolderKillStack(h, u);
      }
    }

    if (slot !== 'Q' || token.opened) return;
    token.opened = true;
    applySmolderTier3Burn(w, h, u);

    if (stacks < 25) return;
    const qPrim = h.spec.kit.Q.primitives[0];
    const qDamageSpec = qPrim && 'damage' in qPrim ? qPrim.damage : undefined;
    const rank = Math.max(1, token.rank ?? h.skills.Q.rank);
    const splashed = new Set<Unit>([u]);

    // Tier 1 (>= 25 stacks): 150-radius AoE splash around primary target.
    for (const foe of w.enemiesIn(h, u.position, 150)) {
      if (splashed.has(foe) || !foe.hp || foe.type === 'structure' || foe.type === 'ward') continue;
      splashed.add(foe);
      awardSmolderHeroHit(h, foe, token);
      if (qDamageSpec) w.damage(h, foe, skillPower(h, qDamageSpec, rank, foe), 'physical', 'spell', false, token);
      const magicBonus = Math.round(0.4 * (h.stacks.dragon_practice ?? 0));
      if (foe.hp > 0 && magicBonus > 0) w.damage(h, foe, magicBonus, 'magic', 'effect');
      awardSmolderKillStack(h, foe);
      if (foe.hp > 0) applySmolderTier3Burn(w, h, foe);
    }

    // Tier 2 (>= 125 stacks): 75% damage in a 300-unit cone behind primary target.
    if (stacks >= 125) {
      const castOrigin = token.origin ?? h.position;
      const dirAim =
        distance2(castOrigin, u.position) > 0 ? u.position : headingAim(u.position, h.heading, 300);
      const dx = dirAim.x - castOrigin.x;
      const dy = dirAim.y - castOrigin.y;
      const dirLen = Math.hypot(dx, dy) || 1;
      const cosHalf = Math.cos((70 * Math.PI) / 360);
      for (const foe of w.enemiesIn(h, u.position, 300)) {
        if (splashed.has(foe) || !foe.hp || foe.type === 'structure' || foe.type === 'ward') continue;
        const rx = foe.position.x - u.position.x;
        const ry = foe.position.y - u.position.y;
        const rLen = Math.hypot(rx, ry);
        if (rLen > 0 && rx * dx + ry * dy < rLen * dirLen * cosHalf) continue;
        splashed.add(foe);
        awardSmolderHeroHit(h, foe, token);
        if (qDamageSpec) {
          w.damage(h, foe, Math.round(0.75 * skillPower(h, qDamageSpec, rank, foe)), 'physical', 'spell', false, token);
        }
        const magicCone = Math.round(0.75 * 0.4 * (h.stacks.dragon_practice ?? 0));
        if (foe.hp > 0 && magicCone > 0) w.damage(h, foe, magicCone, 'magic', 'effect');
        awardSmolderKillStack(h, foe);
        if (foe.hp > 0) applySmolderTier3Burn(w, h, foe);
      }
    }
  },
};

// ---------------------------------------------------------------------------
// 11. Blitzcrank — Mana Barrier / Overdrive / Power Fist / Static Field
// ---------------------------------------------------------------------------
export const blitzcrank: ChampionHooks = {
  takeDamage(w, h) {
    if (!h.hp || w.tick < h.hookReady || h.hp >= Math.round(h.maxHp * numberAt(h, 'P', 'HealthThreshold'))) return;
    h.hookReady = w.tick + ticksAt(h, 'P', 'Cooldown');
    shield(w, h, h, Math.round(frozenCalculation(h, 'P', 'ShieldAmount')), ticksAt(h, 'P', 'ShieldDuration'), 'mana_barrier');
  },
  primitive({ w, h, p, rank, token, aim }) {
    if (p.id === 'P18' && p.moveSpeedBps) {
      h.skills.W.activeUntil = w.tick + ticksAt(h, 'W', 'Duration');
      w.skills.apply(h, { ...p, moveSpeedBps: 0, attackSpeedBps: Math.round(10000 * numberAt(h, 'W', 'AttackSpeedMod')) }, aim, null, rank, token);
      return true;
    }
    if (p.id === 'P29' && p.control) {
      w.skills.apply(h, { ...p, control: undefined }, aim, null, rank, token);
      return true;
    }
    if (p.id === 'P06' && token.slot === 'R') {
      for (const u of w.enemiesIn(h, h.position, numberAt(h, 'R', 'ActiveRange'))) {
        if (w.skills.resisted(u, token)) continue;
        if (u.type === 'hero' && u.shield > 0) absorbShield(w, u, u.shield);
        if (w.skills.hit(h, u, p.damage, rank, token) && u.hp && (u.type === 'hero' || u.type === 'minion') &&
          (u.type !== 'hero' || !u.hooks?.controlImmune?.(w, u)))
          u.silenced = Math.max(u.silenced, w.tick + controlDuration(u, ticksAt(h, 'R', 'SilenceDuration'), w.tick));
      }
      return true;
    }
  },
  attackImpact(w, h, u, attack) {
    if (!u.hp || u.type === 'structure' || u.type === 'ward') return;
    if (attack?.empower?.token.slot === 'E') airborne(w, u, ticksAt(h, 'E', 'CCDuration'), h);
    if (!h.skills.R.rank || h.skills.R.cooldownTicks) return;
    const delay = ticksAt(h, 'R', 'ZapCountdown'), power = frozenCalculation(h, 'R', 'PassiveDamage', u);
    setMark(w, h, u, 'static_field', 1, 1, delay);
    w.later(delay, () => { if (u.hp) w.damage(h, u, power, 'magic', 'effect'); });
  },
  stats(h, tick) {
    const until = h.skills.W.activeUntil;
    if (!until || until <= tick) return;
    const age = ticksAt(h, 'W', 'Duration') - (until - tick);
    const min = numberAt(h, 'W', 'MoveSpeedModMin'), max = numberAt(h, 'W', 'MoveSpeedMod');
    h.stats.moveSpeed = Math.round(h.stats.moveSpeed * (1 + min + (max - min) * Math.max(0, 1 - age / ticksAt(h, 'W', 'MoveSpeedModMinTime'))));
  },
  tick(w, h) {
    const until = h.skills.W.activeUntil;
    if (!until) return;
    if (w.tick >= until) {
      delete h.skills.W.activeUntil;
      slow(w, h, Math.round(10000 * numberAt(h, 'W', 'MoveSpeedModReduction')), ticksAt(h, 'W', 'SlowDuration'), h);
    }
    if ((until - w.tick) % 5 === 0) refresh(h, w.tick);
  },
};

// ---------------------------------------------------------------------------
// 12. Nautilus — Staggering Blow & Dredge Line (Q) Midpoint Auto-Pull / Terrain
// ---------------------------------------------------------------------------
export const nautilus: ChampionHooks = {
  attackImpact(w, h, u) {
    if (!h.lolRules || !u.hp || u.type === 'structure' || u.type === 'ward') return;
    if ((u.marks.staggering_blow_cd?.expiresTick ?? 0) > w.tick) return;
    setMark(w, h, u, 'staggering_blow_cd', 1, 1, 120);
    w.damage(h, u, 14 + 6 * (h.level - 1), 'physical', 'effect');
    if (u.hp > 0) {
      const rootTicks = 15 + Math.round((15 * (h.level - 1)) / 17);
      if (u.type === 'hero') hardControl(w, h, u, 'root', rootTicks);
      else u.stunned = Math.max(u.stunned, w.tick + rootTicks);
    }
  },
  cast(_w, h, slot, _target, token) {
    if (!h.lolRules || slot !== 'Q') return;
    delete token.recast;
    closeRecast(h, 'Q');
  },
  hit(w, h, u, token) {
    if (!h.lolRules || token.slot !== 'Q') return;
    closeRecast(h, 'Q');
    if (token.opened) return;
    token.opened = true;
    const mid = point((h.position.x + u.position.x) / 2, (h.position.y + u.position.y) / 2);
    const halfDist = Math.sqrt(distance2(h.position, mid));
    const nautilusGoal = w.nav.landing(h.position, halfDist > 24 ? toward(mid, h.position, 20) : mid, false);
    if (h.hp > 0) forceMove(w, h, h, nautilusGoal, 6);
    if (u.hp > 0) {
      const enemyGoal = w.nav.landing(u.position, halfDist > 24 ? toward(mid, u.position, 20) : mid, false);
      if (u.type === 'hero') {
        hardControl(w, h, u, 'root', 10);
        forceMove(w, h, u, enemyGoal, 6);
      } else if (u.type === 'minion') {
        u.stunned = Math.max(u.stunned, w.tick + 10);
        forceMove(w, h, u, enemyGoal, 6);
      } else if (u.type === 'monster') {
        u.stunned = Math.max(u.stunned, w.tick + 10);
      }
    }
  },
  primitive(c) {
    const { w, h, p, aim, origin, rank, token } = c;
    if (!h.lolRules || token.slot !== 'Q') return;
    if (p.id === 'P23') return true;
    if (p.id !== 'P03') return;
    const anchor = w.skills.launch(h, { ...p, canPierceTerrain: false }, aim, rank, token, undefined, undefined, origin);
    let hitEnemy = false;
    let terrainPulled = false;
    anchor.onContact = (u) => {
      if (u.type === 'ward' || u.type === 'structure') return 'pierce';
      hitEnemy = true;
      if (u.type === 'hero') {
        if (!anchor.threatened.has(u.index)) u.bill.hookExposure.attempts++;
        u.bill.hookExposure.hits++;
      }
      w.skills.hit(h, u, p.damage, rank, token);
      return 'stop';
    };
    anchor.onTravel = (from, to) => {
      if (hitEnemy || terrainPulled) return;
      if (!w.nav.clear(from, anchor.position)) {
        terrainPulled = true;
        closeRecast(h, 'Q');
        if (h.hp > 0 && h.rooted <= w.tick && !w.skills.grounded(h)) {
          const wallLanding = w.nav.landing(h.position, to, false);
          forceMove(w, h, h, wallLanding, 6);
        }
        h.skills.Q.cooldownTicks = Math.round(h.skills.Q.cooldownTicks * 0.5);
        const manaCost = h.spec.kit.Q.manaCostByRank[Math.max(0, rank - 1)] ?? 60;
        h.mana = Math.min(h.maxMana, h.mana + Math.round(manaCost * 0.5));
      }
    };
    return true;
  },
};

// ---------------------------------------------------------------------------
// 13. Morgana — Soul Siphon (18% Spell/Effect Post-Mitigation Vamp)
// ---------------------------------------------------------------------------
export const morgana: ChampionHooks = {
  canCast(w,h,slot,target) {
    if (slot === 'E') return target?.type === 'hero' && target.side === h.side;
    return slot !== 'R' || w.teams[opposite(h.side)].some(u=>u.hp && u.stasis <= w.tick &&
      distance2(h.position,u.position) <= h.spec.kit.R.primitives[0]!.range ** 2 && !w.untargetableFrom(u,h));
  },
  primitive(c) {
    const {w,h,p,rank,target,aim,token} = c;
    if (p.id === 'P01' && token.slot === 'Q') {
      delete token.tether;
      token.onImpact = u => hardControl(w,h,u,'root',ticksAt(h,'Q','RootDuration'));
      return;
    }
    if (p.id === 'P19' && token.slot === 'W') {
      const center = placement(h.position,aim,p.range);
      const f = w.skills.field(h,p.id,center,{shape:'circle',center,radius:p.radius},w.tick+p.durationTicks);
      const amp = numberAt(h,'W','MissingHealthAmpPercent'), monster = numberAt(h,'W','MonsterMod')/100;
      f.zone = { spec:p, rank, token, factor:u => (1+amp*(1-u.hp/u.maxHp)) * (u.type === 'monster' ? monster : 1) };
      f.impact = w.tick; f.slot = 'W';
      w.skills.addZone(f);
      return true;
    }
    if (token.slot === 'E' && target?.type === 'hero') {
      magicShield(w,h,target,Math.round(frozenCalculation(h,'E','TotalShieldStrength')),ticksAt(h,'E','ShieldDuration'),'E',true);
      return true;
    }
    if (token.slot !== 'R') return;
    if (p.id !== 'P06') return true;
    const life = ticksAt(h,'R','ChainDuration'), end = w.tick+life;
    const chained = new Set<Hero>();
    for (const u of w.teams[opposite(h.side)]) {
      if (!u.hp || distance2(h.position,u.position) > p.range**2 || !w.skills.hit(h,u,p.damage,rank,token) || !u.hp) continue;
      chained.add(u);
    }
    const check = () => {
      if (!h.hp) return;
      for (const u of chained) {
        if (!u.hp || distance2(h.position,u.position)>p.range**2) { chained.delete(u); continue; }
        if (w.tick === end) {
          if (w.skills.hit(h,u,p.damage,rank,nextImpact(token))) hardControl(w,h,u,'stun',ticksAt(h,'R','StunDuration'));
        } else slow(w,u,numberAt(h,'R','SlowPercent')*100,2,h);
      }
      if (!chained.size || w.tick >= end) return;
      h.fast = w.tick+2; h.fastBps = numberAt(h,'R','HastePercent')*100;
      w.later(1,check);
    };
    check();
    return true;
  },
  outgoingDamage(w, h, target, amount, hit) {
    if (!h.lolRules || !h.hp || amount <= 0 || target.side === h.side) return;
    if (hit !== 'spell' && hit !== 'effect') return;
    const eligible =
      target.type === 'hero' ||
      target.type === 'monster' ||
      (target.type === 'minion' && (target.kind === 'siege' || target.kind === 'super'));
    if (!eligible) return;
    const before = h.hp;
    heal(w,h,h,Math.round(amount*numberAt(h,'P','HealPercent')/100));
    if (h.hp > before && h.skills.W.cooldownTicks > 0) {
      const cd = h.spec.kit.W.cooldownTicksByRank[h.skills.W.rank-1] ?? 0;
      h.skills.W.cooldownTicks = Math.max(0,h.skills.W.cooldownTicks - Math.round(cd*numberAt(h,'W','CDRefundPercent')));
    }
  },
};

// ---------------------------------------------------------------------------
// 14. Leona — Sunlight Ally Detonation & Zenith Blade (E) Last-Champion Dash
// ---------------------------------------------------------------------------
const sunlightAttached = new WeakSet<Unit>();

function applyLeonaSunlight(w: RiftWorld, leonaHero: Hero, u: Unit) {
  if (!u.hp || u.side === leonaHero.side || u.type === 'structure' || u.type === 'ward') return;
  setMark(w, leonaHero, u, 'sunlight', 1, 1, 30);
  if (sunlightAttached.has(u)) return;
  sunlightAttached.add(u);
  const prior = u.afterHit;
  const listener: NonNullable<Unit['afterHit']> = (world, source, dealt, hitKind: Hit) => {
    prior?.(world, source, dealt, hitKind);
    const mark = u.marks.sunlight;
    if (!mark || mark.expiresTick <= world.tick || dealt <= 0) return;
    const caster = world.heroes[mark.sourceSeat];
    const actor = owner(source);
    if (!actor || actor === caster || actor.side !== caster.side) return;
    delete u.marks.sunlight;
    if (u.hp > 0) {
      world.damage(caster, u, 32 + 8 * (caster.level - 1), 'magic', 'proc', false, undefined, actor);
    }
  };
  u.afterHit = listener;
}

export const leona: ChampionHooks = {
  cast(_w, h, slot, _target, token) {
    if (!h.lolRules || slot !== 'E') return;
    delete token.recast;
    closeRecast(h, 'E');
  },
  hit(w, h, u, token) {
    if (!h.lolRules || !token.slot) return;
    applyLeonaSunlight(w, h, u);
    if (token.slot === 'E') closeRecast(h, 'E');
  },
  attackImpact(w, h, u, released) {
    if (!h.lolRules) return;
    if (released?.empower?.token.slot === 'Q') {
      applyLeonaSunlight(w, h, u);
    }
  },
  primitive(c) {
    const { w, h, p, aim, origin, rank, token } = c;
    if (!h.lolRules || token.slot !== 'E') return;
    if (p.id === 'P23') return true;
    if (p.id !== 'P02') return;
    let lastChampionHit: Hero | null = null;
    let dashed = false;
    const bladeRange = p.range || 875;
    const blade = w.skills.launch(
      h,
      { ...p, range: bladeRange, canPierceTerrain: true },
      aim,
      rank,
      token,
      bladeRange,
      undefined,
      origin
    );
    token.onImpact = (u) => {
      if (u.type === 'hero' && u.side !== h.side) lastChampionHit = u;
    };
    const finishZenith = () => {
      if (dashed) return;
      dashed = true;
      closeRecast(h, 'E');
      if (!lastChampionHit || !lastChampionHit.hp || !h.hp) return;
      hardControl(w, h, lastChampionHit, 'root', 10);
      if (h.rooted > w.tick || w.skills.grounded(h)) return;
      const dist = Math.sqrt(distance2(h.position, lastChampionHit.position));
      const behind =
        dist > 0
          ? toward(h.position, lastChampionHit.position, dist + 60)
          : headingAim(lastChampionHit.position, h.heading, 60);
      h.dash = {
        end: w.nav.landing(lastChampionHit.position, behind, true),
        remaining: 6,
        through: true,
        hit: new Set(),
        rank,
        token,
      };
    };
    blade.onRangeEnd = finishZenith;
    return true;
  },
};

// ---------------------------------------------------------------------------
// 15. Nami — Surging Tides (Decaying Flat MS on W/E Ally & Q/R Touch, 2x on R)
// ---------------------------------------------------------------------------
function applySurgingTides(w: RiftWorld, namiHero: Hero, ally: Hero, multiplier = 1) {
  if (!ally.hp) return;
  const flatMs = Math.round(frozenCalculation(namiHero, 'P', 'TotalMSBonus')) * multiplier;
  const peakBps = Math.round((flatMs * 10000) / Math.max(1, ally.stats.moveSpeed * 2));
  const mark = setMark(w, namiHero, ally, 'surging_tides', 1, 1, 30, flatMs);
  ally.fastBps = Math.max(ally.fast > w.tick ? ally.fastBps : 0, peakBps);
  ally.fast = Math.max(ally.fast, mark.expiresTick);
  for (const stepTicks of [6, 12, 18, 24] as const) {
    w.later(stepTicks, () => {
      if (ally.marks.surging_tides === mark && ally.hp && ally.fast === mark.expiresTick) {
        ally.fastBps = Math.round((peakBps * (30 - stepTicks)) / 30);
      }
    });
  }
}

export const nami: ChampionHooks = {
  canCast(_w, h, slot, target) {
    return !h.lolRules || (slot !== 'W' && slot !== 'E') || target?.type === 'hero';
  },
  primitive(c) {
    const { w, h, p, aim, origin, target, rank, token } = c;
    if (!h.lolRules) return;
    if (token.slot === 'W' && target?.type === 'hero') {
      // The dual-target dispatch schedules just one of the two opening branches.
      const blast = h.spec.kit.W.primitives.find(x => x.id === 'P04')!;
      const touched = new Set<Hero>();
      const multiplier = 1 + frozenCalculation(h, 'W', 'BounceScaling', undefined, rank);
      const bounce = (u: Hero) => {
        if (!u.hp || u.stasis > w.tick || w.untargetableFrom(u, h)) return;
        const factor = multiplier ** touched.size;
        touched.add(u);
        if (u.side === h.side) {
          heal(w, h, u, factor * frozenCalculation(h, 'W', 'TotalHeal', u, rank));
          onRuneAid(w, h, u);
          applySurgingTides(w, h, u);
        } else w.skills.hit(h, u, blast.damage, rank, token, factor);
        if (touched.size >= numberAt(h, 'W', 'MaxTargets', rank)) return;
        const next = w.teams[opposite(u.side)]
          .filter(v => v.hp && !touched.has(v) && v.stasis <= w.tick && !w.untargetableFrom(v, h) &&
            distance2(u.position, v.position) <= 800 ** 2 && (v.side === h.side || w.fog.visibleTo(h, v)))
          .sort((a, b) => distance2(u.position, a.position) - distance2(u.position, b.position) || a.index - b.index)[0];
        if (next) w.later(Math.max(10, Math.ceil(Math.sqrt(distance2(u.position, next.position)) / 75)), () => bounce(next));
      };
      bounce(target);
      return true;
    }
    if (token.slot === 'Q' && p.id === 'P04') {
      const center = p.range ? placement(origin, aim, p.range) : { ...origin };
      w.later(p.detonationTicks, () => {
        if (token.cancelled) return;
        for (const ally of w.teams[h.side]) {
          if (ally.hp && distance2(ally.position, center) <= (p.radius + ally.radius) ** 2) {
            applySurgingTides(w, h, ally, 1);
          }
        }
      });
      return;
    }
    if (token.slot === 'E' && p.id === 'P29' && target?.type === 'hero') {
      applySurgingTides(w, h, target);
      const mark = setMark(w, h, target, 'tidecallers_blessing', p.attacks, p.attacks, p.durationTicks, undefined,
        current => { if (current) delete target.tidecallerHit; });
      const spent = new WeakSet<CastToken>();
      // Independent of the recipient's own empowered attack and any Milio enchantment.
      target.tidecallerHit = (world, bearer, u, _hit, cast) => {
        if (!u.hp || u.type === 'ward' || u.type === 'structure' || !bearer.hp || mark.expiresTick <= world.tick) return;
        const key = cast?.credit ?? cast;
        if (key && spent.has(key)) return;
        if (key) spent.add(key);
        if (--mark.stacks === 0) {
          delete bearer.marks.tidecallers_blessing;
          delete bearer.tidecallerHit;
        }
        world.damage(h, u, frozenCalculation(h, 'E', 'TotalDamage', u, rank), 'magic', 'effect', false, undefined, bearer);
        if (u.hp) slow(world, u, Math.round(10000 * frozenCalculation(h, 'E', 'TotalSlow', u, rank)), ticksAt(h, 'E', 'SlowDuration'), h);
        world.skills.landed(h, u, token);
      };
      return true;
    }
    if (token.slot === 'R' && p.id === 'P02') {
      const wave = w.skills.launch(h, p, aim, rank, token, undefined, undefined, origin);
      const touched = new Set<Hero>();
      const sweep = (from: Vec2, to: Vec2) => {
        for (const ally of w.teams[h.side]) {
          if (!ally.hp || touched.has(ally)) continue;
          if (segmentDistance2(ally.position, from, to) <= (ally.radius + p.width / 2) ** 2) {
            touched.add(ally);
            applySurgingTides(w, h, ally, 2);
          }
        }
      };
      sweep(origin, origin);
      wave.onTravel = sweep;
      const start = { ...origin };
      wave.onContact = (u, contact) => {
        if (w.skills.hit(h, u, p.damage, rank, token)) {
          airborne(w, u, ticksAt(h, 'R', 'KnockupDuration'), h);
          const duration = Math.min(numberAt(h, 'R', 'MaxSlowDuration'),
            numberAt(h, 'R', 'MinSlowDuration') + Math.sqrt(distance2(start, contact)) * numberAt(h, 'R', 'DistToSlowRatio'));
          slow(w, u, 100 * numberAt(h, 'R', 'SlowAmount'), Math.round(duration * 20), h);
        }
        return 'pierce';
      };
      return true;
    }
  },
};

// ---------------------------------------------------------------------------
// 16. Alistar — Triumphant Roar, Headbutt/Pulverize, Trample and Unbreakable Will.
function triggerTriumphantRoar(w: RiftWorld, h: Hero, immediate = false) {
  if (!h.hp || (!immediate && ((h.stacks.triumphant_roar ?? 0) < numberAt(h, 'P', 'PassiveMaxStacks') || w.tick < h.hookReady))) return;
  h.stacks.triumphant_roar = 0;
  h.hookReady = w.tick + ticksAt(h, 'P', 'PassiveCooldown');
  heal(w, h, h, frozenCalculation(h, 'P', 'BaseHeal'));
  const radius = numberAt(h, 'P', 'castRange');
  for (const ally of w.teams[h.side]) {
    if (ally !== h && ally.hp && distance2(h.position, ally.position) <= radius ** 2)
      heal(w, h, ally, frozenCalculation(h, 'P', 'AllyHeal'));
  }
}

function addAlistarRoarStack(w: RiftWorld, h: Hero) {
  h.stacks.triumphant_roar = Math.min(numberAt(h, 'P', 'PassiveMaxStacks'), (h.stacks.triumphant_roar ?? 0) + 1);
  triggerTriumphantRoar(w, h);
}

const pulverizeCombo = new WeakSet<CastToken>();
export const alistar: ChampionHooks = {
  breaksControl(h, slot) { return h.lolRules && slot === 'R'; },
  cast(w, h, slot) {
    if (!h.lolRules) return;
    if (slot === 'E') {
      h.stacks.trample = 0;
      delete h.stacks.tramplePulse;
      h.skills.E.activeUntil = w.tick + ticksAt(h, 'E', 'Duration');
    }
    if (slot === 'R') {
      useQuicksilver(w, h);
      h.airborneUntil = 0;
      h.forcedMove = null;
      w.displaced.delete(h);
    }
  },
  incomingMultiplier(w, h, _source, _hit, type) {
    return h.lolRules && type !== 'true' && h.form?.p.formId === 'unbreakable_will' && h.form.until > w.tick
      ? 10000 - 100 * numberAt(h, 'R', 'RDamageReduction') : 10000;
  },
  primitive({ w, h, p, target, aim, token, rank }) {
    if (!h.lolRules) return;
    if (token.slot === 'E' && p.id === 'P29') return true;
    const dash = h.dash;
    if (!dash || dash.token.slot !== 'W') return;
    if (token.slot === 'W' && p.id === 'P25' && target) {
      const from = token.origin ?? { ...h.position };
      dash.landing = () => {
        if (!target.hp || !w.skills.hit(h, target, p.damage, rank, token)) return;
        if (!pulverizeCombo.has(token))
          forceMove(w, h, target, toward(target.position, from, -p.knockbackDistance), p.knockbackTicks);
      };
      return true;
    }
    if (token.slot === 'Q' && p.id === 'P04') {
      pulverizeCombo.add(dash.token);
      const land = dash.landing;
      dash.landing = () => { land?.(); w.skills.apply(h, p, aim, target, rank, token); };
      return true;
    }
  },
  nearbyDeath(w, h, u) {
    if (!h.lolRules || !h.hp || u.side === h.side || distance2(h.position, u.position) > numberAt(h, 'P', 'castRange') ** 2) return;
    if (u.type === 'hero') triggerTriumphantRoar(w, h, true);
    else if (u.type === 'minion' || u.type === 'monster') addAlistarRoarStack(w, h);
  },
  hit(w, h, u, token) {
    if (!h.lolRules || u.type !== 'hero' || u.side === h.side) return;
    if (token.slot === 'Q' || token.slot === 'W') addAlistarRoarStack(w, h);
    if (token.slot !== 'E' || h.stacks.tramplePulse === w.tick) return;
    h.stacks.tramplePulse = w.tick;
    const max = numberAt(h, 'E', 'MaxStacks');
    if ((h.stacks.trample ?? 0) >= max) return;
    h.stacks.trample = (h.stacks.trample ?? 0) + 1;
    if (h.stacks.trample !== max) return;
    const p = h.spec.kit.E.primitives.find(x => x.id === 'P29')!;
    const until = w.tick + ticksAt(h, 'E', 'FullChargeDuration');
    h.empower = { p, left: 1, rank: token.rank ?? h.skills.E.rank, token, until, championsOnly: true };
    h.skills.E.activeUntil = until;
  },
  attackReach(w, h, u) {
    if (u.type === 'hero' && h.empower?.token.slot === 'E' && h.empower.until > w.tick)
      return h.stats.attackRange + numberAt(h, 'E', 'BonusAARange');
  },
  attackImpact(w, h, u, released) {
    if (h.lolRules && u.type === 'hero' && u.side !== h.side && released?.empower?.token.slot === 'E') addAlistarRoarStack(w, h);
  },
  tick(w, h) {
    if (!h.lolRules || !h.hp) return;
    if (h.stacks.trample && (h.skills.E.activeUntil ?? 0) <= w.tick) delete h.stacks.trample;
    if (h.stacks.triumphant_roar && w.tick >= h.hookReady) triggerTriumphantRoar(w, h);
  },
};

// ---------------------------------------------------------------------------
// 17. Soraka — Salvation (+70% Bonus MS Toward <40% HP Allies Within 2,500)
// ---------------------------------------------------------------------------
export const soraka: ChampionHooks = {
  moveSpeed(w, h, dx, dy) {
    if (!h.lolRules) return 0;
    const moveLen2 = dx * dx + dy * dy;
    if (moveLen2 <= 0) return 0;
    const cosThreshold2 = 0.45 * 0.45;
    for (const ally of w.teams[h.side]) {
      if (ally === h || !ally.hp || ally.hp * 100 >= ally.maxHp * 40) continue;
      const ax = ally.position.x - h.position.x;
      const ay = ally.position.y - h.position.y;
      const dist2 = ax * ax + ay * ay;
      if (dist2 === 0 || dist2 > 2500 ** 2) continue;
      const dot = dx * ax + dy * ay;
      if (dot > 0 && dot * dot >= cosThreshold2 * moveLen2 * dist2) {
        return Math.round(2 * h.stats.moveSpeed * 0.7);
      }
    }
    return 0;
  },
};

// ---------------------------------------------------------------------------
// 18. Janna — Tailwind (+6% MS Toward Allies, +6% Ally Haste, 30% Bonus MS On-Hit)
// ---------------------------------------------------------------------------
function jannaBonusRiotMs(w: RiftWorld, h: Hero): number {
  const baseRiotMs = h.spec.baseStats.moveSpeed * 2;
  const currentFlatRiotMs = h.stats.moveSpeed * 2;
  const hasteBonus = h.fast > w.tick ? (currentFlatRiotMs * h.fastBps) / 10000 : 0;
  return Math.max(0, currentFlatRiotMs - baseRiotMs + hasteBonus);
}

export const janna: ChampionHooks = {
  homingP01: true,
  moveSpeed(w, h, dx, dy) {
    if (!h.lolRules) return 0;
    const moveLen2 = dx * dx + dy * dy;
    if (moveLen2 <= 0) return 0;
    for (const ally of w.teams[h.side]) {
      if (ally === h || !ally.hp) continue;
      const ax = ally.position.x - h.position.x;
      const ay = ally.position.y - h.position.y;
      const dist2 = ax * ax + ay * ay;
      if (dist2 === 0 || dist2 > 1200 ** 2) continue;
      if (dx * ax + dy * ay > 0) {
        return Math.round(2 * h.stats.moveSpeed * 0.06);
      }
    }
    return 0;
  },
  tick(w, h) {
    if (!h.lolRules || !h.hp) return;
    for (const ally of w.teams[h.side]) {
      if (ally === h || !ally.hp || distance2(h.position, ally.position) > 1200 ** 2) continue;
      const intent = w.moveIntent(ally);
      const goal = intent ? undefined : directed(ally);
      const mx = intent ? intent.x : goal ? goal.x - ally.position.x : ally.velocity.x;
      const my = intent ? intent.y : goal ? goal.y - ally.position.y : ally.velocity.y;
      if (mx === 0 && my === 0) continue;
      const toJannaX = h.position.x - ally.position.x;
      const toJannaY = h.position.y - ally.position.y;
      if (mx * toJannaX + my * toJannaY > 0) {
        ally.fastBps = Math.max(ally.fast > w.tick ? ally.fastBps : 0, 600);
        ally.fast = Math.max(ally.fast, w.tick + 5);
      }
    }
  },
  attackImpact(w, h, u) {
    if (!h.lolRules || !u.hp || u.type === 'structure' || u.type === 'ward') return;
    const bonus = Math.round(0.3 * jannaBonusRiotMs(w, h));
    if (bonus > 0) w.damage(h, u, bonus, 'magic', 'effect');
  },
  hit(w, h, u, token) {
    if (!h.lolRules || token.slot !== 'W' || !u.hp) return;
    const wPrim = h.spec.kit.W.primitives[0];
    const alreadyHasFlatMsRatio =
      wPrim && 'damage' in wPrim && Boolean(wPrim.damage.extraRatiosBpsByRank?.bonusMoveSpeed);
    const unaccountedMs = alreadyHasFlatMsRatio
      ? h.fast > w.tick
        ? (h.stats.moveSpeed * 2 * h.fastBps) / 10000
        : 0
      : jannaBonusRiotMs(w, h);
    const extraMagic = Math.round(0.3 * Math.max(0, unaccountedMs));
    if (extraMagic > 0) w.damage(h, u, extraMagic, 'magic', 'effect');
    const rank = Math.max(1, token.rank ?? h.skills.W.rank);
    slow(w, u, 2000 + 400 * (rank - 1), 40, h);
  },
};

// ---------------------------------------------------------------------------
// 19. Sona — Power Chord (Staccato / Diminuendo / Tempo) & Accelerando Haste
// ---------------------------------------------------------------------------
function addAccelerando(h: Hero, amount = 1) {
  const current = h.stacks.accelerando ?? 0;
  if (current >= 120) {
    h.skills.R.cooldownTicks = Math.max(0, h.skills.R.cooldownTicks - 30);
    return;
  }
  h.stacks.accelerando = Math.min(120, current + amount);
}

export const sona: ChampionHooks = {
  cast(w, h, slot) {
    if (!h.lolRules) return;
    if (slot === 'Q' || slot === 'W' || slot === 'E') {
      h.stacks.power_chord = Math.min(3, (h.stacks.power_chord ?? 0) + 1);
      h.stacks.lastChord = slot === 'Q' ? 1 : slot === 'W' ? 2 : 3;
      const acc = h.stacks.accelerando ?? 0;
      if (acc > 0 && h.skills[slot].cooldownTicks > 0) {
        const rank = Math.max(1, h.skills[slot].rank);
        const baseTicks = h.spec.kit[slot].cooldownTicksByRank[rank - 1] ?? h.skills[slot].cooldownTicks;
        const currentCd = h.skills[slot].cooldownTicks;
        const currentDenom = currentCd > 0 ? (baseTicks * 100) / currentCd : 100;
        h.skills[slot].cooldownTicks = Math.max(1, Math.round((baseTicks * 100) / (currentDenom + acc * 0.5)));
      }
      if (slot === 'W') {
        h.stacks.sona_w_heal_tick = w.tick;
        h.stacks.sona_w_acc_awarded = 0;
      }
    }
  },
  primitive(c) {
    if (c.h.lolRules && c.token.slot === 'W' && c.p.id === 'P17' && c.p.mode === 'heal') {
      c.h.stacks.sona_w_heal_tick = c.w.tick;
    }
  },
  allyAid(w, observer, source, target, amount, kind) {
    if (!observer.lolRules || observer !== source || kind !== 'heal' || amount <= 0 || target === observer) return;
    if ((observer.stacks.sona_w_heal_tick ?? -1) === w.tick && !observer.stacks.sona_w_acc_awarded) {
      observer.stacks.sona_w_acc_awarded = 1;
      addAccelerando(observer, 1);
    }
  },
  hit(_w, h, u, token) {
    if (!h.lolRules || token.slot !== 'Q' || u.type !== 'hero' || u.side === h.side) return;
    const contacts = (token.contacts ??= new Set<number>());
    if (contacts.size < 2 && !contacts.has(u.index)) {
      contacts.add(u.index);
      addAccelerando(h, 1);
    }
  },
  attackImpact(w, h, u) {
    if (!h.lolRules || !u.hp || u.type === 'structure' || u.type === 'ward') return;
    if ((h.stacks.power_chord ?? 0) < 3) return;
    h.stacks.power_chord = 0;
    const lastChord = h.stacks.lastChord ?? 1;
    const base =
      20 + Math.round((220 * (h.level - 1)) / 17) + Math.round(0.2 * h.stats.abilityPower);
    const chordDmg = Math.round(base * (lastChord === 1 ? 1.4 : 1));
    w.damage(h, u, chordDmg, 'magic', 'effect');
    if (!u.hp) return;
    if (lastChord === 2) {
      setMark(w, h, u, 'diminuendo', 1, 1, 60, 2500);
      if (u.type === 'hero') {
        statDrain(w, h, u, 'attackDamage', Math.round(u.stats.attackDamage * 0.25), 60);
      }
    } else if (lastChord === 3) {
      slow(w, u, 5000, 40, h);
    }
  },
  incomingMultiplier(w, h, source) {
    if (!h.lolRules || !source) return 10000;
    const attacker = owner(source) ?? source;
    return (attacker.marks.diminuendo?.expiresTick ?? 0) > w.tick ? 7500 : 10000;
  },
};

// ---------------------------------------------------------------------------
// 20. Renata Glasc — Leverage (% Max HP Magic Mark + Allied Second Proc)
// ---------------------------------------------------------------------------
const leverageAttached = new WeakSet<Unit>();

function renataLeverageDamage(renataHero: Hero, target: Unit): number {
  const pct =
    0.01 +
    (0.01 * (renataHero.level - 1)) / 17 +
    (0.02 * renataHero.stats.abilityPower) / 100;
  const raw = Math.max(1, Math.round(pct * target.maxHp));
  return target.type === 'monster' ? Math.min(150, raw) : raw;
}

export const renataGlasc: ChampionHooks = {
  attackImpact(w, h, u) {
    if (!h.lolRules || !u.hp || u.side === h.side || u.type === 'structure' || u.type === 'ward') return;
    if ((u.marks.renata_leverage?.expiresTick ?? 0) > w.tick) return;
    if (h.lastMarked && h.lastMarked !== u && h.lastMarked.marks.renata_leverage?.sourceSeat === h.seatId) {
      delete h.lastMarked.marks.renata_leverage;
    }
    const firstProc = renataLeverageDamage(h, u);
    w.damage(h, u, firstProc, 'magic', 'effect');
    if (!u.hp) return;
    h.lastMarked = u;
    setMark(w, h, u, 'renata_leverage', 1, 1, 120);
    if (leverageAttached.has(u)) return;
    leverageAttached.add(u);
    const prior = u.afterHit;
    const listener: NonNullable<Unit['afterHit']> = (world, source, dealt, hitKind: Hit) => {
      prior?.(world, source, dealt, hitKind);
      const mark = u.marks.renata_leverage;
      if (!mark || mark.expiresTick <= world.tick || dealt <= 0) return;
      const renataHero = world.heroes[mark.sourceSeat];
      const actor = owner(source);
      if (!actor || actor === renataHero || actor.side !== renataHero.side) return;
      delete u.marks.renata_leverage;
      if (renataHero.lastMarked === u) renataHero.lastMarked = null;
      if (u.hp > 0) {
        world.damage(renataHero, u, renataLeverageDamage(renataHero, u), 'magic', 'proc', false, undefined, actor);
      }
    };
    u.afterHit = listener;
  },
  cast(_w, h, slot, _target, token) {
    if (h.lolRules && slot === 'R') delete token.tether;
  },
  primitive({ w, h, p, aim, origin, rank, token }) {
    if (!h.lolRules || token.slot !== 'R') return;
    if (p.id === 'P12') return true;
    if (p.id !== 'P02') return;
    const dir = aim.x === origin.x && aim.y === origin.y ? headingAim(origin, h.heading, 1000) : aim;
    const waveSpec: Part<'P02'> = {
      ...p,
      range: 2000,
      width: 500,
      projectileSpeed: 33,
      canPierceTerrain: true,
      blockedByMinions: false,
      damageFalloffBps: 0,
    };
    const m = w.skills.launch(h, waveSpec, dir, rank, token, 2000, undefined, origin);
    const hitSet = new Set<number>();
    const berserkTicks = [25, 35, 45][Math.min(2, Math.max(0, rank - 1))]!;
    m.onContact = (u) => {
      if (!u.hp || u.side === h.side || u.type === 'structure' || u.type === 'ward' || hitSet.has(u.index)) return 'pierce';
      hitSet.add(u.index);
      hardControl(w, h, u, u.type === 'hero' ? 'berserk' : 'stun', berserkTicks);
      return 'pierce';
    };
    return true;
  },
  death(_w, h) {
    if (!h.lolRules) return;
    h.lastMarked = null;
  },
};

// ---------------------------------------------------------------------------
// 20b. Rakan — R The Quickness (4s Contact Charm + First-Champion Burst Haste)
// ---------------------------------------------------------------------------
interface RakanUltState {
  readonly w: RiftWorld;
  readonly expires: number;
  readonly rank: number;
  readonly token: CastToken;
  readonly hit: Set<number>;
  firstChamp: boolean;
}

const rakanUlts = new WeakMap<Hero, RakanUltState>();

const RAKAN_R_DAMAGE: DamageSpec = {
  type: 'magic',
  base: 100,
  perRank: 100,
  attackDamageBps: 0,
  abilityPowerBps: 5000,
  baseByRank: [100, 200, 300],
  abilityPowerBpsByRank: [5000, 5000, 5000],
};

function sweepRakanUlt(h: Hero) {
  const state = rakanUlts.get(h);
  if (!state) return;
  const { w, expires, rank, token, hit } = state;
  if (!h.hp || w.tick >= expires) {
    rakanUlts.delete(h);
    return;
  }
  const charmTicks = [20, 25, 30][Math.min(2, Math.max(0, rank - 1))]!;
  for (const u of w.enemiesIn(h, h.position, 150)) {
    if (!u.hp || hit.has(u.index)) continue;
    hit.add(u.index);
    w.skills.hit(h, u, RAKAN_R_DAMAGE, rank, nextImpact(token));
    if (u.hp > 0) {
      hardControl(w, h, u, u.type === 'hero' ? 'charm' : 'stun', charmTicks);
    }
    if (!state.firstChamp && u.type === 'hero') {
      state.firstChamp = true;
      h.fastBps = Math.max(h.fast > w.tick ? h.fastBps : 0, 7500);
      h.fast = Math.max(h.fast, w.tick + 40);
    }
  }
}

export const rakan: ChampionHooks = {
  primitive({ w, h, p, rank, token }) {
    if (!h.lolRules || token.slot !== 'R' || p.id !== 'P06') return;
    rakanUlts.set(h, { w, expires: w.tick + 80, rank, token, hit: new Set(), firstChamp: false });
    sweepRakanUlt(h);
    return true;
  },
  moved(h) {
    if (h.lolRules) sweepRakanUlt(h);
  },
  tick(_w, h) {
    if (h.lolRules) sweepRakanUlt(h);
  },
  death(_w, h) {
    rakanUlts.delete(h);
  },
};

// ---------------------------------------------------------------------------
// 21. Zyra — Garden of Thorns Seeds & Thorn Spitter (Q) / Vine Lasher (E)
// ---------------------------------------------------------------------------
function zyraSeedPeriodTicks(h: Hero): number {
  return Math.round(270 - (90 * (h.level - 1)) / 17);
}

function activeZyraSeeds(w: RiftWorld, h: Hero): Deployable[] {
  return w.deployables.filter((d) => d.hp > 0 && d.owner === h && d.kind === 'orb' && d.variant === 'brush');
}

function spawnZyraSeed(w: RiftWorld, h: Hero, pos: Vec2): Deployable {
  const seeds = activeZyraSeeds(w, h);
  if (seeds.length >= 8) {
    const oldest = seeds[0]!;
    w.nav.removeBrush(oldest.id);
    oldest.hp = 0;
  }
  const landed = w.nav.isWalkable(pos) ? pos : w.nav.landing(h.position, pos, true);
  return w.deploy(h, 'orb', landed, 1, 600, 'brush', 0);
}

function sproutZyraPlant(w: RiftWorld, h: Hero, seed: Deployable, slot: 'Q' | 'E'): Deployable {
  const pos = { ...seed.position };
  w.nav.removeBrush(seed.id);
  seed.hp = 0;
  const plant = w.deploy(h, 'turret', pos, 80, 160, 'brush', 0);
  plant.castSlot = slot;
  plant.period = 20;
  plant.damage = 20 + Math.round((80 * (h.level - 1)) / 17) + Math.round(0.18 * h.stats.abilityPower);
  plant.damageType = 'magic';
  plant.range = slot === 'Q' ? 575 : 400;
  return plant;
}

export const zyra: ChampionHooks = {
  init(w, h) {
    if (!h.lolRules) return;
    h.hookReady = w.tick + zyraSeedPeriodTicks(h);
  },
  kill(w, h, u) {
    if (!h.lolRules) return;
    if (u.type === 'hero' || u.type === 'monster') {
      h.hookReady = Math.max(w.tick, h.hookReady - 150);
    } else if (u.type === 'minion') {
      h.hookReady = Math.max(w.tick, h.hookReady - 30);
    }
  },
  tick(w, h) {
    if (!h.lolRules || !h.hp || h.stealth > w.tick || h.recallAt > 0) return;
    if (w.tick < h.hookReady) return;
    let spot: Vec2 | undefined;
    for (let attempt = 0; attempt < 6; attempt++) {
      const angleMilli = w.rng.int('mist', 6283);
      const dist = 220 + w.rng.int('mist', 301);
      const rad = angleMilli / 1000;
      const cand = point(h.position.x + Math.cos(rad) * dist, h.position.y + Math.sin(rad) * dist);
      if (w.nav.isWalkable(cand)) {
        spot = cand;
        break;
      }
    }
    spot ??= w.nav.landing(h.position, point(h.position.x + 250, h.position.y), true);
    spawnZyraSeed(w, h, spot);
    h.hookReady = w.tick + zyraSeedPeriodTicks(h);
  },
  cast(w, h, slot, _target, _token, aim) {
    if (!h.lolRules || slot !== 'W') return;
    spawnZyraSeed(w, h, placement(h.position, aim, 850));
  },
  primitive(c) {
    const { w, h, p, aim, origin, token } = c;
    if (!h.lolRules) return;
    if (token.slot === 'W') return true;
    if (token.slot === 'Q' && first(c)) {
      const center = placement(origin, aim, p.range || 800);
      const consumeNearCenter = () => {
        for (const seed of activeZyraSeeds(w, h)) {
          if (distance2(seed.position, center) <= 320 ** 2) {
            sproutZyraPlant(w, h, seed, 'Q');
          }
        }
      };
      consumeNearCenter();
      if (p.id === 'P04' && p.detonationTicks > 0) {
        w.later(p.detonationTicks, () => {
          if (!token.cancelled) consumeNearCenter();
        });
      }
      return;
    }
    if (token.slot === 'E' && first(c)) {
      const dirAim = distance2(origin, aim) > 0 ? aim : headingAim(origin, h.heading, p.range || 1100);
      const end = toward(origin, dirAim, p.range || 1100);
      for (const seed of activeZyraSeeds(w, h)) {
        if (segmentDistance2(seed.position, origin, end) <= 320 ** 2) {
          sproutZyraPlant(w, h, seed, 'E');
        }
      }
    }
  },
  companion(w, d) {
    if (!d.owner.lolRules || d.variant !== 'brush') return false;
    if (d.kind === 'orb') return true;
    if (d.kind !== 'turret') return false;
    if (d.nextAttack > w.tick) return true;
    const ownerHero = d.owner;
    const focus =
      ownerHero.attackedHero &&
      ownerHero.attackedHero.hp > 0 &&
      ownerHero.attackedHero.stasis <= w.tick &&
      !w.untargetableFrom(ownerHero.attackedHero, d) &&
      w.fog.seesHero(d.side, ownerHero.attackedHero) &&
      distance2(d.position, ownerHero.attackedHero.position) <= (d.range + ownerHero.attackedHero.radius) ** 2
        ? ownerHero.attackedHero
        : null;
    const candidates = w
      .enemiesIn(ownerHero, d.position, d.range)
      .filter((u) => u.hp > 0 && u.type !== 'ward' && canTargetCamp(w, d, u) && w.fog.visible(d.side, u));
    const target =
      focus ??
      candidates
        .filter((u) => u.type === 'hero')
        .sort((a, b) => distance2(d.position, a.position) - distance2(d.position, b.position) || a.index - b.index)[0] ??
      candidates.sort(
        (a, b) => distance2(d.position, a.position) - distance2(d.position, b.position) || a.index - b.index
      )[0] ??
      null;
    d.target = target;
    if (target) {
      face(d, target.position);
      w.damage(d, target, d.damage, d.damageType, 'attack');
      if (d.castSlot === 'E' && target.hp > 0) {
        slow(w, target, 3000, 40, ownerHero);
      }
      d.nextAttack = w.tick + d.period;
    } else {
      d.nextAttack = w.tick + 4;
    }
    return true;
  },
};

// ---------------------------------------------------------------------------
// 22. Seraphine — Stage Presence (3rd-Cast Echo + Notes Range/Damage + E CC)
// ---------------------------------------------------------------------------
function clearSeraphineNotes(h: Hero) {
  h.stacks.seraphine_notes = 0;
  delete h.stacks.seraphine_notes_until;
  for (let idx = 0; idx < 10; idx++) {
    delete h.stacks['seraphine_note_ally_' + idx];
  }
}

function grantSeraphineNotes(w: RiftWorld, h: Hero) {
  const active = (h.stacks.seraphine_notes_until ?? 0) > w.tick;
  if (!active) clearSeraphineNotes(h);
  let total = 0;
  for (const ally of w.teams[h.side]) {
    const key = 'seraphine_note_ally_' + ally.index;
    let count = h.stacks[key] ?? 0;
    if (ally.hp > 0 && distance2(h.position, ally.position) <= 800 ** 2) {
      count = Math.min(4, count + 1);
      h.stacks[key] = count;
    }
    total += count;
  }
  h.stacks.seraphine_notes = Math.min(20, total);
  h.stacks.seraphine_notes_until = w.tick + 120;
}

export const seraphine: ChampionHooks = {
  init(_w, h) {
    if (!h.lolRules) return;
    h.stacks.echo_counter = 2;
  },
  fountainArrival(_w, h) {
    if (!h.lolRules) return;
    h.stacks.echo_counter = 2;
  },
  cast(w, h, slot, target, token, aim) {
    if (!h.lolRules) return;
    if (slot === 'E' || slot === 'R') {
      delete token.tether;
    }
    grantSeraphineNotes(w, h);
    if (slot !== 'Q' && slot !== 'W' && slot !== 'E') return;
    const nextCount = (h.stacks.echo_counter ?? 0) + 1;
    if (nextCount < 3) {
      h.stacks.echo_counter = nextCount;
      return;
    }
    h.stacks.echo_counter = 0;
    const savedAim: Vec2 = { ...aim };
    const rank = Math.max(1, token.rank ?? h.skills[slot].rank);
    const primitives = h.spec.kit[slot].primitives;
    w.later(6, () => {
      if (!h.hp) return;
      grantSeraphineNotes(w, h);
      const echoToken = nextImpact(token);
      if (slot === 'E') delete echoToken.tether;
      for (const p of primitives) {
        if (slot === 'E' && p.id === 'P12') continue;
        w.skills.apply(h, p, savedAim, target, rank, echoToken);
      }
    });
  },
  primitive(c) {
    const { w, h, p, aim, origin, rank, token } = c;
    if (!h.lolRules) return;
    if ((token.slot === 'E' || token.slot === 'R') && p.id === 'P12') return true;
    if (token.slot === 'R' && p.id === 'P02') {
      const dir = aim.x === origin.x && aim.y === origin.y ? headingAim(origin, h.heading, 1000) : aim;
      const m = w.skills.launch(
        h,
        { ...p, range: 1200, width: 320, canPierceTerrain: true, blockedByMinions: false, damageFalloffBps: 0 },
        dir,
        rank,
        token,
        1200,
        undefined,
        origin,
      );
      const extended = new Set<number>([h.index]);
      const baseTravel = m.onTravel;
      m.onTravel = (from, to) => {
        baseTravel?.(from, to);
        for (const champ of w.heroList) {
          if (!champ.hp || extended.has(champ.index) || champ.stasis > w.tick) continue;
          if (segmentDistance2(champ.position, from, to) <= (champ.radius + 160) ** 2) {
            extended.add(champ.index);
            if (m.range < 4800) {
              const add = Math.min(1200, 4800 - m.range);
              m.range += add;
              m.expires += Math.ceil(add / Math.max(1, m.speed));
            }
            if (champ.side === h.side) {
              h.stacks['seraphine_note_ally_' + champ.index] = 4;
              grantSeraphineNotes(w, h);
            }
          }
        }
      };
      return true;
    }
    if (token.slot === 'W' && p.id === 'P17') {
      const alreadyShielded = h.shield > 0;
      const allies = w.teams[h.side].filter((a) => a.hp > 0 && distance2(h.position, a.position) <= 800 ** 2);
      for (const ally of allies) {
        const msBps = ally === h ? 2000 : 800;
        ally.fastBps = Math.max(ally.fast > w.tick ? ally.fastBps : 0, msBps);
        ally.fast = Math.max(ally.fast, w.tick + 50);
      }
      if (alreadyShielded) {
        const missingPctPerAlly = 0.03 + 0.005 * (rank - 1) + 0.0001 * h.stats.abilityPower;
        for (const ally of allies) {
          const missing = ally.maxHp - ally.hp;
          if (missing > 0) {
            const amount = Math.max(20 + 10 * rank, Math.round(missing * missingPctPerAlly * allies.length));
            heal(w, h, ally, amount);
          }
        }
      }
    }
  },
  hit(w, h, u, token) {
    if (!h.lolRules || !u.hp) return;
    if (token.slot === 'R') {
      const dur = [25, 30, 35][Math.min(2, Math.max(0, (token.rank ?? h.skills.R.rank) - 1))]!;
      hardControl(w, h, u, u.type === 'hero' ? 'charm' : 'stun', dur);
      return;
    }
    if (token.slot !== 'E') return;
    const immobilized = isImmobilized(w, u);
    const slowed = u.slow > w.tick || w.skills.slowBps(u) > 0;
    if (immobilized) {
      hardControl(w, h, u, 'stun', 25);
    } else if (slowed) {
      if (u.type === 'hero') hardControl(w, h, u, 'root', 25);
      else u.stunned = Math.max(u.stunned, w.tick + 25);
    } else {
      slow(w, u, 9900, 25, h);
    }
  },
  attackReach(w, h) {
    if (!h.lolRules) return undefined;
    const notes = (h.stacks.seraphine_notes_until ?? 0) > w.tick ? (h.stacks.seraphine_notes ?? 0) : 0;
    return notes > 0 ? h.stats.attackRange + 25 * notes : undefined;
  },
  attackImpact(w, h, u) {
    if (!h.lolRules || !u.hp || u.type === 'structure' || u.type === 'ward') return;
    const notes = (h.stacks.seraphine_notes_until ?? 0) > w.tick ? (h.stacks.seraphine_notes ?? 0) : 0;
    if (notes <= 0) return;
    clearSeraphineNotes(h);
    const perNote =
      4 + Math.round((21 * (h.level - 1)) / 17) + Math.round(0.06 * h.stats.abilityPower);
    w.damage(h, u, notes * perNote, 'magic', 'effect');
  },
  tick(w, h) {
    if (!h.lolRules) return;
    if ((h.stacks.seraphine_notes ?? 0) > 0 && w.tick >= (h.stacks.seraphine_notes_until ?? 0)) {
      clearSeraphineNotes(h);
    }
  },
  death(_w, h) {
    if (!h.lolRules) return;
    clearSeraphineNotes(h);
  },
};

function clearFocus(h: Hero) {
  h.stacks.asheFocus = 0;
  delete h.stacks.asheFocusDecay;
}

export const ashe: ChampionHooks = {
  canCast(w, h, slot) {
    return !h.lolRules || slot !== 'Q' || ((h.steroid?.expires ?? 0) <= w.tick &&
      (h.stacks.asheFocus ?? 0) >= numberAt(h, 'Q', 'MaxStacks'));
  },
  attackRelease(w, h, u) {
    if (!h.lolRules || !h.skills.Q.rank || (h.steroid?.expires ?? 0) > w.tick || u.type === 'ward' || u.type === 'structure') return;
    h.stacks.asheFocus = Math.min(numberAt(h, 'Q', 'MaxStacks'), (h.stacks.asheFocus ?? 0) + 1);
    h.stacks.asheFocusDecay = w.tick + ticksAt(h, 'Q', 'StackDuration');
  },
  tick(w, h) {
    if (!h.stacks.asheFocusDecay || w.tick < h.stacks.asheFocusDecay) return;
    if ((h.stacks.asheFocus ?? 0) <= 1) clearFocus(h);
    else {
      h.stacks.asheFocus!--;
      h.stacks.asheFocusDecay += ticksAt(h, 'Q', 'StackFalloffDuration');
    }
  },
  death(_w, h) { clearFocus(h); },
  cast(_w, h, slot) {
    if (h.lolRules && slot === 'Q') clearFocus(h);
  },
  primitive({ w, h, p, aim, origin, rank, token }) {
    if (!h.lolRules) return;
    if (token.slot === 'W' && p.id === 'P06') {
      const count = numberAt(h, 'W', 'NumberOfArrowsTooltip', rank);
      const center = Math.atan2(aim.y - origin.y, aim.x - origin.x);
      const hit = new Set<Unit>();
      const arrow: Part<'P01'> = { ...p, id: 'P01', kind: 'LINEAR_BLOCKABLE_SHOT', width: 20,
        projectileSpeed: 100, blockedByMinions: true };
      for (let i = 0; i < count; i++) {
        const angle = center + (i / (count - 1) - 0.5) * p.angleDeg * Math.PI / 180;
        const end = { x: origin.x + p.range * Math.cos(angle), y: origin.y + p.range * Math.sin(angle) };
        const bolt = w.skills.launch(h, arrow, end, rank, token);
        bolt.onContact = u => {
          if (u.type === 'ward') return 'pierce';
          if (!hit.has(u) && w.skills.hit(h, u, p.damage, rank, token)) slow(w, u, frostSlow(h, true), 40, h);
          hit.add(u);
          return 'stop';
        };
      }
      return true;
    }
    if (token.slot === 'E' && p.id === 'P10' && p.deployable.kind === 'ward') {
      const start = { ...origin }, travel = Math.ceil(Math.sqrt(distance2(start, aim)) / 70);
      const hawk = w.deploy(h, 'beacon', start, p.hitPoints, travel + p.durationTicks);
      w.space.remove(hawk);
      hawk.visionRadius = p.deployable.visionRadius;
      hawk.revealsStealth = p.deployable.revealsStealth;
      w.space.update(hawk);
      const fly = (tick: number) => {
        if (!hawk.hp) return;
        w.place(hawk, tick >= travel ? aim : toward(start, aim, tick * 70));
        if (tick < travel) w.later(1, () => fly(tick + 1));
      };
      if (travel) w.later(1, () => fly(1));
      return true;
    }
    if (token.slot !== 'R' || p.id !== 'P02') return;
    const start = token.origin ?? { ...origin };
    const arrow = w.skills.launch(h, p, aim, rank, token, undefined, undefined, start);
    arrow.onContact = (u, contact) => {
      const min = ticksAt(h, 'R', 'MinStunDuration'), max = ticksAt(h, 'R', 'MaxStunDuration');
      const steps = Math.min(14, Math.floor(Math.sqrt(distance2(start, contact)) / 200));
      if (w.skills.hit(h, u, p.damage, rank, token))
        hardControl(w, h, u, 'stun', min + Math.round((max - min) * steps / 14));
      for (const nearby of w.enemiesIn(h, u.position, numberAt(h, 'R', 'SlowRadius', rank))) {
        if (nearby !== u && w.skills.hit(h, nearby, p.damage, rank, token, numberAt(h, 'R', 'AoECoefficient', rank)))
          slow(w, nearby, frostSlow(h), 40, h);
      }
      return 'stop';
    };
    return true;
  },
};

export const m23BotSupportHooks: Readonly<Record<string, ChampionHooks>> = Object.freeze({
  ashe,
  ezreal,
  draven,
  xayah,
  tristana,
  kog_maw: kogMaw,
  miss_fortune: missFortune,
  samira,
  zeri,
  corki,
  smolder,
  blitzcrank,
  nautilus,
  morgana,
  leona,
  nami,
  alistar,
  soraka,
  janna,
  sona,
  renata_glasc: renataGlasc,
  rakan,
  zyra,
  seraphine,
});
