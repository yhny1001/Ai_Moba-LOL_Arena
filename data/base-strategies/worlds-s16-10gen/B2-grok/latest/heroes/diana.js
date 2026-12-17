module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  const moonlight = f.mark(e, /moonlight|diana|crescent/i);
  if (d <= 475 && (f.cluster(400, 500) || e.hp < e.maxHp * 0.5) && f.cast('R')) return;
  if (moonlight && d <= 825 && f.cast('E', e)) return;
  if (d <= 900 && f.shot('Q', e)) return;
  if (d <= 825 && (e.hp < e.maxHp * 0.45 || moonlight) && f.cast('E', e)) return;
  if (d <= 500 && f.cast('W')) return;
  if (f.aa(e)) return;
  return flow(f, ['Q', 'E', 'W', 'R']);
};
