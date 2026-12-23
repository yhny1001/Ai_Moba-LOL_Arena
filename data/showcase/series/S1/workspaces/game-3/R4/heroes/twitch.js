module.exports = (f,flow) => {
  const h=f.h, e=f.enemy;
  if (!e) return;
  const d=f.dist(f.here,e.position), range=h.stats.attackRange;
  const close=f.foes.filter(t => f.dist(f.here,t.position)<=750);
  const backed=f.ctx.allies.some(a => a.hp && f.dist(a.position,e.position)<=950);
  const spray=h.transformedUntil>f.tick;
  // 被突脸时先用伪装和移速拉开，不再把 Q 留到死亡回放；远距离消耗不触发。
  if (!spray && h.hp<h.maxHp*0.55 && f.ready('Q') &&
      close.some(t => t.attackRange<400 || f.dist(f.here,t.position)<330) &&
      f.cast('Q',undefined,f.here,0,f.here,true)) return;
  // Rat-Ta-Tat-Tat is a real DPS window, saved for a supported fight or a cluster.
  if (!spray && d<=range+300 && f.ready('R') &&
      (close.length>=2 || f.foes.length>=2 && backed || backed && d<=range+220) &&
      f.cast('R',undefined,f.here,0,f.here,true)) return;
  // Slow a diver before it reaches the attack range, then keep delivering bolts.
  if (e.attackRange<400 && d<720 && h.attackCooldownTicks>0 &&
      f.cast('W',e,e.position,f.reach('W'))) return;
  if (f.aa(e)) return;
  const stacks=f.mark(e,/venom|poison|twitch/i);
  // Contaminate after the AA: cash a full stack count, an execute, or a target
  // leaving bolt range. Do not replace a ready basic attack with the detonation.
  if (f.ready('E') && (f.executes('E',e) || stacks>=6 || stacks>=3 && d>range+80) &&
      f.use('E',e)) return;
  if (h.attackCooldownTicks>2 && d<=f.reach('W') &&
      f.cast('W',e,e.position,f.reach('W'))) return;
};
