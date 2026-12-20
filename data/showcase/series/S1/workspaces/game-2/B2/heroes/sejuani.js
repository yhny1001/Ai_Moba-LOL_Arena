module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return flow(f, ['Q', 'W', 'E', 'R']);
  // BO5#18 9/2/4 vs Skarner: Q only with help/low; W stack; E stun; R never solo full HP suppressor.
  const help = f.ctx.allies.some(a => a.hp && f.dist(a.position, e.position) < 850);
  const local = f.foes.filter(t => f.dist(t.position, e.position) <= 540).length;
  const low = e.hp < e.maxHp * 0.42;
  const stacks = f.mark(e, /frost|permafrost|sejuani|winter/i);
  const rangedJg = (e.attackRange || 0) >= 400 || ['kindred', 'graves', 'elise', 'nidalee', 'kayn'].includes(e.championId);
  const suppressor = ['skarner', 'amumu', 'warwick', 'malzahar', 'nunu'].includes(e.championId);
  if (f.ready('R') && d <= (f.reach('R') || 1300) &&
      (f.cluster(280, 900) || help && (low || local >= 2) || stacks >= 3 && help) &&
      !(rangedJg && e.hp > e.maxHp * 0.52 && !help && local <= 1) &&
      !(suppressor && e.hp > e.maxHp * 0.48 && !help && local <= 1) &&
      f.cast('R', e, e.position)) return;
  // W first to stack frost / zone before Q commit vs Skarner.
  if (d <= 600 && (h.hp < h.maxHp * 0.70 || local >= 2 || suppressor || stacks < 2) && f.cast('W', e, e.position)) return;
  if (d > 320 && d <= (f.reach('Q') || 650) &&
      (low || help || local <= 1 && !rangedJg && !suppressor || e.hp < e.maxHp * 0.55 && help) &&
      !(rangedJg && e.hp > e.maxHp * 0.52 && !help) &&
      !(suppressor && e.hp > e.maxHp * 0.50 && !help) &&
      f.cast('Q', e, e.position)) return;
  if (d <= 600 && f.cast('W', e, e.position)) return;
  if (d <= (f.reach('E') || 600) && (stacks >= 2 || low || help) && f.cast('E', e)) return;
  if (suppressor && d < 480 && h.hp < h.maxHp * 0.65 && !help) {
    const back = f.offset(f.here, e.position, -240);
    if (f.safe(back) && f.ctx.nav.isWalkable(back)) f.action.move = { mode: 'path_to', target: back };
  }
  if (f.aa(e)) return;
  return flow(f, ['Q', 'W', 'E']) || f.aa(e);
};
