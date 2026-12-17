import { LOL_S16_CONSTANTS, RANGED_ATTACK_MIN_RANGE, RIFT_MAP_SPEC, pointInPolygon } from '@arena/protocol';
import { compactStrategySource } from './strategy-source.js';
import { HOMING_P01_CHAMPIONS } from '@arena/rift-sim';

const macroStatic = (() => {
  const dist2 = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  const walkable = (p: { x: number; y: number }) =>
    pointInPolygon(p, RIFT_MAP_SPEC.lowland.polygon) &&
    !RIFT_MAP_SPEC.obstacles.some((o) => pointInPolygon(p, o.polygon));
  const lanePoints = Object.fromEntries((['top', 'mid', 'bot'] as const).map(lane =>
    [lane, RIFT_MAP_SPEC.lanes[lane].waypoints.map(p => [p.x, p.y] as const)],
  ));
  const brushPoints = RIFT_MAP_SPEC.brushes.map(({ polygon }) => ({
    x: Math.round(polygon.reduce((sum, p) => sum + p.x, 0) / polygon.length),
    y: Math.round(polygon.reduce((sum, p) => sum + p.y, 0) / polygon.length),
  })).filter(walkable);
  const brushes = brushPoints.map(p => [p.x, p.y] as const);
  const bearing = (from: { x: number; y: number }, to: { x: number; y: number }) => Math.atan2(to.y - from.y, to.x - from.x);
  const offset = (origin: { x: number; y: number }, angle: number, radius: number) => ({
    x: Math.round(origin.x + radius * Math.cos(angle)),
    y: Math.round(origin.y + radius * Math.sin(angle)),
  });
  const pitPoints = (side: 'blue' | 'red', pit: 'dragon' | 'baron') => {
    const { center, radius } = RIFT_MAP_SPEC.pits[pit];
    const enemyBase = RIFT_MAP_SPEC.bases[side === 'blue' ? 'red' : 'blue'].fountain.center;
    const heading = bearing(center, enemyBase);
    const arc = (r: number) => [-55, 0, 55].flatMap(degrees => {
      for (const delta of [0, -8, 8, -16, 16]) {
        const p = offset(center, heading + (degrees + delta) * Math.PI / 180, r);
        if (walkable(p)) return [p];
      }
      return [];
    });
    const enemyward = (p: { x: number; y: number }) => Math.cos(bearing(center, p) - heading) >= 0;
    const ambushBrushes = brushPoints.filter(enemyward).sort((a, b) => dist2(a, center) - dist2(b, center)).slice(0, 3);
    return { pitCenter: center, zoneChokes: arc(radius + 140), ambushBrushes, visionLine: arc(radius + 900) };
  };
  return {
    lanePoints,
    brushes,
    enemyBases: {
      blue: RIFT_MAP_SPEC.bases.red.fountain.center,
      red: RIFT_MAP_SPEC.bases.blue.fountain.center,
    },
    pitPlans: {
      blue: { dragon: pitPoints('blue', 'dragon'), baron: pitPoints('blue', 'baron') },
      red: { dragon: pitPoints('red', 'dragon'), baron: pitPoints('red', 'baron') },
    },
    minionSpeed: LOL_S16_CONSTANTS.minions.moveSpeedPerTick,
  };
})();

// Turret aggro geometry, dive cover, radial escape, and splash/dash cast guards.
const rawTowerSafety = `const {max, min, ceil, round, hypot} = Math;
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
const minionShotBps = ${JSON.stringify(LOL_S16_CONSTANTS.turrets.minionDamage)};
const normId = id => typeof id==='string' ? id.trim() : undefined;
const hasDamage = spec => spec && Object.entries(spec).some(([key,v]) =>
  key!=='critScaleBps' && (typeof v==='number' ? v!==0 : Array.isArray(v) && v.some(n => n!==0)));
const heroRadius=43, maxTargetRadius=100, meleeReleaseTolerance=80, aaProjectileSpeed=105;
const homingP01=new Set(${JSON.stringify(HOMING_P01_CHAMPIONS)});
const state = { pendingAa: undefined, flyingAttacks: [] };
exports.state = state;
let exitPoint, bypass, blockedPush, regroup, fishUntil=0;
const skipGates=new Set();
exports.reset = () => { exitPoint = bypass = blockedPush = regroup = state.pendingAa = undefined; fishUntil = 0; state.flyingAttacks = []; skipGates.clear(); };

const rng = unit => unit.attackRange || 450;
const towerShot = m => round(m.maxHp*minionShotBps[m.kind+'Bps']/10000);
const towerRate = m => m.incomingTowerDamagePerTick || 0;
const minionRate = m => m.incomingMinionDamagePerTick || 0;
function exitDistance(origin,center,dx,dy,radius,length=1) {
  const x=center.x-origin.x, y=center.y-origin.y;
  const along=(x*dx+y*dy)/length, disc=radius*radius-(x*x+y*y-along*along);
  return disc>=0 ? along+Math.sqrt(disc) : 0;
}
exports.geometry={dist,point,toward,segmentGap,pathTo,stop,exitDistance,hasDamage,rng,towerShot,towerRate,minionRate,heroRadius,aaProjectileSpeed};
function radialExit(ctx,o,near,radius=922,avoidAllies=false) {
  const here = ctx.self.position, towers = o.knownTurrets;
  let x = 0, y = 0;
  for (const t of near) {
    const d = dist(here,t.position) || 1;
    x += (here.x-t.position.x)/d; y += (here.y-t.position.y)/d;
  }
  // At the midpoint of the nexus turrets the two normals cancel. Both perpendiculars lead out.
  let angle = Math.atan2(y,x);
  if (hypot(x,y) < 0.02) angle = near.length > 1
    ? Math.atan2(near[1].position.y-near[0].position.y,near[1].position.x-near[0].position.x)+Math.PI/2
    : Math.atan2(o.fountain.y-here.y,o.fountain.x-here.x);
  let alternative, best = -Infinity;
  for (const turn of [0,1,-1,2,-2,3,-3,4,-4,5,-5,6,-6,7,-7,8]) {
    const a = angle + turn*Math.PI/8, dx = Math.cos(a), dy = Math.sin(a);
    let length = 40;
    for (const t of near) length=max(length,exitDistance(here,t.position,dx,dy,radius));
    const p = point(here.x+dx*length,here.y+dy*length);
    if (towers.some(t => dist(p,t.position)<900) || !ctx.nav.isWalkable(p)) continue;
    if (avoidAllies && ctx.allies.some(a=>a.hp>0 && dist(a.position,p)<60)) continue;
    const route = ctx.nav.findPath(here,p);
    if (!route.length) continue;
    let margin = 0, prev = here;
    for (const waypoint of route) {
      for (const t of towers) margin = min(margin,segmentGap(prev,waypoint,t.position)-min(900,dist(here,t.position)));
      if (avoidAllies) for (const a of ctx.allies) if (a.hp>0)
        margin=min(margin,segmentGap(prev,waypoint,a.position)-min(60,dist(here,a.position)));
      prev = waypoint;
    }
    if (margin >= -2) return p;
    if (margin > best) { best = margin; alternative = p; }
  }
  // When already safe, do not step back into turret range just to gain distance.
  if (near.some(t=>dist(here,t.position)<900)) return alternative;
}

// Keep the chosen side of the turret until the normal route clears its attack circle.
// Check the actual navigation legs too: a walkable endpoint can sit across a wall.
function skirtTower(ctx,o,t,dest,prior) {
  const here=ctx.self.position, center=t.position;
  const angle=Math.atan2(here.y-center.y,here.x-center.x);
  const cross=(here.x-center.x)*(dest.y-center.y)-(here.y-center.y)*(dest.x-center.x);
  const preferred=prior?.turn || (cross>=0 ? 1 : -1);
  const nearby=o.knownTurrets.filter(u=>dist(u.position,center)<3500);
  for (const turn of [preferred,-preferred]) {
    for (const [radius,arc] of [[1100,.52],[1300,.35],[990,.28]]) {
      const a=angle+turn*arc;
      const target=point(center.x+radius*Math.cos(a),center.y+radius*Math.sin(a));
      if (!ctx.nav.isWalkable(target) || dist(target,here)<100) continue;
      const legs=ctx.nav.findPath(here,target);
      let from=here, safe=legs.length>0;
      for (const to of legs) {
        if (nearby.some(u=>segmentGap(from,to,u.position)<min(895,dist(here,u.position)))) { safe=false; break; }
        from=to;
      }
      if (!safe) continue;
      bypass={id:t.id,turn,target,dest,until:ctx.tick+30};
      return pathTo(target);
    }
  }
  bypass=undefined;
  const out=radialExit(ctx,o,[t]);
  return out ? pathTo(out) : stop();
}

exports.towers = (ctx,o,visible,sites,destroyed,foe) => {
  const h = ctx.self, here = h.position, sense = ctx.sense, ar = h.stats.attackRange, cover = new Map();
  const gapTo = unit => dist(here,unit.position);
  const known = visible.concat(sites.filter(t => t.id.startsWith(foe+'-') && !destroyed.has(t.id) && !visible.some(v => v.id===t.id)));
  if (ar>=${RANGED_ATTACK_MIN_RANGE} && (state.pendingAa || state.flyingAttacks.length)) {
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
    const wave = sense.minions.filter(m => m.side===o.side && m.hp>0 && dist(m.position,t.position)<=800);
    const exitTicks = ceil((max(0,840-dist(from,t.position))+(from===here?0:dist(here,from)))/max(12,h.stats.moveSpeed/10))+8;
    const heroTarget = t.aggroTargetId && (t.aggroTargetId===h.id || ctx.allies.some(a => a.hp>0 && a.id===t.aggroTargetId));
    const shotsToExit = ceil(exitTicks/${LOL_S16_CONSTANTS.turrets.attackIntervalTicks});
    let shotsCovered = 0;
    for (const m of wave) {
      const rate=towerRate(m);
      // A turret can transfer aggro to the next soldier before the champion clears its range.
      const nextShot=rate ? rate*${LOL_S16_CONSTANTS.turrets.attackIntervalTicks} : !heroTarget ? towerShot(m) : 0;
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
  const siegeStand=t=>toward(t.position,here,min(gapTo(t),ar+maxTargetRadius));
  const siegeCover=(t,next=here)=>safeCover(t,dist(next,t.position)<=ar+maxTargetRadius ? next : siegeStand(t));
  o.turrets = visible;
  o.knownTurrets = known;
  o.safeCover = safeCover;
  o.siegeCover = siegeCover;
  const close = visible.filter(t => gapTo(t)<=1500).sort((a,b) => gapTo(a)-gapTo(b));
  o.aggroTurrets = visible.filter(t => t.aggroTargetId===h.id);
  o.threatTurrets = close.filter(t => gapTo(t)<=980 && !safeCover(t));
  o.tower = o.aggroTurrets[0] || o.threatTurrets[0] || close[0];
  o.cover = safeCover(o.tower);
  o.safeFarmPath = (goal,pad) => {
    const path=ctx.nav.findPath(here,goal);
    return path.length>0 && path.every((p,i)=>!sense.visibleEnemies.some(e=>e.hp>0 &&
      segmentGap(i ? path[i-1] : here,p,e.position)<rng(e)+pad));
  };
  o.siegeFarmStand = t => {
    const stand=siegeStand(t);
    if (!safeCover(t,stand) || !sense.minions.some(m => m.hp && m.side===o.side && m.targetId===t.id)) return;
    if (ctx.nav.isWalkable(stand) && o.canDive(stand) && o.safeFarmPath(stand,55)) return stand;
  };
  o.safeFarm = m => visible.every(t => dist(m.position,t.position)>910-(ar+18) ||
    gapTo(m)<=ar+27 && gapTo(t)>898 || safeCover(t));
  o.structureCover = o.structure?.kind==='turret' && siegeCover(o.structure);
  const inside = known.filter(t => gapTo(t)<=820);
  let dive;
  function diveWindow() {
    const d=o.diveCandidate;
    if (!d || dive!==undefined) return dive;
    dive=null;
    const e=d.target;
    if (o.request?.intent==='DIVE_TOWER' && o.request.targetId!==e.id) return;
    const towers=known.filter(t=>dist(e.position,t.position)<=870);
    if (towers.length!==1 || exitPoint && gapTo(towers[0])<=905) return;
    const t=towers[0], anchor=o.diveAnchorSeat || d.anchorSeat;
    if (!visible.includes(t) || known.some(other=>other!==t && segmentGap(here,e.position,other.position)<=850)) return;
    const team=ctx.allies.filter(a=>a.hp && dist(a.position,e.position)<=1050);
    const wave=sense.minions.filter(m=>m.hp && m.side===o.side && dist(m.position,t.position)<=800);
    if (!team.length || !wave.length) return;
    const heat=t.towerHeatStacks || 0, outer=t.tier==='outer';
    const shot=((outer?182:t.tier==='nexus'?165:187)+min(outer?168:240,Math.floor(ctx.tick/1200)*12))*
      (1+${LOL_S16_CONSTANTS.turrets.championDamage.rampPerShotBps / 10000}*heat)*100/(100+.7*max(0,h.stats.armor));
    const first=h.seatId===anchor, tank=team.find(a=>a.seatId===anchor), lock=t.aggroTargetId;
    if (first && (h.hp<=h.maxHp*.36 || h.hp+h.shield<=shot*1.45 || lock===h.id && heat>=2) ||
      !first && !(tank && (tank.id===lock || dist(tank.position,t.position)<=800 &&
        (wave.some(m=>m.id===lock) || sense.companions.some(c=>c.side===o.side && c.id===lock))))) return;
    const enter=first && gapTo(t)>795 && pathTo(toward(t.position,e.position,min(765,dist(t.position,e.position))));
    return dive={e,t,enter};
  }
  const towerProtected = e => inside.some(t => dist(t.position,e.position)<=870 && diveWindow()?.e.id!==e.id);
  const outsideMist = e => e.championId==='gwen' && sense.activeSkillshots.some(f =>
    f.primitiveId==='P09' && f.sourceId===e.id && f.ticksToExpire>1 &&
    f.geometry.shape==='circle' && dist(here,f.geometry.center)>f.geometry.radius);
  o.protectedFoe = e => towerProtected(e) || outsideMist(e);
  const coveredLanding=(p,allow)=>known.every(t=>dist(p,t.position)>850 || diveWindow()?.t===t || allow && t.aggroTargetId!==h.id && safeCover(t));
  o.canDive=p=>coveredLanding(p,true);
  o.safeLanding=p=>coveredLanding(p,false);
  // After a gate forces this seat out, swapping its target to another retreating champion
  // does not create a second siege window. Resume with a wave or a finishable gate.
  for (const t of close) if (t.tier==='nexus') {
    if (t.hp<t.maxHp*0.28 || safeCover(t)) skipGates.delete(t.id);
    else if (t.aggroTargetId===h.id) skipGates.add(t.id);
  }
  function permittedSiege(t) {
    if (skipGates.has(t.id)) return false;
    if (diveWindow()?.t===t) return true;
    const s = o.structure;
    if (!s || s.id!==t.id || h.hp<=h.maxHp*0.58 || o.alliesNear<max(2,o.enemiesNear)) return false;
    return o.baseOpen && s.tier==='nexus' && (s.hp<s.maxHp*0.28 || o.convert && o.alliesNear>=3) &&
      o.defense?.targetId!==o.side+'-nexus' || o.siege && safeCover(s) && h.hp>h.maxHp*0.66;
  }
  o.escapeTower = () => {
    const window=diveWindow();
    if (window) {
      exitPoint = undefined;
      const {e,enter}=window;
      const inRange=gapTo(e)<=ar+27;
      return {move:enter || (inRange ? stop() : pathTo(e.position)),...(inRange && !enter && {cast:{slot:'AA',targetUnitId:e.id}}),intentTag:'协同越塔'};
    }
    const locked = o.aggroTurrets.length>0 || exitPoint && known.some(t=>gapTo(t)<=905);
    const threats = o.threatTurrets.filter(t => !permittedSiege(t));
    if (!locked && !threats.some(t => gapTo(t)<=(exitPoint ? 900 : 860))) {
      exitPoint = undefined; return;
    }
    const near = known.filter(t => gapTo(t)<=980);
    if (!exitPoint || near.some(t => dist(exitPoint,t.position)<900 || segmentGap(here,exitPoint,t.position)<min(900,gapTo(t))-3))
      exitPoint = radialExit(ctx,o,near);
    // A crowded destination counts as reached even when we are still inside the exit margin.
    if (exitPoint && dist(here,exitPoint)<=96 && ctx.allies.some(a=>a.hp>0 && gapTo(a)<=63 && dist(a.position,exitPoint)<=36))
      exitPoint = radialExit(ctx,o,near,1020,true) || exitPoint;
    if (!exitPoint) return;
    o.towerEscape = o.hold = true;
    return {move:pathTo(exitPoint),intentTag:'脱离防御塔'};
  };
  o.guardCasts = action => {
    const win=diveWindow();
    if (win?.enter) {
      action.move=win.enter;
      delete action.cast; delete action.instantCast;
    }
    if (action.cast?.slot==='AA' && sense.visibleEnemies.some(e=>e.id===action.cast.targetUnitId && outsideMist(e))) delete action.cast;
    const protFoes = inside.length ? sense.visibleEnemies.filter(e => e.hp && towerProtected(e)) : [];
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
      const itemRange=ar>=${RANGED_ATTACK_MIN_RANGE} && h.inventory.some(i => i?.itemId==='rapid_firecannon') ? 150 : 0;
      const reach=ar+itemRange+maxTargetRadius+meleeReleaseTolerance;
      return protectedNear(origin,reach+radius+heroRadius);
    }
    function flightCouldSplash(shot,radius) {
      if (wouldSplash(shot.targetId,radius,shot.origin)) return true;
      if (unitById(shot.targetId)) return false;
      const remaining=(shot.pendingAttackImpactTick-ctx.tick)*aaProjectileSpeed;
      return protectedNear(shot.position,remaining+maxTargetRadius+radius+heroRadius);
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
          if (aim && !o.safeLanding(toward(here,aim,min(dist(here,aim),400)))) delete action[key];
        } else if (slot==='ITEM_ACTIVE') {
          const item=id;
          if (item==='hextech_rocketbelt') {
            const aim=targetPos();
            const land=aim ? toward(here,aim,275) : here;
            if (!o.safeLanding(land) || protectedNear(land,450+heroRadius)) delete action[key];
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
        if (locked && !target && (move || p.vaultDistance) && !o.dive &&
            known.some(t => gapTo(t)<=castRange+maxTargetRadius+860)) { delete action[key]; break; }
        if (aim && (move || p.vaultDistance)) {
          const gap=dist(here,aim);
          const length=p.vaultDistance ? -p.vaultDistance : p.id==='P07' && skill.targeting!=='unit' ? p.dashDistance : min(gap,p.range || gap);
          const landing=toward(here,aim,length);
          if (!o.safeLanding(landing)) { delete action[key]; break; }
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
          const reach = aim ? dist(here,aim) : castRange+maxTargetRadius;
          const fixed = target && (sense.structures.some(s => s.id===target.id) || sense.wards.some(s => s.id===target.id));
          const speed = fixed ? 0 : max(target?.seatId ? 50 : 25, hypot(target?.velocity?.x || 0,target?.velocity?.y || 0));
          // A retreating homing target can extend both the windup distance and the flight time.
          const closingSpeed = p.projectileSpeed - (homing ? speed : 0);
          const flight = !p.projectileSpeed ? 0 : closingSpeed>0 ? ceil((reach+speed*delay)/closingSpeed) : Infinity;
          const radius = (aim ? 0 : reach) + (echo ? 350 : 0) + (unknownArea || 0) + heroRadius + speed*(delay+flight);
          if (protectedNear(aim || here,radius)) { delete action[key]; break; }
        }
        if (homing && !p.radius && !p.splashRadius) continue;
        let center=aim || here;
        if (p.center==='companion') center=sense.companions?.find(c => c.owner===h.seatId && c.kind==='orb')?.position || here;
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
  // When the wave is still fighting far behind the push, go back to it.
  // Only a plain advance can be redirected. Farming, combat and recall take priority.
  function rejoinWave(t,action) {
    const front=o.front;
    if (action.intentTag!=='推线' || action.cast || action.instantCast || o.target || !o.pushLane ||
        o.defense || o.hold || o.wait || !front || front.lane!==o.lane || !o.anchor ||
        dist(o.anchor,t.position)>1 || dist(front.position,t.position)<1800 || gapTo(front)<550 ||
        sense.visibleEnemies.some(e=>e.hp && gapTo(e)<1100) ||
        sense.minions.some(m=>m.hp && m.side===o.side && dist(m.position,t.position)<=1200)) return;
    regroup={tower:t,last:ctx.tick};
    action.intentTag='回接兵线';
    const leg=ctx.nav.findPath(here,front.position)[0] || front.position;
    const obstruction=close.find(u=>segmentGap(here,leg,u.position)<min(895,gapTo(u)));
    return obstruction ? skirtTower(ctx,o,obstruction,front.position,bypass) : pathTo(front.position);
  }
  // If the goal itself is under the tower, circling it cannot get us there.
  // Wait for cover, but give ground when an enemy closes on a stationary push.
  function waitForCover(t,action) {
    if (!blockedPush || blockedPush.id!==t.id || ctx.tick>blockedPush.last+1 || dist(here,blockedPush.from)>60)
      blockedPush={id:t.id,from:here,since:ctx.tick,hp:h.hp};
    blockedPush.last=ctx.tick;
    if (ctx.tick-blockedPush.since>=10 && !action.cast && !h.attackWindupTicks &&
        (h.hp<blockedPush.hp || sense.visibleEnemies.some(e=>e.hp && gapTo(e)<=rng(e)+150))) {
      const out=radialExit(ctx,o,[t],1280);
      if (out) {
        blockedPush.out=out;
        blockedPush.until=ctx.tick+30;
        return pathTo(out);
      }
    }
    if (ctx.tick-blockedPush.since>=100) {
      const move=rejoinWave(t,action);
      if (move) return move;
    }
    return stop();
  }
  o.guardMove = action => {
    let move = action.move;
    if (o.towerEscape || !move) return;
    // At exact overlap, subtracting the pursuer's position gives no direction.
    // Route the escape through the same turret checks as any other movement.
    if (move.mode==='step_dir' && move.dir.x===0 && move.dir.y===0 && o.fountain) {
      move=action.move=pathTo(o.retreat && dist(here,o.retreat)>90 ? o.retreat : o.fountain);
    }
    // The lane planner can already have stopped at an uncovered turret before
    // this guard sees the order. Do not interrupt last hits, attacks or channels.
    const waiting=move.mode==='stop' && o.structure?.kind==='turret' && !o.hold && !o.wait &&
      !action.cast && !action.instantCast && !h.attackWindupTicks && !h.attackCooldownTicks &&
      !h.castLockTicksRemaining && !h.recallTicksRemaining && !h.teleportTicksRemaining;
    if (!waiting && move.mode!=='path_to' && move.mode!=='step_dir') return;
    const dest = waiting ? o.structure.position : move.mode==='path_to' ? move.target : {x:here.x+move.dir.x,y:here.y+move.dir.y};
    if (regroup && regroup.last!==ctx.tick) {
      const resume=regroup.last===ctx.tick-1 && dist(dest,regroup.tower.position)<=895 && rejoinWave(regroup.tower,action);
      if (resume) { action.move=resume; return; }
      regroup=undefined;
    }
    const hazards = o.threatTurrets.filter(t => !permittedSiege(t));
    if (blockedPush?.out) {
      const t=close.find(t=>t.id===blockedPush.id);
      if (t && ctx.tick<=blockedPush.until && move.mode==='path_to' && dist(dest,blockedPush.out)<1) return;
      if (t && ctx.tick<=blockedPush.until && (waiting || move.mode==='path_to') && dist(dest,t.position)<=895 &&
          !permittedSiege(t) && !siegeCover(t) && !action.cast && !h.attackWindupTicks) {
        action.move=pathTo(blockedPush.out); return;
      }
      blockedPush=undefined;
    }
    if (waiting) {
      const t=hazards.find(t=>t.id===o.structure.id);
      if (t) action.move=waitForCover(t,action);
      return;
    }
    if (bypass && move.mode==='path_to') {
      const t=close.find(t=>t.id===bypass.id);
      if (t && ctx.tick<=bypass.until && dist(dest,bypass.target)<1) return;
      if (!t || ctx.tick>bypass.until || dist(bypass.dest,dest)>600 || safeCover(t) || permittedSiege(t) ||
          dist(dest,t.position)<=895) bypass=undefined;
      else if (dist(here,bypass.target)>70 && ctx.nav.isWalkable(bypass.target) &&
          ctx.nav.findPath(here,bypass.target).length===1 &&
          !close.some(u=>segmentGap(here,bypass.target,u.position)<min(895,gapTo(u)))) {
        action.move=pathTo(bypass.target); return;
      } else {
        const leg=ctx.nav.findPath(here,dest)[0] || dest;
        if (segmentGap(here,leg,t.position)<895) {
          action.move=skirtTower(ctx,o,t,dest,bypass); return;
        }
        bypass=undefined;
      }
    }
    const siegeTower=move.mode==='path_to' && close.find(t => dist(t.position,dest)<1 && gapTo(t)<=980 && safeCover(t));
    if (!hazards.length && !siegeTower) return;
    // Check the next navigation leg: a destination behind a wall can initially lead toward the tower.
    const leg = move.mode==='path_to' ? ctx.nav.findPath(here,dest)[0] || dest : dest;
    const speed=max(12,h.stats.moveSpeed/10);
    const step=toward(here,leg,move.mode==='step_dir' ? speed : min(dist(here,leg),speed*2));
    if (siegeTower) {
      const next=toward(here,leg,min(dist(here,leg),speed));
      if (dist(next,siegeTower.position)<min(895,gapTo(siegeTower)) && !siegeCover(siegeTower,next) && diveWindow()?.t!==siegeTower) {
        action.move=waitForCover(siegeTower,action); return;
      }
    }
    for (const t of hazards) {
      if (dist(step,t.position)<=895 && dist(step,t.position)<gapTo(t)) {
        action.move=move.mode==='path_to' && dist(dest,t.position)>895 ? skirtTower(ctx,o,t,dest) : waitForCover(t,action);
        return;
      }
    }
  };
};
const macroData = ${JSON.stringify(macroStatic)};
macroData.brushPoints = macroData.brushes.map(([x, y]) => ({ x, y }));
macroData.laneCurves = {};
for (const lane of ['top', 'mid', 'bot']) {
  const points = macroData.lanePoints[lane].map(([x, y]) => ({ x, y }));
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + dist(points[i - 1], points[i]));
  macroData.laneCurves[lane] = { points, lengths, total: lengths[lengths.length - 1] };
}
for (const side of ['blue', 'red']) {
  for (const pit of ['dragon', 'baron']) {
    const plan = macroData.pitPlans[side][pit];
    for (const arr of [plan.zoneChokes, plan.ambushBrushes, plan.visionLine]) {
      for (const p of arr) Object.freeze(p);
      Object.freeze(arr);
    }
    Object.freeze(plan.pitCenter);
    Object.freeze(plan);
  }
}
const bearing = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const offsetPt = (origin, angle, r) => ({ x: round(origin.x + r * Math.cos(angle)), y: round(origin.y + r * Math.sin(angle)) });
const EMPTY_IDS = Object.freeze([]);
const EPIC_ORDER = Object.freeze(['elder_dragon', 'baron', 'elemental_dragon', 'herald', 'voidgrubs']);
const pitSlotOf = pit => pit === 'elemental_dragon' || pit === 'elder_dragon' || pit === 'dragon' ? 'dragon' : 'baron';
let lastPitCacheTick = -1;
const pitLedgerCache = new Map();
exports.macroTactics = ctx => {
  const { self, allies, sense } = ctx;
  const side = self.seatId[0] === 'B' ? 'blue' : 'red';
  const enemyBase = macroData.enemyBases[side];
  const waves = new Map();
  let corridorCache, anchorCache;
  if (ctx.tick !== lastPitCacheTick) {
    lastPitCacheTick = ctx.tick;
    pitLedgerCache.clear();
  }
  const api = {
    waveStatus(lane) {
      const cached = waves.get(lane);
      if (cached) return cached;
      const curve = macroData.laneCurves[lane];
      function progress(pos) {
        let best = Infinity, segIdx = 0, bestT = 0;
        for (let i = 0; i < curve.points.length - 1; i++) {
          const a = curve.points[i], b = curve.points[i + 1], dx = b.x - a.x, dy = b.y - a.y;
          const len2 = dx * dx + dy * dy;
          const u = len2 ? max(0, min(1, ((pos.x - a.x) * dx + (pos.y - a.y) * dy) / len2)) : 0;
          const px = a.x + u * dx - pos.x, py = a.y + u * dy - pos.y, d2 = px * px + py * py;
          if (d2 < best) { best = d2; segIdx = i; bestT = u; }
        }
        const d = curve.lengths[segIdx] + bestT * (curve.lengths[segIdx + 1] - curve.lengths[segIdx]);
        return side === 'blue' ? d : curve.total - d;
      }
      const units = sense.minions.filter(m => m.lane === lane && m.hp > 0);
      const friends = units.filter(m => m.side === side);
      const carriers = [self, ...allies].filter(a => a.hp > 0 && (a.baronBuffTicksRemaining || 0) > 0);
      const structures = sense.structures.filter(s => s.hp > 0 && s.side !== side &&
        (s.kind === 'nexus' || s.lane === lane || s.lane === null));
      structures.sort((a, b) => progress(a.position) - progress(b.position));
      const target = structures[0];
      const front = friends.reduce((a, b) => !a || progress(b.position) > progress(a.position) ? b : a, undefined);
      const advance = front ? progress(front.position) : 0;
      const result = Object.freeze({
        lane, alliedCount: friends.length, enemyCount: units.length - friends.length,
        progressPermille: round(1000 * advance / curve.total),
        nextTargetStructureId: target?.id ?? null,
        etaToEnemyTowerTicks: target && front ? ceil(max(0, progress(target.position) - advance) / macroData.minionSpeed) : null,
        crashWindow: !!target && !!front && dist(front.position, target.position) <= 950,
        baronEmpoweredCount: friends.filter(m => carriers.some(c => dist(c.position, m.position) < 1350)).length,
      });
      waves.set(lane, result);
      return result;
    },
    flankCorridors(target) {
      const key = target.x + ',' + target.y;
      if (corridorCache?.key === key) return corridorCache.rows;
      const heading = bearing(target, enemyBase);
      const candidates = [...macroData.brushPoints, ...[-1, 1].flatMap(sign => [60, 85, 110].map(d =>
        offsetPt(target, heading + sign * d * Math.PI / 180, 900)))];
      const rows = candidates.flatMap(pos => {
        const radius = dist(target, pos);
        if (radius < 550 || radius > 1800) return [];
        const diff = bearing(target, pos) - heading;
        const angleDeg = round(Math.acos(max(-1, min(1, Math.cos(diff)))) * 180 / Math.PI);
        // A path can stop at the map edge without reaching its requested endpoint.
        if (angleDeg < 60 || angleDeg > 120 || !ctx.nav.isWalkable(pos)) return [];
        const path = ctx.nav.findPath(self.position, pos);
        if (!path.length) return [];
        const pathDistance = round(path.reduce((sum, p, i) => sum + dist(i ? path[i - 1] : self.position, p), 0));
        const inBrush = ctx.nav.isBrush(pos);
        return [Object.freeze({
          pos: Object.freeze({ x: pos.x, y: pos.y }),
          side: Math.sin(diff) > 0 ? 'left' : 'right',
          angleDeg, pathDistance, inBrush, cutsRetreat: angleDeg < 90,
        })];
      }).sort((a, b) => Number(b.cutsRetreat) - Number(a.cutsRetreat) || Number(b.inBrush) - Number(a.inBrush) || a.pathDistance - b.pathDistance);
      corridorCache = { key, rows: Object.freeze(rows) };
      return corridorCache.rows;
    },
    scoreTeleportAnchors(target, mode = 'front') {
      const key = target.x + ',' + target.y + mode;
      if (anchorCache?.key === key) return anchorCache.rows;
      const rows = [];
      const towers = sense.structures.filter(s => s.kind === 'turret' && s.side !== side && s.hp > 0);
      const heading = bearing(target, enemyBase);
      function add(unit, kind, ticksRemaining) {
        const pos = unit.position, d = dist(pos, target);
        const behindEnemy = Math.cos(bearing(target, pos) - heading) > 0.5 && d >= 550 && d <= 1350;
        const nearbyEnemies = sense.visibleEnemies.filter(e => e.hp > 0 && dist(e.position, pos) <= 1200).length;
        const exposed = towers.some(t => dist(t.position, pos) <= 800 &&
          !sense.minions.some(m => m.side === side && m.hp > 0 && dist(m.position, t.position) <= 800) &&
          !allies.some(a => a.hp > 0 && a.id === t.aggroTargetId));
        const score = round(5000 - d + (mode === 'flank' && behindEnemy && kind === 'ward' && !exposed ? 4500 : 0)
          + (mode === 'defend' && kind === 'turret' ? 600 : 0) - (exposed ? 3000 : 0) - nearbyEnemies * 60);
        rows.push(Object.freeze({
          unitId: unit.id, kind, position: Object.freeze({ x: pos.x, y: pos.y }),
          score, behindEnemy, ticksRemaining, nearbyEnemies,
        }));
      }
      for (const s of sense.structures) if (s.side === side && s.kind === 'turret' && s.hp > 0) add(s, 'turret', null);
      if (ctx.tick >= 12000) {
        for (const w of sense.wards) if (w.side === side && (w.ticksRemaining === null || w.ticksRemaining > 65)) add(w, 'ward', w.ticksRemaining);
        for (const m of sense.minions) if (m.side === side && m.hp > m.maxHp * 0.45) add(m, 'minion', null);
        for (const c of sense.companions || []) if (c.side === side && (c.expiresTick === undefined || c.expiresTick > ctx.tick))
          add(c, 'companion', c.expiresTick === undefined ? null : c.expiresTick - ctx.tick);
      }
      rows.sort((a, b) => b.score - a.score || (a.unitId < b.unitId ? -1 : a.unitId > b.unitId ? 1 : 0));
      anchorCache = { key, rows: Object.freeze(rows) };
      return anchorCache.rows;
    },
    pitTacticalPoints: pit => macroData.pitPlans[side][pitSlotOf(pit)],
    inspectPit(campOrKind, opts) {
      const monsters = sense?.monsters || EMPTY_IDS;
      let camp = null, kind = 'baron';
      if (campOrKind && typeof campOrKind === 'object') {
        camp = campOrKind;
        kind = camp.kind || 'baron';
      } else if (typeof campOrKind === 'string') {
        camp = monsters.find(m => m && m.hp > 0 && (m.kind === campOrKind ||
          (campOrKind === 'dragon' && (m.kind === 'elder_dragon' || m.kind === 'elemental_dragon')))) || null;
        kind = camp?.kind || (campOrKind === 'dragon' ? 'elemental_dragon' : campOrKind);
      } else {
        for (let i = 0; i < EPIC_ORDER.length; i++) {
          const found = monsters.find(m => m && m.hp > 0 && m.kind === EPIC_ORDER[i]);
          if (found) { camp = found; kind = found.kind; break; }
        }
      }
      const posture = opts?.posture || ctx.playbook?.closingPosture || 'calculated';
      const finishWindowTicks = Number.isFinite(opts?.finishWindowTicks)
        ? max(16, round(opts.finishWindowTicks))
        : posture === 'aggressive_finish' ? 56 : posture === 'disciplined_reset' ? 32 : 42;
      const slot = pitSlotOf(kind);
      const plan = macroData.pitPlans[side][slot];
      const cacheKey = side + ':' + (camp?.id || kind) + ':' + (camp?.hp || 0) + ':' + finishWindowTicks;
      const cached = pitLedgerCache.get(cacheKey);
      if (cached) return cached;
      if (!camp || !(camp.hp > 0) || !EPIC_ORDER.includes(camp.kind)) {
        const idle = Object.freeze({
          active: false, kind, pitSlot: slot, monsterId: null, hp: 0, maxHp: 0, hpPct: 0,
          pitCenter: plan.pitCenter, zoneChokes: plan.zoneChokes,
          alliesInner: 0, alliesContest: 0, enemiesInner: 0, enemiesContest: 0, enemiesApproach: 0,
          allySmiteReady: false, allySmiteInRange: false, allySmiteDamage: 0,
          enemyJunglerAlive: false, enemyJunglerNear: false,
          pitBreachers: EMPTY_IDS, primaryFocusId: null, zonerSeatId: null,
          estimatedDpsPerTick: 0, ticksToFinish: Infinity, finishWindowTicks,
          inCommitFinishWindow: false, shouldTurnAndFight: false, canZoneWithOneFrontliner: false,
          recommendedTeamState: 'IDLE',
        });
        pitLedgerCache.set(cacheKey, idle);
        return idle;
      }
      const center = camp.position ? Object.freeze({ x: camp.position.x, y: camp.position.y }) : plan.pitCenter;
      const team = [self, ...(allies || EMPTY_IDS)]
        .filter(a => a && a.hp > 0)
        .sort((a, b) => (a.seatId < b.seatId ? -1 : a.seatId > b.seatId ? 1 : 0));
      const enemyTowers = (sense?.structures || EMPTY_IDS).filter(t => t && t.hp > 0 && t.side !== side && t.kind === 'turret');
      const underEnemyTower = p => enemyTowers.some(t => dist(t.position, p) <= 850);
      const foes = (sense?.visibleEnemies || EMPTY_IDS)
        .filter(e => e && e.hp > 0 && !underEnemyTower(e.position))
        .sort((a, b) => (a.seatId < b.seatId ? -1 : a.seatId > b.seatId ? 1 : 0));
      const innerAllies = team.filter(a => dist(a.position, center) <= 820);
      const contestAllies = team.filter(a => dist(a.position, center) <= 1550);
      const innerFoes = foes.filter(e => dist(e.position, center) <= 720);
      const contestFoes = foes.filter(e => dist(e.position, center) <= 1450);
      const approachFoes = foes.filter(e => dist(e.position, center) <= 1950);
      const smiter = contestAllies.find(a => (a.summoners || EMPTY_IDS).some(s => s.spell === 'smite' && !s.cooldownTicks));
      const allySmiteReady = !!smiter;
      const allySmiteInRange = !!(smiter && dist(smiter.position, center) <= 600);
      const allySmiteDamage = smiter ? (smiter.smiteDamage || 490 + 28 * (smiter.level || 1)) : 0;
      const enemyJglSeat = side === 'blue' ? 'R2' : 'B2';
      const enemyJunglerAlive = !((sense?.public?.enemyRespawnTicks?.[enemyJglSeat] || 0) > 0);
      const enemyJunglerNear = approachFoes.some(e => e.seatId === enemyJglSeat);
      const breachers = contestFoes.filter(e => dist(e.position, center) <= 720 ||
        innerAllies.some(a => dist(a.position, e.position) <= 460));
      const pitBreachers = breachers.length ? Object.freeze(breachers.map(e => e.id)) : EMPTY_IDS;
      const focusPool = contestFoes.length ? contestFoes : approachFoes;
      const focusRank = e => {
        const dPit = dist(e.position, center);
        const isJgl = e.seatId === enemyJglSeat && dPit <= 1150;
        const isBreach = breachers.includes(e);
        const isCarry = (e.attackRange || 0) >= 425 || e.seatId?.[1] === '3' || e.seatId?.[1] === '4';
        return (isJgl ? -120000 : 0) + (isBreach ? -60000 : 0) + (isCarry ? -22000 : 0) +
          (e.hp + (e.shield || 0)) + round(dPit * 0.6);
      };
      const focusUnit = focusPool.length ? focusPool.reduce((best, e) => (focusRank(e) < focusRank(best) ? e : best)) : null;
      const primaryEngage = ctx.playbook?.primaryEngageSeat;
      const zonerCandidates = contestAllies.filter(a => a.hp > a.maxHp * 0.42 &&
        !(a.summoners || EMPTY_IDS).some(s => s.spell === 'smite'));
      const zonerRank = a => (a.seatId === primaryEngage ? 0 : a.seatId?.[1] === '5' ? 1 : a.seatId?.[1] === '1' ? 2 : 9);
      const zoner = zonerCandidates.filter(a => zonerRank(a) < 9).sort((a, b) => zonerRank(a) - zonerRank(b))[0] || null;
      const contributors = team.filter(a => dist(a.position, center) <= 1050 && a.hp > a.maxHp * 0.2);
      const estimatedDpsPerTick = round(contributors.reduce((sum, a) =>
        sum + max(4, (a.stats?.attackDamage || 70) / 15) + (a.stats?.abilityPower || 0) * 0.026, 0) * 10) / 10;
      const smiteCredit = allySmiteReady && dist(smiter.position, center) <= 800 ? allySmiteDamage : 0;
      const remainingAfterSmite = max(0, camp.hp - smiteCredit);
      const ticksToFinish = contributors.length ? ceil(remainingAfterSmite / max(6, estimatedDpsPerTick)) : Infinity;
      const major = kind === 'baron' || kind === 'elder_dragon';
      const started = camp.hp < camp.maxHp;
      const stealContest = started && !innerAllies.length && (innerFoes.length >= 1 || contestFoes.length > contestAllies.length);
      const inCommitFinishWindow = !stealContest && started && innerAllies.length >= 1 &&
        (ticksToFinish <= finishWindowTicks || (allySmiteReady && camp.hp <= allySmiteDamage * (major ? 2.15 : 1.85)));
      const shouldTurnAndFight = !stealContest && !inCommitFinishWindow && contestAllies.length >= 1 &&
        (contestFoes.length >= 2 ||
          (breachers.length >= 1 && ticksToFinish > round(finishWindowTicks * 1.3)) ||
          (contestFoes.length >= 1 && contestFoes.length >= contestAllies.length && ticksToFinish > finishWindowTicks));
      const canZoneWithOneFrontliner = !stealContest && !inCommitFinishWindow && !shouldTurnAndFight &&
        contestAllies.length >= 2 && approachFoes.length >= 1 && !!zoner;
      const recommendedTeamState = stealContest ? 'STEAL_CONTEST'
        : inCommitFinishWindow ? 'COMMIT_FINISH'
        : shouldTurnAndFight ? 'TURN_AND_FIGHT'
        : canZoneWithOneFrontliner ? 'BURN_WITH_ZONER'
        : (started || innerAllies.length >= 1) ? 'UNCONTESTED_BURN' : 'IDLE';
      const ledger = Object.freeze({
        active: true, kind: camp.kind, pitSlot: slot, monsterId: camp.id,
        hp: camp.hp, maxHp: camp.maxHp, hpPct: camp.maxHp > 0 ? round(1000 * camp.hp / camp.maxHp) / 1000 : 0,
        pitCenter: center, zoneChokes: plan.zoneChokes,
        alliesInner: innerAllies.length, alliesContest: contestAllies.length,
        enemiesInner: innerFoes.length, enemiesContest: contestFoes.length, enemiesApproach: approachFoes.length,
        allySmiteReady, allySmiteInRange, allySmiteDamage,
        enemyJunglerAlive, enemyJunglerNear,
        pitBreachers, primaryFocusId: focusUnit ? focusUnit.id : null, zonerSeatId: zoner ? zoner.seatId : null,
        estimatedDpsPerTick, ticksToFinish, finishWindowTicks,
        inCommitFinishWindow, shouldTurnAndFight, canZoneWithOneFrontliner,
        recommendedTeamState,
      });
      pitLedgerCache.set(cacheKey, ledger);
      return ledger;
    },
  };
  return Object.freeze(api);
};
exports.inspectPit = (ctx, campOrKind, opts) => exports.macroTactics(ctx).inspectPit(campOrKind, opts);
`;

// Wave management, AA/spell last-hitting, minion aggro kiting, and lane spacing.
const rawLaneSafety = `const {max, min, ceil, floor, round, hypot} = Math;
const towerSafety = require('./tower-safety');
const towerState = towerSafety.state;
const {dist,point,toward,segmentGap,pathTo,stop,exitDistance,hasDamage,rng,towerShot,towerRate,minionRate,heroRadius,aaProjectileSpeed}=towerSafety.geometry;
const attack = (target,intentTag) => ({move:stop(),cast:{slot:'AA',targetUnitId:target.id},intentTag});
const heavyMinion = unit => unit.kind==='siege' || unit.kind==='super';
const incRate = m => towerRate(m)+minionRate(m);
const defaultWindup = period => max(2,min(period-1,round(period*0.25)));
const river=${JSON.stringify(RIFT_MAP_SPEC.scuttles[1]!.waypoints[1])};
let supportThreat, recalled=0, roamUntil=0, measW=0, measP=0, curW=0, farmLane, farmLaneUntil=0, empTarget, pulling=[];
exports.publicTurrets = towerSafety.publicTurrets;
exports.towers = towerSafety.towers;
exports.macroTactics = towerSafety.macroTactics;
exports.reset = () => { towerSafety.reset(); supportThreat = farmLane = empTarget = undefined; recalled = roamUntil = measW = measP = curW = farmLaneUntil = 0; pulling = []; };

exports.dodgeLane=(ctx,o,threatens)=>{
  const h=ctx.self, here=h.position;
  if (!o.lanePhase || o.atShop || o.defense || o.epic || h.attackWindupTicks || h.rootedTicks || h.castLockTicksRemaining) return;
  const shots=ctx.sense.activeSkillshots, shot=shots.find(s=>threatens(s,o.side,here,10));
  if (!shot) return;
  const g=shot.geometry, v=g.direction && (shot.velocity.x || shot.velocity.y ? shot.velocity : g.direction);
  const dx=v ? -v.y : here.x-g.center.x, dy=v ? v.x : here.y-g.center.y;
  const len=hypot(dx,dy), step=min(280,h.stats.moveSpeed);
  if (!len) return;
  let safe;
  for (const sign of [1,-1]) {
    const p=point(here.x+sign*step*dx/len,here.y+sign*step*dy/len);
    if (!ctx.nav.isWalkable(p) || !o.safeLanding(p) || shots.some(s=>threatens(s,o.side,p,10)) ||
        o.enemies.some(e=>dist(p,e.position)<min(dist(here,e.position),rng(e)+50))) continue;
    if (!safe || dist(p,o.fountain)<dist(safe,o.fountain)) safe=p;
  }
  if (safe) {
    o.laneDisengage=true;
    return {move:pathTo(safe),intentTag:'躲避技能'};
  }
};

const epic = m => ['voidgrubs','herald','baron','elder_dragon','elemental_dragon'].includes(m.kind);
exports.lane = (ctx,o,outer) => {
  const {self:h,sense,tick}=ctx, here=h.position;
  o.lanePhase = tick<16800 && o.role!=='jungle';
  if (!o.lanePhase) return;
  const lane = o.lane;
  const wave = o.wave;
  const adc=o.role==='support' && ctx.allies.find(a=>a.seatId[1]==='4');
  if (o.directive?.laningPosture==='freeze_near_tower' && o.clash &&
      wave.filter(m=>m.kind==='ranged' && dist(m.position,o.clash)<=800).length>=3) {
    o.freeze=sense.structures.find(t=>t.side===o.side && t.kind==='turret' && t.hp && t.lane===lane &&
      dist(t.position,o.clash)>=950 && dist(t.position,o.clash)<=1250);
  }
  if (o.waveState==='FAST_CRASH' && o.ownWaveCount>=3 && o.ownWaveCount<15 &&
      o.waveAdvantage>0 && o.waveAdvantage<=3 && o.clash && dist(o.clash,o.fountain)<dist(o.clash,o.anchor) &&
      h.hp>=h.maxHp*.62 && h.gold<1300) o.waveState='SLOW_PUSH';
  if (o.ownWaveCount>=15 && o.waveAdvantage>0) o.waveState='FAST_CRASH';
  if (adc) {
    const going=tick<roamUntil;
    if (adc.recallTicksRemaining) recalled=tick+adc.recallTicksRemaining+120;
    o.supportRoamSafe=adc.hp>0 && !o.defense && !o.levelRace &&
      (going || o.waveCrashed || adc.recallTicksRemaining || tick<recalled && dist(adc.position,o.fountain)<=o.shopRadius ||
        sense.structures.some(t=>t.hp && t.id===o.side+'-bot-outer' && dist(t.position,adc.position)<=800)) &&
      !sense.visibleEnemies.some(e=>e.hp && dist(e.position,adc.position)<=(going?1200:1500));
    if (going && !o.supportRoamSafe) roamUntil=tick;
  }
  const pressure = outer && wave.filter(m => dist(m.position,outer)<=1100).length || 0;
  const front = o.front?.lane===lane ? o.front.position : undefined;
  o.waveToCollect = wave.filter(m => dist(m.position,here)<=1350 || front && dist(front,m.position)<=1350 ||
    outer && dist(m.position,outer)<=1100).length>=2;
  const c = ctx.comms.activeContract, req = c?.request;
  const weakest = sense.monsters.reduce((a,m) => m.kind==='voidgrubs' && m.hp>0 &&
    (!a || m.hp<a.hp || m.hp===a.hp && m.id<a.id) ? m : a,undefined);
  const named = req?.targetId && sense.monsters.find(m => m.id===req.targetId && epic(m));
  const boss = named ? (named.kind==='voidgrubs' ? weakest : named) :
    req?.intent==='START_BARON' && weakest || req && sense.monsters.find(m => epic(m) && m.hp>0 &&
      (req.intent==='CONTEST_DRAGON' ? m.kind.endsWith('dragon') : req.intent==='START_BARON' && ['baron','herald'].includes(m.kind)));
  const invited = o.request && c?.status==='LOCKED_CONTRACT' && req.invitedSeats.includes(h.seatId);
  const nearbyGrub = weakest && ['top','mid','support'].includes(o.role) && dist(here,weakest.position)<=1800 &&
    !(o.waveToCollect && weakest.hp>=weakest.maxHp*0.95);
  const help = boss || nearbyGrub && weakest;
  const contested=radius=>help && sense.visibleEnemies.some(e=>e.hp && dist(e.position,help.position)<=radius);
  const earlyWaveLock = o.role!=='support' && (o.waveToCollect || o.waveState==='BOUNCE_IN') &&
    !(help && dist(here,help.position)<=1650 && help.hp<help.maxHp*0.65 && contested(850));
  const inContest=contested(1300);
  const pushed=o.waveCrashed && !o.waveToCollect;
  const prio=o.role==='support' || pushed || invited && !wave.length || help && dist(here,help.position)<=1750 && (inContest || help.hp<help.maxHp*0.85);
  o.pitInvitation = pressure<3 && !earlyWaveLock && prio && help?.hp>0 && (invited || nearbyGrub) &&
    (ctx.allies.some(a => a.seatId[1]==='2' && a.hp>0 && dist(a.position,help.position)<=1800) ||
      nearbyGrub && weakest.hp < weakest.maxHp && contested(700)) ? help.id : undefined;
  o.longGank = req?.intent==='GANK' && o.role==='bot' && (dist(here,req.rallyPos)>1800 ||
    o.clash && dist(o.clash,req.rallyPos)>1800);
  if (adc && !o.supportRoamSafe && req?.intent==='GANK' && dist(req.rallyPos,adc.position)>1800) o.longGank=true;
  if (o.longGank || (boss || ['START_BARON','CONTEST_DRAGON','CONTEST_HERALD'].includes(req?.intent)) && !o.pitInvitation)
    o.request = undefined;
  if (adc?.hp && pressure<3 && wave.length) {
    const front = o.clash || wave[0].position, gap = dist(adc.position,front);
    const closing = (front.x-adc.position.x)*adc.velocity.x+(front.y-adc.position.y)*adc.velocity.y;
    const dAdc = dist(here,adc.position);
    const stranded = gap<=1250 && dAdc>1250 && dist(here,o.fountain)>dist(adc.position,o.fountain)+450 &&
      sense.visibleEnemies.some(e => e.hp>0 && dist(e.position,adc.position)<dAdc && dist(e.position,here)<dAdc);
    o.holdWave = !stranded && (gap<=1250 || gap<=3200 && closing>=0);
    o.yieldLastHit = gap<=1250;
  }
};

function canShoveBlocker(o,m,d,range) {
  return d<=range+200 && dist(m.position,o.front.position)<=850;
}
exports.canShoveBlocker=canShoveBlocker;
function knownHp(m,arrival,fallback,hp=m.hp) {
  if (!m.alliedHits?.length) return fallback;
  for (const hit of m.alliedHits) if (hit.delay<arrival) hp-=hit.damage;
  return arrival<=21 ? hp : min(fallback,hp);
}
function scheduledWindow(m,auto,fallback) {
  const hits=m.alliedHits;
  if (!hits || hits.length<2 || m.hp-hits.reduce((sum,hit)=>sum+hit.damage,0)>auto) return fallback;
  let hp=m.hp;
  for (const hit of hits.slice().sort((a,b)=>a.delay-b.delay)) {
    hp-=hit.damage;
    if (hp<=auto) return hit.delay;
  }
  return fallback;
}
function healthWindow(m,early,late,hp,auto) {
  const twrRate=towerRate(m), minRate=minionRate(m), incoming=twrRate+minRate;
  const hasNext=m.nextHitDamage>0 && Number.isFinite(m.nextHitTicks) && m.nextHitTicks>=0;
  const before=t=>hasNext && m.nextHitTicks<t;
  const elapsed=t=>max(0,t-1-m.nextHitTicks);
  const turretFirst=auto && twrRate>0 && m.nextHitDamage>=towerShot(m);
  function afterHit(t,rate,window) {
    if (!before(t)) return hp;
    const rem=elapsed(window), tower=turretFirst ? floor(rem/${LOL_S16_CONSTANTS.turrets.attackIntervalTicks})*towerShot(m) : twrRate*rem;
    return hp-(m.nextHitDamage+tower+rate*rem);
  }
  const hpHigh=knownHp(m,early,hasNext ? afterHit(early,0,auto ? early : late) : hp-incoming*late,hp);
  const rate=max(0,minRate-(auto && minRate>=5 ? 0 : 0.5));
  const hpLow=knownHp(m,late,hasNext ? afterHit(auto ? late : early,rate,late) : hpHigh,hp);
  // Inside the published hit horizon, the later windup estimate already includes every scheduled hit.
  const focused=minRate>=1.8 || m.alliedHits?.length>=2;
  const hpEst=auto && focused ? (m.alliedHits?.length && late<=21 ? hpLow : hpHigh-(hpHigh-hpLow)*0.8) : hpHigh;
  return {twrRate,minRate,incoming,hasNext,hpHigh,hpLow,hpEst};
}
function autoForecast(h,m,gap,period,windup) {
  const range=h.stats.attackRange, melee=range<${RANGED_ATTACK_MIN_RANGE};
  const estWindup=windup || defaultWindup(period);
  const minWindup=windup || max(1,floor(period*0.16));
  const travel=max(0,ceil((gap-range-27)/max(1,h.stats.moveSpeed/10)));
  const flight=melee ? 0 : max(0,ceil((min(gap,range+27)-27)/aaProjectileSpeed)-1);
  const delayBase=max(1,travel+1,h.attackCooldownTicks || 0)+flight;
  const impactHigh=delayBase+minWindup;
  const impactLow=delayBase+estWindup;
  return {travel,flight,impactHigh,impactLow,...healthWindow(m,impactHigh,impactLow,m.hp,true)};
}
exports.autoForecast=autoForecast;
exports.laneAction = (ctx,o) => {
  const h=ctx.self, here=h.position, sense=ctx.sense, est=ctx.math.estimateDamage, focus=o.focus, holdWave=o.holdWave, foes=o.enemies, lanePhase=o.lanePhase, waveAdv=o.waveAdvantage, aggro=o.minionAggro;
  const gapTo = unit => dist(here,unit.position);
  const windupTicks=h.attackWindupTicks, health=h.hp/h.maxHp, speed=h.stats.moveSpeed/10;
  const matched=o.alliesNear>=o.enemiesNear, support=o.role==='support';
  const bouncing=o.waveState==='BOUNCE_IN', crashing=o.waveState==='FAST_CRASH';
  const lastHitOnly=o.freeze || o.waveState==='SLOW_PUSH';
  const inThreatRange=pad=>foes.some(e=>gapTo(e)<=rng(e)+pad);
  const enemyClose=distance=>foes.some(e=>gapTo(e)<distance);
  const passable=p=>ctx.nav.isWalkable(p) && o.safeLanding(p);
  const firstLeg=p=>ctx.nav.findPath(here,p)[0];
  const advanceAlong=leg=>toward(here,leg,min(speed,dist(here,leg)));
  const nextStep=p=>advanceAlong(firstLeg(p) || p);
  const setFarmTarget=m=>{o.target=m; o.holdForFarm=true;};
  const farmAttack=(m,tag)=>{setFarmTarget(m); return attack(m,tag);};
  if (!h.hp || o.nearFountain || o.defense || o.epic || o.pitInvitation || h.recallTicksRemaining) return;
  if (support && o.supportRoamSafe && !o.request && !o.focus && !o.threatened && lanePhase) {
    const mid=ctx.allies.find(a=>a.seatId[1]==='3' && a.hp);
    const going=ctx.tick<roamUntil;
    if (mid && dist(mid.position,o.fountain)>2000 && gapTo(mid)>(going?850:1400) && (going || ctx.tick>=roamUntil+100)) {
      if (!going) roamUntil=ctx.tick+180;
      return {move:pathTo(dist(here,river)>500 && gapTo(mid)>dist(river,mid.position) ? river : mid.position),intentTag:'游走支援中路'};
    }
    if (going) roamUntil=ctx.tick;
  }
  const trailingBot = o.role==='bot' && ctx.allies.some(a => (a.seatId[1]==='1' || a.seatId[1]==='3') && a.level>=h.level+2 ||
    a.seatId[1]==='5' && a.level>h.level);
  const range=h.stats.attackRange;
  const woundedMelee=range<350 && health<0.72;
  const pursuing=woundedMelee && aggro>=2;
  if (pursuing) pulling=sense.minions.filter(m=>m.hp && m.side!==o.side && m.targetId===h.id).map(m=>m.id);
  if (!woundedMelee) pulling=[];
  const pack=pulling.length ? sense.minions.filter(m=>m.hp && pulling.includes(m.id) &&
    (!m.targetId || m.targetId===h.id)) : [];
  if (!pack.length) pulling=[];
  const breakAggro=pursuing || pack.length>=2;
  const duoLeadAdc=holdWave && !o.request && o.alliesNear>o.enemiesNear && health>=0.55
    ? ctx.allies.find(a=>a.hp>=a.maxHp*0.50 && a.seatId[1]==='4' && gapTo(a)<=1350 &&
        dist(a.position,o.fountain)>2000 && dist(a.position,o.fountain)>dist(here,o.fountain)+450) : undefined;
  const lanePad=holdWave ? (duoLeadAdc ? 55 : 140) : (health<0.45 ? 85 : 55);
  o.farmThreatPad=lanePad;
  // A wave that still targets us remains dangerous one step beyond sight of the siege turret.
  const siegeTurret = o.structure?.kind==='turret' || !o.structure && breakAggro &&
    o.knownTurrets.some(t => t.position.x===o.anchor.x && t.position.y===o.anchor.y && !o.safeCover(t));
  const uncoveredPush = o.siege && siegeTurret && !o.structureCover &&
    !o.baseOpen && (o.wave.some(m => gapTo(m)<=range+180 || breakAggro && m.targetId===h.id) ||
      foes.some(e => gapTo(e)<=rng(e)+lanePad &&
        o.wave.some(m => dist(e.position,m.position)<=rng(e))));
  const inBaseSiege = p => o.baseOpen && !trailingBot && dist(p,o.anchor)<2400;
  const catchUp = !lanePhase && (o.role==='top' || o.role==='mid' || o.role==='bot') &&
    (!(o.siege && !uncoveredPush && (o.structure?.kind!=='turret' || o.structureCover) && dist(here,o.anchor)<1200) ||
      o.wave.some(m=>gapTo(m)<=range+120 && m.hp<=est('AA',m.id)*1.6)) && !inBaseSiege(here) &&
    !o.pushContractTarget &&
    !(o.request && (o.request.intent!=='PUSH_TOWER' || !o.request.targetId && !uncoveredPush) && dist(here,o.request.rallyPos)<1800 &&
      (o.request.intent!=='GANK' || o.request.targetId===focus?.id || o.request.targetId===o.reinforce?.id ||
        !sense.visibleEnemies.some(e => e.hp && e.id===o.request.targetId))) &&
    !foes.some(e => gapTo(e)<range+350 &&
      ctx.allies.some(a => a.hp && dist(a.position,e.position)<a.stats.attackRange+220));
  if (!lanePhase && !catchUp) return;
  const melee=range<${RANGED_ATTACK_MIN_RANGE}, back=o.retreat || o.fountain;
  const execute = focus && (focus.hp<focus.maxHp*(gapTo(focus)<=320 ? 0.36 : 0.30) || focus.hp<=h.stats.attackDamage*3) &&
    gapTo(focus)<=range+220 && matched;
  if (execute) return;
  const safeFromTower = o.safeFarm;
  let wave=o.wave;
  if (o.freeze) {
    const keep=wave.filter(m=>m.kind==='ranged').sort((a,b)=>b.hp-a.hp).slice(0,3);
    wave=wave.filter(m=>!keep.includes(m));
    if (!wave.length) {
      o.holdForFarm=true;
      const stand=toward(o.freeze.position,o.clash,1000);
      return {move:dist(here,stand)>150 && passable(stand) && o.safeFarmPath(stand,80) ? pathTo(stand) : stop(),intentTag:'塔前控线'};
    }
  }
  if (catchUp) {
    // Match the team push when escorting a contested wave against siege/super blockers with a healthy ally.
    if (o.front && gapTo(o.front)<=1250 &&
        o.wave.some(m => heavyMinion(m) && safeFromTower(m) && canShoveBlocker(o,m,gapTo(m),range)) &&
        ctx.allies.some(a => a.hp>a.maxHp*0.35 && dist(a.position,o.front.position)<=1100)) return;
    const canFarm = m => {
      const stand=toward(m.position,back,max(125,range-40));
      return o.safeLanding(stand) && (gapTo(m)<=range+27 || !inBaseSiege(stand));
    };
    const reach=o.farmFirst ? Infinity : o.collectLane ? 5000 : o.split || trailingBot ? 2400 : 1600;
    const same=o.wave.filter(m=>gapTo(m)<=reach && !o.coveredWave?.(m) && canFarm(m));
    if (same.length || o.collectLane || o.laneDuty) wave=same;
    else {
      const available=sense.minions.filter(m=>m.hp && m.side!==o.side && gapTo(m)<=(o.split || trailingBot ? 5200 : 3000) &&
        !o.coveredWave?.(m) && canFarm(m));
      if (ctx.tick>=farmLaneUntil || !available.some(m=>m.lane===farmLane)) {
        const nearest=available.reduce((a,b)=>!a || gapTo(b)<gapTo(a) ? b : a,undefined);
        farmLane=nearest?.lane; farmLaneUntil=ctx.tick+60;
      }
      wave=available.filter(m=>m.lane===farmLane);
    }
  }
  const besideFocus=m=>dist(m.position,focus.position)<=700;
  const crowded = focus && wave.filter(besideFocus).length>=(melee ? 3 : 4) && (melee || ctx.tick<12000 && health<0.78);
  const alliedWave = crowded && sense.minions.filter(m => m.hp && m.side===o.side && besideFocus(m)).length;
  o.avoidTrade = crowded && !(alliedWave>=(melee ? 3 : 4) && health>focus.hp/focus.maxHp+0.20 && matched);
  if (o.avoidTrade) o.focus=undefined;
  function dropAggro() {
    // Once the wave drops us or an enemy closes in after de-aggro, release tracking instead of freezing in place.
    const clear=!pursuing && pack.every(m=>gapTo(m)>550);
    if (clear || !pursuing && enemyClose(500)) { pulling=[]; return; }
    const center=pack.reduce((p,m) => ({x:p.x+m.position.x,y:p.y+m.position.y}),{x:0,y:0});
    const away=pack.length && toward({x:center.x/pack.length,y:center.y/pack.length},here,780);
    const dest=away && dist(away,here)>60 && passable(away) ? away : toward(here,back,420);
    o.laneDisengage = o.hold = true;
    return {move:pathTo(dest),intentTag:'脱离兵线仇恨'};
  }
  if (breakAggro && (health<0.38 || support)) return dropAggro();
  const fragile=health<0.30;
  if (fragile && !support && lanePhase) o.avoidTrade=true;
  if (o.role==='jungle' || (support && !holdWave) || fragile && (!lanePhase || support || health<0.15 ||
      inThreatRange(heroRadius))) return;
  if (fragile) wave=wave.filter(m=>gapTo(m)<=range+27);
  wave=wave.filter(safeFromTower);
  if (!wave.length) return breakAggro ? dropAggro() : undefined;
  const shared=holdWave && h.supportQuestCharges>0 && (h.supportQuestGold || 0)<800 && h.inventory.some(i=>i && (i.itemId==='world_atlas' || i.itemId==='runic_compass')) && !h.attackCooldownTicks && !windupTicks &&
    ctx.allies.some(a => a.hp && a.seatId[1]==='4' && gapTo(a)<=1050) &&
    wave.filter(m => gapTo(m)<=range+27 && (m.kind==='siege' || m.kind==='melee' && (m.hp<=m.maxHp*0.20 || h.supportQuestCharges>=2 || o.levelRace)) &&
      m.hp-est('AA',m.id)<=m.maxHp*(melee ? 0.5 : 0.3)).sort((a,b) => Number(b.kind==='siege')-Number(a.kind==='siege') || a.hp-b.hp)[0];
  if (shared && (!o.threatened || matched && !inThreatRange(45))) {
    return farmAttack(shared,shared.kind==='siege' ? '共享炮车赏金' : '共享近战兵赏金');
  }
  const closer=(a,b)=>gapTo(a)<gapTo(b) ? a : b;
  const nearest=wave.reduce(closer);
  // A distant wave can still lead a laner back into a nearby opponent's range.
  const spacingPad=holdWave ? (duoLeadAdc ? 85 : 165) : (health<0.55 ? 115 : 85);
  // The early spacing call below runs only outside holdWave. A seat's
  // keepSpacing can read this flag before the support check further down.
  let blocked=false;
  const distantWave=gapTo(nearest)>(catchUp ? 4800 : 1500);
  if (distantWave && o.farmFirst && !breakAggro && !o.threatened && !windupTicks) {
    const stand=toward(nearest.position,back,max(45,range-35));
    if (passable(stand)) {
      o.holdForFarm=true;
      return {move:pathTo(stand),intentTag:'接线过河'};
    }
  }
  // A low-health melee laner can step clear of an enemy while the outgoing
  // path to a distant wave still crosses that same enemy's attack range.
  if (distantWave && !catchUp && !holdWave && !breakAggro && health<0.36 && foes.length && !inThreatRange(lanePad)) {
    const leg=firstLeg(nearest.position) || nearest.position;
    if (foes.some(e=>gapTo(e)<=1100 && segmentGap(here,leg,e.position)<rng(e)+spacingPad)) return keepSpacing();
  }
  if (distantWave && (catchUp || !inThreatRange(spacingPad+speed))) return breakAggro ? dropAggro() : undefined;
  const opps=foes.filter(e => dist(e.position,nearest.position)<=1400 || gapTo(e)<=1100);
  const period=max(1,floor(1000/max(1,h.stats.attacksPerThousandTicks)));
  if (windupTicks>0) {
    if (windupTicks>curW) curW=windupTicks;
    if (!measW) { measW=curW; measP=period; }
  } else if (curW) {
    if (measP!==period || curW<measW) { measW=curW; measP=period; }
    curW=0;
  }
  const scaledWindup=measW ? max(1,min(period-1,round(measW*period/(measP || period)))) : 0;
  o.measuredWindup=scaledWindup;
  const estWindup=scaledWindup || defaultWindup(period);
  const ready=h.attackCooldownTicks<=1 && !windupTicks && !(h.castLockTicksRemaining>1) && (h.resourceType!=='ammo' || h.resource>0);
  const manaPool=h.resourceType==='ammo' ? h.mana : (h.resource ?? h.mana);
  const usesMana=!h.resourceType || h.resourceType==='mana' || h.resourceType==='ammo';
  const earlySpend=ctx.tick<14400 && (!usesMana || manaPool>h.maxMana*0.35);
  const pickFarmSpell = s => {
    const st=h.skills[s], sp=ctx.myHeroSpec?.[s];
    const empower=sp?.targeting==='self' && sp.resetsAutoAttack && sp.primitives.find(x=>x.id==='P29');
    const part=empower || sp?.primitives?.find(x => !x.heroesOnly && (x.damage || x.stages) &&
      (['P01','P02','P03','P04','P05','P06','P24'].includes(x.id) || x.id==='P19' && sp.targeting==='point' && !x.followCaster && hasDamage(x.damage)));
    const cost=st?.rank ? (sp?.manaCostByRank?.[st.rank-1] || 0) : 0;
    const selfBlast=sp?.targeting==='self' && sp.primitives.length===1 &&
      (part?.id==='P05' || part?.id==='P04' && !part.range && part.radius>0);
    const ok=h.lolRules && !holdWave && !o.yieldLastHit && part && !sp.passiveOnly && !h.castLockTicksRemaining && sp.targetTeam!=='ally' && (sp.targeting!=='self' || selfBlast || empower && h.attackCooldownTicks>2) &&
      (empower || !sp.primitives.some(x => x.id==='P29')) &&
      !sp.primitives.some(x => x.dashDistance || x.vaultDistance) &&
      !windupTicks && !h.silencedTicks && !h.polymorphedTicks && !h.suppressedTicks &&
      st.rank && !st.charging && !(st.recastUntil>ctx.tick) && !st.cooldownTicks && st.charges!==0 &&
      (cost===0 || h.resourceType==='none' || manaPool-cost>=(usesMana ? h.maxMana*(opps.length ? 0.22 : 0.12) : 0));
    if (!ok) return;
    // These Q hooks replace the catalog projectile with immediate line hits or a three-nail volley.
    const nails=s==='Q' && h.championId==='locke', blade=s==='Q' && h.championId==='qiyana';
    const pulses=sp.primitives.length>1 && sp.primitives.every(p=>p.id===part.id && p.damage) ? sp.primitives.length : 1;
    return {s,st,sp,part,selfBlast,empower,nails,blade,pulses};
  };
  const candidates=['Q','W','E'].map(pickFarmSpell).filter(Boolean);
  let finisher, finishArrival=Infinity, finishAim, doubleFinish, clearSlot, clearAim;
  function impactPosition(m,t) {
    const v=m.velocity, speed=hypot(v.x,v.y);
    if (!speed) return m.position;
    const target=m.targetId && sense.minions.find(u=>u.id===m.targetId);
    if (target) t=min(t,max(0,dist(m.position,target.position)-({melee:110,ranged:550,siege:300,super:170}[m.kind]+27))/speed);
    return point(m.position.x+t*v.x,m.position.y+t*v.y);
  }
  let last, urgency=Infinity, rescue, rescueHp=Infinity, spellTarget, spellScore=-Infinity, clearSpell, clearScore=-Infinity, prep, fastHit, twrPrep, soonest, soonestEta=Infinity, nextWindow=Infinity, soonCount=0, holdAuto=false;
  for (const m of wave) {
    const inc=incRate(m);
    if (inc<=0 && !(m.nextHitDamage>0)) continue;
    const a=est('AA',m.id);
    if (wave.length>1 && inc>0 && m.hp<=a+inc*(period+2)) soonCount++;
    if (inc>0 && m.hp<=a+inc*(period+8) || m.nextHitDamage>0 && m.hp-m.nextHitDamage<=a*1.35) holdAuto=true;
  }
  for (const m of wave) {
    const gap=gapTo(m);
    const auto=est('AA',m.id);
    const shot=towerState.flyingAttacks.find(a=>a.targetId===m.id);
    // A released basic will land before the next attack. Spend that attack or a spell on a different minion.
    if (shot && m.hp<=auto) continue;
    const {travel,twrRate,minRate,incoming,flight,impactHigh,impactLow,hasNext,hpHigh,hpLow,hpEst}=autoForecast(h,shot ? {...m,hp:m.hp-auto} : m,gap,period,scaledWindup);
    const exposed=travel>0 && opps.some(e=>dist(m.position,e.position)<=rng(e)+85);
    const safeAuto=ready && soonCount<2 && !twrRate && (!incoming && !hasNext && m.hp<=auto && (!exposed || !m.targetId) ||
      !exposed && !travel && hasNext && m.nextHitTicks>=impactLow && m.nextHitDamage<m.hp && m.hp-m.nextHitDamage<=auto && !(m.alliedHits?.length>1));
    for (const fSpell of candidates) {
      const {s:fSlot,st:q,sp:skill,part:qp}=fSpell;
      const castDelay=fSpell.blade ? 0 : qp.castDelayTicks || 0;
      const geometry=qp.stages?.[q.stage || 0]?.geometry;
      const reach=fSpell.blade ? (h.stacks?.element ? 850 : 500)+27 : fSpell.empower ? range+27 : fSpell.selfBlast ? qp.radius : skill.castRangeByRank?.[q.rank-1] || qp.range ||
        geometry?.range || (geometry?.radius || 0)+(geometry?.forwardOffset || 0);
      if (!reach || gap>reach+(skill.targeting==='unit' ? 27 : 0)) continue;
      const incomingLethal=hasNext && hpHigh>auto && m.nextHitDamage>=hpHigh && m.nextHitTicks<impactHigh+period;
      const wantSnipe=!safeAuto && (earlySpend && (!ready || twrRate || exposed || auto<70 && incoming>0) ||
        soonCount>=2 || incomingLethal || hpHigh>auto && hasNext && m.nextHitTicks<=impactHigh+period && hpHigh<=auto*1.9 || !ready && h.attackCooldownTicks>=3 || travel>0 && castDelay<8 || hpLow<=0 && m.hp>0 ||
        m.kind==='siege' && opps.length>0 && castDelay<12 ||
        auto<62 && opps.length>0 && minRate>=2 && castDelay<12 && hpHigh<=auto+32 || auto<60 && minRate>=3 && castDelay<8 && hpHigh<=auto+28 || catchUp);
      const circle=qp.id==='P04' || qp.id==='P19', area=circle || qp.id==='P02' && !qp.blockedByMinions;
      const wantClear=!fSpell.empower && !fSpell.selfBlast && (ctx.tick>=14400 || crashing || earlySpend && area && (exposed || !ready) && wave.length>=3) &&
        wave.length>=2 && !bouncing && m.hp>auto*1.5 && castDelay<12;
      if (wantSnipe || wantClear) {
        const mover=skill.primitives.find(p=>p.id==='P27' && p.command.kind==='move');
        const spellOrigin=mover && sense.companions?.find(c=>c.owner===h.seatId && c.kind===mover.companionKind)?.position || here;
        const shotDistance=dist(spellOrigin,m.position), edge=shotDistance-27-(qp.width || 0)/2;
        const arrival=fSpell.nails ? 2 : (fSpell.empower ? 2+estWindup+flight : 1)+castDelay+(qp.detonationTicks || 0)+(qp.projectileSpeed && !fSpell.blade ? floor(max(0,edge)/qp.projectileSpeed) : 0);
        const early=fSpell.selfBlast && qp.detonationTicks===1 ? arrival-1 : arrival;
        const hpAtCast=m.hp-(shot && shot.pendingAttackImpactTick<=ctx.tick+arrival ? auto : 0);
        const {hpHigh:qHigh,hpLow:qLow}=healthWindow(m,early,arrival,hpAtCast,false);
        let qDmg=(fSpell.empower ? auto : 0)+est(fSlot,m.id)/fSpell.pulses*(qp.id==='P05' && gap<qp.innerRadius ? qp.innerDamageBps/10000 : 1);
        if (qLow<=0 || qDmg<=0) continue;
        let aim=circle ? impactPosition(m,arrival) : m.position, paired=false;
        if (circle && !fSpell.selfBlast) {
          const radius=qp.radius+27;
          if (qHigh<=qDmg && soonCount>=2) {
            const twin=wave.find(n=>{
              if (n===m || dist(aim,impactPosition(n,arrival))>=radius*2-4) return false;
              const hp=knownHp(n,arrival,n.hp-incRate(n)*(arrival-1));
              return hp>0 && hp<=qDmg;
            });
            if (twin) {
              const pos=impactPosition(twin,arrival), center=point((aim.x+pos.x)/2,(aim.y+pos.y)/2);
              if (dist(here,center)<=reach) { aim=center; paired=true; }
            }
          }
          if (h.championId==='karthus' && fSlot==='Q' && !paired && qHigh>qDmg && qHigh<=2*qDmg &&
              !sense.minions.some(n=>n!==m && n.side!==o.side && dist(impactPosition(n,arrival),aim)<=radius) &&
              !opps.some(e=>dist(e.position,aim)<=qp.radius+43) &&
              !sense.monsters.some(n=>n.hp && dist(n.position,aim)<=qp.radius+100) &&
              !sense.companions?.some(n=>n.side!==o.side && dist(n.position,aim)<=qp.radius+100) &&
              !sense.wards.some(n=>n.side!==o.side && dist(n.position,aim)<=qp.radius+36)) qDmg*=2;
        }
        if (dist(here,aim)>reach+(skill.targeting==='unit' ? 27 : 0)) continue;
        const heroBlocked=qp.id==='P01' && opps.some(e=>dist(spellOrigin,e.position)+35<shotDistance &&
          segmentGap(spellOrigin,m.position,e.position)<=(qp.width || 60)/2+heroRadius) ||
          skill.targeting==='unit' && opps.some(e=>gapTo(e)<=320 && gapTo(e)+45<gap &&
            e.observedCasts?.some(c=>ctx.tick-c.tick<=30));
        const unblocked=!heroBlocked && (!qp.blockedByMinions || gap<=32+qp.width/2 ||
          !ctx.math.isBlockedByMinion(spellOrigin,toward(spellOrigin,m.position,max(0,edge-6)),qp.width));
        let lethal=qHigh<=qDmg, impact=arrival;
        const count=fSpell.nails ? 3 : min(4,qp.pulseIntervalTicks ? ceil(qp.durationTicks/qp.pulseIntervalTicks) : fSpell.pulses);
        for (let i=1; !lethal && i<count && !m.velocity.x && !m.velocity.y; i++) {
          impact+=fSpell.nails ? 3 : qp.pulseIntervalTicks || skill.primitives[i].castDelayTicks;
          const hp=knownHp(m,impact,hpAtCast-incoming*(impact-1))-qDmg*i;
          if (hp<=0) break;
          lethal=hp<=qDmg;
        }
        if (wantSnipe && lethal && unblocked) {
          const s=(heavyMinion(m) ? 10000 : 0)+(paired ? 900 : 0)+(hpHigh>auto || travel>0 ? 400 : 0)-qHigh-impact;
          if (spellTarget===m ? paired && !doubleFinish || paired===doubleFinish && impact<finishArrival : s>spellScore) {
            spellTarget=m; spellScore=s; finisher=fSpell; finishArrival=impact; finishAim=aim; doubleFinish=paired;
          }
        } else if (wantClear && unblocked && (lethal || m.hp-qDmg*count>max(18,incoming*(period+6)))) {
          const cluster=wave.filter(n => dist(n.position,aim)<=(qp.radius || 225)+27).length;
          if (qDmg*count*(area ? cluster : 1)<auto*0.75) continue;
          const s=cluster*1000+(heavyMinion(m) ? 500 : 0)+m.hp*0.1;
          if (s>clearScore) { clearSpell=m; clearScore=s; clearSlot=fSlot; clearAim=aim; }
        }
      }
    }
    if (hpLow<=0) {
      // Keep an in-range executable minion eligible as a fallback if it survives until hit resolution.
      if (!travel && m.hp<=auto && (!hasNext || m.nextHitTicks>=max(2,estWindup+flight-2) || m.hp>m.nextHitDamage) && m.hp<rescueHp) {
        rescue=m; rescueHp=m.hp;
      }
      continue;
    }
    if (hpEst<=auto) {
      const score=(ready && travel ? period : 0)+travel+min(hpHigh,hpEst)/max(1,incoming)-(m.kind==='siege' ? period : 0);
      if (score<urgency) { last=m; urgency=score; }
    } else {
      const effRate=incoming>0 ? max(0.5,incoming-(hasNext ? 0.5 : 0)) : 0;
      const eta=hasNext && m.hp-m.nextHitDamage<=auto ? m.nextHitTicks :
        scheduledWindow(m,auto,effRate>0 ? impactHigh+(hpEst-auto)/effRate : 999+m.hp/100);
      if (effRate>0 || hasNext) nextWindow=min(nextWindow,max(0,eta-impactHigh));
      if (eta<soonestEta) { soonest=m; soonestEta=eta; }
      if (!travel && twrRate>0 && hasNext && m.nextHitDamage>=towerShot(m) &&
          m.hp>m.nextHitDamage+auto && m.hp<=m.nextHitDamage+2*auto &&
          impactLow+period<=m.nextHitTicks+${LOL_S16_CONSTANTS.turrets.attackIntervalTicks} && !twrPrep) twrPrep=m;
      if (!travel && hpHigh>2.6*auto+incoming*(period+8) && (!prep || hpHigh>prep.hp)) prep=m;
      if ((catchUp || !holdWave && (o.levelRace || crashing)) && !travel && hpHigh>auto+max(15,incoming*(period+4)) && (!fastHit || heavyMinion(m) && !heavyMinion(fastHit) || hpHigh>fastHit.hp)) fastHit=m;
    }
  }
  if (empTarget) {
    const pick=wave.find(m=>m.id===empTarget.id);
    if (!pick || ctx.tick>empTarget.until) empTarget=undefined;
    else if (ready && gapTo(pick)<=range+27) last=pick;
  }
  function farmSpell(target,slot,selfCast,aim) {
    setFarmTarget(target);
    const cast=selfCast ? {slot} : {slot,targetUnitId:target.id,targetPos:aim};
    return {move:stop(),cast,intentTag:'技能补刀'};
  }
  function castFinisher() {
    if (finisher.empower) empTarget={id:spellTarget.id,until:ctx.tick+4};
    return farmSpell(spellTarget,finisher.s,finisher.selfBlast || finisher.empower,finishAim);
  }
  if (!last && rescue) last=rescue;
  const canLh=last && !o.yieldLastHit && gapTo(last)<=range+27 && ready;
  const imm=!support && !o.yieldLastHit && (last || soonest && soonestEta<=period+estWindup+12);
  if (imm) o.holdForFarm=true;
  o.finishBeforeRetreat=!support && health>=0.38 && (canLh || soonestEta<=10 ||
    windupTicks && wave.some(m=>m.id===towerState.pendingAa));
  if (breakAggro && !o.finishBeforeRetreat) return dropAggro();
  const fm=last || soonest || nearest;
  const frontTanks=o.front && dist(o.front.position,fm.position)<=520;
  const kiteWave=!last && !o.finishBeforeRetreat && !frontTanks && (melee ? aggro>=3 && health<0.78 : aggro>=2);
  const sr=max(125,range-40);
  const closeStand=toward(fm.position,back,min(sr,305));
  const duoPressure=o.role==='bot' && opps.length>=2;
  const safeClose=!duoPressure && frontTanks && aggro===0 && health>=0.52 && !opps.some(e => dist(closeStand,e.position)<rng(e)+55);
  const rangedGap=kiteWave ? max(480,range+160) : (aggro>0 || !frontTanks) ? max(125,range-20) : (!opps.length || safeClose) ? min(sr,opps.length ? 305 : 340) : sr;
  const standGap=melee ? (kiteWave ? 260 : max(40,range-25)) : rangedGap;
  let stand=toward(fm.position,back,standGap);
  if (duoLeadAdc && dist(duoLeadAdc.position,o.fountain)>dist(stand,o.fountain)+120) {
    const buddyStand=toward(duoLeadAdc.position,back,95);
    if (passable(buddyStand)) stand=buddyStand;
  }
  if (!last && !holdWave && nextWindow>26 && health<0.46 && opps.length>0) {
    const poker=opps.find(e => dist(stand,e.position)<rng(e)+40);
    if (poker) {
      const pull=toward(poker.position,back,max(dist(poker.position,stand),rng(poker)+55));
      const tether=dist(pull,fm.position)<=range+150 ? pull : toward(fm.position,back,min(range+140,standGap+120));
      if (passable(tether)) stand=tether;
    }
  }
  if (o.tower && !o.cover && dist(stand,o.tower.position)<912) {
    const rim=toward(o.tower.position,fm.position,914);
    if (dist(rim,fm.position)<=range+24 && ctx.nav.isWalkable(rim) && o.threatTurrets.every(t => dist(rim,t.position)>902)) stand=rim;
  }
  const walkTicks=ceil(max(0,gapTo(fm)-range-20)/max(1,speed));
  const due=!holdWave && health>=0.38 && (last || soonestEta<=walkTicks+estWindup+5);
  const singlePoke=due && frontTanks && health>=0.52 &&
    opps.filter(e=>min(gapTo(e),dist(stand,e.position))<=rng(e)+heroRadius).length<=1;
  const enterWave=due && (melee || singlePoke);
  const rangeThreat=e => rng(e)>=range+(melee ? 135 : (health<0.46 ? 65 : 150));

  const atThreatEdge=e => gapTo(e)<rng(e)+lanePad+speed+1;
  let approachAllies=o.alliesNear;
  if (opps.some(atThreatEdge) && ctx.allies.some(a=>a.hp && gapTo(a)<=1350 && gapTo(a)>=1350-speed-1)) {
    const next=nextStep(stand);
    approachAllies=min(approachAllies,1+ctx.allies.filter(a=>a.hp && dist(next,a.position)<=1350).length);
  }
  const bullied=o.avoidTrade && !canLh && !enterWave && (melee && (health<0.62 || opps.some(e=>e.hp/e.maxHp>health+0.15)) || health<0.45);
  const threats=opps.filter(e => duoPressure && !canLh && !enterWave && (rng(e)>=range || health<0.68) ||
    bullied && gapTo(e)<=rng(e)+(melee ? 160 : 120) || (holdWave ? opps.length>=2 || !duoLeadAdc && rng(e)>range :
    health<0.36 || o.enemiesNear>approachAllies && !(enterWave && singlePoke) || (!enterWave && o.enemiesNear>=approachAllies && rangeThreat(e) && (health<0.52 || !last && nextWindow>28))));
  // A wave-holding support yields the approach until it clears the same opponent's attack perimeter.
  const watched=holdWave && opps.find(e=>e.id===supportThreat);
  blocked=watched && !canLh && !o.spikeLead &&
    segmentGap(here,stand,watched.position)<rng(watched)+spacingPad+2*speed;
  if (!blocked) supportThreat=undefined;
  else if (!threats.includes(watched)) threats.push(watched);
  const unsafe=(p,pad=lanePad) => threats.some(e => dist(p,e.position)<rng(e)+pad);
  function badStep(p) {
    if (!threats.some(e=>gapTo(e)<=rng(e)+lanePad+speed+1)) return false;
    const leg=firstLeg(p);
    return leg && unsafe(advanceAlong(leg));
  }
  function keepSpacing(move=stop(),intentTag='保持补刀距离') {
    o.laneDisengage=o.hold=true;
    return {move,intentTag};
  }
  const quickLh=!holdWave && (
    canLh && health>=(matched ? 0.34 : 0.42) &&
      (!unsafe(here,matched ? -25 : 10) || frontTanks && health>=0.52 &&
        opps.filter(e=>gapTo(e)<=rng(e)+heroRadius).length<=1) ||
    last && gapTo(last)<=range+27+4*speed && (ready || h.attackCooldownTicks<=4) &&
      health>=0.42 && matched &&
      !unsafe(stand,melee ? 0 : 15)
  );
  if (!quickLh && (blocked || unsafe(here) || !canLh && unsafe(stand))) {
    if (!holdWave && !unsafe(here) && spellTarget && !enemyClose(360) && o.safeLanding(here)) {
      return castFinisher();
    }
    // Leave overlapping attack ranges on the allied side without walking through either opponent.
    let spacing;
    const nearestFoe=threats.reduce(closer);
    if (holdWave) supportThreat=nearestFoe.id;
    const away=toward(nearestFoe.position,here,gapTo(nearestFoe)+900);
    const exposed=unsafe(here);
    const insideTower=exposed && !o.safeLanding(here);
    function spPt(origin,dx,dy) {
      const length=hypot(dx,dy);
      if (!length) return;
      let step=0;
      for (const e of threats) step=max(step,exitDistance(origin,e.position,dx,dy,rng(e)+spacingPad,length));
      // A short retreat can clear the champion but still fail the tower landing check on every ray.
      if (origin===here && insideTower) {
        for (const t of o.knownTurrets) if (gapTo(t)<=850) step=max(step,exitDistance(here,t.position,dx,dy,922,length));
      }
      const p=point(origin.x+dx*step/length,origin.y+dy*step/length);
      if (unsafe(p) || !passable(p)) return;
      const leg=firstLeg(p) || p;
      if (threats.every(e => segmentGap(here,leg,e.position)>=min(gapTo(e),rng(e)+lanePad)-2)) return p;
    }
    const cutOffPartner=(o.role==='bot' || o.role==='support') && ctx.allies.some(a=>a.hp>0 &&
      (a.seatId[1]==='4' || a.seatId[1]==='5') && dist(a.position,o.fountain)>2000 &&
      dist(here,a.position)>950 && dist(here,a.position)<=3200 &&
      dist(here,o.fountain)>dist(a.position,o.fountain)+450 &&
      opps.some(e=>dist(e.position,a.position)<dist(here,a.position) && gapTo(e)<dist(here,a.position)));
    for (const anchor of exposed && !cutOffPartner ? [back,o.fountain,away] : [back,o.fountain]) {
      spacing=spPt(stand,anchor.x-stand.x,anchor.y-stand.y);
      if (spacing) break;
    }
    if (!spacing && (exposed || cutOffPartner)) {
      const bearing=Math.atan2(here.y-nearestFoe.position.y,here.x-nearestFoe.position.x);
      let bestHome=Infinity;
      for (const turn of [0,60,-60,90,-90,120,-120,150,-150,180]) {
        const a=bearing+turn*Math.PI/180;
        const cand=spPt(here,Math.cos(a),Math.sin(a));
        if (cand) {
          if (!cutOffPartner) { spacing=cand; break; }
          const dHome=dist(cand,back);
          if (dHome<bestHome) { bestHome=dHome; spacing=cand; }
        }
      }
      if (!spacing && exposed) spacing=spPt(stand,away.x-stand.x,away.y-stand.y);
    }
    // A safe support should not mirror every single step of a moving threat.
    // A teammate already occupying the safe destination prevents further approach.
    const settled=holdWave ? (spacing && dist(here,spacing)<=60 && ctx.allies.some(a=>a.hp && dist(a.position,spacing)<60) ? 60 : max(2,speed+1)) : 2;
    return keepSpacing(spacing && (exposed || cutOffPartner || dist(here,spacing)>settled) ? pathTo(spacing) : stop(),holdWave ? '控线安全距离' : '保持补刀距离');
  }
  if (distantWave && !holdWave) {
    if (badStep(nearest.position)) return keepSpacing();
    return;
  }
  const pairedFinish=canLh && spellTarget && (doubleFinish || spellTarget.id!==last.id &&
    (finisher.part.castDelayTicks || 0)+(finisher.part.detonationTicks || 0)<=3 &&
    (last.nextHitTicks>estWindup+3 || incRate(last)===0));
  if (canLh && !pairedFinish) {
    return farmAttack(last,'补刀');
  }
  if (spellTarget && (pairedFinish || !enemyClose((melee ? 175 : 300))) && o.safeLanding(here)) {
    return castFinisher();
  }
  // A wave-holding support should not start a solo gank step that immediately triggers wave spacing.
  if (holdWave && o.request?.intent==='GANK' && focus && focus.id===o.request.targetId &&
      gapTo(focus)>range+43 && !ctx.allies.some(a=>a.hp && dist(a.position,focus.position)<=a.stats.attackRange+43)) {

    if (badStep(focus.position)) return keepSpacing(stop(),'控线安全距离');
  }
  if (!imm && (support || o.role==='bot') && ready && focus && !o.avoidTrade &&
      health>=0.66 && gapTo(focus)<=range+27 && matched && aggro<2 &&
      ctx.allies.some(a => a.hp>a.maxHp*0.5 && a.seatId[1]===(support ? '4' : '5') && dist(a.position,focus.position)<=a.stats.attackRange+120) &&
      (o.spikeLead || waveAdv>=1 || focus.observedCasts.some(c=>c.slot==='AA'))) {
    o.target=focus;
    return attack(focus,'下路换血');
  }
  // Use the same boundary for disengaging and stepping back toward the wave.
  const closeRetreat=e=>melee ? (o.avoidTrade ? max(220,rng(e)+65) : 175) : 260;
  const avoidRetreat=!melee || !imm || health<0.45;
  const closeEnemy=opps.some(e=>gapTo(e)<closeRetreat(e));
  if (avoidRetreat && closeEnemy || o.enemiesNear>o.alliesNear && !(enterWave && singlePoke) && (!catchUp || !o.safeFarmPath(stand,lanePad))) {
    if (imm) return keepSpacing(pathTo(toward(here,back,min(160,dist(here,back)))));
    // The fallback push would re-enter the same threat on its very first step.
    if (melee && o.avoidTrade && !quickLh && badStep(nearest.position)) return keepSpacing();
    return;
  }
  if (!catchUp && o.request && !imm) return;
  if (!imm && !catchUp && !last && nextWindow>period+20 && !clearSpell && !fastHit && (crashing || o.structureCover && dist(here,o.anchor)<1100)) return;
  if (!imm && !last && !holdWave && !catchUp && !o.waveToCollect) return;
  if (!last && !lastHitOnly && clearSpell && !holdWave && !bouncing && nextWindow>period+4 &&
      !enemyClose(460) && o.safeLanding(here)) {
    return farmSpell(clearSpell,clearSlot,false,clearAim);
  }
  if (!last && ready && !lastHitOnly) {
    let target;
    if (!holdAuto && fastHit && nextWindow>period+8 &&
        !opps.some(e=>gapTo(e)<=(melee ? 185 : 380) && gapTo(e)+45<gapTo(fastHit))) target=fastHit;
    else if (!holdWave) {
      if (twrPrep && (soonest===twrPrep || nextWindow>period+2)) target=twrPrep;
      else if (!holdAuto && prep && !bouncing && nextWindow>period+16 && (waveAdv || 0)<2 &&
        (!focus || gapTo(focus)>range+160) && opps.length) target=prep;
    }
    if (target) return farmAttack(target,'等待补刀');
  }
  if (catchUp && !kiteWave && !o.obj && o.farmSiegeStand && gapTo(nearest)>range+27 &&
      dist(here,o.farmSiegeStand)<dist(here,stand)) {
    if (gapTo(o.structure)<=range+100) return;
    return {move:pathTo(o.farmSiegeStand),intentTag:'集中拆建筑'};
  }
  if (catchUp && !kiteWave && !o.epic && o.obj?.hp>0 && gapTo(nearest)>range+27 &&
      gapTo(o.obj)<dist(here,stand)) return;
  if (!passable(stand)) return imm ? keepSpacing() : undefined;
  const blockedSupportStand=holdWave && !last && dist(here,stand)<=60 && ctx.allies.some(a => a.hp && dist(a.position,stand)<60);
  const crossesRetreat=avoidRetreat &&
    opps.some(e => gapTo(e)<=closeRetreat(e)+speed+1 && segmentGap(here,stand,e.position)<closeRetreat(e));
  // A step can turn an even lane into a local disadvantage well before
  // reaching auto range. Check the same farm position used by spacing.
  const risksStand=e=>!canLh && !(enterWave && singlePoke) && dist(stand,e.position)<rng(e)+lanePad;
  const checkNumbers=o.enemiesNear<=o.alliesNear && opps.some(e=>atThreatEdge(e) || risksStand(e)) &&
    foes.some(e => gapTo(e)>1350 && gapTo(e)<=1350+speed+1);
  let unsafeFarmStep=false;
  if (!quickLh && (threats.some(atThreatEdge) || checkNumbers)) {
    const next=nextStep(stand);
    unsafeFarmStep=threats.some(e => segmentGap(here,next,e.position)<rng(e)+lanePad);
    if (!unsafeFarmStep && checkNumbers) {
      const enemies=foes.filter(e => dist(next,e.position)<=1350).length;
      const allies=1+ctx.allies.filter(a => a.hp && dist(next,a.position)<=1350).length;
      unsafeFarmStep=enemies>allies && opps.some(e => dist(next,e.position)<rng(e)+lanePad || risksStand(e));
    }
  }
  const stopTol=last ? (melee ? 18 : 25) : (melee ? 24 : 50);
  // A slow push can stop indefinitely with every minion attacking the farmer
  // and no last hit coming. Release that wait after actual damage.
  if (!support && !holdWave && lastHitOnly && !imm && !o.finishBeforeRetreat && !windupTicks &&
      aggro>=2 && !frontTanks && nextWindow>period && !enemyClose(800) && o.waitingUnderFire?.(ctx)) {
    const dest=dist(here,back)>90 ? back : o.fountain;
    o.laneDisengage=o.hold=true;
    return {move:pathTo(dest),intentTag:'脱离兵线仇恨'};
  }
  o.holdForFarm=true;
  return {move:!unsafeFarmStep && !crossesRetreat && !blockedSupportStand && !windupTicks && dist(here,stand)>stopTol ? pathTo(stand) : stop(),
    intentTag:holdWave ? '为射手控线' : '等待补刀'};
};

exports.comboWindows = (ctx, roster) => {
  const { self, allies, sense, playbook, tactics, tick } = ctx;
  const side = self.seatId[0], living = allies.filter(a => a.hp > 0 && a.seatId[0] === side && a.seatId !== self.seatId);
  const enemies = sense.visibleEnemies.filter(e => e.hp > 0);
  const deployed = (sense.companions || []).filter(c => (c.side === 'blue' ? 'B' : 'R') === side && (c.expiresTick === undefined || c.expiresTick > tick));
  const vanguardAllies = [], tradingCarries = [], globalSupportAllies = [];
  for (const a of living) {
    const spec = tactics?.heroSpec?.(a.championId) || roster?.[a.seatId], dir = playbook?.seatDirectives?.[a.seatId];
    const isPrimary = a.seatId === playbook?.primaryEngageSeat || dir?.comboRole === 'primary_engage';
    const range = a.stats.attackRange, melee = range <= 250;
    const hasOnHit = spec?.kit && (['Q','W','E','R'].some(s => spec.kit[s].primitives.some(p => (p.id === 'P18' || p.id === 'P29') && p.onHitDamage)) ||
      spec.kit.passive?.effect?.kind === 'damage' && ['on_attack','on_hit'].includes(spec.kit.passive.trigger));
    const carry = spec ? ['Marksman','Mage'].includes(spec.class) || (['Fighter','Assassin'].includes(spec.class) && (spec.powerSpike === 'late' || hasOnHit)) : !melee;
    const isProtected = carry && (a.seatId === playbook?.protectedCarrySeat || dir?.comboRole === 'cleanup_carry');
    const nearby = r => enemies.filter(e => dist(e.position, a.position) <= r).length;
    const gap = dist(self.position, a.position), row = { allyId: a.id, seatId: a.seatId, position: a.position, nearbyEnemies: nearby(420) };
    if (gap <= 1250 && (row.nearbyEnemies || a.dashing || isPrimary && nearby(680)))
      vanguardAllies.push({ ...row, hasFriendlyOrb: deployed.some(c => c.kind === 'orb' && c.attachedTo === a.id), ...(isPrimary && { isPrimaryEngage: true }) });
    if (gap <= 1000 && carry && (nearby(range + 160) || isProtected && nearby(range + 280)))
      tradingCarries.push({ ...row, nearbyEnemies: nearby(range + 160), ...(isProtected && { isProtectedCarry: true }) });
    if (gap <= 16000 && (a.hp * 100 < a.maxHp * 55 && nearby(500) || (melee || isPrimary) && nearby(400) >= 2))
      globalSupportAllies.push({ ...row, nearbyEnemies: nearby(500) });
  }
  vanguardAllies.sort((a,b) => Number(!!b.isPrimaryEngage) - Number(!!a.isPrimaryEngage) || b.nearbyEnemies - a.nearbyEnemies);
  tradingCarries.sort((a,b) => Number(!!b.isProtectedCarry) - Number(!!a.isProtectedCarry) || b.nearbyEnemies - a.nearbyEnemies);
  const c = ctx.comms.activeContract, focused = c?.status === 'LOCKED_CONTRACT' ? (c.request.kind === 'PROPOSE' ? c.request.targetId : c.request.threatId) : undefined;
  const crossMapTargets = [], chainCcTargets = [];
  for (const e of enemies) {
    const ccLockTicks = tactics?.ccLockTicks?.(e.id) ?? max(e.stunnedTicks || 0, e.rootedTicks || 0, e.suppressedTicks || 0, e.airborneTicks || 0, e.charmedTicks || 0, e.tauntedTicks || 0, e.polymorphedTicks || 0);
    const engagedAllies = living.filter(a => dist(a.position, e.position) <= 550).length;
    const row = { enemyId: e.id, seatId: e.seatId, position: e.position, distance: Math.round(dist(self.position, e.position)), ccLockTicks, engagedAllies };
    if (row.distance >= 1650 && row.distance <= 16000 && (focused === e.id || engagedAllies > 0)) crossMapTargets.push(row);
    if (ccLockTicks >= 6 && !e.stasisTicks || tactics?.alliedMarksOn?.(e.id)?.some(m => m.remainingStacks > 0)) chainCcTargets.push(row);
  }
  const lamp = deployed.find(l => l.kind === 'lantern' && dist(self.position, l.position) <= 450 && living.some(a => a.seatId === l.owner));
  const owner = lamp && living.find(a => a.seatId === lamp.owner);
  const lanternEscape = owner ? { lanternId: lamp.id, position: lamp.position, ownerSeat: owner.seatId, distanceToSelf: Math.round(dist(self.position, lamp.position)), pullTargetPos: owner.position } : null;
  return { vanguardAllies, tradingCarries, globalSupportAllies, crossMapTargets, chainCcTargets, lanternEscape };
};
`;

export const towerSafety = compactStrategySource(rawTowerSafety);
export const laneSafety = compactStrategySource(rawLaneSafety);
