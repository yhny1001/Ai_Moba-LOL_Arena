const jungle = require('./jungle');

const builds = {
  meleeSupport: ['mercury_treads', 'locket', 'redemption', 'thornmail', 'force_of_nature', 'gargoyle_plate'],
  rangedSupport: ['lucidity_boots', 'redemption', 'locket', 'ardent_censer', 'chemtech_putrifier', 'rylai_scepter'],
  mage: ['luden_echo', 'sorcerer_shoes', 'zhonya_hourglass', 'deathcap', 'void_staff', 'liandry_mask'],
  tank: ['sunfire_aegis', 'plated_steelcaps', 'thornmail', 'force_of_nature', 'randuin_omen', 'gargoyle_plate'],
  marksman: ['ruined_blade', 'berserker_greaves', 'infinity_edge', 'lord_dominiks_regards',
    'bloodthirster', 'guardian_angel'],
  assassin: ['ghostblade', 'lucidity_boots', 'axiom_arc', 'serylda_grudge', 'edge_of_night', 'guardian_angel'],
  fighter: ['trinity_force', 'plated_steelcaps', 'black_cleaver', 'sterak_gage', 'death_dance', 'guardian_angel']
};
const seats = ['top', 'jungle', 'mid', 'bot', 'support'];
const catalog = new Map();
let build, family, starter, counterBought, equipped, nextCombine, fullyBuilt;
let retreatLocked, previousHp, recentLoss, lossTick, previousFocus, focusUntil;

function classify(ctx, role) {
  const h = ctx.self;
  const kit = ['Q', 'W', 'E', 'R'].flatMap(slot => ctx.myHeroSpec[slot].primitives);
  const physical = kit.some(p => {
    const damage = [p.damage, p.openingDamage, p.bonusDamage, p.wallDamage, p.effect?.damage];
    for (const stage of p.stages || []) damage.push(stage.damage);
    return damage.some(d => d && (d.attackDamageBps > 0 || d.bonusAttackDamageBps > 0 ||
      [d.attackDamageBpsByRank, d.bonusAttackDamageBpsByRank, d.lethalityBpsByRank].some(a => a?.some(v => v > 0))));
  }) || ['ammo', 'fury'].includes(h.resourceType);
  const ranged = h.stats.attackRange >= 350;
  if (role === 'support') family = ranged ? 'rangedSupport' : 'meleeSupport';
  else if (!physical) family = ranged ? 'mage' : 'tank';
  else if (h.stats.attackRange >= 400) family = 'marksman';
  else family = kit.some(p => ['P14', 'P15'].includes(p.id) || p.followup?.kind === 'swap') ? 'assassin' : 'fighter';
  starter = role === 'support' || !physical && !ranged ? 'ruby_crystal' : physical ? 'long_sword' : 'amp_tome';
  build = builds[family].slice();
}

function item(ctx, id) {
  if (!catalog.has(id)) {
    const {tier, gold} = ctx.shop.getItem(id);
    catalog.set(id, {tier, gold});
  }
  return catalog.get(id);
}

function counter(stat) {
  const pen = {marksman: 'lord_dominiks_regards', assassin: 'serylda_grudge', fighter: 'black_cleaver'}[family];
  if (stat === 'qss_tenacity') return 'mercury_treads';
  if (stat === 'armor_pen' || stat === 'penetration' && pen) return pen;
  if (stat === 'magic_pen' || stat === 'penetration') return family === 'mage' ? 'void_staff' : undefined;
  if (stat === 'anti_heal') {
    if (family === 'marksman' || family === 'assassin') return 'mortal_reminder';
    return family === 'fighter' || family === 'tank' ? 'thornmail' : 'chemtech_putrifier';
  }
  if (stat === 'zhonya_rush' && family !== 'tank') return pen ? 'guardian_angel' : 'zhonya_hourglass';
}

// Only count orders actually issued in the shop. Passive income can arrive between failed buys.
const buyAttempts = new Map();
let lastShopBag, lastShopGold;
function observeShop(h) {
  const bag = h.inventory.map(slot => slot?.itemId || '').join('/');
  if (bag !== lastShopBag || h.gold < lastShopGold) {
    buyAttempts.clear();
    fullyBuilt = false;
  }
  lastShopBag = bag;
  lastShopGold = h.gold;
}
function canTryBuy(id) { return (buyAttempts.get(id) || 0) < 3; }
function recordOrder(op) {
  if (op?.op === 'buy') buyAttempts.set(op.itemId,(buyAttempts.get(op.itemId) || 0)+1);
  return op;
}
function purchase(ctx, o) {
  const h = ctx.self, bag = h.inventory;
  if (!build) classify(ctx, o.role);
  const buy = itemId => ({op: 'buy', itemId});
  if (!bag.some(Boolean) && canTryBuy(starter)) return h.gold >= ctx.shop.goldNeeded(starter) ? buy(starter) : undefined;
  const owns = id => bag.some(i => i?.itemId === id);
  const stat = o.directive.recommendedCounterStat;
  const goal = counter(stat) || counter(o.scoutedCounter);
  if (goal && goal !== counterBought) {
    const boot = build.findIndex(id => item(ctx, id).tier === 'boots');
    if (goal === 'mercury_treads') {
      if (boot >= 0 && !owns(build[boot])) build[boot] = goal;
    } else {
      let i = build.indexOf(goal);
      if (i < 0) i = build.findLastIndex((id, n) => n !== boot && !owns(id));
      if (i >= 0) {
        build.splice(i, 1);
        build.splice(stat === 'zhonya_rush' ? 0 : 2, 0, goal);
      }
    }
    counterBought = goal;
  }
  const goals = build.filter(id => !owns(id) && canTryBuy(id));
  fullyBuilt = !goals.length;
  if (fullyBuilt) return;
  const free = bag.includes(null);
  nextCombine = ctx.shop.goldNeeded(goals[0]);
  for (const [index, id] of goals.entries()) {
    const cost = ctx.shop.goldNeeded(id), full = item(ctx, id).gold;
    if (index) break;
    if ((!index || cost === full) && cost <= h.gold && (free || cost < full)) return buy(id);
    const parts = ctx.shop.buildPath(id).filter(p => p !== id && canTryBuy(p));
    parts.sort((a, b) => Number(item(ctx, a).tier === 'basic') - Number(item(ctx, b).tier === 'basic'));
    for (const part of parts) {
      const price = ctx.shop.goldNeeded(part), retail = item(ctx, part).gold;
      if (index && (owns(part) || price < retail)) continue;
      if (price <= h.gold && (free || price < retail)) return buy(part);
    }
  }
  if (!free && nextCombine === item(ctx, goals[0]).gold) {
    const slotIndex = bag.findIndex(i => {
      const p = item(ctx, i.itemId);
      return ['basic', 'intermediate'].includes(p.tier) && h.gold + Math.floor(p.gold * 0.7) >= nextCombine;
    });
    if (slotIndex >= 0) return {op: 'sell', slotIndex};
  }
}

const stop = () => ({mode: 'stop'});
const walk = target => ({mode: 'path_to', target});
const slotName = i => i === 0 ? 'SUMMONER_1' : 'SUMMONER_2';
const loaded = h => h.resourceType !== 'ammo' || h.resource > 0;
const readyAA = h => loaded(h) && !h.attackCooldownTicks && !h.attackWindupTicks;

function toward(a, b, distance) {
  const scale = Math.min(1, distance / (Math.hypot(b.x - a.x, b.y - a.y) || 1));
  return {x: Math.round(a.x + (b.x - a.x) * scale), y: Math.round(a.y + (b.y - a.y) * scale)};
}

function safeRecall(ctx, o) {
  const h = ctx.self, near = (u, r) => o.dist(h.position, u.position) <= r;
  return !o.threatened && !o.tower?.aggroTargetId?.includes?.('__unused__') &&
    !(o.tower && (o.tower.aggroTargetId === h.id || !o.cover && near(o.tower, 850))) &&
    !ctx.sense.minions.some(m => m.hp > 0 && m.side !== o.side && m.targetId === h.id) &&
    !ctx.sense.monsters.some(m => m.hp > 0 && m.hp < m.maxHp && near(m, 650)) &&
    !Object.values(ctx.sense.lastSeenEnemies).some(e => e.elapsedTicks < 60 && near(e, 900)) &&
    !ctx.sense.activeSkillshots.some(s => s.side !== o.side && s.ticksToImpact <= 15 &&
      o.dist(h.position, s.geometry.center || s.position) <= (s.geometry.radius || 0) + 350);
}

function escape(ctx, o, low, danger, lethal) {
  if (o.holdWave) o.laneDisengage = true;
  const exit = o.escapeTower?.(true);
  if (exit) return exit;
  const h = ctx.self, here = h.position;
  const back = o.retreat && o.dist(here, o.retreat) > 250 ? o.retreat : o.fountain;
  const a = {move: walk(back), intentTag: '撤回己方一侧'};
  o.retreatLocked = true;
  if (low && !danger && safeRecall(ctx, o)) return {move: {mode: 'recall'}, intentTag: '脱战回城'};
  const flash = h.summoners.findIndex(s => s.spell === 'flash' && !s.cooldownTicks);
  const cleanse = h.summoners.findIndex(s => s.spell === 'cleanse' && !s.cooldownTicks);
  if (danger && h.cleanseable && cleanse >= 0) a.instantCast = {slot: slotName(cleanse)};
  if (lethal && !a.instantCast && flash >= 0 && !h.grounded) {
    const threats = ctx.sense.structures.filter(t => t.side !== o.side && t.kind === 'turret' && t.hp > 0)
      .map(t => [t.position, 825]);
    for (const e of o.enemies) threats.push([e.position, (e.stats?.attackRange || 450) + 100]);
    for (const m of ctx.sense.minions) if (m.hp > 0 && m.targetId === h.id) threats.push([m.position, 700]);
    const clearance = p => threats.reduce((gap, [pos, range]) => Math.min(gap, o.dist(p, pos) - range), Infinity);
    const angle = Math.atan2(back.y - here.y, back.x - here.x);
    const current = clearance(here);
    let landing, best = current + 80;
    for (let i = 0; i < 8; i++) {
      const dir = angle + i * Math.PI / 4;
      const p = {x: Math.round(here.x + 399 * Math.cos(dir)), y: Math.round(here.y + 399 * Math.sin(dir))};
      if (p.x < 0 || p.y < 0 || p.x > 16000 || p.y > 16000 || !ctx.nav.isWalkable(p)) continue;
      const gap = clearance(p);
      if (gap > current && gap > best) { landing = p; best = gap; }
    }
    if (landing) return {...a, instantCast: {slot: slotName(flash), targetPos: landing}};
  }
  const heal = h.summoners.findIndex(s => s.spell === 'heal' && !s.cooldownTicks);
  if (!a.instantCast && danger && heal >= 0 && h.maxHp - h.hp >= 90 + 15 * h.level) a.instantCast = {slot: slotName(heal)};
  if (!danger) return a;
  const enemy = o.enemies.find(e => o.dist(here, e.position) <= 650);
  const active = h.inventory.find(i => i && !i.cooldownTicks &&
    ['locket', 'gargoyle_plate', 'redemption', 'ghostblade'].includes(i.itemId));
  if (active) a.cast = {slot: 'ITEM_ACTIVE', targetUnitId: active.itemId, targetPos: here};
  else {
    const shield = ['E', 'W', 'Q'].find(slot => {
      const s = h.skills[slot], spec = ctx.myHeroSpec[slot];
      const available = h.resourceType === 'ammo' ? h.mana : h.resource ?? h.mana;
      return s.rank && !s.cooldownTicks && s.charges !== 0 && spec.primitives.some(p => p.id === 'P17') &&
        (!['mana', 'energy', 'ammo'].includes(h.resourceType) || available >= spec.manaCostByRank[s.rank - 1]);
    });
    if (shield) a.cast = {slot: shield, targetUnitId: h.id, targetPos: here};
  }
  if (!a.instantCast && enemy) {
    const exhaust = h.summoners.findIndex(s => s.spell === 'exhaust' && !s.cooldownTicks);
    if (exhaust >= 0) a.instantCast = {slot: slotName(exhaust), targetUnitId: enemy.id};
  }
  return a;
}

function firingPoint(ctx, o, center, anchor, radius, safe) {
    const here = ctx.self.position;
    const angle = Math.atan2(anchor.y - center.y, anchor.x - center.x);
    let best, shortest = Infinity;
    for (const turn of [0, -0.55, 0.55, -1.05, 1.05]) {
      const p = {x: Math.round(center.x + radius * Math.cos(angle + turn)), y: Math.round(center.y + radius * Math.sin(angle + turn))};
      const travel = o.dist(here, p);
      if (travel < shortest && p.x >= 0 && p.y >= 0 && p.x <= 16000 && p.y <= 16000 && ctx.nav.isWalkable(p) && safe(p)) {
        best = p;
        shortest = travel;
      }
    }
    return best;
}

function lanePlan(ctx, o, safe) {
  const h = ctx.self, here = h.position, range = h.stats.attackRange;
  const back = o.retreat || o.fountain;
  const yieldFarm = o.role === 'support' && ctx.allies.some(a =>
    a.hp > 0 && a.seatId[1] !== '5' && o.dist(a.position, here) <= 1250);
  const windup = h.stats.attackWindupTicks || 3;
  const remainingHp = (m, gap, delay) => {
    const flight = range >= 400 ? Math.ceil(Math.max(0, gap - 27) / 105) : 1;
    const rate = (m.incomingMinionDamagePerTick || 0) + (m.incomingTowerDamagePerTick || 0);
    return m.hp - rate * (delay + windup + flight);
  };
  const canHold = safe(here);
  const farmQ = ['smolder', 'ezreal', 'jhin', 'sivir', 'graves'].includes(h.championId) && (!o.freeze || ctx.myHeroSpec.Q.targeting === 'unit') && !yieldFarm && canHold && !h.attackWindupTicks && h.skills.Q.rank && !h.skills.Q.cooldownTicks && h.skills.Q.charges !== 0 && (h.resourceType === 'ammo' ? h.mana : h.resource ?? h.mana) >= (ctx.myHeroSpec.Q.manaCostByRank[h.skills.Q.rank - 1] || 0) + 40;
  if (canHold && !yieldFarm && readyAA(h)) {
    let target, lowestHp = Infinity;
    for (const m of o.wave) {
      const gap = o.dist(here, m.position);
      if (gap > range + 27) continue;
      const projected = remainingHp(m, gap, 0);
      if (projected > 0 && projected < lowestHp && projected <= ctx.math.estimateDamage('AA', m.id)) {
        target = m;
        lowestHp = projected;
      }
    }
    if (target) return {move: stop(), cast: {slot: 'AA', targetUnitId: target.id}, intentTag: '补刀'};
  }
  if (farmQ) {
    const q = ctx.myHeroSpec.Q.primitives[0];
    let target, earliest = Infinity;
    for (const m of o.wave) {
      const gap = o.dist(here, m.position);
      if (gap > q.range || !ctx.math.canExecute('Q', m.id)) continue;
      const rate = (m.incomingMinionDamagePerTick || 0) + (m.incomingTowerDamagePerTick || 0);
      const lifetime = rate ? m.hp / rate : Infinity;
      if (lifetime <= (q.castDelayTicks || 0) + gap / (q.projectileSpeed || Infinity)) continue;
      const before = toward(here, m.position, Math.max(0, gap - (q.width || 0) / 2 - 45));
      if (q.blockedByMinions && ctx.math.isBlockedByMinion(here, before, q.width)) continue;
      if (!target || lifetime < earliest) { target = m; earliest = lifetime; }
    }
    if (target) return {move: stop(), cast: {slot: 'Q', targetUnitId: target.id, targetPos: target.position}, intentTag: '技能收兵'};
  }
  let stand, clearTarget, deadline = Infinity, shortestTravel = Infinity;
  const push = !o.freeze && (o.crash || o.convert || o.siege || o.slowPush || !o.enemiesNear);
  const attackPeriod = Math.ceil(1000 / Math.max(1, h.stats.attacksPerThousandTicks || 35));
  let nextLastHit = Infinity, clashStand, nearestClash = Infinity;
  for (const m of o.wave) {
    const gap = o.dist(here, m.position);
    if (o.clash && o.dist(m.position, o.clash) > 1400 && gap > range + 100) continue;
    const hold = canHold && gap <= range + 15;
    const anchor = o.front && o.dist(o.front.position, back) < o.dist(m.position, back) ? o.front.position : back;
    const farmRadius = range >= 400 && !o.enemiesNear ? range * 0.72 : range - 12;
    const point = hold ? here : firingPoint(ctx, o, m.position, anchor, Math.max(1, farmRadius), safe);
    if (!point) continue;
    const travel = hold ? 0 : Math.ceil(o.dist(here, point) / Math.max(1, h.stats.moveSpeed / 10));
    const delay = Math.max(h.attackCooldownTicks, h.attackWindupTicks + travel);
    const shotGap = o.dist(point, m.position);
    const engaged = m.incomingMinionDamagePerTick > 0 || m.incomingTowerDamagePerTick > 0 || o.front && o.dist(m.position, o.front.position) <= 950;
    if (engaged && gap < nearestClash) {
      nearestClash = gap;
      clashStand = point;
    }
    const projected = remainingHp(m, shotGap, delay);
    if (projected <= 0) continue;
    const rate = (m.incomingMinionDamagePerTick || 0) + (m.incomingTowerDamagePerTick || 0);
    const damage = ctx.math.estimateDamage('AA', m.id);
    const wait = projected <= damage ? 0 : rate > 0 ? Math.ceil((projected - damage) / rate) : Infinity;
    const window = projected - rate * (Number.isFinite(wait) ? wait : 0) > 0 ? delay + wait : Infinity;
    const expires = rate > 0 ? delay + projected / rate : Infinity;
    if (!hold && window > 100 && gap > 1400 && o.front && o.dist(m.position, o.front.position) > 1100) continue;
    nextLastHit = Math.min(nextLastHit, window);
    if (Number.isFinite(window) && (!stand || expires < deadline || expires === deadline && travel < shortestTravel)) {
      deadline = expires;
      shortestTravel = travel;
      stand = point;
    }
    if (push && !yieldFarm && readyAA(h)) {
      if (hold && (!clearTarget || m.hp < clearTarget.hp)) clearTarget = m;
    }
  }
  if (clearTarget && nextLastHit >= attackPeriod) return {move: stop(), cast: {slot: 'AA', targetUnitId: clearTarget.id}, intentTag: '清线推进'};
  stand = stand || clashStand;
  if (stand) return {move: stand === here || h.attackWindupTicks ? stop() : walk(stand), intentTag: '接线等尾刀'};
}

function objective(ctx, o, target, radius, tag, safe, rally) {
  const h = ctx.self, range = h.stats.attackRange;
  const inRange = o.dist(h.position, target.position) <= range + radius;
  const point = rally || toward(target.position, o.retreat || o.fountain, Math.max(1, range - 15));
  const a = {move: inRange ? stop() : walk(safe(point) ? point : o.staging), intentTag: tag};
  if (inRange && target.hp > 0 && readyAA(h)) a.cast = {slot: 'AA', targetUnitId: target.id};
  o.target = target;
  return a;
}

module.exports = (ctx, o) => {
  const h = ctx.self, here = h.position, tick = ctx.tick;
  const towerExit = o.escapeTower?.(false);
  if (towerExit) return towerExit;
  if (h.hp && o.nearFountain) {
    observeShop(h);
    if (!o.atShop) {
      const lowMana = (!h.resourceType || h.resourceType === 'mana' || h.resourceType === 'energy') && h.mana < h.maxMana*0.55;
      const needsSupplies = o.threatened ? h.hp < h.maxHp*0.35
        : h.hp < h.maxHp*0.85 || lowMana || purchase(ctx,o);
      if (needsSupplies) {
        o.returningToShop = true;
        return {move:{mode:'path_to',target:o.fountain},intentTag:'泉水补给'};
      }
    }
  }
  const dist = point => o.dist(here, point);
  const towers = ctx.sense.structures.filter(s => s.hp > 0 && s.side !== o.side && s.kind === 'turret');
  const safe = p => (o.knownTurrets || towers).every(t => o.dist(t.position,p)>860 || o.safeCover?.(t));
  const towerDanger = towers.some(t => t.aggroTargetId === h.id || !safe(here) && dist(t.position) <= 825);
  const loss = Math.max(0, (previousHp ?? h.hp) - h.hp);
  previousHp = h.hp;
  if (tick - lossTick > 16) recentLoss = 0;
  if (loss) {
    recentLoss = Math.max(loss, recentLoss);
    lossTick = tick;
  }
  const isolated = o.enemiesNear > o.alliesNear && (o.alliesNear === 1 || o.enemiesNear >= o.alliesNear + 2);
  const lethal = recentLoss > 0 && h.hp + (h.shield || 0) <= recentLoss * 1.5;
  const low = h.hp <= h.maxHp * 0.26;
  const even = o.alliesNear >= o.enemiesNear;
  const danger = towerDanger || isolated || lethal;
  const shedAggro = o.minionAggro >= 3 && o.threatened && (o.alliesNear === 1 || !even);
  const invitation = ctx.comms.activeContract?.request;
  let rally, boss, building, escort;
  if (invitation?.rallyPos) {
    const {targetId, intent, rallyPos} = invitation;
    boss = ctx.sense.monsters.find(m => ['herald', 'baron', 'elemental_dragon', 'elder_dragon'].includes(m.kind) && (targetId ? m.id === targetId : o.dist(m.position, rallyPos) <= 850 && (m.kind.includes('dragon') ? intent === 'CONTEST_DRAGON' : intent === 'START_BARON')));
    building = !boss && intent === 'PUSH_TOWER' && ctx.sense.structures.find(s => s.side !== o.side && s.hp > 0 && (targetId ? s.id === targetId : o.dist(s.position, rallyPos) <= 100));
    const hero = ctx.sense.visibleEnemies.find(e => e.hp > 0 && e.id === targetId);
    const center = building?.position || boss?.position || hero?.position || rallyPos;
    if (building) {
      for (const m of ctx.sense.minions) {
        if (m.hp <= 0 || m.side !== o.side || building.lane && building.lane !== m.lane) continue;
        if (!escort || o.dist(m.position, center) < o.dist(escort.position, center)) escort = m;
      }
    }
    const covered = escort && o.dist(escort.position, center) <= 800;
    const standSafe = p => towers.every(t => o.dist(t.position, p) > 825 || building && t.id === building.id && covered && t.aggroTargetId !== h.id);
    const behindWave = building && escort && !covered;
    const radius = behindWave ? Math.max(75, h.stats.attackRange * 0.36) : building && !covered ? Math.max(860, h.stats.attackRange) : Math.max(1, h.stats.attackRange - 8);
    rally = !building && !boss && !hero && standSafe(center) && ctx.nav.isWalkable(center) ? center : firingPoint(ctx, o, behindWave ? escort.position : center, behindWave ? o.fountain : escort?.position || here, radius, standSafe);
    o.rallyEta = rally ? Math.ceil(Math.max(0, dist(rally) - 35) / Math.max(1, h.stats.moveSpeed / 10)) + (dist(rally) > 35 ? h.attackWindupTicks : 0) : 0;
    if (low) o.rallyReason = 'LOW_HP_MP';
    else if (danger || o.defense || !rally) o.rallyReason = 'DANGER_FOG';
    else if (o.catchWave && o.rallyEta > 65 && !ctx.allies.some(a => a.hp > 0 && o.dist(a.position, center) <= 1000 && (hero || boss?.hp > 0 || covered || ctx.sense.visibleEnemies.some(e => e.hp > 0 && o.dist(e.position, center) <= 1050)))) o.rallyReason = 'WAVE_TRAPPED';
    if (o.request && (danger || low || o.defense || !rally)) o.request = undefined;
  }
  if (o.atShop) retreatLocked = false;
  if (danger || low && !o.atShop) retreatLocked = true;
  else if (!o.threatened || !recentLoss || h.hp > h.maxHp * 0.28) retreatLocked = false;
  if (retreatLocked) {
    if (h.recallTicksRemaining && !danger && safeRecall(ctx, o)) return {};
    return escape(ctx, o, low, danger || !!o.threatened, lethal || (towerDanger || isolated) && recentLoss > 0 && h.hp < h.maxHp * 0.38);
  }
  const laneAction = o.laneAction?.();
  if (laneAction) return laneAction;
  if (h.recallTicksRemaining && safeRecall(ctx, o)) return {};
  if (o.atShop) {
    const shopOp = recordOrder(purchase(ctx, o));
    if (shopOp) return {move: stop(), shopOp, intentTag: '购买装备'};
    const manaLow = ['mana', 'energy'].includes(h.resourceType) && h.mana < h.maxMana * 0.55;
    if (!o.threatened && (h.hp < h.maxHp * 0.85 || manaLow)) return {move: stop(), intentTag: '泉水补给'};
    const tp = h.summoners.findIndex(s => s.spell === 'teleport' && !s.cooldownTicks);
    if (tp >= 0 && tick >= 6000 && !o.defense && !o.request && safeRecall(ctx, o) && o.front &&
        o.front.hp > o.front.maxHp * 0.75 && dist(o.front.position) > 4500 && safe(o.front.position)) {
      return {cast: {slot: slotName(tp), targetUnitId: o.front.id}, intentTag: '传送接线'};
    }
  }
  const request = o.request;
  const pitCall = request && (boss || !request.targetId && ['START_BARON', 'CONTEST_DRAGON'].includes(request.intent));
  const pit = pitCall ? boss?.position || request.rallyPos : undefined;
  const supported = e => ctx.allies.some(a => a.hp > 0 && (a.attackTargetId === e.id || o.dist(a.position, e.position) <= (a.stats?.attackRange || 450) + 350));
  const reach = h.stats.attackRange + 43;
  const shotPoint = e => toward(e.position, here, Math.max(1, h.stats.attackRange - 8));
  const enemyBase = o.side === 'blue' ? {x: 14380, y: 14380} : {x: 1620, y: 1620};
  o.fightSafe = (p, ticks = 8) => {
    if (!ctx.nav.isWalkable(p) || towers.some(t => o.dist(t.position, p) <= 825) || o.dist(p, enemyBase) <= 560) return false;
    const joins = u => u.hp > 0 && o.dist(u.position, p) <= (u.stats?.attackRange || 450) + 43 + ticks * (u.stats?.moveSpeed || 350) / 10;
    return ctx.sense.visibleEnemies.filter(joins).length <= 1 + ctx.allies.filter(joins).length;
  };
  const canShoot = e => dist(e.position) <= reach && o.fightSafe(here);
  const foes = o.enemies.filter(e => o.dist(e.position, enemyBase) > 560 && (canShoot(e) || !towers.some(t => o.dist(t.position, e.position) <= 800) && o.fightSafe(shotPoint(e))));
  foes.sort((a, b) => dist(a.position) - dist(b.position));
  const engagedBoss = m => m.hp > 0 && m.hp < m.maxHp &&
    ['elemental_dragon', 'elder_dragon', 'herald', 'baron'].includes(m.kind) && dist(m.position) <= 1500 &&
    ctx.allies.some(a => a.hp > 0 && o.dist(a.position, m.position) <= a.stats.attackRange + 68);
  const localPit = pit || ctx.sense.monsters.find(engagedBoss)?.position;
  const inReach = e => dist(e.position) <= reach + (e.hp < e.maxHp * 0.4 ? 650 : 350);
  const nearbyFight = e => inReach(e) && supported(e) && (o.fighting.includes(e.id) || e.id === previousFocus && tick <= focusUntil);
  const contest = localPit && foes.find(e => o.dist(e.position, localPit) <= 1200 && dist(e.position) <= Math.max(1000, reach + 350));
  const called = foes.find(e => e.id === request?.targetId && inReach(e) && supported(e));
  const exposed = foes.find(e => inReach(e) && supported(e) && e.hp < e.maxHp * 0.4);
  const fighting = foes.find(nearbyFight);
  const assist = foes.find(e => canShoot(e) && supported(e) && (o.siege || o.waveAdvantage >= 0 || !o.wave.length));
  const teamTarget = called || exposed || fighting || contest || assist;
  const enemy = even && teamTarget || foes.find(canShoot) || foes[0];
  const combat = () => {
    previousFocus = enemy.id;
    focusUntil = tick + 35;
    o.focus = enemy;
    o.target = enemy;
    o.combat = true;
    const a = {move: canShoot(enemy) ? stop() : walk(shotPoint(enemy)), intentTag: '前排集火'};
    if (h.attackCooldownTicks && h.stats.attackRange >= 400 && dist(enemy.position) < reach - 65) {
      const dx = here.x - enemy.position.x, dy = here.y - enemy.position.y;
      const gap = Math.hypot(dx, dy) || 1;
      const radius = h.stats.attackRange - 10;
      const back = {x: Math.round(enemy.position.x + dx * radius / gap), y: Math.round(enemy.position.y + dy * radius / gap)};
      if (o.fightSafe(back)) a.move = walk(back);
    }
    return a;
  };
  const ward = point => {
    if (!h.wardCharges || h.wardCooldownTicks || dist(point) > 600 || o.alliesNear < 2) return;
    if (!ctx.sense.wards?.some(w => w.side === o.side && o.dist(w.position, point) < 450)) {
      return {slot: 'WARD', targetPos: point};
    }
  };
  if (o.defense) {
    if (dist(o.fountain) > 4800 && safeRecall(ctx, o)) return {move: {mode: 'recall'}, intentTag: '回防高地'};
    if (enemy && even && o.dist(enemy.position, o.fountain) < 3200) return combat();
    if (!ctx.sense.visibleEnemies.some(e => e.id === o.defense.id)) return objective(ctx, o, o.defense, 27, '回防清线', safe);
    return {move: walk(o.retreat || o.fountain), intentTag: '回防高地'};
  }
  if (even && teamTarget && (teamTarget !== assist || called || exposed || fighting || contest)) return combat();
  if (shedAggro) {
    const attackers = ctx.sense.minions.filter(m => m.hp > 0 && m.side !== o.side && m.targetId === h.id);
    const closest = attackers.sort((a,b) => dist(a.position) - dist(b.position))[0];
    if (closest && dist(closest.position) <= 700) {
      const point = firingPoint(ctx, o, closest.position, o.retreat || o.fountain, 725, safe);
      if (point) return {move: walk(point), intentTag: '拉开小兵仇恨'};
    }
  }
  const structure = o.structure;
  const escorted = o.front && structure && o.dist(o.front.position, structure.position) <= 800;
  const canSiege = escorted && even && (structure.kind !== 'turret' || o.structureCover);
  const arrived = request && rally && dist(rally) <= 35;
  const inSiegeRange = canSiege && dist(structure.position) <= h.stats.attackRange + 100;
  const localOpening = canSiege && dist(structure.position) <= 1800 && (o.convert || o.siege || !o.enemiesNear);
  const liveCall = request?.targetId && (o.enemies.some(e => e.id === request.targetId) || ctx.sense.monsters.some(m => m.id === request.targetId && m.hp > 0));
  if (canSiege && (inSiegeRange && (o.convert || !o.enemiesNear) || (!request || request.targetId === structure.id || !liveCall && (arrived || localOpening)) && (inSiegeRange || localOpening || request?.targetId === structure.id))) {
    return objective(ctx, o, structure, 100, '护兵拆建筑', safe, request && building?.id === structure.id ? rally : undefined);
  }
  const contractCamp = request?.targetId && ctx.sense.monsters.find(m => m.id === request.targetId && m.hp > 0 && (arrived || dist(m.position) <= 1000));
  const alliedCamp = !request && even && ctx.sense.monsters.find(engagedBoss);
  const camp = contractCamp || alliedCamp || jungle(ctx, o);
  if (contractCamp || alliedCamp) o.epic = ['elemental_dragon', 'elder_dragon', 'herald', 'baron'].includes(camp.kind);
  o.obj = camp;

  const requestedCamp = request && camp && (request.targetId === camp.id || !request.targetId && pitCall && o.dist(camp.position, pit) <= 850);
  if (camp && (requestedCamp || !request && (o.role === 'jungle' || even && engagedBoss(camp)))) {
    if (o.epic && camp.hp > camp.maxHp * 0.65 && ctx.sense.visibleEnemies.some(e => e.hp > 0 && o.dist(e.position, camp.position) <= 1200)) {
      if (even && enemy && o.dist(enemy.position, camp.position) <= 1200) return combat();
      const staging = toward(camp.position, o.retreat || o.fountain, 1050);
      return {move: safe(staging) ? walk(staging) : stop(), intentTag: '守住资源入口'};
    }
    const a = objective(ctx, o, camp, 68, o.epic ? '控制资源' : '清野', safe, requestedCamp ? rally : undefined);
    const smite = h.summoners.findIndex(s => s.spell === 'smite' && !s.cooldownTicks);
    if (smite >= 0 && camp.hp > 0 && camp.hp <= (h.smiteDamage ?? 490 + 28 * h.level) && dist(camp.position) <= 550) {
      a.instantCast = {slot: slotName(smite), targetUnitId: camp.id};
    } else if (o.epic && !a.cast) {
      const vision = ward(camp.position);
      if (vision) a.cast = vision;
    }
    return a;
  }
  if (request && !arrived) {
    const a = {move: walk(rally),
      intentTag: '集合待命'};
    const vision = pit && ward(pit);
    if (vision) a.cast = vision;
    return a;
  }
  const canBuy = !fullyBuilt && h.gold >= Math.max(o.lanePhase ? 1300 : 0, Math.min(1600, nextCombine));
  const waveDelivered = escorted && structure.kind === 'turret' && dist(structure.position) <= 2000;
  const recallWindow = !o.catchWave && o.front && (waveDelivered || o.dist(o.front.position, o.anchor) <= 1750 && !o.wave.some(m => o.dist(m.position, o.front.position) <= 950));
  if (!(o.lanePhase && o.waveToCollect && h.hp>=h.maxHp*0.60) && recallWindow && !request && !o.atShop && !o.siege && !o.convert && (canBuy || h.hp < h.maxHp*(o.lanePhase ? 0.38 : 0.5)) && safeRecall(ctx, o)) {
    return {move: {mode: 'recall'}, intentTag: '收线回城'};
  }
  const plan = lanePlan(ctx, o, safe);
  if (plan?.intentTag === '补刀' || plan?.intentTag === '技能收兵') return plan;
  if (even && enemy && canShoot(enemy) && o.minionAggro < 3 && (assist || o.siege || o.spikeLead || o.waveAdvantage > 1 || ctx.math.canExecute('AA', enemy.id))) return combat();
  for (const m of ctx.sense.monsters) {
    if (o.lanePhase || !['elemental_dragon', 'herald', 'baron', 'elder_dragon'].includes(m.kind) || m.hp > 0) continue;
    const first = {elemental_dragon: 6000, herald: 9600, baron: 24000}[m.kind];
    const eta = m.respawnTicksRemaining > 0 ? m.respawnTicksRemaining : (first ?? -1) - tick;
    if (eta <= 0 || eta > 210 || dist(m.position) > 2600 || !safe(m.position) || o.catchWave && eta > 80) continue;
    if (!ctx.allies.some(a => a.hp > 0 && o.dist(a.position, m.position) < 1000)) continue;
    const vision = ward(m.position);
    return {move: dist(m.position) <= 550 ? stop() : walk(toward(m.position, o.fountain, 450)),
      ...(vision && {cast: vision}), intentTag: '随队布置视野'};
  }
  if (plan) return plan;
  if (canSiege) {
    return objective(ctx, o, structure, 100, '推进建筑', safe);
  }
  const front = o.front?.position || o.staging;
  const stand = o.front ? toward(front, o.retreat || o.fountain, Math.max(75, h.stats.attackRange * 0.36)) : front;
  const point = safe(stand) && ctx.nav.isWalkable(stand) ? stand : o.retreat || o.staging;
  return {move: walk(point), intentTag: '迎接兵线'};
};

const spawnFountains = {"blue":{"center":{"x":1620,"y":1620},"radius":560},"red":{"center":{"x":14380,"y":14380},"radius":560}};
module.exports.opening = (ctx,openingItem) => {
  if (equipped) return;
  const h = ctx.self;
  if (h.inventory.some(Boolean)) { equipped = true; return; }
  const fountain = spawnFountains[h.seatId[0] === 'B' ? 'blue' : 'red'];
  const shopRadius = h.lolRules ? fountain.radius / 4 : fountain.radius;
  if (Math.hypot(h.position.x-fountain.center.x,h.position.y-fountain.center.y) > shopRadius ||
      !h.hp || h.hp < h.maxHp*0.85 || ctx.sense.visibleEnemies.length || ctx.sense.activeSkillshots.length || ctx.comms.activeContract) return;
  const role = ['top','jungle','mid','bot','support'][Number(h.seatId[1])-1];
  if (!build) classify(ctx,role);
  observeShop(h);
  const first = openingItem || starter;
  if (canTryBuy(first) && h.gold >= ctx.shop.goldNeeded(first))
    return {move:{mode:'stop'},shopOp:recordOrder({op:'buy',itemId:first}),intentTag:role === 'jungle' ? '前往野区' : '分路上线'};
};
module.exports.reset = () => {
  buyAttempts.clear(); lastShopBag = lastShopGold = undefined;
  catalog.clear();
  build = counterBought = previousHp = previousFocus = undefined;
  focusUntil = -1;
  equipped = fullyBuilt = retreatLocked = false;
  nextCombine = Infinity;
  recentLoss = 0;
  lossTick = -20;
  jungle.reset?.();
};
module.exports.reset();
