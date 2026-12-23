module.exports = (f,flow) => {
  const {ctx,h,here,enemy:e,action,order,tick}=f;
  if (h.castLockTicksRemaining || h.recallTicksRemaining || action.move?.mode==='recall') return;
  const shield=f.primitive('E','P09');
  if (shield && f.ready('E') && !(h.skills.E.activeUntil>tick)) {
    const shot=ctx.sense.activeSkillshots.find(s=>s.side!==order.side &&
      s.geometry?.shape==='line' && f.threatens(s,order.side,here,6) &&
      (s.primitiveId!=='P01' || (s.geometry.width || 0)>18));
    if (shot) {
      const origin=shot.position || shot.geometry.origin;
      const aim=ctx.myHeroSpec.E.targeting==='self' ? undefined : origin && f.offset(here,origin,Math.min(f.reach('E'),f.dist(here,origin)));
      if ((aim || ctx.myHeroSpec.E.targeting==='self') && f.cast('E',undefined,aim)) return;
    }
  }
  if (!e || h.attackWindupTicks || order.disengaging || order.laneDisengage || order.protectedFoe?.(e)) return;
  const d=f.gapTo(e), ar=h.stats.attackRange+43;
  const near=ctx.allies.filter(a=>a.hp>0 && f.gapTo(a)<=1000);
  const joined=near.some(a=>f.dist(a.position,e.position)<=a.stats.attackRange+160);
  if (d<=ar && !h.blindedTicks) {
    if (!h.attackCooldownTicks && f.aa(e)) return;
    if (h.attackCooldownTicks>2 && !(h.skills.W.activeUntil>tick) &&
        f.primitive('W','P18') && f.cast('W')) return;
  }
  if (joined && near.length>=2 && d<=1050 && h.hp>h.maxHp*.4 &&
      (order.contestedPit || order.enemiesNear>=2 || e.hp<e.maxHp*.4) &&
      !(h.skills.R.activeUntil>tick) && f.primitive('R','P18') && f.cast('R')) return;
  const q=f.primitive('Q','P02');
  if (q && d<=q.range && (d>ar || h.attackCooldownTicks>2) &&
      (d<=ar+250 || f.executes('Q',e) || ctx.tactics?.ccLockTicks?.(e.id)>0 || joined)) f.shot('Q',e);
};
