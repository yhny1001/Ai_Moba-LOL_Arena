module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return flow(f, ['Q','W','E','R']);
  const held = e && ((e.airborneTicks || 0) > 0 || (e.suppressedTicks || 0) > 0 ||
    (e.tauntedTicks || 0) > 0 || (e.polymorphedTicks || 0) > 0);
  if (e && d < Math.max(620,h.stats.attackRange+90) && h.hp < h.maxHp*0.82 && !held && e.hp > e.maxHp*0.22) {
    f.action.move = {mode:'step_dir',dir:{x:h.position.x-e.position.x,y:h.position.y-e.position.y}};
    if (f.ready('E') && d <= f.reach('E') && f.shot('E', e)) return;
    if (f.ready('W') && d <= f.reach('W') && f.safe(e.position)) {
      if (f.cast('W',undefined,e.position)) return;
    }
    return;
  }
  if (f.ready('E') && d <= f.reach('E') && f.shot('E', e)) return;
  if (f.ready('Q') && d <= f.reach('Q')) {
    if (f.cast('Q', undefined, e.position)) return;
  }
  if (f.ready('W') && d <= f.reach('W')) {
    if (f.cast('W', undefined, e.position)) return;
  }
  if (f.ready('R')) {
    const cluster = f.cluster(f.primitive('R','P04')?.radius || 200, f.reach('R'));
    if (cluster && f.cast('R', undefined, cluster)) return;
    const low = f.foes.find(t => t.hp < t.maxHp*0.4 && d <= f.reach('R'));
    if (low && f.cast('R', undefined, low.position)) return;
  }
  return flow(f, ['Q','W']);
};