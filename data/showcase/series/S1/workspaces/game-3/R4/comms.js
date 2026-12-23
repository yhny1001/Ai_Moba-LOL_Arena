let lastPingTick = -100, lastPlanIntent = '';
const epicKinds = ['baron','elemental_dragon','elder_dragon','herald','voidgrubs'];
let pushId;
const knownAtLock = new Set(), attempted = new Set();
function propose(intent,target,invitedSeats,meta={}) {
	return {kind:'PROPOSE',intent,rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats,...meta};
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
			const crossMap=req.tactic==='CROSS_MAP_SYNC' && (order.tpCall || ctx.myHeroSpec.R.primitives.some(p=>p.id==='P16'));
			const peel=req.tactic==='PEEL_CARRY' && allies.some(a=>a.hp>0 && a.seatId===ctx.playbook?.protectedCarrySeat && gapTo(a)<=1400);
			const trapped=(!pit && travel>4500 && !order.tpCall && !crossMap && !peel) || pit && defense || !order.tpCall && !crossMap && !peel && order.laneDuty && intent==='CONTEST_DRAGON' && travel>5500;
			const reason=order.longGank?'WAVE_TRAPPED':s.hp<s.maxHp*0.435 || (['mana','energy'].includes(s.resourceType) && (s.resource??s.mana)<20)?'LOW_HP_MP':trapped?'WAVE_TRAPPED':undefined;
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
				for (const m of sense.monsters) if (m.hp > 0 && epicKinds.includes(m.kind) && !['baron','elder_dragon'].includes(m.kind)) knownAtLock.add(m.id);
			}
		}
		const urgentMajor=sense.monsters.find(m=>['baron','elder_dragon'].includes(m.kind) && m.hp>0 &&
			(m.hp<m.maxHp || (sense.deadEnemies || 0)>=1));
		if (tick < comms.nextInitiationTick || c && (!push || tick < c.executeTick+60) && !urgentMajor) return pingFallback();
		if (push) {
			const danger = sense.visibleEnemies.find(e => e.hp > 0 && gapTo(e) <= Math.max(750,(e.attackRange || 550)+200));
			if (danger && s.hp < s.maxHp*0.435 && allies.some(a => a.hp > 0 && gapTo(a) <= 3500))
				return {kind:'SOS',threatId:danger.id};
			if (defense) return;
			const majorUrgent=m=>['baron','elder_dragon'].includes(m.kind) &&
				(m.hp>0 && m.hp<m.maxHp || (sense.deadEnemies || 0)>=1);
			const fresh = sense.monsters.filter(m => m.hp > 0 && ['baron','elder_dragon'].includes(m.kind) && (!knownAtLock.has(m.id) || majorUrgent(m)) && !attempted.has(m.id))
				.sort((a,b) => Number(majorUrgent(b))-Number(majorUrgent(a)) || gapTo(a)-gapTo(b));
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
			if (invitedSeats.length) return propose(t.kind==='turret'?'PUSH_TOWER':t.homeSide?'INVADE_BUFF':'START_BARON',t,invitedSeats,
				{tactic:'CROSS_MAP_SYNC',needTag:'GLOBAL_ARRIVAL',...(ctx.playbook?.primaryEngageSeat && {anchorSeat:ctx.playbook.primaryEngageSeat})});
		}
		if (threat && s.hp < s.maxHp*0.435) return {kind:'SOS',threatId:threat.id};
		const focus=ctx.playbook?.objectiveFocus || '';
		const visibleMajor=sense.monsters.filter(m=>['baron','elder_dragon','elemental_dragon'].includes(m.kind) &&
			m.hp>0 && m.hp<m.maxHp && gapTo(m)<=4500).sort((a,b)=>
				Number(focus.includes('baron') && b.kind==='baron' || focus.includes('dragon') && b.kind.includes('dragon'))-
				Number(focus.includes('baron') && a.kind==='baron' || focus.includes('dragon') && a.kind.includes('dragon')) || gapTo(a)-gapTo(b))[0];
		const boss = !defense ? (urgentMajor || visibleMajor || (order.obj && epicKinds.includes(order.obj.kind) ? order.obj : undefined)) : undefined;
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
			let meta={};
			if (target===threat) {
				const lock=ctx.tactics?.ccLockTicks?.(target.id) || 0;
				const stasis=ctx.tactics?.stasisTicks?.(target.id) || 0;
				const marks=(ctx.tactics?.alliedMarksOn?.(target.id) || []).length;
				const bait=order.ambushHoldFire || order.zoneAt && order.hold;
				if (stasis<=0 && (bait || lock>=6 || marks>0)) {
					meta={tactic:bait?'BAIT_TRAP':'WOMBO_ENGAGE',needTag:lock>=6?'KNOCKUP_CHAIN':marks?'STACK_MARK':'BURST_FOLLOW'};
					const anchor=ctx.playbook?.primaryEngageSeat;
					if (anchor && invited.includes(anchor)) meta.anchorSeat=anchor;
				}
			} else if ((boss || target===order.structure) &&
					(sense.visibleEnemies.some(e=>e.hp>0 && dist(e.position,target.position)<=1300) || boss && boss.hp<boss.maxHp)) {
				const lock=ctx.tactics?.ccLockTicks?.(target.id) || 0;
				const marks=(ctx.tactics?.alliedMarksOn?.(target.id) || []).length;
				meta={tactic:order.defense?'PEEL_CARRY':lock>=6 || marks?'WOMBO_ENGAGE':'PEEL_CARRY',
					needTag:lock>=6?'KNOCKUP_CHAIN':marks?'STACK_MARK':'BALL_OR_BUFF_DELIVERY'};
				const anchor=ctx.playbook?.primaryEngageSeat;
				if (anchor && invited.includes(anchor)) meta.anchorSeat=anchor;
			}
			return {kind:'PROPOSE',intent:boss ? (boss.kind==='baron'?'START_BARON':localObjective?'PUSH_TOWER':'CONTEST_DRAGON') :
				target===threat?'GANK':'PUSH_TOWER',rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats:invited,...meta};
		}
		return pingFallback(boss);
	};
