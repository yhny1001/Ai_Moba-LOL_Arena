module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  if (f.recast('E') && f.cast('E', e, e.position)) return;
  if (d <= 550 && (e.hp < e.maxHp * 0.55 || f.cluster(300, 600)) && f.cast('Q', e)) return;
  if (d <= 420 && (h.hp < h.maxHp * 0.45 || e.hp < e.maxHp * 0.4 || f.cluster(330, 500)) &&
      f.cast('E', undefined, e.position)) return;
  if (d < 1100 && (e.hp < e.maxHp * 0.5 || f.cluster(250, 1000)) && f.shot('R', e)) return;
  if (f.ready('W') && d <= h.stats.attackRange + 90 &&
      f.cast('W', e, e.position, h.stats.attackRange + 90, f.here, true)) return;
  if (f.aa(e)) return;
  return flow(f, ['W', 'Q', 'E', 'R']);
};
