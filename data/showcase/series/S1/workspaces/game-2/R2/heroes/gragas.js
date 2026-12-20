// Gragas: the cask that saves them is a wasted R. Peel with it, execute with it, never gift it.
module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  // The barrel is the clear: detonate it on the camp even when no hero is visible, or the
  // 250-radius nuke sits on the ground unexploded and the camp takes twice as long.
  if (f.recast('Q') && f.mem.QPoint) {
    const barrelCamp = f.ctx.sense.monsters.find(m => m.hp > 0 && f.dist(f.mem.QPoint,m.position) <= 240);
    if (barrelCamp && f.cast('Q',undefined,f.mem.QPoint,Infinity)) return;
  }
  if (!e) return;
  const d = f.dist(f.here,e.position);
  const near = f.foes.filter(t => f.dist(f.here,t.position) <= 430);
  const friends = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(a.position,e.position) <= 1100).length;
  // Barrel already rolling: detonate the tick someone stands in it, before the slow expires.
  if (f.recast('Q') && f.use('Q')) return;
  if (f.ready('R') && d <= f.reach('R')) {
    if (f.executes('R',e) && f.cast('R',undefined,e.position)) return;
    // Peel: put the blast on my side of them so the 550 knockback pushes them further away.
    if (h.hp < h.maxHp*0.34 && near.length >= 2 &&
        f.cast('R',undefined,f.offset(f.here,e.position,Math.max(60,d-200)))) return;
  }
  // Body Slam is the escape as much as the engage: an unstoppable charge out of a losing collapse.
  if (h.hp < h.maxHp*0.30 && near.length >= 2 && !friends && f.ready('E')) {
    const away = f.offset(e.position,f.here,Math.min(f.reach('E'),d+560));
    if (f.safe(away) && f.ctx.nav.isWalkable(away) && f.cast('E',undefined,away)) return;
  }
  if (f.ready('E') && d <= f.reach('E') && f.safe(e.position) && (friends || e.hp < e.maxHp*0.45) &&
      f.cast('E',undefined,e.position)) return;
  // The barrel is also the clear: 250 radius on a 10s cooldown, and every cast procs the passive
  // heal. Throwing it only at heroes was half of the 39% camp contact and the level-14 finish.
  const camp = f.ctx.sense.monsters.find(m => m.hp > 0 && f.dist(f.here,m.position) <= 700);
  if (camp && (!e || d > 700)) {
    if (f.ready('Q') && f.cast('Q',undefined,camp.position)) return;
    if (f.ready('E') && f.dist(f.here,camp.position) <= 600 && f.cast('E',undefined,camp.position)) return;
  }
  if (f.ready('Q') && d <= 850 && (friends || e.hp < e.maxHp*0.6 || h.hp > h.maxHp*0.7) &&
      f.cast('Q',undefined,e.position)) return;
  if (f.aa(e)) return;
  // Drunken Rage is an AA reset with damage reduction: weave it into the swing timer.
  if (h.attackCooldownTicks && f.use('W')) return;
  return flow(f,['Q','E','W']);
};
