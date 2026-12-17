module.exports = (ctx, order) => {
    const s = ctx.self, threat = order.focus, c = ctx.comms.activeContract, dist = order.dist;
    if (order.longGank && c?.status==='PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId===s.seatId))
      return {kind:'REJECT',proposalId:c.proposalId,reason:'WAVE_TRAPPED'};
    if (!s.hp) return;
    if (c?.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r=>r.seatId===s.seatId)) {
      const reason = order.rallyReason;
      return reason ? {kind:'REJECT',proposalId:c.proposalId,reason} :
        {kind:'ACK',proposalId:c.proposalId,readyInTicks:order.rallyEta ?? 0};
    }
    if (c || ctx.tick < ctx.comms.nextInitiationTick) return;
    if (threat && (order.retreatLocked || order.enemiesNear > order.alliesNear) && s.hp < s.maxHp*0.42) return {kind:'SOS',threatId:threat.id};
    const boss = order.obj && ['baron','elemental_dragon','elder_dragon','herald'].includes(order.obj.kind) ? order.obj : undefined;
    const pick = threat && (order.enemiesNear < order.alliesNear || threat.hp < threat.maxHp*0.55);
    const target = (order.combat && threat) || (pick && order.fighting.includes(threat.id) && threat) || (order.structureCover && order.structure && dist(s.position,order.structure.position) <= 1700 && !order.catchWave && order.structure) || (boss && boss.hp > 0 && ctx.allies.some(a => a.hp > 0 && dist(a.position, boss.position) < 1100) && boss);
    if (!target?.position) return;
    if (!Number.isFinite(target.position.x) || !Number.isFinite(target.position.y)) return;
    const respondRange = a => target === threat ? (a.seatId[1] === '2' ? 4200 : 2000) : 4200;
    const invited = ctx.allies.filter(a=>a.position && Number.isFinite(a.position.x) && Number.isFinite(a.position.y) && a.hp>a.maxHp*0.4 && dist(a.position,target.position)<respondRange(a))
      .sort((a,b)=>dist(a.position,target.position)-dist(b.position,target.position)).slice(0,2).map(a=>a.seatId);
    if (invited.length) return {kind:'PROPOSE',intent:target===boss ? (boss.kind==='baron'?'START_BARON':boss.kind==='herald'?'PUSH_TOWER':'CONTEST_DRAGON') :
      target===threat?'GANK':'PUSH_TOWER',rallyPos:target.position,targetId:target.id,etaTicks:Math.ceil(Math.max(0,dist(s.position,target.position)-s.stats.attackRange)/Math.max(1,s.stats.moveSpeed/10)),invitedSeats:invited};
  };