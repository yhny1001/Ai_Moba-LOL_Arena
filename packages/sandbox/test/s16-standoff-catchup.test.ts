import { expect, it } from 'vitest';
import { PlayerObservationSchema } from '@arena/protocol';
import { createLolBaselineWorkspace, createSdkHelpers, createSmokeObservation, SeatRuntime } from '../src/index.js';

it('keeps a lone laner from undoing a retreat for distant farm, but takes an available last hit and resumes after pressure leaves', async () => {
  const o = PlayerObservationSchema.parse(createSmokeObservation('R4',17246));
  Object.assign(o.self,{championId:'karthus',lolRules:true,position:{x:14266,y:4087},hp:933,maxHp:1345,mana:600,maxMana:896,gold:0});
  Object.assign(o.self.stats,{attackRange:450,moveSpeed:180});
  o.self.inventory[0] = {itemId:'dorans_ring',cooldownTicks:0};
  o.sense.structures = []; o.sense.minions = [];
  for (const ally of o.allies) ally.position = {x:12000,y:10000};
  const diana = {id:'B2',seatId:'B2' as const,championId:'diana',hp:1649,maxHp:1649,level:8,mana:100,maxMana:200,
    position:{x:13676,y:4087},shield:0,velocity:{x:0,y:0},attackRange:150,observedCasts:[]};
  const zeri = {...diana,id:'B4',seatId:'B4' as const,championId:'zeri',attackRange:550,position:{x:13434,y:3036}};
  o.sense.visibleEnemies = [diana,zeri];
  // Supply the lane specialist's three possible decisions, leaving the macro and retreat state live.
  const files = createLolBaselineWorkspace().files;
  const vm = new SeatRuntime({...files,'index.js':`
    const macro=require('./macro'),base=require('./base');
    exports.createAgent=()=>({onTick(ctx){
      const o=macro(ctx,ctx.playbook);
      o.retreat={x:14820,y:4750};
      o.laneAction=()=>{
        if(ctx.tick===17246 || o.enemiesNear>o.alliesNear)return;
        if(ctx.tick===17249)return {move:{mode:'stop'},cast:{slot:'AA',targetUnitId:'m-low'},intentTag:'补刀'};
        if(ctx.tick===17250)return {move:{mode:'stop'},cast:{slot:'Q',targetUnitId:'m-low'},intentTag:'技能补刀'};
        return {move:{mode:'path_to',target:{x:12457,y:1908}},intentTag:'等待补刀'};
      };
      return base(ctx,o);
    }});
  `});
  const step=()=>{const result=vm.onTick({...o,...createSdkHelpers(o)});expect(result.error).toBeUndefined();return result.action;};
  try {
    expect(step().intentTag).toBe('等待队友');
    o.tick=17247; diana.position={x:13519,y:4118};
    expect(step().intentTag).toBe('等待队友');
    o.tick=17248; o.self.position={x:14277,y:4100}; diana.position={x:13537,y:4118};
    expect(step()).toMatchObject({intentTag:'等待队友',move:{mode:'path_to',target:{x:14820,y:4750}}});
    o.tick++; expect(step().cast?.slot).toBe('AA');
    o.tick++; expect(step().cast?.slot).toBe('Q');
    o.tick++; diana.position={x:10000,y:5000}; zeri.position={x:10000,y:4000};
    expect(step()).toMatchObject({intentTag:'等待补刀',move:{mode:'path_to',target:{x:12457,y:1908}}});
  } finally { await vm.close(); }
});
