module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return flow(f,['Q','W','E','R']);
  const threatened = f.foes.filter(t => t.hp > 0 && f.dist(t.position,f.here) <= 520);
  const low = h.hp < h.maxHp*0.46;
  // 冰爪先出手, 等影子落点安全后再换位逃生, 而不是白白扔出一个爪子。
  if ((f.mem.escapeUntil > f.tick || low && threatened.length) && f.recast('E')) {
    const claw = f.companion('shadow');
    if (claw && f.dist(f.here,claw.position) > 160 && f.safe(claw.position) &&
        (low || f.foes.every(t => f.dist(claw.position,t.position) > f.dist(f.here,t.position)))) {
      if (f.cast('E', undefined, claw.position, Infinity)) { delete f.mem.escapeUntil; return; }
    }
  }
  const hardEngage = threatened.some(t => {
    const spec = f.ctx.tactics?.heroSpec?.(t.championId);
    const kit = spec?.kit || {};
    const control = ['Q','W','E','R'].some(slot => (kit[slot]?.primitives || []).some(p =>
      p.control || p.stunTicks || p.knockupTicks || p.rootTicks || p.tauntTicks || p.suppressTicks ||
      ['P07','P14','P20','P26'].includes(p.id) || (p.dashDistance || 0) > 0));
    const recent = (t.observedCasts || []).some(c => c.slot !== 'AA' && f.tick - c.tick <= 10);
    return control || recent || (t.attackRange || 0) < 350;
  });
  if (f.ready('R') && low && (threatened.length >= 2 || hardEngage || threatened.some(t => (t.observedCasts || []).some(c => c.slot !== 'AA' && f.tick - c.tick <= 8))) && f.cast('R', h)) return;
  if (low && threatened.length && !f.recast('E') && f.ready('E')) {
    let best, bestScore = -Infinity;
    const home = f.order.fountain || f.here;
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4, dx = Math.cos(angle), dy = Math.sin(angle);
      for (const radius of [400, 520, 640, 720]) {
        const point = { x: Math.round(f.here.x + radius * dx), y: Math.round(f.here.y + radius * dy) };
        if (point.x < 0 || point.x > 16000 || point.y < 0 || point.y > 16000) continue;
        if (!f.ctx.nav.isWalkable(point) || !f.safe(point)) continue;
        const nearest = f.foes.reduce((gap, foe) => Math.min(gap, f.dist(point, foe.position)), Infinity);
        const score = nearest - f.dist(point, home) * 0.35;
        if (score > bestScore) { bestScore = score; best = point; }
      }
    }
    if (best) {
      f.mem.escapeUntil = f.tick + 22;
      if (f.cast('E', undefined, best)) return;
    }
  }
  if (f.ready('R')) {
    const radius = f.primitive('R','P19')?.radius || 450;
    const cluster = f.cluster(radius, f.reach('R'));
    const clusterTargets = cluster ? f.foes.filter(t => t.hp > 0 && f.dist(t.position, cluster) <= radius && f.safe(t.position)) : [];
    const held = (e.airborneTicks || 0) > 0 || (e.polymorphedTicks || 0) > 0 || (e.suppressedTicks || 0) > 0;
    const direct = d <= f.reach('R') && f.safe(e.position) && (e.hp < e.maxHp*0.55 || f.executes('R', e) || held);
    const target = (clusterTargets.length ? clusterTargets.sort((a,b) => a.hp - b.hp)[0] : undefined) || (direct ? e : undefined);
    if (target && f.cast('R', target)) return;
  }
  const wRadius = f.primitive('W','P04')?.radius || f.reach('W') || 450;
  const wTarget = threatened.filter(t => f.dist(t.position,f.here) <= wRadius)
    .sort((a,b) => f.dist(a.position,f.here) - f.dist(b.position,f.here))[0];
  if (f.ready('W') && wTarget && h.hp > h.maxHp*0.35) {
    if (f.cast('W', wTarget, wTarget.position, wRadius)) return;
  }
  if (f.ready('Q') && d <= f.reach('Q') && f.shot('Q', e)) return;
  if (f.ready('E') && !f.recast('E') && d <= f.reach('E')) {
    if (f.safe(e.position) && (e.hp < e.maxHp*0.45 || f.executes('E', e))) {
      if (f.cast('E', e)) return;
    }
  }
  if (f.aa(e)) return;
  return flow(f, low ? ['W','Q','R','E'] : ['Q','W','E','R']);
};
