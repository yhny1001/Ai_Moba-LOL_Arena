module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const blast = f.primitive('R','P04');
  const group = f.cluster(blast?.radius || 250,f.reach('R'));
  if (f.ready('R') && d <= f.reach('R') && (group || f.executes('R',e) || e.hp < e.maxHp*0.55)) {
    if (f.cast('R',e,group || e.position)) return;
  }
  const eReach = f.reach('E') || 800;
  const allyHurt = f.ctx.allies.find(a => a.hp > 0 && a.hp < a.maxHp*0.60 && f.dist(f.here,a.position) <= eReach && f.dist(a.position,e.position) <= 750);
  if (f.ready('E') && (allyHurt && f.cast('E',allyHurt) || (d <= 760 && (h.hp < h.maxHp*0.72 || f.incoming()) && f.cast('E',h)))) return;
  const line = f.foes.filter(t => f.dist(f.here,t.position) <= f.reach('W') &&
    f.hitsLine(f.here,{x:e.position.x-f.here.x,y:e.position.y-f.here.y},t.position,f.reach('W'),250)).length;
  if (f.ready('W') && d <= f.reach('W') && (line >= 2 || e.hp < e.maxHp*0.45) && f.cast('W',e,e.position)) return;
  if (f.ready('Q') && (f.executes('Q',e) || d <= f.reach('Q')) && f.shot('Q',e)) return;
  if (f.aa(e)) return;
  return flow(f,['Q','W','E']);
};
