module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const ball = f.companion('orb')?.position || f.here;
    const around = radius => f.foes.filter(t => f.dist(ball,t.position) <= radius);
    const caught = around(f.primitive('R','P21')?.radius || 410);
    if ((caught.length >= 2 || caught.some(t => t.hp < t.maxHp*0.6 || t.airborneTicks > 0)) && f.cast('R',undefined,ball,0,ball)) return;
    if (around(f.reach('W') || 250).length && f.cast('W',undefined,ball,0,ball)) return;
    const center = e && f.cluster(320,f.reach('Q'));
    if (e && f.cast('Q',e,center || e.position)) return;
    if (f.ally) f.cast('E',f.ally);
};