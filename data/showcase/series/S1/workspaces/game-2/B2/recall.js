const walkTo = target => ({ mode: 'path_to', target });
const stopMove = () => ({ mode: 'stop' });
const { max, min, hypot } = Math;
const spellSlot=i=>i?'SUMMONER_2':'SUMMONER_1';
const aaBolt = s => s.geometry && s.geometry.shape === 'line' && (s.geometry.width || 0) <= 18;
const {threatens,movementLocked,mobilityBlocked} = require('./teamfight');
const readyTeleport=h=>movementLocked(h) || h.silencedTicks>1 ? -1 : h.summoners.findIndex(s=>s.spell==='teleport' && !s.cooldownTicks);
const shop = require('./shop');
function epicRecallFits(h, o) {
	if (!(o.preEpicEta > 0) || !o.fountain) return false;
	const combine = shop.state.nextCombine;
	const need = combine < Infinity ? Math.max(1100, combine) : 2000;
	if (h.gold < need) return false;
	const gap = o.dist(h.position, o.fountain);
	if (gap <= 2800) return true;
	const speed = Math.max(1, h.stats.moveSpeed / 10);
	const channel = h.baronBuffTicksRemaining > 0 ? 80 : 160;
	return Math.ceil(gap / speed) * 2 + channel + 80 < o.preEpicEta + 160;
}
const preEpicShopBan = (h, o) => o.role === 'jungle' && o.preEpicEta > 0 && o.preEpicEta <= 600 && !o.defense && !o.criticalBase && h.hp >= h.maxHp * 0.28 && !epicRecallFits(h, o);
const state = { resetting: false, regroupUntil: 0, leavingShop: false, shopCooldownUntil: 0, spacingTarget: undefined };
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
	if (movementLocked(h) || preEpicShopBan(h, o) || o.freeSiege) return false;
	const left = h.recallTicksRemaining;
	if (!left && (o.nearFountain || tick < retryRecallAt || o.threatened || o.knownTurrets?.some(t => gapTo(t) <= 870))) return false;
	if (o.tower && (o.tower.aggroTargetId === h.id || !o.cover && gapTo(o.tower) <= 850)) return false;
	function canInterrupt(e) {
		if (!e.hp) return false;
		const gap = gapTo(e), v = e.velocity;
		if (left) return gap < 750 && (left > 12 || gap <= (e.attackRange || 450) + 43 + hypot(v.x, v.y) * left);
		const closing = -((e.position.x - pos.x) * v.x + (e.position.y - pos.y) * v.y) / max(1, gap);
		const castThreat = (e.observedCasts || []).some(c => tick - c.tick <= 6 && c.slot !== 'AA');
		return gap <= (e.attackRange || 450) + 80 || gap <= max(650, (e.attackRange || 450) + 180) && (closing > 8 || castThreat) || closing > 0 && gap <= min(1600, (e.attackRange || 450) + closing * (h.baronBuffTicksRemaining>0?80:160));
	}
	if (sense.activeSkillshots.some(s => !aaBolt(s) && threatens(s, o.side, pos, min(left || 12, 12))) || sense.visibleEnemies.some(canInterrupt)) return false;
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
		if (!state.spacingTarget && !state.regroupUntil) state.regroupUntil = ctx.tick + (order.lanePhase && order.role !== 'support' ? 48 : 100);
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
	if (low && ctx.tick < retryRecallAt && !enemies.some(e => gapTo(e) <= 900)) {
		order.hold = true;
		return { move: order.atShop ? stopMove() : walkTo(fountain), intentTag: '脱战补给' };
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
		const spell = h.summoners.findIndex(s => !s.cooldownTicks && (s.spell==='exhaust' || s.spell==='flash' && !movementLocked(h) && !(h.silencedTicks>1)));
		if (!action.instantCast && spell >= 0) {
			if (h.summoners[spell].spell === 'flash') {
				let landing, best = -Infinity;
				const near = ctx.sense.visibleEnemies.filter(e => e.hp > 0);
				for (let i = 0; i < 16; i++) {
					const a = i * Math.PI / 8;
					const p = {x: Math.round(here.x + Math.cos(a) * 400), y: Math.round(here.y + Math.sin(a) * 400)};
					if (p.x < 0 || p.y < 0 || p.x > 16000 || p.y > 16000 || !ctx.nav.isWalkable(p) || !order.safeLanding?.(p)) continue;
					const clear = near.reduce((s, e) => s + dist(p, e.position), 0);
					const score = clear + (dist(here, target) - dist(p, target)) * 3;
					if (score > best) { best = score; landing = p; }
				}
				if (landing) action.instantCast = {slot: spellSlot(spell), targetPos: landing};
			} else action.cast = {slot: spellSlot(spell), targetUnitId: enemy.id};
		}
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
	const safe = p => !ctx.sense.activeSkillshots.some(s => !aaBolt(s) && threatens(s, order.side, p, 12));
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
	if (order.atShop) return hp<maxHp*0.72 || lowMana && !order.threatened;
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
		retryRecallAt = tick < 16800 && h.hp >= h.maxHp*0.25 ? tick+(order.role==='jungle' ? 120 : 300) : tick+120;
		state.lastRecallInterrupt={tick:tick,reason:cancelReason || (h.hp<channelHp?'damage':'channel_ended')};
		if (!order.threatened && !order.waveCrashed) state.resetting = false;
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
		const shot = sense.activeSkillshots.find(s => !aaBolt(s) && threatens(s, order.side, here, 12));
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
	const jungleLoose = order.role==='jungle' && !threatened && !Object.values(sense.lastSeenEnemies||{}).some(e => e.elapsedTicks < 80);
	if (tick<retryRecallAt && retreat && !nearFountain && !jungleLoose) {
		const tower=retreat, back=fountain, gap=dist(back,tower)||1;
		const behind=interpolate(tower,back,350/gap);
		const shelter=[behind,...[-300,300].map(x=>({x:behind.x+x,y:behind.y}))].find(p=>nav.isBrush(p) && nav.isWalkable(p)) || behind;
		if (dist(here,shelter)>100) {
			order.hold=order.laneDisengage=true;
			return {move:walkTo(shelter),intentTag:'脱战补给'};
		}
	}
	if (!h.hp || !nearFountain && dist(here, fountain) > 3400) state.leavingShop = false;
	if (state.shopCooldownUntil > tick && h.hp >= h.maxHp * 0.55) state.leavingShop = true;
	if (h.lolRules && h.hp && nearFountain && !preEpicShopBan(h, order)) {
		shop.observeShop(h);
		if (!atShop) {
			const cooled = state.shopCooldownUntil > tick && h.hp >= h.maxHp*0.55 && (h.resourceType==='none' || (h.resourceType!=='mana' && h.resourceType!=='energy') || (h.resource ?? h.mana) >= h.maxMana*0.55);
			const needsSupplies = needsFountainRegen(h, order, ctx) && !cooled;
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
	state.shopCooldownUntil = ctx.tick + 240;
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
	if (order.nearFountain) return;
	const h = ctx.self, here = h.position, dist = order.dist, range = h.stats.attackRange;
	if (preEpicShopBan(h, order) || order.freeSiege) return;
	const { hp, maxHp } = h, gapTo = unit => dist(here, unit.position);
	if ((order.baseOpen && (order.siege || dist(here, order.anchor) <= 3800) || dist(here, order.fountain) >= 13200) && h.hp >= h.maxHp * 0.28) return;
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
	const recallFloor = jungleSeat ? 0.34 : order.laneDuty ? 0.28 : lanePhase ?
		hasLanePotion ? 0.20 : gold < 950 && waveNear(1650) ? 0.23 : 0.32 : 0.55;
	const ready = order.resetAfterWave && canBuy && !order.baseOpen && !waveNear(1200) || homeUpgrade || (!convert || needsItems) && (canBuy || !stayForWave && hp < maxHp * recallFloor);
	const pitBusy = order.contestedPit || order.clearingCamp || order.epic && camp && camp.hp > 0 && gapTo(camp) < 1600;
	if (ready && !atShop && !activePit && !pitBusy && !(jungleSeat && order.reinforce) && !pitRally && !(order.prepPit && !epicRecallFits(h, order) && hp >= maxHp * (jungleSeat ? 0.40 : 0.55)) && !threatened && !defense &&
			!(order.firstClear && hp >= maxHp * 0.45) && (!order.siege || needsItems) && !(order.epic && camp && camp.hp > 0 && gapTo(camp) < 1100) &&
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
	state.shopCooldownUntil = 0;
	state.spacingTarget = undefined;
	state.waitSample = undefined;
}
module.exports = {
	state, walkTo, stopMove, interpolate, defensiveAuto,
	waitingUnderFire,
	safeToRecall,
	retryUntil: () => retryRecallAt,
	fallBack,
	fountainShelter,
	needsFountainRegen,
	maintainChannel,
	handleInterruptedOrFountain,
	handleAtShop,
	postWaveRecall,
	epicRecallFits,
	reset,
};
