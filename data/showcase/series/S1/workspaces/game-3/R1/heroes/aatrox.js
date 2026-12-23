module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
    if (!h.skills.Q.stage && !(h.transformedUntil > f.tick) && d < 750 &&
        (d <= 500 || f.cluster(450,800) || h.hp < h.maxHp*0.65) && f.cast('R')) return;
    const stage = f.stage('Q');
    if (stage && f.ready('Q')) {
      const zone = stage.sweetSpot?.geometry || stage.geometry;
      const ideal = zone.forwardOffset ?? ((zone.innerRadius + zone.radius)/2 || (zone.range || zone.radius)*0.8);
      const desired = f.offset(e.position,f.here,ideal);
      const dash = f.primitive('E','P07')?.dashDistance || 300;
      if (d <= f.reach('Q') + dash && Math.abs(d-ideal) > 65 && f.safe(desired)) {
        const landing = f.offset(f.here,desired,Math.min(dash,f.dist(f.here,desired)));
        if (f.ctx.nav.isWalkable(landing)) f.cast('E',undefined,landing,dash+1,f.here,true);
        f.action.move = {mode:'path_to',target:desired};
      }
      if (f.cast('Q',e,e.position,f.reach('Q')+(f.action.instantCast ? dash : 0))) return;
    }
    return flow(f,['W','Q']);
};