const {min,max,round,hypot,abs} = Math;
const macro = require('./macro'), base = require('./base'), fight = require('./teamfight'), signal = require('./comms');
const survival = require('./survival'), visionCtl = require('./vision');
const {walkTo,stopMove,slots,summoner}=fight;
const {ccLocked,holdStationaryChannel, applySurvivalAndActives, applySustainAndToggles} = survival;
const {clearWard, vision} = visionCtl;
const archetypes = require('./roles'), specialists = require('./specialists');
const campSpells = ['P01','P02','P03','P04','P05','P06','P11','P19','P24'];
function clearCamp(ctx,action,order,mem) {
	const h = ctx.self, camp = order.obj;
	const campGap=order.dist(h.position,camp.position), jungler=order.role==='jungle';
	const foeAtCamp=()=>ctx.sense.visibleEnemies.some(e=>e.hp>0 && order.dist(e.position,camp.position)<=1500);
	const epic = require('./jungle').pits[camp.kind], jungle = jungler || (ctx.tick >= 16800 && order.role !== 'support');
	const epicThreat = epic && (order.contestedPit || order.pitMode === 'peel' || ctx.sense.visibleEnemies.some(e => e.hp > 0 &&
		(order.dist(e.position,h.position) <= 1600 || order.dist(e.position,camp.position) <= 1600)));
	if ((!epic && (h.groveInteractionRange || !jungle || action.move?.mode !== 'stop' && (!jungler || order.threatened || action.intentTag!=='清野')) ||
			epic && (epicThreat || camp.hp >= camp.maxHp && !(jungler && campGap <= 550))) ||
			order.hold || action.cast || h.attackWindupTicks || !camp.hp ||
			campGap > (camp.kind === 'baron' ? 955 : camp.kind === 'voidgrubs' ? 700 : epic || camp.kind === 'scuttle' ? 650 : 950) ||
			camp.hp <= ctx.math.estimateDamage('AA',camp.id)) return;
	if (camp.homeSide && action.move?.mode === 'path_to') {
		const home = require('./jungle').home(camp);
		if (action.move.target.x === home.x && action.move.target.y === home.y && order.dist(camp.position,home) > 550) return;
	}
	const f = fight(ctx,action,order,mem);
	const form = f.primitive('R','P28');
	if (form && !form.durationTicks && form.attackRange && f.use('R',camp)) return;
	for (const slot of ['Q','E','W']) {
		const state = h.skills[slot], skill = ctx.myHeroSpec[slot], parts = skill.primitives, primary=parts[0];
		if (!state.rank || state.cooldownTicks) continue;
		if (state.recastUntil > ctx.tick) {
			const p23 = parts.find(p => p.id === 'P23');
			if (p23 && (p23.followup.kind === 'detonate' || p23.followup.kind === 'dash_to_mark' && !order.threatened && order.safeLanding(camp.position)) && f.cast(slot,camp)) return;
			continue;
		}
		const manaFloor = jungler ? (epic ? 0.20 : camp.homeSide === order.side && !order.threatened ? 0.16 : 0.30) : jungle ? 0.35 : 0.45;
		if (h.resourceType === 'mana' && h.mana - (skill.manaCostByRank[state.rank-1] || 0) < h.maxMana * manaFloor ||
				epic && skill.cooldownTicksByRank[state.rank-1] > 280) continue;
		if (!order.threatened && skill.targeting==='unit' && skill.targetTeam!=='ally' && primary?.id==='P07' && primary.damage &&
				(!epic || campGap <= 320 && !foeAtCamp()) &&
				!parts.some(p=>p.id==='P14' || p.id==='P27') && order.safeLanding(camp.position) && f.cast(slot,camp)) return;
		if (skill.targeting === 'self' && primary?.id === 'P29' && primary.onHitDamage && f.use(slot,camp)) return;
		if (form?.formId === 'cougar' && h.transformedUntil > ctx.tick && primary?.id === 'P07' && f.use(slot,camp)) return;
		if (!order.threatened && primary?.id === 'P20' && primary.damage && campGap <= 280 &&
				!foeAtCamp() &&
				order.safeLanding(camp.position) && f.cast(slot,camp)) return;
		if (!parts.some(p => campSpells.includes(p.id) && !p.heroesOnly && (p.damage || p.stages)) ||
				parts.some(p => ['P07','P08','P09','P14','P15','P20','P26'].includes(p.id))) continue;
		if (skill.targetTeam === 'ally' || !skill.targetTeam && primary?.id === 'P17' && skill.targeting === 'unit' && !parts.some(p => p.id === 'P02')) {
			const blast = parts.find(p => p.id === 'P04');
			if (blast && campGap <= (blast.radius || 280)+35 && f.cast(slot,h)) return;
			continue;
		}
		if (f.cast(slot,camp)) return;
	}
}
const notForWaves = ['P03','P09','P10','P12','P13','P15','P16','P17','P21','P25','P28'];
const mobility = ['P07','P08','P14','P20','P26'];
const baseStructure = id => /-(crystal|inhibitor|nexus)$|-gate-/.test(id || '');
function segmentGap(p,a,b) {
	const dx = b.x-a.x, dy = b.y-a.y, len2 = dx*dx+dy*dy;
	const t = len2 ? max(0,min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/len2)) : 0;
	return hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
}
function waveShape(f,slot) {
	const parts = f.kit[slot].primitives, st = f.stage(slot)?.geometry;
	if (st) return st;
	const p = parts.find(p => ['P02','P04','P05','P06','P11','P19'].includes(p.id) && !p.heroesOnly && p.damage);
	if (!p) return null;
	if (p.id === 'P02' || p.id === 'P11') return {shape:'line',range:p.range,width:p.width};
	if (p.id === 'P06') return {shape:'cone',range:p.range,angleDeg:p.angleDeg};
	if (p.id === 'P05' || f.kit[slot].targeting === 'self') return {shape:'self',radius:p.radius};
	return {shape:'circle',radius:p.radius};
}
function shapeHits(f,shape,aim,foes) {
	const here = f.here, d = f.dist(here,aim) || 1;
	if (shape.shape === 'line') {
		const end = {x:here.x+(aim.x-here.x)*shape.range/d,y:here.y+(aim.y-here.y)*shape.range/d};
		return foes.filter(m => segmentGap(m.position,here,end) <= shape.width/2+27);
	}
	if (shape.shape === 'cone') {
		const cos = Math.cos(min(Math.PI,shape.angleDeg*Math.PI/360));
		return foes.filter(m => {
			const r = f.dist(here,m.position);
			return r <= shape.range+27 && (r <= 27 || ((m.position.x-here.x)*(aim.x-here.x)+(m.position.y-here.y)*(aim.y-here.y))/(r*d) >= cos);
		});
	}
	const center = shape.shape === 'self' || shape.shape === 'ring' ? here : aim;
	return foes.filter(m => f.dist(center,m.position) <= shape.radius+27);
}
/** Spend spells on minions: lane last hits during laning, wave clears while pushing or defending the base. */
function waveClear(ctx,action,order,mem,f) {
	if (action.cast?.slot==='AA' && ctx.sense.structures.some(t=>t.id===action.cast.targetUnitId)) return false;
	const h = ctx.self;
	if (!h.lolRules || action.cast && action.cast.slot !== 'AA' || action.instantCast || h.attackWindupTicks || ccLocked(h)) return false;
	const near = ctx.sense.minions.filter(m => m.hp > 0 && m.side !== order.side && order.dist(h.position,m.position) <= 1000);
	if (!near.length) return false;
	const sieging = near.filter(m => (m.kind === 'super' || m.kind === 'siege') && m.targetId?.startsWith(order.side+'-') && baseStructure(m.targetId));
	const laning = order.lanePhase && !order.defense && !sieging.length;
	const aaHit = m => ctx.math.estimateDamage('AA',m.id);
	const cannonLow = near.some(m => m.kind === 'siege' && m.hp <= max(aaHit(m)*2,m.maxHp*0.35));
	const lowCount = laning ? near.filter(m => m.hp <= aaHit(m)*1.6).length : 0;
	const crowd = near.filter(m => order.dist(h.position,m.position) <= 750).length, crash = order.waveState === 'FAST_CRASH';
	if (laning ? lowCount < 2 && !cannonLow && !(crash && crowd >= 3) : crowd < 3 && !sieging.length && !(crash && crowd >= 2)) return false;
	f ||= fight(ctx,action,order,mem);
	const maxMana = h.maxMana || 0, cost = slot => ctx.myHeroSpec[slot].manaCostByRank[h.skills[slot].rank-1] || 0;
	const floor = slot => laning ? max(maxMana*0.3,['Q','W','E'].filter(k => k !== slot && h.skills[k].rank).reduce((s,k) => s+cost(k),0))
		: order.criticalBase ? 0 : maxMana*0.18;
	const slotsToTry = order.criticalBase && sieging.length ? ['Q','W','E','R'] : ['Q','W','E'];
	for (const slot of slotsToTry) {
		const skill = ctx.myHeroSpec[slot], parts = skill.primitives;
		if (!f.ready(slot) || skill.targetTeam === 'ally' || f.recast(slot) || parts.some(p => notForWaves.includes(p.id) || p.heroesOnly)) continue;
		if (h.resourceType === 'mana' && h.mana-cost(slot) < floor(slot)) continue;
		const shape = waveShape(f,slot);
		if (slot === 'R' && !(shape && skill.cooldownTicksByRank[h.skills.R.rank-1] <= 1200)) continue;
		const reach = f.reach(slot);
		const dash = parts.some(p => mobility.includes(p.id));
		if (shape) {
			let best, hits = [];
			for (const m of near) {
				if (shape.shape !== 'self' && f.gapTo(m) > reach) continue;
				const got = shapeHits(f,shape,m.position,near);
				if (got.length > hits.length || got.length === hits.length && best && m.hp < best.hp) { hits = got; best = m; }
				if (shape.shape === 'self') break;
			}
			if (!best) continue;
			const heavy = hits.some(m => m.kind === 'siege' || m.kind === 'super');
			const kills = laning ? hits.filter(m => ctx.math.estimateDamage(slot,m.id) >= m.hp) : [];
			const lastHits = kills.length >= 2 || kills.some(m => m.kind === 'siege');
			const worth = laning ? lastHits || crash && hits.length >= 3 : hits.length >= 3 || heavy && sieging.length || crash && hits.length >= 2;
			if (!worth || dash && (order.threatened || !f.safe(best.position))) continue;
			if (shape.shape === 'self' ? f.cast(slot) : f.cast(slot,skill.targeting==='unit'?best:undefined,best.position)) {
				action.intentTag = lastHits ? '技能补刀' : sieging.length ? '技能守家清兵' : '技能清兵';
				return true;
			}
			continue;
		}
		if (dash && order.threatened) continue;
		const blocked = parts.find(p => p.id === 'P01');
		const prey = near.filter(m => f.gapTo(m) <= reach && (m.kind === 'siege' || m.kind === 'super' || m.hp > aaHit(m) || f.gapTo(m) > h.stats.attackRange+60) &&
			ctx.math.estimateDamage(slot,m.id) >= m.hp && (!dash || f.safe(m.position)) &&
			(!blocked || !near.some(o => o !== m && f.gapTo(o) < f.gapTo(m) && segmentGap(o.position,f.here,m.position) <= blocked.width/2+27)))
			.sort((a,b) => (b.kind === 'siege' || b.kind === 'super') - (a.kind === 'siege' || a.kind === 'super') || a.hp-b.hp)[0];
		if (prey && (blocked ? f.cast(slot,prey,prey.position) : f.cast(slot,prey))) {
			action.intentTag = laning ? '技能补刀' : '技能清兵';
			return true;
		}
	}
	return false;
}
/** Low on health and swarmed by minions with no champion around: leave with a mobility spell. */
function minionEscape(ctx,action,order,mem) {
	const h = ctx.self;
	if (!h.lolRules || action.instantCast || h.attackWindupTicks || ccLocked(h) || h.hp >= h.maxHp*0.3) return false;
	const on = ctx.sense.minions.filter(m => m.hp > 0 && m.side !== order.side && m.targetId === h.id);
	if (on.length < 3 && !on.some(m => m.kind === 'super' || m.kind === 'siege')) return false;
	if (ctx.sense.visibleEnemies.some(e => e.hp > 0 && order.dist(h.position,e.position) <= 1200)) return false;
	const f = fight(ctx,action,order,mem), home = order.fountain, planned = action.cast;
	const gap = order.dist(h.position,home) || 1;
	for (const slot of ['E','W','Q','R']) {
		const skill = ctx.myHeroSpec[slot], move = skill.primitives.find(p => p.id === 'P08' || p.id === 'P14' || p.id === 'P07' && skill.targeting !== 'unit');
		if (!move || !f.ready(slot) || skill.targetTeam === 'ally') continue;
		if (move.id === 'P14') { if (f.cast(slot)) break; continue; }
		if (move.id === 'P08') {
			const from = on.filter(m => f.gapTo(m) <= move.range).sort((a,b) => order.dist(b.position,home)-order.dist(a.position,home))[0];
			const g = from && f.gapTo(from);
			if (!g) continue;
			const land = {x:round(h.position.x+(h.position.x-from.position.x)*move.vaultDistance/g),y:round(h.position.y+(h.position.y-from.position.y)*move.vaultDistance/g)};
			if (ctx.nav.isWalkable(land) && order.safeLanding(land) && f.cast(slot,from)) break;
			continue;
		}
		const step = min(gap,move.dashDistance || f.reach(slot));
		const land = {x:round(h.position.x+(home.x-h.position.x)*step/gap),y:round(h.position.y+(home.y-h.position.y)*step/gap)};
		if (ctx.nav.isWalkable(land) && order.safeLanding(land) && f.cast(slot,undefined,land,Infinity)) break;
	}
	if (!action.cast || action.cast === planned) return false;
	action.move = walkTo(home);
	action.intentTag = '脱离兵线围攻';
	return true;
}
function retainLaneAction(ctx,order,f) {
	const h=ctx.self, enemy=f.enemy;
	if (!order.declinedTrade || !order.lanePhase || order.role==='jungle' || !enemy || !order.wave.length) return false;
	if (order.defense || order.epic || order.reinforce || order.request || order.spikeLead || h.level>enemy.level) return false;
	if (order.alliesNear>order.enemiesNear || h.hp/h.maxHp>enemy.hp/enemy.maxHp+0.18 || enemy.airborneTicks>0) return false;
	if (f.ally || f.incoming()) return false;
	return !order.enemies.some(e=>order.dist(h.position,e.position)<=(e.attackRange || 450)+65 &&
		e.observedCasts.some(c=>ctx.tick-c.tick<=6));
}
function crossesHazard(ctx,edge,goal) {
	const p=ctx.self.position, leg=ctx.nav.findPath(p,goal)[0] || goal;
	const dx=leg.x-p.x, dy=leg.y-p.y;
	const step=min(1,(ctx.self.stats.moveSpeed/10+2)/(hypot(dx,dy) || 1));
	return hypot(p.x+dx*step-edge.center.x,p.y+dy*step-edge.center.y)<=edge.distance;
}
function skirtHazard(ctx,order,goal) {
	const p=ctx.self.position;
	if (!order.hold || !order.threatened ||
			![order.retreat,order.fountain].some(t=>t && order.dist(t,goal)<1)) return stopMove();
	const c=order.zoneEdge.center, dx=p.x-c.x, dy=p.y-c.y;
	const along=dx*(goal.y-p.y)-dy*(goal.x-p.x);
	const step=ctx.self.stats.moveSpeed/10+2, length=hypot(dx,dy);
	if (!length || !along) return stopMove();
	const k=(along>0 ? step : -step)/length;
	const next={x:round(p.x-dy*k),y:round(p.y+dx*k)};
	if (order.dist(next,goal)>=order.dist(p,goal) || order.dist(next,c)<=order.zoneEdge.distance ||
			!ctx.nav.isWalkable(next) || !order.safeLanding(next)) return stopMove();
	return {mode:'step_dir',dir:{x:next.x-p.x,y:next.y-p.y}};
}
function finish(ctx,action,order,mem) {
	const h = ctx.self;
	if (h.lolRules && h.recallTicksRemaining && !action.move) return action;
	if (!h.lolRules || action.move?.mode !== 'recall') {
		applySurvivalAndActives(ctx,action,order);
		if (!clearWard(ctx,action,order,mem)) vision(ctx,action,order,mem);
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
function stabilizeFarm(agent) {
	let spacing;
	return {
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
			if (action?.intentTag==='避开消耗' && move?.mode==='path_to' && !action.cast && !action.instantCast) {
				let rival, nearest=Infinity;
				for (const e of foes) {
					if (!e.hp || e.stasisTicks>0) continue;
					const exposure=gap(here,e)-margin(e);
					if (exposure<=20 && exposure<nearest && gap(move.target,e)>gap(here,e)) {
						rival=e; nearest=exposure;
					}
				}
				spacing=rival ? {id:rival.id,until:tick+12} : undefined;
				return action;
			}
			if (!spacing) return action;
			const rival=foes.find(e=>e.id===spacing.id && e.hp>0 && !e.stasisTicks);
			if (!rival || tick>=spacing.until || gap(here,rival)>margin(rival)+120 || action?.cast || action?.instantCast ||
					!['等待补刀','保持补刀距离'].includes(action?.intentTag)) {
				spacing=undefined;
				return action;
			}
			if (move?.mode!=='path_to' || h.attackWindupTicks || h.hp<h.maxHp*.35) return action;
			const leg=ctx.nav.findPath(here,move.target)[0];
			if (!leg) return action;
			const length=hypot(leg.x-here.x,leg.y-here.y);
			const next=fight.offset(here,leg,min(length,h.stats.moveSpeed/10));
			const current=gap(here,rival), after=gap(next,rival);
			if (after>=current-1 || after>margin(rival) || current<=(rival.attackRange || 450)+43) return action;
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
			order.reply = signal.reply(ctx,order);
			if (order.role==='bot' && order.lanePhase && !order.defense && !order.request && !order.pitInvitation && signal.lowResources(h)) {
				if (order.reply?.reason==='LOW_HP_MP' && !mem.laneHoldReason) mem.laneHoldReason={until:tick+120};
				if (mem.laneHoldReason && tick>=mem.laneHoldReason.until) delete mem.laneHoldReason;
				if (mem.laneHoldReason && h.hp<h.maxHp*.37 && (h.hp<h.maxHp*.30 || order.enemies.some(e=>order.dist(h.position,e.position)<=900))) {
					order.laneHoldReason='LOW_HP_MP';
					order.laneDisengage=true;
					order.diveCandidate=order.tpAnchor=undefined;
				}
			} else delete mem.laneHoldReason;
			order.lastRecallRequest = mem.lastRecallRequest;
			const action = base(ctx,order,openingItem);
			if (order.reply) action.commsOp=order.reply;
			const finishTick = () => finish(ctx,action,order,mem);
			if (h.recallTicksRemaining || order.returningToShop || order.leavingFountain || order.towerEscape || action.move?.mode === 'recall') return finishTick();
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
			const incomingShot = () => sense.activeSkillshots.some(s => fight.threatens(s,order.side,h.position,16));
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
			const clearing = h.lolRules && order.obj && (order.pitMode === 'burn' || order.pitMode === 'steal' || !order.contestedPit && order.target === order.obj && !order.threatened && !order.reinforce);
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
					h.lolRules && sense.visibleEnemies.length && ctx.myHeroSpec.R.primitives.some(p => p.id === 'P16') && fight(ctx,action,order,mem).ready('R'))) {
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
							if (order.dist(next,foe.position)<min(gap,reach+55)) action.move=stopMove();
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
					if (micro) micro(f,flow); else if (!order.hold) flow(f);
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
			if (clearing && order.pitMode) return finishTick();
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
