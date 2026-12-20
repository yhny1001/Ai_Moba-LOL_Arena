module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const cone = f.primitive('W','P06');
  // 低血防守优先：先W护盾，否则八方向E逃生。
  if (h.hp < h.maxHp*0.38 && d < 650) {
    if (cone && f.ready('W') && d <= cone.range+43 && (f.shot('W',e) || f.cast('W',e))) return;
    let best, bestScore = -Infinity;
    for (let i=0;i<8;i++) {
      const a = i*Math.PI/4;
      const p = f.offset(f.here,{x:f.here.x+Math.cos(a),y:f.here.y+Math.sin(a)},320);
      if (!f.ctx.nav.isWalkable(p) || !f.safe(p)) continue;
      const clearance = f.dist(p,e.position);
      if (clearance > bestScore) { bestScore = clearance; best = p; }
    }
    if (best && f.cast('E',undefined,best,801,f.here,true)) return;
  }
  // 收紧R：血量健康、贴身、人数不亏且目标残血或可斩杀才交。
  if (d <= 400 && f.ready('R') && h.hp > h.maxHp*0.55 &&
      (f.executes('R',e) || e.hp < e.maxHp*0.45 && f.order.enemiesNear <= f.order.alliesNear) && f.cast('R',e)) return;
  if (cone && d <= cone.range*0.8 && (h.hp < h.maxHp*0.55 || e.hp < e.maxHp*0.30) && f.shot('W',e)) return;
  if (d <= h.stats.attackRange+43 && f.aa(e)) return;
  if (f.ready('Q') && h.attackCooldownTicks && d <= h.stats.attackRange+80) { f.cast('Q'); if (f.aa(e)) return; }
  return flow(f,['E']);
};
