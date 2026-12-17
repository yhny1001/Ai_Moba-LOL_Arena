module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return flow(f,['Q','W','E','R']);
  const threatened = f.foes.filter(t => t.hp > 0 && f.dist(t.position,f.here) <= 520);
  const low = h.hp < h.maxHp*0.46;
  // 冰爪先出手, 等影子落点安全后再换位逃生, 而不是白白扔出一个爪子。
  if (f.mem.escapeUntil > f.tick && f.recast('E')) {
    const claw = f.companion('shadow');
    if (claw && f.dist(f.here,claw.position) > 160 && f.safe(claw.position) &&
        (low || f.foes.every(t => f.dist(claw.position,t.position) > f.dist(f.here,t.position)))) {
      if (f.cast('E', undefined, claw.position, Infinity)) { delete f.mem.escapeUntil; return; }
    }
  }
  const hardEngage = threatened.some(t => ['galio','malphite','sion','ornn','gragas','sejuani','rell','nautilus','leona'].includes(t.championId) && f.dist(t.position,f.here) <= 650);
  if (f.ready('R') && low && (threatened.length >= 2 || hardEngage) && f.cast('R', h)) return;
  if (f.ready('R') && d <= f.reach('R') && f.safe(e.position)) {
    const cluster = f.cluster(f.primitive('R','P19')?.radius || 450, f.reach('R'));
    const held = (e.airborneTicks || 0) > 0 || (e.polymorphedTicks || 0) > 0 || (e.suppressedTicks || 0) > 0;
    if ((e.hp < e.maxHp*0.55 || f.executes('R', e) || cluster || held) && f.cast('R', e)) return;
  }
  if (f.ready('W') && (d <= 450 || threatened.length) && h.hp > h.maxHp*0.35) {
    if (f.cast('W', e, e.position, 450)) return;
  }
  if (f.ready('Q') && d <= f.reach('Q') && f.shot('Q', e)) return;
  if (f.ready('E') && d <= f.reach('E')) {
    if (low && threatened.length && h.hp < h.maxHp*0.38) {
      const away = f.offset(f.here, e.position, -Math.min(f.reach('E'), 720));
      if (f.safe(away) && f.ctx.nav.isWalkable(away)) {
        f.mem.escapeUntil = f.tick + 22;
        if (f.cast('E', undefined, away)) return;
      }
    } else if (f.safe(e.position) && (e.hp < e.maxHp*0.45 || f.executes('E', e))) {
      if (f.cast('E', e)) return;
    }
  }
  if (f.aa(e)) return;
  return flow(f, low ? ['W','Q','R','E'] : ['Q','W','E','R']);
};
