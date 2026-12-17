module.exports = (ctx, order) => {
  const s = ctx.self, threat = order.focus, c = ctx.comms.activeContract, dist = order.dist;
    if (order.longGank && c?.status==='PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId===s.seatId))
      return {kind:'REJECT',proposalId:c.proposalId,reason:'WAVE_TRAPPED'};
  if (!s.hp) return;
  if (c?.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) &&
      !c.responses.some(r => r.seatId === s.seatId)) {
    const collectible = order.role === 'bot' && ctx.tick < 14400 && order.laneFarm &&
      (order.laneFarm.lastHit || order.laneFarm.nextHit) && !order.threatened &&
      !order.defense && s.hp >= s.maxHp*0.4 && c.request.rallyPos &&
      dist(s.position,c.request.rallyPos) > 1800;
    const waveTrapped = collectible || ctx.tick < 16800 && ['GANK','DIVE_TOWER','PUSH_TOWER'].includes(c.request.intent) &&
      c.request.rallyPos && dist(s.position,c.request.rallyPos) > 4500 &&
      order.wave.filter(m => m.hp > 0 && dist(s.position,m.position) <= 1200).length >= 3;
    if (waveTrapped) return {kind:'REJECT',proposalId:c.proposalId,reason:'WAVE_TRAPPED'};
    const reason = s.hp < s.maxHp*0.28 ||
      (['mana','energy'].includes(s.resourceType) && (s.resource ?? s.mana) < 20) ? 'LOW_HP_MP' : undefined;
    if (reason) return {kind:'REJECT',proposalId:c.proposalId,reason};
    return {kind:'ACK',proposalId:c.proposalId,readyInTicks:Math.min(20,s.attackCooldownTicks ?? 0)};
  }
  if (c || ctx.tick < ctx.comms.nextInitiationTick) return;
  if (threat && s.hp < s.maxHp*0.28) return {kind:'SOS',threatId:threat.id};
  const boss = order.obj && ['baron','elemental_dragon','elder_dragon','herald'].includes(order.obj.kind) ?
    order.obj : undefined;
  const pick = threat && (order.enemiesNear < order.alliesNear || threat.hp < threat.maxHp*0.55);
  const target = order.structureCover && order.structure && (order.siege || order.convert) ?
    order.structure : boss || (pick && threat) || (order.structureCover && order.structure);
  if (!target) return;
  const respondRange = a => target === threat ? (a.seatId[1] === '2' ? 4200 : 2000) : 4200;
  const invited = ctx.allies.filter(a => a.hp > a.maxHp*0.4 && dist(a.position,target.position) < respondRange(a))
    .sort((a,b) => dist(a.position,target.position)-dist(b.position,target.position))
    .slice(0,2).map(a => a.seatId);
  if (!invited.length) return;
  const intent = target === boss ? (boss.kind === 'baron' ? 'START_BARON' :
    boss.kind === 'herald' ? 'PUSH_TOWER' : 'CONTEST_DRAGON') : target === threat ? 'GANK' : 'PUSH_TOWER';
  const rallyPos = intent === 'CONTEST_DRAGON' ? {x:11750,y:3650} :
    intent === 'START_BARON' || target === boss && boss?.kind === 'herald' ? {x:4250,y:12350} : target.position;
  return {kind:'PROPOSE',intent,rallyPos,targetId:target.id,etaTicks:12,invitedSeats:invited};
};
