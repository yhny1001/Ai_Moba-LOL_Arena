module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const kill = f.foes.find(t => f.executes('R',t) && f.dist(f.here,t.position) <= f.reach('R'));
    if (kill) {
      const delay = f.primitive('R','P15')?.castDelayTicks || 0;
      const aim = f.offset(kill.position,{x:kill.position.x+kill.velocity.x,y:kill.position.y+kill.velocity.y},
        Math.min(160,Math.hypot(kill.velocity.x,kill.velocity.y)*delay));
      if (f.cast('R',kill,aim) || f.cast('R',kill)) return;
    }
    if (!e) return;
    if (d <= 370 && f.cast('E',e,f.offset(f.here,e.position,d+90),550)) return;
    if (f.shot('Q',e)) return;
    return flow(f,['W']);
};