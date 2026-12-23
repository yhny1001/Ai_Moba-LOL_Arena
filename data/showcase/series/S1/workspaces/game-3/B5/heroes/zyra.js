module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, ally = f.ally;
  if (!e && !ally) return;
  if (e) {
    const clump = f.cluster(480, f.reach('R'));
    if (clump && f.cast('R',undefined,clump)) return;
    const hookFoe = ['blitzcrank','thresh','nautilus','pyke','morgana','rakan'].includes(e.championId);
    const seedReady = (h.skills.W.charges ?? 1) > 0 && f.ready('W') && f.dist(f.here,e.position) <= 850;
    if (seedReady && (f.ready('Q') || f.ready('E'))) {
      const seed = f.offset(e.position, f.here, 80);
      if (f.safe(seed) && f.ctx.nav.isWalkable(seed) && f.cast('W',undefined,seed)) return;
    }
    if (ally && f.dist(e.position,ally.position) <= 600 && f.shot('E',e)) return;
    if (!hookFoe || !ally || ally.hp > ally.maxHp*0.7 || f.dist(e.position,ally.position) <= 550) {
      if (f.shot('E',e)) return;
    }
    if (f.cast('Q',e)) return;
  }
  if (ally && ally.hp < ally.maxHp*0.5) {
    const peeler = f.foes.find(t => f.dist(t.position,ally.position) <= 550);
    if (peeler && f.cast('E',peeler)) return;
  }
  return flow(f,['Q','E','W']);
};
