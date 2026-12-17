const {max} = Math;
const lanes={};
for(const [id,points] of Object.entries({"top":[[1620,1620],[1350,2850],[1350,4580],[1350,7400],[1180,11250],[1350,12520],[1720,13380],[2180,13820],[2620,14280],[3480,14650],[4750,14820],[8600,14650],[11420,14650],[13150,14650],[14380,14380]],"mid":[[1620,1620],[2750,2750],[3940,3940],[5260,5260],[6600,6600],[8000,8000],[9400,9400],[10740,10740],[12060,12060],[13250,13250],[14380,14380]]})) lanes[id]=points.map(([x,y])=>({x,y}));
lanes.bot=lanes.top.map(p=>({x:16000-p.x,y:16000-p.y})).reverse();
const sitePairs=[["nexus","nexus",1620,1620],["top-outer","bot-outer",1180,11250],["top-inner","bot-inner",1350,7400],["top-inhibitor","bot-inhibitor",1350,4580],["top-crystal","bot-crystal",1350,3780],["mid-outer","mid-outer",6550,6680],["mid-inner","mid-inner",5260,5260],["mid-inhibitor","mid-inhibitor",3940,3940],["mid-crystal","mid-crystal",3420,3420],["bot-outer","top-outer",11250,1180],["bot-inner","top-inner",7400,1350],["bot-inhibitor","top-inhibitor",4580,1350],["bot-crystal","top-crystal",3780,1350],["gate-1","gate-1",1950,2380],["gate-2","gate-2",2380,1950]], sites={};
for(const [id,,x,y] of sitePairs) sites['blue-'+id]={x,y};
for(const [,id,x,y] of sitePairs) sites['red-'+id]={x:16000-x,y:16000-y};
const fountains = {"blue":{"center":{"x":1620,"y":1620},"radius":560},"red":{"center":{"x":14380,"y":14380},"radius":560}};
const pits = [{"x":11750,"y":3650},{"x":4250,"y":12350}];
const roles = ['top', 'jungle', 'mid', 'bot', 'support'];
const laneOrder = ['top', 'mid', 'bot'];
const safety = require('./lane-safety');
const lengths={"top":[0,1259,2989,5809,9663,10944,11881,12517,13154,14090,15371,19225,22045,23775,25034],"mid":[0,1598,3281,5148,7043,9023,11003,12898,14764,16447,18045],"bot":[0,1259,2989,5809,9663,10944,11881,12517,13154,14090,15371,19225,22045,23775,25034]};
function laneProgress(road,marks,p) {
  let best=Infinity, progress=0;
  for (let i=1;i<road.length;i++) {
    const a=road[i-1], b=road[i], dx=b.x-a.x, dy=b.y-a.y;
    const k=max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy)));
    const gap=(p.x-a.x-k*dx)**2+(p.y-a.y-k*dy)**2;
    if (gap<best) { best=gap; progress=marks[i-1]+k*(marks[i]-marks[i-1]); }
  }
  return progress;
}
let previousFocus, previousFocusSeat, gankProposal, gankDeaths, collectedLane, claimUntil, lastCrashLane, crashUntil, crashing;
const publicTurrets = safety.publicTurrets(sites);
const destroyedUntil = new Map();
const hypot = Math.hypot;
// P0 crash fix: fog monsters/wards can arrive without a position; never read .x of undefined.
const dist = (a, b) => (a && b && a.x !== undefined && a.y !== undefined && b.x !== undefined && b.y !== undefined) ? hypot(a.x - b.x, a.y - b.y) : Infinity;
const health = new Map();
const baseHp = new Map();
const turretIds = Object.fromEntries(['blue','red'].map(side=>[side,publicTurrets.map(t=>t.id).filter(id=>id.startsWith(side+'-'))]));
// Turret locations are public even while the structure is outside allied vision.
function towerShelter(side, pos) {
  return turretIds[side].some(id => !destroyedUntil.has(id) && dist(sites[id],pos) <= 870);
}
let scoutedCounter, reinforceId;
let jungleLane, jungleLaneUntil = 0, stalePitSince = 0;
module.exports = (ctx, book) => {
  const h = ctx.self, here = h.position, sense = ctx.sense, tick = ctx.tick;
  const gapTo = unit => dist(here,unit.position);
  const role = roles[Number(h.seatId[1]) - 1], side = h.seatId[0] === 'B' ? 'blue' : 'red';
  const foe = side === 'blue' ? 'red' : 'blue', base = fountains[side];
  let lane = role === 'jungle' ? 'mid' : role === 'support' ? 'bot' : role;
  const directive = book.seatDirectives[h.seatId];
  const homeDistance = dist(here,base.center);
  const shopRadius = h.lolRules ? base.radius / 4 : base.radius;
  const order = {role, lane, side, dist, directive, fountain:base.center,
    objectiveFocus:book.objectiveFocus, teamfightStyle:book.teamfightStyle, priorityTargets:book.priorityTargets,
    level1Plan:book.level1Plan,
    nearFountain:homeDistance <= base.radius, atShop:homeDistance <= shopRadius, shopRadius};
  order.deathAdvantage = (sense.deadEnemies || 0) - ctx.allies.filter(a => !a.hp).length;
  order.convert = h.hp > h.maxHp*0.50 && (sense.alliedSiegeBuff || order.deathAdvantage >= 2);
  // A crystal can come back while outside our team's sight. Towers stay down.
  for (const [id, until] of destroyedUntil) if (tick >= until) destroyedUntil.delete(id);
  const turrets = [];
  for (const u of sense.structures) {
    if (u.side !== foe) continue;
    if (!u.hp) {
      destroyedUntil.set(u.id, u.kind === 'inhibitor' ? tick + (u.respawnTicksRemaining || 6000) : u.tier==='nexus' ? destroyedUntil.get(u.id) ?? tick+3600 : Infinity);
    } else {
      destroyedUntil.delete(u.id);
      if (u.kind !== 'turret') continue;
      turrets.push(u);
    }
  }
  const openLane = destroyedUntil.size && laneOrder.find(l => destroyedUntil.has(foe+'-'+l+'-crystal'));
  const carry=laneOrder.includes(role);
  const split = carry && (!order.convert || book.teamfightStyle==='split_1_3_1') && tick >= 14400 && !sense.alliedSiegeBuff && !openLane &&
    (dist(here,fountains[foe].center) > 3200 || turrets.some(t => t.lane === lane && t.aggroTargetId !== h.id &&
      gapTo(t) <= 850 && sense.minions.some(m => m.hp && m.side === side && m.lane === lane && dist(m.position,t.position) <= 800))) &&
    !ctx.allies.some(a => a.hp > 0 && dist(a.position,fountains[foe].center) < 1800);
  order.split = split;
  let baseOpen = !!openLane;
  if (baseOpen) lane = openLane;
  else if (!split && (order.convert || laneOrder.some(l => destroyedUntil.has(foe+'-'+l+'-inner')))) {
    // Keep side waves moving until a siege window opens.
    lane = 'mid';
    for (const tier of ['inhibitor','inner','outer']) {
      const breach = ['mid','bot','top'].find(l => destroyedUntil.has(foe+'-'+l+'-'+tier));
      if (breach) { lane = breach; break; }
    }
  }
  if (tick>=12000 && carry && !((openLane || order.convert) && dist(here,fountains[foe].center)<3200)) {
    order.laneDuty=tick<24000 && !openLane && !sense.alliedSiegeBuff;
    const carriers=[h,...ctx.allies].filter(a=>a.hp && ['1','3','4'].includes(a.seatId[1]));
    const homeHalf = p => dist(p,base.center)<=dist(p,fountains[foe].center);
    const fronts={}, counts={}, owners={}, pushed={}, assigned=new Set();
    for (const m of sense.minions) {
      if (m.hp && m.side===side && !homeHalf(m.position)) pushed[m.lane]=true;
      if (!m.hp || m.side!==foe || !homeHalf(m.position) &&
          !(tick<24000 && carriers.some(a=>dist(a.position,m.position)<=2400))) continue;
      const l=m.lane;
      counts[l]=(counts[l] || 0)+1;
      if (!fronts[l] || dist(m.position,base.center)<dist(fronts[l],base.center)) fronts[l]=m.position;
    }
    const native=a=>roles[Number(a.seatId[1])-1];
    const assign=(l,a)=>{owners[l]=a.seatId;assigned.add(a.seatId);};
    if (tick<24000) for (const a of carriers) if (counts[native(a)]>=3) assign(native(a),a);
    for (const l of laneOrder) {
      if (!fronts[l] || owners[l]) continue;
      let best,score=Infinity;
      for (const a of carriers) {
        if (assigned.has(a.seatId)) continue;
        const gap=dist(a.position,fronts[l]), cost=gap-(native(a)===l && gap<=1400 ? 1400 : 0);
        if (gap<=(order.laneDuty && native(a)!==l ? pushed[native(a)]?3600:2000 : 5000) &&
            (cost<score || cost===score && a.seatId<best.seatId)) { best=a; score=cost; }
      }
      if (best) assign(l,best);
    }
    order.coveredWave=m=>owners[m.lane] && owners[m.lane]!==h.seatId;
    const claim=laneOrder.find(l=>owners[l]===h.seatId);
    if (claim) { collectedLane=claim; claimUntil=tick+600; }
    else if (owners[collectedLane] || pushed[collectedLane] || tick>=claimUntil) collectedLane=undefined;
    order.farmFirst=tick<24000 && counts[claim]>=3;
    if (collectedLane) { lane=collectedLane; order.collectLane=true; if (collectedLane!==openLane) baseOpen=false; }
    else if (order.laneDuty) lane=role;
  } else collectedLane=undefined;
  if (role === 'jungle' && tick >= 14400 && !order.defense) {
    let bestLane = lane, bestScore = -Infinity, currentScore = -Infinity;
    const siegeWindow = order.convert || sense.alliedSiegeBuff || tick >= 16800;
    for (const l of laneOrder) {
      const allyPush = sense.minions.filter(m => m.hp && m.side === side && m.lane === l &&
        dist(m.position, fountains[foe].center) < dist(m.position, base.center)).length;
      const allyHeroes = ctx.allies.filter(a => a.hp > 0 && a.seatId[1] !== '2' &&
        sense.minions.some(m => m.hp && m.side === side && m.lane === l && dist(a.position, m.position) <= 1200)).length;
      const aliveTurrets = turrets.filter(t => t.lane === l).length;
      // P1：友军已到塔下即算抱团拆塔，兵线刚清空不再把打野改派去边线。
      const allyTurret = ctx.allies.filter(a => a.hp > 0 &&
        turrets.some(t => t.lane === l && dist(a.position, t.position) <= 1800)).length;
      const enemyDef = sense.minions.filter(m => m.hp && m.side === foe && m.lane === l &&
        dist(m.position, fountains[foe].center) < dist(m.position, base.center)).length;
      const score = allyPush * 3 + allyHeroes * 5 - aliveTurrets * 2 - enemyDef +
        allyTurret * (siegeWindow ? 20 : 0) +
        (l === 'mid' && tick >= 24000 ? 15 : 0) +
        (l === 'mid' && (order.convert || sense.alliedSiegeBuff) ? 10 : 0);
      if (l === lane) currentScore = score;
      if (score > bestScore) { bestScore = score; bestLane = l; }
    }
    // 300 tick 迟滞：拆建筑目标与团队保持一致（20m structureCasts 5.2 偏低）。
    const allyAtTower = l => ctx.allies.some(a => a.hp > 0 &&
      turrets.some(t => t.lane === l && dist(a.position, t.position) <= 1800));
    if (jungleLane && tick < jungleLaneUntil && laneOrder.includes(jungleLane) &&
        bestScore - currentScore < (allyAtTower(bestLane) ? 2 : 8) &&
        !(allyAtTower(bestLane) && !allyAtTower(lane))) lane = jungleLane;
    else { lane = bestLane; jungleLane = bestLane; jungleLaneUntil = tick + 120; }
  }
  order.lane = lane;
  order.baseOpen = baseOpen;
  let stage = !destroyedUntil.size ? lane+'-outer' : baseOpen ? ['gate-1','gate-2','nexus'].find(s => !destroyedUntil.has(foe+'-'+s)) :
    ['outer','inner','inhibitor','crystal'].map(s => lane+'-'+s).find(s => !destroyedUntil.has(foe+'-'+s)) || ['gate-1','gate-2','nexus'].find(s => !destroyedUntil.has(foe+'-'+s));
  if (baseOpen && stage !== 'nexus') {
    // Follow the wave onto the weaker gate, whichever side of the base it reached.
    const gates = turrets.filter(u => u.tier === 'nexus' && sense.minions.some(m =>
      m.hp > 0 && m.side === side && dist(m.position,u.position) <= 800));
    gates.sort((a,b) => a.hp/a.maxHp-b.hp/b.maxHp || dist(here,a.position)-dist(here,b.position));
    if (gates.length) stage = gates[0].id.slice(foe.length+1);
  }
  const siteId = foe+'-'+stage, road = lanes[lane];
  order.anchor = sites[siteId] || road[Math.floor(road.length/2)];
  order.structure = sense.structures.find(u => u.id === siteId && u.hp > 0);
  order.pushLane = baseOpen || tick >= 16800 || destroyedUntil.has(foe+'-'+lane+'-inner');
  // P1: two allies already hitting a lane turret with our wave is a siege window for the jungler too.
  const allySiege = role === 'jungle' && tick >= 16800 && !order.defense &&
    ctx.allies.filter(a => a.hp > a.maxHp*0.35 && turrets.some(t => t.lane === lane && dist(a.position,t.position) <= 1600)).length >= 2 &&
    sense.minions.some(m => m.hp && m.side === side && m.lane === lane && turrets.some(t => dist(m.position,t.position) <= 900));
  order.followPush = role === 'jungle' && tick >= 16800 && !order.defense &&
    (order.convert || allySiege || sense.alliedSiegeBuff || sense.minions.some(m => m.hp && m.side === side && m.lane === lane &&
      dist(m.position, fountains[foe].center) < dist(m.position, base.center)));
  // P1 20m后拆塔仅4.2次/局：打野在营地/河道时也要接到团队推塔半径。
  const jungleRotate = role === 'jungle' && tick >= 16800 && !order.defense &&
    (order.followPush || order.convert || allySiege || sense.alliedSiegeBuff ||
      sense.minions.some(m => m.hp && m.side === side && m.lane === lane && dist(m.position,order.anchor) <= 1000));
  const siegeRadius = jungleRotate && tick >= 19200 ? 5200 : 2200;
  order.siege = (order.followPush || order.pushLane) && dist(here,order.anchor) < siegeRadius ||
    role === 'jungle' && tick >= 16800 && !order.defense && sense.alliedSiegeBuff && dist(here,order.anchor) < 6500;
  safety.towers(ctx,order,turrets,publicTurrets,destroyedUntil,foe);
  const tower = order.tower;
  let retreatDistance = Infinity;
  for (const u of sense.structures) {
    if (u.side !== side || u.kind !== 'turret' || !u.hp || u.lane !== lane ||
        dist(u.position,base.center) > homeDistance + 100) continue;
    const d = dist(here,u.position);
    if (d < retreatDistance) { order.retreat = u.position; retreatDistance = d; }
  }
  // Send the closest living defenders. Escalate to full-team defense when nexus/gate turrets or a wave swarm threaten base.
  if (tick >= 9600 && !(order.structure?.kind === 'nexus' && dist(here,order.anchor) < 1050)) {
    // P0：己方门牙/水晶/主堡掉血或被锁定即算基地受胁，不再只依赖可见英雄（恋龙坑136s）。
    const ownCriticalUnit = sense.structures.find(u => u.side === side && u.hp > 0 &&
      /-(nexus|gate-[12]|crystal|inhibitor)$/.test(u.id) &&
      (u.aggroTargetId || u.hp < (baseHp.get(u.id) ?? u.hp) ||
        sense.minions.some(m => m.side === foe && m.hp > 0 && dist(m.position,u.position) <= 1100) ||
        sense.visibleEnemies.some(e => e.hp > 0 && dist(e.position,u.position) <= 1300)));
    for (const u of sense.structures) if (u.side === side && u.hp > 0) baseHp.set(u.id, u.hp);
    const ownCritical = !!ownCriticalUnit;
    const ownThreat = ownCriticalUnit && (sense.minions.find(m => m.side === foe && m.hp > 0 &&
      dist(m.position,ownCriticalUnit.position) <= 1300) ||
      sense.visibleEnemies.find(e => e.hp > 0 && dist(e.position,ownCriticalUnit.position) <= 1500));
    const invaders = sense.visibleEnemies.filter(e => e.hp > 0 && dist(e.position,base.center) <= 2600);
    const baseMinions = sense.minions.filter(m => m.side === foe && m.hp > 0 &&
      (m.kind === 'super' && dist(m.position,base.center) <= 3000 ||
        m.targetId?.startsWith(side+'-') &&
          (m.targetId.endsWith('-crystal') || m.targetId.endsWith('-inhibitor') || m.targetId.includes('-gate-') || m.targetId.endsWith('-nexus')) ||
        dist(m.position,base.center) <= 2200));
    const criticalBase = (ownCritical || baseMinions.some(m => m.kind === 'super' || /-(nexus|gate-[12]|crystal|inhibitor)$/.test(m.targetId || '')) ||
      invaders.some(e => dist(e.position,base.center) <= 1800) || baseMinions.length >= (tick >= 12000 ? 1 : 4));
    const engaged = baseMinions.find(m => m.targetId===h.id);
    // P0：超级兵/门牙/水晶威胁优先于可见英雄，高地受袭不再在龙坑绕人 (20.3s/g)。
    const criticalMinion = baseMinions.find(m => m.kind==='super' || /-(nexus|gate-[12]|crystal|inhibitor)$/.test(m.targetId || ''));
    const threat = criticalMinion || baseMinions.find(m => m.targetId===side+'-nexus') || ownThreat ||
      invaders[0] || engaged || baseMinions[0] || ownCriticalUnit;
    if (threat) {
      const closer = ctx.allies.filter(a => a.hp > 0 && (dist(a.position,base.center) < homeDistance ||
        dist(a.position,base.center) === homeDistance && a.seatId < h.seatId));
      const needed = criticalBase ? 5 : Math.max(2,invaders.length+1,baseMinions.length >= 2 ? 3 : 2);
      if (closer.length < needed || engaged || criticalMinion || ownCritical) order.defense = threat;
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
      if (role !== 'jungle') ownWave.push(m);
      const d = dist(m.position,order.anchor);
      if (d < frontDistance) { order.front = m; frontDistance = d; }
    } else {
      if (m.targetId === h.id) order.minionAggro++;
      if (m.lane === lane) order.wave.push(m);
    }
  }
  const marks=lengths[lane], total=marks[marks.length-1], speed=17.5;
  order.nextWaveEta = tick<16800 ? 600-tick%600 : tick<35800 ? 500-(tick-16800)%500 : 400-(tick-35800)%400;
  if (tick<24000 && carry) {
    const period=tick<16800?600:500, first=(tick<16800?600:16800)+Math.ceil(total/(2*speed));
    order.nextClash=tick<first ? first-tick : (first%period-tick%period+period)%period;
  }
  order.waveState='EVEN';
  order.reinforcementEta=order.nextWaveEta+Math.ceil(total/(2*speed));
  order.levelRace=h.level<3 && tick<=1200+Math.ceil(total/(2*speed))+160;
  const contact=order.structure?.kind==='turret' && ownWave.some(m=>m.targetId===siteId ||
      order.structure.aggroTargetId===m.id || dist(m.position,order.anchor)<=800);
  order.waveCrashed=lastCrashLane===lane && tick<crashUntil;
  if (role !== 'jungle' && (order.front || order.wave.length)) {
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
    const weight = units => units.reduce((v,m) => v + (dist(m.position,clash)>800 ? 0 :
      (m.kind==='siege' || m.kind==='super' ? 3 : m.kind==='ranged' ? 1.5 : 1)*m.hp/m.maxHp),0);
    order.waveAdvantage = weight(ownWave)-weight(order.wave);
    const at=laneProgress(road,marks,clash), progress=side==='blue' ? at : total-at;
    let reinforcement=order.nextWaveEta+progress/speed;
    for (const m of ownWave) {
      if (dist(m.position,clash)<=800 || dist(m.position,base.center)>=dist(clash,base.center)) continue;
      const gap=laneProgress(road,marks,m.position)-at;
      reinforcement=Math.min(reinforcement,Math.abs(gap)/speed);
    }
    order.reinforcementEta=Math.ceil(reinforcement);
    const homeHalf = dist(clash,base.center)<dist(clash,fountains[foe].center);
    if (contact && crashing!==siteId) {
      lastCrashLane=lane; crashUntil=tick+Math.min(600,order.reinforcementEta);
    }
    if (order.wave.some(m=>dist(m.position,base.center)<=dist(m.position,fountains[foe].center) ||
        dist(m.position,here)<=h.stats.attackRange+180 && dist(m.position,order.anchor)>1100)) crashUntil=tick;
    order.waveCrashed=lastCrashLane===lane && tick<crashUntil;
    const canClear=order.ownWaveCount>0 && order.waveAdvantage>=-1 && nearest<=950;
    const resetWindow=h.hp<h.maxHp*0.62 && h.hp>=h.maxHp*0.30 || h.gold>=1300;
    order.waveState = order.levelRace ? 'EVEN' : order.waveAdvantage < -1 && (homeHalf || order.waveCrashed) ? 'BOUNCE_IN' :
      canClear && (dist(clash,order.anchor)<1800 || resetWindow || order.waveAdvantage>=1 && order.reinforcementEta<=160) ? 'FAST_CRASH' :
      order.waveAdvantage>0 ? 'SLOW_PUSH' : 'EVEN';
    if (dist(here,clash)<=1250) {
      order.strongSide = order.ownWaveCount > 0 && book.strongSide === lane;
    }
  }
  crashing=contact ? siteId : undefined;
  if (order.collectLane || order.laneDuty) {
    const enemy=order.wave.reduce((best,m)=>!best || gapTo(m)<gapTo(best) ? m : best,undefined);
    order.collectAt=enemy?.position || order.front?.position || road[Math.floor(road.length/2)];
  }
  const c = ctx.comms.activeContract;
  if (c?.request.kind === 'PROPOSE') {
    const reply = c.responses.find(r => r.seatId === h.seatId);
    const pitCall = c.request.intent === 'CONTEST_DRAGON' || c.request.intent === 'START_BARON';
    if ((c.status === 'LOCKED_CONTRACT' && (c.initiator === h.seatId || reply?.kind === 'ACK')) ||
        (pitCall && (c.status === 'LOCKED_CONTRACT' || c.status === 'PENDING') &&
          c.request.invitedSeats.includes(h.seatId) && reply?.kind !== 'REJECT')) order.request = c.request;
  }
  if ((order.farmFirst || order.laneDuty && order.wave.length>=2 && order.request && dist(here,order.request.rallyPos)>4500) && !order.defense && order.request && dist(here,order.request.rallyPos)>1800 &&
      !sense.monsters.some(m=>m.id===order.request.targetId && ['baron','elder_dragon'].includes(m.kind))) order.request=undefined;
  // P0: S16 LOCKED_CONTRACT never auto-expires. A dead epic must stop dragging me (57 intent ping-pongs).
  const req = order.request;
  if (req && (req.intent === 'CONTEST_DRAGON' || req.intent === 'START_BARON')) {
    const named = req.targetId && sense.monsters.find(m => m.id === req.targetId);
    const live = named ? named.hp > 0 || named.kind === 'voidgrubs' && sense.monsters.some(m => m.kind === 'voidgrubs' && m.hp > 0)
      : sense.monsters.some(m => m.hp > 0 && (req.intent === 'CONTEST_DRAGON' ? m.kind.endsWith('dragon') : ['baron','herald','voidgrubs'].includes(m.kind)));
    const rallyGap = req.rallyPos ? dist(here,req.rallyPos) : 0;
    if (live) stalePitSince = 0;
    else if (rallyGap <= 2400) { order.request = undefined; stalePitSince = 0; }
    else {
      if (!stalePitSince) stalePitSince = tick;
      if (tick - stalePitSince >= 45) { order.request = undefined; stalePitSince = 0; }
    }
  } else stalePitSince = 0;
  // Base defense must not be dragged out by a locked pit contract; only a own nexus/gate push may survive.
  if (order.defense && order.request && order.request.intent !== 'PUSH_TOWER') order.request = undefined;
  if (order.defense && order.request && !/-(nexus|gate-[12])$/.test(order.request.targetId || '')) order.request = undefined;
  if (!order.defense && order.request?.intent==='PUSH_TOWER' && order.request.targetId) {
    const target=turrets.find(t => t.id===order.request.targetId);
    if (target && gapTo(target)<=1800 && target.aggroTargetId!==h.id && order.safeCover(target)) {
      order.pushContractTarget=target;
      order.structure=target; order.structureCover=true; order.siege=true; order.anchor=target.position;
    }
  }
  if (role==='jungle' && c?.request.intent==='GANK' && c.request.targetId) {
    const deaths=sense.enemyScoreboard?.find(e => e.seatId===c.request.targetId)?.deaths;
    if (gankProposal!==c.proposalId) { gankProposal=c.proposalId; gankDeaths=deaths; }
    if (deaths>gankDeaths) order.request=undefined;
  }
  safety.lane(ctx,order,sites[side+'-'+lane+'-outer']);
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
      if (d > (e.id === previousFocus ? 1420 : 1280)) continue;
      // Healthy defenders in their fountain heal faster than a siege can trade into them.
      if (dist(e.position,fountains[foe].center) <= (h.lolRules ? fountains[foe].radius / 4 : fountains[foe].radius) && e.hp > Math.max(260,h.maxHp*0.22)) continue;
      const underTower = (order.knownTurrets || turrets).some(t => dist(t.position,e.position) <= 850);
      const dive = underTower && (order.canDive ? order.canDive(e.position) : order.cover) && order.request?.intent === 'DIVE_TOWER' &&
        order.alliesNear >= 3 && h.hp > h.maxHp*0.65 && e.hp < e.maxHp*0.22;
      if (underTower && !dive) continue;
      const score = e.hp + e.shield + d*0.16 - (order.alliesNear >= order.enemiesNear ? (e.bountyGold || 0)*0.4 : 0) - (order.request?.targetId === e.id ? 1000 : 0) - (e.id === previousFocus ? 140 : 0) -
        (book.priorityTargets?.includes(e.championId) ? 350 : 0);
      if (score < best) { order.focus = e; order.dive = dive; best = score; }
    }
  }
  if (!order.focus && previousFocusSeat && !sense.visibleEnemies.some(e => e.seatId === previousFocusSeat)) {
    const seen = sense.lastSeenEnemies[previousFocusSeat];
    if (seen && seen.elapsedTicks <= 14 && gapTo(seen) <= 1150 &&
        !order.knownTurrets.some(t => dist(t.position,seen.position) <= 850)) order.bushChase = seen.position;
  }
  if (order.focus) previousFocusSeat = order.focus.seatId;
  else if (!order.bushChase) previousFocusSeat = undefined;
  previousFocus = order.focus?.id;
  const rival = order.focus;
  order.spikeLead = rival && (h.level === 2 || h.level === 3 || h.level === 6) && h.level > rival.level;
  order.scoutedCounter = scoutedCounter;
  if (h.lolRules && role === 'jungle' && order.request?.intent === 'GANK')
    order.guardedGankRally = towerShelter(foe,order.request.rallyPos);
  // Keep the current focus during a local multi-champion fight. The combat controller already handles it.
  if (h.lolRules && role === 'jungle' && !order.defense && !(order.focus && order.enemiesNear >= 2 && (order.request?.intent !== 'GANK' || dist(here,order.focus.position) <= Math.max(h.stats.attackRange,order.focus.attackRange || 550)+110)) && h.hp >= h.maxHp*0.45 && (tick >= 6000 || order.request?.intent === 'GANK')) {
    let best = Infinity;
    for (const e of sense.visibleEnemies) {
      if (!e.hp) continue;
      const d = dist(here,e.position);
      const invited = order.request?.intent === 'GANK' && order.request.targetId === e.id;
      if (d > (invited ? 2200 : tick < 12000 ? 1600 : 2200) || towerShelter(foe,e.position)) continue;
      const allies = ctx.allies.filter(a => a.hp > a.maxHp*0.25 && dist(a.position,e.position) <= 1100);
      const fighting = allies.some(a => dist(a.position,e.position) <= a.stats.attackRange+150 &&
        (a.attackWindupTicks > 0 || a.attackCooldownTicks > 0 || a.hp < a.maxHp*0.65));
      const localFight = d <= 1600 && (e.hp < e.maxHp*0.45 || fighting);
      if (order.siege && !localFight && !invited) continue;
      const pushed = dist(e.position,base.center) < dist(e.position,fountains[foe].center);
      // P1：前12分钟只接受受邀GANK或本地交战，别再离开营地追80%血的敌人。
      if (!invited && !localFight && !(tick >= 12000 && h.level >= 6 && allies.length && (e.hp < e.maxHp*0.80 || pushed && d <= 1200))) continue;
      const defenders = sense.visibleEnemies.filter(other => other.hp > 0 && dist(other.position,e.position) <= 950).length;
      if (defenders > allies.length+1 || e.level > h.level+1 && defenders >= allies.length+1 && e.hp > e.maxHp*0.45) continue;
      // Target hysteresis: a new reinforce must beat the live one by 500, or we keep farming.
      const score = d + 500*e.hp/e.maxHp - (invited ? 4200 : 0) - (e.id === reinforceId && d <= 2200 ? 500 : 0);
      if (score < best) { best = score; order.reinforce = e; }
    }
    reinforceId = order.reinforce?.id;
  } else if (!(h.lolRules && role === 'jungle') && !order.focus && !order.defense && !order.siege && tick >= 3000 && h.hp >= h.maxHp*0.5 &&
      (role === 'jungle' || role === 'support' || order.request?.intent === 'GANK')) {
    order.reinforce = sense.visibleEnemies.find(e => e.hp > 0 && dist(here,e.position) <= 2800 &&
      (order.request?.targetId === e.id || e.hp < e.maxHp*0.7) &&
      ctx.allies.some(a => a.hp > 0 && dist(a.position,e.position) <= 850) &&
      !turrets.some(t => dist(t.position,e.position) <= 850));
  }
  return order;
};
module.exports.reset = () => { previousFocus = previousFocusSeat = gankProposal = gankDeaths = collectedLane = lastCrashLane = crashUntil = crashing = undefined; safety.reset(); destroyedUntil.clear(); health.clear(); baseHp.clear(); scoutedCounter = reinforceId = jungleLane = undefined; jungleLaneUntil = 0; stalePitSince = 0; };
