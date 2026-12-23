module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const r = f.primitive('R','P20');
    const clump = e && f.cluster(r?.radius || 280,f.reach('R'));
    if (clump && f.cast('R',undefined,clump)) return;
    if (e && (e.hp < e.maxHp*0.65 || f.ctx.allies.some(a => a.hp && f.dist(a.position,e.position) < 850)) && f.cast('R',e)) return;
    return flow(f,['E','W','Q']);
};