module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position), range=h.stats.attackRange;
  const incoming=f.incoming();
  const diver=e.attackRange<400 || ['samira','tristana','lucian','renekton','hecarim','vi','jarvan_iv'].includes(e.championId);
  // 奥术跃迁只负责脱离突进和弹道，不再被通用连招送进敌方后排。
  if ((d<330 || diver && d<560 || incoming && d<900) && f.ready('E')) {
    const candidates=[f.offset(f.here,e.position,-475)];
    for (let i=0;i<8;i++) {
      const angle=i*Math.PI/4, aim={x:f.here.x+Math.cos(angle)*100,y:f.here.y+Math.sin(angle)*100};
      for (const radius of [475,400,325,250]) candidates.push(f.offset(f.here,aim,radius));
    }
    let landing, best=-Infinity;
    for (const p of candidates) {
      if (!f.ctx.nav.isWalkable(p) || !f.safe(p) ||
          f.ctx.sense.structures.some(t=>t.kind==='turret'&&t.hp>0&&t.side!==f.order.side&&f.dist(p,t.position)<=850) ||
          f.ctx.sense.activeSkillshots.some(s=>f.threatens(s,f.order.side,p,8))) continue;
      const score=f.dist(p,e.position)+Math.max(0,f.dist(f.here,f.order.fountain)-f.dist(p,f.order.fountain))*0.35;
      if (score>best) { best=score; landing=p; }
    }
    if (landing && f.cast('E',undefined,landing,475,f.here,true)) return;
  }
  if (f.ready('R') && d>range+180 &&
      (f.executes('R',e) || e.hp<e.maxHp*0.55 || f.cluster(260,d+160)) && f.shot('R',e)) return;
  if (f.aa(e)) return;
  if ((h.attackCooldownTicks>0 || d>range+43) && f.shot('Q',e)) return;
  if (h.attackCooldownTicks>3 && f.shot('W',e)) return;
};
