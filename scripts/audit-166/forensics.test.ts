import { expect, it } from 'vitest';
import { RIFT_MAP_SPEC, type TickAction } from '../../packages/protocol/src/index.js';
import { lolArena, statParityArena } from '../../packages/rift-sim/test/fixtures.js';
import { Forensics } from './forensics.js';

it('separates repeated recall requests, successful starts, interruptions and completions', () => {
  const { w, h } = lolArena('ashe', 'orianna');
  const audit = new Forensics();
  audit.attach(w);
  let action: TickAction = { move: { mode: 'recall' } };
  const seats = audit.wrap({ onTick: id => ({ action: id === h.seatId ? action : {}, elapsedMs: 0 }) });
  const step = () => { w.step(seats); audit.afterStep(w); };
  step(); step();
  action = { move: { mode: 'step_dir', dir: { x: 1, y: 0 } } };
  step();
  action = { move: { mode: 'recall' } };
  step();
  action = {};
  for (let i = 0; i < 160; i++) step();
  expect(audit.snapshot(w).B1).toMatchObject({ recallRequests: 3, recallStarts: 2, recallCompletions: 1, cancelledRecalls: 1 });
});

it('counts one 60-tick movement window once, excludes an arrived target, and pairs individual stasis events', () => {
  const { w, h } = lolArena('ashe', 'orianna');
  const audit = new Forensics(); audit.attach(w);
  h.destination = { x: h.position.x + 150, y: h.position.y };
  const position = h.position;
  for (w.tick = 1; w.tick <= 120; w.tick++) {
    if (w.tick === 1 || w.tick === 51) w.emit({ kind: 'transform', seatId: h.seatId, position, tick: w.tick, formId: 'zhonya_stasis', active: w.tick === 1 });
    if (w.tick === 61) h.destination = { ...position };
    audit.afterStep(w);
  }
  expect(audit.snapshot(w).B1).toMatchObject({ stuckTicks: 60, stuckWindows: 1, zhonyaMalformed: 0, zhonyaPairs: 1 });
});

it('measures actual fountain boundary crossings and rejects a return after death', () => {
  const { w, h } = lolArena('ashe', 'orianna');
  const home = RIFT_MAP_SPEC.bases.blue.fountain.center, outside = { x: home.x + 200, y: home.y };
  w.place(h, home);
  const audit = new Forensics(); audit.attach(w);
  for (const [i,pos] of [outside,home,outside,outside,home].entries()) {
    h.hp = i === 3 ? 0 : h.maxHp;
    w.tick++; w.place(h,pos); audit.afterStep(w);
  }
  expect(audit.snapshot(w).B1.fountainBounces).toBe(1);
});

it('keeps raw 60-tick flags and distinguishes a round trip from an immobile, controlled seat', () => {
  const { w,h }=lolArena('ashe','orianna');
  const audit=new Forensics(); audit.attach(w);
  const from={...h.position};
  h.destination={x:from.x+1100,y:from.y};
  for (let i=1;i<=120;i++) {
    w.tick=i;
    if (i<=60) w.place(h,{x:from.x+4*Math.min(i,60-i),y:from.y});
    else h.rooted=121;
    audit.afterStep(w);
  }
  const seat=audit.snapshot(w).B1;
  expect(seat.stuckTicks).toBe(120);
  expect(seat.forensicEvents.stuckWindows).toMatchObject([
    {travel:240,maxExcursion:120,netDisplacement:0,classification:'went_out_and_returned',lockedFrames:0},
    {travel:0,maxExcursion:0,netDisplacement:0,classification:'locked_entire_window',controlFrames:60}
  ]);
});

it('records enemy highland presence independently of an observed shop request after the return', () => {
  const { w,h,e }=lolArena('ashe','orianna');
  const home=RIFT_MAP_SPEC.bases.blue.fountain.center;
  w.place(h,home); w.place(e,{...home});
  const audit=new Forensics(); audit.attach(w);
  let action:TickAction={};
  const controller=audit.wrap({onTick:()=>({action,elapsedMs:0})});
  w.tick=10; w.place(h,{x:home.x+200,y:home.y}); audit.afterStep(w);
  w.tick=11; w.place(h,home); audit.afterStep(w);
  action={shopOp:{op:'buy',itemId:'health_potion'}};
  controller.onTick('B1',w.tickContext('B1'));
  w.tick=12; h.gold-=50; audit.afterStep(w);
  const seat=audit.snapshot(w).B1;
  expect(seat.fountainBounces).toBe(1);
  expect(seat.forensicEvents.fountainReturns).toMatchObject([
    {exitTick:10,returnTick:11,enemyChampionHighland:true,championCombat:false,recallRequested:false,shopRequested:true,shopObserved:true}
  ]);
});

it('records death, actual control and the move order at an early loss of the R channel', () => {
  const {w,h}=lolArena('katarina','orianna');
  const audit=new Forensics(); audit.attach(w);
  w.tick=30; h.skills.R.activeUntil=80; h.castLockUntil=80;
  w.emit({kind:'cast',seatId:'B1',slot:'R',tick:30,position:h.position});
  audit.afterStep(w);
  const move={mode:'stop'} as const;
  audit.wrap({onTick:()=>({action:{move},elapsedMs:0})}).onTick('B1',w.tickContext('B1'));
  w.tick=31; h.stunned=39; delete h.skills.R.activeUntil; h.castLockUntil=31; h.hp=0;
  audit.afterStep(w);
  const seat=audit.snapshot(w).B1;
  expect(seat.earlyUltCancels).toBe(1);
  expect(seat.forensicEvents.earlyUltCancels).toMatchObject([{startTick:30,endTick:31,plannedEnd:80,move,alive:false,hp:0,controls:{stun:8}}]);
});

it('identifies the action that actually interrupted recall and excludes subsequent same-tick damage', () => {
  const {w,h,e}=statParityArena('ashe','orianna');
  h.summoners[0].spell='cleanse'; h.summoners[1].spell='flash';
  const audit=new Forensics(); audit.attach(w);
  let action:TickAction={move:{mode:'recall'}};
  const controller=audit.wrap({onTick:id=>({action:id===h.seatId?action:{},elapsedMs:0})});
  const step=()=>{w.step(controller);audit.afterStep(w);};
  step();
  action={move:{mode:'stop'},cast:{slot:'SUMMONER_2',targetPos:{x:h.position.x+100,y:h.position.y}}};
  w.later(1,()=>w.damage(e,h,5,'true','attack')); step();
  action={move:{mode:'recall'}}; step();
  action={cast:{slot:'SUMMONER_1'}}; w.later(1,()=>w.damage(e,h,17,'true','attack')); step();
  action={move:{mode:'recall'}}; step();
  action={move:{mode:'step_dir',dir:{x:1,y:0}}}; step();
  expect(audit.snapshot(w).B1.forensicEvents.recallInterruptions).toMatchObject([
    {startTick:1,endTick:2,plannedEnd:161,cause:{kind:'accepted_cast',command:{slot:'SUMMONER_2'}}},
    {startTick:3,endTick:4,plannedEnd:163,cause:{kind:'damage',source:e.id,sourceType:'hero',dealt:17,hit:'attack'}},
    {startTick:5,endTick:6,plannedEnd:165,cause:{kind:'move_order',submitted:true,command:{mode:'step_dir'}}},
  ]);
});

it('retains every counted re-entry and both boundary actions, plus an open stasis deadline', () => {
  const {w,h}=statParityArena('ashe','orianna');
  const pit=RIFT_MAP_SPEC.pits.dragon;
  const dragon=w.monsters.find(m=>m.kind==='elemental_dragon')!; dragon.hp=dragon.maxHp;
  const audit=new Forensics(); audit.attach(w);
  let action:TickAction={};
  const seats=audit.wrap({onTick:()=>({action,elapsedMs:0})});
  for (let t=1;t<=13;t++) {
    w.tick=t;
    const inPit=t%2===1;
    const p={x:pit.center.x+(inPit?0:pit.radius+30),y:pit.center.y};
    action={move:{mode:'path_to',target:p},intentTag:inPit?'pit':'leave',cast:{slot:'AA',targetUnitId:inPit?dragon.id:'R1'}};
    seats.onTick(h.seatId,w.tickContext(h.seatId)); w.place(h,p);
    if(t===12 || t===13) w.damage(w.heroes.R1,h,5,'true','attack');
    if(t===12) w.emit({kind:'transform',seatId:h.seatId,position:p,tick:t,formId:'zhonya_stasis',active:true});
    audit.afterStep(w);
  }
  const seat=audit.snapshot(w).B1;
  expect(seat.forensicEvents.pitReturns).toHaveLength(6);
  expect(seat.forensicEvents.pitReturns.at(-1)).toMatchObject({pit:'dragon',enteredTick:11,combatDamageEvents:{total:2,champion:2,epic:0},
    exit:{tick:12,decision:{cast:{targetUnitId:'R1'}}},returned:{tick:13,decision:{cast:{targetUnitId:dragon.id}}}});
  expect(seat.openZhonya).toEqual({startTick:12,plannedEnd:62,observedThrough:13});
  expect(seat.zhonyaPending).toBe(1);
});

it('summarizes all 60 submitted moves and their targets without counting shared endpoints twice', () => {
  const {w,h}=statParityArena('ashe','orianna');
  const audit=new Forensics(); audit.attach(w);
  let action:TickAction={};
  const seats=audit.wrap({onTick:()=>({action,elapsedMs:0})});
  for(let t=1;t<=120;t++) {
    w.tick=t;
    const right=t<=60 && t%2===1;
    action={intentTag:right?'hero':'dragon',move:{mode:'step_dir',dir:{x:right?1:-1,y:0}},
      cast:{slot:'AA',targetUnitId:right?'R1':'dragon'}};
    seats.onTick(h.seatId,w.tickContext(h.seatId)); audit.afterStep(w);
  }
  const [a,b]=audit.snapshot(w).B1.forensicEvents.stuckWindows;
  expect(a?.frameSummary).toMatchObject({frames:60,intents:{hero:30,dragon:30},destinations:{'direction 1,0':30,'direction -1,0':30},
    castTargets:{'AA R1':30,'AA dragon':30},reversals:59});
  expect(b?.frameSummary).toMatchObject({frames:60,intents:{dragon:60},reversals:0});
  expect(a?.frameSummary.examples.map(f=>f.offset)).toEqual([1,2,59,60]);
});

it('separates allied collision evidence from a temporary wall and preserves the uninstrumented hash', () => {
  function run(observe:boolean) {
    const {w,h,ally}=lolArena('ashe','orianna');
    const audit=new Forensics();
    const origin={...h.position};
    const move={mode:'step_dir' as const,dir:{x:1,y:0}};
    const controller={onTick:()=>({action:{move},elapsedMs:0})};
    const seats=observe ? audit.wrap(controller) : controller;
    w.place(ally,{x:origin.x+30,y:origin.y});
    if(observe) audit.attach(w);
    for(let i=1;i<=60;i++){
      w.place(h,origin); w.place(ally,{x:origin.x+30,y:origin.y});
      w.step(seats); if(observe) audit.afterStep(w);
    }
    const cells=w.nav.addWall(origin,origin,100);
    const pillar=w.deploy(ally,'pillar',origin,1000,100);
    pillar.wallCells=cells;
    for(let i=61;i<=120;i++) {
      w.place(h,origin); w.place(ally,{x:origin.x+300,y:origin.y});
      w.step(seats); if(observe) audit.afterStep(w);
    }
    return {hash:w.output().finalStateHash,windows:audit.snapshot(w).B1.forensicEvents.stuckWindows};
  }
  const actual=run(true);
  expect(actual.hash).toBe(run(false).hash);
  expect(actual.windows[0]?.frameSummary.allySeparationFrames).toBeGreaterThan(0);
  expect(actual.windows[0]?.frameSummary.spellWallFrames).toBe(0);
  expect(actual.windows[1]?.frameSummary).toMatchObject({overlayBlockedFrames:60,spellWallFrames:60});
});

it('records a separating wall around a walkable destination at the end of a stationary window',()=>{
  const {w,h,e}=lolArena('elise','jarvan_iv');
  const center={x:12269,y:1382},origin={x:12544,y:1821},goal={x:12094,y:1281};
  w.place(h,origin); h.destination=goal;
  const audit=new Forensics(); audit.attach(w);
  const vertices=Array.from({length:16},(_,i)=>({x:Math.round(center.x+350*Math.cos(2*Math.PI*i/16)),
    y:Math.round(center.y+350*Math.sin(2*Math.PI*i/16))}));
  for(const [i,a] of vertices.entries()){
    const b=vertices[(i+1)%vertices.length]!,width=190;
    w.skills.barriers.push({id:'segment-'+i,owner:e,index:i,impact:0,primitiveId:'P13',position:center,velocity:{x:0,y:0},
      geometry:{shape:'wall',from:a,to:b,width},expires:80,a,b,width,cells:w.nav.addWall(a,b,width)});
  }
  for(w.tick=1;w.tick<=60;w.tick++) audit.afterStep(w);
  expect(audit.snapshot(w).B1.forensicEvents.stuckWindows[0]?.navigation).toMatchObject({
    tick:60,terrain:{originOpen:true,goalOpen:true,pathExists:true},
    current:{originOpen:true,goalOpen:true,pathExists:false},rings:[{owner:'R1',center,radius:350,expires:80,segments:16}],
  });
});

it('reads the decision view only on four sample frames and preserves invisible target health',()=>{
  const {w,h}=statParityArena('ashe','orianna');
  const audit=new Forensics(); audit.attach(w);
  const baseline=w.tickContext(h.seatId);
  const monster=baseline.sense.monsters[0]!;
  const waypoint={x:h.position.x+120,y:h.position.y};
  h.path=[waypoint]; h.waypoint=0;
  let senseReads=0;
  const seats=audit.wrap({onTick:()=>({elapsedMs:0,action:{move:{mode:'path_to',target:waypoint},
    cast:{slot:'AA',targetUnitId:monster.id},instantCast:{slot:'Q',targetUnitId:'not-observed'}}})});
  for(let t=1;t<=60;t++){
    w.tick=t;
    const ctx={...baseline,tick:t,self:{...baseline.self,hp:t},get sense(){
      senseReads++;
      return {...baseline.sense,monsters:[{...monster,hp:t===1?null:t,maxHp:t===1?null:1000}]};
    }};
    seats.onTick(h.seatId,ctx); audit.afterStep(w);
  }
  expect(senseReads).toBe(4);
  const samples=audit.snapshot(w).B1.forensicEvents.stuckWindows[0]!.frameSummary.examples;
  for(const f of samples){
    expect(f.observation).toMatchObject({tick:f.offset,self:{hp:f.offset,attackRange:baseline.self.stats.attackRange},
      castTarget:{id:monster.id,category:'monster',hp:f.offset===1?null:f.offset},
      instantTarget:{id:'not-observed',category:null,hp:null,distance:null},contract:null});
    expect(f.nextWaypointAfterStep).toEqual(waypoint);
    expect(f.stepDisplacement).toEqual({x:0,y:0});
  }
  expect(samples[0]!.observation!.castTarget!.distance).toBeNull();
});

it('lists all observed units at raw path coordinates without a cast or a hidden camp sighting',()=>{
  const {w,h}=statParityArena('ashe','orianna');
  const audit=new Forensics(); audit.attach(w);
  const original=w.tickContext(h.seatId);
  const goal={x:h.position.x+145,y:h.position.y};
  const monster={...original.sense.monsters[0]!,position:goal,id:'camp'};
  const ward={id:'ward',side:'blue',owner:'B1',position:goal,kind:'control',visionRadius:600,ticksRemaining:null} as const;
  const seats=audit.wrap({onTick:()=>({elapsedMs:0,action:{move:{mode:'path_to',target:goal}}})});
  for(let t=1;t<=60;t++){
    w.tick=t;
    const visible=t===1;
    const allies=original.allies.map((a,i)=>i===0 && visible?{...a,position:goal}:a);
    const ctx={...original,tick:t,allies,sense:{...original.sense,visibleEnemies:[],structures:[],minions:[],
      monsters:[{...monster,hp:visible?199:null,maxHp:visible?400:null}],wards:visible?[ward]:[]}};
    seats.onTick(h.seatId,ctx); audit.afterStep(w);
  }
  const frames=audit.snapshot(w).B1.forensicEvents.stuckWindows[0]!.frameSummary.examples;
  const ally=original.allies[0]!;
  expect(frames[0]!.observation?.pathCoordinateMatches).toEqual([
    {id:ally.id,category:'hero',kind:ally.championId,hp:ally.hp,maxHp:ally.maxHp},
    {id:'camp',category:'monster',kind:monster.kind,hp:199,maxHp:400},
    {id:'ward',category:'ward',kind:'control',hp:null,maxHp:null},
  ]);
  for(const frame of frames.slice(1)) expect(frame.observation?.pathCoordinateMatches).toEqual([]);
});
