module.exports = (f,flow) => {
  const {h,ctx,here,dist,tick}=f;
  const target=f.enemy;
  if (!target || h.attackWindupTicks) return;
  const gap=e=>dist(here,e.position);
  const foes=f.foes.filter(e=>e.hp>0 && !e.stasisTicks && !ctx.tactics?.stasisTicks?.(e.id));
  const range=h.stats.attackRange+43;
  const close=foes.filter(e=>gap(e)<=range).sort((a,b)=>gap(a)-gap(b));
  const auto=gap(target)<=range ? target : close[0];
  const trap=ctx.myHeroSpec.E.primitives.find(p=>p.id==='P27');
  if (trap && f.ready('E')) {
    const lock=e=>ctx.tactics?.ccLockTicks?.(e.id) || Math.max(e.rootedTicks || 0,e.stunnedTicks || 0,e.airborneTicks || 0);
    const diver=close.find(e=>gap(e)<=420 && e.attackRange<400);
    const caught=diver || foes.find(e=>gap(e)<=trap.range && lock(e)>=trap.castDelayTicks);
    if (caught) {
      const p=lock(caught)>=trap.castDelayTicks ? caught.position : f.offset(caught.position,here,Math.min(110,gap(caught)*.45));
      const covered=(f.sense.companions || []).some(c=>c.owner===h.seatId && c.kind==='trap' && (c.expiresTick==null || c.expiresTick>tick) && dist(c.position,p)<130);
      if (!covered && f.cast('E',undefined,p)) return;
    }
  }
  if (f.ready('R')) {
    const kill=foes.filter(e=>e.hp<e.maxHp*.28 && f.executes('R',e)).sort((a,b)=>a.hp-b.hp)[0];
    if (kill && f.shot('R',kill)) return;
  }
  const q=ctx.myHeroSpec.Q.primitives.find(p=>p.id==='P28');
  if (!auto && q && gap(target)<=q.attackRange+43 && h.stats.attackRange<q.attackRange && !(h.transformedUntil>tick) && f.ready('Q') && f.cast('Q')) return;
  if (auto && !h.blindedTicks && f.aa(auto)) return;
  if (!close.length && f.ready('W')) f.shot('W',target);
};