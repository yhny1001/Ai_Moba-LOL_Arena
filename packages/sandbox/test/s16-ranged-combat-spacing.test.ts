import { expect, it } from 'vitest';
import { PlayerObservationSchema } from '@arena/protocol';
import { createLolBaselineWorkspace, createSdkHelpers, createSmokeObservation, SeatRuntime, SeatWorkspace } from '../src/index.js';

// Public positions from the 20261613 dragon fight, one step after Soraka kited away.
it('holds a cooldown chase that would step back into melee pressure and keeps available attacks and spells', async () => {
  const o = PlayerObservationSchema.parse(createSmokeObservation('R5',23427));
  Object.assign(o.self,{championId:'soraka',lolRules:true,position:{x:12403,y:4008},attackCooldownTicks:8,attackWindupTicks:0});
  Object.assign(o.self.stats,{attackRange:550,moveSpeed:175});
  const enemy = {id:'B2',seatId:'B2' as const,championId:'amumu',hp:1822,maxHp:2000,level:10,
    mana:400,maxMana:800,position:{x:11958,y:3664},shield:0,velocity:{x:0,y:0},attackRange:125,observedCasts:[]};
  const melee = {...enemy,id:'B3',seatId:'B3' as const,championId:'galio',attackRange:150,position:{x:12067,y:3614}};
  o.sense.visibleEnemies = [enemy,melee];
  const template = createLolBaselineWorkspace();
  const files = SeatWorkspace.fromFiles({...template.files,'index.js':`
    const fight = require('./teamfight');
    exports.createAgent = () => ({ onTick(ctx) {
      const enemies = ctx.sense.visibleEnemies, target = enemies[0];
      const action = {move:{mode:'path_to',target:target.position}};
      if (!ctx.self.attackCooldownTicks) action.cast = {slot:'AA',targetUnitId:target.id};
      else action.cast = {slot:'W',targetUnitId:'R4'};
      const order = {enemies,target,focus:target,safeLanding:()=>true};
      fight.walk(fight(ctx,action,order,{}),target);
      return action;
    } });
  `});
  const vm = new SeatRuntime(files);
  const step = () => {
    const result = vm.onTick({...o,...createSdkHelpers(o)});
    expect(result.error).toBeUndefined();
    return result.action;
  };
  try {
    expect(step()).toMatchObject({move:{mode:'stop'},cast:{slot:'W',targetUnitId:'R4'}});
    // The same pressure allows a ready basic attack inside its hit radius.
    o.self.attackCooldownTicks = 0;
    expect(step().cast).toEqual({slot:'AA',targetUnitId:'B2'});
    o.self.attackCooldownTicks = 8;
    melee.position = {x:11500,y:3200};
    expect(step().move).toEqual({mode:'path_to',target:enemy.position});
  } finally { await vm.close(); }
});

it('preserves an outnumbered wave order at the enemy spacing boundary, and permits supported or safe pursuit', async () => {
  const o = PlayerObservationSchema.parse(createSmokeObservation('R5',10087));
  Object.assign(o.self,{lolRules:true,position:{x:13896,y:2600},attackCooldownTicks:0,attackWindupTicks:0});
  Object.assign(o.self.stats,{attackRange:550,moveSpeed:165});
  const mel = {id:'B5',seatId:'B5' as const,championId:'mel',hp:559,maxHp:1050,level:8,
    mana:300,maxMana:500,position:{x:13504,y:2111},shield:0,velocity:{x:0,y:0},attackRange:550,observedCasts:[]};
  const yunara = {...mel,id:'B4',seatId:'B4' as const,championId:'yunara',attackRange:575,position:{x:13454,y:2077}};
  for (const ally of o.allies) ally.position={x:14000,y:7000};
  o.sense.visibleEnemies=[mel,yunara];
  const files=createLolBaselineWorkspace().files;
  const vm=new SeatRuntime({...files,'index.js':`
    const fight=require('./teamfight');
    exports.createAgent=()=>({onTick(ctx){
      const enemies=ctx.sense.visibleEnemies, focus=enemies[0];
      const target={id:'m-1323',lane:'bot',incomingMinionDamagePerTick:0,position:{x:13774,y:2294}};
      const action={move:{mode:'stop'}};
      const order={enemies,focus,target,farmThreatPad:55,waveThreatGap:615,enemiesNear:enemies.length,alliesNear:1,safeLanding:()=>true};
      fight.walk(fight(ctx,action,order,{}),focus);
      return action;
    }});
  `});
  const turn=()=>{const r=vm.onTick({...o,...createSdkHelpers(o)});expect(r.error).toBeUndefined();return r.action.move;};
  try {
    expect(turn()).toEqual({mode:'stop'});
    o.tick++; o.sense.visibleEnemies=[mel];
    expect(turn()).toEqual({mode:'path_to',target:mel.position});
    o.tick++; o.sense.visibleEnemies=[mel,yunara]; mel.position={x:13404,y:2011};
    expect(turn()).toEqual({mode:'path_to',target:mel.position});
    o.tick++; mel.position={x:13504,y:2111}; o.allies[0]!.position={...mel.position};
    expect(turn()).toEqual({mode:'path_to',target:mel.position});
    // The chase can expose the carry to a second, shorter-range opponent.
    o.tick++; o.self.position={x:14678,y:4243}; o.self.stats.moveSpeed=160;
    o.allies[0]!.position={x:14373,y:13127};
    mel.position={x:13877,y:3803}; mel.attackRange=525;
    yunara.position={x:14117,y:4166}; yunara.attackRange=500;
    expect(turn()).toEqual({mode:'stop'});
    o.tick++; o.sense.visibleEnemies=[mel];
    expect(turn()).toEqual({mode:'path_to',target:mel.position});
  } finally {await vm.close();}
});

it('releases a blocked farm step on damage only when the retreat path is safe', async () => {
  const o=PlayerObservationSchema.parse(createSmokeObservation('B2',40997));
  Object.assign(o.self,{lolRules:true,position:{x:12991,y:2429},attackWindupTicks:0,attackCooldownTicks:0});
  Object.assign(o.self.stats,{attackRange:125,moveSpeed:198});
  o.self.hp=o.self.maxHp;
  for (const ally of o.allies) ally.position={x:8000,y:7000};
  const foe={id:'R4',seatId:'R4' as const,championId:'zeri',hp:1442,maxHp:1442,level:12,
    mana:300,maxMana:500,position:{x:13535,y:2429},shield:0,velocity:{x:0,y:0},attackRange:550,observedCasts:[]};
  o.sense.visibleEnemies=[foe];
  const vm=new SeatRuntime({...createLolBaselineWorkspace().files,'index.js':`
    const fight=require('./teamfight'), recall=require('./recall');
    exports.createAgent=()=>({onTick(ctx){
      const enemies=ctx.sense.visibleEnemies, focus=enemies[0];
      const target={id:'m-3090',lane:'bot',incomingMinionDamagePerTick:0,position:{x:13380,y:2429}};
      const action={move:{mode:'path_to',target:target.position}};
      if (ctx.self.attackWindupTicks) action.cast={slot:'AA',targetUnitId:target.id};
      const order={enemies,focus,target,farmThreatPad:55,waveThreatGap:605,enemiesNear:1,alliesNear:1,
        waitingUnderFire:recall.waitingUnderFire,retreat:{x:11250,y:1180},safeLanding:()=>ctx.self.mana>0};
      fight.walk(fight(ctx,action,order,{}),focus);
      return action;
    }});
  `});
  const turn=()=>{const r=vm.onTick({...o,...createSdkHelpers(o)});expect(r.error).toBeUndefined();return r.action;};
  const back={mode:'path_to',target:{x:11250,y:1180}};
  try {
    o.self.mana=100;
    expect(turn().move).toEqual({mode:'stop'});
    o.tick++; o.self.hp-=100;
    expect(turn().move).toEqual(back);
    o.tick++; o.self.mana=0;
    expect(turn().move).toEqual({mode:'stop'});
    o.tick++; o.self.mana=100;
    expect(turn().move).toEqual(back);
    o.tick+=50;
    expect(turn().move).toEqual({mode:'stop'});
    o.tick++; o.self.attackWindupTicks=1;
    expect(turn().cast).toMatchObject({slot:'AA',targetUnitId:'m-3090'});
  } finally {await vm.close();}
});


it('keeps a declined lane trade on its push order and reopens combat for airborne targets or incoming missiles', async () => {
  const o = PlayerObservationSchema.parse(createSmokeObservation('B3', 3600));
  Object.assign(o.self, {lolRules:true, position:{x:8000,y:8000}, attackWindupTicks:0});
  const enemy = {id:'R3',seatId:'R3' as const,championId:'ahri',hp:900,maxHp:900,level:o.self.level,
    mana:400,maxMana:400,position:{x:8430,y:8000},shield:0,velocity:{x:0,y:0},attackRange:550,observedCasts:[],airborneTicks:0};
  o.sense.visibleEnemies = [enemy];
  o.self.hp = o.self.maxHp;
  for (const ally of o.allies) ally.hp = ally.maxHp;
  const files = createLolBaselineWorkspace().files;
  const runtime = new SeatRuntime({...files, 'base.js':files['base.js'] + `
    // Isolate the dispatcher after the lane planner has chosen to push.
    module.exports=Object.assign((ctx,order)=>{
      Object.assign(order,{declinedTrade:true,lanePhase:true,wave:[{hp:100}],role:'mid',focus:ctx.sense.visibleEnemies[0],
        alliesNear:1,enemiesNear:1,hold:false,defense:false,epic:false,reinforce:false,request:false,spikeLead:false});
      return {move:{mode:'path_to',target:{x:8020,y:8070}},intentTag:'推线'};
    },module.exports);
  `, 'teamfight.js':files['teamfight.js'] + `
    const walk=module.exports.walk;
    module.exports.walk=(f,target)=>{walk(f,target); f.action.intentTag='响应交战';};
  `});
  const step=()=>{
    const r=runtime.onTick({...o,...createSdkHelpers(o)});
    expect(r.error).toBeUndefined();
    return r.action;
  };
  try {
    expect(step()).toMatchObject({intentTag:'推线',move:{mode:'path_to',target:{x:8020,y:8070}}});
    enemy.airborneTicks=4;
    expect(step().intentTag).toBe('响应交战');
    enemy.airborneTicks=0;
    const origin={x:7680,y:8000};
    o.sense.activeSkillshots=[{id:'shot',side:'red',sourceId:'R3',primitiveId:'P01',position:origin,
      geometry:{shape:'line',origin,direction:{x:1,y:0},width:100,range:700},
      velocity:{x:70,y:0},ticksToImpact:5,ticksToExpire:10}];
    expect(step().intentTag).toBe('响应交战');
  } finally {await runtime.close();}
});
