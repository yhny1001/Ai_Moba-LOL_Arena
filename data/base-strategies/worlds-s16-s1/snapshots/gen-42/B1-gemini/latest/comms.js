let lastPingTick = -100, lastPlanIntent = '', lastMajorPrepTick = -1000, pushId;
const epicKinds = ['baron', 'elemental_dragon', 'elder_dragon', 'herald', 'voidgrubs'];
const knownAtLock = new Set(), attempted = new Set();
const propose = (intent, target, invitedSeats, extra) => ({
	kind: 'PROPOSE', intent, rallyPos: target.position, targetId: target.id, etaTicks: 12, invitedSeats, ...extra
});
module.exports = (ctx, order) => {
	const { self: s, allies, sense, tick, comms } = ctx, { dist, focus: threat, defense, closing } = order, c = comms.activeContract;
	const gapTo = t => dist(s.position, t.position);
	if (tick < lastPingTick) { lastPingTick = -100; lastPlanIntent = ''; }
	if (tick < lastMajorPrepTick) lastMajorPrepTick = -1000;
	if (!s.hp) return;
	const pb = ctx.playbook || {}, objFocus = pb.objectiveFocus, pubD = sense.public?.dragons, pubS = sense.public?.soul;
	const soulPoint = Boolean(pubD && ((pubD.blue >= 3 && !pubS?.blue) || (pubD.red >= 3 && !pubS?.red)));
	const dragonDamaged = sense.monsters.some(m => (m.kind === 'elemental_dragon' || m.kind === 'elder_dragon') && m.hp > 0 && m.hp < m.maxHp);
	const zeroThreatSiege = Boolean(closing?.zeroThreatTicks > 0 && closing.onEnemyHighGround && !defense && !closing.homeUrgent);
	const contracts = comms.activeContracts?.length ? comms.activeContracts : (c ? [c] : []);
	const pending = contracts.find(k => k.status === 'PENDING' && k.request.invitedSeats.includes(s.seatId) && !k.responses.some(r => r.seatId === s.seatId));
	if (pending) {
		const req = pending.request, intent = req.intent, tactic = req.tactic;
		if (intent === 'DISENGAGE') return { kind: 'ACK', proposalId: pending.proposalId, readyInTicks: 0 };
		const pit = intent === 'CONTEST_DRAGON' || intent === 'START_BARON';
		const travel = req.kind === 'PROPOSE' ? dist(s.position, req.rallyPos) : 0;
		const hasTp = s.summoners.some(sm => sm.spell === 'teleport' && !sm.cooldownTicks);
		const tacticOk = (tactic === 'CROSS_MAP_SYNC' && (travel <= 4500 || order.tpCall || hasTp || req.anchorSeat === s.seatId)) ||
			((tactic === 'PEEL_CARRY' || tactic === 'WOMBO_ENGAGE' || tactic === 'BAIT_TRAP') && travel <= 2600 && !defense);
		const dragonLim = pit && (objFocus === 'dragon_soul_first' || soulPoint || dragonDamaged) ? 8000 : 5500;
		const dutyBlocks = order.laneDuty && !(order.waveCrashed || !order.waveToCollect);
		const pitReady = pit && !defense && !zeroThreatSiege && s.hp >= s.maxHp * 0.36 && (hasTp || order.tpCall || travel <= 5500);
		const trapped = (!pit && !tacticOk && travel > 4500 && !order.tpCall && !hasTp) ||
			(pit && (defense || zeroThreatSiege)) || (!pitReady && !order.tpCall && !hasTp && dutyBlocks && intent === 'CONTEST_DRAGON' && travel > dragonLim);
		const gankConflict = intent === 'GANK' && contracts.some(k => k.proposalId !== pending.proposalId && (k.status === 'PENDING' || k.status === 'LOCKED_CONTRACT') && k.request?.intent === 'GANK');
		const reason = gankConflict || (order.longGank && !tacticOk) || trapped ? 'WAVE_TRAPPED' :
			s.hp < s.maxHp * (pitReady ? 0.36 : 0.408) || (!pitReady && ['mana', 'energy'].includes(s.resourceType) && (s.resource ?? s.mana) < 20) ? 'LOW_HP_MP' : undefined;
		return reason ? { kind: 'REJECT', proposalId: pending.proposalId, reason } : { kind: 'ACK', proposalId: pending.proposalId, readyInTicks: Math.min(20, s.attackCooldownTicks) };
	}
	const pingFallback = (boss) => {
		if (c || tick - lastPingTick < 40) return;
		if (s.hp < s.maxHp * 0.35 && order.enemiesNear > 0 && order.fountain) { lastPingTick = tick; return { kind: 'PING', pingKind: 'RETREAT', pos: order.fountain }; }
		const missingRep = new Set((comms.board || []).filter(m => m.operation.kind === 'PING' && m.operation.pingKind === 'ENEMY_MISSING' && tick - m.tick <= 120).map(m => m.operation.seatId));
		const missing = Object.entries(sense.lastSeenEnemies || {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
			.find(([id, rec]) => rec.elapsedTicks >= 160 && rec.elapsedTicks <= 240 && !missingRep.has(id));
		if (missing) { lastPingTick = tick; return { kind: 'PING', pingKind: 'ENEMY_MISSING', seatId: missing[0] }; }
		if (tick - lastPingTick >= 160) {
			const plan = defense ? 'DEFEND_STRUCTURE' : (zeroThreatSiege || order.siege) ? 'PUSH_TOWER' :
				boss ? (boss.kind === 'voidgrubs' ? 'CONTEST_GRUBS' : boss.kind === 'herald' ? 'CONTEST_HERALD' : boss.kind.endsWith('dragon') ? 'CONTEST_DRAGON' : 'START_BARON') : 'GROUP';
			if (plan !== lastPlanIntent || tick - lastPingTick >= 300) {
				lastPingTick = tick; lastPlanIntent = plan;
				const pos = order.anchor && { x: Math.max(0, Math.min(16000, Math.round(order.anchor.x))), y: Math.max(0, Math.min(16000, Math.round(order.anchor.y))) };
				return { kind: 'PING', pingKind: 'PLAN', intent: plan, ...(pos && { targetPos: pos }) };
			}
		}
	};
	const push = c?.status === 'LOCKED_CONTRACT' && c.request.intent === 'PUSH_TOWER';
	if (pushId !== (push && c.proposalId)) {
		pushId = push && c.proposalId;
		knownAtLock.clear(); attempted.clear();
		if (push && tick <= c.lockedTick + 1) for (const m of sense.monsters) if (m.hp > 0 && epicKinds.includes(m.kind)) knownAtLock.add(m.id);
	}
	const urgentBoss = !defense && !order.criticalBase && !zeroThreatSiege && sense.monsters.filter(m =>
		['baron', 'elder_dragon', 'elemental_dragon'].includes(m.kind) && m.hp > 0 &&
		(m.hp < m.maxHp || (sense.deadEnemies || 0) >= 2 && (m.kind === 'baron' || m.kind === 'elder_dragon' || gapTo(m) <= 4500))
	).sort((a, b) => gapTo(a) - gapTo(b))[0];
	const newUrgentBoss = urgentBoss && c?.request?.targetId !== urgentBoss.id;
	const protSeat = pb.protectedCarrySeat, primarySeat = pb.primaryEngageSeat;
	const protThreat = protSeat && sense.visibleEnemies.find(e => e.hp > 0 && allies.some(a => a.hp > 0 && a.seatId === protSeat && dist(a.position, e.position) <= 650));
	const inBrushTrap = !defense && !order.criticalBase && Boolean(threat) && ctx.nav.isBrush(s.position) && order.alliesNear >= 2;
	const baseFinish = zeroThreatSiege && order.structure && (order.structure.kind === 'nexus' || order.structure.tier === 'nexus' || order.structure.kind === 'inhibitor') && c?.request?.targetId !== order.structure.id;
	const urgentTactic = !defense && !order.criticalBase && Boolean(baseFinish || order.diveCandidate || order.crossMapTrade || protThreat || inBrushTrap);
	if (tick < comms.nextInitiationTick) return pingFallback(urgentBoss);
	const majorPrepCall = Boolean(!zeroThreatSiege && (order.majorSoon && order.majorPitPos || order.preEpicPit && order.preEpicEta <= 1200) && !defense && !order.criticalBase && tick - lastMajorPrepTick >= 480 && !c);
	if (c && (!push || tick < c.executeTick + 60) && !newUrgentBoss && !urgentTactic) return pingFallback(urgentBoss);
	if (baseFinish) {
		const invited = allies.filter(a => a.hp > 0 && dist(a.position, order.structure.position) <= 4500).map(a => a.seatId);
		if (invited.length) return propose('PUSH_TOWER', order.structure, invited, { tactic: 'CROSS_MAP_SYNC', anchorSeat: primarySeat || s.seatId });
	}
	if (push && !newUrgentBoss && !urgentTactic) {
		const danger = sense.visibleEnemies.find(e => e.hp > 0 && gapTo(e) <= Math.max(750, (e.attackRange || 550) + 200));
		if (danger && s.hp < s.maxHp * 0.408 && allies.some(a => a.hp > 0 && gapTo(a) <= 3500)) return { kind: 'SOS', threatId: danger.id };
		if (defense || zeroThreatSiege) return;
		for (const m of sense.monsters.filter(m => m.hp > 0 && epicKinds.includes(m.kind) && !knownAtLock.has(m.id) && !attempted.has(m.id)).sort((a, b) => gapTo(a) - gapTo(b))) {
			const invited = allies.filter(a => a.hp > a.maxHp * 0.4 && dist(a.position, m.position) <= 4200).map(a => a.seatId);
			if (!invited.length) continue;
			attempted.add(m.id);
			return propose(m.kind.endsWith('dragon') ? 'CONTEST_DRAGON' : 'START_BARON', m, invited);
		}
		return;
	}
	if (majorPrepCall) {
		const rallyPos = order.majorPitPos || order.preEpicRally || order.preEpicPit;
		const invited = allies.filter(a => a.hp > 0).map(a => a.seatId);
		if (invited.length && rallyPos) {
			lastMajorPrepTick = tick;
			return { kind: 'PROPOSE', intent: (order.visionPit === 'baron' || order.preEpicPit?.y > 8000) ? 'START_BARON' : 'CONTEST_DRAGON', rallyPos, etaTicks: 20, invitedSeats: invited, tactic: 'CROSS_MAP_SYNC', anchorSeat: primarySeat || s.seatId };
		}
	}
	if (order.diveCandidate && !defense && order.diveCandidate.invitedSeats.length)
		return propose('DIVE_TOWER', order.diveCandidate.target, order.diveCandidate.invitedSeats, { tactic: 'WOMBO_ENGAGE', needTag: 'TANK_TOWER', anchorSeat: order.diveCandidate.anchorSeat });
	if (order.crossMapTrade) {
		const t = order.crossMapTrade, invited = allies.filter(a => a.hp && dist(a.position, t.position) < 2400).map(a => a.seatId);
		if (invited.length) return propose(t.kind === 'turret' ? 'PUSH_TOWER' : t.homeSide ? 'INVADE_BUFF' : 'START_BARON', t, invited, { tactic: 'CROSS_MAP_SYNC', anchorSeat: s.seatId });
	}
	if (threat && s.hp < s.maxHp * 0.408) return { kind: 'SOS', threatId: threat.id };
	const boss = !defense && !order.criticalBase && !zeroThreatSiege && (urgentBoss || (order.obj && epicKinds.includes(order.obj.kind) ? order.obj : undefined)) || undefined;
	const earlyDragon = boss?.kind === 'elemental_dragon' && tick < 24000;
	const passiveHold = order.lanePhase && order.role !== 'support' && (order.hold || order.holdForFarm || order.avoidTrade || order.declinedTrade || order.laneDisengage);
	const pick = threat && (order.enemiesNear < order.alliesNear || threat.hp < threat.maxHp * 0.55);
	const target = boss || protThreat || (pick && threat) || (inBrushTrap && threat) || (order.structureCover && order.structure);
	if (!target) return pingFallback(boss);
	const localObj = boss && (boss.kind === 'herald' || boss.kind === 'voidgrubs');
	const isDragon = boss && (boss.kind === 'elemental_dragon' || boss.kind === 'elder_dragon');
	const teamObj = boss && !localObj && (!earlyDragon || objFocus === 'dragon_soul_first' || soulPoint || dragonDamaged);
	const respR = a => target === threat ? (s.lolRules && a.seatId[1] === '2' ? 4200 : 2000) : earlyDragon ? 5400 : 4200;
	const invited = allies.filter(a => teamObj || a.hp > a.maxHp * 0.4 && dist(a.position, target.position) < respR(a))
		.sort((a, b) => dist(a.position, target.position) - dist(b.position, target.position)).slice(0, teamObj ? 4 : earlyDragon ? 3 : 2).map(a => a.seatId);
	if (target === threat && passiveHold && !invited.some(id => id[1] !== '5')) return pingFallback(boss);
	const protCarry = Boolean(protThreat && target === protThreat) || Boolean(protSeat && target === threat && allies.some(a => a.hp > 0 && a.seatId === protSeat && dist(a.position, threat.position) <= 900));
	const targetCc = target.seatId && (ctx.tactics?.ccLockTicks?.(target.id) || 0) >= 6;
	const targetMarks = target.seatId && Boolean(ctx.tactics?.alliedMarksOn?.(target.id)?.some(m => m.remainingStacks > 0));
	const intent = boss ? (boss.kind === 'baron' || localObj ? 'START_BARON' : 'CONTEST_DRAGON') : ((target === threat || target === protThreat) ? 'GANK' : 'PUSH_TOWER');
	const tactic = protCarry ? 'PEEL_CARRY' : inBrushTrap ? 'BAIT_TRAP' : (targetCc || targetMarks || boss || ((target === threat || target === protThreat) && order.alliesNear >= 2)) ? 'WOMBO_ENGAGE' : intent === 'PUSH_TOWER' ? 'CROSS_MAP_SYNC' : undefined;
	const needTag = tactic === 'WOMBO_ENGAGE' ? (targetMarks && !targetCc ? 'STACK_MARK' : 'KNOCKUP_CHAIN') : undefined;
	const activeGank = intent === 'GANK' && contracts.some(k => (k.status === 'PENDING' || k.status === 'LOCKED_CONTRACT') && k.request?.intent === 'GANK');
	if (invited.length && !activeGank) return propose(intent, target, invited, { ...(tactic && { tactic }), ...(needTag && { needTag }), anchorSeat: protCarry ? protSeat : primarySeat || s.seatId });
	return pingFallback(boss);
};
