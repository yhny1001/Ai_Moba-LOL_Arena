module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  if (!e) return;
  const d = f.dist(f.here,e.position);
  const near = f.foes.filter(t => f.dist(f.here,t.position) <= 450);
  const friends = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(a.position,e.position) <= 1000).length;
  // Crescent Guard knocks the wrong people out of the fight: only peel with it, never open a duel.
  if (f.ready('R') && near.length >= 2 && (h.hp < h.maxHp*0.7 || near.some(t => (t.attackRange || 500) >= 400)) &&
      f.use('R')) return;
  // Audacious Charge is the whole gank: gap-close only when someone can follow it up.
  if (f.ready('E') && d > h.stats.attackRange+40 && d <= f.reach('E') && f.safe(e.position) &&
      (friends || e.hp < e.maxHp*0.55) && f.cast('E',e)) return;
  if (f.aa(e)) return;
  // Three Talon Strike resets the auto: weave it into the swing timer instead of before it.
  if (h.attackCooldownTicks && f.use('Q')) return;
  if (d <= f.reach('W') && f.use('W')) return;
  return flow(f,['W','Q','E']);
};
