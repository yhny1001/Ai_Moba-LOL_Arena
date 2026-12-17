module.exports = (f,flow) => {
  const h=f.h, e=f.enemy, d=e?f.dist(f.here,e.position):Infinity;
  const side=h.seatId[0]==='B'?'blue':'red';
  const lead=(t,speed,r)=>{ let p=f.ctx?.math?.predictIntercept?(f.ctx.math.predictIntercept(f.here,t.position,t.velocity||{x:0,y:0},speed)||t.position):t.position; if(r&&f.dist(f.here,p)>r) p=f.offset(f.here,p,r); return p; };
  if (!e || d>h.stats.attackRange+320) {
    const wave=f.sense.minions.filter(m=>m.hp>0&&m.side!==side&&f.dist(f.here,m.position)<=f.reach('Q'));
    const pocket=wave.find(m=>wave.filter(n=>f.dist(n.position,m.position)<=170).length>=3);
    if (pocket&&f.ready('Q')&&h.mana>h.maxMana*0.5&&f.safe(pocket.position)&&f.cast('Q',undefined,pocket.position)) return;
    if (!e) return flow(f,['Q','E','W']);
  }
  if (!e) return flow(f,['Q','E','W']);
  const qR=f.reach('Q'), eR=f.reach('E'), rR=f.reach('R');
  const low=h.hp<h.maxHp*0.42;
  // E 魅惑妖术：预判并过滤被封兵线，作为连招起手。
  if (f.ready('E') && d<=eR) {
    const aim=lead(e,75,eR);
    const blocked=f.ctx?.math?.isBlockedByMinion?f.ctx.math.isBlockedByMinion(f.here,aim,120):false;
    if (!blocked && f.safe(aim) && f.cast('E',e,aim)) return;
  }
  // Q 欺诈宝珠：去程魔伤/返程真伤，投射物速度预判。
  if (f.ready('Q') && d<=qR) { if (f.cast('Q',undefined,lead(e,75,qR))) return; }
  // W 妖异狐火：自身 550 新星 + 移速，贴脸或低血时开。
  if (f.ready('W') && (d<=550 || low && f.foes.some(t=>t.hp>0&&f.dist(t.position,f.here)<=520))) { if (f.cast('W',h,f.here)) return; }
  // R 灵魄突袭：仅对孤立残血执行，或低血时严格拉开身位，绝不钻人群。
  if (f.ready('R') && d<=rR) {
    const packed=f.foes.filter(t=>t.hp>0&&f.dist(t.position,e.position)<=470).length;
    if ((f.executes('R',e)||e.hp<e.maxHp*0.32) && packed<=1 && f.safe(e.position) && f.cast('R',e)) return;
    if (low && packed>=1 && d>320) {
      const threat=f.foes.filter(t=>t.hp>0).sort((a,b)=>f.dist(a.position,f.here)-f.dist(b.position,f.here))[0];
      if (threat) {
        const away=f.offset(f.here,threat.position,-300);
        if (f.ctx?.nav?.isWalkable?.(away)&&f.safe(away)&&f.foes.every(t=>f.dist(away,t.position)>f.dist(f.here,t.position))&&f.cast('R',undefined,away,rR)) return;
      }
    }
  }
  if (f.aa(e)) return;
  return flow(f,['E','Q','W']);
};