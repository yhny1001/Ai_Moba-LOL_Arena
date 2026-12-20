// Kha'Zix: 1/10/1 in G4 came from leaping into Diana+friends at full HP. Isolation is the kit:
// Q only the lone body, W to poke and heal, R to break vision, E to leave — or to land a kill.
module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  const d = e ? f.dist(f.here,e.position) : Infinity;
  const near = f.foes.filter(t => f.dist(f.here,t.position) <= 800);
  const friends = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(f.here,a.position) <= 1100).length;
  const alone = t => !f.foes.some(o => o.id !== t.id && f.dist(o.position,t.position) <= 650);
  const reachE = f.reach('E') || 700, reachQ = f.reach('Q') || 325, reachW = f.reach('W') || 900;
  // Burst is already coming: stealth first, then leap out. Never trade the escape for one more Q.
  if (h.hp < h.maxHp*0.36 && near.length) {
    if (f.cast('R',undefined,f.here,0,f.here)) return;
    const away = f.offset(near[0].position,f.here,f.dist(near[0].position,f.here)+Math.min(reachE,680));
    if (f.safe(away) && f.ctx.nav.isWalkable(away) && f.cast('E',undefined,away,reachE)) return;
  }
  if (!e) return;
  const prey = f.foes.filter(t => f.dist(f.here,t.position) <= reachE &&
      (alone(t) || t.hp < t.maxHp*0.32)).sort((a,b) => a.hp/a.maxHp-b.hp/b.maxHp)[0];
  // Void Spike heals inside the burst: it is the sustain that keeps the refillable charge unused.
  if (h.hp < h.maxHp*0.82 && d <= reachW && f.shot('W',e)) return;
  const bite = prey && f.dist(f.here,prey.position) <= reachQ ? prey :
    d <= reachQ && (alone(e) || e.hp < e.maxHp*0.4) ? e : undefined;
  if (bite && f.cast('Q',bite,bite.position,reachQ)) return;
  if (f.aa(bite || (d <= h.stats.attackRange+43 ? e : undefined))) return;
  // Two bodies on me and no escort: reset the fight instead of feeding a second rotation.
  if (h.hp < h.maxHp*0.6 && near.length >= 2 && !friends && f.cast('R',undefined,f.here,0,f.here)) return;
  // The leap is a closer, never an opener into a healthy group.
  if (prey && d > h.stats.attackRange+60 && d <= reachE && f.safe(prey.position) &&
      (friends || prey.hp < prey.maxHp*0.35) && f.cast('E',undefined,prey.position,reachE)) return;
  if (d <= reachW && (friends || alone(e) || e.hp < e.maxHp*0.55) && f.shot('W',e)) return;
  return flow(f,['Q','W']);
};
