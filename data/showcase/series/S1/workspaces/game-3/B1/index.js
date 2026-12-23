const {min,max,round,hypot,abs} = Math;
const macro = require('./macro'), base = require('./base'), fight = require('./teamfight'), signal = require('./comms');
const survival = require('./survival'), visionCtl = require('./vision');
const {walkTo,stopMove,slots,summoner}=fight;
const {ccLocked,holdStationaryChannel, applySurvivalAndActives, applySustainAndToggles} = survival;
const {clearWard, vision} = visionCtl;
const archetypes = require('@arena/sdk/roles'), specialists = require('./specialists');
const { campSpells, notForWaves, mobility, baseStructure, segmentGap, waveShape, shapeHits, clearCamp, waveClear, minionEscape, crossesHazard, skirtHazard } = require('@arena/sdk/wave-hazard');
const decision = require('@arena/sdk/decision');
const isRealSkillshot = s => !(s.geometry && s.geometry.shape === 'line' && (s.geometry.width || 0) <= 18);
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
		if (!order.secure && !action.instantCast && !action.shopOp && !(h.stasisTicks > 0) &&
				!(h.suppressedTicks > 0 || h.tauntedTicks > 0 || h.polymorphedTicks > 0)) {
			const ignite = summoner(h, ['ignite']);
			if (ignite) {
				const ignDmg = (12 + h.level * 3) * 5;
				const dying = h.hp + h.shield <= h.maxHp * 0.28;
				const foes600 = ctx.sense.visibleEnemies.filter(e => e.hp > 0 && !(e.stasisTicks > 0) &&
					!(ctx.tactics?.stasisTicks?.(e.id) > 0) && order.dist(h.position, e.position) <= 600);
				const ignTarget = foes600.find(e => e.hp + e.shield <= ignDmg) ||
					(dying && foes600.sort((a, b) => a.hp - b.hp)[0]);
				if (ignTarget) action.instantCast = { slot: ignite, targetUnitId: ignTarget.id };
			}
		}
		if (!clearWard(ctx,action,order,mem)) vision(ctx,action,order,mem);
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
			if (!order.kiteOut && order.zoneEdge) {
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
			const blockedZone=order.kiteOut && (mem.retreat?.zoneId || mem.retreat?.id);
			if (blockedZone && blockedZone===mem.towerExitZone) action.move=walkTo(order.retreat || order.fountain);
			else mem.towerExitZone=undefined;
			order.guardMove?.(action);
			if (blockedZone && action.move?.mode==='stop' && order.fountain && !mem.towerExitZone) {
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
			const finishTick = () => (mem.prevFarmHp = h.hp, finish(ctx,action,order,mem));
			const tookDmg = h.hp < (mem.prevFarmHp ?? h.hp);
			if (h.recallTicksRemaining || order.returningToShop || order.towerEscape || action.move?.mode === 'recall') return finishTick();
			if (h.lolRules) fight.field(ctx,order,mem,action);
			const flankThreat = tookDmg || order.waitingUnderFire?.(ctx) ||
				sense.visibleEnemies.some(e => e.hp > 0 && order.dist(h.position, e.position) <= h.stats.attackRange + 150);
			if (flankThreat) {
				mem.flankThreatUntil = tick + 35;
				if (mem.flank) mem.flank.exposedUntil = max(mem.flank.exposedUntil || 0, tick + 35);
			}
			if (flankThreat || tick < (mem.flankThreatUntil || 0)) { delete order.flankAt; delete order.zoneAt; delete order.ambushHoldFire; }
			if (order.ambushHoldFire || order.flankAt || order.zoneAt && !order.fieldTarget) {
				const pos=order.flankAt || order.zoneAt;
				action.move=pos && order.dist(h.position,pos)>85 ? walkTo(pos) : stopMove();
				delete action.cast; delete action.instantCast;
				order.guardMove?.(action); return finishTick();
			}
			if (order.fieldTarget && !order.defense && !order.criticalBase) {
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
			const incomingShot = () => sense.activeSkillshots.some(s => isRealSkillshot(s) && fight.threatens(s,order.side,h.position,16));
			const trueLh = action.intentTag === '补刀' || action.intentTag === '技能补刀' || action.intentTag?.startsWith('共享');
			const tGap = order.target?.lane ? gapTo(order.target) : Infinity;
			const recentlyCast=e=>e.observedCasts?.some(c=>tick-c.tick<=30);
			const passiveFarmTag = ['等待补刀','保持补刀距离','控线安全距离','为射手控线'].includes(action.intentTag);
			const farmDamaged = tookDmg || Boolean(order.waitingUnderFire?.(ctx));
			const enterInFace = Boolean(((action.move?.mode === 'stop' || farmDamaged) && sense.visibleEnemies.some(e => e.hp > 0 && !order.protectedFoe?.(e) && gapTo(e) <= (e.attackRange || 450) + 55)) || ((order.target?.lane || passiveFarmTag) && sense.visibleEnemies.some(e => e.hp > 0 && !order.protectedFoe?.(e) &&
				(!order.target?.lane || gapTo(e)+45 < tGap) && (trueLh
					? (h.stats.attackRange < 350 ? gapTo(e) <= 145 && recentlyCast(e)
							: gapTo(e) <= 290 && (e.hp < e.maxHp*0.36 || recentlyCast(e)))
					: (gapTo(e) <= (h.stats.attackRange < 350 ? 210 : 360) ||
							gapTo(e) <= 460 && recentlyCast(e))))));
			const leaveInFace = !farmDamaged && !sense.visibleEnemies.some(e => e.hp > 0 && !order.protectedFoe?.(e) &&
				gapTo(e) <= max((e.attackRange || 450) + 95, h.stats.attackRange < 350 ? 270 : 430));
			mem.inFaceFoe = decision.latch(mem.inFaceFoe, enterInFace, leaveInFace);
			const inFaceFoe = Boolean(mem.inFaceFoe);
			const safePassiveWave = order.wave.length >= 2 && order.wave.some(m => order.safeFarm?.(m)) && !incomingShot() &&
				!sense.visibleEnemies.some(e => e.hp > 0 && gapTo(e) <= max(320, (e.attackRange || 450) + 55));
			const allowPassiveClear = order.holdForFarm && passiveFarmTag && h.hp >= h.maxHp*0.35 && safePassiveWave;
			const inEnemyRange = sense.visibleEnemies.some(e => e.hp > 0 && !order.protectedFoe?.(e) && gapTo(e) <= (e.attackRange || 450) + 55);
			if (order.laneDisengage && (inFaceFoe || farmDamaged || inEnemyRange)) order.disengaging = true;
			if (((order.laneDisengage || order.lanePhase && ((order.holdForFarm && !allowPassiveClear) || order.avoidTrade)) && !inFaceFoe && !farmDamaged && !inEnemyRange || order.smiteApproach) &&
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
			const pitDanger = Boolean(order.pitMode && (incomingShot() || (h.hp < h.maxHp * 0.36 && sense.visibleEnemies.some(e => e.hp > 0 && gapTo(e) <= 650))));
			const clearing = h.lolRules && order.obj && (order.pitMode === 'burn' || order.pitMode === 'steal' || !order.contestedPit && order.target === order.obj && !order.threatened && !order.reinforce) && !(pitDanger && !order.inCommitFinishWindow && !order.secure);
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
					h.lolRules && sense.visibleEnemies.some(e => e.hp > 0 && (gapTo(e) <= 3200 || e.hp < e.maxHp * 0.35 || (ctx.tactics?.ccLockTicks?.(e.id) || 0) >= 12 || order.request?.tactic === 'CROSS_MAP_SYNC')) && ctx.myHeroSpec.R.primitives.some(p => p.id === 'P16') && fight(ctx,action,order,mem).ready('R'))) {
				const keepHold = order.disengaging || order.enemiesNear > order.alliesNear || ['脱战补给','回防高地','等待队友','保持兵线距离'].includes(action.intentTag);
				if (inFaceFoe && order.hold && !order.laneDisengage && !keepHold && h.hp >= h.maxHp*0.35) order.hold = false;
				const peekDisengage = order.disengaging && order.hold && (inFaceFoe || farmDamaged || inEnemyRange);
				if (peekDisengage) order.hold = false;
				const f = fight(ctx,action,order,mem);
				if (peekDisengage) order.hold = true;
				const farming = (action.intentTag === '补刀' || passiveFarmTag && (allowPassiveClear || order.wave.some(m => gapTo(m) <= h.stats.attackRange+220 && m.hp <= ctx.math.estimateDamage('AA',m.id)*2.2))) &&
					h.hp >= h.maxHp*0.35 && !(f.enemy && (inFaceFoe || f.gapTo(f.enemy) <= (allowPassiveClear ? 320 : 420))) ||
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
							(order.target.hp<=1500 || sense.minions.some(m=>m.hp && m.side===order.side && order.dist(m.position,order.target.position)<=800))) && (!order.hold || order.threatened || inFaceFoe) && !(passiveFarmTag && !inFaceFoe && !farmDamaged && !inEnemyRange && (order.holdForFarm || order.declinedTrade)) && (order.disengaging || !retainLaneAction(ctx,order,f))) {
					const laneAttack=inFaceFoe && f.enemy && order.target?.lane && action.cast?.slot === 'AA' ? action.cast : undefined;
					if (laneAttack) {
						delete action.cast;
						order.hold = false;
					}
					const fallbackBack = order.disengaging && (order.retreat || order.fountain) ? walkTo(order.retreat && order.dist(h.position, order.retreat) > 120 ? order.retreat : order.fountain) : undefined;
					const retreatMove = (order.hold || order.disengaging) && action.move?.mode === 'path_to' ? action.move : fallbackBack;
					if (!order.hold) fight.walk(f,f.enemy);
					if (micro) micro(f,flow); else if (!order.hold || order.disengaging) flow(f);
					if ((order.hold || order.disengaging) && retreatMove) {
						const killsFoe = f.enemy && action.cast && (action.cast.slot === 'AA' ? ctx.math.estimateDamage('AA', f.enemy.id) >= f.enemy.hp + f.enemy.shield : f.executes(action.cast.slot, f.enemy));
						if (!killsFoe) {
							const towardFoe = f.enemy && action.move?.mode === 'path_to' && order.dist(action.move.target, f.enemy.position) < gapTo(f.enemy);
							if (action.move?.mode === 'stop' || towardFoe) action.move = retreatMove;
							if (order.disengaging && action.cast?.slot === 'AA') delete action.cast;
							if (action.cast && ctx.myHeroSpec[action.cast.slot]?.primitives?.some(p => ['P07','P20','P26'].includes(p.id))) {
								const refFoe = f.enemy || f.foes.reduce((b, e) => !b || gapTo(e) < gapTo(b) ? e : b, undefined);
								const dest = action.cast.targetPos || (refFoe && action.cast.targetUnitId === refFoe.id ? refFoe.position : undefined);
								if (refFoe && (!dest || order.dist(dest, refFoe.position) < gapTo(refFoe))) delete action.cast;
							}
						}
					}
					if (!order.hold && !action.cast && f.enemy) f.aa(f.enemy);
					if (laneAttack && !order.hold && !order.avoidTrade && !order.laneDisengage &&
							!action.cast && !action.instantCast && action.move?.mode==='stop') action.cast=laneAttack;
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
			if (passiveFarmTag && action.move?.mode === 'stop' && !action.cast && !h.attackWindupTicks && farmDamaged) {
				const back = order.retreat && order.dist(h.position, order.retreat) > 120 ? order.retreat : order.fountain;
				if (back) action.move = walkTo(back);
			}
			if (h.attackWindupTicks && action.move) action.move = stopMove();
			return finishTick();
		}
	};
};

{
	const createSeatAgent = module.exports.createAgent;
	module.exports.createAgent = () => require('./closing').wrap(createSeatAgent());
}
