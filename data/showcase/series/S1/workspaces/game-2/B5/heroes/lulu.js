module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const carry = f.ctx.allies.find(a => a.hp > 0 && a.seatId[1] === '4' && f.dist(f.here, a.position) <= 1100) || f.ally;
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
  const guard = carry || f.ally;
  if (guard) {
    const r = guard.hp / guard.maxHp;
    const near = f.foes.filter(t => f.dist(t.position, guard.position) <= 700);
    if ((r < 0.60 || near.length >= 2 && r < 0.85 || h.hp < h.maxHp*0.48) && tryActive('locket', f.here)) return;
    if ((r < 0.74 || near.length >= 1 && r < 0.86) && f.dist(f.here, guard.position) <= 2200 && tryActive('redemption', guard.position)) return;
    if (r < 0.65 && tryActive('mikaels_blessing', guard.position)) return;
    const hookFoe = f.foes.some(t => ['blitzcrank','thresh','nautilus','pyke','morgana','rell','bard'].includes(t.championId));
    const pokeWar = f.foes.some(t => ['bard','karma','lux','sona','nami','xerath','vel_koz','milio','seraphine'].includes(t.championId));
    const shieldLine = pokeWar ? 0.94 : hookFoe ? 0.93 : 0.90;
    const diver = near.slice().sort((a,b) => f.dist(a.position, guard.position)-f.dist(b.position, guard.position))[0];
    if (diver) {
      if (f.ready('W') && f.dist(f.here, diver.position) <= 650 && f.cast('W', diver)) return;
      if (f.ready('E') && f.dist(f.here, guard.position) <= 650 && f.cast('E', guard)) return;
      if (f.ready('R') && f.dist(f.here, guard.position) <= 900 && (r < 0.62 || f.foes.filter(t => f.dist(t.position, guard.position) <= 400).length >= 2) && f.cast('R', guard)) return;
      if (diver.shield < 300 && f.shot('Q', diver)) return;
    }
    if (f.ready('E') && f.dist(f.here, guard.position) <= 650 && (r < shieldLine || near.length >= 1 || f.dist(f.here,f.enemy?.position||guard.position) <= 550) && f.cast('E', guard)) return;
    if (f.ready('W') && f.dist(f.here, guard.position) <= 650 && r < 0.88 && near.length === 0 && f.cast('W', guard)) return;
    if (r < 0.45 && f.ready('R') && f.dist(f.here, guard.position) <= 900 && f.cast('R', guard)) return;
  } else if (h.hp < h.maxHp*0.5 && tryActive('locket', f.here)) return;
  if (e) {
    if (e.shield < 300 && f.shot('Q', e)) return;
    if (guard && f.ready('E') && f.dist(e.position, guard.position) <= 600 && f.shot('E', e)) return;
  }
  return flow(f, ['E','W','Q','R']);
};
