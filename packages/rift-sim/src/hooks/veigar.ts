import { numberAt, ticksAt } from './m4-b-roster-common.js';
import { hardControl } from '../s16-mechanics.js';
import { refresh } from '../entities.js';
import { distance2, toward } from '../navigation.js';
import type { ChampionHooks } from './types.js';

export const veigar: ChampionHooks = {
  homingP01: true,
  canCast(_w,h,slot,target) {
    return slot !== 'R' || (target?.type === 'hero' && target.side !== h.side);
  },
  cast(_w, h, slot, _u, token) {
    if (slot === 'Q') token.maxHits = 2;
    if (slot === 'W') {
      const steps = Math.floor((h.stacks.phenomenal_evil ?? 0) / numberAt(h,'P','PStacksPerDarkMatterCDR'));
      h.skills.W.cooldownTicks = Math.max(1, Math.round(h.skills.W.cooldownTicks * (1 - numberAt(h,'P','DarkMatterCDRIncrement')) ** steps));
    }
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
      gain += u.type === 'monster' || (u.type === 'minion' && (u.kind === 'siege' || u.kind === 'super')) ? 3 : 1;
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
      const missile = w.skills.launch(h, { ...p, damage: { ...p.damage, abilityPowerBps: 6500 + 500 * (rank - 1) } }, aim, rank, token, undefined, undefined, origin, target);
      missile.impactPower = u => 1 + Math.min(1, (1.5 * (u.maxHp - u.hp)) / u.maxHp);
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
        hardControl(w, h, u, 'stun', ticksAt(h,'E','StunDuration'));
        if (u.type === 'hero' && u.stunned > w.tick) {
          w.skills.landed(h,u,token);
          h.hooks?.hit?.(w,h,u,token);
        }
      }
      if (w.tick + 1 < end) w.later(1, cage);
    };
    w.later(10, cage);
    return true;
  },
};
