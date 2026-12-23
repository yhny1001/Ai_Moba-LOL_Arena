module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const allies = f.ctx.allies.filter(a => a.hp > 0);
  const near = f.foes.filter(t => f.dist(f.here, t.position) <= 550).length;
  const friends = 1 + allies.filter(a => f.dist(f.here, a.position) <= 900).length;
  const outnumbered = near >= friends + 1 || near >= 3;
  const executes = !!(e && (e.hp < e.maxHp * 0.30 || f.ctx.math.canExecute?.('R', e.id) || f.ctx.math.canExecute?.('E', e.id)));
  const help = !!(e && allies.some(a => a.hp > a.maxHp * 0.35 && f.dist(a.position, e.position) <= 900));
  const commit = !outnumbered || executes || help;
  if (e && !commit) {
    const back = f.offset(f.here, e.position, -480);
    if (back && f.safe(back) && f.ctx.nav.isWalkable(back)) f.action.move = { mode: 'path_to', target: back };
  }
  if (e && h.hp < h.maxHp * 0.48 && d <= 500 && f.ready('R') && f.cast('R')) return;
  if (e && near >= 2 && d <= 420 && f.ready('R') && f.cast('R')) return;
  if (!e) return flow(f, ['Q', 'W', 'E', 'R']);
  if (f.ready('W') && d <= (f.reach('W') || 1000)) {
    const aim = f.ctx.math.predictIntercept(f.here, e.position, e.velocity, 75) || e.position;
    if (f.dist(f.here, aim) <= (f.reach('W') || 1000) && f.cast('W', e, aim)) return;
  }
  if (commit && f.ready('E') && d > h.stats.attackRange + 40 && d <= (f.reach('E') || 650) && f.cast('E', e, e.position)) return;
  if (d <= h.stats.attackRange + 80 && f.ready('Q') && f.cast('Q', e, e.position, h.stats.attackRange + 80, f.here, true)) return;
  if (commit && f.aa(e)) return;
  return flow(f, commit ? ['W', 'Q', 'R'] : ['W', 'Q']);
};
