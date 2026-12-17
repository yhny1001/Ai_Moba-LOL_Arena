const walkTo=target=>({mode:'path_to',target});
const stopMove=()=>({mode:'stop'});
const {min,max,round,hypot,abs} = Math;
const activate=(item,targetPos)=>({slot:'ITEM_ACTIVE',targetUnitId:item,...(targetPos && {targetPos})});
const wardSites = [[6198,9600],[9185,6463],[2267,11520],[10660,2167],[585,12898],[1540,14460],[3103,15415],[3238,7338],[3728,5668],[7900,3358],[6980,5205],[9803,6400],[6815,9538],[13733,4480],[5340,13833],[15415,3103],[14460,1540],[12898,585],[12763,8663],[12273,10333],[8100,12643],[9020,10795],[11750,3650],[4250,12350]].map(([x,y])=>({x,y}));
function wardBlocked(ctx,action,o,highPrio) {
  const h=ctx.self;
  return !h.lolRules || !h.hp || (!highPrio && h.attackWindupTicks) || h.recallTicksRemaining || h.castLockTicksRemaining>0 ||
    action.shopOp || (!highPrio && action.cast) || action.instantCast || action.move?.mode==='recall' ||
    o.laneDisengage || o.towerEscape || o.returningToShop || o.secure ||
    ['Q','W','E','R'].some(k => h.skills[k].charging);
}
function clearWard(ctx,action,o,mem) {
  const h=ctx.self, here=h.position, d=o.dist;
  if (wardBlocked(ctx,action,o)) return;
  if (((o.defense || o.threatened) && !o.pitInvitation && !o.atPit) || o.target?.kind==='nexus' ||
      h.resourceType==='ammo' && !h.resource) return;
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
  const grubWard=ctx.tick>=8800 && ctx.tick<=11400 && o.role==='top' && o.lane==='top' && !o.defense && !o.returningToShop;
  const preHeraldTop=ctx.tick>=15000 && ctx.tick<=18000 && o.role==='top' && !o.defense && !o.returningToShop;
  const preBaronTop=ctx.tick>=22800 && ctx.tick<=24600 && o.role==='top' && !o.defense && !o.returningToShop;
  const preTopObj=grubWard || preHeraldTop || preBaronTop;
  if (wardBlocked(ctx,action,o,preTopObj)) return;
  const preGrubTop=grubWard;
  const pitWindow=Boolean(o.pitInvitation || o.atPit || preGrubTop || preHeraldTop || preBaronTop);
  const escort=o.role==='support' && h.hp>=h.maxHp*0.6 && ctx.allies.some(a=>a.hp>a.maxHp*0.5 && d(a.position,here)<900);
  const enemyBlocks=!pitWindow
    ? ctx.sense.visibleEnemies.some(e => e.hp && d(here,e.position)<(escort ? max(500,e.attackRange+90) : max(600,(e.attackRange || 450)+90)))
    : ctx.sense.visibleEnemies.some(e => e.hp && d(here,e.position)<=(e.attackRange || 450)+65);
  if (o.nearFountain || (o.defense && !pitWindow) || ctx.tick<(mem.checkWard || 0) || enemyBlocks) return;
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
  const maxR=item?.itemId==='control_ward' ? 595 : 645;
  const wards=ctx.sense.wards, oracle=!h.heraldEye && h.trinket==='oracle_lens' && h.wardCharges>0;
  const behind=p=>(p.x+p.y-16000)*(o.side==='blue' ? 1 : -1)<-4000;
  const covered=p=>ctx.sense.structures.some(t=>t.kind==='turret' && t.hp>0 && d(t.position,p)<(t.side===o.side ? 700 : 850)) ||
    o.role==='support' && behind(p) && !ctx.nav.isBrush(p) &&
    !Object.values(ctx.sense.lastSeenEnemies).some(e=>e.elapsedTicks<200 && d(e.position,p)<1300);
  let aim, best=Infinity;
  for (const site of wardSites) {
    const distance=d(here,site);
    if (distance>(preTopObj ? 2600 : pitWindow ? 1400 : 880)) continue;
    const p=distance<=maxR ? site : {x:round(here.x+(site.x-here.x)*maxR/distance),y:round(here.y+(site.y-here.y)*maxR/distance)};
    if (distance>maxR && !ctx.nav.isBrush(p) && !pitWindow || covered(p) || !ctx.nav.isWalkable(p) || (preTopObj && !o.safeLanding(p)) ||
        wards.some(w => w.side===o.side && d(w.position,p)<min(680,w.visionRadius))) continue;
    const grubPriority=preTopObj ? (site.x===4250 && site.y===12350 || site.x===2267 && site.y===11520 || site.x===5340 && site.y===13833 ? 1200 : site.x===6198 && site.y===9600 || site.x===3728 && site.y===5668 ? 600 : 0) : 0;
    const cost=distance-(ctx.nav.isBrush(p) ? 360 : 0)-(abs(p.x+p.y-16000)<1400 ? 200 : 0)-grubPriority;
    if (cost<best) {aim=p; best=cost;}
  }
  const river=abs(here.x+here.y-16000)<1600;
  if (!aim && !h.heraldEye) {
    const dir=o.side==='blue' ? 1 : -1;
    const cands=[{x:here.x+400*dir,y:here.y+400*dir},{x:here.x+400*dir,y:here.y-400*dir},{x:here.x-400*dir,y:here.y+400*dir},here]
      .map(q=>{const x=round(max(0,min(16000,q.x))),y=round(max(0,min(16000,q.y))),distQ=d(here,{x,y});return distQ>maxR?{x:round(here.x+(x-here.x)*maxR/distQ),y:round(here.y+(y-here.y)*maxR/distQ)}:{x,y};})
      .filter(p=>ctx.nav.isWalkable(p) && !covered(p) && !wards.some(w=>w.side===o.side && d(w.position,p)<850) &&
        (ctx.nav.isBrush(p) || pitWindow || !ctx.sense.minions.some(m=>m.side===o.side && d(m.position,p)<850)));
    if (cands.length) {
      cands.sort((a,b)=>(Number(ctx.nav.isBrush(b))*4000-abs(b.x+b.y-16000))-(Number(ctx.nav.isBrush(a))*4000-abs(a.x+a.y-16000)));
      aim=cands[0];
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
