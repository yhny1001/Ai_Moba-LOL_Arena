const jungle = require('./jungle');
const roleMap = require('./roles');

const builds = {
  meleeSupport: [
    'mercury_treads', 'locket', 'redemption', 'thornmail', 'force_of_nature', 'gargoyle_plate'
  ],
  rangedSupport: [
    'lucidity_boots', 'redemption', 'locket', 'ardent_censer', 'chemtech_putrifier', 'rylai_scepter'
  ],
  mage: [
    'luden_echo', 'sorcerer_shoes', 'zhonya_hourglass', 'deathcap', 'void_staff', 'liandry_mask'
  ],
  apFighter: [
    'liandry_mask', 'plated_steelcaps', 'zhonya_hourglass', 'rylai_scepter', 'void_staff', 'deathcap'
  ],
  tank: [
    'sunfire_aegis', 'plated_steelcaps', 'thornmail', 'force_of_nature', 'randuin_omen', 'gargoyle_plate'
  ],
  marksman: [
    'ruined_blade', 'berserker_greaves', 'infinity_edge', 'lord_dominiks_regards', 'bloodthirster', 'guardian_angel'
  ],
  assassin: [
    'ghostblade', 'lucidity_boots', 'axiom_arc', 'serylda_grudge', 'edge_of_night', 'guardian_angel'
  ],
  fighter: [
    'trinity_force', 'plated_steelcaps', 'black_cleaver', 'sterak_gage', 'death_dance', 'guardian_angel'
  ]
};

const pen = {
  marksman: 'lord_dominiks_regards',
  assassin: 'serylda_grudge',
  fighter: 'black_cleaver'
};

const spawnFountains = {
  blue: { center: { x: 1620, y: 1620 }, radius: 560 },
  red: { center: { x: 14380, y: 14380 }, radius: 560 }
};

let archetype;
let starter;
let build;
let nextCombine = Infinity;
let fullyBuilt = false;
let appliedCounter;
let resetting = false;
let tradeUntil = 0;
let sampledHp = 0;
let sampledTick = -20;
let equipped = false;

const catalog = new Map();

function clampCoord(n) {
  return Math.round(Math.max(0, Math.min(16000, n)));
}

function item(ctx, id) {
  if (!catalog.has(id)) {
    const spec = ctx.shop.getItem(id);
    catalog.set(id, { tier: spec.tier, gold: spec.gold });
  }
  return catalog.get(id);
}

function hasAdScaling(p) {
  const damages = [
    p.damage, p.openingDamage, p.bonusDamage, p.wallDamage, p.effect?.damage,
    ...(p.stages?.map(s => s.damage) || [])
  ];
  return damages.some(d => d && (
    d.attackDamageBps > 0 ||
    d.bonusAttackDamageBps > 0 ||
    d.attackDamageBpsByRank?.some(v => v > 0) ||
    d.bonusAttackDamageBpsByRank?.some(v => v > 0) ||
    d.lethalityBpsByRank?.some(v => v > 0)
  ));
}

function classify(ctx, role) {
  const id = ctx.self.championId;
  const family = roleMap[id];
  const range = ctx.self.stats.attackRange;
  const kit = ['Q', 'W', 'E', 'R'].flatMap(k => ctx.myHeroSpec[k].primitives);
  const ad = kit.some(hasAdScaling) ||
    ctx.self.resourceType === 'fury' ||
    ctx.self.resourceType === 'ammo';
  const apMelee = !ad && range < 350 && (
    family === 'skirmisher_wind' || family === 'assassin_shadow' ||
    ['gragas', 'mordekaiser', 'rumble', 'diana', 'sylas', 'gwen'].includes(id)
  );
  if (role === 'support') {
    archetype = id === 'pyke' ? 'assassin' : range < 350 ? 'meleeSupport' : 'rangedSupport';
  } else if (!ad) {
    archetype = apMelee ? 'apFighter' : range < 350 ? 'tank' : 'mage';
  } else if (id === 'jayce' || family === 'juggernaut' || family === 'diver' || family === 'skirmisher_wind') {
    archetype = 'fighter';
  } else if (family === 'assassin_shadow' || id === 'pyke') {
    archetype = 'assassin';
  } else if (family === 'hook_engage') {
    archetype = 'tank';
  } else if (range >= 400) {
    archetype = 'marksman';
  } else {
    archetype = 'fighter';
  }
  starter = role === 'support' ? 'ruby_crystal' : ad ? 'long_sword' : (range < 350 && !apMelee) ? 'ruby_crystal' : 'amp_tome';
  build = builds[archetype];
}

function counterItem(stat) {
  const support = archetype.endsWith('Support');
  const physical = pen[archetype];
  if (stat === 'qss_tenacity') return 'mercury_treads';
  if (stat === 'armor_pen' || (stat === 'penetration' && physical)) return physical;
  if (stat === 'magic_pen' || stat === 'penetration') {
    return (archetype === 'mage' || archetype === 'apFighter') ? 'void_staff' : undefined;
  }
  if (stat === 'anti_heal') {
    if (archetype === 'marksman' || archetype === 'assassin') return 'mortal_reminder';
    if (archetype === 'fighter' || archetype === 'tank') return 'thornmail';
    if (archetype === 'mage' || archetype === 'apFighter' || support) return 'chemtech_putrifier';
  }
  if (stat === 'zhonya_rush') {
    return physical ? 'guardian_angel' : (support || archetype === 'mage' || archetype === 'apFighter') ? 'zhonya_hourglass' : undefined;
  }
}

function adapt(ctx, order, owns) {
  const counter = counterItem(order.directive.recommendedCounterStat) || counterItem(order.scoutedCounter);
  if (!counter || counter === appliedCounter) return;
  const next = build.slice();
  const boots = next.findIndex(id => item(ctx, id).tier === 'boots');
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
  const h = ctx.self;
  const inventory = h.inventory;
  if (!build) classify(ctx, order.role);
  if (!inventory.some(Boolean) && canTryBuy(starter)) {
    if (h.gold >= (starter === 'long_sword' ? 350 : 400)) {
      return { op: 'buy', itemId: starter };
    }
    return;
  }
  const owns = id => inventory.some(slot => slot?.itemId === id);
  adapt(ctx, order, owns);
  const goals = build.filter(id => !owns(id) && canTryBuy(id));
  if (!goals.length) {
    fullyBuilt = true;
    return;
  }
  const free = inventory.includes(null);
  nextCombine = ctx.shop.goldNeeded(goals[0]);
  for (const [index, goal] of goals.entries()) {
    const goalCost = ctx.shop.goldNeeded(goal);
    if ((!index || (free && goalCost === item(ctx, goal).gold)) &&
      goalCost <= h.gold && (free || goalCost < item(ctx, goal).gold)) {
      return { op: 'buy', itemId: goal };
    }
    if (index && !free) break;
    const parts = ctx.shop.buildPath(goal).filter(id => id !== goal && canTryBuy(id));
    const ordered = parts.filter(id => item(ctx, id).tier !== 'basic')
      .concat(parts.filter(id => item(ctx, id).tier === 'basic'));
    for (const id of ordered) {
      const cost = ctx.shop.goldNeeded(id);
      if (index && (owns(id) || cost < item(ctx, id).gold)) continue;
      if (cost <= h.gold && (free || cost < item(ctx, id).gold)) {
        return { op: 'buy', itemId: id };
      }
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

function getApproachPos(ctx, order, minion, range) {
  const home = order.retreat || order.fountain;
  const d = order.dist(minion.position, home);
  const desired = Math.max(45, range - 12);
  if (d > 1) {
    const pos = {
      x: clampCoord(minion.position.x + (home.x - minion.position.x) * desired / d),
      y: clampCoord(minion.position.y + (home.y - minion.position.y) * desired / d)
    };
    const safeTower = !order.tower || order.cover || order.dist(pos, order.tower.position) > 980;
    if (safeTower && ctx.nav.isWalkable(pos)) return pos;
  }
  return minion.position;
}

function farm(ctx, order) {
  const h = ctx.self;
  const range = h.stats.attackRange;
  const dist = order.dist;
  const walkSpeed = Math.max(1, (h.stats.moveSpeed || 325) / 10);
  const aaInterval = Math.round(1000 / (h.stats.attacksPerThousandTicks || 700));
  const yieldToCarry = order.role === 'support' && !order.crash && !order.defense &&
    ctx.allies.some(a => a.hp > 0 && a.seatId[1] !== '5' && dist(a.position, h.position) <= 1250);

  let lastHit;
  let lastHitUrgency = Infinity;
  let prep;
  let prepScore = Infinity;
  let prepImminent = false;
  let wave;
  let nearWave;
  let nearest = Infinity;

  for (const m of order.wave) {
    if (m.hp <= 0) continue;
    if (order.tower && !order.cover && dist(m.position, order.tower.position) <= 980) continue;
    const d = dist(h.position, m.position);
    if (d < nearest) {
      nearWave = m;
      nearest = d;
    }
    if (yieldToCarry) continue;

    const hit = ctx.math.estimateDamage('AA', m.id);
    const rate = (m.incomingTowerDamagePerTick || 0) + (m.incomingMinionDamagePerTick || 0);
    const inRange = d <= range + 27;
    if (inRange && (!wave || m.hp < wave.hp)) wave = m;

    const walkDist = Math.max(0, d - (range + 27));
    const walkTicks = Math.ceil(walkDist / walkSpeed);
    const readyTicks = Math.max(walkTicks, h.attackCooldownTicks || 0);
    const shotDist = Math.max(0, Math.min(d, range + 27) - 27);
    const travel = range >= 400 ? Math.max(1, Math.ceil(shotDist / 105)) : 1;
    const windup = 3;
    const impact = readyTicks + windup + travel;
    const projected = m.hp - rate * impact;

    if (inRange && !h.attackCooldownTicks) {
      const projectedNow = m.hp - rate * (windup + travel);
      if (projectedNow > -rate && projectedNow <= hit) {
        const urgency = Math.max(0, projectedNow) - (m.kind === 'siege' ? hit * 0.6 : 0);
        if (urgency < lastHitUrgency) {
          lastHit = m;
          lastHitUrgency = urgency;
        }
      }
    }

    if (projected > 0 && d <= 1600) {
      const closing = rate > 0 ? m.hp / rate : 200 + (m.hp / Math.max(1, hit)) * 10;
      const siegeBonus = m.kind === 'siege' ? 8 : 0;
      const windowOpen = projected <= hit;
      const score = closing - siegeBonus - (windowOpen ? 25 : 0);
      if (score < prepScore) {
        prep = m;
        prepScore = score;
        prepImminent = windowOpen || (rate > 0 && m.hp - rate * (walkTicks + aaInterval + 14) <= hit);
      }
    }
  }

  const approachPos = prep ? getApproachPos(ctx, order, prep, range) : undefined;
  return { lastHit, prep, approachPos, prepImminent, wave, nearWave };
}

function safeToRecall(ctx, order) {
  const h = ctx.self;
  const dist = order.dist;
  return !order.threatened &&
    !(order.tower && (order.tower.aggroTargetId === h.id ||
      (!order.cover && dist(h.position, order.tower.position) <= 850))) &&
    !ctx.sense.minions.some(m => m.hp && m.side !== order.side && m.targetId === h.id) &&
    !ctx.sense.monsters.some(m => m.hp > 0 && m.hp < m.maxHp && dist(h.position, m.position) <= 650) &&
    !Object.values(ctx.sense.lastSeenEnemies).some(
      e => e.elapsedTicks < 60 && dist(h.position, e.position) <= 900
    );
}

function findEscapeLanding(ctx, order, target, enemy, maxDist) {
  const here = ctx.self.position;
  const dist = order.dist;
  const ref = target || order.retreat || order.fountain;
  const refDist = dist(here, ref);
  let dx = ref.x - here.x;
  let dy = ref.y - here.y;
  if (Math.hypot(dx, dy) < 10 && enemy) {
    dx = here.x - enemy.position.x;
    dy = here.y - enemy.position.y;
  }
  const baseAngle = Math.atan2(dy, dx);
  const angles = [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05];
  const radii = [maxDist, Math.round(maxDist * 0.85), Math.round(maxDist * 0.7), Math.round(maxDist * 0.55)];
  const enemyTurrets = ctx.sense.structures.filter(
    s => s.kind === 'turret' && s.hp > 0 && s.side !== order.side
  );
  let currentTurret;
  let currentTurretDist = Infinity;
  for (const t of enemyTurrets) {
    const td = dist(t.position, here);
    if (td <= 860 && td < currentTurretDist) {
      currentTurret = t;
      currentTurretDist = td;
    }
  }

  let bestSafe;
  let bestSafeScore = -Infinity;
  let bestOutOfTurret;
  let bestOutScore = -Infinity;
  let bestTurretProgress;
  let bestTurretScore = -Infinity;

  for (const r of radii) {
    if (r < 120) continue;
    for (const angleOffset of angles) {
      const a = baseAngle + angleOffset;
      const p = {
        x: clampCoord(here.x + Math.cos(a) * r),
        y: clampCoord(here.y + Math.sin(a) * r)
      };
      if (!ctx.nav.isWalkable(p)) continue;
      const inAnyTurret = enemyTurrets.some(t => dist(t.position, p) <= 860);
      let minEnemyDist = Infinity;
      for (const e of order.enemies) {
        const ed = dist(p, e.position);
        if (ed < minEnemyDist) minEnemyDist = ed;
      }
      const progress = refDist - dist(p, ref);
      const enemyOk = !enemy || dist(p, enemy.position) > dist(here, enemy.position) + 50;

      if (!inAnyTurret) {
        const score = (minEnemyDist === Infinity ? 1000 : minEnemyDist) + progress * 0.5 - Math.abs(angleOffset) * 80;
        if (enemyOk && score > bestSafeScore) {
          bestSafeScore = score;
          bestSafe = p;
        } else if (currentTurret && (refDist <= 80 || progress > 0) && score > bestOutScore) {
          bestOutScore = score;
          bestOutOfTurret = p;
        }
        continue;
      }

      if (!currentTurret) continue;
      if (enemyTurrets.some(t => t !== currentTurret && dist(t.position, p) <= 860)) continue;
      const turretGain = dist(p, currentTurret.position) - currentTurretDist;
      if (turretGain < Math.max(120, r * 0.45)) continue;
      if (refDist > 80 && progress <= 0) continue;
      const tScore = turretGain * 1.2 + progress * 0.6 +
        (minEnemyDist === Infinity ? 1000 : minEnemyDist) * 0.5 - Math.abs(angleOffset) * 80;
      if (tScore > bestTurretScore) {
        bestTurretScore = tScore;
        bestTurretProgress = p;
      }
    }
    if (bestSafe) return bestSafe;
  }
  return bestOutOfTurret || bestTurretProgress;
}

function fallBack(ctx, order, low, lockRetreat = true, opts = {}) {
  if (order.holdWave) order.laneDisengage = true;
  const exit = order.escapeTower?.(true);
  if (exit) return exit;
  const h = ctx.self;
  const here = h.position;
  const dist = order.dist;
  const towerThreat = Boolean(opts.underTower || (order.tower && !order.dive &&
    (!order.cover || order.tower.aggroTargetId === h.id) &&
    (dist(here, order.tower.position) < 980 || order.tower.aggroTargetId === h.id)));
  const towerActive = Boolean(towerThreat && order.tower &&
    (order.tower.aggroTargetId === h.id || dist(here, order.tower.position) <= 820));
  const target = opts.target || (order.retreat && (!low || dist(here, order.retreat) > 240) ? order.retreat : order.fountain);
  const action = { move: { mode: 'path_to', target }, intentTag: opts.intentTag || (low ? '脱战补给' : '等待队友') };
  order.hold = true;
  if (lockRetreat) order.retreatLocked = true;
  if (low && safeToRecall(ctx, order)) {
    return { move: { mode: 'recall' }, intentTag: '重整补给' };
  }
  const enemy = order.enemies.find(e => dist(here, e.position) <= 700);
  const threatened = Boolean(order.threatened || towerActive);
  if (!low && (!lockRetreat || !threatened)) return action;

  const urgentSummoner = Boolean(low || towerActive ||
    h.hp + h.shield < h.maxHp * 0.45 ||
    (enemy && dist(here, enemy.position) <= 550 && h.hp + h.shield < h.maxHp * 0.58));
  const active = h.inventory.find(
    i => i && !i.cooldownTicks && ['locket', 'gargoyle_plate', 'redemption', 'ghostblade'].includes(i.itemId)
  );
  if (active && (urgentSummoner || enemy || towerActive)) {
    action.cast = { slot: 'ITEM_ACTIVE', targetUnitId: active.itemId, targetPos: here };
  } else if (urgentSummoner && (enemy || order.threatened || towerActive)) {
    const orderList = towerActive
      ? ['flash', 'barrier', 'heal', 'exhaust']
      : ['barrier', 'heal', 'exhaust', 'flash'];
    for (const wanted of orderList) {
      const spell = h.summoners.findIndex(s => !s.cooldownTicks && s.spell === wanted);
      if (spell < 0) continue;
      const slot = spell ? 'SUMMONER_2' : 'SUMMONER_1';
      if (wanted === 'flash') {
        const landing = findEscapeLanding(ctx, order, target, enemy, 400);
        if (landing) {
          action.cast = { slot, targetPos: landing };
          break;
        }
      } else if (wanted === 'exhaust') {
        if (enemy) {
          action.cast = { slot, targetUnitId: enemy.id };
          break;
        }
      } else {
        action.cast = { slot, targetPos: here };
        break;
      }
    }
  }
  if (!action.cast && threatened) {
    for (const slot of ['E', 'W', 'Q']) {
      const skill = ctx.myHeroSpec[slot];
      const state = h.skills[slot];
      const p = skill.primitives[0];
      const needsResource = !h.resourceType || ['mana','energy','ammo'].includes(h.resourceType);
      const available = h.resourceType === 'ammo' ? h.mana : h.resource ?? h.mana;
      if (!state.rank || state.cooldownTicks ||
        (needsResource && available < (skill.manaCostByRank[state.rank - 1] || 0))) {
        continue;
      }
      if (p.id === 'P07' || p.id === 'P14') {
        const dashDist = Math.min(400, p.dashDistance || p.range || 350);
        const landing = findEscapeLanding(ctx, order, target, enemy, dashDist);
        if (landing) {
          action.cast = { slot, targetPos: landing };
          break;
        }
      }
      if (enemy && p.control && dist(here, enemy.position) <= p.range) {
        action.cast = { slot, targetPos: enemy.position, targetUnitId: enemy.id };
        break;
      }
    }
  }
  return action;
}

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
  const action = { move: { mode: 'path_to', target: order.anchor }, intentTag: '推线' };

  if (!h.hp) {
    order.hold = true;
    return {};
  }
  if (ctx.tick - sampledTick >= 20 || h.hp > sampledHp + h.maxHp * 0.10) {
    sampledHp = h.hp;
    sampledTick = ctx.tick;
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
        return {
          move: { mode: 'stop' },
          cast: { slot: smite ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: secure.id },
          intentTag: '惩戒斩杀'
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
    const underFire = ctx.sense.activeSkillshots.some(
      s => s.side !== order.side && s.ticksToImpact < 12 &&
        dist(here, s.geometry.shape === 'circle' ? s.geometry.center : s.position) <= (s.geometry.radius || 0) + 250
    );
    const op = !underFire && recordOrder(purchase(ctx, order));
    if (op) {
      order.hold = true;
      action.shopOp = op;
      action.move = { mode: 'stop' };
      return action;
    }
    const needsMana = (!h.resourceType || h.resourceType === 'mana' || h.resourceType === 'energy') &&
      h.mana < h.maxMana * 0.55;
    if (h.hp < h.maxHp * 0.85 || (needsMana && !order.threatened)) {
      order.hold = true;
      action.move = { mode: 'stop' };
      return action;
    }
    const front = order.front;
    const tpTarget = (front && front.hp > front.maxHp * 0.6 && dist(here, front.position) > 4200 && front) ||
      (order.wave.length > 0 && ctx.sense.structures.find(
        s => s.side === order.side && s.kind === 'turret' && s.hp > 0 && s.lane === order.lane &&
          dist(here, s.position) > 4200
      ));
    if (!op && !order.defense && ctx.tick >= 2400 && tpTarget) {
      const tp = h.summoners.findIndex(s => s.spell === 'teleport' && !s.cooldownTicks);
      if (tp >= 0) {
        action.cast = { slot: tp ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: tpTarget.id };
        return action;
      }
    }
  }

  const distanceToFocus = focus ? dist(here, focus.position) : Infinity;
  const supported = focus && ctx.allies.some(
    a => a.hp > a.maxHp * 0.5 && dist(a.position, focus.position) <= a.stats.attackRange + 250
  );
  const evenNumbers = order.alliesNear >= order.enemiesNear;
  const disengageRatio = evenNumbers
    ? (range >= 350 ? 0.22 : 0.18)
    : (range >= 350 ? 0.26 : 0.22);
  const exposureCap = evenNumbers ? 0.04 : 0.10;
  const exposure = order.threatened ? Math.min(Math.max(0, sampledHp - h.hp), h.maxHp * exposureCap) : 0;

  if (h.hp >= h.maxHp * 0.38 || (evenNumbers && h.hp > h.maxHp * 0.30)) {
    resetting = false;
  }
  if (!order.atShop && !(evenNumbers && h.hp > h.maxHp * 0.30) &&
    (resetting || h.hp + h.shield - exposure < h.maxHp * disengageRatio)) {
    resetting = true;
    return fallBack(ctx, order, true, true);
  }

  const outnumbered = (order.alliesNear === 1 && order.enemiesNear >= 2) ||
    order.enemiesNear >= order.alliesNear + 2 ||
    (order.enemiesNear > order.alliesNear && h.hp < h.maxHp * 0.68);
  const breakGate = order.baseOpen && structure?.tier === 'nexus' &&
    (structure.hp < structure.maxHp * 0.28 || (order.convert && order.alliesNear >= 3)) &&
    h.hp > h.maxHp * 0.58 && order.alliesNear >= Math.max(2, order.enemiesNear) &&
    dist(here, structure.position) <= 1300 &&
    order.defense?.targetId !== order.side + '-nexus';
  const tankSiege = order.siege && order.structureCover && h.hp > h.maxHp * 0.66 &&
    order.alliesNear >= Math.max(2, order.enemiesNear) && tower?.id === structure?.id;
  const avoidTower = Boolean(tower && !order.dive && !breakGate && !tankSiege &&
    (!order.cover || tower.aggroTargetId === h.id));

  if ((!order.defense && outnumbered) ||
    (order.defense && order.alliesNear === 1 && order.enemiesNear >= 3 && h.hp < h.maxHp * 0.55 && dist(here, order.fountain) > 1200)) {
    return fallBack(ctx, order, false, true);
  }

  const laneAction = order.laneAction?.();
  if (laneAction) return laneAction;
  if (avoidTower) {
    action.move = { mode: 'path_to', target: order.front?.position || order.staging };
  }

  if (order.defense && !breakGate && dist(here, order.fountain) > 4800 && !order.threatened) {
    order.hold = true;
    return {
      move: safeToRecall(ctx, order) ? { mode: 'recall' } : { mode: 'path_to', target: order.fountain },
      intentTag: '回防高地'
    };
  }

  const canRally = request && order.canRally(request);
  const contractTarget = request?.targetId && order.enemies.find(e => e.id === request.targetId);
  const rallyEnemy = contractTarget || focus;
  const maxSkillRange = rallyEnemy ? Math.max(
    range + 43,
    ...['Q', 'W', 'E', 'R'].flatMap(slot => {
      const s = h.skills[slot];
      const spec = ctx.myHeroSpec?.[slot];
      if (!s?.rank || s.cooldownTicks || !spec?.primitives) return [0];
      return spec.primitives.map(p => p.range || p.dashDistance || p.radius || 0);
    })
  ) : 0;
  const allyEngaged = rallyEnemy && ctx.allies.some(
    a => a.hp > 0 && dist(a.position, rallyEnemy.position) <= a.stats.attackRange + 350
  );
  const rallyFight = allyEngaged && dist(here, rallyEnemy.position) <= Math.min(1250, maxSkillRange);
  if (canRally && dist(here, request.rallyPos) > 650) {
    const rallyDist = dist(here, request.rallyPos);
    if (rallyDist >= 4200 && h.hp >= h.maxHp * 0.65 && safeToRecall(ctx, order)) {
      const tp = h.summoners.findIndex(s => s.spell === 'teleport' && !s.cooldownTicks);
      if (tp >= 0) {
        const anchor = ctx.sense.minions.find(
          m => m.side === order.side && m.hp > 80 && dist(m.position, request.rallyPos) <= 1800 &&
            dist(here, m.position) >= 2800
        ) || ctx.sense.structures.find(
          s => s.side === order.side && s.kind === 'turret' && s.hp > 0 &&
            dist(s.position, request.rallyPos) <= 2000 && dist(here, s.position) >= 2800
        );
        if (anchor) {
          order.hold = true;
          return {
            move: { mode: 'stop' },
            cast: { slot: tp ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: anchor.id },
            intentTag: '传送支援'
          };
        }
      }
    }
    if (!rallyFight) order.hold = true;
    return { move: { mode: 'path_to', target: request.rallyPos }, intentTag: '集合支援' };
  }

  const canBuy = !fullyBuilt && h.gold >= Math.max(order.lanePhase ? 1300 : 0, Math.min(1600, Math.max(850, nextCombine))) &&
    (h.inventory.includes(null) || purchase(ctx, order));
  const homeUpgrade = (!order.lanePhase || canBuy) && !fullyBuilt && h.gold >= 1200 && dist(here, order.fountain) <= 3200 &&
    h.inventory.filter(slot => !slot).length >= 2;
  const needsItems = ctx.tick >= 36000 && canBuy && h.inventory.filter(Boolean).length <= 4 &&
    (!structure || dist(here, structure.position) > 1800 ||
      (structure.kind === 'turret' && !order.structureCover));
  const activeLaneWave = order.wave.some(
    m => m.hp > 0 && dist(here, m.position) <= 1650 &&
      !(tower && !order.cover && dist(m.position, tower.position) <= 980)
  );
  const takingTower = structure && order.structureCover && dist(here, structure.position) <= 1800;
  const waveGap = !activeLaneWave || (order.crash && !order.enemyWaveCount && !takingTower);
  const wantsRecall = homeUpgrade ||
    (((!order.convert && !takingTower) || needsItems) && (h.hp < h.maxHp*(order.lanePhase ? 0.36 : 0.38) || canBuy));
  if (!order.atShop && !order.threatened && !order.defense && !request &&
    !takingTower && (!order.siege || (needsItems && !order.convert)) && wantsRecall && !(order.lanePhase && order.waveToCollect && h.hp>=h.maxHp*0.60) &&
    (waveGap || homeUpgrade || h.hp < h.maxHp * 0.28) &&
    !(order.epic && camp && camp.hp > 0 && dist(here, camp.position) < 1100)) {
    return fallBack(ctx, order, true, false);
  }

  const contest = focus && order.epic && camp && camp.hp > 0 &&
    dist(here, camp.position) <= 1600 && dist(camp.position, focus.position) <= 1300;
  const laning = ctx.tick < 14400 && !order.defense && !order.epic;
  const manageWave = ctx.tick < 16800 && !order.defense && !camp && order.role !== 'jungle';
  if (manageWave && order.minionAggro >= 3) {
    return fallBack(ctx, order, false, false);
  }

  const execute = focus && (focus.hp < focus.maxHp * 0.40 || focus.hp <= h.stats.attackDamage * 3) &&
    order.alliesNear >= order.enemiesNear && (supported || distanceToFocus <= range + 320);
  const pressure = manageWave && !order.freeze && !order.crash && focus && order.clash &&
    dist(here, order.clash) <= 950 && dist(focus.position, order.clash) <= 750 &&
    order.alliesNear >= order.enemiesNear &&
    (order.waveAdvantage >= 2 || (order.ownWaveCount > 0 && order.spikeLead) || order.strongSide);
  const contractTrade = (request?.intent === 'GANK' || request?.intent === 'DIVE_TOWER') &&
    (!request.targetId || request.targetId === focus?.id);
  const inReach = distanceToFocus <= range + 110;
  const teamfight = !laning && supported && order.alliesNear >= order.enemiesNear &&
    (inReach || order.alliesNear > order.enemiesNear || ctx.allies.some(
      a => a.hp > 0 && a.attackCooldownTicks > 0 &&
        dist(a.position, focus.position) <= a.stats.attackRange + 100
    ));
  const atContract = request && focus &&
    (contractTrade || (supported && dist(focus.position, request.rallyPos) <= 650));
  const waveDanger = laning && focus &&
    order.wave.filter(m => dist(m.position, focus.position) <= 800).length >= 3;
  const finish = focus && focus.hp < focus.maxHp * 0.50 && (supported || (inReach && !waveDanger));
  const commit = focus && (order.contestedPit || teamfight || contest || atContract ||
    (order.siege && inReach) || finish || execute);
  const healthLead = focus && h.hp / h.maxHp > focus.hp / focus.maxHp + 0.30;
  const isolatedPoke = !commit && !healthLead && waveDanger &&
    order.alliesNear === 1 && order.enemiesNear === 1;
  if (!pressure && isolatedPoke && ctx.tick < tradeUntil && distanceToFocus < range + 220) {
    return fallBack(ctx, order, false, false);
  }

  const waveInContact = order.front && dist(order.front.position, here) <= 900 &&
    dist(order.front.position, focus?.position || here) <= 850;
  const farmingEnemy = focus && (focus.observedCasts.some(c => c.slot === 'AA') ||
    (order.front && order.front.hp < order.front.maxHp * 0.45));
  const neutralTrade = laning && waveInContact && farmingEnemy &&
    distanceToFocus <= range + 75 && (!waveDanger || isolatedPoke);
  const trade = !order.avoidTrade && focus && (pressure || commit || (healthLead && !waveDanger && inReach) || neutralTrade);
  order.waveDanger = Boolean(waveDanger);
  order.commit = Boolean(commit);
  order.wantTrade = Boolean(trade);
  const farmLane = !camp && (laning || manageWave || !commit);
  const minions = farmLane ? farm(ctx, order) : {};

  if (manageWave && !commit && !order.convert && (order.freeze || (order.slowPush && !trade)) && minions.prep) {
    order.hold = true;
    if (minions.lastHit && !h.attackCooldownTicks) {
      return {
        move: { mode: 'stop' },
        cast: { slot: 'AA', targetUnitId: minions.lastHit.id },
        intentTag: '补刀'
      };
    }
    const movePos = minions.approachPos || minions.prep.position;
    const inPos = dist(here, movePos) <= 45 && dist(here, minions.prep.position) <= range + 27;
    return {
      move: inPos ? { mode: 'stop' } : { mode: 'path_to', target: movePos },
      intentTag: order.freeze ? '塔前控线' : '囤积兵线'
    };
  }

  let target;
  let label;
  const canSiege = structure && (order.siege || order.convert) &&
    (structure.kind !== 'turret' || order.structureCover || breakGate) &&
    dist(here, structure.position) <= 1800;
  const escortedBreach = canSiege && h.hp > h.maxHp * 0.50 && order.alliesNear >= order.enemiesNear &&
    order.structureCover;
  const finishStructure = canSiege && (
    escortedBreach || order.convert || !focus ||
    distanceToFocus > range + 180 || structure.hp < structure.maxHp * 0.35
  );

  if (order.defense && !breakGate) {
    target = focus && dist(focus.position, order.fountain) < 3200 ? focus : order.defense;
    label = '守卫高地';
  } else if (structure?.kind === 'nexus' && (order.siege || order.convert)) {
    target = structure;
    label = '终结对局';
  } else if ((order.contestedPit || contest) && focus) {
    target = focus;
    label = '集火英雄';
  } else if (finishStructure && (breakGate || order.convert || !(order.rotateForPit && order.epic))) {
    target = structure;
    label = '集中拆建筑';
  } else if (camp && order.epic && camp.hp > 0 && dist(here, camp.position) <= 1600) {
    target = camp;
    label = '争夺史诗资源';
  } else if (manageWave && order.crash && !commit && (minions.nearWave || (structure && order.structureCover))) {
    target = minions.lastHit || minions.wave || minions.nearWave || structure;
    label = target === structure ? '压制塔皮' : target === minions.lastHit ? '补刀' : '推兵进塔';
  } else if (trade && (commit || (!minions.lastHit && !(laning && minions.prep && minions.prepImminent)))) {
    target = focus;
    label = '集火英雄';
  } else if (order.reinforce && !order.epic &&
    (!laning || order.wave.filter(m => dist(m.position, order.reinforce.position) <= 800).length < 3)) {
    target = order.reinforce;
    label = '支援交战队友';
  } else if (camp) {
    target = camp;
    label = order.epic ? '争夺史诗资源' : '清野';
  } else if (minions.lastHit) {
    target = minions.lastHit;
    label = '补刀';
  } else if (minions.prep && minions.prepImminent && !commit) {
    const movePos = minions.approachPos || minions.prep.position;
    const inPos = dist(here, movePos) <= 45 && dist(here, minions.prep.position) <= range + 27;
    order.hold = true;
    action.move = inPos ? { mode: 'stop' } : { mode: 'path_to', target: movePos };
    action.intentTag = '走位补刀';
    return action;
  } else if (trade) {
    target = focus;
    label = '对线换血';
  } else if (structure && (structure.kind !== 'turret' || order.structureCover) &&
    (order.siege || dist(here, structure.position) <= range + 100)) {
    target = structure;
    label = '拆建筑';
  } else if (minions.wave || (minions.prep && (!laning || !order.front ||
    dist(order.front.position, minions.prep.position) <= 1050))) {
    target = minions.wave || minions.prep;
    label = '推线';
    if (target) {
      const rate = (target.incomingTowerDamagePerTick || 0) + (target.incomingMinionDamagePerTick || 0);
      const hit = ctx.math.estimateDamage('AA', target.id);
      const cd = Math.round(1000 / (h.stats.attacksPerThousandTicks || 700)) + 4;
      order.wait = rate > 0 && target.hp > hit && target.hp <= hit + rate * cd;
    }
  } else if (structure && (order.structureCover || structure.kind !== 'turret')) {
    target = structure;
    label = '推进';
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
    const weave = target === focus && range >= 400 && h.attackCooldownTicks > 0 && !h.attackWindupTicks;
    const melee = weave && order.enemies.find(e => e.attackRange < 400 && dist(here, e.position) < range - 35);
    if (melee) {
      action.move = { mode: 'step_dir', dir: { x: here.x - melee.position.x, y: here.y - melee.position.y } };
    } else if (weave && target.hp < target.maxHp * 0.38 && d >= range - 80 &&
      (target.position.x - here.x) * target.velocity.x +
      (target.position.y - here.y) * target.velocity.y > 0) {
      action.move = { mode: 'path_to', target: target.position };
    } else if (canAttack && (target !== focus || d <= range + 35 || action.cast)) {
      if (!action.cast && !h.attackWindupTicks && target !== focus && target !== structure &&
        minions.prep && minions.approachPos && dist(here, minions.prep.position) > range + 27) {
        action.move = { mode: 'path_to', target: minions.approachPos };
      } else {
        action.move = { mode: 'stop' };
      }
    } else {
      const moveTarget = target === minions.prep && minions.approachPos ? minions.approachPos : target.position;
      action.move = { mode: 'path_to', target: moveTarget };
    }
  } else if (canRally) {
    action.move = { mode: 'path_to', target: request.rallyPos };
  } else if (minions.approachPos && !commit) {
    const inPos = dist(here, minions.approachPos) <= 45 && dist(here, minions.prep.position) <= range + 27;
    action.move = inPos ? { mode: 'stop' } : { mode: 'path_to', target: minions.approachPos };
    action.intentTag = '走位补刀';
  } else if (laning || (!structure && !order.pushLane)) {
    action.move = { mode: 'path_to', target: order.front?.position || order.staging };
  }

  order.guardMove?.(action);
  return action;
};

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
  tradeUntil = 0;
  sampledHp = 0;
  sampledTick = -20;
  appliedCounter = undefined;
  jungle.reset?.();
};
