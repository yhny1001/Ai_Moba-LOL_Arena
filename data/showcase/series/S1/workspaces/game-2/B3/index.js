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
	if (!order.declinedTrade || !order.lanePhase || order.role==='jungle' || !enemy) return false;
	if (order.defense || order.epic || order.reinforce || order.request || order.spikeLead || h.level>enemy.level) return false;
	if (order.alliesNear>order.enemiesNear || h.hp/h.maxHp>enemy.hp/enemy.maxHp+0.18 || enemy.airborneTicks>0) return false;
	if (f.ally || f.incoming()) return false;
	return !order.enemies.some(e=>order.dist(h.position,e.position)<=(e.attackRange || 450)+65 &&
		e.observedCasts.some(c=>ctx.tick-c.tick<=6));
}
function detonateFarm(ctx,action,order,mem) {
	const h=ctx.self;
	if (action.cast || action.instantCast || action.move?.mode==='recall' || h.recallTicksRemaining || order.returningToShop ||
		h.attackWindupTicks || h.castLockTicksRemaining>0 || ccLocked(h)) return;
	for (const k of ['Q','W','E']) {
		const st=h.skills[k], p=ctx.myHeroSpec[k].primitives.find(x=>x.id==='P23' && x.followup?.kind==='detonate' && !x.trackMissile);
		if (!p || !st.rank || !(st.recastUntil>ctx.tick) || st.recastReadyAt>ctx.tick) continue;
		const zone=ctx.sense.activeSkillshots.find(s=>s.sourceId===h.id && s.geometry?.center && ['P04','P19'].includes(s.primitiveId));
		const c=zone?.geometry.center || mem.detonate?.slot===k && mem.detonate.pos;
		if (!c) continue;
		const r=p.followup.radius, inside=u=>u.hp>0 && order.dist(c,u.position)<=r;
		const creeps=ctx.sense.minions.filter(m=>m.side!==order.side && inside(m));
		if (ctx.sense.visibleEnemies.some(inside) || creeps.length>=2 || creeps.some(m=>ctx.math.estimateDamage(k,m.id)>=m.hp)) {
			action.cast={slot:k,targetPos:{x:round(c.x),y:round(c.y)}};
			return;
		}
	}
}
function finish(ctx,action,order,mem) {
	const h = ctx.self;
	if (h.lolRules && h.hp && !action.shopOp && (h.recallTicksRemaining && !action.move || action.move?.mode === 'recall'))
		applySurvivalAndActives(ctx,action,order);
	if (h.lolRules && h.recallTicksRemaining && !action.move) return action;
	if (!h.lolRules || action.move?.mode !== 'recall') {
		applySurvivalAndActives(ctx,action,order);
		detonateFarm(ctx,action,order,mem);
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
	const dc=action.cast;
	if (dc?.targetPos && ['Q','W','E'].includes(dc.slot) && !(h.skills[dc.slot].recastUntil>ctx.tick)) mem.detonate={slot:dc.slot,pos:dc.targetPos};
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
			if (h.recallTicksRemaining || order.returningToShop || order.towerEscape || action.move?.mode === 'recall') return finishTick();
			if (h.lolRules) fight.field(ctx,order,mem,action);
			if (order.ambushHoldFire || order.flankAt || order.zoneAt && !order.fieldTarget) {
				const pos=order.flankAt || order.zoneAt;
				action.move=pos && order.dist(h.position,pos)>85 ? walkTo(pos) : stopMove();
				delete action.cast; delete action.instantCast;
				order.guardMove?.(action);
				applySurvivalAndActives(ctx,action,order);
				order.guardCasts?.(action);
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
			const incomingShot = () => sense.activeSkillshots.some(s => !(s.geometry?.shape === 'line' && (s.geometry.width || 0) <= 18) && fight.threatens(s,order.side,h.position,16));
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
			const manaOk = h.resourceType && h.resourceType !== 'mana' || h.mana >= h.maxMana*0.5;
			const pokeBack = order.avoidTrade && !order.holdForFarm && manaOk && h.hp >= h.maxHp*0.40 && order.enemiesNear <= order.alliesNear &&
				sense.visibleEnemies.some(e => e.hp > 0 && gapTo(e) <= 750 && e.observedCasts?.some(c => c.slot !== 'AA' && tick-c.tick <= 20));
			if (faceNow) mem.faceUntil = tick + 40;
			const spacingStop = order.lanePhase && action.intentTag === '保持补刀距离' && action.move?.mode === 'stop';
			if (spacingStop && farmDamaged && sense.visibleEnemies.some(e => e.hp > 0 && gapTo(e) <= (e.attackRange || 450) + 90))
				mem.spaceBleedUntil = tick + 20;
			if (spacingStop && mem.spaceBleedUntil > tick) {
				const back = order.retreat || order.fountain;
				if (back && order.dist(h.position,back) > 120) { action.move = walkTo(back); order.laneDisengage = true; }
			}
			const inFaceFoe = faceNow || mem.faceUntil > tick && sense.visibleEnemies.some(e => e.hp > 0 && !order.protectedFoe?.(e) && gapTo(e) <= (e.attackRange || 450) + 240);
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
			if ((order.laneDisengage || order.lanePhase && (order.holdForFarm || order.avoidTrade && !pokeBack) && !inFaceFoe || order.smiteApproach) && !order.selfPeel &&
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
			const pitThreat = order.pitMode === 'burn' && !order.pitCommit && !order.secure &&
				(h.hp < h.maxHp*0.4 && sense.visibleEnemies.some(e => e.hp > 0 && gapTo(e) <= 1200) ||
				sense.activeSkillshots.some(s => !(s.geometry?.shape === 'line' && (s.geometry.width || 0) <= 18) && fight.threatens(s,order.side,h.position,16)) ||
				sense.visibleEnemies.some(e => e.hp > 0 && gapTo(e) <= (e.attackRange || 450)+65));
			const clearing = h.lolRules && order.obj && !pitThreat && (order.pitMode === 'burn' || order.pitMode === 'steal' || !order.contestedPit && order.target === order.obj && !order.threatened && !order.reinforce);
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
				if (pokeBack || order.selfPeel) order.hold = false;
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
							(order.target.hp<=1500 || sense.minions.some(m=>m.hp && m.side===order.side && order.dist(m.position,order.target.position)<=800))) && (!order.hold || order.threatened || inFaceFoe) && (pokeBack || !retainLaneAction(ctx,order,f))) {
					const laneAttack=inFaceFoe && f.enemy && order.target?.lane && action.cast?.slot === 'AA' ? action.cast : undefined;
					if (laneAttack) {
						delete action.cast;
						order.hold = false;
					}
					const foeE = f.enemy, outmatched = order.lanePhase && !!foeE && !order.request && order.alliesNear <= order.enemiesNear &&
						foeE.hp > foeE.maxHp*0.35 && (foeE.level > h.level || foeE.hp/foeE.maxHp > h.hp/h.maxHp-0.1) &&
						!f.executes('Q',foeE) && !ctx.allies.some(a => a.hp > a.maxHp*0.4 && order.dist(a.position,foeE.position) <= 900);
					const laneMove = pokeBack && action.move ? action.move : order.lanePhase && !inFaceFoe && !order.threatened && !laneAttack && action.move?.mode === 'path_to' &&
						['推线','补刀','等待补刀','保持补刀距离','保持兵线距离','控线安全距离','塔前控线','囤积兵线','推兵进塔','接线过河'].includes(action.intentTag) ? action.move :
						outmatched && action.move ? action.move : undefined;
					const peelMove = order.selfPeel ? action.move : undefined;
					if (!order.hold && !laneMove && !order.selfPeel) fight.walk(f,f.enemy);
					if (micro) micro(f,flow); else if (!order.hold) flow(f);
					if (pokeBack && !order.selfPeel) for (const key of ['cast','instantCast']) {
						const c = action[key], spec = c && ctx.myHeroSpec[c.slot];
						if (spec && (c.slot === 'R' || spec.primitives.some(p => ['P07','P14','P20','P26'].includes(p.id) || p.dashDistance > 0))) delete action[key];
					}
					if (order.selfPeel && action.cast?.slot === 'AA') delete action.cast;
					if (order.selfPeel && peelFoe) for (const key of ['cast','instantCast']) {
						const c = action[key], spec = c && ctx.myHeroSpec[c.slot];
						if (!spec) continue;
						const aim = c.targetPos || sense.visibleEnemies.find(e => e.id === c.targetUnitId)?.position;
						if (aim && order.dist(aim,peelFoe.position) < gapTo(peelFoe) && spec.primitives.some(p => ['P07','P20','P26'].includes(p.id) ||
								p.id === 'P23' && p.followup?.kind === 'dash_to_mark')) delete action[key];
					}
					if (peelMove) action.move = peelMove; else if (laneMove) action.move = laneMove;
					if (!order.hold && !laneMove && !order.selfPeel && !action.cast && f.enemy) f.aa(f.enemy);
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
				else if (!farming && !action.cast && !action.instantCast && !h.attackWindupTicks && order.target && 'incomingMinionDamagePerTick' in order.target &&
						!(f.enemy && f.gapTo(f.enemy) <= 1150)) waveClear(ctx,action,order,mem,f);
			} else if (!action.shopOp && !channeling && !clearing) {
				waveClear(ctx,action,order,mem);
			}
			if (clearing && order.pitMode) return finishTick();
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
