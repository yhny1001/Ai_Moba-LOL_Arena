module.exports = (f,flow) => {
  const h=f.h, e=f.enemy, d=e?f.dist(f.here,e.position):Infinity;
  const side=h.seatId[0]==='B'?'blue':'red';
  const lead=(t,speed,r)=>{ let p=f.ctx?.math?.predictIntercept?(f.ctx.math.predictIntercept(f.here,t.position,t.velocity||{x:0,y:0},speed)||t.position):t.position; if(r&&f.dist(f.here,p)>r) p=f.offset(f.here,p,r); return p; };
  // R 二段：冲刺至标记目标，仅对孤立且残血者斩杀。
  if (f.recast('R') && e) {
    const marked=f.mark(e,null,'vex_r')>0 || f.mem.RTarget===e.id;
    const isolated=f.foes.filter(t=>t.hp>0&&f.dist(t.position,e.position)<=450).length<=1;
    if ((marked||e.hp<e.maxHp*0.4)&&isolated&&f.safe(e.position)&&f.cast('R',e,e.position,Infinity)) return;
  }
  if (!e || d>h.stats.attackRange+340) {
    const wave=f.sense.minions.filter(m=>m.hp>0&&m.side!==side&&f.dist(f.here,m.position)<=f.reach('Q'));
    const pocket=wave.find(m=>wave.filter(n=>f.dist(n.position,m.position)<=180).length>=3);
    if (pocket&&f.ready('Q')&&h.mana>h.maxMana*0.5&&f.safe(pocket.position)&&f.cast('Q',undefined,pocket.position)) return;
    if (!e) return flow(f,['Q','E','W']);
  }
  if (!e) return flow(f,['Q','E','W']);
  const qR=f.reach('Q'), eR=f.reach('E');
  // R 一段：只对孤立残血(<=45%)先手，接二段斩杀，避免空砸超长CD。
  if (!f.recast('R') && e.hp<e.maxHp*0.45 && f.ready('R') && d<=f.reach('R')) {
    const isolated=f.foes.filter(t=>t.hp>0&&f.dist(t.position,e.position)<=450).length<=1;
    if (isolated&&f.safe(e.position)) {
      const aim=lead(e,80,f.reach('R'));
      const blocked=f.ctx?.math?.isBlockedByMinion?f.ctx.math.isBlockedByMinion(f.here,aim,130):false;
      if (!blocked&&f.safe(aim)&&f.cast('R',e,aim)) return;
    }
  }
  // E 溟濛渐染：延迟圆形，按前摇*速度提前量落下。
  if (f.ready('E') && d<=eR+200) {
    const v=e.velocity||{x:0,y:0};
    let aim={x:Math.round(e.position.x+v.x*5),y:Math.round(e.position.y+v.y*5)};
    if (f.dist(f.here,aim)>eR) aim=f.offset(f.here,aim,eR);
    if (f.safe(aim)&&f.cast('E',undefined,aim)) return;
  }
  // Q 寒心波云：穿透弹，速度预判。
  if (f.ready('Q') && d<=qR) { if (f.cast('Q',undefined,lead(e,30,qR))) return; }
  // W 生人勿近：自身 475 爆裂 + 护盾。
  if (f.ready('W') && (d<=475 || h.hp<h.maxHp*0.5 && f.foes.some(t=>t.hp>0&&f.dist(t.position,f.here)<=520))) { if (f.cast('W',h,f.here)) return; }
  if (f.aa(e)) return;
  return flow(f,['E','Q','W']);
};