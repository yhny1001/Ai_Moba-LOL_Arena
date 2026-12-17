module.exports = (f,flow) => {
  const {h,ctx,here,foes,enemy:e,gapTo,action,tick}=f;
  if (h.attackWindupTicks || h.castLockTicksRemaining || action.cast) return;
  const stacks=h.stacks?.dragon_practice || 0;
  const q=f.primitive('Q','P01');
  const clear=t=>gapTo(t)<=q.range && !ctx.math.isBlockedByMinion(here,t.position,q.width);
  if (!e) {
    const m=f.order.target;
    if (m?.lane && m.hp>0 && f.sense.minions.includes(m) && f.ready('Q') && clear(m) &&
        m.hp<=ctx.math.estimateDamage('Q',m.id) && (h.attackCooldownTicks || stacks<225) &&
        !(m.nextHitDamage>=m.hp && m.nextHitTicks<=q.castDelayTicks+Math.ceil(gapTo(m)/q.projectileSpeed))) f.cast('Q',m);
    return;
  }
  const d=gapTo(e), close=foes.some(t=>gapTo(t)<350 || t.dashing && gapTo(t)<600);
  if ((close || f.incoming() && d<=700) && !(h.skills.E.activeUntil>tick) && f.cast('E')) return;
  if (f.ready('Q')) {
    const targets=foes.filter(t=>clear(t) && f.safe(t.position));
    const finish=targets.find(t=>f.executes('Q',t) || stacks>=225 && ctx.math.canExecute('Q',t.id));
    const splash=stacks>=25 && targets.find(t=>foes.some(u=>u!==t && f.dist(t.position,u.position)<=180));
    const victim=finish || (targets.includes(e) ? e : splash || targets[0]);
    if (victim && f.cast('Q',victim)) return;
  }
  if (f.ready('R')) {
    const r=f.primitive('R','P16');
    const kill=foes.find(t=>gapTo(t)<=r.range && f.executes('R',t));
    const ray={x:e.position.x-here.x,y:e.position.y-here.y};
    const lined=foes.some(t=>t!==e && f.hitsLine(here,ray,t.position,r.range,r.width/2));
    if ((kill || d<=r.range && (lined || h.hp<h.maxHp*.42 && d<900)) && f.shot('R',kill || e)) return;
  }
  if (!h.blindedTicks && f.aa(e)) return;
  if (d<=1500 && (d>550 || h.attackCooldownTicks || f.executes('W',e))) f.shot('W',e);
};