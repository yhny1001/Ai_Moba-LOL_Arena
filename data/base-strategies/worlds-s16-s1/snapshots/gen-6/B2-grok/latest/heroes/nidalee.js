module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  const cougar = h.transformedUntil > f.tick;
  if (!e) {
    if (cougar) return flow(f, ['Q', 'W', 'E']) || f.aa();
    return flow(f, ['Q', 'W', 'E', 'R']);
  }
  // BO5#30 G1 0/4 vs Sej: human spear forever; heal earlier; cougar ONLY low+help; kite Sej hard.
  const help = f.ctx.allies.some(a => a.hp && f.dist(a.position, e.position) < 900);
  const local = f.foes.filter(t => f.dist(t.position, e.position) <= 520).length;
  const low = e.hp < e.maxHp * 0.32;
  const rangedJg = (e.attackRange || 0) >= 400 || ['kindred', 'graves', 'elise', 'kayn', 'teemo'].includes(e.championId);
  const sticky = ['volibear', 'amumu', 'sejuani', 'zac', 'skarner', 'nunu', 'maokai', 'graves'].includes(e.championId);
  const sej = e.championId === 'sejuani';
  const marked = f.mark(e, /hunt|spear|nidalee|trap|pounce/i) > 0;
  if (!cougar) {
    if (d > 450 && f.shot('Q', e)) return;
    if (d > 500 && d <= 900 && f.cast('W', e, e.position)) return;
    if (d <= 650 && h.hp < h.maxHp * 0.68 && f.cast('E', h, f.here)) return;
    if ((low && help || marked && low || local >= 2 && help) && f.ready('R') && f.cast('R')) return;
    if ((rangedJg || sticky || sej) && d < Math.max(h.stats.attackRange + 80, 560) && h.hp < h.maxHp * 0.78) {
      const back = f.offset(f.here, e.position, -300);
      if (f.safe(back) && f.ctx.nav.isWalkable(back)) f.action.move = { mode: 'path_to', target: back };
    }
    if ((!rangedJg && !sticky && !sej) || help || low) { if (f.aa(e)) return; }
    return flow(f, ['Q', 'W', 'E']);
  }
  // Cougar: Q bite execute, W pounce only low/marked/help, E swipe; never pounce full Sej.
  if (low && d <= (f.reach('Q') || 200) && f.cast('Q', e)) return;
  if (d > 280 && d <= (f.reach('W') || 375) && (low || marked || help && e.hp < e.maxHp * 0.44) &&
      !(rangedJg && e.hp > e.maxHp * 0.40 && !help) &&
      !(sticky && e.hp > e.maxHp * 0.40 && !help) &&
      !(sej && e.hp > e.maxHp * 0.36 && !help) &&
      !(local >= 2 && h.hp < h.maxHp * 0.52) &&
      f.cast('W', undefined, e.position)) return;
  if (d <= 250 && f.cast('E', e, e.position)) return;
  if ((h.hp < h.maxHp * 0.38 || local >= 2 && h.hp < h.maxHp * 0.52 || (rangedJg || sticky || sej) && d < 480 && !low) &&
      f.ready('R') && f.cast('R')) return;
  if ((low || help || marked) && f.aa(e)) return;
  return flow(f, ['Q', 'E', 'W']) || (low || help ? f.aa(e) : false);
};
