const epicKinds = ['baron','elemental_dragon','elder_dragon','herald','voidgrubs'];
let pushId, lastIntent, lastTargetId, intentHoldUntil = 0;
const knownAtLock = new Set(), attempted = new Set();
module.exports = (ctx, order) => {
    const s = ctx.self, threat = order.focus, c = ctx.comms.activeContract, dist = order.dist;
    if (order.longGank && c?.status==='PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId===s.seatId))
      return {kind:'REJECT',proposalId:c.proposalId,reason:'WAVE_TRAPPED'};
    if (!s.hp) return;
    if (order.defense && c?.request && ['CONTEST_DRAGON','START_BARON','INVADE_BUFF'].includes(c.request.intent)) {
      if (c.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId===s.seatId))
        return {kind:'REJECT',proposalId:c.proposalId,reason:'WAVE_TRAPPED'};
      lastIntent = lastTargetId = undefined; intentHoldUntil = 0;
      return;
    }
    if (c?.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r=>r.seatId===s.seatId)) {
      const reason = s.hp < s.maxHp*0.42 || (['mana','energy'].includes(s.resourceType) && (s.resource ?? s.mana) < 20) ? 'LOW_HP_MP' :
        (order.defense && c.request.kind === 'PROPOSE' && ['CONTEST_DRAGON','START_BARON'].includes(c.request.intent) || order.laneDuty && c.request.kind === 'PROPOSE' && c.request.intent === 'CONTEST_DRAGON' && dist(s.position,c.request.rallyPos) > 5500) ? 'WAVE_TRAPPED' : c.request.kind === 'PROPOSE' && !['CONTEST_DRAGON','START_BARON'].includes(c.request.intent) &&
          dist(s.position,c.request.rallyPos)>4500 ? 'WAVE_TRAPPED' : undefined;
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
      if (order.defense) { lastIntent = lastTargetId = undefined; intentHoldUntil = 0; return; }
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
    const pick = threat && (order.enemiesNear < order.alliesNear || threat.hp < threat.maxHp*0.55);
    let target = boss || (pick && threat) || (order.structureCover && order.structure);
    if (!target) return;
    // 90-tick intent lock with hysteresis: stop the boss/threat/structure ping-pong (60 flips).
    if (ctx.tick < intentHoldUntil && lastTargetId && target.id !== lastTargetId) {
      const held = [boss, pick && threat, order.structureCover && order.structure].find(u => u && u.id === lastTargetId);
      if (held) target = held;
    }
    if (boss && target === threat && lastTargetId === boss.id && ctx.tick < intentHoldUntil &&
        !(threat.hp < threat.maxHp*0.35 && dist(s.position,threat.position) <= 700)) target = boss;
    const respondRange = a => target === threat ? (s.lolRules && a.seatId[1] === '2' ? 4200 : 2000) : boss?.kind === 'elemental_dragon' && ctx.tick < 24000 ? 5400 : 4200;
    const localObjective = boss && (boss.kind === 'herald' || boss.kind === 'voidgrubs');
    const teamObjective = boss && !localObjective && !(boss.kind === 'elemental_dragon' && ctx.tick < 24000);
    const invited = ctx.allies.filter(a=>teamObjective || a.hp>a.maxHp*0.4 && dist(a.position,target.position)<respondRange(a))
      .sort((a,b)=>dist(a.position,target.position)-dist(b.position,target.position)).slice(0,teamObjective ? 4 : boss?.kind === 'elemental_dragon' && ctx.tick < 24000 ? 3 : 2).map(a=>a.seatId);
    if (!invited.length) return;
    const intent = target === boss ? (boss.kind==='baron' || localObjective ? 'START_BARON' : localObjective ? 'PUSH_TOWER' : 'CONTEST_DRAGON') :
      target===threat ? 'GANK' : 'PUSH_TOWER';
    lastIntent = intent; lastTargetId = target.id; intentHoldUntil = ctx.tick+240;
    return {kind:'PROPOSE',intent,rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats:invited};
  };
