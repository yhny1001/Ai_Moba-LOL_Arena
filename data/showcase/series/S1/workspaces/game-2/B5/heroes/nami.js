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
  const carry = f.ctx.allies.find(a => a.hp > 0 && a.seatId[1] === '4' && f.dist(f.here, a.position) <= 1100) || ally;
  const ccAlly = f.ctx.allies.find(a => a.hp > 0 && a.cleanseable && f.dist(f.here, a.position) <= 1100);
  if (ccAlly && tryActive('mikaels_blessing', ccAlly.position)) return;
  const focusAlly = carry || ally;
  if (focusAlly) {
    const ratio = focusAlly.hp / focusAlly.maxHp;
    if (ratio < 0.62 || h.hp < h.maxHp*0.45) {
      if (tryActive('locket', f.here)) return;
    }
    if (ratio < 0.75 && f.dist(f.here, focusAlly.position) <= 2200) {
      if (tryActive('redemption', focusAlly.position)) return;
    }
  } else if (h.hp < h.maxHp*0.5) {
    if (tryActive('locket', f.here)) return;
  }
  if (focusAlly && f.ready('W') && f.dist(f.here, focusAlly.position) <= 875) {
    const pokeWar = f.foes.some(t => ['sona','lulu','karma','lux'].includes(t.championId));
    if (focusAlly.hp < focusAlly.maxHp*(pokeWar ? 0.90 : 0.82) && f.use('W', focusAlly)) return;
  }
  if (focusAlly && f.ready('E') && f.dist(f.here, focusAlly.position) <= 800) {
    const pressured = e && f.dist(e.position, focusAlly.position) <= 850;
    if ((pressured || focusAlly.hp < focusAlly.maxHp*0.9) && f.use('E', focusAlly)) return;
  }
  if (focusAlly) {
    const diver = f.foes.find(t => f.dist(t.position, focusAlly.position) <= 520 && t.shield < 250);
    if (diver) {
      if (f.shot('Q', diver)) return;
      if (f.ready('R') && f.dist(f.here, diver.position) <= 2550) {
        const through = f.offset(diver.position, focusAlly.position, -420);
        if (f.cast('R', undefined, f.ctx.nav.isWalkable(through) ? through : diver.position)) return;
      }
    }
  }
  if (e) {
    if (e.shield < 300 && f.shot('Q', e)) return;
    const c = f.cluster(300, 2200);
    if (c && f.ready('R')) {
      const hits = f.foes.filter(t => f.dist(t.position, c) <= 350).length;
      if (hits >= 2 && f.cast('R', undefined, c)) return;
    }
    if (e.hp < e.maxHp*0.3 && f.ready('R') && f.shot('R', e)) return;
    if (!f.ready('Q') && carry && carry.hp < carry.maxHp*0.7 && f.ready('W') && f.use('W', carry)) return;
  } else if (carry && carry.hp < carry.maxHp*0.7 && f.ready('W') && f.use('W', carry)) return;
  return flow(f, ['W','E','Q','R']);
};
