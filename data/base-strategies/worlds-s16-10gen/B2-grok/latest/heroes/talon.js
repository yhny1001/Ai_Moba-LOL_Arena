module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  if (f.mark(e, /wound|blade|talon/i) >= 2 && f.aa(e)) return;
  if (d <= 600 && f.cast('Q', e)) return;
  if (f.shot('W', e)) return;
  if ((e.hp < e.maxHp * 0.45 || f.cluster(360, 550)) && d < 600 && f.cast('R')) return;
  if (f.aa(e)) return;
  return flow(f, ['W', 'Q', 'R']);
};
