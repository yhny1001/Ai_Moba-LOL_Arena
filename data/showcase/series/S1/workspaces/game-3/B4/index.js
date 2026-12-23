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
function guardRiver(ctx,action,o) {
	if (!o.riverLimit || o.defense || o.towerEscape || o.kiteOut || o.disengaging || o.freeSiege || o.returningToShop || ['躲避技能','位移脱险','闪现脱险'].includes(action.intentTag)) return;
	const h=ctx.self, p=h.position, move=action.move, sign=o.side==='blue'?1:-1;
	const depth=q=>(q.x+q.y-16000)*sign;
	const limit=max(0,depth(p));
	const towardEnemy=q=>q && depth(q)>limit;
	if (move?.mode==='path_to' || move?.mode==='step_dir') {
		const leg=move.mode==='path_to' ? ctx.nav.findPath(p,move.target)[0] || move.target : {x:p.x+move.dir.x,y:p.y+move.dir.y};
		const length=o.dist(p,leg), step=min(h.stats.moveSpeed/10,move.mode==='path_to'?length:Infinity);
		const next=length?fight.offset(p,leg,step):p;
		if (towardEnemy(next)) {
			const excess=depth(next)-limit;
			const slide={x:round(next.x-sign*Math.ceil(excess/2)),y:round(next.y-sign*Math.ceil(excess/2))};
			const safeSlide=!h.attackWindupTicks && !action.cast && o.dist(p,slide)>3 && !towardEnemy(slide) &&
				ctx.nav.isWalkable(slide) && o.safeLanding(slide) && o.enemies.every(e=>o.dist(slide,e.position)>=min(o.dist(p,e.position),(e.attackRange || 450)+55));
			action.move=safeSlide?walkTo(slide):stopMove();
			if (!action.cast) action.intentTag='河道边缘接线';
		}
	}
	for (const key of ['cast','instantCast']) {
		const c=action[key], skill=ctx.myHeroSpec[c?.slot];
		if (!skill || !skill.primitives.some(v=>['P07','P20','P26'].includes(v.id))) continue;
		const point=c.targetPos || ctx.sense.visibleEnemies.find(e=>e.id===c.targetUnitId)?.position;
		if (towardEnemy(point)) delete action[key];
	}
}
function finish(ctx,action,order,mem) {
	const h = ctx.self;
	const recalling=h.lolRules && (h.recallTicksRemaining || action.move?.mode==='recall');
	applySurvivalAndActives(ctx,action,order,!!recalling);
	if (recalling && action.move?.mode==='recall' && (action.cast || action.instantCast)) action.move=stopMove();
	if (!recalling) {
		if (!order.freeSiege && !clearWard(ctx,action,order,mem)) vision(ctx,action,order,mem);
		if (!order.returningToShop && !order.towerEscape) {
			if (order.kiteOut) {
				const p=order.kiteOut;
				if (action.intentTag!=='位移脱险' && action.intentTag!=='闪现脱险') {
					action.move={mode:'step_dir',dir:{x:h.position.x-p.x,y:h.position.y-p.y}};
					action.intentTag='撤离持续区域';
				}
				for (const key of ['cast','instantCast']) {
					const c=action[key];
					if (c?.targetPos && order.dist(c.targetPos,p)<order.dist(h.position,p) &&
							ctx.myHeroSpec[c.slot]?.primitives.some(v=>v.id==='P07' && !v.control || order.alliesNear<2 && ['P07','P20','P26'].includes(v.id))) delete action[key];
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
			if (order.kiteOut && action.intentTag!=='位移脱险' && action.move?.mode==='stop' && order.fountain && !mem.towerExitZone) {
				mem.towerExitZone=blockedZone;
				action.move=walkTo(order.retreat || order.fountain);
				order.guardMove?.(action);
			}
			if (!order.disengaging && order.pitScreen && action.move?.mode==='path_to' && action.intentTag!=='闪现脱险') {
				const center=order.pitScreen, gap=order.dist(h.position,center);
				const leg=ctx.nav.findPath(h.position,action.move.target)[0];
				if (leg && gap<=1350) {
					const next=fight.offset(h.position,leg,min(h.stats.moveSpeed/10,order.dist(h.position,leg)));
					if (order.dist(next,center)<min(gap,1200)-1) action.move=stopMove();
				}
			}
		}
		order.guardCasts?.(action);
	}
	applySustainAndToggles(ctx,action,order,mem);
	guardRiver(ctx,action,order);
	if (order.stopPitBurn && order.obj) for (const key of ['cast','instantCast']) if (action[key]?.targetUnitId===order.obj.id) delete action[key];
	const beam=fight.flyingBeam(ctx);
	if (beam) for (const key of ['cast','instantCast']) {
		const c=action[key];
		if (c?.slot!=='R') continue;
		const e=ctx.sense.visibleEnemies.find(u=>u.id===c.targetUnitId);
		if (e ? !fight.beamAllowed(ctx,order,e,beam) : c.targetPos && order.dist(h.position,c.targetPos)>3200 &&
			!ctx.sense.monsters.some(m=>m.hp>0 && m.id===c.targetUnitId && ['baron','elder_dragon','elemental_dragon','herald','voidgrubs'].includes(m.kind))) delete action[key];
	}
	if (action.move?.mode === 'recall') mem.lastRecallRequest = ctx.tick;
	mem.answered ||= new Set();
	order.reply=signal.reply(ctx,order,action,mem.answered);
	const entry=order.rallyPoint, pit=order.prepPit || order.preEpicPit || order.pitScreen;
	const eta=order.pitCountdown ?? order.preEpicEta;
	const group=entry && !order.tradePit && !order.defense && !order.freeSiege && !order.disengaging && !order.laneDisengage && !recalling && order.safeLanding(entry);
	const contract=ctx.comms.activeContract, req=contract?.request;
	const pitReply=order.reply && contract && order.reply.proposalId===contract.proposalId && ['CONTEST_DRAGON','START_BARON'].includes(req?.intent) && req.rallyPos && pit && order.dist(req.rallyPos,pit)<=1800;
	if (pitReply && group && !signal.lowResources(h) && !order.towerEscape && !order.kiteOut &&
			(order.reply.kind==='ACK' || order.reply.reason==='WAVE_TRAPPED') &&
			(order.dist(h.position,entry)<=65 || action.move?.mode==='path_to' && order.dist(action.move.target,entry)<=65)) {
		const path=ctx.nav.findPath(h.position,entry);
		const arrived=order.dist(h.position,entry)<=65;
		if (arrived || path.length && order.safeLanding(path[0]) && order.dist(path[path.length-1],entry)<=65) {
			const length=arrived ? 0 : path.reduce((n,p,i)=>n+order.dist(i?path[i-1]:h.position,p),0);
			order.reply={kind:'ACK',proposalId:contract.proposalId,readyInTicks:Math.ceil(length/max(1,h.stats.moveSpeed/10))};
		}
	}
	if (pitReply && order.reply.kind==='ACK') {
		mem.fallbackPing=undefined;
		if (eta>0 && order.reply.readyInTicks>eta) mem.meet={pit,until:ctx.tick+20};
	}
	const rescue=(ctx.comms.inbox || []).find(m=>(m.operation || m).kind==='SOS' && (m.tick==null || ctx.tick-m.tick<=20));
	const response=order.reply;
	const responding=response && (contract?.proposalId===response.proposalId ? contract : ctx.comms.activeContracts?.find(c=>c.proposalId===response.proposalId));
	const intent=responding?.request?.intent;
	let mutedReject=false;
	if (response && intent) {
		mem.rejectUntil ||= new Map();
		if (response.kind==='ACK') {
			for (const key of mem.rejectUntil.keys()) if (key.startsWith(intent+'/')) mem.rejectUntil.delete(key);
			mem.fallbackPing=undefined;
		} else if (response.kind==='REJECT') {
			const key=intent+'/'+response.reason;
			mutedReject=mem.rejectUntil.get(key)>ctx.tick;
			if (mutedReject) {
				mem.answered.add(response.proposalId);
				order.reply=undefined;
			} else mem.rejectUntil.set(key,ctx.tick+300);
		}
	}
	if (order.reply?.kind==='REJECT') {
		const pos=order.retreat || order.fountain;
		const delay=max(20,h.attackCooldownTicks || 0,h.recallTicksRemaining || 0,order.waveToCollect?min(150,Math.ceil(1000/max(1,h.stats.attacksPerThousandTicks))*min(4,order.enemyWaveCount || 1)):0);
		mem.fallbackPing={pos,at:ctx.tick+delay,until:ctx.tick+20};
	}
	if (order.reply) {
		mem.answered.add(order.reply.proposalId);
		action.commsOp=order.reply;
		if (order.reply.reason==='LOW_HP_MP' && order.lanePhase) mem.laneHoldReason={until:ctx.tick+120};
	} else if (rescue && !(mem.sosUntil>ctx.tick)) {
		const threat=(rescue.operation || rescue).threatId;
		const cover=threat && [action.cast,action.instantCast].some(c=>c?.targetUnitId===threat);
		action.commsOp=cover?{kind:'PING',pingKind:'ON_MY_WAY',pos:h.position}:{kind:'PING',pingKind:'RETREAT',pos:order.retreat || order.fountain};
		mem.sosUntil=ctx.tick+40;
	} else if (mem.meet && ctx.tick<=mem.meet.until && pit && order.dist(mem.meet.pit,pit)<100) {
		mem.meet=undefined;
		if (group) action.commsOp={kind:'PING',pingKind:'PLAN',intent:'GROUP',targetPos:entry};
		else if (order.retreat) action.commsOp={kind:'PING',pingKind:'RETREAT',pos:order.retreat};
	} else if (mem.fallbackPing && ctx.tick<=mem.fallbackPing.until) {
		action.commsOp={kind:'PING',pingKind:'RETREAT',pos:mem.fallbackPing.pos};
		mem.fallbackPing.until=0;
	} else if (mem.fallbackPing && ctx.tick>=mem.fallbackPing.at) {
		mem.fallbackPing=undefined;
		if (group && !signal.lowResources(h)) action.commsOp={kind:'PING',pingKind:'PLAN',intent:'GROUP',targetPos:entry};
	} else if (!mutedReject && !recalling && !order.returningToShop && !order.towerEscape && action.move?.mode!=='recall') {
		const message=signal(ctx,order);
		if (message?.kind==='PROPOSE' && message.intent==='GANK') {
			mem.gankUntil ||= new Map();
			const jungleSeat=(h.seatId[0]==='B'?'R':'B')+'2';
			const jungleKnown=ctx.sense.visibleEnemies.some(e=>e.hp>0 && e.seatId===jungleSeat) || ctx.sense.lastSeenEnemies?.[jungleSeat]?.elapsedTicks<=600;
			const gankReady=!signal.lowResources(h) && !(mem.laneHoldReason?.until>ctx.tick) && !order.laneHoldReason &&
				!order.laneDisengage && !order.disengaging && !order.kiteOut && !order.defense && !order.criticalBase &&
				jungleKnown && h.summoners.some(s=>s.spell==='flash' && !s.cooldownTicks);
			const key=message.targetId || message.anchorSeat || h.seatId;
			if (gankReady && !(mem.gankUntil.get(key)>ctx.tick) && !ctx.comms.activeContracts?.some(c=>c.request?.intent==='GANK' && c.request.targetId===message.targetId && ['PENDING','LOCKED_CONTRACT'].includes(c.status))) {
				mem.gankUntil.set(key,ctx.tick+240); action.commsOp=message;
			}
		} else if (message?.kind==='PING' && message.intent==='GROUP') {
			if (group) action.commsOp={...message,targetPos:entry};
		} else if (message) action.commsOp=message;
	}
	if (h.championId==='aurelion_sol' && action.cast?.slot==='Q' && action.cast.targetPos) mem.breathAim=action.cast.targetPos;
	if (ctx.acceptedCasts) {
		mem.proposalTick = ctx.tick;
		mem.proposal = action.cast;
		mem.instantProposal = action.instantCast;
	}
	return action;
}
function stabilizeFarm(agent) {
	let spacing;
	return {
		blocksApproach(ctx,goal) { return agent.blocksApproach(ctx,goal); },
		onMatchStart(init) {
			spacing=undefined;
			return agent.onMatchStart?.(init);
		},
		onTick(ctx) {
			const action=agent.onTick(ctx), h=ctx.self, tick=ctx.tick;
			const here=h.position, move=action?.move;
			if (!h.hp || h.seatId[1]!=='4' || h.stats.attackRange<400 || h.recallTicksRemaining || h.castLockTicksRemaining || h.teleportTicksRemaining) {
				spacing=undefined;
				return action;
			}
			const gap=(p,e)=>hypot(p.x-e.position.x,p.y-e.position.y);
			const margin=e=>(e.attackRange || 450)+85;
			const foes=ctx.sense.visibleEnemies;
			const farmTag=action?.intentTag;
			const ordinary=['等待补刀','保持补刀距离','推线'].includes(farmTag);
			if (['避开消耗','等待队友'].includes(farmTag) && move?.mode==='path_to' && !action.cast && !action.instantCast) {
				let rival, nearest=Infinity;
				for (const e of foes) {
					if (!e.hp || e.stasisTicks>0) continue;
					const exposure=gap(here,e)-margin(e);
					if (exposure<=20 && exposure<nearest && gap(move.target,e)>gap(here,e)) {
						rival=e; nearest=exposure;
					}
				}
				spacing=rival ? {id:rival.id,until:tick+8,margin:farmTag==='等待队友'?85:43} : undefined;
				return action;
			}
			if (!spacing) return action;
			if (ctx.sense.minions.some(m=>m.hp>0 && m.side!==(h.seatId[0]==='B'?'blue':'red') && gap(here,m)<=h.stats.attackRange+170 && m.hp<=ctx.math.estimateDamage('AA',m.id)+Math.max(m.nextHitDamage || 0,(m.incomingTowerDamagePerTick+m.incomingMinionDamagePerTick)*12))) {
				spacing=undefined; return action;
			}
			const rival=foes.find(e=>e.id===spacing.id && e.hp>0 && !e.stasisTicks);
			if (!rival || tick>=spacing.until || gap(here,rival)>margin(rival)+120 || action?.cast || action?.instantCast ||
					!ordinary) {
				spacing=undefined;
				return action;
			}
			if (move?.mode!=='path_to' || h.attackWindupTicks || h.hp<h.maxHp*.35) return action;
			const leg=ctx.nav.findPath(here,move.target)[0];
			if (!leg) return action;
			const length=hypot(leg.x-here.x,leg.y-here.y);
			const next=fight.offset(here,leg,min(length,h.stats.moveSpeed/10));
			const current=gap(here,rival), after=gap(next,rival);
			if (after>=current-1 || after>(rival.attackRange || 450)+spacing.margin || current<=(rival.attackRange || 450)+43) return action;
			const side=h.seatId[0]==='B'?'blue':'red';
			if (ctx.sense.activeSkillshots.some(s=>fight.threatens(s,side,here,8)) ||
					ctx.sense.structures.some(t=>t.hp>0 && t.side!==side && t.kind==='turret' && gap(here,t)<=800) ||
					foes.some(e=>e.hp>0 && e.id!==rival.id && gap(here,e)<=(e.attackRange || 450)+43)) return action;
			return {...action,move:stopMove(),intentTag:'保持补刀距离'};
		}
	};
}
exports.createAgent = () => stabilizeFarm(createCore());
const createCore = () => {
	let mem = {}, id, flow, micro, starter;
	return {
		blocksApproach(ctx,goal) { return mem.edgeTick===ctx.tick && crossesHazard(ctx,mem.edge,goal); },
		onMatchStart(init) { macro.reset?.(); base.reset(init); mem = {selfClass:init?.roster?.[init.seatId]?.class}; id = undefined; },
		onTick(ctx) {
			const {self:h,sense,tick,nav} = ctx;
			if (h.lolRules) fight.observe(ctx,mem);
			if (mem.channel) {
				const s = h.skills[mem.channel.slot];
				if (!s.charging && (s.charging === false || s.cooldownTicks > 0 || (h.lolRules && tick > mem.channel.tick)))
					delete mem.channel;
			}
			if (!h.hp) { delete mem.laneHoldReason; return {}; }
			if (h.teleportTicksRemaining) return {};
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
			if (order.role==='bot' && order.lanePhase && !order.defense && !order.request && !order.pitInvitation && signal.lowResources(h)) {
				if (mem.laneHoldReason && tick>=mem.laneHoldReason.until) delete mem.laneHoldReason;
				if (mem.laneHoldReason && h.hp<h.maxHp*.37 && (h.hp<h.maxHp*.30 || order.enemies.some(e=>order.dist(h.position,e.position)<=900))) {
					order.laneHoldReason='LOW_HP_MP';
					order.laneDisengage=true;
					order.diveCandidate=order.tpAnchor=undefined;
				}
			} else delete mem.laneHoldReason;
			order.lastRecallRequest = mem.lastRecallRequest;
			const action = base(ctx,order,openingItem);
			const finishTick = () => finish(ctx,action,order,mem);
			const waiting=order.role==='bot' && action.move?.mode==='stop' && !action.cast && !action.instantCast && ['保持补刀距离','等待补刀'].includes(action.intentTag);
			mem.farmWait=waiting ? (mem.farmWaitTick===tick-1 ? (mem.farmWait || 0)+1 : 1) : 0;
			mem.farmWaitTick=tick;
			if (mem.farmWait>=35 && !order.freeze && !order.defense && !order.epic && !order.request && !order.threatened && !order.minionAggro && !order.laneDisengage && !h.attackWindupTicks && !h.attackCooldownTicks && !h.blindedTicks && !h.castLockTicksRemaining && !ccLocked(h) && (h.resourceType!=='ammo' || h.resource>0) && order.safeLanding(h.position) && !sense.activeSkillshots.some(s=>fight.threatens(s,order.side,h.position,12))) {
				const period=round(1000/max(1,h.stats.attacksPerThousandTicks));
				const local=order.wave.filter(m=>m.hp>0 && order.dist(h.position,m.position)<=h.stats.attackRange+27 && order.safeFarm(m));
				const due=local.some(m=>m.hp<=ctx.math.estimateDamage('AA',m.id)+max(m.nextHitDamage || 0,(m.incomingTowerDamagePerTick+m.incomingMinionDamagePerTick)*(period+8)));
				const prep=!due && order.waveState!=='BOUNCE_IN' && order.waveState!=='SLOW_PUSH' && local.filter(m=>m.hp>2.6*ctx.math.estimateDamage('AA',m.id)+(m.incomingTowerDamagePerTick+m.incomingMinionDamagePerTick)*(period+8)).sort((a,b)=>b.hp-a.hp)[0];
				if (prep) {
					order.target=prep; order.holdForFarm=true;
					action.cast={slot:'AA',targetUnitId:prep.id}; action.intentTag='推兵进塔';
					mem.farmWait=0;
				}
			}
			if (h.recallTicksRemaining || order.returningToShop || order.leavingFountain || order.towerEscape || order.pitScreen || order.disengaging && action.move?.mode==='path_to' || action.move?.mode === 'recall' || order.freeSiege && order.hold && order.target && !order.target.seatId) return finishTick();
			if (order.laneDisengage) {
				if (h.lolRules && mem.retreat?.zoneId && action.move?.mode==='path_to') {
					const zone=sense.activeSkillshots.find(s=>s.id===mem.retreat.zoneId && s.side!==order.side && s.ticksToExpire>0 && s.geometry.center);
					if (zone) {
						const center=zone.geometry.center, distance=zone.geometry.radius+200;
						if (order.dist(h.position,center)<=distance) order.kiteOut=center;
						else order.zoneEdge={center,distance};
					}
				}
				return finishTick();
			}
			if (order.role==='bot' && !order.wave.some(m=>order.dist(h.position,m.position)<=1400) && !['保持补刀距离','等待补刀','接线过河'].includes(action.intentTag)) order.holdForFarm=false;
			const incomingShot = () => sense.activeSkillshots.some(s => fight.threatens(s,order.side,h.position,16));
			const atRiskInPit=order.pitMode && !order.secure && (incomingShot() || h.hp<h.maxHp*.42 && sense.visibleEnemies.some(e=>e.hp && order.dist(h.position,e.position)<=max(420,(e.attackRange || 450)+100)));
			if (atRiskInPit) {
				const dodge=require('./lane-safety').dodgeLane(ctx,order,fight.threatens,true);
				if (dodge) {
					action.move=dodge.move; action.intentTag=dodge.intentTag;
					if (action.cast?.targetUnitId===order.obj?.id) delete action.cast;
					return finishTick();
				}
				if (h.hp<h.maxHp*.42 && order.enemies.some(e=>order.dist(h.position,e.position)<=max(420,(e.attackRange || 450)+100))) {
					const nearest=order.enemies.slice().sort((a,b)=>order.dist(h.position,a.position)-order.dist(h.position,b.position))[0];
					const escape=fight.offset(h.position,nearest.position,-220);
					if (nav.isWalkable(escape) && order.safeLanding(escape) && !sense.activeSkillshots.some(s=>fight.threatens(s,order.side,escape,10))) {
						action.move=walkTo(escape); action.intentTag='龙坑拉开距离';
						if (action.cast?.targetUnitId===order.obj?.id) delete action.cast;
						return finishTick();
					}
				}
			}
			if (h.lolRules) fight.field(ctx,order,mem,action);
			if (order.kiteOut || order.pitApproach && !order.fieldTarget && !order.threatened) return finishTick();
			if (order.role==='bot' && order.holdForFarm && action.cast && ['补刀','技能补刀','塔下垫刀'].includes(action.intentTag) && !order.fieldTarget && !order.contestedPit && !order.defense && !order.enemies.some(e=>order.dist(h.position,e.position)<300)) return finishTick();
			if (order.ambushHoldFire || order.flankAt || order.zoneAt && !order.fieldTarget) {
				const pos=order.flankAt || order.zoneAt;
				action.move=pos && order.dist(h.position,pos)>85 ? walkTo(pos) : stopMove();
				delete action.cast; delete action.instantCast;
				return finishTick();
			}
			if (order.fieldTarget) {
				delete action.cast; delete action.instantCast;
				const f=fight(ctx,action,order,mem);
				fight.walk(f,f.enemy || order.fieldTarget);
				if (micro) micro(f,flow); else flow(f);
				if (!action.cast) f.aa(f.enemy || order.fieldTarget);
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
			const trueLh = action.intentTag === '补刀' || action.intentTag === '技能补刀' || action.intentTag?.startsWith('共享');
			const tGap = order.target?.lane ? gapTo(order.target) : Infinity;
			const recentlyCast=e=>e.observedCasts?.some(c=>tick-c.tick<=30);
			const inFaceFoe = Boolean(order.target?.lane && sense.visibleEnemies.some(e => e.hp > 0 && !order.protectedFoe?.(e) &&
				gapTo(e)+45 < tGap && (trueLh
					? (h.stats.attackRange < 350 ? gapTo(e) <= 145 && recentlyCast(e)
							: gapTo(e) <= 300 && (e.hp < e.maxHp*0.36 || recentlyCast(e)))
					: (gapTo(e) <= (h.stats.attackRange < 350 ? 220 : 380) ||
							gapTo(e) <= 480 && recentlyCast(e)))));
			const quietFarm=order.lanePhase && !order.defense && !order.epic && !order.pitInvitation && !order.request && !order.siege && !order.structureCover &&
				!sense.visibleEnemies.some(e=>e.hp && gapTo(e)<=1750) && !incomingShot() && order.waveState!=='FAST_CRASH' &&
				(order.holdForFarm || order.avoidTrade) && !inFaceFoe && !order.wave.some(m=>gapTo(m)<=1000 && m.hp<=ctx.math.estimateDamage('AA',m.id)*1.6);
			if ((order.laneDisengage || quietFarm || order.smiteApproach) &&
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
			const clearing = h.lolRules && order.obj && !order.stopPitBurn && !order.disengaging && !atRiskInPit &&
				(order.pitMode === 'burn' || order.pitMode === 'steal' || !order.contestedPit && order.target === order.obj && !order.threatened && !order.reinforce);
			if (!order.secure && !clearing && !channeling && !action.shopOp && minionEscape(ctx,action,order,mem)) return finishTick();
			if (order.secure) {
				action.instantCast = action.cast; delete action.cast;
				if (!h.attackCooldownTicks && !h.attackWindupTicks && gapTo(order.obj) <= h.stats.attackRange+68)
					action.cast = {slot:'AA',targetUnitId:order.obj.id};
			} else if (clearing && !channeling && !action.shopOp) {
				clearCamp(ctx,action,order,mem);
			} else if (!action.shopOp && !channeling && !clearing && (sense.visibleEnemies.some(e => e.hp > 0 && (!h.lolRules || gapTo(e) <= 1750)) ||
					(sense.activeSkillshots.length && (!h.lolRules || incomingShot())) ||
					ctx.allies.some(a => a.hp > 0 && a.hp < a.maxHp*0.5 && (!h.lolRules || gapTo(a) <= 1800)) ||
					h.lolRules && h.skills.R.rank && !h.skills.R.cooldownTicks && ctx.myHeroSpec.R.primitives.some(p=>p.id==='P16') &&
					sense.visibleEnemies.some(e=>e.hp && fight.beamAllowed(ctx,order,e)) && fight(ctx,action,order,mem).ready('R'))) {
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
				else if (farming) {
					if (!trueLh) waveClear(ctx,action,order,mem,f);
				}
				else if (order.role==='bot' && order.lanePhase && !inFaceFoe && !order.request && !order.epic && !order.defense &&
						(order.holdForFarm || order.avoidTrade || action.intentTag==='塔前控线') && !incomingShot()) {
					const foe=f.enemy || order.focus;
					const pressured=foe && gapTo(foe)<=(foe.attackRange || 450)+100;
					if (!action.cast && !action.instantCast && pressured && !order.finishBeforeRetreat && !order.protectedFoe?.(foe)) {
						const reach=foe.attackRange || 450, gap=gapTo(foe);
						if (h.hp>=h.maxHp*.52 && order.alliesNear>=order.enemiesNear && !order.avoidTrade && gap<=h.stats.attackRange+43 && f.aa(foe)) action.intentTag='近身还击';
						else if (action.move?.mode==='stop' && gap<=reach+43) {
							const p=f.offset(h.position,foe.position,-180);
							if (nav.isWalkable(p) && f.safe(p) && order.enemies.every(e=>order.dist(p,e.position)>=min(gapTo(e),(e.attackRange || 450)+55))) {
								action.move=walkTo(p); action.intentTag='避开消耗';
							}
						} else if (action.move?.mode==='path_to' && ['等待补刀','保持补刀距离'].includes(action.intentTag)) {
							const leg=nav.findPath(h.position,action.move.target)[0] || action.move.target;
							const next=f.offset(h.position,leg,min(order.dist(h.position,leg),h.stats.moveSpeed/10));
							if (!order.farmDue && gap>reach+43 && order.dist(next,foe.position)<=reach+43) action.move=stopMove();
						}
					}
					if (!action.cast && !pressured && !order.freeze) waveClear(ctx,action,order,mem,f);
				}
				else if (!(h.lolRules && order.target?.kind==='nexus' && h.hp>h.maxHp*0.35 &&
							gapTo(order.target)<=h.stats.attackRange+100 &&
							!incomingShot() &&
							(order.target.hp<=1500 || sense.minions.some(m=>m.hp && m.side===order.side && order.dist(m.position,order.target.position)<=800))) && (!order.hold || order.threatened || inFaceFoe) && !retainLaneAction(ctx,order,f)) {
					const laneAttack=inFaceFoe && f.enemy && order.target?.lane && action.cast?.slot === 'AA' ? action.cast : undefined;
					if (laneAttack) {
						delete action.cast;
						order.hold = false;
					}
					if (!order.hold) fight.walk(f,f.enemy);
					if (!order.hold && !order.disengaging) {
						if (micro) micro(f,flow); else flow(f);
					} else if (micro && id==='sivir') micro(f,flow);
					if (!order.hold && !action.cast && f.enemy) f.aa(f.enemy);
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
				if (!trueLh && !order.freeze) waveClear(ctx,action,order,mem);
			}
			if (clearing && order.pitMode && !atRiskInPit) return finishTick();
			if (id === 'yasuo' && !action.cast && !action.shopOp && !h.attackWindupTicks && !ccLocked(h) && h.skills.Q.rank &&
					!h.skills.Q.cooldownTicks && (h.skills.Q.stage || 0) < 2 && order.target?.lane && order.target.kind !== 'turret' &&
					sense.minions.includes(order.target) && gapTo(order.target) <= 450)
				action.cast = {slot:'Q',targetPos:order.target.position};
			if (h.resourceType === 'ammo' && !h.resource && action.cast?.slot === 'AA') delete action.cast;
			if (h.attackWindupTicks && action.move) action.move = stopMove();
			return finishTick();
		}
	};
};

{
	const createSeatAgent = module.exports.createAgent;
	module.exports.createAgent = () => require('./closing').wrap(createSeatAgent());
}
