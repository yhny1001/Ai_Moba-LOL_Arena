module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const d = e ? f.dist(f.here, e.position) : Infinity;
  const help = f.ctx.allies.some(a => a.hp > 0 && f.dist(a.position, f.here) <= 1100);
  const near = f.foes.filter(t => f.dist(f.here, t.position) <= 550).length;
  const camp = (f.ctx.sense.monsters || []).some(m => m.hp > 0 && f.dist(f.here, m.position) <= 280);
  const wOn = (h.skills.W.activeUntil || 0) > f.ctx.tick;
  if (!wOn && f.ready('W') && (camp || e && d <= 320) && f.cast('W')) return;
  if (!e) return flow(f, ['E', 'Q', 'W']);
  const carry = (e.attackRange || 0) >= 500;
  if (f.ready('R') && d <= 550 && (near >= 2 || carry && (help || e.hp < e.maxHp * 0.50)) && f.cast('R')) return;
  if (d <= 350 && f.ready('E') && f.cast('E')) return;
  if (d > 200 && d <= (f.reach('Q') || 1100) && (help || near >= 2 || e.hp < e.maxHp * 0.60) && f.cast('Q', e, e.position)) return;
  if (f.aa(e)) return;
  return flow(f, ['Q', 'E', 'W', 'R']);
};
