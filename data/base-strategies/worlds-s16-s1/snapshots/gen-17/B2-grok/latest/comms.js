const epicKinds = ['baron','elemental_dragon','elder_dragon','herald','voidgrubs'];
let pushId;
const knownAtLock = new Set(), attempted = new Set();
module.exports = (ctx, order) => {
    const s = ctx.self, threat = order.focus, c = ctx.comms.activeContract, dist = order.dist;
    if (order.longGank && c?.status==='PENDING' && c.request.tactic!=='CROSS_MAP_SYNC' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId===s.seatId))
      return {kind:'REJECT',proposalId:c.proposalId,reason:'WAVE_TRAPPED'};
    if (!s.hp) return;
    if (c?.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r=>r.seatId===s.seatId)) {
      const globalReady = ['Q','W','E','R'].some(k => ctx.myHeroSpec[k]?.primitives?.some(p => p.id==='P16') && s.skills[k].rank && !s.skills[k].cooldownTicks);
      const crossSync = c.request.tactic==='CROSS_MAP_SYNC' || globalReady;
      const reason = s.hp < s.maxHp*0.42 || (['mana','energy'].includes(s.resourceType) && (s.resource ?? s.mana) < 20) ? 'LOW_HP_MP' :
        (order.defense && c.request.kind === 'PROPOSE' && ['CONTEST_DRAGON','START_BARON'].includes(c.request.intent) || order.laneDuty && c.request.kind === 'PROPOSE' && c.request.intent === 'CONTEST_DRAGON' && dist(s.position,c.request.rallyPos) > 5500) ? 'WAVE_TRAPPED' : c.request.kind === 'PROPOSE' && !['CONTEST_DRAGON','START_BARON'].includes(c.request.intent) &&
          dist(s.position,c.request.rallyPos)>4500 && !crossSync ? 'WAVE_TRAPPED' : undefined;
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
    const bossReady = ctx.sense.monsters.some(m => m.hp > 0 && (m.kind === 'baron' || m.kind === 'elder_dragon' || m.kind === 'elemental_dragon') && ((ctx.sense.deadEnemies || 0) >= 1 || m.hp < m.maxHp || ctx.sense.alliedSiegeBuff || ctx.tick >= 24000 && ctx.allies.filter(a => a.hp > a.maxHp * 0.45 && dist(a.position, m.position) <= 2200).length >= 2));
    if (ctx.tick < ctx.comms.nextInitiationTick || c && (!push || ctx.tick < c.executeTick + 60)) return;
    if (push) {
      const danger = ctx.sense.visibleEnemies.find(e => e.hp > 0 && dist(s.position,e.position) <= Math.max(750,(e.attackRange || 550)+200));
      if (danger && s.hp < s.maxHp*0.42 && ctx.allies.some(a => a.hp > 0 && dist(s.position,a.position) <= 3500))
        return {kind:'SOS',threatId:danger.id};
      if (order.defense) return;
      const pushTarget = ctx.sense.structures.find(st => st.id === c.request.targetId);
      if (pushTarget?.hp > 0 && order.structure?.id !== c.request.targetId && !bossReady) return;
      if (bossReady) {
        const dragonFirst = ctx.playbook?.objectiveFocus === 'dragon_soul_first';
        const boss = ctx.sense.monsters.filter(m => m.hp > 0 && (m.kind === 'baron' || m.kind === 'elder_dragon' || m.kind === 'elemental_dragon')).sort((a,b) => {
          const wa = dist(s.position,a.position) + (dragonFirst && (a.kind === 'elemental_dragon' || a.kind === 'elder_dragon') ? -2500 : 0);
          const wb = dist(s.position,b.position) + (dragonFirst && (b.kind === 'elemental_dragon' || b.kind === 'elder_dragon') ? -2500 : 0);
          return wa - wb;
        })[0];
        const invitedSeats = boss && ctx.allies.filter(a => a.hp > a.maxHp*0.4 && dist(a.position,boss.position) <= 4200).map(a => a.seatId);
        if (invitedSeats && invitedSeats.length && !attempted.has(boss.id)) {
          attempted.add(boss.id);
          const isDragon = boss.kind === 'elemental_dragon' || boss.kind === 'elder_dragon';
          return {kind:'PROPOSE',intent:isDragon ? 'CONTEST_DRAGON' : 'START_BARON',tactic:isDragon ? 'CROSS_MAP_SYNC' : 'WOMBO_ENGAGE',needTag:isDragon ? 'VISION_SWEEP' : 'KNOCKUP_CHAIN',anchorSeat:invitedSeats[0],rallyPos:boss.position,targetId:boss.id,etaTicks:12,invitedSeats};
        }
      }
      const fresh = ctx.sense.monsters.filter(m => m.hp > 0 && epicKinds.includes(m.kind) && !knownAtLock.has(m.id) && !attempted.has(m.id))
        .sort((a,b) => dist(s.position,a.position)-dist(s.position,b.position));
      for (const m of fresh) {
        const invitedSeats = ctx.allies.filter(a => a.hp > a.maxHp*0.4 && dist(a.position,m.position) <= 4200).map(a => a.seatId);
        if (!invitedSeats.length) continue;
        attempted.add(m.id);
        return {kind:'PROPOSE',intent:m.kind.endsWith('dragon') ? 'CONTEST_DRAGON' : 'START_BARON',tactic:'CROSS_MAP_SYNC',needTag:'VISION_SWEEP',anchorSeat:invitedSeats[0],
          rallyPos:m.position,targetId:m.id,etaTicks:12,invitedSeats};
      }
      return;
    }
    if (threat && s.hp < s.maxHp*0.42) return {kind:'SOS',threatId:threat.id};
    if (order.defense) return;
    const hurtBoss = ctx.sense.monsters.filter(m => m.hp>0 && m.hp<m.maxHp && ['baron','elder_dragon','elemental_dragon'].includes(m.kind)).sort((a,b)=>dist(s.position,a.position)-dist(s.position,b.position))[0];
    const boss = hurtBoss || (order.obj && ['baron','elemental_dragon','elder_dragon','herald','voidgrubs'].includes(order.obj.kind) ? order.obj : undefined);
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
    if (invited.length) {
      const intent = boss ? (boss.kind==='baron' || localObjective ? 'START_BARON' : 'CONTEST_DRAGON') : target===threat ? 'GANK' : 'PUSH_TOWER';
      const carry = ctx.allies.find(a => a.hp>0 && (a.seatId[1]==='3' || a.seatId[1]==='4'));
      const far = dist(s.position, target.position) > 2800;
      const tactic = carry && carry.hp < carry.maxHp*0.45 && target===threat ? 'PEEL_CARRY' : far ? 'CROSS_MAP_SYNC' : target===threat ? 'WOMBO_ENGAGE' : 'CROSS_MAP_SYNC';
      const needTag = tactic==='PEEL_CARRY' ? 'HARD_CC' : tactic==='WOMBO_ENGAGE' ? 'KNOCKUP_CHAIN' : 'VISION_SWEEP';
      return {kind:'PROPOSE',intent,tactic,needTag,anchorSeat:carry?.seatId || invited[0],rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats:invited};
    }
  };
