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
  const imminent = h.hp+h.shield <= h.maxHp*0.20 && shots.some(s => !(s.primitiveId === 'P01' && (s.geometry?.width || 0) <= 18) && fight.threatens(s,side,h.position,8));
  const hardCc = (h.suppressedTicks || 0) > 0 || (h.stunnedTicks || 0) > 0 || (h.tauntedTicks || 0) > 0 ||
    (h.polymorphedTicks || 0) > 0 || (h.airborneTicks || 0) > 0;
  const cantItem = hardCc || (h.silencedTicks || 0) > 0;
  if (lethal || imminent) {
    if (!cantItem && h.inventory.some(i => i?.itemId === 'zhonya_hourglass' && !i.cooldownTicks))
      return {...stop,instantCast:activate('zhonya_hourglass')};
    const shieldSpell = !(h.suppressedTicks > 0 || h.tauntedTicks > 0 || h.polymorphedTicks > 0)
      ? h.summoners.findIndex(s => (s.spell === 'barrier' || s.spell === 'heal') && !s.cooldownTicks) : -1;
    if (shieldSpell >= 0) return {...stop,instantCast:{slot:shieldSpell ? 'SUMMONER_2':'SUMMONER_1'}};
    const flash = !cantItem && !(h.rootedTicks > 0) && !h.grounded
      ? h.summoners.findIndex(s => s.spell === 'flash' && !s.cooldownTicks) : -1;
    if (flash >= 0) {
      let landing, best = -Infinity;
      for (let i=0;i<16;i++) {
        const angle = i*Math.PI/8, point = {x:h.position.x+round(400*Math.cos(angle)),y:h.position.y+round(400*Math.sin(angle))};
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
function applySurvivalAndActives(ctx,action,order) {
  const h = ctx.self;
  if (!h.lolRules || !h.hp || action.shopOp || h.stasisTicks > 0) return;
  const here = h.position, d = order.dist;
  const gapTo = unit => d(here,unit.position);
  const item = id => h.inventory.find(i => i && i.itemId === id && !i.cooldownTicks);
  const summ = sp => { const i = h.summoners.findIndex(s => s.spell === sp && !s.cooldownTicks); return i < 0 ? 0 : i ? 'SUMMONER_2' : 'SUMMONER_1'; };
  const sup = h.suppressedTicks > 0, cc = sup || h.stunnedTicks > 0 || h.tauntedTicks > 0 || h.polymorphedTicks > 0;
  const air = h.airborneTicks > 0, sil = h.silencedTicks > 0, root = h.rootedTicks > 0;
  const cantItem = cc || air || sil, cantFlash = cantItem || root || !!h.grounded;
  const freeSumm = !sup && !(h.tauntedTicks > 0) && !(h.polymorphedTicks > 0);
  const foes = ctx.sense.visibleEnemies.filter(e => e.hp > 0);
  const nearFoe = foes.reduce((b,e) => { const g = gapTo(e); return g <= 750 && (!b || g < gapTo(b)) ? e : b; }, 0);
  const shot = ctx.sense.activeSkillshots.some(s => fight.threatens(s,order.side,here,6));
  const twr = !!(order.aggroTurrets?.length && h.hp + h.shield < h.maxHp * 0.34);
  const burst = nearFoe && (gapTo(nearFoe) <= 520 || (nearFoe.attackRange >= 400 && gapTo(nearFoe) <= 750) || (nearFoe.observedCasts || []).some(c => c.slot !== 'AA' && ctx.tick - c.tick <= 6) ||
    ctx.sense.activeSkillshots.some(s => fight.threatens(s, order.side, here, 14)));
  const upcoming = foes.filter(e => gapTo(e) <= 1100 && ((e.observedCasts || []).some(c => ctx.tick - c.tick <= 12 && ['Q','W','E','R'].includes(c.slot)) ||
    (ctx.tactics?.ccLockTicks?.(e.id) || 0) > 0 || order.enemiesNear > order.alliesNear));
  const diveThreat = upcoming.length > 0 || !!(nearFoe && (order.enemiesNear > order.alliesNear ||
    (nearFoe.observedCasts || []).some(c => ctx.tick - c.tick <= 10 && ['R','E'].includes(c.slot))));
  const riverBand = abs(here.x + here.y - 16000) < 1600;
  const defensiveUp = h.summoners.some(s => !s.cooldownTicks && ['flash','cleanse','barrier','heal'].includes(s.spell));
  if (h.lolRules && riverBand && !order.defense && !order.atShop && order.alliesNear <= 1 && order.enemiesNear > 0 &&
      !defensiveUp && (order.threatened || h.hp < h.maxHp * 0.4)) {
    const pitKind = order.preEpicPit || order.visionPit;
    const pitPt = pitKind === 'baron' ? {x:4250,y:12350} : pitKind === 'dragon' ? {x:11750,y:3650} : undefined;
    const deep = !!pitPt && (ctx.sense.wards || []).some(w => w.side === order.side &&
      (w.ticksRemaining == null || w.ticksRemaining > 0) && d(w.position, pitPt) <= 1500);
    if (!deep || h.hp < h.maxHp * 0.4) {
      order.laneDisengage = order.hold = true;
      action.move = walkTo(order.retreat || order.fountain);
      if (action.cast?.targetUnitId && foes.some(e => e.id === action.cast.targetUnitId)) delete action.cast;
      action.intentTag = '无视野退塔';
    }
  }
  const eff = h.hp + h.shield, crit = (eff < h.maxHp * 0.30 && (nearFoe || shot || twr || upcoming.length)) ||
    (eff < h.maxHp * 0.48 && (shot || twr || burst || upcoming.length)) ||
    (eff < h.maxHp * 0.68 && (burst || upcoming.length) && (diveThreat || h.rootedTicks > 0 ||
      (nearFoe?.observedCasts || []).some(c => ctx.tick - c.tick <= 10 && ['R','E'].includes(c.slot)))) || (nearFoe && gapTo(nearFoe) <= 950 && eff < h.maxHp * 0.50) || (shot && eff < h.maxHp * 0.55) || (twr && eff < h.maxHp * 0.52) || (upcoming.length && eff < h.maxHp * 0.52);
  let cleared = false, qssSelected = false;
  if (!order.secure && (nearFoe || shot || twr || order.threatened || eff < h.maxHp * 0.65)) {
    const need = cc || air || (root && eff < h.maxHp * 0.55) || (sil && (eff < h.maxHp * 0.45 || crit));
    const qss = need && (item('quicksilver_sash') || item('mercurial_scimitar'));
    const cln = need && !sup && summ('cleanse');
    if (qss) { action.cast = activate(qss.itemId); cleared = true; qssSelected = true; }
    else if (cln) { action.cast = {slot:cln}; cleared = true; }
  }
  const canItem = !cantItem || (cleared && (!air || qssSelected));
  const canFlash = !cantFlash || (cleared && (!air || qssSelected) && !h.grounded);
  if (!order.secure && crit) {
    const z = item('zhonya_hourglass'), bar = summ('barrier'), heal = summ('heal');
    const def = item('locket') || item('gargoyle_plate'), fl = summ('flash'), tp = summ('teleport');
    const midMia = ['3','4'].some(id => {
      const row = (ctx.sense.enemyScoreboard || []).find(r => r.seatId[1] === id);
      return !!row && !(ctx.sense.visibleEnemies || []).some(v => v.hp > 0 && v.seatId === row.seatId);
    });
    const outnumbered = order.enemiesNear > order.alliesNear;
    const tpLandSafe = p => !foes.some(e => e.hp > 0 && d(p,e.position) <= max(700,(e.attackRange || 550)+150)) &&
      !ctx.sense.activeSkillshots.some(s => fight.threatens(s,order.side,p,20));
    const tpCastSafe = !cc && !air && !h.grounded && !h.teleportTicksRemaining &&
      !ctx.sense.activeSkillshots.some(s => fight.threatens(s,order.side,here,12));
    const tpTower = tp && tpCastSafe && (midMia || outnumbered || h.hp < h.maxHp * 0.55)
      ? ctx.sense.structures.filter(s => s.side === order.side && s.kind === 'turret' && s.hp > 0 && gapTo(s) > 900 && tpLandSafe(s.position)).sort((a,b) => gapTo(a) - gapTo(b))[0] : undefined;
    const tpEscape = !!tpTower && (midMia || outnumbered || h.hp < h.maxHp * 0.42);
    if (z && canItem) { action.instantCast = activate('zhonya_hourglass'); if (h.recallTicksRemaining) action.move = stopMove(); }
    else if (bar && freeSumm) action.instantCast = {slot:bar};
    else if (heal && freeSumm) action.instantCast = {slot:heal};
    else if (tpEscape) action.cast = {slot:tp,targetUnitId:tpTower.id};
    else if (def && canItem) action.instantCast = activate(def.itemId,here);
    else if (fl && canFlash && (nearFoe || twr || shot || burst || upcoming.length || order.threatened && eff < h.maxHp * 0.45)) {
      const escapeShot = ctx.sense.activeSkillshots.find(s => fight.threatens(s,order.side,here,14));
      const escapePoint = nearFoe ? nearFoe.position : twr ? order.aggroTurrets[0].position : escapeShot?.position || here;
      let land = toward(here,escapePoint,-400);
      if (!ctx.nav.isWalkable(land) || !order.safeLanding(land)) {
        land = undefined;
        let best = -Infinity;
        for (let i=0;i<16;i++) {
          const angle = i*Math.PI/8;
          const p = {x:round(here.x+400*Math.cos(angle)),y:round(here.y+400*Math.sin(angle))};
          if (p.x<0 || p.y<0 || p.x>16000 || p.y>16000 || !ctx.nav.isWalkable(p) || !order.safeLanding(p)) continue;
          const clearance = foes.reduce((m,e) => min(m,d(e.position,p)-(e.attackRange || 175)),Infinity);
          const shotClear = ctx.sense.activeSkillshots.reduce((m,s) => fight.threatens(s,order.side,p,14) ? min(m,0) : m,Infinity);
          const score = min(clearance,shotClear);
          if (score > best) { best = score; land = p; }
        }
      }
      if (land) action.instantCast = {slot:fl,targetPos:land};
    }
  } else if (!order.secure && !action.instantCast) {
    if (!cantItem && item('mikaels_blessing') && ctx.allies.some(a => a.hp > 0 && gapTo(a) <= 650 &&
        (a.stunnedTicks > 0 || a.tauntedTicks > 0 || a.polymorphedTicks > 0 || a.rootedTicks > 0 || a.silencedTicks > 0 || (a.hp < a.maxHp * 0.30 && nearFoe)))) {
      action.instantCast = activate('mikaels_blessing');
    } else if (freeSumm && summ('heal') && ctx.allies.some(a => a.hp > 0 && a.hp < a.maxHp * 0.30 && gapTo(a) <= 850 && foes.some(e => d(e.position,a.position) <= 850))) {
      action.instantCast = {slot:summ('heal')};
    }
  }
  if (order.secure || action.instantCast || cantItem || h.recallTicksRemaining || order.returningToShop || order.towerEscape || order.holdForFarm || order.laneDisengage) return;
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
