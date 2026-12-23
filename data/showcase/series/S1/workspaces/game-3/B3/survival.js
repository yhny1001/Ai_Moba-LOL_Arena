const walkTo=target=>({mode:'path_to',target});
const stopMove=()=>({mode:'stop'});
const {min,max,round,hypot,abs} = Math;
const isReal = s => !(s.geometry && s.geometry.shape === 'line' && (s.geometry.width || 0) <= 18);
let hpTick = -1, hpNow = 0, hpPrev = 0, hpHist = [];
function toward(from,to,step) {
  const dx=to.x-from.x, dy=to.y-from.y, d=hypot(dx,dy) || 1;
  const clip=n=>round(max(0,min(16000,n)));
  return {x:clip(from.x+dx*step/d),y:clip(from.y+dy*step/d)};
}
const fight = require('./teamfight');
const stationary = {karthus:['R'],katarina:['R'],malzahar:['R'],fiddlesticks:['W','R'],miss_fortune:['R'],
  vel_koz:['R'],caitlyn:['R'],galio:['R'],ezreal:['R'],nunu:['R'],jhin:['R'],xerath:['R'],master_yi:['W']};
const activate=(item,targetPos)=>({slot:'ITEM_ACTIVE',targetUnitId:item,...(targetPos && {targetPos})});
const ccLocked=h=>h.stunnedTicks || h.silencedTicks || h.suppressedTicks || h.airborneTicks || h.polymorphedTicks || h.tauntedTicks || h.stasisTicks;
function holdStationaryChannel(ctx,mem) {
  const h = ctx.self, slots = stationary[h.championId];
  if (!h.lolRules) return;
  const breath = h.championId === 'aurelion_sol' && h.skills.Q.activeUntil > ctx.tick;
  const flying = breath && (h.skills.W.activeUntil > ctx.tick || h.transformedUntil > ctx.tick);
  const named = breath || slots?.some(k => h.skills[k].activeUntil > ctx.tick || h.skills[k].charging);
  if (!named && (!(h.castLockTicksRemaining > 0) || ['Q','W','E','R'].some(k => h.skills[k].charging ||
      h.skills[k].activeUntil > ctx.tick) || ['aatrox','aurelion_sol','akshan'].includes(h.championId))) return;
  const dist = (a,b) => hypot(a.x-b.x,a.y-b.y);
  const foes = ctx.sense.visibleEnemies.filter(e => e.hp > 0), stop = {move:stopMove()};
  const lethal = foes.find(e => dist(h.position,e.position) <= (e.attackRange || 175)+85 &&
    h.hp+h.shield <= (e.attackDamage || 0)*100/(100+max(0,h.stats.armor)));
  const side = h.seatId[0] === 'B' ? 'blue' : 'red';
  const shots = ctx.sense.activeSkillshots;
  // The observation exposes geometry but no damage for enemy spells.
  const imminent = h.hp+h.shield <= h.maxHp*0.20 && shots.some(s => !(s.geometry && s.geometry.shape === 'line' && (s.geometry.width || 0) <= 18) && fight.threatens(s,side,h.position,8));
  const hardCc = (h.suppressedTicks || 0) > 0 || (h.stunnedTicks || 0) > 0 || (h.tauntedTicks || 0) > 0 ||
    (h.polymorphedTicks || 0) > 0 || (h.airborneTicks || 0) > 0;
  const cantItem = hardCc || (h.silencedTicks || 0) > 0;
  if (lethal || imminent) {
    if (!cantItem && h.inventory.some(i => i?.itemId === 'zhonya_hourglass' && !i.cooldownTicks))
      return {...stop,instantCast:activate('zhonya_hourglass')};
    const shieldSpell = !(h.suppressedTicks > 0 || h.tauntedTicks > 0 || h.polymorphedTicks > 0)
      ? h.summoners.findIndex(s => (s.spell === 'barrier' || s.spell === 'heal') && !s.cooldownTicks) : -1;
    if (shieldSpell >= 0) return {...stop,instantCast:{slot:shieldSpell ? 'SUMMONER_2':'SUMMONER_1'}};
    const flash = !hardCc && !(h.rootedTicks > 0) && !h.grounded
      ? h.summoners.findIndex(s => s.spell === 'flash' && !s.cooldownTicks) : -1;
    if (flash >= 0) {
      let landing, best = -Infinity;
      for (let i=0;i<16;i++) {
        const angle = i*Math.PI/8, point = {x:h.position.x+round(400*Math.cos(angle)),y:h.position.y+round(400*Math.sin(angle))};
        if (point.x < 0 || point.y < 0 || point.x > 16000 || point.y > 16000 || !ctx.nav.isWalkable(point) ||
            ctx.sense.structures.some(t => t.side !== side && t.kind === 'turret' && t.hp > 0 && dist(t.position,point) <= 850) ||
            shots.some(s => isReal(s) && fight.threatens(s,side,point,8))) continue;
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
function applySurvivalAndActives(ctx,action,order) {
  const h = ctx.self;
  if (!h.lolRules || !h.hp || action.shopOp || h.stasisTicks > 0) return;
  const here = h.position, d = order.dist;
  const gapTo = unit => d(here,unit.position);
  const item = id => h.inventory.find(i => i && i.itemId === id && !i.cooldownTicks);
  const summ = sp => { const i = h.summoners.findIndex(s => s.spell === sp && !s.cooldownTicks); return i < 0 ? 0 : i ? 'SUMMONER_2' : 'SUMMONER_1'; };
  const sup = h.suppressedTicks > 0, cc = sup || h.stunnedTicks > 0 || h.tauntedTicks > 0 || h.polymorphedTicks > 0 ||
    h.charmedTicks > 0 || h.fearedTicks > 0;
  const air = h.airborneTicks > 0, sil = h.silencedTicks > 0, root = h.rootedTicks > 0;
  const cantItem = cc || air || sil, cantFlash = cc || air || root || sil || !!h.grounded;
  const freeSumm = !sup && !(h.tauntedTicks > 0) && !(h.polymorphedTicks > 0);
  const foes = ctx.sense.visibleEnemies.filter(e => e.hp > 0);
  const nearFoe = foes.reduce((b,e) => { const g = gapTo(e); return g <= 750 && (!b || g < gapTo(b)) ? e : b; }, 0);
  const reachFoe = foes.some(e => gapTo(e) <= 1250);
  const farBurst = foes.some(e => gapTo(e) <= 1250 && (e.observedCasts || []).some(c => c.slot !== 'AA' && ctx.tick - c.tick <= 6));
  const shot = ctx.sense.activeSkillshots.some(s => !(s.geometry && s.geometry.shape === 'line' && (s.geometry.width || 0) <= 18) && fight.threatens(s,order.side,here,6));
  const twr = !!(order.aggroTurrets?.length && h.hp + h.shield < h.maxHp * 0.34);
  const eff = h.hp + h.shield;
  if (ctx.tick !== hpTick) {
    if (hpTick !== ctx.tick - 1) hpHist = [];
    hpHist.push(h.hp); if (hpHist.length > 12) hpHist.shift();
    hpPrev = hpTick === ctx.tick - 1 ? hpNow : h.hp; hpNow = h.hp; hpTick = ctx.tick;
  }
  const bleeding = h.hp < hpPrev, lost12 = max(0, max(...hpHist) - h.hp);
  const burstCast = !!nearFoe && (nearFoe.observedCasts || []).some(c => ctx.tick - c.tick <= 4);
  const recentCast = !!nearFoe && (nearFoe.observedCasts || []).some(c => ctx.tick - c.tick <= 10);
  const foes900 = foes.filter(e => gapTo(e) <= 900).length;
  const locked = h.stunnedTicks > 0 || h.rootedTicks > 0 || h.charmedTicks > 0 || h.tauntedTicks > 0 || h.suppressedTicks > 0;
  const aggro = !!order.aggroTurrets?.length;
  const mitig = (v,r) => v*100/(100+max(0,r || 0));
  const orbs = (ctx.sense.companions || []).filter(c => c.side !== order.side && c.kind === 'orb' && gapTo(c) <= 550);
  const burstNear = foes.filter(e => gapTo(e) <= max(700,(e.attackRange || 450)+250) || orbs.some(c => c.owner === e.seatId) && gapTo(e) <= 1700);
  const surge = lost12 > 0 && eff <= lost12 * 1.1 && (burstNear.length > 0 || orbs.length > 0);
  const burstEst = burstNear.reduce((s,e) => s+mitig((e.attackDamage || 0)*1.6,h.stats.armor)+mitig((e.abilityPower || 0)+30*(e.level || 1),h.stats.magicResist),0);
  const burstLethal = burstNear.length > 0 && eff <= burstEst &&
    (bleeding || locked || burstNear.some(e => (e.observedCasts || []).some(c => ctx.tick - c.tick <= 8)));
  const dive = foes900 >= 2 && ((order.enemiesNear || 0) > (order.alliesNear || 1) || foes900 >= 3) && (recentCast || locked);
  const crit = surge || burstLethal || (eff < h.maxHp * 0.66 && dive) ||
    (eff < h.maxHp * 0.50 && !!nearFoe && (shot || aggro || recentCast && gapTo(nearFoe) <= 650)) ||
    (eff < h.maxHp * 0.40 && foes.filter(e => gapTo(e) <= 650).length >= 2) ||
    (eff < h.maxHp * 0.42 && burstCast && gapTo(nearFoe) <= 620) ||
    (eff < h.maxHp * 0.34 && (!!nearFoe && gapTo(nearFoe) <= 650 || shot || twr || locked && !!nearFoe)) ||
    (eff < h.maxHp * 0.36 && (farBurst || foes.filter(e => gapTo(e) <= 1100).length >= 2)) ||
    (eff < h.maxHp * 0.50 && (locked || air) && reachFoe) ||
    (eff < h.maxHp * 0.62 && !!nearFoe && !!item('zhonya_hourglass') && (nearFoe.observedCasts || []).some(c => ctx.tick - c.tick <= 10) &&
      (gapTo(nearFoe) <= 480 || foes.filter(e => gapTo(e) <= 900).length >= 2)) ||
    (eff < h.maxHp * 0.55 && !!nearFoe && !!item('zhonya_hourglass') && (nearFoe.observedCasts || []).some(c => ctx.tick - c.tick <= 8) &&
      (gapTo(nearFoe) <= 450 || foes.filter(e => gapTo(e) <= 900).length >= 2)) ||
    (eff < h.maxHp * 0.45 && !!nearFoe && !!item('zhonya_hourglass') && gapTo(nearFoe) <= 750) ||
    (order.threatened && eff < h.maxHp * 0.45 && !!nearFoe && h.inventory.some(i => i && !i.cooldownTicks &&
      ['zhonya_hourglass','gargoyle_plate','locket'].includes(i.itemId)));
  let cleared = false, qssUsed = false;
  if (!order.secure && (nearFoe || shot || twr || order.threatened || cc || air || root || sil || eff < h.maxHp * 0.65)) {
    // Airborne blocks Zhonya outright, so without the sash in this window the chain is
    // knocked up -> no cleanse -> no stasis -> dead with a full inventory.
    const need = (air && eff < h.maxHp * 0.72) || cc || ((root || sil) && eff < h.maxHp * 0.65) ||
      ((air || root || sil) && (reachFoe || shot) && eff < h.maxHp * 0.80);
    const qss = need && (item('quicksilver_sash') || item('mercurial_scimitar'));
    const cln = need && !sup && !air && summ('cleanse');
    if (qss) { action.cast = activate(qss.itemId); cleared = true; qssUsed = true; }
    else if (cln) { action.cast = {slot:cln}; cleared = true; }
  }
  const canItem = !cantItem || (cleared && (!air || qssUsed)), canFlash = !cantFlash || (cleared && (!air || qssUsed) && !h.grounded);
  // Ghost must never outrank a defensive active; index.js only writes ignite when it kills.
  if (crit && action.instantCast) {
    const idx = action.instantCast.slot === 'SUMMONER_1' ? 0 : action.instantCast.slot === 'SUMMONER_2' ? 1 : -1;
    if (idx >= 0 && h.summoners[idx]?.spell === 'ghost') delete action.instantCast;
  }
  if (!order.secure && !action.instantCast && crit) {
    const z = item('zhonya_hourglass'), bar = summ('barrier'), heal = summ('heal');
    const def = item('locket') || item('gargoyle_plate'), fl = summ('flash');
    if (z && canItem) { action.instantCast = activate('zhonya_hourglass'); if (h.recallTicksRemaining) action.move = stopMove(); }
    else if (bar && freeSumm) action.instantCast = {slot:bar};
    else if (heal && freeSumm) action.instantCast = {slot:heal};
    else if (def && canItem) action.instantCast = activate(def.itemId,here);
    else if (fl && canFlash && ((shot || twr || locked || bleeding && (!!nearFoe || orbs.length > 0)) && eff < h.maxHp * 0.45 || burstLethal || surge)) {
      const aw = nearFoe ? nearFoe.position : twr ? order.aggroTurrets[0].position : (orbs[0] || burstNear[0])?.position;
      const home = order.fountain || here;
      const ok = p => ctx.nav.isWalkable(p) && (!order.safeLanding || order.safeLanding(p)) &&
        !ctx.sense.activeSkillshots.some(s => isReal(s) && fight.threatens(s,order.side,p,6));
      let land = aw && toward(here,aw,-400);
      if (!land || !ok(land)) {
        land = undefined; let best = -Infinity;
        for (let i=0;i<16;i++) {
          const a=i*Math.PI/8, p=toward(here,{x:here.x+1000*Math.cos(a),y:here.y+1000*Math.sin(a)},400);
          if (!ok(p)) continue;
          const score = aw ? d(p,aw)-d(here,aw) : 400+d(here,home)-d(p,home);
          if (score > 120 && score > best) { best = score; land = p; }
        }
      }
      if (land) action.instantCast = {slot:fl,targetPos:land};
    }
    const ig = !action.instantCast && freeSumm && !cc && !air && summ('ignite');
    const prey = ig && foes.filter(e => gapTo(e) <= 600 && e.hp < e.maxHp * 0.5).sort((a,b) => a.hp-b.hp)[0];
    if (prey && (eff < h.maxHp * 0.25 || burstLethal || surge)) action.instantCast = {slot:ig,targetUnitId:prey.id};
  } else if (!order.secure && !action.instantCast) {
    if (!cantItem && item('mikaels_blessing') && ctx.allies.some(a => a.hp > 0 && gapTo(a) <= 650 &&
        (a.stunnedTicks > 0 || a.tauntedTicks > 0 || a.polymorphedTicks > 0 || a.rootedTicks > 0 || a.silencedTicks > 0 || (a.hp < a.maxHp * 0.30 && nearFoe)))) {
      action.instantCast = activate('mikaels_blessing');
    } else if (freeSumm && summ('heal') && ctx.allies.some(a => a.hp > 0 && a.hp < a.maxHp * 0.30 && gapTo(a) <= 850 && foes.some(e => d(e.position,a.position) <= 850))) {
      action.instantCast = {slot:summ('heal')};
    }
  }
  if (order.secure || action.instantCast || cantItem || h.recallTicksRemaining || order.returningToShop || order.towerEscape) return;
  const fightNear = Boolean(nearFoe && gapTo(nearFoe) <= 650);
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
  choose('locket',() => (!order.laneDisengage || fightNear) && (h.hp < h.maxHp*0.65 || hurt && gapTo(hurt) <= 850) && foes.some(e => gapTo(e) <= 900),here) ||
    choose('gargoyle_plate',() => (!order.laneDisengage || fightNear) && h.hp < h.maxHp*0.65 && fd <= 650,here) ||
    choose('redemption',() => (!order.laneDisengage || fightNear) && (hurt || h.hp < h.maxHp*0.65 && nearFoe),hurt ? hurt.position : here) ||
    choose('ghostblade',() => (!order.laneDisengage || fightNear) && foes.some(e => { const g=gapTo(e); return g >= 400 && g <= 1300; }),here);
}
function applySustainAndToggles(ctx,action,order,mem) {
  const h = ctx.self;
  if (h.lolRules && !order.nearFountain && !h.recallTicksRemaining && action.move?.mode !== 'recall' && !action.shopOp && !action.instantCast &&
      !h.stunnedTicks && !h.suppressedTicks && !h.tauntedTicks && !h.polymorphedTicks && !h.airborneTicks && !h.stasisTicks && !h.teleportTicksRemaining &&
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
