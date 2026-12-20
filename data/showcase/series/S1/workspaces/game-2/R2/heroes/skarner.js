// Skarner: suppression is 1.5s of free damage, the ram only pays when stone is behind the target.
module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const pull = f.primitive('R','P21');
  const reachR = pull?.radius || 625;
  // Suppression only with allies in range to convert it. P21 is direction-targeted with center:'self':
  // aim the tail at the prey, not at my own feet (degenerate direction = wasted 15-tick windup).
  const prey = f.foes.filter(t => f.dist(f.here,t.position) <= reachR &&
      f.ctx.allies.some(a => a.hp && f.dist(a.position,t.position) <= 950))
    .sort((a,b) => a.hp/a.maxHp - b.hp/b.maxHp || (a.id < b.id ? -1 : 1))[0];
  if (prey && f.cast('R',undefined,prey.position,reachR,f.here)) return;
  const charge = f.primitive('E','P20');
  // A 1700-range unstoppable charge carries me past the whole team: ram a lone body or with an escort.
  const escort = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(a.position,e.position) <= 1100).length;
  const collapse = f.foes.filter(t => f.dist(e.position,t.position) <= 800).length;
  if (charge && f.ready('E') && d >= 260 && d <= f.reach('E') && f.safe(e.position) &&
      h.hp > h.maxHp*0.45 && (collapse <= 1 || escort >= collapse) &&
      (f.wallBehind(e,charge) || d > h.stats.attackRange+120) && f.cast('E',e,e.position)) return;
  // W is targeting:'self' (P06, 360deg, range 700): never hand it an enemy unit id.
  if (f.ready('W') && d <= (f.primitive('W','P06')?.range || 700) &&
      (h.hp < h.maxHp*0.85 || d <= 450) && f.cast('W',undefined,f.here,f.primitive('W','P06')?.range || 700,f.here)) return;
  if (f.aa(e)) return;
  // Boulder is an auto-reset with three empowered hits: weave between autos, and never re-dig while
  // the empower window is still running (that only burns the 3 charges).
  if (h.attackCooldownTicks && !(h.skills.Q.activeUntil > f.tick) && d <= h.stats.attackRange+60 &&
      f.cast('Q',undefined,f.here,h.stats.attackRange+80,f.here,true)) return;
  return flow(f,['E','W','Q']);
};
