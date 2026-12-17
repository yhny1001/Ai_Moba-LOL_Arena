module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return flow(f, ['Q', 'E', 'W', 'R']);
  // BO5#1 G2 0/5 flex: clone peel first; never E-R dunk full tank; Q weave; R only clump/help/low.
  const help = f.ctx.allies.some(a => a.hp && f.dist(a.position, e.position) < 850);
  const local = f.foes.filter(t => f.dist(t.position, e.position) <= 540).length;
  const low = e.hp < e.maxHp * 0.40;
  const sticky = ['amumu', 'zac', 'sejuani', 'skarner', 'maokai', 'nunu', 'rammus', 'gragas'].includes(e.championId);
  const tanky = ((e.armor || 0) + (e.magicResist || 0) > 120) || e.maxHp > h.maxHp * 1.12 || sticky;
  const duelist = ['lee_sin', 'vi', 'xin_zhao', 'jax', 'diana', 'riven', 'jarvan_iv'].includes(e.championId);
  // W clone+stealth exit when low / outnumbered / sticky face.
  if ((h.hp < h.maxHp * 0.48 || local >= 2 && h.hp < h.maxHp * 0.62 || sticky && d < 520 && !help) && f.ready('W')) {
    const back = f.offset(f.here, e.position, -Math.min(275, 240));
    if (f.safe(back) && f.ctx.nav.isWalkable(back) && f.cast('W', undefined, back, 275, f.here, true)) return;
    if (f.cast('W', undefined, back)) return;
  }
  if (f.ready('R') && d <= 320 &&
      (f.cluster(300, 320) || help && low || local >= 2 && help || e.hp < e.maxHp * 0.30) &&
      !(sticky && e.hp > e.maxHp * 0.42 && !help && local <= 1) &&
      !(tanky && e.hp > e.maxHp * 0.45 && !help && local <= 1) &&
      !(duelist && e.hp > e.maxHp * 0.48 && !help && local <= 1) &&
      f.cast('R')) return;
  if (d > h.stats.attackRange + 40 && d <= (f.reach('E') || 650) &&
      (low || help && e.hp < e.maxHp * 0.50 || !sticky && !tanky && e.hp < e.maxHp * 0.48) &&
      !(sticky && e.hp > e.maxHp * 0.44 && !help) &&
      !(tanky && e.hp > e.maxHp * 0.48 && !help) &&
      !(duelist && e.hp > e.maxHp * 0.50 && !help) &&
      !(local >= 2 && h.hp < h.maxHp * 0.55) &&
      f.cast('E', e)) return;
  if (d <= h.stats.attackRange + 90 && f.ready('Q') && f.cast('Q')) return;
  if ((sticky || tanky || duelist) && d < 500 && h.hp < h.maxHp * 0.70 && !help) {
    const back = f.offset(f.here, e.position, -260);
    if (f.safe(back) && f.ctx.nav.isWalkable(back)) f.action.move = { mode: 'path_to', target: back };
  }
  if ((!sticky && !tanky || help || low) && f.aa(e)) return;
  return flow(f, ['Q', 'E', 'W']) || ((!sticky && !tanky || help || low) && f.aa(e));
};
