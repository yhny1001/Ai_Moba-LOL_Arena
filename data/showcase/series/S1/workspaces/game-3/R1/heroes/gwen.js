module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  // 残血被突进：先用E八方向逃到离敌人最远的可行走点，E不可用才考虑W。
  if (h.hp < h.maxHp*0.42 && d < 650 && f.ready('E')) {
    let best, bestScore = -Infinity;
    for (let i=0;i<8;i++) {
      const a = i*Math.PI/4;
      const p = f.offset(f.here,{x:f.here.x+Math.cos(a),y:f.here.y+Math.sin(a)},320);
      if (!f.ctx.nav.isWalkable(p) || !f.safe(p)) continue;
      const clearance = f.dist(p,e.position);
      if (clearance > bestScore) { bestScore = clearance; best = p; }
    }
    if (best && f.cast('E',undefined,best,341,f.here,true)) return;
  }
  // W是防御泡泡：只在E冷却中或血量尚可时吃爆发，不作固定先手。
  if (h.hp < h.maxHp*0.55 && d <= 750 && (h.hp >= h.maxHp*0.38 || !f.ready('E')) && f.cast('W',undefined,f.here)) return;
  if ((e.hp < e.maxHp*0.45 || d > h.stats.attackRange+120) && f.shot('R',e)) return;
  if (d <= h.stats.attackRange+43 && f.aa(e)) return;
  if (d <= 520 && h.hp > h.maxHp*0.5 && h.hp/h.maxHp >= e.hp/e.maxHp - 0.05 && f.shot('Q',e)) return;
  if (d > h.stats.attackRange+60 && d <= h.stats.attackRange+300 && h.hp > h.maxHp*0.6 &&
      h.hp/h.maxHp > e.hp/e.maxHp + 0.12 &&
      f.foes.filter(o=>f.dist(o.position,e.position)<=650).length<=1 &&
      f.ctx.allies.some(a=>a.hp>0 && f.dist(a.position,f.here)<=1200) && f.cast('E',e)) return;
};
