const {max} = Math;
const { lanes, sites } = require('@arena/sdk/map-data');
const fountains = {"blue":{"center":{"x":1620,"y":1620},"radius":560},"red":{"center":{"x":14380,"y":14380},"radius":560}};
const pits = [{"x":11750,"y":3650},{"x":4250,"y":12350}];
const roles = ['top', 'jungle', 'mid', 'bot', 'support'];
const laneOrder = ['top', 'mid', 'bot'];
const gates=['gate-1','gate-2','nexus'];
const safety = require('./lane-safety');
const {inspect}=require('@arena/sdk/closing-core');
const lengths={};
for (const [lane,path] of Object.entries(lanes)) {
	let length=0;
	lengths[lane]=path.map((p,i)=>{
		if (i) length+=Math.hypot(p.x-path[i-1].x,p.y-path[i-1].y);
		return Math.round(length);
	});
}
function laneProgress(road,marks,p) {
	let best=Infinity, progress=0;
	for (let i=1;i<road.length;i++) {
		const a=road[i-1], b=road[i], dx=b.x-a.x, dy=b.y-a.y;
		const k=max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy)));
		const gap=(p.x-a.x-k*dx)**2+(p.y-a.y-k*dy)**2;
		if (gap<best) { best=gap; progress=marks[i-1]+k*(marks[i]-marks[i-1]); }
	}
	return progress;
}
let previousFocus, previousFocusSeat, gankProposal, gankDeaths, collectedLane, claimUntil, lastCrashLane, crashUntil, crashing;
const publicTurrets = safety.publicTurrets(sites);
const scoreboard=new Map(); let dragonSample,baronPair,dragonSide,tradeSpawn,dragonCount,baronActive,crashPlan;
const pitFor=kind=>kind?.endsWith('dragon') ? pits[0] : ['voidgrubs','herald','baron'].includes(kind) ? pits[1] : undefined;
const destroyedUntil = new Map();
const hypot = Math.hypot;
const dist = (a, b) => hypot(a.x - b.x, a.y - b.y);
const health = new Map();
let scoutedCounter, prepSpawn;
let botThreatUntil=0;
const pitVisits=new Map();
module.exports = (ctx, book) => {
	const {self:h, sense, tick, allies:teammates}=ctx, here=h.position;
	const {visibleEnemies, minions, structures, monsters}=sense;
	const gapTo=unit=>dist(here,unit.position);
	const role = roles[Number(h.seatId[1]) - 1], side = h.seatId[0] === 'B' ? 'blue' : 'red';
	const foe = side === 'blue' ? 'red' : 'blue', base = fountains[side], enemyBase=fountains[foe].center, foePrefix=foe+'-';
	const fromHome=p=>dist(p,base.center);
	let lane = role === 'jungle' ? 'mid' : role === 'support' ? 'bot' : role;
	const directive = book.seatDirectives[h.seatId];
	const homeDistance = fromHome(here);
	const shopRadius = h.lolRules ? base.radius / 4 : base.radius;
	const order = {role, lane, side, dist, directive, fountain:base.center,
		nearFountain:homeDistance <= base.radius, atShop:homeDistance <= shopRadius, shopRadius};
	order.deathAdvantage = (sense.deadEnemies || 0) - teammates.filter(a => !a.hp).length;
	order.convert = h.hp > h.maxHp*0.50 && sense.alliedSiegeBuff || order.deathAdvantage >= 2 && h.hp > h.maxHp*(role==='bot' && tick>=24000 ? .36 : .50);
	if (sense.public) {
		order.publicEpics = sense.public.epics;
		order.enemyRespawnTicks = sense.public.enemyRespawnTicks;
		order.soulPoint = sense.public.dragons.blue >= 3 && !sense.public.soul.blue || sense.public.dragons.red >= 3 && !sense.public.soul.red;
		if (sense.public.structureFeed.length || sense.public.inhibitors.length) {
			const downInh = new Map(sense.public.inhibitors.map(i => [i.id, i.respawnTick]));
			for (const ev of sense.public.structureFeed) {
				if (ev.side !== foe) continue;
				if (ev.id.endsWith('-crystal')) {
					if (downInh.has(ev.id)) destroyedUntil.set(ev.id, downInh.get(ev.id));
					else destroyedUntil.delete(ev.id);
				} else if (!ev.id.includes('-gate-')) destroyedUntil.set(ev.id, Infinity);
			}
		}
	}
	for (const [id, until] of destroyedUntil) if (tick >= until) destroyedUntil.delete(id);
	const turrets = [];
	for (const u of structures) {
		if (u.side !== foe) continue;
		if (!u.hp) {
			destroyedUntil.set(u.id, u.kind === 'inhibitor' ? tick + (u.respawnTicksRemaining || 6000) : u.tier==='nexus' ? destroyedUntil.get(u.id) ?? tick+3600 : Infinity);
		} else {
			destroyedUntil.delete(u.id);
			if (u.kind !== 'turret') continue;
			turrets.push(u);
		}
	}
	const openLane = destroyedUntil.size && laneOrder.find(l => destroyedUntil.has(foePrefix+l+'-crystal'));
	const openLanes=destroyedUntil.size?laneOrder.filter(l=>destroyedUntil.has(foePrefix+l+'-crystal')):[];
	const closedLanes=['mid','bot','top'].filter(l=>!destroyedUntil.has(foePrefix+l+'-crystal'));
	const ledger=role==='bot' && h.lolRules ? inspect(ctx) : undefined;
	order.endWindow=role==='bot' && tick>=24000 && (order.deathAdvantage>=2 || ledger?.zeroThreatTicks>0);
	const reserveHome=ledger?.homeUrgent && ledger.homeReserveSeat===h.seatId;
	const lockedCall=ctx.comms.activeContract?.status==='LOCKED_CONTRACT' ? ctx.comms.activeContract.request : undefined;
	const disengage=lockedCall?.intent==='DISENGAGE' || lockedCall?.kind==='DISENGAGE';
	const epicDeadline=(sense.public?.epics || []).reduce((best,ep)=>{
		const due=(ep.respawnTick ?? ep.spawnTick)-tick;
		return ep.status!=='alive' && ep.status!=='retired' && due>=0 && due<=1200 && pitFor(ep.kind) ? Math.min(best,due) : best;
	},Infinity);
	const free=ledger?.onEnemyHighGround && ledger.zeroThreatTicks>0 && !ledger.homeUrgent && !disengage && (epicDeadline===Infinity || ledger.canRaceNexusBeforeThird && ledger.ticksToClearGates+ledger.ticksToDestroyNexus<epicDeadline);
	order.freeSiege=!!free;
	const supportNear=teammates.some(a=>a.hp>0 && a.seatId[1]==='5' && gapTo(a)<=1200);
	const jungleSeat=(side==='blue'?'R':'B')+'2';
	const seenJungle=sense.lastSeenEnemies[jungleSeat];
	const visibleJungle=visibleEnemies.find(e=>e.hp>0 && e.seatId===jungleSeat);
	const knownJungle=visibleJungle || (seenJungle?.elapsedTicks<100 && seenJungle);
	const oppositeJungle=knownJungle && dist(knownJungle.position,pits[1])<dist(knownJungle.position,pits[0]);
	const riverSign=side==='blue'?1:-1;
	const jungleMissing=!visibleJungle && (seenJungle ? seenJungle.elapsedTicks>=180 : tick>=2400);
	const exposedBot=visibleEnemies.filter(e=>e.hp>0 && gapTo(e)<=1150);
	order.riverLimit=role==='bot' && tick<16800 && !supportNear && !free && !order.convert &&
		(jungleMissing && (exposedBot.length>=2 || book.weakSide==='bot' && exposedBot.some(e=>gapTo(e)<=(e.attackRange || 450)+180)) ||
		knownJungle && dist(here,knownJungle.position)<1800);
	const riverEdge=max(0,(here.x+here.y-16000)*riverSign);
	order.homeSidePoint=p=>(p.x+p.y-16000)*riverSign<=riverEdge;
	order.invadeReady=role!=='bot' || !!(supportNear && oppositeJungle);
	const endBase=free || openLanes.length>=2 || !closedLanes.length || ['gate-1','gate-2'].some(g=>destroyedUntil.has(foePrefix+g)) || order.deathAdvantage>=2;
	const carry=laneOrder.includes(role);
	const living=[h,...teammates].filter(a=>a.hp);
	const holders=living.filter(a=>a.baronBuffTicksRemaining>0).sort((a,b)=>a.seatId.localeCompare(b.seatId));
	const contract=ctx.comms.activeContract;
	const pushFirst=role==='bot' && !reserveHome && !disengage && (ledger?.zeroThreatTicks>0 || order.deathAdvantage>=2 && (openLane || laneOrder.some(l=>destroyedUntil.has(foePrefix+l+'-inner'))));
	order.pushFirst=!!pushFirst;
	let activePitContract=!pushFirst && !reserveHome && contract?.status==='LOCKED_CONTRACT' && ['START_BARON','CONTEST_DRAGON'].includes(contract.request.intent) && (contract.initiator===h.seatId || contract.responses.some(r=>r.seatId===h.seatId && r.kind==='ACK')); 
	const publicEpics=sense.public?.epics || [];
	const epicList=Array.isArray(publicEpics) ? publicEpics : Object.entries(publicEpics).map(([kind,ep])=>({...ep,kind:ep?.kind || kind}));
	const majorKind=kind=>kind==='baron' || kind==='elder_dragon';
	const contestedMajor=ep=>{
		if (!majorKind(ep.kind) || ep.status!=='alive') return false;
		const pit=ep.kind==='baron' ? {x:4250,y:12350} : {x:11750,y:3650};
		return activePitContract && contract.request.rallyPos && dist(contract.request.rallyPos,pit)<=1800 ||
			teammates.some(a=>a.hp>0 && dist(a.position,pit)<=1800) ||
			sense.visibleEnemies.some(e=>e.hp>0 && dist(e.position,pit)<=1800) ||
			sense.monsters.some(m=>m.kind===ep.kind && m.hp>0 && m.hp<m.maxHp);
	};
	const jungler=teammates.find(a=>a.hp>0 && a.seatId[1]==='2');
	function assignedEpic(ep) {
		const pos=pitFor(ep.kind), live=ep.status==='alive';
		if (!pos || pushFirst || reserveHome || disengage || !jungler) return false;
		if (!live && ep.respawnTick-tick>600) { pitVisits.delete(ep.kind); return false; }
		const jgGap=dist(jungler.position,pos), inside=jgGap<=650;
		const call=activePitContract && contract.request.rallyPos && dist(contract.request.rallyPos,pos)<=1800 ? contract.proposalId : undefined;
		const gap=dist(here,pos);
		if (!majorKind(ep.kind) && teammates.filter(a=>a.hp>0 && a.seatId[1]!=='2' && (dist(a.position,pos)<gap || dist(a.position,pos)===gap && a.seatId<h.seatId)).length>=2) return false;
		let visit=pitVisits.get(ep.kind);
		if (!visit || !live && visit.spawn!==ep.respawnTick) {
			visit={spawn:ep.respawnTick}; pitVisits.set(ep.kind,visit);
		}
		if (visit.inside && !inside || visit.call!=null && visit.call!==call) visit.closed=true;
		visit.inside=inside; visit.call=call;
		if (live && inside) {
			const boss=monsters.filter(m=>m.kind===ep.kind && m.hp>0).sort((a,b)=>a.hp-b.hp)[0];
			if (boss) {
				const report=require('@arena/sdk/tower-safety').inspectPit(ctx,boss);
				const state=report.recommendedTeamState;
				if (state==='COMMIT_FINISH' || state==='UNCONTESTED_BURN' || state==='BURN_WITH_ZONER' && report.zonerSeatId!==h.seatId) {
					ep.burn=boss; ep.report=report; visit.since=undefined; visit.closed=false;
					return true;
				}
			}
		}
		if (visit.closed || jgGap>2500 && call==null) return false;
		if (live && jgGap>1800 && call==null) return false;
		if (gap<=1800) visit.since ??= tick;
		if (visit.since!=null && tick-visit.since>=120) { visit.closed=true; return false; }
		return call!=null || jgGap<=1800 || !live && teammates.filter(a=>a.hp>0 && dist(a.position,pos)<=2500).length>=2;
	}
	const epicTimers=role==='bot' ? epicList.filter(ep=>ep && ep.status!=='retired').map(ep=>{
		const at=ep.respawnTick ?? ep.spawnTick;
		return {...ep,respawnTick:ep.status==='alive' ? tick : at,contested:contestedMajor(ep)};
	}).filter(ep=>ep.status==='alive' || ep.respawnTick!=null && ep.respawnTick>=tick).filter(assignedEpic) : [];
	if (role==='bot' && activePitContract && !epicTimers.some(ep=>contract.request.rallyPos && dist(pitFor(ep.kind),contract.request.rallyPos)<=1800)) activePitContract=false;
	order.activePitContract=!!activePitContract;
	const elderPriority=epicTimers.some(ep=>ep.kind==='elder_dragon' && ep.respawnTick-tick<=600);
	const urgentMajor=elderPriority || epicTimers.some(ep=>majorKind(ep.kind) && ep.respawnTick-tick<=1200);
	const baronPush=h.baronBuffTicksRemaining>0 && !elderPriority;
	const dragonSoon=epicTimers.some(ep=>ep.kind.endsWith('dragon') && ep.status!=='alive' && ep.respawnTick-tick<=1200);
	const split = carry && !urgentMajor && !dragonSoon && (role!=='bot' || tick<16800 || book.teamfightStyle==='split_1_3_1') && (!order.convert || book.teamfightStyle==='split_1_3_1') && tick >= 14400 && (!sense.alliedSiegeBuff || holders.length>=2) && !(openLane && endBase) &&
		(dist(here,enemyBase) > 3200 || turrets.some(t => t.lane === lane && t.aggroTargetId !== h.id &&
			gapTo(t) <= 850 && minions.some(m => m.hp && m.side === side && m.lane === lane && dist(m.position,t.position) <= 800))) &&
		!teammates.some(a => a.hp > 0 && dist(a.position,enemyBase) < 1800);
	order.split = split;
	let baseOpen = !!(openLane && endBase);
	if (baseOpen) lane = openLane;
	else if (openLane || !split && (order.convert || laneOrder.some(l => destroyedUntil.has(foePrefix+l+'-inner')))) {
		const pool = closedLanes.length ? closedLanes : ['mid','bot','top'];
		lane = pool[0];
		for (const tier of ['inhibitor','inner','outer']) {
			const breach = pool.find(l => destroyedUntil.has(foePrefix+l+'-'+tier));
			if (breach) { lane = breach; break; }
		}
	}
	const approachTicks=pos=>{
		const gap=dist(here,pos), speed=max(1,h.stats.moveSpeed/10);
		if (gap<=1400) return 0;
		const path=ctx.nav.findPath(here,pos);
		const length=path.length ? path.reduce((n,p,i)=>n+dist(i?path[i-1]:here,p),0)+dist(path[path.length-1],pos) : gap*1.25;
		return Math.ceil(max(0,length-1400)/speed);
	};
	const upcoming=!free && !reserveHome && epicTimers.filter(ep=>{
		const pos=pitFor(ep.kind), left=ep.respawnTick-tick;
		if (ep.burn) return true;
		if (!pos || elderPriority && ep.kind!=='elder_dragon' || baronPush && ep.kind==='elemental_dragon') return false;
		if (ep.status==='alive' && !majorKind(ep.kind)) {
			if (ep.kind!=='elemental_dragon') return false;
			return !!(activePitContract && contract.request.intent==='CONTEST_DRAGON' || monsters.some(m=>m.kind===ep.kind && m.hp>0 && m.hp<m.maxHp) && teammates.some(a=>a.hp && dist(a.position,pos)<=2200));
		}
		if (role==='bot' && tick<16800 && !ep.kind.endsWith('dragon') && !(activePitContract && contract.request.intent==='START_BARON') &&
				!(dist(here,pos)<=4500 && teammates.filter(a=>a.hp>a.maxHp*.4 && dist(a.position,pos)<=1350).length>=2)) return false;
		if (majorKind(ep.kind)) {
			if (ep.status==='alive') return ep.contested;
			return left<=600;
		}
		if (prepSpawn===ep.kind+'@'+ep.respawnTick || left<=1200) return true;
		if (left>2400 || tick<16800 && !ep.kind.endsWith('dragon')) return false;
		ep.travel=approachTicks(pos);
		return left<=(tick<16800?900:1200)+ep.travel;
	})
		.sort((a,b)=>Number(!!b.burn)-Number(!!a.burn) || Number(majorKind(b.kind))-Number(majorKind(a.kind)) || Number(b.contested)-Number(a.contested) || Number(a.status==='alive')-Number(b.status==='alive') || a.respawnTick-b.respawnTick || Number(b.kind.endsWith('dragon') && book.objectiveFocus==='dragon_soul_first')-Number(a.kind.endsWith('dragon') && book.objectiveFocus==='dragon_soul_first'))[0];
	const prep=upcoming && pitFor(upcoming.kind);
	const majorStage=!!prep && majorKind(upcoming.kind);
	if (majorStage) crashPlan=undefined;
	prepSpawn=upcoming ? upcoming.kind+'@'+upcoming.respawnTick : undefined;
	if (prep && upcoming.status!=='alive') {
		order.preEpicEta=upcoming.respawnTick-tick;
		order.preEpicPit=prep;
		order.preEpicRally=order.preEpicEta<=1200;
		order.visionPit=upcoming.kind.endsWith('dragon')?'dragon':'baron';
		if (order.preEpicRally) order.split=false;
	}
	const pitWards=pos=>sense.wards.filter(w=>w.side===side && ['stealth','control'].includes(w.kind) && w.hp!==0 && !w.disabledTicks && (w.ticksRemaining==null || w.ticksRemaining>0) && dist(w.position,pos)<=1600);
	const pitVision=(pos,wards=pitWards(pos))=>wards.length>=2 || wards.length===1 && (wards[0].owner===h.seatId || living.filter(a=>dist(a.position,pos)<=1650).length>=3);
	const pitSetup=pos=>pitVision(pos) && living.filter(a=>dist(a.position,pos)<=1800).length>=3;
	if (!free && tick>=12000 && carry && !order.endWindow && !((baseOpen || order.convert) && dist(here,enemyBase)<3200)) {
		order.laneDuty=tick<(role==='bot'?16800:24000) && !urgentMajor && !openLane && !sense.alliedSiegeBuff && !activePitContract && !prep;
		const carriers=living.filter(a=>['1','3','4'].includes(a.seatId[1]));
		const homeHalf = p => fromHome(p)<=dist(p,enemyBase);
		const fronts={}, counts={}, owners={}, pushed={}, assigned=new Set();
		for (const m of minions) {
			if (m.hp && m.side===side && !homeHalf(m.position)) pushed[m.lane]=true;
			if (!m.hp || m.side!==foe || !homeHalf(m.position) &&
					!(tick<24000 && carriers.some(a=>dist(a.position,m.position)<=2400))) continue;
			const l=m.lane;
			counts[l]=(counts[l] || 0)+1;
			if (!fronts[l] || fromHome(m.position)<fromHome(fronts[l])) fronts[l]=m.position;
		}
		const native=a=>roles[Number(a.seatId[1])-1];
		const assign=(l,a)=>{owners[l]=a.seatId;assigned.add(a.seatId);};
		if (tick<24000) for (const a of carriers) {
			const l=native(a);
			if (counts[l]>=3 && (homeHalf(fronts[l]) || dist(a.position,fronts[l])<=2400)) assign(l,a);
		}
		for (const l of laneOrder) {
			if (!fronts[l] || owners[l]) continue;
			let best,score=Infinity;
			for (const a of carriers) {
				if (assigned.has(a.seatId)) continue;
				const gap=dist(a.position,fronts[l]), cost=gap-(native(a)===l && gap<=1400 ? 1400 : 0);
				if (gap<=(order.laneDuty && native(a)!==l ? pushed[native(a)]?3600:2000 : 5000) &&
						(cost<score || cost===score && a.seatId<best.seatId)) { best=a; score=cost; }
			}
			if (best) assign(l,best);
		}
		order.coveredWave=m=>owners[m.lane] && owners[m.lane]!==h.seatId;
		const claim=laneOrder.find(l=>owners[l]===h.seatId);
		const activeClaim=claim || (order.laneDuty && !owners[role] && counts[role]>=2 ? role : undefined);
		if (activeClaim) { collectedLane=activeClaim; claimUntil=tick+(claim ? 600 : 480); }
		else if (owners[collectedLane] || pushed[collectedLane] || tick>=claimUntil) collectedLane=undefined;
		order.farmFirst=!!activeClaim && tick<24000 && counts[activeClaim]>=3;
		const keepBasePush=baseOpen && (order.deathAdvantage>=1 || sense.alliedSiegeBuff || openLanes.length>=2); if (collectedLane && !keepBasePush) { lane=collectedLane; order.collectLane=true; if (collectedLane!==openLane) baseOpen=false; }
		else if (order.laneDuty) lane=role;
	} else collectedLane=undefined;
	order.book=book;
	let respawnWindow=Infinity;
	for (const row of sense.enemyScoreboard || []) {
		const previous=scoreboard.get(row.seatId);
		if (previous && row.deaths>previous.deaths) previous.until=tick+[200,200,240,240,280,320,400,500,560,650,700,750,800,850,900,950,1000,1050][row.level-1];
		if (previous) { previous.deaths=row.deaths; if (previous.until>tick) respawnWindow=Math.min(respawnWindow,previous.until-tick); }
		else scoreboard.set(row.seatId,{deaths:row.deaths,until:0});
	}
	if (free) {
		const targets=structures.filter(t=>t.side===foe && t.hp>0 && (t.kind==='nexus' && openLane && ledger.liveGateCount===0 || t.kind==='turret' && t.tier==='nexus' && openLane && t.aggroTargetId!==h.id || t.kind==='inhibitor' && destroyedUntil.has(foePrefix+t.lane+'-inhibitor')) && minions.some(m=>m.hp && m.side===side && dist(m.position,t.position)<=900));
		const rank=t=>t.kind==='nexus'?0:t.tier==='nexus'?1:2;
		order.conversion=targets.sort((a,b)=>rank(a)-rank(b) || gapTo(a)-gapTo(b) || a.hp-b.hp)[0];
		order.convert=true; order.split=false;
		if (order.conversion?.kind==='inhibitor') {lane=order.conversion.lane;baseOpen=false;}
	} else if (order.deathAdvantage>=2 && respawnWindow!==Infinity && h.hp>h.maxHp*(order.endWindow?.36:.45)) {
		const waveNear=t=>minions.some(m=>m.hp && m.side===side && dist(m.position,t.position)<1200);
		const objectives=[...structures.filter(t=>t.side===foe && t.hp && waveNear(t) &&
			(t.kind==='nexus' && openLane && ['gate-1','gate-2'].every(k=>destroyedUntil.has(foePrefix+k)) ||
			 t.kind==='turret' && t.tier==='nexus' && openLane && t.aggroTargetId!==h.id ||
			 t.kind==='inhibitor' && destroyedUntil.has(foePrefix+t.lane+'-inhibitor') ||
			 t.kind==='turret' && ['outer','inner','inhibitor'].includes(t.tier) && t.aggroTargetId!==h.id)),
			...monsters.filter(m=>!pushFirst && m.hp>0 && (m.kind==='baron' && role!=='bot' && living.filter(a=>dist(a.position,m.position)<2500).length>=3 || m.homeSide===foe && order.invadeReady))];
		const priority=t=>t.kind==='nexus'?0:t.tier==='nexus'?1:t.kind==='inhibitor'?2:t.tier==='inhibitor'?3:t.tier==='inner'?4:t.kind==='baron'?5:t.kind==='turret'?6:7;
		order.conversion=objectives.filter(t=>gapTo(t)*10/h.stats.moveSpeed+t.hp/Math.max(1,living.filter(a=>dist(a.position,t.position)<2200).reduce((v,a)=>v+a.stats.attackDamage/16,0))<respawnWindow)
			.sort((a,b)=>priority(a)-priority(b)||gapTo(a)-gapTo(b))[0];
		if (laneOrder.includes(order.conversion?.lane)) lane=order.conversion.lane;
		if (!order.endWindow && !order.conversion && !visibleEnemies.some(e=>e.hp && gapTo(e)<1800) && h.gold>1200) order.resetAfterWave=true;
	}
	if (!order.riverLimit && !openLane && tick>=9600 && tick<=21600 && !order.convert && role!=='jungle' && !(role==='bot' && order.collectLane && lane==='bot' && minions.filter(m=>m.hp && m.side===foe && m.lane==='bot' && gapTo(m)<=1800).length>=2)) {
		const vacant=['bot','top'].find(l=>destroyedUntil.has(foePrefix+l+'-outer') ||
			structures.some(t=>t.id===side+'-'+l+'-outer' && !t.hp));
		if (vacant) {
			const next=monsters.filter(m=>['herald','elemental_dragon','voidgrubs'].includes(m.kind) &&
				(m.hp>0 || m.respawnTicksRemaining!=null)).sort((a,b)=>(a.hp>0?0:a.respawnTicksRemaining)-(b.hp>0?0:b.respawnTicksRemaining))[0];
			if (next) dragonSide=next.kind==='elemental_dragon';
			const target=(dragonSide?['mid','top']:['top','mid']).find(l=>!destroyedUntil.has(foePrefix+l+'-outer'));
			if (target) {
				lane=role==='bot'||role==='support'?target:role===target?'bot':role;
				order.coveredWave=m=>m.lane!==lane;
				order.collectLane=order.farmFirst=false;
			}
		}
	}
	if (role==='bot' && tick>=16800 && !openLane && !order.conversion && !h.baronBuffTicksRemaining && !order.convert) {
		const botWave=minions.filter(m=>m.hp>0 && m.side===foe && m.lane==='bot' && gapTo(m)<=1800);
		const collectBot=botWave.length>=2 && (order.collectLane && lane==='bot' || botWave.some(m=>!order.coveredWave?.(m)));
		const midWave=minions.some(m=>m.hp>0 && m.lane==='mid' && (m.side===foe || !botWave.length && fromHome(m.position)>dist(m.position,enemyBase)));
		const splitPlan=book.teamfightStyle==='split_1_3_1' && directive?.comboRole==='side_split_flank' && !groupedCarry();
		function groupedCarry() { return book.protectedCarrySeat===h.seatId || teammates.some(a=>a.hp && a.seatId[1]==='5' && gapTo(a)<1800); }
		const groupMid=teammates.filter(a=>a.hp>0 && Math.abs(a.position.x-a.position.y)<1200 && fromHome(a.position)>2600).length>=3;
		if (urgentMajor || dragonSoon || activePitContract || !collectBot && book.teamfightStyle==='front_to_back' && groupMid) {
			lane='mid'; collectedLane=undefined;
			order.split=order.farmFirst=order.collectLane=false;
			order.coveredWave=m=>m.lane!=='mid';
		} else if (collectBot) {
			lane='bot'; order.collectLane=true; order.split=order.farmFirst=false;
			order.coveredWave=m=>m.lane!=='bot';
		} else if (splitPlan && !urgentMajor) {
			const sideWave=minions.some(m=>m.hp>0 && m.side===foe && m.lane===role);
			const localFarm=minions.find(m=>m.hp>0 && m.side===foe && gapTo(m)<=2000 && !order.coveredWave?.(m) && !publicTurrets.some(t=>t.id.startsWith(foePrefix) && !destroyedUntil.has(t.id) && dist(t.position,m.position)<=850) && !visibleEnemies.some(e=>e.hp && dist(e.position,m.position)<=(e.attackRange || 450)+80));
			lane=sideWave ? role : localFarm?.lane || (midWave ? 'mid' : role);
			order.split=lane!=='mid'; order.collectLane=!!(sideWave || localFarm); order.farmFirst=false;
			order.coveredWave=m=>m.lane!==lane;
		} else if (midWave || groupMid && !botWave.length || book.teamfightStyle==='groupMid') {
			lane='mid'; order.split=order.farmFirst=false; order.collectLane=true;
			order.coveredWave=m=>m.lane!=='mid';
		} else if (!midWave && lane==='mid' && !order.collectLane) lane=role;
	}
	if (!free && !baseOpen && !majorStage && baronPush) {
		const times={};
		const macroApi = safety.macroTactics(ctx);
		for (const l of (closedLanes.length>=2?closedLanes:laneOrder)) {
			const eta=macroApi.waveStatus(l).etaToEnemyTowerTicks;
			if (eta!=null) { times[l]=eta; continue; }
			const target=['outer','inner','inhibitor'].map(t=>foePrefix+l+'-'+t).find(id=>!destroyedUntil.has(id));
			for (const m of minions) if (target && m.hp && m.side===side && m.lane===l)
				times[l]=Math.min(times[l]??Infinity,dist(m.position,sites[target])/17.5);
		}
		const waves=laneOrder.filter(l=>l in times).sort((a,b)=>times[a]-times[b]);
		const breach=waves.find(l=>destroyedUntil.has(foePrefix+l+'-inner'));
		if (breach && waves[0]!==breach) { waves.splice(waves.indexOf(breach),1); waves.unshift(breach); }
		const leadHighGround=waves.length>0;
		if (leadHighGround) {
			baronPair=undefined;
			const sideSplit=book.teamfightStyle==="split_1_3_1" && waves.length>=2 && holders.length>=4 && holders.find(a=>a.seatId[1]==="1" || book.seatDirectives?.[a.seatId]?.comboRole==="side_split_flank")?.seatId===h.seatId;
			lane=sideSplit ? waves[1] : waves[0]; order.split=!!sideSplit; order.collectLane=order.farmFirst=order.baronWait=false; order.baronLane=lane;
			order.coveredWave=m=>m.lane!==lane;
			if (order.conversion && order.conversion.lane!==lane && order.conversion.kind!=='nexus' && order.conversion.tier!=='nexus') order.conversion=undefined;
		}
	} else baronPair=undefined;
	if (role==='bot' && sense.public) {
		const dragons=sense.public.dragons[side], buff=h.baronBuffTicksRemaining>0;
		if (!majorStage && !buff && tick>=16800 && dragonCount!=null && dragons>dragonCount) {
			let best=Infinity;
			crashPlan=undefined;
			for (const l of ['mid','bot','top']) {
				const id=['outer','inner','inhibitor','crystal'].map(k=>foePrefix+l+'-'+k).find(k=>!destroyedUntil.has(k));
				if (!id) continue;
				for (const m of minions) if (m.hp && m.side===side && m.lane===l) {
					const cost=Math.max(0,dist(m.position,sites[id])-800)/17.5+gapTo(m)/Math.max(1,h.stats.moveSpeed/10)*.35;
					if (cost<best) { best=cost; crashPlan={lane:l,until:tick+200}; }
				}
			}
		}
		dragonCount=dragons; baronActive=buff;
		if (!free && !majorStage && !buff && crashPlan && tick<crashPlan.until && !baseOpen && !activePitContract && !order.baronLane) {
			lane=crashPlan.lane; order.baronWait=order.collectLane=order.farmFirst=false;
			order.crashNow=true; order.coveredWave=m=>m.lane!==lane;
		}
	}
	const imminent=majorStage || prep && upcoming.status!=='alive' && upcoming.respawnTick-tick<=1200 && !free;
	if (majorStage) {
		order.majorStage=prep;
		if (upcoming.contested && !order.endWindow) order.convert=false;
		order.resetAfterWave=false;
	}
	if (prep && (activePitContract || imminent || !baseOpen && !order.crashNow && !(order.endWindow && !upcoming.contested) && !(order.conversion && (order.endWindow || dist(here,enemyBase)<3200)) && !(sense.alliedSiegeBuff && dist(here,enemyBase)<3500))) {
		if (imminent || activePitContract) {baseOpen=false;order.crashNow=order.baronWait=false;}
		const key=upcoming.kind+'@'+upcoming.respawnTick;
		const left=upcoming.respawnTick-tick;
		order.pitCountdown=left;
		const wards=pitWards(prep);
		order.pitVisionReady=pitVision(prep,wards);
		order.pitAttendance=living.filter(a=>dist(a.position,prep)<=1800).length;
		if (tradeSpawn?.key!==key || left<=0) tradeSpawn=undefined;
		const regroup=activePitContract || order.pitVisionReady || order.pitAttendance>=3;
		if (!majorStage && prep!==pits[0] && left>0 && left<=600) {
			if (regroup) tradeSpawn={key,trade:false,until:tick+40};
			else if (!tradeSpawn || tick>=tradeSpawn.until) {
				if (!wards.length) tradeSpawn={key,trade:true,until:tick+40};
				else if (!tradeSpawn?.trade) tradeSpawn=undefined;
			}
		}
		const trading=!majorStage && prep!==pits[0] && tradeSpawn?.key===key && tradeSpawn.trade && !regroup;
		order.prepRally=!trading && (left<=1200 || left<=(tick<16800?900:1200)+(upcoming.travel ?? approachTicks(prep)));
		order.conversion=undefined;
		const sideLane=prep===pits[0]?'top':'bot';
		const nearbyWave=!majorStage && !trading && !activePitContract && left>800 && dist(here,prep)<=1750 && minions.filter(m=>m.hp && m.side===foe && dist(m.position,prep)<1900 && gapTo(m)<1250 && !visibleEnemies.some(e=>e.hp && dist(e.position,m.position)<=(e.attackRange || 450)+150)).sort((a,b)=>gapTo(a)-gapTo(b))[0];
		lane=trading && (tick>=16800 || lastCrashLane===role && tick<crashUntil) ? sideLane : nearbyWave?.lane || (tick>=16800 ? 'mid' : role);
		if (prep===pits[0]) {
			order.preEpicPit=prep; order.preEpicEta=left; order.preEpicRally=order.prepRally;
		} else order.prepPit=prep;
		order.tradePit=trading;
		order.visionPit=trading ? undefined : prep===pits[0]?'dragon':'baron';
		order.collectLane=trading || !!nearbyWave;
		order.split=trading && !urgentMajor && !dragonSoon;
		order.farmFirst=false;
		order.coveredWave=m=>m.lane!==lane;
	}
	if (order.endWindow && !free && !imminent && !order.baronLane && !activePitContract && !upcoming?.contested) {
		order.prepPit=order.preEpicPit=order.visionPit=undefined;
		order.prepRally=order.preEpicRally=order.tradePit=order.baronWait=false;
		order.split=order.collectLane=order.farmFirst=false;
		if (openLane) { lane=openLane; baseOpen=true; }
		else if (order.conversion?.lane) lane=order.conversion.lane;
		else {
			const escort=minions.filter(m=>m.side===side && m.hp && laneOrder.includes(m.lane))
				.sort((a,b)=>dist(a.position,enemyBase)+gapTo(a)*.25-dist(b.position,enemyBase)-gapTo(b)*.25)[0];
			if (escort) lane=escort.lane;
		}
	}
	order.lane = lane;
	order.baseOpen = baseOpen;
	const standing=s=>!destroyedUntil.has(foePrefix+s);
	const nextGate=()=>gates.find(standing);
	let stage=baseOpen?nextGate():['outer','inner','inhibitor','crystal'].map(t=>lane+'-'+t).find(standing) || nextGate();
	if (baseOpen && stage !== 'nexus') {
		const gates = turrets.filter(u => u.tier === 'nexus' && minions.some(m =>
			m.hp > 0 && m.side === side && dist(m.position,u.position) <= 800));
		gates.sort((a,b) => a.hp/a.maxHp-b.hp/b.maxHp || gapTo(a)-gapTo(b));
		if (gates.length) stage = gates[0].id.slice(foe.length+1);
	}
	if (free && order.conversion) stage=order.conversion.id.slice(foePrefix.length);
	const siteId = foePrefix+stage, road = lanes[lane];
	order.anchor = sites[siteId] || road[Math.floor(road.length/2)];
	order.structure = structures.find(u => u.id === siteId && u.hp > 0);
	order.pushLane = baseOpen || tick >= 16800 || destroyedUntil.has(foePrefix+lane+'-inner');
	order.siege = order.pushLane && dist(here,order.anchor) < (baseOpen ? 3400 : 2200);
	safety.towers(ctx,order,turrets,publicTurrets,destroyedUntil,foe);
	const tower=order.tower;
	const towerShelter=(_,pos)=>order.knownTurrets.some(t=>dist(t.position,pos)<=870);
	let retreatDistance = Infinity;
	for (const u of structures) {
		if (u.side !== side || u.kind !== 'turret' || !u.hp || u.lane !== lane ||
				fromHome(u.position) > homeDistance + 100) continue;
		if (u.hp < u.maxHp * 0.15 && visibleEnemies.filter(e => e.hp > 0 && dist(e.position,u.position) <= 900).length >= 2) continue;
		const d = gapTo(u);
		if (d < retreatDistance) { order.retreat = u.position; retreatDistance = d; }
	}
	order.criticalBase = false;
	if (tick >= 9600 && !(order.structure?.kind === 'nexus' && dist(here,order.anchor) < 1050 && ledger?.canRaceNexusBeforeThird && !reserveHome)) {
		const homeTowers=structures.filter(t=>t.side===side && t.hp>0 && t.kind==='turret' && ['inhibitor','nexus'].includes(t.tier));
		const attackingHome=u=>homeTowers.some(t=>u.targetId===t.id || t.aggroTargetId===u.id ||
			u.seatId && dist(u.position,t.position)<=(u.attackRange || 450)+100 &&
			minions.some(m=>m.hp && m.side===foe && dist(m.position,t.position)<=850));
		const invaders = visibleEnemies.filter(e => e.hp > 0 && (fromHome(e.position) <= 2600 || attackingHome(e)));
		const baseMinions = minions.filter(m => m.side === foe && m.hp > 0 &&
			(m.kind === 'super' && fromHome(m.position) <= 3000 || attackingHome(m) ||
				m.targetId?.startsWith(side+'-') &&
					(m.targetId.endsWith('-crystal') || m.targetId.endsWith('-inhibitor') || m.targetId.includes('-gate-') || m.targetId.endsWith('-nexus')) ||
				fromHome(m.position) <= 2200));
		const homeGatesUp = structures.some(u => u.side === side && u.tier === "nexus" && u.hp > u.maxHp * 0.25);
		const nexusExposed = baseMinions.some(m => m.targetId?.endsWith("-nexus")) || !homeGatesUp && baseMinions.length >= 2;
		const criticalBase = (invaders.some(e => fromHome(e.position) <= 1800) || invaders.length >= 3 || nexusExposed && invaders.length >= 1);
		const engaged = baseMinions.find(m => m.targetId===h.id);
		const hitsBase = m => m.targetId?.startsWith(side+'-') && (m.targetId.endsWith('-crystal') || m.targetId.endsWith('-inhibitor') || m.targetId.includes('-gate-') || m.targetId.endsWith('-nexus'));
		const sieger = baseMinions.filter(m => (m.kind === 'super' || m.kind === 'siege') && hitsBase(m))
			.sort((a,b) => Number(b.targetId.endsWith('-nexus'))-Number(a.targetId.endsWith('-nexus')) || gapTo(a)-gapTo(b))[0];
		const directAttack = reserveHome || invaders.some(e=>fromHome(e.position)<=1800) || nexusExposed && invaders.length >= 1;
		order.criticalBase = criticalBase;
		const threat = baseMinions.find(m=>m.targetId===side+'-nexus') || sieger || invaders.sort((a,b)=>fromHome(a.position)-fromHome(b.position))[0] || engaged || baseMinions.sort((a,b)=>fromHome(a.position)-fromHome(b.position))[0] ||
			(reserveHome && minions.filter(m=>m.hp && m.side===foe).sort((a,b)=>fromHome(a.position)-fromHome(b.position))[0]);
		if (threat) {
			const defRank = (p, sid) => { const d = fromHome(p); return d > 4200 && sid[1] === "4" ? d + 3500 : d; };
			const myDefRank = defRank(here, h.seatId);
			const closer = teammates.filter(a => a.hp > 0 && (defRank(a.position, a.seatId) < myDefRank || defRank(a.position, a.seatId) === myDefRank && a.seatId < h.seatId));
			const superCount = baseMinions.filter(m => m.kind === "super").length;
			const highGroundEndPush = baseOpen && homeGatesUp && invaders.length === 0 && dist(here, enemyBase) <= 4500 && (1 + teammates.filter(a => a.hp > 0 && dist(a.position, enemyBase) <= 4500).length) >= 3;
			const needed = criticalBase ? 5 : highGroundEndPush ? 0 : invaders.length > 0 ? Math.min(5, Math.max(2, invaders.length + 1)) : homeGatesUp ? 1 : (nexusExposed || superCount >= 2 ? 2 : 1);
			if (closer.length < needed || invaders.length && (engaged || reserveHome) || criticalBase) order.defense = threat;
			if (order.defense && !(role==='bot' && directAttack) && invaders.length>1 && h.hp>h.maxHp*.5 && !invaders.some(e=>gapTo(e)<900)) {
				const mobile=living.filter(a=>a.stats.moveSpeed>=h.stats.moveSpeed && a.stats.attackRange>=350)
					.sort((a,b)=>b.stats.moveSpeed-a.stats.moveSpeed || a.seatId.localeCompare(b.seatId))[0];
				const reinforcement=minions.filter(m=>m.hp && m.side===foe && fromHome(m.position)>2300 &&
					fromHome(m.position)<4600 && !invaders.some(e=>dist(e.position,m.position)<1100)).sort((a,b)=>gapTo(a)-gapTo(b))[0];
				if (mobile?.seatId===h.seatId && reinforcement && gapTo(reinforcement)<1850) order.defense=order.cutWave=reinforcement;
			}
		}
	}
	if (role==='bot' && (order.defense || order.criticalBase)) {
		order.activePitContract=order.prepRally=order.preEpicRally=order.tradePit=order.freeSiege=false;
		order.prepPit=order.preEpicPit=order.visionPit=order.conversion=undefined;
		order.pitCountdown=order.preEpicEta=undefined;
		order.baronWait=order.resetAfterWave=order.crashNow=false;
		prepSpawn=tradeSpawn=undefined;
	}
	const weak = book.weakSide === lane || directive.laningPosture === 'safe_farm' || directive.laningPosture === 'freeze_near_tower';
	const fog = weak && Object.values(sense.lastSeenEnemies).some(r => r.elapsedTicks < 100);
	const openingPlan=tick<1200 && book.level1Plan;
	const depth = openingPlan==='safe_farm' ? .28 : openingPlan==='lane_pressure' ? .42 : tick<600 || fog ? .325 : .5;
	order.staging = road[Math.round((road.length-1) * (side === 'blue' ? depth : 1-depth))];
	const ownWave = [];
	order.minionAggro = 0;
	let frontDistance = Infinity;
	order.wave = [];
	for (const m of minions) {
		if (!m.hp) continue;
		if (m.side === side) {
			if (m.lane !== lane) continue;
			if (role !== 'jungle') ownWave.push(m);
			const d = dist(m.position,order.anchor);
			if (d < frontDistance) { order.front = m; frontDistance = d; }
		} else {
			if (m.targetId === h.id) order.minionAggro++;
			if (m.lane === lane) order.wave.push(m);
		}
	}
	const marks=lengths[lane], total=marks[marks.length-1], speed=17.5;
	order.nextWaveEta = tick<16800 ? 600-tick%600 : tick<35800 ? 500-(tick-16800)%500 : 400-(tick-35800)%400;
	if (tick<24000 && carry) {
		const period=tick<16800?600:500, first=(tick<16800?600:16800)+Math.ceil(total/(2*speed));
		order.nextClash=tick<first ? first-tick : (first%period-tick%period+period)%period;
	}
	order.waveState='EVEN';
	order.reinforcementEta=order.nextWaveEta+Math.ceil(total/(2*speed));
	order.levelRace=h.level<3 && tick<=1200+Math.ceil(total/(2*speed))+160;
	const contact=order.structure?.kind==='turret' && ownWave.some(m=>m.targetId===siteId ||
			order.structure.aggroTargetId===m.id || dist(m.position,order.anchor)<=800);
	order.waveCrashed=lastCrashLane===lane && tick<crashUntil;
	if (role !== 'jungle' && (order.front || order.wave.length)) {
		const front = order.front?.position || here;
		let opposing, nearest = Infinity;
		for (const m of order.wave) {
			const d = dist(front,m.position);
			if (d < nearest) { opposing = m.position; nearest = d; }
		}
		const clash = !order.front ? opposing : opposing && nearest <= 950 ?
			{x:Math.round((front.x+opposing.x)/2),y:Math.round((front.y+opposing.y)/2)} : front;
		order.clash = clash;
		order.ownWaveCount = ownWave.filter(m => dist(m.position,clash) <= 800).length;
		order.enemyWaveCount = order.wave.filter(m => dist(m.position,clash) <= 800).length;
		const weight = units => units.reduce((v,m) => v + (dist(m.position,clash)>800 ? 0 :
			(m.kind==='siege' || m.kind==='super' ? 3 : m.kind==='ranged' ? 1.5 : 1)*m.hp/m.maxHp),0);
		order.waveAdvantage = weight(ownWave)-weight(order.wave);
		const at=laneProgress(road,marks,clash), progress=side==='blue' ? at : total-at;
		let reinforcement=order.nextWaveEta+progress/speed;
		for (const m of ownWave) {
			if (dist(m.position,clash)<=800 || fromHome(m.position)>=fromHome(clash)) continue;
			const gap=laneProgress(road,marks,m.position)-at;
			reinforcement=Math.min(reinforcement,Math.abs(gap)/speed);
		}
		order.reinforcementEta=Math.ceil(reinforcement);
		const homeHalf = fromHome(clash)<dist(clash,enemyBase);
		if (contact && crashing!==siteId) {
			lastCrashLane=lane; crashUntil=tick+Math.min(600,order.reinforcementEta);
		}
		if (order.wave.some(m=>fromHome(m.position)<=dist(m.position,enemyBase) ||
				dist(m.position,here)<=h.stats.attackRange+180 && dist(m.position,order.anchor)>1100)) crashUntil=tick;
		order.waveCrashed=lastCrashLane===lane && tick<crashUntil;
		const canClear=order.ownWaveCount>0 && order.waveAdvantage>=-1 && nearest<=950;
		const resetWindow=h.hp<h.maxHp*0.62 && h.hp>=h.maxHp*0.30 || h.gold>=1300;
		order.waveState = order.levelRace ? 'EVEN' : order.waveAdvantage < -1 && (homeHalf || order.waveCrashed) ? 'BOUNCE_IN' :
			canClear && (dist(clash,order.anchor)<1800 || resetWindow || order.waveAdvantage>=1 && order.reinforcementEta<=160) ? 'FAST_CRASH' :
			order.waveAdvantage>0 ? 'SLOW_PUSH' : 'EVEN';
		if (dist(here,clash)<=1250) {
			order.strongSide = order.ownWaveCount > 0 && book.strongSide === lane;
		}
	}
	crashing=contact ? siteId : undefined;
	if (order.collectLane || order.laneDuty) {
		const enemy=order.wave.reduce((best,m)=>!best || gapTo(m)<gapTo(best) ? m : best,undefined);
		order.collectAt=enemy?.position || order.front?.position || road[Math.floor(road.length/2)];
	}
	order.pitReady = (pos,inside=false) => {
		if (role!=='bot') return true;
		if (!pos || order.defense || order.criticalBase || order.freeSiege || majorStage && dist(pos,prep)>1800 || baronPush && dist(pos,pits[0])<=1800) return false;
		const center=dist(pos,pits[0])<dist(pos,pits[1]) ? pits[0] : pits[1];
		if (pushFirst || !epicTimers.some(ep=>pitFor(ep.kind)===center)) return false;
		return !(order.tradePit && center===prep) && h.hp>h.maxHp*.38 && order.safeLanding(pos) && (!inside || pitSetup(center));
	};
	const c = ctx.comms.activeContract;
	const board = ctx.comms.board || [];
	const activeCount = ctx.comms.activeContracts?.length || (c ? 1 : 0);
	order.boardDanger = activeCount >= 0 && board.some(m => m.operation.kind === 'PING' && (m.operation.pingKind === 'DANGER' || m.operation.pingKind === 'RETREAT') &&
		ctx.tick - m.tick <= 80 && (!m.operation.pos || dist(here, m.operation.pos) <= 1800));
	if (!order.defense && c?.request.kind === 'PROPOSE') {
		const reply = c.responses.find(r => r.seatId === h.seatId);
		const pitCall = c.request.intent === 'CONTEST_DRAGON' || c.request.intent === 'START_BARON';
		const veto=role==='bot' && c.request.intent==='GANK' && c.responses.some(r=>r.seatId===h.seatId[0]+'5' && r.reason==='WAVE_TRAPPED');
		if (!veto && (!pitCall || order.pitReady(c.request.rallyPos)) && (role!=='bot' || !pitCall || activePitContract) && ((c.status === 'LOCKED_CONTRACT' && (c.initiator === h.seatId || reply?.kind === 'ACK')) ||
				(pitCall && (c.status === 'LOCKED_CONTRACT' || c.status === 'PENDING') &&
					c.request.invitedSeats.includes(h.seatId) && reply?.kind !== 'REJECT'))) order.request = c.request;
	}
	const callGap=order.request && dist(here,order.request.rallyPos);
	if (!['CONTEST_DRAGON','START_BARON'].includes(order.request?.intent) && !order.defense && callGap>1800 && (order.farmFirst || order.laneDuty && order.wave.length>=2 && callGap>4500) &&
			!monsters.some(m=>m.id===order.request.targetId && ['baron','elder_dragon'].includes(m.kind))) order.request=undefined;
	if (order.request?.intent==='PUSH_TOWER' && order.request.targetId) {
		const target=turrets.find(t => t.id===order.request.targetId);
		const cover=target && order.siegeCover(target);
		if (target && gapTo(target)<=1800 && target.aggroTargetId!==h.id && (cover || gapTo(target)>980 && order.safeCover(target))) {
			order.pushContractTarget=target;
			order.structure=target; order.structureCover=cover; order.siege=true; order.anchor=target.position;
		}
	}
	for (const e of visibleEnemies) {
		if (order.defense) break;
		if (!e.hp || gapTo(e)>1550 || e.hp>e.maxHp*.75) continue;
		const turret=turrets.find(t=>dist(t.position,e.position)<=850);
		if (!turret) continue;
		const wave=minions.filter(m=>m.hp && m.side===side && dist(m.position,turret.position)<=850);
		if (wave.length<3 && !wave.some(m=>m.kind==='siege'||m.kind==='super')) continue;
		const team=living.filter(a=>a.hp>a.maxHp*.45 && dist(a.position,e.position)<=1550);
		if (team.length<2 || e.hp>e.maxHp*(team.length>=3?.75:.52) ||
			visibleEnemies.filter(x=>x.hp && dist(x.position,e.position)<=1000).length>=team.length) continue;
		const burst=team.reduce((v,a)=>v+a.stats.attackDamage*2.8+(a.stats.abilityPower||0)*.8+45,0);
		if (e.hp+(e.shield||0)>burst) continue;
		const toughness=a=>a.hp+a.stats.armor*3+(a.stats.attackRange<350?180:0);
		team.sort((a,b)=>toughness(b)-toughness(a) || a.seatId.localeCompare(b.seatId));
		order.diveCandidate={target:e,anchorSeat:team[0].seatId,invitedSeats:team.filter(a=>a.seatId!==h.seatId).map(a=>a.seatId)};
		if (order.request?.intent==='DIVE_TOWER' && order.request.targetId===e.id) {
			order.dive=true; order.diveAnchorSeat=order.request.anchorSeat; order.focus=e;
		}
		break;
	}
	const dragon=monsters.find(m=>m.kind==='elemental_dragon' && m.hp>0 && m.hp<m.maxHp);
	const invitation=!order.defense && c?.request.kind==='PROPOSE' && !(['START_BARON','CONTEST_DRAGON'].includes(c.request.intent) && !order.pitReady(c.request.rallyPos)) && !(role==='bot' && c.request.intent==='GANK' && c.responses.some(r=>r.seatId===h.seatId[0]+'5' && r.reason==='WAVE_TRAPPED')) && (c.initiator===h.seatId || c.request.invitedSeats.includes(h.seatId)) && c.request;
	const remoteCall=invitation && (['CONTEST_DRAGON','START_BARON','GANK'].includes(invitation.intent) || invitation.tactic==='CROSS_MAP_SYNC') && invitation;
	const tpSlot=h.summoners.findIndex(s=>s.spell==='teleport' && !s.cooldownTicks);
	const anchorsAt=(p,mode)=>tpSlot<0?[]:safety.macroTactics(ctx).scoreTeleportAnchors(p,mode) || [];
	const remote=remoteCall?.rallyPos || (role!=='bot' || dragon && order.pitReady(dragon.position) ? dragon?.position : undefined);
	const callWindow=activePitContract ? 900 : remoteCall?.tactic==='CROSS_MAP_SYNC' ? 700 : 60;
	let window=remoteCall?Math.max(40,(c.executeTick??c.openedTick+remoteCall.etaTicks)-tick+callWindow):120;
	if (dragon) {
		if (dragonSample && dragonSample.hp>dragon.hp && tick>dragonSample.tick)
			window=Math.min(600,dragon.hp*(tick-dragonSample.tick)/(dragonSample.hp-dragon.hp));
		if (!dragonSample || tick-dragonSample.tick>=16 || dragon.hp>dragonSample.hp) dragonSample={hp:dragon.hp,tick};
	} else dragonSample=undefined;
	if (remote && dist(here,remote)>3200 && !order.defense && !free) {
		const atFight=a=>a.hp && dist(a.position,remote)<1700;
		const enemies=visibleEnemies.filter(atFight).length, friends=teammates.filter(atFight);
		const walk=p=>dist(p,remote)*10/h.stats.moveSpeed;
		let eta=walk(here);
		for (const a of anchorsAt(remote,'front')) if (a.ticksRemaining==null || a.ticksRemaining>65)
			eta=Math.min(eta,60+walk(a.position));
		const ult=h.skills.R, skill=ctx.myHeroSpec.R;
		const arrival=skill.primitives.find(r=>r.id==='P16' && r.effect.kind==='ally_arrival');
		if (arrival && ult.rank && !ult.cooldownTicks && h.mana>=(skill.manaCostByRank[ult.rank-1] || 0)) {
			const ally=friends.find(a=>gapTo(a)<=arrival.range);
			const time=ally && (arrival.castDelayTicks||1)+walk(ally.position);
			if (ally && time<eta) { eta=time; order.globalArrival=ally; }
		}
		if (!activePitContract && (eta>window || enemies>friends.length+1)) {
			const target=[...turrets.filter(t=>t.tier==='outer' && minions.some(m=>m.hp && m.side===side && dist(m.position,t.position)<1000)),
				...monsters.filter(m=>m.hp>0 && (['herald','voidgrubs'].includes(m.kind)||m.homeSide===foe))]
				.filter(t=>gapTo(t)<=2400 && dist(t.position,remote)>3200 && !visibleEnemies.some(e=>e.hp && dist(e.position,t.position)<1000))
				.filter(t=>role!=='bot' || (!order.riverLimit || order.homeSidePoint(t.position)) && (t.kind==='turret' ? t.aggroTargetId!==h.id && minions.some(m=>m.hp && m.side===side && dist(m.position,t.position)<=800) : order.invadeReady))
				.sort((a,b)=>gapTo(a)-gapTo(b))[0];
			if (target) { order.crossMapTrade=target; order.request=undefined; }
		}
	}
	if (role==='jungle' && c?.request.intent==='GANK' && c.request.targetId) {
		const deaths=sense.enemyScoreboard?.find(e => e.seatId===c.request.targetId)?.deaths;
		if (gankProposal!==c.proposalId) { gankProposal=c.proposalId; gankDeaths=deaths; }
		if (deaths>gankDeaths) order.request=undefined;
	}
	if (role==='bot' && order.tradePit) {
		order.crossMapTrade=order.globalArrival=undefined;
		if (['START_BARON','CONTEST_DRAGON'].includes(order.request?.intent)) order.request=undefined;
	}
	const pitRequest=role==='bot' && activePitContract && ['START_BARON','CONTEST_DRAGON'].includes(order.request?.intent) && order.request;
	const pending=role==='bot' && c?.status==='PENDING' && invitation && c.request.invitedSeats.includes(h.seatId) && !c.responses.some(r=>r.seatId===h.seatId) && !order.crossMapTrade && !free && !order.defense && !order.criticalBase;
	if (pending) order.request=invitation;
	safety.lane(ctx,order,sites[side+'-'+lane+'-outer']);
	if (pending) {
		const pitCall=['START_BARON','CONTEST_DRAGON'].includes(invitation.intent);
		const blocked=order.longGank || order.lanePhase && !order.waveCrashed && (order.waveToCollect || order.waveState==='BOUNCE_IN') && dist(here,invitation.rallyPos)>900;
		if (!blocked && (order.request || pitCall && order.pitReady(invitation.rallyPos))) order.replyRequest=invitation;
		order.request=undefined;
	}
	if (pitRequest) {
		order.request=pitRequest;
		order.pitInvitation=pitRequest.targetId;
		order.visionPit=dist(pitRequest.rallyPos,pits[0])<dist(pitRequest.rallyPos,pits[1]) ? 'dragon' : 'baron';
	}
	if (!free && !order.crossMapTrade && invitation && tpSlot>=0) {
		const legal=anchorsAt(invitation.rallyPos,'flank').filter(a=>dist(a.position,invitation.rallyPos)<1500 && (tick>=12000 || a.kind==='turret') && (!order.riverLimit || order.homeSidePoint(a.position)));
		if (legal.length) {
			order.tpCall=true;
			if (c.status==='LOCKED_CONTRACT') order.longGank=false;
			if (c.status==='LOCKED_CONTRACT' && (c.initiator===h.seatId || c.responses.some(r=>r.seatId===h.seatId && r.kind==='ACK'))) {
				order.request=invitation; order.tpSlot=tpSlot;
				const lasting=legal.filter(a=>a.ticksRemaining==null || a.ticksRemaining>80);
				order.tpAnchor=lasting.find(a=>a.kind==='ward' && a.behindEnemy) || lasting[0];
			}
		}
	}
	if (order.crashNow || order.tradePit || (order.prepPit || order.preEpicRally) && !order.waveCrashed && order.wave.length) {
		order.waveState='FAST_CRASH'; order.freeze=undefined;
	}
	order.laneAction = () => safety.laneAction(ctx,order);
	order.atPit = pits.some(p => dist(here,p) <= 1800);
	order.alliesNear = 1 + teammates.filter(a => a.hp > 0 && gapTo(a) <= 1350).length;
	order.enemiesNear = visibleEnemies.filter(e => e.hp > 0 && gapTo(e) <= 1350).length;
	order.enemies = [];
	if (visibleEnemies.length) {
		let best = Infinity;
		for (const e of visibleEnemies) {
			const previous = health.get(e.id);
			if (previous && e.hp - previous > 0.12 * e.maxHp) scoutedCounter = 'anti_heal';
			else if (!scoutedCounter && e.maxHp > h.maxHp * 1.15) scoutedCounter = 'penetration';
			health.set(e.id,e.hp);
			const d = gapTo(e);
			if (d > 1500 || !e.hp) continue;
			order.enemies.push(e);
			if (d<=1050) order.threatened=true;
			if (role==='bot' && (d<=1050 || tick<botThreatUntil && d<=1250)) botThreatUntil=tick+8;
			if (d > (e.id === previousFocus ? 1420 : 1280)) continue;
			if (dist(e.position,enemyBase) <= (h.lolRules ? fountains[foe].radius / 4 : fountains[foe].radius) && e.hp > Math.max(260,h.maxHp*0.22)) continue;
			const underTower = (order.knownTurrets || turrets).some(t => dist(t.position,e.position) <= 850);
			const dive = order.dive && order.request?.targetId===e.id;
			if (underTower && !dive) continue;
			const score = e.hp + e.shield + d*0.16 - (order.alliesNear >= order.enemiesNear ? (e.bountyGold || 0)*0.4 : 0) - (order.request?.targetId === e.id ? 1000 : 0) - (e.id === previousFocus ? 140 : 0) - (sense.intel?.enemyCasts?.[e.seatId]?.some(c => c.spell === "flash" && tick - c.tick < 5400) ? 120 : 0);
			if (score < best) { order.focus = e; order.dive = dive; best = score; }
		}
	}
	if (role==='bot' && tick<botThreatUntil) order.threatened=true;
	if (!order.focus && previousFocusSeat && !visibleEnemies.some(e => e.seatId === previousFocusSeat)) {
		const seen = sense.lastSeenEnemies[previousFocusSeat];
		if (seen && seen.elapsedTicks <= 14 && gapTo(seen) <= 1150 &&
				!order.knownTurrets.some(t => dist(t.position,seen.position) <= 850)) order.bushChase = seen.position;
	}
	if (order.focus) previousFocusSeat = order.focus.seatId;
	else if (!order.bushChase) previousFocusSeat = undefined;
	previousFocus = order.focus?.id;
	const rival = order.focus;
	order.spikeLead = rival && (h.level === 2 || h.level === 3 || h.level === 6) && h.level > rival.level;
	order.scoutedCounter = scoutedCounter;
	if (h.lolRules && role === 'jungle' && order.request?.intent === 'GANK')
		order.guardedGankRally = towerShelter(foe,order.request.rallyPos);
	if (h.lolRules && role === 'jungle' && !order.defense && !(order.focus && order.enemiesNear >= 2 && (order.request?.intent !== 'GANK' || gapTo(order.focus) <= Math.max(h.stats.attackRange,order.focus.attackRange || 550)+110)) && h.hp >= h.maxHp*0.45) {
		let best = Infinity;
		for (const e of visibleEnemies) {
			if (!e.hp) continue;
			const d = gapTo(e);
			const invited = order.request?.intent === 'GANK' && order.request.targetId === e.id;
			if (d > (invited ? 4200 : 3600) || towerShelter(foe,e.position)) continue;
			const allies = teammates.filter(a => a.hp > a.maxHp*0.25 && dist(a.position,e.position) <= 1100);
			const fighting = allies.some(a => dist(a.position,e.position) <= a.stats.attackRange+300 &&
				(a.attackWindupTicks || a.attackCooldownTicks || a.hp < a.maxHp*0.80));
			const localFight = d <= 1600 && (e.hp < e.maxHp*0.45 || fighting);
			if (order.siege && !localFight && !invited) continue;
			const pushed = fromHome(e.position) < dist(e.position,enemyBase);
			if (!invited && !localFight && !(h.level >= 4 && allies.length && (e.hp < e.maxHp*0.80 || pushed && (d<=1900 || fighting)))) continue;
			const defenders = visibleEnemies.filter(other => other.hp > 0 && dist(other.position,e.position) <= 950).length;
			if (defenders > allies.length+1 || e.level > h.level+1 && defenders >= allies.length+1 && e.hp > e.maxHp*0.45) continue;
			const score = d + 500*e.hp/e.maxHp - (invited ? 4200 : 0);
			if (score < best) { best = score; order.reinforce = e; }
		}
	} else if (!(h.lolRules && role === 'jungle') && !order.focus && !order.defense && !order.siege && tick >= 3000 && h.hp >= h.maxHp*0.5 &&
			(role === 'jungle' || role === 'support' || order.request?.intent === 'GANK')) {
		order.reinforce = visibleEnemies.find(e => e.hp > 0 && gapTo(e) <= 2800 &&
			(order.request?.targetId === e.id || e.hp < e.maxHp*0.7) &&
			teammates.some(a => a.hp > 0 && dist(a.position,e.position) <= 850) &&
			!turrets.some(t => dist(t.position,e.position) <= 850));
	}
	if (order.defense || order.criticalBase) {
		order.request=order.tpAnchor=order.globalArrival=order.crossMapTrade=order.pitInvitation=undefined;
		order.tpCall=order.activePitContract=false;
	}
	if (order.freeSiege) {
		order.resetAfterWave=false;
		order.crossMapTrade=order.globalArrival=order.tpAnchor=order.pitInvitation=undefined;
		if (order.request?.intent!=='PUSH_TOWER') order.request=undefined;
	}
	if (order.defense || order.criticalBase) order.majorStage=undefined;
	if (pushFirst) {
		order.crossMapTrade=order.globalArrival=order.pitInvitation=undefined;
		if (['START_BARON','CONTEST_DRAGON'].includes(order.request?.intent)) order.request=order.tpAnchor=undefined;
	}
	if (upcoming?.burn && !order.defense && !order.criticalBase && !free) {
		order.burnTarget=upcoming.burn;
		order.pitLedger=upcoming.report;
	}
	if (order.majorStage || baronPush && !order.defense) {
		const aligned=req=>req?.rallyPos && order.majorStage && dist(req.rallyPos,order.majorStage)<=1800;
		if (!aligned(order.request) && (order.majorStage || ['START_BARON','CONTEST_DRAGON'].includes(order.request?.intent))) {
			order.request=order.tpAnchor=order.pitInvitation=undefined;
			order.activePitContract=false;
		}
		if (!aligned(order.replyRequest) && (order.majorStage || ['START_BARON','CONTEST_DRAGON'].includes(order.replyRequest?.intent))) order.replyRequest=undefined;
		order.crossMapTrade=order.globalArrival=undefined;
		if (order.majorStage) { order.prepRally=true; order.visionPit=prep===pits[0]?'dragon':'baron'; }
	}
	return order;
};
module.exports.reset = () => { pitVisits.clear(); botThreatUntil=0; previousFocus = previousFocusSeat = gankProposal = gankDeaths = collectedLane = lastCrashLane = crashUntil = crashing = undefined; scoreboard.clear(); prepSpawn=tradeSpawn=dragonSample=baronPair=dragonSide=dragonCount=baronActive=crashPlan=undefined; safety.reset(); destroyedUntil.clear(); health.clear(); scoutedCounter = undefined; };
