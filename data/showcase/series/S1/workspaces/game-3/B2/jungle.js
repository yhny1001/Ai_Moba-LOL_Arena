const {max, min} = Math;
const {latch} = require('@arena/sdk/decision');
const revisit = new Map();
const clearedHome = new Set();
const spawns = { elemental_dragon:6000, voidgrubs:9600, herald:18000, baron:24000, scuttle:2400 };
const pit = { elemental_dragon:'dragon', elder_dragon:'dragon', voidgrubs:'baron', herald:'baron', baron:'baron' };
const homes=Object.fromEntries([["blue-blue_buff",3800,7600],["blue-red_buff",7550,3750],["blue-gromp",2500,8550],["blue-wolves",4100,6050],["blue-raptors",6550,4550],["blue-krugs",8950,2450],["red-blue_buff",12200,8400],["red-red_buff",8450,12250],["red-gromp",13500,7450],["red-wolves",11900,9950],["red-raptors",9450,11450],["red-krugs",7050,13550],["voidgrub-1",4105,12260],["voidgrub-2",4395,12260],["voidgrub-3",4250,12495]].map(([id,x,y])=>[id,{x,y}]));
const pitCenters = {"dragon":{"x":11750,"y":3650},"baron":{"x":4250,"y":12350}};
const home = m => m.kind === 'scuttle' ? m.position : homes[m.id] || pitCenters[pit[m.kind]] || m.position;
let soloDragon, failedDragon, pitRallyHold, pitRallySnap, yieldedPit;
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
module.exports = (ctx, order) => {
	const {self:h, tick:t, sense, allies:teammates}=ctx;
	const {role, side, dist, structure, book, pitInvitation, farmFirst, threatened, wave, baseOpen, pushContractTarget, siege, request}=order;
	const jungler=role==='jungle', gapTo=unit=>dist(h.position,unit.position);
	const {monsters,visibleEnemies,voidgrubs}=sense;
	let best, score = Infinity;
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
	if (cover && !order.firstClear && t >= 4800) {
		const laner=teammates.find(a=>a.hp && ['','top','','mid','bot','bot'][Number(a.seatId[1])]===coverLane);
		const e=laner && visibleEnemies.find(e=>e.hp && dist(e.position,laner.position)<1100 && gapTo(e)<=1400 && order.canDive(e.position) &&
			(e.hp<e.maxHp*0.55 || teammates.some(a=>a.hp>0 && dist(a.position,e.position)<=(a.stats.attackRange||300)+220 && (a.attackCooldownTicks||a.hp<a.maxHp*0.8))));
		if (e) order.reinforce=e;
		else if (t>=6000 && laner && plan==='cover_weak_side_dive' && seen && dist(seen.position,laner.position)<1600 && gapTo(laner)<=1200 &&
			visibleEnemies.some(v=>v.hp>0 && dist(v.position,laner.position)<=800))
			order.countergank=laner.position;
	}
	const weakest = monsters.reduce((a,m) => m.kind === 'voidgrubs' && m.hp > 0 &&
		(!a || m.hp < a.hp || m.hp === a.hp && m.id < a.id) ? m : a, undefined);
	const grubCall = request?.targetId && monsters.some(m => m.id === request.targetId && m.kind === 'voidgrubs');
	for (const m of monsters) {
		if (yieldedPit && yieldedPit.id===m.id && t<yieldedPit.until) continue;
		const {kind,position,homeSide,hp,maxHp}=m, objective=pit[kind], d=gapTo(m), atHome=homeSide===side;
		const fighting=hp>0 && hp<maxHp, nearby=(u,r)=>dist(u.position,position)<=r;
		const alliedJungle=()=>teammates.some(a=>a.hp && a.seatId[1]==='2' && nearby(a,1800));
		if (objective && t<18000 && !request) {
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
		}
		const active=objective && fighting, pitGap=objective && dist(h.position,home(m));
		if (active && pitGap <= 1300) order.activePit = true;
		if (order.lanePhase && m.id !== pitInvitation) continue;
		const pubEpic = objective && ctx.sense.public?.epics?.find(ep => ep.kind === kind);
		const campIntel = !objective && ctx.sense.intel?.camps?.[m.id];
		if (pubEpic?.status === 'retired') continue;
		if (hp > 0) {
			revisit.delete(m.id);
		} else if (campIntel?.state === 'empty' && m.respawnTicksRemaining == null) {
			const estimate = campIntel.firstSeenEmptyTick + (kind.endsWith('buff') ? 6000 : kind === 'scuttle' ? 3000 : 2700);
			revisit.set(m.id, max(estimate, hp === 0 ? t + 600 : revisit.get(m.id) || 0));
		} else if (hp === 0) {
			if (m.respawnTicksRemaining !== null) revisit.set(m.id, t + m.respawnTicksRemaining);
			else if (pubEpic && pubEpic.respawnTick !== undefined) revisit.set(m.id, pubEpic.respawnTick);
			else if (pubEpic) continue;
			else revisit.set(m.id, Infinity);
		} else if (pubEpic) {
			if (pubEpic.status === 'alive') revisit.delete(m.id);
			else if (pubEpic.respawnTick !== undefined) revisit.set(m.id, pubEpic.respawnTick);
			else if (pubEpic.status === 'not_spawned') {
				const at = pubEpic.respawnTick ?? spawns[kind] ?? Infinity;
				if (!(jungler && at > t && at - t <= 600)) continue;
				revisit.set(m.id, at);
			}
		} else if (campIntel) {
			if (campIntel.state === 'respawning') revisit.set(m.id, campIntel.respawnTick);
			else if ((revisit.get(m.id) || 0) <= t) revisit.delete(m.id);
		}
		if (kind === 'voidgrubs' && (t >= 17900 ||
				(t >= 17700 && !(hp > 0)) || weakest && m.id !== weakest.id ||
				(voidgrubs?.blue || 0) + (voidgrubs?.red || 0) >= 3)) continue;
		if (kind === 'herald' && t >= 24000 || kind === 'elder_dragon' && hp == null && !revisit.has(m.id)) continue;
		const spawn = spawns[kind] || 600;
		const leadIn = kind==='baron'||kind==='elder_dragon'||kind==='elemental_dragon'||kind==='herald' ? 600 : 60;
		const arrival = (!objective && atHome ? Math.max(60,Math.min(270,d*10/h.stats.moveSpeed+25)) : leadIn);
		if (!(hp > 0) && Math.max(spawn,revisit.get(m.id) || 0) > t + arrival) continue;
		if (hp === 0 && !objective && t >= spawn && (!atHome || m.respawnTicksRemaining == null)) continue;
		const invited = objective && request && (request.targetId ? request.targetId === m.id || grubCall && kind === 'voidgrubs' :
			objective === 'dragon' ? request.intent === 'CONTEST_DRAGON' : request.intent === 'START_BARON');
		const major=kind==='baron' || kind==='elder_dragon';
		const due=!(hp>0) ? max(0,(revisit.get(m.id)||spawns[kind]||0)-t) : 0;
		if (objective && due > 0 && (order.baseOpen || order.freeSiege)) continue;
		if (order.freeSiege && objective && !major && (due > 300 || hp > 0 && hp >= maxHp * 0.5)) continue;
		if (major && order.canRaceNexus && order.raceNexusTicks < (due > 0 ? due : 160) && (due > 300 || hp > 0 && hp >= maxHp * 0.5)) continue;
		const dragonUrgent=kind==='elemental_dragon' && !order.baseOpen && !order.freeSiege && (book?.objectiveFocus==='dragon_soul_first' || order.soulPoint) && ((sense.deadEnemies||0)>=1 || (hp>0 && hp<maxHp) || due>0 && due<=600);
		const pitAllies=teammates.filter(a=>a.hp>a.maxHp*0.35 && dist(a.position,home(m))<=1800).length;
		const unstartedSolo=major && hp>0 && hp>=maxHp*0.95 && (sense.deadEnemies||0)<2 && pitAllies<2 && !(invited && pitAllies>=1);
		const majorOpen=jungler && major && !order.baseOpen && !order.freeSiege && t>=22800 && !unstartedSolo && (hp>0 || due<=600);
		const majorUrgent=!order.baseOpen && !order.freeSiege && !unstartedSolo && ((major && t>=22800 && ((sense.deadEnemies||0)>=1 || (hp>0 && hp<maxHp) || due>0 && due<=600)) || dragonUrgent || majorOpen);
		if (objective && !major && (farmFirst && pitGap>1800 || order.laneDuty && wave.length>=2 && pitGap>4500)) continue;
		const takeover = active && pitGap <= 4000 &&
			teammates.some(a => a.hp > 0 && dist(a.position,home(m)) <= 1400);
		if (objective && !jungler && !invited && pitInvitation!==m.id &&
				(!takeover || order.collectLane && !major && pitGap>(farmFirst?1800:1500))) continue;
		const invadeRange=jungler && scoutUntil>t && scoutSide!==flank(position) && hp>0 ? 3200 : !objective && !atHome && d<=2450 && t>=16800 &&
			teammates.some(a=>a.hp>a.maxHp*0.4 && nearby(a,900)) ? 2450 : 1500;
		if (!objective && jungler && order.pushLane && threatened && order.focus && d > h.stats.attackRange+68) {
			const threatGap=gapTo(order.focus);
			if (d>threatGap && wave.some(w => gapTo(w)<threatGap && order.safeLanding(w.position))) continue;
		}
		if (jungler && fighting && d <= Math.max(650,h.stats.attackRange+68) &&
				dist(h.position,home(m)) <= (kind === 'baron' ? 955 : kind === 'voidgrubs' ? 700 : 650)) order.clearingCamp = true;
		const prepSoon = due > 0 && due <= 600 && !order.baseOpen && !order.freeSiege && (kind==='baron'||kind==='elder_dragon'||kind==='elemental_dragon'||kind==='herald');
		if (unstartedSolo || h.lolRules && jungler && !invited && !majorUrgent && !prepSoon && (kind === 'baron' || kind === 'elder_dragon' || kind === 'herald') &&
				(hp == null || hp > maxHp*0.65) && !teammates.some(a => a.hp > a.maxHp*0.35 && nearby(a, majorUrgent ? 3000 : 2000))) continue;
		const rotate = active && (invited || takeover || pitInvitation === m.id) && (jungler || d <= 4000);
		const safeJungleFarm = jungler && !objective && hp>0 && h.hp>h.maxHp*0.55 && d<=2200 && !order.defense && !threatened && !visibleEnemies.some(e=>e.hp>0 && gapTo(e)<=1000) && !(order.baseOpen && sense.minions.some(m=>m.hp>0 && m.side!==side && m.kind==='super' && dist(m.position, order.fountain)<3200));
		if ((siege && !carryCamp || baseOpen && t >= 16800) && !invited && !rotate && !takeover && !majorUrgent && !safeJungleFarm && !(jungler && !objective && d<=1450 && hp>0 && !order.structureCover && !pushContractTarget && !threatened) && !(objective && (d <= 1100 && hp > 0 || dragonUrgent))) continue;
		if (!jungler && !carryCamp) {
			if (!invited && !takeover && pitInvitation !== m.id) {
				if (d > 4000) continue;
				if (!alliedJungle()) continue;
			}
		} else if (!objective && jungler && (!atHome && kind !== 'scuttle' && !((hp > 0 || hp == null && m.id===lastInvade) && d <= invadeRange && !threatened && !order.firstClear &&
			!visibleEnemies.some(e => e.hp > 0 && nearby(e,1050)) && reachableInvade(ctx,m,dist,invadeRange)))) continue;
		const clearing = !objective && fighting && d <= h.stats.attackRange + 180;
		const firstRotation = h.lolRules && t < 6000 && atHome && !clearedHome.has(m.id);
		const readyAt = groveReadyAt.get(m.id);
		const respawnRaw=hp>0 ? 0 : max(0,(revisit.get(m.id)||spawn)-t);
		const homeUp = jungler && monsters.some(c => c.hp > 0 && c.homeSide === side && !pit[c.kind] && gapTo(c) <= 2200);
		const closing=jungler && !unstartedSolo && !order.freeSiege && !order.baseOpen && !(order.reinforce && dist(h.position,order.reinforce.position)<=1400) && !homeUp && respawnRaw > 0 && respawnRaw <= 600 && (major || kind==='elemental_dragon' || kind==='herald');
		const respawn=closing ? 0 : respawnRaw;
		const friends=objective && teammates.some(a=>a.hp>a.maxHp*0.35 && nearby(a,1400));
		const engaged=objective && (active || visibleEnemies.some(e=>e.hp>0 && nearby(e,1300)));
		const wait = readyAt > t ? Math.min(readyAt-t,h.summoners.find(s => s.spell === 'smite')?.cooldownTicks ?? Infinity) : 0;
		const focusBonus=book?.objectiveFocus==='dragon_soul_first' && String(kind).endsWith('dragon') || book?.objectiveFocus==='herald_plates_first' && (kind==='herald'||kind==='voidgrubs') ? 1800 : 0;
		const invadeBias=/invade/i.test(book?.level1Plan||'') && t<4800 && !atHome ? 800 : 0;
		const weight = Math.max(d,Math.max(respawn,wait)*h.stats.moveSpeed/10) - (closing?14000:0) - focusBonus - invadeBias - (firstRotation && plan && flank(position)===(clearedHome.size<3 && plan==='full_clear_to_strong_side'?weak:strong)?1450:0) - (homeSide && !atHome && scoutUntil>t && scoutSide!==flank(position)?2400:0) - (firstRotation ? 2200 : 0) - (clearing ? 1000 : 0) - (invited ? 20000 : objective ? (engaged || friends ? kind==="baron" && friends ? 18500 : 16000 : hp>0 ? 2400 : 750) : kind.endsWith('buff') ? 400 : 0);
		if (weight < score) { best = m; score = weight; }
	}
	if (!best && jungler && t < 600)
		best = (plan && monsters.find(m=>m.kind.endsWith('buff') && m.homeSide===side && flank(m.position)===(plan==='full_clear_to_strong_side'?weak:strong))) || monsters.find(m => m.kind === 'blue_buff' && m.homeSide === side);
	order.epic = best && pit[best.kind];
	if (jungler && best && order.epic) {
		const due=best.hp>0 ? 0 : max(0,(revisit.get(best.id)||spawns[best.kind]||0)-t);
		const prepWindow = 600;
		if (!order.baseOpen && !order.freeSiege && !(due>0 && order.reinforce && dist(h.position,order.reinforce.position)<=1400) && !(order.canRaceNexus && order.raceNexusTicks < (due>0?due:160)) && !monsters.some(c => c.hp>0 && c.homeSide===side && !pit[c.kind] && dist(h.position,c.position)<=1800) && (best.hp>0 && best.hp<best.maxHp || due>0 && due<=prepWindow)) { order.prepPit=true; order.visionPit=pit[best.kind]; }
	}
	if (order.epic && best.hp > 0) {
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
		const pitBill = require('@arena/sdk/tower-safety').inspectPit(ctx, best);
		const billFocus = pitBill.primaryFocusId && sense.visibleEnemies.find(e => e.hp > 0 && e.id === pitBill.primaryFocusId);
		const soloPit = !allies.length && (threats.length || pitBill.shouldTurnAndFight);
		if (local && (best.hp < best.maxHp || threats.length || pitBill.inCommitFinishWindow || pitBill.shouldTurnAndFight)) {
			if (pitBill.inCommitFinishWindow) {
				order.pitMode = 'burn';
				order.contestedPit = false;
			} else if (pitBill.shouldTurnAndFight && allies.length) {
				order.pitMode = 'peel';
				order.contestedPit = true;
				if (billFocus) order.focus = billFocus;
			} else if (soloPit && pitBill.shouldTurnAndFight && best.hp > smite * 1.35) {
				order.pitMode = undefined;
				order.contestedPit = false;
				order.pitAbort = true;
			} else if (soloPit && best.hp > smite * 1.35) order.contestedPit = false;
			else if (steal) order.pitMode = 'steal';
			else if (low && allies.length + 1 >= close) order.pitMode = 'burn';
			else if (!soloPit) order.pitMode = 'burn';
		}
	}
	lastInvade=best && !pit[best.kind] && best.homeSide !== side ? best.id : undefined;
	return best;
};
module.exports.home = home;
module.exports.spawns=spawns;
module.exports.pits=pit;
module.exports.abandonDragon = (h,m) => {
	if (!soloDragon || m?.kind!=='elemental_dragon' || !(m.hp>0 && m.hp<soloDragon.dragonHp && h.hp<soloDragon.hp)) return;
	failedDragon={level:h.level,ad:h.stats.attackDamage,ap:h.stats.abilityPower,armor:h.stats.armor,mr:h.stats.magicResist,
		maxHp:m.maxHp,healthCost:soloDragon.hp-h.hp,damage:soloDragon.dragonHp-m.hp};
	soloDragon=undefined;
};
module.exports.yieldPit = (id, until) => { yieldedPit = id ? {id, until} : undefined; };
module.exports.reset = () => { revisit.clear(); clearedHome.clear(); groveReadyAt.clear(); previousCs=scoutSide=scoutUntil=soloDragon=failedDragon=lastInvade=pitRallyHold=pitRallySnap=yieldedPit=undefined; };
