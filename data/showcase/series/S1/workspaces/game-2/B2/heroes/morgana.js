module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return flow(f, ['Q', 'W', 'E', 'R']);
  // BO5#30 G3 3/6 vs Zac: Q bind poke forever; W zone; E self/ally; R only clump/help — never solo dunk Zac.
  const help = f.ctx.allies.some(a => a.hp && f.dist(a.position, e.position) < 900);
  const local = f.foes.filter(t => f.dist(t.position, e.position) <= 540).length;
  const low = e.hp < e.maxHp * 0.40;
  const sticky = ['zac', 'amumu', 'sejuani', 'skarner', 'maokai', 'nunu', 'rammus'].includes(e.championId);
  const diver = ['lee_sin', 'vi', 'jarvan_iv', 'xin_zhao', 'diana', 'ekko', 'rek_sai', 'hecarim'].includes(e.championId);
  const rangedJg = (e.attackRange || 0) >= 400 || ['kindred', 'graves', 'elise', 'nidalee', 'kayn'].includes(e.championId);
  const allyNeed = f.ctx.allies.find(a => a.hp > 0 && a.hp < a.maxHp * 0.55 && f.dist(f.here, a.position) <= 800);
  // Black shield self/ally first vs Zac sling / diver engage.
  if ((h.hp < h.maxHp * 0.62 || sticky && d < 620 || diver && d < 560 || local >= 2) && f.cast('E', h, f.here)) return;
  if (allyNeed && (sticky || diver || local >= 2) && f.cast('E', allyNeed, allyNeed.position)) return;
  if (f.shot('Q', e)) return;
  if (d > 280 && d <= 900 && (sticky || diver || local >= 2 || low || e.hp < e.maxHp * 0.58) &&
      f.cast('W', e, e.position)) return;
  if (f.ready('R') && d <= (f.reach('R') || 625) &&
      (f.cluster(300, 625) || help && low || local >= 2 && help || e.hp < e.maxHp * 0.28) &&
      !(sticky && e.hp > e.maxHp * 0.42 && !help && local <= 1) &&
      !(diver && e.hp > e.maxHp * 0.46 && !help && local <= 1) &&
      !(rangedJg && e.hp > e.maxHp * 0.48 && !help && local <= 1) &&
      f.cast('R', e, e.position)) return;
  if ((sticky || diver || rangedJg) && d < Math.max(h.stats.attackRange + 80, 520) && h.hp < h.maxHp * 0.72 && !help) {
    const back = f.offset(f.here, e.position, -280);
    if (f.safe(back) && f.ctx.nav.isWalkable(back)) f.action.move = { mode: 'path_to', target: back };
  }
  if ((!sticky && !diver || help || low) && f.aa(e)) return;
  return flow(f, ['Q', 'W', 'E']) || ((!sticky && !diver || help || low) && f.aa(e));
};
