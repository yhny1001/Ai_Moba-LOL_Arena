const walkTo=target=>({mode:'path_to',target});
const stopMove=()=>({mode:'stop'});
const {min,max,round,hypot,abs} = Math;
const activate=(item,targetPos)=>({slot:'ITEM_ACTIVE',targetUnitId:item,...(targetPos && {targetPos})});
const wardSites = [[6198,9600],[9185,6463],[2267,11520],[10660,2167],[585,12898],[1540,14460],[3103,15415],[3238,7338],[3728,5668],[7900,3358],[6980,5205],[9803,6400],[6815,9538],[13733,4480],[5340,13833],[15415,3103],[14460,1540],[12898,585],[12763,8663],[12273,10333],[8100,12643],[9020,10795],[11750,3650],[4250,12350]].map(([x,y])=>({x,y}));
function wardBlocked(ctx,action,o,mem) {
  const h=ctx.self;
  if (ctx.tick < (mem.nextWardTick || 0)) return true;
  let keepCast=!!action.cast;
  if (o.role==='bot' && action.cast?.slot==='AA' && !action.intentTag?.endsWith('补刀')) {
    const id=action.cast.targetUnitId;
    const target=ctx.sense.minions.find(m=>m.id===id) || ctx.sense.visibleEnemies.find(e=>e.id===id);
    keepCast=!target || target.hp+(target.shield || 0)<=ctx.math.estimateDamage('AA',id);
  }
  return !h.lolRules || !h.hp || h.attackWindupTicks || h.recallTicksRemaining || h.castLockTicksRemaining>0 ||
    action.shopOp || keepCast || action.instantCast || action.move?.mode==='recall' ||
    o.laneDisengage || o.towerEscape || o.returningToShop || o.secure || o.pitMode ||
    ['Q','W','E','R'].some(k => h.skills[k].charging);
}
function clearWard(ctx,action,o,mem) {
  const h=ctx.self, here=h.position, d=o.dist;
  if (action.cast || wardBlocked(ctx,action,o,mem)) return;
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
const firstSpawn = {elemental_dragon:6000, voidgrubs:9600, herald:18000, baron:24000};
const riverApproach=p=>abs(p.x+p.y-16000)<1800;
function botWardPoint(ctx,o,goal,pit) {
  const here=ctx.self.position, d=o.dist;
  const bearing=Math.atan2(goal.y-here.y,goal.x-here.x);
  let best, lowest=Infinity;
  for (let i=0;i<8;i++) {
    const angle=bearing+i*Math.PI/4;
    for (const radius of [350,450,550]) {
      const p={x:round(here.x+radius*Math.cos(angle)),y:round(here.y+radius*Math.sin(angle))};
      const gap=d(here,p);
      if (gap<350 || gap>550 || p.x<0 || p.y<0 || p.x>16000 || p.y>16000) continue;
      if (pit && d(p,goal)>550 || !ctx.nav.isWalkable(p) || !o.safeLanding(p)) continue;
      if (ctx.sense.visibleEnemies.some(e=>e.hp>0 && d(e.position,p)<=650) ||
          ctx.sense.wards.some(w=>w.side===o.side && w.hp!==0 && d(w.position,p)<min(680,w.visionRadius ?? 680))) continue;
      if (!pit && ctx.sense.structures.some(t=>t.hp>0 && t.kind==='turret' && d(t.position,p)<700)) continue;
      const cost=pit ? d(p,goal) : abs(p.x+p.y-16000)+0.3*d(p,goal)-(ctx.nav.isBrush(p)?450:0);
      if (cost<lowest) { best=p; lowest=cost; }
    }
  }
  return best;
}
function vision(ctx,action,o,mem) {
  const h=ctx.self, here=h.position, d=o.dist;
  if (wardBlocked(ctx,action,o,mem)) return;
  if (o.role==='bot' && !o.defense && !o.nearFountain && !h.heraldEye && h.hp>=h.maxHp*0.35 && !require('./survival').ccLocked(h)) {
    const pink=h.inventory.find(i=>i?.itemId==='control_ward' && !i.cooldownTicks);
    const stone=h.supportWardCharges>0 && h.inventory.find(i=>i && !i.cooldownTicks && ['runic_compass','bounty_of_worlds'].includes(i.itemId));
    const blue=h.trinket==='farsight_alteration' && h.wardCharges>0 && !h.wardCooldownTicks;
    const item=pink || stone;
    const canWard=item || h.trinket!=='oracle_lens' && h.wardCharges>0 && !h.wardCooldownTicks;
    const unsafe=p=>ctx.sense.visibleEnemies.some(e=>e.hp && d(p,e.position)<=max(650,(e.attackRange || 450)+120));
    if (canWard && !unsafe(here)) {
      for (const pit of wardSites.slice(-2)) {
        const gap=d(here,pit), dragon=pit===wardSites[wardSites.length-2];
        const range=blue ? 4000 : item?.itemId==='control_ward' ? 600 : 650;
        if (gap>max(2200,range) || ctx.sense.wards.some(w=>w.side===o.side && w.hp!==0 && d(w.position,pit)<=min(550,w.visionRadius ?? 550))) continue;
        let objectiveDue30s=false, active=false;
        for (const m of ctx.sense.monsters) {
          const first=firstSpawn[m.kind];
          if ((!first && m.kind!=='elder_dragon') || dragon!==m.kind.endsWith('dragon') ||
              (m.kind==='voidgrubs' && ctx.tick>=17900) || (m.kind==='herald' && ctx.tick>=24000)) continue;
          const timers=mem.pitSpawn || (mem.pitSpawn={});
          if (m.respawnTicksRemaining>0 && Number.isFinite(m.respawnTicksRemaining)) timers[m.id]=ctx.tick+m.respawnTicksRemaining;
          const spawn=timers[m.id] ?? first;
          if (Number.isFinite(spawn) && ctx.tick>=spawn-600 && ctx.tick<=spawn+120 &&
              (ctx.tick<spawn || m.hp!==0)) objectiveDue30s=true;
          if (m.hp>0 || m.hp===null && o.request?.targetId===m.id) active=true;
        }
        if (!objectiveDue30s && (!active || o.siege || o.pushContractTarget)) continue;
        const scout=blue && gap<=4000 && ctx.nav.isWalkable(pit);
        const aim=scout ? pit : gap<=1100 && botWardPoint(ctx,o,pit,true);
        if (aim && d(here,aim)<=range) {
          action.cast=scout || !item ? {slot:'WARD',targetPos:aim} : activate(item.itemId,aim);
          mem.nextWardTick=ctx.tick+20;
          return;
        }
        if (gap<=550 || gap>2200 || o.threatened || h.hp<h.maxHp*0.45 || o.hold && !o.holdForFarm ||
            !objectiveDue30s && (action.cast || o.holdForFarm || o.siege || o.pushContractTarget || o.lanePhase && o.waveToCollect)) continue;
        const k=(gap-min(range,550)+20)/gap;
        const stand={x:round(here.x+(pit.x-here.x)*k),y:round(here.y+(pit.y-here.y)*k)};
        if (!ctx.nav.isWalkable(stand) || !o.safeLanding(stand) || unsafe(stand) || !o.safeFarmPath(stand,120)) continue;
        delete action.cast;
        action.move=walkTo(stand);
        action.intentTag='前压做视野';
        return;
      }
    }
  }
  const escort=o.role==='support' && h.hp>=h.maxHp*0.6 && ctx.allies.some(a=>a.hp>a.maxHp*0.5 && d(a.position,here)<900);
  if (o.nearFountain || o.threatened && !escort || ctx.tick<(mem.checkWard || 0) ||
      ctx.sense.visibleEnemies.some(e => e.hp && d(here,e.position)<(escort ? max(500,e.attackRange+90) : 800))) return;
  mem.checkWard=ctx.tick+20;
  if (h.heraldEye && h.hp>h.maxHp*0.45 && !o.activePit && !o.defense) {
    const escort=ctx.sense.minions.find(m=>m.side===o.side && m.hp>0 && d(here,m.position)<=1000 &&
      o.knownTurrets.some(t=>(t.id.includes('-'+m.lane+'-') || t.id.includes('-gate-')) &&
        d(m.position,t.position)<=1750));
    if (escort) { action.cast={slot:'WARD',targetPos:escort.position}; return; }
  }
  let item=h.inventory.find(i => i && !i.cooldownTicks && (i.itemId==='control_ward' ||
    h.supportWardCharges>0 && (i.itemId==='runic_compass' || i.itemId==='bounty_of_worlds')));
  if (!item && (!h.wardCharges || h.wardCooldownTicks || h.heraldEye)) return;
  const wards=ctx.sense.wards, oracle=!h.heraldEye && h.trinket==='oracle_lens' && h.wardCharges>0;
  const behind=p=>(p.x+p.y-16000)*(o.side==='blue' ? 1 : -1)<-4000;
  const covered=p=>ctx.sense.structures.some(t=>t.kind==='turret' && t.hp>0 && d(t.position,p)<(t.side===o.side ? 700 : 850)) ||
    o.role==='support' && behind(p) && !ctx.nav.isBrush(p) &&
    !Object.values(ctx.sense.lastSeenEnemies).some(e=>e.elapsedTicks<200 && d(e.position,p)<1300);
  let aim, best=Infinity;
  const dragon=wardSites[wardSites.length-2];
  const bot=o.role==='bot';
  if (bot) {
    if (o.defense || h.heraldEye || h.hp<h.maxHp*0.35 || require('./survival').ccLocked(h) ||
        !(d(here,dragon)<=2200 || o.atPit || ctx.tick>=firstSpawn.elemental_dragon-1200 || o.lanePhase && abs(here.x+here.y-16000)<3000)) return;
    const baron=wardSites[wardSites.length-1];
    const flank=d(here,baron)<d(here,dragon) ? baron : dragon;
    if (d(here,flank)>3200 && !riverApproach(here)) return;
    aim=botWardPoint(ctx,o,flank,false);
  } else for (const site of wardSites) {
    const distance=d(here,site);
    if (distance>880) continue;
    const p=distance<=600 ? site : {x:round(here.x+(site.x-here.x)*595/distance),y:round(here.y+(site.y-here.y)*595/distance)};
    if (distance>600 && !ctx.nav.isBrush(p) || covered(p) || !ctx.nav.isWalkable(p) ||
        wards.some(w => w.side===o.side && d(w.position,p)<min(680,w.visionRadius))) continue;
    const cost=distance-(ctx.nav.isBrush(p) ? 360 : 0)- (abs(p.x+p.y-16000)<1400 ? 200 : 0);
    if (cost<best) {aim=p; best=cost;}
  }
  const river=abs(here.x+here.y-16000)<1600;
  if (!aim && !bot && (river || o.role==='support')) {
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
  mem.nextWardTick=ctx.tick+20;
}
module.exports = { clearWard, vision };
