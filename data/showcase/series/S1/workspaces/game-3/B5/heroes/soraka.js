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
  const lowAllies = f.ctx.allies.filter(a => a.hp > 0 && a.hp < a.maxHp*0.72 && f.dist(f.here, a.position) <= 25000);
  if (guard) {
    const r = guard.hp / guard.maxHp;
    const near = f.foes.filter(t => f.dist(t.position, guard.position) <= 700);
    if ((r < 0.62 || near.length >= 2 && r < 0.86 || h.hp < h.maxHp*0.48) && tryActive('locket', f.here)) return;
    if ((r < 0.78 || near.length >= 1 && r < 0.88) && tryActive('redemption', guard.position)) return;
    if (r < 0.65 && tryActive('mikaels_blessing', guard.position)) return;
  } else if (h.hp < h.maxHp*0.5 && tryActive('locket', f.here)) return;
  if (f.ready('R')) {
    const dying = guard && guard.hp < guard.maxHp*0.58;
    const teamLow = f.ctx.allies.filter(a => a.hp > 0 && a.hp < a.maxHp*0.62).length >= 2;
    const selfCrit = h.hp < h.maxHp*0.45 && f.foes.some(t => f.dist(t.position, f.here) <= 850);
    if (dying || teamLow || selfCrit) {
      if (f.cast('R')) return;
    }
  }
  if (guard && f.ready('W') && f.dist(f.here, guard.position) <= 550) {
    const r = guard.hp / guard.maxHp;
    const selfSafe = h.hp > h.maxHp*0.20;
    const pokeWar = f.foes.some(t => ['karma','sona','lulu','nami','lux','milio','seraphine'].includes(t.championId));
    const urgent = r < (pokeWar ? 0.92 : 0.88) && (r < (pokeWar ? 0.86 : 0.80) || f.foes.some(t => f.dist(t.position, guard.position) <= 700));
    if (selfSafe && urgent && f.use('W', guard)) return;
    if (h.hp > h.maxHp*0.45 && r < 0.94 && f.use('W', guard)) return;
  }
  if (e) {
    const c = f.cluster(260, 925);
    if (c && f.ready('E') && f.cast('E', undefined, c)) return;
    const diver = guard ? f.foes.filter(t => f.dist(t.position, guard.position) <= 550).sort((a,b) => f.dist(a.position, guard.position)-f.dist(b.position, guard.position))[0] : undefined;
    if (diver && f.ready('E') && f.cast('E', diver, diver.position)) return;
    if (diver && diver.shield < 300 && f.cast('Q', diver, diver.position)) return;
    if (e.shield < 300 && f.cast('Q', e, e.position)) return;
    if (f.ready('E') && e.hp < e.maxHp*0.6 && f.cast('E', e, e.position)) return;
  } else if (guard && guard.hp < guard.maxHp*0.6 && f.ready('W') && h.hp > h.maxHp*0.3 && f.dist(f.here, guard.position) <= 550 && f.use('W', guard)) return;
  return flow(f, ['W','Q','E','R']);
};
