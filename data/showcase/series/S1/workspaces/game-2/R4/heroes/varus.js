module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position), range=h.stats.attackRange;
  const diver=e.attackRange<400 || ['samira','tristana','lucian','vayne'].includes(e.championId);
  if (f.ready('R') && d<=f.reach('R') && (f.executes('R',e) || d<range*0.72 || f.cluster(260,d)) && f.shot('R',e)) return;
  // 持续普攻优先；E 不再每轮冷却结束都抢在已就绪的 AA 前播放动画。
  if (f.aa(e)) return;
  if (h.attackCooldownTicks && d<=range+65 && f.cast('W',e,e.position,range+65,f.here,true)) return;
  if (h.attackCooldownTicks>0 && d<=f.reach('E') &&
      (diver || d>range*0.72 || e.hp<e.maxHp*0.45) && f.cast('E',e,e.position)) return;
  if ((h.attackCooldownTicks>8 || d>range+43) && f.shot('Q',e)) return;
  // 专用循环已经管理全部技能，避免通用 poke 连招在末尾再次无窗口施法。
};
