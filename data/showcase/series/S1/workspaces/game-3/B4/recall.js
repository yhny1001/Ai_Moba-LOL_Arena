const walkTo = target => ({ mode: 'path_to', target });
const stopMove = () => ({ mode: 'stop' });
const { max, min, hypot } = Math;
const spellSlot=i=>i?'SUMMONER_2':'SUMMONER_1';
const {threatens,basicMissile,movementLocked,mobilityBlocked} = require('./teamfight');
const readyTeleport=h=>movementLocked(h) || h.silencedTicks>1 ? -1 : h.summoners.findIndex(s=>s.spell==='teleport' && !s.cooldownTicks);
const shop = require('./shop');
const state = { resetting: false, walkingToShop: false, regroupUntil: 0, leavingShop: false, supplyExitUntil: 0, spacingTarget: undefined };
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
	if (o.freeSiege || movementLocked(h)) return false;
	const left = h.recallTicksRemaining;
	if (!left && (o.nearFountain || tick < retryRecallAt || o.threatened || o.knownTurrets?.some(t => gapTo(t) <= 870))) return false;
	if (o.tower && (o.tower.aggroTargetId === h.id || !o.cover && gapTo(o.tower) <= 850)) return false;
	function canInterrupt(e) {
		if (!e.hp) return false;
		const gap = gapTo(e), v = e.velocity;
		if (left) return gap < 750 && (left > 12 || gap <= (e.attackRange || 450) + 43 + hypot(v.x, v.y) * left);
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
	if (h.stasisTicks>1) return action;
	const enemy = enemies.find(e => gapTo(e) <= 650);
	const homeWalk=dist(here,fountain)/max(1,h.stats.moveSpeed/10);
	if (order.role==='bot' && homeWalk<=(h.baronBuffTicksRemaining>0?80:160) && (!order.threatened || dist(here,fountain)<=900)) {
		if (!order.atShop) {
			state.walkingToShop=true;
			state.leavingShop=false;
			state.supplyExitUntil=0;
		}
		order.returningToShop=true;
		return {move:walkTo(fountain),intentTag:'步行回泉'};
	}
	if (safeToRecall(ctx, order)) return { move: { mode: 'recall' }, intentTag: '重整补给' };
	const active = h.inventory.find(i => i && !i.cooldownTicks &&
		['locket', 'gargoyle_plate', 'redemption', 'ghostblade'].includes(i.itemId));
	if (active) action.cast = { slot: 'ITEM_ACTIVE', targetUnitId: active.itemId, targetPos: here };
	else if (enemy) {
		const ghost = h.lolRules ? h.summoners.findIndex(s => s.spell === 'ghost' && !s.cooldownTicks) : -1;
		if (ghost >= 0) action.instantCast = { slot: spellSlot(ghost) };
		const spell = h.summoners.findIndex(s => !s.cooldownTicks && (s.spell==='exhaust' || order.role!=='bot' && s.spell==='flash' && !movementLocked(h) && !(h.silencedTicks>1)));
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
					if (!u.hp || !ally && u.side === order.side || gapTo(u) > p.range ||
							h.championId==='yasuo' && slot==='E' && u.marks?.sweeping_blade?.expiresTick>ctx.tick) continue;
					const remaining = dist(u.position, target);
					if (remaining >= best || enemy && dist(u.position, enemy.position) <= gapTo(enemy) || !order.safeLanding(u.position)) continue;
					anchor = u; best = remaining;
				}
				if (!anchor) continue;
				action.cast = { slot, targetUnitId: anchor.id, targetPos: anchor.position };
				break;
			}
			if (p.id==='P07' && order.role==='bot') continue;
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
	const refuge = places.slice(1).map(p => ({ x: here.x + (p.x - x) * 3, y: here.y + (p.y - y) * 3 }));
	return refuge.filter(safeStep).sort((a, b) => dist(a, fountain) - dist(b, fountain))[0];
}
function needsFountainRegen(h, order, ctx) {
	const {hp,maxHp,resourceType}=h, injured=hp<maxHp*.78;
	const usesPool=!resourceType || ['mana','energy','ammo'].includes(resourceType);
	const mana=resourceType==='ammo'?h.mana:(h.resource ?? h.mana);
	const capacity=resourceType==='ammo'?h.maxMana:(h.maxResource || h.maxMana);
	const lowMana=usesPool && mana<capacity*.50;
	if (order.atShop) return hp<maxHp*.90 || usesPool && mana<capacity*.65;
	if (state.leavingShop && hp>=maxHp*.55 && (!lowMana || mana > 0)) return false;
	if (lowMana && mana > 0 && order.defense && !injured) {
		const rotation = ['Q', 'W', 'E', 'R'].reduce((sum, k) => sum + (ctx.myHeroSpec[k].manaCostByRank[h.skills[k].rank - 1] || 0), 0);
		if (mana >= rotation) return false;
	}
	return order.threatened ? hp<maxHp*(state.resetting || state.walkingToShop ? .68 : .45) : injured || lowMana;
}
function maintainChannel(ctx, order) {
	const {self:h,tick}=ctx, left=h.recallTicksRemaining;
	if (left) {
		recallAttempt=tick; channelHp=h.hp; cancelReason=undefined;
	}
	else if ((recallAttempt === tick - 1 || order.lastRecallRequest === tick - 1) && !order.atShop && h.hp) {
		retryRecallAt=tick+(tick<16800 && h.hp>=h.maxHp*0.25 ? 300 : 120);
		state.lastRecallInterrupt={tick,reason:cancelReason || (h.hp<channelHp?'damage':'channel_ended'),shelter:order.retreat,clearSince:undefined};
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
	const homeGap = dist(here,fountain);
	if (state.walkingToShop) {
		const finishHeal = nearFountain || homeGap <= 1800 && h.hp < h.maxHp * 0.78;
		if (!h.hp || atShop || !finishHeal && (order.defense || order.criticalBase || threatened)) {
			state.walkingToShop=false;
			if (atShop || !h.hp || h.hp>=h.maxHp*.55) state.resetting=false;
		} else {
			const destination=nearFountain && sense.activeSkillshots.length ? fountainShelter(ctx,order) || fountain : fountain;
			if (destination) {
				order.hold=order.returningToShop=true;
				return {move:destination===here?stopMove():walkTo(destination),intentTag:'步行回泉'};
			}
		}
	}
	if (!nearFountain && order.tpAnchor && readyTeleport(h)===order.tpSlot && call && (['GANK','DIVE_TOWER','START_BARON','CONTEST_DRAGON'].includes(call.intent) || ['WOMBO_ENGAGE','CROSS_MAP_SYNC'].includes(call.tactic)) &&
			h.hp>h.maxHp*.5 && !threatened && !h.teleportTicksRemaining && dist(here,call.rallyPos)>3000) {
		order.hold=true;
		return {cast:{slot:spellSlot(order.tpSlot),targetUnitId:order.tpAnchor.unitId},intentTag:'传送支援'};
	}
	const interrupted=state.lastRecallInterrupt;
	if (interrupted && (tick>=retryRecallAt || nearFountain || order.defense || order.criticalBase)) state.lastRecallInterrupt=undefined;
	if (state.lastRecallInterrupt && order.role==='bot') {
		const exposed=sense.visibleEnemies.some(e=>e.hp>0 && dist(here,e.position)<=1250) || order.minionAggro || sense.activeSkillshots.some(s=>threatens(s,order.side,here,12));
		if (exposed) interrupted.clearSince=undefined;
		else interrupted.clearSince ??= tick;
		if (!state.resetting && interrupted.clearSince!=null && tick-interrupted.clearSince>=16 && h.hp>=h.maxHp*.35) state.lastRecallInterrupt=undefined;
	}
	const retryTower=state.lastRecallInterrupt?.shelter || retreat;
	if (tick<retryRecallAt && retryTower && !nearFountain && !order.defense && !order.criticalBase &&
			(order.role==='bot' ? !!state.lastRecallInterrupt : state.resetting || threatened) && !(order.role==='bot' && h.hp<h.maxHp*.37 && dist(here,retryTower)<650)) {
		const tower=retryTower, back=fountain, gap=dist(back,tower)||1;
		const behind=interpolate(tower,back,350/gap);
		const shelter=[behind,...[-300,300].map(x=>({x:behind.x+x,y:behind.y}))].find(p=>nav.isBrush(p) && nav.isWalkable(p)) || behind;
		if (dist(here,shelter)>100 || order.role==='bot' && state.lastRecallInterrupt && (threatened || state.resetting)) {
			order.hold=order.laneDisengage=true;
			const creep=dist(here,shelter)<=100 && !threatened && defensiveAuto(h,order,m=>dist(here,m.position));
			return {move:dist(here,shelter)>100?walkTo(shelter):stopMove(),...(creep && {cast:{slot:'AA',targetUnitId:creep.id}}),intentTag:'脱战补给'};
		}
	}
	if (!h.hp || !nearFountain && tick >= state.supplyExitUntil) state.leavingShop = false;
	if (h.lolRules && h.hp && nearFountain) {
		shop.observeShop(h,tick,atShop);
		if (!atShop) {
			if (state.leavingShop && tick < state.supplyExitUntil && !threatened && h.hp>=h.maxHp*.55) {
				order.hold = order.leavingFountain = true;
				return {move:walkTo(exitDestination(order)),intentTag:'离开泉水'};
			}
			const needsSupplies = needsFountainRegen(h,order,ctx) ||
				!state.leavingShop && !sense.visibleEnemies.some(e=>e.hp>0 && dist(e.position,fountain)<=560) && shop.purchase(ctx,order,openingItem);
			if (needsSupplies) {
				state.walkingToShop=true; state.leavingShop=false; state.supplyExitUntil=0;
			}
			const destination = needsSupplies && sense.activeSkillshots.length
				? fountainShelter(ctx, order) || fountain : fountain;
			if (needsSupplies && destination) {
				order.hold = order.returningToShop = true;
				return { move: walkTo(destination), intentTag: '泉水补给' };
			}
		}
	}
}
function exitDestination(order) {
	if (order.defense) return order.defense.position;
	if ((order.prepPit || order.preEpicPit) && (order.prepRally || order.preEpicRally) && !order.tradePit && !order.criticalBase && !order.freeSiege) {
		const pit=order.prepPit || order.preEpicPit;
		return interpolate(pit,order.fountain,1300/max(1,order.dist(pit,order.fountain)));
	}
	const collect=order.collectAt;
	return collect && order.dist(collect,order.fountain)>order.shopRadius*4 ? collect : order.staging;
}
function handleAtShop(ctx, order, action, openingItem) {
	if (!order.atShop) return;
	const h = ctx.self, here = h.position, dist = order.dist, gapTo = unit => dist(here, unit.position);
	state.resetting = state.walkingToShop = false;
	const underFire = ctx.sense.activeSkillshots.some(s => !basicMissile(s) && s.side !== order.side && s.ticksToImpact < 12 &&
		dist(here, s.geometry.shape === 'circle' ? s.geometry.center : s.position) <= (s.geometry.radius || 0) + 250);
	const op = !underFire && shop.recordOrder(h, shop.purchase(ctx, order, openingItem));
	const recovering = needsFountainRegen(h, order, ctx);
	if (recovering) { state.leavingShop=false; state.supplyExitUntil=ctx.tick+180; }
	const shelter=recovering && underFire && fountainShelter(ctx,order);
	if (op || recovering || shelter) {
		order.hold=order.returningToShop=true;
		state.leavingShop=false;
		if (op) action.shopOp=op;
		action.intentTag='脱战补给';
		action.move=shelter && shelter!==here?walkTo(shelter):stopMove();
		return action;
	}
	state.leavingShop = !recovering;
	if (state.leavingShop) {
		state.supplyExitUntil=ctx.tick+180;
		order.leavingFountain=true;
		action.move=walkTo(exitDestination(order));
		action.intentTag='离开泉水';
		const call=order.request;
		if (!order.defense && !order.threatened && order.tpAnchor && call &&
				(['GANK','DIVE_TOWER','START_BARON','CONTEST_DRAGON'].includes(call.intent) || ['WOMBO_ENGAGE','CROSS_MAP_SYNC'].includes(call.tactic)) &&
				dist(here,call.rallyPos)>3000 && readyTeleport(h)===order.tpSlot) {
			action.cast={slot:spellSlot(order.tpSlot),targetUnitId:order.tpAnchor.unitId};
			action.intentTag='传送支援';
			return action;
		}
	}
	if (state.leavingShop && order.prepRally && !order.tradePit) return action;
	const tp=!order.defense && !order.threatened && h.hp>h.maxHp*.5 && ctx.tick>=2400?readyTeleport(h):-1;
	if (tp >= 0) {
		const ownTurret = ctx.sense.structures
			.filter(u => u.side === order.side && u.kind === 'turret' && u.hp > 0 && u.lane === order.lane && gapTo(u) > 3500)
			.sort((a, b) => gapTo(b) - gapTo(a))[0];
		const front = order.front;
		const tpTarget = ctx.tick < 12000 ? ownTurret : (front && front.hp>0 && gapTo(front)>4500 && (!order.riverLimit || order.homeSidePoint(front.position)) && order.safeLanding(front.position) && !ctx.sense.visibleEnemies.some(e=>e.hp && dist(e.position,front.position)<=1100) ? front : ownTurret);
		if (tpTarget) {
			action.cast = { slot: spellSlot(tp), targetUnitId: tpTarget.id };
			return action;
		}
	}
	if (state.leavingShop) return action;
}
function postWaveRecall(ctx, order, camp, jungleSeat, stayForWave, hasLanePotion, pitRally) {
	if (order.freeSiege || order.atShop || order.endWindow && ctx.self.hp>=ctx.self.maxHp*.32 || order.nearFountain && (order.role!=='bot' || state.leavingShop)) return;
	const h = ctx.self, here = h.position, dist = order.dist, range = h.stats.attackRange;
	const { hp, maxHp } = h, gapTo = unit => dist(here, unit.position);
	if ((order.baseOpen && (order.siege || dist(here, order.anchor) <= 3800) || dist(here, order.fountain) >= 13200) && h.hp >= h.maxHp * 0.28) return;
	const { lanePhase, wave, atShop, activePit, convert, defense, threatened, structure } = order;
	const healthy = lanePhase && hp >= maxHp * 0.65, crashed = order.waveCrashed && !order.waveToCollect;
	const budget = (low, high) => max(low, min(shop.state.nextCombine, high));
	const gold = h.gold, threshold = order.role==='bot' && crashed ? 1300 : order.laneDuty && !crashed ? budget(2200, 2800) :
		healthy ? (crashed ? budget(1600, 1950) : budget(2400, 2800)) : budget(lanePhase ? 1450 : 1600, 2200);
	const slots = h.inventory.filter(Boolean).length;
	const canBuy = !state.leavingShop && !activePit && !shop.state.fullyBuilt && gold >= threshold && (!stayForWave || gold >= 2200) && (order.role!=='bot' && h.inventory.includes(null) || shop.purchase(ctx, order));
	const homeUpgrade = !state.leavingShop && (!lanePhase || canBuy) && !shop.state.fullyBuilt && gold >= 1200 && dist(here, order.fountain) <= 3200 && h.inventory.length - slots >= 2 && shop.purchase(ctx, order);
	const needsItems = ctx.tick >= 36000 && canBuy && slots <= 4 && (!structure || gapTo(structure) > 1800 || structure.kind === 'turret' && !order.structureCover);
	const waveNear = radius => wave.some(m => gapTo(m) <= radius);
	const bot=order.role==='bot';
	const urgentBuy=bot && canBuy && (gold>=max(2400,shop.state.nextCombine-300) || gold>=3200) && (order.waveCrashed || !waveNear(1400));
	const nearbyEpic=bot && ctx.sense.monsters.some(m=>m.hp>0 && m.hp<m.maxHp && ['baron','elder_dragon','elemental_dragon','herald','voidgrubs'].includes(m.kind) && gapTo(m)<=4500);
	const eta=order.pitCountdown ?? order.preEpicEta;
	if (bot && hp>=maxHp*.35 && (nearbyEpic || !order.tradePit && eta>0 && eta<=900 || order.activePitContract)) return;
	if (bot && lanePhase && hp>=maxHp*.30 && (h.potionTicksRemaining>0 || order.waveToCollect || !safeToRecall(ctx,order))) return;
	const critical = lanePhase && hp < maxHp * 0.16 && !wave.some(m => gapTo(m) <= range + 27 && order.safeFarm(m) && m.hp <= ctx.math.estimateDamage('AA',m.id));
	if (lanePhase && !critical && !urgentBuy && (gold < threshold || hp >= maxHp * 0.18 && waveNear(bot ? 1400 : 1650))) return;
	const ready = critical || order.resetAfterWave && canBuy && !order.baseOpen && !waveNear(1200) || homeUpgrade || (!convert || needsItems) && (canBuy || !lanePhase && !stayForWave && hp < maxHp * (order.laneDuty ? 0.28 : 0.55));
	if (ready && !atShop && !activePit && !order.clearingCamp && !(jungleSeat && order.reinforce) && !pitRally && !threatened && !defense &&
			!(order.firstClear && hp >= maxHp * 0.45) && (!order.siege || needsItems) && !(order.epic && camp.hp > 0 && gapTo(camp) < 1100) &&
			!(hp >= maxHp * 0.55 && !urgentBuy && (order.waveState === 'FAST_CRASH' && order.enemyWaveCount || !lanePhase && gold < max(1800, shop.state.nextCombine) && waveNear(1600))) &&
			!(hp >= maxHp * 0.30 && !urgentBuy && (order.collectLane && wave.length || lanePhase && (order.waveToCollect || waveNear(bot ? 1400 : healthy ? 2400 : 1800))))) {
		const close = wave.filter(m => gapTo(m) <= range + 160);
		if (close.length && close.length <= 3 && hp >= maxHp * 0.4 && safeToRecall(ctx, order) &&
				close.every(m => m.hp <= ctx.math.estimateDamage('AA', m.id) * (m.kind === 'siege' ? 2.8 : 2.1))) {
			const m = order.target = close.reduce((a, b) => a.hp < b.hp ? a : b);
			const inRange = gapTo(m) <= range + 27;
			return { move: inRange ? stopMove() : walkTo(m.position), ...(!h.attackCooldownTicks && inRange && { cast: { slot: 'AA', targetUnitId: m.id } }), intentTag: '推线后回城' };
		}
		if (lanePhase && !urgentBuy && !(critical && hp < maxHp * 0.15) && !(crashed && !waveNear(1200))) return;
		if (urgentBuy && !order.nearFountain && !safeToRecall(ctx,order)) return;
		if (order.nearFountain && (order.criticalBase || order.minionAggro || ctx.sense.activeSkillshots.some(s=>threatens(s,order.side,here,12)))) return;
		if (bot) state.resetting=true;
		return fallBack(ctx, order, true);
	}
}
function reset() {
	recallAttempt = -2;
	retryRecallAt=channelHp=0; cancelReason=undefined;
	state.lastRecallInterrupt=undefined;
	state.resetting = state.walkingToShop = false;
	state.regroupUntil = 0;
	state.leavingShop = false;
	state.supplyExitUntil = 0;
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
