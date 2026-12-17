import { frozenValue } from '../frozen-numbers.js';
import type { CastToken, Hero } from '../entities.js';
import type { RiftWorld } from '../world.js';
import { opposite } from '../entities.js';
import { first, hit, placement } from './m4-a-effects.js';
import type { ChampionHooks } from './types.js';

const auras = new WeakMap<Hero, object>();
function endAura(h: Hero) {
  auras.delete(h);
  h.skills.E.stage = 0;
  delete h.skills.E.recastUntil;
  delete h.skills.E.activeUntil;
}
function beginAura(w: RiftWorld, h: Hero, token: CastToken) {
  const zone = h.spec.kit.E.primitives.find((p) => p.id === 'P19');
  if (!zone || !h.skills.E.rank) return;
  const active = {};
  auras.set(h, active);
  const end = h.hp ? Number.MAX_SAFE_INTEGER : h.deathCastUntil!;
  h.skills.E.stage = 1;
  h.skills.E.activeUntil = h.skills.E.recastUntil = end;
  const start = w.tick;
  const pulse = () => {
    if (auras.get(h) !== active) return;
    if (!h.hp && (h.deathCastUntil ?? 0) <= w.tick) {
      endAura(h);
      return;
    }
    if (h.hp && (w.tick - start) % 20 === 0) {
      const cost = h.spec.kit.E.manaCostByRank[h.skills.E.rank - 1]!;
      if (h.mana < cost) {
        endAura(h);
        return;
      }
      h.mana -= cost;
    }
    for (const target of w.enemiesIn(h, h.position, zone.radius)) {
      w.skills.hit(h, target, zone.damage, h.skills.E.rank, token);
    }
    w.later(zone.pulseIntervalTicks, pulse);
  };
  w.later(zone.pulseIntervalTicks, pulse);
}
export const karthus: ChampionHooks = {
  fountainArrival(_w, h) {
    endAura(h);
  },
  canCast(w, h, slot) {
    if (!h.hp && slot === 'R' && (h.deathCastUntil ?? 0) - w.tick <= 60) return false;
    if ((h.skills.R.activeUntil ?? 0) > w.tick) return false;
    return !(slot === 'E' && !h.hp) && !(slot === 'E' && auras.has(h) && w.tick < (h.stacks.defileLockUntil ?? 0));
  },
  kill(_w, h) {
    if (h.skills.E.rank) h.mana = Math.min(h.maxMana, h.mana + frozenValue(h, 'E', 'ManaRestoreOnKill'));
  },
  death(w, h) {
    h.deathCastUntil = w.tick + Math.round(20 * frozenValue(h, 'P', 'PassiveDuration'));
    h.skills.Q.cooldownTicks = 0;
    // Death Defied activates Defile without a manual E cast.
    beginAura(w, h, { slot: null, hit: false, opening: null });
    w.emit({ kind: 'transform', tick: w.tick, position: h.position, seatId: h.seatId, formId: 'death_defied', active: true });
    const until = h.deathCastUntil;
    w.later(until - w.tick, () => {
      if (h.deathCastUntil === until) {
        w.emit({ kind: 'transform', tick: w.tick, position: h.position, seatId: h.seatId, formId: 'death_defied', active: false });
        h.deathCastUntil = undefined;
      }
    });
  },
  primitive(c) {
    const { w, h, token, aim } = c;
    if (token.slot === 'E') {
      if (first(c)) {
        if (auras.has(h)) endAura(h);
        else beginAura(w, h, token);
        h.stacks.defileLockUntil = w.tick + 10;
      }
      return true;
    }
    if (token.slot !== 'Q' && token.slot !== 'R') return;
    if (!first(c)) return true;
    if (token.slot === 'Q') {
      if (c.p.id !== 'P04') return true;
      const p = c.p,
        pos = placement(h.position, aim, p.range);
      w.later(p.detonationTicks, () => {
        const victims = w.enemiesIn(h, pos, p.radius);
        for (const u of victims) hit(w, h, u, token, victims.length === 1 ? 'QSingleTargetDamage' : 'QDamage');
      });
    } else {
      const end = w.tick + 60;
      h.castLockUntil = end;
      h.skills.R.activeUntil = end;
      const channel = () => {
        if (
          (!h.hp && (h.deathCastUntil ?? 0) <= w.tick) ||
          Math.max(h.stunned, h.silenced, h.airborneUntil, h.suppressed, h.taunted, h.polymorphed, h.stasis) > w.tick ||
          Boolean(h.forcedMove?.hostile) ||
          h.castLockUntil < end
        ) {
          if (h.castLockUntil === end) h.castLockUntil = w.tick;
          delete h.skills.R.activeUntil;
          return;
        }
        if (w.tick < end) w.later(1, channel);
        else for (const u of w.teams[opposite(h.side)]) if (u.hp) hit(w, h, u, token, 'TotalDamage');
      };
      w.later(1, channel);
    }
    return true;
  },
};
