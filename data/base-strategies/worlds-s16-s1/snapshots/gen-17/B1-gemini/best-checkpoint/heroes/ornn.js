module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const range = h.stats.attackRange, vel = e.velocity || {x:0,y:0};
  if (f.recast('R')) {
    const rPt = f.mem.RPoint || e.position;
    const remR = (h.skills.R.recastUntil || 0) - f.tick;
    if ((remR <= 16 || f.foes.some(t => f.dist(rPt, t.position) <= 265)) && f.cast('R',e,rPt,Infinity)) return;
  }
  const rRange = f.reach('R') || 1600;
  const alliesNear = 1 + f.ctx.allies.filter(a => a.hp > 0 && f.dist(a.position, e.position) <= 1100).length;
  const foesNear = f.foes.filter(t => f.dist(t.position, e.position) <= 1100).length;
  const rClump = f.ready('R') && !f.recast('R') ? f.cluster(340, rRange) : undefined;
  const rBackup = rClump ? f.ctx.allies.some(a => a.hp > 0 && f.dist(a.position, rClump) <= 1250) : alliesNear >= 2;
  if (f.ready('R') && !f.recast('R') && d <= rRange &&
      ((rClump && rBackup) || (alliesNear >= 2 && foesNear >= 2 && d <= 1450) || (foesNear <= 1 && d <= 1100 && e.hp < e.maxHp*0.78))) {
    if (rClump ? f.cast('R',e,rClump,rRange) : f.shot('R',e)) return;
  }
  const qRange = f.reach('Q') || 800;
  if (f.ready('Q') && d <= qRange && f.shot('Q',e)) {
    f.mem.ornnQTick = f.tick;
    return;
  }
  const eRange = f.reach('E') || 650, wRange = f.primitive('W','P06')?.range || f.reach('W') || 450;
  const qPillar = f.tick - (f.mem.ornnQTick || -999) <= 70;
  const clump = f.ready('E') ? f.cluster(240, eRange) : undefined;
  if (f.ready('W') && d <= wRange && !qPillar && !clump && (f.incoming() || h.attackCooldownTicks > 0 || d > range + 35 || h.hp < h.maxHp*0.88)) {
    if (f.cast('W',e,e.position,wRange)) return;
  }
  if (f.ready('E') && d <= eRange && (alliesNear >= foesNear || (h.hp >= h.maxHp*0.48 && foesNear <= 1)) &&
      (qPillar || clump || d > range + 80 || f.foes.length >= 2)) {
    const lead = {
      x: Math.round(Math.max(0, Math.min(16000, e.position.x + vel.x * 8))),
      y: Math.round(Math.max(0, Math.min(16000, e.position.y + vel.y * 8)))
    };
    const pt = clump || (f.dist(f.here,lead) <= eRange ? lead : e.position);
    if (f.safe(pt) && f.ctx.nav.isWalkable(pt) && f.cast('E',e,pt,eRange)) return;
  }
  if (f.ready('W') && d <= wRange && (f.incoming() || h.attackCooldownTicks > 0 || d > range + 35 || h.hp < h.maxHp*0.88)) {
    if (f.cast('W',e,e.position,wRange)) return;
  }
  if (f.aa(e)) return;
  return flow(f,['R','Q','E','W']);
};
