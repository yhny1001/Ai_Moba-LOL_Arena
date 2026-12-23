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
  const morgana = f.foes.find(t => t.championId === 'morgana');
  if (morgana && morgana.shield >= 250 && e && e.id === morgana.id && e.shield >= 250) {
    if (guard && f.ready('E') && f.dist(f.here, guard.position) <= 1100 && f.cast('E', undefined, guard.position)) return;
  }
  if (guard) {
    const diver = f.foes.filter(t => f.dist(t.position, guard.position) <= 550)
      .sort((a,b) => f.dist(a.position, guard.position)-f.dist(b.position, guard.position))[0];
    if (diver) {
      if (diver.shield < 250 && f.shot('Q', diver)) return;
      if (diver.shield >= 250 && f.aa(diver)) return;
      if (f.ready('W') && f.dist(f.here, guard.position) > 250 && f.dist(f.here, guard.position) <= f.reach('W') && f.use('W', guard)) return;
      if (f.ready('E')) {
        const threat = f.foes.filter(t => f.dist(f.here, t.position) <= 1200)
          .sort((a,b) => f.dist(a.position, guard.position)-f.dist(b.position, guard.position))[0];
        if (threat && f.cast('E', undefined, threat.position)) return;
      }
      const gang = f.foes.filter(t => f.dist(t.position, guard.position) <= 500).length;
      if (f.ready('R') && (guard.hp < guard.maxHp*0.70 || gang >= 2) && f.dist(f.here, diver.position) <= f.reach('R') && f.shot('R', diver)) return;
      if (f.aa(diver)) return;
    }
    if (e && e.shield < 300 && f.dist(e.position, guard.position) > 600 && f.shot('Q', e)) return;
    if (e && f.ready('W') && f.dist(e.position, guard.position) <= 600 && f.dist(f.here, guard.position) <= f.reach('W') && guard.hp > guard.maxHp*0.55 && f.use('W', guard)) return;
  } else if (e) {
    if (f.shot('Q', e)) return;
    if (f.ready('R') && e.hp < e.maxHp*0.4 && f.shot('R', e)) return;
  }
  return flow(f, ['Q','R','W','E']);
};
