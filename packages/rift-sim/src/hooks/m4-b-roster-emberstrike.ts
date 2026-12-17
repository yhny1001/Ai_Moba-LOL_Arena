import { frozenCalculation } from '../frozen-numbers.js';
import type { Vec2 } from '@arena/protocol';
import { applySpellOnHit, rollCrit, shield, slow } from '../combat.js';
import { lolCritMultiplierBps, nextImpact } from '../entities.js';
import type { Hero, Unit, CastToken } from '../entities.js';
import { distance2, segmentDistance2 } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import { numberAt, ticksAt, open } from './m4-b-roster-common.js';
import type { CastEffect, Part } from './types.js';

// ShyvanaQ.mClientData.mTargeterDefinitions[0].coneAngleDegrees in the 16.23 BIN.
const coneHalfAngle = (35 * Math.PI) / 360;
const coneCos = Math.cos(coneHalfAngle),
  coneSin = Math.sin(coneHalfAngle);

export function furyOnAttack(h: Hero) {
  // Accumulate fractional fury without quantizing each individual attack.
  const gained = (h.stacks.attackFuryHundredths ?? 0) + Math.round(100 * numberAt(h, 'R', 'FuryGain'));
  h.mana = Math.min(h.maxMana, h.mana + Math.floor(gained / 100));
  h.stacks.attackFuryHundredths = gained % 100;
}
export function armEmberstrike(w: RiftWorld, h: Hero, t: CastToken) {
  h.nextAttack = 0;
  h.stacks.emberStage = (t.stage ?? 0) + 1;
  h.stacks.emberExpires = w.tick + ticksAt(h, 'Q', 'EnhanceDuration');
  h.skills.Q.stage = 0;
  delete h.skills.Q.recastUntil;
}
export function emberPassive(w: RiftWorld, h: Hero, u: Unit) {
  if (!h.skills.Q.rank) return;
  h.skills.Q.cooldownTicks = Math.max(0, h.skills.Q.cooldownTicks - ticksAt(h, 'Q', 'Cooldown_Reduction'));
  if (u.type === 'structure' || u.type === 'ward' || !u.hp) return;
  const raw = u.maxHp * frozenCalculation(h, 'Q', 'Calc_Max_Health_Damage');
  w.damage(
    h,
    u,
    u.type === 'hero'
      ? raw
      : Math.min(
          frozenCalculation(h, 'Q', 'Calc_Max_Health_Monster_Maximum'),
          Math.max(frozenCalculation(h, 'Q', 'Calc_Max_Health_Monster_Minimum'), raw)
        ),
    'magic',
    'proc'
  );
}
export function emberAttack(w: RiftWorld, h: Hero, u: Unit) {
  if ((h.stacks.emberExpires ?? 0) <= w.tick || !h.stacks.emberStage) return false;
  if (distance2(h.position, u.position) > (h.stats.attackRange + numberAt(h, 'Q', 'Bonus_Attack_Range') + u.radius + 80) ** 2)
    return true;
  const stage = h.stacks.emberStage;
  h.stacks.emberStage = 0;
  if (u.type === 'hero' && (u.dodgeAttackUntil ?? 0) > w.tick) return true;
  const amount = frozenCalculation(h, 'Q', stage === 3 ? 'Calc_Dragon_Form_Damage' : 'Calc_Damage');
  const critical = stage < 3 && rollCrit(w, h);
  const multiplier = critical
    ? (lolCritMultiplierBps(h) / 10000) * (u.type === 'hero' && u.passives.has('crit_guard') ? 0.75 : 1)
    : 1;
  const dealt = w.damage(h, u, amount * multiplier, stage === 3 ? 'true' : 'physical', 'attack');
  if (stage < 3) {
    const radius = stage === 1 ? numberAt(h, 'Q', 'Q1Length') : numberAt(h, 'Q', 'Q2Radius');
    const origin = stage === 1 ? h.position : u.position,
      dx = u.position.x - h.position.x,
      dy = u.position.y - h.position.y;
    const length = Math.hypot(dx, dy) || 1;
    for (const other of w.enemiesIn(h, origin, radius)) {
      if (other === u || other.type === 'ward' || other.type === 'structure') continue;
      if (stage === 1) {
        const x = other.position.x - origin.x,
          y = other.position.y - origin.y;
        const forward = (x * dx + y * dy) / length,
          across = Math.abs(x * dy - y * dx) / length;
        if (forward < 0 || across * coneCos - forward * coneSin > other.radius) continue;
      }
      w.damage(h, other, amount, 'physical', 'spell');
    }
  }
  applySpellOnHit(w, h, u, dealt, 10000);
  emberPassive(w, h, u);
  if (!h.form) furyOnAttack(h);
  if (stage < (h.form ? 3 : 2)) {
    open(w, h, 'Q', ticksAt(h, 'Q', 'RecastDuration'), stage);
    h.stacks.emberLock = w.tick + ticksAt(h, 'Q', 'LockoutDuration');
  }
  return true;
}
interface Scorch {
  from: Vec2;
  to: Vec2;
  radius: number;
  until: number;
}
function fireball(w: RiftWorld, h: Hero, p: Part<'P01'>, rank: number, t: CastToken, origin: Vec2, aim: Vec2) {
  const dragon = !!h.form,
    range = dragon ? 1000 : 800,
    width = dragon ? 180 : 150;
  const missile = w.skills.launch(h, { ...p, width, projectileSpeed: dragon ? 80 : 75 }, aim, rank, t, range, undefined, origin);
  const victims = new Set<number>(),
    scorches: Scorch[] = [];
  const duration = ticksAt(h, 'E', 'GroundLingerDuration'),
    interval = 5;
  const groundDps = frozenCalculation(h, 'E', 'DamagePerSecond');
  const pulseRadius = numberAt(h, 'E', dragon ? 'DragonGroundRadius' : 'GroundRadius');
  const hit = (u: Unit) => {
    if (!u.hp || u.type === 'ward' || u.type === 'structure') return;
    const token = nextImpact(t);
    if (w.skills.resisted(u, token)) return;
    const percent = Math.min(
      u.type === 'monster' ? frozenCalculation(h, 'E', 'Calc_Max_Health_Monster_Maximum') : Infinity,
      frozenCalculation(h, 'E', 'Calc_Max_Health_Damage') * u.maxHp
    );
    const amount = (frozenCalculation(h, 'E', 'Damage') + percent) * (dragon ? numberAt(h, 'E', 'DamageDragonMod') : 1);
    const factor = victims.has(u.index) ? frozenCalculation(h, 'E', 'Calc_Multihit_Efficacy') : 1;
    victims.add(u.index);
    w.damage(h, u, amount * factor, 'magic', 'spell', false, token);
    w.skills.landed(h, u, token);
    slow(
      w,
      u,
      Math.round(10000 * frozenCalculation(h, 'E', dragon ? 'Calc_Slow_Dragon' : 'Calc_Slow')),
      ticksAt(h, 'E', 'SlowDuration'),
      h
    );
  };
  const scorch = (from: Vec2, to: Vec2, radius: number) => {
    const until = w.tick + duration;
    scorches.push({ from: { ...from }, to: { ...to }, radius, until });
    const geometry =
      from.x === to.x && from.y === to.y
        ? { shape: 'circle' as const, center: to, radius }
        : {
            shape: 'line' as const,
            origin: from,
            direction: missile.geometry.shape === 'line' ? missile.geometry.direction : { x: 0, y: 0 },
            width: radius * 2,
            range: Math.round(Math.sqrt(distance2(from, to))),
          };
    const field = w.skills.field(h, 'P19', from, geometry, until);
    field.slot = 'E';
    w.skills.fields.push(field);
  };
  const explode = (at: Vec2) => {
    for (const u of w.enemiesIn(h, at, pulseRadius)) hit(u);
    if (dragon) scorch(at, at, pulseRadius);
  };
  missile.onContact = (u, at) => {
    if (u.type === 'ward') return 'pierce';
    if (!dragon) {
      explode(at);
      return 'stop';
    }
    if (u.type === 'hero' || u.type === 'monster') explode(u.position);
    else hit(u);
    return 'pierce';
  };
  missile.onRangeEnd = explode;
  if (!dragon) return;
  missile.onTravel = (from, to) => {
    if (distance2(from, to)) scorch(from, to, numberAt(h, 'E', 'DragonTrailRadius'));
  };
  const burn = () => {
    const burned = new Set<number>();
    for (const field of scorches) {
      if (field.until < w.tick) continue;
      const center = { x: Math.round((field.from.x + field.to.x) / 2), y: Math.round((field.from.y + field.to.y) / 2) };
      for (const u of w.enemiesIn(h, center, field.radius + Math.ceil(Math.sqrt(distance2(field.from, field.to)) / 2))) {
        if (
          u.type === 'ward' ||
          burned.has(u.index) ||
          segmentDistance2(u.position, field.from, field.to) > (field.radius + u.radius) ** 2
        )
          continue;
        burned.add(u.index);
        w.damage(h, u, (groundDps * interval) / 20, 'magic', 'effect');
      }
    }
    if (w.tick < missile.expires + duration) w.later(interval, burn);
  };
  w.later(interval, burn);
}
export function shyvanaAbility(c: CastEffect) {
  if (c.token.slot === 'Q') return true;
  if (c.token.slot === 'W' && c.p.id === 'P17') {
    const { w, h } = c;
    const foes = w.enemiesIn(h, h.position, numberAt(h, 'W', 'Shield_Radius')).filter((u) => u.type === 'hero');
    shield(
      w,
      h,
      h,
      frozenCalculation(h, 'W', 'Calc_Shield') + foes.length * frozenCalculation(h, 'W', 'Calc_Shield_Per_Nearby_Champion'),
      ticksAt(h, 'W', 'Duration'),
      'inferno_aegis'
    );
    return true;
  }
  if (c.token.slot === 'E' && c.p.id === 'P01') {
    fireball(c.w, c.h, c.p, c.rank, c.token, c.origin, c.aim);
    return true;
  }
}
