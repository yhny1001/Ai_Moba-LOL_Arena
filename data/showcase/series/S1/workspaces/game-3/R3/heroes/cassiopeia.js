module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return flow(f,['Q','E','W','R']);
  const closeThreat = f.foes.filter(t => t.hp > 0 && f.dist(t.position,f.here) <= 440).length;
  const low = h.hp < h.maxHp*0.52;
  if (low && closeThreat >= 2 && f.ready('R') && f.cast('R', e)) return;
  if (h.hp < h.maxHp*0.34 && closeThreat && f.ready('W')) {
    const retreat = f.offset(f.here, e.position, -240);
    if (f.ctx.nav.isWalkable(retreat) && f.safe(retreat) && f.cast('W', undefined, retreat)) return;
  }
  const poisoned = f.mark(e,/poison|venom|cassi/i) > 0;
  const q = f.primitive('Q','P04');
  const delay = (q?.detonationTicks || 0) + (q?.castDelayTicks || 0);
  const v = e.velocity || {x:0,y:0};
  const aim = {x:Math.round(Math.max(0,Math.min(16000,e.position.x+v.x*delay))),
    y:Math.round(Math.max(0,Math.min(16000,e.position.y+v.y*delay)))};
  const safe = f.safe(aim);
  if (f.ready('Q') && d <= f.reach('Q') && safe && (!poisoned || e.hp < e.maxHp*0.55 ||
      f.cluster(f.primitive('Q','P04')?.radius || 180,f.reach('Q')))) {
    if (f.cast('Q',undefined,aim)) return;
  }
  if (f.ready('E') && d <= f.reach('E') && (poisoned || e.hp < e.maxHp*0.38 || d <= h.stats.attackRange+80) &&
      (h.hp > h.maxHp*0.46 || d <= 430 || e.hp < e.maxHp*0.28)) {
    if (f.cast('E',e)) return;
  }
  if (f.ready('W') && d <= f.reach('W') && safe &&
      (poisoned || e.hp < e.maxHp*0.56 || f.foes.filter(t => t.hp > 0 && f.dist(t.position,e.position) <= 360).length >= 2)) {
    if (f.cast('W',undefined,aim)) return;
  }
  if (f.ready('Q') && d <= f.reach('Q') && safe) {
    if (f.cast('Q',undefined,aim)) return;
  }
  if (f.ready('R')) {
    const radius = f.primitive('R','P06')?.radius || 400;
    const cluster = f.cluster(radius,f.reach('R'));
    if (cluster && f.cast('R',undefined,cluster)) return;
    if (d <= f.reach('R') && f.safe(e.position) &&
        (e.hp < e.maxHp*0.55 || f.foes.filter(t => t.hp > 0 && f.dist(t.position,h.position) <= f.reach('R')+80).length >= 2)) {
      if (f.cast('R',e)) return;
    }
  }
  if (f.aa(e)) return;
  return flow(f,['Q','E','W']);
};
