module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const side = h.seatId[0] === 'B' ? 'blue' : 'red';
  const empowered = (h.transformedUntil || 0) > f.tick || (h.skills.R.activeUntil || 0) > f.tick;
  if (e) {
    if (f.ready('R') && !empowered && d <= f.reach('Q') + 160 && h.hp > h.maxHp*0.34 &&
        (e.hp < e.maxHp*0.68 || f.foes.length >= 2 || d <= h.stats.attackRange + 180)) {
      if (f.cast('R')) return;
    }
    const closeFoes = f.foes.filter(t => t.hp > 0 && f.dist(t.position,f.here) <= 520).length;
    if (f.ready('E') && (h.hp < h.maxHp*0.55 || closeFoes >= 2 ||
        d <= h.stats.attackRange + 70 && h.hp < h.maxHp*0.72) &&
        !((h.shield || 0) > h.maxHp*0.10)) {
      if (f.cast('E', h)) return;
    }
    if (f.ready('W') && d <= f.reach('W') && f.safe(e.position) &&
        (d <= h.stats.attackRange + 180 || e.hp < e.maxHp*0.58 || h.hp < h.maxHp*0.55)) {
      if (f.shot('W', e)) return;
    }
    if (f.ready('Q') && d <= f.reach('Q') && f.safe(e.position) && f.shot('Q', e)) return;
    if (f.ready('Q') && d <= f.reach('Q') && e.hp < e.maxHp*0.50 && f.shot('Q', e)) return;
    if (f.aa(e)) return;
  }
  if (!e || d > h.stats.attackRange + 280) {
    const wave = f.sense.minions.filter(m => m.hp > 0 && m.side !== side && f.dist(f.here,m.position) <= f.reach('Q'));
    const cluster = wave.find(m => wave.filter(n => f.dist(n.position,m.position) <= 220).length >= 2);
    if (cluster && f.ready('Q') && h.mana > h.maxMana*0.55 && f.safe(cluster.position)) {
      if (f.ready('R') && !empowered && f.cast('R')) return;
      if (f.cast('Q', undefined, cluster.position)) return;
    }
  }
  return flow(f,['Q','W','E','R']);
};
