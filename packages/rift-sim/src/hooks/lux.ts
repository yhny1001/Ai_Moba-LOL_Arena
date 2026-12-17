import { hardControl } from '../s16-mechanics.js';
import { activeKit } from '../entities.js';
import { followup, procMark, setMark } from '../advanced.js';
import { shield } from '../combat.js';
import { distance2, segmentDistance2, toward } from '../navigation.js';
import type { Hero, Unit } from '../entities.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

function illuminate(w: RiftWorld, h: Hero, u: Unit) {
  if (!u.hp || u.marks.illumination?.sourceSeat !== h.seatId) return;
  delete u.marks.illumination; procMark(w, h, u, 'illumination', 1);
  w.damage(h, u, 20 + 10 * h.level + 0.35 * h.stats.abilityPower, 'magic', 'effect');
}
const luxSingularities = new WeakMap<Hero, { token: import('../entities.js').CastToken; landed: boolean; queuedDetonate: boolean }>();

export const lux: ChampionHooks = {
  attack: illuminate,
  canCast(_w, h, slot) {
    if (h.lolRules && slot === 'E' && h.recasts.E) {
      const s = luxSingularities.get(h);
      if (s && !s.landed) {
        s.queuedDetonate = true;
        return false;
      }
    }
    return true;
  },
  cast(w, h, slot, _u, token, aim) {
    if (slot === 'Q') token.maxHits = 2;
    if (slot === 'R') {
      const beam = activeKit(h).R.primitives.find(p => p.id === 'P16')!;
      const origin = { ...h.position }, direction = { x: aim.x - origin.x, y: aim.y - origin.y };
      const warning = w.skills.field(h, beam.id, origin, { shape: 'line', origin, direction, width: beam.width, range: beam.range }, w.tick + beam.castDelayTicks);
      w.skills.fields.push(warning); h.castLockUntil = warning.expires;
    }
  },
  hit(w, h, u, token) {
    if (!u.hp || u.type === 'structure') return;
    if (token.slot === 'R') illuminate(w, h, u);
    if (token.slot === 'Q' && u.type === 'hero') hardControl(w, h, u, 'root', 40);
    if (token.slot === 'Q' && u.type === 'minion') u.stunned = Math.max(u.stunned, w.tick + 40);
    setMark(w, h, u, 'illumination', 1, 1, 120);
  },
  primitive({ w, h, p, aim, origin, rank, token }) {
    if (p.id === 'P16' && p.effect.kind === 'beam') {
      const end = toward(origin, aim, p.range);
      for (const u of w.enemiesIn(h, origin, p.range)) {
        if (segmentDistance2(u.position, origin, end) <= (u.radius + p.width / 2) ** 2)
          w.skills.hit(h, u, p.effect.damage, rank, token);
      }
      return true;
    }
    if (p.id === 'P04') return true; // The field detonates on recast or expiry, never twice.
    if (p.id === 'P19') {
      const pos = distance2(origin, aim) <= p.range ** 2 ? aim : toward(origin, aim, p.range);
      const flightTicks = h.lolRules ? Math.max(0, Math.ceil(Math.sqrt(distance2(origin, pos)) / 60)) : 0;
      const state = { token, landed: flightTicks === 0, queuedDetonate: false };
      luxSingularities.set(h, state);
      const deployZone = () => {
        if (!h.hp || token.cancelled) return;
        state.landed = true;
        if (h.recasts.E?.token === token) {
          h.recasts.E.point = { ...pos };
          h.skills.E.recastUntil = w.tick + p.durationTicks;
        }
        const f = w.skills.field(h, p.id, pos, { shape: 'circle', center: pos, radius: p.radius }, w.tick + p.durationTicks);
        f.slot = 'E'; f.zone = { spec: { ...p, slowBps: 2000 + 500 * rank }, rank, token }; w.skills.addZone(f);
        if (state.queuedDetonate && h.recasts.E?.token === token) {
          followup(w, h, 'E', h.recasts.E, undefined, true);
          return;
        }
        // Queue before the generic recast expiry at this same tick.
        w.later(p.durationTicks, () => { const e = h.recasts.E; if (e?.token === token) followup(w, h, 'E', e, undefined, true); });
      };
      if (flightTicks > 0) {
        const bolt = w.skills.field(h, 'P02', origin, { shape: 'line', origin: { ...origin }, direction: { x: pos.x - origin.x, y: pos.y - origin.y }, width: 90, range: Math.max(1, Math.round(Math.sqrt(distance2(origin, pos)))) }, w.tick + flightTicks);
        w.skills.fields.push(bolt);
        w.later(flightTicks, deployZone);
      } else {
        deployZone();
      }
      return true;
    }
    if (p.id === 'P17') {
      const end = toward(origin, aim, p.range), speed = 80, amount = p.base + p.perRank * (rank - 1) + h.stats.abilityPower * p.abilityPowerBps / 10000;
      const field = w.skills.field(h, p.id, origin, { shape: 'line', origin: { ...origin }, direction: { x: aim.x - origin.x, y: aim.y - origin.y }, width: p.radius, range: p.range }, w.tick + 100);
      w.skills.fields.push(field);
      let returning = false;
      const seen = new Set<number>();
      const flight = () => {
        const start = field.position, target = returning ? h.position : end, dist = Math.sqrt(distance2(start, target)), next = toward(start, target, Math.min(speed, dist));
        for (const ally of w.teams[h.side]) if (ally.hp && !seen.has(ally.index) && segmentDistance2(ally.position, start, next) <= (p.radius / 2 + ally.radius) ** 2) {
          const shieldValue = returning && !h.lolRules ? Math.min(amount * 2, ally.shield + amount) : amount;
          shield(w, h, ally, shieldValue, p.durationTicks, 'W', returning); seen.add(ally.index);
        }
        field.position = next; field.velocity = { x: next.x - start.x, y: next.y - start.y };
        if (dist <= speed) {
          if (returning) { field.expires = w.tick; return; }
          returning = true; seen.clear();
        }
        w.later(1, flight);
      };
      flight(); return true;
    }
  },
};
