import { TICK_RATE_HZ } from '@arena/protocol';
import type { Vec2 } from '@arena/protocol';
import { setMark } from '../advanced.js';
import { heal, slow } from '../combat.js';
import { nextImpact, refresh } from '../entities.js';
import type { CastToken, Hero, Unit } from '../entities.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { distance2, toward } from '../navigation.js';
import type { Field } from '../skills.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks, Part } from './types.js';

const ticks = (seconds: number) => Math.round(seconds * TICK_RATE_HZ);
const snipStacks = 4; // Q's frozen tooltip caps Snippy at four basic attacks.

function thousandCuts(w: RiftWorld, h: Hero, target: Unit, token?: CastToken) {
  if (!target.hp || target.type === 'structure' || target.type === 'ward') return;
  let raw = target.maxHp * frozenCalculation(h, 'P', 'PercentHealth1000Cuts');
  if (target.type === 'monster') raw = Math.min(raw, frozenCalculation(h, 'P', 'MonsterDamageCap'));
  if (target.type === 'minion' && target.hp < target.maxHp * frozenValue(h, 'P', 'ExecuteThreshold'))
    raw += frozenCalculation(h, 'P', 'ExecuteDamage');
  const dealt = w.damage(h, target, Math.round(raw), 'magic', 'effect', false, token);
  if (target.type === 'hero' && dealt > 0) {
    const healing = Math.min(frozenCalculation(h, 'P', 'HealCap'), dealt * frozenCalculation(h, 'P', 'HealingPercent'));
    heal(w, h, h, healing);
  }
}

function castSnips(w: RiftWorld, h: Hero, aim: Vec2, token: CastToken) {
  const shapes = h.spec.kit.Q.primitives.filter(p => p.id === 'P06');
  const mini = shapes[0], final = shapes[1];
  if (!mini || !final) return;
  const charge = h.marks.snippy;
  const count = 2 + (charge && charge.expiresTick > w.tick ? charge.stacks : 0);
  delete h.marks.snippy;
  const angle = h.heading * Math.PI / 180;
  const dx = aim.x - h.position.x, dy = aim.y - h.position.y;
  const length = Math.hypot(dx, dy);
  const ray = length ? { x: dx / length, y: dy / length } : { x: Math.sin(angle), y: -Math.cos(angle) };
  const rank = token.rank ?? h.skills.Q.rank;
  const snip = (p: Part<'P06'>, impact: CastToken) => {
    if (!h.hp) return;
    const halfAngle = p.angleDeg * Math.PI / 360;
    const cos = Math.cos(halfAngle), sin = Math.sin(halfAngle);
    for (const u of w.enemiesIn(h, h.position, p.range)) {
      const x = u.position.x - h.position.x, y = u.position.y - h.position.y;
      const forward = x * ray.x + y * ray.y, lateral = Math.abs(x * ray.y - y * ray.x);
      if (forward < -u.radius || lateral * cos - forward * sin > u.radius) continue;
      const center = lateral <= (p.centerWidth ?? 0) / 2 + u.radius;
      let factor = 1;
      if (u.type === 'minion') {
        const execute = u.hp < u.maxHp * frozenValue(h, 'Q', 'ExecuteThreshold', rank);
        factor = execute ? 1 + frozenValue(h, 'Q', 'ExecuteBonus', rank) / 100 : frozenValue(h, 'Q', 'MinionMod', rank);
      }
      const trueFraction = center ? (p.centerTrueDamageBps ?? 0) / 10000 : 0;
      if (w.skills.hit(h, u, p.damage, rank, impact, factor, undefined, trueFraction) && center)
        thousandCuts(w, h, u, impact);
    }
  };
  // One windup contains every snip, including the large, final strike. E can move the origin mid-cast.
  for (let i = 1; i <= count; i++) {
    const shape = i === count ? final : mini, impact = nextImpact(token);
    w.later(Math.round(i * mini.castDelayTicks / count), () => snip(shape, impact));
  }
}

interface Mist {
  field: Field;
  radius: number;
  until: number;
  recenterAt: number;
  cooldownAt: number;
  resists: number;
  pullSpeed: number;
  moved: boolean;
  destination?: Vec2;
}
const mists = new WeakMap<Hero, Mist>();

function closeMist(w: RiftWorld, h: Hero) {
  if (!mists.delete(h)) return;
  w.skills.endFields(h, 'W');
  h.skills.W.stage = 0;
  delete h.skills.W.activeUntil;
  delete h.skills.W.recastUntil;
  delete h.skills.W.recastReadyAt;
  refresh(h, w.tick);
}

function moveMist(h: Hero, mist: Mist) {
  mist.moved = true;
  mist.destination = { ...h.position };
  h.skills.W.stage = 0;
  delete h.skills.W.recastUntil;
  delete h.skills.W.recastReadyAt;
}

function advanceMist(w: RiftWorld, h: Hero, mist: Mist) {
  if (w.tick >= mist.until) { closeMist(w, h); return; }
  if (mist.destination) {
    const step = Math.min(mist.pullSpeed, Math.sqrt(distance2(mist.field.position, mist.destination)));
    const center = toward(mist.field.position, mist.destination, step);
    mist.field.position = center;
    mist.field.geometry = { shape: 'circle', center, radius: mist.radius };
    if (distance2(center, mist.destination) <= 1) delete mist.destination;
  } else if (distance2(h.position, mist.field.position) > mist.radius ** 2) {
    if (mist.moved) closeMist(w, h);
    else moveMist(h, mist);
  }
}

export function gwenMistExcludes(w: RiftWorld, h: Hero, source: Unit): boolean {
  const mist = mists.get(h);
  if (!mist || w.tick >= mist.until || source.side === h.side || (source.type === 'structure' && source.kind === 'turret')) return false;
  const inside = distance2(h.position, mist.field.position) <= mist.radius ** 2;
  if (!inside && mist.moved && !mist.destination) return false;
  return distance2(source.position, mist.field.position) > mist.radius ** 2;
}

interface Needlework {
  hit: Set<number>;
  ready: number;
  until: number;
  cooldownAt: number;
}
const barrages = new WeakMap<Hero, Needlework>();

function castNeedles(w: RiftWorld, h: Hero, p: Part<'P02'>, aim: Vec2, rank: number, token: CastToken) {
  const stage = token.stage ?? 0;
  const sequence = barrages.get(h);
  if (!sequence) return;
  const first = frozenCalculation(h, 'R', 'TotalDamage', undefined, rank);
  const group = stage === 0 ? first : frozenCalculation(h, 'R', stage === 1 ? 'TotalDamage3' : 'TotalDamage5', undefined, rank);
  const count = Math.round(group / first);
  const origin = toward(h.position, aim, -100);
  for (let i = 0; i < count; i++) {
    const launch = () => {
      if (!h.hp) return;
      const needle = nextImpact(token);
      needle.onImpact = target => {
        if (!target.hp) return;
        const slowKey = sequence.hit.has(target.index) ? 'SubsequentSlow' : 'InitialSlow';
        sequence.hit.add(target.index);
        slow(w, target, Math.round(-10000 * frozenValue(h, 'R', slowKey, rank)), ticks(frozenValue(h, 'R', 'DebuffDuration', rank)), h);
        thousandCuts(w, h, target, needle);
      };
      const line = { ...p };
      const missile = w.skills.launch(h, line, aim, rank, needle, undefined, undefined, origin);
      // GwenRMis.WidthPerSecond = −150. The same narrowing line is used for collisions and replay geometry.
      missile.onTravel = () => {
        line.width = Math.max(1, Math.round(p.width - 150 * missile.distance / (TICK_RATE_HZ * missile.speed)));
        if (missile.geometry.shape === 'line') missile.geometry = { ...missile.geometry, width: line.width };
      };
    };
    // All needles share one line. On recasts the volley spans the second half of the cast.
    if (i === 0) launch();
    else w.later(Math.round(i * p.castDelayTicks / (count - 1)), launch);
  }
  if (stage < 2) {
    h.skills.R.stage = stage + 1;
    h.skills.R.recastUntil = sequence.until;
    h.skills.R.recastReadyAt = sequence.ready;
    const until = sequence.until;
    w.later(until - w.tick, () => {
      if (h.skills.R.recastUntil === until) {
        h.skills.R.stage = 0;
        delete h.skills.R.recastUntil;
        delete h.skills.R.recastReadyAt;
      }
    });
  } else {
    h.skills.R.stage = 0;
    delete h.skills.R.recastUntil;
    delete h.skills.R.recastReadyAt;
  }
}

export const gwen: ChampionHooks = {
  untargetableFrom: gwenMistExcludes,
  canCast(w, h, slot) {
    if (slot === 'R' && h.skills.R.stage) {
      const sequence = barrages.get(h);
      return !!sequence && w.tick >= sequence.ready && w.tick < sequence.until;
    }
    if (slot === 'W' && h.skills.W.stage) {
      const mist = mists.get(h);
      return !!mist && !mist.moved && w.tick >= mist.recenterAt;
    }
    return true;
  },
  cast(w, h, slot, _target, token, aim) {
    if (slot === 'Q') castSnips(w, h, aim, token);
    if (slot === 'E') h.stacks.skipRefundTicks = Math.round(h.skills.E.cooldownTicks * frozenValue(h, 'E', 'CDRefund', token.rank));
    if (slot === 'R') {
      let sequence = barrages.get(h);
      if (!token.stage || !sequence) {
        sequence = { hit: new Set(), ready: 0, until: 0, cooldownAt: w.tick + h.skills.R.cooldownTicks };
        barrages.set(h, sequence);
      } else h.skills.R.cooldownTicks = Math.max(0, sequence.cooldownAt - w.tick);
      sequence.ready = w.tick + ticks(frozenValue(h, 'R', 'LockoutTime', token.rank));
      sequence.until = w.tick + (h.spec.kit.R.recastWindowTicks ?? ticks(6));
    }
  },
  primitive({ w, h, p, aim, rank, token }) {
    if (token.slot === 'Q' && p.id === 'P06') return true;
    if (token.slot === 'R' && p.id === 'P02') {
      castNeedles(w, h, p, aim, rank, token);
      return true;
    }
    if (token.slot !== 'W' || p.id !== 'P09') return;
    const existing = mists.get(h);
    if (existing) {
      moveMist(h, existing);
      h.skills.W.cooldownTicks = Math.max(0, existing.cooldownAt - w.tick);
      return true;
    }
    const radius = frozenValue(h, 'W', 'ZoneRadius', rank), until = w.tick + ticks(frozenValue(h, 'W', 'ZoneDuration', rank));
    const center = { ...h.position };
    const field = w.skills.field(h, 'P09', center, { shape: 'circle', center, radius }, until);
    field.slot = 'W';
    w.skills.fields.push(field);
    const recenterAt = w.tick + ticks(frozenValue(h, 'W', 'RecastDelay', rank));
    mists.set(h, {
      field, radius, until, moved: false, cooldownAt: w.tick + h.skills.W.cooldownTicks,
      recenterAt,
      resists: Math.round(frozenCalculation(h, 'W', 'TotalResists', h, rank)),
      pullSpeed: frozenValue(h, 'W', 'ZonePullSpeed', rank) / TICK_RATE_HZ,
    });
    h.skills.W.stage = 1;
    h.skills.W.recastReadyAt = recenterAt;
    h.skills.W.activeUntil = h.skills.W.recastUntil = until;
    refresh(h, w.tick);
    return true;
  },
  stats(h, tick) {
    const mist = mists.get(h);
    if (mist && tick < mist.until) {
      h.stats.armor += mist.resists;
      h.stats.magicResist += mist.resists;
    }
    if (h.steroid?.token.slot === 'E' && tick < h.steroid.expires)
      h.stats.attackRange += frozenValue(h, 'E', 'BonusAttackRange', h.steroid.rank);
  },
  attackImpact(w, h, target) {
    if (h.skills.Q.rank > 0) {
      const stacks = Math.min(snipStacks, 1 + (h.marks.snippy?.stacks ?? 0));
      setMark(w, h, h, 'snippy', stacks, snipStacks, ticks(frozenValue(h, 'Q', 'BuffDuration')));
    }
    if (h.steroid?.token.slot === 'E' && h.steroid.expires > w.tick && h.stacks.skipRefundTicks) {
      h.skills.E.cooldownTicks = Math.max(0, h.skills.E.cooldownTicks - h.stacks.skipRefundTicks);
      delete h.stacks.skipRefundTicks;
    }
    thousandCuts(w, h, target);
  },
  tick(w, h) {
    const mist = mists.get(h);
    if (mist) advanceMist(w, h, mist);
  },
  death(w, h) {
    closeMist(w, h);
    barrages.delete(h);
    delete h.stacks.skipRefundTicks;
  },
};
