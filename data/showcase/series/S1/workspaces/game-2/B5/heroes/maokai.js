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
    if ((r < 0.60 || near.length >= 2 && r < 0.85 || h.hp < h.maxHp * 0.48) && tryActive('locket', f.here)) return;
    if ((r < 0.74 || near.length >= 1 && r < 0.86) && f.dist(f.here, guard.position) <= 2200 && tryActive('redemption', guard.position)) return;
    if (r < 0.65 && tryActive('mikaels_blessing', guard.position)) return;
    const alliesNear = 1 + f.ctx.allies.filter(a => a.hp > 0 && f.dist(a.position, f.here) <= 900).length;
    const foesNear = f.foes.filter(t => f.dist(t.position, f.here) <= 900).length;
    const even = foesNear <= alliesNear;
    const diver = near.slice().sort((a, b) => f.dist(a.position, guard.position) - f.dist(b.position, guard.position))[0];
    if (diver && even && f.ready('W') && f.dist(f.here, diver.position) <= 525 && (diver.rootedTicks <= 0) && f.cast('W', diver)) return;
    const peel = near.find(t => t.attackRange < 400 && f.dist(f.here, t.position) <= 600) || (diver && f.dist(f.here, diver.position) <= 600 ? diver : undefined);
    if (peel && f.shot('Q', peel)) return;
    if (guard && f.ready('E') && f.dist(f.here, guard.position) <= 650 && near.length && f.dist(f.here, near[0].position) <= 1100 && f.cast('E', undefined, near[0].position)) return;
    if (f.ready('R')) {
      const c = f.cluster(375, 2200);
      const hits = c ? f.foes.filter(t => f.dist(t.position, c) <= 375).length : 0;
      const onCarry = near.filter(t => f.dist(t.position, guard.position) <= 450).length;
      if ((c && hits >= 2 || onCarry >= 1 && near.length >= 2) && f.cast('R', undefined, c || guard.position)) return;
      if (e && onCarry >= 1 && f.shot('R', e)) return;
    }
    if (f.ready('E') && e && f.dist(f.here, e.position) <= 1100 && !near.length && e.hp < e.maxHp * 0.8 && f.cast('E', undefined, e.position)) return;
  } else if (h.hp < h.maxHp * 0.5 && tryActive('locket', f.here)) return;
  if (e) {
    if (f.ready('W') && f.dist(f.here, e.position) <= 525 && e.rootedTicks <= 0 && f.foes.filter(t => f.dist(t.position, f.here) <= 900).length <= 2 && f.cast('W', e)) return;
    if (e.shield < 300 && f.shot('Q', e)) return;
    if (f.ready('E') && f.dist(f.here, e.position) <= 1100 && f.cast('E', undefined, e.position)) return;
  }
  return flow(f, ['Q', 'W', 'E', 'R']);
};
