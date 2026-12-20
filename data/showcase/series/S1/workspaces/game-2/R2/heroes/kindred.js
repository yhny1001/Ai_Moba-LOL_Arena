module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  // Lamb's Respite is a death-immunity zone, not a heal: spend it on the killing blow, on us or on a carry.
  const dying = h.hp < h.maxHp*0.26 && f.foes.some(t => f.dist(f.here,t.position) <= 750) ||
    f.ctx.allies.some(a => a.hp > 0 && a.hp < a.maxHp*0.20 && f.dist(f.here,a.position) <= 500 &&
      f.foes.some(t => f.dist(a.position,t.position) <= 700));
  if (dying && f.cast('R',h,f.here)) return;
  if (!e) return;
  const d = f.dist(f.here,e.position), reach = h.stats.attackRange;
  // Wolf's Frenzy pulses current-HP damage: drop it between us and the target so kiting stays inside.
  if (f.ready('W') && d <= 560 && f.cast('W',undefined,f.offset(f.here,e.position,Math.min(d,180)))) return;
  const dread = f.foes.find(t => f.mark(t,/dread|kindred/i,'mounting_dread') >= 2 && f.dist(f.here,t.position) <= reach+43);
  if (dread && f.aa(dread)) return;
  if (f.ready('E') && d <= reach+43 && f.cast('E',e,e.position,reach+43)) return;
  if (f.aa(e)) return;
  // Dance of Arrows weaves during the auto cooldown: hop off a melee, or hop into range of a runner.
  if (h.attackCooldownTicks && f.ready('Q')) {
    const melee = f.foes.find(t => (t.attackRange || 500) < 400 && f.dist(f.here,t.position) < 280);
    if (melee) {
      const away = f.offset(melee.position,f.here,f.dist(melee.position,f.here)+320);
      if (f.safe(away) && f.ctx.nav.isWalkable(away) && f.cast('Q',undefined,away)) return;
    }
    if (d > reach && d <= reach+300 && f.safe(e.position) && f.cast('Q',undefined,e.position)) return;
  }
  return flow(f,['E','Q','W']);
};
