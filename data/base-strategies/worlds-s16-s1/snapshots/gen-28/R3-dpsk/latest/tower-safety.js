const {max, min, ceil, round, hypot} = Math;
const pathTo = target => ({mode:'path_to',target});
const stop = () => ({mode:'stop'});
const dist = (a,b) => hypot(a.x-b.x,a.y-b.y);
const point = (x,y) => ({x:round(max(0,min(16000,x))),y:round(max(0,min(16000,y)))});
function toward(a,b,length) {
	const gap = dist(a,b) || 1;
	return point(a.x+(b.x-a.x)*length/gap,a.y+(b.y-a.y)*length/gap);
}
function segmentGap(a,b,c) {
	const dx = b.x-a.x, dy = b.y-a.y;
	const k = max(0,min(1,((c.x-a.x)*dx+(c.y-a.y)*dy)/(dx*dx+dy*dy || 1)));
	return hypot(a.x+k*dx-c.x,a.y+k*dy-c.y);
}
exports.publicTurrets = sites => Object.entries(sites)
	.filter(([id]) => /-(outer|inner|inhibitor|gate-[12])$/.test(id))
	.map(([id,position]) => ({id,position}));
const minionShotBps = {"meleeBps":4500,"rangedBps":7000,"siegeBps":1400,"superBps":500};
const normId = id => typeof id==='string' ? id.trim() : undefined;
const hasDamage = spec => spec && Object.entries(spec).some(([key,v]) =>
	key!=='critScaleBps' && (typeof v==='number' ? v!==0 : Array.isArray(v) && v.some(n => n!==0)));
const heroRadius=43, maxTargetRadius=100, meleeReleaseTolerance=80, aaProjectileSpeed=105;
const homingP01=new Set(["anivia","annie","janna","katarina","malphite","smolder","syndra","teemo","veigar","viktor"]);
const state = { pendingAa: undefined, flyingAttacks: [] };
exports.state = state;
let exitPoint, bypass, blockedPush, regroup, fishUntil=0;
const skipGates=new Set();
exports.reset = () => { exitPoint = bypass = blockedPush = regroup = state.pendingAa = undefined; fishUntil = 0; state.flyingAttacks = []; skipGates.clear(); };
const rng = unit => unit.attackRange || 450;
const towerShot = m => round(m.maxHp*minionShotBps[m.kind+'Bps']/10000);
const towerRate = m => m.incomingTowerDamagePerTick || 0;
const minionRate = m => m.incomingMinionDamagePerTick || 0;
function exitDistance(origin,center,dx,dy,radius,length=1) {
	const x=center.x-origin.x, y=center.y-origin.y;
	const along=(x*dx+y*dy)/length, disc=radius*radius-(x*x+y*y-along*along);
	return disc>=0 ? along+Math.sqrt(disc) : 0;
}
exports.geometry={dist,point,toward,segmentGap,pathTo,stop,exitDistance,hasDamage,rng,towerShot,towerRate,minionRate,heroRadius,aaProjectileSpeed};
function radialExit(ctx,o,near,radius=922,avoidAllies=false) {
	const here = ctx.self.position, towers = o.knownTurrets;
	let x = 0, y = 0;
	for (const t of near) {
		const d = dist(here,t.position) || 1;
		x += (here.x-t.position.x)/d; y += (here.y-t.position.y)/d;
	}
	let angle = Math.atan2(y,x);
	if (hypot(x,y) < 0.02) angle = near.length > 1
		? Math.atan2(near[1].position.y-near[0].position.y,near[1].position.x-near[0].position.x)+Math.PI/2
		: Math.atan2(o.fountain.y-here.y,o.fountain.x-here.x);
	let alternative, best = -Infinity;
	for (const turn of [0,1,-1,2,-2,3,-3,4,-4,5,-5,6,-6,7,-7,8]) {
		const a = angle + turn*Math.PI/8, dx = Math.cos(a), dy = Math.sin(a);
		let length = 40;
		for (const t of near) length=max(length,exitDistance(here,t.position,dx,dy,radius));
		const p = point(here.x+dx*length,here.y+dy*length);
		if (towers.some(t => dist(p,t.position)<900) || !ctx.nav.isWalkable(p)) continue;
		if (avoidAllies && ctx.allies.some(a=>a.hp>0 && dist(a.position,p)<60)) continue;
		const route = ctx.nav.findPath(here,p);
		if (!route.length) continue;
		let margin = 0, prev = here;
		for (const waypoint of route) {
			for (const t of towers) margin = min(margin,segmentGap(prev,waypoint,t.position)-min(900,dist(here,t.position)));
			if (avoidAllies) for (const a of ctx.allies) if (a.hp>0)
				margin=min(margin,segmentGap(prev,waypoint,a.position)-min(60,dist(here,a.position)));
			prev = waypoint;
		}
		if (margin >= -2) return p;
		if (margin > best) { best = margin; alternative = p; }
	}
	if (near.some(t=>dist(here,t.position)<900)) return alternative;
}
function skirtTower(ctx,o,t,dest,prior) {
	const here=ctx.self.position, center=t.position;
	const angle=Math.atan2(here.y-center.y,here.x-center.x);
	const cross=(here.x-center.x)*(dest.y-center.y)-(here.y-center.y)*(dest.x-center.x);
	const preferred=prior?.turn || (cross>=0 ? 1 : -1);
	const nearby=o.knownTurrets.filter(u=>dist(u.position,center)<3500);
	for (const turn of [preferred,-preferred]) {
		for (const [radius,arc] of [[1100,.52],[1300,.35],[990,.28]]) {
			const a=angle+turn*arc;
			const target=point(center.x+radius*Math.cos(a),center.y+radius*Math.sin(a));
			if (!ctx.nav.isWalkable(target) || dist(target,here)<100) continue;
			const legs=ctx.nav.findPath(here,target);
			let from=here, safe=legs.length>0;
			for (const to of legs) {
				if (nearby.some(u=>segmentGap(from,to,u.position)<min(895,dist(here,u.position)))) { safe=false; break; }
				from=to;
			}
			if (!safe) continue;
			bypass={id:t.id,turn,target,dest,until:ctx.tick+30};
			return pathTo(target);
		}
	}
	bypass=undefined;
	const out=radialExit(ctx,o,[t]);
	return out ? pathTo(out) : stop();
}
exports.towers = (ctx,o,visible,sites,destroyed,foe) => {
	const h = ctx.self, here = h.position, sense = ctx.sense, ar = h.stats.attackRange, cover = new Map();
	const gapTo = unit => dist(here,unit.position);
	const known = visible.concat(sites.filter(t => t.id.startsWith(foe+'-') && !destroyed.has(t.id) && !visible.some(v => v.id===t.id)));
	if (ar>=400 && (state.pendingAa || state.flyingAttacks.length)) {
		const next=[];
		for (const shot of sense.activeSkillshots) {
			if (shot.sourceId!==h.id || shot.primitiveId!=='P01' || shot.geometry.shape!=='line' || shot.geometry.width!==18) continue;
			const previous=state.flyingAttacks.find(a => a.id===shot.id);
			const targetId=previous ? previous.targetId : state.pendingAa;
			const target=sense.minions.find(m=>m.id===targetId) || sense.visibleEnemies.find(e=>e.id===targetId);
			const flightTicks=target ? ceil(max(1,dist(shot.position,target.position)-27)/aaProjectileSpeed) : shot.ticksToImpact;
			next.push({id:shot.id,targetId,origin:shot.geometry.origin,position:shot.position,
				pendingAttackImpactTick:ctx.tick+max(1,flightTicks)});
		}
		state.flyingAttacks=next;
	}
	function safeCover(t,from=here) {
		if (!t) return false;
		if (from===here && cover.has(t.id)) return cover.get(t.id);
		const wave = sense.minions.filter(m => m.side===o.side && m.hp>0 && dist(m.position,t.position)<=800);
		const exitTicks = ceil((max(0,840-dist(from,t.position))+(from===here?0:dist(here,from)))/max(12,h.stats.moveSpeed/10))+8;
		const heroTarget = t.aggroTargetId && (t.aggroTargetId===h.id || ctx.allies.some(a => a.hp>0 && a.id===t.aggroTargetId));
		const shotsToExit = ceil(exitTicks/24);
		let shotsCovered = 0;
		for (const m of wave) {
			const rate=towerRate(m);
			const nextShot=rate ? rate*24 : !heroTarget ? towerShot(m) : 0;
			const hp = m.hp-minionRate(m)*exitTicks;
			if (hp<=0 || rate>0 && m.hp<=m.maxHp*0.28) continue;
			shotsCovered += nextShot>0 ? ceil(hp/nextShot)-1 : shotsToExit;
			if (shotsCovered>=shotsToExit) break;
		}
		const safe = shotsCovered>=shotsToExit;
		if (from===here) cover.set(t.id,safe);
		return safe;
	}
	const siegeStand=t=>toward(t.position,here,min(gapTo(t),ar+maxTargetRadius));
	const siegeCover=(t,next=here)=>safeCover(t,dist(next,t.position)<=ar+maxTargetRadius ? next : siegeStand(t));
	o.turrets = visible;
	o.knownTurrets = known;
	o.safeCover = safeCover;
	o.siegeCover = siegeCover;
	const close = visible.filter(t => gapTo(t)<=1500).sort((a,b) => gapTo(a)-gapTo(b));
	o.aggroTurrets = visible.filter(t => t.aggroTargetId===h.id);
	o.threatTurrets = close.filter(t => gapTo(t)<=980 && !safeCover(t));
	o.tower = o.aggroTurrets[0] || o.threatTurrets[0] || close[0];
	o.cover = safeCover(o.tower);
	o.safeFarmPath = (goal,pad) => {
		const path=ctx.nav.findPath(here,goal);
		return path.length>0 && path.every((p,i)=>!sense.visibleEnemies.some(e=>e.hp>0 &&
			segmentGap(i ? path[i-1] : here,p,e.position)<rng(e)+pad));
	};
	o.siegeFarmStand = t => {
		const stand=siegeStand(t);
		if (!safeCover(t,stand) || !sense.minions.some(m => m.hp && m.side===o.side && m.targetId===t.id)) return;
		if (ctx.nav.isWalkable(stand) && o.canDive(stand) && o.safeFarmPath(stand,55)) return stand;
	};
	o.safeFarm = m => visible.every(t => dist(m.position,t.position)>910-(ar+18) ||
		gapTo(m)<=ar+27 && gapTo(t)>898 || safeCover(t));
	o.structureCover = o.structure?.kind==='turret' && siegeCover(o.structure);
	const inside = known.filter(t => gapTo(t)<=820);
	let dive;
	function diveWindow() {
		const d=o.diveCandidate;
		if (!d || dive!==undefined) return dive;
		dive=null;
		const e=d.target;
		if (o.request?.intent==='DIVE_TOWER' && o.request.targetId!==e.id) return;
		const towers=known.filter(t=>dist(e.position,t.position)<=870);
		if (towers.length!==1 || exitPoint && gapTo(towers[0])<=905) return;
		const t=towers[0], anchor=o.diveAnchorSeat || d.anchorSeat;
		if (!visible.includes(t) || known.some(other=>other!==t && segmentGap(here,e.position,other.position)<=850)) return;
		const team=ctx.allies.filter(a=>a.hp && dist(a.position,e.position)<=1050);
		const wave=sense.minions.filter(m=>m.hp && m.side===o.side && dist(m.position,t.position)<=800);
		if (!team.length || !wave.length) return;
		const heat=t.towerHeatStacks || 0, outer=t.tier==='outer';
		const shot=((outer?182:t.tier==='nexus'?165:187)+min(outer?168:240,Math.floor(ctx.tick/1200)*12))*
			(1+0.5*heat)*100/(100+.7*max(0,h.stats.armor));
		const first=h.seatId===anchor, tank=team.find(a=>a.seatId===anchor), lock=t.aggroTargetId;
		if (first && (h.hp<=h.maxHp*.36 || h.hp+h.shield<=shot*1.45 || lock===h.id && heat>=2) ||
			!first && !(tank && (tank.id===lock || dist(tank.position,t.position)<=800 &&
				(wave.some(m=>m.id===lock) || sense.companions.some(c=>c.side===o.side && c.id===lock))))) return;
		const enter=first && gapTo(t)>795 && pathTo(toward(t.position,e.position,min(765,dist(t.position,e.position))));
		return dive={e,t,enter};
	}
	const towerProtected = e => inside.some(t => dist(t.position,e.position)<=870 && diveWindow()?.e.id!==e.id);
	const outsideMist = e => e.championId==='gwen' && sense.activeSkillshots.some(f =>
		f.primitiveId==='P09' && f.sourceId===e.id && f.ticksToExpire>1 &&
		f.geometry.shape==='circle' && dist(here,f.geometry.center)>f.geometry.radius);
	o.protectedFoe = e => towerProtected(e) || outsideMist(e);
	const coveredLanding=(p,allow)=>known.every(t=>dist(p,t.position)>850 || diveWindow()?.t===t || allow && t.aggroTargetId!==h.id && safeCover(t));
	o.canDive=p=>coveredLanding(p,true);
	o.safeLanding=p=>coveredLanding(p,false);
	for (const t of close) if (t.tier==='nexus') {
		if (t.hp<t.maxHp*0.28 || safeCover(t)) skipGates.delete(t.id);
		else if (t.aggroTargetId===h.id) skipGates.add(t.id);
	}
	function permittedSiege(t) {
		if (skipGates.has(t.id)) return false;
		if (diveWindow()?.t===t) return true;
		const s = o.structure;
		if (!s || s.id!==t.id || h.hp<=h.maxHp*0.58 || o.alliesNear<max(2,o.enemiesNear)) return false;
		return o.baseOpen && s.tier==='nexus' && (s.hp<s.maxHp*0.28 || o.convert && o.alliesNear>=3) &&
			o.defense?.targetId!==o.side+'-nexus' || o.siege && safeCover(s) && h.hp>h.maxHp*0.66;
	}
	o.escapeTower = () => {
		const window=diveWindow();
		if (window) {
			exitPoint = undefined;
			const {e,enter}=window;
			const inRange=gapTo(e)<=ar+27;
			return {move:enter || (inRange ? stop() : pathTo(e.position)),...(inRange && !enter && {cast:{slot:'AA',targetUnitId:e.id}}),intentTag:'协同越塔'};
		}
		const locked = o.aggroTurrets.length>0 || exitPoint && known.some(t=>gapTo(t)<=905);
		const threats = o.threatTurrets.filter(t => !permittedSiege(t));
		if (!locked && !threats.some(t => gapTo(t)<=(exitPoint ? 900 : 860))) {
			exitPoint = undefined; return;
		}
		const near = known.filter(t => gapTo(t)<=980);
		if (!exitPoint || near.some(t => dist(exitPoint,t.position)<900 || segmentGap(here,exitPoint,t.position)<min(900,gapTo(t))-3))
			exitPoint = radialExit(ctx,o,near);
		if (exitPoint && dist(here,exitPoint)<=96 && ctx.allies.some(a=>a.hp>0 && gapTo(a)<=63 && dist(a.position,exitPoint)<=36))
			exitPoint = radialExit(ctx,o,near,1020,true) || exitPoint;
		if (!exitPoint) return;
		o.towerEscape = o.hold = true;
		return {move:pathTo(exitPoint),intentTag:'脱离防御塔'};
	};
	o.guardCasts = action => {
		const win=diveWindow();
		if (win?.enter) {
			action.move=win.enter;
			delete action.cast; delete action.instantCast;
		}
		if (action.cast?.slot==='AA' && sense.visibleEnemies.some(e=>e.id===action.cast.targetUnitId && outsideMist(e))) delete action.cast;
		const protFoes = inside.length ? sense.visibleEnemies.filter(e => e.hp && towerProtected(e)) : [];
		const protectedNear=(p,radius)=>protFoes.some(e=>dist(p,e.position)<=radius);
		const casts=slot=>action.cast?.slot===slot || action.instantCast?.slot===slot;
		const attackTarget=action.cast?.slot==='AA' ? normId(action.cast.targetUnitId) : undefined;
		function unitById(rawId) {
			const id=normId(rawId);
			if (!id) return;
			if (id===h.id) return h;
			const s=ctx.sense;
			for (const group of [s.visibleEnemies,ctx.allies,s.minions,s.monsters,s.wards,s.companions,s.structures]) {
				const unit=group?.find(u => u.id===id && u.hp!==null);
				if (unit) return unit;
			}
		}
		function wouldSplash(targetId,radius,origin=here) {
			const unit=unitById(targetId);
			if (unit) return protectedNear(unit.position,radius+heroRadius);
			const itemRange=ar>=400 && h.inventory.some(i => i?.itemId==='rapid_firecannon') ? 150 : 0;
			const reach=ar+itemRange+maxTargetRadius+meleeReleaseTolerance;
			return protectedNear(origin,reach+radius+heroRadius);
		}
		function flightCouldSplash(shot,radius) {
			if (wouldSplash(shot.targetId,radius,shot.origin)) return true;
			if (unitById(shot.targetId)) return false;
			const remaining=(shot.pendingAttackImpactTick-ctx.tick)*aaProjectileSpeed;
			return protectedNear(shot.position,remaining+maxTargetRadius+radius+heroRadius);
		}
		if (!h.attackWindupTicks) state.pendingAa=undefined;
		if (protFoes.length && (attackTarget || h.attackWindupTicks || state.flyingAttacks.length)) {
			for (const slot of ['Q','W','E','R']) for (const p of ctx.myHeroSpec[slot].primitives) {
				const clap=h.championId==='malphite' && slot==='W' && p.id==='P29', rockets=p.formId==='fishbones';
				const radius=p.splashRadius || (clap ? 190 : rockets ? 250 : 0);
				if (!radius) continue;
				const active=rockets ? h.transformedUntil>ctx.tick || fishUntil>ctx.tick : h.skills[slot].activeUntil>ctx.tick;
				const enabling=!(rockets && h.transformedUntil>ctx.tick) &&
					casts(slot);
				const unsafeAttack=attackTarget && (active || enabling) && wouldSplash(attackTarget,radius);
				if (unsafeAttack) delete action.cast;
				if (enabling && (unsafeAttack || h.attackWindupTicks && wouldSplash(state.pendingAa,radius) ||
						rockets && state.flyingAttacks.some(a => flightCouldSplash(a,radius)))) {
					if (action.cast?.slot===slot) delete action.cast;
					if (action.instantCast?.slot===slot) delete action.instantCast;
				}
			}
		}
		for (const key of ['cast','instantCast']) {
			const cmd = action[key];
			if (!cmd) continue;
			const slot=cmd.slot, id=normId(cmd.targetUnitId), skill=ctx.myHeroSpec[slot];
			if (skill?.targeting!=='self' && protFoes.some(e => e.id===id)) { delete action[key]; continue; }
			if (!skill?.primitives) {
				const targetPos=()=>cmd.targetPos || unitById(id)?.position;
				const summoner = slot==='SUMMONER_1' ? h.summoners[0] : slot==='SUMMONER_2' ? h.summoners[1] : undefined;
				if (summoner?.spell==='flash') {
					const aim=targetPos();
					if (aim && !o.safeLanding(toward(here,aim,min(dist(here,aim),400)))) delete action[key];
				} else if (slot==='ITEM_ACTIVE') {
					const item=id;
					if (item==='hextech_rocketbelt') {
						const aim=targetPos();
						const land=aim ? toward(here,aim,275) : here;
						if (!o.safeLanding(land) || protectedNear(land,450+heroRadius)) delete action[key];
					} else if (protFoes.length && ['hextech_gunblade','ravenous_hydra','titanic_hydra','profane_hydra','stridebreaker'].includes(item)) {
						const rad=item==='hextech_gunblade' ? 700 : 450;
						if (protectedNear(here,rad+heroRadius)) delete action[key];
					}
				}
				continue;
			}
			const locked = skill.targeting==='unit' && id, target = unitById(id);
			const aim = locked ? target?.position : cmd.targetPos || target?.position;
			const castRange = skill.primitives[0]?.range || Infinity;
			let delay = 1; // The observation precedes execution by one tick.
			for (const p of skill.primitives) {
				delay += p.castDelayTicks;
				const move = p.dashDistance || p.id==='P20' || p.id==='P26' || p.id==='P16' && p.effect.kind==='ally_arrival' ||
					p.id==='P15' && h.championId==='pyke' || p.id==='P23' && h.skills[slot].recastUntil>ctx.tick && ['dash_to_mark','swap'].includes(p.followup.kind);
				if (locked && !target && (move || p.vaultDistance) && !o.dive &&
						known.some(t => gapTo(t)<=castRange+maxTargetRadius+860)) { delete action[key]; break; }
				if (aim && (move || p.vaultDistance)) {
					const gap=dist(here,aim);
					const length=p.vaultDistance ? -p.vaultDistance : p.id==='P07' && skill.targeting!=='unit' ? p.dashDistance : min(gap,p.range || gap);
					const landing=toward(here,aim,length);
					if (!o.safeLanding(landing)) { delete action[key]; break; }
				}
				const opening=hasDamage(p.openingDamage);
				const onHit = opening || p.onHitDamage || p.bonusDamage || p.id==='P29';
				if (!protFoes.length || !(p.damage || onHit || p.id==='P22' || p.effect?.kind==='beam' || p.id==='P24' || p.id==='P21')) continue;
				if (onHit) {
					if (protFoes.some(e => e.id===attackTarget || e.id===state.pendingAa)) { delete action[key]; break; }
					if (p.id==='P29' || p.id==='P14' || p.id==='P18') continue;
				}
				const shape = p.stages?.[(h.skills[slot].stage || 0)%p.stages.length]?.geometry || p;
				const homing = locked && p.id==='P01' && homingP01.has(h.championId);
				const echo = locked && p.id!=='P30' && h.inventory.some(i => i?.itemId==='luden_echo') && hasDamage(p.damage);
				const unknownArea = locked && !target && max(shape.radius || 0, p.splashRadius || 0, homing ? 0 : (shape.width || 0)/2);
				if (echo || unknownArea) {
					const reach = aim ? dist(here,aim) : castRange+maxTargetRadius;
					const fixed = target && (sense.structures.some(s => s.id===target.id) || sense.wards.some(s => s.id===target.id));
					const speed = fixed ? 0 : max(target?.seatId ? 50 : 25, hypot(target?.velocity?.x || 0,target?.velocity?.y || 0));
					const closingSpeed = p.projectileSpeed - (homing ? speed : 0);
					const flight = !p.projectileSpeed ? 0 : closingSpeed>0 ? ceil((reach+speed*delay)/closingSpeed) : Infinity;
					const radius = (aim ? 0 : reach) + (echo ? 350 : 0) + (unknownArea || 0) + heroRadius + speed*(delay+flight);
					if (protectedNear(aim || here,radius)) { delete action[key]; break; }
				}
				if (homing && !p.radius && !p.splashRadius) continue;
				let center=aim || here;
				if (p.center==='companion') center=sense.companions?.find(c => c.owner===h.seatId && c.kind==='orb')?.position || here;
				else if (p.id==='P24') center=shape.forwardOffset && aim ? toward(here,aim,shape.forwardOffset) : here;
				else if (p.center==='self' || skill.targeting==='self' || p.id==='P05' || p.followCaster) center=here;
				const cone=aim && shape.angleDeg>0 && shape.range>0;
				if (protFoes.some(e => cone && gapTo(e)<=shape.range+43 &&
					(aim.x-here.x)*(e.position.x-here.x)+(aim.y-here.y)*(e.position.y-here.y)>=
					dist(here,aim)*gapTo(e)*Math.cos(shape.angleDeg*Math.PI/360) ||
					shape.radius && dist(e.position,center)<=shape.radius+43 ||
					aim && shape.width && segmentGap(here,toward(here,aim,shape.range || dist(here,aim)),e.position)<=shape.width/2+43 ||
					aim && dist(e.position,aim)<=43)) { delete action[key]; break; }
			}
		}
		if (!h.attackWindupTicks && action.cast?.slot==='AA') state.pendingAa=attackTarget;
		if (h.championId==='jinx' && !(h.transformedUntil>ctx.tick) && casts('Q')) {
			const form=ctx.myHeroSpec.Q.primitives.find(p => p.formId==='fishbones');
			if (form) fishUntil=ctx.tick+1+form.castDelayTicks;
		}
	};
	function rejoinWave(t,action) {
		const front=o.front;
		if (action.intentTag!=='推线' || action.cast || action.instantCast || o.target || !o.pushLane ||
				o.defense || o.hold || o.wait || !front || front.lane!==o.lane || !o.anchor ||
				dist(o.anchor,t.position)>1 || dist(front.position,t.position)<1800 || gapTo(front)<550 ||
				sense.visibleEnemies.some(e=>e.hp && gapTo(e)<1100) ||
				sense.minions.some(m=>m.hp && m.side===o.side && dist(m.position,t.position)<=1200)) return;
		regroup={tower:t,last:ctx.tick};
		action.intentTag='回接兵线';
		const leg=ctx.nav.findPath(here,front.position)[0] || front.position;
		const obstruction=close.find(u=>segmentGap(here,leg,u.position)<min(895,gapTo(u)));
		return obstruction ? skirtTower(ctx,o,obstruction,front.position,bypass) : pathTo(front.position);
	}
	function waitForCover(t,action) {
		if (!blockedPush || blockedPush.id!==t.id || ctx.tick>blockedPush.last+1 || dist(here,blockedPush.from)>60)
			blockedPush={id:t.id,from:here,since:ctx.tick,hp:h.hp};
		blockedPush.last=ctx.tick;
		if (ctx.tick-blockedPush.since>=10 && !action.cast && !h.attackWindupTicks &&
				(h.hp<blockedPush.hp || sense.visibleEnemies.some(e=>e.hp && gapTo(e)<=rng(e)+150))) {
			const out=radialExit(ctx,o,[t],1280);
			if (out) {
				blockedPush.out=out;
				blockedPush.until=ctx.tick+30;
				return pathTo(out);
			}
		}
		if (ctx.tick-blockedPush.since>=100) {
			const move=rejoinWave(t,action);
			if (move) return move;
		}
		return stop();
	}
	o.guardMove = action => {
		let move = action.move;
		if (o.towerEscape || !move) return;
		if (move.mode==='step_dir' && move.dir.x===0 && move.dir.y===0 && o.fountain) {
			move=action.move=pathTo(o.retreat && dist(here,o.retreat)>90 ? o.retreat : o.fountain);
		}
		const waiting=move.mode==='stop' && o.structure?.kind==='turret' && !o.hold && !o.wait &&
			!action.cast && !action.instantCast && !h.attackWindupTicks && !h.attackCooldownTicks &&
			!h.castLockTicksRemaining && !h.recallTicksRemaining && !h.teleportTicksRemaining;
		if (!waiting && move.mode!=='path_to' && move.mode!=='step_dir') return;
		const dest = waiting ? o.structure.position : move.mode==='path_to' ? move.target : {x:here.x+move.dir.x,y:here.y+move.dir.y};
		if (regroup && regroup.last!==ctx.tick) {
			const resume=regroup.last===ctx.tick-1 && dist(dest,regroup.tower.position)<=895 && rejoinWave(regroup.tower,action);
			if (resume) { action.move=resume; return; }
			regroup=undefined;
		}
		const hazards = o.threatTurrets.filter(t => !permittedSiege(t));
		if (blockedPush?.out) {
			const t=close.find(t=>t.id===blockedPush.id);
			if (t && ctx.tick<=blockedPush.until && move.mode==='path_to' && dist(dest,blockedPush.out)<1) return;
			if (t && ctx.tick<=blockedPush.until && (waiting || move.mode==='path_to') && dist(dest,t.position)<=895 &&
					!permittedSiege(t) && !siegeCover(t) && !action.cast && !h.attackWindupTicks) {
				action.move=pathTo(blockedPush.out); return;
			}
			blockedPush=undefined;
		}
		if (waiting) {
			const t=hazards.find(t=>t.id===o.structure.id);
			if (t) action.move=waitForCover(t,action);
			return;
		}
		if (bypass && move.mode==='path_to') {
			const t=close.find(t=>t.id===bypass.id);
			if (t && ctx.tick<=bypass.until && dist(dest,bypass.target)<1) return;
			if (!t || ctx.tick>bypass.until || dist(bypass.dest,dest)>600 || safeCover(t) || permittedSiege(t) ||
					dist(dest,t.position)<=895) bypass=undefined;
			else if (dist(here,bypass.target)>70 && ctx.nav.isWalkable(bypass.target) &&
					ctx.nav.findPath(here,bypass.target).length===1 &&
					!close.some(u=>segmentGap(here,bypass.target,u.position)<min(895,gapTo(u)))) {
				action.move=pathTo(bypass.target); return;
			} else {
				const leg=ctx.nav.findPath(here,dest)[0] || dest;
				if (segmentGap(here,leg,t.position)<895) {
					action.move=skirtTower(ctx,o,t,dest,bypass); return;
				}
				bypass=undefined;
			}
		}
		const siegeTower=move.mode==='path_to' && close.find(t => dist(t.position,dest)<1 && gapTo(t)<=980 && safeCover(t));
		if (!hazards.length && !siegeTower) return;
		const leg = move.mode==='path_to' ? ctx.nav.findPath(here,dest)[0] || dest : dest;
		const speed=max(12,h.stats.moveSpeed/10);
		const step=toward(here,leg,move.mode==='step_dir' ? speed : min(dist(here,leg),speed*2));
		if (siegeTower) {
			const next=toward(here,leg,min(dist(here,leg),speed));
			if (dist(next,siegeTower.position)<min(895,gapTo(siegeTower)) && !siegeCover(siegeTower,next) && diveWindow()?.t!==siegeTower) {
				action.move=waitForCover(siegeTower,action); return;
			}
		}
		for (const t of hazards) {
			if (dist(step,t.position)<=895 && dist(step,t.position)<gapTo(t)) {
				action.move=move.mode==='path_to' && dist(dest,t.position)>895 ? skirtTower(ctx,o,t,dest) : waitForCover(t,action);
				return;
			}
		}
	};
};
const macroData = {"lanePoints":{"top":[[1620,1620],[1350,2850],[1350,4580],[1350,7400],[1180,11250],[1350,12520],[1720,13380],[2180,13820],[2620,14280],[3480,14650],[4750,14820],[8600,14650],[11420,14650],[13150,14650],[14380,14380]],"mid":[[1620,1620],[2750,2750],[3940,3940],[5260,5260],[6600,6600],[8000,8000],[9400,9400],[10740,10740],[12060,12060],[13250,13250],[14380,14380]],"bot":[[1620,1620],[2850,1350],[4580,1350],[7400,1350],[11250,1180],[12520,1350],[13380,1720],[13820,2180],[14280,2620],[14650,3480],[14820,4750],[14650,8600],[14650,11420],[14650,13150],[14380,14380]]},"brushes":[[6198,9600],[9185,6463],[2267,11520],[10660,2167],[585,12898],[1540,14460],[3103,15415],[3238,7338],[3728,5668],[7900,3358],[6980,5205],[9803,6400],[6815,9538],[13733,4480],[5340,13833],[15415,3103],[14460,1540],[12898,585],[12763,8663],[12273,10333],[8100,12643],[9020,10795]],"enemyBases":{"blue":{"x":14380,"y":14380},"red":{"x":1620,"y":1620}},"pitPlans":{"blue":{"dragon":{"pitCenter":{"x":11750,"y":3650},"zoneChokes":[{"x":12561,"y":3965},{"x":11957,"y":4495},{"x":11177,"y":4304}],"ambushBrushes":[{"x":13733,"y":4480},{"x":9803,"y":6400},{"x":15415,"y":3103}],"visionLine":[{"x":13269,"y":4240},{"x":12138,"y":5233},{"x":10676,"y":4876}]},"baron":{"pitCenter":{"x":4250,"y":12350},"zoneChokes":[{"x":4879,"y":11749},{"x":5103,"y":12521},{"x":4599,"y":13147}],"ambushBrushes":[{"x":5340,"y":13833},{"x":6198,"y":9600},{"x":6815,"y":9538}],"visionLine":[{"x":5429,"y":11225},{"x":5877,"y":12445},{"x":4904,"y":13843}]}},"red":{"dragon":{"pitCenter":{"x":11750,"y":3650},"zoneChokes":[{"x":11121,"y":4251},{"x":10897,"y":3479},{"x":11401,"y":2853}],"ambushBrushes":[{"x":10660,"y":2167},{"x":9803,"y":6400},{"x":9185,"y":6463}],"visionLine":[{"x":10571,"y":4775},{"x":10123,"y":3555},{"x":11096,"y":2157}]},"baron":{"pitCenter":{"x":4250,"y":12350},"zoneChokes":[{"x":3439,"y":12035},{"x":4043,"y":11505},{"x":4823,"y":11696}],"ambushBrushes":[{"x":2267,"y":11520},{"x":6198,"y":9600},{"x":585,"y":12898}],"visionLine":[{"x":2731,"y":11760},{"x":3862,"y":10767},{"x":5324,"y":11124}]}}},"minionSpeed":17.5};
macroData.brushPoints = macroData.brushes.map(([x, y]) => ({ x, y }));
macroData.laneCurves = {};
for (const lane of ['top', 'mid', 'bot']) {
	const points = macroData.lanePoints[lane].map(([x, y]) => ({ x, y }));
	const lengths = [0];
	for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + dist(points[i - 1], points[i]));
	macroData.laneCurves[lane] = { points, lengths, total: lengths[lengths.length - 1] };
}
for (const side of ['blue', 'red']) {
	for (const pit of ['dragon', 'baron']) {
		const plan = macroData.pitPlans[side][pit];
		for (const arr of [plan.zoneChokes, plan.ambushBrushes, plan.visionLine]) {
			for (const p of arr) Object.freeze(p);
			Object.freeze(arr);
		}
		Object.freeze(plan.pitCenter);
		Object.freeze(plan);
	}
}
const bearing = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const offsetPt = (origin, angle, r) => ({ x: round(origin.x + r * Math.cos(angle)), y: round(origin.y + r * Math.sin(angle)) });
exports.macroTactics = ctx => {
	const { self, allies, sense } = ctx;
	const side = self.seatId[0] === 'B' ? 'blue' : 'red';
	const enemyBase = macroData.enemyBases[side];
	const waves = new Map();
	let corridorCache, anchorCache;
	const api = {
		waveStatus(lane) {
			const cached = waves.get(lane);
			if (cached) return cached;
			const curve = macroData.laneCurves[lane];
			function progress(pos) {
				let best = Infinity, segIdx = 0, bestT = 0;
				for (let i = 0; i < curve.points.length - 1; i++) {
					const a = curve.points[i], b = curve.points[i + 1], dx = b.x - a.x, dy = b.y - a.y;
					const len2 = dx * dx + dy * dy;
					const u = len2 ? max(0, min(1, ((pos.x - a.x) * dx + (pos.y - a.y) * dy) / len2)) : 0;
					const px = a.x + u * dx - pos.x, py = a.y + u * dy - pos.y, d2 = px * px + py * py;
					if (d2 < best) { best = d2; segIdx = i; bestT = u; }
				}
				const d = curve.lengths[segIdx] + bestT * (curve.lengths[segIdx + 1] - curve.lengths[segIdx]);
				return side === 'blue' ? d : curve.total - d;
			}
			const units = sense.minions.filter(m => m.lane === lane && m.hp > 0);
			const friends = units.filter(m => m.side === side);
			const carriers = [self, ...allies].filter(a => a.hp > 0 && (a.baronBuffTicksRemaining || 0) > 0);
			const structures = sense.structures.filter(s => s.hp > 0 && s.side !== side &&
				(s.kind === 'nexus' || s.lane === lane || s.lane === null));
			structures.sort((a, b) => progress(a.position) - progress(b.position));
			const target = structures[0];
			const front = friends.reduce((a, b) => !a || progress(b.position) > progress(a.position) ? b : a, undefined);
			const advance = front ? progress(front.position) : 0;
			const result = Object.freeze({
				lane, alliedCount: friends.length, enemyCount: units.length - friends.length,
				progressPermille: round(1000 * advance / curve.total),
				nextTargetStructureId: target?.id ?? null,
				etaToEnemyTowerTicks: target && front ? ceil(max(0, progress(target.position) - advance) / macroData.minionSpeed) : null,
				crashWindow: !!target && !!front && dist(front.position, target.position) <= 950,
				baronEmpoweredCount: friends.filter(m => carriers.some(c => dist(c.position, m.position) < 1350)).length,
			});
			waves.set(lane, result);
			return result;
		},
		flankCorridors(target) {
			const key = target.x + ',' + target.y;
			if (corridorCache?.key === key) return corridorCache.rows;
			const heading = bearing(target, enemyBase);
			const candidates = [...macroData.brushPoints, ...[-1, 1].flatMap(sign => [60, 85, 110].map(d =>
				offsetPt(target, heading + sign * d * Math.PI / 180, 900)))];
			const rows = candidates.flatMap(pos => {
				const radius = dist(target, pos);
				if (radius < 550 || radius > 1800) return [];
				const diff = bearing(target, pos) - heading;
				const angleDeg = round(Math.acos(max(-1, min(1, Math.cos(diff)))) * 180 / Math.PI);
				if (angleDeg < 60 || angleDeg > 120 || !ctx.nav.isWalkable(pos)) return [];
				const path = ctx.nav.findPath(self.position, pos);
				if (!path.length) return [];
				const pathDistance = round(path.reduce((sum, p, i) => sum + dist(i ? path[i - 1] : self.position, p), 0));
				const inBrush = ctx.nav.isBrush(pos);
				return [Object.freeze({
					pos: Object.freeze({ x: pos.x, y: pos.y }),
					side: Math.sin(diff) > 0 ? 'left' : 'right',
					angleDeg, pathDistance, inBrush, cutsRetreat: angleDeg < 90,
				})];
			}).sort((a, b) => Number(b.cutsRetreat) - Number(a.cutsRetreat) || Number(b.inBrush) - Number(a.inBrush) || a.pathDistance - b.pathDistance);
			corridorCache = { key, rows: Object.freeze(rows) };
			return corridorCache.rows;
		},
		scoreTeleportAnchors(target, mode = 'front') {
			const key = target.x + ',' + target.y + mode;
			if (anchorCache?.key === key) return anchorCache.rows;
			const rows = [];
			const towers = sense.structures.filter(s => s.kind === 'turret' && s.side !== side && s.hp > 0);
			const heading = bearing(target, enemyBase);
			function add(unit, kind, ticksRemaining) {
				const pos = unit.position, d = dist(pos, target);
				const behindEnemy = Math.cos(bearing(target, pos) - heading) > 0.5 && d >= 550 && d <= 1350;
				const nearbyEnemies = sense.visibleEnemies.filter(e => e.hp > 0 && dist(e.position, pos) <= 1200).length;
				const exposed = towers.some(t => dist(t.position, pos) <= 800 &&
					!sense.minions.some(m => m.side === side && m.hp > 0 && dist(m.position, t.position) <= 800) &&
					!allies.some(a => a.hp > 0 && a.id === t.aggroTargetId));
				const score = round(5000 - d + (mode === 'flank' && behindEnemy && kind === 'ward' && !exposed ? 4500 : 0)
					+ (mode === 'defend' && kind === 'turret' ? 600 : 0) - (exposed ? 3000 : 0) - nearbyEnemies * 60);
				rows.push(Object.freeze({
					unitId: unit.id, kind, position: Object.freeze({ x: pos.x, y: pos.y }),
					score, behindEnemy, ticksRemaining, nearbyEnemies,
				}));
			}
			for (const s of sense.structures) if (s.side === side && s.kind === 'turret' && s.hp > 0) add(s, 'turret', null);
			if (ctx.tick >= 12000) {
				for (const w of sense.wards) if (w.side === side && (w.ticksRemaining === null || w.ticksRemaining > 65)) add(w, 'ward', w.ticksRemaining);
				for (const m of sense.minions) if (m.side === side && m.hp > m.maxHp * 0.45) add(m, 'minion', null);
				for (const c of sense.companions || []) if (c.side === side && (c.expiresTick === undefined || c.expiresTick > ctx.tick))
					add(c, 'companion', c.expiresTick === undefined ? null : c.expiresTick - ctx.tick);
			}
			rows.sort((a, b) => b.score - a.score || (a.unitId < b.unitId ? -1 : a.unitId > b.unitId ? 1 : 0));
			anchorCache = { key, rows: Object.freeze(rows) };
			return anchorCache.rows;
		},
		pitTacticalPoints: pit => macroData.pitPlans[side][pit],
	};
	return Object.freeze(api);
};
