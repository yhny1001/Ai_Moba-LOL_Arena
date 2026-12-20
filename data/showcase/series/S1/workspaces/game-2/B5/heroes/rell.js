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
  if (ally) {
    const ratio = ally.hp / ally.maxHp;
    const near = f.foes.filter(t => f.dist(t.position, ally.position) <= 700);
    if ((ratio < 0.60 || near.length >= 2 && ratio < 0.82 || h.hp < h.maxHp*0.48) && tryActive('locket', f.here)) return;
    if ((ratio < 0.72 || near.length >= 1 && ratio < 0.86) && tryActive('redemption', ally.position)) return;
    if (ratio < 0.65 && tryActive('mikaels_blessing', ally.position)) return;
    const pokeWar = f.foes.some(t => ['karma','lux','lulu','sona','nami','xerath','vel_koz'].includes(t.championId));
    if (pokeWar && f.ready('E') && f.dist(f.here, ally.position) <= 800 && ratio < 0.94) {
      if (f.use('E')) return;
    }
    const diver = near.slice().sort((a,b) => f.dist(a.position, ally.position)-f.dist(b.position, ally.position))[0];
    if (diver) {
      if (f.ready('Q') && f.dist(f.here, diver.position) <= f.reach('Q') && f.shot('Q', diver)) return;
      if (f.ready('W') && f.dist(f.here, diver.position) <= 450 && f.cast('W', undefined, diver.position)) return;
      if (f.ready('E') && f.dist(f.here, ally.position) <= 800 && f.use('E')) return;
      if (f.ready('R') && f.foes.filter(t => f.dist(f.here, t.position) <= 425).length >= 2 && f.cast('R')) return;
    }
    if (f.ready('E') && ratio < 0.85 && f.dist(f.here, ally.position) <= 800 && near.length) {
      if (f.use('E')) return;
    }
  } else if (h.hp < h.maxHp*0.48) {
    if (tryActive('locket', f.here)) return;
  }
  if (e) {
    const c = f.cluster(300, 700);
    if (c && f.foes.filter(t => f.dist(t.position, c) <= 300).length >= 2 && f.ready('W')) {
      if (f.cast('W', undefined, c)) return;
    }
    if (f.ready('R') && f.foes.filter(t => f.dist(f.here, t.position) <= 400).length >= 2 && f.cast('R')) return;
    if (f.shot('Q', e)) return;
  }
  return flow(f, ['Q','W','E','R']);
};
