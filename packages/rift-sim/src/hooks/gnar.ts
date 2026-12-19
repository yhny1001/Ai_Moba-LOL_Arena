import { freezeData } from '@arena/protocol';
import type { Vec2 } from '@arena/protocol';
import type { CastToken, Hero } from '../entities.js';
import { refresh } from '../entities.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { insideStage } from '../advanced.js';
import { forceMove } from '../displacement.js';
import { distance2, point, segmentDistance2, toward } from '../navigation.js';
import { slow } from '../combat.js';
import { hardControl } from '../s16-mechanics.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

const megaTicks = 300;
const leadTicks = 80;
const miniBaseAttackRange = 400;
const megaGear = { id: 'titan_aura', scaleBps: 13000 } as const;
const rageRate = (h: Hero) => h.level >= 11 ? 11 : h.level >= 6 ? 7 : 4;
const boomerangHits = new WeakSet<CastToken>();
const miniMarks = new WeakMap<Hero, Hero['attackMarks']>();

function gainRage(h: Hero, tick: number, fortieths: number) {
  if (h.form || (h.stacks.tiredUntil ?? 0) > tick || h.mana >= 100) return;
  const amount = (h.stacks.rageFraction ?? 0) + fortieths;
  h.mana = Math.min(100, h.mana + Math.floor(amount / 40));
  h.stacks.rageFraction = amount % 40;
}

function prepareMega(h: Hero) {
  const kit = h.spec.kit, line = kit.Q.primitives.find(p => p.id === 'P02')!;
  const ranked = (slot: 'Q'|'W'|'E', key: string) => [1,2,3,4,5].map(rank => Math.round(frozenValue(h,slot,key,rank)));
  const damage = (baseByRank: number[], attackDamageBps: number, maxHealthBps = 0) =>
    ({ type:'physical' as const, base:baseByRank[0]!, perRank:baseByRank[1]!-baseByRank[0]!, baseByRank, attackDamageBps, abilityPowerBps:0, maxHealthBps });
  const range = frozenValue(h,'W','MegaLength',1), width = frozenValue(h,'W','MegaWidth',1);
  const megaERange = frozenValue(h,'E','MegaRange',1);
  h.alternateKit = freezeData({ ...kit,
    Q: { ...kit.Q, primitives:[{ range:line.range,radius:0,width:line.width,angleDeg:0,projectileSpeed:line.projectileSpeed,
      castDelayTicks:line.castDelayTicks,canPierceTerrain:line.canPierceTerrain,id:'P01',kind:'LINEAR_BLOCKABLE_SHOT',blockedByMinions:true,
      damage:damage(ranked('Q','MegaBaseDamage'),15000) }] },
    W: { ...kit.W, targeting:'direction', castRangeByRank:[range,range,range,range,range],
      primitives:[{ ...line, range, width, castDelayTicks:12, damage:damage(ranked('W','MegaBaseDamage'),10000) }] },
    E: { ...kit.E, castRangeByRank:[megaERange,megaERange,megaERange,megaERange,megaERange],
      primitives:kit.E.primitives.map(p =>
        p.id === 'P07' ? { ...p, range:megaERange, dashDistance:megaERange } :
        p.id === 'P04' ? { ...p, range:megaERange, radius:frozenValue(h,'E','MegaDamageAoE',1),
          damage:damage(ranked('E','MegaDamage'),0,Math.round(10000*frozenValue(h,'E','MegaTotalDamageHPRatio',1))) } : p) },
  });
}

function transform(w: RiftWorld, h: Hero) {
  const until = w.tick + megaTicks;
  const line = h.spec.kit.Q.primitives[0]!;
  h.form = { until, slot:null, p:{ range:0,radius:0,width:0,angleDeg:0,projectileSpeed:0,castDelayTicks:0,
    blockedByMinions:false,canPierceTerrain:line.canPierceTerrain,id:'P28',kind:'TRANSFORM_BUFF_STATE',formId:'mega_gnar',
    durationTicks:megaTicks,attackRange:175,transformGear:megaGear } };
  delete h.attackMarks;
  delete h.stacks.transformAt;
  delete h.stacks.hopAsBps;
  delete h.stacks.hopAsUntil;
  h.stacks.megaEnds = until;
  refresh(h,w.tick);
  w.emit({kind:'transform',tick:w.tick,seatId:h.seatId,position:h.position,formId:'mega_gnar',active:true,gear:megaGear});
}

export const gnar: ChampionHooks = {
  managesFury:true,
  init(w,h) { miniMarks.set(h,h.attackMarks); if (h.lolRules) refresh(h,w.tick); },
  canCast(_w,h,slot) { return !h.lolRules || slot !== 'R' || !!h.alternateKit; },
  bonusAttackSpeedBps(h) { return h.lolRules && !h.form ? (h.stacks.hopAsBps ?? 0) : 0; },
  cast(w,h,slot) {
    if (!h.lolRules) return;
    if (h.alternateKit && !h.form) transform(w,h);
    if (!h.form && slot === 'E') {
      const rank = h.skills.E.rank;
      h.stacks.hopAsBps = Math.round(10000*frozenValue(h,'E','MinibAS',rank));
      h.stacks.hopAsUntil = w.tick + Math.round(20*frozenValue(h,'E','MiniASDuration',rank));
      refresh(h,w.tick);
    }
  },
  stats(h) {
    if (!h.lolRules) return;
    if (!h.form) {
      if (h.stacks.megaEnds && h.hp) h.hp = Math.max(1,Math.round(h.hp*h.stats.health/h.maxHp));
      h.stats.attackRange = miniBaseAttackRange + Math.round(frozenCalculation(h,'P','TotalAttackRange'));
      h.stats.moveSpeed += Math.round(frozenCalculation(h,'P','TotalMS') / 2);
      return;
    }
    h.stats.health += Math.round(frozenCalculation(h,'P','TotalMegaGnarHealth'));
    h.stats.armor += Math.round(frozenCalculation(h,'P','TotalMegaGnarArmor'));
    h.stats.magicResist += Math.round(frozenCalculation(h,'P','TotalMegaGnarMR'));
    h.stats.attackDamage += Math.round(frozenCalculation(h,'P','TotalMegaGnarAD'));
  },
  attack(w,h,u) { if (h.lolRules) gainRage(h,w.tick,rageRate(h)*(u.type === 'hero' ? 20 : 5)); },
  hit(w,h,u,token) {
    if (!h.lolRules) return;
    if (token.slot !== 'Q') return;
    if (!h.form) {
      const rank = h.skills.Q.rank;
      slow(w,u,Math.round(10000*frozenValue(h,'Q','SlowAmount',rank)),Math.round(20*frozenValue(h,'Q','SlowDuration',rank)),h);
    }
    if (boomerangHits.has(token)) return;
    boomerangHits.add(token);
    gainRage(h,w.tick,rageRate(h)*(u.type === 'hero' ? 10 : 5));
  },
  markProc(w,h,_u,markId) {
    if (!h.lolRules || h.form || markId !== 'hyper') return;
    const bps = Math.round(100*frozenValue(h,'R','RHyperMovementSpeedPercent',h.skills.R.rank));
    const duration = Math.round(20*frozenValue(h,'W','MiniHasteDuration',h.skills.W.rank));
    h.fastBps = Math.max(h.fast > w.tick ? h.fastBps : 0, bps);
    h.fast = Math.max(h.fast, w.tick + duration);
    const until = w.tick + duration;
    for (let elapsed = 5; elapsed < duration; elapsed += 5) w.later(elapsed, () => {
      if (h.fast === until && h.fastBps <= bps) h.fastBps = Math.round(bps * (duration - elapsed) / duration);
    });
  },
  primitive({w,h,p,token,aim,origin,rank}) {
    if (!h.lolRules) return;
    if (token.slot === 'Q' && p.id === 'P02') {
      const refund = Math.round(h.skills.Q.cooldownTicks * frozenValue(h,'Q','MiniCDRefund',rank));
      const outbound = w.skills.launch(h,p,aim,rank,token);
      const turn = (at: Vec2) => {
        const back = w.skills.launch(h,p,h.position,rank,token,frozenValue(h,'Q','MiniReturnRange',rank),undefined,at);
        back.seen = outbound.seen;
        back.impactPower = () => back.seen.size > 1 ? frozenValue(h,'Q','MiniSubsequentMult',rank) : 1;
        back.onTravel = (a,b) => {
          if (h.hp && segmentDistance2(h.position,a,b) <= (h.radius + p.width/2) ** 2) {
            h.skills.Q.cooldownTicks = Math.max(0,h.skills.Q.cooldownTicks - refund);
            w.skills.removeMissile(back);
          }
        };
      };
      outbound.onContact = (u,at) => {
        if (u.type === 'ward') { outbound.seen.delete(u.index); return 'pierce'; }
        w.skills.hit(h,u,p.damage,rank,token);
        turn(at);
        return 'stop';
      };
      outbound.onRangeEnd = turn;
      return true;
    }
    if (token.slot === 'Q' && p.id === 'P01') {
      const rock = w.skills.launch(h,p,aim,rank,token);
      const refund = Math.round(h.skills.Q.cooldownTicks * frozenValue(h,'Q','MegaCDRefund',rank));
      const land = (at: Vec2) => {
        for (const u of w.enemiesIn(h,at,frozenValue(h,'Q','MegaAoERadius',rank))) {
          if (w.skills.hit(h,u,p.damage,rank,token))
            slow(w,u,Math.round(10000*frozenValue(h,'Q','MegaSlowAmount',rank)),Math.round(20*frozenValue(h,'Q','MegaSlowDuration',rank)),h);
        }
        if (!h.hp) return;
        const until = w.tick + Math.round(20*frozenValue(h,'Q','MegaBoulderLifetime',rank));
        h.stacks.boulderUntil = until;
        const pickup = () => {
          if (!h.hp || h.stacks.boulderUntil !== until) return;
          if (distance2(h.position,at) <= frozenValue(h,'Q','MegaPickupAndLolipopRadius',rank) ** 2)
            h.skills.Q.cooldownTicks = Math.max(0,h.skills.Q.cooldownTicks - refund);
          else if (w.tick < until) { w.later(1,pickup); return; }
          delete h.stacks.boulderUntil;
        };
        pickup();
      };
      rock.onContact = (u,at) => {
        if (u.type === 'ward') return 'pierce';
        land(at);
        return 'stop';
      };
      rock.onRangeEnd = land;
      return true;
    }
    if (token.slot === 'E' && p.id === 'P04') {
      if (h.dash?.token !== token) return true;
      const start = { ...origin }, mega = !!h.form;
      h.dash.end = w.nav.landing(start,distance2(start,aim) > p.range ** 2 ? toward(start,aim,p.range) : aim,true);
      h.dash.landing = () => {
        const strength = Math.round(-10000*frozenValue(h,'E','MoveSpeedMod',rank));
        const duration = Math.round(20*frozenValue(h,'E','SlowDuration',rank));
        if (mega) {
          for (const u of w.enemiesIn(h,h.position,p.radius)) {
            if (w.skills.hit(h,u,p.damage,rank,token) && distance2(h.position,u.position) <= frozenValue(h,'E','MegaSlowAoE',rank) ** 2)
              slow(w,u,strength,duration,h);
          }
          return;
        }
        const unit = w.space.nearest(h.position,p.radius,u => u !== h &&
          (u.type === 'hero' || u.type === 'minion' || u.type === 'monster') && !w.untargetableFrom(u,h));
        if (!unit) return;
        if (unit.side !== h.side && w.skills.hit(h,unit,p.damage,rank,token)) slow(w,unit,strength,duration,h);
        if (h.hp && distance2(start,h.position) > 0) {
          const end = toward(h.position,start,-frozenValue(h,'E','MiniBounceRange',rank));
          h.dash = { end:w.nav.landing(h.position,end,true), remaining:6, through:true, hit:new Set(), rank, token };
        }
      };
      return true;
    }
    if (token.slot === 'R' && p.id === 'P25') {
      // Movement during windup must not rotate the chosen throw direction.
      const from = token.origin ?? origin;
      const angle = h.heading * Math.PI / 180;
      const length = Math.sqrt(distance2(from,aim));
      const dx = length ? (aim.x-from.x)/length : Math.sin(angle);
      const dy = length ? (aim.y-from.y)/length : -Math.cos(angle);
      const duration = Math.round(20*frozenValue(h,'R','RCCDuration',rank));
      const slam = {...p,wallSlamStunTicks:duration};
      const strength = Math.round(100*frozenValue(h,'R','RSlowPercent',rank));
      for (const victim of w.enemiesIn(h,h.position,p.radius)) {
        if (!w.skills.hit(h,victim,p.damage,rank,token)) continue;
        const end = point(victim.position.x+p.knockbackDistance*dx, victim.position.y+p.knockbackDistance*dy);
        const move = forceMove(w,h,victim,end,p.knockbackTicks,slam,rank);
        if (move) move.onLand = () => slow(w,victim,strength,duration,h);
      }
      return true;
    }
    if (token.slot !== 'W' || p.id !== 'P02') return;
    const geometry = {shape:'line' as const,range:p.range,width:p.width};
    for (const u of w.enemiesIn(h,origin,p.range+Math.ceil(p.width/2))) {
      if (insideStage(geometry,origin,aim,u) && w.skills.hit(h,u,p.damage,rank,token))
        hardControl(w,h,u,'stun',Math.round(20*frozenValue(h,'W','MegaStunDuration',rank)));
    }
    return true;
  },
  tick(w,h) {
    if (!h.lolRules) return;
    if (h.stacks.hopAsUntil && w.tick >= h.stacks.hopAsUntil) {
      delete h.stacks.hopAsBps; delete h.stacks.hopAsUntil;
      refresh(h,w.tick);
    }
    if (h.form) { h.mana = Math.ceil(100*(h.form.until-w.tick)/megaTicks); return; }
    if (h.stacks.megaEnds) {
      h.mana = 0; h.stacks.rageFraction = 0;
      h.stacks.tiredUntil = w.tick + Math.round(20*frozenValue(h,'P','TiredDuration'));
      h.attackMarks = miniMarks.get(h); delete h.stacks.megaEnds;
    }
    if ((h.stacks.tiredUntil ?? 0) > w.tick) return;
    if (h.mana < 100 && w.tick-h.lastCombat > 260 && w.tick % 10 === 0) h.mana = Math.max(0,h.mana-1);
    if (w.tick-h.lastCombat <= 40) gainRage(h,w.tick,rageRate(h));
    if (h.mana >= 100 && !h.alternateKit) { prepareMega(h); h.stacks.transformAt = w.tick+leadTicks; }
    if (h.stacks.transformAt && w.tick >= h.stacks.transformAt) transform(w,h);
  },
  death(_w,h) {
    if (!h.lolRules) return;
    h.alternateKit = undefined; h.attackMarks = miniMarks.get(h);
    delete h.stacks.megaEnds; delete h.stacks.transformAt; delete h.stacks.rageFraction; delete h.stacks.boulderUntil;
    delete h.stacks.hopAsBps; delete h.stacks.hopAsUntil;
  },
};
