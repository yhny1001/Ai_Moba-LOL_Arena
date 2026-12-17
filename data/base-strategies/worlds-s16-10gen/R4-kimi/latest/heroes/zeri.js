module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  if (!e) return;
  const d = f.dist(f.here,e.position);
  const close = f.foes.filter(t => f.dist(f.here,t.position) <= 700);
  if (close.length && (close.length >= 2 || e.hp < e.maxHp*0.55) && f.cast('R',e,e.position,f.reach('R'))) return;
  if (f.shot('Q',e)) return;
  if (d < 300 && f.ready('E')) {
    const landing = f.offset(f.here,e.position,-(f.primitive('E','P07')?.dashDistance || 300));
    if (f.safe(landing) && f.ctx.nav.isWalkable(landing) && f.cast('E',undefined,landing,f.reach('E'))) return;
  }
  if (e.hp < e.maxHp*0.4 && d > h.stats.attackRange && f.ready('E') && f.safe(e.position) &&
      f.ctx.allies.some(a => a.hp > 0 && f.dist(a.position,e.position) <= 900) && f.cast('E',e)) return;
  if (f.aa(e)) return;
  return flow(f,['W','Q']);
};