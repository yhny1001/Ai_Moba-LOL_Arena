// Zac: E is the 1200-unit engage, W is the clear and the fight, R disrupts the backline.
// G2 9/1/22: the passive split kept me alive through 37 minutes of teamfighting.
module.exports = (f,flow) => {
  const h = f.h, e = f.enemy;
  if (!e) return;
  const d = f.dist(f.here,e.position);
  const near = f.foes.filter(t => f.dist(f.here,t.position) <= 430);
  const friends = f.ctx.allies.filter(a => a.hp > a.maxHp*0.3 && f.dist(a.position,e.position) <= 1100).length;
  // Unstable Matter is the clear and the brawl: 350 radius, % max HP, 1s cooldown.
  if (near.length && f.cast('W',undefined,f.here,0,f.here)) return;
  // Elastic Slingshot: 1200 range charge into the cluster. Only with follow-up.
  if (f.ready('E') && d > h.stats.attackRange+60 && d <= 1200 && f.safe(e.position) &&
      (friends >= 1 || e.hp < e.maxHp*0.45) && h.hp > h.maxHp*0.4 &&
      f.cast('E',undefined,e.position)) return;
  // Stretching Strike: pick up two targets or poke from 800.
  if (f.ready('Q') && d <= 800 && (friends || e.hp < e.maxHp*0.55) && f.shot('Q',e)) return;
  if (f.aa(e)) return;
  // Let's Bounce: teamfight disruption, not a 1v1 tool.
  if (f.ready('R') && near.length >= 2 && h.hp > h.maxHp*0.45 &&
      (friends >= 1 || near.every(t => t.hp < t.maxHp*0.5)) && f.use('R')) return;
  return flow(f,['W','Q','E']);
};
