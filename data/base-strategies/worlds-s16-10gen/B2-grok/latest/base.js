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
  let lastHit, wave, nearWave, nearest = Infinity, lowest = Infinity;
  for (const m of order.wave) {
    if (order.tower && !order.cover && order.dist(m.position,order.tower.position) <= 980) continue;
    const d = order.dist(h.position,m.position);
    if (d < nearest) { nearWave = m; nearest = d; }
    if (yieldToCarry) continue;
    if (d > range + 27) continue;
    if (!wave || m.hp < wave.hp) wave = m;
    const hit = ctx.math.estimateDamage('AA',m.id);
    const rate = m.incomingTowerDamagePerTick + m.incomingMinionDamagePerTick;
    const impact = 3 + (range >= 400 ? Math.max(1,Math.ceil((d-27)/105)) : 1);
    const projected = m.hp - rate * impact * 1;
    const urgency = (projected > 0 ? projected : hit + m.hp) - (m.kind === 'siege' ? hit : 0);
    if (projected <= hit && urgency < lowest) { lastHit = m; lowest = urgency; }
  }
  return {lastHit, wave, nearWave};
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
  if (active) action.cast = {slot:'ITEM_ACTIVE',targetUnitId:active.itemId,targetPos:here};
  else if (enemy) {
    const spell = h.summoners.findIndex(s => !s.cooldownTicks && ['exhaust','flash'].includes(s.spell));
    if (spell >= 0) {
      if (h.summoners[spell].spell === 'flash') {
        // Flash to a walkable landing within 400 toward safety, not a distant retreat pin.
        const away = {x: here.x - enemy.position.x, y: here.y - enemy.position.y};
        const len = Math.hypot(away.x, away.y) || 1;
        let landing = {x: Math.round(here.x + away.x / len * 400), y: Math.round(here.y + away.y / len * 400)};
        if (!ctx.nav.isWalkable(landing)) {
          const toSafe = {x: target.x - here.x, y: target.y - here.y};
          const sl = Math.hypot(toSafe.x, toSafe.y) || 1;
          landing = {x: Math.round(here.x + toSafe.x / sl * 400), y: Math.round(here.y + toSafe.y / sl * 400)};
        }
        if (ctx.nav.isWalkable(landing))
          action.cast = {slot: spell ? 'SUMMONER_2' : 'SUMMONER_1', targetPos: landing};
      } else {
        action.cast = {slot: spell ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: enemy.id};
      }
    }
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
let resetting = false, regroupUntil = 0, tradeUntil = 0;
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
  const action = {move:{mode:'path_to',target:order.anchor},intentTag:'推线'};
  if (!h.hp) { order.hold = true; return {}; }
  // Keep enough health to survive the trip out of range after a visible burst.
  if (ctx.tick - sampledTick >= 20 || h.hp > sampledHp + h.maxHp*0.10) {
    sampledHp = h.hp; sampledTick = ctx.tick;
  }
  const camp = !order.defense && jungle(ctx,order);
  const jungleSeat = h.lolRules && order.role === 'jungle';
  const finishCamp = jungleSeat && camp?.hp > 0 && dist(here,camp.position) <= range+100 &&
    (order.epic || camp.hp < camp.maxHp*0.35);
  if (finishCamp) order.reinforce = undefined;
  order.obj = camp;
  if (order.role === 'jungle') {
    const smite = h.summoners.findIndex(s => s.spell === 'smite' && !s.cooldownTicks);
    if (smite >= 0) {
      const smiteDmg = h.smiteDamage || (h.level >= 11 ? 1200 : h.level >= 6 ? 900 : 600);
      const epic = ctx.sense.monsters.find(m => m.hp > 0 && !m.homeSide && m.kind !== 'scuttle' &&
        m.hp <= smiteDmg && dist(here, m.position) <= 550);
      const secure = epic || (camp && camp.hp > 0 && camp.hp <= smiteDmg && dist(here, camp.position) <= 550 && camp);
      if (secure) {
        order.obj = secure; order.target = secure; order.secure = true; order.hold = true;
        return {move:{mode:'stop'},cast:{slot:smite ? 'SUMMONER_2' : 'SUMMONER_1',targetUnitId:secure.id},intentTag:'惩戒斩杀'};
      }
    }
  }
  if (h.recallTicksRemaining && safeToRecall(ctx,order)) { order.hold = true; return {}; }
  if (order.atShop) {
    resetting = false;
    const underFire = ctx.sense.activeSkillshots.some(s => s.side !== order.side && s.ticksToImpact < 12 &&
      dist(here,s.geometry.shape === 'circle' ? s.geometry.center : s.position) <= (s.geometry.radius || 0)+250);
    const op = !underFire && recordOrder(purchase(ctx,order));
    if (op) { order.hold = true; action.shopOp = op; action.move = {mode:'stop'}; return action; }
    if (h.hp < h.maxHp*0.85 || (!h.resourceType || h.resourceType === 'mana' || h.resourceType === 'energy') && h.mana < h.maxMana*0.55 && !order.threatened) {
      order.hold = true; action.move = {mode:'stop'}; return action;
    }
    const front = order.front;
    if (!op && !order.defense && ctx.tick >= 6000 && front && front.hp > front.maxHp*0.75 && dist(here,front.position) > 4500) {
      const tp = h.summoners.findIndex(s => s.spell === 'teleport' && !s.cooldownTicks);
      if (tp >= 0) { action.cast = {slot:tp ? 'SUMMONER_2' : 'SUMMONER_1',targetUnitId:front.id}; return action; }
    }
  }
  const distanceToFocus = focus ? dist(here,focus.position) : Infinity;
  const supported = focus && ctx.allies.some(a => a.hp > a.maxHp*0.5 &&
    dist(a.position,focus.position) <= a.stats.attackRange+250);
  // deadEnemies < 8 is always true in 5v5 — drop the fake lowImpact gate.
  const losing = order.enemiesNear > order.alliesNear && !supported && !order.defense && !order.siege;
  const disengageRatio = Math.min(0.28, 0.14 + (losing ? 0.08 : 0));
  const exposure = order.threatened ? Math.min(Math.max(0,sampledHp-h.hp),h.maxHp*0.16) : 0;
  // Only treat visible live camps as clear locks; unknown hp is not a free stick.
  const liveCamp = camp && camp.hp > 0;
  const nearbyFight = focus && order.alliesNear >= order.enemiesNear && distanceToFocus <= 1200 &&
    (supported || focus.hp < focus.maxHp * 0.45 || order.request);
  const fulfillContract = order.request && order.request.rallyPos &&
    dist(here, order.request.rallyPos) <= 3200 && h.hp > h.maxHp * 0.30;
  // Finish live camps; do not cancel clear just because a rally is within 3200.
  const jungleClearing = order.role === 'jungle' && liveCamp && dist(here, camp.position) <= 900 &&
    order.enemiesNear <= 1 && !order.contestedPit && !nearbyFight;
  const unassisted = order.alliesNear <= 1 && order.enemiesNear >= 2;
  const lethalTower = tower && tower.aggroTargetId === h.id && !order.cover;
  // Jungle one-action priority: lethal danger → defense → even fight focus → clear → rally.
  if (!order.atShop && !order.defense && (unassisted || lethalTower) && h.hp > 0) {
    order.hold = true;
    return fallBack(ctx, order, h.hp < h.maxHp * 0.45 || lethalTower);
  }
  if (jungleClearing) {
    order.target = camp;
    order.hold = false;
  }
  // Rally only after danger/defense/clear; ACK already handled in comms.js — no illegal root keys.
  if (order.role === 'jungle' && fulfillContract && !order.defense && !lethalTower && !unassisted &&
      !order.contestedPit && !jungleClearing && !(nearbyFight && focus)) {
    const travel = Math.ceil(dist(here, order.request.rallyPos) / Math.max(1, h.stats.moveSpeed / 10));
    const arrived = dist(here, order.request.rallyPos) <= 350;
    if (!arrived && travel <= 220 && h.hp > h.maxHp * 0.30) {
      order.hold = false;
      order.target = undefined;
      return {move:{mode:'path_to',target:order.request.rallyPos},intentTag:'赴约集结'};
    }
  }
  if (nearbyFight && focus && !lethalTower && !unassisted) {
    order.target = focus;
    order.hold = false;
  }
  const execute = focus && (focus.hp < focus.maxHp*0.42 || focus.hp <= h.stats.attackDamage*3) &&
    order.alliesNear >= order.enemiesNear && h.hp > h.maxHp*0.22 &&
    (supported || distanceToFocus <= range+400);
  if (!order.threatened || h.hp >= h.maxHp*0.36 || execute || jungleClearing || order.contestedPit || nearbyFight) resetting = false;
  // Never stack retreat above 28% in even/advantaged fights.
  if (!order.atShop && !execute && !jungleClearing && !order.contestedPit && !nearbyFight &&
      (resetting || h.hp + h.shield - exposure < h.maxHp*disengageRatio) &&
      !(order.alliesNear >= order.enemiesNear && h.hp > h.maxHp*0.28) &&
      !(order.alliesNear >= order.enemiesNear && focus && focus.hp < focus.maxHp*0.45 && h.hp > h.maxHp*0.26)) {
    resetting = true; return fallBack(ctx,order,true);
  }
  const outnumbered = order.enemiesNear >= order.alliesNear + 1 && order.alliesNear < 2 && !jungleClearing && !execute && !nearbyFight;
  const breakGate = order.baseOpen && structure?.tier === 'nexus' &&
    (structure.hp < structure.maxHp*0.28 || order.convert && order.alliesNear >= 3) &&
    h.hp > h.maxHp*0.58 && order.alliesNear >= Math.max(2,order.enemiesNear) && dist(here,structure.position) <= 1300 &&
    order.defense?.targetId !== order.side+'-nexus';
  if (outnumbered) regroupUntil = ctx.tick + 80;
  const regroup = !execute && !jungleClearing && !nearbyFight && order.alliesNear < order.enemiesNear && order.alliesNear < 3 && ctx.tick < regroupUntil;
  if (!order.defense && !execute && (outnumbered || regroup)) return fallBack(ctx,order,false);
  const laneAction = order.laneAction?.();
  if (laneAction) return laneAction;
  // After a successful base defense, spend a shutdown near home before crossing the map.
  // A team-wide siege buff can still be active while the next attack is a full lane away.
  const canBuy = !fullyBuilt && h.gold >= Math.max(order.lanePhase ? 1300 : 0, Math.min(1600,nextCombine)) && (h.inventory.includes(null) || purchase(ctx,order));
  const homeUpgrade = (!order.lanePhase || canBuy) && !fullyBuilt && h.gold >= 1200 && dist(here,order.fountain) <= 3200 &&
    h.inventory.filter(slot => !slot).length >= 2;
  const needsItems = ctx.tick >= 36000 && canBuy && h.inventory.filter(Boolean).length <= 4 &&
    (!structure || dist(here,structure.position) > 1800 || structure.kind === 'turret' && !order.structureCover);
  // Stick only while actually clearing a live camp in melee; do not freeze macro on null-hp ghosts.
  const stayOnCamp = order.role === 'jungle' && liveCamp && dist(here, camp.position) < 1100 && h.hp > h.maxHp * 0.28;
  const heraldWindow = order.heraldTempo && camp && camp.kind === 'herald' && (camp.hp > 0 || camp.hp === null) &&
    dist(here, camp.position) < 2400 && order.enemiesNear <= order.alliesNear + 1;
  const fightingCamp = camp?.hp > 0 && camp.hp < camp.maxHp && dist(here,camp.position) <= range+100;
  if (!order.atShop && !(order.firstClear && h.hp >= h.maxHp*0.45) && !fightingCamp && !order.reinforce && !order.threatened && !order.defense && !stayOnCamp && !heraldWindow && !nearbyFight && !fulfillContract &&
      !(order.crash && order.enemyWaveCount && h.hp >= h.maxHp*0.55) && (!order.siege || needsItems) &&
      !(order.lanePhase && order.waveToCollect && h.hp >= h.maxHp*0.60) &&
      (homeUpgrade || (!order.convert || needsItems) && (h.hp < h.maxHp*(order.lanePhase ? 0.36 : 0.55) || canBuy)) &&
      !(order.heraldEscort || (order.epic && camp && camp.hp > 0 && dist(here,camp.position) < 2400))) {
    const wave = order.wave.filter(m => dist(here,m.position) <= range+27);
    if (wave.length && wave.length <= 2 && h.hp >= h.maxHp*0.4 && safeToRecall(ctx,order) &&
        wave.every(m => m.hp <= ctx.math.estimateDamage('AA',m.id))) {
      order.target = wave[0];
      return {move:{mode:'stop'}, ...(!h.attackCooldownTicks && {cast:{slot:'AA',targetUnitId:wave[0].id}}),intentTag:'推线后回城'};
    }
    return fallBack(ctx,order,true);
  }
  if (order.defense && !breakGate && dist(here,order.fountain) > 4800 && !order.threatened) {
    order.hold = true;
    return {move:safeToRecall(ctx,order) ? {mode:'recall'} : {mode:'path_to',target:order.fountain},intentTag:'回防高地'};
  }

  const contest = focus && order.epic && camp.hp > 0 && dist(here,camp.position) <= 1600 && dist(camp.position,focus.position) <= 1300;
  const laning = order.role !== 'jungle' && ctx.tick < 14400 && !order.defense && !order.epic;
  const manageWave = ctx.tick < 16800 && !order.defense && !camp && order.role !== 'jungle';
  if (manageWave && order.minionAggro >= 3 && !execute) return fallBack(ctx,order,false);
  const pressure = manageWave && !order.freeze && !order.crash && focus && order.clash &&
    dist(here,order.clash) <= 950 && dist(focus.position,order.clash) <= 750 && order.alliesNear >= order.enemiesNear &&
    (order.waveAdvantage >= 2 || order.ownWaveCount > 0 && order.spikeLead || order.strongSide);
  const contractTrade = (request?.intent === 'GANK' || request?.intent === 'DIVE_TOWER') &&
    (!request.targetId || request.targetId === focus?.id);
  const inReach = distanceToFocus <= range+110;
  const teamfight = !laning && supported && order.alliesNear >= order.enemiesNear &&
    (inReach || order.alliesNear > order.enemiesNear || ctx.allies.some(a => a.hp > 0 && a.attackCooldownTicks > 0 &&
      dist(a.position,focus.position) <= a.stats.attackRange+100));
  const atContract = supported && request && (contractTrade || dist(focus.position,request.rallyPos) <= 650);
  const waveDanger = laning && focus && order.wave.filter(m => dist(m.position,focus.position) <= 800).length >= 3;
  const finish = focus && focus.hp < focus.maxHp*0.50 && (supported || inReach && !waveDanger);
  const hunt = focus && focus.hp < focus.maxHp*0.40 && order.alliesNear >= order.enemiesNear &&
    distanceToFocus < 1400 && h.hp > h.maxHp*0.28;
  const commit = focus && (order.contestedPit || teamfight || contest || atContract || nearbyFight ||
    order.siege && inReach || finish || execute || hunt ||
    (order.alliesNear >= order.enemiesNear && focus.hp < focus.maxHp*0.45 && distanceToFocus < 1200 && h.hp > h.maxHp*0.30));
  const healthLead = focus && h.hp/h.maxHp > focus.hp/focus.maxHp + 0.30;
  const isolatedPoke = !commit && !healthLead && waveDanger && order.alliesNear === 1 && order.enemiesNear === 1;
  if (!pressure && isolatedPoke && ctx.tick < tradeUntil && distanceToFocus < range+220) return fallBack(ctx,order,false);
  const waveInContact = order.front && dist(order.front.position,here) <= 900 && dist(order.front.position,focus?.position || here) <= 850;
  const farmingEnemy = focus && (focus.observedCasts.some(c => c.slot === 'AA') ||
    order.front && order.front.hp < order.front.maxHp*0.45);
  const neutralTrade = laning && waveInContact && farmingEnemy && distanceToFocus <= range+75 && (!waveDanger || isolatedPoke);
  const trade = !order.avoidTrade && focus && (pressure || commit || healthLead && !waveDanger && inReach || neutralTrade);
  const farmLane = !camp && (laning || manageWave || !trade);
  const minions = farmLane ? farm(ctx,order) : {};
  // Hold the next auto until the last hit. Walk into range when the wave is still ahead of us.
  if (manageWave && (order.freeze || order.slowPush && !trade) && minions.nearWave && !order.convert) {
    const m = minions.lastHit || minions.nearWave;
    order.hold = true;
    return {move:dist(here,m.position) <= range+27 ? {mode:'stop'} : {mode:'path_to',target:m.position},
      ...(minions.lastHit && !h.attackCooldownTicks && {cast:{slot:'AA',targetUnitId:m.id}}),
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
  } else if (finishCamp) {
    target = camp; label = order.epic ? '争夺史诗资源' : '清野';
  } else if (order.heraldEscort && !commit && h.hp > h.maxHp*0.35 && order.enemiesNear <= order.alliesNear) {
    target = order.heraldEscort; label = '先锋压塔';
  } else if (trade && commit && (order.alliesNear >= order.enemiesNear || order.contestedPit || execute || hunt || nearbyFight)) {
    target = focus; label = '集火英雄';
  } else if (jungleSeat && order.reinforce) {
    target = order.focus = order.reinforce; label = '支援交战队友';
  } else if (jungleSeat && request?.intent === 'GANK' && request.rallyPos && !order.guardedGankRally &&
      !ctx.sense.visibleEnemies.some(e => e.id === request.targetId) && dist(here,request.rallyPos) > 500) {
    action.move = {mode:'path_to',target:request.rallyPos}; action.intentTag = '响应抓人';
  } else if (order.reinforce && !order.epic && request?.intent === 'GANK' &&
      request.targetId === order.reinforce.id &&
      order.wave.filter(m => dist(m.position,order.reinforce.position) <= 800).length < 3) {
    target = order.reinforce; label = '支援交战队友';
  } else if (camp && camp.kind === 'herald' && camp.hp > 0 && order.enemiesNear <= order.alliesNear + (order.crashLane ? 1 : 0) &&
      h.hp > h.maxHp*0.28 && dist(here, camp.position) < 2800) {
    target = camp; label = '先锋节奏';
  } else if (camp && (camp.kind === 'baron' || camp.kind === 'elder_dragon') && camp.hp > 0 &&
      ctx.sense.deadEnemies >= 1 && order.enemiesNear < 2 && dist(here,camp.position) <= 1800) {
    target = camp; label = '争夺史诗资源';
  } else if (finishStructure && (breakGate || order.convert || ctx.sense.deadEnemies >= 2 ||
      !contest && !(order.rotateForPit && order.epic))) {
    target = structure; label = '集中拆建筑';
  } else if (manageWave && order.crash && !commit && (minions.nearWave || structure && order.structureCover)) {
    target = minions.wave || minions.nearWave || structure;
    label = target === structure ? '压制塔皮' : '推兵进塔';
  } else if (liveCamp && dist(here, camp.position) <= 2400) {
    target = camp; label = order.epic ? '争夺史诗资源' : order.heraldTempo ? '先锋节奏' : '清野';
  } else if (order.role === 'jungle' && order.convert && structure && (order.structureCover || structure.kind !== 'turret')) {
    target = structure; label = '转换推塔';
  } else if (camp && (camp.hp > 0 || (order.epic && camp.hp == null && dist(here, camp.position) < 1600))) {
    target = camp; label = order.epic ? '争夺史诗资源' : '清野';
  } else if (minions.lastHit) {
    target = minions.lastHit; label = '补刀';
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
    // Drop stale monster AA when focus-firing a hero; keep an in-progress windup.
    if (target === focus && action.cast?.slot === 'AA' && order.obj && action.cast.targetUnitId === order.obj.id && !h.attackWindupTicks)
      delete action.cast;
    if (canAttack && !h.attackCooldownTicks && !order.wait) {
      action.cast = {slot:'AA',targetUnitId:target.id};
      if (target === focus && isolatedPoke) tradeUntil = ctx.tick + 24;
    } else if (!canAttack && target === focus && action.cast?.slot === 'AA' && action.cast.targetUnitId !== focus.id && !h.attackWindupTicks) {
      delete action.cast;
    }
    const weave = target === focus && range >= 400 && h.attackCooldownTicks > 0 && !h.attackWindupTicks;
    const melee = weave && order.enemies.find(e => e.attackRange < 400 && dist(here,e.position) < range-35);
    if (melee) {
      action.move = {mode:'step_dir',dir:{x:here.x-melee.position.x,y:here.y-melee.position.y}};
    } else if (weave && target.hp < target.maxHp*0.38 && d >= range-80 &&
        (target.position.x-here.x)*target.velocity.x + (target.position.y-here.y)*target.velocity.y > 0) {
      action.move = {mode:'path_to',target:target.position};
    } else if (canAttack && (target !== focus || d <= range+35 || action.cast)) action.move = {mode:'stop'};
    else action.move = {mode:'path_to',target:target.position};
  } else if (request && request.rallyPos && (order.role === 'jungle' || !laning || contractTrade && !waveDanger ||
      request.intent === 'PUSH_TOWER' && order.structureCover || request.intent === 'CONTEST_DRAGON' || request.intent === 'START_BARON'))
    action.move = {mode:'path_to',target:request.rallyPos};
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
  resetting = false; regroupUntil = tradeUntil = 0;
  sampledHp = 0; sampledTick = -20;
  appliedCounter = undefined;
  jungle.reset?.();
};