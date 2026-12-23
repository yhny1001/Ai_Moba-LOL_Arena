const walkTo = target => ({ mode: 'path_to', target });
const stopMove = () => ({ mode: 'stop' });
const { max, min, hypot } = Math;
const spellSlot=i=>i?'SUMMONER_2':'SUMMONER_1';
// Enemy basic-attack / minion bolts are thin lines; they must not count as dodgeable skillshots.
const isRealSkillshot = s => !(s.geometry && s.geometry.shape === 'line' && (s.geometry.width || 0) <= 18);
// No non-emergency shopping recall in the last ~35s before an epic spawns (unless defending base).
const epicHold = (o,h) => o.preEpicEta !== undefined && o.preEpicEta <= 700 && !o.defense && h.hp >= h.maxHp * 0.30;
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
	if (!left && (o.nearFountain || tick < retryRecallAt || o.threatened || epicHold(o, h) || o.knownTurrets?.some(t => gapTo(t) <= 870))) return false;
	if (o.tower && (o.tower.aggroTargetId === h.id || !o.cover && gapTo(o.tower) <= 850)) return false;
	function canInterrupt(e) {
		if (!e.hp) return false;
		const gap = gapTo(e), v = e.velocity;
		if (left) return gap < 750 && (left > 12 || gap <= (e.attackRange || 450) + 43 + hypot(v.x, v.y) * left);
		const closing = -((e.position.x - pos.x) * v.x + (e.position.y - pos.y) * v.y) / max(1, gap);
		return gap <= 1350 || closing > 0 && gap <= min(2400, (e.attackRange || 450) + closing * (h.baronBuffTicksRemaining>0?80:160));
	}
	if (sense.activeSkillshots.some(s => isRealSkillshot(s) &&
			threatens(s, o.side, pos, min(left || 12, 12))) || sense.visibleEnemies.some(canInterrupt)) return false;
	if (left) return left <= 2 || !sense.minions.some(m => m.hp && m.side !== o.side && m.targetId === h.id && gapTo(m) <= 650 && h.shield < (m.kind === 'siege' || m.kind === 'super' ? 40 : 20));
	return !sense.companions?.some(p => p.side !== o.side && p.kind === 'pet' && gapTo(p) <= 650) &&
		!sense.minions.some(m => m.hp && m.side !== o.side && (m.targetId === h.id && gapTo(m) <= 650 || !m.targetId && gapTo(m) <= 550)) &&
		!sense.monsters.some(m => m.hp > 0 && m.hp < m.maxHp && gapTo(m) <= (m.kind === 'baron' ? 955 : 650)) &&
		!Object.values(sense.lastSeenEnemies).some(e => e.elapsedTicks < 60 && gapTo(e) <= 900);
}
function waitingUnderFire(ctx) {
	const last=state.waitSample, tick=ctx.tick, hp=ctx.self.hp;
	if (last?.tick===tick) return tick<last.until;
	const until=last?.tick===tick-1 ? (hp<last.hp ? tick+35 : last.until) : 0;
	state.waitSample={tick,hp,until};
	return tick<until;
}
function fallBack(ctx, order, low) {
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
		if (!state.spacingTarget && !state.regroupUntil) state.regroupUntil = ctx.tick + (order.lanePhase && order.role !== 'support' ? 24 : 60);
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
		const blocked = movementLocked(h) || h.silencedTicks > 1 || h.grounded;
		const flash = !action.instantCast && !blocked ? h.summoners.findIndex(s => s.spell === 'flash' && !s.cooldownTicks) : -1;
		if (flash >= 0 && (h.hp < h.maxHp * 0.30 || gapTo(enemy) <= (enemy.attackRange || 450) + 60)) {
			const clear = p => enemies.reduce((m, e) => e.hp > 0 ? min(m, dist(e.position, p) - (e.attackRange || 450)) : m, Infinity);
			const now = clear(here), toGoal = dist(here, target);
			let land, best = -Infinity;
			for (let i = 0; i < 16; i++) {
				const a = i * Math.PI / 8, p = { x: Math.round(here.x + 400 * Math.cos(a)), y: Math.round(here.y + 400 * Math.sin(a)) };
				if (p.x < 0 || p.y < 0 || p.x > 16000 || p.y > 16000 || !ctx.nav.isWalkable(p) || order.safeLanding && !order.safeLanding(p) ||
						ctx.sense.activeSkillshots.some(s => isRealSkillshot(s) && threatens(s, order.side, p, 8))) continue;
				const c = clear(p);
				if (c <= now + 150) continue;
				const score = min(c, 900) + (toGoal - dist(p, target)) * 0.6;
				if (score > best) { best = score; land = p; }
			}
			if (land) action.instantCast = { slot: spellSlot(flash), targetPos: land };
		}
		const ex = !action.instantCast ? h.summoners.findIndex(s => s.spell === 'exhaust' && !s.cooldownTicks) : -1;
		if (ex >= 0) action.instantCast = { slot: spellSlot(ex), targetUnitId: enemy.id };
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
	const safe = p => !ctx.sense.activeSkillshots.some(s => isRealSkillshot(s) && threatens(s, order.side, p, 12));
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
	const refuge = places.slice(1).map(p => ({ x: here.x + (p.x - x) * 3, y: here.y + (p.y - y) * 3 }));
	return refuge.filter(safeStep).sort((a, b) => dist(a, fountain) - dist(b, fountain))[0];
}
function needsFountainRegen(h, order, ctx) {
	const {hp,maxHp,mana,resourceType}=h, injured=hp<maxHp*.85;
	const lowMana=(!resourceType || ['mana','energy'].includes(resourceType)) && mana<h.maxMana*.55;
	const pitCall=['START_BARON','CONTEST_DRAGON'].includes(order.request?.intent) ||
		ctx.sense.monsters.some(m=>['baron','elder_dragon'].includes(m.kind) && m.hp>0 && m.hp<m.maxHp);
	if (order.atShop) return pitCall ? hp<maxHp*.5 : injured || lowMana && !order.threatened;
	if (pitCall && !order.defense) return hp<maxHp*.35;
	if (state.leavingShop) return hp<maxHp*.30 || lowMana && mana<h.maxMana*.10;
	if (lowMana && mana > 0 && order.defense && !injured) {
		const rotation = ['Q', 'W', 'E', 'R'].reduce((sum, k) => sum + (ctx.myHeroSpec[k].manaCostByRank[h.skills[k].rank - 1] || 0), 0);
		if (mana >= rotation) return false;
	}
	return order.threatened ? hp<maxHp*.35 : hp<maxHp*.6 || lowMana && mana<h.maxMana*.3;
}
function maintainChannel(ctx, order) {
	const {self:h,tick}=ctx, left=h.recallTicksRemaining;
	if (left) {
		recallAttempt=tick; channelHp=h.hp; cancelReason=undefined;
	}
	else if ((recallAttempt === tick - 1 || order.lastRecallRequest === tick - 1) && !order.atShop && h.hp) {
		retryRecallAt=tick+(tick<16800 && h.hp>=h.maxHp*0.45 ? 300 : 120);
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
		const shot = sense.activeSkillshots.find(s => isRealSkillshot(s) && threatens(s, order.side, here, 12));
		cancelReason=shot?'dodge_skillshot':'retreat';
		if (shot) {
			const g = shot.geometry, v = shot.velocity.x || shot.velocity.y ? shot.velocity : g.direction;
			const center = g.center || g.origin || shot.position;
			const dir = g.shape === 'line' ? { x: -v.y, y: v.x } : { x: here.x - center.x, y: here.y - center.y };
			return { move: { mode: 'step_dir', dir: dir.x || dir.y ? dir : { x: 1, y: 0 } }, intentTag: '躲避技能' };
		}
		const back = retreat && dist(here, fountain) > dist(retreat, fountain) + 120 ? retreat : fountain;
		if (h.hp > h.maxHp * 0.3 && !sense.visibleEnemies.some(e => e.hp > 0 && dist(here, e.position) <= 1100)) return {};
		return { move: walkTo(back), intentTag: '脱战补给' };
	}
	if (order.tpAnchor && call && ['GANK','DIVE_TOWER','START_BARON','CONTEST_DRAGON','WOMBO_ENGAGE','CROSS_MAP_SYNC'].includes(call.intent) &&
			h.hp>h.maxHp*.5 && !threatened && !h.teleportTicksRemaining && dist(here,call.rallyPos)>3000) {
		order.hold=true;
		return {cast:{slot:spellSlot(order.tpSlot),targetUnitId:order.tpAnchor.unitId},intentTag:'传送支援'};
	}
	const cut=state.lastRecallInterrupt;
	const shelterNeeded=h.hp<h.maxHp*0.40 || cut?.reason==='damage' && tick-cut.tick<=300 && sense.visibleEnemies.some(e=>e.hp>0 && dist(here,e.position)<=1300);
	if (tick<retryRecallAt && retreat && shelterNeeded) {
		const tower=retreat, back=fountain, gap=dist(back,tower)||1;
		const behind=interpolate(tower,back,350/gap);
		const shelter=[behind,...[-300,300].map(x=>({x:behind.x+x,y:behind.y}))].find(p=>nav.isBrush(p) && nav.isWalkable(p)) || behind;
		if (dist(here,shelter)>100) {
			order.hold=order.laneDisengage=true;
			return {move:walkTo(shelter),intentTag:'脱战补给'};
		}
	}
	if (!h.hp || !nearFountain && dist(here, fountain) > 1400) state.leavingShop = false;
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
function postWaveRecall(ctx, order, camp, jungleSeat, stayForWave, hasLanePotion, pitRally) {
	if (order.nearFountain || order.freeWindow || order.deathAdvantage >= 2 && ctx.self.hp >= ctx.self.maxHp * 0.35 && !order.resetAfterWave) return;
	const h = ctx.self, here = h.position, dist = order.dist, range = h.stats.attackRange;
	const { hp, maxHp } = h, gapTo = unit => dist(here, unit.position);
	if ((order.baseOpen && (order.siege || dist(here, order.anchor) <= 3800) || dist(here, order.fountain) >= 13200) && h.hp >= h.maxHp * 0.28) return;
	const { lanePhase, wave, atShop, activePit, convert, defense, threatened, structure } = order;
	const healthy = lanePhase && hp >= maxHp * 0.65, crashed = order.waveCrashed && !order.waveToCollect;
	const budget = (low, high) => max(low, min(shop.state.nextCombine, high));
	const gold = h.gold, threshold = order.siege && crashed && !order.structureCover ? budget(1600, 2000) :
		order.laneDuty && !crashed ? budget(2200, 2800) :
		healthy ? (crashed ? budget(1600, 1950) : budget(2400, 2800)) :
		lanePhase && !crashed && hp >= maxHp * 0.40 ? budget(2200, 2800) : budget(lanePhase ? 1450 : 1600, 2200);
	const slots = h.inventory.filter(Boolean).length;
	const bankEmergency = (order.waveCrashed && !wave.some(m => gapTo(m) <= 1800) || hp < maxHp * 0.35 || !lanePhase) && gold >= 2200 && gold >= (shop.state.nextCombine || 0) && !threatened && !defense && !pitRally && !activePit && !(order.epic && camp && camp.hp > 0 && gapTo(camp) < 1100);
	const canBuy = !state.leavingShop && !activePit && !shop.state.fullyBuilt && (bankEmergency || gold >= threshold) && (bankEmergency || !stayForWave || gold >= 2200) && (h.inventory.includes(null) || shop.purchase(ctx, order));
	const homeUpgrade = !state.leavingShop && (!lanePhase || canBuy) && !shop.state.fullyBuilt && gold >= 1200 && dist(here, order.fountain) <= 3200 && h.inventory.length - slots >= 2 && shop.purchase(ctx, order);
	const needsItems = ctx.tick >= 18000 && canBuy && slots <= 4 && (!structure || gapTo(structure) > 1800 || structure.kind === 'turret' && !order.structureCover);
	const waveNear = radius => wave.some(m => gapTo(m) <= radius);
	const recentRecall = lanePhase && order.lastRecallRequest != null && ctx.tick < order.lastRecallRequest + (ctx.tick < 16800 ? 1800 : 900) && hp >= maxHp * 0.35;
	const ready = order.resetAfterWave && canBuy && !order.baseOpen && !waveNear(1200) || homeUpgrade || bankEmergency && safeToRecall(ctx, order) || (!convert || needsItems) && (canBuy && (crashed || !waveNear(1800) || !lanePhase) || !stayForWave && hp < maxHp * (order.laneDuty ? 0.28 : lanePhase ?
		hasLanePotion ? 0.20 : gold < 950 && waveNear(1650) ? 0.23 : 0.32 : 0.55));
	if (ready && !recentRecall && !epicHold(order, h) && !atShop && !activePit && !order.clearingCamp && !(jungleSeat && order.reinforce) && !pitRally && !threatened && !defense &&
			!(order.firstClear && hp >= maxHp * 0.45) && (!order.siege || needsItems || gold >= 2200 && !threatened && !order.structureCover && crashed) && !(order.epic && camp.hp > 0 && gapTo(camp) < 1100) &&
			!(!bankEmergency && hp >= maxHp * 0.55 && (order.waveState === 'FAST_CRASH' && order.enemyWaveCount || !lanePhase && gold < max(1800, shop.state.nextCombine) && waveNear(1600))) &&
			!(!bankEmergency && hp >= maxHp * 0.30 && (order.collectLane && wave.length || lanePhase && (order.waveToCollect || waveNear(healthy ? 2400 : 1800))))) {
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
