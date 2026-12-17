import { freezeData } from '@arena/protocol';
import type { CastToken, Hero } from '../entities.js';
import { refresh } from '../entities.js';
import { frozenCalculation, frozenValue } from '../frozen-numbers.js';
import { insideStage } from '../advanced.js';
import { forceMove } from '../displacement.js';
import { point } from '../navigation.js';
import { slow } from '../combat.js';
import { hardControl } from '../s16-mechanics.js';
import type { RiftWorld } from '../world.js';
import type { ChampionHooks } from './types.js';

const megaTicks = 300;
const leadTicks = 80;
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
  h.alternateKit = freezeData({ ...kit,
    Q: { ...kit.Q, primitives:[{ range:line.range,radius:0,width:line.width,angleDeg:0,projectileSpeed:line.projectileSpeed,
      castDelayTicks:line.castDelayTicks,canPierceTerrain:line.canPierceTerrain,id:'P01',kind:'LINEAR_BLOCKABLE_SHOT',blockedByMinions:true,
      damage:damage(ranked('Q','MegaBaseDamage'),15000) }] },
    W: { ...kit.W, targeting:'direction', castRangeByRank:[range,range,range,range,range],
      primitives:[{ ...line, range, width, castDelayTicks:12, damage:damage(ranked('W','MegaBaseDamage'),10000) }] },
    E: { ...kit.E, primitives:kit.E.primitives.map(p => p.id === 'P04' ? { ...p, radius:frozenValue(h,'E','MegaDamageAoE',1),
      damage:damage(ranked('E','MegaDamage'),0,Math.round(10000*frozenValue(h,'E','MegaTotalDamageHPRatio',1))) } : p) },
  });
}

function transform(w: RiftWorld, h: Hero) {
  const until = w.tick + megaTicks;
  const line = h.spec.kit.Q.primitives[0]!;
  h.form = { until, slot:null, p:{ range:0,radius:0,width:0,angleDeg:0,projectileSpeed:0,castDelayTicks:0,
    blockedByMinions:false,canPierceTerrain:line.canPierceTerrain,id:'P28',kind:'TRANSFORM_BUFF_STATE',formId:'mega_gnar',durationTicks:megaTicks,attackRange:175 } };
  delete h.attackMarks;
  delete h.stacks.transformAt;
  h.stacks.megaEnds = until;
  refresh(h,w.tick);
  w.emit({kind:'transform',tick:w.tick,seatId:h.seatId,position:h.position,formId:'mega_gnar',active:true});
}

export const gnar: ChampionHooks = {
  managesFury:true,
  init(_w,h) { miniMarks.set(h,h.attackMarks); },
  canCast(_w,h,slot) { return !h.lolRules || slot !== 'R' || !!h.alternateKit; },
  cast(w,h,slot,_target,token) {
    if (!h.lolRules) return;
    if (h.alternateKit && !h.form) transform(w,h);
    if (slot !== 'Q' || !h.form) return;
    const boulder = h.alternateKit?.Q.primitives.find(p => p.id === 'P01');
    if (!boulder) return;
    const rank = h.skills.Q.rank;
    token.onImpact = target => {
      delete token.onImpact;
      const radius = frozenValue(h,'Q','MegaAoERadius',rank);
      const strength = Math.round(10000*frozenValue(h,'Q','MegaSlowAmount',rank));
      const duration = Math.round(20*frozenValue(h,'Q','MegaSlowDuration',rank));
      slow(w,target,strength,duration,h);
      for (const other of w.enemiesIn(h,target.position,radius)) {
        if (other !== target && w.skills.hit(h,other,boulder.damage,rank,token)) slow(w,other,strength,duration,h);
      }
    };
  },
  stats(h) {
    if (!h.lolRules) return;
    if (!h.form) {
      if (h.stacks.megaEnds && h.hp) h.hp = Math.max(1,Math.round(h.hp*h.stats.health/h.maxHp));
      return;
    }
    h.stats.health += Math.round(frozenCalculation(h,'P','TotalMegaGnarHealth'));
    h.stats.armor += Math.round(frozenCalculation(h,'P','TotalMegaGnarArmor'));
    h.stats.magicResist += Math.round(frozenCalculation(h,'P','TotalMegaGnarMR'));
    h.stats.attackDamage += Math.round(frozenCalculation(h,'P','TotalMegaGnarAD'));
  },
  attack(w,h,u) { if (h.lolRules) gainRage(h,w.tick,rageRate(h)*(u.type === 'hero' ? 20 : 5)); },
  hit(w,h,u,token) {
    if (!h.lolRules || token.slot !== 'Q' || boomerangHits.has(token)) return;
    boomerangHits.add(token);
    gainRage(h,w.tick,rageRate(h)*(u.type === 'hero' ? 10 : 5));
  },
  primitive({w,h,p,token,aim,origin,rank}) {
    if (h.lolRules && token.slot === 'R' && p.id === 'P25') {
      const dx = aim.x-origin.x, dy = aim.y-origin.y, length = Math.hypot(dx,dy) || 1;
      const duration = Math.round(20*frozenValue(h,'R','RCCDuration',rank));
      const slam = {...p,wallSlamStunTicks:duration};
      const strength = Math.round(100*frozenValue(h,'R','RSlowPercent',rank));
      for (const victim of w.enemiesIn(h,h.position,p.radius)) {
        if (!w.skills.hit(h,victim,p.damage,rank,token)) continue;
        const end = point(victim.position.x+p.knockbackDistance*dx/length, victim.position.y+p.knockbackDistance*dy/length);
        forceMove(w,h,victim,end,p.knockbackTicks,slam,rank);
        const move = victim.forcedMove;
        w.later(8, () => { if (victim.hp && !move?.hitWall) slow(w,victim,strength,duration,h); });
      }
      return true;
    }
    if (!h.lolRules || token.slot !== 'W' || p.id !== 'P02') return;
    const geometry = {shape:'line' as const,range:p.range,width:p.width};
    for (const u of w.enemiesIn(h,origin,p.range+Math.ceil(p.width/2))) {
      if (insideStage(geometry,origin,aim,u) && w.skills.hit(h,u,p.damage,rank,token))
        hardControl(w,h,u,'stun',Math.round(20*frozenValue(h,'W','MegaStunDuration',rank)));
    }
    return true;
  },
  tick(w,h) {
    if (!h.lolRules) return;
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
    delete h.stacks.megaEnds; delete h.stacks.transformAt; delete h.stacks.rageFraction;
  },
};
