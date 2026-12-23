module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, ally = f.ally;
  const tryActive = (id, pos) => {
    const it = h.inventory && h.inventory.find(i => i && i.itemId === id && !i.cooldownTicks);
    if (it && !f.action.instantCast && !f.action.cast) {
      f.action.instantCast = {slot:'ITEM_ACTIVE', targetUnitId:id, ...(pos ? {targetPos:pos} : {})};
      return true;
    }
    return false;
  };
  const ccAlly = f.ctx.allies.find(a => a.hp > 0 && a.cleanseable && f.dist(f.here, a.position) <= 1100);
  if (ccAlly && tryActive('mikaels_blessing', ccAlly.position)) return;
  const carry = f.ctx.allies.find(a => a.hp > 0 && a.seatId[1] === '4' && f.dist(f.here, a.position) <= 1100) || ally;
  const guard = carry || ally;
  if (guard) {
    const r = guard.hp / guard.maxHp;
    const near = f.foes.filter(t => f.dist(t.position, guard.position) <= 700);
    if ((r < 0.62 || near.length >= 2 && r < 0.85 || h.hp < h.maxHp*0.48) && tryActive('locket', f.here)) return;
    if ((r < 0.74 || near.length >= 1 && r < 0.86) && tryActive('redemption', guard.position)) return;
    if (r < 0.65 && tryActive('mikaels_blessing', guard.position)) return;
  } else if (h.hp < h.maxHp*0.48 && tryActive('locket', f.here)) return;
  if (h.hp < h.maxHp*0.45 && tryActive('gargoyle_plate', f.here)) return;
  // Untargetable ult for second damage wave: hold until focused below 62% with 2+ foes or bursted below 45%.
  const foesNear = f.foes.filter(t => f.dist(f.here, t.position) <= 700).length;
  if (f.ready('R') && foesNear >= 1 && (h.hp < h.maxHp*0.45 || h.hp < h.maxHp*0.62 && foesNear >= 2)) {
    if (f.cast('R')) return;
  }
  if (guard) {
    // Peel diver off carry first: W headbutt away then Q pulverize, E stack when stuck on top.
    const diver = f.foes.filter(t => f.dist(t.position, guard.position) <= 550)
      .sort((a,b) => f.dist(a.position, guard.position)-f.dist(b.position, guard.position))[0];
    if (diver) {
      const d = f.dist(f.here, diver.position);
      if (f.ready('W') && d <= f.reach('W') && f.cast('W', diver)) return;
      if (f.ready('Q') && d <= f.reach('Q') + 60 && f.cast('Q')) return;
      if (f.ready('E') && d <= 350 && f.cast('E')) return;
      // Body-block between diver and carry when cooldowns down.
      if (!f.ready('Q') && !f.ready('W')) {
        const mid = {x: Math.round((diver.position.x+guard.position.x)/2), y: Math.round((diver.position.y+guard.position.y)/2)};
        if (f.dist(f.here, mid) > 120 && f.safe(mid)) f.action.move = {mode:'path_to', target:mid};
      }
    }
    // W-Q engage only with numbers: carry safe, 2v2+ and target isolated from tower.
    if (e && e.hp > 0 && f.dist(e.position, guard.position) > 500) {
      const alliesNear = 1 + f.ctx.allies.filter(a => a.hp > 0 && f.dist(a.position, e.position) <= 900).length;
      const foesNearE = f.foes.filter(t => f.dist(t.position, e.position) <= 900).length;
      if (alliesNear >= foesNearE && guard.hp > guard.maxHp*0.55 && h.hp > h.maxHp*0.55) {
        if (f.ready('W') && f.dist(f.here, e.position) <= f.reach('W') && e.hp < e.maxHp*0.7 && f.cast('W', e)) return;
        if (f.ready('Q') && f.dist(f.here, e.position) <= 365 && f.cast('Q')) return;
      }
    }
  } else if (e) {
    // Solo: Q interrupt then W away, never W into 1v2.
    if (f.ready('Q') && f.dist(f.here, e.position) <= 365 && f.cast('Q')) return;
    if (f.ready('W') && f.dist(f.here, e.position) <= f.reach('W') && h.hp < e.hp && f.cast('W', e)) return;
    if (f.ready('E') && f.dist(f.here, e.position) <= 350 && f.cast('E')) return;
  }
  return flow(f, ['Q','W','E','R']);
};
