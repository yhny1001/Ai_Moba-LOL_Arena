module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const frost = f.primitive('E','P22');
  // synergy 明写：叠满 4 层 sejuani_frost 才能 E 眩晕；P22 的 maxStacks=1 只是 permafrost 触发层。
  // 旧 need=1 让 1 层就按 E（本 BO5 E 54/154）。
  const need = Math.max(4, frost?.maxStacks || 1);
  // Permafrost only stuns at full stacks: never burn E on an unmarked target.
  const frozen = f.foes.find(t => f.mark(t,/permafrost|frost|sejuani/i,frost?.markId) >= need &&
    f.dist(f.here,t.position) <= f.reach('E'));
  if (frozen) {
    if (f.cast('E',frozen)) return;
    if (f.aa(frozen)) return;
  }
  const charge = f.primitive('Q','P20');
  const clump = charge && f.cluster(charge.radius || 150,f.reach('Q'));
  // Chain the knockup straight into W so the flail applies the stacks while they are airborne.
  if (clump && f.cast('Q',undefined,clump)) { f.cast('W',undefined,clump,f.primitive('W','P06')?.range || 450,f.here,true); return; }
  if (d > h.stats.attackRange+60 && d <= f.reach('Q') && f.ready('Q') && f.safe(e.position) &&
      (e.hp < e.maxHp*0.6 || f.ctx.allies.some(a => a.hp && f.dist(a.position,e.position) <= 900)) &&
      f.cast('Q',e,e.position)) return;
  // W 是两段几何：第一段 P06 锥形只有 450 码/80°，第二段 P02 直线 600 码/宽150。
  // 旧代码按 castRange 600 出手，450~600 之间第一段必空（本 BO5 W 命中 129/621）。
  // 只在锥形能覆盖的距离出手，并按 velocity 提前量对准两段共同轴线。
  const line = f.primitive('W','P02');
  const coneReach = (f.primitive('W','P06')?.range || 450) + 30;
  if (f.ready('W') && d <= coneReach) {
    // 第一段 P06 是瞬时锥形（projectileSpeed 0），提前量只能按第二段 P02 的 75u/t 取一半；
    // 旧的 predictIntercept(...,75) 在侧向移动时把锥形甩到目标身侧（W 129/621）。
    const flight = Math.min(6, d / Math.max(1, line?.projectileSpeed || 75)) * 0.5;
    const aim = { x: Math.round(e.position.x + (e.velocity?.x || 0) * flight),
      y: Math.round(e.position.y + (e.velocity?.y || 0) * flight) };
    const target = f.dist(f.here, aim) <= coneReach ? aim : e.position;
    if (f.cast('W',undefined,target,coneReach,f.here)) return;
  }
  if (f.aa(e)) return;
  // Lasso when it cannot be body-blocked and someone is close enough to follow up.
  if (f.ready('R') && d <= f.reach('R') && f.ctx.allies.some(a => a.hp && f.dist(a.position,e.position) <= 1100) &&
      !f.ctx.math.isBlockedByMinion(f.here,e.position,160) &&
      (f.foes.filter(t => f.dist(f.here,t.position) <= 900).length >= 2 || e.hp < e.maxHp*0.55) &&
      f.shot('R',e)) return;
  // 锥形够不到就先贴身（fight.walk 已写好移动），不再空放第一段。
  if (d <= f.reach('W') && f.ready('W')) return;
  return flow(f,['Q','W','R']);
};
