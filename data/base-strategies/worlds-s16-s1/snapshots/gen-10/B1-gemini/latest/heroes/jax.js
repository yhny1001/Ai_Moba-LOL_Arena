module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const range = h.stats.attackRange;
  if (f.recast('E')) {
    const rem = (h.skills.E.recastUntil || 0) - f.tick;
    const inStun = f.foes.some(t => f.dist(f.here,t.position) <= 295);
    const stunHits = f.foes.filter(t => f.dist(f.here,t.position) <= 295).length;
    const movingAway = e.velocity && ((e.position.x - f.here.x) * e.velocity.x + (e.position.y - f.here.y) * e.velocity.y) > 0;
    const escaping = movingAway && d >= 200 && d <= 295;
    if (inStun && (rem <= 10 || escaping || stunHits >= 2 || e.hp < e.maxHp*0.38) && f.cast('E',undefined,f.here,Infinity)) return;
  }
  const alliesAt = 1 + f.ctx.allies.filter(a => a.hp > 0 && f.dist(a.position, e.position) <= 1050).length;
  const foesAt = f.foes.filter(t => f.dist(t.position, e.position) <= 1050).length;
  if (f.ready('R') && !(h.transformedUntil > f.tick) && d <= 375 &&
      (h.hp < h.maxHp*0.82 || (f.foes.length >= 2 && h.hp < h.maxHp*0.90) || e.hp < e.maxHp*0.78) && f.cast('R')) return;
  const eUp = f.recast('E') || f.ready('E');
  const evenFight = alliesAt >= foesAt;
  const execJugg = ['darius','garen','sett','mordekaiser','urgot'].includes(e.championId);
  const safeJump = f.executes('Q',e) || (evenFight && (eUp ? h.hp >= h.maxHp*(execJugg ? 0.48 : 0.36) : h.hp >= h.maxHp*(execJugg ? 0.72 : 0.64) || e.hp < e.maxHp*0.34));
  if (f.ready('E') && !f.recast('E') && (d <= 360 || (d <= 680 && f.ready('Q') && safeJump)) && f.cast('E')) return;
  if (f.ready('Q') && safeJump && d <= 700 && (d > range + 68 || f.executes('Q',e) || f.recast('E') && d > 245) && f.cast('Q',e)) return;
  if (f.aa(e)) return;
  if (f.ready('W') && !(h.blindedTicks > 0) && h.attackCooldownTicks > 0 && !h.attackWindupTicks && d <= range + 80 &&
      f.cast('W',e,e.position,range + 80,f.here,true)) return;
  if (f.ready('Q') && safeJump && d <= 700 && d > range + 40 && f.cast('Q',e)) return;
  if (!eUp && (e.attackRange || 175) < 300 && h.attackCooldownTicks > 0 && d < 320 && h.hp < h.maxHp*0.60 && e.hp > e.maxHp*0.36 && !(h.transformedUntil > f.tick && h.hp > h.maxHp*0.46)) {
    const kite = f.offset(e.position, f.here, 390);
    if (f.safe(kite) && f.ctx.nav.isWalkable(kite)) f.action.move = {mode:'path_to', target:kite};
  }
};