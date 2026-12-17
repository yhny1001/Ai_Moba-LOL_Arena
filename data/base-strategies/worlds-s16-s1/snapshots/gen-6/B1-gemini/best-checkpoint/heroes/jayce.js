module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const range = h.stats.attackRange, melee = range < 350;
  const rPrim = f.primitive('R','P28'), ePrim = f.primitive('E','P25');
  if (f.ready('R') && rPrim) {
    if (!rPrim.durationTicks && rPrim.attackRange) {
      const active = h.transformedUntil > f.tick;
      const alt = active ? f.mem.baseRange : rPrim.attackRange;
      if (alt && alt > range) {
        if (!active) f.mem.baseRange = range;
        if (f.cast('R')) return;
      }
    } else if (!(h.transformedUntil > f.tick) && d <= Math.max(rPrim.attackRange || 520, 560) && f.cast('R')) return;
  }
  const wRad = (f.primitive('W','P19')?.radius || f.reach('W') || 285) + 15;
  if (!melee) {
    if (f.ready('E') && ePrim && d <= f.reach('E') && (f.executes('E',e) || f.wallBehind(e,ePrim) || (e.attackRange || 175) < 350) && f.cast('E',e)) return;
    if (f.ready('W') && d <= wRad && f.cast('W')) return;
    if (f.aa(e)) return;
    if (f.ready('Q') && d <= f.reach('Q') && f.safe(e.position) && (!f.primitive('Q','P07') || f.executes('Q',e) || (e.hp < e.maxHp*0.34 && f.foes.length <= 1 && h.hp >= h.maxHp*0.52)) && f.use('Q',e)) return;
    return;
  }
  if (f.ready('E') && ePrim && d <= f.reach('E') && (f.executes('E',e) || f.wallBehind(e,ePrim) || (h.hp < h.maxHp*0.52 && e.attackRange < 350 && d <= 260)) && f.cast('E',e)) return;
  if (f.ready('Q') && d <= f.reach('Q') && f.safe(e.position) && (f.executes('Q',e) || (h.hp >= h.maxHp*0.48 && (f.foes.length <= 2 || e.hp < e.maxHp*0.45))) && f.use('Q',e)) return;
  if (f.ready('W') && d <= Math.max(f.reach('W'), 300) && f.cast('W')) return;
  if (f.aa(e)) return;
  if (f.ready('E') && ePrim && d <= f.reach('E') && h.skills.Q.cooldownTicks > 0 && h.attackCooldownTicks > 0 && f.cast('E',e)) return;
};
