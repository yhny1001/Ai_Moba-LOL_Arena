module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return flow(f,['Q','E']);
  const hpFrac = h.hp / h.maxHp, foeFrac = e.hp / e.maxHp;
  const energy = h.resource ?? h.mana ?? 0;
  // 霞阵: break contact when low, or open the all-in when the target is already cracked.
  if (f.ready('W') && ((hpFrac < 0.55 && d <= 720) || (d <= 430 && foeFrac < 0.60 && hpFrac > 0.65))) {
    if (f.cast('W')) return;
  }
  // 隼舞 second cast: only ride the mark in when the trip is actually worth it.
  if (f.recast('E')) {
    const marked = f.foes.find(t => f.mark(t,/shuriken|akali.*e|mark/i) > 0 || t.id === f.mem.ETarget);
    if (marked && f.dist(f.here,marked.position) <= f.reach('E') + 500 &&
        (f.executes('E',marked) || marked.hp < marked.maxHp*0.60 || hpFrac > marked.hp/marked.maxHp) &&
        f.safe(marked.position) && f.cast('E',marked,marked.position,Infinity)) return;
  }
  // 表里杀缭乱 second cast: finish what the first dash started.
  if (f.recast('R')) {
    const fin = f.foes.filter(t => f.dist(f.here,t.position) <= f.reach('R') && f.safe(t.position))
      .sort((a,b) => a.hp - b.hp)[0];
    if (fin && (f.executes('R',fin) || fin.hp < fin.maxHp*0.42 || hpFrac > 0.62) && f.cast('R',fin)) return;
  }
  // 寒影: cone poke, leaning onto a cluster when one exists.
  if (f.ready('Q') && d <= f.reach('Q') + 40 && energy >= 80) {
    const pocket = f.cluster(260,f.reach('Q'));
    if (f.cast('Q',e,pocket || e.position)) return;
  }
  // 隼舞 first cast: tag with the shuriken from outside auto range.
  if (f.ready('E') && d <= f.reach('E') && d > h.stats.attackRange + 60 && energy >= 30 && f.safe(e.position)) {
    if (f.shot('E',e)) { f.mem.ETarget = e.id; return; }
  }
  // 表里杀缭乱 first cast: commit only with a kill line or a real health lead.
  const commit = f.executes('R',e) || (foeFrac < 0.50 && (hpFrac > 0.60 || h.hp > e.hp * 1.25));
  if (f.ready('R') && d <= f.reach('R') && commit && hpFrac > 0.40 && f.safe(e.position)) {
    if (f.cast('R',e)) return;
  }
  if (f.aa(e)) return;
  return flow(f,['Q','E','W']);
};
