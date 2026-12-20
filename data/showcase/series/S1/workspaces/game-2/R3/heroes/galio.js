module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return flow(f,['Q','W','E','R']);
  const hp = h.hp / h.maxHp;
  const alliesNear = f.ctx.allies.filter(a => a.hp > 0 && f.dist(a.position,e.position) <= 900).length;
  const held = (e.airborneTicks || 0) > 0 || (e.suppressedTicks || 0) > 0 || (e.tauntedTicks || 0) > 0;
  if (f.ready('W') && d <= 430 && (hp < 0.62 || e.hp < e.maxHp*0.62 || e.attackRange < 350 || alliesNear > 0)) {
    if (f.cast('W')) return;
  }
  if (f.ready('E') && d <= f.reach('E') && (e.hp < e.maxHp*0.55 || held || f.executes('E',e) ||
      (alliesNear > 0 && hp > 0.45 && e.hp < e.maxHp*0.80))) {
    if (f.cast('E', e)) return;
  }
  if (f.ready('Q') && d <= f.reach('Q')) {
    const cluster = f.cluster(220, f.reach('Q'));
    if (cluster && f.cast('Q', undefined, cluster)) return;
    if (f.shot('Q', e)) return;
  }
  if (f.ready('R') && hp > 0.42) {
    const calls = f.ctx.allies.filter(a => a.hp > 0 && f.dist(a.position, e.position) <= 1200)
      .map(a => ({a, n: f.ctx.sense.visibleEnemies.filter(x => x.hp > 0 && f.dist(x.position,a.position) <= 650).length}))
      .filter(x => x.n >= 1 && (x.a.hp < x.a.maxHp*0.62 || x.n >= 2))
      .sort((x,y) => y.n - x.n || x.a.hp/x.a.maxHp - y.a.hp/y.a.maxHp);
    if (calls.length && f.safe(calls[0].a.position) && f.cast('R', calls[0].a)) return;
  }
  if (f.aa(e)) return;
  return flow(f,['Q','W','E','R']);
};
