module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  if (f.recast('E') && f.cast('E', e)) return;
  if (f.recast('R') && (e.hp < e.maxHp * 0.45 || f.executes('R', e)) && f.cast('R', e)) return;
  if (e.hp < e.maxHp * 0.5 && d <= 700 && f.cast('R', e)) return;
  if (d > 350 && d < 800 && f.shot('E', e)) return;
  if (d <= 550 && f.cast('Q', e)) return;
  if (h.hp < h.maxHp * 0.4 && f.cast('W')) return;
  if (f.aa(e)) return;
  return flow(f, ['Q', 'R', 'W']);
};
