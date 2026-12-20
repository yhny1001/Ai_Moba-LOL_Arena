import { magicShield } from '../combat.js';
import { airborne } from '../displacement.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { distance2, toward } from '../navigation.js';
import { onRuneMobility } from '../rune-effects.js';
import { line } from './m4-b-combat.js';
import { ticksAt } from './m4-b-roster-common.js';
import type { ChampionHooks } from './types.js';

export const galio: ChampionHooks = {
  beforeDamage(w,h,_source,amount) {
    if (amount > 0) h.stacks.durandReady = w.tick + Math.round(20*frozenCalculation(h,'W','PassiveShieldOOCTimer'));
  },
  tick(w,h) {
    if (!h.hp || !h.skills.W.rank || w.tick < (h.stacks.durandReady ?? 0)) return;
    const amount = Math.round(frozenCalculation(h,'W','TotalPassiveShield'));
    if (!h.temporaryShields.some(s=>s.source===h.seatId && s.effect==='W' && s.amount>=amount))
      magicShield(w,h,h,amount,360000,'W');
  },
  incomingMultiplier(w,h,_source,_hit,type) {
    if (type === 'true' || (h.charge?.slot !== 'W' && (h.stacks.durandGuard ?? 0) <= w.tick)) return 10000;
    const dr = frozenCalculation(h,'W',type === 'magic' ? 'MagicDamageReduction' : 'PhysicalDamageReduction');
    return Math.max(0,10000-Math.round(dr*10000));
  },
  attackImpact(w,h,target) {
    if (h.passiveAt > w.tick || target.type === 'structure' || target.type === 'ward') return;
    h.passiveAt = w.tick + ticksAt(h,'P','PassiveCooldown');
    const bonus = Math.max(0,Math.round(frozenCalculation(h,'P','TotalDamage')) - h.stats.attackDamage);
    for (const u of w.enemiesIn(h,target.position,250)) {
      if (u.type !== 'structure' && u.type !== 'ward') w.damage(h,u,bonus,'magic','effect');
    }
  },
  canCast(_w,h,slot,target) {
    return slot !== 'R' || (target?.type === 'hero' && target.side === h.side && target !== h);
  },
  cast(w,h,slot,ally,token) {
    if (slot !== 'R' || !ally) return;
    // Hero's Entrance targets the area selected at cast start, even if the ally moves or dies.
    token.origin = {...ally.position};
    const radius = h.spec.kit.R.primitives[0]!.radius;
    const value = Math.round(frozenCalculation(h,'W','TotalPassiveShield'));
    for (const u of w.teams[h.side]) if (u.hp && distance2(u.position,token.origin) <= radius**2)
      magicShield(w,h,u,value,ticksAt(h,'R','TemporaryWShieldDuration'),'R');
  },
  primitive({w,h,p,rank,token,aim,origin}) {
    if (token.slot === 'E' && p.id === 'P20') {
      const end = w.nav.landing(origin,toward(origin,aim,p.range),false);
      h.dash = {end,rank,token,remaining:Math.max(1,Math.ceil(p.dashTicks*Math.sqrt(distance2(origin,end))/p.range)),
        through:false,hit:new Set(),onStep:(start,to)=>{
          const d = h.dash;
          if (!d) return;
          for (const u of line(w,h,start,to,p.radius/2)) {
            if (d.hit.has(u.index) || u.type==='ward') continue;
            d.hit.add(u.index);
            if (u.type === 'hero') {
              d.remaining=0;
              if (w.skills.hit(h,u,p.damage,rank,token)) airborne(w,u,p.knockupTicks,h);
              break;
            }
            w.skills.hit(h,u,p.damage,rank,token,0.8);
          }
        }};
      onRuneMobility(h,w.tick);
      return true;
    }
    if (token.slot === 'W' && p.id === 'P06') {
      h.stacks.durandGuard = w.tick + ticksAt(h,'W','DRLingerDuration');
      return;
    }
    if (token.slot !== 'R') return;
    if (p.id !== 'P16' || !token.origin) return true;
    const blast = h.spec.kit.R.primitives.find(a => a.id === 'P04');
    if (!blast) return true;
    w.place(h,w.nav.landing(h.position,token.origin,true));
    onRuneMobility(h,w.tick);
    for (const u of w.enemiesIn(h,token.origin,p.radius)) {
      if (w.skills.hit(h,u,blast.damage,rank,token)) airborne(w,u,Math.round(20*frozenValue(h,'R','StunDurationOuter')),h);
    }
    return true;
  },
};
