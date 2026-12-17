import { HERO_COLLISION_RADIUS, LANES, LOL_S16_CONSTANTS, RANGED_ATTACK_MIN_RANGE, RIFT_MAP_SPEC, TICK_RATE_HZ } from '@arena/protocol';
import type { WorkspaceFiles } from './workspace.js';

export const CLOSING_MODULE_PATH = 'closing.js';
const CLOSING_HOOK_MARKER = "require('./closing')";

type StructureTier = 'outer' | 'inner' | 'inhibitor' | 'gate' | 'crystal' | 'nexus';

const tierOf = (site: (typeof RIFT_MAP_SPEC.structures)[number]): StructureTier =>
  site.kind === 'nexus' ? 'nexus' : site.kind === 'inhibitor' ? 'crystal' : site.tier === 'nexus' ? 'gate' : site.tier ?? 'outer';

const sites = Object.fromEntries(
  RIFT_MAP_SPEC.structures.map(site => [site.id, [site.position.x, site.position.y, tierOf(site)]]),
);

const { turrets, minions } = LOL_S16_CONSTANTS;
const durability: Record<StructureTier, [hp: number, armor: number, magicResist: number, regenPerSec: number]> = {
  outer: [turrets.outer.hp, turrets.outer.resist, turrets.outer.resist, 0],
  inner: [turrets.inner.hp, turrets.inner.resist, turrets.inner.resist, 0],
  inhibitor: [turrets.inhibitor.hp, turrets.inhibitor.resist, turrets.inhibitor.resist, turrets.inhibitor.regenPerSec],
  gate: [turrets.nexusTurret.hp, turrets.nexusTurret.resist, turrets.nexusTurret.resist, turrets.nexusTurret.regenPerSec],
  crystal: [
    turrets.inhibitorCrystal.hp, turrets.inhibitorCrystal.resist,
    turrets.inhibitorCrystal.magicResist, turrets.inhibitorCrystal.regenPerSec,
  ],
  nexus: [turrets.nexus.hp, turrets.nexus.resist, turrets.nexus.magicResist, turrets.nexus.regenPerSec],
};

export const CLOSING_MODULE_SOURCE = `// Convert a numbers advantage into a push. Check the lane, escort the wave and budget the walk,
// clearing time and siege against public respawn timers. Only commit to base targets we can finish.
// This module belongs to the seat: tune it, rewrite it, or delete the hook at the end of index.js.
const SITES = ${JSON.stringify(sites)};
const DURABILITY = ${JSON.stringify(durability)};
const LANES = ${JSON.stringify(LANES)};
const ROUTES = ${JSON.stringify(Object.fromEntries(LANES.map(l => [l, RIFT_MAP_SPEC.lanes[l].waypoints])))};
const HZ = ${TICK_RATE_HZ};
const GATE_RESPAWN_TICKS = 180 * HZ;
const GATE_RESPAWN_SHARE = 0.4;
const BACKDOOR_SHARE = ${turrets.backdoorDamageBps / 10_000};
const MELEE_TURRET_SHARE = 1.2;
const MELEE_RANGE = ${RANGED_ATTACK_MIN_RANGE};
const ESCORT_RADIUS = 900;
const STRUCTURE_RADIUS = 100;
const HERO_RADIUS = ${HERO_COLLISION_RADIUS};
const TURRET_STAGING = 1000;
const DEFENDER_RADIUS = 1500;
const RALLY_DISTANCE = 2000;
const GROUP_RADIUS = 2400;
const WAVE_LEAD_DISTANCE = 1200;
const MINION_SPEED = ${minions.moveSpeedPerTick};
const FIT_SHARE = 0.4;
const ZERO_THREAT_FIT_SHARE = 0.08;
const ZERO_THREAT_BUFFER = 4 * HZ;
const HIGH_GROUND_RADIUS = 4500;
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

const PCT_ARMOR_PEN = { lord_dominiks_regards: 0.35, mortal_reminder: 0.35, serylda_grudge: 0.3, terminus: 0.3, black_cleaver: 0.24 };
const FLAT_ARMOR_PEN = { collector: 12, ghostblade: 18, opportunity: 18, edge_of_night: 15, axiom_arc: 18, hubris: 18, voltaic_cyclosword: 18, profane_hydra: 18 };
const PCT_MAGIC_PEN = { void_staff: 0.4, cryptbloom: 0.3 };
const FLAT_MAGIC_PEN = { sorcerer_shoes: 12, shadowflame: 15, stormsurge: 12 };

function siegeRate(a, id) {
	const ad = a.stats.attackDamage, ap = a.stats.abilityPower;
	const magic = ap * 0.6 > ad * 0.45;
	const raw = ad + Math.floor(0.6 * ap);
	const dur = DURABILITY[tierOf(id)];
	const turret = isTurret(id);
	let resist = Math.max(dur[1], dur[2]);
	let spellblade = 0;
	if (Array.isArray(a.inventory)) {
		let pct = 0, flat = 0;
		for (let i = 0; i < a.inventory.length; i++) {
			const item = a.inventory[i] && a.inventory[i].itemId;
			if (!item) continue;
			if (turret) {
				pct = Math.max(pct, (magic ? PCT_MAGIC_PEN[item] : PCT_ARMOR_PEN[item]) || 0);
				flat += (magic ? FLAT_MAGIC_PEN[item] : FLAT_ARMOR_PEN[item]) || 0;
			}
			if (item === 'lich_bane') spellblade = Math.max(spellblade, (0.75 * ad + 0.4 * ap) / 35);
			else if (item === 'trinity_force') spellblade = Math.max(spellblade, (1.1 * ad) / 35);
			else if (item === 'iceborn_gauntlet') spellblade = Math.max(spellblade, (0.6 * ad) / 35);
		}
		if (turret) resist = Math.max(0, resist * (1 - pct) - flat);
	}
	let share = 100 / (100 + resist);
	if (turret && a.stats.attackRange < MELEE_RANGE) share *= MELEE_TURRET_SHARE;
	return Math.floor(raw * share) * a.stats.attacksPerThousandTicks / 1000 + spellblade * share;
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
	const foe = side === 'blue' ? 'red' : 'blue', foeNexus = at(foe + '-nexus');
	const living = [ctx.self, ...ctx.allies].filter(a => a.hp > 0);
	const downCount = Object.values(ctx.sense.public?.enemyRespawnTicks || {}).filter(t => t > 0).length;
	const hasBaron = living.some(a => (a.baronBuffTicksRemaining || 0) > 0);
	const foeBaseOpen = (ctx.sense.public?.inhibitors || []).some(i => i.id.startsWith(foe + '-') && i.respawnTick > ctx.tick);
	const highGroundPush = foeBaseOpen && living.filter(a => dist(a.position, foeNexus) <= HIGH_GROUND_RADIUS).length >= 3;
	const gateStanding = home.some(s => tierOf(s.id) === 'gate' && s.hp >= (s.maxHp || 3500) * 0.35);
	const canDelegateSuper = gateStanding && (downCount >= 3 || downCount >= 2 && hasBaron || highGroundPush);
	let tower;
	for (const m of ctx.sense.minions) {
		if (m.side === side || !m.hp) continue;
		const site = home.find(s => m.targetId === s.id || dist(m.position, s.position) <= ESCORT_RADIUS &&
			(m.kind === 'super' || s.kind !== 'turret' || s.tier === 'nexus'));
		if (!site) continue;
		if (!canDelegateSuper && (m.kind === 'super' || site.tier !== 'inhibitor' || tower && tower.id !== site.id))
			return { urgent: true };
		tower = tower || site;
	}
	if (ctx.sense.visibleEnemies.some(e => e.hp > 0 && home.some(s =>
		dist(e.position, s.position) <= (tower ? GROUP_RADIUS : (e.attackRange || 0) + STRUCTURE_RADIUS)))) return { urgent: true };
	if (!tower) return;
	// A single wave on an inhibitor turret needs a defender. Keep an ally already
	// recalling or at home on that job instead of recruiting another on each tick.
	const defRank = a => {
		const d = dist(a.position, tower.position);
		return d > HIGH_GROUND_RADIUS && a.seatId[1] === '4' ? d + 3500 : d;
	};
	const alive = living.slice().sort((a, b) =>
		defRank(a) - defRank(b) || (a.seatId < b.seatId ? -1 : 1));
	const localReserve = alive.find(a => a.recallTicksRemaining || dist(a.position, tower.position) <= GROUP_RADIUS);
	if (!localReserve && highGroundPush && gateStanding) return;
	const reserve = localReserve || alive[0];
	return { reserve: reserve.seatId };
}

function hasBaseEscortWave(ctx, side, foe) {
	const sites = [foe + '-gate-1', foe + '-gate-2', foe + '-nexus'];
	return ctx.sense.minions.some(m => m.hp > 0 && m.side === side &&
		!(m.nextHitDamage >= m.hp && m.nextHitTicks <= 3) &&
		sites.some(id => dist(m.position, at(id)) <= ESCORT_RADIUS));
}

function resolvePosture(ctx, foeNexus, inZeroThreatFreeBase) {
	const contracts = ctx.comms?.activeContracts || (ctx.comms?.activeContract ? [ctx.comms.activeContract] : []);
	for (const c of contracts) {
		if (!c || c.status !== 'LOCKED_CONTRACT' || c.request?.kind !== 'PROPOSE') continue;
		const req = c.request, tid = req.targetId || '';
		if (req.intent === 'DISENGAGE') return 'disengage_now';
		if (req.intent === 'PUSH_TOWER' && (tid.includes('-gate-') || tid.endsWith('-nexus') ||
			req.rallyPos && dist(req.rallyPos, foeNexus) <= 3200)) return 'aggressive_finish';
		if (req.intent === 'START_BARON' && !inZeroThreatFreeBase) return 'disengage_now';
	}
	return ctx.playbook?.closingPosture || 'calculated';
}

function plan(ctx, mem, side, foe) {
	const down = Object.values(ctx.sense.public.enemyRespawnTicks).filter(t => t > 0).sort((a, b) => a - b);
	if (down.length < 2) return;
	const alive = 5 - down.length;
	const ownLiving = [ctx.self, ...ctx.allies].filter(a => a.hp > 0).length;
	const hasBaron = [ctx.self, ...ctx.allies].some(a => a.hp > 0 && (a.baronBuffTicksRemaining || 0) > 0);
	const foeNexus = at(foe + '-nexus');
	const up = id => standing(ctx, mem, id);
	const openBase = LANES.some(l => !up(foe + '-' + l + '-crystal'));
	const exposedCrystal = LANES.some(l => up(foe + '-' + l + '-crystal') && !up(foe + '-' + l + '-inhibitor'));
	const highGroundHp = [ctx.self, ...ctx.allies].reduce((s, a) => s + (a.hp > 0 && dist(a.position, foeNexus) <= 5500 ? a.hp : 0), 0);
	const freeBaseReady = alive === 0 && (down[0] || 0) > ZERO_THREAT_BUFFER &&
		(exposedCrystal || openBase && (![foe + '-gate-1', foe + '-gate-2'].some(up) || hasBaseEscortWave(ctx, side, foe) || highGroundHp >= 2600));
	const zeroThreatTicks = freeBaseReady ? down[0] - ZERO_THREAT_BUFFER : 0;
	const posture = resolvePosture(ctx, foeNexus, zeroThreatTicks > 0);
	const finishPush = down.length >= 4 && (openBase || exposedCrystal) && (down[0] || 0) > Math.max(COMMIT_MARGIN, 6 * HZ) && posture !== 'disengage_now';
	mem.lastPosture = posture;
	mem.zeroThreatTicks = zeroThreatTicks;
	mem.finishPush = finishPush;
	if (posture === 'disengage_now') return;

	const fitFloor = a => {
		if (zeroThreatTicks > 0 && dist(a.position, foeNexus) <= HIGH_GROUND_RADIUS) return ZERO_THREAT_FIT_SHARE;
		if (finishPush && dist(a.position, foeNexus) <= 5500) return Math.min(FIT_SHARE, 0.22);
		if (posture === 'aggressive_finish' && down.length >= 3 && dist(a.position, foeNexus) <= HIGH_GROUND_RADIUS) return Math.min(FIT_SHARE, 0.2);
		if (posture === 'disciplined_reset' && (alive > 0 || (down[0] || 0) <= Math.max(COMMIT_MARGIN, 6 * HZ))) return Math.max(FIT_SHARE, 0.45);
		return FIT_SHARE;
	};
	const breakRecallFloor = zeroThreatTicks > 0 ? ZERO_THREAT_FIT_SHARE : posture === 'aggressive_finish' ? 0.25 : finishPush ? 0.22 : 0.45;
	const canBreakRecall = a => (zeroThreatTicks > 0 || down.length >= 3 && a.hp >= a.maxHp * breakRecallFloor) &&
		a.hp >= a.maxHp * fitFloor(a) && dist(a.position, foeNexus) <= 5500;
	const fit = [ctx.self, ...ctx.allies].filter(a => a.hp >= a.maxHp * fitFloor(a) && (!a.recallTicksRemaining || canBreakRecall(a)) && !a.teleportTicksRemaining);
	const minFit = posture === 'aggressive_finish' && openBase && down.length >= 3
		? Math.max(2, Math.min(ownLiving, alive))
		: Math.max(2, Math.min(ownLiving, alive + (hasBaron || zeroThreatTicks > 0 ? 0 : 1)));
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
		const isBaseTarget = ['gate', 'nexus'].includes(tierOf(target.id));
		const need = isBaseTarget
			? (posture === 'aggressive_finish' && down.length >= 3 ? Math.max(2, Math.min(fit.length, alive)) : Math.max(2, alive + 1))
			: alive + (hasBaron || zeroThreatTicks > 0 ? 1 : 2);
		if (group.length < need) continue;
		const action = push(ctx, mem, side, down, group, target, need, posture, zeroThreatTicks);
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

function push(ctx, mem, side, down, fit, target, minNeed, posture = 'calculated', zeroThreatTicks = 0) {
	const pos = at(target.id), hp = health(ctx, mem, target.id), turret = isTurret(target.id);
	const tier = tierOf(target.id);
	const baseObjective = tier === 'gate' || tier === 'nexus';
	const highGroundTurret = tier === 'inhibitor';
	const wave = turret ? wavePlan(ctx,side,target,pos) : {eta:0};
	if (target.laneTower && !wave.lead && wave.eta) return;
	const crew = fit.map(a => {
		const gap = Math.max(0, dist(a.position, pos) - a.stats.attackRange - STRUCTURE_RADIUS);
		const walk = gap * PATH_SLACK / Math.max(1, a.stats.moveSpeed / 10);
		return {a, eta: Math.max(walk, a.attackCooldownTicks), rate: siegeRate(a, target.id)};
	}).sort((x, y) => x.eta - y.eta || (x.a.seatId < y.a.seatId ? -1 : 1));
	const alive = 5 - down.length;
	const postureMargin = posture === 'disciplined_reset' && !(down.length >= 4 && (baseObjective || tier === 'crystal')) ? Math.max(COMMIT_MARGIN, 6 * HZ)
		: posture === 'aggressive_finish' ? Math.min(COMMIT_MARGIN, Math.round(2.5 * HZ)) : COMMIT_MARGIN;
	const margin = mem.target === target.id ? 0 : postureMargin;
	const need = minNeed ?? alive + 2;
	for (let n = crew.length; n >= need; n--) {
		const team = crew.slice(0, n);
		// Only count damage after each ally can arrive, while our advantage holds.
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
		if (zeroThreatTicks >= 2 * HZ && (baseObjective || tier === 'crystal') && escortEta === 0 && crew[n - 1].eta < zeroThreatTicks) {
			const freeDmg = capacity(start, zeroThreatTicks);
			if (freeDmg >= hp || freeDmg >= hp * 0.18) return result(false);
		}
		const idx = posture === 'aggressive_finish' && baseObjective && down.length >= 3
			? Math.min(down.length - 1, 2)
			: Math.max(0, Math.min(down.length - 1, n - need));
		const end = Math.min(down[idx], target.until - ctx.tick) - margin;
		if (crew[n - 1].eta >= end) continue;
		const damage = capacity(start,end);
		const minBaseChip = posture === 'aggressive_finish' && down.length >= 3 ? 2 : alive === 0 ? 2 : 3;
		const teamHp = team.reduce((sum, c) => sum + c.a.hp, 0);
		const maxTankHp = team.reduce((m, c) => Math.max(m, c.a.hp), 0);
		if (!target.laneTower && turret && escortEta > ready + 3 * HZ && ready <= 6 * HZ && teamHp >= 4200 && maxTankHp >= 1600) {
			const maxTankWindow = ready + (alive === 0 ? 18 * HZ : 12 * HZ);
			const tankLimit = Math.min(end, down[0] - margin, maxTankWindow);
			if (tankLimit > ready && (alive === 0 || down.length >= 4 && baseObjective)) {
				const mixedDmg = escortEta < tankLimit
					? capacity(ready, escortEta) * BACKDOOR_SHARE + capacity(escortEta, tankLimit)
					: capacity(ready, tankLimit) * BACKDOOR_SHARE;
				if (capacity(ready, tankLimit) * BACKDOOR_SHARE >= hp || baseObjective && mixedDmg >= hp) {
					return result(false);
				}
			}
		}
		if (damage >= hp || target.laneTower && end - start >= 3*HZ && damage >= hp * 0.2 ||
			highGroundTurret && (wave.eta === 0 || down.length >= 4) && down.length >= 3 && end - start >= 3*HZ && damage >= hp * 0.2 ||
			baseObjective && team.length >= minBaseChip && end - start >= (posture === 'aggressive_finish' ? 2.5*HZ : 3.5*HZ) && damage >= hp * 0.2)
			return result(escortEta > 0);
		if (target.laneTower || !turret || !escortEta) continue;
		const limit = alive === 0 ? Math.min(end, down[0] - margin) : Math.min(end, ready + DIVE_TICKS);
		if (capacity(ready, limit) * BACKDOOR_SHARE >= hp) return result(false);
	}
}

function engaged(raw, foes) {
	if (!raw) return false;
	for (const key of ['cast', 'instantCast']) {
		const c = raw[key];
		if (!c) continue;
		if (c.targetUnitId != null && foes.some(e => e.id === c.targetUnitId)) return true;
		if (c.slot !== 'AA' && c.targetPos && foes.some(e => dist(e.position, c.targetPos) <= 500)) return true;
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
	if (dist(h.position, p.pos) >= 880) {
		const clearMinion = ctx.sense.minions
			.filter(m => m.hp > 0 && m.side !== lead.side && dist(m.position, h.position) <= h.stats.attackRange + 25)
			.sort((a, b) => a.hp - b.hp)[0];
		if (clearMinion && !h.attackCooldownTicks)
			return merge(raw, {move:{mode:'stop'}, cast:{slot:'AA',targetUnitId:clearMinion.id}, intentTag:'收官清兵'});
		if (raw?.cast && raw.cast.slot !== 'AA' && ctx.sense.minions.some(m => m.hp > 0 && m.side !== lead.side && (m.id === raw.cast.targetUnitId || raw.cast.targetPos && dist(m.position, raw.cast.targetPos) <= 320)))
			return merge(raw, {move:dist(h.position,target) <= 120 ? {mode:'stop'} : {mode:'path_to',target}, cast:raw.cast, intentTag:'收官清兵'});
	}
	const move = dist(h.position,target) <= 120 ? {mode:'stop'} : {mode:'path_to',target};
	return merge(raw,{move,intentTag:'收官等兵线'});
}

function act(ctx, raw, p, side, mem) {
	const h = ctx.self, foes = ctx.sense.visibleEnemies.filter(e => e.hp > 0);
	const breakFloor = (mem?.zeroThreatTicks || 0) > 0 ? ZERO_THREAT_FIT_SHARE
		: mem?.lastPosture === 'aggressive_finish' ? 0.25 : mem?.finishPush ? 0.22 : 0.45;
	const breakOwnRecall = h.recallTicksRemaining && h.hp >= h.maxHp * breakFloor && ['crystal', 'gate', 'nexus'].includes(tierOf(p.id)) && dist(h.position, p.pos) <= 5000;
	if (h.teleportTicksRemaining || h.recallTicksRemaining && !breakOwnRecall || h.castLockTicksRemaining || engaged(raw, foes)) return;
	if (raw?.cast && raw.cast.slot !== 'AA') return;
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
		if (together.length < defenders + 2) return stage(h, raw, p.pos, side, RALLY_DISTANCE, '收官等队友');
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
	// A nearby destination occupied by an ally counts as reached in RiftWorld.
	// Keep approaching the same structure so collision handling can slide past.
	let spot = toward(p.pos, h.position, h.stats.attackRange + STRUCTURE_RADIUS - 40);
	if (dist(h.position,spot)<=96 && ctx.allies.some(a=>a.hp && dist(a.position,spot)<=36)) spot=p.pos;
	return merge(raw, {move: {mode: 'path_to', target: spot}, intentTag: '收官推进'});
}

function convert(ctx, raw, mem) {
	const h = ctx.self;
	if (!h || !h.hp || !ctx.sense || !ctx.sense.public || !ctx.sense.public.enemyRespawnTicks) return;
	const side = h.seatId[0] === 'B' ? 'blue' : 'red', foe = side === 'blue' ? 'red' : 'blue';
	const er = ctx.sense.public.enemyRespawnTicks;
	let downCount = 0, minDown = Infinity;
	for (const k in er) {
		const t = er[k];
		if (t > 0) { downCount++; if (t < minDown) minDown = t; }
	}
	if (downCount > 0 || (ctx.tick & 7) === 0) remember(ctx, mem, foe);
	if (downCount < 2) {
		const prevBase = mem.target && ['crystal', 'gate', 'nexus'].includes(tierOf(mem.target));
		mem.target = undefined;
		if ((downCount >= 1 && minDown <= ZERO_THREAT_BUFFER || mem.lastPosture === 'disengage_now') &&
			!h.recallTicksRemaining && !h.teleportTicksRemaining && !h.castLockTicksRemaining) {
			const foeNexus = at(foe + '-nexus');
			if (dist(h.position, foeNexus) <= 3400 && !ctx.sense.visibleEnemies.some(e => e.hp > 0) &&
				(mem.lastPosture === 'disengage_now' || mem.lastPosture !== 'aggressive_finish' && (prevBase || h.hp < h.maxHp * FIT_SHARE))) {
				return stage(h, raw, foeNexus, side, 4300, '收官同步后撤');
			}
		}
		return;
	}
	const p = plan(ctx, mem, side, foe);
	const prevBase = mem.target && ['crystal', 'gate', 'nexus'].includes(tierOf(mem.target));
	mem.target = p ? p.id : undefined;
	if (p && p.seats.includes(h.seatId)) return act(ctx, raw, p, side, mem);
	if (!p && !h.recallTicksRemaining && !h.teleportTicksRemaining && !h.castLockTicksRemaining) {
		const foeNexus = at(foe + '-nexus');
		const spawnImminent = downCount >= 1 && minDown <= ZERO_THREAT_BUFFER;
		if (dist(h.position, foeNexus) <= 3400 && !ctx.sense.visibleEnemies.some(e => e.hp > 0) &&
			(mem.lastPosture === 'disengage_now' || mem.lastPosture !== 'aggressive_finish' && spawnImminent && (prevBase || h.hp < h.maxHp * FIT_SHARE))) {
			return stage(h, raw, foeNexus, side, 4300, '收官同步后撤');
		}
	}
}

module.exports.inspect = ctx => require('@arena/sdk/closing-core').inspect(ctx);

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
`;

export const CLOSING_HOOK_SOURCE = `
{
	const createSeatAgent = module.exports.createAgent;
	module.exports.createAgent = () => ${CLOSING_HOOK_MARKER}.wrap(createSeatAgent());
}
`;

export function hasClosingHook(files: WorkspaceFiles): boolean {
  return files['index.js']?.includes(CLOSING_HOOK_MARKER) ?? false;
}

/** Adds the endgame module and its index.js hook; a workspace that already carries the hook keeps its own copy. */
export function withClosingModule(files: WorkspaceFiles): WorkspaceFiles {
  const index = files['index.js'];
  if (index === undefined) throw new Error('Workspace has no index.js to hook the closing module into');
  if (hasClosingHook(files)) return files;
  return { ...files, [CLOSING_MODULE_PATH]: CLOSING_MODULE_SOURCE, 'index.js': index + CLOSING_HOOK_SOURCE };
}
