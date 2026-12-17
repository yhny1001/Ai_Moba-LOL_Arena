// Recall safety, active-channel dodge, fountain shelter/regen, Teleport return, and disengagement.
const walkTo = target => ({ mode: 'path_to', target });
const stopMove = () => ({ mode: 'stop' });
const { max, min, hypot } = Math;
const threatens = require('./teamfight').threatens;
const shop = require('./shop');
const state = { resetting: false, regroupUntil: 0, leavingShop: false, spacingTarget: undefined, lastTopRecallAt: 0 };
let recallAttempt = -2, retryRecallAt = 0;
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
    ['locket', 'gargoyle_plate', 'redemption', 'ghostblade', 'shurelyas_battlesong'].includes(i.itemId));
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
  const earlyTop = order.role === 'top' && ctx.tick < 16800;
  const manaFloor = earlyTop ? 0.25 : order.role === 'support' || order.role === 'jungle' ? 0.55 : 0.35;
  const hpFloor = earlyTop ? 0.70 : 0.85;
  const lowMana = (!h.resourceType || h.resourceType === 'mana' || h.resourceType === 'energy') && h.mana < h.maxMana * manaFloor;
  if (order.atShop) return h.hp < h.maxHp * hpFloor || lowMana && !order.threatened;
  if (state.leavingShop && h.hp >= h.maxHp * 0.55 && (!lowMana || h.mana > 0)) return false;
  if (lowMana && h.mana > 0 && !order.atShop && order.defense && h.hp >= h.maxHp * hpFloor) {
    const rotation = ['Q', 'W', 'E', 'R'].reduce((sum, k) => sum + (ctx.myHeroSpec[k].manaCostByRank[h.skills[k].rank - 1] || 0), 0);
    if (h.mana >= rotation) return false;
  }
  return order.threatened ? h.hp < h.maxHp * 0.35 : h.hp < h.maxHp * hpFloor || lowMana;
}
function maintainChannel(ctx, order) {
  const h = ctx.self;
  if (order.atShop || !h.hp) recallAttempt = -2;
  else if (h.recallTicksRemaining > 4) recallAttempt = ctx.tick;
  else if (h.recallTicksRemaining === 0 && (recallAttempt === ctx.tick - 1 || order.lastRecallRequest === ctx.tick - 1)) {
    retryRecallAt = ctx.tick + (ctx.tick < 16800 ? (h.hp >= h.maxHp * 0.25 ? 300 : 150) : 40);
    recallAttempt = -2;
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
  if (!h.hp || order.atShop || !order.nearFountain && dist(here, order.fountain) > 3400) state.leavingShop = false;
  if (h.lolRules && h.hp && order.nearFountain) {
    shop.observeShop(h);
    if (!order.atShop) {
      const pitCall = order.request?.intent === 'START_BARON' || order.request?.intent === 'CONTEST_DRAGON';
      const needsSupplies = needsFountainRegen(h, order, ctx) ||
        !state.leavingShop && !order.threatened && !order.defense && (h.gold >= 300 || !h.inventory.some(Boolean)) && !(pitCall && h.inventory.some(Boolean)) && shop.purchase(ctx, order, openingItem);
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
  state.leavingShop = true;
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
  const earlyTop = order.role === 'top' && ctx.tick < 12000;
  const nextBuy = earlyTop ? max(1800, min(shop.state.nextCombine, 2000))
    : max(lanePhase ? 1200 : 900, min(shop.state.nextCombine, lanePhase ? 1400 : 1300));
  const nearestEnemy = order.enemies.reduce((a, e) => !a || gapTo(e) < gapTo(a) ? e : a, undefined);
  const safeWindow = order.waveCrashed || !order.enemyWaveCount || !nearestEnemy || gapTo(nearestEnemy) > 1050;
  const gold = h.gold, threshold = order.laneDuty && !crashed ? budget(1300, 1500) :
    healthy ? max(earlyTop ? 1800 : 1300, nextBuy + 100) : max(earlyTop ? 1850 : 1500, nextBuy + 150);
  const slots = h.inventory.filter(Boolean).length;
  const waveNear = radius => wave.some(m => gapTo(m) <= radius);
  if (earlyTop && hp < maxHp * 0.14 && order.enemies.length && !atShop) return fallBack(ctx, order, false);
  const topPre14 = order.role === 'top' && ctx.tick < 16800;
  if (topPre14 && !order.waveCrashed && hp >= maxHp * 0.14) return;
  const earlyTopSafeEmergency = hp < maxHp * 0.14 && safeToRecall(ctx, order);
  if (topPre14 && !earlyTopSafeEmergency && state.lastTopRecallAt > 0 && ctx.tick - state.lastTopRecallAt < 240) return;
  const earlyTopGate = !topPre14 || order.waveCrashed || (!order.waveToCollect && !waveNear(1200));
  const emergencySpend = earlyTopGate && !state.leavingShop && !shop.state.fullyBuilt && ctx.tick >= 16800 && gold >= 1000 &&
    !threatened && !activePit && !defense && safeToRecall(ctx, order) &&
    (!waveNear(1000) || order.waveCrashed || order.waveState === 'FAST_CRASH') &&
    (h.inventory.includes(null) || shop.purchase(ctx, order));
  const buyFloor = earlyTop ? 1800 : 1300;
  const canBuy = earlyTopGate && !state.leavingShop && !activePit && !shop.state.fullyBuilt &&
    (gold >= threshold || gold >= nextBuy && safeWindow || gold >= buyFloor && (order.waveCrashed || !order.enemyWaveCount || safeToRecall(ctx, order))) &&
    (!stayForWave || gold >= buyFloor || gold >= nextBuy && safeWindow) && (h.inventory.includes(null) || shop.purchase(ctx, order));
  const homeUpgrade = (!topPre14 || hp < maxHp * 0.24) && earlyTopGate && !state.leavingShop && (!lanePhase || canBuy) && !shop.state.fullyBuilt && gold >= 1100 && dist(here, order.fountain) <= 3200 && h.inventory.length - slots >= 2 && shop.purchase(ctx, order);
  const needsItems = ctx.tick >= 16800 && gold >= 950 && (canBuy || emergencySpend) && slots <= 5 && (!structure || gapTo(structure) > 1800 || structure.kind === 'turret' && !order.structureCover);
  const combineReset = (!topPre14 || hp < maxHp * 0.24 || gold >= max(2600, shop.state.nextCombine + 250)) && earlyTopGate && !state.leavingShop && !shop.state.fullyBuilt && gold >= nextBuy && (order.waveCrashed || order.waveState === 'FAST_CRASH' && !order.enemyWaveCount) && (h.inventory.includes(null) || shop.purchase(ctx, order));
  const elixirSpend = !state.leavingShop && shop.state.fullyBuilt && h.level >= 9 && !(h.elixirTicksRemaining > 0) && gold >= 500 && !threatened && !activePit && !defense && safeToRecall(ctx, order);
  const laneHpFloor = hasLanePotion ? 0.20 : gold < 950 && waveNear(1650) ? 0.23 : 0.30;
  const earlyTopRich = gold >= max(2600, shop.state.nextCombine + 450);
  const lowCrashRecall = (ctx.tick < 16800 && hp < maxHp * 0.14 && !waveNear(1200) && order.waveCrashed && safeToRecall(ctx, order)) ||
    (ctx.tick >= 16800 && hp < maxHp * 0.24 && order.waveCrashed && gold >= max(1200, shop.state.nextCombine) && safeToRecall(ctx, order));
  const ready = (earlyTopSafeEmergency || earlyTopGate && (elixirSpend || homeUpgrade || combineReset || emergencySpend || lowCrashRecall ||
    (!convert || needsItems) && (canBuy && (!topPre14 || earlyTopRich || hp < maxHp * 0.24 || gold >= 2600) || !topPre14 && !stayForWave && hp < maxHp * (order.laneDuty ? 0.28 : lanePhase ? laneHpFloor : 0.55))));
  if (ready && !atShop && !activePit && !order.clearingCamp && !(jungleSeat && order.reinforce) && !pitRally && !threatened && !defense &&
      !(ctx.tick < 16800 && order.waveToCollect && !order.waveCrashed && hp >= maxHp * (order.role === 'top' ? 0.14 : 0.26) && gold < max(1200, shop.state.nextCombine)) &&
      !(order.firstClear && hp >= maxHp * 0.45) && (!order.siege || needsItems) && !(order.epic && camp.hp > 0 && gapTo(camp) < 1100) &&
      (elixirSpend || combineReset || emergencySpend || !(hp >= maxHp * 0.55 && (order.waveState === 'FAST_CRASH' && order.enemyWaveCount || !lanePhase && gold < max(1800, shop.state.nextCombine) && waveNear(1600))) &&
      !(hp >= maxHp * 0.30 && (order.collectLane && wave.length || lanePhase && (order.waveToCollect || waveNear(healthy ? 2400 : 1800)))))) {
    const close = wave.filter(m => gapTo(m) <= range + 160);
    if (close.length && close.length <= 3 && hp >= maxHp * 0.4 && safeToRecall(ctx, order) &&
        close.every(m => m.hp <= ctx.math.estimateDamage('AA', m.id) * (m.kind === 'siege' ? 2.8 : 2.1))) {
      const m = order.target = close.reduce((a, b) => a.hp < b.hp ? a : b);
      const inRange = gapTo(m) <= range + 27;
      return { move: inRange ? stopMove() : walkTo(m.position), ...(!h.attackCooldownTicks && inRange && { cast: { slot: 'AA', targetUnitId: m.id } }), intentTag: '推线后回城' };
    }
    if (topPre14) state.lastTopRecallAt = ctx.tick;
    return fallBack(ctx, order, true);
  }
}
function tryTeleportToPlay(ctx, order, action) {
  const h = ctx.self, here = h.position, dist = order.dist;
  if (ctx.tick < 12000 || order.atShop || h.recallTicksRemaining || h.teleportTicksRemaining ||
      h.attackWindupTicks || h.castLockTicksRemaining || h.hp < h.maxHp * 0.35 || order.threatened) return;
  const tp = h.summoners.findIndex(s => s.spell === 'teleport' && !s.cooldownTicks);
  if (tp < 0) return;
  const reqIntent = order.request?.intent;
  const playIntent = ['START_BARON', 'CONTEST_DRAGON', 'PUSH_TOWER', 'DIVE_TOWER'].includes(reqIntent);
  const latePlay = ctx.tick >= 24000 && (order.deathAdvantage >= 1 || order.lateConvert);
  if (!order.defense && !playIntent && !latePlay) return;
  const playPos = order.defense ? (order.defense.position || order.fountain) : (playIntent && order.request.rallyPos ? order.request.rallyPos : order.anchor);
  if (!playPos || dist(here, playPos) <= 3200) return;
  if (ctx.sense.visibleEnemies.some(e => e.hp > 0 && dist(here, e.position) <= 750)) return;
  const maxAnchorGap = order.defense ? 2200 : 900;
  const safeTarget = u => u && u.hp !== 0 && dist(u.position, playPos) <= maxAnchorGap &&
    order.safeLanding(u.position) &&
    !ctx.sense.visibleEnemies.some(e => e.hp > 0 && dist(e.position, u.position) <= 900);
  const candidates = [
    ...ctx.sense.structures.filter(u => u.side === order.side && u.kind === 'turret' && safeTarget(u)),
    ...ctx.sense.wards.filter(w => w.side === order.side && safeTarget(w)),
    ...ctx.sense.minions.filter(m => m.side === order.side && m.hp > m.maxHp * 0.5 && safeTarget(m)),
  ].sort((a, b) => dist(a.position, playPos) - dist(b.position, playPos));
  const target = candidates[0];
  if (!target) return;
  order.hold = true;
  action.move = stopMove();
  action.cast = { slot: tp ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: target.id };
  action.intentTag = order.defense ? 'TP回防高地' : 'TP支援拆塔';
  return action;
}
function reset() {
  recallAttempt = -2;
  retryRecallAt = 0;
  state.resetting = false;
  state.regroupUntil = 0;
  state.leavingShop = false;
  state.spacingTarget = undefined;
  state.lastTopRecallAt = 0;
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
  tryTeleportToPlay,
  postWaveRecall,
  reset,
};
