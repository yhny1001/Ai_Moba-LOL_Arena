module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const allies = f.ctx.allies.filter(a => a.hp > 0);
  const near = f.foes.filter(t => f.dist(f.here, t.position) <= 700).length;
  const friends = 1 + allies.filter(a => f.dist(f.here, a.position) <= 900).length;
  const outnumbered = near >= friends + 1 || near >= 3;
  const executes = !!(e && (e.hp < e.maxHp * 0.30 || f.ctx.math.canExecute?.('R', e.id) || f.ctx.math.canExecute?.('E', e.id)));
  const help = !!(e && allies.some(a => a.hp > a.maxHp * 0.35 && f.dist(a.position, e.position) <= 900));
  if ((h.hp < h.maxHp * 0.62 || near >= 2) && f.ready('W') && f.cast('W')) return;
  if (e && h.hp < h.maxHp * 0.45 && outnumbered && !executes && f.ready('E')) {
    const back = f.offset(f.here, e.position, -650);
    if (back && f.safe(back) && f.ctx.nav.isWalkable(back) && f.cast('E', undefined, back)) return;
  }
  if (!e) return flow(f, ['Q', 'W', 'E', 'R']);
  if (f.ready('R') && d <= (f.reach('R') || 625) && (executes || help || !outnumbered && e.hp < e.maxHp * 0.55) && f.cast('R', e, e.position)) return;
  if (f.ready('E') && d > 200 && d <= 700 && (executes || help) && e.hp < e.maxHp * 0.55 && f.cast('E', e, e.position)) return;
  if (d <= h.stats.attackRange + 90 && f.ready('Q') && f.cast('Q')) return;
  if ((!outnumbered || executes || help) && f.aa(e)) return;
  return flow(f, ['Q', 'W', 'E', 'R']);
};
