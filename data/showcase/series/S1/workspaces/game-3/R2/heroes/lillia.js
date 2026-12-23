// Lillia: the ring's outer band is the damage, the seed is the setup, the sleep is the fight.
module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  const near = f.foes.filter(t => f.dist(f.here,t.position) <= 470);
  // Q is self-centred with a 485 ring: cast it whenever anything is inside, it is also the clear.
  if (near.length && f.ready('Q') && f.cast('Q',undefined,f.here,0,f.here)) return;
  if (!e) return;
  const d = f.dist(f.here,e.position);
  const friends = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(a.position,e.position) <= 1100).length;
  const dust = t => f.mark(t,/dream|dust|lillia|sleep/i) > 0;
  const marked = f.foes.filter(t => dust(t) && f.dist(f.here,t.position) <= 1550);
  // Never wake a sleeping carry alone: spend R when a group is dusted or allies can convert it.
  if (f.ready('R') && marked.length && (marked.length >= 2 || friends) &&
      f.cast('R',marked.sort((a,b) => a.hp/a.maxHp-b.hp/b.maxHp)[0],undefined,1550)) return;
  // W lands 12 ticks late: lead the walk, and only spend it on a slowed/clumped/committed target.
  if (f.ready('W') && d <= 500 && (friends || e.hp < e.maxHp*0.55 || f.cluster(250,500))) {
    const lead = {x:e.position.x+(e.velocity?.x || 0)*12,y:e.position.y+(e.velocity?.y || 0)*12};
    const aim = f.offset(f.here,lead,f.dist(f.here,lead));
    if (f.cast('W',undefined,aim,500)) return;
  }
  // The seed rolls forever: dust them from outside their engage range before walking in.
  if (f.ready('E') && d > 430 && d <= 1600 && f.shot('E',e)) return;
  if (f.aa(e)) return;
  // No dash in the kit: kite at the ring's edge instead of standing in melee range of a bruiser.
  if (d < 300 && (e.attackRange || 500) < 400 && h.hp < h.maxHp*0.85) {
    const away = f.offset(e.position,f.here,f.dist(e.position,f.here)+340);
    if (f.safe(away) && f.ctx.nav.isWalkable(away)) { f.action.move = {mode:'path_to',target:away}; return; }
  }
  return flow(f,['Q','W','E']);
};
