import { watchChannel } from './channel.js';
import type { ChampionHooks } from './types.js';
import { frozenValue } from '../frozen-numbers.js';
import { applySpellOnHit } from '../combat.js';
import { distance2 } from '../navigation.js';
import { nextImpact } from '../entities.js';

export const katarina: ChampionHooks = {
  homingP01: true,
  death(_w, h) { h.counter = h.kills + h.assists; },
  stats(h) {
    const total = h.kills + h.assists,
      delta = total - h.counter;
    h.counter = total;
    if (!delta || (h.lolRules && !h.hp)) return;
    for (const slot of ['Q', 'W', 'E'] as const) h.skills[slot].cooldownTicks = 0;
    h.skills.R.cooldownTicks = Math.max(0, h.skills.R.cooldownTicks - 300 * delta);
  },
  cast(_w, h, slot) {
    if (slot !== 'R') delete h.skills.R.activeUntil;
  },
  primitive({ w, h, p, token, rank }) {
    if (p.id !== 'P19') return;
    const start = w.tick,
      until = start + p.durationTicks,
      position = { ...h.position };
    h.skills.R.activeUntil = until;
    watchChannel(w, h, token, until, true);
    const rate = frozenValue(h,'R','TicksPerSecond',rank);
    const count = Math.round(rate * frozenValue(h,'R','Duration',rank));
    const grievousTicks = Math.round(20*frozenValue(h,'R','GrievousDuration',rank));
    const onHit = Math.round(10000*frozenValue(h,'R','OnHitRatio',rank));
    const pulse = (n: number) => {
      token.checkChannel?.();
      if (
        !h.hp ||
        h.skills.R.activeUntil !== until ||
        h.stunned > w.tick ||
        h.silenced > w.tick ||
        h.airborneUntil > w.tick ||
        (h.lolRules && (h.stasis > w.tick || h.forcedMove)) ||
        (!h.lolRules && (h.position.x !== position.x || h.position.y !== position.y))
      ) {
        delete h.skills.R.activeUntil;
        return;
      }
      const targets = w
        .enemiesIn(h, h.position, p.radius)
        .filter((u) => u.type === 'hero')
        .sort((a,b)=>distance2(a.position,h.position)-distance2(b.position,h.position) || a.index-b.index)
        .slice(0, 3);
      const impact = h.lolRules && n > 0 ? nextImpact(token) : token;
      for (const u of targets) {
        const before = u.hp;
        if (w.skills.hit(h,u,p.damage,rank,impact,1,p.secondaryDamage)) {
          u.grievous=w.tick+grievousTicks;
          applySpellOnHit(w,h,u,before-u.hp,onHit);
        }
      }
      if (n+1<count) w.later(start + Math.round(((n + 1) * 20) / rate) - w.tick, () => pulse(n + 1));
      else delete h.skills.R.activeUntil;
    };
    pulse(0);
    return true;
  },
};
