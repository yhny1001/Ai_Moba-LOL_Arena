module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  if (!e) return;
  const d = f.dist(f.here,e.position), range = h.stats.attackRange;
  if (!(h.transformedUntil > f.tick) && d <= range+240 && f.cast('W')) return;
  if (f.aa(e)) return;
  // Artillery is for pokes and finishes; preserve enough mana for W and disengage.
  if (d > range-40 && h.mana > h.maxMana*0.35 && (e.hp < e.maxHp*0.55 || d > range+120) && f.shot('R',e)) return;
  if (d <= f.reach('Q') && f.shot('Q',e)) return;
  if (d <= f.reach('E') && f.shot('E',e)) return;
  return flow(f,['W','Q','E']);
};