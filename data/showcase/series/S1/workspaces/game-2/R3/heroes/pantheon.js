module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return flow(f,['Q','E','W','R']);
  const allies = f.ctx.allies.filter(a => a.hp > 0 && f.dist(a.position,e.position) <= 760).length;
  const low = h.hp < h.maxHp*0.48;
  if (f.ready('E') && d <= f.reach('E') + 40 && (low || h.hp < h.maxHp*0.68 || e.hp < e.maxHp*0.45) && f.safe(e.position) && f.cast('E', e)) return;
  if (f.ready('Q') && d <= f.reach('Q') && (d <= h.stats.attackRange + 180 || h.hp > h.maxHp*0.62 || e.hp < e.maxHp*0.55) && f.safe(e.position) && f.shot('Q', e)) return;
  const safeLeap = f.safe(e.position) && h.hp > h.maxHp*(allies ? 0.40 : 0.58) && (allies > 0 || e.hp < e.maxHp*0.42 || f.executes('W', e));
  if (f.ready('W') && d <= f.reach('W') && safeLeap && f.cast('W', e)) return;
  if (f.ready('R') && d <= f.reach('R') && f.safe(e.position) && h.hp > h.maxHp*0.55 && (f.executes('R', e) || e.hp < e.maxHp*0.38) && (allies > 0 || f.foes.filter(t => t.hp > 0 && f.dist(t.position,e.position) <= 360).length >= 2)) {
    if (f.cast('R', e)) return;
  }
  if (f.aa(e)) return;
  return flow(f, low ? ['E','Q','W','R'] : ['Q','W','E','R']);
};