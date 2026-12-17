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
  if (f.ready('R') && d <= 800) {
    const clump = f.cluster(300,800);
    if ((clump || backed && low || d < 350 && h.hp < h.maxHp*0.5) && f.cast('R',e,clump || e.position,825)) return;
  }
  const qp = lead(e,8);
  if (f.dist(f.here,qp) <= 850 && f.cast('Q',e,qp,850)) return;
  if (d <= 700 && f.shot('E',e)) return;
  const wp = lead(e,4);
  if (f.dist(f.here,wp) <= 700 && (backed || d < 450) && f.cast('W',e,wp,700)) return;
};
