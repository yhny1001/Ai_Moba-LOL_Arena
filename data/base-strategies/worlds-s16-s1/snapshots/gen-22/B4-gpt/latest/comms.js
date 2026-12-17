let lastPingTick = -100, lastPlanIntent = '';
const epicKinds = ['baron','elemental_dragon','elder_dragon','herald','voidgrubs'];
let pushId;
const knownAtLock = new Set(), attempted = new Set();
function propose(intent,target,invitedSeats) {
	return {kind:'PROPOSE',intent,rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats};
}
function lowResources(s) {
	return s.hp<s.maxHp*0.435 || ['mana','energy'].includes(s.resourceType) && (s.resource??s.mana)<20;
}
function reply(ctx,order) {
	const {self:s,comms}=ctx, c=comms.activeContract;
	const contracts=comms.activeContracts?.length ? comms.activeContracts : c ? [c] : [];
	const pending=contracts.find(k=>k.status==='PENDING' && k.request.invitedSeats?.includes(s.seatId) && !k.responses.some(r=>r.seatId===s.seatId));
	if (!pending) return;
	const req=pending.request, pit=['CONTEST_DRAGON','START_BARON'].includes(req.intent);
	const travel=req.rallyPos ? order.dist(s.position,req.rallyPos) : 0;
	const cross=req.tactic==='CROSS_MAP_SYNC';
	const remote=cross && (order.tpCall || ['Q','W','E','R'].some(k=>{
		const skill=ctx.myHeroSpec[k], state=s.skills[k];
		return state.rank && !state.cooldownTicks && state.charges!==0 && !s.silencedTicks &&
			(s.resourceType==='none' || (s.resourceType==='ammo'?s.mana:s.resource??s.mana)>=(skill.manaCostByRank[state.rank-1]||0)) &&
			skill.primitives.some(p=>['P16','P28'].includes(p.id) && Math.max(p.range||0,skill.castRangeByRank?.[state.rank-1]||0)>=travel);
	}));
	const trapped=pit && order.defense || !order.tpCall && ((!pit && !cross && travel>4500) || (req.intent==='CONTEST_DRAGON' && order.laneDuty && travel>5500) ||
		req.intent==='GANK' && order.role==='bot' && order.lanePhase && (travel>1800 || order.clash && order.dist(order.clash,req.rallyPos)>1800 || order.waveState==='BOUNCE_IN'));
	const reason=lowResources(s)?'LOW_HP_MP':pit && (order.defense || order.criticalBase)?'WAVE_TRAPPED':pit && order.pitReady?.(req.rallyPos)===false?'DANGER_FOG':!remote && trapped?'WAVE_TRAPPED':undefined;
	return reason ? {kind:'REJECT',proposalId:pending.proposalId,reason} : {kind:'ACK',proposalId:pending.proposalId,readyInTicks:Math.min(20,s.attackCooldownTicks)};
}
module.exports = (ctx, order) => {
		const {self:s, allies, sense, tick, comms}=ctx, {dist, focus:threat, defense}=order, c=comms.activeContract;
		const gapTo=t=>dist(s.position,t.position);
		if (tick < lastPingTick) { lastPingTick = -100; lastPlanIntent = ''; }
		if (!s.hp) return;
		if (order.reply) return order.reply;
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
			if (tick - lastPingTick >= 160) {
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
		const dragonFirst=ctx.playbook?.objectiveFocus==='dragon_soul_first';
		const urgentBoss=!defense && sense.monsters.filter(m=>order.pitReady?.(m.position)!==false && m.hp>0 && m.hp<m.maxHp && ['baron','elder_dragon','elemental_dragon'].includes(m.kind) && gapTo(m)<=4500)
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
			const fresh = sense.monsters.filter(m => m.hp > 0 && epicKinds.includes(m.kind) && order.pitReady?.(m.position)!==false && (m===urgentBoss || !knownAtLock.has(m.id)) && !attempted.has(m.id))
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
