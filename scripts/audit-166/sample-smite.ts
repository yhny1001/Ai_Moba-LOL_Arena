import type { SeatControllerMap, SeatId, TickAction } from '../../packages/protocol/src/index.js';
import type { RiftWorld } from '../../packages/rift-sim/src/index.js';

type Frame = {
  tick:number; hp:number|null; distance:number; heroHp:number; damage:number; cooldown:number;
  blocked:boolean; canExecute:boolean; ordered:boolean; intent:TickAction['intentTag']|null;
};
type Decision = {tick:number; target:string; seat:SeatId; opponentSeat:SeatId;
  settlementDistance:number; settlementCandidate:boolean; decisionFrames:(Frame|null)[]; finalDecision:Frame|null; opponentDecision:Frame|null; executableFrames:Frame[]; windowTicks:number};
const windowTicks = 20;
export class SmiteDecisions {
  private readonly pending: {tick:number; target:string; seat:SeatId; opponentSeat:SeatId;
    settlementDistance:number; settlementCandidate:boolean}[] = [];
  private readonly history = new Map<string,(Frame|undefined)[]>();
  readonly events:Decision[] = [];
  constructor(private readonly world:RiftWorld) {
    const emit=world.emit.bind(world);
    world.emit=event=>{
      if(event.kind==='epic_objective'){
        const target=event.monsterId ?? world.monsters.find(m=>m.kind===event.monster)?.id;
        if(target) for(const h of world.heroList){
          if(h.side===event.creditedSide) continue;
          const smite=h.summoners.find(slot=>slot.spell==='smite');
          if(!smite) continue;
          const settlementDistance=Math.hypot(h.position.x-event.position.x,h.position.y-event.position.y);
          const settlementCandidate=h.hp>0 && !smite.cooldownTicks && settlementDistance<=1400;
          this.pending.push({tick:event.tick,target,seat:h.seatId,opponentSeat:event.creditedSide==='blue'?'B2':'R2',
            settlementDistance,settlementCandidate});
        }
      }
      emit(event);
    };
  }
  wrap(controller:SeatControllerMap):SeatControllerMap {
    const world = this.world;
    return {...controller,onTick:(id,ctx) => {
      const result = controller.onTick(id,ctx);
      const h = world.heroes[id];
      const index = h.summoners.findIndex(s=>s.spell==='smite');
      if (index===-1) return result;
      const slot = index===0 ? 'SUMMONER_1' : 'SUMMONER_2';
      for (const m of world.monsters) {
        if (!m.hp || m.homeSide || m.kind==='scuttle') continue;
        const dx=h.position.x-m.position.x,dy=h.position.y-m.position.y;
        if (dx*dx+dy*dy > 1500**2) continue;
        const view = ctx.sense.monsters.find(o=>o.id===m.id);
        const hp = view?.hp ?? null;
        const damage = ctx.self.smiteDamage!;
        const cooldown = h.summoners[index]!.cooldownTicks;
        const blocked = Math.max(h.stasis,h.taunted,h.suppressed,h.polymorphed)>world.tick+1;
        const distance = Math.hypot(dx,dy);
        const ordered = [result.action.cast,result.action.instantCast].some(c=>c?.slot===slot && c.targetUnitId===m.id);
        const key=id+'/'+m.id;
        const ring=this.history.get(key) ?? [];
        ring[world.tick%windowTicks]={tick:world.tick,hp,distance,heroHp:h.hp,damage,cooldown,blocked,
          canExecute:h.hp>0 && hp!==null && hp>0 && hp<=damage && distance<=550 && !cooldown && !blocked,
          ordered,intent:result.action.intentTag ?? null};
        this.history.set(key,ring);
      }
      return result;
    }};
  }
  afterStep() {
    for(const event of this.pending){
      const {tick,target,seat,opponentSeat,settlementCandidate}=event;
      const history=this.history.get(seat+'/'+target);
      const decisionFrames=Array.from({length:windowTicks},(_,i)=>{
        const t=tick-windowTicks+i, frame=history?.[t%windowTicks];
        return frame?.tick===t ? frame : null;
      });
      const finalDecision=decisionFrames[windowTicks-1] ?? null;
      if(!settlementCandidate && (!finalDecision || finalDecision.distance>550)) continue;
      const opposing=this.history.get(opponentSeat+'/'+target)?.[(tick-1)%windowTicks];
      this.events.push({...event,windowTicks,decisionFrames,finalDecision,
        opponentDecision:opposing?.tick===tick-1 ? opposing : null,
        executableFrames:decisionFrames.filter((f):f is Frame=>!!f?.canExecute)});
    }
    this.pending.length=0;
  }
}
