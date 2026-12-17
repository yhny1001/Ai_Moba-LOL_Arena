const macro = require('./macro');
const base = require('./base');
const fight = require('./teamfight');
const signal = require('./comms');
const archetypes = require('./roles');
const specialists = require('./specialists');

exports.createAgent = () => {
  let mem = {};
  let id;
  let flow;
  let micro;
  let starter;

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
        const role = archetypes[id] || (
          h.stats.attackRange >= 400
            ? (h.stats.abilityPower > h.stats.attackDamage ? 'artillery_mage' : 'poke_adc')
            : 'diver'
        );
        const apStarter = ['artillery_mage', 'control_orb', 'enchanter'].includes(role) ||
          ['gwen', 'gragas', 'mordekaiser', 'rumble', 'diana', 'ekko', 'fizz', 'akali', 'katarina', 'sylas', 'kennen'].includes(id);
        const shieldStarter = (role === 'hook_engage' && id !== 'pyke') ||
          ['malphite', 'ornn', 'shen', 'sion', 'dr_mundo', 'poppy', 'skarner', 'sejuani', 'zac'].includes(id);
        starter = apStarter ? 'dorans_ring' : shieldStarter ? 'dorans_shield' : 'dorans_blade';
        flow = require('./archetypes/' + role);
        micro = specialists.includes(id) ? require('./heroes/' + id) : undefined;
      }

      const opening = base.opening(ctx, h.lolRules && h.gold >= 450 ? starter : undefined);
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

      if (order.retreatLocked) {
        if (!action.instantCast && order.threatened && h.hp + h.shield < h.maxHp * 0.22 &&
          h.inventory.some(i => i?.itemId === 'zhonya_hourglass' && !i.cooldownTicks)) {
          action.instantCast = { slot: 'ITEM_ACTIVE', targetUnitId: 'zhonya_hourglass' };
        }
        order.guardMove?.(action);
        order.guardCasts?.(action);
        const message = signal(ctx, order);
        if (message) action.commsOp = message;
        return action;
      }

      const clearing = h.lolRules && order.obj && order.target === order.obj && !order.threatened;
      const hasCombatContext = ctx.sense.visibleEnemies.length ||
        ctx.sense.activeSkillshots.length ||
        ctx.allies.some(a => a.hp > 0 && a.hp < a.maxHp * 0.5);

      if (order.secure) {
        action.instantCast = action.cast;
        delete action.cast;
        if (!h.attackCooldownTicks && !h.attackWindupTicks &&
          order.dist(h.position, order.obj.position) <= h.stats.attackRange + 68) {
          action.cast = { slot: 'AA', targetUnitId: order.obj.id };
        }
      } else if (!channeling && !clearing && !h.recallTicksRemaining && !action.shopOp && hasCombatContext) {
        const f = fight(ctx, action, order, mem);
        if (id === 'yasuo' && f.ready('R') && !order.hold &&
          f.foes.some(e => e.airborneTicks > 1 && f.safe(e.position) && f.cast('R', e))) {
          action.move = { mode: 'stop' };
        } else if (h.attackWindupTicks) {
          action.move = { mode: 'stop' };
          if (id === 'yasuo' && !order.hold &&
            (f.foes.some(e => e.airborneTicks > 0 && e.airborneTicks <= h.attackWindupTicks) || f.incoming())) {
            flow(f, ['R', 'W']);
          }
        } else {
          const minionTarget = ctx.sense.minions.includes(order.target);
          const minionAa = Boolean(minionTarget && action.cast?.slot === 'AA');
          const farmApproach = Boolean(
            (action.intentTag === '补刀' || action.intentTag === '走位补刀') &&
            h.hp >= h.maxHp * 0.35 &&
            !order.contestedPit
          );
          const preserveFarm = minionAa || farmApproach;
          const hittingStructure = Boolean(order.structure && order.target === order.structure);
          const allyFighting = Boolean(f.enemy && ctx.allies.some(a =>
            a.hp > 0 &&
            f.dist(a.position, f.enemy.position) <= a.stats.attackRange + 250 &&
            (a.hp < a.maxHp * 0.72 || (!hittingStructure && a.attackCooldownTicks > 0))
          ));
          const focusOverride = Boolean(f.enemy && (
            order.request?.targetId === f.enemy.id ||
            order.contestedPit ||
            (allyFighting && f.dist(f.here, f.enemy.position) <= Math.max(h.stats.attackRange + 300, 850))
          ));
          const laneHoldTrade = ctx.tick < 14400 && !order.defense && !order.epic && !order.wantTrade && !order.commit &&
            !focusOverride && !(f.enemy && f.enemy.hp < f.enemy.maxHp * 0.40 && order.alliesNear >= order.enemiesNear);
          if (!order.hold && !preserveFarm && !laneHoldTrade && (focusOverride || !hittingStructure)) {
            if (action.cast?.slot === 'AA' && action.cast.targetUnitId !== f.enemy?.id) delete action.cast;
            fight.walk(f, f.enemy);
            if (micro) micro(f, flow);
            else flow(f);
            if (!action.cast && f.enemy) {
              f.aa(f.enemy);
            }
          }
          const threat = h.hp + h.shield < h.maxHp * 0.2 && f.enemy &&
            f.dist(f.here, f.enemy.position) <= 550;
          if (!action.instantCast && threat) {
            const flash = h.summoners.findIndex(s => s.spell === 'flash' && !s.cooldownTicks);
            const landing = f.offset(f.here, f.enemy.position, -400);
            if (h.inventory.some(i => i?.itemId === 'zhonya_hourglass' && !i.cooldownTicks)) {
              action.instantCast = { slot: 'ITEM_ACTIVE', targetUnitId: 'zhonya_hourglass' };
            } else if (flash >= 0 && f.safe(landing) && ctx.nav.isWalkable(landing)) {
              action.instantCast = { slot: flash ? 'SUMMONER_2' : 'SUMMONER_1', targetPos: landing };
            }
          }
          const ignite = h.summoners.findIndex(s => s.spell === 'ignite' && !s.cooldownTicks);
          if (!order.hold && !action.instantCast && ignite >= 0 && f.enemy &&
            f.dist(f.here, f.enemy.position) <= 600 &&
            f.enemy.hp + f.enemy.shield <= (12 + h.level * 3) * 5) {
            action.instantCast = { slot: ignite ? 'SUMMONER_2' : 'SUMMONER_1', targetUnitId: f.enemy.id };
          }
        }
      }

      if (id === 'yasuo' && !order.hold && !action.cast && !action.shopOp &&
        !h.recallTicksRemaining && !h.attackWindupTicks && !h.skills.Q.cooldownTicks &&
        (h.skills.Q.stage || 0) < 2 && order.target?.lane && order.target.kind !== 'turret' &&
        ctx.sense.minions.includes(order.target) &&
        order.dist(h.position, order.target.position) <= 450) {
        action.cast = { slot: 'Q', targetPos: order.target.position };
      }

      if (h.resourceType === 'ammo' && !h.resource && action.cast?.slot === 'AA') {
        delete action.cast;
      }
      if (!h.attackWindupTicks && !h.recallTicksRemaining && !order.atShop && !action.shopOp && !order.retreatLocked) {
        const aoe = ctx.sense.activeSkillshots.find(s =>
          s.side !== order.side && s.geometry?.shape === 'circle' && s.geometry.center &&
          s.ticksToImpact > 0 && s.ticksToImpact <= 25 &&
          order.dist(h.position, s.geometry.center) <= (s.geometry.radius || 140) + 45
        );
        if (aoe) {
          const c = aoe.geometry.center;
          const dx = h.position.x - c.x;
          const dy = h.position.y - c.y;
          const len = Math.hypot(dx, dy);
          const back = order.retreat || order.fountain;
          const dir = len > 10 ? { x: dx, y: dy } : { x: back.x - h.position.x, y: back.y - h.position.y };
          action.move = { mode: 'step_dir', dir };
        }
      }
      if (h.attackWindupTicks && action.move) {
        action.move = { mode: 'stop' };
      }

      order.guardMove?.(action);
      order.guardCasts?.(action);
      const message = signal(ctx, order);
      if (message) action.commsOp = message;
      return action;
    }
  };
};
