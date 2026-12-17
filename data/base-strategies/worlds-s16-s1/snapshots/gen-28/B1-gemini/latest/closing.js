// Convert a numbers advantage into a push. Check the lane, escort the wave and budget the walk,
// clearing time and siege against public respawn timers. Only commit to base targets we can finish.
// This module belongs to the seat: tune it, rewrite it, or delete the hook at the end of index.js.
const SITES = {"blue-nexus":[1620,1620,"nexus"],"blue-top-outer":[1180,11250,"outer"],"blue-top-inner":[1350,7400,"inner"],"blue-top-inhibitor":[1350,4580,"inhibitor"],"blue-top-crystal":[1350,3780,"crystal"],"blue-mid-outer":[6550,6680,"outer"],"blue-mid-inner":[5260,5260,"inner"],"blue-mid-inhibitor":[3940,3940,"inhibitor"],"blue-mid-crystal":[3420,3420,"crystal"],"blue-bot-outer":[11250,1180,"outer"],"blue-bot-inner":[7400,1350,"inner"],"blue-bot-inhibitor":[4580,1350,"inhibitor"],"blue-bot-crystal":[3780,1350,"crystal"],"blue-gate-1":[1950,2380,"gate"],"blue-gate-2":[2380,1950,"gate"],"red-nexus":[14380,14380,"nexus"],"red-bot-outer":[14820,4750,"outer"],"red-bot-inner":[14650,8600,"inner"],"red-bot-inhibitor":[14650,11420,"inhibitor"],"red-bot-crystal":[14650,12220,"crystal"],"red-mid-outer":[9450,9320,"outer"],"red-mid-inner":[10740,10740,"inner"],"red-mid-inhibitor":[12060,12060,"inhibitor"],"red-mid-crystal":[12580,12580,"crystal"],"red-top-outer":[4750,14820,"outer"],"red-top-inner":[8600,14650,"inner"],"red-top-inhibitor":[11420,14650,"inhibitor"],"red-top-crystal":[12220,14650,"crystal"],"red-gate-1":[14050,13620,"gate"],"red-gate-2":[13620,14050,"gate"]};
const DURABILITY = {"outer":[9000,60,60,0],"inner":[5000,60,60,0],"inhibitor":[4750,60,60,3],"gate":[3500,60,60,6],"crystal":[4000,20,0,15],"nexus":[5500,20,0,20]};
const LANES = ["top","mid","bot"];
const ROUTES = {"top":[{"x":1620,"y":1620},{"x":1350,"y":2850},{"x":1350,"y":4580},{"x":1350,"y":7400},{"x":1180,"y":11250},{"x":1350,"y":12520},{"x":1720,"y":13380},{"x":2180,"y":13820},{"x":2620,"y":14280},{"x":3480,"y":14650},{"x":4750,"y":14820},{"x":8600,"y":14650},{"x":11420,"y":14650},{"x":13150,"y":14650},{"x":14380,"y":14380}],"mid":[{"x":1620,"y":1620},{"x":2750,"y":2750},{"x":3940,"y":3940},{"x":5260,"y":5260},{"x":6600,"y":6600},{"x":8000,"y":8000},{"x":9400,"y":9400},{"x":10740,"y":10740},{"x":12060,"y":12060},{"x":13250,"y":13250},{"x":14380,"y":14380}],"bot":[{"x":1620,"y":1620},{"x":2850,"y":1350},{"x":4580,"y":1350},{"x":7400,"y":1350},{"x":11250,"y":1180},{"x":12520,"y":1350},{"x":13380,"y":1720},{"x":13820,"y":2180},{"x":14280,"y":2620},{"x":14650,"y":3480},{"x":14820,"y":4750},{"x":14650,"y":8600},{"x":14650,"y":11420},{"x":14650,"y":13150},{"x":14380,"y":14380}]};
const HZ = 20;
const GATE_RESPAWN_TICKS = 180 * HZ;
const GATE_RESPAWN_SHARE = 0.4;
const BACKDOOR_SHARE = 0.2;
const MELEE_TURRET_SHARE = 1.2;
const MELEE_RANGE = 400;
const ESCORT_RADIUS = 900;
const STRUCTURE_RADIUS = 100;
const HERO_RADIUS = 43;
const TURRET_STAGING = 1000;
const DEFENDER_RADIUS = 1500;
const RALLY_DISTANCE = 2000;
const GROUP_RADIUS = 2400;
const WAVE_LEAD_DISTANCE = 1200;
const MINION_SPEED = 17.5;
const FIT_SHARE = 0.4;
const COMMIT_MARGIN = 5 * HZ;
const DIVE_TICKS = 4 * HZ;
const PATH_SLACK = 1.15;
const KEEP = ['levelUpSkill', 'shopOp', 'commsOp', 'spellbookSwap', 'instantCast'];

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const toward = (from, to, gap) => {
	const d = dist(from, to) || 1;
	return {x: Math.round(from.x + (to.x - from.x) * gap / d), y: Math.round(from.y + (to.y - from.y) * gap / d)};
};
const at = id => ({x: SITES[id][0], y: SITES[id][1]});
const tierOf = id => SITES[id][2];
const isTurret = id => tierOf(id) !== 'crystal' && tierOf(id) !== 'nexus';

function remember(ctx, mem, foe) {
	for (const s of ctx.sense.structures) {
		if (s.side === foe) mem.seen.set(s.id, {hp: s.hp, maxHp: s.maxHp, tick: ctx.tick});
	}
}

function gateRespawn(ctx, id) {
	let fell = -Infinity;
	for (const e of ctx.sense.public.structureFeed) if (e.id === id && e.tick > fell) fell = e.tick;
	return fell + GATE_RESPAWN_TICKS;
}

function standing(ctx, mem, id) {
	const unit = ctx.sense.structures.find(s => s.id === id);
	if (unit) return unit.hp > 0;
	const pub = ctx.sense.public, tier = tierOf(id);
	if (tier === 'nexus') return true;
	if (tier === 'crystal') return !pub.inhibitors.some(i => i.id === id && i.respawnTick > ctx.tick);
	if (tier === 'gate') return ctx.tick >= gateRespawn(ctx, id);
	const seen = mem.seen.get(id);
	return !pub.structureFeed.some(e => e.id === id) && !(seen && seen.hp === 0);
}

function health(ctx, mem, id) {
	const unit = ctx.sense.structures.find(s => s.id === id);
	if (unit) return unit.hp;
	const dur = DURABILITY[tierOf(id)], seen = mem.seen.get(id);
	if (tierOf(id) === 'gate' && gateRespawn(ctx, id) > (seen?.tick ?? -1)) return Math.ceil(dur[0] * GATE_RESPAWN_SHARE);
	if (!seen?.hp) return dur[0];
	return Math.min(seen.maxHp, seen.hp + (ctx.tick - seen.tick) / HZ * dur[3]);
}

// Conservative team estimate using public stats. Ignore penetration and on-hit bonuses.
function siegeRate(a, id) {
	const raw = a.stats.attackDamage + Math.floor(0.6 * a.stats.abilityPower);
	const dur = DURABILITY[tierOf(id)];
	let share = 100 / (100 + Math.max(dur[1], dur[2]));
	if (isTurret(id) && a.stats.attackRange < MELEE_RANGE) share *= MELEE_TURRET_SHARE;
	return Math.floor(raw * share) * a.stats.attacksPerThousandTicks / 1000;
}

function targets(ctx, mem, foe) {
	const up = id => standing(ctx, mem, id);
	const open = LANES.filter(l => !up(foe + '-' + l + '-crystal'));
	if (open.length) {
		const gates = [foe + '-gate-1', foe + '-gate-2'];
		const live = gates.filter(up);
		// The last open lane must stay open until impact. Either gate can shield the Nexus again.
		const until = Math.max(...ctx.sense.public.inhibitors.filter(i => i.id.startsWith(foe + '-')).map(i => i.respawnTick));
		if (live.length) return live.map(id => ({id, lanes: open, until}));
		return [{id: foe + '-nexus', lanes: open, until: Math.min(until, ...gates.map(id => gateRespawn(ctx, id)))}];
	}
	const reachable = [];
	for (const l of LANES) {
		const pre = foe + '-' + l + '-';
		const tier = ['outer','inner','inhibitor'].find(t => up(pre + t)) || 'crystal';
		const laneTower = tier === 'outer' || tier === 'inner';
		if (!laneTower || ctx.tick >= 14 * 60 * HZ)
			reachable.push({id: pre + tier, lanes: [l], laneTower, until: Infinity});
	}
	return reachable;
}

function homeDefense(ctx, side) {
	const home = ctx.sense.structures.filter(s => s.side === side && s.hp > 0 && s.tier !== 'outer' && s.tier !== 'inner');
	let tower;
	for (const m of ctx.sense.minions) {
		if (m.side === side || !m.hp) continue;
		const site = home.find(s => m.targetId === s.id || dist(m.position, s.position) <= ESCORT_RADIUS &&
			(m.kind === 'super' || s.kind !== 'turret' || s.tier === 'nexus'));
		if (!site) continue;
		if (m.kind === 'super' || site.tier !== 'inhibitor' || tower && tower.id !== site.id) return { urgent: true };
		tower = site;
	}
	if (ctx.sense.visibleEnemies.some(e => e.hp > 0 && home.some(s =>
		dist(e.position, s.position) <= (tower ? GROUP_RADIUS : (e.attackRange || 0) + STRUCTURE_RADIUS)))) return { urgent: true };
	if (!tower) return;
	// A single wave on an inhibitor turret needs a defender. Keep an ally already
	// recalling or at home on that job instead of recruiting another on each tick.
	const alive = [ctx.self, ...ctx.allies].filter(a => a.hp > 0).sort((a, b) =>
		dist(a.position, tower.position) - dist(b.position, tower.position) || (a.seatId < b.seatId ? -1 : 1));
	const reserve = alive.find(a => a.recallTicksRemaining || dist(a.position, tower.position) <= GROUP_RADIUS) || alive[0];
	return { reserve: reserve.seatId };
}

function plan(ctx, mem, side, foe) {
	const down = Object.values(ctx.sense.public.enemyRespawnTicks).filter(t => t > 0).sort((a, b) => a - b);
	if (down.length < 2) return;
	const alive = 5 - down.length;
	const ownLiving = [ctx.self, ...ctx.allies].filter(a => a.hp > 0).length;
	const hasBaron = [ctx.self, ...ctx.allies].some(a => a.hp > 0 && (a.baronBuffTicksRemaining || 0) > 0);
	const fit = [ctx.self, ...ctx.allies].filter(a => a.hp >= a.maxHp * FIT_SHARE && !a.recallTicksRemaining && !a.teleportTicksRemaining);
	const minFit = Math.max(2, Math.min(ownLiving, alive + (hasBaron ? 0 : 1)));
	if (fit.length < minFit) return;
	let cx = 0, cy = 0;
	for (const a of fit) {
		cx += a.position.x;
		cy += a.position.y;
	}
	const center = {x: cx / fit.length, y: cy / fit.length};
	const score = t => (tierOf(t.id) === 'crystal' ? 0 : t.laneTower ? 20000 : 10000) +
		health(ctx, mem, t.id) + dist(center, at(t.id)) - (mem.target === t.id ? 800 : 0);
	const options = targets(ctx, mem, foe).sort((a, b) => score(a) - score(b));
	if (!options.length) return;
	const defense = homeDefense(ctx, side);
	for (const target of options) {
		if (defense && target.laneTower) continue;
		// A group already at the enemy base can race. Never recruit or count seats still defending home.
		const group = !defense ? fit : defense.urgent ? fit.filter(a => dist(a.position, at(target.id)) <= GROUP_RADIUS)
			: fit.filter(a => a.seatId !== defense.reserve);
		const isBaseTarget = tierOf(target.id) === 'gate' || tierOf(target.id) === 'nexus';
		const minGroup = Math.max(2, Math.min(fit.length, alive + (hasBaron || isBaseTarget ? 0 : 1)));
		if (group.length < minGroup) continue;
		const action = push(ctx, mem, side, down, group, target, minGroup);
		if (action) return action;
	}
}

// Follow the map's lane polyline around the side-lane bends. A straight line through
// the jungle underestimates how long the wave takes to reach the tower.
function laneDistance(lane, a, b) {
	const route = ROUTES[lane];
	function along(p) {
		let best = Infinity, distance = 0, progress = 0;
		for (let i = 1; i < route.length; i++) {
			const u = route[i-1], v = route[i], x = v.x-u.x, y = v.y-u.y;
			const length = Math.hypot(x,y);
			const t = Math.max(0,Math.min(1,((p.x-u.x)*x+(p.y-u.y)*y)/(length*length)));
			const gap = Math.hypot(p.x-u.x-t*x,p.y-u.y-t*y);
			if (gap < best) { best = gap; progress = distance + t*length; }
			distance += length;
		}
		return progress;
	}
	return Math.max(dist(a,b),Math.abs(along(a)-along(b)));
}

function wavePlan(ctx, side, target, pos) {
	let lead, gap = Infinity;
	for (const m of ctx.sense.minions) {
		if (!m.hp || m.side !== side || m.nextHitDamage >= m.hp && m.nextHitTicks <= 3) continue;
		const d = dist(m.position,pos);
		if (d <= ESCORT_RADIUS) return {eta:0};
		if (d < gap && target.lanes.includes(m.lane)) { lead = m; gap = d; }
	}
	if (!lead) return {eta:Infinity};
	let blocker;
	for (const m of ctx.sense.minions) {
		if (!m.hp || m.side === side || dist(m.position,lead.position) > 950 ||
			dist(m.position,pos) < TURRET_STAGING) continue;
		if (m.id !== lead.targetId && m.targetId !== lead.id && dist(m.position,pos) > gap + 120) continue;
		if (!blocker || m.id === lead.targetId || blocker.id !== lead.targetId && m.hp < blocker.hp) blocker = m;
	}
	const eta = (laneDistance(lead.lane,lead.position,pos)-ESCORT_RADIUS)*PATH_SLACK/MINION_SPEED;
	return {eta, lead, blocker, gap};
}

function push(ctx, mem, side, down, fit, target, minNeed) {
	const pos = at(target.id), hp = health(ctx, mem, target.id), turret = isTurret(target.id);
	const wave = turret ? wavePlan(ctx,side,target,pos) : {eta:0};
	if (target.laneTower && !wave.lead && wave.eta) return;
	const crew = fit.map(a => {
		const gap = Math.max(0, dist(a.position, pos) - a.stats.attackRange - STRUCTURE_RADIUS);
		const walk = gap * PATH_SLACK / Math.max(1, a.stats.moveSpeed / 10);
		return {a, eta: Math.max(walk, a.attackCooldownTicks), rate: siegeRate(a, target.id)};
	}).sort((x, y) => x.eta - y.eta || (x.a.seatId < y.a.seatId ? -1 : 1));
	const alive = 5 - down.length, margin = mem.target === target.id ? 0 : COMMIT_MARGIN;
	const minN = Math.max(1, minNeed ?? alive + 1);
	for (let n = crew.length; n >= minN; n--) {
		const idx = Math.max(0, Math.min(down.length - 1, n - alive - 1));
		const end = Math.min(down[idx], target.until - ctx.tick) - margin;
		if (crew[n - 1].eta >= end) continue;
		const team = crew.slice(0, n);
		// Only count damage after each ally can arrive, while our two-player advantage holds.
		const capacity = (start, limit) => team.reduce((sum, c) => sum + Math.max(0, limit - Math.max(start, c.eta)) * c.rate, 0);
		const ready = crew[Math.min(n, 3) - 1].eta;
		let escortEta = wave.eta, escorts;
		if (wave.lead && (wave.blocker || wave.gap > 3500)) {
			const meet = (wave.blocker || wave.lead).position;
			const helpers = team.map(({a}) => ({a, eta: Math.max(0, dist(a.position,meet)-a.stats.attackRange) *
				PATH_SLACK / Math.max(1,a.stats.moveSpeed/10)}))
				.sort((x,y) => x.eta-y.eta || (x.a.seatId < y.a.seatId ? -1 : 1)).slice(0,2);
			escorts = helpers.map(c => c.a.seatId);
			if (wave.blocker) {
				const rate = helpers.reduce((sum,c) => sum+c.a.stats.attackDamage*c.a.stats.attacksPerThousandTicks/1000,0);
				escortEta += helpers[1].eta + wave.blocker.hp/Math.max(1,rate);
			}
		}
		const result = wait => ({id: target.id, pos, seats: team.map(c => c.a.seatId), wait, wave, escorts});
		const start = Math.max(ready, escortEta);
		const damage = capacity(start,end);
		const baseObjective = tierOf(target.id) === 'gate' || tierOf(target.id) === 'nexus';
		if (damage >= hp || target.laneTower && end - start >= 3*HZ && damage >= hp * 0.2 ||
				baseObjective && team.length >= 3 && end - start >= 4*HZ && damage >= hp * 0.2)
			return result(escortEta > 0);
		if (target.laneTower || !turret || !escortEta) continue;
		const limit = alive === 0 ? Math.min(end, down[0] - margin) : Math.min(end, ready + DIVE_TICKS);
		if (capacity(ready, limit) * BACKDOOR_SHARE >= hp) return result(false);
	}
}

const FARM_TAGS = new Set(['技能清兵', '技能补刀', '推线', '补刀', '等待补刀', '推兵进塔']);
function isFarmCast(ctx, raw, c) {
	if (FARM_TAGS.has(raw?.intentTag)) return true;
	if (c?.targetUnitId != null && ctx.sense.minions.some(m => m.id === c.targetUnitId)) return true;
	return false;
}

function engaged(ctx, raw, foes) {
	if (!raw) return false;
	for (const key of ['cast', 'instantCast']) {
		const c = raw[key];
		if (!c) continue;
		if (c.targetUnitId != null && foes.some(e => e.id === c.targetUnitId)) return true;
		if (c.slot !== 'AA' && !isFarmCast(ctx, raw, c) && c.targetPos && foes.some(e => dist(e.position, c.targetPos) <= 250)) return true;
	}
	return false;
}

function merge(raw, over) {
	const out = {};
	if (raw) for (const key of KEEP) if (raw[key] !== undefined) out[key] = raw[key];
	return Object.assign(out, over);
}

function stage(h, raw, pos, side, gap, intentTag) {
	const target = toward(pos, at(side + '-nexus'), gap);
	const move = dist(h.position, target) <= 120 ? {mode: 'stop'} : {mode: 'path_to', target};
	return merge(raw, {move, intentTag});
}

function escort(ctx, raw, p) {
	const h = ctx.self;
	const {lead, blocker} = p.wave;
	if (p.escorts?.includes(h.seatId)) {
		if (blocker && dist(h.position,blocker.position) <= h.stats.attackRange + 25) {
			return merge(raw, {move:{mode:'stop'}, cast:{slot:'AA',targetUnitId:blocker.id}, intentTag:'收官清兵'});
		}
		const point = (blocker || lead).position;
		const offset = blocker ? Math.max(0,h.stats.attackRange-40) : 180;
		const target = toward(point,p.pos,-offset);
		return merge(raw, {move:{mode:'path_to',target}, intentTag:'收官护送兵线'});
	}
	// Only the escorts go back to a distant wave if three healthy allies already
	// hold the gate. They can clear the next wave before it meets the escort.
	let gap = Math.max(TURRET_STAGING, p.wave.gap - WAVE_LEAD_DISTANCE);
	if (tierOf(p.id) === 'gate' && gap > RALLY_DISTANCE && p.escorts &&
			[h, ...ctx.allies].filter(a => p.seats.includes(a.seatId) && !p.escorts.includes(a.seatId) &&
				dist(a.position,p.pos) <= GROUP_RADIUS).length >= 3) {
		gap = RALLY_DISTANCE;
		const incoming = ctx.sense.minions.find(m => m.hp && m.side !== lead.side && m.lane === lead.lane &&
			dist(m.position,h.position) <= h.stats.attackRange + 25);
		if (incoming && dist(h.position,p.pos) >= TURRET_STAGING)
			return merge(raw, {move:{mode:'stop'}, cast:{slot:'AA',targetUnitId:incoming.id}, intentTag:'收官清兵'});
	}
	const target = toward(p.pos,lead.position,gap);
	const move = dist(h.position,target) <= 120 ? {mode:'stop'} : {mode:'path_to',target};
	return merge(raw,{move,intentTag:'收官等兵线'});
}

function act(ctx, raw, p, side) {
	const h = ctx.self, foes = ctx.sense.visibleEnemies.filter(e => e.hp > 0);
	if (h.teleportTicksRemaining || h.recallTicksRemaining || h.castLockTicksRemaining || engaged(ctx, raw, foes)) return;
	if (raw?.cast && raw.cast.slot !== 'AA' && !isFarmCast(ctx, raw, raw.cast)) return;
	if (h.attackWindupTicks && (p.wait || dist(h.position,p.pos) > h.stats.attackRange + STRUCTURE_RADIUS - 5)) return;
	// Teammates who can arrive before respawn may still trail the front by several seconds.
	// Regroup before approaching visible defenders.
	// Leaving vision for a single step does not mean a defender has left the base.
	const recent = Object.entries(ctx.sense.lastSeenEnemies).filter(([seat,seen]) =>
		seen.elapsedTicks <= 3 * HZ && !ctx.sense.public.enemyRespawnTicks[seat] && dist(seen.position,p.pos) <= DEFENDER_RADIUS);
	const defenders = recent.length + foes.filter(e => dist(e.position, p.pos) <= DEFENDER_RADIUS).length;
	// An escort going back for the wave must be able to cross the regroup radius.
	const trailingWave = p.wait && p.escorts && (p.wave.gap - WAVE_LEAD_DISTANCE > RALLY_DISTANCE ||
		p.escorts.includes(h.seatId) && dist((p.wave.blocker || p.wave.lead).position,p.pos) > RALLY_DISTANCE);
	if (defenders && !trailingWave) {
		const together = [h, ...ctx.allies].filter(a => p.seats.includes(a.seatId) && dist(a.position, p.pos) <= GROUP_RADIUS);
		if (together.length < Math.min(p.seats.length, defenders + 1)) {
			if (foes.some(e => dist(e.position, h.position) <= Math.max(h.stats.attackRange + HERO_RADIUS, 450))) return;
			return stage(h, raw, p.pos, side, RALLY_DISTANCE, '收官等队友');
		}
	}
	let mark;
	for (const e of foes) {
		if (dist(e.position, h.position) <= h.stats.attackRange + HERO_RADIUS && (!mark || e.hp < mark.hp)) mark = e;
	}
	if (mark && dist(h.position, p.pos) > h.stats.attackRange + STRUCTURE_RADIUS)
		return merge(raw, {cast: {slot: 'AA', targetUnitId: mark.id}, intentTag: '收官集火'});
	if (p.wait) return escort(ctx, raw, p);
	const unit = ctx.sense.structures.find(s => s.id === p.id && s.hp > 0);
	if (unit && dist(h.position, unit.position) <= h.stats.attackRange + STRUCTURE_RADIUS - 5) {
		return merge(raw, {move: {mode: 'stop'}, cast: {slot: 'AA', targetUnitId: unit.id}, intentTag: '收官拆建筑'});
	}
	let spot = toward(p.pos, h.position, h.stats.attackRange + STRUCTURE_RADIUS - 40);
	if (dist(h.position,spot)<=96 && ctx.allies.some(a=>a.hp && dist(a.position,spot)<=36)) spot=p.pos;
	return merge(raw, {move: {mode: 'path_to', target: spot}, intentTag: '收官推进'});
}

function convert(ctx, raw, mem) {
	const h = ctx.self;
	if (!h || !h.hp || !ctx.sense || !ctx.sense.public || !ctx.sense.public.enemyRespawnTicks) return;
	const side = h.seatId[0] === 'B' ? 'blue' : 'red', foe = side === 'blue' ? 'red' : 'blue';
	remember(ctx, mem, foe);
	const p = plan(ctx, mem, side, foe);
	mem.target = p ? p.id : undefined;
	if (p && p.seats.includes(h.seatId)) return act(ctx, raw, p, side);
}

module.exports.wrap = agent => {
	const seatTick = agent.onTick, seatStart = agent.onMatchStart;
	let mem = {seen: new Map()};
	agent.onMatchStart = function (init) {
		mem = {seen: new Map()};
		return seatStart ? seatStart.call(this, init) : undefined;
	};
	agent.onTick = function (ctx) {
		const raw = seatTick.call(this, ctx);
		const converted = convert(ctx, raw, mem);
		if (converted?.move?.mode === 'path_to' && agent.blocksApproach?.(ctx, converted.move.target)) return raw;
		return converted || raw;
	};
	return agent;
};
