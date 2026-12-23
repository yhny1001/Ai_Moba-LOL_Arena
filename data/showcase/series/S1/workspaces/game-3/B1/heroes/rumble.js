module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return;
  const ar = h.stats.attackRange, heat = h.resource ?? 0, vel = e.velocity || { x: 0, y: 0 };
  const clamp = v => Math.round(Math.max(0, Math.min(16000, v)));
  const lead = t => ({ x: clamp(e.position.x + vel.x * t), y: clamp(e.position.y + vel.y * t) });
  const rReach = f.reach('R') || 1750;
  if (f.ready('R') && d <= rReach) {
    const cl = f.cluster(225, rReach - 20);
    if (cl && f.cast('R', e, cl, rReach)) return;
    const ccLocked = (f.ctx.tactics?.ccLockTicks?.(e.id) || 0) >= 6 || e.stunnedTicks > 0 || e.rootedTicks > 0 || e.airborneTicks > 0;
    const wantR = (ccLocked && e.hp < e.maxHp * 0.82) || e.hp < e.maxHp * 0.52 ||
      (f.foes.length >= 2 && d <= 1400) || (h.hp < h.maxHp * 0.45 && d <= 900) || f.executes('R', e);
    if (wantR) {
      const pt = lead(ccLocked ? 2 : 4);
      const rAim = f.dist(f.here, pt) <= rReach - 10 ? pt : e.position;
      if (f.cast('R', e, rAim, rReach)) return;
    }
  }
  if (h.silencedTicks > 0 || heat >= 100) {
    if (f.aa(e)) return;
    return;
  }
  const eReach = f.reach('E') || 850, qReach = f.reach('Q') || 600;
  const nearOverheat = heat >= 80;
  if (f.ready('W')) {
    const urgent = f.incoming() || h.hp < h.maxHp * 0.35;
    const tradeShield = d <= (e.attackRange || 175) + 120 && (h.hp < h.maxHp * 0.90 || f.foes.length >= 2);
    const chaseOrHeat = (d > 240 && d <= 750) || (heat >= 30 && heat < 50 && d <= 700 && f.ready('Q'));
    if ((urgent || (!nearOverheat && (tradeShield || chaseOrHeat))) && f.cast('W')) return;
  }
  if (f.ready('E') && d <= eReach - 15 && (d > qReach - 35 || heat < 50 || (nearOverheat && d > 320)) && f.shot('E', e)) return;
  if (f.ready('Q') && d <= qReach - 25 && (!nearOverheat || d <= 360 || !f.ready('E'))) {
    const pt = lead(3);
    const qAim = f.dist(f.here, pt) <= qReach ? pt : e.position;
    if (f.cast('Q', e, qAim, qReach)) return;
  }
  if (f.ready('E') && d <= eReach - 15 && f.shot('E', e)) return;
  if (f.aa(e)) return;
  if (e.attackRange < 300 && d < 260 && h.hp < h.maxHp * 0.65 && e.hp > e.maxHp * 0.30) {
    const kite = f.offset(e.position, f.here, 340);
    if (f.safe(kite) && f.ctx.nav.isWalkable(kite)) f.action.move = { mode: 'path_to', target: kite };
  }
  return flow(f, ['E', 'Q', 'W']);
};
