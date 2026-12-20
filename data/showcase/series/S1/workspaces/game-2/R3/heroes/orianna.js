module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const ball = f.companion('orb')?.position || f.here;
  const around = radius => f.foes.filter(t => f.dist(ball,t.position) <= radius);
  if (e) {
    const caught = around(f.primitive('R','P21')?.radius || 410);
    const held = caught.some(t => (t.airborneTicks || 0) > 0 || (t.polymorphedTicks || 0) > 0 ||
      (t.suppressedTicks || 0) > 0 || (t.tauntedTicks || 0) > 0);
    const safeR = caught.length >= 2 ? h.hp > h.maxHp*0.32 : h.hp > h.maxHp*0.42;
    if ((caught.length >= 2 || held || caught.some(t => t.hp < t.maxHp*0.6)) && safeR &&
        f.cast('R',undefined,ball,0,ball)) return;
    if (around(f.reach('W') || 250).length && f.cast('W',undefined,ball,0,ball)) return;
    const center = f.cluster(320,f.reach('Q'));
    const qPred = !center && e.velocity && f.ctx?.math?.predictIntercept ? f.ctx.math.predictIntercept(ball, e.position, e.velocity, 70) : null;
    if (f.cast('Q',e,center || (qPred && f.dist(ball,qPred) <= (f.reach('Q') || 815) ? qPred : e.position))) return;
  }
  if (f.ready('Q') && (!e || d > h.stats.attackRange + 140)) {
    const side = h.seatId[0] === 'B' ? 'blue' : 'red';
    const reach = f.reach('Q') || 815;
    const wave = (f.sense.minions || []).filter(m => m.hp > 0 && m.side !== side && f.dist(f.here,m.position) <= reach);
    const pocket = wave.find(m => wave.filter(n => f.dist(n.position,m.position) <= 220).length >= 2);
    if (pocket && h.mana > h.maxMana*0.5 && f.cast('Q',undefined,pocket.position)) return;
  }
  const threats = f.foes.filter(t => t.hp > 0 && f.dist(t.position,f.here) <= 820);
  if (f.ready('E') && (h.hp < h.maxHp*0.68 || threats.length > 0) && f.cast('E',h)) return;
  if (e && f.ready('E')) {
    const carrier = f.ctx.allies.filter(a => a.hp > 0 && !a.recallTicksRemaining &&
      f.dist(a.position,e.position) <= 650 && f.dist(a.position,f.here) <= 1100)
      .sort((a,b) => f.dist(a.position,e.position) - f.dist(b.position,e.position))[0];
    if (carrier && f.cast('E',carrier)) return;
  }
  if (e && f.aa(e)) return;
  if (!e) return flow(f,['Q','W','E','R']);
};
