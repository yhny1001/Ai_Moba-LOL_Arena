module.exports = f => {
  const e = f.enemy, h = f.h, gap = f.dist(f.here,e.position);
  if (f.aa(e)) return;
  if (f.executes('Q',e) && f.shot('Q',e)) return;
  if (f.shot('W',e) || f.shot('Q',e)) return;
  if (f.executes('R',e) && f.shot('R',e)) return;
  const chase = e.hp < e.maxHp * 0.4 && f.ctx.allies.some(a => a.hp > 0 && f.dist(a.position,e.position) < (a.stats?.attackRange || 450) + 300);
  if (!h.grounded && (gap < h.stats.attackRange * 0.6 || chase && gap > h.stats.attackRange + 43)) {
    const landing = f.offset(e.position,f.here,h.stats.attackRange - 15);
    if (f.safe(landing)) f.cast('E',undefined,landing,f.primitive('E','P07').dashDistance);
  }
};