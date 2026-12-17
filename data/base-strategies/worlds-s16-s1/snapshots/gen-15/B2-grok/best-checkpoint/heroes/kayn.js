module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return flow(f, ['Q', 'W', 'E', 'R']);
  // BO5#10 G2 1/4 vs Hecarim: E wall-exit first when low; R only low/help; W poke then Q hop.
  const help = f.ctx.allies.some(a => a.hp && f.dist(a.position, e.position) < 800);
  const local = f.foes.filter(t => f.dist(t.position, e.position) <= 520).length;
  const low = e.hp < e.maxHp * 0.42;
  // G2 0/3 vs Skarner: W poke forever; R/Q only low+help; E wall-exit first vs suppressors.
  const duelist = ['hecarim', 'lee_sin', 'vi', 'xin_zhao', 'jarvan_iv', 'volibear', 'rek_sai', 'skarner', 'amumu'].includes(e.championId);
  const tanky = ((e.armor || 0) + (e.magicResist || 0) > 115) || e.maxHp > h.maxHp * 1.10 ||
    ['skarner', 'amumu', 'sejuani', 'zac', 'maokai', 'nunu', 'rammus'].includes(e.championId);
  const suppressor = ['skarner', 'amumu', 'warwick', 'malzahar'].includes(e.championId);
  // R absorb only when prey is low or we have numbers — never dunk full HP Skarner alone.
  if (f.ready('R') && d <= (f.reach('R') || 550) &&
      (low || help && e.hp < e.maxHp * 0.48 || f.executes('R', e)) &&
      !(duelist && e.hp > e.maxHp * 0.42 && !help) &&
      !(tanky && e.hp > e.maxHp * 0.40 && !help) &&
      !(suppressor && e.hp > e.maxHp * 0.35 && !help) &&
      !(local >= 2 && h.hp < h.maxHp * 0.50 && !help) &&
      f.cast('R', e)) return;
  // E through wall to peel when low / outnumbered / Skarner in face.
  if ((h.hp < h.maxHp * 0.42 || suppressor && d < 520 || local >= 2 && h.hp < h.maxHp * 0.58) && f.ready('E')) {
    const back = f.offset(f.here, e.position, -Math.min(400, 340));
    if (f.safe(back) && f.ctx.nav.isWalkable(back) && f.cast('E', undefined, back, 400, f.here, true)) return;
    if (f.cast('E', undefined, back)) return;
  }
  if (d > 280 && d <= (f.reach('W') || 700) && f.cast('W', e, e.position)) return;
  if (d > h.stats.attackRange + 40 && d <= (f.reach('Q') || 350) &&
      (low || help && e.hp < e.maxHp * 0.55 || !duelist && !tanky && e.hp < e.maxHp * 0.55) &&
      !(duelist && e.hp > e.maxHp * 0.48 && !help) &&
      !(tanky && e.hp > e.maxHp * 0.45 && !help) &&
      !(suppressor && e.hp > e.maxHp * 0.40 && !help) &&
      f.cast('Q', undefined, e.position)) return;
  if (d <= h.stats.attackRange + 90 && f.ready('Q') && f.cast('Q', undefined, e.position)) return;
  if (f.aa(e)) return;
  return flow(f, ['Q', 'W', 'E']) || f.aa(e);
};
