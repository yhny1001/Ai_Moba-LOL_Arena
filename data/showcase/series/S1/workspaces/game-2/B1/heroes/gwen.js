module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  const range = h.stats.attackRange, vel = e.velocity || { x: 0, y: 0 };
  const rRecast = h.skills.R.recastUntil > f.tick && (h.skills.R.recastReadyAt || 0) <= f.tick;
  const outerThreat = f.foes.some(o => f.dist(f.here, o.position) >= 440 && f.dist(f.here, o.position) <= 1100);
  if (f.ready('W') && (f.incoming() || outerThreat && (d <= 560 || h.hp < h.maxHp * 0.85) ||
      f.foes.length >= 2 && h.hp < h.maxHp * 0.72 || h.hp < h.maxHp * 0.50 && d <= 520)) {
    if (f.cast('W')) return;
  }
  const rReach = f.reach('R') || 1200;
  if (rRecast && d <= rReach && !h.attackWindupTicks && (h.attackCooldownTicks > 0 || d > range + 65 || f.executes('R', e))) {
    if (f.shot('R', e)) return;
  }
  const qReach = f.reach('Q') || 450;
  const stacks = h.stacks?.snip || h.stacks?.qStacks || h.stacks?.gwen_q || 0;
  const qReady = f.ready('Q') && d <= qReach - 15;
  if (qReady && (f.executes('Q', e) || stacks >= 3 || d > range + 30 && d <= qReach - 20 ||
      h.attackCooldownTicks > 0 && !h.attackWindupTicks && d <= qReach - 25)) {
    const aim = {
      x: Math.round(Math.max(0, Math.min(16000, e.position.x + vel.x * 4))),
      y: Math.round(Math.max(0, Math.min(16000, e.position.y + vel.y * 4)))
    };
    const pt = f.dist(f.here, aim) <= qReach ? aim : e.position;
    if (f.cast('Q', e, pt, qReach)) return;
  }
  if (f.aa(e)) return;
  if (f.ready('R') && !rRecast && d <= rReach && (f.executes('R', e) ||
      h.hp >= h.maxHp * 0.36 && (e.hp < e.maxHp * 0.86 || f.foes.length >= 2 || d <= 550 || h.hp < h.maxHp * 0.68))) {
    if (f.shot('R', e)) return;
  }
  if (f.ready('E')) {
    const eDash = f.primitive('E', 'P07')?.dashDistance || f.reach('E') || 350;
    const lowEscape = h.hp < h.maxHp * 0.34 && f.foes.length >= 2 && e.hp > e.maxHp * 0.30 && !f.executes('E', e);
    if (lowEscape) {
      const away = f.offset(e.position, f.here, d + Math.max(80, eDash - 12));
      if (f.safe(away) && f.ctx.nav.isWalkable(away) && f.cast('E', undefined, away, eDash + 2)) return;
    }
    const canCommit = !f.order.hold && (f.executes('E', e) || e.hp < e.maxHp * 0.38 || h.hp >= h.maxHp * (f.foes.length >= 2 ? 0.55 : 0.38));
    if (canCommit && d <= eDash + range + 110 && (d > range + 40 || h.attackCooldownTicks > 0 && !h.attackWindupTicks)) {
      const stopGap = Math.max(95, range - 15);
      let dest = d <= eDash + stopGap
        ? f.offset(e.position, f.here, Math.min(d, stopGap))
        : f.offset(f.here, e.position, Math.max(40, eDash - 8));
      if (f.dist(f.here, dest) > eDash - 6) dest = f.offset(f.here, dest, Math.max(40, eDash - 8));
      if (f.safe(dest) && f.ctx.nav.isWalkable(dest) && f.cast('E', e, dest, eDash + 2)) return;
    }
  }
  if (qReady && f.cast('Q', e, e.position, qReach)) return;
  return flow(f, ['Q', 'R']);
};
