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
    if ((r < 0.74 || near.length >= 1 && r < 0.86) && f.dist(f.here, guard.position) <= 2200 && tryActive('redemption', guard.position)) return;
    if (r < 0.65 && tryActive('mikaels_blessing', guard.position)) return;
  } else if (h.hp < h.maxHp*0.48 && tryActive('locket', f.here)) return;
  if (h.hp < h.maxHp*0.45 && tryActive('gargoyle_plate', f.here)) return;
  const clearQ = t => t.shield < 250 && f.ready('Q') && !f.ctx.math.isBlockedByMinion(f.here, t.position, 120) && f.shot('Q', t);
  if (guard) {
    const diver = f.foes.filter(t => f.dist(t.position, guard.position) <= 550)
      .sort((a,b) => f.dist(a.position, guard.position)-f.dist(b.position, guard.position))[0];
    if (diver) {
      if (clearQ(diver)) return;
      if (diver.shield >= 250 && f.aa(diver)) return;
      if (f.ready('E') && f.dist(f.here, diver.position) <= 300 && f.cast('E')) return;
      if (f.aa(diver)) return;
    }
    if (f.ready('R')) {
      const inR = f.foes.filter(t => f.dist(f.here, t.position) <= 600);
      if (inR.length >= 2 || inR.some(t => t.shield >= 200)) { if (f.cast('R')) return; }
    }
    if (e && e.shield < 250 && f.dist(e.position, guard.position) > 600 && clearQ(e)) return;
    if (f.ready('W') && !f.ready('Q') && e && f.dist(f.here, e.position) <= 1100 && f.dist(f.here, e.position) > 350 && h.hp > h.maxHp*0.35 && f.cast('W')) return;
  } else if (e) {
    if (clearQ(e)) return;
    if (f.ready('R') && f.foes.filter(t => f.dist(f.here, t.position) <= 600).length >= 2 && f.cast('R')) return;
    if (f.ready('E') && f.dist(f.here, e.position) <= 300 && f.cast('E')) return;
  }
  return flow(f, ['Q','E','R','W']);
};
