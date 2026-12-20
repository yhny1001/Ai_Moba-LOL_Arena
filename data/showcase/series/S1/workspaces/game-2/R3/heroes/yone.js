module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const eActive = h.skills.E.recastUntil > f.tick;
  if (eActive && f.mem.EOrigin) {
    const originSafe = f.safe(f.mem.EOrigin);
    const expire = h.skills.E.recastUntil - f.tick;
    const enemyNear = e && f.dist(f.here,e.position) <= 720;
    const lethal = e && (f.executes('Q',e) || f.executes('W',e) || f.executes('R',e));
    if (originSafe && (h.hp < h.maxHp*0.52 || expire <= 28 || (!enemyNear && !lethal))) {
      if (f.cast('E', undefined, f.mem.EOrigin, Infinity)) return;
    }
  }
  if (e && f.ready('W') && d <= f.reach('W') &&
      (h.hp < h.maxHp*0.78 || e.hp < e.maxHp*0.58 || d <= h.stats.attackRange+90)) {
    if (f.cast('W', e)) return;
  }
  if (e && f.ready('R') && d <= f.reach('R') && f.safe(e.position)) {
    const cluster = f.cluster(f.primitive('R','P20')?.radius || 300, f.reach('R'));
    const kill = f.executes('R', e) ||
      (e.hp < e.maxHp*0.48 && h.hp > e.hp*1.12 && h.hp > h.maxHp*0.52) ||
      cluster && f.foes.filter(t => t.hp > 0 && f.dist(t.position,cluster) <= 300).length >= 2;
    if (kill) {
      if (f.use ? f.use('R', e) : f.cast('R', e)) return;
    }
  }
  if (e) {
    if (h.skills.Q.stage === 2 && f.shot('Q', e)) return;
    if (f.shot('Q', e)) return;
  }
  if (e && d > h.stats.attackRange+43 && d < f.reach('E') && f.ready('E') &&
      h.skills.E.recastUntil <= f.tick && f.safe(f.here) && f.safe(e.position) &&
      h.hp > h.maxHp*0.66 &&
      (e.hp < e.maxHp*0.52 || f.executes('R', e) || h.hp > e.hp*1.20 ||
        f.foes.length >= 2 && e.hp < e.maxHp*0.66)) {
    f.mem.EOrigin = {x: f.here.x, y: f.here.y};
    if (f.cast('E', e)) return;
  }
  if (e && f.aa(e)) return;
  return flow(f, ['Q','W']);
};