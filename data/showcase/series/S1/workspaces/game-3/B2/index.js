const {min,max,round,hypot,abs} = Math;
const macro = require('./macro'), base = require('./base'), fight = require('./teamfight'), signal = require('./comms');
const survival = require('./survival'), visionCtl = require('./vision');
const {walkTo,stopMove,slots,summoner}=fight;
const {ccLocked,holdStationaryChannel, applySurvivalAndActives, applySustainAndToggles} = survival;
const {clearWard, vision} = visionCtl;
const archetypes = require('@arena/sdk/roles'), specialists = require('./specialists');
const { campSpells, notForWaves, mobility, baseStructure, segmentGap, waveShape, shapeHits, waveClear, minionEscape, crossesHazard, skirtHazard } = require('@arena/sdk/wave-hazard');
function clearCamp(ctx,action,order,mem) {
	const h = ctx.self, camp = order.obj;
	const campGap=order.dist(h.position,camp.position), jungler=order.role==='jungle';
	const foeAtCamp=()=>ctx.sense.visibleEnemies.some(e=>e.hp>0 && order.dist(e.position,camp.position)<=1500);
	const epic = require('./jungle').pits[camp.kind], jungle = jungler || (ctx.tick >= 16800 && order.role !== 'support');
	const epicThreat = epic && (order.contestedPit || order.pitMode === 'peel' || ctx.sense.visibleEnemies.some(e => e.hp > 0 &&
		(order.dist(e.position,h.position) <= 1600 || order.dist(e.position,camp.position) <= 1600)));
	if ((!epic && (!jungle || action.move?.mode !== 'stop' && (!jungler || order.threatened || action.intentTag!=='清野')) ||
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
		if (h.championId === 'nunu' && slot === 'W') continue;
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
		applySurvivalAndActives(ctx,action,order);
		const smiteFar = order.smiteApproach && action.move?.mode === 'path_to' && !action.cast && !action.instantCast && (!order.obj || order.dist(h.position, order.obj.position) > 650);
		if (smiteFar) {
			const keepMove = action.move;
			vision(ctx,action,order,mem);
			const closer = action.move?.target && order.obj && keepMove.target && order.dist(action.move.target, order.obj.position) + 120 < order.dist(keepMove.target, order.obj.position);
			if (!closer && (!action.cast || action.move?.target && order.obj && keepMove.target && order.dist(action.move.target, order.obj.position) > order.dist(keepMove.target, order.obj.position) + 180)) action.move = keepMove;
		} else if (!order.smiteApproach && !clearWard(ctx,action,order,mem)) vision(ctx,action,order,mem);
		if (!order.returningToShop && !order.towerEscape) {
			if (order.kiteOut) {
				const p=order.kiteOut;
				action.move={mode:'step_dir',dir:{x:h.position.x-p.x,y:h.position.y-p.y}};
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
	if (order.stopPitBurn && !order.secure && order.obj) for (const key of ['cast','instantCast']) if (action[key]?.targetUnitId===order.obj.id) delete action[key];
	if (action.move?.mode === 'recall') mem.lastRecallRequest = ctx.tick;
	if (h.championId==='aurelion_sol' && action.cast?.slot==='Q' && action.cast.targetPos) mem.breathAim=action.cast.targetPos;
	if (ctx.acceptedCasts) {
		mem.proposalTick = ctx.tick;
		mem.proposal = action.cast;
		mem.instantProposal = action.instantCast;
	}
	return action;
}
exports.createAgent = () => {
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
				if (mem.snowUntil !== h.skills.W.activeUntil) {
					mem.snowUntil = h.skills.W.activeUntil;
					mem.snowTick = tick;
					mem.snowHp = h.hp;
				}
				const order = macro(ctx, ctx.playbook);
				const dropped = h.hp < (mem.snowHp ?? h.hp) - h.maxHp * 0.12;
				const foeGap = e => hypot(e.position.x-h.position.x, e.position.y-h.position.y);
				const foes = sense.visibleEnemies.filter(e => e.hp > 0 && foeGap(e) <= 1400 && (!order.safeLanding || order.safeLanding(e.position)) &&
					sense.visibleEnemies.filter(t => t.hp > 0 && hypot(t.position.x-e.position.x, t.position.y-e.position.y) <= 700).length <=
					1 + ctx.allies.filter(a => a.hp > 0 && order.dist(a.position, e.position) <= 900).length);
				const target = dropped ? undefined : (foes.find(e => e.id === mem.snowTarget) || foes.reduce((best,e) => !best || foeGap(e) < foeGap(best) ? e : best, undefined));
				const snow = {};
				if (dropped) snow.cast = {slot:'W'};
				else if (target) {
					mem.snowTarget = target.id;
					const dx = target.position.x-h.position.x, dy = target.position.y-h.position.y;
					const gap = hypot(dx,dy) || 1, age = tick-(mem.snowTick ?? tick);
					const radius = 118+min(125,age*1.25), speed = 17+min(20,age*0.2);
					const vx = target.velocity.x, vy = target.velocity.y;
					const outward = (dx*vx+dy*vy)/gap, lateral = abs(dx*vy-dy*vx)/gap;
					const lead = min(8,max(0,(gap-radius)/speed));
					const dir = {x:round(dx+vx*lead),y:round(dy+vy*lead)};
					snow.move = {mode:'step_dir',dir};
					const escaping = outward > 37 && gap > radius+speed;
					const crossing = gap <= radius+speed*3 && lateral > speed && hypot(dx+vx*3,dy+vy*3) > gap;
					if (age>2 && (escaping || crossing)) snow.cast = {slot:'W',targetPos:target.position};
				} else {
					let near, nearGap = Infinity;
					for (const m of sense.monsters) {
						if (!(m.hp > 0)) continue;
						const g = hypot(m.position.x-h.position.x,m.position.y-h.position.y);
						if (g < nearGap) { nearGap = g; near = m; }
					}
					const age = tick-(mem.snowTick ?? tick);
					if ((near && nearGap <= 220) || (!(near && nearGap <= 700) && age > 6)) snow.cast = {slot:'W'};
					else if (near && nearGap <= 700) snow.move = {mode:'step_dir',dir:{x:round(near.position.x-h.position.x),y:round(near.position.y-h.position.y)}};
				}
				const smiteSlot = summoner(h, ['smite']);
				const secure = smiteSlot && base.smiteTarget(ctx);
				applySurvivalAndActives(ctx, snow, order);
				if (secure && !snow.instantCast) snow.instantCast = {slot:smiteSlot,targetUnitId:secure.id};
				applySustainAndToggles(ctx, snow, order, mem);
				return snow;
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
			const finishTick = () => (mem.prevFarmHp = h.hp, finish(ctx,action,order,mem));
			if (h.recallTicksRemaining || order.returningToShop || order.towerEscape || action.move?.mode === 'recall') return finishTick();
			if (order.preEpicMarch && (h.hp + 24 < (mem.prevFarmHp ?? h.hp) || sense.visibleEnemies.some(e => e.hp > 0 && order.dist(h.position, e.position) <= (e.attackRange || 550) + 70))) {
				order.preEpicMarch = false; order.hold = false;
			}
			if (h.lolRules && !order.secure && !order.smiteApproach && !order.defense && !order.criticalBase && !order.preEpicMarch) fight.field(ctx,order,mem,action);
			if (order.ambushHoldFire || (order.flankAt || order.zoneAt) && !order.fieldTarget) {
				const pos=order.flankAt || order.zoneAt;
				action.move=pos && order.dist(h.position,pos)>85 ? walkTo(pos) : stopMove();
				delete action.cast; delete action.instantCast;
				applySurvivalAndActives(ctx,action,order);
				if ((action.instantCast || action.cast) && order.ambushHoldFire) order.ambushHoldFire=false;
				order.guardMove?.(action);
				order.guardCasts?.(action);
				return action;
			}
			if (order.fieldTarget) {
				const keepDash = order.disengaging ? action.instantCast : undefined;
				delete action.cast; delete action.instantCast;
				if (keepDash) action.instantCast = keepDash;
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
			const incomingShot = () => sense.activeSkillshots.some(s => !(s.geometry && s.geometry.shape==='line' && (s.geometry.width||0)<=18) && fight.threatens(s,order.side,h.position,16));
			const trueLh = action.intentTag === '补刀' || action.intentTag === '技能补刀' || action.intentTag?.startsWith('共享');
			const tGap = order.target?.lane ? gapTo(order.target) : Infinity;
			const recentlyCast=e=>e.observedCasts?.some(c=>tick-c.tick<=30);
			const farmDamaged = h.hp < (mem.prevFarmHp ?? h.hp);
			mem.prevFarmHp = h.hp;
			const faceNow = Boolean(((action.move?.mode === 'stop' || farmDamaged) && sense.visibleEnemies.some(e => e.hp > 0 && !order.protectedFoe?.(e) && gapTo(e) <= (e.attackRange || 450) + 65)) || (order.target?.lane && sense.visibleEnemies.some(e => e.hp > 0 && !order.protectedFoe?.(e) &&
				gapTo(e)+45 < tGap && (trueLh
					? (h.stats.attackRange < 350 ? gapTo(e) <= 145 && recentlyCast(e)
							: gapTo(e) <= 300 && (e.hp < e.maxHp*0.36 || recentlyCast(e)))
					: (gapTo(e) <= (h.stats.attackRange < 350 ? 220 : 380) ||
							gapTo(e) <= 480 && recentlyCast(e))))));
			if (faceNow) mem.faceUntil = tick + 40;
			const inFaceFoe = faceNow || mem.faceUntil > tick && sense.visibleEnemies.some(e => e.hp > 0 && !order.protectedFoe?.(e) && gapTo(e) <= (e.attackRange || 450) + 240);
			if ((order.laneDisengage || order.lanePhase && (order.holdForFarm || order.avoidTrade) && !inFaceFoe || order.smiteApproach || order.preEpicMarch) &&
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
			let underDive = incomingShot() || h.hp < h.maxHp * 0.4 && sense.visibleEnemies.some(e => e.hp > 0 && gapTo(e) <= (e.attackRange || 550) + 65);
			let commitWindow = false;
			if (h.lolRules && order.epic && order.obj && order.obj.hp > 0) {
				const bill = require('@arena/sdk/tower-safety').inspectPit(ctx, order.obj);
				commitWindow = !!bill.inCommitFinishWindow;
				if (bill.shouldTurnAndFight && !commitWindow) underDive = true;
			}
			const clearing = h.lolRules && order.obj && !(underDive && !commitWindow) && (order.pitMode === 'burn' || order.pitMode === 'steal' || !order.contestedPit && order.target === order.obj && !order.threatened && !order.reinforce);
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
				else if (farming) waveClear(ctx,action,order,mem,f);
				else if (!(h.lolRules && order.target?.kind==='nexus' && h.hp>h.maxHp*0.35 &&
							gapTo(order.target)<=h.stats.attackRange+100 &&
							!incomingShot() &&
							(order.target.hp<=1500 || sense.minions.some(m=>m.hp && m.side===order.side && order.dist(m.position,order.target.position)<=800))) && (!order.hold || inFaceFoe || order.contestedPit || order.defense || order.request && order.alliesNear + 1 >= order.enemiesNear) && !retainLaneAction(ctx,order,f)) {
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
				waveClear(ctx,action,order,mem);
			}
			if (clearing && order.pitMode && !(underDive && !commitWindow)) return finishTick();
			if (id === 'yasuo' && !action.cast && !action.shopOp && !h.attackWindupTicks &&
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
