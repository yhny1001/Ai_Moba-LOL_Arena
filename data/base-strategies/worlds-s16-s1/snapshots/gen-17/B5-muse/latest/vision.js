const walkTo=target=>({mode:'path_to',target});
const stopMove=()=>({mode:'stop'});
const {min,max,round,hypot,abs} = Math;
const activate=(item,targetPos)=>({slot:'ITEM_ACTIVE',targetUnitId:item,...(targetPos && {targetPos})});
const wardSites = [[6198,9600],[9185,6463],[2267,11520],[10660,2167],[585,12898],[1540,14460],[3103,15415],[3238,7338],[3728,5668],[7900,3358],[6980,5205],[9803,6400],[6815,9538],[13733,4480],[5340,13833],[15415,3103],[14460,1540],[12898,585],[12763,8663],[12273,10333],[8100,12643],[9020,10795],[11750,3650],[4250,12350]].map(([x,y])=>({x,y}));
function wardBlocked(ctx,action,o) {
  const h=ctx.self;
  const objectiveWard = o.role==='support' && (o.prepPit || o.activePit || o.atPit);
  if (!h.lolRules || !h.hp || h.recallTicksRemaining || h.castLockTicksRemaining>0 ||
    action.shopOp || action.move?.mode==='recall' ||
    o.towerEscape || o.returningToShop ||
    ['Q','W','E','R'].some(k => h.skills[k].charging)) return true;
  if (h.attackWindupTicks) return true;
  if (action.instantCast && !objectiveWard) return true;
  if (action.instantCast && objectiveWard) return true;
  if (action.cast && !objectiveWard) return true;
  if (action.cast && objectiveWard) {
    if (action.cast.slot!=='AA') return true;
    const tid=action.cast.targetUnitId;
    if (tid && ctx.sense.visibleEnemies.some(e=>e.id===tid && e.hp>0)) return true;
    if (ctx.sense.visibleEnemies.some(e=>e.hp && (o.dist(h.position,e.position)<=300 || (o.prepPit && o.dist(o.prepPit,e.position)<=300)))) return true;
    return false;
  }
  if (o.secure && !objectiveWard) return true;
  return false;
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
  const prepWard=o.prepPit && o.role==='support' && d(here,o.prepPit)<=750;
  const prepBypass = prepWard && h.hp>=h.maxHp*0.45 && !ctx.sense.visibleEnemies.some(e => e.hp && (d(here,e.position)<=300 || d(o.prepPit,e.position)<=350));
  const dangerRadius = prepWard ? 300 : prepBypass ? 360 : escort ? 500 : 800;
  const enemyTooClose = ctx.sense.visibleEnemies.some(e => e.hp && d(here,e.position)<(escort && !prepWard ? max(500,(e.attackRange||550)+90) : dangerRadius));
  if (o.nearFountain || (o.threatened && !escort && !prepWard) || ctx.tick<(mem.checkWard || 0) || enemyTooClose) return;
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
  const wardRange=item ? (item.itemId==='control_ward' ? 600 : 650) : (h.trinket==='farsight_alteration' ? 4000 : 650);
  const behind=p=>(p.x+p.y-16000)*(o.side==='blue' ? 1 : -1)<-4000;
  const covered=p=>ctx.sense.structures.some(t=>t.kind==='turret' && t.hp>0 && d(t.position,p)<(t.side===o.side ? 700 : 850)) ||
    o.role==='support' && behind(p) && !ctx.nav.isBrush(p) &&
    !Object.values(ctx.sense.lastSeenEnemies).some(e=>e.elapsedTicks<200 && d(e.position,p)<1300);
  let aim, best=Infinity;
  const ownPitWards=o.prepPit?wards.filter(w=>w.side===o.side&&d(w.position,o.prepPit)<=900).length:0;
  const minDupFor=w=>ownPitWards<2?180:min(680,w.visionRadius||650);
  if (prepWard) {
    const dirx=o.prepPit.x-here.x, diry=o.prepPit.y-here.y, len=hypot(dirx,diry)||1;
    const nx=dirx/len, ny=diry/len, px=-ny, py=nx;
    for (const rr of [350,450,550]) for (const off of [0,250,-250]) {
      const base={x:round(o.prepPit.x-nx*rr),y:round(o.prepPit.y-ny*rr)};
      const p={x:round(base.x+px*off),y:round(base.y+py*off)};
      if(d(here,p)>wardRange-5) continue;
      if (!ctx.nav.isWalkable(p) || !o.safeLanding(p) || covered(p)) continue;
      if (wards.some(w=>w.side===o.side && d(w.position,p)<minDupFor(w))) continue;
      if (ctx.sense.visibleEnemies.some(e=>e.hp && d(e.position,p)<350)) continue;
      const cost=d(o.prepPit,p)-50;
      if (cost<best) {aim=p; best=cost;}
    }
  }
  if (o.role==='support' && o.prepPit && !aim && d(here,o.prepPit)>900) return;
  for (const site of wardSites) {
    if (o.prepPit && o.role==='support' && d(site,o.prepPit)>1200) continue;
    if(o.prepPit&&o.role==='support'&&d(here,o.prepPit)>750&&d(here,site)>wardRange) continue;
    const distance=d(here,site);
    if (distance>wardRange+280) continue;
    const proj=Math.min(distance-10,wardRange-5);
    const p=distance<=600 ? site : {x:round(here.x+(site.x-here.x)*proj/distance),y:round(here.y+(site.y-here.y)*proj/distance)};
    if (distance>wardRange && !ctx.nav.isBrush(p) || covered(p) || !ctx.nav.isWalkable(p) ||
        wards.some(w => w.side===o.side && d(w.position,p)<minDupFor(w))) continue;
    const cost=distance-(ctx.nav.isBrush(p) ? 360 : 0)- (abs(p.x+p.y-16000)<1400 ? 200 : 0);
    if (cost<best) {aim=p; best=cost;}
  }
  const river=abs(here.x+here.y-16000)<1600;
  if (!aim && !o.prepPit && !o.activePit && (river || o.role==='support')) {
    const dir=o.side==='blue' ? 1 : -1;
    for (const p of [{x:here.x+400*dir,y:here.y+400*dir},{x:here.x+400*dir,y:here.y-400*dir},{x:here.x-400*dir,y:here.y+400*dir},here]) {
      if (ctx.nav.isWalkable(p) && !covered(p) && !wards.some(w=>w.side===o.side && d(w.position,p)<850) &&
          (ctx.nav.isBrush(p) || !ctx.sense.minions.some(m=>m.side===o.side && d(m.position,p)<850))) { aim=p; break; }
    }
  }
  const enemyStealth=ctx.sense.wards.some(w=>w.side!==o.side && w.kind==='stealth' && d(w.position,here)<=750);
  if (oracle && (enemyStealth || !item || !aim) && (o.atPit || river || ctx.nav.isBrush(here)) && !h.sweeperTicksRemaining) {
    action.cast={slot:'WARD',targetPos:here}; return;
  }
  const objectiveAim = Boolean(aim && (o.prepPit && d(aim,o.prepPit)<=900 || o.activePit || o.atPit));
  if (aim && item && item.itemId==='control_ward' && o.role==='support') {
    const fb0=h.inventory.find(i=>i && !i.cooldownTicks && h.supportWardCharges>0 && (i.itemId==='runic_compass'||i.itemId==='bounty_of_worlds'));
    if (fb0) item=fb0;
    else if (!h.heraldEye && h.trinket==='stealth_ward' && h.wardCharges) item=undefined;
  }
  if (aim && item?.itemId==='control_ward' && o.role==='support' &&
      wards.some(w=>w.owner===h.seatId && w.kind==='control')) {
    const fb=h.inventory.find(i=>i && !i.cooldownTicks && h.supportWardCharges>0 && (i.itemId==='runic_compass'||i.itemId==='bounty_of_worlds'));
    if (fb) item=fb;
    else if (!h.heraldEye && h.trinket==='stealth_ward' && h.wardCharges) item=undefined;
  }
  if (aim && !item) {
    const fb2=h.inventory.find(i=>i && !i.cooldownTicks && h.supportWardCharges>0 && (i.itemId==='runic_compass'||i.itemId==='bounty_of_worlds'));
    if (fb2) item=fb2;
  }
  const ownPitWard=o.prepPit&&wards.some(w=>w.side===o.side&&d(w.position,o.prepPit)<=700);
  const ownPitCount=o.prepPit?wards.filter(w=>w.side===o.side&&d(w.position,o.prepPit)<=900).length:0;
  if (!aim) return;
  const _cap=item?.itemId==='bounty_of_worlds'?4:3;
  const _ownStealth=wards.filter(w=>w.owner===h.seatId&&w.kind==='stealth'&&w.ticksRemaining>200).length;
  if ((!item && oracle) || ((item ? item.itemId!=='control_ward' : h.trinket==='stealth_ward') && _ownStealth>=_cap)) {
    if (o.prepPit&&o.role==='support'&&ownPitCount<2&&(h.supportWardCharges||0)>0) {
      const _fb=h.inventory.find(i=>i&&!i.cooldownTicks&&h.supportWardCharges>0&&(i.itemId==='runic_compass'||i.itemId==='bounty_of_worlds'));
      const _cw=h.inventory.find(i=>i&&!i.cooldownTicks&&i.itemId==='control_ward');
      if (_fb) item=_fb; else if (_cw) item=_cw; else return;
      action.cast=item ? activate(item.itemId,aim) : {slot:'WARD',targetPos:aim}; return;
    }
    return;
  }
  action.cast=item ? activate(item.itemId,aim) : {slot:'WARD',targetPos:aim};
}
module.exports = { clearWard, vision };
