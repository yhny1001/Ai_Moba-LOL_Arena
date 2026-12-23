module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return flow(f, ['E', 'Q', 'W', 'R']);
  // BO5#19 G4 0/0/1 883dmg vs Kindred: Q poke forever; E only help/low; R clump/peel; never solo sling kite.
  const help = f.ctx.allies.some(a => a.hp && f.dist(a.position, e.position) < 850);
  const clump = f.cluster(320, f.reach('R') || 300);
  const local = f.foes.filter(t => f.dist(t.position, e.position) <= 520).length;
  const low = e.hp < e.maxHp * 0.42;
  const rangedJg = (e.attackRange || 0) >= 400 || ['kindred', 'graves', 'elise', 'nidalee', 'kayn'].includes(e.championId);
  if (f.ready('R') && d <= (f.reach('R') || 300) &&
      (clump || local >= 2 || help && low || h.hp < h.maxHp * 0.38) &&
      !(rangedJg && e.hp > e.maxHp * 0.48 && !help && local <= 1) &&
      f.cast('R', e, e.position)) return;
  if (f.shot('Q', e)) return;
  if (!f.recast('E') && d > 400 && d <= (f.reach('E') || 1200) &&
      (help && (low || e.hp < e.maxHp * 0.55) || low && local >= 2 || help && local >= 2) &&
      !(rangedJg && e.hp > e.maxHp * 0.50 && !help) &&
      f.cast('E', undefined, e.position)) return;
  if (d <= 350 && f.cast('W', e, e.position)) return;
  if (rangedJg && d < 480 && h.hp < h.maxHp * 0.70 && !help) {
    const back = f.offset(f.here, e.position, -220);
    if (f.safe(back) && f.ctx.nav.isWalkable(back)) f.action.move = { mode: 'path_to', target: back };
  }
  if ((!rangedJg || help || low) && f.aa(e)) return;
  return flow(f, ['Q', 'W', 'E']) || ((!rangedJg || help || low) && f.aa(e));
};
