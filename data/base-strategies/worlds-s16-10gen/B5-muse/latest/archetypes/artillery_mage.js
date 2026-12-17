module.exports = (f,allowed) => {
  if (f.enemy && f.dist(f.here,f.enemy.position) > 1300 && (!allowed || allowed.includes('R')) && f.use('R')) return;
    return f.sequence(['Q','E','R','W'],allowed);
};