const walkTo=target=>({mode:'path_to',target});
const stopMove=()=>({mode:'stop'});
const {min,max,round,hypot,abs} = Math;
function toward(from,to,step) {
  const dx=to.x-from.x, dy=to.y-from.y, d=hypot(dx,dy) || 1;
  const clip=n=>round(max(0,min(16000,n)));
  return {x:clip(from.x+dx*step/d),y:clip(from.y+dy*step/d)};
}
const fight = require('./teamfight');
const stationary = {karthus:['R'],katarina:['R'],malzahar:['R'],fiddlesticks:['W','R'],miss_fortune:['R'],
  vel_koz:['R'],caitlyn:['R'],galio:['R'],nunu:['R'],jhin:['R'],xerath:['R'],master_yi:['W']};
const activate=(item,targetPos)=>({slot:'ITEM_ACTIVE',targetUnitId:item,...(targetPos && {targetPos})});
const ccLocked=h=>h.stunnedTicks || h.silencedTicks || h.suppressedTicks || h.airborneTicks || h.polymorphedTicks || h.tauntedTicks || h.stasisTicks;
function holdStationaryChannel(ctx,mem) {
  const h = ctx.self, slots = stationary[h.championId];
  if (!h.lolRules) return;
  const breath = h.championId === 'aurelion_sol' && h.skills.Q.activeUntil > ctx.tick;
  const flying = breath && (h.skills.W.activeUntil > ctx.tick || h.transformedUntil > ctx.tick);
  const named = breath || slots?.some(k => h.skills[k].charging || h.castLockTicksRemaining > 0 && h.skills[k].activeUntil > ctx.tick);
  if (!named) return;
  const dist = (a,b) => hypot(a.x-b.x,a.y-b.y);
  const foes = ctx.sense.visibleEnemies.filter(e => e.hp > 0), stop = {move:stopMove()};
  const lethal = foes.find(e => dist(h.position,e.position) <= (e.attackRange || 175)+85 &&
    h.hp+h.shield <= (e.attackDamage || 0)*100/(100+max(0,h.stats.armor)));
  const side = h.seatId[0] === 'B' ? 'blue' : 'red';
  const shots = ctx.sense.activeSkillshots;
  // The observation exposes geometry but no damage for enemy spells.
  const imminent = h.hp+h.shield <= h.maxHp*0.20 && shots.some(s => fight.threatens(s,side,h.position,8));
  const hardCc = (h.suppressedTicks || 0) > 0 || (h.stunnedTicks || 0) > 0 || (h.tauntedTicks || 0) > 0 ||
    (h.polymorphedTicks || 0) > 0 || (h.airborneTicks || 0) > 0;
  const cantItem = hardCc || (h.silencedTicks || 0) > 0;
  if (lethal || imminent) {
    if (!cantItem && h.inventory.some(i => i?.itemId === 'zhonya_hourglass' && !i.cooldownTicks))
      return {...stop,instantCast:activate('zhonya_hourglass')};
    const shieldSpell = !(h.suppressedTicks > 0 || h.tauntedTicks > 0 || h.polymorphedTicks > 0)
      ? h.summoners.findIndex(s => (s.spell === 'barrier' || s.spell === 'heal') && !s.cooldownTicks) : -1;
    if (shieldSpell >= 0) return {...stop,instantCast:{slot:shieldSpell ? 'SUMMONER_2':'SUMMONER_1'}};
    const flash = !hardCc && !(h.rootedTicks > 0) && !h.grounded && !(h.groundedTicks > 0)
      ? h.summoners.findIndex(s => s.spell === 'flash' && !s.cooldownTicks) : -1;
    if (flash >= 0) {
      let landing, best = -Infinity;
      for (let i=0;i<8;i++) {
        const angle = i*Math.PI/4, point = {x:h.position.x+round(400*Math.cos(angle)),y:h.position.y+round(400*Math.sin(angle))};
        if (point.x < 0 || point.y < 0 || point.x > 16000 || point.y > 16000 || !ctx.nav.isWalkable(point) ||
            ctx.sense.structures.some(t => t.side !== side && t.kind === 'turret' && t.hp > 0 && dist(t.position,point) <= 850) ||
            shots.some(s => fight.threatens(s,side,point,8))) continue;
        const clearance = foes.reduce((best,e) => min(best,dist(e.position,point)-(e.attackRange || 175)),Infinity);
        if (lethal && clearance <= 85) continue;
        if (!landing || clearance > best) { best = clearance; landing = point; }
      }
      if (landing) return {...stop,instantCast:{slot:flash ? 'SUMMONER_2':'SUMMONER_1',targetPos:landing}};
    }
  }
  if (flying) return {};
  if (breath) {
    const reach = ctx.myHeroSpec.Q.castRangeByRank?.[h.skills.Q.rank-1] || 800;
    const aim=mem.breathAim, dx=aim && aim.x-h.position.x, dy=aim && aim.y-h.position.y;
    const length=hypot(dx || 0,dy || 0), width=ctx.myHeroSpec.Q.primitives[0].width/2+27;
    const nearby = u => {
      if (!(u.hp>0) || dist(h.position,u.position)>reach+27) return false;
      if (!length) return true;
      const x=u.position.x-h.position.x, y=u.position.y-h.position.y;
      return x*dx+y*dy>=0 && abs(x*dy-y*dx)<=width*length;
    };
    const losingHp = mem.breathTick === ctx.tick-1 && h.hp < mem.breathHp;
    mem.breathTick = ctx.tick;
    mem.breathHp = h.hp;
    if (foes.some(nearby)) return stop;
    const exposed = h.skills.Q.rank===5 && h.hp+h.shield<h.maxHp*0.65 &&
      (ctx.sense.minions.some(u => u.side !== side && u.hp>0 && u.targetId===h.id) ||
       losingHp && ctx.sense.monsters.some(u => (u.kind==='baron' || u.kind==='elder_dragon') &&
         nearby(u) && u.hp>u.maxHp*0.2));
    if (exposed || !ctx.sense.minions.some(u => u.side !== side && nearby(u)) &&
        !ctx.sense.monsters.some(nearby)) return h.skills.Q.rank===5 ? {cast:{slot:'Q'}} : undefined;
  }
  if (h.championId === 'caitlyn' && h.skills.R.charging) {
    const charge = ctx.myHeroSpec.R.primitives.find(p => p.id === 'P11');
    if (charge && h.skills.R.chargeTicks >= charge.maxChargeTicks-1) return;
  }
  if (named && h.championId === 'katarina') {
    const e = h.skills.E, reach = ctx.myHeroSpec.E.castRangeByRank?.[e.rank-1] || 725;
    const kill = e.rank && !e.cooldownTicks && foes.find(t => dist(h.position,t.position) <= reach && ctx.math.estimateDamage('E',t.id) >= t.hp+t.shield);
    if (kill) return {move:walkTo(kill.position),cast:{slot:'E',targetUnitId:kill.id,targetPos:kill.position}};
    const lotus = ctx.myHeroSpec.R.primitives.find(p => p.id === 'P19');
    if (lotus && !foes.some(t => dist(h.position,t.position) <= lotus.radius+43)) return;
  }
  return stop;
}
function applySurvivalAndActives(ctx,action,order,channelOnly=false) {
  const h = ctx.self;
  if (!h.lolRules || !h.hp || action.shopOp || h.stasisTicks > 0) return;
  const here = h.position, d = order.dist;
  const gapTo = unit => d(here,unit.position);
  const item = id => h.inventory.find(i => i && i.itemId === id && !i.cooldownTicks);
  const summ = sp => { const i = h.summoners.findIndex(s => s.spell === sp && !s.cooldownTicks); return i < 0 ? 0 : i ? 'SUMMONER_2' : 'SUMMONER_1'; };
  const sup = h.suppressedTicks > 0, cc = sup || h.stunnedTicks > 0 || h.tauntedTicks > 0 || h.polymorphedTicks > 0;
  const air = h.airborneTicks > 0, sil = h.silencedTicks > 0, root = h.rootedTicks > 0;
  const grounded = h.grounded || h.groundedTicks > 0;
  const forced=h.charmedTicks>0 || h.fearedTicks>0 || h.berserkedTicks>0;
  const dispellable=h.stunnedTicks>0 || root || sil || h.tauntedTicks>0 || h.polymorphedTicks>0 || h.charmedTicks>0 || h.fearedTicks>0 || h.berserkedTicks>0;
  const cantItem = cc || forced || air || sil, cantFlash = cc || forced || air || root || grounded || sil;
  const freeSumm = !sup && !(h.tauntedTicks > 0) && !(h.polymorphedTicks > 0);
  const foes = ctx.sense.visibleEnemies.filter(e => e.hp > 0);
  const nearest = foes.reduce((best,e) => !best || gapTo(e)<gapTo(best) ? e : best, undefined);
  const nearestGap = nearest ? gapTo(nearest) : Infinity;
  const nearFoe = nearestGap <= 750 && nearest;
  const bot = order.role === 'bot';
  const shot = ctx.sense.activeSkillshots.find(s => fight.threatens(s,order.side,here,bot ? 10 : 6));
  const twr = !!(order.aggroTurrets?.length && h.hp + h.shield < h.maxHp * 0.34);
  const eff = h.hp + h.shield;
  const underPressure = bot && (cc || root || sil || shot || nearFoe && order.enemiesNear+1 >= order.alliesNear ||
    order.enemiesNear >= 2 && foes.some(e => gapTo(e) <= max(900,(e.attackRange || 450)+160)));
  const flanked = bot && order.enemiesNear > order.alliesNear && nearestGap <= max(900,h.stats.attackRange+220);
  const incomingAutos = order.role === 'bot' && foes.reduce((sum,e) => gapTo(e) <= (e.attackRange || 175)+85
    ? sum + (e.attackDamage || 0)*100/(100+max(0,h.stats.armor)) : sum, 0);
  const burst = incomingAutos > 0 && eff <= incomingAutos * (shot || cc || root ? 3 : 2);
  const exposedCarry = bot && incomingAutos > 0 && eff - incomingAutos < h.maxHp*0.55 && (shot || flanked || root || cc);
  const summonerDanger=bot && eff<h.maxHp*0.62 && (nearFoe || shot || order.contestedPit || order.epic && order.atPit) && (summ('heal') || summ('flash'));
  const crit = summonerDanger || exposedCarry || burst || flanked && eff < h.maxHp*0.62 || order.role==='bot' && eff<h.maxHp*0.36 && (cc || root || sil || shot || twr || foes.some(e=>gapTo(e)<=780)) || eff < h.maxHp*0.22 && (nearFoe || shot || twr) || eff < h.maxHp*0.35 && (shot || twr) ||
    eff < h.maxHp*0.55 && underPressure;
  if (bot && !channelOnly && !ccLocked(h) && !root && !h.grounded && !h.groundedTicks && !h.castLockTicksRemaining &&
      !h.recallTicksRemaining && !order.secure && !order.returningToShop && action.move?.mode!=='recall' &&
      !forced && nearest && (crit || nearestGap<410) && (crit || nearestGap<=max(420,(nearest.attackRange||450)+100))) {
    for (const slot of ['E','W','Q','R']) {
      const skill=ctx.myHeroSpec[slot], state=h.skills[slot];
      const part=skill.primitives.find(p=>['P07','P08','P14','P20','P26'].includes(p.id));
      if (!part || !state.rank || state.cooldownTicks || state.charges===0 || state.charging || state.recastUntil>ctx.tick || fight.mobilityBlocked(h,slot,skill,ctx.tick) ||
          h.resourceType!=='none' && (h.resourceType==='ammo'?h.mana:h.resource??h.mana)<(skill.manaCostByRank[state.rank-1]||0)) continue;
      const vault=part.id==='P08', targeted=skill.targeting==='unit' || part.id==='P26';
      const length=part.vaultDistance || part.dashDistance || part.range || skill.castRangeByRank?.[state.rank-1];
      if (!length || skill.targeting==='self') continue;
      if (targeted) {
        const blade=h.championId==='yasuo' && slot==='E';
        const pool=skill.targetTeam==='ally'?ctx.allies:blade ? foes.concat(ctx.sense.minions.filter(m=>m.hp>0 && m.side!==order.side && gapTo(m)<=length)) : foes;
        const clearance=p=>min(...foes.map(e=>d(e.position,p)-(e.attackRange||450)));
        let best=clearance(here)+40, target;
        for (const u of pool) {
          if (!u.hp || u.stasisTicks || gapTo(u)>(skill.castRangeByRank?.[state.rank-1]||length) || part.id==='P26' && !u.airborneTicks ||
              blade && u.marks?.sweeping_blade?.expiresTick>ctx.tick) continue;
          const land=vault?toward(here,u.position,-length):u.position;
          if (!ctx.nav.isWalkable(land) || !order.safeLanding(land) || ctx.sense.activeSkillshots.some(s=>fight.threatens(s,order.side,land,8))) continue;
          const margin=clearance(land);
          if (margin>best) { target=u; best=margin; }
        }
        if (!target) continue;
        action.cast={slot,targetUnitId:target.id,targetPos:target.position}; action.move=stopMove(); action.intentTag='位移脱险'; break;
      }
      const bearing=Math.atan2(here.y-nearest.position.y,here.x-nearest.position.x);
      const clearance=p=>foes.reduce((gap,e)=>min(gap,d(p,e.position)-(e.attackRange || 450)),Infinity);
      let best=clearance(here)+40, aim;
      for (const turn of [0,1,-1,2,-2,3,-3,4]) {
        const angle=bearing+turn*Math.PI/4, x=Math.cos(angle), y=Math.sin(angle);
        const land={x:round(here.x+x*length),y:round(here.y+y*length)};
        const target=vault ? {x:round(here.x-x*100),y:round(here.y-y*100)} : {x:round(here.x+x*(length-1)),y:round(here.y+y*(length-1))};
        if ([land,target].some(p=>p.x<0 || p.y<0 || p.x>16000 || p.y>16000) || !ctx.nav.isWalkable(land) || !order.safeLanding(land)) continue;
        const margin=clearance(land);
        if (margin<=best || ctx.sense.activeSkillshots.some(s=>fight.threatens(s,order.side,land,8))) continue;
        aim=target; best=margin;
      }
      if (aim) { action.cast={slot,targetPos:aim}; action.move=stopMove(); action.intentTag='位移脱险'; break; }
    }
  }
  let cleared = false;
  const closeControl=nearestGap<=max(1050,h.stats.attackRange+250) || shot || twr || crit;
  const need=dispellable || (h.blindedTicks>0 || h.cleanseable===true) && closeControl;
  if (!order.secure && !air && (sup || need)) {
    const qss=item('quicksilver_sash') || item('mercurial_scimitar');
    const cln=!sup && need && summ('cleanse');
    if (qss) { action.cast=activate(qss.itemId); cleared=true; }
    else if (cln) { action.cast={slot:cln}; cleared=true; }
  }
  const canItem = !cantItem || cleared && !air, canFlash = !cantFlash || cleared && !air && !grounded;
  const cleanseDanger=bot && cleared && (shot || twr || burst || flanked || incomingAutos>0 && eff<h.maxHp*.65 || nearestGap<410);
  const offensiveInstant = ['Q','W','E','R'].includes(action.instantCast?.slot) ||
    action.instantCast && (action.instantCast.slot === summ('ignite') || action.instantCast.slot === summ('ghost'));
  if (!order.secure && (crit || cleanseDanger) && (!action.instantCast || order.role === 'bot' && offensiveInstant || cleanseDanger)) {
    const z = item('zhonya_hourglass'), bar = summ('barrier'), heal = summ('heal');
    const def = item('locket') || item('gargoyle_plate'), fl = summ('flash');
    let escaped=false;
    if (fl && canFlash && (cleared || action.intentTag!=='位移脱险') && (nearFoe || shot || twr || cleanseDanger || bot && nearestGap <= 1200)) {
      const danger = nearFoe?.position || shot?.geometry.center || shot?.geometry.origin || shot?.position || order.aggroTurrets?.[0]?.position || (nearestGap <= 1200 && nearest.position);
      const bearing = danger ? Math.atan2(here.y-danger.y,here.x-danger.x) : Math.atan2(order.fountain.y-here.y,order.fountain.x-here.x);
      for (const turn of [0,1,-1,2,-2,3,-3,4].map(i=>i*Math.PI/4)) {
        const angle = bearing+turn;
        const land = toward(here,{x:here.x+Math.cos(angle),y:here.y+Math.sin(angle)},400);
        if (d(here,land)<100 || !ctx.nav.isWalkable(land) || !order.safeLanding(land) ||
            ctx.sense.activeSkillshots.some(s => fight.threatens(s,order.side,land,6)) ||
            foes.some(e => d(land,e.position)<min(gapTo(e),(e.attackRange || 175)+85))) continue;
        if (!shot && !twr && nearest && d(land,nearest.position)<=nearestGap+40) continue;
        if (!cleared && ctx.myHeroSpec[action.cast?.slot]) delete action.cast;
        action.instantCast = {slot:fl,targetPos:land}; escaped=true;
        if (bot) {
          action.move=walkTo(order.retreat || order.fountain);
          action.intentTag='闪现脱险';
          order.laneDisengage=true;
        }
        break;
      }
    }
    if (!escaped && action.intentTag==='位移脱险' && summonerDanger && heal && (freeSumm || cleared)) action.instantCast={slot:heal};
    if (!escaped && action.intentTag!=='位移脱险') {
      if (z && canItem) { action.instantCast=activate(z.itemId); if (h.recallTicksRemaining) action.move=stopMove(); }
      else if (bar && (freeSumm || cleared)) action.instantCast={slot:bar};
      else if (heal && (freeSumm || cleared)) action.instantCast={slot:heal};
      else if (def && canItem) action.instantCast=activate(def.itemId,here);
    }
  } else if (!channelOnly && !order.secure && !action.instantCast) {
    if (!cantItem && item('mikaels_blessing') && ctx.allies.some(a => a.hp > 0 && gapTo(a) <= 650 &&
        (a.stunnedTicks > 0 || a.tauntedTicks > 0 || a.polymorphedTicks > 0 || a.rootedTicks > 0 || a.silencedTicks > 0 || (a.hp < a.maxHp * 0.30 && nearFoe)))) {
      action.instantCast = activate('mikaels_blessing');
    } else if (freeSumm && summ('heal') && ctx.allies.some(a => a.hp > 0 && a.hp < a.maxHp * 0.30 && gapTo(a) <= 850 && foes.some(e => d(e.position,a.position) <= 850))) {
      action.instantCast = {slot:summ('heal')};
    }
  }
  if (channelOnly || order.secure || action.instantCast || cantItem || h.recallTicksRemaining || action.move?.mode === 'recall' || order.returningToShop || order.towerEscape || order.holdForFarm && order.role !== 'bot' || order.laneDisengage) return;
  const ex = summ('exhaust'), fd = nearFoe ? gapTo(nearFoe) : Infinity;
  if (ex && nearFoe && fd <= 650 && nearFoe.hp > 220 && (h.hp < h.maxHp * 0.72 || order.alliesNear >= 1)) { action.instantCast = {slot:ex,targetUnitId:nearFoe.id}; return; }
  const hurt = ctx.allies.find(a => a.hp > 0 && a.hp < a.maxHp * 0.68 && gapTo(a) <= 1200);
  const cl = item('stridebreaker') || item('ravenous_hydra') || item('titanic_hydra') || item('profane_hydra');
  function choose(id,when,point) {
    if (!item(id) || !when()) return false;
    action.instantCast = activate(id,point);
    return true;
  }
  if (choose('shurelyas_battlesong',() => order.alliesNear >= 1 && foes.some(e => gapTo(e) <= 1300)) ||
      choose('actualizer',() => nearFoe && fd <= 850 && (h.skills.R.rank > 0 && !h.skills.R.cooldownTicks || h.hp < h.maxHp*0.75))) return;
  if (cl && (fd <= 380 || !order.lanePhase && !order.holdWave && !nearFoe && order.wave.filter(m => gapTo(m) <= 380).length >= 3)) {
    action.instantCast = activate(cl.itemId,here); return;
  }
  if (choose('hextech_gunblade',() => nearFoe && fd <= 680,nearFoe?.position)) return;
  // A rocketbelt attempt claims its priority even when the landing is unsafe.
  if (item('hextech_rocketbelt') && !root && !h.grounded && !order.hold && h.hp >= h.maxHp*0.45 && nearFoe && fd >= 300 && fd <= 760) {
    const land = toward(here,nearFoe.position,275);
    if (ctx.nav.isWalkable(land) && order.safeLanding(land)) action.instantCast = activate('hextech_rocketbelt',nearFoe.position);
    return;
  }
  choose('locket',() => (h.hp < h.maxHp*0.65 || hurt && gapTo(hurt) <= 850) && foes.some(e => gapTo(e) <= 900),here) ||
    choose('gargoyle_plate',() => h.hp < h.maxHp*0.65 && fd <= 650,here) ||
    choose('redemption',() => hurt || h.hp < h.maxHp*0.65 && nearFoe,hurt ? hurt.position : here) ||
    choose('ghostblade',() => foes.some(e => { const g=gapTo(e); return g >= 400 && g <= 1300; }),here);
}
function applySustainAndToggles(ctx,action,order,mem) {
  const h = ctx.self;
  if (h.lolRules && !order.nearFountain && !h.recallTicksRemaining && action.move?.mode !== 'recall' && !action.shopOp && !action.instantCast &&
      !h.stunnedTicks && !h.suppressedTicks && !h.tauntedTicks && !h.polymorphedTicks && !h.airborneTicks && !h.stasisTicks && !h.teleportTicksRemaining && !h.charmedTicks && !h.fearedTicks && !h.berserkedTicks &&
			h.hp < h.maxHp*0.68 && !(h.potionTicksRemaining > 0)) {
    const potion = h.inventory.find(i => i && !i.cooldownTicks && (i.itemId === 'health_potion' ||
      i.itemId === 'refillable_potion' && (h.refillableCharges ?? 0) > 0));
    if (potion) action.instantCast = activate(potion.itemId);
  }
  if (h.lolRules && h.hp && !order.nearFountain && !h.recallTicksRemaining && action.move?.mode !== 'recall' &&
      !action.shopOp && !action.cast && !h.attackWindupTicks && !h.castLockTicksRemaining && !ccLocked(h) &&
      h.hp < h.maxHp*(h.resourceType==='fury' ? 0.78 : 0.65)) {
    for (const s of ['Q','W','E']) {
      const st=h.skills[s], sp=ctx.myHeroSpec?.[s], p=sp?.primitives?.[0];
      if (!st?.rank || st.cooldownTicks || st.charging || st.recastUntil>ctx.tick || sp.targeting!=='self' || p?.id!=='P17' || p.mode!=='heal') continue;
      const cost=sp.manaCostByRank?.[st.rank-1] || 0, avail=h.resourceType==='ammo' ? h.mana : h.resource ?? h.mana;
      if (h.resourceType!=='none' && (avail<cost || (!h.resourceType || h.resourceType==='mana') && h.hp>h.maxHp*0.35 && avail-cost<h.maxMana*0.25)) continue;
      if (st.charges===0 || h.championId==='taric' && s==='Q' && h.stacks?.starlightCharges===0) continue;
      if (h.championId==='tryndamere' && s==='Q' && avail<25 && h.hp>h.maxHp*0.40) continue;
      action.cast={slot:s}; break;
    }
  }
  if (h.lolRules && h.hp && !h.recallTicksRemaining && (h.championId === 'karthus' || h.championId === 'singed')) {
    const poison = h.championId === 'singed', slot = poison ? 'Q' : 'E';
    const active = poison ? !!h.stacks?.poisonTrail : h.skills.E.activeUntil > ctx.tick;
    const nearby = u => u.hp > 0 && order.dist(h.position,u.position) <= 620;
    const engaged = ctx.sense.visibleEnemies.some(nearby) || ctx.sense.minions.some(u => u.side !== order.side && nearby(u)) ||
      ctx.sense.monsters.some(u => nearby(u) && u.hp < u.maxHp);
    if (action.cast?.slot === slot && (active || !engaged)) delete action.cast;
    if (poison && !active && action.cast?.slot === slot) mem.poisonStart = ctx.tick;
    if (poison && active && mem.poisonStart === undefined) mem.poisonStart = ctx.tick;
    if (!action.cast && active && !engaged && (!poison || ctx.tick-mem.poisonStart >= 30)) {
      if (action.move?.mode === 'recall') action.move = stopMove();
      action.cast = {slot};
    }
  }
}
module.exports = { activate, ccLocked, holdStationaryChannel, applySurvivalAndActives, applySustainAndToggles };
