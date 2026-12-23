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
const { threatens, movementLocked } = require('./teamfight');
const decision = require('@arena/sdk/decision');
const isRealSkillshot = s => !(s.geometry && s.geometry.shape === 'line' && (s.geometry.width || 0) <= 18);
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
		if (gap > (o.lanePhase ? (o.laneDisengage || o.longGank ? range + 80 : range + 220) : reach)) continue;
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
let waveMarch, siegeCamp, collectHold, tradeUntil = 0, lastReinforce, gankRally, reinforceUntil = 0, pitGatherActive = false, pitGatherUntil = 0, pitWaitStart = 0, pitWaitCampId, pitWaitCooldownUntil = 0;
let conversionStep;
let sampledHp = 0, sampledTick = -20;
let waitSpacingActive = false, waitSpacingUntil = 0, waitSpacingLastHp = 0, waitBackActive = false;
let prevEnemyDragons, prevEnemyGrubs, prevBaronAlive = false, epicLostUntil = 0;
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
	if (tick - sampledTick >= 20 || hp > sampledHp + maxHp * 0.10) {
		sampledHp = hp; sampledTick = tick;
	}
	let camp = !defense && jungle(ctx, order);
	focus = order.focus;
	if (order.deferredDragonCall) { request = order.request = undefined; pitRally = false; }
	let {epic, pitMode} = order;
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
	const closing = order.closing;
	const zeroThreatSiege = Boolean(closing && closing.zeroThreatTicks > 0 && closing.onEnemyHighGround && !defense && !closing.homeUrgent);
	const closingPosture = ctx.playbook?.closingPosture || closing?.recommendedPosture;
	if (!defense && closing?.onEnemyHighGround && (request?.intent === 'DISENGAGE' ||
			!zeroThreatSiege && !closing.canRaceNexusBeforeThird && !closing.baseWaveEscorted &&
			closing.nextRespawnTicks > 0 && closing.nextRespawnTicks <= 90 && closingPosture === 'disciplined_reset' && hp < maxHp * 0.68)) {
		return recall.fallBack(ctx, order, false);
	}
	const laneHold = order.laneDisengage || order.declinedTrade || (order.preEpicEta > 0 && order.preEpicEta <= (order.visionPit === 'baron' || order.soulPoint || tick >= 12000 ? 900 : 600)) || (order.prepPit && lanePhase && !order.waveCrashed && order.waveToCollect);
	if (cutWave && (!laneHold || defense) && gapTo(cutWave)<1850 && hp>maxHp*.2 &&
			(hp>maxHp*.45 || !visibleEnemies.some(e=>e.hp>0 && dist(e.position,cutWave.position)<=1000))) {
		const m=order.target=cutWave;
		return {move:walkTo(m.position),...(gapTo(m)<=range+27 && {cast:auto(m)}),intentTag:'截断攻城兵线'};
	}
	if (threatened && conversionStep?.tick===tick-1) conversionStep.blockedAt={x:here.x,y:here.y};
	if (!defense && !threatened && hp>maxHp*.45) {
		if (globalArrival && !laneHold && !order.crossMapTrade) return {cast:{slot:'R',targetUnitId:globalArrival.id},intentTag:'全球支援'};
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
		if (order.baronWait && front && !conversionStep?.sync && !order.pushContractTarget && !structureCover && dist(here, anchor) > 1200) {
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
	const stayForWave = farming && hasWave && (!order.waveCrashed || order.laneDuty && hp >= maxHp * 0.30) && hp >= maxHp * (hasLanePotion ? 0.30 : 0.34);
	const isFedFoe = e => {
		if (!e) return false;
		const row = ctx.sense.enemyScoreboard?.find(r => r.seatId === e.seatId);
		const kd = row ? (row.kills || 0) - (row.deaths || 0) : 0;
		return (e.level || 1) >= h.level + 2 || ((e.level || 1) >= h.level + 1 && kd >= 2) || kd >= 4;
	};
	const fedNear = enemies.some(e => isFedFoe(e) && gapTo(e) <= max(950, (e.attackRange || 450) + 320));
	const fedThreat = fedNear && (alliesNear <= enemiesNear || alliesNear <= 2 && enemiesNear >= 1 && hp < maxHp * 0.68);
	const potBuffer = laneCarry && hasLanePotion && hp >= maxHp * 0.22 && h.gold < 950 ?
		maxHp * (h.potionTicksRemaining > 0 ? 0.14 : 0.10) : 0;
	const disengageRatio = (laneCarry ? (range < 350 ? 0.20 : 0.22) : 0.22) + (range >= 350 ? 0.05 : 0) +
		(threatened && !supported && !defense && !siege ? (laneCarry ? 0.08 : 0.13) : 0) + (fedThreat && !defense && !siege ? 0.12 : 0);
	const exposure = threatened ? min(max(0, sampledHp - hp), maxHp * (laneCarry ? 0.05 : 0.16)) : 0;
	const towerDanger = tower && (tower.aggroTargetId === h.id || !order.cover && gapTo(tower) < 980);
	const execute = !towerDanger && focus && (focus.hp < focus.maxHp * 0.30 || focus.hp <= h.stats.attackDamage * 3) &&
		alliesNear >= enemiesNear && (hp > maxHp * 0.40 || hp > maxHp * 0.35 && (alliesNear > enemiesNear || distanceToFocus <= range + 120)) &&
		(supported || distanceToFocus <= range + 180 && hp > maxHp * 0.40);
	if (order.atShop || hp + potBuffer >= maxHp * (earlyLane ? 0.45 : max(0.42, disengageRatio + 0.08)) || !threatened && !minionAggro && hp + potBuffer >= maxHp * max(0.35, disengageRatio + 0.05) || !earlyLane && !threatened && hp + potBuffer >= maxHp * 0.35 && recall.safeToRecall(ctx, order) || hp >= maxHp * 0.38 && execute) recallState.resetting = false;
	const keepWave = !fedThreat && (stayForWave || (lanePhase && order.waveToCollect || collectLane && wave.length) && hp >= maxHp * 0.30 &&
		!towerDanger && !enemies.some(e => gapTo(e) <= (e.attackRange || 450) + 100)) && (!threatened || supported) && hp >= maxHp * 0.28;
	if (!earlyLane && keepWave || order.waveToCollect && !fedThreat && hp >= maxHp * 0.30 && !towerDanger) recallState.resetting = false;
	const allowLowRecall = (order.waveCrashed && !order.waveToCollect) || fedThreat && hp < maxHp * 0.48 || hp < maxHp * 0.25 && (!threatened || supported) && (!order.waveToCollect || order.waveCrashed) || hp < maxHp * 0.22 || !wave.some(m => gapTo(m) <= 1200);
	if (!order.atShop && !execute && (recallState.resetting || allowLowRecall && !keepWave && hp + h.shield + potBuffer - exposure < maxHp * disengageRatio)) {
		if (!recallState.resetting && jungleSeat) jungle.abandonDragon(h, camp);
		recallState.resetting = true;
		return recall.fallBack(ctx, order, true);
	}
	const foeSide = order.side === 'blue' ? 'red' : 'blue';
	const curEnemyDragons = ctx.sense.public?.dragons?.[foeSide] || 0;
	const curEnemyGrubs = ctx.sense.voidgrubs?.[foeSide] || 0;
	const pubEpics = Array.isArray(ctx.sense.public?.epics) ? ctx.sense.public.epics : [];
	const curBaronAlive = pubEpics.some(ep => (ep.kind === 'baron' || ep.kind === 'herald') && (ep.alive || ep.status === 'alive'));
	const foeTookEpic = (prevEnemyDragons !== undefined && curEnemyDragons > prevEnemyDragons) ||
		(prevEnemyGrubs !== undefined && curEnemyGrubs > prevEnemyGrubs) ||
		(prevBaronAlive && !curBaronAlive && !(h.baronBuffTicksRemaining > 0) && !allies.some(a => a.baronBuffTicksRemaining > 0));
	prevEnemyDragons = curEnemyDragons; prevEnemyGrubs = curEnemyGrubs; prevBaronAlive = curBaronAlive;
	if (foeTookEpic) { pitGatherUntil = 0; pitGatherActive = false; epicLostUntil = tick + 60; }
	if (tick < epicLostUntil && (order.atPit || (order.preEpicPit && dist(here, order.preEpicPit) <= 2600))) {
		order.epicJustLost = true;
		pitGatherUntil = 0; pitGatherActive = false;
		if (!defense && !order.criticalBase && (threatened || hp < maxHp * 0.72 || (!shop.state.fullyBuilt && Number.isFinite(shop.state.nextCombine) && h.gold >= shop.state.nextCombine))) {
			return recall.fallBack(ctx, order, true);
		}
	}
	if (tick < pitGatherUntil - 60) { pitGatherUntil = 0; pitGatherActive = false; }
	const msTick = max(25, (h.stats.moveSpeed || 350) / 10);
	const walkEtaToRally = order.preEpicRally ? dist(here, order.preEpicRally) / msTick : 0;
	const dragonFocus = ['dragon_soul_first', 'dragon_first'].includes(ctx.playbook?.objectiveFocus);
	const topSkipDragon = role === 'top' && order.visionPit === 'dragon' && !order.soulPoint && !dragonFocus && !(ctx.playbook?.strongSide === 'bot' && !lanePhase) && !pitRally;
	const topTooEarly = role === 'top' && order.preEpicEta > walkEtaToRally + (order.waveToCollect && !order.waveCrashed ? 90 : 200);
	const earlyTopWaveHold = role === 'top' && (topSkipDragon || topTooEarly ||
		(lanePhase && order.waveToCollect && !order.waveCrashed && order.preEpicEta > walkEtaToRally + 80));
	const pitCooldown = tick < pitWaitCooldownUntil && !(camp && epic && camp.hp > 0 && camp.hp < camp.maxHp);
	const pitLatchLive = tick < pitGatherUntil && !pitCooldown && !order.closingFinish && !defense && !order.criticalBase && !towerDanger && !threatened && hp >= maxHp * 0.35 && !order.crossMapTrade;
	const preEpicRotate = Boolean(!zeroThreatSiege && !order.closingFinish && !order.epicJustLost && !pitCooldown && order.preEpicRally && order.preEpicEta > 0 && order.preEpicEta <= 600 && !earlyTopWaveHold && hp > maxHp * 0.42 && !threatened && !defense && !order.criticalBase && !order.crossMapTrade);
	order.preEpicRotate = preEpicRotate;
	const prepActive = Boolean(!zeroThreatSiege && !order.closingFinish && !order.epicJustLost && !pitCooldown && order.prepRally && tick >= order.prepRally.readyTick && !earlyTopWaveHold && hp > maxHp * 0.45 && !threatened && !defense && !order.criticalBase && !order.crossMapTrade);
	const pitSafeChoke = p => order.preEpicRally || (p && interpolate(p, fountain, min(1, 1275 / max(1, dist(p, fountain)))));
	const gatherPos = !zeroThreatSiege && !order.closingFinish && (pitRally && request?.rallyPos || (preEpicRotate && order.preEpicRally) || (prepActive && pitSafeChoke(order.prepRally.point)) || pitSafeChoke(order.pitGather));
	const gatherDist = gatherPos ? dist(here, gatherPos) : 0;
	const canGather = Boolean(gatherPos && !zeroThreatSiege && !order.closingFinish && !order.epicJustLost && !pitCooldown && !defense && !order.criticalBase && !(camp && epic) && hp >= maxHp * 0.38 && !towerDanger && (!threatened || pitRally && alliesNear >= 2 && alliesNear >= enemiesNear) && (!lanePhase || prepActive || preEpicRotate || order.waveCrashed || !order.waveToCollect));
	const tightPreEpic = preEpicRotate && order.preEpicEta <= 600;
	const topTight = tightPreEpic && role === 'top';
	if (!canGather || gatherDist <= (topTight ? 350 : tightPreEpic ? 950 : pitRally ? 1250 : 1550) && !pitLatchLive) pitGatherActive = false;
	else if (gatherDist > (topTight ? 650 : tightPreEpic ? 1350 : pitRally ? 1800 : 2200)) { pitGatherActive = true; pitGatherUntil = max(pitGatherUntil, tick + 35); }
	if (pitGatherActive && !(focus && gapTo(focus) <= max(range + 150, 650) && gatherDist <= 700)) {
		if (enemiesNear > alliesNear || fedThreat || recall.waitingUnderFire(ctx)) return recall.fallBack(ctx, order, false);
		const pitGap = order.preEpicPit ? dist(here, order.preEpicPit) : 1275;
		const topChokeOk = !topTight || (pitGap >= 1150 && pitGap <= 1400);
		if (gatherDist <= (topTight ? 260 : 600) && tightPreEpic && topChokeOk && !threatened) return { move: stopMove(), intentTag: '资源前落位' };
		return rally(gatherPos, pitRally ? '响应资源集结' : (prepActive || preEpicRotate) ? '资源前落位' : '资源前集合');
	}
	if (camp && epic && camp.hp > 0 && pitMode !== 'steal' && pitMode !== 'peel' && !order.inCommitFinishWindow) {
		const pitInfo = order.pitInfo?.monsterId === camp.id ? order.pitInfo : undefined;
		const pitCenter = pitInfo?.pitCenter || camp.position;
		const st = pitInfo?.recommendedTeamState;
		const b2InPit = role === 'jungle' || allies.some(a => a.seatId[1] === '2' && a.hp > 0 && dist(a.position, pitCenter) <= 650);
		const billBurn = b2InPit && (st === 'COMMIT_FINISH' || st === 'UNCONTESTED_BURN' || st === 'BURN_WITH_ZONER' || pitInfo?.inCommitFinishWindow);
		if (billBurn || camp.hp < camp.maxHp && b2InPit) {
			pitWaitStart = 0; pitWaitCampId = undefined; pitWaitCooldownUntil = 0;
		} else if (pitRally || camp.hp === camp.maxHp || !st || st === 'IDLE') {
			if (enemiesNear > alliesNear || recall.waitingUnderFire(ctx)) {
				pitGatherUntil = 0; pitGatherActive = false; pitWaitStart = 0; pitWaitCampId = undefined;
				return recall.fallBack(ctx, order, false);
			}
			if (pitWaitCampId !== camp.id || tick < pitWaitStart || !pitWaitStart) { pitWaitCampId = camp.id; pitWaitStart = tick; }
			const idleRelease = !b2InPit && !pitRally && (!st || st === 'IDLE') && camp.hp === camp.maxHp;
			if (idleRelease || tick - pitWaitStart >= 100 || tick < pitWaitCooldownUntil) {
				pitGatherUntil = 0; pitGatherActive = false; pitWaitStart = 0; pitWaitCampId = undefined;
				pitWaitCooldownUntil = max(pitWaitCooldownUntil, tick + 240);
				camp = epic = pitMode = undefined; order.obj = undefined; order.epic = undefined; order.pitMode = undefined;
			} else {
				const choke = pitSafeChoke(pitCenter);
				if (dist(here, choke) > 260) return rally(choke, '坑口等队友');
				return { move: stopMove(), intentTag: '坑口等队友' };
			}
		}
	} else {
		pitWaitStart = 0; pitWaitCampId = undefined;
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
	const outnumbered = enemiesNear >= alliesNear + 2 ||
		enemiesNear > alliesNear && hp < maxHp * 0.68;
	const zeroThreatGate = zeroThreatSiege && structure?.tier === 'nexus' &&
		(structureCover || (closing.canFreeChipGate || closing.canRaceNexusBeforeThird) && hp > maxHp * 0.42 && (!tower || tower.aggroTargetId !== h.id || hp > maxHp * 0.52));
	const breakGate = zeroThreatGate || order.baseOpen && structure?.tier === 'nexus' &&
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
					hp >= maxHp * 0.50 && order.finishBeforeRetreat && farmAction.move?.mode === 'path_to' && order.safeFarmPath(farmAction.move.target, 45))) {
				order.declinedTrade = Boolean(!farmAction.cast && !farmAction.instantCast && ['等待补刀','保持补刀距离','控线安全距离','为射手控线'].includes(farmAction.intentTag));
				return farmAction;
			}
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
	if (tick < waitSpacingUntil - 60) { waitSpacingActive = false; waitSpacingUntil = 0; waitSpacingLastHp = 0; waitBackActive = false; }
	waitSpacingLastHp = hp;
	const spacingTag = approach || (waitSpacingActive && tick < waitSpacingUntil && !laneAction?.cast);
	if (!spacingTag || !recallState.spacingTarget || alliesNear >= 3 || defense) {
		waitSpacingActive = false;
		waitSpacingUntil = 0;
		waitBackActive = false;
	}
	if (spacingTag && recallState.spacingTarget && alliesNear < 3 && !defense) {
		const rival = enemies.find(e => e.id === recallState.spacingTarget && e.hp > 0);
		if (rival) {
			const step = h.stats.moveSpeed / 10;
			const safeGap = max(range + 300, range < 350 && (rival.attackRange || 550) < 350 ? 520 : 750, (rival.attackRange || 550) + 250);
			const rivalGap = gapTo(rival);
			const goal = approach ? laneAction.move.target : here;
			const leg = approach ? (ctx.nav.findPath(here, goal)[0] || goal) : here;
			const length = dist(here, leg), fraction = length ? min(1, step / length) : 0;
			const next = interpolate(here, leg, fraction);
			const enemyCount = enemies.filter(e => dist(next, e.position) <= 1350).length;
			const allyCount = 1 + allies.filter(a => a.hp && dist(next, a.position) <= 1350).length;
			const losingTrade = focus === rival && !supported && hp / maxHp + 0.18 < rival.hp / rival.maxHp;
			const dangerCond = enemyCount > allyCount || losingTrade;
			const inBand = decision.deadband(waitSpacingActive, rivalGap, safeGap + step, safeGap + step + 160);
			const enterWait = approach && inBand && dangerCond && dist(next, rival.position) < min(safeGap, rivalGap);
			const leaveWait = !inBand || (!dangerCond && tick >= waitSpacingUntil);
			waitSpacingActive = decision.latch(waitSpacingActive, enterWait, leaveWait);
			if (enterWait && tick >= waitSpacingUntil) waitSpacingUntil = tick + 28;
			if (!waitSpacingActive) { waitSpacingUntil = 0; waitBackActive = false; }
			if (waitSpacingActive) {
				order.hold = true;
				const back = order.retreat || fountain;
				const underFire = recall.waitingUnderFire(ctx) || ctx.sense.activeSkillshots.some(s => isRealSkillshot(s) && threatens(s, order.side, here, 24));
				waitBackActive = decision.deadband(waitBackActive, rivalGap, safeGap, safeGap + 120);
				const mustBack = underFire || waitBackActive && dist(here, back) > 90;
				const escapeDest = underFire && dist(here, back) <= 90 ? fountain : back;
				if (underFire || hp < maxHp * 0.35) order.laneDisengage = true;
				return { move: mustBack ? walkTo(escapeDest) : stopMove(), intentTag: '等待队友' };
			}
		} else {
			waitSpacingActive = false;
			waitSpacingUntil = 0;
			waitBackActive = false;
		}
	}
	const passiveLane = laneAction && !laneAction.cast && !laneAction.instantCast && ['等待补刀','保持补刀距离','控线安全距离','为射手控线','塔前控线','囤积兵线'].includes(laneAction.intentTag);
	if (passiveLane && !defense && !epic && hp >= maxHp * 0.55 && (h.gold >= Math.max(1200, Number.isFinite(shop.state.nextCombine) ? shop.state.nextCombine : 1600) || order.waveCrashed)) {
		const pre = recall.postWaveRecall(ctx, order, camp, jungleSeat, stayForWave, hasLanePotion, pitRally);
		if (pre) return pre;
	}
	const canBuyNext = !shop.state.fullyBuilt && (Number.isFinite(shop.state.nextCombine) && h.gold >= shop.state.nextCombine || h.inventory.includes(null) && h.gold >= 1250);
	const laneGoldWindow = !lanePhase || (order.waveCrashed && !order.waveToCollect) || (h.gold >= 1250 && (!order.waveToCollect || fedThreat));
	if (laneGoldWindow && canBuyNext && !defense && !epic && !pitRally && !zeroThreatSiege && !order.atShop &&
			!(laneAction?.cast && laneAction.intentTag === '补刀') && recall.safeToRecall(ctx, order)) {
		const goldRec = recall.postWaveRecall(ctx, order, camp, jungleSeat, false, hasLanePotion, pitRally) || recall.fallBack(ctx, order, true);
		if (goldRec) return goldRec;
	}
	const safeCollectWave = order.waveToCollect && !order.waveCrashed && wave.some(m => gapTo(m) <= 1200 && order.safeFarm?.(m));
	if (!order.atShop && !defense && !epic && hp < maxHp * 0.32 && (!safeCollectWave || hp < maxHp * 0.22) && (!laneAction?.cast || hp < maxHp * 0.22) && recall.safeToRecall(ctx, order)) {
		const lowRec = recall.postWaveRecall(ctx, order, camp, jungleSeat, false, hasLanePotion, pitRally) || recall.fallBack(ctx, order, true);
		if (lowRec) return lowRec;
	}
	if (tightPreEpic && approach && gatherPos && dist(laneAction.move.target, gatherPos) > 1350) {
		pitGatherUntil = max(pitGatherUntil, tick + 35);
		return gatherDist > 600 ? rally(gatherPos, '资源前落位') : { move: stopMove(), intentTag: '资源前落位' };
	}
	if (laneAction && (!approach || laneDuty || hp >= maxHp * 0.55)) {
		order.declinedTrade = Boolean(!laneAction.cast && !laneAction.instantCast && ['等待补刀','保持补刀距离','控线安全距离','为射手控线'].includes(laneAction.intentTag));
		return laneAction;
	}
	const recallStep = recall.postWaveRecall(ctx, order, camp, jungleSeat, stayForWave, hasLanePotion, pitRally);
	if (recallStep) return recallStep;
	if (laneAction) {
		order.declinedTrade = Boolean(!laneAction.cast && !laneAction.instantCast && ['等待补刀','保持补刀距离','控线安全距离','为射手控线'].includes(laneAction.intentTag));
		return laneAction;
	}
	const keepCamp=camp && !jungleSeat && !epic && (siege || siegeCamp?.tick===tick-1 &&
		camp.id===siegeCamp.id && (gapTo(camp)<siegeCamp.gap || gapTo(camp)<=range+68));
	siegeCamp=keepCamp ? {id:camp.id,tick,gap:gapTo(camp)} : undefined;
	const fogRisk = p => {
		const enemyHalf = order.enemyBase && dist(p, fountain) > dist(p, order.enemyBase);
		if (!enemyHalf && hp >= maxHp * 0.50) return false;
		return Object.values(ctx.sense.lastSeenEnemies || {}).filter(e => e.elapsedTicks < 120 && dist(e.position, p) <= 1600).length > alliesNear;
	};
	if (collectAt && !defense && !epic && !siege && !request && hp >= maxHp * 0.40 && !fogRisk(collectAt) && !(preEpicRotate && order.preEpicEta <= 600) && !((preEpicRotate || prepActive) && gatherDist > 1550) &&
			(!camp || camp.hp===camp.maxHp && (!keepCamp || gapTo(camp)>=dist(here,collectAt))) &&
			(!focus || !execute && !supported && distanceToFocus>max(range,focus.attackRange || 0)+150 && order.safeFarmPath(collectAt,55))) {
		const held=waveMarch?.tick===tick-1 && tick<waveMarch.until && !threatened && !focus &&
			dist(here,waveMarch.point)<waveMarch.gap && wave.find(m=>m.id===waveMarch.id && !order.coveredWave?.(m));
		const goal=held?.position || collectAt, gap=dist(here,goal);
		if ((!wave.length || held && gap>range+27 || gap>1500) && order.safeLanding(goal) && !fogRisk(goal)) {
			const m=held || wave.find(m=>m.position===goal);
			waveMarch=m && {id:m.id,tick,until:held?waveMarch.until:tick+attackPeriod(h),point:goal,gap};
			order.holdForFarm=!!wave.length;
			collectHold = gap > 260 ? { pos: goal, until: tick + 25 } : undefined;
			return {move:gap>240?walkTo(goal):stopMove(),intentTag:'接线过河'};
		}
	}
	if (defense && !breakGate && dist(here, fountain) > 4800 && !threatened) {
		order.hold = true;
		const canDefTp = order.tpDefAnchor && !h.teleportTicksRemaining && !movementLocked(h) && !(h.silencedTicks > 1) &&
			!visibleEnemies.some(e => e.hp > 0 && gapTo(e) <= 1350) &&
			!ctx.sense.activeSkillshots.some(s => isRealSkillshot(s) && threatens(s, order.side, here, 12));
		if (canDefTp) return { cast: { slot: order.tpSlot ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: order.tpDefAnchor.unitId }, intentTag: '传送回防' };
		return { move: recall.safeToRecall(ctx, order) ? { mode: 'recall' } : walkTo(fountain), intentTag: '回防高地' };
	}
	const contest = focus && epic && camp?.hp > 0 && gapTo(camp) <= 1600 && dist(camp.position, focus.position) <= 1300;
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
		commit = hp >= maxHp * 0.25 && (order.contestedPit || teamfight || contest || supportedRally || siege && inReach || execute ||
			focus.hp < focus.maxHp * 0.50 && (hp >= maxHp * 0.45 ? (supported || inReach && !waveDanger) : (supported && alliesNear > enemiesNear)));
		const pressure = manageWave && !['BOUNCE_IN', 'FAST_CRASH'].includes(waveState) && clash &&
			dist(here, clash) <= 950 && dist(enemy, clash) <= 750 && matched && (order.waveAdvantage >= 2 || order.ownWaveCount > 0 && order.spikeLead || order.strongSide);
		isolatedPoke = !commit && !leading && waveDanger && alliesNear === 1 && enemiesNear === 1;
		if (!pressure && isolatedPoke && tick < tradeUntil && distanceToFocus < range + 220) return recall.fallBack(ctx, order, false);
		const fedFocus = isFedFoe(focus) && !supported && alliesNear <= enemiesNear;
		const laner = laning && role !== 'support', behind = hpRatio + 0.12 < enemyHp || fedFocus;
		const neutral = laning && front && gapTo(front) <= 900 && dist(front.position, enemy) <= 850 && distanceToFocus <= range + 75 &&
			(!waveDanger || isolatedPoke) && hpRatio >= 0.56 && hpRatio >= enemyHp - 0.08 &&
			(front.hp < front.maxHp * 0.45 || focus.observedCasts.some(c => c.slot === 'AA'));
		trade = !order.avoidTrade && !fedFocus && (commit || !(laner && (hp < maxHp * 0.54 || behind)) && (pressure || leading && !waveDanger && inReach || neutral));
		const realThreat = enemies.some(e => gapTo(e) <= (e.attackRange || 450) + 140 &&
			(e.observedCasts?.some(c => tick - c.tick <= 20) || e.hp > e.maxHp * 0.50));
		if (fedFocus && !execute && !commit || laner && !trade && !commit && !execute && ((realThreat && (hp < maxHp * 0.58 || behind)) || (hp < maxHp * 0.34 && behind))) order.avoidTrade = true;
	}
	order.declinedTrade = laning && !trade && !commit && !execute && (enemies.some(e => gapTo(e) <= (e.attackRange || 450) + 140) || (order.waveAdvantage || 0) < -1);
	const farmLane = !camp && (laning || manageWave || !trade);
	const {nearWave, lastHit, highWave, wave:farmWave, shoving}=farmLane?farm(ctx,order):{};
	const underHeroFire = (focus && distanceToFocus <= max(range, focus.attackRange || 450) + 90 && (trade || focus.observedCasts?.some(c => tick - c.tick <= 20))) || (recall.waitingUnderFire(ctx) && (enemies.some(e => gapTo(e) <= (e.attackRange || 550) + 150) || minionAggro >= 2));
	if (manageWave && ((waveState === 'BOUNCE_IN') || (waveState === 'SLOW_PUSH')) && !trade && !underHeroFire && nearWave && !convert &&
			!(hp < maxHp * 0.38 && visibleEnemies.some(e => e.hp > 0 && dist((lastHit || nearWave).position, e.position) <= (e.attackRange || 450) + 120))) {
		const m = lastHit || nearWave;
		order.hold = true;
		const sheddingMinionAggro = !lastHit && !trade && !commit && minionAggro >= 2 && hp < maxHp * 0.72 &&
			!ctx.sense.minions.some(ally => ally.hp && ally.side === order.side && ally.lane === m.lane && dist(ally.position, m.position) <= 520);
		if (sheddingMinionAggro && gapTo(m) <= range + 27) {
			const back = order.retreat && dist(here, order.retreat) > 220 ? order.retreat : fountain;
			order.laneDisengage = true;
			return { move: walkTo(back), intentTag: '脱离兵线仇恨' };
		}
		let dest = m.position;
		if (tower && !order.cover) {
			const dt = dist(tower.position, dest);
			if (dt > 0 && dt < 914) dest = interpolate(tower.position,dest,914/dt);
		}
		const holdBand = sheddingMinionAggro ? range + 115 : range + 27;
		let move = gapTo(m) <= holdBand ? stopMove() : walkTo(dest);
		if (move.mode === 'path_to' && !order.safeLanding(dest)) {
			const safeDest = ctx.nav.findPath(here, dest).find(p => order.safeLanding(p) && dist(p, m.position) <= holdBand);
			if (safeDest) move = walkTo(safeDest);
			else {
				const back = order.retreat || fountain, bg = dist(here, back) || 1;
				const stepBack = interpolate(here, back, min(1, 140 / bg));
				move = order.safeLanding(stepBack) && bg > 90 ? walkTo(stepBack) : stopMove();
			}
		}
		return {
			move,
			...(lastHit && !h.attackCooldownTicks && { cast: auto(m) }),
			intentTag: lastHit ? '补刀' : (waveState === 'BOUNCE_IN') ? '塔前控线' : '囤积兵线',
		};
	}
	const fedFocusSpace = Boolean(focus && isFedFoe(focus) && !supported && alliesNear <= enemiesNear);
	const spacingEntry = Math.max(range + 200, 650) + (fedFocusSpace ? 180 : 0);
	const unsafeLane = !front || !supported && (fedFocusSpace || waveDanger && (order.waveAdvantage || 0) < -1 || focus && hp / maxHp + 0.18 < focus.hp / focus.maxHp);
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
			(range < 350 && focus && !fedFocusSpace && distanceToFocus <= max(range, focus.attackRange || 175) + 60 && hp >= maxHp * 0.45 && alliesNear >= enemiesNear) ||
			(!unsafeLane && hp >= maxHp * 0.55 && alliesNear >= enemiesNear))
		recallState.spacingTarget = undefined;
	else if (focus && !order.atShop && (distanceToFocus <= spacingEntry || recallState.spacingTarget === focus.id && distanceToFocus <= spacingEntry + 300) &&
			(unsafeLane || hp < maxHp * 0.55 || enemiesNear > alliesNear)) {
		const back = order.retreat || fountain;
		const pivot = front?.position || here, gap = dist(pivot, back);
		const k = gap ? min(1, (range + 140) / gap) : 1;
		const safe = unsafeLane ? back : interpolate(pivot,back,k);
		recallState.spacingTarget = focus.id;
		order.hold = true;
		const spacingUnderFire = recall.waitingUnderFire(ctx);
		const spacingRetreat = spacingUnderFire || distanceToFocus < max(spacingEntry + 100, (focus.attackRange || 550) + 250) && dist(here, safe) > 90;
		action.move = spacingRetreat ? walkTo(spacingUnderFire && dist(here, safe) <= 90 ? fountain : safe) : stopMove();
		const creep=action.move.mode==='stop' && defensiveAuto(h,order,gapTo);
		if (creep) action.cast=auto(creep);
		action.intentTag = unsafeLane ? '等待队友' : '保持兵线距离';
		order.guardMove?.(action);
		return action;
	} else recallState.spacingTarget = undefined;
	let target, label;
	const hasBaron = h.baronBuffTicksRemaining > 0;
	const canSiege = structure && (zeroThreatSiege || siege || convert || hasBaron || (!lanePhase && structureCover && !outnumbered)) &&
		(structure.kind !== 'turret' || structureCover || breakGate) && gapTo(structure) <= (zeroThreatSiege || convert || hasBaron ? 3400 : 1800);
	const escortedBreach = canSiege && hp > maxHp * 0.50 && alliesNear >= enemiesNear &&
		front && dist(front.position, structure.position) <= 800;
	const finishStructure = canSiege && (zeroThreatSiege || escortedBreach || convert || hasBaron || !focus || distanceToFocus > range + 180 || structure.hp < structure.maxHp * 0.35 || (!lanePhase && structureCover && !outnumbered && hp > maxHp * 0.40));
	const endPush = finishStructure && (structure.kind === 'nexus' || structure.tier === 'nexus' ||
		structure.kind === 'inhibitor' || order.baseOpen && structure.tier === 'inhibitor' ||
		(convert || hasBaron) && gapTo(structure) <= 1400);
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
	} else if (finishStructure && !order.secure && gapTo(structure) <= 1400 && front && dist(front.position, structure.position) <= 800 && !(pitRally && camp && epic && gapTo(camp) <= 1400)) {
		target = structure; label = '集中拆建筑';
	} else if (camp && (camp.kind === 'baron' || camp.kind === 'elder_dragon') && camp.hp > 0 &&
			(ctx.sense.deadEnemies >= 2 || pitRally || order.contestedPit ||
				ctx.sense.deadEnemies >= 1 && order.activePit && ctx.sense.wards.some(w => w.side === order.side && dist(w.position, camp.position) <= 1400)) &&
			enemiesNear < 2 && gapTo(camp) <= 1600) {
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
		if (farmWave && !shoving && lanePhase && !order.pushLane && !recall.waitingUnderFire(ctx)) {
			order.wait = waitForLastHit(ctx, farmWave);
		}
	} else if (order.bushChase) {
		return rally(order.bushChase,'追击消失目标');
	} else if (structure && (structureCover || structure.kind !== 'turret')) {
		target = structure; label = '推进';
	}
	let canAttack = false;
	if (collectHold && (tick < collectHold.until - 60 || dist(here, collectHold.pos) <= 260)) collectHold = undefined;
	if (target) {
		collectHold = undefined;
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
	} else if (collectHold && tick < collectHold.until && !defense && !epic && !siege && !threatened && !focus && !request && hp >= maxHp * 0.40 &&
			!(preEpicRotate && order.preEpicEta <= 600) && !((preEpicRotate || prepActive) && gatherDist > 1550) &&
			dist(here, collectHold.pos) <= 1600 && order.safeLanding(collectHold.pos) && !fogRisk(collectHold.pos)) {
		action.move = walkTo(collectHold.pos);
		action.intentTag = '接线过河';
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
	waveMarch = siegeCamp = collectHold = gankRally = lastReinforce = undefined;
	sampledHp = 0;
	conversionStep = undefined;
	sampledTick = -20;
	waitSpacingActive = false;
	waitSpacingUntil = 0;
	waitSpacingLastHp = 0;
	waitBackActive = false;
	pitGatherActive = false;
	pitGatherUntil = 0;
	pitWaitStart = 0;
	pitWaitCampId = undefined;
	pitWaitCooldownUntil = 0;
	prevEnemyDragons = prevEnemyGrubs = undefined;
	prevBaronAlive = false;
	epicLostUntil = 0;
	jungle.reset?.();
};
