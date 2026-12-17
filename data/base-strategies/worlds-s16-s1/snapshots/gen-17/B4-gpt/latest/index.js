const walkTo=target=>({mode:'path_to',target});
const stopMove=()=>({mode:'stop'});
const {min,max,round,hypot,abs} = Math;
const macro = require('./macro'), base = require('./base'), fight = require('./teamfight'), signal = require('./comms');
const survival = require('./survival'), visionCtl = require('./vision');
const {ccLocked, holdStationaryChannel, applySurvivalAndActives, applySustainAndToggles} = survival;
const {clearWard, vision} = visionCtl;
const archetypes = require('./roles'), specialists = require('./specialists');
const campSpells = ['P01','P02','P03','P04','P05','P06','P11','P19','P24'];
function clearCamp(ctx,action,order,mem) {
  const h = ctx.self, camp = order.obj;
  const epic = ['baron','herald','voidgrubs','elemental_dragon','elder_dragon'].includes(camp.kind), jungle = order.role === 'jungle' || (ctx.tick >= 16800 && order.role !== 'support');
  const epicThreat = epic && (order.contestedPit || order.pitMode === 'peel' || ctx.sense.visibleEnemies.some(e => e.hp > 0 &&
    (order.dist(e.position,h.position) <= 1600 || order.dist(e.position,camp.position) <= 1600)));
  if ((!epic && (h.groveInteractionRange || !jungle || action.move?.mode !== 'stop' && (order.role!=='jungle' || order.threatened || action.intentTag!=='清野')) ||
      epic && (epicThreat || camp.hp >= camp.maxHp && !(order.role === 'jungle' && order.dist(h.position,camp.position) <= 550))) ||
      order.hold || action.cast || h.attackWindupTicks || !camp.hp ||
      order.dist(h.position,camp.position) > (camp.kind === 'baron' ? 955 : camp.kind === 'voidgrubs' ? 700 : epic || camp.kind === 'scuttle' ? 650 : 950) ||
      camp.hp <= ctx.math.estimateDamage('AA',camp.id)) return;
  if (camp.homeSide && action.move?.mode === 'path_to') {
    const home = require('./jungle').home(camp);
    if (action.move.target.x === home.x && action.move.target.y === home.y && order.dist(camp.position,home) > 550) return;
  }
  const f = fight(ctx,action,order,mem);
  const form = f.primitive('R','P28');
  if (form && !form.durationTicks && form.attackRange && f.use('R',camp)) return;
  for (const slot of ['Q','E','W']) {
    const state = h.skills[slot], skill = ctx.myHeroSpec[slot], parts = skill.primitives;
    if (!state.rank || state.cooldownTicks) continue;
    if (state.recastUntil > ctx.tick) {
      const p23 = parts.find(p => p.id === 'P23');
      if (p23 && (p23.followup.kind === 'detonate' || p23.followup.kind === 'dash_to_mark' && !order.threatened && order.safeLanding(camp.position)) && f.cast(slot,camp)) return;
      continue;
    }
    const manaFloor = order.role === 'jungle' ? (epic ? 0.20 : camp.homeSide === order.side && !order.threatened ? 0.16 : 0.30) : jungle ? 0.35 : 0.45;
    if (h.resourceType === 'mana' && h.mana - (skill.manaCostByRank[state.rank-1] || 0) < h.maxMana * manaFloor ||
        epic && skill.cooldownTicksByRank[state.rank-1] > 280) continue;
    if (!order.threatened && skill.targeting==='unit' && skill.targetTeam!=='ally' && parts[0]?.id==='P07' && parts[0].damage &&
        (!epic || order.dist(h.position,camp.position) <= 320 && !ctx.sense.visibleEnemies.some(e => e.hp > 0 && order.dist(e.position,camp.position) <= 1500)) &&
        !parts.some(p=>p.id==='P14' || p.id==='P27') && order.safeLanding(camp.position) && f.cast(slot,camp)) return;
    if (skill.targeting === 'self' && parts[0]?.id === 'P29' && parts[0].onHitDamage && f.use(slot,camp)) return;
    if (form?.formId === 'cougar' && h.transformedUntil > ctx.tick && parts[0]?.id === 'P07' && f.use(slot,camp)) return;
    if (!order.threatened && parts[0]?.id === 'P20' && parts[0].damage && order.dist(h.position,camp.position) <= 280 &&
        !ctx.sense.visibleEnemies.some(e => e.hp > 0 && order.dist(e.position,camp.position) <= 1500) &&
        order.safeLanding(camp.position) && f.cast(slot,camp)) return;
    if (!parts.some(p => campSpells.includes(p.id) && !p.heroesOnly && (p.damage || p.stages)) ||
        parts.some(p => ['P07','P08','P09','P14','P15','P20','P26'].includes(p.id))) continue;
    if (skill.targetTeam === 'ally' || !skill.targetTeam && parts[0]?.id === 'P17' && skill.targeting === 'unit' && !parts.some(p => p.id === 'P02')) {
      const blast = parts.find(p => p.id === 'P04');
      if (blast && order.dist(h.position,camp.position) <= (blast.radius || 280)+35 && f.cast(slot,h)) return;
      continue;
    }
    if (f.cast(slot,camp)) return;
  }
}
function retainLaneAction(ctx,order,f) {
  const h=ctx.self, enemy=f.enemy;
  if (!order.declinedTrade || !order.lanePhase || order.role==='jungle' || !enemy || !order.wave.length) return false;
  if (order.defense || order.epic || order.reinforce || order.request || order.spikeLead || h.level>enemy.level) return false;
  if (order.alliesNear>order.enemiesNear || h.hp/h.maxHp>enemy.hp/enemy.maxHp+0.18 || enemy.airborneTicks>0) return false;
  if (f.ally || f.incoming()) return false;
  return !order.enemies.some(e=>order.dist(h.position,e.position)<=(e.attackRange || 450)+65 &&
    e.observedCasts.some(c=>ctx.tick-c.tick<=6));
}
function finish(ctx,action,order,mem) {
  const h = ctx.self;
  const recalling = h.lolRules && (action.move?.mode === 'recall' || h.recallTicksRemaining && !action.move);
  applySurvivalAndActives(ctx,action,order);
  if (!recalling) {
    if (!clearWard(ctx,action,order,mem)) vision(ctx,action,order,mem);
    if (!order.returningToShop && !order.towerEscape) {
      if (order.groupSiege && !order.defense && !order.pitMode && !order.epic && action.move?.mode==='path_to' && action.move.target && !order.hold) {
        const here=h.position, goal=action.move.target, d=order.dist;
        const escort=ctx.allies.filter(a=>a.hp>0).sort((a,b)=>d(here,a.position)-d(here,b.position))[0];
        const ahead=p=>(p.x+p.y-16000)*(order.side==='blue' ? 1 : -1);
        if (ahead(goal)>0 && ahead(goal)>ahead(here) && (!escort || d(here,escort.position)>1200)) {
          const nearRiver=order.side==='blue' ? {x:7500,y:7500} : {x:8500,y:8500};
          const join=escort && ahead(escort.position)<=0 ? escort.position : nearRiver;
          action.move=d(here,join)>180 ? walkTo(join) : stopMove();
        }
      }
      order.guardMove?.(action);
      const message = signal(ctx,order);
      if (message) action.commsOp = message;
    }
    order.guardCasts?.(action);
  }
  applySustainAndToggles(ctx,action,order,mem);
  if (action.move?.mode === 'recall') mem.lastRecallRequest = ctx.tick;
  if (h.championId==='aurelion_sol' && action.cast?.slot==='Q' && action.cast.targetPos) mem.breathAim=action.cast.targetPos;
  if (ctx.acceptedCasts) {
    mem.proposalTick = ctx.tick;
    mem.proposal = action.cast;
    mem.instantProposal = action.instantCast;
  }
  return action;
}
exports.createAgent = () => {
  let mem = {}, id, flow, micro, starter;
  return {
    onMatchStart(init) { macro.reset?.(); base.reset(init); mem = {}; id = undefined; },
    onTick(ctx) {
      const {self:h,sense,tick,nav} = ctx;
      if (mem.channel) {
        const s = h.skills[mem.channel.slot];
        // A live S16 charge already has a cooldown. Keep it while the engine reports charging.
        if (!s.charging && (s.charging === false || s.cooldownTicks > 0 || (h.lolRules && tick > mem.channel.tick)))
          delete mem.channel;
      }
      if (!h.hp || h.teleportTicksRemaining) return {};
      if (id !== h.championId) {
        id = h.championId;
        const role = archetypes[id] || (h.stats.attackRange >= 400 ?
          (h.stats.abilityPower > h.stats.attackDamage ? 'artillery_mage' : 'poke_adc') : 'diver');
        const apKit = ['Q','W','E','R'].some(k => ctx.myHeroSpec[k].primitives.some(p =>
          (p.damage?.abilityPowerBps || p.damage?.abilityPowerBpsByRank?.some(v => v > 0)) && !(p.damage?.attackDamageBps > 0)));
        starter = h.seatId[1] === '5' ? 'world_atlas'
          : ['artillery_mage','control_orb','enchanter'].includes(role) || ['assassin_shadow','skirmisher_wind'].includes(role) && apKit && h.seatId[1] !== '2' ? 'dorans_ring'
          : role === 'hook_engage' && id !== 'pyke' || id === 'malphite' ? 'dorans_shield' : 'dorans_blade';
        flow = require('./archetypes/'+role);
        micro = specialists.includes(id) ? require('./heroes/'+id) : undefined;
      }
      if (h.lolRules && id === 'nunu' && h.skills.W.activeUntil > tick) {
        const foes = sense.visibleEnemies.filter(e => e.hp > 0);
        const target = foes.find(e => e.id === mem.snowTarget) || foes.reduce((best,e) => !best ||
          hypot(e.position.x-h.position.x,e.position.y-h.position.y) < hypot(best.position.x-h.position.x,best.position.y-h.position.y) ? e : best,undefined);
        if (target) {
          const dx = target.position.x-h.position.x, dy = target.position.y-h.position.y;
          const gap = hypot(dx,dy) || 1, age = tick-(mem.snowTick ?? tick);
          const radius = 118+min(125,age*1.25), speed = 17+min(20,age*0.2);
          const vx = target.velocity.x, vy = target.velocity.y;
          const outward = (dx*vx+dy*vy)/gap, lateral = abs(dx*vy-dy*vx)/gap;
          const lead = min(8,max(0,(gap-radius)/speed));
          const dir = {x:round(dx+vx*lead),y:round(dy+vy*lead)};
          const move = {mode:'step_dir',dir};
          // Contact resolves during the roll. Throw only if pursuit loses the target or a fast crossing will miss.
          const escaping = outward > 37 && gap > radius+speed;
          const crossing = gap <= radius+speed*3 && lateral > speed && hypot(dx+vx*3,dy+vy*3) > gap;
          if (age>2 && (escaping || crossing)) return {move,cast:{slot:'W',targetPos:target.position}};
          return {move};
        }
        return {};
      }
      const held = holdStationaryChannel(ctx,mem);
      if (held) {
        if (h.seatId[1] === '4' && !h.stasisTicks && (ccLocked(h) || h.rootedTicks || h.blindedTicks || h.cleanseable===true ||
            h.hp+h.shield<h.maxHp*0.36 && (sense.activeSkillshots.length || sense.visibleEnemies.some(e=>e.hp>0 && hypot(e.position.x-h.position.x,e.position.y-h.position.y)<=780)))) {
          const order=macro(ctx,ctx.playbook);
          applySurvivalAndActives(ctx,held,order,true);
          order.guardCasts?.(held);
        }
        if (!held.instantCast && h.seatId[1] === '2' &&
            max(h.suppressedTicks || 0,h.tauntedTicks || 0,h.polymorphedTicks || 0,h.stasisTicks || 0) <= 1) {
          const slot = h.summoners.findIndex(s => s.spell === 'smite' && !s.cooldownTicks);
          const target = slot >= 0 && base.smiteTarget(ctx);
          if (target) held.instantCast = {slot:slot ? 'SUMMONER_2' : 'SUMMONER_1',targetUnitId:target.id};
        }
        return held;
      }
      const openingItem = h.lolRules ? starter : undefined;
      const opening = base.opening(ctx,openingItem);
      if (opening) return opening;
      const order = macro(ctx,ctx.playbook);
      order.lastRecallRequest = mem.lastRecallRequest;
      const action = base(ctx,order,openingItem);
      const finishTick = () => finish(ctx,action,order,mem);
      if (h.recallTicksRemaining || order.returningToShop || order.towerEscape || action.move?.mode === 'recall') return finishTick();
      const gapTo = unit => order.dist(h.position,unit.position);
      const brace = h.lolRules && (id === 'ksante' ? 'W' : id === 'briar' ? 'E' : undefined);
      if (brace && h.skills[brace].activeUntil > tick) {
        const start = (brace === 'W' ? h.stacks?.braceStart : h.stacks?.screamStart) ?? mem.brace?.tick ?? tick;
        const target = sense.visibleEnemies.find(e => e.hp && e.id === mem.brace?.targetId) || order.focus || order.target;
        action.move = stopMove();
        delete action.cast;
        if (target?.hp && tick-start >= (brace === 'W' ? 13 : 20) && !order.protectedFoe?.(target))
          action.cast = {slot:brace,targetPos:target.position};
        return finishTick();
      }
      const fixedCharge = h.lolRules && ['Q','W','E','R'].some(k => h.skills[k].charging &&
        ctx.myHeroSpec[k].primitives.some(p => p.id === 'P11' && (id === 'sion' && k === 'Q' || p.minRange >= p.range-30)));
      if (fixedCharge && fight.channel(ctx,action,order,mem)) return finishTick();
      const incomingShot = () => sense.activeSkillshots.some(s => fight.threatens(s,order.side,h.position,16));
      const trueLh = action.intentTag === '补刀' || action.intentTag === '技能补刀' || action.intentTag?.startsWith('共享');
      const tGap = order.target?.lane ? gapTo(order.target) : Infinity;
      const inFaceFoe = Boolean(order.target?.lane && sense.visibleEnemies.some(e => e.hp > 0 && !order.protectedFoe?.(e) &&
        gapTo(e)+45 < tGap && (trueLh
          ? (h.stats.attackRange < 350 ? gapTo(e) <= 145 && e.observedCasts?.some(c => tick-c.tick <= 30)
              : gapTo(e) <= 300 && (e.hp < e.maxHp*0.36 || e.observedCasts?.some(c => tick-c.tick <= 30)))
          : (gapTo(e) <= (h.stats.attackRange < 350 ? 220 : 380) ||
              gapTo(e) <= 480 && e.observedCasts?.some(c => tick-c.tick <= 30)))));
      const collecting = order.role==='bot' && action.intentTag==='接线过河' && !order.reinforce;
      const hittingStructure = order.role==='bot' && (order.convert || order.groupSiege) && order.target===order.structure && action.cast?.slot==='AA';
      const farmOrder = order.holdForFarm || order.avoidTrade;
      const answerPressure = order.role === 'bot' && farmOrder && !order.avoidTrade && h.hp >= h.maxHp*0.45 &&
        !action.cast && !action.instantCast && (incomingShot() || sense.visibleEnemies.some(e =>
          e.hp > 0 && !order.protectedFoe?.(e) && gapTo(e) <= max(500,h.stats.attackRange+43) &&
          (e.attackWindupTicks > 0 || e.observedCasts?.some(c => tick-c.tick <= 6))));
      if ((collecting || hittingStructure || order.laneDisengage || order.smiteApproach || farmOrder && !answerPressure && !inFaceFoe) &&
          !(h.lolRules && incomingShot() && ['Q','W','E'].some(k => ctx.myHeroSpec[k].primitives.some(p => p.id === 'P09')))) return finishTick();
      if (id === 'belveth' && h.lolRules && h.skills.R.rank && !h.skills.R.cooldownTicks &&
          !h.attackWindupTicks && !h.castLockTicksRemaining && !action.cast && !action.shopOp &&
          action.move?.mode !== 'recall' && !order.hold && !order.defense && !order.secure &&
          h.hp > h.maxHp*0.35 && order.enemiesNear <= order.alliesNear && !ccLocked(h)) {
        const coral=sense.companions?.find(c => c.owner===h.seatId && c.variant==='void_coral' &&
          c.expiresTick>tick && gapTo(c)<=500);
        if (coral && order.safeLanding(coral.position)) {
          action.cast={slot:'R',targetPos:coral.position};
          action.move=stopMove();
          return finishTick();
        }
      }
      const channeling = !order.secure && !action.shopOp && fight.channel(ctx,action,order,mem);
      const clearing = h.lolRules && order.obj && (order.pitMode === 'burn' || order.pitMode === 'steal' || !order.contestedPit && order.target === order.obj && !order.threatened && !order.reinforce);
      let combat;
      const frame = () => combat || (combat = fight(ctx,action,order,mem));
      const remoteOpportunity = () => {
        if (!h.lolRules || order.hold || action.cast || action.instantCast) return false;
        const f = frame();
        return (f.enemy && f.enemyDistance>1750) || ['Q','W','E','R'].some(k=>f.primitive(k,'P16')?.effect.kind==='ally_arrival' && f.ready(k));
      };
      if (order.secure) {
        action.instantCast = action.cast; delete action.cast;
        if (!h.attackCooldownTicks && !h.attackWindupTicks && gapTo(order.obj) <= h.stats.attackRange+68)
          action.cast = {slot:'AA',targetUnitId:order.obj.id};
      } else if (clearing && !channeling && !action.shopOp) {
        clearCamp(ctx,action,order,mem);
      } else if (!action.shopOp && !channeling && !clearing && (sense.visibleEnemies.some(e => e.hp > 0 && (!h.lolRules || gapTo(e) <= 1750)) ||
          (sense.activeSkillshots.length && (!h.lolRules || incomingShot())) ||
          ctx.allies.some(a => a.hp > 0 && a.hp < a.maxHp*0.5 && (!h.lolRules || gapTo(a) <= 1800)) ||
          (sense.visibleEnemies.length || ctx.myHeroSpec.R.primitives.some(p=>p.id==='P16')) && remoteOpportunity())) {
        const f = frame();
        if (id === 'yasuo' && f.ready('R') && f.foes.some(e => e.airborneTicks > 1 && f.safe(e.position) && f.cast('R',e))) {
          action.move = stopMove();
        } else if (h.attackWindupTicks) {
          action.move = stopMove();
          if (id === 'yasuo' && (f.foes.some(e => e.airborneTicks > 0 && e.airborneTicks <= h.attackWindupTicks) || f.incoming()))
            flow(f,['R','W']);
        }
        else if (!(action.intentTag === '补刀' && h.hp >= h.maxHp*0.35 && !(f.enemy && (inFaceFoe || f.gapTo(f.enemy) <= 420))) &&
            !(order.target?.lane && action.cast?.slot === 'AA' && !(inFaceFoe && f.enemy)) &&
            !(h.lolRules && order.target?.kind==='nexus' && h.hp>h.maxHp*0.35 &&
              gapTo(order.target)<=h.stats.attackRange+100 &&
              !incomingShot() &&
              (order.target.hp<=1500 || sense.minions.some(m=>m.hp && m.side===order.side && order.dist(m.position,order.target.position)<=800))) && (!order.hold || order.threatened || inFaceFoe) && (!farmOrder || answerPressure) && !retainLaneAction(ctx,order,f)) {
          if (inFaceFoe && f.enemy && order.target?.lane && action.cast?.slot === 'AA') { delete action.cast; order.hold = false; }
          if (!order.hold && !answerPressure) fight.walk(f,f.enemy);
          if (micro) micro(f,flow); else if (!order.hold) flow(f);
          if (!order.hold && !action.cast && f.enemy) f.aa(f.enemy);
          const ignite = h.summoners.findIndex(s => s.spell === 'ignite' && !s.cooldownTicks);
          if (!action.instantCast && ignite >= 0 && f.enemy && f.gapTo(f.enemy) <= 600 &&
              f.enemy.hp+f.enemy.shield <= (12+h.level*3)*5)
            action.instantCast = {slot:ignite ? 'SUMMONER_2':'SUMMONER_1',targetUnitId:f.enemy.id};
          if (h.lolRules && !order.hold && !action.instantCast && f.enemy) {
            const ghost = h.summoners.findIndex(s => s.spell === 'ghost' && !s.cooldownTicks);
            const d = f.gapTo(f.enemy), range = h.stats.attackRange;
            if (ghost >= 0 && (d > range+80 && d <= 1200 && h.hp >= h.maxHp*0.35 ||
                range >= 400 && d < range*0.75 || d <= 900 && (order.enemiesNear >= 2 || order.alliesNear >= 2)))
              action.instantCast = {slot:ghost ? 'SUMMONER_2' : 'SUMMONER_1'};
          }
        }
      }
      if (clearing && order.pitMode) return finishTick();
      // Stack Steel Tempest on the wave between engagements, without spending a primed tornado on a last hit.
      if (id === 'yasuo' && !action.cast && !action.shopOp && !h.attackWindupTicks &&
          !h.skills.Q.cooldownTicks && (h.skills.Q.stage || 0) < 2 && order.target?.lane && order.target.kind !== 'turret' &&
          sense.minions.includes(order.target) && gapTo(order.target) <= 450)
        action.cast = {slot:'Q',targetPos:order.target.position};
      if (h.resourceType === 'ammo' && !h.resource && action.cast?.slot === 'AA') delete action.cast;
      if (h.attackWindupTicks && action.move) action.move = stopMove();
      return finishTick();
    }
  };
};
