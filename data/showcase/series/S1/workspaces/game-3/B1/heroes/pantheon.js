module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  const ar = h.stats.attackRange, mw = h.stacks?.mortal_will || 0;
  const vel = e.velocity || { x: 0, y: 0 };
  const clamp = v => Math.round(Math.max(0, Math.min(16000, v)));
  const lead = t => ({ x: clamp(e.position.x + vel.x * t), y: clamp(e.position.y + vel.y * t) });
  const eReach = f.reach('E') || 400;
  if (f.ready('E') && d <= eReach + 120 && (
      f.incoming() ||
      (h.hp < h.maxHp * 0.55 && d <= 450 && e.hp > e.maxHp * 0.25) ||
      (f.foes.length >= 2 && d <= 500 && h.hp < h.maxHp * 0.72))) {
    if (f.cast('E', e, e.position, eReach + 120)) return;
  }
  const qReach = f.reach('Q') || 600;
  const qTap = d <= 560;
  if (f.ready('Q') && (f.executes('Q', e) || (mw >= 5 && e.hp < e.maxHp * 0.48 && qTap))) {
    const pt = lead(qTap ? 2 : 5);
    const aim = f.dist(f.here, pt) <= qReach ? pt : e.position;
    if (f.cast('Q', e, aim, qReach)) return;
  }
  const wReach = f.reach('W') || 600;
  const stasis = (f.ctx.tactics?.stasisTicks?.(e.id) || 0) > 0;
  const outnumbered = f.foes.length >= 2 && f.order.enemiesNear > f.order.alliesNear;
  const canW = f.ready('W') && !stasis && d <= wReach && f.safe(e.position) &&
    (f.executes('W', e) || (!outnumbered && h.hp >= h.maxHp * 0.45) || (h.hp >= h.maxHp * 0.62 && f.order.alliesNear >= f.order.enemiesNear));
  if (canW && (mw >= 5 || d > ar + 80 || f.executes('W', e) || e.hp < e.maxHp * 0.60)) {
    if (f.cast('W', e, e.position, wReach)) return;
  }
  if (f.aa(e)) return;
  if (f.ready('Q') && d <= qReach) {
    const pt = lead(qTap ? 2 : 5);
    const aim = f.dist(f.here, pt) <= qReach ? pt : e.position;
    if (f.cast('Q', e, aim, qReach)) return;
  }
  const rReach = f.reach('R') || 4000;
  if (f.ready('R') && !stasis && d >= 950 && d <= rReach && h.hp >= h.maxHp * 0.48 &&
      !outnumbered && e.hp < e.maxHp * 0.65 && f.safe(e.position)) {
    const pt = lead(12);
    const rAim = f.dist(f.here, pt) <= rReach ? pt : e.position;
    if (f.cast('R', e, rAim, rReach)) return;
  }
  return flow(f, ['Q', 'W', 'E']);
};
