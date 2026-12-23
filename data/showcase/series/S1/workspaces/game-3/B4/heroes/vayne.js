module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const slam = f.primitive('E','P25');
    const pin = slam && f.ready('E') && f.foes.find(t => f.dist(f.here,t.position) <= f.reach('E') && f.wallBehind(t,slam));
    if (pin && f.cast('E',pin)) return;
    if (!e) return;
    const silver = f.primitive('W','P22');
    const prey = f.foes.find(t => f.mark(t,/silver|vayne.*w/i,silver?.markId) >= 2 && f.dist(f.here,t.position) <= h.stats.attackRange+43) || e;
    const length = f.primitive('Q','P07')?.dashDistance || 300;
    const safeRoll = p => f.safe(p) && f.ctx.nav.isWalkable(p) && f.foes.every(t =>
      f.dist(p,t.position) >= Math.min(f.dist(f.here,t.position),Math.max(365,(t.attackRange || 450)+43)));
    if (f.dist(f.here,prey.position) <= h.stats.attackRange+43 && !(h.transformedUntil > f.tick) &&
        (f.foes.filter(t => f.dist(f.here,t.position)<=850).length >= 2 || h.hp < h.maxHp*0.55))
      f.cast('R',undefined,undefined,0,f.here,true);
    if (slam && f.ready('E') && f.ready('Q') && d <= f.reach('E')+length) {
      // Look for a nearby wall before spending Tumble or starting an attack windup.
      for (const [dx,dy] of [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]]) {
        const ray = {x:prey.position.x+dx,y:prey.position.y+dy};
        const wall = f.offset(prey.position,ray,slam.knockbackDistance);
        if (f.ctx.nav.isWalkable(wall)) continue;
        const flank = f.offset(prey.position,ray,50-f.reach('E'));
        const land = f.offset(f.here,flank,Math.min(length,f.dist(f.here,flank)));
        if (f.dist(land,prey.position) <= f.reach('E') && safeRoll(land) &&
            f.wallBehind(prey,slam,land) && f.cast('Q',undefined,land,length+1,f.here,true)) return;
      }
    }
    if (f.aa(prey)) return;
    if (h.attackCooldownTicks && f.ready('Q') && d <= h.stats.attackRange+200) {
      const side = {x:f.here.x-(prey.position.y-f.here.y),y:f.here.y+(prey.position.x-f.here.x)};
      const landings = [length,-length].map(n => f.offset(f.here,side,n)).filter(p => safeRoll(p) && f.dist(p,prey.position)<=h.stats.attackRange+43);
      const setup = slam && f.ready('E') && landings.find(p => f.dist(p,prey.position) <= f.reach('E') && f.wallBehind(prey,slam,p));
      const landing = setup || landings[0];
      if (landing && f.cast('Q',undefined,landing,length+1,f.here,true)) return;
    }
    if (!(h.transformedUntil > f.tick) && d < 650) f.cast('R');
};