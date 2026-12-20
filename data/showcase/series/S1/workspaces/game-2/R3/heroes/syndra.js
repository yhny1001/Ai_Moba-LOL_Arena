module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return flow(f,['Q','W','E','R']);
  const near = f.foes.filter(t => t.hp > 0 && f.dist(t.position,f.here) <= 640);
  const low = h.hp < h.maxHp * 0.46;
  // E 弱者退散：贴脸或低血时锥形击退，先把身位拉开。
  if (low && near.length && f.ready('E') && f.cast('E', undefined, near[0].position, 650)) return;
  // R 能量倾泻：残血斩杀，路径被小兵挡住时不上。
  const rBlocked = f.ctx?.math?.isBlockedByMinion ? !!f.ctx.math.isBlockedByMinion(f.here, e.position, 75) : false;
  if (f.ready('R') && d <= f.reach('R') && !rBlocked && f.safe(e.position) &&
      (f.executes('R', e) || e.hp < e.maxHp * 0.34)) {
    if (f.cast('R', e)) return;
  }
  // Q 暗黑法球：主输出，按目标速度预判落点再延迟炸裂。
  if (f.ready('Q') && d <= f.reach('Q') && f.safe(e.position)) {
    const aim = f.ctx?.math?.predictIntercept ? (f.ctx.math.predictIntercept(f.here, e.position, e.velocity || {x:0,y:0}, 900) || e.position) : e.position;
    if (f.cast('Q', undefined, aim)) return;
  }
  // W 驱使念力：接一段爆发与减速。
  if (f.ready('W') && d <= f.reach('W') && f.safe(e.position) && f.cast('W', undefined, e.position)) return;
  if (f.aa(e)) return;
  return flow(f, low ? ['Q','W','E','R'] : ['Q','W','R','E']);
};
