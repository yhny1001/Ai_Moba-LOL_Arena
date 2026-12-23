module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const bleed = f.primitive('R','P22') || f.kit.passive.effect.primitive;
    if (!e) return;
    const kill = f.ready('R') && f.foes.find(t => f.dist(f.here,t.position) <= f.reach('R') && f.executes('R',t));
    if (kill && f.cast('R',kill)) return;
    if (!f.primitive('R','P15') && f.mark(e,/bleed|hemorrhage|darius/i,bleed?.markId) >= 5 && f.cast('R',e)) return;
    if (d > h.stats.attackRange+43 && f.cast('E',e)) return;
    if (f.aa(e)) return;
    if (h.attackCooldownTicks && d <= h.stats.attackRange+65 && f.cast('W',e,e.position,h.stats.attackRange+65,f.here,true)) return;
    const ring = f.primitive('Q','P05');
    if (ring && d <= ring.radius && f.cast('Q',e,e.position,ring.radius)) {
      const edge = f.offset(e.position,f.here,(ring.radius+ring.innerRadius)/2);
      if (f.safe(edge)) f.action.move = {mode:'path_to',target:edge};
    }
};