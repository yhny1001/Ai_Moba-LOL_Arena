module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const ar = h.stats.attackRange, fury = h.resource >= 50;
  // 终极统治：交战且非形态时开启，怒气增益+范围伤害。
  if (f.ready('R') && d <= 500 && h.hp < h.maxHp*0.75 && f.use('R')) return;
  // 50怒强化W：三连击长晕，贴身必交（AA重置窗口）。
  if (fury && d <= ar+80 && f.ready('W')) {
    if (f.use('W') || f.cast('W',e,e.position,ar+80)) return;
  }
  // 横冲直撞：中距切入，残血不突进；命中后E2窗口由flow接续。
  if (d > ar+20 && d <= 430 && h.hp > h.maxHp*0.45 && f.cast('E',e,e.position,450)) return;
  if (f.aa(e)) return;
  // 巨鳄狂袭：贴身回血Q，怒气高时治疗更强。
  if (d <= 380 && (fury || h.hp < h.maxHp*0.7 || d <= ar) && f.use('Q')) return;
  if (fury && f.use('W')) return;
  return flow(f,['E','W','Q']);
};
