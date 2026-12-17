module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const undying = h.transformedUntil > f.tick;
  const undyingEnding = undying && h.transformedUntil - f.tick <= 16;
  if (f.ready('Q') && ((undyingEnding && h.hp < h.maxHp*0.42) || (!undying && !f.ready('R') && h.hp < h.maxHp*0.38)) && f.cast('Q')) return;
  if (!e) return;
  const nearDanger = f.foes.some(t => f.dist(f.here,t.position) <= 780) || f.incoming();
  const execFoe = f.foes.some(t => f.dist(f.here,t.position) <= 680 && ['garen','darius','cho_gath','urgot','veigar','pyke','evelynn'].includes(t.championId));
  const rThresh = execFoe || f.foes.length >= 2 ? 0.42 : 0.34;
  if (f.ready('R') && !undying && nearDanger && (h.hp + h.shield < h.maxHp*rThresh || h.hp < 340) && f.cast('R')) return;
  if (undyingEnding && h.hp < h.maxHp*0.26 && f.ready('E') && e.hp > e.maxHp*0.25) {
    const away = f.offset(e.position, f.here, f.dist(e.position, f.here) + 520);
    if (f.safe(away) && f.ctx.nav.isWalkable(away) && f.cast('E', undefined, away, 660)) return;
  }
  if (f.ready('W') && d <= Math.min(f.reach('W') || 650, 680) && (d > h.stats.attackRange + 45 || f.foes.length >= 2 || h.hp < h.maxHp*0.90) && f.cast('W',e)) return;
  if (f.ready('E') && !undyingEnding && d > h.stats.attackRange + 65 && d <= 650 && (h.hp >= h.maxHp*0.52 || undying || f.executes('E',e)) && f.use('E',e)) return;
  if (f.aa(e)) return;
  if (f.ready('E') && !undyingEnding && (h.attackCooldownTicks > 0 || f.executes('E',e)) && f.use('E',e)) return;
};
