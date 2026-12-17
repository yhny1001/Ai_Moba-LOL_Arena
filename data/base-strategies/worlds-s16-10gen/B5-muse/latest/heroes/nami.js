module.exports = (f,flow) => {
  const e = f.enemy;
  if (!e) { if (f.ally && f.use('W',f.ally)) return; return; }
  if (f.ready('R')) {
    const dir = {x:e.position.x-f.here.x,y:e.position.y-f.here.y};
    const line = f.foes.filter(t => f.dist(f.here,t.position) <= 2500 && f.hitsLine(f.here,dir,t.position,2500,150)).length;
    if ((line >= 2 || f.executes('R',e) || (e.hp < e.maxHp*0.6 && f.dist(f.here,e.position) <= 1200)) && f.cast('R',e)) return;
  }
  if (f.shot('Q',e)) return;
  if (f.ally && f.use('W',f.ally)) return;
  const buff = f.ally || f.ctx.allies.find(a => a.hp > 0 && f.dist(f.here,a.position) <= 800);
  if (buff && f.ready('E') && f.dist(f.here,buff.position) <= 800 && f.cast('E',buff)) return;
  return flow(f,['W','E']);
};
