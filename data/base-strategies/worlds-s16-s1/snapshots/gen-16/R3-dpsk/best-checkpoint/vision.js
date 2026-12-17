const walkTo=target=>({mode:'path_to',target});
const stopMove=()=>({mode:'stop'});
const {min,max,round,hypot,abs} = Math;
const activate=(item,targetPos)=>({slot:'ITEM_ACTIVE',targetUnitId:item,...(targetPos && {targetPos})});
const wardSites = [[6198,9600],[9185,6463],[2267,11520],[10660,2167],[585,12898],[1540,14460],[3103,15415],[3238,7338],[3728,5668],[7900,3358],[6980,5205],[9803,6400],[6815,9538],[13733,4480],[5340,13833],[15415,3103],[14460,1540],[12898,585],[12763,8663],[12273,10333],[8100,12643],[9020,10795],[11750,3650],[4250,12350]].map(([x,y])=>({x,y}));
function wardBlocked(ctx,action,o) {
  const h=ctx.self;
  return !h.lolRules || !h.hp || h.attackWindupTicks || h.recallTicksRemaining || h.castLockTicksRemaining>0 ||
    action.shopOp || action.cast || action.instantCast || action.move?.mode==='recall' ||
    o.laneDisengage || o.towerEscape || o.returningToShop || o.secure || o.pitMode ||
    ['Q','W','E','R'].some(k => h.skills[k].charging);
}
function clearWard(ctx,action,o,mem) {
  const h=ctx.self, here=h.position, d=o.dist;
  if (wardBlocked(ctx,action,o)) return;
  if (o.defense || o.threatened || o.target?.kind==='nexus' ||
      (o.holdForFarm && o.role!=='support') || h.resourceType==='ammo' && !h.resource) return;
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
  if (wardBlocked(ctx,action,o)) return;
  const escort=o.role==='support' && h.hp>=h.maxHp*0.6 && ctx.allies.some(a=>a.hp>a.maxHp*0.5 && d(a.position,here)<900);
  const blockedByEnemy = ctx.sense.visibleEnemies.some(e => e.hp && d(here,e.position)<(escort ? max(500,e.attackRange+90) : 550));
  const midLane = o.role==='mid' && o.lanePhase && h.hp>=h.maxHp*0.5 && !o.threatened;
  if (o.nearFountain || ctx.tick<(mem.checkWard || 0) || (blockedByEnemy && !midLane)) return;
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
  const wardRange = item?.itemId==='control_ward' ? 600 : h.trinket==='farsight_alteration' ? 4000 : 650;
  function pitEta() {
    if (o.role!=='mid') return;
    const epicKinds=['voidgrubs','herald','baron','elemental_dragon','elder_dragon'];
    const live=ctx.sense.monsters.filter(m=>m.hp>0 && epicKinds.includes(m.kind) && d(here,m.position)<=4200)
      .sort((a,b)=>d(here,a.position)-d(here,b.position));
    if (live.length) return {x:live[0].position.x,y:live[0].position.y,eta:0};
    const cands=[];
    if (ctx.tick<9600) cands.push({x:4250,y:12350,eta:9600-ctx.tick});
    if (ctx.tick<18000) cands.push({x:4250,y:12350,eta:18000-ctx.tick});
    if (ctx.tick<24000) cands.push({x:4250,y:12350,eta:24000-ctx.tick});
    else cands.push({x:4250,y:12350,eta:24000+7200*Math.max(1,Math.ceil((ctx.tick-24000+1)/7200))-ctx.tick});
    const dragonNext = ctx.tick<6000 ? 6000 : 6000+6000*Math.ceil((ctx.tick-6000+1)/6000);
    cands.push({x:11750,y:3650,eta:dragonNext-ctx.tick});
    let best;
    for (const c of cands) if (c.eta>=0 && c.eta<=900 && d(here,c)<=4200 && (!best || c.eta<best.eta)) best=c;
    return best;
  }
  const eta = pitEta();
  let aim, best=Infinity;
  for (const site of wardSites) {
    const distance=d(here,site);
    if (distance>wardRange) continue;
    if (covered(site) || !ctx.nav.isWalkable(site) ||
        wards.some(w => w.side===o.side && d(w.position,site)<min(680,w.visionRadius))) continue;
    if (midLane && blockedByEnemy &&
        !ctx.sense.visibleEnemies.every(e => !e.hp || d(e.position,site)>max(550,(e.attackRange||550)+80))) continue;
    const cost=distance-(ctx.nav.isBrush(site) ? 360 : 0)- (abs(site.x+site.y-16000)<1400 ? 200 : 0);
    if (cost<best) {aim=site; best=cost;}
  }
  const river=abs(here.x+here.y-16000)<1600;
  if (!aim && (river || o.role==='support')) {
    const dir=o.side==='blue' ? 1 : -1;
    for (const p of [{x:here.x+400*dir,y:here.y+400*dir},{x:here.x+400*dir,y:here.y-400*dir},{x:here.x-400*dir,y:here.y+400*dir},here]) {
      if (ctx.nav.isWalkable(p) && !covered(p) && !wards.some(w=>w.side===o.side && d(w.position,p)<850) &&
          (ctx.nav.isBrush(p) || !ctx.sense.minions.some(m=>m.side===o.side && d(m.position,p)<850))) { aim=p; break; }
    }
  }
  if (!aim && eta && o.role==='mid' && !o.defense && !o.pitMode && h.hp>=h.maxHp*0.55 && !o.threatened &&
      (!o.lanePhase || (o.waveCrashed && o.nextWaveEta>=260 && o.wave.length===0 && !o.waveToCollect))) {
    const gap=d(here,eta);
    if (gap>wardRange-40) {
      const dx=eta.x-here.x, dy=eta.y-here.y, rl=hypot(dx,dy)||1;
      let short;
      for (const dd of [380,420,470,520,560]) {
        const p={x:round(here.x+dx*dd/rl),y:round(here.y+dy*dd/rl)};
        if (dd<=wardRange && ctx.nav.isWalkable(p) && d(here,p)>=350 && d(here,p)<=560 && !covered(p) &&
            !wards.some(w=>w.side===o.side && d(w.position,p)<680) &&
            !ctx.sense.visibleEnemies.some(e=>e.hp && d(e.position,p)<450)) { short=p; break; }
      }
      const remoteAllowed = ctx.tick >= 12000 || eta.eta <= 120;
      if (short) aim=short;
      else if (remoteAllowed) {
        const dest={x:round(here.x+dx*(wardRange-40)/gap),y:round(here.y+dy*(wardRange-40)/gap)};
        if (ctx.nav.isWalkable(dest)) { action.move=walkTo(dest); action.intentTag='提前做龙区视野'; return; }
      }
    }
  }
  if (!aim && !eta && (o.atPit || river || ctx.nav.isBrush(here)) && o.role==='mid' && h.wardCharges>0 && !o.defense && !o.nearFountain && !item &&
      (!o.lanePhase || (o.waveCrashed && o.nextWaveEta>=260 && o.wave.length===0 && !o.waveToCollect))) {
    const p=here;
    if (ctx.nav.isWalkable(p) && !covered(p) &&
        !ctx.sense.visibleEnemies.some(e=>e.hp && d(e.position,p)<450) &&
        !wards.some(w=>w.side===o.side && d(w.position,p)<700)) aim=p;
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
