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
  const carry = f.ctx.allies.find(a => a.hp > 0 && a.seatId[1] === '4' && f.dist(f.here, a.position) <= 900) || ally;
  if (carry) {
    const _r = carry.hp / carry.maxHp;
    const _near = f.foes.filter(t => f.dist(t.position, carry.position) <= 700).length;
    if ((_r < 0.70 || _near >= 2 && _r < 0.88 || h.hp < h.maxHp*0.48) && tryActive('locket', f.here)) return;
    if ((_r < 0.80 || _near >= 1 && _r < 0.88) && tryActive('redemption', carry.position)) return;
  } else if (h.hp < h.maxHp*0.48 && tryActive('locket', f.here)) return;
  if (carry && carry.hp < carry.maxHp*0.85 && f.ready('W') && f.use('W', carry)) return;
  if (e) {
    const c = f.cluster(300, 2000) || f.cluster(250, 2000);
    if (c && f.ready('R') && f.safe(c)) {
      const aim = {x: c.x, y: c.y};
      if (f.cast('R', undefined, aim)) return;
    }
    if (f.shot('Q', e)) return;
    if (f.shot('E', e)) return;
    if (!f.ready('Q') && !f.ready('E') && carry && f.ready('W') && f.use('W', carry)) return;
  } else if (carry && carry.hp < carry.maxHp*0.6 && f.ready('W') && f.use('W', carry)) return;
  return flow(f, ['Q','E','W','R']);
};
