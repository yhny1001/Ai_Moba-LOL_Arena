module.exports = f => {
  const target = f.enemy, h = f.h;
  const gap = f.dist(f.here,target.position), range = h.stats.attackRange;
  const recoil = f.primitive('R','P08');
  if (f.executes('R',target) && (!recoil || f.safe(f.offset(f.here,target.position,-recoil.vaultDistance))) && f.shot('R',target)) return;
  if (f.aa(target) || f.shot('Q',target) || f.shot('W',target)) return;
  const dash = f.primitive('E','P07');
  if (!dash || h.grounded || !f.ready('E')) return;
  const chase = target.hp < target.maxHp * 0.4 && f.ctx.allies.some(a => a.hp > 0 && f.dist(a.position,target.position) <= (a.stats?.attackRange || 450) + 350);
  if (gap >= range - 100 && !(chase && gap > range + 43)) return;
  const edge = f.offset(target.position,f.here,range - 12);
  const landing = f.offset(f.here,edge,Math.min(dash.dashDistance,f.dist(f.here,edge)));
  if (f.safe(landing) && f.ctx.nav.isWalkable(landing)) f.cast('E',undefined,landing,dash.dashDistance + 1);
};