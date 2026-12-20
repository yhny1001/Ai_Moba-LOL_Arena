module.exports = (f,flow) => {
  const {h,kit,enemy:e,foes,here,gapTo,ctx,tick,action,order}=f;
  if (!e || h.attackWindupTicks || h.castLockTicksRemaining || h.recallTicksRemaining ||
      action.move?.mode==='recall' || order.disengaging || order.laneDisengage) return;
  const ar=h.stats.attackRange+43, d=gapTo(e);
  const targets=foes.filter(t=>f.safe(t.position));
  const close=targets.filter(t=>gapTo(t)<=ar).sort((a,b)=>gapTo(a)-gapTo(b));
  const auto=d<=ar?e:close[0];
  const joined=ctx.allies.some(a=>a.hp>0 && f.dist(a.position,e.position)<=a.stats.attackRange+220);
  const diver=close.find(t=>gapTo(t)<350 && (t.attackRange<400 || t.dashing));
  const q=kit.Q.primitives.find(p=>p.kind==='STEALTH_AMBUSH');
  const w=f.primitive('W','P19'), blast=f.primitive('E','P04'), form=f.primitive('R','P28');
  if (action.cast && action.cast.slot!=='AA') return;
  if (blast && f.ready('E')) {
    const self=kit.E.targeting==='self', reach=self?blast.radius:f.reach('E');
    const pool=targets.filter(t=>gapTo(t)<=reach);
    const kill=pool.find(t=>f.executes('E',t));
    const victim=kill || (pool.includes(e)?e:pool[0]);
    if (victim) {
      const v=victim.velocity, p=victim.position;
      const leaving=gapTo(victim)>reach*.85 && (p.x-here.x)*v.x+(p.y-here.y)*v.y>0;
      const hits=self?pool.length:targets.filter(t=>f.dist(t.position,p)<=blast.radius).length;
      if ((kill || !action.cast && (hits>=2 || leaving || h.attackCooldownTicks>2 && gapTo(victim)<=ar)) &&
          (self?f.cast('E'):kit.E.targeting==='unit'?f.cast('E',victim):f.cast('E',undefined,p))) return;
    }
  }
  if (action.cast) return;
  if (q && diver && h.attackCooldownTicks && !(h.skills.Q.activeUntil>tick) &&
      (f.incoming() || h.hp<h.maxHp*.55) && f.cast('Q')) return;
  if (form && !(h.transformedUntil>tick) && !(h.skills.R.activeUntil>tick)) {
    const reach=(form.attackRange || h.stats.attackRange)+43;
    if (d<=reach && (targets.filter(t=>gapTo(t)<=reach).length>=2 || joined && (d>ar || order.contestedPit)) && f.cast('R')) return;
  }
  if (auto && f.aa(auto)) return;
  if (w && f.ready('W') && d<=f.reach('W') && (diver || joined || h.attackCooldownTicks>2)) {
    const aim=f.cluster(w.radius,f.reach('W')) || e.position;
    if (f.cast('W',undefined,aim)) return;
  }
  if (q && !auto && joined && d<=ar+350 && !(h.skills.Q.activeUntil>tick) &&
      !(h.transformedUntil>tick) && !order.avoidTrade) f.cast('Q');
};
