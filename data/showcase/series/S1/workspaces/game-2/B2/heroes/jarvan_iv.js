module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return flow(f, ['E', 'Q', 'W', 'R']);
  // BO5#6 G3 1/3/3 vs Gragas: EQ flag poke forever; W first; R only low/help/clump — never solo dunk barrel.
  const help = f.ctx.allies.some(a => a.hp && f.dist(a.position, e.position) < 900);
  const local = f.foes.filter(t => f.dist(t.position, e.position) <= 540).length;
  const low = e.hp < e.maxHp * 0.36;
  const horse = e.championId === 'hecarim' || e.championId === 'vi' || e.championId === 'lee_sin' || e.championId === 'xin_zhao' || e.championId === 'gragas';
  const sticky = ['amumu', 'zac', 'sejuani', 'skarner', 'maokai', 'nunu', 'gragas'].includes(e.championId);
  const flag = f.companion('ward') || f.ctx.sense.wards?.find(w => w.side === (h.seatId[0] === 'B' ? 'blue' : 'red') &&
    f.dist(w.position, e.position) <= 350 && f.dist(f.here, w.position) <= 900);
  // W shield before engage when low / horse / multi.
  if (d <= 625 && (h.hp < h.maxHp * 0.72 || local >= 2 || horse || sticky) && f.cast('W')) return;
  // E flag first for EQ knockup line.
  if (d > 200 && d <= (f.reach('E') || 860) && (low || help || local >= 2 || horse || e.hp < e.maxHp * 0.58) &&
      f.cast('E', e, e.position)) return;
  // Q through flag or linear poke.
  if (d <= (f.reach('Q') || 770) && (flag || low || help || e.hp < e.maxHp * 0.55) && f.shot('Q', e)) return;
  if (f.ready('R') && d <= (f.reach('R') || 650) &&
      (f.cluster(280, 650) || help && low || local >= 2 && help || e.hp < e.maxHp * 0.26) &&
      !(horse && e.hp > e.maxHp * 0.40 && !help && local <= 1) &&
      !(sticky && e.hp > e.maxHp * 0.42 && !help && local <= 1) &&
      f.cast('R', e, e.position)) return;
  if ((horse || sticky) && d < 520 && h.hp < h.maxHp * 0.68 && !help) {
    const back = f.offset(f.here, e.position, -260);
    if (f.safe(back) && f.ctx.nav.isWalkable(back)) f.action.move = { mode: 'path_to', target: back };
  }
  if ((!horse && !sticky || help || low) && f.aa(e)) return;
  return flow(f, ['E', 'Q', 'W']) || ((!horse && !sticky || help || low) && f.aa(e));
};
