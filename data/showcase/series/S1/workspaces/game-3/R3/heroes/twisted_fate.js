module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const side = h.seatId[0] === 'B' ? 'blue' : 'red';
  if (!e || d > h.stats.attackRange+260) {
    const wave = f.sense.minions.filter(m => m.hp > 0 && m.side !== side && f.dist(f.here,m.position) <= f.reach('Q'));
    const cluster = wave.find(m => wave.filter(n => f.dist(n.position,m.position) <= 220).length >= 2);
    if (cluster && f.ready('Q') && h.mana > h.maxMana*0.55 && f.safe(cluster.position)) {
      if (f.cast('Q', undefined, cluster.position)) return;
    }
  }
  if (!e) return flow(f,['Q','W','E','R']);
  const range = h.stats.attackRange;
  // Card first when the target is already in auto range, so the empowered AA lands before Q's travel time.
  if (f.ready('W') && d <= range + 100 && f.safe(e.position) &&
      (h.attackCooldownTicks || e.hp < e.maxHp*0.56 || e.attackRange < 350)) {
    if (f.use('W', e)) return;
  }
  if (f.ready('Q') && d <= f.reach('Q') && f.shot('Q', e)) return;
  if (f.aa(e)) return;
  return flow(f,['Q','W']);
};
