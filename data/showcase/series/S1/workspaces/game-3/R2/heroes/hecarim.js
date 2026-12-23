// Hecarim: BO5#20 G3 was 1/11/1 at 54 minutes. Onslaught is a 1000-unit ONE-WAY charge: the old
// file fired it on any 2-man cluster with no escort, so every ult was a donation to a fed kayn.
// Now R needs a body beside me and local numbers I can survive, and E (25% MS for 4s) is my exit
// first, my gap-close second. Q/W still spam the clear and the brawl.
module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, here = f.here;
  const near = f.foes.filter(t => f.dist(here,t.position) <= 900);
  const friends = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(here,a.position) <= 1100).length;
  const d = e ? f.dist(here,e.position) : Infinity;
  // Losing fight, no escort: buy speed and leave. A second Rampage into a bruiser is not a plan.
  if (h.hp < h.maxHp*0.58 && near.length && (!friends || near.length >= 2)) {
    if (near.length >= 2 && f.ready('R')) {
      const away = f.offset(near[0].position,here,f.dist(near[0].position,here)+950);
      if (f.safe(away) && f.ctx.nav.isWalkable(away) && f.cast('R',undefined,away)) return;
    }
    if (f.ready('E') && f.cast('E',undefined,here)) {
      const back = f.offset(near[0].position,here,f.dist(near[0].position,here)+700);
      if (f.ctx.nav.isWalkable(back) && f.safe(back)) f.action.move = {mode:'path_to',target:back};
      return;
    }
  }
  // Rampage is a 4s circle: it is the clear and the brawl, never hold it.
  if (near.some(t => f.dist(here,t.position) <= 330) && f.ready('Q') && f.cast('Q',undefined,here)) return;
  if (!e) return;
  // Spirit of Dread heals off the damage it deals: keep it up while bodies are inside 525.
  if (near.some(t => f.dist(here,t.position) <= 500) && f.ready('W') &&
      (h.hp < h.maxHp*0.88 || near.length >= 2) && f.cast('W',undefined,here)) return;
  // Onslaught: land where my team already is, and never into more bodies than I brought.
  const landing = f.offset(here,e.position,Math.min(d,1000));
  const dive = f.foes.filter(t => f.dist(landing,t.position) <= 750).length;
  const escort = f.ctx.allies.filter(a => a.hp > a.maxHp*0.35 && f.dist(a.position,landing) <= 950).length;
  if (f.ready('R') && d <= 1000 && h.hp > h.maxHp*0.55 && f.safe(e.position) &&
      (f.executes('R',e) || escort >= 1 && escort >= dive-1 &&
        (f.cluster(315,1000) || e.hp < e.maxHp*0.5)) && f.cast('R',e,e.position)) return;
  // Devastating Charge feeds the passive AD, then the empowered auto lands — only with follow-up.
  if (f.ready('E') && d > h.stats.attackRange+30 && d <= 850 && f.safe(e.position) &&
      (friends && e.hp < e.maxHp*0.70 || e.hp < e.maxHp*0.35) && f.cast('E',undefined,here)) return;
  if (f.aa(e)) return;
  if (h.attackCooldownTicks && d <= h.stats.attackRange+60 && f.use('E')) return;
  return flow(f,['Q','W','E']);
};
