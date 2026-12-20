module.exports = f => {
  const target = f.enemy;
  if (!target) return;
  const gap = f.dist(f.here,target.position);
  const inRange = gap <= f.h.stats.attackRange+43;
  const support = f.ctx.allies.find(a => a.seatId[1] === '5' && a.hp > 0);
  const assisted = support && f.dist(support.position,target.position) <= support.stats.attackRange+180;
  const feathers=(f.sense.companions || []).filter(c=>c.owner===f.h.seatId && c.variant==='spell_shard' && (c.expiresTick==null || c.expiresTick>f.tick));
  const crossing=feathers.filter(c=>{
    const ray={x:f.here.x-c.position.x,y:f.here.y-c.position.y};
    return f.hitsLine(c.position,ray,target.position,f.dist(c.position,f.here),100);
  }).length;
  if (f.ready('R') && f.incoming() && (gap<700 || f.h.hp<f.h.maxHp*.55) && f.shot('R',target)) return;
  if (crossing>=3 && f.shot('E',target)) return;
  if (inRange && !f.h.blindedTicks) {
    const sustained = f.h.keystone === 'lethal_tempo' || assisted || target.hp > f.h.stats.attackDamage*2;
    if (sustained && !(f.h.skills.W.activeUntil > f.tick)) f.cast('W',undefined,undefined,0,f.here,true);
    if (f.aa(target)) return;
  }
  if (f.ready('R') && (f.executes('R',target) || f.cluster(220,850)) && f.shot('R',target)) return;
  if (f.shot('Q',target)) return;
  if (crossing>=2 && (assisted || gap<400 || f.executes('E',target))) f.shot('E',target);
};