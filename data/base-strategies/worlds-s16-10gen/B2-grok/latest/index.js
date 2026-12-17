const macro = require('./macro'), base = require('./base'), fight = require('./teamfight'), signal = require('./comms');
const archetypes = require('./roles'), specialists = require('./specialists');
const campSpells = ['P01','P02','P03','P04','P05','P06','P11','P19','P24'];
function clearCamp(ctx,action,order,mem) {
  const h = ctx.self, camp = order.obj;
  if (order.role !== 'jungle' || order.hold || action.move?.mode !== 'stop' || action.cast || h.attackWindupTicks || !camp.hp ||
      order.dist(h.position,camp.position) > Math.min(550,h.stats.attackRange+68) ||
      camp.hp <= ctx.math.estimateDamage('AA',camp.id)) return;
  for (const slot of ['Q','E','W']) {
    const state = h.skills[slot], skill = ctx.myHeroSpec[slot];
    if (!state.rank || state.cooldownTicks || state.recastUntil > ctx.tick ||
        h.resourceType === 'mana' && h.mana - (skill.manaCostByRank[state.rank-1] || 0) < h.maxMana*0.35) continue;
    const parts = skill.primitives;
    if (!parts.some(p => campSpells.includes(p.id) && !p.heroesOnly && (p.damage || p.stages)) ||
        parts.some(p => ['P07','P08','P14','P20','P26'].includes(p.id))) continue;
    if (fight(ctx,action,order,mem).cast(slot,camp)) return;
  }
}
exports.createAgent = () => {
  let mem = {}, id, flow, micro, starter;
  return {
    onMatchStart() { macro.reset?.(); base.reset(); mem = {}; id = undefined; },
    onTick(ctx) {
      const h = ctx.self;
      if (mem.channel) {
        const s = h.skills[mem.channel.slot];
        // A live S16 charge already has a cooldown. Keep it while the engine reports charging.
        if (!s.charging && (s.charging === false || s.cooldownTicks > 0 || (h.lolRules && ctx.tick > mem.channel.tick)))
          delete mem.channel;
      }
      if (!h.hp || h.teleportTicksRemaining) return {};
      if (id !== h.championId) {
        id = h.championId;
        const role = archetypes[id] || (h.stats.attackRange >= 400 ?
          (h.stats.abilityPower > h.stats.attackDamage ? 'artillery_mage' : 'poke_adc') : 'diver');
        starter = ['artillery_mage','control_orb','enchanter'].includes(role) ? 'dorans_ring' :
          role === 'hook_engage' && id !== 'pyke' || id === 'malphite' ? 'dorans_shield' : 'dorans_blade';
        flow = require('./archetypes/'+role);
        micro = specialists.includes(id) ? require('./heroes/'+id) : undefined;
      }
      const opening = base.opening(ctx, h.lolRules && h.gold >= 450 ? starter : undefined);
      if (opening) return opening;
      const order = macro(ctx,ctx.playbook), action = base(ctx,order);
      if (order.returningToShop || order.towerEscape) return action;
      if (order.laneDisengage || order.holdForFarm || order.avoidTrade) {
        order.guardMove?.(action);
        order.guardCasts?.(action);
        const message = signal(ctx,order);
        if (message) action.commsOp = message;
        return action;
      }
      const channeling = !order.secure && !h.recallTicksRemaining && !action.shopOp && fight.channel(ctx,action,order,mem);
      const clearing = order.role === 'jungle' && order.obj && order.obj.hp > 0 && (order.secure || order.target === order.obj) &&
        !order.contestedPit && order.enemiesNear < 2 && !order.threatened && !order.reinforce;
      if (order.secure) {
        action.instantCast = action.cast; delete action.cast;
        if (!h.attackCooldownTicks && !h.attackWindupTicks && order.dist(h.position,order.obj.position) <= h.stats.attackRange+68)
          action.cast = {slot:'AA',targetUnitId:order.obj.id};
      } else if (clearing && !channeling && !h.recallTicksRemaining && !action.shopOp) {
        clearCamp(ctx,action,order,mem);
      } else if (!channeling && !clearing && !h.recallTicksRemaining && !action.shopOp && (ctx.sense.visibleEnemies.length || ctx.sense.activeSkillshots.length ||
          ctx.allies.some(a => a.hp > 0 && a.hp < a.maxHp*0.5) ||
          (order.focus && order.alliesNear >= order.enemiesNear && order.dist(h.position, order.focus.position) < 1100) ||
          (order.request && order.dist(h.position, order.request.rallyPos || h.position) < 1800))) {
        const f = fight(ctx,action,order,mem);
        // Retarget: scrub pending camp AA when focus-firing heroes (preserve windup).
        if (f.enemy && action.cast?.slot === 'AA' && order.obj && action.cast.targetUnitId === order.obj.id && !h.attackWindupTicks)
          delete action.cast;
        if (id === 'yasuo' && f.ready('R') && f.foes.some(e => e.airborneTicks > 1 && f.safe(e.position) && f.cast('R',e))) {
          action.move = {mode:'stop'};
        } else if (h.attackWindupTicks) {
          action.move = {mode:'stop'};
          if (id === 'yasuo' && (f.foes.some(e => e.airborneTicks > 0 && e.airborneTicks <= h.attackWindupTicks) || f.incoming()))
            flow(f,['R','W']);
        }
        else if (!(action.intentTag === '补刀' && h.hp >= h.maxHp*0.35 && !(f.enemy && f.dist(f.here,f.enemy.position) <= 420)) &&
            !(order.target?.lane && action.cast?.slot === 'AA' && !(f.enemy && f.enemy.hp < f.enemy.maxHp*0.4)) && (!order.hold || order.threatened || order.alliesNear >= order.enemiesNear)) {
          if (!order.hold) fight.walk(f,f.enemy);
          if (micro) micro(f,flow); else if (!order.hold) flow(f);
          if (!order.hold && f.enemy && (!action.cast || action.cast.slot === 'AA' && action.cast.targetUnitId !== f.enemy.id && !h.attackWindupTicks))
            f.aa(f.enemy);
          const ignite = h.summoners.findIndex(s => s.spell === 'ignite' && !s.cooldownTicks);
          const threat = h.hp+h.shield < h.maxHp*0.2 && f.enemy && f.dist(f.here,f.enemy.position) <= 550;
          if (!action.instantCast && threat) {
            const flash = h.summoners.findIndex(s => s.spell === 'flash' && !s.cooldownTicks);
            const landing = f.offset(f.here,f.enemy.position,-400);
            if (h.inventory.some(i => i?.itemId === 'zhonya_hourglass' && !i.cooldownTicks))
              action.instantCast = {slot:'ITEM_ACTIVE',targetUnitId:'zhonya_hourglass'};
            else if (flash >= 0 && f.safe(landing) && ctx.nav.isWalkable(landing))
              action.instantCast = {slot:flash ? 'SUMMONER_2':'SUMMONER_1',targetPos:landing};
          }
          if (!action.instantCast && ignite >= 0 && f.enemy && f.dist(f.here,f.enemy.position) <= 600 &&
              f.enemy.hp+f.enemy.shield <= (12+h.level*3)*5)
            action.instantCast = {slot:ignite ? 'SUMMONER_2':'SUMMONER_1',targetUnitId:f.enemy.id};
        }
      }
      // Stack Steel Tempest on the wave between engagements, without spending a primed tornado on a last hit.
      if (id === 'yasuo' && !action.cast && !action.shopOp && !h.recallTicksRemaining && !h.attackWindupTicks &&
          !h.skills.Q.cooldownTicks && (h.skills.Q.stage || 0) < 2 && order.target?.lane && order.target.kind !== 'turret' &&
          ctx.sense.minions.includes(order.target) && order.dist(h.position,order.target.position) <= 450)
        action.cast = {slot:'Q',targetPos:order.target.position};
      if (h.resourceType === 'ammo' && !h.resource && action.cast?.slot === 'AA') delete action.cast;
      if (h.attackWindupTicks && action.move) action.move = {mode:'stop'};
      order.guardMove?.(action);
      order.guardCasts?.(action);
      const message = signal(ctx,order);
      if (message) action.commsOp = message;
      return action;
    }
  };
};