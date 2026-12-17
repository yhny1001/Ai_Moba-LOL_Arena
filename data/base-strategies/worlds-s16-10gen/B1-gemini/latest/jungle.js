const revisit = new Map();
const spawns = { elemental_dragon:6000, herald:9600, baron:24000, scuttle:2400 };
const pit = { elemental_dragon:'dragon', elder_dragon:'dragon', herald:'baron', baron:'baron' };
module.exports = (ctx, order) => {
  const h = ctx.self, t = ctx.tick, request = order.request;
  const walkSpeed = Math.max(1, (h.stats.moveSpeed || 325) / 10);
  let best, score = Infinity;
  for (const m of ctx.sense.monsters) {
    const kind = m.kind, objective = pit[kind];
    if (!objective && order.role !== 'jungle') continue;
    if (order.lanePhase && m.id !== order.pitInvitation) continue;
    if (m.hp === 0) revisit.set(m.id, m.respawnTicksRemaining === null ? Infinity : t + m.respawnTicksRemaining);
    if (m.hp > 0) revisit.delete(m.id);
    if (kind === 'herald' && t >= 24000 || kind === 'elder_dragon' && m.hp == null && !revisit.has(m.id)) continue;
    const d = order.dist(h.position,m.position);
    const spawn = spawns[kind] || 600;
    const arrival = objective ? Math.min(360, Math.ceil(d / walkSpeed) + 80) : 60;
    if (!(m.hp > 0) && Math.max(spawn,revisit.get(m.id) || 0) > t + arrival) continue;
    if (m.hp === 0 && !objective && t >= spawn) continue;
    const invited = objective && request && (request.targetId ? request.targetId === m.id :
      objective === 'dragon' ? request.intent === 'CONTEST_DRAGON' : request.intent === 'START_BARON');
    if (!invited && order.role !== 'jungle' && !(order.role === 'mid' ||
        (objective === 'dragon' ? order.role === 'bot' || order.role === 'support' || (order.role === 'top' && t >= 14400) : order.role === 'top'))) continue;
    const rotate = objective && !order.baseOpen && !order.siege && (order.role === 'jungle' || d <= 4800);
    if ((order.siege || order.baseOpen && t >= 16800) && !invited && !rotate && !(objective && d <= 1100 && m.hp > 0)) continue;
    if (order.role !== 'jungle') {
      if (!invited) {
        if (d > 4800) continue;
        const allyNearPit = ctx.allies.some(a => a.hp > 0 && order.dist(a.position,m.position) <= (a.seatId[1] === '2' ? 3000 : 2000));
        if (!allyNearPit) continue;
      }
    } else if (!objective && ((t >= 31200 && d > 2200) || (m.homeSide !== order.side && kind !== 'scuttle' && !(t >= 14400 && m.hp > 0 && d <= 1600 && !order.threatened)))) continue;
    const enemyAtPit = objective && order.enemies.some(e => order.dist(e.position,m.position) <= 1300);
    if (enemyAtPit && (d <= 1600 || invited)) order.contestedPit = true;
    if ((kind === 'baron' || kind === 'elder_dragon') && m.hp > m.maxHp*0.65 &&
        (enemyAtPit || order.enemiesNear >= 2 || ctx.sense.deadEnemies === 0 && order.enemies.length >= 2)) {
      if (d <= 1600 || invited) order.contestedPit = true;
      continue;
    }
    const clearing = !objective && m.hp > 0 && m.hp < m.maxHp && d <= h.stats.attackRange + 180;
    const weight = d - (clearing ? 1000 : 0) - (invited ? 20000 : objective ? (m.hp > 0 || order.alliesNear >= 2 ? 16000 : 2200) : kind.endsWith('buff') ? 400 : 0);
    if (weight < score) { best = m; score = weight; }
  }
  if (!best && order.role === 'jungle' && t < 600)
    best = ctx.sense.monsters.find(m => m.kind === 'blue_buff' && m.homeSide === order.side);
  order.epic = best && pit[best.kind];
  return best;
};
module.exports.reset = () => revisit.clear();