module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return flow(f, ['Q', 'W', 'E', 'R']);
  // BO5#27 G3 3/1/5 vs Rek: barrel poke forever; E only low/help; R peel/clump; never solo dunk diver.
  const help = f.ctx.allies.some(a => a.hp && f.dist(a.position, e.position) < 850);
  const local = f.foes.filter(t => f.dist(t.position, e.position) <= 520).length;
  const low = e.hp < e.maxHp * 0.40;
  const isolator = ['kha_zix', 'rengar', 'eve', 'shaco', 'talon'].includes(e.championId);
  const duelist = ['lee_sin', 'vi', 'xin_zhao', 'jax', 'riven', 'diana', 'kha_zix', 'rek_sai', 'hecarim', 'darius', 'garen', 'sett', 'jarvan_iv'].includes(e.championId);
  if (f.recast('Q') && f.cast('Q')) return;
  if (d > 300 && d <= (f.reach('Q') || 850) && f.cast('Q', e, e.position)) return;
  if (f.ready('R') && d <= (f.reach('R') || 1000) &&
      (f.cluster(280, 900) || local >= 2 || help && low || h.hp < h.maxHp * 0.36 && d < 600) &&
      !(isolator && e.hp > e.maxHp * 0.45 && !help && local <= 1) &&
      !(duelist && e.hp > e.maxHp * 0.48 && !help && local <= 1) &&
      f.cast('R', e, e.position)) return;
  if (d <= 450 && (h.hp < h.maxHp * 0.68 || local >= 2 || isolator || duelist) && f.cast('W')) return;
  if (d > 280 && d <= (f.reach('E') || 600) &&
      (low || help && e.hp < e.maxHp * 0.52 || !isolator && !duelist && e.hp < e.maxHp * 0.48) &&
      !(isolator && e.hp > e.maxHp * 0.40 && !help) &&
      !(duelist && e.hp > e.maxHp * 0.46 && !help) &&
      !(local >= 2 && h.hp < h.maxHp * 0.50) &&
      f.cast('E', e, e.position)) return;
  if (d <= h.stats.attackRange + 80 && f.ready('W') && f.cast('W')) return;
  if ((!isolator || help || low) && f.aa(e)) return;
  return flow(f, ['Q', 'W', 'E']) || ((!isolator || help || low) && f.aa(e));
};
