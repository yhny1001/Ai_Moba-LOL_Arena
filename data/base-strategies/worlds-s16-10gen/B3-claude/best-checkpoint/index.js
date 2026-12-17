const macro = require('./macro'), base = require('./base'), fight = require('./teamfight'), signal = require('./comms');
// Lethal defense reads raw threats, independent of order.hold / f.enemy / windup branches.
function emergency(ctx, order) {
  const h = ctx.self, here = h.position, dist = order.dist;
  if (h.hp + (h.shield || 0) >= h.maxHp*0.28) return;
  const foe = order.side === 'blue' ? 'red' : 'blue';
  const near = ctx.sense.visibleEnemies.filter(e => e.hp > 0 && dist(here,e.position) <= 750);
  const shot = ctx.sense.activeSkillshots.some(s => s.side !== order.side && s.ticksToImpact <= 10 &&
    dist(here,s.geometry?.shape === 'circle' ? s.geometry.center : s.position) <= (s.geometry?.radius || 0)+300);
  const turret = ctx.sense.structures.some(s => s.kind === 'turret' && s.side === foe && s.hp && s.aggroTargetId === h.id);
  if (!near.length && !shot && !turret) return;
  const zhonya = h.inventory.find(i => i?.itemId === 'zhonya_hourglass' && !i.cooldownTicks);
  if (zhonya && (near.length || shot)) return {slot:'ITEM_ACTIVE',targetUnitId:'zhonya_hourglass'};
  const flash = h.summoners.findIndex(s => s.spell === 'flash' && !s.cooldownTicks);
  if (flash < 0) return;
  const home = order.retreat && dist(here,order.retreat) > 300 ? order.retreat : order.fountain;
  const d = dist(here,home) || 1, step = Math.min(400,d);
  if (step < 150) return;
  const landing = {x:Math.round(Math.max(0,Math.min(16000,here.x+(home.x-here.x)*step/d))),
    y:Math.round(Math.max(0,Math.min(16000,here.y+(home.y-here.y)*step/d)))};
  if (!ctx.nav.isWalkable(landing)) return;
  return {slot:flash ? 'SUMMONER_2':'SUMMONER_1',targetPos:landing};
}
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
      // Team vision can reveal a fight in another lane while the jungler is finishing a safe camp.
      const clearing = h.lolRules && order.obj && order.target === order.obj && !order.threatened;
      if (order.secure) {
        action.instantCast = action.cast; delete action.cast;
        if (!h.attackCooldownTicks && !h.attackWindupTicks && order.dist(h.position,order.obj.position) <= h.stats.attackRange+68)
          action.cast = {slot:'AA',targetUnitId:order.obj.id};
      } else if (!channeling && !clearing && !h.recallTicksRemaining && !action.shopOp && (ctx.sense.visibleEnemies.length || ctx.sense.activeSkillshots.length ||
          ctx.allies.some(a => a.hp > 0 && a.hp < a.maxHp*0.5))) {
        const f = fight(ctx,action,order,mem);
        if (id === 'yasuo' && f.ready('R') && f.foes.some(e => e.airborneTicks > 1 && f.safe(e.position) && f.cast('R',e))) {
          action.move = {mode:'stop'};
        } else if (h.attackWindupTicks) {
          action.move = {mode:'stop'};
          if (id === 'yasuo' && (f.foes.some(e => e.airborneTicks > 0 && e.airborneTicks <= h.attackWindupTicks) || f.incoming()))
            flow(f,['R','W']);
        }
        else if (!(action.intentTag === '补刀' && h.hp >= h.maxHp*0.35 && !(f.enemy && f.dist(f.here,f.enemy.position) <= 420)) &&
            !(order.target?.lane && action.cast?.slot === 'AA') && (!order.hold || order.threatened)) {
          if (!order.hold) fight.walk(f,f.enemy);
          if (micro) micro(f,flow); else if (!order.hold) flow(f);
          if (!order.hold && !action.cast && f.enemy) f.aa(f.enemy);
          const ignite = h.summoners.findIndex(s => s.spell === 'ignite' && !s.cooldownTicks);
          if (!action.instantCast && h.cleanseable && h.hp < h.maxHp*0.7) {
            const cl = h.summoners.findIndex(s => s.spell === 'cleanse' && !s.cooldownTicks);
            if (cl >= 0) action.instantCast = {slot:cl ? 'SUMMONER_2':'SUMMONER_1'};
          }
          if (!action.instantCast && ignite >= 0 && f.enemy && f.dist(f.here,f.enemy.position) <= 600 &&
              f.enemy.hp+f.enemy.shield <= (12+h.level*3)*5)
            action.instantCast = {slot:ignite ? 'SUMMONER_2':'SUMMONER_1',targetUnitId:f.enemy.id};
        }
      }
      if (!h.recallTicksRemaining && !action.shopOp) {
        const escape = emergency(ctx,order);
        if (escape) {
          action.instantCast = escape;
          if (escape.slot === 'ITEM_ACTIVE') { delete action.cast; action.move = {mode:'stop'}; }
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