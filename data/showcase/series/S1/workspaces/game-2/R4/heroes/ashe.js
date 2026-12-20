module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position), range=h.stats.attackRange;
  const dravenAllIn=e.championId==='draven' && d<620 && h.hp<h.maxHp*0.76;
  const peeled=f.ctx.allies.some(a => a.hp>0 && f.dist(a.position,e.position)<=420 &&
    f.dist(a.position,f.here)<=900);
  const engageWindow=(e.attackRange<400 || ['hecarim','alistar','malphite','nocturne','vi','jarvan_iv'].includes(e.championId)) &&
    d<900 && h.hp<h.maxHp*0.82 && !peeled;
  const emergency=d<430 || dravenAllIn || engageWindow ||
    e.attackRange<400 && d<720 && h.hp<h.maxHp*0.68 || !!f.incoming() && d<900;
  if (emergency && d<=1500 && f.ready('R') && f.shot('R',e)) return;
  if (d<=range+43 && f.ready('Q')) f.cast('Q',undefined,f.here,0,f.here,true);
  if (f.aa(e)) return;
  if ((h.attackCooldownTicks>1 || d>range+43) && d<=f.reach('W') &&
      f.cast('W',e,e.position,f.reach('W'))) return;
  const pick=f.ready('R') && f.foes.filter(t => f.dist(f.here,t.position)<=2400 &&
    (f.executes('R',t) || t.hp<t.maxHp*0.34 || f.ctx.allies.some(a => a.hp &&
      f.dist(a.position,t.position)<=a.stats.attackRange+180)))
    .sort((a,b) => a.hp/a.maxHp-b.hp/b.maxHp)[0];
  if (pick && f.shot('R',pick)) return;
  if (h.attackCooldownTicks>4 && d>range && d<=f.reach('W') &&
      f.cast('W',e,e.position,f.reach('W'))) return;
  if (f.ready('E') && (h.attackCooldownTicks>2 || d>range+43) && f.cast('E',undefined,e.position)) return;
  return flow(f,['W','Q','E']);
};
