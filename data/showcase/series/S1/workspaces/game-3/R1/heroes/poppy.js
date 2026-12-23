module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const ar = h.stats.attackRange;
  // 持卫的裁决：低血自保时把最近威胁击飞出团；不顺手交R打伤害。
  const threat = f.foes.filter(o => f.gapTo(o) <= 560).sort((a,b)=>f.gapTo(a)-f.gapTo(b))[0];
  if (f.ready('R') && h.hp < h.maxHp*0.45 && threat && f.cast('R',threat,threat.position,500)) return;
  // 英勇冲锋：贴墙时优先撞墙眩晕。
  const slam = f.primitive('E','P25');
  if (f.ready('E') && d <= 430 && d > 90 && slam &&
      (f.wallBehind(e,slam) || d < ar*0.65) && h.hp > h.maxHp*0.4 &&
      f.cast('E',e,e.position,475)) return;
  if (f.aa(e)) return;
  // 坚定风采：敌贴身或打断突进意图时开W减速缚地。
  if (f.ready('W') && d <= 420 && (h.hp < h.maxHp*0.7 || e.airborneTicks > 0 || f.foes.filter(o=>f.gapTo(o)<=400).length >= 2) &&
      f.cast('W',undefined,f.here)) return;
  // 圣锤猛击：中距双段锤击减速。
  if (d <= 400 && f.use('Q')) return;
  return flow(f,['Q','E','W']);
};
