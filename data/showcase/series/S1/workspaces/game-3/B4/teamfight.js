const {max,min,round,hypot}=Math;
const preferences=require('./priorities');
const {walkTo,stopMove,slots,summoner,dist,clip,offset,hitsLine,movementLocked,threatens:geometryThreat}=require('@arena/sdk/combat-geom');
const basicMissile=s=>s.primitiveId==='P01' && s.geometry?.shape==='line' && s.geometry.width<=18;
const threatens=(s,side,p,horizon)=>!basicMissile(s) && geometryThreat(s,side,p,horizon);
const {pits,syncPit}=require('./jungle');
const {inspectPit}=require('@arena/sdk/tower-safety');
function flyingBeam(ctx) {
  return ctx.myHeroSpec.R.primitives.find(p=>p.id==='P16' && p.effect?.kind==='beam' && p.projectileSpeed>0 && p.projectileSpeed<=200);
}
function beamAllowed(ctx,o,e,p=flyingBeam(ctx)) {
  if (!p) return true;
  if (!e || !e.hp || e.stasisTicks || ctx.tactics?.stasisTicks?.(e.id)>0 || o.protectedFoe?.(e)) return false;
  const d=dist(ctx.self.position,e.position);
  if (d>p.range) return false;
  if (d<=3200) return true;
  if (ctx.math.estimateDamage('R',e.id)>=e.hp+(e.shield || 0)) return true;
  const delay=(p.castDelayTicks || 0)+Math.ceil(d/p.projectileSpeed);
  const lock=max(e.rootedTicks || 0,e.stunnedTicks || 0,e.airborneTicks || 0,e.suppressedTicks || 0);
  if (lock>=delay) return true;
  const c=ctx.comms.activeContract, req=c?.request;
  if (c?.status==='LOCKED_CONTRACT' && req?.tactic==='CROSS_MAP_SYNC' &&
      (c.initiator===ctx.self.seatId || c.responses.some(r=>r.seatId===ctx.self.seatId && r.kind==='ACK')) &&
      (req.targetId===e.id || !req.targetId && req.rallyPos && dist(req.rallyPos,e.position)<=750)) return true;
  return ctx.sense.monsters.some(m=>{
    if (!pits[m.kind] || !(m.hp>0) || dist(m.position,e.position)>1700) return false;
    const report=inspectPit(ctx,m);
    return report.active && dist(report.pitCenter,e.position)<=1450 &&
      (report.shouldTurnAndFight || report.inCommitFinishWindow || m.hp<m.maxHp && ctx.allies.some(a=>a.hp && dist(a.position,report.pitCenter)<=1550));
  });
}
function mobilityBlocked(h,slot,skill,tick) {
  if (!h.lolRules || !movementLocked(h)) return false;
  if (h.skills[slot].recastUntil>tick) return skill.primitives.some(p=>p.id==='P23' && ['dash_to_mark','swap'].includes(p.followup?.kind));
  return skill.primitives.some(p=>['P07','P08','P20','P26'].includes(p.id) || p.id==='P16' && p.effect?.kind==='ally_arrival' || p.id==='P27' && p.command?.kind==='swap') || h.championId==='zed' && slot==='R' || h.championId==='yone' && slot==='Q' && h.skills.Q.stage===2;
}
function combat(ctx,action,order,mem) {
  const {self:h,sense,myHeroSpec:kit,tick,tactics}=ctx, here=h.position, ar=h.stats.attackRange, cid=h.championId;
  const gapTo=u=>dist(here,u.position);
  const safe=p=>order.safeLanding?.(p) ?? !sense.structures.some(t=>t.kind==='turret' && t.hp && t.side!==order.side && dist(p,t.position)<=850);
  const inStasis=t=>t?.stasisTicks>0 || !!t?.seatId && tactics?.stasisTicks?.(t.id)>0;
  const protectedTarget=t=>t?.seatId && t.seatId[0]!==h.seatId[0] && (inStasis(t) || order.protectedFoe?.(t));
  const pitCarry=order.contestedPit && order.role==='bot' && ar>=400;
  const foes=sense.visibleEnemies.filter(e=>e.hp>0 && !protectedTarget(e) && (!order.contestedPit || e.id===order.focus?.id || pitCarry && safe(here) && gapTo(e)<=ar+43 && safe(e.position)));
  const beam=flyingBeam(ctx);
  const engage=foes.filter(e=>safe(e.position) && (!beam || gapTo(e)<=3200 || beamAllowed(ctx,order,e,beam)));
  const primitive=(slot,id)=>kit[slot].primitives.find(p=>p.id===id);
  const inRecast=k=>h.skills[k].recastUntil>tick;
  const recast=k=>inRecast(k) && !(h.skills[k].recastReadyAt>tick);
  const companion=kind=>{
    const own=c=>c.owner===h.seatId && c.kind===kind && (c.expiresTick==null || c.expiresTick>tick);
    return sense.companions?.find(c=>own(c) && !c.variant) || sense.companions?.find(own);
  };
  const alliedMarks=t=>t?.seatId && !inStasis(t) ? (tactics?.alliedMarksOn?.(t.id)||[]).filter(m=>m.remainingStacks>0 && (m.expiresTick==null || m.expiresTick>tick)) : [];
  const ownMark=(t,pattern,id)=>max(0,...Object.entries(t?.marks || {}).map(([key,m])=>m.sourceSeat===h.seatId && m.expiresTick>tick && (key===id || pattern?.test(key)) ? m.stacks : 0));
  const mark=(t,pattern,id)=>inStasis(t)?0:max(ownMark(t,pattern,id),...alliedMarks(t).map(m=>m.markId===id || pattern?.test(m.markId)?m.remainingStacks:0));
  const inFountain=p=>dist(p,order.fountain)<=order.shopRadius;
  const threatenedAt=p=>sense.visibleEnemies.some(e=>e.hp>0 && dist(e.position,p)<=max(900,(e.attackRange || 0)+150)) || sense.activeSkillshots.some(s=>threatens(s,order.side,p,16));
  const book=ctx.playbook || {}, protectedSeat=book.protectedCarrySeat;
  function aidPriority(a,range=1100,payload=false) {
    if (!a.hp || a.stasisTicks>0 || gapTo(a)>range) return 0;
    const role=book.seatDirectives?.[a.seatId]?.comboRole;
    const carry=a.seatId===protectedSeat || role==='cleanup_carry';
    const primary=a.seatId===book.primaryEngageSeat || role==='primary_engage';
    const danger=!!(tactics?.ccLockTicks?.(a.id)>0 || a.rootedTicks || a.stunnedTicks || sense.activeSkillshots.some(s=>threatens(s,order.side,a.position,12)));
    const engaged=foes.some(e=>dist(e.position,a.position)<=max(680,a.stats.attackRange+220));
    const urgency=danger || a.hp<a.maxHp*.5 ? 2-a.hp/a.maxHp+Number(danger)*2+Number(carry)*2 : 0;
    return max(urgency,engaged && primary && payload?3+Number(danger):engaged && (primary || carry || role==='payload_enabler')?primary?1:.75:0);
  }
  function friendFor(range,payload,allow) {
    let pick,best=0;
    for (const a of ctx.allies) {
      if (allow && !allow(a)) continue;
      const value=aidPriority(a,range,payload);
      if (value>best) {best=value;pick=a;}
    }
    return pick;
  }
  const ally=friendFor(1100,false);
  function ready(slot) {
    const s=h.skills[slot], skill=kit[slot];
    if (!s.rank || skill.passiveOnly || h.stacks?.sion_zombie || h.silencedTicks>0 || h.polymorphedTicks>0 || h.suppressedTicks>0) return false;
    if (cid==='gnar' && slot==='R' && !(h.transformedUntil>tick) && h.resource<h.maxResource || cid==='taric' && slot==='Q' && h.stacks?.starlightCharges===0 || cid==='samira' && slot==='R' && (h.stacks?.style || 0)<6) return false;
    if (cid==='sejuani' && slot==='E' && !foes.some(e=>gapTo(e)<=600 && mark(e,null,'sejuani_frost')>=4)) return false;
    if (skill.requiredCompanion && sense.companions && !companion(skill.requiredCompanion)) return false;
    if (skill.primitives.some(p=>p.id==='P22' && ['always','counter'].includes(p.attackTrigger)) || mobilityBlocked(h,slot,skill,tick)) return false;
    if (inRecast(slot)) return recast(slot);
    if (cid==='yunara' && slot==='Q' && !(h.skills.R.activeUntil>tick) && (h.stacks?.yunaraQResource ?? s.charges)===0) return false;
    if (s.charges===0 || s.cooldownTicks || s.activeUntil>tick && (primitive(slot,'P28')?.durationTicks || primitive(slot,'P29'))) return false;
    const available=h.resourceType==='ammo'?h.mana:h.resource ?? h.mana;
    return h.resourceType==='none' || available>=(skill.manaCostByRank[s.rank-1] || 0);
  }
  function stage(slot) {
    const p=primitive(slot,'P24');
    return p && p.stages[(h.skills[slot].stage || 0)%p.stages.length];
  }
  function reach(slot) {
    const shape=stage(slot)?.geometry;
    if (shape) return shape.range || (shape.forwardOffset || 0)+shape.radius;
    const skill=kit[slot], ranges=skill.castRangeByRank;
    const official=ranges?.[max(0,h.skills[slot].rank-1)] || 0;
    const geometry=max(0,...skill.primitives.map(p=>p.range || p.dashDistance || 0));
    const radius=max(0,...skill.primitives.map(p=>p.radius || 0));
    if (skill.targeting==='self') return max(geometry,radius);
    if (official && (!geometry || geometry===ranges[0])) return official;
    return geometry || radius;
  }
  let enemy;
  if (!order.hold && engage.length) {
    const style=book.teamfightStyle || 'front_to_back';
    const limit=max(1650,...slots.filter(k=>kit[k].targetTeam!=='ally' && ready(k)).map(reach));
    const protectedAlly=protectedSeat===h.seatId?h:ctx.allies.find(a=>a.hp && a.seatId===protectedSeat);
    const selfProtect=h.seatId===protectedSeat || ['cleanup_carry','peel_warden'].includes(order.directive?.comboRole);
    const divers=selfProtect?engage.filter(e=>gapTo(e)<=ar+180 && (gapTo(e)<=(e.attackRange || 175)+85 || gapTo(e)<350 || e.dashing || tactics?.ccLockTicks?.(e.id)>0 || protectedAlly && dist(e.position,protectedAlly.position)<350)):[];
    const canAuto=order.role==='bot' && ar>=400 && !h.attackWindupTicks && !h.blindedTicks && (!order.fieldTarget || pitCarry) && (h.resourceType!=='ammo' || h.resource>0);
    const inRange=canAuto && (!h.attackCooldownTicks || style==='front_to_back') && (!pitCarry || safe(here))?engage.filter(e=>gapTo(e)<=ar+43):[];
    let best=-Infinity;
    for (const e of inRange.length?inRange:divers.length?divers:engage) {
      const d=gapTo(e);
      if (d>limit) continue;
      if (pitCarry && inRange.length) {
        if (e.id===order.pitLedger?.primaryFocusId) {enemy=e;break;}
        if (!enemy || d<gapTo(enemy)) enemy=e;
        continue;
      }
      const priority=book.priorityTargets?.includes(e.seatId), locked=tactics?.ccLockTicks?.(e.id)>=6;
      const peel=protectedAlly && dist(e.position,protectedAlly.position)<=(e.attackRange || 450)+85;
      let score=-d+(alliedMarks(e).length?120:0)+(e.id===order.focus?.id?75:0);
      if (style==='front_to_back' && order.role==='bot' && ar>=400) {
        if (d<=ar+43) score+=1250;
        if (d<400 || e.dashing && d<=ar+180) score+=450;
        if (d>ar+180 && !locked) score-=400;
      }
      if (priority) score+=(style==='front_to_back'?900:style==='dive_backline'?1500:1200)+(e.seatId===book.priorityTargets[0]?200:0);
      if (!divers.length && style==='dive_backline') score+=!priority && ['3','4'].includes(e.seatId[1])?750:0;
      else score+=(peel?600:0)+(d<=ar+43?800:0);
      if (locked) score+=style==='poke_and_disengage'?850:500;
      if (e.id===order.fieldTarget?.id) {enemy=e;break;}
      if (e.id===order.request?.targetId && d<=2200) score+=3000;
      if (score>best) {best=score;enemy=e;}
    }
  }
  const executes=(slot,t)=>ready(slot) && (primitive(slot,'P15')?ctx.math.canExecute(slot,t.id):ctx.math.estimateDamage(slot,t.id)>=t.hp+(t.shield || 0));
  function allowUltimate(v) {
    const rule=order.directive?.ultDiscipline, hostile=v?.seatId && v.seatId[0]!==h.seatId[0];
    if (beam && !beamAllowed(ctx,order,v,beam)) return false;
    if (rule==='follow_ally_cc_or_engage' && !(hostile && (tactics?.ccLockTicks?.(v.id)>=6 || alliedMarks(v).length || ctx.allies.some(a=>a.hp && a.seatId===book.primaryEngageSeat && dist(a.position,v.position)<=650 && (a.attackWindupTicks || a.castLockTicksRemaining))))) return false;
    if (rule==='cross_map_snipe_or_save') {
      const save=primitive('R','P16')?.effect?.kind==='ally_arrival' && v && ctx.allies.some(a=>a.id===v.id && a.hp && a.hp<a.maxHp*.45 && gapTo(a)<=reach('R'));
      if (!save && !(hostile && gapTo(v)<=reach('R') && v.hp<v.maxHp*.45)) return false;
    }
    if (rule==='counter_enemy_dive' && !foes.some(e=>gapTo(e)<=ar+220) && !(v?.seatId && tactics?.ccLockTicks?.(v.id)>=6)) return false;
    if (!hostile) return true;
    const hp=v.hp+(v.shield || 0), d=gapTo(v), auto=ctx.math.estimateDamage('AA',v.id);
    if (hp>auto*1.2 || foes.some(e=>e.id!==v.id && dist(e.position,v.position)<=650)) return true;
    if (!h.attackCooldownTicks && !h.blindedTicks && d<=ar+43 && auto>=hp) return false;
    return !['Q','E','W'].some(k=>ready(k) && kit[k].targetTeam!=='ally' && d<=reach(k) && !kit[k].primitives.some(p=>['P07','P11','P20','P26'].includes(p.id) || p.blockedByMinions && ctx.math.isBlockedByMinion(here,v.position,p.width)) && ctx.math.estimateDamage(k,v.id)>=hp);
  }
  function dashLanding(slot,target,point,dash) {
    if (order.hold) return;
    const opponents=sense.visibleEnemies.filter(e=>e.hp>0);
    const victim=opponents.find(e=>e.id===target?.id) || point && opponents.find(e=>dist(point,e.position)<=80);
    const finish=victim && h.hp>=h.maxHp*.55 && victim.hp<=victim.maxHp*.25 && opponents.filter(e=>dist(e.position,victim.position)<=900).length<=1;
    const nearest=p=>opponents.reduce((d,e)=>min(d,dist(p,e.position)),Infinity);
    const current=nearest(here);
    if (!finish && (victim || !point || nearest(point)<=current)) {
      if (current>380 || kit[slot].targeting==='unit') return;
      const focus=victim || foes.find(e=>gapTo(e)<=ar+60), radius=min(dash.dashDistance || dash.range,reach(slot))-1;
      if (!focus || !(radius>0)) return;
      let best=current+30, escape;
      for (let i=0;i<16;i++) {
        const angle=i*Math.PI/8, p={x:round(here.x+radius*Math.cos(angle)),y:round(here.y+radius*Math.sin(angle))};
        if (p.x<0 || p.y<0 || p.x>16000 || p.y>16000 || dist(p,focus.position)>ar+60 || !ctx.nav.isWalkable(p) || !safe(p)) continue;
        const margin=nearest(p);
        if (margin>best) {best=margin;escape=p;}
      }
      if (!escape) return;
      point=escape; target=undefined;
    }
    if (!point || !ctx.nav.isWalkable(point) || !safe(point)) return;
    return {point,target};
  }
  function cast(slot,target,point=target?.position,range=reach(slot),origin=here,instant=false) {
    const skill=kit[slot], repeat=recast(slot), follow=primitive(slot,'P23');
    if (!ready(slot) || instant && action.instantCast || protectedTarget(target)) return false;
    if (mem.fountainPassenger===slot && repeat && dist(here,order.fountain)<=300) {target=undefined;point=order.fountain;}
    if (cid==='yasuo' && slot==='E' && (!target || target.marks?.sweeping_blade?.expiresTick>tick)) return false;
    if (target && cid==='zoe' && slot==='Q') {
      if (repeat && tick-mem.QCastTick<11 || gapTo(target)>range) return false;
      const dx=target.position.x-here.x, dy=target.position.y-here.y;
      point=repeat?target.position:offset(here,{x:here.x+dx-dy,y:here.y+dy+dx},min(240,range));
    }
    if (target && cid==='irelia' && slot==='E') {
      if (gapTo(target)>range || repeat && (!mem.EPoint || tick-mem.ECastTick<3)) return false;
      point=repeat?offset(mem.EPoint,target.position,dist(mem.EPoint,target.position)+140):offset(target.position,here,min(140,gapTo(target)));
      if (dist(here,point)>range) point=offset(here,point,range-1);
    }
    if (cid==='camille' && slot==='E' && !repeat && (!point || ctx.nav.isWalkable(point))) {
      let wall,best=Infinity;
      for (let i=0;i<16;i++) for (let r=120;r<=790;r+=35) {
        const a=i*Math.PI/8, p={x:clip(here.x+r*Math.cos(a)),y:clip(here.y+r*Math.sin(a))};
        if (ctx.nav.isWalkable(p)) continue;
        const score=point?dist(p,point)+r*.35:r;
        if (safe(p) && score<best) {best=score;wall=p;}
        break;
      }
      if (!wall) return false;
      target=undefined;point=wall;range=800;
    }
    if (repeat && follow?.trackMissile) {
      if (follow.followup.kind==='swap') {
        const claw=companion('shadow')?.position;
        if (!claw || !safe(claw)) return false;
        if (target && target.id!==h.id ? dist(claw,target.position)>340 || dist(claw,target.position)+120>=gapTo(target) : dist(here,claw)<360 && h.skills[slot].recastUntil-tick>4) return false;
        target=undefined;point=claw;range=Infinity;
      } else if (follow.followup.kind==='detonate') {
        const orb=sense.activeSkillshots.find(s=>s.sourceId===h.id && s.primitiveId==='P02')?.position, r=follow.followup.radius;
        if (!orb || !(foes.some(e=>dist(orb,e.position)<=r) || !foes.length && sense.minions.filter(m=>m.hp && m.side!==order.side && dist(orb,m.position)<=r).length>=2)) return false;
        target=undefined;point=orb;range=Infinity;
      }
    }
    if (point && dist(origin,point)>range || slot==='R' && !repeat && !allowUltimate(target || enemy)) return false;
    if (mem.proposalTick===tick-1 && ctx.acceptedCasts && !ctx.acceptedCasts.includes(slot) && [mem.proposal,mem.instantProposal].some(a=>a?.slot===slot && a.targetUnitId===target?.id && (target || a.targetPos?.x===point?.x && a.targetPos?.y===point?.y))) return false;
    const dash=primitive(slot,'P07');
    const commits=dash || primitive(slot,'P20') || primitive(slot,'P26') || repeat && (follow?.followup?.kind==='dash_to_mark' || slot==='Q' && ['lee_sin','thresh'].includes(cid)) || slot==='R' && ['pyke','yasuo'].includes(cid) || slot==='W' && cid==='lee_sin';
    if (ar>=400 && dash) {
      const landing=dashLanding(slot,target,point,dash);
      if (!landing) return false;
      point=landing.point;target=landing.target;
    }
    if (commits && (order.hold || point && !safe(point) || target && !safe(target.position))) return false;
    if (point && dash?.dashDistance && !instant && action.cast?.slot==='AA' && skill.targeting!=='unit' && !safe(offset(here,point,dash.dashDistance))) return false;
    action[instant?'instantCast':'cast']={slot,...(target && {targetUnitId:target.id}),...(point && {targetPos:point})};
    if (!repeat) {
      if (primitive(slot,'P30')?.markId==='devour') mem.fountainPassenger=target?.seatId?.[0]===h.seatId[0]?slot:undefined;
      if (cid==='zoe' && slot==='Q') mem.QCastTick=tick;
      if (cid==='irelia' && slot==='E') {mem.EPoint=point;mem.ECastTick=tick;}
      if (follow) {mem[slot+'Target']=target?.id;mem[slot+'Point']=point || here;mem[slot+'Origin']=here;}
    }
    if (cid==='nunu' && slot==='W') {mem.snowTarget=target?.id;mem.snowTick=tick;}
    if (cid==='ksante' && slot==='W' || cid==='briar' && slot==='E') mem.brace={tick,targetId:target?.id};
    if (primitive(slot,'P11')) mem.channel={slot,tick,targetId:target?.id,point};
    return true;
  }
  function shot(slot,target=enemy) {
    if (!target || !ready(slot)) return false;
    const p=slot==='R' && beam || kit[slot].primitives[0];
    if (slot==='R' && beam && !beamAllowed(ctx,order,target,beam)) return false;
    const locked=max(target.rootedTicks || 0,target.stunnedTicks || 0,target.suppressedTicks || 0,target.airborneTicks || 0);
    const delay=slot==='R' && beam ? max(0,(p.castDelayTicks || 0)-locked) : 0;
    const pos=delay ? {x:clip(target.position.x+target.velocity.x*delay),y:clip(target.position.y+target.velocity.y*delay)} : target.position;
    const fixed=slot==='R' && beam && locked>=(p.castDelayTicks || 0)+Math.ceil(gapTo(target)/p.projectileSpeed);
    const aim=!fixed && p.projectileSpeed && ctx.math.predictIntercept(here,pos,target.velocity,p.projectileSpeed) || target.position;
    if (p.blockedByMinions && ctx.math.isBlockedByMinion(here,aim,p.width)) return false;
    return cast(slot,target,aim);
  }
  function aa(target=enemy) {
    if (!target || !target.hp || protectedTarget(target) || h.blindedTicks || h.attackWindupTicks || h.attackCooldownTicks || h.resourceType==='ammo' && !h.resource || gapTo(target)>ar+43) return false;
    action.cast={slot:'AA',targetUnitId:target.id};action.move=stopMove();return true;
  }
  function cluster(radius,range) {
    let center,count=1;
    for (let i=0;i<foes.length;i++) for (let j=i;j<foes.length;j++) {
      const a=foes[i].position,b=foes[j].position;
      if (dist(a,b)>radius*2) continue;
      const p={x:round((a.x+b.x)/2),y:round((a.y+b.y)/2)};
      if (dist(here,p)>range || !safe(p)) continue;
      const n=foes.filter(e=>dist(e.position,p)<=radius).length;
      if (n>count) {count=n;center=p;}
    }
    return center;
  }
  const incoming=()=>sense.activeSkillshots.find(s=>s.geometry.shape==='line' && (s.velocity.x || s.velocity.y) && threatens(s,order.side,here,16));
  function wallBehind(target,slam,origin=here) {
    const d=dist(origin,target.position);
    for (let step=48;step<slam.knockbackDistance+48;step+=48) if (!ctx.nav.isWalkable(offset(origin,target.position,d+min(step,slam.knockbackDistance)))) return true;
    return false;
  }
  function grapple(target) {
    if (!target || !safe(target.position) || order.hold) return false;
    const clearance=require('@arena/sdk/grapple-clearance'), gap=gapTo(target);
    let best,score=-Infinity;
    for (let i=0;i<16;i++) {
      const a=i*Math.PI/8,dx=Math.cos(a),dy=Math.sin(a);
      for (let r=25;r<=800;r+=25) {
        const wall={x:round(here.x+r*dx),y:round(here.y+r*dy)};
        if (wall.x<0 || wall.x>16000 || wall.y<0 || wall.y>16000) break;
        if (ctx.nav.isWalkable(wall) || clearance[min(255,Math.floor(wall.y*256/16000))].includes(min(255,Math.floor(wall.x*256/16000)))) continue;
        if (r>=180 && r<=780 && safe(wall)) for (const sign of [-1,1]) {
          let nearest=Infinity,steps=0;
          for (let j=1;j<=6;j++) {
            const angle=a+sign*45*j/r, p={x:round(wall.x-r*Math.cos(angle)),y:round(wall.y-r*Math.sin(angle))};
            if (p.x<0 || p.x>16000 || p.y<0 || p.y>16000 || !ctx.nav.isWalkable(p) || !safe(p) || dist(p,target.position)<85) break;
            nearest=min(nearest,dist(p,target.position));steps++;
          }
          const value=gap-nearest+steps*15;
          if (steps>=3 && (nearest<=650 || nearest<gap-80) && value>score) {score=value;best={wall,dir:{x:round(sign*dy*1000),y:round(-sign*dx*1000)}};}
        }
        break;
      }
    }
    if (!best || !cast('E',undefined,best.wall,800)) return false;
    action.move={mode:'step_dir',dir:best.dir};return true;
  }
  function use(slot,target=enemy) {
    if (!ready(slot)) return false;
    const skill=kit[slot], part=id=>primitive(slot,id), fc=(...args)=>cast(slot,...args), primary=skill.primitives[0];
    const gap=target?gapTo(target):Infinity, range=reach(slot);
    if (cid==='belveth' && slot==='R' && sense.companions?.some(c=>c.owner===h.seatId && c.variant==='void_coral' && c.expiresTick>tick && gapTo(c)<=500)) return false;
    if (cid==='karthus' && slot==='E' && h.skills.E.activeUntil>tick || cid==='singed' && slot==='Q' && h.stacks?.poisonTrail) return false;
    if (cid==='akshan' && slot==='E') return grapple(target);
    if (target && (cid==='irelia' && slot==='E' || cid==='zoe' && slot==='Q')) return fc(target);
    if (target && primitive('R','P28')?.formId==='cougar' && h.transformedUntil>tick && part('P07')) return safe(target.position) && fc(target,target.position,mark(target,null,'hunted')?750:part('P07').dashDistance);
    if (cid==='lissandra' && slot==='R') return h.hp<h.maxHp*.42 && foes.some(e=>gapTo(e)<=500)?fc(h,here):target && fc(target);
    if (cid==='xayah' && slot==='E' && (sense.companions?.filter(c=>c.owner===h.seatId && c.variant==='spell_shard' && c.expiresTick>tick).length || 0)<2) return false;
    if (cid==='swain' && slot==='E' && recast(slot)) return fc(target,target?.position || here,Infinity);
    const follow=part('P23');
    if (recast(slot) && follow) {
      const kind=follow.followup.kind;
      if (kind==='swap') {
        const p=follow.followup.anchor==='cast_origin'?mem[slot+'Origin']:companion(part('P27')?.companionKind || 'shadow')?.position;
        if (!p || !safe(p)) return false;
        if (follow.trackMissile && target && h.hp>=h.maxHp*.42) return dist(p,target.position)<=340 && dist(p,target.position)+120<gap && fc(target,p,Infinity);
        return h.hp<h.maxHp*.4 && foes.every(e=>dist(p,e.position)>gapTo(e)) && fc(undefined,p,Infinity);
      }
      if (kind==='detonate') {
        if (cid==='ornn' && slot==='R') return target && fc(target,cluster(250,1500) || target.position,Infinity);
        if (cid==='riven' && slot==='R') return target && gap<=1020 && (target.hp<target.maxHp*.58 || executes(slot,target) || h.skills.R.recastUntil-tick<=25) && fc(target,target.position,Infinity);
        const p=follow.trackMissile?sense.activeSkillshots.find(s=>s.sourceId===h.id && s.primitiveId==='P02')?.position:skill.targeting==='self'?here:mem[slot+'Point'];
        return p && foes.some(e=>dist(p,e.position)<=follow.followup.radius) && fc(undefined,p,Infinity);
      }
      if (kind==='dash_to_mark') {
        if (follow.trigger==='cast') {
          const limit=cid==='camille'?820:750, t=engage.filter(e=>gapTo(e)<=limit).sort((a,b)=>a.hp-b.hp)[0];
          return t && fc(t,t.position,limit);
        }
        const id=part('P30')?.markId || part('P22')?.markId || cid+'_'+slot.toLowerCase();
        const t=engage.find(e=>ownMark(e,null,id)) || engage.find(e=>mark(e,null,id)) || engage.find(e=>!e.marks && e.id===mem[slot+'Target']);
        return t && fc(t,t.position,Infinity);
      }
    }
    if (part('P26')) return engage.some(e=>e.airborneTicks>0 && fc(e));
    if (part('P09')) {
      if (primary.id==='P06' && primary.angleDeg===360 && skill.targeting==='self') return foes.some(e=>gapTo(e)<=primary.range+43 && (executes(slot,e) || h.hp<h.maxHp*.7 || foes.length>=2)) && fc();
      const missile=incoming();
      return missile && fc(undefined,skill.targeting==='self'?undefined:offset(here,missile.position,80),Infinity);
    }
    const global=part('P16');
    if (global?.effect?.kind==='ally_arrival') {
      const fight=ctx.allies.find(a=>a.hp && a.hp<a.maxHp*.8 && foes.some(e=>dist(a.position,e.position)<=global.radius+150));
      return fight && fc(fight);
    }
    if (global?.effect?.kind==='beam') {
      const assist=foes.filter(e=>gapTo(e)<=global.range && (slot!=='R' || beamAllowed(ctx,order,e,beam)))
        .sort((a,b)=>Number(executes(slot,b))-Number(executes(slot,a)) || gapTo(a)-gapTo(b))
        .find(e=>executes(slot,e) || gapTo(e)>3200 && beam || ctx.allies.some(a=>a.hp && dist(a.position,e.position)<=a.stats.attackRange+150));
      if (assist && shot(slot,assist)) return true;
    }
    const aid=part('P17'), pet=part('P27'), attach=pet?.command?.kind==='attach' && pet.command.target==='ally';
    if (aid && skill.targeting==='self') {
      const hurt=aid.radius>1 && ctx.allies.some(a=>a.hp && a.hp<a.maxHp*.5 && gapTo(a)<=aid.radius);
      return (hurt || (aid.mode==='heal'?h.hp<h.maxHp*.65:gap<=max(350,ar+160,...skill.primitives.map(p=>p.radius || 0)))) && fc();
    }
    let team=skill.targetTeam || (attach?'ally':undefined);
    if (!team && aid) {
      if (primary.id==='P17') team=skill.targeting==='unit' && part('P04')?'either':'ally';
      else if (primary.id==='P27' || primary.id==='P07' && skill.targeting==='unit') team='ally';
      else if (aid.radius>1 && ['P02','P07'].includes(primary.id)) team='either';
    }
    if (team==='ally' || team==='either') {
      const leap=primary.id==='P07' && !order.atShop && !order.returningToShop && !(action.move?.mode==='path_to' && inFountain(action.move.target));
      const payload=attach || aid?.mode==='shield' || skill.targeting==='unit' && !!part('P18');
      const friend=friendFor(range,payload,a=>!(leap && inFountain(a.position) && !threatenedAt(a.position) && !threatenedAt(here)) && (payload || aid?.mode!=='heal' || a.hp<a.maxHp));
      if (friend && fc(friend)) return true;
      if (team==='ally') return skill.targeting==='unit' && (part('P18') || part('P28') || part('P29') || primary.id==='P17' && aid?.mode==='shield') && h.hp<h.maxHp*.5 && fc(h);
    }
    if (!target) return false;
    if (part('P15')) return foes.some(e=>gapTo(e)<=range && executes(slot,e) && fc(e));
    const charge=part('P20'),pull=part('P21');
    if (charge) return fc(target,cluster(charge.radius,charge.range) || target.position);
    if (pull) {
      if (pull.center==='point') return fc(target,cluster(pull.radius,pull.range) || target.position);
      const center=pull.center==='companion'?companion('orb')?.position || here:here;
      return foes.some(e=>dist(center,e.position)<=pull.radius) && fc(undefined,center,0,center);
    }
    const delayed=part('P30'),stacks=part('P22'),slam=part('P25');
    if (delayed) return !mark(target,null,delayed.markId) && fc(target);
    if (stacks) {
      const r=range || ar+43, t=engage.filter(e=>gapTo(e)<=r).sort((a,b)=>mark(b,null,stacks.markId)-mark(a,null,stacks.markId))[0];
      return t && fc(t,t.position,r);
    }
    if (slam && primary===slam && slam.radius && skill.targeting==='direction') {
      const near=foes.filter(e=>gapTo(e)<=slam.radius+43);
      if (!near.length || sense.visibleEnemies.some(e=>e.hp && gapTo(e)<=slam.radius+43 && order.protectedFoe?.(e))) return false;
      const prey=near.includes(target)?target:near[0], a=Math.atan2(prey.position.y-here.y,prey.position.x-here.x);
      let best=a,pins=0;
      for (let i=0;i<8;i++) {
        const angle=a+i*Math.PI/4, dx=Math.cos(angle)*100, dy=Math.sin(angle)*100;
        const n=near.filter(e=>wallBehind(e,slam,{x:e.position.x-dx,y:e.position.y-dy})).length;
        if (n>pins) {pins=n;best=angle;}
      }
      return (pins || near.length>=2 || h.hp<h.maxHp*.65 || executes(slot,prey)) && fc(prey,{x:clip(here.x+100*Math.cos(best)),y:clip(here.y+100*Math.sin(best))});
    }
    if (slam && (primary.id==='P25' || slam.wallSlamStunTicks || slam.wallDamage)) return gap<=range && (slam.pathKnockupTicks || gap<ar*.65 || wallBehind(target,slam)) && fc(target);
    if (part('P29') || skill.resetsAutoAttack) return h.attackCooldownTicks>0 && !h.attackWindupTicks && gap<=ar+80 && fc(target,target.position,ar+80,here,true);
    const form=part('P28');
    if (form) {
      if (skill.targeting==='unit') return fc(target);
      if (primary!==form && skill.targeting!=='self') return shot(slot,target);
      if (!form.durationTicks && form.attackRange) {
        const active=h.transformedUntil>tick, alternate=active?mem.baseRange:form.attackRange;
        if (!alternate) return false;
        const cougar=form.formId==='cougar', leap=cougar && h.skills.W.rank?mark(target,null,'hunted')?750:375:0;
        if (cougar && !active && (h.hp<h.maxHp*.4 || !safe(target.position))) return false;
        const change=alternate>ar?gap>max(ar+40,leap) && gap<alternate+200:gap<alternate+60 || cougar && gap<=leap && safe(target.position) && h.hp>h.maxHp*.4;
        if (!change && !(cougar && active && h.hp<h.maxHp*.4 && h.skills.E.rank)) return false;
        if (!active) mem.baseRange=ar;
        return fc();
      }
      return !(h.transformedUntil>tick) && gap<=(form.attackRange || max(ar+180,700)) && fc();
    }
    if (pet) {
      const owned=companion(pet.companionKind), command=pet.command.kind;
      if (command==='recall') return owned && gap<430 && gapTo(owned)>400 && fc();
      if (command==='swap') return owned && safe(owned.position) && dist(owned.position,target.position)+150<gap && fc();
      if (command==='attach') return fc(attach?ally || h:h);
      if (command==='spawn' && owned && dist(owned.position,target.position)<120) return false;
      if (command==='spawn' && pet.companionKind==='pet' && skill.targeting==='point' && gap>range && ['malzahar','ivern'].includes(cid)) {
        const p=offset(here,target.position,range-1);
        return dist(p,target.position)<=(cid==='ivern'?900:1000) && safe(p) && ctx.nav.isWalkable(p) && fc(undefined,p);
      }
      return fc(target);
    }
    if (skill.targeting==='self') return gap<=max(range,ar+160) && fc();
    return shot(slot,target);
  }
  function sequence(orderSlots,allowed,target=enemy) {
    const list=Array.from(orderSlots), choices=allowed?list.filter(k=>allowed.includes(k)):preferences[cid] || list;
    return choices.some(k=>(recast(k) || h.skills[k].stage>0) && use(k,target)) || choices.some(k=>use(k,target));
  }
  return {ctx,h,here,tick,kit,sense,action,mem,order,foes,enemy,enemyDistance:enemy?gapTo(enemy):Infinity,ally,companion,primitive,recast,ready,stage,reach,cast,shot,aa,mark,cluster,incoming,threatens,executes,use,sequence,dist,gapTo,offset,hitsLine,safe,wallBehind,inFountain,threatenedAt};
}
function channel(ctx,action,order,mem) {
  const h=ctx.self, previous=mem.channel;
  const slot=slots.find(k=>h.skills[k].charging || k===previous?.slot && h.skills[k].charging===undefined);
  if (!slot) {delete mem.channel;return false;}
  const parts=ctx.myHeroSpec[slot].primitives, s=h.skills[slot];
  if (h.championId==='galio' && slot==='W' && s.charging) {
    const taunt=parts.find(p=>p.id==='P06' && p.control?.kind==='taunt');
    if (taunt) {
      const r=200+round((taunt.range-200)*max(0,min(1,(s.chargeTicks-1)/39)));
      const t=ctx.sense.visibleEnemies.find(e=>e.hp && dist(h.position,e.position)<=r);
      delete action.cast;
      if (s.chargeTicks>=1 && t) action.cast={slot,targetUnitId:t.id,targetPos:t.position};
      return true;
    }
  }
  const p=parts.find(x=>x.id==='P11');
  if (previous?.slot!==slot) mem.channel={slot,tick:ctx.tick};
  const elapsed=s.chargeTicks ?? ctx.tick-mem.channel.tick;
  if (!p || s.charging===undefined && elapsed>p.maxChargeTicks) {delete mem.channel;return false;}
  const fixed=h.championId==='sion' && slot==='Q' || p.minRange>=p.range-30;
  if (fixed) {action.move=stopMove();delete action.cast;}
  if (elapsed<p.minChargeTicks) return true;
  const r=p.minRange+round((p.range-p.minRange)*min(1,(elapsed-p.minChargeTicks)/max(1,p.maxChargeTicks-p.minChargeTicks)));
  const foes=ctx.sense.visibleEnemies.filter(e=>e.hp && !e.stasisTicks && !order.protectedFoe?.(e));
  const choices=[foes.find(e=>e.id===previous?.targetId),order.focus,...foes,order.target].filter(t=>t?.hp>0 && !(t.seatId && (t.stasisTicks || order.protectedFoe?.(t))));
  const target=choices.find(t=>dist(h.position,t.position)<=r) || choices[0];
  if (fixed && target && dist(h.position,target.position)<=p.range-65 && elapsed<min(20,p.maxChargeTicks-2) && !foes.some(e=>dist(h.position,e.position)<=(e.attackRange || 175)+85 && h.hp+h.shield<=(e.attackDamage || 0)*100/(100+max(0,h.stats.armor)))) return true;
  const release=elapsed>=p.maxChargeTicks-1, aim=target?.position || previous?.point || release && (order.anchor || h.position);
  if (aim && (dist(h.position,aim)<=r || release)) {
    action.cast={slot,targetPos:aim,...(target && {targetUnitId:target.id})};delete mem.channel;
  }
  return true;
}
function walk(f,target) {
  const {h,order:o,action,ctx,here,safe,gapTo,mem}=f;
  if (!target || action.cast?.slot==='AA' || !h.lolRules && !h.attackCooldownTicks) return;
  if (h.attackWindupTicks) {action.move=stopMove();return;}
  const step=h.stats.moveSpeed/10, point=target.position, gap=gapTo(target), range=h.stats.attackRange;
  if (gap>range && o.defense && action.intentTag==='守卫高地' && target.id!==o.target?.id) return;
  const bot=o.role==='bot' && range>=400, task=o.target;
  const supported=u=>ctx.allies.some(a=>a.hp && dist(a.position,u.position)<=a.stats.attackRange+220);
  const baseMove=action.move;
  const next=p=>{const leg=ctx.nav.findPath(here,p)[0] || p;return offset(here,leg,min(step,dist(here,leg)));};
  if (task?.hp && !task.seatId && gap>range+43 && !supported(target)) {
    if (bot && o.lanePhase && (o.holdForFarm || o.avoidTrade || o.declinedTrade)) return;
    if (o.farmThreatPad && task.lane && o.enemiesNear>=o.alliesNear && gap<=max(1150,range+450)) {
      const p=next(point);
      if (o.enemies.some(e=>e.hp && dist(p,e.position)<min(gapTo(e),max((e.attackRange || 450)+o.farmThreatPad,e.id===o.focus?.id?o.waveThreatGap || 0:0)))) return;
    }
    if (baseMove?.mode==='path_to' && gap>range+43+step) {
      const goal=baseMove.target, opposed=(point.x-here.x)*(goal.x-here.x)+(point.y-here.y)*(goal.y-here.y)<0;
      const finish=gap<=range+220 && (target.hp<target.maxHp*.30 || target.hp<=h.stats.attackDamage*3);
      if (opposed && !finish && (gapTo(task)<gap || supported(task) || task.lane && o.enemiesNear>=o.alliesNear && target.attackRange>range)) return;
    }
  }
  const recovering=bot && mem.orbit?.dir===-1 && ctx.tick<mem.orbit.until+3 && gap<=range+180;
  const restrained=bot && (o.avoidTrade || o.holdForFarm || o.laneDisengage || recovering);
  const direct=baseMove?.mode==='path_to' && (dist(baseMove.target,point)<5 || task?.seatId && dist(baseMove.target,task.position)<5);
  if (!h.attackCooldownTicks) {
    if (restrained) {if (recovering && direct) action.move=stopMove();return;}
    if (gap>range+35 && gap<=max(1150,range+450) && safe(point)) action.move=walkTo(point);
    return;
  }
  const back=offset(here,point,-max(12,step));
  const danger=target.dashing || target.attackRange<400 && gap<range-55 || o.enemiesNear>o.alliesNear && gap<(target.attackRange || 450)+80;
  const retreat=range>=400 && (bot?gap<range-160 || danger && gap<range-40:gap<range-40);
  if (retreat && safe(back) && ctx.nav.isWalkable(back) && !ctx.sense.activeSkillshots.some(s=>threatens(s,o.side,back,6))) {
    action.move={mode:'step_dir',dir:{x:here.x-point.x,y:here.y-point.y}};
    if (bot) mem.orbit={id:target.id,dir:-1,until:ctx.tick+6};
  } else if (gap>range+(bot?80:0) && gap<=max(900,range+350) && safe(point) && !restrained) {
    action.move=walkTo(point);
    if (bot) mem.orbit={id:target.id,dir:1,until:ctx.tick+9};
  } else if (bot && (task?.seatId || direct)) action.move=stopMove();
  if (range>=400 && task?.seatId && action.move?.mode==='path_to' && dist(action.move.target,point)<5) {
    const p=next(point);
    if (o.enemies.some(e=>e.hp && e.attackRange<400 && dist(p,e.position)<min(range-35,gapTo(e)))) action.move=baseMove?.mode==='step_dir'?baseMove:stopMove();
  }
}
function profile(ctx,mem,h) {
  const cache=mem.profiles ||= {};
  if (!(h.championId in cache)) cache[h.championId]=ctx.tactics?.heroSpec?.(h.championId);
  return cache[h.championId];
}
function observe(ctx,mem) {
  mem.enemyFlashReadyAt ||= {};mem.enemyUltReadyAt ||= {};mem.seenR ||= {};
  for (const e of ctx.sense.visibleEnemies) for (const c of e.observedCasts || []) {
    const id=e.seatId;
    if (c.summonerSpell==='flash') mem.enemyFlashReadyAt[id]=max(mem.enemyFlashReadyAt[id] || 0,c.tick+6000);
    if (c.slot==='R' && (mem.seenR[id] ?? -1)<c.tick) {
      mem.seenR[id]=c.tick;
      const ranks=profile(ctx,mem,e)?.kit?.R?.cooldownTicksByRank;
      if (ranks) mem.enemyUltReadyAt[id]=c.tick+ranks[min(ranks.length-1,e.level>=16?2:e.level>=11?1:0)];
    }
  }
}
function pitFight(ctx,o,pit,foes,force) {
  if (o.secure || o.disengaging || o.laneDisengage || o.pitScreen) return;
  const report=o.pitLedger?.monsterId===pit.id ? o.pitLedger : syncPit(ctx,o,pit);
  o.obj=pit;
  if (report.inCommitFinishWindow) {
    o.pitMode='burn';o.stopPitBurn=o.contestedPit=false;o.target=pit;
    return;
  }
  if (report.shouldTurnAndFight) {
    o.pitMode='peel';o.stopPitBurn=o.contestedPit=true;
    const diver=foes.find(e=>e.id===report.primaryFocusId) || foes.find(e=>report.pitBreachers.includes(e.id)) ||
      foes.filter(e=>dist(e.position,report.pitCenter)<=1450).sort((a,b)=>a.hp-b.hp)[0];
    if (diver) force(diver);
    return;
  }
  if (report.canZoneWithOneFrontliner && report.zonerSeatId===ctx.self.seatId && !ctx.self.summoners.some(s=>s.spell==='smite')) {
    const points=report.zoneChokes.filter(p=>ctx.nav.isWalkable(p) && o.safeLanding(p));
    const enemy=foes.filter(e=>dist(e.position,report.pitCenter)<=1950).sort((a,b)=>dist(a.position,report.pitCenter)-dist(b.position,report.pitCenter))[0];
    if (enemy) {
      o.zoneAt=points.sort((a,b)=>dist(a,enemy.position)-dist(b,enemy.position))[0];
      if (o.zoneAt && dist(enemy.position,o.zoneAt)<=550) force(enemy);
    }
  }
}
function field(ctx,o,mem,action) {
  if (o.defense || o.criticalBase || o.freeSiege || o.pitScreen) return;
  const {self:h,tick,sense,tactics}=ctx, here=h.position, gap=e=>dist(here,e.position);
  const foes=sense.visibleEnemies.filter(e=>e.hp && !e.stasisTicks && !(tactics?.stasisTicks?.(e.id)>0) && !o.protectedFoe?.(e) && o.safeLanding?.(e.position)!==false);
  const duty=o.directive?.comboRole, book=ctx.playbook || {};
  const localCarry=o.role==='bot' && (['cleanup_carry','peel_warden'].includes(duty) || book.protectedCarrySeat===h.seatId);
  const locked=ctx.comms.activeContract?.status==='LOCKED_CONTRACT' && (o.request?.tactic || o.request?.intent);
  const pit=o.obj?.hp>0 && pits[o.obj.kind] && gap(o.obj)<=1950 ? o.obj :
    sense.monsters.find(m=>pits[m.kind] && m.hp>0 && m.hp<m.maxHp && gap(m)<1550 &&
      ctx.allies.some(a=>a.hp && dist(a.position,m.position)<=1550) && o.pitReady?.(m.position)!==false);
  const soon=o.preEpicPit && o.preEpicEta>0 && o.preEpicEta<=700 && dist(here,o.preEpicPit)<5200;
  if (!foes.length && !soon && !pit && locked!=='BAIT_TRAP' && !mem.retreat && !sense.activeSkillshots.length) return;
  const friends=ctx.allies.filter(a=>a.hp && gap(a)<1750);
  let frame;
  const burst=e=>{
    frame ||= combat(ctx,action,o,mem);
    return max(0,...slots.filter(k=>frame.ready(k) && gap(e)<=frame.reach(k)+65).map(k=>ctx.math.estimateDamage(k,e.id)))+(!h.attackCooldownTicks && gap(e)<=h.stats.attackRange+65?ctx.math.estimateDamage('AA',e.id):0);
  };
  const force=e=>{o.fieldTarget=o.target=o.focus=e;o.hold=o.avoidTrade=o.holdForFarm=false;};
  if (pit) {
    pitFight(ctx,o,pit,foes,force);
    if (o.fieldTarget || o.secure || o.zoneAt || o.pitMode==='steal') return;
  }
  if (o.secure || o.pitMode) return;
  const danger=e=>(e.attackRange || 125)<350 && e.transformedUntil>tick && e.transformedUntil<Number.MAX_SAFE_INTEGER && gap(e)<=950 && e.hp+(e.shield || 0)>burst(e);
  const threat=foes.find(danger);
  const zone=sense.activeSkillshots.find(s=>s.side!==o.side && s.primitiveId==='P19' && s.ticksToExpire>0 && s.geometry.center && dist(here,s.geometry.center)<=s.geometry.radius+200+h.stats.moveSpeed/10+2 && !foes.some(e=>e.id===s.sourceId && e.hp+(e.shield || 0)<=burst(e)));
  if (zone) {
    const center=zone.geometry.center, distance=zone.geometry.radius+200;
    if (dist(here,center)<=distance) {
      mem.retreat={pos:center,id:zone.sourceId,zoneId:zone.id,until:tick+min(16,zone.ticksToExpire)};
      o.kiteOut=center;
    } else o.zoneEdge={center,distance};
    return;
  }
  if (threat) {mem.retreat={pos:threat.position,id:threat.id,until:tick+16};o.kiteOut=threat.position;return;}
  if (mem.retreat && !mem.retreat.zoneId && tick<mem.retreat.until && foes.some(e=>e.id===mem.retreat.id && e.transformedUntil>tick && gap(e)<750) && ![h,...friends].some(a=>slots.some(k=>a.skills[k].rank && !a.skills[k].cooldownTicks && (a===h?ctx.myHeroSpec:profile(ctx,mem,a)?.kit)?.[k].primitives.some(p=>p.control || p.knockupTicks || p.stunTicks)))) {o.kiteOut=mem.retreat.pos;return;}
  delete mem.retreat;
  if (o.lanePhase && o.role==='bot' && o.holdForFarm && !o.contestedPit && !foes.some(e=>gap(e)<300)) return;
  if (soon && o.pitReady?.(o.preEpicPit)!==false && !(o.role==='bot' && o.lanePhase && !o.waveCrashed) && ctx.nav.isBrush(here) && friends.filter(a=>gap(a)<400 && [.33,.67,1].every(t=>ctx.nav.isBrush({x:round(here.x+(a.position.x-here.x)*t),y:round(here.y+(a.position.y-here.y)*t)}))).length>=2) {
    if (sense.wards.some(w=>w.side!==o.side && dist(here,w.position)<650)) delete mem.swept;
    else {
      if ([h,...friends].some(a=>a.sweeperTicksRemaining && gap(a)<=400) || sense.wards.some(w=>w.side===o.side && w.kind==='control' && dist(here,w.position)<w.visionRadius)) mem.swept={pos:here,until:tick+100};
      o.baitReady=mem.swept?.until>tick && dist(here,mem.swept.pos)<200;
    }
  }
  if (locked==='BAIT_TRAP' && dist(here,o.request.rallyPos)<750 || o.baitReady) {
    if (o.siege && o.structure || o.disengaging) return;
    frame ||= combat(ctx,action,o,mem);
    const r=max(h.stats.attackRange+50,...slots.filter(k=>frame.ready(k)).flatMap(k=>ctx.myHeroSpec[k].primitives.filter(p=>p.control || p.stunTicks || p.knockupTicks).map(p=>p.range || p.radius || p.dashDistance || 0)));
    const face=foes.find(e=>gap(e)<=r);
    if (face) force(face);
    else if (ctx.nav.isBrush(here) || !foes.some(e=>gap(e)<=(e.attackRange || 125)+65)) o.ambushHoldFire=true;
    return;
  }
  if (localCarry || o.disengaging || o.laneDisengage) return;
  const carries=foes.filter(e=>{
    if (gap(e)>1800) return false;
    const spec=profile(ctx,mem,e);
    return spec?spec.class==='Marksman' || spec.class==='Mage' && (e.attackRange>=400 || e.abilityPower>e.attackDamage) || book.priorityTargets?.[0]===e.seatId && (e.attackDamage>150 || e.abilityPower>150):['3','4'].includes(e.seatId[1]);
  });
  const exposure=e=>gap(e)-(mem.enemyUltReadyAt[e.seatId]>tick?550:0);
  const victim=carries.filter(e=>gap(e)<1700 && mem.enemyFlashReadyAt[e.seatId]>tick && !sense.enemyScoreboard?.find(s=>s.seatId===e.seatId)?.lastKnownInventory?.includes('zhonya_hourglass')).sort((a,b)=>exposure(a)-exposure(b)).find(e=>(!o.holdForFarm || locked==='GANK') && (!o.hold || o.enemiesNear<=o.alliesNear) || e.hp+(e.shield || 0)<=burst(e));
  if (locked==='GANK' && o.request.targetId) {if (victim?.id===o.request.targetId) force(victim);return;}
  if (victim && (['primary_engage','secondary_followup'].includes(duty) || book.priorityTargets?.includes(victim.seatId) && victim.hp+(victim.shield || 0)<=burst(victim))) {force(victim);return;}
  const target=victim || carries[0];
  if (!target || friends.length<2 && locked!=='WOMBO_ENGAGE') return;
  const cls=mem.selfClass || profile(ctx,mem,h)?.class;
  if (!(duty==='side_split_flank' || cls==='Assassin' || cls==='Fighter' && slots.some(k=>ctx.myHeroSpec[k].primitives.some(p=>p.id==='P07')))) return;
  const front=friends.find(a=>a.seatId===book.primaryEngageSeat);
  if (target.hp+(target.shield || 0)<=burst(target) || front && foes.some(e=>dist(front.position,e.position)<460 && (e.stunnedTicks || e.airborneTicks || e.rootedTicks || front.attackWindupTicks || front.castLockTicksRemaining))) {force(target);return;}
  const route=mem.flank;
  if (route?.id===target.id && dist(target.position,route.origin)<=125 && tick<route.until) {
    if (route.waitHp>h.hp) route.exposedUntil=tick+35;
    if (route.exposedUntil>tick) return;
  } else mem.flank={id:target.id,origin:target.position,until:tick+35,pos:require('@arena/sdk/tower-safety').macroTactics(ctx).flankCorridors(target.position)[0]?.pos};
  o.flankAt=mem.flank.pos;
  mem.flank.waitHp=o.flankAt && dist(here,o.flankAt)<=85?h.hp:0;
}
module.exports=Object.assign(combat,{basicMissile,threatens,movementLocked,mobilityBlocked,offset,dist,walkTo,stopMove,slots,summoner,channel,walk,observe,field,beamAllowed,flyingBeam});
