module.exports = (f,flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here,e.position) : Infinity;
  if (!e) return;
  const frost = f.primitive('E','P22');
  const need = frost?.maxStacks || 1;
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
  if (clump && f.cast('Q',undefined,clump)) { f.cast('W',undefined,clump,f.reach('W'),f.here,true); return; }
  if (d > h.stats.attackRange+60 && d <= f.reach('Q') && f.ready('Q') && f.safe(e.position) &&
      (e.hp < e.maxHp*0.6 || f.ctx.allies.some(a => a.hp && f.dist(a.position,e.position) <= 900)) &&
      f.cast('Q',e,e.position)) return;
  if (f.ready('W') && d <= f.reach('W') && f.cast('W',e,e.position)) return;
  if (f.aa(e)) return;
  // Lasso when it cannot be body-blocked and someone is close enough to follow up.
  if (f.ready('R') && d <= f.reach('R') && f.ctx.allies.some(a => a.hp && f.dist(a.position,e.position) <= 1100) &&
      !f.ctx.math.isBlockedByMinion(f.here,e.position,160) &&
      (f.foes.filter(t => f.dist(f.here,t.position) <= 900).length >= 2 || e.hp < e.maxHp*0.55) &&
      f.shot('R',e)) return;
  return flow(f,['Q','W','R']);
};
