module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const airborne = f.foes.find(t => t.airborneTicks > 0 && f.dist(f.here,t.position) <= f.reach('R'));
    if (airborne && f.cast('R',airborne)) return;
    const incoming = f.incoming();
    if (incoming && f.cast('W',undefined,f.offset(f.here,incoming.position,80),Infinity)) return;
    if (!e) return;
    if (h.skills.Q.stage === 2 && f.shot('Q',e)) return;
    if (f.primitive('E','P07') && !f.mark(e,null,'sweeping_blade') && d > h.stats.attackRange+43 &&
      d < f.reach('E') && f.cast('E',e)) {
      if (f.ready('Q')) f.cast('Q',e,e.position,f.reach('E'),f.here,true);
      return;
    }
    return flow(f,['Q','E']);
};