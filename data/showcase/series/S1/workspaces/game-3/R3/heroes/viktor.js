module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const side = h.seatId[0] === 'B' ? 'blue' : 'red';
  if (!e || d > h.stats.attackRange + 380) {
    const wave = f.sense.minions.filter(m => m.hp > 0 && m.side !== side && f.dist(f.here,m.position) <= f.reach('E'));
    const cluster = wave.find(m => wave.filter(n => f.dist(n.position,m.position) <= 170).length >= 2);
    if (cluster && f.ready('E') && h.mana > h.maxMana*0.42 && f.safe(cluster.position) &&
        f.cast('E', undefined, cluster.position)) return;
    if (cluster && f.ready('Q') && h.mana > h.maxMana*0.50 && f.cast('Q', cluster)) return;
    if (!e) return flow(f, ['E','Q','W','R']);
  }
  if (f.ready('Q') && d <= f.reach('Q')) {
    if (f.cast('Q', e)) return;
  }
  if (f.ready('E') && d <= f.reach('E')) {
    if (f.shot('E', e)) return;
  }
  if (f.ready('W') && d <= f.reach('W')) {
    if (f.cast('W', undefined, e.position)) return;
  }
  if (f.ready('R')) {
    const cluster = f.cluster(f.primitive('R','P04')?.radius || 300, f.reach('R'));
    if (cluster && f.cast('R', undefined, cluster)) return;
    if (d <= f.reach('R') && (e.hp < e.maxHp*0.5 || f.foes.length >= 2)) {
      if (f.cast('R', undefined, e.position)) return;
    }
  }
  return flow(f, ['E','Q','W']);
};