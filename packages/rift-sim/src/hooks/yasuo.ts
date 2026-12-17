import { nextStage, setMark, stagedStrike } from '../advanced.js';
import { shield } from '../combat.js';
import { point } from '../navigation.js';
import { airborne } from '../displacement.js';
import type { ChampionHooks } from './types.js';
export const yasuo: ChampionHooks = {
  canCast(w, h, slot, u) { return slot !== 'E' || !!u && u.side !== h.side && (u.marks.sweeping_blade?.expiresTick ?? 0) <= w.tick; },
  cast(w, h, slot, u) {
    if (slot === 'E' && u) setMark(w, h, u, 'sweeping_blade', 1, 1, 220 - 20 * h.skills.E.rank);
    if (slot === 'Q') h.skills.Q.cooldownTicks = Math.max(27, Math.round(h.skills.Q.cooldownTicks * h.spec.baseStats.attacksPerThousandTicks / h.stats.attacksPerThousandTicks));
  },
  moved(h, distance) { h.counter = Math.min(4600, h.counter + distance); },
  beforeDamage(w, h, source) {
    if (h.counter === 4600 && (source?.type === 'hero' || source?.type === 'monster')) {
      h.counter = 0; shield(w, h, h, 90 + 12 * h.level, 20);
    }
  },
  primitive(c) {
    const { w, h, p, rank, token, aim } = c;
    if (p.id === 'P09') {
      const width = p.width + 70 * (rank - 1), center = { ...h.position };
      const dx = aim.x - center.x, dy = aim.y - center.y, length = Math.hypot(dx, dy) || 1;
      const x = center.x + dx / length * 100, y = center.y + dy / length * 100;
      const a = point(x - dy / length * width / 2, y + dx / length * width / 2), b = point(x + dy / length * width / 2, y - dx / length * width / 2);
      const f = w.skills.field(h, p.id, point(x, y), { shape: 'wall', from: a, to: b, width: 35 }, w.tick + p.durationTicks);
      w.skills.barriers.push({ ...f, a, b, width: 35 }); return true;
    }
    if (p.id !== 'P24') return;
    const index = token.stage ?? 0, stage = p.stages[index]!;
    if (h.dash) {
      const spin = () => {
        for (const u of w.enemiesIn(h, h.position, 260)) if (w.skills.hit(h, u, stage.damage, rank, token) && index === 2) airborne(w, u, 20, h);
        if (token.firstTarget || index === 2) nextStage(w, h, 'Q', p, index, false);
      };
      h.dash.landing = spin;
    } else if (index === 2) {
      token.onImpact = u => airborne(w, u, 20, h);
      w.skills.launch(h, {
        ...p, id: 'P02', kind: 'LINEAR_PIERCING_SHOT', range: 1100, width: 180, projectileSpeed: 60,
        damage: stage.damage, blockedByMinions: false, damageFalloffBps: 0, heroesOnly: false
      }, aim, rank, token);
      nextStage(w, h, 'Q', p, index, false);
    } else {
      stagedStrike(c, p);
      if (token.firstTarget) nextStage(w, h, 'Q', p, index, false);
    }
    return true;
  },
  hit(_w, _h, u, token) { if (token.slot === 'Q') token.firstTarget ??= u; },
};
