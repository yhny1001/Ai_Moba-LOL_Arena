import { shield, slow } from '../combat.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { distance2 } from '../navigation.js';
import { hardControl } from '../s16-mechanics.js';
import type { ChampionHooks } from './types.js';

export const ekko: ChampionHooks = {
  attackImpact(w,h,target) {
    if (!h.skills.W.rank || !target.hp || target.type === 'structure' || target.type === 'ward' ||
        target.hp >= target.maxHp * frozenValue(h,'W','BelowHealthThreshold')) return;
    let raw=(target.maxHp-target.hp)*frozenCalculation(h,'W','MissingHealthPercent',target);
    if (target.type!=='hero') raw=Math.max(frozenValue(h,'W','OnHitMinMinionDamage'),Math.min(frozenValue(h,'W','OnHitMaxMinionDamage'),raw));
    w.damage(h,target,raw,'magic','effect');
  },
  primitive({w,h,p,aim,token,rank}) {
    if (token.slot!=='W') return;
    if (p.id==='P19') {
      const center={...aim};
      const delay=Math.round(20*frozenValue(h,'W','DelayBeforeDetonation',rank));
      const end=w.tick+delay+p.durationTicks;
      const shieldTicks=h.spec.kit.W.primitives.find(v=>v.id==='P17')!.durationTicks;
      const activate=() => {
        if (!h.hp || w.tick>=end) return;
        const foes=w.enemiesIn(h,center,p.radius);
        if (distance2(h.position,center)<=p.radius**2) {
          shield(w,h,h,frozenCalculation(h,'W','TotalShield',h,rank),shieldTicks,'W');
          const stun=Math.round(20*frozenValue(h,'W','StunDuration',rank));
          for (const u of foes) hardControl(w,h,u,'stun',stun);
        } else {
          for (const u of foes) slow(w,u,p.slowBps,2,h);
          w.later(1,activate);
        }
      };
      w.later(delay,activate);
    }
    return true;
  },
};
