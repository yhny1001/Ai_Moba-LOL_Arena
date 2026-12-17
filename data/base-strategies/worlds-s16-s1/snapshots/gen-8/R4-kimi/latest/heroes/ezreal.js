module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position), range=h.stats.attackRange;
  const incoming=f.incoming();
  const diver=e.attackRange<400 || ['samira','tristana','lucian','renekton','hecarim','vi','jarvan_iv'].includes(e.championId);
  // 奥术跃迁只负责脱离突进和弹道，不再被通用连招送进敌方后排。
  if ((d<330 || diver && d<560 || incoming && d<900) && f.ready('E')) {
    const landing=f.offset(f.here,e.position,-475);
    if (f.safe(landing) && f.ctx.nav.isWalkable(landing) &&
        f.cast('E',undefined,landing,475,f.here,true)) return;
  }
  if (f.ready('R') && d>range+180 &&
      (f.executes('R',e) || e.hp<e.maxHp*0.55 || f.cluster(260,d+160)) && f.shot('R',e)) return;
  if (f.aa(e)) return;
  if ((h.attackCooldownTicks>0 || d>range+43) && f.shot('Q',e)) return;
  if (h.attackCooldownTicks>3 && f.shot('W',e)) return;
};
