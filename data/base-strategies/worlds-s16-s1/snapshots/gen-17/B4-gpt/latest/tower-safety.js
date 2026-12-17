const {max, min, ceil, round, hypot} = Math;
const pathTo = target => ({mode:'path_to',target});
const stop = () => ({mode:'stop'});
const dist = (a,b) => hypot(a.x-b.x,a.y-b.y);
const point = (x,y) => ({x:round(max(0,min(16000,x))),y:round(max(0,min(16000,y)))});
function toward(a,b,length) {
  const gap = dist(a,b) || 1;
  return point(a.x+(b.x-a.x)*length/gap,a.y+(b.y-a.y)*length/gap);
}
function segmentGap(a,b,c) {
  const dx = b.x-a.x, dy = b.y-a.y;
  const k = max(0,min(1,((c.x-a.x)*dx+(c.y-a.y)*dy)/(dx*dx+dy*dy || 1)));
  return hypot(a.x+k*dx-c.x,a.y+k*dy-c.y);
}
exports.publicTurrets = sites => Object.entries(sites)
  .filter(([id]) => /-(outer|inner|inhibitor|gate-[12])$/.test(id))
  .map(([id,position]) => ({id,position}));
const minionShotBps = {"meleeBps":4500,"rangedBps":7000,"siegeBps":1400,"superBps":500};
const normId = id => typeof id==='string' ? id.trim() : undefined;
const hasDamage = spec => spec && Object.entries(spec).some(([key,v]) =>
  key!=='critScaleBps' && (typeof v==='number' ? v!==0 : Array.isArray(v) && v.some(n => n!==0)));
const heroRadius=43, maxAttackTargetRadius=100, meleeReleaseTolerance=80, aaProjectileSpeed=105;
const homingP01=new Set(["annie","katarina","malphite","teemo","veigar"]);
const state = { pendingAa: undefined, flyingAttacks: [] };
exports.state = state;
let exitPoint, fishUntil=0;
const skipGates=new Set();
exports.reset = () => { exitPoint = state.pendingAa = undefined; fishUntil = 0; state.flyingAttacks = []; skipGates.clear(); };
const rng = unit => unit.attackRange || 450;
const towerShot = m => round(m.maxHp*minionShotBps[m.kind+'Bps']/10000);
const towerRate = m => m.incomingTowerDamagePerTick || 0;
const minionRate = m => m.incomingMinionDamagePerTick || 0;
function exitDistance(origin,center,dx,dy,radius,length=1) {
  const x=center.x-origin.x, y=center.y-origin.y;
  const along=(x*dx+y*dy)/length, disc=radius*radius-(x*x+y*y-along*along);
  return disc>=0 ? along+Math.sqrt(disc) : 0;
}
exports.exitDistance = exitDistance;
function radialExit(ctx,order,near) {
  const here = ctx.self.position, towers = order.knownTurrets;
  let x = 0, y = 0;
  for (const t of near) {
    const d = dist(here,t.position) || 1;
    x += (here.x-t.position.x)/d; y += (here.y-t.position.y)/d;
  }
  // At the midpoint of the nexus turrets the two normals cancel. Both perpendiculars lead out.
  let angle = Math.atan2(y,x);
  if (hypot(x,y) < 0.02) angle = near.length > 1
    ? Math.atan2(near[1].position.y-near[0].position.y,near[1].position.x-near[0].position.x)+Math.PI/2
    : Math.atan2(order.fountain.y-here.y,order.fountain.x-here.x);
  let alternative, best = -Infinity;
  for (const turn of [0,1,-1,2,-2,3,-3,4,-4,5,-5,6,-6,7,-7,8]) {
    const a = angle + turn*Math.PI/8, dx = Math.cos(a), dy = Math.sin(a);
    let length = 40;
    for (const t of near) length=max(length,exitDistance(here,t.position,dx,dy,922));
    const p = point(here.x+dx*length,here.y+dy*length);
    if (towers.some(t => dist(p,t.position)<900) || !ctx.nav.isWalkable(p)) continue;
    const route = ctx.nav.findPath(here,p);
    if (!route.length) continue;
    let margin = 0, prev = here;
    for (const waypoint of route) {
      for (const t of towers) margin = min(margin,segmentGap(prev,waypoint,t.position)-min(900,dist(here,t.position)));
      prev = waypoint;
    }
    if (margin >= -2) return p;
    if (margin > best) { best = margin; alternative = p; }
  }
  return alternative;
}
exports.towers = (ctx,order,visible,sites,destroyed,foe) => {
  const h = ctx.self, here = h.position, sense = ctx.sense, ar = h.stats.attackRange, cover = new Map();
  const gapTo = unit => dist(here,unit.position);
  const known = visible.concat(sites.filter(t => t.id.startsWith(foe+'-') && !destroyed.has(t.id) && !visible.some(v => v.id===t.id)));
  if (ar>=400 && (state.pendingAa || state.flyingAttacks.length)) {
    const next=[];
    for (const shot of sense.activeSkillshots) {
      if (shot.sourceId!==h.id || shot.primitiveId!=='P01' || shot.geometry.shape!=='line' || shot.geometry.width!==18) continue;
      const previous=state.flyingAttacks.find(a => a.id===shot.id);
      const targetId=previous ? previous.targetId : state.pendingAa;
      const target=sense.minions.find(m=>m.id===targetId) || sense.visibleEnemies.find(e=>e.id===targetId);
      const flightTicks=target ? ceil(max(1,dist(shot.position,target.position)-27)/aaProjectileSpeed) : shot.ticksToImpact;
      next.push({id:shot.id,targetId,origin:shot.geometry.origin,position:shot.position,
        pendingAttackImpactTick:ctx.tick+max(1,flightTicks)});
    }
    state.flyingAttacks=next;
  }
  function safeCover(t,from=here) {
    if (!t) return false;
    if (from===here && cover.has(t.id)) return cover.get(t.id);
    const wave = sense.minions.filter(m => m.side===order.side && m.hp>0 && dist(m.position,t.position)<=800);
    const exitTicks = ceil(max(0,840-dist(from,t.position))/max(12,h.stats.moveSpeed/10))+8;
    const heroTarget = t.aggroTargetId && (t.aggroTargetId===h.id || ctx.allies.some(a => a.hp>0 && a.id===t.aggroTargetId));
    const shotsToExit = ceil(exitTicks/20);
    let shotsCovered = 0;
    for (const m of wave) {
      const rate=towerRate(m);
      // A turret can transfer aggro to the next soldier before the champion clears its range.
      const nextShot=rate ? rate*20 : !heroTarget ?
        towerShot(m) : 0;
      const hp = m.hp-minionRate(m)*exitTicks;
      if (hp<=0 || rate>0 && m.hp<=m.maxHp*0.28) continue;
      // Credit shots survived. Two soldiers that would both die on impact contribute no cover.
      shotsCovered += nextShot>0 ? ceil(hp/nextShot)-1 : shotsToExit;
      if (shotsCovered>=shotsToExit) break;
    }
    const safe = shotsCovered>=shotsToExit;
    if (from===here) cover.set(t.id,safe);
    return safe;
  }
  order.turrets = visible;
  order.knownTurrets = known;
  order.safeCover = safeCover;
  const close = visible.filter(t => gapTo(t)<=1500).sort((a,b) => gapTo(a)-gapTo(b));
  order.aggroTurrets = visible.filter(t => t.aggroTargetId===h.id);
  order.threatTurrets = close.filter(t => gapTo(t)<=980 && !safeCover(t));
  order.tower = order.aggroTurrets[0] || order.threatTurrets[0] || close[0];
  order.cover = safeCover(order.tower);
  order.safeFarmPath = (goal,pad) => {
    const path=ctx.nav.findPath(here,goal);
    return path.length>0 && path.every((p,i)=>!sense.visibleEnemies.some(e=>e.hp>0 &&
      segmentGap(i ? path[i-1] : here,p,e.position)<rng(e)+pad));
  };
  order.siegeFarmStand = t => {
    if (!safeCover(t) || !sense.minions.some(m => m.hp && m.side===order.side && m.targetId===t.id)) return;
    const stand=toward(t.position,here,min(gapTo(t),ar+95));
    if (ctx.nav.isWalkable(stand) && order.canDive(stand) && order.safeFarmPath(stand,55)) return stand;
  };
  order.safeFarm = m => visible.every(t => dist(m.position,t.position)>910-(ar+18) ||
    gapTo(m)<=ar+27 && gapTo(t)>898 || safeCover(t));
  order.structureCover = order.structure?.kind==='turret' && safeCover(order.structure);
  const inside = known.filter(t => gapTo(t)<=820);
  order.protectedFoe = e => !order.dive && inside.some(t => dist(t.position,e.position)<=870);
  const coveredLanding=(p,allow)=>known.every(t=>dist(p,t.position)>850 || allow && t.aggroTargetId!==h.id && safeCover(t));
  order.canDive=p=>coveredLanding(p,true);
  order.safeLanding=p=>coveredLanding(p,order.dive);
  // After a gate forces this seat out, swapping its target to another retreating champion
  // does not create a second siege window. Resume with a wave or a finishable gate.
  for (const t of close) if (t.tier==='nexus') {
    if (t.hp<t.maxHp*0.28 || safeCover(t)) skipGates.delete(t.id);
    else if (t.aggroTargetId===h.id) skipGates.add(t.id);
  }
  order.alliedTankWindow = t => order.role==='bot' && order.convert && !order.defense && t?.kind==='turret' &&
    t.id===order.structure?.id && h.hp>h.maxHp*0.58 && order.alliesNear>=2 && order.alliesNear>order.enemiesNear &&
    ctx.allies.some(a=>a.id===t.aggroTargetId && a.hp>a.maxHp*0.6 && dist(a.position,t.position)<=800) &&
    known.every(other=>other.id===t.id || dist(other.position,t.position)>800+h.stats.attackRange+100 || safeCover(other));
  function permittedSiege(t) {
    if (skipGates.has(t.id)) return false;
    if (order.alliedTankWindow(t) || order.dive && safeCover(t)) return true;
    const s = order.structure;
    if (!s || s.id!==t.id || h.hp<=h.maxHp*0.58 || order.alliesNear<max(2,order.enemiesNear)) return false;
    return order.baseOpen && s.tier==='nexus' && (s.hp<s.maxHp*0.28 || order.convert && order.alliesNear>=3) &&
      order.defense?.targetId!==order.side+'-nexus' || order.siege && safeCover(s) && h.hp>h.maxHp*0.66;
  }
  order.escapeTower = fallback => {
    const locked = order.aggroTurrets.length>0;
    const threats = order.threatTurrets.filter(t => !permittedSiege(t));
    if (!locked && !threats.some(t => gapTo(t)<=(exitPoint ? 900 : 860))) {
      exitPoint = undefined; return;
    }
    const near = known.filter(t => gapTo(t)<=980);
    if (!exitPoint || near.some(t => dist(exitPoint,t.position)<900 || segmentGap(here,exitPoint,t.position)<min(900,gapTo(t))-3))
      exitPoint = radialExit(ctx,order,near);
    if (!exitPoint) return;
    order.towerEscape = order.hold = true;
    return {move:pathTo(exitPoint),intentTag:'脱离防御塔'};
  };
  order.guardCasts = action => {
    const protFoes = inside.length && !order.dive ? ctx.sense.visibleEnemies.filter(e => e.hp && order.protectedFoe(e)) : [];
    const protectedNear=(p,radius)=>protFoes.some(e=>dist(p,e.position)<=radius);
    const casts=slot=>action.cast?.slot===slot || action.instantCast?.slot===slot;
    const attackTarget=action.cast?.slot==='AA' ? normId(action.cast.targetUnitId) : undefined;
    function unitById(rawId) {
      const id=normId(rawId);
      if (!id) return;
      if (id===h.id) return h;
      const s=ctx.sense;
      for (const group of [s.visibleEnemies,ctx.allies,s.minions,s.monsters,s.wards,s.companions,s.structures]) {
        const unit=group?.find(u => u.id===id && u.hp!==null);
        if (unit) return unit;
      }
    }
    function wouldSplash(targetId,radius,origin=here) {
      const unit=unitById(targetId);
      if (unit) return protectedNear(unit.position,radius+heroRadius);
      // A soldier can reveal a siege summon's ID without exposing its position.
      const itemRange=h.stats.attackRange>=400 && h.inventory.some(i => i?.itemId==='rapid_firecannon') ? 150 : 0;
      const reach=h.stats.attackRange+itemRange+maxAttackTargetRadius+meleeReleaseTolerance;
      return protectedNear(origin,reach+radius+heroRadius);
    }
    function flightCouldSplash(shot,radius) {
      if (wouldSplash(shot.targetId,radius,shot.origin)) return true;
      if (unitById(shot.targetId)) return false;
      const remaining=(shot.pendingAttackImpactTick-ctx.tick)*aaProjectileSpeed;
      return protectedNear(shot.position,remaining+maxAttackTargetRadius+radius+heroRadius);
    }
    if (!h.attackWindupTicks) state.pendingAa=undefined;
    if (protFoes.length && (attackTarget || h.attackWindupTicks || state.flyingAttacks.length)) {
      for (const slot of ['Q','W','E','R']) for (const p of ctx.myHeroSpec[slot].primitives) {
        const clap=h.championId==='malphite' && slot==='W' && p.id==='P29', rockets=p.formId==='fishbones';
        const radius=p.splashRadius || (clap ? 190 : rockets ? 250 : 0);
        if (!radius) continue;
        const active=rockets ? h.transformedUntil>ctx.tick || fishUntil>ctx.tick : h.skills[slot].activeUntil>ctx.tick;
        const enabling=!(rockets && h.transformedUntil>ctx.tick) &&
          casts(slot);
        const unsafeAttack=attackTarget && (active || enabling) && wouldSplash(attackTarget,radius);
        if (unsafeAttack) delete action.cast;
        if (enabling && (unsafeAttack || h.attackWindupTicks && wouldSplash(state.pendingAa,radius) ||
            rockets && state.flyingAttacks.some(a => flightCouldSplash(a,radius)))) {
          if (action.cast?.slot===slot) delete action.cast;
          if (action.instantCast?.slot===slot) delete action.instantCast;
        }
      }
    }
    for (const key of ['cast','instantCast']) {
      const cmd = action[key];
      if (!cmd) continue;
      const slot=cmd.slot, id=normId(cmd.targetUnitId), skill=ctx.myHeroSpec[slot];
      if (skill?.targeting!=='self' && protFoes.some(e => e.id===id)) { delete action[key]; continue; }
      if (!skill?.primitives) {
        const targetPos=()=>cmd.targetPos || unitById(id)?.position;
        const summoner = slot==='SUMMONER_1' ? h.summoners[0] : slot==='SUMMONER_2' ? h.summoners[1] : undefined;
        if (summoner?.spell==='flash') {
          const aim=targetPos();
          if (aim && !order.safeLanding(toward(here,aim,min(dist(here,aim),400)))) delete action[key];
        } else if (slot==='ITEM_ACTIVE') {
          const item=id;
          if (item==='hextech_rocketbelt') {
            const aim=targetPos();
            const land=aim ? toward(here,aim,275) : here;
            if (!order.safeLanding(land) || protectedNear(land,450+heroRadius)) delete action[key];
          } else if (protFoes.length && ['hextech_gunblade','ravenous_hydra','titanic_hydra','profane_hydra','stridebreaker'].includes(item)) {
            const rad=item==='hextech_gunblade' ? 700 : 450;
            if (protectedNear(here,rad+heroRadius)) delete action[key];
          }
        }
        continue;
      }
      const locked = skill.targeting==='unit' && id, target = unitById(id);
      const aim = locked ? target?.position : cmd.targetPos || target?.position;
      const castRange = skill.primitives[0]?.range || Infinity;
      let delay = 1; // The observation precedes execution by one tick.
      for (const p of skill.primitives) {
        delay += p.castDelayTicks;
        const move = p.dashDistance || p.id==='P20' || p.id==='P26' || p.id==='P16' && p.effect.kind==='ally_arrival' ||
          p.id==='P15' && h.championId==='pyke' || p.id==='P23' && h.skills[slot].recastUntil>ctx.tick && ['dash_to_mark','swap'].includes(p.followup.kind);
        if (locked && !target && (move || p.vaultDistance) && !order.dive &&
            known.some(t => gapTo(t)<=castRange+maxAttackTargetRadius+860)) { delete action[key]; break; }
        if (aim && (move || p.vaultDistance)) {
          const gap=dist(here,aim);
          const length=p.vaultDistance ? -p.vaultDistance : p.id==='P07' && skill.targeting!=='unit' ? p.dashDistance : min(gap,p.range || gap);
          const landing=toward(here,aim,length);
          if (!order.safeLanding(landing)) { delete action[key]; break; }
        }
        const opening=hasDamage(p.openingDamage);
        const onHit = opening || p.onHitDamage || p.bonusDamage || p.id==='P29';
        if (!protFoes.length || !(p.damage || onHit || p.id==='P22' || p.effect?.kind==='beam' || p.id==='P24' || p.id==='P21')) continue;
        if (onHit) {
          if (protFoes.some(e => e.id===attackTarget || e.id===state.pendingAa)) { delete action[key]; break; }
          if (p.id==='P29' || p.id==='P14' || p.id==='P18') continue;
        }
        const shape = p.stages?.[(h.skills[slot].stage || 0)%p.stages.length]?.geometry || p;
        const homing = locked && p.id==='P01' && homingP01.has(h.championId);
        // Echo's passive cooldown is private. Bound its impact from the locked unit, never a caller-supplied point.
        const echo = locked && p.id!=='P30' && h.inventory.some(i => i?.itemId==='luden_echo') && hasDamage(p.damage);
        const unknownArea = locked && !target && max(shape.radius || 0, p.splashRadius || 0, homing ? 0 : (shape.width || 0)/2);
        if (echo || unknownArea) {
          const reach = aim ? dist(here,aim) : castRange+maxAttackTargetRadius;
          const fixed = target && (ctx.sense.structures.some(s => s.id===target.id) || ctx.sense.wards.some(s => s.id===target.id));
          const speed = fixed ? 0 : max(target?.seatId ? 50 : 25, hypot(target?.velocity?.x || 0,target?.velocity?.y || 0));
          // A retreating homing target can extend both the windup distance and the flight time.
          const closingSpeed = p.projectileSpeed - (homing ? speed : 0);
          const flight = !p.projectileSpeed ? 0 : closingSpeed>0 ? ceil((reach+speed*delay)/closingSpeed) : Infinity;
          const radius = (aim ? 0 : reach) + (echo ? 350 : 0) + (unknownArea || 0) + heroRadius + speed*(delay+flight);
          if (protectedNear(aim || here,radius)) { delete action[key]; break; }
        }
        if (homing && !p.radius && !p.splashRadius) continue;
        let center=aim || here;
        if (p.center==='companion') center=ctx.sense.companions?.find(c => c.owner===h.seatId && c.kind==='orb')?.position || here;
        else if (p.id==='P24') center=shape.forwardOffset && aim ? toward(here,aim,shape.forwardOffset) : here;
        else if (p.center==='self' || skill.targeting==='self' || p.id==='P05' || p.followCaster) center=here;
        const cone=aim && shape.angleDeg>0 && shape.range>0;
        if (protFoes.some(e => cone && gapTo(e)<=shape.range+43 &&
          (aim.x-here.x)*(e.position.x-here.x)+(aim.y-here.y)*(e.position.y-here.y)>=
          dist(here,aim)*gapTo(e)*Math.cos(shape.angleDeg*Math.PI/360) ||
          shape.radius && dist(e.position,center)<=shape.radius+43 ||
          aim && shape.width && segmentGap(here,toward(here,aim,shape.range || dist(here,aim)),e.position)<=shape.width/2+43 ||
          aim && dist(e.position,aim)<=43)) { delete action[key]; break; }
      }
    }
    if (!h.attackWindupTicks && action.cast?.slot==='AA') state.pendingAa=attackTarget;
    if (h.championId==='jinx' && !(h.transformedUntil>ctx.tick) && casts('Q')) {
      const form=ctx.myHeroSpec.Q.primitives.find(p => p.formId==='fishbones');
      if (form) fishUntil=ctx.tick+1+form.castDelayTicks;
    }
  };
  order.guardMove = action => {
    const move = action.move;
    if (order.towerEscape || !move || (move.mode!=='path_to' && move.mode!=='step_dir')) return;
    const dest = move.mode==='path_to' ? move.target : {x:here.x+move.dir.x,y:here.y+move.dir.y};
    const hazards = order.threatTurrets.filter(t => !permittedSiege(t));
    const siegeTower=move.mode==='path_to' && close.find(t => dist(t.position,dest)<1 && gapTo(t)<=860 && safeCover(t));
    if (!hazards.length && !siegeTower) return;
    // Check the next navigation leg: a destination behind a wall can initially lead toward the tower.
    const leg = move.mode==='path_to' ? ctx.nav.findPath(here,dest)[0] || dest : dest;
    const speed=max(12,h.stats.moveSpeed/10);
    const step=toward(here,leg,move.mode==='step_dir' ? speed : min(dist(here,leg),speed*2));
    if (siegeTower) {
      const next=toward(here,leg,min(dist(here,leg),speed));
      if (dist(next,siegeTower.position)<gapTo(siegeTower) && !safeCover(siegeTower,next)) {
        action.move=stop(); return;
      }
    }
    for (const t of hazards) {
      if (dist(step,t.position)<=895 && dist(step,t.position)<gapTo(t)) { action.move=stop(); return; }
    }
  };
};
