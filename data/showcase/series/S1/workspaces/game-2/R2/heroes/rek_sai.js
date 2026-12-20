// Rek'Sai: BO5#27 G3 was 0/11/1, level 10 at 43 minutes, 34.6% camp contact and 11 belt charges
// never drunk. Two habits fed that game: the generic clear burrowed me at a camp (the unburrow
// blast counts as a camp spell) and the diver flow spent Void Rush as an opener. Above ground is
// the farm and the duel; the burrow is travel, tremor and the fury heal; R is an execute only.
module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, here = f.here;
  const d = e ? f.dist(here,e.position) : Infinity;
  const near = f.foes.filter(t => f.dist(here,t.position) <= 620);
  const friends = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(here,a.position) <= 1050).length;
  const burrowed = h.transformedUntil > f.tick;
  const rage = h.maxResource ? (h.resource ?? 0)/h.maxResource : 0;
  const camp = f.ctx.sense.monsters.find(m => m.hp > 0 && f.dist(here,m.position) <= 640);
  const reach = h.stats.attackRange;
  const win = e && h.hp > h.maxHp*0.45 && (friends >= 1 || e.hp < e.maxHp*0.42);
  // G2: 9 recalls in 14 minutes, level 10 at 37m, 84 CS, 1254 damage and four belt charges never
  // drunk. Fury is the recall we never take: underground it converts into HP. Burrow on the walk
  // BETWEEN camps and surface at the next one — the 8s channel was costing two camps a minute.
  if (!burrowed && h.hp < h.maxHp*0.62 && rage >= 0.5 && (!e || d > 900) &&
      (!camp || f.dist(here,camp.position) > 600) &&
      !f.foes.some(t => f.dist(here,t.position) <= 900) && f.cast('W',undefined,here,0,here)) return;
  // Surface for the claws: a burrowed Rek'Sai neither farms nor bites.
  if (burrowed && (camp && (!e || d > 520) || e && d <= 460 && win || near.length >= 2 && friends)) {
    if (f.cast('W',undefined,here,0,here)) return;
  }
  // Losing fight, no escort: burrow for the speed and the fury regen and walk. No second bite.
  if (h.hp < h.maxHp*0.42 && near.length && !friends) {
    if (!burrowed && f.cast('W',undefined,here,0,here)) {
      const back = f.offset(near[0].position,here,f.dist(near[0].position,here)+720);
      if (f.ctx.nav.isWalkable(back) && f.safe(back)) f.action.move = {mode:'path_to',target:back};
      return;
    }
    if (f.aa(near[0])) return;
    return flow(f,['Q']);
  }
  if (!e) {
    if (camp && f.dist(here,camp.position) <= reach+70) {
      if (h.attackCooldownTicks && !h.attackWindupTicks &&
          f.cast('Q',camp,camp.position,reach+80,here,true)) return;
      if (rage >= 0.6 && f.cast('E',camp,camp.position,f.reach('E'))) return;
    }
    return;
  }
  // Void Rush is a one-way trip: only board it when the landing is a kill.
  if (f.ready('R') && f.executes('R',e) && d <= f.reach('R') && f.safe(e.position) &&
      f.cast('R',e,e.position,f.reach('R'))) return;
  // Furious Bite spends the fury bar: full rage, a breaking target, or a fight we already win.
  if (d <= f.reach('E') && (f.executes('E',e) || rage >= 0.85 || win && e.hp < e.maxHp*0.55) &&
      f.cast('E',e,e.position,f.reach('E'))) return;
  if (f.aa(e)) return;
  // Queen's Wrath resets the swing: weave it into the attack timer, never before it.
  if (h.attackCooldownTicks && !h.attackWindupTicks && d <= reach+70 &&
      f.cast('Q',e,e.position,reach+80,here,true)) return;
  return flow(f,['E','Q']);
};
