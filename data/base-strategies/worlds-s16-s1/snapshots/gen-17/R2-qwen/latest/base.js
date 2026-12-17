// Core S16 action dispatcher: wave farming, spacing, Smite secure, objective priority, and siege execution.
const walkTo = target => ({ mode: 'path_to', target });
const stopMove = () => ({ mode: 'stop' });
const { max, min, round, hypot } = Math;
// S16 Smite RANGE is 550 at every level; 600/900/1200 are its damage tiers, never its reach.
const SMITE_RANGE = 550;
const attackPeriod = h => max(1, Math.floor(1000 / max(1, h.stats.attacksPerThousandTicks)));
function waitForLastHit(ctx, wave) {
  const rate = wave.incomingTowerDamagePerTick + wave.incomingMinionDamagePerTick;
  const period = attackPeriod(ctx.self);
  return rate > 0 && wave.hp <= ctx.math.estimateDamage('AA', wave.id) + max(wave.nextHitDamage || 0, rate * (period + 8));
}
const jungle = require('./jungle');
const shop = require('./shop');
const recall = require('./recall');
const { canShoveBlocker, autoForecast, dodgeLane } = require('./lane-safety');
const threatens = require('./teamfight').threatens;
function farm(ctx, o) {
  const h = ctx.self, range = h.stats.attackRange, reach = range + 27, period = attackPeriod(h);
  const gapTo = m => o.dist(h.position, m.position);
  const support = o.role === 'support', carryNear = (radius, eligible) => ctx.allies.some(a => a.hp && eligible(a.seatId[1]) && gapTo(a) <= radius);
  const yieldCs = support && !o.defense && carryNear(1250, seat => seat !== '5');
  const share = yieldCs && h.supportQuestCharges > 0 && (h.supportQuestGold || 0) < 800 &&
    carryNear(1050, seat => seat === '4') && h.inventory.some(i => i && ['world_atlas', 'runic_compass'].includes(i.itemId));
  const push = !o.lanePhase && o.front && gapTo(o.front) <= 1250 && (o.convert || o.siege || o.request?.intent === 'PUSH_TOWER' ||
    ctx.allies.some(a => a.hp > a.maxHp * 0.35 && o.dist(a.position, o.front.position) <= 1100));
  let nearWave, lastHit, wave, highWave, blocker, nearest = Infinity, urgency = Infinity, priority = -Infinity;
  for (const m of o.wave) {
    if (!o.safeFarm(m)) continue;
    const gap = gapTo(m);
    if (gap < nearest) { nearest = gap; nearWave = m; }
    const siege = m.kind === 'siege';
    if (yieldCs && !(share && (siege && m.hp <= m.maxHp * (range >= 350 ? 0.3 : 0.5) || m.kind === 'melee' && m.hp <= m.maxHp * 0.2))) continue;
    if (push && canShoveBlocker(o, m, gap, range)) {
      const score = (m.kind === 'super' ? 4 : siege ? 3 : m.targetId === o.front.id ? 2 : 1) * 10000 - gap;
      if (score > priority) { priority = score; blocker = m; }
    }
    if (gap > (o.lanePhase ? range + 220 : reach)) continue;
    const hit = ctx.math.estimateDamage('AA', m.id);
    if (gap <= reach) {
      if (!wave || m.hp < wave.hp) wave = m;
      if (m.hp > 2.2 * hit + (m.incomingTowerDamagePerTick + m.incomingMinionDamagePerTick) * (period + 8) &&
          (!highWave || m.hp > highWave.hp)) highWave = m;
    }
    const f = autoForecast(h, m, gap, period, o.measuredWindup);
    if (f.hpHigh > hit || f.hasNext && f.hpLow <= 0 && !(gap <= reach && m.hp <= hit && (m.nextHitTicks >= f.impactHigh || m.hp > m.nextHitDamage))) continue;
    const score = (f.hpHigh > 0 ? f.hpHigh : hit + m.hp) + f.travel * 15 - (siege ? hit : 0);
    if (score < urgency) { urgency = score; lastHit = m; }
  }
  if (blocker && (!lastHit || ['siege', 'super'].includes(blocker.kind))) return { wave: blocker, nearWave, shoving: true };
  return { lastHit, wave, highWave, nearWave };
}
let tradeUntil = 0, lastReinforce, gankRally, reinforceUntil = 0;
let sampledHp = 0, sampledTick = -20;
module.exports = (ctx, order, openingItem) => {
  const h = ctx.self, here = h.position, dist = order.dist, range = h.stats.attackRange;
  const gapTo = unit => dist(here, unit.position);
  const { hp, maxHp } = h, { visibleEnemies } = ctx.sense, { alliesNear, enemiesNear } = order;
  if (h.suppressedTicks > 0 && !(h.stasisTicks > 0)) shop.noteSuppression();
  const holdRecall = recall.maintainChannel(ctx, order);
  if (holdRecall) return holdRecall;
  const towerExit = order.escapeTower?.(false);
  if (towerExit) return towerExit;
  const fountainStep = recall.handleInterruptedOrFountain(ctx, order, openingItem);
  if (fountainStep) return fountainStep;
  let request = order.request, focus = order.focus, tower = order.tower, structure = order.structure;
  let pitRally = request && (request.intent === 'START_BARON' || request.intent === 'CONTEST_DRAGON');
  const action = { move: { mode: 'path_to', target: order.anchor }, intentTag: '推线' };
  if (!h.hp) { order.hold = true; return {}; }
  // Keep enough health to survive the trip out of range after a visible burst.
  if (ctx.tick - sampledTick >= 20 || h.hp > sampledHp + h.maxHp * 0.10) {
    sampledHp = h.hp; sampledTick = ctx.tick;
  }
  const camp = !order.defense && jungle(ctx, order);
  focus = order.focus;
  if (order.deferredDragonCall) { request = order.request = undefined; pitRally = false; }
  const jungleSeat = h.lolRules && order.role === 'jungle';
  const gank = jungleSeat && request?.intent === 'GANK' && request.rallyPos && !order.guardedGankRally &&
    !visibleEnemies.some(e => e.hp > 0 && (!request.targetId || e.id === request.targetId));
  const gankId = gank && (request.targetId || request.rallyPos.x + ',' + request.rallyPos.y);
  gankRally = gank && dist(here, request.rallyPos) > (gankRally === gankId ? 360 : 540) ? gankId : undefined;
  // P0：残血野怪先收完再支援；只有营地/自身 650 内有真威胁才算危险，1750 外的 reinforce 不再弃营。
  const localDanger = order.enemies.some(e => e.hp > 0 && (gapTo(e) <= 650 || camp && dist(e.position, camp.position) <= 650));
  const finishCamp = jungleSeat && camp?.hp > 0 && (order.epic ? dist(here, camp.position) <= range + 100 :
    camp.hp <= camp.maxHp * 0.85 && dist(here, camp.position) <= 450 &&
    !(!localDanger && camp.hp > camp.maxHp * 0.30 && order.reinforce && (dist(here, order.reinforce.position) <= 1750 ||
      dist(here, order.reinforce.position) <= 2400 && ctx.allies.some(a => a.hp > 0 && a.hp < a.maxHp * 0.5 && dist(a.position, order.reinforce.position) <= 1100))));
  if (finishCamp || order.epic || order.defense) { lastReinforce = undefined; reinforceUntil = 0; }
  else if (order.reinforce) {
    lastReinforce = order.reinforce.id; reinforceUntil = ctx.tick + 75;
  } else if (jungleSeat && ctx.tick < reinforceUntil && hp >= maxHp * 0.45) {
    const seen = visibleEnemies.find(e => e.id === lastReinforce && e.hp > 0);
    if (seen && !(order.knownTurrets || []).some(t => dist(t.position, seen.position) <= 850) && gapTo(seen) <= 3800 &&
        ctx.allies.some(a => a.hp > 0 && dist(a.position, seen.position) <= 1250)) order.reinforce = seen;
  }
  if (finishCamp) order.reinforce = undefined;
  const campHome = camp && jungle.home(camp);
  if (order.role === 'jungle') {
    const smite = h.summoners.findIndex(s => s.spell === 'smite' && !s.cooldownTicks);
    if (smite >= 0) {
      const secure = module.exports.smiteTarget(ctx, camp);
      if (secure) {
        order.obj = secure; order.secure = true;
        return { move: { mode: 'stop' }, cast: { slot: smite ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: secure.id }, intentTag: '惩戒斩杀' };
      }
    }
  }
  order.obj = camp;
  const shopStep = recall.handleAtShop(ctx, order, action, openingItem);
  if (shopStep) return shopStep;
  const distanceToFocus = focus ? dist(here, focus.position) : Infinity;
  const supported = focus && ctx.allies.some(a => a.hp > a.maxHp * 0.50 && dist(a.position, focus.position) <= a.stats.attackRange + 250);
  const hasLanePotion = h.potionTicksRemaining > 0 || h.inventory.some(i => i && (i.itemId === 'health_potion' || i.itemId === 'refillable_potion' && (h.refillableCharges ?? 0) > 0));
  const earlyLane = ctx.tick < 12000 && order.lanePhase && order.role !== 'support', farming = earlyLane || order.laneDuty;
  const hasWave = order.farmFirst || order.wave.some(m => gapTo(m) <= 1800);
  const stayForWave = farming && hasWave && (!order.waveCrashed || order.laneDuty && hp >= maxHp * 0.24) && hp >= maxHp * (hasLanePotion ? 0.15 : 0.20);
  const potBuffer = (order.role === 'jungle' || order.lanePhase) && order.role !== 'support' && hasLanePotion && hp >= maxHp * 0.22 && h.gold < 950 ?
    maxHp * (h.potionTicksRemaining > 0 ? 0.14 : 0.10) : 0;
  // P1: jungle-only retreat band (35%-42% HP window was lethal for jarvan/hecarim).
  // P0 止血：前10分钟一个可见敌人就把半血打野拉回泉水（campContact 44.2%）。降低受威胁系数并封顶。
  const disengageRatio = min(0.42, 0.24 + (range >= 350 ? 0.05 : 0) + (jungleSeat ? 0.06 : 0) +
    (order.threatened && !supported && !order.defense && !order.siege ? (order.lanePhase && order.role !== 'support' && (order.front || order.alliesNear >= order.enemiesNear) ? 0.06 : jungleSeat ? (ctx.tick < 7200 ? 0.03 : 0.07) : 0.13) : 0) +
    (jungleSeat && order.threatened && supported && !order.defense && !order.siege ? 0.03 : 0));
  // P0：只有真正在 550 惩戒射程内的可斩资源才压制撤退，远距离接近不再免撤退。
  const inRangeSmite = jungleSeat && camp && order.epic && camp.hp > 0 &&
    camp.hp <= (h.smiteDamage ?? 490 + 28 * h.level) && gapTo(camp) <= SMITE_RANGE &&
    h.summoners.some(s => s.spell === 'smite' && !s.cooldownTicks);
  const exposure = order.threatened ? Math.min(Math.max(0, sampledHp - h.hp), h.maxHp * (order.lanePhase && order.role !== 'support' ? 0.07 : jungleSeat ? 0.10 : 0.16)) : 0;
  const towerDanger = tower && (tower.aggroTargetId === h.id || !order.cover && dist(here, tower.position) < 980);
  const execute = !towerDanger && focus && (focus.hp < focus.maxHp * 0.30 || focus.hp <= h.stats.attackDamage * 3) &&
    order.alliesNear >= order.enemiesNear && h.hp > h.maxHp * (jungleSeat ? 0.34 : 0.24) && (supported || distanceToFocus <= range + 220);
  if (hp + potBuffer >= maxHp * (earlyLane ? 0.45 : max(0.42, disengageRatio + 0.12)) || !earlyLane && !order.threatened && hp + potBuffer >= maxHp * 0.35 && recall.safeToRecall(ctx, order) || execute && hp >= maxHp * 0.30) recall.state.resetting = false;
  const keepWave = stayForWave || (order.lanePhase && order.waveToCollect || order.collectLane && order.wave.length) && h.hp >= h.maxHp * 0.30 &&
    !towerDanger && !order.enemies.some(e => dist(here, e.position) <= (e.attackRange || 450) + 100);
  if (!earlyLane && keepWave) recall.state.resetting = false;
  // P0：hardRetreat/safeCampClear 改用本地营地威胁，不再用 1350 码 enemiesNear 一律弃营。
  // P0 生存链：低血时把营地威胁半径扩到 1050/900，撤退阈值 0.36，受胁低血不再算安全清野。
  const hurtNow = h.hp + h.shield < h.maxHp * 0.45;
  const localCampThreat = order.enemies.some(e => e.hp > 0 && (gapTo(e) <= (hurtNow ? 1050 : 750) ||
    camp && dist(e.position, camp.position) <= (hurtNow ? 900 : 650)));
  const hardRetreat = jungleSeat && localCampThreat && h.hp + h.shield < h.maxHp * 0.36 &&
    (!execute || h.hp < h.maxHp * 0.30);
  const safeCampClear = camp && camp.hp > 0 && gapTo(camp) <= 650 && !localCampThreat &&
    !(order.threatened && h.hp + h.shield < h.maxHp * 0.38);
  // P0 missedSmiteInPit=2：550-1950 的可斩大龙窗口必须压过低血撤退，走进 550 惩戒圈。
  const smiteReadyNow = h.summoners.some(s => s.spell === 'smite' && !s.cooldownTicks);
  const smiteDamageNow = h.smiteDamage ?? 490 + 28 * h.level;
  const majorEpicNow = camp && (camp.kind === 'baron' || camp.kind === 'elder_dragon');
  const smiteApproachWindow = jungleSeat && smiteReadyNow && camp && order.epic && !order.defense && camp.hp > 0 &&
    camp.hp <= smiteDamageNow * (majorEpicNow ? 6 : 1.6) && gapTo(camp) > SMITE_RANGE && gapTo(camp) <= SMITE_RANGE + (majorEpicNow ? 2200 : 1400) &&
    !hardRetreat && (camp.hp <= smiteDamageNow || majorEpicNow && order.pitMode === 'steal' ?
      h.hp > h.maxHp * 0.18 :
      h.hp > h.maxHp * (majorEpicNow ? 0.40 : 0.22) && (!majorEpicNow || order.alliesNear >= order.enemiesNear)) &&
    ctx.nav.findPath(here, camp.position).length > 0;
  if (!order.atShop && !inRangeSmite && !smiteApproachWindow && (hardRetreat || !execute && !safeCampClear && (recall.state.resetting || !keepWave && h.hp + h.shield + potBuffer - exposure < h.maxHp * disengageRatio))) {
    if (!recall.state.resetting && jungleSeat) jungle.abandonDragon(h, camp);
    recall.state.resetting = true;
    return recall.fallBack(ctx, order, true);
  }
  if (jungleSeat && h.summoners.some(s => s.spell === 'smite' && !s.cooldownTicks)) {
    const smiteDamage = h.smiteDamage ?? 490 + 28 * h.level;
    const smiteRange = SMITE_RANGE;
    // P1: never rewrite a retreat/farm into a walk into the enemy pit. Secure cast at 550 is untouched.
    const lethal = camp && order.epic && camp.hp > 0 && camp.hp <= smiteDamage;
    // P0：550 之外一律要求 35% 血以上，禁止 12% 血远距离进坑送头。
    // 550-1400 距离且血量>30%、局部人数不亏时，必须真正走进 550 惩戒窗口（missedSmiteInPit=1）。
    // P0 missedSmiteInPit：550-1950 的斩杀窗口独立成立，不再被局部人数或 pitMode 否决。
    const majorEpic = camp && (camp.kind === 'baron' || camp.kind === 'elder_dragon');
    // P0：非斩杀的大龙/远古龙进坑要求 40% 血且局部人数不亏；只有斩杀或 steal 才允许低血进坑。
    const majorEntryOk = !majorEpic || lethal || order.pitMode === 'steal' ?
      h.hp > h.maxHp * (majorEpic ? 0.22 : 0.30) :
      h.hp > h.maxHp * 0.40 && order.alliesNear >= order.enemiesNear;
    const executeSoon = !order.defense && order.epic && camp && camp.hp > 0 && !hardRetreat &&
      camp.hp <= smiteDamage * (majorEpic ? 4 : 1.35) && majorEntryOk &&
      gapTo(camp) > smiteRange && gapTo(camp) <= smiteRange + (majorEpic ? 2200 : 1400) &&
      ctx.nav.findPath(here, camp.position).length > 0;
    const pitApproach = executeSoon || !order.defense && order.epic && camp && camp.hp > 0 && gapTo(camp) > smiteRange &&
      gapTo(camp) <= smiteRange + (majorEpic ? 2200 : 1400) && majorEntryOk &&
      (order.alliesNear >= order.enemiesNear || order.pitMode === 'burn' || order.pitMode === 'steal' || order.activePit);
    const safeApproach = !order.defense && camp && (gapTo(camp) <= smiteRange ? lethal || h.hp > h.maxHp * 0.22 :
      pitApproach || order.epic && camp.hp <= smiteDamage * 1.6 && h.hp > h.maxHp * 0.28 && gapTo(camp) <= smiteRange + 1400 ||
      h.hp > h.maxHp * 0.22 && (lethal || camp.hp <= smiteDamage * 1.35 || order.alliesNear >= order.enemiesNear ||
        order.pitMode === 'steal' || order.activePit));
    const executeWindow = safeApproach && camp && order.epic && camp.hp > 0 && (lethal || camp.hp <= smiteDamage * (majorEpic ? 4 : 1.6)) &&
      gapTo(camp) > smiteRange && gapTo(camp) <= smiteRange + (majorEpic ? 2200 : 1400);
    if (executeWindow || pitApproach || safeApproach && camp && order.epic && camp.hp > 0 &&
        (order.pitMode === 'steal' || lethal || camp.hp <= smiteDamage * 2.8) &&
        gapTo(camp) > Math.max(0, smiteRange - 50) && gapTo(camp) <= smiteRange + 1400) {
      order.obj = camp; order.smiteApproach = order.hold = true;
      const approach = { move: walkTo(camp.position), intentTag: camp.kind === 'voidgrubs' ? '进坑抢虫' : '进坑惩戒' };
      const gap = gapTo(camp);
      // cast resolves before instantCast: never spend the tick on Flash when the pit is already smitable.
      if (!executeWindow && camp.hp > smiteDamage * 1.2 && order.pitMode === 'steal' && gap > smiteRange && gap <= smiteRange + 425 &&
          ctx.nav.findPath(here, camp.position).length !== 1) {
        const slot = h.summoners.findIndex(s => s.spell === 'flash' && !s.cooldownTicks);
        const p = { x: round(here.x + (camp.position.x - here.x) * 425 / gap), y: round(here.y + (camp.position.y - here.y) * 425 / gap) };
        if (slot >= 0 && ctx.nav.isWalkable(p)) approach.instantCast = { slot: slot ? 'SUMMONER_2' : 'SUMMONER_1', targetPos: p };
      }
      return approach;
    }
    if (safeApproach && camp?.kind === 'voidgrubs' && camp.hp > 0 && camp.hp <= h.smiteDamage && gapTo(camp) <= smiteRange + 300 &&
        visibleEnemies.some(e => e.hp && dist(e.position, camp.position) <= 700)) {
      order.obj = camp; order.smiteApproach = order.hold = true;
      return { move: walkTo(camp.position), intentTag: '进坑抢虫' };
    }
  }
  const outnumbered = order.enemiesNear >= order.alliesNear + 2 ||
    order.enemiesNear > order.alliesNear && h.hp < h.maxHp * 0.68;
  const breakGate = order.baseOpen && structure?.tier === 'nexus' &&
    (structure.hp < structure.maxHp * 0.28 || order.convert && order.alliesNear >= 3) &&
    h.hp > h.maxHp * 0.58 && order.alliesNear >= Math.max(2, order.enemiesNear) && dist(here, structure.position) <= 1300 &&
    order.defense?.targetId !== order.side + '-nexus';
  const laneDuty = order.lanePhase || order.laneDuty;
  const closeAllies = 1 + ctx.allies.filter(a => a.hp > 0 && dist(here, a.position) <= 1200).length;
  const laneCloseThreat = !laneDuty || order.role === 'support' || h.hp < h.maxHp * 0.45 || order.enemiesNear >= order.alliesNear + 2 ||
    order.enemies.some(e => dist(here, e.position) <= (e.attackRange || 550) + 110);
  const needGroup = order.alliesNear < 3 && (outnumbered && laneCloseThreat || !laneDuty && order.deathAdvantage <= -2 && order.enemiesNear > 0);
  const freshSight = Object.values(ctx.sense.lastSeenEnemies).some(e => e.elapsedTicks < 60 && dist(here, e.position) <= 1700);
  const danger = order.enemies.length || freshSight || order.minionAggro;
  if (closeAllies >= 3 || order.defense || order.pitMode || !danger || execute) recall.state.regroupUntil = 0;
  else if (needGroup) recall.state.regroupUntil = ctx.tick + (laneDuty && order.role !== 'support' ? 48 : 100);
  else if (ctx.tick >= recall.state.regroupUntil && alliesNear >= enemiesNear) recall.state.regroupUntil = 0;
  if (recall.state.regroupUntil && !order.defense && !order.pitMode) {
    if (order.role !== 'support' && laneDuty && hp >= maxHp * 0.38 && order.wave.length) {
      const shot = dodgeLane(ctx, order, threatens);
      if (shot) return shot;
      const farmAction = order.laneAction?.();
      if (order.holdForFarm && farmAction && (farmAction.cast && farmAction.intentTag?.endsWith('补刀') ||
          farmAction.move?.mode === 'stop' && !order.enemies.some(e => gapTo(e) <= (e.attackRange || 450) + 45) ||
          order.finishBeforeRetreat && farmAction.move?.mode === 'path_to' && order.safeFarmPath(farmAction.move.target, 45))) return farmAction;
    }
    return recall.fallBack(ctx, order, false);
  }
  const laneAction = dodgeLane(ctx, order, threatens) || order.laneAction?.();
  if (farming && order.wave.length && !execute && !order.epic && !order.defense && hp < maxHp * 0.45) order.avoidTrade = true;
  const approach = laneAction?.intentTag === '等待补刀' && !laneAction.cast && !laneAction.instantCast && laneAction.move?.mode === 'path_to';
  if (approach && !order.lanePhase && hp < maxHp * 0.43 &&
      order.enemies.some(e => dist(laneAction.move.target, e.position) <= max(1050, (e.attackRange || 450) + 400))) {
    return recall.fallBack(ctx, order, true);
  }
  // A passive wave approach must not step back across the boundary of an existing outnumbered retreat.
  if (approach && recall.state.spacingTarget && alliesNear < 3) {
    const rival = order.enemies.find(e => e.id === recall.state.spacingTarget && e.hp > 0);
    const step = h.stats.moveSpeed / 10, safeGap = max(range + 300, 750, (rival?.attackRange || 550) + 250);
    if (rival && gapTo(rival) <= safeGap + step + 1) {
      const goal = laneAction.move.target, leg = ctx.nav.findPath(here, goal)[0] || goal;
      const length = dist(here, leg), fraction = length ? min(1, step / length) : 0;
      const next = { x: round(here.x + (leg.x - here.x) * fraction), y: round(here.y + (leg.y - here.y) * fraction) };
      const enemyCount = order.enemies.filter(e => dist(next, e.position) <= 1350).length;
      const allyCount = 1 + ctx.allies.filter(a => a.hp && dist(next, a.position) <= 1350).length;
      const losingTrade = focus === rival && !supported && hp / maxHp + 0.18 < rival.hp / rival.maxHp;
      if ((enemyCount > allyCount || losingTrade) && dist(next, rival.position) < min(safeGap, gapTo(rival))) {
        order.hold = true;
        const back = order.retreat || order.fountain;
        return { move: gapTo(rival) < safeGap && dist(here, back) > 90 ? walkTo(back) : stopMove(), intentTag: '等待队友' };
      }
    }
  }
  if (laneAction && (!approach || laneDuty || hp >= maxHp * 0.55)) {
    order.declinedTrade = !laneAction.cast && !laneAction.instantCast &&
      ['等待补刀', '保持补刀距离', '控线安全距离', '为射手控线'].includes(laneAction.intentTag);
    return laneAction;
  }
  const recallStep = recall.postWaveRecall(ctx, order, camp, jungleSeat, stayForWave, hasLanePotion, pitRally);
  if (recallStep) return recallStep;
  if (laneAction) {
    order.declinedTrade = !laneAction.cast && !laneAction.instantCast &&
      ['等待补刀', '保持补刀距离', '控线安全距离', '为射手控线'].includes(laneAction.intentTag);
    return laneAction;
  }
  if (order.collectAt && !order.defense && !order.epic && !focus && !order.siege && !order.pushContractTarget &&
      (!order.wave.length || dist(here, order.collectAt) > 1500) && order.safeLanding(order.collectAt)) {
    order.holdForFarm = !!order.wave.length;
    return { move: dist(here, order.collectAt) > 240 ? walkTo(order.collectAt) : stopMove(), intentTag: '接线过河' };
  }
  const def = order.defense;
  const criticalDef = def && (def.kind === 'super' || /-(nexus|gate-[12]|crystal|inhibitor)$/.test(def.targetId || def.id || '') ||
    dist(def.position, order.fountain) < 1500);
  // P0：门牙/水晶/超级兵在拆时，即使身边有可见敌人也必须立刻回防，不再被 threatened 卡住。
  // P0：回防不再被本地 order.threatened 否决（avgPitOverpullWhileBaseThreat 136s）。
  if (def && !breakGate && dist(here, order.fountain) > 4800) {
    order.hold = true;
    return { move: recall.safeToRecall(ctx, order) ? { mode: 'recall' } : { mode: 'path_to', target: order.fountain }, intentTag: '回防高地' };
  }
  const tankSiege = (order.siege && order.structureCover || order.convert && ctx.sense.alliedSiegeBuff) && h.hp > h.maxHp * 0.60 &&
    order.alliesNear >= Math.max(2, order.enemiesNear) && tower?.id === structure?.id;
  if (!order.escapeTower && tower && (tower.aggroTargetId === h.id || !order.dive && !breakGate && !tankSiege && !order.cover)) {
    const d = dist(here, tower.position);
    if (d < 980 || tower.aggroTargetId === h.id) {
      const back = order.retreat || order.fountain, len = dist(back, tower.position);
      order.hold = true;
      action.move = {
        mode: 'path_to',
        target: {
          x: Math.round(tower.position.x + (back.x - tower.position.x) * 1050 / len),
          y: Math.round(tower.position.y + (back.y - tower.position.y) * 1050 / len),
        },
      };
      action.intentTag = '脱离防御塔';
      return action;
    }
    action.move = { mode: 'path_to', target: order.front?.position || order.staging };
  }
  const contest = focus && order.epic && camp.hp > 0 && dist(here, camp.position) <= 1600 && dist(camp.position, focus.position) <= 1300;
  const laning = ctx.tick < 14400 && !order.defense && !order.epic;
  const manageWave = ctx.tick < 16800 && !order.defense && !camp && order.role !== 'jungle';
  if (manageWave && order.role === 'support' && !order.pitInvitation && !order.prepPit) {
    const duoAdc = ctx.allies.find(a => a.hp > 0 && a.seatId[1] === '4' && dist(here, a.position) <= 2400);
    if (duoAdc && order.wave.length >= 2 &&
        dist(here, order.fountain) > dist(duoAdc.position, order.fountain) + 460 &&
        dist(here, duoAdc.position) > 540 &&
        (!order.clash || dist(here, order.fountain) > dist(order.clash, order.fountain) + 160) &&
        (!focus || !execute && dist(duoAdc.position, focus.position) > duoAdc.stats.attackRange + 110)) {
      const frontRef = order.clash || order.anchor, gapA = dist(duoAdc.position, frontRef) || 1;
      const stepA = min(180, gapA);
      const regroup = {
        x: round(duoAdc.position.x + (frontRef.x - duoAdc.position.x) * stepA / gapA),
        y: round(duoAdc.position.y + (frontRef.y - duoAdc.position.y) * stepA / gapA),
      };
      order.hold = true;
      order.laneDisengage = true;
      order.request = undefined;
      action.move = walkTo(regroup);
      action.intentTag = '协同射手站位';
      order.guardMove?.(action);
      return action;
    }
  }
  if (manageWave && order.minionAggro >= 3 && !execute && !order.finishBeforeRetreat && order.alliesNear < 3) return recall.fallBack(ctx, order, false);
  const contractTrade = ['GANK', 'DIVE_TOWER'].includes(request?.intent) && (!request.targetId || request.targetId === focus?.id);
  let waveDanger = false, commit = false, isolatedPoke = false, trade = false;
  if (focus) {
    const { front, clash } = order, matched = alliesNear >= enemiesNear, enemy = focus.position;
    const hpRatio = hp / maxHp, enemyHp = focus.hp / focus.maxHp, leading = hpRatio > enemyHp + 0.30;
    const inReach = distanceToFocus <= range + 110;
    waveDanger = laning && order.wave.filter(m => dist(m.position, enemy) <= 800).length >= 3;
    const teamfight = !laning && supported && matched && (inReach || alliesNear > enemiesNear ||
      ctx.allies.some(a => a.hp > 0 && a.attackCooldownTicks > 0 && dist(a.position, enemy) <= a.stats.attackRange + 100));
    const rally = supported && request && (contractTrade || dist(enemy, request.rallyPos) <= 650);
    commit = order.contestedPit || teamfight || contest || rally || order.siege && inReach || execute ||
      focus.hp < focus.maxHp * 0.50 && (supported || inReach && !waveDanger);
    const pressure = manageWave && !['BOUNCE_IN', 'FAST_CRASH'].includes(order.waveState) && clash &&
      dist(here, clash) <= 950 && dist(enemy, clash) <= 750 && matched && (order.waveAdvantage >= 2 || order.ownWaveCount > 0 && order.spikeLead || order.strongSide);
    isolatedPoke = !commit && !leading && waveDanger && alliesNear === 1 && enemiesNear === 1;
    if (!pressure && isolatedPoke && ctx.tick < tradeUntil && distanceToFocus < range + 220) return recall.fallBack(ctx, order, false);
    const laner = laning && order.role !== 'support', behind = hpRatio + 0.12 < enemyHp;
    const neutral = laning && front && gapTo(front) <= 900 && dist(front.position, enemy) <= 850 && distanceToFocus <= range + 75 &&
      (!waveDanger || isolatedPoke) && hpRatio >= 0.56 && hpRatio >= enemyHp - 0.08 &&
      (front.hp < front.maxHp * 0.45 || focus.observedCasts.some(c => c.slot === 'AA'));
    trade = !order.avoidTrade && (commit || !(laner && (hp < maxHp * 0.54 || behind)) && (pressure || leading && !waveDanger && inReach || neutral));
    if (laner && !trade && !commit && !execute && (hp < maxHp * 0.58 || behind)) order.avoidTrade = true;
  }
  order.declinedTrade = laning && !trade && !commit && !execute;
  const farmLane = !camp && (laning || manageWave || !trade);
  const minions = farmLane ? farm(ctx, order) : {};
  // Hold the next auto until the last hit. Walk into range when the wave is still ahead of us.
  if (manageWave && ((order.waveState === 'BOUNCE_IN') || (order.waveState === 'SLOW_PUSH') && !trade) && minions.nearWave && !order.convert &&
      !(hp < maxHp * 0.38 && order.enemies.some(e => dist((minions.lastHit || minions.nearWave).position, e.position) <= (e.attackRange || 450) + 120))) {
    const m = minions.lastHit || minions.nearWave;
    order.hold = true;
    if (!minions.lastHit && !trade && !commit && order.minionAggro >= 2 && h.hp < h.maxHp * 0.72 &&
        dist(here, m.position) <= range + 27 && !ctx.sense.minions.some(ally => ally.hp && ally.side === order.side && ally.lane === m.lane && dist(ally.position, m.position) <= 520)) {
      order.laneDisengage = true;
      return { move: walkTo(order.retreat || order.fountain), intentTag: '脱离兵线仇恨' };
    }
    let dest = m.position;
    if (tower && !order.cover) {
      const dt = dist(tower.position, dest);
      if (dt > 0 && dt < 914) dest = { x: round(tower.position.x + (dest.x - tower.position.x) * 914 / dt), y: round(tower.position.y + (dest.y - tower.position.y) * 914 / dt) };
    }
    return {
      move: dist(here, m.position) <= range + 27 || !order.safeLanding(dest) ? { mode: 'stop' } : { mode: 'path_to', target: dest },
      ...(minions.lastHit && !h.attackCooldownTicks && { cast: { slot: 'AA', targetUnitId: m.id } }),
      intentTag: minions.lastHit ? '补刀' : (order.waveState === 'BOUNCE_IN') ? '塔前控线' : '囤积兵线',
    };
  }
  // A free last hit is worth taking. Otherwise keep the wave between the laner and a hostile trade.
  const spacingEntry = Math.max(range + 200, 650);
  const unsafeLane = !order.front || !supported && (waveDanger && (order.waveAdvantage || 0) < -1 || focus && h.hp / h.maxHp + 0.18 < focus.hp / focus.maxHp);
  const safeLastHit = minions.lastHit && (!focus || dist(minions.lastHit.position, focus.position) > (focus.attackRange || 550) + 180 ||
    supported || gapTo(minions.lastHit) <= range + 27 && distanceToFocus >= (focus.attackRange || 550) + 20);
  function safeWaveApproach(wave) {
    if (!focus) return true;
    const margin = (focus.attackRange || 550) + 65;
    order.waveThreatGap = margin;
    if (distanceToFocus <= margin) return false;
    const dx = wave.x - here.x, dy = wave.y - here.y, gap = hypot(dx, dy);
    if (!unsafeLane && alliesNear >= enemiesNear || gap <= range + 27) return true;
    // Check the contested approach only as far as the first position that can attack.
    const nearest = ((focus.position.x - here.x) * dx + (focus.position.y - here.y) * dy) / gap;
    const fraction = max(0, min(gap - range - 27, nearest)) / gap;
    return hypot(here.x + dx * fraction - focus.position.x, here.y + dy * fraction - focus.position.y) > margin;
  }
  if (alliesNear >= 3 || order.defense || order.convert || camp || (order.waveState === 'FAST_CRASH') || execute || trade || safeLastHit ||
      (laneDuty && minions.nearWave && gapTo(minions.nearWave) <= range + 260 && hp >= maxHp * 0.40 && safeWaveApproach(minions.nearWave.position)) ||
      (range < 350 && focus && distanceToFocus <= max(range, focus.attackRange || 175) + 60 && hp >= maxHp * 0.45 && alliesNear >= enemiesNear) ||
      (!unsafeLane && hp >= maxHp * 0.55 && alliesNear >= enemiesNear))
    recall.state.spacingTarget = undefined;
  else if (focus && !order.atShop && (distanceToFocus <= spacingEntry || recall.state.spacingTarget === focus.id && distanceToFocus <= spacingEntry + 700) &&
      (unsafeLane || hp < maxHp * 0.55 || enemiesNear > alliesNear)) {
    const back = order.retreat || order.fountain;
    const front = order.front?.position || here, gap = dist(front, back);
    const k = gap ? min(1, (range + 140) / gap) : 1;
    const safe = unsafeLane ? back : { x: round(front.x + (back.x - front.x) * k), y: round(front.y + (back.y - front.y) * k) };
    recall.state.spacingTarget = focus.id;
    order.hold = true;
    action.move = distanceToFocus < max(spacingEntry + 100, (focus.attackRange || 550) + 250) && dist(here, safe) > 90 ? walkTo(safe) : stopMove();
    action.intentTag = unsafeLane ? '等待队友' : '保持兵线距离';
    order.guardMove?.(action);
    return action;
  } else recall.state.spacingTarget = undefined;
  let target, label;
  const canSiege = structure && (order.siege || order.convert) &&
    (structure.kind !== 'turret' || order.structureCover || breakGate ||
      order.convert && order.alliesNear >= Math.max(2, order.enemiesNear) && h.hp > h.maxHp * 0.55) &&
    dist(here, structure.position) <= 1800;
  // P1：带大龙 buff 且有兵线掩护时，人数不亏即可拆塔（20m 后拆塔施法 4.0 偏低）。
  const escortedBreach = canSiege && h.hp > h.maxHp * 0.50 && order.alliesNear >= order.enemiesNear &&
    (order.front && dist(order.front.position, structure.position) <= 800 ||
      ctx.sense.alliedSiegeBuff && order.structureCover ||
      order.convert && ctx.sense.deadEnemies >= 2 && order.alliesNear >= Math.max(2, order.enemiesNear));
  const finishStructure = canSiege && (escortedBreach || order.convert || !focus || distanceToFocus > range + 180 || structure.hp < structure.maxHp * 0.35);
  const endPush = finishStructure && (structure.kind === 'nexus' || structure.tier === 'nexus' ||
    structure.kind === 'inhibitor' || order.baseOpen && structure.tier === 'inhibitor' ||
    (structure.kind !== 'turret' || order.structureCover || breakGate ||
      ctx.sense.alliedSiegeBuff && order.alliesNear >= Math.max(2, order.enemiesNear) ||
      order.convert && ctx.sense.deadEnemies >= 2 && order.alliesNear >= Math.max(2, order.enemiesNear)) &&
    order.convert && dist(here, structure.position) <= 1200);
  // P0: ending the game outranks any low-HP epic. Base defense still outranks everything.
  const ending = !!structure && (structure.kind === 'nexus' || structure.tier === 'nexus' ||
    order.baseOpen && (structure.kind === 'inhibitor' || structure.kind === 'turret') ||
    order.convert && dist(here, structure.position) <= 1200);
  if (order.defense && !breakGate) {
    // P0: super minions / gate / nexus threats outrank a distant champion during base defense.
    const defTarget = order.defense;
    const defCritical = defTarget.kind === 'super' || /-(nexus|gate-[12]|crystal|inhibitor)/.test(defTarget.targetId || defTarget.id || '') ||
      dist(defTarget.position, order.fountain) < 1500;
    // 受胁目标可能是己方建筑：只打它身边的敌人，绝不普攻自己的门牙。
    const ownStructure = defTarget.side === order.side;
    const defFoe = ownStructure ? (focus && dist(focus.position, defTarget.position) <= 1100 ? focus :
      ctx.sense.minions.find(m => m.side !== order.side && m.hp > 0 && dist(m.position, defTarget.position) <= 1100)) : undefined;
    if (ownStructure && !defFoe) {
      order.hold = true;
      return { move: dist(here, defTarget.position) > 220 ? { mode: 'path_to', target: defTarget.position } : { mode: 'stop' }, intentTag: '回防高地' };
    }
    target = ownStructure ? defFoe : defCritical
      ? (focus && dist(focus.position, defTarget.position) <= 800 &&
          (focus.hp <= h.stats.attackDamage*3 || focus.hp < focus.maxHp*0.25) ? focus : defTarget)
      : (focus && dist(focus.position, order.fountain) < 3200 ? focus : defTarget);
    label = '守卫高地';
  } else if (structure?.kind === 'nexus' && order.siege || (ending || endPush) && dist(here, structure.position) <= 1800) {
    target = structure; label = structure.kind === 'nexus' ? '终结对局' : '集中拆建筑';
  } else if (order.pitMode === 'peel') {
    target = focus; label = '集火英雄';
  } else if (order.pitMode && !finishStructure && !ending && !endPush) {
    target = camp; label = '争夺史诗资源';
  } else if (order.contestedPit && focus) {
    target = focus; label = '集火英雄';
  } else if (finishStructure && !order.contestedPit && !order.activePit && (ending || !(camp?.kind==='baron' && camp.hp<camp.maxHp*0.35) && !(camp?.kind==='elder_dragon' && camp.hp<camp.maxHp*0.35))) {
    target = structure; label = '集中拆建筑';
  } else if (finishCamp && (!finishStructure || order.epic)) {
    target = camp; label = order.epic ? '争夺史诗资源' : '清野';
  } else if (camp && (camp.kind === 'baron' || camp.kind === 'elder_dragon') && camp.hp > 0 && !finishStructure &&
      ctx.sense.deadEnemies >= 1 && order.enemiesNear < 2 && dist(here, camp.position) <= 1600) {
    target = camp; label = '争夺史诗资源';
  } else if (pitRally && camp && order.epic) {
    target = camp; label = '争夺史诗资源';
  } else if (pitRally && !camp) {
    action.move = { mode: 'path_to', target: request.rallyPos };
  } else if (finishStructure && (breakGate || order.convert || !contest && !(order.activePit && order.epic))) {
    target = structure; label = '集中拆建筑';
  } else if (manageWave && (order.waveState === 'FAST_CRASH') && !commit && (minions.lastHit || minions.nearWave || structure && order.structureCover)) {
    target = minions.lastHit || minions.highWave || minions.wave || minions.nearWave || structure;
    label = target === structure ? '压制塔皮' : '推兵进塔';
    if (target !== structure && target !== minions.lastHit && minions.wave) {
      order.wait = waitForLastHit(ctx, minions.wave);
      if (order.wait || ctx.tick < 12000 && !execute && hp < maxHp * 0.72) order.holdForFarm = true;
    }
  } else if (trade && (commit || !camp || !order.epic) && (commit || !minions.lastHit)) {
    target = focus; label = '集火英雄';
  } else if (jungleSeat && order.reinforce) {
    target = order.focus = order.reinforce; label = '支援交战队友';
  } else if (gankRally) {
    action.move = { mode: 'path_to', target: request.rallyPos };
    action.intentTag = '响应抓人';
    order.guardMove?.(action);
    return action;
  } else if (order.reinforce && !order.epic && request?.intent === 'GANK' &&
      request.targetId === order.reinforce.id && (!laning ||
        order.wave.filter(m => dist(m.position, order.reinforce.position) <= 800).length < 3)) {
    target = order.reinforce; label = '支援交战队友';
  } else if (camp) {
    target = camp; label = order.epic ? '争夺史诗资源' : '清野';
  } else if (minions.lastHit) {
    target = minions.lastHit; label = '补刀';
  } else if (trade) {
    target = focus; label = '对线换血';
  } else if (structure && (structure.kind !== 'turret' || order.structureCover) &&
      (order.siege || dist(here, structure.position) <= range + 100)) {
    target = structure; label = '拆建筑';
  } else if (minions.wave || minions.nearWave && (!laning || order.front && dist(order.front.position, minions.nearWave.position) <= 850) &&
      (!order.baseOpen || dist(here, minions.nearWave.position) <= 1100)) {
    target = minions.shoving ? minions.wave : (minions.highWave || minions.wave || minions.nearWave);
    label = '推线';
    if (minions.wave && !minions.shoving) {
      order.wait = waitForLastHit(ctx, minions.wave);
    }
  } else if (order.bushChase) {
    action.move = walkTo(order.bushChase);
    action.intentTag = '追击消失目标';
    order.guardMove?.(action);
    return action;
  } else if (structure && (order.structureCover || structure.kind !== 'turret')) {
    target = structure; label = '推进';
  }
  let canAttack = false;
  if (target) {
    const radius = target === structure ? 100 : target === camp ? 68 : target.seatId ? 43 : 27;
    const attackRange = target === camp && !order.epic && h.groveInteractionRange ? h.groveInteractionRange :
      target === camp ? Math.min(camp.kind === 'baron' ? 955 : camp.kind === 'voidgrubs' ? 700 : 550, range + radius) : range + radius;
    const d = dist(here, target.position);
    canAttack = d <= attackRange && target.hp > 0 &&
      (target !== camp || camp.kind === 'scuttle' || dist(here, campHome) <= (camp.kind === 'baron' ? 955 : camp.kind === 'voidgrubs' ? 700 : 550));
    order.target = target;
    action.intentTag = label;
    if (canAttack && !h.attackCooldownTicks && !order.wait) {
      action.cast = { slot: 'AA', targetUnitId: target.id };
      if (target === focus && isolatedPoke) tradeUntil = ctx.tick + 24;
    }
    const weave = target === focus && range >= 400 && h.attackCooldownTicks > 0 && !h.attackWindupTicks;
    const melee = weave && order.enemies.find(e => e.attackRange < 400 && dist(here, e.position) < range - 35);
    const yieldBaron = target === camp && camp.kind === 'baron' && order.role !== 'jungle' && range >= 400 &&
      hp < maxHp * 0.8 && d < range - 65 &&
      ctx.allies.some(a => a.hp > a.maxHp * 0.45 && a.stats.attackRange < 400 && dist(a.position, target.position) <= range);
    if (yieldBaron && !h.attackWindupTicks && !action.cast) {
      action.move = { mode: 'step_dir', dir: { x: here.x - target.position.x, y: here.y - target.position.y } };
    } else if (melee) {
      action.move = { mode: 'step_dir', dir: { x: here.x - melee.position.x, y: here.y - melee.position.y } };
    } else if (weave && target.hp < target.maxHp * 0.38 && d >= range - 80 &&
        (target.position.x - here.x) * target.velocity.x + (target.position.y - here.y) * target.velocity.y > 0) {
      action.move = { mode: 'path_to', target: target.position };
    } else if (canAttack && (target !== focus || d <= range + 35 || action.cast)) action.move = { mode: 'stop' };
    else {
      let dest = target === camp && camp.kind !== 'scuttle' && dist(target.position, campHome) > 550 ? campHome : target.position;
      if (!order.cover && tower && !target.seatId && target !== structure && target !== camp) {
        const dt = dist(tower.position, dest);
        if (dt > 0 && dt < 914) dest = { x: round(tower.position.x + (dest.x - tower.position.x) * 914 / dt), y: round(tower.position.y + (dest.y - tower.position.y) * 914 / dt) };
      }
      action.move = { mode: 'path_to', target: dest };
    }
  } else if (request && !(jungleSeat && request.intent === 'GANK') && (pitRally || contractTrade && !waveDanger || (request.intent === 'PUSH_TOWER' ? order.structureCover && dist(here, request.rallyPos) > 260 && dist(request.rallyPos, order.anchor) <= 1400 : !laning && dist(here, request.rallyPos) > 260)))
    action.move = { mode: 'path_to', target: request.rallyPos };
  else if (laning || !structure && !order.pushLane) action.move = { mode: 'path_to', target: order.front?.position || order.staging };
  else if (order.threatTurrets.some(t => t.id === structure?.id)) action.move = { mode: 'stop' };
  // A forward wave, rally or minion can otherwise send us back under the same uncovered turret.
  if (order.guardMove) order.guardMove(action);
  else if (tower && !order.cover && !breakGate && action.move.mode === 'path_to' && dist(action.move.target, tower.position) < 980)
    action.move = { mode: 'stop' };
  if (target === structure && !canAttack && action.move.mode === 'stop' && !action.cast) {
    const clearable = (order.wave || []).find(m => m.hp > 0 && dist(here, m.position) <= max(range + 27, 650) && order.safeFarm?.(m));
    if (clearable) {
      if (dist(here, clearable.position) <= range + 27) {
        if (!h.attackCooldownTicks && !h.attackWindupTicks) action.cast = { slot: 'AA', targetUnitId: clearable.id };
      } else if (order.safeLanding?.(clearable.position)) {
        action.move = { mode: 'path_to', target: clearable.position };
        order.guardMove?.(action);
      }
    }
  }
  return action;
};
module.exports.smiteTarget = (ctx, camp) => {
  const h = ctx.self, damage = h.smiteDamage ?? 490 + 28 * h.level;
  const smiteRange = SMITE_RANGE;
  const inRange = p => hypot(h.position.x - p.x, h.position.y - p.y) <= smiteRange;
  const canSecure = m => m.hp > 0 && m.hp <= damage && inRange(m.position);
  const monsters = ctx.sense.monsters;
  // P0：本方可斩史诗优先，别被后续 monster 过滤漏掉（missedSmiteInPit=1）。
  if (camp && camp.hp > 0 && inRange(camp.position) && canSecure(camp)) return camp;
  return monsters.reduce((a, m) => m.kind === 'voidgrubs' && canSecure(m) &&
    (!a || m.hp < a.hp || m.hp === a.hp && m.id < a.id) ? m : a, undefined) ||
    monsters.find(m => !m.homeSide && m.kind !== 'scuttle' && canSecure(m)) ||
    (camp?.groveReadyInTicks > 0 && camp.hp > 0 && inRange(camp.position) && camp) ||
    (camp && !h.groveInteractionRange && canSecure(camp) && (!camp.homeSide && camp.kind !== 'scuttle' || inRange(jungle.home(camp))) && camp);
};
module.exports.opening = (ctx, openingItem) => shop.opening(ctx, openingItem);
module.exports.reset = (init) => {
  shop.reset(init);
  recall.reset();
  tradeUntil = 0;
  reinforceUntil = 0;
  gankRally = lastReinforce = undefined;
  sampledHp = 0;
  sampledTick = -20;
  jungle.reset?.();
};
