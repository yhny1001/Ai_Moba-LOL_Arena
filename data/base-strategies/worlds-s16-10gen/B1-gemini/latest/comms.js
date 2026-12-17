module.exports = (ctx, order) => {
    const s = ctx.self, threat = order.focus, c = ctx.comms.activeContract, dist = order.dist;
    if (order.longGank && c?.status==='PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId===s.seatId))
      return {kind:'REJECT',proposalId:c.proposalId,reason:'WAVE_TRAPPED'};
    if (!s.hp) return;
    const walkSpeed = Math.max(1, (s.stats.moveSpeed || 325) / 10);
    if (c?.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r=>r.seatId===s.seatId)) {
      const req = c.request;
      const d = req.kind === 'PROPOSE' && req.rallyPos ? dist(s.position, req.rallyPos) : 0;
      const reachable = req.kind !== 'PROPOSE' || order.canRally(req);
      const reason = s.hp < s.maxHp*0.32 || (['mana','energy'].includes(s.resourceType) && (s.resource ?? s.mana) < 20) ? 'LOW_HP_MP' :
        !reachable ? 'WAVE_TRAPPED' : undefined;
      return reason ? {kind:'REJECT',proposalId:c.proposalId,reason} :
        {kind:'ACK',proposalId:c.proposalId,readyInTicks:Math.max(0,Math.ceil(d/walkSpeed))};
    }
    if (c || ctx.tick < ctx.comms.nextInitiationTick) return;
    if (threat && s.hp < s.maxHp*0.42) return {kind:'SOS',threatId:threat.id};
    const boss = order.obj && ['baron','elemental_dragon','elder_dragon','herald'].includes(order.obj.kind) ? order.obj : undefined;
    const pick = threat && (order.enemiesNear < order.alliesNear || threat.hp < threat.maxHp*0.55);
    const siegeTarget = order.siege && order.structure && (order.structure.kind !== 'turret' || order.structureCover) ? order.structure : undefined;
    const target = siegeTarget || boss || (pick && threat);
    if (!target) return;
    const respondRange = a => target === threat ? (a.seatId[1] === '2' ? 4200 : 3000) : 4500;
    const invited = ctx.allies.filter(a=>a.hp>a.maxHp*0.4 && dist(a.position,target.position)<respondRange(a))
      .sort((a,b)=>dist(a.position,target.position)-dist(b.position,target.position)).slice(0,2).map(a=>a.seatId);
    const etaTicks = Math.max(12, Math.min(200, Math.ceil(dist(s.position, target.position) / walkSpeed)));
    if (invited.length) return {kind:'PROPOSE',intent:boss && target===boss ? (boss.kind==='baron'?'START_BARON':boss.kind==='herald'?'PUSH_TOWER':'CONTEST_DRAGON') :
      target===threat?'GANK':'PUSH_TOWER',rallyPos:target.position,targetId:target.id,etaTicks,invitedSeats:invited};
  };