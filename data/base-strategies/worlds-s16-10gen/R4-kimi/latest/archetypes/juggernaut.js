module.exports = (f,allowed) => {
  if (f.h.resourceType === 'fury' && f.h.resource >= f.h.maxResource/2 && f.enemy &&
      f.dist(f.here,f.enemy.position) <= f.h.stats.attackRange+100 && (!allowed || allowed.includes('W')) && f.use('W')) return;
    return f.sequence(['R','W','E','Q'],allowed);
};