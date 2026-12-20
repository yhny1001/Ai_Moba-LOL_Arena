module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const r = f.primitive('R','P20');
  if (r && f.ready('R')) {
    if (h.hp < h.maxHp*0.28 && e && d <= 450 && f.foes.length >= 2) {
      const away = {x:f.here.x+(f.here.x-e.position.x), y:f.here.y+(f.here.y-e.position.y)};
      const land = f.offset ? f.offset(f.here,away,400) : away;
      if (f.ctx.nav.isWalkable(land) && (!f.safe || f.safe(land)) && f.cast('R',undefined,land)) return;
    }
    const clump = e && f.cluster(r?.radius || 280,f.reach('R'));
    if (clump && f.cast('R',undefined,clump)) return;
    if (e && (e.hp < e.maxHp*0.65 || f.ctx.allies.some(a => a.hp && f.dist(a.position,e.position) < 850)) && f.cast('R',e)) return;
  }
  if (e && f.ready('Q') && d <= (f.reach ? f.reach('Q') : 625) && f.cast('Q',e)) return;
  return flow(f,['E','W','Q']);
};