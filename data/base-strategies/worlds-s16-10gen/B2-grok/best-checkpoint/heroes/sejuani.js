module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  if (d < 1350 && (f.cluster(260, 1200) || e.hp < e.maxHp * 0.5 || f.ctx.sense.deadEnemies >= 1) &&
      f.shot('R', e)) return;
  if (d > 280 && d <= 700 && f.cast('Q', e, e.position)) return;
  if (f.mark(e, /permafrost|sejuani|stun|root/i) >= 3 && f.cast('E', e)) return;
  if (d <= 650 && f.cast('W', e, e.position)) return;
  if (d <= 800 && f.cast('E', e)) return;
  if (f.aa(e)) return;
  return flow(f, ['Q', 'W', 'E', 'R']);
};
