module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  // Spirit Rush escape is evaluated FIRST: low HP must never spend the tick on E/Q/W.
  const near = f.foes.filter(t => f.dist(f.here,t.position) <= 700);
  const bursted = e.hp > h.hp && d <= 550 && (e.attackDamage || 0) + (e.abilityPower || 0) > h.hp*0.55;
  const swarmed = f.foes.filter(t => f.dist(f.here,t.position) <= 650).length >= 2;
  if (near.length && f.ready('R') && (h.hp < h.maxHp*0.5 || bursted && h.hp < h.maxHp*0.62 || swarmed && h.hp < h.maxHp*0.62)) {
    const home = f.order.retreat || f.order.fountain;
    let best, score = -Infinity;
    for (let i=0;i<8;i++) for (const r of [450,320]) {
      const a = i*Math.PI/4;
      const p = {x:Math.round(f.here.x+r*Math.cos(a)),y:Math.round(f.here.y+r*Math.sin(a))};
      if (p.x<0 || p.y<0 || p.x>16000 || p.y>16000 || !f.ctx.nav.isWalkable(p) || !f.safe(p)) continue;
      const clear = Math.min(...near.map(t => f.dist(p,t.position)));
      const s = clear - f.dist(p,home)*0.25;
      if (s > score) { score = s; best = p; }
    }
    if (best && f.cast('R',undefined,best,Infinity)) return;
  }
  if (f.ready('E') && d <= f.reach('E') && f.shot('E',e)) return;
  const prey = f.foes.find(t => t.hp > 0 && f.dist(f.here,t.position) <= f.reach('Q') &&
    (f.executes('Q',t) || f.executes('W',t)));
  if (prey && f.shot('Q',prey)) return;
  if (f.ready('Q') && d <= f.reach('Q') && h.mana > h.maxMana*0.30) {
    const mySide = h.seatId[0] === 'B' ? 'blue' : 'red';
    const dir = {x:e.position.x-f.here.x,y:e.position.y-f.here.y};
    const creeps = (f.sense.minions || []).filter(m => m.hp > 0 && m.side !== mySide &&
      f.hitsLine(f.here,dir,m.position,f.reach('Q'),60) && f.ctx.math.estimateDamage('Q',m.id) >= m.hp).length;
    if (creeps >= 1 && f.shot('Q',e)) return;
  }
  if (f.shot('Q',e)) return;
  if (d <= f.reach('W') && f.cast('W',e,e.position)) return;
  return flow(f,['Q','W']);
};
