import type { Hero, Unit } from '../entities.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

function venom(w: RiftWorld, h: Hero, u: Unit) {
  if (!u.hp || u.type === 'structure' || u.type === 'ward') return;
  const key='deadly_venom_'+h.seatId, old=u.marks[key], duration=Math.round(20*frozenValue(h,'P','Duration'));
  const max=frozenValue(h,'P','MaxStacks'), ticking=!!old && old.expiresTick>=w.tick;
  const mark={stacks:Math.min(max,(ticking ? old.stacks : 0)+1),maxStacks:max,sourceSeat:h.seatId,expiresTick:w.tick+duration};
  u.marks[key]=mark;
  if (!ticking) {
    const pulse=()=> {
      const active=u.marks[key];
      if (!active || active.expiresTick<w.tick || !u.hp) return;
      w.damage(h,u,Math.round(active.stacks*frozenCalculation(h,'P','DamagePerSecond',u)),'true','effect');
      if (active.expiresTick>w.tick) w.later(20,pulse);
    };
    w.later(20,pulse);
  }
  w.later(duration+1,()=>{ if (u.marks[key]===mark) delete u.marks[key]; });
}
export const twitch: ChampionHooks = {
  attack:venom,
  primitive({w,h,p,aim,token}) {
    if (token.slot==='W' && p.id==='P19') {
      const poison=()=>{ for (const u of w.enemiesIn(h,aim,frozenValue(h,'W','AoERadius'))) venom(w,h,u); };
      poison();
      for (let s=1;s<=frozenValue(h,'W','Duration');s++) w.later(s*20,poison);
    }
    if (token.slot!=='E') return;
    if (p.id==='P04') for (const u of w.enemiesIn(h,h.position,p.radius)) {
      const mark=u.marks['deadly_venom_'+h.seatId];
      if (!mark || mark.expiresTick<w.tick || w.skills.resisted(u,token)) continue;
      const physical=frozenValue(h,'E','BaseDamage')+mark.stacks*frozenCalculation(h,'E','PhysicalDamagePerStack',u);
      const magic=mark.stacks*frozenCalculation(h,'E','MagicDamagePerStack',u);
      w.damage(h,u,physical,'physical','spell',false,token);
      if (magic>0 && u.hp) w.damage(h,u,magic,'magic','spell',false,token);
      w.skills.landed(h,u,token);
    }
    return true;
  },
};
