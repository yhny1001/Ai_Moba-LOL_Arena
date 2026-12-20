const {max} = Math;
const { lanes, sites } = require('@arena/sdk/map-data');
const fountains = {"blue":{"center":{"x":1620,"y":1620},"radius":560},"red":{"center":{"x":14380,"y":14380},"radius":560}};
const pits = [{"x":11750,"y":3650},{"x":4250,"y":12350}];
const roles = ['top', 'jungle', 'mid', 'bot', 'support'];
const laneOrder = ['top', 'mid', 'bot'];
const gates=['gate-1','gate-2','nexus'];
const safety = require('./lane-safety');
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
const scoreboard=new Map(); let dragonSample,baronPair,dragonSide;
const destroyedUntil = new Map();
const hypot = Math.hypot;
const dist = (a, b) => hypot(a.x - b.x, a.y - b.y);
const health = new Map();
let scoutedCounter;
// intel.enemyCasts 的形状不保证是数组（本引擎实测为按席位的字典/嵌套结构）：
// 直接 (x||[]).some 会在真实 20Hz 里抛 TypeError（tick5542 的 939 次 runtime fault）。
// 统一在这里做形状归一：数组按 seatId/sourceSeat 匹配；字典优先取本席位条目；其余容器只读不抛。
function flashSeen(intel, seatId, tick) {
	const src = intel && intel.enemyCasts;
	if (!src || typeof src !== 'object') return false;
	const isFlash = c => !!c && typeof c === 'object' &&
		(c.spell === 'flash' || c.summonerSpell === 'flash') &&
		typeof c.tick === 'number' && tick - c.tick < 5400;
	const mine = c => isFlash(c) && (c.seatId || c.sourceSeat) === seatId;
	if (Array.isArray(src)) return src.some(mine);
	const own = src[seatId];
	if (Array.isArray(own)) return own.some(isFlash);
	if (own && typeof own === 'object') return isFlash(own);
	for (const v of Object.values(src)) {
		if (Array.isArray(v)) { if (v.some(mine)) return true; }
		else if (mine(v)) return true;
	}
	return false;
}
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
	order.convert = h.hp > h.maxHp*0.50 && (sense.alliedSiegeBuff || order.deathAdvantage >= 2 ||
		role === 'jungle' && h.baronBuffTicksRemaining > 0);
	if (sense.public) {
		order.publicEpics = sense.public.epics;
		// 掉中水晶/抑制器不等于放弃下一史诗坑坐标：baseUnderSiege 只认门牙/主堡被兵线实打，
		// 其余基地压力交给下方 criticalBase/defense 分支（真 nexus 告急才清 preEpic）。
		// P0：打野必须自己生成 preEpicRally（刷新前 60s），否则 base.js 的坑口集结分支永不触发。
		const baseUnderSiege = minions.some(m => m.hp && m.side === foe && m.targetId?.startsWith(side+'-') &&
			/-nexus$|-gate-/.test(m.targetId));
		if (role === 'jungle' && !baseUnderSiege) {
			// 唯一资源真源：只认「下一个真实刷新的 epic」——按 eta 最近选坑，不再无条件把 baron/elder 排前面。
			// 旧排序会在小龙先刷时把我送去 baron_pit（G4 1439/2532 站错坑），也会让已 alive 的节点占用窗口。
			let pick, pickEta = Infinity;
			for (const ep of sense.public.epics) {
				const majorEp = ep.kind === 'baron' || ep.kind === 'elder_dragon';
				const earlyEp = ['voidgrubs','herald','elemental_dragon'].includes(ep.kind);
				if (!majorEp && !earlyEp || ep.status === 'retired' || ep.status === 'alive') continue;
				const at = ep.respawnTick ?? ep.spawnTick ?? ep.nextSpawnTick;
				const eta = at != null ? at - tick : Infinity;
				if (!(eta >= 0 && eta <= 1800)) continue;
				if (!majorEp && tick < 9000) continue;
				if (eta < pickEta) { pick = ep; pickEta = eta; }
			}
			if (pick) {
				const majorEp = pick.kind === 'baron' || pick.kind === 'elder_dragon';
				const pitName = ['baron','herald','voidgrubs'].includes(pick.kind) ? 'baron' : 'dragon';
				const center = pitName === 'baron' ? {x:4250,y:12350} : {x:11750,y:3650};
				const d0 = dist(center, base.center) || 1;
				const stand = majorEp ? 760 : 1000;
				const entry = {x:Math.round(center.x+(base.center.x-center.x)*stand/d0),
					y:Math.round(center.y+(base.center.y-center.y)*stand/d0)};
				// 出发秒改为路径长度/移速反推：lead = 路程tick + 200(T-20到达截止) + 400(ACK/真眼窗)。
				let from = here, walk = 0;
				for (const to of ctx.nav.findPath(here, entry)) { walk += dist(from,to); from = to; }
				const travel = Math.ceil((walk || dist(here,entry))*10/max(1,h.stats.moveSpeed));
				const lead = Math.min(1800, Math.max(majorEp ? 900 : 600, travel + 600));
				const pitWards = (sense.wards || []).filter(w => w.side === side && dist(w.position,center) <= 900);
				order.preEpicEta = pickEta;
				order.preEpicKind = pick.kind;
				order.preEpicPit = pitName;
				order.preEpicCoordinate = center;
				order.preEpicEntry = entry;
				order.preEpicTravelTicks = travel;
				order.preEpicArriveBy = pickEta - 200;
				order.preEpicWards = pitWards.length;
				order.preEpicControlWards = pitWards.filter(w => w.kind === 'control').length;
				order.preEpicVisionReady = majorEp ? order.preEpicWards >= 2 && order.preEpicControlWards >= 1 : order.preEpicWards >= 1;
				if (pickEta <= lead || dist(here,entry) <= 400) order.preEpicRally = entry;
			}
		}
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
	const endBase=openLanes.length>=2 || !closedLanes.length || ['gate-1','gate-2'].some(g=>destroyedUntil.has(foePrefix+g)) || order.deathAdvantage>=2;
	const carry=laneOrder.includes(role);
	const living=[h,...teammates].filter(a=>a.hp);
	const holders=living.filter(a=>a.baronBuffTicksRemaining>0).sort((a,b)=>a.seatId.localeCompare(b.seatId));
	const split = carry && (!order.convert || book.teamfightStyle==='split_1_3_1') && tick >= 14400 && (!sense.alliedSiegeBuff || holders.length>=2) && !(openLane && endBase) &&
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
	if (tick>=12000 && carry && !((baseOpen || order.convert) && dist(here,enemyBase)<3200)) {
		order.laneDuty=tick<24000 && !openLane && !sense.alliedSiegeBuff;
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
		if (claim) { collectedLane=claim; claimUntil=tick+600; }
		else if (owners[collectedLane] || pushed[collectedLane] || tick>=claimUntil) collectedLane=undefined;
		order.farmFirst=tick<24000 && counts[claim]>=3;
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
	if (order.deathAdvantage>=2 && respawnWindow!==Infinity && h.hp>h.maxHp*.45) {
		const waveNear=t=>minions.some(m=>m.hp && m.side===side && dist(m.position,t.position)<1200);
		const objectives=[...structures.filter(t=>t.side===foe && t.hp && waveNear(t) &&
			(t.kind==='nexus' && openLane && ['gate-1','gate-2'].every(k=>destroyedUntil.has(foePrefix+k)) ||
			 t.kind==='inhibitor' && destroyedUntil.has(foePrefix+t.lane+'-inhibitor') || t.tier==='outer')),
			...monsters.filter(m=>m.hp>0 && (m.kind==='baron' && living.filter(a=>dist(a.position,m.position)<2500).length>=3 || m.homeSide===foe))];
		const priority=t=>t.kind==='nexus'?0:t.kind==='inhibitor'?1:t.kind==='baron'?2:t.kind==='turret'?3:4;
		order.conversion=objectives.filter(t=>gapTo(t)*10/h.stats.moveSpeed+t.hp/Math.max(1,living.filter(a=>dist(a.position,t.position)<2200).reduce((v,a)=>v+a.stats.attackDamage/16,0))<respawnWindow)
			.sort((a,b)=>priority(a)-priority(b)||gapTo(a)-gapTo(b))[0];
		if (order.conversion?.lane) lane=order.conversion.lane;
		if (!order.conversion && !visibleEnemies.some(e=>e.hp && gapTo(e)<1800) && h.gold>1200) order.resetAfterWave=true;
	}
	if (!openLane && tick>=9600 && tick<=21600 && !order.convert && role!=='jungle') {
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
	if (!baseOpen && holders.length>=2 && h.baronBuffTicksRemaining>0) {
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
		const leadHighGround=waves.length>=1 && destroyedUntil.has(foePrefix+waves[0]+"-inner");
		if (leadHighGround) {
			baronPair=undefined;
			const sideSplit=book.teamfightStyle==="split_1_3_1" && waves.length>=2 && holders.length>=4 && holders.find(a=>a.seatId[1]==="1" || book.seatDirectives?.[a.seatId]?.comboRole==="side_split_flank")?.seatId===h.seatId;
			lane=sideSplit ? waves[1] : waves[0]; order.split=!!sideSplit; order.collectLane=order.farmFirst=order.baronWait=false; order.baronLane=lane;
		} else 		if (waves.length>=2) {
			const index=holders.findIndex(a=>a.seatId===h.seatId)%2;
			if (!baronPair?.every(l=>l in times)) baronPair=waves.slice(0,2);
			lane=baronPair[index]; order.split=true; order.collectLane=order.farmFirst=false;
			order.baronWait=times[baronPair[1-index]]>times[lane]+30;
			order.baronLane=lane;
		}
	} else baronPair=undefined;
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
	const siteId = foePrefix+stage, road = lanes[lane];
	order.anchor = sites[siteId] || road[Math.floor(road.length/2)];
	order.structure = structures.find(u => u.id === siteId && u.hp > 0);
	// 敌方男爵死亡也会命中旧的 dead-epic 析取（G1 22/29/36/51m），把 pushLane/siege 送给对面增益窗。
	// 只认我方真实持有增益或人数优势。
	const majorConvert = h.baronBuffTicksRemaining > 0 || sense.alliedSiegeBuff || order.deathAdvantage >= 2;
	order.pushLane = baseOpen || tick >= 16800 || destroyedUntil.has(foePrefix+lane+'-inner') || majorConvert;
	order.siege = order.pushLane && dist(here,order.anchor) < (baseOpen || majorConvert ? 3400 : 2200);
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
	if (tick >= 9600 && !(order.structure?.kind === 'nexus' && dist(here,order.anchor) < 1050)) {
		// 高地判定改用结构距离：抑制器/水晶/门牙距泉心常约 3000，旧的 2600/1800 半径漏判单人压高地。
		const highland = structures.filter(s => s.side === side && s.hp > 0 &&
			(s.kind !== 'turret' || s.tier === 'inhibitor' || s.tier === 'nexus'));
		const atHighland = e => highland.some(s => dist(e.position,s.position) <= max(950,(e.attackRange || 0)+300));
		const invaders = visibleEnemies.filter(e => e.hp > 0 && (fromHome(e.position) <= 2600 || atHighland(e)));
		const baseMinions = minions.filter(m => m.side === foe && m.hp > 0 &&
			(m.kind === 'super' && fromHome(m.position) <= 3000 ||
				m.targetId?.startsWith(side+'-') &&
					(m.targetId.endsWith('-crystal') || m.targetId.endsWith('-inhibitor') || m.targetId.includes('-gate-') || m.targetId.endsWith('-nexus')) ||
				fromHome(m.position) <= 2200));
		const homeGatesUp = structures.some(u => u.side === side && u.tier === "nexus" && u.hp > u.maxHp * 0.25);
		const nexusExposed = baseMinions.some(m => m.targetId?.endsWith("-nexus")) || !homeGatesUp && baseMinions.length >= 2;
		const closeBook = require('@arena/sdk/closing-core').inspect(ctx) || {};
		const rawCritical = invaders.some(e => fromHome(e.position) <= 1800) || invaders.length >= 3 || nexusExposed && invaders.length >= 1;
		const engaged = baseMinions.find(m => m.targetId===h.id);
		const hitsBase = m => m.targetId?.startsWith(side+'-') && (m.targetId.endsWith('-crystal') || m.targetId.endsWith('-inhibitor') || m.targetId.includes('-gate-') || m.targetId.endsWith('-nexus'));
		const sieger = baseMinions.filter(m => (m.kind === 'super' || m.kind === 'siege') && hitsBase(m))
			.sort((a,b) => Number(b.targetId.endsWith('-nexus'))-Number(a.targetId.endsWith('-nexus')) || gapTo(a)-gapTo(b))[0];
		// 收官优先：零威胁免费拆塔窗 / 我方 3+ 人已上敌方破口高地时，压制回防，不写 criticalBase。
		const finishing = closeBook.zeroThreatTicks > 0 && closeBook.onEnemyHighGround ||
			baseOpen && invaders.length === 0 && (1 + teammates.filter(a => a.hp > 0 && dist(a.position,enemyBase) <= 4500).length) >= 3;
		const criticalBase = rawCritical && !finishing;
		order.criticalBase = criticalBase;
		const threat = sieger || invaders[0] || baseMinions.find(m => m.targetId===side+'-nexus') || engaged || baseMinions[0];
		if (threat) {
			const defRank = (p, sid) => { const d = fromHome(p); return d > 4200 && sid[1] === "4" ? d + 3500 : d; };
			const myDefRank = defRank(here, h.seatId);
			const closer = teammates.filter(a => a.hp > 0 && (defRank(a.position, a.seatId) < myDefRank || defRank(a.position, a.seatId) === myDefRank && a.seatId < h.seatId));
			const superCount = baseMinions.filter(m => m.kind === "super").length;
			const highGroundEndPush = baseOpen && homeGatesUp && invaders.length === 0 && dist(here, enemyBase) <= 4500 && (1 + teammates.filter(a => a.hp > 0 && dist(a.position, enemyBase) <= 4500).length) >= 3;
			// 门牙健在/只有兵线时最多派最近 1-3 人清线，绝不 needed=5 把全队从终结节奏里抽回。
			const needed = finishing || highGroundEndPush ? 0 :
				invaders.length > 0 ? Math.min(3, Math.max(2, invaders.length + 1)) : (nexusExposed || superCount >= 2 ? 2 : 1);
			if (!finishing && (closer.length < needed || engaged)) order.defense = threat;
			if (order.defense && invaders.length>1 && h.hp>h.maxHp*.5 && !invaders.some(e=>gapTo(e)<900)) {
				const mobile=living.filter(a=>a.stats.moveSpeed>=h.stats.moveSpeed && a.stats.attackRange>=350)
					.sort((a,b)=>b.stats.moveSpeed-a.stats.moveSpeed || a.seatId.localeCompare(b.seatId))[0];
				const reinforcement=minions.filter(m=>m.hp && m.side===foe && fromHome(m.position)>2300 &&
					fromHome(m.position)<4600 && !invaders.some(e=>dist(e.position,m.position)<1100)).sort((a,b)=>gapTo(a)-gapTo(b))[0];
				if (mobile?.seatId===h.seatId && reinforcement && gapTo(reinforcement)<1850) order.defense=order.cutWave=reinforcement;
			}
		}
	}
	// 只有真正 nexus 级告急才让位：单人带线/普通兵线压塔不再抹掉同坑名+ETA 与坑侧眼任务（队内约定 R2）。
	if (order.criticalBase || order.defense?.targetId?.endsWith('-nexus')) { order.preEpicRally = undefined; order.preEpicEta = undefined; order.visionPit = undefined; }
	const weak = book.weakSide === lane || directive.laningPosture === 'safe_farm' || directive.laningPosture === 'freeze_near_tower';
	const fog = weak && Object.values(sense.lastSeenEnemies).some(r => r.elapsedTicks < 100);
	const depth = tick < 600 || fog ? 0.365 : 0.5;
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
	const c = ctx.comms.activeContract;
	const board = ctx.comms.board || [];
	const activeCount = ctx.comms.activeContracts?.length || (c ? 1 : 0);
	order.boardDanger = activeCount >= 0 && board.some(m => m.operation.kind === 'PING' && (m.operation.pingKind === 'DANGER' || m.operation.pingKind === 'RETREAT') &&
		ctx.tick - m.tick <= 80 && (!m.operation.pos || dist(here, m.operation.pos) <= 1800));
	if (c?.request.kind === 'PROPOSE') {
		const reply = c.responses.find(r => r.seatId === h.seatId);
		const pitCall = c.request.intent === 'CONTEST_DRAGON' || c.request.intent === 'START_BARON';
		if ((c.status === 'LOCKED_CONTRACT' && (c.initiator === h.seatId || reply?.kind === 'ACK')) ||
				(pitCall && (c.status === 'LOCKED_CONTRACT' || c.status === 'PENDING') &&
					c.request.invitedSeats.includes(h.seatId) && reply?.kind !== 'REJECT')) order.request = c.request;
	}
	const callGap=order.request && dist(here,order.request.rallyPos);
	if (!order.defense && callGap>1800 && (order.farmFirst || order.laneDuty && order.wave.length>=2 && callGap>4500) &&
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
	const invitation=c?.request.kind==='PROPOSE' && (c.initiator===h.seatId || c.request.invitedSeats.includes(h.seatId)) && c.request;
	const remoteCall=invitation && ['CONTEST_DRAGON','GANK','CROSS_MAP_SYNC'].includes(invitation.intent) && invitation;
	const tpSlot=h.summoners.findIndex(s=>s.spell==='teleport' && !s.cooldownTicks);
	const anchorsAt=(p,mode)=>tpSlot<0?[]:safety.macroTactics(ctx).scoreTeleportAnchors(p,mode) || [];
	const remote=remoteCall?.rallyPos || dragon?.position;
	let window=remoteCall?Math.max(40,(c.executeTick??c.openedTick+remoteCall.etaTicks)-tick+60):120;
	if (dragon) {
		if (dragonSample && dragonSample.hp>dragon.hp && tick>dragonSample.tick)
			window=Math.min(600,dragon.hp*(tick-dragonSample.tick)/(dragonSample.hp-dragon.hp));
		if (!dragonSample || tick-dragonSample.tick>=16 || dragon.hp>dragonSample.hp) dragonSample={hp:dragon.hp,tick};
	} else dragonSample=undefined;
	if (remote && dist(here,remote)>3200 && !order.defense) {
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
		if (eta>window || enemies>friends.length+1) {
			const target=[...turrets.filter(t=>t.tier==='outer' && minions.some(m=>m.hp && m.side===side && dist(m.position,t.position)<1000)),
				...monsters.filter(m=>m.hp>0 && (['herald','voidgrubs'].includes(m.kind)||m.homeSide===foe))]
				.filter(t=>gapTo(t)<=2400 && dist(t.position,remote)>3200 && !visibleEnemies.some(e=>e.hp && dist(e.position,t.position)<1000))
				.sort((a,b)=>gapTo(a)-gapTo(b))[0];
			if (target) { order.crossMapTrade=target; order.request=undefined; }
		}
	}
	if (role==='jungle' && c?.request.intent==='GANK' && c.request.targetId) {
		const deaths=sense.enemyScoreboard?.find(e => e.seatId===c.request.targetId)?.deaths;
		if (gankProposal!==c.proposalId) { gankProposal=c.proposalId; gankDeaths=deaths; }
		if (deaths>gankDeaths) order.request=undefined;
	}
	safety.lane(ctx,order,sites[side+'-'+lane+'-outer']);
	if (!order.crossMapTrade && invitation && tpSlot>=0) {
		const legal=anchorsAt(invitation.rallyPos,'flank').filter(a=>dist(a.position,invitation.rallyPos)<1500 && (tick>=12000 || a.kind==='turret'));
		if (legal.length) {
			order.longGank=false; order.tpCall=true;
			if (c.status==='LOCKED_CONTRACT') {
				order.request=invitation; order.tpSlot=tpSlot;
				const lasting=legal.filter(a=>a.ticksRemaining==null || a.ticksRemaining>80);
				order.tpAnchor=lasting.find(a=>a.kind==='ward' && a.behindEnemy) || lasting[0];
			}
		}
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
			if (d <= 1050) order.threatened = true;
			if (d > (e.id === previousFocus ? 1420 : 1280)) continue;
			if (dist(e.position,enemyBase) <= (h.lolRules ? fountains[foe].radius / 4 : fountains[foe].radius) && e.hp > Math.max(260,h.maxHp*0.22)) continue;
			const underTower = (order.knownTurrets || turrets).some(t => dist(t.position,e.position) <= 850);
			const dive = order.dive && order.request?.targetId===e.id;
			if (underTower && !dive) continue;
			const score = e.hp + e.shield + d*0.16 - (order.alliesNear >= order.enemiesNear ? (e.bountyGold || 0)*0.4 : 0) - (order.request?.targetId === e.id ? 1000 : 0) - (e.id === previousFocus ? 140 : 0) - (flashSeen(sense.intel, e.seatId, tick) ? 120 : 0);
			if (score < best) { order.focus = e; order.dive = dive; best = score; }
		}
	}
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
		const objFocus = book.objectiveFocus, lvlPlan = book.level1Plan;
		const epicSoon = (sense.public?.epics || []).some(ep => ep.respawnTick !== undefined && ep.respawnTick-tick >= 0 && ep.respawnTick-tick <= 900);
		const remoteCap = (objFocus === 'dragon_soul_first' || objFocus === 'herald_plates_first') && epicSoon ? 1200 : 1600;
		// 首轮清野节奏优先：非 GANK 契约时前 6 分钟（full_clear 战术板到 8 分钟）不被远端交战拉走。
		const firstClearLock = order.request?.intent !== 'GANK' && (tick < 7200 || lvlPlan === 'full_clear_to_strong_side' && tick < 9600);
		let best = Infinity;
		for (const e of visibleEnemies) {
			if (!e.hp || firstClearLock) continue;
			const d = gapTo(e);
			const invited = order.request?.intent === 'GANK' && order.request.targetId === e.id;
			if (d > (invited ? 4200 : remoteCap) || towerShelter(foe,e.position)) continue;
			const allies = teammates.filter(a => a.hp > a.maxHp*0.25 && dist(a.position,e.position) <= 1100);
			const fighting = allies.some(a => dist(a.position,e.position) <= a.stats.attackRange+300 &&
				(a.attackWindupTicks || a.attackCooldownTicks || a.hp < a.maxHp*0.80));
			const localFight = d <= 1600 && (e.hp < e.maxHp*0.45 || fighting);
			if (order.siege && !localFight && !invited) continue;
			const pushed = fromHome(e.position) < dist(e.position,enemyBase);
			if (!invited && !localFight && !(h.level >= 4 && allies.length && (e.hp < e.maxHp*0.55 && fighting ||
				pushed && d <= 1400 && (fighting || allies.some(a => a.hp < a.maxHp*0.40))))) continue;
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
	return order;
};
module.exports.reset = () => { previousFocus = previousFocusSeat = gankProposal = gankDeaths = collectedLane = lastCrashLane = crashUntil = crashing = undefined; scoreboard.clear(); dragonSample=baronPair=dragonSide=undefined; safety.reset(); destroyedUntil.clear(); health.clear(); scoutedCounter = undefined; };
