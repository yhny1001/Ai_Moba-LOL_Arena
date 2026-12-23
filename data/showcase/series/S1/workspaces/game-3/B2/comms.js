let lastPingTick = -100, lastPlanIntent = '', lastUrgentProposalTick = -200;
const epicKinds = ['baron','elemental_dragon','elder_dragon','herald','voidgrubs'];
let pushId;
const knownAtLock = new Set(), attempted = new Set();
function propose(intent,target,invitedSeats) {
	return {kind:'PROPOSE',intent,rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats};
}
function proposeEpic(monster,invitedSeats) {
	return {...propose(monster.kind==='baron'?'START_BARON':'CONTEST_DRAGON',monster,invitedSeats),tactic:'WOMBO_ENGAGE',needTag:'BALL_OR_BUFF_DELIVERY'};
}
module.exports = (ctx, order) => {
		const {self:s, allies, sense, tick, comms}=ctx, {dist, focus:threat, defense}=order, c=comms.activeContract;
		const gapTo=t=>dist(s.position,t.position);
		if (tick < lastPingTick) { lastPingTick = -100; lastPlanIntent = ''; lastUrgentProposalTick = -200; }
		if (!s.hp) return;
		const contracts = comms.activeContracts?.length ? comms.activeContracts : (c ? [c] : []);
		const pending = (true
			? contracts.find(k => k.status === 'PENDING' && k.request.invitedSeats.includes(s.seatId) && !k.responses.some(r => r.seatId === s.seatId))
			: (c?.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId === s.seatId) ? c : undefined));
		if (pending) {
			const req=pending.request, intent=req.intent;
			const pit=intent==='CONTEST_DRAGON' || intent==='START_BARON';
			const travel=req.kind==='PROPOSE'?dist(s.position,req.rallyPos):0;
			const canCross = req.tactic==='CROSS_MAP_SYNC' || order.globalArrival || order.tpCall ||
				s.skills.R.rank && !s.skills.R.cooldownTicks && ctx.myHeroSpec.R.primitives.some(p => p.id==='P16' || (p.range||0)>=2000);
			const trapped=(!pit && travel>4500 && !order.tpCall && !canCross) || pit && defense || !order.tpCall && !canCross && order.laneDuty && intent==='CONTEST_DRAGON' && travel>5500;
			const speed=Math.max(1,s.stats.moveSpeed/10), eta=Math.ceil(travel/speed), tooFar=!!(req.rallyPos && eta>300);
			const reason=order.longGank||tooFar?'WAVE_TRAPPED':s.hp<s.maxHp*0.395 || (['mana','energy'].includes(s.resourceType) && (s.resource??s.mana)<20)?'LOW_HP_MP':trapped?'WAVE_TRAPPED':undefined;
			return reason ? {kind:'REJECT',proposalId:pending.proposalId,reason} :
				{kind:'ACK',proposalId:pending.proposalId,readyInTicks:Math.max(0,Math.min(300,eta))};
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
		if (order.freeSiege && !defense && !(order.respawnIn < 80 && order.finishPosture==='disciplined_reset')) {
			const end = order.conversion || (order.structure && (order.structure.kind==='nexus' || order.structure.tier==='nexus' || order.structure.kind==='inhibitor') ? order.structure : undefined);
			if (end && tick - lastUrgentProposalTick >= 40) {
				const invitedSeats = allies.filter(a => a.hp>a.maxHp*0.3 && dist(a.position, end.position)<=4500).map(a => a.seatId);
				if (invitedSeats.length) {
					lastUrgentProposalTick = tick;
					return {...propose('PUSH_TOWER', end, invitedSeats), tactic:'WOMBO_ENGAGE', needTag:'TANK_TOWER'};
				}
			}
		}
		const objectiveUrgent = !order.freeSiege && (sense.monsters.some(m=>m.hp>0 && m.hp<m.maxHp && ['baron','elder_dragon','elemental_dragon'].includes(m.kind)) || ((sense.deadEnemies||0)>=2 && sense.monsters.some(m=>m.hp>0 && (m.kind==='baron'||m.kind==='elder_dragon'))));
		if (tick < comms.nextInitiationTick || c && (!push || tick < c.executeTick+60) && !objectiveUrgent) return pingFallback();
		if (objectiveUrgent && !push && !defense && tick - lastUrgentProposalTick >= 90) {
			const urgent = sense.monsters.filter(m=>m.hp>0 && ['baron','elder_dragon','elemental_dragon'].includes(m.kind)).sort((a,b)=>(a.kind==='baron'?0:a.kind==='elder_dragon'?1:2)-(b.kind==='baron'?0:b.kind==='elder_dragon'?1:2)||a.hp-b.hp)[0];
			const sameTarget = !!(c && urgent && c.request?.targetId === urgent.id);
			const cooled = !c || c.status === 'RESOLVED' || sameTarget || tick >= (c.executeTick || 0) + 60;
			const lockedOther = c && c.status === 'LOCKED_CONTRACT' && c.request?.intent !== 'PUSH_TOWER' && !sameTarget;
			const invitedSeats = urgent && cooled && !lockedOther && allies.filter(a=>a.hp>a.maxHp*0.4 && dist(a.position,urgent.position)<=4200).map(a=>a.seatId);
			if (invitedSeats && invitedSeats.length) {
				lastUrgentProposalTick = tick;
				return proposeEpic(urgent,invitedSeats);
			}
		}
		if (push) {
			const danger = sense.visibleEnemies.find(e => e.hp > 0 && gapTo(e) <= Math.max(750,(e.attackRange || 550)+200));
			if (danger && s.hp < s.maxHp*0.395 && allies.some(a => a.hp > 0 && gapTo(a) <= 3500))
				return {kind:'SOS',threatId:danger.id};
			if (defense) return;
			const bleedingBaron = sense.monsters.find(m => m.hp>0 && m.hp<m.maxHp && (m.kind==='baron'||m.kind==='elder_dragon'));
			const majorReady = bleedingBaron || sense.monsters.find(m => m.hp>0 && (m.kind==='baron'||m.kind==='elder_dragon') && (((sense.deadEnemies||0)>=2) || (m.kind==='baron' && order.deathAdvantage>=1)));
			if (majorReady && !order.freeSiege && tick>=c.executeTick+60) {
				const invitedSeats=allies.filter(a=>a.hp>a.maxHp*0.4 && dist(a.position,majorReady.position)<=4200).map(a=>a.seatId);
				if (invitedSeats.length) return proposeEpic(majorReady,invitedSeats);
			}
			const fresh = sense.monsters.filter(m => m.hp > 0 && epicKinds.includes(m.kind) && !knownAtLock.has(m.id) && !attempted.has(m.id))
				.sort((a,b) => gapTo(a)-gapTo(b));
			for (const m of fresh) {
				const invitedSeats = allies.filter(a => a.hp > a.maxHp*0.4 && dist(a.position,m.position) <= 4200).map(a => a.seatId);
				if (!invitedSeats.length) continue;
				attempted.add(m.id);
				return propose(m.kind.endsWith('dragon')?'CONTEST_DRAGON':'START_BARON',m,invitedSeats);
			}
			return;
		}
		if (order.diveCandidate && !defense) {
			const d=order.diveCandidate;
			if (d.invitedSeats.length) return {...propose('DIVE_TOWER',d.target,d.invitedSeats),needTag:'TANK_TOWER',anchorSeat:d.anchorSeat};
		}
		if (order.crossMapTrade) {
			const t=order.crossMapTrade, invitedSeats=allies.filter(a=>a.hp && dist(a.position,t.position)<2400).map(a=>a.seatId);
			if (invitedSeats.length) return propose(t.kind==='turret'?'PUSH_TOWER':t.homeSide?'INVADE_BUFF':'START_BARON',t,invitedSeats);
		}
		if (threat && s.hp < s.maxHp*0.395) return {kind:'SOS',threatId:threat.id};
		const bleedingMajor = !defense && sense.monsters.filter(m => m.hp>0 && m.hp<m.maxHp && (m.kind==='baron'||m.kind==='elder_dragon'||m.kind==='elemental_dragon')).sort((a,b)=>(a.kind==='baron'?0:a.kind==='elder_dragon'?1:2)-(b.kind==='baron'?0:b.kind==='elder_dragon'?1:2)||a.hp-b.hp)[0];
		const objBoss = !defense && order.obj && epicKinds.includes(order.obj.kind) ? order.obj : undefined;
		const boss = objBoss || bleedingMajor;
		const earlyDragon=boss?.kind==='elemental_dragon' && tick<24000;
		const passiveHold = order.lanePhase && order.role !== 'support' && (order.hold || order.holdForFarm || order.avoidTrade || order.declinedTrade || order.laneDisengage);
		const pick = threat && (order.enemiesNear < order.alliesNear || threat.hp < threat.maxHp*0.55);
		const target = boss || (pick && threat) || (order.structureCover && order.structure);
		if (!target) return pingFallback(boss);
		const respondRange = a => target === threat ? (s.lolRules && a.seatId[1] === '2' ? 4200 : 2000) : earlyDragon ? 5400 : 4200;
		const localObjective = boss && (boss.kind === 'herald' || boss.kind === 'voidgrubs');
		const teamObjective = boss && !localObjective && !earlyDragon;
		const invited = allies.filter(a=>teamObjective || a.hp>a.maxHp*0.4 && dist(a.position,target.position)<respondRange(a))
			.sort((a,b)=>dist(a.position,target.position)-dist(b.position,target.position)).slice(0,teamObjective ? 4 : earlyDragon ? 3 : 2).map(a=>a.seatId);
		if (target === threat && passiveHold && !invited.some(id => id[1] !== '5')) return pingFallback(boss);
		if (invited.length) {
			const intent=boss ? (boss.kind==='elemental_dragon'?'CONTEST_DRAGON':'START_BARON') : target===threat?'GANK':'PUSH_TOWER';
			const msg={kind:'PROPOSE',intent,rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats:invited};
			if (order.crossMapTrade || order.globalArrival) {
				msg.tactic='CROSS_MAP_SYNC'; msg.needTag='GLOBAL_ARRIVAL';
				const anchor=ctx.playbook?.primaryEngageSeat;
				if (anchor && anchor!==s.seatId) msg.anchorSeat=anchor;
			} else if (boss && (boss.kind==='baron'||boss.kind==='elder_dragon')) {
				msg.tactic='WOMBO_ENGAGE'; msg.needTag='BALL_OR_BUFF_DELIVERY';
				const anchor=ctx.playbook?.primaryEngageSeat;
				if (anchor && anchor!==s.seatId) msg.anchorSeat=anchor;
			} else if (target===threat && ctx.playbook?.seatDirectives?.[s.seatId]?.comboRole==='peel_warden') {
				const carry=allies.find(a => a.seatId===ctx.playbook?.protectedCarrySeat && a.hp>0 && a.hp<a.maxHp*0.55);
				if (carry) { msg.tactic='PEEL_CARRY'; msg.needTag='HARD_CC'; msg.anchorSeat=carry.seatId; }
			} else if (target===threat && ctx.nav.isBrush(s.position) && (sense.deadEnemies||0)>=1) {
				msg.tactic='BAIT_TRAP'; msg.needTag='HARD_CC';
				const anchor=ctx.playbook?.primaryEngageSeat;
				if (anchor && anchor!==s.seatId) msg.anchorSeat=anchor;
			}
			return msg;
		}
		return pingFallback(boss);
	};
