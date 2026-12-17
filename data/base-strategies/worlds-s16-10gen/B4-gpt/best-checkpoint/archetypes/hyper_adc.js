module.exports = (f,allowed) => {
  const mark = f.kit.passive.effect.primitive;
    const prey = f.foes.find(e => f.mark(e,/silver|plasma|bolt/i,mark?.markId) >= (mark?.maxStacks || 3)-1 &&
      f.dist(f.here,e.position) <= f.h.stats.attackRange+43 && (!f.enemy || e.id === f.enemy.id || f.dist(f.here,f.enemy.position) > f.h.stats.attackRange+43));
    if (f.aa(prey || f.enemy)) return;
    return f.sequence(['Q','R','E','W'],allowed,prey || f.enemy) || f.aa(prey || f.enemy);
};