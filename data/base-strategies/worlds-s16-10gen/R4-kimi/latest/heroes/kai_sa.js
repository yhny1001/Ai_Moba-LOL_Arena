module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, range = h.stats.attackRange;
  const prey = f.foes.filter(t => f.dist(f.here,t.position) <= range+43)
    .sort((a,b) => f.mark(b,/plasma/i,'plasma')-f.mark(a,/plasma/i,'plasma') || a.hp-b.hp)[0];
  if (prey && (f.mark(prey,/plasma/i,'plasma') >= 4 || !e) && f.aa(prey)) return;
  if (!e) return;
  const d = f.dist(f.here,e.position);
  const even = f.ctx.playbook && f.foes.filter(t => f.dist(f.here,t.position) <= 1350).length <=
    1+f.ctx.allies.filter(a => a.hp > 0 && f.dist(f.here,a.position) <= 1350).length;
  // Dive only a exposed kill with local follow-up; never use R as a generic poke spell.
  if (e.hp < e.maxHp*0.40 && d > range && d <= f.reach('R') && even && f.ready('R')) {
    const landing = f.offset(e.position,f.here,Math.max(180,range*0.65));
    if (f.safe(landing) && f.ctx.nav.isWalkable(landing) &&
        f.ctx.allies.some(a => a.hp > 0 && f.dist(a.position,e.position) <= 1000) &&
        f.cast('R',e,landing,f.reach('R'))) return;
  }
  if (d <= 600 && f.cast('Q',e,e.position,600)) return;
  if (f.aa(prey || e)) return;
  if (d <= range+140 && !(h.transformedUntil > f.tick) && f.cast('E')) return;
  if ((d > range+60 || e.hp < e.maxHp*0.5) && f.shot('W',e)) return;
  return flow(f,['Q','W','E']);
};