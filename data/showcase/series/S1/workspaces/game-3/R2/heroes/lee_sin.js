module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const side = h.seatId[0] === 'B' ? 'blue' : 'red';
  // G3: 5/4/1 into a Sunfire+Thornmail Zac with 11 recalls. Safeguard's shield is the clear
  // sustain, so spend W on a body between camps instead of walking home at 60% HP.
  if (h.hp < h.maxHp*0.80 && f.ready('W') && (!e || d > 640)) {
    const body = f.ctx.allies.find(a => a.hp && f.dist(a.position,f.here) <= 690) ||
      f.sense.minions.find(m => m.side === side && m.hp > 0 && f.dist(m.position,f.here) <= 690);
    if (body && f.cast('W',body)) return;
    if (f.cast('W',h,f.here)) return;
  }
  if (!e) return;
  const friends = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(a.position,e.position) <= 1000).length;
  // A stacked-armor bruiser is not a duel: never Resonating Strike into it without backup or a kill.
  const wall = t => (t.armor >= 110 || t.maxHp > h.maxHp*1.55) && t.hp > t.maxHp*0.42 &&
    !friends && !f.executes('Q',t);
  if (f.recast('Q')) {
    const tagged = f.foes.find(t => f.mark(t,/sonic|resonat|blindmonk|lee.*q/i));
    // G2: 10/5/0 with zero assists — the deaths were solo Resonating Strikes into healthy duos.
    if (tagged && !wall(tagged) && (friends || tagged.hp < tagged.maxHp*0.45 || f.executes('Q',tagged)) &&
        f.cast('Q',tagged,tagged.position,1300)) return;
  }
  const other = f.foes.find(t => t.id !== e.id && f.dist(t.position,e.position) < 900);
  if (other && d <= 375 && f.ready('R')) {
    const line = {x:e.position.x-f.here.x,y:e.position.y-f.here.y};
    if (f.hitsLine(e.position,line,other.position,900,180) && f.cast('R',e,e.position,375)) return;
    const behind = f.offset(other.position,e.position,f.dist(other.position,e.position)+160);
    const ward = f.sense.wards.find(w => w.side === side && f.dist(w.position,behind) < 140);
    if (ward && f.cast('W',ward,ward.position,700)) return;
    if (!ward && h.wardCharges && !h.wardCooldownTicks && f.ready('W') && f.dist(f.here,behind) <= 600 &&
        f.ctx.nav.isWalkable(behind) && f.safe(behind)) { f.action.cast = {slot:'WARD',targetPos:behind}; return; }
  }
  if (!f.recast('Q') && !wall(e) && f.shot('Q',e)) return;
  // Kick the tank off my carry rather than trading autos into 200 armor.
  if (d <= 375 && (f.executes('R',e) || h.hp < h.maxHp*0.5 || other || wall(e) ||
      f.ctx.allies.some(a => a.championId === 'yasuo' && a.hp && a.skills.R.rank && !a.skills.R.cooldownTicks)) &&
      f.cast('R',e)) return;
  // Tempest slows and reveals: it is the glue between the passive-empowered autos.
  if (d <= 430 && h.attackCooldownTicks && f.use('E')) return;
  if (f.aa(e)) return;
  return flow(f,['E','W']);
};
