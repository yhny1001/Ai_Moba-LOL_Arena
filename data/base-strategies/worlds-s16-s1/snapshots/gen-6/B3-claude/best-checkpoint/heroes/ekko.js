module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  // Chronobreak is a heal and an exit, not a finisher: leave before the HP bar does.
  const pressed = f.foes.filter(t => f.dist(f.here,t.position) <= 700).length;
  if (f.ready('R') && h.hp < h.maxHp*(pressed >= 2 ? 0.48 : 0.36)) {
    const exit = f.offset(f.here,e.position,-Math.max(380,f.reach('R')*0.6));
    if (f.safe(exit) && f.ctx.nav.isWalkable(exit) && f.cast('R',undefined,exit,Infinity)) return;
  }
  // Drop Parallel Convergence where we intend to land, then dash into our own field.
  if (f.ready('W') && d <= f.reach('E')+160 && h.hp > h.maxHp*0.5 && !f.recast('E') &&
      f.cast('W',undefined,e.position)) return;
  if (f.shot('Q',e)) return;
  // Phase Dive is a gap closer with an AA reset, so spend it only when the trade pays.
  // G1 went 0/5: the old gate dove *because* our own HP was under 72%. A dive now needs a
  // kill, or an ally body on the target, and never lands into a second enemy alone.
  const backed = f.ctx.allies.some(a => a.hp > a.maxHp*0.4 && f.dist(a.position,e.position) <= 900);
  const crowd = f.foes.filter(t => f.dist(t.position,e.position) <= 900).length;
  if (f.ready('E') && d <= f.reach('E') && h.hp > h.maxHp*0.55 && f.safe(e.position) && (crowd <= 1 || backed) &&
      (f.executes('E',e) || f.executes('Q',e) || e.hp < e.maxHp*0.45 || backed && e.hp < e.maxHp*0.70)) {
    const landing = f.offset(f.here,e.position,Math.max(60,d-90));
    if (f.ctx.nav.isWalkable(landing) && f.cast('E',undefined,landing,f.reach('E')+1,f.here,true)) return;
  }
  if (f.aa(e)) return;
  return flow(f,['Q','E']);
};
