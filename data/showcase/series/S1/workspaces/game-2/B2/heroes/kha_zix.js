module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return flow(f, ['R', 'E', 'Q', 'W']);
  // BO5#25 G2 2/7 vs Diana: R exit earlier; never E full AP diver; W poke; Q isolated only.
  const isolated = f.foes.filter(t => f.dist(t.position, e.position) <= 425).length <= 1;
  const help = f.ctx.allies.some(a => a.hp && f.dist(a.position, e.position) < 800);
  const local = f.foes.filter(t => f.dist(t.position, e.position) <= 520).length;
  const low = e.hp < e.maxHp * 0.38;
  const duelist = ['xin_zhao', 'lee_sin', 'vi', 'jax', 'riven', 'warwick', 'skarner', 'diana', 'volibear'].includes(e.championId);
  const tanky = ((e.armor || 0) + (e.magicResist || 0) > 120) || e.maxHp > h.maxHp * 1.15 || e.championId === 'volibear';
  const apDiver = e.championId === 'diana' || e.championId === 'ekko' || e.championId === 'volibear' || ((e.abilityPower || 0) > 80 && e.attackRange < 400);
  if ((h.hp < h.maxHp * 0.44 || local >= 2 && h.hp < h.maxHp * 0.60 || apDiver && d < 520 && h.hp < h.maxHp * 0.62) && f.cast('R')) return;
  if (isolated && low && d <= f.reach('Q') && f.cast('Q', e)) return;
  if (isolated && d <= f.reach('Q') && (low || help || !duelist && !tanky && !apDiver) && f.cast('Q', e)) return;
  if (d > h.stats.attackRange + 50 && d <= f.reach('E') &&
      (low || help && e.hp < e.maxHp * 0.50 || isolated && e.hp < e.maxHp * 0.52) &&
      !(duelist && e.hp > e.maxHp * 0.42 && !help) &&
      !(apDiver && e.hp > e.maxHp * 0.40 && !help) &&
      !(tanky && e.hp > e.maxHp * 0.46 && !help) &&
      !(local >= 2 && h.hp < h.maxHp * 0.58) &&
      f.cast('E', undefined, e.position)) return;
  if (f.shot('W', e)) return;
  if (d <= f.reach('Q') && (isolated || low || help) && !(apDiver && e.hp > e.maxHp * 0.48 && !help) && f.cast('Q', e)) return;
  if (apDiver && d < 480 && h.hp < h.maxHp * 0.70 && !help) {
    const back = f.offset(f.here, e.position, -260);
    if (f.safe(back) && f.ctx.nav.isWalkable(back)) f.action.move = { mode: 'path_to', target: back };
  }
  if (!(h.transformedUntil > f.tick) && d < 650 && (local >= 2 || h.hp < h.maxHp * 0.55 || apDiver && d < 520)) f.cast('R');
  return flow(f, ['Q', 'W', 'E']) || (isolated || low || help ? f.aa(e) : false);
};
