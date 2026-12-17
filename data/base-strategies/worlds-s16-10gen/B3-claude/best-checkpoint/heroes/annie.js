module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  if (!e) return;
  const d = f.dist(f.here,e.position);
  const mates = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(a.position,e.position) <= 950).length;
  const near = f.foes.filter(t => f.dist(t.position,e.position) <= 950).length;
  const backed = mates + 1 >= near;
  const low = e.hp + (e.shield || 0) < e.maxHp*0.4;
  const stun = typeof h.stacks === 'number' && h.stacks >= 4;
  if (h.hp < h.maxHp*0.6 && d <= 650) f.cast('E',h,h.position,800,f.here,true);
  if (f.ready('R') && d <= 600) {
    const clump = f.cluster(250,600);
    if (clump && f.cast('R',e,clump)) return;
    if ((backed && (stun || low) || f.executes('R',e)) && f.cast('R',e,e.position,600)) return;
  }
  if (d <= 625 && (backed || low || d < 450) && f.cast('Q',e,e.position,625)) return;
  if (d <= 600 && f.cast('W',e,e.position,600)) return;
  if (d <= 625 && f.cast('Q',e,e.position,625)) return;
};
