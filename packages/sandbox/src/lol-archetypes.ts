import { HERO_COLLISION_RADIUS, MAP_SIZE, RIFT_MAP_SPEC } from '@arena/protocol';
import { getBakedRiftMap } from '@arena/rift-sim';
import type { ChampionArchetype, LolChampionSpec } from '@arena/protocol';
import type { WorkspaceFiles } from './workspace.js';
import { compactStrategySource } from './strategy-source.js';

// These are contestant CommonJS modules. Their decisions and private memory live in the seat VM.
export const M1_ARCHETYPES = {
  darius: 'juggernaut', malphite: 'diver', aatrox: 'juggernaut', lee_sin: 'diver',
  pyke: 'hook_engage', yasuo: 'skirmisher_wind', orianna: 'control_orb', zed: 'assassin_shadow',
  vayne: 'hyper_adc', caitlyn: 'poke_adc', thresh: 'hook_engage', lux: 'artillery_mage',
} as const satisfies Record<string, ChampionArchetype>;
export const LOL_SPECIALIST_LIMIT = 48;
export const specialistManifest = (slugs: readonly string[]) => 'module.exports = ' + JSON.stringify(slugs) + ';\n';
export type StrategyChampion = Pick<LolChampionSpec, 'slug' | 'archetype' | 'class'>;

// The frozen S16 roster can arrive before a playable catalog includes archetype metadata.
const rosterByRole: Record<ChampionArchetype, string> = {
  juggernaut: 'garen renekton nasus mordekaiser sett dr_mundo volibear swain trundle illaoi kled olaf urgot yorick zaahen',
  diver: 'ornn jarvan_iv vi amumu gragas xin_zhao wukong galio pantheon sion shen gnar sejuani hecarim rek_sai skarner zac nunu shyvana udyr warwick',
  assassin_shadow: 'kha_zix talon kayn ekko elise yone leblanc katarina fizz akali twitch briar evelynn naafiri nocturne rengar kassadin',
  skirmisher_wind: 'riven jax poppy camille fiora gwen tryndamere nidalee lillia diana nilah belveth master_yi qiyana ambessa irelia',
  artillery_mage: 'xerath ahri viktor rumble kennen jayce vel_koz ziggs aurelion_sol aurora mel zoe brand',
  control_orb: 'annie syndra anivia cassiopeia ryze veigar lissandra twisted_fate zyra fiddlesticks karthus azir heimerdinger malzahar taliyah vex vladimir singed teemo',
  hyper_adc: 'jinx lucian kai_sa sivir graves kindred draven xayah tristana kog_maw samira zeri yunara kayle',
  poke_adc: 'ezreal ashe jhin varus miss_fortune senna corki smolder kalista locke akshan gangplank quinn',
  hook_engage: 'blitzcrank nautilus braum leona alistar rakan rell rammus maokai tahm_kench cho_gath ksante',
  enchanter: 'morgana lulu nami soraka janna sona karma bard renata_glasc milio seraphine ivern taric zilean',
};

// SDK walkability also excludes a clearance band around static walls. The grappling hook only collides with solid cells.
const terrain = getBakedRiftMap();
export const grappleClearanceRows = Array.from({length:terrain.height}, (_, y) => {
  const columns: number[] = [];
  for (let x=0; x<terrain.width; x++) {
    const cell = y*terrain.width+x;
    if (!terrain.walkable[cell] && !terrain.solid[cell]) columns.push(x);
  }
  return columns;
});

// The map is point-symmetric. Keep sparse clearance columns for northern rows and
// derive their southern partners once when the seat loads the module.
function clearanceModule() {
  const height = terrain.height, width = terrain.width;
  const symmetric = grappleClearanceRows.every((row,y) => {
    const other = grappleClearanceRows[height-1-y]!;
    return row.length === other.length && row.every((x,i) => x === width-1-other[other.length-1-i]!);
  });
  if (!symmetric) return 'module.exports = ' + JSON.stringify(grappleClearanceRows) + ';';
  const north = grappleClearanceRows.slice(0,Math.ceil(height/2));
  // A slash separates rows. Most column deltas take one base-36 digit.
  const encoded = north.map(row => row.map((x,i) => {
    const delta = x - (row[i-1] ?? 0);
    return (delta >= 36 ? ':' : '') + delta.toString(36);
  }).join('')).join('/');
  return `const rows=Array.from({length:${height}},()=>[]);
const grid=${JSON.stringify(encoded)}.split('/');
for(let y=0;y<grid.length;y++) {
  let x=0;
  // Column deltas are base 36. A colon introduces a two-digit delta.
  const xs=(grid[y].match(/:..|./g) || []).map(d=>x+=parseInt(d.replace(':',''),36));
  rows[y]=xs;
  rows[${height-1}-y]=xs.map(x=>${width-1}-x).reverse();
}
module.exports=rows;`;
}
function rolesModule(roles: Record<string, ChampionArchetype>) {
  // Keep contiguous runs in their original order so Object.keys remains stable.
  const runs: [ChampionArchetype,string[]][] = [];
  for (const [hero,role] of Object.entries(roles)) {
    const previous = runs.at(-1);
    if (previous?.[0] === role) previous[1].push(hero);
    else runs.push([role,[hero]]);
  }
  const names = [...new Set(Object.values(roles))];
  const indexed = runs.map(([role,heroes]) => [names.indexOf(role),...heroes].join(' ')).join('|');
  return `const roles={}, names=${JSON.stringify(names)};
for(const group of ${JSON.stringify(indexed)}.split('|')) {
  const [index,...heroes]=group.split(' ');
  for(const hero of heroes) roles[hero]=names[index];
}
module.exports=roles;`;
}

const teamfight = `const {max, min, round, hypot} = Math;
const preferences = require('./priorities');
const walkTo=target=>({mode:'path_to',target}), stopMove=()=>({mode:'stop'});
const slots=['Q','W','E','R'];
function summoner(h,spells) {
  const i=h.summoners.findIndex(s=>spells.includes(s.spell) && !s.cooldownTicks);
  return i<0 ? undefined : i ? 'SUMMONER_2' : 'SUMMONER_1';
}
const dist = (a,b) => hypot(b.x-a.x,b.y-a.y);
const clip = n => round(max(0,min(${MAP_SIZE},n)));
function offset(a,b,length) {
  const d = dist(a,b) || 1;
  return {x:clip(a.x+(b.x-a.x)*length/d),y:clip(a.y+(b.y-a.y)*length/d)};
}
function hitsLine(origin, direction, target, range, width) {
  const len = hypot(direction.x,direction.y);
  if (!len) return false;
  const dx = target.x-origin.x, dy = target.y-origin.y, along = (dx*direction.x+dy*direction.y)/len;
  return along >= 0 && along <= range && Math.abs(dx*direction.y-dy*direction.x)/len <= width;
}
function movementLocked(h) {
  // An order from this snapshot executes after the clock advances one tick.
  return h.rootedTicks>1 || h.grounded && h.groundedTicks!==1;
}
function mobilityBlocked(h,slot,skill,tick) {
  if (!h.lolRules || !movementLocked(h) || h.skills[slot].recastUntil>tick) return false;
  return skill.primitives.some(p=>p.id==='P07' || p.id==='P08' || p.id==='P20' || p.id==='P26' ||
    p.id==='P16' && p.effect.kind==='ally_arrival' || p.id==='P27' && p.command.kind==='swap') ||
    h.championId==='zed' && slot==='R' || h.championId==='yone' && slot==='Q' && h.skills.Q.stage===2;
}
function threatens(shot,side,point,ticks) {
  if (shot.side === side || shot.ticksToExpire <= 0 || ['P09','P17','P18'].includes(shot.primitiveId)) return false;
  const g = shot.geometry;
  if (g.shape === 'line') {
    if (shot.primitiveId === 'P01' && g.width === 18) return false;
    const speed = hypot(shot.velocity.x,shot.velocity.y);
    if (speed) return hitsLine(shot.position,shot.velocity,point,
      min(g.range,speed*min(ticks,shot.ticksToExpire))+43,g.width/2+43);
    return shot.ticksToImpact <= ticks && hitsLine(g.origin,g.direction,point,g.range,g.width/2+43);
  }
  if (shot.ticksToImpact > ticks) return false;
  if (g.shape === 'circle' || g.shape === 'ring') {
    const d = dist(point,g.center);
    return d <= g.radius+43 && (g.shape !== 'ring' || d+43 >= g.innerRadius);
  }
  if (g.shape === 'cone') {
    const dx = point.x-g.origin.x, dy = point.y-g.origin.y, r = hypot(dx,dy);
    const len = hypot(g.direction.x,g.direction.y);
    return r <= g.radius+43 && (r <= 43 || len && (dx*g.direction.x+dy*g.direction.y)/(r*len) >=
      Math.cos(min(Math.PI,g.angleDeg*Math.PI/360+Math.asin(min(1,43/r)))));
  }
  return false;
}
module.exports = (ctx,action,order,mem) => {
  const h = ctx.self, here = h.position, sense = ctx.sense, kit = ctx.myHeroSpec, tick = ctx.tick;
  const gapTo = unit => dist(here,unit.position);
  const ar = h.stats.attackRange;
  const {championId:cid,lolRules} = h;
  const safe = p => order.safeLanding?.(p) ?? !sense.structures.some(t => t.kind==='turret' && t.hp>0 && t.side!==order.side && dist(p,t.position)<=850);
  const foes = sense.visibleEnemies.filter(e => e.hp > 0 && !order.protectedFoe?.(e) && (!order.contestedPit || e.id === order.focus?.id));
  const engage = foes.filter(e => safe(e.position));
  const enemy = order.hold ? undefined : engage.find(e => e.id === order.fieldTarget?.id) || engage.find(e => e.id === order.request?.targetId && gapTo(e) <= 2200) ||
    engage.find(e => e.id === order.focus?.id) ||
    engage.filter(e => gapTo(e) <= 1650).reduce((best,e) => !best || gapTo(e) < gapTo(best) ? e : best, undefined);
  const ally = ctx.allies.filter(a => a.hp > 0 && a.hp < a.maxHp*0.5)
    .sort((a,b) => a.hp/a.maxHp-b.hp/b.maxHp).find(a => gapTo(a) <= 1100);
  const companion = kind => sense.companions?.find(c => c.owner === h.seatId && c.kind === kind && !c.variant &&
    (c.expiresTick === undefined || c.expiresTick > tick)) ||
    sense.companions?.find(c => c.owner === h.seatId && c.kind === kind &&
    (c.expiresTick === undefined || c.expiresTick > tick));
  const ownMissile=()=>sense.activeSkillshots.find(s=>s.sourceId===h.id && s.primitiveId==='P02');
  const threatenedAt=p=>sense.visibleEnemies.some(e=>e.hp>0 && dist(e.position,p)<=max(900,(e.attackRange || 0)+150)) ||
    sense.activeSkillshots.some(s=>threatens(s,order.side,p,16));
  const inFountain=p=>dist(p,order.fountain)<=order.shopRadius;
  const primitive = (slot,id) => kit[slot].primitives.find(p => p.id === id);
  const mark = (target,pattern,id) => max(0,...Object.entries(target?.marks || {}).map(([key,m]) =>
    m.sourceSeat === h.seatId && m.expiresTick > tick && (key === id || pattern?.test(key)) ? m.stacks : 0));
  const inRecast = slot => h.skills[slot].recastUntil > tick;
  const recast = slot => inRecast(slot) && !(h.skills[slot].recastReadyAt > tick);
  const recent = mem.proposalTick === tick-1 && ctx.acceptedCasts;
  function ready(slot) {
    const s = h.skills[slot];
    if (!s.rank || lolRules && (kit[slot].passiveOnly || h.stacks?.sion_zombie)) return false;
    if (lolRules && cid === 'gnar' && slot === 'R' && !(h.transformedUntil > tick) && h.resource < h.maxResource) return false;
    if (lolRules && cid === 'samira' && slot === 'R' && (h.stacks?.style || 0) < 6) return false;
    if (lolRules && cid === 'taric' && slot === 'Q' && h.stacks?.starlightCharges === 0) return false;
    if (lolRules && cid === 'sejuani' && slot === 'E' && !foes.some(e => gapTo(e) <= 600 && mark(e,null,'sejuani_frost') >= 4)) return false;
    if (kit[slot].requiredCompanion && sense.companions && !companion(kit[slot].requiredCompanion)) return false;
    if (kit[slot].primitives.some(p => p.id === 'P22' && (p.attackTrigger === 'always' || p.attackTrigger === 'counter'))) return false;
    if (inRecast(slot)) return !(s.recastReadyAt > tick);
    if (s.charges === 0 || s.cooldownTicks || mobilityBlocked(h,slot,kit[slot],tick)) return false;
    if (s.activeUntil > tick && (primitive(slot,'P28')?.durationTicks || primitive(slot,'P29'))) return false;
    const available = h.resourceType === 'ammo' ? h.mana : h.resource ?? h.mana;
    return h.resourceType === 'none' || available >= (kit[slot].manaCostByRank[s.rank-1] || 0);
  }
  function stage(slot) {
    const p = primitive(slot,'P24');
    return p && p.stages[(h.skills[slot].stage || 0) % p.stages.length];
  }
  function reach(slot) {
    const shape = stage(slot)?.geometry;
    if (shape) return shape.range || (shape.forwardOffset || 0) + shape.radius;
    const skill = kit[slot], ranges = skill.castRangeByRank;
    const official = ranges?.[max(0,min(ranges.length-1,h.skills[slot].rank-1))] || 0;
    const geometry = max(0,...skill.primitives.map(p => p.range || p.dashDistance || 0));
    if (lolRules && skill.targeting === 'self') return max(geometry,...skill.primitives.map(p => p.radius || 0));
    if (skill.targeting !== 'self' && official && (!geometry || geometry === ranges[0])) return official;
    return geometry || max(0,...skill.primitives.map(p => p.radius || 0));
  }
  function cast(slot,target,point = target?.position,range = reach(slot),origin = here,instant = false) {
    if (lolRules && mem.fountainPassenger === slot && recast(slot) && dist(here,order.fountain) <= 300) {
      target = undefined;
      point = order.fountain;
    }
    if (lolRules && target && cid === 'zoe' && slot === 'Q') {
      if (recast(slot)) {
        if (tick-mem.QCastTick < 11) return false;
        point = target.position;
      } else {
        if (gapTo(target) > range) return false;
        const dx = target.position.x-here.x, dy = target.position.y-here.y;
        point = offset(here,{x:here.x+dx-dy,y:here.y+dy+dx},min(240,range));
      }
    }
    if (lolRules && target && cid === 'irelia' && slot === 'E') {
      if (gapTo(target) > range) return false;
      if (recast(slot)) {
        if (!mem.EPoint || tick-mem.ECastTick < 3) return false;
        point = offset(mem.EPoint,target.position,dist(mem.EPoint,target.position)+140);
        if (dist(here,point) > range) point = offset(here,point,range-1);
      } else point = offset(target.position,here,min(140,gapTo(target)));
    }
    if (lolRules && cid === 'camille' && slot === 'E') {
      if (!inRecast(slot)) {
        if (!point || ctx.nav.isWalkable(point)) {
          const goal = point || target?.position;
          let best, score = Infinity;
          for (let i=0;i<16;i++) {
            const a = i*Math.PI/8, dx = Math.cos(a), dy = Math.sin(a);
            for (let r=120;r<=790;r+=35) {
              const w = {x:clip(here.x+r*dx),y:clip(here.y+r*dy)};
              if (ctx.nav.isWalkable(w)) continue;
              const c = goal ? dist(w,goal)+r*0.35 : r;
              if (safe(w) && c < score) { score = c; best = w; }
              break;
            }
          }
          if (!best) return false;
          target = undefined; point = best; range = 800;
        }
      } else if (target) { point = target.position; range = 820; }
    }
    if (lolRules && recast(slot) && primitive(slot,'P23')?.trackMissile) {
      const p23 = primitive(slot,'P23');
      if (p23.followup.kind === 'swap') {
        const claw = companion('shadow')?.position;
        if (!claw || !safe(claw)) return false;
        if (target && target.id !== h.id) {
          if (dist(claw,target.position) > 340 || dist(claw,target.position)+120 >= gapTo(target)) return false;
        } else if (dist(here,claw) < 360 && h.skills[slot].recastUntil-tick > 4) return false;
        target = undefined; point = claw; range = Infinity;
      } else if (p23.followup.kind === 'detonate') {
        const orb = ownMissile();
        const c = orb?.position, rad = p23.followup.radius;
        if (!c || !(foes.some(e => dist(c,e.position) <= rad) || !foes.length &&
            sense.minions.filter(m => m.hp > 0 && m.side !== order.side && dist(c,m.position) <= rad).length >= 2)) return false;
        target = undefined; point = c; range = Infinity;
      }
    }
    if (target?.seatId && target.seatId[0]!==h.seatId[0] && order.protectedFoe?.(target)) return false;
    if (recent && !recent.includes(slot) && [mem.proposal,mem.instantProposal].some(a =>
      a?.slot === slot && a.targetUnitId === target?.id &&
      (target || a.targetPos?.x === point?.x && a.targetPos?.y === point?.y))) return false;
    if (!ready(slot) || (instant && action.instantCast) || (point && dist(origin,point) > range)) return false;
    if (lolRules && cid === 'yasuo' && slot === 'E' && (!target || target.marks?.sweeping_blade?.expiresTick > tick)) return false;
    if (lolRules && slot === 'R' && !recast(slot)) {
      const victim = target || enemy;
      if (victim?.seatId && victim.seatId[0] !== h.seatId[0] && victim.hp+victim.shield <= ctx.math.estimateDamage('AA',victim.id)*1.2 &&
          !sense.visibleEnemies.some(e => e.hp > 0 && e.id !== victim.id && dist(e.position,victim.position) <= 650)) {
        const hp = victim.hp+victim.shield, gap = gapTo(victim);
        if (!h.attackCooldownTicks && gap <= ar+43 && ctx.math.estimateDamage('AA',victim.id) >= hp ||
            ['Q','E','W'].some(k => ready(k) && kit[k].targetTeam !== 'ally' && gap <= reach(k) &&
              !kit[k].primitives.some(p => ['P07','P11','P20','P26'].includes(p.id) || p.blockedByMinions &&
                ctx.math.isBlockedByMinion(here,victim.position,p.width)) && ctx.math.estimateDamage(k,victim.id) >= hp)) return false;
      }
    }
    const commits = primitive(slot,'P07') || primitive(slot,'P20') || primitive(slot,'P26') ||
      (recast(slot) && (primitive(slot,'P23')?.followup.kind === 'dash_to_mark' ||
        slot === 'Q' && (cid === 'lee_sin' || cid === 'thresh'))) ||
      (slot === 'R' && (cid === 'pyke' || cid === 'yasuo')) ||
      (slot === 'W' && cid === 'lee_sin');
    if (commits && (order.hold || point && !safe(point) || target && !safe(target.position))) return false;
    // The final tower guard checks the full dash, even for a nearby cursor.
    // Reject it here before replacing a valid attack with a canceled cast.
    const fullDash=point && !instant && action.cast?.slot==='AA' && kit[slot].targeting!=='unit' && primitive(slot,'P07')?.dashDistance;
    if (fullDash && !safe(offset(here,point,fullDash))) return false;
    action[instant ? 'instantCast' : 'cast'] = {slot,...(target && {targetUnitId:target.id}),...(point && {targetPos:point})};
    if (lolRules && !recast(slot)) {
      if (primitive(slot,'P30')?.markId === 'devour')
        mem.fountainPassenger = target?.seatId?.[0] === h.seatId[0] ? slot : undefined;
      if (cid === 'zoe' && slot === 'Q') mem.QCastTick = tick;
      if (cid === 'irelia' && slot === 'E') { mem.EPoint = point; mem.ECastTick = tick; }
    }
    if (lolRules && cid === 'nunu' && slot === 'W') {
      mem.snowTarget = target?.id;
      mem.snowTick = tick;
    }
    if (lolRules && (cid === 'ksante' && slot === 'W' || cid === 'briar' && slot === 'E'))
      mem.brace = {tick,targetId:target?.id};
    if (primitive(slot,'P11')) mem.channel = {slot,tick,targetId:target?.id,point};
    if (!recast(slot) && primitive(slot,'P23')) {
      mem[slot+'Target'] = target?.id;
      mem[slot+'Point'] = point || here;
      mem[slot+'Origin'] = here;
    }
    return true;
  }
  function shot(slot,target = enemy) {
    if (!target || !ready(slot)) return false;
    const p = kit[slot].primitives[0];
    const point = p.projectileSpeed ? ctx.math.predictIntercept(here,target.position,target.velocity,p.projectileSpeed) : null;
    const aim = point || target.position;
    if (p.blockedByMinions && ctx.math.isBlockedByMinion(here,aim,p.width)) return false;
    return cast(slot,target,aim);
  }
  function aa(target = enemy) {
    if (!target || target.seatId && order.protectedFoe?.(target) || h.attackWindupTicks || h.attackCooldownTicks || (h.resourceType === 'ammo' && !h.resource) ||
        gapTo(target) > ar+43) return false;
    action.cast = {slot:'AA',targetUnitId:target.id};
    action.move = stopMove();
    return true;
  }
  function cluster(radius,range) {
    let center, count = 1;
    for (let i=0;i<foes.length;i++) for (let j=i;j<foes.length;j++) {
      const a = foes[i], b = foes[j];
      if (dist(a.position,b.position) > radius*2) continue;
      const p = {x:round((a.position.x+b.position.x)/2),y:round((a.position.y+b.position.y)/2)};
      if (dist(here,p) > range || !safe(p)) continue;
      const hits = foes.filter(e => dist(e.position,p) <= radius).length;
      if (hits > count) { count = hits; center = p; }
    }
    return center;
  }
  function incoming() {
    if (lolRules) return sense.activeSkillshots.find(s => s.geometry.shape === 'line' &&
      (s.velocity.x || s.velocity.y) && threatens(s,order.side,here,16));
    return sense.activeSkillshots.find(s => s.side !== order.side && s.ticksToExpire > 0 &&
      s.geometry.shape === 'line' && hitsLine(s.position,s.velocity.x || s.velocity.y ? s.velocity : s.geometry.direction,
        here,s.geometry.range,s.geometry.width/2+45));
  }
  const executes = (slot,target) => ready(slot) && (primitive(slot,'P15') ? ctx.math.canExecute(slot,target.id) :
    ctx.math.estimateDamage(slot,target.id) >= target.hp+target.shield);
  function wallBehind(target,slam,origin = here) {
    const gap = dist(origin,target.position);
    for (let step=48;step<slam.knockbackDistance+48;step+=48) {
      if (!ctx.nav.isWalkable(offset(origin,target.position,gap+min(step,slam.knockbackDistance)))) return true;
    }
    return false;
  }
  function grapple(target) {
    if (!target || !safe(target.position) || order.hold) return false;
    let best, score = -Infinity;
    const gap = gapTo(target), clearance = require('./grapple-clearance');
    for (let i=0;i<16;i++) {
      const angle = i*Math.PI/8, dx = Math.cos(angle), dy = Math.sin(angle);
      for (let r=25;r<=800;r+=25) {
        const wall = {x:round(here.x+r*dx),y:round(here.y+r*dy)};
        if (wall.x<0 || wall.x>${MAP_SIZE} || wall.y<0 || wall.y>${MAP_SIZE}) break;
        const cellX = min(${terrain.width-1},Math.floor(wall.x*${terrain.width}/${MAP_SIZE}));
        const cellY = min(${terrain.height-1},Math.floor(wall.y*${terrain.height}/${MAP_SIZE}));
        if (ctx.nav.isWalkable(wall) || clearance[cellY].includes(cellX)) continue;
        if (r>=180 && r<=780 && safe(wall)) {
          for (const sign of [-1,1]) {
            let nearest = Infinity, steps = 0;
            for (let j=1;j<=6;j++) {
              const a = angle+sign*45*j/r;
              const land = {x:round(wall.x-r*Math.cos(a)),y:round(wall.y-r*Math.sin(a))};
              if (land.x<0 || land.x>${MAP_SIZE} || land.y<0 || land.y>${MAP_SIZE} || !ctx.nav.isWalkable(land) || !safe(land)) break;
              const d = dist(land,target.position);
              if (d<85) break;
              nearest = min(nearest,d); steps++;
            }
            const value = gap-nearest+steps*15;
            if (steps>=3 && (nearest<=650 || nearest<gap-80) && value>score) {
              score = value; best = {wall,dir:{x:round(sign*dy*1000),y:round(-sign*dx*1000)}};
            }
          }
        }
        break;
      }
    }
    if (!best || !cast('E',undefined,best.wall,800)) return false;
    action.move = {mode:'step_dir',dir:best.dir};
    return true;
  }
  function use(slot,target = enemy) {
    const skill = kit[slot], part = id => primitive(slot,id);
    const fc = (...args) => cast(slot,...args);
    if (!ready(slot)) return false;
    if (lolRules && cid === 'belveth' && slot === 'R' && sense.companions?.some(c =>
        c.owner===h.seatId && c.variant==='void_coral' && c.expiresTick>tick && gapTo(c)<=500)) return false;
    if (lolRules && (cid === 'karthus' && slot === 'E' && h.skills.E.activeUntil > tick ||
        cid === 'singed' && slot === 'Q' && h.stacks?.poisonTrail)) return false;
    if (lolRules && cid === 'akshan' && slot === 'E') return grapple(target);
    if (lolRules && target && ((cid === 'irelia' && slot === 'E') || (cid === 'zoe' && slot === 'Q')))
      return fc(target);
    const pounce = lolRules && target && primitive('R','P28')?.formId === 'cougar' && h.transformedUntil > tick && part('P07');
    if (pounce) return safe(target.position) && fc(target,target.position,mark(target,null,'hunted') ? 750 : pounce.dashDistance);
    if (lolRules && cid === 'lissandra' && slot === 'R')
      return h.hp < h.maxHp*0.42 && foes.some(e => gapTo(e) <= 500) ? fc(h,here) : target && fc(target);
    if (lolRules && cid === 'xayah' && slot === 'E' &&
        (sense.companions?.filter(c => c.owner === h.seatId && c.variant === 'spell_shard' && c.expiresTick > tick).length || 0) < 2) return false;
    if (lolRules && cid === 'swain' && slot === 'E' && recast('E')) return fc(target,target?.position || here,Infinity);
    const follow = part('P23');
    if (recast(slot) && follow?.followup.kind === 'swap') {
      const anchor = follow.followup.anchor === 'cast_origin' ? mem[slot+'Origin'] :
        companion(part('P27')?.companionKind || 'shadow')?.position;
      if (!anchor || !safe(anchor)) return false;
      if (lolRules && follow.trackMissile && target && h.hp >= h.maxHp*0.42)
        return dist(anchor,target.position) <= 340 && dist(anchor,target.position)+120 < gapTo(target) && fc(target,anchor,Infinity);
      return h.hp < h.maxHp*0.4 && foes.every(e => dist(anchor,e.position) > gapTo(e)) &&
        fc(undefined,anchor,Infinity);
    }
    if (recast(slot) && follow?.followup.kind === 'detonate') {
      if (lolRules && cid === 'ornn' && slot === 'R')
        return target && fc(target,cluster(250,1500) || target.position,Infinity);
      if (lolRules && cid === 'riven' && slot === 'R')
        return target && gapTo(target) <= 1020 && (target.hp < target.maxHp*0.58 || executes(slot,target) ||
          h.skills.R.recastUntil-tick <= 25) && fc(target,target.position,Infinity);
      const orb = lolRules && follow.trackMissile &&
        ownMissile();
      const point = orb ? orb.position : skill.targeting === 'self' ? here : mem[slot+'Point'];
      return point && foes.some(e => dist(point,e.position) <= follow.followup.radius) && fc(undefined,point,Infinity);
    }
    if (part('P26')) return engage.some(e => e.airborneTicks > 0 && fc(e));
    const barrier = part('P09'), sweep = skill.primitives[0];
    if (lolRules && barrier && sweep.id === 'P06' && sweep.angleDeg === 360 && skill.targeting === 'self') {
      const near = foes.filter(e => gapTo(e) <= sweep.range+${HERO_COLLISION_RADIUS});
      const outer = foes.filter(e => gapTo(e) > barrier.width/2);
      const exposed = outer.some(e => gapTo(e) <= (e.attackRange || 0)+${HERO_COLLISION_RADIUS} ||
        sense.activeSkillshots.some(s => s.sourceId === e.id && threatens(s,order.side,here,12)));
      const peel = near.some(e => !mark(e,/^challenged_/) && gapTo(e) <= (e.attackRange || 0)+${HERO_COLLISION_RADIUS});
      return (near.length >= 2 || near.some(e => executes(slot,e)) || exposed && (near.length || h.hp < h.maxHp*0.7) ||
        peel && h.hp < h.maxHp*0.5) && fc();
    }
    if (barrier) {
      const missile = incoming();
      return missile && fc(undefined,offset(here,missile.position,80),Infinity);
    }
    const global = part('P16');
    if (global?.effect.kind === 'ally_arrival') {
      const fight = ctx.allies.find(a => a.hp && a.hp < a.maxHp*0.8 && foes.some(e => dist(a.position,e.position) <= global.radius+150));
      return fight && fc(fight);
    }
    if (global?.effect.kind === 'beam') {
      const assist = foes.find(e => gapTo(e) <= global.range &&
        (executes(slot,e) || ctx.allies.some(a => a.hp && dist(a.position,e.position) <= a.stats.attackRange+150)));
      if (assist && shot(slot,assist)) return true;
    }
    const aid = part('P17'), primary = skill.primitives[0];
    if (aid && skill.targeting === 'self') {
      const allyHurt = aid.radius > 1 && ctx.allies.some(a => a.hp && a.hp < a.maxHp*0.5 && gapTo(a) <= aid.radius);
      const threat = target && gapTo(target) <= max(350,ar+160,
        ...skill.primitives.map(p => p.radius || 0));
      return (allyHurt || (aid.mode === 'heal' ? h.hp < h.maxHp*0.65 : threat)) && fc();
    }
    let team = skill.targetTeam;
    if (!team && aid) {
      if (primary.id === 'P17') team = skill.targeting === 'unit' && part('P04') ? 'either' : 'ally';
      else if (primary.id === 'P27' || (primary.id === 'P07' && skill.targeting === 'unit')) team = 'ally';
      else if (aid.radius > 1 && (primary.id === 'P02' || primary.id === 'P07')) team = 'either';
    }
    if (team === 'ally' || team === 'either') {
      const range = reach(slot);
      const leapHome=lolRules && primary.id==='P07' && !order.atShop && !order.returningToShop &&
        !(action.move?.mode==='path_to' && inFountain(action.move.target));
      const safeAtHome=a=>leapHome && inFountain(a.position) && !threatenedAt(a.position) && !threatenedAt(here);
      const friend = ctx.allies.reduce((best,a) => a.hp && a.hp < a.maxHp*0.5 && gapTo(a)<=range && !safeAtHome(a) &&
        (!best || a.hp/a.maxHp < best.hp/best.maxHp) ? a : best, undefined);
      if (friend && fc(friend)) return true;
      if (team === 'ally') {
        // Protect the isolated caster.
        const protectsSelf = skill.targeting === 'unit' && (part('P18') || part('P28') ||
          part('P29') || primary.id === 'P17' && aid.mode === 'shield');
        return protectsSelf && h.hp < h.maxHp*0.5 && fc(h);
      }
    }
    if (!target) return false;
    if (recast(slot) && follow?.followup.kind === 'dash_to_mark') {
      if (lolRules && follow.trigger === 'cast') {
        const lim = cid === 'camille' ? 820 : 750;
        const fin = engage.filter(e => gapTo(e) <= lim).sort((a,b) => a.hp-b.hp)[0];
        return fin && fc(fin,fin.position,lim);
      }
      const marked = engage.find(e => mark(e,null,cid+'_'+slot.toLowerCase())) ||
        engage.find(e => !e.marks && e.id === mem[slot+'Target']);
      return marked && fc(marked,marked.position,Infinity);
    }
    if (part('P15')) return foes.some(e => gapTo(e) <= reach(slot) && executes(slot,e) && fc(e));
    const charge = part('P20');
    if (charge) return fc(target,cluster(charge.radius,charge.range) || target.position);
    const pull = part('P21');
    if (pull) {
      if (pull.center === 'point') return fc(target,cluster(pull.radius,pull.range) || target.position);
      const center = pull.center === 'companion' ? companion('orb')?.position || here : here;
      return foes.some(e => dist(center,e.position) <= pull.radius) && fc(undefined,center,0,center);
    }
    const delayed = part('P30');
    if (delayed) return !mark(target,null,delayed.markId) && fc(target);
    const stacks = part('P22');
    if (stacks) {
      const range = reach(slot) || ar+43;
      const marked = engage.filter(e => gapTo(e) <= range)
        .sort((a,b) => mark(b,null,stacks.markId)-mark(a,null,stacks.markId))[0];
      return marked && fc(marked,marked.position,range);
    }
    const slam = part('P25');
    if (lolRules && primary === slam && slam?.radius && skill.targeting === 'direction') {
      const radius = slam.radius+${HERO_COLLISION_RADIUS};
      const near = foes.filter(e => gapTo(e) <= radius &&
        dist(here,{x:e.position.x+e.velocity.x*slam.castDelayTicks,y:e.position.y+e.velocity.y*slam.castDelayTicks}) <= radius);
      if (!near.length || sense.visibleEnemies.some(e => e.hp && gapTo(e)<=radius && order.protectedFoe?.(e))) return false;
      const prey = near.includes(target) ? target : near[0];
      const away = Math.atan2(prey.position.y-here.y,prey.position.x-here.x);
      let best = away, pins = 0;
      for (const turn of [0,1,-1,2,-2,3,-3,4]) {
        const angle = away+turn*Math.PI/4, dx = Math.cos(angle), dy = Math.sin(angle);
        const count = near.filter(e => wallBehind(e,slam,{x:e.position.x-dx*100,y:e.position.y-dy*100})).length;
        if (count > pins) { best = angle; pins = count; }
      }
      const peel = near.some(e => gapTo(e) <= (e.attackRange || 0)+${HERO_COLLISION_RADIUS} &&
        (h.hp < h.maxHp*0.65 || order.enemiesNear > order.alliesNear+1));
      if (!pins && near.length < 2 && !peel && !executes(slot,prey)) return false;
      return fc(prey,{x:clip(here.x+100*Math.cos(best)),y:clip(here.y+100*Math.sin(best))});
    }
    // Only wall slams require nearby terrain.
    if (slam && (primary.id === 'P25' || slam.wallSlamStunTicks || slam.wallDamage)) return gapTo(target) <= reach(slot) && (slam.pathKnockupTicks ||
      gapTo(target) < ar*0.65 || wallBehind(target,slam)) && fc(target);
    if (part('P29') || skill.resetsAutoAttack) {
      if (!h.attackCooldownTicks || h.attackWindupTicks || gapTo(target) > ar+80) return false;
      return fc(target,target.position,ar+80,here,true);
    }
    const form = part('P28'), gap = gapTo(target);
    if (form) {
      if (lolRules && skill.targeting === 'unit') return fc(target);
      if (lolRules && primary !== form && skill.targeting !== 'self') return shot(slot,target);
      if (!form.durationTicks && form.attackRange) {
        const active = h.transformedUntil > tick;
        const alternate = active ? mem.baseRange : form.attackRange;
        if (!alternate) return false;
        const cougar = lolRules && form.formId === 'cougar';
        const leap = cougar && h.skills.W.rank ? (mark(target,null,'hunted') ? 750 : 375) : 0;
        const switchRange = alternate > ar ? gap > max(ar+40,leap) && gap < alternate+200 :
          gap < alternate+60 || cougar && gap <= leap && safe(target.position) && h.hp > h.maxHp*0.4;
        if (cougar && !active && (h.hp < h.maxHp*0.4 || !safe(target.position))) return false;
        const recover = cougar && active && h.hp < h.maxHp*0.4 && h.skills.E.rank;
        if (!switchRange && !recover) return false;
        if (!active) mem.baseRange = ar;
        return fc();
      }
      return !(h.transformedUntil > tick) && gap <= (form.attackRange || max(ar+180,700)) && fc();
    }
    const pet = part('P27');
    if (pet) {
      const owned = companion(pet.companionKind);
      if (pet.command.kind === 'recall') return owned && gap < 430 && gapTo(owned) > 400 && fc();
      if (pet.command.kind === 'swap') return owned && safe(owned.position) && dist(owned.position,target.position)+150 < gap && fc();
      if (pet.command.kind === 'attach') return fc(pet.command.target === 'ally' ? ally || h : h);
      if (pet.command.kind === 'spawn' && owned && dist(owned.position,target.position) < 120) return false;
      // Place mobile pets within cast range.
      const pursuit = pet.command.kind === 'spawn' && pet.companionKind === 'pet' && skill.targeting === 'point' &&
        (cid === 'malzahar' && slot === 'W' ? 1000 : cid === 'ivern' && slot === 'R' ? 900 : 0);
      if (lolRules && pursuit && gap > reach(slot)) {
        const landing = offset(here,target.position,reach(slot)-1);
        return dist(landing,target.position) <= pursuit && safe(landing) && ctx.nav.isWalkable(landing) &&
          fc(undefined,landing);
      }
      return fc(target);
    }
    if (skill.targeting === 'self' && !reach(slot)) return gap <= ar+160 && fc();
    return shot(slot,target);
  }
  function sequence(orderSlots,allowed,target = enemy) {
    const slots = Array.from(orderSlots);
    const choices = allowed ? slots.filter(slot => allowed.includes(slot)) : preferences[cid] || slots;
    return choices.some(slot => (recast(slot) || h.skills[slot].stage > 0) && use(slot,target)) ||
      choices.some(slot => use(slot,target));
  }
  return {ctx,h,here,tick,kit,sense,action,mem,order,foes,enemy,enemyDistance:enemy ? gapTo(enemy) : Infinity,ally,companion,primitive,recast,ready,stage,reach,
    cast,shot,aa,mark,cluster,incoming,threatens,executes,use,sequence,dist,gapTo,offset,hitsLine,safe,wallBehind,inFountain,threatenedAt};
};
Object.assign(module.exports,{threatens,movementLocked,mobilityBlocked,offset,dist,walkTo,stopMove,slots,summoner});
module.exports.channel = (ctx,action,order,mem) => {
  const h = ctx.self, previous = mem.channel;
  const slot = slots.find(k => h.skills[k].charging ||
    (k === previous?.slot && h.skills[k].charging === undefined));
  if (!slot) { delete mem.channel; return false; }
  const parts = ctx.myHeroSpec[slot].primitives;
  // Galio's taunt widens during its charge.
  if (h.lolRules && h.championId === 'galio' && slot === 'W' && h.skills.W.charging) {
    const taunt = parts.find(p => p.id === 'P06' && p.control.kind === 'taunt');
    if (taunt) {
      const elapsed = h.skills.W.chargeTicks;
      const reach = 200+round((taunt.range-200)*max(0,min(1,(elapsed-1)/39)));
      const target = ctx.sense.visibleEnemies.find(e => e.hp > 0 && dist(h.position,e.position) <= reach);
      delete action.cast;
      if (elapsed >= 1 && target) action.cast = {slot,targetUnitId:target.id,targetPos:target.position};
      return true;
    }
  }
  const p = parts.find(part => part.id === 'P11');
  if (previous?.slot !== slot) mem.channel = {slot,tick:ctx.tick};
  const elapsed = h.skills[slot].chargeTicks ?? ctx.tick-mem.channel.tick;
  if (!p || (h.skills[slot].charging === undefined && elapsed > p.maxChargeTicks)) {
    delete mem.channel; return false;
  }
  const fixed = h.lolRules && (h.championId === 'sion' && slot === 'Q' || p.minRange >= p.range-30);
  if (fixed) {
    action.move = stopMove();
    delete action.cast;
  }
  if (elapsed >= p.minChargeTicks) {
    const fraction = min(1,(elapsed-p.minChargeTicks)/max(1,p.maxChargeTicks-p.minChargeTicks));
    const reach = p.minRange+round((p.range-p.minRange)*fraction);
    const foes = ctx.sense.visibleEnemies.filter(e => e.hp > 0 && !order.protectedFoe?.(e));
    const choices = [foes.find(e => e.id === previous?.targetId),order.focus,...foes,order.target].filter(t => t?.hp > 0 && !(t.seatId && order.protectedFoe?.(t)));
    const target = choices.find(t => dist(h.position,t.position) <= reach) || choices[0];
    if (fixed && target && dist(h.position,target.position) <= p.range-65 && elapsed < min(20,p.maxChargeTicks-2)) {
      const lethal = foes.some(e => dist(h.position,e.position) <= (e.attackRange || 175)+85 &&
        h.hp+h.shield <= (e.attackDamage || 0)*100/(100+max(0,h.stats.armor)));
      if (!lethal) return true;
    }
    const releaseNow = elapsed >= p.maxChargeTicks-1;
    const aim = target?.position || previous?.point || (releaseNow && (order.anchor || h.position));
    if (aim && (dist(h.position,aim) <= reach || releaseNow)) {
      action.cast = {slot,targetPos:aim,...(target && {targetUnitId:target.id})};
      delete mem.channel;
    }
  }
  return true;
};
module.exports.walk = (f,target) => {
  const {h,order,action,ctx,here,offset,safe,dist,gapTo} = f;
  if (!target || action.cast?.slot === 'AA' || !h.lolRules && !h.attackCooldownTicks) return;
  if (h.attackWindupTicks) { action.move = stopMove(); return; }
  const step = h.stats.moveSpeed/10, point = target.position;
  const gap = gapTo(target), range = h.stats.attackRange;
  if (gap > range && h.lolRules && order.defense && action.intentTag === '守卫高地' &&
      target.id !== order.target?.id) return;
  const supported = u => ctx.allies.some(a => a.hp > 0 && dist(a.position,u.position) <= a.stats.attackRange+220);
  // Check the first chase step against enemy attack ranges.
  if (order.farmThreatPad && order.target?.lane && 'incomingMinionDamagePerTick' in order.target &&
      gap>range+43 && gap<=max(1150,range+450) && !action.cast && !action.instantCast &&
      order.enemiesNear>=order.alliesNear &&
      !supported(target)) {
    const waveGap=e=>order.enemiesNear>order.alliesNear && e.id===order.focus?.id ? order.waveThreatGap || 0 : 0;
    const margin=e=>max(e.attackRange+order.farmThreatPad,waveGap(e));
    const threats=order.enemies.filter(e=>e.hp && (order.enemiesNear>order.alliesNear || e.attackRange>range) &&
      gapTo(e)<=margin(e)+step+1);
    const exposed=move=>{
      if (!move || (move.mode!=='path_to' && move.mode!=='step_dir')) return false;
      const goal=move.mode==='path_to' ? move.target : {x:here.x+move.dir.x,y:here.y+move.dir.y};
      const leg=move.mode==='path_to' ? ctx.nav.findPath(here,goal)[0] : goal;
      if (!leg) return true;
      const next=offset(here,leg,move.mode==='step_dir' ? step : min(step,dist(here,leg)));
      return threats.some(e=>dist(next,e.position)<min(gapTo(e),margin(e)));
    };
    if (threats.length && exposed(walkTo(point))) {
      if (exposed(action.move)) {
        const back=order.retreat || order.fountain;
        const withdraw=back && walkTo(back);
        action.move=order.waitingUnderFire?.(ctx) && withdraw && dist(here,back)>90 &&
          safe(back) && !exposed(withdraw) ? withdraw : stopMove();
      }
      return;
    }
  }
  const task = order.target;
  if (h.lolRules && task?.hp > 0 && !task.seatId && gap > range+43+step &&
      action.move?.mode === 'path_to' && !supported(target)) {
    const taskGap = gapTo(task);
    const goal = action.move.target;
    const awayFromTask = (point.x-here.x)*(goal.x-here.x)+(point.y-here.y)*(goal.y-here.y) < 0;
    const finish = gap <= range+220 && (target.hp < target.maxHp*0.30 || target.hp <= h.stats.attackDamage*3);
    const unsafeApproach = task.lane && order.farmThreatPad && order.enemiesNear >= order.alliesNear &&
      target.attackRange > range && range+43 < target.attackRange+order.farmThreatPad;
    if (awayFromTask && !finish && (taskGap < gap || supported(task) || unsafeApproach)) return;
  }
  if (!h.attackCooldownTicks) {
    if (gap > range+35 && gap <= max(1150,range+450) && safe(point))
      action.move = walkTo(point);
    return;
  }
  const baseMove = action.move;
  if (range >= 400 && gap < range-40 && safe(offset(here,point,-max(12,step))))
    action.move = {mode:'step_dir',dir:{x:here.x-point.x,y:here.y-point.y}};
  else if (gap > range && gap <= max(900,range+350) && safe(point)) action.move = walkTo(point);
  if (h.lolRules && range >= 400 && order.target?.seatId && action.move?.mode === 'path_to') {
    const goal = action.move.target, spacing = range-35;
    const threats = order.enemies.filter(e => e.hp > 0 && e.attackRange < 400 && gapTo(e) <= spacing+step+1);
    if (threats.length && (goal.x === point.x && goal.y === point.y ||
        goal.x === order.target.position.x && goal.y === order.target.position.y)) {
      const leg = ctx.nav.findPath(here,goal)[0] || goal;
      const next = offset(here,leg,min(step,dist(here,leg)));
      // Preserve the previous kite step.
      if (threats.some(e => dist(next,e.position) < min(spacing,gapTo(e))))
        action.move = baseMove?.mode === 'step_dir' ? baseMove : stopMove();
    }
  }
};`;

// Slot orders are preferences. Every attempt still checks the currently observed kit,
// range, resource, recast/charge state and the target required by its primitive.
const starPriorities: Record<string, string> = {
  garen: 'RQEW', ornn: 'RQEW', renekton: 'RWQE', riven: 'RQWE',
  jarvan_iv: 'EQRW', amumu: 'QRWE', ahri: 'EQWR', annie: 'RQWE',
  xerath: 'EWQR', ashe: 'RWQE', jinx: 'EWRQ', lucian: 'EQWR',
  jhin: 'WQER', blitzcrank: 'QERW', braum: 'EQWR', alistar: 'WQER',
};
const flows: Record<ChampionArchetype, string> = {
  juggernaut: `if (f.h.resourceType === 'fury' && f.h.resource >= f.h.maxResource/2 && f.enemy &&
      f.enemyDistance <= f.h.stats.attackRange+100 && (!allowed || allowed.includes('W')) && f.use('W')) return;
    return f.sequence('RWEQ',allowed);`,
  diver: "return f.sequence(f.cluster(240,1000) ? 'REQW' : 'QEWR',allowed);",
  assassin_shadow: "return f.sequence(f.h.hp < f.h.maxHp*0.4 ? 'WRQE' : 'RWEQ',allowed);",
  artillery_mage: `if (f.enemy && f.enemyDistance > 1300 && (!allowed || allowed.includes('R')) && f.use('R')) return;
    return f.sequence('QERW',allowed);`,
  control_orb: "return f.sequence(f.companion('orb') ? 'RWQE' : 'QEWR',allowed);",
  skirmisher_wind: "return f.sequence('RWQE',allowed);",
  hyper_adc: `const mark = f.kit.passive.effect.primitive;
    const prey = f.foes.find(e => f.mark(e,/silver|plasma|bolt/i,mark?.markId) >= (mark?.maxStacks || 3)-1 &&
      f.gapTo(e) <= f.h.stats.attackRange+43);
    if ((f.h.championId === 'lucian' || f.h.championId === 'samira' && (f.h.stacks?.samira_last_source || 0) !== 1 && (f.h.stacks?.style || 0) < 6) && f.aa(prey || f.enemy)) return;
    return f.sequence('QREW',allowed,prey || f.enemy) || f.aa(prey || f.enemy);`,
  poke_adc: `if (f.h.resourceType === 'ammo' && f.h.resource === 1) {
      const fourth = f.foes.filter(e => f.gapTo(e) <= f.h.stats.attackRange+43)
        .sort((a,b) => a.hp/a.maxHp-b.hp/b.maxHp)[0];
      if (f.aa(fourth)) return;
    }
    return f.sequence(f.enemy && f.enemyDistance < 350 ? 'EWQR' : 'RQWE',allowed);`,
  hook_engage: "return f.sequence(f.recast('Q') ? 'QERW' : 'WQER',allowed);",
  enchanter: "return f.sequence(f.ally ? 'WERQ' : 'QEWR',allowed);",
};

const signatures: Record<keyof typeof M1_ARCHETYPES, string> = {
  darius: `const {h,enemy:e,enemyDistance:d}=f;
  const bleed = f.primitive('R','P22') || f.kit.passive.effect.primitive;
    if (!e) return;
    const kill = f.ready('R') && f.foes.find(t => f.gapTo(t) <= f.reach('R') && f.executes('R',t));
    if (kill && f.cast('R',kill)) return;
    if (!f.primitive('R','P15') && f.mark(e,/bleed|hemorrhage|darius/i,bleed?.markId) >= 5 && f.cast('R',e)) return;
    if (d > h.stats.attackRange+43 && f.cast('E',e)) return;
    if (f.aa(e)) return;
    if (h.attackCooldownTicks && d <= h.stats.attackRange+65 && f.cast('W',e,e.position,h.stats.attackRange+65,f.here,true)) return;
    const ring = f.primitive('Q','P05');
    if (ring && d <= ring.radius && f.cast('Q',e,e.position,ring.radius)) {
      const edge = f.offset(e.position,f.here,(ring.radius+ring.innerRadius)/2);
      if (f.safe(edge)) f.action.move = {mode:'path_to',target:edge};
    }`,
  malphite: `const {enemy:e}=f;
  const r = f.primitive('R','P20');
    const clump = e && f.cluster(r?.radius || 280,f.reach('R'));
    if (clump && f.cast('R',undefined,clump)) return;
    if (e && (e.hp < e.maxHp*0.65 || f.ctx.allies.some(a => a.hp && f.dist(a.position,e.position) < 850)) && f.cast('R',e)) return;
    return flow(f,'EWQ');`,
  aatrox: `const {h,enemy:e,enemyDistance:d}=f;
  if (!e) return;
    if (!h.skills.Q.stage && !(h.transformedUntil > f.tick) && d < 750 &&
        (d <= 500 || f.cluster(450,800) || h.hp < h.maxHp*0.65) && f.cast('R')) return;
    const stage = f.stage('Q');
    if (stage && f.ready('Q')) {
      const zone = stage.sweetSpot?.geometry || stage.geometry;
      const ideal = zone.forwardOffset ?? ((zone.innerRadius + zone.radius)/2 || (zone.range || zone.radius)*0.8);
      const desired = f.offset(e.position,f.here,ideal);
      const dash = f.primitive('E','P07')?.dashDistance || 300;
      if (d <= f.reach('Q') + dash && Math.abs(d-ideal) > 65 && f.safe(desired)) {
        const landing = f.offset(f.here,desired,Math.min(dash,f.dist(f.here,desired)));
        if (f.ctx.nav.isWalkable(landing)) f.cast('E',undefined,landing,dash+1,f.here,true);
        f.action.move = {mode:'path_to',target:desired};
      }
      if (f.cast('Q',e,e.position,f.reach('Q')+(f.action.instantCast ? dash : 0))) return;
    }
    return flow(f,'WQ');`,
  lee_sin: `const {h,enemy:e,enemyDistance:d}=f;
  if (!e) return;
    if (f.recast('Q')) {
      const tagged = f.foes.find(t => f.mark(t,/sonic|resonat|blindmonk|lee.*q/i));
      if (tagged && f.cast('Q',tagged,tagged.position,1300)) return;
    }
    const other = f.foes.find(t => t.id !== e.id && f.dist(t.position,e.position) < 900);
    if (other && d <= 375 && f.ready('R')) {
      const line = {x:e.position.x-f.here.x,y:e.position.y-f.here.y};
      if (f.hitsLine(e.position,line,other.position,900,180) && f.cast('R',e,e.position,375)) return;
      const behind = f.offset(other.position,e.position,f.dist(other.position,e.position)+160);
      const ward = f.sense.wards.find(w => w.side === (h.seatId[0] === 'B' ? 'blue':'red') && f.dist(w.position,behind) < 140);
      if (ward && f.cast('W',ward,ward.position,700)) return;
      if (!ward && h.wardCharges && !h.wardCooldownTicks && f.ready('W') && f.dist(f.here,behind) <= 600 &&
          f.ctx.nav.isWalkable(behind) && f.safe(behind)) { f.action.cast = {slot:'WARD',targetPos:behind}; return; }
    }
    if (!f.recast('Q') && f.shot('Q',e)) return;
    if (d <= 375 && (f.executes('R',e) || h.hp < h.maxHp*0.5 || other || f.ctx.allies.some(a =>
      a.championId === 'yasuo' && a.hp && a.skills.R.rank && !a.skills.R.cooldownTicks)) && f.cast('R',e)) return;
    return flow(f,'E');`,
  pyke: `const {enemy:e,enemyDistance:d}=f;
  const kill = f.foes.find(t => f.executes('R',t) && f.gapTo(t) <= f.reach('R'));
    if (kill) {
      const delay = f.primitive('R','P15')?.castDelayTicks || 0;
      const aim = f.offset(kill.position,{x:kill.position.x+kill.velocity.x,y:kill.position.y+kill.velocity.y},
        Math.min(160,Math.hypot(kill.velocity.x,kill.velocity.y)*delay));
      if (f.cast('R',kill,aim) || f.cast('R',kill)) return;
    }
    if (!e) return;
    if (d <= 370 && f.cast('E',e,f.offset(f.here,e.position,d+90),550)) return;
    if (f.shot('Q',e)) return;
    return flow(f,'W');`,
  yasuo: `const {h,enemy:e,enemyDistance:d}=f;
  const airborne = f.foes.find(t => t.airborneTicks > 0 && f.gapTo(t) <= f.reach('R'));
    if (airborne && f.cast('R',airborne)) return;
    const incoming = f.incoming();
    if (incoming && f.cast('W',undefined,f.offset(f.here,incoming.position,80),Infinity)) return;
    if (!e) return;
    if (h.skills.Q.stage === 2 && f.shot('Q',e)) return;
    if (f.primitive('E','P07') && !f.mark(e,null,'sweeping_blade') && d > h.stats.attackRange+43 &&
      d < f.reach('E') && f.cast('E',e)) {
      if (f.ready('Q')) f.cast('Q',e,e.position,f.reach('E'),f.here,true);
      return;
    }
    return flow(f,'QE');`,
  orianna: `const {enemy:e}=f;
  const ball = f.companion('orb')?.position || f.here;
    const around = radius => f.foes.filter(t => f.dist(ball,t.position) <= radius);
    const caught = around(f.primitive('R','P21')?.radius || 410);
    if ((caught.length >= 2 || caught.some(t => t.hp < t.maxHp*0.6)) && f.cast('R',undefined,ball,0,ball)) return;
    if (around(f.reach('W') || 250).length && f.cast('W',undefined,ball,0,ball)) return;
    const center = e && f.cluster(320,f.reach('Q'));
    if (e && f.cast('Q',e,center || e.position)) return;
    if (f.ally) f.cast('E',f.ally);`,
  zed: `const {h,enemy:e,enemyDistance:d}=f;
  const shadows = (f.sense.companions || []).filter(c => c.owner === h.seatId && c.kind === 'shadow' &&
      (c.expiresTick === undefined || c.expiresTick > f.tick));
    const closest = (point,list) => list.reduce((best,c) => !best || f.dist(c.position,point) < f.dist(best.position,point) ? c : best,undefined);
    if (h.hp < h.maxHp*0.38) {
      for (const slot of 'WR') {
        if (!f.recast(slot)) continue;
        const anchor = f.mem[slot+'Anchor'], shade = anchor ? closest(anchor,shadows) : shadows.length === 1 && shadows[0];
        if (shade && f.safe(shade.position) && f.foes.every(t => f.dist(shade.position,t.position) > f.gapTo(t)) &&
            f.cast(slot,undefined,shade.position,Infinity)) return;
      }
    }
    if (!e) return;
    if (!f.recast('W') && f.cast('W',e)) { f.mem.WAnchor = {x:e.position.x,y:e.position.y}; return; }
    if (!f.recast('R') && !f.mark(e,/death.*mark|zed.*r/i,f.primitive('R','P30')?.markId) && f.cast('R',e)) {
      f.mem.RAnchor = {x:f.here.x,y:f.here.y}; return;
    }
    const shadow = closest(e.position,shadows);
    const origin = shadow && f.dist(shadow.position,e.position) < d ? shadow.position : f.here;
    if (f.cast('Q',e,e.position,f.reach('Q'),origin)) return;
    f.cast('E',e,e.position,f.reach('E'),origin);`,
  vayne: `const {h,enemy:e,enemyDistance:d}=f;
  const slam = f.primitive('E','P25');
    const range = f.reach('E')+(h.lolRules ? ${HERO_COLLISION_RADIUS} : 0);
    const pin = slam && f.ready('E') && f.foes.find(t => f.gapTo(t) <= range && f.wallBehind(t,slam));
    if (pin && f.cast('E',pin,pin.position,range)) return;
    if (h.lolRules && slam && f.ready('E')) {
      const threat = f.foes.find(t => {
        const gap = f.gapTo(t), reach = (t.attackRange || 0)+${HERO_COLLISION_RADIUS};
        const closing = gap && ((f.here.x-t.position.x)*t.velocity.x+(f.here.y-t.position.y)*t.velocity.y)/gap;
        return t.attackRange && t.attackRange < h.stats.attackRange && gap <= f.reach('E')+${HERO_COLLISION_RADIUS} &&
          gap <= reach+Math.max(0,closing)*(slam.castDelayTicks+1);
      });
      if (threat && f.cast('E',threat,threat.position,f.reach('E')+${HERO_COLLISION_RADIUS})) return;
    }
    if (!e) return;
    const silver = f.primitive('W','P22');
    const prey = f.foes.find(t => f.mark(t,/silver|vayne.*w/i,silver?.markId) >= 2 && f.gapTo(t) <= h.stats.attackRange+43) || e;
    const length = f.primitive('Q','P07')?.dashDistance || 300;
    if (slam && f.ready('E') && f.ready('Q') && d <= f.reach('E')+length) {
      // Look for a nearby wall before spending Tumble or starting an attack windup.
      for (const [dx,dy] of [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]]) {
        const ray = {x:prey.position.x+dx,y:prey.position.y+dy};
        const wall = f.offset(prey.position,ray,slam.knockbackDistance);
        if (f.ctx.nav.isWalkable(wall)) continue;
        const flank = f.offset(prey.position,ray,50-f.reach('E'));
        const land = f.offset(f.here,flank,Math.min(length,f.dist(f.here,flank)));
        if (f.dist(land,prey.position) <= f.reach('E') && f.safe(land) && f.ctx.nav.isWalkable(land) &&
            f.wallBehind(prey,slam,land) && f.cast('Q',undefined,land,length+1,f.here,true)) return;
      }
    }
    if (f.aa(prey)) return;
    if (h.attackCooldownTicks && f.ready('Q') && d <= h.stats.attackRange+200) {
      const side = {x:f.here.x-(prey.position.y-f.here.y),y:f.here.y+(prey.position.x-f.here.x)};
      const landings = [length,-length].map(n => f.offset(f.here,side,n)).filter(p => f.safe(p) && f.ctx.nav.isWalkable(p));
      const setup = slam && f.ready('E') && landings.find(p => f.dist(p,prey.position) <= f.reach('E') && f.wallBehind(prey,slam,p));
      const landing = setup || landings[0];
      if (landing && f.cast('Q',undefined,landing,length+1,f.here,true)) return;
    }
    if (!(h.transformedUntil > f.tick) && d < 650) f.cast('R');`,
  caitlyn: `const {h,enemy:e,enemyDistance:d}=f;
  if (!e) return;
    if (d < 410 && f.shot('E',e)) return;
    const kill = f.ready('R') && f.foes.find(t => f.gapTo(t) > h.stats.attackRange+100 &&
      f.gapTo(t) <= f.reach('R') && (f.executes('R',t) || t.hp < t.maxHp*0.52));
    if (kill && f.cast('R',kill)) return;
    const trapped = f.sense.companions?.some(c => c.owner === h.seatId && c.kind === 'trap' && f.dist(c.position,e.position) < 130);
    if (!trapped && (h.skills.W.charges ?? 1) > 0 && f.cast('W',undefined,e.position)) return;
    return flow(f,'Q');`,
  thresh: `const {h,enemy:e}=f;
  const rescue = f.ally || (e && f.ctx.allies.find(a => a.hp && a.hp < a.maxHp*0.8 &&
      f.gapTo(a) > 150 && f.dist(a.position,e.position) < 550));
    if (rescue && !f.companion('lantern')) {
      const inSafeFountain=h.lolRules && f.inFountain(rescue.position) && !f.threatenedAt(rescue.position);
      if (!inSafeFountain && f.cast('W',rescue)) return;
    }
    if (!e) return;
    if (f.recast('Q')) {
      const hooked = f.foes.find(t => f.mark(t,/thresh_q|hook|deathsentence/i)) || f.foes.find(t => !t.marks && t.id === f.mem.qTarget);
      if (hooked && f.cast('Q',hooked,hooked.position,1500)) return;
    } else if (f.shot('Q',e)) { f.mem.qTarget = e.id; return; }
    return flow(f,'ER');`,
  lux: `const {enemy:e}=f;
  if (!e) return;
    const bound = f.foes.find(t => f.mark(t,/lightbinding|bound|lux.*q/i) ||
      (t.id === f.mem.qTarget && f.mark(t,/illumination|lux.*passive|lightstruck/i)));
    if (bound) {
      if ((f.mem.eTarget !== bound.id || f.tick-f.mem.eTick > 20) && f.cast('E',bound)) {
        f.mem.eTarget = bound.id; f.mem.eTick = f.tick; return;
      }
      if (f.cast('R',bound)) return;
    }
    if (f.shot('Q',e)) { f.mem.qTarget = e.id; return; }
    if (f.executes('R',e) && f.cast('R',e)) return;
    return flow(f,'EW');`,
};

// Stationary channel protection, QSS/Cleanse + Zhonya/Flash survival combos, active items, and sustain.
const survivalModule = `const {min,max,round,hypot,abs} = Math;
const fight = require('./teamfight');
const {offset:toward,dist,walkTo,stopMove,summoner}=fight;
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
  const foes = ctx.sense.visibleEnemies.filter(e => e.hp > 0), stop = {move:stopMove()};
  const lethal = foes.find(e => dist(h.position,e.position) <= (e.attackRange || 175)+85 &&
    h.hp+h.shield <= (e.attackDamage || 0)*100/(100+max(0,h.stats.armor)));
  const side = h.seatId[0] === 'B' ? 'blue' : 'red';
  const hitAt=p=>ctx.sense.activeSkillshots.some(s=>fight.threatens(s,side,p,8));
  // Incoming spell damage is unknown.
  const imminent = h.hp+h.shield <= h.maxHp*0.20 && hitAt(h.position);
  const cantItem=ccLocked(h);
  if (lethal || imminent) {
    if (!cantItem && h.inventory.some(i => i?.itemId === 'zhonya_hourglass' && !i.cooldownTicks))
      return {...stop,instantCast:activate('zhonya_hourglass')};
    const shieldSpell=!(h.suppressedTicks || h.tauntedTicks || h.polymorphedTicks) && summoner(h,['barrier','heal']);
    if (shieldSpell) return {...stop,instantCast:{slot:shieldSpell}};
    const flash=!cantItem && !h.rootedTicks && !h.grounded && summoner(h,['flash']);
    if (flash) {
      let landing, best = -Infinity;
      for (let i=0;i<8;i++) {
        const angle = i*Math.PI/4, point = {x:h.position.x+round(400*Math.cos(angle)),y:h.position.y+round(400*Math.sin(angle))};
        if (point.x < 0 || point.y < 0 || point.x > ${MAP_SIZE} || point.y > ${MAP_SIZE} || !ctx.nav.isWalkable(point) ||
            ctx.sense.structures.some(t => t.side !== side && t.kind === 'turret' && t.hp > 0 && dist(t.position,point) <= 850) ||
            hitAt(point)) continue;
        const clearance = foes.reduce((best,e) => min(best,dist(e.position,point)-(e.attackRange || 175)),Infinity);
        if (lethal && clearance <= 85) continue;
        if (!landing || clearance > best) { best = clearance; landing = point; }
      }
      if (landing) return {...stop,instantCast:{slot:flash,targetPos:landing}};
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
    // Rank five bypasses the normal retreat check for the duration of the channel.
    // Preserve the finish on a low objective and do not infer hidden monster aggro.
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
    if (lotus && !foes.some(t => dist(h.position,t.position) <= lotus.radius+${HERO_COLLISION_RADIUS})) return;
  }
  return stop;
}
function applySurvivalAndActives(ctx,action,order) {
  const h = ctx.self;
  if (!h.lolRules || !h.hp || action.shopOp || h.stasisTicks > 0) return;
  const here = h.position, d = order.dist;
  const gapTo = unit => d(here,unit.position);
  const item = id => h.inventory.find(i => i && i.itemId === id && !i.cooldownTicks);
  const summ=sp=>summoner(h,[sp]);
  const sup = h.suppressedTicks > 0, cc = sup || h.stunnedTicks > 0 || h.tauntedTicks > 0 || h.polymorphedTicks > 0;
  const air = h.airborneTicks > 0, sil = h.silencedTicks > 0, root = h.rootedTicks > 0;
  const cantItem = cc || air || sil, cantFlash = cantItem || root || !!h.grounded;
  const freeSumm = !sup && !(h.tauntedTicks > 0) && !(h.polymorphedTicks > 0);
  const foes = ctx.sense.visibleEnemies.filter(e => e.hp > 0);
  const nearFoe = foes.reduce((b,e) => { const g = gapTo(e); return g <= 750 && (!b || g < gapTo(b)) ? e : b; }, 0);
  const shot = ctx.sense.activeSkillshots.some(s => fight.threatens(s,order.side,here,6));
  const twr = !!(order.aggroTurrets?.length && h.hp + h.shield < h.maxHp * 0.34);
  const eff = h.hp + h.shield, crit = (eff < h.maxHp * 0.22 && (nearFoe || shot || twr)) || (eff < h.maxHp * 0.35 && (shot || twr));
  let cleared = false;
  if (!order.secure && (nearFoe || shot || twr || order.threatened || eff < h.maxHp * 0.65)) {
    const need = cc || (root && eff < h.maxHp * 0.55) || (sil && eff < h.maxHp * 0.45);
    const qss = need && (item('quicksilver_sash') || item('mercurial_scimitar'));
    const cln = need && !sup && summ('cleanse');
    if (qss) { action.cast = activate(qss.itemId); cleared = true; }
    else if (cln) { action.cast = {slot:cln}; cleared = true; }
  }
  const canItem = !cantItem || (cleared && !air), canFlash = !cantFlash || (cleared && !air && !h.grounded);
  if (!order.secure && !action.instantCast && crit) {
    const z = item('zhonya_hourglass'), bar = summ('barrier'), heal = summ('heal');
    const def = item('locket') || item('gargoyle_plate'), fl = summ('flash');
    if (z && canItem) { action.instantCast = activate('zhonya_hourglass'); if (h.recallTicksRemaining) action.move = stopMove(); }
    else if (bar && freeSumm) action.instantCast = {slot:bar};
    else if (heal && freeSumm) action.instantCast = {slot:heal};
    else if (def && canItem) action.instantCast = activate(def.itemId,here);
    else if (fl && canFlash && (nearFoe || twr)) {
      const aw = nearFoe ? nearFoe.position : order.aggroTurrets[0].position;
      const land = toward(here,aw,-400);
      if (ctx.nav.isWalkable(land) && order.safeLanding(land)) action.instantCast = {slot:fl,targetPos:land};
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
      if (st.charges===0 || h.championId==='taric' && s==='Q' && h.stacks?.starlightCharges===0) continue;
      const cost=sp.manaCostByRank?.[st.rank-1] || 0, avail=h.resourceType==='ammo' ? h.mana : h.resource ?? h.mana;
      if (h.resourceType!=='none' && (avail<cost || (!h.resourceType || h.resourceType==='mana') && h.hp>h.maxHp*0.35 && avail-cost<h.maxMana*0.25)) continue;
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
module.exports = { activate,ccLocked, holdStationaryChannel, applySurvivalAndActives, applySustainAndToggles };`;

// Brush/pit ward placement, sweeper control, Herald release, and safe enemy ward clearing.
const visionModule = `const {activate}=require('./survival'), {walkTo,stopMove,offset}=require('./teamfight');
const {min,max,abs,hypot} = Math;
const wardSites = ${JSON.stringify([...RIFT_MAP_SPEC.brushes.map(b => ({
  x: Math.round(b.polygon.reduce((n,p) => n+p.x,0)/b.polygon.length),
  y: Math.round(b.polygon.reduce((n,p) => n+p.y,0)/b.polygon.length),
})), RIFT_MAP_SPEC.pits.dragon.center, RIFT_MAP_SPEC.pits.baron.center].map(p=>[p.x,p.y]))}.map(([x,y])=>({x,y}));
function wardBlocked(ctx,action,o) {
  const h=ctx.self;
  if (action.intentTag==='脱战补给' || o.lanePhase && o.waveToCollect && o.holdForFarm &&
      o.role!=='support' && action.move?.mode==='path_to') return true;
  return !h.lolRules || !h.hp || h.attackWindupTicks || h.recallTicksRemaining || h.castLockTicksRemaining>0 ||
    action.shopOp || action.cast || action.instantCast || action.move?.mode==='recall' ||
    o.laneDisengage || o.towerEscape || o.returningToShop || o.secure || o.pitMode ||
    ['Q','W','E','R'].some(k => h.skills[k].charging);
}
function clearWard(ctx,action,o,mem) {
  const h=ctx.self, here=h.position, d=o.dist;
  if (wardBlocked(ctx,action,o)) return;
  if (o.defense || o.threatened || o.target?.kind==='nexus' ||
      (o.holdForFarm && o.role!=='support') || h.resourceType==='ammo' && !h.resource) return;
  const range=h.stats.attackRange+36, approach=o.role==='support' || o.role==='jungle' || h.sweeperTicksRemaining>0;
  const approachDistance=approach ? (o.role==='support' && h.sweeperTicksRemaining && !o.focus ? 675 : 400) : 0;
  const unsafe=p=>ctx.sense.visibleEnemies.some(e=>e.hp && d(p,e.position)<=950);
  if (o.tower && !o.cover && d(here,o.tower.position)<=900 ||
      unsafe(here)) return;
  function reachable(ward) {
    if (!o.safeLanding(ward.position) || !ctx.nav.isWalkable(ward.position)) return false;
    const path=ctx.nav.findPath(here,ward.position);
    if (!path.length || !o.safeLanding(path[0])) return false;
    // Count the route up to attack range.
    let from=here, remaining=approachDistance;
    for (const to of path) {
      const dx=to.x-from.x, dy=to.y-from.y, length=hypot(dx,dy);
      if (!length) continue;
      const along=((ward.position.x-from.x)*dx+(ward.position.y-from.y)*dy)/length;
      const step=max(0,min(along,length,remaining))/length;
      if (hypot(from.x+dx*step-ward.position.x,from.y+dy*step-ward.position.y)<=range) return true;
      if (length>=remaining) break;
      remaining-=length; from=to;
    }
    return false;
  }
  let ward, gap=Infinity;
  for (const candidate of ctx.sense.wards) {
    const distance=d(here,candidate.position);
    if (candidate.side===o.side || distance>=gap || distance>range+approachDistance ||
        unsafe(candidate.position)) continue;
    if (distance>range && Object.values(ctx.sense.lastSeenEnemies).some(e =>
        e.elapsedTicks<20 && d(candidate.position,e.position)<=950)) continue;
    if (distance<=range ? h.attackCooldownTicks && mem.clearWard!==candidate.id : !reachable(candidate)) continue;
    ward=candidate; gap=distance;
  }
  if (!ward) return;
  if (gap<=range) {
    action.move=stopMove();
    if (!h.attackCooldownTicks) action.cast={slot:'AA',targetUnitId:ward.id};
  } else action.move=walkTo(ward.position);
  mem.clearWard=ward.id;
  action.intentTag='排除敌方视野';
  return true;
}
function vision(ctx,action,o,mem) {
  const h=ctx.self, here=h.position, d=o.dist;
  if (wardBlocked(ctx,action,o)) {
    if (o.lanePhase && o.waveToCollect && o.holdForFarm && o.role!=='support' && action.move?.mode==='path_to')
      mem.farmMoveUntil=ctx.tick+20;
    return;
  }
  const escort=o.role==='support' && h.hp>=h.maxHp*0.6 && ctx.allies.some(a=>a.hp>a.maxHp*0.5 && d(a.position,here)<900);
  if (o.nearFountain || o.threatened && !escort || ctx.tick<(mem.checkWard || 0) ||
      ctx.sense.visibleEnemies.some(e => e.hp && d(here,e.position)<(escort ? max(500,e.attackRange+90) : 800))) return;
  mem.checkWard=ctx.tick+20;
  if (h.heraldEye && h.hp>h.maxHp*0.45 && !o.activePit && !o.defense) {
    const escort=ctx.sense.minions.find(m=>m.side===o.side && m.hp>0 && d(here,m.position)<=1000 &&
      o.knownTurrets.some(t=>(t.id.includes('-'+m.lane+'-') || t.id.includes('-gate-')) &&
        d(m.position,t.position)<=1750));
    if (escort) { action.cast={slot:'WARD',targetPos:escort.position}; return; }
  }
  let item=h.inventory.find(i => i && !i.cooldownTicks && (i.itemId==='control_ward' ||
    h.supportWardCharges>0 && (i.itemId==='runic_compass' || i.itemId==='bounty_of_worlds')));
  if (!item && (!h.wardCharges || h.heraldEye)) return;
  const wards=ctx.sense.wards, oracle=!h.heraldEye && h.trinket==='oracle_lens' && h.wardCharges>0;
  const dir=o.side==='blue'?1:-1, river=abs(here.x+here.y-${MAP_SIZE})<1600;
  const open=p=>ctx.nav.isWalkable(p) && !wards.some(w=>w.side===o.side && d(w.position,p)<min(850,w.visionRadius)) &&
    !ctx.sense.structures.some(t=>t.kind==='turret' && t.hp && d(t.position,p)<(t.side===o.side?700:850)) &&
    !(o.role==='support' && (p.x+p.y-${MAP_SIZE})*dir < -4000 && !ctx.nav.isBrush(p) &&
      !Object.values(ctx.sense.lastSeenEnemies).some(e=>e.elapsedTicks<200 && d(e.position,p)<1300));
  let aim,best=Infinity,approachWard=false;
  if (!o.request && !o.defense && !o.threatened && !(o.structure && d(here,o.structure.position)<=1500 && (o.siege || o.structureCover || o.waveCrashed && !o.visionPit)) && ['support','jungle','mid'].includes(o.role) &&
      (o.visionPit || o.waveCrashed) && (!oracle || item)) {
    const plan=require('./tower-safety').macroTactics(ctx).pitTacticalPoints(o.visionPit || (o.lane==='top'?'baron':'dragon'));
    aim=[...plan.ambushBrushes,...plan.visionLine].filter(open).sort((a,b)=>d(a,here)-d(b,here))[0];
    approachWard=aim && d(aim,here)>600;
  }
  if (!aim) for (const site of wardSites) {
    const distance=d(here,site);
    if (distance>880) continue;
    const p=distance<=600 ? site : offset(here,site,595);
    if (distance>600 && !ctx.nav.isBrush(p) || !open(p)) continue;
    const cost=distance-(ctx.nav.isBrush(p)?360:0)-(abs(p.x+p.y-${MAP_SIZE})<1400?200:0);
    if (cost<best) {aim=p; best=cost;}
  }
  if (!aim && (river || o.role==='support')) aim=[[1,1],[1,-1],[-1,1],[0,0]]
    .map(([x,y])=>({x:here.x+400*x*dir,y:here.y+400*y*dir})).find(p=>open(p) &&
      (ctx.nav.isBrush(p) || !ctx.sense.minions.some(m=>m.side===o.side && d(m.position,p)<850)));
  if (oracle && (!item || !aim) && (o.atPit || river || ctx.nav.isBrush(here)) && !h.sweeperTicksRemaining) {
    action.cast={slot:'WARD',targetPos:here}; return;
  }
  if (aim && item?.itemId==='control_ward' && o.role==='support' &&
      !wardSites.slice(-2).some(p=>d(p,aim)<=${RIFT_MAP_SPEC.pits.dragon.radius}) &&
      (!ctx.nav.isBrush(aim) || abs(aim.x+aim.y-${MAP_SIZE})>2800)) {
    if (!h.heraldEye && h.trinket==='stealth_ward' && h.wardCharges) item=undefined;
    else return;
  }
  if (!aim || !item && oracle || (item ? item.itemId!=='control_ward' : h.trinket==='stealth_ward') &&
      wards.filter(w=>w.owner===h.seatId && w.kind==='stealth' && w.ticksRemaining>200).length>=3) return;
  if (approachWard) {
    // Keep a farm approach across the wave boundary for one vision check.
    if (o.waveToCollect && !o.waveCrashed && ctx.tick<(mem.farmMoveUntil || 0)) return;
    action.move=walkTo(aim); mem.checkWard=ctx.tick+1; return;
  }
  action.cast=item ? activate(item.itemId,aim) : {slot:'WARD',targetPos:aim};
}
module.exports = { clearWard, vision };`;

// Seat root entry point: orchestrates macro, base, survival, vision, camp clear, and archetype/hero micro.
const fieldModule = `
const {spawns,pits}=require('./jungle');
function profile(ctx,mem,h) {
  const profiles=mem.profiles ||= {};
  const id=h.championId;
  if (!(id in profiles)) profiles[id]=ctx.tactics.heroSpec(id);
  return profiles[id];
}
function observe(ctx,mem) {
  mem.enemyFlashReadyAt ||= {};
  mem.enemyUltReadyAt ||= {}; mem.seenR ||= {};
  for (const e of ctx.sense.visibleEnemies) for (const c of e.observedCasts || []) {
    if (c.summonerSpell==='flash') mem.enemyFlashReadyAt[e.seatId]=max(mem.enemyFlashReadyAt[e.seatId] || 0,c.tick+6000);
    if (c.slot==='R' && (mem.seenR[e.seatId] ?? -1)<c.tick) {
      mem.seenR[e.seatId]=c.tick;
      const ranks=profile(ctx,mem,e)?.kit.R.cooldownTicksByRank;
      if (ranks) mem.enemyUltReadyAt[e.seatId]=c.tick+ranks[min(ranks.length-1,e.level>=16?2:e.level>=11?1:0)];
    }
  }
}
function field(ctx,o,mem,action) {
  const {self:h,tick,sense,tactics}=ctx, here=h.position, gap=e=>dist(here,e.position);
  const foes=sense.visibleEnemies.filter(e=>e.hp && !e.stasisTicks && !o.protectedFoe?.(e) && o.safeLanding?.(e.position)!==false);
  const duty=ctx.playbook?.seatDirectives[h.seatId]?.comboRole;
  const locked=ctx.comms.activeContract?.status==='LOCKED_CONTRACT' && (o.request?.tactic || o.request?.intent);
  const timers=mem.epicSpawns ||= {};
  let soon,pit;
  for (const m of sense.monsters) if (pits[m.kind]) {
    if (tick<=spawns[m.kind]) timers[m.id] ??= spawns[m.kind];
    if (m.hp===0 && m.respawnTicksRemaining!=null) timers[m.id]=tick+m.respawnTicksRemaining;
    if (m.hp>0) {
      delete timers[m.id];
      if (gap(m)<1550 && (o.obj?.id===m.id || m.hp<m.maxHp)) pit=m;
    } else if (timers[m.id]>=tick && timers[m.id]-tick<=900 && gap(m)<5200 &&
      (!soon || timers[m.id]<timers[soon.id])) soon=m;
  }
  if (!foes.length && !soon && !pit && locked!=='BAIT_TRAP' && !mem.retreat && !sense.activeSkillshots.length) return;
  const friends=ctx.allies.filter(a=>a.hp && gap(a)<1750);
  let combat;
  const frame=()=>combat ||= module.exports(ctx,action,o,mem);
  const burst=e=>max(0,...slots.filter(k=>frame().ready(k) && gap(e)<=frame().reach(k)+65).map(k=>ctx.math.estimateDamage(k,e.id)))+
    (!h.attackCooldownTicks && gap(e)<=h.stats.attackRange+65?ctx.math.estimateDamage('AA',e.id):0);
  const carry=e=>{
    const spec=profile(ctx,mem,e);
    return spec ? spec.class==='Marksman' || spec.class==='Mage' && (e.attackRange>=400 || e.abilityPower>e.attackDamage) ||
      ctx.playbook?.priorityTargets[0]===e.seatId && (e.attackDamage>150 || e.abilityPower>150) : ['3','4'].includes(e.seatId[1]);
  };
  const open=foes.filter(e=>carry(e) && gap(e)<1700 && mem.enemyFlashReadyAt[e.seatId]>tick &&
    !sense.enemyScoreboard?.find(s=>s.seatId===e.seatId)?.lastKnownInventory.includes('zhonya_hourglass'));
  const exposure=e=>gap(e)-(mem.enemyUltReadyAt[e.seatId]>tick?550:0);
  // A target stepping out of cover after Flash must not cancel spacing or a
  // pending last hit every other tick. A locked gank or a lethal hit can preempt.
  const victim=open.sort((a,b)=>exposure(a)-exposure(b)).find(e=>
    (!o.disengaging && !o.laneDisengage && !o.holdForFarm || locked==='GANK') && (!o.hold || !(o.enemiesNear>o.alliesNear)) ||
    e.hp+e.shield<=burst(e));
  const force=e=>{ o.fieldTarget=o.target=o.focus=e; o.hold=o.avoidTrade=o.holdForFarm=false; };
  if (locked==='GANK' && o.request.targetId) {
    if (victim?.id===o.request.targetId) force(victim);
    return;
  }
  if (pit) {
    const elapsed=tick-mem.pitTick;
    if (mem.lastPit===pit.id && elapsed>0 && elapsed<=20) mem.pitRate=(mem.pitRate*20+max(0,mem.pitHp-pit.hp))/(20+elapsed);
    else mem.pitRate=0;
    mem.lastPit=pit.id; mem.pitTick=tick; mem.pitHp=pit.hp;
    if (o.pitMode==='steal') {
      if (o.smiteApproach && action.instantCast && gap(pit)>650 && foes.length>=2 &&
          pit.hp>h.smiteDamage+3*mem.pitRate) {
        action.move=stopMove(); delete action.instantCast;
      }
      return;
    }
    const diver=foes.filter(e=>(carry(e)||e.seatId[1]==='2') && dist(e.position,pit.position)<=650)
      .sort((a,b)=>Number(b.seatId[1]==='2')-Number(a.seatId[1]==='2'))[0];
    if (diver) {
      const smite=max(0,...[h,...friends].filter(a=>dist(a.position,pit.position)<=550 &&
        a.summoners.some(s=>s.spell==='smite' && !s.cooldownTicks)).map(a=>a.smiteDamage || 0));
      const window=dist(diver.position,pit.position)<=550 ? 24 : 28;
      const committed=[h,...friends].reduce((sum,a)=>{
        const gap=dist(a.position,pit.position), flight=a.stats.attackRange<350 ? 0 : Math.ceil(gap/105);
        const aa=gap<=a.stats.attackRange+65 && (a.attackWindupTicks || a.attackCooldownTicks)+flight<=window ? a.stats.attackDamage : 0;
        const kit=a===h?ctx.myHeroSpec:profile(ctx,mem,a)?.kit;
        const skills=kit?slots.flatMap(k=>{
          const state=a.skills[k], skill=kit[k], rank=state.rank-1;
          if (rank<0 || state.cooldownTicks || state.charges===0 || skill.targetTeam==='ally') return [];
          return skill.primitives.filter(p=>p.damage && !p.heroesOnly &&
            gap<=max(skill.castRangeByRank?.[rank] || 0,p.range || p.radius || 0)+65 &&
            (p.castDelayTicks || 0)+(p.projectileSpeed ? gap/p.projectileSpeed : 0)<=window)
            .map(p=>{const d=p.damage; return (d.baseByRank?.[rank] ?? d.base+d.perRank*rank)+
              (a.stats.attackDamage*(d.attackDamageBps || 0)+a.stats.abilityPower*(d.abilityPowerBps || 0))/10000;});
        }):[];
        return sum+aa+max(0,...skills);
      },0);
      const pending=mem.pitRate*window;
      const previous=mem.pitVolley;
      const continuing=previous?.id===pit.id && smite>=previous.smite && previous.until>=tick && friends.length>=previous.seats &&
        pit.hp<previous.hp && mem.pitRate>=previous.rate/2;
      if (pit.hp<=smite+committed+pending || continuing)
        mem.pitVolley={smite,id:pit.id,until:tick+window,hp:pit.hp,seats:friends.length,rate:continuing?previous.rate:mem.pitRate};
      const volley=mem.pitVolley;
      if (pit.hp>smite+committed+pending && !(volley?.id===pit.id && smite>=volley.smite && volley.until>=tick && pit.hp<=volley.hp && friends.length>=volley.seats)) {
        o.stopPitBurn=true; o.obj=pit; o.secure=false; o.contestedPit=true; o.pitMode='peel'; force(diver); return;
      }
    }
    const approaching=foes.some(e=>dist(e.position,pit.position)<1250);
    // Moving to the entrance can put a stationary ally just outside our radius.
    // Recheck the same departure point while making progress on consecutive ticks.
    const route=mem.chokeStep;
    const continuingRoute=route?.id===pit.id && route.tick===tick-1 && dist(here,route.goal)<route.gap &&
      ctx.allies.filter(a=>a.hp && dist(a.position,route.from)<1750).length>=2;
    const regroupOnly=continuingRoute && !o.threatened && action.intentTag==='协同射手站位';
    if (!diver && !o.defense && (!o.laneDisengage || regroupOnly) && action.intentTag!=='脱战补给' &&
        (approaching || !o.request && mem.checkedChoke!==pit.id) && ['primary_engage','peel_warden'].includes(duty) &&
        (friends.length>=2 || continuingRoute) && !h.summoners.some(s=>s.spell==='smite')) {
      const points=require('./tower-safety').macroTactics(ctx).pitTacticalPoints(pits[pit.kind]).zoneChokes;
      o.zoneAt=points[duty==='primary_engage'?0:points.length-1];
      if (o.zoneAt && dist(here,o.zoneAt)<100) mem.checkedChoke=pit.id;
      else if (o.zoneAt) mem.chokeStep={id:pit.id,tick,goal:o.zoneAt,gap:dist(here,o.zoneAt),
        from:continuingRoute ? route.from : {x:here.x,y:here.y}};
      const approach=o.zoneAt && foes.find(e=>dist(e.position,o.zoneAt)<550 && dist(e.position,pit.position)>550);
      if (approach) {force(approach); return;}
    }
  }
  if (soon) o.visionPit=pits[soon.kind];
  const sameBrush=p=>[0.33,0.67,1].every(t=>ctx.nav.isBrush({x:round(here.x+(p.x-here.x)*t),y:round(here.y+(p.y-here.y)*t)}));
  let ambush=false;
  if (soon && timers[soon.id]-tick<=700 && ctx.nav.isBrush(here) && friends.filter(a=>gap(a)<400 && sameBrush(a.position)).length>=2) {
    if (sense.wards.some(w=>w.side!==o.side && dist(here,w.position)<650)) delete mem.swept;
    else {
      if ([h,...friends].some(a=>a.sweeperTicksRemaining && gap(a)<=400) ||
          sense.wards.some(w=>w.side===o.side && w.kind==='control' && dist(here,w.position)<w.visionRadius && sameBrush(w.position)))
        mem.swept={pos:here,until:tick+100};
      ambush=mem.swept?.until>tick && dist(here,mem.swept.pos)<200;
    }
  }
  if (locked==='BAIT_TRAP' && dist(here,o.request.rallyPos)<750 || ambush) {
    const controlRange=max(h.stats.attackRange+50,...slots.filter(k=>frame().ready(k)).flatMap(k=>ctx.myHeroSpec[k].primitives
      .filter(p=>p.control || p.stunTicks || p.knockupTicks).map(p=>p.range || p.radius || p.dashDistance || 0)));
    const face=foes.find(e=>gap(e)<=controlRange);
    if (o.secure || o.defense || o.siege && o.structure || action.intentTag==='脱战补给') return;
    if (face) force(face);
    else if (ctx.nav.isBrush(here) || !foes.some(e=>gap(e)<=(e.attackRange || 125)+65)) o.ambushHoldFire=true;
    return;
  }
  if (o.secure || o.defense || o.pitMode) return;
  // Toggle forms (e.g. burrow) have no expiry. Waiting them out can loop forever.
  const meleeDanger=(e,extra)=>(e.attackRange || 125)<350 && e.transformedUntil>tick &&
    e.transformedUntil<Number.MAX_SAFE_INTEGER && gap(e)<=950+extra && e.hp+e.shield>burst(e);
  const threat=foes.find(e=>meleeDanger(e,0));
  // P18 circles track a self-buff on the caster. Only P19 creates a zone.
  const zoneDanger=(s,extra)=>s.side!==o.side && s.primitiveId==='P19' && s.ticksToExpire>0 && s.geometry.center &&
    dist(here,s.geometry.center)<=s.geometry.radius+200+extra &&
    !foes.some(e=>e.id===s.sourceId && e.hp+e.shield<=burst(e));
  // A stationary field can disappear from sight after one step away and
  // reappear on the return step. Only bridge gaps after observing that cycle.
  const zone=sense.activeSkillshots.find(s=>zoneDanger(s,0));
  const prevZone=mem.lastZone;
  if (zone && !zone.velocity.x && !zone.velocity.y) {
    const c=zone.geometry.center;
    const same=prevZone && prevZone.id===zone.id && tick<prevZone.until &&
      prevZone.center.x===c.x && prevZone.center.y===c.y && prevZone.radius===zone.geometry.radius;
    mem.lastZone={id:zone.id,center:{x:c.x,y:c.y},radius:zone.geometry.radius,sourceId:zone.sourceId,
      seen:tick,until:tick+min(16,zone.ticksToExpire),flicker:same && (prevZone.flicker || prevZone.seen<tick-1)};
  } else if (!zone && !threat && prevZone?.flicker && tick<prevZone.until &&
      !sense.activeSkillshots.some(s=>s.id===prevZone.id) &&
      !foes.some(e=>e.id===prevZone.sourceId && e.hp+e.shield<=burst(e))) {
    const d=dist(here,prevZone.center), boundary=prevZone.radius+200;
    if (d<=boundary) { o.kiteOut=prevZone.center; return; }
    if (d<=boundary+h.stats.moveSpeed/10+2) { o.zoneEdge={center:prevZone.center,distance:boundary}; return; }
  }
  if (!zone && !threat && mem.retreat?.zoneId) {
    const edge=sense.activeSkillshots.find(s=>s.id===mem.retreat.zoneId && zoneDanger(s,h.stats.moveSpeed/10+2));
    if (edge) { o.zoneEdge={center:edge.geometry.center,distance:edge.geometry.radius+200}; return; }
  } else if (!zone && !threat && mem.retreat) {
    const edge=foes.find(e=>e.id===mem.retreat.id && meleeDanger(e,h.stats.moveSpeed/10+2));
    if (edge) { o.zoneEdge={center:edge.position,distance:950}; return; }
  }
  if (threat || zone) mem.retreat={pos:zone?.geometry.center || threat.position,id:zone?.sourceId || threat.id,zoneId:zone?.id,until:tick+16};
  const retreat=mem.retreat;
  if (retreat && (threat || zone || tick<retreat.until && dist(here,retreat.pos)<950 && foes.some(e=>e.id===retreat.id && gap(e)<750) &&
      ![h,...friends].some(a=>slots.some(k=>a.skills[k].rank && !a.skills[k].cooldownTicks &&
      (a===h?ctx.myHeroSpec:profile(ctx,mem,a)?.kit)?.[k].primitives.some(p=>p.control || p.knockupTicks || p.stunTicks))))) {
    o.kiteOut=retreat.pos; return;
  }
  delete mem.retreat;
  const target=victim || foes.find(e=>carry(e) && gap(e)<=1800);
  if (victim && (locked==='GANK' || friends.length || o.role==='jungle')) force(victim);
  if (!target) return;
  if (friends.length<2 && locked!=='WOMBO_ENGAGE') {
    // Do not re-enter the same interrupted flank on every crossing of the ally radius.
    if (mem.flank?.id===target.id && mem.flank.checked===tick-1) mem.flank.separated=true;
    return;
  }
  const cls=mem.selfClass ||= profile(ctx,mem,h)?.class;
  if (!(duty==='side_split_flank' || cls==='Assassin' || cls==='Fighter' &&
    slots.some(k=>ctx.myHeroSpec[k].primitives.some(p=>p.id==='P07')))) return;
  const front=friends.find(a=>a.seatId===ctx.playbook?.primaryEngageSeat);
  if (target.hp+target.shield<=burst(target) || front && foes.some(e=>dist(front.position,e.position)<460 &&
    (e.stunnedTicks || e.airborneTicks || e.rootedTicks || front.attackWindupTicks || front.castLockTicksRemaining ||
     foes.filter(t=>dist(front.position,t.position)<=max(350,front.stats.attackRange,t.attackRange || 0)+65).length>=2))) force(target);
  else if (action.intentTag!=='脱战补给') {
    const route=mem.flank;
    // Reaching cover suppresses the normal order. If the waiting hero
    // takes damage, release that override for the route's refresh period.
    if (route?.id===target.id && dist(target.position,route.origin)<=125) {
      if (route.checked===tick-1 && route.waitHp>h.hp) route.exposedUntil=tick+35;
      if (route.exposedUntil>tick) { route.waitHp=h.hp; route.checked=tick; return; }
    }
    if (!route || route.id!==target.id || tick>=route.until || dist(target.position,route.origin)>125)
      mem.flank={id:target.id,origin:target.position,until:tick+35,pos:require('./tower-safety').macroTactics(ctx).flankCorridors(target.position)[0]?.pos};
    // A stale flank can reverse the pit approach every time vision flickers.
    // Leave the original order intact until the route expires or is replaced.
    const flank=mem.flank, pitId=o.epic && o.obj?.id;
    if (flank.separated && locked!=='WOMBO_ENGAGE' || pitId && pitId===flank.pitId && flank.checked<tick-1) return;
    flank.pitId=pitId; flank.checked=tick;
    o.flankAt=flank.pos;
    flank.waitHp=flank.pos && dist(here,flank.pos)<=85 ? h.hp : 0;
  }
}
module.exports.observe=observe; module.exports.field=field;`;

const entry = `const {min,max,round,hypot,abs} = Math;
const macro = require('./macro'), base = require('./base'), fight = require('./teamfight'), signal = require('./comms');
const survival = require('./survival'), visionCtl = require('./vision');
const {walkTo,stopMove,slots,summoner}=fight;
const {ccLocked,holdStationaryChannel, applySurvivalAndActives, applySustainAndToggles} = survival;
const {clearWard, vision} = visionCtl;
const archetypes = require('./roles'), specialists = require('./specialists');
const campSpells = ['P01','P02','P03','P04','P05','P06','P11','P19','P24'];
function clearCamp(ctx,action,order,mem) {
  const h = ctx.self, camp = order.obj;
  const campGap=order.dist(h.position,camp.position), jungler=order.role==='jungle';
  const foeAtCamp=()=>ctx.sense.visibleEnemies.some(e=>e.hp>0 && order.dist(e.position,camp.position)<=1500);
  const epic = require('./jungle').pits[camp.kind], jungle = jungler || (ctx.tick >= 16800 && order.role !== 'support');
  const epicThreat = epic && (order.contestedPit || order.pitMode === 'peel' || ctx.sense.visibleEnemies.some(e => e.hp > 0 &&
    (order.dist(e.position,h.position) <= 1600 || order.dist(e.position,camp.position) <= 1600)));
  if ((!epic && (h.groveInteractionRange || !jungle || action.move?.mode !== 'stop' && (!jungler || order.threatened || action.intentTag!=='清野')) ||
      epic && (epicThreat || camp.hp >= camp.maxHp && !(jungler && campGap <= 550))) ||
      order.hold || action.cast || h.attackWindupTicks || !camp.hp ||
      campGap > (camp.kind === 'baron' ? 955 : camp.kind === 'voidgrubs' ? 700 : epic || camp.kind === 'scuttle' ? 650 : 950) ||
      camp.hp <= ctx.math.estimateDamage('AA',camp.id)) return;
  if (camp.homeSide && action.move?.mode === 'path_to') {
    const home = require('./jungle').home(camp);
    if (action.move.target.x === home.x && action.move.target.y === home.y && order.dist(camp.position,home) > 550) return;
  }
  const f = fight(ctx,action,order,mem);
  const form = f.primitive('R','P28');
  if (form && !form.durationTicks && form.attackRange && f.use('R',camp)) return;
  for (const slot of ['Q','E','W']) {
    const state = h.skills[slot], skill = ctx.myHeroSpec[slot], parts = skill.primitives, primary=parts[0];
    if (!state.rank || state.cooldownTicks) continue;
    if (state.recastUntil > ctx.tick) {
      const p23 = parts.find(p => p.id === 'P23');
      if (p23 && (p23.followup.kind === 'detonate' || p23.followup.kind === 'dash_to_mark' && !order.threatened && order.safeLanding(camp.position)) && f.cast(slot,camp)) return;
      continue;
    }
    const manaFloor = jungler ? (epic ? 0.20 : camp.homeSide === order.side && !order.threatened ? 0.16 : 0.30) : jungle ? 0.35 : 0.45;
    if (h.resourceType === 'mana' && h.mana - (skill.manaCostByRank[state.rank-1] || 0) < h.maxMana * manaFloor ||
        epic && skill.cooldownTicksByRank[state.rank-1] > 280) continue;
    if (!order.threatened && skill.targeting==='unit' && skill.targetTeam!=='ally' && primary?.id==='P07' && primary.damage &&
        (!epic || campGap <= 320 && !foeAtCamp()) &&
        !parts.some(p=>p.id==='P14' || p.id==='P27') && order.safeLanding(camp.position) && f.cast(slot,camp)) return;
    if (skill.targeting === 'self' && primary?.id === 'P29' && primary.onHitDamage && f.use(slot,camp)) return;
    if (form?.formId === 'cougar' && h.transformedUntil > ctx.tick && primary?.id === 'P07' && f.use(slot,camp)) return;
    if (!order.threatened && primary?.id === 'P20' && primary.damage && campGap <= 280 &&
        !foeAtCamp() &&
        order.safeLanding(camp.position) && f.cast(slot,camp)) return;
    if (!parts.some(p => campSpells.includes(p.id) && !p.heroesOnly && (p.damage || p.stages)) ||
        parts.some(p => ['P07','P08','P09','P14','P15','P20','P26'].includes(p.id))) continue;
    if (skill.targetTeam === 'ally' || !skill.targetTeam && primary?.id === 'P17' && skill.targeting === 'unit' && !parts.some(p => p.id === 'P02')) {
      const blast = parts.find(p => p.id === 'P04');
      if (blast && campGap <= (blast.radius || 280)+35 && f.cast(slot,h)) return;
      continue;
    }
    if (f.cast(slot,camp)) return;
  }
}
// Skills that never belong on minions: hooks, walls, deployables, tethers, executes, globals, heals, pulls, slams and forms.
const notForWaves = ['P03','P09','P10','P12','P13','P15','P16','P17','P21','P25','P28'];
const mobility = ['P07','P08','P14','P20','P26'];
const baseStructure = id => /-(crystal|inhibitor|nexus)$|-gate-/.test(id || '');
function segmentGap(p,a,b) {
  const dx = b.x-a.x, dy = b.y-a.y, len2 = dx*dx+dy*dy;
  const t = len2 ? max(0,min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/len2)) : 0;
  return hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
}
function waveShape(f,slot) {
  const parts = f.kit[slot].primitives, st = f.stage(slot)?.geometry;
  if (st) return st;
  const p = parts.find(p => ['P02','P04','P05','P06','P11','P19'].includes(p.id) && !p.heroesOnly && p.damage);
  if (!p) return null;
  if (p.id === 'P02' || p.id === 'P11') return {shape:'line',range:p.range,width:p.width};
  if (p.id === 'P06') return {shape:'cone',range:p.range,angleDeg:p.angleDeg};
  if (p.id === 'P05' || f.kit[slot].targeting === 'self') return {shape:'self',radius:p.radius};
  return {shape:'circle',radius:p.radius};
}
function shapeHits(f,shape,aim,foes) {
  const here = f.here, d = f.dist(here,aim) || 1;
  if (shape.shape === 'line') {
    const end = {x:here.x+(aim.x-here.x)*shape.range/d,y:here.y+(aim.y-here.y)*shape.range/d};
    return foes.filter(m => segmentGap(m.position,here,end) <= shape.width/2+27);
  }
  if (shape.shape === 'cone') {
    const cos = Math.cos(min(Math.PI,shape.angleDeg*Math.PI/360));
    return foes.filter(m => {
      const r = f.dist(here,m.position);
      return r <= shape.range+27 && (r <= 27 || ((m.position.x-here.x)*(aim.x-here.x)+(m.position.y-here.y)*(aim.y-here.y))/(r*d) >= cos);
    });
  }
  const center = shape.shape === 'self' || shape.shape === 'ring' ? here : aim;
  return foes.filter(m => f.dist(center,m.position) <= shape.radius+27);
}
/** Spend spells on minions: lane last hits during laning, wave clears while pushing or defending the base. */
function waveClear(ctx,action,order,mem,f) {
  if (action.cast?.slot==='AA' && ctx.sense.structures.some(t=>t.id===action.cast.targetUnitId)) return false;
  const h = ctx.self;
  if (!h.lolRules || action.cast && action.cast.slot !== 'AA' || action.instantCast || h.attackWindupTicks || ccLocked(h)) return false;
  const near = ctx.sense.minions.filter(m => m.hp > 0 && m.side !== order.side && order.dist(h.position,m.position) <= 1000);
  if (!near.length) return false;
  const sieging = near.filter(m => (m.kind === 'super' || m.kind === 'siege') && m.targetId?.startsWith(order.side+'-') && baseStructure(m.targetId));
  const laning = order.lanePhase && !order.defense && !sieging.length;
  const aaHit = m => ctx.math.estimateDamage('AA',m.id);
  const cannonLow = near.some(m => m.kind === 'siege' && m.hp <= max(aaHit(m)*2,m.maxHp*0.35));
  const lowCount = laning ? near.filter(m => m.hp <= aaHit(m)*1.6).length : 0;
  const crowd = near.filter(m => order.dist(h.position,m.position) <= 750).length, crash = order.waveState === 'FAST_CRASH';
  if (laning ? lowCount < 2 && !cannonLow && !(crash && crowd >= 3) : crowd < 3 && !sieging.length && !(crash && crowd >= 2)) return false;
  f ||= fight(ctx,action,order,mem);
  const maxMana = h.maxMana || 0, cost = slot => ctx.myHeroSpec[slot].manaCostByRank[h.skills[slot].rank-1] || 0;
  const floor = slot => laning ? max(maxMana*0.3,['Q','W','E'].filter(k => k !== slot && h.skills[k].rank).reduce((s,k) => s+cost(k),0))
    : order.criticalBase ? 0 : maxMana*0.18;
  const slotsToTry = order.criticalBase && sieging.length ? ['Q','W','E','R'] : ['Q','W','E'];
  for (const slot of slotsToTry) {
    const skill = ctx.myHeroSpec[slot], parts = skill.primitives;
    if (!f.ready(slot) || skill.targetTeam === 'ally' || f.recast(slot) || parts.some(p => notForWaves.includes(p.id) || p.heroesOnly)) continue;
    if (h.resourceType === 'mana' && h.mana-cost(slot) < floor(slot)) continue;
    const shape = waveShape(f,slot);
    if (slot === 'R' && !(shape && skill.cooldownTicksByRank[h.skills.R.rank-1] <= 1200)) continue;
    const reach = f.reach(slot);
    const dash = parts.some(p => mobility.includes(p.id));
    if (shape) {
      let best, hits = [];
      for (const m of near) {
        if (shape.shape !== 'self' && f.gapTo(m) > reach) continue;
        const got = shapeHits(f,shape,m.position,near);
        if (got.length > hits.length || got.length === hits.length && best && m.hp < best.hp) { hits = got; best = m; }
        if (shape.shape === 'self') break;
      }
      if (!best) continue;
      const heavy = hits.some(m => m.kind === 'siege' || m.kind === 'super');
      const kills = laning ? hits.filter(m => ctx.math.estimateDamage(slot,m.id) >= m.hp) : [];
      const lastHits = kills.length >= 2 || kills.some(m => m.kind === 'siege');
      const worth = laning ? lastHits || crash && hits.length >= 3 : hits.length >= 3 || heavy && sieging.length || crash && hits.length >= 2;
      if (!worth || dash && (order.threatened || !f.safe(best.position))) continue;
      if (shape.shape === 'self' ? f.cast(slot) : f.cast(slot,skill.targeting==='unit'?best:undefined,best.position)) {
        action.intentTag = lastHits ? '技能补刀' : sieging.length ? '技能守家清兵' : '技能清兵';
        return true;
      }
      continue;
    }
    if (dash && order.threatened) continue;
    const blocked = parts.find(p => p.id === 'P01');
    const prey = near.filter(m => f.gapTo(m) <= reach && (m.kind === 'siege' || m.kind === 'super' || m.hp > aaHit(m) || f.gapTo(m) > h.stats.attackRange+60) &&
      ctx.math.estimateDamage(slot,m.id) >= m.hp && (!dash || f.safe(m.position)) &&
      (!blocked || !near.some(o => o !== m && f.gapTo(o) < f.gapTo(m) && segmentGap(o.position,f.here,m.position) <= blocked.width/2+27)))
      .sort((a,b) => (b.kind === 'siege' || b.kind === 'super') - (a.kind === 'siege' || a.kind === 'super') || a.hp-b.hp)[0];
    if (prey && (blocked ? f.cast(slot,prey,prey.position) : f.cast(slot,prey))) {
      action.intentTag = laning ? '技能补刀' : '技能清兵';
      return true;
    }
  }
  return false;
}
/** Low on health and swarmed by minions with no champion around: leave with a mobility spell. */
function minionEscape(ctx,action,order,mem) {
  const h = ctx.self;
  if (!h.lolRules || action.instantCast || h.attackWindupTicks || ccLocked(h) || h.hp >= h.maxHp*0.3) return false;
  const on = ctx.sense.minions.filter(m => m.hp > 0 && m.side !== order.side && m.targetId === h.id);
  if (on.length < 3 && !on.some(m => m.kind === 'super' || m.kind === 'siege')) return false;
  if (ctx.sense.visibleEnemies.some(e => e.hp > 0 && order.dist(h.position,e.position) <= 1200)) return false;
  const f = fight(ctx,action,order,mem), home = order.fountain, planned = action.cast;
  const gap = order.dist(h.position,home) || 1;
  for (const slot of ['E','W','Q','R']) {
    const skill = ctx.myHeroSpec[slot], move = skill.primitives.find(p => p.id === 'P08' || p.id === 'P14' || p.id === 'P07' && skill.targeting !== 'unit');
    if (!move || !f.ready(slot) || skill.targetTeam === 'ally') continue;
    if (move.id === 'P14') { if (f.cast(slot)) break; continue; }
    if (move.id === 'P08') {
      // The vault leaps away from the struck unit, so strike the attacker farthest from home.
      const from = on.filter(m => f.gapTo(m) <= move.range).sort((a,b) => order.dist(b.position,home)-order.dist(a.position,home))[0];
      const g = from && f.gapTo(from);
      if (!g) continue;
      const land = {x:round(h.position.x+(h.position.x-from.position.x)*move.vaultDistance/g),y:round(h.position.y+(h.position.y-from.position.y)*move.vaultDistance/g)};
      if (ctx.nav.isWalkable(land) && order.safeLanding(land) && f.cast(slot,from)) break;
      continue;
    }
    const step = min(gap,move.dashDistance || f.reach(slot));
    const land = {x:round(h.position.x+(home.x-h.position.x)*step/gap),y:round(h.position.y+(home.y-h.position.y)*step/gap)};
    if (ctx.nav.isWalkable(land) && order.safeLanding(land) && f.cast(slot,undefined,land,Infinity)) break;
  }
  if (!action.cast || action.cast === planned) return false;
  action.move = walkTo(home);
  action.intentTag = '脱离兵线围攻';
  return true;
}
function retainLaneAction(ctx,order,f) {
  const h=ctx.self, enemy=f.enemy;
  if (!order.declinedTrade || !order.lanePhase || order.role==='jungle' || !enemy || !order.wave.length) return false;
  if (order.defense || order.epic || order.reinforce || order.request || order.spikeLead || h.level>enemy.level) return false;
  if (order.alliesNear>order.enemiesNear || h.hp/h.maxHp>enemy.hp/enemy.maxHp+0.18 || enemy.airborneTicks>0) return false;
  if (f.ally || f.incoming()) return false;
  return !order.enemies.some(e=>order.dist(h.position,e.position)<=(e.attackRange || 450)+65 &&
    e.observedCasts.some(c=>ctx.tick-c.tick<=6));
}
function crossesHazard(ctx,edge,goal) {
  const p=ctx.self.position, leg=ctx.nav.findPath(p,goal)[0] || goal;
  const dx=leg.x-p.x, dy=leg.y-p.y;
  const step=min(1,(ctx.self.stats.moveSpeed/10+2)/(hypot(dx,dy) || 1));
  return hypot(p.x+dx*step-edge.center.x,p.y+dy*step-edge.center.y)<=edge.distance;
}
function skirtHazard(ctx,order,goal) {
  const p=ctx.self.position;
  if (!order.hold || !order.threatened ||
      ![order.retreat,order.fountain].some(t=>t && order.dist(t,goal)<1)) return stopMove();
  // On a retreat, a blocked straight line must not pin us to the edge.
  // Project the same destination onto the tangent and keep the tower check.
  const c=order.zoneEdge.center, dx=p.x-c.x, dy=p.y-c.y;
  const along=dx*(goal.y-p.y)-dy*(goal.x-p.x);
  const step=ctx.self.stats.moveSpeed/10+2, length=hypot(dx,dy);
  if (!length || !along) return stopMove();
  const k=(along>0 ? step : -step)/length;
  const next={x:round(p.x-dy*k),y:round(p.y+dx*k)};
  if (order.dist(next,goal)>=order.dist(p,goal) || order.dist(next,c)<=order.zoneEdge.distance ||
      !ctx.nav.isWalkable(next) || !order.safeLanding(next)) return stopMove();
  return {mode:'step_dir',dir:{x:next.x-p.x,y:next.y-p.y}};
}
function finish(ctx,action,order,mem) {
  const h = ctx.self;
  if (h.lolRules && h.recallTicksRemaining && !action.move) return action;
  if (!h.lolRules || action.move?.mode !== 'recall') {
    applySurvivalAndActives(ctx,action,order);
    if (!clearWard(ctx,action,order,mem)) vision(ctx,action,order,mem);
    if (!order.returningToShop && !order.towerEscape) {
      if (order.kiteOut) {
        const p=order.kiteOut;
        action.move={mode:'step_dir',dir:{x:h.position.x-p.x,y:h.position.y-p.y}};
        for (const key of ['cast','instantCast']) {
          const c=action[key];
          if (c?.targetPos && order.dist(c.targetPos,p)<order.dist(h.position,p) &&
              ctx.myHeroSpec[c.slot]?.primitives.some(v=>v.id==='P07' && !v.control || order.alliesNear<2 && ['P07','P20','P26'].includes(v.id))) delete action[key];
        }
      }
      // The approach order can reverse the last dodge at the edge of a persistent field.
      if (order.zoneEdge) {
        mem.edgeTick=ctx.tick;
        mem.edge=order.zoneEdge;
        if (action.move?.mode==='path_to' && crossesHazard(ctx,order.zoneEdge,action.move.target))
          action.move=skirtHazard(ctx,order,action.move.target);
      }
      // A legal radial step can repeatedly hit a concave wall. Allow sliding
      // first, then keep the navigable retreat for this hazard only.
      if (order.kiteOut && action.move?.mode==='step_dir' && order.fountain && mem.retreat) {
        const id=mem.retreat.zoneId || mem.retreat.id, last=mem.radialStep;
        const p=h.position, d=action.move.dir, length=hypot(d.x,d.y);
        const same=last && last.tick===ctx.tick-1 && last.id===id;
        const stuck=same && last.x===p.x && last.y===p.y;
        const scale=(h.stats.moveSpeed/10+1)/(length || 1);
        const route=!length || same && last.route || stuck &&
          !ctx.nav.isWalkable({x:round(p.x+d.x*scale),y:round(p.y+d.y*scale)});
        mem.radialStep={tick:ctx.tick,id,x:p.x,y:p.y,route};
        if (route) action.move=walkTo(order.retreat || order.fountain);
      }
      // A radial dodge can point into a tower. If the guard stopped it, check
      // the retreat route with the same guard until we clear that field.
      const blockedZone=order.kiteOut && mem.retreat?.zoneId;
      if (blockedZone && blockedZone===mem.towerExitZone) action.move=walkTo(order.retreat || order.fountain);
      else mem.towerExitZone=undefined;
      order.guardMove?.(action);
      if (order.kiteOut && action.move?.mode==='stop' && order.fountain && !mem.towerExitZone) {
        mem.towerExitZone=blockedZone;
        action.move=walkTo(order.retreat || order.fountain);
        order.guardMove?.(action);
      }
      const message = signal(ctx,order);
      if (message) action.commsOp = message;
    }
    order.guardCasts?.(action);
  }
  applySustainAndToggles(ctx,action,order,mem);
  if (order.stopPitBurn) for (const key of ['cast','instantCast']) if (action[key]?.targetUnitId===order.obj.id) delete action[key];
  if (action.move?.mode === 'recall') mem.lastRecallRequest = ctx.tick;
  if (h.championId==='aurelion_sol' && action.cast?.slot==='Q' && action.cast.targetPos) mem.breathAim=action.cast.targetPos;
  if (ctx.acceptedCasts) {
    mem.proposalTick = ctx.tick;
    mem.proposal = action.cast;
    mem.instantProposal = action.instantCast;
  }
  return action;
}
exports.createAgent = () => {
  let mem = {}, id, flow, micro, starter;
  return {
    blocksApproach(ctx,goal) { return mem.edgeTick===ctx.tick && crossesHazard(ctx,mem.edge,goal); },
    onMatchStart(init) { macro.reset?.(); base.reset(init); mem = {selfClass:init?.roster?.[init.seatId]?.class}; id = undefined; },
    onTick(ctx) {
      const {self:h,sense,tick,nav} = ctx;
      if (h.lolRules) fight.observe(ctx,mem);
      if (mem.channel) {
        const s = h.skills[mem.channel.slot];
        // Charging takes precedence over its running cooldown.
        if (!s.charging && (s.charging === false || s.cooldownTicks > 0 || (h.lolRules && tick > mem.channel.tick)))
          delete mem.channel;
      }
      if (!h.hp || h.teleportTicksRemaining) return {};
      if (id !== h.championId) {
        id = h.championId;
        const role = archetypes[id] || (h.stats.attackRange >= 400 ?
          (h.stats.abilityPower > h.stats.attackDamage ? 'artillery_mage' : 'poke_adc') : 'diver');
        const apKit = slots.some(k => ctx.myHeroSpec[k].primitives.some(p =>
          (p.damage?.abilityPowerBps || p.damage?.abilityPowerBpsByRank?.some(v => v > 0)) && !(p.damage?.attackDamageBps > 0)));
        starter = h.seatId[1] === '5' ? 'world_atlas'
          : ['artillery_mage','control_orb','enchanter'].includes(role) || ['assassin_shadow','skirmisher_wind'].includes(role) && apKit && h.seatId[1] !== '2' ? 'dorans_ring'
          : role === 'hook_engage' && id !== 'pyke' || id === 'malphite' ? 'dorans_shield' : 'dorans_blade';
        flow = require('./archetypes/'+role);
        micro = specialists.includes(id) ? require('./heroes/'+id) : undefined;
      }
      if (h.lolRules && id === 'nunu' && h.skills.W.activeUntil > tick) {
        const foes = sense.visibleEnemies.filter(e => e.hp > 0);
        const target = foes.find(e => e.id === mem.snowTarget) || foes.reduce((best,e) => !best ||
          hypot(e.position.x-h.position.x,e.position.y-h.position.y) < hypot(best.position.x-h.position.x,best.position.y-h.position.y) ? e : best,undefined);
        if (target) {
          const dx = target.position.x-h.position.x, dy = target.position.y-h.position.y;
          const gap = hypot(dx,dy) || 1, age = tick-(mem.snowTick ?? tick);
          const radius = 118+min(125,age*1.25), speed = 17+min(20,age*0.2);
          const vx = target.velocity.x, vy = target.velocity.y;
          const outward = (dx*vx+dy*vy)/gap, lateral = abs(dx*vy-dy*vx)/gap;
          const lead = min(8,max(0,(gap-radius)/speed));
          const dir = {x:round(dx+vx*lead),y:round(dy+vy*lead)};
          const move = {mode:'step_dir',dir};
          // Contact resolves during the roll. Throw only if pursuit loses the target or a fast crossing will miss.
          const escaping = outward > 37 && gap > radius+speed;
          const crossing = gap <= radius+speed*3 && lateral > speed && hypot(dx+vx*3,dy+vy*3) > gap;
          if (age>2 && (escaping || crossing)) return {move,cast:{slot:'W',targetPos:target.position}};
          return {move};
        }
        return {};
      }
      const held = holdStationaryChannel(ctx,mem);
      if (held) {
        if (!held.instantCast && h.seatId[1] === '2' &&
            max(h.suppressedTicks || 0,h.tauntedTicks || 0,h.polymorphedTicks || 0,h.stasisTicks || 0) <= 1) {
          const slot = summoner(h,['smite']);
          const target = slot && base.smiteTarget(ctx);
          if (target) held.instantCast = {slot,targetUnitId:target.id};
        }
        return held;
      }
      const openingItem = h.lolRules ? starter : undefined;
      const opening = base.opening(ctx,openingItem);
      if (opening) return opening;
      const order = macro(ctx,ctx.playbook);
      order.lastRecallRequest = mem.lastRecallRequest;
      const action = base(ctx,order,openingItem);
      const finishTick = () => finish(ctx,action,order,mem);
      if (h.recallTicksRemaining || order.returningToShop || order.towerEscape || action.move?.mode === 'recall') return finishTick();
      if (h.lolRules) fight.field(ctx,order,mem,action);
      if (order.ambushHoldFire || order.flankAt || order.zoneAt && !order.fieldTarget) {
        const pos=order.flankAt || order.zoneAt;
        action.move=pos && order.dist(h.position,pos)>85 ? walkTo(pos) : stopMove();
        delete action.cast; delete action.instantCast;
        order.guardMove?.(action); return action;
      }
      if (order.fieldTarget) {
        delete action.cast; delete action.instantCast;
        const f=fight(ctx,action,order,mem);
        fight.walk(f,order.fieldTarget);
        if (micro) micro(f,flow); else flow(f);
        if (!action.cast) f.aa(order.fieldTarget);
        action.intentTag='集火英雄';
        return finishTick();
      }
      const gapTo = unit => order.dist(h.position,unit.position);
      const brace = h.lolRules && (id === 'ksante' ? 'W' : id === 'briar' ? 'E' : undefined);
      if (brace && h.skills[brace].activeUntil > tick) {
        const start = (brace === 'W' ? h.stacks?.braceStart : h.stacks?.screamStart) ?? mem.brace?.tick ?? tick;
        const target = sense.visibleEnemies.find(e => e.hp && e.id === mem.brace?.targetId) || order.focus || order.target;
        action.move = stopMove();
        delete action.cast;
        if (target?.hp && tick-start >= (brace === 'W' ? 13 : 20) && !order.protectedFoe?.(target))
          action.cast = {slot:brace,targetPos:target.position};
        return finishTick();
      }
      const fixedCharge = h.lolRules && slots.some(k => h.skills[k].charging &&
        ctx.myHeroSpec[k].primitives.some(p => p.id === 'P11' && (id === 'sion' && k === 'Q' || p.minRange >= p.range-30)));
      if (fixedCharge && fight.channel(ctx,action,order,mem)) return finishTick();
      const incomingShot = () => sense.activeSkillshots.some(s => fight.threatens(s,order.side,h.position,16));
      const trueLh = action.intentTag === '补刀' || action.intentTag === '技能补刀' || action.intentTag?.startsWith('共享');
      const tGap = order.target?.lane ? gapTo(order.target) : Infinity;
      const recentlyCast=e=>e.observedCasts?.some(c=>tick-c.tick<=30);
      const inFaceFoe = Boolean(order.target?.lane && sense.visibleEnemies.some(e => e.hp > 0 && !order.protectedFoe?.(e) &&
        gapTo(e)+45 < tGap && (trueLh
          ? (h.stats.attackRange < 350 ? gapTo(e) <= 145 && recentlyCast(e)
              : gapTo(e) <= 300 && (e.hp < e.maxHp*0.36 || recentlyCast(e)))
          : (gapTo(e) <= (h.stats.attackRange < 350 ? 220 : 380) ||
              gapTo(e) <= 480 && recentlyCast(e)))));
      if ((order.laneDisengage || (order.holdForFarm || order.avoidTrade) && !inFaceFoe || order.smiteApproach) &&
          !(h.lolRules && incomingShot() && ['Q','W','E'].some(k => ctx.myHeroSpec[k].primitives.some(p => p.id === 'P09')))) return finishTick();
      if (id === 'belveth' && h.lolRules && h.skills.R.rank && !h.skills.R.cooldownTicks &&
          !h.attackWindupTicks && !h.castLockTicksRemaining && !action.cast && !action.shopOp &&
          action.move?.mode !== 'recall' && !order.hold && !order.defense && !order.secure &&
          h.hp > h.maxHp*0.35 && order.enemiesNear <= order.alliesNear && !ccLocked(h)) {
        const coral=sense.companions?.find(c => c.owner===h.seatId && c.variant==='void_coral' &&
          c.expiresTick>tick && gapTo(c)<=500);
        if (coral && order.safeLanding(coral.position)) {
          action.cast={slot:'R',targetPos:coral.position};
          action.move=stopMove();
          return finishTick();
        }
      }
      const channeling = !order.secure && !action.shopOp && fight.channel(ctx,action,order,mem);
      const clearing = h.lolRules && order.obj && (order.pitMode === 'burn' || order.pitMode === 'steal' || !order.contestedPit && order.target === order.obj && !order.threatened && !order.reinforce);
      if (!order.secure && !clearing && !channeling && !action.shopOp && minionEscape(ctx,action,order,mem)) return finishTick();
      if (order.secure) {
        action.instantCast = action.cast; delete action.cast;
        if (!h.attackCooldownTicks && !h.attackWindupTicks && gapTo(order.obj) <= h.stats.attackRange+68)
          action.cast = {slot:'AA',targetUnitId:order.obj.id};
      } else if (clearing && !channeling && !action.shopOp) {
        clearCamp(ctx,action,order,mem);
      } else if (!action.shopOp && !channeling && !clearing && (sense.visibleEnemies.some(e => e.hp > 0 && (!h.lolRules || gapTo(e) <= 1750)) ||
          (sense.activeSkillshots.length && (!h.lolRules || incomingShot())) ||
          ctx.allies.some(a => a.hp > 0 && a.hp < a.maxHp*0.5 && (!h.lolRules || gapTo(a) <= 1800)) ||
          h.lolRules && sense.visibleEnemies.length && ctx.myHeroSpec.R.primitives.some(p => p.id === 'P16') && fight(ctx,action,order,mem).ready('R'))) {
        const f = fight(ctx,action,order,mem);
        // Farming keeps the champion combo for trades; spells on minions are waveClear's call.
        const farming = action.intentTag === '补刀' && h.hp >= h.maxHp*0.35 && !(f.enemy && (inFaceFoe || f.gapTo(f.enemy) <= 420)) ||
          order.target?.lane && action.cast?.slot === 'AA' && !(inFaceFoe && f.enemy);
        if (id === 'yasuo' && f.ready('R') && f.foes.some(e => e.airborneTicks > 1 && f.safe(e.position) && f.cast('R',e))) {
          action.move = stopMove();
        } else if (h.attackWindupTicks) {
          action.move = stopMove();
          if (id === 'yasuo' && (f.foes.some(e => e.airborneTicks > 0 && e.airborneTicks <= h.attackWindupTicks) || f.incoming()))
            flow(f,['R','W']);
        }
        else if (farming) waveClear(ctx,action,order,mem,f);
        else if (!(h.lolRules && order.target?.kind==='nexus' && h.hp>h.maxHp*0.35 &&
              gapTo(order.target)<=h.stats.attackRange+100 &&
              !incomingShot() &&
              (order.target.hp<=1500 || sense.minions.some(m=>m.hp && m.side===order.side && order.dist(m.position,order.target.position)<=800))) && (!order.hold || order.threatened || inFaceFoe) && !retainLaneAction(ctx,order,f)) {
          const laneAttack=inFaceFoe && f.enemy && order.target?.lane && action.cast?.slot === 'AA' ? action.cast : undefined;
          if (laneAttack) {
            delete action.cast;
            order.hold = false;
          }
          if (!order.hold) fight.walk(f,f.enemy);
          if (micro) micro(f,flow); else if (!order.hold) flow(f);
          if (!order.hold && !action.cast && f.enemy) f.aa(f.enemy);
          if (laneAttack && !order.hold && !order.avoidTrade && !order.laneDisengage &&
              !action.cast && !action.instantCast && action.move?.mode==='stop') action.cast=laneAttack;
          const ignite = summoner(h,['ignite']);
          if (!action.instantCast && ignite && f.enemy && f.gapTo(f.enemy) <= 600 &&
              f.enemy.hp+f.enemy.shield <= (12+h.level*3)*5)
            action.instantCast = {slot:ignite,targetUnitId:f.enemy.id};
          if (h.lolRules && !order.hold && !action.instantCast && f.enemy) {
            const ghost = summoner(h,['ghost']);
            const d = f.gapTo(f.enemy), range = h.stats.attackRange;
            if (ghost && (d > range+80 && d <= 1200 && h.hp >= h.maxHp*0.35 ||
                range >= 400 && d < range*0.75 || d <= 900 && (order.enemiesNear >= 2 || order.alliesNear >= 2)))
              action.instantCast = {slot:ghost};
          }
        }
        if (order.defense && !farming) waveClear(ctx,action,order,mem,f);
      } else if (!action.shopOp && !channeling && !clearing) {
        waveClear(ctx,action,order,mem);
      }
      if (clearing && order.pitMode) return finishTick();
      // Preserve the primed tornado.
      if (id === 'yasuo' && !action.cast && !action.shopOp && !h.attackWindupTicks &&
          !h.skills.Q.cooldownTicks && (h.skills.Q.stage || 0) < 2 && order.target?.lane && order.target.kind !== 'turret' &&
          sense.minions.includes(order.target) && gapTo(order.target) <= 450)
        action.cast = {slot:'Q',targetPos:order.target.position};
      if (h.resourceType === 'ammo' && !h.resource && action.cast?.slot === 'AA') delete action.cast;
      if (h.attackWindupTicks && action.move) action.move = stopMove();
      return finishTick();
    }
  };
};`;

const classRole = { Fighter:'juggernaut', Tank:'diver', Assassin:'assassin_shadow',
  Mage:'artillery_mage', Marksman:'hyper_adc', Support:'enchanter' } satisfies Record<StrategyChampion['class'], ChampionArchetype>;

export function championRoleTable(catalog: readonly StrategyChampion[]) {
  const roles: Record<string, ChampionArchetype> = { ...M1_ARCHETYPES };
  for (const [role,slugs] of Object.entries(rosterByRole))
    for (const slug of slugs.split(' ')) roles[slug] = role as ChampionArchetype;
  for (const h of catalog) roles[h.slug] = h.archetype ?? roles[h.slug] ?? classRole[h.class];
  return roles;
}

export function lolCombatModules(catalog: readonly StrategyChampion[]): WorkspaceFiles {
  const roles = championRoleTable(catalog);
  const files: Record<string,string> = {
    'grapple-clearance.js': clearanceModule(),
    'index.js': compactStrategySource(entry),
    'survival.js': compactStrategySource(survivalModule),
    'vision.js': compactStrategySource(visionModule),
    'roles.js': rolesModule(roles),
    'priorities.js': 'module.exports = ' + JSON.stringify(Object.fromEntries(Object.entries(starPriorities)
      .map(([slug,slots]) => [slug,[...slots]]))) + ';',
    'specialists.js': specialistManifest(Object.keys(signatures)),
    'teamfight.js': compactStrategySource(teamfight+'\n{'+fieldModule+'}'),
  };
  for (const [role,body] of Object.entries(flows)) files['archetypes/'+role+'.js'] = compactStrategySource('module.exports = (f,allowed) => {\n  '+body+'\n};');
  for (const [hero,body] of Object.entries(signatures)) files['heroes/'+hero+'.js'] =
    compactStrategySource('module.exports = (f,flow) => {\n  '+body+'\n};');
  return files;
}
