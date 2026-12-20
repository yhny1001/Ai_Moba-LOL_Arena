// Amumu: the bandage is a one-way ticket. Only board when the team is boarding with me.
module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  const near = f.foes.filter(t => f.dist(f.here,t.position) <= 520);
  const friends = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(f.here,a.position) <= 1100).length;
  // Despair is a 3s aura on a 1s cooldown: refreshing it every second only burns the mana bar.
  if (near.some(t => f.dist(f.here,t.position) <= 330) && !(h.skills.W.activeUntil > f.tick) &&
      f.cast('W',undefined,f.here,0,f.here)) return;
  // Tantrum is both the clear and the fight, and every hit we eat shortens it again.
  if (near.some(t => f.dist(f.here,t.position) <= 330) && f.cast('E',undefined,f.here,0,f.here)) return;
  if (!e) return;
  const d = f.dist(f.here,e.position);
  // 550-radius stun: two bodies, or one body our carries can actually convert.
  if (f.ready('R') && near.length >= 2 && (friends || h.hp > h.maxHp*0.62) &&
      f.cast('R',undefined,f.here,0,f.here)) return;
  if (f.ready('R') && near.length === 1 && friends && near[0].hp < near[0].maxHp*0.6 &&
      f.cast('R',undefined,f.here,0,f.here)) return;
  // G1 0/11: hook_engage always took the dash_to_mark recast, riding the bandage into healthy duos.
  if (f.recast('Q')) {
    const tagged = f.foes.find(t => t.id === f.mem.QTarget) ||
      f.foes.find(t => f.mark(t,/bandage|sad|amumu/i) > 0);
    if (tagged && friends && h.hp > h.maxHp*0.55 && f.safe(tagged.position) &&
        f.cast('Q',tagged,tagged.position,1100)) return;
    return flow(f,['E','W']);
  }
  // Throw from fog only into a fight the numbers already win, on a clean (unblocked) line.
  if (f.ready('Q') && d <= 1050 && h.hp > h.maxHp*0.5 && (friends || e.hp < e.maxHp*0.35) &&
      !f.ctx.math.isBlockedByMinion(f.here,e.position,90) && f.shot('Q',e)) return;
  if (f.aa(e)) return;
  return flow(f,['E','W']);
};
