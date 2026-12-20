module.exports = (f,flow) => {
  const {h,ctx,here,dist}=f;
  if (h.attackWindupTicks) return;
  const gap=e=>dist(here,e.position);
  const foes=f.foes.filter(e=>e.hp>0 && !e.stasisTicks && !ctx.tactics?.stasisTicks?.(e.id));
  const reach=h.stats.attackRange+43;
  const nearest=foes.filter(e=>gap(e)<=reach).sort((a,b)=>gap(a)-gap(b))[0];
  const target=nearest || foes.find(e=>e.id===f.enemy?.id);
  if (!target) return;
  const d=gap(target), lock=ctx.tactics?.ccLockTicks?.(target.id) || 0;
  const diver=d<400 && (target.attackRange || 450)<400;
  const follow=ctx.allies.some(a=>a.hp>0 && dist(a.position,target.position)<=a.stats.attackRange+250);
  if (f.ready('R') && lock<5 && d<=Math.min(1450,f.reach('R')) &&
      (diver || f.executes('R',target) || follow && d>reach && h.hp>h.maxHp*.45) && f.shot('R',target)) return;
  if (nearest && !h.blindedTicks) {
    if (f.ready('Q') && ctx.myHeroSpec.Q.targeting==='self' && !(h.skills.Q.activeUntil>f.tick) &&
        (h.attackCooldownTicks>0 || h.keystone==='lethal_tempo')) f.cast('Q',undefined,undefined,0,here,true);
    if (f.aa(nearest)) return;
  }
  if (f.ready('W') && d<=f.reach('W') && (diver || !nearest || h.attackCooldownTicks>0) && f.shot('W',target)) return;
  if (!nearest && !f.enemy) return;
  if (!nearest && f.enemy===target && d<=reach+150) flow(f,['Q','W']);
};
