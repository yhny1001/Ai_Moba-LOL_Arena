module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  const dagger = (f.sense.companions || []).find(c => c.owner === h.seatId && c.kind === 'orb' &&
    (c.expiresTick === undefined || c.expiresTick > f.tick));
  if (dagger && f.dist(dagger.position, e.position) <= 320 && f.cast('E', e)) return;
  if (dagger && f.dist(f.here, dagger.position) > 120 && f.dist(dagger.position, e.position) < d &&
      f.cast('E', undefined, dagger.position)) return;
  if (d <= 625 && f.cast('Q', e)) return;
  if (d <= 725 && (e.hp < e.maxHp * 0.5 || f.cluster(360, 700)) && f.cast('E', e)) return;
  if (d <= 550 && (e.hp < e.maxHp * 0.45 || f.cluster(400, 550)) && f.cast('R')) return;
  if (d < 500 && f.cast('W')) return;
  if (f.aa(e)) return;
  return flow(f, ['Q', 'E', 'W', 'R']);
};
