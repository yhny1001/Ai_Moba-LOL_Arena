const {max, min, ceil, floor, round, hypot} = Math;
const towerSafety = require('@arena/sdk/tower-safety');
const decision = require('@arena/sdk/decision');
let spacingLatch = false, stableFmId, stableFmUntil = 0, standMoveActive = false;
const towerState = towerSafety.state;
const {dist,point,toward,segmentGap,pathTo,stop,exitDistance,hasDamage,rng,towerShot,towerRate,minionRate,heroRadius,aaProjectileSpeed}=towerSafety.geometry;
const attack = (target,intentTag) => ({move:stop(),cast:{slot:'AA',targetUnitId:target.id},intentTag});
const heavyMinion = unit => unit.kind==='siege' || unit.kind==='super';
const incRate = m => towerRate(m)+minionRate(m);
const defaultWindup = period => max(2,min(period-1,round(period*0.25)));
const river={"x":10620,"y":5380};
let supportThreat, recalled=0, roamUntil=0, measW=0, measP=0, curW=0, farmLane, farmLaneUntil=0, empTarget, pulling=[], retreatTicks=0;
exports.publicTurrets = towerSafety.publicTurrets;
exports.towers = towerSafety.towers;
exports.macroTactics = towerSafety.macroTactics;
let lastStand;
exports.reset = () => { towerSafety.reset(); lastStand = undefined; supportThreat = farmLane = empTarget = stableFmId = undefined; recalled = roamUntil = measW = measP = curW = farmLaneUntil = retreatTicks = stableFmUntil = 0; pulling = []; spacingLatch = standMoveActive = false; };
const isRealSkillshot = s => !(s.geometry && s.geometry.shape === 'line' && (s.geometry.width || 0) <= 18);
exports.isRealSkillshot = isRealSkillshot;
exports.dodgeLane=(ctx,o,threatens)=>{
	const h=ctx.self, here=h.position;
	if (!o.lanePhase || o.atShop || o.defense || o.epic || h.attackWindupTicks || h.rootedTicks || h.castLockTicksRemaining) return;
	const shots=ctx.sense.activeSkillshots.filter(isRealSkillshot), shot=shots.find(s=>threatens(s,o.side,here,10));
	if (!shot) return;
	const g=shot.geometry, v=g.direction && (shot.velocity.x || shot.velocity.y ? shot.velocity : g.direction);
	const step=min(280,h.stats.moveSpeed), back=o.retreat || o.fountain;
	let safe, fallback;
	if (v) {
		const dx=-v.y, dy=v.x, len=hypot(dx,dy);
		if (!len) return;
		for (const sign of [1,-1]) {
			const p=point(here.x+sign*step*dx/len,here.y+sign*step*dy/len);
			if (!ctx.nav.isWalkable(p) || !o.safeLanding(p) || shots.some(s=>threatens(s,o.side,p,10))) continue;
			if (!fallback || dist(p,o.fountain)<dist(fallback,o.fountain)) fallback=p;
			if (o.enemies.some(e=>dist(p,e.position)<min(dist(here,e.position),rng(e)+50))) continue;
			if (!safe || dist(p,o.fountain)<dist(safe,o.fountain)) safe=p;
		}
	} else {
		const center=g.center || here;
		let dx=here.x-center.x, dy=here.y-center.y;
		if (hypot(dx,dy)<1 && back) { dx=back.x-here.x; dy=back.y-here.y; }
		const baseAngle=(dx || dy) ? Math.atan2(dy,dx) : 0;
		const needStep=max(step,min(420,(g.radius || 220)+75-dist(here,center)));
		for (const deg of [0,45,-45,90,-90,135,-135,180]) {
			const a=baseAngle+deg*Math.PI/180;
			const p=point(here.x+Math.cos(a)*needStep,here.y+Math.sin(a)*needStep);
			if (!ctx.nav.isWalkable(p) || !o.safeLanding(p) || shots.some(s=>threatens(s,o.side,p,10))) continue;
			if (!fallback || dist(p,o.fountain)<dist(fallback,o.fountain)) fallback=p;
			if (o.enemies.some(e=>dist(p,e.position)<min(dist(here,e.position),rng(e)+50))) continue;
			if (!safe || dist(p,o.fountain)<dist(safe,o.fountain)) safe=p;
		}
	}
	const dest=safe || fallback;
	if (dest) {
		o.laneDisengage=true;
		return {move:pathTo(dest),intentTag:'躲避技能'};
	}
};
const epic = m => ['voidgrubs','herald','baron','elder_dragon','elemental_dragon'].includes(m.kind);
exports.lane = (ctx,o,outer) => {
	const {self:h,sense,tick}=ctx, here=h.position;
	o.lanePhase = tick<16800 && o.role!=='jungle';
	if (!o.lanePhase) { o.waveToCollect = false; o.holdWave = false; o.pitInvitation = undefined; return; }
	const lane = o.lane;
	const wave = o.wave;
	const adc=o.role==='support' && ctx.allies.find(a=>a.seatId[1]==='4');
	if (o.directive?.laningPosture==='freeze_near_tower' && o.clash &&
			wave.filter(m=>m.kind==='ranged' && dist(m.position,o.clash)<=800).length>=3) {
		o.freeze=sense.structures.find(t=>t.side===o.side && t.kind==='turret' && t.hp && t.lane===lane &&
			dist(t.position,o.clash)>=950 && dist(t.position,o.clash)<=1250);
	}
	if (o.waveState==='FAST_CRASH' && o.ownWaveCount>=3 && o.ownWaveCount<15 &&
			o.waveAdvantage>0 && o.waveAdvantage<=3 && o.clash && dist(o.clash,o.fountain)<dist(o.clash,o.anchor) &&
			h.hp>=h.maxHp*.62 && h.gold<1300) o.waveState='SLOW_PUSH';
	if (o.ownWaveCount>=15 && o.waveAdvantage>0) o.waveState='FAST_CRASH';
	if (adc) {
		const going=tick<roamUntil;
		if (adc.recallTicksRemaining) recalled=tick+adc.recallTicksRemaining+120;
		o.supportRoamSafe=adc.hp>0 && !o.defense && !o.levelRace &&
			(going || o.waveCrashed || adc.recallTicksRemaining || tick<recalled && dist(adc.position,o.fountain)<=o.shopRadius ||
				sense.structures.some(t=>t.hp && t.id===o.side+'-bot-outer' && dist(t.position,adc.position)<=800)) &&
			!sense.visibleEnemies.some(e=>e.hp && dist(e.position,adc.position)<=(going?1200:1500));
		if (going && !o.supportRoamSafe) roamUntil=tick;
	}
	const pressure = outer && wave.filter(m => dist(m.position,outer)<=1100).length || 0;
	const front = o.front?.lane===lane ? o.front.position : undefined;
	const collectRad = max(1550, (h.stats.attackRange || 175) + 300);
	o.waveToCollect = wave.filter(m => dist(m.position,here)<=collectRad || front && dist(front,m.position)<=collectRad ||
		outer && dist(m.position,outer)<=1100).length>=2;
	const c = ctx.comms.activeContract, req = c?.request;
	const weakest = sense.monsters.reduce((a,m) => m.kind==='voidgrubs' && m.hp>0 &&
		(!a || m.hp<a.hp || m.hp===a.hp && m.id<a.id) ? m : a,undefined);
	const named = req?.targetId && sense.monsters.find(m => m.id===req.targetId && epic(m));
	const boss = named ? (named.kind==='voidgrubs' ? weakest : named) :
		req?.intent==='START_BARON' && weakest || req && sense.monsters.find(m => epic(m) && m.hp>0 &&
			(req.intent==='CONTEST_DRAGON' ? m.kind.endsWith('dragon') : req.intent==='START_BARON' && ['baron','herald'].includes(m.kind)));
	const invited = o.request && c?.status==='LOCKED_CONTRACT' && req.invitedSeats.includes(h.seatId);
	const nearbyGrub = weakest && ['top','mid','support'].includes(o.role) && dist(here,weakest.position)<=1800 &&
		!(o.waveToCollect && weakest.hp>=weakest.maxHp*0.95);
	const help = boss || nearbyGrub && weakest;
	const contested=radius=>help && sense.visibleEnemies.some(e=>e.hp && dist(e.position,help.position)<=radius);
	const earlyWaveLock = o.role!=='support' && (o.waveToCollect || o.waveState==='BOUNCE_IN') &&
		!(help && dist(here,help.position)<=1650 && help.hp<help.maxHp*0.65 && contested(850));
	const inContest=contested(1300);
	const pushed=o.waveCrashed && !o.waveToCollect;
	const prio=o.role==='support' || pushed || invited && !wave.length || help && dist(here,help.position)<=1750 && (inContest || help.hp<help.maxHp*0.85);
	o.pitInvitation = pressure<3 && !earlyWaveLock && prio && help?.hp>0 && (invited || nearbyGrub) &&
		(ctx.allies.some(a => a.seatId[1]==='2' && a.hp>0 && dist(a.position,help.position)<=1800) ||
			nearbyGrub && weakest.hp < weakest.maxHp && contested(700)) ? help.id : undefined;
	o.longGank = req?.intent==='GANK' && o.role==='bot' && (dist(here,req.rallyPos)>1800 ||
		o.clash && dist(o.clash,req.rallyPos)>1800);
	if (adc && !o.supportRoamSafe && req?.intent==='GANK' && dist(req.rallyPos,adc.position)>1800) o.longGank=true;
	if (o.longGank || (boss || ['START_BARON','CONTEST_DRAGON','CONTEST_HERALD'].includes(req?.intent)) && !o.pitInvitation)
		o.request = undefined;
	if (adc?.hp && pressure<3 && wave.length) {
		const front = o.clash || wave[0].position, gap = dist(adc.position,front);
		const closing = (front.x-adc.position.x)*adc.velocity.x+(front.y-adc.position.y)*adc.velocity.y;
		const dAdc = dist(here,adc.position);
		const stranded = gap<=1250 && dAdc>1250 && dist(here,o.fountain)>dist(adc.position,o.fountain)+450 &&
			sense.visibleEnemies.some(e => e.hp>0 && dist(e.position,adc.position)<dAdc && dist(e.position,here)<dAdc);
		o.holdWave = !stranded && (gap<=1250 || gap<=3200 && closing>=0);
		o.yieldLastHit = gap<=1250;
	}
};
function canShoveBlocker(o,m,d,range) {
	return d<=range+200 && dist(m.position,o.front.position)<=850;
}
exports.canShoveBlocker=canShoveBlocker;
function knownHp(m,arrival,fallback,hp=m.hp) {
	if (!m.alliedHits?.length) return fallback;
	for (const hit of m.alliedHits) if (hit.delay<arrival) hp-=hit.damage;
	return arrival<=21 ? hp : min(fallback,hp);
}
function scheduledWindow(m,auto,fallback) {
	const hits=m.alliedHits;
	if (!hits || hits.length<2 || m.hp-hits.reduce((sum,hit)=>sum+hit.damage,0)>auto) return fallback;
	let hp=m.hp;
	for (const hit of hits.slice().sort((a,b)=>a.delay-b.delay)) {
		hp-=hit.damage;
		if (hp<=auto) return hit.delay;
	}
	return fallback;
}
function healthWindow(m,early,late,hp,auto) {
	const twrRate=towerRate(m), minRate=minionRate(m), incoming=twrRate+minRate;
	const hasNext=m.nextHitDamage>0 && Number.isFinite(m.nextHitTicks) && m.nextHitTicks>=0;
	const before=t=>hasNext && m.nextHitTicks<t;
	const elapsed=t=>max(0,t-1-m.nextHitTicks);
	const turretFirst=auto && twrRate>0 && m.nextHitDamage>=towerShot(m);
	function afterHit(t,rate,window) {
		if (!before(t)) return hp;
		const rem=elapsed(window), tower=turretFirst ? floor(rem/20)*towerShot(m) : twrRate*rem;
		return hp-(m.nextHitDamage+tower+rate*rem);
	}
	const hpHigh=knownHp(m,early,hasNext ? afterHit(early,0,auto ? early : late) : hp-incoming*late,hp);
	const rate=max(0,minRate-(auto && minRate>=5 ? 0 : 0.5));
	const hpLow=knownHp(m,late,hasNext ? afterHit(auto ? late : early,rate,late) : hpHigh,hp);
	const focused=minRate>=1.8 || m.alliedHits?.length>=2;
	const hpEst=auto && focused ? (m.alliedHits?.length && late<=21 ? hpLow : hpHigh-(hpHigh-hpLow)*0.8) : hpHigh;
	return {twrRate,minRate,incoming,hasNext,hpHigh,hpLow,hpEst};
}
function autoForecast(h,m,gap,period,windup) {
	const range=h.stats.attackRange, melee=range<400;
	const estWindup=windup || defaultWindup(period);
	const minWindup=windup || max(1,floor(period*0.16));
	const travel=max(0,ceil((gap-range-27)/max(1,h.stats.moveSpeed/10)));
	const flight=melee ? 0 : max(0,ceil((min(gap,range+27)-27)/aaProjectileSpeed)-1);
	const delayBase=max(1,travel+1,h.attackCooldownTicks || 0)+flight;
	const impactHigh=delayBase+minWindup;
	const impactLow=delayBase+estWindup;
	return {travel,flight,impactHigh,impactLow,...healthWindow(m,impactHigh,impactLow,m.hp,true)};
}
exports.autoForecast=autoForecast;
exports.laneAction = (ctx,o) => {
	const h=ctx.self, here=h.position, sense=ctx.sense, est=ctx.math.estimateDamage, focus=o.focus, holdWave=o.holdWave, foes=o.enemies, lanePhase=o.lanePhase, waveAdv=o.waveAdvantage, aggro=o.minionAggro;
	const gapTo = unit => dist(here,unit.position);
	const windupTicks=h.attackWindupTicks, health=h.hp/h.maxHp, speed=h.stats.moveSpeed/10;
	const matched=o.alliesNear>=o.enemiesNear, support=o.role==='support';
	const bouncing=o.waveState==='BOUNCE_IN', crashing=o.waveState==='FAST_CRASH';
	const lastHitOnly=o.freeze || o.waveState==='SLOW_PUSH';
	const inThreatRange=pad=>foes.some(e=>gapTo(e)<=rng(e)+pad);
	const enemyClose=distance=>foes.some(e=>gapTo(e)<distance);
	const passable=p=>ctx.nav.isWalkable(p) && o.safeLanding(p);
	const firstLeg=p=>ctx.nav.findPath(here,p)[0];
	const advanceAlong=leg=>toward(here,leg,min(speed,dist(here,leg)));
	const nextStep=p=>advanceAlong(firstLeg(p) || p);
	const setFarmTarget=m=>{o.target=m; o.holdForFarm=true;};
	const farmAttack=(m,tag)=>{setFarmTarget(m); return attack(m,tag);};
	if (!h.hp || o.nearFountain || o.defense || o.epic || o.pitInvitation || h.recallTicksRemaining) return;
	if (support && o.supportRoamSafe && !o.request && !o.focus && !o.threatened && lanePhase) {
		const mid=ctx.allies.find(a=>a.seatId[1]==='3' && a.hp);
		const going=ctx.tick<roamUntil;
		if (mid && dist(mid.position,o.fountain)>2000 && gapTo(mid)>(going?850:1400) && (going || ctx.tick>=roamUntil+100)) {
			if (!going) roamUntil=ctx.tick+180;
			return {move:pathTo(dist(here,river)>500 && gapTo(mid)>dist(river,mid.position) ? river : mid.position),intentTag:'游走支援中路'};
		}
		if (going) roamUntil=ctx.tick;
	}
	const trailingBot = o.role==='bot' && ctx.allies.some(a => (a.seatId[1]==='1' || a.seatId[1]==='3') && a.level>=h.level+2 ||
		a.seatId[1]==='5' && a.level>h.level);
	const range=h.stats.attackRange;
	const woundedMelee=range<350 && health<0.72;
	const pursuing=woundedMelee && aggro>=2;
	if (pursuing) pulling=sense.minions.filter(m=>m.hp && m.side!==o.side && m.targetId===h.id).map(m=>m.id);
	if (!woundedMelee) pulling=[];
	const pack=pulling.length ? sense.minions.filter(m=>m.hp && pulling.includes(m.id) &&
		(!m.targetId || m.targetId===h.id)) : [];
	if (!pack.length) pulling=[];
	const breakAggro=pursuing || pack.length>=2;
	const duoLeadAdc=holdWave && !o.request && o.alliesNear>o.enemiesNear && health>=0.55
		? ctx.allies.find(a=>a.hp>=a.maxHp*0.50 && a.seatId[1]==='4' && gapTo(a)<=1350 &&
				dist(a.position,o.fountain)>2000 && dist(a.position,o.fountain)>dist(here,o.fountain)+450) : undefined;
	const fedFoe=e=>{
		const row=sense.enemyScoreboard?.find(r=>r.seatId===e.seatId);
		const kd=row ? (row.kills || 0)-(row.deaths || 0) : 0;
		return (e.level || 1)>=h.level+2 || ((e.level || 1)>=h.level+1 && kd>=2) || kd>=4;
	};
	const fedNear=o.enemiesNear>=o.alliesNear && foes.some(e=>fedFoe(e) && gapTo(e)<=max(1150,rng(e)+350));
	const lanePad=(holdWave ? (duoLeadAdc ? 55 : 140) : (health<0.45 ? 85 : 55)) + (fedNear ? 110 : 0);
	o.farmThreatPad=lanePad;
	const siegeTurret = o.structure?.kind==='turret' || !o.structure && breakAggro &&
		o.knownTurrets.some(t => t.position.x===o.anchor.x && t.position.y===o.anchor.y && !o.safeCover(t));
	const uncoveredPush = o.siege && siegeTurret && !o.structureCover &&
		!o.baseOpen && (o.wave.some(m => gapTo(m)<=range+180 || breakAggro && m.targetId===h.id) ||
			foes.some(e => gapTo(e)<=rng(e)+lanePad &&
				o.wave.some(m => dist(e.position,m.position)<=rng(e))));
	const inBaseSiege = p => o.baseOpen && !trailingBot && dist(p,o.anchor)<2400;
	const catchUp = !lanePhase && (o.role==='top' || o.role==='mid' || o.role==='bot') &&
		(!(o.siege && !uncoveredPush && (o.structure?.kind!=='turret' || o.structureCover) && dist(here,o.anchor)<1200) ||
			o.wave.some(m=>gapTo(m)<=range+120 && m.hp<=est('AA',m.id)*1.6)) && !inBaseSiege(here) &&
		!o.pushContractTarget &&
		!(o.request && (['CONTEST_DRAGON','START_BARON'].includes(o.request.intent) && (o.waveCrashed || !o.waveToCollect) ||
			(o.request.intent!=='PUSH_TOWER' || !o.request.targetId && !uncoveredPush) && dist(here,o.request.rallyPos)<1800 &&
			(o.request.intent!=='GANK' || o.request.targetId===focus?.id || o.request.targetId===o.reinforce?.id ||
				!sense.visibleEnemies.some(e => e.hp && e.id===o.request.targetId)))) &&
		!foes.some(e => gapTo(e)<range+350 &&
			ctx.allies.some(a => a.hp && dist(a.position,e.position)<a.stats.attackRange+220));
	if (!lanePhase && !catchUp) return;
	const melee=range<400, back=o.retreat || o.fountain;
	const execute = focus && (focus.hp<focus.maxHp*(gapTo(focus)<=320 ? 0.36 : 0.30) || focus.hp<=h.stats.attackDamage*3) &&
		gapTo(focus)<=range+220 && matched;
	if (execute) return;
	const safeFromTower = o.safeFarm;
	let wave=o.wave;
	if (o.freeze) {
		const keep=wave.filter(m=>m.kind==='ranged').sort((a,b)=>b.hp-a.hp).slice(0,3);
		wave=wave.filter(m=>!keep.includes(m));
		if (!wave.length) {
			o.holdForFarm=true;
			const stand=toward(o.freeze.position,o.clash,1000);
			return {move:dist(here,stand)>150 && passable(stand) && o.safeFarmPath(stand,80) ? pathTo(stand) : stop(),intentTag:'塔前控线'};
		}
	}
	if (catchUp) {
		if (o.front && gapTo(o.front)<=1250 &&
				o.wave.some(m => heavyMinion(m) && safeFromTower(m) && canShoveBlocker(o,m,gapTo(m),range)) &&
				ctx.allies.some(a => a.hp>a.maxHp*0.35 && dist(a.position,o.front.position)<=1100)) return;
		const canFarm = m => {
			const stand=toward(m.position,back,max(125,range-40));
			return o.safeLanding(stand) && (gapTo(m)<=range+27 || !inBaseSiege(stand));
		};
		const reach=o.farmFirst ? Infinity : o.collectLane ? 5000 : o.split || trailingBot ? 2400 : 1600;
		const same=o.wave.filter(m=>gapTo(m)<=reach && !o.coveredWave?.(m) && canFarm(m));
		if (same.length || o.collectLane || o.laneDuty) wave=same;
		else {
			const available=sense.minions.filter(m=>m.hp && m.side!==o.side && gapTo(m)<=(o.split || trailingBot ? 5200 : 3000) &&
				!o.coveredWave?.(m) && canFarm(m));
			if (ctx.tick>=farmLaneUntil || !available.some(m=>m.lane===farmLane)) {
				const nearest=available.reduce((a,b)=>!a || gapTo(b)<gapTo(a) ? b : a,undefined);
				farmLane=nearest?.lane; farmLaneUntil=ctx.tick+60;
			}
			wave=available.filter(m=>m.lane===farmLane);
		}
	}
	const besideFocus=m=>dist(m.position,focus.position)<=700;
	const crowded = focus && wave.filter(besideFocus).length>=(melee ? 3 : 4) && (melee || ctx.tick<12000 && health<0.78);
	const alliedWave = crowded && sense.minions.filter(m => m.hp && m.side===o.side && besideFocus(m)).length;
	o.avoidTrade = crowded && !(alliedWave>=(melee ? 3 : 4) && health>focus.hp/focus.maxHp+0.20 && matched);
	if (o.avoidTrade) o.focus=undefined;
	function dropAggro() {
		const clear=!pursuing && pack.every(m=>gapTo(m)>550);
		if (clear || !pursuing && enemyClose(500)) { pulling=[]; return; }
		const center=pack.reduce((p,m) => ({x:p.x+m.position.x,y:p.y+m.position.y}),{x:0,y:0});
		const away=pack.length && toward({x:center.x/pack.length,y:center.y/pack.length},here,780);
		const safeBack=dist(here,back)>220 ? back : o.fountain;
		const stepBack=toward(here,safeBack,min(420,dist(here,safeBack)));
		const dest=away && dist(away,here)>60 && passable(away) ? away : passable(stepBack) ? stepBack : safeBack;
		o.laneDisengage = o.hold = true;
		return {move:pathTo(dest),intentTag:'脱离兵线仇恨'};
	}
	if (breakAggro && (health<0.38 || support)) return dropAggro();
	const fragile=health<0.30;
	if (fragile && !support && lanePhase) o.avoidTrade=true;
	if (o.role==='jungle' || (support && !holdWave) || fragile && (!lanePhase || support || health<0.15 ||
			inThreatRange(heroRadius))) return;
	if (fragile) wave=wave.filter(m=>gapTo(m)<=range+27);
	wave=wave.filter(safeFromTower);
	if (!wave.length) return breakAggro ? dropAggro() : undefined;
	const shared=holdWave && h.supportQuestCharges>0 && (h.supportQuestGold || 0)<800 && h.inventory.some(i=>i && (i.itemId==='world_atlas' || i.itemId==='runic_compass')) && !h.attackCooldownTicks && !windupTicks &&
		ctx.allies.some(a => a.hp && a.seatId[1]==='4' && gapTo(a)<=1050) &&
		wave.filter(m => gapTo(m)<=range+27 && (m.kind==='siege' || m.kind==='melee' && (m.hp<=m.maxHp*0.20 || h.supportQuestCharges>=2 || o.levelRace)) &&
			m.hp-est('AA',m.id)<=m.maxHp*(melee ? 0.5 : 0.3)).sort((a,b) => Number(b.kind==='siege')-Number(a.kind==='siege') || a.hp-b.hp)[0];
	if (shared && (!o.threatened || matched && !inThreatRange(45))) {
		return farmAttack(shared,shared.kind==='siege' ? '共享炮车赏金' : '共享近战兵赏金');
	}
	const closer=(a,b)=>gapTo(a)<gapTo(b) ? a : b;
	const nearest=wave.reduce(closer);
	const spacingPad=holdWave ? (duoLeadAdc ? 85 : 165) : (health<0.55 ? 115 : 85);
	let blocked=false;
	const distantWave=gapTo(nearest)>(catchUp ? 4800 : 1500);
	if (distantWave && (o.farmFirst || o.waveToCollect && o.safeFarmPath(nearest.position, lanePad)) && !breakAggro && !o.threatened && !windupTicks) {
		const stand=toward(nearest.position,back,max(45,range-35));
		if (passable(stand)) {
			o.holdForFarm=true;
			return {move:pathTo(stand),intentTag:'接线过河'};
		}
	}
	if (distantWave && !catchUp && !holdWave && !breakAggro && health<0.36 && foes.length && !inThreatRange(lanePad)) {
		const leg=firstLeg(nearest.position) || nearest.position;
		if (foes.some(e=>gapTo(e)<=1100 && segmentGap(here,leg,e.position)<rng(e)+spacingPad)) return keepSpacing();
	}
	if (distantWave && (catchUp || !inThreatRange(spacingPad+speed))) return breakAggro ? dropAggro() : undefined;
	const opps=foes.filter(e => dist(e.position,nearest.position)<=1400 || gapTo(e)<=1100);
	const period=max(1,floor(1000/max(1,h.stats.attacksPerThousandTicks)));
	if (windupTicks>0) {
		if (windupTicks>curW) curW=windupTicks;
		if (!measW) { measW=curW; measP=period; }
	} else if (curW) {
		if (measP!==period || curW<measW) { measW=curW; measP=period; }
		curW=0;
	}
	const scaledWindup=measW ? max(1,min(period-1,round(measW*period/(measP || period)))) : 0;
	o.measuredWindup=scaledWindup;
	const estWindup=scaledWindup || defaultWindup(period);
	const ready=h.attackCooldownTicks<=1 && !windupTicks && !(h.castLockTicksRemaining>1) && (h.resourceType!=='ammo' || h.resource>0);
	const manaPool=h.resourceType==='ammo' ? h.mana : (h.resource ?? h.mana);
	const usesMana=!h.resourceType || h.resourceType==='mana' || h.resourceType==='ammo';
	const earlySpend=ctx.tick<14400 && (!usesMana || manaPool>h.maxMana*0.35);
	const pickFarmSpell = s => {
		const st=h.skills[s], sp=ctx.myHeroSpec?.[s];
		const empower=sp?.targeting==='self' && sp.resetsAutoAttack && sp.primitives.find(x=>x.id==='P29');
		const part=empower || sp?.primitives?.find(x => !x.heroesOnly && (x.damage || x.stages) &&
			(['P01','P02','P03','P04','P05','P06','P24'].includes(x.id) || x.id==='P19' && sp.targeting==='point' && !x.followCaster && hasDamage(x.damage)));
		const cost=st?.rank ? (sp?.manaCostByRank?.[st.rank-1] || 0) : 0;
		const selfBlast=sp?.targeting==='self' && sp.primitives.length===1 &&
			(part?.id==='P05' || part?.id==='P04' && !part.range && part.radius>0);
		const ok=h.lolRules && !holdWave && !o.yieldLastHit && part && !sp.passiveOnly && !h.castLockTicksRemaining && sp.targetTeam!=='ally' && (sp.targeting!=='self' || selfBlast || empower && h.attackCooldownTicks>2) &&
			(empower || !sp.primitives.some(x => x.id==='P29')) &&
			!sp.primitives.some(x => x.dashDistance || x.vaultDistance) &&
			!windupTicks && !h.silencedTicks && !h.polymorphedTicks && !h.suppressedTicks &&
			st.rank && !st.charging && !(st.recastUntil>ctx.tick) && !st.cooldownTicks && st.charges!==0 &&
			(cost===0 || h.resourceType==='none' || manaPool-cost>=(usesMana ? h.maxMana*(opps.length ? 0.22 : 0.12) : 0));
		if (!ok) return;
		const nails=s==='Q' && h.championId==='locke', blade=s==='Q' && h.championId==='qiyana';
		const pulses=sp.primitives.length>1 && sp.primitives.every(p=>p.id===part.id && p.damage) ? sp.primitives.length : 1;
		return {s,st,sp,part,selfBlast,empower,nails,blade,pulses};
	};
	const candidates=['Q','W','E'].map(pickFarmSpell).filter(Boolean);
	let finisher, finishArrival=Infinity, finishAim, doubleFinish, clearSlot, clearAim;
	function impactPosition(m,t) {
		const v=m.velocity, speed=hypot(v.x,v.y);
		if (!speed) return m.position;
		const target=m.targetId && sense.minions.find(u=>u.id===m.targetId);
		if (target) t=min(t,max(0,dist(m.position,target.position)-({melee:110,ranged:550,siege:300,super:170}[m.kind]+27))/speed);
		return point(m.position.x+t*v.x,m.position.y+t*v.y);
	}
	let last, urgency=Infinity, rescue, rescueHp=Infinity, spellTarget, spellScore=-Infinity, clearSpell, clearScore=-Infinity, prep, fastHit, twrPrep, soonest, soonestEta=Infinity, nextWindow=Infinity, soonCount=0, holdAuto=false;
	for (const m of wave) {
		const inc=incRate(m);
		if (inc<=0 && !(m.nextHitDamage>0)) continue;
		const a=est('AA',m.id);
		if (wave.length>1 && inc>0 && m.hp<=a+inc*(period+2)) soonCount++;
		if (inc>0 && m.hp<=a+inc*(period+8) || m.nextHitDamage>0 && m.hp-m.nextHitDamage<=a*1.35) holdAuto=true;
	}
	for (const m of wave) {
		const gap=gapTo(m);
		const auto=est('AA',m.id);
		const shot=towerState.flyingAttacks.find(a=>a.targetId===m.id);
		if (shot && m.hp<=auto) continue;
		const {travel,twrRate,minRate,incoming,flight,impactHigh,impactLow,hasNext,hpHigh,hpLow,hpEst}=autoForecast(h,shot ? {...m,hp:m.hp-auto} : m,gap,period,scaledWindup);
		const exposed=travel>0 && opps.some(e=>dist(m.position,e.position)<=rng(e)+85);
		const safeAuto=ready && soonCount<2 && !twrRate && (!incoming && !hasNext && m.hp<=auto && (!exposed || !m.targetId) ||
			!exposed && !travel && hasNext && m.nextHitTicks>=impactLow && m.nextHitDamage<m.hp && m.hp-m.nextHitDamage<=auto && !(m.alliedHits?.length>1));
		for (const fSpell of candidates) {
			const {s:fSlot,st:q,sp:skill,part:qp}=fSpell;
			const castDelay=fSpell.blade ? 0 : qp.castDelayTicks || 0;
			const geometry=qp.stages?.[q.stage || 0]?.geometry;
			const reach=fSpell.blade ? (h.stacks?.element ? 850 : 500)+27 : fSpell.empower ? range+27 : fSpell.selfBlast ? qp.radius : skill.castRangeByRank?.[q.rank-1] || qp.range ||
				geometry?.range || (geometry?.radius || 0)+(geometry?.forwardOffset || 0);
			if (!reach || gap>reach+(skill.targeting==='unit' ? 27 : 0)) continue;
			const incomingLethal=hasNext && hpHigh>auto && m.nextHitDamage>=hpHigh && m.nextHitTicks<impactHigh+period;
			const wantSnipe=!safeAuto && (earlySpend && (!ready || twrRate || exposed || auto<70 && incoming>0) ||
				soonCount>=2 || incomingLethal || hpHigh>auto && hasNext && m.nextHitTicks<=impactHigh+period && hpHigh<=auto*1.9 || !ready && h.attackCooldownTicks>=3 || travel>0 && castDelay<8 || hpLow<=0 && m.hp>0 ||
				m.kind==='siege' && opps.length>0 && castDelay<12 ||
				auto<62 && opps.length>0 && minRate>=2 && castDelay<12 && hpHigh<=auto+32 || auto<60 && minRate>=3 && castDelay<8 && hpHigh<=auto+28 || catchUp);
			const circle=qp.id==='P04' || qp.id==='P19', area=circle || qp.id==='P02' && !qp.blockedByMinions;
			const wantClear=!fSpell.empower && !fSpell.selfBlast && (ctx.tick>=14400 || crashing || earlySpend && area && (exposed || !ready) && wave.length>=3) &&
				wave.length>=2 && !bouncing && m.hp>auto*1.5 && castDelay<12;
			if (wantSnipe || wantClear) {
				const mover=skill.primitives.find(p=>p.id==='P27' && p.command.kind==='move');
				const spellOrigin=mover && sense.companions?.find(c=>c.owner===h.seatId && c.kind===mover.companionKind)?.position || here;
				const shotDistance=dist(spellOrigin,m.position), edge=shotDistance-27-(qp.width || 0)/2;
				const arrival=fSpell.nails ? 2 : (fSpell.empower ? 2+estWindup+flight : 1)+castDelay+(qp.detonationTicks || 0)+(qp.projectileSpeed && !fSpell.blade ? floor(max(0,edge)/qp.projectileSpeed) : 0);
				const early=fSpell.selfBlast && qp.detonationTicks===1 ? arrival-1 : arrival;
				const hpAtCast=m.hp-(shot && shot.pendingAttackImpactTick<=ctx.tick+arrival ? auto : 0);
				const {hpHigh:qHigh,hpLow:qLow}=healthWindow(m,early,arrival,hpAtCast,false);
				let qDmg=(fSpell.empower ? auto : 0)+est(fSlot,m.id)/fSpell.pulses*(qp.id==='P05' && gap<qp.innerRadius ? qp.innerDamageBps/10000 : 1);
				if (qLow<=0 || qDmg<=0) continue;
				let aim=circle ? impactPosition(m,arrival) : m.position, paired=false;
				if (circle && !fSpell.selfBlast) {
					const radius=qp.radius+27;
					if (qHigh<=qDmg && soonCount>=2) {
						const twin=wave.find(n=>{
							if (n===m || dist(aim,impactPosition(n,arrival))>=radius*2-4) return false;
							const hp=knownHp(n,arrival,n.hp-incRate(n)*(arrival-1));
							return hp>0 && hp<=qDmg;
						});
						if (twin) {
							const pos=impactPosition(twin,arrival), center=point((aim.x+pos.x)/2,(aim.y+pos.y)/2);
							if (dist(here,center)<=reach) { aim=center; paired=true; }
						}
					}
					if (h.championId==='karthus' && fSlot==='Q' && !paired && qHigh>qDmg && qHigh<=2*qDmg &&
							!sense.minions.some(n=>n!==m && n.side!==o.side && dist(impactPosition(n,arrival),aim)<=radius) &&
							!opps.some(e=>dist(e.position,aim)<=qp.radius+43) &&
							!sense.monsters.some(n=>n.hp && dist(n.position,aim)<=qp.radius+100) &&
							!sense.companions?.some(n=>n.side!==o.side && dist(n.position,aim)<=qp.radius+100) &&
							!sense.wards.some(n=>n.side!==o.side && dist(n.position,aim)<=qp.radius+36)) qDmg*=2;
				}
				if (dist(here,aim)>reach+(skill.targeting==='unit' ? 27 : 0)) continue;
				const heroBlocked=qp.id==='P01' && opps.some(e=>dist(spellOrigin,e.position)+35<shotDistance &&
					segmentGap(spellOrigin,m.position,e.position)<=(qp.width || 60)/2+heroRadius) ||
					skill.targeting==='unit' && opps.some(e=>gapTo(e)<=320 && gapTo(e)+45<gap &&
						e.observedCasts?.some(c=>ctx.tick-c.tick<=30));
				const unblocked=!heroBlocked && (!qp.blockedByMinions || gap<=32+qp.width/2 ||
					!ctx.math.isBlockedByMinion(spellOrigin,toward(spellOrigin,m.position,max(0,edge-6)),qp.width));
				let lethal=qHigh<=qDmg, impact=arrival;
				const count=fSpell.nails ? 3 : min(4,qp.pulseIntervalTicks ? ceil(qp.durationTicks/qp.pulseIntervalTicks) : fSpell.pulses);
				for (let i=1; !lethal && i<count && !m.velocity.x && !m.velocity.y; i++) {
					impact+=fSpell.nails ? 3 : qp.pulseIntervalTicks || skill.primitives[i].castDelayTicks;
					const hp=knownHp(m,impact,hpAtCast-incoming*(impact-1))-qDmg*i;
					if (hp<=0) break;
					lethal=hp<=qDmg;
				}
				if (wantSnipe && lethal && unblocked) {
					const s=(heavyMinion(m) ? 10000 : 0)+(paired ? 900 : 0)+(hpHigh>auto || travel>0 ? 400 : 0)-qHigh-impact;
					if (spellTarget===m ? paired && !doubleFinish || paired===doubleFinish && impact<finishArrival : s>spellScore) {
						spellTarget=m; spellScore=s; finisher=fSpell; finishArrival=impact; finishAim=aim; doubleFinish=paired;
					}
				} else if (wantClear && unblocked && (lethal || m.hp-qDmg*count>max(18,incoming*(period+6)))) {
					const cluster=wave.filter(n => dist(n.position,aim)<=(qp.radius || 225)+27).length;
					if (qDmg*count*(area ? cluster : 1)<auto*0.75) continue;
					const s=cluster*1000+(heavyMinion(m) ? 500 : 0)+m.hp*0.1;
					if (s>clearScore) { clearSpell=m; clearScore=s; clearSlot=fSlot; clearAim=aim; }
				}
			}
		}
		if (hpLow<=0) {
			if (!travel && m.hp<=auto && (!hasNext || m.nextHitTicks>=max(2,estWindup+flight-2) || m.hp>m.nextHitDamage) && m.hp<rescueHp) {
				rescue=m; rescueHp=m.hp;
			}
			continue;
		}
		if (hpEst<=auto) {
			const score=(ready && travel ? period : 0)+travel+min(hpHigh,hpEst)/max(1,incoming)-(m.kind==='siege' ? period : 0);
			if (score<urgency) { last=m; urgency=score; }
		} else {
			const effRate=incoming>0 ? max(0.5,incoming-(hasNext ? 0.5 : 0)) : 0;
			const eta=hasNext && m.hp-m.nextHitDamage<=auto ? m.nextHitTicks :
				scheduledWindow(m,auto,effRate>0 ? impactHigh+(hpEst-auto)/effRate : 999+m.hp/100);
			if (effRate>0 || hasNext) nextWindow=min(nextWindow,max(0,eta-impactHigh));
			if (eta<soonestEta) { soonest=m; soonestEta=eta; }
			if (!travel && twrRate>0 && hasNext && m.nextHitDamage>=towerShot(m) &&
					m.hp>m.nextHitDamage+auto && m.hp<=m.nextHitDamage+2*auto &&
					impactLow+period<=m.nextHitTicks+20 && !twrPrep) twrPrep=m;
			if (!travel && hpHigh>2.6*auto+incoming*(period+8) && (!prep || hpHigh>prep.hp)) prep=m;
			if ((catchUp || !holdWave && (o.levelRace || crashing)) && !travel && hpHigh>auto+max(15,incoming*(period+4)) && (!fastHit || heavyMinion(m) && !heavyMinion(fastHit) || hpHigh>fastHit.hp)) fastHit=m;
		}
	}
	if (empTarget) {
		const pick=wave.find(m=>m.id===empTarget.id);
		if (!pick || ctx.tick>empTarget.until) empTarget=undefined;
		else if (ready && gapTo(pick)<=range+27) last=pick;
	}
	function farmSpell(target,slot,selfCast,aim) {
		setFarmTarget(target);
		const cast=selfCast ? {slot} : {slot,targetUnitId:target.id,targetPos:aim};
		return {move:stop(),cast,intentTag:'技能补刀'};
	}
	function castFinisher() {
		if (finisher.empower) empTarget={id:spellTarget.id,until:ctx.tick+4};
		return farmSpell(spellTarget,finisher.s,finisher.selfBlast || finisher.empower,finishAim);
	}
	if (!last && rescue) last=rescue;
	const canLh=last && !o.yieldLastHit && gapTo(last)<=range+27 && ready;
	const imm=!support && !o.yieldLastHit && (last || soonest && soonestEta<=period+estWindup+12);
	if (imm) o.holdForFarm=true;
	o.finishBeforeRetreat=!support && health>=0.38 && (canLh || soonestEta<=10 ||
		windupTicks && wave.some(m=>m.id===towerState.pendingAa));
	if (breakAggro && !o.finishBeforeRetreat) return dropAggro();
	if (ctx.tick < stableFmUntil - 60) { stableFmId = undefined; stableFmUntil = 0; standMoveActive = false; }
	const heldFm = !last && stableFmId && ctx.tick < stableFmUntil && wave.find(m => m.id === stableFmId);
	const fm = last || heldFm || soonest || nearest;
	if (fm.id !== stableFmId || ctx.tick >= stableFmUntil) {
		stableFmId = fm.id;
		stableFmUntil = ctx.tick + max(6, min(10, period));
	}
	const frontTanks=o.front && dist(o.front.position,fm.position)<=520;
	const waveThreat=opps.some(e => gapTo(e)<=rng(e)+lanePad) || health<0.45;
	const kiteWave=!last && !o.finishBeforeRetreat && !frontTanks && (melee ? aggro>=3 && health<0.78 : aggro>=2 && (waveThreat || aggro>=4 && health<0.65));
	const sr=max(125,range-40);
	const closeStand=toward(fm.position,back,min(sr,305));
	const duoPressure=o.role==='bot' && opps.length>=2;
	const safeClose=!duoPressure && frontTanks && aggro===0 && health>=0.52 && !opps.some(e => dist(closeStand,e.position)<rng(e)+55);
	const rangedGap=kiteWave ? max(480,range+160) : (aggro>0 || !frontTanks) ? max(125,range-20) : (!opps.length || safeClose) ? min(sr,opps.length ? 305 : 340) : sr;
	const standGap=melee ? (kiteWave ? 260 : max(40,range-25)) : rangedGap;
	let stand=toward(fm.position,back,standGap);
	if (duoLeadAdc && dist(duoLeadAdc.position,o.fountain)>dist(stand,o.fountain)+120) {
		const buddyStand=toward(duoLeadAdc.position,back,95);
		if (passable(buddyStand)) stand=buddyStand;
	}
	if (!last && !holdWave && nextWindow>26 && health<0.46 && opps.length>0) {
		const poker=opps.find(e => dist(stand,e.position)<rng(e)+40);
		if (poker) {
			const pull=toward(poker.position,back,max(dist(poker.position,stand),rng(poker)+55));
			const tether=dist(pull,fm.position)<=range+150 ? pull : toward(fm.position,back,min(range+140,standGap+120));
			if (passable(tether)) stand=tether;
		}
	}
	if (o.tower && !o.cover && dist(stand,o.tower.position)<912) {
		const rim=toward(o.tower.position,fm.position,914);
		if (dist(rim,fm.position)<=range+24 && ctx.nav.isWalkable(rim) && o.threatTurrets.every(t => dist(rim,t.position)>902)) stand=rim;
	}
	const walkTicks=ceil(max(0,gapTo(fm)-range-20)/max(1,speed));
	const due=!holdWave && health>=0.38 && (last || soonestEta<=walkTicks+estWindup+5);
	const singlePoke=due && frontTanks && health>=0.52 &&
		opps.filter(e=>min(gapTo(e),dist(stand,e.position))<=rng(e)+heroRadius).length<=1;
	const enterWave=due && (melee || singlePoke);
	const rangeThreat=e => rng(e)>=range+(melee ? 135 : (health<0.46 ? 65 : 150));
	const atThreatEdge=e => gapTo(e)<rng(e)+lanePad+speed+1;
	let approachAllies=o.alliesNear;
	if (opps.some(atThreatEdge) && ctx.allies.some(a=>a.hp && gapTo(a)<=1350 && gapTo(a)>=1350-speed-1)) {
		const next=nextStep(stand);
		approachAllies=min(approachAllies,1+ctx.allies.filter(a=>a.hp && dist(next,a.position)<=1350).length);
	}
	const bullied=o.avoidTrade && !canLh && !enterWave && (melee && (health<0.36 || opps.some(e=>e.hp/e.maxHp>health+0.24)) || health<0.32);
	const threats=opps.filter(e => duoPressure && !canLh && !enterWave && (rng(e)>=range || health<0.68) ||
		fedFoe(e) && o.enemiesNear>=approachAllies && !canLh && (health<0.75 || rng(e)>=range || !frontTanks) ||
		bullied && gapTo(e)<=rng(e)+(melee ? 140 : 110) || (holdWave ? opps.length>=2 || !duoLeadAdc && rng(e)>range :
		health<0.28 || o.enemiesNear>approachAllies && !(enterWave && singlePoke) || (!enterWave && o.enemiesNear>=approachAllies && rangeThreat(e) && (health<0.34 || !last && nextWindow>110) && gapTo(e)<=rng(e)+heroRadius+speed+1)));
	const watched=holdWave && opps.find(e=>e.id===supportThreat);
	blocked=watched && !canLh && !o.spikeLead &&
		segmentGap(here,stand,watched.position)<rng(watched)+spacingPad+2*speed;
	if (!blocked) supportThreat=undefined;
	else if (!threats.includes(watched)) threats.push(watched);
	const unsafe=(p,pad=lanePad) => threats.some(e => dist(p,e.position)<rng(e)+pad);
	function badStep(p) {
		if (!threats.some(e=>gapTo(e)<=rng(e)+lanePad+speed+1)) return false;
		const leg=firstLeg(p);
		return leg && unsafe(advanceAlong(leg));
	}
	const threatMargin=threats.length ? threats.reduce((b,e)=>min(b,gapTo(e)-(rng(e)+lanePad)),Infinity) : Infinity;
	spacingLatch=decision.deadband(spacingLatch,threatMargin,speed+1,speed+90);
	const hasCloseThreat=threats.length>0 && spacingLatch;
	function keepSpacing(move=stop(),intentTag='保持补刀距离') {
		if (health<0.32 || blocked && unsafe(here) || move.mode==='path_to' && unsafe(here) && health<0.42) o.laneDisengage=o.hold=true;
		else { o.holdForFarm=true; o.laneDisengage=false; }
		return {move,intentTag};
	}
	const quickLh=!holdWave && (
		canLh && health>=(matched ? 0.30 : 0.32) &&
			(!unsafe(here,matched ? -25 : 10) || frontTanks && health>=0.48 &&
				opps.filter(e=>gapTo(e)<=rng(e)+heroRadius).length<=1) ||
		last && gapTo(last)<=range+27+4*speed && (ready || h.attackCooldownTicks<=4) &&
			health>=0.32 && matched &&
			!unsafe(stand,melee ? 0 : 15)
	);
	if (!quickLh && (blocked || unsafe(here) && health<0.30 || !canLh && unsafe(stand) && (health<0.28 || hasCloseThreat))) {
		if (!holdWave && !unsafe(here) && spellTarget && !enemyClose(360) && o.safeLanding(here)) {
			retreatTicks=0;
			return castFinisher();
		}
		let spacing;
		const nearestFoe=threats.reduce(closer);
		if (holdWave) supportThreat=nearestFoe.id;
		const away=toward(nearestFoe.position,here,gapTo(nearestFoe)+900);
		const exposed=unsafe(here);
		const insideTower=exposed && !o.safeLanding(here);
		function spPt(origin,dx,dy) {
			const length=hypot(dx,dy);
			if (!length) return;
			let step=0;
			for (const e of threats) step=max(step,exitDistance(origin,e.position,dx,dy,rng(e)+spacingPad,length));
			if (origin===here && insideTower) {
				for (const t of o.knownTurrets) if (gapTo(t)<=850) step=max(step,exitDistance(here,t.position,dx,dy,922,length));
			}
			const p=point(origin.x+dx*step/length,origin.y+dy*step/length);
			if (unsafe(p) || !passable(p)) return;
			const leg=firstLeg(p) || p;
			if (threats.every(e => segmentGap(here,leg,e.position)>=min(gapTo(e),rng(e)+lanePad)-2)) return p;
		}
		const cutOffPartner=(o.role==='bot' || o.role==='support') && ctx.allies.some(a=>a.hp>0 &&
			(a.seatId[1]==='4' || a.seatId[1]==='5') && dist(a.position,o.fountain)>2000 &&
			dist(here,a.position)>950 && dist(here,a.position)<=3200 &&
			dist(here,o.fountain)>dist(a.position,o.fountain)+450 &&
			opps.some(e=>dist(e.position,a.position)<dist(here,a.position) && gapTo(e)<dist(here,a.position)));
		const activeThreat=nearestFoe.observedCasts?.some(c=>ctx.tick-c.tick<=20) || (ctx.tactics?.ccLockTicks?.(h.id) || 0)>0;
		const nearOwnTower=Boolean(o.retreat && dist(here,o.retreat)<=950 && health>=0.32);
		const exposedFarm=!canLh && unsafe(stand) && hasCloseThreat && (health<0.34 || health<0.42 && activeThreat || o.enemiesNear>o.alliesNear && !nearOwnTower) && gapTo(nearestFoe)<=rng(nearestFoe)+lanePad+speed+1;
		const allowDeepRetreat=health<0.30 || cutOffPartner || fedFoe(nearestFoe) && (exposed || health<0.62) || (exposed && hasCloseThreat && (health<0.34 || health<0.44 && activeThreat || o.enemiesNear>o.alliesNear && !nearOwnTower)) || exposedFarm || (o.enemiesNear>o.alliesNear && hasCloseThreat && !nearOwnTower && !last && nextWindow>120);
		if (allowDeepRetreat) {
			for (const anchor of exposed && !cutOffPartner ? [back,o.fountain,away] : [back,o.fountain]) {
				spacing=spPt(stand,anchor.x-stand.x,anchor.y-stand.y);
				if (spacing) break;
			}
			if (!spacing && (exposed || cutOffPartner)) {
				const bearing=Math.atan2(here.y-nearestFoe.position.y,here.x-nearestFoe.position.x);
				let bestHome=Infinity;
				for (const turn of [0,60,-60,90,-90,120,-120,150,-150,180]) {
					const a=bearing+turn*Math.PI/180;
					const cand=spPt(here,Math.cos(a),Math.sin(a));
					if (cand) {
						if (!cutOffPartner) { spacing=cand; break; }
						const dHome=dist(cand,back);
						if (dHome<bestHome) { bestHome=dHome; spacing=cand; }
					}
				}
				if (!spacing && exposed) spacing=spPt(stand,away.x-stand.x,away.y-stand.y);
			}
		}
		const closeThreat=threats.some(e => gapTo(e)<=rng(e)+lanePad+speed+1);
		const farCleared=threats.every(e => gapTo(e)>rng(e)+lanePad+80);
		if (o.waveToCollect && !closeThreat && !blocked && !exposed && passable(stand) && o.safeFarmPath(stand, lanePad)) {
			retreatTicks=0;
			o.holdForFarm=true;
			return {move:pathTo(stand),intentTag:'接线过河'};
		}
		if (exposed && !spacing && dist(here, back) > 60) {
			const stepBack = toward(here, back, min(160, dist(here, back)));
			if (passable(stepBack)) return keepSpacing(pathTo(stepBack));
		}
		if (farCleared && !o.waveToCollect && !blocked || retreatTicks>=8 && !exposed) {
			retreatTicks=0;
			return keepSpacing(stop(),holdWave ? '控线安全距离' : '保持补刀距离');
		}
		retreatTicks++;
		const settled=holdWave ? (spacing && dist(here,spacing)<=60 && ctx.allies.some(a=>a.hp && dist(a.position,spacing)<60) ? 60 : max(2,speed+1)) : 2;
		return keepSpacing(spacing && (exposed || cutOffPartner || dist(here,spacing)>settled) ? pathTo(spacing) : stop(),holdWave ? '控线安全距离' : '保持补刀距离');
	}
	retreatTicks=0;
	if (distantWave && !holdWave) {
		if (badStep(nearest.position)) return keepSpacing();
		return;
	}
	const pairedFinish=canLh && spellTarget && (doubleFinish || spellTarget.id!==last.id &&
		(finisher.part.castDelayTicks || 0)+(finisher.part.detonationTicks || 0)<=3 &&
		(last.nextHitTicks>estWindup+3 || incRate(last)===0));
	if (canLh && !pairedFinish) {
		return farmAttack(last,'补刀');
	}
	if (spellTarget && (pairedFinish || !enemyClose((melee ? 175 : 300))) && o.safeLanding(here)) {
		return castFinisher();
	}
	if (holdWave && o.request?.intent==='GANK' && focus && focus.id===o.request.targetId &&
			gapTo(focus)>range+43 && !ctx.allies.some(a=>a.hp && dist(a.position,focus.position)<=a.stats.attackRange+43)) {
		if (badStep(focus.position)) return keepSpacing(stop(),'控线安全距离');
	}
	if (!imm && (support || o.role==='bot') && ready && focus && !o.avoidTrade &&
			health>=0.66 && gapTo(focus)<=range+27 && matched && aggro<2 &&
			ctx.allies.some(a => a.hp>a.maxHp*0.5 && a.seatId[1]===(support ? '4' : '5') && dist(a.position,focus.position)<=a.stats.attackRange+120) &&
			(o.spikeLead || waveAdv>=1 || focus.observedCasts.some(c=>c.slot==='AA'))) {
		o.target=focus;
		return attack(focus,'下路换血');
	}
	const closeRetreat=e=>melee ? (o.avoidTrade ? max(220,rng(e)+65) : 175) : 260;
	const avoidRetreat=!melee || !imm || health<0.45;
	const closeEnemy=opps.some(e=>gapTo(e)<closeRetreat(e));
	if (avoidRetreat && closeEnemy || o.enemiesNear>o.alliesNear && !(enterWave && singlePoke) && (!catchUp || !o.safeFarmPath(stand,lanePad))) {
		if (imm) return keepSpacing(pathTo(toward(here,back,min(160,dist(here,back)))));
		if (melee && o.avoidTrade && !quickLh && badStep(nearest.position)) return keepSpacing();
		return;
	}
	if (!catchUp && o.request && !imm) return;
	if (!imm && !catchUp && !last && nextWindow>period+20 && !clearSpell && !fastHit && (crashing || o.structureCover && dist(here,o.anchor)<1100)) return;
	if (!imm && !last && !holdWave && !catchUp && !o.waveToCollect) {
		if (nearest && gapTo(nearest)>range+27 && passable(stand) && o.safeFarmPath(stand,lanePad)) {
			o.holdForFarm=true;
			return {move:pathTo(stand),intentTag:'等待补刀'};
		}
		return;
	}
	if (!last && !lastHitOnly && clearSpell && !holdWave && !bouncing && nextWindow>period+4 &&
			!enemyClose(460) && o.safeLanding(here)) {
		return farmSpell(clearSpell,clearSlot,false,clearAim);
	}
	if (!last && ready && !lastHitOnly) {
		let target;
		if ((!holdAuto && nextWindow>period+8 || !lanePhase && nextWindow>period+2) && fastHit &&
				!opps.some(e=>gapTo(e)<=(melee ? 185 : 380) && gapTo(e)+45<gapTo(fastHit))) target=fastHit;
		else if (!holdWave) {
			if (twrPrep && (soonest===twrPrep || nextWindow>period+2)) target=twrPrep;
			else if (!holdAuto && prep && !bouncing && nextWindow>period+16 && (waveAdv || 0)<2 &&
				(!focus || gapTo(focus)>range+160) && opps.length) target=prep;
		}
		if (target) return farmAttack(target,'等待补刀');
	}
	if (catchUp && !kiteWave && !o.obj && o.farmSiegeStand && gapTo(nearest)>range+27 &&
			dist(here,o.farmSiegeStand)<dist(here,stand)) {
		if (gapTo(o.structure)<=range+100) return;
		return {move:pathTo(o.farmSiegeStand),intentTag:'集中拆建筑'};
	}
	if (catchUp && !kiteWave && !o.epic && o.obj?.hp>0 && gapTo(nearest)>range+27 &&
			gapTo(o.obj)<dist(here,stand)) return;
	if (!passable(stand)) return imm ? keepSpacing() : undefined;
	const blockedSupportStand=holdWave && !last && dist(here,stand)<=60 && ctx.allies.some(a => a.hp && dist(a.position,stand)<60);
	const crossesRetreat=avoidRetreat &&
		opps.some(e => gapTo(e)<=closeRetreat(e)+speed+1 && segmentGap(here,stand,e.position)<closeRetreat(e));
	const risksStand=e=>!canLh && !(enterWave && singlePoke) && dist(stand,e.position)<rng(e)+lanePad;
	const checkNumbers=o.enemiesNear<=o.alliesNear && opps.some(e=>atThreatEdge(e) || risksStand(e)) &&
		foes.some(e => gapTo(e)>1350 && gapTo(e)<=1350+speed+1);
	let unsafeFarmStep=false;
	if (!quickLh && (threats.some(atThreatEdge) || checkNumbers)) {
		const next=nextStep(stand);
		unsafeFarmStep=threats.some(e => segmentGap(here,next,e.position)<rng(e)+lanePad);
		if (!unsafeFarmStep && checkNumbers) {
			const enemies=foes.filter(e => dist(next,e.position)<=1350).length;
			const allies=1+ctx.allies.filter(a => a.hp && dist(next,a.position)<=1350).length;
			unsafeFarmStep=enemies>allies && opps.some(e => dist(next,e.position)<rng(e)+lanePad || risksStand(e));
		}
	}
	const stopTol=last ? (melee ? 18 : 25) : (melee ? 24 : 50);
	const moveTol=stopTol + (last ? 10 : max(28, round(speed * 1.2)));
	const underFireNow = o.waitingUnderFire?.(ctx);
	if (!support && !holdWave && !windupTicks && underFireNow &&
			(!lanePhase && !last ||
				health < 0.55 && !imm && (aggro >= 2 || o.enemiesNear >= o.alliesNear && enemyClose(650)) ||
				lastHitOnly && !imm && !o.finishBeforeRetreat && aggro >= 2 && !frontTanks && nextWindow > period && !enemyClose(800))) {
		if (!lanePhase && !last) return;
		const dest=dist(here,back)>220 ? back : o.fountain;
		o.laneDisengage=o.hold=true;
		return {move:pathTo(dest),intentTag:'脱离兵线仇恨'};
	}
	const nearStand=decision.deadband(!standMoveActive, dist(here,stand), stopTol, moveTol);
	standMoveActive=!unsafeFarmStep && !crossesRetreat && !blockedSupportStand && !windupTicks && !nearStand;
	o.holdForFarm=true;
	return {move:standMoveActive ? pathTo(stand) : stop(),
		intentTag:holdWave ? '为射手控线' : '等待补刀'};
};
exports.comboWindows = (ctx, roster) => {
	const { self, allies, sense, playbook, tactics, tick } = ctx;
	const side = self.seatId[0], living = allies.filter(a => a.hp > 0 && a.seatId[0] === side && a.seatId !== self.seatId);
	const enemies = sense.visibleEnemies.filter(e => e.hp > 0);
	const deployed = (sense.companions || []).filter(c => (c.side === 'blue' ? 'B' : 'R') === side && (c.expiresTick === undefined || c.expiresTick > tick));
	const vanguardAllies = [], tradingCarries = [], globalSupportAllies = [];
	for (const a of living) {
		const spec = tactics?.heroSpec?.(a.championId) || roster?.[a.seatId], dir = playbook?.seatDirectives?.[a.seatId];
		const isPrimary = a.seatId === playbook?.primaryEngageSeat || dir?.comboRole === 'primary_engage';
		const range = a.stats.attackRange, melee = range <= 250;
		const hasOnHit = spec?.kit && (['Q','W','E','R'].some(s => spec.kit[s].primitives.some(p => (p.id === 'P18' || p.id === 'P29') && p.onHitDamage)) ||
			spec.kit.passive?.effect?.kind === 'damage' && ['on_attack','on_hit'].includes(spec.kit.passive.trigger));
		const carry = spec ? ['Marksman','Mage'].includes(spec.class) || (['Fighter','Assassin'].includes(spec.class) && (spec.powerSpike === 'late' || hasOnHit)) : !melee;
		const isProtected = carry && (a.seatId === playbook?.protectedCarrySeat || dir?.comboRole === 'cleanup_carry');
		const nearby = r => enemies.filter(e => dist(e.position, a.position) <= r).length;
		const gap = dist(self.position, a.position), row = { allyId: a.id, seatId: a.seatId, position: a.position, nearbyEnemies: nearby(420) };
		if (gap <= 1250 && (row.nearbyEnemies || a.dashing || isPrimary && nearby(680)))
			vanguardAllies.push({ ...row, hasFriendlyOrb: deployed.some(c => c.kind === 'orb' && c.attachedTo === a.id), ...(isPrimary && { isPrimaryEngage: true }) });
		if (gap <= 1000 && carry && (nearby(range + 160) || isProtected && nearby(range + 280)))
			tradingCarries.push({ ...row, nearbyEnemies: nearby(range + 160), ...(isProtected && { isProtectedCarry: true }) });
		if (gap <= 16000 && (a.hp * 100 < a.maxHp * 55 && nearby(500) || (melee || isPrimary) && nearby(400) >= 2))
			globalSupportAllies.push({ ...row, nearbyEnemies: nearby(500) });
	}
	vanguardAllies.sort((a,b) => Number(!!b.isPrimaryEngage) - Number(!!a.isPrimaryEngage) || b.nearbyEnemies - a.nearbyEnemies);
	tradingCarries.sort((a,b) => Number(!!b.isProtectedCarry) - Number(!!a.isProtectedCarry) || b.nearbyEnemies - a.nearbyEnemies);
	const c = ctx.comms.activeContract, focused = c?.status === 'LOCKED_CONTRACT' ? (c.request.kind === 'PROPOSE' ? c.request.targetId : c.request.threatId) : undefined;
	const crossMapTargets = [], chainCcTargets = [];
	for (const e of enemies) {
		const ccLockTicks = tactics?.ccLockTicks?.(e.id) ?? max(e.stunnedTicks || 0, e.rootedTicks || 0, e.suppressedTicks || 0, e.airborneTicks || 0, e.charmedTicks || 0, e.tauntedTicks || 0, e.polymorphedTicks || 0);
		const engagedAllies = living.filter(a => dist(a.position, e.position) <= 550).length;
		const row = { enemyId: e.id, seatId: e.seatId, position: e.position, distance: Math.round(dist(self.position, e.position)), ccLockTicks, engagedAllies };
		if (row.distance >= 1650 && row.distance <= 16000 && (focused === e.id || engagedAllies > 0)) crossMapTargets.push(row);
		if (ccLockTicks >= 6 && !e.stasisTicks || tactics?.alliedMarksOn?.(e.id)?.some(m => m.remainingStacks > 0)) chainCcTargets.push(row);
	}
	const lamp = deployed.find(l => l.kind === 'lantern' && dist(self.position, l.position) <= 450 && living.some(a => a.seatId === l.owner));
	const owner = lamp && living.find(a => a.seatId === lamp.owner);
	const lanternEscape = owner ? { lanternId: lamp.id, position: lamp.position, ownerSeat: owner.seatId, distanceToSelf: Math.round(dist(self.position, lamp.position)), pullTargetPos: owner.position } : null;
	return { vanguardAllies, tradingCarries, globalSupportAllies, crossMapTargets, chainCcTargets, lanternEscape };
};
