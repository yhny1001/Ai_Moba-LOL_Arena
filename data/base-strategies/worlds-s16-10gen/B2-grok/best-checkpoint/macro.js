const lanes = {"top":{"width":1220,"waypoints":[{"x":1620,"y":1620},{"x":1350,"y":2850},{"x":1350,"y":4580},{"x":1350,"y":7400},{"x":1180,"y":11250},{"x":1350,"y":12520},{"x":1720,"y":13380},{"x":2180,"y":13820},{"x":2620,"y":14280},{"x":3480,"y":14650},{"x":4750,"y":14820},{"x":8600,"y":14650},{"x":11420,"y":14650},{"x":13150,"y":14650},{"x":14380,"y":14380}]},"mid":{"width":1320,"waypoints":[{"x":1620,"y":1620},{"x":2750,"y":2750},{"x":3940,"y":3940},{"x":5260,"y":5260},{"x":6600,"y":6600},{"x":8000,"y":8000},{"x":9400,"y":9400},{"x":10740,"y":10740},{"x":12060,"y":12060},{"x":13250,"y":13250},{"x":14380,"y":14380}]},"bot":{"width":1220,"waypoints":[{"x":1620,"y":1620},{"x":2850,"y":1350},{"x":4580,"y":1350},{"x":7400,"y":1350},{"x":11250,"y":1180},{"x":12520,"y":1350},{"x":13380,"y":1720},{"x":13820,"y":2180},{"x":14280,"y":2620},{"x":14650,"y":3480},{"x":14820,"y":4750},{"x":14650,"y":8600},{"x":14650,"y":11420},{"x":14650,"y":13150},{"x":14380,"y":14380}]}};
const sites = {"blue-nexus":{"x":1620,"y":1620},"blue-top-outer":{"x":1180,"y":11250},"blue-top-inner":{"x":1350,"y":7400},"blue-top-inhibitor":{"x":1350,"y":4580},"blue-top-crystal":{"x":1350,"y":3780},"blue-mid-outer":{"x":6550,"y":6680},"blue-mid-inner":{"x":5260,"y":5260},"blue-mid-inhibitor":{"x":3940,"y":3940},"blue-mid-crystal":{"x":3420,"y":3420},"blue-bot-outer":{"x":11250,"y":1180},"blue-bot-inner":{"x":7400,"y":1350},"blue-bot-inhibitor":{"x":4580,"y":1350},"blue-bot-crystal":{"x":3780,"y":1350},"blue-gate-1":{"x":1950,"y":2380},"blue-gate-2":{"x":2380,"y":1950},"red-nexus":{"x":14380,"y":14380},"red-bot-outer":{"x":14820,"y":4750},"red-bot-inner":{"x":14650,"y":8600},"red-bot-inhibitor":{"x":14650,"y":11420},"red-bot-crystal":{"x":14650,"y":12220},"red-mid-outer":{"x":9450,"y":9320},"red-mid-inner":{"x":10740,"y":10740},"red-mid-inhibitor":{"x":12060,"y":12060},"red-mid-crystal":{"x":12580,"y":12580},"red-top-outer":{"x":4750,"y":14820},"red-top-inner":{"x":8600,"y":14650},"red-top-inhibitor":{"x":11420,"y":14650},"red-top-crystal":{"x":12220,"y":14650},"red-gate-1":{"x":14050,"y":13620},"red-gate-2":{"x":13620,"y":14050}};
const fountains = {"blue":{"center":{"x":1620,"y":1620},"radius":560},"red":{"center":{"x":14380,"y":14380},"radius":560}};
const pits = [{"x":11750,"y":3650},{"x":4250,"y":12350}];
const roles = ['top', 'jungle', 'mid', 'bot', 'support'];
const laneOrder = ['top', 'mid', 'bot'];
const safety = require('./lane-safety');
const publicTurrets = safety.publicTurrets(sites);
const destroyedUntil = new Map();
const hypot = Math.hypot;
const dist = (a, b) => hypot(a.x - b.x, a.y - b.y);
const health = new Map();
const turretIds = {"blue":["blue-top-outer","blue-top-inner","blue-top-inhibitor","blue-mid-outer","blue-mid-inner","blue-mid-inhibitor","blue-bot-outer","blue-bot-inner","blue-bot-inhibitor","blue-gate-1","blue-gate-2"],"red":["red-bot-outer","red-bot-inner","red-bot-inhibitor","red-mid-outer","red-mid-inner","red-mid-inhibitor","red-top-outer","red-top-inner","red-top-inhibitor","red-gate-1","red-gate-2"]};
// Turret locations are public even while the structure is outside allied vision.
function towerShelter(side, pos) {
  return turretIds[side].some(id => !destroyedUntil.has(id) && dist(sites[id],pos) <= 870);
}
let scoutedCounter;
module.exports = (ctx, book) => {
  const h = ctx.self, here = h.position, sense = ctx.sense, tick = ctx.tick;
  const role = roles[Number(h.seatId[1]) - 1], side = h.seatId[0] === 'B' ? 'blue' : 'red';
  const foe = side === 'blue' ? 'red' : 'blue', base = fountains[side];
  let lane = role === 'jungle' ? 'mid' : role === 'support' ? 'bot' : role;
  const directive = book.seatDirectives[h.seatId];
  const homeDistance = dist(here,base.center);
  const shopRadius = h.lolRules ? base.radius / 4 : base.radius;
  const order = {role, lane, side, dist, directive, fountain:base.center,
    nearFountain:homeDistance <= base.radius, atShop:homeDistance <= shopRadius};
  order.deathAdvantage = (sense.deadEnemies || 0) - ctx.allies.filter(a => !a.hp).length;
  order.convert = h.hp > h.maxHp*0.50 && (sense.alliedSiegeBuff || order.deathAdvantage >= 2);
  order.rotateForPit = tick >= 8400 && tick < 18000;

  // A crystal can come back while outside our team's sight. Towers stay down.
  for (const [id, until] of destroyedUntil) if (tick >= until) destroyedUntil.delete(id);

  const turrets = [];
  for (const u of sense.structures) {
    if (u.side !== foe) continue;
    if (!u.hp) {
      destroyedUntil.set(u.id, u.kind === 'inhibitor' ? tick + (u.respawnTicksRemaining || 6000) : Infinity);
    } else {
      destroyedUntil.delete(u.id);
      if (u.kind !== 'turret') continue;
      turrets.push(u);

    }
  }
  const openLane = destroyedUntil.size && laneOrder.find(l => destroyedUntil.has(foe+'-'+l+'-crystal'));
  const split = (role === 'top' || role === 'bot') && tick >= 14400 && !order.convert &&
    !openLane && dist(here,fountains[foe].center) > 3200 &&
    !ctx.allies.some(a => a.hp > 0 && dist(a.position,fountains[foe].center) < 1800);
  const baseOpen = !!openLane;
  if (baseOpen) lane = openLane;
  else if (tick >= 16800 && !split && (order.convert || laneOrder.some(l => destroyedUntil.has(foe+'-'+l+'-inner')))) {
    // Keep side waves moving until a siege window opens.
    lane = 'mid';
    for (const tier of ['inhibitor','inner','outer']) {
      const breach = ['mid','bot','top'].find(l => destroyedUntil.has(foe+'-'+l+'-'+tier));
      if (breach) { lane = breach; break; }
    }
  }
  if (tick < 16800 && !baseOpen && (role === 'bot' || role === 'support')) lane = 'bot';
  order.lane = lane;
  order.baseOpen = baseOpen;
  let stage = !destroyedUntil.size ? lane+'-outer' : baseOpen ? ['gate-1','gate-2','nexus'].find(s => !destroyedUntil.has(foe+'-'+s)) :
    ['outer','inner','inhibitor','crystal'].map(s => lane+'-'+s).find(s => !destroyedUntil.has(foe+'-'+s));
  if (baseOpen && stage !== 'nexus') {
    // Follow the wave onto the weaker gate, whichever side of the base it reached.
    const gates = turrets.filter(u => u.tier === 'nexus' && sense.minions.some(m =>
      m.hp > 0 && m.side === side && dist(m.position,u.position) <= 800));
    gates.sort((a,b) => a.hp/a.maxHp-b.hp/b.maxHp || dist(here,a.position)-dist(here,b.position));
    if (gates.length) stage = gates[0].id.slice(foe.length+1);
  }
  const siteId = foe+'-'+stage, road = lanes[lane].waypoints;
  order.anchor = sites[siteId] || road[Math.floor(road.length/2)];
  order.structure = sense.structures.find(u => u.id === siteId && u.hp > 0);
  order.pushLane = baseOpen || destroyedUntil.has(foe+'-'+lane+'-inner');
  order.siege = order.pushLane && dist(here,order.anchor) < 2200;
  safety.towers(ctx,order,turrets,publicTurrets,destroyedUntil,foe);
  const tower = order.tower;
  let retreatDistance = Infinity;
  for (const u of sense.structures) {
    if (u.side !== side || u.kind !== 'turret' || !u.hp || u.lane !== lane ||
        dist(u.position,base.center) > homeDistance + 100) continue;
    const d = dist(here,u.position);
    if (d < retreatDistance) { order.retreat = u.position; retreatDistance = d; }
  }
  // Send the closest living defenders. The remaining players can keep their wave on the opposing base.
  if (tick >= 9600 && !(order.structure?.kind === 'nexus' && dist(here,order.anchor) < 1050)) {
    const invaders = sense.visibleEnemies.filter(e => e.hp > 0 && dist(e.position,base.center) <= 2600);
    const threat = invaders[0] ||
      sense.minions.find(m => m.side === foe && m.hp > 0 &&
        (m.kind === 'super' && dist(m.position,base.center) <= 2800 || m.targetId?.startsWith(side+'-') &&
          (m.targetId.endsWith('-crystal') || m.targetId.endsWith('-inhibitor') || m.targetId.includes('-gate-') || m.targetId.endsWith('-nexus'))));
    if (threat) {
      const closer = ctx.allies.filter(a => a.hp > 0 && (dist(a.position,base.center) < homeDistance ||
        dist(a.position,base.center) === homeDistance && a.seatId < h.seatId));
      if (closer.length < Math.max(2,invaders.length+1)) order.defense = threat;
    }
  }
  const weak = book.weakSide === lane || directive.laningPosture === 'safe_farm' || directive.laningPosture === 'freeze_near_tower';
  const fog = weak && Object.values(sense.lastSeenEnemies).some(r => r.elapsedTicks < 100);
  const depth = tick < 600 || fog ? 0.34 : 0.5;
  order.staging = road[Math.round((road.length-1) * (side === 'blue' ? depth : 1-depth))];
  const lanePhase = role !== 'jungle' && tick < 16800 && !order.defense;
  const ownWave = [];
  order.minionAggro = 0;
  let frontDistance = Infinity;
  order.wave = [];
  for (const m of sense.minions) {
    if (!m.hp) continue;
    if (m.side === side) {

      if (m.lane !== lane) continue;
      if (lanePhase) ownWave.push(m);
      const d = dist(m.position,order.anchor);
      if (d < frontDistance) { order.front = m; frontDistance = d; }
    } else {
      if (m.targetId === h.id) order.minionAggro++;
      if (m.lane === lane) order.wave.push(m);
    }
  }
  if (lanePhase && (order.front || order.wave.length)) {
    const front = order.front?.position || here;
    let opposing, nearest = Infinity;
    for (const m of order.wave) {
      const d = dist(front,m.position);
      if (d < nearest) { opposing = m.position; nearest = d; }
    }
    const clash = !order.front ? opposing : opposing && nearest <= 950 ?
      {x:Math.round((front.x+opposing.x)/2),y:Math.round((front.y+opposing.y)/2)} : front;
    order.clash = clash;
    order.ownWaveCount = ownWave.filter(m => dist(m.position,clash) <= 800).length;
    order.enemyWaveCount = order.wave.filter(m => dist(m.position,clash) <= 800).length;
    order.waveAdvantage = order.ownWaveCount - order.enemyWaveCount;
    if (dist(here,clash) <= 1250) {
      const ownTower = sense.structures.find(u => u.side === side && u.kind === 'turret' && u.hp && u.lane === lane &&
        dist(clash,u.position) <= 1750);
      order.freeze = ownTower && nearest <= 950 && (directive.laningPosture === 'freeze_near_tower' ||
        directive.laningPosture === 'safe_farm') && !order.wave.some(m => dist(m.position,ownTower.position) <= 800);
      order.crash = order.ownWaveCount >= 3 && order.waveAdvantage >= 2 && stage === lane+'-outer' &&
        dist(clash,order.anchor) <= 1750;
      order.slowPush = !order.crash && order.waveAdvantage > 0 && nearest <= 950;
      order.strongSide = order.ownWaveCount > 0 && book.strongSide === lane;
    }
  }
  if (role === 'jungle' && (tick >= 8400 && tick < 24000 || sense.alliedSiegeBuff)) {
    let bestPush = Infinity, escort, crashLane;
    for (const m of sense.minions) {
      if (!m.hp || m.side !== side) continue;
      const goal = sense.structures.find(u => u.side === foe && u.hp && u.kind === 'turret' && u.lane === m.lane);
      if (!goal) continue;
      const d = dist(m.position, goal.position);
      // Prefer mid/top crash windows that line up with Herald charge pathing.
      const laneBias = m.lane === 'mid' ? -220 : m.lane === 'top' ? -120 : 0;
      if (d + laneBias < bestPush) { bestPush = d + laneBias; escort = goal; crashLane = m.lane; }
    }
    if (escort && bestPush <= (sense.alliedSiegeBuff ? 3800 : 2200)) {
      order.crashLane = crashLane;
      if (sense.alliedSiegeBuff) order.heraldEscort = escort;
    }
  }
  const c = ctx.comms.activeContract;
  if (c?.status === 'LOCKED_CONTRACT' && c.request.kind === 'PROPOSE') {
    const reply = c.responses.find(r => r.seatId === h.seatId);
    const pitCall = c.request.intent === 'CONTEST_DRAGON' || c.request.intent === 'START_BARON';
    if (c.initiator === h.seatId || reply?.kind === 'ACK' ||
        (pitCall && c.request.invitedSeats.includes(h.seatId) && reply?.kind !== 'REJECT')) order.request = c.request;
  }
  safety.lane(ctx,order,sites[side+'-'+(role==='support' ? 'bot' : role)+'-outer']);
  order.laneAction = () => safety.laneAction(ctx,order);
  order.atPit = pits.some(p => dist(here,p) <= 1800);
  // Local numbers include this seat, so one ally and two enemies is an even 2v2.
  order.alliesNear = 1 + ctx.allies.filter(a => a.hp > 0 && dist(here,a.position) <= 1350).length;
  order.enemiesNear = sense.visibleEnemies.filter(e => e.hp > 0 && dist(here,e.position) <= 1350).length;
  order.enemies = [];
  if (sense.visibleEnemies.length) {
    let best = Infinity;
    for (const e of sense.visibleEnemies) {
      const previous = health.get(e.id);
      if (previous && e.hp - previous > 0.12 * e.maxHp) scoutedCounter = 'anti_heal';
      else if (!scoutedCounter && e.maxHp > h.maxHp * 1.15) scoutedCounter = 'penetration';
      health.set(e.id,e.hp);
      const d = dist(here,e.position);
      if (d > 1500 || !e.hp) continue;
      order.enemies.push(e);
      if (d <= 1050) order.threatened = true;
      if (d > 1250) continue;
      // Healthy defenders in their fountain heal faster than a siege can trade into them.
      if (dist(e.position,fountains[foe].center) <= (h.lolRules ? fountains[foe].radius / 4 : fountains[foe].radius) && e.hp > Math.max(260,h.maxHp*0.22)) continue;
      const underTower = order.knownTurrets.some(t => dist(t.position,e.position) <= 850);
      const dive = underTower && order.canDive(e.position) && order.request?.intent === 'DIVE_TOWER' &&
        order.alliesNear >= 3 && h.hp > h.maxHp*0.65 && e.hp < e.maxHp*0.22;
      if (underTower && !dive) continue;
      const score = e.hp + e.shield + d*0.16 - (order.alliesNear >= order.enemiesNear ? (e.bountyGold || 0)*0.4 : 0) - (order.request?.targetId === e.id ? 1000 : 0);
      if (score < best) { order.focus = e; order.dive = dive; best = score; }
    }
  }
  const rival = order.focus;
  order.spikeLead = rival && (h.level === 2 || h.level === 3 || h.level === 6) && h.level > rival.level;
  order.scoutedCounter = scoutedCounter;
  if (h.lolRules && role === 'jungle' && order.request?.intent === 'GANK')
    order.guardedGankRally = towerShelter(foe,order.request.rallyPos);
  if (h.lolRules && role === 'jungle' && !order.defense && h.hp >= h.maxHp*0.45) {
    let best = Infinity;
    for (const e of sense.visibleEnemies) {
      if (!e.hp) continue;
      const d = dist(here,e.position);
      const invited = order.request?.intent === 'GANK' && order.request.targetId === e.id;
      if (d > (invited ? 4200 : 3600) || towerShelter(foe,e.position)) continue;
      const allies = ctx.allies.filter(a => a.hp > a.maxHp*0.25 && dist(a.position,e.position) <= 1100);
      const fighting = allies.some(a => dist(a.position,e.position) <= a.stats.attackRange+300 &&
        (a.attackWindupTicks || a.attackCooldownTicks || a.hp < a.maxHp*0.80));
      const localFight = d <= 1600 && (e.hp < e.maxHp*0.45 || fighting);
      if (order.siege && !localFight && !invited) continue;
      const pushed = dist(e.position,base.center) < dist(e.position,fountains[foe].center);
      if (!invited && !localFight && !(h.level >= 4 && allies.length && (e.hp < e.maxHp*0.80 || pushed))) continue;
      const defenders = sense.visibleEnemies.filter(other => other.hp > 0 && dist(other.position,e.position) <= 950).length;
      if (defenders > allies.length+1 || e.level > h.level+1 && defenders >= allies.length+1 && e.hp > e.maxHp*0.45) continue;
      const score = d + 500*e.hp/e.maxHp - (invited ? 4200 : 0);
      if (score < best) { best = score; order.reinforce = e; }
    }
  } else if (!(h.lolRules && role === 'jungle') && !order.focus && !order.defense && !order.siege && tick >= 3000 && h.hp >= h.maxHp*0.5 &&
      (role === 'jungle' || role === 'support' || order.request?.intent === 'GANK')) {
    order.reinforce = sense.visibleEnemies.find(e => e.hp > 0 && dist(here,e.position) <= 2800 &&
      (order.request?.targetId === e.id || e.hp < e.maxHp*0.7) &&
      ctx.allies.some(a => a.hp > 0 && dist(a.position,e.position) <= 850) &&
      !turrets.some(t => dist(t.position,e.position) <= 850));
  }
  return order;
};
module.exports.reset = () => { safety.reset(); destroyedUntil.clear(); health.clear(); scoutedCounter = undefined; };