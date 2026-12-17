module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
    const bound = f.foes.find(t => f.mark(t,/lightbinding|bound|lux.*q/i) ||
      (t.id === f.mem.qTarget && f.mark(t,/illumination|lux.*passive|lightstruck/i)));
    if (bound) {
      if ((f.mem.eTarget !== bound.id || f.tick-f.mem.eTick > 20) && f.cast('E',bound)) {
        f.mem.eTarget = bound.id; f.mem.eTick = f.tick; return;
      }
      if (f.cast('R',bound)) return;
    }
    if (f.shot('Q',e)) { f.mem.qTarget = e.id; return; }
    if (f.executes('R',e) && f.cast('R',e)) return;
    return flow(f,['E','W']);
};