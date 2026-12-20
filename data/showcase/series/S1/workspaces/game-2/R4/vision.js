const {activate}=require('./survival'), {walkTo,stopMove,offset}=require('./teamfight');
const {min,max,abs,hypot} = Math;
const { wardSites } = require('@arena/sdk/map-data');
function wardBlocked(ctx,action,o) {
	const h=ctx.self;
	if (action.intentTag==='脱战补给') return true;
	const replaceableFarmAa=action.cast?.slot==='AA' && !h.attackWindupTicks &&
		(h.attackCooldownTicks>0 || !!o.preEpicRally);
	return !h.lolRules || !h.hp || h.attackWindupTicks || h.recallTicksRemaining || h.castLockTicksRemaining>0 ||
		action.shopOp || action.cast && !replaceableFarmAa || action.instantCast || action.move?.mode==='recall' ||
		o.laneDisengage && ctx.sense.visibleEnemies.some(e => e.hp && o.dist(h.position,e.position)<=900) ||
		o.towerEscape || o.returningToShop || o.secure || o.pitMode ||
		['Q','W','E','R'].some(k => h.skills[k].charging);
}
function clearWard(ctx,action,o,mem) {
	const h=ctx.self, here=h.position, d=o.dist;
	if (wardBlocked(ctx,action,o)) return;
	if (o.defense || o.threatened || o.target?.kind==='nexus' || h.resourceType==='ammo' && !h.resource) return;
	const range=h.stats.attackRange+36, approach=o.role==='support' || o.role==='jungle' || h.sweeperTicksRemaining>0;
	const approachDistance=approach ? (o.role==='support' && h.sweeperTicksRemaining && !o.focus ? 675 : 400) : 0;
	const unsafe=p=>ctx.sense.visibleEnemies.some(e=>e.hp && d(p,e.position)<=950);
	if (o.tower && !o.cover && d(here,o.tower.position)<=900 ||
			unsafe(here)) return;
	function reachable(ward) {
		if (!o.safeLanding(ward.position) || !ctx.nav.isWalkable(ward.position)) return false;
		const path=ctx.nav.findPath(here,ward.position);
		if (!path.length || !o.safeLanding(path[0])) return false;
		let from=here, remaining=approachDistance;
		for (const to of path) {
			const dx=to.x-from.x, dy=to.y-from.y, length=hypot(dx,dy);
			if (!length) continue;
			const along=((ward.position.x-from.x)*dx+(ward.position.y-from.y)*dy)/length;
			const step=max(0,min(along,length,remaining))/length;
			if (hypot(from.x+dx*step-ward.position.x,from.y+dy*step-ward.position.y)<=range) return true;
			if (length>=remaining) break;
			remaining-=length; from=to;
		}
		return false;
	}
	let ward, gap=Infinity;
	for (const candidate of ctx.sense.wards) {
		const distance=d(here,candidate.position);
		if (candidate.side===o.side || distance>=gap || distance>range+approachDistance ||
				unsafe(candidate.position)) continue;
		if (distance>range && Object.values(ctx.sense.lastSeenEnemies).some(e =>
				e.elapsedTicks<20 && d(candidate.position,e.position)<=950)) continue;
		if (distance<=range ? h.attackCooldownTicks && mem.clearWard!==candidate.id : !reachable(candidate)) continue;
		ward=candidate; gap=distance;
	}
	if (!ward) return;
	if (gap<=range) {
		action.move=stopMove();
		if (!h.attackCooldownTicks) action.cast={slot:'AA',targetUnitId:ward.id};
	} else action.move=walkTo(ward.position);
	mem.clearWard=ward.id;
	action.intentTag='排除敌方视野';
	return true;
}
function vision(ctx,action,o,mem) {
	const h=ctx.self, here=h.position, d=o.dist;
	if (wardBlocked(ctx,action,o)) return;
	const escort=o.role==='support' && h.hp>=h.maxHp*0.6 && ctx.allies.some(a=>a.hp>a.maxHp*0.5 && d(a.position,here)<900);
	if (o.nearFountain || ctx.tick<(mem.checkWard || 0) ||
			ctx.sense.visibleEnemies.some(e => e.hp && d(here,e.position)<(escort ? max(500,e.attackRange+90) : 800))) return;
	mem.checkWard=ctx.tick+20;
	if (h.heraldEye && h.hp>h.maxHp*0.45 && !o.activePit && !o.defense) {
		const escort=ctx.sense.minions.find(m=>m.side===o.side && m.hp>0 && d(here,m.position)<=1000 &&
			o.knownTurrets.some(t=>(t.id.includes('-'+m.lane+'-') || t.id.includes('-gate-')) &&
				d(m.position,t.position)<=1750));
		if (escort) { action.cast={slot:'WARD',targetPos:escort.position}; return; }
	}
	let item=h.inventory.find(i => i && !i.cooldownTicks && (i.itemId==='control_ward' ||
		h.supportWardCharges>0 && (i.itemId==='runic_compass' || i.itemId==='bounty_of_worlds')));
	if (!item && (!h.wardCharges || h.heraldEye)) return;
	const wards=ctx.sense.wards, oracle=!h.heraldEye && h.trinket==='oracle_lens' && h.wardCharges>0;
	const dir=o.side==='blue'?1:-1, river=abs(here.x+here.y-16000)<1600;
	const open=p=>ctx.nav.isWalkable(p) && !wards.some(w=>w.side===o.side && d(w.position,p)<min(850,w.visionRadius)) &&
		!ctx.sense.structures.some(t=>t.kind==='turret' && t.hp && d(t.position,p)<(t.side===o.side?700:850)) &&
		!(o.role==='support' && (p.x+p.y-16000)*dir < -4000 && !ctx.nav.isBrush(p) &&
			!Object.values(ctx.sense.lastSeenEnemies).some(e=>e.elapsedTicks<200 && d(e.position,p)<1300));
	let aim,best=Infinity,approachWard=false;
	if (!o.request && !o.defense && !o.threatened && !(o.structure && d(here,o.structure.position)<=1500 && (o.siege || o.structureCover || o.waveCrashed && !o.visionPit)) && ['support','jungle','mid','bot'].includes(o.role) &&
			(o.visionPit || o.preEpicPit || o.waveCrashed || o.role==='bot' && river) && (!oracle || item)) {
		const plan=require('@arena/sdk/tower-safety').macroTactics(ctx).pitTacticalPoints(o.visionPit || (o.lane==='top'?'baron':'dragon'));
		const botRange=o.preEpicPit && item?.itemId==='control_ward' ? 600 : 550;
		aim=[...plan.ambushBrushes,...plan.visionLine].filter(p=>open(p) && (o.role!=='bot' || d(p,here)<=botRange)).sort((a,b)=>d(a,here)-d(b,here))[0];
		approachWard=aim && d(aim,here)>600 && o.role!=='bot';
	}
	if (!aim) for (const site of wardSites) {
		const distance=d(here,site);
		if (distance>880) continue;
		const wardRange=o.role==='bot' ? 550 : item?.itemId==='control_ward' ? 595 : 645;
		const p=distance<=wardRange ? site : offset(here,site,wardRange);
		if (distance>wardRange && !ctx.nav.isBrush(p) || !open(p)) continue;
		const cost=distance-(ctx.nav.isBrush(p)?360:0)-(abs(p.x+p.y-16000)<1400?200:0);
		if (cost<best) {aim=p; best=cost;}
	}
	if (!aim && o.role==='bot') {
		const gap=max(1,hypot(10620-here.x,5380-here.y));
		const wardRange=o.role==='bot' ? 550 : item?.itemId==='control_ward' ? 595 : 645;
		const laneWard={x:Math.round(here.x+(10620-here.x)*min(wardRange-5,gap)/gap),y:Math.round(here.y+(5380-here.y)*min(wardRange-5,gap)/gap)};
		const brush=wardSites.filter(p=>{
			const distance=d(here,p);
			return distance>=350 && distance<=550 && ctx.nav.isBrush(p);
		}).sort((a,b)=>d(here,a)-d(here,b))[0];
		const pit=o.visionPit || o.preEpicPit || (o.lane==='top'?'baron':'dragon');
		const center=pit==='baron'?{x:4250,y:12350}:{x:11750,y:3650};
		const dragon=offset(here,center,min(wardRange-5,d(here,center)));
		aim=[laneWard,brush,dragon].filter(p=>p && d(here,p)<=wardRange && open(p))[0];
	}
	if (!aim && o.role==='bot' && (o.preEpicEta<=1200 || o.visionPit || o.preEpicPit || river)) {
		const plan=require('@arena/sdk/tower-safety').macroTactics(ctx).pitTacticalPoints(o.visionPit || o.preEpicPit || (o.lane==='top'?'baron':'dragon'));
		const ownOpen=p=>ctx.nav.isWalkable(p) &&
			!wards.some(w=>w.owner===h.seatId && w.kind==='stealth' && d(w.position,p)<min(850,w.visionRadius || 850)) &&
			!ctx.sense.structures.some(t=>t.kind==='turret' && t.hp && t.side!==o.side && d(t.position,p)<850);
		aim=[...plan.ambushBrushes,...plan.visionLine]
			.filter(p=>d(here,p)>=350 && d(here,p)<=550 && ownOpen(p))
			.sort((a,b)=>d(a,here)-d(b,here))[0];
	}
	if (!aim && (river || o.role==='support')) aim=[[1,1],[1,-1],[-1,1],[0,0]]
		.map(([x,y])=>({x:here.x+400*x*dir,y:here.y+400*y*dir})).find(p=>open(p) &&
			(ctx.nav.isBrush(p) || !ctx.sense.minions.some(m=>m.side===o.side && d(m.position,p)<850)));
	if (oracle && (!item || !aim) && (o.atPit || river || ctx.nav.isBrush(here)) && !h.sweeperTicksRemaining) {
		action.cast={slot:'WARD',targetPos:here}; return;
	}
	if (aim && item?.itemId==='control_ward' && o.role==='support' &&
			!wardSites.slice(-2).some(p=>d(p,aim)<=730) &&
			(!ctx.nav.isBrush(aim) || abs(aim.x+aim.y-16000)>2800)) {
		if (!h.heraldEye && h.trinket==='stealth_ward' && h.wardCharges) item=undefined;
		else return;
	}
	if (!aim || !item && oracle || (item ? item.itemId!=='control_ward' : h.trinket==='stealth_ward') &&
			wards.filter(w=>w.owner===h.seatId && w.kind==='stealth' && w.ticksRemaining>200).length>=3) return;
	if (approachWard) { action.move=walkTo(aim); mem.checkWard=ctx.tick+1; return; }
	action.cast=item ? activate(item.itemId,aim) : {slot:'WARD',targetPos:aim};
}
module.exports = { clearWard, vision };
