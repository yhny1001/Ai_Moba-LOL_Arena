import type { Vec2 } from '@arena/protocol';
import { closeRecast, openRecast, procMark, setMark } from '../advanced.js';
import { channelControlled } from './channel.js';
import { heal, shield, slow, hastedCooldownTicks } from '../combat.js';
import { close, open, ticksAt } from './m4-b-roster-common.js';
import { isTeleportAnchoredMinion } from '../minion-aggro.js';
import { changeFocus } from '../battlefield.js';
import { commandCompanion, companions } from '../companions.js';
import { forceMove } from '../displacement.js';
import { activeKit, baseAttackDamage, grantGold, isGroveCamp, nextImpact, opposite, refresh, setStasis } from '../entities.js';
import type { CastToken, DamageSpec, Deployable, Hero, Unit } from '../entities.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { distance2, point, segmentDistance2, toward } from '../navigation.js';
import { hardControl } from '../s16-mechanics.js';
import type { Field, Missile } from '../skills.js';
import type { RiftWorld } from '../world.js';
import { line, placement } from './m4-a-effects.js';
import type { CastEffect, ChampionHooks, Part } from './types.js';

const ZERO_MAGIC_DAMAGE: DamageSpec = {
  type: 'magic',
  base: 0,
  perRank: 0,
  attackDamageBps: 0,
  abilityPowerBps: 0,
};

const BASE_GEOMETRY = {
  range: 0,
  radius: 0,
  width: 0,
  angleDeg: 0,
  projectileSpeed: 0,
  castDelayTicks: 0,
  blockedByMinions: false,
  canPierceTerrain: true,
} as const;

function headingPoint(u: Unit, dist = 1000): Vec2 {
  const rad = (u.heading * Math.PI) / 180;
  return point(u.position.x + Math.sin(rad) * dist, u.position.y - Math.cos(rad) * dist);
}

function aimDirection(h: Hero, origin: Vec2, aim: Vec2): Vec2 {
  return aim.x === origin.x && aim.y === origin.y ? headingPoint(h) : aim;
}

function scaleDamageSpec(d: DamageSpec, mult: number): DamageSpec {
  return {
    ...d,
    base: Math.round(d.base * mult),
    perRank: Math.round(d.perRank * mult),
    attackDamageBps: Math.round(d.attackDamageBps * mult),
    abilityPowerBps: Math.round(d.abilityPowerBps * mult),
    ...(d.bonusAttackDamageBps !== undefined && { bonusAttackDamageBps: Math.round(d.bonusAttackDamageBps * mult) }),
    ...(d.baseByRank && { baseByRank: d.baseByRank.map((n) => Math.round(n * mult)) }),
    ...(d.abilityPowerBpsByRank && { abilityPowerBpsByRank: d.abilityPowerBpsByRank.map((n) => Math.round(n * mult)) }),
    ...(d.attackDamageBpsByRank && { attackDamageBpsByRank: d.attackDamageBpsByRank.map((n) => Math.round(n * mult)) }),
    ...(d.bonusAttackDamageBpsByRank && {
      bonusAttackDamageBpsByRank: d.bonusAttackDamageBpsByRank.map((n) => Math.round(n * mult)),
    }),
  };
}

function addFlatDamageSpec(d: DamageSpec, flat: number): DamageSpec {
  if (!flat) return d;
  return {
    ...d,
    base: d.base + flat,
    ...(d.baseByRank && { baseByRank: d.baseByRank.map((n) => n + flat) }),
  };
}

// ---------------------------------------------------------------------------
// 1. Lissandra (Iceborn Subjugation + Ice Shard + Ring of Frost + Glacial Path + Frozen Tomb)
// ---------------------------------------------------------------------------

// Smoothly decelerating 25-tick (1.25s) speed schedule from 60 down to 32 summing to exactly 1,025 units.
const LISSANDRA_E_CLAW_SPEEDS = [
  60, 57, 54, 52, 50, 48, 46, 44, 43, 42, 40, 39, 38, 38, 37, 36, 35, 35, 34, 34, 33, 33, 33, 32, 32,
] as const;

const lissandraQMissiles = new WeakMap<CastToken, Missile>();
const lissandraQShattered = new WeakSet<CastToken>();

const LISSANDRA_R_DAMAGE: DamageSpec = {
  type: 'magic',
  base: 150,
  perRank: 100,
  attackDamageBps: 0,
  abilityPowerBps: 7500,
  baseByRank: [150, 250, 350],
  abilityPowerBpsByRank: [7500, 7500, 7500],
};

export const lissandra: ChampionHooks = {
  canCast(_w, h, slot, target) {
    if (!h.lolRules) return true;
    if (slot === 'R') {
      return target === h || (target?.type === 'hero' && target.side !== h.side);
    }
    return true;
  },
  cast(_w, h, slot, _target, token) {
    if (!h.lolRules) return;
    if (slot === 'E' && !token.stage) {
      h.skills.E.cooldownTicks = 0;
    }
  },
  death(w, h) {
    if (!h.lolRules) return;
    for (const d of w.deployables) {
      if (d.hp > 0 && d.owner === h && d.castSlot === 'E' && !d.variant) {
        d.hp = 0;
      }
    }
    for (let i = w.skills.missiles.length - 1; i >= 0; i--) {
      const m = w.skills.missiles[i]!;
      if (m.owner === h && m.token.slot === 'E') {
        m.token.recastMissile = undefined;
        w.skills.removeMissile(m);
      }
    }
  },
  championDeath(w, observer, victim, killer, assists) {
    if (!observer.lolRules || victim.side === observer.side) return;
    const withinRange = distance2(observer.position, victim.position) <= 1350 ** 2;
    const involved = killer === observer || assists.includes(observer.seatId);
    if (!withinRange && !involved) return;
    const thrall = w.deploy(observer, 'shadow', victim.position, 100, 80, 'spirit', 450);
    thrall.castSlot = null;
    thrall.receiveHit = () => 0;
    w.later(80, () => {
      if (!thrall.hp) return;
      const shatterDmg = Math.round(frozenCalculation(observer, 'P', 'TotalDamage'));
      for (const u of w.enemiesIn(observer, thrall.position, 450)) {
        w.damage(observer, u, shatterDmg, 'magic', 'effect');
      }
      thrall.hp = 0;
    });
  },
  companion(w, d) {
    if (!w.lolRules || d.variant !== 'spirit' || !d.hp) return;
    const owner = d.owner;
    const elapsed = Math.max(0, Math.min(80, w.tick - (d.born ?? w.tick)));
    const speed = 10 + Math.round((17 * elapsed) / 80);

    let bestHero: Hero | undefined;
    let bestHeroDist2 = Infinity;
    for (const foe of w.teams[opposite(d.side)]) {
      if (!foe.hp || foe.stasis > w.tick || w.untargetableFrom(foe, owner)) continue;
      const d2 = distance2(d.position, foe.position);
      if (d2 <= 1350 ** 2 && (d2 < bestHeroDist2 || (d2 === bestHeroDist2 && bestHero && foe.index < bestHero.index))) {
        bestHero = foe;
        bestHeroDist2 = d2;
      }
    }

    let chase: Unit | undefined = bestHero;
    if (!chase) {
      let bestDist2 = Infinity;
      for (const u of w.enemiesIn(owner, d.position, 1350)) {
        if (!u.hp) continue;
        const d2 = distance2(d.position, u.position);
        if (d2 < bestDist2 || (d2 === bestDist2 && chase && u.index < chase.index)) {
          chase = u;
          bestDist2 = d2;
        }
      }
    }

    if (chase && distance2(d.position, chase.position) > 0) {
      w.walkUnit(d, chase.position, speed);
    }
    for (const u of w.enemiesIn(owner, d.position, 450)) {
      slow(w, u, 2500, 10, owner);
    }
    return true;
  },
  primitive({ w, h, p, aim, origin, target, rank, token }) {
    if (!h.lolRules) return;

    if (token.slot === 'Q' && p.id === 'P02') {
      const m = w.skills.launch(h, { ...p, range: 725 }, aimDirection(h, origin, aim), rank, token, 725, undefined, origin);
      lissandraQMissiles.set(token, m);
      return true;
    }

    if (token.slot === 'W' && p.id === 'P12') {
      return true;
    }

    if (token.slot === 'E') {
      if (p.id === 'P02' && !token.stage) {
        h.skills.E.cooldownTicks = 0;
        for (const old of w.deployables) {
          if (old.hp > 0 && old.owner === h && old.castSlot === 'E' && !old.variant) {
            old.hp = 0;
          }
        }
        const shadow = w.deploy(h, 'shadow', origin, 100, 26);
        shadow.castSlot = 'E';
        token.anchor = shadow;

        const recastSpec: Part<'P23'> = {
          ...BASE_GEOMETRY,
          id: 'P23',
          kind: 'RECAST_FOLLOWUP',
          range: 1025,
          trigger: 'deploy',
          windowTicks: 26,
          trackMissile: true,
          cooldownMode: 'on_finish',
          followup: { kind: 'swap', anchor: 'companion' },
        };
        token.recast = recastSpec;
        openRecast(w, h, recastSpec, token, null, origin, rank);

        const clawSpec: Part<'P02'> = {
          ...p,
          range: 1025,
          width: 125,
          projectileSpeed: LISSANDRA_E_CLAW_SPEEDS[0],
          canPierceTerrain: true,
          blockedByMinions: false,
          damageFalloffBps: 0,
        };
        const claw = w.skills.launch(h, clawSpec, aimDirection(h, origin, aim), rank, token, 1025, undefined, origin);
        claw.expires = w.tick + 26;
        let step = 0;
        const baseTravel = claw.onTravel;
        claw.onTravel = (from, to) => {
          baseTravel?.(from, to);
          step++;
          const nextSpeed = LISSANDRA_E_CLAW_SPEEDS[Math.min(step, LISSANDRA_E_CLAW_SPEEDS.length - 1)]!;
          claw.speed = nextSpeed;
          claw.velocity = { x: Math.round(claw.dx * nextSpeed), y: Math.round(claw.dy * nextSpeed) };
        };
      }
      return true;
    }

    if (token.slot === 'R') {
      if (p !== activeKit(h).R.primitives[0]) return true;
      const enemyTarget = target?.type === 'hero' && target.side !== h.side ? target : null;
      const hitUnits = new Set<number>();

      if (enemyTarget) {
        if (!w.skills.hit(h, enemyTarget, LISSANDRA_R_DAMAGE, rank, token)) return true;
        hitUnits.add(enemyTarget.index);
        if (enemyTarget.hp > 0) {
          hardControl(w, h, enemyTarget, 'stun', 30);
        }
      } else {
        const missingScale = 1 - h.hp / h.maxHp;
        const rawHeal = frozenCalculation(h, 'R', 'HealAmount', h, rank) * (1 + missingScale);
        heal(w, h, h, Math.round(rawHeal));
        h.charge = null;
        h.dash = null;
        h.attackAt = 0;
        setStasis(w, h, w.tick + 50);
      }

      const center = { ...(enemyTarget ?? h).position };
      const slowBps = Math.round(Math.abs(frozenValue(h, 'R', 'SlowAmount', rank)) * 10000);
      const until = w.tick + 60;
      const zoneSpec: Part<'P19'> = {
        ...BASE_GEOMETRY,
        id: 'P19',
        kind: 'ZONE_CONTROL_FIELD',
        range: 550,
        radius: 550,
        durationTicks: 60,
        pulseIntervalTicks: 60,
        slowBps,
        grounding: false,
        damage: ZERO_MAGIC_DAMAGE,
      };
      const field = w.skills.field(h, 'P19', center, { shape: 'circle', center, radius: 550 }, until);
      field.zone = { spec: zoneSpec, rank, token };
      field.slot = 'R';
      field.impact = until;
      w.skills.addZone(field);

      const sweepDarkIce = () => {
        for (const u of w.enemiesIn(h, center, 550)) {
          if (hitUnits.has(u.index)) continue;
          if (w.skills.hit(h, u, LISSANDRA_R_DAMAGE, rank, nextImpact(token))) {
            hitUnits.add(u.index);
          }
        }
        if (w.tick + 5 < until) w.later(5, sweepDarkIce);
      };
      sweepDarkIce();
      return true;
    }
  },
  hit(w, h, u, token) {
    if (!h.lolRules || !token.slot || !u.hp) return;
    if (token.slot === 'Q') {
      const rank = token.rank ?? h.skills.Q.rank;
      const slowBps = Math.round(Math.abs(frozenValue(h, 'Q', 'SlowPercentage', rank)) * 10000);
      slow(w, u, slowBps, 30, h);
      if (lissandraQShattered.has(token)) return;
      lissandraQShattered.add(token);
      const m = lissandraQMissiles.get(token);
      if (m && m.range < 850) {
        m.range = 850;
        m.expires = Math.max(m.expires, w.tick + Math.ceil((850 - m.distance) / Math.max(1, m.speed)) + 1);
      }
    } else if (token.slot === 'W') {
      const rank = token.rank ?? h.skills.W.rank;
      const rootTicks = Math.round(20 * frozenValue(h, 'W', 'SnareDuration', rank));
      hardControl(w, h, u, 'root', rootTicks);
    }
  },
};

// ---------------------------------------------------------------------------
// 2. Syndra (Transcendent Splinters of Wrath 0..120)
// ---------------------------------------------------------------------------

const syndraComboTracker = new WeakMap<Hero, Map<number, { tick: number; rootCast: CastToken }>>();
const lifted = new WeakMap<Hero, Unit>();
const pushed = new WeakSet<Deployable>();

function darkSpheres(w: RiftWorld, h: Hero) {
  return companions(w, h, 'orb').filter(d => !d.attachedTo && !pushed.has(d) && d.expires > w.tick);
}

function grabTarget(w: RiftWorld, h: Hero, u: Unit | null, aim: Vec2) {
  const range = activeKit(h).W.primitives[0]!.range;
  const canLift = (x: Unit) => distance2(h.position, x.position) <= (range + x.radius) ** 2 && x.hp &&
    !x.marks.force_of_will && (isGroveCamp(x) || (x.type === 'minion' && x.side !== h.side && !isTeleportAnchoredMinion(w,x))) &&
    w.fog.visibleTo(h, x);
  if (u && canLift(u)) return u;
  const closest = (a: Unit, b: Unit) => distance2(a.position, aim) - distance2(b.position, aim) || a.index - b.index;
  const orb = darkSpheres(w, h).filter(d => (d.born ?? 0) <= w.tick && distance2(d.position,h.position) <= range ** 2 &&
    distance2(d.position,aim) <= frozenValue(h, 'W', 'ExtraSpherePickupRadius') ** 2).sort(closest)[0];
  return orb ?? w.enemiesIn(h, aim, 500).filter(canLift).sort(closest)[0];
}

function dropObject(w: RiftWorld, h: Hero, u: Unit, pos: Vec2) {
  if (lifted.get(h) === u) lifted.delete(h);
  delete u.marks.force_of_will;
  if (u.type === 'summon') {
    u.attachedTo = undefined;
    u.expires = w.tick + ticksAt(h, 'Q', 'SphereDuration');
  } else if (u.type === 'minion') u.stunned = w.tick;
  if (u.hp) w.place(u, w.nav.landing(h.position, pos, true));
}

function scatter(c: CastEffect, p: Part<'P06'>) {
  const {w,h,origin,aim,rank,token} = c;
  const upgraded = (h.stacks.splinters ?? 0) >= frozenValue(h,'P','EUpgradeThreshold');
  const angle = frozenValue(h,'E',upgraded ? 'UpgradedConeAngle' : 'ConeAngle');
  const cos = Math.cos(angle * Math.PI / 360);
  const ox = aim.x - origin.x, oy = aim.y - origin.y;
  const inCone = (pos: Vec2) => (pos.x-origin.x)*ox + (pos.y-origin.y)*oy >=
    Math.sqrt(distance2(origin, pos) * (ox*ox + oy*oy)) * cos;
  const damaged = new Set<number>(), stunned = new Set<number>();
  const slowAfter = (u: Unit, ticks: number, sphere: boolean) => {
    if (!upgraded) return;
    w.later(ticks, () => {
      if (u.hp && (sphere || !stunned.has(u.index)))
        slow(w,u,Math.round(10000 * frozenValue(h,'E','UpgradedSlowAmount')),ticksAt(h,'E','UpgradedSlowDuration'),h);
    });
  };
  for (const u of w.enemiesIn(h, origin, p.range)) {
    if (!inCone(u.position) || !w.skills.hit(h,u,p.damage,rank,token)) continue;
    damaged.add(u.index);
    if (u.hp && p.control?.kind === 'knockback') {
      const push = Math.max(0, Math.min(p.control.distance, 800 - Math.sqrt(distance2(origin,u.position))));
      forceMove(w,h,u,toward(u.position,origin,-push),p.control.durationTicks);
      slowAfter(u,p.control.durationTicks,false);
    }
  }
  for (const d of darkSpheres(w,h)) {
    if (distance2(origin,d.position) > 800 ** 2 || !inCone(d.position)) continue;
    pushed.add(d);
    // Q's sphere can be queued for a push, but cannot stun before it materializes.
    w.later(Math.max(0, (d.born ?? 0) - w.tick), () => {
      if (!d.hp) return;
      const dist = Math.sqrt(distance2(d.position,origin));
      const end = toward(origin, dist ? d.position : aim, Math.min(1200,dist + 950));
      const length = Math.ceil(Math.sqrt(distance2(end,d.position)));
      const shot: Part<'P02'> = {...p,id:'P02',kind:'LINEAR_PIERCING_SHOT',range:length,width:140,
        projectileSpeed:100,heroesOnly:false,damageFalloffBps:0,blockedByMinions:false,canPierceTerrain:true};
      const m = w.skills.launch(h,shot,end,rank,token,length,undefined,d.position);
      m.onTravel = (_from,to) => { if (d.hp) w.place(d,to); };
      m.onContact = u => {
        if (stunned.has(u.index) || !u.hp) return 'pierce';
        if (!damaged.has(u.index) && !w.skills.hit(h,u,p.damage,rank,token)) return 'pierce';
        damaged.add(u.index);
        stunned.add(u.index);
        if (!u.hp) return 'pierce';
        if (!u.forcedMove) forceMove(w,h,u,point(u.position.x + 70*m.dx,u.position.y + 70*m.dy),2);
        const stun = ticksAt(h,'E','StunDuration');
        hardControl(w,h,u,'stun',stun);
        if (u.type === 'hero') u.revealedUntil = Math.max(u.revealedUntil,w.tick + stun);
        slowAfter(u,Math.min(stun,Math.max(0,u.stunned-w.tick)),true);
        return 'pierce';
      };
      w.later(Math.ceil(length / shot.projectileSpeed), () => pushed.delete(d));
    });
  }
}

function ensureSyndraQCharges(h: Hero) {
  if ((h.stacks.splinters ?? 0) < 40) return;
  if (!h.chargeSlots.includes('Q')) {
    h.chargeSlots.push('Q');
  }
  const q = h.skills.Q;
  if (q.maxCharges === undefined || q.maxCharges < 2) {
    const prevMax = q.maxCharges ?? 1;
    const prevCharges = q.charges ?? (q.cooldownTicks > 0 ? 0 : 1);
    q.maxCharges = 2;
    q.charges = Math.min(2, prevCharges + (2 - prevMax));
    if (q.charges < 2 && !q.rechargeTicks) {
      q.rechargeTicks = q.cooldownTicks > 0 ? q.cooldownTicks : activeKit(h).Q.cooldownTicksByRank[Math.max(0, q.rank - 1)]!;
    }
    if (q.charges > 0) q.cooldownTicks = 0;
  }
}

function addSplinters(w: RiftWorld, h: Hero, gain: number) {
  const prev = h.stacks.splinters ?? 0;
  const next = Math.min(120, prev + gain);
  if (next === prev) return;
  h.stacks.splinters = next;
  if (prev < 40 && next >= 40) {
    ensureSyndraQCharges(h);
    refresh(h, w.tick);
  } else if (prev < 120 && next >= 120) {
    refresh(h, w.tick);
  }
}

export const syndra: ChampionHooks = {
  homingP01: true,
  init(_w, h) {
    if (!h.lolRules) return;
    h.stacks.syndra_last_level = h.level;
    h.stacks.splinters = h.stacks.splinters ?? 0;
  },
  chargeLimit(h, slot) {
    if (!h.lolRules || slot !== 'Q') return undefined;
    return (h.stacks.splinters ?? 0) >= 40 ? 2 : activeKit(h).Q.charges;
  },
  stats(h) {
    if (!h.lolRules) return;
    const lastLevel = h.stacks.syndra_last_level ?? 1;
    if (h.level > lastLevel) {
      const gained = (h.level - lastLevel) * 5;
      h.stacks.syndra_last_level = h.level;
      h.stacks.splinters = Math.min(120, (h.stacks.splinters ?? 0) + gained);
    }
    if ((h.stacks.splinters ?? 0) >= 40) {
      ensureSyndraQCharges(h);
    }
    if ((h.stacks.splinters ?? 0) >= 120) {
      h.stats.abilityPower = Math.round(h.stats.abilityPower * 1.15);
    }
  },
  tick(w, h) {
    const u = lifted.get(h);
    if (!u) return;
    if (!h.hp || !u.hp || h.recallAt || h.teleportAt || (h.skills.W.recastUntil ?? 0) <= w.tick) {
      dropObject(w,h,u,h.position);
      close(h,'W');
    } else if (u.type !== 'summon') {
      w.place(u,h.position);
      w.space.remove(u);
    }
  },
  death(w, h) {
    const u = lifted.get(h);
    if (u) dropObject(w, h, u, h.position);
    close(h,'W');
  },
  canCast(w,h,slot,target,aim) {
    if (slot === 'R') return target?.type === 'hero' && h.side !== target.side;
    if (slot !== 'W') return true;
    return h.skills.W.stage ? !!lifted.get(h)?.hp : !!grabTarget(w,h,target,aim);
  },
  kill(w, h, u) {
    if (!h.lolRules) return;
    if (u.type === 'minion' && (u.kind === 'siege' || u.kind === 'super') && u.side !== h.side) {
      addSplinters(w, h, 1);
    }
  },
  cast(_w, h, slot) {
    const q = h.skills.Q;
    if (slot === 'Q' && q.charges !== undefined)
      q.cooldownTicks = q.charges ? Math.min(q.cooldownTicks, 25) : Math.max(25, q.rechargeTicks ?? q.cooldownTicks);
  },
  primitive(c) {
    const {w,h,p,aim,origin,target,rank,token} = c;
    if (!h.lolRules) return;
    if (token.slot === 'Q' && p.id === 'P27') {
      const area = activeKit(h).Q.primitives.find(x => x.id === 'P04');
      commandCompanion(c,p,placement(origin,aim,p.range));
      const orb = companions(w,h,'orb').at(-1);
      if (orb && area) {
        orb.born = w.tick + area.detonationTicks;
        orb.expires += area.detonationTicks;
      }
      return true;
    }
    if (token.slot === 'W' && p.id === 'P04') {
      if (!token.stage) {
        const u = grabTarget(w,h,target,aim);
        if (!u) return true;
        const duration = activeKit(h).W.recastWindowTicks!;
        lifted.set(h,u);
        open(w,h,'W',duration);
        h.skills.W.recastReadyAt = w.tick + 5;
        if (u.type === 'summon') {
          u.attachedTo = h;
          u.expires = w.tick + duration + 20;
        } else {
          if (u.type === 'minion') {
            changeFocus(u,null);
            u.helpUntil = 0;
            u.leg = null;
            u.velocity.x = u.velocity.y = 0;
            u.pose = 'idle';
            u.stunned = w.tick + duration;
          } else u.target = null;
          u.forcedMove = null;
          w.displaced.delete(u);
          u.airborneUntil = u.slow = u.slowBps = 0;
          w.overlappingSlows.delete(u);
          setMark(w,h,u,'force_of_will',1,1,duration+20);
          w.space.remove(u);
        }
      } else {
        const u = lifted.get(h);
        lifted.delete(h);
        close(h,'W');
        if (!u?.hp) return true;
        const end = placement(origin,aim,p.range);
        const delay = Math.max(1, Math.ceil(Math.sqrt(distance2(origin,end)) / 100));
        if (u.type === 'summon') { u.attachedTo = undefined; u.destination = end; u.speed = 100; pushed.add(u); }
        else if (u.type === 'minion') u.stunned = w.tick + delay;
        w.skills.fields.push(w.skills.field(h, 'P04', end, {shape:'circle',center:end,radius:p.radius},w.tick+delay));
        w.later(delay, () => {
          if (u.type === 'summon') { pushed.delete(u); u.destination = undefined; }
          dropObject(w,h,u,end);
          for (const enemy of w.enemiesIn(h,end,p.radius)) w.skills.hit(h,enemy,p.damage,rank,token);
        });
      }
      return true;
    }
    if (token.slot === 'E' && p.id === 'P06') {
      scatter(c,p);
      return true;
    }

    if (token.slot === 'R' && p.id === 'P01' && target) {
      const orbs = darkSpheres(w,h).filter(o => (o.born ?? 0) <= w.tick && distance2(o.position,target.position) <= 1300 ** 2)
        .sort((a,b) => distance2(a.position,target.position) - distance2(b.position,target.position) || a.index-b.index);
      const totalSpheres = Math.min(7, 3 + orbs.length);
      for (let i = 0; i < Math.min(4, orbs.length); i++) {
        orbs[i]!.hp = 0;
      }
      for (let i = 0; i < totalSpheres; i++) {
        const sphereOrigin = i >= 3 && orbs[i - 3] ? { ...orbs[i - 3]!.position } : { ...origin };
        const launchSphere = () => {
          if (!target.hp) return;
          const impactToken = i === 0 ? token : nextImpact(token);
          const bolt = w.skills.launch(h, p, target.position, rank, impactToken, undefined, undefined, sphereOrigin, target);
          impactToken.onImpact = u => {
            const angle = i * 2 * Math.PI / totalSpheres;
            const pos = point(u.position.x + 145 * Math.cos(angle), u.position.y + 145 * Math.sin(angle));
            const spawn = activeKit(h).Q.primitives.find(part => part.id === 'P27');
            if (spawn) commandCompanion({...c,token:{...impactToken,slot:'Q'}},spawn,pos);
          };
          bolt.homing = target;
        };
        if (i === 0) launchSphere();
        else w.later(i * 2, launchSphere);
      }
      return true;
    }
  },
  hit(w, h, u, token) {
    if (!h.lolRules || !token.slot) return;
    const splinters = h.stacks.splinters ?? 0;
    const rootCast = token.credit ?? token;

    if (u.type === 'hero' && u.side !== h.side) {
      let map = syndraComboTracker.get(h);
      if (!map) {
        map = new Map();
        syndraComboTracker.set(h, map);
      }
      const prior = map.get(u.index);
      const duration = ticksAt(h,'P','MarkDuration');
      if ((u.marks.splinter_lockout?.expiresTick ?? 0) <= w.tick) {
        if (prior && prior.rootCast !== rootCast && w.tick - prior.tick <= duration) {
          map.delete(u.index);
          setMark(w,h,u,'splinter_lockout',1,1,ticksAt(h,'P','PassiveMarkCooldown'));
          addSplinters(w, h, Math.round(frozenCalculation(h,'P','StacksPerProc')));
          h.mana = Math.min(h.maxMana,h.mana + Math.round(frozenCalculation(h,'P','ManaPerProc')));
        } else if (!prior || w.tick - prior.tick > duration) map.set(u.index,{tick:w.tick,rootCast});
      }
    }

    if (token.slot === 'W' && u.hp > 0) {
      slow(w,u,Math.round(100 * frozenCalculation(h,'W','TotalSlowAmount',u)),ticksAt(h,'W','SlowDuration'),h);
      if (splinters >= 60) w.damage(h,u,Math.round(frozenCalculation(h,'W','PassiveBonusDamage',u)),'true','spell',false,token);
    }

    if (token.slot === 'R' && (h.stacks.splinters ?? 0) >= 100 && u.type === 'hero' && u.hp > 0 && u.hp * 100 < u.maxHp * 15) {
      w.damage(h, u, u.hp + u.shield, 'true', 'execute');
    }
  },
};

// ---------------------------------------------------------------------------
// 3. Xerath (Mana Surge)
// ---------------------------------------------------------------------------

export const xerath: ChampionHooks = {
  kill(w, h, u) {
    if (!h.lolRules || u.side === h.side) return;
    if (h.hookReady > w.tick) {
      h.hookReady = Math.max(w.tick, h.hookReady - 50);
    }
  },
  attackImpact(w, h, u) {
    if (!h.lolRules || u.type === 'structure' || u.type === 'ward' || w.tick < h.hookReady) return;
    h.hookReady = w.tick + 320;
    const baseRestore = 30 + Math.round((165 * (h.level - 1)) / 17);
    const amount = baseRestore * (u.type === 'hero' ? 2 : 1);
    h.mana = Math.min(h.maxMana, h.mana + amount);
  },
};

// ---------------------------------------------------------------------------
// 4. Viktor (Glorious Evolution)
// ---------------------------------------------------------------------------

const viktorUpgradedR = new WeakMap<CastToken, Set<unknown>>();

export const viktor: ChampionHooks = {
  homingP01: true,
  kill(_w, h, u) {
    if (!h.lolRules || u.side === h.side) return;
    if (u.type === 'minion') {
      const gain = u.kind === 'siege' || u.kind === 'super' ? 5 : 1;
      h.stacks.hexfragments = (h.stacks.hexfragments ?? 0) + gain;
    } else if (u.type === 'monster') {
      h.stacks.hexfragments = (h.stacks.hexfragments ?? 0) + 5;
    }
  },
  championDeath(_w, observer, victim, killer, assists) {
    if (!observer.lolRules || victim.side === observer.side) return;
    if (killer === observer || assists.includes(observer.seatId)) {
      observer.stacks.hexfragments = (observer.stacks.hexfragments ?? 0) + 25;
    }
  },
  cast(w, h, slot) {
    if (!h.lolRules || slot !== 'Q') return;
    const evolvedQ = (h.stacks.hexfragments ?? 0) >= 100;
    const baseShield = frozenCalculation(h, 'Q', 'ShieldLevelScaling');
    const shieldValue = Math.round(evolvedQ ? baseShield * 1.6 : baseShield);
    shield(w, h, h, shieldValue, 50, 'Q');
    if (evolvedQ) {
      h.fast = Math.max(h.fast, w.tick + 50);
      h.fastBps = Math.max(h.fastBps, 3000);
    }
  },
  attackImpact(w, h, u, released) {
    if (!h.lolRules || !u.hp) return;
    if (released?.empower?.token.slot === 'Q' && (h.stacks.hexfragments ?? 0) >= 200) {
      slow(w, u, 2000, 20, h);
    }
  },
  primitive({ w, h, p, aim, origin, target, rank, token }) {
    if (!h.lolRules) return;
    const hex = h.stacks.hexfragments ?? 0;

    if (token.slot === 'E' && p.id === 'P02' && hex >= 200) {
      const startPt = { ...origin };
      const endPt = toward(origin, aimDirection(h, origin, aim), p.range);
      const halfWidth = p.width / 2;
      w.later(14, () => {
        const aftershockToken = nextImpact(token);
        for (const u of line(w, h, startPt, endPt, halfWidth)) {
          w.skills.hit(h, u, p.damage, rank, aftershockToken, 0.7);
        }
      });
      return;
    }

    if (token.slot === 'R' && hex >= 300 && (p.id === 'P04' || p.id === 'P19')) {
      let seen = viktorUpgradedR.get(token);
      if (!seen) {
        seen = new Set();
        viktorUpgradedR.set(token, seen);
      }
      if (!seen.has(p)) {
        seen.add(p);
        const scaled = {
          ...p,
          radius: Math.round(p.radius * 1.25),
          damage: scaleDamageSpec(p.damage, 1.25),
        };
        seen.add(scaled);
        w.skills.apply(h, scaled, aim, target, rank, token, origin);
        return true;
      }
    }
  },
  hit(w, h, u, token) {
    if (!h.lolRules || !u.hp) return;
    if ((token.slot === 'Q' || token.slot === 'E') && (h.stacks.hexfragments ?? 0) >= 200) {
      slow(w, u, 2000, 20, h);
    }
  },
};

// ---------------------------------------------------------------------------
// 5. Talon (Blade's End)
// ---------------------------------------------------------------------------

export const talon: ChampionHooks = {
  hit(w, h, u, token) {
    if (!h.lolRules || !token.slot || !u.hp || (u.type !== 'hero' && u.type !== 'monster')) return;
    if (token.slot === 'Q' || token.slot === 'W' || token.slot === 'R') {
      const prior = u.marks.talon_wound;
      const count = prior && prior.sourceSeat === h.seatId && prior.expiresTick > w.tick ? prior.stacks : 0;
      setMark(w, h, u, 'talon_wound', Math.min(3, count + 1), 3, 120);
    }
  },
  attackImpact(w, h, u) {
    if (!h.lolRules || !u.hp) return;
    const mark = u.marks.talon_wound;
    if (!mark || mark.sourceSeat !== h.seatId || mark.expiresTick <= w.tick || mark.stacks < 3) return;
    delete u.marks.talon_wound;
    procMark(w, h, u, 'talon_wound', 3);

    const bonusAD = Math.max(0, h.stats.attackDamage - baseAttackDamage(h));
    const totalBleed = 80 + Math.round((200 * (h.level - 1)) / 17) + Math.round(2.1 * bonusAD);
    const deaths = u.type === 'hero' ? u.deaths : 0;
    for (let i = 1; i <= 4; i++) {
      const part = Math.floor((totalBleed * i) / 4) - Math.floor((totalBleed * (i - 1)) / 4);
      w.later(i * 10, () => {
        if (u.hp > 0 && (u.type !== 'hero' || u.deaths === deaths)) {
          w.damage(h, u, part, 'physical', 'effect');
        }
      });
    }
  },
};

// ---------------------------------------------------------------------------
// 6. LeBlanc (Mirror Image + Distortion 4-tick Recast Lockout)
// ---------------------------------------------------------------------------

export const leblanc: ChampionHooks = {
  canCast(w, h, slot) {
    if (!h.lolRules) return true;
    if (slot === 'W' && h.recasts.W && w.tick < h.recasts.W.readyAt) return false;
    return true;
  },
  takeDamage(w, h) {
    if (!h.lolRules || !h.hp || w.tick < h.hookReady) return;
    if (h.hp * 100 >= h.maxHp * 40) return;

    h.hookReady = w.tick + 1200;
    if (h.stealth <= w.tick) h.stealthBps = 0;
    h.stealth = Math.max(h.stealth, w.tick + 20);

    const decoy = w.deploy(h, 'shadow', h.position, Math.max(1, h.hp), 160, 'spirit', h.radius);
    decoy.castSlot = null;
    decoy.resists = { armor: h.stats.armor, magicResist: h.stats.magicResist };

    const baseRad = (h.heading * Math.PI) / 180;
    const sign = w.tick & 1 ? 1 : -1;
    const lateralA = w.nav.landing(
      h.position,
      point(
        h.position.x + Math.sin(baseRad + (sign * Math.PI) / 2) * 650,
        h.position.y - Math.cos(baseRad + (sign * Math.PI) / 2) * 650,
      ),
    );
    const lateralB = w.nav.landing(
      h.position,
      point(
        h.position.x + Math.sin(baseRad - (sign * Math.PI) / 2) * 650,
        h.position.y - Math.cos(baseRad - (sign * Math.PI) / 2) * 650,
      ),
    );
    const goal = distance2(h.position, lateralA) >= distance2(h.position, lateralB) ? lateralA : lateralB;
    decoy.destination = goal;
    decoy.speed = Math.max(15, Math.round(h.stats.moveSpeed / 10));
  },
  primitive({ w, h, p, origin, target, rank, token }) {
    if (!h.lolRules) return;
    if ((token.slot === 'Q' || token.slot === 'R') && p.id === 'P01' && target) {
      const bolt = w.skills.launch(h, p, target.position, rank, token, undefined, undefined, origin, target);
      bolt.homing = target;
      return true;
    }
    if (token.slot === 'W' && p.id === 'P23') {
      openRecast(w, h, { ...p, minRecastTicks: Math.max(4, p.minRecastTicks ?? 0) }, token, target, origin, rank);
      return true;
    }
  },
};

// ---------------------------------------------------------------------------
// 7. Anivia (Rebirth Eggnivia + Flash Frost Mid-Flight Detonation + Chilled 2x Frostbite)
// ---------------------------------------------------------------------------

const storms = new WeakMap<Hero, { field: Field; start: number; growth: number; radius: number; cost: number }>();

function endStorm(w: RiftWorld, h: Hero) {
  if (!storms.delete(h)) return;
  w.skills.endFields(h, 'R');
  close(h, 'R');
  delete h.skills.R.activeUntil;
  const base = activeKit(h).R.cooldownTicksByRank[h.skills.R.rank - 1]!;
  h.skills.R.cooldownTicks = Math.max(ticksAt(h, 'R', 'MinCooldown'), hastedCooldownTicks(w, h, 'R', base, w.tick));
}

function advanceStorm(w: RiftWorld, h: Hero) {
  const storm = storms.get(h);
  if (!storm) return;
  const { field: f, start, growth, radius, cost } = storm;
  const age = w.tick - start;
  if (channelControlled(h, w.tick) || !h.hp || h.recallAt || h.teleportAt ||
    distance2(h.position, f.position) > frozenValue(h, 'R', 'LeashBreak') ** 2) return endStorm(w, h);
  const zone = f.zone!;
  if (age > 0 && age % zone.spec.pulseIntervalTicks === 0) {
    // The cumulative cost keeps half-point pulses exact with integer mana.
    const debit = Math.round(cost * age / 20) - Math.round(cost * (age - zone.spec.pulseIntervalTicks) / 20);
    if (h.mana < debit) return endStorm(w, h);
    h.mana -= debit;
  }
  if (age <= growth) {
    const size = Math.round(200 + (radius - 200) * age / growth);
    const bonus = age === growth ? 1 + frozenValue(h, 'R', 'AdditionalSlowPercentAtMax') : 1;
    zone.spec = { ...zone.spec, radius: size, slowBps: Math.round(100 * bonus * frozenValue(h, 'R', 'SlowAmount')) };
    f.geometry = { shape: 'circle', center: f.position, radius: size };
  }
}

function iceWall(w: RiftWorld, h: Hero, origin: Vec2, aim: Vec2, p: Part<'P13'>, rank: number, token: CastToken) {
  const length = frozenValue(h, 'W', 'WallWidth', rank);
  const center = placement(origin, aimDirection(h, origin, aim), p.range);
  const dx = center.x - origin.x, dy = center.y - origin.y, n = Math.hypot(dx, dy) || 1;
  const tx = -dy / n * length / 2, ty = dx / n * length / 2;
  const a = point(center.x - tx, center.y - ty), b = point(center.x + tx, center.y + ty);
  const wall = w.skills.field(h, 'P13', center, { shape: 'wall', from: a, to: b, width: p.width }, w.tick + p.durationTicks);
  w.skills.barriers.push({ ...wall, a, b, width: p.width, cells: w.nav.addWall(a, b, p.width) });
  w.space.visit(center, length / 2 + 150, u => {
    if (!u.hp || (u.type !== 'hero' && u.type !== 'minion') || segmentDistance2(u.position, a, b) > (p.width / 2 + u.radius) ** 2 ||
      (u.side !== h.side && w.skills.resisted(u, token))) return;
    const side = (u.position.x - center.x) * dx + (u.position.y - center.y) * dy >= 0 ? 1 : -1;
    const push = side * frozenValue(h, 'W', u.type === 'hero' ? 'ChampPushDistance' : 'NonChampPushDistance', rank);
    const end = point(u.position.x + dx / n * push, u.position.y + dy / n * push);
    forceMove(w, h, u, w.nav.landing(u.position, end, true), 2);
    if (u.forcedMove?.source === h && u.forcedMove.start === w.tick) u.forcedMove.overTerrain = true;
  });
}

const ANIVIA_Q_EXPLOSION_FALLBACK: DamageSpec = {
  type: 'magic',
  base: 60,
  perRank: 35,
  attackDamageBps: 0,
  abilityPowerBps: 4500,
  baseByRank: [60, 95, 130, 165, 200],
  abilityPowerBpsByRank: [4500, 4500, 4500, 4500, 4500],
};

function isEggnivia(h: Hero, tick: number): boolean {
  return (h.stacks.eggnivia_until ?? 0) > tick;
}

export const anivia: ChampionHooks = {
  homingP01: true,
  init(_w, h) {
    if (!h.lolRules) return;
    h.preventDeath = (w, self) => {
      if (!self.lolRules || isEggnivia(self, w.tick) || w.tick < self.reviveReady) return false;
      self.reviveReady = w.tick + ticksAt(self, 'P', 'Cooldown');
      const until = w.tick + 120;
      self.stacks.eggnivia_until = until;

      self.charge = null;
      self.dash = null;
      self.attackAt = 0;
      self.attackTarget = null;
      self.recallAt = 0;
      self.teleportAt = 0;
      self.teleportStart = 0;
      self.teleportTarget = null;
      self.direction = null;
      self.destination = null;
      self.path = [];
      if (self.recasts.Q) closeRecast(self, 'Q');
      endStorm(w, self);

      refresh(self, w.tick);
      self.hp = self.maxHp;
      self.rooted = Math.max(self.rooted, until);
      w.emit({ kind: 'transform', tick: w.tick, position: self.position, seatId: self.seatId, formId: 'eggnivia', active: true });

      w.later(120, () => {
        if (self.stacks.eggnivia_until !== until) return;
        delete self.stacks.eggnivia_until;
        if (self.hp > 0) {
          const remainingHp = self.hp;
          refresh(self, w.tick);
          self.hp = Math.min(self.maxHp, remainingHp);
          w.emit({ kind: 'transform', tick: w.tick, position: self.position, seatId: self.seatId, formId: 'eggnivia', active: false });
        }
      });
      return true;
    };
  },
  death(w, h) {
    if (!h.lolRules) return;
    endStorm(w, h);
    if (h.stacks.eggnivia_until !== undefined) {
      delete h.stacks.eggnivia_until;
      w.emit({ kind: 'transform', tick: w.tick, position: h.position, seatId: h.seatId, formId: 'eggnivia', active: false });
      refresh(h, w.tick);
    }
  },
  stats(h, tick) {
    if (!h.lolRules) return;
    if (isEggnivia(h, tick)) {
      const resistMod = Math.round(frozenCalculation(h, 'P', 'BonusResists'));
      h.stats.armor += resistMod;
      h.stats.magicResist += resistMod;
    }
  },
  tick(w, h) {
    if (!h.lolRules) return;
    advanceStorm(w, h);
    if (isEggnivia(h, w.tick)) {
      h.rooted = Math.max(h.rooted, h.stacks.eggnivia_until!);
      h.attackAt = 0;
      h.attackTarget = null;
      h.direction = null;
      h.destination = null;
      h.path = [];
    }
  },
  canCast(w, h, slot, target) {
    if (!h.lolRules) return true;
    if (isEggnivia(h, w.tick)) return false;
    if (slot === 'E' && (!target || target.side === h.side || target.type === 'ward')) return false;
    if (slot === 'Q' && h.recasts.Q && w.tick < h.recasts.Q.readyAt) return false;
    return true;
  },
  forcedTarget(w, h) {
    if (h.lolRules && isEggnivia(h, w.tick)) return null;
    return undefined;
  },
  replaceAttack(w, h) {
    return h.lolRules && isEggnivia(h, w.tick);
  },
  moveSpeed() {
    return 0;
  },
  cast(w, h, slot, _target, token) {
    if (!h.lolRules) return;
    if (slot === 'Q' && !token.stage) {
      h.skills.Q.cooldownTicks = 0;
    }
    if (slot === 'R' && token.stage) {
      const field = storms.get(h)?.field, zone = field?.zone;
      if (field && zone) {
        const last = nextImpact(zone.token);
        for (const u of w.enemiesIn(h, field.position, zone.spec.radius)) {
          if (distance2(u.position, field.position) <= zone.spec.radius ** 2)
            w.skills.hit(h, u, zone.spec.damage, zone.rank, last, zone.factor?.(u) ?? 1);
        }
      }
      endStorm(w, h);
    }
  },
  primitive({ w, h, p, aim, origin, target, rank, token }) {
    if (!h.lolRules) return;

    if (p.id === 'P13' && token.slot === 'W') {
      iceWall(w, h, origin, aim, p, rank, token);
      return true;
    }
    if (p.id === 'P19' && token.slot === 'R') {
      if (token.stage) return true;
      const center = placement(origin, aim, p.range), until = w.maxTicks + 1;
      const growth = ticksAt(h, 'R', 'GrowthTime'), interval = ticksAt(h, 'R', 'TickRate');
      const multiplier = frozenValue(h, 'R', 'BonusMultiplier') / 100, start = w.tick;
      const f = w.skills.field(h, p.id, center, { shape: 'circle', center, radius: 200 }, until);
      f.slot = 'R'; f.impact = start;
      f.zone = {
        token, rank, spec: { ...p, durationTicks: until - start, pulseIntervalTicks: interval },
        factor: () => interval / 20 * (w.tick - start >= growth ? multiplier : 1)
      };
      w.skills.addZone(f);
      storms.set(h, { field: f, start, growth, radius: p.radius, cost: frozenValue(h, 'R', 'ManaCostPerSecond') });
      h.skills.R.stage = 1;
      h.skills.R.activeUntil = h.skills.R.recastUntil = until;
      h.skills.R.recastReadyAt = start + interval;
      h.skills.R.cooldownTicks = 0;
      advanceStorm(w, h);
      return true;
    }
    if (token.slot === 'Q') {
      if (p.id === 'P02' && !token.stage) {
        const stunTicks = Math.round(20 * frozenValue(h, 'Q', 'StunDuration', rank));
        const kitRecast = activeKit(h).Q.primitives.find((x): x is Part<'P23'> => x.id === 'P23');
        const explosionDamage =
          kitRecast?.followup.kind === 'detonate' ? kitRecast.followup.damage : ANIVIA_Q_EXPLOSION_FALLBACK;

        const recastSpec: Part<'P23'> = {
          ...BASE_GEOMETRY,
          id: 'P23',
          kind: 'RECAST_FOLLOWUP',
          range: 1100,
          trigger: 'cast',
          windowTicks: 25,
          minRecastTicks: 3,
          cooldownMode: 'on_finish',
          autoDetonateOnExpire: true,
          trackMissile: true,
          followup: {
            kind: 'detonate',
            radius: 225,
            damage: explosionDamage,
            control: { kind: 'stun', durationTicks: stunTicks },
          },
        };
        token.recast = recastSpec;
        openRecast(w, h, recastSpec, token, null, origin, rank);

        const sphereSpec: Part<'P02'> = {
          ...p,
          range: 1100,
          width: 110,
          projectileSpeed: 48,
          canPierceTerrain: true,
          blockedByMinions: false,
          damageFalloffBps: 0,
        };
        const sphere = w.skills.launch(h, sphereSpec, aimDirection(h, origin, aim), rank, token, 1100, undefined, origin);
        sphere.expires = w.tick + 25;
      }
      return true;
    }

    if (token.slot === 'E' && p.id === 'P01') {
      const bolt = w.skills.launch(h, p, target?.position ?? aim, rank, token, undefined, undefined, origin, target);
      if (target) bolt.homing = target;
      bolt.impactPower = (u) => {
        const mark = u.marks.anivia_chilled;
        return mark && mark.sourceSeat === h.seatId && mark.expiresTick > w.tick ? 2 : 1;
      };
      return true;
    }
  },
  hit(w, h, u, token) {
    if (!h.lolRules || !token.slot || !u.hp) return;
    if (token.slot === 'Q') {
      const duration = ticksAt(h, 'Q', 'SlowDuration');
      setMark(w, h, u, 'anivia_chilled', 1, 1, duration);
      slow(w, u, 100 * frozenValue(h, 'R', 'SlowAmount', Math.max(1, h.skills.R.rank)), duration, h);
    } else if (token.slot === 'R') {
      const storm = storms.get(h);
      if (storm && w.tick - storm.start < storm.growth)
        slow(w, u, 100 * frozenValue(h, 'R', 'SlowAmount'), ticksAt(h, 'R', 'ChillDuration'), h);
      if (storm && w.tick - storm.start >= storm.growth) {
        const duration = ticksAt(h, 'R', 'ChillDuration');
        setMark(w, h, u, 'anivia_chilled', 1, 1, duration);
        slow(w, u, 100 * frozenValue(h, 'R', 'SlowPercentEmpoweredTT'), Math.round(duration * frozenValue(h, 'R', 'SlowDurationAtMaxMultiplier')), h);
      }
    }
  },
};

// ---------------------------------------------------------------------------
// 8. Ryze (Arcane Mastery + Spell Flux + Overload Spread)
// ---------------------------------------------------------------------------

const RYZE_OVERLOAD_BONUS = [0.40, 0.55, 0.70, 1.00] as const;
const ryzeFluxConsumedTokens = new WeakSet<CastToken>();
const ryzeScaledCastTokens = new WeakMap<CastToken, Set<unknown>>();

export const ryze: ChampionHooks = {
  stats(h) {
    if (!h.lolRules) return;
    const bonusMaxMana = Math.round((h.stats.mana * 0.10 * h.stats.abilityPower) / 100);
    h.stacks.ryze_passive_mana = bonusMaxMana;
    h.stats.mana += bonusMaxMana;
  },
  cast(_w, h, slot) {
    if (!h.lolRules) return;
    if (slot === 'W' || slot === 'E') {
      h.skills.Q.cooldownTicks = 0;
    }
  },
  primitive({ w, h, p, aim, origin, target, rank, token }) {
    if (!h.lolRules) return;
    const passiveMana = h.stacks.ryze_passive_mana ?? 0;

    if (token.slot === 'Q' && p.id === 'P01') {
      const extraManaDmg = Math.floor(passiveMana * 0.02);
      const qSpec: Part<'P01'> = { ...p, damage: addFlatDamageSpec(p.damage, extraManaDmg) };
      const bolt = w.skills.launch(h, qSpec, aimDirection(h, origin, aim), rank, token, undefined, undefined, origin);
      bolt.impactPower = (u) => {
        const flux = u.marks.ryze_flux;
        if (flux && flux.sourceSeat === h.seatId && flux.expiresTick > w.tick) {
          delete u.marks.ryze_flux;
          procMark(w, h, u, 'ryze_flux', 1);
          ryzeFluxConsumedTokens.add(token);
          return 1 + RYZE_OVERLOAD_BONUS[Math.min(3, h.skills.R.rank)]!;
        }
        return 1;
      };
      return true;
    }

    if ((token.slot === 'W' || token.slot === 'E') && passiveMana > 0 && (p.id === 'P06' || p.id === 'P04')) {
      let seen = ryzeScaledCastTokens.get(token);
      if (!seen) {
        seen = new Set();
        ryzeScaledCastTokens.set(token, seen);
      }
      if (!seen.has(p)) {
        seen.add(p);
        const ratio = token.slot === 'W' ? 0.03 : 0.02;
        const upgraded = { ...p, damage: addFlatDamageSpec(p.damage, Math.floor(passiveMana * ratio)) };
        seen.add(upgraded);
        w.skills.apply(h, upgraded, aim, target, rank, token, origin);
        return true;
      }
    }
  },
  hit(w, h, u, token) {
    if (!h.lolRules || !token.slot) return;
    if (token.slot === 'E' && u.hp > 0) {
      setMark(w, h, u, 'ryze_flux', 1, 1, 80);
      return;
    }
    if (token.slot === 'Q' && ryzeFluxConsumedTokens.has(token)) {
      const qPrim = activeKit(h).Q.primitives[0];
      if (!qPrim || !('damage' in qPrim)) return;
      const extraManaDmg = Math.floor((h.stacks.ryze_passive_mana ?? 0) * 0.02);
      const qDamage = addFlatDamageSpec(qPrim.damage, extraManaDmg);
      const qRank = token.rank ?? h.skills.Q.rank;
      const mult = 1 + RYZE_OVERLOAD_BONUS[Math.min(3, h.skills.R.rank)]!;
      const queue: Unit[] = [u];
      while (queue.length > 0) {
        const center = queue.shift()!;
        for (const other of w.enemiesIn(h, center.position, 350)) {
          if (other === u || !other.hp) continue;
          const flux = other.marks.ryze_flux;
          if (!flux || flux.sourceSeat !== h.seatId || flux.expiresTick <= w.tick) continue;
          delete other.marks.ryze_flux;
          procMark(w, h, other, 'ryze_flux', 1);
          queue.push(other);
          w.skills.hit(h, other, qDamage, qRank, nextImpact(token), mult);
        }
      }
    }
  },
};

// ---------------------------------------------------------------------------
// 9. Fizz (Nimble Fighter)
// ---------------------------------------------------------------------------

export const fizz: ChampionHooks = {
  incomingMultiplier(_w, h) {
    if (!h.lolRules) return 10000;
    const ratio = Math.max(0.5, 1 - (4 + 0.01 * h.stats.abilityPower) / 120);
    return Math.round(10000 * ratio);
  },
};

// ---------------------------------------------------------------------------
// 10. Twisted Fate (Loaded Dice)
// ---------------------------------------------------------------------------

export const twistedFate: ChampionHooks = {
  kill(w, h, u) {
    if (!h.lolRules || u.side === h.side) return;
    if (u.type !== 'minion' && u.type !== 'monster') return;
    const roll = w.rng.int('mist', 8);
    const bonus = roll >= 5 ? 6 : roll + 1;
    grantGold(h, bonus);
  },
};

// ---------------------------------------------------------------------------
// 11. Akali (Assassin's Mark + 2-Stage Shuriken Flip + 2-Stage Perfect Execution)
// ---------------------------------------------------------------------------

interface AkaliRing {
  w: RiftWorld;
  center: Vec2;
  expires: number;
}

interface AkaliR2Sweep {
  w: RiftWorld;
  prevPos: Vec2;
  rank: number;
  token: CastToken;
  hit: Set<number>;
}

const akaliRings = new WeakMap<Hero, AkaliRing>();
const akaliR2Sweeps = new WeakMap<Hero, AkaliR2Sweep>();

const AKALI_R2_MIN_DAMAGE: DamageSpec = {
  type: 'magic',
  base: 70,
  perRank: 70,
  attackDamageBps: 0,
  abilityPowerBps: 3000,
  baseByRank: [70, 140, 210],
  abilityPowerBpsByRank: [3000, 3000, 3000],
};

function checkAkaliRing(h: Hero) {
  const ring = akaliRings.get(h);
  if (!ring) return;
  const { w, center, expires } = ring;
  if (w.tick >= expires || !h.hp) {
    akaliRings.delete(h);
    delete h.stacks.akali_ring_x;
    delete h.stacks.akali_ring_y;
    return;
  }
  if (distance2(h.position, center) >= 500 ** 2) {
    akaliRings.delete(h);
    delete h.stacks.akali_ring_x;
    delete h.stacks.akali_ring_y;
    h.stacks.swinging_kama_until = w.tick + 80;
  }
}

function sweepAkaliR2(h: Hero) {
  const sweep = akaliR2Sweeps.get(h);
  if (!sweep) return;
  const { w, prevPos, rank, token, hit } = sweep;
  const curPos = h.position;
  const stepRadius = Math.ceil(Math.sqrt(distance2(prevPos, curPos))) + 120;
  for (const u of w.enemiesIn(h, curPos, stepRadius)) {
    if (hit.has(u.index) || segmentDistance2(u.position, prevPos, curPos) > (u.radius + 65) ** 2) continue;
    hit.add(u.index);
    const missingFrac = u.maxHp > 0 ? Math.min(0.70, (u.maxHp - u.hp) / u.maxHp) : 0;
    const mult = 1 + (2 * missingFrac) / 0.70;
    w.skills.hit(h, u, AKALI_R2_MIN_DAMAGE, rank, nextImpact(token), mult);
  }
  sweep.prevPos = { ...curPos };
}

export const akali: ChampionHooks = {
  canCast(w, h, slot) {
    if (!h.lolRules) return true;
    if ((slot === 'E' || slot === 'R') && (h.rooted > w.tick || w.skills.grounded(h))) return false;
    if (slot === 'R' && h.recasts.R && w.tick < h.recasts.R.readyAt) return false;
    return true;
  },
  death(_w, h) {
    akaliRings.delete(h);
    akaliR2Sweeps.delete(h);
    delete h.stacks.akali_ring_x;
    delete h.stacks.akali_ring_y;
    delete h.stacks.swinging_kama_until;
  },
  tick(w, h) {
    if (!h.lolRules) return;
    if ((h.stacks.swinging_kama_until ?? 0) > 0 && w.tick >= h.stacks.swinging_kama_until!) {
      delete h.stacks.swinging_kama_until;
    }
    checkAkaliRing(h);
  },
  moved(h) {
    if (!h.lolRules) return;
    sweepAkaliR2(h);
    checkAkaliRing(h);
  },
  attackReach(w, h) {
    if (!h.lolRules) return undefined;
    return (h.stacks.swinging_kama_until ?? 0) > w.tick ? h.stats.attackRange + 125 : undefined;
  },
  moveSpeed(w, h, dx, dy) {
    if (!h.lolRules || (!dx && !dy)) return 0;
    const empowered = (h.stacks.swinging_kama_until ?? 0) > w.tick;
    const ring = akaliRings.get(h);
    if (!empowered && !ring) return 0;

    let active = false;
    if (empowered) {
      active = w.teams[opposite(h.side)].some((foe) => {
        if (!foe.hp || distance2(h.position, foe.position) > 1400 ** 2) return false;
        const ex = foe.position.x - h.position.x;
        const ey = foe.position.y - h.position.y;
        return dx * ex + dy * ey > 0;
      });
    }
    if (!active && ring && ring.expires > w.tick) {
      const awayX = h.position.x - ring.center.x;
      const awayY = h.position.y - ring.center.y;
      active = !awayX && !awayY ? true : dx * awayX + dy * awayY >= 0;
    }
    if (!active) return 0;

    const pct = 0.35 + (0.40 * (h.level - 1)) / 17;
    return Math.round(2 * h.stats.moveSpeed * pct);
  },
  attackImpact(w, h, u) {
    if (!h.lolRules || (h.stacks.swinging_kama_until ?? 0) <= w.tick) return;
    if (u.type === 'structure' || u.type === 'ward') return;
    delete h.stacks.swinging_kama_until;
    const bonusAD = Math.max(0, h.stats.attackDamage - baseAttackDamage(h));
    const dmg = 35 + Math.round((147 * (h.level - 1)) / 17) + Math.round(0.6 * bonusAD + 0.55 * h.stats.abilityPower);
    if (u.hp > 0) {
      w.damage(h, u, dmg, 'magic', 'effect');
    }
    h.mana = Math.min(h.maxMana, h.mana + 15);
  },
  cast(w, h, slot, _target, token, aim) {
    if (!h.lolRules) return;
    if (slot === 'R' && token.stage === 1) {
      // Keep followup swap anchor at Akali's current position so followup does not overwrite our 800-unit R2 dash.
      token.origin = { ...h.position };
      const dir = aimDirection(h, h.position, aim);
      const end = w.nav.landing(h.position, toward(h.position, dir, 800), true);
      const sweep: AkaliR2Sweep = { w, prevPos: { ...h.position }, rank: token.rank ?? h.skills.R.rank, token, hit: new Set() };
      akaliR2Sweeps.set(h, sweep);
      sweepAkaliR2(h);
      h.dash = {
        end,
        remaining: 5,
        through: true,
        hit: new Set(),
        rank: sweep.rank,
        token,
        landing: () => {
          sweepAkaliR2(h);
          akaliR2Sweeps.delete(h);
          checkAkaliRing(h);
        },
      };
    }
  },
  primitive({ w, h, p, aim, origin, target, rank, token }) {
    if (!h.lolRules) return;

    if (token.slot === 'E' && p.id === 'P01' && !token.stage) {
      const dir = aimDirection(h, origin, aim);
      const backDest = w.nav.landing(origin, toward(origin, dir, -300), true);
      w.skills.launch(h, { ...p, range: 825 }, dir, rank, token, 825, undefined, origin);
      h.dash = {
        end: backDest,
        remaining: 4,
        through: true,
        hit: new Set(),
        rank,
        token,
        landing: () => checkAkaliRing(h),
      };
      return true;
    }

    if (token.slot === 'R') {
      if (p.id === 'P07' && !token.stage) {
        const victim = target?.hp && target.side !== h.side ? target : null;
        const dir = victim ? aimDirection(h, origin, victim.position) : aimDirection(h, origin, aim);
        const vaultEnd = w.nav.landing(origin, toward(origin, dir, 750), true);
        const hitSet = new Set<number>();
        h.dash = {
          end: vaultEnd,
          remaining: 6,
          through: true,
          damage: p.damage,
          hit: hitSet,
          rank,
          token,
          landing: () => {
            if (victim && victim.hp > 0 && !hitSet.has(victim.index)) {
              hitSet.add(victim.index);
              w.skills.hit(h, victim, p.damage, rank, token);
            }
            checkAkaliRing(h);
          },
        };

        const r2Spec: Part<'P23'> = {
          ...BASE_GEOMETRY,
          id: 'P23',
          kind: 'RECAST_FOLLOWUP',
          range: 800,
          trigger: 'cast',
          windowTicks: 200,
          minRecastTicks: 50,
          followup: { kind: 'swap', anchor: 'cast_origin' },
        };
        token.recast = r2Spec;
        openRecast(w, h, r2Spec, token, victim, origin, rank);
      }
      return true;
    }
  },
  hit(w, h, u, token) {
    if (!h.lolRules || !token.slot || u.type !== 'hero' || u.side === h.side) return;
    const center = { ...u.position };
    akaliRings.set(h, { w, center, expires: w.tick + 80 });
    h.stacks.akali_ring_x = Math.max(0, Math.round(center.x));
    h.stacks.akali_ring_y = Math.max(0, Math.round(center.y));
    checkAkaliRing(h);
  },
};

// ---------------------------------------------------------------------------
// 12. Swain (Ravenous Flock + 2-Stage Nevermove Outbound -> Return Detonation Root -> Pull)
// ---------------------------------------------------------------------------

const swainRootedTargets = new WeakMap<Hero, Unit[]>();

const SWAIN_E_OUTBOUND_DAMAGE: DamageSpec = {
  type: 'magic',
  base: 35,
  perRank: 35,
  attackDamageBps: 0,
  abilityPowerBps: 2500,
  baseByRank: [35, 70, 105, 140, 175],
  abilityPowerBpsByRank: [2500, 2500, 2500, 2500, 2500],
};

const SWAIN_E_RETURN_FALLBACK: DamageSpec = {
  type: 'magic',
  base: 90,
  perRank: 40,
  attackDamageBps: 0,
  abilityPowerBps: 7000,
  baseByRank: [90, 130, 170, 210, 250],
  abilityPowerBpsByRank: [7000, 7000, 7000, 7000, 7000],
};

function ripSoul(w: RiftWorld, h: Hero) {
  if (!h.lolRules) return;
  h.stacks.soul_fragments = (h.stacks.soul_fragments ?? 0) + 1;
  h.bonusPermHp += 12;
  refresh(h, w.tick);
  if (h.hp > 0) {
    const healRatio = 0.03 + 0.01 * Math.min(3, h.skills.R.rank);
    heal(w, h, h, Math.round(healRatio * h.maxHp));
  }
}

export const swain: ChampionHooks = {
  death(_w, h) {
    swainRootedTargets.delete(h);
  },
  championDeath(w, observer, victim) {
    if (!observer.lolRules || victim.side === observer.side) return;
    if (distance2(observer.position, victim.position) <= 1350 ** 2) {
      ripSoul(w, observer);
    }
  },
  cast(w, h, slot, _target, token) {
    if (!h.lolRules) return;
    if (slot === 'E' && token.stage === 1) {
      const rooted = swainRootedTargets.get(h) ?? [];
      swainRootedTargets.delete(h);
      for (const u of rooted) {
        if (!u.hp) continue;
        const stillRooted =
          (u.type === 'hero' && u.rooted > w.tick) ||
          (u.marks.swain_rooted?.sourceSeat === h.seatId && u.marks.swain_rooted.expiresTick > w.tick);
        if (!stillRooted) continue;
        delete u.marks.swain_rooted;
        const gap = Math.sqrt(distance2(u.position, h.position));
        if (gap > 0) {
          forceMove(w, h, u, toward(u.position, h.position, Math.min(290, gap)), 6);
        }
        if (u.type === 'hero' && u.side !== h.side) {
          ripSoul(w, h);
        }
      }
    }
  },
  primitive({ w, h, p, aim, origin, rank, token }) {
    if (!h.lolRules) return;
    if (token.slot === 'E') {
      if (p !== activeKit(h).E.primitives[0] || token.stage) return true;
      const returnDamage = 'damage' in p && p.damage ? p.damage : SWAIN_E_RETURN_FALLBACK;
      const outboundSpec: Part<'P02'> = {
        ...BASE_GEOMETRY,
        id: 'P02',
        kind: 'LINEAR_PIERCING_SHOT',
        range: 850,
        width: 90,
        projectileSpeed: 55,
        canPierceTerrain: true,
        blockedByMinions: false,
        damageFalloffBps: 0,
        heroesOnly: false,
        damage: SWAIN_E_OUTBOUND_DAMAGE,
      };
      const outbound = w.skills.launch(h, outboundSpec, aimDirection(h, origin, aim), rank, token, 850, undefined, origin);

      outbound.onRangeEnd = (turnPos) => {
        const savedTurn = { ...turnPos };
        w.later(1, () => {
          if (!h.hp) return;
          const retToken = nextImpact(token);
          const distToSwain = Math.max(1, Math.ceil(Math.sqrt(distance2(savedTurn, h.position))));
          const returnSpec: Part<'P02'> = {
            ...outboundSpec,
            range: distToSwain,
            projectileSpeed: 65,
            damage: returnDamage,
          };
          const ret = w.skills.launch(
            h,
            returnSpec,
            aimDirection(h, savedTurn, h.position),
            rank,
            retToken,
            distToSwain,
            undefined,
            savedTurn,
          );
          ret.expires = w.tick + 120;

          ret.onTravel = (_from, to) => {
            if (!h.hp) {
              ret.distance = ret.range;
              return;
            }
            const dx = h.position.x - to.x;
            const dy = h.position.y - to.y;
            const len = Math.hypot(dx, dy);
            if (len <= 1) {
              ret.distance = ret.range;
              return;
            }
            ret.dx = dx / len;
            ret.dy = dy / len;
            ret.velocity = { x: Math.round(ret.dx * ret.speed), y: Math.round(ret.dy * ret.speed) };
            ret.range = ret.distance + Math.max(1, Math.ceil(len));
          };

          ret.onContact = (firstEnemy, contactPos) => {
            const victims = w.enemiesIn(h, contactPos, 175);
            if (firstEnemy.hp > 0 && !victims.includes(firstEnemy)) {
              victims.unshift(firstEnemy);
            }
            const rootedNow: Unit[] = [];
            for (const u of victims) {
              if (!u.hp) continue;
              if (w.skills.hit(h, u, returnDamage, rank, nextImpact(retToken))) {
                if (u.hp > 0) {
                  hardControl(w, h, u, 'root', 30);
                  setMark(w, h, u, 'swain_rooted', 1, 1, 30);
                  rootedNow.push(u);
                }
              }
            }
            if (rootedNow.length > 0 && h.hp > 0) {
              swainRootedTargets.set(h, rootedNow);
              const e2Spec: Part<'P23'> = {
                ...BASE_GEOMETRY,
                id: 'P23',
                kind: 'RECAST_FOLLOWUP',
                range: 1200,
                trigger: 'cast',
                windowTicks: 30,
                followup: { kind: 'detonate', radius: 1, damage: ZERO_MAGIC_DAMAGE },
              };
              const recastToken: CastToken = {
                slot: 'E',
                hit: true,
                rank,
                stage: 0,
                caster: h,
                opening: null,
              };
              openRecast(w, h, e2Spec, recastToken, rootedNow[0] ?? null, { x: -2000, y: -2000 }, rank);
              h.skills.E.recastUntil = w.tick + 30;
            }
            return 'stop';
          };
        });
      };
      return true;
    }
  },
  hit(w, h, u, token) {
    if (!h.lolRules) return;
    if (token.slot === 'W' && u.type === 'hero' && u.side !== h.side) {
      ripSoul(w, h);
    }
  },
};

export const m23MidHooks: Readonly<Record<string, ChampionHooks>> = {
  lissandra,
  syndra,
  xerath,
  viktor,
  talon,
  leblanc,
  anivia,
  ryze,
  fizz,
  twisted_fate: twistedFate,
  akali,
  swain,
};
