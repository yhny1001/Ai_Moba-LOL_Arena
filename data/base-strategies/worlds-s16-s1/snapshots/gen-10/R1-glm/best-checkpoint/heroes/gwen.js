module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  // Hallowed Mist is a defensive bubble on lost trades, never engage fuel.
  if (h.hp < h.maxHp*0.55 && d <= 750 && f.cast('W',undefined,f.here)) return;
  // Lost trade against a lane bully: dash out instead of standing still and dying.
  if (h.hp < h.maxHp*0.35 && d < 550) {
    const back = f.offset(f.here,e.position,-320);
    if (f.ctx.nav.isWalkable(back) && f.safe(back) && f.cast('E',undefined,back,340,f.here,true)) return;
  }
  // Needle rain as a finisher or safe long-range poke.
  if ((e.hp < e.maxHp*0.45 || d > h.stats.attackRange+120) && f.shot('R',e)) return;
  if (d <= h.stats.attackRange+43 && f.aa(e)) return;
  // Snip only with a health edge; never coin-flip a bully at even HP.
  if (d <= 520 && h.hp > h.maxHp*0.5 && h.hp/h.maxHp >= e.hp/e.maxHp - 0.05 && f.shot('Q',e)) return;
  // Close a small gap only on a clear advantage.
  if (d > h.stats.attackRange+60 && d <= h.stats.attackRange+300 && h.hp > h.maxHp*0.6 &&
      h.hp/h.maxHp > e.hp/e.maxHp + 0.12 && f.cast('E',e)) return;
};
