module.exports = (f,flow) => {
  const {h,enemy:e,ctx,here}=f;
  if (!e || h.attackWindupTicks || h.castLockTicksRemaining) return;
  const d=f.gapTo(e), lock=ctx.tactics?.ccLockTicks?.(e.id) || 0;
  const auto=()=>h.resource>0 && !h.blindedTicks && f.aa(e);
  if (h.resource===1 && auto()) return;
  const dive=d<360 || e.dashing && d<650;
  if ((dive || lock>=5) && d<=f.reach('E') && h.skills.E.charges!==0 &&
      !f.sense.companions?.some(c=>c.owner===h.seatId && c.kind==='trap' && f.dist(c.position,e.position)<150) &&
      f.cast('E',undefined,e.position)) return;
  if (auto() || d<=550 && f.cast('Q',e)) return;
  const marked=ctx.tactics?.alliedMarksOn?.(e.id)?.length;
  if ((lock || marked || f.executes('W',e)) && d<=3000 && f.shot('W',e)) return;
  const r=f.primitive('R','P02');
  if (r && d>1150 && d<=r.range && h.hp>h.maxHp*.4 && !f.incoming() &&
      !ctx.sense.visibleEnemies.some(t=>t.hp && f.gapTo(t)<=850) &&
      (lock || e.hp<e.maxHp*.45 || f.executes('R',e)) && f.shot('R',e)) f.action.move={mode:'stop'};
};
