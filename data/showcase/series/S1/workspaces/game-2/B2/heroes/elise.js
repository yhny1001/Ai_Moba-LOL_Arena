module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const spider = h.transformedUntil > f.tick;
  if (!e) return spider ? (flow(f, ['Q', 'W', 'E']) || f.aa()) : flow(f, ['Q', 'W', 'E', 'R']);
  const friends = f.ctx.allies.filter(a => a.hp > 0 && f.dist(a.position, e.position) <= 900).length;
  const foes = f.foes.filter(t => t.hp > 0 && f.dist(t.position, e.position) <= 700).length;
  const outnumbered = foes >= 2 && friends === 0;
  if (!spider) {
    if (d <= 1050 && f.shot('E', e)) return;
    if (d <= 950 && f.cast('W', e, e.position)) return;
    if (d <= 615 && f.cast('Q', e)) return;
    const qeDown = h.skills.Q.rank && h.skills.E.rank && !f.ready('Q') && !f.ready('E');
    if (d <= 475 && qeDown && !(outnumbered && e.hp > e.maxHp * 0.45) && f.cast('R')) return;
    if (f.aa(e)) return;
    return flow(f, ['Q', 'W', 'E']);
  }
  if (d <= 475 && f.cast('Q', e)) return;
  if (d <= 320 && f.cast('W')) return;
  if (d > 260 && d <= 750 && (!outnumbered || e.hp < e.maxHp * 0.42) && f.cast('E', e, e.position)) return;
  if (d > 540 && f.cast('R')) return;
  if (f.aa(e)) return;
  return flow(f, ['Q', 'W', 'E']);
};
