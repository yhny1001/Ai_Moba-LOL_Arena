const walkTo=target=>({mode:'path_to',target});
const stopMove=()=>({mode:'stop'});
const {min,max,round,hypot,abs} = Math;
const activate=(item,targetPos)=>({slot:'ITEM_ACTIVE',targetUnitId:item,...(targetPos && {targetPos})});
const wardSites = [[6198,9600],[9185,6463],[2267,11520],[10660,2167],[585,12898],[1540,14460],[3103,15415],[3238,7338],[3728,5668],[7900,3358],[6980,5205],[9803,6400],[6815,9538],[7050,6150],[6150,7050],[8450,7550],[7550,8450],[5300,5900],[10700,10100],[8750,8750],[13733,4480],[5340,13833],[15415,3103],[14460,1540],[12898,585],[12763,8663],[12273,10333],[8100,12643],[9020,10795],[11750,3650],[4250,12350]].map(([x,y])=>({x,y}));
function wardBlocked(ctx,action,o,allowAA) {
  const h=ctx.self;
  return !h.lolRules || !h.hp || h.attackWindupTicks || h.recallTicksRemaining || h.castLockTicksRemaining>0 ||
    action.shopOp || action.cast && !(allowAA && action.cast.slot==='AA') || action.instantCast || action.move?.mode==='recall' ||
    o.laneDisengage || o.towerEscape || o.returningToShop || o.secure || o.contestedPit && o.pitMode ||
    ['Q','W','E','R'].some(k => h.skills[k].charging);
}
function clearWard(ctx,action,o,mem) {
  const h=ctx.self, here=h.position, d=o.dist;
  if (wardBlocked(ctx,action,o)) return;
  if (o.defense || o.threatened || o.target?.kind==='nexus' ||
      (o.holdForFarm && o.role!=='support' && !o.atPit) || h.resourceType==='ammo' && !h.resource) return;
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
  // Objective setup window: 30s before dragon/grubs/herald/baron through 6s after spawn.
  // Sustained objective vision window instead of a 120-tick pre-spawn blip.
  const objectiveActive=!!h.lolRules && ((ctx.tick>=5400 && ctx.tick<=11400)||(ctx.tick>=17400 && ctx.tick<=20400)||(ctx.tick>=23400 && ctx.tick<=27600));
  const preObj=objectiveActive;
  // Only the last ~45s before a spawn justifies walking off the wave; the rest of the window wards in passing.
  const preSpawn=!!h.lolRules && [6000,9600,18000,24000].some(s=>ctx.tick>=s-900 && ctx.tick<=s+120);
  // Never overwrite a planned last-hit AA with a ward cast.
  if (wardBlocked(ctx,action,o,preObj && !o.holdForFarm)) return;
  const escort=o.role==='support' && h.hp>=h.maxHp*0.6 && ctx.allies.some(a=>a.hp>a.maxHp*0.5 && d(a.position,here)<900);
  const midSafe=o.role==='mid' && h.hp>=h.maxHp*0.40 && (o.enemiesNear<=o.alliesNear ||
    objectiveActive && !ctx.sense.visibleEnemies.some(e=>e.hp && d(here,e.position)<=460));
  const threatRadius=o.role==='mid' && (objectiveActive || preSpawn) ? 520 :
    (o.atPit ? 420 : escort ? Math.max(500,h.stats.attackRange+90) : 800);
  const nearEnemy=ctx.sense.visibleEnemies.filter(e => e.hp && d(here,e.position)<threatRadius);
  const midException=o.role==='mid' && midSafe && nearEnemy.every(e => d(here,e.position)>=480);
  if (o.nearFountain || o.threatened && !escort && !o.atPit && !midSafe || ctx.tick<(mem.checkWard || 0) ||
      nearEnemy.length && !midException) return;
  mem.checkWard=ctx.tick+(preObj ? 2 : 20);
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
  let aim, best=Infinity;
  // Stealth/sightstone wards reach 650, pink wards 600: the old blanket 595 pull made every
  // mid river site land inside own-turret coverage, so aim stayed empty.
  const wardReach = item && item.itemId==='control_ward' ? 600 : 650;
  let closestSite, closestGap=Infinity;
  for (const site of wardSites) {
    const distance=d(here,site);
    if (preObj && distance>wardReach && distance<=1600 && distance<closestGap && abs(site.x+site.y-16000)<2600 &&
        !covered(site) && !wards.some(w=>w.side===o.side && d(w.position,site)<min(680,w.visionRadius))) { closestSite=site; closestGap=distance; }
    if (distance>880) continue;
    const p=distance<=wardReach ? site : {x:round(here.x+(site.x-here.x)*wardReach/distance),y:round(here.y+(site.y-here.y)*wardReach/distance)};
    if (distance>wardReach && !ctx.nav.isBrush(p) || covered(p) || !ctx.nav.isWalkable(p) ||
        wards.some(w => w.side===o.side && d(w.position,p)<min(680,w.visionRadius))) continue;
    const cost=distance-(ctx.nav.isBrush(p) ? 360 : 0)- (abs(p.x+p.y-16000)<1400 ? 200 : 0);
    if (cost<best) {aim=p; best=cost;}
  }
  if (preSpawn && !aim && closestSite && !action.cast && !o.holdForFarm && !o.threatened && h.hp>=h.maxHp*0.45 &&
      ctx.nav.isWalkable(closestSite) && o.safeLanding(closestSite)) {
    action.move=walkTo(closestSite); action.intentTag='资源前布眼'; return;
  }
  const river=abs(here.x+here.y-16000)<1600;
  if (!aim && o.role==='mid' && !river) {
    // Walk the ward toward the mid river and probe both flanks, instead of the fixed +-424 offsets.
    const mx=8000-here.x, my=8000-here.y, ml=hypot(mx,my) || 1;
    for (const [a,b] of [[520,0],[520,240],[520,-240],[380,460],[380,-460],[-380,460],[-380,-460]]) {
      const p={x:round(here.x+mx/ml*a-my/ml*b),y:round(here.y+my/ml*a+mx/ml*b)};
      if (p.x<40 || p.y<40 || p.x>15960 || p.y>15960) continue;
      if (!ctx.nav.isWalkable(p) || covered(p) ||
          wards.some(w=>w.side===o.side && d(w.position,p)<900)) continue;
      aim=p; break;
    }
  }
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
