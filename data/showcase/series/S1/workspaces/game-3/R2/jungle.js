const {max, min} = Math;
const revisit = new Map();
const clearedHome = new Set();
const spawns = { elemental_dragon:6000, voidgrubs:9600, herald:18000, baron:24000, scuttle:3000 };
const pit = { elemental_dragon:'dragon', elder_dragon:'dragon', voidgrubs:'baron', herald:'baron', baron:'baron' };
const homes=Object.fromEntries([["blue-blue_buff",3800,7600],["blue-red_buff",7550,3750],["blue-gromp",2500,8550],["blue-wolves",4100,6050],["blue-raptors",6550,4550],["blue-krugs",8950,2450],["red-blue_buff",12200,8400],["red-red_buff",8450,12250],["red-gromp",13500,7450],["red-wolves",11900,9950],["red-raptors",9450,11450],["red-krugs",7050,13550],["voidgrub-1",4105,12260],["voidgrub-2",4395,12260],["voidgrub-3",4250,12495]].map(([id,x,y])=>[id,{x,y}]));
const pitCenters = {"dragon":{"x":11750,"y":3650},"baron":{"x":4250,"y":12350}};
const home = m => m.kind === 'scuttle' ? m.position : homes[m.id] || pitCenters[pit[m.kind]] || m.position;
let soloDragon, failedDragon;
let lastInvade, previousCs, scoutSide, scoutUntil, rallyUntil = 0, rallyHold, bestLock;
const epicHp = new Map(); let exitLock;
const groveReadyAt = new Map();
// 队规2 唯一入河门槛（与 lane-safety 同源 REJECT）：入口活深眼 + 敌打野位置已知 +
// 自身 HP/MP 与未消费金币不在 REJECT。四项缺一，入侵/反蹲自动降级为清自家营地。
function riverOk(ctx, order, point) {
	const h = ctx.self, sense = ctx.sense, d = order.dist;
	if (!point || h.hp < h.maxHp * 0.55) return false;
	if (h.resourceType === 'mana' && h.mana < h.maxMana * 0.25) return false;
	if (h.gold >= 1200 && !ctx.comms.activeContract) return false;
	const row = (sense.enemyScoreboard || []).find(r => r.seatId[1] === '2');
	const seen = row && sense.lastSeenEnemies?.[row.seatId];
	const known = sense.visibleEnemies.some(e => e.hp > 0 && e.seatId === row?.seatId) ||
		seen && seen.elapsedTicks <= 240 && d(seen.position, point) > 1800;
	if (!known) return false;
	return (sense.wards || []).some(w => w.side === order.side &&
		Math.abs(w.position.x + w.position.y - 16000) <= 2000 && d(w.position, point) <= 2200);
}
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
	// 史诗阵亡（含三虫取满）后 3 秒退坑锁：只锁同一坑，重进需已锁契约 + 坑侧活眼达标。
	// 只在 hp 明确为 0 时触发，迷雾 hp=null 不算击杀，避免掉视野就误锁。
	if (exitLock && (t >= exitLock.until || order.contestedPit)) exitLock = undefined;
	for (const m of monsters) {
		if (!pit[m.kind]) continue;
		const was = epicHp.get(m.id);
		if (was > 0 && m.hp === 0 && dist(h.position, home(m)) <= 1400) exitLock = { until: t + 60, center: home(m) };
		epicHp.set(m.id, m.hp);
	}
	if (t >= 600 && t < 6000 && jungler) {
		for (const m of monsters) if (m.homeSide === side && m.hp === 0) clearedHome.add(m.id);
	}
	order.firstClear = jungler && t < 6000 && clearedHome.size < 6;
	const plan=book?.jungleOpeningPlan, trade=book?.earlyObjectiveTrade;
	const strong=book?.strongSide, weak=book?.weakSide, objFocus=book?.objectiveFocus;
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
		else if (laner && (pushed || plan==='cover_weak_side_dive') && seen && dist(seen.position,laner.position)<2400 && gapTo(laner)<3600 &&
				(!pushed || riverOk(ctx,order,laner.position)))
			order.countergank=laner.position;
	}
	// 大龙/远古龙节点落位：刷新前 900tick(45s) 或已刷新而我方无人在坑时，提前走到坑口 1150 码（男爵 955 攻击圈外）。
	// 兵线已打到己方高地时不生成坑口集结（与 macro.js baseUnderSiege 同判据），并清掉锁存的集结记忆。
	const baseUnderSiege = ctx.sense.minions.some(m => m.hp && m.side !== side && m.targetId?.startsWith(side+'-') &&
		/-(crystal|inhibitor|nexus)$|-gate-/.test(m.targetId));
	if (order.defense || order.criticalBase || baseUnderSiege) rallyHold = undefined;
	if (jungler && h.hp > h.maxHp*0.45 && !order.defense && !order.criticalBase && !baseUnderSiege) {
		// 根因：集结点每 tick 重新计算，视野里闪过一个 1300 内的敌人就跳过 assignment，
		// base.js 只在 preEpicRally 存在时才做迟滞，于是立刻改走远端营地 → 掉视野又折返。
		// 现在把已发出的集结锁进记忆（按史诗 id），只有真正接触/危险才解除，并附 120tick 冷却。
		const nearFoes = visibleEnemies.filter(e => e.hp > 0 && dist(e.position,h.position) <= 1300);
		// 与 base.js 同判据：只有进入真实威胁圈或 1050 内两人合围才算接触，
		// 1300 统计边界上的可见敌人抖动不再解除已锁定的集结记忆。
		const contact = nearFoes.some(e => dist(e.position,h.position) <= max(720,(e.attackRange || 550)+180)) ||
			nearFoes.filter(e => dist(e.position,h.position) <= 1050).length >= 2;
		let hold = rallyHold;
		rallyHold = undefined;
		if (hold && (contact || t >= hold.until)) { hold = undefined; rallyUntil = t+120; }
		for (const m of monsters) {
			if (m.kind !== 'baron' && m.kind !== 'elder_dragon') continue;
			const pub = sense.public?.epics?.find(ep => ep.kind === m.kind);
			if (pub?.status === 'retired') continue;
			const eta = pub?.respawnTick !== undefined ? pub.respawnTick-t : Infinity;
			const alive = m.hp > 0 || pub?.status === 'alive';
			if (!(alive || eta >= 0 && eta <= 900)) continue;
			const center = home(m), gap = dist(h.position,center);
			if (gap <= 1150) { rallyUntil = t+600; continue; }
			if (hold && hold.id === m.id) {
				if (dist(h.position,hold.point) <= 140) { rallyUntil = t+600; continue; }
				rallyHold = hold; order.preEpicRally = hold.point; break;
			}
			if (t < rallyUntil || gap > 9000) continue;
			if (alive && teammates.some(a => a.hp > 0 && dist(a.position,center) <= 1400)) continue;
			if (nearFoes.length) continue;
			const back = order.retreat || order.fountain, d0 = dist(center,back) || 1;
			const rally = {x:Math.round(center.x+(back.x-center.x)*1150/d0),y:Math.round(center.y+(back.y-center.y)*1150/d0)};
			if (dist(h.position,rally) <= 140) { rallyUntil = t+600; continue; }
			rallyHold = {id:m.id,point:rally,until:t+900};
			order.preEpicRally = rally;
			break;
		}
	}
	const weakest = monsters.reduce((a,m) => m.kind === 'voidgrubs' && m.hp > 0 &&
		(!a || m.hp < a.hp || m.hp === a.hp && m.id < a.id) ? m : a, undefined);
	const grubCall = request?.targetId && monsters.some(m => m.id === request.targetId && m.kind === 'voidgrubs');
	for (const m of monsters) {
		const {kind,position,homeSide,hp,maxHp}=m, objective=pit[kind], d=gapTo(m), atHome=homeSide===side;
		if (objective && exitLock && dist(exitLock.center,home(m)) <= 200 && !(request && order.preEpicVisionReady)) continue;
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
		// 增益必须变成建筑：男爵/先锋增益或手持先锋之眼时，远端营地不再分流
		// （G2 我方拿满 4 史诗、敌方 0，却只拆 2 座建筑而丢 13 座）。
		if (!objective && jungler && !order.defense && !order.criticalBase &&
			(h.baronBuffTicksRemaining > 0 || sense.alliedSiegeBuff || h.heraldEye) &&
			d > h.stats.attackRange + 200 && dist(position, order.anchor) > 1500) continue;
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
			// S16 真实重生：小野 2:15 / buff 5:00 / 河蟹 2:30，避免提前到空营地干等。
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
			else if (pubEpic.status === 'not_spawned') continue;
		} else if (campIntel) {
			if (campIntel.state === 'respawning') revisit.set(m.id, campIntel.respawnTick);
			else if ((revisit.get(m.id) || 0) <= t) revisit.delete(m.id);
		}
		if (kind === 'voidgrubs' && (t >= 17900 ||
				(t >= 17700 && !(hp > 0)) || weakest && m.id !== weakest.id ||
				(voidgrubs?.blue || 0) + (voidgrubs?.red || 0) >= 3)) continue;
		if (kind === 'herald' && t >= 24000 || kind === 'elder_dragon' && hp == null && !revisit.has(m.id)) continue;
		const spawn = spawns[kind] || 600;
		const arrival = (!objective && atHome ? Math.max(60,Math.min(270,d*10/h.stats.moveSpeed+25)) : 60);
		if (!(hp > 0) && Math.max(spawn,revisit.get(m.id) || 0) > t + arrival) continue;
		if (hp === 0 && !objective && t >= spawn && (!atHome || m.respawnTicksRemaining == null)) continue;
		const invited = objective && request && (request.targetId ? request.targetId === m.id || grubCall && kind === 'voidgrubs' :
			objective === 'dragon' ? request.intent === 'CONTEST_DRAGON' : request.intent === 'START_BARON');
		const major=kind==='baron' || kind==='elder_dragon';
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
		const majorUrgent = major && t >= 24000 && ((sense.deadEnemies || 0) >= 1 || hp > 0 && hp < maxHp);
		if (h.lolRules && jungler && !invited && !majorUrgent && (kind === 'baron' || kind === 'elder_dragon' || kind === 'herald') &&
				(hp == null || hp > maxHp*0.65) && !teammates.some(a => a.hp > a.maxHp*0.35 && nearby(a,2000))) continue;
		const rotate = active && (invited || takeover || pitInvitation === m.id) && (jungler || d <= 4000);
		const baseThreat = order.defense?.position && dist(order.defense.position,order.fountain) <= 3000;
		if (baseThreat && objective && !(major && hp > 0 && hp <= (h.smiteDamage || 0)) && pitGap > 1100) continue;
		if ((siege && !carryCamp || baseOpen && t >= 16800) && !majorUrgent && !invited && !rotate && !takeover &&
			!(jungler && major && order.preEpicRally) && !(jungler && !objective && d<=1450 && hp>0 && (!order.structureCover || d<=800) && !pushContractTarget && !threatened) && !(objective && d <= 1100 && hp > 0)) continue;
		if (!jungler && !carryCamp) {
			if (!invited && !takeover && pitInvitation !== m.id) {
				if (d > 4000) continue;
				if (!alliedJungle()) continue;
			}
		} else if (!objective && jungler && (!atHome && kind !== 'scuttle' && !((hp > 0 || hp == null && m.id===lastInvade) && d <= invadeRange && !threatened && !order.firstClear &&
			!visibleEnemies.some(e => e.hp > 0 && nearby(e,1050)) && reachableInvade(ctx,m,dist,invadeRange) &&
			(t >= 16800 || riverOk(ctx,order,position))))) continue;
		const clearing = !objective && fighting && d <= h.stats.attackRange + 180;
		const firstRotation = h.lolRules && t < 6000 && atHome && !clearedHome.has(m.id);
		const readyAt = groveReadyAt.get(m.id);
		const respawn=hp>0 ? 0 : max(0,(revisit.get(m.id)||0)-t);
		const friends=objective && teammates.some(a=>a.hp>a.maxHp*0.35 && nearby(a,1400));
		const engaged=objective && (active || visibleEnemies.some(e=>e.hp>0 && nearby(e,1300)));
		const wait = readyAt > t ? Math.min(readyAt-t,h.summoners.find(s => s.spell === 'smite')?.cooldownTicks ?? Infinity) : 0;
		let weight = Math.max(d,Math.max(respawn,wait)*h.stats.moveSpeed/10) - (firstRotation && plan && flank(position)===(clearedHome.size<3 && plan==='full_clear_to_strong_side'?weak:strong)?1450:0) - (homeSide && !atHome && scoutUntil>t && scoutSide!==flank(position)?2400:0) - (firstRotation ? 2600 : 0) - (objective && objFocus === 'dragon_soul_first' && kind.endsWith('dragon') ? 1200 : objective && objFocus === 'herald_plates_first' && (kind === 'herald' || kind === 'voidgrubs') ? 1200 : 0) - (clearing ? 1000 : 0) - (invited ? 20000 : objective ? (engaged || friends ? kind==="baron" && friends ? 18500 : 16000 : hp>0 ? (jungler && kind.endsWith('dragon') && (fighting || order.soulPoint || objFocus === 'dragon_soul_first') ? 18000 : 2400) : 750) : kind.endsWith('buff') ? 400 : 0);
		// best camp 锁存 + attackRange+220 迟滞：两营评分接近/站在攻击边界时不再逐帧翻转
		// （G1 tick13061、G2 tick57215、G3 tick25249 各 40 次两帧位置反向）。首轮清野与史诗/契约优先级不受影响。
		if (!objective && !order.firstClear && bestLock === m.id && hp > 0 && d <= h.stats.attackRange + 220) weight -= 1500;
		if (weight < score) { best = m; score = weight; }
	}
	bestLock = best && !pit[best.kind] && best.hp > 0 ? best.id : undefined;
	if (!best && jungler && t < 600)
		best = (plan && monsters.find(m=>m.kind.endsWith('buff') && m.homeSide===side && flank(m.position)===(plan==='full_clear_to_strong_side'?weak:strong))) || monsters.find(m => m.kind === 'blue_buff' && m.homeSide === side);
	order.epic = best && pit[best.kind];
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
		// S16.3 五席同源坑道账单：pitMode/focus 优先由 inspectPit 统一给出（以坑心+全队视野为基准），
		// 本地 threats 只作 fallback，杜绝“我在 burn 队友在 peel”的坑内分裂（G4 34:55）。
		const inspectPit = require('@arena/sdk/tower-safety').inspectPit;
		const pitBook = inspectPit ? inspectPit(ctx,best) : undefined;
		if (steal) order.pitMode = 'steal';
		else if (pitBook?.active) {
			if (pitBook.shouldTurnAndFight && !pitBook.inCommitFinishWindow) {
				order.pitMode = 'peel'; order.contestedPit = true;
				const focusFoe = visibleEnemies.find(e => e.hp > 0 && e.id === pitBook.primaryFocusId);
				if (focusFoe) order.focus = focusFoe;
			} else if (pitBook.inCommitFinishWindow ||
					['COMMIT_FINISH','UNCONTESTED_BURN','BURN_WITH_ZONER'].includes(pitBook.recommendedTeamState))
				order.pitMode = 'burn';
		}
		if (!order.pitMode && local && (best.hp < best.maxHp || threats.length)) {
			if (low && allies.length+1 >= close) order.pitMode = 'burn';
			else if (threats.length && (enemyClear || threats.length >= 2 || threats.length >= allies.length+1 || close && !allies.length)) {
				order.pitMode = 'peel'; order.contestedPit = true;
				const priority = e => (e.seatId?.[1] === '2' ? -100000 : 0) + e.hp + (e.shield || 0);
				order.focus = threats.reduce((a,e) => priority(e) < priority(a) ? e : a);
			} else order.pitMode = 'burn';
		}
	}
	lastInvade=best && !pit[best.kind] && best.homeSide !== side ? best.id : undefined;
	return best;
};
// 退坑锁只给出安全入口向量：真实威胁/接团/回防由调用方先行让位，不覆盖 inspectPit 的 peel。
module.exports.exitLock = (ctx, order) => {
	if (!exitLock || order.contestedPit || order.defense || order.criticalBase) return undefined;
	const h = ctx.self, center = exitLock.center;
	if (order.dist(h.position, center) > 1150) return undefined;
	const back = order.retreat || order.fountain, d0 = order.dist(center, back) || 1;
	const p = {x:Math.round(center.x+(back.x-center.x)*1250/d0), y:Math.round(center.y+(back.y-center.y)*1250/d0)};
	return ctx.nav.isWalkable(p) && order.safeLanding?.(p) !== false ? p : undefined;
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
module.exports.reset = () => { revisit.clear(); clearedHome.clear(); groveReadyAt.clear(); epicHp.clear(); exitLock=undefined; previousCs=scoutSide=scoutUntil=soloDragon=failedDragon=lastInvade=undefined; rallyUntil=0; rallyHold=undefined; bestLock=undefined; };
