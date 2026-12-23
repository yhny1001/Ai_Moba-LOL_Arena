module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  // 过热前把喷火器对准兵堆换血；发热过高时留W护盾。
  const hot = (h.resource ?? 0) >= (h.maxResource || 100)*0.8;
  if (!hot && d <= 450 && f.cast('Q',undefined,e.position)) return;
  if (h.hp < h.maxHp*0.7 && d <= 750 && f.cast('W')) return;
  // 鱼叉两发减速拉扯，命中后走A补刀。
  if ((h.skills.E.charges ?? 1) > 0 && d <= 900 && f.shot('E',e)) return;
  if (d <= h.stats.attackRange+43 && f.aa(e)) return;
  // R横幅区：队友有群控或目标残血时封路。
  if (f.ready('R') && (f.cluster(260,900) || e.hp < e.maxHp*0.4) &&
      f.cast('R',undefined,f.cluster(260,900) || f.offset(e.position,e.position,0))) return;
};
