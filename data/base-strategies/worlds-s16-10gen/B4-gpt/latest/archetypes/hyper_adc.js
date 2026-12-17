module.exports = (f, allowed) => {
  const target = f.enemy;
  if (!target) return;
  if (f.h.championId === 'sivir' && (!allowed || allowed.includes('E')) && f.ready('E') && f.use('E', target)) return;
  if (f.aa(target)) return;
  return f.sequence(['Q','W','E','R'], allowed, target);
};