import { exclusiveGroupsForItem, resolveItemSpec, roleOf } from '../../packages/protocol/src/index.js';
import type { ItemId, SeatId, Side } from '../../packages/protocol/src/index.js';
import type { RiftWorld } from '../../packages/rift-sim/src/index.js';
import { bySeat } from '../../packages/scrim-runner/src/common.js';

type Objective = Extract<RiftWorld['events'][number], {kind:'kill'|'epic_objective'|'turret_plate'|'structure_destroyed'}>;
type InventoryChange = {tick:number; items:(ItemId|null)[]};
export class MatchSampler {
  private cursor = 0;
  readonly firstClear = bySeat((): {level4Tick:number|null; jungle16Tick:number|null} => ({level4Tick:null,jungle16Tick:null}));
  readonly inventoryChanges = bySeat((): InventoryChange[] => []);
  readonly objectives: Objective[] = [];
  readonly platesBefore14 = {blue:0,red:0};
  readonly wardsPlaced = bySeat(() => 0);
  readonly heraldSummons: {tick:number; seatId:SeatId}[] = [];
  readonly casts = bySeat(() => ({Q:0,W:0,E:0,R:0}));
  readonly activeItems = bySeat((): Partial<Record<ItemId,number>> => ({}));
  constructor(world: RiftWorld) {
    const register = world.register.bind(world);
    world.register = (unit) => {
      register(unit);
      if (unit.type === 'ward') this.wardsPlaced[unit.owner.seatId]++;
      if (unit.type === 'summon' && unit.kind === 'herald') this.heraldSummons.push({tick:world.tick,seatId:unit.owner.seatId});
    };
  }
  afterStep(w: RiftWorld) {
    for (;this.cursor < w.events.length;this.cursor++) {
      const event = w.events[this.cursor]!;
      if (event.kind === 'cast') {
        if (event.slot === 'Q' || event.slot === 'W' || event.slot === 'E' || event.slot === 'R') this.casts[event.seatId][event.slot]++;
        if (event.itemId) {
          const counts = this.activeItems[event.seatId];
          counts[event.itemId] = (counts[event.itemId] ?? 0) + 1;
        }
      } else if (event.kind === 'turret_plate' || event.kind === 'kill' || event.kind === 'structure_destroyed' || event.kind === 'epic_objective') {
        this.objectives.push(event);
        if (event.kind === 'turret_plate' && event.tick < 16800) this.platesBefore14[event.creditedSide]++;
      }
    }
    for (const h of w.heroList) {
      const first = this.firstClear[h.seatId];
      if (h.level >= 4) first.level4Tick ??= w.tick;
      if (h.jungleCs >= 16) first.jungle16Tick ??= w.tick;
      const changes = this.inventoryChanges[h.seatId];
      const previous = changes.at(-1)?.items;
      if (!previous || h.inventory.some((slot,i) => (slot?.itemId ?? null) !== previous[i])) {
        changes.push({tick:w.tick,items:h.inventory.map(slot => slot?.itemId ?? null)});
      }
    }
  }
  snapshot(w: RiftWorld) {
    const seats = bySeat(id => {
      const h = w.heroes[id], bill = structuredClone(h.bill);
      bill.cpu.averageMs = bill.cpu.steps ? Math.min(bill.cpu.peakMs,h.cpuTotal/bill.cpu.steps) : 0;
      const items = h.inventory.flatMap(slot => slot ? [slot.itemId] : []);
      const groups = items.flatMap(item => exclusiveGroupsForItem(item));
      const unspent = bill.deathTraces.flatMap(trace => trace.unspentGold === undefined ? [] : [trace.unspentGold]);
      return {heroId:h.spec.slug,team:h.side,role:roleOf(id),level:h.level,experience:h.experience,
        ...(w.tick === 12000 ? {supportMinionsShared:h.supportMinionsShared} : {}),
        earned:h.earned,gold:h.gold,cs:h.cs,jungleCs:h.jungleCs,kills:h.kills,deaths:h.deaths,assists:h.assists,
        damageDealt:h.damageDealt,visionScore:h.visionScore,wardsPlaced:this.wardsPlaced[id],wardsCleared:h.wardsCleared,
        finishedItems:items.filter(item => resolveItemSpec(item,true).tier === 'finished').length,
        exclusiveGroupConflicts:groups.filter((g,i) => groups.indexOf(g) !== i),
        avgUnspentGoldOnDeath:unspent.length ? unspent.reduce((a,b) => a+b,0)/unspent.length : null,
        peakUnspentGoldOnDeath:unspent.length ? Math.max(...unspent) : null,
        inventory:structuredClone(h.inventory),skills:structuredClone(h.skills),summoners:structuredClone(h.summoners),
        keystone:h.keystone,junglePet:h.junglePet,casts:{...this.casts[id]},activeItems:{...this.activeItems[id]},bill};
    });
    const team = (side:Side) => {
      const members = w.teams[side];
      return {earned:members.reduce((n,h)=>n+h.earned,0),kills:members.reduce((n,h)=>n+h.kills,0),
        dragons:w.dragons[side],soul:w.soul[side],voidgrubs:w.voidgrubs[side],platesBefore14:this.platesBefore14[side],
        towers:this.objectives.filter(e=>e.kind==='structure_destroyed' && e.creditedSide===side && w.units.get(e.structureId)?.type==='structure' && w.turrets.some(t=>t.id===e.structureId)).length,
        inhibitors:this.objectives.filter(e=>e.kind==='structure_destroyed' && e.creditedSide===side && w.structures.some(t=>t.kind==='inhibitor' && t.id===e.structureId)).length};
    };
    return {tick:w.tick,seats,teams:{blue:team('blue'),red:team('red')},riftElement:w.riftElement ?? null};
  }
}
