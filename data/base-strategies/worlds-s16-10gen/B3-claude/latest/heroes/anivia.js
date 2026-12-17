module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  const side = h.seatId[0] === 'B' ? 'blue' : 'red';
  // Detonate the flying shard as soon as any enemy is inside the burst radius.
  if (f.recast('Q')) {
    const shard = f.sense.activeSkillshots.find(s => s.side === side && s.position &&
      f.foes.some(t => f.dist(s.position,t.position) <= 225));
    if (shard && f.cast('Q',undefined,shard.position,Infinity)) return;
  }
  if (!e) return;
  const d = f.dist(f.here,e.position);
  const mates = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(a.position,e.position) <= 1000).length;
  const near = f.foes.filter(t => f.dist(t.position,e.position) <= 1000).length;
  const backed = mates + 1 >= near;
  const low = e.hp + (e.shield || 0) < e.maxHp*0.4;
  if (!f.recast('Q') && d <= 1075 && f.shot('Q',e)) return;
  if (d <= 750 && f.ready('R') && !(f.mem.rUntil > f.tick) && (backed || d < 450)) {
    const c = f.cluster(380,750);
    if (f.cast('R',e,c || e.position,750)) { f.mem.rUntil = f.tick + 120; return; }
  }
  if (d <= 650 && f.shot('E',e)) return;
  // Wall behind a low target only when allies can follow up the pick.
  if (backed && low && d <= 900 && f.ready('W')) {
    const wall = f.offset(e.position,f.here,-220);
    if (f.dist(f.here,wall) <= 1000 && f.ctx.nav.isWalkable(wall) && f.cast('W',undefined,wall,1000)) return;
  }
};
