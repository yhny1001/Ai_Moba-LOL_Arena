module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return flow(f, ['Q', 'W', 'E', 'R']);
  // BO5#5: G3 0/8 vs Xin — burrow exit first; never surface-EQ dunk; R only marked+help/low.
  const burrowed = h.transformedUntil > f.tick;
  const help = f.ctx.allies.some(a => a.hp && f.dist(a.position, e.position) < 900);
  const local = f.foes.filter(t => f.dist(t.position, e.position) <= 540).length;
  const low = e.hp < e.maxHp * 0.36;
  const marked = f.mark(e, /rek|void|prey|furious/i) > 0;
  const ranged = (e.attackRange || 0) >= 400 || ['lillia', 'kindred', 'graves', 'nidalee', 'elise'].includes(e.championId);
  const diver = ['xin_zhao', 'vi', 'lee_sin', 'jarvan_iv', 'jax', 'wukong', 'hecarim', 'diana', 'riven'].includes(e.championId);
  const flagDive = e.championId === 'jarvan_iv' || e.championId === 'vi' || e.championId === 'xin_zhao';
  // Peel first vs Xin/J4/Vi — burrow before any R dunk when low or outnumbered.
  if (!burrowed && (h.hp < h.maxHp * 0.55 || flagDive && d < 680 && e.hp > e.maxHp * 0.34 && !help ||
      local >= 2 && h.hp < h.maxHp * 0.62 || diver && d < 520 && !help && h.hp < h.maxHp * 0.68 ||
      diver && d < 420 && e.hp > e.maxHp * 0.50 && !help) &&
      f.ready('W') && f.cast('W')) return;
  if (f.ready('R') && d <= (f.reach('R') || 1500) && (marked && (low || help) || low && help ||
      f.executes('R', e) || diver && help && marked && e.hp < e.maxHp * 0.38) &&
      !(flagDive && e.hp > e.maxHp * 0.40 && !help) &&
      !(ranged && e.hp > e.maxHp * 0.44 && !help && !marked) &&
      !(local >= 2 && h.hp < h.maxHp * 0.52 && !help) &&
      !(diver && e.hp > e.maxHp * 0.42 && !help && local <= 1) &&
      f.cast('R', e)) return;
  if (burrowed) {
    // Tunnel out when Xin/flag is on top; only unburrow knockup with help/low/mark.
    if (flagDive && d < 600 && (h.hp < h.maxHp * 0.72 || !help)) {
      const back = f.offset(f.here, e.position, -320);
      if (f.safe(back) && f.ctx.nav.isWalkable(back)) {
        if (d > 280 && d <= 750 && f.cast('E', undefined, back)) return;
        f.action.move = { mode: 'path_to', target: back };
      }
    }
    if (d <= 280 && (low || help || marked) && !(flagDive && e.hp > e.maxHp * 0.48 && !help) && f.cast('W')) return;
    if (d > 300 && d <= 900 && f.shot('Q', e)) return;
    if (d > 280 && d <= 750 && (low || help || marked) && !(flagDive && e.hp > e.maxHp * 0.46 && !help) &&
        f.cast('E', undefined, e.position)) return;
    if ((h.hp < h.maxHp * 0.40 || local >= 2 && h.hp < h.maxHp * 0.55) && f.ready('W') && f.cast('W')) return;
    return flow(f, ['Q', 'E', 'W']);
  }
  // Surface: Q weave, E only fury dump with help/low; re-burrow vs divers fast.
  if (d <= h.stats.attackRange + 80 && f.ready('Q') && f.cast('Q')) return;
  if (d <= (f.reach('E') || 250) && (low || help || marked || h.resource >= (h.maxResource || 100) * 0.80) &&
      !(flagDive && e.hp > e.maxHp * 0.44 && !help) &&
      !(diver && e.hp > e.maxHp * 0.50 && !help) && f.cast('E', e)) return;
  if ((h.hp < h.maxHp * 0.50 || ranged && d < 540 && h.hp < h.maxHp * 0.66 || local >= 2 ||
      flagDive && d < 540 || diver && d < 480 && !help) && f.ready('W') && f.cast('W')) return;
  if ((flagDive || diver) && d < 520 && (h.hp < h.maxHp * 0.70 || !help)) {
    const back = f.offset(f.here, e.position, -280);
    if (f.safe(back) && f.ctx.nav.isWalkable(back)) f.action.move = { mode: 'path_to', target: back };
  }
  if ((!flagDive && !diver || help || low || marked) && f.aa(e)) return;
  return flow(f, ['Q', 'E', 'W']) || ((!flagDive && !diver || help || low) && f.aa(e));
};
