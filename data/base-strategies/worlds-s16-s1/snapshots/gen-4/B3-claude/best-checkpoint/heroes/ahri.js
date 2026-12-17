module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  // Charm is the setup: every other spell is only worth it after it lands.
  if (f.ready('E') && d <= f.reach('E') && f.shot('E',e)) return;
  const prey = f.foes.find(t => t.hp > 0 && f.dist(f.here,t.position) <= f.reach('Q') &&
    (f.executes('Q',t) || f.executes('W',t)));
  if (prey && f.shot('Q',prey)) return;
  // G3 Ahri: CS@10 17 vs 33 with low damage. Orb of Deception pierces, so it fires first when
  // the line to the laner also crosses a creep that the orb kills: farm and poke in one cast.
  if (f.ready('Q') && d <= f.reach('Q') && h.mana > h.maxMana*0.30) {
    const mySide = h.seatId[0] === 'B' ? 'blue' : 'red';
    const dir = {x:e.position.x-f.here.x,y:e.position.y-f.here.y};
    const creeps = (f.sense.minions || []).filter(m => m.hp > 0 && m.side !== mySide &&
      f.hitsLine(f.here,dir,m.position,f.reach('Q'),60) && f.ctx.math.estimateDamage('Q',m.id) >= m.hp).length;
    if (creeps >= 1 && f.shot('Q',e)) return;
  }
  if (f.shot('Q',e)) return;
  if (d <= f.reach('W') && f.cast('W',e,e.position)) return;
  // Spirit Rush is an escape first; only dive with it when the kill is already there.
  // G4: Talon finished us at 21k with Spirit Rush still off cooldown. Leave before the burst lands.
  const bursted = e && e.hp > h.hp && f.dist(f.here,e.position) <= 550 &&
    (e.attackDamage || 0) + (e.abilityPower || 0) > h.hp*0.55;
  // G3 Ahri went 6/9: two bodies on us at 55% HP was already a death, the old 45% exit came late.
  const swarmed = f.foes.filter(t => f.dist(f.here,t.position) <= 650).length >= 2;
  if (f.ready('R') && (h.hp < h.maxHp*0.45 || bursted && h.hp < h.maxHp*0.60 || swarmed && h.hp < h.maxHp*0.62)) {
    const exit = f.offset(f.here,e.position,-Math.max(300,f.reach('R')));
    if (f.safe(exit) && f.ctx.nav.isWalkable(exit) && f.cast('R',undefined,exit,Infinity)) return;
  }
  return flow(f,['Q','W']);
};
