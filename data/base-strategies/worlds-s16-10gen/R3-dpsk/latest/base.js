const jungle = require('./jungle');
const builds = {
  meleeSupport: ['mercury_treads', 'locket', 'redemption', 'thornmail', 'force_of_nature', 'gargoyle_plate'],
  rangedSupport: ['lucidity_boots', 'redemption', 'locket', 'ardent_censer', 'chemtech_putrifier', 'rylai_scepter'],
  mage: ['luden_echo', 'sorcerer_shoes', 'zhonya_hourglass', 'deathcap', 'void_staff', 'liandry_mask'],
  tank: ['sunfire_aegis', 'plated_steelcaps', 'thornmail', 'force_of_nature', 'randuin_omen', 'gargoyle_plate'],
  marksman: ['ruined_blade', 'berserker_greaves', 'infinity_edge', 'lord_dominiks_regards', 'bloodthirster', 'guardian_angel'],
  assassin: ['ghostblade', 'lucidity_boots', 'axiom_arc', 'serylda_grudge', 'edge_of_night', 'guardian_angel'],
  fighter: ['trinity_force', 'plated_steelcaps', 'black_cleaver', 'sterak_gage', 'death_dance', 'guardian_angel']
};
let archetype, starter, build, nextCombine = Infinity, fullyBuilt = false;
const catalog = new Map();
function item(ctx, id) {
  if (!catalog.has(id)) {
    const spec = ctx.shop.getItem(id);
    catalog.set(id, { tier: spec.tier, gold: spec.gold });
  }
  return catalog.get(id);
}
function hasAdScaling(p) {
  const damages = [p.damage, p.openingDamage, p.bonusDamage, p.wallDamage, p.effect?.damage,
    ...(p.stages?.map(s => s.damage) || [])];
  return damages.some(d => d && (d.attackDamageBps > 0 || d.bonusAttackDamageBps > 0 ||
    d.attackDamageBpsByRank?.some(v => v > 0) || d.bonusAttackDamageBpsByRank?.some(v => v > 0) ||
    d.lethalityBpsByRank?.some(v => v > 0)));
}
function classify(ctx, role) {
  const range = ctx.self.stats.attackRange;
  const kit = ['Q', 'W', 'E', 'R'].flatMap(k => ctx.myHeroSpec[k].primitives);
  const ad = kit.some(hasAdScaling) || ctx.self.resourceType === 'fury' || ctx.self.resourceType === 'ammo';
  if (role === 'support') archetype = range < 350 ? 'meleeSupport' : 'rangedSupport';
  else if (!ad) archetype = range < 350 ? 'tank' : 'mage';
  else if (range >= 400) archetype = 'marksman';
  else {
    archetype = kit.some(p => p.id === 'P14' || p.id === 'P15' ||
      p.id === 'P23' && p.followup?.kind === 'swap') ? 'assassin' : 'fighter';
  }
  starter = role === 'support' ? 'ruby_crystal' : ad ? 'long_sword' : range < 350 ? 'ruby_crystal' : 'amp_tome';
  build = builds[archetype];
}
const pen = { marksman: 'lord_dominiks_regards', assassin: 'serylda_grudge', fighter: 'black_cleaver' };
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
  const next = build.slice(), boots = next.findIndex(id => item(ctx, id).tier === 'boots');
  if (counter === 'mercury_treads') {
    if (!owns(next[boots])) next[boots] = counter;
  } else {
    let index = next.indexOf(counter);
    if (index < 0) index = next.findLastIndex((id, i) => i !== boots && !owns(id));
    if (index >= 0) {
      next.splice(index, 1);
      next.splice(order.directive.recommendedCounterStat === 'zhonya_rush' ? 0 : 2, 0, counter);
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
  if (!build) classify(ctx, order.role);
  if (!inventory.some(Boolean) && canTryBuy(starter)) {
    if (h.gold >= (starter === 'long_sword' ? 350 : 400)) return { op: 'buy', itemId: starter };
    return;
  }
  const owns = id => inventory.some(slot => slot?.itemId === id);
  adapt(ctx, order, owns);
  const goals = build.filter(id => !owns(id) && canTryBuy(id));
  if (!goals.length) { fullyBuilt = true; return; }
  const free = inventory.includes(null);
  nextCombine = ctx.shop.goldNeeded(goals[0]);
  for (const [index, goal] of goals.entries()) {
    const goalCost = ctx.shop.goldNeeded(goal);
    if ((!index || free && goalCost === item(ctx, goal).gold) && goalCost <= h.gold &&
        (free || goalCost < item(ctx, goal).gold)) return { op: 'buy', itemId: goal };
    if (index && !free) break;
    const parts = ctx.shop.buildPath(goal).filter(id => id !== goal && canTryBuy(id));
    const ordered = parts.filter(id => item(ctx, id).tier !== 'basic')
      .concat(parts.filter(id => item(ctx, id).tier === 'basic'));
    for (const id of ordered) {
      const cost = ctx.shop.goldNeeded(id);
      if (index && (owns(id) || cost < item(ctx, id).gold)) continue;
      if (cost <= h.gold && (free || cost < item(ctx, id).gold)) return { op: 'buy', itemId: id };
    }
  }
  if (!free && nextCombine === item(ctx, goals[0]).gold) {
    const obsolete = inventory.findIndex(slot => {
      const part = item(ctx, slot.itemId);
      return (part.tier === 'basic' || part.tier === 'intermediate') &&
        h.gold + Math.floor(part.gold * 7 / 10) >= nextCombine;
    });
    if (obsolete >= 0) return { op: 'sell', slotIndex: obsolete };
  }
}
function off(a, b, len) {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
  return { x: Math.round(a.x + dx * len / d), y: Math.round(a.y + dy * len / d) };
}
function nearbyNumbers(ctx, order, point) {
  let allies = 1, enemies = 0;
  for (const a of ctx.allies) if (a.hp > 0 && order.dist(a.position, point) <= 1350) allies++;
  for (const e of ctx.sense.visibleEnemies) if (e.hp > 0 && order.dist(e.position, point) <= 1450) enemies++;
  return { allies, enemies };
}
function summonerSlot(index) {
  return index === 0 ? 'SUMMONER_1' : 'SUMMONER_2';
}
function farm(ctx, order) {
  const h = ctx.self, range = h.stats.attackRange, here = h.position;
  const retreat = order.retreat || order.fountain || order.staging || here;
  const yieldToCarry = order.role === 'support' && !order.crash && !order.defense &&
    ctx.allies.some(a => a.hp > 0 && a.seatId[1] !== '5' && order.dist(a.position, h.position) <= 1250);
  let lastHit, wave, nearWave, spot, approach, nearest = Infinity, bestHp = Infinity, bestDist = Infinity;
  for (const m of order.wave) {
    if (order.tower && !order.cover && order.dist(m.position, order.tower.position) <= 980) continue;
    const d = order.dist(here, m.position);
    if (d < nearest) { nearWave = m; nearest = d; }
    if (yieldToCarry) continue;
    if (d > range + 420) continue;
    if (d <= range + 27 && (!wave || m.hp < wave.hp)) wave = m;
    const hit = ctx.math.estimateDamage('AA', m.id);
    if (!(hit > 0)) continue;
    const rate = m.incomingTowerDamagePerTick + m.incomingMinionDamagePerTick;
    const edge = off(m.position, retreat, Math.max(0, range - 12));
    const walkable = ctx.nav.isWalkable(edge) ? edge : m.position;
    const windup = Math.max(3, h.attackWindupTicks || 0);
    if (d <= range + 27) {
      const impact = range >= 400 ? Math.max(1, Math.ceil(Math.max(0, d - 27) / 105)) : 1;
      const swing = h.attackCooldownTicks + windup + impact;
      const hpAtImpact = m.hp - rate * swing;
      if (hpAtImpact <= 0 || hpAtImpact > hit) continue;
      if (hpAtImpact < bestHp) { bestHp = hpAtImpact; lastHit = m; spot = walkable; }
    } else if (!lastHit) {
      const step = Math.max(1, h.stats.moveSpeed / 10);
      const walk = Math.ceil(Math.max(0, d - (range + 20)) / step);
      const travel = Math.max(0, d - walk * step);
      const impact = range >= 400 ? Math.max(1, Math.ceil(travel / 105)) : 1;
      const start = Math.max(walk, h.attackCooldownTicks);
      const hpAtImpact = m.hp - rate * (start + windup + impact);
      if (hpAtImpact <= 0 || hpAtImpact > hit) continue;
      const score = hpAtImpact + walk * 0.25;
      if (score < bestDist) { bestDist = score; approach = m; spot = walkable; }
    }
  }
  return { lastHit, approach, wave, nearWave, lastHitSpot: spot };
}
function safeToRecall(ctx, order) {
  const h = ctx.self, dist = order.dist;
  return !order.threatened && !(order.tower && (order.tower.aggroTargetId === h.id ||
    !order.cover && dist(h.position, order.tower.position) <= 850)) &&
    !ctx.sense.minions.some(m => m.hp && m.side !== order.side && m.targetId === h.id) &&
    !ctx.sense.monsters.some(m => m.hp > 0 && m.hp < m.maxHp && dist(h.position, m.position) <= 650) &&
    !Object.values(ctx.sense.lastSeenEnemies).some(e => e.elapsedTicks < 60 &&
      dist(h.position, e.position) <= 900);
}
function fallBack(ctx, order, low) {
  if (order.holdWave) order.laneDisengage = true;
  const exit = order.escapeTower?.(true);
  if (exit) return exit;
  const h = ctx.self, here = h.position, dist = order.dist;
  const target = order.retreat && (!low || dist(here, order.retreat) > 240) ? order.retreat : order.fountain;
  const action = { move: { mode: 'path_to', target }, intentTag: low ? '脱战补给' : '等待队友' };
  order.hold = true;
  if (!low) return action;
  order.retreatLocked = !!order.threatened;
  const enemy = order.enemies.find(e => dist(here, e.position) <= 650) ||
    (order.focus && dist(here, order.focus.position) <= 650 ? order.focus : undefined);
  if (safeToRecall(ctx, order)) return { move: { mode: 'recall' }, intentTag: '重整补给' };
  const itemActive = id => h.inventory.find(i => i?.itemId === id && !i.cooldownTicks);
  const zhonya = itemActive('zhonya_hourglass');
  const defensive = itemActive('locket') || itemActive('gargoyle_plate') ||
    itemActive('redemption') || itemActive('ghostblade');
  const barrier = h.summoners.findIndex(s => s.spell === 'barrier' && !s.cooldownTicks);
  const flash = h.summoners.findIndex(s => s.spell === 'flash' && !s.cooldownTicks);
  const exhaust = h.summoners.findIndex(s => s.spell === 'exhaust' && !s.cooldownTicks);
  const danger = enemy && h.hp + h.shield < h.maxHp * 0.34;
  const critical = danger || (enemy && dist(here, enemy.position) <= 430 && h.hp + h.shield < h.maxHp * 0.5);
  if (critical && zhonya) {
    action.cast = { slot: 'ITEM_ACTIVE', targetUnitId: 'zhonya_hourglass' };
  } else if (critical && barrier >= 0) {
    action.cast = { slot: summonerSlot(barrier) };
  } else if (critical && defensive) {
    action.cast = { slot: 'ITEM_ACTIVE', targetUnitId: defensive.itemId, targetPos: here };
  } else if (danger && flash >= 0 && enemy) {
    const landing = off(here, order.fountain, 420);
    if (ctx.nav.isWalkable(landing)) action.cast = { slot: summonerSlot(flash), targetPos: landing };
  } else if (danger && exhaust >= 0 && enemy) {
    action.cast = { slot: summonerSlot(exhaust), targetUnitId: enemy.id };
  }
  if (!action.cast && order.threatened) {
    for (const slot of ['E', 'W', 'Q']) {
      const skill = ctx.myHeroSpec[slot], state = h.skills[slot], p = skill.primitives[0];
      if (!state.rank || state.cooldownTicks) continue;
      const mana = skill.manaCostByRank[state.rank - 1] || 0;
      const available = h.resourceType === 'ammo' ? h.mana : h.resource ?? h.mana;
      if (['mana','energy','ammo'].includes(h.resourceType) && available < mana) continue;
      if (p.id === 'P07' || p.id === 'P14') { action.cast = { slot, targetPos: target }; break; }
      if (enemy && p.control && dist(here, enemy.position) <= p.range) {
        action.cast = { slot, targetPos: enemy.position, targetUnitId: enemy.id };
        break;
      }
    }
  }
  return action;
}
let resetting = false, regroupUntil = 0, tradeUntil = 0;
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
  const validRally = !!rally && Number.isFinite(rally.x) && Number.isFinite(rally.y);
  const action = { move: { mode: 'path_to', target: order.anchor }, intentTag: '推线' };
  if (!h.hp) { order.hold = true; return {}; }
  const distanceToFocus = focus ? dist(here, focus.position) : Infinity;
  const supported = !!(focus && ctx.allies.some(a => a.hp > a.maxHp * 0.5 &&
    dist(a.position, focus.position) <= a.stats.attackRange + 250));
  const allyStriking = !!(focus && ctx.allies.some(a => a.hp > 0 &&
    (a.attackCooldownTicks > 0 || a.attackWindupTicks > 0) &&
    dist(a.position, focus.position) <= a.stats.attackRange + 120));
  const fightPoint = focus?.position || order.front?.position || order.anchor || here;
  const local = nearbyNumbers(ctx, order, fightPoint);
  const evenFight = local.allies >= local.enemies;
  const unsupportedFight = local.enemies >= 2 && local.allies <= 1;
  const execute = !!(focus && (focus.hp < focus.maxHp * 0.30 || focus.hp <= h.stats.attackDamage * 3) &&
    evenFight && h.hp > h.maxHp * 0.24 &&
    (supported || distanceToFocus <= range + 220));
  if (focus && evenFight && supported && h.hp > h.maxHp * 0.30) {
    regroupUntil = 0;
    resetting = false;
    order.hold = false;
  }
  if (h.recallTicksRemaining && safeToRecall(ctx, order)) { order.hold = true; return {}; }
  if (order.atShop) {
    resetting = false;
    const underFire = ctx.sense.activeSkillshots.some(s => s.side !== order.side && s.ticksToImpact < 12 &&
      dist(here, s.geometry.shape === 'circle' ? s.geometry.center : s.position) <= (s.geometry.radius || 0) + 250);
    const op = !underFire && recordOrder(purchase(ctx, order));
    if (op) { order.hold = true; action.shopOp = op; action.move = { mode: 'stop' }; return action; }
    const lowMana = (h.resourceType === 'mana' || h.resourceType === 'energy') && h.mana < h.maxMana * 0.55;
    if (h.hp < h.maxHp * 0.85 || lowMana && !order.threatened) {
      order.hold = true;
      action.move = { mode: 'stop' };
      return action;
    }
    const front = order.front;
    const frontNumbers = front ? nearbyNumbers(ctx, order, front.position) : { allies: 0, enemies: 0 };
    if (!op && !order.defense && ctx.tick >= 6000 && front && front.hp > front.maxHp * 0.75 &&
        dist(here, front.position) > 4500 && frontNumbers.allies >= frontNumbers.enemies) {
      const tp = h.summoners.findIndex(s => s.spell === 'teleport' && !s.cooldownTicks);
      if (tp >= 0) { action.cast = { slot: summonerSlot(tp), targetUnitId: front.id }; return action; }
    }
  }
  const towerAggro = !!(tower && tower.aggroTargetId === h.id);
  const lethalShot = ctx.sense.activeSkillshots.some(s => {
    if (s.side === order.side || s.ticksToImpact > 12) return false;
    const point = s.geometry?.shape === 'circle' ? s.geometry.center : s.position;
    return point && dist(here, point) <= (s.geometry?.radius || 120) + 220;
  });
  const hpFrac = (h.hp + (h.shield || 0)) / h.maxHp;
  const unsupportedChase = unsupportedFight && focus && distanceToFocus > range + 60;
  const mustDisengage = hpFrac < 0.26 || unsupportedFight && (hpFrac < 0.50 || unsupportedChase) ||
    towerAggro && hpFrac < 0.34 || lethalShot && hpFrac < 0.35;
  if (mustDisengage) {
    resetting = true;
    return fallBack(ctx, order, true);
  }
  const resetByThreat = hpFrac < 0.28 && !(execute || evenFight && !lethalShot && !towerAggro && hpFrac >= 0.26);
  if (resetByThreat) {
    resetting = true;
    return fallBack(ctx, order, true);
  }
  if (resetting && (!order.threatened || hpFrac >= 0.45 || execute ||
      !lethalShot && !towerAggro && evenFight && hpFrac >= 0.28)) resetting = false;
  if (resetting) return fallBack(ctx, order, false);
  if (request && validRally && !order.defense && !order.siege && !order.threatened &&
      dist(here, rally) > 240) {
    order.hold = true;
    return { move: { mode: 'path_to', target: rally }, intentTag: '集合合约' };
  }
  const camp = !order.defense && jungle(ctx, order);
  if (order.role === 'jungle') {
    const smite = h.summoners.findIndex(s => s.spell === 'smite' && !s.cooldownTicks);
    if (smite >= 0) {
      const canSecure = m => m.hp > 0 && m.hp <= (h.smiteDamage ?? 490 + 28 * h.level) &&
        dist(here, m.position) <= 550;
      const secure = ctx.sense.monsters.find(m => !m.homeSide && m.kind !== 'scuttle' && canSecure(m)) ||
        (camp && canSecure(camp) && camp);
      if (secure) {
        order.obj = secure;
        order.secure = true;
        return { move: { mode: 'stop' }, cast: { slot: summonerSlot(smite), targetUnitId: secure.id },
          intentTag: '惩戒斩杀' };
      }
    }
  }
  order.obj = camp;
  const outnumbered = local.enemies >= local.allies + 2 ||
    local.enemies > local.allies && hpFrac < 0.28;
  if (!order.defense && outnumbered) return fallBack(ctx, order, hpFrac < 0.45);
  const laneAction = order.laneAction?.();
  if (laneAction) return laneAction;
  const breakGate = order.baseOpen && structure?.tier === 'nexus' &&
    (structure.hp < structure.maxHp * 0.28 || order.convert && order.alliesNear >= 3) &&
    h.hp > h.maxHp * 0.58 && order.alliesNear >= Math.max(2, order.enemiesNear) &&
    dist(here, structure.position) <= 1300 && order.defense?.targetId !== order.side + '-nexus';
  const canBuy = !fullyBuilt && h.gold >= Math.max(order.lanePhase ? 1300 : 0, Math.min(1600, nextCombine)) &&
    (h.inventory.includes(null) || purchase(ctx, order));
  const homeUpgrade = (!order.lanePhase || canBuy) && !fullyBuilt && h.gold >= 1200 && dist(here, order.fountain) <= 3200 &&
    h.inventory.filter(slot => !slot).length >= 2;
  const needsItems = ctx.tick >= 36000 && canBuy && h.inventory.filter(Boolean).length <= 4 &&
    (!structure || dist(here, structure.position) > 1800 || structure.kind === 'turret' && !order.structureCover);
  if (!order.atShop && !order.threatened && !order.defense &&
      !(order.crash && order.enemyWaveCount && h.hp >= h.maxHp * 0.55) &&
      (!order.siege || needsItems) &&
      !(order.lanePhase && order.waveToCollect && h.hp >= h.maxHp*0.60) &&
      (homeUpgrade || (!order.convert || needsItems) && (h.hp < h.maxHp*(order.lanePhase ? 0.36 : 0.5) || canBuy && order.wave.filter(m => dist(here, m.position) <= 1100).length === 0)) &&
      !(order.epic && camp && camp.hp > 0 && dist(here, camp.position) < 1100)) {
    const wave = order.wave.filter(m => dist(here, m.position) <= range + 60);
    if (wave.length && wave.length <= 2 && h.hp >= h.maxHp * 0.4 && safeToRecall(ctx, order) &&
        wave.every(m => m.hp <= ctx.math.estimateDamage('AA', m.id))) {
      order.target = wave[0];
      return { move: { mode: 'stop' }, ...(!h.attackCooldownTicks && { cast: { slot: 'AA',
        targetUnitId: wave[0].id } }), intentTag: '推线后回城' };
    }
    return fallBack(ctx, order, true);
  }
  if (order.defense && !breakGate && dist(here, order.fountain) > 4800 && !order.threatened) {
    order.hold = true;
    const move = safeToRecall(ctx, order) ? { mode: 'recall' } : { mode: 'path_to', target: order.fountain };
    return { move, intentTag: '回防高地' };
  }

  const contest = focus && order.epic && camp && camp.hp > 0 && dist(here, camp.position) <= 1600 &&
    dist(camp.position, focus.position) <= 1300;
  const laning = ctx.tick < 14400 && !order.defense && !order.epic;
  const manageWave = ctx.tick < 16800 && !order.defense && !camp && order.role !== 'jungle';
  const pressure = manageWave && !order.freeze && !order.crash && focus && order.clash &&
    dist(here, order.clash) <= 950 && dist(focus.position, order.clash) <= 750 &&
    order.alliesNear >= order.enemiesNear &&
    (order.waveAdvantage >= 2 || order.ownWaveCount > 0 && order.spikeLead || order.strongSide);
  const contractTrade = (request?.intent === 'GANK' || request?.intent === 'DIVE_TOWER') &&
    (!request.targetId || request.targetId === focus?.id);
  const inReach = distanceToFocus <= range + 110;
  const teamfight = !laning && supported && local.allies >= local.enemies &&
    (inReach || local.allies > local.enemies || ctx.allies.some(a => a.hp > 0 &&
      a.attackCooldownTicks > 0 && dist(a.position, focus.position) <= a.stats.attackRange + 100));
  const atContract = request && (contractTrade && local.allies >= local.enemies ||
    validRally && (dist(here, rally) <= 520 || focus && dist(focus.position, rally) <= 650 && local.allies >= local.enemies));
  const waveDanger = laning && focus &&
    order.wave.filter(m => dist(m.position, focus.position) <= 800).length >= 3;
  const finish = focus && focus.hp < focus.maxHp * 0.50 && (supported || inReach && !waveDanger);
  const ccLock = !!(focus && focus.airborneTicks > 0 && local.allies >= local.enemies);
  const commit = focus && (order.contestedPit || teamfight || contest || atContract ||
    order.siege && inReach || finish || execute || ccLock ||
    allyStriking && local.allies >= local.enemies && hpFrac > 0.28);
  if (manageWave && order.minionAggro >= 3 && !commit && !execute) return fallBack(ctx, order, false);
  const healthLead = focus && h.hp / h.maxHp > focus.hp / focus.maxHp + 0.30;
  const isolatedPoke = !commit && !healthLead && waveDanger && order.alliesNear === 1 && order.enemiesNear === 1;
  if (!pressure && isolatedPoke && ctx.tick < tradeUntil && distanceToFocus < range + 220) {
    return fallBack(ctx, order, false);
  }
  const waveInContact = order.front && dist(order.front.position, here) <= 900 &&
    dist(order.front.position, focus?.position || here) <= 850;
  const farmingEnemy = focus && (focus.observedCasts.some(c => c.slot === 'AA') ||
    order.front && order.front.hp < order.front.maxHp * 0.45);
  const neutralTrade = laning && waveInContact && farmingEnemy && distanceToFocus <= range + 75 &&
    (!waveDanger || isolatedPoke);
  const trade = !order.avoidTrade && focus && (pressure || commit || healthLead && !waveDanger && inReach || neutralTrade);
  const farmLane = !camp && (laning || manageWave || !trade);
  const minions = farmLane ? farm(ctx, order) : {};
  if (manageWave && !commit && (order.freeze || order.slowPush && !trade) && minions.nearWave && !order.convert) {
    const m = minions.lastHit || minions.approach || minions.nearWave;
    const spot = minions.lastHitSpot || m.position;
    order.hold = true;
    const canHit = !!minions.lastHit && dist(here, m.position) <= range + 27 && !h.attackCooldownTicks;
    const move = dist(here, spot) <= 70 ? { mode: 'stop' } : { mode: 'path_to', target: spot };
    return { move, ...(canHit && { cast: { slot: 'AA', targetUnitId: m.id } }),
      intentTag: minions.lastHit ? '补刀' : order.freeze ? '塔前控线' : '囤积兵线' };
  }
  if (focus && !trade && !order.crash && !camp && !order.atShop && !order.defense && !order.convert &&
      !minions.lastHit && !minions.approach && distanceToFocus <= Math.max(range + 200, 650)) {
    if (!order.front || !supported && (waveDanger || h.hp / h.maxHp + 0.18 < focus.hp / focus.maxHp)) {
      return fallBack(ctx, order, false);
    }
    const front = order.front?.position || order.staging;
    const back = order.retreat || order.fountain, length = dist(front, back);
    const spacing = Math.min(length, range + 70);
    const safe = length ? {
      x: Math.round(front.x + (back.x - front.x) * spacing / length),
      y: Math.round(front.y + (back.y - front.y) * spacing / length)
    } : back;
    order.hold = true;
    action.move = dist(here, safe) > 90 ? { mode: 'path_to', target: safe } : { mode: 'stop' };
    action.intentTag = '保持兵线距离';
    return action;
  }
  let target, label;
  const canSiege = structure && (order.siege || order.convert) &&
    (structure.kind !== 'turret' || order.structureCover || breakGate) &&
    dist(here, structure.position) <= 1800;
  const escortedBreach = canSiege && h.hp > h.maxHp * 0.50 && local.allies >= local.enemies &&
    order.front && dist(order.front.position, structure.position) <= 900;
  const siegeWindow = local.allies >= Math.max(2, local.enemies) &&
    (ctx.sense.deadEnemies >= 2 || order.deathAdvantage >= 1);
  const finishStructure = canSiege && (escortedBreach || order.convert || !focus ||
    distanceToFocus > range + 180 || structure.hp < structure.maxHp * 0.35 ||
    siegeWindow && order.pushLane);
  const objectivePush = canSiege && order.structureCover && (ctx.sense.deadEnemies >= 2 || order.deathAdvantage >= 1) &&
    !order.contestedPit && local.enemies <= local.allies;
  if (order.defense && !breakGate) {
    target = focus && dist(focus.position, order.fountain) < 3200 ? focus : order.defense;
    label = '守卫高地';
  } else if (structure?.kind === 'nexus' && order.siege) {
    target = structure;
    label = '终结对局';
  } else if (order.contestedPit && focus) {
    target = focus;
    label = '集火英雄';
  } else if (finishStructure && (breakGate || order.convert || siegeWindow || objectivePush ||
      !contest && !(order.rotateForPit && order.epic))) {
    target = structure;
    label = '集中拆建筑';
  } else if (camp && (camp.kind === 'baron' || camp.kind === 'elder_dragon') && camp.hp > 0 &&
      ctx.sense.deadEnemies >= 1 && order.enemiesNear < 2 && dist(here, camp.position) <= 1600) {
    target = camp;
    label = '争夺史诗资源';
  } else if (manageWave && order.crash && !commit && (minions.nearWave || structure && order.structureCover)) {
    target = minions.wave || minions.nearWave || structure;
    label = target === structure ? '压制塔皮' : '推兵进塔';
  } else if (trade && (commit || !camp || !order.epic) && (commit || !minions.lastHit && !minions.approach)) {
    target = focus;
    label = '集火英雄';
  } else if (order.reinforce && !order.epic && request?.intent === 'GANK' &&
      request.targetId === order.reinforce.id && (!laning ||
        order.wave.filter(m => dist(m.position, order.reinforce.position) <= 800).length < 3)) {
    target = order.reinforce;
    label = '支援交战队友';
  } else if (camp) {
    target = camp;
    label = order.epic ? '争夺史诗资源' : '清野';
  } else if (minions.lastHit) {
    target = minions.lastHit;
    label = '补刀';
  } else if (minions.approach) {
    target = minions.approach;
    label = '靠前补刀';
  } else if (trade) {
    target = focus;
    label = '对线换血';
  } else if (structure && (structure.kind !== 'turret' || order.structureCover) &&
      (order.siege || dist(here, structure.position) <= range + 100)) {
    target = structure;
    label = '拆建筑';
  } else if (minions.wave || minions.nearWave && (!laning || order.front &&
      dist(order.front.position, minions.nearWave.position) <= 850) &&
      (!order.baseOpen || dist(here, minions.nearWave.position) <= 1100)) {
    target = minions.wave || minions.nearWave;
    label = '推线';
    if (minions.wave) {
      const rate = target.incomingTowerDamagePerTick + target.incomingMinionDamagePerTick;
      order.wait = rate > 0 && target.hp <=
        ctx.math.estimateDamage('AA', target.id) +
        rate * (Math.round(1000 / h.stats.attacksPerThousandTicks) + 4);
    }
  } else if (structure && (order.structureCover || structure.kind !== 'turret')) {
    target = structure;
    label = '推进';
  }
  if (target) {
    const radius = target === structure ? 100 : target === camp ? 68 : target.seatId ? 43 : 27;
    const minionAim = (target === minions.lastHit || target === minions.approach) && minions.lastHitSpot ? minions.lastHitSpot : undefined;
    const castEdge = target === focus && range >= 400 ? off(target.position, here, Math.max(0, range - 12)) : target.position;
    const aim = minionAim || (ctx.nav.isWalkable(castEdge) ? castEdge : target.position);
    const d = dist(here, target.position), canAttack = d <= range + radius && target.hp > 0;
    order.target = target;
    action.intentTag = label;
    let canLastHit = true;
    if (target === minions.lastHit) {
      const hit = ctx.math.estimateDamage('AA', target.id);
      const rate = target.incomingTowerDamagePerTick + target.incomingMinionDamagePerTick;
      const impact = range >= 400 ? Math.max(1, Math.ceil(Math.max(0, d - 27) / 105)) : 1;
      const projected = target.hp - rate * (Math.max(3, h.attackWindupTicks || 0) + impact);
      canLastHit = hit > 0 && projected > 0 && projected <= hit;
    }
    if (canAttack && canLastHit && !h.attackCooldownTicks && !order.wait) {
      action.cast = { slot: 'AA', targetUnitId: target.id };
      if (target === focus && isolatedPoke) tradeUntil = ctx.tick + 24;
    }
    const weave = target === focus && range >= 400 && h.attackCooldownTicks > 0 && !h.attackWindupTicks;
    const melee = weave && order.enemies.find(e => e.attackRange < 400 && dist(here, e.position) < range - 35);
    if (melee) {
      action.move = { mode: 'step_dir', dir: { x: here.x - melee.position.x, y: here.y - melee.position.y } };
    } else if (weave && target.hp < target.maxHp * 0.38 && d >= range - 80 &&
        (target.position.x - here.x) * target.velocity.x +
        (target.position.y - here.y) * target.velocity.y > 0) {
      action.move = { mode: 'path_to', target: aim };
    } else if (canAttack && (target !== focus || d <= range + 35 || action.cast)) {
      action.move = { mode: 'stop' };
    } else {
      action.move = { mode: 'path_to', target: aim };
    }
  } else if (request && validRally && (!laning || contractTrade && !waveDanger ||
      request.intent === 'PUSH_TOWER' && order.structureCover)) {
    action.move = { mode: 'path_to', target: rally };
  } else if (laning || !structure && !order.pushLane) {
    order.hold = true;
    action.move = { mode: 'path_to', target: order.front?.position || order.staging };
    action.intentTag = '线上待机';
  }
  order.guardMove?.(action);
  return action;
};
const spawnFountains = {
  blue: { center: { x: 1620, y: 1620 }, radius: 560 },
  red: { center: { x: 14380, y: 14380 }, radius: 560 }
};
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
  build = undefined;
  nextCombine = Infinity;
  fullyBuilt = false;
  equipped = false;
  resetting = false;
  regroupUntil = 0;
  tradeUntil = 0;
  appliedCounter = undefined;
  jungle.reset?.();
};
