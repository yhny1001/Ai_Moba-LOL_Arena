module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  const ar = h.stats.attackRange;
  const stasis = (f.ctx.tactics?.stasisTicks?.(e.id) || 0) > 0;
  const outnumbered = f.foes.length >= 2 && f.order.enemiesNear > f.order.alliesNear;
  if (f.ready('W') && d <= ar + 85 && (h.attackCooldownTicks > 0 || d <= ar + 40)) {
    if (f.cast('W')) return;
  }
  const qReach = f.reach('Q') || 800;
  if (f.ready('Q') && !stasis && d <= qReach) {
    if (f.shot('Q', e)) return;
  }
  const eReach = f.reach('E') || 550;
  if (f.ready('E') && !stasis && d <= eReach && f.safe(e.position) &&
      (f.executes('E', e) || (!outnumbered && h.hp >= h.maxHp * 0.42) || (h.hp >= h.maxHp * 0.62 && f.order.alliesNear >= f.order.enemiesNear))) {
    if (f.cast('E', e, e.position, eReach)) return;
  }
  if (f.aa(e)) return;
  const rReach = f.reach('R') || 3500;
  if (f.ready('R') && !stasis && d >= 650 && d <= rReach && h.hp >= h.maxHp * 0.50 &&
      !outnumbered && f.order.alliesNear >= f.order.enemiesNear && (e.hp < e.maxHp * 0.70 || f.order.alliesNear >= 2) && f.safe(e.position)) {
    if (f.cast('R', e, e.position, rReach)) return;
  }
  return flow(f, ['W', 'Q', 'E']);
};
