module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const incoming = f.incoming();
  if (incoming && f.ready('W') && f.cast('W', e, e ? e.position : incoming.position, Infinity)) return;
  if (!e) return;
  if (f.ready('R') && d <= 500 && (e.hp > e.maxHp * 0.35 || h.hp < h.maxHp * 0.65) && f.cast('R', e)) return;
  if (f.aa(e)) return;
  if (h.attackCooldownTicks && d <= h.stats.attackRange + 65 &&
    f.cast('E', e, e.position, h.stats.attackRange + 65, f.here, true)) return;
  if (f.ready('Q') && d <= 430) {
    const qPos = d <= 380 ? e.position : f.offset(f.here, e.position, 380);
    if (f.safe(qPos) && f.ctx.nav.isWalkable(qPos) && f.cast('Q', e, qPos, 405)) return;
  }
  if (f.ready('W') && h.hp < h.maxHp * 0.55 && d <= f.reach('W') && f.shot('W', e)) return;
  return flow(f, ['Q', 'W']);
};
