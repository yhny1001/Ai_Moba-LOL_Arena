module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  if (!e) { if (f.ally && f.cast('E',f.ally)) return; return; }
  if (f.shot('Q',e)) return;
  if (f.ready('W')) {
    const c = f.cluster(275,900);
    const target = c || (h.skills.Q.cooldownTicks > 0 ? e.position : undefined);
    if (target && f.cast('W',undefined,target)) return;
  }
  if (f.ally && f.cast('E',f.ally)) return;
  if (f.ready('R')) {
    const inR = f.foes.filter(t => f.dist(f.here,t.position) <= 625);
    if ((inR.length >= 2 || inR.some(t => t.hp < t.maxHp*0.6)) && f.cast('R')) return;
  }
  return flow(f,[]);
};
