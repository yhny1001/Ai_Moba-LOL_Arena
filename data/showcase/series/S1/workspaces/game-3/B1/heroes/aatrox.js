module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  if (!(h.transformedUntil > f.tick) && d < 720 &&
      (e.hp < e.maxHp*0.75 || f.cluster(450,800) || h.hp < h.maxHp*0.68 || f.foes.length >= 2) && f.cast('R')) return;
  const qStage = h.skills.Q.stage || 0;
  if (f.ready('W') && d <= f.reach('W') && (qStage === 1 || (!qStage && d > 480)) && f.shot('W',e)) return;
  if (!qStage && !f.ready('E') && d <= h.stats.attackRange + 43 && f.aa(e)) return;
  const stage = f.stage('Q');
  const vel = e.velocity || {x:0,y:0}, lead = qStage === 2 ? 5 : 7;
  const aim = {
    x: Math.round(Math.max(0, Math.min(16000, e.position.x + vel.x * lead))),
    y: Math.round(Math.max(0, Math.min(16000, e.position.y + vel.y * lead)))
  };
  if (stage && f.ready('Q')) {
    const zone = stage.sweetSpot?.geometry || stage.geometry;
    const ideal = zone.forwardOffset ?? ((zone.innerRadius + zone.radius)/2 || (zone.range || zone.radius)*0.8);
    const desired = f.offset(aim,f.here,ideal);
    const dash = f.ready('E') ? (f.primitive('E','P07')?.dashDistance || 300) : 0;
    const qReach = f.reach('Q');
    const prevMove = f.action.move;
    let dashed = false;
    if (!f.order.hold && !f.order.laneDisengage && d <= qReach + dash && Math.abs(d-ideal) > 65 && f.safe(desired)) {
      if (dash > 0) {
        const landing = f.offset(f.here,desired,Math.min(dash,f.dist(f.here,desired)));
        if (f.ctx.nav.isWalkable(landing) && f.safe(landing)) dashed = f.cast('E',undefined,landing,dash+1,f.here,true);
      }
      if (dashed || d <= qReach + 35) f.action.move = {mode:'path_to',target:desired};
    }
    const castLim = qReach + (dashed ? dash : 0);
    const pt = f.dist(f.here,aim) <= castLim ? aim : e.position;
    if (f.cast('Q',e,pt,castLim)) return;
    if (!dashed) f.action.move = prevMove;
  }
  if (f.ready('W') && d <= f.reach('W') && f.shot('W',e)) return;
  if (f.aa(e)) return;
  // Kite melee juggernauts at Q1/Q2 spacing while Q is cooling down instead of face-tanking bleed stacks.
  if (e.attackRange < 300 && h.skills.Q.cooldownTicks > 0 && d < 320 && h.hp < h.maxHp*0.82 && e.hp > e.maxHp*0.30 && !(h.transformedUntil > f.tick && h.hp > h.maxHp*0.45)) {
    const kite = f.offset(e.position,f.here,380);
    if (f.safe(kite) && f.ctx.nav.isWalkable(kite)) f.action.move = {mode:'path_to',target:kite};
  }
  return flow(f,['W','Q']);
};