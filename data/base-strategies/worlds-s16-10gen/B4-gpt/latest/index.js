const macro = require('./macro');
const base = require('./base');
const fight = require('./teamfight');
const signal = require('./comms');
const roles = require('./roles');
const specialists = require('./specialists');

exports.createAgent = () => {
  let id, flow, micro, starter, mem = {};
  return {
    onMatchStart() {
      macro.reset?.();
      base.reset();
      mem = {};
      id = undefined;
    },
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
        const fallback = h.stats.abilityPower > h.stats.attackDamage ? 'artillery_mage' : 'poke_adc';
        const role = roles[id] || (h.stats.attackRange >= 400 ? fallback : 'diver');
        flow = require('./archetypes/' + role);
        micro = specialists.includes(id) ? require('./heroes/' + id) : undefined;
        if (['artillery_mage', 'control_orb', 'enchanter'].includes(role)) starter = 'dorans_ring';
        else if (role === 'hook_engage' && id !== 'pyke' || id === 'malphite') starter = 'dorans_shield';
        else starter = 'dorans_blade';
      }
      const opening = base.opening(ctx, h.lolRules && h.gold >= ctx.shop.goldNeeded(starter) ? starter : undefined);
      if (opening) return opening;
      const order = macro(ctx, ctx.playbook);
      const action = base(ctx, order);
      if (order.returningToShop || order.towerEscape) return action;
      if (order.laneDisengage || order.holdForFarm || order.avoidTrade) {
        order.guardMove?.(action);
        order.guardCasts?.(action);
        const message = signal(ctx,order);
        if (message) action.commsOp = message;
        return action;
      }
      const channeling = !order.secure && !h.recallTicksRemaining && !action.shopOp && fight.channel(ctx,action,order,mem);
      if (!channeling && !order.retreatLocked && order.combat && !h.attackWindupTicks) {
        const f = fight(ctx, action, order, mem);
        const approach = action.move;
        if (micro) micro(f, flow);
        else flow(f, undefined, order.target);
        if (h.attackCooldownTicks > 0 && !action.instantCast && order.dist(h.position, order.target.position) <= h.stats.attackRange + 43) {
          const reset = ['Q', 'W', 'E', 'R'].find(slot => f.kit[slot].resetsAutoAttack && f.kit[slot].targeting === 'self' &&
            action.cast?.slot !== slot && f.ready(slot) && !f.recast(slot) && !(h.skills[slot].activeUntil > ctx.tick));
          if (reset) f.cast(reset, undefined, undefined, 0, f.here, true);
        }
        for (const key of ['instantCast', 'cast']) {
          const cmd = action[key];
          if (!cmd) continue;
          if (cmd.targetUnitId && cmd.targetUnitId !== order.target.id && order.enemies.some(e => e.id === cmd.targetUnitId)) {
            delete action[key];
            if (cmd.slot === 'AA') action.move = approach;
            continue;
          }
          const skill = f.kit[cmd.slot];
          const dash = skill?.primitives?.find(p => p.id === 'P07' || p.id === 'P20' || p.id === 'P26' ||
            p.followup?.kind === 'dash_to_mark' && f.recast(cmd.slot));
          if (!dash) continue;
          const unit = cmd.targetUnitId && [...f.foes, ...ctx.allies, ...(ctx.sense.wards || [])].find(u => u.id === cmd.targetUnitId);
          const aim = skill.targeting === 'unit' && unit ? unit.position : cmd.targetPos || unit?.position;
          if (!aim || h.grounded) { delete action[key]; continue; }
          const gap = f.dist(f.here, aim);
          const land = f.offset(f.here, aim, Math.min(gap, dash.dashDistance || gap));
          const ticks = (dash.dashTicks || dash.castDelayTicks || 0) + 6;
          if (!order.fightSafe(land, ticks)) delete action[key];
        }
        if (!action.cast && order.fightSafe(h.position)) f.aa(order.target);
        if (action.cast?.slot === 'AA' && !action.instantCast && h.stats.attackRange >= 400 && ['zeri','smolder','ezreal'].includes(id)) {
          const target = ctx.sense.visibleEnemies.find(e => e.id === action.cast.targetUnitId);
          const q = f.kit.Q.primitives[0];
          if (target && f.ready('Q') && !f.recast('Q') && ['unit','direction'].includes(f.kit.Q.targeting)) {
            const aim = q.projectileSpeed ? ctx.math.predictIntercept(f.here,target.position,target.velocity,q.projectileSpeed) || target.position : target.position;
            if (!q.blockedByMinions || !ctx.math.isBlockedByMinion(f.here,aim,q.width)) f.cast('Q',target,aim,f.reach('Q'),f.here,true);
          }
        }
        if (action.move?.mode === 'path_to' && !order.fightSafe(action.move.target)) action.move = {mode: 'stop'};
        const heal = h.summoners.findIndex(s => s.spell === 'heal' && !s.cooldownTicks);
        const ignite = h.summoners.findIndex(s => s.spell === 'ignite' && !s.cooldownTicks);
        const target = order.target;
        if (!action.instantCast && heal >= 0 && h.hp < h.maxHp * 0.48 && order.threatened) {
          action.instantCast = {slot: heal ? 'SUMMONER_2' : 'SUMMONER_1'};
        } else if (!action.instantCast && ignite >= 0 && order.dist(h.position, target.position) <= 600 &&
            target.hp + (target.shield || 0) <= (12 + h.level * 3) * 5) {
          action.instantCast = {slot: ignite ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: target.id};
        }
      }
      if (h.attackWindupTicks && (action.move?.mode === 'path_to' || action.move?.mode === 'step_dir')) {
        action.move = {mode: 'stop'};
      }
      order.guardMove?.(action);
      order.guardCasts?.(action);
      const message = signal(ctx, order);
      if (message) action.commsOp = message;
      return action;
    }
  };
};
