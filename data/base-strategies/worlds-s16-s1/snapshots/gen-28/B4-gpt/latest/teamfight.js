const {max, min, round, hypot} = Math;
const preferences = require('./priorities');
const walkTo=target=>({mode:'path_to',target}), stopMove=()=>({mode:'stop'});
const slots=['Q','W','E','R'];
function summoner(h,spells) {
	const i=h.summoners.findIndex(s=>spells.includes(s.spell) && !s.cooldownTicks);
	return i<0 ? undefined : i ? 'SUMMONER_2' : 'SUMMONER_1';
}
const dist = (a,b) => hypot(b.x-a.x,b.y-a.y);
const clip = n => round(max(0,min(16000,n)));
function offset(a,b,length) {
	const d = dist(a,b) || 1;
	return {x:clip(a.x+(b.x-a.x)*length/d),y:clip(a.y+(b.y-a.y)*length/d)};
}
function hitsLine(origin, direction, target, range, width) {
	const len = hypot(direction.x,direction.y);
	if (!len) return false;
	const dx = target.x-origin.x, dy = target.y-origin.y, along = (dx*direction.x+dy*direction.y)/len;
	return along >= 0 && along <= range && Math.abs(dx*direction.y-dy*direction.x)/len <= width;
}
function movementLocked(h) {
	return h.rootedTicks>1 || h.grounded && h.groundedTicks!==1;
}
function mobilityBlocked(h,slot,skill,tick) {
	if (!h.lolRules || !movementLocked(h)) return false;
	if (h.skills[slot].recastUntil>tick) return skill.primitives.some(p=>p.id==='P23' && ['dash_to_mark','swap'].includes(p.followup?.kind));
	return skill.primitives.some(p=>p.id==='P07' || p.id==='P08' || p.id==='P20' || p.id==='P26' ||
		p.id==='P16' && p.effect.kind==='ally_arrival' || p.id==='P27' && p.command.kind==='swap') ||
		h.championId==='zed' && slot==='R' || h.championId==='yone' && slot==='Q' && h.skills.Q.stage===2;
}
function threatens(shot,side,point,ticks) {
	if (shot.side === side || shot.ticksToExpire <= 0 || ['P09','P17','P18'].includes(shot.primitiveId)) return false;
	const g = shot.geometry;
	if (g.shape === 'line') {
		if (shot.primitiveId === 'P01' && g.width === 18) return false;
		const speed = hypot(shot.velocity.x,shot.velocity.y);
		if (speed) return hitsLine(shot.position,shot.velocity,point,
			min(g.range,speed*min(ticks,shot.ticksToExpire))+43,g.width/2+43);
		return shot.ticksToImpact <= ticks && hitsLine(g.origin,g.direction,point,g.range,g.width/2+43);
	}
	if (shot.ticksToImpact > ticks) return false;
	if (g.shape === 'circle' || g.shape === 'ring') {
		const d = dist(point,g.center);
		return d <= g.radius+43 && (g.shape !== 'ring' || d+43 >= g.innerRadius);
	}
	if (g.shape === 'cone') {
		const dx = point.x-g.origin.x, dy = point.y-g.origin.y, r = hypot(dx,dy);
		const len = hypot(g.direction.x,g.direction.y);
		return r <= g.radius+43 && (r <= 43 || len && (dx*g.direction.x+dy*g.direction.y)/(r*len) >=
			Math.cos(min(Math.PI,g.angleDeg*Math.PI/360+Math.asin(min(1,43/r)))));
	}
	return false;
}
module.exports = (ctx,action,order,mem) => {
	const h = ctx.self, here = h.position, sense = ctx.sense, kit = ctx.myHeroSpec, tick = ctx.tick;
	const gapTo = unit => dist(here,unit.position);
	const ar = h.stats.attackRange;
	const {championId:cid,lolRules} = h;
	const safe = p => order.safeLanding?.(p) ?? !sense.structures.some(t => t.kind==='turret' && t.hp>0 && t.side!==order.side && dist(p,t.position)<=850);
	const foes = sense.visibleEnemies.filter(e => e.hp > 0 && !e.stasisTicks && !(ctx.tactics?.stasisTicks?.(e.id)>0) && !order.protectedFoe?.(e) && (!order.contestedPit || e.id === order.focus?.id));
	const engage = foes.filter(e => safe(e.position));
	let enemy;
	const protectedSeat=ctx.playbook?.protectedCarrySeat;
	const aidPriority=(a,range=1100,payload=false)=>{
		if (!a.hp || a.stasisTicks>0 || gapTo(a)>range) return 0;
		const threatened=ctx.tactics?.ccLockTicks?.(a.id)>0 || a.rootedTicks>0 || a.stunnedTicks>0 || sense.activeSkillshots.some(s=>threatens(s,order.side,a.position,12));
		const role=ctx.playbook?.seatDirectives?.[a.seatId]?.comboRole;
		const carry=a.seatId===protectedSeat || role==='cleanup_carry';
		const primary=a.seatId===ctx.playbook?.primaryEngageSeat || role==='primary_engage';
		const engaged=primary && payload && foes.some(e=>dist(e.position,a.position)<=max(680,a.stats.attackRange+220));
		const urgency=threatened || a.hp<a.maxHp*.5 ? 2-a.hp/a.maxHp+Number(threatened)*2+Number(carry)*2 : 0;
		if (engaged || urgency) return max(urgency,engaged ? 3+Number(threatened) : 0);
		return (primary || carry || role==='payload_enabler') && foes.some(e=>dist(e.position,a.position)<=max(680,a.stats.attackRange+220)) ? (primary ? 1 : 0.75) : 0;
	};
	let ally, bestAid=0;
	for (const a of ctx.allies) { const score=aidPriority(a); if (score>bestAid) { ally=a; bestAid=score; } }
	const companion = kind => sense.companions?.find(c => c.owner === h.seatId && c.kind === kind && !c.variant &&
		(c.expiresTick === undefined || c.expiresTick > tick)) ||
		sense.companions?.find(c => c.owner === h.seatId && c.kind === kind &&
		(c.expiresTick === undefined || c.expiresTick > tick));
	const ownMissile=()=>sense.activeSkillshots.find(s=>s.sourceId===h.id && s.primitiveId==='P02');
	const threatenedAt=p=>sense.visibleEnemies.some(e=>e.hp>0 && dist(e.position,p)<=max(900,(e.attackRange || 0)+150)) ||
		sense.activeSkillshots.some(s=>threatens(s,order.side,p,16));
	const inFountain=p=>dist(p,order.fountain)<=order.shopRadius;
	const primitive = (slot,id) => kit[slot].primitives.find(p => p.id === id);
	const inStasis=t=>t?.stasisTicks>0 || !!t?.seatId && ctx.tactics?.stasisTicks?.(t.id)>0;
	const alliedMarks=t=>t?.seatId && !inStasis(t) ? (ctx.tactics?.alliedMarksOn?.(t.id) || []).filter(m=>m.remainingStacks>0 && (m.expiresTick==null || m.expiresTick>tick)) : [];
	const ownMark=(t,pattern,id)=>max(0,...Object.entries(t?.marks || {}).map(([key,m])=>m.sourceSeat===h.seatId && m.expiresTick>tick && (key===id || pattern?.test(key)) ? m.stacks : 0));
	const mark=(t,pattern,id)=>inStasis(t) ? 0 : max(ownMark(t,pattern,id),...alliedMarks(t).map(m=>m.markId===id || pattern?.test(m.markId) ? m.remainingStacks : 0));
	const inRecast = slot => h.skills[slot].recastUntil > tick;
	const recast = slot => inRecast(slot) && !(h.skills[slot].recastReadyAt > tick);
	const recent = mem.proposalTick === tick-1 && ctx.acceptedCasts;
	function ready(slot) {
		const s = h.skills[slot];
		if (!s.rank || lolRules && (kit[slot].passiveOnly || h.stacks?.sion_zombie)) return false;
		if (lolRules && cid === 'gnar' && slot === 'R' && !(h.transformedUntil > tick) && h.resource < h.maxResource) return false;
		if (lolRules && cid === 'taric' && slot === 'Q' && h.stacks?.starlightCharges === 0) return false;
		if (lolRules && cid === 'samira' && slot === 'R' && (h.stacks?.style || 0) < 6) return false;
		if (lolRules && cid === 'sejuani' && slot === 'E' && !foes.some(e => gapTo(e) <= 600 && mark(e,null,'sejuani_frost') >= 4)) return false;
		if (kit[slot].requiredCompanion && sense.companions && !companion(kit[slot].requiredCompanion)) return false;
		if (kit[slot].primitives.some(p => p.id === 'P22' && (p.attackTrigger === 'always' || p.attackTrigger === 'counter'))) return false;
		if (inRecast(slot)) return !(s.recastReadyAt > tick) && !mobilityBlocked(h,slot,kit[slot],tick);
		if (lolRules && cid==='yunara' && slot==='Q' && !(h.skills.R.activeUntil>tick) && (h.stacks?.yunaraQResource ?? s.charges)===0) return false;
		if (s.charges === 0 || s.cooldownTicks || mobilityBlocked(h,slot,kit[slot],tick)) return false;
		if (s.activeUntil > tick && (primitive(slot,'P28')?.durationTicks || primitive(slot,'P29'))) return false;
		const available = h.resourceType === 'ammo' ? h.mana : h.resource ?? h.mana;
		return h.resourceType === 'none' || available >= (kit[slot].manaCostByRank[s.rank-1] || 0);
	}
	function stage(slot) {
		const p = primitive(slot,'P24');
		return p && p.stages[(h.skills[slot].stage || 0) % p.stages.length];
	}
	function reach(slot) {
		const shape = stage(slot)?.geometry;
		if (shape) return shape.range || (shape.forwardOffset || 0) + shape.radius;
		const skill = kit[slot], ranges = skill.castRangeByRank;
		const official = ranges?.[max(0,min(ranges.length-1,h.skills[slot].rank-1))] || 0;
		const geometry = max(0,...skill.primitives.map(p => p.range || p.dashDistance || 0));
		if (lolRules && skill.targeting === 'self') return max(geometry,...skill.primitives.map(p => p.radius || 0));
		if (skill.targeting !== 'self' && official && (!geometry || geometry === ranges[0])) return official;
		return geometry || max(0,...skill.primitives.map(p => p.radius || 0));
	}
	if (!order.hold && engage.length) {
		const style=ctx.playbook?.teamfightStyle || 'front_to_back';
		const limit=max(1650,...slots.filter(k=>kit[k].targetTeam!=='ally' && ready(k)).map(reach));
		const protectedAlly=protectedSeat===h.seatId?h:ctx.allies.find(a=>a.hp && a.seatId===protectedSeat);
		const selfProtect=h.seatId===protectedSeat || ['cleanup_carry','peel_warden'].includes(order.directive?.comboRole);
		const divers=selfProtect ? engage.filter(e=>gapTo(e)<=ar+180 && (gapTo(e)<=(e.attackRange || 175)+85 || gapTo(e)<350 || e.dashing || ctx.tactics?.ccLockTicks?.(e.id)>0 || protectedAlly && dist(e.position,protectedAlly.position)<350)) : [];
		let best=-Infinity;
		const inRange=order.role==='bot' && ar>=400 && !h.attackCooldownTicks && !h.attackWindupTicks && !h.blindedTicks && !order.fieldTarget && !order.contestedPit && (h.resourceType!=='ammo' || h.resource>0) ? engage.filter(e=>gapTo(e)<=ar+43) : [];
		for (const e of inRange.length ? inRange : divers.length ? divers : engage) {
			const gap=gapTo(e);
			if (gap>limit) continue;
			const priority=ctx.playbook?.priorityTargets?.includes(e.seatId);
			const locked=ctx.tactics?.ccLockTicks?.(e.id)>=6;
			const peel=protectedAlly && dist(e.position,protectedAlly.position)<=(e.attackRange||450)+85;
			const marked=alliedMarks(e).some(m=>m.maxStacks==null || m.remainingStacks<m.maxStacks);
			let score=-gap+(marked?120:0)+(e.id===order.focus?.id?75:0);
			if (order.role==='bot' && ar>=400 && style==='front_to_back') {
				if (gap<=ar+43) score+=1250;
				if (gap<400 || e.dashing && gap<=ar+180) score+=450;
				if (gap>ar+180 && !locked) score-=400;
			}
			if (priority) {
				score+=style==='front_to_back' ? 900 : style==='dive_backline' ? 1500 : 1200;
				if (e.seatId===ctx.playbook.priorityTargets[0]) score+=200;
			}
			if (!divers.length && style==='dive_backline') score+=!priority && ['3','4'].includes(e.seatId[1]) ? 750 : 0;
			else score+=(peel?600:0)+(gap<=ar+43?800:0);
			if (locked) score+=style==='poke_and_disengage' ? 850 : 500;
			if (e.id===order.fieldTarget?.id) { enemy=e; break; }
			if (e.id===order.request?.targetId && gap<=2200) score+=3000;
			if (score>best) { enemy=e; best=score; }
		}
	}
	function cast(slot,target,point = target?.position,range = reach(slot),origin = here,instant = false) {
		if (lolRules && mem.fountainPassenger === slot && recast(slot) && dist(here,order.fountain) <= 300) {
			target = undefined;
			point = order.fountain;
		}
		if (lolRules && target && cid === 'zoe' && slot === 'Q') {
			if (recast(slot)) {
				if (tick-mem.QCastTick < 11) return false;
				point = target.position;
			} else {
				if (gapTo(target) > range) return false;
				const dx = target.position.x-here.x, dy = target.position.y-here.y;
				point = offset(here,{x:here.x+dx-dy,y:here.y+dy+dx},min(240,range));
			}
		}
		if (lolRules && target && cid === 'irelia' && slot === 'E') {
			if (gapTo(target) > range) return false;
			if (recast(slot)) {
				if (!mem.EPoint || tick-mem.ECastTick < 3) return false;
				point = offset(mem.EPoint,target.position,dist(mem.EPoint,target.position)+140);
				if (dist(here,point) > range) point = offset(here,point,range-1);
			} else point = offset(target.position,here,min(140,gapTo(target)));
		}
		if (lolRules && cid === 'camille' && slot === 'E') {
			if (!inRecast(slot)) {
				if (!point || ctx.nav.isWalkable(point)) {
					const goal = point || target?.position;
					let best, score = Infinity;
					for (let i=0;i<16;i++) {
						const a = i*Math.PI/8, dx = Math.cos(a), dy = Math.sin(a);
						for (let r=120;r<=790;r+=35) {
							const w = {x:clip(here.x+r*dx),y:clip(here.y+r*dy)};
							if (ctx.nav.isWalkable(w)) continue;
							const c = goal ? dist(w,goal)+r*0.35 : r;
							if (safe(w) && c < score) { score = c; best = w; }
							break;
						}
					}
					if (!best) return false;
					target = undefined; point = best; range = 800;
				}
			} else if (target) { point = target.position; range = 820; }
		}
		if (lolRules && recast(slot) && primitive(slot,'P23')?.trackMissile) {
			const p23 = primitive(slot,'P23');
			if (p23.followup.kind === 'swap') {
				const claw = companion('shadow')?.position;
				if (!claw || !safe(claw)) return false;
				if (target && target.id !== h.id) {
					if (dist(claw,target.position) > 340 || dist(claw,target.position)+120 >= gapTo(target)) return false;
				} else if (dist(here,claw) < 360 && h.skills[slot].recastUntil-tick > 4) return false;
				target = undefined; point = claw; range = Infinity;
			} else if (p23.followup.kind === 'detonate') {
				const orb = ownMissile();
				const c = orb?.position, rad = p23.followup.radius;
				if (!c || !(foes.some(e => dist(c,e.position) <= rad) || !foes.length &&
						sense.minions.filter(m => m.hp > 0 && m.side !== order.side && dist(c,m.position) <= rad).length >= 2)) return false;
				target = undefined; point = c; range = Infinity;
			}
		}
		if (target?.seatId && target.seatId[0]!==h.seatId[0] && (inStasis(target) || order.protectedFoe?.(target))) return false;
		if (recent && !recent.includes(slot) && [mem.proposal,mem.instantProposal].some(a =>
			a?.slot === slot && a.targetUnitId === target?.id &&
			(target || a.targetPos?.x === point?.x && a.targetPos?.y === point?.y))) return false;
		if (!ready(slot) || (instant && action.instantCast) || (point && dist(origin,point) > range)) return false;
		if (lolRules && cid === 'yasuo' && slot === 'E' && (!target || target.marks?.sweeping_blade?.expiresTick > tick)) return false;
		if (lolRules && slot === 'R' && !recast(slot)) {
			const victim = target || enemy;
			const discipline=ctx.playbook?.seatDirectives?.[h.seatId]?.ultDiscipline;
			const enemyVictim=victim?.seatId && victim.seatId[0]!==h.seatId[0];
			if (discipline==='follow_ally_cc_or_engage') {
				if (!enemyVictim) return false;
				const following=ctx.tactics?.ccLockTicks?.(victim.id)>=6 || alliedMarks(victim).length>0 || ctx.allies.some(a=>a.hp>0 && a.seatId===ctx.playbook.primaryEngageSeat && dist(a.position,victim.position)<=650 && (a.attackWindupTicks>0 || a.castLockTicksRemaining>0));
				if (!following) return false;
			}
			if (discipline==='cross_map_snipe_or_save') {
				const arrival=primitive('R','P16');
				const save=arrival?.effect?.kind==='ally_arrival' && target && ctx.allies.some(a=>a.id===target.id && a.hp>0 && a.hp<a.maxHp*.45 && gapTo(a)<=reach('R'));
				const snipe=enemyVictim && gapTo(victim)<=reach('R') && victim.hp<victim.maxHp*.45;
				if (!save && !snipe) return false;
			}
			if (discipline==='counter_enemy_dive' && !foes.some(e=>gapTo(e)<=ar+220) && !(victim?.seatId && ctx.tactics?.ccLockTicks?.(victim.id)>=6)) return false;
			if (victim?.seatId && victim.seatId[0] !== h.seatId[0] && victim.hp+victim.shield <= ctx.math.estimateDamage('AA',victim.id)*1.2 &&
					!sense.visibleEnemies.some(e => e.hp > 0 && e.id !== victim.id && dist(e.position,victim.position) <= 650)) {
				const hp = victim.hp+victim.shield, gap = gapTo(victim);
				if (!h.attackCooldownTicks && gap <= ar+43 && ctx.math.estimateDamage('AA',victim.id) >= hp ||
						['Q','E','W'].some(k => ready(k) && kit[k].targetTeam !== 'ally' && gap <= reach(k) &&
							!kit[k].primitives.some(p => ['P07','P11','P20','P26'].includes(p.id) || p.blockedByMinions &&
								ctx.math.isBlockedByMinion(here,victim.position,p.width)) && ctx.math.estimateDamage(k,victim.id) >= hp)) return false;
			}
		}
		const commits = primitive(slot,'P07') || primitive(slot,'P20') || primitive(slot,'P26') ||
			(recast(slot) && (primitive(slot,'P23')?.followup.kind === 'dash_to_mark' ||
				slot === 'Q' && (cid === 'lee_sin' || cid === 'thresh'))) ||
			(slot === 'R' && (cid === 'pyke' || cid === 'yasuo')) ||
			(slot === 'W' && cid === 'lee_sin');
		if (commits && (order.hold || point && !safe(point) || target && !safe(target.position))) return false;
		const fullDash=point && !instant && action.cast?.slot==='AA' && kit[slot].targeting!=='unit' && primitive(slot,'P07')?.dashDistance;
		if (fullDash && !safe(offset(here,point,fullDash))) return false;
		action[instant ? 'instantCast' : 'cast'] = {slot,...(target && {targetUnitId:target.id}),...(point && {targetPos:point})};
		if (lolRules && !recast(slot)) {
			if (primitive(slot,'P30')?.markId === 'devour')
				mem.fountainPassenger = target?.seatId?.[0] === h.seatId[0] ? slot : undefined;
			if (cid === 'zoe' && slot === 'Q') mem.QCastTick = tick;
			if (cid === 'irelia' && slot === 'E') { mem.EPoint = point; mem.ECastTick = tick; }
		}
		if (lolRules && cid === 'nunu' && slot === 'W') {
			mem.snowTarget = target?.id;
			mem.snowTick = tick;
		}
		if (lolRules && (cid === 'ksante' && slot === 'W' || cid === 'briar' && slot === 'E'))
			mem.brace = {tick,targetId:target?.id};
		if (primitive(slot,'P11')) mem.channel = {slot,tick,targetId:target?.id,point};
		if (!recast(slot) && primitive(slot,'P23')) {
			mem[slot+'Target'] = target?.id;
			mem[slot+'Point'] = point || here;
			mem[slot+'Origin'] = here;
		}
		return true;
	}
	function shot(slot,target = enemy) {
		if (!target || !ready(slot)) return false;
		const p = kit[slot].primitives[0];
		const point = p.projectileSpeed ? ctx.math.predictIntercept(here,target.position,target.velocity,p.projectileSpeed) : null;
		const aim = point || target.position;
		if (p.blockedByMinions && ctx.math.isBlockedByMinion(here,aim,p.width)) return false;
		return cast(slot,target,aim);
	}
	function aa(target = enemy) {
		if (!target || target.seatId && (inStasis(target) || order.protectedFoe?.(target)) || h.attackWindupTicks || h.attackCooldownTicks || (h.resourceType === 'ammo' && !h.resource) ||
				gapTo(target) > ar+43) return false;
		action.cast = {slot:'AA',targetUnitId:target.id};
		action.move = stopMove();
		return true;
	}
	function cluster(radius,range) {
		let center, count = 1;
		for (let i=0;i<foes.length;i++) for (let j=i;j<foes.length;j++) {
			const a = foes[i], b = foes[j];
			if (dist(a.position,b.position) > radius*2) continue;
			const p = {x:round((a.position.x+b.position.x)/2),y:round((a.position.y+b.position.y)/2)};
			if (dist(here,p) > range || !safe(p)) continue;
			const hits = foes.filter(e => dist(e.position,p) <= radius).length;
			if (hits > count) { count = hits; center = p; }
		}
		return center;
	}
	function incoming() {
		if (lolRules) return sense.activeSkillshots.find(s => s.geometry.shape === 'line' &&
			(s.velocity.x || s.velocity.y) && threatens(s,order.side,here,16));
		return sense.activeSkillshots.find(s => s.side !== order.side && s.ticksToExpire > 0 &&
			s.geometry.shape === 'line' && hitsLine(s.position,s.velocity.x || s.velocity.y ? s.velocity : s.geometry.direction,
				here,s.geometry.range,s.geometry.width/2+45));
	}
	const executes = (slot,target) => ready(slot) && (primitive(slot,'P15') ? ctx.math.canExecute(slot,target.id) :
		ctx.math.estimateDamage(slot,target.id) >= target.hp+target.shield);
	function wallBehind(target,slam,origin = here) {
		const gap = dist(origin,target.position);
		for (let step=48;step<slam.knockbackDistance+48;step+=48) {
			if (!ctx.nav.isWalkable(offset(origin,target.position,gap+min(step,slam.knockbackDistance)))) return true;
		}
		return false;
	}
	function grapple(target) {
		if (!target || !safe(target.position) || order.hold) return false;
		let best, score = -Infinity;
		const gap = gapTo(target), clearance = require('./grapple-clearance');
		for (let i=0;i<16;i++) {
			const angle = i*Math.PI/8, dx = Math.cos(angle), dy = Math.sin(angle);
			for (let r=25;r<=800;r+=25) {
				const wall = {x:round(here.x+r*dx),y:round(here.y+r*dy)};
				if (wall.x<0 || wall.x>16000 || wall.y<0 || wall.y>16000) break;
				const cellX = min(255,Math.floor(wall.x*256/16000));
				const cellY = min(255,Math.floor(wall.y*256/16000));
				if (ctx.nav.isWalkable(wall) || clearance[cellY].includes(cellX)) continue;
				if (r>=180 && r<=780 && safe(wall)) {
					for (const sign of [-1,1]) {
						let nearest = Infinity, steps = 0;
						for (let j=1;j<=6;j++) {
							const a = angle+sign*45*j/r;
							const land = {x:round(wall.x-r*Math.cos(a)),y:round(wall.y-r*Math.sin(a))};
							if (land.x<0 || land.x>16000 || land.y<0 || land.y>16000 || !ctx.nav.isWalkable(land) || !safe(land)) break;
							const d = dist(land,target.position);
							if (d<85) break;
							nearest = min(nearest,d); steps++;
						}
						const value = gap-nearest+steps*15;
						if (steps>=3 && (nearest<=650 || nearest<gap-80) && value>score) {
							score = value; best = {wall,dir:{x:round(sign*dy*1000),y:round(-sign*dx*1000)}};
						}
					}
				}
				break;
			}
		}
		if (!best || !cast('E',undefined,best.wall,800)) return false;
		action.move = {mode:'step_dir',dir:best.dir};
		return true;
	}
	function use(slot,target = enemy) {
		const skill = kit[slot], part = id => primitive(slot,id);
		const fc = (...args) => cast(slot,...args);
		if (!ready(slot)) return false;
		if (lolRules && cid === 'belveth' && slot === 'R' && sense.companions?.some(c =>
				c.owner===h.seatId && c.variant==='void_coral' && c.expiresTick>tick && gapTo(c)<=500)) return false;
		if (lolRules && (cid === 'karthus' && slot === 'E' && h.skills.E.activeUntil > tick ||
				cid === 'singed' && slot === 'Q' && h.stacks?.poisonTrail)) return false;
		if (lolRules && cid === 'akshan' && slot === 'E') return grapple(target);
		if (lolRules && target && ((cid === 'irelia' && slot === 'E') || (cid === 'zoe' && slot === 'Q')))
			return fc(target);
		const pounce = lolRules && target && primitive('R','P28')?.formId === 'cougar' && h.transformedUntil > tick && part('P07');
		if (pounce) return safe(target.position) && fc(target,target.position,mark(target,null,'hunted') ? 750 : pounce.dashDistance);
		if (lolRules && cid === 'lissandra' && slot === 'R')
			return h.hp < h.maxHp*0.42 && foes.some(e => gapTo(e) <= 500) ? fc(h,here) : target && fc(target);
		if (lolRules && cid === 'xayah' && slot === 'E' &&
				(sense.companions?.filter(c => c.owner === h.seatId && c.variant === 'spell_shard' && c.expiresTick > tick).length || 0) < 2) return false;
		if (lolRules && cid === 'swain' && slot === 'E' && recast('E')) return fc(target,target?.position || here,Infinity);
		const follow = part('P23');
		if (recast(slot) && follow?.followup.kind === 'swap') {
			const anchor = follow.followup.anchor === 'cast_origin' ? mem[slot+'Origin'] :
				companion(part('P27')?.companionKind || 'shadow')?.position;
			if (!anchor || !safe(anchor)) return false;
			if (lolRules && follow.trackMissile && target && h.hp >= h.maxHp*0.42)
				return dist(anchor,target.position) <= 340 && dist(anchor,target.position)+120 < gapTo(target) && fc(target,anchor,Infinity);
			return h.hp < h.maxHp*0.4 && foes.every(e => dist(anchor,e.position) > gapTo(e)) &&
				fc(undefined,anchor,Infinity);
		}
		if (recast(slot) && follow?.followup.kind === 'detonate') {
			if (lolRules && cid === 'ornn' && slot === 'R')
				return target && fc(target,cluster(250,1500) || target.position,Infinity);
			if (lolRules && cid === 'riven' && slot === 'R')
				return target && gapTo(target) <= 1020 && (target.hp < target.maxHp*0.58 || executes(slot,target) ||
					h.skills.R.recastUntil-tick <= 25) && fc(target,target.position,Infinity);
			const orb = lolRules && follow.trackMissile &&
				ownMissile();
			const point = orb ? orb.position : skill.targeting === 'self' ? here : mem[slot+'Point'];
			return point && foes.some(e => dist(point,e.position) <= follow.followup.radius) && fc(undefined,point,Infinity);
		}
		if (part('P26')) return engage.some(e => e.airborneTicks > 0 && fc(e));
		const barrier = part('P09'), sweep = skill.primitives[0];
		if (lolRules && barrier && sweep.id === 'P06' && sweep.angleDeg === 360 && skill.targeting === 'self') {
			const near = foes.filter(e => gapTo(e) <= sweep.range+43);
			const outer = foes.filter(e => gapTo(e) > barrier.width/2);
			const exposed = outer.some(e => gapTo(e) <= (e.attackRange || 0)+43 ||
				sense.activeSkillshots.some(s => s.sourceId === e.id && threatens(s,order.side,here,12)));
			const peel = near.some(e => !mark(e,/^challenged_/) && gapTo(e) <= (e.attackRange || 0)+43);
			return (near.length >= 2 || near.some(e => executes(slot,e)) || exposed && (near.length || h.hp < h.maxHp*0.7) ||
				peel && h.hp < h.maxHp*0.5) && fc();
		}
		if (barrier) {
			const missile = incoming();
			return missile && fc(undefined,offset(here,missile.position,80),Infinity);
		}
		const global = part('P16');
		if (global?.effect.kind === 'ally_arrival') {
			const fight = ctx.allies.find(a => a.hp && a.hp < a.maxHp*0.8 && foes.some(e => dist(a.position,e.position) <= global.radius+150));
			return fight && fc(fight);
		}
		if (global?.effect.kind === 'beam') {
			const assist = foes.find(e => gapTo(e) <= global.range &&
				(executes(slot,e) || ctx.allies.some(a => a.hp && dist(a.position,e.position) <= a.stats.attackRange+150)));
			if (assist && shot(slot,assist)) return true;
		}
		const aid = part('P17'), primary = skill.primitives[0];
		if (aid && skill.targeting === 'self') {
			const allyHurt = aid.radius > 1 && ctx.allies.some(a => a.hp && a.hp < a.maxHp*0.5 && gapTo(a) <= aid.radius);
			const threat = target && gapTo(target) <= max(350,ar+160,
				...skill.primitives.map(p => p.radius || 0));
			return (allyHurt || (aid.mode === 'heal' ? h.hp < h.maxHp*0.65 : threat)) && fc();
		}
		const attach=part('P27')?.command;
		const allyAttach=attach?.kind==='attach' && attach.target==='ally';
		let team = skill.targetTeam || (allyAttach ? 'ally' : undefined);
		if (!team && aid) {
			if (primary.id === 'P17') team = skill.targeting === 'unit' && part('P04') ? 'either' : 'ally';
			else if (primary.id === 'P27' || (primary.id === 'P07' && skill.targeting === 'unit')) team = 'ally';
			else if (aid.radius > 1 && (primary.id === 'P02' || primary.id === 'P07')) team = 'either';
		}
		if (team === 'ally' || team === 'either') {
			const range = reach(slot);
			const leapHome=lolRules && primary.id==='P07' && !order.atShop && !order.returningToShop &&
				!(action.move?.mode==='path_to' && inFountain(action.move.target));
			const safeAtHome=a=>leapHome && inFountain(a.position) && !threatenedAt(a.position) && !threatenedAt(here);
			const payload=allyAttach || aid?.mode==='shield' || skill.targeting==='unit' && !!part('P18');
			let friend, bestScore=0;
			for (const a of ctx.allies) {
				if (safeAtHome(a) || !payload && aid?.mode==='heal' && a.hp>=a.maxHp) continue;
				const score=aidPriority(a,range,payload);
				if (score>bestScore) { friend=a; bestScore=score; }
			}
			if (friend && fc(friend)) return true;
			if (team === 'ally') {
				const protectsSelf = skill.targeting === 'unit' && (part('P18') || part('P28') ||
					part('P29') || primary.id === 'P17' && aid.mode === 'shield');
				return protectsSelf && h.hp < h.maxHp*0.5 && fc(h);
			}
		}
		if (!target) return false;
		if (recast(slot) && follow?.followup.kind === 'dash_to_mark') {
			if (lolRules && follow.trigger === 'cast') {
				const lim = cid === 'camille' ? 820 : 750;
				const fin = engage.filter(e => gapTo(e) <= lim).sort((a,b) => a.hp-b.hp)[0];
				return fin && fc(fin,fin.position,lim);
			}
			const id=part('P30')?.markId || part('P22')?.markId || cid+'_'+slot.toLowerCase();
			const marked = engage.find(e=>ownMark(e,null,id)) || engage.find(e=>mark(e,null,id)) ||
				engage.find(e => !e.marks && e.id === mem[slot+'Target']);
			return marked && fc(marked,marked.position,Infinity);
		}
		if (part('P15')) return foes.some(e => gapTo(e) <= reach(slot) && executes(slot,e) && fc(e));
		const charge = part('P20');
		if (charge) return fc(target,cluster(charge.radius,charge.range) || target.position);
		const pull = part('P21');
		if (pull) {
			if (pull.center === 'point') return fc(target,cluster(pull.radius,pull.range) || target.position);
			const center = pull.center === 'companion' ? companion('orb')?.position || here : here;
			return foes.some(e => dist(center,e.position) <= pull.radius) && fc(undefined,center,0,center);
		}
		const delayed = part('P30');
		if (delayed) return !mark(target,null,delayed.markId) && fc(target);
		const stacks = part('P22');
		if (stacks) {
			const range = reach(slot) || ar+43;
			const marked = engage.filter(e => gapTo(e) <= range)
				.sort((a,b) => mark(b,null,stacks.markId)-mark(a,null,stacks.markId))[0];
			return marked && fc(marked,marked.position,range);
		}
		const slam = part('P25');
		if (lolRules && primary === slam && slam?.radius && skill.targeting === 'direction') {
			const radius = slam.radius+43;
			const near = foes.filter(e => gapTo(e) <= radius &&
				dist(here,{x:e.position.x+e.velocity.x*slam.castDelayTicks,y:e.position.y+e.velocity.y*slam.castDelayTicks}) <= radius);
			if (!near.length || sense.visibleEnemies.some(e => e.hp && gapTo(e)<=radius && order.protectedFoe?.(e))) return false;
			const prey = near.includes(target) ? target : near[0];
			const away = Math.atan2(prey.position.y-here.y,prey.position.x-here.x);
			let best = away, pins = 0;
			for (const turn of [0,1,-1,2,-2,3,-3,4]) {
				const angle = away+turn*Math.PI/4, dx = Math.cos(angle), dy = Math.sin(angle);
				const count = near.filter(e => wallBehind(e,slam,{x:e.position.x-dx*100,y:e.position.y-dy*100})).length;
				if (count > pins) { best = angle; pins = count; }
			}
			const peel = near.some(e => gapTo(e) <= (e.attackRange || 0)+43 &&
				(h.hp < h.maxHp*0.65 || order.enemiesNear > order.alliesNear+1));
			if (!pins && near.length < 2 && !peel && !executes(slot,prey)) return false;
			return fc(prey,{x:clip(here.x+100*Math.cos(best)),y:clip(here.y+100*Math.sin(best))});
		}
		if (slam && (primary.id === 'P25' || slam.wallSlamStunTicks || slam.wallDamage)) return gapTo(target) <= reach(slot) && (slam.pathKnockupTicks ||
			gapTo(target) < ar*0.65 || wallBehind(target,slam)) && fc(target);
		if (part('P29') || skill.resetsAutoAttack) {
			if (!h.attackCooldownTicks || h.attackWindupTicks || gapTo(target) > ar+80) return false;
			return fc(target,target.position,ar+80,here,true);
		}
		const form = part('P28'), gap = gapTo(target);
		if (form) {
			if (lolRules && skill.targeting === 'unit') return fc(target);
			if (lolRules && primary !== form && skill.targeting !== 'self') return shot(slot,target);
			if (!form.durationTicks && form.attackRange) {
				const active = h.transformedUntil > tick;
				const alternate = active ? mem.baseRange : form.attackRange;
				if (!alternate) return false;
				const cougar = lolRules && form.formId === 'cougar';
				const leap = cougar && h.skills.W.rank ? (mark(target,null,'hunted') ? 750 : 375) : 0;
				const switchRange = alternate > ar ? gap > max(ar+40,leap) && gap < alternate+200 :
					gap < alternate+60 || cougar && gap <= leap && safe(target.position) && h.hp > h.maxHp*0.4;
				if (cougar && !active && (h.hp < h.maxHp*0.4 || !safe(target.position))) return false;
				const recover = cougar && active && h.hp < h.maxHp*0.4 && h.skills.E.rank;
				if (!switchRange && !recover) return false;
				if (!active) mem.baseRange = ar;
				return fc();
			}
			return !(h.transformedUntil > tick) && gap <= (form.attackRange || max(ar+180,700)) && fc();
		}
		const pet = part('P27');
		if (pet) {
			const owned = companion(pet.companionKind);
			if (pet.command.kind === 'recall') return owned && gap < 430 && gapTo(owned) > 400 && fc();
			if (pet.command.kind === 'swap') return owned && safe(owned.position) && dist(owned.position,target.position)+150 < gap && fc();
			if (pet.command.kind === 'attach') return fc(pet.command.target === 'ally' ? ally || h : h);
			if (pet.command.kind === 'spawn' && owned && dist(owned.position,target.position) < 120) return false;
			const pursuit = pet.command.kind === 'spawn' && pet.companionKind === 'pet' && skill.targeting === 'point' &&
				(cid === 'malzahar' && slot === 'W' ? 1000 : cid === 'ivern' && slot === 'R' ? 900 : 0);
			if (lolRules && pursuit && gap > reach(slot)) {
				const landing = offset(here,target.position,reach(slot)-1);
				return dist(landing,target.position) <= pursuit && safe(landing) && ctx.nav.isWalkable(landing) &&
					fc(undefined,landing);
			}
			return fc(target);
		}
		if (skill.targeting === 'self' && !reach(slot)) return gap <= ar+160 && fc();
		return shot(slot,target);
	}
	function sequence(orderSlots,allowed,target = enemy) {
		const slots = Array.from(orderSlots);
		const choices = allowed ? slots.filter(slot => allowed.includes(slot)) : preferences[cid] || slots;
		return choices.some(slot => (recast(slot) || h.skills[slot].stage > 0) && use(slot,target)) ||
			choices.some(slot => use(slot,target));
	}
	return {ctx,h,here,tick,kit,sense,action,mem,order,foes,enemy,enemyDistance:enemy ? gapTo(enemy) : Infinity,ally,companion,primitive,recast,ready,stage,reach,
		cast,shot,aa,mark,cluster,incoming,threatens,executes,use,sequence,dist,gapTo,offset,hitsLine,safe,wallBehind,inFountain,threatenedAt};
};
Object.assign(module.exports,{threatens,movementLocked,mobilityBlocked,offset,dist,walkTo,stopMove,slots,summoner});
module.exports.channel = (ctx,action,order,mem) => {
	const h = ctx.self, previous = mem.channel;
	const slot = slots.find(k => h.skills[k].charging ||
		(k === previous?.slot && h.skills[k].charging === undefined));
	if (!slot) { delete mem.channel; return false; }
	const parts = ctx.myHeroSpec[slot].primitives;
	if (h.lolRules && h.championId === 'galio' && slot === 'W' && h.skills.W.charging) {
		const taunt = parts.find(p => p.id === 'P06' && p.control.kind === 'taunt');
		if (taunt) {
			const elapsed = h.skills.W.chargeTicks;
			const reach = 200+round((taunt.range-200)*max(0,min(1,(elapsed-1)/39)));
			const target = ctx.sense.visibleEnemies.find(e => e.hp > 0 && dist(h.position,e.position) <= reach);
			delete action.cast;
			if (elapsed >= 1 && target) action.cast = {slot,targetUnitId:target.id,targetPos:target.position};
			return true;
		}
	}
	const p = parts.find(part => part.id === 'P11');
	if (previous?.slot !== slot) mem.channel = {slot,tick:ctx.tick};
	const elapsed = h.skills[slot].chargeTicks ?? ctx.tick-mem.channel.tick;
	if (!p || (h.skills[slot].charging === undefined && elapsed > p.maxChargeTicks)) {
		delete mem.channel; return false;
	}
	const fixed = h.lolRules && (h.championId === 'sion' && slot === 'Q' || p.minRange >= p.range-30);
	if (fixed) {
		action.move = stopMove();
		delete action.cast;
	}
	if (elapsed >= p.minChargeTicks) {
		const fraction = min(1,(elapsed-p.minChargeTicks)/max(1,p.maxChargeTicks-p.minChargeTicks));
		const reach = p.minRange+round((p.range-p.minRange)*fraction);
		const foes = ctx.sense.visibleEnemies.filter(e => e.hp > 0 && !order.protectedFoe?.(e));
		const choices = [foes.find(e => e.id === previous?.targetId),order.focus,...foes,order.target].filter(t => t?.hp > 0 && !(t.seatId && order.protectedFoe?.(t)));
		const target = choices.find(t => dist(h.position,t.position) <= reach) || choices[0];
		if (fixed && target && dist(h.position,target.position) <= p.range-65 && elapsed < min(20,p.maxChargeTicks-2)) {
			const lethal = foes.some(e => dist(h.position,e.position) <= (e.attackRange || 175)+85 &&
				h.hp+h.shield <= (e.attackDamage || 0)*100/(100+max(0,h.stats.armor)));
			if (!lethal) return true;
		}
		const releaseNow = elapsed >= p.maxChargeTicks-1;
		const aim = target?.position || previous?.point || (releaseNow && (order.anchor || h.position));
		if (aim && (dist(h.position,aim) <= reach || releaseNow)) {
			action.cast = {slot,targetPos:aim,...(target && {targetUnitId:target.id})};
			delete mem.channel;
		}
	}
	return true;
};
module.exports.walk = (f,target) => {
	const {h,order,action,ctx,here,offset,safe,dist,gapTo} = f;
	if (!target || action.cast?.slot === 'AA' || !h.lolRules && !h.attackCooldownTicks) return;
	if (h.attackWindupTicks) { action.move = stopMove(); return; }
	const step = h.stats.moveSpeed/10, point = target.position;
	const gap = gapTo(target), range = h.stats.attackRange;
	if (gap > range && h.lolRules && order.defense && action.intentTag === '守卫高地' &&
			target.id !== order.target?.id) return;
	const supported = u => ctx.allies.some(a => a.hp > 0 && dist(a.position,u.position) <= a.stats.attackRange+220);
	if (order.farmThreatPad && order.target?.lane && 'incomingMinionDamagePerTick' in order.target &&
			gap>range+43 && gap<=max(1150,range+450) && !action.cast && !action.instantCast &&
			order.enemiesNear>=order.alliesNear &&
			!supported(target)) {
		const waveGap=e=>order.enemiesNear>order.alliesNear && e.id===order.focus?.id ? order.waveThreatGap || 0 : 0;
		const margin=e=>max(e.attackRange+order.farmThreatPad,waveGap(e));
		const threats=order.enemies.filter(e=>e.hp && (order.enemiesNear>order.alliesNear || e.attackRange>range) &&
			gapTo(e)<=margin(e)+step+1);
		const exposed=move=>{
			if (!move || (move.mode!=='path_to' && move.mode!=='step_dir')) return false;
			const goal=move.mode==='path_to' ? move.target : {x:here.x+move.dir.x,y:here.y+move.dir.y};
			const leg=move.mode==='path_to' ? ctx.nav.findPath(here,goal)[0] : goal;
			if (!leg) return true;
			const next=offset(here,leg,move.mode==='step_dir' ? step : min(step,dist(here,leg)));
			return threats.some(e=>dist(next,e.position)<min(gapTo(e),margin(e)));
		};
		if (threats.length && exposed(walkTo(point))) {
			if (exposed(action.move)) {
				const back=order.retreat || order.fountain;
				const withdraw=back && walkTo(back);
				action.move=order.waitingUnderFire?.(ctx) && withdraw && dist(here,back)>90 &&
					safe(back) && !exposed(withdraw) ? withdraw : stopMove();
			}
			return;
		}
	}
	const task = order.target;
	if (h.lolRules && task?.hp > 0 && !task.seatId && gap > range+43+step &&
			action.move?.mode === 'path_to' && !supported(target)) {
		const taskGap = gapTo(task);
		const goal = action.move.target;
		const awayFromTask = (point.x-here.x)*(goal.x-here.x)+(point.y-here.y)*(goal.y-here.y) < 0;
		const finish = gap <= range+220 && (target.hp < target.maxHp*0.30 || target.hp <= h.stats.attackDamage*3);
		const unsafeApproach = task.lane && order.farmThreatPad && order.enemiesNear >= order.alliesNear &&
			target.attackRange > range && range+43 < target.attackRange+order.farmThreatPad;
		if (awayFromTask && !finish && (taskGap < gap || supported(task) || unsafeApproach)) return;
	}
	const orbit=f.mem.orbit;
	const recovering=range>=400 && order.role==='bot' && orbit?.dir===-1 && ctx.tick<orbit.until+3 && gap<=range+180;
	if (!h.attackCooldownTicks) {
		if (order.role==='bot' && range>=400 && (order.avoidTrade || order.holdForFarm || order.laneDisengage || recovering)) {
			if (recovering && action.move?.mode==='path_to' && (dist(action.move.target,point)<5 || order.target?.seatId && dist(action.move.target,order.target.position)<5)) action.move=stopMove();
			return;
		}
		if (gap > range+35 && gap <= max(1150,range+450) && safe(point))
			action.move = walkTo(point);
		return;
	}
	const baseMove = action.move;
	if (range>=400 && order.role==='bot') {
		const prior=f.mem.orbit, same=prior?.id===target.id && prior.until>ctx.tick;
		const danger=target.dashing || target.attackRange<400 && gap<range-55 || order.enemiesNear>order.alliesNear && gap<(target.attackRange || 450)+80;
		const back=offset(here,point,-max(12,step));
		const retreat=gap<range-160 || danger && gap<range-40;
		const chase=gap>range+80 && gap<=max(900,range+350) && !recovering && safe(point) && !order.avoidTrade && !order.laneDisengage && !order.holdForFarm;
		if (retreat && safe(back) && ctx.nav.isWalkable(back) && !ctx.sense.activeSkillshots.some(s=>threatens(s,order.side,back,6))) {
			action.move={mode:'step_dir',dir:{x:here.x-point.x,y:here.y-point.y}};
			f.mem.orbit={id:target.id,dir:-1,until:ctx.tick+6};
		} else if (chase) {
			action.move=walkTo(point);
			if (!same || prior.dir!==1) f.mem.orbit={id:target.id,dir:1,until:ctx.tick+9};
		} else if (order.target?.seatId || baseMove?.mode==='path_to' && dist(baseMove.target,point)<5) action.move=stopMove();
	} else if (range >= 400 && gap < range-40 && safe(offset(here,point,-max(12,step))))
		action.move = {mode:'step_dir',dir:{x:here.x-point.x,y:here.y-point.y}};
	else if (gap > range && gap <= max(900,range+350) && safe(point)) action.move = walkTo(point);
	if (h.lolRules && range >= 400 && order.target?.seatId && action.move?.mode === 'path_to') {
		const goal = action.move.target, spacing = range-35;
		const threats = order.enemies.filter(e => e.hp > 0 && e.attackRange < 400 && gapTo(e) <= spacing+step+1);
		if (threats.length && (goal.x === point.x && goal.y === point.y ||
				goal.x === order.target.position.x && goal.y === order.target.position.y)) {
			const leg = ctx.nav.findPath(here,goal)[0] || goal;
			const next = offset(here,leg,min(step,dist(here,leg)));
			if (threats.some(e => dist(next,e.position) < min(spacing,gapTo(e))))
				action.move = baseMove?.mode === 'step_dir' ? baseMove : stopMove();
		}
	}
};
{
const {spawns,pits}=require('./jungle');
function profile(ctx,mem,h) {
	const profiles=mem.profiles ||= {};
	const id=h.championId;
	if (!(id in profiles)) profiles[id]=ctx.tactics.heroSpec(id);
	return profiles[id];
}
function observe(ctx,mem) {
	mem.enemyFlashReadyAt ||= {};
	mem.enemyUltReadyAt ||= {}; mem.seenR ||= {};
	for (const e of ctx.sense.visibleEnemies) for (const c of e.observedCasts || []) {
		if (c.summonerSpell==='flash') mem.enemyFlashReadyAt[e.seatId]=max(mem.enemyFlashReadyAt[e.seatId] || 0,c.tick+6000);
		if (c.slot==='R' && (mem.seenR[e.seatId] ?? -1)<c.tick) {
			mem.seenR[e.seatId]=c.tick;
			const ranks=profile(ctx,mem,e)?.kit.R.cooldownTicksByRank;
			if (ranks) mem.enemyUltReadyAt[e.seatId]=c.tick+ranks[min(ranks.length-1,e.level>=16?2:e.level>=11?1:0)];
		}
	}
}
function field(ctx,o,mem,action) {
	const {self:h,tick,sense,tactics}=ctx, here=h.position, gap=e=>dist(here,e.position);
	const foes=sense.visibleEnemies.filter(e=>e.hp && !e.stasisTicks && !(tactics?.stasisTicks?.(e.id)>0) && !o.protectedFoe?.(e) && o.safeLanding?.(e.position)!==false);
	const duty=ctx.playbook?.seatDirectives?.[h.seatId]?.comboRole;
	if (o.defense || o.criticalBase) return;
	const localCarry=o.role==='bot' && (['cleanup_carry','peel_warden'].includes(duty) || ctx.playbook?.protectedCarrySeat===h.seatId);
	const locked=ctx.comms.activeContract?.status==='LOCKED_CONTRACT' && (o.request?.tactic || o.request?.intent);
	const timers=mem.epicSpawns ||= {};
	let soon,pit;
	for (const m of sense.monsters) if (pits[m.kind]) {
		if (tick<=spawns[m.kind]) timers[m.id] ??= spawns[m.kind];
		if (m.hp===0 && m.respawnTicksRemaining!=null) timers[m.id]=tick+m.respawnTicksRemaining;
		if (m.hp>0) {
			delete timers[m.id];
			if (o.pitReady?.(m.position)!==false && gap(m)<1550 && (o.obj?.id===m.id || m.hp<m.maxHp)) pit=m;
		} else if (timers[m.id]>=tick && timers[m.id]-tick<=1200 && gap(m)<5200 &&
			(!soon || timers[m.id]<timers[soon.id])) soon=m;
	}
	if (!foes.length && !soon && !pit && locked!=='BAIT_TRAP' && !mem.retreat && !sense.activeSkillshots.length) return;
	const friends=ctx.allies.filter(a=>a.hp && gap(a)<1750);
	let combat;
	const frame=()=>combat ||= module.exports(ctx,action,o,mem);
	const burst=e=>max(0,...slots.filter(k=>frame().ready(k) && gap(e)<=frame().reach(k)+65).map(k=>ctx.math.estimateDamage(k,e.id)))+
		(!h.attackCooldownTicks && gap(e)<=h.stats.attackRange+65?ctx.math.estimateDamage('AA',e.id):0);
	const carry=e=>{
		const spec=profile(ctx,mem,e);
		return spec ? spec.class==='Marksman' || spec.class==='Mage' && (e.attackRange>=400 || e.abilityPower>e.attackDamage) ||
			ctx.playbook?.priorityTargets[0]===e.seatId && (e.attackDamage>150 || e.abilityPower>150) : ['3','4'].includes(e.seatId[1]);
	};
	const open=foes.filter(e=>carry(e) && gap(e)<1700 && mem.enemyFlashReadyAt[e.seatId]>tick &&
		!sense.enemyScoreboard?.find(s=>s.seatId===e.seatId)?.lastKnownInventory.includes('zhonya_hourglass'));
	const exposure=e=>gap(e)-(mem.enemyUltReadyAt[e.seatId]>tick?550:0);
	const victim=open.sort((a,b)=>exposure(a)-exposure(b)).find(e=>
		(!o.disengaging && !o.laneDisengage && !o.holdForFarm || locked==='GANK') && (!o.hold || !(o.enemiesNear>o.alliesNear)) ||
		e.hp+e.shield<=burst(e));
	const force=e=>{ o.fieldTarget=o.target=o.focus=e; o.hold=o.avoidTrade=o.holdForFarm=false; };
	if (locked==='GANK' && o.request.targetId) {
		if (!localCarry && victim?.id===o.request.targetId) force(victim);
		return;
	}
	if (pit) {
		const elapsed=tick-mem.pitTick;
		if (mem.lastPit===pit.id && elapsed>0 && elapsed<=20) mem.pitRate=(mem.pitRate*20+max(0,mem.pitHp-pit.hp))/(20+elapsed);
		else mem.pitRate=0;
		mem.lastPit=pit.id; mem.pitTick=tick; mem.pitHp=pit.hp;
		if (o.pitMode==='steal') {
			if (o.smiteApproach && action.instantCast && gap(pit)>650 && foes.length>=2 &&
					pit.hp>h.smiteDamage+3*mem.pitRate) {
				action.move=stopMove(); delete action.instantCast;
			}
			return;
		}
		const diver=foes.filter(e=>(carry(e)||e.seatId[1]==='2') && dist(e.position,pit.position)<=650)
			.sort((a,b)=>Number(b.seatId[1]==='2')-Number(a.seatId[1]==='2'))[0];
		if (diver) {
			const smite=max(0,...[h,...friends].filter(a=>dist(a.position,pit.position)<=550 &&
				a.summoners.some(s=>s.spell==='smite' && !s.cooldownTicks)).map(a=>a.smiteDamage || 0));
			const window=dist(diver.position,pit.position)<=550 ? 24 : 28;
			const committed=[h,...friends].reduce((sum,a)=>{
				const gap=dist(a.position,pit.position), flight=a.stats.attackRange<350 ? 0 : Math.ceil(gap/105);
				const aa=gap<=a.stats.attackRange+65 && (a.attackWindupTicks || a.attackCooldownTicks)+flight<=window ? a.stats.attackDamage : 0;
				const kit=a===h?ctx.myHeroSpec:profile(ctx,mem,a)?.kit;
				const skills=kit?slots.flatMap(k=>{
					const state=a.skills[k], skill=kit[k], rank=state.rank-1;
					if (rank<0 || state.cooldownTicks || state.charges===0 || skill.targetTeam==='ally') return [];
					return skill.primitives.filter(p=>p.damage && !p.heroesOnly &&
						gap<=max(skill.castRangeByRank?.[rank] || 0,p.range || p.radius || 0)+65 &&
						(p.castDelayTicks || 0)+(p.projectileSpeed ? gap/p.projectileSpeed : 0)<=window)
						.map(p=>{const d=p.damage; return (d.baseByRank?.[rank] ?? d.base+d.perRank*rank)+
							(a.stats.attackDamage*(d.attackDamageBps || 0)+a.stats.abilityPower*(d.abilityPowerBps || 0))/10000;});
				}):[];
				return sum+aa+max(0,...skills);
			},0);
			const pending=mem.pitRate*window;
			const previous=mem.pitVolley;
			const continuing=previous?.id===pit.id && smite>=previous.smite && previous.until>=tick && friends.length>=previous.seats &&
				pit.hp<previous.hp && mem.pitRate>=previous.rate/2;
			if (pit.hp<=smite+committed+pending || continuing)
				mem.pitVolley={smite,id:pit.id,until:tick+window,hp:pit.hp,seats:friends.length,rate:continuing?previous.rate:mem.pitRate};
			const volley=mem.pitVolley;
			if (pit.hp>smite+committed+pending && !(volley?.id===pit.id && smite>=volley.smite && volley.until>=tick && pit.hp<=volley.hp && friends.length>=volley.seats)) {
				o.stopPitBurn=true; o.obj=pit; o.secure=false; o.contestedPit=true; o.pitMode='peel'; force(diver); return;
			}
		}
		const approaching=foes.some(e=>dist(e.position,pit.position)<1250);
		const route=mem.chokeStep;
		const continuingRoute=route?.id===pit.id && route.tick===tick-1 && dist(here,route.goal)<route.gap &&
			ctx.allies.filter(a=>a.hp && dist(a.position,route.from)<1750).length>=2;
		const regroupOnly=continuingRoute && !o.threatened && action.intentTag==='协同射手站位';
		if (!diver && !o.defense && (!o.laneDisengage || regroupOnly) && action.intentTag!=='脱战补给' &&
				(approaching || !o.request && mem.checkedChoke!==pit.id) && ['primary_engage','peel_warden'].includes(duty) &&
				(friends.length>=2 || continuingRoute) && !h.summoners.some(s=>s.spell==='smite')) {
			const points=require('./tower-safety').macroTactics(ctx).pitTacticalPoints(pits[pit.kind]).zoneChokes;
			o.zoneAt=points[duty==='primary_engage'?0:points.length-1];
			if (o.zoneAt && dist(here,o.zoneAt)<100) mem.checkedChoke=pit.id;
			else if (o.zoneAt) mem.chokeStep={id:pit.id,tick,goal:o.zoneAt,gap:dist(here,o.zoneAt),
				from:continuingRoute ? route.from : {x:here.x,y:here.y}};
			const approach=o.zoneAt && foes.find(e=>dist(e.position,o.zoneAt)<550 && dist(e.position,pit.position)>550);
			if (approach) {force(approach); return;}
		}
	}
	if (soon && !o.prepPit) o.visionPit=pits[soon.kind];
	const sameBrush=p=>[0.33,0.67,1].every(t=>ctx.nav.isBrush({x:round(here.x+(p.x-here.x)*t),y:round(here.y+(p.y-here.y)*t)}));
	let ambush=false;
	if (soon && o.pitReady?.(soon.position)!==false && !(o.role==='bot' && o.lanePhase && !o.waveCrashed) && timers[soon.id]-tick<=700 && ctx.nav.isBrush(here) && friends.filter(a=>gap(a)<400 && sameBrush(a.position)).length>=2) {
		if (sense.wards.some(w=>w.side!==o.side && dist(here,w.position)<650)) delete mem.swept;
		else {
			if ([h,...friends].some(a=>a.sweeperTicksRemaining && gap(a)<=400) ||
					sense.wards.some(w=>w.side===o.side && w.kind==='control' && dist(here,w.position)<w.visionRadius && sameBrush(w.position)))
				mem.swept={pos:here,until:tick+100};
			ambush=mem.swept?.until>tick && dist(here,mem.swept.pos)<200;
		}
	}
	if (ambush) o.baitReady=true;
	if (locked==='BAIT_TRAP' && dist(here,o.request.rallyPos)<750 || ambush) {
		const controlRange=max(h.stats.attackRange+50,...slots.filter(k=>frame().ready(k)).flatMap(k=>ctx.myHeroSpec[k].primitives
			.filter(p=>p.control || p.stunTicks || p.knockupTicks).map(p=>p.range || p.radius || p.dashDistance || 0)));
		const face=foes.find(e=>gap(e)<=controlRange);
		if (o.secure || o.defense || o.siege && o.structure || action.intentTag==='脱战补给') return;
		if (face) force(face);
		else if (ctx.nav.isBrush(here) || !foes.some(e=>gap(e)<=(e.attackRange || 125)+65)) o.ambushHoldFire=true;
		return;
	}
	if (o.secure || o.defense || o.pitMode) return;
	const meleeDanger=(e,extra)=>(e.attackRange || 125)<350 && e.transformedUntil>tick &&
		e.transformedUntil<Number.MAX_SAFE_INTEGER && gap(e)<=950+extra && e.hp+e.shield>burst(e);
	const threat=foes.find(e=>meleeDanger(e,0));
	const zoneDanger=(s,extra)=>s.side!==o.side && s.primitiveId==='P19' && s.ticksToExpire>0 && s.geometry.center &&
		dist(here,s.geometry.center)<=s.geometry.radius+200+extra &&
		!foes.some(e=>e.id===s.sourceId && e.hp+e.shield<=burst(e));
	const zone=sense.activeSkillshots.find(s=>zoneDanger(s,0));
	const prevZone=mem.lastZone;
	if (zone && !zone.velocity.x && !zone.velocity.y) {
		const c=zone.geometry.center;
		const same=prevZone && prevZone.id===zone.id && tick<prevZone.until &&
			prevZone.center.x===c.x && prevZone.center.y===c.y && prevZone.radius===zone.geometry.radius;
		mem.lastZone={id:zone.id,center:{x:c.x,y:c.y},radius:zone.geometry.radius,sourceId:zone.sourceId,
			seen:tick,until:tick+min(16,zone.ticksToExpire),flicker:same && (prevZone.flicker || prevZone.seen<tick-1)};
	} else if (!zone && !threat && prevZone?.flicker && tick<prevZone.until &&
			!sense.activeSkillshots.some(s=>s.id===prevZone.id) &&
			!foes.some(e=>e.id===prevZone.sourceId && e.hp+e.shield<=burst(e))) {
		const d=dist(here,prevZone.center), boundary=prevZone.radius+200;
		if (d<=boundary) { o.kiteOut=prevZone.center; return; }
		if (d<=boundary+h.stats.moveSpeed/10+2) { o.zoneEdge={center:prevZone.center,distance:boundary}; return; }
	}
	if (!zone && !threat && mem.retreat?.zoneId) {
		const edge=sense.activeSkillshots.find(s=>s.id===mem.retreat.zoneId && zoneDanger(s,h.stats.moveSpeed/10+2));
		if (edge) { o.zoneEdge={center:edge.geometry.center,distance:edge.geometry.radius+200}; return; }
	} else if (!zone && !threat && mem.retreat) {
		const edge=foes.find(e=>e.id===mem.retreat.id && meleeDanger(e,h.stats.moveSpeed/10+2));
		if (edge) { o.zoneEdge={center:edge.position,distance:950}; return; }
	}
	if (threat || zone) mem.retreat={pos:zone?.geometry.center || threat.position,id:zone?.sourceId || threat.id,zoneId:zone?.id,until:tick+16};
	const retreat=mem.retreat;
	if (retreat && (threat || zone || !retreat.zoneId && tick<retreat.until && dist(here,retreat.pos)<950 && foes.some(e=>e.id===retreat.id && e.transformedUntil>tick && gap(e)<750) &&
			![h,...friends].some(a=>slots.some(k=>a.skills[k].rank && !a.skills[k].cooldownTicks &&
			(a===h?ctx.myHeroSpec:profile(ctx,mem,a)?.kit)?.[k].primitives.some(p=>p.control || p.knockupTicks || p.stunTicks))))) {
		o.kiteOut=retreat.pos; return;
	}
	delete mem.retreat;
	const target=victim || foes.find(e=>carry(e) && gap(e)<=1800);
	if (localCarry) return;
	if (victim && (locked==='GANK' || duty==='primary_engage' || duty==='secondary_followup' ||
		ctx.playbook?.priorityTargets?.includes(victim.seatId) && victim.hp+(victim.shield||0)<=burst(victim))) force(victim);
	if (!target) return;
	if (friends.length<2 && locked!=='WOMBO_ENGAGE') {
		if (mem.flank?.id===target.id && mem.flank.checked===tick-1) mem.flank.separated=true;
		return;
	}
	const cls=mem.selfClass ||= profile(ctx,mem,h)?.class;
	if (!(duty==='side_split_flank' || cls==='Assassin' || cls==='Fighter' &&
		slots.some(k=>ctx.myHeroSpec[k].primitives.some(p=>p.id==='P07')))) return;
	const front=friends.find(a=>a.seatId===ctx.playbook?.primaryEngageSeat);
	if (target.hp+target.shield<=burst(target) || front && foes.some(e=>dist(front.position,e.position)<460 &&
		(e.stunnedTicks || e.airborneTicks || e.rootedTicks || front.attackWindupTicks || front.castLockTicksRemaining ||
		 foes.filter(t=>dist(front.position,t.position)<=max(350,front.stats.attackRange,t.attackRange || 0)+65).length>=2))) force(target);
	else if (action.intentTag!=='脱战补给') {
		const route=mem.flank;
		if (route?.id===target.id && dist(target.position,route.origin)<=125) {
			if (route.checked===tick-1 && route.waitHp>h.hp) route.exposedUntil=tick+35;
			if (route.exposedUntil>tick) { route.waitHp=h.hp; route.checked=tick; return; }
		}
		if (!route || route.id!==target.id || tick>=route.until || dist(target.position,route.origin)>125)
			mem.flank={id:target.id,origin:target.position,until:tick+35,pos:require('./tower-safety').macroTactics(ctx).flankCorridors(target.position)[0]?.pos};
		const flank=mem.flank, pitId=o.epic && o.obj?.id;
		if (flank.separated && locked!=='WOMBO_ENGAGE' || pitId && pitId===flank.pitId && flank.checked<tick-1) return;
		flank.pitId=pitId; flank.checked=tick;
		o.flankAt=flank.pos;
		flank.waitHp=flank.pos && dist(here,flank.pos)<=85 ? h.hp : 0;
	}
}
module.exports.observe=observe; module.exports.field=field;}
