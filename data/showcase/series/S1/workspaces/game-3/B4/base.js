const { max, min, hypot } = Math;
const auto=unit=>({slot:'AA',targetUnitId:unit.id});
const attackPeriod = h => max(1, Math.round(1000 / max(1, h.stats.attacksPerThousandTicks)));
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
		if ((o.laneDisengage || o.declinedTrade) && gap > range+80 && o.enemies.some(e=>o.dist(m.position,e.position)<=(e.attackRange || 450)+80)) continue;
		if (gap < nearest) { nearest = gap; nearWave = m; }
		const siege = m.kind === 'siege';
		if (yieldCs && !(share && (siege && m.hp <= m.maxHp * (range >= 350 ? 0.3 : 0.5) || m.kind === 'melee' && m.hp <= m.maxHp * 0.2))) continue;
		if (push && canShoveBlocker(o, m, gap, range)) {
			const score = (m.kind === 'super' ? 4 : siege ? 3 : m.targetId === o.front.id ? 2 : 1) * 10000 - gap;
			if (score > priority) { priority = score; blocker = m; }
		}
		if (gap > reach) continue;
		const hit = ctx.math.estimateDamage('AA', m.id);
		if (!wave || m.hp < wave.hp) wave = m;
		if (m.hp > 2.2 * hit + (m.incomingTowerDamagePerTick + m.incomingMinionDamagePerTick) * (period + 8) &&
				(!highWave || m.hp > highWave.hp)) highWave = m;
		const f = autoForecast(h, m, gap, period, o.measuredWindup);
		if (f.hpHigh > hit || f.hasNext && f.hpLow <= 0 && !(gap <= reach && m.hp <= hit && (m.nextHitTicks >= f.impactHigh || m.hp > m.nextHitDamage))) continue;
		const score = (f.hpHigh > 0 ? f.hpHigh : hit + m.hp) + f.travel * 15 - (siege ? hit : 0);
		if (score < urgency) { urgency = score; lastHit = m; }
	}
	if (blocker && (!lastHit || ['siege', 'super'].includes(blocker.kind))) return { wave: blocker, nearWave, shoving: true };
	return { lastHit, wave, highWave, nearWave };
}
let waveMarch, siegeCamp, tradeUntil = 0, lastReinforce, gankRally, reinforceUntil = 0;
let conversionStep, pitTrip, pitRetryUntil = 0;
let sampledHp = 0, sampledTick = -20;
module.exports = (ctx, order, openingItem) => {
	const {self:h, tick, allies} = ctx, here = h.position, dist = order.dist, range = h.stats.attackRange;
	const recallState = recall.state;
	order.waitingUnderFire = recall.waitingUnderFire;
	const underFire=recall.waitingUnderFire(ctx);
	const gapTo = unit => dist(here, unit.position);
	const { hp, maxHp } = h, { visibleEnemies } = ctx.sense, { alliesNear, enemiesNear, anchor, wave, front, clash,
		role, defense, fountain, threatened, siege, convert, lanePhase, waveState, structureCover, minionAggro, enemies, collectAt, collectLane, cutWave, globalArrival } = order;
	if (h.suppressedTicks > 0 && !(h.stasisTicks > 0)) shop.noteSuppression();
	const holdRecall = !order.freeSiege && recall.maintainChannel(ctx, order);
	if (holdRecall) return holdRecall;
	const towerExit = order.escapeTower?.(false);
	if (towerExit) return towerExit;
	if (role==='bot' && !defense && !order.criticalBase && !order.atShop && !h.recallTicksRemaining &&
			(order.freeSiege || siege || convert) && (order.conversion || order.structure)?.kind!=='nexus') {
		const evade=dodgeLane(ctx,order,threatens,true);
		if (evade) return evade;
		if (underFire && !h.attackWindupTicks && hp<maxHp*.60 &&
				(minionAggro>=2 || enemies.some(e=>gapTo(e)<=(e.attackRange || 450)+160))) {
			order.laneDisengage=order.hold=true;
			return recall.fallBack(ctx,order,hp<maxHp*.35);
		}
	}
	if (order.freeSiege && !order.criticalBase && !defense) {
		const t=order.conversion || order.structure;
		const cover=t && ctx.sense.minions.some(m=>m.hp && m.side===order.side && dist(m.position,t.position)<=900);
		if (t?.hp>0 && cover && (t.kind!=='turret' || t.aggroTargetId!==h.id && order.safeCover(t))) {
			recallState.resetting=false; recallState.regroupUntil=0;
			order.target=t; order.hold=order.siege=true;
			const inRange=gapTo(t)<=range+100;
			const hit=inRange && !h.attackCooldownTicks && !h.attackWindupTicks && !h.blindedTicks && (h.resourceType!=='ammo' || h.resource>0);
			const result={move:inRange || h.attackWindupTicks?stopMove():walkTo(t.position),...(hit && {cast:auto(t)}),intentTag:t.kind==='nexus'?'终结对局':'集中拆建筑'};
			order.guardMove?.(result);
			return result;
		}
	}
	const fountainStep = !order.freeSiege && recall.handleInterruptedOrFountain(ctx, order, openingItem);
	if (fountainStep) return fountainStep;
	let request = order.request, focus = order.focus, tower = order.tower, structure = order.structure;
	let pitRally = request && (request.intent === 'START_BARON' || request.intent === 'CONTEST_DRAGON');
	const action={move:walkTo(anchor),intentTag:'推线'};
	function rally(target,intentTag) {
		action.move=walkTo(target); action.intentTag=intentTag;
		order.guardMove?.(action); return action;
	}
	if (!hp) { order.hold = true; return {}; }
	if (tick - sampledTick >= 20 || hp > sampledHp + maxHp * 0.10) {
		sampledHp = hp; sampledTick = tick;
	}
	if (role==='bot' && (defense || order.criticalBase)) {
		pitTrip=undefined; pitRetryUntil=0;
		request=order.request=undefined; pitRally=false;
	}
	if (role==='bot' && defense && (order.criticalBase || order.atPit) && dist(here,fountain)>2600 && gapTo(defense)>range+150) {
			order.hold=order.laneDisengage=true;
			const recallTravel=h.stats.moveSpeed/10*(h.baronBuffTicksRemaining>0?80:160)+dist(fountain,defense.position);
			if (gapTo(defense)>recallTravel && recall.safeToRecall(ctx,order)) {
				recallState.resetting=true;
				return recall.fallBack(ctx,order,true);
			}
			return {move:walkTo(defense.position),intentTag:'回防高地'};
		}
	const camp = !defense && !order.criticalBase && !order.freeSiege && jungle(ctx, order);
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
	const botLane=role==='bot' && lanePhase && !defense;
	const shelter=botLane && ctx.sense.structures.some(t=>t.hp>0 && t.side===order.side && t.kind==='turret' && gapTo(t)<=760);
	const immediateThreat=enemies.some(e=>gapTo(e)<=(e.attackRange || 450)+85) || minionAggro>=2;
	const recoverWave=botLane && !immediateThreat && (h.potionTicksRemaining>0 || shelter && order.waveToCollect);
	if (role==='bot' && !order.freeSiege && !defense && !order.atShop && (hp<maxHp*(recoverWave?.25:.30) || hp<maxHp*(lanePhase?.33:.37) && immediateThreat)) {
		recallState.resetting=true;
		order.laneDisengage=true;
		return recall.fallBack(ctx,order,true);
	}
	const pit=!order.freeSiege && (order.prepPit || order.preEpicRally && order.preEpicPit), left=order.pitCountdown ?? order.preEpicEta;
	const prepTravel=pit ? Math.ceil(max(0,dist(here,pit)-1250)*1.25/max(1,h.stats.moveSpeed/10)) : 0;
	const prepLead=600;
	const pending=ctx.comms.activeContract;
	const invite=pending?.status==='PENDING' && pending.request;
	const escort=pit && invite?.rallyPos && ['START_BARON','CONTEST_DRAGON'].includes(invite.intent) &&
		invite.invitedSeats?.includes(h.seatId) && dist(invite.rallyPos,pit)<=1800 && order.pitReady(invite.rallyPos);
	const needWave=botLane && !order.waveCrashed && !escort && !pitRally && !order.activePitContract &&
		left>prepTravel+160 && (order.waveToCollect || wave.some(m=>gapTo(m)<=1400));
	const prepDue=pit && !order.tradePit && left<=prepLead && !needWave;
	const resetTravel=pit ? (h.baronBuffTicksRemaining>0?80:160)+Math.ceil(max(0,dist(fountain,pit)-1300)*1.25/max(1,h.stats.moveSpeed/10))+20 : 0;
	const resetFits=!pit || order.tradePit || left>resetTravel;
	const crashBudget=min(1300,max(900,shop.state.nextCombine));
	const resetGold=role==='bot' && !order.freeSiege && !order.endWindow && h.gold>=(order.waveCrashed?crashBudget:1650) && !shop.state.fullyBuilt && !defense && !order.criticalBase &&
		!threatened && !immediateThreat && !pitRally && !epic && !order.activePit && !order.activePitContract && !order.secure &&
		!order.convert && !order.siege && !order.crashNow && !order.nearFountain && !recallState.leavingShop && dist(here,fountain)>2600 &&
		resetFits && (!prepDue || order.waveCrashed) && (order.waveCrashed || !order.waveToCollect && !wave.some(m=>gapTo(m)<=1400) ||
			h.gold>=(lanePhase?2300:1800) && !wave.some(m=>gapTo(m)<=range+27 && order.safeFarm(m) &&
				m.hp<=ctx.math.estimateDamage('AA',m.id)+max(0,m.nextHitTicks<=12 ? m.nextHitDamage || 0 : 0)));
	if (resetGold && !h.attackWindupTicks && recall.safeToRecall(ctx,order) && shop.purchase(ctx,order)) {
		recallState.resetting=order.hold=true;
		return {move:{mode:'recall'},intentTag:'推线后回城补装'};
	}
	const samePit=pit && pitRally && request.rallyPos && dist(request.rallyPos,pit)<=1800;
	if (role==='bot' && !defense && !order.criticalBase && !order.freeSiege && !order.atShop) {
		const locked=!order.burnTarget && order.activePitContract && ctx.comms.activeContract?.request;
		const called=locked && (locked.intent==='CONTEST_DRAGON'?'dragon':'baron');
		const nearby=ctx.sense.monsters.find(m=>jungle.pits[m.kind] && m.hp>0 && m.hp<m.maxHp && gapTo(m)<=1550 && order.pitReady(jungle.home(m)) && allies.some(a=>a.hp>0 && dist(a.position,jungle.home(m))<=1550));
		const live=called ? ctx.sense.monsters.find(m=>jungle.pits[m.kind]===called && m.hp>0 && (!locked.targetId || m.id===locked.targetId || m.kind==='voidgrubs')) : epic && camp?.hp>0 ? camp : nearby;
		const center=live ? jungle.home(live) : called ? (called==='dragon'?{x:11750,y:3650}:{x:4250,y:12350}) : undefined;
		if (center && (called || live && (epic || gapTo(live)<=1550))) {
			const gap=dist(here,center);
			const report=live && (order.pitLedger?.monsterId===live.id ? order.pitLedger : jungle.syncPit(ctx,order,live));
			const state=report?.recommendedTeamState;
			const team=allies.filter(a=>a.hp>a.maxHp*.4 && !a.stasisTicks && dist(a.position,center)<=1350);
			const junglerInside=allies.some(a=>a.hp>0 && a.seatId[1]==='2' && dist(a.position,report?.pitCenter || center)<=650);
			const burn=state==='COMMIT_FINISH' || state==='UNCONTESTED_BURN' || state==='BURN_WITH_ZONER' && report.zonerSeatId!==h.seatId;
			const enter=live && junglerInside && burn && hp>maxHp*.38;
			if (enter) {
				pitTrip=undefined;
				order.epic=jungle.pits[live.kind]; order.obj=order.target=live;
				order.pitMode='burn'; order.stopPitBurn=order.contestedPit=false;
				const ready=gapTo(live)<=range+68 && gap<=(live.kind==='baron'?955:live.kind==='voidgrubs'?700:550);
				const hit=ready && !h.attackCooldownTicks && !h.attackWindupTicks && !h.blindedTicks && (h.resourceType!=='ammo' || h.resource>0);
				return {move:ready || h.attackWindupTicks?stopMove():walkTo(center),...(hit && {cast:auto(live)}),intentTag:'争夺史诗资源'};
			}
			if (live && state==='TURN_AND_FIGHT' && gapTo(live)<=1950) {
				pitTrip=undefined;
				order.obj=live; order.target=undefined;
				order.pitMode='peel'; order.stopPitBurn=order.contestedPit=true;
				order.hold=false;
				return {move:stopMove(),intentTag:'停龙转火'};
			}
			order.pitScreen=center; order.pitApproach=true; order.stopPitBurn=true;
			order.obj=live; order.target=undefined; order.hold=true;
			order.pitMode=state==='TURN_AND_FIGHT'?'peel':undefined;
			order.contestedPit=state==='TURN_AND_FIGHT';
			const dodge=dodgeLane(ctx,order,threatens,true);
			if (dodge && dist(dodge.move.target,center)>=min(1200,gap)) return dodge;
			if (hp<=maxHp*.38 || tower && tower.aggroTargetId===h.id) return recall.fallBack(ctx,order,true);
			const safe=p=>ctx.nav.isWalkable(p) && order.safeLanding(p) && (!order.riverLimit || order.homeSidePoint(p)) && !visibleEnemies.some(e=>e.hp>0 && dist(e.position,p)<=(e.attackRange || 450)+90) && !ctx.sense.activeSkillshots.some(s=>threatens(s,order.side,p,10));
			const key='screen:'+center.x+','+center.y;
			if (pitTrip?.key!==key || pitTrip.tick!==tick-1) pitTrip={key};
			pitTrip.tick=tick;
			const enemy=visibleEnemies.filter(e=>e.hp>0 && !e.stasisTicks && !ctx.tactics?.stasisTicks?.(e.id) && !order.protectedFoe?.(e) && gapTo(e)<=range+43 && order.safeLanding(e.position)).sort((a,b)=>Number(b.id===report?.primaryFocusId)-Number(a.id===report?.primaryFocusId) || gapTo(a)-gapTo(b))[0];
			if (enemy && gap>=1200 && !h.attackCooldownTicks && !h.attackWindupTicks && !h.blindedTicks && (h.resourceType!=='ammo' || h.resource>0) && (team.length>=2 || gapTo(enemy)>(enemy.attackRange || 450)+43)) {
				order.target=order.focus=enemy;
				return {move:stopMove(),cast:auto(enemy),intentTag:'坑口集火英雄'};
			}
			if (gap>=1250 && gap<=1400 && safe(here)) {
				order.rallyPoint={x:Math.round(here.x),y:Math.round(here.y)};
				return {move:stopMove(),intentTag:'守住资源入口'};
			}
			if (!pitTrip.goal || !safe(pitTrip.goal) || tick-pitTrip.chosen>=60) {
				const angle=Math.atan2(fountain.y-center.y,fountain.x-center.x);
				let best=Infinity; pitTrip.goal=undefined; pitTrip.chosen=tick;
				for (const turn of [0,.4,-.4,.8,-.8,1.2,-1.2,1.6,-1.6,2,-2,2.6,-2.6,Math.PI]) {
					const p={x:Math.round(center.x+1275*Math.cos(angle+turn)),y:Math.round(center.y+1275*Math.sin(angle+turn))};
					const score=dist(here,p)+dist(fountain,p)*.28;
					if (score<best && safe(p)) {best=score;pitTrip.goal=p;}
				}
			}
			if (pitTrip.goal) {
				order.rallyPoint=pitTrip.goal;
				return rally(pitTrip.goal,'前往资源入口');
			}
			return gap<1200 || immediateThreat ? recall.fallBack(ctx,order,false) : {move:stopMove(),intentTag:'等待安全入口'};
		}
	}
	const epicBusy=epic && (!camp || !pit || dist(camp.position,pit)>1800 || pitMode==='burn' || pitMode==='steal' || pitMode==='peel' || order.contestedPit || order.secure || camp.hp>0 && camp.hp<camp.maxHp);
	const towerDanger=tower && (tower.aggroTargetId===h.id || !order.cover && gapTo(tower)<980);
	const pitDanger=threatened || immediateThreat || towerDanger || recall.waitingUnderFire(ctx) ||
		role==='bot' && pit && ctx.sense.activeSkillshots.some(s=>threatens(s,order.side,here,10));
	const canStage=role==='bot' && pit && !order.tradePit && (!pitRally || samePit) && !defense && !order.criticalBase && !globalArrival && !pitDanger && hp>maxHp*.38 && !epicBusy;
	const riverFight=canStage && order.pitAttendance>=2 && visibleEnemies.some(e=>e.hp>0 && dist(e.position,pit)<=1600);
	if (!canStage || riverFight) {
		if (role==='bot' && pit && (pitDanger || riverFight)) pitRetryUntil=tick+10;
		else if (pitTrip?.goal && pitTrip.tick===tick-1) pitRetryUntil=tick+10;
		pitTrip=undefined;
	}
	else {
		const gap=dist(here,pit), key=pit.x+','+pit.y+'@'+(left>0?tick+left:'alive');
		const localWave=wave.some(m=>gapTo(m)<=range+180);
		const continuing=pitTrip?.key===key && pitTrip.tick===tick-1;
		const inner=false;
		if (!continuing || pitTrip.inner!==inner) pitTrip={key,inner};
		const trip=pitTrip;
		trip.tick=tick;
		const liveCall=left<=0 && (samePit || order.activePitContract || order.pitAttendance>=2 || order.contestedPit);
		const start=left>0 ? prepDue : liveCall || escort;
		if (left>prepLead) trip.goal=undefined;
		if (start || trip.goal && left>0) {
			const safe=p=>ctx.nav.isWalkable(p) && order.safeLanding(p) && (!order.riverLimit || order.homeSidePoint(p)) && !visibleEnemies.some(e=>e.hp>0 && dist(e.position,p)<=(e.attackRange || 450)+150);
			if (trip.goal && (!safe(trip.goal) || tick-trip.progress>=45)) {
				trip.failed=trip.goal; trip.goal=undefined; pitRetryUntil=tick+12;
			}
			if (gap>1400 || gap<1250 || !safe(here)) trip.arrivedTick=undefined;
			if (!trip.goal && trip.arrivedTick==null && tick>=pitRetryUntil) {
				const plan=require('@arena/sdk/tower-safety').macroTactics(ctx).pitTacticalPoints(order.visionPit);
				const points=[...plan.visionLine,...plan.zoneChokes];
				const angle=Math.atan2(fountain.y-pit.y,fountain.x-pit.x);
				for (const offset of [0,.4,-.4,.8,-.8,1.2,-1.2]) {
					const a=angle+offset, radius=1325;
					points.push({x:Math.round(pit.x+radius*Math.cos(a)),y:Math.round(pit.y+radius*Math.sin(a))});
				}
				const score=p=>dist(p,here)+dist(p,fountain)*.4+3*Math.abs(dist(p,pit)-(inner?1020:1250))+(trip.failed && dist(p,trip.failed)<150?4000:0);
				trip.goal=points.filter(p=>dist(p,pit)>=1250 && dist(p,pit)<=1400 && safe(p)).sort((a,b)=>score(a)-score(b))[0];
				if (trip.goal) { trip.best=dist(here,trip.goal); trip.progress=tick; }
			}
			if (trip.goal) {
				const remaining=dist(here,trip.goal);
				if (remaining<trip.best-20) { trip.best=remaining; trip.progress=tick; }
				order.rallyPoint=trip.goal;
				if (remaining>65 || gap>1400 || gap<1250) {
					order.hold=order.pitApproach=true;
					return rally(trip.goal,'前往资源入口');
				}
				trip.arrivedTick=tick; trip.goal=undefined;
			}
			if (trip.arrivedTick!=null && safe(here) && (samePit || escort || !localWave && (tick-trip.arrivedTick<20 || left>0 && left<=prepLead && !order.convert && !order.siege && (left<=300 || order.pitAttendance>=2 || !order.pitVisionReady)))) {
				order.rallyPoint={x:Math.round(here.x),y:Math.round(here.y)};
				order.hold=order.pitApproach=true;
				return {move:stopMove(),intentTag:'河道入口布眼'};
			}
		}
	}
	if (role==='bot' && pitRally && !defense && !order.criticalBase && !threatened && !towerDanger && !globalArrival && !order.tradePit && hp>maxHp*.38 && !riverFight && !epic) {
		const pos=request.rallyPos, gap=dist(here,pos);
		if (!samePit && gap>1600 && order.safeLanding(pos)) {
			order.hold=true;
			return rally(pos,'前往资源集结点');
		}
		if (samePit && !order.pitReady(pos,true)) {
			request=undefined; pitRally=false;
		}
	}
	if (order.laneHoldReason && !defense) {
		order.laneDisengage = order.hold = true;
		const dodge = dodgeLane(ctx, order, threatens);
		if (dodge) return dodge;
		const exposed = enemies.some(e => gapTo(e) <= (e.attackRange || 450) + 100) || minionAggro >= 2;
		order.declinedTrade=true;
		if (exposed || hp<maxHp*.30 || !order.waveToCollect && !order.nearFountain) {
			return recall.fallBack(ctx,order,hp<maxHp*.37);
		}
		const laneFarm=order.laneAction?.();
		if (laneFarm && ['补刀','技能补刀','等待补刀','保持补刀距离','控线安全距离','塔前控线'].includes(laneFarm.intentTag) &&
				(laneFarm.move?.mode==='stop' || laneFarm.move?.mode==='path_to' && order.safeFarmPath(laneFarm.move.target,80))) {
			order.declinedTrade=!laneFarm.cast && !laneFarm.instantCast;
			return laneFarm;
		}
		const {lastHit} = farm(ctx,order);
		if (lastHit && gapTo(lastHit)<=range+27 && !h.attackCooldownTicks && !h.attackWindupTicks) {
			order.target = lastHit; order.declinedTrade=false;
			return {move:stopMove(),cast:auto(lastHit),intentTag:'补刀'};
		}
		const shelter=order.retreat || order.staging;
		return {move:dist(here,shelter)>240 ? walkTo(shelter) : stopMove(),intentTag:'退回塔前'};
	}
	if (cutWave && gapTo(cutWave)<1850 && hp>maxHp*.2 &&
			(hp>maxHp*.45 || !visibleEnemies.some(e=>e.hp>0 && dist(e.position,cutWave.position)<=1000))) {
		const m=order.target=cutWave;
		return {move:walkTo(m.position),...(gapTo(m)<=range+27 && {cast:auto(m)}),intentTag:'截断攻城兵线'};
	}
	if (threatened && conversionStep?.tick===tick-1) conversionStep.blockedAt={x:here.x,y:here.y};
	if (!defense && !epic && !threatened && hp>maxHp*(order.endWindow?.36:.45)) {
		if (globalArrival && !order.crossMapTrade) return {cast:{slot:'R',targetUnitId:globalArrival.id},intentTag:'全球支援'};
		if (order.countergank && !focus && !order.crossMapTrade) return {move:walkTo(order.countergank),intentTag:'反蹲保护'};
		const t=order.endWindow && order.conversion ? order.conversion : order.crossMapTrade || order.conversion;
		const blocked=conversionStep?.blockedAt &&
			(visibleEnemies.some(e=>e.hp>0 && dist(e.position,conversionStep.blockedAt)<=1050) ||
			Object.values(ctx.sense.lastSeenEnemies).some(e=>e.elapsedTicks<60 && dist(e.position,conversionStep.blockedAt)<=1050));
		if (!blocked) conversionStep=undefined;
		if (t && conversionStep?.id!==t.id && (t.kind!=='turret' || t.aggroTargetId!==h.id && order.safeCover(t))) {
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
	const stayForWave = farming && hasWave && (!order.waveCrashed || order.laneDuty && hp >= maxHp * 0.24) && hp >= maxHp * (role==='bot' ? (hasLanePotion ? .30 : .32) : hasLanePotion ? .15 : .20);
	const potBuffer = laneCarry && hasLanePotion && hp >= maxHp * (role==='bot' ? .30 : .22) && h.gold < 950 ?
		maxHp * (h.potionTicksRemaining > 0 ? 0.14 : 0.10) : 0;
	const disengageRatio = botLane ? (recoverWave ? .30 : immediateThreat ? .33 : .31) : max(role==='bot' ? .32+(enemies.some(e=>gapTo(e)<=900) ? .05 : 0) : 0,
		.215+(range>=350 ? .05 : 0)+(threatened && !supported && !defense && !siege ? (laneCarry && (front || alliesNear>=enemiesNear) ? .06 : .13) : 0));
	const exposure = threatened ? min(max(0, sampledHp - hp), maxHp * (laneCarry ? 0.07 : 0.16)) : 0;
	const execute = !towerDanger && focus && (focus.hp < focus.maxHp * 0.30 || focus.hp <= h.stats.attackDamage * 3) &&
		alliesNear >= enemiesNear && hp > maxHp * 0.14 && (supported || distanceToFocus <= range + 220);
	if (hp + potBuffer >= maxHp * (earlyLane ? 0.45 : max(0.42, disengageRatio + 0.08)) || !earlyLane && !threatened && hp + potBuffer >= maxHp * 0.35 && recall.safeToRecall(ctx, order) || execute) recallState.resetting = false;
	const keepWave = stayForWave || (lanePhase && order.waveToCollect || collectLane && wave.length) && hp >= maxHp * 0.30 &&
		!towerDanger && !enemies.some(e => gapTo(e) <= (e.attackRange || 450) + 100);
	if ((!earlyLane || botLane && !immediateThreat && hp>=maxHp*.32) && keepWave || recoverWave && hp>=maxHp*.30) recallState.resetting = false;
	const needSupply=!keepWave && hp+(h.shield || 0)+potBuffer-exposure<maxHp*disengageRatio;
	const laneReset=!botLane || hp<maxHp*.30 || immediateThreat || !h.potionTicksRemaining && !order.waveToCollect && recall.safeToRecall(ctx,order);
	if (!order.freeSiege && !order.atShop && !execute && (recallState.resetting || needSupply && laneReset)) {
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
	}
	const gankThreat=enemies.some(e=>e.seatId[1]==='2' && gapTo(e)<=1350);
	const outnumbered = botLane ? enemiesNear>alliesNear && (immediateThreat || underFire || gankThreat && enemiesNear>=alliesNear+2) :
		enemiesNear>=alliesNear+2 || enemiesNear>alliesNear && hp<maxHp*.68;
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
	if (closeAllies >= 3 || defense || pitMode || !danger || execute || botLane && !needGroup && !immediateThreat && !underFire) recallState.regroupUntil = 0;
	else if (needGroup) recallState.regroupUntil = tick + (laneDuty && role !== 'support' ? 48 : 100);
	else if (tick >= recallState.regroupUntil || role==='bot' && laneDuty && hp>=maxHp*.45 && alliesNear>=enemiesNear && !immediateThreat) recallState.regroupUntil = 0;
	if (recallState.regroupUntil && !defense && !pitMode) {
		if (role !== 'support' && laneDuty && hp >= maxHp * 0.38 && wave.length) {
			const shot = dodgeLane(ctx, order, threatens);
			if (shot) return shot;
			const farmAction = order.laneAction?.();
			const spacingMove=role==='bot' && farmAction?.move?.mode==='path_to' && ['保持补刀距离','等待补刀'].includes(farmAction.intentTag);
			if (spacingMove && order.holdForFarm) {
				const goal=farmAction.move.target, leg=ctx.nav.findPath(here,goal)[0];
				const next=leg && interpolate(here,leg,min(1,h.stats.moveSpeed/10/max(1,dist(here,leg))));
				const inXp=wave.some(m=>gapTo(m)<=1350);
				const safeStep=next && order.safeLanding(next) && enemies.every(e=>dist(next,e.position)>=min(gapTo(e),(e.attackRange || 550)+165)-1);
				if (safeStep && wave.some(m=>dist(goal,m.position)<=1350)) {
					order.hold=order.declinedTrade=true;
					return farmAction;
				}
				if (inXp && !immediateThreat && !threatened && !towerDanger && !minionAggro && order.safeLanding(here) &&
						!recall.waitingUnderFire(ctx) && enemies.every(e=>gapTo(e)>(e.attackRange || 550)+100)) {
					order.hold=order.declinedTrade=true;
					return {move:stopMove(),intentTag:'保持补刀距离'};
				}
			}
			if (order.holdForFarm && farmAction && (farmAction.cast && farmAction.intentTag?.endsWith('补刀') ||
				farmAction.move?.mode === 'stop' && !enemies.some(e => gapTo(e) <= (e.attackRange || 450) + 45) &&
					(role!=='bot' || !threatened && !minionAggro && !recall.waitingUnderFire(ctx)) ||
					order.finishBeforeRetreat && farmAction.move?.mode === 'path_to' && order.safeFarmPath(farmAction.move.target, 45))) {
				order.declinedTrade=!farmAction.cast && !farmAction.instantCast;
				return farmAction;
			}
		}
		return recall.fallBack(ctx, order, false);
	}
	const dodge=dodgeLane(ctx,order,threatens);
	if (dodge && role==='bot') {
		order.laneDisengage=order.hold=true;
		return dodge;
	}
	const laneAction = dodge || order.laneAction?.();
	if (farming && wave.length && !execute && !epic && !defense && hp < maxHp * 0.45) order.avoidTrade = true;
	const approach = laneAction?.intentTag === '等待补刀' && !laneAction.cast && !laneAction.instantCast && laneAction.move?.mode === 'path_to';
	if (approach && !lanePhase && hp < maxHp * 0.43 &&
			visibleEnemies.some(e => e.hp>0 && dist(laneAction.move.target, e.position) <= max(1050, (e.attackRange || 450) + 400))) {
		return recall.fallBack(ctx,order,hp<maxHp*.30 || !order.waveToCollect && !h.potionTicksRemaining && recall.safeToRecall(ctx,order));
	}
	if (approach && recallState.spacingTarget && alliesNear < 3 && (!botLane || immediateThreat && (gankThreat || underFire))) {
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
				const exit=botLane ? interpolate(here,back,min(1,150/max(1,dist(here,back)))) : back;
				return {move:gapTo(rival)<safeGap && dist(here,exit)>30 && order.safeLanding(exit) ? walkTo(exit) : stopMove(),intentTag:'保持兵线距离'};
			}
		}
	}
	if (laneAction) order.declinedTrade = !laneAction.cast && !laneAction.instantCast &&
		['等待补刀','保持补刀距离','控线安全距离','为射手控线'].includes(laneAction.intentTag);
	const resetWindow=role==='bot' && !order.freeSiege && !order.endWindow && (!lanePhase || !order.waveToCollect && !h.potionTicksRemaining) && !prepDue && !pitRally && !threatened && !order.atShop && !recallState.leavingShop && (order.waveCrashed || h.gold>=min(3200,max(1600,shop.state.nextCombine-300)));
	if (laneAction && !resetWindow && (!approach || laneDuty || hp >= maxHp * 0.55)) return laneAction;
	const recallStep = recall.postWaveRecall(ctx, order, camp, jungleSeat, stayForWave, hasLanePotion, pitRally);
	if (recallStep) return recallStep;
	if (laneAction) return laneAction;
	const keepCamp=camp && !jungleSeat && !epic && (siege || siegeCamp?.tick===tick-1 &&
		camp.id===siegeCamp.id && (gapTo(camp)<siegeCamp.gap || gapTo(camp)<=range+68));
	siegeCamp=keepCamp ? {id:camp.id,tick,gap:gapTo(camp)} : undefined;
	if (collectAt && !defense && !epic && !siege && !request &&
			(!camp || camp.hp===camp.maxHp && (!keepCamp || gapTo(camp)>=dist(here,collectAt))) &&
			(!focus || !execute && !supported && distanceToFocus>max(range,focus.attackRange || 0)+150 && order.safeFarmPath(collectAt,55))) {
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
	if (manageWave && ((waveState === 'BOUNCE_IN') || (waveState === 'SLOW_PUSH') && !trade) && nearWave && !convert &&
			!(role==='bot' && !lastHit && enemies.some(e=>gapTo(e)<=(e.attackRange || 450)+120)) &&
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
	const spacingEntry = Math.max(range + 200, 650);
	const unsafeLane = !front || !supported && (waveDanger && (order.waveAdvantage || 0) < -1 || focus && hp / maxHp + 0.18 < focus.hp / focus.maxHp);
	const safeLastHit = lastHit && (botLane && gapTo(lastHit)<=range+27 && !towerDanger || !focus || dist(lastHit.position, focus.position) > (focus.attackRange || 550) + 180 ||
		supported || gapTo(lastHit) <= range + 27 && distanceToFocus >= (focus.attackRange || 550) + 20);
	function safeWaveApproach(wave) {
		if (!focus) return true;
		const margin = (focus.attackRange || 550) + 65;
		order.waveThreatGap = margin;
		if (distanceToFocus <= margin) return false;
		const dx = wave.x - here.x, dy = wave.y - here.y, gap = hypot(dx, dy);
		if (!unsafeLane && alliesNear >= enemiesNear || gap <= range + 27) return true;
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
			(botLane ? distanceToFocus<=(focus.attackRange || 450)+65 || underFire || gankThreat && immediateThreat : unsafeLane || hp < maxHp * 0.55 || enemiesNear > alliesNear)) {
		const back = order.retreat || fountain;
		const pivot = front?.position || here, gap = dist(pivot, back);
		const k = gap ? min(1, (range + 140) / gap) : 1;
		const lanePivot=botLane && nearWave ? nearWave.position : pivot;
		const retreatGap=dist(lanePivot,back);
		const safe = botLane && nearWave ? interpolate(lanePivot,back,min(1,(range+110)/max(1,retreatGap))) : unsafeLane ? back : interpolate(pivot,back,k);
		recallState.spacingTarget = focus.id;
		order.hold = true;
		const pressured=recall.waitingUnderFire(ctx) || distanceToFocus<(botLane?(focus.attackRange || 550)+100:max(spacingEntry+100,(focus.attackRange || 550)+250));
		const shortExit=interpolate(here,back,min(1,180/max(1,dist(here,back))));
		const escape=botLane && (!order.safeLanding(safe) || dist(safe,focus.position)<=distanceToFocus) ?
			(order.safeLanding(shortExit) && (!nearWave || dist(shortExit,nearWave.position)<=1350 || immediateThreat) ? shortExit : here) : safe;
		action.move=pressured && dist(here,escape)>90 ? walkTo(escape) : stopMove();
		if (botLane && !pressured && nearWave && gapTo(nearWave)>range+27 && order.safeLanding(safe) && order.safeFarmPath(safe,55) && dist(safe,nearWave.position)<gapTo(nearWave)) action.move=walkTo(safe);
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
	if (defense && (!breakGate || order.criticalBase)) {
		const hitsBase = m => m.targetId?.startsWith(order.side + '-') && /-(crystal|inhibitor|nexus)$|-gate-/.test(m.targetId);
		const sieger = ctx.sense.minions.filter(m => m.hp > 0 && m.side !== order.side && (m.kind === 'super' || m.kind === 'siege') &&
			hitsBase(m) && gapTo(m) <= 1400).sort((a, b) => gapTo(a) - gapTo(b))[0];
		const intruder = visibleEnemies.filter(e => e.hp && dist(e.position, fountain) < 3200 &&
			gapTo(e) <= range + 150 && !e.stasisTicks && !ctx.tactics?.stasisTicks?.(e.id) && !order.protectedFoe?.(e))
			.sort((a,b) => gapTo(a)-gapTo(b) || a.hp-b.hp)[0];
		const safeFocus = intruder && (hp > maxHp * 0.35 || alliesNear >= enemiesNear);
		target = sieger || (safeFocus ? intruder : cutWave || defense);
		label = '守卫高地';
	} else if (pitMode === 'peel') {
		if (!focus) {
			order.hold=true;
			return {move:stopMove(),intentTag:'等待坑内集火目标'};
		}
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
	} else if (farmWave || nearWave && (!laning || !front || dist(front.position, nearWave.position) <= 850) &&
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
	if (role==='bot' && target?.seatId && (target.stasisTicks>0 || ctx.tactics?.stasisTicks?.(target.id)>0 || order.protectedFoe?.(target))) {
		const alternative=visibleEnemies.filter(e=>e.hp>0 && !e.stasisTicks && !ctx.tactics?.stasisTicks?.(e.id) &&
			!order.protectedFoe?.(e) && gapTo(e)<=range+43 && order.safeLanding(e.position))
			.sort((a,b)=>gapTo(a)-gapTo(b))[0];
		if (alternative) {
			target=focus=order.focus=alternative;
			label=defense?'守卫高地':'集火英雄';
		} else if (lastHit && gapTo(lastHit)<=range+27 && !defense && !pitMode) {
			target=lastHit; label='补刀';
		} else {
			order.target=undefined;
			const back=order.retreat || fountain;
			action.move=threatened && dist(here,back)>90 ? walkTo(back) : stopMove();
			action.intentTag='等待可攻击目标';
			order.guardMove?.(action);
			return action;
		}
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
			if (target===nearWave && d>range+27) {
				const stand=interpolate(target.position,here,min(1,max(50,range-25)/max(1,d)));
				if (order.safeFarm(target) && ctx.nav.isWalkable(stand) && order.safeLanding(stand) && order.safeFarmPath(stand,55)) dest=stand;
				else if (!order.safeFarm(target) || !order.safeFarmPath(dest,55)) {
					if (role==='bot' && d<1400) {
						if (immediateThreat || threatened || minionAggro || towerDanger || recall.waitingUnderFire(ctx)) {
							order.laneDisengage=true;
							return recall.fallBack(ctx,order,false);
						}
						order.holdForFarm=true;
						action.move=stopMove(); action.intentTag='保持补刀距离';
						return action;
					}
					dest=order.staging;
				}
			}
			action.move = walkTo(dest);
		}
	} else if (request && !(jungleSeat && request.intent === 'GANK') && (pitRally || contractTrade && !waveDanger ||
			(request.intent === 'PUSH_TOWER' ? structureCover && dist(here, request.rallyPos) > 260 && dist(request.rallyPos, anchor) <= 1400 :
				!laning && dist(here, request.rallyPos) > 260)))
		action.move = walkTo(request.rallyPos);
	else if (laning || !structure && !order.pushLane) action.move = walkTo(front?.position || order.staging);
	else if (order.threatTurrets.some(t => t.id === structure?.id)) action.move = stopMove();
	order.guardMove?.(action);
	if (target === structure && !canAttack && action.move.mode === 'stop' && !action.cast) {
		const clearable = (wave || []).find(m => m.hp > 0 && gapTo(m) <= max(range + 27, 650) && order.safeFarm?.(m));
		if (clearable) {
						if (gapTo(clearable) <= range + 27) {
							order.target=clearable;
							action.intentTag='推兵进塔';
							if (!h.attackCooldownTicks && !h.attackWindupTicks) action.cast=auto(clearable);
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
	conversionStep = pitTrip = undefined;
	pitRetryUntil = 0;
	sampledTick = -20;
	jungle.reset?.();
};
