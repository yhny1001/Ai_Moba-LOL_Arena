module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  const ar = h.stats.attackRange;
  // 橡筋弹弓：仅在血量健康且目标孤立/残血或队友跟随时远距起跳，不裸跳开团。
  if (f.ready('E') && d > 350 && d <= 1150 && h.hp > h.maxHp * 0.6 &&
      (e.hp < e.maxHp * 0.6 || f.ally ||
       f.foes.filter(o => f.dist(o.position, e.position) <= 700).length <= 1) &&
      f.cast('E', undefined, e.position, 1150)) return;
  if (f.aa(e)) return;
  // 动感弹球：近身且健康时连环击飞，配合 E 落地压制。
  if (f.ready('R') && d <= 400 && h.hp > h.maxHp * 0.5 && f.use('R')) return;
  // 不稳定物质：贴身范围爆发。
  if (f.ready('W') && d <= 310 && f.use('W')) return;
  // 延伸打击：中距拉拽命中后减速，衔接普攻。
  if (f.ready('Q') && d <= 500 && d > ar + 30 && f.cast('Q', e, e.position, 500)) return;
  return flow(f, ['Q', 'W', 'E']);
};
