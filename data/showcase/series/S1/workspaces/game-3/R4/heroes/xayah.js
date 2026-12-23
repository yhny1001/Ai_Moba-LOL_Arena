module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position), range=h.stats.attackRange;
  const close=f.foes.filter(t => f.dist(f.here,t.position)<=620);
  const emergency=(d<470 && h.hp<h.maxHp*0.58) || close.length>=2 ||
    (d<=f.reach('R') && !!f.incoming());
  // Featherstorm is our anti-dive button; the old generic rotation fired it as poke.
  if (emergency && f.ready('R') && f.cast('R',e,e.position,f.reach('R'))) return;
  if (d<=range+75 && f.ready('W') && f.cast('W',undefined,f.here,0,f.here,true)) return;
  if (f.aa(e)) return;
  const companions=typeof f.sense.companions==='function' ? f.sense.companions({owner:h.seatId,kind:'orb'}) : (f.sense.companions || []);
  const feathers=companions.filter(c => c.owner===h.seatId && c.kind==='orb').length;
  const recall=feathers>=3 && (d<430 || e.hp<e.maxHp*0.48 || close.length>1) ||
    feathers>=1 && d<300 || f.executes('E',e);
  if (recall && f.ready('E') && f.shot('E',e)) return;
  // Double Daggers after an AA creates the next Bladecaller line without dropping DPS.
  if (h.attackCooldownTicks>1 && d<=f.reach('Q') && f.shot('Q',e)) return;
};
