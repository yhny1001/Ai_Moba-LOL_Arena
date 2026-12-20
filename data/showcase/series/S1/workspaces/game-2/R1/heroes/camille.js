module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  // 被动自适应护盾：换血前先A一下拿护盾，再接Q重置连段。
  if (d <= h.stats.attackRange+43 && f.aa(e)) return;
  // Q重置普攻：普攻转CD时开Q白嫖两段斩击。
  if (f.ready('Q') && h.attackCooldownTicks && d <= h.stats.attackRange+80) { f.cast('Q'); if (f.aa(e)) return; }
  // W锥形外沿减速回血：血量落后时优先外圈。
  if (d <= 600 && (h.hp < h.maxHp*0.7 || e.hp < e.maxHp*0.5) && f.shot('W',e)) return;
  // E钩索只作追击/逃生，不当对线消耗；有队友跟进才进场。
  if (e.hp < e.maxHp*0.35 && d > 400 && d <= 700 &&
      (f.ctx.allies.some(a => a.hp > 0 && f.dist(a.position,e.position) <= 900) || h.hp > h.maxHp*0.6)) {
    if (f.cast('E',e,e.position)) return;
  }
  if (h.hp < h.maxHp*0.35 && d < 500) {
    const away = f.offset(f.here,e.position,-350);
    if (f.ctx.nav.isWalkable(away) && f.cast('E',undefined,away)) return;
  }
  // R单挑锁定：只在斩杀线且我们血量占优时交。
  if (d <= 450 && e.hp < e.maxHp*0.45 && h.hp > h.maxHp*0.5 && f.cast('R',e)) return;
};
