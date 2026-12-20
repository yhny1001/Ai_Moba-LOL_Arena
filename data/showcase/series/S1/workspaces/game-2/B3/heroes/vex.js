module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  if (!e) return;
  const d = f.dist(f.here,e.position);
  const held = t => (t.stunnedTicks || 0) > 0 || (t.rootedTicks || 0) > 0 || (t.fearedTicks || 0) > 0 || (t.charmedTicks || 0) > 0 || t.airborneTicks > 0;
  const ahead = (t,k,cap) => {
    const v = t.velocity || {x:0,y:0}, s = Math.hypot(v.x,v.y), m = held(t) || !s ? 0 : Math.min(k,cap/s);
    return {x:Math.max(0,Math.min(16000,Math.round(t.position.x+v.x*m))),y:Math.max(0,Math.min(16000,Math.round(t.position.y+v.y*m)))};
  };
  const crowd = t => f.foes.filter(o => f.dist(o.position,t.position) <= 750).length;
  const backup = t => f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(a.position,t.position) <= 900).length;
  if (f.recast('R')) {
    // The recast dashes onto the marked body: only for a kill, or a straggler the team already collapsed on.
    const m = f.foes.find(t => f.mark(t,null,'vex_r') > 0) || f.foes.find(t => t.id === f.mem.RTarget);
    if (m && h.hp > h.maxHp*0.35 && crowd(m) <= backup(m)+1 &&
        (f.executes('R',m) || m.hp < m.maxHp*0.3 && crowd(m) <= backup(m)) && f.use('R',m)) return;
  } else if (f.ready('R') && d <= 1500 && h.hp > h.maxHp*0.45 && crowd(e) <= backup(e)+1 &&
      (e.hp < e.maxHp*0.5 || backup(e) && e.hp < e.maxHp*0.7) && f.shot('R',e)) return;
  const w = f.primitive('W','P04'), wr = (w?.radius || 475)-45, lag = (w?.castDelayTicks || 5)+(w?.detonationTicks || 1);
  const inW = f.foes.filter(t => f.dist(f.here,t.position) <= wr+20 && f.dist(f.here,ahead(t,lag,200)) <= wr);
  if (f.ready('W') && (inW.length >= 2 || inW.length && (h.hp < h.maxHp*0.7 || (inW[0].attackRange || 175) < 350 || f.executes('W',inW[0])) ||
      f.incoming() && h.hp < h.maxHp*0.5) && f.cast('W')) return;
  const ep = f.primitive('E','P04'), er = ep?.radius || 250, eReach = f.reach('E');
  if (f.ready('E') && d <= eReach+er*0.5) {
    let p = ahead(e,(ep?.castDelayTicks || 5)+(ep?.detonationTicks || 1),er*0.6);
    if (f.dist(f.here,p) > eReach) { const s = f.offset(f.here,p,eReach-5); p = {x:Math.round(s.x),y:Math.round(s.y)}; }
    if (f.dist(p,e.position) <= er-20 && f.cast('E',e,p)) return;
  }
  if (f.ready('Q') && d <= f.reach('Q')-80 && f.shot('Q',e)) return;
  return flow(f,['Q']);
};
