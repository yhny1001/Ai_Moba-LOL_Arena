module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const range = h.stats.attackRange, isMega = range < 350 || h.transformedUntil > f.tick, vel = e.velocity || {x:0,y:0};
  const lead = ticks => ({
    x: Math.round(Math.max(0, Math.min(16000, e.position.x + vel.x * ticks))),
    y: Math.round(Math.max(0, Math.min(16000, e.position.y + vel.y * ticks)))
  });
  const slam = f.primitive('R','P25'), rReach = f.reach('R') || 590;
  const rHits = f.foes.filter(t => f.dist(f.here,t.position) <= rReach).length;
  if (f.ready('R') && d <= rReach && (rHits >= 2 || (slam && f.wallBehind(e,slam)) || f.executes('R',e) || (d <= Math.min(rReach, 460) && (e.hp < e.maxHp*0.48 || h.hp < h.maxHp*(isMega ? 0.48 : 0.54))))) {
    let slamAim = e.position;
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4;
      let hitWall = false;
      for (const distWall of [200, 340, 460]) {
        const wp = {x:Math.round(Math.max(0,Math.min(16000,e.position.x+Math.cos(a)*distWall))),y:Math.round(Math.max(0,Math.min(16000,e.position.y+Math.sin(a)*distWall)))};
        if (!f.ctx.nav.isWalkable(wp)) { hitWall = true; break; }
      }
      if (hitWall) {
        slamAim = {x:Math.round(Math.max(0,Math.min(16000,f.here.x+Math.cos(a)*Math.min(rReach-20,380)))),y:Math.round(Math.max(0,Math.min(16000,f.here.y+Math.sin(a)*Math.min(rReach-20,380))))};
        break;
      }
    }
    if (f.cast('R',e,slamAim,rReach)) return;
  }
  const eDash = f.primitive('E','P07')?.dashDistance || f.reach('E') || 475;
  if (isMega) {
    const alliesNear = 1 + f.ctx.allies.filter(a => a.hp > 0 && f.dist(a.position, e.position) <= 1050).length;
    const foesNear = f.foes.filter(t => f.dist(t.position, e.position) <= 1050).length;
    if (f.ready('W') && d <= (f.reach('W') || 525) && f.use('W',e)) return;
    if (f.ready('Q') && d <= Math.min(f.reach('Q') || 1050, 1050) && f.shot('Q',e)) return;
    if (f.ready('E') && d > range + 50 && d <= eDash + range + 40 && ((!f.order.hold && !f.order.disengaging && h.hp >= h.maxHp*0.48 && alliesNear >= foesNear) || f.executes('E',e))) {
      const pt = lead(4), dest = f.dist(f.here,pt) <= eDash ? pt : f.offset(f.here,pt,Math.max(40,eDash-8));
      if (f.safe(dest) && f.ctx.nav.isWalkable(dest) && f.cast('E',undefined,dest,eDash+2)) return;
    }
    if (f.aa(e)) return;
    return;
  }
  const eSpec = f.ctx.tactics?.heroSpec?.(e.championId), eKit = eSpec?.kit || eSpec;
  const hasPrim = ids => Boolean(eKit && ['Q','W','E','R'].some(k => eKit[k]?.primitives?.some(p => ids.includes(p.id))));
  const malphRThreat = (e.level || 1) >= 6 && Boolean(eKit?.R?.primitives?.some(p => p.id === 'P20'));
  const pullThreat = malphRThreat || ((e.attackRange || 175) < 300 && hasPrim(['P21', 'P25', 'P20', 'P12']));
  const hopRange = malphRThreat ? 520 : pullThreat ? 445 : 375, hopWarn = malphRThreat ? 600 : pullThreat ? 495 : 430;
  const isRangedFoe = (e.attackRange || 175) >= 300;
  const rangedDanger = isRangedFoe && d < (e.attackRange || 550) + 90 && (h.hp < h.maxHp*0.50 || (f.foes.length >= 2 && h.hp < h.maxHp*0.78) || (h.hp/h.maxHp + 0.20 < e.hp/e.maxHp && h.hp < h.maxHp*0.68));
  const foeCast = Boolean(e.observedCasts?.some(c => f.tick - c.tick <= 12));
  const realThreat = foeCast || f.foes.length >= 2 || (h.hp / h.maxHp + 0.15 < e.hp / e.maxHp) || (f.order.minionAggro || 0) >= 2 || (f.ctx.tactics?.ccLockTicks?.(e.id) || 0) > 0;
  if (f.ready('E') && (!isRangedFoe && (d < hopRange && (h.hp < h.maxHp*0.66 || realThreat && h.hp < h.maxHp*0.82 || d < 230 && h.hp < h.maxHp*0.78) || (d < hopWarn && (h.hp < h.maxHp*0.62 && realThreat || f.foes.length >= 2))) || rangedDanger || h.hp < h.maxHp*0.35 && f.foes.length >= 2 && d < 620)) {
    const baseA = Math.atan2(f.here.y - e.position.y, f.here.x - e.position.x), step = Math.min(eDash - 12, 370);
    const home = h.seatId[0] === 'B' ? {x:1620,y:1620} : {x:14380,y:14380};
    const mkHop = deg => {
      const a = baseA + deg * Math.PI / 180;
      return {x:Math.round(Math.max(0,Math.min(16000,f.here.x+Math.cos(a)*step))),y:Math.round(Math.max(0,Math.min(16000,f.here.y+Math.sin(a)*step)))};
    };
    const rankHop = (a,b) => (f.dist(b,e.position) - f.dist(b,home)*0.25) - (f.dist(a,e.position) - f.dist(a,home)*0.25);
    let hops = [0, 35, -35, 70, -70, 110, -110].map(mkHop)
      .filter(hop => f.dist(hop,e.position) > d + 115 && f.safe(hop) && f.ctx.nav.isWalkable(hop)).sort(rankHop);
    if (!hops.length) {
      hops = [0, 45, -45, 90, -90, 135, -135, 180].map(mkHop)
        .filter(hop => f.dist(hop,e.position) > d + 40 && f.safe(hop) && f.ctx.nav.isWalkable(hop)).sort(rankHop);
    }
    if (hops[0] && f.cast('E',undefined,hops[0],eDash+2)) return;
  }
  if (f.ready('Q') && d <= Math.min(f.reach('Q') || 1100, 1050) && f.shot('Q',e)) return;
  const respectPull = pullThreat && !f.ready('E') && h.hp < h.maxHp*0.72 && e.hp > e.maxHp*0.35 && d < 535;
  if (respectPull) {
    const kite = f.offset(e.position, f.here, 550);
    if (f.safe(kite) && f.ctx.nav.isWalkable(kite)) f.action.move = {mode:'step_dir', dir:{x:kite.x - f.here.x, y:kite.y - f.here.y}};
    return;
  }
  if (f.aa(e)) return;
  const wPrim = f.primitive('W','P22'), wStacks = f.mark(e,/hyper|gnar/i,wPrim?.markId);
  if (f.ready('W') && d <= (f.reach('W') || range + 43) && (wStacks >= (wPrim?.maxStacks || 3) || f.executes('W',e)) && f.use('W',e)) return;
  if (f.ready('E') && !malphRThreat && f.foes.length === 1 && e.hp < e.maxHp*0.28 && h.hp >= h.maxHp*0.58 && d > range + 50 && d <= eDash + range - 30) {
    const dest = f.offset(f.here, e.position, Math.min(eDash - 8, Math.max(80, d - range + 60)));
    if (f.safe(dest) && f.ctx.nav.isWalkable(dest) && f.cast('E', undefined, dest, eDash + 2)) return;
  }
  if (h.attackCooldownTicks > 0 && !h.attackWindupTicks && (!isRangedFoe && d < (pullThreat ? Math.max(range + 40, 480) : range - 15) || isRangedFoe && (h.hp < h.maxHp*0.65 || (e.attackRange || 550) > range) && d < Math.max(range, e.attackRange || 550) + 40)) {
    const kite = f.offset(e.position, f.here, isRangedFoe ? Math.max(range + 80, (e.attackRange || 550) + 70) : (pullThreat ? Math.max(range + 60, 520) : range + 20));
    if (f.safe(kite) && f.ctx.nav.isWalkable(kite)) f.action.move = {mode:'step_dir', dir:{x:kite.x - f.here.x, y:kite.y - f.here.y}};
  }
};
