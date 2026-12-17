module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  if (f.ready('R') && d <= f.reach('R') &&
    (h.hp < h.maxHp * 0.35 || e.hp < e.maxHp * 0.42 || f.executes('R', e)) &&
    f.cast('R', e)) return;
  if (d <= f.reach('W') && f.shot('W', e)) return;
  if (f.ready('Q') && d <= 450) {
    const qPos = d <= 350 ? e.position : f.offset(f.here, e.position, 345);
    if (f.safe(qPos) && f.cast('Q', e, qPos, 355)) return;
  }
  if (f.aa(e)) return;
  if (f.ready('E') && (h.hp < h.maxHp * 0.65 || (d > 380 && d <= 750))) {
    const step = f.offset(f.here, e.position, Math.min(400, d));
    if (f.safe(step) && f.ctx.nav.isWalkable(step) && f.cast('E', undefined, step, 405)) return;
  }
  return flow(f, ['W', 'Q']);
};
