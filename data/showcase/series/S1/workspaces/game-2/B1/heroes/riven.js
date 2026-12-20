module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  const ar = h.stats.attackRange, vel = e.velocity || { x: 0, y: 0 };
  const clamp = v => Math.round(Math.max(0, Math.min(16000, v)));
  const lead = t => ({ x: clamp(e.position.x + vel.x * t), y: clamp(e.position.y + vel.y * t) });
  const mySide = h.seatId[0] === 'B' ? 'blue' : 'red';
  const home = mySide === 'blue' ? { x: 1620, y: 1620 } : { x: 14380, y: 14380 };
  const qStage = h.skills.Q.stage || 0;
  const runic = h.stacks?.runic_blade || 0;
  const rRecast = f.recast('R');
  if (rRecast && f.ready('R') && d <= 560) {
    const expiring = (h.skills.R.recastUntil || 0) - f.tick <= 22;
    const wantR2 = f.executes('R', e) || e.hp < e.maxHp * 0.32 || expiring || (h.hp < h.maxHp * 0.28 && e.hp < e.maxHp * 0.55);
    if (wantR2) {
      const pt = lead(3);
      const aim = f.dist(f.here, pt) <= 195 ? pt : f.offset(f.here, pt, 195);
      if (f.cast('R', e, aim, 200)) return;
    }
  }
  if (!rRecast && f.ready('R') && !f.order.hold && d <= 500 && h.hp >= h.maxHp * 0.36) {
    const wantR1 = (e.hp > e.maxHp * 0.22 && (e.hp < e.maxHp * 0.85 || f.foes.length >= 2 || h.hp < h.maxHp * 0.72));
    if (wantR1) {
      const aim = f.offset(f.here, e.position, Math.min(d, 190));
      if (f.cast('R', e, aim, 200)) return;
    }
  }
  if (f.ready('E')) {
    const lowEscape = h.hp < h.maxHp * 0.34 && e.hp > e.maxHp * 0.25 && !f.executes('Q', e) && !f.executes('W', e);
    if (lowEscape || (f.incoming() && h.hp < h.maxHp * 0.60)) {
      const away = f.offset(f.here, home, 245);
      if (f.safe(away) && f.ctx.nav.isWalkable(away) && f.cast('E', undefined, away, 250)) return;
    }
    const needShield = f.incoming() || (d <= 280 && (h.hp < h.maxHp * 0.85 || f.foes.length >= 2 || e.observedCasts?.some(c => f.tick - c.tick <= 14)));
    const gapClose = !f.order.hold && d > ar + 55 && d <= 250 + ar + 140 && (h.hp >= h.maxHp * 0.45 || e.hp < e.maxHp * 0.40);
    if (needShield || gapClose) {
      const dest = d <= 250 ? f.offset(e.position, f.here, Math.min(d, 110)) : f.offset(f.here, e.position, 240);
      if (f.safe(dest) && f.ctx.nav.isWalkable(dest) && f.cast('E', e, dest, 250)) return;
    }
  }
  const wHits = f.foes.filter(t => f.dist(f.here, t.position) <= 255).length;
  const ccLeft = f.ctx.tactics?.ccLockTicks?.(e.id) || 0;
  if (f.ready('W') && d <= 255 && (wHits >= 2 || ccLeft <= 4 || f.executes('W', e) || h.attackCooldownTicks > 0)) {
    if (f.cast('W')) return;
  }
  if (d <= ar + 43 && (runic > 0 || qStage > 0 || !f.ready('Q')) && f.aa(e)) return;
  if (f.ready('Q') && d <= 335 && (!f.order.hold || d <= 260)) {
    const qAim = f.dist(f.here, e.position) <= 220 ? e.position : f.offset(f.here, e.position, 220);
    if (f.safe(qAim) && f.ctx.nav.isWalkable(qAim) && f.cast('Q', e, qAim, 275)) return;
  }
  if (f.aa(e)) return;
  return flow(f, ['W', 'Q', 'E']);
};
