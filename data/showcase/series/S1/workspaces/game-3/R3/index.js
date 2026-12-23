const {min,max,round,hypot,abs} = Math;
const macro = require('./macro'), base = require('./base'), fight = require('./teamfight'), signal = require('./comms');
const survival = require('./survival'), visionCtl = require('./vision');
const {walkTo,stopMove,slots,summoner}=fight;
const {ccLocked,holdStationaryChannel, applySurvivalAndActives, applySustainAndToggles} = survival;
const {clearWard, vision} = visionCtl;
const archetypes = require('@arena/sdk/roles'), specialists = require('./specialists');
const { campSpells, notForWaves, mobility, baseStructure, segmentGap, waveShape, shapeHits, clearCamp, waveClear, minionEscape, crossesHazard, skirtHazard } = require('@arena/sdk/wave-hazard');
function retainLaneAction(ctx,order,f) {
	const h=ctx.self, enemy=f.enemy;
	if (!order.declinedTrade || !order.lanePhase || order.role==='jungle' || !enemy || !order.wave.length) return false;
	if (order.defense || order.epic || order.reinforce || order.request || order.spikeLead || h.level>enemy.level) return false;
	if (order.alliesNear>order.enemiesNear || h.hp/h.maxHp>enemy.hp/enemy.maxHp+0.18 || enemy.airborneTicks>0) return false;
	if (f.ally || f.incoming()) return false;
	return !order.enemies.some(e=>order.dist(h.position,e.position)<=(e.attackRange || 450)+65 &&
		e.observedCasts.some(c=>ctx.tick-c.tick<=6));
}
function finish(ctx,action,order,mem) {
	const h = ctx.self;
	if (h.lolRules && h.recallTicksRemaining && !action.move) return action;
	if (!h.lolRules || action.move?.mode !== 'recall') {
		const preSurvival = {move: action.move, cast: action.cast, intentTag: action.intentTag, hold: order.hold, laneDisengage: order.laneDisengage};
		applySurvivalAndActives(ctx,action,order);
		if (action.intentTag === '无视野退塔' && order.role === 'mid' && abs(h.position.x - h.position.y) < 1400 && !order.pitInvitation && !order.request && h.hp >= h.maxHp * 0.40) {
			action.move = preSurvival.move; action.intentTag = preSurvival.intentTag;
			if (!action.cast && !action.instantCast && preSurvival.cast) action.cast = preSurvival.cast;
			order.hold = preSurvival.hold; order.laneDisengage = preSurvival.laneDisengage;
		}
		if (!clearWard(ctx,action,order,mem)) vision(ctx,action,order,mem);
		if (!order.returningToShop && !order.towerEscape) {
			if (order.kiteOut) {
				const p=order.kiteOut;
				action.move={mode:'step_dir',dir:{x:h.position.x-p.x,y:h.position.y-p.y}};
				for (const key of ['cast','instantCast']) {
					const c=action[key];
					if (!c) continue;
					const dash=ctx.myHeroSpec?.[c.slot]?.primitives?.some(v => ['P07','P20','P26'].includes(v.id) || (v.dashDistance || 0) > 0);
					if (dash || c.targetPos && order.dist(c.targetPos,p) < order.dist(h.position,p) + 20) delete action[key];
				}
			}
			if (order.zoneEdge) {
				mem.edgeTick=ctx.tick;
				mem.edge=order.zoneEdge;
				if (action.move?.mode==='path_to' && crossesHazard(ctx,order.zoneEdge,action.move.target))
					action.move=skirtHazard(ctx,order,action.move.target);
			}
			if (order.kiteOut && action.move?.mode==='step_dir' && order.fountain && mem.retreat) {
				const id=mem.retreat.zoneId || mem.retreat.id, last=mem.radialStep;
				const p=h.position, d=action.move.dir, length=hypot(d.x,d.y);
				const same=last && last.tick===ctx.tick-1 && last.id===id;
				const stuck=same && last.x===p.x && last.y===p.y;
				const scale=(h.stats.moveSpeed/10+1)/(length || 1);
				const route=!length || same && last.route || stuck &&
					!ctx.nav.isWalkable({x:round(p.x+d.x*scale),y:round(p.y+d.y*scale)});
				mem.radialStep={tick:ctx.tick,id,x:p.x,y:p.y,route};
				if (route) action.move=walkTo(order.retreat || order.fountain);
			}
			const blockedZone=order.kiteOut && mem.retreat?.zoneId;
			if (blockedZone && blockedZone===mem.towerExitZone) action.move=walkTo(order.retreat || order.fountain);
			else mem.towerExitZone=undefined;
			order.guardMove?.(action);
			if (order.kiteOut && action.move?.mode==='stop' && order.fountain && !mem.towerExitZone) {
				mem.towerExitZone=blockedZone;
				action.move=walkTo(order.retreat || order.fountain);
				order.guardMove?.(action);
			}
			const message = signal(ctx,order);
			if (message) action.commsOp = message;
		}
		order.guardCasts?.(action);
	}
	applySustainAndToggles(ctx,action,order,mem);
	if (order.stopPitBurn) for (const key of ['cast','instantCast']) if (action[key]?.targetUnitId===order.obj.id) delete action[key];
	if (action.move?.mode === 'recall') mem.lastRecallRequest = ctx.tick;
	if (h.championId==='aurelion_sol' && action.cast?.slot==='Q' && action.cast.targetPos) mem.breathAim=action.cast.targetPos;
	if (ctx.acceptedCasts) {
		mem.proposalTick = ctx.tick;
		mem.proposal = action.cast;
		mem.instantProposal = action.instantCast;
	}
	return action;
}
const clampCoord = v => Math.max(0, Math.min(16000, Math.round(Number(v))));
const finitePoint = p => {
	if (!p || typeof p !== 'object') return undefined;
	const x = Number(p.x), y = Number(p.y);
	return Number.isFinite(x) && Number.isFinite(y) ? {x: clampCoord(x), y: clampCoord(y)} : undefined;
};
function safeAction(raw, ctx, mem) {
	const out = {};
	if (!raw || typeof raw !== 'object') return out;
	if (raw.move && typeof raw.move === 'object') {
		const mode = raw.move.mode;
		if (mode === 'path_to') {
			const p = finitePoint(raw.move.target);
			if (p) out.move = {mode: 'path_to', target: p};
		} else if (mode === 'step_dir') {
			const d = raw.move.dir || {};
			const dx = Number(d.x), dy = Number(d.y);
			if (Number.isFinite(dx) && Number.isFinite(dy)) out.move = {mode: 'step_dir', dir: {x: Math.round(dx), y: Math.round(dy)}};
		} else if (mode === 'stop' || mode === 'recall') out.move = {mode};
	}
	for (const key of ['cast', 'instantCast']) {
		const c = raw[key];
		if (!c || typeof c !== 'object' || typeof c.slot !== 'string') continue;
		const cmd = {slot: c.slot};
		if (typeof c.targetUnitId === 'string' || typeof c.targetUnitId === 'number') cmd.targetUnitId = c.targetUnitId;
		const p = finitePoint(c.targetPos);
		if (p) cmd.targetPos = p;
		out[key] = cmd;
	}
	if (ctx && mem) {
		const h = ctx.self;
		for (const key of ['cast','instantCast']) {
			const c = out[key];
			if (!c || !c.targetPos) continue;
			const control = c.slot === 'ITEM_ACTIVE' && ['control_ward','runic_compass','bounty_of_worlds'].includes(c.targetUnitId);
			if (c.slot !== 'WARD' && !control) continue;
			const maxRange = h && h.heraldEye ? 1150 : h && h.trinket === 'farsight_alteration' && !control ? 4200 : 760;
			const gap = h ? hypot(c.targetPos.x - h.position.x, c.targetPos.y - h.position.y) : Infinity;
			if (!Number.isFinite(gap) || gap > maxRange) {
				delete out[key]; mem.wardRejectCount = (mem.wardRejectCount || 0) + 1;
				if (out.move?.mode === 'path_to' && hypot(out.move.target.x - c.targetPos.x, out.move.target.y - c.targetPos.y) <= 260) out.move = {mode:'stop'};
			}
		}
	}
	const s = raw.shopOp;
	if (s && typeof s === 'object' && typeof s.op === 'string') {
		const op = {op: s.op};
		if (typeof s.itemId === 'string') op.itemId = s.itemId;
		if (typeof s.trinket === 'string') op.trinket = s.trinket;
		if (Number.isInteger(s.slotIndex)) op.slotIndex = s.slotIndex;
		out.shopOp = op;
	}
	const cm = raw.commsOp;
	if (cm && typeof cm === 'object' && typeof cm.kind === 'string') {
		const op = {kind: cm.kind};
		for (const key of ['pingKind', 'intent', 'reason', 'proposalId', 'tactic', 'needTag', 'anchorSeat', 'seatId', 'threatId', 'targetId']) {
			if (typeof cm[key] === 'string') op[key] = cm[key];
		}
		if (Array.isArray(cm.invitedSeats)) op.invitedSeats = cm.invitedSeats.filter(v => typeof v === 'string').slice(0, 4);
		const eta = Number(cm.etaTicks);
		if (Number.isFinite(eta)) op.etaTicks = Math.max(0, Math.round(eta));
		const ready = Number(cm.readyInTicks);
		if (Number.isFinite(ready)) op.readyInTicks = Math.max(0, Math.round(ready));
		const rp = finitePoint(cm.rallyPos); if (rp) op.rallyPos = rp;
		const pp = finitePoint(cm.pos); if (pp) op.pos = pp;
		const tp = finitePoint(cm.targetPos); if (tp) op.targetPos = tp;
		out.commsOp = op;
	}
	if (typeof raw.intentTag === 'string') out.intentTag = raw.intentTag.slice(0, 32);
	return out;
}
exports.createAgent = () => {
	let mem = {}, id, flow, micro, starter;
	const agent = {
		blocksApproach(ctx,goal) { return mem.edgeTick===ctx.tick && crossesHazard(ctx,mem.edge,goal); },
		onMatchStart(init) { macro.reset?.(); base.reset(init); mem = {selfClass:init?.roster?.[init.seatId]?.class}; id = undefined; },
		onTick(ctx) {
			let out;
			try {
				out = safeAction(agent.tickBody(ctx), ctx, mem);
			} catch (err) {
				mem.lastTickError = {tick: ctx && ctx.tick, message: err && err.message ? err.message : String(err)};
				out = {};
				const h0 = ctx && ctx.self;
				if (h0 && h0.lolRules && h0.hp && !h0.recallTicksRemaining) out = safeAction({move: {mode: 'stop'}}, ctx, mem);
			}
			const h = ctx && ctx.self;
			if (h && h.lolRules && h.hp && !h.recallTicksRemaining) {
				const home = h.seatId[0] === 'B' ? {x:1620,y:1620} : {x:14380,y:14380};
				const gap = hypot(h.position.x - home.x,h.position.y - home.y);
				const noCommand = !out.cast && !out.instantCast && !out.shopOp &&
					(!out.move || out.move.mode === 'stop');
				const healthy = h.hp >= h.maxHp * 0.85 &&
					(h.resourceType === 'none' || h.resourceType === 'fury' || h.resourceType === 'energy' ||
						(h.resource ?? h.mana ?? 0) >= (h.maxMana || 0) * 0.55);
				if (gap <= 220 && healthy && noCommand) mem.fountainStuck = (mem.fountainStuck || 0) + 1;
				else mem.fountainStuck = 0;
				if (mem.fountainStuck > 80) {
					mem.fountainStuck = 0;
					const dir = h.seatId[0] === 'B' ? 1 : -1;
					return {move:{mode:'path_to',target:{
						x:Math.max(0,Math.min(16000,Math.round(h.position.x + dir * 1250))),
						y:Math.max(0,Math.min(16000,Math.round(h.position.y + dir * 1250)))
					}},intentTag:'泉水防卡离开'};
				}
			}
			return out;
		},
		tickBody(ctx) {
			const {self:h,sense,tick,nav} = ctx;
			if (h.lolRules) fight.observe(ctx,mem);
			if (mem.channel) {
				const s = h.skills[mem.channel.slot];
				if (!s.charging && (s.charging === false || s.cooldownTicks > 0 || (h.lolRules && tick > mem.channel.tick)))
					delete mem.channel;
			}
			if (!h.hp || h.teleportTicksRemaining) return {};
			if (id !== h.championId) {
				id = h.championId;
				const role = archetypes[id] || (h.stats.attackRange >= 400 ?
					(h.stats.abilityPower > h.stats.attackDamage ? 'artillery_mage' : 'poke_adc') : 'diver');
				const apKit = slots.some(k => ctx.myHeroSpec[k].primitives.some(p =>
					(p.damage?.abilityPowerBps || p.damage?.abilityPowerBpsByRank?.some(v => v > 0)) && !(p.damage?.attackDamageBps > 0)));
				starter = h.seatId[1] === '5' ? 'world_atlas'
					: ['artillery_mage','control_orb','enchanter'].includes(role) || ['assassin_shadow','skirmisher_wind'].includes(role) && apKit && h.seatId[1] !== '2' ? 'dorans_ring'
					: role === 'hook_engage' && id !== 'pyke' || id === 'malphite' ? 'dorans_shield' : 'dorans_blade';
				flow = require('./archetypes/'+role);
				micro = specialists.includes(id) ? require('./heroes/'+id) : undefined;
			}
			if (h.lolRules && id === 'nunu' && h.skills.W.activeUntil > tick) {
				const foes = sense.visibleEnemies.filter(e => e.hp > 0);
				const target = foes.find(e => e.id === mem.snowTarget) || foes.reduce((best,e) => !best ||
					hypot(e.position.x-h.position.x,e.position.y-h.position.y) < hypot(best.position.x-h.position.x,best.position.y-h.position.y) ? e : best,undefined);
				if (target) {
					const dx = target.position.x-h.position.x, dy = target.position.y-h.position.y;
					const gap = hypot(dx,dy) || 1, age = tick-(mem.snowTick ?? tick);
					const radius = 118+min(125,age*1.25), speed = 17+min(20,age*0.2);
					const vx = target.velocity.x, vy = target.velocity.y;
					const outward = (dx*vx+dy*vy)/gap, lateral = abs(dx*vy-dy*vx)/gap;
					const lead = min(8,max(0,(gap-radius)/speed));
					const dir = {x:round(dx+vx*lead),y:round(dy+vy*lead)};
					const move = {mode:'step_dir',dir};
					const escaping = outward > 37 && gap > radius+speed;
					const crossing = gap <= radius+speed*3 && lateral > speed && hypot(dx+vx*3,dy+vy*3) > gap;
					if (age>2 && (escaping || crossing)) return {move,cast:{slot:'W',targetPos:target.position}};
					return {move};
				}
				return {};
			}
			const held = holdStationaryChannel(ctx,mem);
			if (held) {
				if (!held.instantCast && h.seatId[1] === '2' &&
						max(h.suppressedTicks || 0,h.tauntedTicks || 0,h.polymorphedTicks || 0,h.stasisTicks || 0) <= 1) {
					const slot = summoner(h,['smite']);
					const target = slot && base.smiteTarget(ctx);
					if (target) held.instantCast = {slot,targetUnitId:target.id};
				}
				return held;
			}
			const openingItem = h.lolRules ? starter : undefined;
			const opening = base.opening(ctx,openingItem);
			if (opening) return opening;
			const order = macro(ctx,ctx.playbook);
			order.lastRecallRequest = mem.lastRecallRequest;
			const action = base(ctx,order,openingItem);
			if (order.midEpicNoEntry && order.role === 'mid') {
				order.pitInvitation = undefined;
				if (order.request && ['START_BARON','CONTEST_DRAGON'].includes(order.request.intent)) order.request = undefined;
				if (/资源前落位|进坑|争夺史诗|惩戒斩杀/.test(action.intentTag || '')) {
					action.move = walkTo(order.front?.position || order.clash || order.staging); action.intentTag = '中线优先'; delete action.cast; delete action.instantCast;
				}
			}
			if (order.role === 'mid' && order.midEpicEta != null && order.midEpicEta > 800 && order.midEpicEta <= 3000 &&
				h.gold >= 750 && order.waveCrashed && !order.waveToCollect && !order.defense && !order.epic && !order.request && !order.pitInvitation &&
				!order.returningToShop && !h.recallTicksRemaining && !sense.visibleEnemies.some(e => e.hp > 0 && order.dist(h.position,e.position) <= 1150) &&
				action.move?.mode !== 'recall' && !action.shopOp && require('./recall').safeToRecall(ctx,order)) {
				delete action.cast; delete action.instantCast;
				action.move = {mode:'recall'}; action.intentTag = '资源前回城消费';
			}
			const finishTick = () => finish(ctx,action,order,mem);
			if (h.recallTicksRemaining || order.returningToShop || order.towerEscape || action.move?.mode === 'recall') return finishTick();
			if (h.lolRules) fight.field(ctx,order,mem,action);
			const visibleFoe = sense.visibleEnemies.some(e => e.hp > 0);
			const holdingFire = order.ambushHoldFire && !order.fieldTarget && !visibleFoe && !order.threatened && !order.contestedPit && !order.secure;
			const route = order.fieldTarget || order.threatened || visibleFoe || order.contestedPit ? undefined :
				order.flankAt || (order.zoneAt && !order.fieldTarget ? order.zoneAt : undefined);
			if (holdingFire || route) {
				delete action.cast; delete action.instantCast;
				action.move = route && order.dist(h.position,route) > 85 ? walkTo(route) : stopMove();
				applySurvivalAndActives(ctx,action,order);
				applySustainAndToggles(ctx,action,order,mem);
				order.guardMove?.(action);
				return action;
			}
			if (order.fieldTarget) {
				delete action.cast; delete action.instantCast;
				const f=fight(ctx,action,order,mem);
				fight.walk(f,order.fieldTarget);
				if (micro) micro(f,flow); else flow(f);
				if (!action.cast) f.aa(order.fieldTarget);
				action.intentTag='集火英雄';
				return finishTick();
			}
			const gapTo = unit => order.dist(h.position,unit.position);
			const brace = h.lolRules && (id === 'ksante' ? 'W' : id === 'briar' ? 'E' : undefined);
			if (brace && h.skills[brace].activeUntil > tick) {
				const start = (brace === 'W' ? h.stacks?.braceStart : h.stacks?.screamStart) ?? mem.brace?.tick ?? tick;
				const target = sense.visibleEnemies.find(e => e.hp && e.id === mem.brace?.targetId) || order.focus || order.target;
				action.move = stopMove();
				delete action.cast;
				if (target?.hp && tick-start >= (brace === 'W' ? 13 : 20) && !order.protectedFoe?.(target))
					action.cast = {slot:brace,targetPos:target.position};
				return finishTick();
			}
			const fixedCharge = h.lolRules && slots.some(k => h.skills[k].charging &&
				ctx.myHeroSpec[k].primitives.some(p => p.id === 'P11' && (id === 'sion' && k === 'Q' || p.minRange >= p.range-30)));
			if (fixedCharge && fight.channel(ctx,action,order,mem)) return finishTick();
			const incomingShot = () => sense.activeSkillshots.some(s => !(s.primitiveId === 'P01' && (s.geometry?.width || 0) <= 18) && fight.threatens(s,order.side,h.position,16));
			const trueLh = action.intentTag === '补刀' || action.intentTag === '技能补刀' || action.intentTag?.startsWith('共享');
			const tGap = order.target?.lane ? gapTo(order.target) : Infinity;
			const recentlyCast=e=>e.observedCasts?.some(c=>tick-c.tick<=30);
			const inFaceFoe = Boolean(order.target?.lane && sense.visibleEnemies.some(e => e.hp > 0 && !order.protectedFoe?.(e) &&
				gapTo(e)+45 < tGap && (trueLh
					? (h.stats.attackRange < 350 ? gapTo(e) <= 145 && recentlyCast(e)
							: gapTo(e) <= 300 && (e.hp < e.maxHp*0.36 || recentlyCast(e)))
					: (gapTo(e) <= (h.stats.attackRange < 350 ? 220 : 380) ||
							gapTo(e) <= 480 && recentlyCast(e)))));
			const pokeReady = sense.visibleEnemies.some(e => {
				if (!e.hp || order.protectedFoe?.(e)) return false;
				const gap = gapTo(e);
				return ['Q','W','E','R'].some(k => {
					const st = h.skills[k], sk = ctx.myHeroSpec[k];
					if (!st?.rank || st.cooldownTicks || st.charging || !sk) return false;
					if (sk.targetTeam === 'ally' || sk.targeting === 'self' && !(sk.primitives || []).some(p => p.damage)) return false;
					const r = Math.min(st.rank - 1, (sk.castRangeByRank || []).length - 1);
					const range = (sk.castRangeByRank || [])[r] || Math.max(0,...(sk.primitives || []).map(p => p.range || p.radius || p.dashDistance || 0));
					return range > 0 && gap <= range + 65;
				});
			});
			if (pokeReady && !order.laneDisengage && !order.avoidTrade && !order.kiteOut && !order.zoneEdge && !mem.retreat && !order.holdForFarm && !order.waveHold &&
					!incomingShot() && h.hp > h.maxHp*0.55 && !order.defense && !order.returningToShop) order.hold = false;
			// 撤退/避战不等于放弃自保：近身敌将+任一控制/位移/移速手段就绪时，保留一个通用反制窗口。
			const peelFoe = !order.smiteApproach && !order.defense && (order.laneDisengage || order.avoidTrade) ?
				sense.visibleEnemies.filter(e => e.hp > 0 && !order.protectedFoe?.(e) &&
					gapTo(e) <= Math.max(order.laneDisengage ? 760 : 560,(e.attackRange || 450)+(order.laneDisengage ? 160 : 100)) &&
					(gapTo(e) <= Math.max(330,(e.attackRange || 450)+45) || h.hp < h.maxHp*0.45 ||
						(e.observedCasts || []).some(c => tick-c.tick <= 14)))
					.sort((a,b) => gapTo(a)-gapTo(b))[0] : undefined;
			const escapeTool = ctx.myHeroSpec && ['Q','W','E','R'].some(k => {
				const st = h.skills[k], sk = ctx.myHeroSpec[k];
				if (!st?.rank || st.cooldownTicks || st.charging || st.charges === 0 || !sk) return false;
				if (st.recastUntil > tick) return !(st.recastReadyAt > tick);
				return (sk.primitives || []).some(p => (p.dashDistance || 0) > 0 || ['P07','P14','P20','P26'].includes(p.id) ||
					p.control || p.stunTicks || p.knockupTicks || p.charmTicks || p.rootTicks || p.tauntTicks || p.fearedTicks ||
					(p.id === 'P18' && (p.moveSpeedBps || 0) > 0));
			});
			if (peelFoe && escapeTool) order.selfPeel = peelFoe.id;
			if ((order.laneDisengage || (order.avoidTrade && !inFaceFoe && !pokeReady) || order.smiteApproach) && !order.selfPeel &&
					!(h.lolRules && incomingShot() && ['Q','W','E'].some(k => ctx.myHeroSpec[k].primitives.some(p => p.id === 'P09')))) return finishTick();
			if (id === 'belveth' && h.lolRules && h.skills.R.rank && !h.skills.R.cooldownTicks &&
					!h.attackWindupTicks && !h.castLockTicksRemaining && !action.cast && !action.shopOp &&
					action.move?.mode !== 'recall' && !order.hold && !order.defense && !order.secure &&
					h.hp > h.maxHp*0.35 && order.enemiesNear <= order.alliesNear && !ccLocked(h)) {
				const coral=sense.companions?.find(c => c.owner===h.seatId && c.variant==='void_coral' &&
					c.expiresTick>tick && gapTo(c)<=500);
				if (coral && order.safeLanding(coral.position)) {
					action.cast={slot:'R',targetPos:coral.position};
					action.move=stopMove();
					return finishTick();
				}
			}
			const channeling = !order.secure && !action.shopOp && fight.channel(ctx,action,order,mem);
			const clearing = h.lolRules && order.obj && (order.pitMode === 'burn' || order.pitMode === 'steal' || !order.contestedPit && order.target === order.obj && !order.threatened && !order.reinforce);
			const pitDanger = clearing && order.pitMode && (incomingShot() || (h.hp < h.maxHp*0.45 && order.threatened));
			if (!order.secure && !clearing && !channeling && !action.shopOp && minionEscape(ctx,action,order,mem)) return finishTick();
			let combatRange = 1650;
			for (const k of ['Q','W','E','R']) {
				const st = h.skills[k], sk = ctx.myHeroSpec[k];
				if (!st?.rank || !sk) continue;
				const rank = Math.min(st.rank - 1, (sk.castRangeByRank || []).length - 1);
				combatRange = Math.max(combatRange, (sk.castRangeByRank || [])[rank] || 0);
				for (const p of sk.primitives || []) combatRange = Math.max(combatRange, p.range || 0, p.dashDistance || 0, p.radius || 0, p.effect?.range || 0);
			}
			if (order.secure) {
				action.instantCast = action.cast; delete action.cast;
				if (!h.attackCooldownTicks && !h.attackWindupTicks && gapTo(order.obj) <= h.stats.attackRange+68)
					action.cast = {slot:'AA',targetUnitId:order.obj.id};
			} else if (clearing && !pitDanger && !channeling && !action.shopOp) {
				clearCamp(ctx,action,order,mem);
			} else if (!action.shopOp && !channeling && (!clearing || pitDanger) && (sense.visibleEnemies.some(e => e.hp > 0 && (!h.lolRules || gapTo(e) <= combatRange)) ||
					(sense.activeSkillshots.length && (!h.lolRules || incomingShot())) ||
					ctx.allies.some(a => a.hp > 0 && a.hp < a.maxHp*0.5 && (!h.lolRules || gapTo(a) <= 1800)) ||
					h.lolRules && sense.visibleEnemies.length && ctx.myHeroSpec.R.primitives.some(p => p.id === 'P16') && fight(ctx,action,order,mem).ready('R'))) {
				if (order.selfPeel) order.hold = false;
				const f = fight(ctx,action,order,mem);
				const farming = action.intentTag === '补刀' && h.hp >= h.maxHp*0.35 && !(f.enemy && (inFaceFoe || f.gapTo(f.enemy) <= 420)) ||
					order.target?.lane && action.cast?.slot === 'AA' && !(inFaceFoe && f.enemy);
				if (id === 'yasuo' && f.ready('R') && f.foes.some(e => e.airborneTicks > 1 && f.safe(e.position) && f.cast('R',e))) {
					action.move = stopMove();
				} else if (h.attackWindupTicks) {
					action.move = stopMove();
					if (id === 'yasuo' && (f.foes.some(e => e.airborneTicks > 0 && e.airborneTicks <= h.attackWindupTicks) || f.incoming()))
						flow(f,['R','W']);
				}
				else if (farming) waveClear(ctx,action,order,mem,f);
				else if (!(h.lolRules && order.target?.kind==='nexus' && h.hp>h.maxHp*0.35 &&
							gapTo(order.target)<=h.stats.attackRange+100 &&
							!incomingShot() &&
							(order.target.hp<=1500 || sense.minions.some(m=>m.hp && m.side===order.side && order.dist(m.position,order.target.position)<=800))) && (!order.hold || order.threatened || inFaceFoe) && !retainLaneAction(ctx,order,f)) {
					const laneAttack=inFaceFoe && f.enemy && order.target?.lane && action.cast?.slot === 'AA' ? action.cast : undefined;
					if (laneAttack) {
						delete action.cast;
						order.hold = false;
					}
					if (!order.hold && !order.selfPeel) fight.walk(f,f.enemy);
					const canMicro = (!order.hold || order.selfPeel) && (!order.laneDisengage || order.selfPeel) && (!order.avoidTrade || order.selfPeel) &&
						!order.returningToShop && !h.recallTicksRemaining;
					const peelMove = order.selfPeel ? action.move : undefined;
					if (canMicro) { if (micro) micro(f,flow); else flow(f); }
					if (order.selfPeel && action.cast?.slot === 'AA') { delete action.cast; if (peelMove) action.move = peelMove; }
					if (canMicro && !order.selfPeel && !action.cast && f.enemy) f.aa(f.enemy);
					if (laneAttack && !order.hold && !order.avoidTrade && !order.laneDisengage &&
							!action.cast && !action.instantCast && action.move?.mode==='stop') action.cast=laneAttack;
					const ignite = summoner(h,['ignite']);
					if (!action.instantCast && ignite && f.enemy && f.gapTo(f.enemy) <= 600 &&
							f.enemy.hp+f.enemy.shield <= (12+h.level*3)*5)
						action.instantCast = {slot:ignite,targetUnitId:f.enemy.id};
					if (h.lolRules && !order.hold && !action.instantCast && f.enemy) {
						const ghost = summoner(h,['ghost']);
						const d = f.gapTo(f.enemy), range = h.stats.attackRange;
						if (ghost && (d > range+80 && d <= 1200 && h.hp >= h.maxHp*0.35 ||
								range >= 400 && d < range*0.75 || d <= 900 && (order.enemiesNear >= 2 || order.alliesNear >= 2)))
							action.instantCast = {slot:ghost};
					}
				}
				if (order.defense && !farming) waveClear(ctx,action,order,mem,f);
			} else if (!action.shopOp && !channeling && !clearing) {
				waveClear(ctx,action,order,mem);
			}
			if (clearing && order.pitMode && !pitDanger) return finishTick();
			if (id === 'yasuo' && !action.cast && !action.shopOp && !h.attackWindupTicks &&
					!h.skills.Q.cooldownTicks && (h.skills.Q.stage || 0) < 2 && order.target?.lane && order.target.kind !== 'turret' &&
					sense.minions.includes(order.target) && gapTo(order.target) <= 450)
				action.cast = {slot:'Q',targetPos:order.target.position};
			if (h.resourceType === 'ammo' && !h.resource && action.cast?.slot === 'AA') delete action.cast;
			if (h.attackWindupTicks && action.move) action.move = stopMove();
			return finishTick();
		}
	};
	return agent;
};

{
	const createSeatAgent = module.exports.createAgent;
	module.exports.createAgent = () => require('./closing').wrap(createSeatAgent());
}
