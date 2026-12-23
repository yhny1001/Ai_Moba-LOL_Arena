import { setMark } from '../advanced.js';
import { controlDuration, owner } from '../combat.js';
import { forceMove } from '../displacement.js';
import { nextImpact, skillPower } from '../entities.js';
import type { Hero, Unit } from '../entities.js';
import { frozenValue } from '../frozen-numbers.js';
import { distance2, toward } from '../navigation.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

const previous = new WeakMap<Hero, Unit>();
function challenge(w: RiftWorld, h: Hero, u: Unit) {
  const id = 'challenged_' + h.seatId, prior = previous.get(h);
  if (prior && prior !== u) delete prior.marks[id];
  previous.set(h,u);
  setMark(w,h,u,id,1,1,Math.round(20*frozenValue(h,'R','MarkDuration',1)));
}

export const xinZhao: ChampionHooks = {
  attackImpact(w,h,u) {
    if (h.skills.R.rank && u.type === 'hero' && u.hp) challenge(w,h,u);
  },
  cast(w,h,slot,target,token) {
    if (slot !== 'E' || !h.skills.R.rank || !target) return;
    const center = {...target.position};
    let furthest = -1;
    token.onImpact = u => {
      if (u.type !== 'hero' || (target.type === 'hero' && u !== target)) return;
      const distance = distance2(center,u.position);
      if (distance < furthest) return;
      furthest = distance;
      challenge(w,h,u);
    };
  },
  primitive({w,h,p,token,origin,aim,rank,target}) {
    if (token.slot === 'W' && p.id === 'P02') {
      const impact = nextImpact(token);
      let furthest = -1;
      impact.onImpact = u => {
        const distance = distance2(origin,u.position);
        if ((u.type === 'hero' || u.type === 'monster') && distance >= furthest) {
          furthest = distance;
          challenge(w,h,u);
        }
      };
      w.skills.launch(h,p,aim,rank,impact,undefined,undefined,origin,target);
      return true;
    }
    if (token.slot !== 'R') return;
    if (p.id === 'P09') {
      h.skills.R.activeUntil = w.tick+p.durationTicks;
      return true;
    }
    if (p.id !== 'P06' || p.control?.kind !== 'knockback') return;
    for (const u of w.enemiesIn(h,h.position,p.range)) {
      const cap = u.type === 'minion' || u.type === 'monster';
      const factor = cap ? Math.min(1,600/Math.max(1,skillPower(h,p.damage,rank,u))) : 1;
      if (!w.skills.hit(h,u,p.damage,rank,token,factor)) continue;
      if ((u.marks['challenged_'+h.seatId]?.expiresTick ?? 0) > w.tick) continue;
      forceMove(w,h,u,toward(u.position,h.position,-p.control.distance),p.control.durationTicks);
      if (u.forcedMove?.source === h && u.forcedMove.start === w.tick) {
        u.stunned = Math.max(u.stunned,w.tick+controlDuration(u,p.control.durationTicks,w.tick));
        w.recorder?.combat?.control(h, u, 'stunned');
      }
    }
    return true;
  },
  incomingMultiplier(w,h,source,hit) {
    const attacker = owner(source);
    if (hit === 'deferred' || !attacker || attacker.side === h.side || (h.skills.R.activeUntil ?? 0) <= w.tick) return 10000;
    const range = frozenValue(h,'R','MissileDefenseRadius',h.skills.R.rank);
    return distance2(h.position,attacker.position) > range*range ? 0 : 10000;
  },
};
