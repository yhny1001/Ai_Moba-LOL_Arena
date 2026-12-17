const walkTo=target=>({mode:'path_to',target});
const stopMove=()=>({mode:'stop'});
const {min,max,round,hypot,abs} = Math;
const activate=(item,targetPos)=>({slot:'ITEM_ACTIVE',targetUnitId:item,...(targetPos && {targetPos})});
const wardSites = [[6198,9600],[9185,6463],[2267,11520],[10660,2167],[585,12898],[1540,14460],[3103,15415],[3238,7338],[3728,5668],[7900,3358],[6980,5205],[9803,6400],[6815,9538],[13733,4480],[5340,13833],[15415,3103],[14460,1540],[12898,585],[12763,8663],[12273,10333],[8100,12643],[9020,10795],[11750,3650],[4250,12350]].map(([x,y])=>({x,y}));
function wardBlocked(ctx,action,o) {
  const h=ctx.self;
  const objectivePrep=o.atPit || o.pitInvitation || ctx.tick>=5400&&ctx.tick<6000 || ctx.tick>=23400&&ctx.tick<24000 ||
    ctx.sense.monsters.some(m=>['baron','elder_dragon','elemental_dragon'].includes(m.kind) && m.hp===null &&
      m.respawnTicksRemaining>0 && m.respawnTicksRemaining<=600);
  return !h.lolRules || !h.hp || h.attackWindupTicks || h.recallTicksRemaining || h.castLockTicksRemaining>0 ||
    action.shopOp || action.cast || action.instantCast || action.move?.mode==='recall' ||
    o.laneDisengage || o.towerEscape || o.returningToShop ||
    o.holdForFarm && !objectivePrep && o.role!=='support' && !o.atPit && !o.pitInvitation &&
      !(o.role==='bot' && abs(h.position.x+h.position.y-16000)<2400) &&
      abs(h.position.x+h.position.y-16000)>1800 &&
      ctx.sense.visibleEnemies.some(e=>e.hp>0 && o.dist(h.position,e.position)<=(o.role==='bot' ? 650 : 900)) ||
    ['Q','W','E','R'].some(k => h.skills[k].charging);
}
function clearWard(ctx,action,o,mem) {
  const h=ctx.self, here=h.position, d=o.dist;
  if (wardBlocked(ctx,action,o)) return;
  if (o.defense || o.threatened || o.target?.kind==='nexus' || h.resourceType==='ammo' && !h.resource) return;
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
  const bot=o.role==='bot';
  const closeEnemy=ctx.sense.visibleEnemies.some(e=>e.hp>0 && d(here,e.position)<=(bot ? 500 : 650));
  if (bot && (closeEnemy || h.hp<h.maxHp*0.30 && !closeEnemy)) return;
  if (o.nearFountain || o.threatened && !escort && !bot || ctx.tick<(mem.checkWard || 0) ||
      ctx.sense.visibleEnemies.some(e => e.hp && d(here,e.position)<(bot ? 500 : escort ? max(500,e.attackRange+90) : 800))) return;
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
  const wardRange=item?.itemId==='control_ward' ? 600 : 650;
  const wards=ctx.sense.wards, oracle=!h.heraldEye && h.trinket==='oracle_lens' && h.wardCharges>0;
  const behind=p=>(p.x+p.y-16000)*(o.side==='blue' ? 1 : -1)<-4000;
  const covered=p=>ctx.sense.structures.some(t=>t.kind==='turret' && t.hp>0 && d(t.position,p)<(t.side===o.side ? 700 : 850)) ||
    o.role==='support' && behind(p) && !ctx.nav.isBrush(p) &&
    !Object.values(ctx.sense.lastSeenEnemies).some(e=>e.elapsedTicks<200 && d(e.position,p)<1300);
  let aim, best=Infinity;
  for (const site of wardSites) {
    const distance=d(here,site);
    if (distance>880 || bot && distance>wardRange) continue;
    if (bot && abs(site.x+site.y-16000)>2400 && d(site,{x:11750,y:3650})>1800) continue;
    const p=distance<=600 ? site : {x:round(here.x+(site.x-here.x)*(wardRange-5)/distance),y:round(here.y+(site.y-here.y)*(wardRange-5)/distance)};
    if (distance>600 && !ctx.nav.isBrush(p) || covered(p) || !ctx.nav.isWalkable(p) ||
        wards.some(w => w.side===o.side && d(w.position,p)<min(680,w.visionRadius))) continue;
    const cost=distance+(bot && (distance<350 || distance>max(550,wardRange-100)) ? 140 : 0)-(ctx.nav.isBrush(p) ? 360 : 0)- (abs(p.x+p.y-16000)<1400 ? 200 : 0);
    if (cost<best) {aim=p; best=cost;}
  }
  const river=abs(here.x+here.y-16000)<1600;
  if (!aim && (!bot && river || o.role==='support')) {
    const dir=o.side==='blue' ? 1 : -1;
    for (const p of [{x:here.x+400*dir,y:here.y+400*dir},{x:here.x+400*dir,y:here.y-400*dir},{x:here.x-400*dir,y:here.y+400*dir},here]) {
      if (ctx.nav.isWalkable(p) && !covered(p) && !wards.some(w=>w.side===o.side && d(w.position,p)<850) &&
          (ctx.nav.isBrush(p) || !ctx.sense.minions.some(m=>m.side===o.side && d(m.position,p)<850))) { aim=p; break; }
    }
  }
  if (!aim && bot && (o.atPit || river || abs(here.x+here.y-16000)<2400)) {
    const dragon={x:11750,y:3650}, baron={x:4250,y:12350};
    const goal=o.atPit && d(here,baron)<d(here,dragon) ? baron : dragon;
    for (const length of [380,460,520]) {
      const gap=d(here,goal) || 1;
      const p={x:round(here.x+(goal.x-here.x)*length/gap),y:round(here.y+(goal.y-here.y)*length/gap)};
      if (d(here,p)>wardRange || !ctx.nav.isWalkable(p) || !o.safeLanding(p) || covered(p) ||
          ctx.sense.visibleEnemies.some(e=>e.hp>0 && d(e.position,p)<=700) ||
          wards.some(w=>w.side===o.side && d(w.position,p)<min(680,w.visionRadius))) continue;
      aim=p;
      break;
    }
  }
  const dragon = ctx.sense.monsters.find(m => m.kind === 'elemental_dragon');
  const dragonPos = {x:11750,y:3650};
  const preDragon = bot && (ctx.tick >= 5400 && ctx.tick < 6000 ||
    dragon && dragon.hp === null && dragon.respawnTicksRemaining > 0 && dragon.respawnTicksRemaining <= 600);
  if (!aim && preDragon && d(here,dragonPos) <= 2000 && h.hp >= h.maxHp*0.55 && !o.threatened) {
    if (mem.preDragonTick!==ctx.tick-21 && ctx.tick>=(mem.preDragonTick || 0)) mem.preDragonCount=0;
    for (const length of [380,460,540].slice(mem.preDragonCount || 0)) {
      const gap=d(here,dragonPos) || 1;
      const p={x:round(here.x+(dragonPos.x-here.x)*length/gap),y:round(here.y+(dragonPos.y-here.y)*length/gap)};
      if (d(here,p) <= 40 || !ctx.nav.isWalkable(p) || !o.safeLanding(p) || covered(p) ||
          ctx.sense.visibleEnemies.some(e => e.hp>0 && d(e.position,p)<=750) ||
          wards.some(w => w.side===o.side && d(w.position,p)<min(680,w.visionRadius))) continue;
      action.move=walkTo(p);
      action.intentTag='龙前预置视野';
      mem.preDragonTick=ctx.tick;
      mem.preDragonCount=(mem.preDragonCount || 0)+1;
      return;
    }
  }
  const preMajor = ctx.sense.monsters.some(m =>
    ['baron','elder_dragon'].includes(m.kind) && m.hp === null && m.respawnTicksRemaining > 0 &&
    m.respawnTicksRemaining <= 600) || ctx.tick >= 23400 && ctx.tick < 24000;
  const objectiveSoon = preDragon || preMajor || ctx.sense.monsters.some(m =>
    ['elemental_dragon','voidgrubs','herald','baron','elder_dragon'].includes(m.kind) && m.hp === null &&
    m.respawnTicksRemaining > 0 && m.respawnTicksRemaining <= 1800);
  if (!aim && bot && (o.waveCrashed || objectiveSoon) && (item || h.wardCharges > 0 || h.supportWardCharges > 0) &&
      h.hp >= h.maxHp*0.50 && !o.threatened) {
    const dragonGoal={x:11750,y:3650}, baronGoal={x:4250,y:12350};
    const target = preMajor && ctx.sense.monsters.find(m => ['baron','elder_dragon'].includes(m.kind)) ||
      ctx.sense.monsters.find(m => m.hp === null && m.respawnTicksRemaining > 0 && m.respawnTicksRemaining <= 1800 &&
        ['elemental_dragon','voidgrubs','herald','baron','elder_dragon'].includes(m.kind));
    const goal = target && !target.kind.endsWith('dragon') || ctx.tick >= 23400 && !preDragon ? baronGoal :
      d(here,baronGoal)<d(here,dragonGoal) ? baronGoal : dragonGoal;
    if (d(here,goal)<=2400) {
      for (const length of [wardRange-20,max(280,wardRange-100),380]) {
        const gap=d(here,goal) || 1;
        const p={x:round(here.x+(goal.x-here.x)*length/gap),y:round(here.y+(goal.y-here.y)*length/gap)};
        if (d(here,p)<=40 || d(here,p)>wardRange-20 || !ctx.nav.isWalkable(p) || !o.safeLanding(p) || covered(p) ||
            ctx.sense.visibleEnemies.some(e=>e.hp>0 && d(e.position,p)<=750) ||
            wards.some(w=>w.side===o.side && d(w.position,p)<min(680,w.visionRadius))) continue;
        action.move=walkTo(p);
        action.intentTag='资源前主动置眼';
        return;
      }
    }
  }
  if (oracle && (!item || !aim) && (o.atPit || river || ctx.nav.isBrush(here)) && !h.sweeperTicksRemaining) {
    action.cast={slot:'WARD',targetPos:here}; return;
  }
  if (aim && item?.itemId==='control_ward' && bot && (d(here,aim)>600 || !o.safeLanding(aim))) return;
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
