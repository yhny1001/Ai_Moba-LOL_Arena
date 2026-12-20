module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position);
  const diver=e.attackRange<400 || ['samira','tristana','lucian','renekton','hecarim','vi','jarvan_iv'].includes(e.championId);
  // 瓦尔基里在突进包线或可见弹道到来前离场；330 才起飞已经吃完第一轮爆发。
  if ((d<300 || diver && d<520 || !!f.incoming() && d<820) && f.ready('W')) {
    const landing=f.offset(f.here,e.position,-600);
    if (f.safe(landing) && f.ctx.nav.isWalkable(landing) && f.cast('W',undefined,landing,600,f.here,true)) return;
  }
  if (f.aa(e)) return;
  if (d<=600 && f.cast('E',e,e.position,600)) return;
  if (h.attackCooldownTicks>2 && f.shot('R',e)) return;
  if (h.attackCooldownTicks>4 && d<=825 && f.cast('Q',e,e.position,825)) return;
  if (d>h.stats.attackRange+43 && f.shot('R',e)) return;
};