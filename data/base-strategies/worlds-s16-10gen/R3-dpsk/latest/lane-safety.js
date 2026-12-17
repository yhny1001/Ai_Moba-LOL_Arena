const dist = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const point = (x,y) => ({x:Math.round(Math.max(0,Math.min(16000,x))),y:Math.round(Math.max(0,Math.min(16000,y)))});
function toward(a,b,length) {
  const gap = dist(a,b) || 1;
  return point(a.x+(b.x-a.x)*length/gap,a.y+(b.y-a.y)*length/gap);
}
function segmentGap(a,b,c) {
  const dx = b.x-a.x, dy = b.y-a.y;
  const k = Math.max(0,Math.min(1,((c.x-a.x)*dx+(c.y-a.y)*dy)/(dx*dx+dy*dy || 1)));
  return Math.hypot(a.x+k*dx-c.x,a.y+k*dy-c.y);
}
exports.publicTurrets = sites => Object.entries(sites)
  .filter(([id]) => /-(outer|inner|inhibitor|gate-[12])$/.test(id))
  .map(([id,position]) => ({id,position}));
const minionShotBps = {"meleeBps":4500,"rangedBps":7000,"siegeBps":1400,"superBps":500};
const normId = id => typeof id==='string' ? id.trim() : undefined;
const hasDamage = spec => spec && Object.entries(spec).some(([key,v]) =>
  key!=='critScaleBps' && (typeof v==='number' ? v!==0 : Array.isArray(v) && v.some(n => n!==0)));
const heroRadius=43, maxAttackTargetRadius=100, meleeReleaseTolerance=80, aaProjectileSpeed=105;
const homingP01=new Set(["annie","katarina","malphite","veigar"]);
let exitPoint, pendingAttackTargetId, fishbonesSwitchUntil=0;
let flyingAttacks=[];
exports.reset = () => { exitPoint = pendingAttackTargetId = undefined; fishbonesSwitchUntil = 0; flyingAttacks=[]; };

function radialExit(ctx,order,near) {
  const here = ctx.self.position, towers = order.knownTurrets;
  let x = 0, y = 0;
  for (const t of near) {
    const d = dist(here,t.position) || 1;
    x += (here.x-t.position.x)/d; y += (here.y-t.position.y)/d;
  }
  // At the midpoint of the nexus turrets the two normals cancel. Both perpendiculars lead out.
  let angle = Math.atan2(y,x);
  if (Math.hypot(x,y) < 0.02) angle = near.length > 1
    ? Math.atan2(near[1].position.y-near[0].position.y,near[1].position.x-near[0].position.x)+Math.PI/2
    : Math.atan2(order.fountain.y-here.y,order.fountain.x-here.x);
  let alternative, best = -Infinity;
  for (const turn of [0,1,-1,2,-2,3,-3,4,-4,5,-5,6,-6,7,-7,8]) {
    const a = angle + turn*Math.PI/8, dx = Math.cos(a), dy = Math.sin(a);
    let length = 40;
    for (const t of near) {
      const ox = here.x-t.position.x, oy = here.y-t.position.y, along = dx*ox+dy*oy;
      const disc = 922**2-ox*ox-oy*oy+along*along;
      if (disc >= 0) length = Math.max(length,Math.sqrt(disc)-along);
    }
    const p = point(here.x+dx*length,here.y+dy*length);
    if (towers.some(t => dist(p,t.position)<900) || !ctx.nav.isWalkable(p)) continue;
    const route = ctx.nav.findPath(here,p);
    if (!route.length) continue;
    let margin = 0, prev = here;
    for (const waypoint of route) {
      for (const t of towers) margin = Math.min(margin,segmentGap(prev,waypoint,t.position)-Math.min(900,dist(here,t.position)));
      prev = waypoint;
    }
    if (margin >= -2) return p;
    if (margin > best) { best = margin; alternative = p; }
  }
  return alternative;
}

exports.towers = (ctx,order,visible,sites,destroyed,foe) => {
  const h = ctx.self, here = h.position, cover = new Map();
  const known = visible.concat(sites.filter(t => t.id.startsWith(foe+'-') && !destroyed.has(t.id) && !visible.some(v => v.id===t.id)));
  function safeCover(t) {
    if (!t) return false;
    if (cover.has(t.id)) return cover.get(t.id);
    let last, count = 0;
    for (const m of ctx.sense.minions) if (m.side===order.side && m.hp>0 && dist(m.position,t.position)<=800) {
      last = m;
      if (++count===2) break;
    }
    let safe = count >= 2;
    if (count===1) {
      const exitTicks = Math.ceil(Math.max(0,840-dist(here,t.position))/Math.max(12,h.stats.moveSpeed/10))+8;
      const rate=last.incomingTowerDamagePerTick || 0;
      // Between targets the next shot is already a risk even though the minion forecast is still zero.
      const nextShot=rate ? rate*20 : !t.aggroTargetId || t.aggroTargetId===last.id ?
        Math.round(last.maxHp*minionShotBps[last.kind+'Bps']/10000) : 0;
      const incoming=Math.ceil(exitTicks/20)*nextShot+(last.incomingMinionDamagePerTick || 0)*exitTicks;
      safe=last.hp>incoming && !(rate>0 && last.hp<=last.maxHp*0.28);
    }
    cover.set(t.id,safe);
    return safe;
  }
  order.turrets = visible;
  order.knownTurrets = known;
  order.safeCover = safeCover;
  const close = visible.filter(t => dist(here,t.position)<=1500).sort((a,b) => dist(here,a.position)-dist(here,b.position));
  order.aggroTurrets = visible.filter(t => t.aggroTargetId===h.id);
  order.threatTurrets = close.filter(t => dist(here,t.position)<=980 && !safeCover(t));
  order.tower = order.aggroTurrets[0] || order.threatTurrets[0] || close[0];
  order.cover = safeCover(order.tower);
  order.structureCover = order.structure?.kind==='turret' && safeCover(order.structure);
  const inside = known.filter(t => dist(here,t.position)<=820);
  order.protectedFoe = e => !order.dive && inside.some(t => dist(t.position,e.position)<=870);
  order.canDive = pos => known.every(t => dist(t.position,pos)>850 || t.aggroTargetId!==h.id && safeCover(t));
  order.safeLanding = p => known.every(t => dist(p,t.position)>850 || order.dive && t.aggroTargetId!==h.id && safeCover(t));
  function permittedSiege(t) {
    if (order.dive && safeCover(t)) return true;
    const s = order.structure;
    if (!s || s.id!==t.id || h.hp<=h.maxHp*0.58 || order.alliesNear<Math.max(2,order.enemiesNear)) return false;
    return order.baseOpen && s.tier==='nexus' && (s.hp<s.maxHp*0.28 || order.convert && order.alliesNear>=3) &&
      order.defense?.targetId!==order.side+'-nexus' || order.siege && safeCover(s) && h.hp>h.maxHp*0.66;
  }
  order.escapeTower = fallback => {
    const locked = order.aggroTurrets.length>0;
    const threats = order.threatTurrets.filter(t => !permittedSiege(t));
    if (!locked && !threats.some(t => dist(here,t.position)<=(exitPoint ? 900 : fallback ? 880 : 860))) {
      exitPoint = undefined; return;
    }
    const near = known.filter(t => dist(here,t.position)<=980);
    if (!exitPoint || near.some(t => dist(exitPoint,t.position)<900 || segmentGap(here,exitPoint,t.position)<Math.min(900,dist(here,t.position))-3))
      exitPoint = radialExit(ctx,order,near);
    if (!exitPoint) return;
    order.towerEscape = order.hold = true;
    return {move:{mode:'path_to',target:exitPoint},intentTag:'脱离防御塔'};
  };
  order.guardCasts = action => {
    const protectedEnemies = inside.length && !order.dive ? ctx.sense.visibleEnemies.filter(e => e.hp && order.protectedFoe(e)) : [];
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
      if (unit) return protectedEnemies.some(e => dist(unit.position,e.position)<=radius+heroRadius);
      // A soldier can reveal a siege summon's ID without exposing its position.
      const itemRange=h.stats.attackRange>=400 && h.inventory.some(i => i?.itemId==='rapid_firecannon') ? 150 : 0;
      const reach=h.stats.attackRange+itemRange+maxAttackTargetRadius+meleeReleaseTolerance;
      return protectedEnemies.some(e => dist(origin,e.position)<=reach+radius+heroRadius);
    }
    if (h.championId==='jinx' && (ctx.sense.activeSkillshots.length || flyingAttacks.length)) {
      // Own AA missiles remain visible after release, including across another attack's windup.
      const next=[];
      for (const shot of ctx.sense.activeSkillshots) {
        if (shot.sourceId!==h.id || shot.primitiveId!=='P01' || shot.geometry.shape!=='line' || shot.geometry.width!==18) continue;
        const previous=flyingAttacks.find(a => a.id===shot.id);
        const targetId=previous ? previous.targetId : pendingAttackTargetId;
        const target=unitById(targetId);
        const flightTicks=target ? Math.ceil(dist(shot.position,target.position)/aaProjectileSpeed) : shot.ticksToImpact;
        next.push({id:shot.id,targetId,origin:shot.geometry.origin,position:shot.position,
          pendingAttackImpactTick:ctx.tick+Math.max(1,flightTicks)});
      }
      flyingAttacks=next;
    }
    function flightCouldSplash(shot,radius) {
      if (wouldSplash(shot.targetId,radius,shot.origin)) return true;
      if (unitById(shot.targetId)) return false;
      const remaining=(shot.pendingAttackImpactTick-ctx.tick)*aaProjectileSpeed;
      return protectedEnemies.some(e => dist(shot.position,e.position)<=remaining+maxAttackTargetRadius+radius+heroRadius);
    }
    if (!h.attackWindupTicks) pendingAttackTargetId=undefined;
    if (protectedEnemies.length && (attackTarget || h.attackWindupTicks || flyingAttacks.length)) {
      for (const slot of ['Q','W','E','R']) for (const p of ctx.myHeroSpec[slot].primitives) {
        const clap=h.championId==='malphite' && slot==='W' && p.id==='P29', rockets=p.formId==='fishbones';
        const radius=p.splashRadius || (clap ? 190 : rockets ? 250 : 0);
        if (!radius) continue;
        const active=rockets ? h.transformedUntil>ctx.tick || fishbonesSwitchUntil>ctx.tick : h.skills[slot].activeUntil>ctx.tick;
        const enabling=!(rockets && h.transformedUntil>ctx.tick) &&
          (action.cast?.slot===slot || action.instantCast?.slot===slot);
        const unsafeAttack=attackTarget && (active || enabling) && wouldSplash(attackTarget,radius);
        if (unsafeAttack) delete action.cast;
        if (enabling && (unsafeAttack || h.attackWindupTicks && wouldSplash(pendingAttackTargetId,radius) ||
            rockets && flyingAttacks.some(a => flightCouldSplash(a,radius)))) {
          if (action.cast?.slot===slot) delete action.cast;
          if (action.instantCast?.slot===slot) delete action.instantCast;
        }
      }
    }
    for (const key of ['cast','instantCast']) {
      const cmd = action[key];
      if (!cmd) continue;
      const skill = ctx.myHeroSpec[cmd.slot];
      if (skill?.targeting!=='self' && protectedEnemies.some(e => e.id===normId(cmd.targetUnitId))) { delete action[key]; continue; }
      if (!skill?.primitives) {
        const summoner = cmd.slot==='SUMMONER_1' ? h.summoners[0] : cmd.slot==='SUMMONER_2' ? h.summoners[1] : undefined;
        if (summoner?.spell==='flash') {
          const aim=cmd.targetPos || unitById(cmd.targetUnitId)?.position;
          if (aim && !order.safeLanding(toward(here,aim,Math.min(dist(here,aim),400)))) delete action[key];
        }
        continue;
      }
      const locked = skill.targeting==='unit' && normId(cmd.targetUnitId), target = unitById(cmd.targetUnitId);
      const aim = locked ? target?.position : cmd.targetPos || target?.position;
      const castRange = skill.primitives[0]?.range || Infinity;
      let delay = 1; // The observation precedes execution by one tick.
      for (const p of skill.primitives) {
        delay += p.castDelayTicks;
        const move = p.dashDistance || p.id==='P20' || p.id==='P26' || p.id==='P16' && p.effect.kind==='ally_arrival' ||
          p.id==='P15' && h.championId==='pyke' || p.id==='P23' && h.skills[cmd.slot].recastUntil>ctx.tick && ['dash_to_mark','swap'].includes(p.followup.kind);
        if (locked && !target && (move || p.vaultDistance) && !order.dive &&
            known.some(t => dist(here,t.position)<=castRange+maxAttackTargetRadius+860)) { delete action[key]; break; }
        if (aim && (move || p.vaultDistance)) {
          const gap=dist(here,aim);
          const length=p.vaultDistance ? -p.vaultDistance : p.id==='P07' && skill.targeting!=='unit' ? p.dashDistance : Math.min(gap,p.range || gap);
          const landing=toward(here,aim,length);
          if (!order.safeLanding(landing)) { delete action[key]; break; }
        }
        const opening=hasDamage(p.openingDamage);
        const onHit = opening || p.onHitDamage || p.bonusDamage || p.id==='P29';
        if (!protectedEnemies.length || !(p.damage || onHit || p.id==='P22' || p.effect?.kind==='beam' || p.id==='P24' || p.id==='P21')) continue;
        if (onHit) {
          if (protectedEnemies.some(e => e.id===attackTarget || e.id===pendingAttackTargetId)) { delete action[key]; break; }
          if (p.id==='P29' || p.id==='P14' || p.id==='P18') continue;
        }
        const shape = p.stages?.[(h.skills[cmd.slot].stage || 0)%p.stages.length]?.geometry || p;
        const homing = locked && p.id==='P01' && homingP01.has(h.championId);
        // Echo's passive cooldown is private. Bound its impact from the locked unit, never a caller-supplied point.
        const echo = locked && p.id!=='P30' && h.inventory.some(i => i?.itemId==='luden_echo') && hasDamage(p.damage);
        const unknownArea = locked && !target && Math.max(shape.radius || 0, p.splashRadius || 0, homing ? 0 : (shape.width || 0)/2);
        if (echo || unknownArea) {
          const reach = aim ? dist(here,aim) : castRange+maxAttackTargetRadius;
          const fixed = target && (ctx.sense.structures.some(s => s.id===target.id) || ctx.sense.wards.some(s => s.id===target.id));
          const speed = fixed ? 0 : Math.max(target?.seatId ? 50 : 25, Math.hypot(target?.velocity?.x || 0,target?.velocity?.y || 0));
          // A retreating homing target can extend both the windup distance and the flight time.
          const closingSpeed = p.projectileSpeed - (homing ? speed : 0);
          const flight = !p.projectileSpeed ? 0 : closingSpeed>0 ? Math.ceil((reach+speed*delay)/closingSpeed) : Infinity;
          const radius = (aim ? 0 : reach) + (echo ? 350 : 0) + (unknownArea || 0) + heroRadius + speed*(delay+flight);
          if (protectedEnemies.some(e => dist(e.position,aim || here)<=radius)) { delete action[key]; break; }
        }
        if (homing && !p.radius && !p.splashRadius) continue;
        let center=aim || here;
        if (p.center==='companion') center=ctx.sense.companions?.find(c => c.owner===h.seatId && c.kind==='orb')?.position || here;
        else if (p.id==='P24') center=shape.forwardOffset && aim ? toward(here,aim,shape.forwardOffset) : here;
        else if (p.center==='self' || skill.targeting==='self' || p.id==='P05' || p.followCaster) center=here;
        const cone=aim && shape.angleDeg>0 && shape.range>0;
        if (protectedEnemies.some(e => cone && dist(here,e.position)<=shape.range+43 &&
          (aim.x-here.x)*(e.position.x-here.x)+(aim.y-here.y)*(e.position.y-here.y)>=
          dist(here,aim)*dist(here,e.position)*Math.cos(shape.angleDeg*Math.PI/360) ||
          shape.radius && dist(e.position,center)<=shape.radius+43 ||
          aim && shape.width && segmentGap(here,toward(here,aim,shape.range || dist(here,aim)),e.position)<=shape.width/2+43 ||
          aim && dist(e.position,aim)<=43)) { delete action[key]; break; }
      }
    }
    if (!h.attackWindupTicks && action.cast?.slot==='AA') pendingAttackTargetId=attackTarget;
    if (h.championId==='jinx' && !(h.transformedUntil>ctx.tick) && (action.cast?.slot==='Q' || action.instantCast?.slot==='Q')) {
      const form=ctx.myHeroSpec.Q.primitives.find(p => p.formId==='fishbones');
      if (form) fishbonesSwitchUntil=ctx.tick+1+form.castDelayTicks;
    }
  };
  order.guardMove = action => {
    const move = action.move;
    if (order.towerEscape || !move || (move.mode!=='path_to' && move.mode!=='step_dir')) return;
    const dest = move.mode==='path_to' ? move.target : {x:here.x+move.dir.x,y:here.y+move.dir.y};
    const hazards = order.threatTurrets.filter(t => !permittedSiege(t));
    if (!hazards.length) return;
    // Check the next navigation leg: a destination behind a wall can initially lead toward the tower.
    const leg = move.mode==='path_to' ? ctx.nav.findPath(here,dest)[0] || dest : dest;
    const speed=Math.max(12,h.stats.moveSpeed/10);
    const step=toward(here,leg,move.mode==='step_dir' ? speed : Math.min(dist(here,leg),speed*2));
    for (const t of hazards) {
      if (dist(step,t.position)<=860 && dist(step,t.position)<dist(here,t.position)) { action.move={mode:'stop'}; return; }
    }
  };
};

const epic = m => ['herald','baron','elder_dragon','elemental_dragon'].includes(m.kind);
exports.lane = (ctx,order,outer) => {
  const h = ctx.self, here = h.position;
  order.lanePhase = ctx.tick<16800 && order.role!=='jungle';
  if (!order.lanePhase) return;
  const lane = order.role==='support' ? 'bot' : order.role;
  const wave = ctx.sense.minions.filter(m => m.hp>0 && m.side!==order.side && m.lane===lane);
  const pressure = outer && wave.filter(m => dist(m.position,outer)<=1100).length || 0;
  const front = order.front?.lane===lane ? order.front.position : undefined;
  order.waveToCollect = wave.filter(m => dist(m.position,here)<=1350 || front && dist(front,m.position)<=1350 ||
    outer && dist(m.position,outer)<=1100).length>=2;
  const c = ctx.comms.activeContract, req = c?.request;
  const boss = req && ctx.sense.monsters.find(m => epic(m) && (req.targetId ? m.id===req.targetId :
    (req.intent==='CONTEST_DRAGON' ? m.kind.endsWith('dragon') : req.intent==='START_BARON' && (m.kind==='baron' || m.kind==='herald'))));
  order.pitInvitation = order.request && c?.status==='LOCKED_CONTRACT' && req.invitedSeats.includes(h.seatId) && boss?.hp>0 && pressure<3 &&
    ctx.allies.some(a => a.seatId[1]==='2' && a.hp>0 && dist(a.position,boss.position)<=1800) ? boss.id : undefined;
  order.longGank = req?.intent==='GANK' && order.role==='bot' && (dist(here,req.rallyPos)>1800 ||
    order.clash && dist(order.clash,req.rallyPos)>1800);
  if (order.longGank || (boss || ['START_BARON','CONTEST_DRAGON','CONTEST_HERALD'].includes(req?.intent)) && !order.pitInvitation)
    order.request = undefined;
  if (order.role==='support' && pressure<3 && wave.length) {
    const adc = ctx.allies.find(a => a.seatId[1]==='4');
    if (adc?.hp) {
      const front = order.clash || wave[0].position, gap = dist(adc.position,front);
      const closing = (front.x-adc.position.x)*adc.velocity.x+(front.y-adc.position.y)*adc.velocity.y;
      order.holdWave = gap<=1250 || gap<=3200 && closing>=0;
      order.yieldLastHit = gap<=1250;
    }
  }
};

exports.laneAction = (ctx,o) => {
  const h=ctx.self, here=h.position, focus=o.focus;
  if (!h.hp || o.nearFountain || o.defense || o.epic || o.pitInvitation || h.recallTicksRemaining) return;
  // A trailing carry can collect an unattended wave between fights after the lanes open.
  const catchUp = !o.lanePhase && o.role==='bot' && !(o.siege && dist(here,o.anchor)<1400) &&
    !(o.request && dist(here,o.request.rallyPos)<1800) &&
    !o.enemies.some(e => dist(here,e.position)<h.stats.attackRange+300 &&
      ctx.allies.some(a => a.hp && dist(a.position,e.position)<a.stats.attackRange+180)) &&
    ctx.allies.some(a => (a.seatId[1]==='1' || a.seatId[1]==='3') && a.level>=h.level+2 ||
      a.seatId[1]==='5' && a.level>h.level);
  if (!o.lanePhase && !catchUp) return;
  const range=h.stats.attackRange, melee=range<350, back=o.retreat || o.fountain;
  const execute = focus && (focus.hp<focus.maxHp*0.30 || focus.hp<=h.stats.attackDamage*3) &&
    dist(here,focus.position)<=range+220 && o.alliesNear>=o.enemiesNear;
  if (execute) return;
  let wave=o.wave;
  if (catchUp) {
    const available=ctx.sense.minions.filter(m => m.hp && m.side!==o.side && dist(here,m.position)<=4800 &&
      o.safeLanding(toward(m.position,back,Math.max(125,range-40))));
    let lane, best=Infinity;
    for (const m of available) {
      const sharing=ctx.allies.filter(a => a.hp && dist(a.position,m.position)<1100).length;
      const cost=dist(here,m.position)+sharing*700;
      if (cost<best) { best=cost; lane=m.lane; }
    }
    wave=available.filter(m => m.lane===lane);
  }
  const crowded = melee && focus && wave.filter(m => dist(m.position,focus.position)<=700).length>=3;
  const alliedWave = crowded && ctx.sense.minions.filter(m => m.hp && m.side===o.side && dist(m.position,focus.position)<=700).length;
  o.avoidTrade = crowded && !(alliedWave>=3 && h.hp/h.maxHp>focus.hp/focus.maxHp+0.20 && o.alliesNear>=o.enemiesNear);
  if (o.avoidTrade) o.focus=undefined;
  if (melee && o.minionAggro>=2 && h.hp<h.maxHp*0.72) {
    const pack=ctx.sense.minions.filter(m => m.hp && m.side!==o.side && m.targetId===h.id);
    const center=pack.reduce((p,m) => ({x:p.x+m.position.x,y:p.y+m.position.y}),{x:0,y:0});
    const away=pack.length && toward({x:center.x/pack.length,y:center.y/pack.length},here,780);
    const dest=away && dist(away,here)>60 && ctx.nav.isWalkable(away) && o.safeLanding(away) ? away : toward(here,back,420);
    o.laneDisengage = o.hold = true;
    return {move:{mode:'path_to',target:dest},intentTag:'脱离兵线仇恨'};
  }
  if (o.role!=='bot' && !o.holdWave || h.hp<h.maxHp*0.36 || !wave.length) return;
  const nearest=wave.reduce((a,b) => dist(here,a.position)<dist(here,b.position) ? a : b);
  if (dist(here,nearest.position)>(catchUp ? 4800 : 1500)) return;
  const period=Math.max(1,Math.round(1000/h.stats.attacksPerThousandTicks));
  const windup=Math.max(1,Math.round(period*0.25));
  const ready=!h.attackCooldownTicks && !h.attackWindupTicks && (h.resourceType!=='ammo' || h.resource>0);
  let last, urgency=Infinity, prep, nextWindow=Infinity;
  for (const m of wave) {
    const gap=dist(here,m.position);
    const travel=Math.max(0,Math.ceil((gap-range-27)/Math.max(12,h.stats.moveSpeed/10)));
    const incoming=(m.incomingTowerDamagePerTick || 0)+(m.incomingMinionDamagePerTick || 0);
    const impact=Math.max(travel,h.attackCooldownTicks || 0)+windup+(melee ? 0 : Math.ceil(Math.min(gap,range)/105));
    const hp=m.hp-incoming*impact, auto=ctx.math.estimateDamage('AA',m.id);
    if (hp<=0) continue;
    if (hp<=auto) {
      const score=travel+hp/Math.max(1,incoming)-(m.kind==='siege' ? period : 0);
      if (score<urgency) { last=m; urgency=score; }
    } else {
      if (incoming) nextWindow=Math.min(nextWindow,(hp-auto)/incoming);
      if (!travel && hp>2*auto+incoming*period && (!prep || hp<prep.hp)) prep=m;
    }
  }
  const stand=toward((last || nearest).position,back,Math.max(125,range-40));
  const canLastHit=last && !o.yieldLastHit && dist(here,last.position)<=range+27 && ready;
  const opponents=o.enemies.filter(e => dist(e.position,nearest.position)<=1400 || dist(e.position,here)<=1100);
  const threats=opponents.filter(e => o.holdWave ? opponents.length>=2 || (e.attackRange || 450)>range :
    h.hp<h.maxHp*0.64 || o.enemiesNear>=o.alliesNear && (e.attackRange || 450)>range);
  const unsafe=p => threats.some(e => dist(p,e.position)<(e.attackRange || 450)+140);
  if (unsafe(here) || !canLastHit && unsafe(stand)) {
    // Leave overlapping attack ranges on the allied side without walking through either opponent.
    let spacing;
    const nearestFoe=threats.reduce((a,b) => dist(a.position,here)<dist(b.position,here) ? a : b);
    const away=toward(nearestFoe.position,here,dist(nearestFoe.position,here)+900);
    function spacingPoint(origin,dx,dy) {
      const length=Math.hypot(dx,dy);
      if (!length) return;
      let step=0;
      for (const e of threats) {
        const x=e.position.x-origin.x, y=e.position.y-origin.y, along=(x*dx+y*dy)/length;
        const radius=(e.attackRange || 450)+165, disc=radius*radius-(x*x+y*y-along*along);
        if (disc>=0) step=Math.max(step,along+Math.sqrt(disc));
      }
      const p=point(origin.x+dx*step/length,origin.y+dy*step/length);
      if (unsafe(p) || !ctx.nav.isWalkable(p) || !o.safeLanding(p)) return;
      const leg=ctx.nav.findPath(here,p)[0] || p;
      if (threats.every(e => segmentGap(here,leg,e.position)>=Math.min(dist(here,e.position),(e.attackRange || 450)+140)-2)) return p;
    }
    for (const anchor of [back,o.fountain,away]) {
      spacing=spacingPoint(stand,anchor.x-stand.x,anchor.y-stand.y);
      if (spacing) break;
    }
    if (!spacing) {
      const bearing=Math.atan2(here.y-nearestFoe.position.y,here.x-nearestFoe.position.x);
      for (const turn of [0,60,-60,90,-90,120,-120,150,-150,180]) {
        const a=bearing+turn*Math.PI/180;
        spacing=spacingPoint(here,Math.cos(a),Math.sin(a));
        if (spacing) break;
      }
    }
    o.laneDisengage=o.hold=true;
    return {move:spacing ? {mode:'path_to',target:spacing} : {mode:'stop'},intentTag:o.holdWave ? '控线安全距离' : '保持补刀距离'};
  }
  if (o.enemies.some(e => dist(here,e.position)<Math.max(330,range*0.65)) || o.enemiesNear>o.alliesNear) return;
  if (canLastHit) {
    o.target=last; o.holdForFarm=true;
    return {move:{mode:'stop'},cast:{slot:'AA',targetUnitId:last.id},intentTag:'补刀'};
  }
  if (!catchUp && o.request || o.role==='bot' && !catchUp && (o.crash || o.structureCover && dist(here,o.anchor)<1100)) return;
  if (!last && !o.holdWave && !catchUp && !o.waveToCollect) return;
  if (!last && prep && ready && !o.holdWave && !o.freeze && nextWindow>period && (!focus || dist(here,focus.position)>range+160)) {
    o.target=prep; o.holdForFarm=true;
    return {move:{mode:'stop'},cast:{slot:'AA',targetUnitId:prep.id},intentTag:'整理兵线'};
  }
  if (!ctx.nav.isWalkable(stand) || !o.safeLanding(stand)) return;
  o.holdForFarm=true;
  return {move:!h.attackWindupTicks && dist(here,stand)>65 ? {mode:'path_to',target:stand} : {mode:'stop'},
    intentTag:o.holdWave ? '为射手控线' : '等待补刀'};
};
