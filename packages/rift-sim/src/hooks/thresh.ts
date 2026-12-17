import { hardControl } from '../s16-mechanics.js';
import { slow } from '../combat.js';
import { cageCorners } from '../companions.js';
import { forceMove } from '../displacement.js';
import { refresh } from '../entities.js';
import type { Hero } from '../entities.js';
import { point, segmentDistance2 } from '../navigation.js';
import type { ChampionHooks } from './types.js';
function collectSoul(h: Hero, tick: number) {
  h.stacks.souls = (h.stacks.souls ?? 0) + 1;
  refresh(h, tick);
}
export const thresh: ChampionHooks = {
  kill(w, h, u) {
    if (!h.lolRules && (u.type === 'minion' || u.type === 'monster' || u.type === 'hero')) collectSoul(h, w.tick);
  },
  nearbyDeath(w, h, u) {
    if (u.type === 'minion' && (u.kind === 'melee' || u.kind === 'ranged')) {
      h.counter = (h.counter + 1) % 3;
      if (h.counter) return;
    }
    collectSoul(h, w.tick);
  },
  stats(h) { const souls = h.stacks.souls ?? 0; h.stats.armor += souls; h.stats.abilityPower += souls; },
  lanternBonus(h) { return 2 * (h.stacks.souls ?? 0); },
  primitive({ w, h, p, rank, token, origin, aim }) {
    if (p.id === 'P17' || p.id === 'P13') return true;
    if (p.id === 'P06' && p.control.kind === 'knockback') {
      const dx = aim.x - origin.x, dy = aim.y - origin.y, len = Math.hypot(dx, dy) || 1;
      const a = point(origin.x - dx / len * p.range, origin.y - dy / len * p.range), b = point(origin.x + dx / len * p.range, origin.y + dy / len * p.range);
      for (const u of w.enemiesIn(h, origin, p.range)) {
        if (segmentDistance2(u.position, a, b) > (100 + u.radius) ** 2 || !w.skills.hit(h, u, p.damage, rank, token)) continue;
        forceMove(w, h, u, point(u.position.x + dx / len * p.control.distance, u.position.y + dy / len * p.control.distance), p.control.durationTicks);
        slow(w, u, 1500 + 500 * rank, 20);
      }
      return true;
    }
    if (p.id === 'P19') {
      const vertices = cageCorners(origin, p.radius), expiry = w.tick + p.durationTicks;
      const edges = vertices.map((a, i) => {
        const b = vertices[(i + 1) % 5]!, f = w.skills.field(h, 'P13', a, { shape: 'wall', from: a, to: b, width: 30 }, expiry);
        w.skills.fields.push(f); return { a, b, f, broken: false };
      });
      const seen = new Set<number>();
      const touch = () => {
        if (w.tick >= expiry) return;
        for (const edge of edges) {
          if (edge.broken) continue;
          for (const u of w.teams[h.side === 'blue' ? 'red' : 'blue']) {
            if (!u.hp || segmentDistance2(u.position, edge.a, edge.b) > (15 + u.radius) ** 2 || w.skills.resisted(u, token)) continue;
            if (!seen.has(u.index)) w.skills.hit(h, u, p.damage, rank, token);
            slow(w, u, 9900, seen.has(u.index) ? 20 : 40); seen.add(u.index);
            edge.broken = true; edge.f.expires = w.tick; break;
          }
        }
        if (edges.some(e => !e.broken)) w.later(1, touch);
      };
      touch(); return true;
    }
  },
  hit(w, h, u, token) {
    if (token.slot === 'Q' && u.type === 'hero') {
      h.skills.Q.cooldownTicks = Math.max(0, h.skills.Q.cooldownTicks - 40);
      hardControl(w, h, u, 'stun', 30);
    }
  },
};
