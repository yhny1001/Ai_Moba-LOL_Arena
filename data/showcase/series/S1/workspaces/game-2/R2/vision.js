const {activate}=require('./survival'), {walkTo,stopMove,offset}=require('./teamfight');
const {min,max,abs,hypot} = Math;
const { wardSites } = require('@arena/sdk/map-data');
function wardBlocked(ctx,action,o,pitSetup) {
	const h=ctx.self;
	if (action.intentTag==='脱战补给' || o.lanePhase && o.waveToCollect && o.holdForFarm &&
			o.role!=='support' && action.move?.mode==='path_to') return true;
	return !h.lolRules || !h.hp || h.attackWindupTicks || h.recallTicksRemaining || h.castLockTicksRemaining>0 ||
		action.shopOp || action.cast || action.instantCast || action.move?.mode==='recall' ||
		o.laneDisengage || o.towerEscape || o.returningToShop || o.secure ||
		// 只有插眼路径放宽 burn（我方独占开怪/走向坑口）：被拉出坑的战斗插眼与排眼仍全禁，
		// 否则 preEpic 到位后 pitMode 一置真就把资源前 45s 的坑周布控整条掐断（0 实眼节点）。
		(pitSetup ? o.contestedPit || o.pitMode === 'peel' || o.pitMode === 'steal' : o.pitMode) ||
		['Q','W','E','R'].some(k => h.skills[k].charging);
}
function clearWard(ctx,action,o,mem) {
	const h=ctx.self, here=h.position, d=o.dist;
	if (wardBlocked(ctx,action,o)) return;
	if (o.defense || o.threatened || o.target?.kind==='nexus' ||
			(o.holdForFarm && o.role!=='support') || h.resourceType==='ammo' && !h.resource) return;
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
	if (wardBlocked(ctx,action,o,true)) return;
	const escort=o.role==='support' && h.hp>=h.maxHp*0.6 && ctx.allies.some(a=>a.hp>a.maxHp*0.5 && d(a.position,here)<900);
	// 独立 preEpic：不依赖 teamfight.field 写 o.visionPit，直接从公开史诗计时自建坑侧目标。
	let preEpic, objectiveUrgent=false;
	if (o.role==='jungle' || o.role==='support') {
		const pitOf={baron:'baron',voidgrubs:'baron',herald:'baron',elder_dragon:'dragon',elemental_dragon:'dragon'};
		const centers={baron:{x:4250,y:12350},dragon:{x:11750,y:3650}};
		for (const ep of ctx.sense.public?.epics || []) {
			const plan=pitOf[ep.kind];
			if (!plan || ep.status==='retired') continue;
			// 首刷 grubs/herald/baron 只有 spawnTick/nextSpawnTick：与 macro/comms/jungle 统一兜底，
			// 否则 preEpic 永远为空，刷新前 30s 坑侧不会提前落眼（G1 15:23 / G2 19:22 等 0 实眼节点）。
			const at=ep.respawnTick ?? ep.spawnTick ?? ep.nextSpawnTick;
			const eta=at!=null ? at-ctx.tick : Infinity;
			const majorEp=ep.kind==='baron'||ep.kind==='elder_dragon';
			const spawning=eta>=0 && eta<=600 && (majorEp || ctx.tick>=9000) && d(here,centers[plan])<=5200;
			const alive=ep.status==='alive' && d(here,centers[plan])<=2600;
			if (!spawning && !alive) continue;
			if (!preEpic || eta<preEpic.eta) preEpic={plan,eta};
		}
	}
	const pitSetup=o.role==='jungle' && (o.visionPit && (o.visionPitEta ?? 9999)<=600 || preEpic);
	// 坑口窗口内只按契约坐标落眼，不退回 wardSites/河道默认点（施法点 bot_lane→落点 blue_jungle 的假放）。
	const pitNow=o.role==='jungle' && (preEpic && preEpic.eta<=900 || o.visionPit && (o.visionPitEta ?? 9999)<=900);
	if (o.nearFountain || o.threatened && !escort && !pitSetup || ctx.tick<(mem.checkWard || 0) ||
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
	const trinketWard=!h.heraldEye && (h.trinket==='stealth_ward' || h.trinket==='farsight_alteration') && h.wardCharges>0;
	const wards=ctx.sense.wards, oracle=!h.heraldEye && h.trinket==='oracle_lens';
	if (!item && !trinketWard && !oracle) return;
	const dir=o.side==='blue'?1:-1, river=abs(here.x+here.y-16000)<1600;
	const open=p=>ctx.nav.isWalkable(p) && !wards.some(w=>w.side===o.side && d(w.position,p)<min(850,w.visionRadius)) &&
		!ctx.sense.structures.some(t=>t.kind==='turret' && t.hp && d(t.position,p)<(t.side===o.side?700:850)) &&
		!(o.role==='support' && (p.x+p.y-16000)*dir < -4000 && !ctx.nav.isBrush(p) &&
			!Object.values(ctx.sense.lastSeenEnemies).some(e=>e.elapsedTicks<200 && d(e.position,p)<1300));
	let aim,best=Infinity;
	const pitCall=o.request?.intent==='CONTEST_DRAGON' || o.request?.intent==='START_BARON';
	if ((!o.request || pitCall) && !o.defense && (!o.threatened || pitSetup) && !(o.structure && d(here,o.structure.position)<=1500 && (o.siege || o.structureCover || o.waveCrashed && !o.visionPit && !preEpic)) && ['support','jungle','mid'].includes(o.role) &&
			(o.visionPit || preEpic || o.waveCrashed) && (!oracle || item)) {
		const plan=require('@arena/sdk/tower-safety').macroTactics(ctx).pitTacticalPoints(o.visionPit || preEpic?.plan || (o.lane==='top'?'baron':'dragon'));
		const spots=[...(o.preEpicEntry ? [o.preEpicEntry] : []),...plan.ambushBrushes,...plan.visionLine].filter(p=>open(p) && o.safeLanding(p) &&
			!ctx.sense.visibleEnemies.some(e=>e.hp && d(p,e.position)<=900));
		const held=mem.objectiveWardTarget;
		aim=held && spots.some(p=>p.x===held.x && p.y===held.y) ? held : spots.sort((a,b)=>d(a,here)-d(b,here))[0];
		// Gen22 回归根因：preEpic 眼位把我从野区拉走 5200 码，CS@10 78→67.6。只在近距且不抢首轮清野时才走路插眼。
		// 插眼不得把我从清野/回防路径上拉走：有野怪目标（河蟹除外）或基地告急时不步行去远端眼位。
		// 资源前 30s：即使正在清野/接线，也先走向坑侧可行走眼点，到达射程后再放，不做超距 clamp 假放。
		objectiveUrgent=(preEpic && preEpic.eta<=600 || o.visionPit && (o.visionPitEta ?? 9999)<=600) &&
			!o.defense && !o.criticalBase && !ctx.sense.visibleEnemies.some(e=>e.hp && d(here,e.position)<=900);
		// Gen31 回归根因：objectiveUrgent 越过 firstClear/clearingCamp，首轮清野被拉去 2200 码外插眼（G3 CS@10=51、vis=84）。
		const clearingNow=o.role==='jungle' && (o.firstClear || o.clearingCamp);
		if (aim && d(aim,here)>600 && (d(aim,here)<=1200 || objectiveUrgent && d(aim,here)<=2200) &&
				!clearingNow &&
				(objectiveUrgent || !o.firstClear && !o.clearingCamp && !o.farmFirst) &&
				!o.criticalBase && !o.defense && (objectiveUrgent || !o.obj || o.obj.kind==='scuttle') &&
				!(o.role==='jungle' && o.firstClear && !preEpic)) { mem.objectiveWardTarget=aim; action.move=walkTo(aim); mem.checkWard=ctx.tick+10; return; }
		mem.objectiveWardTarget=undefined;
	}
	if (!aim && !pitNow) for (const site of wardSites) {
		const distance=d(here,site);
		if (distance>880) continue;
		const p=distance<=600 ? site : offset(here,site,595);
		if (distance>600 && !ctx.nav.isBrush(p) || !open(p)) continue;
		const cost=distance-(ctx.nav.isBrush(p)?360:0)-(abs(p.x+p.y-16000)<1400?200:0);
		if (cost<best) {aim=p; best=cost;}
	}
	if (!aim && !pitNow && (river || o.role==='support')) aim=[[1,1],[1,-1],[-1,1],[0,0]]
		.map(([x,y])=>({x:here.x+400*x*dir,y:here.y+400*y*dir})).find(p=>open(p) &&
			(ctx.nav.isBrush(p) || !ctx.sense.minions.some(m=>m.side===o.side && d(m.position,p)<850)));
	if (oracle && (!item || !aim) && (o.atPit || river || ctx.nav.isBrush(here)) && !h.sweeperTicksRemaining &&
			ctx.tick >= (mem.oracleUntil || 0)) {
		mem.oracleUntil = ctx.tick+1500;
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
	// 取整后仍可能越界（63 次插眼被拒）：用取整坐标的精确平方距离校验，并留 4 码余量。
	if (aim) {
		const limit=(item?.itemId==='control_ward' ? 600 : h.trinket==='farsight_alteration' ? 4000 : 650)-4;
		const dx=aim.x-here.x, dy=aim.y-here.y;
		if (dx*dx+dy*dy > limit*limit) {
			if (objectiveUrgent || pitNow) return;
			const pull=offset(here,aim,limit);
			// 假放防呆：夹取后落点偏离原目标>800u 或不可行走/非开放点，一律不消耗眼位。
			if (d(pull,aim)>800 || !ctx.nav.isWalkable(pull) || !open(pull) || !o.safeLanding(pull)) return;
			aim=pull;
		}
	}
	action.cast=item ? activate(item.itemId,aim) : trinketWard ? {slot:'WARD',targetPos:aim} : undefined;
}
module.exports = { clearWard, vision };
