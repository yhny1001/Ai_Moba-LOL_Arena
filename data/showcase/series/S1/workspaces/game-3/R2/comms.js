let lastPingTick = -100, lastPlanIntent = '', preEpicKey;
const epicKinds = ['baron','elemental_dragon','elder_dragon','herald','voidgrubs'];
let pushId;
const knownAtLock = new Set(), attempted = new Map();
function propose(intent,target,invitedSeats,extra={}) {
	return {kind:'PROPOSE',intent,rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats,...extra};
}
module.exports = (ctx, order) => {
		const {self:s, allies, sense, tick, comms}=ctx, {dist, focus:threat, defense}=order, c=comms.activeContract;
		const gapTo=t=>dist(s.position,t.position);
		if (tick < lastPingTick) { lastPingTick = -100; lastPlanIntent = ''; preEpicKey = undefined; }
		if (!s.hp) return;
		const contracts = comms.activeContracts?.length ? comms.activeContracts : (c ? [c] : []);
		const pending = (true
			? contracts.find(k => k.status === 'PENDING' && k.request.invitedSeats.includes(s.seatId) && !k.responses.some(r => r.seatId === s.seatId))
			: (c?.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId === s.seatId) ? c : undefined));
		if (pending) {
			const req=pending.request, intent=req.intent;
			const pit=intent==='CONTEST_DRAGON' || intent==='START_BARON';
			const travel=req.kind==='PROPOSE'?dist(s.position,req.rallyPos):0;
			const cross=req.tactic==='CROSS_MAP_SYNC' || req.needTag==='GLOBAL_ARRIVAL';
			const spec=ctx.tactics?.heroSpec?.(s.championId);
			const hasGlobal=spec?.kit?.R?.primitives?.some(p=>p.id==='P16') && s.skills.R.rank && !s.skills.R.cooldownTicks;
			const crossCapable=cross && (hasGlobal || order.tpCall || order.crossMapTrade || travel<=6000 ||
				Object.values(spec?.kit || {}).some(k=>k?.primitives?.some(p=>p.id==='P16')));
			const trapped=!crossCapable && ((!pit && travel>4500 && !order.tpCall) || pit && defense || !order.tpCall && order.laneDuty && intent==='CONTEST_DRAGON' && travel>5500);
			const reason=order.longGank?'WAVE_TRAPPED':s.hp<s.maxHp*0.395 || (['mana','energy'].includes(s.resourceType) && (s.resource??s.mana)<20)?'LOW_HP_MP':trapped?'WAVE_TRAPPED':undefined;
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
		const defending = defense || order.criticalBase;
		// 看到大龙/远古龙/小龙正在掉血就立即召集，不再被非推塔锁定合约压住（G4 0-5 男爵）。
		const visibleMajor = !defending && sense.monsters.find(m => m.hp > 0 && m.hp < m.maxHp &&
			['baron','elder_dragon','elemental_dragon'].includes(m.kind) &&
			(gapTo(m) <= 4500 || allies.some(a => a.hp > 0 && dist(a.position,m.position) <= 2500)));
		// 打野的大龙/远古龙刷新前 60s 集结不得被推塔合约压住（G4 20:33/27:41 preEpicRally 未闭环）。
		const junglePreEpic = !defending && order.role === 'jungle' && ['baron','elder_dragon'].includes(order.preEpicKind) &&
			(order.preEpicEta ?? 9999) <= 900;
		if (tick < comms.nextInitiationTick || c && (!push || tick < c.executeTick+60) && !defending && !visibleMajor && !junglePreEpic) return pingFallback();
		if (defending) {
			if (threat && s.hp < s.maxHp*0.395) return {kind:'SOS',threatId:threat.id};
			if (tick - lastPingTick < 40) return;
			lastPingTick = tick; lastPlanIntent = 'DEFEND_STRUCTURE';
			const p = defense?.position || order.fountain;
			return p && {kind:'PING',pingKind:'PLAN',intent:'DEFEND_STRUCTURE',targetPos:{x:Math.round(p.x),y:Math.round(p.y)}};
		}
		if (push) {
			const danger = sense.visibleEnemies.find(e => e.hp > 0 && gapTo(e) <= Math.max(750,(e.attackRange || 550)+200));
			if (danger && s.hp < s.maxHp*0.395 && allies.some(a => a.hp > 0 && gapTo(a) <= 3500))
				return {kind:'SOS',threatId:danger.id};
			if (defense) return;
			// 推塔锁定合约期间也要把大龙/远古龙的 60s 集合信号发出去（每个刷新节点只发一次）。
			if (junglePreEpic) {
				const atOf = e => e.respawnTick ?? e.spawnTick ?? e.nextSpawnTick;
				const ep = (sense.public?.epics || []).find(e => ['baron','elder_dragon'].includes(e.kind) &&
					atOf(e) - tick > 0 && atOf(e) - tick <= 1200);
				const boss = ep && sense.monsters.find(x => x.kind === ep.kind);
				if (boss && preEpicKey !== boss.id+':'+atOf(ep)) {
					const seats = allies.filter(a => a.hp > a.maxHp*0.4).map(a => a.seatId);
					if (seats.length) {
						preEpicKey = boss.id+':'+atOf(ep);
						const anchor = ctx.playbook?.primaryEngageSeat;
						return {...propose(boss.kind === 'baron' ? 'START_BARON' : 'CONTEST_DRAGON',boss,seats),
							etaTicks:atOf(ep)-tick,needTag:'VISION_SWEEP',...(anchor && anchor !== s.seatId && {anchorSeat:anchor})};
					}
				}
			}
			const objFocus = ctx.playbook?.objectiveFocus;
			// 推塔契约不得压住可开的大龙/远古龙：executeTick+60 后立即覆盖提案。
			const major = tick >= c.executeTick+60 && sense.monsters.find(m => m.hp > 0 && (m.kind === 'baron' || m.kind === 'elder_dragon') &&
				((sense.deadEnemies || 0) >= 2 || m.hp < m.maxHp || objFocus === 'baron_priority' || objFocus === 'elder_priority'));
			if (major && (tick-(attempted.get(major.id) ?? -999) >= 120 || major.hp < major.maxHp || (sense.deadEnemies || 0) >= 2)) {
				const seats = allies.filter(a => a.hp > a.maxHp*0.4).map(a => a.seatId);
				if (seats.length) {
					attempted.set(major.id,tick);
					return propose(major.kind === 'baron' ? 'START_BARON' : 'CONTEST_DRAGON',major,seats,{tactic:'WOMBO_ENGAGE'});
				}
			}
			const fresh = sense.monsters.filter(m => m.hp > 0 && epicKinds.includes(m.kind) && tick-(attempted.get(m.id) ?? -999) >= 120 &&
				(!knownAtLock.has(m.id) || m.kind === 'baron' || m.kind === 'elder_dragon'))
				.sort((a,b) => gapTo(a)-gapTo(b));
			for (const m of fresh) {
				const invitedSeats = allies.filter(a => a.hp > a.maxHp*0.4 && dist(a.position,m.position) <= 4200).map(a => a.seatId);
				if (!invitedSeats.length) continue;
				attempted.set(m.id,tick);
				return propose(m.kind.endsWith('dragon')?'CONTEST_DRAGON':'START_BARON',m,invitedSeats);
			}
			return;
		}
		// 队内约定：史诗怪刷新前 60s 由我（R2）主动发起集结提案并附带锚点，可核验时间戳。
		if ((!c || !['START_BARON','CONTEST_DRAGON'].includes(c.request?.intent)) && order.role === 'jungle' && tick >= comms.nextInitiationTick) {
			// 首刷 baron/herald 只有 spawnTick/nextSpawnTick：不兜底就永远发不出刷新前 60s 的集合信号。
			const closeBook = require('@arena/sdk/closing-core').inspect(ctx) || {}; if (closeBook.zeroThreatTicks > 0 && closeBook.onEnemyHighGround) return pingFallback(); const epics = (sense.public?.epics || []).map(e => e.respawnTick !== undefined ? e :
				{...e, respawnTick: e.spawnTick ?? e.nextSpawnTick});
			const ep = epics.find(e => epicKinds.includes(e.kind) && e.respawnTick !== undefined &&
				e.respawnTick-tick > 0 && e.respawnTick-tick <= 1200);
			const m = ep && sense.monsters.find(x => x.kind === ep.kind);
			if (m && preEpicKey !== m.id+':'+ep.respawnTick) {
				const seats = allies.filter(a => a.hp > 0).map(a => a.seatId);
				if (seats.length) {
					preEpicKey = m.id+':'+ep.respawnTick; const ready = allies.filter(a => a.hp > a.maxHp*0.4 && dist(a.position,m.position) <= 2500).length >= 2 && (sense.wards || []).some(w => w.side === order.side && w.kind === 'control' && dist(w.position,m.position) <= 900);
					const anchor = ctx.playbook?.primaryEngageSeat;
					return {...propose(['baron','herald','voidgrubs'].includes(m.kind) ? 'START_BARON' : 'CONTEST_DRAGON',m,seats,ready ? {tactic:'WOMBO_ENGAGE'} : {}),
						etaTicks:ep.respawnTick-tick,needTag:'VISION_SWEEP',...(anchor && anchor !== s.seatId && {anchorSeat:anchor})};
				}
			}
		}
		if (order.diveCandidate && !defense) {
			const d=order.diveCandidate;
			if (d.invitedSeats.length) return {...propose('DIVE_TOWER',d.target,d.invitedSeats),needTag:'TANK_TOWER',anchorSeat:d.anchorSeat};
		}
		if (order.crossMapTrade) {
			const t=order.crossMapTrade, invitedSeats=allies.filter(a=>a.hp && dist(a.position,t.position)<2400).map(a=>a.seatId);
			if (invitedSeats.length) return propose(t.kind==='turret'?'PUSH_TOWER':t.homeSide?'INVADE_BUFF':'START_BARON',t,invitedSeats,{tactic:'CROSS_MAP_SYNC'});
		}
		if (threat && s.hp < s.maxHp*0.395) return {kind:'SOS',threatId:threat.id};
		// 资源提案按战术板 objectiveFocus 排序，避免多个史诗同时可见时开错坑。
		const bossCandidates = [visibleMajor, order.obj && epicKinds.includes(order.obj.kind) ? order.obj : undefined].filter(Boolean);
		const focusRank = m => {
			const f = ctx.playbook?.objectiveFocus;
			if (f === 'dragon_soul_first') return m.kind.endsWith('dragon') ? 0 : 1;
			if (f === 'herald_plates_first') return m.kind === 'herald' || m.kind === 'voidgrubs' ? 0 : 1;
			if (f === 'baron_priority') return m.kind === 'baron' || m.kind === 'elder_dragon' ? 0 : 1;
			return 0;
		};
		const boss = !defense && bossCandidates.sort((a,b) => focusRank(a)-focusRank(b))[0];
		if (boss?.kind === 'voidgrubs' && ctx.playbook?.earlyObjectiveTrade === 'steal_one_grub_and_disengage' &&
				(sense.voidgrubs?.[order.side] || 0) >= 1) return pingFallback();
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
			const carry = allies.find(a => a.seatId === ctx.playbook?.protectedCarrySeat && a.hp > 0);
			const peel = target === threat && carry && carry.hp < carry.maxHp*0.6 && dist(carry.position,threat.position) <= 900;
			const tactic = order.crossMapTrade || order.globalArrival ? 'CROSS_MAP_SYNC' : peel ? 'PEEL_CARRY' :
				target === threat ? (ctx.playbook?.teamfightStyle === 'poke_and_disengage' ? 'BAIT_TRAP' : order.alliesNear >= 3 ? 'WOMBO_ENGAGE' : undefined) :
				boss ? 'WOMBO_ENGAGE' : undefined;
			const needTag = boss ? 'VISION_SWEEP' : target === threat ? 'BURST_FOLLOW' : undefined;
			const anchor = target === threat ? ctx.playbook?.protectedCarrySeat : ctx.playbook?.primaryEngageSeat;
			return {kind:'PROPOSE',intent:boss ? (boss.kind==='baron' || localObjective?'START_BARON':'CONTEST_DRAGON') :
				target===threat?'GANK':'PUSH_TOWER',rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats:invited,
				...(tactic && {tactic}),...(needTag && {needTag}),...(anchor && anchor !== s.seatId && {anchorSeat:anchor})};
		}
		return pingFallback(boss);
	};
