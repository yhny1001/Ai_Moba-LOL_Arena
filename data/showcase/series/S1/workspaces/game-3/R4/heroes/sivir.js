module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  const line=f.incoming(), side=f.h.seatId[0]==='B'?'blue':'red';
  const zone=f.sense.activeSkillshots.some(s => s.side!==side && s.geometry.shape==='circle' &&
    (s.ticksToImpact ?? 99)<=12 &&
    f.dist(f.here,s.geometry.center || s.position)<=(s.geometry.radius || 0)+90);
  // 法术护盾也覆盖圆形落点，不再只挡直线弹道后原地吃满控制和爆发。
  if ((line || zone) && f.cast('E')) return;
  if (!e) return;
  const d=f.dist(f.here,e.position);
  if (f.ready('R') && d<950 && (f.foes.length>=2 || f.ctx.allies.some(a => a.hp && f.dist(a.position,e.position)<800)) && f.cast('R')) return;
  if (f.aa(e)) return;
  if (h.attackCooldownTicks && d<=h.stats.attackRange+70 && f.cast('W',e,e.position,h.stats.attackRange+70,f.here,true)) return;
  if (h.attackCooldownTicks>5 && f.shot('Q',e)) return;
  return flow(f,['Q','W','E','R']);
};
