let lastPingTick = -100, lastPlanIntent = '';
const epicKinds = ['baron','elemental_dragon','elder_dragon','herald','voidgrubs'];
let pushId, pitNotice, rallyNotice;
const knownAtLock = new Set(), attempted = new Set();
function propose(intent,target,invitedSeats) {
	return {kind:'PROPOSE',intent,rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats};
}
function lowResources(s) {
	return s.hp<s.maxHp*0.435 || ['mana','energy'].includes(s.resourceType) && (s.resource??s.mana)<20;
}
function reply(ctx,order,action,answered) {
	const {self:s,comms}=ctx, c=comms.activeContract;
	const contracts=comms.activeContracts?.length ? comms.activeContracts : c ? [c] : [];
	const invited=contracts.filter(k=>!answered.has(k.proposalId) && k.status==='PENDING' && k.request.invitedSeats?.includes(s.seatId) && !k.responses.some(r=>r.seatId===s.seatId));
	const peelDuty=s.seatId===ctx.playbook?.protectedCarrySeat || order.directive?.comboRole==='peel_warden';
	const pending=(peelDuty && invited.find(k=>k.request.tactic==='PEEL_CARRY')) || invited[0];
	if (!pending) return;
	const req=pending.request, pit=['CONTEST_DRAGON','START_BARON'].includes(req.intent);
	const travel=req.rallyPos ? order.dist(s.position,req.rallyPos) : 0;
	if (order.role==='bot') {
		const reject=reason=>({kind:'REJECT',proposalId:pending.proposalId,reason});
		if (lowResources(s) || s.recallTicksRemaining || order.returningToShop || action.move?.mode==='recall') return reject('LOW_HP_MP');
		if (!req.rallyPos || order.longGank || order.defense || order.criticalBase || order.disengaging || order.laneDisengage || order.towerEscape || order.kiteOut) return reject('WAVE_TRAPPED');
		if (pit && !order.pitReady(req.rallyPos)) return reject('DANGER_FOG');
		if (pending.proposalId!==c?.proposalId || order.replyRequest!==c.request) return reject('WAVE_TRAPPED');
		const radius=pit?1350:Math.min(550,s.stats.attackRange+43);
		let eta=0;
		if (travel>radius) {
			const move=action.move;
			if (move?.mode!=='path_to' || order.dist(move.target,req.rallyPos)>=travel) return reject('WAVE_TRAPPED');
			const path=ctx.nav.findPath(s.position,move.target);
			if (!path.length || order.dist(path[0],req.rallyPos)>=travel || !order.safeLanding(path[0])) return reject('DANGER_FOG');
			let from=s.position,length=0;
			for (const p of path) {length+=order.dist(from,p);from=p;}
			if (order.dist(from,req.rallyPos)>radius) {
				const tail=ctx.nav.findPath(from,req.rallyPos);
				if (!tail.length) return reject('DANGER_FOG');
				for (const p of tail) {length+=order.dist(from,p);from=p;}
				if (order.dist(from,req.rallyPos)>radius) return reject('DANGER_FOG');
			}
			eta=Math.ceil(length/Math.max(1,s.stats.moveSpeed/10));
			if (eta>300) return reject('WAVE_TRAPPED');
		}
		return {kind:'ACK',proposalId:pending.proposalId,readyInTicks:eta};
	}
	const coordinated=['CROSS_MAP_SYNC','WOMBO_ENGAGE','PEEL_CARRY','BAIT_TRAP'].includes(req.tactic);
	const pool=s.resourceType==='ammo' ? s.mana : (s.resource ?? s.mana);
	function reachesRally(slot) {
		const skill=ctx.myHeroSpec[slot], state=s.skills[slot];
		if (!state.rank || state.cooldownTicks || state.charges===0 || s.silencedTicks) return false;
		if (s.resourceType!=='none' && pool<(skill.manaCostByRank[state.rank-1] || 0)) return false;
		return skill.primitives.some(p=>{
			if (p.id!=='P16' && p.id!=='P28') return false;
			const reach=Math.max(p.range || 0,skill.castRangeByRank?.[state.rank-1] || 0);
			if (p.effect?.kind==='ally_arrival') return ctx.allies.some(a=>a.hp>0 && order.dist(s.position,a.position)<=reach && order.dist(a.position,req.rallyPos)<=Math.max(350,p.radius || 0));
			return reach>=travel && (p.id!=='P28' || skill.targeting!=='self');
		});
	}
	const remote=!!req.rallyPos && !(pit && order.role==='bot') && (pit || coordinated) && ['Q','W','E','R'].some(reachesRally);
	const speed=Math.max(1,s.stats.moveSpeed/10);
	let walkTicks=Math.ceil(travel/speed);
	if (pit && order.role==='bot' && req.rallyPos && travel>550) {
		const path=ctx.nav.findPath(s.position,req.rallyPos);
		walkTicks=path.length ? Math.ceil(path.reduce((n,p,i)=>n+order.dist(i?path[i-1]:s.position,p),0)/speed) : Infinity;
	}
	const crossSync=req.tactic==='CROSS_MAP_SYNC';
	const window=pit ? 900 : crossSync ? 700 : req.tactic ? 180 : 60;
	const budget=Math.max(0,(pending.executeTick ?? ctx.tick+(req.etaTicks || 0))-ctx.tick)+window;
	const teleport=order.tpCall && c?.proposalId===pending.proposalId;
	const trapped=!teleport && walkTicks>budget;
	const botPit=pit && order.role==='bot';
	const depleted=botPit ? s.hp<=s.maxHp*.38 || ['mana','energy'].includes(s.resourceType) && pool<20 : lowResources(s);
	const reason=depleted?'LOW_HP_MP':pit && (order.defense || order.criticalBase)?'WAVE_TRAPPED':pit && order.pitReady?.(req.rallyPos)===false?'DANGER_FOG':!remote && trapped?'WAVE_TRAPPED':undefined;
	return reason ? {kind:'REJECT',proposalId:pending.proposalId,reason} : {kind:'ACK',proposalId:pending.proposalId,readyInTicks:teleport ? Math.min(60,walkTicks) : remote && crossSync ? Math.min(walkTicks,120) : remote ? 1 : walkTicks};
}
module.exports = (ctx, order) => {
		const {self:s, allies, sense, tick, comms}=ctx, {dist, focus:threat, defense}=order, c=comms.activeContract;
		const gapTo=t=>dist(s.position,t.position);
		if (tick < lastPingTick) { lastPingTick = -100; lastPlanIntent = ''; pitNotice=rallyNotice=undefined; }
		if (!s.hp) return;
		if (order.reply) return order.reply;
		if (order.disengaging && tick-lastPingTick>=80) {
			lastPingTick=tick;
			return {kind:'PING',pingKind:'RETREAT',pos:s.position};
		}
		const pingFallback = (boss) => {
			if (c || tick - lastPingTick < 40) return;
			if (s.hp < s.maxHp * 0.35 && order.enemiesNear > 0 && order.fountain) {
				lastPingTick = tick;
				return { kind: 'PING', pingKind: 'RETREAT', pos: order.fountain };
			}
			const board = comms.board || [];
			const missingReported = new Set(board.filter(m => m.operation.kind === 'PING' && m.operation.pingKind === 'ENEMY_MISSING' && tick - m.tick <= 120).map(m => m.operation.seatId));
			const missing = Object.entries(sense.lastSeenEnemies || {}).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
				.find(([seatId, rec]) => rec.elapsedTicks >= 160 && rec.elapsedTicks <= 240 && !missingReported.has(seatId));
			if (missing) {
				lastPingTick = tick;
				return { kind: 'PING', pingKind: 'ENEMY_MISSING', seatId: missing[0] };
			}
			if (!order.prepPit && !order.preEpicRally && tick - lastPingTick >= 160) {
				const planIntent = defense ? 'DEFEND_STRUCTURE' : order.siege ? 'PUSH_TOWER' :
					boss ? (boss.kind === 'voidgrubs' ? 'CONTEST_GRUBS' : boss.kind === 'herald' ? 'CONTEST_HERALD' : boss.kind.endsWith('dragon') ? 'CONTEST_DRAGON' : 'START_BARON') : 'GROUP';
				if (planIntent !== lastPlanIntent || tick - lastPingTick >= 300) {
					lastPingTick = tick; lastPlanIntent = planIntent;
					const pos = order.anchor && { x: Math.max(0, Math.min(16000, Math.round(order.anchor.x))), y: Math.max(0, Math.min(16000, Math.round(order.anchor.y))) };
					return { kind: 'PING', pingKind: 'PLAN', intent: planIntent, ...(pos && { targetPos: pos }) };
				}
			}
		};
		const push = c?.status === 'LOCKED_CONTRACT' && c.request.intent === 'PUSH_TOWER';
		if (pushId !== (push && c.proposalId)) {
			pushId = push && c.proposalId;
			knownAtLock.clear(); attempted.clear();
			if (push && tick <= c.lockedTick+1) {
				for (const m of sense.monsters) if (m.hp > 0 && epicKinds.includes(m.kind)) knownAtLock.add(m.id);
			}
		}
		if (defense || order.criticalBase) return pingFallback();
		if (order.freeSiege) {
			const target=order.conversion || order.structure;
			if (!c && target?.hp>0 && tick>=comms.nextInitiationTick && tick-lastPingTick>=60) {
				const seats=allies.filter(a=>a.hp && dist(a.position,target.position)<=4500).map(a=>a.seatId);
				if (seats.length) {lastPingTick=tick;return propose('PUSH_TOWER',target,seats);}
			}
			return;
		}
		const stagingPit=order.prepPit || order.preEpicRally && order.preEpicPit;
		if (stagingPit) {
			const plan=order.tradePit ? 'PUSH_TOWER' : 'GROUP';
			const targetPos=order.tradePit ? order.anchor : stagingPit;
			const left=order.pitCountdown ?? order.preEpicEta, stage=left<=200 ? 10 : left<=600 ? 30 : left<=1200 ? 60 : 0;
			const key=stagingPit.x+'@'+(left>0?tick+left:'alive')+'/'+stage+'/'+plan;
			const lock=c?.status==='LOCKED_CONTRACT' && ['START_BARON','CONTEST_DRAGON'].includes(c.request.intent) && c.request.rallyPos && dist(c.request.rallyPos,stagingPit)<=1800 && (c.initiator===s.seatId || c.responses.some(r=>r.seatId===s.seatId && r.kind==='ACK'));
			if (order.role==='bot' && stage && !order.tradePit && !lock && dist(s.position,stagingPit)>2000) {
				const id=stagingPit.x+'@'+(left>0?tick+left:'alive');
				if (rallyNotice?.id!==id || tick<rallyNotice.tick) rallyNotice={id,tick:tick-120};
				const danger=sense.visibleEnemies.filter(e=>e.hp>0 && (gapTo(e)<=1550 || dist(e.position,stagingPit)<=1800)).sort((a,b)=>gapTo(a)-gapTo(b))[0];
				if (danger && (!rallyNotice.sos || tick-rallyNotice.sos>=160)) {
					rallyNotice.sos=tick;
					return {kind:'SOS',threatId:danger.id};
				}
				if (!c && tick>=comms.nextInitiationTick && tick-rallyNotice.tick>=120 && order.pitReady(stagingPit)) {
					const invitedSeats=allies.filter(a=>a.hp>0 && ['2','5','3'].includes(a.seatId[1])).map(a=>a.seatId);
					if (invitedSeats.length) {
						rallyNotice.tick=tick;
						return {kind:'PROPOSE',intent:order.visionPit==='dragon'?'CONTEST_DRAGON':'START_BARON',rallyPos:stagingPit,etaTicks:Math.ceil((dist(s.position,stagingPit)-1250)/Math.max(1,s.stats.moveSpeed/10)),invitedSeats};
					}
				}
			}
			const moving=order.tradePit || order.pitApproach || order.atPit || order.prepRally && !order.threatened && s.hp>=s.maxHp*.45 || ['START_BARON','CONTEST_DRAGON'].includes(order.request?.intent);
			if (stage && moving && key!==pitNotice) {
				pitNotice=key; lastPlanIntent=plan; lastPingTick=tick;
				return {kind:'PING',pingKind:'PLAN',intent:plan,targetPos};
			}
			if (order.tradePit || order.pitApproach && !order.pitReady(stagingPit)) return;
		}
		const dragonFirst=ctx.playbook?.objectiveFocus==='dragon_soul_first';
		const urgentBoss=!defense && sense.monsters.filter(m=>m.hp>0 && m.hp<m.maxHp && ['baron','elder_dragon','elemental_dragon'].includes(m.kind) && gapTo(m)<=4500 && order.pitReady?.(m.position,true)!==false)
			.sort((a,b)=>Number(b.kind==='elder_dragon')-Number(a.kind==='elder_dragon') || Number(b.kind.endsWith('dragon')===dragonFirst)-Number(a.kind.endsWith('dragon')===dragonFirst) || gapTo(a)-gapTo(b))[0];
		if (tick < comms.nextInitiationTick) return pingFallback();
		const canPreempt=urgentBoss && !['START_BARON','CONTEST_DRAGON'].includes(c?.request?.intent);
		if (canPreempt && !lowResources(s) && !(push && attempted.has(urgentBoss.id))) {
			const seats=allies.filter(a=>!lowResources(a) && dist(a.position,urgentBoss.position)<=4500).map(a=>a.seatId).slice(0,4);
			if (seats.length) {
				const primary=ctx.playbook?.primaryEngageSeat;
				const anchorSeat=primary===s.seatId || seats.includes(primary) ? primary : seats[0];
				if (push) attempted.add(urgentBoss.id);
				return {...propose(urgentBoss.kind==='baron'?'START_BARON':'CONTEST_DRAGON',urgentBoss,seats),tactic:'WOMBO_ENGAGE',needTag:'BALL_OR_BUFF_DELIVERY',anchorSeat};
			}
		}
		if (c && (!push || tick < c.executeTick+(urgentBoss?0:60))) return pingFallback();
		if (push) {
			const danger = sense.visibleEnemies.find(e => e.hp > 0 && gapTo(e) <= Math.max(750,(e.attackRange || 550)+200));
			if (danger && s.hp < s.maxHp*0.435 && allies.some(a => a.hp > 0 && gapTo(a) <= 3500))
				return {kind:'SOS',threatId:danger.id};
			if (defense) return;
			const fresh = sense.monsters.filter(m => m.hp > 0 && epicKinds.includes(m.kind) && order.pitReady?.(m.position,m.hp<m.maxHp)!==false && (m===urgentBoss || !knownAtLock.has(m.id)) && !attempted.has(m.id))
				.sort((a,b) => Number(b===urgentBoss)-Number(a===urgentBoss) || gapTo(a)-gapTo(b));
			for (const m of fresh) {
				const invitedSeats = allies.filter(a => a.hp > a.maxHp*0.4 && dist(a.position,m.position) <= 4200).map(a => a.seatId);
				if (!invitedSeats.length) continue;
				attempted.add(m.id);
				return propose(m.kind.endsWith('dragon')?'CONTEST_DRAGON':'START_BARON',m,invitedSeats);
			}
			return;
		}
		const carry=s.seatId===ctx.playbook?.protectedCarrySeat || order.directive?.comboRole==='cleanup_carry';
		const peeling=carry && (s.hp<s.maxHp*.62 || s.stunnedTicks>0 || s.rootedTicks>0 || s.silencedTicks>0);
		if (peeling || order.baitReady) {
			const foe=sense.visibleEnemies.filter(e=>e.hp>0 && !e.stasisTicks && gapTo(e)<=Math.max(900,s.stats.attackRange+220)).sort((a,b)=>gapTo(a)-gapTo(b))[0];
			const nearby=allies.filter(a=>a.hp>0 && gapTo(a)<=1800).sort((a,b)=>Number(b.seatId===ctx.playbook?.primaryEngageSeat)-Number(a.seatId===ctx.playbook?.primaryEngageSeat) || gapTo(a)-gapTo(b));
			const seats=nearby.slice(0,2).map(a=>a.seatId);
			if (seats.length && (foe || order.baitReady)) return {...propose('GANK',foe || s,seats),rallyPos:s.position,targetId:foe?.id,tactic:peeling && foe?'PEEL_CARRY':'BAIT_TRAP',needTag:'HARD_CC',anchorSeat:seats[0]};
		}
		if (order.diveCandidate && !defense) {
			const d=order.diveCandidate;
			if (d.invitedSeats.length) return {...propose('DIVE_TOWER',d.target,d.invitedSeats),needTag:'TANK_TOWER',anchorSeat:d.anchorSeat};
		}
		if (order.crossMapTrade && (!epicKinds.includes(order.crossMapTrade.kind) || order.pitReady?.(order.crossMapTrade.position)!==false)) {
			const t=order.crossMapTrade, invitedSeats=allies.filter(a=>a.hp && dist(a.position,t.position)<2400).map(a=>a.seatId);
			if (invitedSeats.length) return {...propose(t.kind==='turret'?'PUSH_TOWER':t.homeSide?'INVADE_BUFF':'START_BARON',t,invitedSeats),tactic:'CROSS_MAP_SYNC',anchorSeat:invitedSeats[0]};
		}
		if (threat && s.hp < s.maxHp*0.435) return {kind:'SOS',threatId:threat.id};
		const boss = urgentBoss || (!defense && order.obj && epicKinds.includes(order.obj.kind) ? order.obj : undefined);
		const earlyDragon=boss?.kind==='elemental_dragon' && tick<24000;
		const passiveHold = order.lanePhase && order.role !== 'support' && (order.hold || order.holdForFarm || order.avoidTrade || order.declinedTrade || order.laneDisengage);
		const laneReady=order.role!=='bot' || !order.lanePhase || order.waveCrashed && !order.laneHoldReason;
		const pick = laneReady && threat && (order.enemiesNear < order.alliesNear || threat.hp < threat.maxHp*0.55);
		const target = boss || (pick && threat) || (order.structureCover && order.structure);
		if (!target) return pingFallback(boss);
		const respondRange = a => target === threat ? (s.lolRules && a.seatId[1] === '2' ? 4200 : 2000) : earlyDragon ? 5400 : 4200;
		const localObjective = boss && (boss.kind === 'herald' || boss.kind === 'voidgrubs');
		const teamObjective = boss && !localObjective && !earlyDragon;
		const invited = allies.filter(a=>a.hp>0 && (teamObjective || a.hp>a.maxHp*0.4 && dist(a.position,target.position)<respondRange(a)))
			.sort((a,b)=>dist(a.position,target.position)-dist(b.position,target.position)).slice(0,teamObjective ? 4 : earlyDragon ? 3 : 2).map(a=>a.seatId);
		if (target === threat && passiveHold && !invited.some(id => id[1] !== '5')) return pingFallback(boss);
		if (invited.length) return {kind:'PROPOSE',intent:boss ? (boss.kind==='baron' || localObjective?'START_BARON':localObjective?'PUSH_TOWER':'CONTEST_DRAGON') :
			target===threat?'GANK':'PUSH_TOWER',rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats:invited};
		return pingFallback(boss);
	};
module.exports.reply=reply;
module.exports.lowResources=lowResources;
