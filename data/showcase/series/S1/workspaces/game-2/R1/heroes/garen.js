module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  // 德玛西亚正义：真伤斩杀（基础+25~35%已损生命），400码内收头。
  if (d <= 400 && f.ready('R') && f.ctx.math.estimateDamage('R', e.id) >= e.hp + e.shield && f.cast('R', e, e.position, 400)) return;
  // 勇气：低血量受压时开W减伤+韧性，不乱交。
  if (h.hp < h.maxHp*0.45 && d <= 700 && f.ready('W') && f.cast('W', undefined, f.here)) return;
  // 致命打击：AA转CD时Q重置强化普攻（带沉默），贴身换血白赚一刀。
  if (d <= h.stats.attackRange+60 && h.attackCooldownTicks && !h.attackWindupTicks && f.ready('Q')) {
    if (f.cast('Q', undefined, f.here)) return;
  }
  // 审判：贴身旋转，血量健康时持续输出。
  if (d <= 300 && f.ready('E') && h.hp > h.maxHp*0.3 && f.cast('E', undefined, f.here)) return;
  if (d <= h.stats.attackRange+43 && f.aa(e)) return;
  return flow(f, ['Q','W','E','R']);
};
