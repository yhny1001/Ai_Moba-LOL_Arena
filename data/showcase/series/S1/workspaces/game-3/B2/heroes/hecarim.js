module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return flow(f, ['Q', 'W', 'E', 'R']);
  // BO5#27 G2 0/5 vs Lee: never E-R dunk full duelist alone; W drain first; Q weave; R only clump/help/low.
  const help = f.ctx.allies.some(a => a.hp && f.dist(a.position, e.position) < 850);
  const local = f.foes.filter(t => f.dist(t.position, e.position) <= 540).length;
  const low = e.hp < e.maxHp * 0.40;
  const duelist = ['xin_zhao', 'vi', 'lee_sin', 'jax', 'jarvan_iv', 'wukong', 'diana', 'rek_sai', 'riven'].includes(e.championId);
  const sticky = ['amumu', 'zac', 'sejuani', 'skarner', 'maokai', 'nunu', 'rammus', 'gragas'].includes(e.championId);
  if (d <= 525 && (h.hp < h.maxHp * 0.78 || local >= 2 || sticky || duelist || d < 450) && f.cast('W')) return;
  if (f.ready('R') && d <= (f.reach('R') || 1000) &&
      (f.cluster(300, 900) || help && low || local >= 2 && help || e.hp < e.maxHp * 0.30) &&
      !(duelist && e.hp > e.maxHp * 0.42 && !help && local <= 1) &&
      !(sticky && e.hp > e.maxHp * 0.40 && !help && local <= 1) &&
      f.cast('R', e, e.position)) return;
  if (d > h.stats.attackRange + 30 && d <= 1000 && f.ready('E') &&
      (low || help && e.hp < e.maxHp * 0.48 || e.hp < e.maxHp * 0.42 && !duelist && !sticky) &&
      !(duelist && e.hp > e.maxHp * 0.48 && !help) &&
      !(sticky && e.hp > e.maxHp * 0.44 && !help) &&
      !(local >= 2 && h.hp < h.maxHp * 0.55 && !help) &&
      f.cast('E')) return;
  if (d <= 350 && f.cast('Q')) return;
  if ((sticky || duelist) && d < 520 && (h.hp < h.maxHp * 0.72 || !help)) {
    const back = f.offset(f.here, e.position, -280);
    if (f.safe(back) && f.ctx.nav.isWalkable(back)) f.action.move = { mode: 'path_to', target: back };
  }
  if ((!sticky && !duelist || help || low) && f.aa(e)) return;
  return flow(f, ['Q', 'E', 'W']) || ((!sticky && !duelist || help || low) && f.aa(e));
};
