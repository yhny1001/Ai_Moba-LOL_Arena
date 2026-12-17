const epicKinds = ['baron','elemental_dragon','elder_dragon','herald','voidgrubs'];
const pitIntent = m => m.kind.endsWith('dragon') ? 'CONTEST_DRAGON' : 'START_BARON';
let pushId;
const knownAtLock = new Set(), attempted = new Set();
module.exports = (ctx, order) => {
    const s = ctx.self, threat = order.focus, c = ctx.comms.activeContract, dist = order.dist;
    const soulFirst = ctx.playbook?.objectiveFocus === 'dragon_soul_first';
    const crossReady=()=>['Q','W','E','R'].some(k=>s.skills[k].rank && !s.skills[k].cooldownTicks && ctx.myHeroSpec[k].primitives.some(p=>p.id==='P16') && (s.resourceType==='none' || (s.resource ?? s.mana)>=(ctx.myHeroSpec[k].manaCostByRank[s.skills[k].rank-1] || 0)));
    const crossInvite=c?.request?.tactic==='CROSS_MAP_SYNC' && (crossReady() || ctx.tactics?.findComboWindows?.()?.crossMapTargets?.length>0);
    if (!crossInvite && order.longGank && c?.status==='PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r => r.seatId===s.seatId))
      return {kind:'REJECT',proposalId:c.proposalId,reason:'WAVE_TRAPPED'};
    if (!s.hp) return;
    if (c?.status === 'PENDING' && c.request.invitedSeats.includes(s.seatId) && !c.responses.some(r=>r.seatId===s.seatId)) {
      const reason = s.hp < s.maxHp*0.42 || (['mana','energy'].includes(s.resourceType) && (s.resource ?? s.mana) < 20) ? 'LOW_HP_MP' :
        (order.defense && c.request.kind === 'PROPOSE' && ['CONTEST_DRAGON','START_BARON'].includes(c.request.intent) || order.laneDuty && order.role !== 'bot' && c.request.kind === 'PROPOSE' && c.request.intent === 'CONTEST_DRAGON' && dist(s.position,c.request.rallyPos) > 5500) ? 'WAVE_TRAPPED' : c.request.kind === 'PROPOSE' && !['CONTEST_DRAGON','START_BARON'].includes(c.request.intent) &&
          !crossInvite && dist(s.position,c.request.rallyPos)>4500 ? 'WAVE_TRAPPED' : undefined;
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
    if (ctx.tick < ctx.comms.nextInitiationTick || c && (c.status !== 'LOCKED_CONTRACT' || ctx.tick < c.executeTick+60)) return;
    const urgentBoss = !order.defense && ctx.sense.monsters.find(m => m.hp > 0 && m.hp < m.maxHp &&
      (m.kind === 'baron' || m.kind === 'elder_dragon' || m.kind === 'elemental_dragon' && (soulFirst || ctx.tick >= 24000 || ctx.sense.deadEnemies >= 1)));
    if (c && (!push && !urgentBoss || urgentBoss && c.request.targetId === urgentBoss.id)) return;
    if (push && !urgentBoss) {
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
        return {kind:'PROPOSE',intent:pitIntent(m),
          rallyPos:m.position,targetId:m.id,etaTicks:12,invitedSeats};
      }
      return;
    }
    if (!urgentBoss && threat && s.hp < s.maxHp*0.42) return {kind:'SOS',threatId:threat.id};
    const boss = urgentBoss || (!order.defense && epicKinds.includes(order.obj?.kind) ? order.obj : undefined);
    const passiveHold = order.lanePhase && order.role !== 'support' && (order.hold || order.holdForFarm || order.avoidTrade || order.declinedTrade || order.laneDisengage);
    const pick = threat && (order.enemiesNear < order.alliesNear || threat.hp < threat.maxHp*0.55);
    const carries=[s,...ctx.allies].filter(a=>a.hp && ['3','4'].includes(a.seatId[1]) && dist(s.position,a.position)<=1400);
    const diver=ctx.sense.visibleEnemies.find(e=>e.hp && e.attackRange<400 && carries.some(a=>dist(e.position,a.position)<=450));
    const remote=!boss && !diver && !threat && !order.defense && crossReady() && ctx.tactics?.findComboWindows?.()?.crossMapTargets;
    const cross=remote && ctx.sense.visibleEnemies.find(e=>e.hp && dist(s.position,e.position)>2200 && remote.some(v=>v===e.id || v===e.seatId || v?.id===e.id || v?.targetId===e.id));
    const target = boss || diver || (pick && threat) || cross || (order.structureCover && order.structure);
    if (!target) return;
    const respondRange = a => target === threat ? (s.lolRules && a.seatId[1] === '2' ? 4200 : 2000) : boss?.kind === 'elemental_dragon' && ctx.tick < 24000 ? (soulFirst ? 6200 : 5400) : 4200;
    const localObjective = boss && (boss.kind === 'herald' || boss.kind === 'voidgrubs');
    const teamObjective = boss && !localObjective && !(boss.kind === 'elemental_dragon' && ctx.tick < 24000);
    const invited = ctx.allies.filter(a=>a.hp>0 && (teamObjective || a.hp>a.maxHp*0.4 && dist(a.position,target.position)<respondRange(a)))
      .sort((a,b)=>dist(a.position,target.position)-dist(b.position,target.position)).slice(0,teamObjective ? 4 : boss?.kind === 'elemental_dragon' && ctx.tick < 24000 ? 3 : 2).map(a=>a.seatId);
    if (target === threat && passiveHold && !invited.some(id => id[1] !== '5')) return;
    if (!invited.length) return;
    const contested=boss && boss.hp>0 && boss.hp<boss.maxHp && ctx.sense.visibleEnemies.some(e=>e.hp && dist(e.position,boss.position)<=1100);
    let tactic, needTag;
    if (contested) { tactic='BAIT_TRAP'; needTag='VISION_SWEEP'; }
    else if (soulFirst && boss?.kind==='elemental_dragon' && !ctx.sense.wards.some(w=>w.side===order.side && w.hp!==0 && dist(w.position,boss.position)<=650)) { tactic='BAIT_TRAP'; needTag='VISION_SWEEP'; }
    else if (boss && ['baron','elder_dragon'].includes(boss.kind)) { tactic='WOMBO_ENGAGE'; needTag='HARD_CC'; }
    else if (target===diver) { tactic='PEEL_CARRY'; needTag='HARD_CC'; }
    else if (target===cross) { tactic='CROSS_MAP_SYNC'; needTag='BURST_FOLLOW'; }
    const intent=boss ? pitIntent(boss) : target.seatId ? 'GANK' : 'PUSH_TOWER';
    return {kind:'PROPOSE',intent,...(tactic && {tactic,needTag,anchorSeat:invited[0]}),rallyPos:target.position,targetId:target.id,etaTicks:12,invitedSeats:invited};
  };
