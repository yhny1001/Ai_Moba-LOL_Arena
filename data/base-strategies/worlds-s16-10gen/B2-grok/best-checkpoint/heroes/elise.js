module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const spider = h.transformedUntil > f.tick;
  const d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) {
    if (spider && f.cast('R')) return;
    return;
  }
  if (!spider) {
    if (d <= 1075 && (e.hp < e.maxHp * 0.55 || f.cluster(280, 950) || f.ctx.sense.deadEnemies >= 1) && f.shot('E', e)) return;
    if (d <= 615 && f.cast('Q', e)) return;
    if (d <= 950 && f.cast('W', e, e.position)) return;
    if ((d < 480 || e.hp < e.maxHp * 0.42 || f.mark(e, /cocoon|stun|root|elise/i)) && f.cast('R')) return;
  } else {
    if (d > h.stats.attackRange + 50 && d <= 750 && f.cast('E', e)) return;
    if (f.cast('Q', e)) return;
    if (d <= 500 && f.cast('W')) return;
    if (f.aa(e)) return;
    if (h.hp < h.maxHp * 0.35 && orderSafe(f) && f.cast('R')) return;
  }
  if (f.aa(e)) return;
  return flow(f, spider ? ['Q', 'W', 'E'] : ['E', 'Q', 'W', 'R']);
};
function orderSafe(f) {
  return f.foes.every(t => f.dist(f.here, t.position) > 420);
}
