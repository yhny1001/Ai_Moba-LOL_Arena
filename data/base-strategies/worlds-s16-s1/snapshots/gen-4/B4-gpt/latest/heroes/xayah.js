module.exports = f => {
  const target = f.enemy;
  if (!target) return;
  const gap = f.dist(f.here,target.position);
  const inRange = gap <= f.h.stats.attackRange+43;
  const support = f.ctx.allies.find(a => a.seatId[1] === '5' && a.hp > 0);
  const assisted = support && f.dist(support.position,target.position) <= support.stats.attackRange+180;
  if ((target.airborneTicks > 0 || gap < 400 || assisted) && f.shot('E',target)) return;
  if (inRange && !f.h.blindedTicks) {
    const sustained = f.h.keystone === 'lethal_tempo' || assisted || target.hp > f.h.stats.attackDamage*2;
    if (sustained && !(f.h.skills.W.activeUntil > f.tick)) f.cast('W',undefined,undefined,0,f.here,true);
    if (f.aa(target)) return;
  }
  if (f.ready('R') && (f.executes('R',target) || f.cluster(220,850)) && f.shot('R',target)) return;
  if (f.shot('Q',target)) return;
  f.shot('E',target);
};