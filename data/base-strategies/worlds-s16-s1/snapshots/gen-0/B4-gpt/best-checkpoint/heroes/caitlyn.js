module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
    if (d < 410 && f.shot('E',e)) return;
    if (!h.blindedTicks && f.aa(e)) return;
    const sniper = f.primitive('R','P11');
    const kill = sniper && f.ready('R') && !f.foes.some(t =>
      f.dist(f.here,t.position) <= Math.max(h.stats.attackRange+100,(t.attackRange || 450)+250)) &&
      f.foes.find(t => {
        const gap = f.dist(f.here,t.position);
        if (gap > sniper.range || !f.executes('R',t)) return false;
        const ray = {x:t.position.x-f.here.x,y:t.position.y-f.here.y};
        return !f.foes.some(blocker => blocker.id !== t.id &&
          f.hitsLine(f.here,ray,blocker.position,gap,sniper.width/2+43));
      });
    if (kill && f.cast('R',kill)) return;
    const trapped = f.sense.companions?.some(c => c.owner === h.seatId && c.kind === 'trap' && f.dist(c.position,e.position) < 130);
    if (!trapped && (h.skills.W.charges ?? 1) > 0 && f.cast('W',undefined,e.position)) return;
    return flow(f,['Q']);
};