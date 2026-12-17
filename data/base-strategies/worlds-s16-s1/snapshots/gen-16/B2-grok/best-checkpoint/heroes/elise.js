module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const spider = h.transformedUntil > f.tick;
  if (!e) {
    if (spider) return flow(f, ['Q', 'W', 'E']) || f.aa();
    return flow(f, ['Q', 'W', 'E', 'R']);
  }
  // BO5#6 G2 1/5 vs Kha: human E+Q forever; spider ONLY low+help; never solo dunk isolator.
  const help = f.ctx.allies.some(a => a.hp && f.dist(a.position, e.position) < 900);
  const local = f.foes.filter(t => f.dist(t.position, e.position) <= 520).length;
  const low = e.hp < e.maxHp * 0.34;
  const ranged = (e.attackRange || 0) >= 400 || ['lillia', 'kindred', 'graves', 'nidalee', 'kayn', 'teemo'].includes(e.championId);
  const sticky = ['amumu', 'sejuani', 'zac', 'skarner', 'nunu', 'maokai'].includes(e.championId);
  const kindred = e.championId === 'kindred';
  const horse = e.championId === 'hecarim' || e.championId === 'jarvan_iv' || e.championId === 'vi' || e.championId === 'kha_zix' || e.championId === 'rengar';
  if (!spider) {
    if (d > 400 && d <= (f.reach('E') || 1075) && (low || help || local >= 2 || e.hp < e.maxHp * 0.55 || kindred || horse) &&
        f.shot('E', e)) return;
    if (d > 350 && d <= (f.reach('Q') || 615) && f.shot('Q', e)) return;
    if (d > 400 && d <= 950 && (sticky || horse || local >= 2 || kindred || e.hp < e.maxHp * 0.58) && f.cast('W', e, e.position)) return;
    if ((low && help || e.hp < e.maxHp * 0.28 || local >= 2 && help || horse && help && e.hp < e.maxHp * 0.42) && f.ready('R') && f.cast('R')) return;
    if ((ranged || horse) && d < Math.max(h.stats.attackRange + 80, 560) && h.hp < h.maxHp * 0.78) {
      const back = f.offset(f.here, e.position, -300);
      if (f.safe(back) && f.ctx.nav.isWalkable(back)) f.action.move = { mode: 'path_to', target: back };
    }
    if ((!ranged && !horse || help || low) && !kindred && f.aa(e)) return;
    if (kindred && (help || low) && f.aa(e)) return;
    return flow(f, ['Q', 'E', 'W']);
  }
  // Spider: Q execute, E rappel only low/help, W AS; never dive full horse/Kindred alone.
  if (low && d <= (f.reach('Q') || 475) && f.cast('Q', e)) return;
  if (d > 280 && d <= (f.reach('E') || 750) && (low || help && e.hp < e.maxHp * 0.46) &&
      !(ranged && e.hp > e.maxHp * 0.38 && !help) &&
      !(kindred && e.hp > e.maxHp * 0.36 && !help) &&
      !(horse && e.hp > e.maxHp * 0.40 && !help) &&
      !(local >= 2 && h.hp < h.maxHp * 0.52) &&
      f.cast('E', e, e.position)) return;
  if (d <= 450 && (h.hp < h.maxHp * 0.70 || local >= 2 || horse) && f.cast('W')) return;
  if (d <= (f.reach('Q') || 475) && (low || help || !ranged && !horse) && f.cast('Q', e)) return;
  if ((h.hp < h.maxHp * 0.42 || local >= 2 && h.hp < h.maxHp * 0.55 || ranged && d < 520 && !low || kindred && d < 500 || horse && d < 520 && !help) &&
      f.ready('R') && f.cast('R')) return;
  if ((low || help || !ranged && !horse) && f.aa(e)) return;
  return flow(f, ['Q', 'E', 'W']) || (low || help ? f.aa(e) : false);
};
