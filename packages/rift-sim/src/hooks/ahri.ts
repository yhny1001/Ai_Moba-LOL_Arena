import { hardControl } from '../s16-mechanics.js';
import { setMark } from '../advanced.js';
import { heal } from '../combat.js';
import type { Hero } from '../entities.js';
import { nextImpact } from '../entities.js';
import { distance2, point } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

function rush(w: RiftWorld, h: Hero, casts: number, until: number, cooldownEnd: number) {
  const r = h.skills.R;
  setMark(w, h, h, 'spirit_rush', casts, 3, until - w.tick, cooldownEnd, (current) => {
    if (current) {
      r.stage = 0;
      delete r.recastUntil;
      delete r.recastReadyAt;
      delete r.activeUntil;
    }
  });
  r.activeUntil = until;
  r.stage = 3 - casts;
  if (casts) {
    r.recastUntil = until;
    r.recastReadyAt = h.hookReady;
    r.stage = Math.max(1, r.stage);
  } else {
    delete r.recastUntil;
    delete r.recastReadyAt;
  }
}
function takedowns(w: RiftWorld, h: Hero) {
  const gained = h.kills + h.assists - h.counter;
  if (!gained) return;
  h.counter += gained;
  heal(w, h, h, gained * (75 + (90 * (h.level - 1)) / 17 + h.stats.abilityPower * 0.3));
  const m = h.marks.spirit_rush;
  if (m && m.expiresTick > w.tick) rush(w, h, Math.min(3, m.stacks + gained), m.expiresTick + 200 * gained, m.payload!);
}
export const ahri: ChampionHooks = {
  canCast(w, h, slot) {
    const mark = h.marks.spirit_rush;
    return slot !== 'R' || !mark || mark.expiresTick <= w.tick || (mark.stacks > 0 && w.tick >= h.hookReady);
  },
  cast(w, h, slot) {
    if (slot !== 'R') return;
    const m = h.marks.spirit_rush,
      cd = m?.payload ?? w.tick + h.skills.R.cooldownTicks;
    h.skills.R.cooldownTicks = Math.max(0, cd - w.tick);
    h.hookReady = w.tick + 20;
    rush(w, h, (m?.stacks ?? 3) - 1, m?.expiresTick ?? w.tick + 300, cd);
  },
  tick: takedowns,
  hit(w, h, u, token) {
    if (token.slot === 'E') {
      const dur = h.lolRules ? 24 + 4 * (h.skills.E.rank - 1) : 24 + 3 * (h.skills.E.rank - 1);
      hardControl(w, h, u, h.lolRules && u.type === 'hero' ? 'charm' : 'stun', dur);
    }
  },
  primitive({ w, h, p, rank, token, aim, origin }) {
    if (token.slot === null) {
      takedowns(w, h);
      return true;
    }
    if (p.id === 'P02' && token.slot === 'Q') {
      const outgoing = w.skills.launch(h, p, aim, rank, token);
      const ticks = Math.ceil(p.range / p.projectileSpeed);
      const end = point(origin.x + outgoing.dx * p.range, origin.y + outgoing.dy * p.range);
      w.later(ticks, () => {
        if (h.hp) w.skills.launch(h, { ...p, damage: { ...p.damage, type: 'true' } }, h.position, rank,
          h.lolRules ? nextImpact(token) : token, undefined, undefined, end);
      });
      return true;
    }
    if (p.id === 'P04' && token.slot === 'R' && h.dash) {
      h.dash.landing = () => {
        const targets = w
          .enemiesIn(h, h.position, p.radius)
          .sort(
            (a, b) =>
              Number(b.type === 'hero') - Number(a.type === 'hero') ||
              distance2(a.position, h.position) - distance2(b.position, h.position) ||
              a.index - b.index
          );
        for (const u of targets.slice(0, 3)) w.skills.hit(h, u, p.damage, rank, token);
      };
      return true;
    }
  },
};
