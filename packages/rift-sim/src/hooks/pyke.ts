import { hardControl } from '../s16-mechanics.js';
import { heal } from '../combat.js';
import { commandCompanion } from '../companions.js';
import { skillPower } from '../entities.js';
import { frozenDamage } from '../frozen-numbers.js';
import { distance2, point, segmentDistance2, toward } from '../navigation.js';
import type { ChampionHooks } from './types.js';
export const pyke: ChampionHooks = {
  stats(h) {
    const bonus = h.items.health ?? 0;
    h.stats.health -= bonus; h.stats.attackDamage += Math.floor(bonus / 14);
  },
  takeDamage(_w, h, amount) { h.counter = Math.min(Math.round(h.maxHp * 0.55), h.counter + Math.round(amount * 0.4)); },
  tick(w, h) {
    if (h.counter && w.tick % 10 === 0 && w.tick - h.lastDamage > 60 && !w.fog.seesHero(h.side === 'red' ? 'blue' : 'red', h)) {
      const amount = Math.min(h.counter, Math.ceil(h.maxHp / 20)); heal(w, h, h, amount); h.counter -= amount;
    }
  },
  executesThroughShield: true,
  executePower(h, u, d, rank) {
    // Older embedded kits contain only the three learned-rank anchors.
    const damage = d.baseByLevelByRank ? d : { ...d, baseByLevelByRank: frozenDamage(h, 'R', 'RDamage', 1, d.type).baseByLevelByRank };
    return skillPower(h, damage, rank, u);
  },
  primitive(c) {
    const { w, h, p, aim, origin, token, rank } = c;
    if (p.id === 'P03') return true; // P11 releases this hook with the earned range.
    if (p.id === 'P27') {
      const start = token.origin ?? origin;
      commandCompanion(c, p, start);
      const ghost = token.anchor!;
      w.later(20, () => {
        if (!ghost.hp || !h.hp) return;
        const end = { ...h.position }, dir = toward(start, end, Math.sqrt(distance2(start, end)) / 3);
        const sweep = (i: number) => {
          const a = { ...ghost.position }, b = i === 3 ? end : point(start.x + (dir.x - start.x) * i, start.y + (dir.y - start.y) * i);
          w.place(ghost, b);
          for (const u of w.enemiesIn(h, a, Math.sqrt(distance2(a, b)) + 110)) {
            if (u.type !== 'hero' || (ghost.seen ??= new Set()).has(u.index) || segmentDistance2(u.position, a, b) > (80 + u.radius) ** 2) continue;
            ghost.seen.add(u.index);
            if (w.skills.hit(h, u, { type: 'physical', base: 100, perRank: 50, attackDamageBps: 0, abilityPowerBps: 0, bonusAttackDamageBps: 10000 }, rank, token))
              if (h.lolRules) hardControl(w, h, u, 'stun', 25); else u.stunned = w.tick + 25;
          }
          if (i < 3) w.later(1, () => sweep(i + 1)); else ghost.hp = 0;
        };
        ghost.expires = w.tick + 4; sweep(1);
      });
      return true;
    }
    if (p.id === 'P15') {
      const center = distance2(origin, aim) <= p.range ** 2 ? aim : toward(origin, aim, p.range);
      const extent = Math.round(p.radius / Math.SQRT2), edges = [-1, 1].map(sign =>
        [point(center.x - extent, center.y - sign * extent), point(center.x + extent, center.y + sign * extent)] as const);
      for (const u of w.enemiesIn(h, center, p.radius)) {
        if (!edges.some(([a, b]) => segmentDistance2(u.position, a, b) <= (p.width / 2 + u.radius) ** 2) || w.skills.resisted(u, token)) continue;
        const threshold = w.skills.executePower(h, u, p, rank);
        if (u.type === 'hero' && u.hp <= threshold) {
          u.executeMarks.set(h.seatId, { until: w.tick + 1, slot: 'R' }); w.place(h, w.nav.landing(h.position, center, true));
          w.damage(h, u, u.hp, 'true', 'execute');
        } else w.damage(h, u, threshold / 2, 'physical', 'spell');
        w.skills.landed(h, u, token);
      }
      return true;
    }
  },
};
