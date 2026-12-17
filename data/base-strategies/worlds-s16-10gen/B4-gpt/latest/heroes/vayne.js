module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const slam = f.primitive('E','P25');
    const pin = slam && f.ready('E') && f.foes.find(t => f.dist(f.here,t.position) <= f.reach('E') && f.wallBehind(t,slam));
    if (pin && f.cast('E',pin)) return;
    if (!e) return;
    const silver = f.primitive('W','P22');
    const prey = f.mark(e,/silver|vayne.*w/i,silver?.markId) ? e : f.foes.find(t => f.mark(t,/silver|vayne.*w/i,silver?.markId) >= 2 && f.dist(f.here,t.position) <= h.stats.attackRange+43) || e;
    if (d <= h.stats.attackRange+120 && !(h.transformedUntil > f.tick)) f.cast('R',undefined,undefined,0,f.here,true);
    if (f.aa(prey)) return;
    const length = f.primitive('Q','P07')?.dashDistance || 300;
    if (slam && f.ready('E') && f.ready('Q') && d <= f.reach('E')+length) {
      // Look for a nearby wall before spending Tumble or starting an attack windup.
      for (const [dx,dy] of [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]]) {
        const ray = {x:prey.position.x+dx,y:prey.position.y+dy};
        const wall = f.offset(prey.position,ray,slam.knockbackDistance);
        if (f.ctx.nav.isWalkable(wall)) continue;
        const flank = f.offset(prey.position,ray,50-f.reach('E'));
        const land = f.offset(f.here,flank,Math.min(length,f.dist(f.here,flank)));
        if (f.dist(land,prey.position) <= f.reach('E') && f.safe(land) && f.ctx.nav.isWalkable(land) &&
            f.wallBehind(prey,slam,land) && f.cast('Q',undefined,land,length+1,f.here,true)) return;
      }
    }
    if (h.attackCooldownTicks && f.ready('Q') && d <= h.stats.attackRange+200) {
      const side = {x:f.here.x-(prey.position.y-f.here.y),y:f.here.y+(prey.position.x-f.here.x)};
      const landings = [length,-length].map(n => f.offset(f.here,side,n)).filter(p => f.safe(p) && f.ctx.nav.isWalkable(p));
      const setup = slam && f.ready('E') && landings.find(p => f.dist(p,prey.position) <= f.reach('E') && f.wallBehind(prey,slam,p));
      const landing = setup || landings.filter(p => f.dist(p,prey.position) <= h.stats.attackRange+35 && f.ctx.nav.isWalkable(p)).sort((a,b) => f.dist(b,prey.position)-f.dist(a,prey.position))[0];
      if (landing && f.cast('Q',undefined,landing,length+1,f.here,true)) return;
    }
    if (d > h.stats.attackRange+43 && e.hp < e.maxHp*0.4 && f.ctx.allies.some(a => a.hp > 0 && f.dist(a.position,e.position) <= (a.stats.attackRange || 450)+350)) {
      const land = f.offset(f.here,e.position,Math.min(length,d-h.stats.attackRange+15));
      if (f.dist(land,e.position) <= h.stats.attackRange+43 && f.safe(land)) f.cast('Q',undefined,land,length+1);
    }
};