module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position), range=h.stats.attackRange;
  // Keep the axe as an escape tool when a diver enters our personal space.
  if ((d<340 || e.attackRange<400 && d<600 || !!f.incoming() && d<850) && f.ready('E') && f.shot('E',e)) return;
  // Draven's ultimate is a finish or a cross-map snipe, not an opening poke tax.
  const snipe=f.ready('R') && f.foes.filter(t => f.dist(f.here,t.position)<=f.reach('R') &&
    (f.executes('R',t) || t.hp<t.maxHp*0.16)).sort((a,b) => a.hp-b.hp)[0];
  if (snipe && f.shot('R',snipe)) return;
  if (f.aa(e)) return;
  // Spinning Axe is an attack reset: spend it in the cooldown immediately after an AA.
  if (h.attackCooldownTicks>0 && d<=range+80 && f.use('Q',e)) return;
  if (h.attackCooldownTicks>2 && d<=1000 && f.ready('W') &&
      f.cast('W',undefined,f.here,0,f.here,true)) return;
  if (h.attackCooldownTicks>4 && d<=f.reach('E') && f.shot('E',e)) return;
  if (h.attackCooldownTicks>6 && d>range+150 && e.hp<e.maxHp*0.32 && f.shot('R',e)) return;
};
