module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
    if (d < 410 && f.shot('E',e)) return;
    const kill = f.ready('R') && f.foes.find(t => f.dist(f.here,t.position) > h.stats.attackRange+100 &&
      f.dist(f.here,t.position) <= f.reach('R') && (f.executes('R',t) || t.hp < t.maxHp*0.52));
    if (kill && f.cast('R',kill)) return;
    const trapped = f.sense.companions?.some(c => c.owner === h.seatId && c.kind === 'trap' && f.dist(c.position,e.position) < 130);
    if (!trapped && (h.skills.W.charges ?? 1) > 0 && f.cast('W',undefined,e.position)) return;
    return flow(f,['Q']);
};