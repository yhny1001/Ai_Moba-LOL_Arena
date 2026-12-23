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
  // R 灵魄突袭（point 位移）：进攻只打孤立残血；被贴身或低血时按落点连续位移脱离，并消费 recast 窗口的二/三段。
  const rSpot = (limit=rR+120) => {
    const threat=f.foes.filter(t=>t.hp>0).sort((a,b)=>f.dist(a.position,f.here)-f.dist(b.position,f.here))[0];
    const gap=threat?f.dist(threat.position,f.here):Infinity;
    if (!threat || gap<1 || gap>limit) return;
    const away=f.offset(f.here,threat.position,-Math.round(rR*0.9));
    if (f.ctx?.nav?.isWalkable?.(away)===false || !f.safe(away)) return;
    if (!f.foes.every(t=>t.hp<=0 || f.dist(away,t.position)>f.dist(f.here,t.position)+10)) return;
    return away;
  };
  const pressed=f.foes.some(t=>t.hp>0 && f.dist(t.position,f.here)<=Math.max(330,(t.attackRange||175)+55));
  const bail=h.hp<h.maxHp*0.42 || (h.hp<h.maxHp*0.65 &&
    (pressed || f.foes.filter(t=>t.hp>0 && f.dist(t.position,f.here)<=900).length>=2));
  if (f.recast('R')) {
    const fin=f.foes.filter(t=>t.hp>0 && f.dist(t.position,f.here)<=rR && f.safe(t.position)).sort((a,b)=>a.hp-b.hp)[0];
    if (fin && (f.executes('R',fin)||fin.hp<fin.maxHp*0.30) && f.cast('R',fin,fin.position,rR)) return;
    const away=bail && rSpot(900);
    if (away && f.cast('R',undefined,away,rR)) return;
  } else if (f.ready('R')) {
    const packed=f.foes.filter(t=>t.hp>0&&f.dist(t.position,e.position)<=470).length;
    if (d<=rR && (f.executes('R',e)||e.hp<e.maxHp*0.32) && packed<=1 && f.safe(e.position) && f.cast('R',e,e.position,rR)) return;
    const away=bail && rSpot();
    if (away && f.cast('R',undefined,away,rR)) return;
  }
  if (f.aa(e)) return;
  return flow(f,['E','Q','W']);
};