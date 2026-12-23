module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  const ar = h.stats.attackRange;
  const rReach = f.reach('R') || 400;
  if (f.ready('R')) {
    const kill = f.foes.find(t => f.dist(f.here, t.position) <= rReach && !(t.stasisTicks > 0) && f.executes('R', t));
    if (kill && f.cast('R', kill)) return;
    const rRank = h.skills.R.rank || 1;
    const estR = t => (125 + 75 * (rRank - 1)) + (0.20 + 0.05 * rRank) * Math.max(0, t.maxHp - t.hp);
    const low = f.foes.find(t => f.dist(f.here, t.position) <= rReach && !(t.stasisTicks > 0) && t.hp + (t.shield || 0) <= estR(t) * 1.05);
    if (low && f.cast('R', low)) return;
    if (d <= rReach && !(e.stasisTicks > 0) && e.hp < e.maxHp * 0.28 && h.hp < h.maxHp * 0.30 && f.cast('R', e)) return;
  }
  if (f.ready('W')) {
    const urgent = f.incoming() || h.hp < h.maxHp * 0.36;
    const tradeW = d <= (e.attackRange || 175) + 120 && (h.hp < h.maxHp * 0.85 || f.foes.length >= 2);
    if ((urgent || tradeW) && f.cast('W')) return;
  }
  const spinning = (h.skills.E.activeUntil || 0) > f.tick;
  if (spinning) {
    if (!f.order.hold && !f.order.disengaging && h.hp >= h.maxHp * 0.30 && d > 140 && f.safe(e.position) && f.ctx.nav.isWalkable(e.position)) {
      f.action.move = { mode: 'path_to', target: e.position };
    }
    return;
  }
  const pullPunisher = ['darius', 'renekton', 'mordekaiser', 'sett', 'illaoi'].includes(e.championId);
  const rangedKiter = (e.attackRange || 175) >= 400 && d > 500 && h.hp < h.maxHp * 0.55 && f.order.alliesNear <= f.order.enemiesNear && e.hp > e.maxHp * 0.40;
  const foeRecentCast = Boolean(e.observedCasts?.some(c => f.tick - c.tick <= 14));
  const qEngageOk = !f.order.hold && !f.order.disengaging && !rangedKiter && f.safe(f.offset(f.here, e.position, 140)) && (f.executes('Q', e) || f.order.alliesNear > f.order.enemiesNear || e.hp < e.maxHp * 0.55 || foeRecentCast) && !(pullPunisher && e.hp > e.maxHp * 0.35 && h.hp < h.maxHp * 0.72);
  if (f.ready('Q') && d > ar + 55 && d <= 680 && h.hp >= h.maxHp * 0.36 && qEngageOk && f.cast('Q')) return;
  if (f.aa(e)) return;
  if (f.ready('Q') && h.attackCooldownTicks > 0 && !h.attackWindupTicks && !(h.blindedTicks > 0) && d <= ar + 75 && f.cast('Q')) return;
  if (f.ready('E') && d <= 310 && (!f.ready('Q') || h.attackCooldownTicks > 0 || f.foes.length >= 2) && f.cast('E')) return;
  return flow(f, ['W', 'Q', 'E', 'R']);
};
