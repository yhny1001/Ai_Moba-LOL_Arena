module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  if (f.recast('Q') && f.cast('Q', e)) return;
  if (d <= 550 && (f.cluster(400, 550) || e.hp < e.maxHp * 0.55 || f.ctx.sense.deadEnemies >= 1) &&
      f.cast('R')) return;
  if (d > 300 && d <= 1100 && f.shot('Q', e)) return;
  if (d <= 350 && f.cast('W')) return;
  if (d <= 350 && f.cast('E')) return;
  if (f.aa(e)) return;
  return flow(f, ['Q', 'R', 'W', 'E']);
};
