// Recall safety, active-channel dodge, fountain shelter/regen, Teleport return, and disengagement.
const walkTo = target => ({ mode: 'path_to', target });
const stopMove = () => ({ mode: 'stop' });
const { max, min, hypot } = Math;
const threatens = require('./teamfight').threatens;
const shop = require('./shop');
const state = { resetting: false, regroupUntil: 0, leavingShop: false, spacingTarget: undefined };
let recallAttempt = -2, retryRecallAt = 0, lastShopExitTick = -999;
function safeToRecall(ctx, o) {
  const { self: h, sense, tick } = ctx, pos = h.position, gapTo = m => o.dist(pos, m.position);
  const left = h.recallTicksRemaining;
  if (!left && (tick < retryRecallAt || o.threatened || o.knownTurrets?.some(t => gapTo(t) <= 870))) return false;
  if (o.tower && (o.tower.aggroTargetId === h.id || !o.cover && gapTo(o.tower) <= 850)) return false;
  function canInterrupt(e) {
    if (!e.hp) return false;
    const gap = gapTo(e), v = e.velocity;
    if (left) return gap < 750 && (left > 12 || gap <= (e.attackRange || 450) + 43 + hypot(v.x, v.y) * left);
    const closing = -((e.position.x - pos.x) * v.x + (e.position.y - pos.y) * v.y) / max(1, gap);
    return gap <= 1350 || closing > 0 && gap <= min(2400, (e.attackRange || 450) + closing * 90);
  }
  if (sense.activeSkillshots.some(s => threatens(s, o.side, pos, min(left || 12, 12))) || sense.visibleEnemies.some(canInterrupt)) return false;
  if (left) return left <= 2 || !sense.minions.some(m => m.hp && m.side !== o.side && m.targetId === h.id && gapTo(m) <= 650 && h.shield < (m.kind === 'siege' || m.kind === 'super' ? 40 : 20));
  return !sense.companions?.some(p => p.side !== o.side && p.kind === 'pet' && gapTo(p) <= 650) &&
    !sense.minions.some(m => m.hp && m.side !== o.side && (m.targetId === h.id && gapTo(m) <= 650 || !m.targetId && gapTo(m) <= 550)) &&
    !sense.monsters.some(m => m.hp > 0 && m.hp < m.maxHp && gapTo(m) <= (m.kind === 'baron' ? 955 : 650)) &&
    !Object.values(sense.lastSeenEnemies).some(e => e.elapsedTicks < 60 && gapTo(e) <= 900);
}
function fallBack(ctx, order, low) {
  if (order.holdWave) order.laneDisengage = true;
  const exit = order.escapeTower?.(true);
  if (exit) return exit;
  const h = ctx.self, here = h.position, dist = order.dist;
  const target = order.retreat && (!low || dist(here, order.fountain) > dist(order.retreat, order.fountain) + 120 && dist(here, order.retreat) > 240) ? order.retreat : order.fountain;
  const action = { move: { mode: 'path_to', target }, intentTag: low ? '脱战补给' : '等待队友' };
  order.hold = true;
  if (!low) {
    if (!state.spacingTarget && !state.regroupUntil) state.regroupUntil = ctx.tick + (order.lanePhase && order.role !== 'support' ? 48 : 100);
    if (dist(here, target) <= 100 || order.enemies.length && order.enemies.every(e =>
        dist(here, e.position) > max(850, (e.attackRange || 550) + 300)) && !order.minionAggro) {
      action.move = stopMove();
      if (!h.attackCooldownTicks && !h.attackWindupTicks && h.hp >= h.maxHp * 0.32) {
        const ownTower = ctx.sense.structures.some(u => u.side === order.side && u.kind === 'turret' && u.hp > 0 && dist(here, u.position) <= 450);
        const creep = (order.wave || []).reduce((best, m) => m.hp > 0 && dist(here, m.position) <= h.stats.attackRange + 27 &&
          (!best || m.hp < best.hp) ? m : best, undefined);
        const invader = !creep && ownTower && order.enemies.find(e => e.hp > 0 && dist(here, e.position) <= h.stats.attackRange + 43 && !order.protectedFoe?.(e));
        const pick = creep || invader;
        if (pick) action.cast = { slot: 'AA', targetUnitId: pick.id };
      }
    }
    return action;
  }
  const enemy = order.enemies.find(e => dist(here, e.position) <= 650);
  if (safeToRecall(ctx, order)) return { move: { mode: 'recall' }, intentTag: '重整补给' };
  const active = h.inventory.find(i => i && !i.cooldownTicks &&
    ['locket', 'gargoyle_plate', 'redemption', 'ghostblade'].includes(i.itemId));
  if (active) action.cast = { slot: 'ITEM_ACTIVE', targetUnitId: active.itemId, targetPos: here };
  else if (enemy) {
    const ghost = h.lolRules ? h.summoners.findIndex(s => s.spell === 'ghost' && !s.cooldownTicks) : -1;
    if (ghost >= 0) action.instantCast = { slot: ghost ? 'SUMMONER_2' : 'SUMMONER_1' };
    const spell = h.summoners.findIndex(s => !s.cooldownTicks && ['exhaust', 'flash'].includes(s.spell));
    if (!action.instantCast && spell >= 0) action.cast = h.summoners[spell].spell === 'flash' ?
      { slot: spell ? 'SUMMONER_2' : 'SUMMONER_1', targetPos: target } :
      { slot: spell ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: enemy.id };
  }
  if (!action.cast && order.threatened) {
    for (const slot of ['E', 'W', 'Q']) {
      const skill = ctx.myHeroSpec[slot], skillState = h.skills[slot], p = skill.primitives[0];
      const cost = skill.manaCostByRank[skillState.rank - 1] || 0;
      if (!skillState.rank || skillState.cooldownTicks ||
          (h.resourceType === 'ammo' ? h.mana < cost : (!h.resourceType || h.resourceType === 'mana' || h.resourceType === 'energy') && (h.resource ?? h.mana) < cost)) continue;
      if (slot === 'E' && h.championId === 'akshan' && !(skillState.recastUntil > ctx.tick)) continue;
      if (p.id === 'P07' || p.id === 'P14') { action.cast = { slot, targetPos: target }; break; }
      if (enemy && p.control && dist(here, enemy.position) <= p.range) { action.cast = { slot, targetPos: enemy.position, targetUnitId: enemy.id }; break; }
    }
  }
  return action;
}
function fountainShelter(ctx, order) {
  const here = ctx.self.position, { x, y } = order.fountain, r = Math.floor(order.shopRadius * 0.85);
  const safe = p => !ctx.sense.activeSkillshots.some(s => threatens(s, order.side, p, 12));
  const safeStep = p => {
    if (!safe(p) || !ctx.nav.isWalkable(p)) return false;
    const leg = ctx.nav.findPath(here, p)[0] || p, gap = order.dist(here, leg);
    const step = gap ? Math.min(1, ctx.self.stats.moveSpeed / 10 / gap) : 0;
    return !safe(here) || safe({ x: here.x + (leg.x - here.x) * step, y: here.y + (leg.y - here.y) * step });
  };
  if (!order.atShop && safeStep(order.fountain)) return order.fountain;
  const places = [order.fountain, { x: x - r, y }, { x: x + r, y }, { x, y: y - r }, { x, y: y + r }];
  if (order.atShop) places.unshift(here);
  const shelter = places.filter(safeStep).sort((a, b) => order.dist(here, a) - order.dist(here, b))[0];
  if (shelter || order.atShop) return shelter;
  if (safe(here)) return here;
  // The entire healing zone is exposed. Find a reachable refuge on this side of the rim.
  const refuge = places.slice(1).map(p => ({ x: here.x + (p.x - x) * 3, y: here.y + (p.y - y) * 3 }));
  return refuge.filter(safeStep).sort((a, b) => order.dist(a, order.fountain) - order.dist(b, order.fountain))[0];
}
function needsFountainRegen(h, order, ctx) {
  const lowMana = (!h.resourceType || h.resourceType === 'mana' || h.resourceType === 'energy') && h.mana < h.maxMana * 0.50;
  // P0 doorBounces=43：内圈阈值统一 82%/50%，不再随 leavingShop 降到 70% 形成三套门槛。
  if (order.atShop) return h.hp < h.maxHp * 0.82 || lowMana && !order.threatened;
  if (state.leavingShop) return h.hp < h.maxHp * 0.30 || lowMana && h.mana < h.maxMana * 0.20 && !order.threatened;
  if (lowMana && h.mana > 0 && !order.atShop && order.defense && h.hp >= h.maxHp * 0.85) {
    const rotation = ['Q', 'W', 'E', 'R'].reduce((sum, k) => sum + (ctx.myHeroSpec[k].manaCostByRank[h.skills[k].rank - 1] || 0), 0);
    if (h.mana >= rotation) return false;
  }
  // 已在补给路上时单调推进到内圈，杜绝 140/560 边界反复折返。
  if (order.returningToShop || state.resetting) return true;
  return order.threatened ? h.hp < h.maxHp * 0.30 : h.hp < h.maxHp * 0.30 || lowMana && h.mana < h.maxMana * 0.20;
}
function maintainChannel(ctx, order) {
  const h = ctx.self;
  if (h.recallTicksRemaining > 0) recallAttempt = ctx.tick;
  else if ((recallAttempt === ctx.tick - 1 || order.lastRecallRequest === ctx.tick - 1) && !order.atShop && h.hp) {
    // P0：前14分钟非残血被打断后不再立刻续读，避免资源前回城乒乓。
    // P0 doorBounces=20：被打断后禁止 40tick 快速续读，25% 血以上一律长冷却。
    retryRecallAt = ctx.tick + (h.hp >= h.maxHp * 0.25 ? (ctx.tick < 16800 ? 300 : 160) : 100);
    if (h.hp >= h.maxHp * 0.50) state.resetting = false;
  }
  if (h.recallTicksRemaining && safeToRecall(ctx, order)) {
    order.hold = true;
    return {};
  }
}
function handleInterruptedOrFountain(ctx, order, openingItem) {
  const h = ctx.self, here = h.position, dist = order.dist;
  if (h.recallTicksRemaining > 0) {
    order.hold = true;
    const shot = ctx.sense.activeSkillshots.find(s => threatens(s, order.side, here, 12));
    if (shot) {
      const g = shot.geometry, v = shot.velocity.x || shot.velocity.y ? shot.velocity : g.direction;
      const center = g.center || g.origin || shot.position;
      const dir = g.shape === 'line' ? { x: -v.y, y: v.x } : { x: here.x - center.x, y: here.y - center.y };
      return { move: { mode: 'step_dir', dir: dir.x || dir.y ? dir : { x: 1, y: 0 } }, intentTag: '躲避技能' };
    }
    const back = order.retreat && dist(here, order.fountain) > dist(order.retreat, order.fountain) + 120 ? order.retreat : order.fountain;
    return { move: walkTo(back), intentTag: '脱战补给' };
  }
  // P0 doorBounces=43：140/560/640 边界统一，离泉 740 码且离店 120tick 后才清 leavingShop。
  if (!h.hp) state.leavingShop = false;
  else if (state.leavingShop) {
    if (order.nearFountain && !order.atShop && h.hp >= h.maxHp * 0.75) lastShopExitTick = ctx.tick;
    if (!order.nearFountain && dist(here, order.fountain) > order.shopRadius * 4 + 180 &&
        ctx.tick - lastShopExitTick >= 120) state.leavingShop = false;
  }
  if (h.lolRules && h.hp && order.nearFountain) {
    shop.observeShop(h);
    if (!order.atShop) {
      // P0：外圈只允许 needsFountainRegen 的重伤/空蓝回泉，钱多不再触发 140/560 边界折返。
      const needsSupplies = needsFountainRegen(h, order, ctx);
      const destination = needsSupplies && ctx.sense.activeSkillshots.length
        ? fountainShelter(ctx, order) : order.fountain;
      if (needsSupplies && destination) {
        order.returningToShop = true;
        return { move: { mode: 'path_to', target: destination }, intentTag: '泉水补给' };
      }
    }
  }
}
function handleAtShop(ctx, order, action, openingItem) {
  if (!order.atShop) return;
  const h = ctx.self, here = h.position, dist = order.dist, gapTo = unit => dist(here, unit.position);
  state.resetting = false;
  const underFire = ctx.sense.activeSkillshots.some(s => s.side !== order.side && s.ticksToImpact < 12 &&
    dist(here, s.geometry.shape === 'circle' ? s.geometry.center : s.position) <= (s.geometry.radius || 0) + 250);
  const recovering = needsFountainRegen(h, order, ctx);
  const op = !underFire && shop.recordOrder(h, shop.purchase(ctx, order, openingItem));
  if (op) {
    state.leavingShop = true;
    order.hold = true;
    order.returningToShop = true;
    action.shopOp = op;
    action.move = { mode: 'stop' };
    return action;
  }
  if (recovering && underFire) {
    const shelter = fountainShelter(ctx, order);
    if (shelter) {
      order.hold = order.returningToShop = true;
      action.move = shelter === here ? { mode: 'stop' } : { mode: 'path_to', target: shelter };
      return action;
    }
  }
  if (recovering && !underFire) {
    order.hold = true;
    order.returningToShop = true;
    action.move = { mode: 'stop' };
    return action;
  }
  if (!recovering) state.leavingShop = true;
  const tp = !op && !order.defense && ctx.tick >= 2400 ? h.summoners.findIndex(s => s.spell === 'teleport' && !s.cooldownTicks) : -1;
  if (tp >= 0) {
    const ownTurret = ctx.sense.structures
      .filter(u => u.side === order.side && u.kind === 'turret' && u.hp > 0 && u.lane === order.lane && gapTo(u) > 3500)
      .sort((a, b) => gapTo(b) - gapTo(a))[0];
    const front = order.front;
    const tpTarget = ctx.tick < 12000 ? ownTurret : (front && front.hp > front.maxHp * 0.75 && gapTo(front) > 4500 ? front : ownTurret);
    if (tpTarget) {
      action.cast = { slot: tp ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: tpTarget.id };
      return action;
    }
  }
}
// After a successful base defense, spend a shutdown near home before crossing the map.
// A team-wide siege buff can still be active while the next attack is a full lane away.
function postWaveRecall(ctx, order, camp, jungleSeat, stayForWave, hasLanePotion, pitRally) {
  const h = ctx.self, here = h.position, dist = order.dist, range = h.stats.attackRange;
  const { hp, maxHp } = h, gapTo = unit => dist(here, unit.position);
  const { lanePhase, wave, atShop, activePit, convert, defense, threatened, structure } = order;
  const healthy = lanePhase && hp >= maxHp * 0.65, crashed = order.waveCrashed && !order.waveToCollect;
  const budget = (low, high) => max(low, min(shop.state.nextCombine, high));
  const gold = h.gold, epicLive = order.epic && camp?.hp > 0 &&
    (order.activePit || order.contestedPit || camp.hp < camp.maxHp * 0.92 || gapTo(camp) <= 1400);
  // Jungle gold converts on the way to the next objective, not in a death recap (peak 1927g).
  // P0：资源前 45s 的消费回城不再被 gold>=1600 绕过，距坑 4500 内一律保护落位窗口。
  const pitNear = min(dist(here,{x:4250,y:12350}), dist(here,{x:11750,y:3650})) <= 4500;
  const spawnWindow = [2700,6000,9600,18000,24000].some(s => ctx.tick >= s-900 && ctx.tick <= s+300);
  const epicSpawnSoon = jungleSeat && (activePit || spawnWindow && pitNear);
  // P0：1600g 以上的安全空档必须把钱花掉，别再带着 1657g 阵亡。
  const highGoldRecall = jungleSeat && h.gold >= 1700 && !order.firstClear && !epicSpawnSoon &&
    (ctx.tick >= 8400 || h.gold >= 2200) && !activePit && !threatened && !defense && !epicLive &&
    (hp >= maxHp * 0.55 || h.gold >= 2500 && hp >= maxHp * 0.40) &&
    (!shop.state.fullyBuilt || h.level >= 9 && !(h.elixirTicksRemaining > 0)) &&
    ![2700,6000,9600,18000,24000].some(s => ctx.tick >= s-900 && ctx.tick < s+300);
  const jungleSpend = jungleSeat && !epicLive && !epicSpawnSoon && gold >= 1200 &&
    (hp < maxHp * 0.42 || h.inventory.includes(null) && hp < maxHp * 0.55 || shop.state.nextCombine <= gold);
  const threshold = jungleSeat ? (epicLive ? budget(1600, 2200) :
    ctx.tick < 8400 ? budget(1800, 2200) :
    hp < maxHp * 0.35 && !ctx.sense.monsters.some(m => m.hp > 0 && gapTo(m) <= 2500) ? budget(1200, 1600) : budget(1600, 2000)) :
    order.laneDuty && !crashed ? budget(2200, 2800) :
    healthy ? (crashed ? budget(1600, 1950) : budget(2400, 2800)) : budget(lanePhase ? 1450 : 1600, 2200);
  const slots = h.inventory.filter(Boolean).length;
  const canBuy = !state.leavingShop && !activePit && !shop.state.fullyBuilt && (gold >= threshold || jungleSpend || highGoldRecall) && (!stayForWave || highGoldRecall || gold >= 2200) &&
    !(jungleSeat && ctx.tick < 8400 && hp >= maxHp * 0.45 && gold < 1800) && (h.inventory.includes(null) || shop.purchase(ctx, order));
  const homeUpgrade = !state.leavingShop && (!lanePhase || canBuy) && !shop.state.fullyBuilt && gold >= 1200 && dist(here, order.fountain) <= 3200 && h.inventory.length - slots >= 2 && shop.purchase(ctx, order);
  const needsItems = ctx.tick >= 36000 && canBuy && slots <= 4 && (!structure || gapTo(structure) > 1800 || structure.kind === 'turret' && !order.structureCover);
  const waveNear = radius => wave.some(m => gapTo(m) <= radius);
  // No shopping trip while an epic is live nearby, or in the 60s run-up to a fixed spawn with a healthy jungler.
  const epicSoon = !highGoldRecall && (ctx.sense.monsters.some(m => m.hp > 0 &&
    ['baron','elemental_dragon','elder_dragon','herald','voidgrubs'].includes(m.kind) && gapTo(m) <= 2500) ||
    jungleSeat && hp >= maxHp * 0.6 && pitNear &&
    [2700,6000,9600,18000,24000].some(s => ctx.tick >= s-900 && ctx.tick < s-120));
  const bankBust = jungleSeat && gold >= 2200 && hp >= maxHp * 0.40 && !activePit && !threatened && !defense && safeToRecall(ctx, order);
  const ready = homeUpgrade || highGoldRecall || (!convert || needsItems) && (canBuy || !stayForWave && hp < maxHp * (order.laneDuty ? 0.28 : lanePhase ?
    hasLanePotion ? 0.20 : gold < 950 && waveNear(1650) ? 0.23 : 0.32 : 0.55));
  if (ready && !atShop && !activePit && (!epicSoon || bankBust) && !(order.clearingCamp && gold < 1200) && !(jungleSeat && order.reinforce && dist(here, order.reinforce.position) <= 1800 && hp < maxHp * 0.65 && !order.epic) && !pitRally && !threatened && !defense &&
      !(order.firstClear && hp >= maxHp * 0.45) && (!order.siege || needsItems || highGoldRecall) && !(order.epic && camp.hp > 0 && gapTo(camp) < 1100) &&
      !(hp >= maxHp * 0.55 && !highGoldRecall && !bankBust && (order.waveState === 'FAST_CRASH' && order.enemyWaveCount || !lanePhase && gold < max(1800, shop.state.nextCombine) && waveNear(1600))) &&
      !(hp >= maxHp * 0.30 && (order.collectLane && wave.length || lanePhase && (order.waveToCollect || waveNear(healthy ? 2400 : 1800))))) {
    const close = wave.filter(m => gapTo(m) <= range + 160);
    if (close.length && close.length <= 3 && hp >= maxHp * 0.4 && safeToRecall(ctx, order) &&
        close.every(m => m.hp <= ctx.math.estimateDamage('AA', m.id) * (m.kind === 'siege' ? 2.8 : 2.1))) {
      const m = order.target = close.reduce((a, b) => a.hp < b.hp ? a : b);
      const inRange = gapTo(m) <= range + 27;
      return { move: inRange ? stopMove() : walkTo(m.position), ...(!h.attackCooldownTicks && inRange && { cast: { slot: 'AA', targetUnitId: m.id } }), intentTag: '推线后回城' };
    }
    return fallBack(ctx, order, true);
  }
}
function reset() {
  recallAttempt = -2;
  retryRecallAt = 0;
  lastShopExitTick = -999;
  state.resetting = false;
  state.regroupUntil = 0;
  state.leavingShop = false;
  state.spacingTarget = undefined;
}
module.exports = {
  state,
  safeToRecall,
  fallBack,
  fountainShelter,
  needsFountainRegen,
  maintainChannel,
  handleInterruptedOrFountain,
  handleAtShop,
  postWaveRecall,
  reset,
};
