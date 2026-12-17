module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  // 大招只抓落单残血或有队友跟进的目标，别当位移乱交。
  if (d <= 400 && f.ready('R') && (e.hp < e.maxHp*0.55 ||
      f.ctx.allies.some(a => a.hp > 0 && f.dist(a.position,e.position) < 900)) && f.cast('R',e)) return;
  // W存豪意：残血反打或收割时才放，平时别把护盾浪费在满血换血上。
  const cone = f.primitive('W','P06');
  if (cone && d <= cone.range*0.8 && (h.hp < h.maxHp*0.55 || e.hp < e.maxHp*0.30) && f.shot('W',e)) return;
  if (d <= h.stats.attackRange+43 && f.aa(e)) return;
  // Q重置普攻：只在普攻转CD时开，白嫖两次强化平A。
  if (f.ready('Q') && h.attackCooldownTicks && d <= h.stats.attackRange+80) { f.cast('Q'); if (f.aa(e)) return; }
  return flow(f,['E']);
};
