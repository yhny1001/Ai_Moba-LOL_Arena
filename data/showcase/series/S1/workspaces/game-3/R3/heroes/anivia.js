module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const side = h.seatId[0] === 'B' ? 'blue' : 'red';
  if (e && f.ready('W') && d <= 540 && (h.hp < h.maxHp*0.58 || e.attackRange < 350) && f.safe(e.position)) {
    const wall = f.offset(f.here,e.position,Math.max(180,Math.min(320,d-60)));
    if (f.ctx.nav.isWalkable(wall) && f.cast('W', undefined, wall)) return;
  }
  const laneWave = f.sense.minions.filter(m => m.hp > 0 && m.side !== side && f.dist(f.here,m.position) <= f.reach('Q'));
  const lowMinion = laneWave.filter(m => m.hp <= f.ctx.math.estimateDamage('E',m.id) && f.dist(f.here,m.position) <= f.reach('E'))
    .sort((a,b) => a.hp - b.hp)[0];
  if (lowMinion && f.ready('E') && h.mana > h.maxMana*0.38 && (!e || d > 520 || h.hp > h.maxHp*0.62)) {
    if (f.cast('E', lowMinion)) return;
  }
  if (!e || d > 560) {
    const cluster = laneWave.find(m => laneWave.filter(n => f.dist(n.position,m.position) <= 190).length >= 2);
    if (cluster && f.ready('Q') && h.mana > h.maxMana*0.50 && f.safe(cluster.position) &&
        f.cast('Q', undefined, cluster.position)) return;
    if (cluster && f.ready('R') && f.dist(f.here,cluster.position) <= f.reach('R') &&
        h.mana > h.maxMana*0.62 && f.safe(cluster.position) &&
        f.cast('R', undefined, cluster.position)) return;
  }
  if (e && f.recast('Q') && d <= f.reach('Q') + 220) {
    if (f.cast('Q', undefined, e.position, Infinity)) return;
  }
  if (e && f.ready('Q') && d <= f.reach('Q') && f.safe(e.position) && f.shot('Q', e)) return;
  if (e && f.ready('E') && d <= f.reach('E') &&
      (f.mark(e,/chill|frost|frozen|cold|anivia/i) > 0 || e.hp < e.maxHp*0.42)) {
    if (f.cast('E', e)) return;
  }
  if (e && f.ready('R') && d <= f.reach('R') &&
      (h.hp < h.maxHp*0.55 || e.hp < e.maxHp*0.62 || f.foes.length >= 2) && f.safe(e.position)) {
    if (f.cast('R', undefined, e.position)) return;
  }
  if (!e || d > f.reach('R') + 260) {
    const wave = f.sense.minions.filter(m => m.hp > 0 && m.side !== side && f.dist(f.here,m.position) <= f.reach('R'));
    const cluster = wave.find(m => wave.filter(n => f.dist(n.position,m.position) <= 300).length >= 2);
    if (cluster && f.ready('R') && h.mana > h.maxMana*0.55 && f.safe(cluster.position)) {
      if (f.cast('R', undefined, cluster.position)) return;
    }
  }
  if (e && f.aa(e)) return;
  return flow(f,['Q','E','W','R']);
};
