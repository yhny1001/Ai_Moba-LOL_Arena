module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const airborne = f.foes.find(t => t.airborneTicks > 0 && f.dist(f.here,t.position) <= f.reach('R'));
    if (airborne && f.cast('R',airborne)) return;
    const incoming = f.incoming();
    if (incoming && f.cast('W',undefined,f.offset(f.here,incoming.position,80),Infinity)) return;
    if (!e) return;
    if (h.skills.Q.stage === 2 && f.shot('Q',e)) return;
    if (f.ready('W') && (h.hp < h.maxHp*0.62 || (e.observedCasts || []).length) &&
        d <= f.reach('W') + 260 && f.cast('W',undefined,f.offset(f.here,e.position,80),Infinity)) return;
    const finish = (e.hp < e.maxHp*0.38 && h.hp > h.maxHp*0.45) || f.executes('Q',e) ||
      (h.hp > e.hp*1.25 && h.hp > h.maxHp*0.55 && d <= f.reach('E') && f.safe(e.position));
    if (finish && f.primitive('E','P07') && !f.mark(e,null,'sweeping_blade') && d > h.stats.attackRange+43 &&
        d < f.reach('E') && h.hp > h.maxHp*0.35 && f.cast('E',e)) {
      if (f.ready('Q')) f.cast('Q',e,e.position,f.reach('E'),f.here,true);
      return;
    }
    if (f.ready('Q') && d <= f.reach('Q') && f.shot('Q',e)) return;
    if (f.aa(e)) return;
    return flow(f,['Q']);
};