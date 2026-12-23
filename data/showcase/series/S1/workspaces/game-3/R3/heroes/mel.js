module.exports = (f,flow) => {
  const h=f.h, e=f.enemy, d=e?f.dist(f.here,e.position):Infinity;
  const side=h.seatId[0]==='B'?'blue':'red';
  const marks=t=>Object.values(t.marks||{}).reduce((s,m)=>((m.expiresTick==null||m.expiresTick>f.tick)?(m.stacks||0):0)+s,0);
  const lead=(t,speed,r)=>{ let p=f.ctx?.math?.predictIntercept?(f.ctx.math.predictIntercept(f.here,t.position,t.velocity||{x:0,y:0},speed)||t.position):t.position; if(r&&f.dist(f.here,p)>r) p=f.offset(f.here,p,r); return p; };
  if (!e || d>h.stats.attackRange+340) {
    const wave=f.sense.minions.filter(m=>m.hp>0&&m.side!==side&&f.dist(f.here,m.position)<=f.reach('Q'));
    const pocket=wave.find(m=>wave.filter(n=>f.dist(n.position,m.position)<=180).length>=3);
    if (pocket&&f.ready('Q')&&h.mana>h.maxMana*0.5&&f.safe(pocket.position)&&f.cast('Q',undefined,pocket.position)) return;
    if (!e) return flow(f,['Q','E','W']);
  }
  const low=h.hp<h.maxHp*0.5;
  // W 灵魂折镜：挡飞行物(弹反)或近身爆发前开自护盾。
  if (f.ready('W')) {
    const near=f.foes.filter(t=>t.hp>0&&f.dist(t.position,f.here)<=520);
    if ((f.incoming()||low&&near.length)&&f.cast('W',h,f.here)) return;
  }
  if (!e) return flow(f,['Q','E','W']);
  const qR=f.reach('Q'), eR=f.reach('E');
  // E 阳炎涡旋：穿透法球+禁锢，速度预判。
  if (f.ready('E') && d<=eR) {
    const aim=lead(e,55,eR);
    if (f.safe(aim)&&f.cast('E',e,aim)) return;
  }
  // Q 耀光弹幕：延迟圆形 AoE，按前摇(7t)*速度提前，禁锢目标直接原位落。
  if (f.ready('Q') && d<=qR+180) {
    const v=e.velocity||{x:0,y:0};
    let aim=(e.rootedTicks>0)?{x:Math.round(e.position.x),y:Math.round(e.position.y)}:{x:Math.round(e.position.x+v.x*7),y:Math.round(e.position.y+v.y*7)};
    if (f.dist(f.here,aim)>qR) aim=f.offset(f.here,aim,qR);
    if (f.safe(aim)&&f.cast('Q',undefined,aim)) return;
  }
  // R 鎏金蚀日：全图打击带夺命残影的敌将，只对已标记且残血/多目标时释放。
  if (f.ready('R')) {
    const marked=f.foes.filter(t=>t.hp>0&&marks(t)>0);
    if (marked.length&&(marked.some(t=>t.hp<t.maxHp*0.55)||marked.length>=2)) {
      const pick=marked.sort((a,b)=>a.hp/a.maxHp-b.hp/b.maxHp)[0];
      const reach=f.reach('R');
      const aim=lead(pick,60,reach>200?reach:undefined);
      if (f.cast('R',pick,aim)) return;
    }
  }
  if (f.aa(e)) return;
  return flow(f,['E','Q','W']);
};