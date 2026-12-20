module.exports = (f, flow) => {
  const h = f.h, e = f.enemy;
  const ally = f.ally || f.ctx.allies.filter(a => a.hp > 0 && f.dist(f.here, a.position) <= 2500).sort((a,b) => a.hp/a.maxHp - b.hp/b.maxHp)[0];
  const tryActive = (id, pos) => {
    const it = h.inventory && h.inventory.find(i => i && i.itemId === id && !i.cooldownTicks);
    if (it && !f.action.instantCast && !f.action.cast) {
      f.action.instantCast = {slot:'ITEM_ACTIVE', targetUnitId:id, ...(pos ? {targetPos:pos} : {})};
      return true;
    }
    return false;
  };
  if (h.hp < h.maxHp*0.55 && tryActive('locket', f.here)) return;
  const hookFoe = f.foes.some(t => ['thresh','blitzcrank','nautilus','pyke','morgana','leona'].includes(t.championId));
  if (ally) {
    const r = ally.hp / ally.maxHp;
    const cc = ally.cleanseable;
    const near = f.foes.filter(t => f.dist(t.position, ally.position) <= 700).length;
    const hookPressured = hookFoe && f.foes.some(t => f.dist(t.position, ally.position) <= 950);
    if ((r < 0.80 || cc || near >= 2 || h.hp < h.maxHp*0.5) && f.ready('R') && f.dist(f.here, ally.position) <= 900) {
      if (f.cast('R')) return;
    }
    if (r < 0.85 && f.dist(f.here, ally.position) <= 2200 && f.foes.some(t => f.dist(t.position, ally.position) <= 700) && tryActive('redemption', ally.position)) return;
    if (r < 0.70 && f.foes.some(t => f.dist(f.here, t.position) <= 900) && tryActive('locket', f.here)) return;
    if (f.ready('E') && f.dist(f.here, ally.position) <= 800 && (r < 0.95 || near >= 1 || hookPressured && r < 0.97)) {
      if (f.use('E', ally)) return;
    }
    if (f.ready('W') && f.dist(f.here, ally.position) <= 900 && r < 0.88) {
      if (f.use('W', ally)) return;
    }
    const diver = f.foes.filter(t => f.dist(t.position, ally.position) <= 550).sort((a,b) => f.dist(a.position, ally.position)-f.dist(b.position, ally.position))[0];
    if (diver && f.shot('Q', diver)) return;
  } else if (h.hp < h.maxHp*0.6 && tryActive('redemption', f.here)) return;
  if (e && e.shield < 300 && h.hp > h.maxHp*0.45 && f.shot('Q', e)) return;
  return flow(f, ['E','W','Q','R']);
};
