const lead = (e,t) => ({x:Math.round(Math.max(0,Math.min(16000,e.position.x+(e.velocity?.x || 0)*t))),
  y:Math.round(Math.max(0,Math.min(16000,e.position.y+(e.velocity?.y || 0)*t)))});
module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  if (!e) return;
  const d = f.dist(f.here,e.position);
  const mates = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(a.position,e.position) <= 950).length;
  const near = f.foes.filter(t => f.dist(t.position,e.position) <= 950).length;
  const backed = mates + 1 >= near;
  const low = e.hp + (e.shield || 0) < e.maxHp*0.4;
  if (d <= 675 && (f.executes('R',e) || backed && low) && f.shot('R',e)) return;
  const orbs = (f.sense.companions || []).filter(c => c.owner === h.seatId && c.kind === 'orb');
  if (f.ready('E') && d <= 650 && (d < 320 || orbs.some(o => f.dist(f.here,o.position) <= 650 &&
      f.dist(o.position,e.position) <= 300)) && f.cast('E',e,e.position,650)) return;
  const qp = lead(e,12);
  if (f.dist(f.here,qp) <= 800 && f.cast('Q',e,qp,800)) return;
  const wp = lead(e,6);
  if (f.dist(f.here,wp) <= 925 && f.cast('W',e,wp,925)) return;
};
