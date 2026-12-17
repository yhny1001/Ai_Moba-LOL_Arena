module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
    if (f.recast('Q')) {
      const tagged = f.foes.find(t => f.mark(t,/sonic|resonat|blindmonk|lee.*q/i));
      if (tagged && f.cast('Q',tagged,tagged.position,1300)) return;
    }
    const other = f.foes.find(t => t.id !== e.id && f.dist(t.position,e.position) < 900);
    if (other && d <= 375 && f.ready('R')) {
      const line = {x:e.position.x-f.here.x,y:e.position.y-f.here.y};
      if (f.hitsLine(e.position,line,other.position,900,180) && f.cast('R',e,e.position,375)) return;
      const behind = f.offset(other.position,e.position,f.dist(other.position,e.position)+160);
      const ward = f.sense.wards.find(w => w.side === (h.seatId[0] === 'B' ? 'blue':'red') && f.dist(w.position,behind) < 140);
      if (ward && f.cast('W',ward,ward.position,700)) return;
      if (!ward && h.wardCharges && !h.wardCooldownTicks && f.ready('W') && f.dist(f.here,behind) <= 600 &&
          f.ctx.nav.isWalkable(behind) && f.safe(behind)) { f.action.cast = {slot:'WARD',targetPos:behind}; return; }
    }
    if (!f.recast('Q') && f.shot('Q',e)) return;
    if (d <= 375 && (f.executes('R',e) || h.hp < h.maxHp*0.5 || other || f.ctx.allies.some(a =>
      a.championId === 'yasuo' && a.hp && a.skills.R.rank && !a.skills.R.cooldownTicks)) && f.cast('R',e)) return;
    return flow(f,['E']);
};