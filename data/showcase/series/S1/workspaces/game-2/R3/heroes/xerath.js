module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return flow(f, ['Q','W','E','R']);
  if (!f.mem) f.mem = {};
  const mem = f.mem;
  const held = (e.airborneTicks || 0) > 0 || (e.suppressedTicks || 0) > 0 ||
    (e.tauntedTicks || 0) > 0 || (e.polymorphedTicks || 0) > 0;
  // 滞回撤退：受伤(<72%)且敌近(<900)才进入；血量回到>82%或敌>1000才退出，杜绝两帧折返。
  const enter = !held && e.hp > e.maxHp * 0.18 && h.hp < h.maxHp * 0.72 && d < 900;
  const leave = held || h.hp > h.maxHp * 0.82 || d > 1000;
  mem.retreat = leave ? false : (mem.retreat || enter);
  if (mem.retreat && e.hp > e.maxHp * 0.18) {
    f.action.move = {mode:'step_dir',dir:{x:h.position.x-e.position.x,y:h.position.y-e.position.y}};
    if (f.ready('E') && d <= f.reach('E') && f.shot('E', e)) return;
    if (f.ready('W') && d <= f.reach('W') && f.safe(e.position)) { if (f.cast('W',undefined,e.position)) return; }
    return;
  }
  if (f.ready('E') && d <= f.reach('E') && f.shot('E', e)) return;
  if (f.ready('Q') && d <= f.reach('Q')) { if (f.cast('Q', undefined, e.position)) return; }
  if (f.ready('W') && d <= f.reach('W')) { if (f.cast('W', undefined, e.position)) return; }
  if (f.ready('R')) {
    const cluster = f.cluster(f.primitive('R','P04')?.radius || 200, f.reach('R'));
    if (cluster && f.cast('R', undefined, cluster)) return;
    const low = f.foes.find(t => t.hp < t.maxHp*0.4 && d <= f.reach('R'));
    if (low && f.cast('R', undefined, low.position)) return;
  }
  return flow(f, ['Q','W']);
};
