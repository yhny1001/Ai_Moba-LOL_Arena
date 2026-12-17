module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const range = h.stats.attackRange;
  const nearFoe = e || f.foes.slice().sort((a,b) => f.dist(f.here,a.position) - f.dist(f.here,b.position))[0];
  const nd = nearFoe ? f.dist(f.here,nearFoe.position) : Infinity;
  const execThreat = f.foes.some(t => f.dist(f.here,t.position) <= 650 &&
    ['garen','darius','cho_gath','urgot','veigar','pyke','evelynn'].includes(t.championId));
  if (f.ready('R') && nearFoe && nd <= (f.reach('R') || 500)) {
    const peelHp = execThreat ? 0.50 : f.foes.length >= 2 ? 0.54 : 0.36;
    const peelTarget = f.foes.find(t => f.dist(f.here,t.position) <= 500 &&
      (f.executes('R',t) || (h.hp < h.maxHp * peelHp && (t === nearFoe || f.dist(f.here,t.position) <= 380))));
    if (peelTarget && f.cast('R', peelTarget)) return;
    if (e && f.foes.length >= 2 && f.ctx.allies.some(a => a.hp > 0 && f.dist(f.here,a.position) <= 1100)) {
      const bouncer = f.foes.find(t => t.id !== e.id && f.dist(f.here,t.position) <= 500 && t.hp > t.maxHp * 0.58 && e.hp < e.maxHp * 0.72);
      if (bouncer && f.cast('R', bouncer)) return;
    }
  }
  if (!e) {
    if (nearFoe && f.ready('W') && nd <= 390 && f.cast('W')) return;
    if (nearFoe && f.ready('Q') && nd <= 425 && f.cast('Q', nearFoe, nearFoe.position, 430)) return;
    return;
  }
  const eSlam = f.primitive('E','P25');
  const eReach = f.reach('E') || 475;
  if (f.ready('E') && eSlam) {
    const wallTarget = f.foes.find(t => f.dist(f.here,t.position) <= eReach && f.safe(t.position) && f.wallBehind(t, eSlam));
    if (wallTarget && f.cast('E', wallTarget)) return;
  }
  const qReach = f.reach('Q') || 430;
  if (f.ready('Q') && d <= qReach) {
    const vel = e.velocity || {x:0,y:0};
    const aim = {
      x: Math.round(Math.max(0, Math.min(16000, e.position.x + vel.x * 2))),
      y: Math.round(Math.max(0, Math.min(16000, e.position.y + vel.y * 2)))
    };
    const pt = f.dist(f.here, aim) <= qReach ? aim : e.position;
    if (f.cast('Q', e, pt, qReach)) { f.mem.poppyQTick = f.tick; return; }
  }
  if (f.ready('W') && d <= 390 && (f.foes.length >= 2 || h.hp < h.maxHp * 0.86 || d > range + 35 || e.hp < e.maxHp * 0.75) && f.cast('W')) return;
  if (f.aa(e)) return;
  const q2Pending = f.tick - (f.mem.poppyQTick || -999) < 22;
  if (f.ready('E') && d <= eReach && f.safe(e.position) && !q2Pending &&
      (f.executes('E', e) || d > range + 105 || (h.hp < h.maxHp * 0.42 && d <= 320)) && f.cast('E', e)) return;
};
