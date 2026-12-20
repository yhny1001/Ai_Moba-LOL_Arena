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
    if ((r < 0.70 || near.length >= 2 && r < 0.88 || h.hp < h.maxHp*0.50) && tryActive('locket', f.here)) return;
    if ((r < 0.80 || near.length >= 1 && r < 0.88) && tryActive('redemption', guard.position)) return;
    if (r < 0.65 && tryActive('mikaels_blessing', guard.position)) return;
  } else if (h.hp < h.maxHp*0.48 && tryActive('locket', f.here)) return;
  if (h.hp < h.maxHp*0.45 && tryActive('gargoyle_plate', f.here)) return;
  if (guard) {
    const diver = f.foes.filter(t => f.dist(t.position, guard.position) <= 550)
      .sort((a,b) => f.dist(a.position, guard.position)-f.dist(b.position, guard.position))[0];
    if (diver) {
      if (diver.shield < 250 && f.shot('Q', diver)) return;
      if (diver.shield >= 250 && f.aa(diver)) return;
      if (f.ready('E') && f.dist(f.here, diver.position) <= 600 && f.cast('E')) return;
      if (f.ready('W') && h.hp < h.maxHp*0.85 && f.dist(f.here, diver.position) <= 500 && f.cast('W')) return;
      const gang = f.foes.filter(t => f.dist(t.position, guard.position) <= 500).length;
      if (diver.shield < 300 && f.ready('R') && (guard.hp < guard.maxHp*0.65 || gang >= 2) && f.dist(f.here, diver.position) <= 825 && f.use('R', diver)) return;
      if (f.aa(diver)) return;
    }
    if (e && e.shield < 250 && f.shot('Q', e)) return;
    if (e && e.shield < 300 && f.ready('R') && e.hp < e.maxHp*0.45 && f.dist(f.here, e.position) <= 825 && f.use('R', e)) return;
    if (e && f.ready('E') && f.dist(f.here, e.position) <= 600 && f.cast('E')) return;
  } else if (e) {
    if (e.shield < 250 && f.shot('Q', e)) return;
    if (f.ready('R') && e.hp < e.maxHp*0.4 && f.dist(f.here, e.position) <= 825 && f.use('R', e)) return;
    if (f.ready('E') && f.dist(f.here, e.position) <= 600 && f.cast('E')) return;
  }
  if (f.ready('W') && h.hp < h.maxHp*0.70 && f.foes.some(t => f.dist(f.here, t.position) <= 500) && f.cast('W')) return;
  return flow(f, ['Q','R','E','W']);
};
