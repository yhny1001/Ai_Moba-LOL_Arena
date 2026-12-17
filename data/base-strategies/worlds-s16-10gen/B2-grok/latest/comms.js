module.exports = (ctx, order) => {
    const s = ctx.self, threat = order.focus, c = ctx.comms.activeContract, dist = order.dist;
    if (order.longGank && c?.status==='PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId===s.seatId))
      return {kind:'REJECT',proposalId:c.proposalId,reason:'WAVE_TRAPPED'};
    if (!s.hp) return;
    if (c?.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r=>r.seatId===s.seatId)) {
      const rally = c.request.rallyPos;
      const travel = rally ? Math.ceil(dist(s.position, rally) / Math.max(1, s.stats.moveSpeed / 10)) : 999;
      // Report a deliverable ETA; jungle may still walk, but refuse hopeless cross-map calls.
      const tooFar = order.role === 'jungle' ? travel > 220 : travel > Math.max(140, (c.request.etaTicks || 80) + 60);
      const reason = s.hp < s.maxHp*0.22 || (['mana','energy'].includes(s.resourceType) && (s.resource ?? s.mana) < 15) ? 'LOW_HP_MP' :
        tooFar && !(order.role === 'jungle' && travel <= 280 && s.hp > s.maxHp*0.35) ? (order.role === 'jungle' ? 'DANGER_FOG' : 'WAVE_TRAPPED') : undefined;
      return reason ? {kind:'REJECT',proposalId:c.proposalId,reason} :
        {kind:'ACK',proposalId:c.proposalId,readyInTicks:Math.min(Math.max(travel, 1), 180)};
    }
    if (c || ctx.tick < ctx.comms.nextInitiationTick) return;
    if (threat && s.hp < s.maxHp*0.42) return {kind:'SOS',threatId:threat.id};
    const siege = order.heraldEscort;
    const boss = !siege && order.obj && ['baron','elemental_dragon','elder_dragon','herald'].includes(order.obj.kind) ? order.obj : undefined;
    const pick = threat && (order.enemiesNear <= order.alliesNear && threat.hp < threat.maxHp*0.4 ||
      order.enemiesNear < order.alliesNear || threat.hp < threat.maxHp*0.55);
    const target = siege || boss || (pick && threat) || (order.structureCover && order.structure);
    if (!target) return;
    const respondRange = a => target === threat ? (a.seatId[1] === '2' ? 4200 : 2000) : 4200;
    const invited = ctx.allies.filter(a=>a.hp>a.maxHp*0.4 && dist(a.position,target.position)<respondRange(a))
      .sort((a,b)=>dist(a.position,target.position)-dist(b.position,target.position)).slice(0,2).map(a=>a.seatId);
    if (invited.length) return {kind:'PROPOSE',intent:siege ? 'PUSH_TOWER' : boss ? (boss.kind==='elemental_dragon' || boss.kind==='elder_dragon' ? 'CONTEST_DRAGON' : 'START_BARON') :
      target===threat?'GANK':'PUSH_TOWER',rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats:invited};
  };