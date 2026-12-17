module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (h.skills.W.activeUntil > f.ctx.tick) {
    if (e && d <= 280) f.cast('W', e, e.position);
    return;
  }
  const locked = t => ((t.stunnedTicks || 0) + (t.rootedTicks || 0) + (t.airborneTicks || 0) + (t.charmedTicks || 0) + (t.fearedTicks || 0) + (t.suppressedTicks || 0) + (t.polymorphedTicks || 0) + (t.tauntedTicks || 0)) > 0
    || (t.buffs || []).some(b => b && (b.kind === 'slow' || b.slowBps > 0));
  if (e && f.ready('R') && h.hp > h.maxHp * 0.38 && f.foes.some(t => f.dist(f.here, t.position) <= 520 && locked(t)) && f.cast('R', e, e.position)) {
    f.action.move = { mode: 'stop' };
    return;
  }
  if (e && d <= (f.reach('E') || 625) && f.cast('E', e, e.position)) return;
  if (e && d <= 125 && (h.hp < h.maxHp * 0.78 || d <= h.stats.attackRange + 30) && f.cast('Q', e)) return;
  if (e && d > 180 && d <= 1500 && h.hp > h.maxHp * 0.42 && f.cast('W', e, e.position)) return;
  if (e && f.aa(e)) return;
  return flow(f, e ? ['Q', 'E', 'R'] : ['Q', 'E']);
};
