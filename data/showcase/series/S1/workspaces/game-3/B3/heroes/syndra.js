module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  if (!e) return;
  const kill = f.foes.find(t => t.hp > 0 && f.dist(f.here,t.position) <= f.reach('R') && f.executes('R',t));
  if (kill && f.ready('R') && f.cast('R',kill)) return;
  // A melee body inside 450 is pushed off before anything else is spent.
  const diver = f.foes.find(t => t.hp > 0 && (t.attackRange || 450) < 350 && f.dist(f.here,t.position) <= 450);
  if (diver && f.ready('E') && f.cast('E',diver,diver.position)) return;
  if (f.ready('Q') && f.dist(f.here,e.position) <= f.reach('Q') + 100 && f.shot('Q',e)) return;
  return flow(f,['W','E']);
};
