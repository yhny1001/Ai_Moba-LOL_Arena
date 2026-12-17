module.exports = f => {
  const e = f.enemy;
  if (!e) return;
  const gap = f.dist(f.here,e.position);
  if (f.shot('Q',e) || f.shot('W',e) || f.aa(e)) return;
  if (gap > f.h.stats.attackRange && (f.executes('R',e) || f.cluster(155,1500))) f.shot('R',e);
};