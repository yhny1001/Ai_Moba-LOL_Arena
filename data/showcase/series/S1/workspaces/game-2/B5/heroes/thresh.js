module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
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
  const _guard = f.ally || f.ctx.allies.find(a => a.hp > 0 && a.seatId[1] === '4' && f.dist(f.here, a.position) <= 1100);
  if (_guard) {
    const _r = _guard.hp / _guard.maxHp;
    const _near = f.foes.filter(t => f.dist(t.position, _guard.position) <= 700).length;
    if ((_r < 0.70 || _near >= 2 && _r < 0.88 || h.hp < h.maxHp*0.48) && tryActive('locket', f.here)) return;
    if ((_r < 0.80 || _near >= 1 && _r < 0.88) && tryActive('redemption', _guard.position)) return;
    if (_r < 0.65 && tryActive('mikaels_blessing', _guard.position)) return;
  } else if (h.hp < h.maxHp*0.48 && tryActive('locket', f.here)) return;
  if (h.hp < h.maxHp*0.55 && tryActive('redemption', f.here)) return;
  const rescue = f.ally || (e && f.ctx.allies.find(a => a.hp && a.hp < a.maxHp*0.8 &&
      f.dist(f.here,a.position) > 150 && f.dist(a.position,e.position) < 550));
    if (rescue && !f.companion('lantern') && f.cast('W',rescue)) return;
    if (!e) return;
    if (f.recast('Q')) {
      const hooked = f.foes.find(t => f.mark(t,/thresh_q|hook|deathsentence/i)) || f.foes.find(t => !t.marks && t.id === f.mem.qTarget);
      if (hooked && f.cast('Q',hooked,hooked.position,1500)) return;
    }
    if (e.championId === 'renata_glasc' && f.ready('E') && d <= f.reach('E') + 60 && f.cast('E', e)) return;
    if (f.shot('Q',e)) { f.mem.qTarget = e.id; return; }
    return flow(f,['E','R']);
};