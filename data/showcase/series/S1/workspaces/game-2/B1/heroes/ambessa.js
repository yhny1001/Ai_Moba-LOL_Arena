module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  const ar = h.stats.attackRange, vel = e.velocity || { x: 0, y: 0 };
  const clamp = v => Math.round(Math.max(0, Math.min(16000, v)));
  const lead = t => ({ x: clamp(e.position.x + vel.x * t), y: clamp(e.position.y + vel.y * t) });
  const alliesNear = 1 + f.ctx.allies.filter(a => a.hp > 0 && f.dist(a.position, e.position) <= 1050).length;
  const foesNear = f.foes.filter(t => f.dist(t.position, e.position) <= 1050).length;
  const rReach = f.reach('R') || 1250;
  if (f.ready('R') && !f.order.hold && d <= rReach - 20) {
    const cl = f.cluster(160, rReach - 20);
    if (cl && alliesNear >= foesNear - 1 && h.hp >= h.maxHp * 0.40 && f.safe(cl) && f.ctx.nav.isWalkable(cl) && f.cast('R', e, cl, rReach)) return;
    const ccLocked = (f.ctx.tactics?.ccLockTicks?.(e.id) || 0) >= 6 || e.stunnedTicks > 0 || e.rootedTicks > 0 || e.airborneTicks > 0;
    const wantR = f.executes('R', e) || (ccLocked && d > 220) ||
      (d > 380 && (e.hp < e.maxHp * 0.65 || (e.attackRange || 175) >= 400) && h.hp >= h.maxHp * 0.45 && alliesNear >= foesNear) ||
      (d <= 450 && e.hp < e.maxHp * 0.55 && h.hp < h.maxHp * 0.65);
    if (wantR) {
      const pt = lead(ccLocked ? 2 : 8);
      const rAim = f.dist(f.here, pt) <= rReach - 10 ? pt : e.position;
      if (f.safe(rAim) && f.ctx.nav.isWalkable(rAim) && f.cast('R', e, rAim, rReach)) return;
    }
  }
  const wRad = f.primitive('W', 'P04')?.radius || 325;
  if (f.ready('W') && (f.incoming() || (d <= wRad - 10 && (f.executes('W', e) || h.hp < h.maxHp * 0.88 || f.foes.length >= 2 || e.observedCasts?.some(c => f.tick - c.tick <= 18)))) && f.cast('W')) return;
  if (d <= ar + 43 && f.aa(e)) return;
  const qRange = f.primitive('Q', 'P06')?.range || 375;
  if (f.ready('Q') && d <= qRange - 10) {
    const pt = lead(2);
    const qAim = f.dist(f.here, pt) <= qRange ? pt : e.position;
    if (f.cast('Q', e, qAim, qRange)) return;
  }
  const eRing = f.primitive('E', 'P05');
  const eRad = eRing?.radius || 325;
  if (f.ready('E') && d <= eRad - 10) {
    if (f.cast('E')) {
      const sweet = f.offset(e.position, f.here, 195);
      if (f.safe(sweet) && f.ctx.nav.isWalkable(sweet)) f.action.move = { mode: 'path_to', target: sweet };
      return;
    }
  }
  if (f.ready('W') && d <= wRad - 10 && f.cast('W')) return;
  if (f.aa(e)) return;
  return flow(f, ['Q', 'E', 'W']);
};
