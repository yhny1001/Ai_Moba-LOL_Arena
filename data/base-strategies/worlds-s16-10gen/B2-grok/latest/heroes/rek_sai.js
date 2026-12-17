module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const d = e ? f.dist(f.here, e.position) : Infinity;
  const burrowed = h.transformedUntil > f.tick;
  if (!e) {
    if (burrowed && h.resource < h.maxResource * 0.35 && f.cast('W')) return;
    return;
  }
  if (burrowed) {
    if (d <= 420 && f.cast('W', e, e.position)) return;
    if (d <= 1600 && f.shot('Q', e)) return;
    return;
  }
  if ((e.hp < e.maxHp * 0.42 || f.executes('R', e)) && d <= 1500 && f.cast('R', e)) return;
  if (f.ready('Q') && d <= h.stats.attackRange + 95 &&
      f.cast('Q', e, e.position, h.stats.attackRange + 95, f.here, true)) return;
  if (d <= 280 && (h.resourceType !== 'fury' || h.resource >= h.maxResource * 0.45) && f.cast('E', e)) return;
  if (d > 380 && d < 900 && f.cast('W')) return;
  if (f.aa(e)) return;
  return flow(f, ['Q', 'E', 'W', 'R']);
};
