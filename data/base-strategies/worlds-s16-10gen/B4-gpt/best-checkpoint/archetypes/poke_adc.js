module.exports = (f,allowed) => {
  if (f.h.resourceType === 'ammo' && f.h.resource === 1) {
      const fourth = f.foes.filter(e => f.dist(f.here,e.position) <= f.h.stats.attackRange+43)
        .sort((a,b) => a.hp/a.maxHp-b.hp/b.maxHp)[0];
      if (f.aa(fourth)) return;
    }
    if (f.aa(f.enemy)) return;
    return f.sequence(f.enemy && f.dist(f.here,f.enemy.position) < 350 ? ['E','W','Q','R'] : ['R','Q','W','E'],allowed);
};