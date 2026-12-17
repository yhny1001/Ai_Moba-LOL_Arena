const epicKinds = ['baron','elemental_dragon','elder_dragon','herald','voidgrubs'];
let pushId;
const knownAtLock = new Set(), attempted = new Set();
module.exports = (ctx, order) => {
    const s = ctx.self, threat = order.focus, c = ctx.comms.activeContract, dist = order.dist;
    const idOf = u => typeof u === 'string' ? u : (u?.targetId || u?.unitId || u?.id);
    const stasisOf = u => { const id = idOf(u); return typeof id === 'string' && id ? (ctx.tactics?.stasisTicks?.(id) || 0) : 0; };
    const ccLockOf = u => { const id = idOf(u); return typeof id === 'string' && id ? (ctx.tactics?.ccLockTicks?.(id) || 0) : 0; };
    const combo = ctx.tactics?.findComboWindows?.() || {};
    if (order.longGank && c?.status==='PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId===s.seatId))
      return {kind:'REJECT',proposalId:c.proposalId,reason:'WAVE_TRAPPED'};
    if (!s.hp) return;
    if (c?.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r=>r.seatId===s.seatId)) {
      const crossMap = c.request.kind === 'PROPOSE' && (c.request.tactic === 'CROSS_MAP_SYNC' ||
        (combo.globalSupportAllies || []).some(a => idOf(a) === c.request.targetId || a?.seatId === c.request.anchorSeat) ||
        (combo.crossMapTargets || []).some(t => idOf(t) === c.request.targetId));
      const lowRes = s.hp < s.maxHp*0.42 || (['mana','energy'].includes(s.resourceType) && (s.resource ?? s.mana) < 20);
      if (crossMap && !lowRes) return {kind:'ACK',proposalId:c.proposalId,readyInTicks:Math.min(20,s.attackCooldownTicks)};
      const reason = lowRes ? 'LOW_HP_MP' :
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
        for (const m of ctx.sense.monsters) if (m.hp > 0 && epicKinds.includes(m.kind) && m.kind !== 'baron' && m.kind !== 'elder_dragon') knownAtLock.add(m.id);
      }
    }
    if (ctx.tick < ctx.comms.nextInitiationTick || c && (!push || ctx.tick < c.executeTick+60)) return;
    if (push) {
      const danger = ctx.sense.visibleEnemies.find(e => e.hp > 0 && dist(s.position,e.position) <= Math.max(750,(e.attackRange || 550)+200));
      if (danger && s.hp < s.maxHp*0.42 && ctx.allies.some(a => a.hp > 0 && dist(s.position,a.position) <= 3500))
        return {kind:'SOS',threatId:danger.id};
      if (order.defense) return;
      const isMajor = m => m.kind === 'baron' || m.kind === 'elder_dragon';
      const fresh = ctx.sense.monsters.filter(m => m.hp > 0 && epicKinds.includes(m.kind) && !attempted.has(m.id) &&
        (!knownAtLock.has(m.id) || (isMajor(m) && ((ctx.sense.deadEnemies || 0) >= 2 || m.kind === 'baron'))))
        .sort((a,b) => (Number(isMajor(b)) - Number(isMajor(a))) || dist(s.position,a.position)-dist(s.position,b.position));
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
    const objFocus = ctx.playbook?.objectiveFocus;
    const epicScore = m => {
      let sc = dist(s.position, m.position);
      if (objFocus === 'dragon_soul_first' && m.kind === 'elemental_dragon') sc -= 2500;
      else if (objFocus === 'herald_plates_first' && (m.kind === 'herald' || m.kind === 'voidgrubs')) sc -= 2500;
      else if (objFocus === 'scale_for_late' && (m.kind === 'baron' || m.kind === 'elder_dragon') && (order.deathAdvantage || 0) < 0 && m.hp >= m.maxHp * 0.85) sc += 4000;
      return sc;
    };
    const bleedingBoss = !order.defense && ctx.sense.monsters.filter(m => m.hp > 0 && m.hp < m.maxHp && epicKinds.includes(m.kind) &&
      (m.kind === 'baron' || m.kind === 'elder_dragon' || dist(s.position, m.position) <= 3200))
      .sort((a,b) => epicScore(a) - epicScore(b))[0];
    const objBoss = !order.defense && order.obj && epicKinds.includes(order.obj.kind) && order.obj.hp > 0 ? order.obj : undefined;
    const rawBoss = objBoss && bleedingBoss ? (epicScore(bleedingBoss) < epicScore(objBoss) ? bleedingBoss : objBoss) : (objBoss || bleedingBoss);
    const boss = rawBoss && !(objFocus === 'scale_for_late' && (rawBoss.kind === 'baron' || rawBoss.kind === 'elder_dragon') && (order.deathAdvantage || 0) < 0 && rawBoss.hp >= rawBoss.maxHp * 0.85) ? rawBoss : undefined;
    const passiveHold = order.lanePhase && order.role !== 'support' && (order.hold || order.holdForFarm || order.avoidTrade || order.declinedTrade || order.laneDisengage);
    const pick = threat && (order.enemiesNear < order.alliesNear || threat.hp < threat.maxHp*0.55);
    const target = boss || (pick && threat) || (order.structureCover && order.structure);
    if (!target) return;
    const respondRange = a => target === threat ? (s.lolRules && a.seatId[1] === '2' ? 4200 : 2000) : boss?.kind === 'elemental_dragon' && ctx.tick < 24000 ? 5400 : 4200;
    const localObjective = boss && (boss.kind === 'herald' || boss.kind === 'voidgrubs');
    const teamObjective = boss && !localObjective && !(boss.kind === 'elemental_dragon' && ctx.tick < 24000);
    const eligible = ctx.allies.filter(a => a.hp > 0 && (teamObjective || (a.hp > a.maxHp * 0.4 && dist(a.position, target.position) < respondRange(a))))
      .sort((a,b) => dist(a.position, target.position) - dist(b.position, target.position));
    const cap = teamObjective ? 4 : boss?.kind === 'elemental_dragon' && ctx.tick < 24000 ? 3 : 2;
    let picked = eligible;
    if (boss && eligible.length > cap) {
      const prioAllies = [];
      const jg = eligible.find(a => a.seatId[1] === '2');
      const sup = eligible.find(a => a.seatId[1] === '5');
      if (jg) prioAllies.push(jg);
      if (sup && sup !== jg) prioAllies.push(sup);
      picked = [...prioAllies, ...eligible.filter(a => !prioAllies.includes(a))];
    }
    const invited = picked.slice(0, cap).map(a => a.seatId);
    if (target === threat && passiveHold && !invited.some(id => id[1] !== '5')) return;
    if (invited.length) {
      let tactic, needTag, anchorSeat = s.seatId;
      const hurtCarry = ctx.allies.find(a => a.hp > 0 && a.hp < a.maxHp*0.48 && ['3','4'].includes(a.seatId[1]) && dist(s.position,a.position) <= 1400);
      const chainTarget = (combo.chainCcTargets || []).find(t => ccLockOf(t) >= 6);
      if ((combo.crossMapTargets?.length || combo.globalSupportAllies?.length) && target === threat) {
        tactic = 'CROSS_MAP_SYNC'; needTag = 'GLOBAL_ARRIVAL';
      } else if (chainTarget || (threat && ccLockOf(threat) >= 6)) {
        tactic = 'WOMBO_ENGAGE'; needTag = 'KNOCKUP_CHAIN';
      } else if (hurtCarry && target === threat) {
        tactic = 'PEEL_CARRY'; needTag = 'HARD_CC'; anchorSeat = hurtCarry.seatId;
      } else if (target === threat && stasisOf(target) > 0) {
        tactic = 'BAIT_TRAP'; needTag = 'BURST_FOLLOW';
      } else if (combo.vanguardAllies?.length && target === threat) {
        needTag = 'BALL_OR_BUFF_DELIVERY';
      }
      return {kind:'PROPOSE',intent:boss ? (boss.kind==='baron' || localObjective?'START_BARON':localObjective?'PUSH_TOWER':'CONTEST_DRAGON') :
        target===threat?'GANK':'PUSH_TOWER',...(tactic && {tactic}),...(needTag && {needTag}),...(tactic && anchorSeat && {anchorSeat}),
        rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats:invited};
    }
  };
