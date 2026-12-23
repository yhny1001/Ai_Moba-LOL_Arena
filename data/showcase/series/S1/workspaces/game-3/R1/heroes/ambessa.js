module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const ar = h.stats.attackRange;
  // 公开处刑：健康且目标孤立/残血时远距处决突进。
  if (f.ready('R') && d > ar+50 && d <= 1150 && h.hp > h.maxHp*0.55 &&
      (e.hp < e.maxHp*0.55 || f.foes.filter(o=>f.dist(o.position,e.position)<=650).length <= 1) &&
      f.cast('R',undefined,e.position,1250)) return;
  // 血戮：环刃甜点区（125..325）命中双倍。
  if (f.ready('E') && d >= 125 && d <= 310 && f.use('E')) return;
  if (f.aa(e)) return;
  // 暗袭：锥形横扫中距消耗，命中后Q2由recast/flow接续。
  if (f.recast('Q') && f.cast('Q',e,e.position,650)) return;
  if (d <= 350 && f.shot('Q',e)) return;
  // 铁令：贴身蓄力砸地，或先手格挡吃伤害。
  if (f.ready('W') && d <= 300 && f.use('W')) return;
  if (f.ready('E') && d <= 320 && f.use('E')) return;
  return flow(f,['Q','W','E']);
};
