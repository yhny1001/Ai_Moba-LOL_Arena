module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position);
  const execute=f.foes.find(t => f.dist(f.here,t.position)<=f.reach('R') && f.executes('R',t));
  if (execute && f.shot('R',execute)) return;
  const backed=f.ctx.allies.some(a => a.hp && f.dist(a.position,e.position)<=1000);
  if (f.ready('R') && d<=2800 &&
      (f.foes.length>=2 && backed || f.ally && f.ally.hp<f.ally.maxHp*0.45) && f.shot('R',e)) return;
  const danger=d<h.stats.attackRange*0.72 && (e.attackRange<400 || h.hp<h.maxHp*0.62) ||
    f.incoming() && d<900;
  if (danger && f.ready('E') && f.cast('E')) {
    f.action.move={mode:'step_dir',dir:{x:f.here.x-e.position.x,y:f.here.y-e.position.y}};
    return;
  }
  if (f.aa(e)) return;
  if (h.attackCooldownTicks>3 && f.shot('Q',e)) return;
  if (h.attackCooldownTicks>8 && d<=f.reach('W') && f.shot('W',e)) return;
  return flow(f,['Q','W','E','R']);
};
