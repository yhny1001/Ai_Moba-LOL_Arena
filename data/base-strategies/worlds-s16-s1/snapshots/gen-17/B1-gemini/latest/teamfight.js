const {max, min, round, hypot} = Math;
const preferences = require('./priorities');
const dist = (a,b) => hypot(b.x-a.x,b.y-a.y);
const clip = n => round(max(0,min(16000,n)));
function offset(a,b,length) {
  const d = dist(a,b) || 1;
  return {x:clip(a.x+(b.x-a.x)*length/d),y:clip(a.y+(b.y-a.y)*length/d)};
}
function hitsLine(origin, direction, target, range, width) {
  const len = hypot(direction.x,direction.y);
  if (!len) return false;
  const dx = target.x-origin.x, dy = target.y-origin.y, along = (dx*direction.x+dy*direction.y)/len;
  return along >= 0 && along <= range && Math.abs(dx*direction.y-dy*direction.x)/len <= width;
}
function threatens(shot,side,point,ticks) {
  if (shot.side === side || shot.ticksToExpire <= 0 || ['P09','P17','P18'].includes(shot.primitiveId)) return false;
  const g = shot.geometry;
  if (g.shape === 'line') {
    if (shot.primitiveId === 'P01' && g.width === 18) return false;
    const speed = hypot(shot.velocity.x,shot.velocity.y);
    if (speed) return hitsLine(shot.position,shot.velocity,point,
      min(g.range,speed*min(ticks,shot.ticksToExpire))+43,g.width/2+43);
    return shot.ticksToImpact <= ticks && hitsLine(g.origin,g.direction,point,g.range,g.width/2+43);
  }
  if (shot.ticksToImpact > ticks) return false;
  if (g.shape === 'circle' || g.shape === 'ring') {
    const d = dist(point,g.center);
    return d <= g.radius+43 && (g.shape !== 'ring' || d+43 >= g.innerRadius);
  }
  if (g.shape === 'cone') {
    const dx = point.x-g.origin.x, dy = point.y-g.origin.y, r = hypot(dx,dy);
    const len = hypot(g.direction.x,g.direction.y);
    return r <= g.radius+43 && (r <= 43 || len && (dx*g.direction.x+dy*g.direction.y)/(r*len) >=
      Math.cos(min(Math.PI,g.angleDeg*Math.PI/360+Math.asin(min(1,43/r)))));
  }
  return false;
}
module.exports = (ctx,action,order,mem) => {
  const h = ctx.self, here = h.position, sense = ctx.sense, kit = ctx.myHeroSpec, tick = ctx.tick;
  const gapTo = unit => dist(here,unit.position);
  const ar = h.stats.attackRange;
  const {championId:cid,lolRules} = h;
  const safe = p => order.safeLanding?.(p) ?? !sense.structures.some(t => t.kind==='turret' && t.hp>0 && t.side!==order.side && dist(p,t.position)<=850);
  const idOf = u => typeof u === 'string' ? u : (u?.targetId || u?.unitId || u?.id);
  const stasisOf = u => { const id = idOf(u); return typeof id === 'string' && id ? (ctx.tactics?.stasisTicks?.(id) || 0) : 0; };
  const ccLockOf = u => { const id = idOf(u); return typeof id === 'string' && id ? (ctx.tactics?.ccLockTicks?.(id) || 0) : 0; };
  const foes = sense.visibleEnemies.filter(e => e.hp > 0 && !order.protectedFoe?.(e) && (!order.contestedPit || e.id === order.focus?.id));
  const engage = foes.filter(e => safe(e.position));
  const companion = kind => sense.companions?.find(c => c.owner === h.seatId && c.kind === kind && !c.variant &&
    (c.expiresTick === undefined || c.expiresTick > tick)) ||
    sense.companions?.find(c => c.owner === h.seatId && c.kind === kind &&
    (c.expiresTick === undefined || c.expiresTick > tick));
  const primitive = (slot,id) => kit[slot].primitives.find(p => p.id === id);
  const mark = (target,pattern,id) => {
    const ownMax = max(0,...Object.entries(target?.marks || {}).map(([key,m]) =>
      m.sourceSeat === h.seatId && m.expiresTick > tick && (key === id || pattern?.test(key)) ? m.stacks : 0));
    const tid = idOf(target);
    const raw = typeof tid === 'string' && tid ? ctx.tactics?.alliedMarksOn?.(tid) : null;
    let alliedMax = 0;
    if (Array.isArray(raw)) {
      for (const m of raw) {
        const k = m?.key || m?.markId || m?.id || '';
        if (m && (m.expiresTick === undefined || m.expiresTick > tick) && (k === id || pattern?.test(k)))
          alliedMax = max(alliedMax, m.stacks || 1);
      }
    } else if (raw && typeof raw === 'object') {
      for (const [k,m] of Object.entries(raw)) {
        if (m && (m.expiresTick === undefined || m.expiresTick > tick) && (k === id || pattern?.test(k)))
          alliedMax = max(alliedMax, m.stacks || 1);
      }
    }
    return max(ownMax, alliedMax);
  };
  const inRecast = slot => h.skills[slot].recastUntil > tick;
  const recast = slot => inRecast(slot) && !(h.skills[slot].recastReadyAt > tick);
  const recent = mem.proposalTick === tick-1 && ctx.acceptedCasts;
  const style = ctx.playbook?.teamfightStyle;
  const prio = new Set(ctx.playbook?.priorityTargets || []);
  const combo = ctx.tactics?.findComboWindows?.() || {};
  const crossMapIds = new Set((combo.crossMapTargets || []).map(idOf).filter(Boolean));
  const skillReach = max(0, ...['Q','W','E','R'].filter(ready).map(reach));
  const candRadius = e => max(1650, skillReach, crossMapIds.has(e.id) || crossMapIds.has(e.seatId) ? 6000 : 0);
  const backlineAllies = ctx.allies.filter(a => a.hp > 0 && (a.stats?.attackRange || 0) >= 400);
  const isBackline = e => {
    const spec = typeof e.championId === 'string' && e.championId ? ctx.tactics?.heroSpec?.(e.championId) : null;
    return (e.attackRange || 0) >= 400 || Boolean(spec && !['Tank','Fighter'].includes(spec.class));
  };
  const resolveAlly = x => typeof x === 'string' ? ctx.allies.find(a => a.id === x || a.seatId === x) :
    (x?.hp !== undefined ? x : ctx.allies.find(a => a.id === (x?.unitId || x?.id || x?.allyId) || a.seatId === (x?.seatId || x?.allySeat)));
  const peelTactic = (order.request?.tactic || ctx.comms?.activeContract?.request?.tactic) === 'PEEL_CARRY';
  const hurtCarries = peelTactic ? [
    ...(combo.tradingCarries || []).map(resolveAlly),
    ...backlineAllies,
  ].filter(a => a && a.hp > 0 && a.hp < a.maxHp * 0.75) : [];
  const scoreFoe = e => {
    let s = -gapTo(e);
    if (prio.has(e.seatId) || prio.has(e.championId)) s += 500;
    if (ccLockOf(e) >= 6) s += 260;
    if (crossMapIds.has(e.id) || crossMapIds.has(e.seatId)) s += 350;
    if (style === 'dive_backline' && isBackline(e)) s += 420;
    else if (style === 'front_to_back' && backlineAllies.some(a => dist(a.position,e.position) <= max(650,(e.attackRange || 175)+250)))
      s += prio.has(e.seatId) || prio.has(e.championId) ? 450 : 320;
    else if (style === 'poke_and_disengage' && gapTo(e) >= ar+200)
      s += 220 + (1 - e.hp / max(1, e.maxHp)) * 280;
    if (hurtCarries.length && hurtCarries.some(a => dist(a.position,e.position) <= max(650,(e.attackRange || 175)+250)))
      s += 250;
    return s;
  };
  const liveEngage = engage.filter(e => !(stasisOf(e) > 0));
  const requested = liveEngage.find(e => e.id === order.request?.targetId && gapTo(e) <= max(2200, candRadius(e)));
  const rawFocus = liveEngage.find(e => e.id === order.focus?.id);
  const focused = rawFocus && (style !== 'dive_backline' || isBackline(rawFocus) || prio.has(rawFocus.seatId) || prio.has(rawFocus.championId)) ? rawFocus : undefined;
  const enemy = order.hold && !order.threatened && !order.defensiveThreat ? undefined :
    requested || focused ||
    liveEngage.filter(e => gapTo(e) <= candRadius(e)).reduce((best,e) => !best || scoreFoe(e) > scoreFoe(best) ? e : best, undefined);
  const allyReach = max(1100, ready('W') ? reach('W') : 0, ready('E') ? reach('E') : 0);
  const seenAlly = new Set();
  const ally = [
    ...(combo.vanguardAllies || []).map(resolveAlly),
    ...(combo.tradingCarries || []).map(resolveAlly),
    ...(combo.globalSupportAllies || []).map(resolveAlly),
    ...ctx.allies.filter(a => a.hp > 0 && a.hp < a.maxHp*0.5),
  ].filter(a => a && a.hp > 0 && !seenAlly.has(a.id) && seenAlly.add(a.id) && gapTo(a) <= allyReach)
    .sort((a,b) => a.hp/max(1,a.maxHp)-b.hp/max(1,b.maxHp))[0];
  function ready(slot) {
    const s = h.skills[slot];
    if (!s.rank || lolRules && kit[slot].passiveOnly) return false;
    if (lolRules && cid === 'gnar' && slot === 'R' && !(h.transformedUntil > tick) && h.resource < h.maxResource) return false;
    if (lolRules && cid === 'samira' && slot === 'R' && (h.stacks?.style || 0) < 6) return false;
    if (lolRules && cid === 'sejuani' && slot === 'E' && !foes.some(e => gapTo(e) <= 600 && mark(e,null,'sejuani_frost') >= 4)) return false;
    if (kit[slot].requiredCompanion && sense.companions && !companion(kit[slot].requiredCompanion)) return false;
    if (kit[slot].primitives.some(p => p.id === 'P22' && (p.attackTrigger === 'always' || p.attackTrigger === 'counter'))) return false;
    if (inRecast(slot)) return !(s.recastReadyAt > tick);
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
    const skill = kit[slot], ranges = skill.castRangeByRank;
    const official = ranges?.[max(0,min(ranges.length-1,h.skills[slot].rank-1))] || 0;
    const geometry = max(0,...skill.primitives.map(p => p.range || p.dashDistance || 0));
    if (lolRules && skill.targeting === 'self') return max(geometry,...skill.primitives.map(p => p.radius || 0));
    if (skill.targeting !== 'self' && official && (!geometry || geometry === ranges[0])) return official;
    return geometry || max(0,...skill.primitives.map(p => p.radius || 0));
  }
  function cast(slot,target,point = target?.position,range = reach(slot),origin = here,instant = false) {
    if (lolRules && mem.fountainPassenger === slot && recast(slot) && dist(here,order.fountain) <= 300) {
      target = undefined;
      point = order.fountain;
    }
    if (lolRules && target && cid === 'zoe' && slot === 'Q') {
      if (recast(slot)) {
        if (tick-mem.QCastTick < 11) return false;
        point = target.position;
      } else {
        if (gapTo(target) > range) return false;
        const dx = target.position.x-here.x, dy = target.position.y-here.y;
        point = offset(here,{x:here.x+dx-dy,y:here.y+dy+dx},min(240,range));
      }
    }
    if (lolRules && target && cid === 'irelia' && slot === 'E') {
      if (gapTo(target) > range) return false;
      if (recast(slot)) {
        if (!mem.EPoint || tick-mem.ECastTick < 3) return false;
        point = offset(mem.EPoint,target.position,dist(mem.EPoint,target.position)+140);
        if (dist(here,point) > range) point = offset(here,point,range-1);
      } else point = offset(target.position,here,min(140,gapTo(target)));
    }
    if (lolRules && cid === 'camille' && slot === 'E') {
      if (!inRecast(slot)) {
        if (!point || ctx.nav.isWalkable(point)) {
          const goal = point || target?.position;
          let best, score = Infinity;
          for (let i=0;i<16;i++) {
            const a = i*Math.PI/8, dx = Math.cos(a), dy = Math.sin(a);
            for (let r=120;r<=790;r+=35) {
              const w = {x:clip(here.x+r*dx),y:clip(here.y+r*dy)};
              if (ctx.nav.isWalkable(w)) continue;
              const c = goal ? dist(w,goal)+r*0.35 : r;
              if (safe(w) && c < score) { score = c; best = w; }
              break;
            }
          }
          if (!best) return false;
          target = undefined; point = best; range = 800;
        }
      } else if (target) { point = target.position; range = 820; }
    }
    if (lolRules && recast(slot) && primitive(slot,'P23')?.trackMissile) {
      const p23 = primitive(slot,'P23');
      if (p23.followup.kind === 'swap') {
        const claw = companion('shadow')?.position;
        if (!claw || !safe(claw)) return false;
        if (target && target.id !== h.id) {
          if (dist(claw,target.position) > 340 || dist(claw,target.position)+120 >= gapTo(target)) return false;
        } else if (dist(here,claw) < 360 && h.skills[slot].recastUntil-tick > 4) return false;
        target = undefined; point = claw; range = Infinity;
      } else if (p23.followup.kind === 'detonate') {
        const orb = sense.activeSkillshots.find(s => s.sourceId === h.id && s.primitiveId === 'P02');
        const c = orb?.position, rad = p23.followup.radius;
        if (!c || !(foes.some(e => dist(c,e.position) <= rad) || !foes.length &&
            sense.minions.filter(m => m.hp > 0 && m.side !== order.side && dist(c,m.position) <= rad).length >= 2)) return false;
        target = undefined; point = c; range = Infinity;
      }
    }
    if (target?.seatId && target.seatId[0]!==h.seatId[0] && order.protectedFoe?.(target)) return false;
    if (recent && !recent.includes(slot) && [mem.proposal,mem.instantProposal].some(a =>
      a?.slot === slot && a.targetUnitId === target?.id &&
      (target || a.targetPos?.x === point?.x && a.targetPos?.y === point?.y))) return false;
    if (!ready(slot) || (instant && action.instantCast) || (point && dist(origin,point) > range)) return false;
    if (lolRules && slot === 'R' && !recast(slot)) {
      const victim = target || enemy;
      if (victim && stasisOf(victim) > 0) return false;
      if (victim?.seatId && victim.seatId[0] !== h.seatId[0] && victim.hp+victim.shield <= ctx.math.estimateDamage('AA',victim.id)*1.2 &&
          !(ccLockOf(victim) >= 6) &&
          !sense.visibleEnemies.some(e => e.hp > 0 && e.id !== victim.id && dist(e.position,victim.position) <= 650)) {
        const hp = victim.hp+victim.shield, gap = gapTo(victim);
        if (!h.attackCooldownTicks && gap <= ar+43 && ctx.math.estimateDamage('AA',victim.id) >= hp ||
            ['Q','E','W'].some(k => ready(k) && kit[k].targetTeam !== 'ally' && gap <= reach(k) &&
              !kit[k].primitives.some(p => ['P07','P11','P20','P26'].includes(p.id) || p.blockedByMinions &&
                ctx.math.isBlockedByMinion(here,victim.position,p.width)) && ctx.math.estimateDamage(k,victim.id) >= hp)) return false;
      }
    }
    const commits = primitive(slot,'P07') || primitive(slot,'P20') || primitive(slot,'P26') ||
      (recast(slot) && (primitive(slot,'P23')?.followup.kind === 'dash_to_mark' ||
        slot === 'Q' && (cid === 'lee_sin' || cid === 'thresh'))) ||
      (slot === 'R' && (cid === 'pyke' || cid === 'yasuo')) ||
      (slot === 'W' && cid === 'lee_sin');
    if (commits && (order.hold || point && !safe(point) || target && !safe(target.position))) return false;
    action[instant ? 'instantCast' : 'cast'] = {slot,...(target && {targetUnitId:target.id}),...(point && {targetPos:point})};
    if (lolRules && !recast(slot)) {
      if (primitive(slot,'P30')?.markId === 'devour')
        mem.fountainPassenger = target?.seatId?.[0] === h.seatId[0] ? slot : undefined;
      if (cid === 'zoe' && slot === 'Q') mem.QCastTick = tick;
      if (cid === 'irelia' && slot === 'E') { mem.EPoint = point; mem.ECastTick = tick; }
    }
    if (lolRules && cid === 'nunu' && slot === 'W') {
      mem.snowTarget = target?.id;
      mem.snowTick = tick;
    }
    if (lolRules && (cid === 'ksante' && slot === 'W' || cid === 'briar' && slot === 'E'))
      mem.brace = {tick,targetId:target?.id};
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
        gapTo(target) > ar+43) return false;
    action.cast = {slot:'AA',targetUnitId:target.id};
    action.move = {mode:'stop'};
    return true;
  }
  function cluster(radius,range) {
    let center, count = 1;
    for (let i=0;i<foes.length;i++) for (let j=i;j<foes.length;j++) {
      const a = foes[i], b = foes[j];
      if (dist(a.position,b.position) > radius*2) continue;
      const p = {x:round((a.position.x+b.position.x)/2),y:round((a.position.y+b.position.y)/2)};
      if (dist(here,p) > range || !safe(p)) continue;
      const hits = foes.filter(e => dist(e.position,p) <= radius).length;
      if (hits > count) { count = hits; center = p; }
    }
    return center;
  }
  function incoming() {
    if (lolRules) return sense.activeSkillshots.find(s => s.geometry.shape === 'line' &&
      (s.velocity.x || s.velocity.y) && threatens(s,order.side,here,16));
    return sense.activeSkillshots.find(s => s.side !== order.side && s.ticksToExpire > 0 &&
      s.geometry.shape === 'line' && hitsLine(s.position,s.velocity.x || s.velocity.y ? s.velocity : s.geometry.direction,
        here,s.geometry.range,s.geometry.width/2+45));
  }
  const executes = (slot,target) => ready(slot) && (primitive(slot,'P15') ? ctx.math.canExecute(slot,target.id) :
    ctx.math.estimateDamage(slot,target.id) >= target.hp+target.shield);
  function wallBehind(target,slam,origin = here) {
    const gap = dist(origin,target.position);
    for (let step=48;step<slam.knockbackDistance+48;step+=48) {
      if (!ctx.nav.isWalkable(offset(origin,target.position,gap+min(step,slam.knockbackDistance)))) return true;
    }
    return false;
  }
  function grapple(target) {
    if (!target || !safe(target.position) || order.hold) return false;
    let best, score = -Infinity;
    const gap = gapTo(target), clearance = require('./grapple-clearance');
    for (let i=0;i<16;i++) {
      const angle = i*Math.PI/8, dx = Math.cos(angle), dy = Math.sin(angle);
      for (let r=25;r<=800;r+=25) {
        const wall = {x:round(here.x+r*dx),y:round(here.y+r*dy)};
        if (wall.x<0 || wall.x>16000 || wall.y<0 || wall.y>16000) break;
        const cellX = min(255,Math.floor(wall.x*256/16000));
        const cellY = min(255,Math.floor(wall.y*256/16000));
        if (ctx.nav.isWalkable(wall) || clearance[cellY].includes(cellX)) continue;
        if (r>=180 && r<=780 && safe(wall)) {
          for (const sign of [-1,1]) {
            let nearest = Infinity, steps = 0;
            for (let j=1;j<=6;j++) {
              const a = angle+sign*45*j/r;
              const land = {x:round(wall.x-r*Math.cos(a)),y:round(wall.y-r*Math.sin(a))};
              if (land.x<0 || land.x>16000 || land.y<0 || land.y>16000 || !ctx.nav.isWalkable(land) || !safe(land)) break;
              const d = dist(land,target.position);
              if (d<85) break;
              nearest = min(nearest,d); steps++;
            }
            const value = gap-nearest+steps*15;
            if (steps>=3 && (nearest<=650 || nearest<gap-80) && value>score) {
              score = value; best = {wall,dir:{x:round(sign*dy*1000),y:round(-sign*dx*1000)}};
            }
          }
        }
        break;
      }
    }
    if (!best || !cast('E',undefined,best.wall,800)) return false;
    action.move = {mode:'step_dir',dir:best.dir};
    return true;
  }
  function use(slot,target = enemy) {
    const skill = kit[slot], part = id => primitive(slot,id);
    const fc = (...args) => cast(slot,...args);
    if (!ready(slot)) return false;
    if (lolRules && cid === 'belveth' && slot === 'R' && sense.companions?.some(c =>
        c.owner===h.seatId && c.variant==='void_coral' && c.expiresTick>tick && gapTo(c)<=500)) return false;
    if (lolRules && (cid === 'karthus' && slot === 'E' && h.skills.E.activeUntil > tick ||
        cid === 'singed' && slot === 'Q' && h.stacks?.poisonTrail)) return false;
    if (lolRules && cid === 'akshan' && slot === 'E') return grapple(target);
    if (lolRules && target && ((cid === 'irelia' && slot === 'E') || (cid === 'zoe' && slot === 'Q')))
      return fc(target);
    const pounce = lolRules && target && primitive('R','P28')?.formId === 'cougar' && h.transformedUntil > tick && part('P07');
    if (pounce) return safe(target.position) && fc(target,target.position,mark(target,null,'hunted') ? 750 : pounce.dashDistance);
    if (lolRules && cid === 'lissandra' && slot === 'R')
      return h.hp < h.maxHp*0.42 && foes.some(e => gapTo(e) <= 500) ? fc(h,here) : target && fc(target);
    if (lolRules && cid === 'xayah' && slot === 'E' &&
        (sense.companions?.filter(c => c.owner === h.seatId && c.variant === 'spell_shard' && c.expiresTick > tick).length || 0) < 2) return false;
    if (lolRules && cid === 'swain' && slot === 'E' && recast('E')) return fc(target,target?.position || here,Infinity);
    const follow = part('P23');
    if (recast(slot) && follow?.followup.kind === 'swap') {
      const anchor = follow.followup.anchor === 'cast_origin' ? mem[slot+'Origin'] :
        companion(part('P27')?.companionKind || 'shadow')?.position;
      if (!anchor || !safe(anchor)) return false;
      if (lolRules && follow.trackMissile && target && h.hp >= h.maxHp*0.42)
        return dist(anchor,target.position) <= 340 && dist(anchor,target.position)+120 < gapTo(target) && fc(target,anchor,Infinity);
      return h.hp < h.maxHp*0.4 && foes.every(e => dist(anchor,e.position) > gapTo(e)) &&
        fc(undefined,anchor,Infinity);
    }
    if (recast(slot) && follow?.followup.kind === 'detonate') {
      if (lolRules && cid === 'ornn' && slot === 'R')
        return target && fc(target,cluster(250,1500) || target.position,Infinity);
      if (lolRules && cid === 'riven' && slot === 'R')
        return target && gapTo(target) <= 1020 && (target.hp < target.maxHp*0.58 || executes(slot,target) ||
          h.skills.R.recastUntil-tick <= 25) && fc(target,target.position,Infinity);
      const orb = lolRules && follow.trackMissile &&
        sense.activeSkillshots.find(s => s.sourceId === h.id && s.primitiveId === 'P02');
      const point = orb ? orb.position : skill.targeting === 'self' ? here : mem[slot+'Point'];
      return point && foes.some(e => dist(point,e.position) <= follow.followup.radius) && fc(undefined,point,Infinity);
    }
    if (part('P26')) return engage.some(e => e.airborneTicks > 0 && fc(e));
    const barrier = part('P09'), sweep = skill.primitives[0];
    if (lolRules && barrier && sweep.id === 'P06' && sweep.angleDeg === 360 && skill.targeting === 'self') {
      const near = foes.filter(e => gapTo(e) <= sweep.range+43);
      const outer = foes.filter(e => gapTo(e) > barrier.width/2);
      const exposed = outer.some(e => gapTo(e) <= (e.attackRange || 0)+43 ||
        sense.activeSkillshots.some(s => s.sourceId === e.id && threatens(s,order.side,here,12)));
      const peel = near.some(e => !mark(e,/^challenged_/) && gapTo(e) <= (e.attackRange || 0)+43);
      return (near.length >= 2 || near.some(e => executes(slot,e)) || exposed && (near.length || h.hp < h.maxHp*0.7) ||
        peel && h.hp < h.maxHp*0.5) && fc();
    }
    if (barrier) {
      const missile = incoming();
      return missile && fc(undefined,offset(here,missile.position,80),Infinity);
    }
    const global = part('P16');
    if (global?.effect.kind === 'ally_arrival') {
      const fight = ctx.allies.find(a => a.hp && a.hp < a.maxHp*0.8 && foes.some(e => dist(a.position,e.position) <= global.radius+150));
      return fight && fc(fight);
    }
    if (global?.effect.kind === 'beam') {
      const assist = foes.find(e => gapTo(e) <= global.range &&
        (executes(slot,e) || ctx.allies.some(a => a.hp && dist(a.position,e.position) <= a.stats.attackRange+150)));
      if (assist && shot(slot,assist)) return true;
    }
    const aid = part('P17'), primary = skill.primitives[0];
    if (aid && skill.targeting === 'self') {
      const allyHurt = aid.radius > 1 && ctx.allies.some(a => a.hp && a.hp < a.maxHp*0.5 && gapTo(a) <= aid.radius);
      const threat = target && gapTo(target) <= max(350,ar+160,
        ...skill.primitives.map(p => p.radius || 0));
      return (allyHurt || (aid.mode === 'heal' ? h.hp < h.maxHp*0.65 : threat)) && fc();
    }
    let team = skill.targetTeam;
    if (!team && aid) {
      if (primary.id === 'P17') team = skill.targeting === 'unit' && part('P04') ? 'either' : 'ally';
      else if (primary.id === 'P27' || (primary.id === 'P07' && skill.targeting === 'unit')) team = 'ally';
      else if (aid.radius > 1 && (primary.id === 'P02' || primary.id === 'P07')) team = 'either';
    }
    if (team === 'ally' || team === 'either') {
      const range = reach(slot);
      const leapHome=lolRules && primary.id==='P07' && !order.atShop && !order.returningToShop &&
        !(action.move?.mode==='path_to' && dist(action.move.target,order.fountain)<=order.shopRadius);
      const safeAtHome=a => leapHome && dist(a.position,order.fountain)<=order.shopRadius &&
        !sense.visibleEnemies.some(e => e.hp>0 && min(dist(e.position,a.position),gapTo(e))<=max(900,(e.attackRange || 0)+150)) &&
        !sense.activeSkillshots.some(s => threatens(s,order.side,a.position,16) || threatens(s,order.side,here,16));
      const friend = ctx.allies.reduce((best,a) => a.hp && a.hp < a.maxHp*0.5 && gapTo(a)<=range && !safeAtHome(a) &&
        (!best || a.hp/a.maxHp < best.hp/best.maxHp) ? a : best, undefined);
      if (friend && fc(friend)) return true;
      if (team === 'ally') {
        // Self-castable shields, buffs and revives can also protect an isolated caster.
        const protectsSelf = skill.targeting === 'unit' && (part('P18') || part('P28') ||
          part('P29') || primary.id === 'P17' && aid.mode === 'shield');
        return protectsSelf && h.hp < h.maxHp*0.5 && fc(h);
      }
    }
    if (!target) return false;
    if (recast(slot) && follow?.followup.kind === 'dash_to_mark') {
      if (lolRules && follow.trigger === 'cast') {
        const lim = cid === 'camille' ? 820 : 750;
        const fin = engage.filter(e => gapTo(e) <= lim).sort((a,b) => a.hp-b.hp)[0];
        return fin && fc(fin,fin.position,lim);
      }
      const marked = engage.find(e => mark(e,null,cid+'_'+slot.toLowerCase())) ||
        engage.find(e => !e.marks && e.id === mem[slot+'Target']);
      return marked && fc(marked,marked.position,Infinity);
    }
    if (part('P15')) return foes.some(e => gapTo(e) <= reach(slot) && executes(slot,e) && fc(e));
    const charge = part('P20');
    if (charge) return fc(target,cluster(charge.radius,charge.range) || target.position);
    const pull = part('P21');
    if (pull) {
      if (pull.center === 'point') return fc(target,cluster(pull.radius,pull.range) || target.position);
      const center = pull.center === 'companion' ? companion('orb')?.position || here : here;
      return foes.some(e => dist(center,e.position) <= pull.radius) && fc(undefined,center,0,center);
    }
    const delayed = part('P30');
    if (delayed) return !mark(target,null,delayed.markId) && fc(target);
    const stacks = part('P22');
    if (stacks) {
      const range = reach(slot) || ar+43;
      const marked = engage.filter(e => gapTo(e) <= range)
        .sort((a,b) => mark(b,null,stacks.markId)-mark(a,null,stacks.markId))[0];
      return marked && fc(marked,marked.position,range);
    }
    const slam = part('P25');
    if (lolRules && primary === slam && slam?.radius && skill.targeting === 'direction') {
      const radius = slam.radius+43;
      const near = foes.filter(e => gapTo(e) <= radius &&
        dist(here,{x:e.position.x+e.velocity.x*slam.castDelayTicks,y:e.position.y+e.velocity.y*slam.castDelayTicks}) <= radius);
      if (!near.length || sense.visibleEnemies.some(e => e.hp && gapTo(e)<=radius && order.protectedFoe?.(e))) return false;
      const prey = near.includes(target) ? target : near[0];
      const away = Math.atan2(prey.position.y-here.y,prey.position.x-here.x);
      let best = away, pins = 0;
      for (const turn of [0,1,-1,2,-2,3,-3,4]) {
        const angle = away+turn*Math.PI/4, dx = Math.cos(angle), dy = Math.sin(angle);
        const count = near.filter(e => wallBehind(e,slam,{x:e.position.x-dx*100,y:e.position.y-dy*100})).length;
        if (count > pins) { best = angle; pins = count; }
      }
      const peel = near.some(e => gapTo(e) <= (e.attackRange || 0)+43 &&
        (h.hp < h.maxHp*0.65 || order.enemiesNear > order.alliesNear+1));
      if (!pins && near.length < 2 && !peel && !executes(slot,prey)) return false;
      return fc(prey,{x:clip(here.x+100*Math.cos(best)),y:clip(here.y+100*Math.sin(best))});
    }
    // A secondary knockback can ride a shot or blast without a wall interaction.
    if (slam && (primary.id === 'P25' || slam.wallSlamStunTicks || slam.wallDamage)) return gapTo(target) <= reach(slot) && (slam.pathKnockupTicks ||
      gapTo(target) < ar*0.65 || wallBehind(target,slam)) && fc(target);
    if (part('P29') || skill.resetsAutoAttack) {
      if (!h.attackCooldownTicks || h.attackWindupTicks || gapTo(target) > ar+80) return false;
      return fc(target,target.position,ar+80,here,true);
    }
    const form = part('P28'), gap = gapTo(target);
    if (form) {
      if (lolRules && skill.targeting === 'unit') return fc(target);
      if (lolRules && primary !== form && skill.targeting !== 'self') return shot(slot,target);
      if (!form.durationTicks && form.attackRange) {
        const active = h.transformedUntil > tick;
        const alternate = active ? mem.baseRange : form.attackRange;
        if (!alternate) return false;
        const cougar = lolRules && form.formId === 'cougar';
        const leap = cougar && h.skills.W.rank ? (mark(target,null,'hunted') ? 750 : 375) : 0;
        const switchRange = alternate > ar ? gap > max(ar+40,leap) && gap < alternate+200 :
          gap < alternate+60 || cougar && gap <= leap && safe(target.position) && h.hp > h.maxHp*0.4;
        if (cougar && !active && (h.hp < h.maxHp*0.4 || !safe(target.position))) return false;
        const recover = cougar && active && h.hp < h.maxHp*0.4 && h.skills.E.rank;
        if (!switchRange && !recover) return false;
        if (!active) mem.baseRange = ar;
        return fc();
      }
      return !(h.transformedUntil > tick) && gap <= (form.attackRange || max(ar+180,700)) && fc();
    }
    const pet = part('P27');
    if (pet) {
      const owned = companion(pet.companionKind);
      if (pet.command.kind === 'recall') return owned && gap < 430 && gapTo(owned) > 400 && fc();
      if (pet.command.kind === 'swap') return owned && safe(owned.position) && dist(owned.position,target.position)+150 < gap && fc();
      if (pet.command.kind === 'attach') return fc(pet.command.target === 'ally' ? ally || h : h);
      if (pet.command.kind === 'spawn' && owned && dist(owned.position,target.position) < 120) return false;
      // These mobile pets acquire visible opponents after spawning. Their cast range limits placement.
      const pursuit = pet.command.kind === 'spawn' && pet.companionKind === 'pet' && skill.targeting === 'point' &&
        (cid === 'malzahar' && slot === 'W' ? 1000 : cid === 'ivern' && slot === 'R' ? 900 : 0);
      if (lolRules && pursuit && gap > reach(slot)) {
        const landing = offset(here,target.position,reach(slot)-1);
        return dist(landing,target.position) <= pursuit && safe(landing) && ctx.nav.isWalkable(landing) &&
          fc(undefined,landing);
      }
      return fc(target);
    }
    if (skill.targeting === 'self' && !reach(slot)) return gap <= ar+160 && fc();
    return shot(slot,target);
  }
  function sequence(orderSlots,allowed,target = enemy) {
    const slots = Array.from(orderSlots);
    const choices = allowed ? slots.filter(slot => allowed.includes(slot)) : preferences[cid] || slots;
    return choices.some(slot => (recast(slot) || h.skills[slot].stage > 0) && use(slot,target)) ||
      choices.some(slot => use(slot,target));
  }
  return {ctx,h,here,tick,kit,sense,action,mem,order,foes,enemy,enemyDistance:enemy ? gapTo(enemy) : Infinity,ally,companion,primitive,recast,ready,stage,reach,
    cast,shot,aa,mark,cluster,incoming,threatens,executes,use,sequence,dist,gapTo,offset,hitsLine,safe,wallBehind};
};
module.exports.threatens = threatens;
module.exports.channel = (ctx,action,order,mem) => {
  const h = ctx.self, previous = mem.channel;
  const slot = ['Q','W','E','R'].find(k => h.skills[k].charging ||
    (k === previous?.slot && h.skills[k].charging === undefined));
  if (!slot) { delete mem.channel; return false; }
  const parts = ctx.myHeroSpec[slot].primitives;
  // S16 Galio W keeps its catalog taunt shape while the engine reports a two-second charge.
  if (h.lolRules && h.championId === 'galio' && slot === 'W' && h.skills.W.charging) {
    const taunt = parts.find(p => p.id === 'P06' && p.control.kind === 'taunt');
    if (taunt) {
      const elapsed = h.skills.W.chargeTicks;
      const reach = 200+round((taunt.range-200)*max(0,min(1,(elapsed-1)/39)));
      const target = ctx.sense.visibleEnemies.find(e => e.hp > 0 && dist(h.position,e.position) <= reach);
      delete action.cast;
      if (elapsed >= 1 && target) action.cast = {slot,targetUnitId:target.id,targetPos:target.position};
      return true;
    }
  }
  const p = parts.find(part => part.id === 'P11');
  if (previous?.slot !== slot) mem.channel = {slot,tick:ctx.tick};
  const elapsed = h.skills[slot].chargeTicks ?? ctx.tick-mem.channel.tick;
  if (!p || (h.skills[slot].charging === undefined && elapsed > p.maxChargeTicks)) {
    delete mem.channel; return false;
  }
  const fixed = h.lolRules && (h.championId === 'sion' && slot === 'Q' || p.minRange >= p.range-30);
  if (fixed) {
    action.move = {mode:'stop'};
    delete action.cast;
  }
  if (elapsed >= p.minChargeTicks) {
    const fraction = min(1,(elapsed-p.minChargeTicks)/max(1,p.maxChargeTicks-p.minChargeTicks));
    const reach = p.minRange+round((p.range-p.minRange)*fraction);
    const foes = ctx.sense.visibleEnemies.filter(e => e.hp > 0 && !order.protectedFoe?.(e));
    const choices = [foes.find(e => e.id === previous?.targetId),order.focus,...foes,order.target].filter(t => t?.hp > 0 && !(t.seatId && order.protectedFoe?.(t)));
    const target = choices.find(t => dist(h.position,t.position) <= reach) || choices[0];
    if (fixed && target && dist(h.position,target.position) <= p.range-65 && elapsed < min(20,p.maxChargeTicks-2)) {
      const lethal = foes.some(e => dist(h.position,e.position) <= (e.attackRange || 175)+85 &&
        h.hp+h.shield <= (e.attackDamage || 0)*100/(100+max(0,h.stats.armor)));
      if (!lethal) return true;
    }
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
  const {h,order,action,ctx,here,offset,safe,dist,gapTo} = f;
  if (!target || action.cast?.slot === 'AA' || !h.lolRules && !h.attackCooldownTicks) return;
  if (h.attackWindupTicks) { action.move = {mode:'stop'}; return; }
  const step = h.stats.moveSpeed/10, point = target.position;
  const gap = gapTo(target), range = h.stats.attackRange;
  if (gap > range && h.lolRules && order.defense && action.intentTag === '守卫高地' &&
      target.id !== order.target?.id) return;
  const supported = u => ctx.allies.some(a => a.hp > 0 && dist(a.position,u.position) <= a.stats.attackRange+220);
  // A basic-attack chase may replace a wave order only if its next step is safe from opposing attack ranges.
  if (order.farmThreatPad && order.target?.lane && 'incomingMinionDamagePerTick' in order.target &&
      gap>range+43 && gap<=max(1150,range+450) && !action.cast && !action.instantCast &&
      order.enemiesNear>=order.alliesNear &&
      !supported(target)) {
    const waveGap=e=>order.enemiesNear>order.alliesNear && e.id===order.focus?.id ? order.waveThreatGap || 0 : 0;
    const margin=e=>max(e.attackRange+order.farmThreatPad,waveGap(e));
    const threats=order.enemies.filter(e=>e.hp && (order.enemiesNear>order.alliesNear || e.attackRange>range) &&
      gapTo(e)<=margin(e)+step+1);
    const exposed=move=>{
      if (!move || (move.mode!=='path_to' && move.mode!=='step_dir')) return false;
      const goal=move.mode==='path_to' ? move.target : {x:here.x+move.dir.x,y:here.y+move.dir.y};
      const leg=move.mode==='path_to' ? ctx.nav.findPath(here,goal)[0] : goal;
      if (!leg) return true;
      const next=offset(here,leg,move.mode==='step_dir' ? step : min(step,dist(here,leg)));
      return threats.some(e=>dist(next,e.position)<min(gapTo(e),margin(e)));
    };
    if (threats.length && exposed({mode:'path_to',target:point})) {
      if (exposed(action.move)) action.move={mode:'stop'};
      return;
    }
  }
  const task = order.target;
  if (h.lolRules && task?.hp > 0 && !task.seatId && gap > range+43+step &&
      action.move?.mode === 'path_to' && !supported(target)) {
    const taskGap = gapTo(task);
    const goal = action.move.target;
    const awayFromTask = (point.x-here.x)*(goal.x-here.x)+(point.y-here.y)*(goal.y-here.y) < 0;
    const finish = gap <= range+220 && (target.hp < target.maxHp*0.30 || target.hp <= h.stats.attackDamage*3);
    const unsafeApproach = task.lane && order.farmThreatPad && order.enemiesNear >= order.alliesNear &&
      target.attackRange > range && range+43 < target.attackRange+order.farmThreatPad;
    if (awayFromTask && !finish && (taskGap < gap || supported(task) || unsafeApproach)) return;
  }
  if (!h.attackCooldownTicks) {
    if (!order.laneDisengage && gap > range+35 && gap <= max(1150,range+450) && safe(point))
      action.move = {mode:'path_to',target:point};
    return;
  }
  const baseMove = action.move;
  if (range >= 400 && gap < range-40 && safe(offset(here,point,-max(12,step))))
    action.move = {mode:'step_dir',dir:{x:here.x-point.x,y:here.y-point.y}};
  else if (!order.laneDisengage && gap > range && gap <= max(900,range+350) && safe(point)) action.move = {mode:'path_to',target:point};
  if (h.lolRules && range >= 400 && order.target?.seatId && action.move?.mode === 'path_to') {
    const goal = action.move.target, spacing = range-35;
    const threats = order.enemies.filter(e => e.hp > 0 && e.attackRange < 400 && gapTo(e) <= spacing+step+1);
    if (threats.length && (goal.x === point.x && goal.y === point.y ||
        goal.x === order.target.position.x && goal.y === order.target.position.y)) {
      const leg = ctx.nav.findPath(here,goal)[0] || goal;
      const next = offset(here,leg,min(step,dist(here,leg)));
      // A cooldown chase must not immediately undo the step away from a different melee threat.
      if (threats.some(e => dist(next,e.position) < min(spacing,gapTo(e))))
        action.move = baseMove?.mode === 'step_dir' ? baseMove : {mode:'stop'};
    }
  }
};
