module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  // BO5 #18 G2: 1/10/1. Yone dashed into a full-HP mage and died with no team behind him.
  // Every commit now needs either a real kill window or a visible ally plus even local numbers.
  const airborne = f.foes.find(t => t.airborneTicks > 0 && f.dist(f.here,t.position) <= f.reach('R'));
  if (airborne && h.hp > h.maxHp*0.45 && f.cast('R',airborne)) return;
  if (!e) return;
  const d = f.dist(f.here,e.position), range = h.stats.attackRange;
  const allies = f.ctx.allies.filter(a => a.hp > a.maxHp*0.5 && f.dist(a.position,e.position) <= 900).length;
  const foesNear = f.foes.filter(t => f.dist(t.position,e.position) <= 900).length;
  const stage = f.stage('Q');
  // Q3 is the only dependable knock-up in the kit: shoot it at a hero, never at a wave.
  if (stage && stage.knockupTicks > 0 && d <= f.reach('Q') && f.shot('Q',e)) return;
  // G3 shipped 9 deaths: a 40%-HP laner was enough to dash in alone. A dash now needs a real
  // health lead or a visible ally body behind the target.
  // G4 vs akali: 0/9/3 for 5543 damage. A 40%-HP body was still a green light for Spirit Cleave.
  // The dash now needs a real kill window, an even-or-better local count, or a genuine health lead.
  const lead = h.hp/h.maxHp - e.hp/e.maxHp;
  const kill = e.hp < e.maxHp*0.30 && lead > 0.16;
  const backed = allies >= 1 && foesNear <= allies;
  const prey = kill && foesNear <= allies + 1 || backed && e.hp < e.maxHp*0.55;
  if (prey && h.hp > h.maxHp*0.70 && (allies >= 1 || lead > 0.24) && f.safe(e.position) && d <= f.reach('E') && d > range+60 &&
      !f.recast('E') && f.ready('E') && f.cast('E',e)) return;
  if (h.hp < h.maxHp*0.50 && foesNear >= allies + 1 && d <= f.reach('E') + 120) {
    if (!f.recast('E') && f.ready('E')) {
      const exit = f.offset(f.here,e.position,-Math.max(280,f.reach('E')));
      if (f.safe(exit) && f.ctx.nav.isWalkable(exit) && f.cast('E',undefined,exit,f.reach('E')+1,f.here,true)) return;
    }
  }
  if (f.shot('Q',e)) return;
  // Spirit Cleave shields: use it in every real trade, and as a panic button when low.
  if (d <= f.reach('W') && (d <= range+80 || e.hp < e.maxHp*0.70 || h.hp < h.maxHp*0.5) && f.cast('W',e,e.position)) return;
  // Fate Sealed only with follow-up or a confirmed execute.
  if (f.ready('R') && h.hp > h.maxHp*0.55 &&
      (allies >= 1 && f.cluster(320,f.reach('R')) || f.executes('R',e) || allies >= 1 && e.hp < e.maxHp*0.50) &&
      f.cast('R',e)) return;
  if (f.aa(e)) return;
  return flow(f,['Q','W']);
};
