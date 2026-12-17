import { hardControl } from '../s16-mechanics.js';
import { refresh } from '../entities.js';
import { distance2, toward } from '../navigation.js';
import type { ChampionHooks } from './types.js';

export const veigar: ChampionHooks = {
  homingP01: true,
  cast(_w, _h, slot, _u, token) {
    if (slot === 'Q') token.maxHits = 2;
  },
  stats(h) {
    const total = h.kills + h.assists;
    const gained = (total - h.counter) * 5;
    h.counter = total;
    h.stacks.phenomenal_evil = (h.stacks.phenomenal_evil ?? 0) + gained;
    h.stats.abilityPower += h.stacks.phenomenal_evil;
  },
  hit(w, h, u, token) {
    let gain = Number(u.type === 'hero');
    if (token.slot === 'Q' && !u.hp && (u.type === 'monster' || u.type === 'minion' || u.type === 'hero'))
      gain += u.type !== 'minion' || u.kind === 'siege' || u.kind === 'super' ? 3 : 1;
    if (gain) {
      h.stacks.phenomenal_evil = (h.stacks.phenomenal_evil ?? 0) + gain;
      refresh(h, w.tick);
    }
  },
  primitive({ w, h, p, target, token, rank, aim, origin }) {
    if (p.id === 'P02') {
      w.skills.launch(h, { ...p, damage: { ...p.damage, abilityPowerBps: 5000 + 500 * (rank - 1) } }, aim, rank, token);
      return true;
    }
    if (p.id === 'P01' && target) {
      const factor = 1 + Math.min(1, (1.5 * (target.maxHp - target.hp)) / target.maxHp);
      const missile = w.skills.launch(h, { ...p, damage: { ...p.damage, abilityPowerBps: 6500 + 500 * (rank - 1) } }, aim, rank, token, undefined, undefined, origin, target);
      missile.power = factor;
      return true;
    }
    if (p.id !== 'P19') return;
    const center = distance2(aim, origin) > p.range ** 2 ? toward(origin, aim, p.range) : aim;
    const end = w.tick + 10 + p.durationTicks,
      seen = new Set<number>();
    w.skills.fields.push(w.skills.field(h, p.id, center, { shape: 'circle', center, radius: p.radius }, end));
    const cage = () => {
      for (const u of w.enemiesIn(h, center, p.radius + 80)) {
        const d = distance2(u.position, center),
          width = 35 + u.radius;
        if (seen.has(u.index) || d < (p.radius - width) ** 2 || d > (p.radius + width) ** 2 || w.skills.resisted(u, token)) continue;
        seen.add(u.index);
        hardControl(w, h, u, 'stun', 30 + 5 * (rank - 1));
      }
      if (w.tick + 1 < end) w.later(1, cage);
    };
    w.later(10, cage);
    return true;
  },
};
