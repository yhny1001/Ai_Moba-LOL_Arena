// Nidalee: the spear is the poke, the cougar is the execute, the heal is the recall we never take.
module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, cougar = h.transformedUntil > f.tick;
  const d = e ? f.dist(f.here,e.position) : Infinity;
  const camp = f.ctx.sense.monsters.find(m => m.hp > 0 && f.dist(f.here,m.position) <= 620);
  // Camp module: human mana/cooldowns are the bottleneck, cougar Q/W/E cost nothing but time.
  if (camp && (!e || d > 900)) {
    const gap = f.dist(f.here,camp.position);
    if (!cougar) {
      if (h.hp < h.maxHp*0.80 && f.primitive('E','P17') && f.cast('E',h)) return;
      if (f.ready('R') && (h.mana < h.maxMana*0.35 || !f.ready('Q'))) { if (f.cast('R')) return; }
      return;
    }
    if (f.ready('E') && gap <= 320 && f.cast('E',camp,camp.position,320)) return;
    if (f.ready('Q') && gap <= 230 && f.cast('Q',camp,camp.position,230)) return;
    if (f.ready('W') && gap > 180 && gap <= 620 && f.cast('W',camp,camp.position,620)) return;
    if (!f.ready('Q') && !f.ready('E') && !f.ready('W') && f.cast('R')) return;
    return;
  }
  // Out of a fight in melee form: flip back for the ranged spear and the heal.
  if (cougar && !camp && (!e || d > 420)) { if (f.cast('R')) return; }
  if (!cougar && h.hp < h.maxHp*0.80 && f.primitive('E','P17') && f.cast('E',h)) return;
  if (!e) return;
  const friends = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(a.position,e.position) <= 1000).length;
  const melee = (e.attackRange || 500) < 400;
  const hunted = f.mark(e,/hunt|prey|nidalee/i) > 0;
  if (cougar) {
    // Melee form has no escape: only stay in it while the target is actually dying.
    // 0/7/2 vs Vi: cougar form has no exit once a second body arrives. Flip out one rotation earlier.
    if (d > 400 || h.hp < h.maxHp*0.52 || !friends && e.hp > e.maxHp*0.40 ||
        f.foes.some(o => o.id !== e.id && f.dist(f.here,o.position) <= 750)) { if (f.cast('R')) return; }
    if (f.ready('Q') && d <= 230 && f.cast('Q',e,e.position,230)) return;
    if (f.ready('E') && d <= 320 && f.cast('E',e,e.position,320)) return;
    if (f.ready('W') && d > 180 && d <= (hunted ? 700 : 420) && f.safe(e.position) &&
        f.cast('W',e,e.position,hunted ? 700 : 420)) return;
    if (f.aa(e)) return;
    return flow(f,['Q','E']);
  }
  // Commit only into a reachable, winnable trade: a bruiser at even health eats a level-9 cat.
  const reachable = d <= 380 || (hunted || e.hp < e.maxHp*0.40) && d <= 620;
  const collapse = f.foes.some(o => o.id !== e.id && f.dist(f.here,o.position) <= 850);
  // The spear is the poke; the cougar is only an execute with an escort. Never into a 1v2.
  if (reachable && !collapse && h.hp > h.maxHp*0.62 && (friends || e.hp < e.maxHp*0.38) &&
      (!melee || friends && e.hp < e.maxHp*0.5) && f.cast('R')) return;
  if (f.shot('Q',e)) return;
  // Traps go under a fleeing target's feet, not into a minion-blocked lane.
  if (d <= 900 && d > 500 && f.ready('W') && !friends && f.cast('W',undefined,e.position)) return;
  return flow(f,['Q']);
};
