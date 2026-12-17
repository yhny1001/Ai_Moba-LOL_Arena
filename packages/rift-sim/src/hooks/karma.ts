import { endForm } from '../advanced.js';
import { heal, shield, slow } from '../combat.js';
import type { CastToken, Hero } from '../entities.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { distance2, toward } from '../navigation.js';
import type { Vec2 } from '@arena/protocol';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

const empowered = new WeakMap<CastToken, number>();

function soulflare(w: RiftWorld,h: Hero,center: Vec2,rank: number,token: CastToken) {
  if (!empowered.delete(token)) return;
  const duration = Math.round(20 * frozenValue(h,'R','RQSlowDuration',rank));
  const radius = 250;
  const amount = Math.round(frozenCalculation(h,'R','RQImpactDamage',undefined,rank));
  const field = w.skills.field(h,'P19',center,{shape:'circle',center,radius},w.tick + duration);
  w.skills.fields.push(field);
  for (const u of w.enemiesIn(h,center,radius)) {
    w.damage(h,u,amount,'magic','spell',false,token);
    slow(w,u,Math.round(-10000 * frozenValue(h,'R','RQSlow',rank)),duration,h);
  }
  w.later(duration,() => {
    const damage = Math.round(frozenCalculation(h,'R','RQFieldDamage',undefined,rank));
    for (const u of w.enemiesIn(h,center,radius)) w.damage(h,u,damage,'magic','spell',false,token);
  });
}

export const karma: ChampionHooks = {
  cast(w,h,slot,_target,token,aim) {
    if (slot === 'R' || h.form?.p.formId !== 'mantra' || h.form.until <= w.tick) return;
    // Mantra has an innate first rank. The match learns the three subsequent ranks at 6/11/16.
    const rank = h.skills.R.rank + 1;
    empowered.set(token,rank);
    endForm(w,h);
    if (slot === 'Q') {
      const shot = h.spec.kit.Q.primitives.find(p => p.id === 'P01')!;
      const end = toward(h.position,aim,shot.range);
      w.later(shot.castDelayTicks + Math.ceil(shot.range / shot.projectileSpeed) + 1,() => soulflare(w,h,end,rank,token));
    }
  },
  hit(w,h,u,token) {
    const rank = empowered.get(token);
    if (token.slot === 'Q') {
      if (rank) soulflare(w,h,{...u.position},rank,token);
      else slow(w,u,Math.round(-10000 * frozenValue(h,'Q','SlowAmount')),Math.round(20 * frozenValue(h,'Q','SlowDuration')),h);
    }
    if (token.slot !== 'W' || !token.tether || u.type !== 'hero') return;
    const tether = token.tether;
    if (rank) {
      token.tether = {...tether,rootTicks:tether.rootTicks + Math.round(20 * frozenValue(h,'R','RWBonusRoot',rank))};
      heal(w,h,h,(h.maxHp-h.hp)*frozenCalculation(h,'R','RWHealAmount',h,rank));
    }
    const check = (remaining: number) => {
      if (!h.hp || !u.hp || distance2(h.position,u.position) > tether.breakRadius ** 2) return;
      if (remaining) { w.later(1,() => check(remaining-1)); return; }
      w.damage(h,u,frozenCalculation(h,'W','InitialDamage',u,token.rank),'magic','spell',false,token);
      if (rank) heal(w,h,h,(h.maxHp-h.hp)*frozenCalculation(h,'R','RWHealAmount',h,rank));
    };
    w.later(1,() => check(tether.tetherTicks-1));
  },
  primitive({w,h,p,rank,target,token}) {
    if (token.slot !== 'E' || p.id !== 'P17' || target?.type !== 'hero' || target.side !== h.side) return;
    const mantra = empowered.get(token);
    if (!mantra) return;
    const base = frozenCalculation(h,'E','TotalShield',target,rank);
    shield(w,h,target,base+frozenCalculation(h,'R','REBonusShield',target,mantra),p.durationTicks,'E');
    for (const ally of w.teams[h.side]) if (ally.hp && ally !== target && distance2(ally.position,target.position) <= 600 ** 2) {
      shield(w,h,ally,frozenCalculation(h,'R','REBonusShieldArea',ally,mantra),p.durationTicks,'E');
      ally.fast = w.tick + Math.round(20*frozenValue(h,'E','MoveSpeedDuration',rank));
      ally.fastBps = Math.round(10000*frozenValue(h,'R','REMoveSpeed',mantra));
    }
    return true;
  },
};
