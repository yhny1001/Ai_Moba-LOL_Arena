module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  if (!e) return;
  const d = f.dist(f.here,e.position), ar = h.stats.attackRange;
  const held = t => (t.stunnedTicks || 0) > 0 || (t.rootedTicks || 0) > 0 || (t.charmedTicks || 0) > 0 || t.airborneTicks > 0;
  // Destiny lands at AA spacing beside a target allies already stand on, never on its body.
  if (f.ready('R') && h.hp > h.maxHp*0.55) {
    for (const t of f.foes) {
      const g = f.dist(f.here,t.position);
      if (g < 1400 || g > f.reach('R')) continue;
      const crowd = f.foes.filter(o => f.dist(o.position,t.position) <= 1000).length;
      const help = f.ctx.allies.filter(a => a.hp > a.maxHp*0.4 && f.dist(a.position,t.position) <= 900).length;
      if (!help || crowd > help || !(t.hp < t.maxHp*0.45 || help >= 2)) continue;
      const s = f.offset(t.position,f.here,ar-60), p = {x:Math.round(s.x),y:Math.round(s.y)};
      if (f.ctx.nav.isWalkable(p) && f.safe(p) && f.cast('R',undefined,p)) return;
    }
  }
  if (f.use('W',e)) return;
  if (f.ready('Q') && d <= f.reach('Q')-150 && (held(e) || d <= 1000 || f.executes('Q',e)) && f.shot('Q',e)) return;
  return flow(f,['W']);
};
