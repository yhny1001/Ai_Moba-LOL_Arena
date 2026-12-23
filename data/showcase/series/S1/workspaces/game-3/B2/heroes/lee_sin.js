module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const allies = f.ctx.allies.filter(a => a.hp > 0);
  const near = e ? f.foes.filter(t => f.dist(t.position, e.position) <= 520).length : 0;
  const friends = 1 + allies.filter(a => f.dist(f.here, a.position) <= 850).length;
  const outnumbered = near >= friends + 1 || near >= 3;
  const executes = !!(e && (e.hp < e.maxHp * 0.28 || f.ctx.math.canExecute?.('Q', e.id) || f.ctx.math.canExecute?.('R', e.id)));
  if (h.hp < h.maxHp * 0.55 && f.ready('W')) {
    const foe = e || f.foes.find(t => t.hp > 0);
    let best, score = -Infinity;
    for (const a of allies) {
      if (f.dist(f.here, a.position) > (f.reach('W') || 700)) continue;
      const s = (foe ? f.dist(a.position, foe.position) : 0) - f.dist(a.position, f.order.fountain) * 0.2;
      if (s > score) { score = s; best = a; }
    }
    if (best && f.cast('W', best, best.position)) return;
    if (f.cast('W', h)) return;
  }
  if (!e) return flow(f, ['Q', 'E', 'W', 'R']);
  const q2 = !!f.recast('Q');
  if (q2 && (!outnumbered || executes) && f.cast('Q', e, e.position)) return;
  if (f.ready('R') && d <= (f.reach('R') || 375) && (executes || !outnumbered && e.hp < e.maxHp * 0.45) && f.cast('R', e, e.position)) return;
  if (!q2 && d > 220 && d <= (f.reach('Q') || 1200) && (!outnumbered || executes) && f.cast('Q', e, e.position)) return;
  if (d <= 450 && (h.hp < h.maxHp * 0.70 || near >= 2 || executes) && f.cast('E', e, e.position)) return;
  if ((!outnumbered || executes) && f.aa(e)) return;
  return flow(f, q2 && outnumbered && !executes ? ['E', 'W', 'R'] : ['Q', 'E', 'W', 'R']);
};
