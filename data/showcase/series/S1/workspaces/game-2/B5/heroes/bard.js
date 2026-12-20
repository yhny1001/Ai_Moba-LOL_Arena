module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, ally = f.ally;
  const lowAlly = ally && ally.hp < ally.maxHp*0.92 ? ally : (f.ctx.allies.find(a => a.hp > 0 && a.hp < a.maxHp*0.80 && f.dist(f.here, a.position) <= 900));
  if (lowAlly && f.ready('W') && f.dist(f.here, lowAlly.position) <= 800 && f.use('W', lowAlly)) return;
  if (e) {
    const c = f.cluster(350, 3400);
    if (c && f.ready('R')) {
      const alliesNear = f.ctx.allies.some(a => a.hp > 0 && f.dist(a.position, c) <= 380);
      const foesHit = f.foes.filter(t => f.dist(t.position, c) <= 350).length;
      if (foesHit >= 2 && !alliesNear && f.cast('R', undefined, c)) return;
      const exec = f.foes.find(t => t.hp < t.maxHp*0.35 && f.dist(f.here, t.position) <= 3400);
      if (exec && !alliesNear && f.cast('R', undefined, exec.position)) return;
    }
    if (f.shot('Q', e)) return;
    if (h.hp < h.maxHp*0.35 && f.ready('E')) {
      const away = f.offset(f.here, e.position, -600);
      if (f.safe(away) && f.ctx.nav.isWalkable(away) && f.cast('E', undefined, away)) return;
    }
  } else if (lowAlly && f.ready('W') && f.use('W', lowAlly)) return;
  return flow(f, ['Q','W','R']);
};
