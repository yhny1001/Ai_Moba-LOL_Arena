module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  // 无尽怒火：被集火进斩杀线才交，5秒不死窗口用来反打或走人，绝不拿来白嫖换血。
  if (h.hp <= h.maxHp*0.18 && f.ready('R') && d <= 750 && f.cast('R')) return;
  // 嗜血杀戮：残血且怒气过半立刻回血，别攥着满怒等死。
  if (h.hp < h.maxHp*0.45 && (h.resource ?? 0) >= (h.maxResource || 100)*0.55 && f.cast('Q')) return;
  if (f.aa(e)) return;
  // 蔑视：贴身才交，留残血或被追时反手减速。
  if (d <= 400 && (e.hp < e.maxHp*0.5 || h.hp < h.maxHp*0.4) && f.cast('W',undefined,e.position)) return;
  // 旋风斩：只作残血目标的收尾追击；自己残血时留作位移保命，不进不明团。
  if (d > h.stats.attackRange+30 && d <= 520 && e.hp < e.maxHp*0.35 && h.hp > h.maxHp*0.35 &&
      f.cast('E',e,e.position,520)) return;
};
