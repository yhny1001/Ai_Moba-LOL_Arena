import { setMark } from '../advanced.js';
import { shield, slow } from '../combat.js';
import { airborne } from '../displacement.js';
import { nextImpact, refresh } from '../entities.js';
import type { Hero, Unit } from '../entities.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { hardControl } from '../s16-mechanics.js';
import type { RiftWorld } from '../world.js';
import { packet } from './m4-a-effects.js';
import { ticksAt } from './m4-b-roster-common.js';
import type { ChampionHooks } from './types.js';

function pix(w: RiftWorld,h: Hero) {
  const host = h.lastMarked;
  return host?.hp && (host.marks.pix?.expiresTick ?? 0)>w.tick && host.marks.pix?.sourceSeat===h.seatId ? host : h;
}

export function pixAttack(w: RiftWorld, attacker: Hero, target: Unit) {
  const h = attacker.spec.slug === 'lulu' ? attacker : attacker.marks.pix && w.heroes[attacker.marks.pix.sourceSeat];
  if (!h?.hp || !target.hp || target.type === 'ward' || target.type === 'structure') return;
  const host = pix(w,h);
  if ((host.side===h.side ? host : h) !== attacker) return;
  const q = h.spec.kit.Q.primitives[0];
  if (q?.id !== 'P02') return;
  const bolt = {...q,width:35,damage:packet(frozenCalculation(h,'P','TotalDamage'))};
  const fire = () => {
    if (!target.hp || !host.hp || !h.hp) return;
    const m = w.skills.launch(h,bolt,target.position,1,{slot:null,hit:false,opening:null,caster:h},undefined,undefined,host.position);
    m.homing = target; m.interceptUnits = 'all';
    m.onContact = u => {
      if (u.type === 'structure' || u.type === 'ward') return 'pierce';
      w.damage(h,u,bolt.damage.base,'magic','effect');
      return 'stop';
    };
  };
  for (let i=0;i<frozenValue(h,'P','NumberOfBolts');i++) w.later(2*i,fire);
}

export const lulu: ChampionHooks = {
  canCast(_w,h,slot,target) {
    if (slot === 'Q') return true;
    if (slot === 'E') return !!target && (target.type === 'hero' || target.type === 'minion' ||
      target.type === 'monster' || target.type === 'summon' && target.variant !== 'spell_shard' && target.variant !== 'brush');
    return target?.type === 'hero' && (slot !== 'R' || target.side === h.side);
  },
  primitive({w,h,target:u,p,token,aim,rank}) {
    if (token.slot === 'Q' && p.id==='P02') {
      const hits = new Set<Unit>();
      for (const origin of [h.position,pix(w,h).position]) {
        const m = w.skills.launch(h,p,aim,rank,nextImpact(token),undefined,undefined,origin);
        m.onContact = victim => {
          const ratio = (hits.has(victim) ? frozenValue(h,'Q','DoubleHitBonus') : 1) *
            (victim.type==='minion' ? frozenValue(h,'Q','MinionMod') : 1);
          if (w.skills.hit(h,victim,p.damage,rank,m.token,ratio) && !hits.has(victim)) {
            hits.add(victim);
            const life = ticksAt(h,'Q','SlowDuration'), steps = frozenValue(h,'Q','SlowDecayTicks');
            for (let i=0;i<steps;i++) w.later(Math.round(i*life/steps),()=>{
              if (victim.hp) slow(w,victim,Math.round(-10000*frozenValue(h,'Q','SlowAmount')*(1-i/steps)),Math.ceil(life/steps),h);
            });
          }
          return 'pierce';
        };
      }
      return true;
    }
    if (!u?.hp) return true;
    if (token.slot === 'W' && p.id === 'P12' && u.type === 'hero') {
      if (u.side !== h.side) {
        if (!w.skills.resisted(u,token)) {
          hardControl(w,h,u,'polymorph',ticksAt(h,'W','CCDuration'));
          w.skills.landed(h,u,token);
        }
      } else {
        const life = ticksAt(h,'W','MSDuration');
        const speed = Math.round(10000*frozenCalculation(h,'W','TotalMS'));
        setMark(w,h,u,'whimsy',1,1,life,Math.round(10000*frozenValue(h,'W','ASBonus')),current=>{if(current)refresh(u,w.tick);});
        u.fast = w.tick+life; u.fastBps = speed;
        refresh(u,w.tick);
      }
    }
    if (token.slot === 'E' && (p.id==='P17' || p.id==='P04' && u.side !== h.side)) {
      const ally = u.side === h.side;
      const damage = h.spec.kit.E.primitives.find(a=>a.id==='P04');
      if (!ally && (!damage || !w.skills.hit(h,u,damage.damage,rank,token) || !u.hp)) return true;
      const ticks = ticksAt(h,'E',ally?'PixOnAllyDuration':'PixOnEnemyDuration');
      if (h.lastMarked?.marks.pix?.sourceSeat === h.seatId) delete h.lastMarked.marks.pix;
      h.lastMarked = u;
      setMark(w,h,u,'pix',1,1,ticks);
      if (u.type === 'hero') {
        if (ally) shield(w,h,u,Math.round(frozenCalculation(h,'E','TotalShield')),ticksAt(h,'E','ShieldDuration'),'E');
        else u.revealedUntil = Math.max(u.revealedUntil,w.tick+ticks);
      }
    }
    if (token.slot === 'R' && p.id==='P17' && u.type==='hero') {
      const life = ticksAt(h,'R','BuffDuration'), radius = frozenValue(h,'R','AoERadius');
      const mark = setMark(w,h,u,'wild_growth',1,1,life,Math.round(frozenCalculation(h,'R','TotalBonusHealth')),current=>{if(current)refresh(u,w.tick);});
      refresh(u,w.tick);
      for (const v of w.enemiesIn(h,u.position,radius)) if (!w.skills.resisted(v,token)) airborne(w,v,ticksAt(h,'R','KnockbackDuration'),h);
      const aura = () => {
        if (!u.hp || u.marks.wild_growth !== mark || mark.expiresTick <= w.tick) return;
        for (const v of w.enemiesIn(h,u.position,radius)) slow(w,v,100*frozenValue(h,'R','SlowPercent'),5,h);
        w.later(4,aura);
      };
      aura();
    }
    return true;
  },
};
