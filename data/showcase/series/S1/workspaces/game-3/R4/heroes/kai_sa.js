module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position);
  // 极限超载不是位移：先兑现普攻，只在真实AA空窗补攻速，不再原地E后停手。
  if (f.aa(e)) return;
  if (h.attackCooldownTicks>0 && d<=h.stats.attackRange+80 && f.ready('E') &&
      f.cast('E',undefined,f.here,0,f.here,true)) return;
  if (d<=f.reach('Q') && (h.attackCooldownTicks>2 || f.foes.filter(t => f.dist(t.position,e.position)<350).length>1) && f.cast('Q',e,e.position)) return;
  if (h.attackCooldownTicks>5 && f.shot('W',e)) return;
  const defenders=f.foes.filter(t => f.dist(t.position,e.position)<900).length;
  const escort=f.ctx.allies.filter(a => a.hp && f.dist(a.position,e.position)<900).length;
  const finish=f.ready('R') && e.hp<e.maxHp*0.18 && f.safe(e.position) &&
    escort>0 && defenders<=escort;
  if (finish && f.cast('R',e,e.position)) return;
};