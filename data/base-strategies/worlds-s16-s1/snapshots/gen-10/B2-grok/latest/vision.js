const walkTo=target=>({mode:'path_to',target});
const stopMove=()=>({mode:'stop'});
const {min,max,round,hypot,abs} = Math;
const activate=(item,targetPos)=>({slot:'ITEM_ACTIVE',targetUnitId:item,...(targetPos && {targetPos})});
const wardSites = [[6198,9600],[9185,6463],[2267,11520],[10660,2167],[585,12898],[1540,14460],[3103,15415],[3238,7338],[3728,5668],[7900,3358],[6980,5205],[9803,6400],[6815,9538],[13733,4480],[5340,13833],[15415,3103],[14460,1540],[12898,585],[12763,8663],[12273,10333],[8100,12643],[9020,10795],[11750,3650],[4250,12350]].map(([x,y])=>({x,y}));
let prePit;
function preEpicPit(ctx,o) {
  if (!o.dist || o.role!=='jungle') return;
  const here=ctx.self.position, t=ctx.tick, dist=o.dist;
  const spots=[{name:'dragon',x:11750,y:3650},{name:'baron',x:4250,y:12350}];
  let best, gap=9001;
  for (const pit of spots) {
    const g=dist(here,pit);
    if (g>9000 || g>=gap) continue;
    let open=false, eta=Infinity;
    const kinds=pit.name==='dragon' ? ['elemental_dragon','elder_dragon'] : ['voidgrubs','herald','baron'];
    const live=ctx.sense.monsters?.some(m=>m.hp>0 && kinds.includes(m.kind) && dist(here,m.position)<=9000);
    if (pit.name==='dragon') {
      for (let s=6000;s<=t+1200 && s<52000;s+=6000) if (t>=s-1200 && t<=s+900) { open=true; eta=min(eta,Math.max(0,s-t)); }
    } else {
      const times=[9600,18000];
      for (let s=24000;s<52000;s+=7200) times.push(s);
      for (const s of times) if (t>=s-1200 && t<=s+1800) { open=true; eta=min(eta,Math.max(0,s-t)); }
    }
    if (live) { open=true; eta=0; }
    if (open && (eta<=600 || g<=2200)) { best={name:pit.name,x:pit.x,y:pit.y,eta}; gap=g; }
  }
  return best;
}
function refreshPrePit(ctx,o) { prePit=preEpicPit(ctx,o); }
function epicWardWindow(o,h) {
  if (prePit && o.dist && o.dist(h.position,prePit)<=9000) return true;
  const obj=o.obj;
  if (!obj || !o.dist) return false;
  const live=obj.hp==null || obj.hp>0;
  return live && o.dist(h.position,obj.position)<=1800 &&
    (o.epic || o.activePit || o.pitInvitation || ['elemental_dragon','elder_dragon','baron','herald','voidgrubs'].includes(obj.kind));
}
function placePreEpicWard(ctx,action,o,mem) {
  const h=ctx.self, here=h.position, d=o.dist;
  if (!prePit || !h.lolRules || !h.hp || h.recallTicksRemaining || h.castLockTicksRemaining>0 ||
      action.shopOp || action.move?.mode==='recall' || o.towerEscape || o.returningToShop || o.defense || o.atShop ||
      ['Q','W','E','R'].some(k=>h.skills[k].charging)) return;
  const camp=o.obj;
  if (o.secure && camp?.hp>0 && camp.hp<=(h.smiteDamage||600) && d(here,camp.position)<=550) return;
  const slot=action.cast?.slot;
  if (slot && slot!=='AA' && (String(slot).startsWith('SUMMONER') || slot==='ITEM_ACTIVE' || slot==='WARD')) return;
  if (action.instantCast && (String(action.instantCast.slot||'').startsWith('SUMMONER') || action.instantCast.slot==='ITEM_ACTIVE')) return;
  const key=prePit.name+':'+Math.floor(ctx.tick/600);
  if (mem.preEpicAim && ctx.sense.wards.some(w=>w.owner===h.seatId && d(w.position,mem.preEpicAim)<=80)) {
    mem.preEpicWard=key; mem.preEpicAim=undefined;
  }
  const nearObjective=ctx.sense.wards.filter(w=>w.owner===h.seatId && d(w.position,prePit)<1800).length;
  if (nearObjective>=2 || mem.preEpicWard===key && ctx.tick-(mem.preEpicWardTick||0)<80) return;
  if (o.firstClear && prePit.eta>80 && d(here,prePit)>900) return;
  if (ctx.sense.visibleEnemies.some(e=>e.hp && d(here,e.position)<=600)) return;
  if (camp?.hp>0 && camp.hp<=(h.smiteDamage||600) && d(here,camp.position)<=550) return;
  let item=h.inventory.find(i=>i && !i.cooldownTicks && i.itemId==='control_ward');
  if (item && ctx.sense.wards.some(w=>w.owner===h.seatId && w.kind==='control')) item=undefined;
  const trinket=!item && !h.heraldEye && h.wardCharges>0 && h.trinket==='stealth_ward';
  if (!item && !trinket) return;
  if (trinket && ctx.sense.wards.filter(w=>w.owner===h.seatId && w.kind==='stealth' && w.ticksRemaining>200).length>=3) return;
  const reach=item?600:650;
  if (d(here,prePit)>reach+250 && !o.clearingCamp && !(camp?.hp>0 && d(here,camp.position)<=650) && !(camp?.hp>0 && camp.hp<camp.maxHp*0.35 && d(here,camp.position)<=800)) {
    const base=o.fountain||{x:o.side==='blue'?1620:14380,y:o.side==='blue'?1620:14380};
    const dx=base.x-prePit.x, dy=base.y-prePit.y, len=hypot(dx,dy)||1;
    const soloBaron=prePit.name==='baron' && ctx.allies.filter(a=>a.hp>a.maxHp*0.45 && d(a.position,prePit)<=1600).length<2;
    const back=soloBaron?1200:450;
    const staging={x:round(max(80,min(15920,prePit.x+dx*back/len))),y:round(max(80,min(15920,prePit.y+dy*back/len)))};
    let dropped;
    const pitGap=d(here,prePit)||1, ang0=Math.atan2(prePit.y-here.y,prePit.x-here.x);
    for (const distStep of [min(reach-5,550),450,360]) {
      for (const turn of [0,22,-22,40,-40]) {
        const a=ang0+turn*Math.PI/180;
        const p={x:round(here.x+Math.cos(a)*distStep),y:round(here.y+Math.sin(a)*distStep)};
        if (d(here,p)<320 || d(here,p)>reach || !ctx.nav.isWalkable(p)) continue;
        if (ctx.sense.visibleEnemies.some(e=>e.hp && d(e.position,p)<=600)) continue;
        dropped=p; break;
      }
      if (dropped) break;
    }
    if (dropped) {
      action.move=stopMove();
      if (action.cast && !String(action.cast.slot||'').startsWith('SUMMONER') && action.cast.slot!=='ITEM_ACTIVE' && action.cast.slot!=='WARD') delete action.cast;
      action.cast=item?activate(item.itemId,dropped):{slot:'WARD',targetPos:dropped};
      mem.preEpicAim=dropped; mem.preEpicWardTick=ctx.tick;
      action.intentTag='资源前补眼';
      return true;
    }
    if (!ctx.sense.visibleEnemies.some(e=>e.hp && d(e.position,staging)<=850) && d(here,staging)>160 && ctx.nav.isWalkable(staging)) {
      action.move=walkTo(staging);
      if (action.cast && !String(action.cast.slot||'').startsWith('SUMMONER') && action.cast.slot!=='ITEM_ACTIVE' && action.cast.slot!=='WARD') delete action.cast;
      action.intentTag='资源前落位';
      return true;
    }
  }
  let aim;
  for (const site of wardSites) {
    const g=d(here,site);
    if (g<320 || g>min(reach-5,600)) continue;
    if ((prePit.x-here.x)*(site.x-here.x)+(prePit.y-here.y)*(site.y-here.y)<=0 || !ctx.nav.isWalkable(site)) continue;
    if (ctx.sense.wards.some(w=>w.owner===h.seatId && (item ? w.kind==='control' && d(w.position,site)<700 : w.kind==='stealth' && d(w.position,site)<450))) continue;
    aim=site; break;
  }
  if (!aim) {
    const gap=d(here,prePit)||1, prefer=max(360,min(550,gap*0.45));
    const ang=Math.atan2(prePit.y-here.y,prePit.x-here.x);
    for (const turn of [0,28,-28,55,-55,15,-15]) {
      const a=ang+turn*Math.PI/180;
      const p={x:round(here.x+Math.cos(a)*prefer),y:round(here.y+Math.sin(a)*prefer)};
      if (p.x<80 || p.y<80 || p.x>15920 || p.y>15920 || d(here,p)>reach || !ctx.nav.isWalkable(p)) continue;
      if (ctx.sense.wards.some(w=>w.owner===h.seatId && (item ? w.kind==='control' && d(w.position,p)<700 : w.kind==='stealth' && d(w.position,p)<450))) continue;
      aim=p; break;
    }
  }
  const placingControl = item?.itemId === 'control_ward';
  if (!aim || placingControl && ctx.sense.wards.some(w=>w.owner===h.seatId && w.kind==='control' && d(w.position,aim)<=700)) return;
  mem.preEpicAim=aim; mem.preEpicWardTick=ctx.tick;
  action.move=stopMove();
  if (action.cast && !String(action.cast.slot||'').startsWith('SUMMONER') && action.cast.slot!=='ITEM_ACTIVE' && action.cast.slot!=='WARD') delete action.cast;
  action.cast=item?activate(item.itemId,aim):{slot:'WARD',targetPos:aim};
  action.intentTag='资源前补眼';
  return true;
}
function wardBlocked(ctx,action,o) {
  const h=ctx.self, epic=epicWardWindow(o,h);
  return !h.lolRules || !h.hp || h.attackWindupTicks || h.recallTicksRemaining || h.castLockTicksRemaining>0 ||
    action.shopOp || action.cast || action.instantCast || action.move?.mode==='recall' ||
    o.laneDisengage || o.towerEscape || o.returningToShop || !epic && (o.secure || o.pitMode) ||
    ['Q','W','E','R'].some(k => h.skills[k].charging);
}
function clearWard(ctx,action,o,mem) {
  const h=ctx.self, here=h.position, d=o.dist;
  refreshPrePit(ctx,o);
  if (wardBlocked(ctx,action,o)) return;
  if (o.defense || o.threatened || o.target?.kind==='nexus' ||
      (!epicWardWindow(o,h) && o.holdForFarm && o.role!=='support') || h.resourceType==='ammo' && !h.resource) return;
  const range=h.stats.attackRange+36, approach=o.role==='support' || o.role==='jungle' || h.sweeperTicksRemaining>0;
  const approachDistance=approach ? (o.role==='support' && h.sweeperTicksRemaining && !o.focus ? 675 : 400) : 0;
  if (o.tower && !o.cover && d(here,o.tower.position)<=900 ||
      ctx.sense.visibleEnemies.some(e => e.hp && d(here,e.position)<=950)) return;
  function reachable(ward) {
    if (!o.safeLanding(ward.position) || !ctx.nav.isWalkable(ward.position)) return false;
    const path=ctx.nav.findPath(here,ward.position);
    if (!path.length || !o.safeLanding(path[0])) return false;
    // Count the detour up to the first point from which a basic attack can reach the ward.
    let from=here, remaining=approachDistance;
    for (const to of path) {
      const dx=to.x-from.x, dy=to.y-from.y, length=hypot(dx,dy);
      if (!length) continue;
      const along=((ward.position.x-from.x)*dx+(ward.position.y-from.y)*dy)/length;
      const step=max(0,min(along,length,remaining))/length;
      if (hypot(from.x+dx*step-ward.position.x,from.y+dy*step-ward.position.y)<=range) return true;
      if (length>=remaining) break;
      remaining-=length; from=to;
    }
    return false;
  }
  let ward, gap=Infinity;
  for (const candidate of ctx.sense.wards) {
    const distance=d(here,candidate.position);
    if (candidate.side===o.side || distance>=gap || distance>range+approachDistance ||
        ctx.sense.visibleEnemies.some(e => e.hp && d(candidate.position,e.position)<=950)) continue;
    if (distance>range && Object.values(ctx.sense.lastSeenEnemies).some(e =>
        e.elapsedTicks<20 && d(candidate.position,e.position)<=950)) continue;
    if (distance<=range ? h.attackCooldownTicks && mem.clearWard!==candidate.id : !reachable(candidate)) continue;
    ward=candidate; gap=distance;
  }
  if (!ward) return;
  if (gap<=range) {
    action.move=stopMove();
    if (!h.attackCooldownTicks) action.cast={slot:'AA',targetUnitId:ward.id};
  } else action.move=walkTo(ward.position);
  mem.clearWard=ward.id;
  action.intentTag='排除敌方视野';
  return true;
}
function vision(ctx,action,o,mem) {
  const h=ctx.self, here=h.position, d=o.dist;
  refreshPrePit(ctx,o);
  if (placePreEpicWard(ctx,action,o,mem)) return true;
  if (wardBlocked(ctx,action,o)) return;
  const epic=epicWardWindow(o,h);
  const escort=(o.role==='support'||o.role==='jungle') && h.hp>=h.maxHp*0.6 && ctx.allies.some(a=>a.hp>a.maxHp*0.5 && d(a.position,here)<900);
  const nearestEnemy=ctx.sense.visibleEnemies.reduce((g,e)=>e.hp ? min(g,d(here,e.position)) : g, Infinity);
  if (o.nearFountain || o.defense && !epic || ctx.tick<(mem.checkWard || 0) && !epic ||
      o.threatened && !escort && nearestEnemy < (o.role==='jungle' ? 820 : epic ? 700 : 800) ||
      ctx.sense.visibleEnemies.some(e => e.hp && d(here,e.position)<(epic ? 700 : escort ? max(500,e.attackRange+90) : 800))) return;
  mem.checkWard=ctx.tick+20;
  if (h.heraldEye && h.hp>h.maxHp*0.45 && !o.activePit && !o.defense) {
    const escort=ctx.sense.minions.find(m=>m.side===o.side && m.hp>0 && d(here,m.position)<=1000 &&
      o.knownTurrets.some(t=>(t.id.includes('-'+m.lane+'-') || t.id.includes('-gate-')) &&
        d(m.position,t.position)<=1750));
    if (escort) { action.cast={slot:'WARD',targetPos:escort.position}; return; }
  }
  let item=h.inventory.find(i => i && !i.cooldownTicks && (i.itemId==='control_ward' ||
    h.supportWardCharges>0 && (i.itemId==='runic_compass' || i.itemId==='bounty_of_worlds')));
  if (!item && (!h.wardCharges || h.heraldEye)) return;
  const wards=ctx.sense.wards, oracle=!h.heraldEye && h.trinket==='oracle_lens' && h.wardCharges>0;
  const behind=p=>(p.x+p.y-16000)*(o.side==='blue' ? 1 : -1)<-4000;
  const covered=p=>ctx.sense.structures.some(t=>t.kind==='turret' && t.hp>0 && d(t.position,p)<(t.side===o.side ? 700 : 850)) ||
    o.role==='support' && behind(p) && !ctx.nav.isBrush(p) &&
    !Object.values(ctx.sense.lastSeenEnemies).some(e=>e.elapsedTicks<200 && d(e.position,p)<1300);
  const wardRange = item ? (item.itemId==='control_ward' ? 600 : 650) : h.trinket==='farsight_alteration' ? 4000 : h.trinket==='stealth_ward' ? 650 : h.heraldEye ? 4000 : 600;
  let aim, best=Infinity;
  for (const site of wardSites) {
    const distance=d(here,site);
    if (distance>wardRange+280) continue;
    const p=distance<=wardRange ? site : {x:round(here.x+(site.x-here.x)*(wardRange-5)/distance),y:round(here.y+(site.y-here.y)*(wardRange-5)/distance)};
    const actualDist=d(here,p);
    const objectiveZone=!!(prePit || o.epic || o.activePit || o.pitInvitation || (o.obj && ['elemental_dragon','elder_dragon','baron','herald','voidgrubs'].includes(o.obj.kind)));
    if ((actualDist > (objectiveZone ? wardRange : 600) && !ctx.nav.isBrush(p) && !objectiveZone) || covered(p) || !ctx.nav.isWalkable(p) ||
        wards.some(w => w.owner===h.seatId && (item?.itemId==='control_ward' ? w.kind==='control' && d(w.position,p)<700 : w.kind!=='control' && d(w.position,p)<450))) continue;
    const cost=distance-(ctx.nav.isBrush(p) ? 360 : 0)- (abs(p.x+p.y-16000)<1400 ? 200 : 0);
    if (cost<best) {aim=p; best=cost;}
  }
  const river=abs(here.x+here.y-16000)<1600;
  if (!aim && (river || o.role==='support')) {
    const dir=o.side==='blue' ? 1 : -1;
    for (const p of [{x:here.x+400*dir,y:here.y+400*dir},{x:here.x+400*dir,y:here.y-400*dir},{x:here.x-400*dir,y:here.y+400*dir},here]) {
      if (ctx.nav.isWalkable(p) && !covered(p) && !wards.some(w=>w.side===o.side && d(w.position,p)<850) &&
          (ctx.nav.isBrush(p) || !ctx.sense.minions.some(m=>m.side===o.side && d(m.position,p)<850))) { aim=p; break; }
    }
  }
  if (oracle && (!item || !aim) && (o.atPit || river || ctx.nav.isBrush(here)) && !h.sweeperTicksRemaining) {
    action.cast={slot:'WARD',targetPos:here}; return;
  }
  if (aim && item?.itemId==='control_ward' && o.role==='support' &&
      !wardSites.slice(-2).some(p=>d(p,aim)<=730) &&
      (!ctx.nav.isBrush(aim) || abs(aim.x+aim.y-16000)>2800)) {
    if (!h.heraldEye && h.trinket==='stealth_ward' && h.wardCharges) item=undefined;
    else return;
  }
  if (!aim || !item && oracle || (item ? item.itemId!=='control_ward' : h.trinket==='stealth_ward') &&
      wards.filter(w=>w.owner===h.seatId && w.kind==='stealth' && w.ticksRemaining>200).length>=3) return;
  action.cast=item ? activate(item.itemId,aim) : {slot:'WARD',targetPos:aim};
}
module.exports = { clearWard, vision };
