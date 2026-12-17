const jungle = require('./jungle');
const builds = {
  meleeSupport: ['mercury_treads', 'locket', 'redemption', 'thornmail'],
  rangedSupport: ['lucidity_boots', 'redemption', 'locket', 'ardent_censer'],
  mage: ['luden_echo', 'sorcerer_shoes', 'zhonya_hourglass', 'deathcap'],
  tank: ['sunfire_aegis', 'plated_steelcaps', 'thornmail', 'force_of_nature'],
  marksman: ['ruined_blade', 'berserker_greaves', 'infinity_edge'],
  assassin: ['ghostblade', 'lucidity_boots', 'axiom_arc', 'serylda_grudge'],
  fighter: ['trinity_force', 'plated_steelcaps', 'black_cleaver', 'sterak_gage']
};
builds.meleeSupport.push('force_of_nature', 'gargoyle_plate');
builds.rangedSupport.push('chemtech_putrifier', 'rylai_scepter');
builds.mage.push('void_staff', 'liandry_mask');
builds.tank.push('randuin_omen', 'gargoyle_plate');
builds.marksman.push('lord_dominiks_regards', 'bloodthirster');
builds.marksman.push('guardian_angel');
builds.assassin.push('edge_of_night', 'guardian_angel');
builds.fighter.push('death_dance', 'guardian_angel');
let archetype;
let starter;
let build;
let nextCombine = Infinity;
let fullyBuilt = false;
const catalog = new Map();
function item(ctx, id) {
  if (!catalog.has(id)) {
    const spec = ctx.shop.getItem(id);
    catalog.set(id, { tier: spec.tier, gold: spec.gold });
  }
  return catalog.get(id);
}
function hasAdScaling(p) {
  const list = [p.damage, p.openingDamage, p.bonusDamage, p.wallDamage];
  if (p.effect && p.effect.damage) list.push(p.effect.damage);
  for (const s of p.stages || []) list.push(s.damage);
  return list.some((d) => d && (d.attackDamageBps > 0 ||
    d.bonusAttackDamageBps > 0 ||
    (d.attackDamageBpsByRank || []).some((v) => v > 0) ||
    (d.bonusAttackDamageBpsByRank || []).some((v) => v > 0) ||
    (d.lethalityBpsByRank || []).some((v) => v > 0)));
}
function classify(ctx, role) {
  const range = ctx.self.stats.attackRange;
  const kit = ['Q', 'W', 'E', 'R'].flatMap((k) => ctx.myHeroSpec[k].primitives);
  const ad = kit.some(hasAdScaling) || ctx.self.resourceType === 'fury' ||
    ctx.self.resourceType === 'ammo';
  if (role === 'support') {
    archetype = range < 350 ? 'meleeSupport' : 'rangedSupport';
  } else if (!ad) {
    archetype = range < 350 ? 'tank' : 'mage';
  } else if (range >= 400) {
    archetype = 'marksman';
  } else {
    const dive = kit.some((p) => p.id === 'P14' || p.id === 'P15');
    archetype = dive ? 'assassin' : 'fighter';
  }
  if (role === 'support') starter = 'ruby_crystal';
  else if (ad) starter = 'long_sword';
  else starter = range < 350 ? 'ruby_crystal' : 'amp_tome';
  build = builds[archetype];
}
const pen = { marksman: 'lord_dominiks_regards', assassin: 'serylda_grudge' };
pen.fighter = 'black_cleaver';
let appliedCounter;
function counterItem(stat) {
  const support = archetype.endsWith('Support');
  const physical = pen[archetype];
  if (stat === 'qss_tenacity') return 'mercury_treads';
  if (stat === 'armor_pen' || stat === 'penetration' && physical) return physical;
  if (stat === 'magic_pen' || stat === 'penetration') {
    return archetype === 'mage' ? 'void_staff' : undefined;
  }
  if (stat === 'anti_heal') {
    if (archetype === 'marksman' || archetype === 'assassin') return 'mortal_reminder';
    if (archetype === 'fighter' || archetype === 'tank') return 'thornmail';
    if (archetype === 'mage' || support) return 'chemtech_putrifier';
  }
  if (stat === 'zhonya_rush') {
    if (physical) return 'guardian_angel';
    if (support || archetype === 'mage') return 'zhonya_hourglass';
  }
  return undefined;
}
function adapt(ctx, order, owns) {
  const pick = counterItem(order.directive.recommendedCounterStat) ||
    counterItem(order.scoutedCounter);
  if (!pick || pick === appliedCounter) return;
  const next = build.slice();
  const boots = next.findIndex((id) => item(ctx, id).tier === 'boots');
  if (pick === 'mercury_treads') {
    if (!owns(next[boots])) next[boots] = pick;
  } else {
    let index = next.indexOf(pick);
    if (index < 0) {
      index = next.findLastIndex((id, i) => i !== boots && !owns(id));
    }
    if (index >= 0) {
      next.splice(index, 1);
      const at = order.directive.recommendedCounterStat === 'zhonya_rush' ? 0 : 2;
      next.splice(at, 0, pick);
    }
  }
  build = next;
  appliedCounter = pick;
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
  const h = ctx.self;
  const inventory = h.inventory;
  if (!build) classify(ctx, order.role);
  if (!inventory.some(Boolean) && canTryBuy(starter)) {
    if (h.gold >= (starter === 'long_sword' ? 350 : 400)) {
      return { op: 'buy', itemId: starter };
    }
    return undefined;
  }
  const owns = (id) => inventory.some((slot) => slot && slot.itemId === id);
  adapt(ctx, order, owns);
  const goals = build.filter((id) => !owns(id) && canTryBuy(id));
  if (!goals.length) {
    fullyBuilt = true;
    return undefined;
  }
  const free = inventory.includes(null);
  nextCombine = ctx.shop.goldNeeded(goals[0]);
  for (let gi = 0; gi < goals.length; gi += 1) {
    const goal = goals[gi];
    const goalCost = ctx.shop.goldNeeded(goal);
    const full = item(ctx, goal).gold;
    if ((!gi || free && goalCost === full) && goalCost <= h.gold &&
      (free || goalCost < full)) {
      return { op: 'buy', itemId: goal };
    }
    if (gi && !free) break;
    const parts = ctx.shop.buildPath(goal).filter((id) => id !== goal && canTryBuy(id));
    const ordered = parts.filter((id) => item(ctx, id).tier !== 'basic')
      .concat(parts.filter((id) => item(ctx, id).tier === 'basic'));
    for (const id of ordered) {
      const cost = ctx.shop.goldNeeded(id);
      if (gi && (owns(id) || cost < item(ctx, id).gold)) continue;
      if (cost <= h.gold && (free || cost < item(ctx, id).gold)) {
        return { op: 'buy', itemId: id };
      }
    }
  }
  if (!free && nextCombine === item(ctx, goals[0]).gold) {
    const obsolete = inventory.findIndex((slot) => {
      const part = item(ctx, slot.itemId);
      const sell = Math.floor(part.gold * 7 / 10);
      return (part.tier === 'basic' || part.tier === 'intermediate') &&
        h.gold + sell >= nextCombine;
    });
    if (obsolete >= 0) return { op: 'sell', slotIndex: obsolete };
  }
  return undefined;
}
function farm(ctx, order) {
  const h = ctx.self;
  const range = h.stats.attackRange;
  const carryNear = ctx.allies.some((a) => a.hp > 0 && a.seatId[1] !== '5' &&
    order.dist(a.position, h.position) <= 1250);
  const yieldToCarry = order.role === 'support' && !order.crash &&
    !order.defense && carryNear;
  let lastHit;
  let wave;
  let nearWave;
  let nearest = Infinity;
  let lowest = Infinity;
  for (const m of order.wave) {
    if (order.tower && !order.cover &&
      order.dist(m.position, order.tower.position) <= 980) continue;
    const d = order.dist(h.position, m.position);
    if (d < nearest) {
      nearWave = m;
      nearest = d;
    }
    if (yieldToCarry) continue;
    if (d > range + 27) continue;
    if (!wave || m.hp < wave.hp) wave = m;
    const hit = ctx.math.estimateDamage('AA', m.id);
    const rate = m.incomingTowerDamagePerTick + m.incomingMinionDamagePerTick;
    const travel = range >= 400 ? Math.max(1, Math.ceil((d - 27) / 105)) : 1;
    const impact = 3 + travel;
    const projected = m.hp - rate * impact;
    const urgency = (projected > 0 ? projected : hit + m.hp) -
      (m.kind === 'siege' ? hit : 0);
    if (projected <= hit && urgency < lowest) {
      lastHit = m;
      lowest = urgency;
    }
  }
  return { lastHit, wave, nearWave };
}
function safeToRecall(ctx, order) {
  const h = ctx.self;
  const dist = order.dist;
  if (order.threatened) return false;
  if (order.tower && (order.tower.aggroTargetId === h.id ||
    !order.cover && dist(h.position, order.tower.position) <= 850)) return false;
  if (ctx.sense.minions.some((m) => m.hp && m.side !== order.side &&
    m.targetId === h.id)) return false;
  if (ctx.sense.monsters.some((m) => m.hp > 0 && m.hp < m.maxHp &&
    dist(h.position, m.position) <= 650)) return false;
  return !Object.values(ctx.sense.lastSeenEnemies).some((e) => {
    return e.elapsedTicks < 60 && dist(h.position, e.position) <= 900;
  });
}
function fallBack(ctx, order, low) {
  if (order.holdWave) order.laneDisengage = true;
  const exit = order.escapeTower?.(true);
  if (exit) return exit;
  const h = ctx.self;
  const here = h.position;
  const dist = order.dist;
  const retreat = order.retreat || order.fountain;
  const target = low || dist(here, retreat) > 240 ? order.retreat || order.fountain
    : order.fountain;
  const action = {
    move: { mode: 'path_to', target },
    intentTag: low ? '\u8131\u6218\u8865\u7ed9' : '\u7b49\u5f85\u961f\u53cb'
  };
  order.hold = true;
  if (!low) return action;
  const enemy = order.enemies.find((e) => dist(here, e.position) <= 650);
  if (safeToRecall(ctx, order)) {
    return { move: { mode: 'recall' }, intentTag: '\u91cd\u6574\u8865\u7ed9' };
  }
  const active = h.inventory.find((i) => i && !i.cooldownTicks &&
    ['locket', 'gargoyle_plate', 'redemption', 'ghostblade'].includes(i.itemId));
  if (active) {
    action.cast = { slot: 'ITEM_ACTIVE', targetUnitId: active.itemId, targetPos: here };
  } else if (enemy) {
    const spell = h.summoners.findIndex((s) => !s.cooldownTicks &&
      ['exhaust', 'flash'].includes(s.spell));
    if (spell >= 0) {
      action.cast = h.summoners[spell].spell === 'flash'
        ? { slot: spell ? 'SUMMONER_2' : 'SUMMONER_1', targetPos: target }
        : { slot: spell ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: enemy.id };
    }
  }
  if (!action.cast && order.threatened) {
    for (const slot of ['E', 'W', 'Q']) {
      const skill = ctx.myHeroSpec[slot];
      const state = h.skills[slot];
      const cost = skill.manaCostByRank[(state.rank || 1) - 1] || 0;
      const needsResource = ['mana','energy','ammo'].includes(h.resourceType);
      const available = h.resourceType === 'ammo' ? h.mana : h.resource ?? h.mana;
      if (!state.rank || state.cooldownTicks) continue;
      if (needsResource && available < cost) continue;
      const p = skill.primitives[0];
      if (p.id === 'P07' || p.id === 'P14') {
        action.cast = { slot, targetPos: target };
        break;
      }
      if (enemy && p.control && dist(here, enemy.position) <= p.range) {
        action.cast = {
          slot,
          targetPos: enemy.position,
          targetUnitId: enemy.id
        };
        break;
      }
    }
  }
  return action;
}
let resetting = false;
let regroupUntil = 0;
let tradeUntil = 0;
let sampledHp = 0;
let sampledTick = -20;
module.exports = (ctx, order) => {
  const h = ctx.self;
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
  const here = h.position;
  const dist = order.dist;
  const range = h.stats.attackRange;
  const request = order.request;
  const focus = order.focus;
  const tower = order.tower;
  const structure = order.structure;
  const action = { move: { mode: 'path_to', target: order.anchor } };
  action.intentTag = '\u63a8\u7ebf';
  if (!h.hp) {
    order.hold = true;
    return {};
  }
  if (ctx.tick - sampledTick >= 20 || h.hp > sampledHp + h.maxHp * 0.10) {
    sampledHp = h.hp;
    sampledTick = ctx.tick;
  }
  const effHp = h.hp + (h.shield || 0);
  const towerAggro = tower && tower.aggroTargetId === h.id;
  const towerClose = tower && !order.cover && dist(here, tower.position) <= 980;
  const alone = order.alliesNear <= 1 && order.enemiesNear >= 2;
  const outnumEarly = order.enemiesNear >= order.alliesNear + 1;
  const lowHp = effHp < h.maxHp * 0.28;
  const veryLow = effHp < h.maxHp * 0.22;
  const commitEarly = focus && focus.hp < focus.maxHp*0.40 && order.alliesNear >= order.enemiesNear;
  if (!order.atShop && !order.defense && !commitEarly) {
    if ((veryLow && order.threatened) ||
      (lowHp && order.threatened && (alone || outnumEarly)) ||
      (towerAggro && (lowHp || alone))) {
      order.retreatLocked = true;
      order.hold = true;
      resetting = true;
      return fallBack(ctx, order, true);
    }
  }
  if (order.retreatLocked) {
    if (!order.threatened && !towerAggro && effHp > h.maxHp * 0.45) {
      order.retreatLocked = false;
      resetting = false;
    } else {
      order.hold = true;
      return fallBack(ctx, order, true);
    }
  }
  const camp = !order.defense ? jungle(ctx, order) : undefined;
  if (order.role === 'jungle') {
    const smite = h.summoners.findIndex((s) => s.spell === 'smite' && !s.cooldownTicks);
    if (smite >= 0) {
      const canSecure = (m) => m.hp > 0 && m.hp <= (h.smiteDamage || 490 + 28 * h.level) &&
        dist(here, m.position) <= 550;
      const secure = ctx.sense.monsters.find((m) => !m.homeSide &&
        m.kind !== 'scuttle' && canSecure(m)) || (camp && canSecure(camp) && camp);
      if (secure) {
        order.obj = secure;
        order.secure = true;
        return {
          move: { mode: 'stop' },
          cast: { slot: smite ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: secure.id },
          intentTag: '\u60e9\u6212\u65a9\u6740'
        };
      }
    }
  }
  order.obj = camp;
  if (h.recallTicksRemaining && safeToRecall(ctx, order)) {
    order.hold = true;
    return {};
  }
  if (order.atShop) {
    resetting = false;
    const underFire = ctx.sense.activeSkillshots.some((s) => {
      const c = s.geometry.shape === 'circle' ? s.geometry.center : s.position;
      return s.side !== order.side && s.ticksToImpact < 12 &&
        dist(here, c) <= (s.geometry.radius || 0) + 250;
    });
    const op = !underFire ? recordOrder(purchase(ctx, order)) : undefined;
    if (op) {
      order.hold = true;
      action.shopOp = op;
      action.move = { mode: 'stop' };
      return action;
    }
    const lowMana = (!h.resourceType || h.resourceType === 'mana' ||
      h.resourceType === 'energy') && h.mana < h.maxMana * 0.55;
    if (h.hp < h.maxHp * 0.85 || lowMana && !order.threatened) {
      order.hold = true;
      action.move = { mode: 'stop' };
      return action;
    }
    const front = order.front;
    if (!op && !order.defense && ctx.tick >= 6000 && front &&
      front.hp > front.maxHp * 0.75 && dist(here, front.position) > 4500) {
      const tp = h.summoners.findIndex((s) => s.spell === 'teleport' && !s.cooldownTicks);
      if (tp >= 0) {
        action.cast = {
          slot: tp ? 'SUMMONER_2' : 'SUMMONER_1',
          targetUnitId: front.id
        };
        return action;
      }
    }
  }
  const distanceToFocus = focus ? dist(here, focus.position) : Infinity;
  const supported = focus && ctx.allies.some((a) => a.hp > a.maxHp * 0.5 &&
    dist(a.position, focus.position) <= a.stats.attackRange + 250);
  let disengage = 0.20 + (range >= 350 ? 0.05 : 0);
  if (order.threatened && !supported && !order.defense && !order.siege) disengage += 0.03;
  if (disengage > 0.28) disengage = 0.28;
  const exposure = order.threatened ? Math.min(Math.max(0, sampledHp - h.hp), h.maxHp * 0.16) : 0;
  if (!order.threatened || h.hp >= h.maxHp * 0.42) resetting = false;
  const commitLate = focus && (order.alliesNear >= order.enemiesNear && (supported || order.siege || order.contestedPit || order.epic && camp && camp.hp > 0) || focus.hp < focus.maxHp*0.40 && (supported || order.alliesNear >= order.enemiesNear));
  if (!order.atShop && !commitLate && (resetting || effHp - exposure < h.maxHp * disengage)) {
    resetting = true;
    return fallBack(ctx, order, true);
  }
  const outnumbered = order.enemiesNear >= order.alliesNear + 2 ||
    order.enemiesNear > order.alliesNear && h.hp < h.maxHp * 0.68;
  const breakGate = order.baseOpen && structure && structure.tier === 'nexus' &&
    (structure.hp < structure.maxHp * 0.28 || order.convert && order.alliesNear >= 3) &&
    h.hp > h.maxHp * 0.58 && order.alliesNear >= Math.max(2, order.enemiesNear) &&
    dist(here, structure.position) <= 1300 &&
    order.defense?.targetId !== order.side + '-nexus';
  if (outnumbered) regroupUntil = ctx.tick + 140;
  const regroup = order.alliesNear < 3 && (ctx.tick < regroupUntil ||
    order.deathAdvantage <= -2 && order.enemiesNear > 0);
  if (!order.defense && (outnumbered || regroup)) return fallBack(ctx, order, false);
  const laneAction = order.laneAction?.();
  if (laneAction) return laneAction;
  const canBuy = !fullyBuilt && h.gold >= Math.max(order.lanePhase ? 1300 : 0, Math.min(1600, nextCombine)) &&
    (h.inventory.includes(null) || purchase(ctx, order));
  const homeUpgrade = (!order.lanePhase || canBuy) && !fullyBuilt && h.gold >= 1200 &&
    dist(here, order.fountain) <= 3200 && h.inventory.filter((s) => !s).length >= 2;
  const needsItems = ctx.tick >= 36000 && canBuy &&
    h.inventory.filter(Boolean).length <= 4 &&
    (!structure || dist(here, structure.position) > 1800 ||
      structure.kind === 'turret' && !order.structureCover);
  const holdWave = order.crash && order.enemyWaveCount && h.hp >= h.maxHp * 0.55;
  if (!order.atShop && !order.threatened && !order.defense &&
    !(order.crash && holdWave) && (!order.siege || needsItems) &&
    !(order.lanePhase && order.waveToCollect && h.hp >= h.maxHp*0.60) &&
      (homeUpgrade || (!order.convert || needsItems) && (h.hp < h.maxHp*(order.lanePhase ? 0.36 : 0.55) || canBuy)) &&
    !(order.epic && camp && camp.hp > 0 && dist(here, camp.position) < 1100)) {
    const wave = order.wave.filter((m) => dist(here, m.position) <= range + 27);
    if (wave.length && wave.length <= 2 && h.hp >= h.maxHp * 0.4 &&
      safeToRecall(ctx, order) &&
      wave.every((m) => m.hp <= ctx.math.estimateDamage('AA', m.id))) {
      order.target = wave[0];
      const out = { move: { mode: 'stop' }, intentTag: '\u63a8\u7ebf\u540e\u56de\u57ce' };
      if (!h.attackCooldownTicks) out.cast = { slot: 'AA', targetUnitId: wave[0].id };
      return out;
    }
    return fallBack(ctx, order, true);
  }
  if (order.defense && !breakGate && dist(here, order.fountain) > 4800 && !order.threatened) {
    order.hold = true;
    const back = safeToRecall(ctx, order) ? { mode: 'recall' }
      : { mode: 'path_to', target: order.fountain };
    return { move: back, intentTag: '\u56de\u9632\u9ad8\u5730' };
  }

  if (request && !order.defense && dist(here, request.rallyPos) > 550) {
    const rallyFoe = request.targetId && ctx.sense.visibleEnemies.find((e) => e.id === request.targetId);
    const far = !rallyFoe || dist(here, rallyFoe.position) > range + 220;
    if (far) {
      order.hold = false;
      action.move = { mode: 'path_to', target: request.rallyPos };
      action.intentTag = '\u96c6\u5408\u652f\u63f4';
      if (tower && !order.cover && dist(here,tower.position) < 880 && dist(action.move.target, tower.position) < 860) {
        action.move = { mode: 'stop' };
      }
      return action;
    }
  }
  const contest = focus && order.epic && camp && camp.hp > 0 &&
    dist(here, camp.position) <= 1600 && dist(camp.position, focus.position) <= 1300;
  const laning = ctx.tick < 14400 && !order.defense && !order.epic;
  const manageWave = ctx.tick < 16800 && !order.defense && camp === undefined &&
    order.role !== 'jungle';
  if (manageWave && order.minionAggro >= 3) return fallBack(ctx, order, false);
  const pressure = manageWave && !order.freeze && !order.crash && focus && order.clash &&
    dist(here, order.clash) <= 950 && dist(focus.position, order.clash) <= 750 &&
    order.alliesNear >= order.enemiesNear &&
    (order.waveAdvantage >= 2 || order.ownWaveCount > 0 && order.spikeLead || order.strongSide);
  const contractTrade = (request?.intent === 'GANK' || request?.intent === 'DIVE_TOWER') &&
    (!request.targetId || request.targetId === focus?.id);
  const inReach = distanceToFocus <= range + 110;
  const teamfight = !laning && supported && order.alliesNear >= order.enemiesNear &&
    (inReach || order.alliesNear > order.enemiesNear || ctx.allies.some((a) => {
      return a.hp > 0 && a.attackCooldownTicks > 0 &&
        dist(a.position, focus.position) <= a.stats.attackRange + 100;
    }));
  const atContract = supported && request &&
    (contractTrade || dist(focus.position, request.rallyPos) <= 650);
  const waveDanger = laning && focus &&
    order.wave.filter((m) => dist(m.position, focus.position) <= 800).length >= 3;
  const finish = focus && focus.hp < focus.maxHp * 0.50 && (supported || inReach && !waveDanger);
  const commit = focus && (order.contestedPit || teamfight || contest ||
    atContract || order.siege && inReach || finish);
  const healthLead = focus && h.hp / h.maxHp > focus.hp / focus.maxHp + 0.30;
  const isolatedPoke = !commit && !healthLead && waveDanger &&
    order.alliesNear === 1 && order.enemiesNear === 1;
  if (!pressure && isolatedPoke && ctx.tick < tradeUntil &&
    distanceToFocus < range + 220) return fallBack(ctx, order, false);
  const waveInContact = order.front && dist(order.front.position, here) <= 900 &&
    dist(order.front.position, focus?.position || here) <= 850;
  const farmingEnemy = focus && (focus.observedCasts.some((c) => c.slot === 'AA') ||
    order.front && order.front.hp < order.front.maxHp * 0.45);
  const neutralTrade = laning && waveInContact && farmingEnemy &&
    distanceToFocus <= range + 75 && (!waveDanger || isolatedPoke);
  const trade = !order.avoidTrade && focus && (pressure || commit || healthLead && !waveDanger && inReach ||
    neutralTrade);
  const farmLane = !camp && (laning || manageWave || !trade);
  const minions = farmLane ? farm(ctx, order) : {};
  if (manageWave && (order.freeze || order.slowPush && !trade) &&
    minions.nearWave && !order.convert) {
    const m = minions.lastHit || minions.nearWave;
    order.hold = true;
    const out = {
      move: dist(here, m.position) <= range + 27 ? { mode: 'stop' }
        : { mode: 'path_to', target: m.position },
      intentTag: minions.lastHit ? '\u8865\u5200' : '\u5854\u524d\u63a7\u7ebf'
    };
    if (minions.lastHit && !h.attackCooldownTicks) {
      out.cast = { slot: 'AA', targetUnitId: m.id };
    }
    return out;
  }
  if (focus && !trade && !order.crash && !camp && !order.atShop &&
    !order.defense && !order.convert && !minions.lastHit &&
    distanceToFocus <= Math.max(range + 200, 650)) {
    if (!order.front || !supported &&
      (waveDanger || h.hp / h.maxHp + 0.18 < focus.hp / focus.maxHp)) {
      return fallBack(ctx, order, false);
    }
    const front = order.front?.position || order.staging;
    const back = order.retreat || order.fountain;
    const length = dist(front, back) || 1;
    const spacing = Math.min(length, range + 140);
    const safe = length ? {
      x: Math.round(front.x + (back.x - front.x) * spacing / length),
      y: Math.round(front.y + (back.y - front.y) * spacing / length)
    } : back;
    order.hold = true;
    action.move = dist(here, safe) > 90 ? { mode: 'path_to', target: safe }
      : { mode: 'stop' };
    action.intentTag = '\u4fdd\u6301\u5175\u7ebf\u8ddd\u79bb';
    return action;
  }
  let target;
  let label;
  const canSiege = structure && (order.siege || order.convert) &&
    (structure.kind !== 'turret' || order.structureCover || breakGate) &&
    dist(here, structure.position) <= 1800;
  const escorted = canSiege && h.hp > h.maxHp * 0.50 &&
    order.alliesNear >= order.enemiesNear && order.front &&
    dist(order.front.position, structure.position) <= 800;
  const finishStructure = canSiege && (escorted || order.convert || !focus ||
    distanceToFocus > range + 180 || structure.hp < structure.maxHp * 0.35);
  if (order.defense && !breakGate) {
    target = focus && dist(focus.position, order.fountain) < 3200 ? focus : order.defense;
    label = '\u5b88\u536b\u9ad8\u5730';
  } else if (structure?.kind === 'nexus' && order.siege) {
    target = structure;
    label = '\u7ec8\u7ed3\u5bf9\u5c40';
  } else if (order.contestedPit && focus) {
    target = focus;
    label = '\u96c6\u706b\u82f1\u96c4';
  } else if (camp && (camp.kind === 'baron' || camp.kind === 'elder_dragon') &&
    camp.hp > 0 && ctx.sense.deadEnemies >= 1 && order.enemiesNear < 2 &&
    dist(here, camp.position) <= 1600) {
    target = camp;
    label = '\u4e89\u593a\u53f2\u8bd7\u8d44\u6e90';
  } else if (finishStructure && (breakGate || order.convert || !contest &&
    !(order.rotateForPit && order.epic))) {
    target = structure;
    label = '\u96c6\u4e2d\u62c6\u5efa\u7b51';
  } else if (manageWave && order.crash && !commit &&
    (minions.nearWave || structure && order.structureCover)) {
    target = minions.wave || minions.nearWave || structure;
    label = target === structure ? '\u538b\u5236\u5854\u76ae' : '\u63a8\u5175\u8fdb\u5854';
  } else if (trade && (commit || !camp || !order.epic) && (commit || !minions.lastHit)) {
    target = focus;
    label = '\u96c6\u706b\u82f1\u96c4';
  } else if (order.reinforce && !order.epic && request?.intent === 'GANK' &&
    request.targetId === order.reinforce.id && (!laning ||
      order.wave.filter((m) => dist(m.position, order.reinforce.position) <= 800).length < 3)) {
    target = order.reinforce;
    label = '\u652f\u63f4\u4ea4\u6218\u961f\u53cb';
  } else if (camp) {
    target = camp;
    label = order.epic ? '\u4e89\u593a\u53f2\u8bd7\u8d44\u6e90' : '\u6e05\u91ce';
  } else if (minions.lastHit) {
    target = minions.lastHit;
    label = '\u8865\u5200';
  } else if (trade) {
    target = focus;
    label = '\u5bf9\u7ebf\u6362\u8840';
  } else if (structure && (structure.kind !== 'turret' || order.structureCover) &&
    (order.siege || dist(here, structure.position) <= range + 100)) {
    target = structure;
    label = '\u62c6\u5efa\u7b51';
  } else if (minions.wave || minions.nearWave && (!laning || order.front &&
    dist(order.front.position, minions.nearWave.position) <= 850) &&
    (!order.baseOpen || dist(here, minions.nearWave.position) <= 1100)) {
    target = minions.wave || minions.nearWave;
    label = '\u63a8\u7ebf';
    if (minions.wave) {
      const rate = target.incomingTowerDamagePerTick + target.incomingMinionDamagePerTick;
      const wait = h.stats.attacksPerThousandTicks || 1000;
      order.wait = rate > 0 && target.hp <= ctx.math.estimateDamage('AA', target.id) +
        rate * (Math.round(1000 / wait) + 4);
    }
  } else if (structure && (order.structureCover || structure.kind !== 'turret')) {
    target = structure;
    label = '\u63a8\u8fdb';
  }
  if (target) {
    const radius = target === structure ? 100 : target === camp ? 68 : target.seatId ? 43 : 27;
    const d = dist(here, target.position);
    const canAttack = d <= range + radius && target.hp > 0;
    order.target = target;
    action.intentTag = label;
    if (canAttack && !h.attackCooldownTicks && !order.wait) {
      action.cast = { slot: 'AA', targetUnitId: target.id };
      if (target === focus && isolatedPoke) tradeUntil = ctx.tick + 24;
    }
    const weave = target === focus && range >= 400 && h.attackCooldownTicks > 0 &&
      !h.attackWindupTicks;
    const melee = weave && order.enemies.find((e) => e.attackRange < 400 &&
      dist(here, e.position) < range - 35);
    if (melee) {
      action.move = {
        mode: 'step_dir',
        dir: { x: here.x - melee.position.x, y: here.y - melee.position.y }
      };
    } else if (weave && target.hp < target.maxHp * 0.38 && d >= range - 80 &&
      (target.position.x - here.x) * target.velocity.x +
      (target.position.y - here.y) * target.velocity.y > 0) {
      if (!order.threatened || order.alliesNear > order.enemiesNear) {
        action.move = { mode: 'path_to', target: target.position };
      } else {
        action.move = { mode: 'stop' };
      }
    } else if (canAttack && (target !== focus || d <= range + 35 || action.cast)) {
      action.move = { mode: 'stop' };
    } else if (order.threatened && target.seatId && d > range) {
      action.move = { mode: 'stop' };
    } else {
      action.move = { mode: 'path_to', target: target.position };
    }
  } else if (request && (!laning || contractTrade && !waveDanger ||
    request.intent === 'PUSH_TOWER' && order.structureCover)) {
    action.move = { mode: 'path_to', target: request.rallyPos };
  } else if (laning || !structure && !order.pushLane) {
    action.move = { mode: 'path_to', target: order.front?.position || order.staging };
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
  sampledHp = 0;
  sampledTick = -20;
  appliedCounter = undefined;
  if (jungle.reset) jungle.reset();
};
