module.exports = (ctx, order) => {
    const s = ctx.self, threat = order.focus, c = ctx.comms.activeContract, dist = order.dist;
    if (order.longGank && c?.status==='PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId===s.seatId))
      return {kind:'REJECT',proposalId:c.proposalId,reason:'WAVE_TRAPPED'};
    if (!s.hp) return;
    if (c?.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r=>r.seatId===s.seatId)) {
      const rally = c.request.rallyPos;
      const rallyOk = rally && Number.isFinite(rally.x) && Number.isFinite(rally.y);
      const reason = s.hp < s.maxHp*0.15 || (['mana','energy'].includes(s.resourceType) && (s.resource ?? s.mana) < 10) ? 'LOW_HP_MP' :
        c.request.kind === 'PROPOSE' && rallyOk && dist(s.position,rally)>8000 ? 'WAVE_TRAPPED' : undefined;
      if (reason) return {kind:'REJECT',proposalId:c.proposalId,reason};
      const baseReady = Math.min(20,s.attackCooldownTicks);
      const travel = rallyOk ? Math.min(240,Math.round(dist(s.position,rally)*10/s.stats.moveSpeed)) : 0;
      return {kind:'ACK',proposalId:c.proposalId,readyInTicks:Math.max(baseReady,travel)};
    }
    if (c || ctx.tick < ctx.comms.nextInitiationTick) return;
    if (threat && s.hp < s.maxHp*0.42) return {kind:'SOS',threatId:threat.id};
    const boss = order.obj && ['baron','elemental_dragon','elder_dragon','herald'].includes(order.obj.kind) ? order.obj : undefined;
    const pick = threat && (order.enemiesNear < order.alliesNear || threat.hp < threat.maxHp*0.55);
    const target = boss || (pick && threat) || (order.structureCover && order.structure);
    if (!target) return;
    const respondRange = a => target === threat ? (a.seatId[1] === '2' ? 4200 : 2000) : 4200;
    const invited = ctx.allies.filter(a=>a.hp>a.maxHp*0.4 && dist(a.position,target.position)<respondRange(a))
      .sort((a,b)=>dist(a.position,target.position)-dist(b.position,target.position)).slice(0,2).map(a=>a.seatId);
    if (invited.length) return {kind:'PROPOSE',intent:boss ? (boss.kind==='baron'?'START_BARON':boss.kind==='herald'?'PUSH_TOWER':'CONTEST_DRAGON') :
      target===threat?'GANK':'PUSH_TOWER',rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats:invited};
  };