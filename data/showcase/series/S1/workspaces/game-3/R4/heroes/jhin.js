module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position), range=h.stats.attackRange;
  const locked=(e.stunnedTicks||0)>0 || (e.rootedTicks||0)>0 ||
    (e.suppressedTicks||0)>0 || (e.airborneTicks||0)>0;
  // Deadly Flourish follows allied/own CC instead of replacing the fourth-shot DPS.
  if (locked && f.ready('W') && d<=f.reach('W') && f.shot('W',e)) return;
  if (f.ready('Q') && d<=f.reach('Q') && f.cast('Q',e,e.position,f.reach('Q'))) return;
  if (d<=range+27 && f.aa(e)) return;
  if (f.ready('E') && d<=f.reach('E') && (locked || d<520) &&
      f.cast('E',undefined,e.position,f.reach('E'))) return;
  // Curtain Call is a finisher; stationary-channel protection remains in survival.js.
  if (d>range+150 && e.hp<e.maxHp*0.35 && f.ready('R') && f.shot('R',e)) return;
};
