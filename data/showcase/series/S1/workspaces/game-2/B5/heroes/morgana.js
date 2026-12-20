module.exports = (f,flow) => {
  const h=f.h,e=f.enemy,ally=f.ally;
  const tryActive=(id,pos)=>{
    const it=h.inventory&&h.inventory.find(i=>i&&i.itemId===id&&!i.cooldownTicks);
    if(it&&!f.action.instantCast&&!f.action.cast){f.action.instantCast={slot:'ITEM_ACTIVE',targetUnitId:id,...(pos?{targetPos:pos}:{})};return true;}
    return false;
  };
  const ccAlly=f.ctx.allies.find(a=>a.hp>0&&a.cleanseable&&f.dist(f.here,a.position)<=1100);
  if(ccAlly&&tryActive('mikaels_blessing',ccAlly.position))return;
  const carry=f.ctx.allies.find(a=>a.hp>0&&a.seatId[1]==='4'&&f.dist(f.here,a.position)<=1100)||ally;
  const guard=carry||ally;
  if(guard&&f.ready('E')&&f.dist(f.here,guard.position)<=800){
    const danger=f.foes.some(t=>f.dist(t.position,guard.position)<=600);
    if((danger&&guard.hp<guard.maxHp*0.8||guard.cleanseable)&&f.cast('E',guard))return;
  }
  if(!guard&&f.ready('E')&&f.foes.some(t=>f.gapTo(t)<=600)&&h.hp<h.maxHp*0.8&&f.cast('E',h))return;
  if(e){
    const clump=f.cluster(275,f.reach('W'));
    if(clump&&f.cast('W',undefined,clump))return;
    if(e.rootedTicks>0&&f.ready('W')&&f.dist(f.here,e.position)<=900&&f.cast('W',undefined,e.position))return;
    if(e.shield<250&&f.shot('Q',e))return;
    if(e.shield>=250&&f.aa(e))return;
    if(f.ready('W')&&e.hp<e.maxHp*0.5&&f.dist(f.here,e.position)<=900&&f.cast('W',undefined,e.position))return;
  }
  const rFoes=f.foes.filter(t=>f.gapTo(t)<=625);
  if(f.ready('R')&&(rFoes.length>=2||(guard&&rFoes.some(t=>f.dist(t.position,guard.position)<=450)&&h.hp>h.maxHp*0.35))&&f.cast('R'))return;
  if(ally&&ally.hp<ally.maxHp*0.5){
    const peeler=f.foes.find(t=>f.dist(t.position,ally.position)<=550);
    if(peeler&&f.shot('Q',peeler))return;
  }
  return flow(f,['Q','W','E']);
};
