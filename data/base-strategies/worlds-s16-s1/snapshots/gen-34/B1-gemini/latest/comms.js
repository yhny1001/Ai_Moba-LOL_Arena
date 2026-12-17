let lastPingTick = -100, lastPlanIntent = '', lastMajorPrepTick = -1000;
const epicKinds = ['baron','elemental_dragon','elder_dragon','herald','voidgrubs'];
let pushId;
const knownAtLock = new Set(), attempted = new Set();
function propose(intent,target,invitedSeats) {
	return {kind:'PROPOSE',intent,rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats};
}
module.exports = (ctx, order) => {
		const {self:s, allies, sense, tick, comms}=ctx, {dist, focus:threat, defense}=order, c=comms.activeContract;
		const gapTo=t=>dist(s.position,t.position);
		if (tick < lastPingTick) { lastPingTick = -100; lastPlanIntent = ''; }
		if (tick < lastMajorPrepTick) lastMajorPrepTick = -1000;
		if (!s.hp) return;
		const objFocus = ctx.playbook?.objectiveFocus;
		const pubDragons = sense.public?.dragons, pubSoul = sense.public?.soul;
		const soulPoint = Boolean(pubDragons && ((pubDragons.blue >= 3 && !pubSoul?.blue) || (pubDragons.red >= 3 && !pubSoul?.red)));
		const dragonDamaged = sense.monsters.some(m => (m.kind === 'elemental_dragon' || m.kind === 'elder_dragon') && m.hp > 0 && m.hp < m.maxHp);
		const contracts = comms.activeContracts?.length ? comms.activeContracts : (c ? [c] : []);
		const pending = (true
			? contracts.find(k => k.status === 'PENDING' && k.request.invitedSeats.includes(s.seatId) && !k.responses.some(r => r.seatId === s.seatId))
			: (c?.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId === s.seatId) ? c : undefined));
		if (pending) {
			const req=pending.request, intent=req.intent, tactic=req.tactic;
			const pit=intent==='CONTEST_DRAGON' || intent==='START_BARON';
			const travel=req.kind==='PROPOSE'?dist(s.position,req.rallyPos):0;
			const hasTp=s.summoners.some(sm=>sm.spell==='teleport' && !sm.cooldownTicks);
			const crossMapOk=tactic==='CROSS_MAP_SYNC' && (travel<=4500 || order.tpCall || hasTp || req.anchorSeat===s.seatId || ['Q','W','E','R'].some(k=>s.skills[k].rank && !s.skills[k].cooldownTicks && ctx.myHeroSpec[k].primitives.some(p=>p.id==='P16')));
			const peelOk=tactic==='PEEL_CARRY' && travel<=2600 && !defense;
			const urgentDragon = pit && (objFocus === 'dragon_soul_first' || soulPoint || dragonDamaged);
			const dragonTravelLim = urgentDragon ? 8000 : 5500;
			const dutyBlocksDragon = order.laneDuty && !(order.waveCrashed || !order.waveToCollect);
			const pitReady = pit && !defense && s.hp >= s.maxHp * 0.36 && (hasTp || order.tpCall || travel <= 5500);
			const hpFloor = pitReady ? 0.36 : 0.408;
			const trapped=(!pit && !crossMapOk && !peelOk && travel>4500 && !order.tpCall && !hasTp) || pit && defense || !pitReady && !order.tpCall && !hasTp && dutyBlocksDragon && intent==='CONTEST_DRAGON' && travel>dragonTravelLim;
			const reason=order.longGank && !crossMapOk?'WAVE_TRAPPED':s.hp<s.maxHp*hpFloor || (!pitReady && ['mana','energy'].includes(s.resourceType) && (s.resource??s.mana)<20)?'LOW_HP_MP':trapped?'WAVE_TRAPPED':undefined;
			return reason ? {kind:'REJECT',proposalId:pending.proposalId,reason} :
				{kind:'ACK',proposalId:pending.proposalId,readyInTicks:Math.min(20,s.attackCooldownTicks)};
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
		const urgentBoss = !defense && !order.criticalBase && sense.monsters.filter(m =>
			['baron','elder_dragon','elemental_dragon'].includes(m.kind) && m.hp > 0 &&
			(m.hp < m.maxHp || (sense.deadEnemies || 0) >= 2 && (m.kind === 'baron' || m.kind === 'elder_dragon' || gapTo(m) <= 4500))
		).sort((a,b) => gapTo(a) - gapTo(b))[0];
		const newUrgentBoss = urgentBoss && c?.request?.targetId !== urgentBoss.id;
		const protSeat = ctx.playbook?.protectedCarrySeat, primarySeat = ctx.playbook?.primaryEngageSeat;
		const protThreat = protSeat && sense.visibleEnemies.find(e => e.hp > 0 && allies.some(a => a.hp > 0 && a.seatId === protSeat && dist(a.position, e.position) <= 650));
		const inBrushTrap = !defense && !order.criticalBase && Boolean(threat) && ctx.nav.isBrush(s.position) && order.alliesNear >= 2;
		const urgentTactic = !defense && !order.criticalBase && Boolean(order.diveCandidate || order.crossMapTrade || protThreat || inBrushTrap);
		if (tick < comms.nextInitiationTick) return pingFallback(urgentBoss);
		const majorIntent = (order.visionPit === 'baron' || order.preEpicPit?.y > 8000) ? 'START_BARON' : 'CONTEST_DRAGON';
		const majorPrepCall = Boolean((order.majorSoon && order.majorPitPos || order.preEpicPit && order.preEpicEta <= 1200) && !defense && !order.criticalBase &&
			tick - lastMajorPrepTick >= 480 && !c);
		if (c && (!push || tick < c.executeTick+60) && !newUrgentBoss && !urgentTactic) return pingFallback(urgentBoss);
		if (push && !newUrgentBoss && !urgentTactic) {
			const danger = sense.visibleEnemies.find(e => e.hp > 0 && gapTo(e) <= Math.max(750,(e.attackRange || 550)+200));
			if (danger && s.hp < s.maxHp*0.408 && allies.some(a => a.hp > 0 && gapTo(a) <= 3500))
				return {kind:'SOS',threatId:danger.id};
			if (defense) return;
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
		if (majorPrepCall) {
			const rallyPos = order.majorPitPos || order.preEpicRally || order.preEpicPit;
			const invitedSeats = allies.filter(a => a.hp > 0).map(a => a.seatId);
			if (invitedSeats.length && rallyPos) {
				lastMajorPrepTick = tick;
				return { kind: 'PROPOSE', intent: majorIntent, rallyPos, etaTicks: 20, invitedSeats, tactic: 'CROSS_MAP_SYNC', anchorSeat: primarySeat || s.seatId };
			}
		}
		if (order.diveCandidate && !defense) {
			const d=order.diveCandidate;
			if (d.invitedSeats.length) return {...propose('DIVE_TOWER',d.target,d.invitedSeats),tactic:'WOMBO_ENGAGE',needTag:'TANK_TOWER',anchorSeat:d.anchorSeat};
		}
		if (order.crossMapTrade) {
			const t=order.crossMapTrade, invitedSeats=allies.filter(a=>a.hp && dist(a.position,t.position)<2400).map(a=>a.seatId);
			if (invitedSeats.length) return {...propose(t.kind==='turret'?'PUSH_TOWER':t.homeSide?'INVADE_BUFF':'START_BARON',t,invitedSeats),tactic:'CROSS_MAP_SYNC',anchorSeat:s.seatId};
		}
		if (threat && s.hp < s.maxHp*0.408) return {kind:'SOS',threatId:threat.id};
		const boss = !defense && !order.criticalBase && (urgentBoss || (order.obj && epicKinds.includes(order.obj.kind) ? order.obj : undefined)) || undefined;
		const earlyDragon=boss?.kind==='elemental_dragon' && tick<24000;
		const passiveHold = order.lanePhase && order.role !== 'support' && (order.hold || order.holdForFarm || order.avoidTrade || order.declinedTrade || order.laneDisengage);
		const pick = threat && (order.enemiesNear < order.alliesNear || threat.hp < threat.maxHp*0.55);
		const target = boss || protThreat || (pick && threat) || (inBrushTrap && threat) || (order.structureCover && order.structure);
		if (!target) return pingFallback(boss);
		const respondRange = a => target === threat ? (s.lolRules && a.seatId[1] === '2' ? 4200 : 2000) : earlyDragon ? 5400 : 4200;
		const localObjective = boss && (boss.kind === 'herald' || boss.kind === 'voidgrubs');
		const isDragonBoss = boss && (boss.kind === 'elemental_dragon' || boss.kind === 'elder_dragon');
		const hasPitAnchor = isDragonBoss && (sense.wards.some(w => w.side === order.side && dist(w.position, target.position) <= 1500) ||
			sense.minions.some(m => m.hp > 0 && m.side === order.side && dist(m.position, target.position) <= 1500));
		const allyCanJoinDragon = a => isDragonBoss && a.hp > a.maxHp * 0.4 && (
			a.summoners?.some(sm => sm.spell === 'teleport' && !sm.cooldownTicks) ||
			(a.seatId[1] === '1' || a.seatId[1] === '2') && hasPitAnchor
		);
		const teamObjective = boss && !localObjective && (!earlyDragon || objFocus === 'dragon_soul_first' || soulPoint || dragonDamaged);
		const inviteCap = teamObjective || (isDragonBoss && allies.some(allyCanJoinDragon)) ? 4 : earlyDragon ? 3 : 2;
		const invited = allies.filter(a=>teamObjective || allyCanJoinDragon(a) || a.hp>a.maxHp*0.4 && dist(a.position,target.position)<respondRange(a))
			.sort((a,b)=>dist(a.position,target.position)-dist(b.position,target.position)).slice(0,inviteCap).map(a=>a.seatId);
		if (target === threat && passiveHold && !invited.some(id => id[1] !== '5')) return pingFallback(boss);
		const protCarry = Boolean(protThreat && target === protThreat) || Boolean(protSeat && target === threat && allies.some(a => a.hp > 0 && a.seatId === protSeat && dist(a.position, threat.position) <= 900));
		const targetCc = target && target.seatId && (ctx.tactics?.ccLockTicks?.(target.id) || 0) >= 6;
		const targetMarks = target && target.seatId && Boolean(ctx.tactics?.alliedMarksOn?.(target.id)?.some(m => m.remainingStacks > 0));
		const propIntent = boss ? (boss.kind==='baron' || localObjective ? 'START_BARON' : 'CONTEST_DRAGON') :
			((target===threat || target===protThreat) ? 'GANK' : 'PUSH_TOWER');
		const propTactic = protCarry ? 'PEEL_CARRY' : inBrushTrap ? 'BAIT_TRAP' :
			(targetCc || targetMarks) ? 'WOMBO_ENGAGE' :
			(isDragonBoss && allies.some(allyCanJoinDragon)) ? 'CROSS_MAP_SYNC' :
			boss || ((target === threat || target === protThreat) && order.alliesNear >= 2) ? 'WOMBO_ENGAGE' :
			propIntent === 'PUSH_TOWER' ? 'CROSS_MAP_SYNC' : undefined;
		const propNeedTag = propTactic === 'WOMBO_ENGAGE' ? (targetMarks && !targetCc ? 'STACK_MARK' : 'KNOCKUP_CHAIN') :
			propTactic === 'CROSS_MAP_SYNC' && isDragonBoss ? 'GLOBAL_ARRIVAL' : undefined;
		const propAnchor = protCarry ? protSeat : primarySeat || s.seatId;
		if (invited.length) return {kind:'PROPOSE',intent:propIntent,rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats:invited,
			...(propTactic && {tactic:propTactic}),...(propNeedTag && {needTag:propNeedTag}),...(propAnchor && {anchorSeat:propAnchor})};
		return pingFallback(boss);
	};
