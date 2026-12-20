import { setMark } from '../advanced.js';
import { heal } from '../combat.js';
import { lolCritMultiplierBps, nextImpact, refresh, skillPower } from '../entities.js';
import type { CastToken, Hero, Unit } from '../entities.js';
import { frozenCalculation } from '../frozen-numbers.js';
import { distance2 } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import { numberAt, ticksAt } from './m4-b-roster-common.js';
import type { ChampionHooks, Part } from './types.js';

function fleet(w: RiftWorld, h: Hero) {
  if (!h.hp) return;
  setMark(w, h, h, 'fleet_of_foot', 1, 1, ticksAt(h, 'P', 'HasteDuration'), undefined, current => {
    if (current) refresh(h, w.tick);
  });
  refresh(h, w.tick);
}

function hunt(w: RiftWorld, h: Hero) {
  const range = numberAt(h, 'R', 'AuraRange'), haste = Math.round(numberAt(h, 'R', 'MaxMS') * 10000);
  for (const ally of w.teams[h.side]) {
    if (!ally.hp || distance2(h.position, ally.position) > range ** 2) continue;
    ally.fastBps = Math.max(ally.fast > w.tick ? ally.fastBps : 0, haste);
    ally.fast = Math.max(ally.fast, w.tick + 2);
  }
}

function blade(w: RiftWorld, h: Hero, p: Part<'P02'>, origin: Hero['position'], aim: Hero['position'], rank: number, token: CastToken, returning = false) {
  const m = w.skills.launch(h, p, aim, rank, token, returning ? Math.ceil(Math.sqrt(distance2(origin, aim))) : p.range, undefined, origin);
  const falloff = numberAt(h, 'Q', 'FallOffRatio'), min = numberAt(h, 'Q', 'FallOffMinimum');
  let scale = 1;
  m.impactPower = u => {
    const power = scale;
    if (u.type !== 'hero') scale = Math.max(min, scale - falloff);
    return power;
  };
  if (!returning) {
    m.onRangeEnd = pos => {
      if (h.hp && distance2(pos, h.position)) blade(w, h, p, pos, h.position, rank, nextImpact(token), true);
    };
  } else {
    m.onTravel = (_from, to) => {
      const dx = h.position.x - to.x, dy = h.position.y - to.y, dist = Math.hypot(dx, dy);
      if (!h.hp || dist <= 1) { m.range = m.distance; return; }
      m.dx = dx / dist; m.dy = dy / dist;
      m.range = m.distance + Math.ceil(dist);
      m.expires = w.tick + Math.ceil(dist / m.speed);
    };
  }
}

function ricochet(w: RiftWorld, h: Hero, first: Unit, token: CastToken, critical: boolean) {
  const p = h.spec.kit.W.primitives.find(p => p.id === 'P29');
  if (!p?.onHitDamage || first.type === 'ward') return;
  const damage = skillPower(h, p.onHitDamage, h.skills.W.rank) * (critical ? lolCritMultiplierBps(h) / 10000 : 1);
  const seen = new Map<number, number>();
  let last = first;
  for (let i = 0; i < numberAt(h, 'W', 'MaxBounces'); i++) {
    const u = w.enemiesIn(h, last.position, 500)
      .filter(v => v.hp && v !== first && v !== last && v.type !== 'ward' && v.type !== 'structure' && (seen.get(v.index) ?? 0) < 2)
      .sort((a, b) => (seen.get(a.index) ?? 0) - (seen.get(b.index) ?? 0) ||
        distance2(last.position, a.position) - distance2(last.position, b.position) || a.index - b.index)[0];
    if (!u) break;
    seen.set(u.index, (seen.get(u.index) ?? 0) + 1);
    const factor = u.type === 'minion' ? numberAt(h, 'W', 'MinionDamageMod') : critical && u.type === 'hero' && u.passives.has('crit_guard') ? 0.75 : 1;
    w.damage(h, u, damage * factor, 'physical', 'effect', false, token);
    if (u.type === 'hero') fleet(w, h);
    last = u;
  }
}

export const sivir: ChampionHooks = {
  primitive({ w, h, p, aim, rank, token, origin }) {
    if (p.id === 'P02') {
      blade(w, h, p, origin, aim, rank, token);
      return true;
    }
    if (p.id === 'P18' && token.slot === 'W') {
      const speed = Math.round(numberAt(h, 'W', 'RicochetAttackSpeed') * 10000);
      if (p.attackSpeedBps === speed) return;
      w.skills.apply(h, { ...p, attackSpeedBps: speed }, aim, null, rank, token);
      return true;
    }
    if (p.id === 'P29' && p.onHitDamage) {
      // The W coefficient belongs to the bounces, never the primary attack.
      w.skills.apply(h, { ...p, onHitDamage: undefined }, aim, null, rank, token);
      return true;
    }
    if (p.id === 'P09') {
      h.skills.E.activeUntil = w.tick + ticksAt(h, 'E', 'SpellShieldDuration');
      return true;
    }
    if (p.id === 'P18' && token.slot === 'R') {
      h.skills.R.activeUntil = w.tick + ticksAt(h, 'R', 'UltDuration');
      hunt(w, h);
      return true;
    }
  },
  stats(h, tick) {
    if ((h.marks.fleet_of_foot?.expiresTick ?? 0) > tick)
      h.stats.moveSpeed += Math.round(frozenCalculation(h, 'P', 'FlatMS') / 2);
  },
  spellBlock(w, h, observeOnly) {
    if ((h.skills.E.activeUntil ?? 0) <= w.tick) return false;
    if (!observeOnly) {
      delete h.skills.E.activeUntil;
      heal(w, h, h, frozenCalculation(h, 'E', 'TotalHeal'));
      fleet(w, h);
    }
    return true;
  },
  attackImpact(w, h, u, attack) {
    if (u.type === 'hero') {
      fleet(w, h);
      if ((h.skills.R.activeUntil ?? 0) > w.tick) for (const slot of ['Q', 'W', 'E'] as const) {
        const skill = h.skills[slot];
        skill.cooldownTicks = Math.max(0, skill.cooldownTicks - ticksAt(h, 'R', 'AttackCooldownRefund'));
      }
    }
    if (attack?.empower?.token.slot === 'W') ricochet(w, h, u, attack.empower.token, !!attack.critical);
  },
  hit(w, h, u) { if (u.type === 'hero') fleet(w, h); },
  outgoingDamage(w, h, u, amount) {
    if (amount > 0 && u.type === 'hero' && u.side !== h.side && h.skills.R.rank)
      h.stacks['hunt_' + u.index] = w.tick + ticksAt(h, 'R', 'DamagedMarkerDuration');
  },
  championDeath(w, h, victim, killer, assists) {
    if (h.hp && (h.skills.R.activeUntil ?? 0) > w.tick &&
      (killer === h || (assists.includes(h.seatId) && (h.stacks['hunt_' + victim.index] ?? 0) > w.tick)))
      h.skills.R.activeUntil = w.tick + ticksAt(h, 'R', 'BuffExtension');
  },
  tick(w, h) { if ((h.skills.R.activeUntil ?? 0) > w.tick) hunt(w, h); },
  death(_w, h) { delete h.skills.R.activeUntil; delete h.skills.E.activeUntil; },
};
