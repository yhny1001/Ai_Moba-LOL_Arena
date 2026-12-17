module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) {
    if (f.recast('W') && h.hp < h.maxHp * 0.45 && f.cast('W')) return;
    return;
  }
  if (f.recast('W') && (h.hp < h.maxHp * 0.4 || f.foes.length >= 2 && f.dist(f.here, e.position) < 350) && f.cast('W')) return;
  const marked = f.mark(e, /malice|sigil|leblanc|mimic/i);
  if (marked && d <= 700 && f.cast('Q', e)) return;
  if (d > 380 && d <= 850 && f.cast('W', e, e.position)) return;
  if (f.shot('E', e)) return;
  if (d <= 700 && f.cast('Q', e)) return;
  if (f.ready('R') && (marked || e.hp < e.maxHp * 0.5 || f.executes('R', e)) && f.cast('R', e)) return;
  if (f.aa(e)) return;
  return flow(f, ['W', 'Q', 'E', 'R']);
};
