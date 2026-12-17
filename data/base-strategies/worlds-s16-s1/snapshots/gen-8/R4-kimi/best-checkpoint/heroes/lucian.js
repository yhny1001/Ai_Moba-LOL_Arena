module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position), range=h.stats.attackRange;
  const incoming=f.incoming();
  const diver=e.attackRange<400 || ['samira','tristana'].includes(e.championId);
  // 冷酷追击先保留给突脸和技能弹道，不再由通用连招拿它往人堆里送。
  if ((d<300 || diver && d<450 && h.hp<h.maxHp*0.72 || incoming && d<540) && f.ready('E')) {
    const dash=f.primitive('E','P07')?.dashDistance || 445;
    const landing=f.offset(f.here,e.position,-dash);
    if (f.safe(landing) && f.ctx.nav.isWalkable(landing) &&
        f.cast('E',undefined,landing,dash+1,f.here,true)) return;
  }
  // 圣枪洗礼用于射程外压制，普攻可用时不用大招替换持续输出。
  if (f.ready('R') && d>range+80 && d<=f.reach('R') &&
      (e.hp<e.maxHp*0.65 || f.foes.length>=2 || h.attackCooldownTicks>2) && f.shot('R',e)) return;
  if (f.aa(e)) return;
  // 技能穿插在普攻空窗，连续触发圣光银弹而不卡掉已经就绪的普攻。
  if ((h.attackCooldownTicks>0 || d>range+43) && d<=f.reach('Q') &&
      f.cast('Q',e,e.position,f.reach('Q'))) return;
  if (h.attackCooldownTicks>2 && d<=f.reach('W') && f.shot('W',e)) return;
};
