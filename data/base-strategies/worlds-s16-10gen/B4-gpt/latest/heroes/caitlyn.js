module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
    const vault = f.primitive('E','P08');
    if (vault && d < 410 && !h.grounded && f.safe(f.offset(f.here,e.position,-vault.vaultDistance)) && f.shot('E',e)) return;
    if (f.aa(e)) return;
    const kill = f.ready('R') && f.foes.find(t => f.dist(f.here,t.position) > h.stats.attackRange+100 &&
      f.dist(f.here,t.position) <= f.reach('R') && f.executes('R',t) && !f.foes.some(blocker => blocker.id !== t.id && f.hitsLine(f.here,{x:t.position.x-f.here.x,y:t.position.y-f.here.y},blocker.position,f.dist(f.here,t.position),85)));
    if (kill && f.cast('R',kill)) return;
    const trapped = f.sense.companions?.some(c => c.owner === h.seatId && c.kind === 'trap' && f.dist(c.position,e.position) < 130);
    const trap = h.skills.W;
    const stocked = trap.charges > 0 && (trap.charges === (trap.maxCharges || f.kit.W.charges) || trap.rechargeTicks <= 10);
    if (!trapped && (e.airborneTicks > 0 || e.rooted || stocked && d < 500) && f.cast('W',undefined,e.position)) return;
    return flow(f,['Q']);
};