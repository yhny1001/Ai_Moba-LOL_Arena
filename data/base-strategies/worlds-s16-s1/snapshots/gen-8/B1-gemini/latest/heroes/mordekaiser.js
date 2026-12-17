module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const range = h.stats.attackRange;
  if (f.recast('W') && ((h.skills.W.recastUntil - f.tick <= 10) || (h.hp < h.maxHp*0.45 && d > range + 140)) && f.cast('W')) return;
  if (!e) {
    if (f.ready('W') && !f.recast('W') && (f.incoming() || (h.hp < h.maxHp*0.78 && f.foes.some(t => f.dist(f.here,t.position) <= 540))) && f.cast('W')) return;
    return;
  }
  const vel = e.velocity || {x:0,y:0};
  const lead = ticks => ({
    x: Math.round(Math.max(0, Math.min(16000, e.position.x + vel.x * ticks))),
    y: Math.round(Math.max(0, Math.min(16000, e.position.y + vel.y * ticks)))
  });
  const rReach = f.reach('R') || 650;
  const rangedPrey = (e.attackRange || 175) >= 400 && d <= rReach - 35 && h.hp >= h.maxHp*0.45;
  if (f.ready('R') && d <= rReach && f.safe(e.position) &&
      (rangedPrey || f.foes.length >= 2 || e.hp < e.maxHp*0.82 || h.hp < h.maxHp*0.72) && (h.hp >= h.maxHp*0.32 || e.hp < e.maxHp*0.45)) {
    const prey = f.foes.filter(t => f.dist(f.here,t.position) <= rReach && f.safe(t.position))
      .sort((a,b) => (a.hp/a.maxHp) - (b.hp/b.maxHp))[0] || e;
    const rCast = f.kit.R?.targeting === 'self' ? f.cast('R') : f.cast('R', prey, prey.position, rReach);
    if (rCast) return;
  }
  if (f.ready('W') && !f.recast('W') && (d <= 540 || f.incoming()) &&
      (h.hp < h.maxHp*0.84 || f.incoming() || (f.foes.length >= 2 && h.hp < h.maxHp*0.90)) && f.cast('W')) return;
  const eReach = f.reach('E') || 700, eDelay = Math.max(5, Math.min(11, Math.round((f.kit.E?.primitives?.[0]?.castDelayTicks || 10) * 0.7)));
  if (f.ready('E') && d > range + 45 && d <= eReach - 15) {
    const pt = lead(eDelay), pd = f.dist(f.here, pt);
    const aim = pd <= eReach - 10 ? pt : f.offset(f.here, pt, eReach - 12);
    const ePrim = f.primitive('E','P21');
    if (ePrim && ePrim.center === 'self') {
      if (d <= (ePrim.radius || eReach) && f.cast('E', undefined, f.here, 0, f.here)) return;
    } else if (f.dist(aim, e.position) <= 190 && f.cast('E', e, aim, eReach)) return;
  }
  const qReach = f.reach('Q') || 625, qDelay = Math.max(4, Math.min(9, Math.round((f.kit.Q?.primitives?.[0]?.castDelayTicks || 8) * 0.7)));
  if (f.ready('Q') && d <= qReach - 10) {
    if (f.shot('Q', e)) return;
    const pt = lead(qDelay), pd = f.dist(f.here, pt);
    const aim = pd <= qReach - 8 ? pt : (d <= qReach - 85 ? e.position : null);
    if (aim && f.cast('Q', e, aim, qReach)) return;
  }
  if (f.aa(e)) return;
  if (f.ready('E') && d <= eReach - 20 && f.dist(f.here, lead(eDelay)) <= eReach - 10 && f.use('E', e)) return;
};
