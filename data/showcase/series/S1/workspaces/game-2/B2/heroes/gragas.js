module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return flow(f, ['Q', 'W', 'E', 'R']);
  const help = f.ctx.allies.some(a => a.hp && f.dist(a.position, e.position) < 850);
  const local = f.foes.filter(t => f.dist(t.position, e.position) <= 520).length;
  const low = e.hp < e.maxHp * 0.40;
  const isolator = ['kha_zix', 'rengar', 'eve', 'shaco', 'talon'].includes(e.championId);
  const duelist = ['lee_sin', 'vi', 'xin_zhao', 'jax', 'riven', 'diana', 'kha_zix', 'rek_sai', 'hecarim', 'darius', 'garen', 'sett', 'jarvan_iv'].includes(e.championId);
  if ((h.hp < h.maxHp * 0.40 || local >= 2 && h.hp < h.maxHp * 0.55) && f.ready('E')) {
    let best, score = -Infinity;
    const away = Math.atan2(f.here.y - e.position.y, f.here.x - e.position.x);
    for (let i = 0; i < 8; i++) {
      const a = away + i * Math.PI / 4;
      const p = { x: Math.round(Math.max(0, Math.min(16000, f.here.x + Math.cos(a) * 480))), y: Math.round(Math.max(0, Math.min(16000, f.here.y + Math.sin(a) * 480))) };
      if (!f.ctx.nav.isWalkable(p) || !f.safe(p) || f.dist(p, e.position) <= d) continue;
      const s = f.dist(p, e.position) - f.dist(p, f.order.fountain) * 0.25;
      if (s > score) { score = s; best = p; }
    }
    if (best && f.cast('E', undefined, best, 600, f.here, true)) return;
  }
  if (h.hp < h.maxHp * 0.35 && d <= 500 && f.ready('R') && f.cast('R', e, e.position)) return;
  if (f.recast('Q')) {
    const left = h.skills.Q.recastUntil - f.tick;
    const barrel = f.mem.QPoint || f.here;
    const leaving = e && f.dist(barrel, e.position) > 200;
    const exec = e && (e.hp < e.maxHp * 0.30 || f.executes('Q', e));
    if (h.hp >= h.maxHp * 0.32 && (left <= 60 || leaving || exec) && f.cast('Q')) return;
  } else if (d > 300 && d <= (f.reach('Q') || 850) && h.hp >= h.maxHp * 0.40 && f.cast('Q', e, e.position)) return;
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
