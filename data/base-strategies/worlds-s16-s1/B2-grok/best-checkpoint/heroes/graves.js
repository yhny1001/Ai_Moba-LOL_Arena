module.exports = (f, flow) => {
  const h = f.h, e = f.enemy, d = e ? f.dist(f.here, e.position) : Infinity;
  if (!e) return flow(f, ['Q', 'W', 'E', 'R']);
  // BO5#7 G1 0/1 vs Ekko: W smoke first forever; E ONLY exit/low+help; never dash-in full Ekko; R execute only.
  const help = f.ctx.allies.some(a => a.hp && f.dist(a.position, e.position) < 900);
  const local = f.foes.filter(t => f.dist(t.position, e.position) <= 520).length;
  const sticky = ['skarner', 'amumu', 'sejuani', 'zac', 'maokai', 'nunu', 'vi', 'xin_zhao', 'ekko', 'volibear', 'diana'].includes(e.championId);
  const diver = ['ekko', 'lee_sin', 'vi', 'jarvan_iv', 'diana', 'xin_zhao', 'kha_zix', 'rengar'].includes(e.championId);
  const tanky = ((e.armor || 0) + (e.magicResist || 0) > 120) || e.maxHp > h.maxHp * 1.12 || sticky;
  const ekko = e.championId === 'ekko';
  if (d <= 950 && (sticky || diver || tanky || ekko || d < 620 || e.hp < e.maxHp * 0.58) && f.cast('W', e, e.position)) return;
  if (d < 620 && (h.hp < h.maxHp * 0.68 || f.foes.length >= 2 || sticky || diver || ekko || e.attackRange < 350) && f.ready('E')) {
    let best, score = -Infinity;
    const away = Math.atan2(f.here.y - e.position.y, f.here.x - e.position.x);
    for (let i = 0; i < 8; i++) {
      const a = away + i * Math.PI / 4;
      const p = { x: Math.round(Math.max(0, Math.min(16000, f.here.x + Math.cos(a) * 400))), y: Math.round(Math.max(0, Math.min(16000, f.here.y + Math.sin(a) * 400))) };
      if (!f.ctx.nav.isWalkable(p) || !f.safe(p) || f.dist(p, e.position) <= d) continue;
      const s = f.dist(p, e.position) - f.dist(p, f.order.fountain) * 0.2;
      if (s > score) { score = s; best = p; }
    }
    if (best && f.cast('E', undefined, best, 425, f.here, true)) return;
  }
  if (d > h.stats.attackRange + 35 && d <= 425 && (e.hp < e.maxHp * 0.34 || help && e.hp < e.maxHp * 0.46) &&
      !(sticky && e.hp > e.maxHp * 0.40 && !help) &&
      !(diver && e.hp > e.maxHp * 0.42 && !help) &&
      !(ekko && e.hp > e.maxHp * 0.38 && !help) &&
      f.cast('E', undefined, e.position)) return;
  if (f.shot('Q', e)) return;
  const kill = f.ready('R') && f.foes.find(t => f.dist(f.here, t.position) <= f.reach('R') &&
    (f.executes('R', t) || t.hp < t.maxHp * 0.32 || help && t.hp < t.maxHp * 0.40));
  if (kill && !(sticky && kill.hp > kill.maxHp * 0.38 && !help && local <= 1) &&
      !(diver && kill.hp > kill.maxHp * 0.40 && !help && local <= 1) &&
      !(ekko && kill.hp > kill.maxHp * 0.36 && !help && local <= 1) &&
      f.cast('R', kill, kill.position)) return;
  if ((sticky || diver || ekko) && d < Math.max(h.stats.attackRange + 60, 480) && h.hp < h.maxHp * 0.78) {
    let best, score = -Infinity;
    const away = Math.atan2(f.here.y - e.position.y, f.here.x - e.position.x);
    for (let i = 0; i < 8; i++) {
      const a = away + i * Math.PI / 4;
      const p = { x: Math.round(Math.max(0, Math.min(16000, f.here.x + Math.cos(a) * 280))), y: Math.round(Math.max(0, Math.min(16000, f.here.y + Math.sin(a) * 280))) };
      if (!f.ctx.nav.isWalkable(p) || !f.safe(p) || f.dist(p, e.position) <= d) continue;
      const s = f.dist(p, e.position) - f.dist(p, f.order.fountain) * 0.2;
      if (s > score) { score = s; best = p; }
    }
    if (best) f.action.move = { mode: 'path_to', target: best };
  }
  const spaced = d > (e.attackRange || 175) + 80;
  if (h.resourceType === 'ammo' && h.resource === 1 && f.aa(e)) return;
  if (h.resourceType === 'ammo' && h.resource >= 2 && (spaced || !sticky && !diver && !ekko || help || e.hp < e.maxHp * 0.42) && f.aa(e)) return;
  return flow(f, ['Q', 'W', 'E']) || ((spaced || !sticky && !diver && !ekko || help || e.hp < e.maxHp * 0.40) && f.aa(e));
};
