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
  const guard = carry || ally;
  if (guard) {
    const ratio = guard.hp / guard.maxHp;
    if (ratio < 0.62 || h.hp < h.maxHp*0.45) {
      if (tryActive('locket', f.here)) return;
    }
    if (ratio < 0.78) {
      const mid = guard.position;
      if (tryActive('redemption', mid)) return;
    }
  }
  const pokeWar = f.foes.some(t => ['sona','karma','lulu','nami','lux','seraphine','milio'].includes(t.championId));
  if (guard && f.ready('E') && f.dist(f.here, guard.position) <= 800) {
    const diverNear = f.foes.some(t => f.dist(t.position, guard.position) <= 650);
    const shieldLine = pokeWar ? 0.92 : 0.88;
    if (guard.hp<guard.maxHp*0.985 && f.dist(f.here,guard.position)<=800 && f.foes.some(t=>f.dist(t.position,guard.position)<=900)) { if (f.use('E', guard)) return; }
    if ((diverNear || guard.hp < guard.maxHp*shieldLine || (e && f.dist(e.position, guard.position) <= 700)) && f.use('E', guard)) return;
  }
  if (guard) {
    const divers = f.foes.filter(t => f.dist(t.position, guard.position) <= 550);
    if (divers.length >= 1 && f.ready('R')) {
      const close = divers.filter(t => f.dist(f.here, t.position) <= 725).length;
      if ((close >= 1 && guard.hp < guard.maxHp*0.6) || close >= 2) {
        if (f.cast('R')) return;
      }
    }
    if (divers.length) {
      const peeler = divers.slice().sort((a,b) => f.dist(a.position, guard.position)-f.dist(b.position, guard.position))[0];
      if (peeler.shield < 300 && f.shot('Q', peeler)) return;
      if (f.ready('W') && f.use('W', peeler)) return;
    }
  }
  if (h.hp < h.maxHp*0.35) {
    const melee = f.foes.find(t => f.dist(f.here, t.position) <= 700);
    if (melee && f.ready('R') && f.cast('R')) return;
  }
  if (e) {
    if (e.shield < 300 && f.shot('Q', e)) return;
    if (f.ready('W') && f.use('W', e)) return;
  }
  return flow(f, ['E','W','Q','R']);
};
