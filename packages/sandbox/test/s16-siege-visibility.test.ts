import { expect, it } from 'vitest';
import { PlayerObservationSchema } from '@arena/protocol';
import { createLolBaselineWorkspace, createSdkHelpers, createSmokeObservation, SeatRuntime } from '../src/index.js';

it('keeps breaking active minion aggro just outside vision of the same known siege turret', async () => {
  const o = PlayerObservationSchema.parse(createSmokeObservation('R3',23927));
  Object.assign(o.self,{championId:'cho_gath',lolRules:true,position:{x:6058,y:6223},hp:1359,maxHp:2573});
  o.self.stats.attackRange=137;
  o.sense.structures=[]; o.sense.minions=[]; o.sense.visibleEnemies=[];
  for(const [i,kind] of (['ranged','ranged','ranged','siege'] as const).entries()){
    o.sense.minions.push({id:'blocker-'+i,side:'blue',kind,lane:'mid',position:{x:5880+i*4,y:5936},hp:240,maxHp:310,
      velocity:{x:0,y:0},targetId:'R3',incomingTowerDamagePerTick:0,incomingMinionDamagePerTick:0});
  }
  const files=createLolBaselineWorkspace().files;
  const vm=new SeatRuntime({...files,'index.js':`
    const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){
      const o=macro(ctx,ctx.playbook);
      o.lanePhase=false; o.siege=true; o.structure=undefined; o.structureCover=false; o.baseOpen=false;
      o.anchor={x:5260,y:5260}; o.request={intent:'PUSH_TOWER',rallyPos:o.anchor};
      o.defense=o.epic=o.pitInvitation=undefined;
      return o.laneAction() || {intentTag:'resume push'};
    }});
  `});
  const step=()=>{const r=vm.onTick({...o,...createSdkHelpers(o)});expect(r.error).toBeUndefined();return r.action;};
  try{
    expect(step()).toMatchObject({intentTag:'脱离兵线仇恨',move:{mode:'path_to'}});
    for(const m of o.sense.minions)m.targetId='other';
    expect(step().intentTag).not.toBe('脱离兵线仇恨');
  }finally{await vm.close();}
});

it('continues an escorted side siege across the base approach, then groups when its escort is gone', async () => {
  const o=PlayerObservationSchema.parse(createSmokeObservation('B1',44557));
  Object.assign(o.self,{championId:'poppy',lolRules:true,position:{x:11179,y:14211},hp:3685,maxHp:3685,gold:0});
  o.sense.alliedSiegeBuff=false; o.sense.deadEnemies=0; o.sense.visibleEnemies=[];
  for(const ally of o.allies) ally.position={x:5000,y:5000};
  const tower={id:'red-top-inhibitor',side:'red' as const,kind:'turret' as const,tier:'inhibitor' as const,lane:'top' as const,
    hp:3750,maxHp:3750,position:{x:11420,y:14650},aggroTargetId:null,platesRemaining:0};
  o.sense.structures=[tower,{...tower,id:'red-mid-inner',lane:'mid',hp:0,position:{x:10740,y:10740}}];
  o.sense.minions=[{id:'escort',side:'blue',kind:'melee',lane:'top',hp:778,maxHp:800,position:{x:10955,y:14510},
    velocity:{x:0,y:0},targetId:null,incomingTowerDamagePerTick:0,incomingMinionDamagePerTick:0}];
  o.playbook.teamfightStyle='front_to_back';
  const files=createLolBaselineWorkspace().files;
  const vm=new SeatRuntime({...files,'index.js':`
    const macro=require('./macro');
    exports.createAgent=()=>({onTick(ctx){const o=macro(ctx,ctx.playbook);return {intentTag:o.lane};}});
  `});
  const lane=()=>{const r=vm.onTick({...o,...createSdkHelpers(o)});expect(r.error).toBeUndefined();return r.action.intentTag;};
  try{
    expect(lane()).toBe('top');
    o.self.position={x:11187,y:14228}; o.tick++;
    expect(lane()).toBe('top');
    o.sense.minions=[]; o.tick++;
    expect(lane()).toBe('mid');
  }finally{await vm.close();}
});
