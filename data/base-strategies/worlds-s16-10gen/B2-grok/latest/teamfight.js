const preferences = require('./priorities');
const dist = (a,b) => Math.hypot(b.x-a.x,b.y-a.y);
const clip = n => Math.round(Math.max(0,Math.min(16000,n)));
function offset(a,b,length) {
  const d = dist(a,b) || 1;
  return {x:clip(a.x+(b.x-a.x)*length/d),y:clip(a.y+(b.y-a.y)*length/d)};
}
function hitsLine(origin, direction, target, range, width) {
  const len = Math.hypot(direction.x,direction.y);
  if (!len) return false;
  const dx = target.x-origin.x, dy = target.y-origin.y, along = (dx*direction.x+dy*direction.y)/len;
  return along >= 0 && along <= range && Math.abs(dx*direction.y-dy*direction.x)/len <= width;
}
module.exports = (ctx,action,order,mem) => {
  const h = ctx.self, here = h.position, sense = ctx.sense, kit = ctx.myHeroSpec, tick = ctx.tick;
  const safe = p => order.safeLanding?.(p) ?? !sense.structures.some(t => t.kind==='turret' && t.hp>0 && t.side!==order.side && dist(p,t.position)<=850);
  const foes = sense.visibleEnemies.filter(e => e.hp > 0 && !order.protectedFoe?.(e));
  const engage = foes.filter(e => safe(e.position));
  const enemy = order.hold ? undefined : engage.find(e => e.id === order.request?.targetId && dist(here,e.position) <= 1400) ||
    engage.find(e => e.id === order.focus?.id && dist(here,e.position) <= 1400) ||
    engage.filter(e => dist(here,e.position) <= 1650).reduce((best,e) => !best || dist(here,e.position) < dist(here,best.position) ? e : best, undefined);
  const ally = ctx.allies.filter(a => a.hp > 0 && a.hp < a.maxHp*0.5)
    .sort((a,b) => a.hp/a.maxHp-b.hp/b.maxHp).find(a => dist(here,a.position) <= 1100);
  const companion = kind => sense.companions?.find(c => c.owner === h.seatId && c.kind === kind &&
    (c.expiresTick === undefined || c.expiresTick > tick));
  const primitive = (slot,id) => kit[slot].primitives.find(p => p.id === id);
  const recast = slot => h.skills[slot].recastUntil > tick;
  function ready(slot) {
    const s = h.skills[slot];
    if (!s.rank) return false;
    if (recast(slot)) return true;
    if (s.charges === 0 || s.cooldownTicks) return false;
    if (s.activeUntil > tick && (primitive(slot,'P28')?.durationTicks || primitive(slot,'P29'))) return false;
    const available = h.resourceType === 'ammo' ? h.mana : h.resource ?? h.mana;
    return h.resourceType === 'none' || available >= (kit[slot].manaCostByRank[s.rank-1] || 0);
  }
  function stage(slot) {
    const p = primitive(slot,'P24');
    return p && p.stages[(h.skills[slot].stage || 0) % p.stages.length];
  }
  function reach(slot) {
    const shape = stage(slot)?.geometry;
    if (shape) return shape.range || (shape.forwardOffset || 0) + shape.radius;
    return Math.max(...kit[slot].primitives.map(p => p.range || p.dashDistance || p.radius || 0));
  }
  function cast(slot,target,point = target?.position,range = reach(slot),origin = here,instant = false) {
    if (target?.seatId && target.seatId[0]!==h.seatId[0] && order.protectedFoe?.(target)) return false;
    if (!ready(slot) || (instant && action.instantCast) || (point && dist(origin,point) > range)) return false;
    // Spells and AA share the focus target — never lock skills behind a leftover camp AA.
    if (!instant && action.cast?.slot === 'AA' && order.obj && action.cast.targetUnitId === order.obj.id && target && target.id !== order.obj.id)
      delete action.cast;
    const commits = primitive(slot,'P07') || primitive(slot,'P20') || primitive(slot,'P26') ||
      (recast(slot) && (primitive(slot,'P23')?.followup.kind === 'dash_to_mark' ||
        slot === 'Q' && (h.championId === 'lee_sin' || h.championId === 'thresh'))) ||
      (slot === 'R' && (h.championId === 'pyke' || h.championId === 'yasuo')) ||
      (slot === 'W' && h.championId === 'lee_sin');
    if (commits && (order.hold || point && !safe(point) || target && !safe(target.position))) return false;
    action[instant ? 'instantCast' : 'cast'] = {slot,...(target && {targetUnitId:target.id}),...(point && {targetPos:point})};
    if (primitive(slot,'P11')) mem.channel = {slot,tick,targetId:target?.id,point};
    if (!recast(slot) && primitive(slot,'P23')) {
      mem[slot+'Target'] = target?.id;
      mem[slot+'Point'] = point || here;
      mem[slot+'Origin'] = here;
    }
    return true;
  }
  function shot(slot,target = enemy) {
    if (!target || !ready(slot)) return false;
    const p = kit[slot].primitives[0];
    const point = p.projectileSpeed ? ctx.math.predictIntercept(here,target.position,target.velocity,p.projectileSpeed) : null;
    const aim = point || target.position;
    if (p.blockedByMinions && ctx.math.isBlockedByMinion(here,aim,p.width)) return false;
    return cast(slot,target,aim);
  }
  function aa(target = enemy) {
    if (!target || target.seatId && order.protectedFoe?.(target) || h.attackWindupTicks || h.attackCooldownTicks || (h.resourceType === 'ammo' && !h.resource) ||
        dist(here,target.position) > h.stats.attackRange+43) return false;
    action.cast = {slot:'AA',targetUnitId:target.id};
    action.move = {mode:'stop'};
    return true;
  }
  const mark = (target,pattern,id) => Math.max(0,...Object.entries(target?.marks || {}).map(([key,m]) =>
    m.sourceSeat === h.seatId && m.expiresTick > tick && (key === id || pattern?.test(key)) ? m.stacks : 0));
  function cluster(radius,range) {
    let center, count = 1;
    for (let i=0;i<foes.length;i++) for (let j=i;j<foes.length;j++) {
      const a = foes[i], b = foes[j];
      if (dist(a.position,b.position) > radius*2) continue;
      const p = {x:Math.round((a.position.x+b.position.x)/2),y:Math.round((a.position.y+b.position.y)/2)};
      if (dist(here,p) > range || !safe(p)) continue;
      const hits = foes.filter(e => dist(e.position,p) <= radius).length;
      if (hits > count) { count = hits; center = p; }
    }
    return center;
  }
  function incoming() {
    return sense.activeSkillshots.find(s => s.side !== order.side && s.ticksToExpire > 0 &&
      s.geometry.shape === 'line' && hitsLine(s.position,s.velocity.x || s.velocity.y ? s.velocity : s.geometry.direction,
        here,s.geometry.range,s.geometry.width/2+45));
  }
  const executes = (slot,target) => ready(slot) && (primitive(slot,'P15') ? ctx.math.canExecute(slot,target.id) :
    ctx.math.estimateDamage(slot,target.id) >= target.hp+target.shield);
  function wallBehind(target,slam,origin = here) {
    const gap = dist(origin,target.position);
    for (let step=48;step<slam.knockbackDistance+48;step+=48) {
      if (!ctx.nav.isWalkable(offset(origin,target.position,gap+Math.min(step,slam.knockbackDistance)))) return true;
    }
    return false;
  }
  function use(slot,target = enemy) {
    if (!ready(slot)) return false;
    const follow = primitive(slot,'P23');
    if (recast(slot) && follow?.followup.kind === 'swap') {
      const anchor = follow.followup.anchor === 'cast_origin' ? mem[slot+'Origin'] :
        companion(primitive(slot,'P27')?.companionKind || 'shadow')?.position;
      return h.hp < h.maxHp*0.4 && anchor && safe(anchor) && foes.every(e => dist(anchor,e.position) > dist(here,e.position)) &&
        cast(slot,undefined,anchor,Infinity);
    }
    if (recast(slot) && follow?.followup.kind === 'detonate') {
      const point = mem[slot+'Point'];
      return point && foes.some(e => dist(point,e.position) <= follow.followup.radius) && cast(slot,undefined,point,Infinity);
    }
    if (primitive(slot,'P26')) return engage.some(e => e.airborneTicks > 0 && cast(slot,e));
    if (primitive(slot,'P09')) {
      const missile = incoming();
      return missile && cast(slot,undefined,offset(here,missile.position,80),Infinity);
    }
    const global = primitive(slot,'P16');
    if (global?.effect.kind === 'ally_arrival') {
      const fight = ctx.allies.find(a => a.hp && a.hp < a.maxHp*0.8 && foes.some(e => dist(a.position,e.position) <= global.radius+150));
      return fight && cast(slot,fight);
    }
    if (global?.effect.kind === 'beam') {
      const assist = foes.find(e => dist(here,e.position) <= global.range &&
        (executes(slot,e) || ctx.allies.some(a => a.hp && dist(a.position,e.position) <= a.stats.attackRange+150)));
      if (assist && shot(slot,assist)) return true;
    }
    if (primitive(slot,'P17')) return ally && cast(slot,ally);
    if (!target) return false;
    if (recast(slot) && follow?.followup.kind === 'dash_to_mark') {
      const marked = engage.find(e => mark(e,null,h.championId+'_'+slot.toLowerCase())) ||
        engage.find(e => !e.marks && e.id === mem[slot+'Target']);
      return marked && cast(slot,marked,marked.position,Infinity);
    }
    if (primitive(slot,'P15')) return foes.some(e => dist(here,e.position) <= reach(slot) && executes(slot,e) && cast(slot,e));
    const charge = primitive(slot,'P20');
    if (charge) return cast(slot,target,cluster(charge.radius,charge.range) || target.position);
    const pull = primitive(slot,'P21');
    if (pull) {
      if (pull.center === 'point') return cast(slot,target,cluster(pull.radius,pull.range) || target.position);
      const center = pull.center === 'companion' ? companion('orb')?.position || here : here;
      return foes.some(e => dist(center,e.position) <= pull.radius) && cast(slot,undefined,center,0,center);
    }
    const delayed = primitive(slot,'P30');
    if (delayed) return !mark(target,null,delayed.markId) && cast(slot,target);
    const stacks = primitive(slot,'P22');
    if (stacks) {
      const range = reach(slot) || h.stats.attackRange+43;
      const marked = engage.filter(e => dist(here,e.position) <= range)
        .sort((a,b) => mark(b,null,stacks.markId)-mark(a,null,stacks.markId))[0];
      return marked && cast(slot,marked,marked.position,range);
    }
    const slam = primitive(slot,'P25');
    if (slam) return dist(here,target.position) <= reach(slot) && (slam.pathKnockupTicks ||
      dist(here,target.position) < h.stats.attackRange*0.65 || wallBehind(target,slam)) && cast(slot,target);
    if (primitive(slot,'P29') || kit[slot].resetsAutoAttack) {
      if (!h.attackCooldownTicks || h.attackWindupTicks || dist(here,target.position) > h.stats.attackRange+80) return false;
      return cast(slot,target,target.position,h.stats.attackRange+80,here,true);
    }
    const form = primitive(slot,'P28'), gap = dist(here,target.position);
    if (form) {
      if (!form.durationTicks && form.attackRange) {
        const active = h.transformedUntil > tick;
        const alternate = active ? mem.baseRange : form.attackRange;
        if (!alternate) return false;
        const switchRange = alternate > h.stats.attackRange ? gap > h.stats.attackRange+40 && gap < alternate+200 : gap < alternate+60;
        if (!switchRange) return false;
        if (!active) mem.baseRange = h.stats.attackRange;
        return cast(slot);
      }
      return !(h.transformedUntil > tick) && gap <= (form.attackRange || Math.max(h.stats.attackRange+180,700)) && cast(slot);
    }
    const pet = primitive(slot,'P27');
    if (pet) {
      const owned = companion(pet.companionKind);
      if (pet.command.kind === 'recall') return owned && gap < 430 && dist(owned.position,here) > 400 && cast(slot);
      if (pet.command.kind === 'swap') return owned && safe(owned.position) && dist(owned.position,target.position)+150 < gap && cast(slot);
      if (pet.command.kind === 'attach') return cast(slot,pet.command.target === 'ally' ? ally || h : h);
      if (pet.command.kind === 'spawn' && owned && dist(owned.position,target.position) < 120) return false;
      return cast(slot,target);
    }
    const dash = primitive(slot,'P07');
    if (dash) {
      const dmg = dash.damage || {};
      const harmful = dmg.base > 0 || dmg.perRank > 0 || dmg.attackDamageBps > 0 || dmg.bonusAttackDamageBps > 0 || dmg.abilityPowerBps > 0 ||
        dmg.baseByRank?.some(v => v > 0);
      if (!harmful) {
        const reachDash = dash.dashDistance || dash.range || 400;
        const flee = h.hp < h.maxHp*0.32 && order.enemiesNear > order.alliesNear;
        const chase = target && order.alliesNear >= order.enemiesNear && h.hp > h.maxHp*0.28 &&
          gap > h.stats.attackRange+50 && gap <= reachDash+40 &&
          (target.hp < target.maxHp*0.55 || order.request || order.contestedPit);
        if (tick - (mem.dashAt || 0) < 20) return false;
        if (flee) {
          const away = offset(here, target.position, -reachDash);
          mem.dashAt = tick;
          return safe(away) && cast(slot, undefined, away);
        }
        if (!chase) return false;
        mem.dashAt = tick;
        return cast(slot, target, target.position);
      }
    }
    if (kit[slot].targeting === 'self' && !reach(slot)) return gap <= h.stats.attackRange+160 && cast(slot);
    return shot(slot,target);
  }
  function sequence(orderSlots,allowed,target = enemy) {
    const choices = allowed ? orderSlots.filter(slot => allowed.includes(slot)) : preferences[h.championId] || orderSlots;
    return choices.some(slot => (recast(slot) || h.skills[slot].stage > 0) && use(slot,target)) ||
      choices.some(slot => use(slot,target));
  }
  return {ctx,h,here,tick,kit,sense,action,mem,foes,enemy,ally,companion,primitive,recast,ready,stage,reach,
    cast,shot,aa,mark,cluster,incoming,executes,use,sequence,dist,offset,hitsLine,safe,wallBehind};
};
module.exports.channel = (ctx,action,order,mem) => {
  const h = ctx.self, previous = mem.channel;
  const slot = ['Q','W','E','R'].find(k => h.skills[k].charging ||
    (k === previous?.slot && h.skills[k].charging === undefined));
  if (!slot) { delete mem.channel; return false; }
  const p = ctx.myHeroSpec[slot].primitives.find(part => part.id === 'P11');
  if (previous?.slot !== slot) mem.channel = {slot,tick:ctx.tick};
  const elapsed = h.skills[slot].chargeTicks ?? ctx.tick-mem.channel.tick;
  if (!p || (h.skills[slot].charging === undefined && elapsed > p.maxChargeTicks)) {
    delete mem.channel; return false;
  }
  if (elapsed >= p.minChargeTicks) {
    const fraction = Math.min(1,(elapsed-p.minChargeTicks)/Math.max(1,p.maxChargeTicks-p.minChargeTicks));
    const reach = p.minRange+Math.round((p.range-p.minRange)*fraction);
    const foes = ctx.sense.visibleEnemies.filter(e => e.hp > 0 && !order.protectedFoe?.(e));
    const choices = [foes.find(e => e.id === previous?.targetId),order.focus,...foes,order.target].filter(t => t?.hp > 0 && !(t.seatId && order.protectedFoe?.(t)));
    const target = choices.find(t => dist(h.position,t.position) <= reach) || choices[0];
    const releaseNow = elapsed >= p.maxChargeTicks-1;
    const aim = target?.position || previous?.point || (releaseNow && (order.anchor || h.position));
    if (aim && (dist(h.position,aim) <= reach || releaseNow)) {
      action.cast = {slot,targetPos:aim,...(target && {targetUnitId:target.id})};
      delete mem.channel;
    }
  }
  return true;
};
module.exports.walk = (f,target) => {
  if (!target || f.action.cast?.slot === 'AA') return;
  if (f.h.attackWindupTicks) { f.action.move = {mode:'stop'}; return; }
  const gap = f.dist(f.here,target.position), range = f.h.stats.attackRange;
  // AA ready but out of range: keep closing instead of freezing.
  const needClose = gap > range + 43;
  if (!f.h.attackCooldownTicks && !needClose) return;
  const chase = target.hp < target.maxHp*0.4 && gap <= 1100 && f.safe(target.position);
  if (range >= 400 && gap < range-40 && f.safe(f.offset(f.here,target.position,-Math.max(12,f.h.stats.moveSpeed/10))) && !chase && f.h.attackCooldownTicks)
    f.action.move = {mode:'step_dir',dir:{x:f.here.x-target.position.x,y:f.here.y-target.position.y}};
  else if (needClose && (chase || gap <= Math.max(900,range+350) || !f.h.attackCooldownTicks) && f.safe(target.position))
    f.action.move = {mode:'path_to',target:target.position};
};