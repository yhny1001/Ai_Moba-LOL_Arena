module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  if (d <= 350 && (f.cluster(320, 700) || e.hp < e.maxHp * 0.5) && f.cast('R')) return;
  if (d > 380 && d < 1750 && (e.hp < e.maxHp * 0.55 || f.cluster(280, 1200) || f.ctx.sense.deadEnemies >= 1) &&
      f.cast('E', e, e.position)) return;
  if (d <= 900 && f.cast('Q', e, e.position)) return;
  if (d <= 360 && f.cast('W')) return;
  if (f.aa(e)) return;
  return flow(f, ['E', 'Q', 'W', 'R']);
};
