module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  if (d <= 860 && f.cast('E', e, e.position)) {
    if (f.ready('Q')) f.cast('Q', e, e.position, 770, f.here, true);
    return;
  }
  if (d <= 770 && f.cast('Q', e, e.position)) return;
  if (d <= 650 && (e.hp < e.maxHp * 0.5 || f.cluster(300, 700) || f.ctx.sense.deadEnemies >= 1) &&
      f.cast('R', e)) return;
  if (d <= 500 && h.hp < h.maxHp * 0.55 && f.cast('W')) return;
  if (f.aa(e)) return;
  return flow(f, ['E', 'Q', 'R', 'W']);
};
