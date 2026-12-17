module.exports = (ctx, order) => {
    const s = ctx.self, threat = order.focus, c = ctx.comms.activeContract, dist = order.dist;
    if (order.longGank && c?.status==='PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId===s.seatId))
      return {kind:'REJECT',proposalId:c.proposalId,reason:'WAVE_TRAPPED'};
    if (!s.hp) return;
    if (c?.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r=>r.seatId===s.seatId)) {
      const rp = c.request.rallyPos;
      const validRally = rp && Number.isFinite(rp.x) && Number.isFinite(rp.y);
      const reason = s.hp < s.maxHp*0.28 || (['mana','energy'].includes(s.resourceType) && (s.resource ?? s.mana) < 20) ? 'LOW_HP_MP' :
        c.request.kind === 'PROPOSE' && validRally && dist(s.position,rp)>4500 ? 'WAVE_TRAPPED' : undefined;
      return reason ? {kind:'REJECT',proposalId:c.proposalId,reason} :
        {kind:'ACK',proposalId:c.proposalId,readyInTicks:validRally ? Math.min(160,
          Math.ceil(dist(s.position,rp)/Math.max(1,s.stats.moveSpeed/10))) : Math.min(20,s.attackCooldownTicks)};
    }
    if (c || ctx.tick < ctx.comms.nextInitiationTick) return;
    if (threat && s.hp < s.maxHp*0.28) return {kind:'SOS',threatId:threat.id};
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