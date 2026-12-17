import { setMark } from '../advanced.js';
import { canReceiveOnHit, shield } from '../combat.js';
import { companions, returnOrb } from '../companions.js';
import { distance2, toward } from '../navigation.js';
import type { ChampionHooks } from './types.js';
export const orianna: ChampionHooks = {
  init(w, h) { const orb = w.deploy(h, 'orb', h.position, 1, Infinity); orb.attachedTo = h; },
  fountainArrival(w, h) { const orb = companions(w, h, 'orb')[0]; if (orb) returnOrb(w, orb); },
  canCast(_w, h, slot, u) { return slot !== 'E' || u?.type === 'hero' && u.side === h.side; },
  origins(w, h, slot) { if (slot === 'W') return [companions(w, h, 'orb')[0]?.position ?? h.position]; },
  primitive({ w, h, p, aim, target, rank, token, origin }) {
    const orb = companions(w, h, 'orb')[0];
    if (!orb) return;
    if (p.id === 'P02') {
      const end = orb.destination ?? aim, dist = Math.sqrt(distance2(orb.position, end));
      if (dist) w.skills.launch(h, p, end, rank, token, Math.ceil(dist), undefined, orb.position);
      return true;
    }
    if (p.id === 'P17' && target?.type === 'hero') {
      const grant = () => shield(w, h, target, p.base + p.perRank * (rank - 1) + h.stats.abilityPower * p.abilityPowerBps / 10000, p.durationTicks, 'E');
      if (distance2(orb.position, target.position)) {
        const d = { type: 'magic' as const, base: 60, perRank: 30, attackDamageBps: 0, abilityPowerBps: 3000 };
        w.skills.launch(h, {
          ...p, id: 'P02', kind: 'LINEAR_PIERCING_SHOT', range: 1095, width: 110, projectileSpeed: 90,
          heroesOnly: false, damageFalloffBps: 0, blockedByMinions: false, damage: d
        }, target.position, rank, token,
          Math.ceil(Math.sqrt(distance2(orb.position, target.position))), undefined, orb.position);
        orb.arrival = grant;
      } else grant();
      return true;
    }
    if (p.id === 'P27') orb.arrival = undefined;
    if (p.id === 'P06') {
      for (const ally of w.teams[h.side]) if (ally.hp && distance2(ally.position, origin) <= p.range ** 2) {
        ally.fast = w.tick + 40; ally.fastBps = 1500 + 500 * rank;
      }
    }
  },
  companion(w, d) {
    if (!w.lolRules && d.kind === 'orb' && distance2(d.position, d.owner.position) > 1350 ** 2) {
      d.attachedTo = d.owner; d.destination = undefined; d.arrival = undefined;
      w.place(d, toward(d.position, d.owner.position, Math.min(90, Math.sqrt(distance2(d.position, d.owner.position)))));
    }
  },
  attackImpact(w, h, u) {
    if (!canReceiveOnHit(u, w.tick)) { h.lastMarked = null; return; }
    if (h.lolRules && u.type === 'structure') return;
    const old = h.lastMarked === u ? u.marks.clockwork?.stacks ?? 0 : 0;
    setMark(w, h, u, 'clockwork', Math.min(2, old + 1), 2, 80); h.lastMarked = u;
    w.damage(h, u, (8 + 2 * h.level + 0.15 * h.stats.abilityPower) * (1 + 0.15 * old), 'magic', 'effect');
  },
};
