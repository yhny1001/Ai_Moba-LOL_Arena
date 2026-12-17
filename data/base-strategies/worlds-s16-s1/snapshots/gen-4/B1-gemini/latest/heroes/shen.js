module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  const range = h.stats.attackRange;
  if (f.ready('R') && h.hp >= h.maxHp*0.45 && !(e && d <= 320 && h.hp < h.maxHp*0.70)) {
    const lane = f.tick < 16800, tpUp = h.summoners?.some(s => s.spell === 'teleport' && !s.cooldownTicks);
    const save = f.ctx.allies.filter(a => {
      if (!(a.hp > 0)) return false;
      const foesOn = f.sense.visibleEnemies.filter(t => t.hp > 0 && f.dist(a.position,t.position) <= 900).length;
      if (!(foesOn > 0)) return false;
      const hpRatio = a.hp / a.maxHp;
      if (lane && !(hpRatio < 0.24 || (foesOn >= 2 && hpRatio < 0.36))) return false;
      const farThr = lane ? (tpUp ? (foesOn >= 2 ? 0.36 : 0.24) : (foesOn >= 2 ? 0.34 : 0.24)) : (foesOn >= 2 ? 0.68 : 0.54);
      const thr = f.dist(f.here,a.position) >= 1500 ? farThr : 0.36;
      return a.hp < a.maxHp * thr;
    }).sort((a,b) => a.hp/a.maxHp - b.hp/b.maxHp)[0];
    if (save && f.cast('R', save, save.position, Infinity)) return;
  }
  if (!e) return;
  const inc = f.incoming();
  if (f.ready('W') && (inc || d <= (e.attackRange || 175) + 80 && (h.hp < h.maxHp*0.90 || f.foes.length >= 2))) {
    const aim = f.offset(f.here, inc ? inc.position : e.position, 80);
    if (f.cast('W', undefined, aim, Infinity)) return;
  }
  const eReach = f.primitive('E','P07')?.dashDistance || f.reach('E') || 600;
  const alliesNear = 1 + f.ctx.allies.filter(a => a.hp > 0 && f.dist(a.position,e.position) <= 950).length;
  const foesNear = f.foes.filter(t => f.dist(t.position,e.position) <= 950).length;
  if (f.ready('E') && d <= eReach - 25 && ((alliesNear >= foesNear && (h.hp >= h.maxHp*0.42 || e.hp < e.maxHp*0.35)) || (h.hp >= h.maxHp*0.58 && e.hp < e.maxHp*0.26))) {
    const vel = e.velocity || {x:0,y:0};
    const lead = {
      x: Math.round(Math.max(0, Math.min(16000, e.position.x + vel.x * 4))),
      y: Math.round(Math.max(0, Math.min(16000, e.position.y + vel.y * 4)))
    };
    const leadD = f.dist(f.here, lead);
    if (leadD <= eReach) {
      const thru = f.offset(f.here, lead, Math.min(eReach - 12, leadD + 85));
      const dest = (f.safe(thru) && f.ctx.nav.isWalkable(thru)) ? thru : lead;
      if (f.safe(dest) && f.ctx.nav.isWalkable(dest) && f.cast('E', e, dest, eReach + 2)) return;
    }
  }
  if (f.aa(e)) return;
  if (f.ready('Q') && !(h.blindedTicks > 0) && h.attackCooldownTicks > 0 && !h.attackWindupTicks && d <= range + 80 &&
      f.cast('Q', e, e.position, range + 80, f.here, true)) return;
};
