const epicKinds = ['baron','elemental_dragon','elder_dragon','herald','voidgrubs'];
let pushId;
const knownAtLock = new Set(), attempted = new Set();
function tacticFor(ctx, order, target, boss, invited) {
  const s = ctx.self, d = order.dist;
  let combos = {};
  try { combos = ctx.tactics?.findComboWindows?.() || {}; } catch (err) { combos = {}; }
  const seatOf = a => typeof a === 'string' ? a : a?.seatId;
  const van = (combos.vanguardAllies || []).map(seatOf).find(id => invited.includes(id));
  const focus = ctx.playbook?.objectiveFocus;
  if (boss) {
    const valued = boss.kind === 'baron' || boss.kind === 'elder_dragon' ||
      focus === 'dragon_soul_first' && boss.kind === 'elemental_dragon' || focus === 'herald_plates_first' && (boss.kind === 'herald' || boss.kind === 'voidgrubs');
    return van && valued ? {tactic:'WOMBO_ENGAGE',needTag:'KNOCKUP_CHAIN',anchorSeat:van} : {};
  }
  const hurt = ctx.allies.filter(a => a.hp > 0 && a.hp < a.maxHp*0.45 && d(a.position,s.position) <= 1200 && invited.includes(a.seatId))
    .sort((a,b) => a.hp/a.maxHp-b.hp/b.maxHp)[0];
  if (hurt) return {tactic:'PEEL_CARRY',needTag:'BALL_OR_BUFF_DELIVERY',anchorSeat:hurt.seatId};
  if (target === order.focus && s.hp < s.maxHp*0.55 && order.alliesNear >= 2) {
    const bait = ctx.allies.filter(a => a.hp > a.maxHp*0.6 && invited.includes(a.seatId))
      .sort((a,b) => d(a.position,s.position)-d(b.position,s.position))[0];
    if (bait) return {tactic:'BAIT_TRAP',anchorSeat:bait.seatId};
  }
  if (van && target === order.focus) return {tactic:'WOMBO_ENGAGE',needTag:'KNOCKUP_CHAIN',anchorSeat:van};
  return {};
}
module.exports = (ctx, order) => {
    const s = ctx.self, threat = order.focus, c = ctx.comms.activeContract, dist = order.dist;
    if (order.longGank && c?.status==='PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId===s.seatId))
      return {kind:'REJECT',proposalId:c.proposalId,reason:'WAVE_TRAPPED'};
    if (!s.hp) return;
    if (c?.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r=>r.seatId===s.seatId)) {
      const reason = s.hp < s.maxHp*0.42 || (['mana','energy'].includes(s.resourceType) && (s.resource ?? s.mana) < 20) ? 'LOW_HP_MP' :
        (order.defense && c.request.kind === 'PROPOSE' && ['CONTEST_DRAGON','START_BARON'].includes(c.request.intent) || order.laneDuty && c.request.kind === 'PROPOSE' && c.request.intent === 'CONTEST_DRAGON' && dist(s.position,c.request.rallyPos) > 5500) ? 'WAVE_TRAPPED' : c.request.kind === 'PROPOSE' && !['CONTEST_DRAGON','START_BARON'].includes(c.request.intent) &&
          dist(s.position,c.request.rallyPos)>4500 && c.request.tactic !== 'CROSS_MAP_SYNC' ? 'WAVE_TRAPPED' : undefined;
      return reason ? {kind:'REJECT',proposalId:c.proposalId,reason} :
        {kind:'ACK',proposalId:c.proposalId,readyInTicks:Math.min(20,s.attackCooldownTicks)};
    }
    const push = c?.status === 'LOCKED_CONTRACT' && c.request.kind === 'PROPOSE' && c.request.intent === 'PUSH_TOWER';
    if (pushId !== (push && c.proposalId)) {
      pushId = push && c.proposalId;
      knownAtLock.clear(); attempted.clear();
      if (push && ctx.tick <= c.lockedTick+1) {
        for (const m of ctx.sense.monsters) if (m.hp > 0 && epicKinds.includes(m.kind)) knownAtLock.add(m.id);
      }
    }
    if (ctx.tick < ctx.comms.nextInitiationTick || c && (!push || ctx.tick < c.executeTick+60)) return;
    if (push) {
      const danger = ctx.sense.visibleEnemies.find(e => e.hp > 0 && dist(s.position,e.position) <= Math.max(750,(e.attackRange || 550)+200));
      if (danger && s.hp < s.maxHp*0.42 && ctx.allies.some(a => a.hp > 0 && dist(s.position,a.position) <= 3500))
        return {kind:'SOS',threatId:danger.id};
      if (order.defense) return;
      const fresh = ctx.sense.monsters.filter(m => m.hp > 0 && epicKinds.includes(m.kind) && !knownAtLock.has(m.id) && !attempted.has(m.id))
        .sort((a,b) => dist(s.position,a.position)-dist(s.position,b.position));
      for (const m of fresh) {
        const invitedSeats = ctx.allies.filter(a => a.hp > a.maxHp*0.4 && dist(a.position,m.position) <= 4200).map(a => a.seatId);
        if (!invitedSeats.length) continue;
        attempted.add(m.id);
        return {kind:'PROPOSE',intent:m.kind.endsWith('dragon') ? 'CONTEST_DRAGON' : 'START_BARON',
          rallyPos:m.position,targetId:m.id,etaTicks:12,invitedSeats};
      }
      return;
    }
    if (threat && s.hp < s.maxHp*0.42) return {kind:'SOS',threatId:threat.id};
    const boss = !order.defense && order.obj && ['baron','elemental_dragon','elder_dragon','herald','voidgrubs'].includes(order.obj.kind) ? order.obj : undefined;
    const passiveHold = order.lanePhase && order.role !== 'support' && (order.hold || order.holdForFarm || order.avoidTrade || order.declinedTrade || order.laneDisengage);
    const pick = threat && (order.enemiesNear < order.alliesNear || threat.hp < threat.maxHp*0.55);
    const target = boss || (pick && threat) || (order.structureCover && order.structure);
    if (!target) return;
    const respondRange = a => target === threat ? (s.lolRules && a.seatId[1] === '2' ? 4200 : 2000) : boss?.kind === 'elemental_dragon' && ctx.tick < 24000 ? 5400 : 4200;
    const localObjective = boss && (boss.kind === 'herald' || boss.kind === 'voidgrubs');
    const teamObjective = boss && !localObjective && !(boss.kind === 'elemental_dragon' && ctx.tick < 24000);
    const invited = ctx.allies.filter(a=>teamObjective || a.hp>a.maxHp*0.4 && dist(a.position,target.position)<respondRange(a))
      .sort((a,b)=>dist(a.position,target.position)-dist(b.position,target.position)).slice(0,teamObjective ? 4 : boss?.kind === 'elemental_dragon' && ctx.tick < 24000 ? 3 : 2).map(a=>a.seatId);
    if (target === threat && passiveHold && !invited.some(id => id[1] !== '5')) return;
    if (invited.length) return {kind:'PROPOSE',intent:boss ? (boss.kind==='baron' || localObjective?'START_BARON':localObjective?'PUSH_TOWER':'CONTEST_DRAGON') :
      target===threat?'GANK':'PUSH_TOWER',rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats:invited,...tacticFor(ctx,order,target,boss,invited)};
  };
