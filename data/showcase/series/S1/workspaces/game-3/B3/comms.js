let lastPingTick = -100, lastPlanIntent = '';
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
		if (!s.hp) return;
		const contracts = comms.activeContracts?.length ? comms.activeContracts : (c ? [c] : []);
		const pending = (true
			? contracts.find(k => k.status === 'PENDING' && k.request.invitedSeats.includes(s.seatId) && !k.responses.some(r => r.seatId === s.seatId))
			: (c?.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId === s.seatId) ? c : undefined));
		if (pending) {
			const req=pending.request, intent=req.intent;
			const pit=intent==='CONTEST_DRAGON' || intent==='START_BARON';
			const travel=req.kind==='PROPOSE'?dist(s.position,req.rallyPos):0;
			const anchorSync=req.anchorSeat && (req.anchorSeat===s.seatId || allies.some(a=>a.hp>0 && a.seatId===req.anchorSeat && a.summoners.some(x=>x.spell==='teleport' && !x.cooldownTicks)));
			const sync=req.tactic==='CROSS_MAP_SYNC' && (anchorSync || s.summoners.some(x=>x.spell==='teleport' && !x.cooldownTicks) || ['Q','W','E','R'].some(k=>s.skills[k].rank && !s.skills[k].cooldownTicks && ctx.myHeroSpec[k].primitives.some(p=>p.id==='P16')));
			const trapped=!sync && ((!pit && travel>4500 && !order.tpCall) || pit && defense || !order.tpCall && order.laneDuty && intent==='CONTEST_DRAGON' && travel>5500);
			const jg=sense.enemyScoreboard?.find(r=>r.seatId[1]==='2');
			const jgSeen=jg && (sense.visibleEnemies.find(e=>e.hp>0 && e.seatId===jg.seatId) || sense.lastSeenEnemies?.[jg.seatId]);
			const rally=req.rallyPos, jgAway=!jg || !rally || !!jgSeen?.position && !(jgSeen.elapsedTicks>240) && dist(jgSeen.position,rally)>3200;
			const fogRisk=['GANK','DIVE_TOWER'].includes(intent) && order.role==='mid' && tick<24000 && travel>1500 && !jgAway;
			const riverLock=travel>1500 && req.rallyPos && !s.summoners.some(x=>x.spell==='flash' && !x.cooldownTicks) &&
				(tick<6000 || order.preEpicEta>0 && order.preEpicEta<=600 || ['GANK','DIVE_TOWER'].includes(intent) && tick<24000) && allies.filter(a=>a.hp>0 && dist(a.position,req.rallyPos)<=1200).length<3;
			const reason=order.longGank?'WAVE_TRAPPED':s.hp<s.maxHp*0.402 || (['mana','energy'].includes(s.resourceType) && (s.resource??s.mana)<20)?'LOW_HP_MP':trapped?'WAVE_TRAPPED':fogRisk?'DANGER_FOG':riverLock?'SKILL_ON_CD':undefined;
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
		const focusPlan = ctx.playbook?.objectiveFocus;
		const objectiveRank = m => m.kind === 'baron' ? 0 : focusPlan === 'dragon_soul_first' && m.kind.endsWith('dragon') ? 1 :
			focusPlan === 'herald_plates_first' && (m.kind === 'herald' || m.kind === 'voidgrubs') ? 1 : 2;
		const urgentPit = (sense.monsters || []).filter(m => m.hp > 0 && m.hp < m.maxHp && ['baron','elder_dragon','elemental_dragon'].includes(m.kind) && gapTo(m) <= 5200)
			.sort((a,b) => objectiveRank(a)-objectiveRank(b) || a.hp/a.maxHp-b.hp/b.maxHp || gapTo(a)-gapTo(b))[0];
		const majorUrgent = urgentPit && !defense && (!c || tick >= (c.executeTick ?? 0) + 60) && ((sense.deadEnemies || 0) >= 1 || urgentPit.hp < urgentPit.maxHp * 0.5 && allies.some(a => a.hp > 0 && dist(a.position, urgentPit.position) <= 1500) ||
			order.pitSoon && (sense.deadEnemies || 0) >= 1);
		if (tick < comms.nextInitiationTick || c && !majorUrgent && (!push || tick < c.executeTick+60)) return pingFallback();
		if (push) {
			const danger = sense.visibleEnemies.find(e => e.hp > 0 && gapTo(e) <= Math.max(750,(e.attackRange || 550)+200));
			if (danger && s.hp < s.maxHp*0.402 && allies.some(a => a.hp > 0 && gapTo(a) <= 3500))
				return {kind:'SOS',threatId:danger.id};
			if (defense) return;
			const fresh = sense.monsters.filter(m => m.hp > 0 && epicKinds.includes(m.kind) && (!knownAtLock.has(m.id) || m.hp < m.maxHp*0.85) && !attempted.has(m.id))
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
			const anchor=ctx.playbook?.primaryEngageSeat;
			if (invitedSeats.length) return {...propose(t.kind==='turret'?'PUSH_TOWER':t.homeSide?'INVADE_BUFF':'START_BARON',t,invitedSeats),
				...(t.kind==='turret' && {tactic:'CROSS_MAP_SYNC',needTag:'GLOBAL_ARRIVAL',...(anchor && anchor[0]===s.seatId[0] && anchor!==s.seatId && {anchorSeat:anchor})})};
		}
		if (threat && s.hp < s.maxHp*0.402) return {kind:'SOS',threatId:threat.id};
		if (order.baseCrisis) return pingFallback();
		const urgentEpic = urgentPit;
		const boss = !defense && (urgentEpic || (order.obj && epicKinds.includes(order.obj.kind) ? order.obj : undefined));
		const earlyDragon=boss?.kind==='elemental_dragon' && tick<24000;
		const passiveHold = order.lanePhase && order.role !== 'support' && (order.hold || order.holdForFarm || order.avoidTrade || order.declinedTrade || order.laneDisengage);
		const jgRow = sense.enemyScoreboard?.find(r => r.seatId[1] === '2');
		const jgFresh = !jgRow || sense.visibleEnemies.some(e => e.hp > 0 && e.seatId === jgRow.seatId) || (sense.lastSeenEnemies?.[jgRow.seatId]?.elapsedTicks ?? Infinity) <= 600;
		const roamReady = tick >= 24000 || s.summoners.some(x => x.spell === 'flash' && !x.cooldownTicks) && jgFresh;
		const pick = threat && roamReady && (order.enemiesNear < order.alliesNear || threat.hp < threat.maxHp*0.55);
		const target = boss || (pick && threat) || (order.structureCover && order.structure);
		if (!target) return pingFallback(boss);
		const respondRange = a => target === threat ? (s.lolRules && a.seatId[1] === '2' ? 4200 : 2000) : earlyDragon ? 5400 : 4200;
		const localObjective = boss && (boss.kind === 'herald' || boss.kind === 'voidgrubs');
		const teamObjective = boss && !localObjective && !earlyDragon;
		const invited = allies.filter(a=>teamObjective || a.hp>a.maxHp*0.4 && dist(a.position,target.position)<respondRange(a))
			.sort((a,b)=>dist(a.position,target.position)-dist(b.position,target.position)).slice(0,teamObjective ? 4 : earlyDragon ? 3 : 2).map(a=>a.seatId);
		if (target === threat && passiveHold && !invited.some(id => id[1] !== '5')) return pingFallback(boss);
		const book = ctx.playbook || {};
		let tac;
		if (target === threat && !boss) {
			const carryA = book.protectedCarrySeat && book.protectedCarrySeat !== s.seatId && allies.find(a => a.hp > 0 && a.seatId === book.protectedCarrySeat && dist(a.position,threat.position) <= 800);
			const engageA = book.primaryEngageSeat && book.teamfightStyle !== 'poke_and_disengage' && allies.find(a => a.hp > 0 && a.seatId === book.primaryEngageSeat && invited.includes(a.seatId));
			if (carryA) tac = {tactic:'PEEL_CARRY',needTag:'HARD_CC',anchorSeat:carryA.seatId};
			else if (engageA) tac = {tactic:'WOMBO_ENGAGE',needTag:'BURST_FOLLOW',anchorSeat:engageA.seatId};
			else if (s.hp < s.maxHp*0.55 && !defense && order.alliesNear > order.enemiesNear) tac = {tactic:'BAIT_TRAP',needTag:'HARD_CC'};
		}
		if (invited.length) return {...(tac || {}),kind:'PROPOSE',intent:boss ? (boss.kind==='baron' || localObjective?'START_BARON':localObjective?'PUSH_TOWER':'CONTEST_DRAGON') :
			target===threat?'GANK':'PUSH_TOWER',rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats:invited};
		return pingFallback(boss);
	};
