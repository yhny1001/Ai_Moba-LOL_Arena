const revisit = new Map();
const clearedHome = new Set();
const spawns = { elemental_dragon:6000, herald:9600, baron:24000, scuttle:2400 };
const pit = { elemental_dragon:'dragon', elder_dragon:'dragon', herald:'baron', baron:'baron' };
module.exports = (ctx, order) => {
  const h = ctx.self, t = ctx.tick, request = order.request;
  let best, score = Infinity;
  for (const m of ctx.sense.monsters) {
    const kind = m.kind, objective = pit[kind];
    if (!objective && order.role !== 'jungle') continue;
    if (order.lanePhase && m.id !== order.pitInvitation) continue;
    if (m.hp === 0) revisit.set(m.id, m.respawnTicksRemaining === null ? Infinity : t + m.respawnTicksRemaining);
    if (m.hp > 0) revisit.delete(m.id);
    if (kind === 'herald' && t >= 24000 || kind === 'elder_dragon' && m.hp == null && !revisit.has(m.id)) continue;
    if (h.lolRules && t >= 600 && m.homeSide === order.side && m.hp === 0) clearedHome.add(m.id);
    const spawn = spawns[kind] || 600;
    const arrival = objective && order.rotateForPit ? 180 : 60;
    if (m.hp === 0 && !objective) continue;
    if (!(m.hp > 0) && Math.max(spawn,revisit.get(m.id) || 0) > t + arrival) continue;
    const invited = objective && request && (request.targetId ? request.targetId === m.id :
      objective === 'dragon' ? request.intent === 'CONTEST_DRAGON' : request.intent === 'START_BARON');
    if (!invited && order.role !== 'jungle' && (t < 12000 || !(order.role === 'mid' ||
        (objective === 'dragon' ? order.role === 'bot' || order.role === 'support' : order.role === 'top')))) continue;
    const d = order.dist(h.position,m.position);
    if (h.lolRules && order.role === 'jungle' && !invited && (kind === 'baron' || kind === 'elder_dragon' || kind === 'herald') &&
        (m.hp == null || m.hp > m.maxHp*0.65) && !ctx.allies.some(a => a.hp > a.maxHp*0.35 && order.dist(a.position,m.position) <= 2000)) continue;
    const rotate = objective && order.rotateForPit && (order.role === 'jungle' || d <= 4000);
    if ((order.siege || order.baseOpen && t >= 16800) && !invited && !rotate && !(objective && d <= 1100 && m.hp > 0)) continue;
    if (order.role !== 'jungle') {
      if (!invited) {
        if (d > 4000) continue;
        if (!ctx.allies.some(a => a.hp && a.seatId[1] === '2' && order.dist(a.position,m.position) <= 1800)) continue;
      }
    } else if (!objective && ((t >= 31200 && d > 2200) || (m.homeSide !== order.side && kind !== 'scuttle' && !(t >= 14400 && m.hp > 0 && d <= 1600 && !order.threatened)))) continue;
    if ((kind === 'baron' || kind === 'elder_dragon') && m.hp > m.maxHp*0.65 &&
        (order.enemiesNear >= 2 || ctx.sense.deadEnemies === 0 && order.enemies.length >= 2)) {
      if (d <= 1600 || invited) order.contestedPit = true;
      continue;
    }
    const clearing = !objective && m.hp > 0 && m.hp < m.maxHp && d <= h.stats.attackRange + 180;
    const nearAllies = objective ? ctx.allies.filter(a => a.hp && order.dist(a.position,m.position) <= 2200).length : 0;
    const gatherWeight = objective && m.hp == null && order.rotateForPit ? (nearAllies >= 2 ? 16000 : 2200) : 0;
    const firstRotation = h.lolRules && t < 6000 && m.homeSide === order.side && !clearedHome.has(m.id);
    const weight = d - (firstRotation ? 2200 : 0) - (clearing ? 1000 : 0) -
      (invited ? 20000 : objective && m.hp > 0 ? 16000 : gatherWeight) -
      (kind.endsWith('buff') ? 500 : 0);
    if (weight < score) { best = m; score = weight; }
  }
  if (!best && order.role === 'jungle' && t < 600)
    best = ctx.sense.monsters.find(m => m.kind === 'blue_buff' && m.homeSide === order.side);
  order.firstClear = h.lolRules && order.role === 'jungle' && t < 6000 && clearedHome.size < 6;
  order.epic = best && pit[best.kind];
  return best;
};
module.exports.reset = () => { revisit.clear(); clearedHome.clear(); };