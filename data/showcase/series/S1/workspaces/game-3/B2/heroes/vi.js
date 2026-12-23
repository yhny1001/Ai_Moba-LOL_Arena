module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return flow(f, ['Q', 'E', 'W', 'R']);
  // BO5#25 G3 1/4 vs Sej: W forever; never Q/R dunk full frost; E weave; kite 320 hard.
  const help = f.ctx.allies.some(a => a.hp && f.dist(a.position, e.position) < 900);
  const local = f.foes.filter(t => f.dist(t.position, e.position) <= 540).length;
  const low = e.hp < e.maxHp * 0.36;
  const sticky = ['amumu', 'zac', 'sejuani', 'skarner', 'maokai', 'nunu', 'rammus', 'jarvan_iv', 'poppy'].includes(e.championId);
  const sej = e.championId === 'sejuani';
  const poppy = e.championId === 'poppy';
  const suppressor = e.championId === 'skarner' || e.championId === 'amumu' || e.championId === 'warwick' || sej;
  const duelist = ['lee_sin', 'xin_zhao', 'jax', 'riven', 'jarvan_iv', 'kha_zix', 'ekko'].includes(e.championId);
  const flagDive = e.championId === 'jarvan_iv' || e.championId === 'vi';
  if (d <= 560 && (h.hp < h.maxHp * 0.80 || local >= 2 || sticky || suppressor || flagDive || sej || d < 460) && f.cast('W', e)) return;
  if (f.ready('R') && d <= (f.reach('R') || 800) &&
      (f.cluster(280, 800) || help && low || local >= 2 && help || e.hp < e.maxHp * 0.28) &&
      !(sej && e.hp > e.maxHp * 0.34 && !help) &&
      !(poppy && e.hp > e.maxHp * 0.40 && !help) &&
      !(sticky && e.hp > e.maxHp * 0.40 && !help && local <= 1) &&
      !(suppressor && e.hp > e.maxHp * 0.36 && !help) &&
      !(flagDive && e.hp > e.maxHp * 0.38 && !help) &&
      !(duelist && e.hp > e.maxHp * 0.44 && !help && local <= 1) &&
      f.cast('R', e, e.position)) return;
  const overwhelmed = local >= 2 && !help;
  if (d > 280 && d <= (f.reach('Q') || 725) && f.ready('Q') && h.hp >= h.maxHp * 0.40 && !overwhelmed && !(poppy && !help && e.hp > e.maxHp * 0.45) && f.cast('Q', e, e.position)) return;
  if (d <= h.stats.attackRange + 90 && f.ready('E') && f.cast('E')) return;
  if (overwhelmed && h.hp < h.maxHp * 0.45 && d < 560) {
    const back = f.offset(f.here, e.position, -320);
    if (f.safe(back) && f.ctx.nav.isWalkable(back)) f.action.move = { mode: 'path_to', target: back };
  }
  if (f.aa(e)) return;
  return flow(f, ['Q', 'E', 'W']) || f.aa(e);
};
