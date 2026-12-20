module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const bleed = f.primitive('R','P22') || f.kit.passive.effect.primitive;
    if (!e) return;
    const kill = f.ready('R') && f.foes.find(t => f.dist(f.here,t.position) <= f.reach('R') && f.executes('R',t));
    if (kill && f.cast('R',kill)) return;
    const stacks = f.mark(e,/bleed|hemorrhage|darius/i,bleed?.markId);
    if (f.ready('R') && d <= f.reach('R') && ((stacks >= 5 && (e.hp < e.maxHp*0.46 || h.hp < h.maxHp*0.42 || f.foes.length >= 2)) || (stacks >= 4 && h.hp < h.maxHp*0.30) || (stacks >= 3 && h.hp < h.maxHp*0.24)) && f.cast('R',e)) return;
    const vel = e.velocity || {x:0,y:0};
    const ring = f.primitive('Q','P05');
    const sweetDist = ring ? (ring.radius + ring.innerRadius) / 2 : 330;
    if (ring && f.tick - (f.mem.qCastTick || -99) <= 15) {
      const pPos = {x:Math.round(Math.max(0,Math.min(16000,e.position.x+vel.x*4))),y:Math.round(Math.max(0,Math.min(16000,e.position.y+vel.y*4)))};
      const edge = f.offset(pPos,f.here,sweetDist);
      if (f.safe(edge) && f.ctx.nav.isWalkable(edge)) f.action.move = {mode:'path_to',target:edge};
    }
    const eReach = f.reach('E') || 535;
    const wantCloseE = ring && f.ready('Q') && d <= ring.innerRadius && h.hp < h.maxHp*0.58;
    if (f.ready('E') && (d > h.stats.attackRange+43 || wantCloseE) && d <= eReach - 8) {
      const aim = {x:Math.round(Math.max(0,Math.min(16000,e.position.x+vel.x*4))),y:Math.round(Math.max(0,Math.min(16000,e.position.y+vel.y*4)))};
      if (f.dist(f.here,aim) <= eReach - 8 && f.cast('E',e,aim,eReach)) return;
    }
    const tryOuterQ = () => {
      if (!ring || !f.ready('Q') || d > ring.radius - 12) return false;
      const pPos = {x:Math.round(Math.max(0,Math.min(16000,e.position.x+vel.x*8))),y:Math.round(Math.max(0,Math.min(16000,e.position.y+vel.y*8)))};
      if ((f.dist(f.here,pPos) <= ring.radius + 45 || d <= ring.innerRadius + 80) && f.cast('Q',e,pPos,ring.radius + 80)) {
        f.mem.qCastTick = f.tick;
        const edge = f.offset(pPos,f.here,sweetDist);
        if (f.safe(edge) && f.ctx.nav.isWalkable(edge)) f.action.move = {mode:'path_to',target:edge};
        return true;
      }
      return false;
    };
    if (ring && (d >= ring.innerRadius - 25 || h.hp < h.maxHp*0.64 || f.foes.length >= 2) && tryOuterQ()) return;
    if (f.aa(e)) return;
    if (f.ready('W') && h.attackCooldownTicks && !h.attackWindupTicks && !(h.blindedTicks > 0) && d <= h.stats.attackRange+65 && f.cast('W',e,e.position,h.stats.attackRange+65,f.here,true)) return;
    tryOuterQ();
};