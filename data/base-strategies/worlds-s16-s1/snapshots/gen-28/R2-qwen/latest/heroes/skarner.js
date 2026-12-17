module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const pull = f.primitive('R','P21');
  const reachR = pull?.radius || 625;
  // Suppression is 1.5s of free damage: only spend it with allies in range to convert it.
  const prey = f.foes.filter(t => f.dist(f.here,t.position) <= reachR &&
      f.ctx.allies.some(a => a.hp && f.dist(a.position,t.position) <= 950))
    .sort((a,b) => a.hp/a.maxHp - b.hp/b.maxHp)[0];
  if (prey && f.cast('R',undefined,f.here,reachR,f.here)) return;
  const charge = f.primitive('E','P20');
  // Ram from max range so the carry-through reaches a wall, and never dive under an uncovered turret.
  // G1 6/8/9: a 1700-range unstoppable charge carries me past the whole enemy team and the wall
  // stun lands on nobody. Ram a lone body, or with an escort that can convert it.
  const escort = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(a.position,e.position) <= 1100).length;
  const collapse = f.foes.filter(t => f.dist(e.position,t.position) <= 800).length;
  if (charge && f.ready('E') && d >= 260 && d <= f.reach('E') && f.safe(e.position) &&
      h.hp > h.maxHp*0.45 && (collapse <= 1 || escort >= collapse) &&
      (f.wallBehind(e,charge) || d > h.stats.attackRange+120) && f.cast('E',e,e.position)) return;
  if (f.ready('W') && d <= (f.primitive('W','P06')?.range || 700) &&
      (h.hp < h.maxHp*0.85 || d <= 450) && f.cast('W',e,f.here)) return;
  if (f.aa(e)) return;
  // Boulder is an auto-reset with three empowered hits: weave it between autos, not before them.
  if (h.attackCooldownTicks && d <= h.stats.attackRange+60 &&
      f.cast('Q',undefined,f.here,h.stats.attackRange+80,f.here,true)) return;
  return flow(f,['E','W','Q']);
};
