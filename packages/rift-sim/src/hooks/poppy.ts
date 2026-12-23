import { RIFT_MAP_SPEC } from '@arena/protocol';
import { setMark } from '../advanced.js';
import { shield, slow } from '../combat.js';
import { airborne, forceMove } from '../displacement.js';
import { blackShield, refresh, setStasis, skillPower } from '../entities.js';
import type { Hero, Unit } from '../entities.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { distance2, segmentDistance2, toward } from '../navigation.js';
import { onRuneMobility } from '../rune-effects.js';
import { ticksAt } from './m4-b-roster-common.js';
import { line } from './m4-b-combat.js';
import type { ChampionHooks } from './types.js';

export const poppy: ChampionHooks = {
  attackReach(w,h) {
    return h.stats.attackRange + (w.tick>=h.passiveAt ? frozenValue(h,'P','BonusRange') : 0);
  },
  replaceAttack(w,h,u) {
    if (w.tick < h.passiveAt || u.type==='ward' || u.type==='structure') return false;
    w.skills.launch(h,null,u.position,1,{slot:null,caster:h,hit:false,opening:h.attackOpening},undefined,u);
    return true;
  },
  attackImpact(w,h,u) {
    if (w.tick < h.passiveAt || u.type==='ward' || u.type==='structure') return;
    h.passiveAt = w.tick + Math.round(20*frozenCalculation(h,'P','ActualCooldown'));
    if (u.hp) w.damage(h,u,Math.round(frozenCalculation(h,'P','TotalDamage')),'magic','effect');
    const pickup = () => shield(w,h,h,Math.round(frozenCalculation(h,'P','ShieldValue')),ticksAt(h,'P','ShieldDuration'),'buckler');
    if (!u.hp) {pickup(); return;}
    const pos = w.nav.landing(u.position,toward(u.position,h.position,180),true);
    const disc = w.deploy(h,'orb',pos,1,ticksAt(h,'P','ShieldPickUpTime'),'spell_shard');
    const check = () => {
      if (!disc.hp || !h.hp || w.tick>=disc.expires) return;
      if (distance2(h.position,pos)<=115**2) {disc.hp=0;pickup();return;}
      if (w.teams[h.side==='blue'?'red':'blue'].some(e=>e.hp && distance2(e.position,pos)<=115**2)) {disc.hp=0;return;}
      w.later(1,check);
    };
    w.later(1,check);
  },
  stats(h) {
    if (!h.skills.W.rank) return;
    const ratio = frozenValue(h,'W','PassiveResistPercent') * (h.stacks.lowHealth ? 2 : 1);
    h.stats.armor += Math.round(h.stats.armor*ratio);
    h.stats.magicResist += Math.round(h.stats.magicResist*ratio);
  },
  tick(w,h) {
    if (!h.hp) return;
    const low = Number(h.hp < h.maxHp*frozenValue(h,'W','PassiveEmpoweredHealthPercent'));
    if ((h.stacks.lowHealth ?? 0)!==low) {h.stacks.lowHealth=low;refresh(h,w.tick);}
    if (h.stacks.hammerCharging && !h.charge) {
      h.skills.R.cooldownTicks = Math.min(h.skills.R.cooldownTicks,ticksAt(h,'R','CancelCDRefund'));
      delete h.stacks.hammerCharging;
    }
  },
  canCast(_w,h,slot,target) {
    if (h.charge) return false;
    return slot !== 'E' || !!target && target.side!==h.side && target.type!=='ward';
  },
  primitive({w,h,p,token,aim,origin,rank,target}) {
    if (token.slot === 'Q' && p.id==='P04') {
      const end = toward(origin,aim,p.range);
      w.later(p.detonationTicks,()=>{
        for (const u of line(w,h,origin,end,p.radius/2)) {
          const base = skillPower(h,p.damage,rank,u);
          const extra = u.maxHp*frozenValue(h,'Q','HealthDamagePercent',rank)/100;
          const bonus = u.type==='hero' ? extra : Math.min(extra,frozenValue(h,'Q','MaxHealthDamageToNonHeroes',rank));
          if (w.skills.hit(h,u,p.damage,rank,token,(base+bonus)/base))
            slow(w,u,Math.round(10000*frozenValue(h,'Q','BaseMoveSpeedMod',rank)),ticksAt(h,'Q','SlowDuration'),h);
        }
      });
      return true;
    }
    if (token.slot==='W' && p.id==='P19') {
      const field = w.skills.field(h,p.id,h.position,{shape:'circle',center:h.position,radius:p.radius},w.tick+p.durationTicks);
      field.slot='W';
      // The field follows its owner, but has no pulse against walking or stationary units.
      field.zone = {spec:{...p,slowBps:0,grounding:false},rank,token};
      const stopped = new Set<Hero>();
      field.stopDash = (u,from,to) => {
        if (!h.hp || stopped.has(u) || segmentDistance2(h.position,from,to)>(p.radius+u.radius)**2 ||
          w.skills.resisted(u,token) || blackShield(u,w.tick,w) || u.hooks?.controlImmune?.(w,u)) return false;
        stopped.add(u);
        airborne(w,u,ticksAt(h,'W','KnockupDuration'),h);
        if (w.skills.hit(h,u,p.damage,rank,token) && u.hp) {
          const duration = ticksAt(h,'W','GroundingDuration');
          setMark(w,h,u,'grounded',1,1,duration);
          slow(w,u,p.slowBps,duration,h);
        }
        return true;
      };
      h.fast=w.tick+p.durationTicks; h.fastBps=frozenValue(h,'W','Haste')*100;
      w.skills.addZone(field);
      return true;
    }
    if (token.slot==='E') {
      if (p.id!=='P07' || !target?.hp) return true;
      const slam = h.spec.kit.E.primitives.find(a=>a.id==='P25');
      if (!slam) return true;
      const ticks = Math.max(1,Math.ceil(20*Math.sqrt(distance2(origin,target.position))/frozenValue(h,'E','DashSpeed')));
      const dir = {...origin};
      h.dash = {end:{...target.position},track:target,remaining:ticks,through:true,hit:new Set(),rank,token,landing:()=>{
        if (!target.hp || !w.skills.hit(h,target,slam.damage,rank,token) || !target.hp) return;
        const end = toward(target.position,dir,-frozenValue(h,'E','MaxEnemyPushbackDistance'));
        const move = forceMove(w,h,target,end,slam.knockbackTicks,{...slam,wallSlamStunTicks:ticksAt(h,'E','StunDuration')},rank,true);
        if (move) h.dash = {end:{...target.position},track:target,remaining:slam.knockbackTicks,through:true,hit:new Set(),rank,token};
      }};
      onRuneMobility(h,w.tick);
      return true;
    }
    if (token.slot==='R') h.stacks.hammerCharging=1;
  },
  releaseCharge(w,h,c,aim) {
    const {p,rank,token} = c, held=w.tick-c.start;
    if (held>=p.maxChargeTicks) return;
    delete h.stacks.hammerCharging;
    const charged = held >= 10, fraction = Math.min(1,held/ticksAt(h,'R','DurationUntilFullyCharged'));
    const slam = (u: Unit) => {
      if (!w.skills.hit(h,u,p.damage,rank,token,charged ? 1 : frozenValue(h,'R','SnapCastDamageRatio')) || !u.hp) return;
      if (!charged) { airborne(w,u,ticksAt(h,'R','KnockupDurationSnap'),h);return; }
      if (u.type!=='hero' && u.type!=='minion') return;
      const base = RIFT_MAP_SPEC.bases[u.side].fountain.center;
      const distance = Math.min(Math.sqrt(distance2(u.position,base)),frozenValue(h,'R','MaxKnockbackDistance')*fraction);
      const end = w.nav.landing(u.position,toward(u.position,base,distance),true);
      const life = Math.round(ticksAt(h,'R','KnockupDurationCharged')*fraction);
      const move = forceMove(w,h,u,end,life);
      if (move) {
        move.overTerrain=true;
        if (u.type==='hero') { setStasis(w,u,w.tick+life);u.revealedUntil=Math.max(u.revealedUntil,w.tick+life); }
      }
    };
    const near = line(w,h,h.position,toward(h.position,aim,p.minRange),100).filter(u=>u.type!=='ward');
    if (near.length || !charged) { for (const u of near) slam(u);return; }
    const m = w.skills.launch(h,p,aim,rank,token,Math.round(p.minRange+(p.range-p.minRange)*fraction));
    m.interceptHeroes=true;
    m.onContact = u => { for(const foe of w.enemiesIn(h,u.position,250)) slam(foe);return 'stop'; };
  }
};
