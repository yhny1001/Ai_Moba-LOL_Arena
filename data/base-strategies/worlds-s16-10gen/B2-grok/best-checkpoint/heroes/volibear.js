module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  if (d <= 700 && (e.hp < e.maxHp * 0.55 || f.cluster(320, 900) || f.ctx.sense.deadEnemies >= 1) &&
      f.cast('R', e, e.position)) return;
  if (f.ready('Q') && d <= h.stats.attackRange + 90 &&
      f.cast('Q', e, e.position, h.stats.attackRange + 90, f.here, true)) return;
  if (d > h.stats.attackRange + 40 && d <= 450 && f.cast('Q', e)) return;
  if (d <= 350 && (e.hp < e.maxHp * 0.5 || h.hp < h.maxHp * 0.55) && f.cast('W', e)) return;
  if (d <= 500 && f.cast('E', e, e.position)) return;
  if (f.aa(e)) return;
  return flow(f, ['Q', 'W', 'E', 'R']);
};
