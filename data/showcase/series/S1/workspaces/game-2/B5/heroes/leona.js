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
    if ((r < 0.75 || near.length >= 2 && r < 0.90 || h.hp < h.maxHp*0.58) && tryActive('locket', f.here)) return;
    if ((r < 0.84 || near.length >= 1 && r < 0.90) && tryActive('redemption', guard.position)) return;
    if (r < 0.65 && tryActive('mikaels_blessing', guard.position)) return;
  } else if (h.hp < h.maxHp*0.48 && tryActive('locket', f.here)) return;
  if (h.hp < h.maxHp*0.45 && tryActive('gargoyle_plate', f.here)) return;
  if (guard) {
    const diver = f.foes.filter(t => f.dist(t.position, guard.position) <= 550)
      .sort((a,b) => f.dist(a.position, guard.position)-f.dist(b.position, guard.position))[0];
    if (diver) {
      const d = f.dist(f.here, diver.position);
      if (f.ready('W') && d <= 450 && f.cast('W')) return;
      if (f.ready('E') && d <= f.reach('E') && f.use('E', diver)) return;
      if (f.ready('Q') && d <= h.stats.attackRange + 120 && f.use('Q', diver)) return;
      if (f.ready('R')) {
        const gang = f.foes.filter(t => f.dist(t.position, guard.position) <= 450).length;
        if ((gang >= 2 || guard.hp < guard.maxHp*0.62) && d <= f.reach('R') && f.cast('R', undefined, diver.position)) return;
      }
      if (f.aa(diver)) return;
    }
    const c = f.cluster(250, 1200);
    if (c && f.ready('R') && f.foes.filter(t => f.dist(t.position, c) <= 250).length >= 2 && f.cast('R', undefined, c)) return;
    if (e && e.hp > 0 && f.dist(e.position, guard.position) > 500) {
      const alliesNear = 1 + f.ctx.allies.filter(a => a.hp > 0 && f.dist(a.position, e.position) <= 900).length;
      const foesNear = f.foes.filter(t => f.dist(t.position, e.position) <= 900).length;
      if (alliesNear >= foesNear && guard.hp > guard.maxHp*0.55 && h.hp > h.maxHp*0.55) {
        if (f.ready('E') && f.dist(f.here, e.position) <= f.reach('E') && e.hp < e.maxHp*0.7 && f.use('E', e)) return;
        if (f.ready('Q') && f.dist(f.here, e.position) <= h.stats.attackRange + 120 && f.use('Q', e)) return;
      }
    }
    if (f.ready('W') && f.foes.some(t => f.dist(f.here, t.position) <= 450) && h.hp > h.maxHp*0.35 && f.cast('W')) return;
  } else if (e) {
    if (f.ready('W') && f.dist(f.here, e.position) <= 450 && f.cast('W')) return;
    if (f.ready('E') && f.dist(f.here, e.position) <= f.reach('E') && f.use('E', e)) return;
    if (f.ready('Q') && f.dist(f.here, e.position) <= h.stats.attackRange + 120 && f.use('Q', e)) return;
  }
  return flow(f, ['E','Q','R','W']);
};
