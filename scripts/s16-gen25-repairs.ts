import type { SeatId } from '../packages/protocol/src/index.js';
import type { WorkspaceFiles } from '../packages/sandbox/src/index.js';
import { CLOSING_MODULE_SOURCE } from '../packages/sandbox/src/closing.js';

// Only for the post-match review of the replacement series. These are historical
// observations and changes to the source snapshot, never faults charged to a new game.
export function gen25RepairDebrief(seat: SeatId): string {
  const review: Record<SeatId, string> = {
    B1: 'Offline, allowPassiveClear alternated with farming at 19:46. This strategy is still yours to evaluate.',
    B2: 'Skarner backed away from an Ashe self-buff at 43:29 and Fiddlesticks avoided a burrowed enemy at 04:48. After those fixes, Fiddlesticks still reversed between a wave and the lane anchor for 18.7s at 22:23.65. Inspect how base.js farmLane and majorPush interact when jungle.js alternates between a dragon and no camp.',
    B3: 'Review the handoff between holding and pushing a wave when lane-safety.js changes its decision on adjacent ticks.',
    B4: 'Check lane-safety.js spacing under minion aggro after laning. A low-HP retreat near home could also start an eight-second recall.',
    B5: 'Check shop.js ward purchases with a full inventory and whether vision.js takes over while retreating.',
    R1: 'Previously, base.js could keep walking home even after reaching a visible intruder. Review attacks after returning to defend.',
    R2: 'Review jungle.js rally arrival at the pit rim and base.js attacks while waiting for Smite. At 37:12.75 Amumu alternated between preEpicRally and baronWait for 7.2s as an enemy entered and left vision. At 44:31.70 he waited before spawn at full HP, even as his max HP fell. Distinguish these cases.',
    R3: 'Offline Katarina jumped onto Yasuo during retreat at 07:36 (186/1249 HP) and in a later run at 04:41.70 (149/1047 HP). Check index.js pokeReady clearing hold for a gap closer. Removing that override alone did not prevent the later death. At 01:55.85 Taliyah started teleporting to a gate at 197/735 HP with the enemy in range. Inspect survival.js tpTower and channel interruption. Evaluate these policies yourself.',
    R4: 'Offline Draven on the swapped side attempted ITEM_ACTIVE guardian_angel 240 times with 0 activations, including 37:03–37:12 during retreat. It has the revive passive only. Check both holdStationaryChannel and applySurvivalAndActives in your survival.js. Verify the item definition, your fallback choices and whether this masks your other usable defenses. Repair your code and retain your own target ranking.',
    R5: 'Offline Taric tried Q 243 times over a 13.7s retreat at 02:59.25 without a cast. Shared readiness now checks starlightCharges. Verify your support actions and recall transitions. Also review closing.js and ward movement around fog.',
  };
  return [
    '[GEN 25 REPAIR HISTORY | excluded from current scores]',
    'The archived first game had 169 completed recalls near home across both teams. The shared recall.js reset now checks proximity, purchase eligibility and an exposed base.',
    'Other fixes address immediate sell/rebuy, tower routing, P18 self-buffs vs P19 ground zones, untimed toggle forms, movement overrides after interrupted recalls, ward movement, blocked waves, chasing after Flash while disengaging and camp detours behind walls.',
    `[${seat} REVIEW] ${review[seat]}`,
    'These notes describe earlier builds. Check the current game evidence and write your own changes where warranted.',
  ].join('\n');
}

// A one-time edit of the ten pre-BO5 #26 workspaces. The caller verifies the exact
// installed versions. Do not apply these transformations to subsequent generations.
function section(source: string, from: string, until: string): string {
  const start = source.indexOf(from);
  const end = source.indexOf(until, start + from.length);
  if (start < 0 || end < 0) throw new Error('Missing generation 25 source section ' + from);
  return source.slice(start, end);
}

const originalWardApproach = 'if (approachWard) { action.move=walkTo(aim); mem.checkWard=ctx.tick+1; return; }';

// Transfer only unchanged shared exits, after all private submissions have been
// validated. In particular, keep custom farm returns and ward movement policies.
export function post28SharedControls(files: WorkspaceFiles, template: WorkspaceFiles): WorkspaceFiles {
  let lane = files['lane-safety.js']!;
  let vision = files['vision.js']!;
  const waiting = '\to.holdForFarm=true;\n\treturn {move:!unsafeFarmStep && !crossesRetreat && !blockedSupportStand && !windupTicks && dist(here,stand)>stopTol ? pathTo(stand) : stop(),';
  if (lane.split(waiting).length === 2 && !lane.includes('o.waitingUnderFire?.(ctx)')) {
    const escape = section(template['lane-safety.js']!, '\tif (!support && !holdWave && lastHitOnly && !imm', waiting);
    lane = lane.replace(waiting, escape + waiting);
  }
  const start = 'function vision(ctx,action,o,mem) {\n\tconst h=ctx.self, here=h.position, d=o.dist;\n\t';
  const blocked = start + 'if (wardBlocked(ctx,action,o)) return;';
  if (vision.includes(blocked) && vision.includes(originalWardApproach) &&
      vision.includes("o.role!=='support' && action.move?.mode==='path_to') return true;")) {
    const source = template['vision.js']!;
    vision = vision.replace(blocked, section(source,start,'\n\tconst escort='))
      .replace(originalWardApproach,section(source,'if (approachWard) {','\n\taction.cast=item'));
  }
  return { ...files, 'lane-safety.js': lane, 'vision.js': vision };
}

// Only the shared fragments on the post-series editing copies. A seat with
// its own spacing branch keeps it, including its own movement thresholds.
export function repairPost28Orders(files: WorkspaceFiles, template: WorkspaceFiles): WorkspaceFiles {
  const base = files['base.js']!;
  const radius = 'const radius = target === structure ? 100 : target === camp ? 68 : target.seatId ? 43 : 27;';
  const recall = files['recall.js']!;
  const reset = 'state.spacingTarget = undefined;';
  const stop = 'if (dist(here, target) <= 100 || enemies.length && enemies.every(e =>';
  const spacingStop = 'action.move = distanceToFocus < max(spacingEntry + 100, (focus.attackRange || 550) + 250) && dist(here, safe) > 90 ? walkTo(safe) : stopMove();';
  const fallback = 'function fallBack(ctx, order, low) {';
  const fight = files['teamfight.js']!;
  const flashCheck = "(!o.laneDisengage && !o.holdForFarm || locked==='GANK') && (!o.hold || !(o.enemiesNear>o.alliesNear)) ||";
  // Leave custom chase rules intact, including R2's separate gank and burst checks.
  const sharedChase = fight.split(flashCheck).length === 2;
  const sharedFlank = "if (!target || !(friends.length>=2 || locked==='WOMBO_ENGAGE')) return;";
  const staleFlank = "if (pitId && pitId===flank.pitId && flank.checked<tick-1) return;";
  const farmStop = 'if (exposed(action.move)) action.move=stopMove();';
  const recallState = 'const recallState = recall.state;';
  if (fight.split(farmStop).length !== 2 || base.split(recallState).length !== 2) {
    throw new Error('Unexpected shared wave stop for BO5 #28');
  }
  const fightTemplate = template['teamfight.js']!;
  let combat = fight.replace(farmStop, section(fightTemplate, 'if (exposed(action.move)) {', '\n\t\t\treturn;'));
  if (sharedChase) combat = combat.replace(flashCheck, section(fightTemplate, '(!o.disengaging &&', '\n'));
  if (fight.split(sharedFlank).length === 2 && fight.split(staleFlank).length === 2) {
    combat = combat.replace(sharedFlank, section(fightTemplate, 'if (!target) return;\n\tif (friends.length<2', '\n\tconst cls=mem.selfClass'))
      .replace(staleFlank, section(fightTemplate, 'if (flank.separated &&', '\n'));
  }
  const lane = files['lane-safety.js']!;
  const settled = 'const settled=holdWave ? max(2,speed+1) : 2;';
  const tower = files['tower-safety.js']!;
  const protectedFoe = 'o.protectedFoe = e => inside.some(t => dist(t.position,e.position)<=870 && diveWindow()?.e.id!==e.id);';
  const nearby = 'const protFoes = inside.length ? sense.visibleEnemies.filter(e => e.hp && o.protectedFoe(e)) : [];';
  const enemy = 'const enemy = enemies.find(e => gapTo(e) <= 650);';
  if (tower.split(protectedFoe).length !== 2 || tower.split(nearby).length !== 2 || recall.split(enemy).length !== 2) {
    throw new Error('Unexpected shared mist or stasis checks for BO5 #28');
  }
  if (base.split(spacingStop).length !== 2 || recall.split(fallback).length !== 2 || recall.split('\n\tsafeToRecall,').length !== 2 ||
      base.split(radius).length !== 2 || !base.includes('const keepCamp=camp && !jungleSeat && !epic') ||
      recall.split(reset).length !== 2 || recall.split(stop).length !== 2 || recall.includes('waitSample')) {
    throw new Error('Unexpected shared camp or regroup code for BO5 #28');
  }
  return {
    ...files,
    'base.js': base.replace(radius, section(template['base.js']!, 'if (target===camp && !jungleSeat && !epic)', radius) + radius)
      .replace(recallState, recallState + '\n\torder.waitingUnderFire = recall.waitingUnderFire;')
      .replace(spacingStop, section(template['base.js']!, 'action.move = (recall.waitingUnderFire(ctx)', '\n')),
    'tower-safety.js': tower
      .replace(protectedFoe, section(template['tower-safety.js']!, 'const towerProtected =', '\n\tconst coveredLanding='))
      .replace(nearby, section(template['tower-safety.js']!, "if (action.cast?.slot==='AA' && sense.visibleEnemies.some(", '\n\t\tconst protectedNear=')),
    'teamfight.js': combat,
    'recall.js': recall.replace(enemy, 'if (h.stasisTicks>1) return action;\n\t' + enemy)
      .replace(fallback, section(template['recall.js']!, 'function waitingUnderFire(ctx)', fallback) +
        fallback + (sharedChase ? '\n\torder.disengaging = true;' : ''))
      .replace('\n\tsafeToRecall,', '\n\twaitingUnderFire,\n\tsafeToRecall,')
      .replace(stop, section(template['recall.js']!, 'const underFire=waitingUnderFire(ctx);', '\n\t\t\t\tgapTo(e) > max(850,'))
      .replace(reset, reset + '\n\tstate.waitSample = undefined;'),
    'lane-safety.js': lane.replace(settled, section(template['lane-safety.js']!, 'const settled=holdWave', '\n')),
  };
}

// Only the shared order overrides found in BO5 #27. Keep each player's
// target selection, retreat policy and hand-written combat actions intact.
export function repairPost27Orders(files: WorkspaceFiles, template: WorkspaceFiles): WorkspaceFiles {
  const source = files['base.js']!;
  const line = section(template['base.js']!, '!(hp < maxHp * 0.38 && visibleEnemies.some(', '\n');
  const original = line.replace('visibleEnemies.some(e => e.hp > 0 && ', 'enemies.some(e => ');
  if (source.split(original).length !== 2) throw new Error('Unexpected shared wave coverage check in base.js');
  const base = template['base.js']!;
  const approach = 'const t=order.crossMapTrade || order.conversion;';
  const planner = 'if (!defense && !threatened && hp>maxHp*.45) {';
  const reach = "const reach=range+(t.kind==='turret'||t.kind==='inhibitor'||t.kind==='nexus'?100:68);";
  const prior = approach + '\n\t\tif (t) {\n\t\t\torder.target=t;\n\t\t\t' + reach;
  const declaration = 'let sampledHp = 0, sampledTick = -20;';
  const reset = '\n\tsampledTick = -20;';
  const sync = 'if (order.baronWait && front';
  const move = "return {move:dist(here,target)<85?stopMove():walkTo(target),intentTag:'男爵双路同步'};";
  if ([declaration, planner, prior, reset, sync, move].some(text => source.split(text).length !== 2) || source.includes('conversionStep')) {
    throw new Error('Unexpected shared objective approach in base.js');
  }
  const combat = files['teamfight.js']!;
  const lane = files['lane-safety.js']!;
  const handoff = 'if (distantWave && (catchUp || !inThreatRange(spacingPad+speed)))';
  if (lane.split(handoff).length !== 2) throw new Error('Unexpected shared distant wave handoff in lane-safety.js');
  const shared = template['teamfight.js']!;
  const tower = files['tower-safety.js']!;
  const index = files['index.js']!;
  const resume = 'const {e,enter}=window;';
  const available = 'if (!s.rank || lolRules && kit[slot].passiveOnly) return false;';
  const aim = 'f.cast(slot,undefined,best.position)';
  const cast = 'if (!ready(slot) || (instant && action.instantCast) || (point && dist(origin,point) > range)) return false;';
  if (tower.split(resume).length !== 2 || combat.split(available).length !== 2 || combat.split(cast).length !== 2 || index.split(aim).length !== 2) {
    throw new Error('Unexpected shared tower, skill readiness or wave targeting check');
  }
  const route = 'const route=mem.flank;';
  const arrived = 'o.flankAt=flank.pos;';
  if (combat.split(route).length !== 2 || combat.split(arrived).length !== 2 || combat.includes('route.waitHp')) {
    throw new Error('Unexpected shared flank route in teamfight.js');
  }
  return {
    ...files,
    'base.js': source.replace(original, line)
      .replace(declaration, 'let conversionStep;\n' + declaration)
      .replace(planner, section(base, 'if (threatened && conversionStep?.tick', planner) + planner)
      .replace(prior, section(base, approach, '\n\t\t\treturn {move:gapTo(t)<=reach?'))
      .replace(sync, sync + ' && !conversionStep?.sync')
      .replace(move, section(base, 'conversionStep=dist(here,target)', move) + move)
      .replace(reset, '\n\tconversionStep = undefined;' + reset),
    'lane-safety.js': lane.replace(handoff, section(template['lane-safety.js']!, 'if (distantWave && !catchUp && !holdWave', handoff) + handoff),
    'tower-safety.js': tower.replace(resume, 'exitPoint = undefined;\n\t\t\t' + resume),
    'index.js': index.replace(aim, "f.cast(slot,skill.targeting==='unit'?best:undefined,best.position)"),
    'teamfight.js': combat
      .replace(available, section(shared, 'if (!s.rank || lolRules && (kit[slot].passiveOnly', '\n'))
      .replace(cast, cast + '\n\t\t' + section(shared, "if (lolRules && cid === 'yasuo' && slot === 'E'", '\n'))
      .replace(route, section(shared, route, '\n\t\tif (!route ||'))
      .replace(arrived, section(shared, arrived, '\n\t}')),
  };
}

// The new early call can enter a seat's keepSpacing before the shared support
// check. At that point holdWave is false, so watched and blocked are false.
export function post27SharedControls(files: WorkspaceFiles, template: WorkspaceFiles): WorkspaceFiles {
  const lane = files['lane-safety.js']!;
  const edge = 'const distantWave=gapTo(nearest)>(catchUp ? 4800 : 1500);';
  const late = 'const blocked=watched && !canLh && !o.spikeLead &&';
  if (lane.split(edge).length !== 2 || lane.split(late).length !== 2 || lane.includes('let blocked=')) {
    throw new Error('Unexpected BO5 #27 lane spacing source');
  }
  const combat = files['teamfight.js']!;
  const sight = 'const zone=sense.activeSkillshots.find(s=>zoneDanger(s,0));';
  const resume = '\n\tif (!zone && !threat && mem.retreat?.zoneId)';
  if (combat.split(sight + resume).length !== 2 || combat.includes('mem.lastZone')) {
    throw new Error('Unexpected BO5 #27 field visibility check');
  }
  return {
    ...files,
    'lane-safety.js': lane.replace(edge, 'let blocked=false;\n\t' + edge).replace(late, late.slice('const '.length)),
    'teamfight.js': combat.replace(sight, section(template['teamfight.js']!, sight, resume)),
  };
}

// Apply only to the shared helpers still present in the ten Gen 26 submissions.
// Keep the seat-specific targeting checks and the original recorded workspaces.
export function postSeriesCastReadiness(files: WorkspaceFiles, template: WorkspaceFiles): WorkspaceFiles {
  const fight = template['teamfight.js']!;
  const recall = template['recall.js']!;
  const sustain = template['survival.js']!;
  const change = (src: string, before: string, after: string) => {
    const i = src.indexOf(before);
    if (i < 0 || src.indexOf(before, i + 1) >= 0) throw new Error('Unexpected Gen 26 readiness helper: ' + before);
    return src.slice(0, i) + after + src.slice(i + before.length);
  };
  const line = (src: string, start: string) => section(src, start, '\n');
  const marker = 'function threatens(shot,side,point,ticks)';
  let combat = change(files['teamfight.js']!, marker, section(fight, 'function movementLocked(', marker) + marker);
  combat = change(combat, '{threatens,offset,dist,', '{threatens,movementLocked,mobilityBlocked,offset,dist,');
  combat = change(combat, 'if (s.charges === 0 || s.cooldownTicks) return false;', line(fight, 'if (s.charges === 0 || s.cooldownTicks || mobilityBlocked('));
  const assignCast = "action[instant ? 'instantCast' : 'cast'] = {slot,";
  combat = change(combat, assignCast, section(fight, 'const fullDash=point', assignCast) + assignCast);
  const flankAt = 'o.flankAt=flank.pos;';
  combat = change(combat, 'o.flankAt=mem.flank.pos;', section(fight, 'const flank=mem.flank, pitId=', flankAt) + flankAt);
  let entry = files['index.js']!;
  if (!combat.includes('const meleeDanger=(e,extra)=>')) {
    const old = section(combat, 'const threat=foes.find(e=>(e.attackRange || 125)<350', 'const retreat=mem.retreat;');
    combat = change(combat, old, section(fight, 'const meleeDanger=(e,extra)=>', 'const retreat=mem.retreat;'));
    entry = change(entry, 'order.zoneEdge.radius+200', 'order.zoneEdge.distance');
  }
  const teleport = 'const readyTeleport=h=>';
  // The old copy declares the lazy teleport helper above the require.
  let r = change(files['recall.js']!, "const threatens = require('./teamfight').threatens;\n", '');
  r = change(r, teleport, line(recall, 'const {threatens,movementLocked,mobilityBlocked}') + '\n' + teleport);
  r = change(r, 'const readyTeleport=h=>h.summoners.findIndex(', 'const readyTeleport=h=>movementLocked(h) || h.silencedTicks>1 ? -1 : h.summoners.findIndex(');
  const left = 'const left = h.recallTicksRemaining;';
  r = change(r, left, line(recall, 'if (movementLocked(h)) return false;') + '\n\t' + left);
  const flash = "s.spell==='flash' && !movementLocked(h) && !(h.silencedTicks>1)";
  r = r.includes("order.role!=='bot' && s.spell==='flash'")
    ? change(r, "order.role!=='bot' && s.spell==='flash'", "order.role!=='bot' && " + flash)
    : change(r, "['exhaust', 'flash'].includes(s.spell)", "(s.spell==='exhaust' || " + flash + ')');
  const skill = 'if (!skillState.rank || skillState.cooldownTicks ||';
  r = change(r, skill, line(recall, skill + ' skillState.charges===0'));
  const potion = 'h.hp < h.maxHp*0.68 && !(h.potionTicksRemaining > 0)) {';
  const wave = 'function waveClear(ctx,action,order,mem,f) {';
  // Preserve each seat's own micro and retreat logic between these two points.
  const swap = "if (inFaceFoe && f.enemy && order.target?.lane && action.cast?.slot === 'AA') {";
  const ignite = "const ignite = summoner(h,['ignite']);";
  entry = change(entry, swap, section(template['index.js']!, 'const laneAttack=inFaceFoe', '\n\t\t\t\t\t\tdelete action.cast;'));
  entry = change(entry, ignite, section(template['index.js']!, 'if (laneAttack && !order.hold', ignite) + ignite);
  const approach = 'spot = toward(p.pos, h.position, h.stats.attackRange + STRUCTURE_RADIUS - 40);';
  const finish = 'function finish(ctx,action,order,mem) {';
  const matchStart = 'onMatchStart(init) { macro.reset?.();';
  const reference = template['index.js']!;
  const motion = 'const blockedZone=order.kiteOut';
  entry = change(entry, finish, section(reference, 'function crossesHazard(', finish) + finish);
  entry = change(entry, matchStart, section(reference, 'blocksApproach(ctx,goal)', matchStart) + matchStart);
  entry = change(entry, section(entry, 'if (order.zoneEdge &&', motion), section(reference, 'if (order.zoneEdge) {', motion));
  let closing = change(files['closing.js']!, 'const ' + approach, section(CLOSING_MODULE_SOURCE, 'let ' + approach, '\n\treturn merge('));
  closing = change(closing, 'return convert(ctx, raw, mem) || raw;', section(CLOSING_MODULE_SOURCE, 'const converted = convert(', '\n\t};'));
  const lane = files['lane-safety.js']!;
  const spacing = template['lane-safety.js']!;
  const step = 'let unsafeFarmStep=false;';
  // Keep the author's own farmEdge and attack-window calculations.
  const beforeStep = change(lane, section(lane, 'const checkNumbers=', step), section(spacing, 'const risksStand=', step));
  // Defer only the common ward approach until the existing reservation and cap
  // checks pass. Keep each author's distance, role and alternative ward logic.
  const ward = template['vision.js']!;
  const place = 'action.cast=item ? activate(item.itemId,aim)';
  const checks = section(ward, "if (aim && item?.itemId==='control_ward' && o.role==='support' &&", 'if (approachWard)');
  let vision = files['vision.js']!;
  if (vision.includes(checks + place)) {
    const move = ') { action.move=walkTo(aim); mem.checkWard=ctx.tick+1; return; }';
    const walk = section(vision, 'if (aim && d(aim,here)>', move);
    vision = change(vision, 'let aim,best=Infinity;', line(ward, 'let aim,best=Infinity,approachWard='));
    vision = change(vision, walk + move, 'approachWard=' + walk.slice('if ('.length) + ';');
    vision = change(vision, place, originalWardApproach + '\n\t' + place);
  }
  return {
    ...files, 'teamfight.js': combat, 'recall.js': r, 'vision.js': vision,
    'index.js': change(entry, wave, wave + '\n\t' + line(template['index.js']!, "if (action.cast?.slot==='AA' && ctx.sense.structures.some(")),
    'closing.js': closing,
    'lane-safety.js': change(beforeStep, line(lane, 'unsafeFarmStep=enemies>allies'), line(spacing, 'unsafeFarmStep=enemies>allies')),
    'survival.js': change(files['survival.js']!, potion, section(sustain, '!h.stunnedTicks && !h.suppressedTicks && !h.tauntedTicks', potion) + potion),
  };
}

// The rematch and the baseline replay exposed conflicts in the shared movement helpers.
// Only change the matching fragments, preserving individual checks such as B4's spacing cap.
export function postRematchMovement(files: WorkspaceFiles, template: WorkspaceFiles): WorkspaceFiles {
  const lane = files['lane-safety.js']!;
  const fight = files['teamfight.js']!;
  const entry = files['index.js']!;
  const macro = files['macro.js']!;
  const base = files['base.js']!;
  const collect = 'if (collectAt && !defense && !epic && !siege && !request &&';
  const oldCollect = collect + ' (!camp || camp.hp===camp.maxHp) &&';
  const collectWave = section(template['base.js']!, 'const keepCamp=camp &&', '\n\t\t\t(!focus || !execute');
  const reserve = 'if (tick<24000) for (const a of carriers) ';
  const oldReserve = reserve + 'if (counts[native(a)]>=3) assign(native(a),a);';
  const reserveWave = section(template['macro.js']!, reserve, '\n\t\tfor (const l of laneOrder) {');
  const start = 'function spPt(origin,dx,dy) {';
  const point = 'const p=point(origin.x+dx*step/length,origin.y+dy*step/length);';
  const exposed = 'const exposed=unsafe(here);';
  const oldStep = section(lane, start, point);
  const step = section(template['lane-safety.js']!, exposed, point);
  const oldSpacing = 'return keepSpacing(spacing && (exposed || cutOffPartner || dist(here,spacing)>2)';
  const spacing = section(template['lane-safety.js']!, 'const settled=holdWave', ' ? pathTo(spacing)');
  const handoff = (src: string) => section(src, 'const closeRetreat=', 'if (!catchUp && o.request && !imm)');
  const crossing = (src: string) => section(src, 'const crossesRetreat=', src.includes('const risksStand=') ? 'const risksStand=' : 'const checkNumbers=');
  const oldZone = section(fight, 'const threat=foes.find(e=>(e.attackRange || 125)<350', 'const retreat=mem.retreat;');
  const zone = section(template['teamfight.js']!, 'const meleeDanger=(e,extra)=>', 'const retreat=mem.retreat;');
  const approach = (source: string) => section(source, 'const approaching=foes.some(', 'const approach=o.zoneAt');
  const oldApproach = approach(fight);
  const entrance = approach(template['teamfight.js']!);
  const guard = 'order.guardMove?.(action);';
  // The historical editing copy precedes the closing module's final action check.
  const edge = `if (order.zoneEdge && action.move?.mode==='path_to') {
				const p=h.position, goal=action.move.target, leg=ctx.nav.findPath(p,goal)[0] || goal;
				const step=min(1,(h.stats.moveSpeed/10+2)/(order.dist(p,leg) || 1));
				const next={x:p.x+(leg.x-p.x)*step,y:p.y+(leg.y-p.y)*step};
				if (order.dist(next,order.zoneEdge.center)<=order.zoneEdge.distance) action.move=stopMove();
			}
			` + section(template['index.js']!, 'const blockedZone=order.kiteOut', '\n\t\t\tconst message = signal');
  if (!lane.includes(exposed) || !oldZone.includes('mem.retreat=') || !entry.includes(guard) ||
      !macro.includes(oldReserve) || !reserveWave.includes('homeHalf(fronts[l])') ||
      !base.includes('let waveMarch,') || !base.includes('waveMarch = gankRally =') ||
      !base.includes(oldCollect) || !collectWave.includes('gapTo(camp)>=dist(here,collectAt)') ||
      !oldApproach.includes('friends.length>=2 &&') || !entrance.includes('mem.chokeStep') ||
      section(entry, 'if (order.kiteOut)', guard) !== section(template['index.js']!, 'if (order.kiteOut)', 'if (order.zoneEdge) {'))
    throw new Error('Unexpected movement helper in the rematch workspace');
  return {
    ...files,
    'lane-safety.js': lane.replace(exposed + '\n\t\t', '').replace(oldStep, step).replace(oldSpacing, spacing)
      .replace(handoff(lane), handoff(template['lane-safety.js']!))
      .replace(crossing(lane), crossing(template['lane-safety.js']!)),
    'teamfight.js': fight.replace(oldZone, zone).replace(oldApproach, entrance),
    'index.js': entry.replace(guard, edge),
    'macro.js': macro.replace(oldReserve, reserveWave),
    'base.js': base.replace('let waveMarch,', 'let waveMarch, siegeCamp,')
      .replace('waveMarch = gankRally =', 'waveMarch = siegeCamp = gankRally =')
      .replace(oldCollect, collectWave),
  };
}

function repairShop(seat: SeatId, text: string, template: string): string {
  const helpers = section(template, 'const boughtHere =', 'function purchase(');
  const full = '  if (!free && goals.length) {';
  const reset = '  buyAttempts.clear();\n  lastShopBag';
  let shop = text
    .replace(section(text, 'function recordOrder(', 'function purchase('), helpers.replaceAll('\t', '  '))
    .replace('function purchase(ctx, order, openingItem) {', '$&\n  const replacement = startVisit(ctx, order);\n  if (replacement) return replacement;')
    .replace('  let blockedCost = Infinity;\n', '')
    .replace('      if (!index && !free) blockedCost = Math.min(blockedCost, cost);\n', '')
    .replace(reset, '  boughtHere.clear();\n  lastShopTick = replaceSlot = undefined;\n' + reset);

  // Ward priority is useful during an objective window, but it must never sell a
  // component or take the only remaining slot before the core purchase.
  if (seat === 'B5') shop = shop.replace(section(shop, "  if (!free && order.role==='support'", full), '');
  if (seat === 'B2') shop = shop.replace(section(shop, "  if (h.lolRules && order.role==='jungle' && h.level>=4 && !free", full), '');
  if (seat === 'R2') {
    shop = shop.replace(section(shop, '  const objectiveWindow = inObjectiveWindow;', '  // P0：资源窗口前'), '')
      .replace(section(shop, '  // P0：资源窗内六格满装', '  // 真眼窗口按实际史诗'), '')
      .replace('      inObjectiveWindow &&', '      inObjectiveWindow && inventory.filter(s => !s).length > 1 &&');
  }
  if (seat === 'B4') shop = shop.replace('reserveWard && free &&', 'reserveWard && inventory.filter(s => !s).length > 1 &&');
  shop = shop.replace(section(shop, full, '\n  }'), full + '\n    const sale = makeRoom(ctx, order, goals[0], completed);\n    if (sale) return sale;');
  if (shop.includes('blockedCost') || !shop.includes('lastShopTick = replaceSlot = undefined;')) throw new Error('Unexpected shop in ' + seat);
  return shop;
}

function repairBase(seat: SeatId, text: string, template: string): string {
  const end = "\t\tlabel = '守卫高地';";
  let base = text.replace(section(text, '\t\tconst safeFocus = focus && dist(focus.position, fountain)', end),
    section(template, '\t\tconst intruder = visibleEnemies.', end));
  const syncEnd = '\t\t\treturn {move:dist(here,target)<85?stopMove():walkTo(target),intentTag:';
  base = base.replace(section(text, '\t\t\tconst target=d>2400?front.position:point;', syncEnd),
    section(template, '\t\t\tlet target=d>2400?front.position:point;', syncEnd));
  if (seat === 'R1') {
    base = base.replace('if (defense && !breakGate && (order.criticalBase',
      'if (defense && !breakGate && dist(here, fountain) > 3200 && gapTo(defense) > 1500 && (order.criticalBase');
  }
  // Smite is checked before approach. Inside its range keep attacking until the
  // monster is executable, including on the B2 steal and R2 urgent-epic paths.
  base = base.replace('gapTo(camp) > 500 &&', 'gapTo(camp) > 550 &&')
    .replace('!peelFirst && pitGap > 0 &&', '!peelFirst && pitGap > 550 &&');
  const hold = seat === 'R2' ? '\t\tif (camp && epic && camp.hp > 0 && camp.hp <= smiteDamage * 4' :
    "\t\tif (camp?.kind === 'voidgrubs' && camp.hp > 0 && camp.hp <=";
  return base.replace(section(base, hold, '\n\t}\n\tconst outnumbered') + '\n', '');
}

function repairMidEntry(source: string): string {
  const recovery = section(source, '\t\t\t\tconst h = ctx && ctx.self;', '\t\t\t} catch (e) {}');
  return source.replace('\tlet tickImpl;\n', '').replace('\ttickImpl = (ctx) => agent.tickBody(ctx);\n', '')
    .replace(section(source, '\t\t\tlet raw = {};', '\t\t\treturn out;\n\t\t},\n\t\ttickBody(ctx)'),
      '\t\t\tconst out = safeAction(agent.tickBody(ctx));\n' + recovery.replace(/^\t/gm, ''));
}

// Keep the seats' own shop, low-health and defense rules. All ten inherited a
// separate post-fight reset that could bypass the leaving-shop and build checks.
export function repairGen25Endgame(seat: SeatId, files: WorkspaceFiles, baseline: WorkspaceFiles): WorkspaceFiles {
  const entry = 'function postWaveRecall(ctx, order, camp, jungleSeat, stayForWave, hasLanePotion, pitRally) {';
  const shelter = (src: string) => section(src, 'if (dist(here,shelter)>100)', '\n\t}\n');
  const recall = files['recall.js']!
    .replace(shelter(files['recall.js']!), shelter(baseline['recall.js']!))
    .replace('if (!left && (tick < retryRecallAt', 'if (!left && (o.nearFountain || tick < retryRecallAt')
    .replace(entry, '$&\n\tif (order.nearFountain) return;')
    .replace('order.resetAfterWave && ', '$&canBuy && !order.baseOpen && ')
    .replace('if (order.nearFountain || bot &&', 'if (bot &&');
  if (!recall.includes('if (!left && (o.nearFountain || tick < retryRecallAt') ||
      !recall.includes(entry + '\n\tif (order.nearFountain) return;') || !recall.includes('order.resetAfterWave && canBuy && !order.baseOpen'))
    throw new Error('Unexpected post-wave recall in ' + seat);
  const breath = (source: string) => section(source, '    const nearby = u => {',
    "\n  }\n  if (h.championId === 'caitlyn' && h.skills.R.charging)");
  const survival = files['survival.js']!.replace("if (h.championId==='tryndamere' && s==='Q'",
    "if (st.charges===0 || h.championId==='taric' && s==='Q' && h.stacks?.starlightCharges===0) continue;\n      $&");
  // An affordable recipe can still be locked, e.g. before Magical Footwear arrives.
  const shop = files['shop.js']!
    .replace(") return { op: 'buy', itemId: goal };", " && ctx.shop.canBuy(goal, h.gold)) return { op: 'buy', itemId: goal };")
    .replace(") return { op: 'buy', itemId: id };", " && ctx.shop.canBuy(id, h.gold)) return { op: 'buy', itemId: id };");
  if (!shop.includes("ctx.shop.canBuy(goal, h.gold)) return") || !shop.includes("ctx.shop.canBuy(id, h.gold)) return"))
    throw new Error('Unexpected shop order in ' + seat);
  const eligibility = section(baseline['teamfight.js']!, "(!o.laneDisengage && !o.holdForFarm || locked==='GANK')", '\n\tconst force=e=>');
  const fight = files['teamfight.js']!
    .replace("if (lolRules && cid === 'samira' && slot", "if (lolRules && cid === 'taric' && slot === 'Q' && h.stacks?.starlightCharges === 0) return false;\n\t\t$&")
    .replace('!o.hold || !(o.enemiesNear>o.alliesNear) || e.hp+e.shield<=burst(e));', eligibility)
    .replace("['P18','P19'].includes(s.primitiveId)", "s.primitiveId==='P19'")
    .replace('e.transformedUntil>tick && gap(e)<=950', 'e.transformedUntil>tick && e.transformedUntil<Number.MAX_SAFE_INTEGER && gap(e)<=950');
  if (!survival.includes('starlightCharges===0') || !fight.includes('starlightCharges === 0'))
    throw new Error('Unexpected healing charge check in ' + seat);
  if (!fight.includes(eligibility) || !fight.includes('e.transformedUntil<Number.MAX_SAFE_INTEGER && gap(e)<=950') ||
      !fight.includes("const zone=sense.activeSkillshots.find(s=>s.side!==o.side && s.primitiveId==='P19'"))
    throw new Error('Unexpected zone avoidance in ' + seat);
  const wardStart = 'function wardBlocked(ctx,action,o) {\n\tconst h=ctx.self;\n';
  const wardGuard = section(baseline['vision.js']!, wardStart, '\treturn !h.lolRules');
  if (!files['vision.js']!.includes(wardStart)) throw new Error('Unexpected ward guard in ' + seat);
  const camp = files['jungle.js']!.replace('order.canDive(position) && order.safeFarmPath(position,55);',
    'order.canDive(position) && order.safeFarmPath(position,55) && reachableInvade(ctx,m,dist,1350);');
  if (camp === files['jungle.js'] || !camp.includes('function reachableInvade('))
    throw new Error('Unexpected camp approach in ' + seat);
  const updated = {
    ...files,
    'teamfight.js': fight,
    'vision.js': files['vision.js']!.replace(wardStart, wardGuard),
    'jungle.js': camp,
    'recall.js': recall,
    'shop.js': shop,
    'closing.js': CLOSING_MODULE_SOURCE,
    'survival.js': survival.replace(breath(survival), breath(baseline['survival.js']!.replaceAll('\t', '  '))),
  };
  if (seat !== 'R2') return updated;
  // R2 stops within 140 units of the rally point. A point on the outer rim
  // can still be more than 1150 units from the pit when movement stops.
  const original = updated['jungle.js'];
  const point = section(original, 'order.preEpicRally = ', '\n\t\t\tbreak;');
  const jungle = original.replace(point, point.replace('order.preEpicRally = ', 'const rally = ') +
    '\n\t\t\tif (dist(h.position,rally) <= 140) { rallyUntil = t+600; continue; }\n\t\t\torder.preEpicRally = rally;');
  return { ...updated, 'jungle.js': jungle };
}

export function repairGen25Seat(seat: SeatId, files: WorkspaceFiles, baseline: WorkspaceFiles): WorkspaceFiles {
  // Keep each seat's ordering of exposed targets, including R4's control and mark scores.
  const pick = (text: string) => section(text, '\tconst victim=open.sort(', '\tconst force=e=>');
  const previous = pick(files['teamfight.js']!);
  const fromTemplate = pick(baseline['teamfight.js']!);
  const eligible = fromTemplate.slice(fromTemplate.indexOf('.find('));
  if (!previous.endsWith('[0];\n') || !eligible.startsWith('.find(')) throw new Error('Unexpected target selection in ' + seat);
  // R4 also has a custom facecheck sort. Only replace the handling after it selects a target.
  const trap = section(baseline['teamfight.js']!, '\t\tif (o.secure || o.defense || o.siege', '\t\treturn;\n\t}');
  const flank = "\telse if (action.intentTag!=='脱战补给') {\n\t\tconst route=mem.flank;";
  const fight = files['teamfight.js']!.replace(previous, previous.replace(/\[0\];\n$/, eligible))
    .replace('\telse {\n\t\tconst route=mem.flank;', flank)
    .replace('\t\tif (face) force(face); else o.ambushHoldFire=true;\n', trap);
  if (!fight.includes(trap) || !fight.includes(flank)) throw new Error('Unexpected ambush or flank in ' + seat);
  // Fresh sight of an empty camp takes precedence over an expired estimate.
  const campMemory = (text: string) => section(text, '\t\tconst campIntel =', "\t\tif (kind === 'voidgrubs' && (t >=");
  const campRule = (text: string) => section(text, '\t\tif (hp === 0 && !objective && t >= spawn', '\t\tconst invited =');
  const pointDash = "\t\t\tif (p.id === 'P07' || p.id === 'P14') { action.cast = { slot, targetPos: target }; break; }";
  const unitDash = section(baseline['recall.js']!, "\t\t\tif (p.id === 'P07' && skill.targeting === 'unit')", pointDash);
  if (!files['recall.js']!.includes(pointDash)) throw new Error('Unexpected retreat in ' + seat);
  const updated = repairGen25Endgame(seat, {
    ...files,
    'jungle.js': files['jungle.js']!
      .replace(campMemory(files['jungle.js']!), campMemory(baseline['jungle.js']!))
      .replace(campRule(files['jungle.js']!), campRule(baseline['jungle.js']!)),
    'teamfight.js': fight,
    'recall.js': files['recall.js']!.replace(pointDash, unitDash + pointDash),
    'tower-safety.js': baseline['tower-safety.js']!,
    'base.js': repairBase(seat, files['base.js']!, baseline['base.js']!),
    'shop.js': repairShop(seat, files['shop.js']!, baseline['shop.js']!),
  }, baseline);
  if (seat === 'B4') {
    // Keep B4's close last-hit spacing. Once laning ends, don't wait in range of a
    // wave focusing us when no allied minion tanks and no last hit is due this cycle.
    const lane = files['lane-safety.js']!;
    const gap = section(lane, '\tconst rangedGap=', '\tconst standGap=');
    if (!gap.startsWith('\tconst rangedGap=(aggro>0')) throw new Error('Unexpected ranged spacing in B4');
    return {
      ...updated,
      'lane-safety.js': lane.replace(gap, gap.replace('const rangedGap=',
        'const rangedGap=!lanePhase && kiteWave && aggro>=3 && nextWindow>period ? max(480,range+160) : ')),
    };
  }
  if (seat !== 'R3') return updated;
  const targeting = section(fight, '\tconst engageRange =', '\tconst ally =');
  const afterHelpers = '\tconst recent = mem.proposalTick';
  return {
    ...updated,
    'teamfight.js': updated['teamfight.js']!.replace(targeting, '').replace(afterHelpers, targeting + afterHelpers),
    'index.js': repairMidEntry(files['index.js']!),
  };
}
