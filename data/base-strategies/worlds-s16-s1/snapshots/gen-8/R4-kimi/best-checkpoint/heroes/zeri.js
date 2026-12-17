module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position), range=h.stats.attackRange;
  const diver=e.attackRange<400 || e.championId==='tristana';
  const panic=d<330 || diver && d<540 && h.hp<h.maxHp*0.62;
  // Spark Surge stays a disengage. Burning it in the generic Q-R-E-W rotation
  // left Zeri with no answer to the second engage.
  if (panic && f.ready('E')) {
    const dash=f.primitive('E','P07')?.dashDistance || 450;
    const landing=f.offset(f.here,e.position,-dash);
    if (f.safe(landing) && f.ctx.nav.isWalkable(landing) &&
        f.cast('E',undefined,landing,dash+1,f.here,true)) return;
  }
  const backed=f.ctx.allies.some(a => a.hp && f.dist(a.position,e.position)<=900);
  if (f.ready('R') && d<=f.reach('R') &&
      (f.foes.filter(t => f.dist(t.position,e.position)<=650).length>=2 ||
        backed && e.hp<e.maxHp*0.62) && f.cast('R',e,e.position,f.reach('R'))) return;
  if (f.aa(e)) return;
  // Burst Fire fills AA downtime and extends pressure beyond normal AA reach.
  if ((h.attackCooldownTicks>0 || d>range+43) && f.shot('Q',e)) return;
  if (h.attackCooldownTicks>6 && d>range && f.shot('W',e)) return;
};
