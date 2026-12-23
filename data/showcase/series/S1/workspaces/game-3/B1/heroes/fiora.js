module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const range = h.stats.attackRange, vel = e.velocity || {x:0,y:0};
  const mySide = h.seatId[0] === 'B' ? 'blue' : 'red';
  const urgentAoe = f.sense.activeSkillshots.some(s => {
    if (s.side === mySide || !(s.ticksToImpact > 0 && s.ticksToImpact <= 9)) return false;
    const g = s.geometry;
    if (g?.shape === 'circle') return f.dist(f.here, g.center || s.position) <= (g.radius || 120) + 65;
    if (g?.shape === 'cone' && (g.range || 0) > 0 && g.direction) {
      const sd = f.dist(s.position, f.here), len = Math.hypot(g.direction.x || 0, g.direction.y || 0);
      if (!len || sd > g.range + 45) return false;
      const cos = ((f.here.x - s.position.x)*g.direction.x + (f.here.y - s.position.y)*g.direction.y) / (Math.max(1, sd) * len);
      return sd <= 55 || cos >= Math.cos((g.angleDeg || 60) * Math.PI / 360 + 0.14);
    }
    return false;
  });
  const foeSpellCast = Boolean(e.observedCasts?.some(c => ['Q','W','E','R'].includes(c.slot))) && d <= 460;
  const wRange = f.reach('W') || 750;
  if (f.ready('W') && (f.incoming() || urgentAoe ||
      (d <= Math.min(wRange, 560) && ((foeSpellCast && h.hp < h.maxHp*0.96) ||
        h.hp < h.maxHp*0.44 || e.hp < e.maxHp*0.30 || (f.foes.length >= 2 && h.hp < h.maxHp*0.68))))) {
    const aim = {
      x: Math.round(Math.max(0, Math.min(16000, e.position.x + vel.x * 3))),
      y: Math.round(Math.max(0, Math.min(16000, e.position.y + vel.y * 3)))
    };
    const pt = f.dist(f.here,aim) <= wRange ? aim : f.offset(f.here,e.position,Math.min(d, wRange - 12));
    if (f.cast('W',e,pt,wRange)) return;
  }
  const wantR = f.ready('R') && f.safe(e.position) && (h.hp >= h.maxHp*0.30 || e.hp < e.maxHp*0.48) &&
    (e.hp > e.maxHp*0.20 && (e.hp < e.maxHp*0.88 || h.hp < h.maxHp*0.76 || f.foes.length >= 2 || e.maxHp >= h.maxHp) || f.executes('R',e));
  if (f.aa(e)) {
    if (wantR && !(h.blindedTicks > 0) && d <= range + 80) f.cast('R',e,e.position,range + 80,f.here,true);
    return;
  }
  if (wantR && !(h.blindedTicks > 0) && h.attackCooldownTicks > 0 && !h.attackWindupTicks && d <= range + 80 &&
      f.cast('R',e,e.position,range + 80,f.here,true)) return;
  if (wantR && d <= range + 150 && f.cast('R',e,e.position,range + 150)) return;
  if (f.ready('E') && !(h.blindedTicks > 0) && h.attackCooldownTicks > 0 && !h.attackWindupTicks && d <= range + 80 &&
      f.cast('E',e,e.position,range + 80,f.here,true)) return;
  if (f.ready('Q')) {
    const qReach = f.primitive('Q','P07')?.dashDistance || f.reach('Q') || 400;
    const lowOutnumbered = h.hp < h.maxHp*0.38 && f.foes.length >= 2 && e.hp > e.maxHp*0.30 && !f.executes('Q',e);
    if (lowOutnumbered) {
      const away = f.offset(e.position, f.here, d + Math.max(80, qReach - 12));
      if (f.safe(away) && f.ctx.nav.isWalkable(away) && f.cast('Q',undefined,away,qReach + 2)) return;
    }
    const canDiveIn = f.executes('Q',e) || e.hp < e.maxHp*0.35 || h.hp >= h.maxHp*(f.foes.length >= 2 ? 0.50 : 0.36);
    if (canDiveIn && d <= qReach + range + 95 && (d > range + 45 || h.attackCooldownTicks > 0 || f.executes('Q',e))) {
      const edgeStop = Math.max(85, range - 35);
      let dest = d <= qReach + edgeStop
        ? f.offset(e.position, f.here, Math.min(d, edgeStop))
        : f.offset(f.here, e.position, Math.max(40, qReach - 8));
      if (f.dist(f.here, dest) > qReach - 6) dest = f.offset(f.here, dest, Math.max(40, qReach - 8));
      const vitalR = e.marks?.fiora_r_vitals?.payload, vitalP = e.marks?.fiora_vital?.payload;
      const vitalDirs = [[0,1],[1,0],[0,-1],[-1,0]];
      const vitalQuads = typeof vitalR === 'number' && vitalR > 0 ? [0,1,2,3].filter(q => (vitalR & (1 << q)) !== 0) : (typeof vitalP === 'number' && vitalP >= 0 && vitalP <= 3 ? [vitalP] : []);
      const vGap = Math.max(95, range - 30);
      const vitalPts = vitalQuads.map(q => ({
        x: Math.round(Math.max(0, Math.min(16000, e.position.x + vitalDirs[q][0] * vGap))),
        y: Math.round(Math.max(0, Math.min(16000, e.position.y + vitalDirs[q][1] * vGap)))
      })).filter(p => f.dist(f.here, p) <= qReach && f.safe(p) && f.ctx.nav.isWalkable(p));
      if (vitalPts.length) {
        vitalPts.sort((a,b) => f.dist(f.here, a) - f.dist(f.here, b));
        dest = vitalPts[0];
      } else if (d <= range + 55) {
        const baseA = Math.atan2(e.position.y - f.here.y, e.position.x - f.here.x);
        const others = f.foes.filter(o => o.id !== e.id);
        const home = mySide === 'blue' ? {x:1620,y:1620} : {x:14380,y:14380};
        const cands = [0.48, -0.48, 0.85, -0.85].map(k => ({
          x: Math.round(Math.max(0, Math.min(16000, e.position.x + Math.cos(baseA + Math.PI * k) * vGap))),
          y: Math.round(Math.max(0, Math.min(16000, e.position.y + Math.sin(baseA + Math.PI * k) * vGap)))
        })).filter(p => f.dist(f.here,p) <= qReach && f.safe(p) && f.ctx.nav.isWalkable(p));
        if (cands.length) {
          cands.sort((a,b) => (others.reduce((s,o) => s + f.dist(b,o.position), 0) - f.dist(b,home)*0.25) -
            (others.reduce((s,o) => s + f.dist(a,o.position), 0) - f.dist(a,home)*0.25));
          dest = cands[0];
        }
      }
      if (f.safe(dest) && f.ctx.nav.isWalkable(dest) && f.cast('Q',e,dest,qReach + 2)) return;
    }
  }
  if ((e.attackRange || 175) < 260 && h.skills.Q.cooldownTicks > 0 && h.skills.E.cooldownTicks > 0 && d < 290 && h.hp < h.maxHp*0.44 && e.hp > e.maxHp*0.35) {
    const kite = f.offset(e.position,f.here,460);
    if (f.safe(kite) && f.ctx.nav.isWalkable(kite)) f.action.move = {mode:'path_to',target:kite};
  }
};
