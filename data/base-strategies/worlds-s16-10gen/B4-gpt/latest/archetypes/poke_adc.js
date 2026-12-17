module.exports = (f, allowed) => {
  const target = f.enemy;
  if (!target) return;
  if (f.aa(target)) return;
  return f.sequence(['Q','W','R','E'], allowed, target);
};