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
  if(guard){
    const r=guard.hp/guard.maxHp;
    const near=f.foes.filter(t=>f.dist(t.position,guard.position)<=700);
    if((r<0.62||near.length>=2&&r<0.85||h.hp<h.maxHp*0.48)&&tryActive('locket',f.here))return;
    if((r<0.74||near.length>=1&&r<0.86)&&tryActive('redemption',guard.position))return;
  } else if(h.hp<h.maxHp*0.48&&tryActive('locket',f.here))return;
  if(h.hp<h.maxHp*0.45&&tryActive('gargoyle_plate',f.here))return;
  if(guard&&f.ready('R')&&guard.hp<guard.maxHp*0.5&&f.foes.some(t=>f.dist(t.position,guard.position)<=550)&&f.use('R',guard))return;
  if(e&&f.ready('R')&&f.gapTo(e)<=260&&e.hp<e.maxHp*0.28&&f.use('R',e))return;
  if(guard){
    const diver=f.foes.filter(t=>f.dist(t.position,guard.position)<=550).sort((a,b)=>f.dist(a.position,guard.position)-f.dist(b.position,guard.position))[0];
    if(diver){
      if(diver.shield<250&&f.shot('Q',diver))return;
      if(f.ready('W')&&f.dist(f.here,diver.position)<=1000&&f.safe(diver.position)&&f.ctx.nav.isWalkable(diver.position)&&f.cast('W',undefined,diver.position))return;
      if(f.ready('E')&&h.hp<h.maxHp*0.8&&f.cast('E'))return;
      if(f.aa(diver))return;
    }
  }
  if(e&&e.shield<250&&f.shot('Q',e))return;
  if(e&&e.shield>=250&&f.aa(e))return;
  if(e&&f.ready('W')&&f.gapTo(e)<=1000&&f.gapTo(e)>=350&&f.safe(e.position)&&f.ctx.nav.isWalkable(e.position)&&f.foes.length<=f.ctx.allies.filter(a=>a.hp>0).length+1&&f.cast('W',undefined,e.position))return;
  if(f.ready('E')&&h.hp<h.maxHp*0.65&&f.foes.some(t=>f.gapTo(t)<=500)&&f.cast('E'))return;
  return flow(f,['Q','W','E']);
};
