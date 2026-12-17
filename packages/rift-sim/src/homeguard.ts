import { LANES, LOL_S16_CONSTANTS, RIFT_MAP_SPEC, pointInPolygon, projectPointToPolyline } from '@arena/protocol';
import type { Lane, Side, Vec2 } from '@arena/protocol';
import type { Hero } from './entities.js';
import type { RiftWorld } from './world.js';

const spec = LOL_S16_CONSTANTS.homeguard;
const roads = LANES.map(lane => {
  const { waypoints, width } = RIFT_MAP_SPEC.lanes[lane], lengths = [0];
  for (let i = 1; i < waypoints.length; i++) {
    const a = waypoints[i - 1]!, b = waypoints[i]!;
    lengths.push(lengths[i - 1]! + Math.hypot(b.x - a.x, b.y - a.y));
  }
  function locate(p: Vec2, side: Side) {
    const { segmentIndex: i, t, distanceSquared } = projectPointToPolyline(p, waypoints);
    const along = lengths[i]! + t * (lengths[i+1]! - lengths[i]!);
    return { distanceSquared, along: side === 'blue' ? along : lengths[lengths.length-1]! - along };
  }
  return { lane, width, locate };
});

function nearestRoad(h: Hero) {
  let road = roads[0]!, p = road.locate(h.position, h.side);
  for (let i = 1; i < roads.length; i++) {
    const next = roads[i]!, q = next.locate(h.position, h.side);
    if (q.distanceSquared < p.distanceSquared) { road = next; p = q; }
  }
  return {road, ...p};
}

const sites = new Map<string,number>();
for (const s of RIFT_MAP_SPEC.structures) {
  if (!('lane' in s) || !s.lane) continue;
  const road = roads.find(r => r.lane === s.lane)!;
  for (const side of ['blue','red'] as const) sites.set(side+'/'+s.id, road.locate(s.position,side).along);
}

function ending(w: RiftWorld, h: Hero, road: typeof roads[number], along: number) {
  const lane: Lane = road.lane, side = h.side;
  const at = (id: string) => sites.get(side+'/'+id)!;
  const own = side+'-'+lane+'-', enemy = (side==='blue'?'red':'blue')+'-'+lane+'-';
  let floor = at(own+'crystal'), track = w.tick >= spec.upgradeTick;
  for (const s of w.turrets) {
    if (s.lane !== lane) continue;
    if (!s.hp) track = true;
    else if (s.side === side) floor = Math.max(floor, at(s.id) - spec.turretMargin);
  }
  if (along < floor) return false;
  if (!track || along >= at(enemy+'inhibitor') - spec.waveMargin) return true;
  return !w.minions.some(m => m.hp && m.side===side && m.lane===lane &&
    road.locate(m.position,side).along > along + spec.waveMargin);
}

export function cancelHomeguard(h: Hero, tick: number) {
  h.homeguardMode = 'none'; h.homeguardBps = 0; h.leftSpawn = true;
  h.homeguardReady = tick + spec.lockoutTicks;
}

export function updateHomeguard(w: RiftWorld, h: Hero) {
  const t=w.tick, base=RIFT_MAP_SPEC.bases[h.side], f=base.fountain;
  const inside=(h.position.x-f.center.x)**2+(h.position.y-f.center.y)**2<=f.radius**2;
  if (inside && (!h.leftSpawn || h.homeguardMode === 'opening') && t <= spec.homestartRefreshTick && t >= h.homeguardReady) {
    h.homeguardMode='opening'; h.homeguardStart=t; h.homeguardBps=spec.homestartBps;
    return;
  }
  if (!inside) h.leftSpawn=true;
  if (inside && t>=spec.availableTick && t>=h.homeguardReady && h.homeguardMode!=='opening') {
    if (h.homeguardMode!=='respawn') h.homeguardMode='fountain';
    h.homeguardStart=t;
  }
  if (h.homeguardMode==='none') return;
  const {road,along,distanceSquared}=nearestRoad(h);
  const elapsed=t-h.homeguardStart;
  if (h.homeguardMode==='opening') {
    if (elapsed>=spec.homestartTicks) {h.homeguardMode='none';h.homeguardBps=0;return;}
    if (along>=sites.get(h.side+'/'+h.side+'-'+road.lane+'-outer')! || h.homeguardBps<spec.homestartBps) {
      h.homeguardBps=Math.max(0,h.homeguardBps-Math.ceil(spec.homestartBps/spec.homestartFadeTicks));
      if (!h.homeguardBps) h.homeguardMode='none';
    }
    return;
  }
  if (!inside) {
    if (distanceSquared>(road.width/2)**2) {
      if (!pointInPolygon(h.position,base.highland.polygon)) {cancelHomeguard(h,t);return;}
    } else if (ending(w,h,road,along)) {h.homeguardMode='none';h.homeguardBps=0;return;}
  }
  const late=t>=spec.upgradeTick;
  const peak=late?spec.latePeakBps:spec.earlyPeakBps, floor=late?spec.lateFloorBps:spec.earlyFloorBps;
  h.homeguardBps=h.homeguardMode==='respawn' && !late ? spec.respawnBps :
    floor+Math.round((peak-floor)*Math.max(0,spec.decayTicks-elapsed)/spec.decayTicks);
}
