module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position), range=h.stats.attackRange;
  const diver=e.attackRange<400 || ['samira','tristana','renekton','sejuani','wukong'].includes(e.championId);
  const longEngage=['malphite','nocturne','zac','hecarim','camille','vi','jarvan_iv'].includes(e.championId) && d<1050;
  // 长距离开团不必先走进 750 的绳网命中圈；向身后反冲就是技能本身的价值。
  if (longEngage && f.ready('E')) {
    const aim=f.offset(f.here,e.position,Math.min(700,d));
    if (f.cast('E',undefined,aim,f.reach('E'))) return;
  }
  if ((d<400 || diver&&d<700 || f.incoming() && d<900) && f.ready('E') && f.shot('E',e)) return;
  const trapped=f.sense.companions?.some(c => c.owner===h.seatId && c.kind==='trap' &&
    f.dist(c.position,e.position)<130);
  if (!trapped && diver && d<760 && (h.skills.W.charges ?? 1)>0) {
    const point=f.offset(f.here,e.position,Math.min(430,d*0.58));
    if (f.cast('W',undefined,point)) return;
  }
  const kill=f.ready('R') && f.foes.find(t => {
    const gap=f.dist(f.here,t.position);
    if (!(gap>range+70 && gap<=f.reach('R') && (f.executes('R',t) || t.hp<t.maxHp*0.34))) return false;
    const dx=t.position.x-f.here.x, dy=t.position.y-f.here.y, length2=dx*dx+dy*dy;
    // 让子弹飞可被更靠近发射点的敌将拦截，不为必被挡的引导付出站位代价。
    return !f.foes.some(b => {
      if (b.id===t.id || b.stasisTicks>0) return false;
      const bx=b.position.x-f.here.x, by=b.position.y-f.here.y;
      const along=(bx*dx+by*dy)/length2;
      if (along<=0 || along>=1) return false;
      const px=f.here.x+dx*along, py=f.here.y+dy*along;
      return f.dist(b.position,{x:px,y:py})<=70/2+43;
    });
  });
  if (kill && f.cast('R',kill)) return;
  // 凯特琳的主要输出是爆头和持续普攻；Q 只填空窗或处理射程外目标。
  if (f.aa(e)) return;
  if ((h.attackCooldownTicks>3 || d>range+43) && d<=f.reach('Q') && f.shot('Q',e)) return;
  if (!trapped && h.attackCooldownTicks>4 && d<=f.reach('W') &&
      (h.skills.W.charges ?? 1)>0 && f.cast('W',undefined,e.position)) return;
};
