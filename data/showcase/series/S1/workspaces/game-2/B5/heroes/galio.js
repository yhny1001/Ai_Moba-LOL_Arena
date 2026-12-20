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
  const guard = f.ctx.allies.find(a => a.hp > 0 && a.seatId[1] === '4' && f.dist(f.here, a.position) <= 1400) || ally;
  const alliesNear = f.order?.alliesNear ?? (1 + f.ctx.allies.filter(a => a.hp > 0 && f.dist(a.position, f.here) <= 1200).length);
  const foesNear = f.order?.enemiesNear ?? f.foes.filter(t => f.dist(t.position, f.here) <= 1200).length;
  if (guard) {
    const r = guard.hp / guard.maxHp;
    const near = f.foes.filter(t => f.dist(t.position, guard.position) <= 700);
    if ((r < 0.60 || near.length >= 2 && r < 0.85 || h.hp < h.maxHp * 0.48) && tryActive('locket', f.here)) return;
    if ((r < 0.74 || near.length >= 1 && r < 0.86) && f.dist(f.here, guard.position) <= 2200 && tryActive('redemption', guard.position)) return;
    if (r < 0.65 && tryActive('mikaels_blessing', guard.position)) return;
    if (f.ready('R') && r < 0.80 && near.length >= 2 && h.hp > h.maxHp * 0.35 && f.dist(f.here, guard.position) <= 5200 && f.cast('R', guard)) return;
    if (f.ready('W') && near.length >= 1 && h.hp > h.maxHp * 0.40 && (alliesNear >= foesNear || r < 0.70) && f.dist(f.here, near[0].position) <= 550 && f.cast('W')) return;
    if (f.ready('E') && near.length && f.dist(f.here, near[0].position) <= 650 && (alliesNear >= foesNear || h.hp > h.maxHp * 0.45) && f.cast('E', undefined, near[0].position)) return;
    const peeler = near.slice().sort((a,b) => f.dist(a.position, guard.position) - f.dist(b.position, guard.position))[0];
    if (peeler && f.shot('Q', peeler)) return;
  } else if (h.hp < h.maxHp * 0.5 && tryActive('locket', f.here)) return;
  if (e) {
    if (f.ready('R') && f.foes.filter(t => f.dist(t.position, e.position) <= 500).length >= 3 && h.hp > h.maxHp * 0.45 && alliesNear >= 2 && f.cast('R', e)) return;
    const c = f.cluster(275, f.reach('Q') || 900);
    if (c && f.ready('Q') && f.cast('Q', undefined, c)) return;
    if (e.shield < 250 && f.shot('Q', e)) return;
    if (f.ready('E') && f.dist(f.here, e.position) <= 600 && e.hp < e.maxHp * 0.70 && alliesNear >= foesNear && f.cast('E', undefined, e.position)) return;
  }
  return flow(f, ['Q', 'E', 'W', 'R']);
};
