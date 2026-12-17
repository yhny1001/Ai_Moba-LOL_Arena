module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const range = h.stats.attackRange;
  const nearFoe = e || f.foes.slice().sort((a,b) => f.dist(f.here,a.position) - f.dist(f.here,b.position))[0];
  const nd = nearFoe ? f.dist(f.here,nearFoe.position) : Infinity;
  const execThreat = f.foes.some(t => f.dist(f.here,t.position) <= 680 &&
    ['garen','darius','cho_gath','urgot','veigar','pyke','evelynn'].includes(t.championId));
  // Hold Maximum Dosage until real combat damage, and fire even under hold/disengage so Mundo never dies with R up.
  if (f.ready('R') && !(h.transformedUntil > f.tick) && nd <= 760 &&
      (h.hp < h.maxHp * (execThreat ? 0.62 : 0.56) || (f.foes.length >= 2 && h.hp < h.maxHp * 0.68)) && f.cast('R')) return;
  if (!e) {
    if (nearFoe && f.ready('W') && nd <= 320 && h.hp < h.maxHp * 0.72 && f.cast('W')) return;
    if (nearFoe && f.ready('Q') && nd <= 960 && f.shot('Q', nearFoe)) return;
    return;
  }
  if (f.ready('Q') && d <= 960 && f.shot('Q', e)) return;
  if (f.ready('W') && d <= 320 && (h.hp < h.maxHp * 0.88 || f.foes.length >= 2 || e.hp < e.maxHp * 0.55) && f.cast('W')) return;
  if (f.aa(e)) return;
  if (f.ready('E') && !(h.blindedTicks > 0) && h.attackCooldownTicks > 0 && !h.attackWindupTicks && d <= range + 80 &&
      f.cast('E', e, e.position, range + 80, f.here, true)) return;
};
