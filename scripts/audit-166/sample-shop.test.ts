import { expect, it } from 'vitest';
import { RIFT_MAP_SPEC } from '../../packages/protocol/src/index.js';
import { lolArena } from '../../packages/rift-sim/test/fixtures.js';
import { SeatRuntime, SeatWorkspace } from '../../packages/sandbox/src/index.js';
import { componentShopEvidence, ShopEvidence } from './sample-shop.js';

it('distinguishes an actual affordable shop query from a later balance in the field', async () => {
  const {w,h}=lolArena('varus','ashe');
  const evidence=new ShopEvidence();
  const vm=new SeatRuntime(SeatWorkspace.fromFiles({'index.js':"exports.createAgent=()=>({onTick(ctx){ctx.shop.buildPath('guardian_angel');ctx.shop.goldNeeded('chain_vest');return {};}});"}),{onShopQuery:evidence.onQuery});
  const controller=evidence.wrap(w,{onTick:(id,ctx)=>id===h.seatId?vm.onTick(ctx):{action:{},elapsedMs:0}});
  const step=()=>{expect(w.step(controller)).toBe(true);evidence.afterStep(w);};
  try {
    h.inventory[0]={itemId:'cloth_armor',cooldownTicks:0};
    w.place(h,RIFT_MAP_SPEC.bases.blue.fountain.center);
    h.gold=499;step();
    w.place(h,{x:7500,y:7500});h.gold=1000;step();
    const history=evidence.history[h.seatId];
    expect(componentShopEvidence(history,'cloth_armor',0)).toMatchObject({lastShopTick:0,lastShopGold:499,affordable:[]});
    w.place(h,RIFT_MAP_SPEC.bases.blue.fountain.center);step();
    expect(componentShopEvidence(history,'cloth_armor',2)).toMatchObject({lastShopTick:2,
      affordable:[{item:'chain_vest',price:500,lastAffordableTick:2}],
      quotedRoutes:[{id:'guardian_angel',tick:2}]});
    expect(componentShopEvidence(undefined,'cloth_armor',0)).toBeNull();
  } finally {await vm.close();}
});
