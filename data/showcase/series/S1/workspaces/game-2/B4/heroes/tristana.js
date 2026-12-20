module.exports = f => {
  const target = f.enemy;
  if (!target) return;
  const range = f.h.stats.attackRange;
  const gap = f.dist(f.here,target.position);
  if (gap <= f.reach('R') && (f.executes('R',target) || gap < 320 && target.attackRange < 400) && f.cast('R',target)) return;
  const leap=f.primitive('W','P07');
  if (leap && gap < range-100 && f.ready('W') && !f.h.groundedTicks &&
      (f.h.hp < f.h.maxHp*0.55 || f.foes.filter(e => f.dist(f.here,e.position)<range).length>=2)) {
    const length=leap.dashDistance;
    const peel=f.ctx.allies.filter(a => a.hp>0 && f.dist(f.here,a.position)<1400)
      .sort((a,b) => f.dist(f.here,a.position)-f.dist(f.here,b.position))[0];
    const away=f.offset(f.here,target.position,-length);
    const options=peel ? [f.offset(f.here,peel.position,length),away] : [away];
    for (const p of options) {
      if (f.safe(p) && f.ctx.nav.isWalkable(p) && f.dist(p,target.position)>gap+180 &&
          f.foes.every(e => f.dist(p,e.position)>=Math.min(range+80,f.dist(f.here,e.position))) &&
          f.cast('W',undefined,p,length+2)) return;
    }
  }
  if (gap > range+43) return;
  const bomb = f.primitive('E','P30');
  const marked = bomb && f.mark(target,null,bomb.markId);
  if (bomb && !marked && f.ready('E')) {
    f.cast('E',target,target.position,range+43,f.here,true);
  } else if (!(f.h.skills.Q.activeUntil > f.tick)) {
    f.cast('Q',undefined,undefined,0,f.here,true);
  }
  f.aa(target);
};