// Jarvan IV: 0/6/1 into Sejuani+Thornmail. Cataclysm walls ME in with them — it is a team button,
// not a duel button. Flag for vision/speed, Q for the poke, W to eat the return burst, R to convert.
module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  if (!e) return;
  const d = f.dist(f.here,e.position);
  const near = f.foes.filter(t => f.dist(f.here,t.position) <= 520);
  const friends = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(a.position,e.position) <= 1000).length;
  const reachR = f.reach('R') || 650;
  // Golden Aegis shields and slows: spend it while the burst is landing, not after the death.
  if (near.length && (h.hp < h.maxHp*0.78 || near.length >= 2) && f.cast('W',undefined,f.here,0,f.here)) return;
  // Standard first: it is free damage, vision and the attack-speed aura before any commitment.
  if (f.ready('E') && d <= f.reach('E') && (friends || e.hp < e.maxHp*0.55) &&
      f.cast('E',undefined,e.position)) return;
  if (f.shot('Q',e)) return;
  // A 200-armor tank at full HP is not a Cataclysm target: the ring only traps me next to him.
  const wall = (e.armor >= 110 || e.maxHp > h.maxHp*1.5) && e.hp > e.maxHp*0.5;
  // G1 3/8/15：R 只凭墙条件+1 名友军就框人，被 Lee Sin 接应反打困在圈里。
  // 现在要求落点局部人数不劣（含我自己），否则保留 E-Q 消耗。
  const collapse = f.foes.filter(t => f.dist(e.position,t.position) <= 700).length;
  const numbersOk = friends + 1 >= collapse;
  if (f.ready('R') && d <= reachR && !wall && h.hp > h.maxHp*0.5 && f.safe(e.position) && numbersOk &&
      (f.executes('R',e) || friends >= 1 && (e.hp < e.maxHp*0.6 || f.cluster(220,reachR))) &&
      f.cast('R',e,e.position,reachR)) return;
  if (f.aa(e)) return;
  return flow(f,['Q','E','W']);
};
