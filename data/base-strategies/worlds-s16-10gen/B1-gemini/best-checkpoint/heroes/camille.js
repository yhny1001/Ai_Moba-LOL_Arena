module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  if (f.ready('R') && d <= f.reach('R') && f.safe(e.position) &&
    (e.hp < e.maxHp * 0.62 || f.order.alliesNear >= 2) && f.cast('R', e)) return;
  if (f.ready('E') && d > h.stats.attackRange + 55 && d <= f.reach('E') && f.safe(e.position)) {
    const clump = f.cluster(130, f.reach('E'));
    if (f.cast('E', e, clump || e.position)) return;
  }
  if (f.aa(e)) return;
  if (h.attackCooldownTicks && d <= h.stats.attackRange + 65 &&
    f.cast('Q', e, e.position, h.stats.attackRange + 65, f.here, true)) return;
  if (f.ready('W') && d > h.stats.attackRange + 40 && d <= f.reach('W') && f.cast('W', e)) return;
  return flow(f, ['W', 'E']);
};
