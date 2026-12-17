import { HERO_COLLISION_RADIUS, LOL_S16_CONSTANTS, LOL_RESPAWN_BRW_SECONDS, MAP_SIZE, RIFT_MAP_SPEC } from '@arena/protocol';
import { laneSafety, towerSafety } from './lane-safety.js';
import { compactStrategySource } from './strategy-source.js';
import { SeatWorkspace } from './workspace.js';
import type { WorkspaceFiles } from './workspace.js';
import { lolCombatModules, type StrategyChampion } from './lol-archetypes.js';

const entry = (activeSeat: boolean) => `
// One factory per player and match. Keep private memory in this closure.
// 每席独享一份模块缓存。ctx 是本方视野内的只读快照，只有返回动作会影响比赛。
const base = require('./base');
const coach = require('./coach');
const fight = require('./heroes/_archetypes');
const danger = require('./matchups');
const signal = require('./comms');
exports.createAgent = () => {
  let book;
  return {
    onMatchStart(init) {
      // Coach directives are static JSON for the match. Keep the seat's private copy.
      book = JSON.parse(JSON.stringify(init.playbook));
      coach.reset?.(); base.reset?.(); fight.reset?.();
    },
    onTick(ctx) {
      ${activeSeat ? 'if (!ctx.self.hp || ctx.self.teleportTicksRemaining) return {};' : ''}
      const opening = base.opening?.(ctx);
      if (opening) return opening;
      const order = coach(ctx, book || ctx.playbook);
      const action = base(ctx, order);
      if (order.returningToShop || order.hold && action.shopOp) return action;
      fight(ctx, action, order);
      danger(ctx, action, order);
      fight.defend?.(ctx, action, order);
      const commsOp = signal(ctx, order);
      if (commsOp) action.commsOp = commsOp;
      return action;
    }
  };
};
`.trimStart();
const rookieCoach =
  `
const lanes = ${JSON.stringify(RIFT_MAP_SPEC.lanes)};
const fountains = ${JSON.stringify({ blue: RIFT_MAP_SPEC.bases.blue.fountain, red: RIFT_MAP_SPEC.bases.red.fountain })};
module.exports = (ctx, book) => {
  const id = ctx.self.seatId, side = id[0] === 'B' ? 'blue' : 'red';
  const lane = ['top','mid','mid','bot','bot'][Number(id[1]) - 1];
  const directive = book.seatDirectives[id], path = lanes[lane].waypoints;
  const weak = book.weakSide === lane || directive.laningPosture === 'freeze_near_tower' || directive.laningPosture === 'safe_farm';
  const fog = Object.values(ctx.sense.lastSeenEnemies).some(r => r.elapsedTicks < 100);
  const depth = weak || fog ? 0.34 : book.strongSide === lane ? 0.60 : 0.50;
  const anchor = path[Math.round((path.length - 1) * (side === 'blue' ? depth : 1-depth))];
  const fountain = fountains[side], p = ctx.self.position;
  return { side, lane, anchor, weak, fog, directive,
    atShop: Math.hypot(p.x-fountain.center.x, p.y-fountain.center.y) <= (ctx.self.lolRules ? fountain.radius / 4 : fountain.radius) };
};
`.trimStart();
const rookie: WorkspaceFiles = {
  'index.js': entry(false),
  'coach.js': rookieCoach,
  'matchups/index.js': 'module.exports = () => {};',
  'base.js': `module.exports = (ctx, order) => {
    const enemy = ctx.sense.visibleEnemies[0], minion = ctx.sense.minions.find(m => m.side !== order.side);
    const aim = enemy || minion;
    const action = { move: { mode: 'path_to', target: aim ? aim.position : order.anchor }, intentTag: '冲过兵线' };
    if (aim) action.cast = { slot: 'AA', targetUnitId: aim.id };
    if (order.atShop && ctx.self.gold >= 350) action.shopOp = { op: 'buy', itemId: 'long_sword' };
    return action;
  };`,
  'heroes/_archetypes.js': `module.exports = (ctx, action) => {
    const e = ctx.sense.visibleEnemies[0];
    if (e && !ctx.self.skills.Q.cooldownTicks) action.cast = { slot: 'Q', targetPos: e.position };
  };`,
  'comms.js': `module.exports = ctx => {
    if (ctx.tick >= ctx.comms.nextInitiationTick) return { kind: 'PROPOSE', intent: 'DIVE_TOWER',
      invitedSeats: [ctx.allies[0].seatId], rallyPos: ctx.self.position, etaTicks: 12, needTag: 'TANK_TOWER' };
  };`,
};

const defaultTactics = {
  weakDepth: 0.34,
  recallHealth: 0.20,
  windupFactor: 1,
  castRange: 1,
  scanUltimate: true,
  hookMargin: 60,
  circleMargin: 60,
  engageHealth: 0.42,
  readyTicks: 20,
};
type Tactics = typeof defaultTactics;
const positions = Object.fromEntries(RIFT_MAP_SPEC.structures.map(site => [site.id, site.position]));
// Keep the seat's public map in canonical order. South-west/north-east pairs
// use one coordinate only when the supplied map is actually point-symmetric.
function s16MacroMap() {
  const entries = Object.entries(positions);
  const half = entries.length/2;
  const mirror = (a:{x:number;y:number},b:{x:number;y:number}) => a.x+b.x===MAP_SIZE && a.y+b.y===MAP_SIZE;
  const paired = Number.isInteger(half) && entries.slice(0,half).every(([id,point],i) =>
    id.startsWith('blue-') && entries[half+i]![0].startsWith('red-') && mirror(point,entries[half+i]![1]));
  const flipLane = (id: string) => id.startsWith('top-') ? 'bot'+id.slice(3) : id.startsWith('bot-') ? 'top'+id.slice(3) : id;
  const mirrorIds = paired && entries.slice(0,half).every(([id],i)=>flipLane(id.slice(5))===entries[half+i]![0].slice(4));
  const siteRows = entries.slice(0,half).map(([id,p])=>[id.slice(5),p.x,p.y]);
  const sites = mirrorIds ? `const sites={}, rows=${JSON.stringify(siteRows)};
for(const [id,x,y] of rows) sites['blue-'+id]={x,y};
for(const [id,x,y] of rows) {
  const red=id.startsWith('top-')?'bot'+id.slice(3):id.startsWith('bot-')?'top'+id.slice(3):id;
  sites['red-'+red]={x:${MAP_SIZE}-x,y:${MAP_SIZE}-y};
}` : 'const sites='+JSON.stringify(positions)+';';
  const {top,bot} = RIFT_MAP_SPEC.lanes;
  const pairedRoads = top.waypoints.length===bot.waypoints.length &&
    top.waypoints.every((p,i) => mirror(p,bot.waypoints[bot.waypoints.length-1-i]!));
  const roads = Object.fromEntries(Object.entries(RIFT_MAP_SPEC.lanes).filter(([id]) => id!=='bot' || !pairedRoads)
    .map(([id,lane]) => [id,lane.waypoints.map(p => [p.x,p.y])]));
  return `const lanes={};
for(const [id,points] of Object.entries(${JSON.stringify(roads)})) lanes[id]=points.map(([x,y])=>({x,y}));
${pairedRoads ? `lanes.bot=lanes.top.map(p=>({x:${MAP_SIZE}-p.x,y:${MAP_SIZE}-p.y})).reverse();` : ''}
${sites}`;
}
const formation = (tactics?: Tactics, s16 = false) => `${s16 ? 'const {max} = Math;\n'+s16MacroMap() : `const lanes = ${JSON.stringify(RIFT_MAP_SPEC.lanes)};
const sites = ${JSON.stringify(positions)};`}
const fountains = ${JSON.stringify({ blue: RIFT_MAP_SPEC.bases.blue.fountain, red: RIFT_MAP_SPEC.bases.red.fountain })};
const pits = ${JSON.stringify([RIFT_MAP_SPEC.pits.dragon.center, RIFT_MAP_SPEC.pits.baron.center])};
const roles = ['top', 'jungle', 'mid', 'bot', 'support'];
const laneOrder = ['top', 'mid', 'bot'];
const gates=['gate-1','gate-2','nexus'];
${s16 ? `const safety = require('./lane-safety');
const lengths={};
for (const [lane,path] of Object.entries(lanes)) {
  let length=0;
  lengths[lane]=path.map((p,i)=>{
    if (i) length+=Math.hypot(p.x-path[i-1].x,p.y-path[i-1].y);
    return Math.round(length);
  });
}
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
const publicTurrets = safety.publicTurrets(sites);` : ''}
${s16 ? 'const scoreboard=new Map(); let dragonSample,baronPair,dragonSide;' : ''}
const destroyedUntil = new Map();
const hypot = Math.hypot;
const dist = (a, b) => hypot(a.x - b.x, a.y - b.y);
${tactics ? `const health = new Map();
${s16 ? '' : `const turretIds = ${JSON.stringify(Object.fromEntries(['blue','red'].map(side => [side,
  RIFT_MAP_SPEC.structures.filter(s => s.kind === 'turret' && s.side === side).map(s => s.id)])))};
function towerShelter(side, pos) {
  return turretIds[side].some(id => !destroyedUntil.has(id) && dist(sites[id],pos) <= 870);
}`}
let scoutedCounter;` : ''}
module.exports = (ctx, book) => {
  const {self:h, sense, tick, allies:teammates}=ctx, here=h.position;
  const {visibleEnemies, minions, structures, monsters}=sense;
  const gapTo=unit=>dist(here,unit.position);
  const role = roles[Number(h.seatId[1]) - 1], side = h.seatId[0] === 'B' ? 'blue' : 'red';
  const foe = side === 'blue' ? 'red' : 'blue', base = fountains[side], enemyBase=fountains[foe].center, foePrefix=foe+'-';
  const fromHome=p=>dist(p,base.center);
  let lane = role === 'jungle' ? 'mid' : role === 'support' ? 'bot' : role;
  const directive = book.seatDirectives[h.seatId];
  const homeDistance = fromHome(here);
  const shopRadius = h.lolRules ? base.radius / 4 : base.radius;
  const order = {role, lane, side, dist, directive, fountain:base.center,
    nearFountain:homeDistance <= base.radius, atShop:homeDistance <= shopRadius${s16 ? ", shopRadius" : ""}};
  order.deathAdvantage = (sense.deadEnemies || 0) - teammates.filter(a => !a.hp).length;
  order.convert = h.hp > h.maxHp*0.50 && (sense.alliedSiegeBuff || order.deathAdvantage >= 2);
  ${s16 ? `if (sense.public) {
    order.publicEpics = sense.public.epics;
    order.enemyRespawnTicks = sense.public.enemyRespawnTicks;
    order.soulPoint = sense.public.dragons.blue >= 3 && !sense.public.soul.blue || sense.public.dragons.red >= 3 && !sense.public.soul.red;
    if (sense.public.structureFeed.length || sense.public.inhibitors.length) {
      const downInh = new Map(sense.public.inhibitors.map(i => [i.id, i.respawnTick]));
      for (const ev of sense.public.structureFeed) {
        if (ev.side !== foe) continue;
        if (ev.id.endsWith('-crystal')) {
          if (downInh.has(ev.id)) destroyedUntil.set(ev.id, downInh.get(ev.id));
          else destroyedUntil.delete(ev.id);
        } else if (!ev.id.includes('-gate-')) destroyedUntil.set(ev.id, Infinity);
      }
    }
  }` : ''}
  ${tactics && !s16 ? 'order.rotateForPit = tick >= 12000 && tick < 16800;' : ''}

  // A crystal can come back while outside our team's sight. Towers stay down.
  for (const [id, until] of destroyedUntil) if (tick >= until) destroyedUntil.delete(id);
${s16 ? '' : `  let tower, towerDistance = 1500;`}
  const turrets = [];
  for (const u of structures) {
    if (u.side !== foe) continue;
    if (!u.hp) {
      destroyedUntil.set(u.id, u.kind === 'inhibitor' ? tick + (u.respawnTicksRemaining || 6000) : ${s16 ? "u.tier==='nexus' ? destroyedUntil.get(u.id) ?? tick+3600 : " : ''}Infinity);
    } else {
      destroyedUntil.delete(u.id);
      if (u.kind !== 'turret') continue;
      turrets.push(u);
${s16 ? '' : `      const d = gapTo(u);
      if (u.aggroTargetId === h.id || d <= towerDistance && tower?.aggroTargetId !== h.id) { tower = u; towerDistance = d; }`}
    }
  }
  const openLane = destroyedUntil.size && laneOrder.find(l => destroyedUntil.has(foePrefix+l+'-crystal'));
  ${tactics ? (s16
    ? `const openLanes=destroyedUntil.size?laneOrder.filter(l=>destroyedUntil.has(foePrefix+l+'-crystal')):[];
  const closedLanes=['mid','bot','top'].filter(l=>!destroyedUntil.has(foePrefix+l+'-crystal'));
  const endBase=openLanes.length>=2 || !closedLanes.length || ['gate-1','gate-2'].some(g=>destroyedUntil.has(foePrefix+g)) || order.deathAdvantage>=2;
  const carry=laneOrder.includes(role);
  const living=[h,...teammates].filter(a=>a.hp);
  const holders=living.filter(a=>a.baronBuffTicksRemaining>0).sort((a,b)=>a.seatId.localeCompare(b.seatId));
  const split = carry && (!order.convert || book.teamfightStyle==='split_1_3_1') && tick >= 14400 && (!sense.alliedSiegeBuff || holders.length>=2) && !(openLane && endBase) &&
    (dist(here,enemyBase) > 3200 || turrets.some(t => t.lane === lane && t.aggroTargetId !== h.id &&
      gapTo(t) <= 850 && minions.some(m => m.hp && m.side === side && m.lane === lane && dist(m.position,t.position) <= 800))) &&
    !teammates.some(a => a.hp > 0 && dist(a.position,enemyBase) < 1800);
  order.split = split;`
    : `const split = (role === 'top' || role === 'bot') && tick >= 14400 && !order.convert &&
    !openLane && dist(here,enemyBase) > 3200 &&
    !teammates.some(a => a.hp > 0 && dist(a.position,enemyBase) < 1800);`) : ''}
  ${s16 ? "let baseOpen = !!(openLane && endBase);" : "const baseOpen = !!openLane;"}
  if (baseOpen) lane = openLane;
  else if (${s16 ? 'openLane || ' : 'tick >= 14400 && '}${tactics ? '!split && ' : ''}(order.convert || laneOrder.some(l => destroyedUntil.has(foePrefix+l+'-inner')))) {
    // Keep side waves moving until a siege window opens; once 1 crystal is down, rotate to unbroken-crystal lanes.
    const pool = ${s16 ? "closedLanes.length ? closedLanes : ['mid','bot','top']" : "['mid','bot','top']"};
    lane = pool[0];
    for (const tier of ['inhibitor','inner','outer']) {
      const breach = pool.find(l => destroyedUntil.has(foePrefix+l+'-'+tier));
      if (breach) { lane = breach; break; }
    }
  }
${s16 ? `  if (tick>=12000 && carry && !((baseOpen || order.convert) && dist(here,enemyBase)<3200)) {
    order.laneDuty=tick<24000 && !openLane && !sense.alliedSiegeBuff;
    const carriers=living.filter(a=>['1','3','4'].includes(a.seatId[1]));
    const homeHalf = p => fromHome(p)<=dist(p,enemyBase);
    const fronts={}, counts={}, owners={}, pushed={}, assigned=new Set();
    for (const m of minions) {
      if (m.hp && m.side===side && !homeHalf(m.position)) pushed[m.lane]=true;
      if (!m.hp || m.side!==foe || !homeHalf(m.position) &&
          !(tick<24000 && carriers.some(a=>dist(a.position,m.position)<=2400))) continue;
      const l=m.lane;
      counts[l]=(counts[l] || 0)+1;
      if (!fronts[l] || fromHome(m.position)<fromHome(fronts[l])) fronts[l]=m.position;
    }
    const native=a=>roles[Number(a.seatId[1])-1];
    const assign=(l,a)=>{owners[l]=a.seatId;assigned.add(a.seatId);};
    // Across the river, the approaching collector can bring a third minion into
    // range. Don't reassign that wave to a distant ally on every boundary crossing.
    if (tick<24000) for (const a of carriers) {
      const l=native(a);
      if (counts[l]>=3 && (homeHalf(fronts[l]) || dist(a.position,fronts[l])<=2400)) assign(l,a);
    }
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
    const keepBasePush=baseOpen && (order.deathAdvantage>=1 || sense.alliedSiegeBuff || openLanes.length>=2);
    if (collectedLane && !keepBasePush) { lane=collectedLane; order.collectLane=true; if (collectedLane!==openLane) baseOpen=false; }
    else if (order.laneDuty) lane=role;
  } else collectedLane=undefined;
  order.book=book;
  let respawnWindow=Infinity;
  for (const row of sense.enemyScoreboard || []) {
    const previous=scoreboard.get(row.seatId);
    if (previous && row.deaths>previous.deaths) previous.until=tick+${JSON.stringify(LOL_RESPAWN_BRW_SECONDS.map(seconds=>seconds*20))}[row.level-1];
    if (previous) { previous.deaths=row.deaths; if (previous.until>tick) respawnWindow=Math.min(respawnWindow,previous.until-tick); }
    else scoreboard.set(row.seatId,{deaths:row.deaths,until:0});
  }
  if (order.deathAdvantage>=2 && respawnWindow!==Infinity && h.hp>h.maxHp*.45) {
    const waveNear=t=>minions.some(m=>m.hp && m.side===side && dist(m.position,t.position)<1200);
    const objectives=[...structures.filter(t=>t.side===foe && t.hp && waveNear(t) &&
      (t.kind==='nexus' && openLane && ['gate-1','gate-2'].every(k=>destroyedUntil.has(foePrefix+k)) ||
       t.kind==='inhibitor' && destroyedUntil.has(foePrefix+t.lane+'-inhibitor') || t.tier==='outer')),
      ...monsters.filter(m=>m.hp>0 && (m.kind==='baron' && living.filter(a=>dist(a.position,m.position)<2500).length>=3 || m.homeSide===foe))];
    const priority=t=>t.kind==='nexus'?0:t.kind==='inhibitor'?1:t.kind==='baron'?2:t.kind==='turret'?3:4;
    order.conversion=objectives.filter(t=>gapTo(t)*10/h.stats.moveSpeed+t.hp/Math.max(1,living.filter(a=>dist(a.position,t.position)<2200).reduce((v,a)=>v+a.stats.attackDamage/16,0))<respawnWindow)
      .sort((a,b)=>priority(a)-priority(b)||gapTo(a)-gapTo(b))[0];
    if (order.conversion?.lane) lane=order.conversion.lane;
    if (!order.conversion && !visibleEnemies.some(e=>e.hp && gapTo(e)<1800) && h.gold>1200) order.resetAfterWave=true;
  }
  if (!openLane && tick>=9600 && tick<=21600 && !order.convert && role!=='jungle') {
    const vacant=['bot','top'].find(l=>destroyedUntil.has(foePrefix+l+'-outer') ||
      structures.some(t=>t.id===side+'-'+l+'-outer' && !t.hp));
    if (vacant) {
      const next=monsters.filter(m=>['herald','elemental_dragon','voidgrubs'].includes(m.kind) &&
        (m.hp>0 || m.respawnTicksRemaining!=null)).sort((a,b)=>(a.hp>0?0:a.respawnTicksRemaining)-(b.hp>0?0:b.respawnTicksRemaining))[0];
      if (next) dragonSide=next.kind==='elemental_dragon';
      const target=(dragonSide?['mid','top']:['top','mid']).find(l=>!destroyedUntil.has(foePrefix+l+'-outer'));
      if (target) {
        lane=role==='bot'||role==='support'?target:role===target?'bot':role;
        order.coveredWave=m=>m.lane!==lane;
        order.collectLane=order.farmFirst=false;
      }
    }
  }
  if (!baseOpen && holders.length>=2 && h.baronBuffTicksRemaining>0) {
    const times={};
    const macroApi = safety.macroTactics(ctx);
    for (const l of (closedLanes.length>=2?closedLanes:laneOrder)) {
      const eta=macroApi.waveStatus(l).etaToEnemyTowerTicks;
      if (eta!=null) { times[l]=eta; continue; }
      const target=['outer','inner','inhibitor'].map(t=>foePrefix+l+'-'+t).find(id=>!destroyedUntil.has(id));
      for (const m of minions) if (target && m.hp && m.side===side && m.lane===l)
        times[l]=Math.min(times[l]??Infinity,dist(m.position,sites[target])/${LOL_S16_CONSTANTS.minions.moveSpeedPerTick});
    }
    const waves=laneOrder.filter(l=>l in times).sort((a,b)=>times[a]-times[b]);
    const leadHighGround=waves.length>=1 && destroyedUntil.has(foePrefix+waves[0]+'-inner');
    if (leadHighGround) {
      baronPair=undefined;
      const sideSplit=book.teamfightStyle==='split_1_3_1' && waves.length>=2 && holders.length>=4 &&
        holders.find(a=>a.seatId[1]==='1' || book.seatDirectives?.[a.seatId]?.comboRole==='side_split_flank')?.seatId===h.seatId;
      lane=sideSplit ? waves[1] : waves[0];
      order.split=!!sideSplit; order.collectLane=order.farmFirst=order.baronWait=false;
      order.baronLane=lane;
    } else if (waves.length>=2) {
      const index=holders.findIndex(a=>a.seatId===h.seatId)%2;
      if (!baronPair?.every(l=>l in times)) baronPair=waves.slice(0,2);
      lane=baronPair[index]; order.split=true; order.collectLane=order.farmFirst=false;
      order.baronWait=times[baronPair[1-index]]>times[lane]+30;
      order.baronLane=lane;
    }
  } else baronPair=undefined;
` : ''}  order.lane = lane;
  order.baseOpen = baseOpen;
  const standing=s=>!destroyedUntil.has(foePrefix+s);
  const nextGate=()=>gates.find(standing);
  let stage=baseOpen?nextGate():['outer','inner','inhibitor','crystal'].map(t=>lane+'-'+t).find(standing)${s16?' || nextGate()':''};
  ${tactics ? `if (baseOpen && stage !== 'nexus') {
    // Follow the wave onto the weaker gate, whichever side of the base it reached.
    const gates = turrets.filter(u => u.tier === 'nexus' && minions.some(m =>
      m.hp > 0 && m.side === side && dist(m.position,u.position) <= 800));
    gates.sort((a,b) => a.hp/a.maxHp-b.hp/b.maxHp || gapTo(a)-gapTo(b));
    if (gates.length) stage = gates[0].id.slice(foe.length+1);
  }` : ''}
  const siteId = foePrefix+stage, road = lanes[lane]${s16 ? '' : '.waypoints'};
  order.anchor = sites[siteId] || road[Math.floor(road.length/2)];
  order.structure = structures.find(u => u.id === siteId && u.hp > 0);
  order.pushLane = baseOpen || ${s16 ? 'tick >= 16800 || ' : ''}destroyedUntil.has(foePrefix+lane+'-inner');
  order.siege = order.pushLane && dist(here,order.anchor) < (baseOpen ? 3400 : 2200);
${s16 ? `  safety.towers(ctx,order,turrets,publicTurrets,destroyedUntil,foe);
  const tower=order.tower;
  const towerShelter=(_,pos)=>order.knownTurrets.some(t=>dist(t.position,pos)<=870);` : `  order.tower = tower;`}
  let retreatDistance = Infinity;
  for (const u of structures) {
    if (u.side !== side || u.kind !== 'turret' || !u.hp || u.lane !== lane ||
        fromHome(u.position) > homeDistance + 100) continue;
    if (${s16 ? "u.hp < u.maxHp * 0.15 && visibleEnemies.filter(e => e.hp > 0 && dist(e.position,u.position) <= 900).length >= 2" : 'false'}) continue;
    const d = gapTo(u);
    if (d < retreatDistance) { order.retreat = u.position; retreatDistance = d; }
  }
  // Send the closest living defenders. Escalate to full-team defense when nexus/gate turrets or a wave swarm threaten base.
  ${s16 ? 'order.criticalBase = false;' : ''}
  if (tick >= 9600 && !(order.structure?.kind === 'nexus' && dist(here,order.anchor) < 1050)) {
    const invaders = visibleEnemies.filter(e => e.hp > 0 && fromHome(e.position) <= 2600);
    const baseMinions = minions.filter(m => m.side === foe && m.hp > 0 &&
      (m.kind === 'super' && fromHome(m.position) <= ${s16 ? 3000 : 2800} ||
        m.targetId?.startsWith(side+'-') &&
          (m.targetId.endsWith('-crystal') || m.targetId.endsWith('-inhibitor') || m.targetId.includes('-gate-') || m.targetId.endsWith('-nexus')) ||
        ${s16 ? 'fromHome(m.position) <= 2200' : 'false'}));
    const homeGatesUp = ${s16 ? "structures.some(u => u.side === side && u.tier === 'nexus' && u.hp > u.maxHp * 0.25)" : 'true'};
    const nexusExposedToMinions = ${s16 ? "(baseMinions.some(m => m.targetId?.endsWith('-nexus')) || !homeGatesUp && baseMinions.length >= 2)" : 'false'};
    const criticalBase = ${s16 ? "(invaders.some(e => fromHome(e.position) <= 1800) || invaders.length >= 3 || nexusExposedToMinions && invaders.length >= 1)" : 'false'};
    ${s16 ? `const engaged = baseMinions.find(m => m.targetId===h.id);
    const hitsBase = m => m.targetId?.startsWith(side+'-') && (m.targetId.endsWith('-crystal') || m.targetId.endsWith('-inhibitor') || m.targetId.includes('-gate-') || m.targetId.endsWith('-nexus'));
    const sieger = baseMinions.filter(m => (m.kind === 'super' || m.kind === 'siege') && hitsBase(m))
      .sort((a,b) => Number(b.targetId.endsWith('-nexus'))-Number(a.targetId.endsWith('-nexus')) || gapTo(a)-gapTo(b))[0];
    order.criticalBase = criticalBase;
    const threat = sieger || invaders[0] || baseMinions.find(m => m.targetId===side+'-nexus') || engaged || baseMinions[0];` : 'const threat = invaders[0] || baseMinions[0];'}
    if (threat) {
      const defRank = (p, sid) => { const d = fromHome(p); return d > 4200 && sid[1] === '4' ? d + 3500 : d; };
      const myDefRank = defRank(here, h.seatId);
      const closer = teammates.filter(a => a.hp > 0 && (defRank(a.position, a.seatId) < myDefRank ||
        defRank(a.position, a.seatId) === myDefRank && a.seatId < h.seatId));
      const superCount = ${s16 ? "baseMinions.filter(m => m.kind === 'super').length" : '0'};
      const highGroundEndPush = ${s16 ? 'baseOpen && homeGatesUp && invaders.length === 0 && dist(here, enemyBase) <= 4500 && (1 + teammates.filter(a => a.hp > 0 && dist(a.position, enemyBase) <= 4500).length) >= 3' : 'false'};
      const needed = criticalBase ? 5 : highGroundEndPush ? 0 : invaders.length > 0 ? Math.min(5, Math.max(2, invaders.length + 1)) : ${s16 ? '(nexusExposedToMinions || superCount >= 2 ? 2 : 1)' : '2'};
      if (closer.length < needed${s16 ? ' || engaged' : ''}) order.defense = threat;
      ${s16 ? `if (order.defense && invaders.length>1 && h.hp>h.maxHp*.5 && !invaders.some(e=>gapTo(e)<900)) {
        const mobile=living.filter(a=>a.stats.moveSpeed>=h.stats.moveSpeed && a.stats.attackRange>=350)
          .sort((a,b)=>b.stats.moveSpeed-a.stats.moveSpeed || a.seatId.localeCompare(b.seatId))[0];
        const reinforcement=minions.filter(m=>m.hp && m.side===foe && fromHome(m.position)>2300 &&
          fromHome(m.position)<4600 && !invaders.some(e=>dist(e.position,m.position)<1100)).sort((a,b)=>gapTo(a)-gapTo(b))[0];
        if (mobile?.seatId===h.seatId && reinforcement && gapTo(reinforcement)<1850) order.defense=order.cutWave=reinforcement;
      }` : ''}
    }
  }
  const weak = book.weakSide === lane || directive.laningPosture === 'safe_farm' || directive.laningPosture === 'freeze_near_tower';
  const fog = weak && Object.values(sense.lastSeenEnemies).some(r => r.elapsedTicks < 100);
  const depth = tick < 600 || fog ? ${tactics?.weakDepth ?? 0.36} : 0.5;
  order.staging = road[Math.round((road.length-1) * (side === 'blue' ? depth : 1-depth))];
  ${s16 ? '' : "const lanePhase = role !== 'jungle' && tick < 16800 && !order.defense;"}
  const ownWave = [];
  order.minionAggro = 0;
  let frontDistance = Infinity;
  order.wave = [];
  for (const m of minions) {
    if (!m.hp) continue;
    if (m.side === side) {
${s16 ? '' : `      if (tower && dist(m.position,tower.position) <= 800) order.cover = true;
      if (order.structure?.kind === 'turret' && dist(m.position,order.anchor) <= 800) order.structureCover = true;`}
      if (m.lane !== lane) continue;
      if (${s16 ? "role !== 'jungle'" : 'lanePhase'}) ownWave.push(m);
      const d = dist(m.position,order.anchor);
      if (d < frontDistance) { order.front = m; frontDistance = d; }
    } else {
      if (m.targetId === h.id) order.minionAggro++;
      if (m.lane === lane) order.wave.push(m);
    }
  }
${s16 ? `  const marks=lengths[lane], total=marks[marks.length-1], speed=${LOL_S16_CONSTANTS.minions.moveSpeedPerTick};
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
` : ''}  if (${s16 ? "role !== 'jungle'" : 'lanePhase'} && (order.front || order.wave.length)) {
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
${s16 ? `    const weight = units => units.reduce((v,m) => v + (dist(m.position,clash)>800 ? 0 :
      (m.kind==='siege' || m.kind==='super' ? 3 : m.kind==='ranged' ? 1.5 : 1)*m.hp/m.maxHp),0);
    order.waveAdvantage = weight(ownWave)-weight(order.wave);
    const at=laneProgress(road,marks,clash), progress=side==='blue' ? at : total-at;
    let reinforcement=order.nextWaveEta+progress/speed;
    for (const m of ownWave) {
      if (dist(m.position,clash)<=800 || fromHome(m.position)>=fromHome(clash)) continue;
      const gap=laneProgress(road,marks,m.position)-at;
      reinforcement=Math.min(reinforcement,Math.abs(gap)/speed);
    }
    order.reinforcementEta=Math.ceil(reinforcement);
    const homeHalf = fromHome(clash)<dist(clash,enemyBase);
    if (contact && crashing!==siteId) {
      lastCrashLane=lane; crashUntil=tick+Math.min(600,order.reinforcementEta);
    }
    if (order.wave.some(m=>fromHome(m.position)<=dist(m.position,enemyBase) ||
        dist(m.position,here)<=h.stats.attackRange+180 && dist(m.position,order.anchor)>1100)) crashUntil=tick;
    order.waveCrashed=lastCrashLane===lane && tick<crashUntil;
    const canClear=order.ownWaveCount>0 && order.waveAdvantage>=-1 && nearest<=950;
    const resetWindow=h.hp<h.maxHp*0.62 && h.hp>=h.maxHp*0.30 || h.gold>=1300;
    order.waveState = order.levelRace ? 'EVEN' : order.waveAdvantage < -1 && (homeHalf || order.waveCrashed) ? 'BOUNCE_IN' :
      canClear && (dist(clash,order.anchor)<1800 || resetWindow || order.waveAdvantage>=1 && order.reinforcementEta<=160) ? 'FAST_CRASH' :
      order.waveAdvantage>0 ? 'SLOW_PUSH' : 'EVEN';
    if (dist(here,clash)<=1250) {
` : `    order.waveAdvantage = order.ownWaveCount - order.enemyWaveCount;
    if (dist(here,clash) <= 1250) {
      const ownTower = structures.find(u => u.side === side && u.kind === 'turret' && u.hp && u.lane === lane &&
        dist(clash,u.position) <= 1750);
      order.freeze = ownTower && nearest <= 950 && (directive.laningPosture === 'freeze_near_tower' ||
        directive.laningPosture === 'safe_farm') && !order.wave.some(m => dist(m.position,ownTower.position) <= 800);
      order.crash = order.ownWaveCount >= 3 && order.waveAdvantage >= 2 && stage === lane+'-outer' &&
        dist(clash,order.anchor) <= 1750;
      order.slowPush = !order.crash && order.waveAdvantage > 0 && nearest <= 950;
`}      order.strongSide = order.ownWaveCount > 0 && book.strongSide === lane;
    }
  }
${s16 ? `  crashing=contact ? siteId : undefined;
  if (order.collectLane || order.laneDuty) {
    const enemy=order.wave.reduce((best,m)=>!best || gapTo(m)<gapTo(best) ? m : best,undefined);
    order.collectAt=enemy?.position || order.front?.position || road[Math.floor(road.length/2)];
  }
` : ''}  const c = ctx.comms.activeContract;
  const board = ctx.comms.board || [];
  const activeCount = ctx.comms.activeContracts?.length || (c ? 1 : 0);
  order.boardDanger = activeCount >= 0 && board.some(m => m.operation.kind === 'PING' && (m.operation.pingKind === 'DANGER' || m.operation.pingKind === 'RETREAT') &&
    ctx.tick - m.tick <= 80 && (!m.operation.pos || dist(here, m.operation.pos) <= 1800));
  if (c?.request.kind === 'PROPOSE') {
    const reply = c.responses.find(r => r.seatId === h.seatId);
    const pitCall = c.request.intent === 'CONTEST_DRAGON' || c.request.intent === 'START_BARON';
    if ((c.status === 'LOCKED_CONTRACT' && (c.initiator === h.seatId || reply?.kind === 'ACK')) ||
        (pitCall && (c.status === 'LOCKED_CONTRACT' || c.status === 'PENDING') &&
          c.request.invitedSeats.includes(h.seatId) && reply?.kind !== 'REJECT')) order.request = c.request;
  }
${s16 ? `  const callGap=order.request && dist(here,order.request.rallyPos);
  if (!order.defense && callGap>1800 && (order.farmFirst || order.laneDuty && order.wave.length>=2 && callGap>4500) &&
      !monsters.some(m=>m.id===order.request.targetId && ['baron','elder_dragon'].includes(m.kind))) order.request=undefined;
  if (order.request?.intent==='PUSH_TOWER' && order.request.targetId) {
    const target=turrets.find(t => t.id===order.request.targetId);
    const cover=target && order.siegeCover(target);
    if (target && gapTo(target)<=1800 && target.aggroTargetId!==h.id && (cover || gapTo(target)>980 && order.safeCover(target))) {
      order.pushContractTarget=target;
      order.structure=target; order.structureCover=cover; order.siege=true; order.anchor=target.position;
    }
  }
  for (const e of visibleEnemies) {
    if (!e.hp || gapTo(e)>1550 || e.hp>e.maxHp*.75) continue;
    const turret=turrets.find(t=>dist(t.position,e.position)<=850);
    if (!turret) continue;
    const wave=minions.filter(m=>m.hp && m.side===side && dist(m.position,turret.position)<=850);
    if (wave.length<3 && !wave.some(m=>m.kind==='siege'||m.kind==='super')) continue;
    const team=living.filter(a=>a.hp>a.maxHp*.45 && dist(a.position,e.position)<=1550);
    if (team.length<2 || e.hp>e.maxHp*(team.length>=3?.75:.52) ||
      visibleEnemies.filter(x=>x.hp && dist(x.position,e.position)<=1000).length>=team.length) continue;
    const burst=team.reduce((v,a)=>v+a.stats.attackDamage*2.8+(a.stats.abilityPower||0)*.8+45,0);
    if (e.hp+(e.shield||0)>burst) continue;
    const toughness=a=>a.hp+a.stats.armor*3+(a.stats.attackRange<350?180:0);
    team.sort((a,b)=>toughness(b)-toughness(a) || a.seatId.localeCompare(b.seatId));
    order.diveCandidate={target:e,anchorSeat:team[0].seatId,invitedSeats:team.filter(a=>a.seatId!==h.seatId).map(a=>a.seatId)};
    if (order.request?.intent==='DIVE_TOWER' && order.request.targetId===e.id) {
      order.dive=true; order.diveAnchorSeat=order.request.anchorSeat; order.focus=e;
    }
    break;
  }
  const dragon=monsters.find(m=>m.kind==='elemental_dragon' && m.hp>0 && m.hp<m.maxHp);
  const invitation=c?.request.kind==='PROPOSE' && (c.initiator===h.seatId || c.request.invitedSeats.includes(h.seatId)) && c.request;
  const remoteCall=invitation && ['CONTEST_DRAGON','GANK','CROSS_MAP_SYNC'].includes(invitation.intent) && invitation;
  const tpSlot=h.summoners.findIndex(s=>s.spell==='teleport' && !s.cooldownTicks);
  const anchorsAt=(p,mode)=>tpSlot<0?[]:safety.macroTactics(ctx).scoreTeleportAnchors(p,mode) || [];
  const remote=remoteCall?.rallyPos || dragon?.position;
  let window=remoteCall?Math.max(40,(c.executeTick??c.openedTick+remoteCall.etaTicks)-tick+60):120;
  if (dragon) {
    if (dragonSample && dragonSample.hp>dragon.hp && tick>dragonSample.tick)
      window=Math.min(600,dragon.hp*(tick-dragonSample.tick)/(dragonSample.hp-dragon.hp));
    if (!dragonSample || tick-dragonSample.tick>=16 || dragon.hp>dragonSample.hp) dragonSample={hp:dragon.hp,tick};
  } else dragonSample=undefined;
  if (remote && dist(here,remote)>3200 && !order.defense) {
    const atFight=a=>a.hp && dist(a.position,remote)<1700;
    const enemies=visibleEnemies.filter(atFight).length, friends=teammates.filter(atFight);
    const walk=p=>dist(p,remote)*10/h.stats.moveSpeed;
    let eta=walk(here);
    for (const a of anchorsAt(remote,'front')) if (a.ticksRemaining==null || a.ticksRemaining>65)
      eta=Math.min(eta,60+walk(a.position));
    const ult=h.skills.R, skill=ctx.myHeroSpec.R;
    const arrival=skill.primitives.find(r=>r.id==='P16' && r.effect.kind==='ally_arrival');
    if (arrival && ult.rank && !ult.cooldownTicks && h.mana>=(skill.manaCostByRank[ult.rank-1] || 0)) {
      const ally=friends.find(a=>gapTo(a)<=arrival.range);
      const time=ally && (arrival.castDelayTicks||1)+walk(ally.position);
      if (ally && time<eta) { eta=time; order.globalArrival=ally; }
    }
    if (eta>window || enemies>friends.length+1) {
      const target=[...turrets.filter(t=>t.tier==='outer' && minions.some(m=>m.hp && m.side===side && dist(m.position,t.position)<1000)),
        ...monsters.filter(m=>m.hp>0 && (['herald','voidgrubs'].includes(m.kind)||m.homeSide===foe))]
        .filter(t=>gapTo(t)<=2400 && dist(t.position,remote)>3200 && !visibleEnemies.some(e=>e.hp && dist(e.position,t.position)<1000))
        .sort((a,b)=>gapTo(a)-gapTo(b))[0];
      if (target) { order.crossMapTrade=target; order.request=undefined; }
    }
  }
  if (role==='jungle' && c?.request.intent==='GANK' && c.request.targetId) {
    const deaths=sense.enemyScoreboard?.find(e => e.seatId===c.request.targetId)?.deaths;
    if (gankProposal!==c.proposalId) { gankProposal=c.proposalId; gankDeaths=deaths; }
    if (deaths>gankDeaths) order.request=undefined;
  }
  safety.lane(ctx,order,sites[side+'-'+lane+'-outer']);
  if (!order.crossMapTrade && invitation && tpSlot>=0) {
    const legal=anchorsAt(invitation.rallyPos,'flank').filter(a=>dist(a.position,invitation.rallyPos)<1500 && (tick>=12000 || a.kind==='turret'));
    if (legal.length) {
      order.longGank=false; order.tpCall=true;
      if (c.status==='LOCKED_CONTRACT') {
        order.request=invitation; order.tpSlot=tpSlot;
        const lasting=legal.filter(a=>a.ticksRemaining==null || a.ticksRemaining>80);
        order.tpAnchor=lasting.find(a=>a.kind==='ward' && a.behindEnemy) || lasting[0];
      }
    }
  }
  order.laneAction = () => safety.laneAction(ctx,order);
` : ''}  order.atPit = pits.some(p => dist(here,p) <= 1800);
  // Local numbers include this seat, so one ally and two enemies is an even 2v2.
  order.alliesNear = 1 + teammates.filter(a => a.hp > 0 && gapTo(a) <= 1350).length;
  order.enemiesNear = visibleEnemies.filter(e => e.hp > 0 && gapTo(e) <= 1350).length;
  order.enemies = [];
  if (visibleEnemies.length) {
    let best = Infinity;
    for (const e of visibleEnemies) {
      ${tactics ? `const previous = health.get(e.id);
      if (previous && e.hp - previous > 0.12 * e.maxHp) scoutedCounter = 'anti_heal';
      else if (!scoutedCounter && e.maxHp > h.maxHp * 1.15) scoutedCounter = 'penetration';
      health.set(e.id,e.hp);` : ''}
      const d = gapTo(e);
      if (d > 1500 || !e.hp) continue;
      order.enemies.push(e);
      if (d <= 1050) order.threatened = true;
      if (d > ${s16 ? "(e.id === previousFocus ? 1420 : 1280)" : 1250}) continue;
      ${tactics ? `// Healthy defenders in their fountain heal faster than a siege can trade into them.
      if (dist(e.position,enemyBase) <= (h.lolRules ? fountains[foe].radius / 4 : fountains[foe].radius) && e.hp > Math.max(260,h.maxHp*0.22)) continue;` : ''}
      const underTower = (order.knownTurrets || turrets).some(t => dist(t.position,e.position) <= 850);
      const dive = ${s16 ? "order.dive && order.request?.targetId===e.id" : `underTower && (order.canDive ? order.canDive(e.position) : order.cover) && order.request?.intent === 'DIVE_TOWER' &&
        order.alliesNear >= 3 && h.hp > h.maxHp*0.65 && e.hp < e.maxHp*0.22`};
      if (underTower && !dive) continue;
      const score = ${tactics ? `e.hp + e.shield + d*0.16 - (order.alliesNear >= order.enemiesNear ? (e.bountyGold || 0)*0.4 : 0) - (order.request?.targetId === e.id ? 1000 : 0)` : 'd'}${s16 ? ' - (e.id === previousFocus ? 140 : 0) - (sense.intel?.enemyCasts?.[e.seatId]?.some(c => c.spell === "flash" && tick - c.tick < 5400) ? 120 : 0)' : ''};
      if (score < best) { order.focus = e; order.dive = dive; best = score; }
    }
  }
${s16 ? `  if (!order.focus && previousFocusSeat && !visibleEnemies.some(e => e.seatId === previousFocusSeat)) {
    const seen = sense.lastSeenEnemies[previousFocusSeat];
    if (seen && seen.elapsedTicks <= 14 && gapTo(seen) <= 1150 &&
        !order.knownTurrets.some(t => dist(t.position,seen.position) <= 850)) order.bushChase = seen.position;
  }
  if (order.focus) previousFocusSeat = order.focus.seatId;
  else if (!order.bushChase) previousFocusSeat = undefined;
  previousFocus = order.focus?.id;
` : ''}  const rival = order.focus;
  order.spikeLead = rival && (h.level === 2 || h.level === 3 || h.level === 6) && h.level > rival.level;
  ${tactics ? `order.scoutedCounter = scoutedCounter;
  if (h.lolRules && role === 'jungle' && order.request?.intent === 'GANK')
    order.guardedGankRally = towerShelter(foe,order.request.rallyPos);
  // Keep the current focus during a local multi-champion fight. The combat controller already handles it.
  if (h.lolRules && role === 'jungle' && !order.defense && !(order.focus && order.enemiesNear >= 2${s16 ? " && (order.request?.intent !== 'GANK' || gapTo(order.focus) <= Math.max(h.stats.attackRange,order.focus.attackRange || 550)+110)" : ''}) && h.hp >= h.maxHp*0.45) {
    let best = Infinity;
    for (const e of visibleEnemies) {
      if (!e.hp) continue;
      const d = gapTo(e);
      const invited = order.request?.intent === 'GANK' && order.request.targetId === e.id;
      if (d > (invited ? 4200 : 3600) || towerShelter(foe,e.position)) continue;
      const allies = teammates.filter(a => a.hp > a.maxHp*0.25 && dist(a.position,e.position) <= 1100);
      const fighting = allies.some(a => dist(a.position,e.position) <= a.stats.attackRange+300 &&
        (a.attackWindupTicks || a.attackCooldownTicks || a.hp < a.maxHp*0.80));
      const localFight = d <= 1600 && (e.hp < e.maxHp*0.45 || fighting);
      if (order.siege && !localFight && !invited) continue;
      const pushed = fromHome(e.position) < dist(e.position,enemyBase);
      if (!invited && !localFight && !(h.level >= 4 && allies.length && (e.hp < e.maxHp*0.80 || pushed${s16 ? ' && (d<=1900 || fighting)' : ''}))) continue;
      const defenders = visibleEnemies.filter(other => other.hp > 0 && dist(other.position,e.position) <= 950).length;
      if (defenders > allies.length+1 || e.level > h.level+1 && defenders >= allies.length+1 && e.hp > e.maxHp*0.45) continue;
      const score = d + 500*e.hp/e.maxHp - (invited ? 4200 : 0);
      if (score < best) { best = score; order.reinforce = e; }
    }
  } else if (!(h.lolRules && role === 'jungle') && !order.focus && !order.defense && !order.siege && tick >= 3000 && h.hp >= h.maxHp*0.5 &&
      (role === 'jungle' || role === 'support' || order.request?.intent === 'GANK')) {
    order.reinforce = visibleEnemies.find(e => e.hp > 0 && gapTo(e) <= 2800 &&
      (order.request?.targetId === e.id || e.hp < e.maxHp*0.7) &&
      teammates.some(a => a.hp > 0 && dist(a.position,e.position) <= 850) &&
      !turrets.some(t => dist(t.position,e.position) <= 850));
  }` : ''}
  return order;
};
module.exports.reset = () => { ${s16 ? 'previousFocus = previousFocusSeat = gankProposal = gankDeaths = collectedLane = lastCrashLane = crashUntil = crashing = undefined; scoreboard.clear(); dragonSample=baronPair=dragonSide=undefined; safety.reset(); ' : ''}destroyedUntil.clear(); ${tactics ? 'health.clear(); scoutedCounter = undefined;' : ''} };`;

const jungle = (lolRules = false) => `${lolRules ? 'const {max, min} = Math;\n' : ''}const revisit = new Map();
const clearedHome = new Set();
const spawns = { elemental_dragon:6000, voidgrubs:${lolRules ? LOL_S16_CONSTANTS.monsters.voidgrubs.spawnTick : 6000}, herald:${lolRules ? LOL_S16_CONSTANTS.monsters.herald.spawnTick : 9600}, baron:24000, scuttle:2400 };
const pit = { elemental_dragon:'dragon', elder_dragon:'dragon', voidgrubs:'baron', herald:'baron', baron:'baron' };
const homes=Object.fromEntries(${JSON.stringify([
  ...RIFT_MAP_SPEC.camps.map(c=>[c.id,c.position.x,c.position.y]),
  ...(lolRules ? RIFT_MAP_SPEC.pits.baron.voidgrubs.map(g=>[g.id,g.position.x,g.position.y]) :
    RIFT_MAP_SPEC.scuttles.map(g=>[g.id,g.waypoints[0]!.x,g.waypoints[0]!.y])),
])}.map(([id,x,y])=>[id,{x,y}]));
const pitCenters = ${JSON.stringify({ dragon: RIFT_MAP_SPEC.pits.dragon.center, baron: RIFT_MAP_SPEC.pits.baron.center })};
const home = m => ${lolRules ? "m.kind === 'scuttle' ? m.position : " : ''}homes[m.id] || pitCenters[pit[m.kind]] || m.position;
${lolRules ? `let soloDragon, failedDragon;
let lastInvade, previousCs, scoutSide, scoutUntil;

const groveReadyAt = new Map();
function reachableInvade(ctx,m,dist,limit) {
  if (dist(ctx.self.position,m.position)<=min(550,ctx.self.stats.attackRange+68) &&
      dist(ctx.self.position,home(m))<=550) return true;
  let from=ctx.self.position,walk=0;
  const path=ctx.nav.findPath(from,m.position);
  for (const to of path) { walk+=dist(from,to); from=to; }
  return path.length && walk<=limit;
}
function deferSoloDragon(ctx,order,m) {
  const h=ctx.self, homeGap=p=>order.dist(p,home(m));
  const supported=ctx.allies.some(a=>a.hp>a.maxHp*0.35 && homeGap(a.position)<=1400);
  const contested=ctx.sense.visibleEnemies.some(e=>e.hp>0 && homeGap(e.position)<=1300);
  if (m.hp===0 || failedDragon && (failedDragon.level!==h.level || failedDragon.ad<h.stats.attackDamage ||
      failedDragon.ap<h.stats.abilityPower || failedDragon.armor<h.stats.armor || failedDragon.mr<h.stats.magicResist)) failedDragon=undefined;
  if (supported || contested || !m.hp || order.dist(h.position,m.position)>550) soloDragon=undefined;
  else if (!soloDragon && m.hp===m.maxHp) soloDragon={hp:h.hp,dragonHp:m.hp};
  if (!failedDragon || supported || contested || m.hp===0) return false;
  const smite=h.smiteDamage || 490+28*h.level;
  const dragonHp=m.hp ?? failedDragon.maxHp;
  if (dragonHp<=max(smite*2,failedDragon.maxHp*0.28)) return false;
  const healing=h.inventory.reduce((sum,i)=>sum+(i && (i.itemId==='health_potion' || i.itemId==='refillable_potion')
    ? (ctx.shop.getItem(i.itemId).active?.heal || 0)*(i.itemId==='refillable_potion' ? h.refillableCharges || 0 : 1) : 0),0);
  return (dragonHp-smite)*failedDragon.healthCost>(h.hp+h.shield+healing)*failedDragon.damage;
}
` : ''}module.exports = (ctx, order) => {
  const {self:h, tick:t, sense, allies:teammates}=ctx;
  const {role, side, dist, structure, book, pitInvitation, farmFirst, threatened, wave, baseOpen, pushContractTarget, siege, request}=order;
  const jungler=role==='jungle', gapTo=unit=>dist(h.position,unit.position);
  const {monsters,visibleEnemies,voidgrubs}=sense;
  let best, score = Infinity;${lolRules ? `
  if (t >= 600 && t < 6000 && jungler) {
    for (const m of monsters) if (m.homeSide === side && m.hp === 0) clearedHome.add(m.id);
  }
  order.firstClear = jungler && t < 6000 && clearedHome.size < 6;
  const plan=book?.jungleOpeningPlan, trade=book?.earlyObjectiveTrade;
  const strong=book?.strongSide, weak=book?.weakSide;
  const flank=p=>dist(p,pitCenters.baron)<dist(p,pitCenters.dragon)?'top':'bot';
  const row=sense.enemyScoreboard?.find(a=>a.seatId[1]==='2');
  const seen=row && sense.lastSeenEnemies[row.seatId];
  if (seen && (seen.elapsedTicks<30 || seen.elapsedTicks<260 && previousCs!=null && [2,4].includes(row.cs-previousCs))) {
    scoutSide=flank(seen.position); scoutUntil=t+Math.max(30,220-seen.elapsedTicks);
  }
  previousCs=row?.cs;
  const coverLane=plan==='cover_weak_side_dive'?weak:strong;
  const cover=jungler && !request && t<9000 && plan && h.level>=3 &&
    (plan==='level3_gank_strong_side' || scoutUntil>t && scoutSide===coverLane);
  if (cover) {
    const laner=teammates.find(a=>a.hp && ['','top','','mid','bot','bot'][Number(a.seatId[1])]===coverLane);
    const pushed=laner && dist(laner.position,order.fountain)>dist(pitCenters.dragon,order.fountain)*.90;
    const e=laner && visibleEnemies.find(e=>e.hp && dist(e.position,laner.position)<1400 && order.canDive(e.position));
    if (e) order.reinforce=e;
    else if (laner && (pushed || plan==='cover_weak_side_dive') && seen && dist(seen.position,laner.position)<2400 && gapTo(laner)<3600)
      order.countergank=laner.position;
  }
  const weakest = monsters.reduce((a,m) => m.kind === 'voidgrubs' && m.hp > 0 &&
    (!a || m.hp < a.hp || m.hp === a.hp && m.id < a.id) ? m : a, undefined);
  const grubCall = request?.targetId && monsters.some(m => m.id === request.targetId && m.kind === 'voidgrubs');` : ''}
  for (const m of monsters) {
    const {kind,position,homeSide,hp,maxHp}=m, objective=pit[kind], d=gapTo(m), atHome=homeSide===side;
    const fighting=hp>0 && hp<maxHp, nearby=(u,r)=>dist(u.position,position)<=r;
    const alliedJungle=()=>teammates.some(a=>a.hp && a.seatId[1]==='2' && nearby(a,1800));
    ${lolRules ? `if (objective && t<18000 && !request) {
      if (trade==='steal_one_grub_and_disengage' && kind==='voidgrubs' && voidgrubs?.[side]>=1) continue;
      const yieldPit=trade==='concede_early_pits_for_plates' || trade==='trade_grubs_for_dragon' && kind==='voidgrubs' ||
        trade==='trade_dragon_for_grubs' && kind==='elemental_dragon';
      if (yieldPit && !(hp>0 && d<=550 && !visibleEnemies.some(e=>e.hp && nearby(e,1300)))) continue;
    }
    if (h.groveInteractionRange && hp !== null) {
      if (m.groveReadyInTicks > 0) groveReadyAt.set(m.id,t+m.groveReadyInTicks);
      else groveReadyAt.delete(m.id);
    }
    let carryCamp = !objective && (role === 'top' || role === 'mid' || role === 'bot') &&
      t >= 16800 && !order.defense && !farmFirst && h.hp >= h.maxHp * 0.55 &&
      !wave.some(w => gapTo(w) <= 1350) &&
      hp > 0 && d <= 1350 &&
      !alliedJungle() &&
      order.canDive(position) && order.safeFarmPath(position,55) && reachableInvade(ctx,m,dist,1350);
    if (carryCamp && structure?.kind==='turret' && structure.hp>0 && !pushContractTarget && !baseOpen) {
      const stand=order.siegeFarmStand(structure);
      if (stand && dist(h.position,stand)<=max(0,d-min(550,h.stats.attackRange+68))) {
        order.farmSiegeStand=stand;
        carryCamp=false;
      }
    } else if (carryCamp && siege && (structure || pushContractTarget || baseOpen ||
        !order.safeLanding(position) || order.front && dist(order.front.position,order.anchor)<=850)) carryCamp=false;
    if (!objective && !jungler && !carryCamp) continue;
    if (kind==='elemental_dragon' && jungler && deferSoloDragon(ctx,order,m)) {
      if (request?.intent==='CONTEST_DRAGON' && (!request.targetId || request.targetId===m.id)) order.deferredDragonCall=true;
      continue;
    }` : `if (!objective && !jungler) continue;`}
    ${lolRules ? `const active=objective && fighting, pitGap=objective && dist(h.position,home(m));
    if (active && pitGap <= 1300) order.activePit = true;
    ` : ''}if (order.lanePhase && m.id !== pitInvitation) continue;
    ${lolRules ? `const pubEpic = objective && ctx.sense.public?.epics?.find(ep => ep.kind === kind);
    const campIntel = !objective && ctx.sense.intel?.camps?.[m.id];
    if (pubEpic?.status === 'retired') continue;
    if (hp > 0) {
      revisit.delete(m.id);
    } else if (campIntel?.state === 'empty' && m.respawnTicksRemaining == null) {
      const estimate = campIntel.firstSeenEmptyTick + (kind.endsWith('buff') ? 3000 : kind === 'scuttle' ? 1800 : 1200);
      // Keep the last visible miss through fog. Recheck in 30s if the estimate was stale.
      revisit.set(m.id, max(estimate, hp === 0 ? t + 600 : revisit.get(m.id) || 0));
    } else if (hp === 0) {
      if (m.respawnTicksRemaining !== null) revisit.set(m.id, t + m.respawnTicksRemaining);
      else if (pubEpic && pubEpic.respawnTick !== undefined) revisit.set(m.id, pubEpic.respawnTick);
      else if (pubEpic) continue;
      else revisit.set(m.id, Infinity);
    } else if (pubEpic) {
      if (pubEpic.status === 'alive') revisit.delete(m.id);
      else if (pubEpic.respawnTick !== undefined) revisit.set(m.id, pubEpic.respawnTick);
      else if (pubEpic.status === 'not_spawned') continue;
    } else if (campIntel) {
      if (campIntel.state === 'respawning') revisit.set(m.id, campIntel.respawnTick);
      else if ((revisit.get(m.id) || 0) <= t) revisit.delete(m.id);
    }` : `if (hp === 0) revisit.set(m.id, m.respawnTicksRemaining === null ? Infinity : t + m.respawnTicksRemaining);
    if (hp > 0) revisit.delete(m.id);`}
    ${lolRules ? `if (kind === 'voidgrubs' && (t >= ${LOL_S16_CONSTANTS.monsters.voidgrubs.combatRetireTick} ||
        (t >= ${LOL_S16_CONSTANTS.monsters.voidgrubs.retireTick} && !(hp > 0)) || weakest && m.id !== weakest.id ||
        (voidgrubs?.blue || 0) + (voidgrubs?.red || 0) >= 3)) continue;`
      : "if (kind === 'voidgrubs' && t >= 9600 && !(hp > 0)) continue;"}
    if (kind === 'herald' && t >= 24000 || kind === 'elder_dragon' && hp == null && !revisit.has(m.id)) continue;
    ${lolRules ? '' : "if (h.lolRules && t >= 600 && atHome && hp === 0) clearedHome.add(m.id);"}
    const spawn = spawns[kind] || 600;
    const arrival = ${lolRules ? '(!objective && atHome ? Math.max(60,Math.min(270,d*10/h.stats.moveSpeed+25)) : 60)' : 'objective && order.rotateForPit ? 180 : 60'};
    if (!(hp > 0) && Math.max(spawn,revisit.get(m.id) || 0) > t + arrival) continue;
    if (hp === 0 && !objective && t >= spawn${lolRules ? ' && (!atHome || m.respawnTicksRemaining == null)' : ''}) continue;
    const invited = objective && request && (request.targetId ? request.targetId === m.id${lolRules ? " || grubCall && kind === 'voidgrubs'" : ''} :
      objective === 'dragon' ? request.intent === 'CONTEST_DRAGON' : request.intent === 'START_BARON');
    ${lolRules ? `const major=kind==='baron' || kind==='elder_dragon';
    if (objective && !major && (farmFirst && pitGap>1800 || order.laneDuty && wave.length>=2 && pitGap>4500)) continue;
    const takeover = active && pitGap <= 4000 &&
      teammates.some(a => a.hp > 0 && dist(a.position,home(m)) <= 1400);
    if (objective && !jungler && !invited && pitInvitation!==m.id &&
        (!takeover || order.collectLane && !major && pitGap>(farmFirst?1800:1500))) continue;` :
    `if (!invited && !jungler && (t < 12000 || !(role === 'mid' ||
        (objective === 'dragon' ? role === 'bot' || role === 'support' : role === 'top')))) continue;`}

    ${lolRules ? `const invadeRange=jungler && scoutUntil>t && scoutSide!==flank(position) && hp>0 ? 3200 : !objective && !atHome && d<=2450 && t>=16800 &&
      teammates.some(a=>a.hp>a.maxHp*0.4 && nearby(a,900)) ? 2450 : 1500;
    if (!objective && jungler && order.pushLane && threatened && order.focus && d > h.stats.attackRange+68) {
      const threatGap=gapTo(order.focus);
      if (d>threatGap && wave.some(w => gapTo(w)<threatGap && order.safeLanding(w.position))) continue;
    }
    ` : ''}if (jungler && fighting && d <= Math.max(650,h.stats.attackRange+68) &&
        dist(h.position,home(m)) <= ${lolRules ? "(kind === 'baron' ? 955 : kind === 'voidgrubs' ? 700 : 650)" : 650}) order.clearingCamp = true;
    if (h.lolRules && jungler && !invited && (kind === 'baron' || kind === 'elder_dragon' || kind === 'herald') &&
        (hp == null || hp > maxHp*0.65) && !teammates.some(a => a.hp > a.maxHp*0.35 && nearby(a,2000))) continue;
    const rotate = ${lolRules ? 'active && (invited || takeover || pitInvitation === m.id)' : 'objective && order.rotateForPit'} && (jungler || d <= 4000);
    if ((siege${lolRules ? ' && !carryCamp' : ''} || baseOpen && t >= 16800) && !invited && !rotate ${lolRules ? '&& !takeover && !(jungler && !objective && d<=1450 && hp>0 && !order.structureCover && !pushContractTarget && !threatened) ' : ''}&& !(objective && d <= 1100 && hp > 0)) continue;
    if (!jungler${lolRules ? ' && !carryCamp' : ''}) {
      if (!invited${lolRules ? ' && !takeover && pitInvitation !== m.id' : ''}) {
        if (d > 4000) continue;
        if (!alliedJungle()) continue;
      }
    } else if (!objective && ${lolRules ? `jungler && (!atHome && kind !== 'scuttle' && !((hp > 0 || hp == null && m.id===lastInvade) && d <= invadeRange && !threatened && !order.firstClear &&
      !visibleEnemies.some(e => e.hp > 0 && nearby(e,1050)) && reachableInvade(ctx,m,dist,invadeRange)))` : `(t >= 21600 || !atHome && kind !== 'scuttle')`}) continue;
    ${lolRules ? '' : `if ((kind === 'baron' || kind === 'elder_dragon') && hp > maxHp*0.65 &&
        (order.enemiesNear >= 2 || sense.deadEnemies === 0 && order.enemies.length >= 2)) {
      if (d <= 1600 || invited) order.contestedPit = true;
      continue;
    }`}
    const clearing = !objective && fighting && d <= h.stats.attackRange + 180;
    const firstRotation = h.lolRules && t < 6000 && atHome && !clearedHome.has(m.id);
    ${lolRules ? `const readyAt = groveReadyAt.get(m.id);
    const respawn=hp>0 ? 0 : max(0,(revisit.get(m.id)||0)-t);
    const friends=objective && teammates.some(a=>a.hp>a.maxHp*0.35 && nearby(a,1400));
    const engaged=objective && (active || visibleEnemies.some(e=>e.hp>0 && nearby(e,1300)));
    const wait = readyAt > t ? Math.min(readyAt-t,h.summoners.find(s => s.spell === 'smite')?.cooldownTicks ?? Infinity) : 0;
    ` : ''}const weight = ${lolRules ? "Math.max(d,Math.max(respawn,wait)*h.stats.moveSpeed/10) - (firstRotation && plan && flank(position)===(clearedHome.size<3 && plan==='full_clear_to_strong_side'?weak:strong)?1450:0) - (homeSide && !atHome && scoutUntil>t && scoutSide!==flank(position)?2400:0)" : 'd'} - (firstRotation ? 2200 : 0) - (clearing ? 1000 : 0) - (invited ? 20000 : objective ? ${lolRules ? '(engaged || friends ? kind==="baron" && friends ? 18500 : 16000 : hp>0 ? 2400 : 750)' : '16000'} : kind.endsWith('buff') ? 400 : 0);
    if (weight < score) { best = m; score = weight; }
  }
  if (!best && jungler && t < 600)
    best = ${lolRules ? "(plan && monsters.find(m=>m.kind.endsWith('buff') && m.homeSide===side && flank(m.position)===(plan==='full_clear_to_strong_side'?weak:strong))) || " : ''}monsters.find(m => m.kind === 'blue_buff' && m.homeSide === side);
  ${lolRules ? '' : "order.firstClear = h.lolRules && jungler && t < 6000 && clearedHome.size < 6;"}
  order.epic = best && pit[best.kind];
  ${lolRules ? `if (order.epic && best.hp > 0) {
    const center = home(best), distance = p => dist(p,center);
    const allies = teammates.filter(a => a.hp > 0 && distance(a.position) <= 1400);
    const local = distance(h.position) <= 1600;
    const fighting = (a,e) => dist(a.position,e.position) <= max(a.stats.attackRange,e.attackRange || 550)+100;
    const threats = sense.visibleEnemies.filter(e => e.hp > 0 &&
      (distance(e.position) <= 1300 || gapTo(e) <= 1180 && (fighting(h,e) || allies.some(a=>fighting(a,e)))) &&
      !(order.knownTurrets || []).some(t => dist(t.position,e.position) <= 850));
    const enemiesAtPit = threats.filter(e => distance(e.position) <= (e.attackRange || 550)+100);
    const enemyClear = best.hp < best.maxHp && enemiesAtPit.length && distance(h.position) > h.stats.attackRange+100 &&
      !allies.some(a => distance(a.position) <= a.stats.attackRange+100);
    const close = threats.filter(e => distance(e.position) <= 750).length;
    const smite = h.smiteDamage || 490+28*h.level;
    const major = best.kind === 'baron' || best.kind === 'elder_dragon';
    const low = best.hp <= max(best.maxHp*(major ? 0.25 : 0.28),smite*(major ? 2.5 : 2));
    const steal = local && low && (enemyClear || close && !allies.length) && jungler &&
      h.summoners.some(s => s.spell === 'smite' && !s.cooldownTicks);
    if (local && (best.hp < best.maxHp || threats.length)) {
      if (steal) order.pitMode = 'steal';
      else if (low && allies.length+1 >= close) order.pitMode = 'burn';
      else if (threats.length && (enemyClear || threats.length >= 2 || threats.length >= allies.length+1 || close && !allies.length)) {
        order.pitMode = 'peel'; order.contestedPit = true;
        const priority = e => (e.seatId?.[1] === '2' ? -100000 : 0) + e.hp + (e.shield || 0);
        order.focus = threats.reduce((a,e) => priority(e) < priority(a) ? e : a);
      } else order.pitMode = 'burn';
    }
  }\n  lastInvade=best && !pit[best.kind] && best.homeSide !== side ? best.id : undefined;\n  ` : ''}return best;
};
module.exports.home = home;${lolRules ? `
module.exports.spawns=spawns;
module.exports.pits=pit;
module.exports.abandonDragon = (h,m) => {
  if (!soloDragon || m?.kind!=='elemental_dragon' || !(m.hp>0 && m.hp<soloDragon.dragonHp && h.hp<soloDragon.hp)) return;
  failedDragon={level:h.level,ad:h.stats.attackDamage,ap:h.stats.abilityPower,armor:h.stats.armor,mr:h.stats.magicResist,
    maxHp:m.maxHp,healthCost:soloDragon.hp-h.hp,damage:soloDragon.dragonHp-m.hp};
  soloDragon=undefined;
};` : ''}
module.exports.reset = () => { revisit.clear(); clearedHome.clear();${lolRules ? ' groveReadyAt.clear(); previousCs=scoutSide=scoutUntil=soloDragon=failedDragon=lastInvade=undefined;' : ''} };`;

const builds = {
  meleeSupport: ['mercury_treads', 'locket', 'redemption', 'thornmail', 'force_of_nature', 'gargoyle_plate'],
  rangedSupport: ['lucidity_boots', 'redemption', 'locket', 'ardent_censer', 'chemtech_putrifier', 'rylai_scepter'],
  mage: ['luden_echo', 'sorcerer_shoes', 'zhonya_hourglass', 'deathcap', 'void_staff', 'liandry_mask'],
  apFighter: ['riftmaker', 'sorcerer_shoes', 'lich_bane', 'zhonya_hourglass', 'deathcap', 'void_staff'],
  tank: ['sunfire_aegis', 'plated_steelcaps', 'thornmail', 'force_of_nature', 'randuin_omen', 'gargoyle_plate'],
  marksman: ['ruined_blade', 'berserker_greaves', 'infinity_edge', 'lord_dominiks_regards', 'bloodthirster', 'guardian_angel'],
  assassin: ['ghostblade', 'lucidity_boots', 'axiom_arc', 'serylda_grudge', 'edge_of_night', 'guardian_angel'],
  fighter: ['trinity_force', 'plated_steelcaps', 'black_cleaver', 'sterak_gage', 'death_dance', 'guardian_angel'],
};
const shop = (pro: boolean, lolRules = false) => `const builds = ${JSON.stringify(builds)};
${lolRules ? "const roleHints = require('./roles');\nlet rosterSelf, enemySuppression, facedSuppression;\n" : ''}let archetype, starter, build, nextCombine = Infinity, fullyBuilt = false;
const catalog = new Map();
function item(ctx, id) {
  if (!catalog.has(id)) {
    const spec = ctx.shop.getItem(id);
    catalog.set(id,{tier:spec.tier,gold:spec.gold,recipe:spec.recipe});
  }
  return catalog.get(id);
}
${lolRules ? `function skillDamages(p) {
  return [p.damage, p.openingDamage, p.bonusDamage, p.wallDamage, p.effect?.damage, ...(p.stages?.map(s => s.damage) || [])];
}
function scalesWith(p,keys,rankOnly) {
  return skillDamages(p).some(d => d && (keys.some(key => d[key]>0 || d[key+'ByRank']?.some(v=>v>0)) ||
    rankOnly && d[rankOnly]?.some(v=>v>0)));
}
const hasAdScaling=p=>scalesWith(p,['attackDamageBps','bonusAttackDamageBps'],'lethalityBpsByRank');
const hasTankScaling=p=>scalesWith(p,['armorBps','bonusArmorBps','maxHealthBps','bonusHealthBps']);
function kitProfile(kit) {
  let phys = 0, mag = 0, apSum = 0;
  for (const p of kit) for (const d of skillDamages(p)) {
    if (!d) continue;
    const apBps = Math.max(d.abilityPowerBps || 0, ...(d.abilityPowerBpsByRank || [0]));
    apSum += apBps;
    if (!(d.base > 0) && !(d.attackDamageBps > 0) && !(d.bonusAttackDamageBps > 0) && !(apBps > 0) && !d.baseByRank?.some(v => v > 0)) continue;
    if (d.type === 'physical') phys++;
    else if (d.type === 'magic') mag++;
  }
  return { phys, mag, apSum };
}` : ''}
function classify(ctx, role) {
  const range = ctx.self.stats.attackRange;
  const kit = ['Q','W','E','R'].flatMap(k => ctx.myHeroSpec[k].primitives);
  const ad = ${lolRules ? 'kit.some(hasAdScaling) || ctx.self.resourceType === "fury" || ctx.self.resourceType === "ammo"' : 'kit.some(p => p.damage && p.damage.attackDamageBps > 0)'};
  ${lolRules ? `const { phys, mag, apSum } = kitProfile(kit), ap = apSum >= 4000, cls = rosterSelf?.class, hint = roleHints?.[ctx.self.championId];
  const lethality = kit.some(p => skillDamages(p).some(d => d && d.lethalityBpsByRank?.some(v => v > 0)));
  const apAssassin = (!ad && ap) || (ap && mag > phys);
  const apBruiser = (!ad && ap && ctx.self.championId !== 'nasus') || ctx.self.championId === 'mordekaiser';
  if (lethality && range < 350) archetype = 'assassin';
  else if (role === 'support') archetype = range < 350 || cls === 'Tank' || hint === 'hook_engage' ? 'meleeSupport' : 'rangedSupport';
  else if (cls === 'Tank' || (!cls && (hint === 'hook_engage' || kit.some(hasTankScaling)))) archetype = hint === 'control_orb' ? 'apFighter' : 'tank';
  else if (cls === 'Mage' || (!cls && (hint === 'artillery_mage' || hint === 'control_orb'))) archetype = range < 350 ? 'apFighter' : 'mage';
  else if (cls === 'Marksman' || (!cls && (hint === 'hyper_adc' || hint === 'poke_adc'))) archetype = !ad && ap ? 'mage' : 'marksman';
  else if (cls === 'Assassin' || (!cls && hint === 'assassin_shadow')) archetype = apAssassin ? (range < 350 ? 'apFighter' : 'mage') : 'assassin';
  else if (cls === 'Fighter' || (!cls && (hint === 'juggernaut' || hint === 'diver' || hint === 'skirmisher_wind'))) archetype = apBruiser ? 'apFighter' : 'fighter';
  else if (!ad) archetype = range < 350 ? (ap && !kit.some(hasTankScaling) ? 'apFighter' : 'tank') : 'mage';
  else if (range >= 400) archetype = 'marksman';
  else archetype = 'fighter';
  starter = role === 'support' || archetype === 'tank' ? 'ruby_crystal' : (archetype === 'mage' || archetype === 'apFighter') ? 'amp_tome' : 'long_sword';` : `if (role === 'support') archetype = range < 350 ? 'meleeSupport' : 'rangedSupport';
  else if (!ad) archetype = range < 350 ? "tank" : 'mage';
  else if (range >= 400) archetype = 'marksman';
  else archetype = kit.some(p => p.id === 'P14' || p.id === 'P15') ? 'assassin' : 'fighter';
  starter = role === 'support' ? 'ruby_crystal' : ad ? 'long_sword' : range < 350 ? 'ruby_crystal' : 'amp_tome';`}
  build = builds[archetype];${lolRules ? "\n  if (role === 'support' && archetype === 'assassin') build = ['umbral_glaive',...build.slice(1)];" : ''}
}
${pro ? `const pen = {marksman:'lord_dominiks_regards', assassin:'serylda_grudge', fighter:'black_cleaver'};
let appliedCounter;
function counterItem(stat) {
  const support = archetype.endsWith('Support'), physical = pen[archetype], apCarry = archetype === 'mage' || archetype === 'apFighter';
  if (stat === 'qss_tenacity') return ${lolRules ? "enemySuppression || facedSuppression ? physical ? 'mercurial_scimitar' : 'quicksilver_sash' : 'mercury_treads'" : "'mercury_treads'"};
  if (stat === 'armor_pen' || stat === 'penetration' && physical) return physical;
  if (stat === 'magic_pen' || stat === 'penetration') return apCarry ? 'void_staff' : undefined;
  if (stat === 'anti_heal') {
    if (archetype === 'marksman' || archetype === 'assassin') return 'mortal_reminder';
    if (archetype === 'fighter' || archetype === 'tank') return 'thornmail';
    if (apCarry || support) return ${lolRules ? "apCarry ? 'morellonomicon' : 'chemtech_putrifier'" : "'chemtech_putrifier'"};
  }
  if (stat === 'zhonya_rush') return physical ? 'guardian_angel' : support || apCarry ? 'zhonya_hourglass' : undefined;
  ${lolRules ? `if (stat === 'anti_shield') return archetype === 'assassin' ? 'serpents_fang' : undefined;
  if (stat === 'armor_defense') return archetype === 'tank' || archetype === 'meleeSupport' ? 'randuin_omen' : archetype === 'fighter' ? 'death_dance' : apCarry ? 'zhonya_hourglass' : undefined;
  if (stat === 'mr_defense') return archetype === 'tank' || archetype === 'meleeSupport' ? 'kaenic_rookern' : physical ? 'maw_of_malmortius' : apCarry ? 'banshees_veil' : undefined;` : ''}
}
function adapt(ctx, order, owns) {
  const counter = ${lolRules ? "facedSuppression && counterItem('qss_tenacity') || " : ''}counterItem(order.directive.recommendedCounterStat) || counterItem(order.scoutedCounter);
  if (!counter || counter === appliedCounter) return;
  const next = build.slice(), boots = next.findIndex(id => item(ctx,id).tier === 'boots');
  if (counter === 'mercury_treads') {
    if (!owns(next[boots])) next[boots] = counter;
  } else {
    ${lolRules ? `const groups = ctx.shop.exclusiveGroups ? ctx.shop.exclusiveGroups(counter) : [];
    const sharesGroup = id => id !== counter && groups.some(g => ctx.shop.exclusiveGroups(id).includes(g));
    if (groups.length && ctx.self.inventory.some(s => s && item(ctx,s.itemId).tier === 'finished' && sharesGroup(s.itemId))) { appliedCounter = counter; return; }` : ''}
    // Move an existing counter forward, or replace a conflicting/unfinished non-boot goal.
    let index = next.indexOf(counter);
    ${lolRules ? 'if (index < 0 && groups.length) index = next.findIndex((id,i) => i !== boots && !owns(id) && sharesGroup(id));\n    ' : ''}if (index < 0) index = next.findLastIndex((id,i) => i !== boots && !owns(id));
    if (index >= 0) {
      next.splice(index,1);
      next.splice(order.directive.recommendedCounterStat === 'zhonya_rush' ? 0 : 2,0,counter);
    }
  }
  build = next;
  appliedCounter = counter;
}` : ''}
// Only count orders actually issued in the shop. Passive income can arrive between failed buys.
const buyAttempts = new Map();
let lastShopBag, lastShopGold;
function observeShop(h) {
  const bag = h.inventory.map(slot => slot?.itemId || '').join('/');
  if (bag !== lastShopBag || h.gold < lastShopGold) {
    buyAttempts.clear();
    fullyBuilt = false;
  }
  lastShopBag = bag;
  lastShopGold = h.gold;
}
function canTryBuy(id) { return (buyAttempts.get(id) || 0) < 3; }
function recordOrder(h,op) {
  if (h.lolRules && op?.op === 'buy') buyAttempts.set(op.itemId,(buyAttempts.get(op.itemId) || 0)+1);
  return op;
}
function purchase(ctx, order, openingItem) {
  const h = ctx.self, inventory = h.inventory;
  if (!build) classify(ctx,order.role);
  if (!equipped && !inventory.some(Boolean) && canTryBuy(openingItem || starter)) {
    const first = openingItem || starter;
    if (h.gold >= ctx.shop.goldNeeded(first)) return {op:'buy',itemId:first};
    return;
  }
  const owns = id => inventory.some(slot => slot?.itemId === id);
  ${pro ? 'adapt(ctx,order,owns);' : ''}
  ${lolRules ? "const groupConflict = id => h.lolRules && ctx.shop.exclusiveGroups && ctx.shop.exclusiveGroups(id).some(g => g !== 'boots' && inventory.some(s => s && s.itemId !== id && item(ctx,s.itemId).tier === 'finished' && ctx.shop.exclusiveGroups(s.itemId).includes(g)));\n  " : ''}${lolRules ? `if (h.lolRules && order.role==='support' && h.trinket==='stealth_ward' &&
      (owns('runic_compass') || owns('bounty_of_worlds'))) return {op:'swap_trinket',trinket:'oracle_lens'};
  ` : ''}const goals = build.filter(id => !owns(id) && canTryBuy(id)${lolRules ? ' && !groupConflict(id)' : ''});
  fullyBuilt = !goals.length;
  const free = inventory.includes(null);
  let blockedCost = Infinity;
  nextCombine = goals.length ? ctx.shop.goldNeeded(goals[0]) : Infinity;
  for (const [index, goal] of goals.entries()) {
    const goalCost = ctx.shop.goldNeeded(goal);
    // Later goals may spend spare cash, but must leave the primary goal's ingredients intact.
    if ((!index || free && goalCost === item(ctx,goal).gold) &&
        goalCost <= h.gold && (free || goalCost < item(ctx,goal).gold)) return {op:'buy',itemId:goal};
    if (index && !free) break;
    const parts = ctx.shop.buildPath(goal).filter(id => id !== goal && canTryBuy(id)${lolRules ? " && !(id==='sapphire_crystal' && h.resourceType && !['mana','ammo'].includes(h.resourceType))" : ''});
    const ordered = parts.filter(id => item(ctx,id).tier !== 'basic').concat(parts.filter(id => item(ctx,id).tier === 'basic'));
    for (const id of ordered) {
      const cost = ctx.shop.goldNeeded(id);
      if (index && (owns(id) || cost < item(ctx,id).gold)) continue;
      if (cost <= h.gold && (free || cost < item(ctx,id).gold)) return {op:'buy',itemId:id};
      if (!index && !free) blockedCost = Math.min(blockedCost,cost);
    }
  }
  ${lolRules ? `if (order.role==='support' && h.level<4 && free && h.gold>=75 && !owns('control_ward') && !ctx.sense.wards.some(w=>w.owner===h.seatId && w.kind==='control')) return {op:'buy',itemId:'control_ward'};
  if (h.lolRules && h.level <= 7 && free && h.gold >= 50 && h.gold < (h.level === 1 ? 300 : 150) && (h.level > 1 || inventory.filter(Boolean).length === 1) &&
      !owns('health_potion') && !owns('refillable_potion') && !(h.potionTicksRemaining > 0) && canTryBuy('health_potion')) return {op:'buy',itemId:'health_potion'};
  if (h.lolRules && h.level >= 2 && h.level <= 8 && free && h.gold >= 150 && h.gold < 450 &&
      !owns('health_potion') && !owns('refillable_potion') && canTryBuy('refillable_potion')) return {op:'buy',itemId:'refillable_potion'};
  const completed = h.lolRules ? inventory.filter(s => s && ['finished','boots'].includes(item(ctx,s.itemId).tier)).length : 0;
  if (h.lolRules && (order.role==='support' || order.role==='jungle') && h.level>=4 && free &&
      !owns('control_ward') && h.gold>=75 && (!goals.length || h.gold+75<nextCombine) &&
      !ctx.sense.wards.some(w => w.owner===h.seatId && w.kind==='control')) return {op:'buy',itemId:'control_ward'};` : ''}
  if (!free && goals.length) {
    // With a full bag buildPath can omit loose ingredients. Reserve each owned
    // component once, and price the missing leaves that a free slot would allow.
    const reserved = new Set();
    function protect(id) {
      const slot = inventory.findIndex((s,i) => s.itemId === id && !reserved.has(i));
      if (slot >= 0) { reserved.add(slot); return; }
      const part = item(ctx,id);
      if (!part.recipe.length) blockedCost = Math.min(blockedCost,part.gold);
      for (const sub of part.recipe) protect(sub);
    }
    protect(goals[0]);
    let cheapest = Infinity, sell;
    for (const [i,slot] of inventory.entries()) {
      const id = slot.itemId, part = item(ctx,id);
      ${lolRules ? "if (h.lolRules && id === 'refillable_potion' && completed < 3 && h.level < 11) continue;" : ''}
      if (reserved.has(i) || build.includes(id) || id === 'world_atlas' || id === 'runic_compass' || id === 'bounty_of_worlds' || (part.tier !== 'basic' && part.tier !== 'intermediate')) continue;
      if (h.gold < blockedCost && h.gold + Math.floor(part.gold*7/10) < nextCombine) continue;
      if (id.startsWith('dorans_')) return {op:'sell',slotIndex:i};
      if (part.gold < cheapest) { cheapest = part.gold; sell = i; }
    }
    if (sell !== undefined) return {op:'sell',slotIndex:sell};
  }
  ${lolRules ? `if (h.lolRules && h.level >= 9 && !(h.elixirTicksRemaining > 0) && h.gold >= 500 &&
      (!goals.length || completed >= 5 || !free && h.gold >= 2000)) {
    const elixir = ['mage','apFighter','rangedSupport'].includes(archetype) ? 'elixir_of_sorcery' :
      ['tank','meleeSupport'].includes(archetype) ? 'elixir_of_iron' : 'elixir_of_wrath';
    if (canTryBuy(elixir)) return {op:'buy',itemId:elixir};
  }` : ''}
}`;

const base = (tactics?: Tactics, lolRules = false) => `${lolRules ? `const walkTo=target=>({mode:'path_to',target});
const stopMove=()=>({mode:'stop'});
const {max, min, round, hypot} = Math;
const attackPeriod=h=>max(1,Math.floor(1000/max(1,h.stats.attacksPerThousandTicks)));
function waitForLastHit(ctx,wave) {
  const rate=wave.incomingTowerDamagePerTick+wave.incomingMinionDamagePerTick;
  const period=attackPeriod(ctx.self);
  return rate>0 && wave.hp<=ctx.math.estimateDamage('AA',wave.id)+max(wave.nextHitDamage || 0,rate*(period+8));
}
` : ''}const jungle = require('./jungle');
${shop(!!tactics, lolRules)}
${lolRules ? "const {canShoveBlocker,autoForecast,dodgeLane} = require('./lane-safety');\n" : ''}${lolRules ? `function farm(ctx,o) {
  const h=ctx.self, range=h.stats.attackRange, reach=range+27, period=attackPeriod(h);
  const gapTo=m=>o.dist(h.position,m.position);
  const support=o.role==='support', carryNear=(range,eligible)=>ctx.allies.some(a=>a.hp && eligible(a.seatId[1]) && gapTo(a)<=range);
  const yieldCs=support && !o.defense && carryNear(1250,seat=>seat!=='5');
  const share=yieldCs && h.supportQuestCharges>0 && (h.supportQuestGold || 0)<800 &&
    carryNear(1050,seat=>seat==='4') && h.inventory.some(i=>i && ['world_atlas','runic_compass'].includes(i.itemId));
  const push=!o.lanePhase && o.front && gapTo(o.front)<=1250 && (o.convert || o.siege || o.request?.intent==='PUSH_TOWER' ||
    ctx.allies.some(a=>a.hp>a.maxHp*0.35 && o.dist(a.position,o.front.position)<=1100));
  let nearWave,lastHit,wave,highWave,blocker,nearest=Infinity,urgency=Infinity,priority=-Infinity;
  for (const m of o.wave) {
    if (!o.safeFarm(m)) continue;
    const gap=gapTo(m);
    if (gap<nearest) { nearest=gap; nearWave=m; }
    const siege=m.kind==='siege';
    if (yieldCs && !(share && (siege && m.hp<=m.maxHp*(range>=350?0.3:0.5) || m.kind==='melee' && m.hp<=m.maxHp*0.2))) continue;
    if (push && canShoveBlocker(o,m,gap,range)) {
      const score=(m.kind==='super'?4:siege?3:m.targetId===o.front.id?2:1)*10000-gap;
      if (score>priority) { priority=score; blocker=m; }
    }
    if (gap>(o.lanePhase?range+220:reach)) continue;
    const hit=ctx.math.estimateDamage('AA',m.id);
    if (gap<=reach) {
      if (!wave || m.hp<wave.hp) wave=m;
      if (m.hp>2.2*hit+(m.incomingTowerDamagePerTick+m.incomingMinionDamagePerTick)*(period+8) &&
          (!highWave || m.hp>highWave.hp)) highWave=m;
    }
    const f=autoForecast(h,m,gap,period,o.measuredWindup);
    if (f.hpHigh>hit || f.hasNext && f.hpLow<=0 && !(gap<=reach && m.hp<=hit && (m.nextHitTicks>=f.impactHigh || m.hp>m.nextHitDamage))) continue;
    const score=(f.hpHigh>0?f.hpHigh:hit+m.hp)+f.travel*15-(siege?hit:0);
    if (score<urgency) { urgency=score; lastHit=m; }
  }
  if (blocker && (!lastHit || ['siege','super'].includes(blocker.kind))) return {wave:blocker,nearWave,shoving:true};
  return {lastHit,wave,highWave,nearWave};
}
` : `function farm(ctx, order) {
  const h = ctx.self, range = h.stats.attackRange;
${'  '}
  let lastHit, wave, nearWave, nearest = Infinity, lowest = Infinity;
  for (const m of order.wave) {
    if (order.tower && !order.cover && order.dist(m.position,order.tower.position) <= 980) continue;
    const d = order.dist(h.position,m.position);
    if (d < nearest) { nearWave = m; nearest = d; }
${'    '}
    if (d > range + 27) continue;
    if (!wave || m.hp < wave.hp) wave = m;
    const hit = ctx.math.estimateDamage('AA',m.id);
    ${tactics ? `const rate = m.incomingTowerDamagePerTick + m.incomingMinionDamagePerTick;
    const impact = 3 + (range >= 400 ? Math.max(1,Math.ceil((d-27)/105)) : 1);
    const projected = m.hp - rate * impact * ${tactics.windupFactor};
    const urgency = (projected > 0 ? projected : hit + m.hp) - (m.kind === 'siege' ? hit : 0);` :
    `const projected = m.hp, urgency = m.hp;`}
    if (projected <= hit && urgency < lowest) { lastHit = m; lowest = urgency; }
  }
  return {lastHit, wave, nearWave};
}
`}${lolRules ? "const threatens = require('./teamfight').threatens;\nlet recallAttempt = -2, retryRecallAt = 0;\n" : ''}${lolRules ? `function safeToRecall(ctx,o) {
  const {self:h,sense,tick}=ctx, pos=h.position, gapTo=m=>o.dist(pos,m.position);
  const left=h.recallTicksRemaining;
  if (!left && (o.nearFountain || tick<retryRecallAt || o.threatened || o.knownTurrets?.some(t=>gapTo(t)<=870))) return false;
  if (o.tower && (o.tower.aggroTargetId===h.id || !o.cover && gapTo(o.tower)<=850)) return false;
  function canInterrupt(e) {
    if (!e.hp) return false;
    const gap=gapTo(e), v=e.velocity;
    if (left) return gap<750 && (left>12 || gap<=(e.attackRange || 450)+${HERO_COLLISION_RADIUS}+hypot(v.x,v.y)*left);
    const closing=-((e.position.x-pos.x)*v.x+(e.position.y-pos.y)*v.y)/max(1,gap);
    return gap<=1350 || closing>0 && gap<=min(2400,(e.attackRange || 450)+closing*90);
  }
  if (sense.activeSkillshots.some(s=>threatens(s,o.side,pos,min(left || 12,12))) || sense.visibleEnemies.some(canInterrupt)) return false;
  if (left) return left<=2 || !sense.minions.some(m=>m.hp && m.side!==o.side && m.targetId===h.id && gapTo(m)<=650 && h.shield<(m.kind==='siege' || m.kind==='super'?40:20));
  return !sense.companions?.some(p=>p.side!==o.side && p.kind==='pet' && gapTo(p)<=650) &&
    !sense.minions.some(m=>m.hp && m.side!==o.side && (m.targetId===h.id && gapTo(m)<=650 || !m.targetId && gapTo(m)<=550)) &&
    !sense.monsters.some(m=>m.hp>0 && m.hp<m.maxHp && gapTo(m)<=(m.kind==='baron'?955:650)) &&
    !Object.values(sense.lastSeenEnemies).some(e=>e.elapsedTicks<60 && gapTo(e)<=900);
}
` : `function safeToRecall(ctx, order) {
  const h = ctx.self, dist = order.dist;
  const enemyBuffer = 1350;
  const fogBuffer = 900;
  return !order.threatened && !(order.tower && (order.tower.aggroTargetId === h.id ||
    !order.cover && dist(h.position,order.tower.position) <= 850)) &&
    !ctx.sense.visibleEnemies.some(e => e.hp > 0 && dist(h.position,e.position) <= enemyBuffer) &&
    !ctx.sense.minions.some(m => m.hp && m.side !== order.side && m.targetId === h.id) &&
    !ctx.sense.monsters.some(m => m.hp > 0 && m.hp < m.maxHp && dist(h.position,m.position) <= ${650}) &&
    !(fogBuffer > 0 && Object.values(ctx.sense.lastSeenEnemies).some(e => e.elapsedTicks < 60 && dist(h.position,e.position) <= fogBuffer));
}
`}function fallBack(ctx, order, low) {
  if (order.holdWave) order.laneDisengage = true;
  const exit = order.escapeTower?.(true);
  if (exit) return exit;
  const h = ctx.self, here = h.position, dist = order.dist;
  const target = order.retreat && (!low || ${lolRules ? 'dist(here,order.fountain) > dist(order.retreat,order.fountain)+120 && ' : ''}dist(here,order.retreat) > 240) ? order.retreat : order.fountain;
  const action = {move:{mode:'path_to',target},intentTag:low ? '脱战补给' : '等待队友'};
  order.hold = true;
  ${lolRules ? `if (!low) {
    if (!spacingTarget && !regroupUntil) regroupUntil = ctx.tick + (order.lanePhase && order.role !== 'support' ? 48 : 100);
    if (dist(here,target) <= 100 || order.enemies.length && order.enemies.every(e =>
        dist(here,e.position) > max(850,(e.attackRange || 550)+300)) && !order.minionAggro)
      action.move = stopMove();
    return action;
  }` : 'if (!low) return action;'}
  const enemy = order.enemies.find(e => dist(here,e.position) <= 650);
  if (safeToRecall(ctx,order)) return {move:{mode:'recall'},intentTag:'重整补给'};
  const active = h.inventory.find(i => i && !i.cooldownTicks &&
    ['locket','gargoyle_plate','redemption','ghostblade'].includes(i.itemId));
  if (active) action.cast = {slot:'ITEM_ACTIVE',targetUnitId:active.itemId,targetPos:here};
  else if (enemy) {
    ${lolRules ? `const ghost = h.lolRules ? h.summoners.findIndex(s => s.spell === 'ghost' && !s.cooldownTicks) : -1;
    if (ghost >= 0) action.instantCast = {slot:ghost ? 'SUMMONER_2' : 'SUMMONER_1'};` : ''}
    const spell = h.summoners.findIndex(s => !s.cooldownTicks && ['exhaust','flash'].includes(s.spell));
    if (!action.instantCast && spell >= 0) action.cast = h.summoners[spell].spell === 'flash' ?
      {slot:spell ? 'SUMMONER_2':'SUMMONER_1',targetPos:target} :
      {slot:spell ? 'SUMMONER_2':'SUMMONER_1',targetUnitId:enemy.id};
  }
  if (!action.cast && order.threatened) {
    for (const slot of ['E','W','Q']) {
      const skill = ctx.myHeroSpec[slot], state = h.skills[slot], p = skill.primitives[0];
      const cost = skill.manaCostByRank[state.rank-1] || 0;
      if (!state.rank || state.cooldownTicks || ${lolRules ? "(h.resourceType === 'ammo' ? h.mana < cost : (!h.resourceType || h.resourceType === 'mana' || h.resourceType === 'energy') && (h.resource ?? h.mana) < cost)" : 'h.mana < cost'}) continue;
      ${lolRules ? "if (slot === 'E' && h.championId === 'akshan' && !(state.recastUntil > ctx.tick)) continue;\n      " : ''}if (p.id === 'P07' || p.id === 'P14') { action.cast = {slot,targetPos:target}; break; }
      if (enemy && p.control && dist(here,enemy.position) <= p.range) { action.cast = {slot,targetPos:enemy.position,targetUnitId:enemy.id}; break; }
    }
  }
  return action;
}
${lolRules ? `function fountainShelter(ctx,order) {
  const here=ctx.self.position, {x,y}=order.fountain, r=Math.floor(order.shopRadius*0.85);
  const safe=p=>!ctx.sense.activeSkillshots.some(s=>threatens(s,order.side,p,12));
  const safeStep=p=>{
    if (!safe(p) || !ctx.nav.isWalkable(p)) return false;
    const leg=ctx.nav.findPath(here,p)[0] || p, gap=order.dist(here,leg);
    const step=gap ? Math.min(1,ctx.self.stats.moveSpeed/10/gap) : 0;
    return !safe(here) || safe({x:here.x+(leg.x-here.x)*step,y:here.y+(leg.y-here.y)*step});
  };
  if (!order.atShop && safeStep(order.fountain)) return order.fountain;
  const places=[order.fountain,{x:x-r,y},{x:x+r,y},{x,y:y-r},{x,y:y+r}];
  if (order.atShop) places.unshift(here);
  const shelter=places.filter(safeStep).sort((a,b)=>order.dist(here,a)-order.dist(here,b))[0];
  if (shelter || order.atShop) return shelter;
  if (safe(here)) return here;
  // The entire healing zone is exposed. Find a reachable refuge on this side of the rim.
  const refuge=places.slice(1).map(p=>({x:here.x+(p.x-x)*3,y:here.y+(p.y-y)*3}));
  return refuge.filter(safeStep).sort((a,b)=>order.dist(a,order.fountain)-order.dist(b,order.fountain))[0];
}
` : ''}function needsFountainRegen(h, order${lolRules ? ', ctx' : ''}) {
  const lowMana = ${tactics ? "(!h.resourceType || h.resourceType === 'mana' || h.resourceType === 'energy') && h.mana < h.maxMana*0.55" : 'false'};
  ${lolRules ? `if (order.atShop) return h.hp < h.maxHp*0.85 || lowMana && !order.threatened;
  if (leavingShop && h.hp >= h.maxHp*0.55 && (!lowMana || h.mana > 0)) return false;
  if (lowMana && h.mana > 0 && !order.atShop && order.defense && h.hp >= h.maxHp*0.85) {
    const rotation = ['Q','W','E','R'].reduce((sum,k) => sum+(ctx.myHeroSpec[k].manaCostByRank[h.skills[k].rank-1] || 0),0);
    if (h.mana >= rotation) return false;
  }
  ` : ''}return order.threatened ? h.hp < h.maxHp*0.35 : h.hp < h.maxHp*0.85 || lowMana;
}
let resetting = false, regroupUntil = 0, tradeUntil = 0;
${lolRules ? 'let leavingShop, spacingTarget, lastReinforce, gankRally, reinforceUntil = 0;\n' : ''}let sampledHp = 0, sampledTick = -20;
module.exports = (ctx, order, openingItem) => {
  const h = ctx.self, here = h.position, dist = order.dist, range = h.stats.attackRange;
  ${lolRules ? `const gapTo = unit => dist(here,unit.position);
  const {hp,maxHp}=h, {visibleEnemies}=ctx.sense, {alliesNear,enemiesNear}=order;
  if (h.suppressedTicks > 0 && !(h.stasisTicks > 0)) facedSuppression = true;
  if (h.recallTicksRemaining > 0) recallAttempt = ctx.tick;
  else if ((recallAttempt === ctx.tick-1 || order.lastRecallRequest === ctx.tick-1) && !order.atShop && hp) retryRecallAt = ctx.tick + 40;
  if (h.recallTicksRemaining && safeToRecall(ctx,order)) { order.hold=true; return {}; }
  ` : ''}const towerExit = order.escapeTower?.(false);
  if (towerExit) return towerExit;${lolRules ? `
  if (h.recallTicksRemaining > 0) {
    order.hold = true;
    const shot = ctx.sense.activeSkillshots.find(s => threatens(s,order.side,here,12));
    if (shot) {
      const g = shot.geometry, v = shot.velocity.x || shot.velocity.y ? shot.velocity : g.direction;
      const center = g.center || g.origin || shot.position;
      const dir = g.shape === 'line' ? {x:-v.y,y:v.x} : {x:here.x-center.x,y:here.y-center.y};
      return {move:{mode:'step_dir',dir:dir.x || dir.y ? dir : {x:1,y:0}},intentTag:'躲避技能'};
    }
    const back = order.retreat && dist(here,order.fountain) > dist(order.retreat,order.fountain)+120 ? order.retreat : order.fountain;
    return {move:walkTo(back),intentTag:'脱战补给'};
  }` : ''}
${lolRules ? '  if (!h.hp || order.atShop || !order.nearFountain && dist(here,order.fountain) > 3400) leavingShop=false;\n' : ''}  if (h.lolRules && h.hp && order.nearFountain) {
    observeShop(h);
    if (!order.atShop) {
      const pitCall = order.request?.intent === 'START_BARON' || order.request?.intent === 'CONTEST_DRAGON';
      const needsSupplies = needsFountainRegen(h, order${lolRules ? ', ctx' : ''}) ||
        ${lolRules ? '!leavingShop && ' : ''}!order.threatened && !(pitCall && h.inventory.some(Boolean)) && purchase(ctx,order,openingItem);
${lolRules ? `      const destination=needsSupplies && ctx.sense.activeSkillshots.length
        ? fountainShelter(ctx,order) : order.fountain;
      if (needsSupplies && destination) {` : '      if (needsSupplies) {'}
        order.returningToShop = true;
        return {move:{mode:'path_to',target:${lolRules ? 'destination' : 'order.fountain'}},intentTag:'泉水补给'};
      }
    }
  }
  ${lolRules ? 'let request = order.request, focus = order.focus' : 'const request = order.request, focus = order.focus'}, tower = order.tower, structure = order.structure;
  ${lolRules ? 'let' : 'const'} pitRally = request && (request.intent === 'START_BARON' || request.intent === 'CONTEST_DRAGON');
  const action = {move:{mode:'path_to',target:order.anchor},intentTag:'推线'};
  if (!h.hp) { order.hold = true; return {}; }
  // Keep enough health to survive the trip out of range after a visible burst.
  if (ctx.tick - sampledTick >= 20 || h.hp > sampledHp + h.maxHp*0.10) {
    sampledHp = h.hp; sampledTick = ctx.tick;
  }
  const camp = !order.defense && jungle(ctx,order);
${lolRules ? '  focus = order.focus;\n  if (order.deferredDragonCall) { request = order.request = undefined; pitRally = false; }\n' : ''}  const jungleSeat = h.lolRules && order.role === 'jungle';
${lolRules ? `  const gank = jungleSeat && request?.intent === 'GANK' && request.rallyPos && !order.guardedGankRally &&
    !visibleEnemies.some(e => e.hp > 0 && (!request.targetId || e.id === request.targetId));
  const gankId = gank && (request.targetId || request.rallyPos.x+','+request.rallyPos.y);
  gankRally = gank && dist(here,request.rallyPos) > (gankRally === gankId ? 360 : 540) ? gankId : undefined;
` : ''}  const finishCamp = jungleSeat && camp?.hp > 0 && ${lolRules ? `(order.epic ? dist(here,camp.position) <= range+100 :
      camp.hp <= camp.maxHp*0.85 && dist(here,camp.position) <= 450 &&
      !(order.reinforce && (dist(here,order.reinforce.position) <= 1750 ||
        dist(here,order.reinforce.position) <= 2400 && ctx.allies.some(a => a.hp > 0 && a.hp < a.maxHp*0.5 && dist(a.position,order.reinforce.position) <= 1100))))` :
    'dist(here,camp.position) <= range+100 &&\n    (order.epic || camp.hp < camp.maxHp*0.35)'};
  ${lolRules ? `if (finishCamp || order.epic || order.defense) { lastReinforce = undefined; reinforceUntil = 0; }
  else if (order.reinforce) {
    lastReinforce = order.reinforce.id; reinforceUntil = ctx.tick + 75;
  } else if (jungleSeat && ctx.tick < reinforceUntil && hp >= maxHp*0.45) {
    const seen = visibleEnemies.find(e => e.id === lastReinforce && e.hp > 0);
    if (seen && !(order.knownTurrets || []).some(t => dist(t.position,seen.position) <= 850) && gapTo(seen) <= 3800 &&
        ctx.allies.some(a => a.hp > 0 && dist(a.position,seen.position) <= 1250)) order.reinforce = seen;
  }
  ` : ''}if (finishCamp) order.reinforce = undefined;
  const campHome = camp && jungle.home(camp);
  if (order.role === 'jungle') {
    const smite = h.summoners.findIndex(s => s.spell === 'smite' && !s.cooldownTicks);
    if (smite >= 0) {
      ${lolRules ? 'const secure = module.exports.smiteTarget(ctx,camp);' : `const canSecure = m => m.hp > 0 && m.hp <= 490+28*h.level &&
        dist(here,m.position) <= 550 && dist(here,jungle.home(m)) <= 550;
      const secure = ctx.sense.monsters.find(m => !m.homeSide && m.kind !== 'scuttle' && canSecure(m)) ||
        (camp && canSecure(camp) && camp);`}
      if (secure) {
        order.obj = secure; order.secure = true;
        return {move:{mode:'stop'},cast:{slot:smite ? 'SUMMONER_2' : 'SUMMONER_1',targetUnitId:secure.id},intentTag:'惩戒斩杀'};
      }
    }
  }
  order.obj = camp;
${lolRules ? '' : '  if (h.recallTicksRemaining && safeToRecall(ctx,order)) { order.hold = true; return {}; }\n'}  if (order.atShop) {
    resetting = false;
    const underFire = ctx.sense.activeSkillshots.some(s => s.side !== order.side && s.ticksToImpact < 12 &&
      dist(here,s.geometry.shape === 'circle' ? s.geometry.center : s.position) <= (s.geometry.radius || 0)+250);
    ${lolRules ? 'const recovering = needsFountainRegen(h, order, ctx);\n    ' : ''}const op = !underFire && ${lolRules ? '' : '!(pitRally && h.inventory.some(Boolean)) && '}recordOrder(h,purchase(ctx,order,openingItem));
    if (op) { order.hold = true; ${lolRules ? 'order.returningToShop = true; ' : ''}action.shopOp = op; action.move = {mode:'stop'}; return action; }
    ${lolRules ? `if (recovering && underFire) {
      const shelter=fountainShelter(ctx,order);
      if (shelter) {
        order.hold = order.returningToShop = true;
        action.move = shelter===here ? {mode:'stop'} : {mode:'path_to',target:shelter};
        return action;
      }
    }
    ` : ''}if (${lolRules ? 'recovering && !underFire' : 'needsFountainRegen(h, order)'}) {
      order.hold = true; ${lolRules ? 'order.returningToShop = true; ' : ''}action.move = {mode:'stop'}; return action;
    }
    ${lolRules ? `leavingShop=true;
    const tp = !op && !order.defense && ctx.tick >= 2400 ? h.summoners.findIndex(s => s.spell === 'teleport' && !s.cooldownTicks) : -1;
    if (tp >= 0) {
      const ownTurret = ctx.sense.structures
        .filter(u => u.side === order.side && u.kind === 'turret' && u.hp > 0 && u.lane === order.lane && gapTo(u) > 3500)
        .sort((a,b) => gapTo(b) - gapTo(a))[0];
      const front = order.front;
      const tpTarget = ctx.tick < 12000 ? ownTurret : (front && front.hp > front.maxHp*0.75 && gapTo(front) > 4500 ? front : ownTurret);
      if (tpTarget) { action.cast = {slot:tp ? 'SUMMONER_2' : 'SUMMONER_1',targetUnitId:tpTarget.id}; return action; }
    }` : tactics ? `const front = order.front;
    if (!op && !order.defense && ctx.tick >= 6000 && front && front.hp > front.maxHp*0.75 && dist(here,front.position) > 4500) {
      const tp = h.summoners.findIndex(s => s.spell === 'teleport' && !s.cooldownTicks);
      if (tp >= 0) { action.cast = {slot:tp ? 'SUMMONER_2' : 'SUMMONER_1',targetUnitId:front.id}; return action; }
    }` : ''}
  }
  const distanceToFocus = focus ? dist(here,focus.position) : Infinity;
  const supported = focus && ctx.allies.some(a => a.hp > a.maxHp*${tactics ? 0.50 : 0.35} &&
    dist(a.position,focus.position) <= ${tactics ? 'a.stats.attackRange+250' : 750});
  ${lolRules ? `const hasLanePotion = h.potionTicksRemaining > 0 || h.inventory.some(i => i && (i.itemId === 'health_potion' || i.itemId === 'refillable_potion' && (h.refillableCharges ?? 0) > 0));
  const earlyLane=ctx.tick<12000 && order.lanePhase && order.role!=='support', farming=earlyLane || order.laneDuty;
  const hasWave=order.farmFirst || order.wave.some(m=>gapTo(m)<=1800);
  const stayForWave=farming && hasWave && (!order.waveCrashed || order.laneDuty && hp>=maxHp*0.24) && hp>=maxHp*(hasLanePotion?0.15:0.20);
  const potBuffer = order.lanePhase && order.role !== 'support' && hasLanePotion && hp >= maxHp*0.22 && h.gold < 950 ?
    maxHp*(h.potionTicksRemaining > 0 ? 0.14 : 0.10) : 0;
  ` : ''}const disengageRatio = ${tactics?.recallHealth ?? 0.20} + (range >= 350 ? 0.05 : 0) +
    (order.threatened && !supported && !order.defense && !order.siege ? ${lolRules ? "(order.lanePhase && order.role !== 'support' && (order.front || order.alliesNear >= order.enemiesNear) ? 0.06 : 0.13)" : tactics ? '0.13' : '0.10'} : 0);
  const exposure = order.threatened ? Math.min(Math.max(0,sampledHp-h.hp),h.maxHp*${lolRules ? "(order.lanePhase && order.role !== 'support' ? 0.07 : 0.16)" : '0.16'}) : 0;
  const towerDanger = tower && (tower.aggroTargetId === h.id || !order.cover && dist(here,tower.position) < 980);
  const execute = !towerDanger && focus && (focus.hp < focus.maxHp*0.30 || focus.hp <= h.stats.attackDamage*3) &&
    order.alliesNear >= order.enemiesNear && h.hp > h.maxHp*0.14 && (supported || distanceToFocus <= range+220);
  if (${lolRules ? 'hp+potBuffer>=maxHp*(earlyLane ? 0.45 : max(0.42,disengageRatio+0.08)) || !earlyLane && !order.threatened && hp+potBuffer>=maxHp*0.35 && safeToRecall(ctx,order) || execute' : '!order.threatened || h.hp >= h.maxHp*0.42 || execute'}) resetting = false;
  ${lolRules ? `const keepWave = stayForWave || (order.lanePhase && order.waveToCollect || order.collectLane && order.wave.length) && h.hp>=h.maxHp*0.30 &&
    !towerDanger && !order.enemies.some(e=>dist(here,e.position)<=(e.attackRange || 450)+100);
  if (!earlyLane && keepWave) resetting=false;
  ` : ''}if (!order.atShop && !execute && (resetting || ${lolRules ? '!keepWave && ' : ''}h.hp + h.shield${lolRules ? ' + potBuffer' : ''} - exposure < h.maxHp*disengageRatio)) {
    ${lolRules ? 'if (!resetting && jungleSeat) jungle.abandonDragon(h,camp);\n    ' : ''}resetting = true; return fallBack(ctx,order,true);
  }
  ${lolRules ? `if (jungleSeat && h.summoners.some(s => s.spell === 'smite' && !s.cooldownTicks)) {
      if (camp && order.epic && camp.hp > 0 && order.pitMode !== 'peel' &&
          (order.pitMode === 'steal' || camp.hp <= (h.smiteDamage || 490+28*h.level)*2.8) &&
          gapTo(camp) > 500 && gapTo(camp) <= 1600) {
        order.obj = camp; order.smiteApproach = order.hold = true;
        const approach={move:walkTo(camp.position),intentTag:camp.kind==='voidgrubs'?'进坑抢虫':'进坑惩戒'};
        const gap=gapTo(camp);
        if (order.pitMode==='steal' && gap>550 && gap<=975 && camp.hp<=2*h.smiteDamage &&
            ctx.nav.findPath(here,camp.position).length!==1) {
          const slot=h.summoners.findIndex(s=>s.spell==='flash' && !s.cooldownTicks);
          const p={x:round(here.x+(camp.position.x-here.x)*425/gap),y:round(here.y+(camp.position.y-here.y)*425/gap)};
          if (slot>=0 && ctx.nav.isWalkable(p)) approach.instantCast={slot:slot?'SUMMONER_2':'SUMMONER_1',targetPos:p};
        }
        return approach;
      }
      if (camp?.kind === 'voidgrubs' && camp.hp > 0 && camp.hp <= h.smiteDamage && gapTo(camp) <= 1200 &&
          visibleEnemies.some(e => e.hp && dist(e.position,camp.position) <= 700)) {
        order.obj = camp; order.hold = true;
        return {move:walkTo(camp.position),intentTag:'进坑抢虫'};
      }
  }
  ` : ''}const outnumbered = order.enemiesNear >= order.alliesNear+2 ||
    order.enemiesNear > order.alliesNear && h.hp < h.maxHp*0.68;
  const breakGate = ${tactics ? `order.baseOpen && structure?.tier === 'nexus' &&
    (structure.hp < structure.maxHp*0.28 || order.convert && order.alliesNear >= 3) &&
    h.hp > h.maxHp*0.58 && order.alliesNear >= Math.max(2,order.enemiesNear) && dist(here,structure.position) <= 1300 &&
    order.defense?.targetId !== order.side+'-nexus'` : 'false'};
  ${lolRules ? `const laneDuty = order.lanePhase || order.laneDuty;
  const closeAllies = 1 + ctx.allies.filter(a => a.hp > 0 && dist(here,a.position) <= 1200).length;
  const laneCloseThreat = !laneDuty || order.role === 'support' || h.hp < h.maxHp*0.45 || order.enemiesNear >= order.alliesNear+2 ||
    order.enemies.some(e => dist(here,e.position) <= (e.attackRange || 550)+110);
  const needGroup = order.alliesNear < 3 && (outnumbered && laneCloseThreat || !laneDuty && order.deathAdvantage <= -2 && order.enemiesNear > 0);
  const freshSight = Object.values(ctx.sense.lastSeenEnemies).some(e => e.elapsedTicks < 60 && dist(here,e.position) <= 1700);
  const danger = order.enemies.length || freshSight || order.minionAggro;
  if (closeAllies >= 3 || order.defense || order.pitMode || !danger || execute) regroupUntil = 0;
  else if (needGroup) regroupUntil = ctx.tick + (laneDuty && order.role !== 'support' ? 48 : 100);
  else if (ctx.tick >= regroupUntil && alliesNear >= enemiesNear) regroupUntil = 0;
  if (regroupUntil && !order.defense && !order.pitMode) {
    if (order.role!=='support' && laneDuty && hp>=maxHp*0.38 && order.wave.length) {
      const shot=dodgeLane(ctx,order,threatens);
      if (shot) return shot;
      const farm=order.laneAction?.();
      if (order.holdForFarm && farm && (farm.cast && farm.intentTag?.endsWith('补刀') ||
          farm.move?.mode==='stop' && !order.enemies.some(e=>gapTo(e)<=(e.attackRange || 450)+45) ||
          order.finishBeforeRetreat && farm.move?.mode==='path_to' && order.safeFarmPath(farm.move.target,45))) return farm;
    }
    return fallBack(ctx,order,false);
  }` : `if (outnumbered) regroupUntil = ctx.tick + 140;
  const regroup = order.alliesNear < 3 && (ctx.tick < regroupUntil ||
    order.deathAdvantage <= -2 && order.enemiesNear > 0);
  if (!order.defense && (outnumbered || regroup)) return fallBack(ctx,order,false);`}
  const laneAction = ${lolRules ? 'dodgeLane(ctx,order,threatens) || ' : ''}order.laneAction?.();${lolRules ? `
  if (farming && order.wave.length && !execute && !order.epic && !order.defense && hp<maxHp*0.45) order.avoidTrade=true;
  const approach=laneAction?.intentTag==='等待补刀' && !laneAction.cast && !laneAction.instantCast && laneAction.move?.mode==='path_to';
  if (approach && !order.lanePhase && hp<maxHp*0.43 &&
      order.enemies.some(e=>dist(laneAction.move.target,e.position)<=max(1050,(e.attackRange || 450)+400))) {
    return fallBack(ctx,order,true);
  }
  // A passive wave approach must not step back across the boundary of an existing outnumbered retreat.
  if (approach && spacingTarget && alliesNear<3) {
    const rival = order.enemies.find(e => e.id === spacingTarget && e.hp > 0);
    const step = h.stats.moveSpeed/10, safeGap = max(range+300,750,(rival?.attackRange || 550)+250);
    if (rival && gapTo(rival) <= safeGap+step+1) {
      const goal = laneAction.move.target, leg = ctx.nav.findPath(here,goal)[0] || goal;
      const length = dist(here,leg), fraction = length ? min(1,step/length) : 0;
      const next = {x:round(here.x+(leg.x-here.x)*fraction),y:round(here.y+(leg.y-here.y)*fraction)};
      const enemyCount = order.enemies.filter(e => dist(next,e.position)<=1350).length;
      const allyCount = 1+ctx.allies.filter(a => a.hp && dist(next,a.position)<=1350).length;
      const losingTrade=focus===rival && !supported && hp/maxHp+0.18<rival.hp/rival.maxHp;
      if ((enemyCount>allyCount || losingTrade) && dist(next,rival.position)<min(safeGap,gapTo(rival))) {
        order.hold = true;
        const back = order.retreat || order.fountain;
        return {move:gapTo(rival)<safeGap && dist(here,back)>90 ? walkTo(back) : stopMove(),intentTag:'等待队友'};
      }
    }
  }` : ''}
  if (laneAction${lolRules ? " && (!approach || laneDuty || hp>=maxHp*0.55)" : ''}) return laneAction;
  // After a successful base defense, spend a shutdown near home before crossing the map.
  // A team-wide siege buff can still be active while the next attack is a full lane away.
  ${lolRules ? `const {lanePhase,wave,atShop,activePit,convert,defense,threatened}=order;
  const healthy=lanePhase && hp>=maxHp*0.65, crashed=order.waveCrashed && !order.waveToCollect;
  const budget=(low,high)=>max(low,min(nextCombine,high));
  const gold=h.gold, threshold=order.laneDuty && !crashed ? budget(2200,2800) :
    healthy ? (crashed?budget(1600,1950):budget(2400,2800)) : budget(lanePhase?1450:1600,2200);
  const slots=h.inventory.filter(Boolean).length;
  const pressingEnemyBase=(order.baseOpen && (order.siege || dist(here,order.anchor)<=3800) || dist(here,order.fountain)>=13200) && hp>=maxHp*0.28;
  const canBuy=!leavingShop && !activePit && !fullyBuilt && gold>=threshold && (!stayForWave || gold>=2200) && (h.inventory.includes(null) || purchase(ctx,order));
  const homeUpgrade=!leavingShop && (!lanePhase || canBuy) && !fullyBuilt && gold>=1200 && dist(here,order.fountain)<=3200 && h.inventory.length-slots>=2 && purchase(ctx,order);
  const needsItems=!pressingEnemyBase && ctx.tick>=36000 && canBuy && slots<=4 && (!structure || gapTo(structure)>1800 || structure.kind==='turret' && !order.structureCover);
  const waveNear=radius=>wave.some(m=>gapTo(m)<=radius);
  const ready=homeUpgrade || (!convert || needsItems) && (canBuy || !stayForWave && hp<maxHp*(order.laneDuty?0.28:lanePhase?
    hasLanePotion?0.20:gold<950 && waveNear(1650)?0.23:0.32 : 0.55));
  if (!pressingEnemyBase && ready && !atShop && !activePit && !order.clearingCamp && !(jungleSeat && order.reinforce) && !pitRally && !threatened && !defense &&
      !(order.firstClear && hp>=maxHp*0.45) && (!order.siege || needsItems) && !(order.epic && camp.hp>0 && gapTo(camp)<1100) &&
      !(hp>=maxHp*0.55 && (order.waveState==='FAST_CRASH' && order.enemyWaveCount || !lanePhase && gold<max(1800,nextCombine) && waveNear(1600))) &&
      !(hp>=maxHp*0.30 && (order.collectLane && wave.length || lanePhase && (order.waveToCollect || waveNear(healthy?2400:1800))))) {
    const close=wave.filter(m=>gapTo(m)<=range+160);
    if (close.length && close.length<=3 && hp>=maxHp*0.4 && safeToRecall(ctx,order) &&
        close.every(m=>m.hp<=ctx.math.estimateDamage('AA',m.id)*(m.kind==='siege'?2.8:2.1))) {
      const m=order.target=close.reduce((a,b)=>a.hp<b.hp?a:b);
      const inRange=gapTo(m)<=range+27;
      return {move:inRange?stopMove():walkTo(m.position),...(!h.attackCooldownTicks && inRange && {cast:{slot:'AA',targetUnitId:m.id}}),intentTag:'推线后回城'};
    }
    return fallBack(ctx,order,true);
  }
` : `const canBuy = !fullyBuilt && h.gold >= Math.max(order.lanePhase ? 1300 : 0, Math.min(1600,nextCombine)) && (h.inventory.includes(null) || purchase(ctx,order));
  const homeUpgrade = (!order.lanePhase || canBuy) && !fullyBuilt && h.gold >= 1200 && dist(here,order.fountain) <= 3200 &&
    h.inventory.filter(slot => !slot).length >= 2;
  const needsItems = ctx.tick >= 36000 && canBuy && h.inventory.filter(Boolean).length <= 4 &&
    (!structure || dist(here,structure.position) > 1800 || structure.kind === 'turret' && !order.structureCover);
  if (!order.atShop && !(order.firstClear && h.hp >= h.maxHp*0.45) && !order.clearingCamp && !(jungleSeat && order.reinforce) && !pitRally && !order.threatened && !order.defense && !(order.crash && order.enemyWaveCount && h.hp >= h.maxHp*0.55) && (!order.siege || needsItems) &&
      !(order.lanePhase && order.waveToCollect && h.hp >= h.maxHp*0.60) &&
      (homeUpgrade || (!order.convert || needsItems) && (h.hp < h.maxHp*(order.lanePhase ? 0.36 : 0.55) || canBuy)) &&
      !(order.epic && camp.hp > 0 && dist(here,camp.position) < 1100)) {
    const wave = order.wave.filter(m => dist(here,m.position) <= range+27);
    if (wave.length && wave.length <= 2 && h.hp >= h.maxHp*0.4 && safeToRecall(ctx,order) &&
        wave.every(m => m.hp <= ctx.math.estimateDamage('AA',m.id))) {
      const pick = wave.reduce((a,b) => a.hp < b.hp ? a : b);
      order.target = pick;
      return {move:{mode:'stop'}, ...(!h.attackCooldownTicks && {cast:{slot:'AA',targetUnitId:pick.id}}),intentTag:'推线后回城'};
    }
    return fallBack(ctx,order,true);
  }
`}  ${lolRules ? 'if (laneAction) return laneAction;\n  ' : ''}${lolRules ? `if (order.collectAt && !order.defense && !order.epic && !focus && !order.siege && !order.pushContractTarget &&
      (!order.wave.length || dist(here,order.collectAt)>1500) && order.safeLanding(order.collectAt)) {
    order.holdForFarm=!!order.wave.length;
    return {move:dist(here,order.collectAt)>240 ? walkTo(order.collectAt) : stopMove(),intentTag:'接线过河'};
  }
  ` : ''}if (order.defense && !breakGate && dist(here,order.fountain) > 4800 && !order.threatened) {
    order.hold = true;
    return {move:safeToRecall(ctx,order) ? {mode:'recall'} : {mode:'path_to',target:order.fountain},intentTag:'回防高地'};
  }
  const tankSiege = ${tactics ? `order.siege && order.structureCover && h.hp > h.maxHp*0.66 &&
    order.alliesNear >= Math.max(2,order.enemiesNear) && tower?.id === structure.id` : 'false'};
  if (!order.escapeTower && tower && (tower.aggroTargetId === h.id || !order.dive && !breakGate && !tankSiege && !order.cover)) {
    const d = dist(here,tower.position);
    if (d < 980 || tower.aggroTargetId === h.id) {
      const back = ${tactics ? 'order.retreat || order.fountain' : 'd ? here : order.fountain'}, len = dist(back,tower.position);
      order.hold = true;
      action.move = {mode:'path_to',target:{x:Math.round(tower.position.x+(back.x-tower.position.x)*1050/len),
        y:Math.round(tower.position.y+(back.y-tower.position.y)*1050/len)}};
      action.intentTag = '脱离防御塔'; return action;
    }
    action.move = {mode:'path_to',target:order.front?.position || order.staging};
  }
  const contest = focus && order.epic && camp.hp > 0 && dist(here,camp.position) <= 1600 && dist(camp.position,focus.position) <= 1300;
  const laning = ctx.tick < 14400 && !order.defense && !order.epic;
  const manageWave = ctx.tick < 16800 && !order.defense && !camp && order.role !== 'jungle';
  if (manageWave && order.minionAggro >= 3 && !execute${lolRules ? ' && !order.finishBeforeRetreat && order.alliesNear < 3' : ''}) return fallBack(ctx,order,false);
${lolRules ? `  const contractTrade=['GANK','DIVE_TOWER'].includes(request?.intent) && (!request.targetId || request.targetId===focus?.id);
  let waveDanger=false, commit=false, isolatedPoke=false, trade=false;
  if (focus) {
    const {front,clash}=order, matched=alliesNear>=enemiesNear, enemy=focus.position;
    const hpRatio=hp/maxHp, enemyHp=focus.hp/focus.maxHp, leading=hpRatio>enemyHp+0.30;
    const inReach=distanceToFocus<=range+110;
    waveDanger=laning && wave.filter(m=>dist(m.position,enemy)<=800).length>=3;
    const teamfight=!laning && supported && matched && (inReach || alliesNear>enemiesNear ||
      ctx.allies.some(a=>a.hp>0 && a.attackCooldownTicks>0 && dist(a.position,enemy)<=a.stats.attackRange+100));
    const rally=supported && request && (contractTrade || dist(enemy,request.rallyPos)<=650);
    commit=order.contestedPit || teamfight || contest || rally || order.siege && inReach || execute ||
      focus.hp<focus.maxHp*0.50 && (supported || inReach && !waveDanger);
    const pressure=manageWave && !['BOUNCE_IN','FAST_CRASH'].includes(order.waveState) && clash &&
      dist(here,clash)<=950 && dist(enemy,clash)<=750 && matched && (order.waveAdvantage>=2 || order.ownWaveCount>0 && order.spikeLead || order.strongSide);
    isolatedPoke=!commit && !leading && waveDanger && alliesNear===1 && enemiesNear===1;
    if (!pressure && isolatedPoke && ctx.tick<tradeUntil && distanceToFocus<range+220) return fallBack(ctx,order,false);
    const laner=laning && order.role!=='support', behind=hpRatio+0.12<enemyHp;
    const neutral=laning && front && gapTo(front)<=900 && dist(front.position,enemy)<=850 && distanceToFocus<=range+75 &&
      (!waveDanger || isolatedPoke) && hpRatio>=0.56 && hpRatio>=enemyHp-0.08 &&
      (front.hp<front.maxHp*0.45 || focus.observedCasts.some(c=>c.slot==='AA'));
    trade=!order.avoidTrade && (commit || !(laner && (hp<maxHp*0.54 || behind)) && (pressure || leading && !waveDanger && inReach || neutral));
    if (laner && !trade && !commit && !execute && (hp<maxHp*0.58 || behind)) order.avoidTrade=true;
  }
  order.declinedTrade=laning && !trade && !commit && !execute;
` : `  const pressure = manageWave && !order.freeze && !order.crash && focus && order.clash &&
    dist(here,order.clash) <= 950 && dist(focus.position,order.clash) <= 750 && order.alliesNear >= order.enemiesNear &&
    (order.waveAdvantage >= 2 || order.ownWaveCount > 0 && order.spikeLead || order.strongSide);
  const contractTrade = (request?.intent === 'GANK' || request?.intent === 'DIVE_TOWER') &&
    (!request.targetId || request.targetId === focus?.id);
  const inReach = distanceToFocus <= range+110;
  const teamfight = !laning && supported && order.alliesNear >= order.enemiesNear${tactics ? ` &&
    (inReach || order.alliesNear > order.enemiesNear || ctx.allies.some(a => a.hp > 0 && a.attackCooldownTicks > 0 &&
      dist(a.position,focus.position) <= a.stats.attackRange+100))` : ''};
  const atContract = supported && request && (contractTrade || dist(focus.position,request.rallyPos) <= 650);
  const waveDanger = laning && focus && order.wave.filter(m => dist(m.position,focus.position) <= 800).length >= 3;
  const finish = focus && focus.hp < focus.maxHp*0.50 && (supported || inReach && !waveDanger);
  const commit = focus && (order.contestedPit || teamfight || contest || atContract || order.siege && inReach || finish || execute);
  const healthLead = focus && h.hp/h.maxHp > focus.hp/focus.maxHp + 0.30;
  const isolatedPoke = !commit && !healthLead && waveDanger && order.alliesNear === 1 && order.enemiesNear === 1;
  if (!pressure && isolatedPoke && ctx.tick < tradeUntil && distanceToFocus < range+220) return fallBack(ctx,order,false);
  const waveInContact = order.front && dist(order.front.position,here) <= 900 && dist(order.front.position,focus?.position || here) <= 850;
  const farmingEnemy = focus && (focus.observedCasts.some(c => c.slot === 'AA') ||
    order.front && order.front.hp < order.front.maxHp*0.45);
  const neutralTrade = laning && waveInContact && farmingEnemy && distanceToFocus <= range+75 && (!waveDanger || isolatedPoke);
  const trade = !order.avoidTrade && focus && (commit || (pressure || healthLead && !waveDanger && inReach || neutralTrade));
`}  const farmLane = !camp && (laning || manageWave || !trade);
  const minions = farmLane ? farm(ctx,order) : {};
  // Hold the next auto until the last hit. Walk into range when the wave is still ahead of us.
  if (manageWave && (${lolRules ? "(order.waveState === 'BOUNCE_IN')" : 'order.freeze'} || ${lolRules ? "(order.waveState === 'SLOW_PUSH')" : 'order.slowPush'} && !trade) && minions.nearWave && !order.convert${lolRules ? " && !(hp<maxHp*0.38 && order.enemies.some(e=>dist((minions.lastHit || minions.nearWave).position,e.position)<=(e.attackRange || 450)+120))" : ''}) {
    const m = minions.lastHit || minions.nearWave;
    order.hold = true;
${lolRules ? `    if (!minions.lastHit && !trade && !commit && order.minionAggro>=2 && h.hp<h.maxHp*0.72 &&
        dist(here,m.position)<=range+27 && !ctx.sense.minions.some(ally => ally.hp && ally.side===order.side && ally.lane===m.lane && dist(ally.position,m.position)<=520)) {
      order.laneDisengage=true;
      return {move:walkTo(order.retreat || order.fountain),intentTag:'脱离兵线仇恨'};
    }
    let dest = m.position;
    if (tower && !order.cover) {
      const dt = dist(tower.position,dest);
      if (dt > 0 && dt < 914) dest = {x:round(tower.position.x+(dest.x-tower.position.x)*914/dt),y:round(tower.position.y+(dest.y-tower.position.y)*914/dt)};
    }
    return {move:dist(here,m.position) <= range+27 || !order.safeLanding(dest) ? {mode:'stop'} : {mode:'path_to',target:dest},` : `    return {move:dist(here,m.position) <= range+27 ? {mode:'stop'} : {mode:'path_to',target:m.position},`}
      ...(minions.lastHit && !h.attackCooldownTicks && {cast:{slot:'AA',targetUnitId:m.id}}),
      intentTag:minions.lastHit ? '补刀' : ${lolRules ? "(order.waveState === 'BOUNCE_IN')" : 'order.freeze'} ? '塔前控线' : '囤积兵线'};
  }
  // A free last hit is worth taking. Otherwise keep the wave between the laner and a hostile trade.
${lolRules ? `  const spacingEntry = Math.max(range+200,650);
  const unsafeLane = !order.front || !supported && (waveDanger && (order.waveAdvantage || 0) < -1 || focus && h.hp/h.maxHp+0.18 < focus.hp/focus.maxHp);
  const safeLastHit = minions.lastHit && (!focus || dist(minions.lastHit.position,focus.position) > (focus.attackRange || 550)+180 ||
    supported || gapTo(minions.lastHit) <= range+27 && distanceToFocus >= (focus.attackRange || 550)+20);
  function safeWaveApproach(wave) {
    if (!focus) return true;
    const margin = (focus.attackRange || 550)+65;
    order.waveThreatGap = margin;
    if (distanceToFocus <= margin) return false;
    const dx = wave.x-here.x, dy = wave.y-here.y, gap = hypot(dx,dy);
    if (!unsafeLane && alliesNear >= enemiesNear || gap <= range+27) return true;
    // Check the contested approach only as far as the first position that can attack.
    const nearest = ((focus.position.x-here.x)*dx+(focus.position.y-here.y)*dy)/gap;
    const fraction = max(0,min(gap-range-27,nearest))/gap;
    return hypot(here.x+dx*fraction-focus.position.x,here.y+dy*fraction-focus.position.y) > margin;
  }
  if (alliesNear >= 3 || order.defense || order.convert || camp || ${lolRules ? "(order.waveState === 'FAST_CRASH')" : 'order.crash'} || execute || trade || safeLastHit ||
      (laneDuty && minions.nearWave && gapTo(minions.nearWave) <= range+260 && hp >= maxHp*0.40 && safeWaveApproach(minions.nearWave.position)) ||
      (range < 350 && focus && distanceToFocus <= max(range,focus.attackRange || 175)+60 && hp >= maxHp*0.45 && alliesNear >= enemiesNear) ||
      (!unsafeLane && hp >= maxHp*0.55 && alliesNear >= enemiesNear))
    spacingTarget = undefined;
  else if (focus && !order.atShop && (distanceToFocus<=spacingEntry || spacingTarget===focus.id && distanceToFocus<=spacingEntry+700) &&
      (unsafeLane || hp<maxHp*0.55 || enemiesNear>alliesNear)) {
    const back=order.retreat || order.fountain;
    const front=order.front?.position || here, gap=dist(front,back);
    const k=gap ? min(1,(range+140)/gap) : 1;
    const safe=unsafeLane ? back : {x:round(front.x+(back.x-front.x)*k),y:round(front.y+(back.y-front.y)*k)};
    spacingTarget=focus.id;
    order.hold=true;
    action.move=distanceToFocus<max(spacingEntry+100,(focus.attackRange || 550)+250) && dist(here,safe)>90 ? walkTo(safe) : stopMove();
    action.intentTag=unsafeLane ? '等待队友' : '保持兵线距离';
    order.guardMove?.(action); return action;
  } else spacingTarget=undefined;
` : `  if (focus && !trade && !${lolRules ? "(order.waveState === 'FAST_CRASH')" : 'order.crash'} && !camp && !order.atShop && !order.defense && !order.convert && !minions.lastHit &&
      distanceToFocus <= Math.max(range+200,650)) {
    if (!order.front || !supported && (waveDanger || h.hp/h.maxHp < focus.hp/focus.maxHp))
      return fallBack(ctx,order,false);
    const front = order.front?.position || order.staging;
    const back = order.retreat || order.fountain, length = dist(front,back);
    const spacing = Math.min(length,range+140);
    const safe = length ? {x:Math.round(front.x+(back.x-front.x)*spacing/length),
      y:Math.round(front.y+(back.y-front.y)*spacing/length)} : back;
    order.hold = true;
    action.move = dist(here,safe) > 90 ? {mode:'path_to',target:safe} : {mode:'stop'};
    action.intentTag = '保持兵线距离'; return action;
  }`}
  let target, label;
  const canSiege = structure && (order.siege || order.convert) &&
    (structure.kind !== 'turret' || order.structureCover || breakGate) && dist(here,structure.position) <= 1800;
  const escortedBreach = canSiege && h.hp > h.maxHp*0.50 && order.alliesNear >= order.enemiesNear &&
    order.front && dist(order.front.position,structure.position) <= 800;
  const finishStructure = canSiege && (escortedBreach || order.convert || !focus || distanceToFocus > range+180 || structure.hp < structure.maxHp*0.35);
  const endPush = ${lolRules ? `finishStructure && (structure.kind === 'nexus' || structure.tier === 'nexus' ||
    structure.kind === 'inhibitor' || order.baseOpen && structure.tier === 'inhibitor' ||
    order.convert && dist(here,structure.position) <= 1200)` : 'false'};
  if (order.defense && !breakGate) {
    target = focus && dist(focus.position,order.fountain) < 3200 ? focus : order.defense;
    label = '守卫高地';
  }${lolRules ? ` else if (order.pitMode === 'peel') {
    target = focus; label = '集火英雄';
  } else if (order.pitMode) {
    target = camp; label = '争夺史诗资源';
  }` : ''} else if (structure?.kind === 'nexus' && order.siege) {
    target = structure; label = '终结对局';
  } else if (endPush) {
    target = structure; label = '集中拆建筑';
  } else if (order.contestedPit && focus) {
    target = focus; label = '集火英雄';
  } else if (finishCamp) {
    target = camp; label = order.epic ? '争夺史诗资源' : '清野';
  } else if (camp && (camp.kind === 'baron' || camp.kind === 'elder_dragon') && camp.hp > 0 &&
      ctx.sense.deadEnemies >= 1 && order.enemiesNear < 2 && dist(here,camp.position) <= 1600) {
    target = camp; label = '争夺史诗资源';
  } else if (pitRally && camp && order.epic) {
    target = camp; label = '争夺史诗资源';
  } else if (pitRally && !camp) {
    action.move = {mode:'path_to',target:request.rallyPos};
  } else if (finishStructure && (breakGate || order.convert || !contest && !(${lolRules ? 'order.activePit' : 'order.rotateForPit'} && order.epic))) {
    target = structure; label = '集中拆建筑';
  } else if (manageWave && ${lolRules ? "(order.waveState === 'FAST_CRASH')" : 'order.crash'} && !commit && (${lolRules ? 'minions.lastHit || ' : ''}minions.nearWave || structure && order.structureCover)) {
    target = ${lolRules ? 'minions.lastHit || minions.highWave || ' : ''}minions.wave || minions.nearWave || structure;
    label = target === structure ? '压制塔皮' : '推兵进塔';${lolRules ? `
    if (target !== structure && target !== minions.lastHit && minions.wave) {
      order.wait = waitForLastHit(ctx,minions.wave);
      if (order.wait || ctx.tick < 12000 && !execute && hp < maxHp*0.72) order.holdForFarm = true;
    }` : ''}
  } else if (trade && (commit || !camp || !order.epic) && (commit || !minions.lastHit)) {
    target = focus; label = '集火英雄';
  } else if (jungleSeat && order.reinforce) {
    target = order.focus = order.reinforce; label = '支援交战队友';
  } else if (${lolRules ? 'gankRally' : `jungleSeat && request?.intent === 'GANK' && request.rallyPos && !order.guardedGankRally &&
      !ctx.sense.visibleEnemies.some(e => e.id === request.targetId) && dist(here,request.rallyPos) > 500`}) {
    action.move = {mode:'path_to',target:request.rallyPos}; action.intentTag = '响应抓人';${lolRules ? '\n    order.guardMove?.(action); return action;' : ''}
  ${tactics ? `} else if (order.reinforce && !order.epic && request?.intent === 'GANK' &&
      request.targetId === order.reinforce.id && (!laning ||
        order.wave.filter(m => dist(m.position,order.reinforce.position) <= 800).length < 3)) {
    target = order.reinforce; label = '支援交战队友';` : ''}
  } else if (camp) {
    target = camp; label = order.epic ? '争夺史诗资源' : '清野';
  } else if (minions.lastHit) {
    target = minions.lastHit; label = '补刀';
  } else if (trade) {
    target = focus; label = '对线换血';
  } else if (structure && (structure.kind !== 'turret' || order.structureCover) &&
      (order.siege || dist(here,structure.position) <= range+100)) {
    target = structure; label = '拆建筑';
  } else if (minions.wave || minions.nearWave && (!laning || order.front && dist(order.front.position,minions.nearWave.position) <= 850) &&
      (!order.baseOpen || dist(here,minions.nearWave.position) <= 1100)) {
    target = ${lolRules ? '(minions.shoving ? minions.wave : (minions.highWave || minions.wave || minions.nearWave))' : '(minions.wave || minions.nearWave)'}; label = '推线';
    ${lolRules ? `if (minions.wave && !minions.shoving) {
      order.wait = waitForLastHit(ctx,minions.wave);
    }` : tactics ? `if (minions.wave) {
      const rate = target.incomingTowerDamagePerTick + target.incomingMinionDamagePerTick;
      order.wait = rate > 0 && target.hp <= ctx.math.estimateDamage('AA',target.id) + rate*(Math.round(1000/h.stats.attacksPerThousandTicks)+4);
    }` : ''}
  }${lolRules ? ` else if (order.bushChase) {
    action.move = walkTo(order.bushChase); action.intentTag = '追击消失目标';
    order.guardMove?.(action); return action;
  }` : ''} else if (structure && (order.structureCover || structure.kind !== 'turret')) {
    target = structure; label = '推进';
  }
  if (target) {
    const radius = target === structure ? 100 : target === camp ? 68 : target.seatId ? 43 : 27;
    const attackRange = ${lolRules ? 'target === camp && !order.epic && h.groveInteractionRange ? h.groveInteractionRange : ' : ''}target === camp ? Math.min(${lolRules ? "(camp.kind === 'baron' ? 955 : camp.kind === 'voidgrubs' ? 700 : 550)" : 550},range+radius) : range+radius;
    const d = dist(here,target.position), canAttack = d <= attackRange && target.hp > 0 &&
      (target !== camp || ${lolRules ? "camp.kind === 'scuttle' || " : ''}dist(here,campHome) <= ${lolRules ? "(camp.kind === 'baron' ? 955 : camp.kind === 'voidgrubs' ? 700 : 550)" : 550});
    order.target = target;
    action.intentTag = label;
    if (canAttack && !h.attackCooldownTicks && !order.wait) {
      action.cast = {slot:'AA',targetUnitId:target.id};
      if (target === focus && isolatedPoke) tradeUntil = ctx.tick + 24;
    }
    const weave = target === focus && range >= 400 && h.attackCooldownTicks > 0 && !h.attackWindupTicks;
    const melee = weave && order.enemies.find(e => e.attackRange < 400 && dist(here,e.position) < range-35);
    ${lolRules ? `const yieldBaron = target === camp && camp.kind === 'baron' && order.role !== 'jungle' && range >= 400 &&
      hp < maxHp * 0.8 && d < range - 65 &&
      ctx.allies.some(a => a.hp > a.maxHp * 0.45 && a.stats.attackRange < 400 && dist(a.position,target.position) <= range);
    if (yieldBaron && !h.attackWindupTicks && !action.cast) {
      action.move = {mode:'step_dir',dir:{x:here.x-target.position.x,y:here.y-target.position.y}};
    } else ` : ''}if (melee) {
      action.move = {mode:'step_dir',dir:{x:here.x-melee.position.x,y:here.y-melee.position.y}};
    } else if (weave && target.hp < target.maxHp*0.38 && d >= range-80 &&
        (target.position.x-here.x)*target.velocity.x + (target.position.y-here.y)*target.velocity.y > 0) {
      action.move = {mode:'path_to',target:target.position};
    } else if (canAttack && (target !== focus || d <= range+35 || action.cast)) action.move = {mode:'stop'};
    ${lolRules ? `else {
      let dest = target === camp && camp.kind !== 'scuttle' && dist(target.position,campHome) > 550 ? campHome : target.position;
      if (!order.cover && tower && !target.seatId && target !== structure && target !== camp) {
        const dt = dist(tower.position,dest);
        if (dt > 0 && dt < 914) dest = {x:round(tower.position.x+(dest.x-tower.position.x)*914/dt),y:round(tower.position.y+(dest.y-tower.position.y)*914/dt)};
      }
      action.move = {mode:'path_to',target:dest};
    }` : `else action.move = {mode:'path_to',target:target === camp && dist(target.position,campHome) > 550 ? campHome : target.position};`}
  } else if (request && ${lolRules ? "!(jungleSeat && request.intent === 'GANK') && " : ''}(pitRally || !laning || contractTrade && !waveDanger || request.intent === 'PUSH_TOWER' && order.structureCover))
    action.move = {mode:'path_to',target:request.rallyPos};
  else if (laning || !structure && !order.pushLane) action.move = {mode:'path_to',target:order.front?.position || order.staging};${lolRules ? "\n  else if (order.threatTurrets.some(t => t.id===structure?.id)) action.move={mode:'stop'};" : ''}
  // A forward wave, rally or minion can otherwise send us back under the same uncovered turret.
  if (order.guardMove) order.guardMove(action);
  else if (tower && !order.cover && !breakGate && action.move.mode === 'path_to' && dist(action.move.target,tower.position) < 980)
    action.move = {mode:'stop'};
  return action;
};

// Buy on the way out of fountain. Once equipped, use the normal wave, combat and objective decisions.
const spawnFountains = ${JSON.stringify({ blue: RIFT_MAP_SPEC.bases.blue.fountain, red: RIFT_MAP_SPEC.bases.red.fountain })};
let equipped = false, openingMove, openingCost;
${lolRules ? `module.exports.smiteTarget = (ctx,camp) => {
  const h = ctx.self, damage = h.smiteDamage ?? 490+28*h.level;
  const inRange = p => hypot(h.position.x-p.x,h.position.y-p.y) <= 550;
  const canSecure = m => m.hp > 0 && m.hp <= damage && inRange(m.position);
  const monsters = ctx.sense.monsters;
  return monsters.reduce((a,m) => m.kind === 'voidgrubs' && canSecure(m) &&
    (!a || m.hp < a.hp || m.hp === a.hp && m.id < a.id) ? m : a, undefined) ||
    monsters.find(m => !m.homeSide && m.kind !== 'scuttle' && canSecure(m)) ||
    (camp?.groveReadyInTicks > 0 && camp.hp > 0 && inRange(camp.position) && camp) ||
    (camp && !h.groveInteractionRange && canSecure(camp) && (!camp.homeSide && camp.kind !== 'scuttle' || inRange(jungle.home(camp))) && camp);
};
` : ''}module.exports.opening = (ctx,openingItem) => {
  if (equipped) return;
  const h = ctx.self;
  if (h.inventory.some(Boolean)) { equipped = true; return; }
  const side = h.seatId[0] === 'B' ? 'blue' : 'red';
  const fountain = spawnFountains[side];
  const shopRadius = h.lolRules ? fountain.radius / 4 : fountain.radius;
  const distance = Math.hypot(h.position.x-fountain.center.x,h.position.y-fountain.center.y);
  if (distance > shopRadius) { equipped = distance > fountain.radius; return; }
  if (!h.hp || h.hp < h.maxHp*0.85 || ctx.sense.visibleEnemies.length || ctx.sense.activeSkillshots.length || ctx.comms.activeContract) return;
  if (!openingMove) {
    const role = ['top','jungle','mid','bot','support'][Number(h.seatId[1])-1];
    if (!build) classify(ctx,role);
    const first = openingItem || starter;
    openingCost = ctx.shop.goldNeeded(first);
    openingMove = {move:{mode:'stop'},
      shopOp:{op:'buy',itemId:first},intentTag:role === 'jungle' ? '前往野区' : '分路上线'};
  }
  if (h.gold < openingCost) return;
  if (!h.lolRules) return openingMove;
  observeShop(h);
  if (canTryBuy(openingMove.shopOp.itemId)) {
    recordOrder(h,openingMove.shopOp);
    return openingMove;
  }
};
module.exports.reset = (${lolRules ? 'init' : ''}) => {
  ${lolRules ? 'rosterSelf = init?.roster?.[init.seatId]; recallAttempt = -2; retryRecallAt = 0; facedSuppression = false;\n  enemySuppression = Object.values(init?.roster || {}).some(e => e.seatId[0] !== init.seatId[0] && ["malzahar","skarner","urgot","warwick"].includes(e.championId));\n  ' : ''}buyAttempts.clear(); lastShopBag = lastShopGold = undefined;
  build = undefined; nextCombine = Infinity; fullyBuilt = false; equipped = false; openingMove = undefined;
  resetting = false; regroupUntil = tradeUntil = 0;
  ${lolRules ? 'leavingShop=false; reinforceUntil = 0; gankRally = lastReinforce = spacingTarget = undefined;\n  ' : ''}sampledHp = 0; sampledTick = -20;
  ${tactics ? 'appliedCounter = undefined;' : ''}
  jungle.reset?.();
};`;

const casts = (tactics?: Tactics) => `let nextWard = 0;
module.exports = (ctx, action, order) => {
  if (order.hold || order.secure) return;
  const h = ctx.self, dist = order.dist, target = order.target;
  const fighting = target && target === order.focus;
  ${tactics ? `const siege = target && target === order.structure && order.siege && ctx.tick >= 16800 &&
    (target.kind !== 'turret' || order.cover);` : ''}
  if (!fighting && order.structure?.kind === 'turret' && dist(h.position,order.structure.position) <= 1150 && ctx.tick >= nextWard) {
    // A ward order releases a captured Herald. Otherwise it gives the wave siege vision.
    nextWard = ctx.tick + 600;
    action.cast = {slot:'WARD',targetPos:h.position}; return;
  }
  ${tactics ? `if (fighting) {
    const d = dist(h.position,target.position);
    const ult = ctx.myHeroSpec.R, execute = ult.primitives[0], rank = h.skills.R.rank;
    if (execute.id === 'P15' && rank && !h.skills.R.cooldownTicks && h.mana >= ult.manaCostByRank[rank-1] &&
        target.hp * 10000 <= target.maxHp * execute.healthThresholdBps && d <= execute.range) {
      action.cast = {slot:'R',targetUnitId:target.id}; return;
    }
    const ignite = target.hp <= Math.min(220,(12+h.level*3)*5) && d <= 650 ?
      h.summoners.findIndex(s => s.spell === 'ignite' && !s.cooldownTicks) : -1;
    if (ignite >= 0) { action.cast = {slot:ignite ? 'SUMMONER_2' : 'SUMMONER_1',targetUnitId:target.id}; return; }
    const exhaust = d <= 650 && target.hp > 240 ? h.summoners.findIndex(s => s.spell === 'exhaust' && !s.cooldownTicks) : -1;
    if (exhaust >= 0) { action.cast = {slot:exhaust ? 'SUMMONER_2' : 'SUMMONER_1',targetUnitId:target.id}; return; }
    const active = h.inventory.find(i => i && !i.cooldownTicks && (
      i.itemId === 'ghostblade' || i.itemId === 'locket' && d <= 900 ||
      i.itemId === 'gargoyle_plate' && h.hp < h.maxHp*0.75 ||
      i.itemId === 'redemption' && (h.hp < h.maxHp*0.8 || ctx.allies.some(a => a.hp > 0 && a.hp < a.maxHp*0.75 && dist(a.position,h.position) < 750))));
    if (active) { action.cast = {slot:'ITEM_ACTIVE',targetUnitId:active.itemId,targetPos:h.position}; return; }
  }` : ''}
  if (action.cast || h.attackWindupTicks) return;
  const wave = target && target !== order.structure && target.lane;
  for (const slot of ${JSON.stringify(tactics && !tactics.scanUltimate ? ['Q','W'] : ['Q','W','E','R'])}) {
    const state = h.skills[slot];
    if (!state.rank || state.cooldownTicks) continue;
    const skill = ctx.myHeroSpec[slot], p = skill.primitives[0];
    if (h.mana < skill.manaCostByRank[state.rank-1]) continue;
    if (p.id === 'P18') {
      if (fighting && dist(h.position,target.position) <= h.stats.attackRange+120) { action.cast = {slot}; return; }
      continue;
    }
    if (p.id === 'P19') {
      const intruder = order.enemies.find(e => e.attackRange < 400 && dist(h.position,e.position) <= 400);
      const center = intruder || (fighting ? target : undefined);
      if (center && dist(h.position,center.position) <= p.range) {
        const other = order.enemies.find(e => e.id !== center.id && dist(e.position,center.position) <= p.radius*1.5);
        const targetPos = other ? {x:Math.round((center.position.x+other.position.x)/2),y:Math.round((center.position.y+other.position.y)/2)} : center.position;
        action.cast = {slot,targetPos}; return;
      }
      continue;
    }
    if (p.id === 'P17') {
      if ([h,...ctx.allies].some(a => a.hp > 0 && a.hp < a.maxHp*0.78 && dist(h.position,a.position) <= p.radius)) {
        action.cast = {slot}; return;
      }
      continue;
    }
    if (p.id === 'P16' && p.effect.kind === 'ally_arrival') {
      const ally = ctx.allies.find(a => a.hp > 0 && a.hp < a.maxHp*0.65 && dist(h.position,a.position) <= p.range &&
        ctx.sense.visibleEnemies.some(e => dist(e.position,a.position) <= 1000));
      if (ally) { action.cast = {slot,targetUnitId:ally.id}; return; }
      continue;
    }
    if (!target?.hp || target === order.structure${tactics ? ' && !siege' : ''}) continue;
    ${tactics ? `if (p.id === 'P15' && (!fighting || target.hp * 10000 > target.maxHp * p.healthThresholdBps)) continue;` : ''}
    ${tactics ? `if (siege && !skill.primitives.some(v => v.damage && !v.heroesOnly && !['P12','P15'].includes(v.id) ||
        v.id === 'P10' && v.deployable.kind === 'turret' || v.id === 'P16' && v.effect.kind === 'beam')) continue;` : ''}
    // With two more allies alive, spend the takedown mana to clear the wave and pressure structures.
    if (wave && (slot === 'R' || h.mana < h.maxMana*${tactics ? '(order.deathAdvantage >= 2 && !order.threatened ? 0.25 : 0.5)' : '0.25'} || !skill.primitives.some(v => v.damage))) continue;
    if ((wave || fighting && target.hp >= target.maxHp*0.40 && order.alliesNear < 2 && order.request?.targetId !== target.id) &&
        (p.id === 'P07' || p.id === 'P14')) continue;
    if (slot === 'R' && !fighting && !order.epic${tactics ? ' && !siege' : ''}) continue;
    if (p.id === 'P10' && p.deployable.kind === 'ward' && !fighting && !order.epic) continue;
    const reach = p.id === 'P14' ? 850 : p.id === 'P09' ? 750 :
      p.id === 'P07' && fighting ? p.dashDistance+h.stats.attackRange+80 : p.range || p.radius;
    if (dist(h.position,target.position) > reach*${tactics?.castRange ?? 1}) continue;
    let point = target.position;
    if (p.projectileSpeed && target.velocity)
      point = ctx.math.predictIntercept(h.position,point,target.velocity,p.projectileSpeed) || point;
    if (p.blockedByMinions && !wave && ctx.math.isBlockedByMinion(h.position,point,p.width)) continue;
    action.cast = {slot,targetPos:point,targetUnitId:target.id}; return;
  }
};
module.exports.defend = (ctx, action, order) => {
  if (order.secure || (!order.threatened && !ctx.sense.activeSkillshots.length)) return;
  const h = ctx.self, here = h.position, dist = order.dist;
  const circle = ctx.sense.activeSkillshots.some(s => s.side !== order.side && s.primitiveId === 'P04' &&
    s.geometry.shape === 'circle' && dist(here,s.geometry.center) <= s.geometry.radius+43);
  const burst = h.hp+h.shield < h.maxHp*0.35 && order.enemies.some(e => dist(here,e.position) <= 650);
  const summoner = spell => h.summoners.findIndex(s => s.spell === spell && !s.cooldownTicks);
  let slot = h.cleanseable && order.threatened ? summoner('cleanse') : -1;
  if (slot < 0 && (circle || burst)) {
    if (h.hp < h.maxHp*0.35 && h.inventory.some(i => i?.itemId === 'zhonya_hourglass' && !i.cooldownTicks)) {
      action.cast = {slot:'ITEM_ACTIVE',targetUnitId:'zhonya_hourglass'}; return;
    }
    slot = summoner('barrier');
  }
  if (slot < 0 && order.threatened && (h.hp < h.maxHp*0.38 ||
      ctx.allies.some(a => a.hp > 0 && a.hp < a.maxHp*0.38 && dist(here,a.position) <= 850))) slot = summoner('heal');
  if (slot >= 0) action.cast = {slot:slot ? 'SUMMONER_2' : 'SUMMONER_1'};
};
module.exports.reset = () => { nextWard = 0; };`;

const matchups = (tactics: Tactics) => `module.exports = (ctx, action, order) => {
    const s = ctx.self;
    if (order.secure || !s.hp) return;
    for (const threat of ctx.sense.activeSkillshots) {
      if (threat.side === order.side) continue;
      const g = threat.geometry;
      if (threat.primitiveId === 'P04' && g.shape === 'circle' && Math.hypot(s.position.x-g.center.x,s.position.y-g.center.y) <= g.radius + ${tactics.circleMargin}) {
        const x = s.position.x-g.center.x, y = s.position.y-g.center.y, radius = Math.hypot(x,y);
        const dir = radius ? {x,y} : {x:0,y:1};
        action.move = {mode:'step_dir',dir}; action.intentTag='离开红圈';
        delete action.cast;
        if (threat.ticksToImpact*s.stats.moveSpeed/10 < g.radius+45-radius) {
          const flash = s.summoners.findIndex(spell => spell.spell === 'flash' && !spell.cooldownTicks);
          const length = Math.hypot(dir.x,dir.y);
          const landing = {x:Math.round(s.position.x+dir.x*425/length),y:Math.round(s.position.y+dir.y*425/length)};
          if (flash >= 0 && ctx.nav.isWalkable(landing))
            action.cast = {slot:flash ? 'SUMMONER_2':'SUMMONER_1',targetPos:landing};
        }
        return;
      }
      if (threat.primitiveId === 'P03' && g.shape === 'line') {
        const length = Math.hypot(g.direction.x,g.direction.y) || 1;
        const dx = g.direction.x/length, dy = g.direction.y/length;
        const cross = p => (p.y-threat.position.y)*dx - (p.x-threat.position.x)*dy;
        const distance = p => Math.abs(cross(p));
        const along = p => (p.x-threat.position.x)*dx + (p.y-threat.position.y)*dy;
        if (along(s.position) < 0 || along(s.position) > g.range || distance(s.position) > g.width+${tactics.hookMargin}) continue;
        const blocker = ctx.sense.minions.find(m => m.side === order.side && m.hp && along(m.position)>0 &&
          along(m.position)<along(s.position) && distance(m.position) <= g.width/2+27);
        const sign = cross(s.position) < 0 ? -1 : 1;
        delete action.cast;
        action.move = blocker ? {mode:'path_to',target:{x:Math.max(0,Math.min(${RIFT_MAP_SPEC.width},Math.round(blocker.position.x+dx*100))),y:Math.max(0,Math.min(${RIFT_MAP_SPEC.height},Math.round(blocker.position.y+dy*100)))}} :
          {mode:'step_dir',dir:{x:Math.round(-dy*100*sign),y:Math.round(dx*100*sign)}}; action.intentTag='避开弹道'; return;
      }
    }
    const enemy = order.focus;
    if (s.hp > 0 && s.hp + s.shield < s.maxHp*0.17 && enemy && order.dist(s.position,enemy.position) <= 600) {
      const flash = s.summoners.findIndex(spell => spell.spell === 'flash' && !spell.cooldownTicks);
      const d = order.dist(s.position,order.fountain);
      if (flash >= 0 && d > 425) {
        const landing = {x:Math.round(s.position.x+(order.fountain.x-s.position.x)*425/d),
          y:Math.round(s.position.y+(order.fountain.y-s.position.y)*425/d)};
        if (ctx.nav.isWalkable(landing)) action.cast = {slot:flash ? 'SUMMONER_2' : 'SUMMONER_1',targetPos:landing};
      }
    }
  };`;
const comms = (tactics: Tactics, lol = false) => `let lastPingTick = -100, lastPlanIntent = '';
${lol ? `const epicKinds = ['baron','elemental_dragon','elder_dragon','herald','voidgrubs'];
let pushId;
const knownAtLock = new Set(), attempted = new Set();
function propose(intent,target,invitedSeats) {
  return {kind:'PROPOSE',intent,rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats};
}
` : ''}module.exports = (ctx, order) => {
    const {self:s, allies, sense, tick, comms}=ctx, {dist, focus:threat, defense}=order, c=comms.activeContract;
    const gapTo=t=>dist(s.position,t.position);
    if (tick < lastPingTick) { lastPingTick = -100; lastPlanIntent = ''; }
    if (!s.hp) return;
    const contracts = comms.activeContracts?.length ? comms.activeContracts : (c ? [c] : []);
    const pending = (${lol ? 'true' : 'false'}
      ? contracts.find(k => k.status === 'PENDING' && k.request.invitedSeats.includes(s.seatId) && !k.responses.some(r => r.seatId === s.seatId))
      : (c?.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId === s.seatId) ? c : undefined));
    if (pending) {
      const req=pending.request, intent=req.intent;
      const pit=intent==='CONTEST_DRAGON' || intent==='START_BARON';
      const travel=req.kind==='PROPOSE'?dist(s.position,req.rallyPos):0;
      const trapped=(!pit && travel>4500 ${lol ? '&& !order.tpCall' : ''}) ${lol ? "|| pit && defense || !order.tpCall && order.laneDuty && intent==='CONTEST_DRAGON' && travel>5500" : ''};
      const reason=order.longGank?'WAVE_TRAPPED':s.hp<s.maxHp*${tactics.engageHealth} || ${lol ? "(['mana','energy'].includes(s.resourceType) && (s.resource??s.mana)<20)" : 's.mana<20'}?'LOW_HP_MP':trapped?'WAVE_TRAPPED':undefined;
      return reason ? {kind:'REJECT',proposalId:pending.proposalId,reason} :
        {kind:'ACK',proposalId:pending.proposalId,readyInTicks:Math.min(${tactics.readyTicks},s.attackCooldownTicks)};
    }
    const pingFallback = (boss) => {
      if (c || tick - lastPingTick < 40) return;
      if (s.hp < s.maxHp * 0.35 && order.enemiesNear > 0 && order.fountain) {
        lastPingTick = tick;
        return { kind: 'PING', pingKind: 'RETREAT', pos: order.fountain };
      }
      const board = comms.board || [];
      const missingReported = new Set(board.filter(m => m.operation.kind === 'PING' && m.operation.pingKind === 'ENEMY_MISSING' && tick - m.tick <= 120).map(m => m.operation.seatId));
      const missing = Object.entries(sense.lastSeenEnemies || {}).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
        .find(([seatId, rec]) => rec.elapsedTicks >= 160 && rec.elapsedTicks <= 240 && !missingReported.has(seatId));
      if (missing) {
        lastPingTick = tick;
        return { kind: 'PING', pingKind: 'ENEMY_MISSING', seatId: missing[0] };
      }
      if (tick - lastPingTick >= 160) {
        const planIntent = defense ? 'DEFEND_STRUCTURE' : order.siege ? 'PUSH_TOWER' :
          boss ? (boss.kind === 'voidgrubs' ? 'CONTEST_GRUBS' : boss.kind === 'herald' ? 'CONTEST_HERALD' : boss.kind.endsWith('dragon') ? 'CONTEST_DRAGON' : 'START_BARON') : 'GROUP';
        if (planIntent !== lastPlanIntent || tick - lastPingTick >= 300) {
          lastPingTick = tick; lastPlanIntent = planIntent;
          const pos = order.anchor && { x: Math.max(0, Math.min(16000, Math.round(order.anchor.x))), y: Math.max(0, Math.min(16000, Math.round(order.anchor.y))) };
          return { kind: 'PING', pingKind: 'PLAN', intent: planIntent, ...(pos && { targetPos: pos }) };
        }
      }
    };
    ${lol ? `const push = c?.status === 'LOCKED_CONTRACT' && c.request.intent === 'PUSH_TOWER';
    if (pushId !== (push && c.proposalId)) {
      pushId = push && c.proposalId;
      knownAtLock.clear(); attempted.clear();
      if (push && tick <= c.lockedTick+1) {
        for (const m of sense.monsters) if (m.hp > 0 && epicKinds.includes(m.kind)) knownAtLock.add(m.id);
      }
    }
    if (tick < comms.nextInitiationTick || c && (!push || tick < c.executeTick+60)) return pingFallback();
    if (push) {
      const danger = sense.visibleEnemies.find(e => e.hp > 0 && gapTo(e) <= Math.max(750,(e.attackRange || 550)+200));
      if (danger && s.hp < s.maxHp*${tactics.engageHealth} && allies.some(a => a.hp > 0 && gapTo(a) <= 3500))
        return {kind:'SOS',threatId:danger.id};
      if (defense) return;
      const fresh = sense.monsters.filter(m => m.hp > 0 && epicKinds.includes(m.kind) && !knownAtLock.has(m.id) && !attempted.has(m.id))
        .sort((a,b) => gapTo(a)-gapTo(b));
      for (const m of fresh) {
        const invitedSeats = allies.filter(a => a.hp > a.maxHp*0.4 && dist(a.position,m.position) <= 4200).map(a => a.seatId);
        if (!invitedSeats.length) continue;
        attempted.add(m.id);
        return propose(m.kind.endsWith('dragon')?'CONTEST_DRAGON':'START_BARON',m,invitedSeats);
      }
      return;
    }` : 'if (c || tick < comms.nextInitiationTick) return pingFallback();'}
    ${lol ? `if (order.diveCandidate && !defense) {
      const d=order.diveCandidate;
      if (d.invitedSeats.length) return {...propose('DIVE_TOWER',d.target,d.invitedSeats),needTag:'TANK_TOWER',anchorSeat:d.anchorSeat};
    }
    if (order.crossMapTrade) {
      const t=order.crossMapTrade, invitedSeats=allies.filter(a=>a.hp && dist(a.position,t.position)<2400).map(a=>a.seatId);
      if (invitedSeats.length) return propose(t.kind==='turret'?'PUSH_TOWER':t.homeSide?'INVADE_BUFF':'START_BARON',t,invitedSeats);
    }` : ''}
    if (threat && s.hp < s.maxHp*${tactics.engageHealth}) return {kind:'SOS',threatId:threat.id};
    const boss = ${lol ? '!defense && ' : ''}order.obj && ${lol ? 'epicKinds' : "['baron','elemental_dragon','elder_dragon','herald','voidgrubs']"}.includes(order.obj.kind) ? order.obj : undefined;
    ${lol ? "const earlyDragon=boss?.kind==='elemental_dragon' && tick<24000;" : ''}
    const passiveHold = ${lol ? "order.lanePhase && order.role !== 'support' && (order.hold || order.holdForFarm || order.avoidTrade || order.declinedTrade || order.laneDisengage)" : 'false'};
    const pick = threat && (order.enemiesNear < order.alliesNear || threat.hp < threat.maxHp*0.55);
    const target = boss || (pick && threat) || (order.structureCover && order.structure);
    if (!target) return pingFallback(boss);
    const respondRange = a => target === threat ? (s.lolRules && a.seatId[1] === '2' ? 4200 : 2000) : ${lol ? "earlyDragon ? 5400 : 4200" : '4200'};
    const localObjective = boss && (boss.kind === 'herald' || boss.kind === 'voidgrubs');
    const teamObjective = boss && !localObjective${lol ? " && !earlyDragon" : ''};
    const invited = allies.filter(a=>teamObjective || a.hp>a.maxHp*0.4 && dist(a.position,target.position)<respondRange(a))
      .sort((a,b)=>dist(a.position,target.position)-dist(b.position,target.position)).slice(0,teamObjective ? 4 : ${lol ? "earlyDragon ? 3 : 2" : '2'}).map(a=>a.seatId);
    if (target === threat && passiveHold && !invited.some(id => id[1] !== '5')) return pingFallback(boss);
    if (invited.length) return {kind:'PROPOSE',intent:boss ? (boss.kind==='baron'${lol ? " || localObjective" : ''}?'START_BARON':localObjective?'PUSH_TOWER':'CONTEST_DRAGON') :
      target===threat?'GANK':'PUSH_TOWER',rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats:invited};
    return pingFallback(boss);
  };`;
const starter: WorkspaceFiles = {
  'index.js': entry(true),
  'coach.js': formation(),
  'jungle.js': jungle(false),
  'base.js': base(),
  'heroes/_archetypes.js': casts(),
  'matchups/index.js': '// Add reactions to visible skillshots here.\nmodule.exports = () => {};',
  'comms.js': comms(defaultTactics),
};
export function buildTacticianModules(tactics: Tactics = defaultTactics): WorkspaceFiles {
  return { 'coach.js': formation(tactics), 'jungle.js': jungle(false), 'base.js': base(tactics),
    'heroes/_archetypes.js': casts(tactics), 'matchups/index.js': matchups(tactics), 'comms.js': comms(tactics) };
}
const pro = { 'index.js': entry(true), ...buildTacticianModules() };
const lolShopModule = () => `// Itemization, kit classification, counter-building, consumables, and fountain opening buy.
const builds = ${JSON.stringify(builds)};
const roleHints = require('./roles');
const spawnFountains = ${JSON.stringify({ blue: RIFT_MAP_SPEC.bases.blue.fountain, red: RIFT_MAP_SPEC.bases.red.fountain })};
let rosterSelf, enemySuppression, facedSuppression;
let archetype, starter, build, appliedCounter;
let equipped = false, openingMove, openingCost;
const state = { nextCombine: Infinity, fullyBuilt: false };
const catalog = new Map();

function item(ctx, id) {
  if (!catalog.has(id)) {
    const spec = ctx.shop.getItem(id);
    catalog.set(id, { tier: spec.tier, gold: spec.gold, recipe: spec.recipe });
  }
  return catalog.get(id);
}

function skillDamages(p) {
  return [p.damage, p.openingDamage, p.bonusDamage, p.wallDamage, p.effect?.damage, ...(p.stages?.map(s => s.damage) || [])];
}
function scalesWith(p, keys, rankOnly) {
  return skillDamages(p).some(d => d && (keys.some(key => d[key] > 0 || d[key + 'ByRank']?.some(v => v > 0)) ||
    rankOnly && d[rankOnly]?.some(v => v > 0)));
}
const hasAdScaling = p => scalesWith(p, ['attackDamageBps', 'bonusAttackDamageBps'], 'lethalityBpsByRank');
const hasTankScaling = p => scalesWith(p, ['armorBps', 'bonusArmorBps', 'maxHealthBps', 'bonusHealthBps']);

function kitProfile(kit) {
  let phys = 0, mag = 0, apSum = 0;
  for (const p of kit) for (const d of skillDamages(p)) {
    if (!d) continue;
    const apBps = Math.max(d.abilityPowerBps || 0, ...(d.abilityPowerBpsByRank || [0]));
    apSum += apBps;
    if (!(d.base > 0) && !(d.attackDamageBps > 0) && !(d.bonusAttackDamageBps > 0) && !(apBps > 0) && !d.baseByRank?.some(v => v > 0)) continue;
    if (d.type === 'physical') phys++;
    else if (d.type === 'magic') mag++;
  }
  return { phys, mag, apSum };
}

function classify(ctx, role) {
  const {championId,resourceType,stats}=ctx.self, melee=stats.attackRange<350;
  const kit=['Q','W','E','R'].flatMap(k=>ctx.myHeroSpec[k].primitives);
  const ad=kit.some(hasAdScaling) || ['fury','ammo'].includes(resourceType);
  const {phys,mag,apSum}=kitProfile(kit), ap=apSum>=4000, hint=roleHints[championId];
  const kitClass=hint==='hook_engage' || kit.some(hasTankScaling)?'Tank':
    ['artillery_mage','control_orb'].includes(hint)?'Mage':['hyper_adc','poke_adc'].includes(hint)?'Marksman':
    hint==='assassin_shadow'?'Assassin':['juggernaut','diver','skirmisher_wind'].includes(hint)?'Fighter':undefined;
  const cls=rosterSelf?.class || kitClass, apClass=melee?'apFighter':'mage';
  if (melee && kit.some(p=>skillDamages(p).some(d=>d?.lethalityBpsByRank?.some(v=>v>0)))) archetype='assassin';
  else if (role==='support') archetype=melee || rosterSelf?.class==='Tank' || hint==='hook_engage'?'meleeSupport':'rangedSupport';
  else if (cls==='Tank') archetype=hint==='control_orb'?'apFighter':'tank';
  else if (cls==='Mage') archetype=apClass;
  else if (cls==='Marksman') archetype=!ad && ap?'mage':'marksman';
  else if (cls==='Assassin') archetype=ap && (!ad || mag>phys)?apClass:'assassin';
  else if (cls==='Fighter') archetype=!ad && ap && championId!=='nasus' || championId==='mordekaiser'?'apFighter':'fighter';
  else if (!ad) archetype=melee?(ap && !kit.some(hasTankScaling)?'apFighter':'tank'):'mage';
  else archetype=stats.attackRange>=400?'marksman':'fighter';
  starter=role==='support' || archetype==='tank'?'ruby_crystal':['mage','apFighter'].includes(archetype)?'amp_tome':'long_sword';
  build = builds[archetype];
  if (role === 'support' && archetype === 'assassin') build = ['umbral_glaive', ...build.slice(1)];
  if (ctx.self.championId === 'cassiopeia') {
    build = build.filter(id => item(ctx, id).tier !== 'boots');
    if (!build.includes('rylai_scepter')) build = [...build, 'rylai_scepter'];
  }
}

const pen = { marksman: 'lord_dominiks_regards', assassin: 'serylda_grudge', fighter: 'black_cleaver' };
function counterItem(stat) {
  const support=archetype.endsWith('Support'), physical=pen[archetype], apCarry=['mage','apFighter'].includes(archetype), tank=['tank','meleeSupport'].includes(archetype);
  if (stat === 'qss_tenacity') return enemySuppression || facedSuppression ? physical ? 'mercurial_scimitar' : 'quicksilver_sash' : 'mercury_treads';
  if (stat === 'armor_pen' || stat === 'penetration' && physical) return physical;
  if (stat === 'magic_pen' || stat === 'penetration') return apCarry ? 'void_staff' : undefined;
  if (stat === 'anti_heal') {
    if (archetype === 'marksman' || archetype === 'assassin') return 'mortal_reminder';
    if (archetype === 'fighter' || archetype === 'tank') return 'thornmail';
    if (apCarry || support) return apCarry ? 'morellonomicon' : 'chemtech_putrifier';
  }
  if (stat === 'zhonya_rush') return physical ? 'guardian_angel' : support || apCarry ? 'zhonya_hourglass' : undefined;
  if (stat === 'anti_shield') return archetype === 'assassin' ? 'serpents_fang' : undefined;
  if (stat === 'armor_defense') return tank ? 'randuin_omen' : archetype === 'fighter' ? 'death_dance' : apCarry ? 'zhonya_hourglass' : undefined;
  if (stat === 'mr_defense') return tank ? 'kaenic_rookern' : physical ? 'maw_of_malmortius' : apCarry ? 'banshees_veil' : undefined;
}

function adapt(ctx, order, owns) {
  const counter = facedSuppression && counterItem('qss_tenacity') || counterItem(order.directive.recommendedCounterStat) || counterItem(order.scoutedCounter);
  if (!counter || counter === appliedCounter) return;
  const next = build.slice(), boots = next.findIndex(id => item(ctx, id).tier === 'boots');
  if (counter === 'mercury_treads') {
    if (boots >= 0 && !owns(next[boots])) next[boots] = counter;
    else return;
  } else {
    const groups = ctx.shop.exclusiveGroups ? ctx.shop.exclusiveGroups(counter) : [];
    const sharesGroup = id => id !== counter && groups.some(g => ctx.shop.exclusiveGroups(id).includes(g));
    if (groups.length && ctx.self.inventory.some(s => s && item(ctx, s.itemId).tier === 'finished' && sharesGroup(s.itemId))) {
      appliedCounter = counter;
      return;
    }
    // Move an existing counter forward, or replace a conflicting/unfinished non-boot goal.
    let index = next.indexOf(counter);
    if (index < 0 && groups.length) index = next.findIndex((id, i) => i !== boots && !owns(id) && sharesGroup(id));
    if (index < 0) index = next.findLastIndex((id, i) => i !== boots && !owns(id));
    if (index >= 0) {
      next.splice(index, 1);
      next.splice(order.directive.recommendedCounterStat === 'zhonya_rush' ? 0 : 2, 0, counter);
    }
  }
  build = next;
  appliedCounter = counter;
}

// Only count orders actually issued in the shop. Passive income can arrive between failed buys.
const buyAttempts = new Map();
let lastShopBag, lastShopGold;
function observeShop(h) {
  const bag = h.inventory.map(slot => slot?.itemId || '').join('/');
  if (bag !== lastShopBag || h.gold < lastShopGold) {
    buyAttempts.clear();
    state.fullyBuilt = false;
  }
  lastShopBag = bag;
  lastShopGold = h.gold;
}
function canTryBuy(id) { return (buyAttempts.get(id) || 0) < 3; }
// A sale and its replacement span two ticks. Off-site recall probes must not commit a sale.
const boughtHere = new Set();
let replaceSlot, lastShopTick;
function recordOrder(h, op) {
  if (h.lolRules && op?.op === 'buy') {
    buyAttempts.set(op.itemId, (buyAttempts.get(op.itemId) || 0) + 1);
    boughtHere.add(op.itemId);
  }
  return op;
}

function startVisit(ctx, order) {
  if (!order.atShop) return;
  if (lastShopTick === undefined || ctx.tick > lastShopTick + 1) {
    boughtHere.clear();
    replaceSlot = undefined;
  }
  lastShopTick = ctx.tick;
  const next = replaceSlot;
  replaceSlot = undefined;
  if (next && !ctx.self.inventory[next.slot] && ctx.shop.canBuy(next.id, ctx.self.gold))
    return { op: 'buy', itemId: next.id };
}
function makeRoom(ctx, order, goal, completed) {
  const h = ctx.self, reserved = new Set(), missing = [];
  // A full bag hides loose components from buildPath. Reserve each owned copy once.
  function visit(id) {
    const i = h.inventory.findIndex((s, i) => s.itemId === id && !reserved.has(i));
    if (i >= 0) { reserved.add(i); return; }
    if (canTryBuy(id) && !(id === 'sapphire_crystal' && h.resourceType && !['mana','ammo'].includes(h.resourceType))) missing.push(id);
    for (const sub of item(ctx, id).recipe) visit(sub);
  }
  visit(goal);
  const spares = [];
  for (const [slot, s] of h.inventory.entries()) {
    const id = s.itemId, part = item(ctx, id);
    if (reserved.has(slot) || build.includes(id) || order.atShop && boughtHere.has(id) ||
        ['world_atlas','runic_compass','bounty_of_worlds'].includes(id) ||
        id === 'refillable_potion' && completed < 3 && h.level < 11 ||
        part.tier !== 'basic' && part.tier !== 'intermediate') continue;
    spares.push({slot, value:id.startsWith('dorans_') ? 0 : part.gold});
  }
  spares.sort((a,b) => a.value-b.value || a.slot-b.slot);
  for (const id of missing) {
    if (id !== goal && ctx.shop.goldNeeded(id) > h.gold) continue;
    if (ctx.shop.canBuy(id, h.gold)) return {op:'buy', itemId:id};
    const spare = spares.find(s => ctx.shop.canBuy(id, h.gold, s.slot));
    if (!spare) continue;
    if (order.atShop) replaceSlot = {slot:spare.slot, id};
    return {op:'sell', slotIndex:spare.slot};
  }
}

function purchase(ctx, order, openingItem) {
  const h=ctx.self, {inventory, gold, level, lolRules}=h, {role}=order;
  const replacement = startVisit(ctx, order);
  if (replacement) return replacement;
  const buy=itemId=>({op:'buy',itemId});
  const inspect=id=>item(ctx,id);
  if (!build) classify(ctx, role);
  if (!equipped && !inventory.some(Boolean) && canTryBuy(openingItem || starter)) {
    const first = openingItem || starter;
    if (gold >= ctx.shop.goldNeeded(first)) return buy(first);
    return;
  }
  const owns = id => inventory.some(slot => slot?.itemId === id);
  adapt(ctx, order, owns);
  const groupConflict = id => lolRules && ctx.shop.exclusiveGroups && ctx.shop.exclusiveGroups(id).some(g =>
    g !== 'boots' && inventory.some(s => s && s.itemId !== id && inspect(s.itemId).tier === 'finished' && ctx.shop.exclusiveGroups(s.itemId).includes(g)));
  if (lolRules && role === 'support' && h.trinket === 'stealth_ward' &&
      (owns('runic_compass') || owns('bounty_of_worlds'))) return { op: 'swap_trinket', trinket: 'oracle_lens' };
  const goals = build.filter(id => !owns(id) && canTryBuy(id) && !groupConflict(id));
  state.fullyBuilt = !goals.length;
  const free = inventory.includes(null);
  state.nextCombine = goals.length ? ctx.shop.goldNeeded(goals[0]) : Infinity;
  for (const [index, goal] of goals.entries()) {
    const goalCost = ctx.shop.goldNeeded(goal);
    // Later goals may spend spare cash, but must leave the primary goal's ingredients intact.
    if ((!index || free && goalCost === inspect(goal).gold) &&
        goalCost <= gold && (free || goalCost < inspect(goal).gold) && ctx.shop.canBuy(goal, gold)) return buy(goal);
    if (index && !free) break;
    const parts = ctx.shop.buildPath(goal).filter(id => id !== goal && canTryBuy(id) &&
      !(id === 'sapphire_crystal' && h.resourceType && !['mana', 'ammo'].includes(h.resourceType)));
    const ordered = parts.filter(id => inspect(id).tier !== 'basic').concat(parts.filter(id => inspect(id).tier === 'basic'));
    for (const id of ordered) {
      const cost = ctx.shop.goldNeeded(id);
      if (index && (owns(id) || cost < inspect(id).gold)) continue;
      if (cost <= gold && (free || cost < inspect(id).gold) && ctx.shop.canBuy(id, gold)) return buy(id);
    }
  }
  const needsWard = free && gold >= 75 && !owns('control_ward') && !ctx.sense.wards.some(w => w.owner === h.seatId && w.kind === 'control');
  if (role === 'support' && level < 4 && needsWard) return buy('control_ward');
  if (lolRules && level <= 7 && free && gold >= 50 && gold < (level === 1 ? 300 : 150) &&
      (level > 1 || inventory.filter(Boolean).length === 1) &&
      !owns('health_potion') && !owns('refillable_potion') && !(h.potionTicksRemaining > 0) && canTryBuy('health_potion')) return buy('health_potion');
  if (lolRules && level >= 2 && level <= 8 && free && gold >= 150 && gold < 450 &&
      !owns('health_potion') && !owns('refillable_potion') && canTryBuy('refillable_potion')) return buy('refillable_potion');
  const completed = lolRules ? inventory.filter(s => s && ['finished', 'boots'].includes(inspect(s.itemId).tier)).length : 0;
  if (lolRules && (role === 'support' || role === 'jungle') && level >= 4 && needsWard && (!goals.length || gold + 75 < state.nextCombine)) return buy('control_ward');
  if (!free && goals.length) {
    const sale = makeRoom(ctx, order, goals[0], completed);
    if (sale) return sale;
  }
  if (lolRules && level >= 9 && !(h.elixirTicksRemaining > 0) && gold >= 500 &&
      (!goals.length || completed >= 5 || !free && gold >= 2000)) {
    const elixir = ['mage', 'apFighter', 'rangedSupport'].includes(archetype) ? 'elixir_of_sorcery' :
      ['tank', 'meleeSupport'].includes(archetype) ? 'elixir_of_iron' : 'elixir_of_wrath';
    if (canTryBuy(elixir)) return buy(elixir);
  }
}

// Buy on the way out of fountain. Once equipped, use the normal wave, combat and objective decisions.
function opening(ctx, openingItem) {
  if (equipped) return;
  const h = ctx.self;
  if (h.inventory.some(Boolean)) { equipped = true; return; }
  const side = h.seatId[0] === 'B' ? 'blue' : 'red';
  const fountain = spawnFountains[side];
  const shopRadius = h.lolRules ? fountain.radius / 4 : fountain.radius;
  const distance = Math.hypot(h.position.x - fountain.center.x, h.position.y - fountain.center.y);
  if (distance > shopRadius) { equipped = distance > fountain.radius; return; }
  if (!h.hp || h.hp < h.maxHp * 0.85 || ctx.sense.visibleEnemies.length || ctx.sense.activeSkillshots.length || ctx.comms.activeContract) return;
  if (!openingMove) {
    const role = ['top', 'jungle', 'mid', 'bot', 'support'][Number(h.seatId[1]) - 1];
    if (!build) classify(ctx, role);
    const first = openingItem || starter;
    openingCost = ctx.shop.goldNeeded(first);
    openingMove = {
      move: { mode: 'stop' },
      shopOp: { op: 'buy', itemId: first },
      intentTag: role === 'jungle' ? '前往野区' : '分路上线',
    };
  }
  if (h.gold < openingCost) return;
  if (!h.lolRules) return openingMove;
  observeShop(h);
  if (canTryBuy(openingMove.shopOp.itemId)) {
    recordOrder(h, openingMove.shopOp);
    return openingMove;
  }
}

function noteSuppression() { facedSuppression = true; }

function reset(init) {
  rosterSelf = init?.roster?.[init.seatId];
  facedSuppression = false;
  enemySuppression = Object.values(init?.roster || {}).some(e =>
    e.seatId[0] !== init.seatId[0] && ['malzahar', 'skarner', 'urgot', 'warwick'].includes(e.championId));
  buyAttempts.clear();
  lastShopBag = lastShopGold = undefined;
  boughtHere.clear();
  lastShopTick = replaceSlot = undefined;
  build = undefined;
  state.nextCombine = Infinity;
  state.fullyBuilt = false;
  equipped = false;
  openingMove = undefined;
  appliedCounter = undefined;
}

module.exports = { state, observeShop, recordOrder, purchase, opening, noteSuppression, reset };
`;

const lolRecallModule = () => `// Recall safety, active-channel dodge, fountain shelter/regen, Teleport return, and disengagement.
const walkTo = target => ({ mode: 'path_to', target });
const stopMove = () => ({ mode: 'stop' });
const { max, min, hypot } = Math;
const spellSlot=i=>i?'SUMMONER_2':'SUMMONER_1';
const {threatens,movementLocked,mobilityBlocked} = require('./teamfight');
const readyTeleport=h=>movementLocked(h) || h.silencedTicks>1 ? -1 : h.summoners.findIndex(s=>s.spell==='teleport' && !s.cooldownTicks);
const shop = require('./shop');

const state = { resetting: false, regroupUntil: 0, leavingShop: false, spacingTarget: undefined };
let recallAttempt=-2, retryRecallAt=0, channelHp=0, cancelReason;

function interpolate(a,b,k) {
  return {x:Math.round(a.x+(b.x-a.x)*k), y:Math.round(a.y+(b.y-a.y)*k)};
}
function defensiveAuto(h,order,gapTo) {
  if (h.attackCooldownTicks || h.attackWindupTicks || h.hp<h.maxHp*.32) return;
  return (order.wave || []).reduce((best,m)=>m.hp && gapTo(m)<=h.stats.attackRange+27 && (!best || m.hp<best.hp)?m:best,undefined);
}
function safeToRecall(ctx, o) {
  const { self: h, sense, tick } = ctx, pos = h.position, gapTo = m => o.dist(pos, m.position);
  if (movementLocked(h)) return false;
  const left = h.recallTicksRemaining;
  if (!left && (o.nearFountain || tick < retryRecallAt || o.threatened || o.knownTurrets?.some(t => gapTo(t) <= 870))) return false;
  if (o.tower && (o.tower.aggroTargetId === h.id || !o.cover && gapTo(o.tower) <= 850)) return false;
  function canInterrupt(e) {
    if (!e.hp) return false;
    const gap = gapTo(e), v = e.velocity;
    if (left) return gap < 750 && (left > 12 || gap <= (e.attackRange || 450) + ${HERO_COLLISION_RADIUS} + hypot(v.x, v.y) * left);
    const closing = -((e.position.x - pos.x) * v.x + (e.position.y - pos.y) * v.y) / max(1, gap);
    return gap <= 1350 || closing > 0 && gap <= min(2400, (e.attackRange || 450) + closing * (h.baronBuffTicksRemaining>0?80:160));
  }
  if (sense.activeSkillshots.some(s => threatens(s, o.side, pos, min(left || 12, 12))) || sense.visibleEnemies.some(canInterrupt)) return false;
  if (left) return left <= 2 || !sense.minions.some(m => m.hp && m.side !== o.side && m.targetId === h.id && gapTo(m) <= 650 && h.shield < (m.kind === 'siege' || m.kind === 'super' ? 40 : 20));
  return !sense.companions?.some(p => p.side !== o.side && p.kind === 'pet' && gapTo(p) <= 650) &&
    !sense.minions.some(m => m.hp && m.side !== o.side && (m.targetId === h.id && gapTo(m) <= 650 || !m.targetId && gapTo(m) <= 550)) &&
    !sense.monsters.some(m => m.hp > 0 && m.hp < m.maxHp && gapTo(m) <= (m.kind === 'baron' ? 955 : 650)) &&
    !Object.values(sense.lastSeenEnemies).some(e => e.elapsedTicks < 60 && gapTo(e) <= 900);
}

// Share the last damage sample when consecutive waiting ticks switch branches.
function waitingUnderFire(ctx) {
  const last=state.waitSample, tick=ctx.tick, hp=ctx.self.hp;
  if (last?.tick===tick) return tick<last.until;
  const until=last?.tick===tick-1 ? (hp<last.hp ? tick+35 : last.until) : 0;
  state.waitSample={tick,hp,until};
  return tick<until;
}

function fallBack(ctx, order, low) {
  // Keep an active retreat visible to the later combat pass across the headcount boundary.
  order.disengaging = true;
  if (order.holdWave) order.laneDisengage = true;
  const exit = order.escapeTower?.(true);
  if (exit) return exit;
  const h=ctx.self, here=h.position, {dist, fountain, retreat, enemies}=order;
  const gapTo=m=>dist(here,m.position);
  const target = retreat && (!low || dist(here, fountain) > dist(retreat, fountain) + 120 && dist(here, retreat) > 240) ? retreat : fountain;
  const action = { move: walkTo(target), intentTag: low ? '脱战补给' : '等待队友' };
  order.hold = true;
  if (!low) {
    if (!state.spacingTarget && !state.regroupUntil) state.regroupUntil = ctx.tick + (order.lanePhase && order.role !== 'support' ? 48 : 100);
    // Taking damage can invalidate the ranged standoff even without an enemy auto in reach.
    const underFire=waitingUnderFire(ctx);
    if (dist(here, target) <= 100 || !underFire && enemies.length && enemies.every(e =>
        gapTo(e) > max(850, (e.attackRange || 550) + 300)) && !order.minionAggro) {
      action.move = stopMove();
      if (!h.attackCooldownTicks && !h.attackWindupTicks && h.hp >= h.maxHp * 0.32) {
        const ownTower = ctx.sense.structures.some(u => u.side === order.side && u.kind === 'turret' && u.hp > 0 && gapTo(u) <= 450);
        const creep=defensiveAuto(h,order,gapTo);
        const invader = !creep && ownTower && enemies.find(e => e.hp > 0 && gapTo(e) <= h.stats.attackRange + 43 && !order.protectedFoe?.(e));
        const pick = creep || invader;
        if (pick) action.cast = { slot: 'AA', targetUnitId: pick.id };
      }
    }
    return action;
  }
  if (h.stasisTicks>1) return action;
  const enemy = enemies.find(e => gapTo(e) <= 650);
  if (safeToRecall(ctx, order)) return { move: { mode: 'recall' }, intentTag: '重整补给' };
  const active = h.inventory.find(i => i && !i.cooldownTicks &&
    ['locket', 'gargoyle_plate', 'redemption', 'ghostblade'].includes(i.itemId));
  if (active) action.cast = { slot: 'ITEM_ACTIVE', targetUnitId: active.itemId, targetPos: here };
  else if (enemy) {
    const ghost = h.lolRules ? h.summoners.findIndex(s => s.spell === 'ghost' && !s.cooldownTicks) : -1;
    if (ghost >= 0) action.instantCast = { slot: spellSlot(ghost) };
    const spell = h.summoners.findIndex(s => !s.cooldownTicks && (s.spell==='exhaust' ||
      s.spell==='flash' && !movementLocked(h) && !(h.silencedTicks>1)));
    if (!action.instantCast && spell >= 0) action.cast = h.summoners[spell].spell === 'flash' ?
      { slot: spellSlot(spell), targetPos: target } :
      { slot: spellSlot(spell), targetUnitId: enemy.id };
  }
  if (!action.cast && order.threatened) {
    for (const slot of ['E', 'W', 'Q']) {
      const skill = ctx.myHeroSpec[slot], skillState = h.skills[slot], p = skill.primitives[0];
      const cost = skill.manaCostByRank[skillState.rank - 1] || 0;
      if (!skillState.rank || skillState.cooldownTicks || skillState.charges===0 || mobilityBlocked(h,slot,skill,ctx.tick) ||
          (h.resourceType === 'ammo' ? h.mana < cost : (!h.resourceType || h.resourceType === 'mana' || h.resourceType === 'energy') && (h.resource ?? h.mana) < cost)) continue;
      if (slot === 'E' && h.championId === 'akshan' && !(skillState.recastUntil > ctx.tick)) continue;
      if (p.id === 'P07' && skill.targeting === 'unit') {
        const ally = skill.targetTeam === 'ally';
        let anchor, best = dist(here, target);
        for (const u of ally ? ctx.allies : ctx.sense.minions) {
          if (!u.hp || !ally && u.side === order.side || gapTo(u) > p.range) continue;
          const remaining = dist(u.position, target);
          if (remaining >= best || enemy && dist(u.position, enemy.position) <= gapTo(enemy) || !order.safeLanding(u.position)) continue;
          anchor = u; best = remaining;
        }
        if (!anchor) continue;
        action.cast = { slot, targetUnitId: anchor.id, targetPos: anchor.position };
        break;
      }
      if (p.id === 'P07' || p.id === 'P14') { action.cast = { slot, targetPos: target }; break; }
      if (enemy && p.control && gapTo(enemy) <= p.range) { action.cast = { slot, targetPos: enemy.position, targetUnitId: enemy.id }; break; }
    }
  }
  return action;
}

function fountainShelter(ctx, order) {
  const {fountain, dist, atShop}=order, {x,y}=fountain, r=Math.floor(order.shopRadius*.85), here=ctx.self.position;
  const safe = p => !ctx.sense.activeSkillshots.some(s => threatens(s, order.side, p, 12));
  const safeStep = p => {
    if (!safe(p) || !ctx.nav.isWalkable(p)) return false;
    const leg = ctx.nav.findPath(here, p)[0] || p, gap = dist(here, leg);
    const step = gap ? Math.min(1, ctx.self.stats.moveSpeed / 10 / gap) : 0;
    return !safe(here) || safe({ x: here.x + (leg.x - here.x) * step, y: here.y + (leg.y - here.y) * step });
  };
  if (!atShop && safeStep(fountain)) return fountain;
  const places = [fountain, { x: x - r, y }, { x: x + r, y }, { x, y: y - r }, { x, y: y + r }];
  if (atShop) places.unshift(here);
  const shelter = places.filter(safeStep).sort((a, b) => dist(here, a) - dist(here, b))[0];
  if (shelter || atShop) return shelter;
  if (safe(here)) return here;
  // The entire healing zone is exposed. Find a reachable refuge on this side of the rim.
  const refuge = places.slice(1).map(p => ({ x: here.x + (p.x - x) * 3, y: here.y + (p.y - y) * 3 }));
  return refuge.filter(safeStep).sort((a, b) => dist(a, fountain) - dist(b, fountain))[0];
}

function needsFountainRegen(h, order, ctx) {
  const {hp,maxHp,mana,resourceType}=h, injured=hp<maxHp*.85;
  const lowMana=(!resourceType || ['mana','energy'].includes(resourceType)) && mana<h.maxMana*.55;
  if (order.atShop) return injured || lowMana && !order.threatened;
  if (state.leavingShop && hp>=maxHp*.55 && (!lowMana || mana > 0)) return false;
  if (lowMana && mana > 0 && order.defense && !injured) {
    const rotation = ['Q', 'W', 'E', 'R'].reduce((sum, k) => sum + (ctx.myHeroSpec[k].manaCostByRank[h.skills[k].rank - 1] || 0), 0);
    if (mana >= rotation) return false;
  }
  return order.threatened ? hp<maxHp*.35 : injured || lowMana;
}

function maintainChannel(ctx, order) {
  const {self:h,tick}=ctx, left=h.recallTicksRemaining;
  if (left) {
    recallAttempt=tick; channelHp=h.hp; cancelReason=undefined;
  }
  else if ((recallAttempt === tick - 1 || order.lastRecallRequest === tick - 1) && !order.atShop && h.hp) {
    retryRecallAt=tick+120;
    state.lastRecallInterrupt={tick:tick,reason:cancelReason || (h.hp<channelHp?'damage':'channel_ended')};
  }
  if (left && safeToRecall(ctx, order)) {
    order.hold = true;
    return {};
  }
}

function handleInterruptedOrFountain(ctx, order, openingItem) {
  const {self:h,tick,nav,sense}=ctx, here=h.position;
  const {dist,fountain,retreat,nearFountain,atShop,threatened,request:call}=order;
  if (h.recallTicksRemaining > 0) {
    order.hold = true;
    const shot = sense.activeSkillshots.find(s => threatens(s, order.side, here, 12));
    cancelReason=shot?'dodge_skillshot':'retreat';
    if (shot) {
      const g = shot.geometry, v = shot.velocity.x || shot.velocity.y ? shot.velocity : g.direction;
      const center = g.center || g.origin || shot.position;
      const dir = g.shape === 'line' ? { x: -v.y, y: v.x } : { x: here.x - center.x, y: here.y - center.y };
      return { move: { mode: 'step_dir', dir: dir.x || dir.y ? dir : { x: 1, y: 0 } }, intentTag: '躲避技能' };
    }
    const back = retreat && dist(here, fountain) > dist(retreat, fountain) + 120 ? retreat : fountain;
    return { move: walkTo(back), intentTag: '脱战补给' };
  }
  if (order.tpAnchor && call && ['GANK','DIVE_TOWER','START_BARON','CONTEST_DRAGON','WOMBO_ENGAGE','CROSS_MAP_SYNC'].includes(call.intent) &&
      h.hp>h.maxHp*.5 && !threatened && !h.teleportTicksRemaining && dist(here,call.rallyPos)>3000) {
    order.hold=true;
    return {cast:{slot:spellSlot(order.tpSlot),targetUnitId:order.tpAnchor.unitId},intentTag:'传送支援'};
  }
  if (tick<retryRecallAt && retreat) {
    const tower=retreat, back=fountain, gap=dist(back,tower)||1;
    const behind=interpolate(tower,back,350/gap);
    const shelter=[behind,...[-300,300].map(x=>({x:behind.x+x,y:behind.y}))].find(p=>nav.isBrush(p) && nav.isWalkable(p)) || behind;
    if (dist(here,shelter)>100) {
      // Keep combat movement from turning an interrupted recall into a re-engage.
      order.hold=order.laneDisengage=true;
      return {move:walkTo(shelter),intentTag:'脱战补给'};
    }
  }
  if (!h.hp || atShop || !nearFountain && dist(here, fountain) > 3400) state.leavingShop = false;
  if (h.lolRules && h.hp && nearFountain) {
    shop.observeShop(h);
    if (!atShop) {
      const pitCall = call?.intent === 'START_BARON' || call?.intent === 'CONTEST_DRAGON';
      const needsSupplies = needsFountainRegen(h, order, ctx) ||
        !state.leavingShop && !threatened && !(pitCall && h.inventory.some(Boolean)) && shop.purchase(ctx, order, openingItem);
      const destination = needsSupplies && sense.activeSkillshots.length
        ? fountainShelter(ctx, order) : fountain;
      if (needsSupplies && destination) {
        order.returningToShop = true;
        return { move: walkTo(destination), intentTag: '泉水补给' };
      }
    }
  }
}

function handleAtShop(ctx, order, action, openingItem) {
  if (!order.atShop) return;
  const h = ctx.self, here = h.position, dist = order.dist, gapTo = unit => dist(here, unit.position);
  state.resetting = false;
  const underFire = ctx.sense.activeSkillshots.some(s => s.side !== order.side && s.ticksToImpact < 12 &&
    dist(here, s.geometry.shape === 'circle' ? s.geometry.center : s.position) <= (s.geometry.radius || 0) + 250);
  const recovering = needsFountainRegen(h, order, ctx);
  const op = !underFire && shop.recordOrder(h, shop.purchase(ctx, order, openingItem));
  const shelter=recovering && underFire && fountainShelter(ctx,order);
  if (op || recovering && !underFire || shelter) {
    order.hold=order.returningToShop=true;
    if (op) action.shopOp=op;
    action.move=shelter && shelter!==here?walkTo(shelter):stopMove();
    return action;
  }
  state.leavingShop = true;
  const tp=!order.defense && ctx.tick>=2400?readyTeleport(h):-1;
  if (tp >= 0) {
    const ownTurret = ctx.sense.structures
      .filter(u => u.side === order.side && u.kind === 'turret' && u.hp > 0 && u.lane === order.lane && gapTo(u) > 3500)
      .sort((a, b) => gapTo(b) - gapTo(a))[0];
    const front = order.front;
    const tpTarget = ctx.tick < 12000 ? ownTurret : (front && front.hp > front.maxHp * 0.75 && gapTo(front) > 4500 ? front : ownTurret);
    if (tpTarget) {
      action.cast = { slot: spellSlot(tp), targetUnitId: tpTarget.id };
      return action;
    }
  }
}

// After a successful base defense, spend a shutdown near home before crossing the map.
// A team-wide siege buff can still be active while the next attack is a full lane away.
function postWaveRecall(ctx, order, camp, jungleSeat, stayForWave, hasLanePotion, pitRally) {
  // Fountain recovery already walks to the shop. Starting a new channel on the
  // way out can trap a full-health team in a recall loop after a won fight.
  if (order.nearFountain) return;
  const h = ctx.self, here = h.position, dist = order.dist, range = h.stats.attackRange;
  const { hp, maxHp } = h, gapTo = unit => dist(here, unit.position);
  if ((order.baseOpen && (order.siege || dist(here, order.anchor) <= 3800) || dist(here, order.fountain) >= 13200) && hp >= maxHp * 0.28) return;
  const { lanePhase, wave, atShop, activePit, convert, defense, threatened, structure } = order;
  const healthy = lanePhase && hp >= maxHp * 0.65, crashed = order.waveCrashed && !order.waveToCollect;
  const budget = (low, high) => max(low, min(shop.state.nextCombine, high));
  const gold = h.gold, threshold = order.laneDuty && !crashed ? budget(2200, 2800) :
    healthy ? (crashed ? budget(1600, 1950) : budget(2400, 2800)) : budget(lanePhase ? 1450 : 1600, 2200);
  const slots = h.inventory.filter(Boolean).length;
  const canBuy = !state.leavingShop && !activePit && !shop.state.fullyBuilt && gold >= threshold && (!stayForWave || gold >= 2200) && (h.inventory.includes(null) || shop.purchase(ctx, order));
  const homeUpgrade = !state.leavingShop && (!lanePhase || canBuy) && !shop.state.fullyBuilt && gold >= 1200 && dist(here, order.fountain) <= 3200 && h.inventory.length - slots >= 2 && shop.purchase(ctx, order);
  const needsItems = ctx.tick >= 36000 && canBuy && slots <= 4 && (!structure || gapTo(structure) > 1800 || structure.kind === 'turret' && !order.structureCover);
  const waveNear = radius => wave.some(m => gapTo(m) <= radius);
  const ready = order.resetAfterWave && canBuy && !order.baseOpen && !waveNear(1200) || homeUpgrade || (!convert || needsItems) && (canBuy || !stayForWave && hp < maxHp * (order.laneDuty ? 0.28 : lanePhase ?
    hasLanePotion ? 0.20 : gold < 950 && waveNear(1650) ? 0.23 : 0.32 : 0.55));
  if (ready && !atShop && !activePit && !order.clearingCamp && !(jungleSeat && order.reinforce) && !pitRally && !threatened && !defense &&
      !(order.firstClear && hp >= maxHp * 0.45) && (!order.siege || needsItems) && !(order.epic && camp.hp > 0 && gapTo(camp) < 1100) &&
      !(hp >= maxHp * 0.55 && (order.waveState === 'FAST_CRASH' && order.enemyWaveCount || !lanePhase && gold < max(1800, shop.state.nextCombine) && waveNear(1600))) &&
      !(hp >= maxHp * 0.30 && (order.collectLane && wave.length || lanePhase && (order.waveToCollect || waveNear(healthy ? 2400 : 1800))))) {
    const close = wave.filter(m => gapTo(m) <= range + 160);
    if (close.length && close.length <= 3 && hp >= maxHp * 0.4 && safeToRecall(ctx, order) &&
        close.every(m => m.hp <= ctx.math.estimateDamage('AA', m.id) * (m.kind === 'siege' ? 2.8 : 2.1))) {
      const m = order.target = close.reduce((a, b) => a.hp < b.hp ? a : b);
      const inRange = gapTo(m) <= range + 27;
      return { move: inRange ? stopMove() : walkTo(m.position), ...(!h.attackCooldownTicks && inRange && { cast: { slot: 'AA', targetUnitId: m.id } }), intentTag: '推线后回城' };
    }
    return fallBack(ctx, order, true);
  }
}

function reset() {
  recallAttempt = -2;
  retryRecallAt=channelHp=0; cancelReason=undefined;
  state.lastRecallInterrupt=undefined;
  state.resetting = false;
  state.regroupUntil = 0;
  state.leavingShop = false;
  state.spacingTarget = undefined;
  state.waitSample = undefined;
}

module.exports = {
  state, walkTo, stopMove, interpolate, defensiveAuto,
  waitingUnderFire,
  safeToRecall,
  fallBack,
  fountainShelter,
  needsFountainRegen,
  maintainChannel,
  handleInterruptedOrFountain,
  handleAtShop,
  postWaveRecall,
  reset,
};
`;

const lolBaseModule = (tactics: Tactics) => `// Core S16 action dispatcher: wave farming, spacing, Smite secure, objective priority, and siege execution.
const { max, min, hypot } = Math;
const auto=unit=>({slot:'AA',targetUnitId:unit.id});
const attackPeriod = h => max(1, Math.floor(1000 / max(1, h.stats.attacksPerThousandTicks)));
function waitForLastHit(ctx, wave) {
  const rate = wave.incomingTowerDamagePerTick + wave.incomingMinionDamagePerTick;
  const period = attackPeriod(ctx.self);
  return rate > 0 && wave.hp <= ctx.math.estimateDamage('AA', wave.id) + max(wave.nextHitDamage || 0, rate * (period + 8));
}

const jungle = require('./jungle');
const shop = require('./shop');
const recall = require('./recall');
const {walkTo,stopMove,interpolate,defensiveAuto}=recall;
const { canShoveBlocker, autoForecast, dodgeLane } = require('./lane-safety');
const threatens = require('./teamfight').threatens;

function farm(ctx, o) {
  const h = ctx.self, range = h.stats.attackRange, reach = range + 27, period = attackPeriod(h);
  const gapTo = m => o.dist(h.position, m.position);
  const support = o.role === 'support', carryNear = (radius, eligible) => ctx.allies.some(a => a.hp && eligible(a.seatId[1]) && gapTo(a) <= radius);
  const yieldCs = support && !o.defense && carryNear(1250, seat => seat !== '5');
  const share = yieldCs && h.supportQuestCharges > 0 && (h.supportQuestGold || 0) < 800 &&
    carryNear(1050, seat => seat === '4') && h.inventory.some(i => i && ['world_atlas', 'runic_compass'].includes(i.itemId));
  const push = !o.lanePhase && o.front && gapTo(o.front) <= 1250 && (o.convert || o.siege || o.request?.intent === 'PUSH_TOWER' ||
    ctx.allies.some(a => a.hp > a.maxHp * 0.35 && o.dist(a.position, o.front.position) <= 1100));
  let nearWave, lastHit, wave, highWave, blocker, nearest = Infinity, urgency = Infinity, priority = -Infinity;
  for (const m of o.wave) {
    if (!o.safeFarm(m)) continue;
    const gap = gapTo(m);
    if (gap < nearest) { nearest = gap; nearWave = m; }
    const siege = m.kind === 'siege';
    if (yieldCs && !(share && (siege && m.hp <= m.maxHp * (range >= 350 ? 0.3 : 0.5) || m.kind === 'melee' && m.hp <= m.maxHp * 0.2))) continue;
    if (push && canShoveBlocker(o, m, gap, range)) {
      const score = (m.kind === 'super' ? 4 : siege ? 3 : m.targetId === o.front.id ? 2 : 1) * 10000 - gap;
      if (score > priority) { priority = score; blocker = m; }
    }
    if (gap > (o.lanePhase ? range + 220 : reach)) continue;
    const hit = ctx.math.estimateDamage('AA', m.id);
    if (gap <= reach) {
      if (!wave || m.hp < wave.hp) wave = m;
      if (m.hp > 2.2 * hit + (m.incomingTowerDamagePerTick + m.incomingMinionDamagePerTick) * (period + 8) &&
          (!highWave || m.hp > highWave.hp)) highWave = m;
    }
    const f = autoForecast(h, m, gap, period, o.measuredWindup);
    if (f.hpHigh > hit || f.hasNext && f.hpLow <= 0 && !(gap <= reach && m.hp <= hit && (m.nextHitTicks >= f.impactHigh || m.hp > m.nextHitDamage))) continue;
    const score = (f.hpHigh > 0 ? f.hpHigh : hit + m.hp) + f.travel * 15 - (siege ? hit : 0);
    if (score < urgency) { urgency = score; lastHit = m; }
  }
  if (blocker && (!lastHit || ['siege', 'super'].includes(blocker.kind))) return { wave: blocker, nearWave, shoving: true };
  return { lastHit, wave, highWave, nearWave };
}

let waveMarch, siegeCamp, tradeUntil = 0, lastReinforce, gankRally, reinforceUntil = 0;
let conversionStep;
let sampledHp = 0, sampledTick = -20;

module.exports = (ctx, order, openingItem) => {
  const {self:h, tick, allies} = ctx, here = h.position, dist = order.dist, range = h.stats.attackRange;
  const recallState = recall.state;
  order.waitingUnderFire = recall.waitingUnderFire;
  const gapTo = unit => dist(here, unit.position);
  const { hp, maxHp } = h, { visibleEnemies } = ctx.sense, { alliesNear, enemiesNear, anchor, wave, front, clash,
    role, defense, fountain, threatened, siege, convert, lanePhase, waveState, structureCover, minionAggro, enemies, collectAt, collectLane, cutWave, globalArrival } = order;
  if (h.suppressedTicks > 0 && !(h.stasisTicks > 0)) shop.noteSuppression();
  const holdRecall = recall.maintainChannel(ctx, order);
  if (holdRecall) return holdRecall;
  const towerExit = order.escapeTower?.(false);
  if (towerExit) return towerExit;
  const fountainStep = recall.handleInterruptedOrFountain(ctx, order, openingItem);
  if (fountainStep) return fountainStep;

  let request = order.request, focus = order.focus, tower = order.tower, structure = order.structure;
  let pitRally = request && (request.intent === 'START_BARON' || request.intent === 'CONTEST_DRAGON');
  const action={move:walkTo(anchor),intentTag:'推线'};
  function rally(target,intentTag) {
    action.move=walkTo(target); action.intentTag=intentTag;
    order.guardMove?.(action); return action;
  }
  if (!hp) { order.hold = true; return {}; }
  // Keep enough health to survive the trip out of range after a visible burst.
  if (tick - sampledTick >= 20 || hp > sampledHp + maxHp * 0.10) {
    sampledHp = hp; sampledTick = tick;
  }
  const camp = !defense && jungle(ctx, order);
  focus = order.focus;
  if (order.deferredDragonCall) { request = order.request = undefined; pitRally = false; }
  const {epic, pitMode} = order;
  const jungleSeat = h.lolRules && role === 'jungle';
  const gank = jungleSeat && request?.intent === 'GANK' && request.rallyPos && !order.guardedGankRally &&
    !visibleEnemies.some(e => e.hp > 0 && (!request.targetId || e.id === request.targetId));
  const gankId = gank && (request.targetId || request.rallyPos.x + ',' + request.rallyPos.y);
  gankRally = gank && dist(here, request.rallyPos) > (gankRally === gankId ? 360 : 540) ? gankId : undefined;
  const finishCamp = jungleSeat && camp?.hp > 0 && (epic ? gapTo(camp) <= range + 100 :
    camp.hp <= camp.maxHp * 0.85 && gapTo(camp) <= 450 &&
    !(order.reinforce && (dist(here, order.reinforce.position) <= 1750 ||
      dist(here, order.reinforce.position) <= 2400 && allies.some(a => a.hp > 0 && a.hp < a.maxHp * 0.5 && dist(a.position, order.reinforce.position) <= 1100))));
  if (finishCamp || epic || defense) { lastReinforce = undefined; reinforceUntil = 0; }
  else if (order.reinforce) {
    lastReinforce = order.reinforce.id; reinforceUntil = tick + 75;
  } else if (jungleSeat && tick < reinforceUntil && hp >= maxHp * 0.45) {
    const seen = visibleEnemies.find(e => e.id === lastReinforce && e.hp > 0);
    if (seen && !(order.knownTurrets || []).some(t => dist(t.position, seen.position) <= 850) && gapTo(seen) <= 3800 &&
        allies.some(a => a.hp > 0 && dist(a.position, seen.position) <= 1250)) order.reinforce = seen;
  }
  if (finishCamp) order.reinforce = undefined;
  const {reinforce}=order;
  const campHome=camp && jungle.home(camp), campLeash=camp?.kind==='baron'?955:camp?.kind==='voidgrubs'?700:550;
  const smite=role==='jungle'?h.summoners.findIndex(s=>s.spell==='smite' && !s.cooldownTicks):-1;
  if (smite>=0) {
      const secure = module.exports.smiteTarget(ctx, camp);
      if (secure) {
        order.obj = secure; order.secure = true;
        return { move: stopMove(), cast: { slot: smite ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: secure.id }, intentTag: '惩戒斩杀' };
      }
  }
  order.obj = camp;
  const shopStep = recall.handleAtShop(ctx, order, action, openingItem);
  if (shopStep) return shopStep;

  if (cutWave && gapTo(cutWave)<1850 && hp>maxHp*.2 &&
      (hp>maxHp*.45 || !visibleEnemies.some(e=>e.hp>0 && dist(e.position,cutWave.position)<=1000))) {
    const m=order.target=cutWave;
    return {move:walkTo(m.position),...(gapTo(m)<=range+27 && {cast:auto(m)}),intentTag:'截断攻城兵线'};
  }
  // A single step away can put a defender back outside the threat radius.
  // Check the last interrupted approach, including the same short fog window
  // as regrouping, before allowing this objective to take over again.
  if (threatened && conversionStep?.tick===tick-1) conversionStep.blockedAt={x:here.x,y:here.y};
  if (!defense && !threatened && hp>maxHp*.45) {
    if (globalArrival && !order.crossMapTrade) return {cast:{slot:'R',targetUnitId:globalArrival.id},intentTag:'全球支援'};
    if (order.countergank && !focus && !order.crossMapTrade) return {move:walkTo(order.countergank),intentTag:'反蹲保护'};
    const t=order.crossMapTrade || order.conversion;
    const blocked=conversionStep?.blockedAt &&
      (visibleEnemies.some(e=>e.hp>0 && dist(e.position,conversionStep.blockedAt)<=1050) ||
      Object.values(ctx.sense.lastSeenEnemies).some(e=>e.elapsedTicks<60 && dist(e.position,conversionStep.blockedAt)<=1050));
    if (!blocked) conversionStep=undefined;
    if (t && conversionStep?.id!==t.id) {
      order.target=t;
      const reach=range+(t.kind==='turret'||t.kind==='inhibitor'||t.kind==='nexus'?100:68);
      conversionStep=gapTo(t)>reach ? {id:t.id,tick} : undefined;
      return {move:gapTo(t)<=reach?stopMove():walkTo(t.position),...(gapTo(t)<=reach && !h.attackCooldownTicks && {cast:auto(t)}),intentTag:order.conversion?'胜团转资源':'跨图交换'};
    }
    if (order.baronWait && front && !conversionStep?.sync) {
      const d=dist(front.position,anchor);
      const back=d>0?front.position:fountain, gap=dist(back,anchor)||1;
      const point=interpolate(anchor,back,1220/gap);
      let target=d>2400?front.position:point;
      // Keep the aura on the front minion while waiting outside the opposing wave.
      const pressure=wave.find(m=>m.targetId===h.id || dist(m.position,target)<650);
      if (pressure) {
        const behind=interpolate(target,fountain,min(1,650/max(1,dist(target,fountain))));
        if (dist(behind,front.position)<1250 && dist(behind,pressure.position)>dist(target,pressure.position) &&
            ctx.nav.isWalkable(behind) && order.safeLanding(behind)) target=behind;
      }
      conversionStep=dist(here,target)>=85 ? {sync:true,tick} : undefined;
      return {move:dist(here,target)<85?stopMove():walkTo(target),intentTag:'男爵双路同步'};
    }
  }
  const laneCarry=lanePhase && role!=='support';
  const distanceToFocus = focus ? gapTo(focus) : Infinity;
  const supported = focus && allies.some(a => a.hp > a.maxHp * 0.50 && dist(a.position, focus.position) <= a.stats.attackRange + 250);
  const hasLanePotion = h.potionTicksRemaining > 0 || h.inventory.some(i => i && (i.itemId === 'health_potion' || i.itemId === 'refillable_potion' && (h.refillableCharges ?? 0) > 0));
  const earlyLane = tick < 12000 && laneCarry, farming = earlyLane || order.laneDuty;
  const hasWave = order.farmFirst || wave.some(m => gapTo(m) <= 1800);
  const stayForWave = farming && hasWave && (!order.waveCrashed || order.laneDuty && hp >= maxHp * 0.24) && hp >= maxHp * (hasLanePotion ? 0.15 : 0.20);
  const potBuffer = laneCarry && hasLanePotion && hp >= maxHp * 0.22 && h.gold < 950 ?
    maxHp * (h.potionTicksRemaining > 0 ? 0.14 : 0.10) : 0;
  const disengageRatio = ${tactics.recallHealth} + (range >= 350 ? 0.05 : 0) +
    (threatened && !supported && !defense && !siege ? (laneCarry && (front || alliesNear >= enemiesNear) ? 0.06 : 0.13) : 0);
  const exposure = threatened ? min(max(0, sampledHp - hp), maxHp * (laneCarry ? 0.07 : 0.16)) : 0;
  const towerDanger = tower && (tower.aggroTargetId === h.id || !order.cover && gapTo(tower) < 980);
  const execute = !towerDanger && focus && (focus.hp < focus.maxHp * 0.30 || focus.hp <= h.stats.attackDamage * 3) &&
    alliesNear >= enemiesNear && hp > maxHp * 0.14 && (supported || distanceToFocus <= range + 220);
  if (hp + potBuffer >= maxHp * (earlyLane ? 0.45 : max(0.42, disengageRatio + 0.08)) || !earlyLane && !threatened && hp + potBuffer >= maxHp * 0.35 && recall.safeToRecall(ctx, order) || execute) recallState.resetting = false;
  const keepWave = stayForWave || (lanePhase && order.waveToCollect || collectLane && wave.length) && hp >= maxHp * 0.30 &&
    !towerDanger && !enemies.some(e => gapTo(e) <= (e.attackRange || 450) + 100);
  if (!earlyLane && keepWave) recallState.resetting = false;
  if (!order.atShop && !execute && (recallState.resetting || !keepWave && hp + h.shield + potBuffer - exposure < maxHp * disengageRatio)) {
    if (!recallState.resetting && jungleSeat) jungle.abandonDragon(h, camp);
    recallState.resetting = true;
    return recall.fallBack(ctx, order, true);
  }
  if (jungleSeat && smite>=0) {
    if (camp && epic && camp.hp > 0 && pitMode !== 'peel' &&
        (pitMode === 'steal' || camp.hp <= (h.smiteDamage || 490 + 28 * h.level) * 2.8) &&
        gapTo(camp) > 550 && gapTo(camp) <= 1600) {
      order.obj = camp; order.smiteApproach = order.hold = true;
      const approach = { move: walkTo(camp.position), intentTag: camp.kind === 'voidgrubs' ? '进坑抢虫' : '进坑惩戒' };
      const gap = gapTo(camp);
      if (pitMode === 'steal' && gap > 550 && gap <= 975 && camp.hp <= 2 * h.smiteDamage &&
          ctx.nav.findPath(here, camp.position).length !== 1) {
        const slot = h.summoners.findIndex(s => s.spell === 'flash' && !s.cooldownTicks);
        const p=interpolate(here,camp.position,425/gap);
        if (slot >= 0 && ctx.nav.isWalkable(p)) approach.instantCast = { slot: slot ? 'SUMMONER_2' : 'SUMMONER_1', targetPos: p };
      }
      return approach;
    }
    // In range, smiteTarget already handled the execute. Keep attacking or peeling.
  }

  const outnumbered = enemiesNear >= alliesNear + 2 ||
    enemiesNear > alliesNear && hp < maxHp * 0.68;
  const breakGate = order.baseOpen && structure?.tier === 'nexus' &&
    (structure.hp < structure.maxHp * 0.28 || convert && alliesNear >= 3) &&
    hp > maxHp * 0.58 && alliesNear >= Math.max(2, enemiesNear) && gapTo(structure) <= 1300 &&
    defense?.targetId !== order.side + '-nexus';
  const laneDuty = lanePhase || order.laneDuty;
  const closeAllies = 1 + allies.filter(a => a.hp > 0 && gapTo(a) <= 1200).length;
  const laneCloseThreat = !laneDuty || role === 'support' || hp < maxHp * 0.45 || enemiesNear >= alliesNear + 2 ||
    enemies.some(e => gapTo(e) <= (e.attackRange || 550) + 110);
  const needGroup = alliesNear < 3 && (outnumbered && laneCloseThreat || !laneDuty && order.deathAdvantage <= -2 && enemiesNear > 0);
  const freshSight = Object.values(ctx.sense.lastSeenEnemies).some(e => e.elapsedTicks < 60 && gapTo(e) <= 1700);
  const danger = enemies.length || freshSight || minionAggro;
  if (closeAllies >= 3 || defense || pitMode || !danger || execute) recallState.regroupUntil = 0;
  else if (needGroup) recallState.regroupUntil = tick + (laneDuty && role !== 'support' ? 48 : 100);
  else if (tick >= recallState.regroupUntil && alliesNear >= enemiesNear) recallState.regroupUntil = 0;
  if (recallState.regroupUntil && !defense && !pitMode) {
    if (role !== 'support' && laneDuty && hp >= maxHp * 0.38 && wave.length) {
      const shot = dodgeLane(ctx, order, threatens);
      if (shot) return shot;
      const farmAction = order.laneAction?.();
      if (order.holdForFarm && farmAction && (farmAction.cast && farmAction.intentTag?.endsWith('补刀') ||
          farmAction.move?.mode === 'stop' && !enemies.some(e => gapTo(e) <= (e.attackRange || 450) + 45) ||
          order.finishBeforeRetreat && farmAction.move?.mode === 'path_to' && order.safeFarmPath(farmAction.move.target, 45))) return farmAction;
    }
    return recall.fallBack(ctx, order, false);
  }

  const laneAction = dodgeLane(ctx, order, threatens) || order.laneAction?.();
  if (farming && wave.length && !execute && !epic && !defense && hp < maxHp * 0.45) order.avoidTrade = true;
  const approach = laneAction?.intentTag === '等待补刀' && !laneAction.cast && !laneAction.instantCast && laneAction.move?.mode === 'path_to';
  if (approach && !lanePhase && hp < maxHp * 0.43 &&
      enemies.some(e => dist(laneAction.move.target, e.position) <= max(1050, (e.attackRange || 450) + 400))) {
    return recall.fallBack(ctx, order, true);
  }
  // A passive wave approach must not step back across the boundary of an existing outnumbered retreat.
  if (approach && recallState.spacingTarget && alliesNear < 3) {
    const rival = enemies.find(e => e.id === recallState.spacingTarget && e.hp > 0);
    const step = h.stats.moveSpeed / 10, safeGap = max(range + 300, 750, (rival?.attackRange || 550) + 250);
    if (rival && gapTo(rival) <= safeGap + step + 1) {
      const goal = laneAction.move.target, leg = ctx.nav.findPath(here, goal)[0] || goal;
      const length = dist(here, leg), fraction = length ? min(1, step / length) : 0;
      const next=interpolate(here,leg,fraction);
      const enemyCount = enemies.filter(e => dist(next, e.position) <= 1350).length;
      const allyCount = 1 + allies.filter(a => a.hp && dist(next, a.position) <= 1350).length;
      const losingTrade = focus === rival && !supported && hp / maxHp + 0.18 < rival.hp / rival.maxHp;
      if ((enemyCount > allyCount || losingTrade) && dist(next, rival.position) < min(safeGap, gapTo(rival))) {
        order.hold = true;
        const back = order.retreat || fountain;
        return { move: gapTo(rival) < safeGap && dist(here, back) > 90 ? walkTo(back) : stopMove(), intentTag: '等待队友' };
      }
    }
  }
  if (laneAction && (!approach || laneDuty || hp >= maxHp * 0.55)) return laneAction;
  const recallStep = recall.postWaveRecall(ctx, order, camp, jungleSeat, stayForWave, hasLanePotion, pitRally);
  if (recallStep) return recallStep;
  if (laneAction) return laneAction;
  // The carry has already chosen a reachable camp with no nearby farm. Crossing
  // the siege radius on the way there must not send it back to a farther wave.
  const keepCamp=camp && !jungleSeat && !epic && (siege || siegeCamp?.tick===tick-1 &&
    camp.id===siegeCamp.id && (gapTo(camp)<siegeCamp.gap || gapTo(camp)<=range+68));
  siegeCamp=keepCamp ? {id:camp.id,tick,gap:gapTo(camp)} : undefined;
  if (collectAt && !defense && !epic && !siege && !request &&
      (!camp || camp.hp===camp.maxHp && (!keepCamp || gapTo(camp)>=dist(here,collectAt))) &&
      (!focus || !execute && !supported && distanceToFocus>max(range,focus.attackRange || 0)+150 && order.safeFarmPath(collectAt,55))) {
    // Reuse an assigned soldier for one attack period while this seat actually advances.
    const held=waveMarch?.tick===tick-1 && tick<waveMarch.until && !threatened && !focus &&
      dist(here,waveMarch.point)<waveMarch.gap && wave.find(m=>m.id===waveMarch.id && !order.coveredWave?.(m));
    const goal=held?.position || collectAt, gap=dist(here,goal);
    if ((!wave.length || held && gap>range+27 || gap>1500) && order.safeLanding(goal)) {
      const m=held || wave.find(m=>m.position===goal);
      waveMarch=m && {id:m.id,tick,until:held?waveMarch.until:tick+attackPeriod(h),point:goal,gap};
      order.holdForFarm=!!wave.length;
      return {move:gap>240?walkTo(goal):stopMove(),intentTag:'接线过河'};
    }
  }
  if (defense && !breakGate && dist(here, fountain) > 4800 && !threatened) {
    order.hold = true;
    return { move: recall.safeToRecall(ctx, order) ? { mode: 'recall' } : walkTo(fountain), intentTag: '回防高地' };
  }
  const contest = focus && epic && camp.hp > 0 && gapTo(camp) <= 1600 && dist(camp.position, focus.position) <= 1300;
  const laning = tick < 14400 && !defense && !epic;
  const manageWave = tick < 16800 && !defense && !camp && role !== 'jungle';
  if (manageWave && role === 'support' && !order.pitInvitation && !order.prepPit) {
    const duoAdc = allies.find(a => a.hp > 0 && a.seatId[1] === '4' && gapTo(a) <= 2400);
    if (duoAdc && wave.length >= 2 &&
        dist(here, fountain) > dist(duoAdc.position, fountain) + 460 &&
        gapTo(duoAdc) > 540 &&
        (!clash || dist(here, fountain) > dist(clash, fountain) + 160) &&
        (!focus || !execute && dist(duoAdc.position, focus.position) > duoAdc.stats.attackRange + 110)) {
      const frontRef = clash || anchor, gapA = dist(duoAdc.position, frontRef) || 1;
      const regroup=interpolate(duoAdc.position,frontRef,min(180,gapA)/gapA);
      order.hold = true;
      order.laneDisengage = true;
      order.request = undefined;
      return rally(regroup,'协同射手站位');
    }
  }
  if (manageWave && minionAggro >= 3 && !execute && !order.finishBeforeRetreat && alliesNear < 3) return recall.fallBack(ctx, order, false);

  const contractTrade = ['GANK', 'DIVE_TOWER'].includes(request?.intent) && (!request.targetId || request.targetId === focus?.id);
  let waveDanger = false, commit = false, isolatedPoke = false, trade = false;
  if (focus) {
    const matched = alliesNear >= enemiesNear, enemy = focus.position;
    const hpRatio = hp / maxHp, enemyHp = focus.hp / focus.maxHp, leading = hpRatio > enemyHp + 0.30;
    const inReach = distanceToFocus <= range + 110;
    waveDanger = laning && wave.filter(m => dist(m.position, enemy) <= 800).length >= 3;
    const teamfight = !laning && supported && matched && (inReach || alliesNear > enemiesNear ||
      allies.some(a => a.hp > 0 && a.attackCooldownTicks > 0 && dist(a.position, enemy) <= a.stats.attackRange + 100));
    const supportedRally = supported && request && (contractTrade || dist(enemy, request.rallyPos) <= 650);
    commit = order.contestedPit || teamfight || contest || supportedRally || siege && inReach || execute ||
      focus.hp < focus.maxHp * 0.50 && (supported || inReach && !waveDanger);
    const pressure = manageWave && !['BOUNCE_IN', 'FAST_CRASH'].includes(waveState) && clash &&
      dist(here, clash) <= 950 && dist(enemy, clash) <= 750 && matched && (order.waveAdvantage >= 2 || order.ownWaveCount > 0 && order.spikeLead || order.strongSide);
    isolatedPoke = !commit && !leading && waveDanger && alliesNear === 1 && enemiesNear === 1;
    if (!pressure && isolatedPoke && tick < tradeUntil && distanceToFocus < range + 220) return recall.fallBack(ctx, order, false);
    const laner = laning && role !== 'support', behind = hpRatio + 0.12 < enemyHp;
    const neutral = laning && front && gapTo(front) <= 900 && dist(front.position, enemy) <= 850 && distanceToFocus <= range + 75 &&
      (!waveDanger || isolatedPoke) && hpRatio >= 0.56 && hpRatio >= enemyHp - 0.08 &&
      (front.hp < front.maxHp * 0.45 || focus.observedCasts.some(c => c.slot === 'AA'));
    trade = !order.avoidTrade && (commit || !(laner && (hp < maxHp * 0.54 || behind)) && (pressure || leading && !waveDanger && inReach || neutral));
    if (laner && !trade && !commit && !execute && (hp < maxHp * 0.58 || behind)) order.avoidTrade = true;
  }
  order.declinedTrade = laning && !trade && !commit && !execute;
  const farmLane = !camp && (laning || manageWave || !trade);
  const {nearWave, lastHit, highWave, wave:farmWave, shoving}=farmLane?farm(ctx,order):{};
  // Hold the next auto until the last hit. Walk into range when the wave is still ahead of us.
  if (manageWave && ((waveState === 'BOUNCE_IN') || (waveState === 'SLOW_PUSH') && !trade) && nearWave && !convert &&
      !(hp < maxHp * 0.38 && visibleEnemies.some(e => e.hp > 0 && dist((lastHit || nearWave).position, e.position) <= (e.attackRange || 450) + 120))) {
    const m = lastHit || nearWave;
    order.hold = true;
    const sheddingMinionAggro = !lastHit && !trade && !commit && minionAggro >= 2 && hp < maxHp * 0.72 &&
      !ctx.sense.minions.some(ally => ally.hp && ally.side === order.side && ally.lane === m.lane && dist(ally.position, m.position) <= 520);
    if (sheddingMinionAggro && gapTo(m) <= range + 27) {
      order.laneDisengage = true;
      return { move: walkTo(order.retreat || fountain), intentTag: '脱离兵线仇恨' };
    }
    let dest = m.position;
    if (tower && !order.cover) {
      const dt = dist(tower.position, dest);
      if (dt > 0 && dt < 914) dest = interpolate(tower.position,dest,914/dt);
    }
    const holdBand = sheddingMinionAggro ? range + 115 : range + 27;
    return {
      move: gapTo(m) <= holdBand || !order.safeLanding(dest) ? stopMove() : walkTo(dest),
      ...(lastHit && !h.attackCooldownTicks && { cast: auto(m) }),
      intentTag: lastHit ? '补刀' : (waveState === 'BOUNCE_IN') ? '塔前控线' : '囤积兵线',
    };
  }
  // A free last hit is worth taking. Otherwise keep the wave between the laner and a hostile trade.
  const spacingEntry = Math.max(range + 200, 650);
  const unsafeLane = !front || !supported && (waveDanger && (order.waveAdvantage || 0) < -1 || focus && hp / maxHp + 0.18 < focus.hp / focus.maxHp);
  const safeLastHit = lastHit && (!focus || dist(lastHit.position, focus.position) > (focus.attackRange || 550) + 180 ||
    supported || gapTo(lastHit) <= range + 27 && distanceToFocus >= (focus.attackRange || 550) + 20);
  function safeWaveApproach(wave) {
    if (!focus) return true;
    const margin = (focus.attackRange || 550) + 65;
    order.waveThreatGap = margin;
    if (distanceToFocus <= margin) return false;
    const dx = wave.x - here.x, dy = wave.y - here.y, gap = hypot(dx, dy);
    if (!unsafeLane && alliesNear >= enemiesNear || gap <= range + 27) return true;
    // Check the contested approach only as far as the first position that can attack.
    const nearest = ((focus.position.x - here.x) * dx + (focus.position.y - here.y) * dy) / gap;
    const fraction = max(0, min(gap - range - 27, nearest)) / gap;
    return hypot(here.x + dx * fraction - focus.position.x, here.y + dy * fraction - focus.position.y) > margin;
  }
  if (alliesNear >= 3 || defense || convert || camp || (waveState === 'FAST_CRASH') || execute || trade || safeLastHit ||
      (laneDuty && nearWave && gapTo(nearWave) <= range + 260 && hp >= maxHp * 0.40 && safeWaveApproach(nearWave.position)) ||
      (range < 350 && focus && distanceToFocus <= max(range, focus.attackRange || 175) + 60 && hp >= maxHp * 0.45 && alliesNear >= enemiesNear) ||
      (!unsafeLane && hp >= maxHp * 0.55 && alliesNear >= enemiesNear))
    recallState.spacingTarget = undefined;
  else if (focus && !order.atShop && (distanceToFocus <= spacingEntry || recallState.spacingTarget === focus.id && distanceToFocus <= spacingEntry + 700) &&
      (unsafeLane || hp < maxHp * 0.55 || enemiesNear > alliesNear)) {
    const back = order.retreat || fountain;
    const pivot = front?.position || here, gap = dist(pivot, back);
    const k = gap ? min(1, (range + 140) / gap) : 1;
    const safe = unsafeLane ? back : interpolate(pivot,back,k);
    recallState.spacingTarget = focus.id;
    order.hold = true;
    action.move = (recall.waitingUnderFire(ctx) || distanceToFocus < max(spacingEntry + 100, (focus.attackRange || 550) + 250)) && dist(here, safe) > 90 ? walkTo(safe) : stopMove();
    const creep=action.move.mode==='stop' && defensiveAuto(h,order,gapTo);
    if (creep) action.cast=auto(creep);
    action.intentTag = unsafeLane ? '等待队友' : '保持兵线距离';
    order.guardMove?.(action);
    return action;
  } else recallState.spacingTarget = undefined;

  let target, label;
  const canSiege = structure && (siege || convert) &&
    (structure.kind !== 'turret' || structureCover || breakGate) && gapTo(structure) <= 1800;
  const escortedBreach = canSiege && hp > maxHp * 0.50 && alliesNear >= enemiesNear &&
    front && dist(front.position, structure.position) <= 800;
  const finishStructure = canSiege && (escortedBreach || convert || !focus || distanceToFocus > range + 180 || structure.hp < structure.maxHp * 0.35);
  const endPush = finishStructure && (structure.kind === 'nexus' || structure.tier === 'nexus' ||
    structure.kind === 'inhibitor' || order.baseOpen && structure.tier === 'inhibitor' ||
    convert && gapTo(structure) <= 1200);
  if (defense && !breakGate) {
    const hitsBase = m => m.targetId?.startsWith(order.side + '-') && /-(crystal|inhibitor|nexus)$|-gate-/.test(m.targetId);
    const sieger = ctx.sense.minions.filter(m => m.hp > 0 && m.side !== order.side && (m.kind === 'super' || m.kind === 'siege') &&
      hitsBase(m) && gapTo(m) <= 1400).sort((a, b) => gapTo(a) - gapTo(b))[0];
    const intruder = visibleEnemies.filter(e => e.hp && dist(e.position, fountain) < 3200 &&
      gapTo(e) <= range + 150 && !ctx.tactics?.stasisTicks?.(e.id))
      .sort((a,b) => gapTo(a)-gapTo(b) || a.hp-b.hp)[0];
    const safeFocus = intruder && (hp > maxHp * 0.35 || alliesNear >= enemiesNear);
    target = sieger || (safeFocus ? intruder : cutWave || defense);
    label = '守卫高地';
  } else if (pitMode === 'peel') {
    target = focus; label = '集火英雄';
  } else if (pitMode) {
    target = camp; label = '争夺史诗资源';
  } else if (structure?.kind === 'nexus' && siege) {
    target = structure; label = '终结对局';
  } else if (endPush) {
    target = structure; label = '集中拆建筑';
  } else if (order.contestedPit && focus) {
    target = focus; label = '集火英雄';
  } else if (finishCamp) {
    target = camp; label = epic ? '争夺史诗资源' : '清野';
  } else if (camp && (camp.kind === 'baron' || camp.kind === 'elder_dragon') && camp.hp > 0 &&
      ctx.sense.deadEnemies >= 1 && enemiesNear < 2 && gapTo(camp) <= 1600) {
    target = camp; label = '争夺史诗资源';
  } else if (pitRally && camp && epic) {
    target = camp; label = '争夺史诗资源';
  } else if (pitRally && !camp) {
    action.move = walkTo(request.rallyPos);
  } else if (finishStructure && (breakGate || convert || !contest && !(order.activePit && epic)) || order.pushContractTarget && !structureCover && !focus) {
    target = structure; label = '集中拆建筑';
  } else if (manageWave && (waveState === 'FAST_CRASH') && !commit && (lastHit || nearWave || structure && structureCover)) {
    target = lastHit || highWave || farmWave || nearWave || structure;
    label = target === structure ? '压制塔皮' : '推兵进塔';
    if (target !== structure && target !== lastHit && farmWave && tick < 12000 && !execute && hp < maxHp * 0.72) order.holdForFarm = true;
  } else if (trade && (commit || !camp || !epic) && (commit || !lastHit)) {
    target = focus; label = '集火英雄';
  } else if (jungleSeat && reinforce) {
    target = order.focus = reinforce; label = '支援交战队友';
  } else if (gankRally) {
    return rally(request.rallyPos,'响应抓人');
  } else if (reinforce && !epic && request?.intent === 'GANK' &&
      request.targetId === reinforce.id && (!laning ||
        wave.filter(m => dist(m.position, reinforce.position) <= 800).length < 3)) {
    target = reinforce; label = '支援交战队友';
  } else if (camp) {
    target = camp; label = epic ? '争夺史诗资源' : '清野';
  } else if (lastHit) {
    target = lastHit; label = '补刀';
  } else if (trade) {
    target = focus; label = '对线换血';
  } else if (structure && (structure.kind !== 'turret' || structureCover) &&
      (siege || gapTo(structure) <= range + 100)) {
    target = structure; label = '拆建筑';
  } else if (farmWave || nearWave && (!laning || front && dist(front.position, nearWave.position) <= 850) &&
      (!order.baseOpen || dist(here, nearWave.position) <= 1100)) {
    target = shoving ? farmWave : (highWave || farmWave || nearWave);
    label = '推线';
    if (farmWave && !shoving) {
      order.wait = waitForLastHit(ctx, farmWave);
    }
  } else if (order.bushChase) {
    return rally(order.bushChase,'追击消失目标');
  } else if (structure && (structureCover || structure.kind !== 'turret')) {
    target = structure; label = '推进';
  }
  let canAttack = false;
  if (target) {
    if (target===camp && !jungleSeat && !epic) siegeCamp={id:target.id,tick,gap:gapTo(target)};
    const radius = target === structure ? 100 : target === camp ? 68 : target.seatId ? 43 : 27;
    const attackRange = target !== camp ? range+radius : !epic && h.groveInteractionRange || min(campLeash,range+radius);
    const d = gapTo(target);
    canAttack = d <= attackRange && target.hp > 0 &&
      (target !== camp || camp.kind === 'scuttle' || dist(here, campHome) <= (campLeash));
    order.target = target;
    action.intentTag = label;
    if (canAttack && !h.attackCooldownTicks && !order.wait) {
      action.cast = auto(target);
      if (target === focus && isolatedPoke) tradeUntil = tick + 24;
    }
    const weave = target === focus && range >= 400 && h.attackCooldownTicks > 0 && !h.attackWindupTicks;
    const melee = weave && enemies.find(e => e.attackRange < 400 && gapTo(e) < range - 35);
    const yieldBaron = target === camp && camp.kind === 'baron' && role !== 'jungle' && range >= 400 &&
      hp < maxHp * 0.8 && d < range - 65 &&
      allies.some(a => a.hp > a.maxHp * 0.45 && a.stats.attackRange < 400 && dist(a.position, target.position) <= range);
    const away=yieldBaron && !h.attackWindupTicks && !action.cast ? target : melee;
    if (away) {
      action.move = {mode:'step_dir',dir:{x:here.x-away.position.x,y:here.y-away.position.y}};
    } else if (weave && target.hp < target.maxHp * 0.38 && d >= range - 80 &&
        (target.position.x - here.x) * target.velocity.x + (target.position.y - here.y) * target.velocity.y > 0) {
      action.move = walkTo(target.position);
    } else if (canAttack && (target !== focus || d <= range + 35 || action.cast)) action.move = stopMove();
    else {
      let dest = target === camp && camp.kind !== 'scuttle' && dist(target.position, campHome) > 550 ? campHome : target.position;
      if (!order.cover && tower && !target.seatId && target !== structure && target !== camp) {
        const dt = dist(tower.position, dest);
        if (dt > 0 && dt < 914) dest = interpolate(tower.position,dest,914/dt);
      }
      action.move = walkTo(dest);
    }
  } else if (request && !(jungleSeat && request.intent === 'GANK') && (pitRally || contractTrade && !waveDanger ||
      (request.intent === 'PUSH_TOWER' ? structureCover && dist(here, request.rallyPos) > 260 && dist(request.rallyPos, anchor) <= 1400 :
        !laning && dist(here, request.rallyPos) > 260)))
    action.move = walkTo(request.rallyPos);
  else if (laning || !structure && !order.pushLane) action.move = walkTo(front?.position || order.staging);
  else if (order.threatTurrets.some(t => t.id === structure?.id)) action.move = stopMove();
  // A forward wave, rally or minion can otherwise send us back under the same uncovered turret.
  order.guardMove?.(action);
  if (target === structure && !canAttack && action.move.mode === 'stop' && !action.cast) {
    const clearable = (wave || []).find(m => m.hp > 0 && gapTo(m) <= max(range + 27, 650) && order.safeFarm?.(m));
    if (clearable) {
      if (gapTo(clearable) <= range + 27) {
        if (!h.attackCooldownTicks && !h.attackWindupTicks) action.cast = auto(clearable);
      } else if (order.safeLanding?.(clearable.position)) {
        action.move = walkTo(clearable.position);
        order.guardMove?.(action);
      }
    }
  }
  return action;
};

module.exports.smiteTarget = (ctx, camp) => {
  const h = ctx.self, damage = h.smiteDamage ?? 490 + 28 * h.level;
  const inRange = p => hypot(h.position.x - p.x, h.position.y - p.y) <= 550;
  const canSecure = m => m.hp > 0 && m.hp <= damage && inRange(m.position);
  const monsters = ctx.sense.monsters;
  return monsters.reduce((a, m) => m.kind === 'voidgrubs' && canSecure(m) &&
    (!a || m.hp < a.hp || m.hp === a.hp && m.id < a.id) ? m : a, undefined) ||
    monsters.find(m => !m.homeSide && m.kind !== 'scuttle' && canSecure(m)) ||
    (camp?.groveReadyInTicks > 0 && camp.hp > 0 && inRange(camp.position) && camp) ||
    (camp && !h.groveInteractionRange && canSecure(camp) && (!camp.homeSide && camp.kind !== 'scuttle' || inRange(jungle.home(camp))) && camp);
};
module.exports.opening = shop.opening;
module.exports.reset = (init) => {
  shop.reset(init);
  recall.reset();
  tradeUntil = 0;
  reinforceUntil = 0;
  waveMarch = siegeCamp = gankRally = lastReinforce = undefined;
  sampledHp = 0;
  conversionStep = undefined;
  sampledTick = -20;
  jungle.reset?.();
};
`;

export function createLolBaselineWorkspace(catalog: readonly StrategyChampion[] = [], tuning: Partial<Pick<Tactics, 'weakDepth' | 'recallHealth' | 'engageHealth' | 'readyTicks'>> = {}): SeatWorkspace {
  const tactics = {...defaultTactics,...tuning};
  const generated: WorkspaceFiles = {
    'tower-safety.js': towerSafety,
    'lane-safety.js': laneSafety,
    'macro.js': compactStrategySource(formation(tactics, true)),
    'shop.js': compactStrategySource(lolShopModule()),
    'recall.js': compactStrategySource(lolRecallModule()),
    'base.js': compactStrategySource(lolBaseModule(tactics)),
    'jungle.js': compactStrategySource(jungle(true)),
    'comms.js': compactStrategySource(comms(tactics, true)),
    ...lolCombatModules(catalog),
  };
  // Keep each generated strategy editable within the workspace byte budget.
  const formatSeatSource = (source: string) => source
    .replace(/^[ \t]*\/\/[^\n]*\n/gm, '')
    .replace(/^(?: {2})+/gm, spaces => '\t'.repeat(spaces.length / 2));
  return SeatWorkspace.fromFiles(Object.fromEntries(Object.entries(generated).map(([name, source]) => [name, formatSeatSource(source)])));
}
export const WORKSPACE_TEMPLATES = Object.freeze({
  v0_starter: Object.freeze(starter),
  rookie_brawler: Object.freeze(rookie),
  pro_tactician: Object.freeze(pro),
  lol_baseline: createLolBaselineWorkspace().files,
});
export type TemplateName = keyof typeof WORKSPACE_TEMPLATES;
export const createTemplateWorkspace = (name: TemplateName) => SeatWorkspace.fromFiles(WORKSPACE_TEMPLATES[name]);
