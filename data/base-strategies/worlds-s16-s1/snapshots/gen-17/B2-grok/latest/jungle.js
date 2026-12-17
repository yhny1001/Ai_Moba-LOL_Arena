const {max, min} = Math;
const revisit = new Map();
const clearedHome = new Set();
const spawns = { blue_buff:6000, red_buff:6000, gromp:2700, wolves:2700, raptors:2700, krugs:2700, scuttle:3000, elemental_dragon:6000, voidgrubs:9600, herald:18000, baron:24000 };
const pit = { elemental_dragon:'dragon', elder_dragon:'dragon', voidgrubs:'baron', herald:'baron', baron:'baron' };
const homes = {"blue-blue_buff":{"x":3800,"y":7600},"blue-red_buff":{"x":7550,"y":3750},"blue-gromp":{"x":2500,"y":8550},"blue-wolves":{"x":4100,"y":6050},"blue-raptors":{"x":6550,"y":4550},"blue-krugs":{"x":8950,"y":2450},"red-blue_buff":{"x":12200,"y":8400},"red-red_buff":{"x":8450,"y":12250},"red-gromp":{"x":13500,"y":7450},"red-wolves":{"x":11900,"y":9950},"red-raptors":{"x":9450,"y":11450},"red-krugs":{"x":7050,"y":13550},"voidgrub-1":{"x":4105,"y":12260},"voidgrub-2":{"x":4395,"y":12260},"voidgrub-3":{"x":4250,"y":12495},"upper-scuttle":{"x":4850,"y":11150},"lower-scuttle":{"x":11150,"y":4850}};
const pitCenters = {"dragon":{"x":11750,"y":3650},"baron":{"x":4250,"y":12350}};
const home = m => m.kind === 'scuttle' ? m.position : homes[m.id] || pitCenters[pit[m.kind]] || m.position;
let soloDragon, failedDragon;
let lastInvade;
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
module.exports = (ctx, order) => {
  const h = ctx.self, t = ctx.tick, request = order.request;
  let best, score = Infinity;
  if (t >= 600 && t < 6000 && order.role === 'jungle') {
    for (const m of ctx.sense.monsters) if (m.homeSide === order.side && m.hp === 0) clearedHome.add(m.id);
  }
  order.firstClear = order.role === 'jungle' && t < 6000 && clearedHome.size < 6;
  const weakest = ctx.sense.monsters.reduce((a,m) => m.kind === 'voidgrubs' && m.hp > 0 &&
    (!a || m.hp < a.hp || m.hp === a.hp && m.id < a.id) ? m : a, undefined);
  const grubCall = request?.targetId && ctx.sense.monsters.some(m => m.id === request.targetId && m.kind === 'voidgrubs');
  for (const m of ctx.sense.monsters) {
    const kind = m.kind, objective = pit[kind];
    if (h.groveInteractionRange && m.hp !== null) {
      if (m.groveReadyInTicks > 0) groveReadyAt.set(m.id,t+m.groveReadyInTicks);
      else groveReadyAt.delete(m.id);
    }
    let carryCamp = !objective && (order.role === 'top' || order.role === 'mid' || order.role === 'bot') &&
      t >= 16800 && !order.defense && !order.farmFirst && h.hp >= h.maxHp * 0.55 &&
      !order.wave.some(w => order.dist(h.position, w.position) <= 1350) &&
      m.hp > 0 && order.dist(h.position, m.position) <= 1350 &&
      !ctx.allies.some(a => a.hp > 0 && a.seatId[1] === '2' && order.dist(a.position, m.position) <= 1800) &&
      order.canDive(m.position) && order.safeFarmPath(m.position,55);
    if (carryCamp && order.structure?.kind==='turret' && order.structure.hp>0 && !order.pushContractTarget && !order.baseOpen) {
      const stand=order.siegeFarmStand(order.structure);
      if (stand && order.dist(h.position,stand)<=max(0,order.dist(h.position,m.position)-min(550,h.stats.attackRange+68))) {
        order.farmSiegeStand=stand;
        carryCamp=false;
      }
    } else if (carryCamp && order.siege && (order.structure || order.pushContractTarget || order.baseOpen ||
        !order.safeLanding(m.position) || order.front && order.dist(order.front.position,order.anchor)<=850)) carryCamp=false;
    if (!objective && order.role !== 'jungle' && !carryCamp) continue;
    if (kind==='elemental_dragon' && order.role==='jungle' && deferSoloDragon(ctx,order,m)) {
      if (request?.intent==='CONTEST_DRAGON' && (!request.targetId || request.targetId===m.id)) order.deferredDragonCall=true;
      continue;
    }
    const active = objective && m.hp > 0 && m.hp < m.maxHp;
    if (active && order.dist(h.position,home(m)) <= 1300) order.activePit = true;
    if (order.lanePhase && m.id !== order.pitInvitation) continue;
    if (m.hp === 0) revisit.set(m.id, m.respawnTicksRemaining === null ? Infinity : t + m.respawnTicksRemaining);
    if (m.hp > 0) revisit.delete(m.id);
    if (kind === 'voidgrubs' && (t >= 17900 ||
        (t >= 17700 && !(m.hp > 0)) || weakest && m.id !== weakest.id ||
        (ctx.sense.voidgrubs?.blue || 0) + (ctx.sense.voidgrubs?.red || 0) >= 3)) continue;
    if (kind === 'herald' && t >= 24000 || kind === 'elder_dragon' && m.hp == null && !revisit.has(m.id)) continue;
    const spawn = spawns[kind] && (objective || kind==='scuttle' || revisit.has(m.id)) ? spawns[kind] : 600;
    const arrival = (!objective && m.homeSide===order.side ? Math.max(60,Math.min(270,order.dist(h.position,m.position)*10/h.stats.moveSpeed+25)) : 60);
    if (!(m.hp > 0) && Math.max(spawn,revisit.get(m.id) || 0) > t + arrival) continue;
    if (m.hp === 0 && !objective && t >= spawn && m.homeSide!==order.side) continue;
    const invited = objective && request && (request.targetId ? request.targetId === m.id || grubCall && kind === 'voidgrubs' :
      objective === 'dragon' ? request.intent === 'CONTEST_DRAGON' : request.intent === 'START_BARON');
    const pitGap=objective && order.dist(h.position,home(m)), major=kind==='baron' || kind==='elder_dragon';
    const majorUrgent = major && t>=24000 && ((ctx.sense.deadEnemies||0)>=1 || (m.hp>0 && m.hp<m.maxHp) || (kind==='baron' && ctx.sense.alliedSiegeBuff));
    if (objective && !major && (order.farmFirst && pitGap>1800 || order.laneDuty && order.wave.length>=2 && pitGap>4500)) continue;
    const takeover = active && pitGap <= 4000 &&
      ctx.allies.some(a => a.hp > 0 && order.dist(a.position,home(m)) <= 1400);
    if (objective && order.role!=='jungle' && !invited && order.pitInvitation!==m.id &&
        (!takeover || order.collectLane && !major && pitGap>(order.farmFirst?1800:1500))) continue;
    const d = order.dist(h.position,m.position);
    const invadeRange=!objective && m.homeSide!==order.side && d<=2450 && t>=16800 &&
      ctx.allies.some(a=>a.hp>a.maxHp*0.4 && order.dist(a.position,m.position)<=900) ? 2450 : 1500;
    if (!objective && order.role === 'jungle' && order.pushLane && order.threatened && order.focus && d > h.stats.attackRange+68) {
      const threatGap=order.dist(h.position,order.focus.position);
      if (d>threatGap && order.wave.some(w => order.dist(h.position,w.position)<threatGap && order.safeLanding(w.position))) continue;
    }
    if (order.role === 'jungle' && m.hp > 0 && m.hp < m.maxHp && d <= Math.max(650,h.stats.attackRange+68) &&
        order.dist(h.position,home(m)) <= (kind === 'baron' ? 955 : kind === 'voidgrubs' ? 700 : 650)) order.clearingCamp = true;
    const alliesNearPit = ctx.allies.filter(a => a.hp > a.maxHp*0.45 && order.dist(a.position,m.position) <= 1600).length;
    if (h.lolRules && order.role === 'jungle' && !invited && !majorUrgent && !((ctx.sense.deadEnemies || 0) >= 2 || order.deathAdvantage >= 2) && (kind === 'baron' || kind === 'elder_dragon' || kind === 'herald') &&
        (m.hp == null || m.hp > m.maxHp*0.55 || h.hp < h.maxHp*0.5) && alliesNearPit < 2) continue;
    const rotate = active && (invited || takeover || order.pitInvitation === m.id) && (order.role === 'jungle' || d <= 4000);
    const teamOnPit = major && ctx.allies.some(a => a.hp > 0 && order.dist(a.position, m.position) <= 2000) && (active || ctx.sense.deadEnemies >= 1 || ctx.sense.alliedSiegeBuff);
    if ((order.siege && !carryCamp || order.baseOpen && t >= 16800) && !invited && !rotate && !takeover && !teamOnPit && !(objective && majorUrgent) && !(order.role==="jungle" && !objective && d<=1450 && m.hp>0 && !order.structureCover && !order.pushContractTarget && !order.threatened) && !(objective && m.hp > 0 && (d <= (major ? 2600 : 1400) || major && t >= 24000 && ((ctx.sense.deadEnemies || 0) >= 2 || order.deathAdvantage >= 2 || m.hp < m.maxHp || majorUrgent)))) continue;
    if (order.role !== 'jungle' && !carryCamp) {
      if (!invited && !takeover && order.pitInvitation !== m.id) {
        if (d > 4000) continue;
        if (!ctx.allies.some(a => a.hp && a.seatId[1] === '2' && order.dist(a.position,m.position) <= 1800)) continue;
      }
    } else if (!objective && order.role === 'jungle' && (m.homeSide !== order.side && kind !== 'scuttle' && !((m.hp > 0 || m.hp == null && m.id===lastInvade) && d <= invadeRange && !order.threatened && !order.firstClear &&
      !ctx.sense.visibleEnemies.some(e => e.hp > 0 && order.dist(e.position,m.position) <= 1050) && reachableInvade(ctx,m,order.dist,invadeRange)))) continue;
    const clearing = !objective && m.hp > 0 && m.hp < m.maxHp && d <= h.stats.attackRange + 180;
    const firstRotation = h.lolRules && t < 6000 && m.homeSide === order.side && !clearedHome.has(m.id);
    const readyAt = groveReadyAt.get(m.id);
    const respawn=m.hp>0 ? 0 : max(0,(revisit.get(m.id)||0)-t);
    const friends=objective && ctx.allies.some(a=>a.hp>a.maxHp*0.35 && order.dist(a.position,m.position)<=1400);
    const engaged=objective && (active || ctx.sense.visibleEnemies.some(e=>e.hp>0 && order.dist(e.position,m.position)<=1300));
    const wait = readyAt > t ? Math.min(readyAt-t,h.summoners.find(s => s.spell === 'smite')?.cooldownTicks ?? Infinity) : 0;
    if (kind==='elemental_dragon' && t>=7800 && t<9600 && weakest?.hp>0 && order.dist(h.position, weakest.position)<=1800 && !invited && !(m.hp>0 && m.hp<m.maxHp*0.8)) continue;
    let sideBias = 0;
    if (!objective && order.role === 'jungle' && t >= 4200 && !order.firstClear) {
      const stacks = (ctx.sense.voidgrubs?.blue || 0) + (ctx.sense.voidgrubs?.red || 0);
      const grubSide = t >= 7800 && t < 17700 && stacks < 3;
      const next = grubSide || t >= 17400 && t < 25200 ? pitCenters.baron : pitCenters.dragon;
      const homeGap = order.dist(home(m), next), hereGap = order.dist(h.position, next);
      sideBias = homeGap + 650 < hereGap ? -650 : homeGap > hereGap + 1600 ? 750 : 0;
    }
    const grubUrgent=kind==='voidgrubs'&&t>=7800&&t<17700&&((ctx.sense.voidgrubs?.blue||0)+(ctx.sense.voidgrubs?.red||0))<3&&m.hp>0;
    if (grubUrgent) sideBias=max(-300,min(300,sideBias));
    const objFocus=ctx.playbook?.objectiveFocus;
    let objScore=grubUrgent?(t>=9600?7000:12000):(kind==='baron'||kind==='elder_dragon'?9000:kind==='herald'?5600:kind==='elemental_dragon'?(t>=9600?8000:5600):2400);
    if (objFocus==='dragon_soul_first' && (kind==='elemental_dragon' || kind==='elder_dragon')) objScore += 3000;
    else if (objFocus==='herald_plates_first' && (kind==='voidgrubs' || kind==='herald')) objScore += 3000;
    else if (objFocus==='scale_for_late' && order.deathAdvantage<0 && (kind==='baron' || kind==='elder_dragon') && !(m.hp>0 && m.hp<m.maxHp && alliesNearPit>=2)) objScore = max(800, objScore-2500);
    const weight = sideBias + Math.max(d,Math.max(respawn,wait)*h.stats.moveSpeed/10) - (firstRotation ? 2200 : 0) - (clearing ? 1000 : 0) - (invited ? 20000 : objective ? (engaged || friends ? kind==="baron" && friends ? 18500 : 16000 : m.hp>0 ? objScore : 750) : kind.endsWith('buff') ? 400 : 0);
    if (weight < score) { best = m; score = weight; }
  }
  if (!best && order.role === 'jungle' && t < 600)
    best = ctx.sense.monsters.find(m => m.kind === 'blue_buff' && m.homeSide === order.side);
  order.epic = best && pit[best.kind];
  if (order.epic && best.hp > 0) {
    const center = home(best), distance = p => order.dist(p,center);
    const allies = ctx.allies.filter(a => a.hp > 0 && distance(a.position) <= 1400);
    const local = distance(h.position) <= 1600;
    const fighting = (a,e) => order.dist(a.position,e.position) <= max(a.stats.attackRange,e.attackRange || 550)+100;
    const threats = ctx.sense.visibleEnemies.filter(e => e.hp > 0 &&
      (distance(e.position) <= 1300 || order.dist(h.position,e.position) <= 1180 && (fighting(h,e) || allies.some(a=>fighting(a,e)))) &&
      !(order.knownTurrets || []).some(t => order.dist(t.position,e.position) <= 850));
    const enemiesAtPit = threats.filter(e => distance(e.position) <= (e.attackRange || 550)+100);
    const enemyClear = best.hp < best.maxHp && enemiesAtPit.length && distance(h.position) > h.stats.attackRange+100 &&
      !allies.some(a => distance(a.position) <= a.stats.attackRange+100);
    const close = threats.filter(e => distance(e.position) <= 750).length;
    const smite = h.smiteDamage || 490+28*h.level;
    const major = best.kind === 'baron' || best.kind === 'elder_dragon';
    const low = best.hp <= max(best.maxHp*(major ? 0.25 : 0.28),smite*(major ? 2.5 : 2));
    const smiteReady = order.role === 'jungle' && h.summoners.some(s => s.spell === 'smite' && !s.cooldownTicks);
    const pitGapNow = order.dist(h.position, best.position);
    const mustSmite = smiteReady && best.hp <= smite && pitGapNow <= 550;
    const smiteWalk = smiteReady && best.hp > 0 && best.hp <= smite * 2.5 && pitGapNow > 550 && pitGapNow <= 1400;
    if (smiteWalk) order.smiteApproach = true;
    const steal = local && (low || mustSmite) && (enemyClear || close && !allies.length) && smiteReady && pitGapNow <= 550;
    if (local && (best.hp < best.maxHp || threats.length || mustSmite)) {
      if (steal) order.pitMode = 'steal';
      else if ((low || mustSmite) && allies.length+1 >= close) order.pitMode = 'burn';
      else if (threats.length && (enemyClear || threats.length >= 2 || threats.length >= allies.length+1 || close && !allies.length)) {
        order.pitMode = 'peel'; order.contestedPit = true;
        const priority = e => (e.seatId?.[1] === '2' ? -100000 : 0) + e.hp + (e.shield || 0);
        order.focus = threats.reduce((a,e) => priority(e) < priority(a) ? e : a);
      } else order.pitMode = 'burn';
    }
  }
  lastInvade=best && !pit[best.kind] && best.homeSide !== order.side ? best.id : undefined;
  return best;
};
module.exports.home = home;
module.exports.abandonDragon = (h,m) => {
  if (!soloDragon || m?.kind!=='elemental_dragon' || !(m.hp>0 && m.hp<soloDragon.dragonHp && h.hp<soloDragon.hp)) return;
  failedDragon={level:h.level,ad:h.stats.attackDamage,ap:h.stats.abilityPower,armor:h.stats.armor,mr:h.stats.magicResist,
    maxHp:m.maxHp,healthCost:soloDragon.hp-h.hp,damage:soloDragon.dragonHp-m.hp};
  soloDragon=undefined;
};
module.exports.reset = () => { revisit.clear(); clearedHome.clear(); groveReadyAt.clear(); soloDragon=failedDragon=lastInvade=undefined; };
