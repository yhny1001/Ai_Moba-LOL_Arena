import { createShopHelper } from '../../packages/rift-sim/src/shop.js';
import type { ItemId, SeatControllerMap, TickContext } from '../../packages/protocol/src/index.js';
import type { RiftWorld } from '../../packages/rift-sim/src/index.js';
import { bySeat } from '../../packages/scrim-runner/src/common.js';

interface Quote {
  item:ItemId;
  price:number;
  lastTick:number;
  lastGold:number;
  lastAffordableTick:number|null;
  lastAffordableGold:number|null;
}
interface ShopInterval {
  start:number;
  end:number;
  peakGold:number;
  lastGold:number;
  level:number;
  items:(ItemId|null)[];
  routes:Partial<Record<ItemId,number>>;
  quotes:Partial<Record<ItemId,Quote>>;
  purchases:{tick:number;item:ItemId}[];
}
export type ShopHistory = ShopInterval[];

export class ShopEvidence {
  readonly history=bySeat(():ShopHistory=>[]);
  private current?:{interval:ShopInterval;ctx:TickContext};
  private pending=bySeat((): {interval:ShopInterval;item:ItemId;previousCount:number;elixirUntil:number}|undefined=>undefined);

  readonly onQuery=(method:'goldNeeded'|'buildPath',item:ItemId,price?:number)=>{
    if (!this.current) return;
    const {interval,ctx}=this.current;
    if (method==='buildPath') { interval.routes[item]=ctx.tick; return; }
    if (price===undefined) return;
    const gold=interval.lastGold;
    const q=interval.quotes[item] ??= {item,price,lastTick:ctx.tick,lastGold:gold,lastAffordableTick:null,lastAffordableGold:null};
    q.lastTick=ctx.tick; q.lastGold=gold;
    if (price<=gold && ctx.shop.canBuy?.(item,gold)) {
      q.lastAffordableTick=ctx.tick; q.lastAffordableGold=gold;
    }
  };

  wrap(world:RiftWorld,controller:SeatControllerMap):SeatControllerMap {
    return {...controller,onTick:(id,ctx)=>{
      const h=world.heroes[id];
      if (!h.hp || !world.inFountain(h)) return controller.onTick(id,ctx);
      const history=this.history[id];
      let interval=history.at(-1);
      if (!interval || interval.end!==ctx.tick-1 || interval.level!==h.level ||
          h.inventory.some((v,i)=>(v?.itemId??null)!==interval!.items[i])) {
        interval={start:ctx.tick,end:ctx.tick,peakGold:h.gold,lastGold:h.gold,level:h.level,
          items:h.inventory.map(i=>i?.itemId??null),routes:{},quotes:{},purchases:[]};
        history.push(interval);
      }
      interval.end=ctx.tick; interval.peakGold=Math.max(interval.peakGold,h.gold); interval.lastGold=h.gold;
      this.current={ctx,interval};
      try {
        const result=controller.onTick(id,ctx), op=result.action.shopOp;
        if (op?.op==='buy' && !result.faultKind && !result.error && !result.timedOut)
          this.pending[id]={interval,item:op.itemId,previousCount:h.inventory.filter(s=>s?.itemId===op.itemId).length,elixirUntil:h.elixirUntil};
        return result;
      } finally { this.current=undefined; }
    }};
  }

  afterStep(w:RiftWorld) {
    for (const h of w.heroList) {
      const order=this.pending[h.seatId];
      if (!order) continue;
      if (h.inventory.filter(s=>s?.itemId===order.item).length>order.previousCount || h.elixirUntil>order.elixirUntil)
        order.interval.purchases.push({tick:w.tick,item:order.item});
      this.pending[h.seatId]=undefined;
    }
  }
}

export function componentShopEvidence(history:ShopHistory|undefined,item:ItemId,threshold:number) {
  if (!history) return null;
  const lastVisit=history.at(-1);
  const eligible=history.filter(v=>v.end>=threshold && v.items.includes(item));
  const quotes=eligible.flatMap(v=>{
    const bag=v.items.map(id=>id?{itemId:id,cooldownTicks:0}:null);
    const without=createShopHelper(bag.map(s=>s?.itemId===item?null:s),true,0,v.level);
    return Object.values(v.quotes).filter(q=>q.lastTick>=threshold && without.goldNeeded(q.item)>q.price);
  });
  const affordable=quotes.filter(q=>q.lastAffordableTick!==null && q.lastAffordableTick>=threshold);
  const purchases=eligible.flatMap(v=>v.purchases.filter(p=>p.tick>=threshold && p.item!==item));
  return {lastShopTick:lastVisit?.end??null,lastShopGold:lastVisit?.lastGold??null,
    inShopIntervalsAfterThreshold:eligible.length,quotedRoutes:eligible.flatMap(v=>Object.entries(v.routes).filter(([,t])=>t>=threshold).map(([id,t])=>({id,tick:t}))),quotes,affordable,purchases};
}
