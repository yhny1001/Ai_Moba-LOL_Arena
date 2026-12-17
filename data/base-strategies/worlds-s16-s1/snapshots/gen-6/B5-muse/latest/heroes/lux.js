module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, ally = f.ally, d = e ? f.dist(f.here,e.position) : Infinity;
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
  if (ally) {
    const r = ally.hp / ally.maxHp;
    const press = f.foes.some(t => f.dist(t.position, ally.position) <= 700);
    if ((r < 0.62 || h.hp < h.maxHp*0.5 || (press && r < 0.85)) && tryActive('locket', f.here)) return;
    if ((r < 0.80 || (press && r < 0.90)) && f.dist(f.here, ally.position) <= 2500 && tryActive('redemption', ally.position)) return;
    const lowAllies = f.ctx.allies.filter(a => a.hp > 0 && a.hp < a.maxHp*0.78 && f.dist(f.here, a.position) <= 1400);
    if (lowAllies.length >= 2) {
      const mid = {x: Math.round(lowAllies.reduce((s,a)=>s+a.position.x,0)/lowAllies.length), y: Math.round(lowAllies.reduce((s,a)=>s+a.position.y,0)/lowAllies.length)};
      if (tryActive('redemption', mid)) return;
    }
    if (r < 0.65 && tryActive('mikaels_blessing', ally.position)) return;
    if (r < 0.92 && f.ready('W') && f.dist(f.here, ally.position) <= 1150 && f.cast('W', ally, ally.position)) return;
  } else if (h.hp < h.maxHp*0.5 && tryActive('locket', f.here)) return;
  if (!e) return;
    const bound = f.foes.find(t => f.mark(t,/lightbinding|bound|lux.*q/i) ||
      (t.id === f.mem.qTarget && f.mark(t,/illumination|lux.*passive|lightstruck/i)));
    if (bound) {
      if ((f.mem.eTarget !== bound.id || f.tick-f.mem.eTick > 20) && f.cast('E',bound)) {
        f.mem.eTarget = bound.id; f.mem.eTick = f.tick; return;
      }
      if (f.cast('R',bound)) return;
    }
    if (f.shot('Q',e)) { f.mem.qTarget = e.id; return; }
    if (f.executes('R',e) && f.cast('R',e)) return;
    return flow(f,['E','W']);
};