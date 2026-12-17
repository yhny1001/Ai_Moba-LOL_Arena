module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  if (!e) return;
  const d = f.dist(f.here,e.position), range = h.stats.attackRange;
  const feathers = (f.sense.companions || []).filter(c => c.owner === h.seatId &&
    (c.expiresTick === undefined || c.expiresTick > f.tick));
  const lined = feathers.filter(c => f.dist(c.position,e.position) <= 500).length;
  if ((lined >= 3 || lined >= 1 && e.hp < e.maxHp*0.3) && f.cast('E',e,e.position,f.reach('E'))) return;
  if ((f.incoming() || h.hp < h.maxHp*0.35 && d < 600) && f.cast('R',e,e.position,f.reach('R'))) return;
  if (d <= range+100 && f.cast('W')) return;
  if (f.aa(e)) return;
  if (f.shot('Q',e)) return;
  return flow(f,['Q','W','E']);
};