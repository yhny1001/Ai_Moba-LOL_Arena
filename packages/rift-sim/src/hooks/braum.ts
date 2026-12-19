import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { refresh } from '../entities.js';
import { distance2, segmentDistance2 } from '../navigation.js';
import { onRuneMobility } from '../rune-effects.js';
import { ticksAt } from './m4-b-roster-common.js';
import { airborne } from '../displacement.js';
import { setMark, stackMark } from '../advanced.js';
import { canReceiveOnHit, passive, slow } from '../combat.js';
import type { Hero, Unit } from '../entities.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

function concuss(w: RiftWorld, braum: Hero, u: Unit, ally = false) {
  if (!canReceiveOnHit(u, w.tick) || (u.type !== 'hero' && u.type !== 'minion' && u.type !== 'monster')) return;
  if (ally && u.marks.concussive_blows?.sourceSeat !== braum.seatId) return;
  const damage = frozenCalculation(braum,'P','TotalDamage',u);
  if ((u.marks.concussive_immunity?.expiresTick ?? 0) > w.tick) {
    if (!ally) w.damage(braum, u, frozenCalculation(braum,'P','OnHitDamage',u), 'magic', 'effect');
    return;
  }
  const effect = braum.spec.kit.passive.effect;
  if (effect.kind !== 'primitive' || effect.primitive.id !== 'P22') return;
  const stun = Math.round(20 * frozenCalculation(braum,'P','StunDuration'));
  stackMark(w, braum, u, { ...effect.primitive, effect: { kind: 'stun', durationTicks: stun } }, 1, null);
  if (!u.marks.concussive_blows) {
    setMark(w, braum, u, 'concussive_immunity', 1, 1, Math.round(20 * frozenCalculation(braum,'P','StunCD')));
    w.damage(braum, u, damage, 'magic', 'effect');
  }
}
function protect(w: RiftWorld, h: Hero, u: Unit) {
  const who = u === h ? 'GrantedBraum' : 'GrantedAlly';
  const armor = Math.round(frozenCalculation(h,'W',who+'Armor',u));
  const mr = Math.round(frozenCalculation(h,'W',who+'MR',u));
  const ticks = ticksAt(h,'W','Duration');
  if (u.type === 'hero') {
    setMark(w,h,u,'stand_behind_me_armor',1,1,ticks,armor);
    setMark(w,h,u,'stand_behind_me_mr',1,1,ticks,mr,current => { if (current) refresh(u,w.tick); });
    refresh(u,w.tick);
  } else if (u.type === 'minion') {
    u.armor += armor;
    u.magicResist = (u.magicResist ?? 0) + mr;
    w.later(ticks,() => { u.armor -= armor; u.magicResist = (u.magicResist ?? 0) - mr; });
  }
}

export const braum: ChampionHooks = {
  init(w, h) {
    // Ally autos contribute only after Braum's first hit. Install observers on this world's four allies.
    for (const ally of w.teams[h.side]) {
      if (ally === h) continue;
      const original = ally.hooks;
      ally.hooks = {
        ...original,
        attack(world, attacker, target, released) {
          if (!original) passive(world, attacker, 'on_attack', target);
          original?.attack?.(world, attacker, target, released);
          concuss(world, h, target, true);
        },
      };
    }
  },
  attack(w, h, u) {
    concuss(w, h, u);
  },
  canCast(_w, h, slot, target) {
    return slot !== 'W' || (!!target?.hp && target !== h && target.side === h.side && (target.type === 'hero' || target.type === 'minion'));
  },
  incomingMultiplier(_w,h) {
    return h.stacks.intercept ?? 10000;
  },
  primitive({w,h,p,target,token,rank,aim,origin}) {
    if (p.id === 'P07' && target) {
      h.dash = {end:target.position,track:target,through:true,hit:new Set(),rank,token,remaining:p.dashTicks,
        landing() {
          if (!target.hp) return;
          protect(w,h,target);
          protect(w,h,h);
        }};
      onRuneMobility(h,w.tick);
      return true;
    }
    if (p.id === 'P09') {
      h.stacks.firstBlock = 1;
      h.fastBps = Math.max(h.fast > w.tick ? h.fastBps : 0, 100 * frozenValue(h,'E','MoveSpeedPercent'));
      h.fast = Math.max(h.fast,w.tick + ticksAt(h,'E','ShieldHoldDuration'));
    }
    if (p.id === 'P02' && token.slot === 'R') {
      const wave = w.skills.launch(h,p,aim,rank,token);
      const near = w.enemiesIn(h,origin,150).sort((a,b) => distance2(a.position,origin)-distance2(b.position,origin));
      for (const u of near) {
        wave.seen.add(u.index);
        w.skills.hit(h,u,p.damage,rank,token);
      }
      let end = origin;
      const until = w.tick + ticksAt(h,'R','SlowZoneDuration');
      const zone = w.skills.field(h,'P19',origin,{shape:'line',origin,direction:{x:0,y:0},width:p.width,range:0},until);
      wave.onTravel = (_from,to) => {
        end = to;
        zone.geometry = {shape:'line',origin,direction:{x:Math.round(1000*wave.dx),y:Math.round(1000*wave.dy)},
          width:p.width,range:Math.round(Math.sqrt(distance2(origin,end)))};
      };
      w.skills.fields.push(zone);
      const pulse = () => {
        if (w.tick >= until) return;
        for (const u of w.enemiesIn(h,origin,p.range))
          if (segmentDistance2(u.position,origin,end) <= (p.width/2+u.radius)**2)
            slow(w,u,100*frozenValue(h,'R','MoveSpeedMod'),ticksAt(h,'R','SlowDebuffDuration'),h);
        w.later(4,pulse);
      };
      pulse();
      return true;
    }
    if (p.id === 'P19' && token.slot === 'R') return true;
  },
  hit(w, h, u, token) {
    if (token.slot === 'Q') {
      concuss(w, h, u);
      const start = w.tick, duration = ticksAt(h,'Q','SlowDuration');
      const initial = frozenValue(h,'Q','InitialSlow'), min = frozenValue(h,'Q','MinSlow');
      const fade = () => {
        const elapsed = w.tick - start;
        if (!u.hp || elapsed >= duration) return;
        slow(w,u,Math.round(100 * (initial - (initial-min)*elapsed/duration)),4,h);
        w.later(4,fade);
      };
      fade();
    }
    if (token.slot === 'R' && !token.contacts?.has(u.index)) {
      (token.contacts ??= new Set()).add(u.index);
      // The fissure's first champion has the full knockup; the slow field never reapplies it.
      const first = u.type === 'hero' && !token.firstTarget;
      if (first) token.firstTarget = u;
      const min = frozenValue(h,'R','MinKnockup'), max = frozenValue(h,'R','MaxKnockup');
      const dist = Math.sqrt(distance2(token.origin ?? h.position,u.position));
      const ratio = Math.min(1,dist/(h.spec.kit.R.primitives[0]!.range*frozenValue(h,'R','MaxKnockupRatio')));
      airborne(w,u,Math.round(20 * (first ? min+(max-min)*ratio : min)),h);
    }
  },
};
