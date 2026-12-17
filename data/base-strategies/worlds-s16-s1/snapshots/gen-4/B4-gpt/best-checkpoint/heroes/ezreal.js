module.exports = f => {
  const e = f.enemy;
  if (!e) return;
  const gap = f.dist(f.here,e.position);
  if (gap < 420 && f.ready('E')) {
    const dash = f.primitive('E','P07').dashDistance;
    const landing = f.offset(f.here,e.position,-dash);
    if (f.safe(landing) && f.ctx.nav.isWalkable(landing) &&
        f.foes.every(t => f.dist(landing,t.position) >= Math.min(550,f.dist(f.here,t.position))) &&
        f.cast('E',undefined,landing,dash+1)) return;
  }
  if (f.aa(e) || f.shot('Q',e) || f.shot('W',e)) return;
  if (gap > f.h.stats.attackRange && (f.executes('R',e) || f.cluster(155,1500))) f.shot('R',e);
};