module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  if (!e) return;
  const d = f.dist(f.here,e.position);
  const held = t => (t.stunnedTicks || 0) > 0 || (t.rootedTicks || 0) > 0 || (t.charmedTicks || 0) > 0 || t.airborneTicks > 0;
  const ahead = (t,k,cap) => {
    const v = t.velocity || {x:0,y:0}, s = Math.hypot(v.x,v.y), m = held(t) || !s ? 0 : Math.min(k,cap/s);
    return {x:Math.max(0,Math.min(16000,Math.round(t.position.x+v.x*m))),y:Math.max(0,Math.min(16000,Math.round(t.position.y+v.y*m)))};
  };
  if (f.recast('E') && f.use('E',e)) return;
  // Final Spark fires after its brace delay: aim at where the body will be, or straight at a bound one.
  const beam = f.primitive('R','P16');
  if (beam && f.ready('R')) {
    const lag = beam.castDelayTicks || 20, reach = f.reach('R')-120;
    const prey = f.foes.find(t => f.dist(f.here,t.position) <= reach && (f.executes('R',t) ||
      held(t) && t.hp < t.maxHp*0.6 ||
      t.hp < t.maxHp*0.45 && f.ctx.allies.some(a => a.hp > 0 && f.dist(a.position,t.position) <= a.stats.attackRange+150)));
    if (prey && f.cast('R',prey,ahead(prey,lag,lag*40))) return;
  }
  if (f.ready('Q') && d <= f.reach('Q')-60 && f.shot('Q',e)) return;
  const ep = f.primitive('E','P04'), er = ep?.radius || 310, eReach = f.reach('E');
  if (f.ready('E') && !f.recast('E') && d <= eReach+er*0.5) {
    let p = f.cluster(er-40,eReach) || ahead(e,10,er*0.55);
    if (f.dist(f.here,p) > eReach) { const s = f.offset(f.here,p,eReach-5); p = {x:Math.round(s.x),y:Math.round(s.y)}; }
    if (f.dist(p,e.position) <= er && f.cast('E',e,p)) return;
  }
  if (f.use('W',e)) return;
  return flow(f,['W']);
};
