module.exports = f => {
  const e = f.enemy, h = f.h, gap = f.dist(f.here,e.position);
  const plasma = f.mark(e,/plasma/i,'plasma');
  const allyInRange = f.ctx.allies.some(a => a.hp > 0 && f.dist(a.position,e.position) <= (a.stats?.attackRange || 450) + 260);
  if (gap > h.stats.attackRange + 43 && plasma && e.hp < e.maxHp * 0.4 && allyInRange && !h.grounded) {
    const landing = f.offset(e.position,f.here,h.stats.attackRange - 20);
    if (f.safe(landing) && f.cast('R',undefined,landing,f.reach('R'),f.here,true)) {
      f.shot('W',e);
      return;
    }
  }
  if (gap <= f.reach('Q')) f.cast('Q',undefined,undefined,0,f.here,true);
  if (f.aa(e) || f.shot('W',e)) return;
  if (gap <= h.stats.attackRange + 220 && !(h.skills.E.activeUntil > f.tick)) f.cast('E');
};