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
let waveMarch, siegeCamp, tradeUntil = 0, lastReinforce, gankRally, reinforceUntil = 0, rallyUntil = 0;
let conversionStep;
let rallyContactUntil = 0, rallyBreakUntil = 0, rallyStepTick = -2;
let rallyPlan, rallyFarmedKey, rallyFillId, rallyFillKey, rallyNearPit = false, rallyFillShots = 0;
let sampledHp = 0, sampledTick = -20;
module.exports = (ctx, order, openingItem) => {
	const {self:h, tick, allies} = ctx, here = h.position, dist = order.dist, range = h.stats.attackRange;
	const recallState = recall.state;
	order.waitingUnderFire = recall.waitingUnderFire;
	const gapTo = unit => dist(here, unit.position);
	const { hp, maxHp } = h, { visibleEnemies } = ctx.sense, { alliesNear, enemiesNear, anchor, wave, front, clash,
		role, defense, fountain, threatened, siege, convert, lanePhase, waveState, structureCover, minionAggro, enemies, collectAt, collectLane, cutWave, globalArrival } = order;
	if (h.suppressedTicks > 0 && !(h.stasisTicks > 0)) shop.noteSuppression();
	// 队规1 单源资源时钟：T-120(2400t) 完成消费，T-90(1800t) 起硬锁回城/临时补装。
	// 豁免只认「己方抑制器/主水晶/门牙正被兵线攻击」或 criticalBase，不再让 urgentHome 整条吃掉禁回。
	const baseHit = ctx.sense.minions.some(m => m.hp && m.side !== order.side && m.targetId?.startsWith(order.side + '-') &&
		/-nexus$|-gate-/.test(m.targetId));
	let epicEta = Infinity, epicKind;
	for (const ep of ctx.sense.public?.epics || []) {
		if (ep.status === 'retired' || ep.status === 'alive' ||
				!['baron','elder_dragon','herald','voidgrubs','elemental_dragon'].includes(ep.kind)) continue;
		const at = ep.respawnTick ?? ep.spawnTick ?? ep.nextSpawnTick;
		const eta = at != null ? at - tick : Infinity;
		if (eta >= 0 && eta < epicEta) { epicEta = eta; epicKind = ep.kind; }
	}
	const epicLock = order.role === 'jungle' && !baseHit && !order.criticalBase && epicEta <= 1800;
	order.epicLock = epicLock; order.epicEta = epicEta; order.epicKind = epicKind;
	// 已在读条也要被 T-90 打断：显式移动取消回城（低血/无集结点/收官破口时不强拉）。
	if (epicLock && h.hp >= h.maxHp * 0.35 && h.recallTicksRemaining && order.preEpicRally && !order.baseOpen) {
		recallState.resetting = false;
		return { move: walkTo(order.preEpicRally), intentTag: 'T-90禁回城' };
	}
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
	// S16.4 免费拆塔窗单一真源：先读 closing-core 再选营地，避免 finishCamp/候场清野把门牙窗分流。
	const closingBook = require('@arena/sdk/closing-core').inspect(ctx) || {};
	order.freeClose = !!(closingBook.zeroThreatTicks > 0 && closingBook.onEnemyHighGround);
	const camp = !defense && !order.freeClose && jungle(ctx, order);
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
	// S16.2 免费拆塔窗：closing-core 账房判定零威胁且已在敌方高地时，资源前集结/候场补刀一律让位给拆门牙/水晶。
	if (order.freeClose) {
		order.preEpicRally = undefined; order.preEpicEta = undefined;
		rallyPlan = undefined; rallyFillId = undefined;
	}
	const smite=role==='jungle'?h.summoners.findIndex(s=>s.spell==='smite' && !s.cooldownTicks):-1;
	if (smite>=0) {
			// 全局惩戒斩杀扫描：不再只依赖 jungle 当前 best camp（camp 为空/远端/被 rally 改写时会漏惩）。
			const smiteDmg = h.smiteDamage ?? 490 + 28 * h.level, smiteReach = h.smiteRange ?? 550;
			const epicKind = m => ['baron','elder_dragon','herald','elemental_dragon','voidgrubs'].includes(m.kind);
			const reserve = ctx.sense.monsters.some(m => m.hp > 0 && ['baron','elder_dragon'].includes(m.kind) && gapTo(m) <= 1600) ||
				(['baron','elder_dragon'].includes(order.preEpicKind) && (order.preEpicEta ?? 9999) <= 300);
			const executable = ctx.sense.monsters.filter(m => m.hp > 0 && m.hp <= smiteDmg && gapTo(m) <= smiteReach &&
				(!reserve || epicKind(m))).sort((a, b) => a.hp - b.hp || (a.id < b.id ? -1 : 1))[0];
			const secure = module.exports.smiteTarget(ctx, camp) || executable;
			if (secure) {
				order.obj = secure; order.secure = true;
				return { move: stopMove(), cast: { slot: smite ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: secure.id }, intentTag: '惩戒斩杀' };
			}
	}
	order.obj = camp;
	const shopStep = recall.handleAtShop(ctx, order, action, openingItem);
	if (shopStep) return shopStep;
	// 队规 1：开怪/拿怪后 3 秒未锁接团必须退坑（726s/1362s 开怪后未退线死于 baron_pit 的直接账）。
	const exitPoint = jungleSeat && !threatened && !order.contestedPit && jungle.exitLock?.(ctx, order);
	if (exitPoint) {
		order.hold = true; order.request = undefined; order.reinforce = undefined;
		return { move: walkTo(exitPoint), intentTag: '取怪后退坑' };
	}
	// 个人消费硬账（队内约定 R2）：gold>1000 且 90s 内无史诗 → 先回城消费，锁未解除不接团/进坑。
	// 验收帧 1082s(2281g)/2037s(1484g)：带钱死在人堆里。首轮清野与真实威胁/坑内争夺全部让位在前。
	// 满装后金币仍必须变成铁药剂/真眼（G1 54m 带 3575g、G3 45m 带 2151g 阵亡）：fullyBuilt 与消耗品解耦。
	const consumableFund = shop.state.fullyBuilt && h.level >= 9 && h.gold >= 575 && !(h.elixirTicksRemaining > 0);
	if (jungleSeat && !order.firstClear && h.gold > 1000 && (h.gold >= shop.state.nextCombine || h.gold > 2000) && (!shop.state.fullyBuilt || consumableFund) && !epic && !defense &&
			!threatened && !order.contestedPit && !order.secure && !finishCamp &&
			!epicLock && epicEta > 1800 &&
			!order.freeClose &&
			recall.safeToRecall(ctx, order)) {
		order.hold = true; order.request = undefined; order.reinforce = undefined;
		recallState.resetting = true;
		return { move: { mode: 'recall' }, intentTag: '消费锁回城' };
	}
	// 消费与保命独立于史诗闸门：带大额金币又无法安全消费时标记 funded，只做安全换血（队规 6）。
	if (jungleSeat && h.gold > 1200 && !shop.state.fullyBuilt && !epic && !defense && !order.secure) {
		order.funded = true;
		if (threatened || order.enemiesNear > order.alliesNear) order.avoidTrade = true;
	}
	// 队内约定：大龙/远古龙刷新前 45s 我必须在坑口，不再被清野/推塔锁在 5550~11489 码外。
	// 资源前 45s：坑口集结优先于 reinforce/GANK/清野，hp 门槛 45%。
	// 坑口集结：高金币先消费（peakUnspentGoldOnDeath 5903g），距刷新>15s 时允许先清近身营地；
	// 一旦进入集结，短暂丢失视野不再来回折返（迟滞 50tick）。
	// 迟滞只对视野闪断生效：真正进入敌方攻击圈或两人合围时立刻让位给脱战/防守分支。
	// 接触判定分进入/脱离两档：进入只认真实威胁圈（射程+180，下限720）或 1050 内两人合围；
	// 1300 只是脱离带，敌人在统计边界上抖动不再逐帧解除/重启集结。
	const rallyFoes = visibleEnemies.filter(e => e.hp > 0);
	const rallyGap = e => dist(here, e.position);
	const rallyEngage = e => max(720, (e.attackRange || 550) + 180);
	const contactNow = rallyFoes.some(e => rallyGap(e) <= rallyEngage(e)) ||
		rallyFoes.filter(e => rallyGap(e) <= 1050).length >= 2;
	const contactHeld = rallyFoes.some(e => rallyGap(e) <= rallyEngage(e) + 260) ||
		rallyFoes.filter(e => rallyGap(e) <= 1300).length >= 2;
	if (contactNow) {
		// 刚走了一步集结就遇敌：放弃后 120tick 内不重启，杜绝“到点/遇敌”来回折返。
		if (rallyStepTick >= tick - 3) rallyBreakUntil = tick + 120;
		rallyContactUntil = tick + 40;
	} else if (!contactHeld) rallyContactUntil = 0;
	const rallyContact = tick < rallyContactUntil || tick < rallyBreakUntil;
	// 消费截止：eta>700(35s) 时高金币仍可先消费；进入 35s 后无论金币一律离泉向坑；eta<=900 不再被远营地锁住。
	const earlyRally = order.preEpicKind && !['baron','elder_dragon'].includes(order.preEpicKind);
	// 到点站桩/清野乒乓修正（G1 tick23659、G2 tick23594 各 40 次两帧反向）：
	// 候场清野只在“还没到坑口”的路上一次性锁存；进入坑口 300 内即锁死本窗口的营地权，
	// 杜绝 jungle 候场 hold 与 base 集结分支在 140/260 边界上逐 tick 抢权。
	const rallyEta = order.preEpicEta ?? 0;
	const rallyKey = order.preEpicRally ? order.preEpicKind + ':' + (tick + rallyEta) : undefined;
	const rallyDist = order.preEpicRally ? dist(here, order.preEpicRally) : Infinity;
	if (!order.preEpicRally || rallyEta <= 300 || rallyPlan && rallyPlan.key !== rallyKey) rallyPlan = undefined;
	if (rallyFillKey !== rallyKey) { rallyFillKey = rallyKey; rallyNearPit = false; rallyFillId = undefined; rallyFillShots = 0; }
	if (order.preEpicRally && rallyDist <= 300) { rallyFarmedKey = rallyKey; rallyNearPit = true; }
	else if (rallyNearPit && rallyDist > 900) rallyNearPit = false;
	// 到点后的 120t 零动作窗（X-Ray base.js:222）：坑口 1100 内的营地也算候场清野，
	// 一次性按 campId 锁存，营地清空才回坑，杜绝 140/260 边界逐帧抢权。
	if (order.preEpicRally && rallyEta > 300 && !rallyPlan && (rallyFarmedKey !== rallyKey || rallyNearPit) &&
			rallyDist <= 2400 && (rallyDist > 300 || camp && dist(camp.position, order.preEpicRally) <= 1100) && !rallyContact &&
			camp && camp.hp > 0 && !epic && !threatened && gapTo(camp) <= 1800 &&
			(!order.safeFarmPath || order.safeFarmPath(camp.position, 45))) {
		rallyPlan = { key: rallyKey, campId: camp.id };
		rallyFarmedKey = rallyKey;
	}
	const rallyFarm = !!(rallyPlan && camp && camp.id === rallyPlan.campId && camp.hp > 0 && !epic && !threatened && !rallyContact && gapTo(camp) <= 2100 &&
		dist(camp.position, order.preEpicRally) <= 1400);
	if (!rallyFarm) rallyPlan = undefined;
	// 候场补刀：目标 id 锁存 + 坑口 300/900 双档迟滞，走出小圈不再逐帧反打回坑。
	let rallyFill = rallyFillShots < 3 && rallyFillId && order.preEpicRally && rallyEta > 300 && !rallyFarm && !epic && !threatened && !defense ?
		wave.find(m => m.id === rallyFillId && m.hp > 0 && order.safeFarm(m) && gapTo(m) <= 1800 &&
			dist(m.position, order.preEpicRally) <= 1800) : undefined;
	if (!rallyFill) rallyFillId = undefined;
	if (!rallyFill && order.preEpicRally && rallyEta > 300 && !rallyFarm && !epic && !threatened && !defense && rallyNearPit && rallyFillShots < 3 && (role !== 'jungle' || !ctx.sense.monsters.some(m => m.hp > 0 && m.homeSide === order.side && m.kind !== 'scuttle' && gapTo(m) <= 1200))) {
		rallyFill = wave.filter(m => m.hp > 0 && order.safeFarm(m) && gapTo(m) <= 1200 &&
			dist(m.position, order.preEpicRally) <= 1500).sort((a, b) => a.hp - b.hp)[0];
		rallyFillId = rallyFill && rallyFill.id;
	}
	if (order.preEpicRally && !defense && !rallyContact && !rallyFarm && (!threatened || tick < rallyUntil) && !epic && !finishCamp && hp > maxHp * (epicLock ? 0.30 : 0.45) &&
			(!earlyRally || epicLock || rallyEta <= (order.preEpicTravelTicks || 0) + 400) &&
			(h.gold < 1200 || rallyEta <= 480 || epicLock || !recall.safeToRecall(ctx, order)) &&
			(order.preEpicEta === undefined || rallyEta <= 900 || rallyEta <= (order.preEpicTravelTicks || 0) + 200 || !camp || gapTo(camp) > 1800)) {
		order.reinforce = undefined;
		rallyUntil = tick + 50;
		rallyStepTick = tick;
		if (rallyFill) {
			// 不置 hold：vision/clearCamp 仍可工作，候场期间把补刀与坑侧实眼一起补上。
			const reach = range + 27, inReach = gapTo(rallyFill) <= reach;
			if (inReach && !h.attackCooldownTicks && !h.attackWindupTicks) rallyFillShots++;
			return { move: inReach ? stopMove() : walkTo(rallyFill.position),
				...(inReach && !h.attackCooldownTicks && !h.attackWindupTicks && { cast: auto(rallyFill) }),
				intentTag: '坑口候场补刀' };
		}
		order.hold = true;
		return { move: rallyDist > 140 ? walkTo(order.preEpicRally) : stopMove(), intentTag: '资源前45秒坑口集结' };
	}
	if (cutWave && gapTo(cutWave)<1850 && hp>maxHp*.2 &&
			(hp>maxHp*.45 || !visibleEnemies.some(e=>e.hp>0 && dist(e.position,cutWave.position)<=1000))) {
		const m=order.target=cutWave;
		return {move:walkTo(m.position),...(gapTo(m)<=range+27 && {cast:auto(m)}),intentTag:'截断攻城兵线'};
	}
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
	const disengageRatio = 0.215 + (range >= 350 ? 0.05 : 0) +
		(threatened && !supported && !defense && !siege ? (laneCarry && (front || alliesNear >= enemiesNear) ? 0.06 : 0.13) : 0);
	const exposure = threatened ? min(max(0, sampledHp - hp), maxHp * (laneCarry ? 0.07 : 0.16)) : 0;
	const towerDanger = tower && (tower.aggroTargetId === h.id || !order.cover && gapTo(tower) < 980);
	const execute = !towerDanger && focus && (focus.hp < focus.maxHp * 0.30 || focus.hp <= h.stats.attackDamage * 3) &&
		alliesNear >= enemiesNear && hp > maxHp * 0.14 && (supported || distanceToFocus <= range + 220);
	if (hp + potBuffer >= maxHp * (earlyLane ? 0.45 : max(0.42, disengageRatio + 0.08)) || !earlyLane && !threatened && hp + potBuffer >= maxHp * 0.35 && recall.safeToRecall(ctx, order) || execute) recallState.resetting = false;
	const keepWave = stayForWave || (lanePhase && order.waveToCollect || collectLane && wave.length) && hp >= maxHp * 0.30 &&
		!towerDanger && !enemies.some(e => gapTo(e) <= (e.attackRange || 450) + 100);
	if (!earlyLane && keepWave) recallState.resetting = false;
	// 惩戒进坑例外必须先于低血回城 return：否则 22%~35% 血区间永远走 recall，
	// 史诗阵亡时惩戒就绪却停在 550~1400（missedSmiteInPit=2）。
	const smiteDmgNow = h.smiteDamage || 490 + 28 * h.level;
	// 临死惩戒：血量<22% 时若史诗已进两倍惩戒血线且闪现可进 550 圈，仍必须进圈交惩，
	// 否则低血回城 return 会吃掉整帧（G4 11:32 小龙区阵亡未交惩，missedSmiteInPit=1）。
	const finishPull = jungleSeat && smite >= 0 && camp && epic && camp.hp > 0 &&
		camp.hp <= smiteDmgNow * 2 && gapTo(camp) > 550 && gapTo(camp) <= 950;
	const smitePull = jungleSeat && smite >= 0 && camp && epic && camp.hp > 0 && (hp > maxHp * 0.22 || finishPull) &&
		gapTo(camp) > 550 && gapTo(camp) <= 1400 && camp.hp <= smiteDmgNow * 6;
	if (!order.atShop && !execute && !smitePull && (recallState.resetting || !keepWave && hp + h.shield + potBuffer - exposure < maxHp * disengageRatio)) {
		if (!recallState.resetting && jungleSeat) jungle.abandonDragon(h, camp);
		recallState.resetting = true;
		return recall.fallBack(ctx, order, true);
	}
	if (jungleSeat && smite>=0) {
		const smiteDamage = h.smiteDamage || 490 + 28 * h.level;
		const urgentEpic = camp && epic && (pitMode === 'steal' || order.contestedPit || camp.hp <= smiteDamage * 12 ||
			['baron','elder_dragon'].includes(camp.kind) && camp.hp < camp.maxHp ||
			(ctx.sense.deadEnemies || 0) >= 1 && ['baron','elder_dragon','elemental_dragon'].includes(camp.kind));
		// peel 不再一票否决：史诗已进入惩戒斩杀线时，保排帧也必须进 550 圈，
		// 否则“惩戒就绪但距坑 550~1400”的 missedSmiteInPit 会在保排/被拽帧里重现。
		const smiteExecute = camp && camp.hp <= smiteDamage * 6;
		if (camp && epic && camp.hp > 0 && (pitMode !== 'peel' || smiteExecute || order.contestedPit) && urgentEpic && (hp > maxHp*0.22 || finishPull) &&
				gapTo(camp) > 550 && gapTo(camp) <= 1400) {
			order.obj = camp; order.smiteApproach = order.hold = true;
			const approach = { move: walkTo(camp.position), intentTag: camp.kind === 'voidgrubs' ? '进坑抢虫' : '进坑惩戒' };
			const gap = gapTo(camp);
			// 闪惩不再限定 pitMode==='steal' 且必须绕路：落点能进 550 圈、史诗已在两倍惩戒血线内就交闪。
			if (gap <= 950 && camp.hp <= 2 * smiteDamage) {
				const slot = h.summoners.findIndex(s => s.spell === 'flash' && !s.cooldownTicks);
				const p = interpolate(here, camp.position, min(1, 425 / gap));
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
	if (closeAllies >= 3 || defense || pitMode || !danger || execute ||
			jungleSeat && camp && hp >= maxHp * 0.65 && !threatened ||
			jungleSeat && hp >= maxHp * 0.55 && !enemies.some(e => gapTo(e) <= (e.attackRange || 550) + 150)) recallState.regroupUntil = 0;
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
	if (approach && recallState.spacingTarget && alliesNear < 3 &&
			!(jungleSeat && camp && hp >= maxHp * 0.65)) {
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
	// 回防不再被 threatened 一票否决：坑口有敌方视野时同样立刻回城/向泉水撤，真实打断判定仍由 safeToRecall 负责。
	if (defense && !breakGate && dist(here, fountain) > 4800) {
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
			jungleSeat && hp >= maxHp * 0.55 && !enemies.some(e => gapTo(e) <= (e.attackRange || 550) + 150) ||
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
	} else if (order.freeClose && structure && gapTo(structure) <= 3000) {
		target = structure; label = '零威胁拆门牙';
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
	const smiteRange = h.smiteRange ?? 550;
	const inRange = p => hypot(h.position.x - p.x, h.position.y - p.y) <= smiteRange;
	const canSecure = m => m.hp > 0 && m.hp <= damage && inRange(m.position);
	const monsters = ctx.sense.monsters;
	// 坑内史诗已进入斩杀线时优先返回传入的 camp，避免被同时可斩杀的小野抢位（missedSmiteInPit=2）。
	const epicCamp = camp && ['baron','elder_dragon','herald','elemental_dragon'].includes(camp.kind) && canSecure(camp) && camp;
	return epicCamp || monsters.reduce((a, m) => m.kind === 'voidgrubs' && canSecure(m) &&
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
	rallyUntil = 0;
	rallyContactUntil = rallyBreakUntil = 0; rallyStepTick = -2;
	rallyPlan = undefined; rallyFarmedKey = undefined; rallyFillId = undefined;
	rallyFillKey = undefined; rallyNearPit = false; rallyFillShots = 0;
	waveMarch = siegeCamp = gankRally = lastReinforce = undefined;
	sampledHp = 0;
	conversionStep = undefined;
	sampledTick = -20;
	jungle.reset?.();
};
