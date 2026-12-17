const walkTo=target=>({mode:'path_to',target});
const stopMove=()=>({mode:'stop'});
const {min,max,round,hypot,abs} = Math;
const activate=(item,targetPos)=>({slot:'ITEM_ACTIVE',targetUnitId:item,...(targetPos && {targetPos})});
const wardSites = [[6198,9600],[9185,6463],[2267,11520],[10660,2167],[585,12898],[1540,14460],[3103,15415],[3238,7338],[3728,5668],[7900,3358],[6980,5205],[9803,6400],[6815,9538],[13733,4480],[5340,13833],[15415,3103],[14460,1540],[12898,585],[12763,8663],[12273,10333],[8100,12643],[9020,10795],[11750,3650],[4250,12350]].map(([x,y])=>({x,y}));
function wardBlocked(ctx,action,o) {
  const h=ctx.self;
  return !h.lolRules || !h.hp || h.attackWindupTicks || h.recallTicksRemaining || h.castLockTicksRemaining>0 ||
    action.shopOp || action.cast || action.instantCast || action.move?.mode==='recall' ||
    (o.laneDisengage && !(o.role==='support'&&h.hp>h.maxHp*0.55&&(o.pitSetup||o.activePit))) || o.towerEscape || o.returningToShop || o.secure ||
    ['Q','W','E','R'].some(k => h.skills[k].charging);
}
function clearWard(ctx,action,o,mem) {
  const h=ctx.self, here=h.position, d=o.dist;
  if (wardBlocked(ctx,action,o)) return;
  if (o.defense || o.threatened || o.target?.kind==='nexus' ||
      (o.holdForFarm && o.role!=='support') || h.resourceType==='ammo' && !h.resource) return;
  const range=h.stats.attackRange+36, approach=o.role==='support' || o.role==='jungle' || h.sweeperTicksRemaining>0;
  const approachDistance = approach ? (
    o.role==='support' && !ctx.allies.some(a=>a.hp>0 && d(a.position,here)<=950) ? 250 :
    (o.role==='support' && h.sweeperTicksRemaining && !o.focus ? 350 : 300)
  ) : 0;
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
    if (distance > range && !ctx.allies.some(a => a.hp > 0 && d(a.position, here) <= 900)) continue;
    if (Object.values(ctx.sense.lastSeenEnemies).some(e => e.elapsedTicks < 20 && d(e.position, candidate.position) <= 700)) continue;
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
  if (o.nearFountain || o.threatened && !escort && !(o.role==='support' && o.pitSetup && h.hp > h.maxHp * 0.55) || ctx.tick<(mem.checkWard || 0) ||
      ctx.sense.visibleEnemies.some(e => e.hp && d(here,e.position)<(escort ? max(500,e.attackRange+90) : 800))) return;
  mem.checkWard=ctx.tick+20;
  if (h.heraldEye && h.hp>h.maxHp*0.45 && !o.activePit && !o.defense) {
    const escort=ctx.sense.minions.find(m=>m.side===o.side && m.hp>0 && d(here,m.position)<=1000 &&
      o.knownTurrets.some(t=>(t.id.includes('-'+m.lane+'-') || t.id.includes('-gate-')) &&
        d(m.position,t.position)<=1750));
    if (escort) { action.cast={slot:'WARD',targetPos:escort.position}; return; }
  }
  // Prioritize control ward for pit entry, else prefer sightstone wards
  const controlWard = h.inventory.find(i => i && !i.cooldownTicks && i.itemId === 'control_ward');
  const supportWard = h.inventory.find(i => i && !i.cooldownTicks && h.supportWardCharges > 0 && (i.itemId === 'runic_compass' || i.itemId === 'bounty_of_worlds'));
  let item;
  if (o.role === 'support' && (o.pitSetup || o.activePit)) {
    item = controlWard || supportWard;
  } else {
    item = controlWard && (!supportWard || h.supportWardCharges < 2) ? controlWard : supportWard || controlWard;
  }
  if (!item && (!h.wardCharges || h.heraldEye)) return;
  const wards=ctx.sense.wards, oracle=!h.heraldEye && h.trinket==='oracle_lens' && !(h.sweeperTicksRemaining>0);
  const behind=p=>(p.x+p.y-16000)*(o.side==='blue' ? 1 : -1)<-4000;
  const covered=p=>ctx.sense.structures.some(t=>t.kind==='turret' && t.hp>0 && d(t.position,p)<(t.side===o.side ? 700 : 850)) ||
    o.role==='support' && behind(p) && !ctx.nav.isBrush(p) &&
    !Object.values(ctx.sense.lastSeenEnemies).some(e=>e.elapsedTicks<200 && d(e.position,p)<1300);
  let aim, best=Infinity;
  // Support pit entrance ward priority (P0 fix: 350-550 range, no early distance return)
  if (o.role === 'support' && (o.pitSetup || o.activePit)) {
    const defaultPits = { elemental_dragon:{x:11750,y:3650}, elder_dragon:{x:11750,y:3650}, voidgrubs:{x:4250,y:12350}, herald:{x:4250,y:12350}, baron:{x:4250,y:12350} };
    const pit = o.pitSetup?.center || (o.pitSetup?.kind ? defaultPits[o.pitSetup.kind] : undefined) || o.obj?.position || here;
    const dx = pit.x - here.x, dy = pit.y - here.y;
    const len = Math.hypot(dx, dy) || 1;
    if (len < 1) return;
    const placeRange = item?.itemId === 'control_ward' ? 590 : (item?.itemId === 'bounty_of_worlds' || item?.itemId === 'runic_compass') ? 640 : h.trinket === 'farsight_alteration' ? 3990 : 640;
    for (let dist = Math.min(placeRange, len); dist >= 350; dist -= 25) {
      const p = { x: Math.round(here.x + dx * dist / len), y: Math.round(here.y + dy * dist / len) };
      if (!ctx.nav.isWalkable(p) || !o.safeLanding?.(p)) continue;
      if (ctx.sense.structures.some(t => t.kind === 'turret' && t.hp > 0 && t.side !== o.side && d(t.position, p) <= 850)) continue;
      if (d(here, p) > placeRange) continue;
      if (!wards.some(w => w.side===o.side && d(w.position,pit)<350)) {
        aim = p;
        best = -10000;
        break;
      }
    }
  }
  if (!aim) for (const site of wardSites) {
    const distance=d(here,site);
    if (distance>880) continue;
    const maxRange = item?.itemId==='control_ward' ? 590 : item?.itemId==='runic_compass'||item?.itemId==='bounty_of_worlds' ? 640 : h.trinket==='farsight_alteration' ? 3990 : 640;
    const p=distance<=maxRange ? site : {x:round(here.x+(site.x-here.x)*maxRange/distance),y:round(here.y+(site.y-here.y)*maxRange/distance)};
    if (item?.itemId==='control_ward' && d(here,p) > 600) continue;
    if (covered(p) || !ctx.nav.isWalkable(p) ||
        wards.some(w => w.side===o.side && d(w.position,p)<min(680,w.visionRadius))) continue;
    const cost=distance-(ctx.nav.isBrush(p) ? 360 : 0)- (abs(p.x+p.y-16000)<1400 ? 200 : 0);
    if (cost<best) {aim=p; best=cost;}
  }
  const river=abs(here.x+here.y-16000)<1600;
  const enemyWardNear = ctx.sense.wards.some(w => w.side !== o.side && d(w.position, here) <= 750);
  if (!aim && (river || o.role==='support')) {
    const dir=o.side==='blue' ? 1 : -1;
    for (const p of [{x:here.x+400*dir,y:here.y+400*dir},{x:here.x+400*dir,y:here.y-400*dir},{x:here.x-400*dir,y:here.y+400*dir},here]) {
      if (ctx.nav.isWalkable(p) && !covered(p) && !wards.some(w=>w.side===o.side && d(w.position,p)<850) &&
          (ctx.nav.isBrush(p) || !ctx.sense.minions.some(m=>m.side===o.side && d(m.position,p)<850))) { aim=p; break; }
    }
  }
  if (oracle && !h.sweeperTicksRemaining && (enemyWardNear || ((!item || !aim) && (o.atPit || river || ctx.nav.isBrush(here))))) {
    action.cast={slot:'WARD',targetPos:here}; return;
  }
  if (aim && item?.itemId==='control_ward' && o.role==='support' &&
      !wardSites.slice(-2).some(p=>d(p,aim)<=730) &&
      (!ctx.nav.isBrush(aim) || abs(aim.x+aim.y-16000)>2800)) {
    // Fall back to sightstone ward if control ward placement is invalid
    const fallbackWard = h.inventory.find(i => i && !i.cooldownTicks && h.supportWardCharges > 0 && (i.itemId === 'bounty_of_worlds' || i.itemId === 'runic_compass'));
    if (fallbackWard) item = fallbackWard;
    else if (!h.heraldEye && h.trinket==='stealth_ward' && h.wardCharges) item=undefined;
    else return;
  }
  const stealthCap = item?.itemId === 'bounty_of_worlds' ? 4 : 3;
  if (!aim || !item && oracle || (item ? item.itemId!=='control_ward' : h.trinket==='stealth_ward') &&
      wards.filter(w=>w.owner===h.seatId && w.kind==='stealth' && w.ticksRemaining>200).length>=stealthCap) return;
  action.cast=item ? activate(item.itemId,aim) : {slot:'WARD',targetPos:aim};
}
module.exports = { clearWard, vision };
