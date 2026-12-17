module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) {
    const chaser = f.foes.find(t => f.dist(f.here,t.position) <= 250);
    if (chaser && f.ready('W') && f.cast('W', chaser)) return;
    return;
  }
  const range = h.stats.attackRange;
  const execFoe = f.foes.some(t => f.dist(f.here,t.position) <= 680 &&
    ['garen','darius','cho_gath','urgot','veigar','pyke','evelynn','sett'].includes(t.championId));
  if (f.recast('R')) {
    const expiring = h.skills.R.recastUntil - f.tick <= 18 || h.hp < h.maxHp*(execFoe ? 0.40 : 0.34);
    const rMax = Math.min(f.reach('R') || 900, 880);
    const kill = f.foes.find(t => {
      const td = f.dist(f.here,t.position);
      return td <= rMax && (f.executes('R',t) || expiring || (td <= 520 && t.hp < t.maxHp*0.42));
    });
    if (kill && f.cast('R',kill,kill.position,Infinity)) return;
  } else if (f.ready('R') && !(h.transformedUntil > f.tick) && d <= 440 &&
      (e.hp < e.maxHp*0.86 || f.foes.length >= 2 || h.hp < h.maxHp*0.68) && f.cast('R')) return;
  const alliesNear = 1 + f.ctx.allies.filter(a => a.hp > 0 && f.dist(a.position,e.position) <= 1050).length;
  const foesNear = f.foes.filter(t => f.dist(t.position,e.position) <= 1050).length;
  const lowDanger = h.hp < h.maxHp*(execFoe ? 0.44 : 0.34) && e.hp > e.maxHp*0.26;
  const canDive = !lowDanger && (alliesNear >= foesNear || (h.hp >= h.maxHp*0.55 && e.hp < e.maxHp*0.30));
  const inc = f.incoming();
  if (f.ready('E') && (inc || lowDanger && d <= 420 || (canDive && d > range + 95 && d <= 450 && (h.hp >= h.maxHp*0.64 || e.hp < e.maxHp*0.38)))) {
    const eReach = f.reach('E') || 250;
    const evade = lowDanger || (inc && (h.hp < h.maxHp*0.62 || !canDive));
    const dest = evade ? f.offset(e.position,f.here,d + Math.max(40,eReach-8)) : (d <= eReach ? e.position : f.offset(f.here,e.position,Math.max(40,eReach-8)));
    if (f.safe(dest) && f.ctx.nav.isWalkable(dest) && f.cast('E',undefined,dest,eReach+2)) return;
  }
  if (f.aa(e)) return;
  if (f.ready('W') && d <= 250 && (h.attackCooldownTicks > 0 || d > range + 20 || f.foes.length >= 2) && f.cast('W',e)) return;
  if (f.ready('Q') && (canDive || d <= range + 55) && (d > range + 55 || h.attackCooldownTicks > 0 || (h.skills.Q.stage || 0) > 0)) {
    const qReach = Math.max(f.reach('Q') || 0, 225);
    if (d <= qReach + range + 110) {
      const dest = d <= qReach ? e.position : f.offset(f.here,e.position,Math.max(40,qReach-8));
      if (f.safe(dest) && f.ctx.nav.isWalkable(dest) && f.cast('Q',e,dest,qReach+2)) return;
    }
  }
  if (f.ready('E') && h.attackCooldownTicks > 0 && h.hp < h.maxHp*0.80 && d <= 360) {
    const eReach = f.reach('E') || 250;
    const retreat = h.skills.Q.cooldownTicks > 0 && h.skills.W.cooldownTicks > 0 && h.hp < h.maxHp*0.58 && (e.attackRange || 175) < 300;
    const dest = retreat ? f.offset(e.position,f.here,d + Math.max(40,eReach-8)) : (d <= eReach ? e.position : f.offset(f.here,e.position,Math.max(40,eReach-8)));
    if (f.safe(dest) && f.ctx.nav.isWalkable(dest) && f.cast('E',undefined,dest,eReach+2)) return;
  }
};
