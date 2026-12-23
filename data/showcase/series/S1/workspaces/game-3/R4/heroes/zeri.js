module.exports = (f,flow) => {
  const h=f.h,e=f.enemy;
  if(!e)return;
  const d=f.dist(f.here,e.position),range=h.stats.attackRange,incoming=f.incoming();
  const diver=e.attackRange<400||['vi','jarvan_iv','hecarim','malphite','nocturne'].includes(e.championId);
  if((incoming&&d<1000||diver&&d<590||d<300)&&f.ready('E')){
    let landing,best=-Infinity;
    for(let i=0;i<8;i++){
      const a=i*Math.PI/4,p={x:f.here.x+Math.cos(a)*475,y:f.here.y+Math.sin(a)*475};
      if(!f.ctx.nav.isWalkable(p)||!f.safe(p)||f.ctx.sense.activeSkillshots.some(s=>f.threatens(s,f.order.side,p,8)))continue;
      const score=f.dist(p,e.position)-f.ctx.sense.visibleEnemies.reduce((v,t)=>v+Math.max(0,700-f.dist(p,t.position)),0);
      if(score>best){best=score;landing=p;}
    }
    if(landing&&f.cast('E',undefined,landing,475,f.here,true))return;
  }
  if(f.ready('R')&&d<=Math.min(950,f.reach('R'))&&(f.cluster(430,d)>=2||e.hp<e.maxHp*.58||h.hp>h.maxHp*.65&&d<range+120)&&f.cast('R',e,e.position,f.reach('R')))return;
  if(f.aa(e))return;
  if((h.attackCooldownTicks>0||d>range+43)&&f.shot('Q',e))return;
  if(h.attackCooldownTicks>2&&d<=f.reach('W')&&f.shot('W',e))return;
  return flow(f,['Q','W']);
};
