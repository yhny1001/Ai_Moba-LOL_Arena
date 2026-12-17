import {
  HERO_COLLISION_RADIUS,
  LANES,
  LOL_S16_CONSTANTS,
  MAP_SIZE,
  RANGED_ATTACK_MIN_RANGE,
  RIFT_MAP_SPEC,
  TICK_RATE_HZ,
} from '@arena/protocol';
import { towerSafety } from './lane-safety.js';
import { compactStrategySource } from './strategy-source.js';

type ClosingStructureTier = 'outer' | 'inner' | 'inhibitor' | 'gate' | 'crystal' | 'nexus';

const closingTierOf = (site: (typeof RIFT_MAP_SPEC.structures)[number]): ClosingStructureTier =>
  site.kind === 'nexus'
    ? 'nexus'
    : site.kind === 'inhibitor'
      ? 'crystal'
      : site.tier === 'nexus'
        ? 'gate'
        : site.tier ?? 'outer';

const closingSites = Object.fromEntries(
  RIFT_MAP_SPEC.structures.map((site) => [site.id, [site.position.x, site.position.y, closingTierOf(site)]]),
);

const { turrets: s16Turrets, minions: s16Minions } = LOL_S16_CONSTANTS;
const closingDurability: Record<
  ClosingStructureTier,
  [hp: number, armor: number, magicResist: number, regenPerSec: number]
> = {
  outer: [s16Turrets.outer.hp, s16Turrets.outer.resist, s16Turrets.outer.resist, 0],
  inner: [s16Turrets.inner.hp, s16Turrets.inner.resist, s16Turrets.inner.resist, 0],
  inhibitor: [
    s16Turrets.inhibitor.hp,
    s16Turrets.inhibitor.resist,
    s16Turrets.inhibitor.resist,
    s16Turrets.inhibitor.regenPerSec,
  ],
  gate: [
    s16Turrets.nexusTurret.hp,
    s16Turrets.nexusTurret.resist,
    s16Turrets.nexusTurret.resist,
    s16Turrets.nexusTurret.regenPerSec,
  ],
  crystal: [
    s16Turrets.inhibitorCrystal.hp,
    s16Turrets.inhibitorCrystal.resist,
    s16Turrets.inhibitorCrystal.magicResist,
    s16Turrets.inhibitorCrystal.regenPerSec,
  ],
  nexus: [s16Turrets.nexus.hp, s16Turrets.nexus.resist, s16Turrets.nexus.magicResist, s16Turrets.nexus.regenPerSec],
};

const closingRoutes = Object.fromEntries(LANES.map((l) => [l, RIFT_MAP_SPEC.lanes[l].waypoints]));

const grappleClearanceModuleSource = `const rows=Array.from({length:256},()=>[]);
for(const [y,...gaps] of [[41,150,1],[42,147,1,1,3,1],[43,145,1,7,1,35],[44,142,1,1,11,9,1,19,1,1,1,1,1,1,1],[45,140,1,1,14,7,1,1,1,14,1,1,1,9,1,1],[46,139,16,7,1,4,12,1,15,1],[47,140,13,1,7,1,6,1,9,1,8,1,1,8],[48,140,12,1,7,1,8,1,7,1,5,1,1,1,4,1,6,1],[49,140,11,8,1,10,6,1,5,10,1,1,4],[50,140,9,1,8,1,10,6,1,5,13,1,4],[51,98,1,42,1,1,1,1,1,1,1,10,10,7,5,15,5],[52,97,3,1,56,10,7,5,17,4,1],[53,96,6,1,54,9,8,4,19,4],[54,95,9,1,1,52,1,6,9,4,19,1,1,1,1],[55,94,13,1,51,1,4,10,4,20],[56,95,14,1,51,2,11,3],[57,96,14,52,11,4],[58,97,13,21,42,4],[59,98,11,21,2,1,40,4],[60,99,10,20,5,1,38,4],[61,100,1,1,7,19,8,1,1,36,3],[62,103,1,1,1,1,1,19,11,36,4],[63,126,12,36,4],[64,125,12,1,37,3],[65,125,12,38,3],[66,125,12,38,1,1],[67,126,10],[68,126,10],[69,126,9],[70,127,8],[71,127,5,1,1],[72,128,1,1,1],[80,204,1],[81,203,3,1],[82,203,5,1,1],[83,203,7,1,1],[84,202,10],[85,202,10],[86,202,9],[87,202,8,1],[88,201,9],[89,201,8],[90,201,7,1],[91,200,8],[92,201,1,5],[93,203,1,1,1,1],[94,206],[95,46],[96,41,1,1,1,1,2,1],[97,40,8,1],[98,40,10,166],[99,40,11,163,1,2],[100,40,12,1,160,1,3],[101,41,12,1,157,1,6],[102,41,14,155,8],[103,41,15,154,9],[104,41,15,155,8],[105,41,15,155,1,8],[106,42,1,12,157,8],[107,44,1,10,158,8],[108,46,1,1,6,160,7],[109,49,1,3,1,160,1,7],[110,51,1,1,162,7,1],[111,216,7],[112,217,7],[113,217,1,3,1,1],[114,218,1,1],[117,191,1,1,1],[118,191,4,1,1,1,1],[119,191,9,1],[120,190,12],[121,190,12],[122,190,13],[123,189,1,13,1],[124,190,1,13],[125,53,1,1,137,1,12],[126,51,1,4,138,1,10,1],[127,49,1,7,1,137,1,10]]) {
  let x=0;
  const xs=gaps.map(gap=>x+=gap);
  rows[y]=xs;
  rows[255-y]=xs.map(v=>255-v).reverse();
}
for (let i = 0; i < rows.length; i++) Object.freeze(rows[i]);
module.exports=Object.freeze(rows);
`;

const rolesModuleSource = `const roles={}, names=["juggernaut","diver","hook_engage","skirmisher_wind","control_orb","assassin_shadow","hyper_adc","poke_adc","artillery_mage","enchanter"];
for(const [index,heroes] of [[0,"darius"],[1,"malphite"],[0,"aatrox"],[1,"lee_sin"],[2,"pyke"],[3,"yasuo"],[4,"orianna"],[5,"zed"],[6,"vayne"],[7,"caitlyn"],[2,"thresh"],[8,"lux"],[0,"garen"],[1,"renekton"],[0,"nasus mordekaiser sett dr_mundo volibear"],[4,"swain"],[0,"trundle illaoi kled olaf urgot yorick zaahen ornn"],[1,"jarvan_iv vi"],[2,"amumu"],[1,"gragas xin_zhao wukong"],[2,"galio"],[1,"pantheon"],[0,"sion"],[2,"shen"],[1,"gnar"],[2,"sejuani"],[1,"hecarim rek_sai"],[2,"skarner zac"],[1,"nunu shyvana udyr warwick"],[5,"kha_zix talon kayn ekko"],[1,"elise"],[3,"yone"],[5,"leblanc katarina fizz akali"],[6,"twitch"],[5,"briar evelynn naafiri nocturne rengar kassadin"],[3,"riven jax"],[2,"poppy"],[1,"camille"],[3,"fiora gwen tryndamere"],[7,"nidalee"],[3,"lillia"],[1,"diana"],[3,"nilah belveth master_yi qiyana ambessa irelia"],[8,"xerath"],[5,"ahri"],[4,"viktor rumble kennen"],[7,"jayce"],[8,"vel_koz ziggs aurelion_sol aurora mel zoe brand"],[4,"annie syndra anivia cassiopeia ryze veigar lissandra twisted_fate zyra fiddlesticks karthus azir heimerdinger malzahar taliyah vex vladimir singed teemo"],[6,"jinx"],[7,"lucian"],[6,"kai_sa sivir"],[7,"graves"],[6,"kindred draven xayah tristana kog_maw samira zeri yunara kayle"],[7,"ezreal ashe jhin varus miss_fortune senna corki"],[6,"smolder"],[7,"kalista locke akshan gangplank quinn"],[2,"blitzcrank nautilus braum leona alistar rakan rell rammus maokai tahm_kench cho_gath ksante"],[4,"morgana"],[9,"lulu nami soraka janna sona karma bard renata_glasc milio seraphine ivern taric zilean"]]) {
  for(const hero of heroes.split(' ')) roles[hero]=names[index];
}
module.exports=Object.freeze(roles);
`;

const decisionModuleSource = `// Each key must identify a goal AND its target. Offer only currently valid choices.
// Recompute actions every tick. No stale action is replayed when an offer expires.
exports.choose = function (previous, tick, offers) {
  let active, best;
  for (const item of offers) {
    if (!item || !Number.isFinite(item.priority)) continue;
    if (previous && previous.key === item.key) active = item;
    if (!best || item.priority > best.priority) best = item;
  }
  if (!best) return null;
  const held = active && tick >= previous.since && tick < previous.until;
  const winner = held && !best.interrupt ? active : best;
  const same = previous && winner.key === previous.key && tick >= previous.since;
  const since = same ? previous.since : tick;
  const until = same ? previous.until : tick + Math.max(0, winner.holdTicks || 0);
  return { state: { key: winner.key, since, until }, action: winner.action,
    switched: !!previous && !same, deferred: best.key !== winner.key ? best.key : null };
};
// Enter and leave are separate conditions. Leave takes precedence.
exports.latch = (active, enter, leave) => !leave && (!!active || !!enter);
// Hysteresis deadband: enter at or below low threshold, leave strictly above high threshold.
exports.deadband = (active, value, enterAtOrBelow, leaveAbove) => !(value > leaveAbove) && (!!active || value <= enterAtOrBelow);
// Track progress toward a persistent goal. Call only when movement is expected.
exports.progress = function (previous, key, tick, distance, gain, waitTicks) {
  if (!previous || key !== previous.key || tick < previous.since ||
      distance < previous.distance && previous.distance - distance >= gain)
    return { key, distance, since: tick, stalled: false };
  return { key, distance: previous.distance, since: previous.since,
    stalled: tick - previous.since >= waitTicks };
};
// Skill timer only. Check hero mechanics, control, cost, range and target separately.
exports.timerReady = function (skill, tick) {
  if (!skill || !skill.rank) return false;
  if (skill.recastUntil > tick) return (skill.recastReadyAt || 0) <= tick;
  return skill.cooldownTicks === 0 && skill.charges !== 0;
};
`;

const closingCoreModuleSource = compactStrategySource(`function deepFreeze(obj) {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const key of Object.keys(obj)) deepFreeze(obj[key]);
  }
  return obj;
}
const SITES = deepFreeze(${JSON.stringify(closingSites)});
const DURABILITY = deepFreeze(${JSON.stringify(closingDurability)});
const LANES = deepFreeze(${JSON.stringify(LANES)});
const ROUTES = deepFreeze(${JSON.stringify(closingRoutes)});
const KEEP = deepFreeze(['levelUpSkill', 'shopOp', 'commsOp', 'spellbookSwap', 'instantCast']);
const HZ = ${TICK_RATE_HZ};
const FARM_TAGS = new Set(['技能清兵', '技能补刀', '推线', '补刀', '等待补刀', '推兵进塔']);

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const toward = (from, to, gap) => {
  const d = dist(from, to) || 1;
  return {x: Math.round(from.x + (to.x - from.x) * gap / d), y: Math.round(from.y + (to.y - from.y) * gap / d)};
};
const at = id => ({x: SITES[id][0], y: SITES[id][1]});
const tierOf = id => SITES[id][2];
const isTurret = id => tierOf(id) !== 'crystal' && tierOf(id) !== 'nexus';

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

function remember(ctx, mem, foe) {
  for (const s of ctx.sense.structures) {
    if (s.side === foe) mem.seen.set(s.id, {hp: s.hp, maxHp: s.maxHp, tick: ctx.tick});
  }
}

function createClosing(overrides = {}) {
  const cfg = overrides || {};
  const GATE_RESPAWN_TICKS = cfg.GATE_RESPAWN_TICKS ?? 180 * HZ;
  const GATE_RESPAWN_SHARE = cfg.GATE_RESPAWN_SHARE ?? 0.4;
  const BACKDOOR_SHARE = cfg.BACKDOOR_SHARE ?? ${s16Turrets.backdoorDamageBps / 10_000};
  const MELEE_TURRET_SHARE = cfg.MELEE_TURRET_SHARE ?? 1.2;
  const MELEE_RANGE = cfg.MELEE_RANGE ?? ${RANGED_ATTACK_MIN_RANGE};
  const ESCORT_RADIUS = cfg.ESCORT_RADIUS ?? 900;
  const STRUCTURE_RADIUS = cfg.STRUCTURE_RADIUS ?? 100;
  const HERO_RADIUS = cfg.HERO_RADIUS ?? ${HERO_COLLISION_RADIUS};
  const TURRET_STAGING = cfg.TURRET_STAGING ?? 1000;
  const DEFENDER_RADIUS = cfg.DEFENDER_RADIUS ?? 1500;
  const RALLY_DISTANCE = cfg.RALLY_DISTANCE ?? 2000;
  const GROUP_RADIUS = cfg.GROUP_RADIUS ?? 2400;
  const WAVE_LEAD_DISTANCE = cfg.WAVE_LEAD_DISTANCE ?? 1200;
  const MINION_SPEED = cfg.MINION_SPEED ?? ${s16Minions.moveSpeedPerTick};
  const FIT_SHARE = cfg.FIT_SHARE ?? 0.4;
  const ZERO_THREAT_FIT_SHARE = cfg.ZERO_THREAT_FIT_SHARE ?? 0.08;
  const ZERO_THREAT_BUFFER = cfg.ZERO_THREAT_BUFFER ?? 4 * HZ;
  const HIGH_GROUND_RADIUS = cfg.HIGH_GROUND_RADIUS ?? 4500;
  const COMMIT_MARGIN = cfg.COMMIT_MARGIN ?? 5 * HZ;
  const DIVE_TICKS = cfg.DIVE_TICKS ?? 4 * HZ;
  const PATH_SLACK = cfg.PATH_SLACK ?? 1.15;
  const SYNC_DISENGAGE = cfg.syncDisengage !== false;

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

  function hasBaseEscortWave(ctx, side, foe) {
    const sites = [foe + '-gate-1', foe + '-gate-2', foe + '-nexus'];
    return ctx.sense.minions.some(m => m.hp > 0 && m.side === side &&
      !(m.nextHitDamage >= m.hp && m.nextHitTicks <= 3) &&
      sites.some(id => dist(m.position, at(id)) <= ESCORT_RADIUS));
  }

  const EMPTY_ARR = Object.freeze([]);
  const EMPTY_INSPECT = Object.freeze({
    enemyAlive: 5, enemyDownCount: 0, nextRespawnTicks: 0, thirdRespawnTicks: 0,
    openInhibitors: EMPTY_ARR, exposedCrystals: EMPTY_ARR, liveGateCount: 2, gateHpTotal: 7000, nexusHp: 5500,
    baseWaveEscorted: false, zeroThreatTicks: 0, onEnemyHighGround: false,
    teamBaseDps: 0, ticksToClearGates: Infinity, ticksToDestroyNexus: Infinity,
    canFreeChipGate: false, canRaceNexusBeforeThird: false,
    homeUrgent: false, homeReserveSeat: null,
    recommendedPosture: 'calculated',
  });

  function resolvePosture(ctx, foeNexus, inZeroThreatFreeBase) {
    const comms = ctx.comms;
    const contracts = comms && (comms.activeContracts || (comms.activeContract ? [comms.activeContract] : null));
    if (contracts) {
      for (let i = 0; i < contracts.length; i++) {
        const c = contracts[i];
        if (!c || c.status !== 'LOCKED_CONTRACT' || c.request?.kind !== 'PROPOSE') continue;
        const req = c.request, tid = req.targetId || '';
        if (req.intent === 'DISENGAGE') return 'disengage_now';
        if (req.intent === 'PUSH_TOWER' && (tid.includes('-gate-') || tid.endsWith('-nexus') ||
            req.rallyPos && dist(req.rallyPos, foeNexus) <= 3200)) return 'aggressive_finish';
        if (req.intent === 'START_BARON' && !inZeroThreatFreeBase) return 'disengage_now';
      }
    }
    return cfg.posture || ctx.playbook?.closingPosture || 'calculated';
  }

  let defaultMem = {seen: new Map()};

  function inspect(ctx, mem = defaultMem) {
    const h = ctx && ctx.self;
    if (!h || !ctx.sense || !ctx.sense.public || !ctx.sense.public.enemyRespawnTicks) {
      const fallbackPosture = cfg.posture || ctx?.playbook?.closingPosture || 'calculated';
      return fallbackPosture === 'calculated' ? EMPTY_INSPECT : { ...EMPTY_INSPECT, recommendedPosture: fallbackPosture };
    }
    const playPosture = ctx.playbook && ctx.playbook.closingPosture;
    if (mem._iTick === ctx.tick && mem._iSeat === h.seatId && mem._iPost === playPosture) return mem._iVal;
    const er = ctx.sense.public.enemyRespawnTicks;
    let enemyDownCount = 0;
    for (const k in er) if (er[k] > 0) enemyDownCount++;
    const side = h.seatId[0] === 'B' ? 'blue' : 'red', foe = side === 'blue' ? 'red' : 'blue';
    const foeNexus = at(foe + '-nexus');
    const onEnemyHighGround = dist(h.position, foeNexus) <= HIGH_GROUND_RADIUS;
    const pubInhibs = ctx.sense.public.inhibitors;
    if (enemyDownCount === 0 && !onEnemyHighGround && (!pubInhibs || pubInhibs.length === 0)) {
      const recommendedPosture = resolvePosture(ctx, foeNexus, false);
      const val = recommendedPosture === 'calculated' ? EMPTY_INSPECT : { ...EMPTY_INSPECT, recommendedPosture };
      mem._iTick = ctx.tick; mem._iSeat = h.seatId; mem._iPost = playPosture; mem._iVal = val;
      return val;
    }
    if (!mem.seen) mem.seen = new Map();
    remember(ctx, mem, foe);
    const down = [];
    for (const k in er) if (er[k] > 0) down.push(er[k]);
    down.sort((a, b) => a - b);
    const enemyAlive = 5 - enemyDownCount;
    const up = id => standing(ctx, mem, id);
    const openInhibitors = LANES.filter(l => !up(foe + '-' + l + '-crystal'));
    const exposedCrystals = LANES.filter(l => up(foe + '-' + l + '-crystal') && !up(foe + '-' + l + '-inhibitor'));
    const liveGates = [foe + '-gate-1', foe + '-gate-2'].filter(up);
    const gateHpTotal = liveGates.reduce((sum, id) => sum + health(ctx, mem, id), 0);
    const nexusHp = health(ctx, mem, foe + '-nexus');
    const highGroundSquad = [h, ...ctx.allies].filter(a => a.hp > 0 && dist(a.position, foeNexus) <= HIGH_GROUND_RADIUS);
    const highGroundHp = highGroundSquad.reduce((sum, a) => sum + a.hp, 0);
    const baseWaveEscorted = (openInhibitors.length > 0 || onEnemyHighGround) ? hasBaseEscortWave(ctx, side, foe) : false;
    const hasFreeBaseTarget = openInhibitors.length > 0 && (liveGates.length === 0 || baseWaveEscorted || highGroundHp >= 2600) || exposedCrystals.length > 0;
    const zeroThreatTicks = enemyAlive === 0 && hasFreeBaseTarget ? Math.max(0, (down[0] || 0) - ZERO_THREAT_BUFFER) : 0;
    const refGate = liveGates[0] || foe + '-nexus';
    const teamBaseDps = highGroundSquad.reduce((sum, a) => sum + siegeRate(a, refGate), 0);
    const nexusDps = highGroundSquad.reduce((sum, a) => sum + siegeRate(a, foe + '-nexus'), 0);
    const ticksToClearGates = liveGates.length === 0 ? 0 : teamBaseDps > 0 ? Math.ceil(gateHpTotal / teamBaseDps) : Infinity;
    const ticksToDestroyNexus = ticksToClearGates + (nexusDps > 0 ? Math.ceil(nexusHp / nexusDps) : Infinity);
    const singleGateHp = liveGates.length ? health(ctx, mem, liveGates[0]) : 0;
    const canFreeChipGate = zeroThreatTicks >= 2 * HZ && (exposedCrystals.length > 0 ||
      liveGates.length === 0 && teamBaseDps * zeroThreatTicks >= nexusHp * 0.25 ||
      liveGates.length > 0 && baseWaveEscorted && teamBaseDps * zeroThreatTicks >= singleGateHp * 0.35);
    const thirdRespawnTicks = down[2] || 0;
    const canRaceNexusBeforeThird = openInhibitors.length > 0 && enemyDownCount >= 3 && highGroundSquad.length >= Math.max(2, enemyAlive) &&
      (baseWaveEscorted || liveGates.length === 0) && ticksToDestroyNexus + 50 <= thirdRespawnTicks;
    const defense = enemyDownCount > 0 ? homeDefense(ctx, side) : undefined;
    const recommendedPosture = resolvePosture(ctx, foeNexus, zeroThreatTicks > 0);
    const val = {
      enemyAlive, enemyDownCount, nextRespawnTicks: down[0] || 0, thirdRespawnTicks,
      openInhibitors, exposedCrystals, liveGateCount: liveGates.length, gateHpTotal, nexusHp,
      baseWaveEscorted, zeroThreatTicks, onEnemyHighGround,
      teamBaseDps, ticksToClearGates, ticksToDestroyNexus,
      canFreeChipGate, canRaceNexusBeforeThird,
      homeUrgent: !!(defense && defense.urgent),
      homeReserveSeat: defense && defense.reserve ? defense.reserve : null,
      recommendedPosture,
    };
    mem._iTick = ctx.tick; mem._iSeat = h.seatId; mem._iPost = playPosture; mem._iVal = val;
    return val;
  }

  function push(ctx, mem, side, down, fit, target, minNeed, posture, zeroThreatTicks) {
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
    const minN = Math.max(1, minNeed ?? alive + 1);
    for (let n = crew.length; n >= minN; n--) {
      const team = crew.slice(0, n);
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
      // 1) Zero-threat guaranteed free base window (ACE + >4s before fastest respawn + wave already tanking):
      //    never waste 8-12s of 0-risk free Nexus turret / crystal damage by recalling or walking to an unspawned pit.
      if (zeroThreatTicks >= 2 * HZ && (baseObjective || tier === 'crystal') && escortEta === 0 && crew[n - 1].eta < zeroThreatTicks) {
        const freeDmg = capacity(start, zeroThreatTicks);
        if (freeDmg >= hp || freeDmg >= hp * 0.18) return result(false);
      }
      // 2) Contested / standard respawn-budgeted push:
      const idx = posture === 'aggressive_finish' && baseObjective && down.length >= 3
        ? Math.min(down.length - 1, 2)
        : Math.max(0, Math.min(down.length - 1, n - alive - 1));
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
      const group = !defense ? fit : defense.urgent ? fit.filter(a => dist(a.position, at(target.id)) <= GROUP_RADIUS)
        : fit.filter(a => a.seatId !== defense.reserve);
      const isBaseTarget = tierOf(target.id) === 'gate' || tierOf(target.id) === 'nexus';
      const minGroup = posture === 'aggressive_finish' && isBaseTarget && down.length >= 3
        ? Math.max(2, Math.min(fit.length, alive))
        : Math.max(2, Math.min(fit.length, alive + (hasBaron || isBaseTarget ? 0 : 1)));
      if (group.length < minGroup) continue;
      const action = push(ctx, mem, side, down, group, target, minGroup, posture, zeroThreatTicks);
      if (action) return action;
    }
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
    if (h.teleportTicksRemaining || h.recallTicksRemaining && !breakOwnRecall || h.castLockTicksRemaining || engaged(ctx, raw, foes)) return;
    if (raw?.cast && raw.cast.slot !== 'AA' && !isFarmCast(ctx, raw, raw.cast)) return;
    if (h.attackWindupTicks && (p.wait || dist(h.position,p.pos) > h.stats.attackRange + STRUCTURE_RADIUS - 5)) return;
    const recent = Object.entries(ctx.sense.lastSeenEnemies).filter(([seat,seen]) =>
      seen.elapsedTicks <= 3 * HZ && !ctx.sense.public.enemyRespawnTicks[seat] && dist(seen.position,p.pos) <= DEFENDER_RADIUS);
    const defenders = recent.length + foes.filter(e => dist(e.position, p.pos) <= DEFENDER_RADIUS).length;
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

  function convert(ctx, raw, mem = defaultMem) {
    const h = ctx.self;
    if (!h || !h.hp || !ctx.sense || !ctx.sense.public || !ctx.sense.public.enemyRespawnTicks) return;
    if (!mem.seen) mem.seen = new Map();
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
      if (SYNC_DISENGAGE && (downCount >= 1 && minDown <= ZERO_THREAT_BUFFER || mem.lastPosture === 'disengage_now') &&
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
    // Synchronized post-window disengagement: never leave a low-HP straggler or contract-recalled member alone in enemy base when an enemy is <=4s from spawning.
    if (!p && SYNC_DISENGAGE && !h.recallTicksRemaining && !h.teleportTicksRemaining && !h.castLockTicksRemaining) {
      const foeNexus = at(foe + '-nexus');
      const spawnImminent = downCount >= 1 && minDown <= ZERO_THREAT_BUFFER;
      if (dist(h.position, foeNexus) <= 3400 && !ctx.sense.visibleEnemies.some(e => e.hp > 0) &&
          (mem.lastPosture === 'disengage_now' || mem.lastPosture !== 'aggressive_finish' && spawnImminent && (prevBase || h.hp < h.maxHp * FIT_SHARE))) {
        return stage(h, raw, foeNexus, side, 4300, '收官同步后撤');
      }
    }
  }

  function wrap(agent) {
    const seatTick = agent.onTick, seatStart = agent.onMatchStart;
    let mem = {seen: new Map()};
    agent.onMatchStart = function (init) {
      mem = {seen: new Map()};
      defaultMem = mem;
      return seatStart ? seatStart.call(this, init) : undefined;
    };
    agent.onTick = function (ctx) {
      defaultMem = mem;
      const raw = seatTick.call(this, ctx);
      const converted = convert(ctx, raw, mem);
      if (converted?.move?.mode === 'path_to' && agent.blocksApproach?.(ctx, converted.move.target)) return raw;
      return converted || raw;
    };
    return agent;
  }

  return { inspect, convert, wrap };
}

const { inspect, convert, wrap } = createClosing();
module.exports = { SITES, DURABILITY, LANES, ROUTES, KEEP, createClosing, inspect, convert, wrap };
`);

const waveHazardModuleSource = compactStrategySource(`const {min, max, round, hypot} = Math;
const walkTo = target => ({mode:'path_to',target});
const stopMove = () => ({mode:'stop'});
const campSpells = Object.freeze(['P01','P02','P03','P04','P05','P06','P11','P19','P24']);
const notForWaves = Object.freeze(['P03','P09','P10','P12','P13','P15','P16','P17','P21','P25','P28']);
const mobility = Object.freeze(['P07','P08','P14','P20','P26']);
const baseStructure = id => /-(crystal|inhibitor|nexus)$|-gate-/.test(id || '');

function segmentGap(p,a,b) {
  const dx = b.x-a.x, dy = b.y-a.y, len2 = dx*dx+dy*dy;
  const t = len2 ? max(0,min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/len2)) : 0;
  return hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
}

function waveShape(f,slot) {
  const parts = f.kit[slot].primitives, st = f.stage(slot)?.geometry;
  if (st) return st;
  const p = parts.find(part => ['P02','P04','P05','P06','P11','P19'].includes(part.id) && !part.heroesOnly && part.damage);
  if (!p) return null;
  if (p.id === 'P02' || p.id === 'P11') return {shape:'line',range:p.range,width:p.width};
  if (p.id === 'P06') return {shape:'cone',range:p.range,angleDeg:p.angleDeg};
  if (p.id === 'P05' || f.kit[slot].targeting === 'self') return {shape:'self',radius:p.radius};
  return {shape:'circle',radius:p.radius};
}

function shapeHits(f,shape,aim,foes) {
  const here = f.here, d = f.dist(here,aim) || 1;
  if (shape.shape === 'line') {
    const end = {x:here.x+(aim.x-here.x)*shape.range/d,y:here.y+(aim.y-here.y)*shape.range/d};
    return foes.filter(m => segmentGap(m.position,here,end) <= shape.width/2+27);
  }
  if (shape.shape === 'cone') {
    const cos = Math.cos(min(Math.PI,shape.angleDeg*Math.PI/360));
    return foes.filter(m => {
      const r = f.dist(here,m.position);
      return r <= shape.range+27 && (r <= 27 || ((m.position.x-here.x)*(aim.x-here.x)+(m.position.y-here.y)*(aim.y-here.y))/(r*d) >= cos);
    });
  }
  const center = shape.shape === 'self' || shape.shape === 'ring' ? here : aim;
  return foes.filter(m => f.dist(center,m.position) <= shape.radius+27);
}

function clearCamp(ctx,action,order,mem) {
  const h = ctx.self, camp = order.obj;
  const campGap=order.dist(h.position,camp.position), jungler=order.role==='jungle';
  const foeAtCamp=()=>ctx.sense.visibleEnemies.some(e=>e.hp>0 && order.dist(e.position,camp.position)<=1500);
  const epic = require('./jungle').pits[camp.kind], jungle = jungler || (ctx.tick >= 16800 && order.role !== 'support');
  const commitFinish = !!(epic && (order.pitMode === 'commit' || require('@arena/sdk/tower-safety').inspectPit(ctx, camp).inCommitFinishWindow));
  const epicThreat = epic && !commitFinish && (order.contestedPit || order.pitMode === 'peel' || ctx.sense.visibleEnemies.some(e => e.hp > 0 &&
    (order.dist(e.position,h.position) <= 1600 || order.dist(e.position,camp.position) <= 1600)));
  if ((!epic && (h.groveInteractionRange || !jungle || action.move?.mode !== 'stop' && (!jungler || order.threatened || action.intentTag!=='清野')) ||
      epic && (epicThreat || camp.hp >= camp.maxHp && !(jungler && campGap <= 550))) ||
      order.hold || action.cast || h.attackWindupTicks || !camp.hp ||
      campGap > (camp.kind === 'baron' ? 955 : camp.kind === 'voidgrubs' ? 700 : epic || camp.kind === 'scuttle' ? 650 : 950) ||
      camp.hp <= ctx.math.estimateDamage('AA',camp.id)) return;
  if (camp.homeSide && action.move?.mode === 'path_to') {
    const home = require('./jungle').home(camp);
    if (action.move.target.x === home.x && action.move.target.y === home.y && order.dist(camp.position,home) > 550) return;
  }
  const fight = require('./teamfight');
  const f = fight(ctx,action,order,mem);
  const form = f.primitive('R','P28');
  if (form && !form.durationTicks && form.attackRange && f.use('R',camp)) return;
  for (const slot of ['Q','E','W']) {
    const state = h.skills[slot], skill = ctx.myHeroSpec[slot], parts = skill.primitives, primary=parts[0];
    if (!state.rank || state.cooldownTicks) continue;
    if (state.recastUntil > ctx.tick) {
      const p23 = parts.find(p => p.id === 'P23');
      if (p23 && (p23.followup.kind === 'detonate' || p23.followup.kind === 'dash_to_mark' && !order.threatened && order.safeLanding(camp.position)) && f.cast(slot,camp)) return;
      continue;
    }
    const manaFloor = jungler ? (epic ? 0.20 : camp.homeSide === order.side && !order.threatened ? 0.16 : 0.30) : jungle ? 0.35 : 0.45;
    if (h.resourceType === 'mana' && h.mana - (skill.manaCostByRank[state.rank-1] || 0) < h.maxMana * manaFloor ||
        epic && skill.cooldownTicksByRank[state.rank-1] > 280) continue;
    if (!order.threatened && skill.targeting==='unit' && skill.targetTeam!=='ally' && primary?.id==='P07' && primary.damage &&
        (!epic || campGap <= 320 && !foeAtCamp()) &&
        !parts.some(p=>p.id==='P14' || p.id==='P27') && order.safeLanding(camp.position) && f.cast(slot,camp)) return;
    if (skill.targeting === 'self' && primary?.id === 'P29' && primary.onHitDamage && f.use(slot,camp)) return;
    if (form?.formId === 'cougar' && h.transformedUntil > ctx.tick && primary?.id === 'P07' && f.use(slot,camp)) return;
    if (!order.threatened && primary?.id === 'P20' && primary.damage && campGap <= 280 &&
        !foeAtCamp() &&
        order.safeLanding(camp.position) && f.cast(slot,camp)) return;
    if (!parts.some(p => campSpells.includes(p.id) && !p.heroesOnly && (p.damage || p.stages)) ||
        parts.some(p => ['P07','P08','P09','P14','P15','P20','P26'].includes(p.id))) continue;
    if (skill.targetTeam === 'ally' || !skill.targetTeam && primary?.id === 'P17' && skill.targeting === 'unit' && !parts.some(p => p.id === 'P02')) {
      const blast = parts.find(p => p.id === 'P04');
      if (blast && campGap <= (blast.radius || 280)+35 && f.cast(slot,h)) return;
      continue;
    }
    if (f.cast(slot,camp)) return;
  }
}

function waveClear(ctx,action,order,mem,f) {
  if (action.cast?.slot==='AA' && ctx.sense.structures.some(t=>t.id===action.cast.targetUnitId)) return false;
  const h = ctx.self;
  const { ccLocked } = require('./survival');
  if (!h.lolRules || action.cast && action.cast.slot !== 'AA' || action.instantCast || h.attackWindupTicks || ccLocked(h)) return false;
  const near = ctx.sense.minions.filter(m => m.hp > 0 && m.side !== order.side && order.dist(h.position,m.position) <= 1000);
  if (!near.length) return false;
  const sieging = near.filter(m => (m.kind === 'super' || m.kind === 'siege') && m.targetId?.startsWith(order.side+'-') && baseStructure(m.targetId));
  const laning = order.lanePhase && !order.defense && !sieging.length;
  const aaHit = m => ctx.math.estimateDamage('AA',m.id);
  const cannonLow = near.some(m => m.kind === 'siege' && m.hp <= max(aaHit(m)*2,m.maxHp*0.35));
  const lowCount = laning ? near.filter(m => m.hp <= aaHit(m)*1.6).length : 0;
  const crowd = near.filter(m => order.dist(h.position,m.position) <= 750).length, crash = order.waveState === 'FAST_CRASH';
  if (laning ? lowCount < 2 && !cannonLow && !(crash && crowd >= 3) : crowd < 3 && !sieging.length && !(crash && crowd >= 2)) return false;
  const fight = require('./teamfight');
  f ||= fight(ctx,action,order,mem);
  const maxMana = h.maxMana || 0, cost = slot => ctx.myHeroSpec[slot].manaCostByRank[h.skills[slot].rank-1] || 0;
  const floor = slot => laning ? max(maxMana*0.3,['Q','W','E'].filter(k => k !== slot && h.skills[k].rank).reduce((s,k) => s+cost(k),0))
    : order.criticalBase ? 0 : maxMana*0.18;
  const slotsToTry = order.criticalBase && sieging.length ? ['Q','W','E','R'] : ['Q','W','E'];
  for (const slot of slotsToTry) {
    const skill = ctx.myHeroSpec[slot], parts = skill.primitives;
    if (!f.ready(slot) || skill.targetTeam === 'ally' || f.recast(slot) || parts.some(p => notForWaves.includes(p.id) || p.heroesOnly)) continue;
    if (h.resourceType === 'mana' && h.mana-cost(slot) < floor(slot)) continue;
    const shape = waveShape(f,slot);
    if (slot === 'R' && !(shape && skill.cooldownTicksByRank[h.skills.R.rank-1] <= 1200)) continue;
    const reach = f.reach(slot);
    const dash = parts.some(p => mobility.includes(p.id));
    if (shape) {
      let best, hits = [];
      for (const m of near) {
        if (shape.shape !== 'self' && f.gapTo(m) > reach) continue;
        const got = shapeHits(f,shape,m.position,near);
        if (got.length > hits.length || got.length === hits.length && best && m.hp < best.hp) { hits = got; best = m; }
        if (shape.shape === 'self') break;
      }
      if (!best) continue;
      const heavy = hits.some(m => m.kind === 'siege' || m.kind === 'super');
      const kills = laning ? hits.filter(m => ctx.math.estimateDamage(slot,m.id) >= m.hp) : [];
      const lastHits = kills.length >= 2 || kills.some(m => m.kind === 'siege');
      const worth = laning ? lastHits || crash && hits.length >= 3 : hits.length >= 3 || heavy && sieging.length || crash && hits.length >= 2;
      if (!worth || dash && (order.threatened || !f.safe(best.position))) continue;
      if (shape.shape === 'self' ? f.cast(slot) : f.cast(slot,skill.targeting==='unit'?best:undefined,best.position)) {
        action.intentTag = lastHits ? '技能补刀' : sieging.length ? '技能守家清兵' : '技能清兵';
        return true;
      }
      continue;
    }
    if (dash && order.threatened) continue;
    const blocked = parts.find(p => p.id === 'P01');
    const prey = near.filter(m => f.gapTo(m) <= reach && (m.kind === 'siege' || m.kind === 'super' || m.hp > aaHit(m) || f.gapTo(m) > h.stats.attackRange+60) &&
      ctx.math.estimateDamage(slot,m.id) >= m.hp && (!dash || f.safe(m.position)) &&
      (!blocked || !near.some(o => o !== m && f.gapTo(o) < f.gapTo(m) && segmentGap(o.position,f.here,m.position) <= blocked.width/2+27)))
      .sort((a,b) => (b.kind === 'siege' || b.kind === 'super') - (a.kind === 'siege' || a.kind === 'super') || a.hp-b.hp)[0];
    if (prey && (blocked ? f.cast(slot,prey,prey.position) : f.cast(slot,prey))) {
      action.intentTag = laning ? '技能补刀' : '技能清兵';
      return true;
    }
  }
  return false;
}

function minionEscape(ctx,action,order,mem) {
  const h = ctx.self;
  const { ccLocked } = require('./survival');
  if (!h.lolRules || action.instantCast || h.attackWindupTicks || ccLocked(h) || h.hp >= h.maxHp*0.3) return false;
  const on = ctx.sense.minions.filter(m => m.hp > 0 && m.side !== order.side && m.targetId === h.id);
  if (on.length < 3 && !on.some(m => m.kind === 'super' || m.kind === 'siege')) return false;
  if (ctx.sense.visibleEnemies.some(e => e.hp > 0 && order.dist(h.position,e.position) <= 1200)) return false;
  const fight = require('./teamfight');
  const f = fight(ctx,action,order,mem), home = order.fountain, planned = action.cast;
  const gap = order.dist(h.position,home) || 1;
  for (const slot of ['E','W','Q','R']) {
    const skill = ctx.myHeroSpec[slot], move = skill.primitives.find(p => p.id === 'P08' || p.id === 'P14' || p.id === 'P07' && skill.targeting !== 'unit');
    if (!move || !f.ready(slot) || skill.targetTeam === 'ally') continue;
    if (move.id === 'P14') { if (f.cast(slot)) break; continue; }
    if (move.id === 'P08') {
      const from = on.filter(m => f.gapTo(m) <= move.range).sort((a,b) => order.dist(b.position,home)-order.dist(a.position,home))[0];
      const g = from && f.gapTo(from);
      if (!g) continue;
      const land = {x:round(h.position.x+(h.position.x-from.position.x)*move.vaultDistance/g),y:round(h.position.y+(h.position.y-from.position.y)*move.vaultDistance/g)};
      if (ctx.nav.isWalkable(land) && order.safeLanding(land) && f.cast(slot,from)) break;
      continue;
    }
    const step = min(gap,move.dashDistance || f.reach(slot));
    const land = {x:round(h.position.x+(home.x-h.position.x)*step/gap),y:round(h.position.y+(home.y-h.position.y)*step/gap)};
    if (ctx.nav.isWalkable(land) && order.safeLanding(land) && f.cast(slot,undefined,land,Infinity)) break;
  }
  if (!action.cast || action.cast === planned) return false;
  action.move = walkTo(home);
  action.intentTag = '脱离兵线围攻';
  return true;
}

function crossesHazard(ctx,edge,goal) {
  const p=ctx.self.position, leg=ctx.nav.findPath(p,goal)[0] || goal;
  const dx=leg.x-p.x, dy=leg.y-p.y;
  const step=min(1,(ctx.self.stats.moveSpeed/10+2)/(hypot(dx,dy) || 1));
  return hypot(p.x+dx*step-edge.center.x,p.y+dy*step-edge.center.y)<=edge.distance;
}

function skirtHazard(ctx,order,goal) {
  const p=ctx.self.position;
  if (!order.hold || !order.threatened ||
      ![order.retreat,order.fountain].some(t=>t && order.dist(t,goal)<1)) return stopMove();
  const c=order.zoneEdge.center, dx=p.x-c.x, dy=p.y-c.y;
  const along=dx*(goal.y-p.y)-dy*(goal.x-p.x);
  const step=ctx.self.stats.moveSpeed/10+2, length=hypot(dx,dy);
  if (!length || !along) return stopMove();
  const k=(along>0 ? step : -step)/length;
  const next={x:round(p.x-dy*k),y:round(p.y+dx*k)};
  if (order.dist(next,goal)>=order.dist(p,goal) || order.dist(next,c)<=order.zoneEdge.distance ||
      !ctx.nav.isWalkable(next) || !order.safeLanding(next)) return stopMove();
  return {mode:'step_dir',dir:{x:next.x-p.x,y:next.y-p.y}};
}

module.exports = {
  campSpells,
  notForWaves,
  mobility,
  baseStructure,
  segmentGap,
  waveShape,
  shapeHits,
  clearCamp,
  waveClear,
  minionEscape,
  crossesHazard,
  skirtHazard,
};
`);

const combatGeomModuleSource = compactStrategySource(`const {max, min, round, hypot} = Math;
const walkTo = target => ({mode:'path_to',target});
const stopMove = () => ({mode:'stop'});
const slots = Object.freeze(['Q','W','E','R']);

function summoner(h,spells) {
  const i=h.summoners.findIndex(s=>spells.includes(s.spell) && !s.cooldownTicks);
  return i<0 ? undefined : i ? 'SUMMONER_2' : 'SUMMONER_1';
}

const dist = (a,b) => hypot(b.x-a.x,b.y-a.y);
const clip = n => round(max(0,min(${MAP_SIZE},n)));

function offset(a,b,length) {
  const d = dist(a,b) || 1;
  return {x:clip(a.x+(b.x-a.x)*length/d),y:clip(a.y+(b.y-a.y)*length/d)};
}

function hitsLine(origin, direction, target, range, width) {
  const len = hypot(direction.x,direction.y);
  if (!len) return false;
  const dx = target.x-origin.x, dy = target.y-origin.y, along = (dx*direction.x+dy*direction.y)/len;
  return along >= 0 && along <= range && Math.abs(dx*direction.y-dy*direction.x)/len <= width;
}

function movementLocked(h) {
  return h.rootedTicks>1 || h.grounded && h.groundedTicks!==1;
}

function mobilityBlocked(h,slot,skill,tick) {
  if (!h.lolRules || !movementLocked(h) || h.skills[slot].recastUntil>tick) return false;
  return skill.primitives.some(p=>p.id==='P07' || p.id==='P08' || p.id==='P20' || p.id==='P26' ||
    p.id==='P16' && p.effect.kind==='ally_arrival' || p.id==='P27' && p.command.kind==='swap') ||
    h.championId==='zed' && slot==='R' || h.championId==='yone' && slot==='Q' && h.skills.Q.stage===2;
}

function threatens(shot,side,point,ticks) {
  if (shot.side === side || shot.ticksToExpire <= 0 || ['P09','P17','P18'].includes(shot.primitiveId)) return false;
  const g = shot.geometry;
  if (g.shape === 'line') {
    if (shot.primitiveId === 'P01' && g.width === 18) return false;
    const speed = hypot(shot.velocity.x,shot.velocity.y);
    if (speed) return hitsLine(shot.position,shot.velocity,point,
      min(g.range,speed*min(ticks,shot.ticksToExpire))+43,g.width/2+43);
    return shot.ticksToImpact <= ticks && hitsLine(g.origin,g.direction,point,g.range,g.width/2+43);
  }
  if (shot.ticksToImpact > ticks) return false;
  if (g.shape === 'circle' || g.shape === 'ring') {
    const d = dist(point,g.center);
    return d <= g.radius+43 && (g.shape !== 'ring' || d+43 >= g.innerRadius);
  }
  if (g.shape === 'cone') {
    const dx = point.x-g.origin.x, dy = point.y-g.origin.y, r = hypot(dx,dy);
    const len = hypot(g.direction.x,g.direction.y);
    return r <= g.radius+43 && (r <= 43 || len && (dx*g.direction.x+dy*g.direction.y)/(r*len) >=
      Math.cos(min(Math.PI,g.angleDeg*Math.PI/360+Math.asin(min(1,43/r)))));
  }
  return false;
}

module.exports = {
  walkTo,
  stopMove,
  slots,
  summoner,
  dist,
  clip,
  offset,
  hitsLine,
  movementLocked,
  mobilityBlocked,
  threatens,
};
`);

const mapDataModuleSource = compactStrategySource(`function deepFreeze(obj) {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const key of Object.keys(obj)) deepFreeze(obj[key]);
  }
  return obj;
}

const lanes = {};
for (const [id, points] of Object.entries({
  top: [[1620,1620],[1350,2850],[1350,4580],[1350,7400],[1180,11250],[1350,12520],[1720,13380],[2180,13820],[2620,14280],[3480,14650],[4750,14820],[8600,14650],[11420,14650],[13150,14650],[14380,14380]],
  mid: [[1620,1620],[2750,2750],[3940,3940],[5260,5260],[6600,6600],[8000,8000],[9400,9400],[10740,10740],[12060,12060],[13250,13250],[14380,14380]],
})) {
  lanes[id] = points.map(([x, y]) => ({ x, y }));
}
lanes.bot = lanes.top.map(p => ({ x: 16000 - p.x, y: 16000 - p.y })).reverse();
deepFreeze(lanes);

const sites = {};
const rows = [
  ['nexus',1620,1620],['top-outer',1180,11250],['top-inner',1350,7400],['top-inhibitor',1350,4580],['top-crystal',1350,3780],
  ['mid-outer',6550,6680],['mid-inner',5260,5260],['mid-inhibitor',3940,3940],['mid-crystal',3420,3420],
  ['bot-outer',11250,1180],['bot-inner',7400,1350],['bot-inhibitor',4580,1350],['bot-crystal',3780,1350],
  ['gate-1',1950,2380],['gate-2',2380,1950],
];
for (const [id, x, y] of rows) sites['blue-' + id] = { x, y };
for (const [id, x, y] of rows) {
  const red = id.startsWith('top-') ? 'bot' + id.slice(3) : id.startsWith('bot-') ? 'top' + id.slice(3) : id;
  sites['red-' + red] = { x: 16000 - x, y: 16000 - y };
}
deepFreeze(sites);

const wardSites = deepFreeze([
  [6198,9600],[9185,6463],[2267,11520],[10660,2167],[585,12898],[1540,14460],[3103,15415],[3238,7338],
  [3728,5668],[7900,3358],[6980,5205],[9803,6400],[6815,9538],[13733,4480],[5340,13833],[15415,3103],
  [14460,1540],[12898,585],[12763,8663],[12273,10333],[8100,12643],[9020,10795],[11750,3650],[4250,12350],
].map(([x, y]) => ({ x, y })));

const shopBuilds = deepFreeze({
  meleeSupport: ['mercury_treads','locket','redemption','thornmail','force_of_nature','gargoyle_plate'],
  rangedSupport: ['lucidity_boots','redemption','locket','ardent_censer','chemtech_putrifier','rylai_scepter'],
  mage: ['luden_echo','sorcerer_shoes','zhonya_hourglass','deathcap','void_staff','liandry_mask'],
  apFighter: ['riftmaker','sorcerer_shoes','lich_bane','zhonya_hourglass','deathcap','void_staff'],
  tank: ['sunfire_aegis','plated_steelcaps','thornmail','force_of_nature','randuin_omen','gargoyle_plate'],
  marksman: ['ruined_blade','berserker_greaves','infinity_edge','lord_dominiks_regards','bloodthirster','guardian_angel'],
  assassin: ['ghostblade','lucidity_boots','axiom_arc','serylda_grudge','edge_of_night','guardian_angel'],
  fighter: ['trinity_force','plated_steelcaps','black_cleaver','sterak_gage','death_dance','guardian_angel'],
});

function skillDamages(p) {
  return [p.damage, p.openingDamage, p.bonusDamage, p.wallDamage, p.effect?.damage, ...(p.stages?.map(s => s.damage) || [])];
}

function createKitProfile(kitOrSpec) {
  const kit = Array.isArray(kitOrSpec)
    ? kitOrSpec
    : kitOrSpec && typeof kitOrSpec === 'object'
      ? ['Q', 'W', 'E', 'R'].flatMap(k => kitOrSpec[k]?.primitives || [])
      : [];
  let phys = 0, mag = 0, apSum = 0;
  for (const p of kit) for (const d of skillDamages(p)) {
    if (!d) continue;
    const apBps = Math.max(d.abilityPowerBps || 0, ...(d.abilityPowerBpsByRank || [0]));
    apSum += apBps;
    if (!(d.base > 0) && !(d.attackDamageBps > 0) && !(d.bonusAttackDamageBps > 0) && !(apBps > 0) && !d.baseByRank?.some(v => v > 0)) continue;
    if (d.type === 'physical') phys++;
    else if (d.type === 'magic') mag++;
  }
  return { phys, mag, apSum };
}

module.exports = {
  lanes,
  sites,
  wardSites,
  shopBuilds,
  createKitProfile,
};
`);

export const BUILTIN_SDK_MODULES: Readonly<Record<string, string>> = Object.freeze({
  '@arena/sdk/tower-safety': towerSafety,
  '@arena/sdk/grapple-clearance': grappleClearanceModuleSource,
  '@arena/sdk/roles': rolesModuleSource,
  '@arena/sdk/decision': decisionModuleSource,
  '@arena/sdk/closing-core': closingCoreModuleSource,
  '@arena/sdk/wave-hazard': waveHazardModuleSource,
  '@arena/sdk/combat-geom': combatGeomModuleSource,
  '@arena/sdk/map-data': mapDataModuleSource,
});

export const BUILTIN_SDK_RELATIVE_FALLBACKS: Readonly<Record<string, string>> = Object.freeze({
  'tower-safety.js': '@arena/sdk/tower-safety',
  'grapple-clearance.js': '@arena/sdk/grapple-clearance',
  'roles.js': '@arena/sdk/roles',
  'decision.js': '@arena/sdk/decision',
  'closing.js': '@arena/sdk/closing-core',
});

export const BUILTIN_SDK_SPECIFIERS: readonly string[] = Object.freeze(Object.keys(BUILTIN_SDK_MODULES));

export const BUILTIN_SDK_PROMPT_DOC: string = [
  '## Built-in Read-Only Seat SDK Modules (per-seat VM isolated, zero workspace byte cost)',
  "Call `require('@arena/sdk/...')` from any workspace `.js` file; each seat gets its own private VM module cache:",
  '- `@arena/sdk/tower-safety`: `{ publicTurrets, state, reset, geometry, towers, macroTactics, inspectPit }` — turret aggro/cover/escape guards, pit/flank/TP geometry & shared pit ledger.',
  '- `@arena/sdk/grapple-clearance`: `readonly number[][]` (256x256 terrain wall-clearance columns for Akshan E hook collision checks).',
  '- `@arena/sdk/roles`: `Readonly<Record<string, string>>` (166 champion slug -> tactical archetype role table).',
  '- `@arena/sdk/decision`: `{ choose, latch, deadband, progress, timerReady }` — priority hold/interrupt selector, hysteresis latch/deadband, stall tracker, skill timer check.',
  '- `@arena/sdk/closing-core`: `{ SITES, DURABILITY, LANES, ROUTES, KEEP, createClosing, inspect, convert, wrap }` — numbers-advantage siege planner & zero-threat ledger.',
  '- `@arena/sdk/wave-hazard`: `{ campSpells, notForWaves, mobility, baseStructure, segmentGap, waveShape, shapeHits, clearCamp, waveClear, minionEscape, crossesHazard, skirtHazard }`.',
  "  (Note: `wave-hazard` resolves `./teamfight`, `./survival`, and `./jungle` back into your seat's own workspace modules.)",
  '- `@arena/sdk/combat-geom`: `{ walkTo, stopMove, slots, summoner, dist, clip, offset, hitsLine, movementLocked, mobilityBlocked, threatens }` — pure combat & skillshot threat math.',
  '- `@arena/sdk/map-data`: `{ lanes, sites, wardSites, shopBuilds, createKitProfile }` — frozen S16 lane polylines, structure sites, ward spots, item builds, and kit damage profiler.',
  '### Workspace Override & Relative Fallback Rules',
  "1. Only `'./...'` workspace-relative modules and the 8 `'@arena/sdk/*'` specifiers above are allowed by `require()`.",
  '2. Relative imports `./tower-safety`, `./grapple-clearance`, `./roles`, `./decision`, and `./closing` automatically fall back to their `@arena/sdk/*` equivalents if the local file is omitted.',
  '3. Any local workspace file with the same relative path always takes precedence over the built-in fallback.',
  '4. Exported static tables (`lanes`, `sites`, `wardSites`, `shopBuilds`, `SITES`, `ROUTES`, `roles`) are frozen; clone with `{ ...shopBuilds }` or `.slice()` before mutating.',
].join('\n');
