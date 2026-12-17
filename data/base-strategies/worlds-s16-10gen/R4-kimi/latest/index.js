const macro = require('./macro'), base = require('./base'), fight = require('./teamfight'), signal = require('./comms');
const archetypes = require('./roles'), specialists = require('./specialists');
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
      let emergencyEscape = false;
      // Team vision can reveal a fight in another lane while the jungler is finishing a safe camp.
      const clearing = h.lolRules && order.obj && order.target === order.obj && !order.threatened;
      if (order.secure) {
        action.instantCast = action.cast; delete action.cast;
        if (!h.attackCooldownTicks && !h.attackWindupTicks && order.dist(h.position,order.obj.position) <= h.stats.attackRange+68)
          action.cast = {slot:'AA',targetUnitId:order.obj.id};
      } else if ((!order.retreatLocked || h.cleanseable || h.hp+h.shield < h.maxHp*0.28) &&
          !channeling && !clearing && !h.recallTicksRemaining && !action.shopOp &&
          (ctx.sense.visibleEnemies.length || ctx.sense.activeSkillshots.length ||
          ctx.allies.some(a => a.hp > 0 && a.hp < a.maxHp*0.5))) {
        const f = fight(ctx,action,order,mem);
        // Spend defensive summoners in the fight itself instead of dying with them available.
        const closeThreat = (f.enemy || order.focus) &&
          f.dist(f.here,(f.enemy || order.focus).position) <= 900;
        if (!action.instantCast && h.cleanseable && closeThreat) {
          const cleanse = h.summoners.findIndex(s => s.spell === 'cleanse' && !s.cooldownTicks);
          if (cleanse >= 0) action.instantCast = {slot:cleanse ? 'SUMMONER_2':'SUMMONER_1',targetUnitId:h.id};
        }
        if (!action.instantCast && closeThreat && h.hp < h.maxHp*0.48) {
          const barrier = h.summoners.findIndex(s => s.spell === 'barrier' && !s.cooldownTicks);
          const heal = h.summoners.findIndex(s => s.spell === 'heal' && !s.cooldownTicks);
          if (barrier >= 0) action.instantCast = {slot:barrier ? 'SUMMONER_2':'SUMMONER_1',targetUnitId:h.id};
          else if (heal >= 0 && h.hp < h.maxHp*0.42) action.instantCast = {slot:heal ? 'SUMMONER_2':'SUMMONER_1',targetUnitId:h.id};
        }
        // Lethal defense precedes both offensive micro and the ordinary windup stop.
        const lethalThreat = f.enemy || order.focus;
        if (!action.instantCast && lethalThreat && h.hp+h.shield < h.maxHp*0.20 &&
            f.dist(f.here,lethalThreat.position) <= 600) {
          const flash = h.summoners.findIndex(s => s.spell === 'flash' && !s.cooldownTicks);
          const landing = f.offset(f.here,lethalThreat.position,-400);
          if (h.inventory.some(i => i?.itemId === 'zhonya_hourglass' && !i.cooldownTicks))
            action.instantCast = {slot:'ITEM_ACTIVE',targetUnitId:'zhonya_hourglass'};
          else if (flash >= 0 && f.safe(landing) && ctx.nav.isWalkable(landing)) {
            action.instantCast = {slot:flash ? 'SUMMONER_2':'SUMMONER_1',targetPos:landing};
            action.move = {mode:'path_to',target:landing};
            delete action.cast;
            emergencyEscape = true;
          }
        }
        if (!emergencyEscape && id === 'yasuo' && f.ready('R') && f.foes.some(e => e.airborneTicks > 1 && f.safe(e.position) && f.cast('R',e))) {
          action.move = {mode:'stop'};
        } else if (h.attackWindupTicks && !emergencyEscape) {
          action.move = {mode:'stop'};
          if (id === 'yasuo' && (f.foes.some(e => e.airborneTicks > 0 && e.airborneTicks <= h.attackWindupTicks) || f.incoming()))
            flow(f,['R','W']);
        }
        else if (!emergencyEscape &&
            !(action.intentTag === '补刀' && h.hp >= h.maxHp*0.35 && !(f.enemy && f.dist(f.here,f.enemy.position) <= 420)) &&
            !(order.target?.lane && action.cast?.slot === 'AA') && (!order.hold || order.threatened)) {
          if (!order.hold) fight.walk(f,f.enemy);
          if (micro) micro(f,flow); else if (!order.hold) flow(f);
          if (!order.hold && !action.cast && f.enemy) f.aa(f.enemy);
          const ignite = h.summoners.findIndex(s => s.spell === 'ignite' && !s.cooldownTicks);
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
      if (h.attackWindupTicks && action.move && !order.retreatLocked && !emergencyEscape) action.move = {mode:'stop'};
      order.guardMove?.(action);
      order.guardCasts?.(action);
      const message = signal(ctx,order);
      if (message) action.commsOp = message;
      return action;
    }
  };
};