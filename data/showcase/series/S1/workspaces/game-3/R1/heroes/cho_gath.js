module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  const d = e && e.hp > 0 ? f.dist(f.here,e.position) : Infinity;
  const feast = f.primitive('R','P04');
  if (feast && f.ready('R') && d <= f.reach('R') &&
      (e.hp < e.maxHp*0.14 || e.hp <= 220 + h.level*85) && f.cast('R',e)) return;
  const scream = f.primitive('W','P06');
  if (scream && f.ready('W') && d <= f.reach('W') && f.cast('W',e)) return;
  const rupture = f.primitive('Q','P04');
  if (rupture && f.ready('Q') && d <= f.reach('Q') &&
      (e.rootedTicks > 0 || e.stunnedTicks > 0 || e.airborneTicks > 0 || e.buffs?.some(b => /slow/i.test(b.kind)) || d <= 260) && f.cast('Q',e)) return;
  if (f.aa(e)) return;
  return flow(f,['E','W','Q']);
};
