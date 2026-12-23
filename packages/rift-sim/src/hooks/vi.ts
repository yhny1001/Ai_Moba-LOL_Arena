import { setMark } from '../advanced.js';
import { shield } from '../combat.js';
import { airborne, forceMove } from '../displacement.js';
import { refresh } from '../entities.js';
import type { Hero } from '../entities.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { distance2, point, toward } from '../navigation.js';
import { onRuneMobility } from '../rune-effects.js';
import { hardControl } from '../s16-mechanics.js';
import type { RiftWorld } from '../world.js';
import { line } from './m4-b-combat.js';
import { ticksAt } from './m4-b-roster-common.js';
import type { ChampionHooks } from './types.js';

function blastShield(w: RiftWorld,h: Hero) {
  if (!h.hp || h.passiveAt>w.tick) return;
  h.passiveAt = w.tick+Math.round(20*frozenCalculation(h,'P','ShieldCooldown'));
  shield(w,h,h,Math.round(frozenCalculation(h,'P','TotalShield')),ticksAt(h,'P','ShieldDuration'));
}

export const vi: ChampionHooks = {
  canCast(_w,h,slot,target) {
    if (h.dash?.token.slot==='R' || h.charge) return false;
    return slot!=='R' || (!h.charge && target?.type==='hero' && target.side!==h.side);
  },
  cast(w,h,slot,target) {
    if (slot==='R' && target?.type==='hero') {
      const end = w.tick+h.spec.kit.R.primitives[0]!.castDelayTicks+1;
      h.stacks.ceaseAndDesist = end;
      target.revealedUntil = Math.max(target.revealedUntil,end+10);
      h.attackAt=0; h.attackTarget=null;
    }
  },
  controlImmune(w,h) { return (h.stacks.ceaseAndDesist ?? 0)>w.tick || h.dash?.token.slot==='R'; },
  hit(w,h,_u,token) {
    if (token.slot==='Q' || token.slot==='R') blastShield(w,h);
  },
  markProc(w,h,u,key) {
    if (key!=='denting_blows') return;
    const ticks = ticksAt(h,'W','SharedBuffsDuration');
    if (u.hp) setMark(w,h,u,'dented',1,1,ticks,100*frozenValue(h,'W','ShredAmount'));
    const haste = h.stacks.dentingHaste = w.tick+ticks;
    refresh(h,w.tick);
    w.later(ticks,()=>{ if(h.stacks.dentingHaste===haste){delete h.stacks.dentingHaste;refresh(h,w.tick);} });
    h.passiveAt = Math.max(0,h.passiveAt-ticksAt(h,'P','CDReductionOn3Hit'));
    blastShield(w,h);
  },
  bonusAttackSpeedBps(h) { return h.stacks.dentingHaste ? 100*frozenValue(h,'W','AttackSpeed') : 0; },
  attackReach(_w,h) { return h.stats.attackRange+(h.empower?.token.slot==='E'?frozenValue(h,'E','BonusRange'):0); },
  attackImpact(w,h,u,attack) {
    const e = attack?.empower;
    if (e?.token.slot !== 'E' || u.type==='structure') return;
    blastShield(w,h);
    const dx = u.position.x-h.position.x,dy = u.position.y-h.position.y;
    const damage = Math.round(frozenCalculation(h,'E','TotalDamageTooltip',u,e.rank));
    for (const enemy of w.enemiesIn(h,u.position,600)) {
      if (enemy===u || enemy.type==='ward') continue;
      const x=enemy.position.x-u.position.x, y=enemy.position.y-u.position.y;
      if (x*dx+y*dy>0 && Math.abs(x*dy-y*dx) <= (x*dx+y*dy)*0.65 + enemy.radius*Math.hypot(dx,dy))
        w.damage(h,enemy,damage,'physical','spell',false,e.token);
    }
  },
  primitive({w,h,p,aim,origin,target,token,rank}) {
    if (p.id!=='P20') return;
    if (token.slot === 'Q') {
      const charge = token.chargeDamage!;
      const range = charge.channel.minRange + Math.round((p.range-charge.channel.minRange)*charge.fraction);
      const end = w.nav.landing(origin,toward(origin,aim,range),true);
      h.dash = {end,rank,token,through:true,remaining:Math.max(1,Math.ceil(p.dashTicks*range/p.range)),hit:new Set(),
        onStep:(start,to)=>{
          const d = h.dash;
          if (!d) return;
          for (const u of line(w,h,start,to,p.radius/2)) {
            if (d.hit.has(u.index) || u.type==='ward') continue;
            d.hit.add(u.index);
            const hit = w.skills.hit(h,u,p.damage,rank,token);
            if (u.type!=='hero') continue;
            d.remaining=0;
            if (hit && u.hp) {
              airborne(w,u,p.knockupTicks,h);
              forceMove(w,h,u,toward(u.position,origin,-75),5);
            }
            break;
          }
        }};
      onRuneMobility(h,w.tick);
      return true;
    }
    if (token.slot!=='R' || target?.type!=='hero' || !target.hp) return true;
    target.revealedUntil = Math.max(target.revealedUntil,w.tick+p.dashTicks+p.knockupTicks);
    h.castLockUntil=w.tick+p.dashTicks;
    h.dash = {end:{...target.position},track:target,remaining:p.dashTicks,through:true,unstoppable:true,hit:new Set(),rank,token,
      onStep:(start,to)=>{
        const d = h.dash;
        if (!d) return;
        if (!target.hp || target.stasis>w.tick || w.untargetableFrom(target,h)) { h.dash=null;h.castLockUntil=w.tick;return; }
        for (const u of line(w,h,start,to,75)) {
          if (u===target || d.hit.has(u.index) || u.type==='ward') continue;
          d.hit.add(u.index);
          if (!w.skills.hit(h,u,p.damage,rank,token,frozenValue(h,'R','SecondaryTargetDamageMultiplier')) || !u.hp) continue;
          const dx=to.x-start.x,dy=to.y-start.y;
          const sign=(u.position.x-start.x)*dy-(u.position.y-start.y)*dx<0?-1:1;
          const side=point(u.position.x+sign*dy,u.position.y-sign*dx);
          forceMove(w,h,u,toward(u.position,side,frozenValue(h,'R','SecondaryTargetKnockbackDistance')),ticksAt(h,'R','SecondaryTargetKnockbackDuration'));
          hardControl(w,h,u,'stun',ticksAt(h,'R','SecondaryTargetStunDuration'));
        }
      },
      landing:()=>{
        if (target.hp && !w.untargetableFrom(target,h) && distance2(h.position,target.position)<=(p.radius+target.radius)**2 && w.skills.hit(h,target,p.damage,rank,token))
          airborne(w,target,p.knockupTicks,h);
      }};
    onRuneMobility(h,w.tick);
    return true;
  }
};
