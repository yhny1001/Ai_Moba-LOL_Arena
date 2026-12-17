import { expect, it } from 'vitest';
import { lolArena } from '../../rift-sim/test/fixtures.js';
import { updateBattlefield } from '../../rift-sim/src/battlefield.js';
import { LOL_CATALOG } from '../../hero-catalog/src/index.js';
import { PlayerObservationSchema } from '@arena/protocol';
import { runInNewContext } from 'node:vm';
import { createLolBaselineWorkspace, createSdkHelpers, createSmokeObservation, SeatRuntime } from '../src/index.js';
import { towerSafety } from '../src/lane-safety.js';

function workspaceMacro(ctx: ReturnType<typeof createSmokeObservation> & ReturnType<typeof createSdkHelpers>) {
  const mod = { exports: {} as { macroTactics: (c: unknown) => { flankCorridors: (p: { x: number; y: number }) => { pos: { x: number; y: number }; angleDeg: number }[]; pitTacticalPoints: (pit: 'dragon' | 'baron') => { pitCenter: { x: number; y: number }; zoneChokes: { x: number; y: number }[]; ambushBrushes: { x: number; y: number }[]; visionLine: { x: number; y: number }[] } } } };
  runInNewContext(towerSafety, { module: mod, exports: mod.exports });
  return mod.exports.macroTactics(ctx);
}

function fixture(idle=false,liveCatalog=false,plan?: 'siege' | 'retreat' | 'collect' | 'blockedDodge' | 'defendWave' | 'withdraw' | 'pit' | 'regroup') {
  const o=PlayerObservationSchema.parse(createSmokeObservation('B3',10000,true));
  o.self.position={x:8000,y:8000};
  o.self.attackWindupTicks=0;
  for (const a of o.allies) a.position={x:7950,y:8000};
  const files=createLolBaselineWorkspace().files;
  const order = plan==='siege' ? { siege:true, structure:{id:'red-mid-crystal'} } : plan==='retreat' ? {hold:true} :
    plan==='collect' ? {lanePhase:true,holdForFarm:true,waveToCollect:true} : plan==='pit' ? {epic:true,obj:{id:'baron'}} : {};
  const attack = `({move:{mode:'path_to',target:{x:8200,y:8050}},cast:{slot:'AA',targetUnitId:o.structure?.id || o.obj?.id || 'wave'},
      instantCast:{slot:'Q',targetUnitId:o.obj?.id || 'wave'}})`;
  const retreat = `({move:{mode:'path_to',target:{x:7000,y:7000}},intentTag:'脱战补给'})`;
  const command = plan==='regroup' ? "require('./recall').fallBack(c,o,false)" : plan==='defendWave' ?
    `({move:{mode:'stop'},cast:{slot:'AA',targetUnitId:o.target.id},intentTag:'守卫高地'})` : plan==='retreat' || plan==='withdraw' ? retreat : plan==='collect' ?
    `({move:{mode:'path_to',target:{x:7000,y:7000}},intentTag:'等待补刀'})` : idle ? '({})' : attack;
  // Keep the entry dispatcher and combat modules. Only replace the lane planner.
  const vm=new SeatRuntime({...files,'macro.js':`module.exports=c=>({side:'blue',role:'mid',dist:(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),
    enemies:c.sense.visibleEnemies,focus:c.sense.visibleEnemies[0],obj:c.sense.monsters[0],request:c.comms.activeContract?.request,
    ${plan==='blockedDodge' ? "guardMove:a=>{if(a.move.mode==='step_dir' || c.tick===10001)a.move={mode:'stop'};}," : ''}
    ${plan==='defendWave' ? "defense:true,target:c.sense.minions[0]," : ''}
    ${plan==='withdraw' ? "hold:true,threatened:true,retreat:{x:7000,y:7000}," : ''}
    ...${JSON.stringify(order)},safeLanding:()=>true,knownTurrets:[],wave:[],fountain:{x:100,y:100},alliesNear:4,enemiesNear:1});`,
    'base.js':`module.exports=Object.assign((c,o)=>${command},{reset(){},opening(){}});`});
  const step=(wall=false)=>{
    const helpers=createSdkHelpers(o,liveCatalog?LOL_CATALOG:undefined);
    const nav=wall ? {...helpers.nav,isWalkable:(p:{x:number})=>p.x>=8000} : helpers.nav;
    const result=vm.onTick({...o,...helpers,nav});
    expect(result.error).toBeUndefined();
    return result.action;
  };
  const enemy=(seatId:'R1'|'R2'|'R3'|'R4',x:number)=>({id:seatId,seatId,championId:'training_archer',position:{x,y:8000},hp:1000,maxHp:1000,
    shield:0,mana:100,maxMana:100,level:11,velocity:{x:0,y:0},attackRange:500,observedCasts:[]});
  return {o,vm,step,enemy};
}

it('keeps a planned wave attack when a nearby foe triggers an out-of-range focus swap',async()=>{
  const {o,vm,step,enemy}=fixture(false,false,'defendWave');
  try {
    o.self.stats.attackRange=525;
    o.self.attackCooldownTicks=0;
    for (const k of ['Q','W','E','R'] as const) o.self.skills[k].cooldownTicks=100;
    o.sense.minions=[{id:'siege',kind:'siege',lane:'mid',side:'red',hp:600,maxHp:800,
      position:{x:8500,y:8000},velocity:{x:0,y:0},targetId:null,incomingTowerDamagePerTick:0,incomingMinionDamagePerTick:0}];
    const focus=enemy('R4',8670);
    o.sense.visibleEnemies=[focus,enemy('R2',8157)];
    expect(step().cast).toEqual({slot:'AA',targetUnitId:'siege'});
    o.tick++;
    focus.position.x=8440;
    expect(step().cast).toEqual({slot:'AA',targetUnitId:'R4'});
  } finally {await vm.close();}
});

it('keeps an active regroup when a flashed carry is exposed and nearby numbers improve',async()=>{
  const {o,vm,step,enemy}=fixture(false,false,'regroup');
  try {
    const carry={...enemy('R4',8300),observedCasts:[{slot:'SUMMONER_1' as const,tick:o.tick,summonerSpell:'flash' as const}]};
    o.sense.visibleEnemies=[carry];
    expect(step()).toMatchObject({intentTag:'等待队友',move:{mode:'path_to',target:{x:100,y:100}}});
    o.tick++;
    carry.hp=1;
    expect(step().intentTag).toBe('集火英雄');
  } finally {await vm.close();}
});

it('preserves a pending last hit when a flashed carry comes into view, unless a lethal hit is ready',async()=>{
  const {o,vm,step,enemy}=fixture(false,false,'collect');
  try {
    const carry={...enemy('R4',8300),observedCasts:[{slot:'SUMMONER_1' as const,tick:o.tick,summonerSpell:'flash' as const}]};
    o.sense.visibleEnemies=[carry];
    expect(step()).toMatchObject({intentTag:'等待补刀',move:{mode:'path_to',target:{x:7000,y:7000}}});
    o.tick++;
    carry.hp=1;
    expect(step().intentTag).toBe('集火英雄');
  } finally {await vm.close();}
});

it('records a witnessed flash before a teleport early return and attacks the exposed carry on the following tick',async()=>{
  const {o,vm,step,enemy}=fixture();
  try {
    o.self.teleportTicksRemaining=1;
    o.sense.visibleEnemies=[enemy('R3',8250),{...enemy('R4',8300),observedCasts:[{slot:'SUMMONER_1',tick:o.tick,summonerSpell:'flash'}]}];
    expect(step()).toEqual({});
    o.tick++; o.self.teleportTicksRemaining=0; o.sense.visibleEnemies[1]!.observedCasts=[];
    const a=step();
    expect(a.intentTag).toBe('集火英雄');
    expect(a.cast?.targetUnitId ?? a.cast?.targetPos).toEqual(a.cast?.targetUnitId?'R4':o.sense.visibleEnemies[1]!.position);
    o.tick+=5999;
    expect(step().intentTag).not.toBe('集火英雄');
  } finally {await vm.close();}
});

function lockTrap(o: ReturnType<typeof fixture>['o']) {
  o.comms.activeContract={proposalId:'trap',initiator:'B3',openedTick:9900,lockedTick:9990,executeTick:10000,status:'LOCKED_CONTRACT',
    responses:[],request:{kind:'PROPOSE',intent:'GANK',tactic:'BAIT_TRAP',rallyPos:o.self.position,etaTicks:0,invitedSeats:['B1','B5']}};
}

it('suppresses a wave attack and instant spell during a locked trap and opens fire on facecheck',async()=>{
  const {o,vm,step,enemy}=fixture();
  try {
    lockTrap(o);
    expect(step()).toMatchObject({move:{mode:'stop'}});
    expect(step().cast).toBeUndefined(); expect(step().instantCast).toBeUndefined();
    o.tick++; o.sense.visibleEnemies=[enemy('R4',8150)];
    const a=step(); expect(a.intentTag).toBe('集火英雄'); expect(a.cast).toBeDefined();
  } finally {await vm.close();}
});

it.each(['siege','retreat'] as const)('keeps the current %s order when a trap is called in the open',async plan=>{
  const {o,vm,step}=fixture(false,false,plan);
  try {
    lockTrap(o);
    const action=step();
    if (plan==='siege') expect(action.cast?.targetUnitId).toBe('red-mid-crystal');
    else expect(action.move).toEqual({mode:'path_to',target:{x:7000,y:7000}});
  } finally {await vm.close();}
});

it('does not stand exposed to ranged attacks while waiting for a melee ambush',async()=>{
  const {o,vm,step,enemy}=fixture();
  try {
    o.self.stats.attackRange=125;
    for (const s of Object.values(o.self.skills)) s.cooldownTicks=60;
    o.sense.visibleEnemies=[enemy('R4',8450)];
    lockTrap(o);
    expect(step().move?.mode).toBe('path_to');
  } finally {await vm.close();}
});

it('redirects both pit attack channels when a jungler enters the pit above secure health',async()=>{
  const {o,vm,step,enemy}=fixture();
  try {
    o.sense.monsters=[{id:'baron',kind:'baron',homeSide:null,hp:8000,maxHp:9000,position:o.self.position,respawnTicksRemaining:null}];
    o.sense.visibleEnemies=[enemy('R2',8300)];
    const a=step(); expect(a.intentTag).toBe('集火英雄'); expect(a.cast).toBeDefined();
    for (const c of [a.cast,a.instantCast]) expect(c?.targetUnitId).not.toBe('baron');
  } finally {await vm.close();}
});

it('rejects blocked flank destinations even when navigation returns a partial path to the edge',()=>{
  const o=createSmokeObservation('B3',10000,true);
  const sdk=createSdkHelpers(o);
  const nav={...sdk.nav,findPath:()=>[o.self.position]};
  const tactics=workspaceMacro({...o,...sdk,nav});
  const routes=tactics.flankCorridors({x:130,y:12000});
  expect(routes.length).toBeGreaterThan(0);
  for (const route of routes) expect(nav.isWalkable(route.pos)).toBe(true);
});

it('does not send a retreating flanker back toward a visible carry',async()=>{
  const {o,vm,step,enemy}=fixture(false,false,'retreat');
  try {
    o.self.hp=Math.floor(o.self.maxHp*0.06);
    o.playbook!.seatDirectives.B3!.comboRole='side_split_flank';
    o.playbook!.primaryEngageSeat='B1';
    o.sense.visibleEnemies=[enemy('R4',8800)];
    expect(step()).toMatchObject({intentTag:'脱战补给',move:{mode:'path_to',target:{x:7000,y:7000}}});
  } finally {await vm.close();}
});

it('routes the designated flanker along a walkable 60–120 degree corridor until the front line engages',async()=>{
  const {o,vm,step,enemy}=fixture();
  try {
    o.playbook!.seatDirectives.B3!.comboRole='side_split_flank'; o.playbook!.primaryEngageSeat='B1';
    o.sense.visibleEnemies=[enemy('R4',8800)];
    const first=workspaceMacro({...o,...createSdkHelpers(o)}).flankCorridors(o.sense.visibleEnemies[0]!.position)[0]!;
    expect(first.angleDeg).toBeGreaterThanOrEqual(60); expect(first.angleDeg).toBeLessThanOrEqual(120);
    expect(step()).toMatchObject({move:{mode:'path_to',target:first.pos}});
    o.tick++; o.allies.find(a=>a.seatId==='B1')!.position={x:8600,y:8000};
    o.sense.visibleEnemies[0]!.stunnedTicks=12;
    expect(step().intentTag).toBe('集火英雄');
  } finally {await vm.close();}
});

it('does not reactivate an interrupted flank each time the second ally crosses the support radius', async () => {
  const {o,vm,step,enemy}=fixture(false,false,'collect');
  try {
    o.playbook!.seatDirectives.B3!.comboRole='side_split_flank';
    o.playbook!.primaryEngageSeat='B1';
    const carry=enemy('R4',8800);
    o.sense.visibleEnemies=[carry];
    const flank=workspaceMacro({...o,...createSdkHelpers(o)}).flankCorridors(carry.position)[0]!.pos;
    for (const a of o.allies) a.position={x:5400,y:8000};
    o.allies[0]!.position={x:7620,y:8000};
    o.allies[1]!.position={x:6251,y:8000};
    expect(step().move).toEqual({mode:'path_to',target:flank});
    for (let i=0;i<4;i++) {
      o.tick++;
      o.allies[1]!.position.x=i%2===0 ? 6231 : 6251;
      expect(step().move).toEqual({mode:'path_to',target:{x:7000,y:7000}});
    }
    o.tick+=35;
    expect(step().move).toEqual({mode:'path_to',target:flank});
  } finally {await vm.close();}
});


it('releases a stationary flank under fire without erasing a quiet wait or the next route', async () => {
  const {o,vm,step,enemy}=fixture(false,false,'pit');
  try {
    o.playbook!.seatDirectives.B3!.comboRole='side_split_flank';
    o.playbook!.primaryEngageSeat='B1';
    const carry=enemy('R4',8800);
    o.sense.visibleEnemies=[carry];
    const flank=workspaceMacro({...o,...createSdkHelpers(o)}).flankCorridors(carry.position)[0]!.pos;
    expect(step().move).toEqual({mode:'path_to',target:flank});
    o.self.position={...flank};
    for (const ally of o.allies) ally.position={...flank};
    o.tick++;
    expect(step().move).toEqual({mode:'stop'});
    o.tick++;
    expect(step().move).toEqual({mode:'stop'});
    const approach={mode:'path_to',target:{x:8200,y:8050}};
    for (let i=0;i<43;i++) {
      o.tick++;
      if (i%10===0) o.self.hp-=5;
      expect(step().move).toEqual(approach);
    }
    o.tick+=35;
    expect(step().move).not.toEqual(approach);
  } finally {await vm.close();}
});

it('keeps a pit approach when flickering vision interrupts a cached flank, then allows a fresh route', async () => {
  const {o,vm,step,enemy}=fixture(false,false,'pit');
  try {
    o.playbook!.seatDirectives.B3!.comboRole='side_split_flank';
    o.playbook!.primaryEngageSeat='B1';
    const carry=enemy('R4',8800);
    o.sense.visibleEnemies=[carry];
    const flank=workspaceMacro({...o,...createSdkHelpers(o)}).flankCorridors(carry.position)[0]!.pos;
    const approach={mode:'path_to',target:{x:8200,y:8050}};
    expect(step().move).toEqual({mode:'path_to',target:flank});
    o.tick++;
    expect(step().move).toEqual({mode:'path_to',target:flank});
    for (let i=0;i<4;i++) {
      o.tick++;
      o.sense.visibleEnemies=[];
      expect(step().move).toEqual(approach);
      o.tick++;
      o.sense.visibleEnemies=[carry];
      expect(step().move).toEqual(approach);
    }
    o.tick+=35;
    expect(step().move).toEqual({mode:'path_to',target:flank});
  } finally {await vm.close();}
});

it('backs away from sustained transformation until allied control is ready',async()=>{
  const {o,vm,step,enemy}=fixture();
  try {
    o.sense.visibleEnemies=[{...enemy('R2',8300),attackRange:125,transformedUntil:o.tick+10}];
    expect(step().move).toEqual({mode:'step_dir',dir:{x:-300,y:0}});
    o.tick+=11;
    expect(step().move).toEqual({mode:'step_dir',dir:{x:-300,y:0}});
    o.myHeroSpec.Q.primitives=[{id:'P03',kind:'HOOK_DISPLACE',range:800,radius:0,angleDeg:0,canPierceTerrain:false,width:80,projectileSpeed:90,castDelayTicks:1,
      blockedByMinions:true,pullDistance:250,stunTicks:10,damage:{type:'magic',base:50,perRank:1,attackDamageBps:0,abilityPowerBps:0}}];
    o.tick++;
    expect(step().move).not.toEqual({mode:'step_dir',dir:{x:-300,y:0}});
  } finally {await vm.close();}
});

it.each(['retreat','collect'] as const)('keeps a %s route when a remote ward location becomes available',async plan=>{
  const {o,vm,step}=fixture(false,false,plan);
  try {
    const pit=workspaceMacro({...o,...createSdkHelpers(o)}).pitTacticalPoints('dragon');
    o.self.position={x:pit.pitCenter.x-2200,y:pit.pitCenter.y};
    if (plan==='retreat') o.self.hp=Math.ceil(o.self.maxHp*0.10);
    o.sense.monsters=[{kind:'elemental_dragon',id:'dragon',homeSide:null,hp:0,maxHp:9000,
      position:pit.pitCenter,respawnTicksRemaining:800}];
    expect(step().move).toEqual({mode:'path_to',target:{x:7000,y:7000}});
  } finally {await vm.close();}
});

it('walks from beyond ward range to an uncovered pit approach and places a ward there',async()=>{
  const {o,vm,step}=fixture(true);
  try {
    const plan=workspaceMacro({...o,...createSdkHelpers(o)}).pitTacticalPoints('dragon');
    o.self.position={x:plan.pitCenter.x-2200,y:plan.pitCenter.y};
    o.sense.monsters=[{kind:'elemental_dragon',id:'dragon',homeSide:null,hp:0,maxHp:9000,
      position:plan.pitCenter,respawnTicksRemaining:800}];
    const move=step().move;
    expect(move?.mode).toBe('path_to');
    if (move?.mode!=='path_to') throw new Error('missing ward route');
    expect([...plan.ambushBrushes,...plan.visionLine]).toContainEqual(move.target);
    expect(Math.hypot(move.target.x-o.self.position.x,move.target.y-o.self.position.y)).toBeGreaterThan(600);
    o.self.position={...move.target}; o.tick++;
    Object.assign(o.sense.monsters[0]!,{hp:null,maxHp:null,respawnTicksRemaining:null});
    expect(step().cast).toEqual({slot:'WARD',targetPos:move.target});
  } finally {await vm.close();}
});

it('requires observed brush clearance before suppressing farm near an upcoming epic',async()=>{
  const {o,vm,step}=fixture();
  try {
    const plan=workspaceMacro({...o,...createSdkHelpers(o)}).pitTacticalPoints('dragon');
    const brush=plan.ambushBrushes[0]!;
    o.self.position={...brush}; for (const a of o.allies) a.position={...brush};
    o.sense.monsters=[{kind:'elemental_dragon',id:'dragon',homeSide:null,hp:0,maxHp:9000,
      position:plan.pitCenter,respawnTicksRemaining:650}];
    expect(step().cast).toBeDefined();
    o.tick++; o.allies[0]!.sweeperTicksRemaining=20;
    expect(step().cast).toBeUndefined();
    o.tick++; o.allies[0]!.sweeperTicksRemaining=0;
    expect(step().cast).toBeUndefined();
    o.tick++; o.sense.wards=[{id:'enemy-eye',side:'red',owner:'R5',kind:'control',position:brush,visionRadius:800,ticksRemaining:null}];
    expect(step().cast).toBeDefined();
  } finally {await vm.close();}
});


it('prioritizes an exposed top-lane marksman over a closer mid-lane tank using their public kits',async()=>{
  const {o,vm,step,enemy}=fixture(false,true);
  try {
    const seen=[{slot:'SUMMONER_1' as const,tick:o.tick,summonerSpell:'flash' as const}];
    o.sense.visibleEnemies=[{...enemy('R3',8170),championId:'malphite',attackRange:125,observedCasts:seen},
      {...enemy('R1',8300),championId:'vayne',observedCasts:seen}];
    const a=step();
    expect(a.intentTag).toBe('集火英雄');
    expect(a.cast?.targetUnitId ?? a.cast?.targetPos).toEqual(a.cast?.targetUnitId?'R1':o.sense.visibleEnemies[1]!.position);
  } finally {await vm.close();}
});


it('sends a real non-Smite primary engage to the Baron entrance with sustained damage in the pit',async()=>{
  const {w,h}=lolArena('leona','vayne');
  w.tick=24000; updateBattlefield(w);
  const baron=w.monsters.find(m=>m.kind==='baron')!;
  baron.hp=Math.floor(baron.maxHp*.7);
  for (const a of w.teams.blue) { w.place(a,baron.home); a.hp=a.maxHp; }
  for (const a of w.teams.red) w.place(a,{x:14500,y:14500});
  w.fog.refresh();
  const raw=w.tickContext(h.seatId), o=PlayerObservationSchema.parse(w.fog.observation(h));
  o.playbook!.seatDirectives[h.seatId]!.comboRole='primary_engage';
  expect(o.self.smiteDamage).toBeGreaterThan(0);
  expect(o.self.summoners.some(s=>s.spell==='smite')).toBe(false);
  const sdk=createSdkHelpers(o,LOL_CATALOG), vm=new SeatRuntime(createLolBaselineWorkspace());
  try {
    const result=vm.onTick({...raw,...o,...sdk});
    expect(result.error).toBeUndefined();
    expect(result.action.move).toEqual({mode:'path_to',target:workspaceMacro({...raw,...o,...sdk}).pitTacticalPoints('baron').zoneChokes[0]});
  } finally {await vm.close();}
});


it('does not cancel a choke approach because the support alone crossed the ally radius',async()=>{
  const {o,vm,step}=fixture(false,false,'collect');
  try {
    o.tick=7628;
    o.playbook!.seatDirectives.B3!.comboRole='primary_engage';
    o.self.position={x:12561,y:2888};
    o.sense.visibleEnemies=[];
    o.sense.monsters=[{kind:'elemental_dragon',id:'dragon',homeSide:null,hp:4000,maxHp:5000,
      position:{x:11750,y:3650},respawnTicksRemaining:null}];
    for (const a of o.allies) a.position={x:5000,y:5000};
    o.allies[0]!.position={x:11439,y:4085};
    o.allies[1]!.position={x:11887,y:1288};
    const entrance={mode:'path_to',target:{x:12561,y:3965}};
    expect(step().move).toEqual(entrance);
    o.tick++;o.self.position={x:12564,y:2902};
    expect(step().move).toEqual(entrance);
    o.tick++;o.self.position={x:12564,y:2916};
    o.allies[1]!.hp=0;
    expect(step().move).not.toEqual(entrance);
  } finally {await vm.close();}
});

it('keeps approaching a siege target past a defender self-buff but avoids a real zone',async()=>{
  const {o,vm,step,enemy}=fixture(false,false,'siege');
  try {
    const defender={...enemy('R4',8273),championId:'ashe',attackRange:600};
    o.sense.visibleEnemies=[defender];
    o.self.stats.attackRange=150;
    const aura={id:'aura',side:'red' as const,sourceId:defender.id,position:defender.position,
      geometry:{shape:'circle' as const,center:defender.position,radius:86},velocity:{x:0,y:0},ticksToImpact:0,ticksToExpire:120};
    o.sense.activeSkillshots=[{...aura,primitiveId:'P18'}];
    expect(step().move).toEqual({mode:'path_to',target:{x:8200,y:8050}});
    o.tick++;
    o.sense.activeSkillshots.push({...aura,id:'zone',primitiveId:'P19'});
    expect(step().move).toEqual({mode:'step_dir',dir:{x:-273,y:0}});
  } finally {await vm.close();}
});

it('does not step straight back into the zone just exited while the same field is visible', async()=>{
  const {o,vm,step}=fixture(false,false,'siege');
  try {
    const center={x:8273,y:8000};
    o.sense.activeSkillshots=[{id:'field',side:'red',sourceId:'R1',primitiveId:'P19',
      position:center,geometry:{shape:'circle',center,radius:86},velocity:{x:0,y:0},ticksToImpact:0,ticksToExpire:80}];
    expect(step().move).toEqual({mode:'step_dir',dir:{x:-273,y:0}});
    o.self.position={x:7981,y:8000};
    o.tick++;
    const waiting=step();
    expect(waiting.move).toEqual({mode:'stop'});
    expect(waiting.cast?.targetUnitId).toBe('red-mid-crystal');
    o.tick++;
    o.self.position={x:8565,y:8000};
    o.sense.activeSkillshots[0]!.geometry={shape:'circle',center:{x:8857,y:8000},radius:86};
    expect(step().move).toEqual({mode:'path_to',target:{x:8200,y:8050}});
    o.sense.activeSkillshots=[];
    o.self.position={x:7981,y:8000};
    o.tick++;
    expect(step().move).toEqual({mode:'path_to',target:{x:8200,y:8050}});
  } finally {await vm.close();}
});

it('remembers an intermittently visible stationary field only through its observed expiry',async()=>{
  const {o,vm,step}=fixture(false,false,'withdraw');
  try {
    const center={x:7780,y:8000};
    const shot={id:'field',side:'red',sourceId:'R1',primitiveId:'P19',
      position:center,geometry:{shape:'circle',center,radius:200},velocity:{x:0,y:0},ticksToImpact:0,ticksToExpire:5} as const;
    o.sense.activeSkillshots=[shot];
    expect(step().move).toEqual({mode:'step_dir',dir:{x:220,y:0}});
    o.tick++;
    o.self.position={x:8018,y:8000};
    o.sense.activeSkillshots=[];
    expect(step().move?.mode).toBe('path_to');
    o.tick++;
    o.self.position={x:8000,y:8000};
    o.sense.activeSkillshots=[{...shot,ticksToExpire:3}];
    expect(step().move?.mode).toBe('step_dir');
    o.sense.activeSkillshots=[];
    for (const x of [8018,8036]) {
      o.tick++;
      o.self.position={x,y:8000};
      expect(step().move).toEqual({mode:'step_dir',dir:{x:x-center.x,y:0}});
    }
    o.tick++;
    expect(step().move).toEqual({mode:'path_to',target:{x:7000,y:7000}});
  } finally {await vm.close();}
});

it('keeps a path from undoing the previous step away from a visible melee transformation',async()=>{
  const {o,vm,step,enemy}=fixture(false,false,'siege');
  try {
    const foe={...enemy('R1',8942),attackRange:125,transformedUntil:o.tick+100};
    o.self.stats.moveSpeed=160;
    o.sense.visibleEnemies=[foe];
    expect(step().move).toEqual({mode:'step_dir',dir:{x:-942,y:0}});
    o.self.position={x:7984,y:8000};
    for(let i=0;i<4;i++){
      o.tick++;
      const action=step();
      expect(action.move).toEqual({mode:'stop'});
      expect(action.cast?.targetUnitId).toBe('red-mid-crystal');
    }
    o.tick++;
    foe.transformedUntil=o.tick;
    expect(step().move).toEqual({mode:'path_to',target:{x:8200,y:8050}});
  } finally {await vm.close();}
});

it('can retreat along the edge when the direct route would immediately re-enter a transformation',async()=>{
  const {o,vm,step,enemy}=fixture(false,false,'withdraw');
  try {
    const foe={...enemy('R1',7058),attackRange:125,transformedUntil:o.tick+100};
    o.self.stats.moveSpeed=160;
    o.sense.visibleEnemies=[foe];
    expect(step().move).toEqual({mode:'step_dir',dir:{x:942,y:0}});
    o.self.position={x:8016,y:8000};
    o.tick++;
    expect(step().move).toEqual({mode:'step_dir',dir:{x:0,y:-18}});
    o.tick++;
    foe.transformedUntil=o.tick;
    expect(step().move).toEqual({mode:'path_to',target:{x:7000,y:7000}});
  } finally {await vm.close();}
});

it('routes away when a radial escape hits a wall and releases the route on a new threat',async()=>{
  const {o,vm,step,enemy}=fixture(false,false,'withdraw');
  try {
    const foe={...enemy('R1',8300),attackRange:125,transformedUntil:o.tick+100};
    o.sense.visibleEnemies=[foe];
    const dodge={mode:'step_dir',dir:{x:-300,y:0}};
    const retreat={mode:'path_to',target:{x:7000,y:7000}};
    expect(step(true).move).toEqual(dodge);
    o.tick++;
    expect(step(true).move).toEqual(retreat);
    o.tick++;
    o.self.position={x:8020,y:8000};
    expect(step().move).toEqual(retreat);
    o.tick++;
    o.sense.visibleEnemies=[{...enemy('R2',8320),attackRange:125,transformedUntil:o.tick+100}];
    expect(step().move).toEqual(dodge);
    o.tick++;
    expect(step().move).toEqual(dodge);
  } finally {await vm.close();}
});

it('tries a tower-checked retreat if a radial escape would step into a turret',async()=>{
  const {o,vm,step}=fixture(false,false,'blockedDodge');
  try {
    const center={x:8273,y:8000};
    o.sense.activeSkillshots=[{id:'field',side:'red',sourceId:'R1',primitiveId:'P19',
      position:center,geometry:{shape:'circle',center,radius:86},velocity:{x:0,y:0},ticksToImpact:0,ticksToExpire:80}];
    expect(step().move).toEqual({mode:'path_to',target:{x:100,y:100}});
    o.tick++;
    expect(step().move).toEqual({mode:'stop'});
    o.tick++;
    o.sense.activeSkillshots=[];
    expect(step().move).toEqual({mode:'path_to',target:{x:8200,y:8050}});
  } finally {await vm.close();}
});

it('does not wait for an untimed burrow toggle to expire at the edge of engage range',async()=>{
  const {o,vm,step,enemy}=fixture();
  try {
    const burrow={...enemy('R2',8940),championId:'rek_sai',attackRange:125,transformedUntil:Number.MAX_SAFE_INTEGER};
    o.sense.visibleEnemies=[burrow];
    expect(step().move).not.toEqual({mode:'step_dir',dir:{x:-940,y:0}});
    o.tick++;
    o.sense.visibleEnemies=[{...burrow,championId:'aatrox',transformedUntil:o.tick+100}];
    expect(step().move).toEqual({mode:'step_dir',dir:{x:-940,y:0}});
  } finally {await vm.close();}
});

it.each(['out of range','out of vision','expired'] as const)('releases the old retreat without hard control when the threat is %s',async state=>{
  const {o,vm,step,enemy}=fixture();
  try {
    const wave={mode:'path_to' as const,target:{x:8200,y:8050}};
    const foe={...enemy('R2',8300),attackRange:125,transformedUntil:o.tick+1};
    o.sense.visibleEnemies=[foe];
    expect(step().move).toEqual({mode:'step_dir',dir:{x:-300,y:0}});
    o.tick+=state==='expired'?17:2;
    if (state==='out of range') foe.position.x=10000;
    if (state==='out of vision') o.sense.visibleEnemies=[];
    expect(step().move).not.toEqual({mode:'step_dir',dir:{x:-300,y:0}});
    o.sense.visibleEnemies=[];
    for(let i=0;i<4;i++,o.tick++) expect(step().move).toEqual(wave);
  } finally {await vm.close();}
});
