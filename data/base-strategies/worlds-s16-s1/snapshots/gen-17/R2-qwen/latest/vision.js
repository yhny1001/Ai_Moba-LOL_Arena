const walkTo=target=>({mode:'path_to',target});
const stopMove=()=>({mode:'stop'});
const {min,max,round,hypot,abs} = Math;
const activate=(item,targetPos)=>({slot:'ITEM_ACTIVE',targetUnitId:item,...(targetPos && {targetPos})});
const wardSites = [[6198,9600],[9185,6463],[2267,11520],[10660,2167],[585,12898],[1540,14460],[3103,15415],[3238,7338],[3728,5668],[7900,3358],[6980,5205],[9803,6400],[6815,9538],[13733,4480],[5340,13833],[15415,3103],[14460,1540],[12898,585],[12763,8663],[12273,10333],[8100,12643],[9020,10795],[11750,3650],[4250,12350]].map(([x,y])=>({x,y}));
function wardBlocked(ctx,action,o) {
  const h=ctx.self;
  return !h.lolRules || !h.hp || h.attackWindupTicks || h.recallTicksRemaining || h.castLockTicksRemaining>0 ||
    action.shopOp || action.cast || action.instantCast || action.move?.mode==='recall' ||
    o.laneDisengage || o.towerEscape || o.returningToShop || o.secure || o.contestedPit || o.pitMode && o.pitMode !== 'burn' ||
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
  // P0：清野普攻不再阻断资源前落眼，只有硬锁/前摇才让路。
  // P0：资源前落眼不再被清野普攻 cast 阻断，只被真正的硬锁阻断。
  const urgentBlocked = !h.lolRules || !h.hp || h.attackWindupTicks || action.shopOp || action.instantCast ||
    action.move?.mode==='recall' || h.recallTicksRemaining>0 || h.castLockTicksRemaining>0 || o.secure ||
    o.towerEscape || o.returningToShop || o.laneDisengage ||
    ['Q','W','E','R'].some(k => h.skills[k].charging);
  if (!urgentBlocked && o.role==='jungle' && h.lolRules && !o.defense && !o.nearFountain &&
      h.hp>h.maxHp*0.40 && !ctx.sense.visibleEnemies.some(e=>e.hp && d(here,e.position)<850)) {
    // P0: every grub/herald/baron and every dragon respawn gets its own 30s pre-window, not one hard-coded spawn.
    const epicKinds=['baron','herald','voidgrubs','elemental_dragon','elder_dragon'];
    const urgent=[{x:4250,y:12350,spawns:[9600,18000,24000,31200,38400,45600,52800]},{x:11750,y:3650,spawns:[6000,12000,18000,24000,30000,36000,42000,48000]}]
      .map(p=>({...p,spawn:p.spawns.find(s=>ctx.tick>=s-900 && ctx.tick<=s+300)}))
      .find(p=>d(here,p)<=9000 && (p.spawn!==undefined ||
        ctx.sense.monsters.some(m=>(m.hp>0 || m.respawnTicksRemaining>0 && m.respawnTicksRemaining<=900) &&
          epicKinds.includes(m.kind) && m.position && d(m.position,p)<=900)));
    // P0：资源前只认真眼覆盖，假眼不再顶替 control_ward（19:13/24:35/31:02 实眼0）。
    // P0：资源前 700 内己方真眼数 <2 就继续补眼；真假眼分别计算，携带真眼不再禁用饰品眼。
    const ownPinkNear=urgent ? ctx.sense.wards.filter(w=>w.side===o.side && w.kind==='control' && w.position && d(w.position,urgent)<=700 &&
        (w.ticksRemaining===undefined || w.ticksRemaining>600)) : [];
    if (urgent && ownPinkNear.length<2) {
      const pink=h.inventory.find(i=>i && !i.cooldownTicks && i.itemId==='control_ward');
      const trinket=h.wardCharges>0 && !h.heraldEye && h.trinket==='stealth_ward' &&
        ctx.sense.wards.filter(w=>w.owner===h.seatId && w.kind==='stealth' && w.ticksRemaining>200).length<3;
      if (pink || trinket) {
        const homeGap=d(o.fountain,urgent)||1;
        const reach=pink?600:650;
        // P0：350/450/550 多候选可行走点，单点被地形挡住不再整次落眼失败。
        // 围绕资源的 8 方向 × 350/450/550 可行走点，避开敌方 850 塔圈，单点被挡不再整次放弃。
        // P0：真眼只被同类真眼 350 排斥，假眼只被同类假眼 400 排斥；逐 tick 落满两颗实眼。
        const cands=[];
        for (const radius of [350,450,550]) for (let i=0;i<8;i++) {
          const a=i*Math.PI/4;
          const c={x:round(urgent.x+radius*Math.cos(a)),y:round(urgent.y+radius*Math.sin(a))};
          if (c.x<0 || c.y<0 || c.x>16000 || c.y>16000) continue;
          if (!ctx.nav.isWalkable(c) || !o.safeLanding(c)) continue;
          if (ctx.sense.structures.some(t=>t.kind==='turret' && t.hp>0 && t.side!==o.side && d(t.position,c)<=850)) continue;
          cands.push(c);
        }
        const pickWard=kind=>{
          const same=ctx.sense.wards.filter(w=>w.side===o.side && w.kind===kind && w.position);
          let best, score=-Infinity;
          for (const c of cands) {
            if (same.some(w=>d(w.position,c)<=(kind==='control' ? 350 : 400))) continue;
            const sep=same.length ? min(...same.map(w=>d(w.position,c))) : 600;
            const value=sep-d(here,c)*0.15;
            if (value>score) { score=value; best=c; }
          }
          return best;
        };
        let usePink=!!pink, p=usePink ? pickWard('control') : undefined;
        if (!p && trinket) { usePink=false; p=pickWard('stealth'); }
        if (p) {
          // 清野 Q/W/E cast 不再阻断资源前落眼：只受硬锁（urgentBlocked）约束。
          if (d(here,p)<=reach && !h.attackWindupTicks &&
              !(h.stunnedTicks>0 || h.suppressedTicks>0 || h.airborneTicks>0 || h.tauntedTicks>0 || h.polymorphedTicks>0)) {
            delete action.cast; delete action.instantCast;
            action.move=stopMove();
            action.cast=usePink?activate('control_ward',p):{slot:'WARD',targetPos:p};
            action.intentTag='资源前落眼';
            mem.checkWard=ctx.tick+40;
            return;
          }
          // P0：资源前 30s 允许从 6000 外前移落眼；清营途中/低血不启动，保住 CS@10。
          // P1：资源前21秒允许断掉小野转视野，敌情半径 1600→1050，贴身 650 直接落眼。
          const preWindow = urgent.spawn!==undefined && ctx.tick>=urgent.spawn-600 && h.hp>h.maxHp*0.50;
          if ((d(here,p)<=1100 || preWindow && d(here,p)<=1300) &&
              (!o.obj || o.obj.hp<=0 || o.obj.kind==='scuttle' || d(here,o.obj.position)>650) && o.safeFarmPath(p,80) &&
              (d(here,p)<=650 || !ctx.sense.visibleEnemies.some(e=>e.hp && d(e.position,p)<=1050))) {
            action.move=walkTo(p);
            action.intentTag='前移资源视野';
            return;
          }
        }
      }
    }
  }
  if (wardBlocked(ctx,action,o)) return;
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
  if (!item && (!h.wardCharges || h.heraldEye)) return;
  const wards=ctx.sense.wards, oracle=!h.heraldEye && h.trinket==='oracle_lens' && h.wardCharges>0;
  const behind=p=>(p.x+p.y-16000)*(o.side==='blue' ? 1 : -1)<-4000;
  const covered=p=>ctx.sense.structures.some(t=>t.kind==='turret' && t.hp>0 && d(t.position,p)<(t.side===o.side ? 700 : 850)) ||
    o.role==='support' && behind(p) && !ctx.nav.isBrush(p) &&
    !Object.values(ctx.sense.lastSeenEnemies).some(e=>e.elapsedTicks<200 && d(e.position,p)<1300);
  let aim, best=Infinity;
  for (const site of wardSites) {
    const distance=d(here,site);
    if (distance>880) continue;
    const p=distance<=600 ? site : {x:round(here.x+(site.x-here.x)*595/distance),y:round(here.y+(site.y-here.y)*595/distance)};
    if (distance>600 && !ctx.nav.isBrush(p) || covered(p) || !ctx.nav.isWalkable(p) ||
        wards.some(w => w.side===o.side && d(w.position,p)<min(680,w.visionRadius))) continue;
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
  // Jungle river/pit-entrance wards from my own walkable 350-550 band, not only the baked site list.
  if (!aim && o.role === 'jungle' && h.hp > h.maxHp*0.45) {
    for (let i=0;i<8;i++) {
      const a=i*Math.PI/4, p={x:round(here.x+460*Math.cos(a)),y:round(here.y+460*Math.sin(a))};
      if (p.x<0 || p.y<0 || p.x>16000 || p.y>16000 || !ctx.nav.isWalkable(p) || covered(p)) continue;
      if (!(ctx.nav.isBrush(p) || abs(p.x+p.y-16000)<1800)) continue;
      if (wards.some(w => w.side===o.side && d(w.position,p)<700)) continue;
      aim=p; break;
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
