module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position), range=h.stats.attackRange;
  // 先把减速交给真正的突进，避免近身后才原地读枪林弹雨。
  if (e.attackRange<400 && d<720 && f.ready('E') &&
      f.cast('E',e,e.position,f.reach('E'))) return;
  const close=f.foes.filter(t => f.dist(f.here,t.position)<=700);
  const backed=f.ctx.allies.some(a => a.hp && f.dist(a.position,e.position)<=900);
  const multi=f.cluster(420,d+120);
  const diving=close.some(t => t.attackRange<400 || ['samira','tristana','lucian','vayne'].includes(t.championId));
  // 弹幕不是单人站桩邀请：必须有队友在近侧保排，且没有可见弹道正朝脸上来。
  const safeChannel=!diving && backed && h.hp>=h.maxHp*0.50 && !f.incoming();
  // 两名敌人贴脸不是开大邀请函；有掩护的聚团、残血窗口或确定斩杀才读弹幕。
  if (f.ready('R') && d<=f.reach('R') &&
      (f.executes('R',e) || safeChannel && (multi || close.length>=2 && backed || backed && e.hp<e.maxHp*0.55)) &&
      f.cast('R',e,multi || e.position,f.reach('R'))) return;
  if (d<=range+75 && f.ready('W') && f.cast('W',undefined,f.here,0,f.here,true)) return;
  if (f.aa(e)) return;
  if ((h.attackCooldownTicks>0 || d>range+43) && d<=f.reach('Q') && f.shot('Q',e)) return;
  if (h.attackCooldownTicks>5 && d<=f.reach('E') && f.cast('E',e,e.position,f.reach('E'))) return;
};
