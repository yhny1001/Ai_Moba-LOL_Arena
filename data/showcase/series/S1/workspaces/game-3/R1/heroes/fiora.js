module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  // 心眼刀：招架迎面弹道（盖伦Q、控制技能）再反刺减速。
  const missile = f.incoming();
  if (missile && d <= 600 && f.cast('W',undefined,f.offset(f.here,missile.position,80),Infinity)) return;
  // 无双挑战：血量占优或有队友跟进的单挑才交，别拿R乱开团。
  if (d <= 460 && h.hp > h.maxHp*0.5 &&
      (h.hp/h.maxHp >= e.hp/e.maxHp - 0.05 ||
       f.ctx.allies.some(a => a.hp > 0 && f.dist(a.position,e.position) <= 900)) &&
      f.cast('R',e,e.position,460)) return;
  // 破空斩：只作贴身追击/戳破绽的位移，残血不交。
  if (d > h.stats.attackRange+20 && d <= 400 && h.hp > h.maxHp*0.45 &&
      f.cast('Q',e,e.position,400)) return;
  if (f.aa(e)) return;
  // 夺命连刺：AA转CD时用E重置，白嫖两段强化平A（第二段必暴）。
  if (f.ready('E') && h.attackCooldownTicks && !h.attackWindupTicks && d <= h.stats.attackRange+80) {
    f.cast('E',e,e.position,h.stats.attackRange+80,f.here,true);
    if (f.aa(e)) return;
  }
  if (d <= h.stats.attackRange+43 && f.aa(e)) return;
  return flow(f,['Q','W','E']);
};
