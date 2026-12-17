module.exports = (f,allowed) => {
  const bag = f.h.inventory || [];
  const locket = bag.find(i => i && i.itemId === 'locket' && !i.cooldownTicks);
  const red = bag.find(i => i && i.itemId === 'redemption' && !i.cooldownTicks);
  const foesNear = f.foes.filter(e => f.dist(f.here,e.position) <= 900).length;
  if ((locket || red) && (f.ally || foesNear >= 2) && !f.action.instantCast) {
    const hurt = f.ally || f.ctx.allies.filter(a => a.hp > 0 && f.dist(f.here,a.position) <= 1100)
      .sort((a,b) => a.hp/a.maxHp-b.hp/b.maxHp)[0];
    const trigger = hurt && hurt.hp < hurt.maxHp*0.68 && foesNear >= 1;
    const peel = foesNear >= 2 && f.h.hp < f.h.maxHp*0.75;
    if (trigger || peel) {
      const pick = (hurt && hurt.hp < hurt.maxHp*0.5 && red) || (locket && peel) ? (locket||red) : (red||locket);
      if (pick) f.action.instantCast = {slot:'ITEM_ACTIVE',targetUnitId:pick.itemId,targetPos:{...(hurt?hurt.position:f.here)}};
    }
  }
  const carry = f.ctx.allies.filter(a => a.hp > 0 && a.seatId[1] !== '5')
    .sort((a,b) => f.dist(f.here,a.position)-f.dist(f.here,b.position))[0];
  const anchor = f.ally || carry;
  if (anchor) {
    const diver = f.foes.filter(e => f.dist(e.position,anchor.position) <= 550)
      .sort((a,b) => f.dist(anchor.position,a.position)-f.dist(anchor.position,b.position))[0];
    if (diver) {
      if (f.shot('Q',diver)) return;
      if (f.use('E',diver)) return;
      if (f.aa(diver)) return;
    }
  }
  if (f.ally) {
    if (f.use('W',f.ally)) return;
    if (f.use('E',f.ally)) return;
    if (f.use('R',f.ally)) return;
  }
  return f.sequence(f.ally ? ['Q','W','E','R'] : ['Q','E','W','R'],allowed);
};
