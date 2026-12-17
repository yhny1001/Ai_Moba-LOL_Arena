module.exports = (f,flow) => {
  const e = f.enemy;
  if (!e) { if (f.ally && f.use('W',f.ally)) return; return; }
  if (f.ready('Q')) {
    const cand = f.foes.filter(t => f.dist(f.here,t.position) <= 950).sort((a,b) => a.hp-b.hp)[0];
    if (cand && f.shot('Q',cand)) return;
  }
  if (f.ally && f.use('W',f.ally)) return;
  if (f.ready('R')) {
    const c = f.cluster(350,3400);
    if (c) {
      const foesIn = f.foes.filter(t => f.dist(c,t.position) <= 350).length;
      const alliesIn = f.ctx.allies.filter(a => a.hp > 0 && f.dist(c,a.position) <= 350).length;
      const lowFoe = f.foes.some(t => f.dist(c,t.position) <= 350 && t.hp < t.maxHp*0.6);
      if (foesIn >= 2 && alliesIn === 0 && lowFoe && f.cast('R',undefined,c)) return;
    }
  }
  return flow(f,['Q','W']);
};
