module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const stacks = t => f.mark(t,/organic|decon/i,'organic_deconstruction');
  const diver = f.foes.find(t => t.hp > 0 && (t.attackRange || 450) < 350 && f.dist(f.here,t.position) <= 420);
  if (diver && h.hp < h.maxHp*0.55 && !f.action.cast && !f.action.instantCast) {
    const exit = f.offset(f.here,diver.position,-Math.max(280,f.reach('Q')*0.5));
    if (f.safe(exit) && f.ctx.nav.isWalkable(exit)) f.action.move = {mode:'path_to',target:exit};
  }
  if (f.ready('E') && d <= f.reach('E') && f.safe(e.position) &&
      (stacks(e) >= 1 || !!f.cluster(225,f.reach('E')) || e.hp < e.maxHp*0.62)) {
    if (f.cast('E',e,e.position)) return;
  }
  if (!diver && f.ready('R') && d <= f.reach('R') &&
      (stacks(e) >= 2 || f.executes('R',e) || e.hp < e.maxHp*0.52 || !!f.cluster(220,f.reach('R')))) {
    if (f.shot('R',e)) return;
  }
  if (f.ready('W') && d <= f.reach('W') &&
      (stacks(e) >= 1 || !!f.cluster(170,f.reach('W')) || e.hp < e.maxHp*0.66)) {
    if (f.cast('W',e,e.position)) return;
  }
  if (f.shot('Q',e)) return;
  if (f.aa(e)) return;
  return flow(f,['W','Q','R']);
};
