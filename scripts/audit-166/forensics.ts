import { pointInPolygon, RIFT_MAP_SPEC, SEAT_IDS, TICK_RATE_HZ, type SeatControllerMap, type SeatId, type TickAction, type TickContext } from '../../packages/protocol/src/index.js';
import { cellOf, RiftNavigation } from '../../packages/rift-sim/src/navigation.js';
import type { RiftWorld } from '../../packages/rift-sim/src/index.js';

type Point = { x: number; y: number };
type AuditHero = RiftWorld['heroList'][number];
type Pit = keyof typeof RIFT_MAP_SPEC.pits;
const pits: Pit[] = ['baron', 'dragon'];
const nonCombat = new Set(['health_potion', 'refillable_potion', 'control_ward', 'world_atlas', 'runic_compass', 'bounty_of_worlds']);
const potion = new Set(['health_potion', 'refillable_potion']);
const dist2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
function seats<T>(factory: (id: SeatId) => T) {
  return Object.fromEntries(SEAT_IDS.map(id => [id, factory(id)])) as Record<SeatId, T>;
}
function bump(map: Record<string, number>, key: string) { map[key] = (map[key] ?? 0) + 1; }
type Sample = { tick: number; detail: string };
function movementLocks(h: AuditHero, t: number) {
  return Math.max(h.rooted,h.stunned,h.airborneUntil,h.suppressed,h.stasis) > t || !!h.forcedMove;
}
function controlState(h: AuditHero, t: number) {
  const timers = { root:h.rooted, stun:h.stunned, airborne:h.airborneUntil, suppression:h.suppressed,
    stasis:h.stasis, silence:h.silenced, polymorph:h.polymorphed, taunt:h.taunted };
  return Object.fromEntries(Object.entries(timers).filter(([,until]) => until > t).map(([name,until]) => [name,until-t]));
}
function motionWindow(tick: number, origin: Point) {
  return { tick, origin:{...origin}, travel:0, maxExcursion2:0, controlFrames:0,
    castLockFrames:0, attackWindupFrames:0, recallFrames:0, teleportFrames:0, lockedFrames:0 };
}
function excursion(tick: number, h: AuditHero) {
  return { exitTick:tick, exitPosition:{...h.position}, exitIntent:h.intent, enemyChampionHighland:false,
    enemyMinionHighland:false, championCombat:false, tookDamage:false, recallRequested:false, recallCompleted:false };
}
type FountainReturn = ReturnType<typeof excursion> & { returnTick:number; returnPosition:Point; returnIntent:string;
  shopRequested:boolean; shopObserved:boolean; shopObservationEnd:number };
function decision(action: TickAction | undefined) {
  return { intent:action?.intentTag ?? null, move:action?.move ?? null,
    cast:action?.cast ?? null, instantCast:action?.instantCast ?? null };
}
type Cause = { kind:'damage'; source:string|null; sourceType:string|null; damageType:string; hit:string; dealt:number } |
  { kind:'accepted_cast'; command:NonNullable<TickAction['cast']> } |
  { kind:'move_order'; command:NonNullable<TickAction['move']>; submitted:boolean };
type RecallLoss = {startTick:number|null; endTick:number; plannedEnd:number|null; hp:number;
  cause:Cause | {kind:'unobserved'}; decision:ReturnType<typeof decision>; controls:ReturnType<typeof controlState>; lastDamageTick:number; forcedMovement:boolean};
function pitFrame(tick:number, h:AuditHero, action?:TickAction) {
  return {tick, position:{...h.position}, acceptedIntent:h.intent, decision:decision(action),
    destination:h.destination ? {...h.destination} : null, attackTarget:h.attackTarget?.id ?? null, currentTarget:h.target?.id ?? null};
}
type DamageCounts = {total:number; champion:number; epic:number};
type PitCrossing = {combatDamageEvents:DamageCounts; pit:Pit; enteredTick:number; exit:ReturnType<typeof pitFrame>; returned:ReturnType<typeof pitFrame>};
// Read the fog-filtered projections during the callback. The borrowed context
// itself is live, but its projected unit snapshots belong to this decision.
function decisionView(ctx: TickContext) {
  return { tick:ctx.tick, self:ctx.self, allies:ctx.allies, sense:ctx.sense, contract:ctx.comms.activeContract };
}
function pathCoordinateMatches(view:ReturnType<typeof decisionView>, goal:Point) {
  const matches:{id:string;category:string;kind:string;hp:number|null;maxHp:number|null}[]=[];
  type ObservedUnit={id:string;position:Point;kind?:string;championId?:string;hp?:number|null;maxHp?:number|null};
  function collect(units:readonly ObservedUnit[], category:string) {
    for(const unit of units){
      // A camp with unknown HP carries its public home coordinate, not a sighting.
      if(category==='monster' && unit.hp===null) continue;
      if(unit.position.x===goal.x && unit.position.y===goal.y)
        matches.push({id:unit.id,category,kind:unit.championId ?? unit.kind ?? category,hp:unit.hp ?? null,maxHp:unit.maxHp ?? null});
    }
  }
  collect([view.self,...view.allies,...view.sense.visibleEnemies],'hero');
  collect(view.sense.minions,'minion');
  collect(view.sense.monsters,'monster');
  collect(view.sense.structures,'structure');
  collect(view.sense.wards,'ward');
  return matches;
}
function describeView(view: ReturnType<typeof decisionView>, action?:TickAction) {
  const {self,sense,contract}=view;
  const distance=(position:Point)=>Math.round(Math.sqrt(dist2(self.position,position)));
  const nearby=(heroes:ReadonlyArray<{hp:number;position:Point}>)=>{
    const distances=heroes.filter(h=>h.hp>0).map(h=>distance(h.position));
    return {aliveInView:distances.length,withinAttackRange:heroes.filter(h=>h.hp>0 && dist2(self.position,h.position)<=self.stats.attackRange**2).length,
      nearestDistance:distances.length?Math.min(...distances):null};
  };
  const target=(id:string|undefined)=>{
    if (!id) return null;
    const hero=id===self.id?self:view.allies.find(h=>h.id===id) ?? sense.visibleEnemies.find(h=>h.id===id);
    const unit=hero ?? sense.minions.find(m=>m.id===id) ?? sense.monsters.find(m=>m.id===id) ?? sense.structures.find(u=>u.id===id);
    const category=hero?'hero':!unit?null:'homeSide' in unit?'monster':'incomingMinionDamagePerTick' in unit?'minion':'structure';
    return {id,category,kind:unit && 'kind' in unit?unit.kind:null,hp:unit?.hp ?? null,
      maxHp:unit?.maxHp ?? null,distance:unit?.hp!=null?distance(unit.position):null};
  };
  return {tick:view.tick,self:{position:self.position,hp:self.hp,maxHp:self.maxHp,mana:self.mana,maxMana:self.maxMana,attackRange:self.stats.attackRange},
    ...(action?.move?.mode==='path_to' && {pathCoordinateMatches:pathCoordinateMatches(view,action.move.target)}),
    allies:nearby(view.allies),enemies:nearby(sense.visibleEnemies),castTarget:target(action?.cast?.targetUnitId),
    instantTarget:target(action?.instantCast?.targetUnitId),contract:contract && {id:contract.proposalId,status:contract.status,
      intent:contract.request.kind==='PROPOSE'?contract.request.intent:'SOS',target:target(contract.request.kind==='PROPOSE'?contract.request.targetId:contract.request.threatId),
      rally:contract.request.kind==='PROPOSE'?contract.request.rallyPos:null}};
}
const exampleOffsets=[0,1,58,59] as const;
function frameSlot() {
  return {action:undefined as TickAction|undefined, intent:'', x:0, y:0, goalX:NaN, goalY:NaN,
    view:undefined as ReturnType<typeof decisionView>|undefined, nextWaypoint:null as Point|null,
    headingX:0, headingY:0, dx:0, dy:0, allyPush:false, blockedCell:false, spellWall:false};
}
function summarizeFrames(frames:ReturnType<typeof frameSlot>[]) {
  const intents:Record<string,number>={}, moveModes:Record<string,number>={}, destinations:Record<string,number>={};
  const castTargets:Record<string,number>={};
  let reversals=0, allySeparationFrames=0, overlayBlockedFrames=0, spellWallFrames=0;
  for (const [i,f] of frames.entries()) {
    bump(intents,f.action?.intentTag ?? f.intent);
    bump(moveModes,f.action?.move?.mode ?? 'persistent');
    const mv=f.action?.move;
    if (mv?.mode==='step_dir') bump(destinations,'direction '+mv.dir.x+','+mv.dir.y);
    else if (Number.isFinite(f.goalX)) bump(destinations,f.goalX+','+f.goalY);
    for (const cast of [f.action?.cast,f.action?.instantCast]) if (cast)
      bump(castTargets,cast.slot+' '+(cast.targetUnitId ?? (cast.targetPos ? cast.targetPos.x+','+cast.targetPos.y : 'self/unspecified')));
    const prev=frames[i-1];
    if(prev && prev.headingX*f.headingX+prev.headingY*f.headingY<0) reversals++;
    allySeparationFrames+=Number(f.allyPush); overlayBlockedFrames+=Number(f.blockedCell); spellWallFrames+=Number(f.spellWall);
  }
  const examples=exampleOffsets.map(offset=>{
    const f=frames[offset]!;
    return {offset:offset+1, position:{x:f.x,y:f.y}, intent:f.intent, decision:decision(f.action),
      ...(f.view && {observation:describeView(f.view,f.action),nextWaypointAfterStep:f.nextWaypoint,stepDisplacement:{x:f.dx,y:f.dy}}),
      goal:Number.isFinite(f.goalX)?{x:f.goalX,y:f.goalY}:null, nextDirection:{x:f.headingX,y:f.headingY}};
  });
  return {frames:frames.length,intents,moveModes,destinations,castTargets,reversals,allySeparationFrames,overlayBlockedFrames,spellWallFrames,examples};
}
function stationaryNavigation(world:RiftWorld,h:AuditHero,goal:Point) {
  const current=world.nav.forSide(h.side), terrain=new RiftNavigation(world.lolRules);
  if(world.riftElement==='mountain') terrain.transform('mountain');
  // recordCache=false leaves the world's route and approach caches untouched.
  const route=(nav:RiftNavigation)=>({
    originOpen:nav.isWalkable(h.position), goalOpen:nav.isWalkable(goal),
    pathExists:nav.findPath(h.position,goal,false).length>0,
  });
  const rings=new Map<string,{owner:SeatId;center:Point;radius:number;expires:number;segments:number}>();
  for(const wall of world.skills.barriers){
    if(!wall.cells || wall.owner.spec.slug!=='jarvan_iv' || wall.primitiveId!=='P13') continue;
    const {owner,position:center,expires}=wall;
    const key=[owner.seatId,center.x,center.y,expires].join('/');
    const ring=rings.get(key);
    if(ring) ring.segments++;
    else rings.set(key,{owner:owner.seatId,center:{...center},radius:Math.sqrt(dist2(wall.a,center)),expires,segments:1});
  }
  return {tick:world.tick,side:h.side,terrain:route(terrain),current:route(current),rings:[...rings.values()]};
}
type StuckEvidence = { startTick:number; endTick:number; from:Point; to:Point; destination:Point|null; distanceToDestination:number|null;
  travel:number; netDisplacement:number; maxExcursion:number; controlFrames:number; castLockFrames:number; attackWindupFrames:number;
  recallFrames:number; teleportFrames:number; lockedFrames:number; classification:string; intent:string; navigation?:ReturnType<typeof stationaryNavigation>; frameSummary:ReturnType<typeof summarizeFrames> };
type UltEvidence = { startTick:number; endTick:number; plannedEnd:number; hp:number; alive:boolean; move:TickAction['move']|null;
  cast:string|null; instantCast:string|null; controls:Record<string,number>; forcedMovement:boolean; damagedThisTick:boolean;
  startPosition:Point; endPosition:Point };
class Trace {
  action?: TickAction;
  recallAt = 0;
  recallStart:number|null=null;
  recallPlan:number|null=null;
  recallCause?:Cause;
  allyPushTick=-1;
  nextFrameIndex=0;
  hadNavigation=false;
  pendingView?:ReturnType<typeof decisionView>;
  readonly frames=Array.from({length:60},frameSlot);
  outsideSince: number | null = null;
  lastPoint: Point = { x: 0, y: 0 };
  insideFountain = true;
  wasAlive = true;
  motion?: ReturnType<typeof motionWindow>;
  excursion?: ReturnType<typeof excursion>;
  lastChampionCombat = -1;
  damageCounts:DamageCounts = {total:0,champion:0,epic:0};
  damageTick=-1;
  previousDamage:DamageCounts = {total:0,champion:0,epic:0};
  shoppingWindow?: FountainReturn;
  forensicEvents = { recallInterruptions:[] as RecallLoss[], pitReturns:[] as PitCrossing[], stuckWindows:[] as StuckEvidence[], fountainReturns:[] as FountainReturn[], earlyUltCancels:[] as UltEvidence[] };
  ringTicks = 0;
  lastGold = 0;
  lastBag: (string|undefined)[] = [];
  intents: { tag: string; tick: number }[] = [];
  pairs: Record<string, number> = {};
  pit?: Pit;
  lastPitExit?: { tick: number; pit: Pit; withoutHit: boolean; damageBeforeExit:DamageCounts; frame:ReturnType<typeof pitFrame>; enteredTick:number };
  lastEpicHit: Record<Pit, number> = { baron: -1, dragon: -1 };
  enteredPit = 0;
  ult?: { start: number; end: number; position:Point };
  stasisStart: number | null = null;
  evidence: Record<string, Sample[]> = {};
  counts = { recallRequests: 0, recallStarts: 0, recallCompletions: 0, cancelledRecalls: 0, fountainBounces: 0,
    stuckTicks: 0, stuckWindows: 0, intentReversals: 0, pitOscillations: 0, missedSmites: 0, earlyUltCancels: 0,
    zhonyaStarts: 0, zhonyaPairs: 0, zhonyaMalformed: 0 };
  itemActives: Record<string, number> = {};
  note(kind: string, tick: number, detail: string) {
    const examples = this.evidence[kind] ??= [];
    if (examples.length < 4) examples.push({ tick, detail });
  }
}

export const forensicDefinitions = {
  recall: '请求为通过控制器的 recall 指令，开始为实际回城表情事件，完成由 lastRecall 确认。中断从已开始而未完成且读条消失判定。',
  fountain: '泉内采用引擎 inFountain。连续存活的出泉者在 60t 内返回计一次；圈边逗留为泉内判定半径至地图标注泉半径之间、存活且相邻帧坐标不变。',
  stuck: '泉外存活且有尚未到达的移动指令（含持续目的地），连续 60t 净位移 <30u，计 60 个 stuckTicks。相邻不重叠窗口共用端点；失去移动指令即断开。',
  motionEvidence: '窗口每步累计实际路程、离起点最大位移及步末控制/施法/普攻/回城/传送锁。抵达以引擎再寻路容差2u判定；曾离开起点30u后返回单列。部分受控不说明剩余帧停滞原因。未解释保持原值。',
  returnEvidence: '从出泉到重新入泉（含首尾）观察对方存活英雄/兵是否位于权威地图高地，有无实际英雄伤害交互、受伤或回城。返回后至再度出泉、死亡或60t观察商店操作、金币和背包变化；shopObserved 为伴随请求的金币/装备变化。',
  decisionExamples:'offset 1/2/59/60 的 observation 取自本席决策时的视野，施放与合约目标按明示 ID 查询。pathCoordinateMatches 列举原始 path_to 坐标与当帧观测单位的全部精确重合，仅为几何证据。隐藏野怪的公开营地坐标不计，眼位未暴露的血量保留 null。不可见血量、距离保留 null。人数排除死亡者和自己，withinAttackRange 使用本人面板普攻距离。nextWaypointAfterStep 是步末引擎保留的下一路点，stepDisplacement 是该步实际净位移（含碰撞），不会重新寻路。',
  frameEvidence: '60个步末帧；reversals是相邻导航腿/方向点积为负。allySeparationFrames为引擎同队英雄碰撞处理产生非零校正的帧，未推断卡死。overlayBlockedFrames为基础地形可走而当前阵营导航不可走的帧，可能含山脉峡谷。spellWallFrames仅计已知技能墙/柱覆盖当前格。',
  recallEvidence: '观测结算调用前后回城读条的实际变化，优先记录最内层已观测的有效伤害，并区分实际执行的移动、被接受的施法和未观测的清除。零有效伤害不列作有效伤害。',
  intents: '引擎接受的不同标签发生 A→B→A，首尾相距 ≤45t。频率除以整场已过 tick 再乘 1000。',
  pit: '有存活史诗怪时，进入地图 pit 半径，离开后 45t 内重入同坑；首次停留和离坑期间未对该坑史诗造成伤害。死亡重置。',
  smite: '敌方拿下史诗瞬间，己方存活且惩戒就绪、距离 ≤1400u。证据区分 550u 内可施放与外围站位。指标为错失候选，无法证明上一决策帧出现斩杀窗口。',
  ult: '无回放时，以实际 R 施放后 R.activeUntil 与 castLockUntil 同步成立的引导为起点；在预定结束前引导消失且距开引导 <5t 计入。含控制、死亡等外因；同 tick 内建立并消失的读条不可见。',
  zhonya: '按同席 zhonya_stasis 的启闭 transform 事件配对，跨度须为 50t；未到期者单列 pending，未闭合且过期/跨度不符记 malformed。',
};

export class Forensics {
  private traces = seats(() => new Trace());
  private cursor = 0;
  private epicByKind = new Map<string, Pit>(pits.flatMap(p => RIFT_MAP_SPEC.pits[p].occupants.map(kind => [kind, p] as const)));
  wrap(controller: SeatControllerMap): SeatControllerMap {
    return { ...controller, onMatchStart: controller.onMatchStart?.bind(controller), onTick: (id, ctx) => {
      const trace = this.traces[id];
      trace.action = undefined;
      const result = controller.onTick(id, ctx);
      if (!result.error && !result.faultKind && !result.timedOut) trace.action = result.action;
      const i=trace.nextFrameIndex;
      const move=trace.action?.move;
      const mayMove=move?move.mode==='path_to' || move.mode==='step_dir':trace.hadNavigation;
      if (trace.action && mayMove && (i<2 || i>=58) && trace.wasAlive && !trace.insideFountain)
        trace.pendingView=decisionView(ctx);
      return result;
    } };
  }
  attach(world: RiftWorld) {
    for (const h of world.heroList) {
      const s = this.traces[h.seatId];
      s.lastPoint = { ...h.position };
      s.insideFountain = world.inFountain(h);
      s.hadNavigation=!!(h.destination || h.direction);
    }
    const separate=world.space.separate.bind(world.space);
    world.space.separate=(...args)=>{
      const units=separate(...args);
      if (args[1]===60) for (const u of units) if(u.type==='hero' && (u.pushX || u.pushY))
        this.traces[u.seatId].allyPushTick=world.tick;
      return units;
    };
    // moveOrder is the resolver used for both player commands and engine-forced movement.
    const movement=world as unknown as {moveOrder:(h:AuditHero, move:NonNullable<TickAction['move']>)=>void};
    const moveOrder=movement.moveOrder.bind(world);
    movement.moveOrder=(h,command)=>{
      const before=h.recallAt;
      moveOrder(h,command);
      if(before && !h.recallAt) {
        const trace=this.traces[h.seatId];
        trace.recallCause ??= {kind:'move_order',command,submitted:command===trace.action?.move};
      }
    };
    const cast=world.skills.cast.bind(world.skills);
    world.skills.cast=(h,command)=>{
      const before=h.recallAt, accepted=cast(h,command);
      if(before && !h.recallAt && accepted)
        this.traces[h.seatId].recallCause ??= {kind:'accepted_cast',command};
      return accepted;
    };
    const damage = world.damage.bind(world);
    world.damage = (...args) => {
      const [source, target] = args;
      const recalling=target.type==='hero' && target.recallAt;
      const dealt = damage(...args);
      if (recalling && target.type==='hero' && !target.recallAt && dealt>0)
        this.traces[target.seatId].recallCause ??= {kind:'damage',source:source?.id ?? null,sourceType:source?.type ?? null,
          dealt,damageType:args[3],hit:args[4] ?? 'effect'};
      if (dealt > 0) {
        const attacker=source?.type==='hero' ? source : source?.type==='summon' ? source.owner : undefined;
        const victim=target.type==='hero' ? target : target.type==='summon' ? target.owner : undefined;
        const champion=!!attacker && !!victim && attacker.side!==victim.side;
        const epic=(source?.type==='monster' && this.epicByKind.has(source.kind)) ||
          (target.type==='monster' && this.epicByKind.has(target.kind));
        for (const seat of [attacker, victim===attacker ? undefined : victim]) if (seat) {
          const trace=this.traces[seat.seatId], counts=trace.damageCounts;
          if (trace.damageTick!==world.tick) {
            Object.assign(trace.previousDamage,counts);
            trace.damageTick=world.tick;
          }
          counts.total++; if (champion) counts.champion++; if (epic) counts.epic++;
        }
      }
      if (dealt > 0 && target.type === 'hero' && source && source.side && source.side !== target.side) {
        const attacker = source.type === 'hero' ? source : source.type === 'summon' ? source.owner : undefined;
        if (attacker) {
          this.traces[target.seatId].lastChampionCombat = world.tick;
          this.traces[attacker.seatId].lastChampionCombat = world.tick;
        }
      }
      if (dealt > 0 && target.type === 'monster') {
        const pit = this.epicByKind.get(target.kind);
        const owner = source?.type === 'hero' ? source : source?.type === 'summon' ? source.owner : undefined;
        if (pit && owner) this.traces[owner.seatId].lastEpicHit[pit] = world.tick;
      }
      return dealt;
    };
    const emit = world.emit.bind(world);
    world.emit = event => {
      if (event.kind==='emote' && event.emote==='recall') {
        const trace=this.traces[event.seatId];
        trace.recallStart=event.tick; trace.recallPlan=world.heroes[event.seatId].recallAt || null;
      }
      if (event.kind === 'epic_objective') for (const h of world.heroList) {
        if (h.side === event.creditedSide || !h.hp || !h.summoners.some(slot => slot.spell === 'smite' && !slot.cooldownTicks)) continue;
        const range = Math.sqrt(dist2(h.position, event.position));
        if (range > 1400) continue;
        const s = this.traces[h.seatId];
        s.counts.missedSmites++;
        s.note('missedSmites', event.tick, event.monster + ' ' + Math.round(range) + 'u ' + (range <= 550 ? 'in-range' : 'outside-cast-range'));
      }
      emit(event);
    };
  }

  afterStep(world: RiftWorld) {
    const t = world.tick;
    for (; this.cursor < world.events.length; this.cursor++) {
      const e = world.events[this.cursor]!;
      if (!('seatId' in e)) continue;
      const s = this.traces[e.seatId];
      if (e.kind === 'emote' && e.emote === 'recall') s.counts.recallStarts++;
      if (e.kind === 'intent') {
        const [a, b] = s.intents;
        if (a && b && a.tag === e.intentTag && e.tick - a.tick <= 45) {
          s.counts.intentReversals++; bump(s.pairs, [a.tag, b.tag].sort().join(' ↔ '));
        }
        if (s.intents.length === 2) s.intents.shift();
        s.intents.push({ tag: e.intentTag, tick: e.tick });
      }
      if (e.kind === 'cast') {
        if (e.slot === 'ITEM_ACTIVE' && e.itemId && !nonCombat.has(e.itemId)) bump(s.itemActives, e.itemId);
        if (e.slot === 'R') {
          const h = world.heroes[e.seatId], end = h.skills.R.activeUntil;
          if (end && end > t && h.castLockUntil === end) s.ult = { start: t, end, position:{...e.position} };
        }
      }
      if (e.kind === 'transform' && e.formId === 'zhonya_stasis') {
        if (e.active) {
          if (s.stasisStart !== null) s.counts.zhonyaMalformed++;
          s.stasisStart = t; s.counts.zhonyaStarts++;
        } else {
          if (s.stasisStart !== null && t - s.stasisStart === 50) s.counts.zhonyaPairs++;
          else s.counts.zhonyaMalformed++;
          s.stasisStart = null;
        }
      }
    }
    const live = { dragon: false, baron: false };
    for (const m of world.monsters) {
      const pit = this.epicByKind.get(m.kind);
      if (pit && m.hp) live[pit] = true;
    }
    for (const h of world.heroList) this.track(world, h, live);
  }

  private track(world: RiftWorld, h: AuditHero, live: Record<Pit, boolean>) {
    const s = this.traces[h.seatId], t = world.tick, inside = world.inFountain(h), alive = h.hp > 0;
    const move = s.action?.move, point = h.position;
    if (move?.mode === 'recall') s.counts.recallRequests++;
    if (h.lastRecall === t) s.counts.recallCompletions++;
    if ((s.recallAt && !h.recallAt && h.lastRecall !== t) ||
        (!s.recallAt && !h.recallAt && s.counts.recallStarts > s.counts.recallCompletions + s.counts.cancelledRecalls)) {
      s.forensicEvents.recallInterruptions.push({startTick:s.recallStart,endTick:t,plannedEnd:s.recallPlan,
        hp:h.hp,cause:s.recallCause ?? {kind:'unobserved'},decision:decision(s.action),controls:controlState(h,t),lastDamageTick:h.lastDamage,forcedMovement:!!h.forcedMove});
      s.counts.cancelledRecalls++; s.note('cancelledRecalls', t, 'move=' + (move?.mode ?? '-') + ' hp=' + h.hp + ' damageTick=' + h.lastDamage);
    }
    if (!h.recallAt) { s.recallStart=null; s.recallPlan=null; }
    s.recallCause=undefined;
    s.recallAt = h.recallAt;
    if (s.ult && (t >= s.ult.end || h.skills.R.activeUntil !== s.ult.end || h.castLockUntil !== s.ult.end)) {
      if (t < s.ult.end && t - s.ult.start < 5) {
        s.forensicEvents.earlyUltCancels.push({ startTick:s.ult.start, endTick:t, plannedEnd:s.ult.end, hp:h.hp, alive,
          move:move ? structuredClone(move) : null, cast:s.action?.cast?.slot ?? null, instantCast:s.action?.instantCast?.slot ?? null,
          controls:controlState(h,t), forcedMovement:!!h.forcedMove, damagedThisTick:h.lastDamage===t,
          startPosition:s.ult.position, endPosition:{...point} });
        s.counts.earlyUltCancels++; s.note('earlyUltCancels', t, 'start=' + s.ult.start + ' move=' + (move?.mode ?? '-') + ' hp=' + h.hp);
      }
      s.ult = undefined;
    }
    if (s.shoppingWindow) {
      const returned=s.shoppingWindow;
      if (!alive || !s.insideFountain || t>returned.returnTick+60) s.shoppingWindow=undefined;
      else {
        returned.shopObservationEnd=t;
        returned.shopRequested ||= !!s.action?.shopOp;
        if (s.action?.shopOp && (h.gold < s.lastGold || h.inventory.some((slot,i) => slot?.itemId !== s.lastBag[i]))) returned.shopObserved=true;
      }
    }
    if (alive && s.wasAlive && s.insideFountain && !inside) s.excursion=excursion(t,h);
    const trip=s.excursion;
    if (trip && (!alive || t-trip.exitTick>60)) s.excursion=undefined;
    else if (trip) {
      const highland=RIFT_MAP_SPEC.bases[h.side].highland.polygon;
      trip.enemyChampionHighland ||= world.teams[h.side==='blue'?'red':'blue'].some(enemy=>enemy.hp>0 && pointInPolygon(enemy.position,highland));
      trip.enemyMinionHighland ||= world.minions.some(minion=>minion.side!==h.side && minion.hp>0 && pointInPolygon(minion.position,highland));
      trip.championCombat ||= s.lastChampionCombat===t;
      trip.tookDamage ||= h.lastDamage===t;
      trip.recallRequested ||= move?.mode==='recall';
      trip.recallCompleted ||= h.lastRecall===t;
      if (inside) {
        const returned = { ...trip, returnTick:t, returnPosition:{...point}, returnIntent:h.intent, shopObserved:false,
          shopRequested:false, shopObservationEnd:t };
        s.forensicEvents.fountainReturns.push(returned);
        s.shoppingWindow=returned; s.excursion=undefined;
      }
    }
    if (!alive || !s.wasAlive) { s.outsideSince = null; s.pit = undefined; s.lastPitExit = undefined; }
    else if (inside !== s.insideFountain) {
      if (!inside) s.outsideSince = t;
      else if (s.outsideSince !== null) {
        if (t - s.outsideSince <= 60) { s.counts.fountainBounces++; s.note('fountainBounces', t, 'exit=' + s.outsideSince); }
        s.outsideSince = null;
      }
    }
    const f = RIFT_MAP_SPEC.bases[h.side].fountain;
    if (alive && !inside && dist2(point, f.center) <= f.radius ** 2 && dist2(point, s.lastPoint) === 0) s.ringTicks++;
    const dest = move?.mode === 'path_to' ? move.target : h.destination;
    const dir = move?.mode === 'step_dir' ? move.dir : h.direction;
    const moving = (!move || move.mode === 'step_dir' || move.mode === 'path_to') &&
      ((dest && dist2(point, dest) > 0) || (dir && (dir.x || dir.y)));
    if (alive && s.wasAlive && !inside && !s.insideFountain && moving) {
      const w=s.motion ??= motionWindow(t-1,s.lastPoint);
      const f=s.frames[t-w.tick-1]!;
      if (f) {
        const waypoint=h.leg?.target ?? h.path[h.waypoint];
        const leg=waypoint ?? dest;
        if(s.pendingView) {
          f.dx=point.x-s.lastPoint.x; f.dy=point.y-s.lastPoint.y;
          f.view=s.pendingView;
          f.nextWaypoint=waypoint?{...waypoint}:null;
        }
        f.action=s.action; f.intent=h.intent; f.x=point.x; f.y=point.y;
        f.goalX=dest?.x ?? NaN; f.goalY=dest?.y ?? NaN;
        f.headingX=dir?.x ?? (leg ? leg.x-point.x : 0); f.headingY=dir?.y ?? (leg ? leg.y-point.y : 0);
        f.allyPush=s.allyPushTick===t;
        const nav=world.nav.forSide(h.side), cell=cellOf(point);
        f.blockedCell=!!nav.terrain.walkable[cell] && !nav.isWalkable(point);
        f.spellWall=f.blockedCell && (world.skills.barriers.some(b=>b.cells?.includes(cell)) ||
          world.deployables.some(d=>d.wallCells?.includes(cell)));
      }
      w.travel+=Math.sqrt(dist2(point,s.lastPoint));
      w.maxExcursion2=Math.max(w.maxExcursion2,dist2(w.origin,point));
      const control=movementLocks(h,t), cast=h.castLockUntil>t, attack=h.attackAt>t;
      w.controlFrames+=Number(control); w.castLockFrames+=Number(cast); w.attackWindupFrames+=Number(attack);
      w.recallFrames+=Number(!!h.recallAt); w.teleportFrames+=Number(!!h.teleportAt);
      w.lockedFrames+=Number(control || cast || attack || !!h.recallAt || !!h.teleportAt);
      if (t - s.motion.tick === 60) {
        if (dist2(point, s.motion.origin) < 30 ** 2) {
          const distanceToDestination=dest ? Math.sqrt(dist2(point,dest)) : null;
          const classification=distanceToDestination!==null && distanceToDestination<=2 ? 'at_destination' :
            w.maxExcursion2>=30**2 ? 'went_out_and_returned' : w.lockedFrames===60 ? 'locked_entire_window' :
            w.lockedFrames>0 ? 'partly_locked' : w.travel<1 ? 'stationary_unexplained' : 'local_motion_unexplained';
          s.forensicEvents.stuckWindows.push({startTick:w.tick,endTick:t,from:w.origin,to:{...point},destination:dest?{...dest}:null,
            distanceToDestination, travel:w.travel,netDisplacement:Math.sqrt(dist2(point,w.origin)),maxExcursion:Math.sqrt(w.maxExcursion2),
            controlFrames:w.controlFrames,castLockFrames:w.castLockFrames,attackWindupFrames:w.attackWindupFrames,recallFrames:w.recallFrames,
            teleportFrames:w.teleportFrames,lockedFrames:w.lockedFrames,classification,intent:h.intent,...(classification==='stationary_unexplained' && dest ? {navigation:stationaryNavigation(world,h,dest)} : {}),frameSummary:summarizeFrames(s.frames)});
          s.counts.stuckTicks += 60; s.counts.stuckWindows++;
          s.note('stuckTicks', t, JSON.stringify({ from: s.motion.origin, to: point, dest, dir, intent: h.intent, stunned: h.stunned, root: h.rooted, attackAt: h.attackAt }));
        }
        s.motion = undefined;
      }
    } else s.motion = undefined;
    s.pendingView=undefined;
    s.hadNavigation=!!(h.destination || h.direction);
    if(s.motion) s.nextFrameIndex=t-s.motion.tick;
    else if(s.nextFrameIndex) {
      for(const i of exampleOffsets) { s.frames[i]!.view=undefined; s.frames[i]!.nextWaypoint=null; }
      s.nextFrameIndex=0;
    }
    const pit = alive ? pits.find(key => live[key] && dist2(point, RIFT_MAP_SPEC.pits[key].center) <= RIFT_MAP_SPEC.pits[key].radius ** 2) : undefined;
    if (s.pit !== pit) {
      if (s.pit) s.lastPitExit = live[s.pit] ? { tick: t, pit: s.pit, withoutHit: s.lastEpicHit[s.pit] < s.enteredPit, enteredTick:s.enteredPit,damageBeforeExit:{...(s.damageTick===t ? s.previousDamage : s.damageCounts)},frame:pitFrame(t,h,s.action) } : undefined;
      if (pit) {
        const exit = s.lastPitExit;
        if (exit?.pit === pit && exit.withoutHit && t - exit.tick <= 45 && s.lastEpicHit[pit] < exit.tick) {
          s.forensicEvents.pitReturns.push({pit,combatDamageEvents:{
            total:s.damageCounts.total-exit.damageBeforeExit.total,champion:s.damageCounts.champion-exit.damageBeforeExit.champion,
            epic:s.damageCounts.epic-exit.damageBeforeExit.epic},enteredTick:exit.enteredTick,exit:exit.frame,returned:pitFrame(t,h,s.action)});
          s.counts.pitOscillations++; s.note('pitOscillations', t, pit + ' exit=' + exit.tick);
        }
        s.enteredPit = t;
      }
      s.pit = pit;
    }
    if (s.shoppingWindow || s.excursion) {
      s.lastGold=h.gold;
      for (let i=0;i<h.inventory.length;i++) s.lastBag[i]=h.inventory[i]?.itemId;
    }
    s.insideFountain = inside; s.wasAlive = alive;
    s.lastPoint.x = point.x; s.lastPoint.y = point.y;
  }

  snapshot(world: RiftWorld) {
    return seats(id => {
      const s = this.traces[id], bill = world.heroes[id].bill;
      const unused = bill.deathTraces.flatMap(d => d.unusedActiveItems);
      const rate = world.tick ? s.counts.intentReversals * 1000 / world.tick : 0;
      const late = s.stasisStart !== null && world.tick >= s.stasisStart + 50;
      return { ...s.counts, faults: bill.faults.length, timeouts: bill.cpu.timeoutCount, cpuPeakMs: bill.cpu.peakMs,
        fountainRingDwellSec: s.ringTicks / TICK_RATE_HZ, fountainEdgeSeconds: s.ringTicks / TICK_RATE_HZ,
        intentFlipsPer1000: rate, intentReversalsPer1000Ticks: rate,
        intentTopPairs: Object.entries(s.pairs).sort((a,b) => b[1] - a[1]).slice(0,5).map(([pair,count]) => ({ pair,count })),
        unusedActiveItems: unused, potionFalsePositives: unused.filter(item => potion.has(item)).length,
        zhonyaMalformed: s.counts.zhonyaMalformed + Number(late), zhonyaPending: Number(s.stasisStart !== null && !late),
        openZhonya:s.stasisStart===null ? null : {startTick:s.stasisStart,plannedEnd:s.stasisStart+50,observedThrough:world.tick},
        itemActives: { ...s.itemActives }, forensicEvents:structuredClone(s.forensicEvents), evidence: structuredClone(s.evidence) };
    });
  }
}
export type SeatForensics = ReturnType<Forensics['snapshot']>[SeatId];
