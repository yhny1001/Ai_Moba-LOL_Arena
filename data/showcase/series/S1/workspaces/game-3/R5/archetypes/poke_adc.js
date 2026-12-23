module.exports = (f,allowed) => {
  if (f.h.resourceType === 'ammo' && f.h.resource === 1) {
      const fourth = f.foes.filter(e => f.gapTo(e) <= f.h.stats.attackRange+43)
        .sort((a,b) => a.hp/a.maxHp-b.hp/b.maxHp)[0];
      if (f.aa(fourth)) return;
    }
    return f.sequence(f.enemy && f.dist(f.here,f.enemy.position) < 350 ? 'EWQR' : 'RQWE',allowed);
};
