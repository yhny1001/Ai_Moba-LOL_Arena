module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, ally = f.ally, d = e ? f.dist(f.here,e.position) : Infinity;
  const tryActive = (id, pos) => {
    const it = h.inventory && h.inventory.find(i => i && i.itemId === id && !i.cooldownTicks);
    if (it && !f.action.instantCast && !f.action.cast) {
      f.action.instantCast = {slot:'ITEM_ACTIVE', targetUnitId:id, ...(pos ? {targetPos:pos} : {})};
      return true;
    }
    return false;
  };
  if (ally) {
    const r = ally.hp / ally.maxHp;
    const near = f.foes.filter(t => f.dist(t.position, ally.position) <= 700).length;
    if ((r < 0.60 || near >= 2 && r < 0.85 || h.hp < h.maxHp*0.48) && tryActive('locket', f.here)) return;
    if ((r < 0.74 || near >= 1 && r < 0.86) && tryActive('redemption', ally.position)) return;
  } else if (h.hp < h.maxHp*0.48 && tryActive('locket', f.here)) return;
  if (h.hp < h.maxHp*0.45 && tryActive('gargoyle_plate', f.here)) return;
  const kill = f.foes.find(t => f.executes('R',t) && f.dist(f.here,t.position) <= f.reach('R'));
    if (kill) {
      const delay = f.primitive('R','P15')?.castDelayTicks || 0;
      const aim = f.offset(kill.position,{x:kill.position.x+kill.velocity.x,y:kill.position.y+kill.velocity.y},
        Math.min(160,Math.hypot(kill.velocity.x,kill.velocity.y)*delay));
      if (f.cast('R',kill,aim) || f.cast('R',kill)) return;
    }
    if (!e) return;
    if (f.h.hp < f.h.maxHp*0.45 && f.ready('W') && f.cast('W')) return;
    const carrySafe=!ally||(ally.hp>ally.maxHp*0.55&&!f.foes.some(t=>f.dist(t.position,ally.position)<=650));
    if (ally&&carrySafe&&h.hp>h.maxHp*0.6&&e.hp<e.maxHp*0.7&&f.ready('W')&&d<=1200&&d>500&&f.safe(e.position)&&f.cast('W')) return;
    if (d <= 370 && f.safe(f.offset(f.here,e.position,d+90)) && f.cast('E',e,f.offset(f.here,e.position,d+90),550)) return;
    if (f.dist(f.here,e.position) > 650 && !f.safe(e.position)) return flow(f,['W']);
    const shareAlly = f.ctx.allies.find(a => a.hp > 0 && (a.seatId[1]==='4' || a.seatId[1]==='3') && f.dist(a.position,e.position) <= a.stats.attackRange+320);
    if (shareAlly && !f.executes('R',e) && e.hp < e.maxHp*0.28 && f.dist(f.here,e.position) > f.h.stats.attackRange+40) return flow(f,['W']);
    if (f.shot('Q',e)) return;
    return flow(f,['W']);
};