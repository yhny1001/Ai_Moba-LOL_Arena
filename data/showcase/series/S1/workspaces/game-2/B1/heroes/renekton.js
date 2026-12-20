module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const range = h.stats.attackRange, fury50 = (h.resource || 0) >= 50;
  if (f.ready('R') && !(h.transformedUntil > f.tick) && d <= 520 &&
      (h.hp < h.maxHp*0.72 || f.foes.length >= 2 || (e.hp < e.maxHp*0.82 && d <= 390)) && f.cast('R')) return;
  const eReach = f.primitive('E','P07')?.dashDistance || f.reach('E') || 450;
  if (f.recast('E')) {
    const outTrade = h.skills.Q.cooldownTicks > 0 && h.skills.W.cooldownTicks > 0 && h.hp < h.maxHp*0.50 && e.hp > e.maxHp*0.32;
    if (outTrade) {
      const back = f.offset(e.position,f.here,d + Math.max(40,eReach - 8));
      if (f.safe(back) && f.ctx.nav.isWalkable(back) && f.cast('E',undefined,back,eReach + 2)) return;
    } else if (d > range + 45 || e.hp < e.maxHp*0.45 || f.executes('E',e)) {
      const dest = d <= eReach ? e.position : f.offset(f.here,e.position,Math.max(40,eReach - 8));
      if (f.safe(dest) && f.ctx.nav.isWalkable(dest) && f.cast('E',e,dest,eReach + 2)) return;
    }
  } else if (f.ready('E') && d > range + 55 && d <= eReach + range + 95 &&
      (f.ready('W') || f.ready('Q') || e.hp < e.maxHp*0.45 || f.foes.length >= 2) &&
      (h.hp >= h.maxHp*0.44 || e.hp < e.maxHp*0.36)) {
    const dest = d <= eReach ? e.position : f.offset(f.here,e.position,Math.max(40,eReach - 8));
    if (f.safe(dest) && f.ctx.nav.isWalkable(dest) && f.cast('E',e,dest,eReach + 2)) return;
  }
  if (f.aa(e)) return;
  if (f.ready('W') && !(h.blindedTicks > 0) && h.attackCooldownTicks > 0 && !h.attackWindupTicks && d <= range + 80 &&
      f.cast('W',e,e.position,range + 80,f.here,true)) return;
  const qReach = f.reach('Q') || 315;
  const qHits = f.foes.filter(t => f.dist(f.here,t.position) <= qReach).length;
  const saveFuryForW = fury50 && f.ready('W') && d <= range + 65 && h.hp >= h.maxHp*0.66 && qHits < 2;
  if (f.ready('Q') && d <= qReach - 6 && !saveFuryForW &&
      (h.attackCooldownTicks > 0 || d > range + 45 || h.hp < h.maxHp*0.72 || qHits >= 2 || f.executes('Q',e)) &&
      (f.kit.Q.targeting === 'self' ? f.cast('Q') : f.cast('Q',e,e.position,qReach))) return;
  if (f.ready('E') && !f.recast('E') && h.attackCooldownTicks > 0 && d <= eReach && (e.hp < e.maxHp*0.42 || f.executes('E',e))) {
    const dest = f.offset(f.here,e.position,Math.min(eReach - 8, Math.max(120, d)));
    if (f.safe(dest) && f.ctx.nav.isWalkable(dest) && f.cast('E',e,dest,eReach + 2)) return;
  }
};
