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
const {latch} = require('@arena/sdk/decision');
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
let waveMarch, siegeCamp, tradeUntil = 0, lastReinforce, gankRally, reinforceUntil = 0, preEpicHold = false, preEpicAbortUntil = 0, preEpicHoldUntil = 0;
let conversionStep, preEpicAlone = true, campLatch, campHomeLatch = false, campHomeLatchId;
let sampledHp = 0, sampledTick = -20, approachLatchUntil = 0, approachLatchId, pitMarchUntil = 0, pitMarchGoal, pitMarchId, pitMarchStart = 0, preEpicGoal, pitExitUntil = 0, pitExitGoal, pitHoldGoal, pitHoldId, pitHoldUntil = 0, pitSkipId, pitSkipUntil = 0, pitSkipGoal, pitCommitId, pitCommitUntil = 0;
let campDropRate = 0, campDropId, campDropHp = 0, campDropTick = -40, retreatLatch = false, retreatArm = 0;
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
	if (h.hp && order.role === 'jungle') {
		const earlySecure = module.exports.smiteTarget(ctx);
		const earlySmite = earlySecure && h.summoners.findIndex(s => s.spell === 'smite' && !s.cooldownTicks);
		if (earlySecure && earlySmite >= 0) {
			if (earlySecure.kind === 'baron' || earlySecure.kind === 'elder_dragon') { pitExitUntil = tick + 200; if (!pitExitGoal) pitExitGoal = {x: anchor.x, y: anchor.y}; }
			return { move: stopMove(), cast: { slot: earlySmite ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: earlySecure.id }, intentTag: '惩戒斩杀' };
		}
	}
	const fountainStep = recall.handleInterruptedOrFountain(ctx, order, openingItem);
	if (fountainStep) return fountainStep;
	let request = order.request, focus = order.focus, tower = order.tower, structure = order.structure;
	let pitRally = request && (request.intent === 'START_BARON' || request.intent === 'CONTEST_DRAGON');
	const action={move:walkTo(anchor),intentTag:'推线'};
	function rally(target,intentTag) {
		action.move=walkTo(target); action.intentTag=intentTag;
		order.guardMove?.(action); return action;
	}
	if (!hp) { pitMarchUntil = 0; pitMarchStart = 0; pitMarchGoal = undefined; pitMarchId = undefined; pitExitUntil = 0; pitExitGoal = pitHoldGoal = pitSkipGoal = undefined; pitHoldUntil = pitSkipUntil = pitCommitUntil = 0; retreatLatch = false; retreatArm = 0; order.hold = true; return {}; }
	if (tick - sampledTick >= 20 || hp > sampledHp + maxHp * 0.10) {
		sampledHp = hp; sampledTick = tick;
	}
	let camp = !defense && jungle(ctx, order);
	const pitSkipped = id => id && id === pitSkipId && tick < pitSkipUntil;
	if (camp && camp.kind === 'voidgrubs') {
		const held = campLatch && !pitSkipped(campLatch.id) && tick < campLatch.until && ctx.sense.monsters.find(m => m.id === campLatch.id && m.hp > 0);
		if (held) camp = held;
		else if (!pitSkipped(camp.id)) campLatch = {id: camp.id, kind: camp.kind, until: tick + 24};
	}
	const campStick = campLatch && !pitSkipped(campLatch.id) && tick < campLatch.until && ctx.sense.monsters.find(m => m.id === campLatch.id && m.hp > 0);
	const smiteNowCamp = camp && camp.hp > 0 && camp.hp <= (h.smiteDamage || 490 + 28 * h.level) + 80 && gapTo(camp) <= 600;
	if (!smiteNowCamp && campStick && camp && camp.id !== campStick.id && dist(here, campStick.position) <= 2400) camp = campStick;
	else if (camp && !pitSkipped(camp.id) && (!campLatch || campLatch.id !== camp.id)) campLatch = {id: camp.id, kind: camp.kind, until: tick + (jungle.pits[camp.kind] ? 40 : 16)};
	focus = order.focus;
	if (order.deferredDragonCall) { request = order.request = undefined; pitRally = false; }
	const {epic, pitMode} = order;
	const jungleSeat = h.lolRules && role === 'jungle';
	if (epic && camp && camp.hp > 0) {
		if (campDropId === camp.id && tick > campDropTick && tick - campDropTick <= 40) {
			const dt = tick - campDropTick;
			campDropRate = campDropRate * 0.6 + Math.max(0, campDropHp - camp.hp) / dt * 0.4;
		} else if (campDropId !== camp.id) campDropRate = 0;
		campDropId = camp.id; campDropHp = camp.hp; campDropTick = tick;
	}
	if (jungleSeat && epic && camp && camp.hp > 0) order.visionPit = camp.kind === 'elemental_dragon' || camp.kind === 'elder_dragon' ? 'dragon' : 'baron';
	const gank = jungleSeat && request?.intent === 'GANK' && request.rallyPos && !order.guardedGankRally &&
		!visibleEnemies.some(e => e.hp > 0 && (!request.targetId || e.id === request.targetId));
	const gankId = gank && (request.targetId || request.rallyPos.x + ',' + request.rallyPos.y);
	gankRally = gank && dist(here, request.rallyPos) > (gankRally === gankId ? 360 : 540) ? gankId : undefined;
	const gankContract = jungleSeat && request?.intent === 'GANK';
	const allyHurt = pos => allies.some(a => a.hp > 0 && a.hp < a.maxHp * 0.5 && dist(a.position, pos) <= 1100);
	const leashing = !!(camp && !epic && camp.hp > 0 && camp.hp < camp.maxHp && gapTo(camp) <= (camp.kind === 'scuttle' ? 800 : 620));
	const finishCamp = jungleSeat && camp?.hp > 0 && (epic ? gapTo(camp) <= range + 100 :
		(leashing && !gankContract && !(order.reinforce && allyHurt(order.reinforce.position))) ||
		camp.hp <= camp.maxHp * 0.85 && gapTo(camp) <= 450 &&
		!(order.reinforce && !leashing && (dist(here, order.reinforce.position) <= 1750 ||
			dist(here, order.reinforce.position) <= 2400 && allyHurt(order.reinforce.position))));
	if (finishCamp || defense || leashing && !gankContract) { lastReinforce = undefined; reinforceUntil = 0; }
	else if (order.reinforce) {
		const localFight = allies.some(a => a.hp > 0 && dist(a.position, order.reinforce.position) <= (a.stats.attackRange || 300) + 280 && (a.attackCooldownTicks || a.attackWindupTicks || a.hp < a.maxHp * 0.8));
		if ((gankContract || localFight) && hp <= maxHp * 0.85 && localFight) { lastReinforce = order.reinforce.id; reinforceUntil = tick + 75; }
		else reinforceUntil = 0;
	} else if (jungleSeat && tick < reinforceUntil && hp >= maxHp * 0.55) {
		const seen = visibleEnemies.find(e => e.id === lastReinforce && e.hp > 0);
		const localFight = seen && allies.some(a => a.hp > 0 && a.hp < a.maxHp * 0.85 && dist(a.position, seen.position) <= (a.stats.attackRange || 300) + 280);
		if (seen && localFight && !(order.knownTurrets || []).some(t => dist(t.position, seen.position) <= 850) && gapTo(seen) <= 2200) order.reinforce = seen;
		else { lastReinforce = undefined; reinforceUntil = 0; }
	}
	if (finishCamp || leashing && !gankContract) order.reinforce = undefined;
	const {reinforce}=order;
	const campHome=camp && jungle.home(camp), campLeash=camp?.kind==='baron'?955:camp?.kind==='voidgrubs'?700:550;
	const smite=role==='jungle'?h.summoners.findIndex(s=>s.spell==='smite' && !s.cooldownTicks):-1;
	if (smite>=0) {
			const secure = module.exports.smiteTarget(ctx, camp);
			if (secure) {
				order.obj = secure; order.secure = true;
				if (secure.kind === 'baron' || secure.kind === 'elder_dragon') { pitExitUntil = tick + 200; if (!pitExitGoal) pitExitGoal = {x: anchor.x, y: anchor.y}; }
				return { move: stopMove(), cast: { slot: smite ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: secure.id }, intentTag: '惩戒斩杀' };
			}
	}
	order.obj = camp;
	if (jungleSeat && order.pitAbort && camp && jungle.pits[camp.kind] && camp.hp > (h.smiteDamage || 490 + 28 * h.level) * 1.35) {
		jungle.yieldPit(camp.id, tick + 80);
		if (campLatch && campLatch.id === camp.id) campLatch = undefined;
		order.pitMode = undefined; order.contestedPit = false; order.hold = true; order.obj = undefined;
		return recall.fallBack(ctx, order, true);
	}
	if (jungleSeat && !defense && !order.baseOpen) {
		const dragon = dist(here, {x:11750,y:3650}) <= 700, baron = dist(here, {x:4250,y:12350}) <= 700;
		const liveHere = ctx.sense.monsters.some(m => m.hp > 0 && jungle.pits[m.kind] && dist(here, m.position) <= 900);
		const soon = (ctx.sense.public?.epics || []).some(ep => {
			const mine = dragon ? (ep.kind === 'elemental_dragon' || ep.kind === 'elder_dragon') : (ep.kind === 'baron' || ep.kind === 'herald' || ep.kind === 'voidgrubs');
			if (!mine || ep.status === 'retired') return false;
			if (ep.status === 'alive') return true;
			const at = ep.respawnTick ?? ep.spawnTick;
			return at != null && at >= tick && at - tick <= 600;
		});
		if ((dragon || baron) && !liveHere && !soon && visibleEnemies.some(e => e.hp > 0 && gapTo(e) <= 1000)) return recall.fallBack(ctx, order, true);
	}
	const shopStep = recall.handleAtShop(ctx, order, action, openingItem);
	if (shopStep) return shopStep;
	if (defense && dist(here, fountain) > 4800) {
		preEpicHold = false;
		order.hold = true;
		return { move: recall.safeToRecall(ctx, order) ? { mode: 'recall' } : walkTo(fountain), intentTag: '回防高地' };
	}
	if (tick >= pitExitUntil) pitExitGoal = undefined;
	if (jungleSeat && !defense && h.baronBuffTicksRemaining > 3400 && (dist(here, {x:4250,y:12350}) <= 1800 || dist(here, {x:11750,y:3650}) <= 1800)) {
		pitExitUntil = Math.max(pitExitUntil, tick + 160);
		if (!pitExitGoal) pitExitGoal = {x: anchor.x, y: anchor.y};
	}
	if (jungleSeat && !defense && tick < pitExitUntil && pitExitGoal) {
		if (camp && (camp.kind === 'baron' || camp.kind === 'elder_dragon')) {
			jungle.yieldPit(camp.id, pitExitUntil);
			if (campLatch && campLatch.id === camp.id) campLatch = undefined;
		}
		order.prepPit = false; order.preEpicMarch = false; order.pitMode = undefined; order.contestedPit = false; order.hold = false; order.obj = undefined;
		return { move: dist(here, pitExitGoal) > 380 ? walkTo(pitExitGoal) : stopMove(), intentTag: '带增益推进' };
	}
	if (jungleSeat && !defense && pitSkipGoal && tick < pitSkipUntil) {
		const skipped = tick >= 16800 && pitSkipId && ctx.sense.monsters.find(m => m.id === pitSkipId && m.hp > 0);
		const arriving = skipped ? allies.filter(a => a.hp > a.maxHp * 0.35 && dist(a.position, skipped.position) <= 1800).length : 0;
		if (arriving >= 2 && dist(pitSkipGoal, anchor) <= 480) { pitSkipUntil = 0; pitSkipGoal = undefined; jungle.yieldPit(); }
		else {
			order.preEpicMarch = false; order.pitMode = undefined; order.contestedPit = false; order.hold = false; order.obj = undefined;
			return { move: dist(here, pitSkipGoal) > 380 ? walkTo(pitSkipGoal) : stopMove(), intentTag: '换边推塔' };
		}
	}
	if (jungleSeat && !defense && pitHoldGoal && tick < pitHoldUntil) {
		const live = ctx.sense.monsters.find(m => m.id === pitHoldId);
		const smitable = live && live.hp > 0 && live.hp <= (h.smiteDamage || 490 + 28 * h.level) + 120;
		const mouths = live && live.position ? allies.filter(a => a.hp > a.maxHp * 0.45 && dist(a.position, live.position) <= 1600).length : 0;
		if (!live || live.hp === 0 || smitable || mouths >= 2) { pitHoldUntil = 0; pitHoldGoal = undefined; }
		else {
			order.hold = true; order.preEpicMarch = true; order.pitMode = undefined; order.contestedPit = false; order.obj = undefined;
			pitMarchUntil = 0; pitMarchStart = 0;
			return { move: dist(here, pitHoldGoal) > 380 ? walkTo(pitHoldGoal) : stopMove(), intentTag: '报惩集合' };
		}
	}
		if (jungleSeat && !defense && !epic && !leashing && !order.firstClear && !(h.baronBuffTicksRemaining > 0) && !order.baseOpen && !order.freeSiege && !(camp && camp.hp > 0 && gapTo(camp) <= 1400) && hp > maxHp * 0.5 && dist(here, fountain) > 2400 && recall.safeToRecall(ctx, order)) {
		shop.purchase(ctx, order);
		const nextCost = shop.state.nextCombine, speed = Math.max(1, h.stats.moveSpeed / 10), back = order.preEpicRally ? Math.ceil(dist(fountain, order.preEpicRally) / speed) : 0, recallEta = Math.ceil(dist(here, fountain) / speed) + 200 + back;
		if (nextCost < Infinity && h.gold >= nextCost && (!(order.preEpicEta > 0) || recallEta < order.preEpicEta)) return { move: { mode: 'recall' }, intentTag: '回城补装' };
	}
	if (jungleSeat && !defense && !order.baseOpen && !order.freeSiege && !(order.canRaceNexus && order.raceNexusTicks < (order.preEpicEta > 0 ? order.preEpicEta : 160)) && order.preEpicRally && (!epic || !(camp && camp.hp > 0) || tick < preEpicHoldUntil) && !(camp && camp.hp > 0 && !jungle.pits[camp.kind] && gapTo(camp) <= 1800 && (order.preEpicEta > 600 || camp.hp < camp.maxHp && gapTo(camp) <= 700))) {
		const preRally = order.preEpicRally, preEta = order.preEpicEta;
		const preContact = threatened || visibleEnemies.some(e => e.hp > 0 && (dist(e.position, preRally) <= 1100 || gapTo(e) <= 1100));
		if (preContact) preEpicAbortUntil = tick + 40;
				const nearBase = dist(here, fountain) <= 2800;
		const stepSpeed = Math.max(1, h.stats.moveSpeed / 10), pitBack = preRally ? Math.ceil(dist(fountain, preRally) / stepSpeed) : 0, recallEta = Math.ceil(dist(here, fountain) / stepSpeed) + (h.baronBuffTicksRemaining > 0 ? 80 : 160) + 40 + pitBack;
		shop.purchase(ctx, order);
		const mustShop = !nearBase && preEta > 0 && shop.state.nextCombine < Infinity && h.gold >= shop.state.nextCombine && recallEta < preEta;
		const endBeforePit = order.canRaceNexus && order.raceNexusTicks < (preEta > 0 ? preEta : 160);
		const reinforcePull = reinforce && gapTo(reinforce) <= 1400;
		const preLeave = hp <= maxHp * 0.38 || !(preEta > 0) || preEta > 600 || preContact || mustShop || endBeforePit || reinforcePull || tick < preEpicAbortUntil;
		const preEnter = hp > maxHp * 0.45 && !preContact && !mustShop && !reinforcePull && tick >= preEpicAbortUntil && preEta > 0 && preEta <= 600;
		const preDrop = hp <= maxHp * 0.36 || preContact || mustShop || hp + 24 < sampledHp || endBeforePit;
		let renew = false;
		if (preDrop) { preEpicHoldUntil = 0; preEpicGoal = undefined; }
		else if (!epic && preEnter && tick >= preEpicHoldUntil) { preEpicHoldUntil = tick + 30; renew = true; }
		preEpicHold = !preDrop && tick < preEpicHoldUntil;
		if (mustShop && !preContact && hp > maxHp * 0.45 && recall.safeToRecall(ctx, order)) {
			preEpicHold = false;
			preEpicHoldUntil = 0;
			preEpicGoal = undefined;
			return { move: { mode: 'recall' }, intentTag: '回城补装' };
		}
		if (preEpicHold) {
			order.preEpicMarch = true;
			order.hold = true;
			const pitName = order.preEpicKind === 'elemental_dragon' || order.preEpicKind === 'elder_dragon' ? 'dragon' : 'baron';
			order.visionPit = order.visionPit || pitName;
			const pit = pitName === 'dragon' ? {x:11750,y:3650} : {x:4250,y:12350};
			const allyAtPit = r => allies.some(a => a.hp > a.maxHp * 0.35 && dist(a.position, pit) <= r);
			if (preEpicAlone ? allyAtPit(1600) : !allyAtPit(2050)) preEpicAlone = !preEpicAlone;
			if (renew || !preEpicGoal) {
				let next = preRally;
				if (preEpicAlone) {
					const len = dist(pit, fountain) || 1;
					const mouth = {x: Math.round(pit.x + (fountain.x - pit.x) / len * 1280), y: Math.round(pit.y + (fountain.y - pit.y) / len * 1280)};
					if (ctx.nav.isWalkable(mouth)) next = mouth;
				}
				if (preEta > 160 && camp && camp.hp > 0 && !jungle.pits[camp.kind] && dist(camp.position, next) <= 1300) next = camp.position;
				preEpicGoal = next;
			}
			const goal = preEpicGoal;
			const gap = dist(here, goal);
			const hitting = camp && camp.hp > 0 && !jungle.pits[camp.kind] && gapTo(camp) <= range + 70 && dist(camp.position, goal) <= 80 && !h.attackCooldownTicks;
			return { move: gap <= 140 ? stopMove() : walkTo(goal), ...(hitting && {cast: auto(camp)}), intentTag: '报惩集合' };
		}
	} else {
		preEpicHold = false;
		preEpicHoldUntil = 0;
		preEpicGoal = undefined;
	}
	const pitLate = camp && epic && camp.hp > 0 && (camp.hp <= (h.smiteDamage || 490 + 28 * h.level) || campDropId === camp.id && campDropRate > 0.8 && Math.max(0, gapTo(camp) - 550) / Math.max(1, h.stats.moveSpeed / 10) + 6 >= Math.max(0, camp.hp - (h.smiteDamage || 490 + 28 * h.level)) / campDropRate);
	const pitBillEarly = jungleSeat && epic && camp && camp.hp > 0 ? require('@arena/sdk/tower-safety').inspectPit(ctx, camp) : undefined;
	const pitMouthAllies = pitBillEarly ? allies.filter(a => { const g = dist(a.position, camp.position); return a.hp > a.maxHp * 0.60 && g >= 650 && g <= 1500; }).length : 0;
	const pitState = pitBillEarly && pitBillEarly.recommendedTeamState;
	const pitFinish = !!(pitBillEarly && (pitBillEarly.inCommitFinishWindow || pitState === 'COMMIT_FINISH'));
	const pitContest = pitState === 'STEAL_CONTEST' || pitState === 'UNCONTESTED_BURN' || pitState === 'BURN_WITH_ZONER' || pitState === 'COMMIT_FINISH';
	let pitLegal = !!(pitFinish || pitMouthAllies >= 2 && pitContest);
	if (pitLegal && camp) { pitCommitId = camp.id; pitCommitUntil = tick + 80; pitHoldUntil = 0; }
	else if (camp && pitCommitId === camp.id && tick < pitCommitUntil && pitState !== 'TURN_AND_FIGHT' && !(pitBillEarly && pitBillEarly.shouldTurnAndFight)) pitLegal = true;
	if (jungleSeat && camp && camp.kind === 'baron' && camp.hp > 0 && !pitFinish) {
		const elderEp = (ctx.sense.public && ctx.sense.public.epics || []).find(ep => ep.kind === 'elder_dragon' && ep.status !== 'retired');
		const at = elderEp && (elderEp.status === 'alive' ? tick : elderEp.respawnTick != null ? elderEp.respawnTick : elderEp.spawnTick);
		const elderEta = at == null ? Infinity : at - tick;
		if (elderEta >= 0 && elderEta <= 1800) {
			const c = {x:11750,y:3650}, len = dist(c, fountain) || 1;
			const goal = {x: Math.round(c.x + (fountain.x - c.x) / len * 1400), y: Math.round(c.y + (fountain.y - c.y) / len * 1400)};
			pitSkipId = camp.id; pitSkipUntil = tick + Math.max(240, Math.min(1800, elderEta));
			pitSkipGoal = ctx.nav.isWalkable(goal) ? goal : c;
			jungle.yieldPit(camp.id, pitSkipUntil);
			if (campLatch && campLatch.id === camp.id) campLatch = undefined;
			pitHoldUntil = 0; pitHoldGoal = undefined; pitMarchUntil = 0; pitMarchStart = 0;
			return { move: dist(here, pitSkipGoal) > 380 ? walkTo(pitSkipGoal) : stopMove(), intentTag: '报惩集合' };
		}
	}
	if (jungleSeat && epic && camp && camp.hp > 0 && !pitLegal && !pitLate && (pitState === 'TURN_AND_FIGHT' || pitBillEarly && pitBillEarly.shouldTurnAndFight) && allies.filter(a => a.hp > a.maxHp * 0.45 && dist(a.position, camp.position) <= 1600).length < visibleEnemies.filter(e => e.hp > 0 && dist(e.position, camp.position) <= 1600).length && camp.hp > (h.smiteDamage || 490 + 28 * h.level) * 1.35) {
		pitSkipId = camp.id; pitSkipUntil = tick + 200; pitSkipGoal = {x: anchor.x, y: anchor.y};
		jungle.yieldPit(camp.id, pitSkipUntil);
		if (campLatch && campLatch.id === camp.id) campLatch = undefined;
		pitHoldUntil = 0; pitHoldGoal = undefined; pitMarchUntil = 0; pitMarchStart = 0;
		return { move: dist(here, pitSkipGoal) > 380 ? walkTo(pitSkipGoal) : stopMove(), intentTag: '换边推塔' };
	}
	if (jungleSeat && epic && camp && camp.hp > 0 && !pitLegal && !pitLate && pitState !== 'TURN_AND_FIGHT' && !(pitBillEarly && pitBillEarly.shouldTurnAndFight)) {
		if (!(pitHoldId === camp.id && pitHoldGoal)) {
			const len = dist(camp.position, fountain) || 1;
			let goal;
			for (const step of [1600, 1500, 1400]) {
				const p = {x: Math.round(camp.position.x + (fountain.x - camp.position.x) / len * step), y: Math.round(camp.position.y + (fountain.y - camp.position.y) / len * step)};
				if (ctx.nav.isWalkable(p)) { goal = p; break; }
			}
			if (goal) { pitHoldGoal = goal; pitHoldId = camp.id; pitHoldUntil = tick + 100; }
			else { pitHoldUntil = 0; pitHoldGoal = undefined; }
		} else if (tick >= pitHoldUntil) {
			pitHoldUntil = tick + 100;
			order.visionPit = camp.kind === 'elemental_dragon' || camp.kind === 'elder_dragon' ? 'dragon' : 'baron';
		}
		if (pitHoldGoal && tick < pitHoldUntil) {
			order.hold = true; order.preEpicMarch = true; order.pitMode = undefined; order.contestedPit = false; order.obj = undefined;
			order.visionPit = order.visionPit || (camp.kind === 'elemental_dragon' || camp.kind === 'elder_dragon' ? 'dragon' : 'baron');
			pitMarchUntil = 0; pitMarchStart = 0;
			return { move: dist(here, pitHoldGoal) > 380 ? walkTo(pitHoldGoal) : stopMove(), intentTag: '报惩集合' };
		}
	}
	if (jungleSeat && epic && camp && (hp + 24 < sampledHp || visibleEnemies.some(e => e.hp > 0 && gapTo(e) <= (e.attackRange || 550) + 70))) {
		pitMarchUntil = 0; pitMarchStart = 0; preEpicHoldUntil = 0; order.preEpicMarch = false; order.hold = false;
	} else if (jungleSeat && !defense && !pitLate && !pitLegal && hp > maxHp * 0.36 && epic && camp && camp.hp > 0 && tick < pitMarchUntil && pitMarchStart && tick - pitMarchStart < 100 && pitMarchGoal && pitMarchId === camp.id) {
		order.preEpicMarch = true;
		order.hold = true;
		return { move: dist(here, pitMarchGoal) <= 140 ? stopMove() : walkTo(pitMarchGoal), intentTag: '报惩集合' };
	} else if (pitMarchStart && tick - pitMarchStart >= 100 && !pitLegal && !pitLate) {
		pitMarchUntil = 0; pitMarchStart = 0;
		if (camp && epic) jungle.yieldPit(camp.id, tick + 200);
		order.disengaging = true; order.hold = true;
		return { move: walkTo(order.retreat || fountain), intentTag: '脱战补给' };
	} else if (pitMarchStart && tick - pitMarchStart >= 100) {
		pitMarchUntil = 0; pitMarchStart = 0;
	}
	const pitBillNow = jungleSeat && epic && camp && camp.hp > 0 ? require('@arena/sdk/tower-safety').inspectPit(ctx, camp) : undefined;
	const pitAlliesNow = pitBillNow ? allies.filter(a => a.hp > a.maxHp * 0.35 && dist(a.position, camp.position) <= 1800).length : 0;
	const pitFoesNow = pitBillNow ? visibleEnemies.filter(e => e.hp > 0 && dist(e.position, camp.position) <= 1600).length : 0;
	const teamTurn = pitLegal || pitBillNow && (pitBillNow.inCommitFinishWindow || pitBillNow.shouldTurnAndFight && pitAlliesNow >= 1);
	if (jungleSeat && !defense && tick >= preEpicAbortUntil && epic && camp && camp.hp > 0 && gapTo(camp) <= 2100 && hp > maxHp * 0.45 && !pitLate && !teamTurn && (gapTo(camp) > 550 || pitAlliesNow < 1 && pitFoesNow >= 1)) {
		const majorPit = camp.kind === 'baron' || camp.kind === 'elder_dragon';
		const pitAllies = allies.filter(a => a.hp > a.maxHp * 0.35 && dist(a.position, camp.position) <= 1800).length;
		const pitFoes = visibleEnemies.filter(e => e.hp > 0 && dist(e.position, camp.position) <= 1600).length;
		const pitEyes = (ctx.sense.wards || []).filter(w => w.side === order.side && dist(w.position, camp.position) <= 1000).length;
		const smiteNow = h.smiteDamage || 490 + 28 * h.level;
		const stealOk = camp.hp <= smiteNow * 1.35 || pitLate;
		const rotating = allies.some(a => a.hp > a.maxHp * 0.35 && dist(a.position, camp.position) <= 3400);
		if (pitEyes < 2 && pitFoes > pitAllies) {
			pitMarchUntil = 0; pitMarchStart = 0;
			jungle.yieldPit(camp.id, tick + 240);
			const sideTower = ctx.sense.structures.filter(t => t.side !== order.side && t.hp > 0 && t.kind === 'turret' && (t.tier === 'outer' || t.tier === 'inner') && gapTo(t) <= 4500 && ctx.sense.minions.some(m => m.hp > 0 && m.side === order.side && dist(m.position, t.position) <= 1000) && !visibleEnemies.some(e => e.hp > 0 && dist(e.position, t.position) <= 1000)).sort((a,b) => gapTo(a)-gapTo(b))[0];
			order.hold = true;
			return { move: walkTo(sideTower ? sideTower.position : (order.retreat || fountain)), intentTag: '换边推塔' };
		} else if ((pitFoes >= 1 || pitEyes < 2 && pitAllies < 1) && ((majorPit && camp.hp > camp.maxHp * 0.92 && pitAllies < 1 && (ctx.sense.deadEnemies || 0) < 2 && rotating) || (pitFoes >= 2 && pitAllies < 2 && !stealOk) || (pitFoes >= 1 && pitAllies < 1 && !stealOk) || (pitEyes < 2 && pitAllies < 1 && !stealOk))) {
			if (!pitMarchStart) pitMarchStart = tick;
			if (tick - pitMarchStart >= 100) {
				pitMarchUntil = 0; pitMarchStart = 0;
				jungle.yieldPit(camp.id, tick + 200);
				order.disengaging = true; order.hold = true;
				return { move: walkTo(order.retreat || fountain), intentTag: '脱战补给' };
			}
			else {
				order.preEpicMarch = true;
				order.hold = true;
				order.visionPit = camp.kind === 'elemental_dragon' || camp.kind === 'elder_dragon' ? 'dragon' : 'baron';
				const len = dist(camp.position, fountain) || 1;
				let goal = camp.position;
				for (const step of [1350, 1280, 1200]) {
					const p = {x: Math.round(camp.position.x + (fountain.x - camp.position.x) / len * step), y: Math.round(camp.position.y + (fountain.y - camp.position.y) / len * step)};
					if (ctx.nav.isWalkable(p)) { goal = p; break; }
				}
				pitMarchGoal = goal;
				pitMarchId = camp.id;
				pitMarchUntil = tick + 30;
				return { move: dist(here, goal) <= 140 ? stopMove() : walkTo(goal), intentTag: '报惩集合' };
			}
		}
	}
	if (cutWave && gapTo(cutWave)<1850 && hp>maxHp*.2 &&
			(hp>maxHp*.45 || !visibleEnemies.some(e=>e.hp>0 && dist(e.position,cutWave.position)<=1000))) {
		const m=order.target=cutWave;
		return {move:walkTo(m.position),...(gapTo(m)<=range+27 && {cast:auto(m)}),intentTag:'截断攻城兵线'};
	}
	if (threatened && conversionStep?.tick===tick-1) conversionStep.blockedAt={x:here.x,y:here.y};
	if (!defense && !threatened && hp>maxHp*.45) {
		if (globalArrival && !order.crossMapTrade) return {cast:{slot:'R',targetUnitId:globalArrival.id},intentTag:'全球支援'};
		if (order.countergank && !focus && !order.crossMapTrade && !leashing && !(jungleSeat && (order.firstClear || tick < 4800))) return {move:walkTo(order.countergank),intentTag:'反蹲保护'};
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
	const disengageRatio = 0.175 + (range >= 350 ? 0.05 : 0) +
		(threatened && !supported && !defense && !siege ? (laneCarry && (front || alliesNear >= enemiesNear) ? 0.06 : 0.13) : 0);
	const exposure = threatened ? min(max(0, sampledHp - hp), maxHp * (laneCarry ? 0.07 : 0.16)) : 0;
	const towerDanger = tower && (tower.aggroTargetId === h.id || !order.cover && gapTo(tower) < 980);
	const execute = !towerDanger && focus && (focus.hp < focus.maxHp * 0.30 || focus.hp <= h.stats.attackDamage * 3) &&
		alliesNear >= enemiesNear && hp > maxHp * 0.14 && (supported || distanceToFocus <= range + 220);
	if (hp + potBuffer >= maxHp * (earlyLane ? 0.45 : max(0.42, disengageRatio + 0.08)) || !earlyLane && !threatened && hp + potBuffer >= maxHp * 0.35 && recall.safeToRecall(ctx, order) || execute && hp > maxHp * 0.30) recallState.resetting = false;
	const keepWave = stayForWave || (lanePhase && order.waveToCollect || collectLane && wave.length) && hp >= maxHp * 0.30 &&
		!towerDanger && !enemies.some(e => gapTo(e) <= (e.attackRange || 450) + 100);
	if (!earlyLane && keepWave) recallState.resetting = false;
	const smiteDmgEarly = h.smiteDamage || 490 + 28 * h.level;
	const secureSoon = !!(camp && epic && camp.hp > 0 && camp.hp <= smiteDmgEarly + 320);
	const wantsOut = recallState.resetting || !keepWave && hp + h.shield + potBuffer - exposure < maxHp * disengageRatio;
	const band = recallState.pitAbort === camp?.id ? 280 : 80;
	const contesting = !!(camp && visibleEnemies.some(e => e.hp > 0 &&
		(gapTo(e) <= (e.attackRange || 550) + band || dist(e.position, camp.position) <= 1000 && gapTo(e) <= 1500)));
	if (jungleSeat && camp && epic && camp.hp > 0 && !secureSoon && wantsOut && contesting) {
		recallState.pitAbort = camp.id;
		recallState.pitAbortUntil = tick + 40;
	} else if (secureSoon || !camp || recallState.pitAbort !== camp.id || (!wantsOut && hp >= maxHp * 0.42) || (tick > (recallState.pitAbortUntil || 0) && !contesting))
		recallState.pitAbort = undefined;
	order.pitAbort = recallState.pitAbort === camp?.id;
	const smiteRush = jungleSeat && smite >= 0 && camp && epic && camp.hp > 0 && gapTo(camp) > 550 && gapTo(camp) <= 1400 &&
		(camp.hp <= smiteDmgEarly || campDropId === camp.id && campDropRate > 0.8 && Math.max(0, gapTo(camp) - 550) / Math.max(1, h.stats.moveSpeed / 10) + 8 >= (camp.hp - smiteDmgEarly) / campDropRate) && hp > maxHp * 0.35 && !threatened;
	const wantRetreat = !smiteRush && !order.atShop && !(execute && hp > maxHp * 0.30) && (recallState.resetting || !keepWave && hp + h.shield + potBuffer - exposure < maxHp * disengageRatio);
	if (wantRetreat) retreatArm = tick + 24;
	retreatLatch = latch(retreatLatch, wantRetreat, !wantRetreat && tick >= retreatArm);
	if (retreatLatch) {
		if (tick < recall.retryUntil() && !threatened && !order.waveCrashed && tick >= retreatArm) recallState.resetting = false;
		else {
			if (!recallState.resetting && jungleSeat) jungle.abandonDragon(h, camp);
			recallState.resetting = true;
			return recall.fallBack(ctx, order, true);
		}
	}
	if (jungleSeat && smite>=0) {
		const smiteDmg = h.smiteDamage || 490 + 28 * h.level, pitGap = camp ? gapTo(camp) : Infinity;
		const peelFirst = pitMode === 'peel' && hp <= maxHp * 0.18 && !(camp && camp.hp <= smiteDmg + 320);
		const foeClose = camp && visibleEnemies.some(e => e.hp > 0 && (dist(e.position, camp.position) <= 900 || gapTo(e) <= 900));
		const walkIn = camp && epic ? Math.max(0, pitGap - 550) / Math.max(1, h.stats.moveSpeed / 10) : Infinity;
		const dropLeft = camp && epic ? (camp.hp <= smiteDmg ? 0 : (campDropId === camp.id && campDropRate > 0.8 ? (camp.hp - smiteDmg) / campDropRate : Infinity)) : Infinity;
		const smiteLate = walkIn + 8 >= dropLeft && dropLeft < 140;
		const secureGap = camp && epic && camp.hp > 0 && pitGap > 550 && (smiteLate || camp.hp <= smiteDmg) && pitGap <= 1400 && (hp > maxHp * 0.35 || !foeClose);
		const approachCap = smiteLate || camp && camp.hp <= smiteDmg ? 1400 : 650;
		const enemyNearPit = camp && visibleEnemies.some(e => e.hp > 0 && dist(e.position, camp.position) <= 1200);
		const siegeFirst = (order.baseOpen || order.convert || order.freeSiege || h.baronBuffTicksRemaining > 0 || (ctx.sense.deadEnemies || 0) >= 2) && structure && gapTo(structure) <= 1800 && (structure.kind === 'nexus' || structure.kind === 'inhibitor' || structure.tier === 'nexus' || structure.tier === 'inhibitor');
		const allyAtPit = camp && allies.some(a => a.hp > a.maxHp * 0.35 && dist(a.position, camp.position) <= 1800);
		const canSecurePath = secureGap || pitMode === 'steal' && hp > maxHp * 0.42 && !foeClose && !!allyAtPit;
		if (!defense && camp && epic && camp.hp > 0 && !order.pitAbort && !peelFirst && canSecurePath && pitGap > 550 && pitGap <= approachCap && !(siegeFirst && camp.hp > smiteDmg)) {
			order.obj = camp; order.smiteApproach = order.hold = true;
			approachLatchId = camp.id; approachLatchUntil = tick + 20;
			const approach = { move: walkTo(camp.position), intentTag: camp.kind === 'voidgrubs' ? '进坑抢虫' : '进坑惩戒' };
			const gap = gapTo(camp);
			if (!enemyNearPit && gap > 550 && gap <= 975 && camp.hp <= smiteDmg &&
					ctx.nav.findPath(here, camp.position).length !== 1) {
				const slot = h.summoners.findIndex(s => s.spell === 'flash' && !s.cooldownTicks);
				const p=interpolate(here,camp.position,425/gap);
				if (slot >= 0 && ctx.nav.isWalkable(p)) approach.instantCast = { slot: slot ? 'SUMMONER_2' : 'SUMMONER_1', targetPos: p };
			}
			return approach;
		}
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
	const recallStep = recall.postWaveRecall(ctx, order, camp, jungleSeat, stayForWave, hasLanePotion, (pitRally || order.prepPit) && !recall.epicRecallFits(h, order));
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
	const contest = focus && epic && camp && camp.hp > 0 && gapTo(camp) <= 1600 && dist(camp.position, focus.position) <= 1300;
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
	// Camp skipped by majorPush must not disable lane farm. Siege radius then reselects that camp every step and the push destination reverses.
	const epicCall = (camp && (camp.kind === 'baron' || camp.kind === 'elder_dragon') && camp.hp > 0) || ((order.preEpicKind === 'baron' || order.preEpicKind === 'elder_dragon') && order.preEpicEta === 0) || (!order.baseOpen && !order.freeSiege && order.prepPit && (order.preEpicKind === 'baron' || order.preEpicKind === 'elder_dragon') && order.preEpicEta > 0 && order.preEpicEta <= 600);
	const endFirst = order.canRaceNexus && order.raceNexusTicks < (order.preEpicEta > 0 ? order.preEpicEta : 160);
	const majorPush = !!(order.baseOpen || order.convert || structure && (structure.kind === 'nexus' || structure.kind === 'inhibitor' || structure.tier === 'nexus' || structure.tier === 'inhibitor') || h.baronBuffTicksRemaining > 0 || (ctx.sense.deadEnemies || 0) >= 2) && !(epicCall && !endFirst);
	if (jungleSeat && !epicCall && !order.freeSiege && !order.defense && order.onEnemyHighGround && order.respawnIn < 80 && (order.finishPosture === 'disciplined_reset' || hp < maxHp * 0.42) && !(order.structure && (order.structure.kind === 'nexus' || order.structure.tier === 'nexus') && gapTo(order.structure) <= 900 && order.structure.hp < order.structure.maxHp * 0.35))
		return recall.fallBack(ctx, order, true);
	const pushIgnoresCamp = majorPush && !order.pitMode && !order.contestedPit;
	const farmLane = (!camp || pushIgnoresCamp) && (laning || manageWave || !trade);
	const {nearWave, lastHit, highWave, wave:farmWave, shoving}=farmLane?farm(ctx,order):{};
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
		const nearest = ((focus.position.x - here.x) * dx + (focus.position.y - here.y) * dy) / gap;
		const fraction = max(0, min(gap - range - 27, nearest)) / gap;
		return hypot(here.x + dx * fraction - focus.position.x, here.y + dy * fraction - focus.position.y) > margin;
	}
	if (alliesNear >= 3 || defense || convert || camp || (waveState === 'FAST_CRASH') || execute || trade || safeLastHit ||
			(laneDuty && nearWave && gapTo(nearWave) <= range + 260 && hp >= maxHp * 0.40 && safeWaveApproach(nearWave.position)) ||
			(range < 350 && focus && distanceToFocus <= max(range, focus.attackRange || 175) + 60 && hp >= maxHp * 0.45 && alliesNear >= enemiesNear) ||
			(!unsafeLane && hp >= maxHp * 0.55 && alliesNear >= enemiesNear))
		recallState.spacingTarget = undefined;
	else if (!jungleSeat && focus && !order.atShop && (distanceToFocus <= spacingEntry || recallState.spacingTarget === focus.id && distanceToFocus <= spacingEntry + 700) &&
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
		if (hp < maxHp * 0.32 && !sieger && !(intruder && gapTo(intruder) <= range + 40)) {
			order.hold = true;
			recallState.resetting = true;
			return { move: recall.safeToRecall(ctx, order) ? { mode: 'recall' } : walkTo(fountain), intentTag: '脱战补给' };
		}
		target = sieger || (safeFocus ? intruder : cutWave || defense);
		label = '守卫高地';
	} else if (finishStructure && majorPush) {
		target = structure; label = '集中拆建筑';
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
	} else if (finishCamp && !majorPush) {
		target = camp; label = epic ? '争夺史诗资源' : '清野';
	} else if (!majorPush && camp && (camp.kind === 'baron' || camp.kind === 'elder_dragon') && camp.hp > 0 &&
			ctx.sense.deadEnemies >= 1 && enemiesNear < 2 && gapTo(camp) <= 1600) {
		target = camp; label = '争夺史诗资源';
	} else if (pitRally && camp && epic && camp.hp > 0 && !majorPush) {
		target = camp; label = '争夺史诗资源';
	} else if (pitRally && !camp && !majorPush) {
		action.move = walkTo(request.rallyPos);
	} else if (finishStructure && (breakGate || convert || !contest && !(order.activePit && epic)) || order.pushContractTarget && !structureCover && !focus) {
		target = structure; label = '集中拆建筑';
	} else if (manageWave && (waveState === 'FAST_CRASH') && !commit && (lastHit || nearWave || structure && structureCover)) {
		target = lastHit || highWave || farmWave || nearWave || structure;
		label = target === structure ? '压制塔皮' : '推兵进塔';
		if (target !== structure && target !== lastHit && farmWave && tick < 12000 && !execute && hp < maxHp * 0.72) order.holdForFarm = true;
	} else if (trade && (commit || !camp || !epic) && (commit || !lastHit)) {
		target = focus; label = '集火英雄';
	} else if (!majorPush && jungleSeat && order.prepPit && camp && epic && camp.hp > 0 && !(reinforce && gapTo(reinforce) <= 1400 &&
			allies.some(a => a.hp > 0 && a.hp < a.maxHp * 0.4 && dist(a.position, reinforce.position) <= 900))) {
		target = camp; label = '报惩集合';
	} else if (jungleSeat && reinforce) {
		target = order.focus = reinforce; label = '支援交战队友';
	} else if (gankRally) {
		return rally(request.rallyPos,'响应抓人');
	} else if (reinforce && !epic && request?.intent === 'GANK' &&
			request.targetId === reinforce.id && (!laning ||
				wave.filter(m => dist(m.position, reinforce.position) <= 800).length < 3)) {
		target = reinforce; label = '支援交战队友';
	} else if (camp && !majorPush && (camp.hp > 0 || !epic)) {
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
		const attackRange = target !== camp ? range+radius : min(campLeash,range+radius);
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
			let dest = target.position;
			if (target === camp && camp.kind !== 'scuttle' && campHome) {
				const offHome = dist(target.position, campHome);
				if (campHomeLatchId !== camp.id) { campHomeLatchId = camp.id; campHomeLatch = offHome > 620; }
				else campHomeLatch = campHomeLatch ? offHome > 480 : offHome > 620;
				if (campHomeLatch) dest = campHome;
			}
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
	preEpicHold = false; preEpicAbortUntil = 0; preEpicHoldUntil = 0; preEpicGoal = undefined; preEpicAlone = true; campLatch = undefined; campHomeLatch = false; campHomeLatchId = undefined;
	approachLatchUntil = 0; approachLatchId = undefined; pitMarchUntil = 0; pitMarchGoal = undefined; pitMarchId = undefined; pitMarchStart = 0;
	pitExitUntil = 0; pitExitGoal = undefined; pitHoldGoal = undefined; pitHoldId = undefined; pitHoldUntil = 0; pitSkipId = undefined; pitSkipUntil = 0; pitSkipGoal = undefined; pitCommitId = undefined; pitCommitUntil = 0;
	campDropRate = 0; campDropId = undefined; campDropHp = 0; campDropTick = -40; retreatLatch = false; retreatArm = 0;
	sampledHp = 0;
	conversionStep = undefined;
	sampledTick = -20;
	recall.state.pitAbort = undefined;
	recall.state.pitAbortUntil = 0;
	jungle.reset?.();
};
