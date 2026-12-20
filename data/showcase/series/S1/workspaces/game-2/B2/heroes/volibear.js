module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return flow(f, ['Q', 'W', 'E', 'R']);
  // BO5#18 0/3 vs J4: E shield first vs flag-EQ; never Q-R dive full HP flag alone; W only marked/low/help.
  const help = f.ctx.allies.some(a => a.hp && f.dist(a.position, e.position) < 900);
  const marked = f.mark(e, /volibear|frenzy|wound|bite/i) > 0;
  const low = e.hp < e.maxHp * 0.42;
  const local = f.foes.filter(t => f.dist(t.position, e.position) <= 560).length;
  const ranged = (e.attackRange || 0) >= 400 || ['kindred', 'graves', 'nidalee', 'elise', 'kayn'].includes(e.championId);
  const sticky = ['zac', 'amumu', 'sejuani', 'maokai', 'nunu', 'skarner'].includes(e.championId);
  const flagDive = e.championId === 'jarvan_iv' || e.championId === 'vi';
  const tanky = ((e.armor || 0) + (e.magicResist || 0) > 130) || e.maxHp > h.maxHp * 1.15 || sticky || flagDive;
  // E first vs J4 flag / sticky / ranged before any Q commit.
  if (d <= 580 && (h.hp < h.maxHp * 0.80 || local >= 2 || ranged || sticky || flagDive || d < 450) && f.cast('E', e, e.position)) return;
  if (f.ready('R') && d <= (f.reach('R') || 550) &&
      (f.cluster(300, 550) || help && low || e.hp < e.maxHp * 0.32 || local >= 2 && help ||
        help && ranged && e.hp < e.maxHp * 0.45) &&
      !(sticky && e.hp > e.maxHp * 0.48 && !help && local <= 1) &&
      !(flagDive && e.hp > e.maxHp * 0.45 && !help && local <= 1) &&
      f.cast('R', e, e.position)) return;
  // Q only low/help — never flag-dive full HP J4 alone.
  if (d > h.stats.attackRange + 20 && d <= (f.reach('Q') || 300) &&
      (low || help || !ranged && !sticky && !flagDive || e.hp < e.maxHp * 0.50) &&
      !(sticky && e.hp > e.maxHp * 0.52 && !help && h.hp < h.maxHp * 0.55) &&
      !(flagDive && e.hp > e.maxHp * 0.48 && !help) &&
      f.cast('Q')) return;
  if (d <= h.stats.attackRange + 100 && f.ready('Q') &&
      !(sticky && !help && e.hp > e.maxHp * 0.58) &&
      !(flagDive && !help && e.hp > e.maxHp * 0.50) && f.cast('Q')) return;
  if (d <= (f.reach('W') || 350) && (marked || low || h.hp < h.maxHp * 0.55 || help) &&
      !(tanky && e.hp > e.maxHp * 0.52 && !marked && !help) && f.cast('W', e)) return;
  // Space J4 flag instead of walking into EQ.
  if (flagDive && d < 580 && h.hp < h.maxHp * 0.70 && !help) {
    const back = f.offset(f.here, e.position, -280);
    if (f.safe(back) && f.ctx.nav.isWalkable(back)) f.action.move = { mode: 'path_to', target: back };
  }
  if ((!flagDive || help || low || marked) && f.aa(e)) return;
  return flow(f, ['Q', 'W', 'E']) || ((!flagDive || help || low) && f.aa(e));
};
