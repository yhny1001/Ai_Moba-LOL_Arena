const revisit = new Map();
const clearedHome = new Set();
const spawns = { elemental_dragon:6000, herald:9600, baron:24000, scuttle:2400 };
const pit = { elemental_dragon:'dragon', elder_dragon:'dragon', herald:'baron', baron:'baron' };
module.exports = (ctx, order) => {
  const h = ctx.self, t = ctx.tick, request = order.request;
  let best, score = Infinity, nearestLive = Infinity;
  for (const m of ctx.sense.monsters) {
    const kind = m.kind, objective = pit[kind];
    if (!objective && order.role !== 'jungle') continue;
    if (order.lanePhase && m.id !== order.pitInvitation) continue;
    if (m.hp === 0) revisit.set(m.id, m.respawnTicksRemaining === null ? Infinity : t + m.respawnTicksRemaining);
    if (m.hp > 0) revisit.delete(m.id);
    if (kind === 'herald' && t >= 24000 || kind === 'elder_dragon' && m.hp == null && !revisit.has(m.id)) continue;
    if (h.lolRules && t >= 600 && m.homeSide === order.side && m.hp === 0) clearedHome.add(m.id);
    const spawn = spawns[kind] || 600;
    const heraldTempo = kind === 'herald' && t >= 8400 && t < 24000;
    // Finish live camps first; only path to epics that are up or about to spawn within a short walk.
    const arrival = objective && order.rotateForPit ? 160 : 90;
    if (!(m.hp > 0) && Math.max(spawn, revisit.get(m.id) || 0) > t + arrival) continue;
    if (m.hp === 0 && !objective && t >= spawn) continue;
    const invited = objective && request && (request.targetId ? request.targetId === m.id :
      objective === 'dragon' ? request.intent === 'CONTEST_DRAGON' : request.intent === 'START_BARON');
    if (!invited && order.role !== 'jungle' && (t < 12000 || !(order.role === 'mid' ||
        (objective === 'dragon' ? order.role === 'bot' || order.role === 'support' : order.role === 'top')))) continue;
    const d = order.dist(h.position, m.position);
    if (!objective && m.hp > 0 && d < nearestLive) nearestLive = d;
    if (h.lolRules && order.role === 'jungle' && !invited && (kind === 'baron' || kind === 'elder_dragon' || kind === 'herald') &&
        (m.hp == null || m.hp > m.maxHp*0.65) && !ctx.allies.some(a => a.hp > a.maxHp*0.35 && order.dist(a.position,m.position) <= 2000)) continue;
    const rotate = objective && order.rotateForPit && (order.role === 'jungle' || d <= 4000);
    if ((order.siege || order.baseOpen && t >= 16800) && !heraldTempo && !invited && !rotate && !(objective && d <= 1100 && m.hp > 0)) continue;
    // Keep finishing live camps under siege buff; only skip far full camps.
    if (!objective && ctx.sense.alliedSiegeBuff && order.role === 'jungle' &&
        !(m.hp > 0 && (m.hp < m.maxHp * 0.5 || d <= 1100))) continue;
    if (order.role !== 'jungle') {
      if (!invited) {
        if (d > 4000) continue;
        if (!ctx.allies.some(a => a.hp && a.seatId[1] === '2' && order.dist(a.position, m.position) <= 1800)) continue;
      }
    } else if (!objective && ((t >= 31200 && d > 2800) || (m.homeSide !== order.side && kind !== 'scuttle' &&
        !(t >= 12000 && m.hp > 0 && d <= 1800 && !order.threatened)))) continue;
    if (objective && m.hp > m.maxHp * 0.65 && order.enemiesNear >= 1 &&
        (kind === 'baron' || kind === 'elder_dragon' || kind === 'herald' || kind === 'elemental_dragon') &&
        (order.enemiesNear >= (kind === 'herald' || kind === 'elemental_dragon' ? 1 : 2) ||
          ctx.sense.deadEnemies === 0 && order.enemies.length >= 2)) {
      if (d <= 1700 || invited) order.contestedPit = true;
      continue;
    }
    const inMelee = d <= Math.max(h.stats.attackRange + 80, 560);
    const clearing = !objective && m.hp > 0 && inMelee;
    const unfinished = !objective && m.hp > 0 && m.hp < m.maxHp && inMelee;
    const ownSide = !objective && m.homeSide === order.side;
    if (order.convert && !objective && order.structure && order.dist(h.position, order.structure.position) < 2400) continue;
    // Only stick to the camp we are already hitting; next camp by distance/side/respawn, not distant leftovers.
    // Live camps beat distant epics; no fromCamp herald pad, no 720-tick sit.
    const liveBonus = unfinished ? 4200 : clearing ? 2800 : (m.hp > 0 && !objective && d < 1100 ? 900 : 0);
    const sideBonus = ownSide ? (kind.endsWith('buff') ? 1400 : 900) : (kind === 'scuttle' ? 250 : 0);
    const crashSync = heraldTempo && order.crashLane;
    const canContest = objective && (invited || (m.hp > 0 && d <= 2200) ||
      (heraldTempo && d <= 2800 && order.enemiesNear <= order.alliesNear));
    const objectiveBonus = !objective ? 0 : invited ? 12000 :
      !canContest ? -4000 :
      heraldTempo ? 4800 + (crashSync ? 2200 : 0) + (m.hp > 0 ? 1600 : 0) :
      (kind === 'elemental_dragon' && order.rotateForPit ? 3200 + (m.hp > 0 && d < 1600 ? 1000 : 0) : 0) +
      (m.hp > 0 && d < 1400 && order.alliesNear >= order.enemiesNear ? 1500 : objective ? -2200 : 0);
    // Prefer finishing nearest live camp over parking at Herald.
    const stickLive = !objective && nearestLive < 1400 && m.hp > 0 ? Math.min(0, d - nearestLive) : 0;
    const firstRotation = h.lolRules && t < 6000 && m.homeSide === order.side && !clearedHome.has(m.id);
    const weight = d - (firstRotation ? 2200 : 0) - liveBonus - sideBonus - objectiveBonus + stickLive;
    if (weight < score) { best = m; score = weight; }
  }
  if (!best && order.role === 'jungle' && t < 600)
    best = ctx.sense.monsters.find(m => m.kind === 'blue_buff' && m.homeSide === order.side);
  order.firstClear = h.lolRules && order.role === 'jungle' && t < 6000 && clearedHome.size < 6;
  order.epic = best && pit[best.kind];
  if (best && best.kind === 'herald') order.heraldTempo = true;
  return best;
};
module.exports.reset = () => { revisit.clear(); clearedHome.clear(); };
