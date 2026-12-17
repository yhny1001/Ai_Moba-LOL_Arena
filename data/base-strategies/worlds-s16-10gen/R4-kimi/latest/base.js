const jungle = require('./jungle');
const builds = {"meleeSupport":["mercury_treads","locket","redemption","thornmail","force_of_nature","gargoyle_plate"],"rangedSupport":["lucidity_boots","redemption","locket","ardent_censer","chemtech_putrifier","rylai_scepter"],"mage":["luden_echo","sorcerer_shoes","zhonya_hourglass","deathcap","void_staff","liandry_mask"],"tank":["sunfire_aegis","plated_steelcaps","thornmail","force_of_nature","randuin_omen","gargoyle_plate"],"marksman":["ruined_blade","berserker_greaves","infinity_edge","lord_dominiks_regards","bloodthirster","guardian_angel"],"assassin":["ghostblade","lucidity_boots","axiom_arc","serylda_grudge","edge_of_night","guardian_angel"],"fighter":["trinity_force","plated_steelcaps","black_cleaver","sterak_gage","death_dance","guardian_angel"]};
let archetype, starter, build, nextCombine = Infinity, fullyBuilt = false;
const catalog = new Map();
function item(ctx, id) {
  if (!catalog.has(id)) {
    const spec = ctx.shop.getItem(id);
    catalog.set(id,{tier:spec.tier,gold:spec.gold});
  }
  return catalog.get(id);
}
function hasAdScaling(p) {
  const damages = [p.damage, p.openingDamage, p.bonusDamage, p.wallDamage, p.effect?.damage, ...(p.stages?.map(s => s.damage) || [])];
  return damages.some(d => d && (d.attackDamageBps > 0 || d.bonusAttackDamageBps > 0 ||
    d.attackDamageBpsByRank?.some(v => v > 0) || d.bonusAttackDamageBpsByRank?.some(v => v > 0) ||
    d.lethalityBpsByRank?.some(v => v > 0)));
}
function classify(ctx, role) {
  const range = ctx.self.stats.attackRange;
  const kit = ['Q','W','E','R'].flatMap(k => ctx.myHeroSpec[k].primitives);
  const ad = kit.some(hasAdScaling) || ctx.self.resourceType === "fury" || ctx.self.resourceType === "ammo";
  if (role === 'support') archetype = range < 350 ? 'meleeSupport' : 'rangedSupport';
  else if (!ad) archetype = range < 350 ? 'tank' : 'mage';
  else if (range >= 400) archetype = 'marksman';
  else archetype = kit.some(p => p.id === 'P14' || p.id === 'P15' || p.id === 'P23' && p.followup?.kind === 'swap') ? 'assassin' : 'fighter';
  starter = role === 'support' ? 'ruby_crystal' : ad ? 'long_sword' : range < 350 ? 'ruby_crystal' : 'amp_tome';
  build = builds[archetype];
}
const pen = {marksman:'lord_dominiks_regards', assassin:'serylda_grudge', fighter:'black_cleaver'};
let appliedCounter;
function counterItem(stat) {
  const support = archetype.endsWith('Support'), physical = pen[archetype];
  if (stat === 'qss_tenacity') return 'mercury_treads';
  if (stat === 'armor_pen' || stat === 'penetration' && physical) return physical;
  if (stat === 'magic_pen' || stat === 'penetration') return archetype === 'mage' ? 'void_staff' : undefined;
  if (stat === 'anti_heal') {
    if (archetype === 'marksman' || archetype === 'assassin') return 'mortal_reminder';
    if (archetype === 'fighter' || archetype === 'tank') return 'thornmail';
    if (archetype === 'mage' || support) return 'chemtech_putrifier';
  }
  if (stat === 'zhonya_rush') return physical ? 'guardian_angel' : support || archetype === 'mage' ? 'zhonya_hourglass' : undefined;
}
function adapt(ctx, order, owns) {
  const counter = counterItem(order.directive.recommendedCounterStat) || counterItem(order.scoutedCounter);
  if (!counter || counter === appliedCounter) return;
  const next = build.slice(), boots = next.findIndex(id => item(ctx,id).tier === 'boots');
  if (counter === 'mercury_treads') {
    if (!owns(next[boots])) next[boots] = counter;
  } else {
    // Move an existing counter forward, or replace an unfinished non-boot goal.
    let index = next.indexOf(counter);
    if (index < 0) index = next.findLastIndex((id,i) => i !== boots && !owns(id));
    if (index >= 0) {
      next.splice(index,1);
      next.splice(order.directive.recommendedCounterStat === 'zhonya_rush' ? 0 : 2,0,counter);
    }
  }
  build = next;
  appliedCounter = counter;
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
function purchase(ctx, order) {
  const h = ctx.self, inventory = h.inventory;
  if (!build) classify(ctx,order.role);
  if (!inventory.some(Boolean) && canTryBuy(starter)) {
    if (h.gold >= (starter === 'long_sword' ? 350 : 400)) return {op:'buy',itemId:starter};
    return;
  }
  const owns = id => inventory.some(slot => slot?.itemId === id);
  adapt(ctx,order,owns);
  const goals = build.filter(id => !owns(id) && canTryBuy(id));
  if (!goals.length) { fullyBuilt = true; return; }
  const free = inventory.includes(null);
  nextCombine = ctx.shop.goldNeeded(goals[0]);
  for (const [index, goal] of goals.entries()) {
    const goalCost = ctx.shop.goldNeeded(goal);
    // Later goals may spend spare cash, but must leave the primary goal's ingredients intact.
    if ((!index || free && goalCost === item(ctx,goal).gold) &&
        goalCost <= h.gold && (free || goalCost < item(ctx,goal).gold)) return {op:'buy',itemId:goal};
    if (index && !free) break;
    const parts = ctx.shop.buildPath(goal).filter(id => id !== goal && canTryBuy(id));
    const ordered = parts.filter(id => item(ctx,id).tier !== 'basic').concat(parts.filter(id => item(ctx,id).tier === 'basic'));
    for (const id of ordered) {
      const cost = ctx.shop.goldNeeded(id);
      if (index && (owns(id) || cost < item(ctx,id).gold)) continue;
      if (cost <= h.gold && (free || cost < item(ctx,id).gold)) return {op:'buy',itemId:id};
    }
  }
  if (!free && nextCombine === item(ctx,goals[0]).gold) {
    const obsolete = inventory.findIndex(slot => {
      const part = item(ctx,slot.itemId);
      return (part.tier === 'basic' || part.tier === 'intermediate') && h.gold + Math.floor(part.gold*7/10) >= nextCombine;
    });
    if (obsolete >= 0) return {op:'sell',slotIndex:obsolete};
  }
}
function farm(ctx, order) {
  const h = ctx.self, range = h.stats.attackRange;
  const yieldToCarry = order.role === 'support' && !order.crash && !order.defense &&
    ctx.allies.some(a => a.hp > 0 && a.seatId[1] !== '5' && order.dist(a.position,h.position) <= 1250);
  let lastHit, nextHit, wave, nearWave, nearest = Infinity, lowest = Infinity, nextLowest = Infinity;
  const speed = Math.max(1,h.stats.moveSpeed/10);
  for (const m of order.wave) {
    if (order.tower && !order.cover && order.dist(m.position,order.tower.position) <= 980) continue;
    const d = order.dist(h.position,m.position);
    if (d < nearest) { nearWave = m; nearest = d; }
    // Only an attackable minion may become the push/last-hit target; nearWave handles the walk in.
    if (d <= range+27 && (!wave || m.hp < wave.hp)) wave = m;
    if (yieldToCarry) continue;
    const hit = ctx.math.estimateDamage('AA',m.id);
    const rate = m.incomingTowerDamagePerTick + m.incomingMinionDamagePerTick;
    const walk = Math.max(0,Math.ceil((d-range-18)/speed));
    const delay = Math.max(h.attackCooldownTicks || 0,h.attackWindupTicks || 0);
    const flight = range >= 400 ? Math.max(1,Math.ceil(Math.max(1,Math.min(d,range)-27)/105)) : 1;
    const impact = Math.max(walk,delay) + 3 + flight;
    const projected = m.hp - rate*impact;
    const urgency = projected + walk*0.05 - (m.kind === 'siege' ? hit : 0);
    if (projected > 0 && projected <= hit) {
      if (d <= range+27 && urgency < lowest) {
        lastHit = m;
        lowest = urgency;
      } else if (d > range+27 && urgency < nextLowest) {
        nextHit = m;
        nextLowest = urgency;
      }
    }
  }
  const approach = lastHit || nextHit || nearWave;
  let farmPos;
  if (approach) {
    const home = order.retreat || order.fountain;
    const length = Math.max(1,order.dist(approach.position,home));
    const spacing = Math.max(70,range-45);
    const candidate = {
      x:Math.round(approach.position.x+(home.x-approach.position.x)*spacing/length),
      y:Math.round(approach.position.y+(home.y-approach.position.y)*spacing/length)
    };
    if (ctx.nav.isWalkable(candidate)) farmPos = candidate;
  }
  // nextHit is approach information only; never expose an out-of-range minion as a last hit.
  return {lastHit,nextHit,wave,nearWave,farmPos};
}
function collectFarm(ctx, order, minions) {
  const m = minions.lastHit || minions.nextHit || minions.nearWave;
  if (!m) return;
  const h = ctx.self, dist = order.dist;
  order.target = m;
  order.combat = false;
  order.hold = true;
  const canLastHit = minions.lastHit && dist(h.position,m.position) <= h.stats.attackRange+27 &&
    !h.attackCooldownTicks && !h.attackWindupTicks && (h.resourceType !== 'ammo' || h.resource > 0);
  const ownWaveGuide = order.front && dist(h.position,order.front.position) <= 1600 ? order.front.position : undefined;
  const destination = minions.farmPos || ownWaveGuide ||
    (order.tower && !order.cover ? order.retreat || order.fountain : m.position);
  return {move:canLastHit || dist(h.position,destination) <= 45 ? {mode:'stop'} : {mode:'path_to',target:destination},
    ...(canLastHit && {cast:{slot:'AA',targetUnitId:m.id}}),
    intentTag:minions.lastHit ? '补刀' : '提前接兵'};
}
function safeToRecall(ctx, order) {
  const h = ctx.self, dist = order.dist;
  return !order.threatened && !(order.tower && (order.tower.aggroTargetId === h.id ||
    !order.cover && dist(h.position,order.tower.position) <= 850)) &&
    !ctx.sense.minions.some(m => m.hp && m.side !== order.side && m.targetId === h.id) &&
    !ctx.sense.monsters.some(m => m.hp > 0 && m.hp < m.maxHp && dist(h.position,m.position) <= 650) &&
    !Object.values(ctx.sense.lastSeenEnemies).some(e => e.elapsedTicks < 60 && dist(h.position,e.position) <= 900);
}
function fallBack(ctx, order, low) {
  if (order.holdWave) order.laneDisengage = true;
  const exit = order.escapeTower?.(true);
  if (exit) return exit;
  const h = ctx.self, here = h.position, dist = order.dist;
  const target = order.retreat && (!low || dist(here,order.retreat) > 240) ? order.retreat : order.fountain;
  const action = {move:{mode:'path_to',target},intentTag:low ? '脱战补给' : '等待队友'};
  order.hold = true;
  if (!low) return action;
  const enemy = order.enemies.find(e => dist(here,e.position) <= 650);
  if (safeToRecall(ctx,order)) return {move:{mode:'recall'},intentTag:'重整补给'};
  const active = h.inventory.find(i => i && !i.cooldownTicks &&
    ['locket','gargoyle_plate','redemption','ghostblade'].includes(i.itemId));
  const heal = h.summoners.findIndex(s => s.spell === 'heal' && !s.cooldownTicks);
  const barrier = h.summoners.findIndex(s => s.spell === 'barrier' && !s.cooldownTicks);
  if (heal >= 0 && h.hp < h.maxHp*0.65) {
    action.cast = {slot:heal ? 'SUMMONER_2':'SUMMONER_1',targetUnitId:h.id};
  } else if (barrier >= 0 && h.hp < h.maxHp*0.45) {
    action.cast = {slot:barrier ? 'SUMMONER_2':'SUMMONER_1',targetUnitId:h.id};
  } else if (active) {
    action.cast = {slot:'ITEM_ACTIVE',targetUnitId:active.itemId,targetPos:here};
  } else if (enemy) {
    const spell = h.summoners.findIndex(s => !s.cooldownTicks && ['exhaust','flash'].includes(s.spell));
    if (spell >= 0) action.cast = h.summoners[spell].spell === 'flash' ?
      {slot:spell ? 'SUMMONER_2':'SUMMONER_1',targetPos:target} :
      {slot:spell ? 'SUMMONER_2':'SUMMONER_1',targetUnitId:enemy.id};
  }
  if (!action.cast && order.threatened) {
    for (const slot of ['E','W','Q']) {
      const skill = ctx.myHeroSpec[slot], state = h.skills[slot], p = skill.primitives[0];
      const cost = skill.manaCostByRank[state.rank-1] || 0;
      const available = h.resourceType === 'ammo' ? h.mana : h.resource ?? h.mana;
      if (!state.rank || state.cooldownTicks || ((!h.resourceType || ['mana','energy','ammo'].includes(h.resourceType)) && available < cost)) continue;
      if (p.id === 'P07' || p.id === 'P14') { action.cast = {slot,targetPos:target}; break; }
      if (enemy && p.control && dist(here,enemy.position) <= p.range) { action.cast = {slot,targetPos:enemy.position,targetUnitId:enemy.id}; break; }
    }
  }
  return action;
}
let tradeUntil = 0;
let sampledHp = 0, sampledTick = -20;
module.exports = (ctx, order) => {
  const h = ctx.self, here = h.position, dist = order.dist, range = h.stats.attackRange;
  const towerExit = order.escapeTower?.(false);
  if (towerExit) return towerExit;
  if (h.hp && order.nearFountain) {
    observeShop(h);
    if (!order.atShop) {
      const lowMana = (!h.resourceType || h.resourceType === 'mana' || h.resourceType === 'energy') && h.mana < h.maxMana*0.55;
      const needsSupplies = order.threatened ? h.hp < h.maxHp*0.35
        : h.hp < h.maxHp*0.85 || lowMana || purchase(ctx,order);
      if (needsSupplies) {
        order.returningToShop = true;
        return {move:{mode:'path_to',target:order.fountain},intentTag:'泉水补给'};
      }
    }
  }
  const request = order.request, focus = order.focus, tower = order.tower, structure = order.structure;
  const rally = request?.rallyPos;
  const hasRally = rally && Number.isFinite(rally.x) && Number.isFinite(rally.y);
  const action = {move:{mode:'path_to',target:order.anchor},intentTag:'推线'};
  if (!h.hp) { order.hold = true; return {}; }
  // Keep enough health to survive the trip out of range after a visible burst.
  if (ctx.tick - sampledTick >= 20 || h.hp > sampledHp + h.maxHp*0.10) {
    sampledHp = h.hp; sampledTick = ctx.tick;
  }
  const camp = !order.defense && jungle(ctx,order);
  if (order.role === 'jungle') {
    const smite = h.summoners.findIndex(s => s.spell === 'smite' && !s.cooldownTicks);
    if (smite >= 0) {
      const canSecure = m => m.hp > 0 && m.hp <= (h.smiteDamage ?? 490+28*h.level) && dist(here,m.position) <= 550;
      const secure = ctx.sense.monsters.find(m => !m.homeSide && m.kind !== 'scuttle' && canSecure(m)) ||
        (camp && canSecure(camp) && camp);
      if (secure) {
        order.obj = secure; order.secure = true;
        return {move:{mode:'stop'},cast:{slot:smite ? 'SUMMONER_2' : 'SUMMONER_1',targetUnitId:secure.id},intentTag:'惩戒斩杀'};
      }
    }
  }
  order.obj = camp;
  if (h.recallTicksRemaining && safeToRecall(ctx,order)) { order.hold = true; return {}; }
  if (order.atShop) {
    const underFire = ctx.sense.activeSkillshots.some(s => s.side !== order.side && s.ticksToImpact < 12 &&
      dist(here,s.geometry.shape === 'circle' ? s.geometry.center : s.position) <= (s.geometry.radius || 0)+250);
    const op = !underFire && recordOrder(purchase(ctx,order));
    if (op) { order.hold = true; action.shopOp = op; action.move = {mode:'stop'}; return action; }
    if (h.hp < h.maxHp*0.75 || (!h.resourceType || h.resourceType === 'mana' || h.resourceType === 'energy') && h.mana < h.maxMana*0.35 && !order.threatened) {
      order.hold = true; action.move = {mode:'stop'}; return action;
    }
    const front = order.front;
    if (!op && !order.defense && ctx.tick >= 6000 && front && front.hp > front.maxHp*0.75 && dist(here,front.position) > 4500) {
      const tp = h.summoners.findIndex(s => s.spell === 'teleport' && !s.cooldownTicks);
      if (tp >= 0) { action.cast = {slot:tp ? 'SUMMONER_2' : 'SUMMONER_1',targetUnitId:front.id}; return action; }
    }
  }
  const distanceToFocus = focus ? dist(here,focus.position) : Infinity;
  // Support is positional: an ally moving into the engagement counts before its first observed cast.
  const engagement = focus?.position || here;
  const responders = ctx.allies.filter(a => a.hp > 0 && dist(a.position,engagement) <= 1350);
  const localAllies = 1 + responders.length;
  const localEnemies = Math.max(focus ? 1 : 0,
    ctx.sense.visibleEnemies.filter(e => e.hp > 0 && dist(e.position,engagement) <= 1350).length);
  const supported = !!(focus && responders.length);
  const isolated = localAllies === 1 && localEnemies >= 2;
  const focusInTower = focus && tower && dist(focus.position,tower.position) <= 850;
  const safeFocus = !!focus && (!focusInTower || order.cover || order.dive);
  const disengageRatio = 0.28;
  const exposure = order.threatened ? Math.min(Math.max(0,sampledHp-h.hp),h.maxHp*0.10) : 0;
  const execute = focus && !isolated && safeFocus &&
    (focus.hp < focus.maxHp*0.30 || focus.hp <= h.stats.attackDamage*3) &&
    localAllies >= localEnemies && h.hp > h.maxHp*0.14 &&
    (supported || distanceToFocus <= range+220);
  // A healthy but unassisted 1v2 is still outnumbered; do not require prior damage before withdrawing.
  const outnumbered = localEnemies >= localAllies+2 ||
    localEnemies > localAllies && (localAllies === 1 || h.hp < h.maxHp*0.68);
  const towerLock = tower?.aggroTargetId === h.id;
  const evenFight = localAllies >= localEnemies && h.hp > h.maxHp*0.30;
  const supportedFight = evenFight && (supported || localAllies === localEnemies);
  const lethal = h.hp + h.shield - exposure < h.maxHp*disengageRatio;
  order.retreatLocked = !order.atShop && (towerLock || lethal && !supportedFight);
  if (order.retreatLocked) return fallBack(ctx,order,true);
  if (outnumbered && order.threatened && !evenFight) {
    const ally = ctx.allies.filter(a => a.hp > 0).sort((a,b) => dist(here,a.position)-dist(here,b.position))[0];
    order.hold = true;
    return {move:{mode:'path_to',target:ally?.position || order.retreat || order.fountain},intentTag:'向队友撤退'};
  }
  const breakGate = order.baseOpen && structure?.tier === 'nexus' &&
    (structure.hp < structure.maxHp*0.28 || order.convert && order.alliesNear >= 3) &&
    h.hp > h.maxHp*0.58 && order.alliesNear >= Math.max(2,order.enemiesNear) && dist(here,structure.position) <= 1300 &&
    order.defense?.targetId !== order.side+'-nexus';
  // Resolve contract focus before rally, wave management, shopping and ordinary recalls.
  const contractTrade = (request?.intent === 'GANK' || request?.intent === 'DIVE_TOWER') &&
    (!request.targetId || request.targetId === focus?.id);
  const inReach = distanceToFocus <= range+110;
  const contest = focus && order.epic && camp.hp > 0 && dist(here,camp.position) <= 1600 && dist(camp.position,focus.position) <= 1300;
  const laning = ctx.tick < 14400 && !order.defense && !order.epic;
  const teamfight = !laning && safeFocus && evenFight &&
    (inReach || supported || distanceToFocus <= 1650);
  const atContract = request && safeFocus && h.hp > h.maxHp*0.30 &&
    (supported || evenFight) && (contractTrade || hasRally && dist(focus.position,rally) <= 650);
  const waveDanger = laning && focus && order.wave.filter(m => dist(m.position,focus.position) <= 800).length >= 3;
  const finish = focus && !isolated && focus.hp < focus.maxHp*0.50 && (supported || inReach && !waveDanger);
  const commit = focus && !isolated && safeFocus &&
    (order.contestedPit || teamfight || contest || atContract ||
      order.siege && inReach || finish || execute);
  order.commit = !!commit;
  const regroup = !commit && order.alliesNear < 3 && order.deathAdvantage <= -2 && order.enemiesNear > 0;
  if (!order.defense && !commit && (outnumbered || regroup)) return fallBack(ctx,order,false);
  // Bot lane computes its collectible wave once, before either rallying or shopping can preempt it.
  const laneFarm = !camp && order.role === 'bot' && laning ? farm(ctx,order) : undefined;
  order.laneFarm = laneFarm;
  // Minion aggro may block the eventual recall, but must not discard a collectible wave.
  const safeCollection = () => laneFarm && !commit && !order.threatened && !order.defense &&
    !order.siege && !order.convert && h.hp >= h.maxHp*0.28 ?
    collectFarm(ctx,order,laneFarm) : undefined;
  // A wave already at a structure with dead/recalling defenders outranks stale rally, boss and shopping plans.
  const prioritySiege = !order.defense && !commit && order.forcePush && structure && order.structureCover &&
    h.hp > h.maxHp*0.30 && dist(here,structure.position) <= 1800;
  if (prioritySiege) {
    const d = dist(here,structure.position);
    order.target = structure;
    order.hold = true;
    return {move:d <= range+100 ? {mode:'stop'} : {mode:'path_to',target:structure.position},
      ...(d <= range+100 && !h.attackCooldownTicks && !h.attackWindupTicks &&
        {cast:{slot:'AA',targetUnitId:structure.id}}),intentTag:'护兵拆建筑'};
  }
  // Accepted contracts keep priority; otherwise reuse this tick's single farm result for walking in and shopping.
  const collect = !order.request && safeCollection();
  if (order.request && !order.defense && !commit) {
    if (hasRally && dist(here,rally) > 650) {
      order.hold = true;
      return {move:{mode:'path_to',target:rally},intentTag:'赴约集结'};
    }
  }
  if (collect) return collect;
  // After a successful base defense, spend a shutdown near home before crossing the map.
  // A team-wide siege buff can still be active while the next attack is a full lane away.
  const laneAction = order.laneAction?.();
  if (laneAction) return laneAction;
  const canBuy = !fullyBuilt && h.gold >= Math.max(order.lanePhase ? 1300 : 0, Math.min(1600,nextCombine)) && (h.inventory.includes(null) || purchase(ctx,order));
  const homeUpgrade = (!order.lanePhase || canBuy) && !fullyBuilt && h.gold >= 1200 && dist(here,order.fountain) <= 3200 &&
    h.inventory.filter(slot => !slot).length >= 2;
  const needsItems = ctx.tick >= 36000 && canBuy && h.inventory.filter(Boolean).length <= 4 &&
    (!structure || dist(here,structure.position) > 1800 || structure.kind === 'turret' && !order.structureCover);
  if (!order.atShop && !order.forcePush && !commit && !order.threatened && !order.defense && !(order.crash && order.enemyWaveCount && h.hp >= h.maxHp*0.55) && (!order.siege || needsItems) &&
      !(order.lanePhase && order.waveToCollect && h.hp >= h.maxHp*0.60) &&
      (homeUpgrade || !order.convert && (h.hp < h.maxHp*(order.lanePhase ? 0.36 : 0.55) || canBuy)) &&
      !(order.epic && camp.hp > 0 && dist(here,camp.position) < 1100)) {
    // A visible collectible wave has already returned above; shop only after it is cleared or crashed.
    return fallBack(ctx,order,true);
  }
  if (order.defense && !breakGate && dist(here,order.fountain) > 4800 && !order.threatened) {
    order.hold = true;
    return {move:safeToRecall(ctx,order) ? {mode:'recall'} : {mode:'path_to',target:order.fountain},intentTag:'回防高地'};
  }

  const manageWave = ctx.tick < 16800 && !order.defense && !camp && order.role !== 'jungle';
  if (manageWave && order.minionAggro >= 3 && !execute && !commit) {
    const guide = order.front?.position || order.retreat || order.fountain;
    const length = Math.max(1,dist(here,guide)), step = Math.min(320,length);
    order.hold = true;
    return {move:{mode:'path_to',target:{x:Math.round(here.x+(guide.x-here.x)*step/length),
      y:Math.round(here.y+(guide.y-here.y)*step/length)}},intentTag:'解除小兵仇恨'};
  }
  const pressure = manageWave && !order.freeze && !order.crash && focus && order.clash &&
    dist(here,order.clash) <= 950 && dist(focus.position,order.clash) <= 750 && order.alliesNear >= order.enemiesNear &&
    (order.waveAdvantage >= 2 || order.ownWaveCount > 0 && order.spikeLead || order.strongSide);
  const healthLead = focus && h.hp/h.maxHp > focus.hp/focus.maxHp + 0.30;
  const isolatedPoke = !commit && !healthLead && waveDanger && order.alliesNear === 1 && order.enemiesNear === 1;
  if (!pressure && isolatedPoke && ctx.tick < tradeUntil && distanceToFocus < range+220) return fallBack(ctx,order,false);
  const waveInContact = order.front && dist(order.front.position,here) <= 900 && dist(order.front.position,focus?.position || here) <= 850;
  const farmingEnemy = focus && (focus.observedCasts.some(c => c.slot === 'AA') ||
    order.front && order.front.hp < order.front.maxHp*0.45);
  const neutralTrade = laning && waveInContact && farmingEnemy && distanceToFocus <= range+75 && (!waveDanger || isolatedPoke);
  const trade = !order.avoidTrade && focus && (pressure || commit || healthLead && !waveDanger && inReach || neutralTrade);
  order.combat = !!(commit || trade);
  const farmLane = !camp && (laning || manageWave || !trade);
  const minions = laneFarm || (farmLane ? farm(ctx,order) : {});
  // Hold the next auto until the last hit. Walk into range when the wave is still ahead of us.
  if (manageWave && !commit && (order.freeze || order.slowPush && !trade) && minions.nearWave && !order.convert) {
    const m = minions.lastHit || minions.nearWave;
    const destination = minions.farmPos || m.position;
    const canLastHit = minions.lastHit && dist(here,m.position) <= range+27 &&
      !h.attackCooldownTicks && !h.attackWindupTicks && (h.resourceType !== 'ammo' || h.resource > 0);
    order.hold = true;
    return {move:dist(here,destination) <= 45 ? {mode:'stop'} : {mode:'path_to',target:destination},
      ...(canLastHit && {cast:{slot:'AA',targetUnitId:m.id}}),
      intentTag:minions.lastHit ? '补刀' : order.freeze ? '塔前控线' : '囤积兵线'};
  }
  // A free last hit is worth taking. Otherwise keep the wave between the laner and a hostile trade.
  if (focus && !trade && !order.crash && !camp && !order.atShop && !order.defense && !order.convert && !minions.lastHit &&
      distanceToFocus <= Math.max(range+200,650)) {
    if (!order.front || !supported && (waveDanger || h.hp/h.maxHp + 0.18 < focus.hp/focus.maxHp))
      return fallBack(ctx,order,false);
    const front = order.front?.position || order.staging;
    const back = order.retreat || order.fountain, length = dist(front,back);
    const spacing = Math.min(length,range+140);
    const safe = length ? {x:Math.round(front.x+(back.x-front.x)*spacing/length),
      y:Math.round(front.y+(back.y-front.y)*spacing/length)} : back;
    order.hold = true;
    action.move = dist(here,safe) > 90 ? {mode:'path_to',target:safe} : {mode:'stop'};
    action.intentTag = '保持兵线距离'; return action;
  }
  let target, label;
  const canSiege = structure && (order.siege || order.convert) &&
    (structure.kind !== 'turret' || order.structureCover || breakGate) && dist(here,structure.position) <= 1800;
  const escortedBreach = canSiege && h.hp > h.maxHp*0.50 && order.alliesNear >= order.enemiesNear &&
    order.front && dist(order.front.position,structure.position) <= 800;
  const finishStructure = canSiege && (escortedBreach || order.convert || !focus || distanceToFocus > range+180 || structure.hp < structure.maxHp*0.35);
  if (order.defense && !breakGate) {
    target = focus && dist(focus.position,order.fountain) < 3200 ? focus : order.defense;
    label = '守卫高地';
  } else if (structure?.kind === 'nexus' && order.siege) {
    target = structure; label = '终结对局';
  } else if (order.contestedPit && focus) {
    target = focus; label = '集火英雄';
  } else if (order.request?.targetId && focus && order.request.targetId === focus.id) {
    target = focus; label = '合同集火';
  } else if (commit && focus) {
    target = focus; label = '持续集火';
  } else if (finishStructure && (breakGate || order.convert || order.request?.intent === 'PUSH_TOWER' ||
      !contest && !(order.rotateForPit && order.epic))) {
    target = structure; label = '集中拆建筑';
  } else if (camp && (camp.kind === 'baron' || camp.kind === 'elder_dragon') && camp.hp > 0 &&
      ctx.sense.deadEnemies >= 1 && order.enemiesNear < 2 && dist(here,camp.position) <= 1600) {
    target = camp; label = '争夺史诗资源';
  } else if (manageWave && order.crash && !commit && (minions.nearWave || structure && order.structureCover)) {
    target = minions.wave || minions.nearWave || structure;
    label = target === structure ? '压制塔皮' : '推兵进塔';
  } else if (trade && (commit || !camp || !order.epic) && (commit || !minions.lastHit)) {
    target = focus; label = '集火英雄';
  } else if (order.reinforce && !order.epic && request?.intent === 'GANK' &&
      request.targetId === order.reinforce.id && (!laning ||
        order.wave.filter(m => dist(m.position,order.reinforce.position) <= 800).length < 3)) {
    target = order.reinforce; label = '支援交战队友';
  } else if (camp) {
    target = camp; label = order.epic ? '争夺史诗资源' : '清野';
  } else if (minions.lastHit) {
    target = minions.lastHit; label = '补刀';
  } else if (minions.nextHit) {
    target = minions.nextHit; label = '走位收刀';
  } else if (trade) {
    target = focus; label = '对线换血';
  } else if (structure && (structure.kind !== 'turret' || order.structureCover) &&
      (order.siege || dist(here,structure.position) <= range+100)) {
    target = structure; label = '拆建筑';
  } else if (minions.wave || minions.nearWave && (!laning || order.front && dist(order.front.position,minions.nearWave.position) <= 850) &&
      (!order.baseOpen || dist(here,minions.nearWave.position) <= 1100)) {
    target = minions.wave || minions.nearWave; label = '推线';
    if (minions.wave) {
      const rate = target.incomingTowerDamagePerTick + target.incomingMinionDamagePerTick;
      order.wait = rate > 0 && target.hp <= ctx.math.estimateDamage('AA',target.id) + rate*(Math.round(1000/h.stats.attacksPerThousandTicks)+4);
    }
  } else if (structure && (order.structureCover || structure.kind !== 'turret')) {
    target = structure; label = '推进';
  }
  if (target) {
    const radius = target === structure ? 100 : target === camp ? 68 : target.seatId ? 43 : 27;
    const d = dist(here,target.position), canAttack = d <= range+radius && target.hp > 0;
    order.target = target;
    action.intentTag = label;
    if (canAttack && !h.attackCooldownTicks && !h.attackWindupTicks && !order.wait) {
      action.cast = {slot:'AA',targetUnitId:target.id};
      if (target === focus && isolatedPoke) tradeUntil = ctx.tick + 24;
    }
    const weave = target === focus && range >= 400 && h.attackCooldownTicks > 0 && !h.attackWindupTicks;
    const melee = weave && order.enemies.find(e => e.attackRange < 400 && dist(here,e.position) < range-35);
    if (melee) {
      action.move = {mode:'step_dir',dir:{x:here.x-melee.position.x,y:here.y-melee.position.y}};
    } else if (weave && target.hp < target.maxHp*0.38 && d >= range-80 &&
        (target.position.x-here.x)*target.velocity.x + (target.position.y-here.y)*target.velocity.y > 0) {
      action.move = {mode:'path_to',target:target.position};
    } else if (canAttack && (target !== focus || d <= range+35 || action.cast)) action.move = {mode:'stop'};
    else if (target.lane && minions.farmPos) action.move = {mode:'path_to',target:minions.farmPos};
    else action.move = {mode:'path_to',target:target.position};
  } else if (request && hasRally && (!laning || contractTrade && !waveDanger || request.intent === 'PUSH_TOWER' && order.structureCover))
    action.move = {mode:'path_to',target:rally};
  else if (laning || !structure && !order.pushLane) action.move = {mode:'path_to',target:order.front?.position || order.staging};
  // A forward wave, rally or minion can otherwise send us back under the same uncovered turret.
  order.guardMove?.(action);
  return action;
};

// Buy on the way out of fountain. Once equipped, use the normal wave, combat and objective decisions.
const spawnFountains = {"blue":{"center":{"x":1620,"y":1620},"radius":560},"red":{"center":{"x":14380,"y":14380},"radius":560}};
let equipped = false;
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
  build = undefined; nextCombine = Infinity; fullyBuilt = false; equipped = false;
  tradeUntil = 0;
  sampledHp = 0; sampledTick = -20;
  appliedCounter = undefined;
  jungle.reset?.();
};