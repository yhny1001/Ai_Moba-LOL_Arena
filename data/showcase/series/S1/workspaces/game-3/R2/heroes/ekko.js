// Ekko: three hits is the passive, E is the closer, R is the undo button. G3's 0/3/0 came from
// using Chronobreak as a poke and then having no exit for the second rotation.
module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  const near = f.foes.filter(t => f.dist(f.here,t.position) <= 520);
  const friends = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(f.here,a.position) <= 1100).length;
  // Chronobreak heals and repositions: keep it for the burst that would kill us, never as an opener.
  if (h.hp < h.maxHp*0.40 && near.length && f.cast('R')) return;
  if (!e) return;
  const d = f.dist(f.here,e.position);
  const range = h.stats.attackRange, reachE = f.reach('E') || 425;
  // Parallel Convergence is a delayed zone: under our own feet when they are already on us, so the
  // shield is what survives the trade.
  if (f.ready('W') && near.length >= 2 && h.hp < h.maxHp*0.78 && f.cast('W',undefined,f.here)) return;
  // Timewinder pokes and stacks the passive from outside their engage range.
  if (d > range+50 && f.shot('Q',e)) return;
  // Phase Dive is a one-way commit: only with a body beside us or a target already breaking.
  if (f.ready('E') && d > range+30 && d <= reachE && f.safe(e.position) &&
      (friends || e.hp < e.maxHp*0.5) && f.cast('E',e,e.position,reachE)) return;
  if (f.aa(e)) return;
  // E also resets the swing: weave it into the attack timer for the third passive hit.
  if (h.attackCooldownTicks && d <= range+60 && f.use('E')) return;
  if (f.ready('W') && d <= 420 && (friends || e.hp < e.maxHp*0.55) && f.cast('W',undefined,e.position)) return;
  if (f.shot('Q',e)) return;
  return flow(f,['Q','E','W']);
};
